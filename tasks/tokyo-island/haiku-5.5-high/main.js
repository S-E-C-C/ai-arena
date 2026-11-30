/* =====================================================================
 * 浮空東京島 — main.js
 * 依賴：Three.js r134（index.html 以 CDN <script> 載入，提供全域 THREE）
 *
 * 架構（每個類別職責單一，主迴圈只負責呼叫各模組的 update）：
 *   Materials          卡通色階貼圖與共用材質工廠
 *   SkyEnvironment     天空穹頂、星空、太陽/月亮、遠山、雲層
 *   DayNightCycle      15 秒日夜循環：天空 / 霧 / 光照 / 太陽月亮 / 燈光
 *   TokyoTower         東京鐵塔
 *   Landmark           富士山、鳥居、五重塔、石燈籠
 *   Island             浮空島（上下浮動、地形、植被、景點）
 *   MapleLeafSystem    楓葉粒子（InstancedMesh + 物件池）
 *   OrbitRig           相機：拖曳旋轉、慣性、依視窗比例自動取景
 *   AmbientAudio       Web Audio 環境音（風聲、風鈴、蟲鳴）
 *   PerfGovernor       自適應畫質，長時間運行或低階裝置時降階
 *   HUD                DOM 介面與 FPS / 粒子數除錯資訊
 *   App                組裝場景與 requestAnimationFrame 主迴圈
 * ===================================================================== */
'use strict';

/* ---------------------------------------------------------------------
 * 0. 常數與小工具
 * ------------------------------------------------------------------- */
const CYCLE_SECONDS = 15;          // 一次完整日夜循環 = 15 秒
const SUNSET_AT = 6.75;            // 太陽落到地平線的循環時刻（秒）
const LIGHTS_ON_FROM = 6.0;        // 黃昏開始：燈開始點亮
const LIGHTS_ON_FULL = 7.0;        // 燈完全點亮
const LIGHTS_OFF_FROM = 12.3;      // 黎明前：燈開始熄滅
const LIGHTS_OFF_FULL = 13.0;      // 黎明開始：燈完全熄滅
const LEAF_MAX = 180;              // 楓葉物件池容量
const LEAF_COLORS = [0xe8552b, 0xf08a24, 0xd9402a, 0xf5b335, 0xc9482c, 0xff7043];
const SPEEDS = [0.5, 1, 2, 4, 8];  // 日夜循環可選速度
const FOV = 42;                    // 垂直視角（度）
const PHASE_ICON = { 白天: '☀️', 黃昏: '🌇', 夜晚: '🌙', 黎明: '🌅' };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const $ = (sel) => document.querySelector(sel);

// smoothstep 緩動：兩端導數為 0，過渡時不會出現明顯折角
const ease = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
// 把 x 從區間 [a,b] 映射到 0~1 後緩動；x<a 為 0，x>b 為 1
const easeRange = (a, b, x) => ease((x - a) / (b - a));

// 建立一個 Mesh 並設定位置的小幫手
function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

/* ---------------------------------------------------------------------
 * 1. 材質工廠（卡通風格）
 * ------------------------------------------------------------------- */

// 3 段色階的 1×3 貼圖 + NearestFilter：讓 MeshToonMaterial 產生硬邊的卡通明暗帶
function createGradientMap() {
  const data = new Uint8Array([90, 160, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.LuminanceFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// 徑向漸層的光暈貼圖（太陽、月亮、鐵塔頂端的光暈共用）
function createGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.5)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

class Materials {
  constructor() {
    this.gradient = createGradientMap();
    this.glowTex = createGlowTexture();
  }
  // 卡通材質：所有物件共用同一張色階貼圖
  toon(color, extra) {
    return new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: this.gradient }, extra || {}));
  }
  // 可自發光的材質：emissiveIntensity 由日夜系統每次 update 設定（夜晚才亮）
  glow(color, peak) {
    const m = this.toon(color, { emissive: color, emissiveIntensity: 0 });
    m.userData.peak = peak;   // 點亮時的最大自發光強度
    return m;
  }
}

/* ---------------------------------------------------------------------
 * 2. 天空環境：穹頂漸層、星空、太陽/月亮、遠山、雲層
 * ------------------------------------------------------------------- */

const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const SKY_FRAG = `
  uniform vec3 topColor;
  uniform vec3 horizonColor;
  varying vec3 vDir;
  void main() {
    // 天頂到地平線的漸層；地平線以下沿用地平線色，與霧氣無縫銜接
    float h = smoothstep(0.0, 0.7, vDir.y);
    gl_FragColor = vec4(mix(horizonColor, topColor, h), 1.0);
  }`;

const COLOR_WHITE = new THREE.Color(0xffffff);
const COLOR_MTN_DAY = new THREE.Color(0x7aa8c4);
const COLOR_MTN_NIGHT = new THREE.Color(0x2b3566);
const COLOR_CLOUD_NIGHT = new THREE.Color(0x6d74b0);

// 低層與高層雲：沿圓周緩慢公轉（只更新角度，不做 wrap 或新增物件）
class CloudLayer {
  constructor(parent, mats) {
    this.group = new THREE.Group();
    this.mat = mats.toon(0xffffff);
    const puffGeo = new THREE.SphereGeometry(1, 12, 9);   // 所有雲朵共用幾何體
    this.clouds = [];
    const N = 10;
    for (let i = 0; i < N; i++) {
      const g = new THREE.Group();
      const puffs = 4 + Math.floor(Math.random() * 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(puffGeo, this.mat);
        m.position.set(rand(-2.2, 2.2), rand(-0.2, 0.6), rand(-0.8, 0.8));
        m.scale.setScalar(rand(0.9, 1.7));
        g.add(m);
      }
      const low = i % 3 === 0;   // 每三朵放在島下方的雲海
      g.userData = {
        angle: (i / N) * Math.PI * 2,
        radius: low ? rand(26, 36) : rand(44, 58),
        y: low ? rand(-13, -10) : rand(-4, 14),
        speed: rand(0.012, 0.03) * (low ? 1 : 0.6) * (Math.random() < 0.5 ? 1 : -1),
      };
      this.group.add(g);
      this.clouds.push(g);
    }
    parent.add(this.group);
  }
  update(dt) {
    for (const c of this.clouds) {
      const d = c.userData;
      d.angle += d.speed * dt;
      c.position.set(Math.cos(d.angle) * d.radius, d.y, Math.sin(d.angle) * d.radius);
    }
  }
}

