'use strict';

// A sala: transforma os avisos dos hooks e o que os leitores dizem do disco na
// lista de mesas que a pagina desenha. Cada mesa guarda {session, agent, folder,
// kind}; a sessao e sempre o formato da pagina (sessions.make), entao so a sala
// decide estado, pilha de tokens e nome. Os leitores (antigravity, qoder) podem
// faltar ou falhar: toda chamada e envolvida, e erro de leitor deixa a mesa
// exatamente como estava — o servidor roda o dia inteiro e nao pode cair.

var sessions = require('./sessions');

var WORKING = sessions.WORKING;

// Lista simples de nomes aceitos (null-prototype: 'toString' nao vira chave).
function table(names) {
  var out = Object.create(null);
  names.forEach(function (name) { out[name] = 1; });
  return out;
}

// Os agentes conhecidos e os avisos que cada um manda, pelas medicoes do plano.
// Fora desta tabela o aviso e ignorado: mensagem desconhecida nao ganha mesa.
var EVENTS = Object.create(null);
EVENTS.qoder = table(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest',
  'PermissionDenied', 'SessionEnd']);
EVENTS.antigravity = table(['PreInvocation', 'PostToolUse', 'PostInvocation', 'Stop']);
EVENTS.claude = table(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest', 'SessionEnd']);
// O Bionic nao tem hook nenhum (medido no bundle 1.2.7): os nomes abaixo sao os que o
// leitor do banco dele (`lib/bionic.js`) sintetiza a partir do que o app gravou, e ele
// usa o par PreInvocation/PostInvocation para a ajuda na mesa do pai porque o
// `PreToolUse` do pai ja esta ocupado contando a ferramenta em si.
EVENTS.bionic = table(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'PreInvocation', 'PostInvocation', 'Stop', 'Notification',
  'SessionEnd']);

// Os estados aceitos — os mesmos 11 listados no AGENTS.md (a pagina desenha tres
// grupos: trabalhando digitando, sentado, e quem espera voce). Um aviso com
// qualquer outro estado — inclusive uma chave herdada como 'toString' — e
// ignorado por inteiro: nao cria mesa, nao move mesa, nao soma pilha.
// Null-prototype pelo mesmo motivo.
var STATES = table(['attention', 'notification', 'error', 'thinking', 'sweeping',
  'carrying', 'idle', 'sleeping', 'working', 'executing', 'juggling']);

// Os tipos de escrita que o disco conta na mesa ('task' = subtarefa, 'talk' = a
// conversa). Qualquer outro valor nao mexe em nada.
var KINDS = table(['task', 'talk', 'wait', 'question']);
var HELPERS = table(['sub', 'sup']);

// Teto de mesas vivas na sala: a pagina mostra so as 18 mais novas (6x3) e o
// arquivo de estado guarda no maximo as mesmas 18 (STATE_MAX), entao 64 fica
// sempre acima do que qualquer um dos dois seguraria — o teto so derruba junk
// mais velho que tudo que importa, nunca uma mesa que a sala mostraria.
var DESKS_MAX = 64;
var ATTENTION_TTL_MS = 5 * 60 * 1000;
var ERROR_TTL_MS = 10 * 60 * 1000;
var STALE_WORK_MS = 3 * 60 * 1000;

