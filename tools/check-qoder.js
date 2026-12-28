'use strict';

// Confere o leitor do banco do Qoder (lib/qoder.js) contra bancos de mentira
// criados com o proprio node:sqlite em os.tmpdir(): o nome da conversa, a
// conversa apagada/arquivada, o banco ausente ou quebrado (fail-open: nunca
// apaga mesa), a consulta boa que volta vazia (suspeita: tambem nao apaga mesa),
// o intervalo de 10 s da consulta, a conexao somente-leitura e a volta ao
// reinicio (recent), incluindo o tempo do transcript ~/.qoder/projects como juiz
// da novidade. O main.sqlite de verdade nunca e aberto aqui: o passo ao vivo e a
// Step 4 do plano, fora deste arquivo.
//
// Os bancos de mentira usam o subset real das tabelas (chat_sessions com
// session_id, title, cwd, archived, deleted_at, updated_at,
// chat_session_active_turns com session_id, turn_id, observed_at e
// local_inbox_items com source_session_id, event_type, occurred_at,
// handled_at). Os transcripts de mentira vivem num ~/.qoder de mentira dentro
// de os.tmpdir() (opcao home do leitor), nunca no home real.
// Uso: node tools/check-qoder.js

var fs = require('fs');
var os = require('os');
var path = require('path');
var assert = require('assert');

var sqlite = require('node:sqlite');
var DatabaseSync = sqlite.DatabaseSync;

var dirs = [];
var readers = [];
var cases = 0;

// Leitor rastreado: a limpeza fecha a conexao antes de apagar as pastas, senao o
// Windows segura o arquivo .sqlite e o rmSync da EPERM.
function mkReader(options) {
  var reader = new Qoder(options);
  readers.push(reader);
  return reader;
}

function ok(name) {
  cases++;
  console.log('ok  ' + name);
}

function mkDir() {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-qoder-'));
  dirs.push(dir);
  return dir;
}

// Banco novo com as duas tabelas do Qoder que o plano mediu. O arquivo fica
// fechado: quem escreve e o writer(), quem le e o leitor do modulo.
function makeDb() {
  var file = path.join(mkDir(), 'main.sqlite');
  var db = new DatabaseSync(file);
  db.exec('create table chat_sessions (' +
    'session_id text primary key, title text, cwd text,' +
    'archived integer default 0, deleted_at integer, updated_at integer)');
  db.exec('create table chat_session_active_turns (' +
    'session_id text, turn_id text, observed_at integer)');
  db.exec('create table local_inbox_items (' +
    'session_id text, source_session_id text, event_type text,' +
    ' occurred_at integer, handled_at integer)');
  db.close();
  return file;
}

// Escreve por uma conexao separada (e assim que o Qoder mexe no banco enquanto
// a gente so le). row: {sid, title, cwd, archived, deletedAt, updatedAt}.
function put(file, row) {
  var db = new DatabaseSync(file);
  try {
    db.prepare('insert into chat_sessions (session_id, title, cwd, archived, deleted_at, updated_at)' +
      ' values (?, ?, ?, ?, ?, ?) on conflict(session_id) do update set' +
      ' title = excluded.title, cwd = excluded.cwd, archived = excluded.archived,' +
      ' deleted_at = excluded.deleted_at, updated_at = excluded.updated_at')
      .run(row.sid, row.title === undefined ? null : row.title,
        row.cwd === undefined ? null : row.cwd, row.archived || 0,
        row.deletedAt === undefined ? null : row.deletedAt,
        row.updatedAt === undefined ? null : row.updatedAt);
  } finally {
    db.close();
  }
}

// Esvazia a tabela pela conexao separada: e o banco que de repente nao devolve
// linha viva nenhuma (arquivo trocado, tabela recriada vazia).
function clearDb(file) {
  var db = new DatabaseSync(file);
  try {
    db.exec('delete from chat_sessions');
  } finally {
    db.close();
  }
}

// Um item da caixa de entrada do Qoder (o `session_id` do item e um hash
// proprio; a conversa e o `source_session_id`). handledAt null = ainda nao
// tratado, ou seja, o usuario nao viu.
function putItem(file, row) {
  var db = new DatabaseSync(file);
  try {
    db.prepare('insert into local_inbox_items (session_id, source_session_id, event_type,' +
      ' occurred_at, handled_at) values (?, ?, ?, ?, ?)')
      .run(newSid(), row.sid, row.event || 'chat_session.updated', row.occurredAt,
        row.handledAt === undefined ? null : row.handledAt);
  } finally {
    db.close();
  }
}

// uuid de mentira no formato do Qoder (8-4-4-4-12 minusculo).
var seq = 0;
function newSid() {
  seq++;
  var head = ('0000000' + seq.toString(16)).slice(-8);
  return head + '-1111-2222-3333-444455556666';
}

