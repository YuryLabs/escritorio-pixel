'use strict';

// Confere o servidor (server.js) por HTTP, com processos filhos reais subindo em
// porta de mentira: POST /state so de 127.0.0.1 e com corpo de no maximo 8 KB,
// JSON quebrado sem estrago nenhum, GET /state = 405, a pagina estatica e a
// protecao de caminho, e — com o relogio de tick ligado e as pastas de mentira em
// os.tmpdir() — a sala que volta do arquivo de estado com a pilha de tokens e o
// nome certo, sem reavivar conversa velha nem apagada, o teto de 18 mesas e de 30
// minutos que o arquivo grava, o byte nulo na URL (400 na hora, sem pendurar o
// pedido nem excecao no processo), o POST vindo de qualquer 127.x, o corpo
// abortado no meio (400) e o listen em porta tomada (avisa e sai com codigo 1), e
// a falha teimosa de gravar o estado, que sai UMA vez no log e nao uma vez por
// tick de 2 s.
//
// Nada aqui toca a maquina de verdade: ESCRITORIO_HOME aponta para um banco do
// Qoder e uma pasta do Antigravity de mentira, e ESCRITORIO_STATE para um arquivo
// em os.tmpdir().
//
// Uso: node tools/check-server.js

var assert = require('assert');
var fs = require('fs');
var http = require('http');
var net = require('net');
var os = require('os');
var path = require('path');
var spawn = require('child_process').spawn;

var sqlite = require('node:sqlite');

var ROOT = path.join(__dirname, '..');
var SERVER = path.join(ROOT, 'server.js');

var NOW = Date.now();
var OLD = NOW - 40 * 60 * 1000;      // fora dos 30 minutos da volta
var MIN = 60000;

// uuids de mentira, no formato canonico que o Antigravity exige.
var AG_LIVE = 'a1b2c3d4-1111-4222-8333-aaaabbbbcccc';
var AG_OLD = 'a1b2c3d4-2222-4333-8444-ddddeeeeffff';
var AG_GONE = 'a1b2c3d4-3333-4444-8555-ffff00001111';

// ids de conversa do Bionic de mentira (o que importa e o sufixo depois de 'bionic:').
var BI_LIVE = 'bi-viva';
var BI_KEEP = 'bi-keep';
var BI_KID = 'bi-filha';
var BI_NEW = 'bi-nova';

var dirs = [];
var kids = [];
var cases = 0;

function ok(name) {
  cases++;
  console.log('ok  ' + name);
}