// Uma janela lateral (side task) nao tem sinal de "fechei a aba" NO BANCO. Medido no
// banco vivo em 2026-12-27 e de novo em 2026-12-28: a `sideChat` que ele fechou minutos
// antes segue `side_chat_lifecycle_state` = `active`, `side_chat_close_reason` nulo,
// `side_chat_closed_at` nulo e `archived` 0, e as 37 colunas dela sao identicas as de
// uma janela aberta; o `extra_json` traz `sideChatPersistencePolicy: persistent-v2` — a
// conversa sobrevive a aba de proposito. O unico `close_reason` que existe e
// `owner_deleted`, que e quando o chat DONO morre. O hook `SessionEnd` tambem nao
// dispara (0 contra 206 `SessionStart` no run atual), o log so conhece `Workbench close`
// (a janela inteira) e o `runtimeState` no maximo esfria em `cold`. O sinal esta em
// outro lugar: o mapa de abas do Session Storage do app (`map-64-qoder:chat-session-
// side-chat-tabs:v1:primary`), lido por `lib/qoder.js` a cada 2 s — sem a aba no mapa,
// `exists()` diz false e a mesa sai por `gone`. Medido com o clique dele em 2026-12-28: a aba
// aberta apareceu no mapa na amostra de 500 ms, fechar a janelinha esvaziou o mapa e a mesa nao
// estava mais na sala na visita seguinte. O que NAO tem relogio e o intervalo entre o clique e a
// reescrita (a leitura que parecia provar "menos de 2 s" caiu junto com um `Delete type=0 #81`
// do LevelDB, ou seja: era o log sendo flushado, nao a aba fechando). Mapa parado no tempo nao
// expulsa mesa nenhuma: `lib/qoder.js` so confia no mapa fresco (`TABS_FRESH_MS`), porque a store
// roda a cada flush e um mapa congelado derrubaria uma janela RECEM-ABERTA. Por isso, e porque o
// mapa so vale depois de o app ter
// escrito a chave uma vez, e porque o Antigravity nao tem mapa nenhum, a rede de protecao
// continua sendo o silencio: sem aviso e sem escrita ha
// `sideQuietMs`, o boneco carrega o prisma de volta e sai. Conversa principal nao passa
// por aqui — ele deixa chats abertos o dia inteiro, e o relogio delas e o
// `idleExpireMin` do painel. Mesa pedindo algo (`attention`, `notification`, `error`)
// tambem nao: esperar a resposta dele e o que tem de continuar na tela.
var SIDE_QUIET_MS = 3 * 60 * 1000;
var WAITING = table(['attention', 'notification', 'error']);

// Quem ajuda a mesa (subagente, supervisor) fica na lista enquanto o chat
// trabalha ou pensa; a lista so esvazia quando o turno acaba, a mesa para ou
// da erro. Antes, qualquer ferramenta que terminasse levava o helper embora —
// por isso o subagente sumia no meio do expediente.
var HELPER_KEEPS = table(['working', 'executing', 'juggling', 'thinking']);
var HELPERS_MAX = 6;
// Uma chamada que volta em menos disso e um agente em segundo plano: ele
// continua na mesa. Uma que durou terminou em primeiro plano e sai.
var BACKGROUND_MS = 1500;
var HELPER_STARTS = table(['PreToolUse', 'PreInvocation']);
var HELPER_ENDS = table(['PostToolUse', 'PostToolUseFailure', 'PostInvocation']);

// O "visto" e o fim do turno chegam por caminhos diferentes (o app marca a
// visualizacao; o hook avisa a sala) e podem sair de ordem por alguns segundos.
// Quem visualizou tao perto do fim do turno estava com a conversa aberta na
// hora, entao conta como visto.
var VIEW_SLACK_MS = 5000;

// Joga fora as mesas mais velhas (menor updatedAt; empate decide pelo id, para o
// corte ser deterministico) em silencio: o corte NAO vira 'gone' para os leitores
// nem mensagem para a pagina — e so a sala esquecendo uma mesa inventada.
function trimDesks(room) {
  var ids = Object.keys(room.desks);
  while (ids.length > DESKS_MAX) {
    var oldest = ids[0];
    for (var i = 1; i < ids.length; i++) {
      var ua = room.desks[oldest].session ? room.desks[oldest].session.updatedAt : 0;
      var ub = room.desks[ids[i]].session ? room.desks[ids[i]].session.updatedAt : 0;
      if (ub < ua || (ub === ua && ids[i] < oldest)) oldest = ids[i];
    }
    delete room.desks[oldest];
    ids.splice(ids.indexOf(oldest), 1);
  }
}

// O nome da pasta no fim de um caminho, com / ou \ e sem barras sobrando.
function baseName(filePath) {
  var s = String(filePath).replace(/[\\/]+$/, '');
  var i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return s.slice(i + 1);
}

