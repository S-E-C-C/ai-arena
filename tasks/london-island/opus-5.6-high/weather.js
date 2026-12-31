'use strict';
/* ------------------------------------------------------------------
 * weather.js — 四季循環與天氣粒子
 *
 * SeasonCycle    季節權重 w[4]（總和恆為 1）→ 混合出當下的環境參數
 * ParticlePool   緊密排列的物件池：容量固定、swap-remove 回收、零配置
 * FlutterSystem  楓葉 / 花瓣（InstancedMesh，擺盪 + 翻轉 + 落地停留）
 * SnowSystem     雪花；DrizzleSystem 春雨；MoteSystem 夏季花粉與螢火蟲
 * MistField      貼地霧團（頂點著色器 billboard）
 * WeatherSystem  統籌以上
 * ---------------------------------------------------------------- */

/** 每季 22.5 秒 = 1.5 天：換季會輪流落在白天與夜晚，且每季至少看得到一次完整日夜 */
const SEASON_LENGTH = 22.5;
const SEASON_FADE = 5;      // 自動換季的過渡秒數
const SEASON_FADE_FAST = 2; // 手動切換的過渡秒數

const SEASONS = [
  { key: 'spring', name: '春', full: '春霧', color: '#ee7fa5',
    grassA: '#97d977', grassB: '#74c46c', leafA: '#ffc0d5', leafB: '#ff9cc0', leafC: '#b4e08a', dotA: '#fff6fb', dotB: '#ffd94f',
    skyTint: '#d8ece6', sunTint: '#fff3e2', skyAmount: 0.42, sunMul: 0.84, hemiMul: 1.08, fogNear: 46, fogFar: 128,
    mist: 1, snow: 0, dots: 0.32, leaf: 1, sunRays: 0.25, rainbow: 1, leaves: 0, petals: 1, flakes: 0, rain: 1, motes: 0, wind: 0.6 },
  { key: 'summer', name: '夏', full: '盛夏', color: '#f0a51e',
    grassA: '#8fd03f', grassB: '#66b437', leafA: '#4aa84a', leafB: '#6fc04c', leafC: '#a3d44c', dotA: '#ffe45c', dotB: '#ff8f6b',
    skyTint: '#35a8ff', sunTint: '#ffe0a0', skyAmount: 0.16, sunMul: 1.16, hemiMul: 1.0, fogNear: 80, fogFar: 240,
    mist: 0, snow: 0, dots: 0.12, leaf: 1, sunRays: 1, rainbow: 0, leaves: 0, petals: 0, flakes: 0, rain: 0, motes: 1, wind: 0.25 },
  { key: 'autumn', name: '秋', full: '金秋', color: '#dd5a22',
    grassA: '#d8bf58', grassB: '#b8a04a', leafA: '#ee6a28', leafB: '#f7a52c', leafC: '#cf3b2e', dotA: '#ec6a2a', dotB: '#f7bb3a',
    skyTint: '#ffcf8e', sunTint: '#ffdcae', skyAmount: 0.34, sunMul: 1.0, hemiMul: 0.98, fogNear: 62, fogFar: 185,
    mist: 0.16, snow: 0, dots: 0.62, leaf: 1, sunRays: 0.2, rainbow: 0, leaves: 1, petals: 0, flakes: 0, rain: 0, motes: 0, wind: 1.1 },
  { key: 'winter', name: '冬', full: '寒冬', color: '#4c86d8',
    grassA: '#a9bfa6', grassB: '#93ad9c', leafA: '#c99a5a', leafB: '#b98a50', leafC: '#a87848', dotA: '#ffffff', dotB: '#e8f2ff',
    skyTint: '#ccdcf0', sunTint: '#e6eeff', skyAmount: 0.5, sunMul: 0.78, hemiMul: 1.04, fogNear: 50, fogFar: 150,
    mist: 0.24, snow: 1, dots: 0, leaf: 0, sunRays: 0, rainbow: 0, leaves: 0, petals: 0, flakes: 1, rain: 0, motes: 0, wind: 0.8 },
];

