#!/usr/bin/env node
'use strict';

// Instalador dos hooks do escritorio (Tarefa 7, rodada de correcao 1).
//
//   node tools/install-hooks.js             # registra nos dois programas
//   node tools/install-hooks.js --remove    # desfaz, achando so as entradas nossas
//
// Este script ESCREVE FORA da pasta do projeto (~/.qoder/settings.json e
// ~/.gemini/config/hooks.json). Ele nunca roda sozinho: so se o Yury disser que
// pode. Os caminhos podem ser trocados por flags (--qoder=<arquivo>,
// --antigravity=<arquivo>, --hook-script=<arquivo>) ou pelas variaveis
// ESCRITORIO_QODER_SETTINGS / ESCRITORIO_ANTIGRAVITY_HOOKS — e assim que
// tools/check-install.js testa tudo em copias dentro de os.tmpdir(), sem tocar
// a maquina.
//
// Regras de convivencia com o Clawd (medido em 2026-12-14):
//  - Qoder: um objeto SEPARADO em cada evento, achado pelo name === 'escritorio'.
//    O instalador do Clawd so mexe nos objetos com o texto 'qoder-hook.js' no
//    comando, entao o nosso comando nunca carrega esse texto (guarda abaixo).
//  - Antigravity: a nossa chave de topo e 'escritorio-pixel'; o Clawd regrava so
//    a chave 'clawd'. Nenhuma chave que nao e nossa e tocada.
//  - ANTES de QUALQUER escrita, copia para <arquivo>.bak-<AAAA-MM-DD>-pre-escritorio
//    (com -HHMMSS no fim se ja existe; backup existente nunca e sobrescrito).
//  - Arquivo que nao existe, nao abre ou nao e JSON valido: NADA e escrito nele,
//    o motivo e impresso, e o instalador segue para o outro arquivo.
//  - (rodada 1) Arquivo que NAO esta no formato canonico JSON.stringify(...,null,2)
//    — indentacao diferente, CRLF, BOM, newline final — ou que tem chaves
//    duplicadas: NADA e escrito nele (nem backup), com o motivo; o outro arquivo
//    segue. Reescrever um arquivo assim mudaria bytes que nao sao nossos.
//  - (rodada 1) O --remove mexe ao nivel da ENTRADA do hook: tira so os itens
//    name === 'escritorio' (a chave 'escritorio-pixel' do Antigravity e nossa
//    inteira). Array que ficar vazio fica como []; um evento ou a chave "hooks"
//    so saem se o instalador registrou (no traco <arquivo>.escritorio-created)
//    que foi ELE quem criou aquele espaco.
//  - Escrita: JSON.stringify(..., null, 2) num arquivo temporario UNICO da mesma
//    pasta (pid + hora + contador), renomeado por cima; no fim, JSON.parse de
//    novo para provar. Se a escrita falhar depois do backup, o aviso diz onde o
//    backup esta.

var fs = require('fs');
var os = require('os');
var path = require('path');

var ROOT = path.join(__dirname, '..');
var HOOK_SCRIPT = path.join(ROOT, 'hooks', 'escritorio-hook.js').split(path.sep).join('/');

var QODER_NAME = 'escritorio';             // marca a entrada nossa no settings.json
var ANTIGRAVITY_KEY = 'escritorio-pixel';  // a nossa chave de topo no hooks.json
var FORBIDDEN_TEXT = 'qoder-hook.js';      // assinatura do Clawd: nunca no nosso comando

var QODER_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest', 'PermissionDenied',
  'SessionEnd'];
// Os 4 eventos do Antigravity. PreToolUse fica de fora de proposito: ele pediria
// decisao a cada ferramenta (ver hooks/escritorio-hook.js e o plano).
var ANTIGRAVITY_EVENTS = ['PreInvocation', 'PostToolUse', 'PostInvocation', 'Stop'];
var CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest', 'SessionEnd'];

// ------------------------------------------------------------------- os formatos

// O argv do hook e '<agente> <Evento>' — igual ao contrato de escritorio-hook.js.
function qoderCommand(event) { return 'node "' + HOOK_SCRIPT + '" qoder ' + event; }
function antigravityCommand(event) { return 'node "' + HOOK_SCRIPT + '" antigravity ' + event; }
function claudeCommand(event) { return 'node "' + HOOK_SCRIPT + '" claude ' + event; }

function wantedQoderEntry(event) {
  return { name: QODER_NAME, type: 'command', command: qoderCommand(event) };
}

