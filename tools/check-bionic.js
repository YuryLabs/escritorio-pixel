'use strict';

// Confere o leitor do Bionic (lib/bionic.js) contra arvores de mentira criadas com
// o proprio node:sqlite em os.tmpdir(): a deriva do estado a partir da cabeca da
// conversa, o corte da aresta (o mesmo estado duas vezes nao empilha aviso), o
// caminho para tras sobre as entradas que nao significam nada, o titulo, a pilha
// de tokens, o "visto", os filhos transitorios como ajuda na mesa do pai (sup e
// sub, inclusive o neto), a saida da sala com a graca de uma passada, os guardas
// de resultado vazio e de projeto quieto, o fail-open (raiz ausente, banco
// quebrado, json sem sentido) e o intervalo da consulta. O banco de verdade do
// LM Studio nunca e aberto aqui: o passo ao vivo e a fase 2, fora deste arquivo.
//
// As arvores de mentira imitam o caminho medido em 2026-12-27:
//   <root>/.internal/ng-sessions.sqlite                 o projeto padrao
//   <root>/projects/<nome>/project.json                 {"name": "..."}
//   <root>/projects/<nome>/.internal/ng-sessions.sqlite um projeto criado no app
//
// Uso: node tools/check-bionic.js

var fs = require('fs');
var os = require('os');
var path = require('path');
var assert = require('assert');

var sqlite = require('node:sqlite');
var DatabaseSync = sqlite.DatabaseSync;

var bionic = require('../lib/bionic');
var Bionic = bionic.Bionic;

// A sala entra no caso 20: o aviso do leitor precisa ser julgado pela mesa real,
// nao pela fila — a fila aceita um PostInvocation mais velho que o Pre e a sala nao.
var Room = require('../lib/room').Room;
var art = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'office-art.json'), 'utf8'));

// Entrega as viradas empilhadas na sala, no mesmo formato do tick do servidor.
function feed(room, list) {
  for (var i = 0; i < list.length; i++) room.event(list[i].body, list[i].at);
}

function naSala(room, id) {
  var list = room.sessions();
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i];
  }
  return null;
}

var dirs = [];
var readers = [];
var cases = 0;

// O relogio da conversa tem que ser o relogio da maquina porque o `recent` compara
// a data de modificacao do arquivo .sqlite com o corte: com relogio de mentira o
// projeto inteiro seria pulado antes de a consulta acontecer.
var now = Date.now();

// Leitor rastreado: a limpeza fecha as conexoes antes de apagar as pastas, senao o
// Windows segura o arquivo .sqlite e o rmSync da EPERM.
function mkReader(options) {
  var extra = options || {};
  var logs = [];
  var reader = new Bionic({
    root: extra.root,
    home: extra.home,
    refreshMs: extra.refreshMs,
    sleepAfterMs: extra.sleepAfterMs,
    log: function (msg) { logs.push(msg); }
  });
  reader.logs = logs;
  readers.push(reader);
  return reader;
}

function ok(name) {
  cases++;
  console.log('ok  ' + name);
}

function mkDir() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-bionic-'));
  dirs.push(dir);
  return dir;
}

function mkdirs(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function dbFileOf(dir) {
  return path.join(dir, '.internal', 'ng-sessions.sqlite');
}

function nul(value) {
  return value === undefined ? null : value;
}

// O banco de um projeto do Bionic: só as colunas que o leitor consulta, com os
// mesmos nomes e tipos do schema real (medido no banco vivo).
function makeDb(dir) {
  mkdirs(path.join(dir, '.internal'));
  var file = dbFileOf(dir);
  var db = new DatabaseSync(file);
  db.exec('create table sessions (session_id text primary key, session_name text,' +
    ' suggested_session_name text, is_transient integer default 0, parent_session_id text,' +
    ' has_unread integer default 0, updated_timestamp integer,' +
    ' committed_head_entry_id text, positions_head_entry_id text, session_json text)');
  db.exec('create table chat_entries (id text primary key, previous_id text, entry_json text)');
  db.close();
  return file;
}

// Um projeto de mentira. `default: true` e o projeto padrao (a propria pasta do
// app, sem project.json); os outros ganham projects/<slug>/project.json.
function mkProject(root, name, options) {
  var opts = options || {};
  var dir = opts.default ? root : path.join(root, 'projects', name);
  mkdirs(dir);
  var label = nul(opts.label);
  if (!opts.default) {
    fs.writeFileSync(path.join(dir, 'project.json'),
      JSON.stringify(label === null ? {} : { name: label }));
  }
  return { dir: dir, file: makeDb(dir), name: label === null ? path.basename(dir) : label };
}

// Uma passada de escrita por conexao separada — e assim que o app mexe no banco
// enquanto a gente so le, e assim que o `data_version` da conexao do leitor avanca.
function sdb(file, fn) {
  var db = new DatabaseSync(file);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

function putSession(file, row) {
  sdb(file, function (db) {
    db.prepare('insert into sessions (session_id, session_name, suggested_session_name,' +
      ' is_transient, parent_session_id, has_unread, updated_timestamp,' +
      ' committed_head_entry_id, positions_head_entry_id, session_json)' +
      ' values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)' +
      ' on conflict(session_id) do update set session_name = excluded.session_name,' +
      ' suggested_session_name = excluded.suggested_session_name,' +
      ' is_transient = excluded.is_transient, parent_session_id = excluded.parent_session_id,' +
      ' has_unread = excluded.has_unread, updated_timestamp = excluded.updated_timestamp,' +
      ' committed_head_entry_id = excluded.committed_head_entry_id,' +
      ' positions_head_entry_id = excluded.positions_head_entry_id,' +
      ' session_json = excluded.session_json')
      .run(row.sid, nul(row.name), nul(row.suggested), row.transient ? 1 : 0,
        nul(row.parent), row.unread ? 1 : 0, row.ts, nul(row.head), nul(row.posHead),
        typeof row.json === 'string' ? row.json : JSON.stringify(row.json || {}));
  });
}

// `parts` sao os tipos das partes da mensagem, na ordem: a ULTIMA e a que o leitor
// olha (toolCallRequest pendurado = a ferramenta esta rodando).
function putEntry(file, row) {
  var entry = { type: row.type, previousId: nul(row.prev), createdTimestamp: nul(row.at) };
  if (row.role) entry.message = { role: row.role, parts: (row.parts || []).map(one) };
  if (row.critical) entry.critical = true;
  sdb(file, function (db) {
    db.prepare('insert into chat_entries (id, previous_id, entry_json) values (?, ?, ?)' +
      ' on conflict(id) do update set previous_id = excluded.previous_id,' +
      ' entry_json = excluded.entry_json')
      .run(row.id, nul(row.prev), JSON.stringify(entry));
  });
}

function one(type) {
  return { type: type };
}

function delSession(file, sid) {
  sdb(file, function (db) {
    db.prepare('delete from sessions where session_id = ?').run(sid);
  });
}

// A cadeia de entradas da conversa: o ultimo id e a cabeca commitada. Devolve o id
// da cabeca para o chamador por em `head`.
function chain(file, prefix, entries) {
  var prev = null;
  var last = '';
  for (var i = 0; i < entries.length; i++) {
    var id = prefix + '-e' + i;
    putEntry(file, {
      id: id, prev: prev, type: entries[i].type, role: entries[i].role,
      parts: entries[i].parts, at: entries[i].at, critical: entries[i].critical
    });
    prev = id;
    last = id;
  }
  return last;
}

// As viradas empilhadas desde a ultima chamada, indexadas pelo id da mesa.
function drain(reader) {
  return reader.changes();
}

function findBodies(list, id) {
  var out = [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].body.id === id) out.push(list[i].body);
  }
  return out;
}

