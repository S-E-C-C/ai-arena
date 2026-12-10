/* =============================================================================
 * audio.js — AudioSystem (Web Audio API, bonus feature)
 * -----------------------------------------------------------------------------
 * A tiny generative ambience that reacts to the weather and the clock:
 *   • Wind  — looping filtered white noise; louder in winter and at night.
 *   • Pad   — three detuned sine oscillators forming a soft chord; its cutoff
 *             and level brighten during the day and warm seasons.
 *   • Birds — occasional short chirps, only in daylight of spring/summer.
 *
 * Everything is synthesised (no audio files). The context is created lazily on
 * the first user gesture (browser autoplay policy) and the whole thing is
 * guarded so the scene still runs if Web Audio is unavailable.
 * ========================================================================== */
window.APP = window.APP || {};

class AudioSystem {
  constructor() {
    this.enabled = false;
    this.ctx = null;
    this.ready = false;
    this._birdTimer = 0;
    this._supported = !!(window.AudioContext || window.webkitAudioContext);
  }

  // Build the graph once; called from a user gesture so audio is allowed to run.
  _init() {
    if (this.ready || !this._supported) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.connect(ctx.destination);

    // --- wind: looping white-noise buffer through a low-pass ---
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf; noise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 480;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.10;
    noise.connect(this.windFilter).connect(this.windGain).connect(this.master);
    noise.start();

    // --- pad: three detuned sines (A2 / E3 / A3) ---
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 700;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.06;
    this.padFilter.connect(this.padGain).connect(this.master);
    const freqs = [110, 164.81, 220];
    this.padOsc = freqs.map((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine'; o.frequency.value = f; o.detune.value = (i - 1) * 4;
      o.connect(this.padFilter); o.start();
      return o;
    });

    this.ready = true;
  }

  toggle() { this.enabled ? this.disable() : this.enable(); return this.enabled; }

  enable() {
    if (!this._supported) return false;
    this._init();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.enabled = true;
    // fade master up
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(0.9, now, 0.4);
    return true;
  }
  disable() {
    this.enabled = false;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(0.0, now, 0.3);
  }

  // Short bird chirp built from a quick pitch-swept sine with an envelope.
  _chirp() {
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    const base = 1800 + Math.random() * 1400;
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * 1.5, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(base * 0.9, t + 0.16);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.26);
    o.onended = () => { try { o.disconnect(); g.disconnect(); } catch (e) {} };
  }

  // Modulate the ambience from the live scene state.
  update(dt, dayState, seasonDisplay) {
    if (!this.enabled || !this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const daylight = clamp(dayState.sunDir.y * 0.5 + 0.5, 0, 1); // 0 night .. 1 noon
    const warmth = seasonDisplay.warmth;                         // -0.25 .. 1
    const snow = seasonDisplay.snowIntensity;

    // Wind: stronger at night and in winter snow.
    const wind = 0.06 + (1 - daylight) * 0.10 + snow * 0.12;
    this.windGain.gain.setTargetAtTime(wind, now, 0.5);
    this.windFilter.frequency.setTargetAtTime(380 + daylight * 500, now, 0.5);

    // Pad: brighter and a touch louder in warm daylight.
    this.padFilter.frequency.setTargetAtTime(500 + daylight * 900 + warmth * 300, now, 0.6);
    this.padGain.gain.setTargetAtTime(0.045 + daylight * 0.03, now, 0.6);

    // Birds in daytime spring/summer only.
    this._birdTimer -= dt;
    if (this._birdTimer <= 0) {
      this._birdTimer = randRange(0.6, 2.0);
      const birdy = daylight * clamp(1 - snow, 0, 1) * clamp(warmth + 0.2, 0, 1);
      if (Math.random() < birdy * 0.5) this._chirp();
    }
  }
}

window.APP.AudioSystem = AudioSystem;