class SeasonCycle {
  constructor() {
    this.index = 0;
    this.elapsed = 0;
    this.running = true;
    this.w = new Float32Array([1, 0, 0, 0]);
    this.from = this.w.slice();
    this.fade = 1; this.fadeLen = 1;
    this.env = {};
    this.colorKeys = Object.keys(SEASONS[0]).filter((k) => k !== 'color' && /^#/.test(SEASONS[0][k]));
    this.numKeys = Object.keys(SEASONS[0]).filter((k) => typeof SEASONS[0][k] === 'number');
    this.table = SEASONS.map((s) => Object.fromEntries(this.colorKeys.map((k) => [k, new THREE.Color(s[k])])));
    this.colorKeys.forEach((k) => { this.env[k] = new THREE.Color(); });
    this.mix();
  }

  /**
   * 切換季節：從「目前的權重」漸變到目標季節的 one-hot 權重。
   * 因為起點是當下權重，連續快速點擊也不會跳色。
   */
  go(index, seconds = SEASON_FADE_FAST) {
    this.index = MathX.mod(index, 4);
    this.from.set(this.w);
    this.fade = 0; this.fadeLen = seconds; this.elapsed = 0;
  }
  snap(index) { this.go(index); this.fade = 1; this.w.fill(0); this.w[this.index] = 1; this.mix(); }

  update(dt) {
    if (this.running) {
      this.elapsed += dt;
      if (this.elapsed >= SEASON_LENGTH) this.go(this.index + 1, SEASON_FADE);
    }
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeLen);
      const k = MathX.smooth(0, 1, this.fade);
      for (let i = 0; i < 4; i++) this.w[i] = MathX.lerp(this.from[i], i === this.index ? 1 : 0, k);
      this.mix();
    }
  }

  /** 依權重混合所有參數，寫入固定的 env 物件 */
  mix() {
    const { env, w } = this;
    for (const k of this.numKeys) { env[k] = 0; for (let i = 0; i < 4; i++) env[k] += SEASONS[i][k] * w[i]; }
    for (const k of this.colorKeys) {
      const c = env[k].setRGB(0, 0, 0);
      for (let i = 0; i < 4; i++) { const s = this.table[i][k]; c.r += s.r * w[i]; c.g += s.g * w[i]; c.b += s.b * w[i]; }
    }
  }
  get progress() { return MathX.clamp(this.elapsed / SEASON_LENGTH); }
}

/* ------------------------------------------------------------------
 * ParticlePool — Structure of Arrays 物件池
 * 存活粒子永遠佔據 [0, active)，回收時以最後一個補位（O(1)），
 * 因此繪製只需設定 count / drawRange，過程中不產生任何垃圾。
 * ---------------------------------------------------------------- */
class ParticlePool {
  constructor(max, fields) {
    this.max = max;
    this.active = 0;
    this.names = ['x', 'y', 'z', 'age', 'life', 'seed', ...fields];
    for (const f of this.names) this[f] = new Float32Array(max);
  }
  spawn() { return this.active < this.max ? this.active++ : -1; }
  recycle(i) {
    const last = --this.active;
    if (i !== last) for (const f of this.names) this[f][i] = this[f][last];
  }
  /** 出生漸入、死亡漸出 */
  fadeOf(i) { return MathX.clamp(this.age[i] / 0.7) * MathX.clamp((this.life[i] - this.age[i]) / 0.8); }

  /**
   * 讓存活數量追隨目標：不足時分批補充（約 2 秒補滿，不會瞬間爆量），
   * 過多時隨機挑幾顆提早進入淡出，天氣便會自然「轉小」。
   */
  regulate(target, dt, init) {
    let need = target - this.active;
    if (need > 0) {
      need = Math.min(need, Math.ceil((this.max * dt) / 2));
      while (need-- > 0) { const i = this.spawn(); if (i < 0) break; this.age[i] = 0; this.seed[i] = Math.random(); init(i); }
    } else if (need < 0) {
      let cut = Math.min(-need, Math.ceil((this.max * dt) / 1.5));
      while (cut-- > 0) { const i = Math.floor(Math.random() * this.active); this.life[i] = Math.min(this.life[i], this.age[i] + 0.8); }
    }
  }
}