function firstBody(list, id) {
  var hits = findBodies(list, id);
  return hits.length ? hits[0] : null;
}

// O envelope {at, body}: o tempo do fato fica FORA do corpo, que e exatamente o
// formato do POST /state.
function firstChange(list, id) {
  for (var i = 0; i < list.length; i++) {
    if (list[i].body.id === id) return list[i];
  }
  return null;
}

// ------------------------------------------------------------------------
// 1. A interface que a sala e o servidor esperam, e o parse do id.
// ------------------------------------------------------------------------
(function () {
  assert.strictEqual(bionic.REFRESH_MS, 2000, 'o leitor consulta no relogio do tick');
  assert.strictEqual(bionic.parse('bionic:abc'), 'abc');
  assert.strictEqual(bionic.parse('bionic:'), '', 'prefixo sem id nao e conversa');
  assert.strictEqual(bionic.parse('qoder:abc'), '', 'id de outro agente nao e nosso');
  assert.strictEqual(bionic.parse(null), '');

  var shape = mkReader({ root: path.join(mkDir(), 'ausente') });
  var required = ['refresh', 'changes', 'title', 'exists', 'recent', 'isSubagent',
    'viewedAt', 'closeAll'];
  for (var i = 0; i < required.length; i++) {
    assert.strictEqual(typeof shape[required[i]], 'function', 'falta ' + required[i]);
  }
  var forbidden = ['start', 'stop', 'scan', 'forget', 'save', 'note'];
  for (var j = 0; j < forbidden.length; j++) {
    assert.strictEqual(shape[forbidden[j]], undefined, 'metodo de mais: ' + forbidden[j]);
  }
  ok('caso 1: a interface exposta e a que a sala chama, e o id e do prefixo bionic:');
})();

// ------------------------------------------------------------------------
// 2. A derivacao do estado: cada cabeca possivel -> o aviso certo para a mesa.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var headAt = now - 5000;

  var turns = {};
  function talk(sid, entries, options) {
    var opts = options || {};
    turns[sid] = chain(proj.file, sid, entries);
    putSession(proj.file, {
      sid: sid, ts: opts.ts === undefined ? now - 1000 : opts.ts,
      unread: opts.unread, head: turns[sid], json: opts.json
    });
  }

  talk('fim', [{ type: 'turnSummary', at: headAt }], { unread: true });
  talk('lido', [{ type: 'turnSummary', at: headAt }]);
  talk('cochilo', [{ type: 'turnSummary', at: now - 700000 }], { ts: now - 700000 });
  talk('pergunta', [{ type: 'elicitationRequest', at: headAt }]);
  talk('ferramenta', [{ type: 'message', role: 'assistant', parts: ['reasoning', 'text',
    'toolCallRequest'], at: headAt }]);
  talk('prompt', [{ type: 'message', role: 'user', parts: ['text'], at: headAt }]);
  talk('escrevendo', [{ type: 'message', role: 'assistant', parts: ['reasoning', 'text'],
    at: headAt }]);
  talk('quebra', [{ type: 'error', critical: true, at: headAt }]);
  talk('cortado', [{ type: 'interrupted', at: headAt }]);
  // erro que nao e critico (aviso no meio do turno) nao pinta a mesa de vermelho
  talk('aviso', [{ type: 'error', at: headAt },
    { type: 'message', role: 'assistant', parts: ['text'], at: headAt }]);
  // Sem project.json (o projeto padrao e a propria pasta do app) o nome da mesa e o
  // do banco: aqui o nome da pasta de mentira, la em cima 'bionic'.
  var expect = {
    fim: ['Stop', 'attention'],
    lido: ['Stop', 'idle'],
    cochilo: ['SessionEnd', 'sleeping'],
    pergunta: ['Notification', 'notification'],
    ferramenta: ['PreToolUse', 'working'],
    prompt: ['UserPromptSubmit', 'thinking'],
    escrevendo: ['UserPromptSubmit', 'thinking'],
    quebra: ['PostToolUseFailure', 'working'],
    cortado: ['Stop', 'idle'],
    aviso: ['UserPromptSubmit', 'thinking']
  };

  var reader = mkReader({ root: root, sleepAfterMs: 60000 });
  reader.refresh(now);
  var list = drain(reader);
  var keys = Object.keys(expect);
  assert.strictEqual(list.length, keys.length, 'uma virada por conversa, nem mais');
  for (var i = 0; i < keys.length; i++) {
    var sid = keys[i];
    var body = firstBody(list, 'bionic:' + sid);
    assert.ok(body, 'caso 2: ' + sid + ' nao virou aviso');
    assert.strictEqual(body.event, expect[sid][0], 'caso 2: ' + sid + ' evento');
    assert.strictEqual(body.state, expect[sid][1], 'caso 2: ' + sid + ' estado');
    assert.strictEqual(body.agent, 'bionic', 'caso 2: ' + sid + ' agente');
    assert.strictEqual(body.cwd, path.basename(root), 'caso 2: ' + sid + ' cwd do projeto');
    // o erro nao e estado da tabela de avisos: vem como trabalho + flag
    assert.strictEqual(body.error, sid === 'quebra', 'caso 2: ' + sid + ' flag de erro');
  }

  // O tempo do fato e o da cabeca (o turno acabou aquele instante), nao o do banco.
  assert.strictEqual(firstChange(list, 'bionic:ferramenta').at, headAt, 'caso 2: at da cabeca');
  // O cochilo vem do relogio da passada contra o updated_timestamp da conversa.
  assert.strictEqual(firstBody(list, 'bionic:cochilo').state, 'sleeping');
  ok('caso 2: cada cabeca do banco vira o aviso e o estado certos na mesa');
})();

