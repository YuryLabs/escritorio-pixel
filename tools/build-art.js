'use strict';

// Converte a arte do pixtuoid (pack.toml + sprites .sprite) num arquivo JSON
// compacto que a pagina do iPad le: paleta, sprites, animacoes, cabelos e icones.
// As cores que cada agente troca ficam marcadas como "slots": o servidor manda
// o valor delas para o iPad, que nao faz conta de cor nenhuma.

var fs = require('fs');
var path = require('path');
var ramp = require('../lib/ramp');

var ROOT = path.join(__dirname, '..');
var PACK = path.join(ROOT, 'referencias', 'pixtuoid', 'pack.toml');
var SPRITES = path.join(ROOT, 'referencias', 'pixtuoid', 'sprites-default');
// Frames que a gente mesmo escreveu (no formato .sprite da pack) ficam fora de
// `referencias` para a pack baixada continuar intocada. Tem precedencia sobre o
// nome igual na pack.
var LOCAL = path.join(ROOT, 'arte');
var OUT = path.join(ROOT, 'public', 'office-art.json');

// Sprites efetivamente desenhados pela cena (decoracao, moveis e poses).
var USED_SPRITES = [
  'wall_clock@4x.sprite', 'plant@4x.sprite', 'plant_flower@4x.sprite',
  'notice_board@4x.sprite', 'desk@4x.sprite', 'token_tower@4x.sprite',
  'desk_chair@4x.sprite', 'pantry_small@4x.sprite', 'water_cooler@4x.sprite',
  'meeting_sofa@4x.sprite', 'meeting_table@4x.sprite', 'bookshelf@4x.sprite',
  'floor_lamp@4x.sprite', 'coat_rack@4x.sprite', 'plant_tall@4x.sprite',
  'printer@4x.sprite', 'desk_cup@4x.sprite',
  'banquinho@4x.sprite', 'teclado@4x.sprite',
  'standing@4x.sprite', 'standing_arms@4x.sprite',
  'seated@4x.sprite', 'seated_sleeping@4x.sprite', 'sub_desk@4x.sprite',
  'holding_coffee@4x.sprite',
  'typing_0@4x.sprite', 'typing_1@4x.sprite',
  'walking_0@4x.sprite', 'walking_1@4x.sprite', 'walking_2@4x.sprite', 'walking_3@4x.sprite',
  'walking_4@4x.sprite', 'walking_5@4x.sprite', 'walking_6@4x.sprite', 'walking_7@4x.sprite',
  'walking_back_0@4x.sprite', 'walking_back_1@4x.sprite', 'walking_back_2@4x.sprite',
  'walking_back_3@4x.sprite', 'walking_back_4@4x.sprite', 'walking_back_5@4x.sprite',
  'walking_back_6@4x.sprite', 'walking_back_7@4x.sprite',
  'walking_coffee_0@4x.sprite', 'walking_coffee_1@4x.sprite', 'walking_coffee_2@4x.sprite',
  'walking_coffee_3@4x.sprite', 'walking_coffee_4@4x.sprite', 'walking_coffee_5@4x.sprite',
  'walking_coffee_6@4x.sprite', 'walking_coffee_7@4x.sprite'
];

// Vistas de cabeca usadas pelas poses da sala. A vista `side` voltou junto com o
// sub de perfil (`sub_desk`): a cena monta o corpo e espelha o resultado, entao o
// cabelo de perfil da pack e que da a franja e a cabeleira para o lado certo.
var USED_VIEWS = { front: 1, back: 1, crown: 1, side: 1 };

// As chaves da paleta que cada agente troca de cor (character/colors.rs).
var RECOLOR = { H: 'hair', S: 'skin', B: 'shirt', P: 'pants', 'ι': 'ink' };

var FIRST_CELL_CHAR = 35; // '#': cada celula e um caractere, 35 + indice local
var MAX_LOCAL_KEYS = 57;

