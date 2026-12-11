/* ============================================================
 * 東京浮島 — Floating Tokyo Island with Maple Leaves
 * 原生 HTML + CSS + Three.js (r152, UMD / classic script)
 *
 * 模組結構（皆為 class）：
 *   ToonPalette     — 共用卡通材質工廠（MeshToonMaterial + 階梯 gradientMap）
 *   OrbitRig        — 自行實作的拖曳旋轉 / 滾輪縮放 / 雙指縮放相機控制
 *   DayNightCycle   — 15 秒日夜循環：關鍵影格插值 + 自動燈光開關
 *   Island          — 浮空島（草地、岩層、楓樹、底部漂浮碎岩）
 *   TokyoTower      — 東京鐵塔（幾何體組合 + 夜間自發光與點光源）
 *   Landmarks       — 鳥居 / 迷你富士山 / 三重塔 / 石燈籠
 *   MapleLeafSystem — InstancedMesh 楓葉粒子池（固定池、循環回收）
 *   CloudSystem     — 環繞漂浮的卡通雲
 *   App             — 組裝、主迴圈（rAF + deltaTime）、HUD、resize
 * ============================================================ */
'use strict';
/* global THREE */

// ------------------------------------------------------------
// 全域設定
// ------------------------------------------------------------
const CONFIG = {
  CYCLE_SECONDS: 15,       // 一次完整日夜輪轉的秒數（需求：15s）
  LEAF_COUNT: 420,         // 楓葉粒子池大小（固定，不動態配置）
  LEAF_KILL_Y: -9,         // 楓葉落到此高度即回收重生
  CAMERA_MIN_R: 14,
  CAMERA_MAX_R: 55,
  MAX_DT: 0.05,            // deltaTime 上限（切回分頁時避免大跳動）
  SHADOW_SIZE: 1024,
};

// ------------------------------------------------------------
// 小工具
// ------------------------------------------------------------
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// smoothstep：平滑過渡的核心曲線（0→1，頭尾斜率為 0）
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);

// ============================================================
// ToonPalette — 卡通材質工廠
// MeshToonMaterial 搭配 3~4 階的 gradientMap，形成硬邊「賽璐珞」光影。
// 所有材質集中建立並快取，避免重複配置 GPU 資源。
// ============================================================
class ToonPalette {
  constructor() {
    this.gradient = ToonPalette.makeGradient(4);
    this.cache = new Map();
  }
  // 產生 N 階灰階貼圖：toon shader 取樣後把連續光照量化成色階
  static makeGradient(steps) {
    const data = new Uint8Array(steps * 4);
    for (let i = 0; i < steps; i++) {
      const v = Math.round(90 + (i / (steps - 1)) * 165); // 90..255，暗部不死黑
      data[i * 4 + 0] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, steps, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
  }
  get(hex, opts = {}) {
    const key = hex + JSON.stringify(opts);
    if (this.cache.has(key)) return this.cache.get(key);
    const mat = new THREE.MeshToonMaterial(Object.assign({
      color: hex,
      gradientMap: this.gradient,
    }, opts));
    this.cache.set(key, mat);
    return mat;
  }
}

// ============================================================
// OrbitRig — 自行實作的軌道相機控制
// 原理：以球座標 (radius, theta, phi) 繞著 target 運行。
//   - Pointer 拖曳 → 改變目標 theta / phi
//   - 滾輪 / 雙指捏合 → 改變目標 radius
//   - 每影格以指數阻尼趨近目標值（與影格率無關的平滑）
//   - 閒置 4 秒後緩慢自動旋轉，讓 gallery 預覽也有動態
// ============================================================
class OrbitRig {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3(0, 3.5, 0);

    this.theta = 0.6;  this.thetaT = 0.6;     // 水平角（目前值 / 目標值）
    this.phi = 1.12;   this.phiT = 1.12;      // 垂直角
    this.radius = 30;  this.radiusT = 30;

    this.pointers = new Map();                 // 追蹤多點觸控
    this.pinchDist = 0;
    this.idleTime = 99;                        // 閒置計時（自動旋轉用）

    dom.addEventListener('pointerdown', (e) => this.onDown(e));
    dom.addEventListener('pointermove', (e) => this.onMove(e));
    dom.addEventListener('pointerup', (e) => this.onUp(e));
    dom.addEventListener('pointercancel', (e) => this.onUp(e));
    dom.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
  }

