'use strict';

// Confere o script do hook (hooks/escritorio-hook.js): a linha que ele escreve no
// stdout, o corpo que ele manda ao escritorio e os limites duros — stdin em ate
// 400 ms, POST de 100 ms sem esperar resposta, sempre uma linha e sempre codigo 0.
// Sobe um servidor de mentira numa porta aleatoria e chama o script com
// child_process.spawn (nunca mexe no servidor nem no escritorio de verdade).
// Uso: node tools/check-hook.js

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var net = require('net');
var path = require('path');
var spawn = require('child_process').spawn;

var ROOT = path.join(__dirname, '..');
var HOOK = path.join(ROOT, 'hooks', 'escritorio-hook.js');
var art = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'office-art.json'), 'utf8'));
var Room = require(path.join(ROOT, 'lib', 'room')).Room;

var UUID = 'f4c1a3b2-7d6e-4c5f-9a0b-1234567890ab';
var UUID2 = '9e8d7c6b-5a43-4210-8f7e-0badc0ffee12';
var UUID3 = '1d2c3b4a-5f6e-4789-9abc-def012345678';

// O uuid canonico que o hook tem de exigir (8-4-4-4-12, tracos opcionais): nada
// fora disso pode virar id, porque a Tarefa 4 faz do id um caminho de arquivo.
var CANON_UUID = /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;
var AG_PREFIX = 'antigravity:'.length;

// O id que saiu do hook tem de ser so um uuid: sem barra, sem ponto, sem palavra.
function assertUuidId(id, label) {
  assert.strictEqual(typeof id, 'string', label + ': id nao e texto (' + typeof id + ')');
  assert.ok(id.indexOf('antigravity:') === 0, label + ': o id nao comeca com o agente');
  assert.ok(CANON_UUID.test(id.slice(AG_PREFIX)),
    label + ': o id nao e um uuid canonico (' + JSON.stringify(id) + ')');
  assert.ok(id.indexOf('/') === -1 && id.indexOf('\\') === -1,
    label + ': o id tem barra (' + JSON.stringify(id) + ')');
}

// ------------------------------------------------------------------ servidor

var received = [];
var hang = false;   // true: o servidor le o corpo e nao responde nunca