function stripComment(line) {
  var inString = false;
  for (var i = 0; i < line.length; i++) {
    var c = line.charAt(i);
    if (c === '"') inString = !inString;
    else if (c === '#' && !inString) return line.slice(0, i);
  }
  return line;
}

function splitTop(text, sep) {
  var parts = [], depth = 0, inString = false, cur = '';
  for (var i = 0; i < text.length; i++) {
    var c = text.charAt(i);
    if (c === '"') inString = !inString;
    if (!inString) {
      if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
      else if (c === sep && depth === 0) { parts.push(cur); cur = ''; continue; }
    }
    cur += c;
  }
  parts.push(cur);
  return parts.map(function (p) { return p.trim(); }).filter(function (p) { return p !== ''; });
}

function unquote(text) {
  text = text.trim();
  return text.charAt(0) === '"' ? text.slice(1, -1) : text;
}

// O primeiro '=' fora de aspas: uma chave da paleta pode ser o proprio '='.
function assignmentAt(text) {
  var inString = false;
  for (var i = 0; i < text.length; i++) {
    var c = text.charAt(i);
    if (c === '"') inString = !inString;
    else if (c === '=' && !inString) return i;
  }
  return -1;
}

function parseValue(text) {
  text = text.trim();
  var head = text.charAt(0);
  if (head === '"') return text.slice(1, -1);
  if (head === '[') return splitTop(text.slice(1, -1), ',').map(parseValue);
  if (head === '{') {
    var table = {};
    splitTop(text.slice(1, -1), ',').forEach(function (pair) {
      var eq = assignmentAt(pair);
      table[unquote(pair.slice(0, eq))] = parseValue(pair.slice(eq + 1));
    });
    return table;
  }
  if (text === 'true' || text === 'false') return text === 'true';
  return Number(text);
}

// So o subconjunto do TOML que o pack.toml usa: tabelas, strings, numeros,
// arrays e tabelas inline, uma atribuicao por linha.
function parseToml(text) {
  var root = {};
  var table = root;
  text.split(/\r?\n/).forEach(function (raw) {
    var line = stripComment(raw).trim();
    if (!line) return;
    if (line.charAt(0) === '[') {
      table = root;
      splitTop(line.slice(1, line.lastIndexOf(']')), '.').forEach(function (part) {
        var name = unquote(part);
        table = table[name] = table[name] || {};
      });
      return;
    }
    var eq = assignmentAt(line);
    table[unquote(line.slice(0, eq))] = parseValue(line.slice(eq + 1));
  });
  return root;
}

function spriteSource(file) {
  var local = path.join(LOCAL, file);
  return fs.existsSync(local) ? local : path.join(SPRITES, file);
}

function parseSprite(file) {
  var frames = [];
  var current = null;
  fs.readFileSync(spriteSource(file), 'utf8').split(/\r?\n/).forEach(function (raw) {
    var line = stripComment(raw).trim();
    if (!line) return;
    if (line.indexOf('@frame') === 0) {
      current = { rows: [], marks: {} };
      frames.push(current);
      return;
    }
    if (line.indexOf('@mark') === 0) {
      var mark = line.split(/\s+/);
      current.marks[mark[1]] = [Number(mark[2]), Number(mark[3])];
      return;
    }
    current.rows.push(line.split(/\s+/));
  });
  frames.forEach(function (frame) {
    frame.w = frame.rows[0].length;
    frame.h = frame.rows.length;
    frame.rows.forEach(function (row) {
      if (row.length !== frame.w) {
        throw new Error(file + ': linha com ' + row.length + ' colunas, esperado ' + frame.w);
      }
    });
    Object.keys(frame.marks).forEach(function (name) {
      var m = frame.marks[name];
      if (m[0] >= frame.w || m[1] >= frame.h) throw new Error(file + ': marca ' + name + ' fora do quadro');
    });
  });
  return frames;
}

function spriteName(file) {
  return file.replace('@4x.sprite', '').replace('.sprite', '');
}

var pack = parseToml(fs.readFileSync(PACK, 'utf8'));

// --- paleta ---

var palette = [];
var index = {};

