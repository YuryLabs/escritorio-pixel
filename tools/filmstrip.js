'use strict';

// Regua de animacao: desenha uma sequencia de quadros lado a lado (folha de
// contato) e, com --loop, vira a mesma sequencia em GIF. Serve para julgar o
// MOVIMENTO de um pose antes de qualquer mudanca na cena: em vez de um PNG
// estatico, ele ve a alternancia.
//
// Uso: node tools/filmstrip.js <saida.png> <sprite[:frame]> ... [opcoes]
//   --style crop      cabelo do boneco (default: crop)
//   --agent sub       paleta: 'sub' sorteia como os subagentes, 'sup' o terno
//   --flip            espelha na horizontal (a pack so desenha o perfil para leste)
//   --scale N         zoom em pixels por celula (default 8)
//   --bg COR          fundo do quadro (default #14151e)
//   --loop ARQ.gif    tambem grava a sequencia em loop
//   --fps N           quadros por segundo do loop (default 6)
//
// Exemplo (o sub sentado, os dois quadros do toque na tecla):
//   node tools/filmstrip.js toque.png sub_desk:0 sub_desk:1 --loop toque.gif

var fs = require('fs');
var os = require('os');
var path = require('path');
var spawn = require('child_process').spawnSync;
var board = require('./lib/board');
var scene = require('../public/js/scene');

var ROOT = path.join(__dirname, '..');
var art = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'office-art.json'), 'utf8'));

var argv = process.argv.slice(2);
var out = path.resolve(ROOT, argv.shift() || 'filmstrip.png');
var opts = { style: 'crop', agent: 'sub', flip: false, scale: 8, bg: '#14151e', loop: '', fps: 6 };
var poses = [];
while (argv.length) {
  var a = argv.shift();
  if (a === '--style') opts.style = argv.shift();
  else if (a === '--agent') opts.agent = argv.shift();
  else if (a === '--flip') opts.flip = true;
  else if (a === '--scale') opts.scale = parseInt(argv.shift(), 10);
  else if (a === '--bg') opts.bg = argv.shift();
  else if (a === '--loop') opts.loop = path.resolve(ROOT, argv.shift());
  else if (a === '--fps') opts.fps = parseInt(argv.shift(), 10);
  else if (a.charAt(0) !== '-') poses.push(a);
}
if (!poses.length) {
  console.error('faltam os quadros. Exemplo: node tools/filmstrip.js s.png sub_desk:0 sub_desk:1');
  process.exit(2);
}
poses.forEach(function (p) {
  var name = p.split(':')[0];
  if (!art.sprites[name]) {
    console.error('sprite fora do bundle: ' + name + ' (rode node tools/build-art.js?)');
    process.exit(2);
  }
});

var office = new scene.Scene(art);
var palette = opts.agent === 'sup' ? office.supPalette() : office.subPalette({ id: 'strip', seed: 7 });

// A pack desenha o perfil olhando para leste. Espelhar o quadro ja vestido (depois
// do cabelo e do contorno) e o que a cena vai precisar fazer, entao ja se testa aqui.
function mirror(grid) {
  var cells = [];
  for (var y = 0; y < grid.h; y++) {
    for (var x = grid.w - 1; x >= 0; x--) cells.push(grid.cells[y * grid.w + x]);
  }
  var marks = {};
  var src = grid.marks || {};
  Object.keys(src).forEach(function (k) { marks[k] = [grid.w - 1 - src[k][0], src[k][1]]; });
  return { w: grid.w, h: grid.h, cells: cells, marks: marks, rise: grid.rise };
}

var grids = poses.map(function (spec) {
  var parts = spec.split(':');
  var grid = office.dressed(parts[0], parseInt(parts[1] || '0', 10), opts.style);
  return { name: spec, grid: opts.flip ? mirror(grid) : grid };
});

var PAD = 2;
var LABEL = 8;
var cw = 0;
var ch = 0;
grids.forEach(function (g) {
  if (g.grid.w > cw) cw = g.grid.w;
  if (g.grid.h > ch) ch = g.grid.h;
});
// Celula larga o suficiente para o nome inteiro do quadro caber embaixo sem
// truncar: cada letra ocupa 4 celulas na fonte 3x5.
var nameCells = poses.reduce(function (m, p) { return Math.max(m, p.length * 4 + 4); }, 0);
var cellW = Math.max(cw + PAD * 2, nameCells);
var cellH = ch + PAD * 2 + LABEL;
var target = new board.Target(cellW * grids.length, cellH, opts.scale);
target.rect(0, 0, cellW * grids.length, cellH, opts.bg);

grids.forEach(function (g, i) {
  var x = i * cellW + Math.round((cellW - g.grid.w) / 2);
  var y = PAD + (ch - g.grid.h);
  target.grid(g.grid, x, y, palette);
  target.text(i * cellW + cellW / 2, ch + PAD + 1, g.name.replace(/_/g, '-'), '#a9b1d6', cellW - 2, 5, 2.5);
});

board.writePng(out, target);
console.log('folha: ' + out + ' (' + target.w + 'x' + target.h + ', ' + grids.length + ' quadros)');

if (opts.loop) {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filmstrip-'));
  grids.forEach(function (g, i) {
    var one = new board.Target(cellW, ch + PAD, opts.scale);
    one.rect(0, 0, cellW, ch + PAD, opts.bg);
    one.grid(g.grid, Math.round((cellW - g.grid.w) / 2), PAD + (ch - g.grid.h), palette);
    board.writePng(path.join(dir, 'f' + String(1000 + i).slice(1) + '.png'), one);
  });
  var seq = path.join(dir, 'f%03d.png');
  var r = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(opts.fps), '-i', seq,
    '-filter_complex', 'split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', opts.loop],
    { encoding: 'utf8' });
  fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
  fs.rmdirSync(dir);
  if (r.status !== 0) {
    console.error('ffmpeg falhou: ' + (r.stderr || r.error || '').toString().trim());
    process.exit(1);
  }
  console.log('loop: ' + opts.loop + ' (' + grids.length + ' quadros a ' + opts.fps + ' fps)');
}
