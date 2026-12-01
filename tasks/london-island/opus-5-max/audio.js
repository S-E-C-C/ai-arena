/* =====================================================================
   audio.js — procedural ambience (Web Audio API, no audio files)
   ---------------------------------------------------------------------
   Everything is synthesised: a looping white-noise buffer filtered into
   wind, a brighter band for spring drizzle, little FM-ish bird chirps by
   day, an owl and crickets at night, and an additive bell that strikes
   when the lamps come on at dusk (and once at noon).
   The AudioContext is only created inside the user's click on the sound
   button, which is what browsers require.
   ===================================================================== */
(function (LDN) {
  'use strict';
  const M = LDN.M;

  function Ambience () {
    this.enabled = false;
    this.ctx = null;
    this.ready = false;
    this._birdTimer = 3;
    this._owlTimer = 9;
    this._cricketTimer = 4;
    this._lastLights = 0;
    this._lastHour = 0;
  }

  Ambience.prototype._build = function () {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = this.ctx = new AC();

    this.master = ctx.createGain();
    this.master.gain.value = 0.0001;
    this.master.connect(ctx.destination);

    // 2s of white noise, looped: the source for wind and rain
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + w * 0.08) * 0.985;      // slight brown tilt, softer hiss
      d[i] = M.clamp(w * 0.45 + last, -1, 1);
    }
    this.noise = buf;

    /* ---- wind ---------------------------------------------------- */
    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = buf;
    this.windSrc.loop = true;
    this.windLp = ctx.createBiquadFilter();
    this.windLp.type = 'lowpass';
    this.windLp.frequency.value = 400;
    this.windLp.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    this.windSrc.connect(this.windLp);
    this.windLp.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSrc.start(0);

    /* ---- rain ---------------------------------------------------- */
    this.rainSrc = ctx.createBufferSource();
    this.rainSrc.buffer = buf;
    this.rainSrc.loop = true;
    this.rainHp = ctx.createBiquadFilter();
    this.rainHp.type = 'highpass';
    this.rainHp.frequency.value = 1400;
    this.rainLp = ctx.createBiquadFilter();
    this.rainLp.type = 'lowpass';
    this.rainLp.frequency.value = 7200;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rainSrc.connect(this.rainHp);
    this.rainHp.connect(this.rainLp);
    this.rainLp.connect(this.rainGain);
    this.rainGain.connect(this.master);
    this.rainSrc.start(0);

    this.ready = true;
    return true;
  };

  Ambience.prototype.toggle = function () {
    if (!this.ready && !this._build()) return false;
    this.enabled = !this.enabled;
    if (this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.enabled ? 0.5 : 0.0001, t, 0.4);
    return this.enabled;
  };

  Ambience.prototype.suspend = function () {
    if (this.ready && this.ctx.state === 'running') this.ctx.suspend();
  };
  Ambience.prototype.resumeIfEnabled = function () {
    if (this.ready && this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
  };

  /* ---- one-shot voices ------------------------------------------- */
  Ambience.prototype._tone = function (freq, dur, vol, type, glide) {
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * glide), t + dur * 0.8);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.03, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  };

  Ambience.prototype.chirp = function () {
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 1900 + Math.random() * 1300;
    for (let i = 0; i < n; i++) {
      const self = this;
      const f = base * (0.9 + Math.random() * 0.35);
      setTimeout(function () {
        if (self.enabled) self._tone(f, 0.09, 0.05, 'sine', 1.5);
      }, i * (70 + Math.random() * 60));
    }
  };

  Ambience.prototype.owl = function () {
    const self = this;
    this._tone(340, 0.42, 0.05, 'sine', 0.92);
    setTimeout(function () { if (self.enabled) self._tone(300, 0.55, 0.045, 'sine', 0.9); }, 480);
  };

  Ambience.prototype.cricket = function () {
    const self = this;
    for (let i = 0; i < 3; i++) {
      setTimeout(function () { if (self.enabled) self._tone(4300 + Math.random() * 500, 0.035, 0.018, 'square'); }, i * 90);
    }
  };

  /** Additive bell — the Big Ben strike when the lamps come on. */
  Ambience.prototype.bell = function (strikes) {
    if (!this.ready || !this.enabled) return;
    const self = this;
    const partials = [[1, 0.42], [2.01, 0.2], [2.99, 0.13], [4.04, 0.08], [5.42, 0.05], [6.8, 0.03]];
    const hit = function () {
      const ctx = self.ctx, t = ctx.currentTime, f0 = 196;
      for (let i = 0; i < partials.length; i++) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = f0 * partials[i][0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(partials[i][1] * 0.5, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4 - i * 0.3);
        o.connect(g);
        g.connect(self.master);
        o.start(t);
        o.stop(t + 3.5);
      }
    };
    for (let s = 0; s < (strikes || 1); s++) {
      setTimeout(function () { if (self.enabled) hit(); }, s * 1500);
    }
  };

  /* ---- per frame mix -------------------------------------------- */
  Ambience.prototype.update = function (dt, ctx) {
    if (!this.ready) return;
    const dn = ctx.dayNight, we = ctx.weather;

    // bell on the dusk lighting-up, and a single chime at midday
    if (this._lastLights < 0.5 && dn.lightsOn >= 0.5) this.bell(3);
    this._lastLights = dn.lightsOn;
    const hour = (6 + dn.t * 24) % 24;
    if (this._lastHour > 12 && hour <= 12) { /* wrapped */ }
    if (this._lastHour < 12 && hour >= 12) this.bell(1);
    this._lastHour = hour;

    if (!this.enabled) return;
    const at = this.ctx.currentTime;
    const w = we.weights;
    const windStrength = we.style.wind;
    // winter wind is brighter and louder, summer is a soft hush
    const cutoff = 260 + 520 * (w[3] * 1.0 + w[2] * 0.7 + w[0] * 0.4 + w[1] * 0.15) + windStrength * 130;
    this.windLp.frequency.setTargetAtTime(cutoff, at, 0.6);
    this.windGain.gain.setTargetAtTime(0.03 + windStrength * 0.085, at, 0.8);
    this.rainGain.gain.setTargetAtTime(w[0] * 0.075, at, 0.9);

    const night = dn.isNight();
    if (!night) {
      this._birdTimer -= dt;
      if (this._birdTimer <= 0) {
        this._birdTimer = 2.2 + Math.random() * 5;
        if (w[0] + w[1] > 0.3 && Math.random() < 0.85) this.chirp();
      }
    } else {
      this._owlTimer -= dt;
      if (this._owlTimer <= 0) { this._owlTimer = 9 + Math.random() * 14; this.owl(); }
      this._cricketTimer -= dt;
      if (this._cricketTimer <= 0) {
        this._cricketTimer = 1.6 + Math.random() * 3;
        if (w[1] + w[2] > 0.3) this.cricket();
      }
    }
  };

  LDN.Ambience = Ambience;
})(window.LDN);