/** 隨機散佈於島嶼上方的圓柱體內 */
function scatter(pool, i, radius, yMin, yMax) {
  const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * radius;
  pool.x[i] = Math.cos(a) * r; pool.z[i] = Math.sin(a) * r * 0.9;
  pool.y[i] = MathX.lerp(yMin, yMax, Math.random());
}

/* ------------------------------------------------------------------ */
class FlutterSystem {
  constructor(lib, { max, geometry, colors, fall, sway, size, ground }) {
    Object.assign(this, { max, fall, sway, size, ground });
    this.pool = new ParticlePool(max, ['vy', 'phase', 'spin', 'roll', 'tone', 'rest', 'scale']);
    this.palette = colors.map((c) => new THREE.Color(c));
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.MeshToonMaterial({ gradientMap: lib.gradientMap, side: THREE.DoubleSide }), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this._m = new THREE.Matrix4(); this._e = new THREE.Euler(); this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
    this.init = (i) => {
      const p = this.pool;
      // 初次進場時散佈在整個高度，之後從上方補充
      scatter(p, i, 27, this.fresh ? -4 : 13, 24);
      p.life[i] = 40; p.rest[i] = 0;
      p.vy[i] = this.fall * (0.75 + Math.random() * 0.5);
      p.phase[i] = Math.random() * TAU; p.spin[i] = (Math.random() - 0.5) * 3.2; p.roll[i] = Math.random() * TAU;
      p.tone[i] = Math.floor(Math.random() * this.palette.length); p.scale[i] = this.size * (0.75 + Math.random() * 0.55);
    };
  }

  /**
   * 落葉物理（簡化的紙片飄落模型）：
   *   擺盪 θ = sin(phase)，左右位移速度 ∝ cos(phase)，
   *   葉面傾斜越大 → 升力越大 → 下落越慢，因此呈「之」字形飄落；
   *   同時繞自身法線旋轉 (spin)。落在島面會停留數秒再淡出回收。
   */
  update(dt, time, amount, wind) {
    const p = this.pool;
    this.fresh = p.active < this.max * 0.35;
    p.regulate(Math.round(this.max * amount), dt, this.init);
    const gust = wind * (0.8 + 0.6 * Math.sin(time * 0.5) + 0.3 * Math.sin(time * 1.7));
    for (let i = p.active - 1; i >= 0; i--) {
      p.age[i] += dt;
      if (p.age[i] >= p.life[i] || p.y[i] < -15) { p.recycle(i); continue; }
      if (p.rest[i] > 0) continue; // 已落地，等待淡出
      p.phase[i] += dt * (1.9 + p.seed[i] * 1.3);
      const slide = Math.cos(p.phase[i]);
      const lift = 0.45 + 0.75 * Math.abs(slide); // 擺到側面時減速
      const dir = p.seed[i] * TAU;
      p.x[i] += (Math.cos(dir) * slide * this.sway + gust) * dt;
      p.z[i] += (Math.sin(dir) * slide * this.sway + gust * 0.25) * dt;
      p.y[i] -= p.vy[i] * lift * dt;
      p.roll[i] += p.spin[i] * dt;
      if (p.x[i] > 30) p.x[i] -= 58; // 被風吹出範圍 → 從上風處補回
      const g = this.ground(p.x[i], p.z[i]);
      if (g !== null && p.y[i] < g + 0.05 && p.y[i] > g - 0.8) {
        p.y[i] = g + 0.05; p.rest[i] = 1;
        p.life[i] = Math.min(p.life[i], p.age[i] + 2.2 + p.seed[i] * 2.5);
      }
    }
    this.write();
  }