class SkyEnvironment {
  constructor(scene, mats) {
    this.group = new THREE.Group();
    scene.add(this.group);

    // 天空穹頂（BackSide、不寫深度；顏色由 DayNightCycle 每幀設定）
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(0x78c6ff) },
        horizonColor: { value: new THREE.Color(0xe3f6ff) },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), this.skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.group.add(sky);

    // 星空：420 顆點，只分布在上半球；夜晚才顯示
    const starCount = 420;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const y = rand(0.05, 1);
      const r = Math.sqrt(1 - y * y) * 170;
      const th = rand(0, Math.PI * 2);
      starPos[i * 3] = Math.cos(th) * r;
      starPos[i * 3 + 1] = y * 170;
      starPos[i * 3 + 2] = Math.sin(th) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 2.0, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    this.group.add(this.stars);

    // 太陽：核心 + 光暈（Sprite 永遠面向相機）
    this.sun = new THREE.Group();
    this.sun.add(new THREE.Mesh(
      new THREE.SphereGeometry(6, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff1a8, fog: false })));
    const sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: mats.glowTex, color: 0xffe9a0, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    sunHalo.scale.setScalar(44);
    this.sun.add(sunHalo);
    this.group.add(this.sun);

    // 月亮：與太陽在天球上相對
    this.moon = new THREE.Group();
    this.moon.add(new THREE.Mesh(
      new THREE.SphereGeometry(4, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xeef2ff, fog: false })));
    const moonHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: mats.glowTex, color: 0x9fb4ff, transparent: true, opacity: 0.6,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    moonHalo.scale.setScalar(24);
    this.moon.add(moonHalo);
    this.group.add(this.moon);

    // 遠景山脈：圓周分布的低面數圓錐，受霧氣影響而產生景深
    this.mountainMat = mats.toon(0x7aa8c4, { flatShading: true });
    const coneGeo = new THREE.ConeGeometry(14, 26, 6);
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + rand(-0.12, 0.12);
      const r = rand(70, 88);
      const s = rand(0.7, 1.35);
      const m = new THREE.Mesh(coneGeo, this.mountainMat);
      m.scale.set(rand(0.9, 1.2), s, rand(0.9, 1.2));
      m.position.set(Math.cos(a) * r, -14 + 13 * s, Math.sin(a) * r);   // 底部固定在 y = -14
      this.group.add(m);
    }

    this.clouds = new CloudLayer(this.group, mats);
  }

  setSkyColors(top, horizon) {
    this.skyMat.uniforms.topColor.value.copy(top);
    this.skyMat.uniforms.horizonColor.value.copy(horizon);
  }

  // 太陽/月亮位置由 DayNightCycle 計算後傳入；天球半徑 130 位於穹頂 200 之內
  placeCelestial(sunDir, moonDir, nightness) {
    this.sun.position.copy(sunDir).multiplyScalar(130);
    this.moon.position.copy(moonDir).multiplyScalar(130);
    this.sun.visible = sunDir.y > -0.12;     // 略低於地平線就隱藏，避免穿幫
    this.moon.visible = moonDir.y > -0.12;
    this.starMat.opacity = nightness * 0.9;
    this.stars.visible = nightness > 0.02;
  }

  // 遠山與雲層的顏色：白天偏向地平線色，夜晚轉為冷藍紫
  setTint(horizon, nightness) {
    this.mountainMat.color.lerpColors(COLOR_MTN_DAY, COLOR_MTN_NIGHT, nightness);
    this.clouds.mat.color.copy(COLOR_WHITE).lerp(horizon, 0.18).lerp(COLOR_CLOUD_NIGHT, nightness * 0.85);
  }

  update(dt) {
    this.clouds.update(dt);
  }
}

/* ---------------------------------------------------------------------
 * 3. 日夜循環（DayNightCycle）
 *
 *  時間軸（一個循環 15 秒）：
 *    0.0 – 6.0   白天   （太陽高掛，天空明亮）
 *    6.0 – 7.5   黃昏   （太陽於 6.75 秒落下；6.0 開始亮燈）
 *    7.5 – 13.0  夜晚   （月亮升起，星空浮現）
 *    13.0 – 15.0 黎明   （12.3–13.0 熄燈；太陽於 14.25 秒升起）
 *
 *  過渡方式：
 *    - 天空頂色/地平線色、環境光、定向光、霧色與霧距，
 *      都在 KEYFRAMES 的關鍵時間點之間以 smoothstep 插值。
 *    - 太陽與月亮沿同一個橢圓軌道運動：u = 2π(t − SUNSET_AT)/15，
 *      太陽方向 = (cos u, −sin u, −0.35) 正規化，月亮方向 = −太陽 (x,y) 且 z 不變。
 *    - 定向光方向在「太陽方向」與「月亮方向」之間線性插值（dayness 為權重）。
 *    - 燈光亮度 = smooth(6.0→7.0) × (1 − smooth(12.3→13.0))。
 * ------------------------------------------------------------------- */
const KEYFRAMES = [
  // t(秒)  天頂色     地平線色   環境光色   環境光  定向光色   定向光  霧近  霧遠
  { t: 0.0,  top: '#78c6ff', hor: '#e3f6ff', amb: '#fff7ea', ambI: 0.90, dir: '#fff1d2', dirI: 1.15, fn: 44, ff: 150 },
  { t: 6.0,  top: '#5fb2f2', hor: '#ffe4c2', amb: '#fff0de', ambI: 0.85, dir: '#ffe3ad', dirI: 1.05, fn: 40, ff: 140 },
  { t: 7.5,  top: '#6b5cc4', hor: '#ff9d78', amb: '#ffc6a6', ambI: 0.62, dir: '#ffab74', dirI: 0.85, fn: 34, ff: 120 },
  { t: 8.5,  top: '#2c2f78', hor: '#5d5fa3', amb: '#9fb2ea', ambI: 0.45, dir: '#bccbff', dirI: 0.42, fn: 30, ff: 110 },
  { t: 12.5, top: '#141b4c', hor: '#2d3872', amb: '#7c8fd8', ambI: 0.36, dir: '#a9b9ff', dirI: 0.32, fn: 30, ff: 110 },
  { t: 13.8, top: '#7f8ad6', hor: '#ffb995', amb: '#ffd6c4', ambI: 0.58, dir: '#ffc39a', dirI: 0.70, fn: 34, ff: 120 },
  { t: 15.0, top: '#78c6ff', hor: '#e3f6ff', amb: '#fff7ea', ambI: 0.90, dir: '#fff1d2', dirI: 1.15, fn: 44, ff: 150 },
];

