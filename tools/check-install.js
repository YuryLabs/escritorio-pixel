'use strict';

// Confere tools/install-hooks.js usando so copias de mentira em os.tmpdir():
// o instalador nunca ve os arquivos reais de ~/.qoder e ~/.gemini (os caminhos
// chegam por flags e variaveis de ambiente apontando para a pasta temporaria).
//
// Os seis casos do plano (Tarefa 7), cada um marcado la embaixo:
//  1. depois de instalar, os 10 eventos do Qoder tem DOIS objetos: o do Clawd
//     (byte a byte igual) e o nosso, e o nosso comando nao carrega 'qoder-hook.js';
//  2. hooks.json ganhou a chave 'escritorio-pixel' com os 4 eventos, e a chave
//     'clawd' continua identica (comparada com o original);
//  3. rodar o instalador duas vezes nao duplica nada;
//  4. --remove tira so as entradas nossas e devolve os arquivos byte a byte;
//  5. JSON malformado no arquivo do Qoder: nada e escrito la, com explicacao;
//  6. backup criado com nome datado antes de qualquer escrita, sem sobrescrever
//     backup ja existente.
// Mais a rodada de correcao 1:
//  7. formato nao canonico (4 espacos, CRLF, BOM, newline final) ou chave
//     duplicada: o arquivo e RECUSADO (nada escrito, nenhum backup dele), com o
//     motivo certo, e vale tambem para o --remove;
//  8. --remove ao nivel da entrada: nossa entrada aninhada junto de uma 'clawd'
//     sobrevive ao clawd byte a byte; o "Stop": [] pre-existente continua la;
//     a raiz "hooks" e os eventos criados pela instalacao saem (pelo traco
//     .escritorio-created), e o script faltando / ESCRITORIO_PORT / apiKey tem
//     os avisos pedidos.
// Uso: node tools/check-install.js

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var spawnSync = require('child_process').spawnSync;

var ROOT = path.join(__dirname, '..');
var INSTALL = path.join(ROOT, 'tools', 'install-hooks.js');
var HOOK = path.join(ROOT, 'hooks', 'escritorio-hook.js').split(path.sep).join('/');

var QODER_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest', 'PermissionDenied',
  'SessionEnd'];
var AG_EVENTS = ['PreInvocation', 'PostToolUse', 'PostInvocation', 'Stop'];
var AG_KEY = 'escritorio-pixel';

// ------------------------------------------------------------------ a sala de mentira

var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-install-'));
var qFile = path.join(dir, 'settings.json');
var aFile = path.join(dir, 'hooks.json');

// O Clawd de mentira, igual ao arquivo de verdade: comando com 'qoder-hook.js'
// e o mesmo formato (objeto por evento no Qoder; no Antigravity, entrada direta
// em PreInvocation/PostInvocation/Stop e {matcher,hooks:[...]} em PostToolUse).
function clawdQoderObject(event) {
  return {
    matcher: '*',
    hooks: [{
      name: 'clawd',
      type: 'command',
      command: 'node "C:/Program Files/Clawd on Desk/resources/app.asar.unpacked/hooks/qoder-hook.js" "' + event + '"'
    }]
  };
}

var origQ = {
  enabledPlugins: { 'demo@a': true },
  hooks: {}
};
QODER_EVENTS.forEach(function (event) { origQ.hooks[event] = [clawdQoderObject(event)]; });

var origA = {
  clawd: {
    PreInvocation: [{ type: 'command', command: 'powershell.exe -EncodedCommand AAA=', timeout: 10 }],
    PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'powershell.exe -EncodedCommand BBB=', timeout: 10 }] }],
    PostInvocation: [{ type: 'command', command: 'powershell.exe -EncodedCommand CCC=', timeout: 10 }],
    Stop: [{ type: 'command', command: 'powershell.exe -EncodedCommand DDD=', timeout: 10 }]
  }
};

