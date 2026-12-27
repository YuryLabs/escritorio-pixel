#!/usr/bin/env node
'use strict';

// O aviso que o Qoder e o Antigravity dao ao escritorio.
//
//   node hooks/escritorio-hook.js <agente> <Evento>
//
// O programa registra este comando na sua configuracao de hooks, escreve o aviso
// (JSON) no stdin e le a resposta no stdout. Este script:
//   1. le o stdin com limite duro de STDIN_MS e no maximo STDIN_MAX de bytes;
//   2. calcula o corpo do aviso e a linha de resposta;
//   3. ESCREVE A LINHA no stdout antes de qualquer POST;
//   4. atira o POST para o escritorio sem esperar a resposta (socket unref,
//      timeout de POST_TIMEOUT_MS);
//   5. sai com codigo 0 assim que a linha saiu e o aviso foi entregue.
//
// Roda dentro do turno do agente: lento, quebrado ou mudo, ele estraga o turno.
// Entao nada aqui — argv inesperado, JSON quebrado, campos faltando, escritorio
// desligado — muda o resultado: uma linha no stdout e codigo 0.

var http = require('http');

var STDIN_MS = 400;         // tempo maximo esperando o stdin
var POST_TIMEOUT_MS = 100;  // tempo maximo do aviso (a resposta do servidor nao interessa)
var STDIN_MAX = 262144;     // teto de leitura do stdin: payloads grandes (tool_input de
                            // 20 KB e comum) tem de caber inteiros aqui
var BODY_MAX = 8192;        // bytes do corpo do POST que o servidor aceita (cap do aviso)
var SAFETY_MS = STDIN_MS + 600;   // rede de seguranca: nunca ficar vivo
var DEFAULT_PORT = 3000;

// Aviso -> estado, as tabelas medidas do Clawd para cada programa.
var QODER_STATES = table({
  SessionStart: 'idle',
  UserPromptSubmit: 'thinking',
  PreToolUse: 'working',
  PostToolUse: 'working',
  // Uma ferramenta que falhou e progresso do turno, nao erro do chat: o escritorio
  // nao pisca vermelho no meio do trabalho (mesma regra do Clawd).
  PostToolUseFailure: 'working',
  Stop: 'attention',
  Notification: 'notification',
  PermissionRequest: 'notification',
  PermissionDenied: 'notification',
  SessionEnd: 'sleeping'
});

var ANTIGRAVITY_STATES = table({
  PreInvocation: 'thinking',
  PostToolUse: 'working',
  PostInvocation: 'idle',
  Stop: 'attention'
});

var CLAUDE_STATES = table({
  SessionStart: 'idle',
  UserPromptSubmit: 'thinking',
  PreToolUse: 'working',
  PostToolUse: 'working',
  PostToolUseFailure: 'working',
  Stop: 'attention',
  Notification: 'notification',
  PermissionRequest: 'notification',
  SessionEnd: 'sleeping'
});

// O uuid CANONICO da conversa (8-4-4-4-12 em hexadecimal, com ou sem tracos).
// A Tarefa 4 transforma `antigravity:<uuid>` no caminho
// ~/.gemini/antigravity/brain/<uuid>/..., entao NADA que nao seja um uuid de
// verdade pode sair deste script: nem uma palavra ('meu-chat-2'), nem um nome de
// pasta, nem nada com barra ou ponto. Por isso a mesma conferencia vale para o
// `conversationId` do payload e para o segmento tirado de `transcriptPath`.
var UUID_RE = /^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

// Tabela sem chaves herdadas: 'toString' e 'constructor' nao viram aviso.
function table(entries) {
  var out = Object.create(null);
  Object.keys(entries).forEach(function (key) { out[key] = entries[key]; });
  return out;
}

function has(map, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key);
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function idText(value) {
  return text(value).trim();
}

// --------------------------------------------------------- argv e resposta

var agent = idText(process.argv[2]).toLowerCase();
var event = idText(process.argv[3]);

// A resposta depende so do argv: o payload pode estar quebrado ou atrasado e o
// agente continua recebendo a resposta que espera.
var answer = (agent === 'antigravity' && event === 'Stop')
  ? '{"decision":"allow"}'
  : '{}';

var printed = false;
var flushed = false;
var posted = false;
var finished = false;
var leaving = false;
var hold = null;