  onDown(e) {
    this.dom.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    this.dom.classList.add('dragging');
    this.idleTime = 0;
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.idleTime = 0;
    if (this.pointers.size === 1) {
      // 單指 / 滑鼠拖曳：水平 → theta、垂直 → phi
      const k = 5 / Math.max(300, this.dom.clientHeight); // 以畫面高度正規化靈敏度
      this.thetaT -= (e.clientX - p.x) * k;
      this.phiT = clamp(this.phiT - (e.clientY - p.y) * k, 0.25, 1.5);
    }
    p.x = e.clientX; p.y = e.clientY;
    if (this.pointers.size === 2) {
      // 雙指捏合縮放
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDist > 0) {
        this.radiusT = clamp(this.radiusT * (this.pinchDist / d),
          CONFIG.CAMERA_MIN_R, CONFIG.CAMERA_MAX_R);
      }
      this.pinchDist = d;
    }
  }

  onUp(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.dom.classList.remove('dragging');
    this.pinchDist = 0;
  }

  onWheel(e) {
    e.preventDefault();
    this.idleTime = 0;
    // 指數縮放：每 120 單位滾輪 ≈ 12% 距離變化
    this.radiusT = clamp(this.radiusT * Math.exp(e.deltaY * 0.001),
      CONFIG.CAMERA_MIN_R, CONFIG.CAMERA_MAX_R);
  }

  update(dt) {
    this.idleTime += dt;
    if (this.idleTime > 4) this.thetaT += 0.07 * dt; // 閒置自動環繞

    // 指數阻尼：k = 1 - e^(-速度·dt)，任何影格率下皆平滑收斂
    const k = 1 - Math.exp(-9 * dt);
    this.theta += (this.thetaT - this.theta) * k;
    this.phi += (this.phiT - this.phi) * k;
    this.radius += (this.radiusT - this.radius) * k;

    const sp = Math.sin(this.phi), cp = Math.cos(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * sp * Math.sin(this.theta),
      this.target.y + this.radius * cp,
      this.target.z + this.radius * sp * Math.cos(this.theta)
    );
    this.camera.lookAt(this.target);
  }
}

