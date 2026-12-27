'use strict';

// Confere o leitor do Antigravity (lib/antigravity.js) contra pastas de mentira
// em os.tmpdir(): o nome do chat (arquivo de anotacoes), o trabalho em segundo
// plano (a DATA dos arquivos), a conversa apagada, a recusa de id que nao e um
// uuid, o nome reaproveitado e a volta ao reinicio (recent).
//
// Cada bloco tem o SEU home de mentira: `recent` varre tudo que existe, entao
// dividir um so home faria um caso enxergar as conversas do outro. O ~/.gemini
// de verdade nunca e lido nem escrito: todo teste passa o `home` a mao.
// Uso: node tools/check-antigravity.js

var fs = require('fs');
var os = require('os');
var path = require('path');
var assert = require('assert');

var ag = require(path.join(__dirname, '..', 'lib', 'antigravity'));
var Antigravity = ag.Antigravity;
var parse = ag.parse;
var LIVE_MS = ag.LIVE_MS;

var homes = [];
var cases = 0;

function ok(name) {
  cases++;
  console.log('ok  ' + name);
}

function mkHome() {
  homes.push(fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-ag-')));
  return homes[homes.length - 1];
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// Envelhecer um arquivo: a escrita vai para tras da janela de LIVE_MS.
function age(file, ms) {
  var when = new Date(Date.now() - ms);
  fs.utimesSync(file, when, when);
  return when;
}

function setWhen(file, when) {
  fs.utimesSync(file, when, when);
}

function stamp(file) {
  return fs.statSync(file).mtimeMs;
}

// uuid de mentira no mesmo formato do Antigravity (8-4-4-4-12).
var seq = 0;
function newUuid() {
  seq++;
  var head = ('0000000' + seq.toString(16)).slice(-8);
  return head + '-1111-2222-3333-444455556666';
}

// Monta a pasta de uma conversa num home: brain/<uuid>/.system_generated/{logs,
// steps,tasks} e, se houver titulo, annotations/<uuid>.pbtxt.
function convo(home, surface, titleText) {
  var uuid = newUuid();
  var root = path.join(home, '.gemini', surface);
  var sys = path.join(root, 'brain', uuid, '.system_generated');
  ['logs', 'steps', 'tasks'].forEach(function (name) {
    fs.mkdirSync(path.join(sys, name), { recursive: true });
  });
  var notes = path.join(root, 'annotations', uuid + '.pbtxt');
  if (titleText !== undefined) {
    write(notes, 'title:"' + titleText + '" last_user_view_time:{seconds:1}\n');
  }
  return {
    uuid: uuid,
    id: 'antigravity:' + uuid,
    sys: sys,
    notes: notes,
    brain: path.join(root, 'brain', uuid)
  };
}

// ------------------------------------------------------------ exportacao

assert.deepStrictEqual(Object.keys(ag).sort(), ['Antigravity', 'LIVE_MS', 'parse']);
assert.strictEqual(typeof Antigravity, 'function');
assert.strictEqual(LIVE_MS, 20000, 'LIVE_MS e a janela de 20 s do plano');
['note', 'title', 'activity', 'exists', 'recent', 'isSide'].forEach(function (name) {
  assert.strictEqual(typeof Antigravity.prototype[name], 'function', 'metodo ' + name);
});
// O Watcher do Clawd saiu, e nada aqui pode ligar um relogio proprio: quem chama
// e o tick da sala. Se algum destes voltar, o modulo virou dono de timer.
assert.strictEqual(ag.Watcher, undefined, 'o Watcher do Clawd ainda esta exportado');
['start', 'stop', 'scan', 'forget'].forEach(function (name) {
  assert.strictEqual(Antigravity.prototype[name], undefined, name + ' nao faz parte da interface');
});
ok('o modulo exporta { Antigravity, parse, LIVE_MS } com os seis metodos e nenhum timer');

// ------------------------------------------------- caso 4: id que nao e uuid

(function () {
  var home = mkHome();
  var reader = new Antigravity({ home: home });
  var hostile = [
    'qoder:' + newUuid(), '', 'antigravity:', 'antigravity:antigravity:',
    'antigravity:..', 'antigravity:...', 'antigravity:../..',
    'antigravity:../../evil', 'antigravity:' + newUuid() + '/../..',
    'antigravity:' + newUuid() + '\\..', 'antigravity:not-a-uuid',
    'antigravity:' + new Array(60).join('a'),
    'antigravity:65123d0f-9a6b-4248-a9a3-bd1165f5e9d?',
    'antigravity:65123d0f 9a6b 4248 a9a3 bd1165f5e9db',
    // Misturas de hex/tracos que o leitor antigo (20 a 40 letras soltas) aceitava e
    // o hook nunca aceitou: NAO sao uuid 8-4-4-4-12 de verdade. O leitor apertou na
    // mesma regra do hooks/escritorio-hook.js — estes casos dao dente a mudanca.
    'antigravity:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa',      // calda com 10
    'antigravity:aaaa-bbbb-cccc-dddd-eeee',                // 5 grupos de 4
    'antigravity:65123d0f-9a6b-4248-a9a3-bd1165f5e9dd0',   // calda com 13
    'antigravity:0123456789abcdef0123',                    // 20 letras nuas
    null, undefined, 42, {}, [], ['antigravity:', 'x']
  ];
  hostile.forEach(function (id) {
    assert.strictEqual(parse(id), '', 'caso 4: parse aceitou ' + id);
    reader.note(id); // nao pode lancar
    assert.strictEqual(reader.title(id), '', 'caso 4: title de ' + id);
    assert.strictEqual(reader.activity(id), null, 'caso 4: activity de ' + id);
    assert.strictEqual(reader.exists(id), false, 'caso 4: exists de ' + id);
  });

  // uuid bem-formado, mas conversa que nao existe no disco: recusado igual
  var ghost = new Antigravity({ home: home });
  var missing = convo(home, 'antigravity', 'Fantasma');
  fs.rmSync(missing.brain, { recursive: true, force: true });
  ghost.note(missing.id);
  assert.strictEqual(ghost.title(missing.id), '', 'caso 4: uuid sem pasta -> sem nome');
  assert.strictEqual(ghost.activity(missing.id), null, 'caso 4: uuid sem pasta -> sem atividade');
  assert.strictEqual(ghost.exists(missing.id), false, 'caso 4: uuid sem pasta -> nao existe');
  ok('caso 4: id com "..", "/", "\\", letra ou sem pasta -> \'\', null, false, sem lancar');
})();

// ------------------------------------------- caso 1: o nome vem da anotacao

(function () {
  var home = mkHome();
  var reader = new Antigravity({ home: home });

  // aspas escapadas do formato protobuf
  var quoted = convo(home, 'antigravity', 'Render do vídeo \\"portao\\" 22h');
  reader.note(quoted.id);
  assert.strictEqual(reader.title(quoted.id), 'Render do vídeo "portao" 22h', 'caso 1: aspas escapadas');

  // \\uXXXX vira letra, e a quebra de linha nao deixa o nome saltar na mesa
  var accents = convo(home, 'antigravity', 'Gera\\u00e7\\u00e3o de V\\u00eddeos\\nCurtos');
  reader.note(accents.id);
  assert.strictEqual(reader.title(accents.id), 'Geração de Vídeos Curtos', 'caso 1: escapes \\u e \\n');

  // sem anotacao nenhuma
  var blank = convo(home, 'antigravity');
  reader.note(blank.id);
  assert.strictEqual(reader.title(blank.id), '', 'caso 1: sem anotacao -> \'\'');

  // anotacao sem o campo title
  var noField = convo(home, 'antigravity');
  write(noField.notes, 'last_user_view_time:{seconds:1}\n');
  reader.note(noField.id);
  assert.strictEqual(reader.title(noField.id), '', 'caso 1: anotacao sem o campo title -> \'\'');

  // nome muito grande nao cabe na mesa
  var long = convo(home, 'antigravity', new Array(200).join('x'));
  reader.note(long.id);
  assert.strictEqual(reader.title(long.id).length, 120, 'caso 1: TITLE_MAX corta em 120');

  // a superficie da CLI e a da IDE tambem valhem
  var cli = convo(home, 'antigravity-cli', 'Conversa da CLI');
  reader.note(cli.id);
  assert.strictEqual(reader.title(cli.id), 'Conversa da CLI', 'caso 1: superficie antigravity-cli');
  assert.strictEqual(reader.exists(cli.id), true, 'caso 1: a CLI e uma conversa de verdade');
  var ide = convo(home, 'antigravity-ide', 'Conversa da IDE');
  reader.note(ide.id);
  assert.strictEqual(reader.title(ide.id), 'Conversa da IDE', 'caso 1: superficie antigravity-ide');

  ok('caso 1: title lido do annotations/<uuid>.pbtxt nas tres superficies, \'\' sem anotacao');
})();

// ------------------------------- o id pode chegar grande ou sem os tracos

(function () {
  var home = mkHome();
  var c = convo(home, 'antigravity', 'Caixa alta');
  var reader = new Antigravity({ home: home });
  var upper = 'antigravity:' + c.uuid.toUpperCase();
  var bare = 'antigravity:' + c.uuid.replace(/-/g, '').toUpperCase();
  assert.strictEqual(parse(upper), c.uuid, 'normalizacao: uuid em maiusculo');
  assert.strictEqual(parse(bare), c.uuid, 'normalizacao: 32 letras sem traco');
  reader.note(upper);
  assert.strictEqual(reader.title(c.id), 'Caixa alta', 'o uuid grande acha a mesma pasta');
  assert.strictEqual(reader.exists(upper), true, 'exists com o uuid grande');
  assert.strictEqual(reader.exists(bare), true, 'exists com o uuid sem tracos');
  ok('o uuid grande ou sem tracos do aviso vira o caminho minusculo de verdade');
})();

// --------------------------------------------- caso 2: a janela de LIVE_MS

(function () {
  var home = mkHome();
  var reader = new Antigravity({ home: home });

  // tarefa em segundo plano escrita agora
  var task = convo(home, 'antigravity', 'Tarefa');
  var log = path.join(task.sys, 'tasks', 'task-9.log');
  write(log, 'render');
  reader.note(task.id);
  var act = reader.activity(task.id);
  assert.ok(act, 'caso 2: tasks/task-9.log escrito agora nao contou como atividade');
  assert.strictEqual(act.kind, 'task', 'caso 2: tarefa em segundo plano e kind task');
  assert.strictEqual(act.at, stamp(log),
    'caso 2: at e a data do arquivo, nunca Date.now() do servidor');

  // transcript escrito agora
  var talk = convo(home, 'antigravity', 'Transcript');
  var jsonl = path.join(talk.sys, 'logs', 'transcript.jsonl');
  write(jsonl, 'x');
  reader.note(talk.id);
  assert.strictEqual(reader.activity(talk.id).kind, 'talk', 'caso 2: transcript agora -> talk');
  assert.strictEqual(reader.activity(talk.id).at, stamp(jsonl), 'caso 2: talk no instante do arquivo');

  // a saida de um step conta como conversa: arquivo e pasta irma tem a mesma data
  var steps = convo(home, 'antigravity', 'Steps');
  var out = path.join(steps.sys, 'steps', '143', 'output.txt');
  write(out, 'y');
  var stepWhen = new Date(Date.now() - 1000);
  setWhen(out, stepWhen);
  setWhen(path.dirname(out), stepWhen);
  reader.note(steps.id);
  assert.deepStrictEqual(reader.activity(steps.id), { kind: 'talk', at: stamp(out) },
    'caso 2: steps/143/output.txt agora -> talk');

  // logs/transcript_full.jsonl tambem
  var full = convo(home, 'antigravity', 'Full');
  var fullFile = path.join(full.sys, 'logs', 'transcript_full.jsonl');
  write(fullFile, 'z');
  reader.note(full.id);
  assert.deepStrictEqual(reader.activity(full.id), { kind: 'talk', at: stamp(fullFile) },
    'caso 2: logs/transcript_full.jsonl agora -> talk');

  // tarefa e conversa escritas ao mesmo tempo: a tarefa vence (o balao de subtarefa)
  var both = convo(home, 'antigravity', 'Ambos');
  write(path.join(both.sys, 'logs', 'transcript.jsonl'), 'x');
  write(path.join(both.sys, 'tasks', 'task-1.log'), 'y');
  reader.note(both.id);
  assert.strictEqual(reader.activity(both.id).kind, 'task', 'caso 2: tarefa vence o transcript');

  // TUDO velho (60 s > LIVE_MS): a mesa para. A sala nao limita a idade da
  // escrita, entao este e o unico freio — sem ele a mesa trabalha para sempre.
  // A tarefa 3 esta FECHADA (tem steps/3/output.txt): so a aberta escapa dos 20 s.
  var old = convo(home, 'antigravity', 'Velho');
  var oldLog = path.join(old.sys, 'tasks', 'task-3.log');
  var oldJsonl = path.join(old.sys, 'logs', 'transcript.jsonl');
  var oldOut = path.join(old.sys, 'steps', '7', 'output.txt');
  var oldTaskOut = path.join(old.sys, 'steps', '3', 'output.txt');
  write(oldLog, 'a');
  write(oldJsonl, 'b');
  write(oldOut, 'c');
  write(oldTaskOut, 'd');
  age(oldLog, 60000);
  age(oldJsonl, 60000);
  age(oldOut, 60000);
  age(path.dirname(oldOut), 60000);
  age(oldTaskOut, 60000);
  age(path.dirname(oldTaskOut), 60000);
  reader.note(old.id);
  assert.strictEqual(reader.activity(old.id), null,
    'caso 2: escrita de 60 s atras (fora de LIVE_MS) nao pode manter a mesa trabalhando');

  // uma hora atras, idem (o caso do plano: escrita velha = parado)
  age(oldLog, 3600000);
  age(oldJsonl, 3600000);
  age(oldOut, 3600000);
  age(path.dirname(oldOut), 3600000);
  age(oldTaskOut, 3600000);
  age(path.dirname(oldTaskOut), 3600000);
  assert.strictEqual(reader.activity(old.id), null, 'caso 2: escrita de 1 h atras -> null');

  // tarefa velha + conversa nova: talk, nao task
  var mix = convo(home, 'antigravity', 'Misturado');
  var mixLog = path.join(mix.sys, 'tasks', 'task-2.log');
  var mixJsonl = path.join(mix.sys, 'logs', 'transcript.jsonl');
  var mixOut = path.join(mix.sys, 'steps', '2', 'output.txt');
  write(mixLog, 'a');
  write(mixJsonl, 'b');
  write(mixOut, 'c');
  age(mixLog, 60000);
  age(mixOut, 60000);
  age(path.dirname(mixOut), 60000);
  reader.note(mix.id);
  assert.deepStrictEqual(reader.activity(mix.id), { kind: 'talk', at: stamp(mixJsonl) },
    'caso 2: tarefa velha nao vence a conversa nova');

  // uma escrita nova reacende a mesa sem ninguem chamar note de novo
  age(mixJsonl, 60000);
  assert.strictEqual(reader.activity(mix.id), null, 'caso 2: tudo envelheceu -> null');
  write(mixJsonl, 'c');
  assert.strictEqual(reader.activity(mix.id).kind, 'talk', 'caso 2: escrita nova reacende');

  // id bem-formado que a sala nunca apresentou: null
  assert.strictEqual(reader.activity(both.id.slice(0, -1) + '0'), null,
    'caso 2: id nunca anotado -> null');
  ok('caso 2: activity -> task/talk pela data do arquivo, e null fora dos 20 s de LIVE_MS');
})();

// ------------------------------- tarefa aberta: log sem steps/N/output.txt

(function () {
  var home = mkHome();
  var reader = new Antigravity({ home: home });
  var c = convo(home, 'antigravity', 'Tarefa aberta');
  var log = path.join(c.sys, 'tasks', 'task-77.log');
  write(log, 'render');
  reader.note(c.id);
  assert.strictEqual(reader.activity(c.id).kind, 'task', 'aberta: tarefa escrita agora');

  // 5 min sem escrever: a tarefa continua rodando (o log so recebe linhas de vez
  // em quando) e a mesa nao pode parar no meio do trabalho.
  age(log, 5 * 60 * 1000);
  assert.deepStrictEqual(reader.activity(c.id),
    { kind: 'task', at: stamp(log), open: true },
    'aberta: 5 min sem escrita tem de continuar sendo tarefa');

  // a conversa escrevendo por cima nao expulsa a tarefa aberta (o subagente fica)
  var jsonl = path.join(c.sys, 'logs', 'transcript.jsonl');
  write(jsonl, 'x');
  assert.strictEqual(reader.activity(c.id).kind, 'task',
    'aberta: conversa nova nao pode vencer a tarefa aberta');

  // a tarefa fecha (output.txt gravado junto com o fim do log): volta a valer so
  // a janela de 20 s, e sem escrita recente a mesa para.
  var out = path.join(c.sys, 'steps', '77', 'output.txt');
  write(out, 'fim');
  age(out, 60000);
  age(path.dirname(out), 60000);
  age(jsonl, 60000);
  assert.strictEqual(reader.activity(c.id), null, 'aberta: tarefa fechada e sem escrita -> null');

  // orfa (app fechado no meio da tarefa): depois de OPEN_MS ela nao segura a mesa
  var orphan = path.join(c.sys, 'tasks', 'task-78.log');
  write(orphan, 'orfa');
  age(orphan, 2 * 60 * 60 * 1000);
  assert.strictEqual(reader.activity(c.id), null, 'aberta: tarefa orfa de 2 h -> null');
  ok('tarefa aberta (log sem output) mantem a mesa trabalhando por ate 1 h');
})();

// ------------------------------------------------- caso 3: conversa apagada

(function () {
  var home = mkHome();
  var c = convo(home, 'antigravity', 'Apagada');
  write(path.join(c.sys, 'logs', 'transcript.jsonl'), 'x');
  var reader = new Antigravity({ home: home });
  reader.note(c.id);
  assert.strictEqual(reader.exists(c.id), true, 'caso 3: a pasta da conversa existe');
  fs.rmSync(c.brain, { recursive: true, force: true });
  assert.strictEqual(reader.exists(c.id), false, 'caso 3: sumiu a pasta -> false');
  assert.strictEqual(reader.exists(c.id), false, 'caso 3: repetir a pergunta nao recria nada');
  assert.strictEqual(reader.activity(c.id), null, 'caso 3: sem pasta -> sem atividade');
  assert.strictEqual(reader.title(c.id), 'Apagada', 'caso 3: o nome lido antes continua na mesa');
  assert.strictEqual(fs.existsSync(c.brain), false, 'caso 3: exists nao pode recriar a conversa');
  ok('caso 3: exists -> true, e false depois de apagar a conversa, sem lancar');
})();

// ------------------------------------- caso 5: o nome e lido uma vez so

(function () {
  var home = mkHome();
  var c = convo(home, 'antigravity', 'Primeiro nome');
  var reader = new Antigravity({ home: home });
  reader.note(c.id);
  assert.strictEqual(reader.title(c.id), 'Primeiro nome', 'caso 5: primeira leitura');

  // tocar o .pbtxt nao muda o resultado
  write(c.notes, 'title:"Primeiro nome" last_user_view_time:{seconds:1}\n');
  assert.strictEqual(reader.title(c.id), 'Primeiro nome', 'caso 5: tocar o .pbtxt');

  // ancora a data num inteiro de milissegundos (fs.utimesSync devolve exatamente
  // o mesmo mtimeMs) para poder mexer no conteudo sem mexer na data
  var born = new Date(Date.now() - 20000);
  setWhen(c.notes, born);
  assert.strictEqual(stamp(c.notes), born.getTime(), 'caso 5: a data voltada e exata');
  assert.strictEqual(reader.title(c.id), 'Primeiro nome', 'caso 5: data nova, conteudo igual');

  // o conteudo mudou mas a data nao: o nome fica reaproveitado (no tick da sala
  // cada mesa so abre a anotacao quando ela muda)
  write(c.notes, 'title:"Nome trocado por fora"\n');
  setWhen(c.notes, born);
  assert.strictEqual(reader.title(c.id), 'Primeiro nome', 'caso 5: conteudo novo com a data velha');

  // a anotacao mudou de verdade: o nome acompanha
  setWhen(c.notes, new Date(born.getTime() + 5000));
  assert.strictEqual(reader.title(c.id), 'Nome trocado por fora', 'caso 5: data nova traz o nome novo');

  // o arquivo some no meio de tudo: nada e lancado
  fs.rmSync(c.notes);
  assert.strictEqual(reader.title(c.id), 'Nome trocado por fora', 'caso 5: anotacao apagada');
  assert.strictEqual(reader.exists(c.id), true, 'caso 5: sem anotacao a conversa ainda existe');
  assert.strictEqual(reader.activity(c.id), null, 'caso 5: activity continua quieta');
  ok('caso 5: nome lido uma vez, reaproveitado, e sumir o .pbtxt nao lanca');
})();

// --------------------------------------------- caso 6: recent(cutoff)

(function () {
  var home = mkHome();
  var cutoff = Date.now() - 30 * 60 * 1000;

  // (a) recente e com titulo: duas escritas, a mais nova e a tarefa
  var fresh = convo(home, 'antigravity', 'Voltar agora');
  var freshOld = path.join(fresh.sys, 'logs', 'transcript.jsonl');
  var freshNew = path.join(fresh.sys, 'tasks', 'task-12.log');
  write(freshOld, 'a');
  write(freshNew, 'b');
  setWhen(freshOld, new Date(Date.now() - 120000));
  setWhen(freshNew, new Date(Date.now() - 30000));

  // (b) recente e com titulo em outra superficie, escrita num step
  var other = convo(home, 'antigravity-cli', 'Da CLI');
  var otherFile = path.join(other.sys, 'steps', '2', 'output.txt');
  write(otherFile, 'c');
  var otherWhen = new Date(Date.now() - 60000);
  setWhen(otherFile, otherWhen);
  setWhen(path.dirname(otherFile), otherWhen);

  // (c) velha demais (2 h) mesmo com titulo
  var stale = convo(home, 'antigravity', 'Velha demais');
  var staleFile = path.join(stale.sys, 'logs', 'transcript.jsonl');
  write(staleFile, 'd');
  age(staleFile, 2 * 60 * 60 * 1000);

  // (d) recente SEM titulo: entra na sala com o primeiro aviso, nao agora
  var untitled = convo(home, 'antigravity');
  write(path.join(untitled.sys, 'logs', 'transcript.jsonl'), 'e');

  // (e) pasta que nao e conversa nenhuma, solta no meio do brain
  fs.mkdirSync(path.join(home, '.gemini', 'antigravity', 'brain', 'lixo'), { recursive: true });

  var reader = new Antigravity({ home: home });
  var list = reader.recent(cutoff);
  var ids = list.map(function (row) { return row.id; });
  assert.deepStrictEqual(ids, [fresh.id, other.id], 'caso 6: recent devolveu ' + JSON.stringify(ids));
  assert.deepStrictEqual(Object.keys(list[0]).sort(), ['folder', 'id', 'label', 'side', 'updatedAt']);
  assert.strictEqual(list[0].side, false, 'caso 6: conversa comum nao e janela lateral');
  assert.strictEqual(list[0].label, 'Voltar agora', 'caso 6: label e o titulo da anotacao');
  assert.strictEqual(list[0].updatedAt, stamp(freshNew), 'caso 6: updatedAt e a data do arquivo mais novo');
  assert.strictEqual(list[1].updatedAt, stamp(otherFile), 'caso 6: updatedAt da outra superficie');
  assert.strictEqual(typeof list[0].folder, 'string', 'caso 6: folder presente (vazio: o cwd vem do aviso)');
  assert.strictEqual(ids.indexOf(stale.id), -1, 'caso 6: conversa velha ficou fora');
  assert.strictEqual(ids.indexOf(untitled.id), -1, 'caso 6: conversa sem titulo ficou fora');
  ok('caso 6: recent -> so o escrito depois do corte que tem titulo, com updatedAt do disco');

  // cutoff maior pega a velha; corte no futuro nao pega nada
  var wide = reader.recent(Date.now() - 3 * 60 * 60 * 1000).map(function (row) { return row.id; });
  assert.strictEqual(wide.indexOf(stale.id) !== -1, true, 'caso 6: corte de 3 h pega a conversa velha');
  assert.deepStrictEqual(reader.recent(Date.now() + 1000000), [], 'caso 6: corte no futuro -> nada');

  // home sem ~/.gemini e home sem brain: o caminho do arranque nao pode lancar
  assert.deepStrictEqual(new Antigravity({ home: path.join(home, 'nao-existe') }).recent(cutoff), [],
    'caso 6: home sem .gemini -> []');
  assert.deepStrictEqual(new Antigravity({ home: mkHome() }).recent(cutoff), [],
    'caso 6: home sem brain -> []');
  ok('recent aceita corte maior, corte no futuro e home sem pasta, sem lancar');
})();

// ------------------------------------------------- o preco de varrer tudo

(function () {
  // `recent` e chamado uma vez no arranque, e precisa dar conta do brain inteiro
  // sem virar um relogio dentro do modulo. O numero real da maquina vai no
  // relatorio da tarefa; aqui fica o teto folgado da pasta de mentira.
  var home = mkHome();
  for (var i = 0; i < 40; i++) {
    var c = convo(home, i % 3 === 0 ? 'antigravity-cli' : 'antigravity', 'Conversa ' + i);
    write(path.join(c.sys, 'logs', 'transcript.jsonl'), 'x');
    write(path.join(c.sys, 'tasks', 'task-1.log'), 'y');
  }
  var reader = new Antigravity({ home: home });
  var started = Date.now();
  var list = reader.recent(0);
  var ms = Date.now() - started;
  assert.strictEqual(list.length, 40, 'recent achou ' + list.length + ' de 40 conversas');
  assert.ok(ms < 1000, 'recent levou ' + ms + ' ms em 40 conversas de mentira');
  ok('recent varre 40 conversas com titulo em ' + ms + ' ms (sem timer nenhum no modulo)');
})();

// ------------------------------- pergunta paralela (a janela lateral do app)
//
// A 'Pergunta paralela' do Antigravity e uma conversa de verdade (tem a pasta em
// brain/<uuid>/.system_generated, com a atividade dela) mas NAO tem arquivo de
// anotacao: quem guarda o nome dela e a lista no pbtxt do chat dono. Sem essa
// lista a conversa ficava invisivel no escritorio — era o "nao apareceu side
// task" do app. O prisma de SIDE depende do mesmo sinal.

(function () {
  var home = mkHome();
  var owner = convo(home, 'antigravity', 'Configurar google cloud');
  // filha com nome na lista do pai
  var kid = convo(home, 'antigravity', undefined);
  // filha com acento no nome (UTF-8 cru no pbtxt, sem escape)
  var accented = convo(home, 'antigravity', undefined);
  // filha citada so no cascade_ids: sem nome, entao nao vira mesa no arranque
  var nameless = convo(home, 'antigravity', undefined);
  // conversa comum, sem nada de lateral
  var plain = convo(home, 'antigravity', 'Chat Normal');
  [owner, kid, accented, nameless, plain].forEach(function (c) {
    write(path.join(c.sys, 'logs', 'transcript.jsonl'), 'x');
  });
  // O prompt colado na janela pode passar dos 3000 bytes que a regra de subagente
  // usa: a filha tem de continuar mesa, nao virar agente em segundo plano.
  var longTr = path.join(kid.sys, 'logs', 'transcript.jsonl');
  write(longTr, JSON.stringify({ type: 'USER_INPUT', content: new Array(3200).join('x') }) + '\n');
  // Formato medido no pbtxt de verdade (2026-12-26): uma linha so, campos separados
  // por dois espacos, titulo em UTF-8 sem escape.
  write(owner.notes, 'title:"Configurar google cloud"  last_user_view_time:{seconds:1}' +
    '  side_question_cascade_ids:"' + kid.uuid + '"' +
    '  side_question_cascade_ids:"' + nameless.uuid + '"' +
    '  side_question_cascade_ids:"' + kid.uuid + '"' +  // repetido: nao duplica
    '  side_question_titles:{key:"' + kid.uuid + '"  value:"Test Quote Placeholder"}' +
    '  side_question_titles:{key:"' + accented.uuid + '"  value:"Explicação Do Cron Job"}\n');

  var reader = new Antigravity({ home: home });
  assert.strictEqual(reader.isSide(kid.id), true, 'lateral: o filho listado pelo pai e janela lateral');
  assert.strictEqual(reader.isSide(owner.id), false, 'lateral: o dono da janela nao e lateral');
  assert.strictEqual(reader.isSide(plain.id), false, 'lateral: chat comum nao e lateral');
  assert.strictEqual(reader.isSide('antigravity:' + newUuid()), false, 'lateral: conversa desconhecida -> false');
  assert.strictEqual(reader.isSide('qoder:' + kid.uuid), false, 'lateral: id de outro agente -> false');
  // o nome vem da lista do pai, mesmo sem a sala ter apresentado o filho
  assert.strictEqual(reader.title(kid.id), 'Test Quote Placeholder', 'lateral: o nome vem do pai');
  assert.strictEqual(reader.title(accented.id), 'Explicação Do Cron Job', 'lateral: o acento cru passa');
  assert.strictEqual(reader.isSubagent(kid.id), false,
    'lateral: a janela listada pelo pai nao pode virar subagente (a sala tiraria a mesa)');
  assert.strictEqual(reader.isSubagent(plain.id), false, 'lateral: o chat comum segue normal');

  var rows = reader.recent(Date.now() - 60000);
  var byId = {};
  rows.forEach(function (row) { byId[row.id] = row; });
  assert.ok(byId[kid.id], 'lateral: a pergunta paralela sumiu do recent');
  assert.strictEqual(byId[kid.id].side, true, 'lateral: recent nao marcou a filha como lateral');
  assert.strictEqual(byId[kid.id].label, 'Test Quote Placeholder', 'lateral: recent usou o nome do pai');
  assert.strictEqual(byId[accented.id].label, 'Explicação Do Cron Job', 'lateral: recent leu o acento');
  assert.strictEqual(byId[owner.id].side, false, 'lateral: o dono sai do recent sem o selo');
  assert.strictEqual(byId[plain.id].side, false, 'lateral: chat comum sem selo');
  assert.strictEqual(byId[nameless.id], undefined,
    'lateral: filha sem nome nao ocupa mesa no arranque (o aviso dela poe o prisma depois)');
  assert.strictEqual(reader.isSide(nameless.id), true,
    'lateral: o cascade_ids sozinho ja e janela lateral, com ou sem nome');

  // o pai renomeou a janela: o nome acompanha. A varredura e por data do arquivo e
  // tem teto de SIDE_SCAN_MS, entao o teste anda o relogio dela e bate na porta que
  // a sala bate todo tick (isSubagent refresca a lista antes de title).
  write(owner.notes, 'title:"Configurar google cloud"  ' +
    'side_question_titles:{key:"' + kid.uuid + '"  value:"Renomeada por fora"}\n');
  setWhen(owner.notes, new Date(Date.now() + 2000));
  reader.sideScanAt = 0;
  assert.strictEqual(reader.isSubagent(kid.id), false, 'lateral: a filha renomeada segue sendo mesa');
  assert.strictEqual(reader.title(kid.id), 'Renomeada por fora', 'lateral: o nome novo do pai chegou ao filho');

  // o teto por pai: 30 filhas na lista, 24 lembradas
  var bigHome = mkHome();
  var many = new Antigravity({ home: bigHome });
  var big = convo(bigHome, 'antigravity', 'Pai muitas janelas');
  var head = 'title:"Pai muitas janelas"';
  for (var i = 0; i < 30; i++) head += '  side_question_cascade_ids:"' + newUuid() + '"';
  write(big.notes, head + '\n');
  many.scanSide(Date.now());
  assert.strictEqual(Object.keys(many.sideKids).length, 24, 'lateral: SIDE_MAX corta em 24 por pai');
  ok('pergunta paralela: o nome e o selo vem da lista do chat dono, com teto e renomeando junto');
})();

// ------------------------- newSides: a janela aberta durante o uso do servidor
//
// `recent` so roda no arranque. A pergunta paralela que nasce com o servidor no
// ar precisa de uma batida propria, senao a mesa so aparece quando o PC reinicia
// — e e justamente o caso do "nao apareceu side task".

(function () {
  var home = mkHome();
  var owner = convo(home, 'antigravity', 'Chat dono');
  var kid = convo(home, 'antigravity', undefined);
  var nameless = convo(home, 'antigravity', undefined);
  var stale = convo(home, 'antigravity', undefined);
  var gone = convo(home, 'antigravity', undefined);
  write(path.join(kid.sys, 'logs', 'transcript.jsonl'), 'x');
  write(path.join(nameless.sys, 'logs', 'transcript.jsonl'), 'x');
  write(path.join(gone.sys, 'logs', 'transcript.jsonl'), 'x');
  // janela de ontem: o corte de idade tem de barrar antes de anunciar
  var staleFile = path.join(stale.sys, 'logs', 'transcript.jsonl');
  write(staleFile, 'x');
  age(staleFile, 3 * 60 * 60 * 1000);
  fs.rmSync(gone.brain, { recursive: true, force: true });
  write(owner.notes, 'title:"Chat dono"  side_question_cascade_ids:"' + kid.uuid + '"' +
    '  side_question_cascade_ids:"' + nameless.uuid + '"' +
    '  side_question_cascade_ids:"' + stale.uuid + '"' +
    '  side_question_cascade_ids:"' + gone.uuid + '"' +
    '  side_question_titles:{key:"' + kid.uuid + '"  value:"Janela nova"}\n');

  var reader = new Antigravity({ home: home });
  var cutoff = Date.now() - 30 * 60 * 1000;
  var rows = reader.newSides(cutoff);
  assert.deepStrictEqual(rows.map(function (row) { return row.id; }), [kid.id],
    'newSides: anunciou ' + JSON.stringify(rows.map(function (row) { return row.id; })));
  assert.strictEqual(rows[0].label, 'Janela nova', 'newSides: o nome vem da lista do pai');
  assert.strictEqual(rows[0].side, true, 'newSides: sem o selo nao ha prisma de SIDE');
  assert.strictEqual(rows[0].updatedAt, stamp(path.join(kid.sys, 'logs', 'transcript.jsonl')),
    'newSides: updatedAt e a data do disco, nunca Date.now()');
  assert.deepStrictEqual(reader.newSides(cutoff), [], 'newSides: duas batidas no mesmo teto anunciam de novo');

  // passada nova: nada de repetir o que a sala ja tem
  reader.sideFindAt = 0;
  assert.deepStrictEqual(reader.newSides(cutoff), [], 'newSides: a filha anunciada voltou na batida');

  // o pai deu nome para a sem-nome agora: ela entra na proxima batida
  reader.sideFindAt = 0;
  reader.sideScanAt = 0;
  write(owner.notes, 'title:"Chat dono"  side_question_cascade_ids:"' + kid.uuid + '"' +
    '  side_question_cascade_ids:"' + nameless.uuid + '"' +
    '  side_question_titles:{key:"' + kid.uuid + '"  value:"Janela nova"}' +
    '  side_question_titles:{key:"' + nameless.uuid + '"  value:"Ganhou nome"}\n');
  setWhen(owner.notes, new Date(Date.now() + 2000));
  assert.deepStrictEqual(reader.newSides(cutoff).map(function (row) { return row.label; }),
    ['Ganhou nome'], 'newSides: a janela que ganhou nome entra, e so uma vez');

  // janela velha (fora do corte) e conversa apagada ficam de fora para sempre
  reader.sideFindAt = 0;
  reader.sideScanAt = 0;
  assert.strictEqual(reader.newSides(Date.now() - 60000).length, 0,
    'newSides: corte de 1 min nao reanuncia ninguem');
  ok('newSides: a janela nova entra uma vez, com nome do pai, corte de idade e pasta sumida de fora');
})();

// ------------------------------------------------- last_user_view_time (viewedAt)

(function () {
  var home = mkHome();
  var c = convo(home, 'antigravity', 'Chat Visto');
  write(c.notes, 'title:"Chat Visto" last_user_view_time:{seconds:1797370626 nanos:512000000}\n');
  var sem = convo(home, 'antigravity', undefined);
  write(sem.notes, 'title:"Sem View"\n');

  var reader = new Antigravity({ home: home });
  reader.note(c.id);
  reader.note(sem.id);
  assert.strictEqual(reader.viewedAt(c.id), 1797370626512, 'viewedAt com seconds + nanos');
  assert.strictEqual(reader.viewedAt(sem.id), 0, 'viewedAt ausente deve devolver 0');
  ok('viewedAt le last_user_view_time do arquivo de anotacoes');
})();

// ----------------------------------------- classificador de cauda (wait / question)

(function () {
  var home = mkHome();
  var c = convo(home, 'antigravity', 'Chat Espera');
  var trFile = path.join(c.sys, 'logs', 'transcript.jsonl');
  var reader = new Antigravity({ home: home, approvalGraceMs: 4000 });
  var readerNoGrace = new Antigravity({ home: home, approvalGraceMs: 0 });
  reader.note(c.id);
  readerNoGrace.note(c.id);

  var tBase = Date.now() - 2000;
  function writeLine(obj, offsetMs) {
    write(trFile, JSON.stringify(obj) + '\n');
    setWhen(trFile, new Date(tBase + offsetMs));
  }

  // 1. ask_question -> wait_now imediato
  writeLine({ type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'ask_question', args: {} }] }, 100);
  var a1 = reader.activity(c.id);
  assert.ok(a1 && a1.kind === 'wait' && a1.wait === true, 'ask_question deve retornar wait');

  // 2. run_command com BypassSandbox: true -> talk dentro do grace, wait com grace=0
  writeLine({
    type: 'PLANNER_RESPONSE',
    tool_calls: [{ name: 'run_command', args: { BypassSandbox: true } }]
  }, 200);
  var a2 = reader.activity(c.id);
  assert.ok(a2 && a2.kind === 'talk', 'BypassSandbox dentro do grace deve retornar talk');
  var a2ng = readerNoGrace.activity(c.id);
  assert.ok(a2ng && a2ng.kind === 'wait' && a2ng.wait === true,
    'BypassSandbox com approvalGraceMs:0 deve retornar wait');

  // 3. PLANNER_RESPONSE final com '?' -> question
  writeLine({ type: 'PLANNER_RESPONSE', content: 'Posso publicar no GitHub?' }, 300);
  var a3 = reader.activity(c.id);
  assert.ok(a3 && a3.kind === 'question', 'pergunta em texto deve retornar question');

  // 4. PLANNER_RESPONSE final sem '?' -> null (nao sobrescreve Stop/attention)
  writeLine({ type: 'PLANNER_RESPONSE', content: 'Tudo pronto.' }, 400);
  var a4 = reader.activity(c.id);
  assert.strictEqual(a4, null, 'resposta final sem pergunta deve retornar null');

  // 5. Nova linha GENERIC depois -> volta para talk
  writeLine({ type: 'GENERIC', content: 'A1: Sim' }, 500);
  var a5 = reader.activity(c.id);
  assert.ok(a5 && a5.kind === 'talk', 'nova linha GENERIC deve voltar para talk');
  ok('classificador de cauda: ask_question, BypassSandbox, question, done e GENERIC');
})();

