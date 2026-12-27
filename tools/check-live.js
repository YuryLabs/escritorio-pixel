'use strict';

// O escritorio montado so com os avisos, sem Clawd: sobe o servidor numa porta de
// mentira, liga um WebSocket igual ao do iPad, e manda uma sequencia de verdade de
// eventos do Qoder e do Antigravity PELO SCRIPT DO HOOK (hooks/escritorio-hook.js,
// com ESCRITORIO_PORT apontando para a porta de teste). Confere o que a pagina
// recebe: estado, balao, nome, pilha de tokens e a plaquinha do agente, que o
// Stop chega como "esperando você", que um tick quieto nao manda nenhum byte nem
// reescreve o estado, e que a mesa que sai chega ao socket como {type:"gone"}. A pasta do Antigravity e de mentira em
// os.tmpdir() — o home real nao e lido. Confere tambem o teto do WebSocket no
// TOTAL montado dos quadros de continuacao: passar de 64 KB fecha com 1009, e o que
// fica dentro dele (em pedacos ou num quadro unico grande) segue recebendo a sala.
//
// Uso: node tools/check-live.js

var assert = require('assert');
var crypto = require('crypto');
var fs = require('fs');
var net = require('net');
var os = require('os');
var path = require('path');
var spawn = require('child_process').spawn;

var ROOT = path.join(__dirname, '..');
var SERVER = path.join(ROOT, 'server.js');
var HOOK = path.join(ROOT, 'hooks', 'escritorio-hook.js');

var GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
var AG_UUID = 'b7e2c3d4-5111-4222-8333-445566778899';
// O chat dono de uma pergunta paralela e a janela dele, criados depois que o
// servidor sobe (o caso do 'nao apareceu side task').
var AG_OWNER = 'a1b2c3d4-0000-4000-8000-000000000071';
var AG_SIDE = 'a1b2c3d4-0000-4000-8000-000000000072';
var Q_SID = 'live-qoder-1';

var dirs = [];
var kids = [];
var sockets = [];
var cases = 0;

function ok(name) {
  cases++;
  console.log('ok  ' + name);
}

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// Repete `fn` ate ela devolver algo verdadeiro (ou o tempo acabar, e devolve
// null): serve para esperar o arquivo de estado aparecer no disco.
function until(fn, limitMs) {
  var began = Date.now();
  return new Promise(function (resolve) {
    (function once() {
      var value = null;
      try {
        value = fn();
      } catch (error) {
        value = null;
      }
      if (value) return resolve(value);
      if (Date.now() - began > limitMs) return resolve(null);
      setTimeout(once, 100);
    })();
  });
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

// ------------------------------------------------------------------ o servidor

function freePort() {
  var probe = net.createServer();
  return new Promise(function (resolve, reject) {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', function () {
      var port = probe.address().port;
      probe.close(function () { resolve(port); });
    });
  });
}

function start(port, env) {
  return new Promise(function (resolve, reject) {
    var full = {};
    Object.keys(process.env).forEach(function (key) { full[key] = process.env[key]; });
    Object.keys(env).forEach(function (key) { full[key] = env[key]; });
    full.PORT = String(port);
    var kid = { out: '', err: '' };
    var child = spawn(process.execPath, [SERVER], {
      cwd: ROOT, env: full, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    });
    kid.child = child;
    kids.push(kid);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', function (chunk) { kid.out += chunk; });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', function (chunk) { kid.err += chunk; });
    child.on('error', reject);
    child.on('exit', function (code) { kid.exitCode = code; });
    var waited = 0;
    (function up() {
      var probe = net.connect(port, '127.0.0.1');
      probe.once('connect', function () { probe.end(); resolve(kid); });
      probe.once('error', function () {
        probe.destroy();
        waited += 150;
        if (waited > 10000) return reject(new Error('o servidor nao subiu na porta ' + port));
        setTimeout(up, 150);
      });
    })();
  });
}

function stop(kid) {
  return new Promise(function (resolve) {
    if (!kid || !kid.child || kid.exitCode !== undefined) return resolve();
    kid.child.once('exit', function () { resolve(); });
    try {
      kid.child.kill();
    } catch (error) {
      return resolve();
    }
    setTimeout(function () {
      try { kid.child.kill('SIGKILL'); } catch (error) {}
    }, 3000);
  });
}

// ------------------------------------------------------- o WebSocket (o iPad)