// Nome de placa para uma mesa que ainda nao tem titulo nem pasta: nunca o id cru.
function placeholder(id) {
  return 'conversa ' + id.slice(-8);
}

// Chama um metodo do leitor so quando ele existe, e nunca deixa o erro vazar:
// devolve {value} quando deu certo e null quando o leitor nao tem, lancou ou a
// sala nao tem leitor para aquele agente.
function tryCall(reader, method, arg) {
  if (!reader || typeof reader[method] !== 'function') return null;
  try {
    return { value: reader[method](arg) };
  } catch (error) {
    return null;
  }
}

function textValue(result) {
  return (result && typeof result.value === 'string') ? result.value : '';
}

// A lista de quem esta ajudando a mesa. Cada entrada e {kind, call, at, late, bg}:
// o tipo ('sub' ou 'sup'), o id da chamada (quando o agente manda), a hora em
// que a chamada comecou, se a sala so ficou sabendo dela no fim (`late`) e se o
// proprio agente declarou a chamada em segundo plano (`bg`). Um helper sai
// quando a PROPRIA chamada termina tendo durado (foi um subagente em primeiro
// plano) — nunca porque outra ferramenta terminou. Uma entrada `bg` fica mesmo
// quando a confirmacao demora: o despacho em segundo plano pode levar mais de
// BACKGROUND_MS para voltar (medido 11,6 s em 2026-12-19). Sem id de chamada o
// fim casa com o comeco mais antigo do mesmo tipo; um fim sem comeco nenhum
// (agente que so avisa no PostToolUse) entra como `late` e fica ate o turno
// acabar, para o chat nao esconder que usou subagente.
function helpersAfter(list, kind, call, eventName, at, bg) {
  var out = list.slice();
  if (!kind) return out;
  var ending = HELPER_ENDS[eventName] === 1;
  var index = -1;
  for (var i = 0; i < out.length && index < 0; i++) {
    if (call ? out[i].call === call
      : (ending && !out[i].call && !out[i].late && out[i].kind === kind)) {
      index = i;
    }
  }
  if (index >= 0) {
    if (ending) {
      if (bg || out[index].bg) {
        out[index] = { kind: out[index].kind, call: out[index].call,
          at: out[index].at, late: out[index].late, bg: true };
      } else if (at - out[index].at >= BACKGROUND_MS) {
        out.splice(index, 1);
      }
    }
    return out;
  }
  out.push({ kind: kind, call: call, at: at, late: ending, bg: bg === true });
  while (out.length > HELPERS_MAX) out.shift();
  return out;
}

// Mesa + campos novos -> sessao no formato da pagina, ou null se o formato
// lancar (arte quebrada): a sala nunca deixa o erro derrubar o servidor, e a
// mesa fica exatamente como estava.
function buildSession(art, desk, fields) {
  try {
    return sessions.make(art, {
      id: fields.id,
      agent: desk.agent,
      label: fields.label,
      folder: desk.folder,
      state: fields.state,
      kind: fields.kind,
      helpers: fields.helpers !== undefined ? fields.helpers : desk.helpers,
      helper: fields.helper !== undefined ? fields.helper : (desk.helper || ''),
      updatedAt: fields.updatedAt,
      tokens: fields.tokens,
      side: desk.side === true
    });
  } catch (error) {
    return null;
  }
}

function Room(options) {
  options = options || {};
  this.art = options.art;
  this.attentionTtlMs = (options.attentionTtlMs > 0) ? options.attentionTtlMs : ATTENTION_TTL_MS;
  this.errorTtlMs = (options.errorTtlMs > 0) ? options.errorTtlMs : ERROR_TTL_MS;
  this.staleWorkMs = (options.staleWorkMs > 0) ? options.staleWorkMs : STALE_WORK_MS;
  this.idleExpireMs = (Number(options.idleExpireMs) > 0) ? Number(options.idleExpireMs) : 0;
  this.sideQuietMs = (Number(options.sideQuietMs) > 0) ? Number(options.sideQuietMs) : SIDE_QUIET_MS;
  // Leitores parciais sao normais (o do Qoder nao tem activity nem note).
  // Null-prototype: o agente ja vem da tabela EVENTS, mas nada aqui depende de
  // lookup em objeto plano.
  this.readers = Object.create(null);
  this.readers.qoder = options.qoder || null;
  this.readers.antigravity = options.antigravity || null;
  this.readers.claude = options.claude || null;
  this.readers.bionic = options.bionic || null;
  // id da sessao -> mesa, na ordem de entrada (Object.keys preserva a ordem).
  this.desks = Object.create(null);
}

