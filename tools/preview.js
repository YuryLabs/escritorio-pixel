'use strict';

// Render de teste: desenha a sala inteira (a mesma cena que roda no iPad) num
// PNG, para conferir a composicao sem depender do iPad.
// Uso: node tools/preview.js [saida.png] [escala] [passo] [segundos] [hora] [vista] [idioma] [--clean]

var fs = require('fs');
var path = require('path');
var zlib = require('zlib');
var scene = require('../public/js/scene');
var demo = require('../lib/demo');

var ROOT = path.join(__dirname, '..');
var art = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'office-art.json'), 'utf8'));
var rawArgs = process.argv.slice(2);
var clean = rawArgs.indexOf('--clean') !== -1;
var posArgs = rawArgs.filter(function (a) { return a !== '--clean'; });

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

function rgbOf(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

// O "alvo" do Node: as mesmas chamadas que a pagina faz no canvas.
function Target(w, h, scale) {
  this.scale = scale;
  this.w = w * scale;
  this.h = h * scale;
  this.data = new Uint8Array(this.w * this.h * 4);
}

Target.prototype.rect = function (x, y, w, h, color, alpha) {
  var c = rgbOf(color);
  var a = alpha === undefined ? 1 : alpha;
  var x0 = Math.max(0, Math.round(x * this.scale));
  var y0 = Math.max(0, Math.round(y * this.scale));
  var x1 = Math.min(this.w, Math.round((x + w) * this.scale));
  var y1 = Math.min(this.h, Math.round((y + h) * this.scale));
  for (var py = y0; py < y1; py++) {
    for (var px = x0; px < x1; px++) {
      var o = (py * this.w + px) * 4;
      for (var k = 0; k < 3; k++) this.data[o + k] = Math.round(this.data[o + k] * (1 - a) + c[k] * a);
      this.data[o + 3] = 255;
    }
  }
};

Target.prototype.grid = function (grid, x, y, palette) {
  for (var gy = 0; gy < grid.h; gy++) {
    for (var gx = 0; gx < grid.w; gx++) {
      var index = grid.cells[gy * grid.w + gx];
      if (index < 0) continue;
      var color = palette[index];
      if (color) this.rect(x + gx, y + gy, 1, 1, color);
    }
  }
};

Target.prototype.layer = function (key, w, h, draw) {
  draw(this);
};

// Mini fonte pixelada 3x5 para renderizar labels, plaquinhas e baloes no Node.
var FONT_3X5 = {
  ' ': ['...', '...', '...', '...', '...'],
  '-': ['...', '...', '###', '...', '...'],
  '.': ['...', '...', '...', '...', '.#.'],
  '!': ['.#.', '.#.', '.#.', '...', '.#.'],
  '\u2026': ['...', '...', '...', '...', '#.#'],
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#.#', '###', '###', '#.#', '#.#'],
  N: ['#.#', '###', '###', '###', '#.#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  P: ['##.', '#.#', '##.', '#..', '#..'],
  Q: ['.#.', '#.#', '#.#', '###', '..#'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.##', '#..', '.#.', '..#', '##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#.#', '#.#', '###', '###', '#.#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  Z: ['###', '..#', '.#.', '#..', '###']
};

function normText(str) {
  return String(str || '').toUpperCase()
    .replace(/[ÁÀÂÃ]/g, 'A').replace(/[ÉÊ]/g, 'E').replace(/[Í]/g, 'I')
    .replace(/[ÓÔÕ]/g, 'O').replace(/[Ú]/g, 'U').replace(/Ç/g, 'C');
}

Target.prototype.measure = function (str, sizeCells) {
  var text = String(str || '');
  if (!text.length) return 0;
  var px = (sizeCells || 6.5) / 5;
  return (text.length * 4 - 1) * px;
};

Target.prototype.text = function (centerX, y, str, color, maxCells, sizeCells, minSizeCells, lineCells) {
  var out = normText(str);
  if (!out) return;
  var size = sizeCells || 6.5;
  var limit = maxCells || 9999;
  while (minSizeCells && size > minSizeCells && this.measure(out, size) > limit) {
    size -= 0.5;
  }
  while (out.length > 1 && this.measure(out, size) > limit) {
    out = out.slice(0, -2) + '\u2026';
  }
  var px = size / 5;
  var w = this.measure(out, size);
  var startX = centerX - w / 2;
  var top = lineCells ? y + (lineCells - size) / 2 : y;
  var dot = Math.max(0.6, px);
  for (var i = 0; i < out.length; i++) {
    var glyph = FONT_3X5[out.charAt(i)] || FONT_3X5[' '];
    var gx0 = startX + i * 4 * px;
    for (var gy = 0; gy < 5; gy++) {
      var row = glyph[gy];
      for (var gx = 0; gx < 3; gx++) {
        if (row.charAt(gx) === '#') {
          this.rect(gx0 + gx * px, top + gy * px, dot, dot, color);
        }
      }
    }
  }
};

function crc32(buf) {
  var crc = 0xffffffff;
  for (var i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (var b = 0; b < 8; b++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  var head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  var tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), body])));
  return Buffer.concat([head, Buffer.from(type, 'ascii'), body, tail]);
}

function writePng(file, target) {
  var w = target.w, h = target.h;
  var pixels = Buffer.from(target.data.buffer, target.data.byteOffset, target.data.length);
  var raw = Buffer.alloc((w * 4 + 1) * h);
  for (var y = 0; y < h; y++) {
    var row = y * (w * 4 + 1);
    raw[row] = 0;
    pixels.copy(raw, row + 1, y * w * 4, (y + 1) * w * 4);
  }
  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]));
}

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
for (var t = 0; t < SIM_MS; t += FRAME_MS) office.draw(blank, demo.list(art, NOW + t, STEP), NOW + t);
office.draw(target, demo.list(art, NOW + SIM_MS, STEP), NOW + SIM_MS);
writePng(OUT, target);
console.log('PNG: ' + OUT + ' (' + target.w + 'x' + target.h + ')');
