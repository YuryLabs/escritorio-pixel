'use strict';

// O PC faz todo o trabalho: serve a pagina do escritorio, recebe os avisos dos
// hooks do Qoder e do Antigravity em POST /state e empurra as mesas para o iPad
// por WebSocket. O que os avisos nao cobrem vem do disco, pelos leitores:
//   - o nome do chat (anotacoes do Antigravity, banco do Qoder);
//   - o trabalho em segundo plano do Antigravity (data dos arquivos);
//   - a sala que volta ao reiniciar (os ultimos 30 minutos + config/room.json).
//
//   node server.js            escritorio de verdade
//   node server.js --demo     chats de teste, sem ler disco nenhum
//   node server.js --test     para os checks: sem varrer o disco no arranque,
//                             sem relogio de tick e sem gravar estado
//
// Ambiente:
//   PORT              porta HTTP (padrao 3000)
//   ESCRITORIO_STATE  arquivo do estado da sala (padrao config/room.json)
//   ESCRITORIO_HOME   onde estao ~/.gemini e o banco do Qoder (padrao os.homedir())

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ws = require('./lib/ws-server');
const { Room } = require('./lib/room');
const { Antigravity } = require('./lib/antigravity');
const { Qoder } = require('./lib/qoder');
const { Bionic } = require('./lib/bionic');
const configMod = require('./lib/config');
const demo = require('./lib/demo');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const STATE_FILE = path.resolve(ROOT, process.env.ESCRITORIO_STATE ||
  path.join('config', 'room.json'));
const HOME = process.env.ESCRITORIO_HOME || os.homedir();
const CONFIG_FILE = process.env.ESCRITORIO_CONFIG
  ? path.resolve(ROOT, process.env.ESCRITORIO_CONFIG)
  : (process.env.ESCRITORIO_HOME
    ? path.join(HOME, 'escritorio-settings.json')
    : path.join(ROOT, 'config', 'settings.json'));

const DEMO_MS = 4000;             // a fonte de teste troca de estado a cada 4 s
const TICK_MS = 2000;             // relogio da sala: segundo plano, nomes, mesas mortas
// Janela lateral do Antigravity que o app nao anunciou: a batida so pega o que
// escreveu nos ultimos 2 min (o usuario esta abrindo a janela agora).
const SIDE_LOOKBACK_MS = 120000;
const BODY_MAX = 8192;            // mesmo teto do script do hook (hooks/escritorio-hook.js)
const STATE_MAX = 18;             // teto do arquivo de estado: as 18 mesas da sala (6 x 3)
const BOOT_ID = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
const ASSET_FILES = [
  'index.html', 'office-art.json',
  'js/compose.js', 'js/view.js', 'js/scene.js', 'js/sound.js', 'js/office.js'
];

// POST /state so da propria maquina: o mesmo servidor atende o iPad em 0.0.0.0.
// Casa e todo o 127.0.0.0/8 (o Windows atende de qualquer 127.x), mais ::1 e o
// IPv4 mapeado ::ffff:127.x. IP da rede (192.168.x.x) nao passa.
function fromThisMachine(address) {
  const peer = String(address || '');
  return peer.indexOf('127.') === 0 || peer === '::1' || peer.indexOf('::ffff:127.') === 0;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const args = process.argv.slice(2);
const demoMode = args.indexOf('--demo') !== -1;
const testMode = args.indexOf('--test') !== -1;

const art = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'office-art.json'), 'utf8'));

let currentConfig = (demoMode || (testMode && !process.env.ESCRITORIO_CONFIG))
  ? configMod.sanitize(null)
  : configMod.load(CONFIG_FILE);

function restoreWindowMs() {
  return currentConfig.restoreMin > 0 ? currentConfig.restoreMin * 60 * 1000 : 0;
}

function computeAssetsVersion() {
  let h = 0x811c9dc5;
  for (const rel of ASSET_FILES) {
    let stamp = '0';
    try {
      const st = fs.statSync(path.join(PUBLIC, rel));
      stamp = Math.floor(st.mtimeMs) + ':' + st.size;
    } catch (error) {
      stamp = 'missing';
    }
    const line = rel + '=' + stamp + ';';
    for (let i = 0; i < line.length; i++) {
      h = Math.imul(h ^ line.charCodeAt(i), 0x01000193) >>> 0;
    }
  }
  return h.toString(36);
}

