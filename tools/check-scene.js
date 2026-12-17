'use strict';

// Confere as otimizacoes da cena (public/js/scene.js) para o iPad 2:
//   - paletteFor nao incrementa version quando chegam mesmos valores via JSON.parse;
//   - label() memoiza medidas de texto e ignora alvos vazios (measure === 0);
//   - halo() usa uma unica chave de cache;
//   - nextInterval() adapta a cadencia (1000 vazia, 33 andando/acomodando, 50 trabalhando, 100 esperando/sono);
//   - this.palettes limpa o ator quando ele termina de sair.
// Uso: node tools/check-scene.js

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var ROOT = path.join(__dirname, '..');
var art = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'office-art.json'), 'utf8'));
var Scene = require(path.join(ROOT, 'public', 'js', 'scene')).Scene;
var View = require(path.join(ROOT, 'public', 'js', 'view'));
var sessions = require(path.join(ROOT, 'lib', 'sessions'));

var T0 = 1798000000000;

function makeTarget() {
  var keys = [];
  var measures = 0;
  return {
    get measures() { return measures; },
    resetCounts: function () { keys = []; measures = 0; },
    getKeys: function () { return keys.slice(); },
    rect: function () {},
    grid: function (grid, x, y, palette, key) { keys.push(key); },
    layer: function (key, w, h, draw) { draw(this); },
    speckle: function () {},
    text: function () {},
    measure: function (str, sizeCells) {
      measures++;
      return str.length * (sizeCells || 6.5) * 0.62;
    }
  };
}

function makeFact(extra) {
  return Object.assign({
    id: 'qoder:scene-1',
    agent: 'qoder',
    label: 'Conversa de Teste Longa para Quebrar Linha',
    folder: 'pasta',
    state: 'working',
    kind: 'talk',
    updatedAt: T0,
    tokens: 1
  }, extra);
}

// 1. paletteFor mantem version quando valores sao iguais (novo objeto JSON)
(function () {
  var scene = new Scene(art);
  var s1 = sessions.make(art, makeFact());
  var p1 = scene.paletteFor(s1);
  var clonedSlots = JSON.parse(JSON.stringify(s1.slots));
  var s2 = Object.assign({}, s1, { slots: clonedSlots });
  var p2 = scene.paletteFor(s2);
  assert.strictEqual(p2.version, p1.version, 'paletteFor incrementou version com slots iguais');

  var changedSlots = JSON.parse(JSON.stringify(s1.slots));
  var firstKey = Object.keys(changedSlots)[0];
  changedSlots[firstKey] = changedSlots[firstKey] === '#ffffff' ? '#000000' : '#ffffff';
  var s3 = Object.assign({}, s1, { slots: changedSlots });
  var p3 = scene.paletteFor(s3);
  assert.strictEqual(p3.version, p1.version + 1, 'paletteFor nao incrementou quando valor mudou');
  console.log('ok  paletteFor preserva version entre mensagens com mesmos slots');
})();

// 2. label() memoiza texto e nao e envenenado por alvo blank (measure === 0)
(function () {
  var scene = new Scene(art);
  var blank = { measure: function () { return 0; }, text: function () {} };
  scene.label(blank, 46, 133, 'Nome Longo Para Testar Cache');

  var target = makeTarget();
  scene.label(target, 46, 133, 'Nome Longo Para Testar Cache');
  assert.ok(target.measures > 10, 'primeira chamada real precisa medir os cortes');

  target.resetCounts();
  scene.label(target, 46, 133, 'Nome Longo Para Testar Cache');
  assert.strictEqual(target.measures, 1, 'segunda chamada deve fazer apenas a sonda de fonte');
  console.log('ok  label memoiza layout de texto sem envenenar com blank');
})();

// 3. halo() usa uma unica chave de cache para os 4 deslocamentos
(function () {
  var scene = new Scene(art);
  var target = makeTarget();
  var body = scene.dressed('seated', 0, Object.keys(art.hairstyles)[0]);
  scene.halo(target, body, 30, 68, 'seated:bun');
  var used = target.getKeys();
  assert.strictEqual(used.length, 4, 'halo deve desenhar 4 deslocamentos');
  var unique = {};
  used.forEach(function (k) { unique[k] = true; });
  assert.deepStrictEqual(Object.keys(unique), ['halo:seated:bun'],
    'halo deve compartilhar uma unica chave de cache');
  console.log('ok  halo compartilha uma unica chave de cache');
})();

