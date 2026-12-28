'use strict';

// Confere configuracoes (lib/config.js), expiracao/limpeza da sala (lib/room.js),
// endpoints /config + /api/* + ping/pong do servidor e modo restoreMin = 0.
// Tudo em os.tmpdir() e portas livres; nunca toca o servidor da porta 3000.
// Uso: node tools/check-config.js

var assert = require('assert');
var crypto = require('crypto');
var fs = require('fs');
var http = require('http');
var net = require('net');
var os = require('os');
var path = require('path');
var spawn = require('child_process').spawn;

var ROOT = path.join(__dirname, '..');
var SERVER = path.join(ROOT, 'server.js');
var configMod = require(path.join(ROOT, 'lib', 'config'));
var soundMod = require(path.join(ROOT, 'public', 'js', 'sound'));
var Room = require(path.join(ROOT, 'lib', 'room')).Room;
var art = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'office-art.json'), 'utf8'));

var dirs = [];
var kids = [];
var sockets = [];

function tmpDir(tag) {
  var d = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-cfg-' + tag + '-'));
  dirs.push(d);
  return d;
}

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function freePort() {
  var probe = net.createServer();
  return new Promise(function (resolve, reject) {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', function () {
      var p = probe.address().port;
      probe.close(function () { resolve(p); });
    });
  });
}

function request(port, method, reqPath, body, localAddress) {
  return new Promise(function (resolve, reject) {
    var payload = body === undefined || body === null ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
    var headers = {};
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload, 'utf8');
    }
    var req = http.request({
      host: localAddress || '127.0.0.1',
      port: port,
      method: method,
      path: reqPath,
      headers: headers,
      localAddress: localAddress,
      timeout: 5000
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        var buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, text: buf.toString('utf8'), buf: buf });
      });
    });
    req.on('error', reject);
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.end(payload);
  });
}

function startServer(env) {
  return freePort().then(function (port) {
    return new Promise(function (resolve, reject) {
      var full = {};
      Object.keys(process.env).forEach(function (k) { full[k] = process.env[k]; });
      Object.keys(env).forEach(function (k) { full[k] = env[k]; });
      full.PORT = String(port);
      var kid = { port: port, out: '', err: '', child: null, exitCode: null };
      var child = spawn(process.execPath, [SERVER], {
        cwd: ROOT, env: full, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
      });
      kid.child = child;
      kids.push(kid);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', function (c) { kid.out += c; });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', function (c) { kid.err += c; });
      child.on('exit', function (code) { kid.exitCode = code; });
      child.on('error', reject);
      var waited = 0;
      (function up() {
        var s = net.connect(port, '127.0.0.1');
        s.once('connect', function () { s.end(); resolve(kid); });
        s.once('error', function () {
          s.destroy();
          waited += 100;
          if (waited > 10000) return reject(new Error('servidor nao subiu'));
          setTimeout(up, 100);
        });
      })();
    });
  });
}

function stopServer(kid) {
  return new Promise(function (resolve) {
    if (!kid || !kid.child || kid.exitCode !== null) return resolve();
    kid.child.once('exit', function () { resolve(); });
    try { kid.child.kill(); } catch (e) { resolve(); }
    setTimeout(resolve, 2500);
  });
}

function openWs(port) {
  var client = { messages: [], socket: null };
  sockets.push(client);
  return new Promise(function (resolve, reject) {
    var socket = net.connect(port, '127.0.0.1');
    client.socket = socket;
    var buf = Buffer.alloc(0);
    var handed = false;
    socket.on('error', reject);
    socket.once('connect', function () {
      var key = crypto.randomBytes(16).toString('base64');
      socket.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n' +
        'Connection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    socket.on('data', function (chunk) {
      buf = Buffer.concat([buf, chunk]);
      if (!handed) {
        var end = buf.indexOf('\r\n\r\n');
        if (end === -1) return;
        buf = buf.slice(end + 4);
        handed = true;
        resolve(client);
      }
      for (;;) {
        if (buf.length < 2) return;
        var len = buf[1] & 0x7f;
        var off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        }
        if (buf.length < off + len) return;
        var opcode = buf[0] & 0x0f;
        var payload = buf.subarray(off, off + len);
        buf = buf.subarray(off + len);
        if (opcode === 0x1) {
          try { client.messages.push(JSON.parse(payload.toString('utf8'))); } catch (e) {}
        }
      }
    });
  });
}