// ------------------------------------------------------------------------
// 3. A aresta: o mesmo estado duas vezes nao empilha aviso nenhum.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'a', [{ type: 'turnSummary', at: now - 4000 }]);
  putSession(proj.file, { sid: 'a', ts: now - 4000, unread: true, head: head });
  putSession(proj.file, { sid: 'b', ts: now - 4000, head: head });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  assert.strictEqual(drain(reader).length, 2, 'caso 3: as duas mesas acendem na 1a passada');

  // 'a' foi lida: turnSummary + unread 0 = a mesma conversa agora esta parada.
  putSession(proj.file, { sid: 'a', ts: now - 3000, unread: false, head: head });
  reader.refresh(now + 2000);
  var list = drain(reader);
  assert.strictEqual(list.length, 1, 'caso 3: so a virada de verdade empilha');
  assert.strictEqual(list[0].body.state, 'idle', 'caso 3: lido = parado');

  // Mexer so no updated_timestamp (a conversa continua parada) nao pode reacesa.
  putSession(proj.file, { sid: 'a', ts: now - 1000, unread: false, head: head });
  reader.refresh(now + 4000);
  assert.strictEqual(drain(reader).length, 0, 'caso 3: estado repetido nao empilha aviso');
  ok('caso 3: a virada e por aresta, nao por batida do tick');
})();

// ------------------------------------------------------------------------
// 4. O caminho para tras: ruido (forkPoint) e o teto de saltos; o coalesce da
//    cabeca quando o commit ainda nao aconteceu.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });

  // forkPoint <- turnSummary <- assistant[text]: a cabeca e ruido, o turno acabado
  // esta dois saltos para tras.
  var noisy = chain(proj.file, 'n', [
    { type: 'message', role: 'assistant', parts: ['text'], at: now - 40000 },
    { type: 'turnSummary', at: now - 39000 },
    { type: 'forkPoint', at: now - 38000 }
  ]);
  putSession(proj.file, { sid: 'n', ts: now - 38000, unread: true, head: noisy });

  // Uma cabeleira de forkPoints sem fim de turno: o leitor desiste (WALK_MAX) e a
  // mesa fica parada, que e o fail-open — nunca 'thinking' eterno.
  var deep = [{ type: 'turnSummary', at: now - 50000 }];
  for (var i = 0; i < 40; i++) deep.push({ type: 'forkPoint', at: now - 40000 + i });
  var far = chain(proj.file, 'd', deep);
  putSession(proj.file, { sid: 'd', ts: now - 1000, unread: true, head: far });

  // Cabeca que aponta para uma entrada que nao existe no banco.
  putSession(proj.file, { sid: 'x', ts: now - 1000, unread: true, head: 'nao-existe' });

  // Sem committed_head_entry_id: a posicao de trabalho manda (o banco do app usa os
  // dois campos; o padrao e o commitado).
  var pos = chain(proj.file, 'p', [{ type: 'message', role: 'user', parts: ['text'],
    at: now - 2000 }]);
  putSession(proj.file, { sid: 'p', ts: now - 2000, posHead: pos });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  var list = drain(reader);
  var n = firstChange(list, 'bionic:n');
  assert.strictEqual(n.body.state, 'attention', 'caso 4: forkPoint e pulado ate o turnSummary');
  assert.strictEqual(n.at, now - 39000, 'caso 4: o tempo e do turno acabado achado');
  assert.strictEqual(firstBody(list, 'bionic:d').state, 'idle',
    'caso 4: sem fim de turno ao alcance, a mesa fica parada');
  assert.strictEqual(firstBody(list, 'bionic:x').state, 'idle',
    'caso 4: cabeca fora do schema nao derruba a leitura');
  assert.strictEqual(firstBody(list, 'bionic:p').state, 'thinking',
    'caso 4: positions_head_entry_id segura quando nao ha commit');
  ok('caso 4: a cabeca e lida para tras com teto de saltos e coalesce de posicao');
})();

// ------------------------------------------------------------------------
// 5. O titulo da placa: sugerido > o nome da conversa > o nome do projeto, com o
//    corte de tamanho e os espacos achatados; filho transitorio nunca da nome.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, 'artcraft', { label: 'ArtCraft' });
  var head = chain(proj.file, 't', [{ type: 'turnSummary', at: now - 5000 }]);

  var longo = '  Pentest\n'.concat(Array(60).join(' de senha'));
  putSession(proj.file, { sid: 'sug', ts: now - 5000, head: head, suggested: 'Via GPU',
    name: 'nome-cru' });
  putSession(proj.file, { sid: 'nome', ts: now - 5000, head: head, name: 'nome-cru' });
  putSession(proj.file, { sid: 'vazio', ts: now - 5000, head: head });
  putSession(proj.file, { sid: 'longo', ts: now - 5000, head: head, suggested: longo });
  putSession(proj.file, { sid: 'filho', ts: now - 5000, head: head, transient: true,
    parent: 'sug', suggested: 'Compaction' });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);
  assert.strictEqual(reader.title('bionic:sug'), 'Via GPU', 'caso 5: o sugerido ganha');
  assert.strictEqual(reader.title('bionic:nome'), 'nome-cru', 'caso 5: senao o nome');
  assert.strictEqual(reader.title('bionic:vazio'), 'ArtCraft', 'caso 5: senao o projeto');
  assert.strictEqual(reader.title('bionic:filho'), '',
    'caso 5: o filho e ajuda na mesa do pai, nunca placa');
  assert.strictEqual(reader.title('qoder:qualquer'), '', 'caso 5: id de outro mundo');

  var clip = reader.title('bionic:longo');
  assert.strictEqual(clip.length, 80, 'caso 5: a placa e cortada em 80');
  assert.strictEqual(clip.slice(-1), '…', 'caso 5: o corte mostra reticencia');
  assert.ok(clip.indexOf('\n') < 0, 'caso 5: quebra de linha nao vai para a placa');
  ok('caso 5: o titulo da mesa vem do proprio Bionic, cortado e sem linha nova');
})();