// ============================================================
// DayNightCycle — 日夜循環系統
//
// 時間控制：
//   t = (elapsed / CYCLE_SECONDS) mod 1   →  0 白天、0.25 黃昏、0.5 夜晚、0.75 黎明
//
// 過渡邏輯：
//   所有視覺參數（天空上/下色、霧色、主光顏色/強度、半球光、星星透明度、
//   曝光）都定義在 4 個關鍵影格上；每影格找出目前所在區段，
//   以 smoothstep 緩動插值 → 顏色與強度全部自然漸變，無跳變。
//
// 燈光自動開關：
//   lightFactor = smoothstep(0.19→0.26 漸亮) × (1 - smoothstep(0.66→0.73 漸暗))
//   即「黃昏開始亮燈、黎明前熄燈」，鐵塔/燈籠/塔窗的自發光與點光源
//   皆乘上此係數。
//
// 太陽 / 月亮：
//   沿半徑 R 的大圓運行，角度 = t·2π（太陽在 t=0 位於天頂，月亮相位差 π）。
//   主定向光跟隨「較高的那一個」天體，夜晚自然轉為冷色月光。
// ============================================================
class DayNightCycle {
  constructor(scene, palette) {
    this.scene = scene;
    this.time = CONFIG.CYCLE_SECONDS * 0.08; // 從接近正午開始，第一印象最好
    this.speed = 1;
    this.paused = false;
    this.lightFactor = 0;

    // ---- 關鍵影格（t、天空上色、天空下色、霧、主光色、主光強度、
    //      半球光天/地色、半球光強度、星星透明度、曝光）----
    this.keys = [
      { t: 0.00, top: 0x4fb4f7, bot: 0xcdeffd, fog: 0xbfe3f2, sun: 0xfff2cc, sunI: 1.35,
        hemiS: 0xbfe8ff, hemiG: 0x89a06b, hemiI: 0.85, stars: 0.0, exp: 1.12 },
      { t: 0.25, top: 0x45336e, bot: 0xff9e63, fog: 0xe09a78, sun: 0xff7b3d, sunI: 0.95,
        hemiS: 0x8f6fae, hemiG: 0x6b5a52, hemiI: 0.55, stars: 0.18, exp: 1.05 },
      { t: 0.50, top: 0x060c24, bot: 0x1b2b5a, fog: 0x141d3c, sun: 0x8fb4ff, sunI: 0.38,
        hemiS: 0x2a3a6e, hemiG: 0x1a2238, hemiI: 0.42, stars: 1.0, exp: 1.0 },
      { t: 0.75, top: 0x7c6ab8, bot: 0xffc9a3, fog: 0xd9a9a6, sun: 0xffb07a, sunI: 0.85,
        hemiS: 0xb58ca8, hemiG: 0x6e5f62, hemiI: 0.55, stars: 0.2, exp: 1.05 },
    ];
    // 預先轉成 THREE.Color，插值時零配置
    for (const k of this.keys) {
      for (const c of ['top', 'bot', 'fog', 'sun', 'hemiS', 'hemiG']) {
        k[c] = new THREE.Color(k[c]);
      }
    }
    this._c = { top: new THREE.Color(), bot: new THREE.Color(), fog: new THREE.Color(),
                sun: new THREE.Color(), hemiS: new THREE.Color(), hemiG: new THREE.Color() };

    // ---- 天空穹頂：自訂 shader 畫出上下漸層 ----
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x4fb4f7) },
      bottomColor: { value: new THREE.Color(0xcdeffd) },
    };
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 topColor; uniform vec3 bottomColor;
        varying vec3 vWorld;
        void main() {
          float h = normalize(vWorld + vec3(0.0, 24.0, 0.0)).y;
          gl_FragColor = vec4(mix(bottomColor, topColor, pow(max(h, 0.0), 0.75)), 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(220, 24, 12), skyMat);
    scene.add(this.sky);

    // ---- 霧 ----
    scene.fog = new THREE.Fog(0xbfe3f2, 45, 190);

    // ---- 光源 ----
    this.hemi = new THREE.HemisphereLight(0xbfe8ff, 0x89a06b, 0.85);
    scene.add(this.hemi);

    this.dir = new THREE.DirectionalLight(0xfff2cc, 1.35);
    this.dir.castShadow = true;
    this.dir.shadow.mapSize.set(CONFIG.SHADOW_SIZE, CONFIG.SHADOW_SIZE);
    const sc = this.dir.shadow.camera;
    sc.left = -18; sc.right = 18; sc.top = 20; sc.bottom = -14;
    sc.near = 5; sc.far = 90;
    sc.updateProjectionMatrix();
    this.dir.shadow.bias = -0.002;
    scene.add(this.dir);
    scene.add(this.dir.target);

    // ---- 太陽 / 月亮（純視覺球體，不參與打光計算） ----
    this.sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(5, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xffe9a8, fog: false }));
    this.moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(3.4, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xe8f0ff, fog: false }));
    // 月亮上的「環形山」小圓點，增添卡通感
    const crater = palette.get(0xc3d0ea);
    [[1.2, 0.8, 2.9, 0.7], [-1.0, -0.6, 3.0, 0.5], [0.2, -1.4, 2.9, 0.4]].forEach(([x, y, z, s]) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(s, 10, 8), crater);
      m.position.set(x, y, z);
      this.moonMesh.add(m);
    });
    scene.add(this.sunMesh, this.moonMesh);

    // ---- 星空（夜間淡入） ----
    const starPos = new Float32Array(400 * 3);
    for (let i = 0; i < 400; i++) {
      // 均勻灑在上半球
      const a = Math.random() * Math.PI * 2;
      const y = Math.random() * 0.85 + 0.12;
      const r = Math.sqrt(1 - y * y);
      starPos[i * 3 + 0] = Math.cos(a) * r * 200;
      starPos[i * 3 + 1] = y * 200;
      starPos[i * 3 + 2] = Math.sin(a) * r * 200;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 2.2, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    scene.add(this.stars);

    // 夜間會發光的登錄項目：{ material, color(THREE.Color), max } 或點光源
    this.glowMats = [];
    this.glowLights = [];
  }

  registerGlowMaterial(material, hex, max = 1) {
    this.glowMats.push({ material, color: new THREE.Color(hex), max });
  }
  registerGlowLight(light, maxIntensity) {
    light.userData.maxI = maxIntensity;
    this.glowLights.push(light);
  }

  get t() {
    return ((this.time / CONFIG.CYCLE_SECONDS) % 1 + 1) % 1;
  }

  // 目前階段名稱（HUD 顯示用）
  phaseLabel() {
    const t = this.t;
    if (t < 0.17 || t >= 0.92) return '☀️ 白天';
    if (t < 0.33) return '🌇 黃昏';
    if (t < 0.67) return '🌙 夜晚';
    if (t < 0.83) return '🌅 黎明';
    return '☀️ 白天';
  }

  // 關鍵影格插值：找到 t 所在的區段，以 smoothstep 緩動混合兩端影格
  sample(t) {
    const keys = this.keys, n = keys.length;
    let i = n - 1;
    for (let k = 0; k < n; k++) if (t >= keys[k].t) i = k;
    const a = keys[i], b = keys[(i + 1) % n];
    const span = ((i + 1 === n ? 1 : b.t) - a.t);
    const u = smoothstep(0, 1, (t - a.t) / span);
    const c = this._c;
    c.top.lerpColors(a.top, b.top, u);
    c.bot.lerpColors(a.bot, b.bot, u);
    c.fog.lerpColors(a.fog, b.fog, u);
    c.sun.lerpColors(a.sun, b.sun, u);
    c.hemiS.lerpColors(a.hemiS, b.hemiS, u);
    c.hemiG.lerpColors(a.hemiG, b.hemiG, u);
    return {
      colors: c,
      sunI: lerp(a.sunI, b.sunI, u),
      hemiI: lerp(a.hemiI, b.hemiI, u),
      stars: lerp(a.stars, b.stars, u),
      exp: lerp(a.exp, b.exp, u),
    };
  }

  update(dt, renderer) {
    if (!this.paused) this.time += dt * this.speed;
    const t = this.t;
    const s = this.sample(t);

    // 天空 / 霧 / 光源顏色與強度：全部由插值結果驅動（平滑漸變）
    this.skyUniforms.topColor.value.copy(s.colors.top);
    this.skyUniforms.bottomColor.value.copy(s.colors.bot);
    this.scene.fog.color.copy(s.colors.fog);
    this.hemi.color.copy(s.colors.hemiS);
    this.hemi.groundColor.copy(s.colors.hemiG);
    this.hemi.intensity = s.hemiI;
    this.dir.color.copy(s.colors.sun);
    this.dir.intensity = s.sunI;
    this.starMat.opacity = s.stars;
    renderer.toneMappingExposure = s.exp;

    // 太陽 / 月亮沿大圓運行；t=0 太陽在天頂，月亮相位差半圈
    const ang = t * Math.PI * 2;
    const R = 130;
    const sunY = Math.cos(ang);
    this.sunMesh.position.set(Math.sin(ang) * R * 0.8, sunY * R, -R * 0.35);
    this.moonMesh.position.set(-Math.sin(ang) * R * 0.8, -sunY * R * 0.9, -R * 0.3);
    // 主定向光跟隨較高的天體（白天=太陽、夜晚=月亮）
    const lead = sunY > -0.08 ? this.sunMesh.position : this.moonMesh.position;
    this.dir.position.copy(lead).multiplyScalar(40 / R);
    this.dir.target.position.set(0, 0, 0);

    // ---- 燈光自動開關（關鍵演算法）----
    // 黃昏開始 (t≈0.19) 平滑亮起，黎明前 (t≈0.66) 平滑熄滅
    const f = smoothstep(0.19, 0.26, t) * (1 - smoothstep(0.66, 0.73, t));
    this.lightFactor = f;
    for (const g of this.glowMats) {
      g.material.emissive.copy(g.color).multiplyScalar(f * g.max);
    }
    for (const l of this.glowLights) {
      l.intensity = l.userData.maxI * f;
      l.visible = f > 0.01; // 熄滅時整盞關閉，省掉光照計算
    }
  }
}