// O id tem de comecar com o prefixo do agente ('qoder:<uuid>'), senao o aviso
// pode estar falando de uma mesa de outro mundo.
function idBelongsToAgent(id, agent) {
  return typeof id === 'string' && id.length > agent.length + 1 &&
    id.slice(0, agent.length + 1) === agent + ':';
}

// Mesa nova, ainda FORA da sala: ela so e registrada depois que a sessao nasce
// inteira (buildSession), senao uma arte quebrada deixaria na sala uma mesa sem
// sessao e tudo que le a sala explodiria. note(id) acontece aqui, uma unica vez
// por id: sem isso o Antigravity nunca localiza a pasta da conversa.
function newDesk(room, agent, id) {
  var desk = { session: null, agent: agent, folder: '', kind: '', helper: '', helpers: [],
    side: false };
  tryCall(room.readers[agent], 'note', id);
  return desk;
}

// Um aviso do hook: {agent, id, state, event, cwd, error} -> sessao | null.
Room.prototype.event = function (body, now) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  var agent = body.agent;
  if (typeof agent !== 'string' || !Object.prototype.hasOwnProperty.call(EVENTS, agent)) {
    return null;
  }
  var id = body.id;
  if (!idBelongsToAgent(id, agent)) return null;
  if (typeof body.event !== 'string' || !EVENTS[agent][body.event]) return null;
  // So os estados que a pagina desenha criam ou movem mesa (null-prototype:
  // 'toString', '' e 'voando' caem aqui e nao mudam nada).
  if (typeof body.state !== 'string' || STATES[body.state] !== 1) return null;
  if (body.error !== undefined && typeof body.error !== 'boolean') return null;

  // Error vence o estado: a mesa fica vermelha ate um aviso novo dela mesma.
  var state = body.error ? 'error' : body.state;
  var reader = this.readers[agent];
  var subEv = tryCall(reader, 'isSubagent', id);
  if (subEv && subEv.value === true) return null;
  var desk = this.desks[id];
  var fresh = !desk;
  if (fresh) desk = newDesk(this, agent, id);

  var folder = typeof body.cwd === 'string' ? baseName(body.cwd) : '';
  // A pasta congela no nascimento da mesa (aqui ou no seed): a roupa do boneco e
  // derivada dela (agents.colorsFor) e nao pode trocar no meio do expediente. A
  // placa continua livre para usar a pasta deste aviso (label logo abaixo).
  if (fresh && folder) desk.folder = folder;

  // Janela lateral de outro chat? O leitor responde pela ultima consulta boa do
  // banco. A marca e pegadica: um chat e side chat para sempre, entao uma consulta
  // que ainda nao viu a linha nunca tira o prisma da mesa.
  var sideEv = tryCall(reader, 'isSide', id);
  if (sideEv && sideEv.value === true) desk.side = true;

  // O nome: o titulo do leitor primeiro; senao a pasta deste aviso; senao o nome
  // que a mesa ja tinha; e so entao o placeholder — a placa nunca mostra o id.
  var title = textValue(tryCall(reader, 'title', id));
  var label = title || folder || (desk.session ? desk.session.label : '') || placeholder(id);

  // O tempo do aviso, mas nunca para tras: se o tick ja aplicou uma escrita do
  // disco mais nova que este relogio, ela continua aplicada — senao a mesma
  // escrita reacenderia a mesa no tick seguinte (duplo disparo).
  var at = Number(now);
  var previous = desk.session ? desk.session.updatedAt : 0;
  var updatedAt = Number.isFinite(at) ? Math.max(at, previous) : previous;
  // A pilha soma 1 a cada aviso de trabalho; escrito no disco nao conta (e do tick).
  var tokens = (desk.session ? desk.session.tokens : 0) + (WORKING[state] ? 1 : 0);

  var bodyHelper = (typeof body.helper === 'string' && HELPERS[body.helper] === 1) ? body.helper : '';
  var bodyCall = (typeof body.call === 'string' && body.call) ? body.call.slice(0, 64) : '';
  var bodyBg = body.bg === true || body.bg === 1;
  var nextHelpers = HELPER_KEEPS[state] === 1
    ? helpersAfter(desk.helpers || [], bodyHelper, bodyCall, body.event, at, bodyBg)
    : [];
  var nextHelper = nextHelpers.length ? nextHelpers[0].kind : '';

  // A sessao nasce antes de a mesa entrar na sala; arte quebrada -> null e a
  // sala fica intocada.
  var session = buildSession(this.art, desk, { id: id, label: label, state: state,
    kind: '', helpers: nextHelpers, helper: nextHelper, updatedAt: updatedAt, tokens: tokens });
  if (!session) return desk.session || null;
  desk.kind = ''; // a escrita que o aviso viu ja esta contada no proprio estado
  desk.helper = nextHelper;
  desk.helpers = nextHelpers;
  desk.session = session;
  if (fresh) {
    this.desks[id] = desk;
    trimDesks(this);   // teto de mesas: sai o mais velho, em silencio
  }
  return session;
};