  write() {
    const p = this.pool, col = this.mesh.instanceColor.array;
    for (let i = 0; i < p.active; i++) {
      const flat = p.rest[i] > 0;
      const tilt = flat ? 0.08 : Math.sin(p.phase[i]) * 1.05;
      this._e.set(-Math.PI / 2 + tilt, flat ? 0 : Math.cos(p.phase[i] * 0.7) * 0.7, p.roll[i]);
      this._m.compose(this._p.set(p.x[i], p.y[i], p.z[i]), this._q.setFromEuler(this._e), this._s.setScalar(p.scale[i] * p.fadeOf(i) + 1e-4));
      this.mesh.setMatrixAt(i, this._m);
      const c = this.palette[p.tone[i]];
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    this.mesh.count = p.active;
    this.mesh.visible = p.active > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }
}

/** 由極座標輪廓（自中心扇形展開）建立葉片，中肋微微下凹增加立體感 */
function leafGeometry(outline) {
  const pos = [], n = outline.length;
  for (let i = 0; i < n; i++) {
    const a = outline[i], b = outline[(i + 1) % n];
    pos.push(0, 0, -0.08, a[0], a[1], Math.abs(a[0]) * 0.18, b[0], b[1], Math.abs(b[0]) * 0.18);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}
const MAPLE_HALF = [[0.0, 1.0], [0.13, 0.66], [0.30, 0.74], [0.24, 0.42], [0.55, 0.62], [0.60, 0.44], [0.96, 0.34], [0.72, 0.12], [0.80, -0.06], [0.42, -0.14], [0.50, -0.42], [0.20, -0.32], [0.04, -0.36], [0.05, -0.85]];
const MAPLE = [...MAPLE_HALF.map(([x, y]) => [-x, y]).reverse(), ...MAPLE_HALF.slice(1)].reverse();
const PETAL = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * TAU; return [Math.cos(a) * 0.55, Math.sin(a) * 0.8 - (i === 2 || i === 3 ? 0.12 : 0)]; });

/* ------------------------------------------------------------------ */
/** 以 THREE.Points 繪製的粒子（雪、花粉、螢火蟲）共用基底 */
class PointSystem {
  constructor(lib, max, fields, { additive = false, fragment }) {
    this.max = max;
    this.pool = new ParticlePool(max, ['size', ...fields]);
    this.pos = new Float32Array(max * 3); this.info = new Float32Array(max * 3);
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aInfo = new THREE.BufferAttribute(this.info, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos); geo.setAttribute('aInfo', this.aInfo);
    this.u = { uColor: { value: new THREE.Color(1, 1, 1) }, uPixels: lib.uniforms.uPixels, uTime: lib.uniforms.uTime };
    this.mesh = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */`
        attribute vec3 aInfo; uniform float uPixels, uTime; varying float vA, vSeed;
        void main(){
          vA = aInfo.y; vSeed = aInfo.z; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv; gl_PointSize = max(1.5, aInfo.x * uPixels / -mv.z);
        }`,
      fragmentShader: `uniform vec3 uColor; uniform float uTime; varying float vA, vSeed;\nvoid main(){ vec2 p = (gl_PointCoord - 0.5) * 2.0; float r = length(p);\n${fragment}\n#include <colorspace_fragment>\n}`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }
  write(alphaOf) {
    const p = this.pool;
    for (let i = 0, j = 0; i < p.active; i++, j += 3) {
      this.pos[j] = p.x[i]; this.pos[j + 1] = p.y[i]; this.pos[j + 2] = p.z[i];
      this.info[j] = p.size[i]; this.info[j + 1] = alphaOf ? alphaOf(i) : p.fadeOf(i); this.info[j + 2] = p.seed[i];
    }
    this.mesh.geometry.setDrawRange(0, p.active);
    this.mesh.visible = p.active > 0;
    this.aPos.needsUpdate = this.aInfo.needsUpdate = true;
  }
}