// ============================================================
// Island — 浮空島
// ============================================================
class Island {
  constructor(palette, cycle) {
    this.group = new THREE.Group();
    const g = this.group;

    // 草地頂層（低多邊形圓盤，flatShading 強化卡通感）
    const grass = new THREE.Mesh(
      new THREE.CylinderGeometry(10.2, 10.8, 1.3, 11, 1),
      palette.get(0x7ec850, { flatShading: true }));
    grass.position.y = -0.65;
    grass.receiveShadow = true;
    g.add(grass);

    // 泥土層 → 收尖的岩石底部
    const dirt = new THREE.Mesh(
      new THREE.CylinderGeometry(10.8, 3.2, 5.5, 11, 1),
      palette.get(0x8a5a3b, { flatShading: true }));
    dirt.position.y = -4.05;
    g.add(dirt);
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(3.2, 3.6, 11),
      palette.get(0x6e462e, { flatShading: true }));
    tip.rotation.x = Math.PI;
    tip.position.y = -8.6;
    g.add(tip);

    // 中央淺色廣場（襯托鐵塔）
    const plaza = new THREE.Mesh(
      new THREE.CylinderGeometry(4.2, 4.4, 0.25, 10),
      palette.get(0xeadcab, { flatShading: true }));
    plaza.position.y = 0.1;
    plaza.receiveShadow = true;
    g.add(plaza);

    // 島緣灰岩
    const rockMat = palette.get(0x9aa3ad, { flatShading: true });
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + rand(-0.2, 0.2);
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rand(0.5, 1.0), 0), rockMat);
      rock.position.set(Math.cos(a) * rand(8.6, 9.8), rand(0.1, 0.4), Math.sin(a) * rand(8.6, 9.8));
      rock.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      rock.castShadow = true;
      g.add(rock);
    }

    // 楓樹：圓柱樹幹 + 2~3 顆紅橙色樹冠球
    const trunkMat = palette.get(0x7a4a2e, { flatShading: true });
    const crownColors = [0xd8352f, 0xe8641f, 0xf2a541];
    const treeSpots = [
      [7.2, -4.2], [-7.6, -2.0], [2.8, -7.8], [-3.4, 7.6], [8.0, 3.2], [-6.2, 5.0],
    ];
    for (const [x, z] of treeSpots) {
      const tree = new THREE.Group();
      const h = rand(1.4, 2.0);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, h, 6), trunkMat);
      trunk.position.y = h / 2;
      trunk.castShadow = true;
      tree.add(trunk);
      const blobs = 2 + (Math.random() > 0.5 ? 1 : 0);
      for (let b = 0; b < blobs; b++) {
        const r = rand(0.7, 1.1);
        const crown = new THREE.Mesh(
          new THREE.IcosahedronGeometry(r, 0),
          palette.get(crownColors[(Math.random() * 3) | 0], { flatShading: true }));
        crown.position.set(rand(-0.4, 0.4), h + rand(0.2, 0.9), rand(-0.4, 0.4));
        crown.castShadow = true;
        tree.add(crown);
      }
      tree.position.set(x, 0, z);
      g.add(tree);
    }

    // 草叢小圓錐
    const tuftMat = palette.get(0x5fae3e, { flatShading: true });
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, r = rand(4.8, 9.2);
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(rand(0.15, 0.3), rand(0.3, 0.6), 5), tuftMat);
      tuft.position.set(Math.cos(a) * r, 0.2, Math.sin(a) * r);
      g.add(tuft);
    }

    // 島底下的漂浮碎岩（各自不同相位的上下漂浮）
    this.debris = [];
    for (let i = 0; i < 4; i++) {
      const d = new THREE.Mesh(new THREE.DodecahedronGeometry(rand(0.5, 1.1), 0), rockMat);
      const a = Math.random() * Math.PI * 2;
      d.userData = {
        baseY: rand(-11, -7),
        phase: Math.random() * Math.PI * 2,
        spin: rand(0.1, 0.4),
      };
      d.position.set(Math.cos(a) * rand(3, 8), d.userData.baseY, Math.sin(a) * rand(3, 8));
      this.debris.push(d);
      g.add(d);
    }
  }

  // 島體浮動：主 sin 緩慢起伏 + 極小的側傾搖擺
  update(time) {
    this.group.position.y = Math.sin(time * 0.5) * 0.45;
    this.group.rotation.z = Math.sin(time * 0.33) * 0.012;
    this.group.rotation.x = Math.cos(time * 0.41) * 0.01;
    for (const d of this.debris) {
      d.position.y = d.userData.baseY + Math.sin(time * 0.7 + d.userData.phase) * 0.6;
      d.rotation.y += d.userData.spin * 0.016;
    }
  }
}