// Cliente minimo do nosso proprio servidor: handshake, quadros de texto sem
// mascara (o servidor nao mascara) e nada mais.
function openSocket(port) {
  var client = { messages: [], socket: null, dead: null };
  sockets.push(client);
  return new Promise(function (resolve, reject) {
    var socket = net.connect(port, '127.0.0.1');
    client.socket = socket;
    var buffer = Buffer.alloc(0);
    var handed = false;
    var keyExpect = '';
    socket.on('error', function (error) { client.dead = error; });
    socket.on('close', function () { client.dead = client.dead || new Error('conexao fechada'); });
    socket.once('connect', function () {
      var key = crypto.randomBytes(16).toString('base64');
      keyExpect = crypto.createHash('sha1').update(key + GUID).digest('base64');
      socket.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n' +
        'Connection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\n' +
        'Sec-WebSocket-Version: 13\r\n\r\n');
    });
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      if (!handed) {
        var end = buffer.indexOf('\r\n\r\n');
        if (end === -1) return;
        var head = buffer.slice(0, end).toString('latin1');
        if (head.indexOf(' 101 ') === -1) return reject(new Error('handshake: ' + head.split('\r\n')[0]));
        assert.ok(head.indexOf(keyExpect) !== -1, 'handshake: Sec-WebSocket-Accept errado');
        buffer = buffer.slice(end + 4);
        handed = true;
        resolve(client);
      }
      for (;;) {
        var frame = readFrame(buffer);
        if (!frame) return;
        buffer = frame.rest;
        if (frame.opcode === 0x8) { socket.end(); return; }
        if (frame.opcode !== 0x1) continue;
        try {
          client.messages.push(JSON.parse(frame.text));
        } catch (error) {
          // quadro que nao e JSON da pagina: ignorado
        }
      }
    });
    setTimeout(function () {
      if (!handed) reject(new Error('o WebSocket nao respondeu em 8 s'));
    }, 8000);
  });
}

function readFrame(buffer) {
  if (buffer.length < 2) return null;
  var opcode = buffer[0] & 0x0f;
  var masked = (buffer[1] & 0x80) !== 0;
  var length = buffer[1] & 0x7f;
  var offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (masked) throw new Error('o servidor mascarou o que envia');
  if (buffer.length < offset + length) return null;
  return { opcode: opcode, text: buffer.slice(offset, offset + length).toString('utf8'),
    rest: buffer.slice(offset + length) };
}

// Le um quadro do servidor guardando o payload em BRUTO: os casos do teto precisam
// do tamanho e do codigo de fechamento, que o cliente da pagina descarta. O
// servidor nao mascara o que envia (o assert e a mesma cobranca do readFrame).
function readRawFrame(buffer) {
  if (buffer.length < 2) return null;
  var opcode = buffer[0] & 0x0f;
  var masked = (buffer[1] & 0x80) !== 0;
  var length = buffer[1] & 0x7f;
  var offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  assert.strictEqual(masked, false, 'o servidor mascarou o que envia');
  if (buffer.length < offset + length) return null;
  return { opcode: opcode, payload: buffer.slice(offset, offset + length),
    rest: buffer.slice(offset + length) };
}

// Monta um quadro DE CLIENTE: mascarado como exige o RFC 6455 (o servidor fecha com
// 1002 quem manda quadro limpo), com `fin` e `opcode` a escolha — 1 abre um texto,
// 0 e um pedaco de continuacao.
function clientFrame(opcode, fin, payload) {
  var first = (fin ? 0x80 : 0x00) | opcode;
  var len = payload.length;
  var head;
  if (len < 126) {
    head = Buffer.from([first, 0x80 | len]);
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = first;
    head[1] = 0x80 | 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = first;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  var mask = crypto.randomBytes(4);
  var sent = Buffer.alloc(len);
  for (var i = 0; i < len; i++) sent[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, sent]);
}

