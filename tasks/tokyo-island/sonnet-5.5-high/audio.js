'use strict';
/* ==========================================================================
 * audio.js — AmbientAudio (Web Audio API, fully synthesised, no assets)
 *
 *   day   : soft wind (filtered noise) + occasional bird chirps
 *   night : crickets (AM-modulated 4.3 kHz tone) + low airy pad
 * Cross-fades with the `night` amount supplied by DayNightCycle.
 * Starts muted; browsers require a user gesture, so it is enabled by the
 * sound button (or the M key).
 * ========================================================================== */
class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.chirpTimer = 1;
  }

  toggle() {
    return this.enabled ? this.disable() : this.enable();
  }

  enable() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try { this.ctx = new AC(); } catch (e) { return false; }
      this._build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.setTargetAtTime(0.7, this.ctx.currentTime, 0.25);
    this.enabled = true;
    return true;
  }

  disable() {
    if (this.ctx) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    this.enabled = false;
    return false;
  }

  _build() {
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = 0;
    this.master.connect(c.destination);

    // Wind: looping brown-ish noise through a slowly modulated low-pass.
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    const noise = c.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    this.windFilter = c.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    this.windGain = c.createGain();
    this.windGain.gain.value = 0;
    noise.connect(this.windFilter).connect(this.windGain).connect(this.master);
    noise.start();

    // Crickets: 4.3 kHz tone, amplitude-pulsed by a ~9 Hz LFO.
    const osc = c.createOscillator();
    osc.frequency.value = 4300;
    const am = c.createGain();
    am.gain.value = 0.5;
    const lfo = c.createOscillator();
    lfo.frequency.value = 9;
    const lfoDepth = c.createGain();
    lfoDepth.gain.value = 0.5;
    lfo.connect(lfoDepth).connect(am.gain);
    this.cricketGain = c.createGain();
    this.cricketGain.gain.value = 0;
    osc.connect(am).connect(this.cricketGain).connect(this.master);
    osc.start(); lfo.start();

    // Night pad: two soft sines a fifth apart.
    this.padGain = c.createGain();
    this.padGain.gain.value = 0;
    [196, 294].forEach((f) => {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(this.padGain);
      o.start();
    });
    this.padGain.connect(this.master);
  }

  _chirp(level) {
    const c = this.ctx, now = c.currentTime;
    const base = 2200 + Math.random() * 1400;
    const n = 1 + ((Math.random() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const t0 = now + i * 0.13;
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(base, t0);
      o.frequency.exponentialRampToValueAtTime(base * 1.5, t0 + 0.08);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.05 * level, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.11);
      o.connect(g).connect(this.master);
      o.start(t0);
      o.stop(t0 + 0.13);
    }
  }

  /** @param {number} night 0 (day) … 1 (deep night) */
  update(dt, t, night) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const day = 1 - night;
    this.windGain.gain.setTargetAtTime(0.05 + 0.07 * day + 0.02 * Math.sin(t * 0.4), now, 0.3);
    this.windFilter.frequency.setTargetAtTime(380 + 260 * (0.5 + 0.5 * Math.sin(t * 0.35)), now, 0.3);
    this.cricketGain.gain.setTargetAtTime(0.03 * night * night, now, 0.4);
    this.padGain.gain.setTargetAtTime(0.025 * night, now, 0.5);
    this.chirpTimer -= dt;
    if (this.chirpTimer <= 0) {
      if (day > 0.4) this._chirp(day);
      this.chirpTimer = 0.6 + Math.random() * 2.6;
    }
  }
}