class SnowSystem extends PointSystem {
  constructor(lib, max, ground) {
    super(lib, max, ['vy', 'phase'], {
      fragment: /* glsl */`
        float a = smoothstep(1.0, 0.55, r) * 0.95;
        if (vSeed > 0.72) { // 部分雪花繪成六角冰晶
          float t = atan(p.y, p.x) + uTime * (vSeed - 0.86) * 6.0, s = abs(fract(t / 6.2831853 * 6.0) - 0.5) * 2.0;
          a = smoothstep(0.30, 0.18, (1.0 - s) * r) * smoothstep(1.0, 0.92, r);
          a = max(a, smoothstep(0.36, 0.28, r));
        }
        gl_FragColor = vec4(uColor, a * vA);`,
    });
    this.ground = ground;
    this.init = (i) => {
      const p = this.pool, big = p.seed[i] > 0.72;
      scatter(p, i, 31, this.fresh ? -12 : 20, 26);
      p.life[i] = 60; p.phase[i] = Math.random() * TAU;
      p.size[i] = big ? 0.42 + Math.random() * 0.3 : 0.2 + Math.random() * 0.2;
      p.vy[i] = 1.5 + p.size[i] * 2.6 + Math.random() * 0.6; // 大片落得快，形成前後層次
    };
  }
  /** 雪花：等速下落 + 兩個頻率疊加的渦旋漂移 + 陣風 */
  update(dt, time, amount, wind) {
    const p = this.pool;
    this.fresh = p.active < this.max * 0.6;
    p.regulate(Math.round(this.max * amount), dt, this.init);
    const gust = wind * (1.0 + 0.9 * Math.sin(time * 0.42));
    for (let i = p.active - 1; i >= 0; i--) {
      p.age[i] += dt;
      const ph = p.phase[i];
      p.x[i] += (Math.sin(time * 1.1 + ph) * 0.7 + Math.sin(time * 0.43 + ph * 2.0) * 0.5 + gust) * dt;
      p.z[i] += (Math.cos(time * 0.9 + ph) * 0.6) * dt;
      p.y[i] -= p.vy[i] * dt;
      if (p.x[i] > 33) p.x[i] -= 64;
      const g = this.ground(p.x[i], p.z[i]);
      if (p.age[i] >= p.life[i] || p.y[i] < -16 || (g !== null && p.y[i] < g && p.y[i] > g - 0.8)) p.recycle(i);
    }
    this.write();
  }
}

class MoteSystem extends PointSystem {
  constructor(lib, max) {
    super(lib, max, ['phase'], { additive: true, fragment: 'gl_FragColor = vec4(uColor * (pow(max(0.0, 1.0 - r), 2.0) + smoothstep(0.35, 0.2, r)) * vA, 1.0);' });
    this.day = new THREE.Color('#ffd98a').multiplyScalar(0.55); this.night = new THREE.Color('#c8ff5a');
    this.init = (i) => {
      const p = this.pool;
      scatter(p, i, 21, 0.6, 6);
      p.life[i] = 5 + Math.random() * 6; p.phase[i] = Math.random() * TAU; p.size[i] = 0.3 + Math.random() * 0.4;
    };
  }
  /** 白天是金色花粉、夜晚是一明一滅的螢火蟲 */
  update(dt, time, amount, daylight) {
    const p = this.pool, out = this.fade || (this.fade = (i) => p.fadeOf(i) * (this.d + (1 - this.d) * Math.max(0, Math.sin(this.time * 2.2 + p.phase[i] * 5))));
    this.d = daylight; this.time = time;
    p.regulate(Math.round(this.max * amount), dt, this.init);
    for (let i = p.active - 1; i >= 0; i--) {
      p.age[i] += dt;
      if (p.age[i] >= p.life[i]) { p.recycle(i); continue; }
      const ph = p.phase[i];
      p.x[i] += Math.sin(time * 0.7 + ph) * 0.6 * dt; p.z[i] += Math.cos(time * 0.6 + ph * 1.7) * 0.6 * dt;
      p.y[i] += (Math.sin(time * 1.1 + ph * 3.0) * 0.45 + 0.12) * dt;
    }
    this.u.uColor.value.lerpColors(this.night, this.day, daylight);
    this.write(out);
  }
}

