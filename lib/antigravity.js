'use strict';

// O que o Antigravity faz de verdade, lido na pasta da conversa.
//
// O aviso do hook nao cobre duas coisas, e as duas so existem no disco:
//   - o NOME do chat: o payload nao traz titulo (title = null), entao duas
//     conversas na mesma pasta do workspace sairiam com o mesmo nome na mesa.
//     O nome real esta no campo `title` de
//     ~/.gemini/<superficie>/annotations/<uuid>.pbtxt (as primeiras linhas);
//   - o TRABALHO em segundo plano: numa tarefa assim o Antigravity nao manda
//     aviso nenhum (o turno acaba, a sala ficaria quieta, e o trabalho continua).
//     Entao "esta trabalhando" vem da DATA de modificacao dos arquivos de
//     brain/<uuid>/.system_generated: tasks/task-N.log = subtarefa,
//     logs/transcript*.jsonl ou steps/N/output.txt = o modelo trabalhando.
//     Uma tarefa que roda calada (so escreve de vez em quando) passa dos 20 s de
//     LIVE_MS e a mesa parava no meio do trabalho: por isso a tarefa ABERTA
//     (log sem steps/N/output.txt) conta como rodando por OPEN_MS.
//   - a PERGUNTA PARALELA (a janela lateral que abre dentro de um chat): o filho
//     tem a propria pasta em brain/<uuid>/.system_generated, mas NAO tem
//     anotacao. Quem lista os filhos e o chat dono, no mesmo pbtxt, com
//     `side_question_cascade_ids:"<uuid>"` e `side_question_titles:{key:"<uuid>"
//     value:"<nome>"}`. Sem ler a lista do pai o filho ficava invisivel: tinha
//     atividade no disco mas nenhum lugar guardando o nome dele.
//
// Este modulo so le: fs.stat das datas e o comeco do arquivo de anotacoes. O
// conteudo da conversa nunca e lido, e nada aqui e escrito.
//
// Interface (id = 'antigravity:<uuid>'), chamada pela sala no tick dela:
//   note(id)        a sala viu o id pela primeira vez: acha a pasta e le o nome
//   title(id)       o nome do chat, ou '' quando nao ha anotacao
//   activity(id)    {kind: 'task'|'talk', at} se houve escrita nos ultimos
//                   LIVE_MS, senao null. A janela de 20 s mora AQUI e so aqui:
//     a sala nao limita a idade da escrita, entao uma escrita de uma hora atras
//     devolvida aqui manteria a mesa trabalhando para sempre.
//                   Tarefa aberta (log sem output, dentro de OPEN_MS) devolve
//                   {kind: 'task', at, open: true}: a sala mantem a mesa
//                   trabalhando sem mexer no relogio dela.
//   exists(id)      false quando a pasta da conversa nao existe mais (a mesa sai)
//   isSide(id)      true quando a conversa e uma janela lateral (pergunta
//                   paralela) de outra: ela nao tem anotacao propria, o selo vem
//                   da lista `side_question_*` do chat dono.
//   recent(cutoff)  [{id, label, folder, updatedAt, side}] das conversas escritas
//                   depois de cutoff E que tem titulo; as sem titulo entram na
//                   sala com o primeiro aviso, para nao ocupar mesa com nome de
//                   mentira. `updatedAt` e a data do arquivo mais novo. Uma
//                   pergunta paralela nao tem anotacao, mas tem titulo na lista
//                   do dono, entao ela entra aqui com `side: true`.
//   newSides(cutoff)  as janelas lateras ainda nao anunciadas, no mesmo formato
//                   de `recent` e com o mesmo corte de idade. Chamado pelo tick do
//                   servidor, que nao pode contar com o aviso do app para elas;
//                   tem teto proprio de SIDE_DISCOVER_MS e anuncia cada filha uma
//                   vez.
//
// Nenhum relogio, nenhum watch: quem bate aqui e o tick da sala, a cada 2 s.

var fs = require('fs');
var os = require('os');
var path = require('path');

// As superficies do Antigravity, cada uma com a sua pasta em ~/.gemini: o app,
// a CLI e a IDE. A mesma conversa existe em uma delas.
var SURFACES = ['antigravity', 'antigravity-cli', 'antigravity-ide'];