class DayNightCycle {
  constructor({ scene, env, island, ambient, dirLight, pointLight }) {
    Object.assign(this, { scene, env, island, ambient, dirLight, pointLight });
    this.clock = 0;          // 累計循環時間（秒），會隨 speed 前進
    this.speed = 1;
    this.paused = false;
    this.e = 0;              // 目前在循環中的時間 0~15
    this.dayness = 1;        // 0 = 夜、1 = 日
    this.nightness = 0;
    this.lightsOn = 0;       // 0~1，燈光亮度權重

    // 預先把關鍵影格轉成 THREE.Color，每幀不做字串解析或配置
    this.keys = KEYFRAMES.map((k) => ({
      t: k.t,
      top: new THREE.Color(k.top), hor: new THREE.Color(k.hor),
      amb: new THREE.Color(k.amb), dir: new THREE.Color(k.dir),
      ambI: k.ambI, dirI: k.dirI, fn: k.fn, ff: k.ff,
    }));
    this.cur = {
      top: new THREE.Color(), hor: new THREE.Color(),
      amb: new THREE.Color(), dir: new THREE.Color(),
      ambI: 0, dirI: 0, fn: 0, ff: 0,
    };
    this.sunDir = new THREE.Vector3();
    this.moonDir = new THREE.Vector3();
    this.lightDir = new THREE.Vector3();
    this.update(0);
  }

  get phaseName() {
    const e = this.e;
    if (e < 6.0) return '白天';
    if (e < 7.5) return '黃昏';
    if (e < 13.0) return '夜晚';
    return '黎明';
  }

  // 在關鍵影格之間插值，結果寫入 this.cur（不配置新物件）
  blend(e) {
    const ks = this.keys;
    let i = 0;
    while (i < ks.length - 2 && e >= ks[i + 1].t) i++;
    const a = ks[i], b = ks[i + 1];
    const k = ease((e - a.t) / (b.t - a.t));
    const c = this.cur;
    c.top.lerpColors(a.top, b.top, k);
    c.hor.lerpColors(a.hor, b.hor, k);
    c.amb.lerpColors(a.amb, b.amb, k);
    c.dir.lerpColors(a.dir, b.dir, k);
    c.ambI = lerp(a.ambI, b.ambI, k);
    c.dirI = lerp(a.dirI, b.dirI, k);
    c.fn = lerp(a.fn, b.fn, k);
    c.ff = lerp(a.ff, b.ff, k);
  }

  update(dt) {
    if (!this.paused) this.clock += dt * this.speed;
    const e = ((this.clock % CYCLE_SECONDS) + CYCLE_SECONDS) % CYCLE_SECONDS;
    this.e = e;

    // (1) 天空、霧與環境光、定向光
    this.blend(e);
    const c = this.cur;
    this.env.setSkyColors(c.top, c.hor);
    this.scene.fog.color.copy(c.hor);
    this.scene.fog.near = c.fn;
    this.scene.fog.far = c.ff;
    this.ambient.color.copy(c.amb);
    this.ambient.intensity = c.ambI;
    this.dirLight.color.copy(c.dir);
    this.dirLight.intensity = c.dirI;

    // (2) 太陽與月亮的軌道
    const u = (2 * Math.PI * (e - SUNSET_AT)) / CYCLE_SECONDS;
    this.sunDir.set(Math.cos(u), -Math.sin(u), -0.35).normalize();
    // 月亮 = 太陽關於原點的反向（x,y 取負、z 保持），避免兩者完全對立時向量為零
    this.moonDir.set(-this.sunDir.x, -this.sunDir.y, this.sunDir.z).normalize();
    this.dayness = easeRange(-0.1, 0.15, this.sunDir.y);
    this.nightness = 1 - easeRange(-0.05, 0.25, this.sunDir.y);
    // 定向光方向：白天從太陽來，夜晚從月亮來，中間平滑過渡
    this.lightDir.lerpVectors(this.moonDir, this.sunDir, this.dayness).normalize();
    this.dirLight.position.copy(this.lightDir).multiplyScalar(40);
    this.env.placeCelestial(this.sunDir, this.moonDir, this.nightness);
    this.env.setTint(c.hor, this.nightness);

    // (3) 燈光：黃昏開始亮、黎明前熄滅
    this.lightsOn =
      easeRange(LIGHTS_ON_FROM, LIGHTS_ON_FULL, e) *
      (1 - easeRange(LIGHTS_OFF_FROM, LIGHTS_OFF_FULL, e));
    this.pointLight.intensity = this.lightsOn * 2.4;
    this.island.setGlow(this.lightsOn);
  }
}

/* ---------------------------------------------------------------------
 * 4. 東京鐵塔
 * ------------------------------------------------------------------- */