let assetVer = computeAssetsVersion();

// Os tres leitores e a sala. O Qoder nao e consultado pelo tick da sala: quem
// consulta o banco e o servidor, aqui embaixo (TICK_MS). O Bionic nao tem hook
// nenhum (medido no app 1.2.7): a unica fonte dele e o banco, lido aqui.
const antigravity = new Antigravity({ home: HOME });
const qoder = new Qoder({ home: HOME, log: note });
const bionic = new Bionic({ home: HOME, log: note });
const room = new Room({
  art: art,
  antigravity: antigravity,
  qoder: qoder,
  bionic: bionic,
  idleExpireMs: currentConfig.idleExpireMin * 60 * 1000,
  sideQuietMs: currentConfig.sideQuietMin * 60 * 1000
});

const clients = new Set();
let statusText = '';
let demoList = [];
let liveDemo = demoMode;
let demoStep = 0;
let demoTimer = null;
let lastDump = '';
let stateDirty = false;
let oldestSavedAt = 0;
const gzipCache = new Map();
const GZIP_EXT = { '.html': 1, '.js': 1, '.json': 1 };
// Falha de gravacao do estado repetida no log nao ajuda ninguem: o tick chama
// saveState a cada 2 s e um disco teimoso encheria o arquivo (medido: ~43 mil
// linhas/dia). Mesmo teto do leitor do Qoder: a mesma linha, 1 vez por minuto.
let lastSaveErrorAt = -Infinity;
const SAVE_ERROR_LOG_MS = 60000;

// O que nao e o iPad funcionando vai para a saida padrao (o log do atalho do
// Windows): aviso de leitor quebrado nao e motivo para sujar o log de erro.
function note(message) {
  console.log(String((message && message.stack) || message));
}

function errorMessage(error) {
  return String((error && error.message) || error);
}

function broadcast(message) {
  const text = JSON.stringify(message);
  for (const client of clients) {
    try {
      client.send(text);
    } catch (error) {
      // Cliente que caiu no meio do caminho: os outros seguem.
    }
  }
}

function setStatus(text) {
  statusText = text;
  broadcast({ type: 'status', text: text });
}

// ------------------------------------------------------------------ o arranque

// O estado guardado (config/room.json): as mesas voltam paradas, com o nome e a
// pilha de tokens de antes. Arquivo ausente ou quebrado = sala vazia, sem erro.
function readState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch (error) {
    return [];
  }
}

// As conversas mexidas depois de `cutoff` viram mesas paradas. O `agent` quem poe
// e o servidor (cada leitor so conhece as proprias conversas) e o nome e o titulo
// que o leitor achou; sem titulo, a sala usa a pasta da conversa. `method` e a
// porta do leitor usada na batida ('recent' no arranque, 'newSides' no tick).
// -> [session] das mesas que ENTRARAM (o resto ja estava na sala).
function seedFacts(agent, reader, cutoff, method) {
  let facts;
  try {
    facts = reader[method || 'recent'](cutoff);
  } catch (error) {
    note('leitor ' + agent + ' falhou no arranque: ' + errorMessage(error));
    return [];
  }
  if (!Array.isArray(facts) || !facts.length) return [];
  // So conta as mesas que nao estavam na sala: o id que o estado ja trouxe devolve
  // a sessao de antes (a pilha continua a mesma), e isso nao e mesa nova.
  const before = {};
  for (const session of room.sessions()) before[session.id] = 1;
  const added = [];
  for (const fact of facts) {
    try {
      const session = room.seed({ agent: agent, id: fact ? fact.id : null, label: fact && fact.label,
        folder: fact && fact.folder, tokens: 0, updatedAt: fact && fact.updatedAt,
        side: !!(fact && fact.side) });
      if (session && !before[session.id]) added.push(session);
    } catch (error) {
      // Uma mesa que nao entrou nao estraga as outras.
    }
  }
  return added;
}