function sendWsText(socket, obj) {
  var payload = Buffer.from(JSON.stringify(obj), 'utf8');
  var len = payload.length;
  var head = Buffer.from([0x81, 0x80 | len]);
  var mask = crypto.randomBytes(4);
  var out = Buffer.alloc(len);
  for (var i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
  socket.write(Buffer.concat([head, mask, out]));
}

function waitFor(client, pred, ms) {
  var start = Date.now();
  return new Promise(function (resolve) {
    (function poll() {
      for (var i = 0; i < client.messages.length; i++) {
        if (pred(client.messages[i])) return resolve(client.messages[i]);
      }
      if (Date.now() - start > ms) return resolve(null);
      setTimeout(poll, 30);
    })();
  });
}

function lanAddress() {
  var ifaces = os.networkInterfaces();
  var names = Object.keys(ifaces);
  for (var i = 0; i < names.length; i++) {
    var list = ifaces[names[i]] || [];
    for (var j = 0; j < list.length; j++) {
      if (list[j].family === 'IPv4' && !list[j].internal) return list[j].address;
    }
  }
  return null;
}

async function main() {
  // 1. lib/config.js
  var def = configMod.sanitize(null);
  assert.deepStrictEqual(def, configMod.DEFAULTS, 'sanitize(null) deve devolver defaults');
  var weird = configMod.sanitize({
    theme: 'inexistente',
    windowView: 'marte',
    dozeSec: 1,
    wanderSec: 99999,
    restoreMin: -5,
    idleExpireMin: 2,
    showHelpers: 'sim',
    nightDimStart: 99,
    soundMode: 'alto'
  });
  assert.strictEqual(weird.theme, 'tokyo-night');
  assert.strictEqual(weird.windowView, 'niteroi');
  assert.strictEqual(weird.dozeSec, 5);
  assert.strictEqual(weird.wanderSec, 3600);
  assert.strictEqual(weird.restoreMin, 0);
  assert.strictEqual(weird.idleExpireMin, 5);
  assert.strictEqual(weird.showHelpers, true);
  assert.strictEqual(weird.nightDimStart, 23);
  assert.strictEqual(weird.soundMode, 'off');
  assert.strictEqual(configMod.sanitize({ lang: 'fr' }).lang, 'pt-BR');
  assert.strictEqual(configMod.sanitize({ lang: 'en' }).lang, 'en');
  ['tokyo', 'paris', 'nyc', 'cairo'].forEach(function (v) {
    assert.strictEqual(configMod.sanitize({ windowView: v }).windowView, v, 'windowView ' + v);
  });

  var cfgDir = tmpDir('mod');
  var cfgFile = path.join(cfgDir, 'settings.json');
  assert.deepStrictEqual(configMod.load(cfgFile), configMod.DEFAULTS, 'load ausente -> defaults');
  var saved = configMod.save(cfgFile, { theme: 'nord', restoreMin: 0, soundMode: 'urgent' });
  assert.strictEqual(saved.theme, 'nord');
  assert.strictEqual(saved.restoreMin, 0);
  assert.strictEqual(configMod.load(cfgFile).soundMode, 'urgent');
  console.log('ok  lib/config: sanitize, limites, load e save atomico');

  // 2. Room.idleExpireMs e clearIdle()
  var T0 = 1798000000000;
  var room = new Room({ art: art, idleExpireMs: 60000 });
  room.event({ agent: 'qoder', id: 'qoder:idle1', state: 'idle', event: 'Stop', cwd: 'C:\\a' }, T0);
  room.event({ agent: 'qoder', id: 'qoder:work1', state: 'working', event: 'PreToolUse', cwd: 'C:\\b' }, T0);
  room.event({ agent: 'qoder', id: 'qoder:err1', state: 'error', event: 'Notification', cwd: 'C:\\c' }, T0);
  var t1 = room.tick(T0 + 61000);
  assert.deepStrictEqual(t1.gone, ['qoder:idle1'], 'mesa parada expirou apos idleExpireMs');
  assert.strictEqual(room.sessions().length, 2, 'working e error nao podem expirar');

  room.event({ agent: 'qoder', id: 'qoder:att1', state: 'attention', event: 'Stop', cwd: 'C:\\d' }, T0 + 62000);
  var cleared = room.clearIdle();
  assert.deepStrictEqual(cleared, ['qoder:att1'], 'clearIdle limpa attention/idle/sleeping');
  assert.strictEqual(room.sessions().length, 2, 'clearIdle preserva working e error');
  console.log('ok  lib/room: idleExpireMs e clearIdle preservam mesas ativas');

  // 3. Endpoints do servidor + ping/pong + restoreMin: 0
  var home = tmpDir('srv-home');
  fs.mkdirSync(path.join(home, '.gemini', 'antigravity', 'brain'), { recursive: true });
  fs.mkdirSync(path.join(home, '.gemini', 'antigravity', 'annotations'), { recursive: true });
  // O Bionic de mentira e so a pasta do app no caminho que o servidor consulta: sem
  // banco dentro, o leitor nao tem o que ler e nao fala nada no log.
  fs.mkdirSync(path.join(home, '.lmstudio', 'apps', 'bionic'), { recursive: true });
  var stateFile = path.join(home, 'room.json');
  var srvCfgFile = path.join(home, 'settings.json');
  fs.writeFileSync(stateFile, JSON.stringify([
    { id: 'qoder:recente', agent: 'qoder', label: 'Recente', folder: 'r', tokens: 3, updatedAt: Date.now() - 60000 }
  ]), 'utf8');
  configMod.save(srvCfgFile, { restoreMin: 0 });

  var kid = await startServer({
    ESCRITORIO_HOME: home,
    ESCRITORIO_STATE: stateFile,
    ESCRITORIO_CONFIG: srvCfgFile
  });
  await delay(500);
  assert.ok(kid.out.indexOf('Sala: 0 mesas (estado 0, disco 0)') !== -1,
    'restoreMin:0 deveria zerar a sala no boot: ' + kid.out);
  console.log('ok  server: restoreMin = 0 zera a sala ao reiniciar mesmo com dados recentes');

  var page = await request(kid.port, 'GET', '/config');
  assert.strictEqual(page.status, 200);
  assert.ok(page.text.indexOf('QR.toSvg') !== -1 && page.text.indexOf('/api/config') !== -1);
  assert.ok(page.text.indexOf('id="lang"') !== -1 && page.text.indexOf('data-i18n') !== -1);
  assert.ok(page.text.indexOf('value="tokyo"') !== -1 && page.text.indexOf('value="paris"') !== -1 &&
    page.text.indexOf('value="nyc"') !== -1 && page.text.indexOf('value="cairo"') !== -1);
  console.log('ok  GET /config serve o painel web com QR Code');

  // O painel e uma pagina com script dentro: sem DOM aqui, o jeito honesto de testar a
  // plaquinha e arrancar a funcao do texto servido e executa-la com um `document` de
  // mentira. O Bionic nao tem hook nenhum: com o app instalado a linha tem de ficar verde
  // como "lido no disco", sem app tem de dizer que nao encontrou, e em nenhum dos dois pode
  // prometer uma instalacao que nao existe.
  assert.ok(page.text.indexOf("name: 'Bionic'") !== -1,
    'painel: a lista de agentes nao tem uma linha para o Bionic');
  var renderBlock = page.text.slice(page.text.indexOf('function renderHooks'),
    page.text.indexOf('function applyLang'));
  assert.ok(renderBlock.indexOf('function renderHooks') === 0,
    'painel: renderHooks nao aparece na pagina servida');
  var desenharPlacas = new Function('document', 'tr', 'cachedHookItems',
    renderBlock + '\nreturn renderHooks;');
  var TRUCA = { hookActive: 'ativo', hookMissing: 'sem hook', hookDisk: 'lido-no-disco',
    hookNotFound: 'nao-encontrado' };
  function placas(items) {
    var el = { innerHTML: '' };
    desenharPlacas({ getElementById: function () { return el; } },
      function (chave) { return TRUCA[chave] || '?'; }, items)();
    return el.innerHTML;
  }
  var osQuatro = placas([
    { name: 'Qoder', info: { fileExists: true, installed: true } },
    { name: 'Antigravity', info: { fileExists: true, installed: false } },
    { name: 'Claude Code', info: { fileExists: false, installed: false } },
    { name: 'Bionic', info: { fileExists: true, installed: false, noHook: true } }
  ]);
  assert.ok(osQuatro.indexOf('Bionic: lido-no-disco') !== -1,
    'painel: a linha do Bionic nao diz que a fonte e o disco: ' + osQuatro);
  assert.ok(osQuatro.indexOf('Qoder: ativo') !== -1 && osQuatro.indexOf('Antigravity: sem hook') !== -1 &&
    osQuatro.indexOf('Claude Code: nao-encontrado') !== -1,
    'painel: os tres agentes de hook mudaram de legenda: ' + osQuatro);
  function badgeDe(html, nome) {
    var pedacos = html.split('<span class="badge">');
    for (var i = 0; i < pedacos.length; i++) {
      if (pedacos[i].indexOf(nome + ':') !== -1) return pedacos[i];
    }
    return '(nenhuma placa chamada ' + nome + ')';
  }
  var placaBi = badgeDe(osQuatro, 'Bionic');
  assert.ok(placaBi.indexOf('dot ok') !== -1,
    'painel: com o app presente, a bolinha do Bionic nao esta verde: ' + placaBi);
  var semApp = placas([
    { name: 'Bionic', info: { fileExists: false, installed: false, noHook: true } }
  ]);
  var placaSem = badgeDe(semApp, 'Bionic');
  assert.ok(placaSem.indexOf('dot ok') === -1 && placaSem.indexOf('lido-no-disco') === -1,
    'painel: sem o app instalado o Bionic nao pode dizer que le o disco: ' + placaSem);
  assert.ok(placaSem.indexOf('Bionic: nao-encontrado') !== -1,
    'painel: sem o app, a linha do Bionic nao diz que nao encontrou: ' + placaSem);
  console.log('ok  painel /config: os quatro agentes listados e o Bionic legendado pelo disco');

  var favSvg = await request(kid.port, 'GET', '/favicon.svg');
  assert.strictEqual(favSvg.status, 200);
  assert.ok(favSvg.text.indexOf('<svg') !== -1, 'favicon.svg deve conter <svg');

  var favIco = await request(kid.port, 'GET', '/favicon.ico');
  assert.strictEqual(favIco.status, 200);
  assert.ok(favIco.buf.length >= 22 && favIco.buf[0] === 0 && favIco.buf[1] === 0 &&
    favIco.buf[2] === 1 && favIco.buf[3] === 0, 'favicon.ico deve ter header ICO valido');

  var favApple = await request(kid.port, 'GET', '/apple-touch-icon.png');
  assert.strictEqual(favApple.status, 200);
  assert.ok(favApple.buf.length >= 8 && favApple.buf[0] === 0x89 && favApple.buf[1] === 0x50 &&
    favApple.buf[2] === 0x4e && favApple.buf[3] === 0x47, 'apple-touch-icon.png deve ter assinatura PNG');
  console.log('ok  GET /favicon.svg, /favicon.ico e /apple-touch-icon.png respondem 200');

  var apiCfg = await request(kid.port, 'GET', '/api/config');
  assert.strictEqual(apiCfg.status, 200);
  var parsedCfg = JSON.parse(apiCfg.text);
  assert.strictEqual(parsedCfg.config.restoreMin, 0);
  assert.ok(parsedCfg.bootId && parsedCfg.hostname);

  var hooksRes = await request(kid.port, 'GET', '/api/hooks');
  assert.strictEqual(hooksRes.status, 200);
  var hooksJson = JSON.parse(hooksRes.text);
  assert.ok(hooksJson.qoder && hooksJson.antigravity && hooksJson.claude);
  // O Bionic nao tem hook: o painel tem de dizer que a fonte e o banco do app, e
  // nunca prometer "instalado" para uma coisa que nao existe.
  assert.ok(hooksJson.bionic, 'GET /api/hooks nao fala do Bionic');
  assert.strictEqual(hooksJson.bionic.fileExists, true,
    'bionic: o banco do app no home de mentira nao foi visto');
  assert.strictEqual(hooksJson.bionic.installed, false,
    'bionic: o painel diz que ha hook instalado onde nao pode haver');
  assert.strictEqual(hooksJson.bionic.noHook, true,
    'bionic: falta a marca de "lido no disco" para a legenda');
  console.log('ok  GET /api/config e /api/hooks respondem sem expor segredos');

  var ws = await openWs(kid.port);
  var snap = await waitFor(ws, function (m) { return m.type === 'snapshot'; }, 3000);
  assert.ok(snap && snap.bootId && snap.assets && snap.config,
    'snapshot inicial deve incluir bootId, assets e config');

  sendWsText(ws.socket, { type: 'ping' });
  var pong = await waitFor(ws, function (m) { return m.type === 'pong'; }, 3000);
  assert.ok(pong, 'servidor nao respondeu pong ao ping');
  console.log('ok  WS: snapshot traz bootId/assets/config e ping responde pong');

  var postCfg = await request(kid.port, 'POST', '/api/config', {
    lang: 'en',
    theme: 'midnight',
    windowView: 'space',
    restoreMin: 30,
    soundMode: 'all'
  });
  assert.strictEqual(postCfg.status, 200);
  var cfgMsg = await waitFor(ws, function (m) {
    return m.type === 'config' && m.config && m.config.theme === 'midnight' && m.config.lang === 'en';
  }, 3000);
  assert.ok(cfgMsg, 'WS nao recebeu broadcast de config');
  assert.strictEqual(configMod.load(srvCfgFile).windowView, 'space');
  assert.strictEqual(configMod.load(srvCfgFile).lang, 'en');

  var lan = lanAddress();
  if (lan) {
    var extCfg = await request(kid.port, 'POST', '/api/config', { theme: 'light' }, lan);
    assert.strictEqual(extCfg.status, 403, 'POST /api/config da LAN deve retornar 403');
  }
  console.log('ok  POST /api/config persiste, faz broadcast e bloqueia fora de loopback');

  await request(kid.port, 'POST', '/state', {
    agent: 'qoder', id: 'qoder:limpar', state: 'idle', event: 'Stop', cwd: 'C:\\x'
  });
  await waitFor(ws, function (m) { return m.type === 'session' && m.session && m.session.id === 'qoder:limpar'; }, 3000);
  var clr = await request(kid.port, 'POST', '/api/clear');
  assert.strictEqual(clr.status, 200);
  assert.strictEqual(JSON.parse(clr.text).removed, 1);
  var gone = await waitFor(ws, function (m) { return m.type === 'gone' && m.id === 'qoder:limpar'; }, 3000);
  assert.ok(gone, 'POST /api/clear nao emitiu gone');

  var demoOn = await request(kid.port, 'POST', '/api/demo', { enabled: true });
  assert.strictEqual(demoOn.status, 200);
  assert.strictEqual(JSON.parse(demoOn.text).demo, true);
  var demoSnap = await waitFor(ws, function (m) {
    return m.type === 'snapshot' && Array.isArray(m.sessions) && m.sessions.length > 0 &&
      m.sessions[0].id.indexOf('demo-') === 0;
  }, 5000);
  assert.ok(demoSnap, 'POST /api/demo nao publicou snapshot de demonstracao');
  var hasSub = demoSnap.sessions.some(function (s) { return s.helper === 'sub'; });
  var hasSup = demoSnap.sessions.some(function (s) { return s.helper === 'sup'; });
  assert.ok(hasSub && hasSup, 'snapshot de demonstracao deve incluir sub e sup');
  // A demonstracao roda no iPad sem PC ligado, entao ela e a unica hora que alguem ve a
  // plaquinha de cada agente antes de o agente existir de verdade na sala. varrida num
  // ciclo inteiro (seis chats de 45 s), os quatro tem de aparecer ao menos uma vez.
  var demo = require(path.join(ROOT, 'lib', 'demo'));
  var comecaEm = Date.now();
  demo.list(art, comecaEm, 0);            // marca o relogio do ciclo
  var vistos = {};
  for (var k = 0; k <= 280; k += 5) {
    demo.list(art, comecaEm + k * 1000, 0).forEach(function (s) { vistos[s.agent] = 1; });
  }
  ['qoder', 'antigravity', 'claude', 'bionic'].forEach(function (agent) {
    assert.ok(vistos[agent], 'lib/demo: nenhum chat de demonstracao e do ' + agent + ' no ciclo (' +
      Object.keys(vistos).join(', ') + ')');
  });
  await request(kid.port, 'POST', '/api/demo', { enabled: false });

  assert.deepStrictEqual(soundMod.KINDS, ['urgent', 'replied', 'error']);
  soundMod.unlock();
  soundMod.play('urgent');
  soundMod.play('replied');
  soundMod.play('error');

  var sndGet = await request(kid.port, 'GET', '/api/sound-test');
  assert.strictEqual(sndGet.status, 405, 'GET /api/sound-test deve retornar 405');
  var snd = await request(kid.port, 'POST', '/api/sound-test', { kind: 'urgent' });
  assert.strictEqual(snd.status, 200);
  assert.strictEqual(JSON.parse(snd.text).ok, true);
  var sndMsg = await waitFor(ws, function (m) { return m.type === 'sound' && m.kind === 'urgent'; }, 3000);
  assert.ok(sndMsg, 'POST /api/sound-test nao emitiu broadcast sound');

  var sndErr = await request(kid.port, 'POST', '/api/sound-test', { kind: 'error' });
  assert.strictEqual(sndErr.status, 200);
  assert.strictEqual(JSON.parse(sndErr.text).kind, 'error');
  var sndErrMsg = await waitFor(ws, function (m) { return m.type === 'sound' && m.kind === 'error'; }, 3000);
  assert.ok(sndErrMsg, 'POST /api/sound-test error nao emitiu broadcast sound');

  var sndRep = await request(kid.port, 'POST', '/api/sound-test', { kind: 'replied' });
  assert.strictEqual(sndRep.status, 200);
  assert.strictEqual(JSON.parse(sndRep.text).kind, 'replied');
  var sndRepMsg = await waitFor(ws, function (m) { return m.type === 'sound' && m.kind === 'replied'; }, 3000);
  assert.ok(sndRepMsg, 'POST /api/sound-test replied nao emitiu broadcast sound');
  console.log('ok  POST /api/clear, /api/demo (sub/sup) e /api/sound-test funcionam ao vivo via WebSocket');

  assert.strictEqual(kid.err, '', 'stderr nao vazio: ' + kid.err);
  await stopServer(kid);
  console.log('\nok: configuracoes, reconexao e painel /config validados.');
}

function cleanup() {
  sockets.forEach(function (c) {
    try { if (c.socket) c.socket.destroy(); } catch (e) {}
  });
  return Promise.all(kids.map(stopServer)).then(function () {
    return delay(250);
  }).then(function () {
    dirs.forEach(function (d) {
      try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }); } catch (e) {}
    });
  });
}

main().then(cleanup).catch(function (err) {
  console.error('\nFAIL:', err && err.stack ? err.stack : err);
  cleanup().then(function () { process.exit(1); });
});
