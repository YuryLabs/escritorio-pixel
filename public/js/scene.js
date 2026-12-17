(function (root, factory) {
  'use strict';
  var compose = (typeof module === 'object' && module.exports) ? require('./compose') : root.Compose;
  var view = (typeof module === 'object' && module.exports) ? require('./view') : root.View;
  var api = factory(compose, view);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Scene = api;
}(typeof window !== 'undefined' ? window : this, function (Compose, View) {
  'use strict';

  // Tudo em celulas da arte @4x. A sala tem 512 x 384 celulas, o que da
  // exatamente 1024 x 768 pixels com 2 pixels por celula.
  var ROOM_W = 512;
  var ROOM_H = 384;
  var WALL_H = 56;
  var COLS = 4;
  var ROWS = 3;
  var DESK_W = 56;
  var DESK_XS = [132, 222, 326, 416];
  var ROW_PITCH = 100;
  var FIRST_DESK_Y = 112;
  var DOOR_X = -12;
  var DOOR_Y = 182;
  var AISLE_X = 100;
  var CENTER_AISLE_X = 290;
  // O corpo de um boneco em pe tem 32 celulas de largura: e por ela que se decide
  // se um corredor esta livre das mesas.
  var BODY_W = 32;
  // Cada corredor tem duas faixas, para dois bonecos nao andarem um em cima do
  // outro. No da esquerda as duas faixas nao se encostam (um corpo inteiro de
  // folga). No do meio o corredor tem 48 celulas para dois corpos de 32, entao
  // as faixas ficam a 14 celulas uma da outra: quem passa por tras fica coberto
  // pela metade, mas na ordem certa.
  var AISLE_LANES = [AISLE_X, AISLE_X - BODY_W];
  var CENTER_LANES = [279, 293];
  // Na faixa por tras da propria fileira a segunda faixa anda 8 celulas acima.
  var LANE_FEET_GAP = 8;
  // Quem entra pela porta enquanto outro boneco ainda esta saindo dela comeca
  // mais para fora da tela, para nao entrar em cima dele.
  var DOOR_GAP = 44;

  // Temas de cor do escritorio (padrao "tokyo-night").
  var THEMES = {
    'tokyo-night': {
      wall: '#1a1b26',
      trim: '#414868',
      carpet: '#24283b',
      carpetLight: '#303448',
      carpetDark: '#1a1c2a',
      rugFill: '#212538',
      rugEdge: '#2f354d',
      loungeFill: '#2b273c',
      loungeEdge: '#3e3854',
      sleepZ: '#7dcfff',
      attention: '#e0af68',
      replied: '#7aa2f7',
      thinking: '#a9b1d6',
      label: '#a9b1d6',
      notice: '#767da6',
      balloon: '#1f2335',
      repliedInk: '#c0caf5'
    },
    midnight: {
      wall: '#0d0f17',
      trim: '#262b40',
      carpet: '#121521',
      carpetLight: '#191d2e',
      carpetDark: '#0b0d14',
      rugFill: '#151928',
      rugEdge: '#232942',
      loungeFill: '#191624',
      loungeEdge: '#2a253d',
      sleepZ: '#65a8d6',
      attention: '#c99754',
      replied: '#6384cc',
      thinking: '#8b93b8',
      label: '#8b93b8',
      notice: '#61688a',
      balloon: '#131624',
      repliedInk: '#a5b0d6'
    },
    nord: {
      wall: '#242933',
      trim: '#4c566a',
      carpet: '#2e3440',
      carpetLight: '#3b4252',
      carpetDark: '#232831',
      rugFill: '#2b313c',
      rugEdge: '#434c5e',
      loungeFill: '#323846',
      loungeEdge: '#4c566a',
      sleepZ: '#88c0d0',
      attention: '#ebcb8b',
      replied: '#81a1c1',
      thinking: '#d8dee9',
      label: '#d8dee9',
      notice: '#8fa1b3',
      balloon: '#262b36',
      repliedInk: '#eceff4'
    },
    'amber-dark': {
      wall: '#1b1612',
      trim: '#4a3a2d',
      carpet: '#241d17',
      carpetLight: '#30271f',
      carpetDark: '#191410',
      rugFill: '#211a14',
      rugEdge: '#3d3025',
      loungeFill: '#2c221a',
      loungeEdge: '#4a392b',
      sleepZ: '#d9a86c',
      attention: '#f0b860',
      replied: '#c9925a',
      thinking: '#d9c5b2',
      label: '#d9c5b2',
      notice: '#9e8a78',
      balloon: '#1f1914',
      repliedInk: '#f0dec8'
    },
    light: {
      wall: '#dfe4ee',
      trim: '#9aa5be',
      carpet: '#cfd6e4',
      carpetLight: '#dce2ee',
      carpetDark: '#bcc5d6',
      rugFill: '#c2cbdc',
      rugEdge: '#9eaac2',
      loungeFill: '#c7c2d6',
      loungeEdge: '#a29bb8',
      sleepZ: '#3d6ea8',
      attention: '#b56e12',
      replied: '#3a66b0',
      thinking: '#36415c',
      label: '#2a3042',
      notice: '#525c75',
      balloon: '#eef2f9',
      repliedInk: '#2a3042'
    }
  };
  var COLORS = THEMES['tokyo-night'];
  var VALID_VIEWS = { niteroi: 1, tokyo: 1, paris: 1, nyc: 1, cairo: 1, space: 1, none: 1 };

  // Traducao dos textos de balao (session.doing vem em pt-BR do servidor).
  var DOING_I18N = {
    en: {
      respondeu: 'replied',
      'esperando você': 'waiting for you',
      erro: 'error',
      pensando: 'thinking',
      arrumando: 'tidying up',
      carregando: 'loading',
      subtarefa: 'subtask',
      trabalhando: 'working'
    },
    es: {
      respondeu: 'respondió',
      'esperando você': 'esperándote',
      erro: 'error',
      pensando: 'pensando',
      arrumando: 'ordenando',
      carregando: 'cargando',
      subtarefa: 'subtarea',
      trabalhando: 'trabajando'
    }
  };

  // A cor de cada agente na plaquinha da mesa.
  var AGENT_COLORS = { qoder: '#7aa2f7', antigravity: '#bb9af7', claude: '#e0af68' };

  // A plaquinha fica no painel da frente da mesa (linhas 19 a 27 da arte).
  var PLATE_Y = 15;
  var PLATE_H = 9;
  var PLATE_TEXT = 5.5;

  // O nome do chat fica embaixo da mesa e sempre dentro da largura dela: uma
  // linha quando cabe; senao, duas linhas com a letra encolhida. Nunca corta.
  var LABEL_TOP = 33;
  var LABEL_SIZE = 8;    // 16 px
  var LABEL_MIN = 5.5;   // 11 px: uma linha
  var LABEL_MIN2 = 5;    // 10 px: duas linhas
  var LABEL_FLOOR = 1;   // 2 px: ultimo recurso, para o nome nunca ser cortado

  // O que cada estado do Clawd vira na cena.
  var WORKING = { working: 1, executing: 1, juggling: 1 };
  var NEEDS_ACTION = { error: 1, notification: 1 };
  var REPLIED = { attention: 1 };

  var TYPING_MS = 125;
  var FAST_MS = 33;      // ~30 fps: andando, sentando ou folha voando
  var WORK_MS = 50;      // ~20 fps: trabalhando / brilho pulsando
  var SLOW_MS = 100;     // 10 fps: esperando, pensando, cochilando
  var SETTLE_MS = 260;   // acomodar na cadeira ao sentar
  var PULL_MS = 380;     // puxar a cadeira antes de sentar
  var TOKEN_POP_MS = 450;// folhinha voando para a pilha
  var WALK_ACCEL = 0.00025; // aceleracao suave (celulas/ms^2)
  var WALK_DECEL_DIST = 18; // distancia em que comeca a frear antes do destino
  var WALK_STEP_CELLS = 12; // 96 celulas / 8 quadros = 12 celulas por quadro
  var CLOCK_CX = 46;     // centro do wall_clock (x=32+14, y=8+14)
  var CLOCK_CY = 22;
  // O brilho do monitor de quem trabalha: acende em 400 ms, apaga em 600 ms,
  // pulsa devagar e fica fraco (conforto visual).
  var GLOW_IN_MS = 400;
  var GLOW_OUT_MS = 600;
  var GLOW_PULSE_MS = 1800;
  var GLOW_BASE = 0.4;
  var GLOW_SWING = 0.1;
  var GLOW_TYPE = 0.06;
  var GLOW_BANDS = [0.6, 0.45, 0.3, 0.18, 0.08];
  var GLOW_BAND_H = 4;
  var MONITOR_X = 11;  // coluna do monitor no sprite da mesa
  var MONITOR_W = 34;
  var Z_CYCLE_MS = 2400;
  var Z_RISE_MS = 2000;
  var Z_MAX_RISE = 4;
  var THOUGHT_MS = 1200;

  // O balao do que o chat esta fazendo fica em cima da cabeca, entre o boneco e
  // o nome da mesa de cima. O "!" de quem precisa do usuario pulsa devagar.
  var BALLOON_TOP = 54;
  var BALLOON_H = 12;
  var BALLOON_MAX = 72;
  var BALLOON_TEXT = 5.5;
  var BLINK_MS = 1200;

  // Vida fora da mesa: cochila parado ha 15 s, levanta e passeia depois de
  // 3 minutos sem atividade, e volta assim que o chat volta a trabalhar.
  var DOZE_MS = 15000;
  var IDLE_MS = 180000;
  // A animacao de caminhar do pixtuoid: 8 quadros de 220 ms, andando 24 pixels
  // da arte 1x (96 celulas da @4x) a cada ciclo.
  var WALK_MS = 220;
  var WALK_SPEED = 96 / (8 * WALK_MS);
  var WALK_FRAMES = 8;
  // Os bonecos entram e saem pela borda esquerda da tela.
  var ENTER_X = -36;
  // Quantos "tokens" de trabalho cada altura da pilha na mesa representa.
  var TOWER_STEPS = [4, 16, 48];

  // Glifos de 1 pixel da arte base; cada pixel vale 4 celulas da arte @4x.
  var SLEEP_Z = ['##', '.#', '##'];
  // O "!" de dentro do balao e menor: cada pixel vale 2 celulas.
  var SMALL_MARK = ['.#.', '.#.', '.#.', '...', '.#.'];

  var DECOR = [
    { sprite: 'plant', x: 4, y: 28 },
    { sprite: 'wall_clock', x: 32, y: 8 },
    { sprite: 'notice_board', x: 452, y: 10 },
    { sprite: 'plant_flower', x: 484, y: 32 }
  ];

  var STUDIO_FURNITURE = [
    { sprite: 'pantry_small', x: 10, y: 62 },
    { sprite: 'desk_cup', x: 30, y: 70 },
    { sprite: 'water_cooler', x: 92, y: 60 },
    { sprite: 'coat_rack', x: 6, y: 114 },
    { sprite: 'plant_tall', x: 6, y: 204 },
    { sprite: 'meeting_sofa', x: 16, y: 266 },
    { sprite: 'meeting_table', x: 34, y: 304 },
    { sprite: 'floor_lamp', x: 94, y: 250 },
    { sprite: 'bookshelf', x: 12, y: 326 },
    { sprite: 'printer', x: 482, y: 136 },
    { sprite: 'plant_tall', x: 486, y: 332 }
  ];

  var WANDER_SPOTS = [
    { name: 'coffee', x: 34, feet: 108, dx: 0, dy: -1, minPause: 5000, maxPause: 8500 },
    { name: 'water', x: 84, feet: 106, dx: 0, dy: -1, minPause: 3500, maxPause: 6500 },
    { name: 'window_left', x: 64, feet: 94, dx: 0, dy: -1, minPause: 5500, maxPause: 9000 },
    { name: 'window_center', x: 284, feet: 86, dx: 0, dy: -1, minPause: 5500, maxPause: 9500 },
    { name: 'sofa', x: 56, feet: 262, dx: 0, dy: 1, minPause: 5500, maxPause: 9500 },
    { name: 'bookshelf', x: 62, feet: 344, dx: -1, dy: 0, minPause: 4500, maxPause: 8000 },
    { name: 'coat_rack', x: 42, feet: 150, dx: -1, dy: 0, minPause: 3000, maxPause: 5500 },
    { name: 'aisle_mid', x: 280, feet: 224, dx: 0, dy: 1, minPause: 3000, maxPause: 5500 }
  ];

  function hash(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function isTypingBurst(actor, now) {
    var t = (now + actor.seed % 2600) % 2600;
    return t < 2150;
  }

  function typingFrame(actor, now) {
    if (!isTypingBurst(actor, now)) return -1;
    return Math.floor((now + actor.seed % (TYPING_MS * 2)) / 105) % 2;
  }

  function deskX(index) { return DESK_XS[index % COLS]; }
  function deskY(index) { return FIRST_DESK_Y + Math.floor(index / COLS) * ROW_PITCH; }
  // O boneco em pe fica com os pes na mesma linha do boneco sentado.
  function seatX(index) { return deskX(index) + 12; }
  function seatFeet(index) { return deskY(index) + 8; }
  // Corredores: o da esquerda (entre a parede e a ilha 1) e o do meio (entre as
  // duas ilhas). A "zona" de um corredor e a faixa de x em que o corpo inteiro
  // do boneco cabe fora das mesas.
  var ISLAND1_RIGHT = DESK_XS[1] + DESK_W;
  function zoneOf(x) {
    if (x <= AISLE_X) return 'left';
    if (x >= ISLAND1_RIGHT && x + BODY_W <= DESK_XS[2]) return 'center';
    return 'island';
  }
  // Por qual corredor se chega a um destino: o da esquerda para a porta, o cafe
  // e a metade esquerda da ilha 1; o do meio para o resto.
  function aisleZoneFor(x) {
    var zone = zoneOf(x);
    if (zone === 'island') return x < 205 ? 'left' : 'center';
    return zone;
  }
  // O x da faixa `lane` (0 ou 1) dentro do corredor.
  function aisleX(zone, lane) {
    return zone === 'left' ? AISLE_LANES[lane ? 1 : 0] : CENTER_LANES[lane ? 1 : 0];
  }
  // A linha de pes em que o boneco atravessa por tras das mesas da propria
  // fileira (desenhado antes delas, a frente da mesa o cobre).
  function laneY(row) { return FIRST_DESK_Y + row * ROW_PITCH + 6; }
  function inBand(feet, row) {
    var y = FIRST_DESK_Y + row * ROW_PITCH;
    return feet >= y - 12 && feet <= y + 12;
  }

  // Caminho em corredor: so anda na vertical dentro dos corredores e na
  // horizontal por tras da propria fileira (ou dentro de um corredor). Nunca
  // atravessa uma mesa. `lane` (0 ou 1) escolhe a faixa do corredor e a altura
  // da faixa da fileira, para dois bonecos nao andarem um em cima do outro.
  function route(fromX, fromFeet, toX, toFeet, row, lane) {
    var x = fromX;
    var f = fromFeet;
    var pts = [];
    var fromZone = zoneOf(x);
    var toZone = zoneOf(toX);
    var laneFeet = laneY(row) - (lane ? LANE_FEET_GAP : 0);

    if (fromZone === 'island' && inBand(f, row) && inBand(toFeet, row)) {
      return [{ x: toX, feet: toFeet }];
    }
    if (fromZone !== 'island' && fromZone === toZone) {
      if (f !== toFeet) pts.push({ x: x, feet: toFeet });
      pts.push({ x: toX, feet: toFeet });
      return pts;
    }

    var here = aisleX(fromZone, lane);
    var arrive = aisleX(aisleZoneFor(toX), lane);
    if (fromZone === 'island') {
      if (f !== laneFeet) { pts.push({ x: x, feet: laneFeet }); f = laneFeet; }
    } else {
      if (x !== here) { pts.push({ x: here, feet: f }); x = here; }
    }
    if (x !== arrive) {
      if (f !== laneFeet) { pts.push({ x: x, feet: laneFeet }); f = laneFeet; }
      pts.push({ x: arrive, feet: laneFeet });
      x = arrive;
      f = laneFeet;
    }
    if (f !== toFeet) { pts.push({ x: x, feet: toFeet }); f = toFeet; }
    pts.push({ x: toX, feet: toFeet });
    return pts;
  }

  function pathToDesk(fromX, fromFeet, desk, tx, tf, lane) {
    return route(fromX, fromFeet, tx, tf, Math.floor(desk / COLS), lane);
  }

  function pathToDoor(fromX, fromFeet, desk, lane) {
    return route(fromX, fromFeet, DOOR_X, DOOR_Y, Math.floor(desk / COLS), lane);
  }

  function setPath(entity, pts) {
    entity.waypoints = pts.slice(1);
    entity.goalX = pts[0].x;
    entity.goalFeet = pts[0].feet;
  }

  function towerLevel(tokens) {
    var level = 0;
    for (var i = 0; i < TOWER_STEPS.length; i++) {
      if (tokens >= TOWER_STEPS[i]) level = i + 1;
    }
    return level;
  }

  function sameSlots(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    var count = 0;
    var key;
    for (key in a) {
      if (Object.prototype.hasOwnProperty.call(a, key)) {
        if (a[key] !== b[key]) return false;
        count++;
      }
    }
    for (key in b) {
      if (Object.prototype.hasOwnProperty.call(b, key)) count--;
    }
    return count === 0;
  }

  function isNightDimHour(now, start, end) {
    var h = new Date(now).getHours();
    if (start === end) return true;
    if (start < end) return h >= start && h < end;
    return h >= start || h < end;
  }

  function Scene(art) {
    this.art = art;
    // As 12 mesas fixas do estudio (2 ilhas de 2x3), cada uma com ator ou null.
    this.desks = [];
    for (var i = 0; i < COLS * ROWS; i++) this.desks.push(null);
    this.grids = {};
    this.palettes = {};
    this.supPal = null;
    this.subPals = {};
    this.notice = '';
    this.config = {
      lang: 'pt-BR',
      theme: 'tokyo-night',
      windowView: 'niteroi',
      dozeSec: 15,
      wanderSec: 180,
      showHelpers: true,
      showTokens: true,
      showBalloons: true,
      nightDim: false,
      nightDimStart: 22,
      nightDimEnd: 6
    };
    this.theme = THEMES['tokyo-night'];
    this.dozeMs = DOZE_MS;
    this.idleMs = IDLE_MS;
    this.lastNow = null;
    this.lastSessions = null;
    this.labelCache = {};
    this.labelCount = 0;
    this.labelProbe = -1;
    this.measureCache = {};
    this.measureCount = 0;
  }

  Scene.prototype.setConfig = function (cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.theme === 'string' && THEMES[cfg.theme]) {
      if (this.config.theme !== cfg.theme) this.amber = null;
      this.config.theme = cfg.theme;
      this.theme = THEMES[cfg.theme];
    }
    if (typeof cfg.windowView === 'string' && VALID_VIEWS[cfg.windowView]) {
      this.config.windowView = cfg.windowView;
    }
    if (Number(cfg.dozeSec) > 0) {
      this.config.dozeSec = Number(cfg.dozeSec);
      this.dozeMs = this.config.dozeSec * 1000;
    }
    if (Number(cfg.wanderSec) > 0) {
      this.config.wanderSec = Number(cfg.wanderSec);
      this.idleMs = this.config.wanderSec * 1000;
    }
    if (typeof cfg.showHelpers === 'boolean') this.config.showHelpers = cfg.showHelpers;
    if (typeof cfg.showTokens === 'boolean') this.config.showTokens = cfg.showTokens;
    if (typeof cfg.showBalloons === 'boolean') this.config.showBalloons = cfg.showBalloons;
    if (typeof cfg.nightDim === 'boolean') this.config.nightDim = cfg.nightDim;
    if (typeof cfg.nightDimStart === 'number') this.config.nightDimStart = cfg.nightDimStart;
    if (typeof cfg.nightDimEnd === 'number') this.config.nightDimEnd = cfg.nightDimEnd;
    if (cfg.lang === 'pt-BR' || cfg.lang === 'en' || cfg.lang === 'es') {
      this.config.lang = cfg.lang;
    }
  };

  Scene.prototype.translateDoing = function (text) {
    if (!text || this.config.lang === 'pt-BR') return text;
    var map = DOING_I18N[this.config.lang];
    return (map && map[text]) ? map[text] : text;
  };

  Scene.prototype.translateLabel = function (text) {
    if (!text || this.config.lang === 'pt-BR') return text;
    if (/^teste \d+$/.test(text)) {
      return (this.config.lang === 'en' ? 'test ' : 'prueba ') + text.slice(6);
    }
    if (text.indexOf('conversa ') === 0) {
      return 'chat ' + text.slice(9);
    }
    return text;
  };

  Scene.prototype.slotPalette = function (baseColors) {
    var palette = this.art.palette.slice();
    var slots = this.art.slots || [];
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      var key = slot.kind === 'target' ? slot.name : slot.of;
      var table = baseColors[key];
      if (!table) continue;
      if (slot.kind === 'target') palette[slot.index] = table.base;
      else if (slot.level < -3 && table.darkest) palette[slot.index] = table.darkest;
      else if (slot.level < 0 && table.dark) palette[slot.index] = table.dark;
      else if (slot.level > 2 && table.bright) palette[slot.index] = table.bright;
      else if (slot.level > 0 && table.light) palette[slot.index] = table.light;
      else palette[slot.index] = table.base;
    }
    return palette;
  };

  Scene.prototype.supPalette = function () {
    if (!this.supPal) {
      this.supPal = this.slotPalette({
        shirt: { base: '#1e2336', dark: '#141826', darkest: '#0e111c', light: '#2b314a', bright: '#353c59' },
        pants: { base: '#141724', dark: '#0d0f18', darkest: '#090b12', light: '#1d2133', bright: '#252a40' },
        hair: { base: '#484e5e', dark: '#323642', darkest: '#22252e', light: '#687082', bright: '#8a92a4' },
        skin: { base: '#d6a684', dark: '#ba8a68', darkest: '#986a4c', light: '#e4b898', bright: '#efd0b8' },
        ink: { base: '#11131c', dark: '#0a0b10', light: '#1c202e' }
      });
    }
    return this.supPal;
  };

  Scene.prototype.subPalette = function (visitor) {
    var key = visitor.id;
    if (!this.subPals[key]) {
      var hairs = [
        { base: '#7a4b2c', dark: '#59331c', light: '#99633e', bright: '#b87d56' },
        { base: '#2c2b38', dark: '#1c1b24', light: '#434154', bright: '#5b5970' },
        { base: '#b57b3c', dark: '#8c5b28', light: '#cf9654', bright: '#e6b272' },
        { base: '#5a3a4a', dark: '#3d2532', light: '#7a5266', bright: '#996b82' }
      ];
      var skins = [
        { base: '#e2b694', dark: '#c79674', darkest: '#a67554' },
        { base: '#c48f6a', dark: '#a67250', darkest: '#85573a' },
        { base: '#8d5b3e', dark: '#70442c', darkest: '#54301c' }
      ];
      var shirts = [
        { base: '#3b4b6b', dark: '#28344d', darkest: '#1c2538', light: '#52668f', bright: '#6880b0' },
        { base: '#2e5c58', dark: '#1f423f', darkest: '#142e2c', light: '#427a75', bright: '#589993' },
        { base: '#54426e', dark: '#3a2d4f', darkest: '#281e38', light: '#6e588f', bright: '#8870ad' }
      ];
      var h = visitor.seed;
      this.subPals[key] = this.slotPalette({
        hair: hairs[h % hairs.length],
        skin: skins[(h >>> 4) % skins.length],
        shirt: shirts[(h >>> 8) % shirts.length],
        pants: { base: '#232738', dark: '#181b28', light: '#30364d' },
        ink: { base: '#151722', dark: '#0d0e16', light: '#242838' }
      });
    }
    return this.subPals[key];
  };

  Scene.prototype.grid = function (name, frame) {
    var key = name + ':' + (frame || 0);
    var grid = this.grids[key];
    if (!grid) grid = this.grids[key] = Compose.gridOf(this.art, name, frame || 0);
    return grid;
  };

  Scene.prototype.dressed = function (sprite, frame, style) {
    var key = 'dressed:' + sprite + ':' + frame + ':' + style;
    var grid = this.grids[key];
    if (!grid) grid = this.grids[key] = Compose.dress(this.art, { sprite: sprite, frame: frame, style: style });
    return grid;
  };

  // A paleta de um agente: a da arte com os slots que o servidor mandou.
  // `version` muda apenas quando os valores dos slots mudam de verdade, para
  // evitar refazer o cache de sprites a cada mensagem WebSocket.
  Scene.prototype.paletteFor = function (session) {
    var entry = this.palettes[session.id];
    if (!entry || !sameSlots(entry.slots, session.slots)) {
      var palette = this.art.palette.slice();
      for (var index in session.slots) palette[index] = session.slots[index];
      entry = this.palettes[session.id] = {
        slots: session.slots,
        palette: palette,
        version: entry ? entry.version + 1 : 0
      };
    } else {
      entry.slots = session.slots;
    }
    return entry;
  };

  // Cada chat fica sempre na mesma mesa: so quem entra ou sai troca de lugar.
  // Chat novo entra andando; chat que sumiu levanta e vai embora.
  Scene.prototype.assign = function (sessions, now) {
    var visible = sessions.slice().sort(function (a, b) {
      var byDate = (b.updatedAt || 0) - (a.updatedAt || 0);
      if (byDate) return byDate;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    }).slice(0, this.desks.length);

    var wanted = {};
    var placed = {};
    var i, actor;
    for (i = 0; i < visible.length; i++) wanted[visible[i].id] = visible[i];

    for (i = 0; i < this.desks.length; i++) {
      actor = this.desks[i];
      if (!actor) continue;
      placed[actor.id] = true;
      if (wanted[actor.id]) {
        actor.session = wanted[actor.id];
        if (actor.mode === 'leaving') {
          actor.mode = 'returning';
          setPath(actor, pathToDesk(actor.x, actor.feet, actor.desk, seatX(actor.desk), seatFeet(actor.desk), actor.lane));
        }
      } else if (actor.mode !== 'leaving') {
        actor.mode = 'leaving';
        setPath(actor, pathToDoor(actor.x, actor.feet, actor.desk, actor.lane));
      }
    }

    for (i = 0; i < visible.length; i++) {
      var session = visible[i];
      if (placed[session.id]) continue;
      for (var free = 0; free < this.desks.length; free++) {
        if (!this.desks[free]) {
          this.desks[free] = this.arrive(session, free, now);
          break;
        }
      }
    }
  };

  // A faixa menos usada por quem esta andando agora: quem chega pega a outra,
  // para dois bonecos nao se empilharem no mesmo corredor.
  Scene.prototype.freeLane = function () {
    var used = [0, 0];
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      if (actor.mode !== 'seated' && actor.mode !== 'pulling') used[actor.lane ? 1 : 0]++;
      var v = actor.visitor;
      if (v && v.mode !== 'active') used[v.lane ? 1 : 0]++;
    }
    return used[0] <= used[1] ? 0 : 1;
  };

  // Quantos bonecos estao na porta agora: quem chega comeca mais para fora da
  // tela, para nao entrar em cima de quem ainda esta saindo.
  Scene.prototype.doorQueue = function () {
    var count = 0;
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      if (actor.mode !== 'seated' && actor.mode !== 'pulling' &&
          actor.x < 70 && Math.abs(actor.feet - DOOR_Y) < 44) count++;
      var v = actor.visitor;
      if (v && v.mode !== 'active' && v.x < 70 && Math.abs(v.feet - DOOR_Y) < 44) count++;
    }
    return count;
  };

  Scene.prototype.arrive = function (session, desk, now) {
    var lane = this.freeLane();
    var startX = DOOR_X - this.doorQueue() * DOOR_GAP;
    var actor = {
      id: session.id,
      desk: desk,
      session: session,
      mode: 'entering', // entering | pulling | seated | wandering | returning | leaving
      x: startX,
      feet: DOOR_Y,
      lane: lane,
      goalX: seatX(desk),
      goalFeet: seatFeet(desk),
      waypoints: [],
      moving: false,
      dx: 1,
      dy: 0,
      lastSeen: now,
      updatedAt: session.updatedAt,
      pauseUntil: 0,
      done: false,
      glow: 0,
      speed: 0,
      walkDist: 0,
      pull: 0,
      settle: 0,
      tokenPop: 0,
      lastTokens: session.tokens || 0,
      visitor: null,
      spotName: '',
      spotFace: null,
      spotPause: null,
      seed: hash(session.id)
    };
    setPath(actor, pathToDesk(startX, DOOR_Y, desk, seatX(desk), seatFeet(desk), lane));
    return actor;
  };

  // Sorteio proprio de cada boneco, para o passeio ser sempre o mesmo.
  Scene.prototype.random = function (actor, min, max) {
    actor.seed = (Math.imul(actor.seed, 1664525) + 1013904223) >>> 0;
    return min + (actor.seed / 4294967296) * (max - min);
  };

  function distance(ax, ay, bx, by) {
    var dx = ax - bx;
    var dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  Scene.prototype.wanderSpot = function (actor) {
    var spot = null;
    for (var tries = 0; tries < 8; tries++) {
      var idx = Math.floor(this.random(actor, 0, WANDER_SPOTS.length));
      var cand = WANDER_SPOTS[idx];
      if (cand.name === actor.spotName) continue;
      if (distance(actor.x, actor.feet, cand.x, cand.feet) < 12) continue;
      spot = cand;
      break;
    }
    if (!spot) {
      for (var j = 0; j < WANDER_SPOTS.length; j++) {
        if (WANDER_SPOTS[j].name !== actor.spotName) { spot = WANDER_SPOTS[j]; break; }
      }
      if (!spot) spot = WANDER_SPOTS[0];
    }
    var gx = zoneOf(spot.x) === 'center' ? CENTER_LANES[actor.lane ? 1 : 0] : spot.x;
    return {
      name: spot.name,
      x: gx,
      feet: spot.feet,
      dx: spot.dx,
      dy: spot.dy,
      minPause: spot.minPause,
      maxPause: spot.maxPause
    };
  };

  // Distancia ate o boneco andando mais proximo do ponto (onde ele esta e onde
  // vai parar): o passeio sorteia alguns lugares e fica com o mais folgado.
  Scene.prototype.roomAt = function (gx, gf, self) {
    var min = 9999;
    for (var i = 0; i < this.desks.length; i++) {
      var other = this.desks[i];
      if (!other || other === self) continue;
      if (other.mode !== 'seated' && other.mode !== 'pulling') {
        min = Math.min(min, distance(gx, gf, other.x, other.feet));
        min = Math.min(min, distance(gx, gf, other.goalX, other.goalFeet));
      }
      var v = other.visitor;
      if (v && v.mode !== 'active') {
        min = Math.min(min, distance(gx, gf, v.x, v.feet));
        min = Math.min(min, distance(gx, gf, v.goalX, v.goalFeet));
      }
    }
    return min;
  };

  Scene.prototype.wander = function (actor) {
    actor.mode = 'wandering';
    var best = null;
    var bestRoom = -1;
    for (var k = 0; k < 4; k++) {
      var spot = this.wanderSpot(actor);
      var room = this.roomAt(spot.x, spot.feet, actor);
      if (room > bestRoom) {
        bestRoom = room;
        best = spot;
      }
    }
    actor.spotName = best.name;
    actor.spotFace = { dx: best.dx, dy: best.dy };
    actor.spotPause = [best.minPause, best.maxPause];
    setPath(actor, route(actor.x, actor.feet, best.x, best.feet, Math.floor(actor.desk / COLS), actor.lane));
    actor.pauseUntil = 0;
  };

  Scene.prototype.advanceEntity = function (entity, dt) {
    var dx = entity.goalX - entity.x;
    var dy = entity.goalFeet - entity.feet;
    var distance = Math.sqrt(dx * dx + dy * dy);
    var isFinal = !entity.waypoints || entity.waypoints.length === 0;
    var targetSpeed = WALK_SPEED;
    if (isFinal && distance < WALK_DECEL_DIST) {
      targetSpeed = WALK_SPEED * Math.max(0.28, distance / WALK_DECEL_DIST);
    }
    var spd = entity.speed || 0;
    if (spd < targetSpeed) spd = Math.min(targetSpeed, spd + WALK_ACCEL * dt);
    else spd = targetSpeed;
    entity.speed = spd;
    var reach = spd * dt;
    if (distance > reach && distance > 0.25) {
      entity.x += dx / distance * reach;
      entity.feet += dy / distance * reach;
      entity.walkDist = (entity.walkDist || 0) + reach;
      entity.dx = dx;
      entity.dy = dy;
      entity.moving = true;
      return false;
    }
    entity.x = entity.goalX;
    entity.feet = entity.goalFeet;
    if (entity.waypoints && entity.waypoints.length > 0) {
      var next = entity.waypoints.shift();
      entity.goalX = next.x;
      entity.goalFeet = next.feet;
      entity.moving = true;
      return false;
    }
    entity.speed = 0;
    entity.moving = false;
    return true;
  };

  Scene.prototype.stepVisitor = function (actor, now, dt) {
    var session = actor.session;
    var wanted = (this.config.showHelpers && actor.mode === 'seated' &&
      (session.helper === 'sub' || session.helper === 'sup')) ? session.helper : '';
    var v = actor.visitor;

    if (wanted && (!v || v.mode === 'leaving')) {
      var tx = wanted === 'sub' ? deskX(actor.desk) + 56 : deskX(actor.desk) + 36;
      var tf = wanted === 'sub' ? seatFeet(actor.desk) : seatFeet(actor.desk) - 6;
      if (!v) {
        var styles = Object.keys(this.art.hairstyles);
        var vseed = hash(session.id + ':' + wanted);
        var vlane = this.freeLane();
        var vstartX = DOOR_X - this.doorQueue() * DOOR_GAP;
        v = actor.visitor = {
          id: session.id + ':' + wanted,
          kind: wanted,
          mode: 'entering', // entering | active | leaving
          x: vstartX,
          feet: DOOR_Y,
          lane: vlane,
          goalX: tx,
          goalFeet: tf,
          waypoints: [],
          speed: 0,
          walkDist: 0,
          dx: 1,
          dy: 0,
          moving: false,
          seed: vseed,
          style: styles[vseed % styles.length]
        };
        setPath(v, pathToDesk(vstartX, DOOR_Y, actor.desk, tx, tf, vlane));
      } else if (v.kind === wanted) {
        v.mode = 'entering';
        setPath(v, pathToDesk(v.x, v.feet, actor.desk, tx, tf, v.lane));
      }
    }

    if (!v) return;
    if (v.mode !== 'leaving' && v.kind !== wanted) {
      v.mode = 'leaving';
      setPath(v, pathToDoor(v.x, v.feet, actor.desk, v.lane));
    }
    if (v.mode === 'active') return;

    if (this.advanceEntity(v, dt)) {
      if (v.mode === 'leaving') {
        delete this.subPals[v.id];
        actor.visitor = null;
        if (wanted) this.stepVisitor(actor, now, 0);
      } else {
        v.mode = 'active';
      }
    }
  };

  Scene.prototype.step = function (actor, now, dt) {
    var session = actor.session;
    if (WORKING[session.state] || NEEDS_ACTION[session.state] || REPLIED[session.state] ||
        session.state === 'thinking' || session.updatedAt !== actor.updatedAt) {
      actor.lastSeen = now;
    }
    actor.updatedAt = session.updatedAt;

    var lit = actor.mode === 'seated' && WORKING[session.state] ? 1 : 0;
    var glow = actor.glow || 0;
    if (lit > glow) glow = Math.min(1, glow + dt / GLOW_IN_MS);
    else if (lit < glow) glow = Math.max(0, glow - dt / GLOW_OUT_MS);
    actor.glow = glow;

    if (actor.settle > 0) actor.settle = Math.max(0, actor.settle - dt / SETTLE_MS);
    if (actor.tokenPop > 0) actor.tokenPop = Math.max(0, actor.tokenPop - dt / TOKEN_POP_MS);

    var tok = session.tokens || 0;
    if (tok > (actor.lastTokens || 0)) actor.tokenPop = 1;
    actor.lastTokens = tok;

    this.stepVisitor(actor, now, dt);

    if (actor.mode === 'pulling') {
      actor.pull = Math.max(0, (actor.pull || 0) - dt / PULL_MS);
      if (actor.pull === 0) {
        actor.mode = 'seated';
        actor.settle = 1;
      }
      return;
    }

    if (actor.mode === 'seated') {
      if (now - actor.lastSeen >= this.idleMs) this.wander(actor);
      return;
    }
    if (actor.mode === 'wandering' && now - actor.lastSeen < this.idleMs) {
      actor.mode = 'returning';
      actor.spotName = '';
      actor.spotFace = null;
      actor.spotPause = null;
      setPath(actor, pathToDesk(actor.x, actor.feet, actor.desk, seatX(actor.desk), seatFeet(actor.desk), actor.lane));
    }
    if (actor.mode === 'wandering' && actor.pauseUntil > 0) {
      if (now < actor.pauseUntil) {
        actor.moving = false;
        return;
      }
      this.wander(actor);
    }

    if (this.advanceEntity(actor, dt)) {
      if (actor.mode === 'wandering') {
        if (actor.spotFace) {
          actor.dx = actor.spotFace.dx;
          actor.dy = actor.spotFace.dy;
        }
        var pMin = actor.spotPause ? actor.spotPause[0] : 2000;
        var pMax = actor.spotPause ? actor.spotPause[1] : 6000;
        actor.pauseUntil = now + this.random(actor, pMin, pMax);
      } else if (actor.mode === 'leaving') actor.done = true;
      else {
        actor.mode = 'pulling';
        actor.pull = 1;
      }
    }
  };

  Scene.prototype.napping = function (actor, now) {
    return actor.session.state === 'sleeping' || now - actor.lastSeen >= this.dozeMs;
  };

  Scene.prototype.draw = function (target, sessions, now) {
    var self = this;
    var dt = this.lastNow === null ? 0 : Math.min(500, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    if (sessions !== this.lastSessions) {
      this.lastSessions = sessions;
      this.assign(sessions, now);
    }
    for (var i = 0; i < this.desks.length; i++) {
      if (this.desks[i]) this.step(this.desks[i], now, dt);
    }

    target.layer('room:' + this.config.theme, ROOM_W, ROOM_H, function (layer) { self.room(layer); });

    if (this.config.windowView !== 'none') {
      var viewStyle = this.config.windowView;
      var phase = View.phase(now);
      target.layer('view:' + viewStyle + ':' + phase, ROOM_W, WALL_H, function (layer) {
        View.drawStatic(layer, phase, viewStyle);
      });
      View.drawLive(target, phase, now, viewStyle);
      target.layer('view:frame', ROOM_W, WALL_H, function (layer) { View.drawFrame(layer); });
    }
    this.wallClock(target, now);

    // O aviso (sem conexao) fica no canto da parede quando ha gente na sala;
    // com a sala vazia aparece grande no meio.
    var empty = true;
    for (i = 0; i < this.desks.length; i++) {
      if (this.desks[i]) { empty = false; break; }
    }
    if (this.notice) {
      if (empty) target.text(ROOM_W / 2, ROOM_H / 2 - 8, this.notice, this.theme.label, ROOM_W - 40, 9);
      else target.text(120, 2, this.notice, this.theme.notice, 220);
    }

    // De cima para baixo, fileira a fileira: quem esta em pe passa por tras das
    // mesas; cadeiras e quem esta sentado/puxando sao desenhados antes da mesa;
    // todas as 12 mesas fixas ficam visiveis (vazias tem monitor apagado).
    var actor;

    // Quem esta em pe (andando ou parado no corredor) e desenhado antes de todas
    // as mesas, do mais longe para o mais perto: quem tem os pes mais embaixo
    // fica na frente de quem esta atras, mesmo quando os dois estao em fileiras
    // diferentes — sem isso um boneco de outra fileira era desenhado por cima.
    var walkers = [];
    for (i = 0; i < this.desks.length; i++) {
      actor = this.desks[i];
      if (!actor) continue;
      if (actor.mode !== 'seated' && actor.mode !== 'pulling') walkers.push(actor);
      if (actor.visitor && actor.visitor.mode !== 'active') walkers.push(actor.visitor);
    }
    walkers.sort(function (a, b) {
      if (a.feet !== b.feet) return a.feet - b.feet;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    for (i = 0; i < walkers.length; i++) {
      if (walkers[i].session) this.walker(target, walkers[i], now);
      else this.walkVisitor(target, walkers[i], now);
    }

    for (var row = 0; row < ROWS; row++) {
      var from = row * COLS;
      var to = from + COLS;
      for (i = from; i < to; i++) {
        actor = this.desks[i];
        var cx = deskX(i) + 12;
        var cy = deskY(i) - 16;
        if (actor && actor.mode === 'pulling') {
          var pullOff = Math.round(Math.sin(actor.pull * Math.PI) * 6);
          target.grid(this.grid('desk_chair', 0), cx, cy - pullOff, this.art.palette, 'desk_chair');
          this.puller(target, actor);
        } else {
          target.grid(this.grid('desk_chair', 0), cx, cy, this.art.palette, 'desk_chair');
          if (actor && actor.mode === 'seated') this.sitter(target, actor, now);
        }
        if (actor && actor.visitor && actor.visitor.mode === 'active') {
          this.activeVisitor(target, actor, actor.visitor, now);
        }
      }
      for (i = from; i < to; i++) {
        actor = this.desks[i];
        if (actor) {
          this.desk(target, actor, now);
          if (actor.visitor && actor.visitor.mode === 'active') {
            this.visitorBadge(target, actor, actor.visitor);
          }
        } else {
          this.emptyDesk(target, i);
        }
      }
    }

    // Quem ja saiu pela borda libera a mesa e o cache de paleta.
    for (i = 0; i < this.desks.length; i++) {
      if (this.desks[i] && this.desks[i].done) {
        if (this.desks[i].visitor) delete this.subPals[this.desks[i].visitor.id];
        delete this.palettes[this.desks[i].id];
        this.desks[i] = null;
        this.lastSessions = null;
      }
    }

    if (this.config.nightDim && isNightDimHour(now, this.config.nightDimStart, this.config.nightDimEnd)) {
      target.rect(0, 0, ROOM_W, ROOM_H, '#000000', 0.28);
    }
  };

  // Intervalo ideal (ms) ate o proximo redesenho necessario na pagina do iPad.
  Scene.prototype.nextInterval = function (now) {
    var hasActors = false;
    var working = false;
    var slow = false;
    var minIdleWait = 1000;
    for (var i = 0; i < this.desks.length; i++) {
      var actor = this.desks[i];
      if (!actor) continue;
      hasActors = true;
      if (actor.mode !== 'seated' || actor.settle > 0 || actor.tokenPop > 0 ||
          (actor.visitor && actor.visitor.mode !== 'active')) return FAST_MS;
      var state = actor.session.state;
      if (WORKING[state] || actor.glow > 0.01 || (actor.visitor && actor.visitor.mode === 'active')) {
        working = true;
      } else if (NEEDS_ACTION[state] || REPLIED[state] || state === 'thinking' || this.napping(actor, now)) {
        slow = true;
      } else {
        var idleFor = now - actor.lastSeen;
        var rem = idleFor < this.dozeMs ? (this.dozeMs - idleFor) : (this.idleMs - idleFor);
        if (rem > 0 && rem < minIdleWait) minIdleWait = rem;
      }
    }
    if (!hasActors) return 1000;
    if (working) return WORK_MS;
    if (slow) return SLOW_MS;
    return Math.max(250, Math.min(1000, minIdleWait));
  };

  Scene.prototype.wallClock = function (target, now) {
    var d = new Date(now);
    var m = d.getMinutes() + d.getSeconds() / 60;
    var h = (d.getHours() % 12) + m / 60;
    this.clockHand(target, h / 12, 5, '#1a1b26');
    this.clockHand(target, m / 60, 8, '#24283b');
    target.rect(CLOCK_CX, CLOCK_CY, 1, 1, '#c25450');
  };

  Scene.prototype.clockHand = function (target, frac, len, color) {
    var angle = frac * 2 * Math.PI - Math.PI / 2;
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    for (var r = 1; r <= len; r++) {
      target.rect(Math.round(CLOCK_CX + cos * r), Math.round(CLOCK_CY + sin * r), 1, 1, color);
    }
  };

  Scene.prototype.room = function (target) {
    var th = this.theme;
    target.rect(0, 0, ROOM_W, WALL_H, th.wall);

    if (typeof target.speckle === 'function') {
      target.speckle(WALL_H, ROOM_W, ROOM_H - WALL_H, th.carpet, th.carpetLight, th.carpetDark);
    } else {
      target.rect(0, WALL_H, ROOM_W, ROOM_H - WALL_H, th.carpet);
      // O tapete salpicado do pixtuoid (pixel_painter__background__mod.rs).
      for (var y = WALL_H; y < ROOM_H; y++) {
        for (var x = 0; x < ROOM_W; x++) {
          var speckle = ((x * 73 + y * 151) ^ (x * 11 ^ y * 37)) >>> 0;
          var tone = speckle % 17;
          if (tone < 2) target.rect(x, y, 1, 1, th.carpetLight);
          else if (tone < 4) target.rect(x, y, 1, 1, th.carpetDark);
        }
      }
    }

    target.rect(0, WALL_H - 2, ROOM_W, 2, th.trim);

    // Tapetes de setor para quebrar o grid: Ilha 1, Ilha 2, Lounge e Porta.
    this.rug(target, 122, 78, 166, 286, th.rugFill, th.rugEdge);
    this.rug(target, 316, 78, 166, 286, th.rugFill, th.rugEdge);
    this.rug(target, 10, 258, 100, 108, th.loungeFill, th.loungeEdge);
    this.rug(target, 0, 168, 18, 28, '#3a3248', '#524766');
    target.rect(0, 160, 4, 44, th.trim);
    target.rect(3, 164, 1, 36, th.replied, 0.45);

    for (var f = 0; f < STUDIO_FURNITURE.length; f++) {
      var mob = STUDIO_FURNITURE[f];
      target.grid(this.grid(mob.sprite, 0), mob.x, mob.y, this.art.palette, mob.sprite);
    }

    for (var i = 0; i < DECOR.length; i++) {
      var item = DECOR[i];
      target.grid(this.grid(item.sprite, 0), item.x, item.y, this.art.palette, item.sprite);
    }
  };

  Scene.prototype.rug = function (target, x, y, w, h, fill, edge) {
    target.rect(x, y, w, h, fill, 0.75);
    target.rect(x, y, w, 1, edge);
    target.rect(x, y + h - 1, w, 1, edge);
    target.rect(x, y, 1, h, edge);
    target.rect(x + w - 1, y, 1, h, edge);
  };

  // Boneco em pe ou andando, fora da mesa.
  Scene.prototype.walker = function (target, actor, now) {
    var session = actor.session;
    var sprite = 'standing';
    var bob = 0;
    if (actor.moving) {
      var frame = Math.floor((actor.walkDist || 0) / WALK_STEP_CELLS) % WALK_FRAMES;
      var away = actor.dy < 0 && -actor.dy > Math.abs(actor.dx);
      sprite = (away ? 'walking_back_' : 'walking_') + frame;
      if (frame % 4 === 1 || frame % 4 === 2) bob = -1;
    }
    var sw = bob ? 16 : 18;
    target.rect(Math.round(actor.x + (32 - sw) / 2), Math.round(actor.feet) - 2, sw, 3, '#0f111c', 0.35);
    var body = this.dressed(sprite, 0, session.style);
    var colors = this.paletteFor(session);
    target.grid(body, Math.round(actor.x), Math.round(actor.feet) - body.h + bob, colors.palette,
      session.id + ':' + colors.version + ':' + sprite + ':0');
  };

  Scene.prototype.puller = function (target, actor) {
    var session = actor.session;
    var body = this.dressed('standing', 0, session.style);
    var colors = this.paletteFor(session);
    var lean = Math.round(Math.sin(actor.pull * Math.PI) * 2);
    target.grid(body, seatX(actor.desk), Math.round(actor.feet) - body.h - lean, colors.palette,
      session.id + ':' + colors.version + ':standing:0');
  };

  // Colarinho e gravata do supervisor: ele ja entra de gravata, andando ou parado
  // (de costas nao se ve a gravata).
  function supTie(target, vx, vy) {
    target.rect(vx + 14, vy + 26, 4, 2, '#e8e6e0');
    target.rect(vx + 15, vy + 27, 2, 1, '#9e3c38');
    target.rect(vx + 15, vy + 28, 2, 5, '#c25450');
  }

  Scene.prototype.walkVisitor = function (target, v, now) {
    var frame = Math.floor((v.walkDist || 0) / WALK_STEP_CELLS) % WALK_FRAMES;
    var away = v.dy < 0 && -v.dy > Math.abs(v.dx);
    var sprite = (away ? 'walking_back_' : 'walking_') + frame;
    var bob = (frame % 4 === 1 || frame % 4 === 2) ? -1 : 0;
    if (v.kind === 'sub') {
      // Andando na vertical a cadeira vai do lado esquerdo, para nao invadir a
      // mesa vizinha.
      var sideways = Math.abs(v.dx) >= Math.abs(v.dy);
      var chairX = Math.round(v.x + (sideways && v.dx >= 0 ? 10 : -10));
      var chairY = Math.round(v.feet) - 18 + bob;
      target.grid(this.grid('desk_chair', 0), chairX, chairY, this.art.palette, 'desk_chair');
    }
    var sw = bob ? 16 : 18;
    target.rect(Math.round(v.x + (32 - sw) / 2), Math.round(v.feet) - 2, sw, 3, '#0f111c', 0.35);
    var body = this.dressed(sprite, 0, v.style);
    var pal = v.kind === 'sup' ? this.supPalette() : this.subPalette(v);
    var bx = Math.round(v.x);
    var by = Math.round(v.feet) - body.h + bob;
    target.grid(body, bx, by, pal, v.id + ':' + sprite + ':0');
    if (v.kind === 'sup' && !away) supTie(target, bx, by);
  };

  Scene.prototype.activeVisitor = function (target, actor, v, now) {
    var dx = deskX(actor.desk);
    var dy = deskY(actor.desk);
    if (v.kind === 'sub') {
      // Ao lado da mesa (na fresta entre duas mesas), com a cadeira a mostra: o
      // sprite sentado nao tem pernas, entao e a cadeira que faz o corpo todo
      // aparecer.
      var tf = typingFrame(v, now);
      var sprite = tf >= 0 ? ('typing_' + tf) : 'seated';
      var yOff = tf === 1 ? -1 : 0;
      var body = this.dressed(sprite, 0, v.style);
      var pal = this.subPalette(v);
      target.grid(this.grid('desk_chair', 0), dx + 56, dy - 4, this.art.palette, 'desk_chair');
      target.grid(body, dx + 56, dy - 32 - body.rise + yOff, pal, v.id + ':' + sprite + ':0');
      return;
    }
    // Supervisor de terno, gravata e prancheta conferindo o trabalho.
    var nod = Math.sin((now + v.seed % 1800) / 1800 * 2 * Math.PI) > 0.65 ? -1 : 0;
    var sbody = this.dressed('standing', 0, v.style);
    var vx = Math.round(v.x);
    var vy = Math.round(v.feet) - sbody.h + nod;
    target.grid(sbody, vx, vy, this.supPalette(), v.id + ':standing:0');
    // Colarinho, gravata e prancheta na mao direita.
    target.rect(vx + 14, vy + 26, 4, 2, '#e8e6e0');
    target.rect(vx + 15, vy + 27, 2, 1, '#9e3c38');
    target.rect(vx + 15, vy + 28, 2, 5, '#c25450');
    target.rect(vx + 23, vy + 31, 6, 7, '#d6a064');
    target.rect(vx + 24, vy + 32, 4, 5, '#e8e6e0');
    target.rect(vx + 25, vy + 31, 2, 1, '#a9b1d6');
    target.rect(vx + 24, vy + 33, 3, 1, '#414868');
    target.rect(vx + 24, vy + 35, 3, 1, '#414868');
  };

  // A plaquinha do helper: 'sub' ou 'sup'. Quando a mesa tem mais helpers do que
  // cabe um corpo ao lado dela, a plaquinha mostra a contagem ('sub x3').
  Scene.prototype.visitorBadge = function (target, actor, v) {
    var dx = deskX(actor.desk);
    var dy = deskY(actor.desk);
    var total = actor.session && actor.session.helpers ? actor.session.helpers.length : 1;
    if (total < 1) total = 1;
    var wide = total > 1;
    var bx = v.kind === 'sub' ? dx + 65 : dx + 51;
    var by = dy - 39;
    var w = wide ? 24 : 14;
    var color = v.kind === 'sup' ? this.theme.attention : this.theme.sleepZ;
    var label = wide ? v.kind + ' x' + total : v.kind;
    target.rect(bx, by, w, 7, this.theme.balloon);
    target.rect(bx, by, w, 1, color, 0.7);
    target.rect(bx, by + 6, w, 1, color, 0.7);
    target.text(bx + w / 2, by + 1, label, color, w - 2, 4.5, 3.5, 5);
  };

  Scene.prototype.emptyDesk = function (target, index) {
    var dx = deskX(index);
    var dy = deskY(index);
    var desk = this.grid('desk', 0);
    target.grid(desk, dx, dy - 4, this.art.palette, 'desk');
    target.rect(dx + 12, dy - 3, 32, 14, '#14151e', 0.35);
  };

  // Boneco sentado atras da mesa: a mesa e desenhada por cima dele.
  Scene.prototype.sitter = function (target, actor, now) {
    var session = actor.session;
    var sprite = 'seated';
    var tf = -1;
    var yOff = 0;
    if (WORKING[session.state]) {
      tf = typingFrame(actor, now);
      if (tf >= 0) {
        sprite = 'typing_' + tf;
        if (tf === 1) yOff -= 1;
      }
    } else if (this.napping(actor, now)) {
      sprite = 'seated_sleeping';
      if (Math.sin((now + actor.seed % 3200) / 3200 * 2 * Math.PI) > 0.5) yOff += 1;
    } else if (NEEDS_ACTION[session.state]) {
      if (Math.sin((now + actor.seed % 1200) / 1200 * 2 * Math.PI) > 0.55) yOff -= 1;
    } else if (session.state === 'thinking') {
      if (Math.sin((now + actor.seed % 2400) / 2400 * 2 * Math.PI) > 0.65) yOff -= 1;
    }
    if (actor.settle > 0) yOff += Math.round(Math.sin(actor.settle * Math.PI) * 2);

    var body = this.dressed(sprite, 0, session.style);
    var colors = this.paletteFor(session);
    var x = seatX(actor.desk);
    var y = deskY(actor.desk) - 32 - body.rise + yOff;
    if (NEEDS_ACTION[session.state]) this.halo(target, body, x, y, sprite + ':' + session.style);
    target.grid(body, x, y, colors.palette,
      session.id + ':' + colors.version + ':' + sprite + ':0');
    this.screenGlow(target, actor, now);
  };

  // Brilho suave do monitor no rosto de quem trabalha, na cor do agente.
  Scene.prototype.screenGlow = function (target, actor, now) {
    var glow = actor.glow || 0;
    if (!(glow > 0.01)) return;
    var color = AGENT_COLORS[actor.session.agent] || AGENT_COLORS.qoder;
    var phase = ((now + actor.seed % GLOW_PULSE_MS) % GLOW_PULSE_MS) / GLOW_PULSE_MS;
    var strength = glow * (GLOW_BASE + GLOW_SWING * Math.sin(phase * 2 * Math.PI));
    var key = typingFrame(actor, now);
    if (key > 0) strength += glow * GLOW_TYPE;
    var dx = deskX(actor.desk);
    var top = deskY(actor.desk) - 4;
    for (var i = 0; i < GLOW_BANDS.length; i++) {
      var w = MONITOR_W - i * 4;
      var x = dx + MONITOR_X + i * 2;
      var y = top - (i + 1) * GLOW_BAND_H;
      target.rect(x, y, w, GLOW_BAND_H, color, strength * GLOW_BANDS[i]);
    }
    target.rect(dx + MONITOR_X + 2, top - 1, MONITOR_W - 4, 1, color, Math.min(0.7, strength * 1.4));
  };

  // A silhueta do boneco, 1 celula para cada lado, na cor de atencao: usa um
  // unico sprite ambar em cache desenhado nos 4 deslocamentos.
  Scene.prototype.halo = function (target, body, x, y, key) {
    var att = this.theme.attention;
    if (!this.amber) {
      this.amber = this.art.palette.map(function () { return att; });
    }
    var cacheKey = (this.config.theme === 'tokyo-night' ? 'halo:' : 'halo:' + this.config.theme + ':') + key;
    target.grid(body, x - 1, y, this.amber, cacheKey);
    target.grid(body, x + 1, y, this.amber, cacheKey);
    target.grid(body, x, y - 1, this.amber, cacheKey);
    target.grid(body, x, y + 1, this.amber, cacheKey);
  };

  // A mesa fica sempre no lugar, com ou sem boneco em cima: a pilha de tokens,
  // os efeitos de quem esta sentado e o nome do chat.
  Scene.prototype.desk = function (target, actor, now) {
    var session = actor.session;
    var dx = deskX(actor.desk);
    var dy = deskY(actor.desk);
    var desk = this.grid('desk', 0);
    target.grid(desk, dx, dy - 4, this.art.palette, 'desk');

    if (this.config.showTokens) {
      var pop = actor.tokenPop || 0;
      var popP = 1 - pop;
      var towerBounce = (pop > 0 && popP > 0.75) ? -1 : 0;
      var level = towerLevel(session.tokens);
      if (level > 0) {
        var tower = this.grid('token_tower', level - 1);
        target.grid(tower, dx + desk.marks.tower[0], dy - 4 + desk.marks.tower[1] - tower.h + 1 + towerBounce,
          this.art.palette, 'tower:' + level);
      }
      if (pop > 0) {
        var fx = Math.round(dx + 24 + (desk.marks.tower[0] - 24) * popP);
        var fy = Math.round(dy - 4 - Math.sin(popP * Math.PI) * 14 + (desk.marks.tower[1] - 4) * popP);
        target.rect(fx, fy, 6, 3, '#e8e6e0', 0.9);
        target.rect(fx + 1, fy + 1, 4, 1, this.theme.replied, 0.7);
      }
    }

    if (actor.mode === 'seated') {
      var headX = dx + 12;
      var headY = dy - 32;
      var napping = this.napping(actor, now);
      if (this.config.showBalloons && session.doing && !napping) {
        var balloonMode = NEEDS_ACTION[session.state] ? 'urgent' : (REPLIED[session.state] ? 'replied' : '');
        this.balloon(target, dx + DESK_W / 2, dy - BALLOON_TOP, this.translateDoing(session.doing), balloonMode, now);
      } else if (session.state === 'thinking') {
        this.thought(target, headX + 6, headY - 24, now);
      }
      if (napping) this.sleepZ(target, headX + 20, headY, now + actor.seed % Z_CYCLE_MS);
    }

    if (session.agent) this.plate(target, dx + DESK_W / 2, dy + PLATE_Y, session.agent);

    this.label(target, dx + DESK_W / 2, dy + LABEL_TOP, this.translateLabel(session.label || ''));
  };

  // Mantem os caches de medida alinhados com o alvo atual (e ignora alvos
  // vazios como o `blank` do preview.js, onde measure devolve 0).
  Scene.prototype.syncMeasureCache = function (target) {
    var probe = Math.round(target.measure('M', 8) * 10);
    if (probe <= 0) return false;
    if (probe !== this.labelProbe) {
      this.labelCache = {};
      this.labelCount = 0;
      this.measureCache = {};
      this.measureCount = 0;
      this.labelProbe = probe;
    }
    return true;
  };

  Scene.prototype.measureText = function (target, str, sizeCells) {
    if (!this.syncMeasureCache(target)) return target.measure(str, sizeCells);
    var key = sizeCells + ':' + str;
    var cached = this.measureCache[key];
    if (cached !== undefined) return cached;
    if (this.measureCount >= 128) {
      this.measureCache = {};
      this.measureCount = 0;
    }
    cached = target.measure(str, sizeCells);
    this.measureCache[key] = cached;
    this.measureCount++;
    return cached;
  };

  // O nome do chat, sempre inteiro e sempre dentro da largura da mesa: uma
  // linha se couber; senao, duas linhas, encolhendo a letra ate caber.
  Scene.prototype.label = function (target, centerX, top, text) {
    if (!text) return;

    var canCache = this.syncMeasureCache(target);
    var layout = canCache ? this.labelCache[text] : null;
    if (!layout) {
      var size = LABEL_SIZE;
      while (size > LABEL_MIN && target.measure(text, size) > DESK_W) size -= 0.5;
      if (target.measure(text, size) <= DESK_W) {
        layout = { single: true, size: size };
      } else {
        // Duas linhas: o maior tamanho de letra em que algum corte entre palavras
        // faz as duas caberem, escolhendo o corte mais equilibrado.
        var words = text.split(' ');
        var best = null;
        for (var s = LABEL_MIN2; s >= LABEL_FLOOR && !best; s -= 0.5) {
          for (var i = 1; i < words.length; i++) {
            var a = words.slice(0, i).join(' ');
            var b = words.slice(i).join(' ');
            var widest = Math.max(target.measure(a, s), target.measure(b, s));
            if (widest <= DESK_W && (!best || widest < best.widest)) {
              best = { single: false, a: a, b: b, size: s, widest: widest };
            }
          }
        }

        // Uma palavra so, maior que a mesa: quebra no meio.
        if (!best) {
          var half = Math.ceil(text.length / 2);
          var head = text.slice(0, half);
          var tail = text.slice(half);
          var small = LABEL_MIN2;
          while (small > LABEL_FLOOR &&
              (target.measure(head, small) > DESK_W || target.measure(tail, small) > DESK_W)) {
            small -= 0.5;
          }
          best = { single: false, a: head, b: tail, size: small, widest: 0 };
        }
        layout = best;
      }
      if (canCache) {
        if (this.labelCount >= 128) {
          this.labelCache = {};
          this.labelCount = 0;
        }
        this.labelCache[text] = layout;
        this.labelCount++;
      }
    }

    if (layout.single) {
      target.text(centerX, top + 1, text, this.theme.label, DESK_W, layout.size, layout.size, 8);
      return;
    }
    target.text(centerX, top + 1, layout.a, this.theme.label, DESK_W, layout.size, layout.size, layout.size);
    target.text(centerX, top + 2 + layout.size, layout.b, this.theme.label, DESK_W, layout.size, layout.size, layout.size);
  };

  // A plaquinha com o nome do agente, no painel da frente da mesa.
  Scene.prototype.plate = function (target, centerX, top, agent) {
    var color = AGENT_COLORS[agent] || this.theme.label;
    var textW = this.measureText(target, agent, PLATE_TEXT);
    var w = Math.ceil(textW) + 6;
    var x = Math.round(centerX - w / 2);
    target.rect(x, top, w, PLATE_H, this.theme.balloon);
    target.text(centerX, top, agent, color, w - 4, PLATE_TEXT, 0, PLATE_H);
  };

  // O balao com o que o chat esta fazendo, em cima da cabeca. Quem precisa do
  // usuario ganha o balao ambar com "!"; fim de turno mostra bolinha azul suave.
  Scene.prototype.balloon = function (target, centerX, top, text, mode, now) {
    var urgent = mode === 'urgent' || mode === true;
    var replied = mode === 'replied';
    if (urgent && Math.cos(now / BLINK_MS * 2 * Math.PI) > 0.5) top -= 1;
    var markW = urgent ? 9 : (replied ? 7 : 0);
    var textW = this.measureText(target, text, BALLOON_TEXT);
    var w = Math.min(BALLOON_MAX, Math.ceil(markW + textW) + 8);
    var x = Math.round(centerX - w / 2);
    var th = this.theme;
    var edge = urgent ? th.attention : (replied ? th.replied : th.trim);
    var ink = urgent ? th.attention : (replied ? th.repliedInk : th.label);
    var tail = Math.round(centerX);

    target.rect(x, top, w, BALLOON_H, th.balloon);
    target.rect(x, top, w, 1, edge);
    target.rect(x, top + BALLOON_H - 1, w, 1, edge);
    target.rect(x, top, 1, BALLOON_H, edge);
    target.rect(x + w - 1, top, 1, BALLOON_H, edge);
    target.rect(tail - 2, top + BALLOON_H, 4, 2, edge);
    target.rect(tail - 1, top + BALLOON_H + 2, 2, 2, edge);

    var left = x + 4;
    if (urgent) {
      var pulse = 0.5 + 0.5 * Math.cos(now / BLINK_MS * 2 * Math.PI);
      this.glyph(target, SMALL_MARK, left, top + 1, th.attention, 0.6 + 0.4 * pulse, 2);
      left += markW;
    } else if (replied) {
      var dotPulse = 0.5 + 0.5 * Math.cos(now / BLINK_MS * 2 * Math.PI);
      target.rect(left, top + 4, 4, 4, th.replied, 0.55 + 0.45 * dotPulse);
      left += markW;
    }
    target.text(left + textW / 2, top + 3, text, ink, BALLOON_MAX - 8 - markW, BALLOON_TEXT);
  };

  Scene.prototype.glyph = function (target, rows, x, y, color, alpha, size) {
    var step = size || 4;
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < rows[r].length; c++) {
        if (rows[r].charAt(c) === '#') target.rect(x + c * step, y + r * step, step, step, color, alpha);
      }
    }
  };

  // O "z" que sobe e some (effects__look.rs).
  Scene.prototype.sleepZ = function (target, x, headY, clock) {
    var phase = clock % Z_CYCLE_MS;
    if (phase >= Z_RISE_MS) return;
    var t = phase / Z_RISE_MS;
    var alpha = 0.9 * Math.min(1, phase / 150) * (1 - t);
    if (alpha < 0.06) return;
    var rise = Math.round(t * Z_MAX_RISE * 4);
    var sway = Math.round(Math.sin(t * 2 * Math.PI) * 2);
    this.glyph(target, SLEEP_Z, x + sway, headY - 12 - rise, this.theme.sleepZ, alpha);
  };

  // Tres pontinhos que vao aparecendo: o "pensando" que o pixtuoid nao tem.
  Scene.prototype.thought = function (target, x, y, now) {
    for (var i = 0; i < 3; i++) {
      var wave = Math.max(0, Math.sin(now / 260 - i * 1.1));
      var lift = Math.round(wave * 3);
      var alpha = 0.45 + 0.55 * wave;
      target.rect(x + i * 8, y - lift, 4, 4, this.theme.thinking, alpha);
    }
  };

  return {
    Scene: Scene,
    ROOM_W: ROOM_W,
    ROOM_H: ROOM_H,
    COLS: COLS,
    ROWS: ROWS
  };
}));