function seedRoom() {
  // Teste e fonte de teste comecam vazios de proposito: nada aqui toca a maquina.
  if (demoMode || testMode) return;
  const started = Date.now();
  const winMs = restoreWindowMs();
  if (winMs <= 0) {
    console.log('Sala: 0 mesas (estado 0, disco 0) em 0 ms');
    stateDirty = true;
    return;
  }
  const cutoff = started - winMs;
  const saved = readState().filter(function (entry) {
    return entry && Number(entry.updatedAt) >= cutoff;
  });
  room.load(saved);
  const fromFile = room.sessions().length;
  const fromQoder = seedFacts('qoder', qoder, cutoff).length;
  const fromAg = seedFacts('antigravity', antigravity, cutoff).length;
  const fromBionic = seedFacts('bionic', bionic, cutoff).length;
  const ms = Date.now() - started;
  console.log('Sala: ' + room.sessions().length + ' mesas (estado ' + fromFile +
    ', disco ' + (fromQoder + fromAg + fromBionic) + ') em ' + ms + ' ms');
  stateDirty = true;
}

// Grava o estado so quando a sala mudou desde a ultima escrita, em .tmp + rename
// (o arquivo nunca e visto pela metade) e nunca segura o tick.
//
// O teto e so da persistencia, nunca da sala viva: no arquivo entram no maximo as
// STATE_MAX mesas mais novas (a pagina ja mostra so as 18) e nada mais velho que
// restoreWindowMs() — a mesma janela do seed do arranque.
function stateToSave(now) {
  const winMs = restoreWindowMs();
  if (winMs <= 0) return [];
  const cutoff = now - winMs;
  const list = room.dump().filter(function (entry) {
    return entry && Number(entry.updatedAt) >= cutoff;
  });
  list.sort(function (a, b) {
    const byDate = (b.updatedAt || 0) - (a.updatedAt || 0);
    if (byDate) return byDate;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return list.slice(0, STATE_MAX);
}

function saveState(now) {
  if (demoMode || testMode) return;
  let list;
  let text;
  try {
    list = stateToSave(now);
    text = JSON.stringify(list);
  } catch (error) {
    return;
  }
  let minAt = 0;
  for (let i = 0; i < list.length; i++) {
    const at = Number(list[i].updatedAt) || 0;
    if (!minAt || at < minAt) minAt = at;
  }
  if (text === lastDump) {
    stateDirty = false;
    oldestSavedAt = minAt;
    return;
  }
  const tmp = STATE_FILE + '.tmp';
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, STATE_FILE);
    lastDump = text;
    stateDirty = false;
    oldestSavedAt = minAt;
  } catch (error) {
    const errAt = Date.now();
    if (errAt - lastSaveErrorAt >= SAVE_ERROR_LOG_MS) {
      lastSaveErrorAt = errAt;
      note('nao gravei o estado da sala em ' + STATE_FILE + ': ' + errorMessage(error));
    }
    try {
      fs.unlinkSync(tmp);
    } catch (error) {
      // O arquivo temporario fica para tras; nada mais a fazer.
    }
  }
}

