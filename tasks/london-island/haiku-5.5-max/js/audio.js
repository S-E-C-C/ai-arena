/* =============================================================================
 * audio.js — AmbientAudio：以 Web Audio API 合成的環境音（沒有任何音檔）
 *   - 風聲：白噪音 → 低通濾波器，音量與音色隨季節變化（冬天最強），並有陣風起伏
 *   - 蟲鳴：夏季的夜晚出現，以短促的高頻脈衝合成
 *   - 鐘聲：黃昏開燈、黎明關燈時，播放類似西敏寺鐘的四音旋律（正弦波 + 泛音）
 * 瀏覽器規範要求 AudioContext 必須由使用者手勢啟動，因此只在按下🔈按鈕後才建立。
 * 音量的每一次改變都用 setTargetAtTime，避免爆音。
 * ========================================================================== */
'use strict';

class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = false;
    this._windGain = null;
    this._windFilter = null;
    this._nextChirp = 0;
  }

  /** 第一次啟用時建立音訊圖（節點）；之後只是淡入 / 淡出主音量 */
  async enable() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0;
        this.master.connect(this.ctx.destination);
        this._buildWind();
      } catch (err) {
        this.ctx = null;       // 無法建立音訊環境（例如瀏覽器限制）：靜默停用，不影響畫面
        return false;
      }
    }
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch (err) { return false; }
    }
    this.enabled = true;
    this.master.gain.setTargetAtTime(0.55, this.ctx.currentTime, 0.25);
    return true;
  }

  disable() {
    this.enabled = false;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
  }

  async toggle() {
    if (this.enabled) { this.disable(); return false; }
    return this.enable();
  }

  /** 循環播放的白噪音，經過低通濾波 → 風聲 */
  _buildWind() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0.08;
    // 陣風：一個 0.13 Hz 的低頻振盪器調變濾波器頻率
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
    lfo.start();
    this._windFilter = filter;
    this._windGain = gain;
  }

  /** 每幀呼叫：依季節（風力）與日夜（蟲鳴）調整聲音；dt 為真實時間 */
  update(env, nightFactor) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    this._windGain.gain.setTargetAtTime(0.05 + env.wind * 0.1, now, 0.8);
    this._windFilter.frequency.setTargetAtTime(320 + env.wind * 700, now, 1.0);
    // 蟲鳴：夏季（螢火蟲係數高）且夜晚才會出現
    const crickets = Math.max(0, env.firefly - 0.2) * nightFactor;
    if (crickets > 0.05 && now > this._nextChirp) {
      this._chirp(now, crickets);
      this._nextChirp = now + 0.7 + Math.random() * 1.3;
    }
  }

  /** 蟲鳴：三段短促的高頻脈衝 */
  _chirp(t, level) {
    const ctx = this.ctx;
    const freq = 4000 + Math.random() * 600;
    for (let k = 0; k < 3; k++) {
      const start = t + k * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.02 * level, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.05);
      osc.connect(g);
      g.connect(this.master);
      osc.start(start);
      osc.stop(start + 0.06);
    }
  }

  /** 一個鐘音：基音 + 2.76 倍泛音（鐘的非諧和感），指數衰減 */
  _bell(freq, when, vol) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(vol, when + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 2.6);
    g.connect(this.master);
    const partials = [[1, 1.0], [2.76, 0.35], [5.4, 0.12]];
    for (const [ratio, amp] of partials) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * ratio;
      const pg = ctx.createGain();
      pg.gain.value = amp;
      o.connect(pg);
      pg.connect(g);
      o.start(when);
      o.stop(when + 2.7);
    }
  }

  /** 西敏寺鐘的四音旋律（G#、F#、E、B）。黃昏開燈或黎明關燈時播放。 */
  playChime() {
    if (!this.enabled || !this.ctx) return;
    const t0 = this.ctx.currentTime + 0.05;
    const notes = [415.3, 370.0, 329.6, 246.9];
    notes.forEach((f, i) => this._bell(f, t0 + i * 0.95, 0.22));
  }

  /** 依事件觸發（由 main.js 從 DayNightCycle.takeEvent() 取得） */
  onEvent(name) {
    if (name === 'dusk' || name === 'dawn') this.playChime();
  }
}