// Uma mesa vinda do disco no reinicio: {id, agent, label, folder, tokens,
// updatedAt, side} -> sessao | null. Entra parada, com a pilha de antes, e um id ja
// vivo na sala nao perde o estado para o disco.
Room.prototype.seed = function (fact) {
  if (!fact || typeof fact !== 'object' || Array.isArray(fact)) return null;
  var agent = fact.agent;
  if (typeof agent !== 'string' || !Object.prototype.hasOwnProperty.call(EVENTS, agent)) {
    return null;
  }
  var id = fact.id;
  if (!idBelongsToAgent(id, agent)) return null;
  if (this.desks[id]) return this.desks[id].session;

  var desk = newDesk(this, agent, id);
  // Pasta de nascenca (congela com a mesa; vejam-se os comentarios em `event`).
  desk.folder = typeof fact.folder === 'string' ? baseName(fact.folder) : '';
  desk.side = fact.side === true;
  var tokens = Number(fact.tokens);
  if (!Number.isFinite(tokens) || tokens < 0) tokens = 0;
  var updatedAt = Number(fact.updatedAt);
  if (!Number.isFinite(updatedAt)) updatedAt = 0;
  var label = (typeof fact.label === 'string' && fact.label) || desk.folder || placeholder(id);

  // Mesma regra do event: constroi a sessao primeiro, so registra a mesa inteira.
  var session = buildSession(this.art, desk, { id: id, label: label, state: 'idle',
    kind: '', updatedAt: updatedAt, tokens: tokens });
  if (!session) return null;
  desk.session = session;
  this.desks[id] = desk;
  trimDesks(this);   // teto de mesas tambem vale para o que volta do arquivo
  return session;
};

