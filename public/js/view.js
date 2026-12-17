(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.View = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var VIEWS = ['niteroi', 'tokyo', 'paris', 'nyc', 'cairo', 'space', 'none'];

  // Vidro interno da janela panoramica na parede do fundo (coordenadas da sala).
  var WIN = { x: 66, y: 6, w: 380, h: 42 };
  var HORIZON = 26;

  // Fases do dia em tons suaves, para respeitar o tema escuro do escritorio.
  var PALETTES = {
    night: {
      sky: ['#0f1020', '#14162a', '#1a1d36', '#202442', '#262a4a'],
      far: '#1b1e30',
      near: '#171a29',
      city: '#1c1f30',
      sea: ['#141728', '#111322', '#0e101c'],
      island: '#141b1e',
      rock: '#121620',
      cliff: '#241c1c',
      mac: '#9aa0b4',
      macShade: '#6d7388',
      macBand: '#e0af68',
      ramp: '#7a3a3c',
      roof: '#3a2428',
      cloud: '#3b4261',
      cloudA: 0.5,
      sparkle: '#7aa2f7',
      sparkleA: 0.35,
      lights: 0.35,
      cristo: '#f0e8c8',
      cristoGlow: 0.18
    },
    dawn: {
      sky: ['#2a2f52', '#4a4a72', '#7a6a8a', '#b88a96', '#d8a8a0'],
      far: '#4a4866',
      near: '#3c3a56',
      city: '#45435e',
      sea: ['#5a5a7a', '#4a4a6a', '#3a3a58'],
      island: '#2f3a38',
      rock: '#2c3038',
      cliff: '#4d3a36',
      mac: '#d8ccd0',
      macShade: '#b2a4ac',
      macBand: '#5a5a70',
      ramp: '#a04848',
      roof: '#6d3c3a',
      cloud: '#e0b0b8',
      cloudA: 0.55,
      sparkle: '#f0d0c8',
      sparkleA: 0.45,
      lights: 0.12,
      cristo: '#e8dcd0',
      cristoGlow: 0.08
    },
    day: {
      sky: ['#5d7fb5', '#6f8fc0', '#83a0c8', '#98b2d0', '#aec3d6'],
      far: '#5b7088',
      near: '#3f5a52',
      city: '#8a90a0',
      sea: ['#4f7598', '#456a8c', '#3b5f80'],
      island: '#2b4232',
      rock: '#3a5040',
      cliff: '#6b5344',
      mac: '#e8e6e0',
      macShade: '#c4c2bc',
      macBand: '#4a5060',
      ramp: '#c25450',
      roof: '#8c4a3e',
      cloud: '#e6ecf5',
      cloudA: 0.75,
      sparkle: '#c8e0f0',
      sparkleA: 0.5,
      lights: 0,
      cristo: '#d8d4c8',
      cristoGlow: 0
    },
    dusk: {
      sky: ['#2b2d55', '#5a3f6e', '#a0567a', '#d9785f', '#f0a060'],
      far: '#3a2e4a',
      near: '#2e2440',
      city: '#3a3048',
      sea: ['#6a4a6a', '#4a3a5c', '#33304e'],
      island: '#272632',
      rock: '#241f2e',
      cliff: '#4a3234',
      mac: '#e8c0a8',
      macShade: '#c29a86',
      macBand: '#e0af68',
      ramp: '#a04848',
      roof: '#683434',
      cloud: '#e0a0a8',
      cloudA: 0.6,
      sparkle: '#f7a35c',
      sparkleA: 0.5,
      lights: 0.12,
      cristo: '#f0d8c0',
      cristoGlow: 0.1
    }
  };

  // Serra da Tijuca ao fundo: Corcovado em u 148 (2a vidraca) e Sumare a direita.
  var TIJUCA = [
    [0, 5], [22, 8], [46, 6], [82, 8], [114, 9], [130, 12],
    [139, 16], [145, 20], [148, 20], [154, 17], [168, 13],
    [188, 11], [214, 14], [234, 15], [254, 13], [284, 9],
    [320, 10], [355, 8], [379, 6]
  ];

  var CRISTO_GLYPH = [
    '..#..',
    '#####',
    '..#..',
    '..#..'
  ];

  var STARS = [
    [18, 3], [44, 8], [72, 2], [98, 11], [125, 5], [168, 11], [198, 4],
    [228, 6], [255, 2], [280, 10], [305, 5], [322, 12], [352, 3], [368, 9]
  ];

  var CLOUDS = [
    { v: 4, speed: 1 / 3, offset: 0, w: 18 },
    { v: 9, speed: 1 / 5, offset: 140, w: 12 },
    { v: 2, speed: 1 / 4, offset: 260, w: 22 }
  ];

  function rnd(i) {
    return (Math.imul((i | 0) ^ 0x9e3779b9, 2654435761) >>> 0) / 4294967296;
  }

  function makeBuildings(fromU, toU, minH, maxH, seedBase) {
    var list = [];
    var u = fromU;
    var i = 0;
    while (u + 3 <= toU) {
      var w = 3 + Math.floor(rnd(seedBase + i * 3) * 4);
      if (u + w > toU) w = toU - u;
      var h = minH + Math.floor(rnd(seedBase + i * 3 + 1) * (maxH - minH + 1));
      list.push({ u: u, w: w, h: h });
      u += w + Math.floor(rnd(seedBase + i * 3 + 2) * 2);
      i++;
    }
    return list;
  }

  // Predios do Rio na beira d'agua (fora da Ilha da Boa Viagem em u 212..286).
  var BUILDINGS = makeBuildings(4, 30, 2, 4, 100)
    .concat(makeBuildings(86, 212, 2, 7, 500))
    .concat(makeBuildings(287, 316, 2, 5, 800));

  var STATIC_LIGHTS = [];
  var BLINK_LIGHTS = [];
  (function () {
    for (var i = 0; i < BUILDINGS.length; i++) {
      var b = BUILDINGS[i];
      for (var col = b.u + 1; col <= b.u + b.w - 2; col += 2) {
        if (col >= 212 && col <= 286) continue;
        for (var row = HORIZON - b.h + 1; row <= HORIZON - 2; row += 2) {
          var key = i * 1009 + (col - b.u) * 37 + (HORIZON - row) * 17 + 123;
          var threshold = rnd(key);
          if (threshold >= 0.35) continue;
          if (rnd(key + 7) < 0.15) {
            BLINK_LIGHTS.push({
              col: col,
              row: row,
              threshold: threshold,
              period: 20 + 40 * rnd(key + 9),
              offset: rnd(key + 3)
            });
          } else {
            STATIC_LIGHTS.push({ col: col, row: row, threshold: threshold });
          }
        }
      }
    }
  }());

  var SPARKLES = (function () {
    var list = [];
    var i = 0;
    while (list.length < 24 && i < 250) {
      var u = Math.floor(rnd(900 + i * 2) * (WIN.w - 2));
      var v = 28 + Math.floor(rnd(900 + i * 2 + 1) * 13);
      i++;
      if (u >= 210 && u <= 286 && v <= 33) continue;
      if (u >= 296 && v >= 33) continue;
      list.push({ u: u, v: v, phase: rnd(1500 + list.length) });
    }
    return list;
  }());

  // Recorta qualquer retangulo para dentro do vidro da janela.
  function clip(target, u, v, w, h, color, alpha) {
    var x0 = Math.max(0, Math.round(u));
    var y0 = Math.max(0, Math.round(v));
    var x1 = Math.min(WIN.w, Math.round(u + w));
    var y1 = Math.min(WIN.h, Math.round(v + h));
    if (x1 <= x0 || y1 <= y0) return;
    target.rect(WIN.x + x0, WIN.y + y0, x1 - x0, y1 - y0, color, alpha);
  }

  function drawLine(target, u0, v0, u1, v1, color, alpha) {
    var steps = Math.max(Math.abs(u1 - u0), Math.abs(v1 - v0));
    for (var s = 0; s <= steps; s++) {
      var t = steps === 0 ? 0 : s / steps;
      clip(target, Math.round(u0 + (u1 - u0) * t), Math.round(v0 + (v1 - v0) * t), 1, 1, color, alpha);
    }
  }

  function profileHeight(points, u) {
    for (var i = 0; i < points.length - 1; i++) {
      var a = points[i];
      var b = points[i + 1];
      if (u >= a[0] && u <= b[0]) {
        var t = b[0] === a[0] ? 0 : (u - a[0]) / (b[0] - a[0]);
        return Math.round(a[1] + (b[1] - a[1]) * t);
      }
    }
    return 0;
  }

  function drawPeak(target, center, half, height, color) {
    for (var u = center - half + 1; u < center + half; u++) {
      var x = (u - center) / half;
      var h = Math.round(height * Math.pow(1 - x * x, 0.35));
      if (h > 0) clip(target, u, HORIZON - h, 1, h, color);
    }
  }

  function phase(now) {
    var d = new Date(now);
    var h = d.getHours() + d.getMinutes() / 60;
    if (h < 5 || h >= 19) return 'night';
    if (h < 7) return 'dawn';
    if (h < 17) return 'day';
    return 'dusk';
  }

  var TOKYO_BUILDINGS = makeBuildings(196, 376, 4, 13, 3100);
  var PARIS_BUILDINGS = makeBuildings(6, 92, 5, 8, 3500);
  var NYC_BUILDINGS = makeBuildings(98, 282, 4, 15, 4100);

  function drawSkyBand(target, p, skyColors) {
    var colors = skyColors || p.sky;
    var bandH = [5, 5, 5, 5, 6];
    var top = 0;
    for (var i = 0; i < bandH.length; i++) {
      clip(target, 0, top, WIN.w, bandH[i], colors[i]);
      top += bandH[i];
    }
  }

  function drawCelestial(target, name, p, sunU, moonU, duskU) {
    var i;
    if (name === 'day') {
      clip(target, sunU, 4, 4, 4, '#f5e6b8');
    } else if (name === 'dusk') {
      clip(target, duskU, 12, 6, 4, '#f7a35c');
    } else if (name === 'night') {
      clip(target, moonU, 4, 4, 4, '#e6e1c5');
      clip(target, moonU + 3, 4, 1, 1, p.sky[0]);
      for (i = 0; i < STARS.length; i++) {
        clip(target, STARS[i][0], STARS[i][1], 1, 1, '#c0caf5', 0.6);
      }
    }
  }

  function drawWater(target, p, topV) {
    var v = topV === undefined ? 26 : topV;
    var h = WIN.h - v;
    var h1 = Math.min(5, h);
    var h2 = Math.min(5, Math.max(0, h - h1));
    var h3 = Math.max(0, h - h1 - h2);
    if (h1 > 0) clip(target, 0, v, WIN.w, h1, p.sea[0]);
    if (h2 > 0) clip(target, 0, v + h1, WIN.w, h2, p.sea[1]);
    if (h3 > 0) clip(target, 0, v + h1 + h2, WIN.w, h3, p.sea[2]);
  }

  function drawSkylineWithLights(target, p, buildings, seedSalt, color) {
    var i, b, col, row;
    var bColor = color || p.city;
    for (i = 0; i < buildings.length; i++) {
      b = buildings[i];
      clip(target, b.u, HORIZON - b.h, b.w, b.h, bColor);
    }
    if (p.lights > 0) {
      var lightA = p.lights >= 0.3 ? 0.8 : 0.55;
      for (i = 0; i < buildings.length; i++) {
        b = buildings[i];
        for (col = b.u + 1; col <= b.u + b.w - 2; col += 2) {
          for (row = HORIZON - b.h + 1; row <= HORIZON - 2; row += 2) {
            var key = seedSalt + i * 997 + (col - b.u) * 31 + (HORIZON - row) * 19;
            if (rnd(key) < p.lights) clip(target, col, row, 1, 1, '#e0af68', lightA);
          }
        }
      }
    }
  }

  function drawClouds(target, p, sec) {
    for (var i = 0; i < CLOUDS.length; i++) {
      var cl = CLOUDS[i];
      var cu = Math.round(WIN.w + 30 - ((sec * cl.speed + cl.offset) % (WIN.w + 60)));
      clip(target, cu, cl.v + 1, cl.w, 2, p.cloud, p.cloudA);
      clip(target, cu + 3, cl.v, cl.w - 8, 1, p.cloud, p.cloudA);
      clip(target, cu + 2, cl.v + 3, cl.w - 5, 1, p.cloud, p.cloudA);
    }
  }

  function drawWaterSparkles(target, p, now, minU, maxU) {
    var lo = minU === undefined ? 0 : minU;
    var hi = maxU === undefined ? WIN.w : maxU;
    for (var i = 0; i < SPARKLES.length; i++) {
      var sp = SPARKLES[i];
      if (sp.u < lo || sp.u > hi) continue;
      var phaseT = (now / 1600 + sp.phase) % 1;
      if (phaseT < 0.35) {
        clip(target, sp.u, sp.v, 2, 1, p.sparkle, p.sparkleA * (1 - phaseT / 0.35));
      }
    }
  }

  function drawTokyoStatic(target, name, p) {
    drawSkyBand(target, p);
    drawCelestial(target, name, p, 305, 48, 86);

    // Colinas menores a esquerda.
    drawPeak(target, 22, 16, 5, p.near);
    drawPeak(target, 46, 15, 7, p.near);

    // Monte Fuji simetrico em u = 128, base 58..198, topo em v = 6.
    var snowColor = name === 'night' ? '#9aa8c4' : (name === 'dusk' || name === 'dawn' ? '#f0c4a8' : '#e8ecf5');
    for (var u = 58; u <= 198; u++) {
      var d = Math.abs(u - 128);
      var h = d <= 7 ? 20 : Math.round(20 * (1 - (d - 7) / 63));
      if (h <= 0) continue;
      var topV = HORIZON - h;
      clip(target, u, topV, 1, h, p.far);
      var snowLimit = 12 + ((u * 3) % 3 === 0 ? 1 : 0);
      if (topV <= snowLimit) {
        clip(target, u, topV, 1, snowLimit - topV + 1, snowColor);
      }
    }

    // Skyline moderno nas vidracas 3-4.
    drawSkylineWithLights(target, p, TOKYO_BUILDINGS, 3200);

    // Tokyo Tower em u = 248 (faixas vermelho e branco).
    for (var v = 4; v < 26; v++) {
      var half = Math.max(1, Math.round((v - 3) * 5 / 22));
      var bandColor = (Math.floor((v - 4) / 3) % 2 === 0) ? '#c94a4a' : '#e8e6e0';
      clip(target, 248 - half, v, half * 2, 1, bandColor);
    }

    // Tokyo Skytree esguia em u = 338.
    clip(target, 338, 2, 1, 8, '#8fa8c8');
    clip(target, 335, 10, 7, 2, '#a8c0e0');
    clip(target, 336, 12, 5, 6, '#8fa8c8');
    clip(target, 335, 18, 7, 8, '#768eb0');
    if (p.lights > 0) clip(target, 336, 10, 5, 1, '#7dcfff', 0.8);

    // Mar + viaduto horizontal em v = 31.
    drawWater(target, p, 26);
    clip(target, 0, 31, WIN.w, 1, '#3b4258');
    clip(target, 0, 32, WIN.w, 1, '#262b3b');
  }

  function drawTokyoLive(target, name, now, p) {
    var sec = now / 1000;
    drawClouds(target, p, sec);
    drawWaterSparkles(target, p, now);

    // Trem-bala Shinkansen cruzando o viaduto em v = 30 (~18 s).
    var prog = (sec % 18) / 18;
    var tx = Math.round(-20 + prog * (WIN.w + 40));
    clip(target, tx, 29, 16, 2, '#e8ecf5');
    clip(target, tx + 1, 30, 14, 1, '#7aa2f7');

    // Luz vermelha piscando no topo da Tokyo Tower.
    if (p.lights > 0 && Math.sin(sec * 3.2) > 0) {
      clip(target, 248, 3, 1, 1, '#f7768e');
    }
  }

  function drawParisStatic(target, name, p) {
    drawSkyBand(target, p);
    drawCelestial(target, name, p, 310, 320, 96);

    // 1a vidraca: casario Haussmanniano + Arco do Triunfo.
    drawSkylineWithLights(target, p, PARIS_BUILDINGS, 3600);
    for (var i = 0; i < PARIS_BUILDINGS.length; i++) {
      var pb = PARIS_BUILDINGS[i];
      clip(target, pb.u, HORIZON - pb.h - 1, pb.w, 1, '#3b4258');
    }
    var stone = name === 'night' ? '#5a5868' : (name === 'dusk' || name === 'dawn' ? '#9e8e88' : '#c8bfa8');
    clip(target, 34, 14, 22, 12, stone);
    clip(target, 33, 14, 24, 2, '#3b4258');
    clip(target, 42, 19, 6, 7, p.sky[4]);

    // 2a vidraca: Torre Eiffel centrada em u = 148 (v 2..26).
    var eiffel = name === 'night' ? '#4a3e38' : '#6d5a48';
    clip(target, 148, 2, 1, 4, eiffel);
    clip(target, 146, 6, 5, 9, eiffel);
    clip(target, 142, 15, 13, 2, eiffel);
    clip(target, 143, 17, 11, 3, eiffel);
    clip(target, 138, 20, 21, 2, eiffel);
    clip(target, 134, 22, 6, 4, eiffel);
    clip(target, 157, 22, 6, 4, eiffel);
    clip(target, 140, 22, 17, 2, eiffel);
    clip(target, 144, 24, 9, 2, p.sky[4]);
    if (p.lights > 0) {
      clip(target, 147, 10, 3, 1, '#e0af68', 0.75);
      clip(target, 144, 16, 9, 1, '#e0af68', 0.75);
      clip(target, 140, 21, 17, 1, '#e0af68', 0.75);
    }

    // 3a vidraca: Notre-Dame (u 232..254, v 14..26).
    clip(target, 232, 14, 6, 12, stone);
    clip(target, 248, 14, 6, 12, stone);
    clip(target, 238, 18, 10, 8, stone);
    clip(target, 242, 20, 2, 2, p.lights > 0 ? '#e0af68' : '#3b4258');

    // 4a vidraca: Colina de Montmartre + Sacre-Coeur.
    drawPeak(target, 338, 34, 8, p.near);
    var sacre = name === 'night' ? '#8c94a8' : '#e8ecf5';
    clip(target, 330, 15, 16, 5, sacre);
    clip(target, 332, 13, 3, 2, sacre);
    clip(target, 336, 12, 4, 3, sacre);
    clip(target, 341, 13, 3, 2, sacre);

    // Rio Sena + Ponte de pedra (u 196..232, v 26..30).
    drawWater(target, p, 26);
    clip(target, 196, 26, 36, 4, stone);
    clip(target, 201, 28, 5, 2, p.sea[0]);
    clip(target, 211, 28, 5, 2, p.sea[0]);
    clip(target, 221, 28, 5, 2, p.sea[0]);
    if (p.lights > 0) {
      clip(target, 200, 25, 1, 1, '#e0af68');
      clip(target, 213, 25, 1, 1, '#e0af68');
      clip(target, 226, 25, 1, 1, '#e0af68');
    }
  }

  function drawParisLive(target, name, now, p) {
    var sec = now / 1000;
    drawClouds(target, p, sec);
    drawWaterSparkles(target, p, now);

    // Farol da Torre Eiffel quando ha luzes.
    if (p.lights > 0) {
      var sweep = Math.sin(sec * 2.5);
      if (sweep > -0.2) {
        clip(target, 147, 2, 3, 1, '#f7e8c0', 0.85);
        var beamDir = sweep > 0 ? 1 : -1;
        clip(target, 148 + beamDir * 3, 2, 6, 1, '#e0af68', 0.35);
      }
    }

    // Bateau-mouche cruzando o Sena.
    var bu = Math.round(((sec * 5) % (WIN.w + 24)) - 12);
    clip(target, bu, 35, 10, 2, '#d8d8d0');
    clip(target, bu + 2, 34, 6, 1, '#c8c8c0');
    if (p.lights > 0) {
      clip(target, bu + 3, 35, 1, 1, '#e0af68');
      clip(target, bu + 6, 35, 1, 1, '#e0af68');
    }
  }

  function drawNycStatic(target, name, p) {
    drawSkyBand(target, p);
    drawCelestial(target, name, p, 48, 326, 180);

    // 2a-3a vidracas: skyline denso de Manhattan.
    drawSkylineWithLights(target, p, NYC_BUILDINGS, 4200);

    // One WTC (u 124..134, v 6..26) + antena.
    clip(target, 124, 6, 10, 20, '#5a6888');
    clip(target, 129, 2, 1, 4, '#9aa8c4');
    if (p.lights > 0) clip(target, 129, 2, 1, 1, '#f7768e');

    // Empire State Building (u 218..232).
    clip(target, 218, 8, 14, 18, p.city);
    clip(target, 222, 5, 6, 3, p.city);
    clip(target, 224, 2, 2, 3, p.lights > 0 ? '#e0af68' : '#9aa8c4');
    if (p.lights > 0) {
      for (var v = 10; v < 25; v += 2) {
        clip(target, 220, v, 1, 1, '#e0af68', 0.8);
        clip(target, 225, v, 1, 1, '#e0af68', 0.8);
        clip(target, 229, v, 1, 1, '#e0af68', 0.8);
      }
    }

    // Chrysler Building (u 258..266, v 9..26) + coroa triangular.
    clip(target, 258, 9, 8, 17, p.city);
    clip(target, 259, 8, 6, 1, '#d8dce8');
    clip(target, 260, 7, 4, 1, '#d8dce8');
    clip(target, 261, 6, 2, 1, '#d8dce8');

    // Agua da baia / East River.
    drawWater(target, p, 26);

    // 1a vidraca: ilhota + Estatua da Liberdade.
    var libPed = name === 'night' ? '#4a4d5c' : '#8a8880';
    var libBody = name === 'night' ? '#4c7a6e' : '#6aa692';
    clip(target, 32, 27, 28, 5, p.island);
    clip(target, 41, 22, 10, 5, libPed);
    clip(target, 43, 14, 6, 8, libBody);
    clip(target, 42, 12, 1, 3, libBody);
    clip(target, 42, 11, 1, 1, '#f0c060');

    // 4a vidraca: Ponte do Brooklyn (v 25 pista, torres u 310..316 e 354..360).
    var bridge = name === 'night' ? '#4a4d5c' : '#8a8478';
    clip(target, 286, 25, 94, 1, bridge);
    clip(target, 310, 13, 6, 18, bridge);
    clip(target, 354, 13, 6, 18, bridge);
    clip(target, 311, 16, 1, 4, p.sky[3]);
    clip(target, 314, 16, 1, 4, p.sky[3]);
    clip(target, 355, 16, 1, 4, p.sky[3]);
    clip(target, 358, 16, 1, 4, p.sky[3]);
    drawLine(target, 310, 13, 290, 25, bridge, 0.85);
    drawLine(target, 316, 13, 335, 25, bridge, 0.85);
    drawLine(target, 354, 13, 335, 25, bridge, 0.85);
    drawLine(target, 360, 13, 378, 25, bridge, 0.85);
  }

  function drawNycLive(target, name, now, p) {
    var sec = now / 1000;
    drawClouds(target, p, sec);
    drawWaterSparkles(target, p, now);

    // Luzes de carros na Ponte do Brooklyn em v = 24.
    for (var i = 0; i < 4; i++) {
      var cu = 288 + Math.round(((sec * 12 + i * 23) % 90));
      clip(target, cu, 24, 2, 1, i % 2 === 0 ? '#f7e8c0' : '#f7768e');
    }
  }

  function drawPyramid(target, cx, baseW, height, litColor, shadeColor) {
    for (var dy = 0; dy < height; dy++) {
      var v = HORIZON - height + dy;
      var half = Math.max(1, Math.round((dy + 1) * (baseW / 2) / height));
      clip(target, cx - half, v, half, 1, litColor);
      clip(target, cx, v, half, 1, shadeColor);
    }
  }

  function drawCairoStatic(target, name, p) {
    var skyColors = (name === 'day')
      ? ['#6a98c8', '#86add2', '#a8c2dc', '#d0d0d4', '#e4d4b8']
      : p.sky;
    drawSkyBand(target, p, skyColors);
    drawCelestial(target, name, p, 310, 46, 200);

    // Dunas baixas ao fundo (v 23..26).
    var duneColor = name === 'night' ? '#24202c' : (name === 'dusk' || name === 'dawn' ? '#634d3e' : '#c8a66a');
    drawPeak(target, 90, 60, 3, duneColor);
    drawPeak(target, 300, 75, 3, duneColor);

    // Solo do deserto (v 26..33) + Rio Nilo em primeiro plano (v 34..41).
    var sand1 = name === 'night' ? '#2a2632' : (name === 'dusk' || name === 'dawn' ? '#6e5a44' : '#d8b878');
    var sand2 = name === 'night' ? '#201d28' : (name === 'dusk' || name === 'dawn' ? '#544434' : '#c4a060');
    clip(target, 0, 26, WIN.w, 4, sand1);
    clip(target, 0, 30, WIN.w, 4, sand2);
    drawWater(target, p, 34);

    // 1a vidraca: oasis (lagoa + 3 palmeiras em u = 28, 44, 58).
    clip(target, 22, 28, 40, 3, p.sea[0]);
    var trunk = name === 'night' ? '#3a3028' : '#6e5038';
    var crown = name === 'night' ? '#1d3324' : '#3f6e46';
    var palms = [28, 44, 58];
    for (var i = 0; i < palms.length; i++) {
      var pu = palms[i];
      clip(target, pu, 22, 1, 6, trunk);
      clip(target, pu - 3, 20, 7, 2, crown);
      clip(target, pu - 2, 19, 5, 1, crown);
    }

    // 3 Piramides de Gize (Queops, Quefren, Miquerinos).
    var lit = name === 'night' ? '#564c58' : (name === 'dusk' || name === 'dawn' ? '#b88c68' : '#e0c285');
    var shade = name === 'night' ? '#36303c' : (name === 'dusk' || name === 'dawn' ? '#7a5c48' : '#b59356');
    drawPyramid(target, 158, 68, 20, lit, shade);
    drawPyramid(target, 222, 54, 17, lit, shade);
    drawPyramid(target, 268, 34, 11, lit, shade);

    // Esfinge na 4a vidraca (u 316..344, v 24..32).
    clip(target, 322, 26, 20, 5, lit);
    clip(target, 316, 30, 8, 2, lit);
    clip(target, 320, 22, 6, 5, shade);
    clip(target, 321, 22, 4, 4, lit);
  }

  function drawCairoLive(target, name, now, p) {
    var sec = now / 1000;
    if (name === 'night') {
      for (var i = 0; i < 6; i++) {
        if (Math.sin(sec * 1.5 + i * 2.1) > 0.3) {
          clip(target, STARS[i][0], STARS[i][1], 1, 1, '#ffffff', 0.85);
        }
      }
    } else {
      drawClouds(target, p, sec);
    }

    // Barco felucca navegando no Rio Nilo (v 35..38).
    var fu = Math.round(((sec * 4) % (WIN.w + 20)) - 10);
    var sail = name === 'night' ? '#8e94a8' : '#f0ead8';
    clip(target, fu, 37, 8, 1, '#4a3828');
    clip(target, fu + 3, 34, 1, 3, sail);
    clip(target, fu + 4, 35, 2, 2, sail);
    clip(target, fu + 6, 36, 1, 1, sail);
  }

  function drawSpaceStatic(target) {
    var bands = ['#070812', '#0a0d1c', '#0e1226', '#121830', '#161e3a'];
    var bandH = [8, 8, 8, 9, 9];
    var top = 0;
    var i;
    for (i = 0; i < bandH.length; i++) {
      clip(target, 0, top, WIN.w, bandH[i], bands[i]);
      top += bandH[i];
    }
    for (i = 0; i < 42; i++) {
      var su = Math.floor(rnd(2100 + i * 2) * (WIN.w - 4)) + 2;
      var sv = Math.floor(rnd(2100 + i * 2 + 1) * (WIN.h - 4)) + 2;
      clip(target, su, sv, 1, 1, i % 4 === 0 ? '#7dcfff' : '#c0caf5', 0.35 + 0.45 * rnd(2400 + i));
    }
    // Planeta com aneis no lado direito da janela.
    var px = 296;
    var py = 20;
    var r = 8;
    for (var dy = -r; dy <= r; dy++) {
      for (var dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          var shade = (dx + dy > 3) ? '#4b4478' : ((dx + dy < -3) ? '#9a8ce0' : '#6c5fa8');
          clip(target, px + dx, py + dy, 1, 1, shade);
        }
      }
    }
    drawLine(target, px - 14, py + 4, px + 14, py - 4, '#c0caf5', 0.55);
    drawLine(target, px - 12, py + 5, px + 12, py - 3, '#7aa2f7', 0.35);
  }

  function drawSpaceLive(target, now) {
    var sec = now / 1000;
    for (var i = 0; i < 12; i++) {
      var su = Math.floor(rnd(2700 + i * 2) * (WIN.w - 4)) + 2;
      var sv = Math.floor(rnd(2700 + i * 2 + 1) * (WIN.h - 4)) + 2;
      var pulse = Math.sin(sec * 1.4 + i * 1.7);
      if (pulse > 0) clip(target, su, sv, 1, 1, '#ffffff', 0.25 + 0.6 * pulse);
    }
    var cycle = sec % 14;
    if (cycle < 1.2) {
      var p = cycle / 1.2;
      var mx = Math.round(40 + p * 180);
      var my = Math.round(6 + p * 16);
      clip(target, mx, my, 2, 1, '#ffffff', 0.9);
      clip(target, mx - 3, my - 1, 3, 1, '#7dcfff', 0.45);
    }
  }

  function drawStatic(target, name, style) {
    if (style === 'none') return;
    if (style === 'space') { drawSpaceStatic(target); return; }
    var p = PALETTES[name] || PALETTES.night;
    if (style === 'tokyo') { drawTokyoStatic(target, name, p); return; }
    if (style === 'paris') { drawParisStatic(target, name, p); return; }
    if (style === 'nyc') { drawNycStatic(target, name, p); return; }
    if (style === 'cairo') { drawCairoStatic(target, name, p); return; }
    var i, u;

    // 1. Ceu em 5 faixas suaves (v 0..25).
    var bandH = [5, 5, 5, 5, 6];
    var top = 0;
    for (i = 0; i < bandH.length; i++) {
      clip(target, 0, top, WIN.w, bandH[i], p.sky[i]);
      top += bandH[i];
    }

    // 2. Sol, lua e estrelas (atras das montanhas).
    if (name === 'day') {
      clip(target, 300, 4, 4, 4, '#f5e6b8');
    } else if (name === 'dusk') {
      clip(target, 180, 12, 6, 4, '#f7a35c');
    } else if (name === 'night') {
      clip(target, 330, 4, 4, 4, '#e6e1c5');
      clip(target, 333, 4, 1, 1, p.sky[0]);
      for (i = 0; i < STARS.length; i++) {
        clip(target, STARS[i][0], STARS[i][1], 1, 1, '#c0caf5', 0.6);
      }
    }

    // 3. Serra da Tijuca ao fundo (pico do Corcovado em u 148).
    for (u = 0; u < WIN.w; u++) {
      var fh = profileHeight(TIJUCA, u);
      if (fh > 0) clip(target, u, HORIZON - fh, 1, fh, p.far);
    }

    // 4. Cristo Redentor no Corcovado com pedestal integrado ao pico.
    if (p.cristoGlow > 0) {
      clip(target, 144, 1, 9, 5, p.cristo, p.cristoGlow * 0.35);
      clip(target, 145, 2, 7, 3, p.cristo, p.cristoGlow);
      clip(target, 147, 1, 3, 5, p.cristo, p.cristoGlow);
    }
    clip(target, 147, 6, 3, 2, p.far);
    clip(target, 147, 6, 3, 1, p.cristo, 0.3);
    for (var r = 0; r < CRISTO_GLYPH.length; r++) {
      var row = CRISTO_GLYPH[r];
      for (var c = 0; c < row.length; c++) {
        if (row.charAt(c) === '#') clip(target, 146 + c, 2 + r, 1, 1, p.cristo);
      }
    }

    // 5. Urca, Pao de Acucar e cabo do bondinho (1a vidraca).
    drawPeak(target, 44, 12, 7, p.near);
    drawPeak(target, 70, 13, 15, p.near);
    drawLine(target, 44, HORIZON - 7, 70, HORIZON - 15, '#3b3f51', 0.8);

    // 6. Predios do Rio na beira d'agua (com luzes fixas em cache).
    for (i = 0; i < BUILDINGS.length; i++) {
      var b = BUILDINGS[i];
      clip(target, b.u, HORIZON - b.h, b.w, b.h, p.city);
    }
    if (p.lights > 0) {
      var staticAlpha = p.lights >= 0.3 ? 0.8 : 0.55;
      for (i = 0; i < STATIC_LIGHTS.length; i++) {
        var sl = STATIC_LIGHTS[i];
        if (sl.threshold < p.lights) clip(target, sl.col, sl.row, 1, 1, '#e0af68', staticAlpha);
      }
    }

    // 7. Mar da baia de Guanabara (v 26..41) e reflexo do sol/lua.
    clip(target, 0, 26, WIN.w, 5, p.sea[0]);
    clip(target, 0, 31, WIN.w, 5, p.sea[1]);
    clip(target, 0, 36, WIN.w, 6, p.sea[2]);

    if (name === 'dusk') {
      for (i = 0; i < 5; i++) {
        clip(target, 180, 28 + i * 2, 6, 1, '#f7a35c', 0.45 - i * 0.08);
      }
    } else if (name === 'night') {
      for (i = 0; i < 5; i++) {
        clip(target, 331, 28 + i * 2, 2, 1, '#e6e1c5', 0.25 - i * 0.04);
      }
    }

    // 8. Ilha da Boa Viagem (plano medio) com a igreja branca no topo.
    for (u = 212; u <= 286; u++) {
      var islandTop;
      if (u <= 230) islandTop = Math.round(33 - (u - 212) * 12 / 18);
      else if (u <= 258) islandTop = Math.round(21 + (u - 230) / 28);
      else islandTop = Math.round(22 + (u - 258) * 9 / 28);
      clip(target, u, islandTop, 1, 34 - islandTop, p.island);
      if (u >= 214 && u <= 242) {
        var cliffBase = Math.max(islandTop, 32);
        clip(target, u, cliffBase, 1, 34 - cliffBase, p.cliff);
      }
    }

    // Igreja de Nossa Senhora da Boa Viagem e casinha a direita.
    clip(target, 235, 19, 10, 3, p.mac);
    clip(target, 235, 18, 10, 1, p.roof);
    clip(target, 236, 17, 2, 2, p.mac);
    var churchWin = p.lights > 0 ? '#e0af68' : p.rock;
    clip(target, 239, 20, 1, 1, churchWin);
    clip(target, 242, 20, 1, 1, churchWin);
    clip(target, 267, 22, 7, 2, p.mac);
    clip(target, 267, 21, 7, 1, p.roof);

    // 9. Penhasco do Mirante da Boa Viagem e o MAC (4a vidraca, primeiro plano).
    for (u = 298; u < WIN.w; u++) {
      var rockV = u < 312 ? Math.round(41 - (u - 298) * 8 / 14) : 33;
      var vegH = (u >= 300 && u <= 320) ? 4 : 3;
      var vegEnd = Math.min(WIN.h, rockV + vegH);
      clip(target, u, rockV, 1, vegEnd - rockV, p.rock);
      if (vegEnd < WIN.h) clip(target, u, vegEnd, 1, WIN.h - vegEnd, p.cliff);
    }

    // Taca / disco voador do MAC centrado em u 336 e rampa elevada a direita.
    clip(target, 323, 22, 26, 1, p.mac);
    clip(target, 316, 23, 40, 1, p.mac);
    clip(target, 317, 24, 38, 1, p.mac);
    clip(target, 319, 25, 34, 1, p.macBand);
    clip(target, 321, 26, 30, 1, p.macShade);
    clip(target, 324, 27, 24, 1, p.mac);
    clip(target, 328, 28, 16, 1, p.macShade);
    clip(target, 332, 29, 8, 3, p.mac);
    clip(target, 332, 29, 2, 3, p.macShade);
    clip(target, 320, 32, 32, 1, p.mac);
    clip(target, 318, 33, 36, 1, p.macShade);

    clip(target, 346, 29, 34, 1, p.mac);
    clip(target, 348, 30, 32, 1, p.macShade);
    clip(target, 347, 28, 33, 1, p.ramp);
    clip(target, 368, 30, 2, 3, p.macShade);
  }

  function drawLive(target, name, now, style) {
    if (style === 'none') return;
    if (style === 'space') { drawSpaceLive(target, now); return; }
    var p = PALETTES[name] || PALETTES.night;
    if (style === 'tokyo') { drawTokyoLive(target, name, now, p); return; }
    if (style === 'paris') { drawParisLive(target, name, now, p); return; }
    if (style === 'nyc') { drawNycLive(target, name, now, p); return; }
    if (style === 'cairo') { drawCairoLive(target, name, now, p); return; }
    var sec = now / 1000;
    var i;

    // 1. Nuvens passando devagar.
    for (i = 0; i < CLOUDS.length; i++) {
      var cl = CLOUDS[i];
      var cu = Math.round(WIN.w + 30 - ((sec * cl.speed + cl.offset) % (WIN.w + 60)));
      clip(target, cu, cl.v + 1, cl.w, 2, p.cloud, p.cloudA);
      clip(target, cu + 3, cl.v, cl.w - 8, 1, p.cloud, p.cloudA);
      clip(target, cu + 2, cl.v + 3, cl.w - 5, 1, p.cloud, p.cloudA);
    }

    // 2. Barca Rio-Niteroi cruzando a baia aberta (a esquerda da ilha).
    var t = sec % 360;
    var f = t < 180 ? t / 180 : 2 - t / 180;
    f = f * f * (3 - 2 * f);
    var fu = Math.round(16 + f * 180);
    var dir = t < 180 ? 1 : -1;
    var hull = name === 'night' ? '#8a8e9c' : '#d8d8d0';
    clip(target, fu, 35, 9, 2, hull);
    clip(target, fu, 36, 9, 1, '#3a4a6a');
    clip(target, fu + 2, 34, 5, 1, '#c8c8c0');
    clip(target, dir > 0 ? fu - 4 : fu + 9, 37, 4, 1, p.sparkle, 0.4);
    if (name === 'night' || name === 'dusk') {
      clip(target, fu + 3, 34, 1, 1, '#e0af68');
      clip(target, fu + 5, 34, 1, 1, '#e0af68');
    }

    // 3. Ondinhas brilhando no mar.
    for (i = 0; i < SPARKLES.length; i++) {
      var sp = SPARKLES[i];
      var phaseT = (now / 1600 + sp.phase) % 1;
      if (phaseT < 0.35) {
        clip(target, sp.u, sp.v, 2, 1, p.sparkle, p.sparkleA * (1 - phaseT / 0.35));
      }
    }

    // 4. Luzes piscando nos apartamentos dos predios do fundo (as fixas ficam em drawStatic).
    if (p.lights > 0) {
      var lightA = p.lights >= 0.3 ? 0.8 : 0.55;
      for (i = 0; i < BLINK_LIGHTS.length; i++) {
        var bl = BLINK_LIGHTS[i];
        if (bl.threshold >= p.lights) continue;
        if (((sec / bl.period + bl.offset) % 1) > 0.7) continue;
        clip(target, bl.col, bl.row, 1, 1, '#e0af68', lightA);
      }
    }
  }

  function drawFrame(target) {
    var frameColor = '#2a2e44';
    // Moldura externa (x 64..447, y 4..51).
    target.rect(64, 4, 384, 2, frameColor);
    target.rect(64, 50, 384, 2, frameColor);
    target.rect(64, 6, 2, 44, frameColor);
    target.rect(446, 6, 2, 44, frameColor);

    // 3 montantes verticais dividindo em 4 vidracas.
    target.rect(WIN.x + 95, WIN.y, 2, WIN.h, frameColor);
    target.rect(WIN.x + 190, WIN.y, 2, WIN.h, frameColor);
    target.rect(WIN.x + 285, WIN.y, 2, WIN.h, frameColor);

    // Peitoril da janela.
    target.rect(62, 52, 388, 3, '#414868');

    // Reflexo sutil no vidro.
    var panes = [66, 163, 258, 353];
    for (var i = 0; i < panes.length; i++) {
      target.rect(panes[i] + 3, 9, 1, 1, '#ffffff', 0.06);
      target.rect(panes[i] + 4, 8, 1, 1, '#ffffff', 0.06);
      target.rect(panes[i] + 5, 7, 1, 1, '#ffffff', 0.06);
    }
  }

  return {
    VIEWS: VIEWS,
    phase: phase,
    drawStatic: drawStatic,
    drawLive: drawLive,
    drawFrame: drawFrame,
    WINDOW: WIN
  };
}));