// Os arquivos reais gravam em JSON.stringify(..., null, 2) sem newline final
// (medido em 2026-12-15), entao as copias de mentira usam o mesmo formato — e
// so assim a volta byte a byte do --remove faz sentido de conferir.
function writeOriginals() {
  fs.writeFileSync(qFile, JSON.stringify(origQ, null, 2));
  fs.writeFileSync(aFile, JSON.stringify(origA, null, 2));
}
writeOriginals();
var origQText = fs.readFileSync(qFile, 'utf8');
var origAText = fs.readFileSync(aFile, 'utf8');

// ----------------------------------------------------------------------- helpers

function run(extraArgs, qPath, aPath, cPath) {
  var args = [INSTALL, '--qoder=' + (qPath || qFile), '--antigravity=' + (aPath || aFile)];
  if (cPath) args.push('--claude=' + cPath);
  var env = Object.assign({}, process.env, {
    ESCRITORIO_QODER_SETTINGS: qPath || qFile,
    ESCRITORIO_ANTIGRAVITY_HOOKS: aPath || aFile,
    ESCRITORIO_CLAUDE_SETTINGS: cPath || '',
    USERPROFILE: dir,
    HOME: dir
  });
  var r = spawnSync(process.execPath, args.concat(extraArgs || []), {
    encoding: 'utf8',
    env: env
  });
  assert.strictEqual(r.error, undefined, 'o instalador nem rodou: ' + (r.error && r.error.message));
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function countMatches(haystack, needle) {
  var n = 0;
  for (var i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) n++;
  return n;
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }
var d = new Date();
var DAY = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

function backupNames(file) {
  var prefix = path.basename(file) + '.bak-';
  return fs.readdirSync(dir).filter(function (name) { return name.indexOf(prefix) === 0; });
}

function ourQoderObject(event) {
  return {
    matcher: '*',
    hooks: [{ name: 'escritorio', type: 'command', command: 'node "' + HOOK + '" qoder ' + event }]
  };
}

// ------------------------------------------------------------- caso 1 e 2: instalar

var r1 = run([]);
assert.strictEqual(r1.status, 0, 'instalou e saiu com codigo != 0:\n' + r1.out);
assert.ok(!/kill|matar/i.test(r1.out), 'a saida fala em matar processo:\n' + r1.out);

// Caso 1: os 10 eventos, dois objetos cada, Clawd intocado byte a byte, sem o
// texto 'qoder-hook.js' no nosso comando.
var nowQ = JSON.parse(fs.readFileSync(qFile, 'utf8'));
QODER_EVENTS.forEach(function (event) {
  var list = nowQ.hooks[event];
  assert.ok(Array.isArray(list), 'caso 1: evento ' + event + ' nao e uma lista');
  assert.strictEqual(list.length, 2, 'caso 1: ' + event + ' tem ' + list.length + ' objetos, esperava 2');
  assert.strictEqual(JSON.stringify(list[0]), JSON.stringify(origQ.hooks[event][0]),
    'caso 1: ' + event + ' mexeu no objeto do Clawd');
  assert.strictEqual(JSON.stringify(list[1]), JSON.stringify(ourQoderObject(event)),
    'caso 1: ' + event + ' nosso objeto nao e o formato do plano');
  var command = list[1].hooks[0].command;
  assert.ok(command.indexOf('qoder-hook.js') === -1, 'caso 1: nosso comando carrega qoder-hook.js');
  assert.ok(command.indexOf('"' + HOOK + '" qoder ' + event) !== -1,
    'caso 1: nosso comando nao bate com o argv do hook (<agent> <Evento>): ' + command);
});
assert.deepStrictEqual(nowQ.enabledPlugins, origQ.enabledPlugins, 'caso 1: mexeu fora de hooks');
console.log('ok caso 1: 10 eventos do Qoder com o objeto do Clawd intacto + o nosso');

// Caso 2: a chave 'escritorio-pixel' com os 4 eventos; a chave do Clawd identica.
var nowA = JSON.parse(fs.readFileSync(aFile, 'utf8'));
assert.deepStrictEqual(Object.keys(nowA).sort(), ['clawd', AG_KEY],
  'caso 2: chaves de topo differentes de clawd + ' + AG_KEY);
assert.strictEqual(JSON.stringify(nowA.clawd), JSON.stringify(origA.clawd),
  'caso 2: a chave clawd mudou');
assert.deepStrictEqual(Object.keys(nowA[AG_KEY]), AG_EVENTS, 'caso 2: os 4 eventos faltando');
AG_EVENTS.forEach(function (event) {
  var entries = nowA[AG_KEY][event];
  assert.ok(Array.isArray(entries) && entries.length === 1, 'caso 2: ' + event + ' nao e [uma entrada]');
  assert.deepStrictEqual(entries[0],
    { type: 'command', command: 'node "' + HOOK + '" antigravity ' + event, timeout: 10 },
    'caso 2: entrada de ' + event + ' fora do formato do plano');
});
console.log('ok caso 2: ' + AG_KEY + ' com os 4 eventos, clawd identico');

// Caso 6 (primeira metade): backup datado, criado antes da escrita, com o
// conteudo original dos dois arquivos.
var qBackup = path.join(dir, 'settings.json.bak-' + DAY + '-pre-escritorio');
var aBackup = path.join(dir, 'hooks.json.bak-' + DAY + '-pre-escritorio');
assert.ok(fs.existsSync(qBackup), 'caso 6: sem backup do Qoder com o nome datado');
assert.ok(fs.existsSync(aBackup), 'caso 6: sem backup do Antigravity com o nome datado');
assert.strictEqual(fs.readFileSync(qBackup, 'utf8'), origQText, 'caso 6: backup do Qoder nao e o original');
assert.strictEqual(fs.readFileSync(aBackup, 'utf8'), origAText, 'caso 6: backup do Antigravity nao e o original');
assert.ok(r1.out.indexOf(qBackup) !== -1 && r1.out.indexOf(aBackup) !== -1,
  'caso 6: a saida nao imprime o caminho dos backups');
console.log('ok caso 6a: backups .bak-' + DAY + '-pre-escritorio com o conteudo de antes');

// --------------------------------------------------------- caso 3: idempotencia

var qInstalled = fs.readFileSync(qFile);
var aInstalled = fs.readFileSync(aFile);
var backupsBefore = backupNames(qFile).length + backupNames(aFile).length;
var r2 = run([]);
assert.strictEqual(r2.status, 0, 'segunda instalacao saiu com erro:\n' + r2.out);
assert.strictEqual(fs.readFileSync(qFile).toString('utf8'), qInstalled.toString('utf8'),
  'caso 3: a segunda rodada mexeu no arquivo do Qoder');
assert.strictEqual(fs.readFileSync(aFile).toString('utf8'), aInstalled.toString('utf8'),
  'caso 3: a segunda rodada mexeu no arquivo do Antigravity');
assert.strictEqual(countMatches(r2.out, 'nada a mudar'), 2,
  'caso 3: a saida nao diz "nada a mudar" para os dois arquivos:\n' + r2.out);
assert.strictEqual(backupNames(qFile).length + backupNames(aFile).length, backupsBefore,
  'caso 3: rodada sem mudanca criou backup');
console.log('ok caso 3: segunda rodada nao duplica nem reescreve nada');

// ------------------------------------------- caso 6 (segunda metade): nao sobrescrever

fs.writeFileSync(qBackup, 'SENTINELA: backup que ja existia');
writeOriginals();   // de volta ao pre-instalacao, para forcar uma escrita nova
var r3 = run([]);
assert.strictEqual(r3.status, 0, 'instalacao com backup existente falhou:\n' + r3.out);
assert.strictEqual(fs.readFileSync(qBackup, 'utf8'), 'SENTINELA: backup que ja existia',
  'caso 6b: sobrescreveu o backup existente');
var fresh = backupNames(qFile).filter(function (name) {
  return name !== path.basename(qBackup);
});
assert.strictEqual(fresh.length, 1, 'caso 6b: nao criou um backup alternativo, criou ' + fresh.length);
assert.strictEqual(fs.readFileSync(path.join(dir, fresh[0]), 'utf8'), origQText,
  'caso 6b: o backup alternativo nao guarda o conteudo de antes da escrita');
console.log('ok caso 6b: backup existente preservado, escrito em ' + fresh[0]);

// ------------------------------------------------------------- caso 4: --remove

var installedQText = fs.readFileSync(qFile, 'utf8');
var r4 = run(['--remove']);
assert.strictEqual(r4.status, 0, '--remove saiu com erro:\n' + r4.out);
assert.strictEqual(fs.readFileSync(qFile, 'utf8'), origQText,
  'caso 4: o Qoder nao voltou byte a byte ao estado de antes');
assert.strictEqual(fs.readFileSync(aFile, 'utf8'), origAText,
  'caso 4: o hooks.json nao voltou byte a byte ao estado de antes');
console.log('ok caso 4: --remove devolve os dois arquivos byte a byte');

// --remove duas vezes tambem nao inventa nada.
var r4b = run(['--remove']);
assert.strictEqual(r4b.status, 0, '--remove de novo saiu com erro:\n' + r4b.out);
assert.strictEqual(countMatches(r4b.out, 'nada a mudar'), 2, '--remove de novo reescreveu algo');
assert.strictEqual(fs.readFileSync(qFile, 'utf8'), origQText);
assert.strictEqual(fs.readFileSync(aFile, 'utf8'), origAText);
console.log('ok caso 4b: --remove repetido nao muda nada');

// ------------------------------------------------------- caso 5: JSON malformado

fs.writeFileSync(qFile, '{ isto nao e json');
var qBackupsBefore = backupNames(qFile).length;
var r5 = run([]);
assert.strictEqual(r5.status, 1, 'caso 5: JSON quebrado saiu com codigo ' + r5.status);
assert.strictEqual(fs.readFileSync(qFile, 'utf8'), '{ isto nao e json',
  'caso 5: o instalador escreveu num JSON quebrado');
assert.strictEqual(backupNames(qFile).length, qBackupsBefore,
  'caso 5: criou backup mesmo sem escrever');
assert.ok(r5.out.indexOf('nao e JSON valido') !== -1,
  'caso 5: a saida nao explica o motivo:\n' + r5.out);
// O outro arquivo, valido, continua sendo instalado no mesmo round.
var nowA2 = JSON.parse(fs.readFileSync(aFile, 'utf8'));
assert.ok(nowA2[AG_KEY], 'caso 5: o Antigravity nao foi instalado junto');
console.log('ok caso 5: JSON quebrado = nada escrito, com explicacao, e o outro arquivo segue');

// ------------------------------------------- caso 7 (rodada 1): recusa de formato

// Cada motivo de recusa: o arquivo e gravado num formato que o instalador nao
// reproduz byte a byte (ou com chave duplicada), e a rodada tem de NEGAR a
// escrita la — sem mudar um byte e sem criar backup daquele arquivo — enquanto
// o outro arquivo (sao) continua sendo processado no mesmo round.
var dupQText = origQText.replace('"hooks": {', '"hooks": "x",\n  "hooks": {');
var refusals = [
  ['4 espacos', JSON.stringify(origQ, null, 4), 'nao e canonico'],
  ['CRLF', origQText.replace(/\n/g, '\r\n'), 'nao e canonico'],
  ['BOM', '\uFEFF' + origQText, 'nao e canonico'],
  ['newline final', origQText + '\n', 'nao e canonico'],
  ['chave duplicada', dupQText, 'duplicada']
];
refusals.forEach(function (item) {
  var label = item[0], text = item[1], reason = item[2];
  fs.writeFileSync(qFile, text);
  var qBackups = backupNames(qFile).length;
  var aBackups = backupNames(aFile).length;
  var r7 = run([]);
  assert.strictEqual(r7.status, 1, 'caso 7 (' + label + '): formato recusado saiu com ' + r7.status + '\n' + r7.out);
  assert.strictEqual(fs.readFileSync(qFile, 'utf8'), text,
    'caso 7 (' + label + '): o instalador escreveu num formato recusado');
  assert.strictEqual(backupNames(qFile).length, qBackups,
    'caso 7 (' + label + '): criou backup mesmo sem escrever no arquivo');
  assert.strictEqual(backupNames(aFile).length, aBackups,
    'caso 7 (' + label + '): mexeu no outro arquivo por engano');
  assert.ok(r7.out.indexOf(reason) !== -1,
    'caso 7 (' + label + '): a saida nao explica "' + reason + '":\n' + r7.out);
});
// A recusa vale tambem para o --remove: tiraria os nossos hooks mas mudaria os
// bytes dos outros ao re-serializar — nega e nao cria backup.
fs.writeFileSync(qFile, JSON.stringify(nowQ, null, 4));
var r7b = run(['--remove']);
assert.strictEqual(r7b.status, 1, 'caso 7b: --remove aceitou formato nao canonico');
assert.strictEqual(fs.readFileSync(qFile, 'utf8'), JSON.stringify(nowQ, null, 4),
  'caso 7b: --remove escreveu num formato recusado');
assert.ok(r7b.out.indexOf('nao e canonico') !== -1, 'caso 7b: sem explicacao:\n' + r7b.out);
console.log('ok caso 7: formato estranho/chave duplicada = recusado (install e remove), sem backup, sem bytes');

// --------------------------------------------- caso 8 (rodada 1): remove por entrada

// Entrada nossa ANINHADA no mesmo objeto da entrada do Clawd + um "Stop": [] que
// ja existia + dois eventos que a instalacao vai ter de criar (traco).
var qFile3 = path.join(dir, 'settings-shared.json');
var clawdEntry = {
  name: 'clawd', type: 'command',
  command: 'node "C:/Program Files/Clawd on Desk/qoder-hook.js" "SessionStart"'
};
var QODER_NAME_MARKER = 'escritorio';
function ourQoderEntry(event) {
  return { name: QODER_NAME_MARKER, type: 'command', command: 'node "' + HOOK + '" qoder ' + event };
}
var sharedOrig = {
  enabledPlugins: origQ.enabledPlugins,
  hooks: {
    SessionStart: [{ matcher: '*', hooks: [clawdEntry, ourQoderEntry('SessionStart')] }],
    Stop: [],
    PostToolUse: [clawdQoderObject('PostToolUse')]
  }
};
var sharedOrigText = JSON.stringify(sharedOrig, null, 2);
fs.writeFileSync(qFile3, sharedOrigText);

var r8 = run([], qFile3, aFile);
assert.strictEqual(r8.status, 0, 'caso 8: instalacao no arquivo aninhado falhou:\n' + r8.out);
var sharedNow = JSON.parse(fs.readFileSync(qFile3, 'utf8'));
var sharedObj = sharedNow.hooks.SessionStart[0];
assert.strictEqual(sharedNow.hooks.SessionStart.length, 1,
  'caso 8: a instalacao empurrou um objeto novo em vez de deixar a entrada aninhada');
assert.strictEqual(JSON.stringify(sharedObj.hooks[0]), JSON.stringify(clawdEntry),
  'caso 8: a instalacao mexeu na entrada clawd aninhada');
assert.strictEqual(JSON.stringify(sharedObj.hooks[1]), JSON.stringify(ourQoderEntry('SessionStart')),
  'caso 8: a entrada aninhada nao ficou no formato do plano');
assert.ok(fs.existsSync(qFile3 + '.escritorio-created'),
  'caso 8: nenhum traco de criacao (.escritorio-created) foi gravado');
var trace8 = JSON.parse(fs.readFileSync(qFile3 + '.escritorio-created', 'utf8'));
assert.strictEqual(trace8.hooksRoot, false, 'caso 8: traco disse que a raiz "hooks" foi criada');
assert.deepStrictEqual(trace8.events, QODER_EVENTS.filter(function (ev) {
  return sharedOrig.hooks[ev] === undefined;
}), 'caso 8: traco nao lista exatamente os eventos que faltavam');

var r8b = run(['--remove'], qFile3, aFile);
assert.strictEqual(r8b.status, 0, 'caso 8: --remove no arquivo aninhado falhou:\n' + r8b.out);
// O clawd aninhado sobrevive byte a byte e o "Stop": [] pre-existente continua la.
// O estado esperado de volta = original SEM a nossa entrada aninhada (o remove
// apaga toda entrada 'escritorio', inclusive essa, mas so ela).
var expectedAfter = JSON.parse(sharedOrigText);
expectedAfter.hooks.SessionStart[0].hooks.pop();
var sharedAfter = JSON.parse(fs.readFileSync(qFile3, 'utf8'));
assert.ok(Array.isArray(sharedAfter.hooks.Stop) && sharedAfter.hooks.Stop.length === 0,
  'caso 8: o --remove apagou a chave "Stop" (o array vazio pre-existente nao voltou)');
assert.strictEqual(JSON.stringify(sharedAfter.hooks.SessionStart[0].hooks[0]),
  JSON.stringify(clawdEntry), 'caso 8: o --remove destruiu a entrada clawd aninhada');
assert.strictEqual(fs.readFileSync(qFile3, 'utf8'), JSON.stringify(expectedAfter, null, 2),
  'caso 8: o arquivo aninhado nao voltou ao esperado (so a nossa entrada deve sumir)');
assert.ok(!fs.existsSync(qFile3 + '.escritorio-created'),
  'caso 8: o traco de criacao sobrou depois de um --remove que escreveu');
console.log('ok caso 8: remove por entrada — clawd aninhado intacto, "Stop": [] pre-existente ficou, eventos nossos sairam');

// Caso 8b: sem a chave "hooks" nenhuma — a instalacao cria tudo, o traco registra,
// e o --remove devolve byte a byte (sem deixar um "hooks": {} sobrando).
var qFile4 = path.join(dir, 'settings-noroot.json');
var noRootText = JSON.stringify({ enabledPlugins: origQ.enabledPlugins }, null, 2);
fs.writeFileSync(qFile4, noRootText);
assert.strictEqual(run([], qFile4, aFile).status, 0, 'caso 8b: install sem "hooks" falhou');
assert.ok(JSON.parse(fs.readFileSync(qFile4 + '.escritorio-created', 'utf8')).hooksRoot === true,
  'caso 8b: o traco nao marcou a raiz "hooks" como criada');
var r8c = run(['--remove'], qFile4, aFile);
assert.strictEqual(r8c.status, 0, 'caso 8b: --remove sem "hooks" falhou:\n' + r8c.out);
assert.strictEqual(fs.readFileSync(qFile4, 'utf8'), noRootText,
  'caso 8b: sobrou "hooks": {} (ou outra sobra) depois do --remove');
console.log('ok caso 8b: raiz "hooks" criada volta a sair pelo traco (sem sobra)');

// ------------------------------------------- caso 9 (rodada 1): avisos e guardas

// Script do hook faltando: a instalacao recusa ANTES de escrever qualquer coisa.
writeOriginals();
var missingHook = path.join(dir, 'hook-que-nao-existe.js');
var qBefore9 = fs.readFileSync(qFile, 'utf8');
var aBefore9 = fs.readFileSync(aFile, 'utf8');
var r9 = run(['--hook-script=' + missingHook]);
assert.strictEqual(r9.status, 2, 'caso 9: script faltando saiu com ' + r9.status + '\n' + r9.out);
assert.ok(r9.out.indexOf('nao existe') !== -1 &&
  r9.out.indexOf('hook-que-nao-existe.js') !== -1,
  'caso 9: a saida nao aponta o script faltando:\n' + r9.out);
assert.strictEqual(fs.readFileSync(qFile, 'utf8'), qBefore9, 'caso 9: escreveu mesmo sem script');
assert.strictEqual(fs.readFileSync(aFile, 'utf8'), aBefore9, 'caso 9: escreveu no Antigravity sem script');
// --remove continua funcionando sem o script (tirar entradas nao precisa dele).
var r9r = run(['--remove', '--hook-script=' + missingHook]);
assert.strictEqual(r9r.status, 0, 'caso 9: --remove com script faltando falhou:\n' + r9r.out);

// Resumo da instalacao: heranca de ambiente (ESCRITORIO_PORT) e porta 3000.
writeOriginals();
var r9b = run([]);
assert.strictEqual(r9b.status, 0, 'caso 9: reinstalacao de prova falhou:\n' + r9b.out);
assert.ok(r9b.out.indexOf('ESCRITORIO_PORT') !== -1,
  'caso 9: o resumo nao avisa do ESCRITORIO_PORT herdado:\n' + r9b.out);
assert.ok(r9b.out.indexOf('porta 3000') !== -1, 'caso 9: o resumo nao fala da porta 3000');
// O --remove nao polui a saida com aviso de instalacao.
var r9c = run(['--remove']);
assert.ok(r9c.out.indexOf('ESCRITORIO_PORT') === -1, 'caso 9: o --remove deu aviso de porta');
run([]);   // de volta ao instalado, como o resto do arquivo assume

// Backup de um settings.json com "apiKey" avisa que a copia tambem e credencial.
var qFile5 = path.join(dir, 'settings-apikey.json');
fs.writeFileSync(qFile5, JSON.stringify({ apiKey: 'SECRETA', hooks: {} }, null, 2));
var r9d = run([], qFile5, aFile);
assert.ok(r9d.out.indexOf('"apiKey"') !== -1, 'caso 9: nenhum aviso de apiKey no backup:\n' + r9d.out);
console.log('ok caso 9: recusa sem script, aviso ESCRITORIO_PORT/porta 3000, aviso de apiKey no backup');

// ------------------------------------------------ caso 10: Claude Code (--claude)

var CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest', 'SessionEnd'];
var cFile = path.join(dir, 'claude-settings.json');
var origClaude = {
  permissions: { allow: ['Read'] },
  hooks: {
    PreToolUse: [{
      matcher: 'Bash',
      hooks: [{ type: 'command', command: 'echo user-hook' }]
    }]
  }
};
var origClaudeText = JSON.stringify(origClaude, null, 2);
fs.writeFileSync(cFile, origClaudeText);

// Instalacao dos 9 eventos sem propriedade "name", preservando hook do usuario.
var rc1 = run([], qFile, aFile, cFile);
assert.strictEqual(rc1.status, 0, 'caso 10a: install claude falhou:\n' + rc1.out);
var nowC = JSON.parse(fs.readFileSync(cFile, 'utf8'));
assert.deepStrictEqual(nowC.permissions, origClaude.permissions, 'caso 10a: mexeu fora de hooks');
CLAUDE_EVENTS.forEach(function (event) {
  var list = nowC.hooks[event];
  assert.ok(Array.isArray(list), 'caso 10a: evento ' + event + ' faltando');
  var ours = list[list.length - 1];
  assert.strictEqual(ours.matcher, '', 'caso 10a: matcher do Claude deve ser ""');
  assert.ok(Array.isArray(ours.hooks) && ours.hooks.length === 1, 'caso 10a: hooks deve ter 1 item');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(ours.hooks[0], 'name'), false,
    'caso 10a: entrada do Claude nao pode ter propriedade "name"');
  assert.deepStrictEqual(ours.hooks[0],
    { type: 'command', command: 'node "' + HOOK + '" claude ' + event },
    'caso 10a: entrada de ' + event + ' fora do formato');
});
assert.strictEqual(JSON.stringify(nowC.hooks.PreToolUse[0]),
  JSON.stringify(origClaude.hooks.PreToolUse[0]),
  'caso 10a: hook pre-existente do usuario foi alterado');