// Conexao crua de WebSocket, para os casos que precisam MANDAR quadros e ver o
// fechamento (o cliente da pagina so guarda o JSON das mensagens): `close` ganha
// {code} quando o servidor fecha e `ended` vira true quando o socket cai. As
// mensagens de texto continuam virando JSON em `messages`, iguais.
function rawConnect(port) {
  var client = { messages: [], close: null, ended: false, socket: null };
  sockets.push(client);
  return new Promise(function (resolve, reject) {
    var socket = net.connect(port, '127.0.0.1');
    client.socket = socket;
    var buffer = Buffer.alloc(0);
    var handed = false;
    socket.on('error', function (error) { client.dead = error; });
    socket.on('close', function () { client.ended = true; });
    socket.once('connect', function () {
      var key = crypto.randomBytes(16).toString('base64');
      socket.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n' +
        'Connection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\n' +
        'Sec-WebSocket-Version: 13\r\n\r\n');
    });
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (!handed) {
          var end = buffer.indexOf('\r\n\r\n');
          if (end === -1) return;
          var head = buffer.slice(0, end).toString('latin1');
          if (head.indexOf(' 101 ') === -1) {
            return reject(new Error('handshake cru: ' + head.split('\r\n')[0]));
          }
          buffer = buffer.slice(end + 4);
          handed = true;
          resolve(client);
        }
        var frame = readRawFrame(buffer);
        if (!frame) return;
        buffer = frame.rest;
        if (frame.opcode === 0x8) {
          client.close = { code: frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 0 };
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        try {
          client.messages.push(JSON.parse(frame.payload.toString('utf8')));
        } catch (error) {
          // quadro que nao e JSON da pagina: ignorado
        }
      }
    });
    setTimeout(function () {
      if (!handed) reject(new Error('o WebSocket cru nao respondeu em 8 s'));
    }, 8000);
  });
}

// Espera uma mensagem que a pagina ainda vai receber.
function waitFor(client, match, limitMs) {
  var start = Date.now();
  return new Promise(function (resolve) {
    (function once() {
      for (var i = 0; i < client.messages.length; i++) {
        if (match(client.messages[i])) return resolve(client.messages[i]);
      }
      if (Date.now() - start > limitMs) return resolve(null);
      setTimeout(once, 30);
    })();
  });
}

// ------------------------------------------------------------------ o hook

