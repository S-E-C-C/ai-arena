/* audio.js
 * Optional ambience built with the Web Audio API (off by default; browsers need a
 * user gesture before audio can start, so it begins from the sound button or M key).
 *  - Wind: looped white noise through a low-pass filter. Louder in winter and autumn.
 *  - Night chimes: short sine plucks on a pentatonic scale, played at dusk and night.
 * Nodes are disconnected when each chime ends, so long sessions don't accumulate them.
 */

const CHIME_NOTES = [523.25, 587.33, 659.25, 783.99, 880.0, 987.77];

class AmbientSound {
  constructor() {
    this.supported = !!(window.AudioContext || window.webkitAudioContext);
    this.ctx = null;
    this.enabled = false;
    this.nextChime = 0;
  }

  _init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;

    // 2 s of white noise, looped, shaped by a low-pass filter into wind.
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.master = ctx.createGain();
    this.master.gain.value = 0;

    src.connect(filter);
    filter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.master.connect(ctx.destination);
    src.start();
  }

  /** Toggle playback. Returns the new enabled state. */
  toggle() {
    if (!this.supported) return false;
    if (!this.ctx) this._init();
    this.enabled = !this.enabled;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    // setTargetAtTime gives a smooth fade instead of a click.
    this.master.gain.setTargetAtTime(this.enabled ? 0.4 : 0, this.ctx.currentTime, 0.15);
    return this.enabled;
  }

  update(dt, t, climate, nightness) {
    if (!this.ctx || !this.enabled) return;
    const p = climate.palette;
    const now = this.ctx.currentTime;

    // Wind swells with winter and autumn, with a slow gust wobble.
    const wind = 0.12 + p.snow * 0.22 + p.leaves * 0.1;
    this.windGain.gain.setTargetAtTime(wind * (0.85 + 0.15 * Math.sin(t * 0.7)), now, 0.4);

    // Night chimes at random intervals of 2.5 to 5.5 s.
    if (nightness > 0.6 && t >= this.nextChime) {
      this.nextChime = t + 2.5 + Math.random() * 3;
      this._chime(CHIME_NOTES[Math.floor(Math.random() * CHIME_NOTES.length)]);
    }
  }

  _chime(freq) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 1.8);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 1.9);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }
}
