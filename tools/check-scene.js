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
var Compose = require(path.join(ROOT, 'public', 'js', 'compose'));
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

// O corpo daquele tipo na mesa: cada mesa tem no maximo um 'sub' e um 'sup'.
function vis(actor, kind) {
  if (!actor || !actor.visitors) return null;
  for (var i = 0; i < actor.visitors.length; i++) {
    if (actor.visitors[i].kind === kind) return actor.visitors[i];
  }
  return null;
}

// Ultima linha do tronco que ainda e camisa no miolo (colunas 10..21). A pack nao
// desenha coxa em pose sentada, entao e dai que o bloco de perna tem de comecar;
// comecar abaixo deixa buraco entre a cintura e o joelho.
function hemRow(grid) {
  for (var r = grid.h - 1; r >= 0; r--) {
    var mid = 0;
    for (var c = 10; c <= 21 && c < grid.w; c++) if (grid.cells[r * grid.w + c] >= 0) mid++;
    if (mid >= 6) return r;
  }
  return -1;
}

function findPut(puts, needle) {
  for (var i = 0; i < puts.length; i++) if (puts[i].key.indexOf(needle) !== -1) return puts[i];
  return null;
}

// O bloco de perna tem de emendar na camisa: comeca em camisa (nao em calca) e nao
// deixa linha vazia entre a barra do tronco e o topo dele.
function assertLegJoin(legs, body, label) {
  assert.ok(legs && body, label + ': a cena tem de desenhar tronco e bloco de perna');
  var hem = body.y + hemRow(body.grid);
  assert.ok(legs.y - hem <= 1,
    label + ': sobra linha vazia entre a cintura e a perna (hem ' + hem + ', perna ' + legs.y + ')');
  assert.ok(legs.y - hem >= -2,
    label + ': a perna engole a cintura (hem ' + hem + ', perna ' + legs.y + ')');
  var shirt = 0;
  for (var r = 0; r < 3 && r < legs.grid.h; r++) {
    for (var c = 0; c < legs.grid.w; c++) if (legs.grid.cells[r * legs.grid.w + c] === 11) shirt++;
  }
  assert.ok(shirt >= 12, label + ': as tres primeiras linhas do bloco tem de ser camisa, veio ' + shirt);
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
  assert.ok(vis(scene.desks[0], 'sub'), 'visitor sub deveria entrar');
  while (vis(scene.desks[0], 'sub').mode !== 'active' && now < T0 + 30000) {
    now += 33;
    scene.draw(target, [sSub], now);
  }
  assert.strictEqual(vis(scene.desks[0], 'sub').mode, 'active', 'sub deveria sentar ao lado da mesa');

  // Supervisor de terno entra e confere atras da mesa
  var sSup = sessions.make(art, makeFact({ state: 'working', helper: 'sup', updatedAt: now + 33 }));
  now += 33;
  scene.draw(target, [sSup], now);
  assert.strictEqual(vis(scene.desks[0], 'sub').mode, 'leaving', 'sub deveria sair ao trocar para sup');
  while (vis(scene.desks[0], 'sub') && vis(scene.desks[0], 'sub').mode === 'leaving' &&
         now < T0 + 45000) {
    now += 33;
    scene.draw(target, [sSup], now);
  }
  assert.ok(vis(scene.desks[0], 'sup'), 'sup deveria entrar pela porta');
  assert.strictEqual(vis(scene.desks[0], 'sub'), null, 'sub saiu e liberou o lugar dele');
  while (vis(scene.desks[0], 'sup').mode !== 'active' && now < T0 + 60000) {
    now += 33;
    scene.draw(target, [sSup], now);
  }
  assert.strictEqual(vis(scene.desks[0], 'sup').mode, 'active', 'sup deveria ficar ativo conferindo a mesa');
  console.log('ok  estudio: mesas fixas, puxar cadeira, sub e sup');
})();