// Transcript de mentira no ~/.qoder de mentira que e o `homeDir`: a mesma regra
// de pasta do Qoder de verdade (todo caractere que nao e letra nem numero vira
// '-'), arquivo '<sid>.jsonl' com a data de modificacao pedida. Devolve o
// caminho do arquivo criado.
function mkTranscript(homeDir, cwd, sid, when) {
  var dir = path.join(homeDir, '.qoder', 'projects',
    String(cwd).replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  var file = path.join(dir, sid + '.jsonl');
  fs.writeFileSync(file, 'conteudo de mentira — nunca lido pelo leitor');
  fs.utimesSync(file, when, when);
  return file;
}

// ------------------------------------------------------------------ exportacao

var qoder = require(path.join(__dirname, '..', 'lib', 'qoder'));
var Qoder = qoder.Qoder;

assert.deepStrictEqual(Object.keys(qoder).sort(), ['Qoder', 'REFRESH_MS']);
assert.strictEqual(typeof Qoder, 'function');
assert.strictEqual(qoder.REFRESH_MS, 10000, 'REFRESH_MS e o intervalo do plano');
['refresh', 'title', 'exists', 'recent', 'viewedAt'].forEach(function (name) {
  assert.strictEqual(typeof Qoder.prototype[name], 'function', 'metodo ' + name);
});
// Nada de timer proprio, nada de note/activity: quem bate e o servidor (refresh)
// e a sala (title/exists/recent/viewedAt).
['note', 'activity', 'start', 'stop', 'scan', 'forget', 'Watcher'].forEach(function (name) {
  assert.strictEqual(Qoder.prototype[name], undefined, name + ' nao faz parte da interface');
});
assert.strictEqual(qoder.Watcher, undefined, 'o Watcher do Clawd nao pode voltar');
ok('o modulo exporta { Qoder, REFRESH_MS } com os cinco metodos e nenhum timer');

// ------------------------------------------- caso 1: linha viva com titulo

(function () {
  var file = makeDb();
  var sid = newSid();
  var id = 'qoder:' + sid;
  put(file, { sid: sid, title: 'Render do portao', cwd: 'C:\\ws\\Escritorio Pixel',
    updatedAt: Date.now() - 60000 });
  var reader = mkReader({ dbFile: file });
  reader.refresh(1000);
  assert.strictEqual(reader.title(id), 'Render do portao', 'caso 1: titulo da linha viva');
  // sem consulta boa nao ha nome, e id de outro mundo nunca ganha titulo
  var cold = mkReader({ dbFile: file });
  assert.strictEqual(cold.title(id), '', 'caso 1: antes da primeira consulta -> \'\'');
  assert.strictEqual(reader.title('antigravity:' + sid), '', 'caso 1: prefixo errado -> \'\'');
  assert.strictEqual(reader.title('qoder:' + newSid()), '', 'caso 1: conversa desconhecida -> \'\'');
  ok('caso 1: title devolve o titulo da linha viva e \'\' para o resto');
})();

// --------------------- caso 2: deleted_at ou archived -> exists false (conhecida)

(function () {
  var file = makeDb();
  var alive = newSid();
  var killed = newSid();
  var filed = newSid();
  put(file, { sid: alive, title: 'Viva', cwd: 'C:\\ws\\a', updatedAt: Date.now() });
  put(file, { sid: killed, title: 'Apagada', cwd: 'C:\\ws\\b', updatedAt: Date.now() });
  put(file, { sid: filed, title: 'Arquivada', cwd: 'C:\\ws\\c', updatedAt: Date.now() });
  var reader = mkReader({ dbFile: file });
  reader.refresh(1000);
  // as tres sao conhecidas pela primeira consulta boa
  assert.strictEqual(reader.exists('qoder:' + alive), true, 'caso 2: viva -> true');
  assert.strictEqual(reader.exists('qoder:' + killed), true, 'caso 2: ainda vista -> true');
  // o Qoder apaga uma e arquiva a outra; a proxima consulta boa ve a suma
  put(file, { sid: killed, title: 'Apagada', cwd: 'C:\\ws\\b', deletedAt: Date.now(),
    updatedAt: Date.now() });
  put(file, { sid: filed, title: 'Arquivada', cwd: 'C:\\ws\\c', archived: 1,
    updatedAt: Date.now() });
  reader.refresh(11000);
  assert.strictEqual(reader.exists('qoder:' + killed), false, 'caso 2: deleted_at -> false');
  assert.strictEqual(reader.exists('qoder:' + filed), false, 'caso 2: archived = 1 -> false');
  assert.strictEqual(reader.exists('qoder:' + alive), true, 'caso 2: a viva nao foi tocada');
  // repetir a pergunta nao recria nada
  assert.strictEqual(reader.exists('qoder:' + killed), false, 'caso 2: false e definitivo');
  ok('caso 2: conversa conhecida que some da consulta boa -> exists false');
})();

// ------------- o banco quebrado no meio do caminho nao apaga mesa nenhuma

(function () {
  var file = makeDb();
  var sid = newSid();
  var id = 'qoder:' + sid;
  put(file, { sid: sid, title: 'Resistente', cwd: 'C:\\ws\\r', updatedAt: Date.now() });
  var logs = [];
  var reader = mkReader({ dbFile: file, log: function (m) { logs.push(m); } });
  reader.refresh(1000);
  assert.strictEqual(reader.exists(id), true, 'banco quebrado: partida');
  // o Qoder derruba a tabela: a consulta falha, o Map fica como estava
  var db = new DatabaseSync(file);
  db.exec('drop table chat_sessions');
  db.close();
  reader.refresh(11000); // falha, nao lanca
  assert.strictEqual(reader.exists(id), true,
    'banco quebrado: consulta que falhou nao pode marcar nada como apagada');
  assert.strictEqual(reader.title(id), 'Resistente',
    'banco quebrado: os nomes que a sala ja tem continuam valendo');
  // e uma conversa que o aviso acabou de criar tambem fica
  assert.strictEqual(reader.exists('qoder:' + newSid()), true,
    'banco quebrado: conversa recem-criada nao sai da sala');
  // a tabela volta sem a conversa: so a consulta BOA e que tira a mesa. Uma
  // testemunha viva acompanha — tabela totalmente vazia e resultado suspeito
  // (o caso 8 prova que ela nao esvazia a sala).
  var witness = newSid();
  db = new DatabaseSync(file);
  db.exec('create table chat_sessions (session_id text primary key, title text, cwd text,' +
    ' archived integer default 0, deleted_at integer, updated_at integer)');
  db.close();
  put(file, { sid: witness, title: 'Testemunha', cwd: 'C:\\ws\\r2', updatedAt: Date.now() });
  reader.refresh(21000);
  assert.strictEqual(reader.exists(id), false,
    'banco quebrado: a suma confirmada por consulta boa, ai sim, tira a mesa');
  assert.strictEqual(reader.exists('qoder:' + witness), true,
    'banco quebrado: quem a consulta boa viu continua na sala');
  ok('banco quebrado no meio do dia: consulta que falha nao altera o Map (mutacao)');
})();

// -------------- caso 3: dbFile inexistente -> nada lanca, nada apagado, 1 log

(function () {
  var file = path.join(mkDir(), 'nao-existe.sqlite');
  var logs = [];
  var reader = mkReader({ dbFile: file, log: function (m) { logs.push(m); } });
  assert.doesNotThrow(function () { reader.refresh(1000); }, 'caso 3: refresh lanca');
  assert.strictEqual(reader.title('qoder:' + newSid()), '', 'caso 3: sem banco -> \'\'');
  assert.strictEqual(reader.exists('qoder:' + newSid()), true,
    'caso 3: banco indisponivel nao apaga a mesa do aviso');
  // o erro vai para o log no maximo uma vez por minuto (3 tentativas em 20 s)
  reader.refresh(11000);
  reader.refresh(21000);
  assert.strictEqual(logs.length, 1, 'caso 3: tres tentativas em 20 s -> um log, nao tres: ' + logs.length);
  reader.refresh(61001);
  assert.strictEqual(logs.length, 2, 'caso 3: passado um minuto o erro pode aparecer de novo');
  ok('caso 3: dbFile ausente -> refresh nao lanca, title \'\', exists true, log 1x/min');

  // recent no mesmo banco ausente: [] sem lanca (instancia nova para nao
  // misturar o relogio do log com o relogio de mentira do refresh acima)
  var cold = mkReader({ dbFile: file, log: function () {} });
  assert.doesNotThrow(function () { cold.recent(Date.now() - 1800000); }, 'caso 3: recent lanca');
  assert.deepStrictEqual(cold.recent(Date.now() - 1800000), [], 'caso 3: recent sem banco -> []');
  ok('caso 3: recent com dbFile ausente devolve [] sem lancar');
})();

// ----------- caso 4: duas refresh no mesmo intervalo -> uma consulta so

(function () {
  var file = makeDb();
  var sid = newSid();
  var id = 'qoder:' + sid;
  put(file, { sid: sid, title: 'Primeiro', cwd: 'C:\\ws\\q', updatedAt: Date.now() });
  // contador de consultas: so o select do chat_sessions do leitor conta
  var proto = DatabaseSync.prototype;
  var realPrepare = proto.prepare;
  var selects = 0;
  proto.prepare = function (sql) {
    if (/select .* from chat_sessions/i.test(sql)) selects++;
    return realPrepare.call(this, sql);
  };
  try {
    var reader = mkReader({ dbFile: file });
    reader.refresh(1000);
    assert.strictEqual(selects, 1, 'caso 4: primeira refresh consulta');
    reader.refresh(5000);
    assert.strictEqual(selects, 1, 'caso 4: refresh dentro de 10 s nao consulta de novo');
    // title/exists sao lookup de Map: de graça, sempre (a sala chama a cada 2 s)
    for (var i = 0; i < 25; i++) {
      reader.title(id);
      reader.exists(id);
    }
    assert.strictEqual(selects, 1, 'caso 4: title/exists nunca consultam o banco');
    // o nome mudou no banco mas o intervalo nao venceu: a sala ve o nome velho
    put(file, { sid: sid, title: 'Segundo', cwd: 'C:\\ws\\q', updatedAt: Date.now() });
    reader.refresh(10999);
    assert.strictEqual(reader.title(id), 'Primeiro', 'caso 4: ainda dentro do intervalo');
    reader.refresh(11000);
    assert.strictEqual(selects, 2, 'caso 4: vencido o intervalo, consulta de novo');
    assert.strictEqual(reader.title(id), 'Segundo', 'caso 4: o nome novo chegou');
  } finally {
    proto.prepare = realPrepare;
  }
  ok('caso 4: uma consulta por REFRESH_MS; title/exists so leem o Map');
})();

// -------- caso 5: a conexao do leitor e somente-leitura (mutacao da escrita)

(function () {
  var file = makeDb();
  var sid = newSid();
  put(file, { sid: sid, title: 'Intocavel', cwd: 'C:\\ws\\w', updatedAt: Date.now() });
  var reader = mkReader({ dbFile: file });
  reader.refresh(1000);
  assert.ok(reader.db, 'caso 5: refresh boa abriu a conexao');
  assert.throws(function () {
    reader.db.exec("update chat_sessions set title = 'hack' where session_id = '" + sid + "'");
  }, 'caso 5: a conexao do leitor aceitou uma escrita');
  assert.throws(function () {
    reader.db.exec("insert into chat_session_active_turns (session_id) values ('x')");
  }, 'caso 5: a conexao do leitor aceitou um insert');
  // abrir o MESMO arquivo so para leitura tambem recusa escrita, e o arquivo
  // no disco continua com o titulo de sempre
  var probe = new DatabaseSync(file, { readOnly: true });
  assert.throws(function () {
    probe.exec("delete from chat_sessions where session_id = '" + sid + "'");
  }, 'caso 5: conn readOnly separada aceitou escrita');
  probe.close();
  var check = new DatabaseSync(file, { readOnly: true });
  assert.strictEqual(
    check.prepare('select title from chat_sessions where session_id = ?').get(sid).title,
    'Intocavel', 'caso 5: nada foi escrito no banco');
  check.close();
  ok('caso 5: reader.db e readOnly — update/insert/delete lancam e nada muda no arquivo');
})();

// --------------------------- caso 6: recent(cutoff) so as vivas mexidas

(function () {
  var file = makeDb();
  var now = Date.now();
  var a = newSid(); // viva, com titulo, mexida ha 1 min  -> entra
  var b = newSid(); // viva, SEM titulo, mexida ha 2 min   -> entra com label ''
  var c = newSid(); // viva, velha (2 h)                    -> fora
  var d = newSid(); // apagada, mexida ha 30 s              -> fora
  var e = newSid(); // arquivada, mexida ha 30 s            -> fora
  put(file, { sid: a, title: 'Volta agora', cwd: 'C:\\ws\\Pasta A', updatedAt: now - 60000 });
  put(file, { sid: b, cwd: 'C:\\ws\\outro\\Pasta B', updatedAt: now - 120000 });
  put(file, { sid: c, title: 'Velha demais', cwd: 'C:\\ws\\C', updatedAt: now - 2 * 3600000 });
  put(file, { sid: d, title: 'Apagada', cwd: 'C:\\ws\\D', deletedAt: now, updatedAt: now - 30000 });
  put(file, { sid: e, title: 'Arquivada', cwd: 'C:\\ws\\E', archived: 1, updatedAt: now - 30000 });

  var reader = mkReader({ dbFile: file, home: mkDir() });
  var list = reader.recent(now - 30 * 60 * 1000);
  assert.deepStrictEqual(list.map(function (r) { return r.id; }), ['qoder:' + a, 'qoder:' + b],
    'caso 6: recent devolveu ' + JSON.stringify(list.map(function (r) { return r.id; })));
  assert.deepStrictEqual(Object.keys(list[0]).sort(), ['folder', 'id', 'label', 'side', 'updatedAt']);
  assert.strictEqual(list[0].side, false, 'caso 6: sem a coluna de lado, nada e side');
  assert.strictEqual(list[0].label, 'Volta agora', 'caso 6: label e o titulo do banco');
  assert.strictEqual(list[0].folder, 'Pasta A', 'caso 6: folder e o ultimo trecho do cwd');
  assert.strictEqual(list[0].updatedAt, now - 60000, 'caso 6: updatedAt e o updated_at cru');
  assert.strictEqual(Number.isInteger(list[0].updatedAt), true, 'caso 6: updatedAt em ms inteiro');
  assert.strictEqual(list[1].label, '', 'caso 6: linha sem titulo -> label \'\' (a sala usa a pasta)');
  assert.strictEqual(list[1].folder, 'Pasta B', 'caso 6: folder de caminho com duas pastas');
  ok('caso 6: recent -> so as vivas depois do corte, com label, folder do cwd e updatedAt');

  // corte no futuro nao pega nada; corte 0 pega as velhas vivas tambem
  assert.deepStrictEqual(reader.recent(now + 1000000), [], 'caso 6: corte no futuro -> []');
  assert.deepStrictEqual(reader.recent(0).map(function (r) { return r.id; }),
    ['qoder:' + a, 'qoder:' + b, 'qoder:' + c], 'caso 6: corte 0 -> todas as vivas, ordem nova->velha');
  // recent e uma consulta so por chamada (o arranque chama uma vez)
  var proto = DatabaseSync.prototype;
  var realPrepare = proto.prepare;
  var selects = 0;
  proto.prepare = function (sql) {
    if (/select .* from chat_sessions/i.test(sql)) selects++;
    return realPrepare.call(this, sql);
  };
  try {
    reader.recent(now - 1800000);
  } finally {
    proto.prepare = realPrepare;
  }
  assert.strictEqual(selects, 1, 'recent faz uma unica consulta por chamada');
  ok('recent e uma consulta so, respeita o corte e ordena da mais nova para a mais velha');
})();

// ------- caso 7 (fix round): recent = max(updated_at, mtime do transcript)
//
// O updated_at do banco nao acompanha a atividade (medido no vivo: o mais novo
// tinha 118 min com chats abertos), entao quem ressuscita a mesa no reinicio e a
// data do ~/.qoder/projects/<cwd codificada>/<sid>.jsonl. Tudo aqui roda contra
// um home de mentira em os.tmpdir(): o ~/.qoder real nao e tocado.
(function () {
  var file = makeDb();
  var home = mkDir();
  var now = Date.now();

  // a) viva, updated_at de 2 h atras, transcript escrito agora -> entra pelo arquivo
  var a = newSid();
  put(file, { sid: a, title: 'Escrita no arquivo', cwd: 'C:\\Users\\demo\\ws\\Blend A',
    updatedAt: now - 2 * 3600000 });
  var fileA = mkTranscript(home, 'C:\\Users\\demo\\ws\\Blend A', a, new Date(now - 5000));
  // b) viva so no updated_at (1 min), transcript velho (1 h) -> entra pelo banco
  var b = newSid();
  put(file, { sid: b, title: 'So o banco', cwd: 'C:\\Users\\demo\\ws\\Blend B',
    updatedAt: now - 60000 });
  mkTranscript(home, 'C:\\Users\\demo\\ws\\Blend B', b, new Date(now - 3600000));
  // c) velha nos dois (2 h e 5 h) -> fora
  var c = newSid();
  put(file, { sid: c, title: 'Velha nos dois', cwd: 'C:\\Users\\demo\\ws\\Blend C',
    updatedAt: now - 2 * 3600000 });
  mkTranscript(home, 'C:\\Users\\demo\\ws\\Blend C', c, new Date(now - 5 * 3600000));
  // d) sem transcript nenhum -> decidido so pelo updated_at (uma dentro, uma fora)
  var d = newSid();
  var dOld = newSid();
  put(file, { sid: d, title: 'Sem arquivo, recente', cwd: 'C:\\Users\\demo\\ws\\Blend D',
    updatedAt: now - 600000 });
  put(file, { sid: dOld, title: 'Sem arquivo, velha', cwd: 'C:\\Users\\demo\\ws\\Blend E',
    updatedAt: now - 2 * 3600000 });
  // e) apagada e arquivada com transcript fresquissimo -> o flag do banco vence
  var e = newSid();
  var f = newSid();
  put(file, { sid: e, title: 'Apagada viva no disco', cwd: 'C:\\Users\\demo\\ws\\Blend F',
    deletedAt: now - 1000, updatedAt: now - 3600000 });
  put(file, { sid: f, title: 'Arquivada viva no disco', cwd: 'C:\\Users\\demo\\ws\\Blend G',
    archived: 1, updatedAt: now - 3600000 });
  mkTranscript(home, 'C:\\Users\\demo\\ws\\Blend F', e, new Date(now - 1000));
  mkTranscript(home, 'C:\\Users\\demo\\ws\\Blend G', f, new Date(now - 1000));

  var reader = mkReader({ dbFile: file, home: home });
  var list = reader.recent(now - 30 * 60 * 1000);
  var ids = list.map(function (r) { return r.id; });
  assert.deepStrictEqual(ids, ['qoder:' + a, 'qoder:' + b, 'qoder:' + d],
    'caso 7: recent devolveu ' + JSON.stringify(ids));
  // (a) o vencedor e o tempo do arquivo (nao o relogio de agora, nao o updated_at
  // velho), e e ele que ordena a lista
  var fileAt = Math.floor(fs.statSync(fileA).mtimeMs);
  assert.strictEqual(list[0].updatedAt, fileAt, 'caso 7a: updatedAt e a data do transcript');
  assert.ok(fileAt > now - 30 * 60 * 1000, 'caso 7a: o arquivo e que passou no corte');
  assert.ok(fileAt < now, 'caso 7a: nunca o relogio de agora');
  assert.strictEqual(list[0].label, 'Escrita no arquivo', 'caso 7a: label continua o titulo');
  assert.strictEqual(list[0].folder, 'Blend A', 'caso 7a: folder continua o fim do cwd');
  // (b) o updated_at vence o transcript velho
  assert.strictEqual(list[1].updatedAt, now - 60000, 'caso 7b: updated_at vence arquivo velho');
  // (d) sem arquivo o updated_at decide sozinho
  assert.strictEqual(list[2].updatedAt, now - 600000, 'caso 7d: sem arquivo decide o banco');
  assert.strictEqual(ids.indexOf('qoder:' + c), -1, 'caso 7c: velha nos dois fica fora');
  assert.strictEqual(ids.indexOf('qoder:' + dOld), -1, 'caso 7d: velha sem arquivo fica fora');
  assert.strictEqual(ids.indexOf('qoder:' + e), -1,
    'caso 7e: transcript fresquinho NAO ressuscita conversa apagada');
  assert.strictEqual(ids.indexOf('qoder:' + f), -1,
    'caso 7e: transcript fresquinho NAO ressuscita conversa arquivada');
  // corte no futuro segue vazio mesmo com arquivos escritos agora
  assert.deepStrictEqual(reader.recent(now + 1000000), [],
    'caso 7: corte no futuro -> [] apesar de transcripts frescos');
  ok('caso 7: recent = max(updated_at, mtime do transcript); flags do banco vencem');

  // um stat por linha viva (as 5 vivas; as duas marcadas nem chegam ao loop) e
  // nada de andar pela pasta — e title/exists continuam sem tocar no disco
  var realStat = fs.statSync;
  var stats = 0;
  fs.statSync = function (p) {
    stats++;
    return realStat(p);
  };
  try {
    stats = 0;
    reader.recent(now - 30 * 60 * 1000);
    assert.strictEqual(stats, 5, 'caso 7: um stat por linha viva, nao mais: ' + stats);
    reader.title('qoder:' + a);
    reader.exists('qoder:' + a);
    reader.refresh(1000);
    assert.strictEqual(stats, 5, 'caso 7: title/exists/refresh nao statam nada');
  } finally {
    fs.statSync = realStat;
  }
  ok('caso 7: custo do transcript e um stat por linha viva, so no recent');
})();

// -- caso 8 (fix round 2): consulta boa que volta VAZIA nao esvazia a sala
//
// Um banco que de subitamente nao devolve linha nenhuma, tendo o modulo conversas
// vivas conhecidas, e suspeito. Tratado como verdade, ele jogaria todas as mesas
// do Qoder fora no proximo tick (lib/room.js tira a mesa quando `exists` devolve
// false). Aqui: o Map de antes continua a verdade, nada entra em `gone` e uma
// linha vai para o log — capturada pelo `log` da opcao, entao o teste nao imprime
// ruido. O `gone` e lido cru porque a sala so enxerga o efeito dele via exists.
(function () {
  var file = makeDb();
  var a = newSid();
  var b = newSid();
  put(file, { sid: a, title: 'Mesa A', cwd: 'C:\\ws\\a8', updatedAt: Date.now() });
  put(file, { sid: b, title: 'Mesa B', cwd: 'C:\\ws\\b8', updatedAt: Date.now() });
  var logs = [];
  var reader = mkReader({ dbFile: file, log: function (m) { logs.push(m); } });
  reader.refresh(1000);
  assert.strictEqual(reader.exists('qoder:' + a), true, 'caso 8: partida — A conhecida');
  assert.strictEqual(reader.exists('qoder:' + b), true, 'caso 8: partida — B conhecida');
  assert.strictEqual(logs.length, 0,
    'caso 8: consulta com linhas nao loga nada: ' + logs.join(' | '));

  // o banco "e trocado": a proxima consulta boa nao ve nenhuma linha viva
  clearDb(file);
  reader.refresh(11000);
  assert.strictEqual(reader.exists('qoder:' + a), true, 'caso 8: resultado vazio nao apaga A');
  assert.strictEqual(reader.exists('qoder:' + b), true, 'caso 8: resultado vazio nao apaga B');
  assert.deepStrictEqual(Object.keys(reader.gone), [],
    'caso 8: nada reportado como apagado: ' + Object.keys(reader.gone).join(','));
  assert.strictEqual(reader.title('qoder:' + a), 'Mesa A', 'caso 8: o nome de antes vale');
  assert.strictEqual(logs.length, 1,
    'caso 8: uma linha explicando a suspeita: ' + logs.join(' | '));
  assert.ok(/vazio ignorado/.test(logs[0]),
    'caso 8: a linha diz que o vazio foi ignorado: ' + logs[0]);

  // o limite de 1x/min vale tambem para a suspeita (21000 = 10 s depois)
  reader.refresh(21000);
  assert.strictEqual(logs.length, 1, 'caso 8: log no maximo 1x por minuto: ' + logs.join(' | '));
  assert.strictEqual(reader.exists('qoder:' + a), true, 'caso 8: continua preservada');
  // passado um minuto do registro, a suspeita pode aparecer de novo
  reader.refresh(71000);
  assert.strictEqual(logs.length, 2,
    'caso 8: um minuto depois a linha pode voltar: ' + logs.join(' | '));
  ok('caso 8: consulta boa sem linhas com conversas conhecidas nao esvazia a sala');

  // banco realmente vazio no ARRANQUE (nada conhecido ainda) segue o caminho
  // normal: consulta boa registrada como tal, Map vazio, nenhum log de suspeita
  var coldLogs = [];
  var cold = mkReader({ dbFile: file, log: function (m) { coldLogs.push(m); } });
  cold.refresh(1000);
  assert.strictEqual(cold.hasGood, true, 'caso 8: arranque com banco vazio continua consulta boa');
  assert.deepStrictEqual(Object.keys(cold.rows), [], 'caso 8: nada conhecido -> Map vazio');
  assert.strictEqual(coldLogs.length, 0,
    'caso 8: vazio no arranque nao e suspeito, nao loga: ' + coldLogs.join(' | '));
  ok('caso 8: banco vazio no arranque (nada conhecido) comporta-se normalmente');

  // a suma de uma entre duas continua verdade: o guarda so vale para o TUDO vazio
  var survivor = newSid();
  put(file, { sid: survivor, title: 'Fica', cwd: 'C:\\ws\\a8', updatedAt: Date.now() });
  reader.refresh(81000);
  assert.strictEqual(reader.exists('qoder:' + survivor), true, 'caso 8: a que voltou existe');
  assert.strictEqual(reader.exists('qoder:' + a), false,
    'caso 8: consulta boa com linhas confirma a suma de A');
  assert.strictEqual(reader.exists('qoder:' + b), false,
    'caso 8: consulta boa com linhas confirma a suma de B');
  ok('caso 8: consulta boa que devolve alguma linha continua marcando o que sumiu');
})();

// -- caso 9 (fix round 3): existe() passa a ser decidido pelo banco depois da
// primeira consulta boa — com graca de uma consulta para o id visto pela primeira
// vez (o aviso vivo chega antes de o Qoder gravar a linha). Direcoes dos dois
// lados: a mesa fantasma do config/room.json (linha ja excluida por deleted_at)
// NAO e imortal; a mesa do aviso que acabou de nascer nao pisca quando a consulta
// corre no meio da corrida.
(function () {
  var file = makeDb();
  var w = newSid();
  put(file, { sid: w, title: 'Testemunha', cwd: 'C:\\ws\\w9', updatedAt: Date.now() });
  var logs = [];
  var reader = mkReader({ dbFile: file, log: function (m) { logs.push(m); } });
  reader.refresh(1000);
  assert.strictEqual(reader.exists('qoder:' + w), true, 'caso 9: a viva conhecida existe');

  // (a) corrida do aviso vivo: o chat criou a mesa AGORA e a linha ainda nao esta
  // no banco. O primeiro pedido responde true (graca) e os pedidos nos ticks
  // seguintes (antes da proxima consulta) continuam true — a mesa nao pisca.
  var live = newSid();
  assert.strictEqual(reader.exists('qoder:' + live), true, 'caso 9: aviso novo na graca');
  assert.strictEqual(reader.exists('qoder:' + live), true, 'caso 9: re-pergunta na graca');
  // a linha cai no banco antes da proxima consulta: a mesa fica para sempre.
  put(file, { sid: live, title: 'Recem-nascida', cwd: 'C:\\ws\\l9', updatedAt: Date.now() });
  reader.refresh(11000);
  assert.strictEqual(reader.exists('qoder:' + live), true, 'caso 9: linha achada -> vive');
  assert.strictEqual(Object.keys(reader.gone).indexOf(live), -1,
    'caso 9: a que o banco confirmou nao pode estar em gone');
  assert.deepStrictEqual(Object.keys(reader.pending), [],
    'caso 9: a consulta que confirmou a linha tem de esvaziar o pedido pendente');
  ok('caso 9: conversa nascida de aviso vivo nao e evacuada pela corrida do banco');

  // (b) fantasma do arquivo de estado: a mesa voltou do config/room.json mas a
  // linha no banco ja esta excluida (deleted_at). Existe() nao conhece o id: o
  // primeiro pedido e a graca; a consulta boa seguinte da o veredito e a mesa sai.
  var ghost = newSid();
  put(file, { sid: ghost, title: 'Apagada', cwd: 'C:\\ws\\g9', deletedAt: Date.now(),
    updatedAt: Date.now() });
  assert.strictEqual(reader.exists('qoder:' + ghost), true, 'caso 9: fantasma na graca (1)');
  assert.strictEqual(reader.exists('qoder:' + ghost), true, 'caso 9: fantasma na graca (2)');
  reader.refresh(21000);
  assert.strictEqual(reader.exists('qoder:' + ghost), false,
    'caso 9: fantasma de linha excluida vive para sempre — o veredito nao chegou');
  reader.refresh(31000);
  assert.strictEqual(reader.exists('qoder:' + ghost), false, 'caso 9: gone e definitivo');
  assert.strictEqual(reader.exists('qoder:' + w), true, 'caso 9: a viva ao lado nao foi tocada');
  assert.strictEqual(reader.exists('qoder:' + live), true, 'caso 9: a nascida viva tampouco');
  ok('caso 9: mesa restaurada do arquivo para linha excluida sai apos o veredito');

  // (c) a graca nao e gasta por consulta suspeita: o banco "trocado" que volta
  // vazio (guarda do caso 8) nao pode dar veredito de morte a quem ainda espera.
  var waiting = newSid();
  assert.strictEqual(reader.exists('qoder:' + waiting), true, 'caso 9: pedido na espera');
  clearDb(file);
  reader.refresh(41000);   // suspeita: nada e decidido
  assert.strictEqual(reader.exists('qoder:' + waiting), true,
    'caso 9: consulta suspeita nao pode matar quem estava na graca');
  assert.strictEqual(Object.keys(reader.gone).indexOf(waiting), -1,
    'caso 9: suspeita marcou gone: ' + Object.keys(reader.gone).join(','));
  // a consulta boa que traz alguma linha de novo e que da o veredito: sem linha,
  // a espera acaba em gone.
  put(file, { sid: w, title: 'Testemunha', cwd: 'C:\\ws\\w9', updatedAt: Date.now() });
  reader.refresh(51000);
  assert.strictEqual(reader.exists('qoder:' + waiting), false,
    'caso 9: consulta boa sem a linha tem de fechar a graca em gone');
  ok('caso 9: resultado suspeito nao consome a graca; a consulta boa decide');
})();


// -- caso 10 (2026-12-16): viewedAt = o maior `handled_at` da conversa viva
//
// A sala apaga o balao "respondeu" quando o usuario ve a conversa. No Qoder
// isso e o `handled_at` da caixa de entrada: o app marca o item no fim do turno
// (se o usuario esta ali) ou quando ele volta e abre o chat.
(function () {
  var file = makeDb();
  var a = newSid();    // viva, com dois itens tratados e um pendente
  var b = newSid();    // viva, so com item pendente (nao vista ainda)
  var c = newSid();    // viva, sem item nenhum
  var dead = newSid(); // apagada, com item tratado
  [a, b, c].forEach(function (sid) {
    put(file, { sid: sid, title: 'Conversa ' + sid.slice(0, 4), cwd: 'C:\\ws\\v', updatedAt: 1000 });
  });
  put(file, { sid: dead, title: 'Apagada', cwd: 'C:\\ws\\v', deletedAt: 900, updatedAt: 1000 });
  putItem(file, { sid: a, occurredAt: 1000, handledAt: 5000 });
  putItem(file, { sid: a, occurredAt: 2000, handledAt: 9000 });
  putItem(file, { sid: a, occurredAt: 3000 });
  putItem(file, { sid: b, occurredAt: 4000 });
  putItem(file, { sid: dead, occurredAt: 1000, handledAt: 7000 });

  var reader = mkReader({ dbFile: file });
  assert.strictEqual(reader.viewedAt('qoder:' + a), 0, 'caso 10: antes da consulta -> 0');
  reader.refresh(1000);
  assert.strictEqual(reader.viewedAt('qoder:' + a), 9000, 'caso 10: o maior handled_at manda');
  assert.strictEqual(reader.viewedAt('qoder:' + b), 0, 'caso 10: item sem handled_at nao conta');
  assert.strictEqual(reader.viewedAt('qoder:' + c), 0, 'caso 10: conversa sem item -> 0');
  assert.strictEqual(reader.viewedAt('qoder:' + dead), 0, 'caso 10: conversa apagada nao guarda data');
  assert.strictEqual(reader.viewedAt('antigravity:' + a), 0, 'caso 10: outro agente -> 0');
  assert.strictEqual(reader.viewedAt('qoder:'), 0, 'caso 10: id vazio -> 0');
  assert.strictEqual(reader.viewedAt('toString'), 0, 'caso 10: chave herdada nao vira data');

  // o usuario abre a conversa b: o item e tratado e a proxima consulta boa ve
  putItem(file, { sid: b, occurredAt: 5000, handledAt: 12000 });
  reader.refresh(11000);
  assert.strictEqual(reader.viewedAt('qoder:' + b), 12000, 'caso 10: vista depois -> a data nova');
  assert.strictEqual(reader.viewedAt('qoder:' + a), 9000, 'caso 10: a outra nao mudou');

  // a conversa a e apagada: a data sai do Map (quem sai da sala nao precisa dela)
  put(file, { sid: a, title: 'Conversa ' + a.slice(0, 4), cwd: 'C:\\ws\\v', deletedAt: 13000,
    updatedAt: 13000 });
  reader.refresh(21000);
  assert.strictEqual(reader.viewedAt('qoder:' + a), 0, 'caso 10: apagada -> 0');
  assert.strictEqual(reader.viewedAt('qoder:' + b), 12000, 'caso 10: a viva continua');
  ok('caso 10: viewedAt = maior handled_at da conversa viva; 0 sem item, sem tratamento ou apagada');
})();

// -- caso 11: sem a tabela da caixa de entrada, nada mais quebra
//
// Um Qoder novo que nao tenha mais `local_inbox_items` (ou um banco travado na
// hora dela) nao pode derrubar os nomes nem apagar datas ja lidas: a consulta
// das conversas continua e o Map de antes fica valendo.
(function () {
  var file = makeDb();
  var a = newSid();
  put(file, { sid: a, title: 'Primeiro', cwd: 'C:\\ws\\i', updatedAt: 1000 });
  putItem(file, { sid: a, occurredAt: 1000, handledAt: 5000 });
  var logs = [];
  var reader = mkReader({ dbFile: file, log: function (m) { logs.push(m); } });
  reader.refresh(1000);
  assert.strictEqual(reader.viewedAt('qoder:' + a), 5000, 'caso 11: partida');

  var db = new DatabaseSync(file);
  db.exec('drop table local_inbox_items');
  db.close();
  put(file, { sid: a, title: 'Segundo', cwd: 'C:\\ws\\i', updatedAt: 11000 });
  reader.refresh(11000);
  assert.strictEqual(reader.title('qoder:' + a), 'Segundo',
    'caso 11: a consulta das conversas nao pode falhar por causa da caixa de entrada');
  assert.strictEqual(reader.exists('qoder:' + a), true, 'caso 11: a mesa continua na sala');
  assert.strictEqual(reader.viewedAt('qoder:' + a), 5000,
    'caso 11: sem a tabela, a data de antes continua valendo');
  assert.strictEqual(logs.length, 1, 'caso 11: um log explicando: ' + logs.join(' | '));
  assert.ok(/caixa de entrada/.test(logs[0]), 'caso 11: a linha diz onde foi: ' + logs[0]);
  reader.refresh(21000);
  assert.strictEqual(logs.length, 1, 'caso 11: no maximo 1x por minuto');
  ok('caso 11: sem a tabela da caixa de entrada, nomes e datas de antes continuam valendo');
})();


// -------------------- recent e barato: o custo de uma consulta ao vivo fica
// no relatorio da tarefa; aqui o teto da pasta de mentira com folga.
(function () {
  var file = makeDb();
  var now = Date.now();
  for (var i = 0; i < 60; i++) {
    put(file, { sid: newSid(), title: 'Conversa ' + i, cwd: 'C:\\ws\\p' + i,
      updatedAt: now - i * 1000 });
  }
  var reader = mkReader({ dbFile: file, home: mkDir() });
  var started = Date.now();
  var list = reader.recent(now - 30 * 60 * 1000);
  var ms = Date.now() - started;
  assert.strictEqual(list.length, 60, 'recent achou ' + list.length + ' de 60');
  assert.ok(ms < 1000, 'recent levou ' + ms + ' ms em 60 conversas de mentira');
  started = Date.now();
  reader.refresh(1000);
  ms = Date.now() - started;
  assert.strictEqual(reader.title(list[0].id), 'Conversa 0', 'refresh viu as 60');
  assert.ok(ms < 1000, 'refresh levou ' + ms + ' ms em 60 conversas de mentira');
  ok('recent/refresh com 60 conversas de mentira ficam folgados dentro do teto (<1 s)');
})();

// ------- caso 12: side task (janela lateral) marcada e removida no fechamento
//
// O Qoder guarda a janela lateral na mesma tabela, com `session_kind = 'sideChat'`
// e as colunas `side_chat_*` (medido no banco vivo em 2026-12-26: a janela fechada
// desta conversa tem side_chat_closed_at = deleted_at e archived = 1). A sala
// precisa de duas coisas: saber que a mesa e lateral (o prisma no tampo) e tirar a
// mesa quando a janela fecha, mesmo que um build futuro feche sem apagar a linha.
(function () {
  var file = path.join(mkDir(), 'side.sqlite');
  var db = new DatabaseSync(file);
  db.exec('create table chat_sessions (' +
    'session_id text primary key, title text, cwd text,' +
    'archived integer default 0, deleted_at integer, updated_at integer,' +
    "session_kind text default 'standard', side_chat_lifecycle_state text," +
    'side_chat_closed_at integer)');
  db.exec('create table local_inbox_items (' +
    'session_id text, source_session_id text, event_type text,' +
    ' occurred_at integer, handled_at integer)');
  db.close();
  function putSide(row) {
    var w = new DatabaseSync(file);
    try {
      w.prepare('insert into chat_sessions (session_id, title, cwd, archived, deleted_at,' +
        ' updated_at, session_kind, side_chat_lifecycle_state, side_chat_closed_at)' +
        ' values (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(row.sid, row.title || null,
        row.cwd === undefined ? 'C:\\ws\\s' : row.cwd, row.archived || 0,
        row.deletedAt === undefined ? null : row.deletedAt, row.updatedAt,
        row.kind || 'standard', row.lifecycle === undefined ? 'active' : row.lifecycle,
        row.closedAt === undefined ? null : row.closedAt);
    } finally {
      w.close();
    }
  }

  var now = Date.now();
  var std = newSid();
  var open = newSid();
  var byClose = newSid();   // fechada sem apagar a linha: so o closed_at
  var byState = newSid();   // fechada sem closed_at: so o lifecycle_state
  var blank = newSid();     // sideChat sem nenhum dos dois (build que nao preenche)
  putSide({ sid: std, title: 'Normal', updatedAt: now - 1000 });
  putSide({ sid: open, title: 'Lateral', kind: 'sideChat', updatedAt: now - 2000 });
  putSide({ sid: byClose, title: 'Fechou', kind: 'sideChat', closedAt: now - 500,
    updatedAt: now - 3000 });
  putSide({ sid: byState, title: 'Fechada por estado', kind: 'sideChat', lifecycle: 'closed',
    updatedAt: now - 4000 });
  putSide({ sid: blank, title: 'Sem selo', kind: 'sideChat', lifecycle: null,
    updatedAt: now - 5000 });

  var reader = mkReader({ dbFile: file, home: mkDir() });
  var list = reader.recent(now - 30 * 60 * 1000);
  assert.deepStrictEqual(list.map(function (r) { return r.id; }),
    ['qoder:' + std, 'qoder:' + open, 'qoder:' + blank],
    'caso 12: recent -> ' + JSON.stringify(list.map(function (r) { return r.id; })));
  assert.deepStrictEqual(list.map(function (r) { return r.side; }), [false, true, true],
    'caso 12: recent marca a janela lateral');
  ok('caso 12: recent traz o side e deixa de fora a janela lateral ja fechada');

  reader.refresh(now);
  assert.strictEqual(reader.isSide('qoder:' + open), true, 'caso 12: isSide da janela aberta');
  assert.strictEqual(reader.isSide('qoder:' + std), false, 'caso 12: isSide de chat normal');
  assert.strictEqual(reader.isSide('qoder:' + blank), true,
    'caso 12: sideChat sem selo de fechamento continua vivo (NULL nunca e "fechada")');
  assert.strictEqual(reader.isSide('qoder:' + newSid()), false, 'caso 12: id desconhecido -> false');
  assert.strictEqual(reader.isSide('antigravity:' + open), false, 'caso 12: id de outra agente -> false');
  // A mesa que o aviso criou tem a graca de uma consulta (o banco pode estar atrasado
  // para o hook); o veredito de "fechou" vem na consulta boa seguinte.
  assert.strictEqual(reader.exists('qoder:' + byClose), true, 'caso 12: graca de uma consulta');
  assert.strictEqual(reader.exists('qoder:' + byState), true, 'caso 12: graca de uma consulta');
  reader.refresh(now + 20000);
  assert.strictEqual(reader.exists('qoder:' + byClose), false,
    'caso 12: a janela fechada sem apagar a linha sai da sala');
  assert.strictEqual(reader.exists('qoder:' + byState), false,
    'caso 12: o lifecycle_state fechado tambem tira a mesa');
  assert.strictEqual(reader.exists('qoder:' + open), true, 'caso 12: a janela aberta fica');
  ok('caso 12: isSide e lookup de Map, e fechar a janela lateral tira a mesa da sala');

  // O banco de build velho (caso 6, sem nenhuma das colunas) nao pode quebrar: a
  // consulta continua a de antes e nada vira side.
  var plain = makeDb();
  var old = newSid();
  put(plain, { sid: old, title: 'Velho', cwd: 'C:\\ws\\v', updatedAt: now - 1000 });
  var oldReader = mkReader({ dbFile: plain, home: mkDir() });
  oldReader.refresh(now);
  assert.strictEqual(oldReader.title('qoder:' + old), 'Velho',
    'caso 12: schema sem as colunas nao derruba a consulta');
  assert.strictEqual(oldReader.isSide('qoder:' + old), false, 'caso 12: sem coluna, nada e side');
  assert.deepStrictEqual(oldReader.recent(now - 3600000).map(function (r) { return r.side; }),
    [false], 'caso 12: recent sem coluna -> side false');
  ok('caso 12: banco sem as colunas de side chat segue lendo como antes');
})();

// ------- caso 13: a mesa nasce do aviso vivo e o prisma tem de vir com ela
//
// O hook chega na hora e a consulta boa ao banco so dez segundos depois
// (`REFRESH_MS`): medida em 2026-12-27, a side task recem-aberta entrava na sala sem
// o prisma e o cartao aparecia "por magia" ja com o boneco sentado. Quando o cache nao
// conhece o id, `isSide` pergunta a linha pela chave primaria numa consulta so e guarda
// a resposta ate a consulta boa seguinte (que reescreve o mapa inteiro).
(function () {
  var file = path.join(mkDir(), 'birth.sqlite');
  var db = new DatabaseSync(file);
  db.exec('create table chat_sessions (' +
    'session_id text primary key, title text, cwd text,' +
    'archived integer default 0, deleted_at integer, updated_at integer,' +
    "session_kind text default 'standard')");
  db.close();
  function putKind(row) {
    var w = new DatabaseSync(file);
    try {
      w.prepare('insert into chat_sessions (session_id, title, cwd, archived, deleted_at,' +
        ' updated_at, session_kind) values (?, ?, ?, 0, null, ?, ?)')
        .run(row.sid, row.title, row.cwd || 'C:\\ws\\b', Date.now() - 1000, row.kind);
    } finally {
      w.close();
    }
  }
  var std = newSid();
  var side = newSid();
  putKind({ sid: std, title: 'Normal', kind: 'standard' });
  putKind({ sid: side, title: 'Lateral', kind: 'sideChat' });

  var reader = mkReader({ dbFile: file, home: mkDir() });
  assert.strictEqual(reader.isSide('qoder:' + side), true,
    'caso 13: a mesa nascida do aviso ja entra com o prisma');
  assert.strictEqual(reader.isSide('qoder:' + std), false,
    'caso 13: chat normal nao ganha prisma');
  assert.strictEqual(reader.isSide('qoder:' + newSid()), false,
    'caso 13: id sem linha nenhuma nao ganha prisma');
  assert.strictEqual(reader.isSide('antigravity:' + side), false,
    'caso 13: id de outra agente nao e do banco do Qoder');
  ok('caso 13: isSide consulta a linha na hora quando o cache ainda nao conhece o id');

  // A consulta boa seguinte refaz o mapa e a resposta pontual e esquecida: uma janela
  // que virou lateral depois do nascimento ainda pega o prisma no tick.
  var late = newSid();
  assert.strictEqual(reader.isSide('qoder:' + late), false, 'caso 13: ainda sem linha -> false');
  putKind({ sid: late, title: 'ATrasada', kind: 'sideChat' });
  reader.refresh(Date.now() + 20000);
  assert.strictEqual(reader.isSide('qoder:' + late), true,
    'caso 13: a linha que chegou depois e vista pela consulta boa');

  // Schema velho (sem `session_kind`) e banco ausente nao podem lancar nem marcar nada.
  var plain = makeDb();
  var old = newSid();
  put(plain, { sid: old, title: 'Velho', cwd: 'C:\\ws\\v', updatedAt: Date.now() - 1000 });
  var oldReader = mkReader({ dbFile: plain, home: mkDir() });
  assert.strictEqual(oldReader.isSide('qoder:' + old), false,
    'caso 13: schema sem a coluna nao marca nem quebra');
  var ghost = mkReader({ dbFile: path.join(mkDir(), 'nao-existe.sqlite'), home: mkDir() });
  assert.strictEqual(ghost.isSide('qoder:' + newSid()), false,
    'caso 13: banco ausente continua fail-open');
  ok('caso 13: a consulta pontual respeita o schema velho e o banco ausente');
})();

// ------- caso 14: a aba fechada some do mapa de abas do proprio app
//
// Medido no app vivo em 2026-12-28: o Qoder grava no Session Storage (LevelDB do
// Chromium) a chave `map-64-qoder:chat-session-side-chat-tabs:v1:primary` com o mapa das
// janelas laterais abertas, em UTF-16LE —
// {"version":1,"sessions":{"<dono>":{"tabs":[{"id":"sidechat-3","kind":"sidechat",
// "ordinal":1,"resourceId":"<session_id>"}],"activeTabId":"sidechat-3"}}}. O banco nao
// registra o fechamento de jeito nenhum (as 37 colunas de chat_sessions sao identicas
// entre uma janela aberta e tres fechadas), e o mapa reflete o estado de agora: lido do
// `000084.ldb` comprimido, ele traz exatamente a aba que esta aberta nesta hora.
//
// O tempo entre o clique e a regravacao da chave AINDA NAO ESTA MEDIDO — a leitura que
// parecia provar "menos de 2 s" coincidiu com um `Delete type=0 #81` do proprio LevelDB
// (23:55:24 no LOG dele), que e o flush apagando o `.log`, nao a aba fechando. Por isso os
// fixtures daqui gravam os DOIS formatos de verdade (`.log` = Write-Ahead Log, `.ldb` =
// table com bloco snappy e chave de prefixo compartilhado) e cobrem a idade: com o mapa
// lido, a janela sem aba sai; sem mapa lido (app recem-iniciado, build que nao usa a
// chave, pasta ausente) nenhuma mesa sai — a regra do silencio continua mandando.
(function () {
  var file = path.join(mkDir(), 'tabs.sqlite');
  var db = new DatabaseSync(file);
  db.exec('create table chat_sessions (' +
    'session_id text primary key, title text, cwd text,' +
    'archived integer default 0, deleted_at integer, updated_at integer,' +
    "session_kind text default 'standard', side_chat_lifecycle_state text," +
    'side_chat_closed_at integer)');
  db.exec('create table local_inbox_items (' +
    'session_id text, source_session_id text, event_type text,' +
    ' occurred_at integer, handled_at integer)');
  db.close();
  function putTab(row) {
    var w = new DatabaseSync(file);
    try {
      w.prepare('insert into chat_sessions (session_id, title, cwd, archived, deleted_at,' +
        ' updated_at, session_kind, side_chat_lifecycle_state, side_chat_closed_at)' +
        ' values (?, ?, ?, 0, null, ?, ?, ?, null)')
        .run(row.sid, row.title, 'C:\\ws\\t', row.updatedAt, row.kind, 'active');
    } finally {
      w.close();
    }
  }

  var now = Date.now();
  var owner = newSid();
  var viva = newSid();
  var morta = newSid();
  var std = newSid();
  putTab({ sid: owner, title: 'Dono', kind: 'standard', updatedAt: now - 1000 });
  putTab({ sid: viva, title: 'Com aba', kind: 'sideChat', updatedAt: now - 2000 });
  putTab({ sid: morta, title: 'Sem aba', kind: 'sideChat', updatedAt: now - 3000 });
  putTab({ sid: std, title: 'Normal', kind: 'standard', updatedAt: now - 4000 });

  function tabsRecord(tabs, who) {
    var sessions = {};
    sessions[who || owner] = { tabs: tabs, activeTabId: 'sidechat-1', workspaceVisible: true };
    return JSON.stringify({ version: 1, sessions: sessions });
  }

  // ------- bytes de verdade do LevelDB, nao texto solto -------
  //
  // Medido no `000084.ldb` da maquina em 2026-12-28: o registro mora na chave
  // `map-64-qoder:chat-session-side-chat-tabs:v1:primary` (com o sufixo de 8 bytes que o
  // LevelDB poe em toda chave interna), o valor e UTF-16LE, a chave da segunda entrada do
  // bloco e **compartilhada** com a primeira, e no `.ldb` todo bloco vai comprimido. Um
  // fixture que escrevesse o JSON cru no arquivo testaria um formato que nao existe.
  var TABKEY = 'map-64-qoder:chat-session-side-chat-tabs:v1:primary';
  var WALKEY = Buffer.from(TABKEY, 'latin1');

  function vint(n) {
    var out = [];
    for (;;) {
      var b = n & 127;
      n = Math.floor(n / 128);
      if (n) out.push(b | 128);
      else { out.push(b); break; }
    }
    return Buffer.from(out);
  }

  // `type` 1 = valor, 0 = apagamento: no `.ldb` o tipo mora no oitavo byte da chave interna
  // e e o que diz que a chave foi APAGADA (medido no `000089.ldb` da maquina: as tres chaves
  // do mapa com valor de zero bytes e tipo 0 depois que ele fechou a aba).
  function internalKey(key, type) {
    var tail = [type === 0 ? 0 : 1, 0, 0, 0, 0, 0, 0, 0];
    return Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from(tail)]);
  }

  // Escreve no formato do LevelDB de verdade, medido no `.log` vivo do app: bloco de 32 KiB
  // com [crc(4)][comprimento(2)][tipo(1)] e payload = lote de cabecalho FIXO [sequencia(8)]
  // [contagem(4)] — nao varint — seguido de [tipo][varint chave][chave][varint valor][valor]
  // por entrada. O bit 0 do tipo do registro diz put (1) ou apagamento (0), e o apagamento
  // nao tem valor.
  function walEntries(records) {
    var body = [Buffer.alloc(12)];
    body[0].writeUInt32LE(7, 0);                  // sequencia do lote (fixed64)
    body[0].writeUInt32LE(records.length, 8);     // contagem de entradas (fixed32)
    records.forEach(function (r) {
      body.push(Buffer.from([r.del ? 0 : 1]));
      body.push(vint(r.key.length), r.key);
      if (!r.del) body.push(vint(r.val.length), r.val);
    });
    return Buffer.concat(body);
  }

  function walFile(records) {
    var batch = walEntries(records);
    var head = Buffer.alloc(7);
    head.writeUInt16LE(batch.length, 4);              // o crc ocupa os 4 primeiros bytes
    head[6] = 1;                                   // 1 = registro inteiro
    return Buffer.concat([head, batch, Buffer.alloc(32768 - 7 - batch.length)]);
  }

  // Registro grande demais para caber num bloco: o LevelDB parte em 2 (primeiro, ocupando
  // o bloco inteiro), 3 (meio) e 4 (ultimo). Um mapa de abas de uma janela com muitas abas
  // chega a esse tamanho, e o leitor que so aceita tipo 1 fica cego justo ai.
  function walFileSplit(records, chunkSize) {
    var batch = walEntries(records);
    var out = Buffer.alloc(0);
    var at = 0;
    while (at < batch.length) {
      var room = 32768 - 7 - (out.length % 32768 === 0 ? 0 : out.length % 32768);
      if (room < 7) { out = Buffer.concat([out, Buffer.alloc(32768 - (out.length % 32768))]); room = 32761; }
      var n = Math.min(room, chunkSize || room, batch.length - at);
      var head = Buffer.alloc(7);
      head.writeUInt16LE(n, 4);              // comprimento depois do crc
      var last = at + n >= batch.length;
      head[6] = batch.length <= n ? 1 : (at === 0 ? 2 : (last ? 4 : 3));
      out = Buffer.concat([out, head, batch.slice(at, at + n)]);
      at += n;
      if (at < batch.length && out.length % 32768 !== 0) {
        out = Buffer.concat([out, Buffer.alloc(32768 - (out.length % 32768))]);
      }
    }
    return out;
  }

  // Snappy no subconjunto de literais (comprimento + literais): stream valido, sem
  // copia — e assim que o fixture exercita o decodificador sem precisar comprimir.
  function snappyLiterals(buf) {
    var out = [vint(buf.length)];
    var n = buf.length;
    if (n < 61) out.push(Buffer.from([(n - 1) << 2]));
    else if (n < 256) out.push(Buffer.from([60 << 2]), Buffer.from([n - 1]));
    else out.push(Buffer.from([61 << 2]), Buffer.from([n - 1, (n - 1) >> 8]));
    out.push(buf);
    return Buffer.concat(out);
  }

  function blockTrailer(type) {
    var t = Buffer.alloc(5);
    t[0] = type;
    return t;
  }

  // Table `.ldb`: blocos de dados, metaindex vazio, index com as alcas, rodape de 48.
  // `opts.share` emite uma entrada extra reutilizando o prefixo da chave, que e o shape
  // exato do arquivo da maquina. `opts.compress` poe os blocos em snappy (tipo 1).
  function sstFile(records, opts) {
    opts = opts || {};
    var type = opts.compress ? 1 : 0;
    var blocks = [], buf = Buffer.alloc(0), index = [];
    records.forEach(function (r) {
      var entry = Buffer.concat([vint(0), vint(r.key.length), vint(r.val.length), r.key, r.val]);
      if (opts.share) {
        entry = Buffer.concat([entry, vint(r.key.length), vint(0), vint(r.val.length), r.val]);
      }
      blocks.push(Buffer.concat([entry, blockTrailer(type)]));
    });
    var off = 0;
    blocks.forEach(function (b, i) {
      var body = type === 1 ? snappyLiterals(b.slice(0, b.length - 5)) : b.slice(0, b.length - 5);
      var framed = Buffer.concat([body, blockTrailer(type)]);
      var handle = Buffer.concat([vint(off), vint(body.length)]);
      index.push(Buffer.concat([vint(i ? records[i - 1].key.length : 0),
        vint(i ? 0 : records[i].key.length), vint(handle.length),
        i ? Buffer.from([]) : Buffer.from(records[i].key), handle]));
      buf = Buffer.concat([buf, framed]);
      off += framed.length;
    });
    var meta = blockTrailer(0);
    var idx = Buffer.concat(index);
    // O index fica sem comprimir (tipo 0): o que o arquivo da maquina tem comprimido sao
    // os blocos de dados, e e isso que o `opts.compress` exercita.
    var idxFramed = Buffer.concat([idx, blockTrailer(0)]);
    var handles = Buffer.concat([vint(off), vint(meta.length - 5),
      vint(off + meta.length), vint(idx.length)]);
    var footer = Buffer.concat([handles, Buffer.alloc(40 - handles.length),
      Buffer.from('dblevedb', 'latin1')]);
    return Buffer.concat([buf, meta, idxFramed, footer]);
  }

  function tabEntry(text, head, key) {
    var val = Buffer.from(text, 'utf16le');
    if (head) val = Buffer.concat([Buffer.from(head), val]);
    return { key: internalKey(key || TABKEY), val: val };
  }

  // No `.log` a chave e a nua (sem os 8 bytes internos que so a table carrega); no `.ldb` e
  // a interna. Os dois precisa cair na mesma chave senao o registro mais novo nao anula o
  // mais velho entre os formatos.
  function walTabEntry(text, head, key) {
    var val = Buffer.from(text, 'utf16le');
    if (head) val = Buffer.concat([Buffer.from(head), val]);
    return { key: Buffer.from(key || TABKEY, 'latin1'), val: val };
  }

  // O LevelDB nao alinha o valor: um prefixo de 1 byte poe o UTF-16 em offset impar.
  function writeTabFile(dir, name, text, head) {
    fs.writeFileSync(path.join(dir, name), walFile([walTabEntry(text, head)]));
  }

  var ss = mkDir();
  writeTabFile(ss, '000001.log',
    tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', ordinal: 1, resourceId: viva }]), [7]);
  var reader = mkReader({ dbFile: file, home: mkDir(), tabDir: ss });
  var started = Date.now();
  reader.refresh(now);
  assert.ok(Date.now() - started < 1000, 'caso 14: a varredura de abas tem de ser barata');
  assert.strictEqual(reader.exists('qoder:' + viva), true,
    'caso 14: a janela com aba aberta fica na sala');
  assert.strictEqual(reader.exists('qoder:' + morta), false,
    'caso 14: a janela sem aba na lista sai da sala na hora');
  assert.strictEqual(reader.exists('qoder:' + std), true,
    'caso 14: chat normal nunca sai por causa do mapa de abas');
  ok('caso 14: o mapa de abas do Session Storage tira da mesa a janela fechada');

  // Sem registro nenhum na pasta, ou pasta que nao existe: nada sai (o app pode ter
  // acabado de subir e ainda nao ter escrito a chave).
  var blind = mkReader({ dbFile: file, home: mkDir(), tabDir: mkDir() });
  blind.refresh(now);
  assert.strictEqual(blind.exists('qoder:' + morta), true,
    'caso 14: pasta sem registro nao apaga mesa lateral');
  var goneDir = mkReader({ dbFile: file, home: mkDir(), tabDir: path.join(mkDir(), 'nada') });
  goneDir.refresh(now);
  assert.strictEqual(goneDir.exists('qoder:' + morta), true,
    'caso 14: pasta ausente continua fail-open');
  ok('caso 14: sem mapa de abas lido o leitor nao apaga mesa nenhuma');

  // Duas janelas (duas chaves) somam; um `.ldb` comprimido e com a chave compartilhada
  // conta tanto quanto um `.log`; e arquivo truncado no meio do lote nao lanca.
  var both = mkDir();
  writeTabFile(both, '000001.log',
    tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', resourceId: viva }]));
  fs.writeFileSync(path.join(both, '000002.ldb'),
    sstFile([tabEntry(tabsRecord([{ id: morta, kind: 'sidechat' }], viva), null,
      TABKEY.replace(':primary', ':janela2'))],
      { compress: true, share: true }));
  fs.writeFileSync(path.join(both, '000003.log'),
    walFile([walTabEntry(tabsRecord([{ id: 'sidechat-9', kind: 'sidechat', resourceId: std }]))])
      .slice(0, 26));
  var union = mkReader({ dbFile: file, home: mkDir(), tabDir: both });
  union.refresh(now);
  assert.strictEqual(union.exists('qoder:' + viva), true, 'caso 14: aba no registro 1 fica');
  assert.strictEqual(union.exists('qoder:' + morta), true,
    'caso 14: aba na chave de outra janela, lida de um bloco snappy com prefixo compartilhado, fica');
  assert.strictEqual(union.tabsRead, true, 'caso 14: o mapa foi lido');
  ok('caso 14: cada janela soma no mapa, o `.ldb` comprimido vale e o registro truncado nao derruba a leitura');

  // Idade: `.ldb` mais velho ainda lista a janela, `.log` mais novo ja nao lista. Somar os
  // dois (como a primeira versao fazia) deixaria a mesa na tela para sempre — o veredito e
  // do registro mais novo da mesma chave, como no LevelDB.
  var aged = mkDir();
  fs.writeFileSync(path.join(aged, '000010.ldb'),
    sstFile([tabEntry(tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', resourceId: morta }]))],
      { compress: true }));
  fs.writeFileSync(path.join(aged, '000011.log'),
    walFile([walTabEntry(tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', resourceId: morta }]))]));
  var older = mkReader({ dbFile: file, home: mkDir(), tabDir: aged });
  older.refresh(now);
  assert.strictEqual(older.exists('qoder:' + morta), true, 'caso 14: com a janela aberta a mesa fica');
  fs.writeFileSync(path.join(aged, '000011.log'), walFile([walTabEntry(tabsRecord([]))]));
  older.refresh(now + 5000);
  assert.strictEqual(older.exists('qoder:' + morta), false,
    'caso 14: o registro novo da mesma chave manda, o velho sumido nao reaviva a aba');
  assert.strictEqual(older.exists('qoder:' + viva), false,
    'caso 14: mesa lateral sem aba no mapa novo sai, mesmo com a linha viva no banco');
  assert.strictEqual(older.exists('qoder:' + std), true, 'caso 14: e o chat normal continua');
  ok('caso 14: `.ldb` velho nao reaviva aba que o `.log` novo ja nao tem');

  // Apagamento da chave E o sinal do fechar: medido na maquina em 2026-12-28, depois que o
  // Yury fechou a aba o `000089.ldb` (saida de compactacao) ficou com as tres chaves do mapa
  // em valor de zero bytes e tipo 0, e nenhuma escrita nova. Ignorar apagamento deixaria o
  // leitor cego para sempre depois de cada compactacao, exatamente quando o sinal e preciso.
  var del = mkDir();
  fs.writeFileSync(path.join(del, '000001.ldb'), sstFile([
    tabEntry(tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', resourceId: viva }]))
  ], { compress: true }));
  var delReader = mkReader({ dbFile: file, home: mkDir(), tabDir: del });
  delReader.refresh(now);
  assert.strictEqual(delReader.exists('qoder:' + viva), true, 'caso 14: com a chave escrita a mesa fica');
  fs.writeFileSync(path.join(del, '000002.log'),
    walFile([{ key: WALKEY, val: Buffer.alloc(0), del: true }]));
  delReader.refresh(now + 5000);
  assert.strictEqual(delReader.tabsRead, true, 'caso 14: apagamento e mapa lido sim');
  assert.strictEqual(delReader.exists('qoder:' + viva), false,
    'caso 14: a chave apagada (ultima aba lateral fechada) libera a mesa');
  assert.strictEqual(delReader.exists('qoder:' + std), true,
    'caso 14: apagar o mapa nunca toca em chat normal');
  ok('caso 14: chave apagada no Session Storage esvazia a mesa lateral');

  // O numero do arquivo nao e a idade entre formatos: na maquina o `.log` vivo e #90 e a
  // table recém-flushada e #91, com conteudo mais velho. A ultima palavra e do `.log`.
  fs.rmSync(path.join(del, '000002.log'));
  fs.writeFileSync(path.join(del, '000003.log'),
    walFile([walTabEntry(tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', resourceId: viva }]))]));
  delReader.refresh(now + 10000);
  assert.strictEqual(delReader.exists('qoder:' + viva), true,
    'caso 14: escrita nova no `.log` manda sobre a table mais nova que ela');
  fs.writeFileSync(path.join(del, '000009.ldb'), sstFile([
    { key: internalKey(TABKEY, 0), val: Buffer.alloc(0) }
  ]));
  delReader.refresh(now + 15000);
  assert.strictEqual(delReader.exists('qoder:' + viva), true,
    'caso 14: `.ldb` com numero maior nao vence o `.log` vivo');
  ok('caso 14: o `.log` atual manda sobre `.ldb` de numero maior');

  // Mapa maior que um bloco de 32 KiB: o LevelDB parte o registro em 2/3/4 e o valor so
  // existe depois de remountar os pedacos. Um leitor que so aceita tipo 1 nao ve nada aqui.
  var muitos = [];
  for (var m = 0; m < 900; m++) {
    muitos.push({ id: 'sidechat-' + m, kind: 'sidechat', ordinal: m, resourceId: m === 899 ? viva : 'lixo' });
  }
  var split = mkDir();
  var big = tabsRecord(muitos);
  assert.ok(big.length > 40000, 'caso 14: o fixture grande precisa passar de um bloco');
  fs.writeFileSync(path.join(split, '000001.log'),
    walFileSplit([walTabEntry(big)], 32761));
  var splitReader = mkReader({ dbFile: file, home: mkDir(), tabDir: split });
  splitReader.refresh(now);
  assert.strictEqual(splitReader.tabsRead, true, 'caso 14: registro fragmentado tem de ser lido');
  assert.strictEqual(splitReader.exists('qoder:' + viva), true,
    'caso 14: a aba do registro partido conta como aberta');
  fs.writeFileSync(path.join(split, '000002.log'), walFileSplit([
    { key: Buffer.from('namespace-lixo', 'latin1'), val: Buffer.alloc(30000, 7) },
    { key: WALKEY, val: Buffer.alloc(0), del: true }
  ], 32761));
  splitReader.refresh(now + 5000);
  assert.strictEqual(splitReader.exists('qoder:' + viva), false,
    'caso 14: apagamento em registro partido tambem libera a mesa');
  ok('caso 14: registro do WAL partido em varios blocos e remontado');

  // Fechar a segunda aba reescreve/apaga o arquivo: no tick seguinte (2 s, nao os 10 s
  // da consulta ao banco) a mesa sai.
  writeTabFile(both, '000001.log', tabsRecord([]));
  fs.rmSync(path.join(both, '000002.ldb'));
  union.refresh(now + 11000);
  assert.strictEqual(union.exists('qoder:' + viva), false,
    'caso 14: a aba fechada (registro reescrito vazio) sai no tick de 2 s');
  assert.strictEqual(union.exists('qoder:' + morta), false,
    'caso 14: o arquivo que sumiu tambem libera a mesa');
  assert.strictEqual(union.exists('qoder:' + std), true, 'caso 14: o chat normal fica');
  ok('caso 14: reabrir o mapa sem a janela libera a mesa no tick seguinte');

  // Mapa parado no tempo nao e prova de aba fechada. A store muda de numero a cada flush e
  // uma compactacao pode deixar a chave fora do alcance: se o ultimo mapa conhecido continua
  // valendo para sempre, uma janela lateral RECEM-ABERTA cai no tick seguinte — pior que o
  // defeito original. Velho demais, o veredito volta para o relogio de silencio da sala.
  var velhaDir = mkDir();
  writeTabFile(velhaDir, '000001.log',
    tabsRecord([{ id: 'sidechat-1', kind: 'sidechat', ordinal: 1, resourceId: viva }]));
  var velha = mkReader({ dbFile: file, home: mkDir(), tabDir: velhaDir });
  velha.refresh(now);
  assert.strictEqual(velha.exists('qoder:' + viva), true, 'caso 15: com a aba aberta a mesa fica');
  fs.rmSync(path.join(velhaDir, '000001.log'));
  writeTabFile(velhaDir, '000002.log', tabsRecord([]));
  velha.refresh(now + 5000);
  assert.strictEqual(velha.exists('qoder:' + viva), false,
    'caso 15: mapa fresco sem a aba expulsa a mesa');
  velha.tabsAt = Date.now() - 121000;   // dois minutos sem um registro lido
  fs.rmSync(path.join(velhaDir, '000002.log'));
  velha.refresh(now + 10000);
  assert.strictEqual(velha.exists('qoder:' + viva), true,
    'caso 15: mapa velho demais falha aberto em vez de expulsar');
  writeTabFile(velhaDir, '000003.log', tabsRecord([]));
  velha.refresh(now + 15000);
  assert.strictEqual(velha.exists('qoder:' + viva), false,
    'caso 15: a varredura que volta reassume o veredito na hora');
  ok('caso 15: mapa de abas parado no tempo nao expulsa mesa lateral');
})();


readers.forEach(function (reader) {
  reader.close();
});

dirs.forEach(function (dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    console.log('aviso: sobrou a pasta de mentira ' + dir + ' (' + error.message + ')');
  }
});

console.log('\ncheck-qoder: ' + cases + ' casos ok');