// ============================================================
// TokyoTower — 東京鐵塔
// 以 4 段 radialSegments=4 的圓柱（旋轉 45° 呈方塔身）堆疊出
// 塔身收分輪廓，加上兩層白色觀景台、天線與夜間燈光。
// ============================================================
class TokyoTower {
  constructor(palette, cycle) {
    this.group = new THREE.Group();
    const g = this.group;

    // 鐵塔紅（國際橘）— 夜間會轉為暖橘自發光
    const red = new THREE.MeshToonMaterial({
      color: 0xeb5a30, gradientMap: palette.gradient, flatShading: true,
    });
    const white = new THREE.MeshToonMaterial({
      color: 0xfdf6ec, gradientMap: palette.gradient, flatShading: true,
    });
    cycle.registerGlowMaterial(red, 0xff8a3c, 0.85);
    cycle.registerGlowMaterial(white, 0xffd9a0, 0.5);

    const seg = (rTop, rBot, h, y) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, 4, 1), red);
      m.rotation.y = Math.PI / 4;
      m.position.y = y;
      m.castShadow = true;
      g.add(m);
      return m;
    };

    // 四隻外張塔腳
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.34, 3.0, 0.34), red);
      leg.position.set(Math.cos(a) * 1.75, 1.3, Math.sin(a) * 1.75);
      // 向塔心傾斜
      leg.rotation.z = Math.cos(a) * 0.3;
      leg.rotation.x = -Math.sin(a) * 0.3;
      leg.castShadow = true;
      g.add(leg);
    }
    // 塔腳之間的拱形橫樑
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, 0.22), red);
      beam.position.set(Math.cos(a) * 1.35, 2.1, Math.sin(a) * 1.35);
      beam.rotation.y = -a + Math.PI / 2;
      g.add(beam);
    }

    seg(1.05, 2.1, 2.6, 3.8);          // 下段塔身
    // 大觀景台（白）
    const deck1 = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.85, 2.7), white);
    deck1.position.y = 5.5; deck1.castShadow = true; g.add(deck1);
    seg(0.55, 1.0, 3.3, 7.6);          // 中段塔身
    // 特別展望台（白）
    const deck2 = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.65, 1.45), white);
    deck2.position.y = 9.55; deck2.castShadow = true; g.add(deck2);
    seg(0.22, 0.5, 1.6, 10.7);         // 上段塔身

    // 天線 + 頂端航空警示燈（夜間閃爍）
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 2.4, 6), white);
    antenna.position.y = 12.6;
    g.add(antenna);
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3344 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), this.beaconMat);
    beacon.position.y = 13.9;
    g.add(beacon);

    // 夜間點燈：塔身中段一盞暖色點光源
    this.lamp = new THREE.PointLight(0xffb46e, 0, 34, 1.8);
    this.lamp.position.y = 6.5;
    g.add(this.lamp);
    cycle.registerGlowLight(this.lamp, 1.6);

    this.cycle = cycle;
  }

  update(time) {
    // 航空警示燈：夜間紅色慢閃（亮度隨 lightFactor 啟用）
    const blink = 0.35 + 0.65 * (Math.sin(time * 4) * 0.5 + 0.5);
    const f = this.cycle.lightFactor;
    this.beaconMat.color.setRGB(0.55 + 0.45 * blink * f, 0.1 + 0.08 * f, 0.15);
  }
}