// 9a2. Sub E sup na mesma mesa: os dois corpos, cada um no seu lugar, sem um
// esperar o outro. Era o defeito — a mesa so tinha um slot de visitante.
(function () {
  var scene = new Scene(art);
  var target = makeTarget();
  var now = T0;
  var dois = sessions.make(art, makeFact({ state: 'working', updatedAt: now,
    helpers: [{ kind: 'sub', call: 'a' }, { kind: 'sup', call: 'b' }] }));
  scene.draw(target, [dois], now);
  while (scene.desks[0].mode !== 'seated' && now < T0 + 15000) {
    now += 33;
    scene.draw(target, [dois], now);
  }
  assert.strictEqual(scene.desks[0].mode, 'seated', 'premissa: o dono sentou');
  // O corpo so e chamado no quadro depois de ele estar sentado (o passo do visitante
  // roda antes da cadeira encostar), entao da mais alguns quadros.
  var sub = null, sup = null;
  for (var gi = 0; gi < 10 && !(sub && sup); gi++) {
    now += 33;
    scene.draw(target, [dois], now);
    sub = vis(scene.desks[0], 'sub');
    sup = vis(scene.desks[0], 'sup');
  }
  assert.ok(sub && sup, 'mesa com sub e sup tem de ter os dois corpos');
  assert.strictEqual(scene.desks[0].visitors.length, 2, 'dois corpos, nao mais que isso');
  while ((sub.mode !== 'active' || sup.mode !== 'active') && now < T0 + 60000) {
    now += 33;
    scene.draw(target, [dois], now);
  }
  assert.strictEqual(sub.mode, 'active', 'sub sentado');
  assert.strictEqual(sup.mode, 'active', 'sup em pe ao mesmo tempo');
  assert.strictEqual(sub.x, 132 + 32, 'sub no passo certo para o pe sentar na mesma coluna');
  assert.strictEqual(sub.feet, 112 + 8 + 25, 'pes do sub na linha do chao da mesa');
  assert.strictEqual(sup.x, 132 - 20, 'sup de pe na quina oeste, ao lado da mesa');
  assert.strictEqual(sup.feet, 112 + 8 - 4, 'sup com os pes quatro linhas na frente do tampo');

  // O lugar e medido no quadro real, nao na constante. Ele tem de ficar a oeste de tudo que
  // existe no tampo (teclado, pilha de tokens, corpo do sub), entrar no maximo onze colunas
  // na mesa — o resto do corpo e chao —, nao empilhar a cabeca com a do dono e, o principal,
  // nao ficar embaixo do balao de estado: o balao sai DEPOIS do corpo dele no passe da mesa,
  // entao cabeca sob balao e cabeca cortada.
  var postos = [];
  var medidor = {
    rect: function (x, y, w, h) { postos.push({ box: true, x: x, y: y, w: w, h: h }); },
    grid: function (g, x, y, p, key) { postos.push({ key: key, x: x, y: y, w: g.w, h: g.h }); },
    layer: function (k, w, h, d) { d(this); },
    speckle: function () {}, text: function () {},
    // Metrica de verdade: o balao mede o texto com `measure` para calcular a propria largura.
    // Devolver zero aqui encolhe a caixa do balao e a regua abaixo procuraria nada.
    measure: function (str, sizeCells) { return String(str).length * (sizeCells || 6.5) * 0.62; }
  };
  // A pilha e o teclado so aparecem em parte dos quadros: a torre depende do total de
  // tokens (o fato de teste vem com 1) e o teclado e empurrado para o sub KB_MS depois de
  // ele sentar. Sobe o token e roda quadros ate os dois estarem na tela — sem eles a regua
  // estaria comparando com nada.
  dois.tokens = 4200;
  var temTorre = false, temTecla = false;
  for (var kt = 0; kt < 60 && !(temTorre && temTecla); kt++) {
    now += 33;
    postos.length = 0;
    scene.draw(medidor, [dois], now);
    temTorre = !!achar(comecarEm('tower'));
    temTecla = !!achar(comecarEm('teclado'));
  }
  // Procura do ultimo encaixe para tras: quem pinta por cima usa a mesma chave e o ultimo
  // e o que esta na tela. A mesa se repete pelas 12, entao ali o filtro e a coluna exata.
  function achar(pred) {
    for (var mi = postos.length - 1; mi >= 0; mi--) if (pred(postos[mi])) return postos[mi];
    return null;
  }
  function comecarEm(chave) {
    return function (p) { return String(p.key).indexOf(chave) === 0; };
  }
  var gSup = achar(comecarEm(sup.id + ':standing_arms:'));
  var gSub = achar(comecarEm(sub.id + ':sub_desk:'));
  var gTorre = achar(comecarEm('tower'));
  var gTecla = achar(comecarEm('teclado'));
  var gMesa = achar(function (p) { return p.key === 'desk' && p.x === 132; });
  var gDono = achar(function (p) { return /:(seated|typing_0|typing_1):0$/.test(String(p.key)); });
  assert.ok(gSup && gSub && gTorre && gTecla && gMesa && gDono,
    'premissa: sup, sub, pilha, teclado, mesa e dono sairam no mesmo quadro');
  function separa(a, b) {
    return a.x + a.w - 1 < b.x || b.x + b.w - 1 < a.x ||
      a.y + a.h - 1 < b.y || b.y + b.h - 1 < a.y;
  }
  function caixa(c) {
    return c.x + '..' + (c.x + c.w - 1) + ' x ' + c.y + '..' + (c.y + c.h - 1);
  }
  assert.ok(gSup.x < gMesa.x, 'o corpo do sup comeca a oeste da mesa: ' + gSup.x + ' vs ' + gMesa.x);
  assert.ok(gSup.x + gSup.w - 1 <= gMesa.x + 11,
    'o sup entra no maximo onze colunas na mesa, o resto e chao: ' +
    (gSup.x + gSup.w - 1 - gMesa.x));
  assert.ok(gSup.x + gSup.w - 1 < gTecla.x, 'o corpo do sup nao pisa o teclado: ' +
    (gSup.x + gSup.w - 1) + ' vs ' + gTecla.x);
  assert.ok(gSup.x + gSup.w - 1 < gTorre.x, 'o corpo do sup nao pisa a pilha de tokens: ' +
    (gSup.x + gSup.w - 1) + ' vs ' + gTorre.x);
  assert.ok(gSup.x + gSup.w - 1 < gSub.x, 'o corpo do sup nao pisa o sub: ' +
    (gSup.x + gSup.w - 1) + ' vs ' + gSub.x);
  // A cabeca de cada um: colunas 8..23 da grade em pe (a cara) e as doze primeiras linhas.
  var cabecaSup = { x: gSup.x + 8, w: 16, y: gSup.y, h: 12 };
  var cabecaDono = { x: gDono.x + 8, w: 16, y: gDono.y, h: 15 };
  assert.ok(separa(cabecaSup, cabecaDono), 'as duas cabecas nao se empilham: sup ' +
    caixa(cabecaSup) + ', dono ' + caixa(cabecaDono));
  var balao = achar(function (p) {
    return p.box && p.h === 12 && p.w >= 20 && p.y < 80 && p.x > 100 && p.x < 220;
  });
  assert.ok(balao, 'premissa: o balao de estado saiu no quadro medido');
  assert.ok(postos.indexOf(balao) > postos.indexOf(gSup),
    'premissa: o balao e pintado depois do corpo do sup (por isso ele nao pode encostar)');
  assert.ok(separa(cabecaSup, balao), 'a cabeca do sup fica fora do balao de estado: sup ' +
    caixa(cabecaSup) + ', balao ' + caixa(balao));
  assert.ok(sup.feet >= 112 - 6 + 4, 'os pes do sup ficam quatro linhas a frente da faixa de ' +
    'passagem da fileira: ' + sup.feet + ' vs ' + (112 - 6));
  var placasSup = [];
  var alvoPlaca = {
    rect: function (x, y, w, h) { placasSup.push({ x: x, y: y, w: w, h: h }); },
    grid: function () {}, layer: function (k, w, h, d) { d(this); },
    speckle: function () {}, text: function () {},
    measure: function (str, sizeCells) { return str.length * (sizeCells || 6.5) * 0.62; }
  };
  scene.visitorBadge(alvoPlaca, { desk: 0, session: dois }, sub);
  assert.ok(placasSup.length, 'premissa: a plaquinha do sub foi desenhada');
  var pSub = placasSup[0];
  assert.ok(pSub.x >= gSup.x + gSup.w || pSub.x + pSub.w <= gSup.x,
    'a plaquinha do sub nao pisa o corpo do sup: placa em ' + pSub.x + '..' +
    (pSub.x + pSub.w - 1) + ', sup em ' + gSup.x + '..' + (gSup.x + gSup.w - 1));
  // A placa do supervisor e desenhada com o x na ESQUERDA da caixa, entao precisa descontar
  // metade da largura para sair no meio da cara. Medido na grade em pe: a cara dele sao as
  // colunas 8..23, o centro e a 15.
  placasSup.length = 0;
  scene.visitorBadge(alvoPlaca, { desk: 0, session: dois }, sup);
  assert.ok(placasSup.length, 'premissa: a plaquinha do sup foi desenhada');
  var pSup = placasSup[0];
  assert.ok(Math.abs(pSup.x + pSup.w / 2 - (Math.round(sup.x) + 15)) <= 1,
    'a plaquinha do sup sai centrada na cabeca: centro ' + (pSup.x + pSup.w / 2) +
    ' vs cabeca ' + (Math.round(sup.x) + 15));
  assert.ok(pSup.x <= gSup.x + 23 && pSup.x + pSup.w - 1 >= gSup.x + 8,
    'a plaquinha do sup fica sobre a faixa da cara dele: ' + pSup.x + '..' +
    (pSup.x + pSup.w - 1) + ' vs ' + (gSup.x + 8) + '..' + (gSup.x + 23));

  // O braco cruzado e arte nossa derivada do `standing` da pack. A regua mede o
  // desvio: mesma grade, mesma marca de cabeca (senao o cabelo descola) e nenhuma
  // linha mexida fora da faixa do peito para a cintura.
  function celulas(name) {
    var sp = art.sprites[name], f = sp.frames[0], out = [];
    for (var ci = 0; ci < f.cells.length; ci++) {
      out.push(sp.keys[f.cells.charCodeAt(ci) - art.cellChar]);
    }
    return { w: f.w, h: f.h, marks: f.marks, cells: out };
  }
  var emPe = celulas('standing');
  var cruzado = celulas('standing_arms');
  assert.strictEqual(cruzado.w, emPe.w, 'braco cruzado na mesma largura do pe');
  assert.strictEqual(cruzado.h, emPe.h, 'braco cruzado na mesma altura do pe');
  assert.deepStrictEqual(cruzado.marks, emPe.marks, 'mesma marca de cabeca: o cabelo ancora igual');
  var linhas = {}, mudadas = 0;
  for (var di = 0; di < emPe.cells.length; di++) {
    if (emPe.cells[di] !== cruzado.cells[di]) {
      mudadas++;
      linhas[Math.floor(di / emPe.w)] = 1;
    }
  }
  var fora = Object.keys(linhas).filter(function (r) { return r < 28 || r > 38; });
  assert.strictEqual(fora.length, 0, 'o braco so mexe nas linhas 28..38, pegou ' + fora.join(','));
  assert.ok(mudadas > 40, 'a pose de braco cruzado existe: ' + mudadas + ' celulas mudadas');
  // Maos: as penduradas na lateral eram o que fazia ele ler como "mais um digitando
  // na mesa". Cruzado, cada mao sai pelo lado oposto ao do ombro de onde vem — uma
  // alta a esquerda, outra baixa a direita — e nao sobra pele nenhuma abaixo da dobra.
  var pele = {};
  art.slots.forEach(function (sl) {
    if ((sl.kind === 'target' && sl.name === 'skin') || (sl.kind === 'ramp' && sl.of === 'skin')) {
      pele[sl.index] = 1;
    }
  });
  function qtdPele(sp, r0, r1, c0, c1) {
    var n = 0;
    for (var rr = r0; rr <= r1; rr++) {
      for (var cc = c0; cc <= c1; cc++) if (pele[sp.cells[rr * sp.w + cc]]) n++;
    }
    return n;
  }
  assert.strictEqual(qtdPele(cruzado, 36, 44, 0, 31), 0, 'nenhuma mao pendurada abaixo do braco');
  assert.ok(qtdPele(cruzado, 30, 32, 2, 9) >= 6, 'a mao de cima sai pela esquerda');
  assert.ok(qtdPele(cruzado, 33, 35, 20, 28) >= 6, 'a mao de baixo sai pela direita');
  assert.ok(qtdPele(emPe, 36, 44, 0, 31) > 0, 'premissa: o pe da pack tinha mao pendurada');

  // A ordem do desenho: o sup sai ANTES da cadeira, do dono e do tampo (fica atras de
  // tudo na mesa) e o sub DEPOIS do tampo (pisa a ponta direita). Medido no alvo que
  // grava as chaves na ordem.
  var alvo = makeTarget();
  scene.draw(alvo, [dois], now);
  var chaves = alvo.getKeys();
  var mesa = chaves.indexOf('desk');
  var cadeira = chaves.indexOf('desk_chair');
  var idDono = scene.desks[0].id;
  var dono = -1;
  for (var q2 = 0; q2 < chaves.length; q2++) {
    var k2 = chaves[q2];
    // O corpo do dono e o unico que comeca na id da mesa e termina numa das poses
    // dele: as chaves do sub (`:sub_desk:0`) tem underline antes, nao dois pontos.
    if (k2.indexOf(idDono) === 0 && (k2.indexOf(':seated:0') > 0 || k2.indexOf(':typing_0:0') > 0 ||
      k2.indexOf(':typing_1:0') > 0)) { dono = q2; break; }
  }
  var corpoSup = chaves.indexOf(sup.id + ':standing_arms:0');
  var corpoSub = -1;
  for (var q = 0; q < chaves.length; q++) {
    if (chaves[q].indexOf(sub.id + ':sub_desk:') === 0) {
      corpoSub = q;
      break;
    }
  }
  assert.ok(mesa >= 0 && cadeira >= 0 && dono >= 0 && corpoSup >= 0 && corpoSub >= 0,
    'premissa: os dois corpos, a cadeira, o dono e a mesa apareceram no desenho');
  assert.ok(corpoSup < cadeira, 'sup tem de sair antes da cadeira (' + corpoSup + ' vs ' + cadeira + ')');
  assert.ok(corpoSup < dono, 'sup tem de sair atras do dono da mesa (' + corpoSup + ' vs ' + dono + ')');
  assert.ok(corpoSup < mesa, 'sup tem de sair antes do tampo (' + corpoSup + ' vs ' + mesa + ')');
  assert.ok(corpoSub > mesa, 'sub tem de sair depois do tampo (' + corpoSub + ' vs ' + mesa + ')');

  // A plaquinha do supervisor e ancorada no proprio corpo e ele subiu quatro linhas,
  // entao ela encosta no balao de estado. Medido no pior caso: o balao na largura
  // maxima (`measure` devolve 999) para a placa nunca pisar a borda de baixo dele.
  var rets = [];
  var alvo5 = {
    rect: function (x, y, w, h) { rets.push({ x: x, y: y, w: w, h: h }); },
    grid: function () {}, layer: function (k, w, h, d) { d(this); },
    speckle: function () {}, text: function () {}, measure: function () { return 999; }
  };
  scene.balloon(alvo5, 132 + 28, 112 - 54, 'TRABALHANDO', '', now);
  var balao = rets[0];
  rets = [];
  scene.visitorBadge(alvo5, scene.desks[0], sup);
  var placa = rets[0];
  assert.ok(placa.x < balao.x + balao.w && placa.x + placa.w > balao.x,
    'premissa: a placa cai na faixa horizontal do balao');
  assert.ok(placa.y >= balao.y + balao.h,
    'plaquinha do sup nao pisa a borda de baixo do balao (' + placa.y + ' vs ' + (balao.y + balao.h) + ')');

  // As duas plaquinhas: cada uma conta o proprio tipo, nao a mesa inteira.
  var textos = [];
  var alvo4 = {
    rect: function () {}, grid: function () {}, layer: function (k, w, h, d) { d(this); },
    speckle: function () {}, measure: function () { return 0; },
    text: function (cx, y, str) { textos.push(str); }
  };
  scene.visitorBadge(alvo4, scene.desks[0], sup);
  scene.visitorBadge(alvo4, scene.desks[0], sub);
  assert.deepStrictEqual(textos, ['sup', 'sub'],
    'plaquinha por tipo: sup e sub, sem "x2" herdado da mesa');

  // Sai o sup, fica o sub: o sub nao pode ir embora junto.
  var soSub = sessions.make(art, makeFact({ state: 'working', updatedAt: now + 33,
    helpers: [{ kind: 'sub', call: 'a' }] }));
  now += 33;
  scene.draw(target, [soSub], now);
  assert.strictEqual(vis(scene.desks[0], 'sup').mode, 'leaving', 'sup saiu');
  assert.strictEqual(vis(scene.desks[0], 'sub').mode, 'active', 'sub ficou na mesa');
  var guarda = vis(scene.desks[0], 'sub');
  var roda = 0;
  while (vis(scene.desks[0], 'sup') && now < T0 + 90000 && roda < 4000) {
    now += 33;
    roda++;
    scene.draw(target, [soSub], now);
  }
  assert.strictEqual(vis(scene.desks[0], 'sup'), null, 'sup saiu pela porta');
  assert.strictEqual(vis(scene.desks[0], 'sub'), guarda, 'o sub nao foi arrastado junto');
  console.log('ok  sub e sup juntos na mesma mesa, cada um com sua plaquinha');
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

  // Passeio longo: o pe de quem anda nunca pisa o retangulo de uma mesa. A mesa
  // e desenhada depois de quem anda, entao pisar ali corta a perna do boneco e
  // sobra uma cabeça passeando por cima do tampo — o retangulo e 56x36 a partir
  // de (DESK_XS[c], 112 + r*100). Unica excecao: o ultimo passo para dentro do
  // proprio assento, que e na vertical e afunda atras da propria mesa.
  var DESK_XS = [132, 222, 326, 416];
  scene.idleMs = 500;
  var bad = 0;
  var badSofa = 0;
  var t = now;
  for (var step = 0; step < 6000; step++) {
    t += 33;
    scene.draw(target, list, t);
    [a, b].forEach(function (w) {
      var bl = w.x + 4, br = w.x + 27;
      for (var r = 0; r < 3; r++) {
        var dy = 112 + r * 100;
        if (w.feet <= dy || w.feet > dy + 36) continue;
        for (var c = 0; c < 4; c++) {
          if (br <= DESK_XS[c] || bl >= DESK_XS[c] + 56) continue;
          if (r * 4 + c === w.desk && w.feet <= dy + 8) continue;
          bad++;
        }
      }
      // O sofa e macico pelo mesmo motivo (16..96 x 266..294, frente na linha
      // 294): quem cruza por dentro e desenhado atras e vira cabeca em cima da
      // almofada. Vale só o degrau final, na vertical, na coluna da almofada.
      var seatCol = w.x === 16 || w.x === 39 || w.x === 62;
      if (w.feet > 266 && w.feet <= 294 && br >= 16 && bl <= 96 &&
        !(seatCol && w.feet >= 291)) badSofa++;
    });
  }
  assert.strictEqual(bad, 0, 'boneco com os pes dentro do retangulo de uma mesa: ' + bad + ' quadros');
  assert.strictEqual(badSofa, 0, 'boneco atravessando o retangulo do sofa: ' + badSofa + ' quadros');
  console.log('ok  faixas do corredor: ninguem pisa mesa nem sofa, e dois bonecos nao se empilham');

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

// 12. Lounge com profundidade de verdade: o sofa e uma unidade (encosto -> quem
// senta -> frente da almofada), almofada nao se divide, o cafe enche a caneca na
// chegada e a fumacinha sobe, e quem esta parado no passeio nao prende a sala em
// 33 ms. Os numericos sao os mesmos de public/js/scene.js (SOFA_FRONT, SOFA_SEATS,
// WANDER_SPOTS do bufete) — se la mudar, muda aqui.
(function () {
  var SOFA_FRONT = 294;
  var COFFEE = { x: 44, feet: 106 };
  var SOFA_SEATS = [16, 39, 62];

  function stage(rects) {
    var order = [];
    var puts = [];
    return {
      order: order,
      puts: puts,
      target: {
        rect: function (x, y, w, h, color) {
          if (rects) rects.push({ x: x, y: y, w: w, h: h, color: color });
        },
        grid: function (grid, x, y, palette, key) {
          order.push(key);
          puts.push({ key: key, x: x, y: y, grid: grid });
        },
        layer: function (key, w, h, draw) { draw(this); },
        speckle: function () {},
        text: function () {},
        measure: function () { return 10; }
      }
    };
  }

  function firstIndex(order, prefix) {
    for (var i = 0; i < order.length; i++) {
      if (order[i].indexOf(prefix) === 0) return i;
    }
    return -1;
  }

  // Parado num ponto do passeio. `idleMs` curto + `lastSeen` velho: sem isso o
  // primeiro quadro chamaria o boneco de volta para a mesa e o teste mediria
  // outra coisa. `dozeMs` grande para ele nao cochilar onde nao deve.
  function park(actor, x, feet) {
    actor.mode = 'wandering';
    actor.moving = false;
    actor.x = x;
    actor.feet = feet;
    actor.goalX = x;
    actor.goalFeet = feet;
    actor.waypoints = [];
    actor.pauseUntil = T0 + 200000;
    actor.sofaSeat = -1;
    actor.cup = false;
    actor.lastSeen = T0 - 400000;
  }

  function idleScene() {
    var sc = new Scene(art);
    sc.idleMs = 5000;
    sc.dozeMs = 600000;
    return sc;
  }

  // (a) atras do encosto pinta antes do sofa, na frente pinta depois.
  var scene = idleScene();
  var st = stage();
  var sBack = sessions.make(art, makeFact({ id: 'qoder:atras-do-sofa', state: 'idle' }));
  var sFront = sessions.make(art, makeFact({ id: 'qoder:na-frente-do-sofa', state: 'idle' }));
  var list = [sBack, sFront];
  scene.draw(st.target, list, T0);
  park(scene.desks[0], SOFA_SEATS[1], SOFA_FRONT - 44);
  park(scene.desks[1], SOFA_SEATS[1], SOFA_FRONT + 16);
  st.order.length = 0;
  scene.draw(st.target, list, T0 + 125);
  var iSofa = firstIndex(st.order, 'meeting_sofa');
  var iBack = firstIndex(st.order, 'qoder:atras-do-sofa:');
  var iFront = firstIndex(st.order, 'qoder:na-frente-do-sofa:');
  assert.ok(iSofa >= 0 && iBack >= 0 && iFront >= 0, 'sofa e os dois bonecos deviam ser desenhados');
  assert.ok(iBack < iSofa, 'quem esta atras do sofa tem de ser pintado antes dele');
  assert.ok(iFront > iSofa, 'quem passa na frente do sofa tem de cobrir a almofada');

  // (b) o bufete e o bebedouro ficam atras de quem pega cafe na frente deles.
  assert.ok(firstIndex(st.order, 'pantry_small') < iBack &&
    firstIndex(st.order, 'water_cooler') < iBack,
    'moveis do lounge sao de profundidade e entram no mesmo passe dos bonecos');
  var scene2 = idleScene();
  var st2 = stage();
  var sCafe = sessions.make(art, makeFact({ id: 'qoder:no-bufete', state: 'idle' }));
  scene2.draw(st2.target, [sCafe], T0);
  var atCounter = scene2.desks[0];
  park(atCounter, COFFEE.x, COFFEE.feet);
  st2.order.length = 0;
  scene2.draw(st2.target, [sCafe], T0 + 125);
  var iCounter = firstIndex(st2.order, 'qoder:no-bufete:');
  assert.ok(firstIndex(st2.order, 'pantry_small') < iCounter &&
    firstIndex(st2.order, 'desk_cup') < iCounter &&
    firstIndex(st2.order, 'water_cooler') < iCounter,
    'quem pega cafe fica na frente do bufete, nao dentro dele');
  console.log('ok  lounge em profundidade: sofa e bufete pintados na ordem dos pes');

  // (c) almofada reservada: tres pessoas, e na quarta o sofa esta cheio.
  var scene3 = new Scene(art);
  var five = [];
  for (var f = 0; f < 5; f++) {
    five.push(sessions.make(art, makeFact({ id: 'qoder:almofada-' + f, state: 'idle' })));
  }
  scene3.draw(stage().target, five, T0);
  var cand = { name: 'sofa', x: SOFA_SEATS[1], feet: 292, dx: 0, dy: -1, kind: 'sofa',
    minPause: 9000, maxPause: 16000 };
  var taken = [];
  for (var d = 0; d < five.length; d++) {
    var spot = scene3.spotTry(scene3.desks[d], cand);
    if (!spot) {
      taken.push(null);
      continue;
    }
    taken.push(spot.seat);
    scene3.desks[d].sofaSeat = spot.seat;
  }
  assert.deepStrictEqual(taken, [0, 1, 2, null, null],
    'cada um pega uma almofada livre e o quarto fica sem sofa: ' + JSON.stringify(taken));
  console.log('ok  almofada do sofa e reservada: tres lugares e ninguem senta no colo');

  // (d) o cafe: andando com a caneca, parado segurando e a fumaca subindo.
  var rects = [];
  var scene4 = idleScene();
  var st4 = stage(rects);
  var sCup = sessions.make(art, makeFact({ id: 'qoder:cafezinho', state: 'idle', updatedAt: T0 }));
  scene4.draw(st4.target, [sCup], T0);
  var cup = scene4.desks[0];
  park(cup, COFFEE.x - 30, COFFEE.feet);
  cup.spotName = 'coffee';
  cup.spotKind = 'coffee';
  cup.spotFace = { dx: 1, dy: 0 };
  cup.spotPause = [5000, 8000];
  cup.pauseUntil = 0;
  cup.moving = true;
  cup.goalX = COFFEE.x;
  cup.waypoints = [];
  var now = T0;
  for (var k = 0; k < 400 && !cup.cup; k++) {
    now += 33;
    st4.order.length = 0;
    scene4.draw(st4.target, [sCup], now);
  }
  assert.strictEqual(cup.cup, true, 'chegar ao bufete enche a caneca');
  assert.ok(cup.pauseUntil > now, 'com a caneca ele para um pouco no bufete');
  st4.order.length = 0;
  rects.length = 0;
  scene4.draw(st4.target, [sCup], now + 33);
  assert.ok(st4.order.some(function (key) { return key.indexOf(':holding_coffee:') !== -1; }),
    'parado com a caneca ele usa a arte holding_coffee');
  var steam = rects.filter(function (r) {
    return r.color === scene4.theme.steam && r.w === 1 && r.h === 1;
  });
  assert.ok(steam.length >= 3, 'a fumacinha sao tres filetes, veio ' + steam.length);
  var low = steam[0].y;
  var high = steam[0].y;
  steam.forEach(function (r) {
    low = Math.min(low, r.y);
    high = Math.max(high, r.y);
    assert.ok(r.x >= COFFEE.x && r.x <= COFFEE.x + 32, 'fumaca fora do corpo do boneco');
  });
  assert.ok(high - low >= 2, 'os fileetes tem de estar em alturas diferentes (trilha, nao pisca)');

  // De volta para a mesa ele carrega a caneca, e ela some quando ele senta.
  cup.mode = 'returning';
  cup.spotKind = '';
  cup.spotName = '';
  cup.pauseUntil = 0;
  cup.moving = true;
  cup.goalX = cup.x + 70;
  cup.goalFeet = cup.feet;
  cup.waypoints = [];
  var sawCupWalk = false;
  for (var g = 0; g < 400 && cup.mode === 'returning'; g++) {
    now += 33;
    st4.order.length = 0;
    scene4.draw(st4.target, [sCup], now);
    if (st4.order.some(function (key) { return key.indexOf(':walking_coffee_') !== -1; })) sawCupWalk = true;
  }
  assert.ok(sawCupWalk, 'andando com a caneca ele tem de usar a arte walking_coffee');
  assert.strictEqual(cup.cup, false, 'ao sentar a caneca volta para o bufete');
  console.log('ok  cafe: caneca na mao ao voltar e fumacinha subindo do copo');

  // (e) quem senta na almofada fica entre o encosto e a frente da almofada.
  var scene5 = idleScene();
  var st5 = stage();
  var sSit = sessions.make(art, makeFact({ id: 'qoder:cochilo', state: 'idle', updatedAt: T0 }));
  scene5.draw(st5.target, [sSit], T0);
  var sitter = scene5.desks[0];
  park(sitter, SOFA_SEATS[1], 292);
  sitter.sofaSeat = 1;
  st5.order.length = 0;
  scene5.draw(st5.target, [sSit], T0 + 1000);
  var iBody = firstIndex(st5.order, 'qoder:cochilo:');
  var iBack2 = firstIndex(st5.order, 'meeting_sofa');
  var iCushion = firstIndex(st5.order, 'sofa:front');
  assert.ok(iBack2 < iBody && iBody < iCushion,
    'o sentado fica entre o encosto e a frente da almofada: ' + iBack2 + '/' + iBody + '/' + iCushion);
  assert.strictEqual(st5.order.filter(function (key) {
    return key.indexOf('qoder:cochilo:') === 0 && key.indexOf(':seated:sofa') !== -1;
  }).length, 1, 'o sentado no sofa e desenhado uma unica vez');
  assert.ok(st5.order.some(function (key) { return key.indexOf(':seated:sofa') !== -1; }),
    'no sofa ele senta de frente (a pose de sono da pack e de mesa, de costas)');
  var iLegs = firstIndex(st5.order, 'qoder:cochilo:legs:sofa');
  assert.ok(iCushion < iLegs,
    'a canela e o sapato vao na FRENTE da almofada, senao o sentado nao tem pe: ' + iCushion + '/' + iLegs);
  assertLegJoin(findPut(st5.puts, ':legs:sofa'), findPut(st5.puts, ':seated:sofa'), 'sentado no sofa');

  // (f) cadencia: o passeio parado nao segura a sala em 33 ms.
  sitter.cup = false;
  assert.strictEqual(scene5.nextInterval(T0 + 1000), 250,
    'boneco parado no passeio nao pode prender a sala em 33 ms');
  sitter.cup = true;
  assert.strictEqual(scene5.nextInterval(T0 + 1000), 200,
    'com a caneca na mao a sala acompanha a fumaca (200 ms)');
  sitter.cup = false;
  sitter.moving = true;
  assert.strictEqual(scene5.nextInterval(T0 + 1000), 33, 'andando continua 33 ms');
  console.log('ok  passeio parado respira em 250 ms (200 ms com a caneca, 33 ms andando)');

  // (g) bateu o sono, ele larga a almofada e volta para a mesa: a unica pose de
  // sono da pack e a de mesa (cara afundada nos proprios bracos), que no sofa
  // leria como alguem sentado de costas.
  park(sitter, SOFA_SEATS[1], 292);
  sitter.sofaSeat = 1;
  sitter.lastSeen = T0 + 1000 - scene5.dozeMs - 1000;
  assert.strictEqual(scene5.napping(sitter, T0 + 1000), true, 'premissa: ele cochila na almofada');
  assert.strictEqual(scene5.spotTry(sitter, cand, T0 + 1000), null,
    'cochilando, o sofa sai do sorteio de passeio');
  st5.order.length = 0;
  scene5.draw(st5.target, [sSit], T0 + 1000);
  assert.strictEqual(sitter.sofaSeat, -1, 'o sono devolve a almofada');
  assert.strictEqual(sitter.mode, 'returning', 'e ele volta para a propria mesa');
  console.log('ok  cochilou no sofa: ele levanta e volta para a mesa');
})();

// 12b. O cabelo e composto com a camada de cima por CIMA do corpo tambem quando o
// estilo nao tem camada de tras — os .sprite da pack assim definem sete dos nove
// estilos, entao se a camada de cair no lugar da de tras o corpo pinta por cima e
// a nuca de quem anda de costas fica careca.
(function () {
  var HAIR = { 7: 1, 114: 1, 115: 1, 116: 1 };
  var SKIN = { 8: 1, 117: 1, 118: 1 };
  var so = 0;
  Object.keys(art.hairstyles).forEach(function (style) {
    var layers = art.hairstyles[style].back;
    if (!layers || layers.behind) return;
    so++;
    var g = Compose.dress(art, { sprite: 'walking_back_0', frame: 0, style: style });
    var nuca = [];
    for (var y = 13; y <= 20; y++) {
      for (var x = 11; x <= 20; x++) {
        if (SKIN[g.cells[y * g.w + x]]) nuca.push(x + ',' + y);
      }
    }
    assert.deepStrictEqual(nuca, [], 'nuca de pele no estilo ' + style + ': ' + nuca.join(' '));
  });
  assert.ok(so >= 7, 'premissa: a maioria dos estilos so tem camada de cima, veio ' + so);
  console.log('ok  cabelo de costas cobre a nuca nos ' + so + ' estilos sem camada de tras');
})();

// 12c. O sub sentado na quina da mesa: de PERFIL, VIRADO PARA A MESA, com as DUAS maos
// em cima do teclado. Cada regua abaixo e uma reclamacao do Yury, na ordem em que vieram:
// "ele chega e coloca a mao na mesa e fica batendo na mesa... oq queria era tipo ele
// chegar na mesa colocar o teclado e comecar a digitar no teclado" -> nenhum dedo na
// madeira, as duas maos dentro do retangulo das teclas; "essa mao ta estranha... como
// fazer ele virar o corpo na direcao da mesa e digitar com as 2 maos? igual uma pessoa
// normal faria" -> a cara olha para o oeste, onde fica a mesa, e nao sobra terceira mao
// pendurada na lateral (era a mao que o `side_seated` da pack ja trazia).
(function () {
  var PANTS = { 12: 1, 124: 1, 125: 1 };
  var SHOES = { 65: 1, 66: 1 };
  var SKIN = { 8: 1, 117: 1, 118: 1 };
  var DX0 = 132;
  var DY0 = 112;
  var CHAO = DY0 + 32;
  // Linhas da grade, medidas no quadro de perfil: a cara vai ate a 25, as maos ficam nas
  // 29..33 (sala 126..130, a faixa exata das teclas) e o quadril comeca na 36.
  var CARA_BASE = 25, PESCOCO_BASE = 27, MAO_TOPO = 29, MAO_BASE = 33;

  function count(grid, set) {
    var n = 0;
    for (var i = 0; i < grid.cells.length; i++) if (set[grid.cells[i]]) n++;
    return n;
  }
  function temPele(grid, c, r) {
    return c >= 0 && c < grid.w && r >= 0 && r < grid.h && !!SKIN[grid.cells[r * grid.w + c]];
  }
  // Colunas da grade com pele na faixa de linhas.
  function colunasPele(grid, r0, r1) {
    var achadas = {};
    for (var r = r0; r <= r1 && r < grid.h; r++) {
      for (var c = 0; c < grid.w; c++) if (temPele(grid, c, r)) achadas[c] = 1;
    }
    return Object.keys(achadas).map(Number).sort(function (a, b) { return a - b; });
  }
  // Grupos de colunas contiguas com pele na faixa: cada grupo e uma mao. A manga fica
  // sempre escura entre as duas de proposito: encostadas, elas viram uma prancha de pele
  // so, e prancha na beirada e justamente o "batendo na mesa" que ele recusou.
  function gruposPele(grid, r0, r1) {
    var cols = colunasPele(grid, r0, r1), out = [], atual = null;
    for (var i = 0; i < cols.length; i++) {
      if (atual && cols[i] === atual.dir + 1) { atual.dir = cols[i]; continue; }
      atual = { esq: cols[i], dir: cols[i] };
      out.push(atual);
    }
    return out;
  }
  // A mao completa de cada grupo: as colunas que ele ocupa e o topo e a base da pele
  // delas, que e o que alterna entre os dois quadros.
  function maos(grid, r0, r1) {
    var grupos = gruposPele(grid, r0, r1), out = [];
    for (var i = 0; i < grupos.length; i++) {
      var g = grupos[i], topo = 999, base = -1;
      for (var r = r0; r <= r1 && r < grid.h; r++) {
        for (var c = g.esq; c <= g.dir; c++) {
          if (!temPele(grid, c, r)) continue;
          if (r < topo) topo = r;
          if (r > base) base = r;
        }
      }
      out.push({ esq: g.esq, dir: g.dir, topo: topo, base: base });
    }
    return out;
  }
  function sapatos(grid, x0, y0) {
    var cols = [], base = -1;
    for (var r = 0; r < grid.h; r++) {
      for (var c = 0; c < grid.w; c++) {
        if (!SHOES[grid.cells[r * grid.w + c]]) continue;
        cols.push(x0 + c);
        if (y0 + r > base) base = y0 + r;
      }
    }
    return { cols: cols, base: base };
  }
  function centro(cols) {
    return (Math.min.apply(null, cols) + Math.max.apply(null, cols)) / 2;
  }

  var scene = new Scene(art);
  var puts = [];
  var target = {
    rect: function () {}, layer: function (key, w, h, draw) { draw(this); },
    speckle: function () {}, text: function () {}, measure: function () { return 10; },
    grid: function (grid, x, y, palette, key) {
      puts.push({ key: key, x: x, y: y, grid: grid });
    }
  };
  var session = sessions.make(art, makeFact({ state: 'working', tokens: 900 }));
  var v = {
    id: 'qoder:perna:sub', kind: 'sub', mode: 'active', x: DX0 + 32, feet: CHAO,
    style: 'crop', seed: 11, activeAt: T0
  };

  function find(prefix) {
    for (var i = 0; i < puts.length; i++) if (puts[i].key.indexOf(prefix) === 0) return puts[i];
    return null;
  }
  function countKey(prefix) {
    var n = 0;
    for (var i = 0; i < puts.length; i++) if (puts[i].key.indexOf(prefix) === 0) n++;
    return n;
  }

  scene.activeVisitor(target, { desk: 0, session: session }, v, T0 + 500);
  var bench = find('banquinho');
  var body = find('qoder:perna:sub:sub_desk');
  assert.ok(bench && body, 'sub ativo desenha o banquinho e o corpo de perfil');
  assert.strictEqual(find('qoder:perna:sub:legs'), null,
    'a perna nao e mais um recorte do boneco em pe: o quadro de perfil ja traz canela e sapato');
  assert.ok(puts.indexOf(bench) < puts.indexOf(body), 'o banquinho sai atras do corpo');
  assert.strictEqual(body.x, DX0 + 44, 'a grade do sub comeca na coluna 44 da mesa');
  assert.ok(count(body.grid, PANTS) >= 20,
    'o perfil tem coxa e canela de calcamento, veio ' + count(body.grid, PANTS));
  assert.ok(count(body.grid, SHOES) >= 8, 'o perfil termina em sapato, veio ' + count(body.grid, SHOES));
  assert.strictEqual(sapatos(body.grid, body.x, body.y).base, CHAO,
    'o pe do sub pisa a linha dy+32, o mesmo chao da pose em pe');

  // O banquinho sob o quadril (nao sob a barriga, nao atras dele) e a coxa pousando na
  // faixa das tabuas do assento: nem flutuando, nem enterrado.
  var quadril = colunasPele(body.grid, MAO_BASE + 3, body.grid.h - 1);
  var ossos = [];
  for (var qd = 0; qd < body.grid.h; qd++) {
    for (var qc = 0; qc < body.grid.w; qc++) {
      if (PANTS[body.grid.cells[qd * body.grid.w + qc]]) ossos.push(qc);
    }
  }
  assert.ok(ossos.length >= 20, 'premissa: o quadril tem calca para medir, veio ' + ossos.length);
  var eixoQuadril = body.x + (Math.min.apply(null, ossos) + Math.max.apply(null, ossos)) / 2;
  assert.ok(Math.abs(bench.x + 6.5 - eixoQuadril) <= 1.5,
    'o banquinho centraliza no quadril: assento em ' + (bench.x + 6.5) + ', quadril em ' + eixoQuadril);
  var pousado = 0;
  for (var pr = DY0 + 24; pr <= DY0 + 27; pr++) {
    for (var pc = bench.x; pc < bench.x + 14; pc++) {
      var gc = pc - body.x, gr = pr - body.y;
      if (gc < 0 || gc >= body.grid.w || gr < 0 || gr >= body.grid.h) continue;
      if (body.grid.cells[gr * body.grid.w + gc] >= 0) pousado++;
    }
  }
  assert.ok(pousado >= 20, 'a coxa pousa no assento do banquinho, ' + pousado + ' celulas na faixa das tabuas');

  // Apoio do teclado: nos primeiros KB_MS quem desenha o teclado e o proprio sub (ele esta
  // descendo a mao); depois disso a mesa assume e o sub para de desenha-lo.
  puts.length = 0;
  scene.activeVisitor(target, { desk: 0, session: session }, v, T0 + 100);
  assert.strictEqual(countKey('teclado'), 1, 'durante o apoio o sub desenha o teclado na mao');
  puts.length = 0;
  scene.desk(target, { desk: 0, session: session, mode: 'seated', visitors: [v] }, T0 + 100);
  assert.strictEqual(countKey('teclado'), 0, 'a mesa ainda nao assumiu o teclado em apoio');
  puts.length = 0;
  scene.activeVisitor(target, { desk: 0, session: session }, v, T0 + 500);
  assert.strictEqual(countKey('teclado'), 0, 'apoio concluido: o sub para de desenhar o teclado');
  puts.length = 0;
  scene.desk(target, { desk: 0, session: session, mode: 'seated', visitors: [v] }, T0 + 500);
  var kb = find('teclado');
  assert.ok(kb, 'a mesa desenha o teclado apoiado');
  // O teclado de dezesseis colunas para na coluna 51 da mesa: da 44 em diante o corpo ja
  // esta sentado em cima da ponta leste, entao e ali que as maos pousam, e correr ate a
  // ultima coluna da mesa so faria o corpo engolir a ponta dele.
  assert.strictEqual(kb.x + kb.grid.w - 1, DX0 + 51, 'o teclado acaba embaixo das maos do sub');
  assert.strictEqual(kb.y + kb.grid.h - 1, DY0 + 18,
    'o teclado apoia na frente do tampo, na faixa exata das maos (a beirada de tras fica ' +
    'acima do ombro de quem senta na quina): ' + (kb.y + kb.grid.h - 1) + ' vs ' + (DY0 + 18));

  // AS DUAS MAOS, SEMPRE NAS TECLAS: a mesa (#8b5a2b) tem quase a cor da pele (#8d5b3e),
  // entao no iPad 2 um dedo na madeira mostra so um blob batucando. Medido coluna por
  // coluna nos dois quadros: dois blocos de pele, os dois dentro do retangulo do teclado,
  // e tecla de sobra a oeste deles.
  var q1 = scene.dressed('sub_desk', 1, v.style, true);
  var m0 = maos(body.grid, MAO_TOPO, MAO_BASE);
  var m1 = maos(q1, MAO_TOPO, MAO_BASE);
  assert.strictEqual(m0.length, 2, 'o sub de perfil tem DUAS maos no teclado, veio ' + m0.length);
  assert.strictEqual(m1.length, 2, 'nos dois quadros sao duas maos, veio ' + m1.length);
  var kbEsq = kb.x - body.x, kbDir = kbEsq + kb.grid.w - 1;
  var kbTopo = kb.y - body.y, kbBase = kbTopo + kb.grid.h - 1;
  function foraDoTeclado(lista) {
    var ruins = [];
    for (var i = 0; i < lista.length; i++) {
      var m = lista[i];
      if (m.esq < kbEsq || m.dir > kbDir || m.topo < kbTopo || m.base > kbBase) {
        ruins.push('colunas ' + (body.x + m.esq) + '..' + (body.x + m.dir) +
          ' linhas ' + (body.y + m.topo) + '..' + (body.y + m.base));
      }
    }
    return ruins;
  }
  var fora0 = foraDoTeclado(m0), fora1 = foraDoTeclado(m1);
  assert.strictEqual(fora0.length + fora1.length, 0,
    'nenhum dedo fora do teclado (quadro 0: ' + (fora0.join(' | ') || 'limpo') +
    '; quadro 1: ' + (fora1.join(' | ') || 'limpo') + '; teclado col ' + kbEsq + '..' + kbDir +
    ' linhas ' + (body.y + kbTopo) + '..' + (body.y + kbBase) + ')');
  assert.ok(Math.min(m0[0].esq, m1[0].esq) - kbEsq >= 4,
    'sobram pelo menos quatro colunas de tecla a oeste das maos: ' +
    (Math.min(m0[0].esq, m1[0].esq) - kbEsq));

  // NENHUMA TERCEIRA MAO: a "mao estranha" do print era a mao que o `side_seated` da pack
  // ja trazia, pendurada entre o quadril e o joelho. Aqui so existe pele na cara (e no
  // pescoco, ate a linha 27) e nas maos; pele em qualquer outra linha e um braco sobrando.
  var sobras = [];
  [body.grid, q1].forEach(function (g, gi) {
    for (var r = 0; r < g.h; r++) {
      if (r <= PESCOCO_BASE || (r >= MAO_TOPO && r <= MAO_BASE)) continue;
      var cs = [];
      for (var c = 0; c < g.w; c++) if (temPele(g, c, r)) cs.push(c);
      if (cs.length) sobras.push('quadro ' + gi + ' linha ' + r + ' colunas ' + cs.join(','));
    }
  });
  assert.strictEqual(sobras.length, 0, 'acabou a mao pendurada na lateral, sobrou ' + sobras.join(' | '));

  // VIRADO PARA A MESA: a pack so desenha perfil para leste, entao a cena espelha o corpo
  // depois de montar o cabelo (flip no Compose.dress). Medido pela marca `head.side` ja
  // espelhada: tem de haver mais pele de cara a OESTE do eixo (testa, nariz, boca) do que
  // a leste (nuca), e a cabeleira tem de cair atras, a leste. Espelhado antes do cabelo,
  // ou nao espelhado, uma das duas medidas cai.
  var marca = art.sprites.sub_desk.frames[0].marks['head.side'];
  assert.ok(marca, 'o sub de perfil expoe head.side, a coluna que ancora o cabelo');
  var eixo = body.grid.w - 1 - marca[0];
  var frente = 0, nuca = 0;
  for (var hr = 5; hr <= CARA_BASE; hr++) {
    for (var hc = 0; hc < body.grid.w; hc++) {
      if (!temPele(body.grid, hc, hr)) continue;
      if (hc < eixo) frente++; else if (hc > eixo) nuca++;
    }
  }
  assert.ok(frente > nuca,
    'a cara esta virada para a mesa, a oeste (pele a oeste ' + frente + ', a leste ' + nuca + ')');
  var cabeloAtras = 0, cabeloFrente = 0;
  for (var yr = 1; yr <= 20; yr++) {
    for (var xc = 0; xc < body.grid.w; xc++) {
      var cel = body.grid.cells[yr * body.grid.w + xc];
      if (cel < 0 || cel === art.outline || temPele(body.grid, xc, yr)) continue;
      if (xc > eixo) cabeloAtras++; else cabeloFrente++;
    }
  }
  assert.ok(cabeloAtras > cabeloFrente,
    'a cabeleira cai atras do corpo, para leste (atras ' + cabeloAtras + ', na frente ' + cabeloFrente + ')');

  // O revezamento: os dois quadros invertem qual mao esta afundada no teclado, igual ao
  // par `typing_0`/`typing_1` da pack, e nada mais no quadro se mexe.
  var sobem = 0, afundam = 0;
  for (var gi2 = 0; gi2 < m0.length; gi2++) {
    var par = null;
    for (var gj = 0; gj < m1.length; gj++) if (m1[gj].esq === m0[gi2].esq) par = m1[gj];
    assert.ok(par, 'a mao da coluna ' + (body.x + m0[gi2].esq) + ' existe nos dois quadros');
    var curso = par.topo - m0[gi2].topo;
    if (curso >= 2) afundam++; else if (curso <= -2) sobem++;
  }
  assert.ok(afundam >= 1 && sobem >= 1,
    'as maos se revezam como quem digita: uma afunda e a outra levanta (afundam ' + afundam +
    ', levantam ' + sobem + ')');
  var mudam = 0, mexeFora = 0;
  for (var ci = 0; ci < body.grid.cells.length; ci++) {
    if (body.grid.cells[ci] === q1.cells[ci]) continue;
    mudam++;
    var cc = ci % body.grid.w;
    var rw = (ci - cc) / body.grid.w;
    if (rw >= MAO_TOPO - 1 && rw <= MAO_BASE + 1) continue;
    mexeFora++;
  }
  assert.ok(mudam >= 8, 'os dois quadros do sub de fato trocam a mao, vieram ' + mudam + ' celulas');
  assert.strictEqual(mexeFora, 0,
    'a troca de quadro mexe so nas maos do teclado, sobraram ' + mexeFora + ' celulas');
  // E a cadencia da sala usa os dois quadros: em algum momento da rajada o corpo desenhado
  // e o que afunda a mao.
  var viuAfundar = 0;
  for (var kt = 500; kt < 3200; kt += 105) {
    puts.length = 0;
    scene.activeVisitor(target, { desk: 0, session: session }, v, T0 + kt);
    if (find('qoder:perna:sub:sub_desk:1')) { viuAfundar = 1; break; }
  }
  assert.strictEqual(viuAfundar, 1, 'a sala troca para o quadro que afunda a mao no teclado');

  // A plaquinha senta sobre o meio da cabeca de perfil, nao sobre o ombro como na pose de
  // frente: a cara inteira (pele) cabe nas colunas 5..19 da grade.
  var placas = [];
  var alvoB = {
    rect: function (x, y, w) { placas.push({ x: x, y: y, w: w }); },
    grid: function () {}, layer: function (k, w, h, d) { d(this); },
    speckle: function () {}, measure: function () { return 0; },
    text: function (cx, y, str) { this.label = str; }
  };
  scene.visitorBadge(alvoB, { desk: 0, session: session }, v);
  assert.ok(placas.length, 'premissa: a plaquinha do sub foi desenhada');
  var cabeca = colunasPele(body.grid, 5, CARA_BASE);
  var meioCabeca = body.x + (cabeca[0] + cabeca[cabeca.length - 1]) / 2;
  assert.ok(Math.abs(placas[0].x + placas[0].w / 2 - meioCabeca) <= 2,
    'a plaquinha fica no meio da cabeca: placa em ' + (placas[0].x + placas[0].w / 2) +
    ', cabeca em ' + meioCabeca);
  // Nenhuma cabeleira alta atravessa a plaquinha. A ancora e a linha real do topo do
  // boneco montado (o `rise` do cabelo), entao nos nove penteados sobra folga entre a
  // borda de baixo da placa e o primeiro pixel do cabelo. Medido no corpo que a sala
  // desenhou, sem repetir aqui nenhuma formula da cena.
  Object.keys(art.hairstyles).forEach(function (estilo) {
    var vv = {
      id: 'qoder:perfil:' + estilo, kind: 'sub', mode: 'active', style: estilo,
      x: DX0 + 32, feet: CHAO, seed: 11, activeAt: T0
    };
    puts.length = 0;
    scene.activeVisitor(target, { desk: 0, session: session }, vv, T0 + 500);
    var corpo = find('qoder:perfil:' + estilo + ':sub_desk');
    assert.ok(corpo, 'premissa: o estilo ' + estilo + ' desenhou o corpo de perfil');
    placas.length = 0;
    scene.visitorBadge(alvoB, { desk: 0, session: session }, vv);
    assert.ok(placas.length, 'premissa: a plaquinha do estilo ' + estilo + ' foi desenhada');
    var topo = corpo.grid.h;
    for (var tr = 0; tr < corpo.grid.h; tr++) {
      var tem = false;
      for (var tc2 = 0; tc2 < corpo.grid.w; tc2++) {
        if (corpo.grid.cells[tr * corpo.grid.w + tc2] >= 0) { tem = true; break; }
      }
      if (tem) { topo = tr; break; }
    }
    assert.ok(placas[0].y + 7 <= corpo.y + topo,
      'a plaquinha pisa o cabelo ' + estilo + ': placa ate a linha ' + (placas[0].y + 6) +
      ', cabelo comeca na ' + (corpo.y + topo));
  });

  // Sem sub sentado na mesa nao ha teclado na cena.
  puts.length = 0;
  scene.desk(target, { desk: 0, session: session, mode: 'seated', visitors: [] }, T0 + 500);
  assert.strictEqual(countKey('teclado'), 0, 'mesa sem sub nao tem teclado');
  puts.length = 0;
  scene.desk(target, { desk: 0, session: session, mode: 'seated',
    visitors: [{ id: 'qoder:perna:sup', kind: 'sup', mode: 'active', activeAt: T0 }] }, T0 + 500);
  assert.strictEqual(countKey('teclado'), 0, 'o supervisor nao traz teclado');

  // Sentar nao pode dar salto: a linha do pe do quadro de perfil e a mesma linha que a
  // chegada mira, e o centro do pe no passo e o centro do pe sentado. Medido na sala real,
  // sem repetir aqui nenhuma constante da cena.
  var scene2 = new Scene(art);
  var t2 = makeTarget();
  var s2 = sessions.make(art, makeFact({ state: 'working', helper: 'sub', updatedAt: T0 }));
  var now2 = T0;
  scene2.draw(t2, [s2], now2);
  var deskWithSub = null;
  for (var g = 0; g < 400 && !deskWithSub; g++) {
    now2 += 33;
    scene2.draw(t2, [s2], now2);
    for (var d = 0; d < scene2.desks.length; d++) {
      var act = scene2.desks[d];
      if (act && vis(act, 'sub') && vis(act, 'sub').mode === 'active') {
        deskWithSub = act;
        break;
      }
    }
  }
  assert.ok(deskWithSub, 'premissa: o sub chega e senta numa mesa da sala');
  var puts4 = [];
  var t4 = {
    rect: function () {}, layer: function (key, w, h, draw) { draw(this); },
    speckle: function () {}, text: function () {}, measure: function () { return 10; },
    grid: function (grid, x, y, palette, key) { puts4.push({ key: key, x: x, y: y, grid: grid }); }
  };
  var sub2 = vis(deskWithSub, 'sub');
  sub2.activeAt = now2 - 1000;
  scene2.activeVisitor(t4, deskWithSub, sub2, now2);
  var bd2 = null;
  puts4.forEach(function (p) { if (p.key.indexOf(':sub_desk') !== -1) bd2 = p; });
  assert.ok(bd2, 'premissa: o sub sentado desenha o corpo de perfil com as proprias pernas');
  var sentado = sapatos(bd2.grid, bd2.x, bd2.y);
  assert.strictEqual(sentado.base, Math.round(sub2.feet) - 1,
    'sentar da salto: pe sentado na linha ' + sentado.base + ', pe da chegada em ' +
    (Math.round(sub2.feet) - 1));
  var andando = sapatos(scene2.dressed('walking_1', 0, sub2.style), Math.round(sub2.x), 0);
  assert.ok(Math.abs(centro(sentado.cols) - centro(andando.cols)) <= 1,
    'sentar da empurrao lateral: centro do pe sentado em ' + centro(sentado.cols) +
    ', centro do pe no passo em ' + centro(andando.cols));

  console.log('ok  sub de perfil na quina da mesa: virado para a marca, duas maos sempre dentro do teclado, sem terceira mao, apoio em duas etapas');
})();

// 12d. O helper ativo aparece UMA vez por quadro. O sub mudou de laco (agora ele e
// desenhado depois da mesa, porque o corpo pisa o tampo) e quem desenha em dois
// lacos desenha duas vezes: no iPad 2 isso e custo dobro e o pixel de transparencia
// do segundo passe ainda paga medicao.
(function () {
  ['sub', 'sup'].forEach(function (kind) {
    var scene = new Scene(art);
    var keys = [];
    var target = {
      rect: function () {}, layer: function (key, w, h, draw) { draw(this); },
      speckle: function () {}, text: function () {}, measure: function () { return 10; },
      grid: function (grid, x, y, palette, key) { keys.push(key); }
    };
    var s = sessions.make(art, makeFact({ state: 'working', helper: kind, updatedAt: T0 }));
    var now = T0;
    scene.draw(target, [s], now);
    var v = null;
    for (var g = 0; g < 500 && !v; g++) {
      now += 33;
      keys.length = 0;
      scene.draw(target, [s], now);
      for (var d = 0; d < scene.desks.length; d++) {
        var a = scene.desks[d];
        if (vis(a, kind) && vis(a, kind).mode === 'active') {
          v = vis(a, kind);
          break;
        }
      }
      if (v && v.kind === 'sub' && now - v.activeAt < 500) v = null;
    }
    assert.ok(v, 'premissa: o ' + kind + ' ficou ativo');
    var corpo = keys.filter(function (k) {
      return k.indexOf(v.id + ':') === 0 && k.indexOf(':legs') === -1;
    });
    assert.strictEqual(corpo.length, 1,
      kind + ' desenhado ' + corpo.length + ' vezes no mesmo quadro: ' + corpo.join(' | '));
  });
  console.log('ok  helper ativo aparece uma unica vez por quadro (sub e sup)');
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

// 13. Cracha numerico da mesa. As 12 mesas do estudio sao numeradas de 1 a 12 na ordem
// de leitura (linha por linha, da esquerda para a direita) e o numero aparece em dois
// lugares: no painel da frente de cada mesa, vazia ou ocupada, e no peito de quem sai
// dela. O digito e 5x7 de um pixel por celula porque 3x5 a 2 px/celula no iPad 2 vira
// textura — 10x14 px no aparelho e o teto fisico do torso.
(function () {
  var PLATE = '#e9e6dd', INK = '#1a1a22', TAG_H = 9;

  function capture() {
    var t = {
      plates: [], inks: [], grids: [], rects: [],
      rect: function (x, y, w, h, color) {
        t.rects.push({ x: x, y: y, w: w, h: h, color: color });
        if (color === PLATE) t.plates.push({ x: x, y: y, w: w, h: h, after: t.grids.length });
        else if (color === INK && w === 1 && h === 1) t.inks.push({ x: x, y: y });
      },
      grid: function (grid, x, y, palette, key) {
        t.grids.push({ x: x, y: y, w: grid.w, h: grid.h, key: key });
      },
      layer: function (key, w, h, draw) { draw(this); },
      speckle: function () {}, text: function () {}, measure: function () { return 0; }
    };
    return t;
  }

  // Os pixels de tinta de uma placa, na coordenada dela. `count` e o total dentro da
  // placa: na sala cheia dois crachas podem se sobrepor (defeito aberto 1), entao a
  // regua pede que o numero apareca inteiro, nao que a placa seja a unica fonte de tinta.
  function stamps(plate, inks) {
    var s = {}, n = 0, i, x, y;
    for (i = 0; i < inks.length; i++) {
      x = inks[i].x - plate.x;
      y = inks[i].y - plate.y;
      if (x < 0 || y < 0 || x >= plate.w || y >= plate.h) continue;
      s[x + ',' + y] = 1;
      n++;
    }
    s.count = n;
    return s;
  }

  function coberto(s, outro) {
    for (var k in outro) {
      if (k !== 'count' && s[k] !== 1) return false;
    }
    return true;
  }

  // A referencia de cada numero, medida na fonte do proprio modulo: o cracha pintado na
  // sala so vale se os pixels dele forem exatamente estes.
  var ruler = new Scene(art);
  var ref = {}, widths = {};
  for (var num = 1; num <= 12; num++) {
    var c = capture();
    ruler.tag(c, 100, 100, num);
    assert.strictEqual(c.plates.length, 1, 'cracha ' + num + ': esperava uma placa');
    var p = c.plates[0];
    assert.strictEqual(p.h, TAG_H, 'cracha ' + num + ': altura ' + p.h);
    assert.strictEqual(p.w, num < 10 ? 7 : 13, 'cracha ' + num + ': largura ' + p.w);
    ref[num] = stamps(p, c.inks);
    // o digito mais ralo e o '1' (10), o mais cheio e o '0' (19)
    assert.ok(ref[num].count >= (num < 10 ? 10 : 20) && ref[num].count <= (num < 10 ? 20 : 39),
      'cracha ' + num + ': ' + ref[num].count + ' pixels de tinta para ' + String(num).length + ' digito(s)');
    widths[num] = p.w;
  }
  for (var a = 1; a <= 12; a++) {
    for (var b = a + 1; b <= 12; b++) {
      assert.ok(!coberto(ref[a], ref[b]) || !coberto(ref[b], ref[a]),
        'mesas ' + a + ' e ' + b + ': crachas identicos');
    }
  }
  console.log('ok  fonte 5x7: 12 crachas distintos, 10..19 pixels por digito');

  var titles = [
    'Ideias para visual fluido', 'Dominios para blog de maconha',
    'Planejamento de reformulacao visual', 'Explicacao sobre sprites',
    'Conectar agente Artcraft', 'FigmaCraft', 'Iniciar novo projeto',
    'Dificuldade com Voice Meter', 'Modelos de IA locais',
    'Recomendacao de IAs locais', 'App penttest corretores',
    'Instalacao local de IAs uncensored'
  ];

  // Onde a mesa pinta o proprio cracha, medido no modulo: serve para separar a placa da
  // mesa da placa do boneco em qualquer quadro.
  var base = new Scene(art);
  var rectOf = {};
  var tagRect = {};
  for (var d = 0; d < 12; d++) {
    var probe = capture();
    base.deskTag(probe, d);
    assert.strictEqual(probe.plates.length, 1, 'mesa ' + (d + 1) + ': uma placa na mesa');
    assert.strictEqual(probe.plates[0].w, widths[d + 1], 'mesa ' + (d + 1) + ': largura do cracha');
    rectOf[probe.plates[0].x + ',' + probe.plates[0].y] = d + 1;
    tagRect[d] = probe.plates[0];
  }

  // O cracha da mesa nao pode brigar com a plaquinha do nome do agente, e a medida e do
  // texto real: `plate` e centralizada no mesmo eixo da mesa e com o nome mais longo ela
  // cobre o painel da frente inteiro (coluna 1 a 54). A formula de medida vem do Target do
  // iPad (a mesma de public/js/office.js), entao mexer no tamanho da fonte ou no lugar de
  // uma das duas placas quebra a regua. O cracha tambem tem de caber na traseira do monitor
  // (colunas 14..42, linhas -3..10 da mesa), senao ele sai da mesa e vira poeira da sala.
  (function () {
    var board = require(path.join(ROOT, 'tools', 'lib', 'board'));
    var medir = new board.Target(1, 1, 1);
    var DESK_XS = [132, 222, 326, 416];
    ['qoder', 'antigravity', 'claude', 'bionic'].forEach(function (agent) {
      var p = capture();
      p.measure = function (str, size) { return medir.measure(str, size); };
      base.plate(p, 132 + 28, 112 + 15, agent);
      var nome = p.rects[0];
      assert.ok(nome, 'plaquinha ' + agent + ': nenhuma placa medida');
      var t = tagRect[0];
      var solapa = t.x < nome.x + nome.w && nome.x < t.x + t.w &&
        t.y < nome.y + nome.h && nome.y < t.y + t.h;
      assert.ok(!solapa, agent + ': o cracha (' + t.x + '..' + (t.x + t.w) + ',' + t.y +
        '..' + (t.y + t.h) + ') cai em cima da plaquinha do nome (' + nome.x + '..' +
        (nome.x + nome.w) + ',' + nome.y + '..' + (nome.y + nome.h) + ')');
    });
    for (var k = 0; k < 12; k++) {
      var r = tagRect[k];
      var dx = DESK_XS[k % 4];
      var dy = 112 + 100 * Math.floor(k / 4);
      assert.ok(r.x >= dx + 14 && r.x + r.w <= dx + 43 && r.y >= dy - 3 && r.y + r.h <= dy + 10,
        'mesa ' + (k + 1) + ': o cracha (' + (r.x - dx) + '..' + (r.x + r.w - dx) + ',' +
        (r.y - dy) + '..' + (r.y + r.h - dy) + ') sai da traseira do monitor');
    }
    console.log('ok  cracha na traseira do monitor: longe da plaquinha do nome dos quatro ' +
      'agentes e dentro da mesa');
  })();

  // Cada agente tem de ter a propria cor na sala: a plaquinha da mesa e o brilho do
  // monitor sao as unicas coisas que dizem, sem ler texto nenhum, de quem e o chat. Sem
  // cor no mapa a plaquinha cai no fallback do tema (a mesma cor do nome da mesa) e o
  // brilho cai na cor do Qoder, entao o quarto agente entra na sala invisivel.
  (function () {
    var board = require(path.join(ROOT, 'tools', 'lib', 'board'));
    var medir = new board.Target(1, 1, 1);
    var cena = new Scene(art);
    var AGENTES = ['qoder', 'antigravity', 'claude', 'bionic'];

    function corDaPlaca(agent) {
      var tinta = null;
      var t = {
        rect: function () {},
        text: function (cx, top, str, color) { tinta = color; },
        measure: function (str, size) { return medir.measure(str, size); }
      };
      cena.plate(t, 200, 120, agent);
      assert.ok(tinta, 'plaquinha de ' + agent + ': nenhuma cor pintada');
      return tinta;
    }

    function corDoBrilho(agent) {
      var visto = [];
      var t = {
        rect: function (x, y, w, h, color) { visto.push(color); },
        grid: function () {}, layer: function (key, w, h, d) { d(this); },
        text: function () {}, speckle: function () {},
        measure: function (str, size) { return medir.measure(str, size); }
      };
      cena.screenGlow(t, { glow: 1, seed: 7, desk: 0, session: { agent: agent } }, T0);
      assert.ok(visto.length > 0, 'brilho de ' + agent + ': nenhuma faixa do monitor pintada');
      return visto[0];
    }

    var cores = {};
    AGENTES.forEach(function (agent) {
      var placa = corDaPlaca(agent);
      assert.ok(/^#[0-9a-f]{6}$/i.test(placa),
        agent + ': a cor da plaquinha nao e um hex de seis: ' + placa);
      assert.strictEqual(placa, corDoBrilho(agent),
        agent + ': a plaquinha (' + placa + ') e o brilho do monitor nao combinam');
      cores[agent] = placa;
    });
    for (var a = 0; a < AGENTES.length; a++) {
      for (var b = a + 1; b < AGENTES.length; b++) {
        assert.notStrictEqual(cores[AGENTES[a]], cores[AGENTES[b]],
          AGENTES[a] + ' e ' + AGENTES[b] + ': os dois agentes tem a mesma cor');
      }
    }
    assert.notStrictEqual(cores.bionic, cena.theme.label,
      'bionic: sem cor no mapa a plaquinha cai no fallback do tema e some na sala');
    console.log('ok  quatro agentes com cor propria: plaquinha e brilho na mesma cor, ' +
      'todas diferentes entre si');
  })();

  function run(count, frames, state) {
    var scene = new Scene(art);
    scene.setConfig({ wanderSec: 4, dozeSec: 6000 });
    var list = [], i;
    for (i = 0; i < count; i++) {
      list.push(sessions.make(art, makeFact({
        id: 'qoder:desk-' + i, label: titles[i], state: state, updatedAt: T0,
        helpers: state === 'working' ? [{ kind: 'sub' }, { kind: 'sup' }] : []
      })));
    }
    var ids = list.map(function (s) { return s.id; });
    var now = T0, walked = 0, marked = 0, visitor = 0;
    for (var f = 0; f < frames; f++) {
      now += 100;
      var t = capture();
      scene.draw(t, list, now);
      var fora = 0, peito = 0, mesa = 0;
      for (i = 0; i < scene.desks.length; i++) {
        var actor = scene.desks[i];
        if (!actor || actor.mode === 'seated') continue;
        fora++;
        if (actor.mode === 'wandering' && actor.moving) walked++;
      }
      for (i = 0; i < t.grids.length; i++) {
        for (var k = 0; k < ids.length; k++) {
          if (t.grids[i].key.indexOf(ids[k] + ':sub:') === 0 ||
            t.grids[i].key.indexOf(ids[k] + ':sup:') === 0) visitor++;
        }
      }
      for (var q = 0; q < t.plates.length; q++) {
        var plate = t.plates[q], owner = rectOf[plate.x + ',' + plate.y];
        if (owner) {
          mesa++;
          var got = stamps(plate, t.inks);
          assert.ok(coberto(got, ref[owner]),
            'quadro ' + f + ': o cracha da mesa ' + owner + ' nao mostra o numero dela');
          assert.strictEqual(got.count, ref[owner].count,
            'quadro ' + f + ': mesa ' + owner + ' com ' + got.count + ' pixels, deviam ser ' + ref[owner].count);
          continue;
        }
        peito++;
        // O dueno do cracha e o ultimo corpo pintado antes dele: `chestMark` sai logo
        // depois do `grid` do proprio boneco, entao a ordem no stream identifica quem
        // vestiu a placa mesmo quando dois bonecos estao em cima um do outro.
        var dono = null, donoId = '';
        for (var g = plate.after - 1; g >= 0 && !dono; g--) {
          var put = t.grids[g];
          if (plate.x < put.x || plate.x + plate.w > put.x + 32 ||
            plate.y < put.y + 26 || plate.y + plate.h > put.y + 40) continue;
          for (k = 0; k < ids.length; k++) {
            if (put.key.indexOf(ids[k] + ':') === 0) { dono = put; donoId = ids[k]; break; }
          }
        }
        assert.ok(dono, 'quadro ' + f + ': cracha em (' + plate.x + ',' + plate.y +
          ') fora do torso de qualquer boneco');
        var esperado = -1;
        for (var z = 0; z < scene.desks.length; z++) {
          if (scene.desks[z] && scene.desks[z].session.id === donoId) esperado = z + 1;
        }
        assert.ok(esperado > 0, 'quadro ' + f + ': cracha num boneco que nao e de mesa nenhuma');
        assert.strictEqual(plate.w, widths[esperado],
          'quadro ' + f + ': o boneco da mesa ' + esperado + ' leva placa de ' + plate.w);
        assert.ok(coberto(stamps(plate, t.inks), ref[esperado]),
          'quadro ' + f + ': o boneco da mesa ' + esperado + ' nao leva o numero dele');
      }
      assert.strictEqual(mesa, 12, 'quadro ' + f + ': ' + mesa + ' crachas de mesa, deviam ser 12');
      assert.strictEqual(peito, fora, 'quadro ' + f + ': ' + peito + ' crachas no peito para ' +
        fora + ' bonecos fora da mesa');
      marked += peito;
    }
    return { walked: walked, marked: marked, visitor: visitor };
  }

  var full = run(12, 900, 'idle');
  assert.ok(full.walked > 200, 'premissa: os bonecos andaram (' + full.walked + ' quadros andando)');
  assert.ok(full.marked > 0, 'premissa: houve boneco fora da mesa');
  console.log('ok  cracha no peito: uma placa por boneco fora da mesa, dentro do torso, ' +
    'com o numero da mesa dele');

  // Mesa vazia tambem leva numero: com 5 chats a sala continua marcada de 1 a 12.
  var half = run(5, 240, 'idle');
  assert.ok(half.marked > 0, 'premissa: com 5 chats ainda houve boneco fora da mesa');
  console.log('ok  doze crachas de mesa por quadro com 5 chats (sete mesas vazias)');

  // Sub e supervisor nao herdam: trabalhando, eles entram em cena (medido abaixo) e o
  // total de placas no peito continua igual ao de avatares fora da mesa.
  var subs = run(12, 600, 'working');
  assert.ok(subs.visitor > 200, 'premissa: sub/sup apareceram na sala (' + subs.visitor + ' quadros)');
  console.log('ok  sub e supervisor sem cracha: so o avatar principal leva o numero');

  // Defeito 1 (crachas se cruzando). A sala dos doze ociosos com passeio de quatro
  // segundos e o pior caso: oito pontos, corredor da esquerda de uma faixa so, e os
  // gargalos (a frente do bufe, a porta, a linha do sofa) viram fila. O criterio e o
  // mesmo do print: |dx| < 14 e |dfundo| < 12 = os dois numeros se tapam. A ces tem
  // um teto de gente na rua (config.maxOut) e uma ces de passagem por faixa; sem o
  // teto os doze entupiam os gargalos e 34% dos quadros saiam com placa sobre placa.
  (function transito() {
    var scene = new Scene(art);
    scene.setConfig({ wanderSec: 4, dozeSec: 999999999 });
    var list = [];
    for (var i = 0; i < 12; i++) {
      list.push(sessions.make(art, makeFact({ id: 'qoder:tr-' + i, label: titles[i], state: 'idle', updatedAt: T0 })));
    }
    var now = T0, frames = 0, bad = 0, out = 0, most = 0, walk = 0;
    for (var f = 0; f < 6000; f++) {
      now += 100;
      scene.draw(capture(), list, now);
      if (f < 300) continue;
      var many = [];
      for (i = 0; i < scene.desks.length; i++) {
        var actor = scene.desks[i];
        if (!actor) continue;
        if (actor.mode !== 'seated' && actor.mode !== 'pulling') many.push(actor);
        for (var w = 0; w < actor.visitors.length; w++) {
          if (actor.visitors[w].mode !== 'active') many.push(actor.visitors[w]);
        }
        if (actor.moving) walk++;
      }
      frames++;
      out += many.length;
      if (many.length > most) most = many.length;
      for (i = 0; i < many.length; i++) {
        for (var j = i + 1; j < many.length; j++) {
          if (Math.abs(many[i].x - many[j].x) < 14 && Math.abs(many[i].feet - many[j].feet) < 12) {
            bad++;
            break;
          }
        }
      }
    }
    assert.ok(bad * 100 / frames < 8, 'defeito 1: ' + bad + ' de ' + frames +
      ' quadros tem dois crachas se cruzando');
    assert.ok(most <= scene.config.maxOut + 2, 'teto de gente na rua estourou: ' + most +
      ' bonecos ao mesmo tempo para maxOut ' + scene.config.maxOut);
    assert.ok(out / frames >= 2, 'premissa: a sala continua com gente passeando (' +
      (out / frames).toFixed(2) + ' na rua)');
    assert.ok(walk / frames >= 1, 'premissa: a sala anda, nao so para (' +
      (walk / frames).toFixed(2) + ' andando)');
    console.log('ok  transito: ' + bad + ' de ' + frames + ' quadros com placa sobre placa (' +
      (bad * 100 / frames).toFixed(1) + '%), media ' + (out / frames).toFixed(2) +
      ' na rua com pico ' + most);
  })();
})();

// 14. Prisma de SIDE. A janela lateral (side task) do Qoder ganha um cartao dobrado em
// pe no tampo, escrito SIDE / TASK, que o boneco carrega na mao ao entrar e ao sair —
// fechar a janela tira a mesa da sala, entao o prisma vai embora com ele. A regua mede o
// desenho real: o cartao tem de caber no tampo longe do numero da mesa, da pilha de
// tokens, do teclado do sub e da plaquinha do agente, as duas linhas tem de sair da
// tabela de glifos ponto a ponto, e cada mesa lateral mostra exatamente um cartao por
// quadro, no lugar certo para o modo do boneco.
(function () {
  var PLATE = '#e9e6dd';
  var INK = '#1a1a22';
  var W = 17, H = 13, LX = 1, LY = -1, HX = 24, HY = 14;
  var LINE1 = 1, LINE2 = 7, GW = 3, GH = 5, GAP = 1;
  // Copia da PRISM_FONT de public/js/scene.js: a regua compara o quadro desenhado com
  // esta tabela, entao mudar a fonte sem re-medir a largura do tampo quebra aqui.
  var FONT = {
    S: ['.##', '#..', '.#.', '..#', '##.'],
    I: ['###', '.#.', '.#.', '.#.', '###'],
    D: ['##.', '#.#', '#.#', '#.#', '##.'],
    E: ['###', '#..', '##.', '#..', '###'],
    K: ['#.#', '##.', '#..', '##.', '#.#'],
    T: ['###', '.#.', '.#.', '.#.', '.#.'],
    A: ['.#.', '#.#', '###', '#.#', '#.#']
  };
  var DESK_XS = [132, 222, 326, 416];
  var FIRST_DESK_Y = 112, ROW_PITCH = 100;
  var ARTE_TOP = 4, ARTE_H = 36;   // a mesa 56x36 desenhada em (dx, dy-4)
  var PLATE_TOP = 15, TOWER_COL = 40, KB_COL = 44;

  var NOMES = ['Ideias para visual fluido', 'Dominios para blog', 'Explicacao sobre sprites',
    'Conectar agente Artcraft', 'Iniciar novo projeto', 'Modelos de IA locais',
    'App penttest corretores', 'Instalacao local de IAs'];

  function olho() {
    var t = {
      faces: [], badges: [], dots: [], rects: [], texts: [],
      rect: function (x, y, w, h, color) {
        t.rects.push({ x: x, y: y, w: w, h: h });
        if (color === INK && w === 1 && h === 1) t.dots.push(x + ',' + y);
        if (color !== PLATE) return;
        if (w === W && h === H) t.faces.push({ x: x, y: y, w: W, h: H });
        else if (h === 9 && (w === 7 || w === 13)) t.badges.push({ x: x, y: y, w: w, h: h });
      },
      text: function (cx, y, str) { t.texts.push(str); },
      grid: function () {}, layer: function (k, w, h, d) { d(this); },
      speckle: function () {}, measure: function () { return 0; }
    };
    return t;
  }

  // O conjunto de pontos que a tabela acima produz para `word` com o canto em (x,y).
  function esperado(x, y, word) {
    var out = [];
    for (var i = 0; i < word.length; i++) {
      var rows = FONT[word.charAt(i)];
      assert.ok(rows, 'premissa: a fonte do prisma nao tem a letra ' + word.charAt(i));
      for (var r = 0; r < rows.length; r++) {
        for (var c = 0; c < rows[r].length; c++) {
          if (rows[r].charAt(c) === '#') out.push((x + i * (GW + GAP) + c) + ',' + (y + r));
        }
      }
    }
    return out;
  }

  function iguais(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function tem(list, x, y) {
    for (var k = 0; k < list.length; k++) if (list[k].x === x && list[k].y === y) return true;
    return false;
  }

  function solapa(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  var base = new Scene(art);
  function lateral(extra) {
    return sessions.make(art, makeFact(Object.assign({ side: true }, extra)));
  }

  // A) Uma mesa por vez: o cartao no tampo nao briga com nada e o texto cabe inteiro.
  for (var i = 0; i < 12; i++) {
    var dx = DESK_XS[i % 4], dy = FIRST_DESK_Y + Math.floor(i / 4) * ROW_PITCH;
    var e = olho();
    base.prismOnDesk(e, { desk: i, mode: 'seated', session: lateral() });
    assert.strictEqual(e.faces.length, 1, 'mesa ' + (i + 1) + ': o prisma nao apareceu no tampo');
    var f = e.faces[0];
    assert.strictEqual(f.x, dx + LX, 'mesa ' + (i + 1) + ': coluna do cartao ' + (f.x - dx));
    assert.strictEqual(f.y, dy + LY, 'mesa ' + (i + 1) + ': linha do cartao ' + (f.y - dy));
    assert.ok(f.x >= dx && f.x + W <= dx + 56, 'mesa ' + (i + 1) + ': o cartao sai da mesa');
    assert.ok(f.y >= dy - ARTE_TOP && f.y + H <= dy - ARTE_TOP + ARTE_H,
      'mesa ' + (i + 1) + ': o cartao sai da arte da mesa');
    assert.ok(f.y + H <= dy + PLATE_TOP, 'mesa ' + (i + 1) + ': o cartao desce sobre a ' +
      'plaquinha do agente (linha ' + (f.y + H - dy) + ' para o painel em ' + PLATE_TOP + ')');
    assert.ok(f.x + W <= dx + TOWER_COL, 'mesa ' + (i + 1) + ': o cartao invade a pilha ' +
      'de tokens (coluna ' + (f.x + W - dx) + ' para a torre em ' + TOWER_COL + ')');
    assert.ok(f.x + W <= dx + KB_COL, 'mesa ' + (i + 1) + ': o cartao invade o teclado do sub');

    var tg = olho();
    base.deskTag(tg, i);
    assert.strictEqual(tg.badges.length, 1, 'mesa ' + (i + 1) + ': nenhum numero na mesa');
    assert.ok(!solapa(f, tg.badges[0]), 'mesa ' + (i + 1) + ': o cartao cobre o numero da mesa');

    ['qoder', 'antigravity', 'claude', 'bionic'].forEach(function (agent) {
      var pe = olho();
      base.plate(pe, dx + 28, dy + PLATE_TOP, agent);
      assert.ok(pe.rects.length > 0, 'mesa ' + (i + 1) + ': plaquinha de ' + agent + ' sem placa');
      assert.ok(!solapa(f, pe.rects[0]), 'mesa ' + (i + 1) + ': o cartao cobre a plaquinha ' +
        'de ' + agent + ' (' + pe.rects[0].x + '..' + (pe.rects[0].x + pe.rects[0].w) + ',' +
        pe.rects[0].y + '..' + (pe.rects[0].y + pe.rects[0].h) + ')');
    });

    // SIDE / TASK como glifos de uma celula por ponto, e nada de fonte do sistema.
    assert.deepStrictEqual(e.texts, [], 'mesa ' + (i + 1) + ': o cartao usou target.text, ' +
      'que no iPad 2 e Arial de 6 px e no render do PC cai em pontos de 1,28 px');
    var linhas = esperado(f.x + 1, f.y + LINE1, 'SIDE').concat(esperado(f.x + 1, f.y + LINE2, 'TASK'));
    assert.ok(iguais(e.dots.slice().sort(), linhas.slice().sort()), 'mesa ' + (i + 1) + ': os ' +
      'pontos do cartao nao sao a tabela de glifos (' + e.dots.length + ' para ' + linhas.length + ')');
    var topo = 1e9, fundo = -1e9, esq = 1e9, dir = -1e9;
    for (var d = 0; d < e.dots.length; d++) {
      var p = e.dots[d].split(',');
      topo = Math.min(topo, +p[1]);
      fundo = Math.max(fundo, +p[1]);
      esq = Math.min(esq, +p[0]);
      dir = Math.max(dir, +p[0]);
    }
    assert.ok(esq >= f.x + 1 && dir <= f.x + W - 2, 'mesa ' + (i + 1) + ': a letra encosta na ' +
      'borda do cartao (' + (esq - f.x) + '..' + (dir - f.x) + ' para a face 1..' + (W - 2) + ')');
    assert.ok(topo >= f.y + 1 && fundo <= f.y + H - 2, 'mesa ' + (i + 1) + ': a letra sai da face ' +
      '(' + (topo - f.y) + '..' + (fundo - f.y) + ' para a face 1..' + (H - 2) + ')');
    assert.strictEqual(fundo - topo + 1, LINE2 - LINE1 + GH, 'mesa ' + (i + 1) + ': as duas linhas ' +
      'nao somam ' + (LINE2 - LINE1 + GH) + ' celulas de altura');
    assert.strictEqual(dir - esq + 1, GW * 4 + GAP * 3, 'mesa ' + (i + 1) + ': a palavra nao tem ' +
      (GW * 4 + GAP * 3) + ' celuras de largura');
  }

  // Cartao parado nao e cartao mudo: com chat comum do lado ele nao aparece.
  var limpa = olho();
  base.prismOnDesk(limpa, { desk: 0, mode: 'seated', session: sessions.make(art, makeFact()) });
  assert.strictEqual(limpa.faces.length, 0, 'mesa de chat comum ganhou prisma');
  var semSessao = olho();
  base.prismOnDesk(semSessao, { desk: 0, mode: 'seated', session: null });
  base.prismInHand(semSessao, { desk: 0, mode: 'leaving', session: null, x: 100, feet: 200 });
  assert.strictEqual(semSessao.faces.length, 0, 'mesa sem sessao draw prisma');
  console.log('ok  prisma no tampo: dentro da mesa, longe do numero, da pilha, do teclado ' +
    'e da plaquinha, com SIDE / TASK em glifos de uma celula por ponto');

  // B) A sala viva: um cartao por mesa lateral por quadro, no tampo ou na mao conforme o
  //    modo, e o cartao carregado nunca tapa um numero de peito nem o da mesa vizinha.
  var live = new Scene(art);
  live.setConfig({ wanderSec: 4, dozeSec: 999999999 });
  var lista = [];
  for (i = 0; i < 8; i++) {
    lista.push(sessions.make(art, makeFact({ id: 'qoder:pr-' + i, label: NOMES[i],
      state: 'idle', updatedAt: T0, side: i % 2 === 0 })));
  }
  var now = T0, noTampo = 0, naMao = 0, quadros = 0, cruzou = 0, modos = {};
  for (var fr = 0; fr < 1500; fr++) {
    now += 100;
    var eye = olho();
    live.draw(eye, lista, now);
    var espera = 0;
    for (i = 0; i < live.desks.length; i++) {
      var actor = live.desks[i];
      if (!actor || !actor.session || !actor.session.side) continue;
      espera++;
      modos[actor.mode] = (modos[actor.mode] || 0) + 1;
      if (actor.mode === 'entering' || actor.mode === 'leaving') {
        assert.ok(tem(eye.faces, Math.round(actor.x) + HX, Math.round(actor.feet) - HY - H),
          'quadro ' + fr + ': a mesa ' + (i + 1) + ' esta ' + actor.mode + ' sem prisma na mao');
        naMao++;
      } else {
        assert.ok(tem(eye.faces, DESK_XS[i % 4] + LX, FIRST_DESK_Y + Math.floor(i / 4) * ROW_PITCH + LY),
          'quadro ' + fr + ': a mesa ' + (i + 1) + ' (' + actor.mode + ') sem prisma no tampo');
        noTampo++;
      }
    }
    assert.strictEqual(eye.faces.length, espera, 'quadro ' + fr + ': ' + eye.faces.length +
      ' cartoes na sala para ' + espera + ' mesas laterais');
    quadros++;
    for (i = 0; i < eye.faces.length; i++) {
      var passou = false;
      for (var k = 0; k < eye.badges.length; k++) if (solapa(eye.faces[i], eye.badges[k])) passou = true;
      if (passou) cruzou++;
    }
  }
  assert.ok(noTampo > 200, 'premissa: houve prisma em pe no tampo (' + noTampo + ' quadros)');
  assert.ok(naMao > 0, 'premissa: houve prisma carregado (' + naMao + ' quadros)');
  assert.ok(cruzou * 100 / quadros < 5, 'o prisma tapou um numero em ' + cruzou + ' de ' +
    quadros + ' quadros');
  console.log('ok  prisma na sala viva: um por mesa lateral, ' + noTampo + ' quadros no tampo, ' +
    naMao + ' na mao, ' + cruzou + '/' + quadros + ' com cartao sobre algum numero');

  // C) Fechou a janela: o dono sai carregando o cartao, a mesa fica limpa e o prisma nao
  //    aparece em dois lugares ao mesmo tempo.
  (function fecha() {
    var sc = new Scene(art);
    sc.setConfig({ wanderSec: 9999, dozeSec: 999999999 });
    var um = [sessions.make(art, makeFact({ id: 'qoder:prisma-close', label: 'Janela lateral',
      state: 'idle', updatedAt: T0, side: true }))];
    var relogio = T0, dono = null, passos = 0, e;
    function quem() {
      for (var k = 0; k < sc.desks.length; k++) {
        if (sc.desks[k] && sc.desks[k].id === 'qoder:prisma-close') return sc.desks[k];
      }
      return null;
    }
    while ((!dono || dono.mode !== 'seated') && passos++ < 900) {
      sc.draw(olho(), um, relogio += 100);
      dono = quem();
    }
    assert.ok(dono && dono.mode === 'seated', 'premissa: o boneco da janela lateral sentou');
    var slotX = DESK_XS[dono.desk % 4] + LX;
    var slotY = FIRST_DESK_Y + Math.floor(dono.desk / 4) * ROW_PITCH + LY;
    e = olho();
    sc.draw(e, um, relogio += 100);
    assert.strictEqual(e.faces.length, 1, 'sentado: prisma nao unico');
    assert.ok(tem(e.faces, slotX, slotY), 'sentado sem prisma no tampo');

    // O chat fechou. A cena so olha a sala quando a lista e outra, entao a mesa
    // vazia tem de ser um array novo — reaproveitar o velho deixaria o boneco sentado.
    um = [];
    var levou = 0, ainda = 0, dois = 0;
    while ((dono = quem()) && passos++ < 3000) {
      relogio += 100;
      e = olho();
      sc.draw(e, um, relogio);
      if (dono.mode !== 'leaving') continue;
      if (tem(e.faces, Math.round(dono.x) + HX, Math.round(dono.feet) - HY - H)) levou++;
      if (tem(e.faces, slotX, slotY)) ainda++;
      if (e.faces.length > 1) dois++;
    }
    assert.ok(!dono, 'premissa: o boneco saiu da sala');
    assert.ok(levou > 20, 'ele saiu sem carregar o prisma (' + levou + ' quadros na mao)');
    assert.strictEqual(ainda, 0, 'o prisma ficou em pe na mesa enquanto ele saia');
    assert.strictEqual(dois, 0, 'o prisma apareceu em dois lugares no mesmo quadro');
    e = olho();
    sc.draw(e, um, relogio += 100);
    assert.strictEqual(e.faces.length, 0, 'a mesa continuou com prisma depois da saida');
    console.log('ok  fechar a janela: ' + levou + ' quadros carregando o prisma ate a porta e a ' +
      'mesa devolvida limpa');
  })();
})();

console.log('\nok: cena otimizada e cache validado.');
