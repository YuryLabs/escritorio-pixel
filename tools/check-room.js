'use strict';

// Confere a sala (lib/room.js): os avisos dos hooks + o que os leitores dizem do
// disco viram a lista de mesas, com pilha de tokens, segundo plano e o que
// sobrevive ao reinicio. Leitores e relogio sao de mentira; nada aqui depende do
// servidor nem do Clawd. Uso: node tools/check-room.js

var path = require('path');
var fs = require('fs');
var assert = require('assert');

var roomModule = require(path.join(__dirname, '..', 'lib', 'room'));
var Room = roomModule.Room;
var DESKS_MAX = roomModule.DESKS_MAX;
var agents = require(path.join(__dirname, '..', 'lib', 'agents'));
var art = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'office-art.json'), 'utf8'));

var HAIRS = Object.keys(art.hairstyles);

// O relogio do teste: sempre passado a mao, nunca Date.now().
var T0 = 1798000000000;

// O que a pagina le da sessao (o resto — style/slots — vem do make e so e
// conferido uma vez, no formato).
function view(session) {
  assert.deepStrictEqual(Object.keys(session).sort(),
    ['agent', 'doing', 'helper', 'helpers', 'id', 'label', 'side', 'slots', 'state', 'style',
      'tokens', 'updatedAt'],
    'campos da sessao');
  assert.ok(HAIRS.indexOf(session.style) !== -1, 'style fora da arte');
  assert.ok(Object.keys(session.slots).length > 0, 'slots vazio');
  return {
    id: session.id,
    state: session.state,
    label: session.label,
    updatedAt: session.updatedAt,
    tokens: session.tokens,
    doing: session.doing,
    agent: session.agent
  };
}

function ok(name) {
  console.log('ok  ' + name);
}

// ---------------------------------------------------------------- exportacao

assert.deepStrictEqual(Object.keys(roomModule).sort(), ['DESKS_MAX', 'Room']);
assert.strictEqual(typeof Room, 'function');
['event', 'seed', 'tick', 'sessions', 'dump', 'load'].forEach(function (method) {
  assert.strictEqual(typeof Room.prototype[method], 'function', 'metodo ' + method);
});
ok('o modulo exporta { Room, DESKS_MAX } com os seis metodos da interface');

// ------------------------------------------------- qoder na sala (casos 1, 2,
// ------------------------------------------------- 3, 4, 5 e, no fim, 8 e 9)