class TokyoTower {
  constructor(mats) {
    this.group = new THREE.Group();
    this.glowMats = [];

    const orange = mats.glow(0xff5a2a, 0.45);   // 塔身夜晚會微微發光
    this.glowMats.push(orange);
    const white = mats.toon(0xfff4ea);
    const H = 10, R0 = 1.5, R1 = 0.3;           // 塔身高度、底部/頂部半徑
    const rAt = (y) => R0 + (R1 - R0) * (y / H); // 半徑隨高度線性收縮（四角錐台）

    // 四角錐台主體（旋轉 π/4 讓稜線朝向斜角）
    const body = mesh(new THREE.CylinderGeometry(R1, R0, H, 4), orange, 0, H / 2, 0);
    body.rotation.y = Math.PI / 4;
    this.group.add(body);

    // 白色腰帶：貼在塔身外側，半徑依高度取樣
    const bandGeo = (y) => new THREE.CylinderGeometry(rAt(y + 0.18) + 0.05, rAt(y - 0.18) + 0.05, 0.36, 4);
    for (const y of [1.6, 4.0, 6.4, 8.6]) {
      const band = mesh(bandGeo(y), white, 0, y, 0);
      band.rotation.y = Math.PI / 4;
      this.group.add(band);
    }

    // 主展望台（橘色）與上展望台（白色）
    const mainDeck = mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.5, 4), orange, 0, 4.6, 0);
    mainDeck.rotation.y = Math.PI / 4;
    this.group.add(mainDeck);
    const upperDeck = mesh(new THREE.CylinderGeometry(0.62, 0.5, 0.4, 4), white, 0, 7.3, 0);
    upperDeck.rotation.y = Math.PI / 4;
    this.group.add(upperDeck);

    // 展望台窗戶：發光方塊環（與鐵塔共享一個發光材質，點亮時黃色）
    const windowMat = mats.glow(0xffe27a, 1.6);
    this.glowMats.push(windowMat);
    const winGeo = new THREE.BoxGeometry(0.12, 0.2, 0.12);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const w = mesh(winGeo, windowMat, Math.cos(a) * 1.13, 4.6, Math.sin(a) * 1.13);
      w.rotation.y = -a;
      this.group.add(w);
    }

    // 尖塔與天線
    const spire = mesh(new THREE.CylinderGeometry(0.04, 0.16, 2.8, 4), white, 0, H + 1.4, 0);
    this.group.add(spire);

    // 塔頂光暈（Sprite）：夜晚亮起
    this.beacon = new THREE.Sprite(new THREE.SpriteMaterial({
      map: mats.glowTex, color: 0xffb36b, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    this.beacon.position.set(0, H + 2.9, 0);
    this.beacon.scale.setScalar(3.2);
    this.group.add(this.beacon);
  }

  // level: 0~1，由 DayNightCycle 提供
  setGlow(level) {
    for (const m of this.glowMats) m.emissiveIntensity = level * m.userData.peak;
    this.beacon.material.opacity = 0.95 * level;
  }

  update(t) {
    this.beacon.scale.setScalar(3.2 + Math.sin(t * 3) * 0.35);
  }
}

/* ---------------------------------------------------------------------
 * 5. 日本景點（富士山 / 鳥居 / 五重塔 / 石燈籠）
 * ------------------------------------------------------------------- */
class Landmark {
  constructor(kind, mats) {
    this.kind = kind;
    this.group = new THREE.Group();
    this.glowMats = [];
    switch (kind) {
      case 'fuji': this.buildFuji(mats); break;
      case 'torii': this.buildTorii(mats); break;
      case 'pagoda': this.buildPagoda(mats); break;
      case 'toro': this.buildToro(mats); break;
      default: throw new Error(`未知景點：${kind}`);
    }
  }

  add(m) { this.group.add(m); return m; }

  setGlow(level) {
    for (const m of this.glowMats) m.emissiveIntensity = level * m.userData.peak;
  }

  buildFuji(mats) {
    const body = mats.toon(0x5d86ad, { flatShading: true });
    const snow = mats.toon(0xffffff, { flatShading: true });
    const H = 4.2, R = 2.8;
    this.add(mesh(new THREE.ConeGeometry(R, H, 7), body, 0, H / 2, 0));
    // 雪頂：底面半徑與山體表面在同一高度吻合
    const capH = 1.4;
    const capR = R * (capH / H);
    this.add(mesh(new THREE.ConeGeometry(capR, capH, 7), snow, 0, H - capH / 2 + 0.01, 0));
  }

  buildTorii(mats) {
    const red = mats.toon(0xe0412e, { flatShading: true });
    const black = mats.toon(0x2a2a3a);
    const pillarGeo = new THREE.BoxGeometry(0.3, 2.6, 0.3);
    this.add(mesh(pillarGeo, red, -1.1, 1.3, 0));
    this.add(mesh(pillarGeo, red, 1.1, 1.3, 0));
    this.add(mesh(new THREE.BoxGeometry(2.6, 0.24, 0.32), red, 0, 2.2, 0));   // 貫（中間橫木）
    this.add(mesh(new THREE.BoxGeometry(3.4, 0.32, 0.5), red, 0, 2.75, 0));    // 笠木（上橫木）
    for (const sx of [-1, 1]) {                                                 // 兩端微翹
      const tip = mesh(new THREE.BoxGeometry(0.5, 0.18, 0.5), red, sx * 1.55, 2.95, 0);
      tip.rotation.z = -sx * 0.25;
      this.add(tip);
    }
    this.add(mesh(new THREE.BoxGeometry(3.6, 0.1, 0.58), black, 0, 3.0, 0));   // 黑色壓條
  }

  buildPagoda(mats) {
    const wall = mats.toon(0xf2e6d0, { flatShading: true });
    const roof = mats.toon(0x3d4a6b, { flatShading: true });
    const lamp = mats.glow(0xffd36b, 1.8);
    this.glowMats.push(lamp);
    this.add(mesh(new THREE.BoxGeometry(2.2, 0.3, 2.2), mats.toon(0x9c8f85), 0, 0.15, 0));  // 基壇

    let y = 0.3;
    const widths = [1.7, 1.25, 0.85];
    widths.forEach((w, i) => {
      this.add(mesh(new THREE.BoxGeometry(w * 0.8, 0.75, w * 0.8), wall, 0, y + 0.375, 0));
      const roofH = 0.5;
      // 四角錐屋頂：角半徑約為牆面角半徑的 1.1 倍，形成屋簷外挑
      const r = this.add(mesh(new THREE.ConeGeometry(w * 0.8, roofH, 4), roof, 0, y + 0.75 + roofH / 2, 0));
      r.rotation.y = Math.PI / 4;
      if (i === 0) this.add(mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), lamp, w * 0.4 + 0.05, 0.55, 0));
      y += 0.75 + roofH + 0.05;
    });
    this.add(mesh(new THREE.ConeGeometry(0.06, 0.7, 6), mats.toon(0xffd54f), 0, y + 0.3, 0));  // 寶珠尖
  }

  buildToro(mats) {
    const stone = mats.toon(0xb7b0a6, { flatShading: true });
    const lamp = mats.glow(0xffd36b, 2.0);
    this.glowMats.push(lamp);
    this.add(mesh(new THREE.CylinderGeometry(0.35, 0.45, 0.3, 6), stone, 0, 0.15, 0));
    this.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.9, 6), stone, 0, 0.75, 0));
    this.add(mesh(new THREE.BoxGeometry(0.5, 0.4, 0.5), lamp, 0, 1.45, 0));   // 燈室
    this.add(mesh(new THREE.ConeGeometry(0.45, 0.3, 6), stone, 0, 1.8, 0));   // 笠
  }
}