// 4. nextInterval() adapta a cadencia conforme estado da sala
(function () {
  var scene = new Scene(art);
  assert.strictEqual(scene.nextInterval(T0), 1000, 'sala vazia -> 1000 ms (a vista continua viva)');

  var target = makeTarget();
  var sWorking = sessions.make(art, makeFact({ state: 'working' }));
  scene.draw(target, [sWorking], T0);
  // Acabou de entrar (entering) -> 33 ms
  assert.strictEqual(scene.nextInterval(T0), 33, 'entrando -> 33 ms');

  // Avanca ate sentar, acomodar e trabalhar sentado -> 50 ms
  for (var t = 50; t <= 7000; t += 50) scene.draw(target, [sWorking], T0 + t);
  assert.strictEqual(scene.nextInterval(T0 + 7000), 50, 'trabalhando sentado -> 50 ms');

  // Muda para attention e espera o brilho apagar -> 100 ms
  var sWait = sessions.make(art, makeFact({ state: 'attention', updatedAt: T0 + 7125 }));
  for (var w = 7125; w <= 8000; w += 125) scene.draw(target, [sWait], T0 + w);
  assert.strictEqual(scene.nextInterval(T0 + 8000), 100, 'esperando sentado -> 100 ms');

  // Idle cochilando (>= 15 s) -> 100 ms
  var sIdle = sessions.make(art, makeFact({ state: 'idle', updatedAt: T0 + 7125 }));
  scene.draw(target, [sIdle], T0 + 7125);
  assert.strictEqual(scene.nextInterval(T0 + 28000), 100, 'cochilando -> 100 ms');
  console.log('ok  nextInterval adapta cadencia para vazia/ativa/esperando');
})();

// 5. Limpeza de this.palettes quando o ator termina de sair
(function () {
  var scene = new Scene(art);
  var target = makeTarget();
  var s1 = sessions.make(art, makeFact({ id: 'qoder:saindo' }));
  scene.draw(target, [s1], T0);
  assert.ok(scene.palettes['qoder:saindo'], 'paleta criada ao desenhar');

  var empty = [];
  for (var t = 125; t <= 8000; t += 125) scene.draw(target, empty, T0 + t);
  assert.strictEqual(scene.palettes['qoder:saindo'], undefined,
    'paleta deveria ser removida apos ator sair pela borda');
  console.log('ok  palettes limpa sessoes que sairam da sala');
})();

// 6. Brilho do monitor acende sentado trabalhando e apaga parado
(function () {
  var scene = new Scene(art);
  var base = makeTarget();
  var rects = [];
  var target = {
    rect: function (x, y, w, h, color, alpha) {
      rects.push({ y: y, w: w, color: color, alpha: alpha === undefined ? 1 : alpha });
    },
    grid: base.grid,
    layer: function (key, w, h, draw) { draw(this); },
    speckle: base.speckle,
    text: base.text,
    measure: base.measure
  };

  var sWork = sessions.make(art, makeFact({ state: 'working' }));
  for (var t = 0; t <= 7000; t += 125) {
    rects = [];
    scene.draw(target, [sWork], T0 + t);
  }
  assert.strictEqual(scene.desks[0].glow, 1, 'glow deveria chegar a 1 trabalhando sentado');
  assert.ok(rects.some(function (r) {
    return r.color === '#7aa2f7' && r.y > 56 && r.w >= 18 && r.alpha > 0 && r.alpha <= 0.7;
  }), 'esperava rect azul suave do brilho do monitor');

  var sIdle = sessions.make(art, makeFact({ state: 'idle', updatedAt: T0 + 7125 }));
  for (var u = 7125; u <= 8000; u += 125) {
    rects = [];
    scene.draw(target, [sIdle], T0 + u);
  }
  assert.strictEqual(scene.desks[0].glow, 0, 'glow deveria apagar para 0 quando parado');
  assert.ok(!rects.some(function (r) { return r.color === '#7aa2f7' && r.y > 56 && r.w >= 18; }),
    'nao deveria desenhar rect de brilho depois de apagar');
  console.log('ok  brilho do monitor acende trabalhando e apaga parado');
})();

