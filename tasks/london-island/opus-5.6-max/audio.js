/**
 * audio.js — 背景音效（Web Audio API，全部即時合成，沒有任何音檔）
 * ------------------------------------------------------------------
 *   持續音床：風聲、河水與瀑布、雨聲、落葉沙沙聲（同一段白噪音 → 不同濾波器 → 各自的音量）
 *   點綴音色：春夏白天的鳥鳴、夏夜蟲鳴、冬日鈴聲、黃昏點燈時的西敏寺鐘聲
 *
 * 瀏覽器規定要有使用者手勢才能發聲，因此預設靜音，第一次開啟時才建立 AudioContext。
 */
(function (LI) {
  'use strict';
  const { clamp01, lerp } = LI.math;

  class Soundscape {
    constructor() {
      this.enabled = false;
      this.context = null;
      this.timers = { bird: 1, cricket: 0.5, bell: 2 };
      this.lastPhase = -1;
    }

    static get supported() { return !!(window.AudioContext || window.webkitAudioContext); }

    build() {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const c = (this.context = new Ctx());
      this.master = c.createGain();
      this.master.gain.value = 0;
      const limiter = c.createDynamicsCompressor();
      this.master.connect(limiter);
      limiter.connect(c.destination);

      // 4 秒白噪音循環，所有音床共用
      const noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate), data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const bed = (type, frequency, q, rate) => {
        const src = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
        src.buffer = noise; src.loop = true; src.playbackRate.value = rate;
        filter.type = type; filter.frequency.value = frequency; filter.Q.value = q;
        gain.gain.value = 0;
        src.connect(filter); filter.connect(gain); gain.connect(this.master);
        src.start(0, Math.random() * 3);
        return { filter, gain };
      };
      this.beds = {
        wind: bed('bandpass', 320, 0.7, 0.6),
        river: bed('bandpass', 900, 0.5, 1),
        rain: bed('highpass', 2600, 0.3, 1.1),
        leaves: bed('bandpass', 4200, 0.9, 0.9),
      };
    }

    /** @returns {boolean} 切換後是否開啟 */
    toggle() {
      if (!Soundscape.supported) return false;
      this.enabled = !this.enabled;
      if (this.enabled && !this.context) this.build();
      if (this.enabled) this.context.resume();
      const now = this.context.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.enabled ? 0.55 : 0, now, 0.25);
      return this.enabled;
    }

    /** 單一振盪器音符；播放結束後節點會自動釋放 */
    tone(frequency, { at = 0, length = 0.3, volume = 0.1, type = 'sine', slide = 0, attack = 0.008 } = {}) {
      const c = this.context, t = c.currentTime + at;
      const osc = c.createOscillator(), gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, t);
      if (slide) osc.frequency.exponentialRampToValueAtTime(frequency * slide, t + length);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
      osc.connect(gain); gain.connect(this.master);
      osc.start(t);
      osc.stop(t + length + 0.05);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    }

    /** 鐘聲：非整數倍泛音疊加，低音衰減慢、高音衰減快 */
    bell(frequency, at, volume = 0.16, length = 3.2) {
      for (const [ratio, level, decay] of [[0.5, 0.5, 1.25], [1, 1, 1], [1.19, 0.55, 0.8], [1.5, 0.3, 0.7], [2, 0.6, 0.55], [2.74, 0.25, 0.4], [4.1, 0.12, 0.25]]) {
        this.tone(frequency * ratio, { at, length: length * decay, volume: volume * level, attack: 0.004 });
      }
    }

    /** 西敏寺鐘聲第一句 */
    chime() {
      if (!this.enabled) return;
      [415.3, 370, 329.6, 246.9].forEach((f, i) => this.bell(f, i * 0.62, 0.1));
    }
    /** 大笨鐘報時低音 */
    strike() { if (this.enabled) this.bell(164.8, 0, 0.2, 5); }

    chirp() {
      const base = lerp(2300, 3900, Math.random()), n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) this.tone(base * lerp(0.92, 1.1, Math.random()), { at: i * lerp(0.09, 0.15, Math.random()), length: 0.09, volume: 0.035, slide: Math.random() < 0.5 ? 1.35 : 0.74 });
    }

    /**
     * @param {object} s { weights, daylight, nightness, phase, wind, rain }
     */
    update(dt, s) {
      if (!this.enabled || !this.context || this.context.state !== 'running') return;
      const now = this.context.currentTime, w = s.weights;
      const set = (bed, volume, frequency) => {
        bed.gain.gain.setTargetAtTime(volume, now, 0.5);
        if (frequency) bed.filter.frequency.setTargetAtTime(frequency, now, 0.6);
      };
      const gust = clamp01(s.wind / 2.2);
      set(this.beds.wind, 0.1 + gust * 0.5, 240 + gust * 420 + w[3] * 260);
      set(this.beds.river, 0.085 * (1 - 0.6 * w[3]));
      set(this.beds.rain, s.rain * 0.12);
      set(this.beds.leaves, w[2] * gust * 0.12);

      const t = this.timers;
      t.bird -= dt * (w[0] + w[1] * 0.8 + w[2] * 0.25) * clamp01(s.daylight * 1.2);
      if (t.bird <= 0) { t.bird = lerp(0.7, 2.2, Math.random()); this.chirp(); }
      t.cricket -= dt * w[1] * s.nightness;
      if (t.cricket <= 0) {
        t.cricket = lerp(0.35, 0.7, Math.random());
        for (let i = 0; i < 4; i++) this.tone(4350 + Math.random() * 120, { at: i * 0.055, length: 0.04, volume: 0.014, type: 'triangle' });
      }
      t.bell -= dt * w[3];
      if (t.bell <= 0) {
        t.bell = lerp(1.4, 3, Math.random());
        const scale = [1318.5, 1568, 1760, 2093, 2637];
        this.tone(scale[Math.floor(Math.random() * 5)], { length: 1.4, volume: 0.028 });
      }

      // 黃昏點燈時敲鐘、破曉時報時
      if (s.phase !== this.lastPhase) {
        if (this.lastPhase >= 0 && s.phase === 2) this.chime();
        if (this.lastPhase >= 0 && s.phase === 0) this.strike();
        this.lastPhase = s.phase;
      }
    }

    /** 分頁隱藏時暫停音訊執行緒 */
    suspend(hidden) {
      if (!this.context || !this.enabled) return;
      if (hidden) this.context.suspend(); else this.context.resume();
    }
  }

  LI.Soundscape = Soundscape;
})(window.LondonIsland);