/* ---------------------------------------------------------------------
 * 6. 浮空島（Island）
 * ------------------------------------------------------------------- */
class Island {
  constructor(mats) {
    this.mats = mats;
    this.baseY = 0.6;
    this.group = new THREE.Group();
    this.group.position.y = this.baseY;
    this.landmarks = [];

    this.buildTerrain();
    this.buildVegetation();
    this.buildLandmarks();
    this.tower = new TokyoTower(mats);
    this.group.add(this.tower.group);
  }

  buildTerrain() {
    const m = this.mats;
    // 草地頂面：圓柱，頂部 y=0
    const grass = m.toon(0x8fd27a, { flatShading: true });
    this.group.add(mesh(new THREE.CylinderGeometry(9.4, 8.6, 1.4, 32), grass, 0, -0.7, 0));

    // 岩體：倒置圓錐（頂端接草地，尖端朝下）
    const rock = m.toon(0xa67c5b, { flatShading: true });
    const under = mesh(new THREE.ConeGeometry(8.6, 12, 24), rock, 0, -1.4 - 6, 0);
    under.rotation.x = Math.PI;
    this.group.add(under);

    // 垂吊岩塊：放在岩體內側（半徑約為錐面的 0.82 倍），尖端朝下
    for (let i = 0; i < 7; i++) {
      const depth = rand(1.5, 8);                           // 距草地頂面的深度
      const r = 8.6 * ((12 - depth) / 12) * 0.82;           // 該深度的錐面半徑
      const a = (i / 7) * Math.PI * 2 + rand(-0.3, 0.3);
      const h = rand(2.5, 4.5), w = rand(0.8, 1.3);
      const hang = mesh(new THREE.ConeGeometry(w, h, 6), rock,
        Math.cos(a) * r, -1.4 - depth - h / 2, Math.sin(a) * r);
      hang.rotation.x = Math.PI;
      this.group.add(hang);
    }
  }

  buildVegetation() {
    const m = this.mats;
    // 共用幾何體與材質，降低記憶體與 draw call 的成本
    const trunkGeo = new THREE.CylinderGeometry(0.12, 0.18, 1.3, 6);
    const crownGeo = new THREE.IcosahedronGeometry(1.0, 0);
    const bushGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const trunkMat = m.toon(0x8d6e63);
    const sakuraA = m.toon(0xffb7c8, { flatShading: true });
    const sakuraB = m.toon(0xff9cb8, { flatShading: true });
    const bushMat = m.toon(0x5fb86a, { flatShading: true });

    // 櫻花樹（避開中央鐵塔與各景點）
    const trees = [[-7.0, 0.5], [-5.4, 3.4], [1.6, 7.4], [7.2, 0.4], [2.5, -6.4], [-1.2, -7.2]];
    for (const [x, z] of trees) {
      const t = new THREE.Group();
      t.add(mesh(trunkGeo, trunkMat, 0, 0.65, 0));
      t.add(mesh(crownGeo, Math.random() < 0.5 ? sakuraA : sakuraB, 0, 1.9, 0));
      t.position.set(x, 0, z);
      this.group.add(t);
    }
    // 灌木
    for (let i = 0; i < 9; i++) {
      const a = rand(0, Math.PI * 2), r = rand(3.0, 7.5);
      const b = mesh(bushGeo, bushMat, Math.cos(a) * r, 0.25, Math.sin(a) * r);
      b.scale.set(rand(0.8, 1.4), rand(0.5, 0.8), rand(0.8, 1.4));
      this.group.add(b);
    }
  }

  buildLandmarks() {
    const place = (kind, x, z) => {
      const lm = new Landmark(kind, this.mats);
      lm.group.position.set(x, 0, z);
      lm.group.rotation.y = Math.atan2(-x, -z);   // 正面朝向島中心
      this.group.add(lm.group);
      this.landmarks.push(lm);
    };
    place('fuji', -4.6, -4.0);
    place('torii', 4.8, 4.2);
    place('pagoda', 5.7, -2.2);
    place('toro', -2.6, 5.8);
  }

  setGlow(level) {
    for (const lm of this.landmarks) lm.setGlow(level);
    this.tower.setGlow(level);
  }

  update(t) {
    // 上下浮動 + 極輕微搖擺
    this.group.position.y = this.baseY + Math.sin(t * 0.9) * 0.35;
    this.group.rotation.z = Math.sin(t * 0.55) * 0.015;
    this.group.rotation.x = Math.cos(t * 0.41) * 0.01;
    this.tower.update(t);
  }
}

/* ---------------------------------------------------------------------
 * 7. 楓葉粒子系統：InstancedMesh + 物件池
 *
 *  - 只配置一次 InstancedMesh（一次 draw call），容量 LEAF_MAX。
 *  - 每片葉子是池中的一個槽位；落到底部後「回收」到頂端重新生成，
 *    因此執行期間沒有任何 new / dispose，不會累積記憶體。
 *  - 每片葉子的位置由下落速度 + 正弦擺動決定，並帶有持續翻轉的旋轉。
 *  - setCount() 可動態調整啟用數量，供自適應畫質降階使用。
 * ------------------------------------------------------------------- */
