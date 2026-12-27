'use strict';

// Confere o formato neutro da sessao (lib/sessions.js): um fato vira a sessao
// que a pagina desenha, com o balao certo para cada estado. O teste nao depende
// do servidor nem do Clawd. Uso: node tools/check-sessions.js

var path = require('path');
var fs = require('fs');
var assert = require('assert');

var sessions = require(path.join(__dirname, '..', 'lib', 'sessions'));
var art = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'office-art.json'), 'utf8'));

var HAIRS = Object.keys(art.hairstyles);

// Um fato de teste: conversa de qoder parada, sem aviso de trabalho nenhum.
function fact(extra) {
  return Object.assign({ id: 'qoder:1', agent: 'qoder', label: 'Conversa', folder: 'pasta',
    state: 'idle', kind: '', updatedAt: 1797000000000, tokens: 0 }, extra);
}

// Os campos que a pagina le, na ordem de sempre.
function view(session) {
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

// Os casos do plano: o estado manda, e no trabalho vale o tipo da escrita.
var CASES = [
  { name: 'parado (idle)', fato: fact(),
    esperado: { id: 'qoder:1', state: 'idle', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: '', agent: 'qoder' } },
  { name: 'working + kind task', fato: fact({ state: 'working', kind: 'task', tokens: 4 }),
    esperado: { id: 'qoder:1', state: 'working', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 4, doing: 'subtarefa', agent: 'qoder' } },
  { name: 'working + kind talk', fato: fact({ state: 'working', kind: 'talk' }),
    esperado: { id: 'qoder:1', state: 'working', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'trabalhando', agent: 'qoder' } },
  { name: 'working + kind vazio', fato: fact({ state: 'working' }),
    esperado: { id: 'qoder:1', state: 'working', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'trabalhando', agent: 'qoder' } },
  { name: 'erro', fato: fact({ state: 'error', kind: 'task' }),
    esperado: { id: 'qoder:1', state: 'error', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'erro', agent: 'qoder' } },
  { name: 'respondeu (attention)', fato: fact({ state: 'attention', kind: 'talk' }),
    esperado: { id: 'qoder:1', state: 'attention', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'respondeu', agent: 'qoder' } },
  { name: 'pensando (thinking)', fato: fact({ state: 'thinking', agent: 'antigravity',
      label: 'Outra conversa', folder: 'outra', tokens: 16, updatedAt: 1797000123456 }),
    esperado: { id: 'qoder:1', state: 'thinking', label: 'Outra conversa',
      updatedAt: 1797000123456, tokens: 16, doing: 'pensando', agent: 'antigravity' } },
  { name: 'juggling (trabalhando)', fato: fact({ state: 'juggling' }),
    esperado: { id: 'qoder:1', state: 'juggling', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'trabalhando', agent: 'qoder' } },
  // Os outros tres textos de balao que o modulo conhece.
  { name: 'esperando voce (notification)', fato: fact({ state: 'notification', kind: 'talk' }),
    esperado: { id: 'qoder:1', state: 'notification', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'esperando você', agent: 'qoder' } },
  { name: 'arrumando (sweeping)', fato: fact({ state: 'sweeping', kind: 'task' }),
    esperado: { id: 'qoder:1', state: 'sweeping', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 0, doing: 'arrumando', agent: 'qoder' } },
  { name: 'carregando (carrying)', fato: fact({ state: 'carrying', tokens: 48 }),
    esperado: { id: 'qoder:1', state: 'carrying', label: 'Conversa', updatedAt: 1797000000000,
      tokens: 48, doing: 'carregando', agent: 'qoder' } },
  // Fato esparso: sem nome, a mesa e batizada pela pasta; sem pasta tambem, pelo id.
  { name: 'fato esparso (sem nome, com pasta)',
    fato: fact({ id: 'antigravity:7', agent: 'antigravity', label: '', folder: 'pasta da conversa' }),
    esperado: { id: 'antigravity:7', state: 'idle', label: 'pasta da conversa',
      updatedAt: 1797000000000, tokens: 0, doing: '', agent: 'antigravity' } },
  { name: 'fato esparso (sem nome nem pasta)',
    fato: fact({ id: 'antigravity:7', agent: 'antigravity', label: '', folder: '' }),
    esperado: { id: 'antigravity:7', state: 'idle', label: 'antigravity:7',
      updatedAt: 1797000000000, tokens: 0, doing: '', agent: 'antigravity' } }
];

CASES.forEach(function (testCase) {
  var session = sessions.make(art, testCase.fato);
  assert.deepStrictEqual(view(session), testCase.esperado, testCase.name);
  // O estado passa sem reescrita, e o boneco vem de um cabelo da arte.
  assert.strictEqual(session.state, testCase.fato.state, testCase.name + ': estado reescrito');
  assert.ok(HAIRS.indexOf(session.style) !== -1, testCase.name + ': style fora da arte');
  assert.deepStrictEqual(Object.keys(session).sort(),
    ['agent', 'doing', 'helper', 'helpers', 'id', 'label', 'side', 'slots', 'state', 'style',
      'tokens', 'updatedAt'],
    testCase.name + ': campos da sessao');
  assert.ok(Object.keys(session.slots).length > 0, testCase.name + ': slots vazio');
  console.log('ok  ' + testCase.name + '  ->  doing "' + session.doing + '"');
});

// A janela lateral (side task): o selo so passa quando o fato diz true de verdade,
// porque e ele que poe o prisma SIDE no tampo da mesa.
assert.strictEqual(sessions.make(art, fact({ side: true })).side, true, 'side: true nao passou');
assert.strictEqual(sessions.make(art, fact()).side, false, 'fato sem side nao e lateral');
assert.strictEqual(sessions.make(art, fact({ side: 'sim' })).side, false, 'side texto virou true');
assert.strictEqual(sessions.make(art, fact({ side: 1 })).side, false, 'side 1 virou true');
console.log('ok  o selo de side task passa so com true de verdade');

// Os estados que contam como trabalho (a pilha de tokens soma neles) — o objeto
// inteiro, para um valor errado tambem falhar. Fix 1 da revisao: a tabela e
// null-prototype de proposito, entao 'toString' e 'constructor' nunca valem
// como estado de trabalho; a conferencia compara conteudo, nao prototipo.
assert.strictEqual(Object.getPrototypeOf(sessions.WORKING), null,
  'WORKING tem de ser tabela sem prototipo');
assert.strictEqual(sessions.WORKING.toString, undefined, 'WORKING herdou chaves do prototipo');
assert.deepStrictEqual(Object.keys(sessions.WORKING).sort(), ['executing', 'juggling', 'working']);
assert.strictEqual(Object.keys(sessions.WORKING).every(function (key) {
  return sessions.WORKING[key] === 1;
}), true, 'WORKING com valor errado');
// O modulo so exporta o que as tarefas seguintes usam.
assert.deepStrictEqual(Object.keys(sessions).sort(), ['WORKING', 'make']);
console.log('ok  WORKING = working/executing/juggling (null-prototype), exportacao = { make, WORKING }');

assert.strictEqual(sessions.make(art, fact({ state: 'working', kind: 'task' })).helper, 'sub',
  'kind task em trabalho vira helper sub');
assert.strictEqual(sessions.make(art, fact({ state: 'working', helper: 'sup' })).helper, 'sup',
  'helper sup explicitado passa');

// A lista de helpers: a ordem de chegada, so 'sub' e 'sup', no maximo 6, e o
// primeiro e o `helper` que a pagina desenha ao lado da mesa.
assert.deepStrictEqual(
  sessions.make(art, fact({ state: 'working', helpers: [{ kind: 'sub', call: 'a' },
    { kind: 'sup', call: 'b' }, { kind: 'nada' }, { kind: 'sub', call: 'c' }] })).helpers,
  ['sub', 'sup', 'sub'], 'helpers: so sub/sup, na ordem');
assert.strictEqual(sessions.make(art, fact({ state: 'working',
  helpers: [{ kind: 'sup' }] })).helper, 'sup', 'helper = primeiro da lista');
assert.strictEqual(sessions.make(art, fact({ state: 'working',
  helpers: [{ kind: 'sub' }, { kind: 'sub' }, { kind: 'sub' }, { kind: 'sub' },
    { kind: 'sub' }, { kind: 'sub' }, { kind: 'sub' }] })).helpers.length, 6,
  'helpers: teto de 6');
assert.deepStrictEqual(sessions.make(art, fact({ state: 'idle', helpers: [] })).helpers, [],
  'mesa parada nao tem helper');
console.log('ok  helpers: lista na ordem de chegada, teto de 6, helper = o primeiro');

console.log('\nok: o formato da sessao esta neutro.');