// ------------------------------------------------------------------------
// 6. O session_json maluco: um banco de outro build nao pode esconder a mesa nem
//    inventar mesa para o filho.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'k', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'ruim', ts: now - 5000, head: head, json: '{isso:nao' });
  putSession(proj.file, { sid: 'sem', ts: now - 5000, head: head });
  putSession(proj.file, { sid: 'absurdo', ts: now - 5000, head: head,
    json: { contextEstimation: { total: 'muitos' }, subSessionType: 42 } });
  putSession(proj.file, { sid: 'filho', ts: now - 5000, head: head, parent: 'ruim',
    transient: true, json: { subSessionType: {} } });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  var first = drain(reader);
  // As tres principais entram na sala no estado que a cabeca manda: o json nao
  // participa do estado, entao nem um `session_json` ilegavel esconde a mesa.
  var mains = ['bionic:ruim', 'bionic:sem', 'bionic:absurdo'];
  for (var i = 0; i < mains.length; i++) {
    var mine = firstBody(first, mains[i]);
    assert.ok(mine, 'caso 6: ' + mains[i] + ' nao chegou na sala');
    assert.strictEqual(mine.state, 'idle', 'caso 6: o estado de ' + mains[i]);
    assert.strictEqual(findBodies(first, mains[i]).length, 1,
      'caso 6: ' + mains[i] + ' empilhado duas vezes');
  }
  assert.strictEqual(findBodies(first, 'bionic:filho').length, 0,
    'caso 6: o filho transitorio nunca e mesa');
  assert.deepStrictEqual(reader.logs, [], 'caso 6: json ilegavel nao grita no log');

  // O filho so e anunciado quando o pai esta em um estado que segura ajuda (caso 9),
  // entao o pai passa a trabalhar na segunda passada: o `subSessionType` sem sentido
  // cai para a ajuda comum, a 'sub'.
  var working = chain(proj.file, 'kw', [{ type: 'message', role: 'assistant',
    parts: ['toolCallRequest'], at: now + 5000 }]);
  putSession(proj.file, { sid: 'ruim', ts: now + 5000, head: working, json: '{isso:nao' });
  putSession(proj.file, { sid: 'filho', ts: now + 4000, parent: 'ruim', transient: true,
    head: head, json: { subSessionType: {} } });
  reader.refresh(now + 6000);
  var kids = drain(reader).filter(function (change) {
    return change.body.event === 'PreInvocation';
  });
  assert.strictEqual(kids.length, 1, 'caso 6: o filho abre uma conta so');
  assert.strictEqual(kids[0].body.id, 'bionic:ruim', 'caso 6: a ajuda e na mesa do pai');
  assert.strictEqual(kids[0].body.helper, 'sub',
    'caso 6: tipo de filho sem sentido cai para a ajuda comum');
  assert.strictEqual(kids[0].body.call, 'filho', 'caso 6: o call id do filho');
  ok('caso 6: session_json ilegavel ou sem sentido nao esconde mesa nem inventa filho');
})();

// ------------------------------------------------------------------------
// 7. O "visto": o has_unread voltando para 0 e o instante em que ele abriu o chat.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'v', [{ type: 'turnSummary', at: now - 9000 }]);
  putSession(proj.file, { sid: 'v', ts: now - 9000, unread: true, head: head });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);
  assert.strictEqual(reader.viewedAt('bionic:v'), 0, 'caso 7: novidade nao lida nao tem visto');

  // O turno acaba de novo e ele continua sem olhar: nada de "visto" falso.
  putSession(proj.file, { sid: 'v2', ts: now - 1000, unread: true, head: head });
  reader.refresh(now + 2000);
  drain(reader);
  assert.strictEqual(reader.viewedAt('bionic:v'), 0, 'caso 7: continua nao lida');

  // Ele abre o chat: o app limpa o has_unread.
  putSession(proj.file, { sid: 'v', ts: now + 3000, unread: false, head: head });
  reader.refresh(now + 4000);
  drain(reader);
  assert.strictEqual(reader.viewedAt('bionic:v'), now + 4000,
    'caso 7: o flip de unread para 0 e o visto da mesa');
  assert.strictEqual(reader.viewedAt('bionic:inexistente'), 0, 'caso 7: id de fora = 0');
  assert.strictEqual(reader.viewedAt('qoder:v'), 0, 'caso 7: outro agente = 0');
  ok('caso 7: o visto sai do has_unread, no relogio da passada que viu o flip');
})();

// ------------------------------------------------------------------------
// 8. Filhos transitorios: nunca mesa, e sem pai nao ha ajuda a anunciar.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'o', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'orfa', ts: now - 5000, head: head, transient: true,
    json: { subSessionType: 'contextCompaction' } });
  putSession(proj.file, { sid: 'mae', ts: now - 5000, head: head });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  var list = drain(reader);
  assert.strictEqual(firstBody(list, 'bionic:orfa'), null,
    'caso 8: o filho nunca vira mesa');
  assert.strictEqual(list.length, 1, 'caso 8: so a conversa principal acendeu');
  assert.strictEqual(reader.isSubagent('bionic:orfa'), true, 'caso 8: filho e subagente');
  assert.strictEqual(reader.isSubagent('bionic:mae'), false, 'caso 8: a mae nao e');
  assert.strictEqual(reader.isSubagent('qoder:orfa'), false, 'caso 8: outro agente nao');
  ok('caso 8: sessao transitoria e ajuda, jamais mesa — e sem pai ela fica quieta');
})();

// ------------------------------------------------------------------------
// 9. A vida do filho na mesa do pai: PreInvocation ao nascer (sup para o revisor
//    de shell, sub para a compactacao, inclusive o neto do neto) e PostInvocation
//    com o mesmo call id quando o pai escreve depois dele.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, 'artcraft', { label: 'ArtCraft' });
  var working = chain(proj.file, 'm', [{ type: 'message', role: 'assistant',
    parts: ['reasoning', 'toolCallRequest'], at: now - 2000 }]);
  putSession(proj.file, { sid: 'm', ts: now - 2000, head: working });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  var boot = drain(reader);
  assert.strictEqual(boot.length, 1, 'caso 9: o arranque so acende a mesa do pai');
  assert.strictEqual(boot[0].body.state, 'working');

  // Nascem o revisor, a compactacao e o revisor da compactacao (neto).
  putSession(proj.file, { sid: 'rev', ts: now - 1500, transient: true, parent: 'm',
    json: { subSessionType: 'shellApprovalReviewer' } });
  putSession(proj.file, { sid: 'cmp', ts: now - 1200, transient: true, parent: 'm',
    json: { subSessionType: 'contextCompaction' } });
  putSession(proj.file, { sid: 'neto', ts: now - 900, transient: true, parent: 'cmp',
    json: { subSessionType: 'shellApprovalReviewer' } });
  reader.refresh(now + 2000);
  var open = drain(reader);
  assert.strictEqual(open.length, 3, 'caso 9: tres ajudas abertas na mesa do pai');
  var kinds = {};
  for (var i = 0; i < open.length; i++) {
    var body = open[i].body;
    assert.strictEqual(body.event, 'PreInvocation', 'caso 9: abrir ajuda e PreInvocation');
    assert.strictEqual(body.id, 'bionic:m', 'caso 9: a ajuda e na mesa do pai');
    assert.strictEqual(body.agent, 'bionic');
    assert.strictEqual(body.cwd, 'ArtCraft', 'caso 9: o cwd e do pai');
    assert.strictEqual(body.state, 'working', 'caso 9: o corpo leva o estado do pai');
    assert.ok(['rev', 'cmp', 'neto'].indexOf(body.call) >= 0,
      'caso 9: o call id e o do filho, sem o prefixo da mesa');
    kinds[body.call] = body.helper;
  }
  assert.strictEqual(kinds.rev, 'sup', 'caso 9: o revisor de shell cruza os bracos');
  assert.strictEqual(kinds.cmp, 'sub', 'caso 9: a compactacao escreve no lugar do pai');
  assert.strictEqual(kinds.neto, 'sup', 'caso 9: o neto sobe a cadeia ate o pai');

  // O pai escreve 20 s depois: os tres acabaram.
  putSession(proj.file, { sid: 'm', ts: now + 22000, head: working });
  reader.refresh(now + 23000);
  var shut = drain(reader);
  assert.strictEqual(shut.length, 3, 'caso 9: os tres fechem com o pai escrevendo depois');
  for (var j = 0; j < shut.length; j++) {
    assert.strictEqual(shut[j].body.event, 'PostInvocation',
      'caso 9: fechar ajuda e PostInvocation');
    assert.strictEqual(shut[j].body.id, 'bionic:m');
  }
  // O mesmo call id fecha a mesma ajuda, e nada fecha duas vezes.
  assert.deepStrictEqual(shut.map(function (c) { return c.body.call; }).sort(),
    Object.keys(kinds).sort(), 'caso 9: o PostInvocation usa o mesmo call id do Pre');
  reader.refresh(now + 25000);
  assert.strictEqual(drain(reader).length, 0,
    'caso 9: ajuda ja fechada nao empilha PostInvocation de novo');
  ok('caso 9: revisor=sup, compactacao=sub, neto acha o pai e o call id fecha a conta');
})();

