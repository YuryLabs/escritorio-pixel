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
