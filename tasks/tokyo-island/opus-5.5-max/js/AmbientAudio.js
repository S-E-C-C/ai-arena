/* =============================================================================
 * AmbientAudio.js — procedural soundscape with the Web Audio API.
 * No audio files: everything is synthesised.
 *
 *   day   : soft wind bed + bird chirps (more frequent in the morning)
 *   night : crickets, a warm low drone and sparse koto-like plucks in the
 *           Japanese "In" (miyako-bushi) scale
 *   dusk  : a temple bell (bonshō) rings when the lights switch on
 *   dawn  : a wind-chime (fūrin) ripple as the lights switch off
 *
 * Mix levels follow DayNightCycle.dayFactor / nightFactor with smooth
 * setTargetAtTime ramps.  Audio only starts after a user gesture (browser
 * autoplay policy), and the AudioContext is suspended while muted or while
 * the tab is hidden.  One-shot nodes disconnect themselves when finished, so
 * nothing accumulates during long sessions.
 * ========================================================================== */
(function (global) {
  'use strict';

  const TI = global.TI;
  const AC = global.AudioContext || global.webkitAudioContext;
  const IN_SCALE = [293.66, 311.13, 392.0, 440.0, 466.16, 587.33, 622.25, 783.99, 880.0];

  class AmbientAudio {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this._acc = 0;
      this._next = { bird: 0, cricket: 0, pluck: 0 };
      this._suspendTimer = 0;
    }

    get supported() {
      return !!AC;
    }

    async toggle() {
      if (this.enabled) this.disable();
      else await this.enable();
      return this.enabled;
    }

    async enable() {
      if (!AC) return false;
      if (!this.ctx) this._init();
      clearTimeout(this._suspendTimer);
      try {
        await this.ctx.resume();
      } catch (e) { /* ignore */ }
      this.enabled = true;
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(0.9, t, 0.35);
      return true;
    }

    disable() {
      if (!this.ctx) return;
      this.enabled = false;
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(0, t, 0.12);
      clearTimeout(this._suspendTimer);
      this._suspendTimer = setTimeout(() => {
        if (!this.enabled && this.ctx) this.ctx.suspend();
      }, 700);
    }

    /** Called on visibilitychange: silence the context while the tab is hidden. */
    setHidden(hidden) {
      if (!this.ctx || !this.enabled) return;
      if (hidden) this.ctx.suspend();
      else this.ctx.resume();
    }

    _init() {
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 4;
      this.master.connect(comp);
      comp.connect(ctx.destination);

      // Feedback echo gives plucks / bells / birds a sense of open space.
      this.echo = ctx.createGain();
      this.echo.gain.value = 0.32;
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.34;
      const fb = ctx.createGain();
      fb.gain.value = 0.3;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2400;
      this.echo.connect(delay);
      delay.connect(lp);
      lp.connect(fb);
      fb.connect(delay);
      lp.connect(this.master);

      this.sfx = ctx.createGain();
      this.sfx.gain.value = 1;
      this.sfx.connect(this.master);
      this.sfx.connect(this.echo);

      // Wind bed: looping brown noise through a "breathing" low-pass filter.
      const src = ctx.createBufferSource();
      src.buffer = this._brownNoise(6);
      src.loop = true;
      const wf = ctx.createBiquadFilter();
      wf.type = 'lowpass';
      wf.frequency.value = 520;
      wf.Q.value = 0.7;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.09;
      const lfoAmt = ctx.createGain();
      lfoAmt.gain.value = 260;
      lfo.connect(lfoAmt);
      lfoAmt.connect(wf.frequency);
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      src.connect(wf);
      wf.connect(this.windGain);
      this.windGain.connect(this.master);
      src.start();
      lfo.start();

      // Night drone: soft open fifths (D3 · A3 · D4) with a slow tremolo.
      this.padGain = ctx.createGain();
      this.padGain.gain.value = 0;
      const padLp = ctx.createBiquadFilter();
      padLp.type = 'lowpass';
      padLp.frequency.value = 850;
      [146.83, 220.0, 293.66, 147.4].forEach((f, i) => {
        const o = ctx.createOscillator();
        o.type = i % 2 ? 'sine' : 'triangle';
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.22;
        o.connect(g);
        g.connect(padLp);
        o.start();
      });
      const trem = ctx.createOscillator();
      trem.frequency.value = 0.15;
      const tremAmt = ctx.createGain();
      tremAmt.gain.value = 0.25;
      const padVca = ctx.createGain();
      padVca.gain.value = 0.75;
      trem.connect(tremAmt);
      tremAmt.connect(padVca.gain);
      trem.start();
      padLp.connect(padVca);
      padVca.connect(this.padGain);
      this.padGain.connect(this.master);
    }

    _brownNoise(seconds) {
      const ctx = this.ctx;
      const len = Math.floor(ctx.sampleRate * seconds);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = last * 3.2;
      }
      const fade = Math.floor(ctx.sampleRate * 0.05); // de-click the loop seam
      for (let i = 0; i < fade; i++) {
        const k = i / fade;
        d[i] *= k;
        d[len - 1 - i] *= k;
      }
      return buf;
    }

    _setLevel(node, v, t) {
      if (node._target === undefined || Math.abs(node._target - v) > 0.002) {
        node.gain.setTargetAtTime(v, t, 0.5);
        node._target = v;
      }
    }

    /** Connect a one-shot voice through an optional stereo panner; auto-cleanup on end. */
    _voice(osc, nodes, pan) {
      const ctx = this.ctx;
      let out = nodes[nodes.length - 1];
      let panner = null;
      if (pan !== undefined && ctx.createStereoPanner) {
        panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        out.connect(panner);
        out = panner;
      }
      out.connect(this.sfx);
      osc.onended = () => {
        for (const n of nodes) n.disconnect();
        if (panner) panner.disconnect();
      };
    }

    _bird(t0) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = 'sine';
      const g = ctx.createGain();
      g.gain.value = 0.0001;
      o.connect(g);
      const base = 2300 + Math.random() * 1700;
      const n = 2 + Math.floor(Math.random() * 3);
      let t = t0;
      for (let i = 0; i < n; i++) {
        o.frequency.setValueAtTime(base * (1 + Math.random() * 0.08), t);
        o.frequency.exponentialRampToValueAtTime(base * (1.35 + Math.random() * 0.35), t + 0.06);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.06, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
        t += 0.1 + Math.random() * 0.06;
      }
      o.start(t0);
      o.stop(t + 0.05);
      this._voice(o, [o, g], Math.random() * 1.6 - 0.8);
    }

    _cricket(t0) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = 4200 + Math.random() * 800;
      const g = ctx.createGain();
      g.gain.value = 0.0001;
      o.connect(g);
      let t = t0;
      const pulses = 3 + Math.floor(Math.random() * 2);
      for (let i = 0; i < pulses; i++) {
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.02, t + 0.006);
        g.gain.linearRampToValueAtTime(0.0001, t + 0.03);
        t += 0.045;
      }
      o.start(t0);
      o.stop(t + 0.02);
      this._voice(o, [o, g], Math.random() * 1.8 - 0.9);
    }

    _pluck(t0) {
      const ctx = this.ctx;
      const f = IN_SCALE[Math.floor(Math.random() * IN_SCALE.length)];
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = f * 2.01;
      const g2 = ctx.createGain();
      g2.gain.value = 0.3;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3200, t0);
      lp.frequency.exponentialRampToValueAtTime(500, t0 + 1.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.075, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
      o.connect(lp);
      o2.connect(g2);
      g2.connect(lp);
      lp.connect(g);
      o.start(t0);
      o2.start(t0);
      o.stop(t0 + 1.7);
      o2.stop(t0 + 1.7);
      this._voice(o, [o, o2, g2, lp, g], Math.random() * 1.2 - 0.6);
    }

    /** Temple bell: inharmonic partials with long exponential decays. */
    _bell(t0) {
      const ctx = this.ctx;
      const f0 = 196;
      const partials = [[0.5, 0.5, 6], [1, 0.7, 5], [1.19, 0.25, 3.5], [1.5, 0.2, 3], [2, 0.28, 2.8], [2.74, 0.14, 2], [3.01, 0.1, 1.6]];
      const out = ctx.createGain();
      out.gain.value = 0.16;
      const nodes = [];
      let longest = null;
      for (const [ratio, amp, dec] of partials) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f0 * ratio * (1 + (Math.random() - 0.5) * 0.004);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(amp, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);
        o.connect(g);
        g.connect(out);
        o.start(t0);
        o.stop(t0 + dec + 0.05);
        nodes.push(o, g);
        if (!longest) longest = o;
      }
      nodes.push(out);
      this._voice(longest, nodes);
    }

    /** Fūrin wind chime: a few bright glassy pings. */
    _chime(t0) {
      const notes = [1567.98, 2093.0, 2349.32, 2637.02];
      for (let i = 0; i < 4; i++) {
        const ctx = this.ctx;
        const t = t0 + i * 0.16 + Math.random() * 0.05;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = notes[(i + Math.floor(Math.random() * 4)) % 4];
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.045, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
        o.connect(g);
        o.start(t);
        o.stop(t + 1.35);
        this._voice(o, [o, g], Math.random() * 1.4 - 0.7);
      }
    }

    /** DayNightCycle 'lights' event. */
    onLights(on) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime + 0.05;
      if (on) this._bell(t);
      else this._chime(t);
    }

    /** Called every frame; internally throttled to ~10 Hz. */
    update(dt, st) {
      if (!this.enabled || !this.ctx) return;
      this._acc += dt;
      if (this._acc < 0.1) return;
      this._acc = 0;
      const t = this.ctx.currentTime;
      const day = st.dayFactor;
      const night = st.nightFactor;
      this._setLevel(this.windGain, 0.05 + 0.07 * day + 0.03 * (1 - night), t);
      this._setLevel(this.padGain, 0.03 * night, t);
      if (day > 0.35 && t > this._next.bird) {
        this._bird(t + 0.02);
        this._next.bird = t + 0.6 + Math.random() * (3.0 - 1.6 * day);
      }
      if (night > 0.5 && t > this._next.cricket) {
        this._cricket(t + 0.02);
        this._next.cricket = t + 0.18 + Math.random() * 0.5;
      }
      if (night > 0.25 && t > this._next.pluck) {
        this._pluck(t + 0.02);
        this._next.pluck = t + 1.3 + Math.random() * 2.2;
      }
    }
  }

  TI.AmbientAudio = AmbientAudio;
})(window);
