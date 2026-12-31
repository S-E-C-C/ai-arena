/**
 * daynight.js — 日夜循環
 * ---------------------------------------------------------------------------
 * DayNightCycle 是整個場景的「時鐘」。它只有一個自由度 progress（0..1），其餘狀態
 * （天空 / 光線 / 霧 / 燈光 / 日月位置）全部是 progress 的純函數，因此可以任意快轉、
 * 暫停、跳轉，跑再久也不會累積誤差。
 *
 *   progress  0.00 ───── 0.35 ── 0.50 ───────── 0.85 ── 1.00
 *   階段         白天      黃昏        夜晚         黎明
 *   太陽       ────────────╮(0.435 落)      ╭(0.885 升)────
 *   月亮               ╭(0.435 升)──────────╯(0.885 落)
 *   燈光               ╭─ 0.35 起逐盞亮 ─────╮ 0.845 前全滅（黎明之前）
 */
(function (TI) {
  'use strict';

  const { clamp, lerp, smoothstep, wrap01 } = TI.math;

  /* ------------------------------------------------------------------ 色盤關鍵影格 */

  const COLOR_TRACKS = [
    'zenith', 'upper', 'horizon', 'abyss', // 天空由上到下
    'glow', // 日 / 月周圍的光暈
    'key', // 主光（日光或月光）
    'hemiSky', 'hemiGround', // 環境光（天 / 地）
    'cloudLit', 'cloudShade', 'mountain',
    'rim', 'ink', 'water',
  ];

  const SCALAR_TRACKS = [
    'keyPower', 'hemiPower', 'glowPower', 'stars',
    'fogNear', 'fogFar',
    'bloom', 'threshold', 'saturation',
  ];

  /**
   * 每個影格同時描述「顏色」與「強度」。相鄰影格在 OKLab 空間以 smoothstep 內插，
   * 影格兩端斜率為 0，所以跨越階段時不會有任何跳變。
   */
  const KEYFRAMES = [
    { // 早晨
      t: 0.0,
      zenith: '#4a9be8', upper: '#97d0f6', horizon: '#fdeed6', abyss: '#cfe6f6', glow: '#ffe2b0',
      key: '#ffe9c8', hemiSky: '#c3e2fb', hemiGround: '#d9b893', cloudLit: '#ffffff', cloudShade: '#b9d4ef',
      mountain: '#8fb3d9', rim: '#5a5348', ink: '#3a2b3f', water: '#4fc0d8',
      keyPower: 1.0, hemiPower: 0.56, glowPower: 0.4, stars: 0, fogNear: 34, fogFar: 170, bloom: 0.4, threshold: 1.15, saturation: 1.08,
    },
    { // 正午
      t: 0.16,
      zenith: '#2583e4', upper: '#6dbcf5', horizon: '#dcf4fc', abyss: '#bcdef6', glow: '#fff2cf',
      key: '#fff7e6', hemiSky: '#c9e8ff', hemiGround: '#cfb592', cloudLit: '#ffffff', cloudShade: '#b0d1f0',
      mountain: '#7bafdf', rim: '#5a5a55', ink: '#38293d', water: '#3fb8dc',
      keyPower: 1.06, hemiPower: 0.6, glowPower: 0.3, stars: 0, fogNear: 36, fogFar: 210, bloom: 0.35, threshold: 1.2, saturation: 1.1,
    },
    { // 午後
      t: 0.31,
      zenith: '#3a80d6', upper: '#a0c6ea', horizon: '#ffe6b8', abyss: '#d2dcec', glow: '#ffdf9e',
      key: '#ffdfa8', hemiSky: '#d0dcf4', hemiGround: '#dcae7f', cloudLit: '#fff6e2', cloudShade: '#c6c3de',
      mountain: '#8ea6d4', rim: '#6b5a44', ink: '#3b283a', water: '#55b4d0',
      keyPower: 1.12, hemiPower: 0.54, glowPower: 0.55, stars: 0, fogNear: 34, fogFar: 180, bloom: 0.45, threshold: 1.1, saturation: 1.1,
    },
    { // 金色時刻（黃昏開始，燈陸續亮起）
      t: 0.385,
      zenith: '#4560b8', upper: '#cf8fae', horizon: '#ffc069', abyss: '#d59db2', glow: '#ffb15c',
      key: '#ff9c4f', hemiSky: '#c79fce', hemiGround: '#e08b5c', cloudLit: '#ffd29a', cloudShade: '#bd7da6',
      mountain: '#94689f', rim: '#a5683c', ink: '#3a2038', water: '#c08fb0',
      keyPower: 1.22, hemiPower: 0.46, glowPower: 0.85, stars: 0.02, fogNear: 32, fogFar: 150, bloom: 0.6, threshold: 0.98, saturation: 1.12,
    },
    { // 日落
      t: 0.43,
      zenith: '#31358c', upper: '#ab549c', horizon: '#ff8f5a', abyss: '#8a5896', glow: '#ff7a4a',
      key: '#ff7346', hemiSky: '#9a74c2', hemiGround: '#b5605e', cloudLit: '#ff9f80', cloudShade: '#80488c',
      mountain: '#5b3e80', rim: '#9a4f4a', ink: '#2c1a38', water: '#9a62a4',
      keyPower: 0.95, hemiPower: 0.43, glowPower: 0.95, stars: 0.12, fogNear: 32, fogFar: 150, bloom: 0.72, threshold: 0.9, saturation: 1.12,
    },
    { // 餘暉（藍調時刻）
      t: 0.48,
      zenith: '#141b56', upper: '#4b398c', horizon: '#d76a92', abyss: '#40357a', glow: '#e0628a',
      key: '#b98ad0', hemiSky: '#6a64bc', hemiGround: '#6a4a7c', cloudLit: '#a26fb2', cloudShade: '#45397c',
      mountain: '#352f6c', rim: '#55407c', ink: '#1a1436', water: '#4f4c96',
      keyPower: 0.26, hemiPower: 0.4, glowPower: 0.6, stars: 0.5, fogNear: 33, fogFar: 160, bloom: 0.85, threshold: 0.85, saturation: 1.1,
    },
    { // 入夜
      t: 0.55,
      zenith: '#070d34', upper: '#16245f', horizon: '#4a5ca2', abyss: '#1c2862', glow: '#7f97f0',
      key: '#a9c2ff', hemiSky: '#4c66bc', hemiGround: '#2e3066', cloudLit: '#6a80c8', cloudShade: '#283472',
      mountain: '#222d69', rim: '#3a4c8c', ink: '#0c1030', water: '#2b4a92',
      keyPower: 0.42, hemiPower: 0.37, glowPower: 0.32, stars: 0.95, fogNear: 34, fogFar: 180, bloom: 0.95, threshold: 0.82, saturation: 1.08,
    },
    { // 午夜
      t: 0.68,
      zenith: '#050926', upper: '#111c52', horizon: '#3a4e96', abyss: '#151f53', glow: '#8ea4f6',
      key: '#b4caff', hemiSky: '#445eb8', hemiGround: '#272a5e', cloudLit: '#5e76c6', cloudShade: '#212c66',
      mountain: '#1b265b', rim: '#40549a', ink: '#090d28', water: '#24428a',
      keyPower: 0.5, hemiPower: 0.35, glowPower: 0.36, stars: 1, fogNear: 34, fogFar: 180, bloom: 1.0, threshold: 0.82, saturation: 1.08,
    },
    { // 深夜
      t: 0.8,
      zenith: '#080f3c', upper: '#1b2b6d', horizon: '#5868ae', abyss: '#212e6c', glow: '#8c9cf0',
      key: '#a9bcf8', hemiSky: '#4f66bc', hemiGround: '#30326a', cloudLit: '#7486cc', cloudShade: '#2e3a78',
      mountain: '#27326f', rim: '#3f508f', ink: '#0d1133', water: '#2f4d94',
      keyPower: 0.42, hemiPower: 0.38, glowPower: 0.32, stars: 0.9, fogNear: 32, fogFar: 160, bloom: 0.92, threshold: 0.84, saturation: 1.08,
    },
    { // 破曉前（此刻燈已全滅）
      t: 0.86,
      zenith: '#1b2a72', upper: '#5a5caa', horizon: '#d98fa8', abyss: '#5a5a9c', glow: '#ffb0a8',
      key: '#c9b0e0', hemiSky: '#7f86cc', hemiGround: '#6f5a84', cloudLit: '#c59cc4', cloudShade: '#5a589a',
      mountain: '#474d92', rim: '#6a5a88', ink: '#1d1a40', water: '#6a78b4',
      keyPower: 0.26, hemiPower: 0.42, glowPower: 0.6, stars: 0.45, fogNear: 30, fogFar: 125, bloom: 0.7, threshold: 0.9, saturation: 1.08,
    },
    { // 日出
      t: 0.92,
      zenith: '#3a65bc', upper: '#d59ac2', horizon: '#ffb98c', abyss: '#b2a0ca', glow: '#ffb27e',
      key: '#ffab84', hemiSky: '#bfa8dc', hemiGround: '#c88f86', cloudLit: '#ffcdb4', cloudShade: '#a688ba',
      mountain: '#7e79b4', rim: '#94685c', ink: '#30203c', water: '#a59ccb',
      keyPower: 0.85, hemiPower: 0.48, glowPower: 0.85, stars: 0.08, fogNear: 29, fogFar: 115, bloom: 0.6, threshold: 1.0, saturation: 1.1,
    },
    { // 晨光
      t: 0.965,
      zenith: '#4789da', upper: '#bcc8ea', horizon: '#ffdcae', abyss: '#cdd4ec', glow: '#ffd09a',
      key: '#ffd0a0', hemiSky: '#c6cff0', hemiGround: '#d8a98a', cloudLit: '#fff0e0', cloudShade: '#bab9da',
      mountain: '#8da0d1', rim: '#7a6350', ink: '#38263c', water: '#74b4d2',
      keyPower: 1.0, hemiPower: 0.52, glowPower: 0.6, stars: 0, fogNear: 31, fogFar: 140, bloom: 0.48, threshold: 1.1, saturation: 1.1,
    },
  ];

  /**
   * 把關鍵影格展開成扁平的 Float32Array（顏色已轉 OKLab），取樣時零配置。
   */
  class PaletteTrack {
    constructor(frames) {
      this.times = frames.map((f) => f.t).concat(1 + frames[0].t);
      this.stride = COLOR_TRACKS.length * 3 + SCALAR_TRACKS.length;
      this.data = new Float32Array((frames.length + 1) * this.stride);
      const tmp = new THREE.Color();
      for (let i = 0; i <= frames.length; i++) {
        const frame = frames[i % frames.length]; // 最後補上第 0 格，頭尾相接
        let o = i * this.stride;
        for (const name of COLOR_TRACKS) {
          tmp.set(frame[name]);
          TI.oklab.fromLinear(tmp.r, tmp.g, tmp.b, this.data, o);
          o += 3;
        }
        for (const name of SCALAR_TRACKS) this.data[o++] = frame[name];
      }
      this._a = 0;
      this._b = 0;
      this._u = 0;
    }

    _seek(t) {
      const { times, stride } = this;
      let i = 0;
      while (i < times.length - 2 && t >= times[i + 1]) i++;
      this._a = i * stride;
      this._b = this._a + stride;
      this._u = smoothstep(times[i], times[i + 1], t);
    }

    _mix(offset) {
      return lerp(this.data[this._a + offset], this.data[this._b + offset], this._u);
    }

    /** 取樣整組色盤寫入 out（out 內的 THREE.Color 會被就地更新） */
    sample(t, out) {
      this._seek(t);
      let o = 0;
      for (const name of COLOR_TRACKS) {
        TI.oklab.toColor(this._mix(o), this._mix(o + 1), this._mix(o + 2), out[name]);
        o += 3;
      }
      for (const name of SCALAR_TRACKS) out[name] = this._mix(o++);
      return out;
    }
  }

  /* ------------------------------------------------------------------ 循環本體 */

  /**
   * 日 / 月越過天空的時段與仰角（弧度）。鏡頭略帶俯視，所以「地平線」落在負角度；
   * 太陽刻意在黃昏中段才碰到山稜，讓最戲劇性的光線與夕陽同時出現。
   */
  const SUN = { rise: 0.885, set: 0.435, low: -0.06, high: 0.078 };
  const MOON = { rise: 0.435, set: 0.885, low: -0.08, high: 0.05 };
  const HANDOVER = 0.028; // 主光換手前後的淡出 / 淡入時間（週期比例）
  const LAMP_ON = [0.35, 0.435]; // 黃昏一開始就點燈
  const LAMP_OFF = [0.785, 0.845]; // 0.85 黎明開始之前全部熄滅
  const SKY_DISTANCE = 330;

  class DayNightCycle {
    constructor() {
      this.progress = TI.CONFIG.START_PROGRESS;
      this.speed = 1;
      this.paused = false;
      /** 使用者正抓著時間軸拖曳時為 true，暫時停止自動推進 */
      this.held = false;
      this.phase = null;
      /** 階段切換時呼叫 (phase, previous)；HUD 與音效掛在這裡 */
      this.onPhaseChange = [];

      this._track = new PaletteTrack(KEYFRAMES);
      this.palette = {};
      for (const name of COLOR_TRACKS) this.palette[name] = new THREE.Color();

      this.lamp = 0;
      this.sunPosition = new THREE.Vector3();
      this.moonPosition = new THREE.Vector3();
      this.sunVisibility = 0;
      this.moonVisibility = 0;
      /** 離地平線的高度 0..1，天空用它放大貼近地平線的日月（月亮錯覺） */
      this.sunAltitude = 0;
      this.moonAltitude = 0;
      /** 燈具亮度倍率：黃昏天還亮時收斂，入夜後全開，避免亮部過曝 */
      this.lampGain = 1;
      this.keyDirection = new THREE.Vector3(0, 1, 0);

      // 以預設鏡頭為基準的座標軸：太陽由畫面左側升起、從鐵塔後方越過、在右側落下
      const a = TI.CONFIG.CAMERA_AZIMUTH;
      this._forward = new THREE.Vector3(-Math.sin(a), 0, -Math.cos(a));
      this._right = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));

      this.group = new THREE.Group();
      this.group.name = 'DayNightLights';
      this.keyLight = this._createKeyLight();
      this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
      this.group.add(this.keyLight, this.hemiLight);
      this.fog = new THREE.Fog(0xffffff, 30, 180);
      /** 鏡頭比預設距離遠多少（直式螢幕需要退得很後面）；霧從島的後方起算，主體才不會被霧吃掉 */
      this.fogShift = 0;
      /** 日月軌跡的左右幅度（弧度）；依畫面水平視角調整，窄螢幕也看得到日出日落 */
      this.skySpread = 0.36;

      this._evaluate();
    }

    _createKeyLight() {
      const light = new THREE.DirectionalLight(0xffffff, 1);
      light.castShadow = true;
      light.shadow.mapSize.set(2048, 2048);
      const c = light.shadow.camera;
      c.left = c.bottom = -15;
      c.right = c.top = 15;
      c.near = 8;
      c.far = 72;
      light.shadow.bias = -0.0008;
      light.shadow.normalBias = 0.035;
      return light;
    }

    /** @param {number} delta 真實經過秒數 */
    update(delta) {
      if (!this.paused && !this.held) {
        this.progress = wrap01(this.progress + (delta * this.speed) / TI.CONFIG.CYCLE_SECONDS);
      }
      this._evaluate();
    }

    seek(progress) {
      this.progress = wrap01(progress);
      this._evaluate();
    }

    /** 供 HUD 時間軸繪製漸層：回傳某時刻的天空代表色 '#rrggbb' */
    sampleSkyHex(t) {
      if (!this._scratch) {
        this._scratch = {};
        for (const name of COLOR_TRACKS) this._scratch[name] = new THREE.Color();
      }
      this._track.sample(wrap01(t), this._scratch);
      return '#' + this._scratch.upper.getHexString();
    }

    _evaluate() {
      const t = this.progress;
      const p = this._track.sample(t, this.palette);

      /* --- 燈光控制 ---------------------------------------------------------
       * lamp 是全島燈光的總開關（0..1），由兩段 smoothstep 相乘：
       *   黃昏起點 0.35 開始上升 → 0.435 全亮；0.785 開始下降 → 0.845 全滅。
       * 個別燈具再用自己的 seed 對 lamp 取門檻（見 toon.js 的 aGlow.a），
       * 因此會「逐盞」亮起與熄滅。                                              */
      this.lamp = smoothstep(LAMP_ON[0], LAMP_ON[1], t) * (1 - smoothstep(LAMP_OFF[0], LAMP_OFF[1], t));
      this.lampGain = lerp(0.5, 1, smoothstep(0.05, 0.6, p.stars));

      /* --- 日月軌道 ---------------------------------------------------------
       * arc 為「越過天空的進度」：0 = 升起、1 = 落下，超過 1 代表在地平線下。      */
      const sunArc = this._arc(SUN, t);
      const moonArc = this._arc(MOON, t);
      this.sunAltitude = this._placeBody(SUN, sunArc, this.sunPosition);
      this.moonAltitude = this._placeBody(MOON, moonArc, this.moonPosition);
      this.sunVisibility = smoothstep(-0.55, -0.12, this.sunAltitude);
      this.moonVisibility = smoothstep(-0.55, -0.12, this.moonAltitude);

      /* --- 主光 -------------------------------------------------------------
       * 只用一盞平行光同時扮演日光與月光：交接時（0.435 / 0.885）強度會先降到 0，
       * 在看不見的瞬間換方向，畫面不會跳動，也省下第二張陰影貼圖。               */
      const sunUp = sunArc >= 0 && sunArc <= 1;
      const arc = clamp(sunUp ? sunArc : moonArc);
      const span = wrap01(sunUp ? SUN.set - SUN.rise : MOON.set - MOON.rise);
      const fade = smoothstep(0, HANDOVER, arc * span) * smoothstep(0, HANDOVER, (1 - arc) * span);
      const angle = Math.PI * arc;
      this.keyDirection
        .set(0, Math.sin(angle) * 1.05 + 0.26, 0)
        .addScaledVector(this._right, -Math.cos(angle))
        .addScaledVector(this._forward, -0.58) // 稍微偏向鏡頭側，主要立面才吃得到光
        .normalize();
      this.keyLight.position.copy(this.keyDirection).multiplyScalar(40);
      this.keyLight.color.copy(p.key);
      // r155 之後採物理單位：Lambert BRDF 會除以 π，這裡乘回來讓 power 維持直覺尺度
      this.keyLight.intensity = p.keyPower * fade * Math.PI;

      this.hemiLight.color.copy(p.hemiSky);
      this.hemiLight.groundColor.copy(p.hemiGround);
      this.hemiLight.intensity = p.hemiPower * Math.PI;

      this.fog.color.copy(p.horizon);
      this.fog.near = p.fogNear + this.fogShift;
      this.fog.far = p.fogFar + this.fogShift * 1.6;

      this._updatePhase(t);
    }

    /** 升起後經過的比例。落下後繼續遞增，到最低點（完全不可見）才換到另一側，從負值趨近 0 */
    _arc({ rise, set }, t) {
      const span = wrap01(set - rise);
      const x = wrap01(t - rise) / span;
      return x > (1 + 1 / span) / 2 ? x - 1 / span : x;
    }

    /** 沿著遠景天空的弧線擺放日 / 月，回傳高度（1 = 中天、0 = 升落點、< 0 = 地平線下） */
    _placeBody({ low, high }, arc, out) {
      const azimuth = lerp(-this.skySpread, this.skySpread, arc);
      const s = Math.sin(Math.PI * arc);
      // 白天高掛得久、接近地平線才加速下沉；在 s = 0 處斜率連續，不會有折點
      const altitude = s > 0 ? 1 - Math.pow(1 - s, 1.7) : 1.7 * s;
      const elevation = low + (high - low) * altitude;
      const c = Math.cos(elevation) * SKY_DISTANCE;
      out.set(0, Math.sin(elevation) * SKY_DISTANCE, 0)
        .addScaledVector(this._forward, Math.cos(azimuth) * c)
        .addScaledVector(this._right, Math.sin(azimuth) * c);
      return altitude;
    }

    _updatePhase(t) {
      let next = TI.PHASES[TI.PHASES.length - 1];
      for (const phase of TI.PHASES) {
        if (t >= phase.start && t < phase.end) {
          next = phase;
          break;
        }
      }
      if (next !== this.phase) {
        const previous = this.phase;
        this.phase = next;
        for (const listener of this.onPhaseChange) listener(next, previous);
      }
    }
  }

  TI.DayNightCycle = DayNightCycle;
})(window.TI);