// O relogio da sala (a cada TICK_MS): tira as mesas apagadas, atualiza nomes e
// devolve o trabalho em segundo plano que os avisos nao cobriram. A consulta ao
// banco do Qoder (qoder.refresh) e do servidor (Tarefa 6), nao da sala.
// -> {changed: [session], gone: [string]}
Room.prototype.tick = function (now) {
  var changed = [];
  var gone = [];

  var ids = Object.keys(this.desks);
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i];
    var desk = this.desks[id];
    var session = desk.session;
    // Mesa sem sessao (so possivel com arte quebrada) e invisivel para a
    // pagina: pula em vez de explodir.
    if (!session) continue;
    var reader = this.readers[desk.agent];

    // So sai da sala quando o leitor diz false de verdade; leitor ausente,
    // quebrado ou devolvendo qualquer outra coisa deixa a mesa onde esta.
    var ex = tryCall(reader, 'exists', id);
    if (ex && ex.value === false) {
      delete this.desks[id];
      gone.push(id);
      continue;
    }
    var subTick = tryCall(reader, 'isSubagent', id);
    if (subTick && subTick.value === true) {
      delete this.desks[id];
      gone.push(id);
      continue;
    }

    var label = session.label;
    var state = session.state;
    var kind = desk.kind;
    var updatedAt = session.updatedAt;
    var dirty = false;

    // O nome pode chegar depois do aviso (anotacao, banco): so nome de verdade
    // troca a placa, e o updatedAt nao e mexido por isso.
    var title = textValue(tryCall(reader, 'title', id));
    if (title && title !== label) {
      label = title;
      dirty = true;
    }

    // O prisma de SIDE chega quando o banco confirma, mesa por mesa (a mesa nasce
    // do aviso antes da primeira consulta). Pegadico como no `event`.
    if (!desk.side) {
      var sideTick = tryCall(reader, 'isSide', id);
      if (sideTick && sideTick.value === true) {
        desk.side = true;
        dirty = true;
      }
    }

    // Escrita recente na pasta da conversa: mais nova que o ultimo aviso e a
    // mesa nao esta em erro, ela volta a trabalhar. Se a escrita em segundo
    // plano parou (passou de LIVE_MS) e a mesa estava trabalhando pelo disco,
    // volta para idle sem alterar o updatedAt. Tarefa aberta (`open`) e a
    // excecao: ela continua rodando sem escrever, entao a mesa trabalha (e o
    // subagente fica) sem mexer no relogio.
    var act = tryCall(reader, 'activity', id);
    if (act && act.value && typeof act.value === 'object') {
      var at = Number(act.value.at);
      if (act.value.kind === 'wait' && act.value.wait === true && state !== 'error') {
        if (state !== 'notification' || kind !== 'wait') {
          state = 'notification';
          kind = 'wait';
          if (Number.isFinite(at) && at > updatedAt) updatedAt = at;
          dirty = true;
        }
      } else if (act.value.kind === 'question' && Number.isFinite(at) && state !== 'error') {
        if ((state === 'attention' || WORKING[state] || state === 'thinking') &&
            at >= updatedAt - VIEW_SLACK_MS) {
          state = 'notification';
          kind = 'question';
          if (at > updatedAt) updatedAt = at;
          dirty = true;
        }
      } else if (act.value.kind && KINDS[act.value.kind] === 1 && Number.isFinite(at) &&
          state !== 'error') {
        if (at > updatedAt) {
          state = 'working';
          kind = act.value.kind;
          updatedAt = at;
          dirty = true;
        } else if (act.value.open === true &&
            (state !== 'working' || kind !== act.value.kind)) {
          state = 'working';
          kind = act.value.kind;
          dirty = true;
        }
      }
    } else if (act && !act.value && kind === 'wait' && state === 'notification') {
      state = 'idle';
      kind = '';
      dirty = true;
    } else if (act && !act.value && kind !== '' && state === 'working') {
      state = 'idle';
      kind = '';
      dirty = true;
    }

    if ((!act || !act.value) && (WORKING[state] || state === 'thinking') &&
        Number.isFinite(now) && (now - updatedAt) >= this.staleWorkMs) {
      state = 'idle';
      kind = '';
      dirty = true;
    }

    if (state === 'attention') {
      var viewed = tryCall(reader, 'viewedAt', id);
      var seen = viewed && typeof viewed.value === 'number' && Number.isFinite(viewed.value) &&
        viewed.value >= updatedAt - VIEW_SLACK_MS;
      var expired = Number.isFinite(now) && (now - updatedAt) >= this.attentionTtlMs;
      // Janela lateral que terminou e ele ja leu: esvazia a mesa na hora, sem esperar o X
      // na janelinha nem o relogio de silencio — `attention` e estado de espera e por isso
      // passa ileso pelo `sideQuietMs`. Chat principal nunca passa daqui: ele deixa abas
      // abertas o dia inteiro, e a espera dele e justamente o que tem de ficar na tela.
      if (seen && desk.side) {
        delete this.desks[id];
        gone.push(id);
        continue;
      }
      if (seen || expired) {
        state = 'idle';
        kind = '';
        dirty = true;
      }
    }

    if (state === 'notification' && kind === 'question' &&
        Number.isFinite(now) && (now - updatedAt) >= this.attentionTtlMs) {
      state = 'idle';
      kind = '';
      dirty = true;
    }

    if (state === 'error') {
      var errViewed = tryCall(reader, 'viewedAt', id);
      var errSeen = errViewed && typeof errViewed.value === 'number' && Number.isFinite(errViewed.value) &&
        errViewed.value >= updatedAt - VIEW_SLACK_MS;
      var errExpired = Number.isFinite(now) && (now - updatedAt) >= this.errorTtlMs;
      if (errSeen || errExpired) {
        state = 'idle';
        kind = '';
        dirty = true;
      }
    }

    // A janela lateral fechada nao aparece no banco (veja SIDE_QUIET_MS), entao a
    // mesa lateral tem relogio proprio, independente do `idleExpireMin`.
    if (desk.side && WAITING[state] !== 1 && Number.isFinite(now) &&
        (now - updatedAt) >= this.sideQuietMs) {
      delete this.desks[id];
      gone.push(id);
      continue;
    }

    if (this.idleExpireMs > 0 && Number.isFinite(now) &&
        (state === 'idle' || state === 'sleeping') &&
        (now - updatedAt) >= this.idleExpireMs) {
      delete this.desks[id];
      gone.push(id);
      continue;
    }

    if (dirty) {
      var nextHelpers = HELPER_KEEPS[state] === 1 ? (desk.helpers || []) : [];
      var nextHelper = nextHelpers.length ? nextHelpers[0].kind : '';
      var next = buildSession(this.art, desk, { id: id, label: label, state: state,
        kind: kind, helpers: nextHelpers, helper: nextHelper, updatedAt: updatedAt,
        tokens: session.tokens });
      if (!next) continue; // arte quebrada: a mesa fica exatamente como estava
      desk.kind = kind;
      desk.helper = nextHelper;
      desk.helpers = nextHelpers;
      desk.session = next;
      changed.push(next);
    }
  }
  return { changed: changed, gone: gone };
};