function writeAnswer() {
  if (printed) return;
  printed = true;
  try {
    process.stdout.write(answer + '\n', function () {
      flushed = true;
      leave();
    });
  } catch (error) {
    flushed = true;   // sem stdout possivel: nao ha o que esperar
  }
}

// So sai depois de a linha estar entregue ao sistema (stdout em cano e assincrono:
// sair antes cortaria a resposta do agente).
function leave() {
  if (leaving || !flushed || !posted) return;
  leaving = true;
  if (hold) clearTimeout(hold);
  try {
    process.exit(0);
  } catch (error) {
    // Sem exit possivel, o processo morre sozinho quando o loop esvazia.
  }
}

// ------------------------------------------------------------ o corpo do aviso

// O estado do aviso, com as duas excecoes do Antigravity. Sem payload valido,
// devolve '' (nada a mandar).
function stateFor(states, payload) {
  var state = text(states[event]);
  if (!state || agent !== 'antigravity' || !payload) return state;
  if (payload.error) {
    // A ferramenta quebrou: a mesa fica vermelha ate o proximo aviso dela.
    if (event === 'PostToolUse' || event === 'Stop') state = 'error';
  } else if (event === 'Stop' && payload.fullyIdle === false) {
    // Turno acabado mas ainda ha trabalho na maquina: nao e "esperando voce".
    state = 'working';
  }
  return state;
}

// A pasta da conversa, quando o payload diz: o Qoder manda `cwd`; o Antigravity
// manda o caminho do trabalho dentro da chamada de ferramenta.
function cwdOf(payload) {
  if (!payload) return '';
  var cwd = text(payload.cwd).trim();
  if (cwd || agent !== 'antigravity') return cwd;
  var call = payload.toolCall;
  if (call && typeof call === 'object' && call.args && typeof call.args === 'object') {
    cwd = text(call.args.Cwd).trim();
    if (cwd) return cwd;
  }
  if (Array.isArray(payload.workspacePaths)) return text(payload.workspacePaths[0]).trim();
  return '';
}

// O uuid da conversa dentro do caminho da transcricao
// (.../brain/<uuid>/.system_generated/logs/transcript.jsonl). Sem uuid no caminho
// nao ha conversa nenhuma: nome de pasta NAO vale (colidiria e viraria caminho).
function uuidOfTranscript(value) {
  var filePath = text(value).trim();
  if (!filePath) return '';
  var parts = filePath.split(/[\\/]+/).filter(function (part) { return part !== ''; });
  for (var i = parts.length - 2; i >= 0; i--) {
    if (UUID_RE.test(parts[i])) return parts[i];
  }
  return '';
}

// O id da mesa: '<agente>:<conversa>'. Sem conversa conhecida, nao ha aviso.
// Para o Antigravity a conversa SO pode ser um uuid: `conversationId`, e na falta
// dele um uuid dentro de `transcriptPath`; se nenhum dos dois for uuid, nao manda
// aviso nenhum (o id viraria caminho de arquivo na Tarefa 4).
function idOf(payload) {
  if (!payload) return '';
  if (agent === 'qoder') {
    var session = idText(payload.session_id);
    return session ? 'qoder:' + session : '';
  }
  if (agent === 'antigravity') {
    var conversation = idText(payload.conversationId);
    if (!isUuid(conversation)) conversation = uuidOfTranscript(payload.transcriptPath);
    return conversation ? 'antigravity:' + conversation : '';
  }
  if (agent === 'claude') {
    var claudeSession = idText(payload.session_id);
    return claudeSession ? 'claude:' + claudeSession : '';
  }
  return '';
}

function helperOf(payload) {
  if (!payload) return '';
  var call = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : null;
  var tool = (text(payload.tool_name) || text(payload.toolName) || (call ? text(call.name) : '')).toLowerCase();
  if (!tool) return '';
  var input = payload.tool_input || payload.toolInput || (call ? call.args : null);
  var roleText = '';
  if (input && typeof input === 'object') {
    roleText = (text(input.Role) + ' ' + text(input.role) + ' ' +
      text(input.subagent_type) + ' ' + text(input.TypeName) + ' ' +
      text(input.description)).toLowerCase();
  }
  if (/(enter_plan_mode|exit_plan_mode|enterplanmode|exitplanmode|plan_review|code_review|review_pr|\breview\b)/.test(tool)) {
    return 'sup';
  }
  if (/(invoke_subagent|subagent|run_workflow|\bswarm\b|\bagent\b|\btask\b)/.test(tool)) {
    return /(supervis|review|revis|audit|plan|\bsup\b)/.test(roleText) ? 'sup' : 'sub';
  }
  return '';
}