(function () {
  var calls = [];
  var qoder = {
    refresh: function (now) { calls.push('refresh@' + now); },
    title: function () { calls.push('title'); return 'Conversa A'; },
    exists: function () { return true; }
    // leitor parcial de proposito: sem activity e sem note, a sala nao pode
    // chamar o que o leitor nao tem
  };
  var room = new Room({ art: art, qoder: qoder });
  var body = { agent: 'qoder', id: 'qoder:aaaa1111', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\projetos\\pasta' };

  // Caso 1: o aviso vira mesa trabalhando, com pilha 1 e o nome do leitor.
  var session = room.event(body, T0);
  assert.ok(session, 'caso 1: aviso valido devolveu null');
  assert.deepStrictEqual(view(session), {
    id: 'qoder:aaaa1111', state: 'working', label: 'Conversa A', updatedAt: T0,
    tokens: 1, doing: 'trabalhando', agent: 'qoder'
  }, 'caso 1');
  assert.deepStrictEqual(room.dump()[0].folder, 'pasta',
    'caso 1: folder e o nome da pasta do cwd');
  assert.strictEqual(calls.indexOf('refresh@' + T0), -1,
    'caso 1: event nao consulta o banco (isso e do tick)');
  ok('caso 1: aviso working -> mesa trabalhando com tokens 1');

  // Caso 2: o mesmo aviso outra vez soma a pilha.
  var again = room.event(body, T0 + 1000);
  assert.strictEqual(again.tokens, 2, 'caso 2: tokens ' + again.tokens);
  assert.strictEqual(room.sessions().length, 1, 'caso 2: criou mesa nova');
  ok('caso 2: mesmo aviso -> tokens 2');

  // Caso 3: aviso parado nao mexe na pilha.
  var idle = room.event({ agent: 'qoder', id: 'qoder:aaaa1111', state: 'idle',
    event: 'Stop', cwd: 'C:\\projetos\\pasta' }, T0 + 2000);
  assert.deepStrictEqual(view(idle), {
    id: 'qoder:aaaa1111', state: 'idle', label: 'Conversa A', updatedAt: T0 + 2000,
    tokens: 2, doing: '', agent: 'qoder'
  }, 'caso 3');
  ok('caso 3: aviso idle -> pilha continua 2 e sem balao');

  // Caso 4: aviso com evento fora da tabela e ignorado, nao cria mesa.
  assert.strictEqual(room.event({ agent: 'qoder', id: 'qoder:aaaa1111',
    state: 'working', event: 'QualquerCoisa' }, T0 + 2500), null,
    'caso 4: evento fora da tabela devolveu sessao');
  assert.strictEqual(room.event({ agent: 'qoder', id: 'qoder:nnnn9999',
    state: 'working', event: 'QualquerCoisa', cwd: 'C:\\p' }, T0 + 2500), null,
    'caso 4: id novo fora da tabela devolveu sessao');
  assert.strictEqual(room.sessions().length, 1, 'caso 4: criou mesa');
  ok('caso 4: evento fora da tabela -> null, sala intacta');

  // Caso 5: tick sem nada novo nao reenvia mesa nenhuma nem mexe no updatedAt.
  // Fix 5 da revisao: quem consulta o banco do Qoder e o servidor (Tarefa 6);
  // o tick da sala nao pode chamar refresh nem de leve.
  var tick = room.tick(T0 + 3000);
  assert.deepStrictEqual(tick, { changed: [], gone: [] }, 'caso 5');
  assert.strictEqual(room.sessions()[0].updatedAt, T0 + 2000,
    'caso 5: updatedAt mudou sozinho');
  assert.strictEqual(calls.indexOf('refresh@' + (T0 + 3000)), -1,
    'caso 5: tick nao pode chamar refresh(now) do leitor (dono e o servidor)');
  assert.strictEqual(calls.filter(function (c) { return c.indexOf('refresh@') === 0; }).length, 0,
    'caso 5: a sala nunca consulta o banco por conta propria');
  ok('caso 5: tick quieto -> {changed: [], gone: []}, sem refresh da sala');

  // Caso 9: o nome chega depois (title() mudou) -> o tick devolve a mesa nova.
  qoder.title = function () { return 'Nome novo'; };
  var renamed = room.tick(T0 + 4000);
  assert.strictEqual(renamed.changed.length, 1, 'caso 9: nada devolvido');
  assert.strictEqual(renamed.gone.length, 0, 'caso 9: algo sumiu');
  assert.deepStrictEqual(view(renamed.changed[0]), {
    id: 'qoder:aaaa1111', state: 'idle', label: 'Nome novo', updatedAt: T0 + 2000,
    tokens: 2, doing: '', agent: 'qoder'
  }, 'caso 9: nome novo sem reescrita do updatedAt');
  ok('caso 9: title() mudando -> changed traz o nome novo (updatedAt intacto)');

  // Caso 8: exists() virando false -> a mesa sai pela lista gone.
  qoder.exists = function () { return false; };
  var died = room.tick(T0 + 5000);
  assert.deepStrictEqual(died, { changed: [], gone: ['qoder:aaaa1111'] }, 'caso 8');
  assert.deepStrictEqual(room.sessions(), [], 'caso 8: a sessao continuou na sala');
  assert.deepStrictEqual(room.tick(T0 + 6000), { changed: [], gone: [] },
    'caso 8: mesa sumida nao assombra');
  ok('caso 8: exists() false -> gone traz o id e a mesa sai da sala');
})();

// --------------------------------- segundo plano do Antigravity (casos 6 e 7)

(function () {
  var calls = [];
  var activityValue = null;
  var ag = {
    note: function (id) { calls.push('note:' + id); },
    title: function () { calls.push('title'); return 'Chat AG'; },
    exists: function () { return true; },
    activity: function () { calls.push('activity'); return activityValue; }
  };
  var room = new Room({ art: art, antigravity: ag });

  // Caso 6: mesa attention + escrita 'task' mais nova que o ultimo aviso ->
  // o tick devolve a mesa trabalhando com balao "subtarefa".
  var attention = room.event({ agent: 'antigravity', id: 'antigravity:cccc3333',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\video' }, T0);
  assert.deepStrictEqual(view(attention), {
    id: 'antigravity:cccc3333', state: 'attention', label: 'Chat AG',
    updatedAt: T0, tokens: 0, doing: 'respondeu', agent: 'antigravity'
  }, 'caso 6: atencao criada');
  assert.deepStrictEqual(calls, ['note:antigravity:cccc3333', 'title'],
    'caso 6: note(id) tem de ser a primeira chamada do leitor (antes do title)');
  calls.length = 0;

  activityValue = { kind: 'task', at: T0 + 5000 };
  var ticked = room.tick(T0 + 6000);
  assert.strictEqual(ticked.changed.length, 1, 'caso 6: o tick nao devolveu a mesa');
  assert.deepStrictEqual(view(ticked.changed[0]), {
    id: 'antigravity:cccc3333', state: 'working', label: 'Chat AG',
    updatedAt: T0 + 5000, tokens: 0, doing: 'subtarefa', agent: 'antigravity'
  }, 'caso 6');
  assert.deepStrictEqual(calls, ['title', 'activity'],
    'caso 6: note so na primeira visao do id, nunca no tick');
  assert.deepStrictEqual(room.tick(T0 + 8000), { changed: [], gone: [] },
    'caso 6: a mesma escrita nao reenvia a mesa a cada tick');
  ok('caso 6: activity task mais nova -> working + "subtarefa" (updatedAt = at)');

  // Caso 7: escrita recente nao apaga erro (e o aviso novo do chat, sim).
  var room2 = new Room({ art: art, antigravity: ag });
  var erro = room2.event({ agent: 'antigravity', id: 'antigravity:dddd4444',
    state: 'working', event: 'PostToolUse', error: true, cwd: 'C:\\p\\video' },
    T0 + 1000);
  assert.strictEqual(erro.state, 'error', 'caso 7: error:true virou erro');
  assert.strictEqual(erro.tokens, 0, 'caso 7: aviso com erro somou na pilha');
  assert.strictEqual(erro.doing, 'erro', 'caso 7: balao do erro');

  activityValue = { kind: 'task', at: T0 + 2000 };
  assert.deepStrictEqual(room2.tick(T0 + 2500), { changed: [], gone: [] },
    'caso 7: a escrita mexeu na mesa error');
  assert.strictEqual(room2.sessions()[0].state, 'error', 'caso 7: estado mudou');

  var back = room2.event({ agent: 'antigravity', id: 'antigravity:dddd4444',
    state: 'working', event: 'PreInvocation', cwd: 'C:\\p\\video' }, T0 + 3000);
  assert.strictEqual(back.state, 'working', 'caso 7: aviso novo nao reativa a mesa');
  assert.strictEqual(back.tokens, 1, 'caso 7: pilha do aviso de trabalho');

  // Extra: kind 'talk' tambem vale escrita e o updatedAt vai para a escrita.
  activityValue = { kind: 'talk', at: T0 + 3500 };
  var talked = room2.tick(T0 + 4000);
  assert.strictEqual(talked.changed.length, 1, 'extra: kind talk nao reenviou a mesa');
  assert.strictEqual(talked.changed[0].updatedAt, T0 + 3500,
    'extra: updatedAt da escrita errado');

  // Quando a escrita em segundo plano para (activity() volta a ser null),
  // a mesa acordada pelo disco volta para 'idle' preservando o updatedAt.
  activityValue = null;
  var settled = room2.tick(T0 + 25000);
  assert.strictEqual(settled.changed.length, 1, 'caso 7b: mesa de disco nao voltou para idle');
  assert.strictEqual(settled.changed[0].state, 'idle', 'caso 7b: estado apos parar escrita');
  assert.strictEqual(settled.changed[0].doing, '', 'caso 7b: balao apos parar escrita');
  assert.strictEqual(settled.changed[0].updatedAt, T0 + 3500,
    'caso 7b: updatedAt da ultima escrita deve ser preservado');

  // Mas uma mesa 'working' vinda de hook (sem escrita de disco) NAO cai para idle
  // so porque activity() devolveu null.
  room2.event({ agent: 'antigravity', id: 'antigravity:dddd4444',
    state: 'working', event: 'PostToolUse', cwd: 'C:\\p\\video' }, T0 + 26000);
  assert.deepStrictEqual(room2.tick(T0 + 28000), { changed: [], gone: [] },
    'caso 7c: mesa de hook nao pode cair para idle por activity null');
  assert.strictEqual(room2.sessions()[0].state, 'working',
    'caso 7c: mesa de hook perdeu estado working');
  ok('caso 7: error intocado pela escrita; aviso novo volta ao trabalho; disco volta a idle');
})();

// ------------------------- tarefa aberta: a mesa trabalha sem mexer no relogio

(function () {
  var act = null;
  var ag = { note: function () {}, title: function () { return 'Chat AG'; },
    exists: function () { return true; }, activity: function () { return act; } };
  var room = new Room({ art: art, antigravity: ag });
  room.event({ agent: 'antigravity', id: 'antigravity:aberta01', state: 'attention',
    event: 'Stop', cwd: 'C:\\p\\video' }, T0);

  // O log da tarefa foi escrito ANTES do ultimo aviso: a mesa tem de trabalhar do
  // mesmo jeito (e o subagente fica), sem voltar o relogio.
  act = { kind: 'task', at: T0 - 60000, open: true };
  var ticked = room.tick(T0 + 2000);
  assert.strictEqual(ticked.changed.length, 1, 'tarefa aberta nao acordou a mesa');
  assert.strictEqual(ticked.changed[0].state, 'working', 'tarefa aberta: estado');
  assert.strictEqual(ticked.changed[0].doing, 'subtarefa', 'tarefa aberta: balao');
  assert.strictEqual(ticked.changed[0].helper, 'sub', 'tarefa aberta: o subagente tem de ficar');
  assert.strictEqual(ticked.changed[0].updatedAt, T0, 'tarefa aberta mexeu no relogio');
  assert.deepStrictEqual(room.tick(T0 + 4000), { changed: [], gone: [] },
    'tarefa aberta nao pode reenviar a mesa a cada tick');

  // A tarefa fecha: activity volta a ser null e a mesa para.
  act = null;
  var settled = room.tick(T0 + 6000);
  assert.strictEqual(settled.changed.length, 1, 'tarefa fechada: a mesa nao voltou para idle');
  assert.strictEqual(settled.changed[0].state, 'idle', 'tarefa fechada: estado');
  ok('tarefa aberta mantem a mesa trabalhando (com subagente) sem mexer no updatedAt');
})();

// ------------------- helpers: quem ajuda a mesa fica ate a propria chamada acabar

(function () {
  var room = new Room({ art: art });
  var id = 'qoder:helpers01';
  function send(event, state, extra, at) {
    return room.event(Object.assign({ agent: 'qoder', id: id, state: state, event: event,
      cwd: 'C:\\p\\a' }, extra), at);
  }

  // Subagente em segundo plano: a chamada volta em instantes e ele continua la.
  send('PreToolUse', 'working', { helper: 'sub', call: 'a' }, T0);
  var back = send('PostToolUse', 'working', { helper: 'sub', call: 'a' }, T0 + 50);
  assert.deepStrictEqual(back.helpers, ['sub'], 'subagente em segundo plano tem de ficar');

  // A ferramenta seguinte NAO pode levar o helper embora (era o defeito).
  var other = send('PostToolUse', 'working', {}, T0 + 100);
  assert.deepStrictEqual(other.helpers, ['sub'], 'outra ferramenta nao pode tirar o helper');

  // Tres subagentes ao mesmo tempo: tres na lista, na ordem de chegada.
  send('PreToolUse', 'working', { helper: 'sub', call: 'b' }, T0 + 200);
  send('PreToolUse', 'working', { helper: 'sub', call: 'c' }, T0 + 210);
  var three = send('PreToolUse', 'working', { helper: 'sup', call: 'd' }, T0 + 220);
  assert.deepStrictEqual(three.helpers, ['sub', 'sub', 'sub', 'sup'], 'quatro helpers');
  assert.strictEqual(three.helper, 'sub', 'helper e o primeiro da lista');
  send('PostToolUse', 'working', { helper: 'sub', call: 'b' }, T0 + 260);
  send('PostToolUse', 'working', { helper: 'sub', call: 'c' }, T0 + 270);
  var still = send('PostToolUse', 'working', { helper: 'sup', call: 'd' }, T0 + 280);
  assert.deepStrictEqual(still.helpers, ['sub', 'sub', 'sub', 'sup'],
    'os tres em segundo plano continuam na mesa');

  // Subagente em primeiro plano: a chamada durou, entao ele sai quando acaba.
  send('PreToolUse', 'working', { helper: 'sub', call: 'e' }, T0 + 300);
  var done = send('PostToolUse', 'working', { helper: 'sub', call: 'e' }, T0 + 60300);
  assert.deepStrictEqual(done.helpers, ['sub', 'sub', 'sub', 'sup'],
    'o que durou sai; os outros ficam');

  // Pensando o helper continua; parado, acabou.
  var thinking = send('UserPromptSubmit', 'thinking', {}, T0 + 61000);
  assert.deepStrictEqual(thinking.helpers, ['sub', 'sub', 'sub', 'sup'], 'pensando nao limpa');
  var stopped = send('Stop', 'attention', {}, T0 + 62000);
  assert.deepStrictEqual(stopped.helpers, [], 'fim de turno limpa os helpers');
  assert.strictEqual(stopped.helper, '', 'fim de turno: sem helper');
  ok('helpers: segundo plano fica, primeiro plano sai, outra ferramenta nao limpa');
})();

(function () {
  // Defeito medido 2026-12-19 (chat 05e3df7c): a chamada do Agent em segundo plano
  // demorou 11,6 s para confirmar; a regra de duracao (>= 1500 ms) tratou o fim
  // como "primeiro plano" e levou o subagente da mesa enquanto ele ainda rodava.
  var room = new Room({ art: art });
  var id = 'qoder:helpersbg';
  function send(event, state, extra, at) {
    return room.event(Object.assign({ agent: 'qoder', id: id, state: state, event: event,
      cwd: 'C:\\p\\a' }, extra), at);
  }
  send('PreToolUse', 'working', { helper: 'sub', call: 'a', bg: 1 }, T0);
  var late = send('PostToolUse', 'working', { helper: 'sub', call: 'a', bg: 1 }, T0 + 11600);
  assert.deepStrictEqual(late.helpers, ['sub'], 'bg: confirmacao tardia nao pode tirar o helper');

  // Fim com bg mas comeco sem sinal (hook mais velho que o servidor): o fim vale.
  var room2 = new Room({ art: art });
  room2.event({ agent: 'qoder', id: 'qoder:helpersbg2', state: 'working', event: 'PreToolUse',
    cwd: 'C:\\p\\a', helper: 'sub', call: 'a' }, T0);
  var e2 = room2.event({ agent: 'qoder', id: 'qoder:helpersbg2', state: 'working',
    event: 'PostToolUse', cwd: 'C:\\p\\a', helper: 'sub', call: 'a', bg: 1 }, T0 + 11600);
  assert.deepStrictEqual(e2.helpers, ['sub'], 'bg no fim: vale mesmo sem sinal no comeco');

  // Sem bg a regra antiga continua: o que durou era primeiro plano e sai.
  var room3 = new Room({ art: art });
  room3.event({ agent: 'qoder', id: 'qoder:helpersbg3', state: 'working', event: 'PreToolUse',
    cwd: 'C:\\p\\a', helper: 'sub', call: 'a' }, T0);
  var e3 = room3.event({ agent: 'qoder', id: 'qoder:helpersbg3', state: 'working',
    event: 'PostToolUse', cwd: 'C:\\p\\a', helper: 'sub', call: 'a' }, T0 + 11600);
  assert.deepStrictEqual(e3.helpers, [], 'sem bg: o que durou continua saindo');
  ok('helpers bg: dispatch de segundo plano tarda e fica na mesa');
})();

(function () {
  var room = new Room({ art: art });
  var id = 'qoder:helpers02';
  function send(event, state, extra, at) {
    return room.event(Object.assign({ agent: 'qoder', id: id, state: state, event: event,
      cwd: 'C:\\p\\a' }, extra), at);
  }

  // Sem id de chamada: cada comeco entra na lista; o fim casa com o mais antigo.
  send('PreToolUse', 'working', { helper: 'sub' }, T0);
  send('PreToolUse', 'working', { helper: 'sub' }, T0 + 10);
  var two = send('PreToolUse', 'working', { helper: 'sub' }, T0 + 20);
  assert.deepStrictEqual(two.helpers, ['sub', 'sub', 'sub'], 'sem id: cada comeco conta');
  var ended = send('PostToolUse', 'working', { helper: 'sub' }, T0 + 90000);
  assert.deepStrictEqual(ended.helpers, ['sub', 'sub'], 'sem id: o fim tira o mais antigo');

  // Fim sem comeco (agente que so avisa no PostToolUse): cada um conta e fica
  // ate o turno acabar.
  var room2 = new Room({ art: art });
  room2.event({ agent: 'qoder', id: 'qoder:helpers03', state: 'working', event: 'PostToolUse',
    cwd: 'C:\\p\\a', helper: 'sub' }, T0);
  var again = room2.event({ agent: 'qoder', id: 'qoder:helpers03', state: 'working',
    event: 'PostToolUse', cwd: 'C:\\p\\a', helper: 'sub' }, T0 + 5000);
  assert.deepStrictEqual(again.helpers, ['sub', 'sub'], 'fim sem comeco: cada um conta');
  var over = room2.event({ agent: 'qoder', id: 'qoder:helpers03', state: 'attention',
    event: 'Stop', cwd: 'C:\\p\\a' }, T0 + 6000);
  assert.deepStrictEqual(over.helpers, [], 'fim de turno limpa os que so chegaram no fim');

  // Teto de 6: o mais antigo sai, em silencio.
  for (var i = 0; i < 9; i++) send('PreToolUse', 'working', { helper: 'sub', call: 'c' + i }, T0 + 100 + i);
  var capped = room.sessions()[0];
  assert.strictEqual(capped.helpers.length, 6, 'teto de 6 helpers');
  ok('helpers sem id de chamada casam por ordem; teto de 6');
})();

// ------------------------------- semente e persistencia (casos 10, 11, 12, 13)

(function () {
  var now = T0 + 60000;
  var qoder = { title: function () { return ''; }, exists: function () { return true; } };

  // Caso 10: seed entra parada, com a pilha e o updatedAt do disco, sem balao.
  var room = new Room({ art: art, qoder: qoder });
  var seeded = room.seed({ id: 'qoder:z', agent: 'qoder', label: 'Ontem',
    folder: 'p', tokens: 37, updatedAt: now - 60000 });
  assert.deepStrictEqual(view(seeded), {
    id: 'qoder:z', state: 'idle', label: 'Ontem', updatedAt: now - 60000,
    tokens: 37, doing: '', agent: 'qoder'
  }, 'caso 10');
  assert.strictEqual(room.sessions().length, 1, 'caso 10: a mesa nao entrou na sala');
  ok('caso 10: seed -> mesa parada com pilha 37 e o tempo do arquivo');

  // Caso 11: o aviso depois do seed continua a pilha (37 -> 38), nao reinicia.
  var ev = room.event({ agent: 'qoder', id: 'qoder:z', state: 'working',
    event: 'PreToolUse' }, now);
  assert.strictEqual(ev.tokens, 38, 'caso 11: tokens ' + ev.tokens);
  assert.strictEqual(ev.label, 'Ontem',
    'caso 11: sem title nem cwd o nome tem de continuar o mesmo');
  ok('caso 11: aviso apos seed -> pilha 38 e o nome velho preservado');

  // Caso 12: dump -> load numa sala nova = mesmas mesas, mesmas pilhas, paradas.
  var dump = room.dump();
  assert.deepStrictEqual(dump, [{ id: 'qoder:z', agent: 'qoder', label: 'Ontem',
    folder: 'p', tokens: 38, updatedAt: now, side: false }], 'caso 12: conteudo do dump');
  var roomB = new Room({ art: art, qoder: qoder });
  roomB.load(dump);
  assert.deepStrictEqual(roomB.dump(), dump, 'caso 12: load(dump()) mudou a sala');
  assert.strictEqual(roomB.sessions()[0].state, 'idle', 'caso 12: a mesa nao voltou parada');
  assert.strictEqual(roomB.sessions()[0].doing, '', 'caso 12: mesa parada com balao');
  roomB.load(dump);
  assert.deepStrictEqual(roomB.dump(), dump, 'caso 12: load duas vezes duplicou algo');
  ok('caso 12: dump/load guardam mesas, pilhas e nomes, tudo parado');

  // Caso 13: restaurar nao reaviva conversa apagada -> o primeiro tick tira.
  var morto = { title: function () { return ''; }, exists: function () { return false; } };
  var roomC = new Room({ art: art, qoder: morto });
  roomC.load([{ id: 'qoder:morto', agent: 'qoder', label: 'Morto', folder: 'm',
    tokens: 5, updatedAt: now - 1000 }]);
  assert.strictEqual(roomC.sessions().length, 1, 'caso 13: a mesa nem entrou no load');
  assert.deepStrictEqual(roomC.tick(now), { changed: [], gone: ['qoder:morto'] },
    'caso 13: o primeiro tick nao tirou a mesa apagada');
  assert.deepStrictEqual(roomC.sessions(), [], 'caso 13: a sessao sumiu de sessions()');
  ok('caso 13: load de conversa apagada -> gone no primeiro tick');
})();

// ------------------------------------------ leitores quebrados e corpos ruins

(function () {
  // Leitor que lanca erro em tudo: a mesa entra na sala pelo cwd e fica como esta.
  var explosivo = {
    note: function () { throw new Error('pasta queimada'); },
    title: function () { throw new Error('leitura'); },
    exists: function () { throw new Error('stat'); },
    activity: function () { throw new Error('stat'); },
    refresh: function () { throw new Error('banco fechado'); }
  };
  var room = new Room({ art: art, antigravity: explosivo, qoder: explosivo });
  var s = room.event({ agent: 'antigravity', id: 'antigravity:eeee5555',
    state: 'working', event: 'PostToolUse', cwd: '/home/x/proj' }, T0);
  assert.ok(s, 'leitor que lanca erro impediu a mesa de entrar');
  assert.strictEqual(s.label, 'proj', 'sem title (que lancou), a pasta do cwd nao batizou');
  assert.deepStrictEqual(room.tick(T0 + 1), { changed: [], gone: [] },
    'tick com leitor explosivo mexeu na sala');
  assert.strictEqual(room.sessions().length, 1, 'leitor explosivo sumiu com a mesa');
  ok('leitores lancando erro: nada derruba a sala e nada e reenviado');

  // Atividade esparso e exists devolvendo nada: a mesa fica exatamente como esta.
  var junk = null;
  var bagunca = {
    title: function () { return ''; },
    exists: function () { return undefined; },
    activity: function () { return junk; }
  };
  var room2 = new Room({ art: art, antigravity: bagunca });
  var base = room2.event({ agent: 'antigravity', id: 'antigravity:ffff6666',
    state: 'working', event: 'PreInvocation', cwd: 'C:\\p\\pasta' }, T0);
  assert.deepStrictEqual([base.label, base.state], ['pasta', 'working'], 'extra: base');
  [42, 'x', null, undefined, [], { kind: 'task' }, { at: T0 + 10 },
    { kind: 'banana', at: T0 + 10 }, { kind: 'task', at: 'agora' },
    { kind: 'task', at: T0 - 10 }].forEach(function (valor) {
    junk = valor;
    assert.deepStrictEqual(room2.tick(T0 + 1), { changed: [], gone: [] },
      'extra: atividade ' + JSON.stringify(valor) + ' mudou a sala');
  });
  junk = { kind: 'task', at: T0 + 10 };
  assert.strictEqual(room2.tick(T0 + 20).changed.length, 1,
    'extra: atividade valida ficou sem efeito');
  ok('atividade e exists esparso: so valores no formato mexem na mesa');

  // Corpos fora da tabela nunca criam mesa.
  var room3 = new Room({ art: art });
  [null, undefined, 'texto', 42, [], {},
    { agent: 'desconhecido', id: 'desconhecido:x', state: 'working', event: 'Stop' },
    { agent: 'toString', id: 'toString:x', state: 'working', event: 'constructor' },
    { agent: 'qoder', id: 'antigravity:x', state: 'working', event: 'Stop' },
    { agent: 'qoder', id: 'qoder:', state: 'working', event: 'Stop' },
    { agent: 'qoder', id: 'qoder:x', state: 5, event: 'Stop' },
    { agent: 'qoder', id: 'qoder:x', state: '', event: 'Stop' },
    { agent: 'qoder', id: 'qoder:x', event: 'Stop' },
    { agent: 'qoder', id: 'qoder:x', state: 'working', event: 'Stop', error: 'sim' },
    { agent: 'qoder', id: 'qoder:x', state: 'working', event: 'QualquerCoisa' },
    { agent: 'antigravity', id: 'antigravity:x', state: 'working', event: 'PreToolUse' }
  ].forEach(function (corpo, i) {
    assert.strictEqual(room3.event(corpo, T0), null, 'corpo ruim ' + i + ' criou mesa');
  });
  assert.deepStrictEqual(room3.sessions(), [], 'corpos ruins deixaram rastro');
  assert.strictEqual(room3.seed(null), null, 'seed de null devolveu sessao');
  assert.strictEqual(room3.seed({ id: 'qoder:x' }), null, 'seed sem agent devolveu sessao');
  assert.strictEqual(room3.seed({ id: 'antigravity:x', agent: 'qoder' }), null,
    'seed com id de outro agente devolveu sessao');
  room3.load('nada');
  room3.load([{ id: 'qoder:x' }]);
  assert.deepStrictEqual(room3.sessions(), [], 'load de lixo criou mesa');
  ok('corpos e fatos fora da tabela: null para todo lado, sala limpa');

  // Sala sem leitores nenhum: o cwd batiza, o placeholder nunca e o id cru.
  var solo = new Room({ art: art });
  var comPasta = solo.event({ agent: 'qoder', id: 'qoder:gggg7777', state: 'working',
    event: 'Stop', cwd: 'D:\\work\\sozinho' }, T0);
  assert.strictEqual(comPasta.label, 'sozinho', 'sem title, a pasta do cwd batizou errado');
  var semPasta = solo.event({ agent: 'qoder', id: 'qoder:abcdef9999', state: 'idle',
    event: 'SessionEnd' }, T0 + 1);
  assert.strictEqual(semPasta.label, 'conversa cdef9999',
    'sem title nem cwd a placa mostrou o id cru');
  assert.deepStrictEqual(solo.tick(T0 + 2), { changed: [], gone: [] },
    'sem leitores a mesa tem de ficar na sala');
  assert.strictEqual(solo.sessions().length, 2, 'sem leitores a mesa sumiu');
  ok('sola sem leitores: cwd batiza, placeholder cobre, nada sai da sala');
})();

// ----------------------- fix 1 (revisao): so os estados que a pagina desenha

(function () {
  var qoder = { title: function () { return 'Viva'; }, exists: function () { return true; } };
  var room = new Room({ art: art, qoder: qoder });
  var alive = room.event({ agent: 'qoder', id: 'qoder:viva0001', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\p\\viva' }, T0);
  assert.strictEqual(alive.tokens, 1, 'fix 1: base working deveria somar pilha 1');

  // Estado fora da lista (inclusive chave herdada de objeto plano) nao cria, nao
  // move, nao soma pilha e nao aparece em sessions() nem em dump().
  ['toString', 'constructor', '', 'voando', 'Working', 'working '].forEach(function (state) {
    assert.strictEqual(room.event({ agent: 'qoder', id: 'qoder:viva0001', state: state,
      event: 'Stop' }, T0 + 1000), null,
      'fix 1: state ' + JSON.stringify(state) + ' na mesa viva devolveu sessao');
    assert.strictEqual(room.event({ agent: 'qoder', id: 'qoder:outra9999', state: state,
      event: 'Stop', cwd: 'C:\\p\\x' }, T0 + 1000), null,
      'fix 1: state ' + JSON.stringify(state) + ' no id novo devolveu sessao');
  });
  var after = room.sessions();
  assert.strictEqual(after.length, 1, 'fix 1: estado fora da lista criou mesa');
  assert.strictEqual(after[0].tokens, 1, 'fix 1: estado fora da lista mexeu na pilha');
  assert.strictEqual(after[0].updatedAt, T0, 'fix 1: estado fora da lista moveu a mesa');
  assert.deepStrictEqual(room.dump(), [{ id: 'qoder:viva0001', agent: 'qoder',
    label: 'Viva', folder: 'viva', tokens: 1, updatedAt: T0, side: false }], 'fix 1: dump poluido');
  assert.deepStrictEqual(room.tick(T0 + 2000), { changed: [], gone: [] },
    'fix 1: tick depois dos estados ruins mexeu na sala');
  ok('fix 1: toString/vazio/voando e so os 11 estados da pagina viram mesa');
})();

// ------------------------ fix 2 (revisao): nunca guardar mesa sem sessao

(function () {
  // Arte quebrada: sessions.make lanca em qualquer fato. Nada pode lançar: as
  // quatro portas ficam silenciosas e a sala continua vazia por dentro.
  var broken = new Room({ art: {}, qoder: { title: function () { return 'x'; },
    exists: function () { return true; } } });
  assert.strictEqual(broken.event({ agent: 'qoder', id: 'qoder:rota0001', state: 'working',
    event: 'Stop', cwd: 'C:\\p' }, T0), null, 'fix 2: event com arte quebrada lancou sessao');
  assert.strictEqual(broken.seed({ id: 'qoder:rota0002', agent: 'qoder', label: 'L',
    folder: 'f', tokens: 2, updatedAt: T0 }), null, 'fix 2: seed com arte quebrada lancou sessao');
  assert.deepStrictEqual(broken.sessions(), [], 'fix 2: sessions com arte quebrada');
  assert.deepStrictEqual(broken.dump(), [], 'fix 2: dump com arte quebrada');
  assert.deepStrictEqual(broken.tick(T0 + 1), { changed: [], gone: [] },
    'fix 2: tick com arte quebrada');
  assert.strictEqual(Object.keys(broken.desks).length, 0,
    'fix 2: a sala registrou a mesa ANTES de a sessao nascer (ordem errada)');
  broken.load([{ id: 'qoder:rota0003', agent: 'qoder', label: 'L', folder: 'f',
    tokens: 1, updatedAt: T0 }]);
  assert.deepStrictEqual(broken.sessions(), [], 'fix 2: load com arte quebrada criou mesa');

  // Defesa em profundidade: se uma mesa sem sessao aparecer no mapa por
  // qualquer caminho, sessions(), dump() e tick() a pulam em vez de explode.
  var ghost = new Room({ art: art, qoder: { title: function () { return 'y'; },
    exists: function () { return true; } } });
  ghost.desks['qoder:fantasma'] = { session: null, agent: 'qoder', folder: 'f', kind: '' };
  var viva = ghost.event({ agent: 'qoder', id: 'qoder:real0001', state: 'idle',
    event: 'Stop', cwd: 'C:\\p\\real' }, T0);
  assert.ok(viva, 'fix 2: mesa valida ao lado da fantasma nao entrou');
  assert.deepStrictEqual(ghost.sessions().length, 1, 'fix 2: sessions devolveu mesa sem sessao');
  assert.strictEqual(ghost.dump().length, 1, 'fix 2: dump incluiu mesa sem sessao');
  assert.deepStrictEqual(ghost.tick(T0 + 1), { changed: [], gone: [] },
    'fix 2: tick quebrou (ou reenviou) na mesa sem sessao');
  ok('fix 2: arte quebrada nao grava mesa; mesa sem sessao fica invisivel');
})();

// ---------------- fix 3 (revisao): uma escrita aplicada nao reacende no tick

(function () {
  var writeAt = T0 + 5000;
  var act = null;
  var ag = { note: function () {}, title: function () { return 'AG'; },
    exists: function () { return true; }, activity: function () { return act; } };
  var room = new Room({ art: art, antigravity: ag });
  room.event({ agent: 'antigravity', id: 'antigravity:duplo001', state: 'attention',
    event: 'Stop', cwd: 'C:\\p\\duplo' }, T0);
  act = { kind: 'task', at: writeAt };
  var applied = room.tick(writeAt + 1);
  assert.strictEqual(applied.changed.length, 1, 'fix 3: a escrita nao foi aplicada no tick');
  assert.strictEqual(applied.changed[0].updatedAt, writeAt, 'fix 3: updatedAt da escrita');

  // Aviso com relogio igual ao da escrita ja aplicada: a escrita nao pode
  // reacender a mesa no tick seguinte.
  var same = room.event({ agent: 'antigravity', id: 'antigravity:duplo001', state: 'idle',
    event: 'Stop' }, writeAt);
  assert.strictEqual(same.updatedAt, writeAt, 'fix 3: now == escrita mudou o updatedAt');
  assert.deepStrictEqual(room.tick(writeAt + 1000), { changed: [], gone: [] },
    'fix 3: a escrita reacendeu a mesa depois de um aviso com now == at');

  // Aviso com relogio ABAIXO da escrita aplicada (aviso atrasado): o tempo da
  // mesa nao pode voltar para tras, senao a mesma escrita vale de novo.
  var late = room.event({ agent: 'antigravity', id: 'antigravity:duplo001', state: 'idle',
    event: 'Stop' }, writeAt - 1000);
  assert.strictEqual(late.updatedAt, writeAt,
    'fix 3: aviso mais velho trouxe o updatedAt para tras');
  assert.deepStrictEqual(room.tick(writeAt + 2000), { changed: [], gone: [] },
    'fix 3: a mesma escrita reacendeu a mesa depois de um aviso atrasado');
  ok('fix 3: updatedAt nunca para tras; escrita aplicada nao reenvia a mesa');
})();

// ---------------- fix C (revisao): teto de mesas vivas, corte em silencio

(function () {
  // O valor planejado e 64: o triplo das 18 mesas da pagina, e o teto do arquivo
  // de estado e 18 — o corte da sala nunca pode derrubar uma mesa que o arquivo
  // ainda guardaria.
  assert.strictEqual(DESKS_MAX, 64, 'fix C: o teto de mesas nao e 64');

  var viu = [];
  var qoder = {
    title: function () { return ''; },
    exists: function (id) { viu.push(id); return true; }
  };
  var room = new Room({ art: art, qoder: qoder });

  // Enche a sala com ids inventados (o numero da revisao: 500 POSTs de mentira),
  // cada um mais novo que o anterior.
  for (var i = 1; i <= 500; i++) {
    var pad = ('000' + i).slice(-4);
    room.event({ agent: 'qoder', id: 'qoder:inven' + pad, state: 'working',
      event: 'PreToolUse', cwd: 'C:\\p\\inven' }, T0 + i * 1000);
  }
  assert.ok(Object.keys(room.desks).length <= DESKS_MAX,
    'fix C: a sala passou do teto (' + Object.keys(room.desks).length + ' mesas)');
  assert.strictEqual(Object.keys(room.desks).length, DESKS_MAX,
    'fix C: a sala nao encheu ate o teto');
  assert.strictEqual(room.sessions().length, DESKS_MAX, 'fix C: sessions() acima do teto');
  // As mais novas ficam (inven0500..0437); as mais velhas caem.
  assert.ok(room.desks['qoder:inven0500'], 'fix C: a mesa mais nova foi cortada');
  assert.ok(!room.desks['qoder:inven0001'], 'fix C: a mesa mais velha ficou');
  // O corte e em silencio: os leitores nao viram os cortados partirem (o tick so
  // pergunta pelas mesas que ficaram na sala, e nenhuma delas apareceu em gone).
  var t = room.tick(T0 + 600000);
  assert.deepStrictEqual(t.gone, [], 'fix C: o corte vazou como gone para a pagina');
  assert.strictEqual(viu.length, DESKS_MAX,
    'fix C: o tick pergunta por mesas que nao estao mais na sala');

  // Um id cortado que voltar a dar sinal nao e a mesma mesa de antes (o teto nao
  // guarda defuntos), mas isso e reentrada normal: tokens comecam em 1 porque o
  // aviso e de trabalho. O que nao pode e uma mesa VIVA de verdade piscar: a mais
  // recente do lote sobreviveu com a pilha inteira.
  var viva = room.sessions().filter(function (s) {
    return s.id === 'qoder:inven0500';
  })[0];
  assert.strictEqual(viva.tokens, 1, 'fix C: a pilha da mesa mais nova se perdeu');

  // Empate deterministico: com updateAt iguais, sai o menor id — mesmo quando ele
  // foi o ULTIMO a chegar (a ordem de chegada nao manda).
  var sala2 = new Room({ art: art, qoder: qoder });
  var at = T0 + 700000;
  for (var w = 0; w < DESKS_MAX - 1; w++) {
    sala2.event({ agent: 'qoder', id: 'qoder:emp' + ('000' + w).slice(-4), state: 'idle',
      event: 'Stop' }, at);
  }
  sala2.event({ agent: 'qoder', id: 'qoder:aaa', state: 'idle', event: 'Stop' }, at);
  assert.strictEqual(Object.keys(sala2.desks).length, DESKS_MAX, 'fix C: a sala nao encheu');
  sala2.event({ agent: 'qoder', id: 'qoder:zzz', state: 'idle', event: 'Stop' }, at);
  assert.strictEqual(Object.keys(sala2.desks).length, DESKS_MAX, 'fix C: o empate passou do teto');
  assert.ok(!sala2.desks['qoder:aaa'],
    'fix C: no empate nao saiu o menor id (saiu pela ordem de chegada?)');
  assert.ok(sala2.desks['qoder:zzz'] && sala2.desks['qoder:emp0000'],
    'fix C: o corte do empate pegou outra mesa');
  ok('fix C: teto de 64 mesas, corte em silencio, mais novas ganham, empate pelo id');
})();

// ------------- fix D2 (revisao): a pasta congela no nascimento da mesa (roupa estavel)

(function () {
  var qoder = { title: function () { return ''; }, exists: function () { return true; } };

  // A identidade da roupa: os slots de camisa e calca (a pele tambem muda com o
  // brilho do monitor, que nao e roupa).
  function roupa(session) {
    return session.slots['11'] + '/' + session.slots['12'];
  }

  var room = new Room({ art: art, qoder: qoder });

  // A mesa nasce com a pasta do primeiro aviso; a roupa sai dela (colorsFor).
  var n1 = room.event({ agent: 'qoder', id: 'qoder:roupa001', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\trabalho\\pasta-boa' }, T0);
  var cores = agents.colorsFor('qoder:roupa001', 'pasta-boa');
  assert.strictEqual(roupa(n1), cores.shirt + '/' + cores.pants,
    'fix D2: a roupa nao veio da pasta do primeiro aviso');

  // Um aviso depois com OUTRA pasta nao troca a roupa (nem o folder do dump).
  var n2 = room.event({ agent: 'qoder', id: 'qoder:roupa001', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\outra\\pasta-nova' }, T0 + 1000);
  assert.strictEqual(roupa(n2), roupa(n1),
    'fix D2: a roupa mudou quando a pasta do aviso mudou');
  assert.notStrictEqual(roupa(n2), (function () {
    var outras = agents.colorsFor('qoder:roupa001', 'pasta-nova');
    return outras.shirt + '/' + outras.pants;
  })(), 'fix D2: a mesa ja vestia a roupa da pasta nova (freeze nao pegou?)');
  var dumpRoupa = room.dump().filter(function (d) { return d.id === 'qoder:roupa001'; })[0];
  assert.strictEqual(dumpRoupa.folder, 'pasta-boa',
    'fix D2: o folder da mesa foi trocado pelo do aviso novo');

  // Mesa semeada sem pasta (folder '') congela em '' mesmo quando o primeiro
  // aviso traz cwd: a roupa e a do id e nao vira outra na primeira tarefa.
  var room2 = new Room({ art: art, antigravity: {
    title: function () { return ''; }, exists: function () { return true; } } });
  var semeada = room2.seed({ id: 'antigravity:sem-pasta', agent: 'antigravity',
    label: '', folder: '', tokens: 2, updatedAt: T0 });
  var roupaId = roupa(semeada);
  var comPasta = room2.event({ agent: 'antigravity', id: 'antigravity:sem-pasta',
    state: 'idle', event: 'Stop', cwd: 'C:\\p\\video' }, T0 + 1000);
  assert.strictEqual(roupa(comPasta), roupaId,
    'fix D2: mesa semeada sem pasta trocou de roupa ao receber o primeiro cwd');
  assert.strictEqual(room2.dump()[0].folder, '',
    'fix D2: seed sem pasta ganhou folder do aviso');
  // A placa, essa sim, e livre: sem title, o label usa a pasta do aviso atual.
  assert.strictEqual(comPasta.label, 'video',
    'fix D2: o label nao usou a pasta do aviso (congela so a roupa, nao a placa)');

  // Mesa nova sem cwd no primeiro aviso congela em '' e o aviso seguinte com cwd
  // nao reabre a roupa (mesma regra, dois caminhos).
  var room3 = new Room({ art: art, qoder: qoder });
  var s0 = room3.event({ agent: 'qoder', id: 'qoder:nuca0001', state: 'idle',
    event: 'Stop' }, T0);
  var s1 = room3.event({ agent: 'qoder', id: 'qoder:nuca0001', state: 'idle',
    event: 'UserPromptSubmit', cwd: 'C:\\mudou\\depois' }, T0 + 1000);
  assert.strictEqual(roupa(s1), roupa(s0),
    'fix D2: cwd tardio trocou a roupa de mesa sem pasta');
  assert.strictEqual(room3.dump()[0].folder, '',
    'fix D2: cwd tardio trocou o folder congelado');
  ok('fix D2: pasta/roupa congelam no nascimento; a placa continua livre');
})();

// ------------------------------------------------ visualizacao e TTL de attention
(function () {
  var viewedAtValue = 0;
  var room = new Room({
    art: art,
    attentionTtlMs: 300000,
    antigravity: {
      title: function () { return 'Chat AG'; },
      exists: function () { return true; },
      viewedAt: function () { return viewedAtValue; }
    }
  });
  var s1 = room.event({ agent: 'antigravity', id: 'antigravity:view0001',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\video' }, T0);
  assert.strictEqual(s1.doing, 'respondeu');
  assert.deepStrictEqual(room.tick(T0 + 10000), { changed: [], gone: [] },
    'antes de visualizar e antes do TTL deve continuar attention');

  viewedAtValue = T0 + 15000;
  var res = room.tick(T0 + 16000);
  assert.strictEqual(res.changed.length, 1, 'ao visualizar, attention deve virar idle');
  assert.strictEqual(res.changed[0].state, 'idle');
  assert.strictEqual(res.changed[0].doing, '');

  // Sem viewedAt (ex.: Qoder), o TTL de 5 min apaga attention sozinho
  var room2 = new Room({ art: art, attentionTtlMs: 300000 });
  room2.event({ agent: 'qoder', id: 'qoder:ttl0001',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\q' }, T0);
  assert.deepStrictEqual(room2.tick(T0 + 299000), { changed: [], gone: [] },
    'antes de 5 min nao expira');
  var exp = room2.tick(T0 + 300000);
  assert.strictEqual(exp.changed.length, 1, 'apos 5 min attention deve virar idle');
  assert.strictEqual(exp.changed[0].state, 'idle');

  // Visualizacao colada no fim do turno: o app marca o "visto" e o hook avisa
  // a sala por caminhos diferentes, entao a ordem dos dois pode se inverter por
  // segundos. Ate 5 s antes do aviso conta como visto; mais velha, nao.
  var near = T0 - 6000;
  var room3 = new Room({
    art: art,
    attentionTtlMs: 300000,
    qoder: {
      title: function () { return 'Chat Q'; },
      exists: function () { return true; },
      viewedAt: function () { return near; }
    }
  });
  room3.event({ agent: 'qoder', id: 'qoder:perto001',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\q' }, T0);
  assert.deepStrictEqual(room3.tick(T0 + 2000), { changed: [], gone: [] },
    'visto 6 s antes do fim do turno nao pode apagar o balao');
  near = T0 - 4000;
  var close = room3.tick(T0 + 4000);
  assert.strictEqual(close.changed.length, 1, 'visto 4 s antes do fim do turno conta como visto');
  assert.strictEqual(close.changed[0].state, 'idle');
  ok('attention apaga ao visualizar (viewedAt, com 5 s de folga) ou apos TTL de 5 min');

  // Janela lateral terminada e ja lida: a mesa esvazia na hora, sem esperar o X na
  // janelinha. `attention` e estado de espera, entao o relogio de silencio (`sideQuietMs`)
  // nao a toca — sem esta regra a mesa ficaria na tela ate ele fechar a aba, que e
  // exatamente a reclamacao do Yury de 2026-12-28 ("finalizou a janelinha, finalizou a mesa").
  var visto = 0;
  var room4 = new Room({
    art: art,
    attentionTtlMs: 300000,
    qoder: {
      title: function () { return 'Lateral'; },
      exists: function () { return true; },
      isSide: function () { return true; },
      viewedAt: function () { return visto; }
    }
  });
  var born = room4.event({ agent: 'qoder', id: 'qoder:sideview01',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\side' }, T0);
  assert.strictEqual(born.side, true, 'a mesa nasceu lateral');
  assert.deepStrictEqual(room4.tick(T0 + 60000), { changed: [], gone: [] },
    'lateral terminada e nao lida continua na tela (ainda deve o balao de espera)');
  visto = T0 + 61000;
  var left = room4.tick(T0 + 62000);
  assert.deepStrictEqual(left, { changed: [], gone: ['qoder:sideview01'] },
    'lateral terminada e lida sai da sala no tique seguinte');
  assert.strictEqual(room4.desks['qoder:sideview01'], undefined, 'a mesa foi apagada');

  // O mesmo aviso num chat PRINCIPAL nao pode esvaziar mesa nenhuma: a espera dele e a
  // ideia 3 (balao chamando por ele), e ele deixa chats abertos o dia inteiro.
  var room5 = new Room({
    art: art,
    attentionTtlMs: 300000,
    qoder: {
      title: function () { return 'Principal'; },
      exists: function () { return true; },
      isSide: function () { return false; },
      viewedAt: function () { return T0 + 1000; }
    }
  });
  room5.event({ agent: 'qoder', id: 'qoder:mainview01',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\q' }, T0);
  var stayed = room5.tick(T0 + 2000);
  assert.strictEqual(stayed.gone.length, 0, 'chat principal nunca sai por ter sido lido');
  assert.strictEqual(stayed.changed[0].state, 'idle', 'chat lido so apaga o balao');
  ok('side task terminada e lida esvazia a mesa; chat principal so apaga o balao');
})();

// ------------------------------------------------------------------ claude code
(function () {
  var room = new Room({ art: art });
  var desk = room.event({
    agent: 'claude',
    id: 'claude:sess-1',
    event: 'PreToolUse',
    state: 'working',
    cwd: 'C:\\repo\\app-claude'
  }, T0);
  assert.ok(desk, 'claude: room.event devolveu null');
  assert.strictEqual(desk.agent, 'claude', 'claude: agent');
  assert.strictEqual(desk.label, 'app-claude', 'claude: label deve ser app-claude');
  assert.strictEqual(desk.state, 'working', 'claude: state');

  var withSub = room.event({
    agent: 'claude',
    id: 'claude:sess-1',
    event: 'PreToolUse',
    state: 'working',
    helper: 'sub',
    call: 'c-sub'
  }, T0 + 100);
  assert.deepStrictEqual(withSub.helpers, ['sub'], 'claude: aceita helper sub');

  var withSup = room.event({
    agent: 'claude',
    id: 'claude:sess-1',
    event: 'PreToolUse',
    state: 'working',
    helper: 'sup',
    call: 'c-sup'
  }, T0 + 200);
  assert.deepStrictEqual(withSup.helpers, ['sub', 'sup'], 'claude: aceita helper sup');

  var stopped = room.event({
    agent: 'claude',
    id: 'claude:sess-1',
    event: 'Stop',
    state: 'attention'
  }, T0 + 300);
  assert.strictEqual(stopped.state, 'attention', 'claude: Stop -> attention');
  assert.deepStrictEqual(stopped.helpers, [], 'claude: Stop limpa helpers');
  ok('claude code: cria mesa com label app-claude, aceita sub/sup e Stop -> attention');
})();

// ------------------------------------------------ expiracao de error
(function () {
  var viewedAtVal = 0;
  var room = new Room({
    art: art,
    errorTtlMs: 600000,
    antigravity: {
      title: function () { return 'Chat Erro'; },
      exists: function () { return true; },
      viewedAt: function () { return viewedAtVal; }
    }
  });
  room.event({ agent: 'antigravity', id: 'antigravity:err0001',
    state: 'error', event: 'PostToolUse', error: true, cwd: 'C:\\p\\e' }, T0);
  assert.deepStrictEqual(room.tick(T0 + 2500), { changed: [], gone: [] },
    'error nao deve expirar em 2,5 s');

  viewedAtVal = T0 + 1000;
  var seenRes = room.tick(T0 + 3000);
  assert.strictEqual(seenRes.changed.length, 1, 'error deve voltar para idle ao visualizar');
  assert.strictEqual(seenRes.changed[0].state, 'idle');

  var room2 = new Room({ art: art, errorTtlMs: 600000 });
  room2.event({ agent: 'qoder', id: 'qoder:err0002',
    state: 'error', event: 'PostToolUse', cwd: 'C:\\p\\e' }, T0);
  assert.deepStrictEqual(room2.tick(T0 + 599000), { changed: [], gone: [] },
    'error nao deve expirar antes de errorTtlMs');
  var expRes = room2.tick(T0 + 600000);
  assert.strictEqual(expRes.changed.length, 1, 'error deve voltar para idle apos errorTtlMs');
  assert.strictEqual(expRes.changed[0].state, 'idle');
  ok('error: nao expira em 2,5 s e volta a idle ao visualizar ou apos errorTtlMs');
})();

// ------------------------------------------- mesa presa em working / thinking
(function () {
  var roomNoReader = new Room({ art: art, staleWorkMs: 180000 });
  roomNoReader.event({ agent: 'claude', id: 'claude:stale1',
    state: 'working', event: 'PreToolUse', helper: 'sub', call: 'c1', cwd: 'C:\\p\\s' }, T0);
  roomNoReader.event({ agent: 'qoder', id: 'qoder:stale2',
    state: 'thinking', event: 'UserPromptSubmit', cwd: 'C:\\p\\s' }, T0);
  assert.deepStrictEqual(roomNoReader.tick(T0 + 10000), { changed: [], gone: [] },
    'working/thinking deve continuar apos 10 s');

  var calmed = roomNoReader.tick(T0 + 180000);
  assert.strictEqual(calmed.changed.length, 2, 'ambas mesas presas devem voltar para idle apos staleWorkMs');
  assert.strictEqual(calmed.changed[0].state, 'idle');
  assert.deepStrictEqual(calmed.changed[0].helpers, [], 'helpers devem limpar ao voltar para idle');
  assert.strictEqual(calmed.changed[1].state, 'idle');

  var act = null;
  var roomAg = new Room({
    art: art,
    staleWorkMs: 180000,
    antigravity: {
      title: function () { return 'AG'; },
      exists: function () { return true; },
      activity: function () { return act; }
    }
  });
  roomAg.event({ agent: 'antigravity', id: 'antigravity:stale3',
    state: 'working', event: 'PostToolUse', cwd: 'C:\\p\\s' }, T0);
  act = { kind: 'task', at: T0 - 5000, open: true };
  roomAg.tick(T0 + 200000);
  assert.strictEqual(roomAg.sessions()[0].state, 'working',
    'nao deve voltar para idle se houver tarefa aberta (open: true)');
  assert.deepStrictEqual(roomAg.tick(T0 + 201000), { changed: [], gone: [] },
    'tarefa aberta nao deve reenviar a mesa no tick seguinte');
  act = null;
  var settled = roomAg.tick(T0 + 205000);
  assert.strictEqual(settled.changed.length, 1, 'sem tarefa aberta e apos staleWorkMs deve voltar para idle');
  assert.strictEqual(settled.changed[0].state, 'idle');
  ok('staleWorkMs: working/thinking fica em 10 s, volta para idle apos 3 min, respeita open:true');
})();

// --------------------------------------------------- wait e question (notification)
(function () {
  var act = null;
  var viewedAtVal = 0;
  var room = new Room({
    art: art,
    attentionTtlMs: 300000,
    antigravity: {
      title: function () { return 'AG Wait'; },
      exists: function () { return true; },
      activity: function () { return act; },
      viewedAt: function () { return viewedAtVal; }
    }
  });

  room.event({ agent: 'antigravity', id: 'antigravity:wait01',
    state: 'working', event: 'PreInvocation', helper: 'sub', call: 'w1', cwd: 'C:\\p\\w' }, T0);
  act = { kind: 'wait', at: T0 + 1000, wait: true };
  var wRes = room.tick(T0 + 2000);
  assert.strictEqual(wRes.changed.length, 1, 'wait deve mudar mesa para notification');
  assert.strictEqual(wRes.changed[0].state, 'notification');
  assert.strictEqual(wRes.changed[0].doing, 'esperando você');
  assert.deepStrictEqual(wRes.changed[0].helpers, [], 'notification limpa helpers');

  act = null;
  var wEnd = room.tick(T0 + 3000);
  assert.strictEqual(wEnd.changed.length, 1, 'quando wait termina (null), mesa volta para idle');
  assert.strictEqual(wEnd.changed[0].state, 'idle');

  // Mesa em attention (Stop) -> question sobe para notification; viewedAt NAO apaga, mas TTL apaga.
  room.event({ agent: 'antigravity', id: 'antigravity:q01',
    state: 'attention', event: 'Stop', cwd: 'C:\\p\\q' }, T0);
  act = { kind: 'question', at: T0 + 500 };
  var qRes = room.tick(T0 + 600);
  assert.strictEqual(qRes.changed.length, 1, 'question deve subir attention para notification');
  assert.strictEqual(qRes.changed[0].state, 'notification');
  assert.strictEqual(qRes.changed[0].doing, 'esperando você');

  viewedAtVal = T0 + 1000;
  act = null;
  assert.deepStrictEqual(room.tick(T0 + 2000), { changed: [], gone: [] },
    'viewedAt NAO pode apagar pergunta em texto');

  var qExp = room.tick(T0 + 500 + 300000);
  assert.strictEqual(qExp.changed.length, 1, 'question deve expirar apos attentionTtlMs');
  assert.strictEqual(qExp.changed[0].state, 'idle');
  ok('wait e question: sobem para notification, wait volta a idle, question expira por TTL');
})();

// --------------------------------------------------- filtro de subagente fantasma
(function () {
  var isSub = true;
  var room = new Room({
    art: art,
    antigravity: {
      title: function () { return ''; },
      exists: function () { return true; },
      isSubagent: function () { return isSub; }
    }
  });

  // 1. Quando isSubagent retorna true, room.event retorna null e nao cria mesa.
  assert.strictEqual(room.event({
    agent: 'antigravity',
    id: 'antigravity:sub001',
    state: 'working',
    event: 'PreInvocation',
    cwd: 'C:\\p\\yurylabs'
  }, T0), null, 'subagente nao pode criar mesa no event');
  assert.strictEqual(room.sessions().length, 0, 'sala deve continuar vazia');

  // 2. Mesa nasce antes do arquivo existir (isSubagent false) e depois vira true -> tick remove.
  isSub = false;
  var born = room.event({
    agent: 'antigravity',
    id: 'antigravity:sub002',
    state: 'working',
    event: 'PreInvocation',
    cwd: 'C:\\p\\yurylabs'
  }, T0);
  assert.ok(born, 'mesa deveria nascer quando isSubagent ainda e false');
  assert.strictEqual(room.sessions().length, 1);

  isSub = true;
  var tickRes = room.tick(T0 + 2000);
  assert.deepStrictEqual(tickRes, { changed: [], gone: ['antigravity:sub002'] },
    'tick deve remover mesa fantasma quando isSubagent virar true');
  assert.strictEqual(room.sessions().length, 0, 'mesa fantasma deve sair da sala');
  ok('isSubagent: impede criacao no event e remove mesa fantasma no tick');
})();

// ------------------------------------------- side task: o selo do leitor chega
// ------------------------------------------- na mesa, no dump e na reabertura
(function () {
  var side = false;
  var qoder = {
    title: function () { return 'Janela lateral'; },
    exists: function () { return true; },
    isSide: function () { return side; }
  };
  var room = new Room({ art: art, qoder: qoder });
  var body = { agent: 'qoder', id: 'qoder:side1', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\p\\lateral' };

  var first = room.event(body, T0);
  assert.strictEqual(first.side, false, 'side: mesa nascida antes da consulta nao e lateral');

  // O banco confirma depois (a consulta do servidor roda no tick do servidor).
  side = true;
  var up = room.tick(T0 + 1000);
  assert.strictEqual(up.changed.length, 1, 'side: confirmar a janela tem de reenviar a mesa');
  assert.strictEqual(up.changed[0].side, true, 'side: a sessao nao trouxe o selo');
  assert.strictEqual(room.sessions()[0].side, true, 'side: a mesa na sala sem o selo');

  // Pegadico: a consulta que volta a dizer false (banco trocado, leitura suspeita)
  // nao pode tirar o prisma da mesa no meio do expediente.
  side = false;
  var quiet = room.tick(T0 + 2000);
  assert.deepStrictEqual(quiet, { changed: [], gone: [] }, 'side: tick que nao muda nada reenviou');
  assert.strictEqual(room.sessions()[0].side, true, 'side: o selo se perdeu');

  // O dump leva o selo e o seed devolve a mesa lateral sem leitor nenhum.
  var row = room.dump()[0];
  assert.strictEqual(row.side, true, 'side: dump sem o selo');
  var cold = new Room({ art: art });
  var seeded = cold.seed(row);
  assert.strictEqual(seeded.side, true, 'side: seed nao reabriu a mesa como lateral');

  // Leitor sem o metodo (parcial, como o do Antigravity de antes) nao lanca e nao
  // marca nada: a mesa entra sem prisma.
  var plain = new Room({ art: art, qoder: { title: function () { return 'x'; },
    exists: function () { return true; } } });
  assert.strictEqual(plain.event({ agent: 'qoder', id: 'qoder:side2', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\p\\y' }, T0).side, false,
    'side: leitor sem isSide marcou a mesa como lateral');

  // O aviso de uma mesa que o banco ja conhece como lateral ja nasce com o prisma.
  var fast = new Room({ art: art, qoder: { title: function () { return 'y'; },
    exists: function () { return true; }, isSide: function () { return true; } } });
  assert.strictEqual(fast.event({ agent: 'qoder', id: 'qoder:side3', state: 'working',
    event: 'PreToolUse', cwd: 'C:\\p\\z' }, T0).side, true,
    'side: aviso de janela conhecida nao nasceu com o prisma');
  ok('side task: o selo chega do leitor, e pegadico, sobrevive ao dump e nao quebra leitor parcial');
})();

// ------------------------------------------- mesa lateral muda devolve a mesa: o
// ------------------------------------------- banco nunca marca a aba fechada, entao
// ------------------------------------------- o silencio e o relogio so dela
(function () {
  // O valor embarcado em lib/room.js (SIDE_QUIET_MS), fixado aqui de proposito:
  // mexer nele tem de ser decisao, nunca efeito colateral de outra regra. Baixado de
  // 15 para 3 min em 2026-12-27: medir o fechamento da aba nao deixa sinal nenhum
  // (banco, hook e log), entao o relogio e o unico juiz, e 15 min de fantasma na mesa
  // e o que ele reclamou. O painel ajust `sideQuietMin` (caso E cobre a porta).
  var QUIET = 3 * 60 * 1000;

  function mkReader(side, extra) {
    var reader = { title: function () { return 'Janela lateral'; },
      exists: function () { return true; }, isSide: function () { return side; } };
    for (var k in extra) reader[k] = extra[k];
    return reader;
  }

  function mk(side, extra, options) {
    var opts = { art: art, idleExpireMs: 0 };   // e assim que o painel dele esta
    opts.qoder = mkReader(side, extra);
    for (var k in options) opts[k] = options[k];
    return new Room(opts);
  }

  function enter(room, id, state, at) {
    return room.event({ agent: 'qoder', id: id, state: state || 'idle',
      event: 'Stop', cwd: 'C:\\p\\lado' }, at);
  }

  // A) o limite exato: um tique antes a mesa esta la, no tique do limite ela sai.
  var a = mk(true);
  enter(a, 'qoder:l1', 'idle', T0);
  assert.deepStrictEqual(a.tick(T0 + QUIET - 1), { changed: [], gone: [] },
    'side quieta: antes do limite a mesa ainda nao pode sair');
  assert.deepStrictEqual(a.tick(T0 + QUIET), { changed: [], gone: ['qoder:l1'] },
    'side quieta: a janela fechada tem de sair por `gone`, senao a pagina nao faz ela andar ate a porta');
  assert.strictEqual(a.sessions().length, 0, 'side quieta: a mesa ficou na sala');
  assert.deepStrictEqual(a.dump(), [], 'side quieta: o dump ainda guarda a mesa morta');

  // A volta: ele reabre a aba e manda outra pergunta, a mesa reabre com o prisma.
  var back = enter(a, 'qoder:l1', 'working', T0 + QUIET + 1000);
  assert.ok(back, 'side quieta: reabrir a aba nao reabriu a mesa');
  assert.strictEqual(back.side, true, 'side quieta: a mesa reaberta sem prisma');

  // B) conversa PRINCIPAL muda pelo mesmo tempo fica: e assim que ele usa o PC, com
  // `idleExpireMin: 0` — a mesa imortal da reclamacao e so das janelas laterais.
  var b = mk(false);
  enter(b, 'qoder:main1', 'idle', T0);
  assert.deepStrictEqual(b.tick(T0 + 40 * QUIET), { changed: [], gone: [] },
    'mesa principal: o teto lateral nao pode levar um chat que ele deixa aberto ha dias');

  // C) a mesa lateral que esta PEDINDO algo nao sai, por mais que o relogio ande.
  var c = mk(true, { activity: function () { return { kind: 'wait', wait: true, at: T0 }; } });
  enter(c, 'qoder:l2', 'idle', T0);
  var waiting = c.tick(T0 + QUIET);
  assert.deepStrictEqual(waiting.gone, [], 'side esperando: a mesa saiu enquanto esperava ele');
  assert.strictEqual(c.sessions()[0].state, 'notification', 'side esperando: nao virou espera');
  assert.strictEqual(c.desks['qoder:l2'].kind, 'wait', 'side esperando: perdeu o tipo da espera');
  assert.deepStrictEqual(c.tick(T0 + 10 * QUIET).gone, [],
    'side esperando: o teto nao vale para quem esta pedindo resposta');

  // D) atividade recente empurra o relogio: a janela trabalhou ate quase o limite.
  var d = mk(true);
  enter(d, 'qoder:l3', 'idle', T0);
  enter(d, 'qoder:l3', 'working', T0 + QUIET - 1000);
  assert.deepStrictEqual(d.tick(T0 + QUIET).gone, [],
    'side ativa: um aviso novo tinha de valer pelo relogio');

  // E) o teto e uma porta do Room, nao um numero solto no meio do tick.
  var e = mk(true, {}, { sideQuietMs: 1000 });
  enter(e, 'qoder:l4', 'idle', T0);
  assert.deepStrictEqual(e.tick(T0 + 999), { changed: [], gone: [] },
    'sideQuietMs: antes do teto escolhido a mesa ja saiu');
  assert.deepStrictEqual(e.tick(T0 + 1000).gone, ['qoder:l4'],
    'sideQuietMs: a porta do Room nao foi obedecida');

  // F) quem liga a limpeza geral continua sendo atendido nas mesas principais.
  var f = mk(false, {}, { idleExpireMs: 5 * 60 * 1000 });
  enter(f, 'qoder:main2', 'idle', T0);
  assert.deepStrictEqual(f.tick(T0 + 5 * 60 * 1000).gone, ['qoder:main2'],
    'idleExpireMs: a limpeza geral parou de valer para mesa principal');
  ok('mesa lateral: o silencio devolve a mesa, e espera e chat principal continuam intocaveis');
})();

// ---------------------------------------------------------------------- bionic
// O quarto agente nao tem hook nenhum (medido no bundle 1.2.7 do LM Studio): quem
// empurra os avisos dele e o leitor do banco, na batida do servidor. A sala nao pode
// saber a diferenca — mesma tabela de eventos, mesmos contratos de leitor.
(function () {
  var nome = 'Pentest de senhas via placa de video';
  var room = new Room({ art: art });
  var aceita = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
    'PostToolUseFailure', 'PreInvocation', 'PostInvocation', 'Stop', 'Notification',
    'SessionEnd'];
  for (var i = 0; i < aceita.length; i++) {
    var desk = room.event({ agent: 'bionic', id: 'bionic:ev-' + i, event: aceita[i],
      state: 'working', cwd: 'C:\\projetos\\artcraft' }, T0 + i);
    assert.ok(desk, 'bionic: a sala recusou o aviso ' + aceita[i]);
    assert.strictEqual(desk.agent, 'bionic', 'bionic: a placa diz o agente');
    assert.strictEqual(desk.label, 'artcraft', 'bionic: sem titulo, a pasta do projeto veste a placa');
  }
  assert.strictEqual(room.event({ agent: 'bionic', id: 'bionic:novo', event: 'TomeCafe',
    state: 'working' }, T0), null, 'bionic: aviso fora da tabela nao ganha mesa');
  ok('bionic: os dez avisos que o leitor emite acham mesa na sala, e o de fora cai');
})();

(function () {
  var vivo = true;
  var visto = 0;
  var reader = {
    title: function (id) { return id === 'bionic:cmp' ? '' : 'Maconha: lei e habeas corpus'; },
    exists: function () { return vivo; },
    viewedAt: function () { return visto; },
    isSubagent: function (id) { return id === 'bionic:cmp' || id === 'bionic:rev'; }
  };
  var room = new Room({ art: art, bionic: reader });

  // O filho transitorio e ajuda na mesa do pai, nunca mesa propria — nem quando o
  // leitor (ou um aviso na mao) tenta.
  assert.strictEqual(room.event({ agent: 'bionic', id: 'bionic:cmp', event: 'PreInvocation',
    state: 'working', helper: 'sub', call: 'cmp' }, T0), null,
    'bionic: a compactacao nao pode virar mesa');

  // A ajuda acende por call id e apaga por call id, do jeito que o leitor manda.
  var pai = room.event({ agent: 'bionic', id: 'bionic:m', event: 'PreToolUse',
    state: 'working', cwd: 'C:\\projetos\\artcraft' }, T0);
  assert.strictEqual(pai.label, 'Maconha: lei e habeas corpus',
    'bionic: o titulo do leitor manda na placa');
  var dois = room.event({ agent: 'bionic', id: 'bionic:m', event: 'PreInvocation',
    state: 'working', helper: 'sup', call: 'rev' }, T0 + 100);
  assert.deepStrictEqual(dois.helpers, ['sup'], 'bionic: o revisor e supervisor na mesa');
  var tres = room.event({ agent: 'bionic', id: 'bionic:m', event: 'PreInvocation',
    state: 'working', helper: 'sub', call: 'cmp' }, T0 + 200);
  assert.deepStrictEqual(tres.helpers, ['sup', 'sub'], 'bionic: os dois ajudam juntos');
  var fecha = room.event({ agent: 'bionic', id: 'bionic:m', event: 'PostInvocation',
    state: 'working', helper: 'sup', call: 'rev' }, T0 + 5000);
  assert.deepStrictEqual(fecha.helpers, ['sub'], 'bionic: o PostInvocation fecha so a conta dele');

  // Sem activity() nenhum, a mesa que o banco deixou trabalhando tem de parar sozinha.
  // O relogio da mesa e o do ultimo aviso (T0 + 5000), entao o corte de 3 min conta
  // dele para frente.
  var para = room.tick(T0 + 5000 + 3 * 60 * 1000);
  var stopped = null;
  for (var c = 0; c < para.changed.length; c++) {
    if (para.changed[c].id === 'bionic:m') stopped = para.changed[c];
  }
  assert.ok(stopped, 'bionic: a mesa parada nao apareceu no tick');
  assert.strictEqual(stopped.state, 'idle', 'bionic: tres minutos sem escrever = parado');
  assert.deepStrictEqual(stopped.helpers, [], 'bionic: sair do trabalho leva a ajuda embora');

  // O "respondeu" apaga quando ele abre o chat no app.
  var sala2 = new Room({ art: art, bionic: reader });
  sala2.event({ agent: 'bionic', id: 'bionic:at', event: 'Stop', state: 'attention' }, T0);
  assert.strictEqual(sala2.tick(T0 + 1000).changed.length, 0,
    'bionic: attention sem visto fica aceso');
  visto = T0 + 500;
  var limpa = sala2.tick(T0 + 1500);
  assert.strictEqual(limpa.changed.length, 1, 'bionic: o visto nao trocou a mesa');
  assert.strictEqual(limpa.changed[0].state, 'idle',
    'bionic: abrir o chat no app apaga o "respondeu"');

  // A conversa apagada no banco sai da sala pela porta do `exists`.
  vivo = false;
  assert.deepStrictEqual(sala2.tick(T0 + 2000).gone, ['bionic:at'],
    'bionic: linha apagada no banco tem de tirar a mesa da sala');
  ok('bionic: titulo, ajuda por call id, mesa parada, visto e saida da sala valem aqui tambem');
})();
// ------------------------------------------------------- bionic nao e janela lateral
(function () {
  // O Bionic nao tem side chat: se a mesa dele algum dia for marcada como janela
  // lateral, o corte de 15 min do silencio fecha ela sozinha e a placa some no meio
  // da conversa. Esta pinagem segura o contrario dos dois lados: a marca e o relogio.
  var reader = {
    recent: function () { return []; },
    newSides: function () { return []; },
    exists: function () { return true; }
  };
  var room = new Room({ art: art, bionic: reader });
  var t = 1000000;
  var mesa = room.event({ agent: 'bionic', id: 'bionic:lado', event: 'Stop',
    state: 'idle' }, t);
  assert.ok(mesa, 'bionic lado: a mesa nasceu');
  assert.strictEqual(mesa.side, false, 'bionic lado: a placa nao e de janela lateral');

  // 40 minutos de silencio: uma mesa de janela lateral ja teria saido pela porta do
  // `sideQuietMs` (15 min); a do Bionic fica porque o relogio dela e o das mesas
  // comuns, e o teste nao tem teto de ocioso (idleExpireMs 0).
  var tarde = room.tick(t + 40 * 60 * 1000);
  assert.deepStrictEqual(tarde.gone, [], 'bionic lado: o silencio nao tira a mesa');
  assert.strictEqual(room.sessions()[0].side, false, 
    'bionic lado: o tick nao pinta a mesa de janela lateral');

  // O arquivo de estado carrega a marca: ida e volta tem de manter o "nao".
  var dump = room.dump();
  var gravada = null;
  for (var d = 0; d < dump.length; d++) {
    if (dump[d] && dump[d].id === 'bionic:lado') gravada = dump[d];
  }
  assert.ok(gravada, 'bionic lado: a mesa vai para o arquivo de estado');
  var outra = new Room({ art: art, bionic: reader });
  outra.load([gravada]);
  assert.strictEqual(outra.sessions()[0].side, false,
    'bionic lado: a volta do arquivo nao inventa janela lateral');

  ok('bionic lado: a mesa do Bionic nunca e janela lateral, nem no tick nem no disco');
})();

console.log('\nok: a sala vira as mesas a partir dos avisos e do disco.');