var server = http.createServer(function (req, res) {
  var chunks = '';
  req.setEncoding('utf8');
  req.on('data', function (chunk) { chunks += chunk; });
  req.on('error', function () {});
  req.on('end', function () {
    if (req.method !== 'POST' || req.url !== '/state') {
      res.writeHead(404);
      res.end();
      return;
    }
    received.push({ method: req.method, url: req.url, raw: chunks, body: tryJson(chunks),
      at: Date.now() });
    if (hang) return;   // sem resposta de proposito: o hook nao pode esperar por ela
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
});

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function listen(target) {
  return new Promise(function (resolve) {
    target.listen(0, '127.0.0.1', function () { resolve(target.address().port); });
  });
}

// Uma porta que ninguém escuta: o servidor sobe, anota o numero e se fecha.
function deadPort() {
  var probe = net.createServer();
  return listen(probe).then(function (port) {
    return new Promise(function (resolve) {
      probe.close(function () { resolve(port); });
    });
  });
}

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// Espera um corpo que o servidor guardou (o POST e atirado sem esperar, entao
// ele pode chegar logo depois de o processo do hook terminar).
function waitForBody(match, limitMs) {
  var start = Date.now();
  return new Promise(function (resolve) {
    (function poll() {
      for (var i = 0; i < received.length; i++) {
        if (match(received[i])) return resolve(received[i]);
      }
      if (Date.now() - start > limitMs) return resolve(null);
      setTimeout(poll, 20);
    })();
  });
}

function bodyWithId(id) {
  return function (item) { return item.body && item.body.id === id; };
}

// -------------------------------------------------------------------- rodar

// args = os parametros depois do script; options.stdin = o payload (null deixa o
// cano aberto sem escrever nada) ; options.port = o valor de ESCRITORIO_PORT (um
// texto que nao e numero, como 'abc', e aceito de proposito para os casos de lixo).
function run(args, options) {
  options = options || {};
  // Nenhum caso pode cair na porta padrao (3000 = o escritorio vivo): toda chamada
  // declara a porta que o hook vai usar, mesmo que seja um texto sem valor.
  assert.notStrictEqual(options.port, undefined, 'caso de teste sem porta definida');
  var env = {};
  Object.keys(process.env).forEach(function (key) { env[key] = process.env[key]; });
  env.ESCRITORIO_PORT = String(options.port);
  return new Promise(function (resolve, reject) {
    var started = Date.now();
    var child = spawn(process.execPath, [HOOK].concat(args), {
      env: env, cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    var stdout = '';
    var stderr = '';
    var lineMs = -1;
    var closed = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', function (chunk) {
      stdout += chunk;
      if (lineMs === -1 && stdout.indexOf('\n') !== -1) lineMs = Date.now() - started;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', function (chunk) { stderr += chunk; });
    child.stdin.on('error', function () {});   // EPIPE quando o script ja saiu
    if (typeof options.stdin === 'string') child.stdin.end(options.stdin);
    var guard = setTimeout(function () {
      try { child.kill('SIGKILL'); } catch (error) {}
    }, options.killMs || 5000);
    child.on('error', function (error) { clearTimeout(guard); reject(error); });
    child.on('close', function (code, signal) {
      clearTimeout(guard);
      if (closed) return;
      closed = true;
      resolve({ stdout: stdout, stderr: stderr, code: code, signal: signal,
        lineMs: lineMs, lineAt: lineMs === -1 ? null : started + lineMs,
        ms: Date.now() - started });
    });
  });
}

var timings = [];

function note(label, result) {
  timings.push(label + ': stdout em ' + result.lineMs + ' ms, processo fora em ' +
    result.ms + ' ms (codigo ' + result.code + ')');
}

function ok(name) {
  console.log('ok  ' + name);
}

// ------------------------------------------------------------------- os casos

async function main() {
  assert.ok(fs.existsSync(HOOK), 'nao existe ' + HOOK);
  var port = await listen(server);
  var dead = await deadPort();
  console.log('servidor de mentira na porta ' + port + '; porta vazia ' + dead);

  // ------------------------------------------- caso 1: aviso do Qoder na mesa
  var qoderTool = { hook_event_name: 'PreToolUse', session_id: 'abc', cwd: 'C:\\p' };
  var r1 = await run(['qoder', 'PreToolUse'], { stdin: JSON.stringify(qoderTool), port: port });
  note('caso 1 (qoder/servidor vivo)', r1);
  assert.strictEqual(r1.stdout, '{}\n', 'caso 1: stdout foi ' + JSON.stringify(r1.stdout));
  assert.strictEqual(r1.stderr, '', 'caso 1: saiu erro: ' + r1.stderr);
  assert.strictEqual(r1.code, 0, 'caso 1: codigo de saida ' + r1.code);
  var b1 = await waitForBody(bodyWithId('qoder:abc'), 1500);
  assert.ok(b1, 'caso 1: nenhum POST /state chegou');
  assert.ok(b1.at >= r1.lineAt, 'caso 1: o aviso saiu antes de a linha do stdout estar fora');
  console.log('    (linha do stdout em ' + r1.lineMs + ' ms, POST no servidor ' +
    (b1.at - r1.lineAt) + ' ms depois)');
  assert.ok(Buffer.byteLength(b1.raw, 'utf8') <= 8192, 'caso 1: corpo maior que BODY_MAX');
  assert.deepStrictEqual(b1.body, { agent: 'qoder', id: 'qoder:abc', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\p', error: false }, 'caso 1: corpo');
  // O corpo tem de ser aceito pela sala (Tarefa 2) e virar mesa trabalhando.
  var room1 = new Room({ art: art });
  var desk1 = room1.event(b1.body, Date.now());
  assert.ok(desk1, 'caso 1: a sala recusou o corpo do hook');
  assert.strictEqual(desk1.state, 'working', 'caso 1: estado na sala');
  assert.strictEqual(desk1.label, 'p', 'caso 1: nome na sala vem da pasta do cwd');
  ok('caso 1: qoder PreToolUse -> corpo working + stdout {} (e a sala aceita)');

  // ------------------------------------------ caso 2: Stop do Antigravity pede
  // ----------------------------------------------------- {"decision":"allow"}
  var agStop = { hookEventName: 'Stop', conversationId: UUID,
    workspacePaths: ['C:\\trabalho\\video'] };
  var r2 = await run(['antigravity', 'Stop'], { stdin: JSON.stringify(agStop), port: port });
  note('caso 2 (antigravity Stop)', r2);
  assert.strictEqual(r2.stdout, '{"decision":"allow"}\n',
    'caso 2: stdout foi ' + JSON.stringify(r2.stdout));
  assert.strictEqual(r2.stderr, '', 'caso 2: saiu erro: ' + r2.stderr);
  assert.strictEqual(r2.code, 0, 'caso 2: codigo de saida ' + r2.code);
  var b2 = await waitForBody(bodyWithId('antigravity:' + UUID), 1500);
  assert.ok(b2, 'caso 2: nenhum POST chegou');
  assert.deepStrictEqual(b2.body, { agent: 'antigravity', id: 'antigravity:' + UUID,
    state: 'attention', event: 'Stop', cwd: 'C:\\trabalho\\video', error: false },
    'caso 2: corpo');
  assertUuidId(b2.body.id, 'caso 2');
  ok('caso 2: antigravity Stop -> {"decision":"allow"} + corpo attention');

  // ------------------------- caso 3: Stop com fullyIdle false ainda e trabalho
  var r3 = await run(['antigravity', 'Stop'], {
    stdin: JSON.stringify({ hookEventName: 'Stop', conversationId: UUID, fullyIdle: false }),
    port: port });
  assert.strictEqual(r3.stdout, '{"decision":"allow"}\n', 'caso 3: stdout');
  assert.strictEqual(r3.code, 0, 'caso 3: codigo de saida');
  var b3 = await waitForBody(function (item) {
    return item.body && item.body.agent === 'antigravity' && item.body.event === 'Stop' &&
      item.body.state === 'working';
  }, 1500);
  assert.ok(b3, 'caso 3: nenhum POST novo chegou');
  assert.strictEqual(b3.body.state, 'working', 'caso 3: fullyIdle false -> ' + b3.body.state);
  ok('caso 3: Stop com fullyIdle:false -> state working');

  // ---------------------------------- caso 4: erro no PostToolUse vira error
  var r4 = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse', conversationId: UUID,
      error: 'a ferramenta quebrou' }),
    port: port });
  assert.strictEqual(r4.stdout, '{}\n', 'caso 4: stdout');
  assert.strictEqual(r4.code, 0, 'caso 4: codigo de saida');
  var b4 = await waitForBody(function (item) {
    return item.body && item.body.event === 'PostToolUse' && item.body.agent === 'antigravity';
  }, 1500);
  assert.ok(b4, 'caso 4: nenhum POST chegou');
  assert.strictEqual(b4.body.state, 'error', 'caso 4: state ' + b4.body.state);
  assert.strictEqual(b4.body.error, true, 'caso 4: error ' + b4.body.error);
  var room4 = new Room({ art: art });
  var desk4 = room4.event(b4.body, Date.now());
  assert.ok(desk4 && desk4.state === 'error', 'caso 4: a sala nao virou erro');
  assert.strictEqual(desk4.doing, 'erro', 'caso 4: balao do erro');
  ok('caso 4: PostToolUse com error -> state error + error:true (mesa vermelha)');

  // ------------ caso 4c: PreInvocation com error NAO vaza error:true para a sala
  var UUID_ERR = 'aabbccdd-1111-2222-3333-444455556666';
  var r4c = await run(['antigravity', 'PreInvocation'], {
    stdin: JSON.stringify({ hookEventName: 'PreInvocation', conversationId: UUID_ERR,
      error: 'erro antigo no payload' }),
    port: port });
  assert.strictEqual(r4c.stdout, '{}\n', 'caso 4c: stdout');
  assert.strictEqual(r4c.code, 0, 'caso 4c: codigo de saida');
  var b4c = await waitForBody(function (item) {
    return item.body && item.body.id === 'antigravity:' + UUID_ERR &&
      item.body.event === 'PreInvocation';
  }, 1500);
  assert.ok(b4c, 'caso 4c: nenhum POST chegou');
  assert.strictEqual(b4c.body.state, 'thinking', 'caso 4c: state ' + b4c.body.state);
  assert.strictEqual(b4c.body.error, false, 'caso 4c: error vazou em PreInvocation');
  ok('caso 4c: PreInvocation com error -> thinking + error:false (nao vaza erro)');

  // A tabela do Qoder nao tem estado de erro: um `error` no payload dela nao
  // pinta a mesa (a ferramenta que falha e progresso do turno).
  var r4b = await run(['qoder', 'PostToolUse'], {
    stdin: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 'errcheck',
      error: 'o que o Qoder nao manda hoje' }),
    port: port });
  assert.strictEqual(r4b.stdout, '{}\n', 'caso 4b: stdout');
  var b4b = await waitForBody(bodyWithId('qoder:errcheck'), 1500);
  assert.ok(b4b, 'caso 4b: nenhum POST chegou');
  assert.strictEqual(b4b.body.state, 'working', 'caso 4b: qoder com error -> ' + b4b.body.state);
  assert.strictEqual(b4b.body.error, false, 'caso 4b: o error do Qoder vazou no corpo');
  ok('caso 4b: payload do Qoder com error -> working + error:false (tabela do plano)');

  // ------------------------------ caso 5: aviso fora da tabela nao manda nada
  var before5 = received.length;
  var r5 = await run(['qoder', 'Desconhecido'], {
    stdin: JSON.stringify({ hook_event_name: 'Desconhecido', session_id: 'abc', cwd: 'C:\\p' }),
    port: port });
  assert.strictEqual(r5.stdout, '{}\n', 'caso 5: stdout');
  assert.strictEqual(r5.stderr, '', 'caso 5: saiu erro: ' + r5.stderr);
  assert.strictEqual(r5.code, 0, 'caso 5: codigo de saida');
  await delay(250);
  assert.strictEqual(received.length, before5, 'caso 5: chamou o servidor mesmo assim');
  ok('caso 5: evento fora da tabela -> so o stdout, nenhuma chamada, codigo 0');

  // ------------------------------------------ caso 6: servidor desligado
  var r6 = await run(['qoder', 'PreToolUse'], {
    stdin: JSON.stringify(qoderTool), port: dead });
  note('caso 6 (servidor desligado)', r6);
  assert.strictEqual(r6.stdout, '{}\n', 'caso 6: stdout');
  assert.strictEqual(r6.stderr, '', 'caso 6: saiu erro: ' + JSON.stringify(r6.stderr));
  assert.strictEqual(r6.code, 0, 'caso 6: codigo de saida');
  assert.ok(r6.ms < 1500, 'caso 6: demorou ' + r6.ms + ' ms para sair');
  ok('caso 6: servidor desligado -> stdout escrito, codigo 0, sem erro na saida');

  // ------------------------------------- caso 7: stdin que nunca chega (400 ms)
  var r7 = await run(['qoder', 'PreToolUse'], { stdin: null, port: port, killMs: 4000 });
  note('caso 7 (stdin nunca chega)', r7);
  assert.strictEqual(r7.stdout, '{}\n', 'caso 7: stdout');
  assert.strictEqual(r7.code, 0, 'caso 7: codigo de saida');
  assert.ok(r7.signal === null, 'caso 7: o processo foi morto a forca (' + r7.signal + ')');
  // O prazo tem de ser o do plano (STDIN_MS = 400), nao qualquer um: a linha sai
  // depois de ~400 ms e antes de 1 s. Com o limite menor o teste falharia aqui —
  // e e isso que prova que o prazo existe de verdade, nao so no texto.
  assert.ok(r7.lineMs >= 350, 'caso 7: stdout em ' + r7.lineMs +
    ' ms — o prazo do stdin e menor que os 400 ms do plano');
  assert.ok(r7.lineMs < 1000, 'caso 7: stdout em ' + r7.lineMs + ' ms (prazo acima de 1 s)');
  assert.ok(r7.ms <= 1500, 'caso 7: saiu em ' + r7.ms + ' ms sozinho');
  ok('caso 7: stdin que nunca chega -> {} em ' + r7.lineMs + ' ms e o processo sai');

  // ------------------------------------------- caso 8: stdin com JSON quebrado
  var r8 = await run(['qoder', 'PreToolUse'], {
    stdin: '{"hook_event_name": "PreToolUse", "session_id": ', port: port });
  note('caso 8 (JSON quebrado)', r8);
  assert.strictEqual(r8.stdout, '{}\n', 'caso 8: stdout');
  assert.strictEqual(r8.stderr, '', 'caso 8: saiu erro: ' + JSON.stringify(r8.stderr));
  assert.strictEqual(r8.code, 0, 'caso 8: codigo de saida');
  var r8b = await run(['antigravity', 'Stop'], { stdin: 'isso nem e json', port: port });
  assert.strictEqual(r8b.stdout, '{"decision":"allow"}\n',
    'caso 8: a resposta do Stop nao pode depender do payload');
  assert.strictEqual(r8b.code, 0, 'caso 8: codigo de saida');
  ok('caso 8: JSON quebrado -> mesma resposta, sem excecao (e o Stop continua allow)');

  // ------------------------------- caso 9: o comando registrado fora do marcador
  var commandQoder = 'node "' + HOOK + '" qoder PreToolUse';
  var commandAntigravity = 'node "' + HOOK.replace(/\\/g, '/') + '" antigravity Stop';
  assert.strictEqual(commandQoder.indexOf('qoder-hook.js'), -1,
    'caso 9: o comando do Qoder contem o marcador do Clawd');
  assert.strictEqual(commandAntigravity.indexOf('qoder-hook.js'), -1,
    'caso 9: o comando do Antigravity contem o marcador do Clawd');
  assert.strictEqual(HOOK.indexOf('qoder-hook.js'), -1, 'caso 9: o caminho contem o marcador');
  assert.strictEqual(path.basename(HOOK), 'escritorio-hook.js', 'caso 9: nome do arquivo');
  ok('caso 9: nem o caminho nem o comando registrado tem o texto qoder-hook.js');

  // ---------------- extras: os limites fixos do plano e a fonte de dados so stdin
  var source = fs.readFileSync(HOOK, 'utf8');
  assert.ok(source.indexOf('STDIN_MS = 400') !== -1, 'extra: STDIN_MS nao e 400');
  assert.ok(source.indexOf('POST_TIMEOUT_MS = 100') !== -1, 'extra: POST_TIMEOUT_MS nao e 100');
  assert.ok(source.indexOf('BODY_MAX = 8192') !== -1, 'extra: BODY_MAX nao e 8192');
  assert.ok(source.indexOf('STDIN_MAX = 262144') !== -1,
    'extra: o teto de leitura do stdin nao e 256 KB (payloads de 20 KB tem de caber)');
  assert.ok(source.indexOf('DEFAULT_PORT = 3000') !== -1, 'extra: a porta padrao nao e 3000');
  assert.ok(source.indexOf('ESCRITORIO_PORT') !== -1, 'extra: o hook ignora ESCRITORIO_PORT');
  // A conferencia do uuid canonico (8-4-4-4-12) esta no script — os casos de id
  // acima sao a prova de comportamento; isto e a companhia dela.
  assert.ok(source.indexOf('{8}') !== -1 && source.indexOf('{12}') !== -1 &&
    /8-4-4-4-12/.test(source), 'extra: o uuid exigido nao e o canonico 8-4-4-4-12');
  assert.ok(source.indexOf('socket.unref()') !== -1, 'extra: o socket do POST nao e liberado');
  assert.ok(source.indexOf('qoder-hook.js') === -1, 'extra: o script menciona o marcador do Clawd');
  // O hook so le o stdin: nada de disco, nada do Clawd, nada de pacote.
  ['fs', 'os', 'path', 'child_process', 'sqlite'].forEach(function (mod) {
    assert.ok(source.indexOf("require('" + mod) === -1, 'extra: o hook usa ' + mod);
  });
  assert.ok(source.indexOf("require('http')") !== -1, 'extra: o hook nao usa http');
  ok('extras: limites fixos do plano, socket liberado, so http + stdin');

  // -------------------------------- extras: argv inesperado e payload sem id
  var beforeA = received.length;
  var e1 = await run([], { stdin: JSON.stringify(qoderTool), port: port });
  assert.strictEqual(e1.stdout, '{}\n', 'extra: sem argv nenhum');
  assert.strictEqual(e1.code, 0, 'extra: sem argv, codigo ' + e1.code);
  var e2 = await run(['desconhecido', 'Stop'], { stdin: JSON.stringify({ session_id: 'abc' }), port: port });
  assert.strictEqual(e2.stdout, '{}\n', 'extra: agente desconhecido');
  assert.strictEqual(e2.code, 0, 'extra: agente desconhecido, codigo');
  var e3 = await run(['antigravity', 'Stop'], { stdin: '{}', port: port });
  assert.strictEqual(e3.stdout, '{"decision":"allow"}\n', 'extra: Stop sem payload');
  assert.strictEqual(e3.code, 0, 'extra: Stop sem payload, codigo');
  var e4 = await run(['qoder', 'PreToolUse'], {
    stdin: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: 'C:\\p' }), port: port });
  assert.strictEqual(e4.stdout, '{}\n', 'extra: qoder sem session_id');
  await delay(200);
  assert.strictEqual(received.length, beforeA, 'extra: veio POST sem agente/id valido');
  ok('extras: argv vazio, agente desconhecido, payload sem id -> {} e codigo 0, sem POST');

  // -------------------------------- extras: o id do Antigravity pela pasta da
  // ------------------------------------------------- conversa (sem conversationId)
  var e5 = await run(['antigravity', 'PostInvocation'], {
    stdin: JSON.stringify({ hookEventName: 'PostInvocation',
      transcriptPath: 'C:\\Users\\y\\.gemini\\antigravity\\brain\\' + UUID2 +
        '\\.system_generated\\logs\\transcript.jsonl' }),
    port: port });
  assert.strictEqual(e5.stdout, '{}\n', 'extra: stdout do PostInvocation');
  var b5 = await waitForBody(bodyWithId('antigravity:' + UUID2), 1500);
  assert.ok(b5, 'extra: sem conversationId o aviso nao chegou com o uuid da pasta');
  assertUuidId(b5.body.id, 'extra (transcriptPath)');
  assert.strictEqual(b5.body.id, 'antigravity:' + UUID2, 'extra: o uuid do aviso');
  assert.strictEqual(b5.body.state, 'idle', 'extra: PostInvocation -> idle');
  assert.strictEqual(b5.body.event, 'PostInvocation', 'extra: evento no corpo');
  assert.strictEqual(b5.body.cwd, '', 'extra: sem cwd no payload nao inventa pasta');
  ok('extras: sem conversationId, o uuid sai da transcriptPath da conversa');

  // ...mas uma pasta que nao e conversa (logs, steps) nao ganha mesa nenhuma.
  var beforeGen = received.length;
  var e5b = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse',
      transcriptPath: 'C:\\trabalho\\qualquer\\logs\\transcript.jsonl' }),
    port: port });
  assert.strictEqual(e5b.stdout, '{}\n', 'extra: stdout sem conversa');
  assert.strictEqual(e5b.code, 0, 'extra: codigo de saida sem conversa');
  await delay(200);
  assert.strictEqual(received.length, beforeGen, 'extra: pasta generica virou mesa');
  ok('extras: transcriptPath sem uuid e pasta generica -> nenhum aviso');

  // ---------------- extras: o id do Antigravity so pode ser um uuid canonico (fix)
  // A Tarefa 4 faz `antigravity:<id>` virar ~/.gemini/antigravity/brain/<id>/...,
  // entao nem palavra solta, nem caminho com "../", nem "..." saem daqui como aviso.
  var beforeUuid = received.length;
  var u1 = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse', conversationId: 'meu-chat-2' }),
    port: port });
  assert.strictEqual(u1.stdout, '{}\n', 'uuid: stdout com conversationId = palavra');
  assert.strictEqual(u1.code, 0, 'uuid: codigo com conversationId = palavra');
  assert.strictEqual(u1.stderr, '', 'uuid: saiu erro: ' + JSON.stringify(u1.stderr));
  var u2 = await run(['antigravity', 'Stop'], {
    stdin: JSON.stringify({ hookEventName: 'Stop', conversationId: '../../evil',
      cwd: 'C:\\p' }), port: port });
  assert.strictEqual(u2.stdout, '{"decision":"allow"}\n',
    'uuid: o Stop com "../" tem de responder allow igual');
  assert.strictEqual(u2.code, 0, 'uuid: codigo do Stop com "../"');
  var u3 = await run(['antigravity', 'PostInvocation'], {
    stdin: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: '..',
      transcriptPath: 'C:\\Users\\y\\.gemini\\antigravity\\brain\\..\\logs\\transcript.jsonl' }),
    port: port });
  assert.strictEqual(u3.stdout, '{}\n', 'uuid: stdout com id e caminho de travessia');
  // Id com a cara de uuid mas fora do 8-4-4-4-12 (rabo curto, e sopa de hex com
  // tracos): a conferencia antiga do script deixava os dois passar; nenhum vira aviso.
  var u4 = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse',
      conversationId: 'f4c1a3b2-7d6e-4c5f-9a0b-1234567890a' }), port: port });
  assert.strictEqual(u4.stdout, '{}\n', 'uuid: stdout com id fora do formato');
  var u4b = await run(['antigravity', 'PostInvocation'], {
    stdin: JSON.stringify({ hookEventName: 'PostInvocation',
      conversationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa' }), port: port });
  assert.strictEqual(u4b.stdout, '{}\n', 'uuid: stdout com sopa de hex e tracos');
  await delay(250);
  assert.strictEqual(received.length, beforeUuid,
    'uuid: saiu aviso com id que nao e uuid: ' + JSON.stringify(
      received.slice(beforeUuid).map(function (item) { return item.body && item.body.id; })));
  ok('extras: conversationId que nao e uuid (palavra, "../", "..", formato errado) -> nenhum aviso');

  // ...e um conversationId ruim NAO apaga o fallback: se a transcriptPath trouxer
  // um uuid de verdade, e ele que vira o id da mesa.
  var u5 = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse', conversationId: 'meu-chat-2',
      transcriptPath: 'C:\\Users\\y\\.gemini\\antigravity\\brain\\' + UUID3 +
        '\\.system_generated\\logs\\transcript.jsonl' }),
    port: port });
  assert.strictEqual(u5.stdout, '{}\n', 'uuid: stdout do fallback');
  assert.strictEqual(u5.code, 0, 'uuid: codigo do fallback');
  var bU5 = await waitForBody(bodyWithId('antigravity:' + UUID3), 1500);
  assert.ok(bU5, 'uuid: o fallback da transcriptPath nao funcionou');
  assertUuidId(bU5.body.id, 'uuid (fallback)');
  ok('extras: conversationId ruim + uuid na transcriptPath -> o uuid vira o id');

  // Pasta de conversa com nome de gente (nao "logs", nao generica) e sem uuid em
  // lugar nenhum: o nome da pasta NAO pode virar id (era o que vazava antes).
  var beforeName = received.length;
  var u6 = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse',
      transcriptPath: 'C:\\Users\\demo\\Documents\\sample-project\\.system_generated\\logs\\transcript.jsonl' }),
    port: port });
  assert.strictEqual(u6.stdout, '{}\n', 'uuid: stdout de pasta sem uuid');
  assert.strictEqual(u6.code, 0, 'uuid: codigo de pasta sem uuid');
  var u7 = await run(['antigravity', 'PostInvocation'], {
    stdin: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'meu-chat-2',
      transcriptPath: 'C:\\trabalho\\meu-chat-2\\logs\\transcript.jsonl' }),
    port: port });
  assert.strictEqual(u7.stdout, '{}\n', 'uuid: stdout de caminho com pasta e sem uuid');
  await delay(250);
  assert.strictEqual(received.length, beforeName,
    'uuid: nome de pasta virou id: ' + JSON.stringify(
      received.slice(beforeName).map(function (item) { return item.body && item.body.id; })));
  ok('extras: transcriptPath sem uuid (pasta com nome, caminho \\logs\\) -> nenhum aviso');

  // ---------------- extras: ESCRITORIO_PORT sem valor falha aberto (fix)
  // 'abc' nao pode derrubar o agente: uma linha no stdout, codigo 0, nenhum erro
  // na saida e o processo sai sozinho. O script cai de proposito na porta padrao
  // (3000 = o escritorio vivo), entao este caso usa um payload sem conversa: assim
  // o check nunca escreve na sala de verdade.
  var beforeJunk = received.length;
  var j1 = await run(['antigravity', 'PostToolUse'], {
    stdin: JSON.stringify({ hookEventName: 'PostToolUse', conversationId: 'sem-uuid' }),
    port: 'abc' });
  assert.strictEqual(j1.stdout, '{}\n', 'porta lixo: stdout foi ' + JSON.stringify(j1.stdout));
  assert.strictEqual(j1.stderr, '', 'porta lixo: saiu erro: ' + JSON.stringify(j1.stderr));
  assert.strictEqual(j1.code, 0, 'porta lixo: codigo de saida ' + j1.code);
  assert.strictEqual(j1.signal, null, 'porta lixo: o processo foi morto a forca');
  assert.ok(j1.ms < 1500, 'porta lixo: saiu em ' + j1.ms + ' ms');
  assert.strictEqual((j1.stdout.match(/\n/g) || []).length, 1,
    'porta lixo: nao foi uma linha so: ' + JSON.stringify(j1.stdout));
  var j2 = await run(['qoder', 'PreToolUse'], {
    stdin: '{}', port: '09abc' });
  assert.strictEqual(j2.stdout, '{}\n', 'porta lixo 2: stdout');
  assert.strictEqual(j2.stderr, '', 'porta lixo 2: saiu erro: ' + JSON.stringify(j2.stderr));
  assert.strictEqual(j2.code, 0, 'porta lixo 2: codigo de saida ' + j2.code);
  assert.ok(j2.ms < 1500, 'porta lixo 2: saiu em ' + j2.ms + ' ms');
  await delay(250);
  assert.strictEqual(received.length, beforeJunk, 'porta lixo: chegou POST ao servidor de mentira');
  ok('extras: ESCRITORIO_PORT="abc" -> uma linha, codigo 0, sem erro, sem crash');

  // A porta do ambiente continua sendo a usada quando vem com espacos em volta:
  // o valor e conferido como numero. Se alguem apertar demais a conferencia, um
  // hook bem configurado cairia em silencio na porta padrao (3000) — e e aqui que
  // isso aparece.
  var j3 = await run(['qoder', 'SessionStart'], {
    stdin: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'paddedport' }),
    port: ' ' + port + ' ' });
  assert.strictEqual(j3.stdout, '{}\n', 'porta com espaco: stdout');
  assert.strictEqual(j3.code, 0, 'porta com espaco: codigo');
  var bJ3 = await waitForBody(bodyWithId('qoder:paddedport'), 1500);
  assert.ok(bJ3, 'porta com espaco: o aviso nao chegou ao servidor de mentira');
  assert.strictEqual(bJ3.body.state, 'idle', 'porta com espaco: estado do aviso');
  ok('extras: ESCRITORIO_PORT com espacos em volta ainda e a porta usada pelo POST');

  // --------------------------------- extras: payload grande (20 KB) tem de chegar
  // Medido na revisao final: um PreToolUse do Qoder com tool_input de 20 KB sumia
  // sem aviso nenhum, porque a leitura era cortada em 8 KB (a mesa ficava congelada
  // em 'thinking' — o Qoder nao tem leitura de disco de reserva). O teto da leitura
  // e agora STDIN_MAX, e o corpo enviado continua pequeno: so os campos da sala.
  var bigInput = new Array(2100).join('0123456789');   // ~20 KB dentro do payload
  var e6 = await run(['qoder', 'PreToolUse'], {
    stdin: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'big20k',
      tool_name: 'Bash', tool_input: { command: bigInput } }),
    port: port });
  assert.strictEqual(e6.stdout, '{}\n', 'payload 20 KB: stdout');
  assert.strictEqual(e6.code, 0, 'payload 20 KB: codigo ' + e6.code);
  assert.strictEqual(e6.stderr, '', 'payload 20 KB: lancou erro: ' + JSON.stringify(e6.stderr));
  assert.ok(e6.ms < 1500, 'payload 20 KB: saiu em ' + e6.ms + ' ms');
  var b6 = await waitForBody(bodyWithId('qoder:big20k'), 1500);
  assert.ok(b6, 'extra: o aviso de um payload de 20 KB NAO chegou (o corte de 8 KB voltou)');
  assert.strictEqual(b6.body.state, 'working', 'payload 20 KB: estado do aviso');
  assert.deepStrictEqual(Object.keys(b6.body).sort(),
    ['agent', 'cwd', 'error', 'event', 'id', 'state'],
    'payload 20 KB: o corpo levou campos demais: ' + JSON.stringify(b6.body));
  assert.ok(Buffer.byteLength(JSON.stringify(b6.body), 'utf8') <= 8192,
    'payload 20 KB: o corpo passou do teto do POST (BODY_MAX)');
  ok('extras: tool_input de 20 KB -> aviso chega, com corpo pequeno e so os campos da sala');

  // -------------------------------- extras: stdin maior que o teto de leitura
  // Acima do STDIN_MAX o JSON chega cortado de qualquer jeito: o hook responde na
  // hora, nao manda aviso nenhum e sai sozinho — 300 KB no stdin nao podem travar,
  // estourar a memoria nem quebrar o turno do agente.
  var beforeHuge = received.length;
  var ehuge = await run(['qoder', 'UserPromptSubmit'], {
    stdin: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'huge300k',
      tool_input: { text: new Array(30000).join('abcdefghij') } }),   // ~300 KB
    port: port });
  assert.strictEqual(ehuge.stdout, '{}\n', 'stdin 300 KB: stdout');
  assert.strictEqual(ehuge.code, 0, 'stdin 300 KB: codigo ' + ehuge.code);
  assert.strictEqual(ehuge.signal, null, 'stdin 300 KB: teve de ser morto a forca');
  assert.ok(ehuge.ms < 1500, 'stdin 300 KB: ficou vivo ' + ehuge.ms + ' ms');
  await delay(200);
  assert.strictEqual(received.length, beforeHuge, 'stdin 300 KB: mandou aviso de payload cortado');
  ok('extras: stdin acima de STDIN_MAX -> responde, nao manda aviso, sai 0 sozinho');

  // JSON quebrado de proposito (comeca e nao termina): mesma saida, zero avisos.
  var beforeBroken = received.length;
  var ebrk = await run(['qoder', 'UserPromptSubmit'], {
    stdin: '{"hook_event_name": "UserPromptSubmit", "session_id": "quebrado", "a": ' +
      new Array(1500).join('['),
    port: port });
  assert.strictEqual(ebrk.stdout, '{}\n', 'stdin quebrado: stdout');
  assert.strictEqual(ebrk.code, 0, 'stdin quebrado: codigo ' + ebrk.code);
  assert.ok(ebrk.ms < 1500, 'stdin quebrado: ficou vivo ' + ebrk.ms + ' ms');
  await delay(200);
  assert.strictEqual(received.length, beforeBroken, 'stdin quebrado: mandou aviso');
  ok('extras: JSON truncado/quebrado no stdin -> responde e nao manda aviso');

  // Um intermediario do PowerShell pode deixar o BOM na frente do payload (#638
  // do Clawd): o aviso tem de sair mesmo assim.
  var e9 = await run(['qoder', 'SessionStart'], {
    stdin: '\uFEFF' + JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'bomcheck' }),
    port: port });
  assert.strictEqual(e9.stdout, '{}\n', 'extra: stdout com BOM');
  var b9 = await waitForBody(bodyWithId('qoder:bomcheck'), 1500);
  assert.ok(b9, 'extra: o BOM na frente do payload matou o aviso');
  assert.strictEqual(b9.body.state, 'idle', 'extra: SessionStart -> idle');
  ok('extras: payload com BOM de UTF-8 ainda vira aviso');

  // Um corpo que passa na leitura (STDIN_MAX) mas nao cabe no teto do POST
  // (BODY_MAX, 8192 bytes): letras de dois bytes fazem o corpo estourar sem
  // estourar a leitura — o hook ai nao tenta nem mandar, e o servidor tambem tem
  // o seu 413 (server.js).
  var beforeFat = received.length;
  var wide = 'C:\\pasta\\';
  for (var i = 0; i < 5000; i++) wide += 'á';
  var e8 = await run(['qoder', 'UserPromptSubmit'], {
    stdin: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'abc', cwd: wide }),
    port: port });
  assert.ok(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'abc',
    cwd: wide }).length < 8192,
  'extra: o payload de teste passou do teto da leitura (caracteres) e o motivo do zero POST ficou turvo');
  assert.ok(Buffer.byteLength(wide, 'utf8') > 8192,
    'extra: o cwd do teste nao estouraria o teto do corpo em bytes');
  assert.strictEqual(e8.stdout, '{}\n', 'extra: corpo estourado -> stdout');
  assert.strictEqual(e8.code, 0, 'extra: corpo estourado, codigo ' + e8.code);
  assert.strictEqual(e8.stderr, '', 'extra: corpo estourado lançou erro: ' + e8.stderr);
  await delay(200);
  assert.strictEqual(received.length, beforeFat, 'extra: mandou um corpo maior que 8 KB');
  ok('extras: corpo acima de 8192 bytes -> nenhum POST, resposta na hora');

  // --------------------------------------- extras: servidor que nunca responde
  hang = true;
  var e7 = await run(['qoder', 'Notification'], {
    stdin: JSON.stringify({ hook_event_name: 'Notification', session_id: 'abc' }), port: port });
  note('extra (servidor sem resposta)', e7);
  hang = false;
  assert.strictEqual(e7.stdout, '{}\n', 'extra: servidor mudo -> stdout');
  assert.strictEqual(e7.code, 0, 'extra: servidor mudo, codigo ' + e7.code);
  assert.ok(e7.ms < 1500, 'extra: servidor mudo segurou o processo ' + e7.ms + ' ms');
  var b7 = await waitForBody(bodyWithId('qoder:abc'), 500);
  assert.ok(b7, 'extra: o aviso nao chegou apesar de o servidor nao responder');
  ok('extras: servidor que nunca responde -> o aviso sai e o processo termina');

  // --------------------------------------- extras: helper sub / sup no hook
  await run(['qoder', 'PreToolUse'], {
    stdin: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'hsub',
      tool_name: 'invoke_subagent', tool_input: { Role: 'Codebase Researcher' } }),
    port: port });
  var bSub = await waitForBody(bodyWithId('qoder:hsub'), 1500);
  assert.ok(bSub && bSub.body.helper === 'sub', 'esperava helper sub para invoke_subagent');

  await run(['qoder', 'PreToolUse'], {
    stdin: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'hsup',
      tool_name: 'enter_plan_mode', tool_input: {} }),
    port: port });
  var bSup = await waitForBody(bodyWithId('qoder:hsup'), 1500);
  assert.ok(bSup && bSup.body.helper === 'sup', 'esperava helper sup para enter_plan_mode');

  // O id da chamada vai junto: e o que deixa a sala casar comeco e fim.
  await run(['qoder', 'PreToolUse'], {
    stdin: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'hcall',
      tool_name: 'Agent', tool_use_id: 'toolu_123', tool_input: { subagent_type: 'explore' } }),
    port: port });
  var bCall = await waitForBody(bodyWithId('qoder:hcall'), 1500);
  assert.ok(bCall && bCall.body.helper === 'sub', 'esperava helper sub para Agent');
  assert.strictEqual(bCall.body.call, 'toolu_123', 'esperava o id da chamada no aviso');
  ok('extras: helper sub/sup identificado pelo tool_name, com o id da chamada');

  // ------------------------------------------------ extras: eventos do Claude Code
  var claudeCases = [
    { event: 'UserPromptSubmit', stdin: { session_id: 'cl-1', cwd: 'C:\\cl' }, state: 'thinking' },
    { event: 'PreToolUse', stdin: { session_id: 'cl-2', cwd: 'C:\\cl', tool_name: 'Read' }, state: 'working' },
    { event: 'PreToolUse', stdin: { session_id: 'cl-3', cwd: 'C:\\cl', tool_name: 'Agent', tool_use_id: 'csub1', tool_input: { subagent_type: 'Explore' } }, state: 'working', helper: 'sub' },
    { event: 'PreToolUse', stdin: { session_id: 'cl-4', cwd: 'C:\\cl', tool_name: 'EnterPlanMode', tool_use_id: 'csup1' }, state: 'working', helper: 'sup' },
    { event: 'Notification', stdin: { session_id: 'cl-5', cwd: 'C:\\cl', message: 'Aguardando' }, state: 'notification' },
    { event: 'Stop', stdin: { session_id: 'cl-6', cwd: 'C:\\cl' }, state: 'attention' },
    { event: 'SessionEnd', stdin: { session_id: 'cl-7', cwd: 'C:\\cl' }, state: 'sleeping' }
  ];
  for (var ci = 0; ci < claudeCases.length; ci++) {
    var cc = claudeCases[ci];
    var rc = await run(['claude', cc.event], { stdin: JSON.stringify(cc.stdin), port: port });
    assert.strictEqual(rc.stdout, '{}\n', 'claude ' + cc.event + ': stdout');
    assert.strictEqual(rc.code, 0, 'claude ' + cc.event + ': codigo ' + rc.code);
    var expectedId = 'claude:' + cc.stdin.session_id;
    var bc = await waitForBody(bodyWithId(expectedId), 1500);
    assert.ok(bc, 'claude ' + cc.event + ': nenhum POST chegou');
    assert.strictEqual(bc.body.agent, 'claude', 'claude ' + cc.event + ': agent');
    assert.strictEqual(bc.body.id, expectedId, 'claude ' + cc.event + ': id');
    assert.strictEqual(bc.body.state, cc.state, 'claude ' + cc.event + ': state');
    assert.strictEqual(bc.body.error, false, 'claude ' + cc.event + ': error');
    if (cc.helper) assert.strictEqual(bc.body.helper, cc.helper, 'claude ' + cc.event + ': helper');
  }
  ok('extras: claude code (UserPromptSubmit, PreToolUse, Agent->sub, EnterPlanMode->sup, Notification, Stop, SessionEnd)');

  // ------------------------------ bg: despacho em segundo plano (Qoder)
  // O chat 05e3df7c (2026-12-19) confirmou o Agent em 11,6 s: sem o sinal de
  // segundo plano no aviso, a sala trata o fim como primeiro plano e derruba o
  // subagente da mesa enquanto ele ainda roda.
  var bgPre = { hook_event_name: 'PreToolUse', session_id: 'bgtest1', cwd: 'C:\\p\\bg',
    tool_name: 'Agent', tool_use_id: 'call_bg1',
    tool_input: { description: 'trabalho', subagent_type: 'scout', run_in_background: true } };
  var rbg1 = await run(['qoder', 'PreToolUse'], { stdin: JSON.stringify(bgPre), port: port });
  note('bg PreToolUse', rbg1);
  var bgb1 = await waitForBody(function (item) {
    return item.body && item.body.id === 'qoder:bgtest1' && item.body.event === 'PreToolUse';
  }, 1500);
  assert.ok(bgb1, 'bg Pre: nenhum POST chegou');
  assert.strictEqual(bgb1.body.helper, 'sub', 'bg Pre: helper esperado');
  assert.strictEqual(bgb1.body.call, 'call_bg1', 'bg Pre: call esperado');
  assert.strictEqual(bgb1.body.bg, 1, 'bg Pre: run_in_background true tem de virar bg=1');

  var bgPost = { hook_event_name: 'PostToolUse', session_id: 'bgtest1', cwd: 'C:\\p\\bg',
    tool_name: 'Agent', tool_use_id: 'call_bg1',
    tool_response: 'Async agent launched successfully.' };
  var rbg2 = await run(['qoder', 'PostToolUse'], { stdin: JSON.stringify(bgPost), port: port });
  note('bg PostToolUse', rbg2);
  var bgb2 = await waitForBody(function (item) {
    return item.body && item.body.id === 'qoder:bgtest1' && item.body.event === 'PostToolUse';
  }, 1500);
  assert.ok(bgb2, 'bg Post: nenhum POST chegou');
  assert.strictEqual(bgb2.body.bg, 1, 'bg Post: "Async agent launched" tem de virar bg=1');

  // Chamada sem nenhum sinal: o corpo nao ganha bg (a regra de duracao segue).
  var fgPre = { hook_event_name: 'PreToolUse', session_id: 'bgtest2', cwd: 'C:\\p\\fg',
    tool_name: 'Agent', tool_use_id: 'call_fg1', tool_input: { prompt: 'x' } };
  await run(['qoder', 'PreToolUse'], { stdin: JSON.stringify(fgPre), port: port });
  var fgb = await waitForBody(bodyWithId('qoder:bgtest2'), 1500);
  assert.ok(fgb && fgb.body.helper === 'sub', 'fg: helper esperado');
  assert.strictEqual(fgb.body.bg, undefined, 'fg: sem sinal nao pode haver bg');
  ok('bg: run_in_background e "Async agent launched" viram bg=1 no aviso');

  console.log('\n--- tempos medidos ---');
  timings.forEach(function (line) { console.log(line); });
  console.log('POSTs recebidos: ' + received.length);
  console.log('\nok: o hook responde na hora, manda o aviso e nunca trava o agente.');
}

main().then(function () {
  server.close();
  if (server.closeAllConnections) server.closeAllConnections();
}).catch(function (error) {
  console.log('\nFAIL: ' + (error && error.stack ? error.stack : error));
  server.close();
  if (server.closeAllConnections) server.closeAllConnections();
  process.exit(1);
});