var LIVE_MS = 20000;    // escrita nos ultimos 20 s = o chat esta trabalhando
var OPEN_MS = 3600000;  // tarefa aberta sem escrever: 1 h (o log so recebe linhas de vez em quando)
var TAIL = 3;           // quantos arquivos mais novos de cada pasta entram na conta
var TITLE_BYTES = 4096; // o `title` vem no comeco do arquivo de anotacoes
var TITLE_MAX = 120;    // nome maior que isso nao cabe na mesa de qualquer jeito
var SIDE_MAX = 24;      // perguntas paralelas lembradas de um mesmo chat dono
var SIDE_TOTAL_MAX = 512;   // teto de filhos lembrados no total (uso 24/7)
var SIDE_STAMP_MAX = 2048;  // teto de anotacoes ja olhadas na varredura
var SIDE_SCAN_MS = 5000; // de quanto em quanto tempo a varredura das anotacoes roda
var SIDE_DISCOVER_MS = 10000; // de quanto em quanto tempo a sala e avisada de janela nova
var ITEMS_MAX = 128;    // teto do cache de conversas em memoria (uso 24/7)
var TAIL_BYTES = 32768;          // ultimos bytes de transcript.jsonl (classifica espera + subagente pendente)
var APPROVAL_GRACE_MS = 4000;    // espera curta antes de tratar BypassSandbox/Feedback como pendente do usuario
var WAIT_MS = 30 * 60 * 1000;    // janela maxima mantendo estado de pergunta/aprovacao aberta

function trimItems(items) {
  var keys = Object.keys(items);
  if (keys.length <= ITEMS_MAX) return;
  var cut = keys.length - ITEMS_MAX;
  for (var i = 0; i < cut; i++) delete items[keys[i]];
}

// So um uuid CANONICO de verdade vira caminho de arquivo: 8-4-4-4-12 em
// hexadecimal, com ou sem tracos — a mesma regra do hook (UUID_RE em
// hooks/escritorio-hook.js). Antes o leitor aceitava qualquer mistura de 20 a 40
// hex/tracos ('aaaa-bbbb-cccc' passava). O nu de 32 e o maiusculo continuam
// valendo porque o normalizeUuid abaixo os converte antes do uso. Um id com
// '.', '/' ou '\\' nunca passa.
var UUID_RE = /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;
var BARE_UUID_RE = /^[0-9a-f]{32}$/;

function numberIn(name) {
  var match = name.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : -1;
}

function mtimeOf(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch (error) {
    return 0;
  }
}

function namesOf(dir) {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    return [];
  }
}

// A data mais nova entre os TAIL arquivos mais recentes de uma pasta, em uma
// unica passada O(N). `checkOutputTxt` so vale para `steps/` (em `tasks/` os
// itens ja sao arquivos .log).
function newestStamp(dir, checkOutputTxt) {
  var names = namesOf(dir);
  var top = [];
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var num = numberIn(name);
    var last = top[top.length - 1];
    if (top.length < TAIL || num > last.num || (num === last.num && name < last.name)) {
      var pos = top.length;
      while (pos > 0) {
        var prev = top[pos - 1];
        if (num > prev.num || (num === prev.num && name < prev.name)) pos--;
        else break;
      }
      top.splice(pos, 0, { name: name, num: num });
      if (top.length > TAIL) top.pop();
    }
  }
  var stamp = 0;
  for (var j = 0; j < top.length; j++) {
    var entry = path.join(dir, top[j].name);
    stamp = Math.max(stamp, mtimeOf(entry));
    if (checkOutputTxt) stamp = Math.max(stamp, mtimeOf(path.join(entry, 'output.txt')));
  }
  return stamp;
}

// As duas datas de uma pasta `.system_generated`, na mesma conta para o
// `activity` do tick e para o `recent` do reinicio: `talk` = a conversa
// escrevendo, `task` = tarefa em segundo plano.
function stampsOf(sysDir) {
  return {
    talk: Math.max(
      mtimeOf(path.join(sysDir, 'logs', 'transcript.jsonl')),
      mtimeOf(path.join(sysDir, 'logs', 'transcript_full.jsonl')),
      newestStamp(path.join(sysDir, 'steps'), true)
    ),
    task: newestStamp(path.join(sysDir, 'tasks'), false)
  };
}