function wantedQoderObject(event) {
  return { matcher: '*', hooks: [wantedQoderEntry(event)] };
}

function wantedClaudeEntry(event) {
  return { type: 'command', command: claudeCommand(event) };
}

function wantedClaudeObject(event) {
  return { matcher: '', hooks: [wantedClaudeEntry(event)] };
}

function wantedAntigravityGroup() {
  var group = {};
  ANTIGRAVITY_EVENTS.forEach(function (event) {
    group[event] = [{ type: 'command', command: antigravityCommand(event), timeout: 10 }];
  });
  return group;
}

// ------------------------------------------------------------------- linha de comando

function readFlag(name) {
  var args = process.argv.slice(2);
  var prefix = name + '=';
  for (var i = 0; i < args.length; i++) {
    if (args[i].indexOf(prefix) === 0) return args[i].slice(prefix.length);
    if (args[i] === name && i + 1 < args.length) return args[i + 1];
  }
  return '';
}

var REMOVE = process.argv.indexOf('--remove') !== -1;
var QODER_FILE = readFlag('--qoder') || process.env.ESCRITORIO_QODER_SETTINGS ||
  path.join(os.homedir(), '.qoder', 'settings.json');
var ANTIGRAVITY_FILE = readFlag('--antigravity') || process.env.ESCRITORIO_ANTIGRAVITY_HOOKS ||
  path.join(os.homedir(), '.gemini', 'config', 'hooks.json');
var claudeFlag = readFlag('--claude');
var CLAUDE_FILE = claudeFlag || process.env.ESCRITORIO_CLAUDE_SETTINGS ||
  path.join(os.homedir(), '.claude', 'settings.json');
var CLAUDE_EXPLICIT = !!(claudeFlag || process.env.ESCRITORIO_CLAUDE_SETTINGS);
// --hook-script existe so para o teste provar a recusa com script faltando.
var hookOverride = readFlag('--hook-script');
if (hookOverride) HOOK_SCRIPT = hookOverride.split(path.sep).join('/');

// Guarda de convivencia: se um dia a gente mudar o caminho do script para dentro
// de uma pasta com o texto do Clawd, o objeto deixaria de ser nosso aos olhos do
// instalador deles. Nesse caso o instalador recusa antes de escrever qualquer coisa.
if (qoderCommand('X').indexOf(FORBIDDEN_TEXT) !== -1 ||
    claudeCommand('X').indexOf(FORBIDDEN_TEXT) !== -1) {
  console.error('erro: o comando do hook conteria "' + FORBIDDEN_TEXT +
  '" (caminho: ' + HOOK_SCRIPT + '); nada foi escrito.');
  process.exit(2);
}

// Rodada 1: nao registrar comando que aponta para arquivo que nao existe.
// (So na instalacao: o --remove funciona mesmo com o script ja apagado.)
if (!REMOVE && !fs.existsSync(HOOK_SCRIPT)) {
  console.error('erro: o script do hook nao existe em: ' + HOOK_SCRIPT);
  console.error('Nada foi escrito: o instalador se recusa a registrar um comando que aponta');
  console.error('para um arquivo faltando. (Para tirar entradas antigas use --remove.)');
  process.exit(2);
}

// ------------------------------------------------------------------- utilidades

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isOurQoderHook(hook) {
  return isPlainObject(hook) && hook.name === QODER_NAME;
}

function isOurClaudeHook(hook) {
  return isPlainObject(hook) && typeof hook.command === 'string' &&
    hook.command.indexOf('escritorio-hook.js') !== -1 &&
    hook.command.indexOf(' claude ') !== -1;
}

// O objeto que o INSTALADOR cria e sempre {matcher, hooks:[entrada nossa]}.
// Depois de tirar a nossa entrada, sobra {matcher, hooks:[]}: essa forma mostra
// que o objeto e nosso. Um objeto com mais alguma coisa (chaves extras, ou outras
// entradas dentro de hooks) NUNCA e apagado.
function looksLikeOurQoderObject(obj) {
  if (!isPlainObject(obj) || !Array.isArray(obj.hooks) || obj.hooks.length !== 0) return false;
  var keys = Object.keys(obj);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i] !== 'matcher' && keys[i] !== 'hooks') return false;
  }
  return true;
}