// 7. Vista panoramica de Niteroi: fases do dia, limites da janela e luzes
(function () {
  assert.strictEqual(View.phase(new Date(2026, 11, 15, 3, 0).getTime()), 'night');
  assert.strictEqual(View.phase(new Date(2026, 11, 15, 6, 0).getTime()), 'dawn');
  assert.strictEqual(View.phase(new Date(2026, 11, 15, 12, 0).getTime()), 'day');
  assert.strictEqual(View.phase(new Date(2026, 11, 15, 18, 0).getTime()), 'dusk');
  assert.strictEqual(View.phase(new Date(2026, 11, 15, 20, 0).getTime()), 'night');

  var phases = ['night', 'dawn', 'day', 'dusk'];
  var dayLights = 0;
  var nightLights = 0;
  var nightStaticLights = 0;

  phases.forEach(function (ph) {
    var rects = [];
    var staticRects = [];
    var tStatic = {
      rect: function (x, y, w, h, color, alpha) {
        var r = { x: x, y: y, w: w, h: h, color: color, alpha: alpha };
        rects.push(r);
        staticRects.push(r);
      }
    };
    var tLive = {
      rect: function (x, y, w, h, color, alpha) {
        rects.push({ x: x, y: y, w: w, h: h, color: color, alpha: alpha });
      }
    };

    View.drawStatic(tStatic, ph);
    View.drawLive(tLive, ph, T0);
    View.drawFrame(tStatic);

    assert.ok(rects.length > 0, 'vista vazia na fase ' + ph);
    rects.forEach(function (r) {
      assert.ok(r.x >= 62 && r.x + r.w <= 450 && r.y >= 4 && r.y + r.h <= 56,
        'rect fora da janela na fase ' + ph + ': ' + JSON.stringify(r));
    });

    var isLight = function (r) { return r.color === '#e0af68' && r.w === 1 && r.h === 1; };
    var lights = rects.filter(isLight).length;
    if (ph === 'day') dayLights = lights;
    if (ph === 'night') {
      nightLights = lights;
      nightStaticLights = staticRects.filter(isLight).length;
    }
  });

  assert.strictEqual(dayLights, 0, 'nao deve haver luzes acesas de dia');
  assert.ok(nightLights > 10, 'esperava > 10 luzes nos predios a noite, veio ' + nightLights);
  assert.ok(nightStaticLights > 10, 'esperava luzes fixas em drawStatic para cache, veio ' + nightStaticLights);

  // Todas as 7 vistas nas 4 fases respeitam os limites da janela, e tokyo/paris/nyc acendem luzes a noite.
  ['niteroi', 'tokyo', 'paris', 'nyc', 'cairo', 'space', 'none'].forEach(function (style) {
    var sDayLights = 0;
    var sNightStaticLights = 0;
    ['night', 'dawn', 'day', 'dusk'].forEach(function (ph) {
      var allRects = [];
      var stRects = [];
      var tSt = { rect: function (x, y, w, h, color) { var r = { x: x, y: y, w: w, h: h, color: color }; allRects.push(r); stRects.push(r); } };
      var tLv = { rect: function (x, y, w, h, color) { allRects.push({ x: x, y: y, w: w, h: h, color: color }); } };
      View.drawStatic(tSt, ph, style);
      View.drawLive(tLv, ph, T0, style);
      if (style === 'none') {
        assert.strictEqual(allRects.length, 0, 'none nao deveria desenhar na fase ' + ph);
      } else {
        assert.ok(allRects.length > 0, 'vista ' + style + ' vazia na fase ' + ph);
        allRects.forEach(function (r) {
          assert.ok(r.x >= 62 && r.x + r.w <= 450 && r.y >= 4 && r.y + r.h <= 56,
            'vista ' + style + ' fora da janela na fase ' + ph + ': ' + JSON.stringify(r));
        });
      }
      var isL = function (r) { return r.color === '#e0af68' && r.w === 1 && r.h === 1; };
      if (ph === 'day') sDayLights = allRects.filter(isL).length;
      if (ph === 'night') sNightStaticLights = stRects.filter(isL).length;
    });
    if (style === 'tokyo' || style === 'paris' || style === 'nyc') {
      assert.strictEqual(sDayLights, 0, style + ' nao deve acender luzes de dia');
      assert.ok(sNightStaticLights > 5, style + ' deveria acender > 5 luzes fixas a noite, veio ' + sNightStaticLights);
    }
  });
  console.log('ok  vista: fases do dia e desenho sem erro (7 vistas)');
})();