/** 春季細雨：LineSegments，透明度低，只留下濕潤感而不遮景 */
class DrizzleSystem {
  constructor(lib, max, ground) {
    this.max = max; this.ground = ground;
    this.pool = new ParticlePool(max, ['vy']);
    this.pos = new Float32Array(max * 6); this.alpha = new Float32Array(max * 2);
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos); geo.setAttribute('aAlpha', this.aAlpha);
    this.u = { uColor: { value: new THREE.Color() } };
    this.mesh = new THREE.LineSegments(geo, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: 'attribute float aAlpha; varying float vA; void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA);\n#include <colorspace_fragment>\n}',
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    this.init = (i) => { scatter(this.pool, i, 29, this.fresh ? -8 : 18, 25); this.pool.life[i] = 20; this.pool.vy[i] = 13 + Math.random() * 6; };
  }
  update(dt, amount, color) {
    const p = this.pool, slant = 0.12;
    this.fresh = p.active < this.max * 0.6;
    p.regulate(Math.round(this.max * amount), dt, this.init);
    this.u.uColor.value.copy(color);
    for (let i = p.active - 1; i >= 0; i--) {
      p.age[i] += dt; p.y[i] -= p.vy[i] * dt; p.x[i] += p.vy[i] * slant * dt;
      const g = this.ground(p.x[i], p.z[i]);
      if (p.age[i] >= p.life[i] || p.y[i] < -14 || (g !== null && p.y[i] < g && p.y[i] > g - 1.5)) p.recycle(i);
    }
    for (let i = 0; i < p.active; i++) {
      const j = i * 6, len = p.vy[i] * 0.05, a = p.fadeOf(i) * 0.38;
      this.pos[j] = p.x[i]; this.pos[j + 1] = p.y[i]; this.pos[j + 2] = p.z[i];
      this.pos[j + 3] = p.x[i] - len * slant; this.pos[j + 4] = p.y[i] + len; this.pos[j + 5] = p.z[i];
      this.alpha[i * 2] = a; this.alpha[i * 2 + 1] = 0;
    }
    this.mesh.geometry.setDrawRange(0, p.active * 2);
    this.mesh.visible = p.active > 0;
    this.aPos.needsUpdate = this.aAlpha.needsUpdate = true;
  }
}

/** 霧團：位置與飄移全在頂點著色器中計算 */
class MistField {
  constructor(lib) {
    const n = 34, geo = new THREE.PlaneGeometry(1, 1), info = new Float32Array(n * 4), rng = createRng(99);
    for (let i = 0; i < n; i++) info.set([rng() * TAU, 13 + rng() * 17, -4.2 + rng() * 5.2, 8 + rng() * 9], i * 4);
    geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
    this.u = Object.assign({ uAmount: { value: 0 } }, lib.uniforms);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false,
      vertexShader: /* glsl */`
        attribute vec4 aInfo; uniform float uTime; varying vec2 vP; varying float vS;
        void main(){
          float a = aInfo.x + uTime * (0.02 + 0.02 * fract(aInfo.x * 7.0));
          vec3 c = vec3(cos(a) * aInfo.y, aInfo.z + sin(uTime * 0.3 + aInfo.x * 5.0) * 0.6, sin(a) * aInfo.y * 0.88);
          vec4 mv = viewMatrix * vec4(c, 1.0);
          mv.xy += position.xy * vec2(aInfo.w, aInfo.w * 0.42);
          vP = position.xy * 2.0; vS = aInfo.x; gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        uniform float uAmount; varying vec2 vP; varying float vS;
        void main(){
          float r = length(vP), n = ldnNoise(vP * 1.8 + vec2(vS * 9.0 + uTime * 0.12, vS));
          float a = smoothstep(1.0, 0.15, r + (n - 0.5) * 0.55) * smoothstep(1.0, 0.75, r);
          gl_FragColor = vec4(uMistColor, a * 0.24 * uAmount);
          #include <colorspace_fragment>
        }`,
    }), n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) this.mesh.setMatrixAt(i, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4;
  }
  update(amount) { this.u.uAmount.value = amount; this.mesh.visible = amount > 0.01; }
}