// ============================================================
// Landmarks — 日本特色景點：鳥居、迷你富士山、三重塔、石燈籠
// ============================================================
class Landmarks {
  constructor(palette, cycle) {
    this.group = new THREE.Group();
    const g = this.group;

    // ---------- 鳥居 ----------
    const torii = new THREE.Group();
    const vermil = palette.get(0xd9372a, { flatShading: true });
    const black = palette.get(0x343038, { flatShading: true });
    for (const sx of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 2.3, 8), vermil);
      pillar.position.set(sx * 1.05, 1.15, 0);
      pillar.castShadow = true;
      torii.add(pillar);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.22, 8), black);
      base.position.set(sx * 1.05, 0.11, 0);
      torii.add(base);
    }
    // 笠木（頂部橫樑，兩端微翹以斜切模擬）
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.26, 0.42), black);
    kasagi.position.y = 2.42;
    torii.add(kasagi);
    const shimaki = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.2, 0.34), vermil);
    shimaki.position.y = 2.2;
    torii.add(shimaki);
    // 貫（下橫樑）與中央札
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.17, 0.26), vermil);
    nuki.position.y = 1.62;
    torii.add(nuki);
    const fuda = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5, 0.1), palette.get(0xf5ead0));
    fuda.position.y = 1.95;
    torii.add(fuda);
    torii.position.set(5.8, 0.2, 3.4);
    torii.rotation.y = -0.7;
    g.add(torii);

    // ---------- 迷你富士山 ----------
    const fuji = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.ConeGeometry(3.0, 3.6, 10),
      palette.get(0x5d6f9e, { flatShading: true }));
    body.position.y = 1.8;
    body.castShadow = true;
    fuji.add(body);
    // 雪帽：縮小的白色圓錐罩在山頂
    const snow = new THREE.Mesh(
      new THREE.ConeGeometry(1.35, 1.7, 10),
      palette.get(0xffffff, { flatShading: true }));
    snow.position.y = 2.78;
    fuji.add(snow);
    fuji.position.set(-5.9, 0.1, -4.2);
    g.add(fuji);

    // ---------- 三重塔（五重塔簡化版） ----------
    const pagoda = new THREE.Group();
    const wall = palette.get(0xf3e6cf, { flatShading: true });
    const roofMat = new THREE.MeshToonMaterial({
      color: 0xb8352c, gradientMap: palette.gradient, flatShading: true,
    });
    const windowMat = new THREE.MeshToonMaterial({
      color: 0x5a4632, gradientMap: palette.gradient,
    });
    cycle.registerGlowMaterial(windowMat, 0xffc766, 1.2); // 夜間窗戶透出暖光
    let y = 0;
    for (let tier = 0; tier < 3; tier++) {
      const w = 1.5 - tier * 0.33;
      const bodyT = new THREE.Mesh(new THREE.BoxGeometry(w, 0.8, w), wall);
      bodyT.position.y = y + 0.4;
      bodyT.castShadow = true;
      pagoda.add(bodyT);
      // 每層四面小窗
      for (let f = 0; f < 4; f++) {
        const a = (f / 4) * Math.PI * 2;
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.05), windowMat);
        win.position.set(Math.cos(a) * (w / 2 + 0.01), y + 0.42, Math.sin(a) * (w / 2 + 0.01));
        win.rotation.y = -a + Math.PI / 2;
        pagoda.add(win);
      }
      // 方錐屋簷（radialSegments=4 → 四角飛簷）
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 1.1, 0.55, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.position.y = y + 1.05;
      roof.castShadow = true;
      pagoda.add(roof);
      y += 1.12;
    }
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.9, 6),
      palette.get(0xd8b24a));
    spire.position.y = y + 0.4;
    pagoda.add(spire);
    pagoda.position.set(-4.4, 0.2, 4.8);
    pagoda.rotation.y = 0.5;
    g.add(pagoda);

    // ---------- 石燈籠 ×2（夜間亮燈 + 小點光源） ----------
    const stone = palette.get(0xb0b6bd, { flatShading: true });
    const spots = [[4.2, -3.6, 0.9], [7.0, 0.6, -0.4]];
    for (const [x, z, ry] of spots) {
      const lan = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.5, 6), stone);
      base.position.y = 0.25;
      lan.add(base);
      const lightMat = new THREE.MeshToonMaterial({
        color: 0xf7edd8, gradientMap: palette.gradient,
      });
      cycle.registerGlowMaterial(lightMat, 0xffc766, 1.4);
      const chamber = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.4, 0.42), lightMat);
      chamber.position.y = 0.72;
      lan.add(chamber);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.34, 4), stone);
      cap.rotation.y = Math.PI / 4;
      cap.position.y = 1.1;
      lan.add(cap);
      const pt = new THREE.PointLight(0xffc766, 0, 7, 2);
      pt.position.y = 0.75;
      lan.add(pt);
      cycle.registerGlowLight(pt, 0.9);
      lan.position.set(x, 0.1, z);
      lan.rotation.y = ry;
      g.add(lan);
    }
  }
}

