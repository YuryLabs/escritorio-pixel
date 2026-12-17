'use strict';

// As rampas de cor do pixtuoid (crates/pixtuoid-scene/src/sprite/mod.rs, Rgb::ramp):
// cada nivel anda uma fracao da distancia que falta ate o branco ou o preto, em
// OKLab, e puxa o tom para o quente (mais claro) ou para o frio (mais escuro).
// Portado para JavaScript para o servidor resolver a paleta de cada agente.

var LIGHTNESS_STEP = 0.1;
var HUE_PULL = 0.006;
var WARM_HUE_DEG = 80;
var COOL_HUE_DEG = 280;
var GAMUT_JND = 0.02;
var GAMUT_EPSILON = 0.0001;
var MAX_RAMP_LEVEL = 10;

function toLinear(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function toSrgb8(v) {
  if (v < 0) v = 0;
  if (v > 1) v = 1;
  var c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(c * 255);
}

function oklabFromLinear(r, g, b) {
  var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ];
}

function toOklab(rgb) {
  return oklabFromLinear(toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2]));
}

function linearFromOklab(L, a, b) {
  var l = L + 0.3963377774 * a + 0.2158037573 * b;
  var m = L - 0.1055613458 * a - 0.0638541728 * b;
  var s = L - 0.0894841775 * a - 1.2914855480 * b;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ];
}

function withinBounds(lin) {
  return lin[0] >= 0 && lin[0] <= 1 && lin[1] >= 0 && lin[1] <= 1 && lin[2] >= 0 && lin[2] <= 1;
}

function clamp01(lin) {
  return [Math.min(1, Math.max(0, lin[0])), Math.min(1, Math.max(0, lin[1])), Math.min(1, Math.max(0, lin[2]))];
}

function distance(p, q) {
  var dL = p[0] - q[0], da = p[1] - q[1], db = p[2] - q[2];
  return Math.sqrt(dL * dL + da * da + db * db);
}

// A cor mais proxima de `target` (OKLab) que cabe no sRGB, cortando o croma ate
// o erro ficar dentro de GAMUT_JND; `slack` e a folga de luminosidade aceita.
function fromOklabWithin(target, slack) {
  var L = target[0];
  if (L >= 1) return [255, 255, 255];
  if (L <= 0) return [0, 0, 0];

  var chroma = Math.sqrt(target[1] * target[1] + target[2] * target[2]);
  var hue = Math.atan2(target[2], target[1]);

  function linOf(c) {
    return linearFromOklab(L, c * Math.cos(hue), c * Math.sin(hue));
  }
  function clip(c) {
    var clipped = clamp01(linOf(c));
    var landed = oklabFromLinear(clipped[0], clipped[1], clipped[2]);
    var miss = distance(landed, target);
    return { clipped: clipped, miss: miss, near: miss < GAMUT_JND && Math.abs(landed[0] - L) < slack };
  }

  var clipped = linOf(chroma);
  if (!withinBounds(clipped)) {
    var first = clip(chroma);
    clipped = first.clipped;
    if (!first.near) {
      var min = 0, max = chroma, minInGamut = true;
      while (max - min > GAMUT_EPSILON) {
        var mid = (min + max) / 2;
        if (minInGamut && withinBounds(linOf(mid))) {
          min = mid;
          continue;
        }
        var step = clip(mid);
        clipped = step.clipped;
        if (!step.near) {
          max = mid;
        } else if (GAMUT_JND - step.miss < GAMUT_EPSILON) {
          break;
        } else {
          minInGamut = false;
          min = mid;
        }
      }
    }
  }
  return [toSrgb8(clipped[0]), toSrgb8(clipped[1]), toSrgb8(clipped[2])];
}

function rampStep(base, steps, lit, prev, prevAim) {
  var keep = Math.pow(1 - LIGHTNESS_STEP, steps);
  var own = lit ? 1 - (1 - base[0]) * keep : base[0] * keep;
  var rad = (lit ? WARM_HUE_DEG : COOL_HUE_DEG) * Math.PI / 180;
  var pull = HUE_PULL * steps;
  var a = base[1] + pull * Math.cos(rad);
  var b = base[2] + pull * Math.sin(rad);
  var room = lit ? 1 - prevAim : prevAim;
  var shares = Math.max(0, MAX_RAMP_LEVEL - steps) + 2;
  var gap = Math.min(GAMUT_JND, room / shares);
  var aim = lit ? Math.max(own, prevAim + gap) : Math.min(own, prevAim - gap);

  var below = toOklab(prev)[0];
  var l = aim, nudge = GAMUT_EPSILON;
  for (;;) {
    var c = fromOklabWithin([l, a, b], gap / 2);
    var lightness = toOklab(c)[0];
    var past = lit ? lightness > below : lightness < below;
    if (past || (lit && l >= 1) || (!lit && l <= 0)) return [c, aim];
    l += (lit ? 1 : -1) * nudge;
    nudge *= 2;
  }
}

// `level` passos na rampa de `rgb`: mais claro e quente acima de zero, mais
// escuro e frio abaixo; a propria cor no zero.
function ramp(rgb, level) {
  if (level === 0) return rgb;
  var lit = level > 0;
  var base = toOklab(rgb);
  var prev = rgb, prevAim = base[0];
  for (var steps = 1; steps <= Math.abs(level); steps++) {
    var next = rampStep(base, steps, lit, prev, prevAim);
    prev = next[0];
    prevAim = next[1];
  }
  return prev;
}

function parseHex(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function toHex(rgb) {
  return '#' + rgb.map(function (c) { return ('0' + c.toString(16)).slice(-2); }).join('');
}

module.exports = { ramp: ramp, parseHex: parseHex, toHex: toHex };
