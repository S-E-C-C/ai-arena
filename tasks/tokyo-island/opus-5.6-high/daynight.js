'use strict';
/* ==========================================================================
 * daynight.js — 15 秒日夜循環
 *
 * 設計原則：整個系統是「phase 的純函數」。
 *   phase ∈ [0,1) 由 deltaTime 累加；其餘所有狀態（天色、光、燈、日月位置）
 *   都由 phase 直接算出，不保留中間狀態。因此暫停、加速、拖曳時間軸、
 *   切換分頁回來，都不可能出現狀態不同步或燈忘了關的情況。
 *
 *   phase   0.00      0.42     0.56          0.86     1.00
 *           |—— 白天 ——|— 黃昏 —|——— 夜晚 ———|— 黎明 —|
 *   秒數     0         6.3      8.4           12.9     15
 *   燈光               ▲ 0.42 起逐組點亮        ▲ 0.80 起熄滅，0.86 前全暗
 * ======================================================================== */

const DAY_LENGTH = 15; // 秒

const DAY_PHASES = [
  { key: 'day', label: '白晝', start: 0.0, jump: 0.14 },
  { key: 'dusk', label: '黃昏', start: 0.42, jump: 0.43 },
  { key: 'night', label: '夜晚', start: 0.56, jump: 0.6 },
  { key: 'dawn', label: '黎明', start: 0.86, jump: 0.87 },
];

/**
 * 關鍵影格。黃昏與黎明各插入多個影格，讓藍→橙的補間途經粉紫，
 * 而不是直接線性混色時會出現的灰濁色。
 * skyTop/skyMid/skyLow 天空三段漸層；key 主光；hemi 環境光；
 * cloudLit/cloudShade 雲的亮暗面；hill 遠山；ink 描邊；mist 霧的濃度 0..1
 */
