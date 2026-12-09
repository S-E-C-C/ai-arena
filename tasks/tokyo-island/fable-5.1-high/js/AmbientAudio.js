/* global Utils */
/**
 * AmbientAudio — procedural soundscape with the Web Audio API (no audio files).
 *
 *  Day   : soft wind (filtered noise) + random bird chirps
 *  Night : darker wind + crickets (AM-modulated sine bursts) + a low drone pad
 *
 * The two layers cross-fade with `state.nightFactor`. Audio can only start
 * after a user gesture, so `start()` is called from the sound button.
 */
class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.birdTimer = 1.5;
    this.volume = 0.8;
  }

  get supported() {
    return !!(window.AudioContext || window.webkitAudioContext);
  }

  /** Toggle on/off. Returns the new enabled state. */
  toggle() {
    if (this.enabled) {
      this.enabled = false;
      if (this.ctx) {
        this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
        setTimeout(() => { if (!this.enabled && this.ctx) this.ctx.suspend(); }, 400);
      }
      return false;
    }
    if (!this.supported) return false;
    if (!this.ctx) this._build();
    this.ctx.resume();
    this.enabled = true;
    this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.3);
    return true;
  }

  _build() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = this.ctx = new Ctx();

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    // --- Wind: looping white noise → low-pass → slowly modulated gain ---------
    const seconds = 2;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 480;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.09;
    noise.connect(this.windFilter).connect(this.windGain).connect(this.master);
    noise.start();
    // gusts: LFO wobbles the wind gain
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.11;
    const windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 0.045;
    windLfo.connect(windLfoGain).connect(this.windGain.gain);
    windLfo.start();

    // --- Crickets: high sine, amplitude-modulated at ~26 Hz, gated in bursts --
    const cricket = ctx.createOscillator();
    cricket.type = 'sine';
    cricket.frequency.value = 4150;
    const am = ctx.createGain();
    am.gain.value = 0.5;
    const amLfo = ctx.createOscillator();
    amLfo.frequency.value = 26;
    const amDepth = ctx.createGain();
    amDepth.gain.value = 0.5;
    amLfo.connect(amDepth).connect(am.gain);
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    cricket.connect(am).connect(this.cricketGain).connect(this.master);
    cricket.start();
    amLfo.start();

    // --- Night pad: two detuned low tones --------------------------------------
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    [110, 164.8].forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.6 : 0.35;
      osc.connect(g).connect(this.padGain);
      osc.start();
    });
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 500;
    this.padGain.connect(padFilter).connect(this.master);

    // --- Birds share one gain so day-fade is a single parameter --------------
    this.birdGain = ctx.createGain();
    this.birdGain.gain.value = 0;
    this.birdGain.connect(this.master);
  }

  /** A short 2–4 note chirp with a rising pitch glide per note. */
  _chirp() {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.02;
    const notes = 2 + Math.floor(Math.random() * 3);
    const base = Utils.rand(2200, 3400);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const env = ctx.createGain();
    env.gain.value = 0;
    osc.connect(env).connect(this.birdGain);
    for (let k = 0; k < notes; k++) {
      const t = t0 + k * 0.14;
      osc.frequency.setValueAtTime(base * Utils.rand(0.95, 1.05), t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.4, t + 0.08);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.5, t + 0.02);
      env.gain.linearRampToValueAtTime(0, t + 0.1);
    }
    osc.start(t0);
    osc.stop(t0 + notes * 0.14 + 0.05);
    osc.onended = () => { osc.disconnect(); env.disconnect(); };
  }

  /** Called every frame with the cycle state; cheap parameter updates only. */
  update(dt, state, time) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const night = state.nightFactor;
    const day = 1 - night;

    this.windFilter.frequency.setTargetAtTime(260 + 260 * day, now, 0.5);
    this.windGain.gain.setTargetAtTime(0.06 + 0.04 * day, now, 0.5);

    // crickets chirp in bursts (gate), only at night
    const gate = Math.sin(time * 4.3) > 0.1 ? 1 : 0.25;
    this.cricketGain.gain.setTargetAtTime(0.028 * night * gate, now, 0.04);
    this.padGain.gain.setTargetAtTime(0.045 * night, now, 0.5);
    this.birdGain.gain.setTargetAtTime(0.12 * Utils.smoothstep(0.4, 0.9, day), now, 0.3);

    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      if (day > 0.5) this._chirp();
      this.birdTimer = Utils.rand(1.2, 4.0);
    }
  }
}

window.AmbientAudio = AmbientAudio;
