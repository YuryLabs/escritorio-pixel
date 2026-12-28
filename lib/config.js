'use strict';

// Configuracoes da sala e da pagina guardadas em config/settings.json.
// Todos os campos passam por `sanitize()` com valores e limites seguros,
// e `load()`/`save()` nunca derrubam o servidor se o arquivo faltar ou falhar.

var fs = require('fs');
var path = require('path');

var THEMES = ['tokyo-night', 'midnight', 'nord', 'amber-dark', 'light'];
var VIEWS = ['niteroi', 'tokyo', 'paris', 'nyc', 'cairo', 'space', 'none'];
var SOUNDS = ['off', 'urgent', 'all'];
var LANGS = ['pt-BR', 'en', 'es'];

var DEFAULTS = {
  lang: 'pt-BR',
  theme: 'tokyo-night',
  windowView: 'niteroi',
  dozeSec: 15,
  wanderSec: 180,
  restoreMin: 30,
  idleExpireMin: 0,
  // minutos de silencio antes de a mesa de side task ir embora: fechar a janela nao
  // escreve sinal nenhum no banco (medido 2026-12-27 no banco vivo), entao o relogio
  // e o unico juiz.
  sideQuietMin: 3,
  showHelpers: true,
  showTokens: true,
  showBalloons: true,
  nightDim: false,
  nightDimStart: 22,
  nightDimEnd: 6,
  soundMode: 'off'
};

function pick(list, value, fallback) {
  return typeof value === 'string' && list.indexOf(value) !== -1 ? value : fallback;
}

function intRange(value, min, max, fallback) {
  var n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  n = Math.round(n);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function zeroOrRange(value, min, max, fallback) {
  var n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  n = Math.round(n);
  if (n <= 0) return 0;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function sanitize(raw) {
  var src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  return {
    theme: pick(THEMES, src.theme, DEFAULTS.theme),
    windowView: pick(VIEWS, src.windowView, DEFAULTS.windowView),
    dozeSec: intRange(src.dozeSec, 5, 600, DEFAULTS.dozeSec),
    wanderSec: intRange(src.wanderSec, 30, 3600, DEFAULTS.wanderSec),
    restoreMin: zeroOrRange(src.restoreMin, 5, 480, DEFAULTS.restoreMin),
    idleExpireMin: zeroOrRange(src.idleExpireMin, 5, 480, DEFAULTS.idleExpireMin),
    sideQuietMin: intRange(src.sideQuietMin, 1, 480, DEFAULTS.sideQuietMin),
    showHelpers: bool(src.showHelpers, DEFAULTS.showHelpers),
    showTokens: bool(src.showTokens, DEFAULTS.showTokens),
    showBalloons: bool(src.showBalloons, DEFAULTS.showBalloons),
    nightDim: bool(src.nightDim, DEFAULTS.nightDim),
    nightDimStart: intRange(src.nightDimStart, 0, 23, DEFAULTS.nightDimStart),
    nightDimEnd: intRange(src.nightDimEnd, 0, 23, DEFAULTS.nightDimEnd),
    soundMode: pick(SOUNDS, src.soundMode, DEFAULTS.soundMode),
    lang: pick(LANGS, src.lang, DEFAULTS.lang)
  };
}

function load(file) {
  try {
    var raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return sanitize(raw);
  } catch (error) {
    return sanitize(null);
  }
}

function save(file, raw) {
  var clean = sanitize(raw);
  var tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  return clean;
}

module.exports = {
  DEFAULTS: DEFAULTS,
  THEMES: THEMES,
  VIEWS: VIEWS,
  SOUNDS: SOUNDS,
  LANGS: LANGS,
  sanitize: sanitize,
  load: load,
  save: save
};