// 8. Animacoes fluidas: settle, tokenPop, passeio continuo e relogio de parede
(function () {
  var scene = new Scene(art);
  var target = makeTarget();
  var s1 = sessions.make(art, makeFact({ state: 'working', tokens: 1 }));
  var now = T0;
  scene.draw(target, [s1], now);
  while (scene.desks[0].mode !== 'seated' && now < T0 + 10000) {
    now += 33;
    scene.draw(target, [s1], now);
  }
  assert.strictEqual(scene.desks[0].mode, 'seated', 'ator deveria sentar na mesa');
  assert.ok(scene.desks[0].settle > 0, 'settle deveria acionar ao sentar');
  for (var i = 0; i < 10; i++) {
    now += 33;
    scene.draw(target, [s1], now);
  }
  assert.strictEqual(scene.desks[0].settle, 0, 'settle deveria zerar apos ~300 ms');

  var s2 = sessions.make(art, makeFact({ state: 'working', tokens: 2, updatedAt: now + 33 }));
  now += 33;
  scene.draw(target, [s2], now);
  assert.strictEqual(scene.desks[0].tokenPop, 1, 'tokenPop deveria disparar ao ganhar token');
  for (var j = 0; j < 16; j++) {
    now += 33;
    scene.draw(target, [s2], now);
  }
  assert.strictEqual(scene.desks[0].tokenPop, 0, 'tokenPop deveria zerar apos ~500 ms');

  scene.idleMs = 1000;
  var sIdle = sessions.make(art, makeFact({ state: 'idle', tokens: 2, updatedAt: now }));
  scene.draw(target, [sIdle], now);
  now += 1100;
  scene.draw(target, [sIdle], now);
  assert.strictEqual(scene.desks[0].mode, 'wandering', 'deveria levantar e passear apos idleMs');
  var validSpots = ['coffee', 'water', 'window_left', 'window_center', 'sofa', 'bookshelf', 'coat_rack', 'aisle_mid'];
  assert.ok(typeof scene.desks[0].spotName === 'string' && validSpots.indexOf(scene.desks[0].spotName) !== -1,
    'spotName deve estar em WANDER_SPOTS: ' + scene.desks[0].spotName);
  while (scene.desks[0].pauseUntil === 0 && now < T0 + 30000) {
    now += 100;
    scene.draw(target, [sIdle], now);
  }
  assert.ok(scene.desks[0].pauseUntil > now && !scene.desks[0].moving,
    'deveria pausar ao chegar ao primeiro destino do passeio');
  var firstGoalX = scene.desks[0].goalX;
  var firstGoalFeet = scene.desks[0].goalFeet;
  now = scene.desks[0].pauseUntil + 50;
  scene.draw(target, [sIdle], now);
  assert.ok(scene.desks[0].moving &&
    (scene.desks[0].goalX !== firstGoalX || scene.desks[0].goalFeet !== firstGoalFeet),
    'deveria sortear novo destino e voltar a andar apos a pausa');

  var clockRects = [];
  scene.wallClock({
    rect: function (x, y, w, h, color) {
      clockRects.push({ x: x, y: y, w: w, h: h, color: color });
    }
  }, T0);
  assert.ok(clockRects.length > 5, 'relogio de parede deve desenhar os ponteiros');
  clockRects.forEach(function (r) {
    assert.ok(r.x >= 32 && r.x + r.w <= 60 && r.y >= 8 && r.y + r.h <= 36,
      'ponteiro fora do mostrador: ' + JSON.stringify(r));
  });
  console.log('ok  animacoes fluidas: passeio, settle, tokenPop e relogio');
})();