// Manda um aviso pelo script do hook, exatamente como o programa o chamaria.
function hook(port, agent, event, payload) {
  return new Promise(function (resolve, reject) {
    var env = {};
    Object.keys(process.env).forEach(function (key) { env[key] = process.env[key]; });
    env.ESCRITORIO_PORT = String(port);
    var child = spawn(process.execPath, [HOOK, agent, event], {
      cwd: ROOT, env: env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    var out = '';
    var err = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', function (chunk) { out += chunk; });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', function (chunk) { err += chunk; });
    child.on('error', reject);
    child.stdin.on('error', function () {});
    child.stdin.end(JSON.stringify(payload));
    var guard = setTimeout(function () {
      try { child.kill('SIGKILL'); } catch (error) {}
    }, 5000);
    child.on('close', function (code) {
      clearTimeout(guard);
      resolve({ code: code, out: out, err: err });
    });
  });
}

function sessionView(message) {
  var s = message.session;
  return { id: s.id, state: s.state, doing: s.doing, label: s.label, tokens: s.tokens,
    agent: s.agent };
}

function assertFresh(message, expected, label) {
  assert.ok(message, label + ': nenhuma sessao chegou pelo WebSocket');
  assert.deepStrictEqual(sessionView(message), expected,
    label + ': a pagina recebeu ' + JSON.stringify(sessionView(message)));
}

// --------------------------------------------------------------------- rodar

async function main() {
  // Nada do Clawd sobra no servidor.
  var source = fs.readFileSync(SERVER, 'utf8');
  assert.strictEqual(source.indexOf('lawd'), -1, 'o server.js ainda menciona o Clawd');
  assert.strictEqual(source.indexOf("require('./lib/clawd')"), -1, 'o server.js ainda pede o Clawd');

  var home = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-live-'));
  dirs.push(home);
  var transcript = writeFile(path.join(home, '.gemini', 'antigravity', 'brain', AG_UUID,
    '.system_generated', 'logs', 'transcript.jsonl'), '{}\n');
  // A escrita da conversa e de 40 minutos atras: o arranque nao semeia mesa nenhuma
  // (so os ultimos 30 minutos voltam) e a sala comeca vazia de verdade.
  var past = new Date(Date.now() - 40 * 60 * 1000);
  fs.utimesSync(transcript, past, past);
  writeFile(path.join(home, '.gemini', 'antigravity', 'annotations', AG_UUID + '.pbtxt'),
    'title:"Chat AG de mentira"\n');

  var port = await freePort();
  var kid = await start(port, {
    ESCRITORIO_STATE: path.join(home, 'sem-estado.json'), ESCRITORIO_HOME: home
  });
  console.log('servidor de teste na porta ' + port);

  var client = await openSocket(port);
  var snap = await waitFor(client, function (m) { return m.type === 'snapshot'; }, 3000);
  assert.ok(snap, 'nenhum snapshot na conexao');
  assert.deepStrictEqual(snap.sessions, [], 'a sala comecou com mesas: ' + JSON.stringify(snap));
  var status = await waitFor(client, function (m) { return m.type === 'status'; }, 3000);
  assert.ok(status, 'nenhum status na conexao');
  assert.strictEqual(status.text, '', 'status de arranque: ' + JSON.stringify(status));
  ok('conexao: snapshot vazio + status (o escritorio comeca vazio, sem Clawd)');

  // ------------------------------------------- a sequencia do Qoder pelo hook
  var r1 = await hook(port, 'qoder', 'UserPromptSubmit',
    { hook_event_name: 'UserPromptSubmit', session_id: Q_SID, cwd: 'C:\\trabalho\\pasta-qoder' });
  assert.strictEqual(r1.out, '{}\n', 'hook 1: stdout ' + JSON.stringify(r1.out));
  var m1 = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'qoder:' + Q_SID;
  }, 2000);
  assertFresh(m1, { id: 'qoder:' + Q_SID, state: 'thinking', doing: 'pensando',
    label: 'pasta-qoder', tokens: 0, agent: 'qoder' }, 'qoder UserPromptSubmit');
  ok('qoder UserPromptSubmit -> mesa thinking com balao "pensando" e a pasta na placa');

  var r2 = await hook(port, 'qoder', 'PreToolUse',
    { hook_event_name: 'PreToolUse', session_id: Q_SID, cwd: 'C:\\trabalho\\pasta-qoder',
      tool_name: 'Bash' });
  assert.strictEqual(r2.out, '{}\n', 'hook 2: stdout ' + JSON.stringify(r2.out));
  var m2 = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.state === 'working' &&
      m.session.id === 'qoder:' + Q_SID;
  }, 2000);
  assertFresh(m2, { id: 'qoder:' + Q_SID, state: 'working', doing: 'trabalhando',
    label: 'pasta-qoder', tokens: 1, agent: 'qoder' }, 'qoder PreToolUse');
  ok('qoder PreToolUse -> mesa trabalhando, pilha 1, balao "trabalhando"');

  var r3 = await hook(port, 'qoder', 'Stop',
    { hook_event_name: 'Stop', session_id: Q_SID, cwd: 'C:\\trabalho\\pasta-qoder' });
  assert.strictEqual(r3.out, '{}\n', 'hook 3: stdout ' + JSON.stringify(r3.out));
  var m3 = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.state === 'attention';
  }, 2000);
  assertFresh(m3, { id: 'qoder:' + Q_SID, state: 'attention', doing: 'respondeu',
    label: 'pasta-qoder', tokens: 1, agent: 'qoder' }, 'qoder Stop');
  ok('qoder Stop -> attention com o balao azul "respondeu" (pilha continua 1)');

  // --------------------------------------- a sequencia do Antigravity pelo hook
  var r4 = await hook(port, 'antigravity', 'PreInvocation',
    { hookEventName: 'PreInvocation', conversationId: AG_UUID,
      workspacePaths: ['C:\\trabalho\\video'] });
  assert.strictEqual(r4.out, '{}\n', 'hook 4: stdout ' + JSON.stringify(r4.out));
  var m4 = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'antigravity:' + AG_UUID;
  }, 2000);
  assertFresh(m4, { id: 'antigravity:' + AG_UUID, state: 'thinking', doing: 'pensando',
    label: 'Chat AG de mentira', tokens: 0, agent: 'antigravity' }, 'antigravity PreInvocation');
  ok('antigravity PreInvocation -> mesa thinking com o NOME da anotacao, nao a pasta');

  var r5 = await hook(port, 'antigravity', 'PostToolUse',
    { hookEventName: 'PostToolUse', conversationId: AG_UUID,
      workspacePaths: ['C:\\trabalho\\video'] });
  assert.strictEqual(r5.out, '{}\n', 'hook 5: stdout ' + JSON.stringify(r5.out));
  var m5 = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'antigravity:' + AG_UUID &&
      m.session.state === 'working';
  }, 2000);
  assertFresh(m5, { id: 'antigravity:' + AG_UUID, state: 'working', doing: 'trabalhando',
    label: 'Chat AG de mentira', tokens: 1, agent: 'antigravity' }, 'antigravity PostToolUse');
  ok('antigravity PostToolUse -> mesa trabalhando com a pilha 1');

  // O que uma pagina que conecta agora ve: as duas mesas, cada uma no seu lugar.
  var late = await openSocket(port);
  var lateSnap = await waitFor(late, function (m) { return m.type === 'snapshot'; }, 3000);
  assert.ok(lateSnap, 'nenhum snapshot para a pagina que chegou depois');
  var byId = {};
  lateSnap.sessions.forEach(function (s) { byId[s.id] = s; });
  assert.deepStrictEqual(Object.keys(byId).sort(),
    ['antigravity:' + AG_UUID, 'qoder:' + Q_SID],
    'snapshot tardio: ' + JSON.stringify(lateSnap.sessions));
  assert.deepStrictEqual(sessionView({ session: byId['qoder:' + Q_SID] }),
    { id: 'qoder:' + Q_SID, state: 'attention', doing: 'respondeu',
      label: 'pasta-qoder', tokens: 1, agent: 'qoder' }, 'snapshot tardio: mesa do Qoder');
  assert.deepStrictEqual(sessionView({ session: byId['antigravity:' + AG_UUID] }),
    { id: 'antigravity:' + AG_UUID, state: 'working', doing: 'trabalhando',
      label: 'Chat AG de mentira', tokens: 1, agent: 'antigravity' },
    'snapshot tardio: mesa do Antigravity');
  ok('snapshot tardio: a sala montada so com os avisos, duas mesas no estado certo');

  // -------------------------------- o segundo plano que nenhum aviso cobre (tick)
  // O turno acaba (Stop -> attention) e o arquivo da conversa continua sendo
  // escrito: quem devolve a mesa ao trabalho e o relogio de 2 s olhando a data do
  // disco, nao um aviso novo. A data do arquivo vai um pouco a frente para ganhar
  // do relogio do aviso — no escritorio de verdade ela e o relogio do Windows.
  var r6 = await hook(port, 'antigravity', 'Stop',
    { hookEventName: 'Stop', conversationId: AG_UUID, workspacePaths: ['C:\\trabalho\\video'],
      fullyIdle: true });
  assert.strictEqual(r6.out, '{"decision":"allow"}\n', 'hook 6: stdout ' + r6.out);
  var m6 = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'antigravity:' + AG_UUID &&
      m.session.state === 'attention';
  }, 2000);
  assert.ok(m6, 'stop do Antigravity: a mesa nao virou "esperando você"');
  fs.utimesSync(transcript, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  var revived = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'antigravity:' + AG_UUID &&
      m.session.state === 'working';
  }, 9000);
  assert.ok(revived, 'segundo plano: a escrita no disco nao reacendeu a mesa no tick');
  assert.strictEqual(revived.session.doing, 'trabalhando',
    'segundo plano: balao ' + revived.session.doing);
  assert.strictEqual(revived.session.tokens, m6.session.tokens,
    'segundo plano: a escrita somou na pilha de tokens');
  ok('segundo plano: escrita na pasta > attention do Stop -> mesa trabalhando no tick');

  // ---------------------------------------------- o tick quieto: nenhum byte,
  // ------------------------------------------------------ nenhuma reescrita
  // Com a sala parada (nenhum aviso, disco ja aplicado), o relogio de 2 s nao tem
  // de mandar nada pelo WebSocket nem regravar o arquivo de estado: o iPad fica
  // quieto e o disco nao e castigado o dia inteiro por uma sala que nao mudou.
  var stateFile = path.join(home, 'sem-estado.json');
  var saved = await until(function () {
    try {
      var list = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      return Array.isArray(list) && list.length === 2 ? list : null;
    } catch (error) {
      return null;
    }
  }, 15000);
  assert.ok(saved, 'tick quieto: o estado com as 2 mesas nunca foi gravado');
  var beforeCount = client.messages.length;
  var beforeStat = fs.statSync(stateFile);
  var beforeText = fs.readFileSync(stateFile, 'utf8');
  await delay(5200);                 // dois ticks de 2 s com a sala parada
  assert.strictEqual(client.messages.length, beforeCount,
    'tick quieto: chegaram ' + (client.messages.length - beforeCount) +
    ' mensagens do WebSocket sem nada mudar');
  var afterStat = fs.statSync(stateFile);
  assert.strictEqual(afterStat.mtimeMs, beforeStat.mtimeMs,
    'tick quieto: o arquivo de estado foi reescrito sem a sala mudar');
  assert.strictEqual(fs.readFileSync(stateFile, 'utf8'), beforeText,
    'tick quieto: o conteudo do estado mudou sem nenhuma mesa mexer');
  ok('tick quieto: dois ticks sem aviso -> zero bytes no WebSocket, zero reescrita');

  // ------------------------------------------------ a mesa que sai avisa 'gone'
  // Apagar a pasta brain da conversa: no proximo tick o leitor diz que a conversa
  // acabou e a pagina tem de receber {type:'gone', id} — sem isso o boneco ficaria
  // sentado na mesa para sempre.
  fs.rmSync(path.join(home, '.gemini', 'antigravity', 'brain', AG_UUID),
    { recursive: true, force: true });
  var goneMsg = await waitFor(client, function (m) {
    return m.type === 'gone' && m.id === 'antigravity:' + AG_UUID;
  }, 9000);
  assert.ok(goneMsg, 'gone: a pasta apagada e a pagina nunca recebeu {type:"gone"}');
  var after = await openSocket(port);
  var afterSnap = await waitFor(after, function (m) { return m.type === 'snapshot'; }, 3000);
  assert.ok(afterSnap, 'gone: nenhum snapshot para a pagina depois da saida');
  assert.deepStrictEqual(afterSnap.sessions.map(function (s) { return s.id; }),
    ['qoder:' + Q_SID], 'gone depois: snapshot ' + JSON.stringify(afterSnap.sessions));
  ok('gone: pasta apagada -> {type:"gone"} no WebSocket e a mesa some do snapshot');

  // ------------------ o teto do TOTAL montado nos quadros de continuacao (1009)
  // Cada quadro tem teto de 64 KB no readFrame, e isso nao impede nada: um cliente
  // malvado manda pedacos pequenos para sempre e o servidor empilha RAM sem fim.
  // lib/ws-server.js:89-98 soma o que ja chegou (partsSize) e, ao passar do mesmo
  // teto, fecha com 1009 — a mesma saida do quadro grande. O que fica DENTRO do teto
  // nao pode ser punido, nem em pedacos nem num quadro unico grande: a conexao segue
  // viva e entregando a sala. O servidor nao trata mensagem nenhuma do cliente (a
  // pagina so escuta), entao "processado" aqui e a conexao continuar de pe e recebendo.

  var flood = await rawConnect(port);
  var piece = Buffer.alloc(8192, 0x61);          // 9 x 8192 = 73728 > 65536
  for (var f = 0; f < 9; f++) {
    flood.socket.write(clientFrame(f === 0 ? 0x1 : 0x0, false, piece));
  }
  var bye = await until(function () { return flood.close; }, 5000);
  assert.ok(bye, 'continuacao: o servidor nao fechou a conexao que estourou o teto');
  assert.strictEqual(bye.code, 1009, 'continuacao: fechou com o codigo ' + bye.code + ', nao 1009');
  var hungUp = await until(function () { return flood.ended; }, 3000);
  assert.ok(hungUp, 'continuacao: mandou o 1009 mas nao abriu mao do socket');
  ok('continuacao: 9 quadros de 8 KB montam 73728 bytes > 64 KB -> close 1009 e socket fechado');

  var keep = await rawConnect(port);
  var part = Buffer.alloc(8000, 0x62);           // 8 x 8000 = 64000: dentro do teto
  for (var k = 0; k < 8; k++) {
    keep.socket.write(clientFrame(k === 0 ? 0x1 : 0x0, false, part));
  }
  keep.socket.write(clientFrame(0x0, true, Buffer.alloc(0)));
  keep.socket.write(clientFrame(0x1, true, Buffer.alloc(65000, 0x63)));   // quadro unico
  await hook(port, 'qoder', 'PreToolUse',
    { hook_event_name: 'PreToolUse', session_id: 'dentro-do-teto', cwd: 'C:\\trabalho\\teto' });
  var still = await waitFor(keep, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'qoder:dentro-do-teto';
  }, 3000);
  assert.ok(still, 'continuacao: a conexao dentro do teto parou de receber a sala');
  assert.strictEqual(still.session.state, 'working',
    'continuacao: a mesa chegou em ' + still.session.state);
  assert.strictEqual(keep.close, null, 'continuacao: a conexao dentro do teto foi fechada');
  assert.strictEqual(keep.ended, false, 'continuacao: o socket dentro do teto foi encerrado');
  ok('continuacao: 64000 em pedacos + um quadro de 65000 -> conexao viva recebendo a sala');

  // -------------------- a pergunta paralela que abriu durante o uso
  // O chat dono ja tinha a pasta e a anotacao; a janela lateral ('Pergunta
  // paralela' do Antigravity) e criada DEPOIS que o servidor subiu, sem aviso
  // nenhum e sem anotacao propria — o nome dela mora na lista do pai. A batida do
  // tick (newSides) tem de por a mesa na sala com o prisma de SIDE, e a pagina
  // precisa receber o selo: sem ele o escritorio mostra um chat comum.
  var ownerDir = path.join(home, '.gemini', 'antigravity', 'brain', AG_OWNER);
  var sideDir = path.join(home, '.gemini', 'antigravity', 'brain', AG_SIDE);
  writeFile(path.join(ownerDir, '.system_generated', 'logs', 'transcript.jsonl'), '{}\n');
  var sideLog = writeFile(path.join(sideDir, '.system_generated', 'logs', 'transcript.jsonl'), '{}\n');
  // 40 s: o corte da batida (2 min) pega, e a janela de 20 s do trabalho nao — a
  // mesa entra parada, como entra uma janela que o usuario so abriu pra pensar.
  var sidePast = new Date(Date.now() - 40000);
  fs.utimesSync(sideLog, sidePast, sidePast);
  writeFile(path.join(home, '.gemini', 'antigravity', 'annotations', AG_OWNER + '.pbtxt'),
    'title:"Chat dono da janela"  side_question_cascade_ids:"' + AG_SIDE + '"' +
    '  side_question_titles:{key:"' + AG_SIDE + '"  value:"Pergunta de lado"}\n');
  var sideMsg = await waitFor(client, function (m) {
    return m.type === 'session' && m.session && m.session.id === 'antigravity:' + AG_SIDE;
  }, 16000);
  assert.ok(sideMsg, 'pergunta paralela: a janela nova nunca chegou pelo WebSocket');
  assert.strictEqual(sideMsg.session.side, true,
    'pergunta paralela: a pagina recebeu a mesa sem o selo de janela lateral');
  assert.strictEqual(sideMsg.session.label, 'Pergunta de lado',
    'pergunta paralela: o nome nao veio da lista do chat dono');
  assert.strictEqual(sideMsg.session.agent, 'antigravity', 'pergunta paralela: a plaquinha do agente');
  assert.strictEqual(sideMsg.session.state, 'idle', 'pergunta paralela: a mesa entrou trabalhando');
  var sideSnap = await waitFor(client, function (m) {
    return m.type === 'snapshot' && m.sessions.some(function (s) { return s.id === 'antigravity:' + AG_SIDE; });
  }, 100);
  if (sideSnap) {
    assert.strictEqual(sideSnap.sessions.filter(function (s) {
      return s.id === 'antigravity:' + AG_SIDE; })[0].side, true,
      'pergunta paralela: o selo se perdeu no snapshot');
  }
  ok('pergunta paralela: a janela aberta no meio do uso entra na sala com o selo de SIDE');

  assert.strictEqual(kid.exitCode, undefined, 'o servidor morreu no meio da sequencia');
  assert.strictEqual(kid.err, '', 'saida de erro do servidor: ' + kid.err);
  ok('o servidor aguenta a sequencia inteira sem nada na saida de erro');

  console.log('\ncasos: ' + cases);
  console.log('\nok: a sala se monta so com os avisos dos hooks, sem Clawd.');
}

function cleanup() {
  sockets.forEach(function (client) {
    try {
      if (client.socket) client.socket.destroy();
    } catch (error) {}
  });
  return Promise.all(kids.map(function (kid) { return stop(kid); })).then(function () {
    return delay(300);
  }).then(function () {
    dirs.forEach(function (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
      } catch (error) {
        console.log('(nao consegui apagar ' + dir + ')');
      }
    });
  });
}

main().then(cleanup).catch(function (error) {
  console.log('\nFAIL: ' + (error && error.stack ? error.stack : error));
  cleanup().then(function () { process.exit(1); });
});
