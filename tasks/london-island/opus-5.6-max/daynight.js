/**
 * daynight.js — 日夜循環
 * ------------------------------------------------------------------
 * 時間 time ∈ [0, 1)，15 秒走完一圈：
 *
 *   0.00 日出 ── 0.07 ──── 白天 ──── 0.42 ── 0.50 日落 ── 0.57 ──── 夜晚 ──── 0.93 ── 1.00
 *        黎明                              黃昏                                  黎明
 *
 * 顏色採「季節 × 時段」4×4 調色盤：
 *   最終色 = Σ 季節權重[s] × Σ 時段權重[p] × 調色盤[s][p]
 * 兩組權重各自平滑變化且總和恆為 1，因此日夜與季節可以同時漸變而不會跳色。
 */
(function (LI) {
  'use strict';
  const { clamp01, lerp, smoothstep, mod, hexToRgb } = LI.math;

  /* ------------------------------------------------------------------ *
   * 調色盤
   * 欄位：天頂, 天空中段, 地平線, 深處 | 主光色, 強度 | 天光, 地光, 強度 | 晨霧, 雲海, 描邊 | 輪廓光, 強度 | 光暈, 強度
   * ------------------------------------------------------------------ */
  const PALETTE = {
    spring: {
      dawn: ['#7d9bd6', '#efc3d2', '#ffe3c0', '#cdbdd6', '#ffc99c', 0.59, '#e8cde0', '#97889a', 0.46, '#f8e2dc', '#ffe9e2', '#55456e', '#ffd8c4', 0.2, '#ffcf9e', 0.6],
      day: ['#4ea9ea', '#98d6f3', '#f3f3dc', '#b8dff0', '#fff0d2', 0.7, '#dcf0ff', '#a6bd7c', 0.46, '#eef6f4', '#ffffff', '#4a4a6b', '#ffffff', 0.12, '#fff2cf', 0.35],
      dusk: ['#5c62ae', '#d795bd', '#ffc796', '#b38fb8', '#ffae72', 0.7, '#d6acd2', '#80708a', 0.42, '#f5cfc6', '#ffd3c4', '#46345f', '#ffb7a0', 0.28, '#ffab78', 0.6],
      night: ['#101c4a', '#294585', '#5277a8', '#22396a', '#a4c0ff', 0.3, '#5a7ac6', '#2c3a68', 0.36, '#7090bd', '#54729f', '#0e1633', '#86acff', 0.26, '#8fb4ff', 0.24],
    },
    summer: {
      dawn: ['#5e93e2', '#ffbda6', '#ffe8a0', '#dcb0bc', '#ffc27e', 0.72, '#f3cfc4', '#9c8272', 0.44, '#ffe6c4', '#ffe7cf', '#5a4066', '#ffd2a4', 0.22, '#ffc880', 0.8],
      day: ['#1c86ee', '#62c4ff', '#fdf3c8', '#9fdcf5', '#fff0be', 0.84, '#d4eeff', '#bdb862', 0.45, '#fff7e0', '#ffffff', '#37406b', '#fffbe0', 0.14, '#ffe796', 0.62],
      dusk: ['#4a419f', '#ea6a90', '#ffb352', '#ab5f93', '#ff8d42', 0.85, '#dc97bd', '#80586e', 0.41, '#ffc198', '#ffb59a', '#432a5c', '#ff9d78', 0.34, '#ff9148', 0.9],
      night: ['#0b1244', '#1e3484', '#4460b4', '#1b2968', '#adc2ff', 0.32, '#5069c0', '#2c3064', 0.36, '#4d68ac', '#3d5497', '#0c1130', '#7f9dff', 0.28, '#8ba4ff', 0.24],
    },
    autumn: {
      dawn: ['#6b81bd', '#eda892', '#ffd898', '#bd9ca6', '#ffb772', 0.7, '#dfbeb8', '#8b6f64', 0.43, '#f3d6b2', '#ffdcbc', '#533550', '#ffc79a', 0.24, '#ffb873', 0.8],
      day: ['#4293d2', '#9dd0e2', '#ffe5b2', '#d6d8c8', '#ffdfa6', 0.76, '#dbe8f0', '#b58f58', 0.44, '#f5e4c8', '#fff6e6', '#4a3550', '#fff0d2', 0.14, '#ffdd9c', 0.5],
      dusk: ['#43387a', '#c9586e', '#ffa14a', '#8c5074', '#ff8238', 0.85, '#c98aa0', '#754e58', 0.4, '#eea679', '#f59e7c', '#3c2247', '#ff8f62', 0.36, '#ff8038', 0.95],
      night: ['#11163f', '#2e346f', '#5c588a', '#272a57', '#b9baff', 0.29, '#5a60a8', '#383255', 0.36, '#5a5a8a', '#4b4a7b', '#0f1030', '#a19cff', 0.26, '#a5a0ff', 0.22],
    },
    winter: {
      dawn: ['#8098cc', '#dfc1da', '#ffe5d4', '#c3c5dc', '#ffd0b4', 0.56, '#dbd2ea', '#a0a1b8', 0.48, '#efe5ee', '#fbeef2', '#50507a', '#ffe0dc', 0.22, '#ffd2b4', 0.55],
      day: ['#5b9cd8', '#a2cdea', '#e0eef5', '#bfd8ea', '#fff2e2', 0.64, '#cfe3fb', '#aebfd6', 0.46, '#f4f8fb', '#ffffff', '#47567a', '#ffffff', 0.14, '#ffffff', 0.3],
      dusk: ['#4f62a4', '#b394ca', '#ffc8b6', '#978fbd', '#ffb692', 0.63, '#c2b0dd', '#817fa3', 0.46, '#dfcbe0', '#ebcfdd', '#3f3a66', '#ffc3c0', 0.3, '#ffb49a', 0.55],
      night: ['#0e2049', '#26497f', '#5d8ab2', '#2a4b78', '#bfd9ff', 0.36, '#688cce', '#415888', 0.42, '#7ea2c6', '#5f86ae', '#101d3c', '#a2ccff', 0.32, '#a8ccff', 0.26],
    },
  };
  const FIELDS = ['top', 'mid', 'low', 'deep', 'key', 'keyI', 'sky', 'ground', 'hemiI', 'mist', 'deck', 'ink', 'rim', 'rimI', 'halo', 'haloI'];
  const PHASE_ORDER = ['dawn', 'day', 'dusk', 'night'];

  // 把調色盤展平成 Float32Array，混色只剩單純的加權總和
  const SLOTS = {};
  let slotCount = 0;
  FIELDS.forEach((f) => { SLOTS[f] = slotCount; slotCount += f.endsWith('I') ? 1 : 3; });
  const TABLE = LI.SEASONS.map(({ key }) => PHASE_ORDER.map((p) => {
    const out = new Float32Array(slotCount);
    PALETTE[key][p].forEach((v, i) => {
      if (typeof v === 'string') out.set(hexToRgb(v), SLOTS[FIELDS[i]]);
      else out[SLOTS[FIELDS[i]]] = v;
    });
    return out;
  }));

  /**
   * 時段權重的關鍵點：[時刻, 時段索引]。
   * 相鄰兩點若時段不同，就用 smoothstep 交叉淡化；相同則為「平台期」。
   */
  const PHASE_KEYS = [
    [0.0, 0], [0.012, 0], [0.095, 1], [0.4, 1], [0.487, 2], [0.512, 2], [0.6, 3], [0.892, 3], [0.985, 0], [1.0, 0],
  ];

  const SUN_DISTANCE = 96;
  const MOON_DISTANCE = 92;
  const DEG = Math.PI / 180;

  class DayNightCycle {
    constructor(ctx) {
      this.ctx = ctx;
      this.time = LI.CONFIG.START_TIME;
      this.paused = false;
      this.jump = null;
      this.phaseWeights = new Float32Array(4);
      this.mix = new Float32Array(slotCount);
      this.lightLevel = 0;
      this.skyScale = 1;         // 鏡頭拉遠時（直式畫面、縮小）日月與雲一起往外推，才不會跑到鏡頭前面
      this.sunPosition = new THREE.Vector3();
      this.moonPosition = new THREE.Vector3();
      this.sunDirection = new THREE.Vector3(0, 1, 0);
      this.keyDirection = new THREE.Vector3(0, 1, 0);

      // 主光源：白天是太陽、夜晚是月亮。只用一盞平行光，就只需要一張陰影貼圖
      const key = new THREE.DirectionalLight(0xffffff, 1);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.left = -31; key.shadow.camera.right = 31;
      key.shadow.camera.top = 28; key.shadow.camera.bottom = -28;
      key.shadow.camera.near = 10; key.shadow.camera.far = 140;
      key.shadow.camera.updateProjectionMatrix();
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.045;
      this.key = key;
      ctx.scene.add(key, key.target);

      // 半球光：天光 + 地面反光，陰影面因此帶有天空的顏色而不是死黑
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
      ctx.scene.add(this.hemi);

      ctx.scene.fog = new THREE.Fog(0xffffff, 70, 260);
    }

    /** 快轉到指定時刻（永遠往前走，因此太陽仍沿著軌道移動） */
    jumpTo(target) {
      const delta = mod(target - this.time, 1);
      if (delta < 0.004) return;
      this.jump = { from: this.time, delta, t: 0, duration: 0.5 + delta * 1.5 };
    }

    get phaseIndex() {
      const t = this.time;
      if (t >= 0.93 || t < 0.07) return 0;
      return t < 0.42 ? 1 : t < 0.57 ? 2 : 3;
    }

    /** 24 小時制時間字串；time = 0 對應 06:00 */
    get clockText() {
      const minutes = Math.floor(mod(this.time * 24 + 6, 24) * 60);
      const pad = (v) => String(v).padStart(2, '0');
      return `${pad(Math.floor(minutes / 60))}:${pad(Math.floor((minutes % 60) / 10) * 10)}`;
    }

    static phaseWeightsAt(t, out) {
      out.fill(0);
      for (let i = 0; i < PHASE_KEYS.length - 1; i++) {
        const [t0, a] = PHASE_KEYS[i];
        const [t1, b] = PHASE_KEYS[i + 1];
        if (t < t0 || t > t1) continue;
        const k = smoothstep(t0, t1, t);
        out[a] += 1 - k;
        out[b] += k;
        return out;
      }
      out[0] = 1;
      return out;
    }

    /** 推進時間；dt 為真實秒數，因此 15 秒一定走完一圈，與幀率無關 */
    advance(dt) {
      if (this.jump) {
        const j = this.jump;
        j.t = Math.min(1, j.t + dt / j.duration);
        const e = j.t * j.t * (3 - 2 * j.t);
        this.time = mod(j.from + j.delta * e, 1);
        if (j.t >= 1) this.jump = null;
      } else if (!this.paused) {
        this.time = mod(this.time + dt / LI.CONFIG.DAY_LENGTH, 1);
      }
    }

    /** @param {Float32Array} seasonWeights 四季權重（總和 1） */
    update(dt, seasonWeights) {
      this.advance(dt);
      const t = this.time;
      const pw = DayNightCycle.phaseWeightsAt(t, this.phaseWeights);
      const mix = this.mix;
      mix.fill(0);
      for (let s = 0; s < 4; s++) {
        if (seasonWeights[s] < 1e-4) continue;
        for (let p = 0; p < 4; p++) {
          const w = seasonWeights[s] * pw[p];
          if (w < 1e-4) continue;
          const row = TABLE[s][p];
          for (let i = 0; i < slotCount; i++) mix[i] += row[i] * w;
        }
      }

      this.updateCelestials(t, seasonWeights);
      this.updateLandmarkLights(t);
      this.applyPalette(pw);
    }

    /**
     * 太陽與月亮的軌跡（從預設鏡頭看，-Z 是背景方向）
     *  - 太陽：自右後方升起 → 繞到正面高空 → 落到左後方。這正是倫敦夏季太陽
     *    由東北升起、經南方、落入西北的走法；仰角隨季節改變（夏高冬低）。
     *  - 月亮：夜間從右後方升起，低空掠過大笨鐘背後，再落到左後方。
     * 仰角取 sin^1.6：正午一樣高，但清晨與傍晚貼近地平線的時間變長，
     * 於是黃昏時可以在預設鏡頭裡看到太陽從倫敦眼後方落下。
     */
    updateCelestials(t, sw) {
      const day = clamp01(t / 0.5);
      const night = clamp01((t - 0.5) / 0.5);
      const isDay = t < 0.5;

      const arc = Math.sin(day * Math.PI);
      const peak = sw[0] * 50 + sw[1] * 62 + sw[2] * 44 + sw[3] * 36;
      const sunEl = (Math.pow(arc, 1.6) * peak - 1.8) * DEG;
      const sunAz = 160 * Math.cos(day * Math.PI) * DEG; // 頭尾慢、中段快：日出日落在畫面停留較久
      this.sunPosition.set(Math.sin(sunAz) * Math.cos(sunEl), Math.sin(sunEl), Math.cos(sunAz) * Math.cos(sunEl)).multiplyScalar(SUN_DISTANCE * this.skyScale);

      const moonArc = Math.sin(night * Math.PI);
      const moonEl = (moonArc * 12 - 2.5) * DEG;
      const moonAz = lerp(146, 214, night) * DEG;
      this.moonPosition.set(Math.sin(moonAz) * Math.cos(moonEl), Math.sin(moonEl), Math.cos(moonAz) * Math.cos(moonEl)).multiplyScalar(MOON_DISTANCE * this.skyScale);

      // 日夜交界的瞬間兩者強度皆為 0，因此主光源可以無痕切換方向
      const sunK = isDay ? smoothstep(0, 0.3, arc) : 0;
      const moonK = isDay ? 0 : smoothstep(0.08, 0.42, moonArc);
      this.sunDirection.copy(this.sunPosition).normalize();
      if (isDay) {
        this.keyDirection.copy(this.sunDirection);
        this.keyDirection.y = Math.max(this.keyDirection.y, 0.2); // 限制最長陰影
      } else {
        this.keyDirection.copy(this.moonPosition).normalize();
        this.keyDirection.y += 0.5; // 月光抬高一些，避免整座島被長影吃掉
      }
      this.keyDirection.normalize();
      this.keyStrength = Math.max(sunK, moonK);

      const sky = this.ctx.sky;
      sky.sun.scale = sky.moon.scale = this.skyScale;
      const sunAlpha = isDay ? smoothstep(0, 0.018, t) * (1 - smoothstep(0.484, 0.5, t)) : 0;
      sky.sun.set(this.sunPosition, sunAlpha, 1 - smoothstep(0.1, 0.55, arc));
      sky.moon.set(this.moonPosition, isDay ? 0 : smoothstep(0.02, 0.2, moonArc), 0);

      const u = this.ctx.toon.uniforms;
      u.uHaloPos.value.copy(isDay ? this.sunPosition : this.moonPosition);
      const m = this.mix, k = m[SLOTS.haloI] * (isDay ? lerp(0.35, 1, smoothstep(0, 0.12, arc)) : smoothstep(0, 0.3, moonArc));
      const h = SLOTS.halo;
      u.uHaloColor.value.set(m[h] * k, m[h + 1] * k, m[h + 2] * k);
    }

    /**
     * 地標燈光：黃昏一開始（0.42）就自動點亮，黎明前（0.93 之前）完全熄滅。
     * level 由 0 → 1.15，各窗戶依自己的延遲值先後亮起，看起來像有人逐一開燈。
     */
    updateLandmarkLights(t) {
      const on = smoothstep(0.418, 0.478, t);
      const off = smoothstep(0.868, 0.922, t);
      this.lightLevel = on * (1 - off);
      this.ctx.toon.uniforms.uLights.value = this.lightLevel * 1.15;
      this.ctx.toon.uniforms.uGlowGain.value = lerp(0.5, 1, this.phaseWeights[3]);
    }

    applyPalette(pw) {
      const { toon, scene } = this.ctx;
      const u = toon.uniforms, m = this.mix, S = SLOTS;
      const v3 = (target, slot, k = 1) => target.set(m[slot] * k, m[slot + 1] * k, m[slot + 2] * k);
      const color = (target, slot) => target.setRGB(m[slot], m[slot + 1], m[slot + 2], THREE.SRGBColorSpace);

      v3(u.uSkyTop.value, S.top); v3(u.uSkyMid.value, S.mid); v3(u.uSkyLow.value, S.low); v3(u.uSkyDeep.value, S.deep);
      v3(u.uMistColor.value, S.mist);
      v3(u.uInk.value, S.ink);
      v3(u.uDeckColor.value, S.deck);
      u.uKeyDir.value.copy(this.keyDirection);

      // 平行光、半球光（r155 之後採物理單位，乘上 π 才等於「滿光 = 原色」）
      color(this.key.color, S.key);
      this.key.intensity = m[S.keyI] * this.keyStrength * Math.PI;
      this.key.position.copy(this.keyDirection).multiplyScalar(75);
      color(this.hemi.color, S.sky);
      color(this.hemi.groundColor, S.ground);
      this.hemi.intensity = m[S.hemiI] * Math.PI;

      // 輪廓光與濕潤反光使用線性空間
      const tmp = this._tmp || (this._tmp = new THREE.Color());
      color(tmp, S.rim).multiplyScalar(m[S.rimI]);
      u.uRim.value.set(tmp.r, tmp.g, tmp.b);
      color(tmp, S.mid);
      u.uSkyLight.value.set(tmp.r, tmp.g, tmp.b);

      // 場景霧：顏色取地平線與中段之間；近遠距離由天氣系統（濕度）決定
      scene.fog.color.setRGB(
        lerp(m[S.mid], m[S.low], 0.5), lerp(m[S.mid + 1], m[S.low + 1], 0.5), lerp(m[S.mid + 2], m[S.low + 2], 0.5),
        THREE.SRGBColorSpace
      );
      u.uFogRange.value.set(scene.fog.near, scene.fog.far);

      this.nightness = pw[3];
      this.daylight = pw[1] + 0.5 * (pw[0] + pw[2]);
    }
  }

  LI.DayNightCycle = DayNightCycle;
})(window.LondonIsland);
