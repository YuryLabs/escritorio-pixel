'use strict';

// Render de teste: desenha a sala inteira (a mesma cena que roda no iPad) num
// PNG, para conferir a composicao sem depender do iPad.
// Uso: node tools/preview.js [saida.png] [escala] [passo] [segundos] [hora] [vista] [idioma] [--clean] [--idle]
//
// --idle congela as sessoes: sem aviso novo na mesa, o passeio ocioso (cafe,
// sofa, janela) comeca depois de `wanderSec` e e isso que se quer ver no render.

var fs = require('fs');
var path = require('path');
var board = require('./lib/board');
var scene = require('../public/js/scene');
var demo = require('../lib/demo');

var Target = board.Target;
var writePng = board.writePng;

var ROOT = path.join(__dirname, '..');
var art = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'office-art.json'), 'utf8'));
var rawArgs = process.argv.slice(2);
var clean = rawArgs.indexOf('--clean') !== -1;
var idle = rawArgs.indexOf('--idle') !== -1;
var posArgs = rawArgs.filter(function (a) { return a !== '--clean' && a !== '--idle'; });

var OUT = path.resolve(ROOT, posArgs[0] || 'preview.png');
var SCALE = parseInt(posArgs[1] || '2', 10);
var STEP = parseInt(posArgs[2] || '0', 10);
var SIM_SEC = posArgs[3] || '330';
var HOUR = posArgs[4] !== undefined ? parseFloat(posArgs[4]) : NaN;
var WINDOW_VIEW = posArgs[5] || '';
var LANG = posArgs[6] || '';
var NOW = !isNaN(HOUR)
  ? new Date(2026, 11, 15, Math.floor(HOUR), Math.round((HOUR % 1) * 60)).getTime()
  : 1000000;

var target = new Target(scene.ROOM_W, scene.ROOM_H, SCALE);
var office = new scene.Scene(art);
if (WINDOW_VIEW || LANG) {
  var cfg = {};
  if (WINDOW_VIEW) cfg.windowView = WINDOW_VIEW;
  if (LANG) cfg.lang = LANG;
  office.setConfig(cfg);
}
office.notice = clean ? '' : 'fonte de teste';
var SIM_MS = parseInt(SIM_SEC, 10) * 1000;
var FRAME_MS = 125;

// Avanca juntos o relogio da fonte de teste e o da cena, com um alvo vazio
// (que nao desenha nada), e so pinta o ultimo quadro.
var blank = {
  rect: function () {},
  grid: function () {},
  layer: function () {},
  text: function () {},
  measure: function () { return 0; }
};
// Com --idle a mesma lista (mesma referencia) volta todo quadro: a cena so
// reatribui as mesas quando a referencia muda, entao nenhuma mesa "ve" aviso
// novo e o passeio ocioso acontece como na sala real de um chat parado. O
// relogio da fonte de teste comeca no primeiro call, entao ela e aquecida antes
// do retrato — senao a sala vem vazia.
var frozen = null;
if (idle) {
  demo.list(art, NOW + 20000, STEP);
  frozen = demo.list(art, NOW + 160000, STEP);
}
function frameList(t) {
  return frozen || demo.list(art, NOW + t, STEP);
}

for (var t = 0; t < SIM_MS; t += FRAME_MS) office.draw(blank, frameList(t), NOW + t);
office.draw(target, frameList(SIM_MS), NOW + SIM_MS);
writePng(OUT, target);
console.log('PNG: ' + OUT + ' (' + target.w + 'x' + target.h + ')');