// ------------------------------------------------------------------------
// 10. A cadeia circular de pais: o leitor tem teto de saltos e nao estoura.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'c', [{ type: 'message', role: 'assistant',
    parts: ['toolCallRequest'], at: now - 2000 }]);
  putSession(proj.file, { sid: 'c', ts: now - 2000, head: head });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);

  putSession(proj.file, { sid: 'k1', ts: now - 1500, transient: true, parent: 'k2' });
  putSession(proj.file, { sid: 'k2', ts: now - 1400, transient: true, parent: 'k1' });
  reader.refresh(now + 2000);
  assert.strictEqual(drain(reader).length, 0,
    'caso 10: pai circular nao acha raiz e nao anuncia ajuda');
  ok('caso 10: a subida de pais tem teto e nao faz o servidor estourar a pilha');
})();

// ------------------------------------------------------------------------
// 11. A saida da sala: conversa apagada sai, e o fantasma do arquivo de estado tem
//     a graca de uma passada.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'g', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'fica', ts: now - 5000, head: head });
  putSession(proj.file, { sid: 'sai', ts: now - 5000, head: head });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);
  assert.strictEqual(reader.exists('bionic:fica'), true, 'caso 11: a viva existe');
  assert.strictEqual(reader.exists('bionic:sai'), true, 'caso 11: a outra tambem');

  // O fantasma (mesa restaurada do config/room.json): o primeiro pedido e true.
  assert.strictEqual(reader.exists('bionic:ghost'), true,
    'caso 11: o id nunca visto tem a graca de uma passada');

  delSession(proj.file, 'sai');
  reader.refresh(now + 2000);
  drain(reader);
  assert.strictEqual(reader.exists('bionic:sai'), false,
    'caso 11: linha apagada na passada boa sai da sala');
  assert.strictEqual(reader.title('bionic:sai'), '', 'caso 11: o morto perde o titulo');
  assert.strictEqual(reader.exists('bionic:ghost'), false,
    'caso 11: a passada boa seguinte da o veredito ao fantasma');
  assert.strictEqual(reader.exists('bionic:fica'), true, 'caso 11: a viva fica');
  assert.strictEqual(reader.exists('qoder:fica'), true,
    'caso 11: id de outro agente nunca e conta deste banco');

  // A graca so acaba com uma passada boa de verdade: projeto quieto nao da
  // veredito, senao a mesa de um chat recém-avizado sumiria no meio do boot.
  var patient = mkReader({ root: root });
  patient.refresh(now + 4000);
  drain(patient);
  assert.strictEqual(patient.exists('bionic:recem'), true,
    'caso 11: o primeiro pedido do id desconhecido e true');
  patient.refresh(now + 6000);
  drain(patient);
  assert.strictEqual(patient.exists('bionic:recem'), true,
    'caso 11: sem passada boa o fantasma ainda tem a graca');
  ok('caso 11: conversa apagada sai da sala e o fantasma vive ate a proxima passada boa');
})();

// ------------------------------------------------------------------------
// 12. O guarda do resultado vazio: projeto que tinha conversas e de repente nao
//     devolve nenhuma e suspeito e nao esvazia a sala.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, 'artcraft', { label: 'ArtCraft' });
  var head = chain(proj.file, 's', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'um', ts: now - 5000, head: head });
  putSession(proj.file, { sid: 'dois', ts: now - 5000, head: head });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);

  sdb(proj.file, function (db) { db.exec('delete from sessions'); });
  reader.refresh(now + 2000);
  var list = drain(reader);
  assert.strictEqual(list.length, 0, 'caso 12: a passada suspeita nao empilha aviso');
  assert.strictEqual(reader.exists('bionic:um'), true, 'caso 12: a mesa suspeita fica');
  assert.strictEqual(reader.exists('bionic:dois'), true, 'caso 12: a outra tambem fica');
  assert.ok(reader.logs.join('\n').indexOf('resultado vazio ignorado') >= 0,
    'caso 12: a suspeita vai para o log');

  // O banco de volta com uma conversa: a sala vive e o veredito acontece.
  putSession(proj.file, { sid: 'tres', ts: now - 1000, head: head });
  reader.refresh(now + 4000);
  assert.ok(drain(reader).length >= 1, 'caso 12: o banco que volta volta a contar');
  assert.strictEqual(reader.exists('bionic:um'), false,
    'caso 12: o que realmente sumiu sai depois');
  ok('caso 12: consulta boa sem linha nenhuma nao apaga as mesas conhecidas');
})();

// ------------------------------------------------------------------------
// 13. O projeto quieto (data_version parado) nao foi consultado e nao tem direito
//     de apagar a propria mesa.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  mkProject(root, null, { default: true });
  var quiet = mkProject(root, 'quiet', { label: 'Quiet' });
  var headQ = chain(quiet.file, 'q', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(quiet.file, { sid: 'q', ts: now - 5000, head: headQ });

  var loud = mkProject(root, 'loud', { label: 'Loud' });
  var headL = chain(loud.file, 'l', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(loud.file, { sid: 'l', ts: now - 5000, unread: true, head: headL });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  assert.strictEqual(drain(reader).length, 2, 'caso 13: os dois projetos acendem');

  // So o 'loud' mexe: o 'quiet' nao e consultado e a mesa dele tem de ficar.
  putSession(loud.file, { sid: 'l', ts: now - 1000, unread: false, head: headL });
  reader.refresh(now + 2000);
  var list = drain(reader);
  assert.strictEqual(list.length, 1, 'caso 13: so o projeto que mudou empilha');
  assert.strictEqual(list[0].body.id, 'bionic:l');
  assert.strictEqual(reader.exists('bionic:q'), true,
    'caso 13: projeto quieto nao perde a mesa');
  assert.strictEqual(reader.title('bionic:q'), 'Quiet',
    'caso 13: o titulo do projeto quieto continua valido');
  ok('caso 13: projeto nao consultado nesta passada nao varre a propria mesa');
})();