function delay(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function tmpDir(tag) {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-server-' + tag + '-'));
  dirs.push(dir);
  return dir;
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

// Muda a data de modificacao de um arquivo: a janela de 20 s do Antigravity e o
// corte de 30 minutos da volta sao decididos por ela.
function touch(file, ms) {
  var when = new Date(ms);
  fs.utimesSync(file, when, when);
}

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

// ------------------------------------------------------------------ o servidor

function request(options, body) {
  return new Promise(function (resolve, reject) {
    var req = http.request({
      host: options.host || '127.0.0.1',
      port: options.port,
      method: options.method || 'GET',
      path: options.path,
      headers: options.headers,
      localAddress: options.localAddress,
      timeout: options.timeoutMs || 5000
    }, function (res) {
      var text = '';
      res.setEncoding('utf8');
      res.on('data', function (chunk) { text += chunk; });
      res.on('end', function () { resolve({ status: res.statusCode, text: text }); });
    });
    req.on('error', reject);
    req.on('timeout', function () { req.destroy(new Error('tempo esgotado')); });
    req.end(body === undefined || body === null ? '' : body);
  });
}

// Sobe `node server.js <flags>` com PORT, ESCRITORIO_STATE e ESCRITORIO_HOME de
// mentira e espera a porta responder.
function start(name, flags, env) {
  var kid = { name: name, out: '', err: '', port: 0, child: null, exitCode: null };
  return freePort().then(function (port) {
    kid.port = port;
    return new Promise(function (resolve, reject) {
      var full = {};
      Object.keys(process.env).forEach(function (key) { full[key] = process.env[key]; });
      Object.keys(env).forEach(function (key) { full[key] = env[key]; });
      full.PORT = String(port);
      var child = spawn(process.execPath, [SERVER].concat(flags), {
        cwd: ROOT, env: full, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
      });
      kid.child = child;
      kids.push(kid);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', function (chunk) { kid.out += chunk; });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', function (chunk) { kid.err += chunk; });
      child.on('error', reject);
      child.on('exit', function (code, signal) {
        kid.exitCode = code === null ? 'killed' : code;
        kid.signal = signal;
      });
      var waited = 0;
      (function up() {
        request({ port: port, path: '/' }).then(function (res) {
          if (res.status) return resolve(kid);
          throw new Error('sem resposta');
        }).catch(function () {
          if (kid.exitCode !== null) {
            return reject(new Error(name + ' saiu cedo: ' + kid.out + kid.err));
          }
          waited += 150;
          if (waited > 10000) return reject(new Error(name + ' nao subiu na porta ' + port));
          setTimeout(up, 150);
        });
      })();
    });
  });
}

function stop(kid) {
  return new Promise(function (resolve) {
    if (!kid.child || kid.exitCode !== null) return resolve();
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

// Sobe o servidor numa porta JA tomada (sem esperar que ela responda): e assim
// que se confere o erro do listen. O codigo de saida aparece em kid.child.exitCode
// quando o processo sair sozinho.
function spawnOn(port, env) {
  var kid = { name: 'porta-ocupada', out: '', err: '', port: port, child: null, exitCode: null };
  var full = {};
  Object.keys(process.env).forEach(function (key) { full[key] = process.env[key]; });
  Object.keys(env).forEach(function (key) { full[key] = env[key]; });
  full.PORT = String(port);
  var child = spawn(process.execPath, [SERVER, '--test'], {
    cwd: ROOT, env: full, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  kid.child = child;
  kids.push(kid);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', function (chunk) { kid.out += chunk; });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', function (chunk) { kid.err += chunk; });
  child.on('error', function () { kid.exitCode = 'spawn-falhou'; });
  child.on('exit', function (code) { kid.exitCode = code === null ? 'killed' : code; });
  return kid;
}

// Cliente cru: manda um POST /state INCOMPLETO (Content-Length maior que o corpo)
// e so fecha na saida (FIN) — o servidor ve o pedido se desfazer no meio e ainda
// tem a porta de leitura aberta para receber a resposta. Devolve o comeco da
// resposta como texto ('' quando o servidor nao responde nada).
function rawAbortedPost(port, text) {
  return new Promise(function (resolve, reject) {
    var sock = net.connect(port, '127.0.0.1');
    var acc = '';
    var done = false;
    function finish(value) {
      if (done) return;
      done = true;
      resolve(value);
    }
    sock.on('error', function (error) {
      sock.destroy();
      finish(acc + '#erro:' + error.code);
    });
    sock.on('data', function (chunk) { acc += chunk.toString('latin1'); });
    sock.on('close', function () { finish(acc); });
    sock.once('connect', function () {
      sock.write('POST /state HTTP/1.1\r\nHost: 127.0.0.1\r\n' +
        'Content-Type: application/json\r\nContent-Length: ' + (text.length + 20) +
        '\r\n\r\n' + text);
      sock.end();
    });
    setTimeout(function () {
      sock.destroy();
      finish(acc);
    }, 4000);
  });
}

function poll(fn, limitMs) {
  var start = Date.now();
  return new Promise(function (resolve) {
    (function once() {
      var value = null;
      try {
        value = fn();
      } catch (error) {
        value = null;
      }
      if (value) return resolve(value);
      if (Date.now() - start > limitMs) return resolve(null);
      setTimeout(once, 100);
    })();
  });
}

// O arquivo de estado como o servidor o escreve; null quando ainda nao existe ou
// quando nao e uma lista.
function readState(file) {
  try {
    var raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? raw : null;
  } catch (error) {
    return null;
  }
}

function desk(list, id) {
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

// Quantas vezes `needle` aparece em `haystack` (o log e um texto so; a mesma linha
// repetida no e contada, nao so a presenca dela).
function countText(haystack, needle) {
  var n = 0;
  var at = haystack.indexOf(needle);
  while (at !== -1) {
    n++;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return n;
}

// ---------------------------------------------------------------- pastas falsas

// O banco do Qoder de mentira, no caminho que o leitor usa dentro de ESCRITORIO_HOME.
function fakeQoderDb(home, rows) {
  var file = path.join(home, 'AppData', 'Roaming', 'com.qoder.app.stable', 'main.sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  var db = new sqlite.DatabaseSync(file);
  db.exec('create table chat_sessions (' +
    'session_id text primary key, title text, cwd text,' +
    'archived integer default 0, deleted_at integer, updated_at integer)');
  db.exec('create table chat_session_active_turns (' +
    'session_id text, turn_id text, observed_at integer)');
  db.exec('create table local_inbox_items (' +
    'session_id text, source_session_id text, event_type text,' +
    ' occurred_at integer, handled_at integer)');
  var put = db.prepare('insert into chat_sessions (session_id, title, cwd, archived,' +
    ' deleted_at, updated_at) values (?, ?, ?, 0, ?, ?)');
  rows.forEach(function (row) {
    put.run(row.sid, row.title, row.cwd,
      row.deletedAt === undefined ? null : row.deletedAt, row.updatedAt);
  });
  db.close();
  return file;
}

// Uma conversa do Antigravity: a pasta brain com o transcript escrito em `ms` e a
// anotacao com o nome. Sem a pasta brain, o exists() diz que a conversa acabou.
function fakeAntigravity(home, uuid, ms, title) {
  var transcript = writeFile(path.join(home, '.gemini', 'antigravity', 'brain', uuid,
    '.system_generated', 'logs', 'transcript.jsonl'), '{}\n');
  touch(transcript, ms);
  writeFile(path.join(home, '.gemini', 'antigravity', 'annotations', uuid + '.pbtxt'),
    'title:"' + title + '"\n');
}

// O banco do Bionic de mentira: um projeto com nome (projects/<pasta>/project.json)
// e só as colunas que o leitor consulta, com os mesmos nomes do schema real. As
// entradas da conversa viram uma cadeia ligada pelo `previous_id` e a ultima e a
// cabeca commitada — e dela que o leitor deriva o estado. Devolve o caminho do
// banco para o caso mexer depois (o app escreve enquanto a gente so le).
function fakeBionic(home, folder, rows) {
  var dir = path.join(home, '.lmstudio', 'apps', 'bionic', 'projects', folder);
  fs.mkdirSync(path.join(dir, '.internal'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: folder }), 'utf8');
  var file = path.join(dir, '.internal', 'ng-sessions.sqlite');
  var db = new sqlite.DatabaseSync(file);
  db.exec('create table sessions (session_id text primary key, session_name text,' +
    ' suggested_session_name text, is_transient integer default 0, parent_session_id text,' +
    ' has_unread integer default 0, updated_timestamp integer,' +
    ' committed_head_entry_id text, positions_head_entry_id text, session_json text)');
  db.exec('create table chat_entries (id text primary key, previous_id text, entry_json text)');
  rows.forEach(function (row) { bionicPut(db, row); });
  db.close();
  return file;
}

function bionicChain(db, prefix, entries) {
  var prev = null;
  var last = '';
  for (var i = 0; i < entries.length; i++) {
    var id = prefix + '-e' + i;
    var entry = { type: entries[i].type, previousId: prev, createdTimestamp: entries[i].at };
    if (entries[i].role) {
      entry.message = {
        role: entries[i].role,
        parts: entries[i].parts.map(function (type) { return { type: type }; })
      };
    }
    db.prepare('insert into chat_entries (id, previous_id, entry_json) values (?, ?, ?)')
      .run(id, prev, JSON.stringify(entry));
    prev = id;
    last = id;
  }
  return last;
}

function bionicPut(db, row) {
  var head = row.entries ? bionicChain(db, row.sid, row.entries) : null;
  db.prepare('insert or replace into sessions (session_id, session_name,' +
    ' suggested_session_name, is_transient, parent_session_id, has_unread,' +
    ' updated_timestamp, committed_head_entry_id, positions_head_entry_id, session_json)' +
    ' values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.sid, null, row.suggested === undefined ? null : row.suggested,
      row.transient ? 1 : 0, row.parent === undefined ? null : row.parent,
      row.unread ? 1 : 0, row.ts, head, head,
      JSON.stringify(row.json || {}));
}

// Uma escrita do app no banco ja aberto do servidor: conexao separada, abre, mexe,
// fecha. E isto que faz o `data_version` da conexao do leitor avancar.
function bionicEdit(file, fn) {
  var db = new sqlite.DatabaseSync(file);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

// ------------------------------------------------------------- corpos de aviso

// Do mesmo formato que hooks/escritorio-hook.js manda ao escritorio.
function body(over) {
  var base = { agent: 'qoder', id: 'qoder:caso-a', state: 'working', event: 'PreToolUse',
    cwd: 'C:\\trabalho\\pasta-a', error: false };
  var out = {};
  Object.keys(base).forEach(function (key) { out[key] = base[key]; });
  Object.keys(over || {}).forEach(function (key) { out[key] = over[key]; });
  return JSON.stringify(out);
}

// Um corpo com exatamente `total` bytes: o cwd so recebe letras, entao cada letra
// vale um byte e o tamanho fica sob controle.
function sizedBody(id, total) {
  var short = body({ id: id, cwd: 'C:\\p\\' });
  var add = total - Buffer.byteLength(short, 'utf8');
  assert.ok(add > 0, 'o corpo base ja passou de ' + total + ' bytes');
  var text = body({ id: id, cwd: 'C:\\p\\' + new Array(add + 1).join('x') });
  assert.strictEqual(Buffer.byteLength(text, 'utf8'), total, 'corpo de teste ' + text.length);
  return text;
}

function jsonHeaders(extra) {
  var headers = { 'content-type': 'application/json' };
  Object.keys(extra || {}).forEach(function (key) { headers[key] = extra[key]; });
  return headers;
}

function postState(kid, text, headers) {
  return request({ port: kid.port, method: 'POST', path: '/state',
    headers: headers || jsonHeaders() }, text);
}

// Nada que o servidor escreve na saida padrao pode ser um aviso de quebra.
function cleanLog(kid, label) {
  ['falhou', 'nao gravei', 'excecao escapar', 'qoder:'].forEach(function (marker) {
    assert.strictEqual(kid.out.indexOf(marker), -1,
      label + ': o log diz "' + marker + '": ' + kid.out);
  });
  assert.strictEqual(kid.err, '', label + ': saida de erro: ' + kid.err);
}

// -------------------------------------------------------------------- os casos

async function main() {
  var stateDir = tmpDir('state');
  var testState = path.join(stateDir, 'nada.json');
  var realState = path.join(stateDir, 'room.json');

  var home = tmpDir('home');
  fakeQoderDb(home, [
    { sid: 'viva', title: 'Conversa viva', cwd: 'C:\\trabalho\\viva', updatedAt: NOW },
    { sid: 'velha', title: 'Conversa velha', cwd: 'C:\\trabalho\\velha', updatedAt: OLD },
    { sid: 'apagada', title: 'Conversa apagada', cwd: 'C:\\trabalho\\apagada',
      updatedAt: NOW, deletedAt: NOW }
  ]);
  fakeAntigravity(home, AG_LIVE, NOW, 'Chat AG vivo');
  fakeAntigravity(home, AG_OLD, OLD, 'Chat AG velho');

  // O Bionic de mentira: uma conversa com a ferramenta rodando (a cabeca e uma
  // mensagem do assistente terminando em toolCallRequest), uma quieta ja vista
  // (cabeca = turnSummary) e a filha de compactacao da primeira, que e ajuda na
  // mesa do pai e nunca mesa propria.
  var biFile = fakeBionic(home, 'ArtCraft', [
    {
      sid: BI_LIVE, suggested: 'Reserva em pixel art', ts: NOW - MIN,
      entries: [
        { type: 'message', role: 'user', parts: ['text'], at: NOW - 40000 },
        { type: 'message', role: 'assistant', parts: ['toolCallRequest'], at: NOW - 2000 }
      ]
    },
    {
      sid: BI_KEEP, suggested: 'Cartaz da reserva', ts: NOW - 90000,
      entries: [{ type: 'turnSummary', at: NOW - 95000 }]
    },
    {
      sid: BI_KID, transient: true, parent: BI_LIVE, ts: NOW - 30000,
      json: { subSessionType: 'contextCompaction' },
      entries: [{ type: 'turnSummary', at: NOW - 30000 }]
    }
  ]);

  // ------------------------------------------------- servidor de teste (--test)
  var t = await start('test', ['--test'], { ESCRITORIO_STATE: testState, ESCRITORIO_HOME: home });
  console.log('servidor --test na porta ' + t.port);

  // Caso 1: um corpo de mentira do Qoder entra na sala e e confirmado.
  var r1 = await postState(t, body());
  assert.strictEqual(r1.status, 200, 'caso 1: status ' + r1.status);
  assert.strictEqual(r1.text, '{"ok":true}', 'caso 1: corpo ' + r1.text);
  ok('caso 1: POST /state valido -> 200 {"ok":true}');

  // Caso 2: JSON quebrado -> 200, nada muda, o processo segue inteiro.
  var r2 = await postState(t, '{"agent": "qoder", "id": ');
  assert.strictEqual(r2.status, 200, 'caso 2: status ' + r2.status);
  assert.strictEqual(r2.text, '{"ok":false}', 'caso 2: corpo ' + r2.text);
  // JSON valido que nao e aviso de sala: vetor, numero, texto, null, objeto sem os
  // campos, estado fora da tabela, agente e id de outros mundos.
  var junkBodies = ['[1,2,3]', '42', '"oi"', 'null', 'true', '{}', '{"id":"qoder:x"}',
    body({ state: 'voando' }), body({ state: 'toString' }), body({ event: 'QualquerCoisa' }),
    body({ agent: 'desconhecido', id: 'desconhecido:x' }), body({ id: 'antigravity:x' })];
  for (var i = 0; i < junkBodies.length; i++) {
    var rj = await postState(t, junkBodies[i]);
    assert.strictEqual(rj.status, 200, 'caso 2: lixo ' + i + ' status ' + rj.status);
    assert.strictEqual(rj.text, '{"ok":false}', 'caso 2: lixo ' + i + ' corpo ' + rj.text);
  }
  assert.strictEqual(t.child.exitCode, null, 'caso 2: o servidor morreu no JSON quebrado');
  assert.strictEqual(t.err, '', 'caso 2: saida de erro: ' + t.err);
  var r2b = await postState(t, body({ id: 'qoder:caso-b', cwd: 'C:\\p\\b' }));
  assert.strictEqual(r2b.text, '{"ok":true}', 'caso 2: depois do JSON quebrado nada funciona');
  ok('caso 2: JSON quebrado e corpo fora da tabela -> 200 {"ok":false}, servidor inteiro');

  // Caso 3: corpo de 20 KB -> 413, e o servidor continua respondendo.
  var r3 = await postState(t, sizedBody('qoder:gordo', 20000));
  assert.strictEqual(r3.status, 413, 'caso 3: status ' + r3.status);
  var r3b = await postState(t, body({ id: 'qoder:caso-c', cwd: 'C:\\p\\c' }));
  assert.strictEqual(r3b.status, 200, 'caso 3: depois do 413 o status foi ' + r3b.status);
  assert.strictEqual(r3b.text, '{"ok":true}', 'caso 3: depois do 413 a sala parou');
  assert.strictEqual(t.child.exitCode, null, 'caso 3: o servidor morreu no corpo gigante');
  // O teto e BODY_MAX = 8192: o que tem exatamente 8192 entra, o que tem 8193 nao.
  assert.strictEqual((await postState(t, sizedBody('qoder:cabe', 8192))).text,
    '{"ok":true}', 'caso 3: corpo de 8192 bytes foi recusado');
  assert.strictEqual((await postState(t, sizedBody('qoder:estoura', 8193))).status, 413,
    'caso 3: corpo de 8193 bytes passou do teto');
  ok('caso 3: corpo acima de 8192 bytes -> 413 e o servidor segue respondendo');

  // Caso 4: GET /state e 405 (so o aviso entra).
  var r4 = await request({ port: t.port, method: 'GET', path: '/state' });
  assert.strictEqual(r4.status, 405, 'caso 4: GET /state -> ' + r4.status);
  var r4b = await request({ port: t.port, method: 'PUT', path: '/state',
    headers: jsonHeaders() }, body());
  assert.strictEqual(r4b.status, 405, 'caso 4: PUT /state -> ' + r4b.status);
  ok('caso 4: GET /state -> 405 (e PUT tambem)');

  // Caso 5: a pagina continua servindo e a protecao de caminho nao mudou.
  var r5 = await request({ port: t.port, method: 'GET', path: '/' });
  assert.strictEqual(r5.status, 200, 'caso 5: GET / -> ' + r5.status);
  assert.ok(r5.text.indexOf('canvas') !== -1, 'caso 5: GET / nao devolveu a pagina');
  var r5b = await request({ port: t.port, method: 'GET', path: '/js/office.js' });
  assert.strictEqual(r5b.status, 200, 'caso 5: GET /js/office.js -> ' + r5b.status);
  var sneaky = ['/../server.js', '/..%2Fserver.js', '/../%2e%2e/server.js',
    '/js/../../server.js', '/%2e%2e/server.js'];
  for (var u = 0; u < sneaky.length; u++) {
    var rs = await request({ port: t.port, method: 'GET', path: sneaky[u] });
    assert.ok(rs.status === 404 || rs.status === 403,
      'caso 5: ' + sneaky[u] + ' -> ' + rs.status);
    assert.strictEqual(rs.text.indexOf('require('), -1,
      'caso 5: ' + sneaky[u] + ' devolveu o codigo do servidor');
  }
  ok('caso 5: GET / serve a pagina e nenhuma travessia chega ao server.js');

  // Caso 6: URL com byte nulo ('%00') tem de virar 400 na hora. Sem a guarda, o
  // fs.readFile langa SINCRONO dentro do handler: o cliente nao recebe resposta
  // nenhuma (o pedido pendura) e o processo registra um uncaughtException.
  var r6 = await request({ port: t.port, method: 'GET', path: '/js/%00office.js' });
  assert.strictEqual(r6.status, 400, 'caso 6: GET /js/%00office.js -> ' + r6.status);
  var r6b = await request({ port: t.port, method: 'GET', path: '/js/office.js' });
  assert.strictEqual(r6b.status, 200, 'caso 6: o pedido seguinte -> ' + r6b.status);
  assert.strictEqual(t.child.exitCode, null, 'caso 6: o servidor morreu no caminho nulo');
  ok('caso 6: GET /js/%00office.js -> 400, o pedido seguinte e atendido, sem excecao');

  // Caso 7: casa nao e so 127.0.0.1 — todo o 127.0.0.0/8 e loopback no Windows
  // e no Linux. Um POST vindo de 127.0.0.2 e do mesmo tamanho dos de 127.0.0.1.
  var r7 = await request({ port: t.port, host: '127.0.0.1', localAddress: '127.0.0.2',
    method: 'POST', path: '/state', headers: jsonHeaders() },
    body({ id: 'qoder:caso-loop8', cwd: 'C:\\p\\loop8' }));
  assert.strictEqual(r7.status, 200, 'caso 7: POST de 127.0.0.2 -> ' + r7.status);
  assert.strictEqual(r7.text, '{"ok":true}', 'caso 7: corpo de 127.0.0.2: ' + r7.text);
  ok('caso 7: POST vindo de 127.0.0.2 (todo o 127/8 e de casa) -> 200 {"ok":true}');

  // Caso 8: corpo que se desfaz no meio (Content-Length maior que o enviado, com
  // o cliente ja em FIN) dispara 'error' no pedido. O servidor tem de responder
  // 400 e seguir vivo, nao deixar o cliente pendurado sem nada.
  var raw = await rawAbortedPost(t.port, '{"id":"qoder:incompleto"');
  // (o corpo da resposta pode nao chegar inteiro: o cliente ja mandou FIN, e o
  // que volta garantido e o comeco) — o essencial e haver RESPOSTA 400.
  assert.ok(raw.indexOf('HTTP/1.1 400') === 0, 'caso 8: o corpo abortado viu: ' + raw);
  var r8 = await postState(t, body({ id: 'qoder:caso-pos-abort', cwd: 'C:\\p\\pa' }));
  assert.strictEqual(r8.text, '{"ok":true}', 'caso 8: depois do abort a sala parou');
  ok('caso 8: POST abortado no meio -> resposta 400 e o servidor segue atendendo');

  // Caso 9: subir em porta ja tomada tem de avisar e SAIR com erro. Sem o
  // tratamento do 'error' do server, o processo ficava vivo sem atender ninguem
  // (o zumbi que o start automatico do Windows nunca veria).
  var dup = spawnOn(t.port, { ESCRITORIO_STATE: testState, ESCRITORIO_HOME: home });
  var gone = await poll(function () { return dup.exitCode !== null; }, 8000);
  assert.ok(gone, 'caso 9: o segundo servidor nao saiu (zumbi na porta ' + t.port + ')');
  assert.strictEqual(dup.exitCode, 1, 'caso 9: codigo de saida ' + dup.exitCode);
  assert.ok(dup.out.indexOf('EADDRINUSE') !== -1, 'caso 9: o log nao avisou: ' + dup.out);
  var r9 = await request({ port: t.port, method: 'GET', path: '/' });
  assert.strictEqual(r9.status, 200, 'caso 9: o primeiro servidor parou de responder');
  ok('caso 9: listen EADDRINUSE -> aviso no log e saida com codigo 1 (sem zumbi)');

  // Extras: o Content-Type e cobrado, e a guarda e o cara da conexao — um cabecalho
  // forjado nao abre o POST.
  assert.strictEqual((await postState(t, body({ id: 'qoder:tipolixo' }),
    { 'content-type': 'text/plain' })).status, 415, 'extra: Content-Type errado passou');
  assert.strictEqual((await postState(t, body({ id: 'qoder:semtipo' }), {})).status, 415,
    'extra: POST sem Content-Type passou');
  assert.strictEqual((await postState(t, body({ id: 'qoder:charset' }),
    jsonHeaders({ 'content-type': 'application/json; charset=utf-8' }))).status, 200,
    'extra: application/json com charset foi recusado');
  assert.strictEqual((await postState(t, body({ id: 'qoder:cabecalho' }),
    jsonHeaders({ 'x-forwarded-for': '8.8.8.8' }))).text, '{"ok":true}',
    'extra: um cabecalho forjado fechou o POST de casa');
  assert.ok(t.out.indexOf('Sala: ') === -1, 'extra: --test varreu o disco da maquina');
  assert.strictEqual(fs.existsSync(testState), false, 'extra: --test gravou arquivo de estado');
  ok('extras: Content-Type cobrado, guarda no socket, --test sem tick, sem arquivo e sem disco');

  // POST de fora da maquina: o iPad fala com a gente em 0.0.0.0 e nao pode meter
  // mesa na sala. Se a rede desta maquina nao deixar conectar, o caso fica pulado.
  var lan = lanAddress();
  if (!lan) {
    console.log('pulado: nenhuma placa de rede local (o caso do 403 de fora)');
  } else {
    var far = null;
    try {
      far = await request({ port: t.port, host: lan, method: 'POST', path: '/state',
        headers: jsonHeaders(), timeoutMs: 3000 }, body({ id: 'qoder:remoto' }));
    } catch (error) {
      console.log('pulado: conectar em ' + lan + ':' + t.port + ' falhou (' + error.message + ')');
    }
    if (far) {
      assert.strictEqual(far.status, 403, 'extra: POST de ' + lan + ' -> ' + far.status);
      ok('extras: POST /state vindo de ' + lan + ' (fora de casa) -> 403');
    }
  }
  cleanLog(t, '--test');
  await stop(t);

  // --------------------------------------- o servidor que vira a sala ao disco
  // -------------------------------------------------------- e renasce com ela

  var a = await start('sala', [], { ESCRITORIO_STATE: realState, ESCRITORIO_HOME: home });
  console.log('servidor com tick na porta ' + a.port);

  // O arranque semeia o disco: o que foi mexido nos ultimos 30 minutos volta
  // parado, com o nome do leitor; o que e velho ou apagado fica de fora.
  var seeded = await poll(function () { return readState(realState); }, 15000);
  assert.ok(seeded, 'arranque: nenhum arquivo de estado em 15 s');
  var ids = seeded.map(function (deskRow) { return deskRow.id; }).sort();
  assert.deepStrictEqual(ids, ['antigravity:' + AG_LIVE, 'qoder:viva',
    'bionic:' + BI_LIVE, 'bionic:' + BI_KEEP].sort(),
    'arranque: as mesas erradas voltaram: ' + JSON.stringify(seeded));
  var viva = desk(seeded, 'qoder:viva');
  var agviva = desk(seeded, 'antigravity:' + AG_LIVE);
  assert.strictEqual(viva.label, 'Conversa viva', 'arranque: o nome do Qoder nao veio');
  assert.strictEqual(viva.folder, 'viva', 'arranque: a pasta do Qoder nao veio');
  assert.strictEqual(agviva.label, 'Chat AG vivo', 'arranque: o nome do Antigravity nao veio');
  // A mesa do Bionic vem do banco do app no arranque: nome do projeto e titulo da
  // conversa. Pilha e tempo nao se aferem aqui: o primeiro tick pode drenar a
  // virada antes da primeira escrita no arquivo.
  var biviva = desk(seeded, 'bionic:' + BI_LIVE);
  assert.strictEqual(biviva.label, 'Reserva em pixel art', 'arranque: o nome do Bionic nao veio');
  assert.strictEqual(biviva.folder, 'ArtCraft', 'arranque: o projeto do Bionic nao veio');
  assert.strictEqual(viva.tokens, 0, 'arranque: mesa semeada ja com pilha');
  assert.ok(viva.updatedAt > NOW - 5 * MIN && viva.updatedAt <= NOW,
    'arranque: o updatedAt nao veio do disco (' + viva.updatedAt + ')');
  assert.ok(agviva.updatedAt > NOW - 5 * MIN, 'arranque: updatedAt do Antigravity');
  var boot = a.out.match(/Sala: ([^\n]+)/);
  assert.ok(boot, 'arranque: o servidor nao contou as mesas no log');
  console.log('    arranque (banco + pastas de mentira): ' + boot[1]);
  ok('arranque: recent(30 min) semeia nome e tempo do leitor, deixa velho/apagado fora');

  // ---------------------------------------------------------------- o Bionic
  // O Bionic nao tem hook nenhum: a mesa so existe porque o servidor consulta o
  // banco do app e empilha na sala o que mudou. A conversa com a ferramenta
  // rodando soma 1 na pilha e ganha o tempo da virada — o arranque so conhecia o
  // updated_timestamp dela, que e mais velho — e a filha de compactacao nunca
  // vira mesa.

  var biDesk = await poll(function () {
    var d = desk(readState(realState), 'bionic:' + BI_LIVE);
    return d && d.tokens >= 1 ? d : null;
  }, 15000);
  assert.ok(biDesk, 'bionic: a virada no banco nunca chegou na sala');
  assert.strictEqual(biDesk.tokens, 1, 'bionic: a ferramenta rodando virou ' + biDesk.tokens);
  assert.strictEqual(biDesk.updatedAt, NOW - 2000,
    'bionic: o tempo da mesa nao e o da virada (' + biDesk.updatedAt + ')');
  assert.strictEqual(biDesk.agent, 'bionic', 'bionic: o agente gravado');
  assert.strictEqual(biDesk.label, 'Reserva em pixel art',
    'bionic: a placa nao usou o titulo do banco (' + biDesk.label + ')');
  assert.strictEqual(biDesk.folder, 'ArtCraft', 'bionic: a pasta do projeto nao veio');
  assert.ok(!desk(readState(realState), 'bionic:' + BI_KID),
    'bionic: a conversa transitoria virou mesa');
  assert.ok(desk(readState(realState), 'bionic:' + BI_KEEP),
    'bionic: a conversa quieta saiu da sala');
  ok('bionic: o tick drena o banco e empilha a virada (pilha 1, tempo da cabeca)');

  // Conversa que nasceu depois do arranque entra sem reiniciar nada.
  bionicEdit(biFile, function (db) {
    bionicPut(db, {
      sid: BI_NEW, suggested: 'Logo da casa', ts: Date.now(),
      entries: [{ type: 'message', role: 'user', parts: ['text'], at: Date.now() }]
    });
  });
  var biNew = await poll(function () { return desk(readState(realState), 'bionic:' + BI_NEW); },
    15000);
  assert.ok(biNew, 'bionic: conversa escrita depois do arranque nao entrou na sala');
  assert.strictEqual(biNew.label, 'Logo da casa', 'bionic: o nome da conversa nova');
  ok('bionic: conversa criada depois do arranque entra na sala no tick seguinte');

  // Apagadas do banco as duas linhas (fica a quieta, senao a passada boa sem
  // conversa nenhuma e suspeita e nao tira mesa): as mesas saem.
  bionicEdit(biFile, function (db) {
    var del = db.prepare('delete from sessions where session_id = ?');
    del.run(BI_LIVE);
    del.run(BI_KID);
    del.run(BI_NEW);
  });
  var biGone = await poll(function () {
    var list = readState(realState);
    if (!list) return null;
    if (desk(list, 'bionic:' + BI_LIVE) || desk(list, 'bionic:' + BI_NEW)) return null;
    return list;
  }, 15000);
  assert.ok(biGone, 'bionic: a linha apagada do banco continuou na sala');
  assert.ok(desk(biGone, 'bionic:' + BI_KEEP), 'bionic: a conversa quieta saiu junto');
  ok('bionic: linha apagada no banco -> a mesa sai da sala e a que fica fica');

  // Cinco avisos de trabalho para a mesma mesa: a pilha cresce ate 5, e a placa
  // fica com a pasta da conversa (o banco de mentira nao conhece esta mesa). A mesa
  // e do Claude Code — o unico agente sem leitor de banco, entao ela so existe no
  // arquivo de estado e nao ha graca de consulta nenhuma para tira-la da sala (uma
  // mesa do Qoder que o banco nao conhece sai depois de uma passada boa).
  for (var n = 0; n < 5; n++) {
    var rn = await postState(a, body({ agent: 'claude', id: 'claude:pilha', cwd: 'C:\\trabalho\\pilha' }));
    assert.strictEqual(rn.text, '{"ok":true}', 'pilha: aviso ' + n + ' -> ' + rn.text);
    await delay(40);
  }
  await postState(a, body({ agent: 'claude', id: 'claude:pilha', state: 'idle', event: 'Stop',
    cwd: 'C:\\trabalho\\pilha' }));
  var grown = await poll(function () { return desk(readState(realState), 'claude:pilha'); }, 15000);
  assert.ok(grown, 'pilha: a mesa nova nunca chegou ao arquivo de estado');
  assert.strictEqual(grown.tokens, 5, 'pilha: cinco avisos working viraram ' + grown.tokens);
  assert.strictEqual(grown.label, 'pilha', 'pilha: a placa nao ficou com a pasta');
  assert.strictEqual(grown.agent, 'claude', 'pilha: o agente do aviso');
  ok('pilha: 5 avisos de trabalho -> tokens 5 gravados, e o Stop nao soma');

  var broken = await postState(a, '{"agent": "qoder", "id": ');
  assert.strictEqual(broken.text, '{"ok":false}', 'pilha: JSON quebrado respondeu ' + broken.text);
  await delay(2600);
  var afterBroken = desk(readState(realState), 'claude:pilha');
  assert.ok(afterBroken && afterBroken.tokens === 5,
    'pilha: o JSON quebrado mudou a sala gravada: ' + JSON.stringify(afterBroken));
  ok('pilha: JSON quebrado nao mexe no estado gravado');


  // A conversa que o leitor nao tem mais sai da sala no tick: a pasta do
  // Antigravity sumiu do disco.
  fs.rmSync(path.join(home, '.gemini', 'antigravity', 'brain', AG_LIVE),
    { recursive: true, force: true });
  var dropped = await poll(function () {
    var list = readState(realState);
    if (!list) return null;
    return desk(list, 'antigravity:' + AG_LIVE) ? null : list;
  }, 15000);
  assert.ok(dropped, 'sumida: a mesa sem pasta continuou na sala');
  ok('sumida: pasta apagada no disco -> a mesa sai da sala no tick (ate 2 s)');

  // Uma mesa de conversa apagada metida a mao no arquivo de estado: nao volta.
  dropped.push({ id: 'antigravity:' + AG_GONE, agent: 'antigravity', label: 'Fantasma',
    folder: '', tokens: 9, updatedAt: NOW });
  fs.writeFileSync(realState, JSON.stringify(dropped), 'utf8');
  await stop(a);

  var b = await start('renascido', [], { ESCRITORIO_STATE: realState, ESCRITORIO_HOME: home });
  var back = await poll(function () {
    var list = readState(realState);
    if (!list) return null;
    return desk(list, 'claude:pilha') && !desk(list, 'antigravity:' + AG_GONE) ? list : null;
  }, 20000);
  assert.ok(back, 'reinicio: a pilha nao voltou do arquivo de estado em 20 s');
  var pile = desk(back, 'claude:pilha');
  assert.strictEqual(pile.tokens, 5, 'reinicio: a pilha voltou com ' + pile.tokens);
  assert.strictEqual(pile.label, 'pilha', 'reinicio: o nome voltou (' + pile.label + ')');
  assert.strictEqual(pile.updatedAt, grown.updatedAt,
    'reinicio: o tempo da mesa mudou (' + pile.updatedAt + ')');
  assert.strictEqual(pile.state, undefined, 'reinicio: o estado nao devia ser guardado');
  assert.ok(desk(back, 'qoder:viva'), 'reinicio: a mesa do banco nao voltou');
  assert.ok(!desk(back, 'qoder:velha') && !desk(back, 'antigravity:' + AG_OLD),
    'reinicio: conversa velha voltou para a sala');
  var revived = b.out.match(/Sala: ([^\n]+)/);
  assert.ok(revived, 'reinicio: o servidor nao contou as mesas');
  console.log('    arranque de novo: ' + revived[1]);
  ok('reinicio: a mesa volta parada com a pilha de 5 e o nome, sem apagada nem velha');

  cleanLog(a, 'primeiro servidor');
  cleanLog(b, 'servidor renascido');

  // ------------------------------------- o teto do arquivo de estado (so disco)
  // 25 mesas recentes + 1 velha de 40 min escritas a mao no arquivo, num home com
  // banco do Qoder VAZIO (nenhum leitor conhece essas mesas: fail-open, elas
  // seguem vivas para sempre na sala). A gravacao tem de limitar-se as 18 mais
  // novas e aos ultimos RECENT_MS — a mesma janela do seed do arranque — senao o
  // arquivo cresce para sempre e o fantasma sobrevive a todo reinicio.

  var capHome = tmpDir('cap-home');
  fakeQoderDb(capHome, []);            // banco vivo, zero conversas: nada e semeado
  fs.mkdirSync(path.join(capHome, '.gemini', 'antigravity', 'brain'), { recursive: true });
  fs.mkdirSync(path.join(capHome, '.gemini', 'antigravity', 'annotations'), { recursive: true });
  var capDir = tmpDir('cap-state');
  var capState = path.join(capDir, 'cap.json');

  var crowd = [];
  for (var g = 0; g < 25; g++) {
    crowd.push({ id: 'qoder:x' + (g < 10 ? '0' : '') + g, agent: 'qoder',
      label: 'mesa ' + g, folder: 'p' + g, tokens: g, updatedAt: NOW - g * MIN });
  }
  crowd.push({ id: 'qoder:velhissima', agent: 'qoder', label: 'fora da janela',
    folder: 'pv', tokens: 3, updatedAt: NOW - 40 * MIN });
  fs.writeFileSync(capState, JSON.stringify(crowd), 'utf8');

  var c = await start('cap', [], { ESCRITORIO_STATE: capState, ESCRITORIO_HOME: capHome });
  var capped = await poll(function () {
    var list = readState(capState);
    if (!list) return null;
    if (list.length > 18) return null;          // ainda nao reescrito com o teto
    if (desk(list, 'qoder:velhissima')) return null;
    return list;
  }, 15000);
  assert.ok(capped, 'cap: o arquivo nunca foi reescrito com o teto de 18 em 15 s');
  assert.strictEqual(capped.length, 18, 'cap: o arquivo gravou ' + capped.length + ' mesas');
  var kept = capped.map(function (row) { return row.id; }).sort();
  var wanted = crowd.slice(0, 18).map(function (row) { return row.id; }).sort();
  assert.deepStrictEqual(kept, wanted, 'cap: nao sao as 18 mais novas: ' + JSON.stringify(kept));
  assert.ok(!desk(capped, 'qoder:velhissima'), 'cap: a mesa de 40 min foi gravada');
  ok('cap: sala de 26 mesas grava so as 18 mais novas e a mesa velha fica de fora');

  // As 18 gravadas seguem paradas com a pilha de antes; as 8 descartadas nao
  // voltam depois de reiniciar (o arquivo curto e a unica memoria delas).
  await stop(c);
  var d = await start('cap-renascido', [], { ESCRITORIO_STATE: capState, ESCRITORIO_HOME: capHome });
  await delay(2600);                             // deixa passar um tick inteiro
  var again = readState(capState);
  assert.ok(again && again.length === 18, 'cap: apos o reinicio o arquivo tem ' +
    (again ? again.length : 'nada'));
  var ghosts = crowd.slice(18).map(function (row) { return row.id; });
  ghosts.push('qoder:velhissima');
  for (var q = 0; q < ghosts.length; q++) {
    assert.ok(!desk(again, ghosts[q]), 'cap: a descartada ' + ghosts[q] + ' voltou no reinicio');
  }
  var keptDesk = desk(again, 'qoder:x05');
  assert.ok(keptDesk && keptDesk.tokens === 5, 'cap: a mesa guardada perdeu a pilha');
  cleanLog(c, 'servidor do cap');
  cleanLog(d, 'servidor cap renascido');
  await stop(d);
  ok('cap: depois de reiniciar as descartadas nao voltam e as guardadas seguem com a pilha');

  // ------------------------- a falha de gravar o estado: um aviso por minuto
  // O tick chama saveState a cada 2 s. Com um disco teimoso a mesma linha sairia
  // ~43 mil vezes por dia, entao server.js:79-80 e :198-202 guardam a MESMA linha
  // 1 vez por minuto. Aqui a escrita falha sempre, no primeiro passo: o caminho do
  // estado passa por um ARQUIVO ('bloqueado'), entao o mkdirSync do dirname lanca
  // EEXIST (medido: ENOTDIR quando o arquivo e no meio do caminho) e nenhum byte e
  // gravado — o caminho todo esta em os.tmpdir(), como em todos os casos deste check.
  //
  // Cada ronda muda a sala (mesa nova, pilha nova), entao todo tick tem um dump
  // diferente para tentar gravar — e cai no mesmo erro. Em ~13 s sao varios ticks
  // (todos falhando) e o log tem de ter UMA linha so, porque o minuto ainda nao
  // passou. O numero de TENTATIVAS nao aparece no log de proposito: o que prova que
  // os ticks foram mais de um e a mutacao deste caso (tirar o teto do server.js faz a
  // contagem subir para 6 em ~13 s), nao uma assercao aqui.

  var SAVE_WARN = 'nao gravei o estado da sala em ';
  var badHome = tmpDir('bad-home');
  fakeQoderDb(badHome, []);            // banco vivo, zero conversas: nada e semeado
  fs.mkdirSync(path.join(badHome, '.gemini', 'antigravity', 'brain'), { recursive: true });
  fs.mkdirSync(path.join(badHome, '.gemini', 'antigravity', 'annotations'), { recursive: true });
  var badDir = tmpDir('bad-state');
  var blocker = path.join(badDir, 'bloqueado');
  fs.writeFileSync(blocker, 'sou arquivo, nao pasta\n', 'utf8');
  var badState = path.join(blocker, 'room.json');

  var z = await start('estado-ingravavel', [],
    { ESCRITORIO_STATE: badState, ESCRITORIO_HOME: badHome });
  console.log('servidor com o estado ingravavel na porta ' + z.port);

  var began = Date.now();
  for (var w = 0; w < 6; w++) {
    var rw = await postState(z, body({ id: 'qoder:ingravavel-' + w, cwd: 'C:\\p\\ing' + w }));
    assert.strictEqual(rw.text, '{"ok":true}', 'estado ingravavel: aviso ' + w + ' -> ' + rw.text);
    await delay(2200);
    // Ate a terceira ronda (>= 6 s, três ticks) a primeira linha ja tem de estar la.
    if (w === 2) assert.ok(countText(z.out, SAVE_WARN) >= 1,
      'estado ingravavel: nenhum aviso de falha depois de ' + Math.round((Date.now() - began) / 1000) +
      ' s: ' + z.out);
  }
  var secs = Math.round((Date.now() - began) / 1000);
  var lines = countText(z.out, SAVE_WARN);
  assert.strictEqual(lines, 1, 'estado ingravavel: a linha de falha saiu ' + lines +
    ' vezes em ~' + secs + ' s de ticks de 2 s (o teto de 1 por minuto nao segurou): ' + z.out);
  assert.ok(z.out.indexOf(path.resolve(badState)) !== -1,
    'estado ingravavel: a linha unica nao diz em que arquivo falhou: ' + z.out);
  assert.strictEqual(fs.existsSync(badState), false, 'estado ingravavel: o arquivo impossivel apareceu');
  assert.strictEqual(z.child.exitCode, null, 'estado ingravavel: o servidor morreu na falha de gravacao');
  assert.strictEqual(z.err, '', 'estado ingravavel: saida de erro: ' + z.err);
  var rz = await postState(z, body({ id: 'qoder:depois-da-falha', cwd: 'C:\\p\\fim' }));
  assert.strictEqual(rz.text, '{"ok":true}', 'estado ingravavel: a sala parou de responder');
  ok('estado ingravavel: ~6 ticks de falha em ' + secs + ' s -> UMA linha no log, sala atendendo');

  await stop(z);

  // ----- mesas velhas no arquivo de estado nao voltam ao ligar o PC (> 30 min)
  var staleHome = tmpDir('stale-home');
  fakeQoderDb(staleHome, []);
  fs.mkdirSync(path.join(staleHome, '.gemini', 'antigravity', 'brain'), { recursive: true });
  fs.mkdirSync(path.join(staleHome, '.gemini', 'antigravity', 'annotations'), { recursive: true });
  var staleDir = tmpDir('stale-state');
  var staleState = path.join(staleDir, 'stale.json');
  fs.writeFileSync(staleState, JSON.stringify([
    { id: 'qoder:madrugada-1', agent: 'qoder', label: 'Madrugada 1', folder: 'a',
      tokens: 12, updatedAt: NOW - 9 * 60 * MIN },
    { id: 'antigravity:' + AG_OLD, agent: 'antigravity', label: 'Madrugada 2', folder: 'b',
      tokens: 4, updatedAt: NOW - 9 * 60 * MIN }
  ]), 'utf8');

  var sOld = await start('velhas-no-boot', [],
    { ESCRITORIO_STATE: staleState, ESCRITORIO_HOME: staleHome });
  var cleared = await poll(function () {
    var list = readState(staleState);
    return Array.isArray(list) && list.length === 0 ? list : null;
  }, 15000);
  assert.ok(cleared, 'boot-velho: o arquivo nao foi limpo para []');
  assert.ok(sOld.out.indexOf('Sala: 0 mesas (estado 0, disco 0)') !== -1,
    'boot-velho: mesas antigas voltaram no arranque: ' + sOld.out);
  cleanLog(sOld, 'servidor boot-velho');
  await stop(sOld);
  ok('boot-velho: mesas de 9h atras em room.json nao voltam ao reiniciar');

  console.log('\ncasos: ' + cases);
  console.log('\nok: o servidor roda os avisos, guarda a sala e nao depende do Clawd.');
}

function lanAddress() {
  var interfaces = os.networkInterfaces();
  var names = Object.keys(interfaces);
  for (var i = 0; i < names.length; i++) {
    var list = interfaces[names[i]] || [];
    for (var j = 0; j < list.length; j++) {
      if (list[j].family === 'IPv4' && !list[j].internal) return list[j].address;
    }
  }
  return null;
}

function cleanup() {
  var pending = kids.map(function (kid) { return stop(kid); });
  return Promise.all(pending).then(function () {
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