// ----------------------------------------- isSubagent e "Waiting for subagent"

(function () {
  var home = mkHome();
  var reader = new Antigravity({ home: home });

  // 1a. Conversa sem .pbtxt cujo transcript comeca com SYSTEM_MESSAGE / SYSTEM -> true
  var subConvo = convo(home, 'antigravity', undefined);
  write(path.join(subConvo.sys, 'logs', 'transcript.jsonl'),
    JSON.stringify({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'Subagent brief' }) + '\n');
  assert.strictEqual(reader.isSubagent(subConvo.id), true,
    'transcript com SYSTEM_MESSAGE/SYSTEM sem .pbtxt deve ser subagent');

  // 1a-bis. Prompt longo (> 3000 bytes na 1a linha) tambem deve ser detectado
  var longSub = convo(home, 'antigravity', undefined);
  var longContent = new Array(3200).join('x');
  write(path.join(longSub.sys, 'logs', 'transcript.jsonl'),
    JSON.stringify({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: longContent }) + '\n');
  assert.strictEqual(reader.isSubagent(longSub.id), true,
    'transcript de subagente com 1a linha > 3000 bytes deve ser subagent');

  // 1b. Conversa com .pbtxt -> false (chat normal do usuario)
  var userConvo = convo(home, 'antigravity', 'Chat Normal');
  write(path.join(userConvo.sys, 'logs', 'transcript.jsonl'),
    JSON.stringify({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'qualquer' }) + '\n');
  assert.strictEqual(reader.isSubagent(userConvo.id), false,
    'conversa com .pbtxt nao pode ser classificada como subagent');

  // 1c. Conversa sem .pbtxt com USER_INPUT ou 'x' -> false
  var u1 = convo(home, 'antigravity', undefined);
  write(path.join(u1.sys, 'logs', 'transcript.jsonl'),
    JSON.stringify({ type: 'USER_INPUT', content: 'oi' }) + '\n');
  assert.strictEqual(reader.isSubagent(u1.id), false, 'USER_INPUT sem .pbtxt -> false');

  var u2 = convo(home, 'antigravity', undefined);
  write(path.join(u2.sys, 'logs', 'transcript.jsonl'), 'x');
  assert.strictEqual(reader.isSubagent(u2.id), false, 'fixture "x" sem .pbtxt -> false');

  // 2. Waiting for subagent no chat pai
  var parent = convo(home, 'antigravity', 'Chat Pai');
  var parentTr = path.join(parent.sys, 'logs', 'transcript.jsonl');
  var subUuid = newUuid();
  var tBase = Date.now() - 2000;
  var subCreatedAt = new Date(tBase + 100).toISOString();

  write(parentTr, [
    JSON.stringify({
      type: 'GENERIC',
      created_at: subCreatedAt,
      content: 'Created the following subagent:\n{"conversationId":"' + subUuid + '"}'
    }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Aguardando...' })
  ].join('\n') + '\n');
  setWhen(parentTr, new Date(tBase + 200));

  reader.note(parent.id);
  var actWaiting = reader.activity(parent.id);
  assert.ok(actWaiting && actWaiting.kind === 'task' && actWaiting.open === true,
    'Waiting for subagent deve retornar { kind: "task", open: true }');
  assert.strictEqual(reader.isSubagent('antigravity:' + subUuid), true,
    'subUuid extraido do chat pai deve marcar isSubagent === true');

  // Apos SYSTEM_MESSAGE com sender=subUuid + PLANNER_RESPONSE final -> volta a null
  write(parentTr, [
    JSON.stringify({
      type: 'GENERIC',
      created_at: subCreatedAt,
      content: 'Created the following subagent:\n{"conversationId":"' + subUuid + '"}'
    }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Aguardando...' }),
    JSON.stringify({ type: 'SYSTEM_MESSAGE', content: '[Message] sender=' + subUuid + ' result' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Pronto.' })
  ].join('\n') + '\n');
  setWhen(parentTr, new Date(tBase + 400));

  assert.strictEqual(reader.activity(parent.id), null,
    'apos resultado do subagent e resposta final, activity volta a null');
  ok('isSubagent e Waiting for subagent: mesa fantasma filtrada e sub mantido ativo');
})();

// ------------------------------------------------------------------ limpeza

homes.forEach(function (home) {
  try {
    fs.rmSync(home, { recursive: true, force: true });
  } catch (error) {
    console.log('aviso: sobrou a pasta de mentira ' + home + ' (' + error.message + ')');
  }
});

console.log('\ncheck-antigravity: ' + cases + ' casos ok');