// ============================================================
// MapleLeafSystem — 楓葉粒子系統
//
// 效能策略：
//   1. 一顆 InstancedMesh 承載全部楓葉 → 整個系統只有 1 個 draw call
//   2. 固定大小「物件池」：粒子資料存在 TypedArray 結構裡，
//      葉子落出範圍（y < KILL_Y）即在原槽位重生，零 GC 配置
//   3. 每影格僅更新矩陣（複用同一個 dummy Object3D），不建立新物件
//
// 粒子物理（關鍵演算法）：
//   y        -= fallSpeed · dt                        （終端速度下墜）
//   x,z       = 錨點 + sin(time·freq + phase)·amp      （左右擺動，模擬空氣阻力）
//   錨點 x   += wind · dt                             （全域風場緩慢漂移）
//   rotation += spin · dt（三軸各異）                  （翻滾旋轉）
// ============================================================
class MapleLeafSystem {
  constructor(palette) {
    this.count = CONFIG.LEAF_COUNT;

    // --- 楓葉外形：以 Shape 畫出簡化五裂楓葉輪廓（右半 + 鏡像左半） ---
    const half = [
      [0.00, 0.62], [0.14, 0.34], [0.40, 0.46], [0.30, 0.20], [0.58, 0.18],
      [0.38, -0.02], [0.46, -0.26], [0.18, -0.16], [0.08, -0.46], [0.03, -0.40],
    ];
    const shape = new THREE.Shape();
    shape.moveTo(half[0][0], half[0][1]);
    for (let i = 1; i < half.length; i++) shape.lineTo(half[i][0], half[i][1]);
    shape.lineTo(0.015, -0.62); // 葉柄
    shape.lineTo(-0.015, -0.62);
    for (let i = half.length - 1; i >= 1; i--) shape.lineTo(-half[i][0], half[i][1]);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.scale(0.5, 0.5, 0.5);

    const mat = new THREE.MeshToonMaterial({
      gradientMap: palette.gradient,
      side: THREE.DoubleSide,
      color: 0xffffff, // 實際顏色由 per-instance color 決定
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // 粒子散佈範圍大，避免整體被剔除

    // --- 粒子狀態（Structure of Arrays，緊湊且快取友善） ---
    const n = this.count;
    this.ax = new Float32Array(n);   // 擺動錨點 x
    this.az = new Float32Array(n);   // 擺動錨點 z
    this.py = new Float32Array(n);   // 高度
    this.fall = new Float32Array(n); // 下墜速度
    this.amp = new Float32Array(n);  // 擺動幅度
    this.freq = new Float32Array(n); // 擺動頻率
    this.phase = new Float32Array(n);
    this.rx = new Float32Array(n); this.ry = new Float32Array(n); this.rz = new Float32Array(n);
    this.sx = new Float32Array(n); this.sy = new Float32Array(n); this.sz = new Float32Array(n); // 三軸轉速
    this.scale = new Float32Array(n);

    // 秋色調色盤：深紅 / 橘紅 / 橙 / 金黃
    const colors = [0xc92f1f, 0xe05a2b, 0xf0821e, 0xf2a93b, 0xd8452c];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.respawn(i, true);
      c.setHex(colors[(Math.random() * colors.length) | 0]);
      // 些微明度抖動，避免色塊感
      c.offsetHSL(0, 0, rand(-0.05, 0.07));
      this.mesh.setColorAt(i, c);
    }
    this.mesh.instanceColor.needsUpdate = true;

    this.dummy = new THREE.Object3D(); // 複用的矩陣組裝器
    this.wind = 0;
  }

  // 物件池回收：在原本的槽位重設粒子狀態（不新建任何物件）
  respawn(i, scatterY) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 13;
    this.ax[i] = Math.cos(a) * r;
    this.az[i] = Math.sin(a) * r;
    // 初始化時整個高度範圍都灑滿；之後重生只從頂部落下
    this.py[i] = scatterY ? rand(CONFIG.LEAF_KILL_Y, 17) : rand(14, 18);
    this.fall[i] = rand(1.1, 2.3);
    this.amp[i] = rand(0.4, 1.5);
    this.freq[i] = rand(0.8, 2.0);
    this.phase[i] = Math.random() * Math.PI * 2;
    this.rx[i] = rand(0, Math.PI * 2);
    this.ry[i] = rand(0, Math.PI * 2);
    this.rz[i] = rand(0, Math.PI * 2);
    this.sx[i] = rand(-2.5, 2.5);
    this.sy[i] = rand(-2.0, 2.0);
    this.sz[i] = rand(-2.5, 2.5);
    this.scale[i] = rand(0.55, 1.1);
  }

