'use strict';

// O formato de sessao que o escritorio inteiro usa, do servidor ate a pagina:
// {id, state, label, updatedAt, style, slots, tokens, doing, agent, side}. Cada fonte
// de dados monta um FATO e passa por aqui, entao a pagina nunca sabe de onde
// veio o chat. O fato e {id, agent, label, folder, state, kind, updatedAt,
// tokens, side}: `agent` e o texto da plaquinha, `folder` e a pasta da conversa (a
// mesma pasta veste o mesmo boneco), `kind` diz o que a escrita na pasta
// significa ('task' = subtarefa, 'talk' = a conversa, '' = nada demais).

var agents = require('./agents');

// Tabela sem chaves herdadas: 'toString', 'constructor' e companhia nunca acham
// um valor por engano (num objeto normal o Object.prototype responde). As
// tabelas abaixo so têm as chaves listadas; o comportamento com os valores
// verdadeiros e exatamente o de antes.
function table(entries) {
  var out = Object.create(null);
  Object.keys(entries).forEach(function (key) { out[key] = entries[key]; });
  return out;
}

// Os estados em que o chat esta trabalhando: e neles que a pilha de tokens soma
// e que o monitor brilha.
var WORKING = table({ working: 1, executing: 1, juggling: 1 });

// O que o chat esta fazendo, em poucas palavras, para o balao da mesa.
var STATE_DOING = table({
  attention: 'respondeu',
  notification: 'esperando você',
  error: 'erro',
  thinking: 'pensando',
  sweeping: 'arrumando',
  carrying: 'carregando'
});

// O que a escrita na pasta da conversa quer dizer no balao.
var FILE_DOING = table({ task: 'subtarefa', talk: 'trabalhando' });

// O balao: estado com texto proprio manda; no trabalho vale o tipo da escrita
// na pasta; qualquer outro estado (parado, cochilando) nao tem balao.
function doingFor(state, kind) {
  if (STATE_DOING[state]) return STATE_DOING[state];
  if (!WORKING[state]) return '';
  return FILE_DOING[kind] || 'trabalhando';
}

// Quem esta ajudando a mesa, na ordem de chegada: 'sub' (subagente) e 'sup'
// (supervisor). A fonte pode mandar a lista (`helpers`, com {kind, call, at} ou
// so o tipo) ou o tipo unico de antes (`helper`). Tarefa aberta do Antigravity
// sem helper nenhum ainda conta como um subagente.
function helperKinds(fact, state) {
  var out = [];
  var list = fact.helpers;
  if (Array.isArray(list)) {
    for (var i = 0; i < list.length && out.length < 6; i++) {
      var entry = list[i];
      var kind = entry && typeof entry === 'object' ? entry.kind : entry;
      if (kind === 'sub' || kind === 'sup') out.push(kind);
    }
  } else if (fact.helper === 'sub' || fact.helper === 'sup') {
    out.push(fact.helper);
  }
  if (!out.length && WORKING[state] && fact.kind === 'task') out.push('sub');
  return out;
}

// O estado passa como veio: quem decide se a mesa esta trabalhando e a fonte do
// fato (a sala, em lib/room.js), nao este formato.
function make(art, fact) {
  var styles = Object.keys(art.hairstyles);
  var state = fact.state || 'idle';
  var helpers = helperKinds(fact, state);
  return {
    id: fact.id,
    state: state,
    label: fact.label || fact.folder || fact.id || 'chat',
    updatedAt: fact.updatedAt || 0,
    style: agents.styleFor(fact.id, styles),
    slots: agents.slotsFor(art, agents.colorsFor(fact.id, fact.folder), !!WORKING[state]),
    tokens: fact.tokens || 0,
    doing: doingFor(state, fact.kind),
    agent: fact.agent || '',
    // O chat e uma janela lateral (side task) de outro chat: a mesa ganha o prisma
    // de SIDE no tampo, que o boneco carrega ao entrar e leva embora ao sair.
    side: fact.side === true,
    helper: helpers[0] || '',
    helpers: helpers
  };
}

module.exports = { make: make, WORKING: WORKING };
