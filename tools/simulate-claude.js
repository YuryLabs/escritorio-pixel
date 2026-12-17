#!/usr/bin/env node
'use strict';

// Simulador gratuito de eventos do Claude Code via hook real.
//
//   node tools/simulate-claude.js         # ~2500 ms entre passos (para assistir no iPad 2)
//   node tools/simulate-claude.js --fast  # ~50 ms entre passos (para testes)

var cp = require('child_process');
var path = require('path');

var ROOT = path.join(__dirname, '..');
var HOOK = path.join(ROOT, 'hooks', 'escritorio-hook.js');
var FAST = process.argv.indexOf('--fast') !== -1;
var DELAY_MS = FAST ? 50 : 2500;

var SESSION_ID = 'demo-claude-1';
var CWD = 'C:\\projetos\\projeto-claude';

var STEPS = [
  { event: 'SessionStart', desc: 'mesa nasce parada', payload: { session_id: SESSION_ID, cwd: CWD } },
  { event: 'UserPromptSubmit', desc: 'thinking ("pensando")', payload: { session_id: SESSION_ID, cwd: CWD } },
  { event: 'PreToolUse', desc: 'working (Read)', payload: { session_id: SESSION_ID, cwd: CWD, tool_name: 'Read', tool_use_id: 't1' } },
  { event: 'PreToolUse', desc: 'entra o sub pela porta (Agent)', payload: { session_id: SESSION_ID, cwd: CWD, tool_name: 'Agent', tool_use_id: 'sub1', tool_input: { subagent_type: 'Explore' } } },
  { event: 'PostToolUse', desc: 'sub vai embora', payload: { session_id: SESSION_ID, cwd: CWD, tool_name: 'Agent', tool_use_id: 'sub1' } },
  { event: 'PreToolUse', desc: 'entra o sup (EnterPlanMode)', payload: { session_id: SESSION_ID, cwd: CWD, tool_name: 'EnterPlanMode', tool_use_id: 'sup1' } },
  { event: 'PostToolUse', desc: 'sup sai', payload: { session_id: SESSION_ID, cwd: CWD, tool_name: 'EnterPlanMode', tool_use_id: 'sup1' } },
  { event: 'Notification', desc: 'balao ambar "esperando voce"', payload: { session_id: SESSION_ID, cwd: CWD, message: 'Aguardando aprovacao' } },
  { event: 'Stop', desc: 'balao azul "respondeu"', payload: { session_id: SESSION_ID, cwd: CWD } },
  { event: 'SessionEnd', desc: 'sleeping ("zzz")', payload: { session_id: SESSION_ID, cwd: CWD } }
];

function runStep(step) {
  return new Promise(function (resolve) {
    var child = cp.spawn(process.execPath, [HOOK, 'claude', step.event], {
      cwd: ROOT,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    var stdout = '';
    var stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', function (chunk) { stdout += chunk; });
    child.stderr.on('data', function (chunk) { stderr += chunk; });
    child.on('error', function (err) {
      resolve({ ok: false, code: -1, stdout: stdout, stderr: err.message });
    });
    child.on('close', function (code) {
      var trimmed = stdout.trim();
      resolve({
        ok: code === 0 && trimmed === '{}',
        code: code,
        stdout: trimmed,
        stderr: stderr.trim()
      });
    });
    child.stdin.end(JSON.stringify(step.payload));
  });
}

function wait(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

(async function main() {
  var failed = 0;
  console.log('Simulando Claude Code (' + (FAST ? 'modo --fast' : 'modo ao vivo') + ', ' +
    STEPS.length + ' passos)...');
  for (var i = 0; i < STEPS.length; i++) {
    var step = STEPS[i];
    var res = await runStep(step);
    var status = res.ok ? 'OK' : 'FALHOU (code=' + res.code + ', stdout=' + JSON.stringify(res.stdout) + ')';
    console.log('[' + (i + 1) + '/' + STEPS.length + '] ' + step.event + ' -> ' + step.desc + ' | ' + status);
    if (!res.ok) {
      if (res.stderr) console.error('  stderr: ' + res.stderr);
      failed++;
    }
    if (i < STEPS.length - 1) await wait(DELAY_MS);
  }
  if (failed > 0) {
    console.error('Simulacao terminou com ' + failed + ' falha(s).');
    process.exit(1);
  }
  console.log('Simulacao concluida com sucesso (' + STEPS.length + '/' + STEPS.length + ').');
  process.exit(0);
})();