// 9. Estudio completo: mesas fixas vazias, puxar cadeira, sub e sup
(function () {
  var scene = new Scene(art);
  var target = makeTarget();
  scene.draw(target, [], T0);
  var emptyKeys = target.getKeys();
  assert.strictEqual(emptyKeys.filter(function (k) { return k === 'desk'; }).length, 12,
    'sala vazia deve desenhar as 12 mesas fixas');
  assert.strictEqual(emptyKeys.filter(function (k) { return k === 'desk_chair'; }).length, 12,
    'sala vazia deve desenhar as 12 cadeiras encostadas');

  var now = T0;
  var s1 = sessions.make(art, makeFact({ state: 'working', tokens: 1 }));
  var sawPull = false;
  scene.draw(target, [s1], now);
  while (scene.desks[0].mode !== 'seated' && now < T0 + 15000) {
    if (scene.desks[0].mode === 'pulling') sawPull = true;
    now += 33;
    scene.draw(target, [s1], now);
  }
  assert.ok(sawPull, 'esperava o modo pulling ao chegar na mesa');
  assert.strictEqual(scene.desks[0].mode, 'seated');

  // Subagente entra empurrando cadeira e senta ao lado da mesa
  var sSub = sessions.make(art, makeFact({ state: 'working', helper: 'sub', updatedAt: now }));
  scene.draw(target, [sSub], now);
  assert.ok(scene.desks[0].visitor && scene.desks[0].visitor.kind === 'sub', 'visitor sub deveria entrar');
  while (scene.desks[0].visitor.mode !== 'active' && now < T0 + 30000) {
    now += 33;
    scene.draw(target, [sSub], now);
  }
  assert.strictEqual(scene.desks[0].visitor.mode, 'active', 'sub deveria sentar ao lado da mesa');

  // Supervisor de terno entra e confere atras da mesa
  var sSup = sessions.make(art, makeFact({ state: 'working', helper: 'sup', updatedAt: now + 33 }));
  now += 33;
  scene.draw(target, [sSup], now);
  assert.strictEqual(scene.desks[0].visitor.mode, 'leaving', 'sub deveria sair ao trocar para sup');
  while (scene.desks[0].visitor && scene.desks[0].visitor.mode === 'leaving' && now < T0 + 45000) {
    now += 33;
    scene.draw(target, [sSup], now);
  }
  assert.ok(scene.desks[0].visitor && scene.desks[0].visitor.kind === 'sup', 'sup deveria entrar pela porta');
  while (scene.desks[0].visitor.mode !== 'active' && now < T0 + 60000) {
    now += 33;
    scene.draw(target, [sSup], now);
  }
  assert.strictEqual(scene.desks[0].visitor.mode, 'active', 'sup deveria ficar ativo conferindo a mesa');
  console.log('ok  estudio: mesas fixas, puxar cadeira, sub e sup');
})();

// 9b. Plaquinha do helper com contagem: 'sub x3' quando a mesa tem 3 helpers
(function () {
  var scene = new Scene(art);
  var rects = [];
  var texts = [];
  var target = {
    rect: function (x, y, w, h) { rects.push({ x: x, y: y, w: w, h: h }); },
    grid: function () {}, layer: function (key, w, h, draw) { draw(this); },
    speckle: function () {}, measure: function () { return 0; },
    text: function (cx, y, str, color, maxCells) { texts.push({ str: str, max: maxCells }); }
  };
  var v = { kind: 'sub' };

  var one = sessions.make(art, makeFact({ state: 'working', helpers: [{ kind: 'sub' }] }));
  scene.visitorBadge(target, { desk: 0, session: one }, v);
  assert.strictEqual(texts[0].str, 'sub', 'um helper: plaquinha simples');
  assert.strictEqual(rects[0].w, 14, 'um helper: largura da plaquinha');

  var three = sessions.make(art, makeFact({ state: 'working', helpers: [{ kind: 'sub' },
    { kind: 'sub' }, { kind: 'sub' }] }));
  scene.visitorBadge(target, { desk: 0, session: three }, v);
  assert.strictEqual(texts[1].str, 'sub x3', 'tres helpers: plaquinha com contagem');
  assert.strictEqual(rects[3].w, 24, 'tres helpers: plaquinha mais larga');
  // A plaquinha larga nao pode invadir a mesa seguinte (que comeca em dx + 90).
  assert.ok(rects[3].x + rects[3].w <= 132 + 90, 'plaquinha invade a mesa seguinte');
  console.log('ok  plaquinha do helper mostra a contagem (sub x3) sem invadir a mesa vizinha');
})();