// ------------------------------------------------------------------------
// 14. Fail-open: raiz ausente, home sem nada, banco quebrado — nada lanca e o erro
//     repetido vai para o log uma vez por minuto.
// ------------------------------------------------------------------------
(function () {
  var nowhere = path.join(mkDir(), 'nao-existe', 'bionic');
  var reader = mkReader({ root: nowhere });
  reader.refresh(now);
  assert.strictEqual(drain(reader).length, 0, 'caso 14: raiz ausente nao lanca');
  assert.deepStrictEqual(reader.recent(now - 3600000), [], 'caso 14: recent vazio');
  assert.strictEqual(reader.exists('bionic:abc'), true, 'caso 14: sem banco, fail-open');
  assert.strictEqual(reader.title('bionic:abc'), '');
  assert.strictEqual(reader.viewedAt('bionic:abc'), 0);
  assert.strictEqual(reader.isSubagent('bionic:abc'), false);

  // O mesmo pelo `home`: ~/.lmstudio/apps/bionic de um home de mentira vazio.
  var home = mkDir();
  var byHome = mkReader({ home: home });
  byHome.refresh(now);
  assert.strictEqual(drain(byHome).length, 0, 'caso 14: home sem Bionic tambem e calmo');

  // Banco quebrado: bytes sem sentido no lugar do .sqlite do projeto padrao.
  var root = mkDir();
  mkProject(root, null, { default: true });
  fs.writeFileSync(dbFileOf(root), 'lixo');
  var broken = mkReader({ root: root });
  broken.refresh(now);
  broken.refresh(now + 1000);
  broken.refresh(now + 2000);
  assert.strictEqual(drain(broken).length, 0, 'caso 14: banco quebrado nao lanca');
  var logged = 0;
  for (var i = 0; i < broken.logs.length; i++) {
    if (broken.logs[i].indexOf('bionic:') === 0) logged++;
  }
  assert.strictEqual(logged, 1, 'caso 14: o mesmo erro sai uma vez por minuto');
  broken.refresh(now + 70000);
  drain(broken);
  assert.strictEqual(broken.logs.length, 2, 'caso 14: passado um minuto o erro volta');

  // Projeto sem banco de sessoes nem e listado.
  var root2 = mkDir();
  mkProject(root2, null, { default: true });
  mkdirs(path.join(root2, 'projects', 'sem-banco'));
  var clean = mkReader({ root: root2 });
  clean.refresh(now);
  assert.strictEqual(clean.logs.length, 0, 'caso 14: pasta sem banco nao gera ruido');
  ok('caso 14: raiz ausente e banco quebrado sao calmos, e o erro sai 1x por minuto');
})();

// ------------------------------------------------------------------------
// 15. O intervalo da consulta: a passada obedece ao refreshMs, e o relogio de
//     fora (NaN, nada) nao quebra.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'r', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'r', ts: now - 5000, head: head });

  var reader = mkReader({ root: root, refreshMs: 10000 });
  reader.refresh(now);
  drain(reader);

  putSession(proj.file, { sid: 'novo', ts: now - 1000, head: head, unread: true });
  reader.refresh(now + 1000);
  assert.strictEqual(drain(reader).length, 0, 'caso 15: dentro do intervalo nao consulta');
  reader.refresh(now + 11000);
  assert.strictEqual(drain(reader).length, 1, 'caso 15: passado o intervalo a mesa acende');

  // Sem relogio utilisavel o leitor cai no Date.now() e nao lanca.
  reader.refresh();
  drain(reader);
  reader.refresh('tarde');
  drain(reader);
  ok('caso 15: a consulta respeita o refreshMs e o relogio de fora passa batido');
})();

// ------------------------------------------------------------------------
// 16. O arranque: recent() traz as conversas vivas do corte para ca, da mais nova
//     para a mais velha, sem os filhos, no formato do leitor do Qoder.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var a = mkProject(root, 'aa', { label: 'Alpha' });
  var b = mkProject(root, 'bb', { label: 'Beta' });
  var head = chain(a.file, 'h', [{ type: 'turnSummary', at: now - 5000 }]);
  var headB = chain(b.file, 'h', [{ type: 'turnSummary', at: now - 5000 }]);

  putSession(a.file, { sid: 'nova', ts: now - 60000, head: head, suggested: 'A nova' });
  putSession(a.file, { sid: 'velha', ts: now - 7200000, head: head, suggested: 'A velha' });
  putSession(a.file, { sid: 'filho', ts: now - 60000, head: head, transient: true,
    parent: 'nova' });
  putSession(b.file, { sid: 'meia', ts: now - 1800000, head: headB });

  var reader = mkReader({ root: root });
  var out = reader.recent(now - 3600000);
  assert.deepStrictEqual(out.map(function (r) { return r.id; }),
    ['bionic:nova', 'bionic:meia'], 'caso 16: corte e ordem, sem os filhos');
  assert.strictEqual(out[0].label, 'A nova', 'caso 16: a placa vem do titulo real');
  assert.strictEqual(out[0].folder, 'Alpha', 'caso 16: a pasta e o nome do projeto');
  assert.strictEqual(out[0].side, false, 'caso 16: o Bionic nao tem janela lateral');
  assert.strictEqual(out[0].updatedAt, now - 60000, 'caso 16: o tempo e do banco');
  assert.strictEqual(out[1].label, 'Beta', 'caso 16: sem titulo, a placa e o projeto');

  // O arranque chama isto antes de qualquer passada: tem de ler pelo arquivo.
  assert.strictEqual(reader.recent(0).length, 3, 'caso 16: corte zero ve tudo que e vivo');
  assert.deepStrictEqual(mkReader({ root: path.join(mkDir(), 'nada') }).recent(now - 1), [],
    'caso 16: sem raiz recent devolve lista vazia');
  ok('caso 16: o arranque reabre as mesas do corte para ca, ordenadas e sem filhos');
})();

// ------------------------------------------------------------------------
// 17. Leitura nunca escreve: os bancos de mentira saem do teste byte por byte
//     iguais, e o projeto padrao sozinho (sem projects/) ja basta.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'w', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'w', ts: now - 5000, unread: true, head: head });

  var before = fs.readFileSync(dbFileOf(root));
  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);
  reader.recent(now - 60000);
  reader.refresh(now + 2000);
  drain(reader);
  var after = fs.readFileSync(dbFileOf(root));
  assert.strictEqual(before.length, after.length, 'caso 17: o banco nao cresceu');
  assert.ok(before.equals(after), 'caso 17: o leitor nao escreve no banco do app');
  assert.strictEqual(fs.existsSync(path.join(root, 'projects')), false,
    'caso 17: so o projeto padrao, sem pasta projects');
  ok('caso 17: a conexao e somente-leitura de verdade e o projeto padrao basta');
})();

