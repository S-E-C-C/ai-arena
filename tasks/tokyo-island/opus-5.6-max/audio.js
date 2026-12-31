/**
 * audio.js — 隨日夜變化的環境音（Web Audio API，全部即時合成，沒有音檔）
 * ---------------------------------------------------------------------------
 *   常駐層：風聲（跟著 Wind 的強度起伏）、瀑布水聲、夜間蟲鳴、和聲鋪底
 *   事件層：箏的撥弦（依階段換音階）、晨間鳥鳴、入夜與破曉的寺院鐘聲
 *
 * AudioContext 只在使用者按下按鈕時才建立，符合瀏覽器的自動播放政策。
 * 所有一次性節點在 onended 時 disconnect，長時間播放不會累積。
 */
(function (TI) {
  'use strict';

  const { clamp, lerp, damp, createRandom } = TI.math;

  /** 以 MIDI 音高表示的音階：白天用明朗的「陽音階」，黃昏與夜晚用憂鬱的「都節音階」 */
  const SCALES = {
    day: { notes: [62, 64, 67, 69, 71, 74, 76, 79], gap: [0.35, 0.95], level: 0.13 },
    dusk: { notes: [57, 62, 63, 67, 69, 70, 74, 75], gap: [0.4, 1.1], level: 0.14 },
    night: { notes: [50, 55, 57, 58, 62, 63, 67, 69], gap: [0.7, 1.8], level: 0.12 },
    dawn: { notes: [62, 67, 69, 71, 74, 79, 81, 83], gap: [0.45, 1.2], level: 0.12 },
  };
  const DRONE = { day: [38, 45], dusk: [38, 46], night: [34, 41], dawn: [36, 43] };
  const freq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

  class Soundscape {
    constructor() {
      this.enabled = false;
      this.ctx = null;
      this.phase = 'day';
      this._rnd = createRandom(8);
      this._nextNote = 0;
      this._nextBird = 0;
      this._insects = 0;
    }

    static get supported() {
      return !!(window.AudioContext || window.webkitAudioContext);
    }

    async toggle() {
      if (!Soundscape.supported) return false;
      if (!this.ctx) this._build();
      this.enabled = !this.enabled;
      const now = this.ctx.currentTime;
      if (this.enabled) {
        await this.ctx.resume();
        this._tuneDrones(); // 關閉期間可能已經換過階段
      }
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.enabled ? 0.85 : 0, now, 0.25);
      if (!this.enabled) {
        // 淡出後再暫停，省下背景運算
        clearTimeout(this._suspendTimer);
        this._suspendTimer = setTimeout(() => !this.enabled && this.ctx.suspend(), 1200);
      }
      return this.enabled;
    }

    /** 分頁隱藏時暫停，回來時恢復 */
    setPageVisible(visible) {
      if (!this.ctx || !this.enabled) return;
      if (visible) this.ctx.resume();
      else this.ctx.suspend();
    }

    _build() {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = (this.ctx = new Ctx());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      const limiter = ctx.createDynamicsCompressor();
      this.master.connect(limiter).connect(ctx.destination);

      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this._impulse(2.6, 2.4);
      const wet = ctx.createGain();
      wet.gain.value = 0.55;
      this.reverb.connect(wet).connect(this.master);

      const noise = this._noiseBuffer(4);
      this.wind = this._noiseLayer(noise, 'bandpass', 420, 0.7);
      this.water = this._noiseLayer(noise, 'bandpass', 1500, 0.5);
      this.water.gain.gain.value = 0.012;

      // 蟲鳴：高頻正弦 × 快速顫動 × 慢速開合
      this.insectGain = ctx.createGain();
      this.insectGain.gain.value = 0;
      this.insectGain.connect(this.master);
      for (const [f, trill, breathe] of [[4350, 17, 0.9], [5120, 23, 0.62]]) {
        const osc = ctx.createOscillator();
        osc.frequency.value = f;
        const am = ctx.createGain();
        am.gain.value = 0.5;
        const gate = ctx.createGain();
        gate.gain.value = 0.5;
        this._lfo(trill, 0.5, am.gain);
        this._lfo(breathe, 0.5, gate.gain);
        osc.connect(am).connect(gate).connect(this.insectGain);
        osc.start();
      }

      // 和聲鋪底
      this.droneGain = ctx.createGain();
      this.droneGain.gain.value = 0.05;
      const soft = ctx.createBiquadFilter();
      soft.type = 'lowpass';
      soft.frequency.value = 520;
      this.droneGain.connect(soft).connect(this.reverb);
      soft.connect(this.master);
      this.drones = DRONE.day.map((m, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq(m + 12);
        osc.detune.value = i ? 5 : -4;
        osc.connect(this.droneGain);
        osc.start();
        return osc;
      });
    }

    _lfo(rate, depth, param) {
      const osc = this.ctx.createOscillator();
      osc.frequency.value = rate;
      const g = this.ctx.createGain();
      g.gain.value = depth;
      osc.connect(g).connect(param);
      osc.start();
    }

    _noiseBuffer(seconds) {
      const { ctx } = this;
      const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < data.length; i++) {
        brown = (brown + 0.04 * (Math.random() * 2 - 1)) / 1.02;
        data[i] = brown * 2.2 + (Math.random() * 2 - 1) * 0.18;
      }
      // 頭尾交叉淡化，循環時沒有爆音
      const n = Math.floor(ctx.sampleRate * 0.2);
      for (let i = 0; i < n; i++) data[i] = lerp(data[data.length - n + i], data[i], i / n);
      return buffer;
    }

    _noiseLayer(buffer, type, frequency, q) {
      const { ctx } = this;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(this.master);
      source.start();
      return { filter, gain };
    }

    _impulse(seconds, decay) {
      const { ctx } = this;
      const length = Math.floor(ctx.sampleRate * seconds);
      const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
      return buffer;
    }

    /** 一次性聲音：播完自動拆線 */
    _voice({ type = 'sine', from, to = from, glide = 0.1, attack = 0.005, decay = 1, level = 0.1, delay = 0, wet = true }) {
      const { ctx } = this;
      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, t);
      if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, t + glide);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(level, t + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
      osc.connect(gain);
      gain.connect(this.master);
      if (wet) gain.connect(this.reverb);
      osc.start(t);
      osc.stop(t + attack + decay + 0.05);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    }

    _pluck(midi, level) {
      const f = freq(midi);
      this._voice({ type: 'triangle', from: f * 1.012, to: f, glide: 0.05, decay: 1.5, level });
      this._voice({ type: 'sine', from: f * 2, decay: 0.5, level: level * 0.35 });
      this._voice({ type: 'square', from: f * 3.01, decay: 0.06, level: level * 0.08, wet: false });
    }

    _bird() {
      const r = this._rnd;
      const base = r.range(2300, 3600);
      const n = 2 + Math.floor(r() * 4);
      for (let i = 0; i < n; i++) {
        const f = base * r.range(0.92, 1.15);
        this._voice({ from: f, to: f * r.range(0.75, 1.35), glide: 0.09, attack: 0.012, decay: 0.1, level: 0.028, delay: i * r.range(0.09, 0.15) });
      }
    }

    /** 梵鐘：非整數倍泛音 + 長尾音 */
    _bell(root, level) {
      [[1, 1, 6], [2.02, 0.55, 4.5], [2.74, 0.4, 3.2], [3.76, 0.22, 2.2], [5.4, 0.12, 1.2]].forEach(([ratio, amp, decay]) => {
        this._voice({ from: root * ratio, attack: 0.01, decay, level: level * amp });
      });
    }

    setPhase(phase) {
      this.phase = phase.id;
      if (!this.ctx || !this.enabled) return;
      if (phase.id === 'dusk') this._bell(98, 0.24);
      if (phase.id === 'dawn') this._bell(147, 0.14);
      this._tuneDrones();
    }

    /** 讓和聲鋪底滑向目前階段的和弦 */
    _tuneDrones() {
      const now = this.ctx.currentTime;
      DRONE[this.phase].forEach((m, i) => this.drones[i].frequency.setTargetAtTime(freq(m + 12), now, 0.6));
    }

    update({ dt, cycle, wind }) {
      if (!this.ctx || !this.enabled || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const gust = clamp(wind.strength / 2.4);
      this.wind.gain.gain.setTargetAtTime(0.05 + gust * 0.32, now, 0.2);
      this.wind.filter.frequency.setTargetAtTime(280 + gust * 900, now, 0.3);
      this._insects = damp(this._insects, cycle.palette.stars, 2, dt);
      this.insectGain.gain.setTargetAtTime(this._insects * 0.016, now, 0.2);

      const scale = SCALES[this.phase];
      if (now >= this._nextNote) {
        const r = this._rnd;
        this._pluck(r.pick(scale.notes), scale.level * r.range(0.6, 1));
        this._nextNote = now + r.range(scale.gap[0], scale.gap[1]);
      }
      if ((this.phase === 'day' || this.phase === 'dawn') && now >= this._nextBird) {
        this._bird();
        this._nextBird = now + this._rnd.range(0.8, 2.6);
      }
    }
  }

  TI.Soundscape = Soundscape;
})(window.TI);
