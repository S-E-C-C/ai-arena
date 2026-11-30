/* ==========================================================================
 * audio.js  –  AmbientAudio (bonus): procedural soundscape that follows the time of day
 *
 * Everything is synthesised with the Web Audio API – no audio files.
 *   • wind            : looped brown-noise buffer -> band-pass, level + colour breathe slowly
 *   • day  (bright)   : random bird chirps (short sine sweeps)
 *   • night           : crickets (bursts of 4.5 kHz beeps), a low drone pad and
 *                       temple-bell / wind-chime notes (Japanese pentatonic) through an echo
 *   • lamps           : a soft bell when the lights switch on at dusk, a low tone when they go out
 * The AudioContext only starts after the user presses the sound button (browser autoplay policy).
 * One-shot nodes disconnect themselves in `onended`, so nothing leaks during long sessions.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const { smoothstep, Random } = NS;
  // D  E♭  G  A  B♭  (miyako-bushi / in scale), two octaves
  const SCALE = [587.33, 622.25, 783.99, 880.0, 932.33, 1174.66, 1244.5, 1567.98];

  class AmbientAudio {
    constructor() {
      this.AC = window.AudioContext || window.webkitAudioContext || null;
      this.supported = !!this.AC;
      this.ctx = null;
      this.on = false;
      this.rng = new Random(99);
      this.timers = { bird: 1.0, cricket: 0.4, chime: 2.5, mix: 0 };
      this.prevLamp = 0;
    }

    /* ---------------------------------------------------------------- graph */
    _init() {
      const ctx = (this.ctx = new this.AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);

      // echo bus used by the chimes
      this.echo = ctx.createDelay(1.0);
      this.echo.delayTime.value = 0.31;
      const fb = ctx.createGain(); fb.gain.value = 0.36;
      this.echo.connect(fb); fb.connect(this.echo);
      const echoOut = ctx.createGain(); echoOut.gain.value = 0.45;
      this.echo.connect(echoOut); echoOut.connect(this.master);

      this.dayGain = ctx.createGain(); this.dayGain.gain.value = 0; this.dayGain.connect(this.master);
      this.nightGain = ctx.createGain(); this.nightGain.gain.value = 0;
      this.nightGain.connect(this.master); this.nightGain.connect(this.echo);

      // wind: 2 s of brown noise, looped
      const len = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 520; this.windFilter.Q.value = 0.7;
      this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
      src.connect(this.windFilter); this.windFilter.connect(this.windGain); this.windGain.connect(this.master);
      src.start();
      this.noiseSrc = src;

      // night drone: two detuned sines
      this.padGain = ctx.createGain(); this.padGain.gain.value = 0;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
      [110, 164.9, 220.4].forEach((f, i) => {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
        const g = ctx.createGain(); g.gain.value = i === 2 ? 0.25 : 0.6;
        o.connect(g); g.connect(lp); o.start();
      });
      lp.connect(this.padGain); this.padGain.connect(this.master);
    }

    /** Must be called from a user gesture (click / key). Resolves to the new state. */
    async enable() {
      if (!this.supported) return false;
      try {
        if (!this.ctx) this._init();
        await this.ctx.resume();
        this.master.gain.setTargetAtTime(0.75, this.ctx.currentTime, 0.25);
        this.on = true;
      } catch (e) {
        this.on = false;
      }
      return this.on;
    }
    disable() {
      if (!this.ctx) { this.on = false; return; }
      this.on = false;
      this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      const ctx = this.ctx;
      setTimeout(() => { if (!this.on && ctx.state === 'running') ctx.suspend(); }, 700);
    }
    async toggle() { if (this.on) { this.disable(); return false; } return this.enable(); }

    /* -------------------------------------------------------------- one-shots */
    _tone(freq, t, dur, vol, dest, type, sweep) {
      const ctx = this.ctx;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (sweep) o.frequency.exponentialRampToValueAtTime(freq * sweep, t + dur * 0.8);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); g.connect(dest);
      o.start(t); o.stop(t + dur + 0.05);
      o.onended = () => { o.disconnect(); g.disconnect(); };
    }
    _bird(t) {
      const base = 2400 + this.rng.next() * 1800, n = 2 + Math.floor(this.rng.next() * 3);
      for (let i = 0; i < n; i++) this._tone(base * (1 + this.rng.next() * 0.2), t + i * 0.11, 0.09, 0.05, this.dayGain, 'sine', 1.35);
    }
    _cricket(t) {
      const f = 4300 + this.rng.next() * 500, n = 3 + Math.floor(this.rng.next() * 3);
      for (let i = 0; i < n; i++) this._tone(f, t + i * 0.05, 0.03, 0.012, this.nightGain, 'sine');
    }
    _chime(t) {
      const f = SCALE[Math.floor(this.rng.next() * SCALE.length)];
      this._tone(f, t, 2.4, 0.05, this.nightGain, 'sine');
      this._tone(f * 2.01, t, 1.2, 0.012, this.nightGain, 'sine');
    }
    _bell(t, up) {
      if (up) { this._tone(659.25, t, 2.2, 0.09, this.master, 'sine'); this._tone(987.77, t + 0.12, 2.0, 0.06, this.master, 'sine'); }
      else { this._tone(329.63, t, 1.6, 0.06, this.master, 'sine'); }
    }

    /* ---------------------------------------------------------------- update */
    /** @param st DayNightCycle.state */
    update(dt, st) {
      if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
      const ctx = this.ctx, now = ctx.currentTime, T = this.timers, sp = Math.max(0.5, st.paused ? 1 : st.speed);
      T.mix -= dt;
      if (T.mix <= 0) {
        T.mix = 0.25;
        this.dayGain.gain.setTargetAtTime(smoothstep(0.35, 0.9, st.daylight), now, 0.4);
        this.nightGain.gain.setTargetAtTime(smoothstep(0.2, 0.8, st.night), now, 0.5);
        this.padGain.gain.setTargetAtTime(0.05 * smoothstep(0.15, 0.7, st.night), now, 0.6);
        this.windGain.gain.setTargetAtTime(0.1 + 0.06 * Math.sin(now * 0.37) + 0.05 * (1 - st.night), now, 0.5);
        this.windFilter.frequency.setTargetAtTime(420 + 260 * (0.5 + 0.5 * Math.sin(now * 0.23 + 1)), now, 0.6);
      }
      if (st.daylight > 0.5) {
        T.bird -= dt * sp;
        if (T.bird <= 0) { this._bird(now + 0.02); T.bird = 0.8 + this.rng.next() * 3.2; }
      }
      if (st.night > 0.35) {
        T.cricket -= dt * sp;
        if (T.cricket <= 0) { this._cricket(now + 0.02); T.cricket = 0.3 + this.rng.next() * 0.8; }
        T.chime -= dt * sp;
        if (T.chime <= 0) { this._chime(now + 0.02); T.chime = 1.4 + this.rng.next() * 3.0; }
      }
      // lamps switching on / off
      if (this.prevLamp < 0.12 && st.lamp >= 0.12) this._bell(now + 0.02, true);
      if (this.prevLamp > 0.5 && st.lamp <= 0.5 && this.prevLamp > st.lamp) this._bell(now + 0.02, false);
      this.prevLamp = st.lamp;
    }
  }

  NS.AmbientAudio = AmbientAudio;
})(window.TokyoIsland);