// Chamada em segundo plano declarada pelo proprio Qoder: no comeco vale o
// `tool_input.run_in_background`; no fim, a resposta "Async agent launched".
// Sem este sinal a sala depende da regra de duracao (BACKGROUND_MS), e um
// despacho que demora mais de 1,5 s para confirmar derrubava da mesa um
// subagente que ainda estava rodando (medido 2026-12-19 no chat 05e3df7c: 11,6 s).
function bgOf(payload) {
  if (!payload) return false;
  var input = payload.tool_input || payload.toolInput || null;
  var call = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : null;
  if (!input && call && call.args && typeof call.args === 'object') input = call.args;
  if (input && typeof input === 'object' &&
      (input.run_in_background === true || input.run_in_background === 'true')) return true;
  var resp = payload.tool_response;
  if (resp === undefined) resp = payload.toolResponse;
  if (resp === undefined && call) resp = call.response;
  if (resp === undefined || resp === null) return false;
  var respText = '';
  try {
    respText = typeof resp === 'string' ? resp : JSON.stringify(resp);
  } catch (error) {
    return false;
  }
  return respText.indexOf('Async agent launched') !== -1 ||
    respText.indexOf('launched successfully') !== -1;
}

// O id da chamada de ferramenta: o Qoder manda `tool_use_id`, o Antigravity pode
// vir dentro de `toolCall`. E o que deixa a sala casar o comeco e o fim da mesma
// chamada (um subagente em primeiro plano dura; em segundo plano volta em
// instantes) e contar varios helpers na mesma mesa.
function callOf(payload) {
  if (!payload) return '';
  var call = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : null;
  var id = idText(payload.tool_use_id) || idText(payload.toolUseId) || (call ? idText(call.id) : '');
  return id.slice(0, 64);
}

function buildBody(payloadText) {
  var states = agent === 'qoder' ? QODER_STATES
    : (agent === 'antigravity' ? ANTIGRAVITY_STATES
      : (agent === 'claude' ? CLAUDE_STATES : null));
  // Evento fora da tabela (ou agente que nao e o nosso): nenhuma chamada.
  if (!states || !has(states, event)) return null;
  var payload = parseObject(payloadText);
  var id = idOf(payload);
  if (!id) return null;
  var state = stateFor(states, payload);
  if (!state) return null;
  var body = { agent: agent, id: id, state: state, event: event, cwd: cwdOf(payload),
    // So o Antigravity em PostToolUse/Stop conta o erro do payload: a tabela do
    // Qoder nao tem estado de erro, e PreInvocation/PostInvocation nao viram erro.
    error: agent === 'antigravity' && (event === 'PostToolUse' || event === 'Stop') &&
      !!(payload && payload.error) };
  var helper = helperOf(payload);
  if (helper) {
    body.helper = helper;
    var call = callOf(payload);
    if (call) body.call = call;
    if (bgOf(payload)) body.bg = 1;
  }
  return body;
}

// JSON do stdin: so um objeto vale; vetor, numero e texto nao sao payload.
function parseObject(payloadText) {
  if (!payloadText) return null;
  var data = null;
  try {
    data = JSON.parse(payloadText.charCodeAt(0) === 0xFEFF ? payloadText.slice(1) : payloadText);
  } catch (error) {
    return null;
  }
  return (data && typeof data === 'object' && !Array.isArray(data)) ? data : null;
}

// A porta do escritorio: ESCRITORIO_PORT e conferido, e um valor que nao presta
// (letra, vazio, zero, fora da faixa, decimal) NAO derruba o aviso nem o processo:
// ele cai de proposito na porta padrao, que e o escritorio vivo (3000). Falhar
// aberto quer dizer isto: uma linha no stdout, codigo 0 e o aviso para o padrao.
// (Anotado para a Tarefa 6: `ESCRITORIO_PORT=abc` num hook enviado de outro
// projeto manda o aviso para o escritorio real em vez de sumir.)
function officePort() {
  var value = Number(text(process.env.ESCRITORIO_PORT).trim());
  if (!Number.isInteger(value) || value <= 0 || value >= 65536) return DEFAULT_PORT;
  return value;
}