// A data do log da tarefa ABERTA mais recente (0 quando nao ha nenhuma): existe
// tasks/task-N.log e NAO existe steps/N/output.txt. O Antigravity grava o
// output.txt no mesmo segundo em que fecha a tarefa (medido em 2026-12-15: 11 de
// 11 tarefas fechadas), entao log sem output e a tarefa rodando — mesmo que ela
// fique minutos sem escrever nada. `closed` guarda as tarefas ja vistas fechadas
// (uma vez fechadas, ficam): depois da primeira varredura so as tarefas novas
// custam um stat por tick.
function openTaskStamp(sysDir, closed) {
  var dir = path.join(sysDir, 'tasks');
  var names = namesOf(dir);
  var stamp = 0;
  for (var i = 0; i < names.length; i++) {
    var match = names[i].match(/^task-(\d+)\.log$/);
    if (!match) continue;
    var num = match[1];
    if (closed && closed[num]) continue;
    if (fs.existsSync(path.join(sysDir, 'steps', num, 'output.txt'))) {
      if (closed) closed[num] = true;
      continue;
    }
    var at = mtimeOf(path.join(dir, names[i]));
    if (at > stamp) stamp = at;
  }
  return stamp;
}

function readHead(file, limit) {
  var handle;
  try {
    handle = fs.openSync(file, 'r');
  } catch (error) {
    return '';
  }
  try {
    var buffer = Buffer.alloc(limit);
    var count = fs.readSync(handle, buffer, 0, limit, 0);
    return buffer.slice(0, count).toString('utf8');
  } catch (error) {
    return '';
  } finally {
    try {
      fs.closeSync(handle);
    } catch (error) {
      // Ja estava fechado; nao ha o que fazer.
    }
  }
}

function readTail(file, limit) {
  var handle;
  try {
    handle = fs.openSync(file, 'r');
  } catch (error) {
    return { text: '', partial: false };
  }
  try {
    var stat = fs.fstatSync(handle);
    var size = stat.size || 0;
    if (size <= 0) return { text: '', partial: false };
    var start = Math.max(0, size - limit);
    var len = size - start;
    var buffer = Buffer.alloc(len);
    var count = fs.readSync(handle, buffer, 0, len, start);
    return { text: buffer.slice(0, count).toString('utf8'), partial: start > 0 };
  } catch (error) {
    return { text: '', partial: false };
  } finally {
    try { fs.closeSync(handle); } catch (error) {}
  }
}

function isSubagentTranscript(file) {
  var head = readHead(file, 512);
  if (!head) return false;
  var nl = head.indexOf('\n');
  var line = (nl === -1 ? head : head.slice(0, nl)).trim();
  if (!line || line.charAt(0) !== '{') return false;
  var contentIdx = line.indexOf('"content":');
  var prefix = contentIdx !== -1 ? line.slice(0, contentIdx) : line;
  if (/"source"\s*:\s*"SYSTEM"/.test(prefix) && /"type"\s*:\s*"SYSTEM_MESSAGE"/.test(prefix)) {
    return true;
  }
  try {
    var first = JSON.parse(line);
    return !!(first && typeof first === 'object' &&
      first.type === 'SYSTEM_MESSAGE' && first.source === 'SYSTEM');
  } catch (error) {
    return false;
  }
}

