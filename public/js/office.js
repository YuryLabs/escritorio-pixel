(function () {
  'use strict';

  // ES5 puro: o iPad 2 (Safari 9) nao tem let, const, arrow, fetch nem modulos.
  // A pagina so desenha: toda a conta de cor e de estado vem pronta do PC.

  var SCALE = 2;
  var FALLBACK_MS = 33;
  var RECONNECT_MS = 5000;
  var PING_MS = 60000;
  var PONG_TIMEOUT_MS = 10000;
  var CONNECT_TIMEOUT_MS = 8000;
  var ART_RETRY_MS = 5000;
  var SWEEP_EVERY = 400;

  var scene = null;
  var target = null;
  var sessions = [];
  var byId = {};
  var reconnecting = false;
  var activeSocket = null;
  var pingTimer = null;
  var pongTimer = null;
  var connectTimer = null;
  var knownBootId = '';
  var knownAssets = '';
  var soundMode = 'off';
  var audioCtx = null;
  var hasSnapshot = false;
  var audioUnlocked = false;
  var frames = 0;
  var dirty = true;
  var nextDrawAt = 0;
  var RGB_CACHE = {};

  var NOTICE_I18N = {
    'pt-BR': {
      connecting: 'conectando ao PC\u2026',
      disconnected: 'sem conexao com o PC',
      waiting: 'aguardando o PC\u2026'
    },
    en: {
      connecting: 'connecting to PC\u2026',
      disconnected: 'disconnected from PC',
      waiting: 'waiting for PC\u2026'
    },
    es: {
      connecting: 'conectando al PC\u2026',
      disconnected: 'sin conexi\u00f3n con el PC',
      waiting: 'esperando al PC\u2026'
    }
  };

  var currentLang = 'pt-BR';
  try {
    var storedLang = window.localStorage ? window.localStorage.getItem('escritorio_lang') : '';
    if (NOTICE_I18N[storedLang]) currentLang = storedLang;
  } catch (error) {}
  var noticeKey = '';

  function tNotice(key) {
    if (!key) return '';
    var map = NOTICE_I18N[currentLang] || NOTICE_I18N['pt-BR'];
    return map[key] || '';
  }

  function calmSessions() {
    var changed = false;
    var next = [];
    for (var id in byId) {
      var s = byId[id];
      if (!s) continue;
      if (s.state !== 'idle' && s.state !== 'sleeping') {
        var copy = {};
        for (var k in s) copy[k] = s[k];
        copy.state = 'idle';
        copy.doing = '';
        copy.helper = '';
        copy.helpers = [];
        byId[id] = copy;
        changed = true;
      }
      next.push(byId[id]);
    }
    if (changed) {
      sessions = next;
      dirty = true;
    }
  }

  function setNoticeKey(key) {
    noticeKey = key || '';
    if (noticeKey === 'disconnected') calmSessions();
    if (scene) scene.notice = tNotice(noticeKey);
  }

  function rgbOf(hex) {
    var cached = RGB_CACHE[hex];
    if (cached) return cached;
    var rgb = [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16)
    ];
    RGB_CACHE[hex] = rgb;
    return rgb;
  }

  // O alvo de desenho: a cena fala em celulas da arte, aqui elas viram pixels.
  // Cada sprite e desenhado uma vez num canvas proprio e depois so copiado.
  function Target(ctx, scale, cache) {
    this.ctx = ctx;
    this.scale = scale;
    this.cache = cache || {};
    this.used = {};
  }

  Target.prototype.rect = function (x, y, w, h, color, alpha) {
    var s = this.scale;
    this.ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x * s, y * s, w * s, h * s);
    this.ctx.globalAlpha = 1;
  };

  Target.prototype.grid = function (grid, x, y, palette, key) {
    this.used[key] = true;
    var image = this.cache[key];
    if (!image) image = this.cache[key] = bake(grid, palette, this.scale);
    this.ctx.drawImage(image, Math.round(x * this.scale), Math.round(y * this.scale));
  };

  Target.prototype.layer = function (key, w, h, draw) {
    this.used[key] = true;
    var image = this.cache[key];
    if (!image) {
      var canvas = document.createElement('canvas');
      canvas.width = w * this.scale;
      canvas.height = h * this.scale;
      draw(new Target(canvas.getContext('2d'), this.scale, this.cache));
      image = this.cache[key] = canvas;
    }
    this.ctx.drawImage(image, 0, 0);
  };

  Target.prototype.font = function (sizeCells) {
    this.ctx.font = 'bold ' + Math.round((sizeCells || 6.5) * this.scale) +
      'px "Helvetica Neue", Helvetica, Arial, sans-serif';
  };

  // A largura de um texto, em celulas da arte, para a cena poder desenhar em
  // volta dele (o balao).
  Target.prototype.measure = function (str, sizeCells) {
    this.font(sizeCells);
    return this.ctx.measureText(str).width / this.scale;
  };

  // Com `minSizeCells`, a fonte encolhe ate o texto caber inteiro na largura;
  // so depois disso ele e cortado com "…". Com `lineCells`, o texto fica
  // centralizado na vertical dentro de uma faixa dessa altura.
  Target.prototype.text = function (centerX, y, str, color, maxCells, sizeCells, minSizeCells, lineCells) {
    var ctx = this.ctx;
    var s = this.scale;
    var size = sizeCells || 6.5;
    var limit = maxCells * s;
    var out = str;
    this.font(size);
    while (minSizeCells && size > minSizeCells && ctx.measureText(out).width > limit) {
      size -= 0.5;
      this.font(size);
    }
    while (out.length > 1 && ctx.measureText(out).width > limit) out = out.slice(0, -2) + '\u2026';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    var top = lineCells ? y + (lineCells - size) / 2 : y;
    ctx.fillText(out, Math.round(centerX * s), Math.round(top * s));
  };

  // Joga fora as imagens que ninguem usou no ultimo quadro (sessoes que sairam).
  Target.prototype.sweep = function () {
    for (var key in this.cache) {
      if (!this.used[key]) delete this.cache[key];
    }
    this.used = {};
  };

  Target.prototype.speckle = function (y0, w, h, baseHex, lightHex, darkHex) {
    var s = this.scale;
    var pw = w * s;
    var ph = h * s;
    var img = this.ctx.createImageData(pw, ph);
    var data = img.data;
    var base = rgbOf(baseHex);
    var light = rgbOf(lightHex);
    var dark = rgbOf(darkHex);
    var x, y, sy, sx, ry, speckle, tone, rgb, rowStart, off;
    for (y = 0; y < h; y++) {
      ry = y0 + y;
      for (x = 0; x < w; x++) {
        speckle = ((x * 73 + ry * 151) ^ (x * 11 ^ ry * 37)) >>> 0;
        tone = speckle % 17;
        rgb = tone < 2 ? light : (tone < 4 ? dark : base);
        for (sy = 0; sy < s; sy++) {
          rowStart = ((y * s + sy) * pw + x * s) * 4;
          for (sx = 0; sx < s; sx++) {
            off = rowStart + sx * 4;
            data[off] = rgb[0];
            data[off + 1] = rgb[1];
            data[off + 2] = rgb[2];
            data[off + 3] = 255;
          }
        }
      }
    }
    this.ctx.putImageData(img, 0, y0 * s);
  };

  function bake(grid, palette, scale) {
    var canvas = document.createElement('canvas');
    var cw = grid.w * scale;
    var ch = grid.h * scale;
    canvas.width = cw;
    canvas.height = ch;
    var ctx = canvas.getContext('2d');
    var img = ctx.createImageData(cw, ch);
    var data = img.data;
    var rgbs = [];
    var i, y, x, sy, sx, index, rgb, rowStart, off;
    for (i = 0; i < palette.length; i++) {
      rgbs[i] = palette[i] ? rgbOf(palette[i]) : null;
    }
    for (y = 0; y < grid.h; y++) {
      for (x = 0; x < grid.w; x++) {
        index = grid.cells[y * grid.w + x];
        if (index < 0) continue;
        rgb = rgbs[index];
        if (!rgb) continue;
        for (sy = 0; sy < scale; sy++) {
          rowStart = ((y * scale + sy) * cw + x * scale) * 4;
          for (sx = 0; sx < scale; sx++) {
            off = rowStart + sx * 4;
            data[off] = rgb[0];
            data[off + 1] = rgb[1];
            data[off + 2] = rgb[2];
            data[off + 3] = 255;
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function fail(text) {
    var canvas = document.getElementById('tela');
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#24283b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#a9b1d6';
    ctx.font = 'bold 20px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  }

  function ensureAudio() {
    if (audioCtx) return audioCtx;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
    } catch (error) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function unlockAudio() {
    var ctx = ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended' && ctx.resume) {
      try { ctx.resume(); } catch (error) {}
    }
    if (!audioUnlocked) {
      audioUnlocked = true;
      try {
        var buf = ctx.createBuffer(1, 1, 22050);
        var src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        if (src.start) src.start(0);
        else if (src.noteOn) src.noteOn(0);
      } catch (error) {}
    }
  }

  function beep(ctx, freq, startOffset, dur, gainVal) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    var t0 = ctx.currentTime + startOffset;
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function playTone(kind, force) {
    if (!force && soundMode === 'off') return;
    var ctx = ensureAudio();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      if (kind === 'urgent') {
        beep(ctx, 520, 0, 0.12, 0.16);
        beep(ctx, 660, 0.14, 0.16, 0.16);
      } else {
        beep(ctx, 440, 0, 0.11, 0.11);
      }
    } catch (error) {}
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.lang === 'string' && NOTICE_I18N[cfg.lang]) {
      currentLang = cfg.lang;
      try {
        if (window.localStorage) window.localStorage.setItem('escritorio_lang', currentLang);
      } catch (error) {}
      if (scene && noticeKey) scene.notice = tNotice(noticeKey);
    }
    if (typeof cfg.soundMode === 'string') soundMode = cfg.soundMode;
    if (scene && scene.setConfig) scene.setConfig(cfg);
    if (scene && scene.theme) {
      document.body.style.background = scene.theme.carpet;
    }
    dirty = true;
  }

  function put(session) {
    var prev = byId[session.id];
    var prevState = prev ? prev.state : '';
    byId[session.id] = session;
    sessions = [];
    for (var id in byId) sessions.push(byId[id]);
    if (prevState && prevState !== session.state) {
      if (session.state === 'notification' || session.state === 'error') {
        playTone('urgent');
      } else if (session.state === 'attention' && soundMode === 'all') {
        playTone('replied');
      }
    }
  }

  function drop(id) {
    delete byId[id];
    sessions = [];
    for (var other in byId) sessions.push(byId[other]);
  }

  function handle(message) {
    if (message.type === 'snapshot') {
      if (message.assets && knownAssets && message.assets !== knownAssets) {
        location.reload();
        return;
      }
      if (message.assets) knownAssets = message.assets;
      if (message.bootId) knownBootId = message.bootId;
      if (message.config) applyConfig(message.config);
      var prevById = byId;
      var had = hasSnapshot;
      hasSnapshot = true;
      byId = {};
      var tone = '';
      for (var i = 0; i < message.sessions.length; i++) {
        var s = message.sessions[i];
        byId[s.id] = s;
        if (had && prevById[s.id] && prevById[s.id].state !== s.state) {
          if (s.state === 'notification' || s.state === 'error') tone = 'urgent';
          else if (!tone && s.state === 'attention' && soundMode === 'all') tone = 'replied';
        }
      }
      if (tone) playTone(tone);
      sessions = [];
      for (var id in byId) sessions.push(byId[id]);
      dirty = true;
    } else if (message.type === 'session') {
      put(message.session);
      dirty = true;
    } else if (message.type === 'gone') {
      drop(message.id);
      dirty = true;
    } else if (message.type === 'config') {
      applyConfig(message.config);
    } else if (message.type === 'sound') {
      playTone(message.kind === 'replied' ? 'replied' : 'urgent', true);
    } else if (message.type === 'status') {
      noticeKey = '';
      scene.notice = message.text || '';
      dirty = true;
    } else if (message.type === 'reload') {
      location.reload();
    }
  }

  function clearTimers() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
  }

  function dropSocket(socket) {
    clearTimers();
    if (activeSocket === socket) activeSocket = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try { socket.close(); } catch (error) {}
    }
  }

  function scheduleReconnect() {
    if (reconnecting) return;
    reconnecting = true;
    setTimeout(function () {
      reconnecting = false;
      connect();
    }, RECONNECT_MS);
  }

  function sendPing() {
    var sock = activeSocket;
    if (!sock || sock.readyState !== 1) return;
    if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
    try {
      sock.send('{"type":"ping"}');
    } catch (error) {
      dropSocket(sock);
      setNoticeKey('disconnected');
      dirty = true;
      scheduleReconnect();
      return;
    }
    pongTimer = setTimeout(function () {
      if (activeSocket !== sock) return;
      dropSocket(sock);
      setNoticeKey('disconnected');
      dirty = true;
      scheduleReconnect();
    }, PONG_TIMEOUT_MS);
  }

  function connect() {
    if (activeSocket && (activeSocket.readyState === 0 || activeSocket.readyState === 1)) return;
    var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    var socket;
    try {
      socket = new WebSocket(url);
    } catch (error) {
      scheduleReconnect();
      return;
    }
    activeSocket = socket;
    clearTimers();
    connectTimer = setTimeout(function () {
      if (activeSocket !== socket || socket.readyState === 1) return;
      dropSocket(socket);
      setNoticeKey('disconnected');
      dirty = true;
      scheduleReconnect();
    }, CONNECT_TIMEOUT_MS);
    socket.onopen = function () {
      if (activeSocket !== socket) return;
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
      setNoticeKey('');
      dirty = true;
      pingTimer = setInterval(sendPing, PING_MS);
    };
    socket.onmessage = function (event) {
      if (activeSocket !== socket) return;
      if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
      var message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        return;
      }
      if (message && message.type === 'pong') return;
      handle(message);
    };
    socket.onerror = function () {
      if (activeSocket !== socket) return;
      dropSocket(socket);
      setNoticeKey('disconnected');
      dirty = true;
      scheduleReconnect();
    };
    socket.onclose = function () {
      if (activeSocket !== socket) return;
      dropSocket(socket);
      setNoticeKey('disconnected');
      dirty = true;
      scheduleReconnect();
    };
  }

  function frame() {
    var now = new Date().getTime();
    if (!dirty && (nextDrawAt === 0 || now < nextDrawAt)) return;
    dirty = false;
    scene.draw(target, sessions, now);
    var wait = scene.nextInterval(now);
    nextDrawAt = wait > 0 ? now + wait : 0;
    if (++frames % SWEEP_EVERY === 0) target.sweep();
  }

  function start(art) {
    var canvas = document.getElementById('tela');
    scene = new Scene.Scene(art);
    target = new Target(canvas.getContext('2d'), SCALE, {});
    setNoticeKey('connecting');
    dirty = true;
    if (document.addEventListener) {
      document.addEventListener('touchstart', unlockAudio, false);
      document.addEventListener('click', unlockAudio, false);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        if (activeSocket && activeSocket.readyState === 1) sendPing();
        else connect();
      }, false);
    }
    connect();
    var raf = window.requestAnimationFrame || window.webkitRequestAnimationFrame;
    function loop() {
      frame();
      if (raf) raf(loop);
      else setTimeout(loop, FALLBACK_MS);
    }
    loop();
  }

  function loadArt() {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', 'office-art.json', true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status !== 200) {
        fail(tNotice('waiting'));
        setTimeout(loadArt, ART_RETRY_MS);
        return;
      }
      try {
        start(JSON.parse(xhr.responseText));
      } catch (error) {
        fail(tNotice('waiting'));
        setTimeout(loadArt, ART_RETRY_MS);
      }
    };
    xhr.onerror = function () {
      fail(tNotice('waiting'));
      setTimeout(loadArt, ART_RETRY_MS);
    };
    xhr.send();
  }

  loadArt();
}());