// ------------------------------------------------------------------------
// 18. O arranque nao alaga a sala: na primeira passada so acende o que mexeu ha
//     pouco. O chat quieto ha horas vira retrato mudo — continua vivo para o
//     exists() — e acende na hora em que virar.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var quiet = chain(proj.file, 'q', [{ type: 'turnSummary', at: now - 40 * 60000 }]);
  var busy = chain(proj.file, 'b', [{ type: 'message', role: 'assistant',
    parts: ['toolCallRequest'], at: now - 5000 }]);
  putSession(proj.file, { sid: 'velha', ts: now - 40 * 60000, head: quiet, suggested: 'Ontem' });
  putSession(proj.file, { sid: 'viva', ts: now - 5000, head: busy, suggested: 'Agora' });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  var first = drain(reader);
  var ids = [];
  for (var i = 0; i < first.length; i++) ids.push(first[i].body.id);
  assert.deepStrictEqual(ids, ['bionic:viva'],
    'caso 18: a primeira passada empilhou o chat quieto: ' + JSON.stringify(ids));

  // Mudo nao e apagado: a linha continua conhecida, entao o varredor nao tira a
  // mesa de ninguém e o titulo segue disponivel para quem perguntar.
  assert.strictEqual(reader.exists('bionic:velha'), true, 'caso 18: o mudo ficou desconhecido');
  assert.strictEqual(reader.title('bionic:velha'), 'Ontem', 'caso 18: o titulo do mudo');

  // Virou de verdade: acende na batida seguinte, sem esperar nada.
  putSession(proj.file, { sid: 'velha', ts: now + 1000, head: quiet, unread: 1,
    suggested: 'Ontem' });
  reader.refresh(now + 2000);
  var turned = drain(reader);
  assert.strictEqual(turned.length, 1, 'caso 18: a virada do mudo nao empilhou');
  assert.strictEqual(turned[0].body.id, 'bionic:velha');
  assert.strictEqual(turned[0].body.state, 'attention', 'caso 18: o estado da virada');
  ok('caso 18: a primeira passada so acende o que mexeu ha pouco e o mudo vira depois');
})();

// ------------------------------------------------------------------------
// 19. O filho que some do banco: a conta dele fecha na mesa do pai e a passada nao
//     estoura — o varredor trata linha principal e linha transitoria por caminhos
//     diferentes.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var work = chain(proj.file, 'w', [{ type: 'message', role: 'assistant',
    parts: ['toolCallRequest'], at: now - 1000 }]);
  var done = chain(proj.file, 'd', [{ type: 'turnSummary', at: now - 1000 }]);
  putSession(proj.file, { sid: 'p', ts: now - 1000, head: work });
  putSession(proj.file, { sid: 'sumiu', ts: now - 1500, head: done, parent: 'p',
    transient: true, json: { subSessionType: 'shellApprovalReviewer' } });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);

  // Segunda passada: o retrato existe, entao o revisor acende como 'sup'.
  putSession(proj.file, { sid: 'p', ts: now + 2500, head: work });
  putSession(proj.file, { sid: 'sumiu', ts: now + 2000, head: done, parent: 'p',
    transient: true, json: { subSessionType: 'shellApprovalReviewer' } });
  reader.refresh(now + 3000);
  var opened = drain(reader).filter(function (change) {
    return change.body.event === 'PreInvocation';
  });
  assert.strictEqual(opened.length, 1, 'caso 19: o revisor nao acendeu na mesa do pai');
  assert.strictEqual(opened[0].body.call, 'sumiu');
  assert.strictEqual(opened[0].body.helper, 'sup', 'caso 19: revisor de shell e sup');

  // O app apagou a linha do filho: a conta fecha e a passada continua inteira.
  sdb(proj.file, function (db) {
    db.prepare('delete from sessions where session_id = ?').run('sumiu');
  });
  reader.refresh(now + 6000);
  var closed = drain(reader).filter(function (change) {
    return change.body.event === 'PostInvocation';
  });
  assert.strictEqual(closed.length, 1, 'caso 19: o filho apagado nao fechou a conta');
  assert.strictEqual(closed[0].body.id, 'bionic:p', 'caso 19: fecha na mesa do pai');
  assert.strictEqual(closed[0].body.call, 'sumiu', 'caso 19: fecha o mesmo call id');
  assert.strictEqual(reader.exists('bionic:p'), true, 'caso 19: o pai nao pode sair da sala');
  assert.deepStrictEqual(reader.logs, [], 'caso 19: a varredura nao pode lancar no log');
  ok('caso 19: filho apagado do banco fecha a ajuda na mesa do pai sem estourar a passada');
})();

// ------------------------------------------------------------------------
// 20. O filho apagado com o pai mais velho que ele: o PostInvocation tem de sair
//     com um carimbo nao anterior ao do proprio Pre. A sala so tira a ajuda quando
//     o fim chega depois do comeco (`BACKGROUND_MS`), entao um fim mais antigo que
//     o comeco deixa o cracha colado na mesa ate o estado virar. Aqui o aviso vai
//     para uma Room de verdade: o caso 19 olha a fila, este olha a mesa.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var work = chain(proj.file, 'w', [{ type: 'message', role: 'assistant',
    parts: ['toolCallRequest'], at: now - 1000 }]);
  var done = chain(proj.file, 'k', [{ type: 'turnSummary', at: now - 1000 }]);
  putSession(proj.file, { sid: 'p', ts: now - 1000, head: work });
  putSession(proj.file, { sid: 'miudo', ts: now - 900, head: done, parent: 'p',
    transient: true, json: { subSessionType: 'shellApprovalReviewer' } });

  var reader = mkReader({ root: root });
  var sala = new Room({ art: art, bionic: reader });
  reader.refresh(now);
  feed(sala, drain(reader));
  var mesa = function () { return naSala(sala, 'bionic:p'); };
  assert.ok(mesa(), 'caso 20: a mesa do pai nem existe na sala');
  assert.strictEqual(mesa().helpers.length, 0, 'caso 20: o arranque e mudo');

  // Passada 2: o pai avanca, o filho escreve depois dele (o filho escreve enquanto
  // o pai espera — medido no banco vivo) e o cracha acende.
  putSession(proj.file, { sid: 'p', ts: now - 1000, head: work });
  putSession(proj.file, { sid: 'miudo', ts: now + 2000, head: done, parent: 'p',
    transient: true, json: { subSessionType: 'shellApprovalReviewer' } });
  reader.refresh(now + 2500);
  feed(sala, drain(reader));
  assert.deepStrictEqual(mesa().helpers, ['sup'], 'caso 20: o revisor acendeu na mesa');

  // O app apagou a linha do filho e o pai nao escreveu desde entao: o fim tem de
  // fechar a conta na sala, nao so na fila.
  delSession(proj.file, 'miudo');
  reader.refresh(now + 9000);
  feed(sala, drain(reader));
  assert.deepStrictEqual(mesa().helpers, [], 'caso 20: o PostInvocation mais velho que o Pre deixou o cracha na mesa');
  assert.deepStrictEqual(reader.logs, [], 'caso 20: a sala nao gritou');
  ok('caso 20: filho apagado com pai mais velho tira o cracha da mesa, nao so da fila');
})();