  update(dt, time) {
    // 全域風場：緩慢變向的水平風
    this.wind = Math.sin(time * 0.13) * 0.55;
    const d = this.dummy;
    for (let i = 0; i < this.count; i++) {
      this.py[i] -= this.fall[i] * dt;              // 下墜
      this.ax[i] += this.wind * dt;                 // 風漂移
      if (this.py[i] < CONFIG.LEAF_KILL_Y || Math.abs(this.ax[i]) > 18) {
        this.respawn(i, false);                     // 回收 → 重生
      }
      this.rx[i] += this.sx[i] * dt;                // 翻滾
      this.ry[i] += this.sy[i] * dt;
      this.rz[i] += this.sz[i] * dt;

      const sway = Math.sin(time * this.freq[i] + this.phase[i]) * this.amp[i];
      d.position.set(this.ax[i] + sway, this.py[i], this.az[i] + sway * 0.45);
      d.rotation.set(this.rx[i], this.ry[i], this.rz[i]);
      d.scale.setScalar(this.scale[i]);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ============================================================
// CloudSystem — 繞島漂浮的卡通雲（球體群組）
// ============================================================
class CloudSystem {
  constructor(palette) {
    this.group = new THREE.Group();
    this.clouds = [];
    const mat = new THREE.MeshToonMaterial({
      color: 0xffffff, gradientMap: palette.gradient,
      transparent: true, opacity: 0.92,
    });
    for (let i = 0; i < 6; i++) {
      const cloud = new THREE.Group();
      const puffs = 3 + ((Math.random() * 3) | 0);
      for (let p = 0; p < puffs; p++) {
        const r = rand(0.8, 1.7);
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat);
        puff.position.set(p * rand(0.9, 1.3) - puffs * 0.55, rand(-0.25, 0.25), rand(-0.5, 0.5));
        puff.scale.y = 0.62; // 壓扁 → 卡通雲的蓬鬆感
        cloud.add(puff);
      }
      cloud.userData = {
        angle: Math.random() * Math.PI * 2,
        radius: rand(17, 30),
        height: rand(2, 12),
        speed: rand(0.02, 0.05) * (Math.random() > 0.5 ? 1 : -1),
        bobPhase: Math.random() * Math.PI * 2,
      };
      this.clouds.push(cloud);
      this.group.add(cloud);
    }
  }

  update(dt, time) {
    for (const c of this.clouds) {
      const u = c.userData;
      u.angle += u.speed * dt;
      c.position.set(
        Math.cos(u.angle) * u.radius,
        u.height + Math.sin(time * 0.4 + u.bobPhase) * 0.5,
        Math.sin(u.angle) * u.radius);
      c.rotation.y = -u.angle;
    }
  }
}

// ============================================================
// App — 組裝與主迴圈
// ============================================================
class App {
  constructor() {
    const canvas = document.getElementById('scene');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      46, window.innerWidth / window.innerHeight, 0.1, 500);

    const palette = new ToonPalette();
    this.cycle = new DayNightCycle(this.scene, palette);
    this.rig = new OrbitRig(this.camera, canvas);

    // 世界根節點（含島與島上一切 → 一起浮動）
    this.island = new Island(palette, this.cycle);
    this.tower = new TokyoTower(palette, this.cycle);
    this.landmarks = new Landmarks(palette, this.cycle);
    this.island.group.add(this.tower.group, this.landmarks.group);
    this.scene.add(this.island.group);

    this.leaves = new MapleLeafSystem(palette);
    this.scene.add(this.leaves.mesh);

    this.clouds = new CloudSystem(palette);
    this.scene.add(this.clouds.group);

    // ---- HUD ----
    this.ui = {
      chip: document.getElementById('phase-chip'),
      stats: document.getElementById('stats'),
      fps: document.getElementById('stat-fps'),
      leafStat: document.getElementById('stat-leaves'),
      pause: document.getElementById('btn-pause'),
      speed: document.getElementById('btn-speed'),
      statsBtn: document.getElementById('btn-stats'),
      hint: document.getElementById('hint'),
    };
    this.ui.leafStat.textContent = `🍁 ${CONFIG.LEAF_COUNT}`;
    this.speedSteps = [1, 2, 4];
    this.speedIdx = 0;
    this.bindUI();

    // ---- FPS 計 ----
    this.fpsFrames = 0;
    this.fpsTime = 0;

    this.clock = new THREE.Clock();
    this.elapsed = 0;

    window.addEventListener('resize', () => this.onResize());
    this.onResize();

    // 操作提示 5 秒後淡出
    setTimeout(() => this.ui.hint.classList.add('fade'), 5000);
    setTimeout(() => this.ui.hint.remove(), 7000);

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  bindUI() {
    const togglePause = () => {
      this.cycle.paused = !this.cycle.paused;
      this.ui.pause.textContent = this.cycle.paused ? '▶' : '⏸';
      this.ui.pause.classList.toggle('active', this.cycle.paused);
    };
    const cycleSpeed = () => {
      this.speedIdx = (this.speedIdx + 1) % this.speedSteps.length;
      this.cycle.speed = this.speedSteps[this.speedIdx];
      this.ui.speed.textContent = `${this.cycle.speed}×`;
      this.ui.speed.classList.toggle('active', this.cycle.speed !== 1);
    };
    const toggleStats = () => {
      this.ui.stats.hidden = !this.ui.stats.hidden;
      this.ui.statsBtn.classList.toggle('active', !this.ui.stats.hidden);
    };
    this.ui.pause.addEventListener('click', togglePause);
    this.ui.speed.addEventListener('click', cycleSpeed);
    this.ui.statsBtn.addEventListener('click', toggleStats);

    // 鍵盤快捷鍵：Space 暫停、F 速度、S 統計、1/2/3 直接指定速度
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); togglePause(); }
      else if (e.key === 'f' || e.key === 'F') cycleSpeed();
      else if (e.key === 's' || e.key === 'S') toggleStats();
      else if (e.key >= '1' && e.key <= '3') {
        this.speedIdx = e.key.charCodeAt(0) - 49;
        this.cycle.speed = this.speedSteps[this.speedIdx];
        this.ui.speed.textContent = `${this.cycle.speed}×`;
        this.ui.speed.classList.toggle('active', this.cycle.speed !== 1);
      }
    });
  }

  onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    // 極小嵌入時稍微拉遠初始視角，確保鐵塔完整入鏡
    if (h < 260 && this.rig.radiusT < 33) this.rig.radiusT = 33;
  }

  loop() {
    requestAnimationFrame(this.loop);
    // deltaTime 驅動所有動畫；上限 MAX_DT 防止分頁切回時大跳動
    const dt = Math.min(this.clock.getDelta(), CONFIG.MAX_DT);
    this.elapsed += dt;

    this.rig.update(dt);
    this.cycle.update(dt, this.renderer);
    this.island.update(this.elapsed);
    this.tower.update(this.elapsed);
    this.leaves.update(dt, this.elapsed);
    this.clouds.update(dt, this.elapsed);

    // HUD：階段文字（每影格字串比對成本可忽略）
    const label = this.cycle.phaseLabel();
    if (this.ui.chip.textContent !== label) this.ui.chip.textContent = label;

    // FPS：每 0.5 秒更新一次，避免 DOM 抖動
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      if (!this.ui.stats.hidden) {
        this.ui.fps.textContent = `FPS ${Math.round(this.fpsFrames / this.fpsTime)}`;
      }
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    this.renderer.render(this.scene, this.camera);
  }
}

// 啟動
if (typeof THREE === 'undefined') {
  document.body.insertAdjacentHTML('beforeend',
    '<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;text-align:center;padding:16px;">無法載入 Three.js（CDN 連線失敗）。<br>請確認網路連線後重新整理。</div>');
} else {
  new App();
}