function createMapleGeometry() {
  const shape = new THREE.Shape();
  const N = 96;
  for (let i = 0; i <= N; i++) {
    const th = (i / N) * Math.PI * 2;
    // |cos(2.5θ)| 在圓周上形成 5 個尖角，指數越大角越尖、凹口越深
    const lobe = Math.pow(Math.abs(Math.cos(2.5 * th)), 1.8);
    const r = 0.38 + 0.62 * lobe;   // 尖角半徑 1，凹口半徑 0.38
    const x = Math.cos(th) * r * 0.5;
    const y = Math.sin(th) * r * 0.5;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  return new THREE.ShapeGeometry(shape);
}

class MapleLeafSystem {
  constructor(scene, mats, max = LEAF_MAX) {
    this.scene = scene;
    this.max = max;
    this.active = max;
    const geo = createMapleGeometry();
    const mat = new THREE.MeshToonMaterial({
      color: 0xffffff, side: THREE.DoubleSide, gradientMap: mats.gradient,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;   // 實例分布在大範圍內，整體剔除不划算

    // 每片葉子的顏色（配置一次）
    const c = new THREE.Color();
    for (let i = 0; i < max; i++) {
      c.setHex(LEAF_COLORS[Math.floor(Math.random() * LEAF_COLORS.length)]);
      this.mesh.setColorAt(i, c);
    }
    this.mesh.instanceColor.needsUpdate = true;

    // 結構化陣列（SoA）：避免每片葉子一個物件，cache 友善
    this.x0 = new Float32Array(max); this.z0 = new Float32Array(max); this.y = new Float32Array(max);
    this.fall = new Float32Array(max); this.amp = new Float32Array(max);
    this.freq = new Float32Array(max); this.phase = new Float32Array(max);
    this.rx = new Float32Array(max); this.ry = new Float32Array(max); this.rz = new Float32Array(max);
    this.sx = new Float32Array(max); this.sy = new Float32Array(max); this.sz = new Float32Array(max);
    this.scale = new Float32Array(max);

    for (let i = 0; i < max; i++) this.respawn(i, false);
    this.dummy = new THREE.Object3D();
    this.mesh.count = this.active;
    scene.add(this.mesh);
  }

  // 回收／初始化一個槽位。fromTop=true 表示從頂端重新落下
  respawn(i, fromTop) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 24;          // 圓盤內均勻分布
    this.x0[i] = Math.cos(a) * r;
    this.z0[i] = Math.sin(a) * r;
    this.y[i] = fromTop ? rand(22, 28) : rand(-12, 24);
    this.fall[i] = rand(1.0, 1.9);                    // 下落速度
    this.amp[i] = rand(0.6, 1.6);                     // 左右擺動幅度
    this.freq[i] = rand(0.6, 1.4);                    // 擺動頻率
    this.phase[i] = Math.random() * Math.PI * 2;
    this.rx[i] = rand(0, Math.PI * 2);
    this.ry[i] = rand(0, Math.PI * 2);
    this.rz[i] = rand(0, Math.PI * 2);
    this.sx[i] = rand(1.2, 2.8) * (Math.random() < 0.5 ? -1 : 1);   // 翻轉角速度
    this.sy[i] = rand(0.8, 2.2) * (Math.random() < 0.5 ? -1 : 1);
    this.sz[i] = rand(-1.5, 1.5);
    this.scale[i] = rand(0.6, 1.0);
  }

  setCount(n) {
    this.active = clamp(Math.round(n), 0, this.max);
    this.mesh.count = this.active;
  }

  update(dt, t) {
    const d = this.dummy;
    const n = this.active;
    const drift = Math.sin(t * 0.13) * 0.8;            // 緩慢的風向位移
    for (let i = 0; i < n; i++) {
      // 物理：下落 → 觸底回收
      this.y[i] -= this.fall[i] * dt;
      if (this.y[i] < -14) this.respawn(i, true);

      // 擺動：x 依 sin、z 依 cos 做橢圓式飄移，模擬葉片左右搖擺
      const ph = t * this.freq[i] + this.phase[i];
      const swayX = Math.sin(ph) * this.amp[i];
      const swayZ = Math.cos(ph * 0.7) * this.amp[i] * 0.5;
      d.position.set(this.x0[i] + swayX + drift, this.y[i], this.z0[i] + swayZ);

      // 旋轉：角速度積分，形成持續翻轉
      this.rx[i] += this.sx[i] * dt;
      this.ry[i] += this.sy[i] * dt;
      this.rz[i] += this.sz[i] * dt;
      d.rotation.set(this.rx[i], this.ry[i], this.rz[i]);
      d.scale.setScalar(this.scale[i]);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

/* ---------------------------------------------------------------------
 * 8. 相機：OrbitRig
 *
 *  - 滑鼠 / 觸控以 Pointer Events 追蹤水平位移，直接改變 yaw（方位角）。
 *  - 放開後保留慣性：以拖曳瞬間的速度為初速，指數衰減（exp(-k·dt)）。
 *  - 另外有極慢的自動環繞，讓閒置時畫面仍有生命感。
 *  - fit(aspect) 依視窗長寬比計算相機距離，確保島在 320×200 等極端比例下仍完整可見。
 * ------------------------------------------------------------------- */
class OrbitRig {
  constructor(camera, el, target) {
    this.camera = camera;
    this.el = el;
    this.target = target;
    this.yaw = 0.6;
    this.pitch = 0.34;          // 俯角（弧度）
    this.distance = 32;
    this.vel = 0;               // 慣性角速度（rad/s）
    this.dragging = false;
    this.lastX = 0;
    this.lastMoveAt = 0;
    this.sensitivity = 0.009;   // 每像素旋轉弧度
    this.autoSpeed = 0.035;     // 自動環繞（rad/s）

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastMoveAt = performance.now();
      this.vel = 0;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* 某些環境不支援 */ }
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      this.lastX = e.clientX;
      const d = dx * this.sensitivity;
      this.yaw -= d;                               // 向右拖 → 場景跟著右移
      const now = performance.now();
      const ms = now - this.lastMoveAt;
      this.lastMoveAt = now;
      if (ms > 0 && ms < 100) this.vel = clamp(-d / (ms / 1000), -6, 6);
    });
    const end = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      // 若停頓超過 80ms 才放開，視為無慣性
      if (performance.now() - this.lastMoveAt > 80) this.vel = 0;
      el.classList.remove('dragging');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  // 依長寬比計算距離：橫向需容納島寬 11、縱向需容納島高 12.5
  fit(aspect) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const dV = 12.5 / tanV;
    const dH = 11 / (tanV * aspect);
    this.distance = clamp(Math.max(dV, dH), 18, 70);
  }

  // 鍵盤微調：給予一個角速度衝量
  nudge(dir) {
    this.vel = clamp(this.vel + dir * 2.2, -6, 6);
  }

  update(dt) {
    if (!this.dragging) {
      this.yaw += this.vel * dt;
      this.vel *= Math.exp(-dt * 3.2);     // 慣性指數衰減
    }
    this.yaw += this.autoSpeed * dt;       // 閒置自動環繞

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const D = this.distance;
    const cam = this.camera;
    cam.position.set(
      this.target.x + Math.sin(this.yaw) * cp * D,
      this.target.y + sp * D,
      this.target.z + Math.cos(this.yaw) * cp * D
    );
    cam.lookAt(this.target);
  }
}

/* ---------------------------------------------------------------------
 * 9. 環境音效（Web Audio，選用；由使用者點擊後才啟動，符合瀏覽器規範）
 *    風聲：白噪音 → 低通濾波，截止頻率隨時間起伏
 *    白天：五聲音階風鈴，每 2.2~4 秒隨機一顆
 *    夜晚：短促的蟲鳴（高頻三角波脈衝）
 * ------------------------------------------------------------------- */
class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.on = false;
    this.bellTimer = 0;
    this.chirpTimer = 0;
  }

  init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    // 2 秒白噪音循環作為風聲來源
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    src.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    src.start();
    return true;
  }

  // 切換開關；第一次開啟時才建立 AudioContext
  toggle() {
    if (!this.ctx && !this.init()) return false;
    this.on = !this.on;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(this.on ? 0.6 : 0, t, 0.25);   // 柔和淡入淡出
    return this.on;
  }

  update(dt, dayness, nightness) {
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime;
    // 風聲的截止頻率隨時間緩慢起伏，模擬陣風
    const gust = 0.5 + 0.5 * Math.sin(t * 0.37);
    this.windFilter.frequency.setTargetAtTime(350 + gust * 400, t, 0.5);

    this.bellTimer -= dt;
    if (dayness > 0.5 && this.bellTimer <= 0) {
      this.playBell();
      this.bellTimer = rand(2.2, 4.0);
    }
    this.chirpTimer -= dt;
    if (nightness > 0.5 && this.chirpTimer <= 0) {
      this.playChirp();
      this.chirpTimer = rand(0.25, 0.9);
    }
  }

  // 每個音都是一次性節點，結束時主動 disconnect，避免節點累積
  playBell() {
    const ctx = this.ctx, t = ctx.currentTime;
    const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];   // C 大調五聲音階
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = notes[Math.floor(Math.random() * notes.length)];
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 2.3);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
  }

  playChirp() {
    const ctx = this.ctx, t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = rand(3800, 4600);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.03, t + 0.01);
    g.gain.linearRampToValueAtTime(0, t + 0.06);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.08);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
  }

  dispose() {
    if (this.ctx) this.ctx.close();
    this.ctx = null;
  }
}

