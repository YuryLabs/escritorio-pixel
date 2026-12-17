'use strict';

// O iPad 2 (Safari 9) so entende JavaScript antigo (ES5). Esta ferramenta
// procura nos scripts da pagina o que ele nao entende, antes de a pagina
// chegar la. Uso: node tools/check-es5.js

var fs = require('fs');
var path = require('path');

var DIR = path.join(__dirname, '..', 'public', 'js');

var RULES = [
  { name: 'let/const', re: /\b(let|const)\s/ },
  { name: 'arrow function', re: /=>/ },
  { name: 'class', re: /\bclass\s/ },
  { name: 'async/await', re: /\b(async|await)\s/ },
  { name: 'modulo ES (import/export)', re: /(^|[;{])\s*(import|export)\s/m },
  { name: 'template literal', re: /`/ },
  { name: 'spread/rest', re: /\.\.\./ },
  { name: 'for...of', re: /\bfor\s*\([^)]*\sof\s/ },
  { name: 'parametro com valor padrao', re: /\bfunction\s*\w*\s*\([^)]*=[^)]*\)/ },
  { name: 'potencia (**)', re: /\*\*/ },
  { name: 'desestruturacao', re: /\b(var|let|const)\s*[\[{]/ },
  { name: 'fetch', re: /\bfetch\s*\(/ },
  { name: 'atalho de metodo em objeto', re: /[{,]\s*(?!function\b)\w+\s*\([^)]*\)\s*\{/ }
];

var problems = 0;

fs.readdirSync(DIR).filter(function (name) {
  return /\.js$/.test(name);
}).forEach(function (name) {
  var file = path.join(DIR, name);
  var lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach(function (line, index) {
    var code = line.replace(/'[^']*'|"[^"]*"/g, '""').replace(/\/\/.*$/, '');
    RULES.forEach(function (rule) {
      if (rule.re.test(code)) {
        problems++;
        console.log(name + ':' + (index + 1) + '  ' + rule.name + '  ->  ' + line.trim());
      }
    });
  });
});

if (problems) {
  console.log('\n' + problems + ' problema(s): o iPad 2 nao entende isso.');
  process.exit(1);
}
console.log('ok: os scripts da pagina estao em ES5.');