function addKey(key, entry) {
  if (index[key] !== undefined) throw new Error('chave repetida na paleta: ' + key);
  index[key] = palette.length;
  palette.push(entry);
}

Object.keys(pack.palette).forEach(function (key) { addKey(key, { color: pack.palette[key] }); });
Object.keys(pack.ramps).forEach(function (key) { addKey(key, { ramp: pack.ramps[key] }); });

var transparent = index['.'];
var colors = [];   // cor resolvida por indice, ou null quando e um slot
var slots = [];

palette.forEach(function (entry, i) {
  if (entry.color !== undefined) {
    if (entry.color === 'transparent') { colors.push(null); return; }
    colors.push(entry.color.toLowerCase());
    return;
  }
  if (entry.city !== undefined) {
    slots.push({ index: i, kind: 'city', material: entry.city });
    colors.push(null);
    return;
  }
  var baseIndex = index[entry.ramp.of];
  if (baseIndex === undefined || palette[baseIndex].color === undefined) {
    throw new Error('rampa sem cor base: ' + entry.ramp.of);
  }
  if (RECOLOR[entry.ramp.of]) {
    slots.push({ index: i, kind: 'ramp', of: RECOLOR[entry.ramp.of], level: entry.ramp.level });
    colors.push(null);
  } else {
    colors.push(ramp.toHex(ramp.ramp(ramp.parseHex(palette[baseIndex].color), entry.ramp.level)));
  }
});

Object.keys(RECOLOR).forEach(function (key) {
  if (index[key] === undefined) throw new Error('chave de recolor fora da paleta: ' + key);
  slots.push({ index: index[key], kind: 'target', name: RECOLOR[key] });
  colors[index[key]] = null;
});

// --- sprites ---

var files = {};

function want(file) {
  if (!files[file]) files[file] = parseSprite(file);
  return spriteName(file);
}

USED_SPRITES.forEach(want);

var hairstyles = {};
Object.keys(pack.hairstyles).forEach(function (name) {
  if (name.slice(-3) !== '@4x') return;
  var style = {};
  Object.keys(pack.hairstyles[name]).forEach(function (view) {
    if (!USED_VIEWS[view]) return;
    var layers = pack.hairstyles[name][view];
    style[view] = {};
    if (layers.behind) style[view].behind = want(layers.behind);
    if (layers.over) style[view].over = want(layers.over);
  });
  hairstyles[name.slice(0, -3)] = style;
});

var sprites = {};
var cells = 0;

Object.keys(files).forEach(function (file) {
  var keys = [transparent];
  var local = {};
  local[transparent] = 0;

  var frames = files[file].map(function (frame) {
    var text = '';
    frame.rows.forEach(function (row) {
      row.forEach(function (token) {
        var global = index[token];
        if (global === undefined) throw new Error(file + ': chave desconhecida ' + token);
        if (local[global] === undefined) {
          local[global] = keys.length;
          keys.push(global);
        }
        text += String.fromCharCode(FIRST_CELL_CHAR + local[global]);
      });
    });
    cells += frame.w * frame.h;
    return { w: frame.w, h: frame.h, cells: text, marks: frame.marks };
  });

  if (keys.length > MAX_LOCAL_KEYS) throw new Error(file + ': ' + keys.length + ' cores, o maximo e ' + MAX_LOCAL_KEYS);
  sprites[spriteName(file)] = { keys: keys, frames: frames };
});

var art = {
  version: 1,
  cellChar: FIRST_CELL_CHAR,
  transparent: transparent,
  outline: index[pack.characters.outline],
  palette: colors,
  slots: slots,
  sprites: sprites,
  hairstyles: hairstyles
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(art));

console.log('Sprites: ' + Object.keys(sprites).length + ' | celulas: ' + cells + ' | slots: ' + slots.length);
console.log('Cabelos: ' + Object.keys(hairstyles).length);
console.log('Arquivo: ' + OUT + ' (' + Math.round(fs.statSync(OUT).size / 1024) + ' KB)');