Room.prototype.sessions = function () {
  var ids = Object.keys(this.desks);
  var out = [];
  for (var i = 0; i < ids.length; i++) {
    var session = this.desks[ids[i]].session;
    if (session) out.push(session);
  }
  return out;
};

// O que sobrevive ao reinicio: o que o seed aceita, mesa por mesa.
Room.prototype.dump = function () {
  var ids = Object.keys(this.desks);
  var out = [];
  for (var i = 0; i < ids.length; i++) {
    var desk = this.desks[ids[i]];
    var session = desk.session;
    if (!session) continue;
    out.push({ id: session.id, agent: desk.agent, label: session.label,
      folder: desk.folder, tokens: session.tokens, updatedAt: session.updatedAt,
      side: desk.side === true });
  }
  return out;
};

// Reabre as mesas do dump anterior (sem estado: ficam paradas com a pilha e o
// nome de antes). Lista que nao veio do dump e simplesmente ignorada.
Room.prototype.load = function (list) {
  if (!Array.isArray(list)) return;
  for (var i = 0; i < list.length; i++) this.seed(list[i]);
};

// Remove mesas paradas ('idle', 'sleeping' ou 'attention' ja respondida) sem
// tocar em chats trabalhando, pensando ou esperando decisao/erro.
Room.prototype.clearIdle = function () {
  var removed = [];
  var ids = Object.keys(this.desks);
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i];
    var session = this.desks[id] && this.desks[id].session;
    if (!session) continue;
    var st = session.state;
    if (st === 'idle' || st === 'sleeping' || st === 'attention') {
      delete this.desks[id];
      removed.push(id);
    }
  }
  return removed;
};

module.exports = { Room: Room, DESKS_MAX: DESKS_MAX };
