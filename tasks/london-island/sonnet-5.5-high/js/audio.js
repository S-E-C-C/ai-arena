/* ==========================================================================
 * audio.js — AmbientAudio (Web Audio API, fully procedural, no files).
 *   - wind: looped noise through a low-pass whose cut-off is modulated by an LFO
 *           (stronger in autumn / winter)
 *   - birds: random FM chirps in daylight (spring / summer)
 *   - crickets: amplitude-modulated 4.3 kHz tone at night (warm seasons)
 *   - bell: Big Ben style strike when the lamps switch on at dusk
 * Off by default (browsers block autoplay) — toggle with the 🔊 button / M.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;

  class AmbientAudio {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.chirpTimer = 1;
      this.accum = 0;
      this.lastLamp = 0;
    }

    _init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);

      // 2 s of noise, shared by the wind layer
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = last * 6; }   // brown-ish noise
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      this.lp = ctx.createBiquadFilter();
      this.lp.type = 'lowpass'; this.lp.frequency.value = 420;
      this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
      src.connect(this.lp); this.lp.connect(this.windGain); this.windGain.connect(this.master);
      const lfo = ctx.createOscillator(), lfoG = ctx.createGain();
      lfo.frequency.value = 0.13; lfoG.gain.value = 180;
      lfo.connect(lfoG); lfoG.connect(this.lp.frequency);
      src.start(); lfo.start();

      // crickets: sine 4.3 kHz, gated by a fast LFO
      const cr = ctx.createOscillator(); cr.frequency.value = 4300;
      const gate = ctx.createGain(); gate.gain.value = 0.5;
      const gl = ctx.createOscillator(), glg = ctx.createGain();
      gl.frequency.value = 13; glg.gain.value = 0.5;
      gl.connect(glg); glg.connect(gate.gain);
      this.cricketGain = ctx.createGain(); this.cricketGain.gain.value = 0;
      cr.connect(gate); gate.connect(this.cricketGain); this.cricketGain.connect(this.master);
      cr.start(); gl.start();
      return true;
    }

    toggle() {
      if (!this.ctx && !this._init()) return false;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.enabled = !this.enabled;
      this.master.gain.setTargetAtTime(this.enabled ? 0.9 : 0, this.ctx.currentTime, 0.25);
      return this.enabled;
    }

    chirp() {
      const ctx = this.ctx, now = ctx.currentTime, notes = 2 + Math.floor(Math.random() * 3);
      const base = 2200 + Math.random() * 1800;
      for (let n = 0; n < notes; n++) {
        const o = ctx.createOscillator(), g = ctx.createGain(), t0 = now + n * 0.13;
        o.type = 'sine';
        o.frequency.setValueAtTime(base, t0);
        o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.4), t0 + 0.09);
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.05, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.11);
        o.connect(g); g.connect(this.master);
        o.start(t0); o.stop(t0 + 0.13);
      }
    }

    bell(strikes) {
      const ctx = this.ctx;
      for (let s = 0; s < strikes; s++) {
        const t0 = ctx.currentTime + s * 1.4;
        [[196, 0.22], [392, 0.1], [540, 0.07], [1058, 0.035]].forEach(function (p) {   // inharmonic partials = bell timbre
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.frequency.value = p[0];
          g.gain.setValueAtTime(0, t0);
          g.gain.linearRampToValueAtTime(p[1], t0 + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0005, t0 + 3.2);
          o.connect(g); g.connect(this.master);
          o.start(t0); o.stop(t0 + 3.3);
        }, this);
      }
    }

    /** @param st { dt, daylight, night, lamp, w:[spring,summer,autumn,winter] } */
    update(dt, st) {
      if (!this.ctx || !this.enabled) { this.lastLamp = st.lamp; return; }
      this.accum += dt;
      if (this.accum >= 0.25) {                       // throttle parameter automation
        const w = st.w, t = this.ctx.currentTime;
        this.windGain.gain.setTargetAtTime(0.05 + 0.22 * w[3] + 0.12 * w[2] + 0.04 * w[0], t, 0.4);
        this.cricketGain.gain.setTargetAtTime(st.night * (0.02 * w[1] + 0.01 * w[0] + 0.012 * w[2]), t, 0.4);
        this.accum = 0;
      }
      this.chirpTimer -= dt;
      if (this.chirpTimer <= 0) {
        const birdy = st.daylight * (st.w[0] + st.w[1] * 0.8);
        if (Math.random() < birdy) this.chirp();
        this.chirpTimer = 0.8 + Math.random() * 2.2;
      }
      if (this.lastLamp < 0.5 && st.lamp >= 0.5) this.bell(3);   // lamps just came on -> three strikes
      this.lastLamp = st.lamp;
    }
  }

  LI.AmbientAudio = AmbientAudio;
})();
