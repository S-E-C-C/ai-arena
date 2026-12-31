'use strict';
/* ==========================================================================
 * audio.js — 依日夜變化的程序化環境音（Web Audio API，無外部音檔）
 *   全天：風聲 + 箏音（都節音階隨機旋律）
 *   白天：鳥鳴        夜晚：鈴蟲        日夜交界：遠方梵鐘
 * 瀏覽器規定必須由使用者手勢啟動，因此預設靜音。
 * ======================================================================== */
class AmbientSound {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.nextNote = 0;
    this.nextBird = 0;
    this.nextCricket = 0;
    this.lastPhase = null;
  }

  toggle() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      this.ctx = new Ctx();
      this._build();
    }
    this.enabled = !this.enabled;
    const { ctx, master } = this;
    if (this.enabled) ctx.resume();
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(this.enabled ? 0.7 : 0, ctx.currentTime, 0.25);
    this.nextNote = this.nextBird = this.nextCricket = ctx.currentTime + 0.2;
    return this.enabled;
  }

  _build() {
    const { ctx } = this;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    this.master.connect(limiter).connect(ctx.destination);

    // 簡易空間感：帶回授的延遲
    this.space = ctx.createGain();
    this.space.gain.value = 0.35;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.31;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.38;
    this.space.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(this.master);

    // 風：循環雜訊 → 帶通
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.97 + (Math.random() * 2 - 1) * 0.03;
      d[i] = last * 6 * Math.min(1, i / 4000, (len - i) / 4000);
    }
    const wind = ctx.createBufferSource();
    wind.buffer = buf;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 420;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.16;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master);
    wind.start();

    // 箏音：Karplus–Strong 撥弦，預先算好各音高，播放時只需建立 BufferSource
    const scale = [293.66, 311.13, 392.0, 440.0, 466.16, 587.33, 622.25, 783.99];
    this.plucks = scale.map((f) => this._pluck(f));
    this.melody = 3;
  }

  _pluck(freq) {
    const { ctx } = this;
    const sr = ctx.sampleRate, len = Math.floor(sr * 2.2), period = Math.round(sr / freq);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < period; i++) d[i] = Math.random() * 2 - 1;
    for (let i = period; i < len; i++) {
      const prev = i - period > 0 ? d[i - period - 1] : 0;
      d[i] = 0.4985 * (d[i - period] + prev);
    }
    for (let i = 0; i < len; i++) d[i] *= Math.min(1, (len - i) / (sr * 0.4));
    return buf;
  }

  /** 播放一個帶包絡的正弦音；節點在 stop 後自動被回收 */
  _tone(f0, f1, start, dur, gain) {
    const { ctx } = this;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.setValueAtTime(f0, start);
    osc.frequency.exponentialRampToValueAtTime(f1, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + dur * 0.2);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g);
    g.connect(this.master);
    g.connect(this.space);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  update(day) {
    const phase = day.currentPhase.key;
    const changed = this.lastPhase !== null && phase !== this.lastPhase;
    this.lastPhase = phase;
    if (!this.enabled || this.ctx.state !== 'running') return;

    const { ctx } = this;
    const now = ctx.currentTime;
    const night = day.night;
    this.windFilter.frequency.setTargetAtTime(lerp(480, 280, night) + Math.sin(now * 0.4) * 90, now, 0.4);

    if (changed && (phase === 'dusk' || phase === 'dawn')) this._bell(now);

    if (now >= this.nextNote) {
      // 隨機漫步旋律：多半級進，夜晚更疏更輕
      this.melody = clamp(this.melody + Math.floor(Math.random() * 5) - 2, 0, this.plucks.length - 1);
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = this.plucks[this.melody];
      g.gain.value = lerp(0.2, 0.13, night) * (0.7 + Math.random() * 0.3);
      src.connect(g);
      g.connect(this.master);
      g.connect(this.space);
      src.start(now);
      const beat = lerp(0.42, 0.62, night);
      this.nextNote = now + beat * [1, 1, 2, 2, 3][Math.floor(Math.random() * 5)];
    }
    if (now >= this.nextBird) {
      if (night < 0.3) {
        const f = 2300 + Math.random() * 1500, n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this._tone(f, f * (1.15 + Math.random() * 0.3), now + i * 0.13, 0.09, 0.028);
      }
      this.nextBird = now + 0.8 + Math.random() * 2.4;
    }
    if (now >= this.nextCricket) {
      if (night > 0.35) {
        for (let i = 0; i < 7; i++) this._tone(4150, 4180, now + i * 0.055, 0.045, 0.016 * night);
      }
      this.nextCricket = now + 0.7 + Math.random() * 0.5;
    }
  }

  _bell(t) {
    [[110, 0.16, 3.2], [164, 0.07, 2.6], [277, 0.05, 1.8], [392, 0.025, 1.2]].forEach(([f, g, d]) => {
      const osc = this.ctx.createOscillator(), amp = this.ctx.createGain();
      osc.frequency.value = f;
      amp.gain.setValueAtTime(g, t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + d);
      osc.connect(amp);
      amp.connect(this.master);
      amp.connect(this.space);
      osc.start(t);
      osc.stop(t + d);
    });
  }
}