const SKY_KEYS = [
  { t: 0.0, skyTop: 0x4fa9ea, skyMid: 0x9ddcf6, skyLow: 0xfff0d0, key: 0xffedc8, keyI: 0.72, hemiSky: 0xd6e6ff, hemiGround: 0xd8a88a, hemiI: 0.56, cloudLit: 0xffffff, cloudShade: 0xbcd2f0, hill: 0x86b4da, ink: 0x54324a, rim: 0.1, stars: 0, mist: 0.35 },
  { t: 0.16, skyTop: 0x2592e6, skyMid: 0x78cbf6, skyLow: 0xe2f6fb, key: 0xfff4dc, keyI: 0.8, hemiSky: 0xd2e6ff, hemiGround: 0xc9a58c, hemiI: 0.56, cloudLit: 0xffffff, cloudShade: 0xaecdf2, hill: 0x6fa9da, ink: 0x4e3048, rim: 0.1, stars: 0, mist: 0.1 },
  { t: 0.36, skyTop: 0x3d97dc, skyMid: 0xa4d6ec, skyLow: 0xffe9b4, key: 0xffe0a4, keyI: 0.84, hemiSky: 0xe0dcf4, hemiGround: 0xd29a78, hemiI: 0.52, cloudLit: 0xfff6e0, cloudShade: 0xc0c2e2, hill: 0x86a4d0, ink: 0x54304a, rim: 0.2, stars: 0, mist: 0.15 },
  { t: 0.44, skyTop: 0x5a72c8, skyMid: 0xf0a488, skyLow: 0xffc45c, key: 0xffa650, keyI: 0.86, hemiSky: 0xe8b4c0, hemiGround: 0xc07860, hemiI: 0.5, cloudLit: 0xffd09a, cloudShade: 0xb884b0, hill: 0xb0729c, ink: 0x4e2446, rim: 0.7, stars: 0, mist: 0.4 },
  { t: 0.5, skyTop: 0x48409c, skyMid: 0xe0607e, skyLow: 0xff9440, key: 0xff7434, keyI: 0.7, hemiSky: 0xc890c0, hemiGround: 0x9c5060, hemiI: 0.5, cloudLit: 0xffa078, cloudShade: 0x8c5698, hill: 0x86488a, ink: 0x3c1c44, rim: 0.9, stars: 0.12, mist: 0.5 },
  { t: 0.555, skyTop: 0x231f68, skyMid: 0x74429a, skyLow: 0xe87480, key: 0xb06aa0, keyI: 0.2, hemiSky: 0x9080d0, hemiGround: 0x5c3f78, hemiI: 0.54, cloudLit: 0xa878c0, cloudShade: 0x4c3d86, hill: 0x4c3680, ink: 0x201848, rim: 0.4, stars: 0.6, mist: 0.4 },
  { t: 0.63, skyTop: 0x0a1040, skyMid: 0x1d2f80, skyLow: 0x4a5cb4, key: 0xa4c0ff, keyI: 0.5, hemiSky: 0x7088e4, hemiGround: 0x3c3478, hemiI: 0.56, cloudLit: 0x7890da, cloudShade: 0x2a3680, hill: 0x263278, ink: 0x0e1038, rim: 0.55, stars: 1, mist: 0.2 },
  { t: 0.79, skyTop: 0x0a1444, skyMid: 0x203a88, skyLow: 0x5472bc, key: 0xa4c0ff, keyI: 0.48, hemiSky: 0x7088e4, hemiGround: 0x3c3478, hemiI: 0.56, cloudLit: 0x7890da, cloudShade: 0x2c3c84, hill: 0x2a3a80, ink: 0x0e1038, rim: 0.55, stars: 1, mist: 0.25 },
  { t: 0.87, skyTop: 0x344a9e, skyMid: 0x9c7cc0, skyLow: 0xffa898, key: 0xffa8a0, keyI: 0.2, hemiSky: 0xa4a0e0, hemiGround: 0x76587c, hemiI: 0.54, cloudLit: 0xd8a0c4, cloudShade: 0x6a64ac, hill: 0x6c62a8, ink: 0x2c2450, rim: 0.4, stars: 0.4, mist: 0.7 },
  { t: 0.94, skyTop: 0x5e92da, skyMid: 0xf4b8b8, skyLow: 0xffd890, key: 0xffbc80, keyI: 0.68, hemiSky: 0xdcc8ec, hemiGround: 0xc48c80, hemiI: 0.54, cloudLit: 0xffdcc4, cloudShade: 0xb4a4d4, hill: 0xa090c4, ink: 0x4a2c4c, rim: 0.6, stars: 0, mist: 0.75 },
];

const COLOR_FIELDS = ['skyTop', 'skyMid', 'skyLow', 'key', 'hemiSky', 'hemiGround', 'cloudLit', 'cloudShade', 'hill', 'ink'];
const NUMBER_FIELDS = ['keyI', 'hemiI', 'rim', 'stars', 'mist'];

// 太陽 / 月亮在地平線以上的時段
const SUN_ARC = { rise: 0.9, span: 0.65 };  // 0.90 → 0.55
const MOON_ARC = { rise: 0.52, span: 0.4 }; // 0.52 → 0.92
// 主光由太陽交棒給月亮（或相反）的瞬間；此時主光強度恰為 0，切換方向不會被看見
const HANDOVER = [0.555, 0.885];