// 10. Bolinha azul "respondeu" vs ambar "! esperando voce"
(function () {
  var scene = new Scene(art);
  var base = makeTarget();
  var rects = [];
  var keys = [];
  var target = {
    rect: function (x, y, w, h, color, alpha) {
      rects.push({ x: x, y: y, w: w, h: h, color: color, alpha: alpha });
    },
    grid: function (grid, x, y, palette, key) { keys.push(key); },
    layer: function (key, w, h, draw) { draw(this); },
    speckle: base.speckle,
    text: base.text,
    measure: base.measure
  };

  var now = T0;
  var sAtt = sessions.make(art, makeFact({ id: 'qoder:att', state: 'attention' }));
  scene.draw(target, [sAtt], now);
  while (scene.desks[0].mode !== 'seated' && now < T0 + 15000) {
    now += 33;
    scene.draw(target, [sAtt], now);
  }
  rects = [];
  keys = [];
  scene.draw(target, [sAtt], now + 33);
  assert.ok(!keys.some(function (k) { return k.indexOf('halo:') === 0; }),
    'attention nao deve desenhar halo ambar no boneco');
  assert.ok(rects.some(function (r) { return r.color === '#7aa2f7' && r.w === 4 && r.h === 4; }),
    'attention deve desenhar bolinha azul 4x4 no balao');

  var sNotif = sessions.make(art, makeFact({ id: 'qoder:att', state: 'notification', updatedAt: now + 66 }));
  rects = [];
  keys = [];
  scene.draw(target, [sNotif], now + 66);
  assert.ok(keys.some(function (k) { return k.indexOf('halo:') === 0; }),
    'notification deve desenhar halo ambar no boneco');
  console.log('ok  attention mostra bolinha azul sem halo; notification mantem ambar');
})();