/* ------------------------------------------------------------------ */
class WeatherSystem {
  constructor(lib, scene, island) {
    this.lib = lib;
    this.island = island;
    this.cycle = new SeasonCycle();
    // 預先烘焙地面高度圖，粒子落地判定只需一次查表
    const ground = this.bakeGround(island);
    this.leaves = new FlutterSystem(lib, { max: 380, geometry: leafGeometry(MAPLE), ground, fall: 1.75, sway: 1.9, size: 0.5,
      colors: ['#e8501f', '#f58a1f', '#ffb52e', '#c92f2a', '#dd6a2a'] });
    this.petals = new FlutterSystem(lib, { max: 130, geometry: leafGeometry(PETAL), ground, fall: 1.1, sway: 1.5, size: 0.26, colors: ['#ffd0e0', '#ffb3cd', '#fff0f5'] });
    this.snow = new SnowSystem(lib, 1500, ground);
    this.rain = new DrizzleSystem(lib, 340, ground);
    this.motes = new MoteSystem(lib, 90);
    this.mist = new MistField(lib);
    scene.add(this.leaves.mesh, this.petals.mesh, this.snow.mesh, this.rain.mesh, this.motes.mesh, this.mist.mesh);
    this._c = new THREE.Color();
  }

  bakeGround(island) {
    const N = 128, S = 60, map = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N - 0.5) * S, z = ((j + 0.5) / N - 0.5) * S;
      map[j * N + i] = islandFrac(x, z) > 0.98 ? NaN : island.river.distance(x, z) < 0 ? LAYOUT.waterY : island.height(x, z);
    }
    return (x, z) => {
      const i = Math.floor((x / S + 0.5) * N), j = Math.floor((z / S + 0.5) * N);
      if (i < 0 || j < 0 || i >= N || j >= N) return null;
      const h = map[j * N + i];
      return h !== h ? null : h + island.group.position.y;
    };
  }

  get env() { return this.cycle.env; }
  get particleCount() {
    return this.leaves.pool.active + this.petals.pool.active + this.snow.pool.active + this.rain.pool.active + this.motes.pool.active;
  }

  update(dt, rawDt, time, daylight) {
    this.cycle.update(rawDt);
    const e = this.env, U = this.lib.uniforms;
    // 雪在權重過半後才開始堆積、融雪則提早，讓「先飄雪、後積雪」
    U.uSnow.value = MathX.smooth(0.25, 1, e.snow);
    U.uDots.value = e.dots;
    U.uGrassA.value.copy(e.grassA); U.uGrassB.value.copy(e.grassB);
    U.uLeafA.value.copy(e.leafA); U.uLeafB.value.copy(e.leafB); U.uLeafC.value.copy(e.leafC);
    U.uDotA.value.copy(e.dotA); U.uDotB.value.copy(e.dotB);
    this.island.setLeafScale(e.leaf);

    this.leaves.update(dt, time, e.leaves, e.wind);
    this.petals.update(dt, time, e.petals, e.wind);
    const lit = 0.55 + 0.45 * daylight;
    this.snow.u.uColor.value.setRGB(0.92 * lit, 0.96 * lit, 1.0 * lit);
    this.snow.update(dt, time, e.flakes, e.wind);
    this.rain.update(dt, e.rain, this._c.copy(U.uMistColor.value).lerp(U.uCloudLit.value, 0.5));
    this.motes.update(dt, time, e.motes, daylight);
    this.mist.update(U.uMist.value);
  }
}
