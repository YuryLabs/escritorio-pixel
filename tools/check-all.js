'use strict';

// Roda as onze suites de verificacao em sequencia e sai com codigo nao-zero na
// primeira falha. Nao depende de npm, de shell nem de rede: so spawn nativo.

var spawnSync = require('child_process').spawnSync;
var path = require('path');

var CHECKS = ['es5', 'config', 'scene', 'sessions', 'room', 'hook',
  'antigravity', 'qoder', 'bionic', 'server', 'live', 'install'];

var only = process.argv.slice(2);
var lista = only.length ? CHECKS.filter(function (c) { return only.indexOf(c) >= 0; }) : CHECKS;
if (!lista.length) {
  console.error('suites conhecidas: ' + CHECKS.join(' '));
  process.exit(2);
}

var falhas = [];
for (var i = 0; i < lista.length; i++) {
  var nome = lista[i];
  var r = spawnSync(process.execPath, [path.join(__dirname, 'check-' + nome + '.js')],
    { stdio: 'inherit' });
  if (r.status !== 0) falhas.push(nome + ' (codigo ' + r.status + ')');
  console.log('--- ' + nome + ': ' + (r.status === 0 ? 'ok' : 'FALHOU'));
}

if (falhas.length) {
  console.error('\ncheck-all: ' + falhas.length + ' de ' + lista.length +
    ' suites falharam: ' + falhas.join(', '));
  process.exit(1);
}
console.log('\ncheck-all: ' + lista.length + ' suites ok.');