// 11. Dois bonecos nao andam um em cima do outro: faixa do corredor, fila na
// porta, ordem de desenho (quem esta na frente por ultimo) e passeio que desvia
(function () {
  var scene = new Scene(art);
  var target = makeTarget();
  var s1 = sessions.make(art, makeFact({ id: 'qoder:anda-1', state: 'idle' }));
  var s2 = sessions.make(art, makeFact({ id: 'qoder:anda-2', state: 'idle' }));
  var list = [s1, s2];
  var now = T0;
  scene.draw(target, list, now);
  var a = scene.desks[0];
  var b = scene.desks[1];
  assert.ok(a && b, 'os dois bonecos deveriam ter mesa');
  assert.notStrictEqual(a.lane, b.lane, 'quem entra junto deveria pegar faixas diferentes do corredor');
  assert.ok(Math.abs(a.x - b.x) >= 40, 'quem entra com outro na porta comeca mais para fora da tela');

  // Passeio longo: ninguem atravessa mesa fora da faixa da propria fileira,
  // mesmo andando pelas duas faixas do corredor.
  scene.idleMs = 500;
  var bad = 0;
  var t = now;
  for (var step = 0; step < 6000; step++) {
    t += 33;
    scene.draw(target, list, t);
    [a, b].forEach(function (w) {
      var dy = 112 + Math.floor(w.desk / 4) * 100;
      var overIsland = (w.x + 32 > 132 && w.x < 278) || (w.x + 32 > 326 && w.x < 472);
      if (overIsland && (w.feet < dy - 12 || w.feet > dy + 12)) bad++;
    });
  }
  assert.strictEqual(bad, 0, 'boneco em cima de mesa fora da faixa da propria fileira: ' + bad + ' quadros');
  console.log('ok  faixas do corredor: dois bonecos nao se empilham e ninguem atravessa mesa');

  // Quem esta mais perto (pes mais embaixo) e desenhado por ultimo.
  var order = [];
  var t2 = {
    rect: function () {},
    speckle: function () {},
    text: function () {},
    measure: function () { return 10; },
    layer: function (key, w, h, draw) { draw(this); },
    grid: function (grid, x, y, palette, key) { order.push(key); }
  };
  var scene2 = new Scene(art);
  scene2.idleMs = 1;
  var sa = sessions.make(art, makeFact({ id: 'qoder:fundo', state: 'idle' }));
  var sb = sessions.make(art, makeFact({ id: 'qoder:frente', state: 'idle' }));
  var list2 = [sa, sb];
  scene2.draw(t2, list2, T0);
  var back = scene2.desks[0].id === 'qoder:fundo' ? scene2.desks[0] : scene2.desks[1];
  var front = scene2.desks[0].id === 'qoder:frente' ? scene2.desks[0] : scene2.desks[1];
  [back, front].forEach(function (w, i) {
    w.mode = 'wandering';
    w.x = 279;
    w.feet = 200 + i * 10;
    w.goalX = w.x;
    w.goalFeet = w.feet;
    w.waypoints = [];
    w.pauseUntil = T0 + 100000;
  });
  order = [];
  scene2.draw(t2, list2, T0 + 1000);
  var iBack = -1;
  var iFront = -1;
  order.forEach(function (key, i) {
    if (iBack < 0 && key.indexOf('qoder:fundo:') === 0) iBack = i;
    if (iFront < 0 && key.indexOf('qoder:frente:') === 0) iFront = i;
  });
  assert.ok(iBack >= 0 && iFront >= 0, 'os dois bonecos parado no corredor deveriam ser desenhados');
  assert.ok(iBack < iFront, 'quem esta atras (pes mais em cima) tem de ser desenhado antes de quem esta na frente');
  console.log('ok  ordem de desenho: quem esta na frente e desenhado por ultimo');

  // O passeio nao escolhe um lugar em cima de quem esta parado.
  var scene3 = new Scene(art);
  var t3 = makeTarget();
  var sc = sessions.make(art, makeFact({ id: 'qoder:passeia', state: 'idle' }));
  var sd = sessions.make(art, makeFact({ id: 'qoder:parado', state: 'idle' }));
  var list3 = [sc, sd];
  scene3.draw(t3, list3, T0);
  var walker = scene3.desks[0];
  var parked = scene3.desks[1];
  parked.mode = 'wandering';
  parked.x = 279;
  parked.feet = 200;
  parked.goalX = 279;
  parked.goalFeet = 200;
  parked.waypoints = [];
  parked.pauseUntil = T0 + 100000;
  walker.x = 279;
  walker.feet = 260;
  walker.goalX = 279;
  walker.goalFeet = 260;
  walker.waypoints = [];
  scene3.wander(walker);
  var tail = walker.waypoints.length ? walker.waypoints[walker.waypoints.length - 1]
    : { x: walker.goalX, feet: walker.goalFeet };
  var gap = Math.sqrt(Math.pow(tail.x - parked.x, 2) + Math.pow(tail.feet - parked.feet, 2));
  assert.ok(gap > 40, 'passeio escolheu lugar em cima de quem esta parado (distancia ' + gap.toFixed(1) + ')');
  console.log('ok  passeio desvia de quem esta parado (destino a ' + gap.toFixed(0) + ' celulas)');
})();

