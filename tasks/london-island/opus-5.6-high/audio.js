'use strict';
/* ------------------------------------------------------------------
 * audio.js — 以 Web Audio API 即時合成的環境音（無任何音檔）
 * 預設靜音，使用者按下聲音鍵後才建立 AudioContext。
 * 風聲/雨聲：濾波後的循環雜訊；鳥鳴/蟲鳴：短促振盪器；鐘聲：非諧和泛音疊加。
 * ---------------------------------------------------------------- */

class Soundscape {
  constructor() { this.on = false; this.ctx = null; this.next = 0; this.phase = null; }

  toggle() {
    this.on = !this.on;
    if (this.on && !this.ctx) this.build();
    if (this.ctx) {
      if (this.on) this.ctx.resume();
      this.master.gain.setTargetAtTime(this.on ? 0.55 : 0, this.ctx.currentTime, 0.15);
    }
    return this.on;
  }

  build() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const c = (this.ctx = new Ctx());
    this.master = c.createGain(); this.master.gain.value = 0; this.master.connect(c.destination);
    const len = c.sampleRate * 3, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const noise = (type, freq, q) => {
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
      s.connect(f).connect(g).connect(this.master); s.start();
      return { f, g };
    };
    this.wind = noise('bandpass', 380, 0.8);
    this.rain = noise('highpass', 4200, 0.4);
    this.river = noise('lowpass', 520, 0.3);
  }

  tone(freq, { at = 0, dur = 0.2, gain = 0.1, type = 'sine', to = null } = {}) {
    const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  bell(freq, at, gain = 0.16) {
    [[1, 1, 2.6], [2.0, 0.5, 1.8], [2.4, 0.35, 1.3], [3.0, 0.25, 0.9], [0.5, 0.45, 3.2]].forEach(([m, g, d]) => this.tone(freq * m, { at, dur: d, gain: gain * g }));
  }
  /** 西敏寺鐘聲第一樂句 */
  chime() { if (this.on && this.ctx) [415.3, 369.99, 329.63, 246.94].forEach((f, i) => this.bell(f, i * 0.42)); }

  play(name) {
    if (!this.on || !this.ctx) return;
    if (name === 'chime') this.chime();
    if (name === 'whoosh') this.tone(220, { dur: 0.9, gain: 0.08, type: 'triangle', to: 660 });
    if (name === 'horn') { this.tone(174, { dur: 0.8, gain: 0.12, type: 'sawtooth' }); this.tone(220, { dur: 0.8, gain: 0.08, type: 'sawtooth' }); }
  }

  update(env, dayNight, time) {
    if (!this.on || !this.ctx) return;
    const c = this.ctx, now = c.currentTime, day = dayNight.daylight;
    this.wind.g.gain.setTargetAtTime(0.05 + env.wind * 0.13 * (0.7 + 0.3 * Math.sin(time * 0.6)), now, 0.4);
    this.wind.f.frequency.setTargetAtTime(300 + env.flakes * 420 + Math.sin(time * 0.42) * 110, now, 0.5);
    this.rain.g.gain.setTargetAtTime(env.rain * 0.035, now, 0.5);
    this.river.g.gain.setTargetAtTime(0.09 * (1 - env.flakes * 0.7), now, 0.5);
    const phase = dayNight.phase.key;
    if (this.phase && phase !== this.phase && (phase === 'dusk' || phase === 'dawn')) this.chime(); // 敲鐘報時
    this.phase = phase;
    if (now > this.next) {
      const warm = 1 - env.flakes;
      if (day > 0.5 && Math.random() < warm) { // 鳥鳴
        const f = 2300 + Math.random() * 1500;
        for (let i = 0; i < 2 + Math.random() * 3; i++) this.tone(f, { at: i * 0.11, dur: 0.08, gain: 0.022, to: f * (1.15 + Math.random() * 0.3) });
      } else if (day < 0.3 && env.motes > 0.3) { // 夏夜蟲鳴
        for (let i = 0; i < 5; i++) this.tone(4300, { at: i * 0.055, dur: 0.035, gain: 0.014, type: 'triangle' });
      }
      this.next = now + 0.7 + Math.random() * 1.8;
    }
  }
}
