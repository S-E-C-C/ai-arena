/* ==========================================================================
 * AudioAmbience.js — procedural soundscape with the Web Audio API
 * (no audio files). Starts muted; the 🔊 button / M key enables it, which
 * also satisfies the browser autoplay policy (needs a user gesture).
 *
 *   wind     looping noise -> band-pass; level + cutoff follow wind gusts
 *   drizzle  noise -> high-pass; follows spring showers
 *   river    noise -> low-pass; quiets down when the Thames freezes
 *   crickets 4.4 kHz tone gated by two LFOs; summer nights
 *   birds    random synthesized chirps; daytime, mostly spring / summer
 *   Big Ben  additive bell "bong" at noon and midnight
 * Parameters are changed with setTargetAtTime -> click-free smooth fades.
 * ========================================================================== */
(function () {
  'use strict';
  const LND = (window.LND = window.LND || {});

  class AudioAmbience {
    constructor() {
      this.enabled = false;
      this.ctx = null;
    }

    _init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(ctx.destination);

      // 2 s of brown-ish noise, shared by all noise voices
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
        d[i] = last * 3.2 + (Math.random() * 2 - 1) * 0.08;
      }
      const noise = (type, freq, q) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.playbackRate.value = 0.8 + Math.random() * 0.4;
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q || 0.7;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(f).connect(g).connect(this.master);
        src.start();
        return { f, g };
      };
      this.wind = noise('bandpass', 500, 0.6);
      this.rain = noise('highpass', 2500, 0.5);
      this.river = noise('lowpass', 420, 0.7);

      // crickets: carrier gated by a fast square LFO and a slow pulse LFO
      const car = ctx.createOscillator();
      car.frequency.value = 4400;
      const gate1 = ctx.createGain(), gate2 = ctx.createGain();
      gate1.gain.value = 0.5;
      gate2.gain.value = 0.5;
      const l1 = ctx.createOscillator(), l1g = ctx.createGain();
      l1.type = 'square';
      l1.frequency.value = 28;
      l1g.gain.value = 0.5;
      l1.connect(l1g).connect(gate1.gain);
      const l2 = ctx.createOscillator(), l2g = ctx.createGain();
      l2.frequency.value = 1.6;
      l2g.gain.value = 0.5;
      l2.connect(l2g).connect(gate2.gain);
      this.crickets = ctx.createGain();
      this.crickets.gain.value = 0;
      car.connect(gate1).connect(gate2).connect(this.crickets).connect(this.master);
      car.start();
      l1.start();
      l2.start();
      return true;
    }

    /** Toggle sound; returns the new state. Must be called from a user gesture. */
    toggle() {
      if (!this.ctx && !this._init()) return false;
      this.enabled = !this.enabled;
      const t = this.ctx.currentTime;
      if (this.enabled) this.ctx.resume();
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(this.enabled ? 0.9 : 0, t, 0.25);
      if (!this.enabled) {
        setTimeout(() => {
          if (!this.enabled && this.ctx) this.ctx.suspend(); // save CPU while muted
        }, 900);
      }
      return this.enabled;
    }

    _chirp() {
      const ctx = this.ctx, t = ctx.currentTime + 0.02;
      const o = ctx.createOscillator(), g = ctx.createGain();
      const base = 2600 + Math.random() * 1800, notes = 2 + ((Math.random() * 3) | 0);
      o.type = 'sine';
      g.gain.value = 0;
      for (let i = 0; i < notes; i++) {
        const s = t + i * 0.11;
        o.frequency.setValueAtTime(base * (1 + Math.random() * 0.2), s);
        o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.3), s + 0.07);
        g.gain.setValueAtTime(0, s);
        g.gain.linearRampToValueAtTime(0.045, s + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0008, s + 0.09);
      }
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + notes * 0.11 + 0.1); // nodes are released by the browser after 'ended'
    }

    /** Big Ben style bell: inharmonic partials with long exponential decay. */
    _bell() {
      const ctx = this.ctx, t = ctx.currentTime + 0.02, f0 = 164.8; // E3
      [[0.5, 0.2, 4.5], [1, 0.26, 4], [2.0, 0.12, 3], [2.4, 0.1, 2.6], [3.0, 0.06, 2], [4.2, 0.04, 1.4]].forEach(([m, a, dur]) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f0 * m;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(a, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        o.connect(g).connect(this.master);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    }

    update(dt, env) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime, s = env.season, d = env.day, ws = env.windStrength;
      this.wind.g.gain.setTargetAtTime(0.04 + ws * 0.32, t, 0.6);
      this.wind.f.frequency.setTargetAtTime(280 + ws * 760, t, 0.6);
      this.rain.g.gain.setTargetAtTime(env.rainAmount * 0.22, t, 0.6);
      this.river.g.gain.setTargetAtTime(0.07 * (1 - s.ice), t, 0.8);
      this.crickets.gain.setTargetAtTime(s.fireflies * d.night * 0.035, t, 0.8);
      const birdRate = 1.3 * (1 - d.night) * s.birds * (1 - s.snowRate * 0.8);
      if (Math.random() < dt * birdRate) this._chirp();
      if (d.chime) this._bell();
    }
  }

  LND.AudioAmbience = AudioAmbience;
})();