/* ---------------------------------------------------------------------
 * 10. 效能監控與自適應畫質（PerfGovernor）
 *     每秒計算一次 FPS；若連續低於 42 FPS，依序降階：
 *       1) 像素比限制為 1
 *       2) 楓葉數量降為 60%
 *       3) 像素比降為 0.75
 *     每次降階後冷卻 3 秒，避免來回震盪；啟動後 4 秒不判斷（等待 shader 編譯）。
 * ------------------------------------------------------------------- */
class PerfGovernor {
  constructor(app) {
    this.app = app;
    this.warmup = 4;
    this.cooldown = 0;
    this.acc = 0;
    this.frames = 0;
    this.fps = 60;
    this.level = 0;
  }

  sample(dt) {
    this.frames++;
    this.acc += dt;
    this.warmup -= dt;
    this.cooldown -= dt;
    if (this.acc < 1) return;
    this.fps = this.frames / this.acc;
    this.frames = 0;
    this.acc = 0;
    if (this.warmup > 0 || this.cooldown > 0) return;
    if (this.fps < 42 && this.level < 3) {
      this.level++;
      this.cooldown = 3;
      this.apply();
    }
  }

  apply() {
    const app = this.app;
    if (this.level === 1) app.setPixelRatio(Math.min(app.pixelRatio, 1));
    else if (this.level === 2) app.leaves.setCount(app.leaves.max * 0.6);
    else if (this.level === 3) app.setPixelRatio(0.75);
  }
}

/* ---------------------------------------------------------------------
 * 11. HUD：DOM 文字與按鈕狀態（每 0.25 秒更新一次，不每幀操作 DOM）
 * ------------------------------------------------------------------- */
class HUD {
  constructor(ui) {
    this.ui = ui;
    this.timer = 0;
    this.lastPhase = '';
    this.debugOn = false;
  }

  update(dt, app) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.25;
    const c = app.cycle, ui = this.ui;

    if (c.phaseName !== this.lastPhase) {
      this.lastPhase = c.phaseName;
      ui.phase.textContent = c.phaseName;
      ui.phaseIcon.textContent = PHASE_ICON[c.phaseName];
    }
    ui.clock.textContent = `${c.paused ? '⏸ ' : ''}${c.e.toFixed(1)}/${CYCLE_SECONDS}`;

    if (this.debugOn) {
      const info = app.renderer.info.render;
      ui.debug.textContent = [
        `FPS    ${app.gov.fps.toFixed(0)}`,
        `楓葉   ${app.leaves.active}`,
        `繪製   ${info.calls} calls`,
        `三角   ${(info.triangles / 1000).toFixed(1)}k`,
        `像素比 ${app.pixelRatio.toFixed(2)}`,
        `燈光   ${Math.round(c.lightsOn * 100)}%`,
      ].join('\n');
    }
  }
}

/* ---------------------------------------------------------------------
 * 12. App：組裝場景與主迴圈
 * ------------------------------------------------------------------- */