// O relogio da sala: o banco do Qoder (dentro do limite de 10 s do leitor), as
// mesas que mudaram, as que morreram e o estado no disco. Nenhum erro daqui pode
// derrubar o servidor, que roda o dia inteiro.
function tick() {
  const now = Date.now();
  try {
    qoder.refresh(now);
  } catch (error) {
    note('qoder.refresh: ' + errorMessage(error));
  }
  // O Bionic e o unico leitor que empilha fatos: ele nao tem hook, entao a virada
  // que o banco mostra precisa virar o aviso de sala aqui. Cada virada ja vem com
  // o tempo em que aconteceu (o `createdTimestamp` da entrada), nao o relogio do
  // tick — senao uma conversa que trabalhou a manha inteira pareceria ativa agora.
  try {
    bionic.refresh(now);
    const turns = bionic.changes();
    // Marca o estado como sujo ANTES de entregar: se um aviso lancar no meio, as
    // viradas que ja sairam continuam indo para o arquivo de estado.
    if (turns.length) stateDirty = true;
    for (const turn of turns) {
      try {
        const session = room.event(turn.body, turn.at);
        if (session) broadcast({ type: 'session', session: session });
      } catch (error) {
        // A pilha ja foi esvaziada e o leitor nao reempilha o mesmo estado: um aviso
        // que lanca nao pode congelar a mesa nem derrubar as viradas seguintes.
        note('bionic: aviso descartado (' + (turn.body && turn.body.id) + '): ' +
          errorMessage(error));
      }
    }
  } catch (error) {
    note('bionic: ' + errorMessage(error));
  }
  // A janela lateral do Antigravity (a 'Pergunta paralela') e uma conversa de
  // verdade que o app nao anuncia: sem esta batida a mesa so apareceria quando o
  // usuario reinicia o PC. O corte e curto de proposito — so o que escreveu ha
  // pouco — para a batida nao reabrir janela que ele ja fechou, e para funcionar
  // mesmo com o arranque desligado (restoreMin 0). O leitor tem teto proprio
  // (SIDE_DISCOVER_MS), entao na maior parte dos ticks isto e uma comparacao de
  // relogio. As mesas que entram vao pelo mesmo caminho das que mudaram.
  try {
    const seeded = seedFacts('antigravity', antigravity, now - SIDE_LOOKBACK_MS, 'newSides');
    for (const session of seeded) broadcast({ type: 'session', session: session });
    // Mesa nova tem de ir para o arquivo: senao o proximo arranque reabre ela
    // zerada (a pilha e as datas ficam no disco).
    if (seeded.length) stateDirty = true;
  } catch (error) {
    note('antigravity.newSides: ' + errorMessage(error));
  }
  let out;
  try {
    out = room.tick(now);
  } catch (error) {
    note('room.tick: ' + errorMessage(error));
    return;
  }
  for (const session of out.changed) broadcast({ type: 'session', session: session });
  for (const id of out.gone) broadcast({ type: 'gone', id: id });
  if (out.changed.length || out.gone.length) stateDirty = true;
  const winMs = restoreWindowMs();
  if (winMs > 0 && oldestSavedAt > 0 && now - oldestSavedAt > winMs) stateDirty = true;
  if (stateDirty) {
    try {
      saveState(now);
    } catch (error) {
      note('saveState: ' + errorMessage(error));
    }
  }
}

// ------------------------------------------------------------------- o POST

function respondJson(response, code, payload) {
  response.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache'
  });
  response.end(JSON.stringify(payload));
}

function readJsonPost(request, response, logLabel, onEnd) {
  if (request.method !== 'POST') {
    response.writeHead(405, {
      'Allow': 'POST',
      'Content-Type': 'application/json; charset=utf-8'
    });
    response.end('{"ok":false}');
    return;
  }
  const peer = request.socket.remoteAddress || '';
  if (!fromThisMachine(peer)) {
    note(logLabel + ' recusado de ' + peer);
    respondJson(response, 403, { ok: false });
    return;
  }
  const type = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    respondJson(response, 415, { ok: false });
    return;
  }
  const chunks = [];
  let size = 0;
  let over = false;
  request.on('error', function () {
    over = true;
    if (!response.headersSent) respondJson(response, 400, { ok: false });
  });
  request.on('data', function (chunk) {
    if (over) return;
    size += chunk.length;
    if (size > BODY_MAX) {
      over = true;
      chunks.length = 0;
      respondJson(response, 413, { ok: false });
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', function () {
    if (over) return;
    let parsed = null;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      parsed = null;
    }
    onEnd(parsed);
  });
}

// Um aviso de hook: {agent, id, state, event, cwd, error}.
function handleState(request, response) {
  readJsonPost(request, response, 'POST /state', function (parsed) {
    let session = null;
    if (parsed) {
      try {
        session = room.event(parsed, Date.now());
      } catch (error) {
        session = null;
      }
    }
    if (session) {
      stateDirty = true;
      broadcast({ type: 'session', session: session });
    }
    respondJson(response, 200, { ok: !!session });
  });
}