// ----------------------------------------------------------------- o POST

function settle() {
  if (posted) return;
  posted = true;
  if (hold) clearTimeout(hold);
  leave();
}

// Atira o aviso e esquece: a resposta do escritorio nao interessa, e o socket nao
// pode segurar o processo. O `hold` so da tempo de os bytes saido do processo.
function send(body) {
  var payload = '';
  try {
    payload = JSON.stringify(body);
  } catch (error) {
    settle();
    return;
  }
  var size = Buffer.byteLength(payload, 'utf8');
  if (!size || size > BODY_MAX) {
    settle();   // o servidor recusaria: nao perde tempo tentando
    return;
  }
  var req = null;
  try {
    req = http.request({
      host: '127.0.0.1',
      port: officePort(),
      path: '/state',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(size) },
      timeout: POST_TIMEOUT_MS
    });
  } catch (error) {
    settle();
    return;
  }
  req.on('error', settle);           // escritorio desligado: segue a vida
  req.on('timeout', function () {    // escritorio parado no meio: sai igual
    settle();
    try { req.destroy(); } catch (error) {}
  });
  req.on('socket', function (socket) {
    try { socket.unref(); } catch (error) {}   // o aviso nunca segura o processo
  });
  hold = setTimeout(function () {
    settle();
    try { req.destroy(); } catch (error) {}
  }, POST_TIMEOUT_MS);
  try {
    req.end(payload, 'utf8', settle);   // 'finish' = os bytes ja sairam
  } catch (error) {
    settle();
  }
}

// ---------------------------------------------------------------- stdin

var raw = '';
var stdinBig = false;   // passou do STDIN_MAX: para de acumular, o resto nao interessa
var stdinTimer = null;

function stopInput() {
  try { process.stdin.removeAllListeners('data'); } catch (error) {}
  try { process.stdin.destroy(); } catch (error) {}
}

function finish(body) {
  if (finished) return;
  finished = true;
  if (stdinTimer) clearTimeout(stdinTimer);
  stopInput();
  writeAnswer();          // (3) a resposta vem antes do aviso, sempre
  if (!body) {
    posted = true;        // sem aviso: so falta a linha sair
    leave();
    return;
  }
  send(body);             // (4) define posted quando o aviso sair
}

function onData(chunk) {
  if (finished) return;
  if (stdinBig) return;   // acima do teto: so drena o cano, nao guarda mais nada
  raw += chunk;
  // Payload acima do STDIN_MAX: o JSON chega cortado de qualquer jeito. Esquece o
  // buffer (nao estoura a memoria), deixa o resto escoar e responde igual — sem
  // mandar aviso nenhum. Um stdin de 300 KB nao trava nem quebra o agente.
  if (raw.length > STDIN_MAX) { stdinBig = true; raw = ''; }
}

function start() {
  try {
    process.stdout.on('error', function () {});   // stdout fechado no meio do caminho
    process.stdin.on('error', function () { finish(buildBody(raw)); });
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onData);
    process.stdin.on('end', function () { finish(buildBody(raw)); });
    // O prazo do stdin: um timer desligado do loop — quem segura o processo vivo
    // ate aqui e o proprio cano de entrada.
    stdinTimer = setTimeout(function () { finish(buildBody(raw)); }, STDIN_MS);
    if (stdinTimer.unref) stdinTimer.unref();
  } catch (error) {
    finish(null);
  }
}

// Rede de seguranca (nunca segura o loop por si): se algo travar este processo,
// ele sai sozinho com o codigo 0 depois de SAFETY_MS.
var safety = setTimeout(function () {
  writeAnswer();
  try { process.exit(0); } catch (error) {}
}, SAFETY_MS);
if (safety.unref) safety.unref();

// Nada de excecao escapando: ela responde o que o agente espera e sai 0 assim que
// a linha estiver fora (o timer de seguranca acima cobre o resto).
process.on('uncaughtException', function () {
  posted = true;
  writeAnswer();
});

try {
  start();
} catch (error) {
  finish(null);
}
