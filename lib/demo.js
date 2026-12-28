'use strict';

// Fonte de teste: imita o uso de verdade. O escritorio comeca vazio; de tempos
// em tempos um chat "comeca a trabalhar" e ganha uma mesa, trabalha um pouco,
// fica parado, cochila, levanta e passeia e, se ninguem mexer nele, vai embora.
// Os nomes sao de teste mesmo, para nunca parecerem chats de verdade.

var sessions = require('./sessions');

var FIRST_MS = 5000;   // o primeiro chat so aparece depois de um pouco
var GAP_MS = 45000;    // de quanto em quanto tempo um chat novo comeca
var WORK_MS = 100000;  // quanto tempo ele fica trabalhando
var LIFE_MS = 240000;  // quanto tempo dura na sala ate ser apagado
var STATE_MS = 4000;   // troca de estado enquanto trabalha
var TOKEN_MS = 1500;   // um token na pilha a cada 1,5 s de trabalho

var CHATS = ['teste 1', 'teste 2', 'teste 3', 'teste 4', 'teste 5', 'teste 6'];
var AGENTS = ['qoder', 'antigravity', 'claude', 'bionic'];
var STATES = ['working', 'executing', 'thinking', 'working', 'notification', 'working', 'executing', 'attention', 'working'];

var startedAt = null;

// `now` em milissegundos; `step` adianta o relogio em segundos.
function list(art, now, step) {
  var clock = now + (step || 0) * 1000;
  if (startedAt === null) startedAt = clock;
  // O ciclo e maior que a vida: cada chat vai embora antes de voltar.
  var cycle = CHATS.length * GAP_MS;
  var out = [];
  for (var i = 0; i < CHATS.length; i++) {
    var age = (clock - startedAt - FIRST_MS - i * GAP_MS) % cycle;
    if (age < 0 || age >= LIFE_MS) continue;
    var working = age < WORK_MS;
    var state = working ? STATES[Math.floor(age / STATE_MS) % STATES.length] : 'idle';
    var helpers = [];
    if (working && age >= 8000 && age < 92000) {
      helpers.push(i % 2 === 0 ? 'sub' : 'sup');
      // A mesa 3 mostra os dois corpos ao mesmo tempo: o sub sentado na ponta
      // direita e o supervisor em pe atras do tampo.
      if (i === 2) helpers.push('sup');
    }
    out.push(sessions.make(art, {
      id: 'demo-' + i,
      agent: AGENTS[i % AGENTS.length],
      label: CHATS[i],
      folder: 'teste-' + (i + 1),
      state: state,
      helpers: helpers,
      // A fonte de teste nao tem subtarefa em segundo plano: so a conversa.
      kind: 'talk',
      // Um em cada tres chats de teste e janela lateral: a mesa ganha o prisma e o
      // boneco entra e sai carregando ele.
      side: i % 3 === 2,
      // A data so muda quando o chat muda: e ela que conta como "atividade".
      updatedAt: working ? clock - (age % STATE_MS) : clock - (age - WORK_MS),
      tokens: Math.floor(Math.min(age, WORK_MS) / TOKEN_MS)
    }));
  }
  return out;
}

module.exports = { list: list };