function readHooksStatus() {
  const qoderFile = process.env.ESCRITORIO_QODER_SETTINGS || path.join(HOME, '.qoder', 'settings.json');
  const agFile = process.env.ESCRITORIO_ANTIGRAVITY_HOOKS || path.join(HOME, '.gemini', 'config', 'hooks.json');
  const claudeFile = path.join(HOME, '.claude', 'settings.json');

  const qoderInfo = { fileExists: false, installed: false };
  try {
    const rawQ = fs.readFileSync(qoderFile, 'utf8');
    qoderInfo.fileExists = true;
    const objQ = JSON.parse(rawQ);
    const hooksObj = objQ && objQ.hooks;
    if (hooksObj && typeof hooksObj === 'object') {
      for (const ev of Object.keys(hooksObj)) {
        const list = hooksObj[ev];
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (item && Array.isArray(item.hooks) && item.hooks.some((h) => h && h.name === 'escritorio')) {
            qoderInfo.installed = true;
          }
        }
      }
    }
  } catch (error) {}

  const agInfo = { fileExists: false, installed: false };
  try {
    const rawA = fs.readFileSync(agFile, 'utf8');
    agInfo.fileExists = true;
    const objA = JSON.parse(rawA);
    agInfo.installed = !!(objA && objA['escritorio-pixel'] && typeof objA['escritorio-pixel'] === 'object');
  } catch (error) {}

  const claudeInfo = { fileExists: false, installed: false };
  try {
    const rawC = fs.readFileSync(claudeFile, 'utf8');
    claudeInfo.fileExists = true;
    claudeInfo.installed = rawC.indexOf('escritorio-hook') !== -1;
  } catch (error) {}

  // O Bionic nao tem hook nem arquivo de configuracao do painel: o que existe no
  // disco dele e o banco do app. `installed` e sempre falso (nao ha o que instalar)
  // e `noHook` marca a legenda honesta na plaquinha: fonte lida no disco.
  const bionicInfo = { fileExists: false, installed: false, noHook: true };
  try {
    bionicInfo.fileExists = fs.existsSync(path.join(HOME, '.lmstudio', 'apps', 'bionic'));
  } catch (error) {}

  return { qoder: qoderInfo, antigravity: agInfo, claude: claudeInfo, bionic: bionicInfo };
}

function handleApi(pathname, request, response) {
  if (pathname === '/api/config') {
    if (request.method === 'GET') {
      respondJson(response, 200, {
        config: currentConfig,
        defaults: configMod.DEFAULTS,
        hostname: os.hostname().toLowerCase() + '.local',
        ips: lanAddresses(),
        port: PORT,
        demo: liveDemo,
        bootId: BOOT_ID
      });
      return;
    }
    if (request.method === 'POST') {
      readJsonPost(request, response, 'POST /api/config', function (parsed) {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          respondJson(response, 400, { ok: false });
          return;
        }
        try {
          currentConfig = testMode ? configMod.sanitize(parsed) : configMod.save(CONFIG_FILE, parsed);
        } catch (error) {
          respondJson(response, 500, { ok: false });
          return;
        }
        room.idleExpireMs = currentConfig.idleExpireMin * 60 * 1000;
        room.sideQuietMs = currentConfig.sideQuietMin * 60 * 1000;
        stateDirty = true;
        broadcast({ type: 'config', config: currentConfig });
        respondJson(response, 200, { ok: true, config: currentConfig });
      });
      return;
    }
    response.writeHead(405, { 'Allow': 'GET, POST', 'Content-Type': 'application/json; charset=utf-8' });
    response.end('{"ok":false}');
    return;
  }
  if (pathname === '/api/clear') {
    if (request.method !== 'POST') {
      response.writeHead(405, { 'Allow': 'POST', 'Content-Type': 'application/json; charset=utf-8' });
      response.end('{"ok":false}');
      return;
    }
    const peer = request.socket.remoteAddress || '';
    if (!fromThisMachine(peer)) {
      respondJson(response, 403, { ok: false });
      return;
    }
    const gone = room.clearIdle();
    for (const id of gone) broadcast({ type: 'gone', id: id });
    if (gone.length) stateDirty = true;
    respondJson(response, 200, { ok: true, removed: gone.length });
    return;
  }
  if (pathname === '/api/demo') {
    readJsonPost(request, response, 'POST /api/demo', function (parsed) {
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        respondJson(response, 400, { ok: false });
        return;
      }
      if (parsed.enabled && !liveDemo) demoStep = 135;
      setLiveDemo(!!parsed.enabled);
      respondJson(response, 200, { ok: true, demo: liveDemo });
    });
    return;
  }
  if (pathname === '/api/sound-test') {
    readJsonPost(request, response, 'POST /api/sound-test', function (parsed) {
      const rawKind = parsed && parsed.kind;
      const kind = (rawKind === 'replied' || rawKind === 'error') ? rawKind : 'urgent';
      broadcast({ type: 'sound', kind: kind });
      respondJson(response, 200, { ok: true, kind: kind, clients: clients.size });
    });
    return;
  }
  if (pathname === '/api/hooks') {
    if (request.method !== 'GET') {
      response.writeHead(405, { 'Allow': 'GET', 'Content-Type': 'application/json; charset=utf-8' });
      response.end('{"ok":false}');
      return;
    }
    respondJson(response, 200, readHooksStatus());
    return;
  }
  respondJson(response, 404, { ok: false });
}