// Acha a primeira (e as repetidas) entradas nossas dentro da lista do evento,
// inclusive aninhadas num objeto que tem outras entradas (ex.: o objeto do Clawd).
function findOurEntries(list, isOurFn) {
  var hits = [];
  for (var i = 0; i < list.length; i++) {
    var obj = list[i];
    if (!isPlainObject(obj) || !Array.isArray(obj.hooks)) continue;
    for (var j = 0; j < obj.hooks.length; j++) {
      if (isOurFn(obj.hooks[j])) hits.push({ obj: obj, idx: j });
    }
  }
  return hits;
}

// Varre o TEXTO atras da primeira chave duplicada dentro de um mesmo objeto.
// (JSON.parse guarda so a ultima copia: reescrever apagaria as outras bytes.)
// Nao precisa ser um parser completo — so roda em texto que ja parseou.
function findDuplicateKey(text) {
  var stack = [];
  var i = 0;

  function skipWs(j) {
    while (j < text.length && (text.charAt(j) === ' ' || text.charAt(j) === '\t' ||
      text.charAt(j) === '\n' || text.charAt(j) === '\r')) j++;
    return j;
  }

  function readString(j) { // text.charAt(j) === '"'; devolve {end, value} ou null
    var value = '';
    j++;
    while (j < text.length) {
      var c = text.charAt(j);
      if (c === '\\') { value += c + text.charAt(j + 1); j += 2; continue; }
      if (c === '"') return { end: j + 1, value: value };
      value += c;
      j++;
    }
    return null;
  }

  while (i < text.length) {
    var ch = text.charAt(i);
    if (ch === '"') {
      var s = readString(i);
      if (!s) return null;
      var after = skipWs(s.end);
      var top = stack[stack.length - 1];
      if (text.charAt(after) === ':' && top && !top.arr) {
        if (top.seen[s.value] === true) return s.value;
        top.seen[s.value] = true;
      }
      i = s.end;
      continue;
    }
    if (ch === '{') stack.push({ arr: false, seen: Object.create(null) });
    else if (ch === '[') stack.push({ arr: true, seen: null });
    else if (ch === '}' || ch === ']') stack.pop();
    i++;
  }
  return null;
}

// true se alguma chave 'apiKey' existe em qualquer nivel do JSON parseado.
function hasKeyNamed(value, name) {
  if (Array.isArray(value)) {
    for (var i = 0; i < value.length; i++) if (hasKeyNamed(value[i], name)) return true;
    return false;
  }
  if (isPlainObject(value)) {
    var keys = Object.keys(value);
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] === name || hasKeyNamed(value[keys[k]], name)) return true;
    }
  }
  return false;
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }

function stampDate() {
  var d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function stampTime() {
  var d = new Date();
  return pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
}

// Nome do backup do plano; --remove ganha o sufixo '-remove' para nao brigar com
// o backup da instalacao do mesmo dia.
function backupPathFor(file, tag) {
  return file + '.bak-' + stampDate() + '-pre-escritorio' + (tag ? '-' + tag : '');
}

// Nome do arquivo temporario de escrita: UNICO (pid + relogio + contador) para
// duas rodadas — ou dois instaladores — nao brigarem pelo mesmo .tmp.
var tmpCounter = 0;
function uniqueTmpName(file) {
  tmpCounter++;
  return file + '.escritorio-tmp-' + process.pid + '-' + Date.now() + '-' + tmpCounter;
}

// ------------------------------------------- o traco do que a instalacao criou
//
// Arquivo ao lado da configuracao (<arquivo>.escritorio-created) que anota quais
// eventos e a chave "hooks" FORAM CRIADOS pela nossa instalacao. E assim que o
// --remove sabe o que ele pode apagar: o que nao esta no traco era do outro
// programa e volta a ficar como array vazio / chave vazia, intocada.

function tracePathFor(file) { return file + '.escritorio-created'; }

function readTrace(file) {
  try {
    var raw = JSON.parse(fs.readFileSync(tracePathFor(file), 'utf8'));
    if (!isPlainObject(raw)) return null;
    var events = {};
    if (Array.isArray(raw.events)) {
      for (var i = 0; i < raw.events.length; i++) events[raw.events[i]] = true;
    }
    return { hooksRoot: raw.hooksRoot === true, events: events };
  } catch (ignored) {
    return null;
  }
}

function writeTrace(file, created) {
  var old = readTrace(file);
  var events = {};
  var name;
  if (old) for (name in old.events) events[name] = true;
  for (var i = 0; i < created.events.length; i++) events[created.events[i]] = true;
  var list = Object.keys(events);
  var merged = { hooksRoot: (old && old.hooksRoot) || created.hooksRoot, events: list };
  fs.writeFileSync(tracePathFor(file), JSON.stringify(merged, null, 2));
}

// ------------------------------------------------------------------- os dois arquivos

// Mexe no objeto ja parseado do settings.json (Qoder ou Claude Code). Devolve
// {changes, created} ou {error:'motivo'}; em caso de erro o chamador descarta tudo sem escrever.
function applyHooksArray(data, removeMode, trace, events, wantedObjectFn, isOurFn) {
  var changes = [];
  var created = { hooksRoot: false, events: [] };
  var hooks = data.hooks;
  if (hooks === undefined) {
    if (removeMode) return { changes: [] };   // sem "hooks" nao ha o que tirar
    hooks = data.hooks = {};
    created.hooksRoot = true;
  }
  if (!isPlainObject(hooks)) {
    return { error: 'a chave "hooks" nao e um objeto; nada sera mexido neste arquivo' };
  }
  var traceEvents = (trace && trace.events) || {};

  for (var e = 0; e < events.length; e++) {
    var event = events[e];
    var list = hooks[event];
    if (list === undefined) {
      if (removeMode) continue;
      list = hooks[event] = [];
      created.events.push(event);
    }
    if (!Array.isArray(list)) {
      return { error: 'hooks["' + event + '"] nao e uma lista; nada sera mexido neste arquivo' };
    }

    if (removeMode) {
      // Rodada 1: nivel da ENTRADA. Tira so os itens nossos, inclusive os
      // aninhados num objeto que tem entradas de outro programa (o objeto fica,
      // com as entradas dos outros byte a byte iguais). O objeto todo so sai se,
      // depois de tirar as nossas, ele ficar sem hooks E a forma dele for a que
      // o instalador cria ({matcher, hooks}). O evento todo so sai se o traco da
      // instalacao disse que foi ele quem criou aquela chave; senao o array
      // vazio fica no lugar (era do outro programa).
      var removedAny = false;
      for (var i = list.length - 1; i >= 0; i--) {
        var obj = list[i];
        if (!isPlainObject(obj) || !Array.isArray(obj.hooks)) continue;
        var cut = 0;
        for (var j = obj.hooks.length - 1; j >= 0; j--) {
          if (isOurFn(obj.hooks[j])) { obj.hooks.splice(j, 1); cut++; }
        }
        if (!cut) continue;
        removedAny = true;
        if (obj.hooks.length === 0 && looksLikeOurQoderObject(obj)) list.splice(i, 1);
      }
      if (!removedAny) continue;
      var line = '- hooks[' + event + ']: entrada "escritorio" removida';
      if (list.length === 0 && traceEvents[event] === true) {
        delete hooks[event];
        line += '; o evento sai junto (a instalacao registrou que foi ela quem o criou)';
      }
      changes.push(line);
      continue;
    }

    var wanted = wantedObjectFn(event);
    var hits = findOurEntries(list, isOurFn);
    if (hits.length === 0) {
      list.push(wanted);
      changes.push('+ hooks[' + event + ']: objeto "escritorio" registrado');
      continue;
    }
    // A primeira entrada nossa e a canônica: atualiza SÓ ela, no lugar, sem
    // tocar nas outras entradas do mesmo objeto. Repetidas depois da primeira
    // saem (espiele de tras para frente para os indices nao correrem).
    if (JSON.stringify(hits[0].obj.hooks[hits[0].idx]) !== JSON.stringify(wanted.hooks[0])) {
      hits[0].obj.hooks[hits[0].idx] = wanted.hooks[0];
      changes.push('~ hooks[' + event + ']: entrada "escritorio" atualizada');
    }
    for (var h = hits.length - 1; h >= 1; h--) {
      hits[h].obj.hooks.splice(hits[h].idx, 1);
      changes.push('- hooks[' + event + ']: entrada "escritorio" repetida removida');
    }
  }

  // A raiz "hooks" que a gente criou e ficou vazia volta a sair (so com traco).
  if (removeMode && changes.length > 0 && trace && trace.hooksRoot &&
    Object.keys(data.hooks).length === 0) {
    delete data.hooks;
    changes.push('- hooks: chave "hooks" removida (a instalacao registrou que foi ela quem a criou)');
  }
  return { changes: changes, created: created };
}

function applyQoder(data, removeMode, trace) {
  return applyHooksArray(data, removeMode, trace, QODER_EVENTS, wantedQoderObject, isOurQoderHook);
}

function applyClaude(data, removeMode, trace) {
  return applyHooksArray(data, removeMode, trace, CLAUDE_EVENTS, wantedClaudeObject, isOurClaudeHook);
}

function applyAntigravity(data, removeMode) {
  if (removeMode) {
    if (data[ANTIGRAVITY_KEY] === undefined) return { changes: [] };
    delete data[ANTIGRAVITY_KEY];
    return { changes: ['- ' + ANTIGRAVITY_KEY + ': grupo removido'] };
  }
  if (data[ANTIGRAVITY_KEY] !== undefined && !isPlainObject(data[ANTIGRAVITY_KEY])) {
    return { error: 'a chave "' + ANTIGRAVITY_KEY + '" existe mas nao e um objeto; nada sera mexido' };
  }
  var wanted = wantedAntigravityGroup();
  if (data[ANTIGRAVITY_KEY] === undefined) {
    data[ANTIGRAVITY_KEY] = wanted;
    return { changes: ['+ ' + ANTIGRAVITY_KEY + ': ' + ANTIGRAVITY_EVENTS.join(', ')] };
  }
  if (JSON.stringify(data[ANTIGRAVITY_KEY]) === JSON.stringify(wanted)) return { changes: [] };
  data[ANTIGRAVITY_KEY] = wanted;   // a chave e nossa; as chaves dos outros seguem intactas
  return { changes: ['~ ' + ANTIGRAVITY_KEY + ': grupo atualizado para o comando de agora'] };
}

// Devolve 'changed' | 'unchanged' | 'skipped' | 'failed'. Em 'failed' nada foi escrito.
// useTrace marca o arquivo do Qoder e Claude Code (o do Antigravity nao precisa de traco: a
// chave inteira escritorio-pixel e nossa).
function processFile(label, file, applyFn, useTrace, optionalMissing) {
  console.log('--- ' + label + ': ' + file);

  function fail(why) {
    console.log('    NADA foi escrito: ' + why);
    return 'failed';
  }

  if (!fs.existsSync(file)) {
    if (optionalMissing === true) {
      console.log('    ignorado: o arquivo nao existe (programa nao encontrado)');
      return 'skipped';
    }
    return fail('o arquivo nao existe');
  }

  var text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return fail('o arquivo nao pode ser lido (' + error.message + ')');
  }
  var data;
  // BOM na frente: o corpo pode ate ser JSON, mas o arquivo nao esta no formato
  // canonico — parsear o corpo so para a recusa sair pelo motivo certo ("nao e
  // canonico"), nunca pela reescrita (a comparacao canonica embaixo pega o BOM).
  var hadBom = text.charCodeAt(0) === 0xFEFF;
  try {
    data = JSON.parse(hadBom ? text.slice(1) : text);
  } catch (error) {
    return fail('o arquivo nao e JSON valido (' + error.message + ')');
  }
  if (!isPlainObject(data)) return fail('o JSON do arquivo nao e um objeto');

  // Rodada 1: so regrava um arquivo quem sabe reproduce ele byte a byte no
  // formato canonico. Se nao, a escrita mudaria bytes do outro programa (e o
  // --remove nao conseguiria devolve-los) — recusa e segue para o outro.
  var canonical = JSON.stringify(data, null, 2);
  if (canonical !== text) {
    var dup = findDuplicateKey(text);
    if (dup !== null) {
      return fail('tem a chave duplicada "' + dup + '"; o JSON.parse guarda so a ultima ' +
        'copia e a reescrita apagaria as outras');
    }
    return fail('o formato nao e canonico (indentacao, CRLF, BOM ou newline final ' +
      'diferentes de JSON.stringify(..., null, 2)); reescrever mudaria bytes que nao sao nossos');
  }

  var trace = useTrace ? readTrace(file) : null;
  var result = applyFn(data, REMOVE, trace);
  if (result.error) return fail(result.error);
  if (result.changes.length === 0) {
    console.log('    ja esta igual ao que queremos: nada a mudar');
    return 'unchanged';
  }

  // Backup datado ANTES de qualquer escrita; nunca sobrescreve backup existente.
  // Se o nome do dia ja existe, tenta com hora; se essa hora tambem ja passou
  // (duas rodadas no mesmo segundo), acrescenta um contador — nunca substitui.
  var base = backupPathFor(file, REMOVE ? 'remove' : '');
  var backup = base;
  var tries = 0;
  while (fs.existsSync(backup)) {
    tries++;
    backup = tries === 1 ? base + '-' + stampTime() : base + '-' + stampTime() + '-' + tries;
    if (tries > 100) return fail('nao sobrou nome livre de backup depois de ' + base);
  }

  var tmp = uniqueTmpName(file);
  var backupMade = false;
  try {
    fs.copyFileSync(file, backup);
    backupMade = true;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp); } catch (ignored) {}
    if (backupMade) {
      console.log('    falha ao escrever (' + error.message + ') depois de criar o backup;');
      console.log('    EXISTE uma copia do conteudo de antes em: ' + backup);
    } else {
      console.log('    falha ao criar o backup (' + error.message + '); o arquivo original nao foi tocado');
    }
    return 'failed';
  }

  if (hasKeyNamed(data, 'apiKey')) {
    console.log('    Aviso: a copia de backup (' + path.basename(backup) + ') contem a mesma');
    console.log('    chave "apiKey" do original: trate o .bak como credencial (apague-o quando');
    console.log('    nao precisar mais dele).');
  }

  // Prova: reler com JSON.parse. Se algo der errado, volta pelo backup.
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    try { fs.copyFileSync(backup, file); } catch (ignored) {}
    console.log('    a releitura nao veio como JSON valido; o backup foi restaurado (' + error.message + ')');
    return 'failed';
  }

  // Rodada 1: mantem o traco do que a instalacao criou (para o --remove saber o
  // que pode apagar) e limpa o traco depois de um --remove que realmente escreveu.
  if (useTrace) {
    if (!REMOVE && result.created && (result.created.hooksRoot || result.created.events.length > 0)) {
      try {
        writeTrace(file, result.created);
      } catch (error) {
        console.log('    Aviso: nao deu para gravar o traco de criacao (' + error.message + ');');
        console.log('    nesse caso o --remove deixa os arrays vazios no lugar (nunca apaga o alheio).');
      }
    }
    if (REMOVE && fs.existsSync(tracePathFor(file))) {
      try { fs.rmSync(tracePathFor(file)); } catch (ignored) {}
    }
  }

  result.changes.forEach(function (line) { console.log('    ' + line); });
  console.log('    backup: ' + backup);
  return 'changed';
}