class App {
  constructor(canvas, ui) {
    this.canvas = canvas;
    this.ui = ui;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xe3f6ff, 40, 150);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);

    this.mats = new Materials();

    // 光源：環境光 + 定向光（太陽/月亮）+ 點光源（鐵塔，夜晚亮起）
    this.ambient = new THREE.AmbientLight(0xffffff, 0.9);
    this.scene.add(this.ambient);
    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.1);
    this.scene.add(this.dirLight);
    this.pointLight = new THREE.PointLight(0xffb36b, 0, 40, 1.4);
    this.pointLight.position.set(0, 9, 0);   // 島的局部座標，跟著浮動

    this.env = new SkyEnvironment(this.scene, this.mats);
    this.island = new Island(this.mats);
    this.island.group.add(this.pointLight);
    this.scene.add(this.island.group);
    this.leaves = new MapleLeafSystem(this.scene, this.mats, LEAF_MAX);

    this.rig = new OrbitRig(this.camera, canvas, new THREE.Vector3(0, 0.5, 0));
    this.cycle = new DayNightCycle({
      scene: this.scene, env: this.env, island: this.island,
      ambient: this.ambient, dirLight: this.dirLight, pointLight: this.pointLight,
    });
    this.audio = new AmbientAudio();
    this.hud = new HUD(ui);
    this.gov = new PerfGovernor(this);

    this.time = 0;
    this.last = null;
    this.raf = 0;
    this.running = false;
    this.speedIdx = SPEEDS.indexOf(1);
    this.frame = this.frame.bind(this);
    this.onResize = this.onResize.bind(this);

    this.bindUI();
    window.addEventListener('resize', this.onResize);
    this.onResize();
  }

  bindUI() {
    const ui = this.ui;
    ui.speedBtn.addEventListener('click', () => this.setSpeedIndex((this.speedIdx + 1) % SPEEDS.length));
    ui.pauseBtn.addEventListener('click', () => this.togglePause());
    ui.soundBtn.addEventListener('click', () => this.toggleSound());
    ui.debugBtn.addEventListener('click', () => this.toggleDebug());
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.setSpeedIndex(this.speedIdx);
  }

  setSpeedIndex(i) {
    this.speedIdx = clamp(i, 0, SPEEDS.length - 1);
    this.cycle.speed = SPEEDS[this.speedIdx];
    this.ui.speedBtn.textContent = `×${SPEEDS[this.speedIdx]}`;
  }

  togglePause() {
    this.cycle.paused = !this.cycle.paused;
    this.ui.pauseBtn.textContent = this.cycle.paused ? '▶' : '⏸';
    this.ui.pauseBtn.setAttribute('aria-pressed', String(this.cycle.paused));
  }

  toggleSound() {
    const on = this.audio.toggle();
    this.ui.soundBtn.textContent = on ? '🔊' : '🔈';
    this.ui.soundBtn.setAttribute('aria-pressed', String(on));
  }

  toggleDebug() {
    const el = this.ui.debug;
    el.hidden = !el.hidden;
    this.hud.debugOn = !el.hidden;
    this.ui.debugBtn.setAttribute('aria-pressed', String(!el.hidden));
  }

  onKey(e) {
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        // 若焦點在按鈕上，Space 會再次觸發 click，先移除焦點避免重複切換
        if (e.target instanceof HTMLButtonElement) e.target.blur();
        this.togglePause();
        break;
      case 'Equal': case 'NumpadAdd':
        this.setSpeedIndex(this.speedIdx + 1);
        break;
      case 'Minus': case 'NumpadSubtract':
        this.setSpeedIndex(this.speedIdx - 1);
        break;
      case 'ArrowLeft': this.rig.nudge(-1); break;
      case 'ArrowRight': this.rig.nudge(1); break;
      case 'KeyM': this.toggleSound(); break;
      case 'KeyD': this.toggleDebug(); break;
      default: break;
    }
  }

  setPixelRatio(pr) {
    this.pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.onResize();
  }

  onResize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);   // CSS 負責尺寸（100%），這裡只設定繪製緩衝
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rig.fit(w / h);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = null;
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  // 主迴圈：requestAnimationFrame + deltaTime（上限 0.1 秒，防止分頁切換後的時間跳躍）
  frame(ts) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = this.last === null ? 0 : (ts - this.last) / 1000;
    this.last = ts;
    dt = clamp(dt, 0, 0.1);
    this.time += dt;

    this.cycle.update(dt);
    this.island.update(this.time);
    this.leaves.update(dt, this.time);
    this.env.update(dt);
    this.rig.update(dt);
    this.audio.update(dt, this.cycle.dayness, this.cycle.nightness);

    this.renderer.render(this.scene, this.camera);

    this.gov.sample(dt);
    this.hud.update(dt, this);
  }

  dispose() {
    this.stop();
    window.removeEventListener('resize', this.onResize);
    this.leaves.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}

/* ---------------------------------------------------------------------
 * 13. 啟動
 * ------------------------------------------------------------------- */
function showFallback(msg) {
  const el = $('#fallback');
  if (el) {
    el.textContent = msg;
    el.hidden = false;
  }
}

function boot() {
  if (typeof THREE === 'undefined') {
    showFallback('Three.js 載入失敗，請確認網路可連到 CDN。');
    return;
  }
  const canvas = document.getElementById('scene');
  const ui = {
    phase: $('#phase'),
    phaseIcon: $('#phaseIcon'),
    clock: $('#clock'),
    debug: $('#debug'),
    debugBtn: $('#debugBtn'),
    pauseBtn: $('#pauseBtn'),
    speedBtn: $('#speedBtn'),
    soundBtn: $('#soundBtn'),
  };

  let app;
  try {
    app = new App(canvas, ui);
  } catch (err) {
    console.error(err);
    showFallback('無法啟動 WebGL，請確認瀏覽器已啟用硬體加速。');
    return;
  }

  // WebGL context 遺失時暫停迴圈，還原後重新啟動
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); app.stop(); }, false);
  canvas.addEventListener('webglcontextrestored', () => app.start(), false);
  window.addEventListener('pagehide', () => app.dispose());

  // 操作提示列的顯示由 style.css 的 media query 控制（大視窗才顯示）
  app.start();
}

boot();