// ------------------------------------------------------------- a pagina estatica

// Caminho com byte nulo ('%00' decodificado): path.join e fs.readFile LANCAM NA
// HORA, fora de qualquer callback — sem esta guarda o pedido ficava pendurado sem
// resposta e a excecao caia no tratamento global do processo.
function isNullPath(pathname) {
  return pathname.indexOf('\u0000') !== -1;
}

function serveStatic(pathname, request, response) {
  if (isNullPath(pathname)) {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('caminho invalido');
    return;
  }
  try {
    if (pathname === '/') pathname = '/index.html';
    const file = path.join(PUBLIC, pathname);
    if (!file.startsWith(PUBLIC + path.sep)) {
      response.writeHead(403);
      response.end();
      return;
    }
    fs.stat(file, (statError, stat) => {
      try {
        if (statError || !stat.isFile()) {
          response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('não encontrado');
          return;
        }
        const etag = '"' + Math.floor(stat.mtimeMs).toString(36) + '-' + stat.size.toString(36) + '"';
        if (request.headers['if-none-match'] === etag) {
          response.writeHead(304, {
            'ETag': etag,
            'Cache-Control': 'no-cache'
          });
          response.end();
          return;
        }
        fs.readFile(file, (error, data) => {
          try {
            if (error) {
              response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
              response.end('não encontrado');
              return;
            }
            const ext = path.extname(file);
            const acceptGzip = /\bgzip\b/i.test(String(request.headers['accept-encoding'] || ''));
            const contentType = MIME[ext] || 'application/octet-stream';
            if (acceptGzip && GZIP_EXT[ext] && data.length >= 1024) {
              let cached = gzipCache.get(file);
              if (!cached || cached.etag !== etag) {
                if (gzipCache.size >= 32) gzipCache.clear();
                cached = { etag: etag, gz: zlib.gzipSync(data) };
                gzipCache.set(file, cached);
              }
              response.writeHead(200, {
                'Content-Type': contentType,
                'Content-Encoding': 'gzip',
                'Vary': 'Accept-Encoding',
                'ETag': etag,
                'Cache-Control': 'no-cache'
              });
              response.end(cached.gz);
              return;
            }
            response.writeHead(200, {
              'Content-Type': contentType,
              'ETag': etag,
              'Cache-Control': 'no-cache'
            });
            response.end(data);
          } catch (writeError) {
            // O socket caiu no meio da escrita: nao e excecao do processo.
            note('GET ' + pathname + ': ' + errorMessage(writeError));
          }
        });
      } catch (statWriteError) {
        note('GET ' + pathname + ': ' + errorMessage(statWriteError));
      }
    });
  } catch (error) {
    // Qualquer lancamento sincrono daqui vira resposta, nunca excecao do processo.
    note('GET ' + pathname + ': ' + errorMessage(error));
    try {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    } catch (ignored) {
      // Socket ja era; o importante e o processo seguir vivo.
    }
  }
}

