/* =====================================================================
 * ambientAudio.js — AmbientAudio: fully procedural soundscape (Web Audio
 * API, no audio files) that follows the day/night state.
 *
 *   Day   : soft wind (looped filtered noise) + random bird chirps
 *   Night : warm drone pad + cricket trills
 *   Dusk  : a temple bell rings when the lamps switch on
 *
 * Starts muted; the AudioContext is created on the first user click
 * (browser autoplay policy). One-shot voices disconnect themselves in
 * `onended` so long sessions don't accumulate nodes.
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  class AmbientAudio {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.birdTimer = 1;
      this.cricketTimer = 0.5;
      this.prevLight = 0;
    }

    get supported() {
      return !!(window.AudioContext || window.webkitAudioContext);
    }

    _init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);

      // Wind: 2 s of white noise, looped, through a wandering band-pass
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 520;
      bp.Q.value = 0.6;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.09;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 260;
      lfo.connect(lfoGain).connect(bp.frequency);
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      noise.connect(bp).connect(this.windGain).connect(this.master);
      noise.start();
      lfo.start();

      // Night pad: a soft open fifth + octave, low-passed
      this.padGain = ctx.createGain();
      this.padGain.gain.value = 0;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700;
      lp.connect(this.padGain).connect(this.master);
      [[110, 'sine', 0], [164.81, 'sine', 4], [220, 'triangle', -6]].forEach((v) => {
        const o = ctx.createOscillator();
        o.type = v[1];
        o.frequency.value = v[0];
        o.detune.value = v[2];
        const g = ctx.createGain();
        g.gain.value = 0.33;
        o.connect(g).connect(lp);
        o.start();
      });
    }

    /** Toggle; returns the new enabled state. Must be called from a user gesture. */
    toggle() {
      if (!this.supported) return false;
      if (!this.ctx) this._init();
      const now = this.ctx.currentTime;
      if (this.enabled) {
        this.enabled = false;
        this.master.gain.setTargetAtTime(0, now, 0.15);
        setTimeout(() => { if (!this.enabled && this.ctx) this.ctx.suspend(); }, 600);
      } else {
        this.enabled = true;
        this.ctx.resume();
        this.master.gain.setTargetAtTime(0.75, now, 0.3);
      }
      return this.enabled;
    }

    _voice(type, freq) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.value = 0;
      o.connect(g).connect(this.master);
      o.onended = () => { o.disconnect(); g.disconnect(); };
      return { o, g };
    }

    _chirp() {
      const t0 = this.ctx.currentTime + 0.02;
      const notes = 2 + Math.floor(Math.random() * 3);
      const base = U.rand(2300, 3400);
      const { o, g } = this._voice('sine', base);
      for (let k = 0; k < notes; k++) {
        const t = t0 + k * 0.13;
        o.frequency.setValueAtTime(base, t);
        o.frequency.exponentialRampToValueAtTime(base * U.rand(1.3, 1.6), t + 0.06);
        o.frequency.exponentialRampToValueAtTime(base * 0.9, t + 0.1);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.05, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.1);
      }
      o.start(t0);
      o.stop(t0 + notes * 0.13 + 0.05);
    }

    _cricket() {
      const t0 = this.ctx.currentTime + 0.02;
      const { o, g } = this._voice('sine', U.rand(4200, 4700));
      const pulses = 3 + Math.floor(Math.random() * 3);
      for (let k = 0; k < pulses; k++) {
        const t = t0 + k * 0.045;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.018, t + 0.008);
        g.gain.linearRampToValueAtTime(0, t + 0.03);
      }
      o.start(t0);
      o.stop(t0 + pulses * 0.045 + 0.05);
    }

    _bell() {
      const t0 = this.ctx.currentTime + 0.02;
      // inharmonic partials of a bonshō-like bell with long exponential decay
      [[98, 0.12, 5], [196, 0.06, 4], [270, 0.05, 3], [529, 0.025, 2]].forEach((p) => {
        const { o, g } = this._voice('sine', p[0]);
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(p[1], t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + p[2]);
        o.start(t0);
        o.stop(t0 + p[2] + 0.1);
      });
    }

    /** Called every frame with the DayNightCycle state. */
    update(dt, state, speed) {
      if (!this.enabled || !this.ctx) {
        this.prevLight = state.lightLevel;
        return;
      }
      const now = this.ctx.currentTime;
      const day = state.daylight;
      const night = 1 - day;
      this.windGain.gain.setTargetAtTime(0.05 + 0.09 * day, now, 0.4);
      this.padGain.gain.setTargetAtTime(0.045 * night, now, 0.6);

      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        if (day > 0.6) this._chirp();
        this.birdTimer = U.rand(0.5, 2.2);
      }
      this.cricketTimer -= dt;
      if (this.cricketTimer <= 0) {
        if (night > 0.6) this._cricket();
        this.cricketTimer = U.rand(0.18, 0.6);
      }
      if (state.lightLevel > 0.5 && this.prevLight <= 0.5 && (speed || 1) <= 4) this._bell();
      this.prevLight = state.lightLevel;
    }
  }

  TI.AmbientAudio = AmbientAudio;
})(window.TI);