function endsWithQuestion(content) {
  if (typeof content !== 'string' || !content) return false;
  var lines = content.split(/\r?\n/);
  var last = '';
  for (var i = lines.length - 1; i >= 0; i--) {
    var line = lines[i].trim();
    if (!line || /^[-*_`]{3,}$/.test(line)) continue;
    last = line;
    break;
  }
  if (!last) return false;
  last = last.replace(/[*_`"'»”)\]\s]+$/, '');
  return last.slice(-1) === '?';
}

function isTrueFlag(value) {
  return value === true || value === 'true';
}

function parseArgsObj(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      var parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (error) {}
  }
  return null;
}

function classifyTranscriptEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
  var type = typeof entry.type === 'string' ? entry.type : '';
  if (!type) return '';
  if (type === 'PLANNER_RESPONSE') {
    var calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
    if (calls.length > 0) {
      for (var i = 0; i < calls.length; i++) {
        var tc = calls[i];
        var name = tc && typeof tc.name === 'string' ? tc.name : '';
        if (name === 'ask_question' || name === 'ask_user_question' || name === 'notify_user') {
          return 'wait_now';
        }
        var args = tc ? parseArgsObj(tc.args) : null;
        if (name === 'run_command' && args && isTrueFlag(args.BypassSandbox)) {
          return 'wait_grace';
        }
        if (args && isTrueFlag(args.RequestFeedback)) {
          return 'wait_grace';
        }
        var meta = args ? parseArgsObj(args.ArtifactMetadata) : null;
        if (meta && isTrueFlag(meta.RequestFeedback)) {
          return 'wait_grace';
        }
      }
      return 'working';
    }
    return endsWithQuestion(entry.content) ? 'question' : 'done';
  }
  return 'working';
}

function readTailState(item, knownSubagents) {
  var file = path.join(item.dir, 'logs', 'transcript.jsonl');
  var stamp = mtimeOf(file);
  if (!stamp) {
    item.tailAt = 0;
    item.tailInfo = null;
    return null;
  }
  if (stamp === item.tailAt) return item.tailInfo;
  item.tailAt = stamp;
  item.tailInfo = null;

  var chunk = readTail(file, TAIL_BYTES);
  if (!chunk.text) return null;
  var lines = chunk.text.split(/\r?\n/);
  var first = chunk.partial ? 1 : 0;
  var lastKind = '';
  var pendingSubs = Object.create(null);

  for (var i = first; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line || line.charAt(0) !== '{') continue;
    try {
      var parsed = JSON.parse(line);
      var k = classifyTranscriptEntry(parsed);
      if (k) lastKind = k;
      if (parsed && parsed.type === 'GENERIC' && typeof parsed.content === 'string' &&
          parsed.content.indexOf('Created the following subagent:') !== -1) {
        var subMatch = parsed.content.match(/"conversationId"\s*:\s*"([0-9a-fA-F-]{32,36})"/);
        if (subMatch && UUID_RE.test(subMatch[1])) {
          var subUuid = normalizeUuid(subMatch[1]);
          var createdMs = parsed.created_at ? Date.parse(parsed.created_at) : NaN;
          pendingSubs[subUuid] = Number.isFinite(createdMs) ? createdMs : stamp;
          if (knownSubagents) knownSubagents[subUuid] = true;
        }
      } else if (parsed && parsed.type === 'SYSTEM_MESSAGE' && typeof parsed.content === 'string') {
        var senderMatch = parsed.content.match(/sender=([0-9a-fA-F-]{32,36})/);
        if (senderMatch && UUID_RE.test(senderMatch[1])) {
          delete pendingSubs[normalizeUuid(senderMatch[1])];
        }
      }
    } catch (error) {}
  }

  var pendingSubAt = 0;
  var subKeys = Object.keys(pendingSubs);
  for (var j = 0; j < subKeys.length; j++) {
    if (pendingSubs[subKeys[j]] > pendingSubAt) pendingSubAt = pendingSubs[subKeys[j]];
  }
  if (lastKind || pendingSubAt > 0) {
    item.tailInfo = { kind: lastKind || 'working', at: stamp, pendingSubAt: pendingSubAt };
    return item.tailInfo;
  }
  return null;
}

// O `title:"..."` do arquivo de anotacoes, ou '' quando nao ha. O arquivo grava
// o texto em UTF-8; os escapes do formato (`\"`, `\u00ed`) viram letra.
function titleFromHead(head) {
  var match = head.match(/^title:"((?:[^"\\]|\\.)*)"/);
  if (!match) return '';
  return unescapeText(match[1]).replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
}