// Idempotencia.
var cInstalledText = fs.readFileSync(cFile, 'utf8');
var rc2 = run([], qFile, aFile, cFile);
assert.strictEqual(rc2.status, 0, 'caso 10b: segunda rodada falhou:\n' + rc2.out);
assert.strictEqual(fs.readFileSync(cFile, 'utf8'), cInstalledText,
  'caso 10b: segunda rodada duplicou ou reescreveu claude-settings.json');

// --remove devolve byte a byte.
var rc3 = run(['--remove'], qFile, aFile, cFile);
assert.strictEqual(rc3.status, 0, 'caso 10c: --remove falhou:\n' + rc3.out);
assert.strictEqual(fs.readFileSync(cFile, 'utf8'), origClaudeText,
  'caso 10c: --remove nao devolveu claude-settings.json byte a byte');

// JSON malformado / nao canonico recusado sem escrever nem criar backup.
var cMalformed = '{ invalido';
fs.writeFileSync(cFile, cMalformed);
var cBackupsBefore = backupNames(cFile).length;
var rc4 = run([], qFile, aFile, cFile);
assert.strictEqual(rc4.status, 1, 'caso 10d: JSON malformado deveria retornar 1');
assert.strictEqual(fs.readFileSync(cFile, 'utf8'), cMalformed,
  'caso 10d: escreveu em JSON malformado');