// ----------------------------------------------------------------------- rodar

console.log(REMOVE ? 'Removendo o hook do escritorio:' : 'Instalando o hook do escritorio:');
console.log('  comando no Qoder......: ' + qoderCommand('<Evento>'));
console.log('  comando no Antigravity: ' + antigravityCommand('<Evento>'));
console.log('  comando no Claude Code: ' + claudeCommand('<Evento>'));

// Os arquivos sao processados sempre, um apos o outro: a recusa de um (JSON
// quebrado, formato estranho) nao pode impedir o outro de ser instalado no mesmo round.
var qoderResult = processFile('Qoder', QODER_FILE, applyQoder, true);
var antigravityResult = processFile('Antigravity', ANTIGRAVITY_FILE, applyAntigravity, false);
var claudeResult = processFile('Claude Code', CLAUDE_FILE, applyClaude, true, !CLAUDE_EXPLICIT);

console.log('');
if (qoderResult === 'changed') {
  console.log('Aviso: o Qoder provavelmente so vai comecar a mandar os avisos novos depois');
  console.log('de ser reiniciado (nao ha sinal de que ele releia o settings.json em execucao).');
  console.log('Este instalador nao matou nem reiniciou nada: a hora de reiniciar e sua.');
}
if (antigravityResult === 'changed') {
  console.log('Aviso: o Antigravity passa a mandar avisos ao abrir a proxima conversa');
  console.log('(fechar e abrir o programa basta; nada foi morto por aqui).');
}
if (claudeResult === 'changed') {
  console.log('Aviso: o Claude Code passa a usar os hooks ao iniciar a proxima sessao');
  console.log('(/hooks mostra os hooks carregados; nada foi morto por aqui).');
}

// Rodada 1: o script do hook herda o ambiente do agente que o chama.
if (!REMOVE && (qoderResult === 'changed' || antigravityResult === 'changed' || claudeResult === 'changed')) {
  console.log('Aviso: o hook herda o ambiente do agente. Se houver um ESCRITORIO_PORT na');
  console.log('sessao do Qoder, Antigravity ou Claude Code, TODOS os avisos vao para essa porta, nao');
  console.log('para a 3000. O escritorio precisa estar rodando na porta 3000 — ou entao');
  console.log('edite o comando instalado para apontar para a porta certa.');
}

if (qoderResult === 'failed' || antigravityResult === 'failed' || claudeResult === 'failed') process.exit(1);