// ------------------------------------------------------------------------
// 21. O fantasma do arquivo de estado com dois projetos: o veredito do `pending`
//     nao pode exigir que TODOS os projetos mudem na MESMA passada — com dois
//     bancos isso quase nunca acontece, e a mesa falsa ficava na parede para
//     sempre. Basta que cada projeto listado tenha sido enumerado uma vez.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var base = mkProject(root, null, { default: true });
  var outro = mkProject(root, 'quieto', { label: 'Quietinho' });
  var h1 = chain(base.file, 'a', [{ type: 'turnSummary', at: now - 9000 }]);
  var h2 = chain(outro.file, 'q', [{ type: 'turnSummary', at: now - 9000 }]);
  putSession(base.file, { sid: 'viva', ts: now - 9000, head: h1 });
  putSession(outro.file, { sid: 'alai', ts: now - 9000, head: h2 });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);
  assert.strictEqual(reader.exists('bionic:restaurada'), true,
    'caso 21: o id do arquivo de estado tem a graca de uma passada');

  // So o projeto padrao mexe: o outro fica quieto e nem e consultado. Ainda assim
  // os dois ja foram enumerados, entao o fantasma e fantasma.
  var h3 = chain(base.file, 'a2', [{ type: 'turnSummary', at: now + 3000 }]);
  putSession(base.file, { sid: 'viva', ts: now + 3000, head: h3 });
  reader.refresh(now + 3000);
  drain(reader);
  assert.strictEqual(reader.exists('bionic:restaurada'), false,
    'caso 21: projeto quieto nao pode segurar o veredito do fantasma para sempre');
  assert.strictEqual(reader.exists('bionic:viva'), true, 'caso 21: a viva continua');
  assert.strictEqual(reader.exists('bionic:alai'), true, 'caso 21: a do projeto quieto continua');
  assert.deepStrictEqual(reader.logs, [], 'caso 21: nada a reclamar');
  ok('caso 21: o fantasma sai da sala mesmo com um projeto quieto na mesma passada');
})();

// ------------------------------------------------------------------------
// 22. O projeto que sumiu do disco: a linha dele nunca mais sera consultada,
//     entao mesa e conexao tem de ir embora junto. O arquivo so pode ser apagado
//     depois que a conexao do leitor cai (medido no Windows: com a conexao aberta
//     o rmSync da EPERM), entao o cenario e a tabela trocada por baixo do leitor
//     — o caminho de erro fecha a conexao — e a pasta apagada em seguida.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var base = mkProject(root, null, { default: true });
  var sumido = mkProject(root, 'apagado', { label: 'Apagadinho' });
  var hb = chain(base.file, 'b', [{ type: 'turnSummary', at: now - 8000 }]);
  var hx = chain(sumido.file, 'x', [{ type: 'turnSummary', at: now - 8000 }]);
  putSession(base.file, { sid: 'fica', ts: now - 8000, head: hb });
  putSession(sumido.file, { sid: 'some', ts: now - 8000, head: hx });

  var reader = mkReader({ root: root });
  reader.refresh(now);
  drain(reader);
  assert.strictEqual(reader.exists('bionic:some'), true, 'caso 22: o projeto apagado comecou vivo');

  sdb(sumido.file, function (db) { db.exec('drop table sessions'); });
  var hb2 = chain(base.file, 'b2', [{ type: 'turnSummary', at: now + 3000 }]);
  putSession(base.file, { sid: 'fica', ts: now + 3000, head: hb2 });
  reader.refresh(now + 3000);
  drain(reader);
  fs.rmSync(sumido.dir, { recursive: true, force: true });

  var hb3 = chain(base.file, 'b3', [{ type: 'turnSummary', at: now + 7000 }]);
  putSession(base.file, { sid: 'fica', ts: now + 7000, head: hb3 });
  reader.refresh(now + 7000);
  drain(reader);
  assert.strictEqual(reader.exists('bionic:some'), false,
    'caso 22: projeto apagado nao pode deixar mesa imortal na sala');
  assert.strictEqual(reader.conns[sumido.dir], undefined,
    'caso 22: a conexao do projeto que sumiu continua no mapa');
  assert.strictEqual(reader.exists('bionic:fica'), true, 'caso 22: o projeto vivo fica');
  ok('caso 22: projeto apagado leva as mesas e a conexao dele junto');
})();

// ------------------------------------------------------------------------
// 23. O ritmo de fabrica: sem `refreshMs` de fora, o leitor consulta a cada 2 s — o
//     numero que o servidor usa no tick. Aqui o valor vem escrito, nao lido do
//     objeto: trocar o REFRESH_MS do `lib/bionic.js` tem de quebrar este caso.
// ------------------------------------------------------------------------
(function () {
  var root = mkDir();
  var proj = mkProject(root, null, { default: true });
  var head = chain(proj.file, 'p', [{ type: 'turnSummary', at: now - 5000 }]);
  putSession(proj.file, { sid: 'velha', ts: now - 5000, head: head });

  var reader = mkReader({ root: root });
  assert.strictEqual(reader.refreshMs, 2000, 'caso 23: o ritmo de fabrica e 2 s');
  reader.refresh(now);
  assert.strictEqual(drain(reader).length, 1, 'caso 23: a primeira passada acende');

  putSession(proj.file, { sid: 'nova', ts: now + 1000, head: head, unread: true });
  reader.refresh(now + 1999);
  assert.strictEqual(drain(reader).length, 0,
    'caso 23: a 1999 ms da primeira passada ainda nao se consulta o banco');
  reader.refresh(now + 2000);
  assert.strictEqual(drain(reader).length, 1,
    'caso 23: aos 2000 ms a mesa nova acende');
  ok('caso 23: o ritmo de fabrica de 2 s esta preso no comportamento');
})();

// ------------------------------------------------------------------------
readers.forEach(function (reader) {
  reader.closeAll();
});

dirs.forEach(function (dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    console.log('aviso: sobrou a pasta de mentira ' + dir + ' (' + error.message + ')');
  }
});

console.log('\ncheck-bionic: ' + cases + ' casos ok');