assert.strictEqual(backupNames(cFile).length, cBackupsBefore,
  'caso 10d: criou backup para JSON malformado');

var cNonCanon = JSON.stringify(origClaude, null, 4);
fs.writeFileSync(cFile, cNonCanon);
var rc5 = run([], qFile, aFile, cFile);
assert.strictEqual(rc5.status, 1, 'caso 10e: JSON nao canonico deveria retornar 1');
assert.strictEqual(fs.readFileSync(cFile, 'utf8'), cNonCanon,
  'caso 10e: escreveu em JSON nao canonico');
assert.strictEqual(backupNames(cFile).length, cBackupsBefore,
  'caso 10e: criou backup para JSON nao canonico');

// Sem --claude e sem .claude/settings.json no HOME temporario: ignora e sai 0.
var rc6 = run([], qFile, aFile);
assert.strictEqual(rc6.status, 0, 'caso 10f: sem ~/.claude/settings.json nao deve quebrar:\n' + rc6.out);
assert.ok(rc6.out.indexOf('ignorado: o arquivo nao existe') !== -1,
  'caso 10f: esperado aviso de ignorado:\n' + rc6.out);
console.log('ok caso 10: Claude Code (install, sem name, idempotencia, --remove byte a byte, recusa, opcional)');

// ---------------------------------------------------------------------------- fim

// O par instalar+remover so devolve byte a byte porque o formato canônico e o
// mesmo dos arquivos reais; conferir aqui, senao o teste da maquina real mente.
assert.strictEqual(JSON.stringify(origQ, null, 2), origQText);
assert.strictEqual(JSON.stringify(origA, null, 2), origAText);

fs.rmSync(dir, { recursive: true, force: true });
console.log('\nok: tools/check-install.js passou os 6 casos do plano + os casos 7-9 da rodada 1,');
console.log('tudo em ' + os.tmpdir() + ' (nenhum arquivo real foi tocado).');
