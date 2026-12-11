/* Procedural bed via Web Audio. Off until the user asks — no autoplay. */

class AmbientAudio {
  constructor() {
    this.enabled = false;
    this.ctx = null;
    this._birdAt = 1.2;
    this._cricketAt = 0.4;
    this._time = 0;
  }

  _build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = "lowpass";
    this.windFilter.frequency.value = 700;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.045;
    noise.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    noise.start();

    this.drone = ctx.createOscillator();
    this.drone.type = "sine";
    this.drone.frequency.value = 98;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    this.drone.connect(this.droneGain);
    this.droneGain.connect(this.master);
    this.drone.start();
    return true;
  }

  toggle() {
    if (!this.ctx && !this._build()) return false;
    this.enabled = !this.enabled;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.enabled ? 0.85 : 0, now, 0.06);
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.enabled;
  }

  _blip(freq, dur, type, gain) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    const t0 = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
    osc.onended = function () {
      osc.disconnect();
      g.disconnect();
    };
  }

  update(dt, state) {
    if (!this.enabled || !this.ctx) return;
    this._time += dt;
    const day = clamp(state.sunDir.y, 0, 1);
    const now = this.ctx.currentTime;
    this.windFilter.frequency.setTargetAtTime(280 + day * 1200, now, 0.4);
    this.droneGain.gain.setTargetAtTime(state.light * 0.018, now, 0.4);

    if (day > 0.35 && this._time > this._birdAt) {
      const base = 880 + Math.random() * 500;
      this._blip(base, 0.12, "sine", 0.03);
      this._blip(base * 1.25, 0.1, "sine", 0.02);
      this._birdAt = this._time + 2.4 + Math.random() * 3.5;
    }
    if (state.light > 0.45 && this._time > this._cricketAt) {
      this._blip(3600 + Math.random() * 700, 0.045, "triangle", 0.02);
      this._cricketAt = this._time + 0.28 + Math.random() * 0.45;
    }
  }
}