// As perguntas paralelas ('Pergunta paralela: ...' na janela do Antigravity). O
// programa NAO cria arquivo de anotacao para elas: o que existe e a lista no
// pbtxt do chat dono — `side_question_cascade_ids:"<uuid>"` repetido e
// `side_question_titles:{key:"<uuid>" value:"<nome>"}` — mais a pasta da
// conversa em brain/<uuid>/. Sem essa lista a mesa do filho nasce sem nome (e o
// escritorio nao sabe que e janela lateral, entao nao poe o prisma de SIDE).
function sideFromHead(head) {
  var ids = [];
  var titles = {};
  var seen = Object.create(null);
  var m, re = /side_question_cascade_ids:"([0-9a-fA-F-]{32,36})"/g;
  while ((m = re.exec(head))) {
    var u = normalizeUuid(m[1]);
    if (!UUID_RE.test(u) || seen[u]) continue;
    seen[u] = 1;
    titles[u] = '';
    ids.push(u);
    if (ids.length >= SIDE_MAX) break;
  }
  re = /side_question_titles:\{\s*key:"([0-9a-fA-F-]{32,36})"\s*value:"((?:[^"\\]|\\.)*)"/g;
  while ((m = re.exec(head))) {
    var k = normalizeUuid(m[1]);
    if (!UUID_RE.test(k)) continue;
    if (!seen[k]) {
      if (ids.length >= SIDE_MAX) continue;
      seen[k] = 1;
      ids.push(k);
    }
    titles[k] = unescapeText(m[2]).replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
  }
  return { ids: ids, titles: titles };
}

function titleOf(file) {
  return titleFromHead(readHead(file, TITLE_BYTES));
}

function viewedAtOf(head) {
  var match = head.match(/last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?/);
  if (!match) return 0;
  var sec = parseInt(match[1], 10);
  var nanos = match[2] ? parseInt(match[2], 10) : 0;
  return sec * 1000 + Math.floor(nanos / 1e6);
}

