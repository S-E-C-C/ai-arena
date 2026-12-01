'use strict';
/* =========================================================================
 * audio.js — AmbientAudio (Web Audio API, fully procedural, no files)
 *
 *   wind     looping noise → low-pass (cut-off wobbles) → gain
 *            louder in winter / autumn, a touch louder at night
 *   rain     looping noise → high-pass + band-pass → gain (spring showers)
 *   water    soft band-passed noise for the river & waterfall
 *   birds    short FM chirp phrases during spring/summer daytime
 *   crickets pulsed high sine trains on summer/autumn nights
 *   bell     Big Ben "bong" (inharmonic partials) when the lights come on
 *
 * The AudioContext is created lazily on the first user click (autoplay
 * policy). One-shot oscillators are disconnected in `onended`, and all
 * continuous layers only move their gains with setTargetAtTime, so
 * nothing accumulates over long sessions.
 * ========================================================================= */

class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this._birdTimer = 2;
    this._cricketTimer = 1;
  }

  /** Toggle sound; returns the new enabled state. */
  toggle() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this._build();
    }
    this.enabled = !this.enabled;
    if (this.enabled) this.ctx.resume();
    this.master.gain.setTargetAtTime(this.enabled ? 0.55 : 0, this.ctx.currentTime, 0.25);
    return this.enabled;
  }

  _noiseBuffer(seconds = 2) {
    const ctx = this.ctx;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _loop(buffer, filters, gainValue = 0) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = gainValue;
    let node = src;
    for (const f of filters) { node.connect(f); node = f; }
    node.connect(gain);
    gain.connect(this.master);
    src.start();
    return gain;
  }

  _build() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);
    const noise = this._noiseBuffer(3);

    this.windLP = ctx.createBiquadFilter();
    this.windLP.type = 'lowpass';
    this.windLP.frequency.value = 500;
    this.windLP.Q.value = 0.8;
    this.windGain = this._loop(noise, [this.windLP]);

    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1200;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 4200; bp.Q.value = 0.4;
    this.rainGain = this._loop(noise, [hp, bp]);

    const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 850; wbp.Q.value = 0.6;
    this.waterGain = this._loop(noise, [wbp]);
  }

  /** Sweet two-to-four note chirp phrase. */
  _chirp() {
    const ctx = this.ctx, t0 = ctx.currentTime;
    const notes = 2 + Math.floor(Math.random() * 3);
    const base = 2200 + Math.random() * 1600;
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * (0.09 + Math.random() * 0.05);
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(base * (1 + Math.random() * 0.2), t);
      o.frequency.exponentialRampToValueAtTime(base * 1.5, t + 0.07);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.1);
      o.onended = () => { o.disconnect(); g.disconnect(); };
    }
  }

  /** Cricket: rapid pulse train of a high sine. */
  _cricket() {
    const ctx = this.ctx, t0 = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = 4300 + Math.random() * 600;
    g.gain.value = 0;
    for (let i = 0; i < 6; i++) {
      const t = t0 + i * 0.045;
      g.gain.setValueAtTime(0.0, t);
      g.gain.linearRampToValueAtTime(0.018, t + 0.012);
      g.gain.linearRampToValueAtTime(0.0, t + 0.03);
    }
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + 0.3);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }

  /** Big Ben bong — a low E with inharmonic bell partials and long decay. */
  bell() {
    if (!this.enabled) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const f0 = 164.8;
    [[1, 0.22], [2.0, 0.12], [2.76, 0.09], [5.4, 0.05], [0.5, 0.1]].forEach(([mul, amp]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f0 * mul;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(amp, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 4.5 / Math.sqrt(mul));
      o.connect(g); g.connect(this.master);
      o.start(t0); o.stop(t0 + 5);
      o.onended = () => { o.disconnect(); g.disconnect(); };
    });
  }

  update(dt, S, dn, wind) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const night = 1 - dn.daylight;
    const windAmt = 0.05 + 0.1 * S.snow + 0.07 * S.leaves + 0.03 * night + 0.03 * wind.speed;
    this.windGain.gain.setTargetAtTime(windAmt, t, 0.5);
    this.windLP.frequency.setTargetAtTime(350 + wind.speed * 300 + S.snow * 250, t, 0.8);
    this.rainGain.gain.setTargetAtTime(0.09 * S.rain, t, 0.6);
    this.waterGain.gain.setTargetAtTime(0.025 * (1 - S.ice * 0.85), t, 0.6);

    // Birds: daytime, mostly spring & summer.
    const birdRate = (S.rain * 0.6 + S.heat + S.leaves * 0.25) * dn.daylight;
    this._birdTimer -= dt;
    if (this._birdTimer <= 0) {
      this._birdTimer = 0.6 + Math.random() * 2.2;
      if (Math.random() < birdRate) this._chirp();
    }
    // Crickets: warm nights.
    const cricketRate = (S.heat + S.leaves * 0.4) * smoothstep(0.4, 0.9, night);
    this._cricketTimer -= dt;
    if (this._cricketTimer <= 0) {
      this._cricketTimer = 0.35 + Math.random() * 0.5;
      if (Math.random() < cricketRate) this._cricket();
    }
  }
}
