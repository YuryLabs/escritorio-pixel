#!/usr/bin/env node
'use strict';

// Gerador deterministico dos icones em pixel art (zero dependencias externas).
// Gera: public/favicon.svg, public/favicon.ico, public/apple-touch-icon.png e os
// dois apple-touch-startup-image (o fundo do arranque em tela cheia).

var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var PUBLIC = path.join(__dirname, '..', 'public');

var PALETTE = {
  '.': null,
  B: '#1a1b26',
  O: '#414868',
  F: '#2f354d',
  S: '#565f89',
  L: '#7aa2f7',
  C: '#7dcfff',
  W: '#c0caf5',
  A: '#e0af68',
  D: '#8a5a36',
  E: '#5c3b24'
};

// Grade 16x16: monitor aceso + alerta ambar + tampo de mesa, cantos externos transparentes.
var GRID = [
  '.OOOOOOOOOOOOOO.',
  'OBBBBBBBBBBBBBBO',
  'OBFFFFFFFFFFFFBO',
  'OBFLLLLLLLLLLFBO',
  'OBFLCCCCLLLLAFBO',
  'OBFLLLLLLLLLLFBO',
  'OBFLWWWWWWLLLFBO',
  'OBFLLLLLLLLLLFBO',
  'OBFLCCCLLLLLLFBO',
  'OBFLLLLLLLLLLFBO',
  'OBFFFFFFFFFFFFBO',
  'OBBBBBSSSSBBBBBO',
  'OBBBBSSSSSSBBBBO',
  'ODDDDDDDDDDDDDDO',
  'OEEEEEEEEEEEEEEO',
  '.OOOOOOOOOOOOOO.'
];

function hexToRgba(hex) {
  if (!hex) return [0, 0, 0, 0];
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
    255
  ];
}

var CRC_TABLE = (function () {
  var table = new Uint32Array(256);
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
}());

function crc32(buf) {
  var c = 0xffffffff;
  for (var i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  var typeBuf = Buffer.from(type, 'ascii');
  var lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  var crcInput = Buffer.concat([typeBuf, data]);
  var crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  var raw = Buffer.alloc(height * (1 + width * 4));
  for (var y = 0; y < height; y++) {
    var rowOff = y * (1 + width * 4);
    raw[rowOff] = 0; // filtro None
    rgba.copy(raw, rowOff + 1, y * width * 4, (y + 1) * width * 4);
  }
  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function buildSvg() {
  var rects = [];
  for (var y = 0; y < 16; y++) {
    var row = GRID[y];
    for (var x = 0; x < 16; x++) {
      var color = PALETTE[row.charAt(x)];
      if (!color) continue;
      rects.push('<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + color + '"/>');
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">' +
    rects.join('') + '</svg>\n';
}

function renderGridRgba(size, scale, margin, bgHex) {
  var buf = Buffer.alloc(size * size * 4);
  var bg = hexToRgba(bgHex);
  for (var py = 0; py < size; py++) {
    for (var px = 0; px < size; px++) {
      var rgba = bg;
      var gx = Math.floor((px - margin) / scale);
      var gy = Math.floor((py - margin) / scale);
      if (px >= margin && py >= margin && gx >= 0 && gx < 16 && gy >= 0 && gy < 16) {
        var c = PALETTE[GRID[gy].charAt(gx)];
        if (c) rgba = hexToRgba(c);
      }
      var off = (py * size + px) * 4;
      buf[off] = rgba[0];
      buf[off + 1] = rgba[1];
      buf[off + 2] = rgba[2];
      buf[off + 3] = rgba[3];
    }
  }
  return buf;
}

function renderStartRgba(width, height, scale, bgHex) {
  var buf = Buffer.alloc(width * height * 4);
  var bg = hexToRgba(bgHex);
  var art = 16 * scale;
  var mx = Math.floor((width - art) / 2);
  var my = Math.floor((height - art) / 2);
  for (var py = 0; py < height; py++) {
    for (var px = 0; px < width; px++) {
      var rgba = bg;
      var gx = Math.floor((px - mx) / scale);
      var gy = Math.floor((py - my) / scale);
      if (px >= mx && py >= my && gx >= 0 && gx < 16 && gy >= 0 && gy < 16) {
        var c = PALETTE[GRID[gy].charAt(gx)];
        if (c) rgba = hexToRgba(c);
      }
      var off = (py * width + px) * 4;
      buf[off] = rgba[0];
      buf[off + 1] = rgba[1];
      buf[off + 2] = rgba[2];
      buf[off + 3] = rgba[3];
    }
  }
  return buf;
}

function buildIco(png32) {
  var header = Buffer.from([0, 0, 1, 0, 1, 0]);
  var entry = Buffer.alloc(16);
  entry[0] = 32; // width
  entry[1] = 32; // height
  entry[2] = 0;  // colors
  entry[3] = 0;  // reserved
  entry.writeUInt16LE(1, 4);            // planes
  entry.writeUInt16LE(32, 6);           // bpp
  entry.writeUInt32LE(png32.length, 8); // bytesInRes
  entry.writeUInt32LE(22, 12);          // imageOffset (6 + 16)
  return Buffer.concat([header, entry, png32]);
}

var svgPath = path.join(PUBLIC, 'favicon.svg');
var icoPath = path.join(PUBLIC, 'favicon.ico');
var applePath = path.join(PUBLIC, 'apple-touch-icon.png');

fs.writeFileSync(svgPath, buildSvg(), 'utf8');

var png32 = encodePng(32, 32, renderGridRgba(32, 2, 0, null));
fs.writeFileSync(icoPath, buildIco(png32));

var png180 = encodePng(180, 180, renderGridRgba(180, 9, 18, '#1a1b26'));
fs.writeFileSync(applePath, png180);

// Fundo do arranque do web app em tela cheia: sem estas imagens o iOS mostra um
// retrato da ultima abertura (branco na primeira), e um flash de branco numa sala
// escura e justamente o que o painel evita.
var startLand = path.join(PUBLIC, 'start-1024x768.png');
var startPort = path.join(PUBLIC, 'start-768x1024.png');
fs.writeFileSync(startLand, encodePng(1024, 768, renderStartRgba(1024, 768, 12, '#24283b')));
fs.writeFileSync(startPort, encodePng(768, 1024, renderStartRgba(768, 1024, 12, '#24283b')));

console.log('Icones gerados:');
console.log('  ' + svgPath);
console.log('  ' + icoPath);
console.log('  ' + applePath);
console.log('  ' + startLand);
console.log('  ' + startPort);