function unescapeText(text) {
  return text.replace(/\\(["'\\nrt]|u[0-9a-fA-F]{4})/g, function (all, code) {
    if (code.slice(0, 1) === 'u') return String.fromCharCode(parseInt(code.slice(1), 16));
    if (code === 'n') return '\n';
    if (code === 'r') return '\r';
    if (code === 't') return '\t';
    return code;
  });
}

// O uuid do Antigravity pode chegar em maiusculo ou sem os tracos (e o texto que
// o agente botou no payload); a pasta em disco e minuscula com tracos.
function normalizeUuid(uuid) {
  var text = uuid.toLowerCase();
  if (BARE_UUID_RE.test(text)) {
    return text.slice(0, 8) + '-' + text.slice(8, 12) + '-' + text.slice(12, 16) +
      '-' + text.slice(16, 20) + '-' + text.slice(20);
  }
  return text;
}

// 'antigravity:<uuid>' -> o uuid do disco; '' para qualquer outra coisa (outro
// agente, id vazio, texto com ponto ou barra). Nada aqui monta caminho com
// texto que nao passou por UUID_RE.
function parse(id) {
  var text = String(id || '');
  var cut = text.indexOf(':');
  if (cut === -1 || text.slice(0, cut) !== 'antigravity') return '';
  var uuid = text.slice(cut + 1);
  if (!UUID_RE.test(uuid)) return '';
  return normalizeUuid(uuid);
}

// O nome e a data de visualizacao do chat, quando o arquivo de anotacoes mudou.
// `reader` (opcional) e quem guarda a lista de perguntas paralelas do dono.
function readNotes(item, reader) {
  var stamp = mtimeOf(item.notes);
  if (!stamp || stamp === item.titleAt) return;
  item.titleAt = stamp;
  var head = readHead(item.notes, TITLE_BYTES);
  item.title = titleFromHead(head);
  item.viewedAt = viewedAtOf(head);
  if (reader && item.uuid) reader.recordSide(head, item.uuid);
}

Antigravity.prototype.recordSide = function (head, owner) {
  if (!head || head.indexOf('side_question') === -1) return;
  var achados = sideFromHead(head);
  for (var i = 0; i < achados.ids.length; i++) {
    var kid = achados.ids[i];
    if (kid === owner) continue;
    this.sideKids[kid] = owner;
    if (achados.titles[kid]) this.sideTitles[kid] = achados.titles[kid];
  }
};

// Varre os arquivos de anotacao atras de pais de pergunta paralela. O arquivo ja
// e lido por inteiro quando o dono entra na sala; a varredura existe para o filho
// que chegou antes do dono. Ela so abre o arquivo cuja data mudou desde a ultima
// passada, entao depois da primeira o preco e um fs.stat por anotacao.
Antigravity.prototype.scanSide = function (now) {
  if (now - this.sideScanAt < SIDE_SCAN_MS) return;
  this.sideScanAt = now;
  // Uso 24/7: as listas tem teto. Estourou, joga tudo fora e refaz na mesma
  // passada — um filho esquecido e pior que uma varredura a mais.
  if (Object.keys(this.sideKids).length > SIDE_TOTAL_MAX ||
      Object.keys(this.sideStamps).length > SIDE_STAMP_MAX) {
    this.sideKids = Object.create(null);
    this.sideTitles = Object.create(null);
    this.sideStamps = Object.create(null);
    this.sideSeen = Object.create(null);
  }
  var gemini = path.join(this.home, '.gemini');
  for (var i = 0; i < SURFACES.length; i++) {
    var dir = path.join(gemini, SURFACES[i], 'annotations');
    var files = namesOf(dir);
    for (var j = 0; j < files.length; j++) {
      var name = files[j];
      if (name.slice(-6) !== '.pbtxt') continue;
      var owner = normalizeUuid(name.slice(0, -6));
      if (!UUID_RE.test(owner)) continue;
      var file = path.join(dir, name);
      var stamp = mtimeOf(file);
      var key = SURFACES[i] + '/' + name;
      if (!stamp || this.sideStamps[key] === stamp) continue;
      this.sideStamps[key] = stamp;
      this.recordSide(readHead(file, TITLE_BYTES), owner);
    }
  }
};

// As janelas lateras que o servidor ainda nao mostrou na sala. A sala nao pode
// contar com um aviso do app para elas — o filho nao tem anotacao e nenhum dos
// quatro eventos do Antigravity e garantido para a janela —, entao a batida vem
// daqui: sem esta passada a mesa so apareceria no proximo arranque. Devolve o
// mesmo formato de `recent`, e so fala delas de proposito: rodar `recent` na
// batida reabriria o chat que o usuario acabou de fechar.
// Cada filha e anunciada uma vez; a sala ja tem as outras.
Antigravity.prototype.newSides = function (cutoff) {
  var now = Date.now();
  if (now - this.sideFindAt < SIDE_DISCOVER_MS) return [];
  this.sideFindAt = now;
  var limit = Number(cutoff);
  if (!Number.isFinite(limit)) limit = 0;
  this.scanSide(now);
  var out = [];
  var kids = Object.keys(this.sideKids);
  for (var i = 0; i < kids.length; i++) {
    var uuid = kids[i];
    if (this.sideSeen[uuid]) continue;
    var label = this.sideTitles[uuid];
    // sem nome nao entra (a mesma regra de `recent`): fica para a proxima batida,
    // quando o pai tiver escrito o titulo na lista
    if (!label) continue;
    var item = this.entry(uuid);
    if (!item || !item.dir) continue;
    var stamps = stampsOf(item.dir);
    var at = Math.max(stamps.talk, stamps.task);
    // janela antiga que ele nao abriu agora: nao ocupa mesa
    if (at <= limit) continue;
    this.sideSeen[uuid] = 1;
    out.push({ id: 'antigravity:' + uuid, label: label, folder: '', updatedAt: at, side: true });
  }
  out.sort(function (a, b) {
    return b.updatedAt - a.updatedAt;
  });
  return out;
};

function Antigravity(options) {
  options = options || {};
  this.home = options.home || os.homedir();
  this.liveMs = options.liveMs || LIVE_MS;
  this.openMs = options.openMs || OPEN_MS;
  this.waitMs = options.waitMs || WAIT_MS;
  this.approvalGraceMs = (options.approvalGraceMs >= 0) ? options.approvalGraceMs : APPROVAL_GRACE_MS;
  // uuid -> {root, brain, dir, notes, title, titleAt}
  this.items = {};
  this.knownSubagents = Object.create(null);
  // Perguntas paralelas: filho -> dono, filho -> nome, anotacao -> data lida,
  // filho -> ja anunciada para a sala.
  this.sideKids = Object.create(null);
  this.sideTitles = Object.create(null);
  this.sideStamps = Object.create(null);
  this.sideSeen = Object.create(null);
  this.sideScanAt = 0;
  this.sideFindAt = 0;
}

// A pasta da conversa, achada nas tres superficies e guardada no item so
// quando existir no disco (evita acumular fantasmas na memoria 24/7).
Antigravity.prototype.entry = function (uuid) {
  var item = this.items[uuid];
  if (item && item.root) return item;
  var gemini = path.join(this.home, '.gemini');
  for (var i = 0; i < SURFACES.length; i++) {
    var root = path.join(gemini, SURFACES[i]);
    var brain = path.join(root, 'brain', uuid);
    if (fs.existsSync(brain)) {
      item = {
        root: root,
        uuid: uuid,
        brain: brain,
        dir: path.join(brain, '.system_generated'),
        notes: path.join(root, 'annotations', uuid + '.pbtxt'),
        title: '',
        titleAt: 0,
        viewedAt: 0,
        tailAt: 0,
        tailInfo: null,
        subagent: null,
        closed: {}
      };
      this.items[uuid] = item;
      trimItems(this.items);
      return item;
    }
  }
  return { root: '', brain: '', dir: '', notes: '', title: '', titleAt: 0, viewedAt: 0 };
};

// A sala esta vendo este id pela primeira vez: localizar a pasta e ler o nome na
// hora, para a mesa ja nascer com o nome certo.
Antigravity.prototype.note = function (id) {
  var uuid = parse(id);
  if (!uuid) return;
  var item = this.entry(uuid);
  if (item.notes) readNotes(item, this);
};

// O nome do chat, quando o Antigravity tem; '' quando nao. Uma pergunta paralela
// nao tem anotacao propria: o nome vem da lista do chat dono.
Antigravity.prototype.title = function (id) {
  var uuid = parse(id);
  if (!uuid) return '';
  var item = this.items[uuid];
  if (!item) return this.sideTitles[uuid] || '';
  // A anotacao pode chegar depois do primeiro aviso; o nome acompanha.
  readNotes(item, this);
  return item.title || this.sideTitles[uuid] || '';
};

// Quando o usuario visualizou o chat pela ultima vez (ms), ou 0 se desconhecido.
Antigravity.prototype.viewedAt = function (id) {
  var uuid = parse(id);
  if (!uuid) return 0;
  var item = this.items[uuid];
  if (!item) return 0;
  readNotes(item, this);
  return item.viewedAt || 0;
};

// A conversa e uma janela lateral (pergunta paralela) de outra? O selo vem do
// pbtxt do dono, entao quando ainda nao sabemos, uma varredura e tentada.
Antigravity.prototype.isSide = function (id) {
  var uuid = parse(id);
  if (!uuid) return false;
  if (this.sideKids[uuid]) return true;
  this.scanSide(Date.now());
  return !!this.sideKids[uuid];
};

// A conversa ainda existe? Sem pasta achada, a busca e refeita (a conversa pode
// ter aparecido depois do aviso). O cache mantem ate ITEMS_MAX itens em memoria.
Antigravity.prototype.exists = function (id) {
  var uuid = parse(id);
  if (!uuid) return false;
  var item = this.entry(uuid);
  return !!item.brain && fs.existsSync(item.brain);
};

Antigravity.prototype.isSubagent = function (id) {
  var uuid = parse(id);
  if (!uuid) return false;
  // Uma pergunta paralela e uma mesa com dono, nao um agente em segundo plano: o
  // transcript dela comeca com o texto do usuario (que pode passar dos 3000 bytes
  // da regra de baixo) e a sala tiraria da mesa o chat que o Yury acabou de abrir.
  this.scanSide(Date.now());
  if (this.sideKids[uuid]) return false;
  if (this.knownSubagents[uuid] === true) return true;
  var item = this.entry(uuid);
  if (!item || !item.dir) return false;
  if (item.notes && fs.existsSync(item.notes)) {
    item.subagent = false;
    return false;
  }
  if (item.subagent === true) return true;
  var tr = path.join(item.dir, 'logs', 'transcript.jsonl');
  if (fs.existsSync(tr)) {
    if (isSubagentTranscript(tr)) {
      item.subagent = true;
      this.knownSubagents[uuid] = true;
      return true;
    }
  }
  return false;
};

// {kind: 'task'|'talk', at: ms} quando a conversa esta escrevendo agora; senao
// null. `task` = tarefa em segundo plano; `talk` = o modelo trabalhando. A
// janela de LIVE_MS e aplicada aqui, no unico lugar. Tarefa aberta (log sem
// output) devolve `open: true` e vale por OPEN_MS: e ela que mantem o subagente
// na mesa enquanto a tarefa roda calada.
Antigravity.prototype.activity = function (id) {
  var uuid = parse(id);
  if (!uuid) return null;
  var item = this.items[uuid];
  if (!item || !item.dir) return null;
  var now = Date.now();
  var tail = readTailState(item, this.knownSubagents);

  // 1. Pergunta explicita (ask_question / notify_user): espera imediata.
  if (tail && tail.kind === 'wait_now' && now - tail.at < this.waitMs) {
    return { kind: 'wait', at: tail.at, wait: true };
  }
  // 2. Pedido de aprovacao (BypassSandbox / RequestFeedback) parado alem do grace curto.
  if (tail && tail.kind === 'wait_grace' &&
      now - tail.at >= this.approvalGraceMs && now - tail.at < this.waitMs) {
    return { kind: 'wait', at: tail.at, wait: true };
  }

  var stamps = stampsOf(item.dir);
  var open = openTaskStamp(item.dir, item.closed);
  if (open && now - open < this.openMs) return { kind: 'task', at: open, open: true };
  if (tail && tail.pendingSubAt && now - tail.pendingSubAt < this.openMs) {
    return { kind: 'task', at: tail.pendingSubAt, open: true };
  }

  // 3. Turno finalizado em texto: com '?' vira pergunta; sem '?' nao sobrescreve Stop/attention.
  if (tail && tail.kind === 'question') {
    if (stamps.task >= tail.at && now - stamps.task < this.liveMs) {
      return { kind: 'task', at: stamps.task };
    }
    if (now - tail.at < this.liveMs) return { kind: 'question', at: tail.at };
    return null;
  }
  if (tail && tail.kind === 'done') {
    if (stamps.task >= tail.at && now - stamps.task < this.liveMs) {
      return { kind: 'task', at: stamps.task };
    }
    return null;
  }

  if (stamps.task >= stamps.talk && now - stamps.task < this.liveMs) {
    return { kind: 'task', at: stamps.task };
  }
  if (now - stamps.talk < this.liveMs) return { kind: 'talk', at: stamps.talk };
  return null;
};

// Uma volta so pelas pastas `brain` das superficies, para o reinicio: o que foi
// escrito depois de `cutoff` e tem titulo, da mais nova para a mais velha. So
// fs.stat e o comeco da anotacao — o corte de idade acontece antes de abrir
// qualquer arquivo, entao o preco e uma leitura por conversa viva.
Antigravity.prototype.recent = function (cutoff) {
  var limit = Number(cutoff);
  if (!Number.isFinite(limit)) limit = 0;
  var out = [];
  var gemini = path.join(this.home, '.gemini');
  // A pergunta paralela nao tem anotacao propria: o nome dela mora na anotacao do
  // chat dono, entao a lista do pai precisa ser lida antes de cortar por titulo.
  this.scanSide(Date.now());
  for (var i = 0; i < SURFACES.length; i++) {
    var root = path.join(gemini, SURFACES[i]);
    var uuids = namesOf(path.join(root, 'brain'));
    for (var j = 0; j < uuids.length; j++) {
      var uuid = uuids[j];
      // nada que nao seja conversa (pasta de lixo, nome com ponto) entra na sala
      if (!UUID_RE.test(uuid)) continue;
      var stamps = stampsOf(path.join(root, 'brain', uuid, '.system_generated'));
      var at = Math.max(stamps.talk, stamps.task);
      if (at <= limit) continue;
      var label = titleOf(path.join(root, 'annotations', uuid + '.pbtxt'));
      var side = !!this.sideKids[uuid];
      if (!label) {
        label = this.sideTitles[uuid] || '';
        side = side || !!label;
      }
      // sem titulo a mesa ocuparia um lugar com nome de mentira: fica de fora
      if (!label) continue;
      out.push({ id: 'antigravity:' + uuid, label: label, folder: '', updatedAt: at, side: side });
    }
  }
  out.sort(function (a, b) {
    return b.updatedAt - a.updatedAt;
  });
  return out;
};

module.exports = {
  Antigravity: Antigravity,
  parse: parse,
  LIVE_MS: LIVE_MS
};
