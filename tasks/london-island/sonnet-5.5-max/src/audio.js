/* ==========================================================================
 * audio.js — SoundScape (Web Audio API, fully procedural – no audio files)
 *
 *   wind bed (louder in autumn/winter, gusting)  ·  rain hiss (spring showers)
 *   birdsong by day (not in winter)              ·  crickets at night
 *   slow ambient pad whose chord follows the season
 *   Big Ben bell strike when the lamps switch on at dusk / off before dawn
 *
 * Browsers only allow audio after a user gesture, so nothing is created until
 * the user presses the sound button.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const { clamp, smoothstep } = NS.core;

  // pad chords per season (Hz): spring Cmaj7, summer D major add9, autumn A minor 7, winter F lydian
  const CHORDS = [
    [130.81, 164.81, 196.0, 246.94],
    [146.83, 185.0, 220.0, 329.63],
    [110.0, 130.81, 164.81, 196.0],
    [87.31, 130.81, 174.61, 220.0],
  ];

  class SoundScape {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.available = !!(root.AudioContext || root.webkitAudioContext);
      this.acc = 0;
      this.birdT = 1;
      this.season = -1;
    }

    /** Must be called from a user gesture (click / key). */
    toggle() {
      if (!this.available) return false;
      if (!this.ctx) { try { this._init(); } catch (e) { this.available = false; return false; } }
      this.enabled = !this.enabled;
      const c = this.ctx;
      if (this.enabled) {
        if (c.state === 'suspended') c.resume();
        this.master.gain.cancelScheduledValues(c.currentTime);
        this.master.gain.setTargetAtTime(0.9, c.currentTime, 0.4);
      } else {
        this.master.gain.cancelScheduledValues(c.currentTime);
        this.master.gain.setTargetAtTime(0, c.currentTime, 0.15);
        setTimeout(() => { if (!this.enabled && this.ctx) this.ctx.suspend(); }, 700);
      }
      return this.enabled;
    }

    _init() {
      const AC = root.AudioContext || root.webkitAudioContext;
      const c = (this.ctx = new AC());
      this.master = c.createGain(); this.master.gain.value = 0;
      const comp = c.createDynamicsCompressor();
      this.master.connect(comp); comp.connect(c.destination);

      // shared noise buffer (2 s, looped)
      const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = w * 0.5 + last * 3.2; }   // white + a little brown
      const noise = (type, freq, q) => {
        const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
        const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7;
        const g = c.createGain(); g.gain.value = 0;
        src.connect(f); f.connect(g); g.connect(this.master);
        src.start(0, Math.random());
        return { f, g };
      };
      this.wind = noise('bandpass', 380, 0.6);
      this.rain = noise('highpass', 1800, 0.5);

      // crickets: 4.4 kHz tone chopped by a ~28 Hz LFO
      const co = c.createOscillator(); co.type = 'sine'; co.frequency.value = 4400;
      const ca = c.createGain(); ca.gain.value = 0.5;
      const lfo = c.createOscillator(); lfo.frequency.value = 28;
      const lg = c.createGain(); lg.gain.value = 0.5;
      lfo.connect(lg); lg.connect(ca.gain);
      this.crickets = c.createGain(); this.crickets.gain.value = 0;
      co.connect(ca); ca.connect(this.crickets); this.crickets.connect(this.master);
      co.start(); lfo.start();

      // pad: four slow sines
      this.pad = c.createGain(); this.pad.gain.value = 0; this.pad.connect(this.master);
      this.padOsc = CHORDS[0].map((f, i) => {
        const o = c.createOscillator(); o.type = i % 2 ? 'triangle' : 'sine'; o.frequency.value = f; o.detune.value = (i - 1.5) * 4;
        const g = c.createGain(); g.gain.value = 0.25;
        o.connect(g); g.connect(this.pad); o.start();
        return o;
      });
    }

    _chirp(base) {
      const c = this.ctx, t0 = c.currentTime;
      const n = 2 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++) {
        const o = c.createOscillator(), g = c.createGain(), t = t0 + k * 0.14;
        const f0 = base * (0.9 + Math.random() * 0.4);
        o.type = 'sine';
        o.frequency.setValueAtTime(f0, t);
        o.frequency.exponentialRampToValueAtTime(f0 * (0.65 + Math.random() * 0.9), t + 0.1);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.05, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + 0.15);
      }
    }

    /** Big Ben: inharmonic bell partials with exponential decay. */
    bell(strikes) {
      if (!this.enabled || !this.ctx) return;
      const c = this.ctx;
      for (let s = 0; s < strikes; s++) {
        const t0 = c.currentTime + s * 1.9;
        [[1, 0.5, 4.2], [2.0, 0.28, 3.2], [2.4, 0.22, 2.6], [3.0, 0.14, 2.0], [4.2, 0.09, 1.5], [5.4, 0.06, 1.0]].forEach((p) => {
          const o = c.createOscillator(), g = c.createGain();
          o.type = 'sine'; o.frequency.value = 164.8 * p[0];
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(p[1] * 0.35, t0 + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + p[2]);
          o.connect(g); g.connect(this.master);
          o.start(t0); o.stop(t0 + p[2] + 0.1);
        });
      }
    }

    /**
     * @param {number} dt
     * @param {object} atm  atmosphere (day/night, lamps, season mix)
     * @param {object} wx   weather state (rain level, wind)
     * @param {object} ev   one-frame events {lampsOn, lampsOff}
     */
    update(dt, atm, wx, ev) {
      if (!this.ctx) return;
      if (ev && this.enabled) { if (ev.lampsOn) this.bell(2); else if (ev.lampsOff) this.bell(1); }
      if (!this.enabled) return;
      this.acc += dt;
      this.birdT -= dt;
      if (this.acc < 0.12) return;                           // parameter updates at ~8 Hz are plenty
      this.acc = 0;
      const c = this.ctx, now = c.currentTime, S = atm.season;
      const set = (param, v, tc) => param.setTargetAtTime(v, now, tc || 0.35);

      const gust = 0.6 + 0.4 * Math.sin(now * 0.31) * Math.sin(now * 0.113 + 1);
      set(this.wind.g.gain, 0.03 + 0.2 * S.wind * gust);
      set(this.wind.f.frequency, 260 + 520 * S.wind * gust);
      set(this.rain.g.gain, 0.17 * clamp(wx ? wx.rain : 0, 0, 1));
      set(this.crickets.gain, 0.022 * atm.night * clamp(1 - S.snow, 0, 1) * (S.fireflies > 0.1 ? 1 : 0.2));
      set(this.pad.gain, 0.05 + 0.03 * atm.night);

      // season chord (re-tune only when the dominant season changes)
      let k = 0, best = -1;
      const w = atm.seasonWeights;
      if (w) for (let i = 0; i < 4; i++) if (w[i] > best) { best = w[i]; k = i; }
      if (k !== this.season) {
        this.season = k;
        this.padOsc.forEach((o, i) => o.frequency.setTargetAtTime(CHORDS[k][i], now, 1.2));
      }
      // daytime birdsong (spring / summer / autumn)
      if (this.birdT <= 0) {
        this.birdT = 0.8 + Math.random() * 2.6;
        if (atm.day > 0.5 && S.birds > 0.3 && (!wx || wx.rain < 0.5)) this._chirp(2400 + Math.random() * 2200);
      }
    }
  }

  NS.SoundScape = SoundScape;
})(typeof window !== 'undefined' ? window : globalThis);