// 10. Configuracoes dinamicas (tema, janela space/none, tokens/baloes, nightDim)
(function () {
  var scene = new Scene(art);
  var drawn = [];
  var target = {
    rect: function (x, y, w, h, color, alpha) {
      drawn.push({ x: x, y: y, w: w, h: h, color: color, alpha: alpha });
    },
    grid: function () {},
    layer: function (key, w, h, draw) { draw(this); },
    speckle: function () {},
    text: function () {},
    measure: function (str, s) { return str.length * (s || 6.5) * 0.6; }
  };

  scene.setConfig({
    theme: 'midnight',
    windowView: 'space',
    showTokens: false,
    showBalloons: false,
    nightDim: true,
    nightDimStart: 0,
    nightDimEnd: 23
  });
  var s = sessions.make(art, makeFact({ id: 'qoder:cfg', state: 'working', tokens: 20 }));
  scene.draw(target, [s], T0);
  var hasDim = drawn.some(function (r) {
    return r.x === 0 && r.y === 0 && r.w === 512 && r.h === 384 && r.color === '#000000';
  });
  assert.ok(hasDim, 'nightDim deveria desenhar camada escura sobre a sala');

  var spaceRects = [];
  var tSpace = { rect: function (x, y, w, h, color) { spaceRects.push({ x: x, y: y, w: w, h: h, color: color }); } };
  View.drawStatic(tSpace, 'night', 'space');
  View.drawLive(tSpace, 'night', T0, 'space');
  assert.ok(spaceRects.length > 20, 'vista space nao desenhou');
  spaceRects.forEach(function (r) {
    assert.ok(r.x >= 62 && r.x + r.w <= 450 && r.y >= 4 && r.y + r.h <= 56,
      'vista space desenhou fora da janela');
  });

  var noneRects = [];
  var tNone = { rect: function () { noneRects.push(1); } };
  View.drawStatic(tNone, 'night', 'none');
  View.drawLive(tNone, 'night', T0, 'none');
  assert.strictEqual(noneRects.length, 0, 'vista none nao deve desenhar janela');

  scene.setConfig({ windowView: 'paris' });
  assert.strictEqual(scene.config.windowView, 'paris', 'setConfig deve aplicar windowView paris');
  scene.setConfig({ windowView: 'invalida' });
  assert.strictEqual(scene.config.windowView, 'paris', 'windowView invalido nao pode sobrescrever');
  console.log('ok  configuracoes dinamicas: tema, vista space/none/paris e nightDim validados');
})();

// 11. Traducao de baloes (translateDoing)
(function () {
  var s = new Scene(art);
  s.setConfig({ lang: 'en' });
  assert.strictEqual(s.translateDoing('respondeu'), 'replied');
  assert.strictEqual(s.translateDoing('esperando você'), 'waiting for you');
  assert.strictEqual(s.translateDoing('subtarefa'), 'subtask');
  assert.strictEqual(s.translateDoing('custom'), 'custom');

  s.setConfig({ lang: 'es' });
  assert.strictEqual(s.translateDoing('respondeu'), 'respondió');
  assert.strictEqual(s.translateDoing('subtarefa'), 'subtarea');

  s.setConfig({ lang: 'invalido' });
  assert.strictEqual(s.translateDoing('respondeu'), 'respondió');

  s.setConfig({ lang: 'pt-BR' });
  assert.strictEqual(s.translateDoing('respondeu'), 'respondeu');
  console.log('ok  traducao de baloes: pt-BR, en, es e fallback validados');

  s.setConfig({ lang: 'en' });
  assert.strictEqual(s.translateLabel('teste 1'), 'test 1');
  assert.strictEqual(s.translateLabel('conversa abc12345'), 'chat abc12345');
  assert.strictEqual(s.translateLabel('Escritorio Pixel'), 'Escritorio Pixel');

  s.setConfig({ lang: 'es' });
  assert.strictEqual(s.translateLabel('teste 1'), 'prueba 1');
  assert.strictEqual(s.translateLabel('conversa abc12345'), 'chat abc12345');
  assert.strictEqual(s.translateLabel('Escritorio Pixel'), 'Escritorio Pixel');

  s.setConfig({ lang: 'pt-BR' });
  assert.strictEqual(s.translateLabel('teste 1'), 'teste 1');
  console.log('ok  traducao de labels: teste, conversa e nome real validados');
})();

console.log('\nok: cena otimizada e cache validado.');