function onRequest(request, response) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch (error) {
    response.writeHead(400);
    response.end();
    return;
  }
  // O aviso dos hooks vem antes do arquivo: /state nunca e uma pasta da pagina.
  if (pathname === '/state') {
    try {
      handleState(request, response);
    } catch (error) {
      note('POST /state: ' + errorMessage(error));
      if (!response.headersSent) respondJson(response, 200, { ok: false });
    }
    return;
  }
  if (pathname.indexOf('/api/') === 0) {
    try {
      handleApi(pathname, request, response);
    } catch (error) {
      note(pathname + ': ' + errorMessage(error));
      if (!response.headersSent) respondJson(response, 500, { ok: false });
    }
    return;
  }
  if (pathname === '/config') {
    serveStatic('/config.html', request, response);
    return;
  }
  serveStatic(pathname, request, response);
}

const server = http.createServer(onRequest);

// A pagina do iPad se recarrega sozinha quando algum arquivo dela muda aqui:
// assim o escritorio na tela e sempre a versao atual, sem tocar no iPad.
// So arquivos da pagina contam, e com uma pausa entre os avisos para o Windows
// nao transformar uma mudanca em varias recargas seguidas.
let reloadTimer = null;
let quietUntil = 0;
fs.watch(PUBLIC, { recursive: true }, (event, filename) => {
  if (!filename || !/\.(html|js|json)$/.test(filename)) return;
  if (filename.indexOf('config.html') !== -1) return;
  if (Date.now() < quietUntil) return;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    quietUntil = Date.now() + 3000;
    assetVer = computeAssetsVersion();
    broadcast({ type: 'reload' });
  }, 500);
});

ws.attach(server, '/ws', (client) => {
  clients.add(client);
  client.onclose = () => clients.delete(client);
  client.onmessage = (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg && msg.type === 'ping') client.send('{"type":"pong"}');
    } catch (error) {}
  };
  const sessions = liveDemo ? demoList : room.sessions();
  client.send(JSON.stringify({
    type: 'snapshot',
    sessions: sessions,
    bootId: BOOT_ID,
    assets: assetVer,
    config: currentConfig
  }));
  client.send(JSON.stringify({ type: 'status', text: statusText }));
});

function pushDemo() {
  const now = Date.now();
  if (demoStep > 0) demo.list(art, now);
  demoList = demo.list(art, now, demoStep);
  broadcast({
    type: 'snapshot',
    sessions: demoList,
    bootId: BOOT_ID,
    assets: assetVer,
    config: currentConfig
  });
}

function setLiveDemo(enabled) {
  liveDemo = !!enabled;
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
  if (liveDemo) {
    pushDemo();
    demoTimer = setInterval(pushDemo, DEMO_MS);
  } else {
    demoList = [];
    broadcast({
      type: 'snapshot',
      sessions: room.sessions(),
      bootId: BOOT_ID,
      assets: assetVer,
      config: currentConfig
    });
  }
}

if (demoMode) {
  setLiveDemo(true);
} else if (!testMode) {
  setInterval(function () {
    try {
      tick();
    } catch (error) {
      note('tick: ' + errorMessage(error));
    }
  }, TICK_MS);
}

seedRoom();
setStatus('');

// Porta tomada ou proibida: sem isto o erro do listen caia no tratamento global,
// imprimia e deixava um processo vivo que nao atendia ninguem (o zumbi do start
// automatico do Windows). Avisa no log e sai com erro para o script poder ver.
server.on('error', function (error) {
  note('nao consegui escutar a porta ' + PORT + ': ' + errorMessage(error));
  if (!server.listening) process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Escritório Pixel no ar.');
  for (const address of lanAddresses()) console.log('  http://' + address + ':' + PORT + '/');
  if (demoMode) console.log('  (fonte de teste: chats de mentira)');
  if (testMode) console.log('  (--test: sem tick, sem gravar estado, sem varrer o disco)');
});

function lanAddresses() {
  const out = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const entry of interfaces[name] || []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  return out;
}

// Ultima rede de protecao: o escritorio roda o dia inteiro, e um erro que escapou
// de tudo tem de ser um aviso no log, nao o fim da sala.
process.on('uncaughtException', function (error) {
  note('excecao escapar: ' + errorMessage(error) + '\n' + (error && error.stack));
});
