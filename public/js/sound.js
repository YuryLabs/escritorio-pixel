(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeSound = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  // Sintetizador acustico em Web Audio API (ES5 puro, compativel com Safari 9 / iOS 9.3.5).
  // Substitui bipes secos por timbres suaves de marimba/Rhodes com filtro dinamico e ataque macio.
  var KINDS = ['urgent', 'replied', 'error'];
  var audioCtx = null;
  var unlocked = false;

  function ensureContext() {
    if (audioCtx) return audioCtx;
    if (typeof window === 'undefined') return null;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
    } catch (error) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function unlock() {
    var ctx = ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended' && ctx.resume) {
      try { ctx.resume(); } catch (error) {}
    }
    if (!unlocked) {
      unlocked = true;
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

  function addPartial(ctx, dest, type, freq, t0, dur, peak, attack) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  function strike(ctx, freq, offset, dur, gainVal, brightHz, darkHz) {
    var t0 = ctx.currentTime + offset;
    var bus = ctx.destination;

    if (ctx.createBiquadFilter) {
      try {
        var filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.8;
        filter.frequency.setValueAtTime(brightHz, t0);
        filter.frequency.exponentialRampToValueAtTime(Math.max(120, darkHz), t0 + Math.min(dur * 0.7, 0.28));
        filter.connect(ctx.destination);
        bus = filter;
      } catch (error) {
        bus = ctx.destination;
      }
    }

    // Fundamental + leve chorus quente (sensacao acustica de madeira/metal vibrando).
    addPartial(ctx, bus, 'sine', freq, t0, dur, gainVal, 0.012);
    addPartial(ctx, bus, 'sine', freq * 1.0022, t0, dur * 0.92, gainVal * 0.22, 0.016);
    // 2o e 3o harmonicos decaem rapido para o brilho inicial sem fadiga auditiva.
    addPartial(ctx, bus, 'sine', freq * 2, t0, dur * 0.55, gainVal * 0.22, 0.009);
    addPartial(ctx, bus, 'triangle', freq * 3, t0, dur * 0.28, gainVal * 0.055, 0.006);
    // Toque sutil de baqueta macia nos primeiros 16 ms.
    addPartial(ctx, bus, 'triangle', freq * 2, t0, 0.018, gainVal * 0.075, 0.003);
  }

  function play(kind) {
    var ctx = ensureContext();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      if (kind === 'replied') {
        // Marimba suave ascendente (quinta justa E5 -> B5): discreto e acolhedor.
        strike(ctx, 659.25, 0, 0.24, 0.085, 1850, 720);
        strike(ctx, 987.77, 0.11, 0.34, 0.095, 1950, 760);
      } else if (kind === 'error') {
        // Cadencia descendente macia em madeira (A4 -> E4): distinta sem ser estridente.
        strike(ctx, 440.00, 0, 0.22, 0.10, 1350, 480);
        strike(ctx, 329.63, 0.15, 0.36, 0.11, 1200, 420);
      } else {
        // 'urgent' ("esperando voce"): acorde Rhodes/celesta C5+E5 -> G5+D6 com eco suave de sala.
        strike(ctx, 523.25, 0, 0.30, 0.105, 2500, 920);
        strike(ctx, 659.25, 0.015, 0.26, 0.045, 2300, 880);
        strike(ctx, 783.99, 0.125, 0.42, 0.115, 2700, 980);
        strike(ctx, 1174.66, 0.145, 0.30, 0.032, 2400, 950);
        strike(ctx, 783.99, 0.25, 0.26, 0.028, 1100, 520);
      }
    } catch (error) {}
  }

  return {
    unlock: unlock,
    play: play,
    KINDS: KINDS
  };
}));