class DayNightCycle {
  /** @param startPhase 開場時刻，預設為午後，觀眾很快就能看到第一次點燈 */
  constructor(scene, shared, { startPhase = 0.2, shadowSize = 2048 } = {}) {
    this.shared = shared;
    this.phase = startPhase;
    this.speed = 1;
    this.paused = false;

    // 預先把 hex 轉成線性色，執行期零配置
    this.keys = SKY_KEYS.map((k) => {
      const out = { t: k.t };
      COLOR_FIELDS.forEach((f) => (out[f] = linearColor(k[f])));
      NUMBER_FIELDS.forEach((f) => (out[f] = k[f]));
      return out;
    });
    COLOR_FIELDS.forEach((f) => (this[f] = new THREE.Color()));
    NUMBER_FIELDS.forEach((f) => (this[f] = 0));

    this.ambientTint = new THREE.Color();
    this.sunPosition = new THREE.Vector3();
    this.moonPosition = new THREE.Vector3();
    this.lightDirection = new THREE.Vector3(0, 1, 0);
    this.sunHeight = 0; // sin(仰角)，1 = 正午
    this.night = 0;     // 0 白天 … 1 深夜，供音效與葉片透光使用

    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0.5);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1);
    this.keyLight.castShadow = true;
    const s = this.keyLight.shadow;
    s.mapSize.set(shadowSize, shadowSize);
    s.camera.left = s.camera.bottom = -23;
    s.camera.right = s.camera.top = 23;
    s.camera.near = 10;
    s.camera.far = 130;
    s.bias = -0.0006;
    s.normalBias = 0.05;
    this.fog = new THREE.Fog(0xffffff, 40, 240);
    scene.add(this.hemi, this.keyLight, this.keyLight.target);
    scene.fog = this.fog;

    this.evaluate();
  }

  get currentPhase() {
    let current = DAY_PHASES[0];
    for (const p of DAY_PHASES) if (this.phase >= p.start) current = p;
    return current;
  }

  update(deltaTime) {
    if (!this.paused) this.phase = wrap01(this.phase + (deltaTime * this.speed) / DAY_LENGTH);
    this.evaluate();
  }

  evaluate() {
    this._interpolateKeys();
    this._placeCelestialBodies();
    this._updateKeyLight();
    this._updateLamps();

    this.hemi.color.copy(this.hemiSky);
    this.hemi.groundColor.copy(this.hemiGround);
    this.hemi.intensity = this.hemiI;

    // 霧：顏色取地平線色，濃度在黎明最重。
    // 註：three.js 的 fog 在 sRGB 編碼「之後」混色，因此這裡要給 sRGB 值。
    this.fog.color.copy(this.skyLow).lerp(this.cloudShade, 0.35).convertLinearToSRGB();
    this.fog.near = lerp(48, 30, this.mist);
    this.fog.far = lerp(320, 170, this.mist);

    // 自訂 shader（水、雲）沒有參與 three.js 光照，用這個色調近似環境亮度
    this.ambientTint.copy(this.hemiSky).multiplyScalar(this.hemiI);
    this.ambientTint.r += this.key.r * this.effectiveKey * 0.62;
    this.ambientTint.g += this.key.g * this.effectiveKey * 0.62;
    this.ambientTint.b += this.key.b * this.effectiveKey * 0.62;

    this.night = smoothstep(0.46, 0.6, this.phase) * (1 - smoothstep(0.82, 0.93, this.phase));

    const u = this.shared;
    u.uInk.value.copy(this.ink);
    u.uRim.value.copy(this.key).multiplyScalar(this.rim * 0.8);
    u.uLeafGlow.value = lerp(0.2, 0.36, this.night);
  }

  /** 找出目前所在的關鍵影格區段，以 smoothstep 補間（兩端速度為 0，無折角感） */
  _interpolateKeys() {
    const keys = this.keys;
    let i = keys.length - 1;
    while (i > 0 && this.phase < keys[i].t) i--;
    const a = keys[i], b = keys[(i + 1) % keys.length];
    const end = b.t > a.t ? b.t : b.t + 1; // 最後一格接回第一格
    const k = smoothstep(0, 1, (this.phase - a.t) / (end - a.t));
    for (const f of COLOR_FIELDS) this[f].copy(a[f]).lerp(b[f], k);
    for (const f of NUMBER_FIELDS) this[f] = lerp(a[f], b[f], k);
  }

  /**
   * 日月軌道。
   * 太陽：東側（畫面右後方）升起 → 正午移到前上方照亮正面 → 西側落入雲海。
   * 月亮：走較低的弧線，整夜都停留在小島後方的可見天空。
   */
  _placeCelestialBodies() {
    // 弧度 0..π 在地平線上、π..2π 在地平線下；兩段各自等速，
    // 確保一個循環恰好轉一整圈，不會因為可見時段較短而多升起一次
    const orbitAngle = ({ rise, span }) => {
      const s = wrap01(this.phase - rise);
      return Math.PI * (s < span ? s / span : 1 + (s - span) / (1 - span));
    };
    const sa = orbitAngle(SUN_ARC);
    const sh = Math.sin(sa);
    this.sunHeight = sh;
    // 次方 > 1：太陽在低空停留較久，日出日落才看得清楚；
    // 低空時維持在遠山之後，升高後才往前移
    const lift = sh > 0 ? Math.pow(sh, 1.9) : sh * 0.6;
    this.sunPosition.set(
      Math.cos(sa) * 52 - Math.max(0, sh) * 34,
      -24 + lift * 190,
      lerp(-172, 95, smoothstep(0.42, 1, sh))
    );

    const ma = orbitAngle(MOON_ARC);
    const mh = Math.sin(ma);
    this.moonHeight = mh;
    this.moonPosition.set(Math.cos(ma) * 78, -26 + (mh > 0 ? Math.pow(mh, 0.6) * 44 : mh * 40), -176);
  }

  /**
   * 全場只用一盞投影的 DirectionalLight，由太陽與月亮輪流「借用」。
   * 交棒時強度先降到 0 再換方向，既省下一張陰影貼圖，也看不出跳動。
   */
  _updateKeyLight() {
    const sunActive = this.phase >= HANDOVER[1] || this.phase < HANDOVER[0];
    const dir = this.lightDirection;
    if (sunActive) {
      dir.copy(this.sunPosition).normalize();
    } else {
      // 月亮視覺位置偏低，光線方向刻意抬高，避免陰影過長蓋住全島
      dir.set(this.moonPosition.x, this.moonPosition.y + 120, this.moonPosition.z * 0.42).normalize();
    }
    dir.y = Math.max(dir.y, 0.2);
    dir.normalize();

    const gap = Math.min(...HANDOVER.map((h) => Math.abs(this.phase - h)));
    this.effectiveKey = this.keyI * smoothstep(0, 0.06, gap);
    this.keyLight.color.copy(this.key);
    this.keyLight.intensity = this.effectiveKey;
    this.keyLight.position.copy(dir).multiplyScalar(65);
  }

  /**
   * 燈光自動開關：每組燈有 0.012 phase（約 0.2 秒）的時間差，
   * 黃昏一開始鐵塔先由下而上點亮，接著鳥居、五重塔、町屋、庭園、天燈。
   * 熄燈在 0.80 開始，最晚 0.86（黎明起點）前全部歸零。
   */
  _updateLamps() {
    const { lamps, uLamps } = this.shared;
    for (let i = 0; i < LAMP_COUNT; i++) {
      const on = 0.42 + i * 0.012;
      const off = 0.8 + i * 0.005;
      const level = smoothstep(on, on + 0.06, this.phase) * (1 - smoothstep(off, off + 0.034, this.phase));
      lamps[i].value = level;
      uLamps.value[i] = level;
    }
  }

  /** 給時間軸 UI 使用的實際天色漸層 */
  static cssGradient() {
    const hex = (h) => `#${h.toString(16).padStart(6, '0')}`;
    const stops = SKY_KEYS.map((k) => `${hex(k.skyMid)} ${(k.t * 100).toFixed(1)}%`);
    stops.push(`${hex(SKY_KEYS[0].skyMid)} 100%`);
    return `linear-gradient(90deg, ${stops.join(', ')})`;
  }
}
