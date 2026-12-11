'use strict';

/**
 * AmbientAudio — procedural ambience with the Web Audio API (no external files).
 *
 *   wind      : looped white noise → low-pass filter (gust LFO) → gain
 *   drizzle   : same noise → high-pass → gain (spring)
 *   crickets  : 4.3 kHz sine amplitude-modulated at 24 Hz (summer/autumn nights)
 *   birds     : short frequency-swept chirps scheduled randomly by day (spring/summer)
 *
 * Audio only starts after a user gesture (🔊 button or the M key).
 */
class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.birdTimer = 2;
  }

  get supported() { return !!(window.AudioContext || window.webkitAudioContext); }

  _init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    // 2 s of white noise, shared by wind and rain
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Wind
    const windSrc = ctx.createBufferSource(); windSrc.buffer = buffer; windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'lowpass'; this.windFilter.frequency.value = 300; this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();
    const gustLfo = ctx.createOscillator(); gustLfo.frequency.value = 0.17;
    const gustDepth = ctx.createGain(); gustDepth.gain.value = 120;
    gustLfo.connect(gustDepth).connect(this.windFilter.frequency);
    gustLfo.start();

    // Drizzle
    const rainSrc = ctx.createBufferSource(); rainSrc.buffer = buffer; rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter(); rainFilter.type = 'highpass'; rainFilter.frequency.value = 2600;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
    rainSrc.connect(rainFilter).connect(this.rainGain).connect(this.master);
    rainSrc.start();

    // Crickets
    const cricket = ctx.createOscillator(); cricket.type = 'sine'; cricket.frequency.value = 4300;
    const am = ctx.createGain(); am.gain.value = 0;
    const amLfo = ctx.createOscillator(); amLfo.type = 'sine'; amLfo.frequency.value = 24;
    const amDepth = ctx.createGain(); amDepth.gain.value = 0.5;
    amLfo.connect(amDepth).connect(am.gain);
    this.cricketGain = ctx.createGain(); this.cricketGain.gain.value = 0;
    cricket.connect(am).connect(this.cricketGain).connect(this.master);
    cricket.start(); amLfo.start();

    this.birdGain = ctx.createGain(); this.birdGain.gain.value = 0.6;
    this.birdGain.connect(this.master);
  }

  _chirp(when, baseFreq) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator(); osc.type = 'sine';
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(baseFreq, when);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, when + 0.06);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.9, when + 0.13);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.09, when + 0.02);
    g.gain.linearRampToValueAtTime(0, when + 0.14);
    osc.connect(g).connect(this.birdGain);
    osc.start(when);
    osc.stop(when + 0.16);
  }

  _birdBurst() {
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 2000 + Math.random() * 1400;
    const t0 = this.ctx.currentTime + 0.05;
    for (let i = 0; i < n; i++) this._chirp(t0 + i * (0.17 + Math.random() * 0.08), base * (0.95 + Math.random() * 0.1));
  }

  /** Toggle ambience on/off; returns the new enabled state. */
  toggle() {
    if (!this.supported) return false;
    if (!this.ctx) this._init();
    this.enabled = !this.enabled;
    if (this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.setTargetAtTime(this.enabled ? 1 : 0, this.ctx.currentTime, 0.25);
    return this.enabled;
  }

  update(dt, seasons, state) {
    if (!this.enabled || !this.ctx) return;
    const w = seasons.weights, t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.045 + w[3] * 0.12 + w[2] * 0.05 + 0.02 * (1 - state.dayFactor), t, 0.6);
    this.windFilter.frequency.setTargetAtTime(260 + w[3] * 320 + w[2] * 140, t, 0.6);
    this.rainGain.gain.setTargetAtTime(w[0] * 0.06, t, 0.6);
    this.cricketGain.gain.setTargetAtTime(state.nightFactor * (w[1] * 0.7 + w[2] * 0.35) * 0.06, t, 0.6);

    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 1.5 + Math.random() * 4;
      if (state.dayFactor > 0.5 && (w[0] + w[1]) > 0.4) this._birdBurst();
    }
  }
}
