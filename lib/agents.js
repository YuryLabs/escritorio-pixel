'use strict';

// As cores que cada agente veste, copiadas do pixtuoid
// (crates/pixtuoid-scene/src/character/colors.rs): 16 conjuntos de camisa e
// calca, 8 cabelos e 5 tons de pele. A escolha e estavel por sessao: o mesmo
// chat fica sempre com o mesmo boneco.

var ramp = require('./ramp');

var OUTFITS = [
  ['#eee1c6', '#4a2b3d'], ['#c97b5e', '#6b573d'], ['#c9a24b', '#4a5234'], ['#8a2c36', '#5a4e42'],
  ['#d77a61', '#27334a'], ['#b89968', '#3d2a1f'], ['#a54f2c', '#cdc0a3'], ['#e0907c', '#3a322e'],
  ['#a4b595', '#33363d'], ['#9bb5c8', '#3c4452'], ['#a290b0', '#3c2a1e'], ['#3f614c', '#7a6748'],
  ['#3e7a85', '#c7b696'], ['#3f4a75', '#8a847a'], ['#6b84a0', '#2a334a'], ['#47695a', '#b8ae95']
];

var HAIR = ['#140a06', '#2a1a0e', '#523210', '#8a5a36', '#c7a34a', '#d86832', '#7a3210', '#a8a8b0'];

var SKIN = ['#f4c79a', '#e0a870', '#b88050', '#8a5a36', '#c89a64'];

var INK = '#f0f0f0';

// Brilho do monitor enquanto o agente trabalha (tool_glow.default do pixtuoid).
var TOOL_GLOW = '#73daca';
var GLOW_AMOUNT = 0.18;

function mix(hexA, hexB, amount) {
  var a = ramp.parseHex(hexA), b = ramp.parseHex(hexB);
  return ramp.toHex([
    Math.round(a[0] + (b[0] - a[0]) * amount),
    Math.round(a[1] + (b[1] - a[1]) * amount),
    Math.round(a[2] + (b[2] - a[2]) * amount)
  ]);
}

function hash(text) {
  var h = 0x811c9dc5;
  for (var i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function pick(list, seed) {
  return list[hash(seed) % list.length];
}

// `sessionId` identifica o chat; `basename` e a pasta onde ele roda (a mesma
// pasta veste o mesmo conjunto, como no pixtuoid).
function colorsFor(sessionId, basename) {
  var outfit = pick(OUTFITS, basename || sessionId);
  return {
    shirt: outfit[0],
    pants: outfit[1],
    hair: pick(HAIR, sessionId + ':hair'),
    skin: pick(SKIN, sessionId + ':skin')
  };
}

function styleFor(sessionId, styles) {
  return pick(styles, sessionId + ':style');
}

// Cache das paletas resolvidas por `art` e combinacao (cores + brilho): cada
// boneco so tem dois conjuntos possiveis (parado vs trabalhando), evitando
// recalcular rampas em OKLab a cada aviso de hook.
var slotsCache = new WeakMap();
var SLOTS_CACHE_MAX = 256;

// As cores dos slots da arte para um agente: {indice da paleta: '#hex'}.
// `working` liga o brilho do monitor no tom da pele.
function slotsFor(art, colors, working) {
  var byArt = (art && typeof art === 'object') ? slotsCache.get(art) : null;
  var key = colors.shirt + '|' + colors.pants + '|' + colors.hair + '|' + colors.skin + '|' + (working ? '1' : '0');
  if (byArt && byArt.map[key]) return byArt.map[key];

  var skin = working ? mix(colors.skin, TOOL_GLOW, GLOW_AMOUNT) : colors.skin;
  var base = { hair: colors.hair, skin: skin, shirt: colors.shirt, pants: colors.pants, ink: INK };
  var out = {};
  art.slots.forEach(function (slot) {
    if (slot.kind === 'target') out[slot.index] = base[slot.name];
    else if (slot.kind === 'ramp') out[slot.index] = ramp.toHex(ramp.ramp(ramp.parseHex(base[slot.of]), slot.level));
  });

  if (art && typeof art === 'object') {
    if (!byArt) {
      byArt = { map: Object.create(null), count: 0 };
      slotsCache.set(art, byArt);
    } else if (byArt.count >= SLOTS_CACHE_MAX) {
      byArt.map = Object.create(null);
      byArt.count = 0;
    }
    byArt.map[key] = out;
    byArt.count++;
  }
  return out;
}

module.exports = {
  colorsFor: colorsFor,
  styleFor: styleFor,
  slotsFor: slotsFor,
  TOOL_GLOW: TOOL_GLOW
};
