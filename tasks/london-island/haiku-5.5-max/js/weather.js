/* =============================================================================
 * weather.js — 四季氣候系統
 *   SEASON_PROFILES   四季的目標參數（草地色、霧、粒子速率、雪覆蓋…）
 *   SeasonController  季節時鐘 + 交叉淡化（smoothstep），輸出目前的「環境狀態」env
 *   FallingParticles  楓葉 / 櫻花瓣：InstancedMesh + 對象池，含旋轉與左右擺動
 *   SnowSystem        雪花：THREE.Points + 對象池，以積分方式飄落
 *   MistSystem        春季霧氣：柔和的大型點精靈，緩慢繞島漂移
 *   FireflySystem     夏夜螢火蟲：加法混合的發光點，Lissajous 軌跡
 *   WeatherSystem     彙整以上所有系統，依季節 env 決定粒子生成速率
 * -----------------------------------------------------------------------------
 * 季節時間：一年 = 4 × SEASON_DURATION（預設 4×30 = 120 秒）。
 * 切換時以 SEASON_BLEND 秒做 smoothstep 交叉淡化，從「當下畫面上的狀態」出發，
 * 所以中途手動切換也不會跳動。粒子生成速率同樣淡化：舊的楓葉會自然落完。
 * ========================================================================== */
'use strict';

const SEASON_IDS = ['spring', 'summer', 'autumn', 'winter'];

/** 四季目標參數。數字欄位會直接插值；顏色欄位（十六進位）在內部轉成 THREE.Color。 */
const SEASON_PROFILES = {
  spring: {
    grass: 0x9bd66f, foliage: 0xffb7d5, bloom: 0.9, foliageScale: 1.0, snowCover: 0,
    fogNear: 14, fogFar: 100, mist: 0.9,          // 濕潤多霧
    tint: 0xbfe6d0, tintAmt: 0.3, sat: 0.8,
    sunMul: 0.95, ambMul: 1.0, cloud: 0xffffff, firefly: 0, wind: 0.35,
    leafRate: 0, petalRate: 3.2, snowRate: 0,
  },
  summer: {
    grass: 0x5fd152, foliage: 0x2fa34b, bloom: 1.0, foliageScale: 1.05, snowCover: 0,
    fogNear: 60, fogFar: 180, mist: 0,            // 炎熱晴朗：霧很淡，陽光強
    tint: 0xffc77a, tintAmt: 0.3, sat: 1.2,
    sunMul: 1.05, ambMul: 1.0, cloud: 0xfff5e4, firefly: 1, wind: 0.2,
    leafRate: 0, petalRate: 0, snowRate: 0,
  },
  autumn: {
    grass: 0xc9a23f, foliage: 0xe0662c, bloom: 0.12, foliageScale: 0.96, snowCover: 0,
    fogNear: 30, fogFar: 120, mist: 0.3,
    tint: 0xff9d5c, tintAmt: 0.28, sat: 1.05,
    sunMul: 0.95, ambMul: 1.0, cloud: 0xffe6d0, firefly: 0, wind: 0.8,
    leafRate: 12, petalRate: 0, snowRate: 0,      // 楓葉飄落
  },
  winter: {
    grass: 0xf1f6ff, foliage: 0xf5fbff, bloom: 0, foliageScale: 0.64, snowCover: 1,
    fogNear: 30, fogFar: 115, mist: 0.3,
    tint: 0x9cc8ff, tintAmt: 0.36, sat: 0.62,     // 寒冷：色調偏冷、飽和度低
    sunMul: 0.75, ambMul: 1.0, cloud: 0xdfe8f5, firefly: 0, wind: 0.6,
    leafRate: 0, petalRate: 0, snowRate: 14,      // 大量雪花
  },
};

const ENV_NUMERIC = ['bloom', 'foliageScale', 'snowCover', 'fogNear', 'fogFar', 'tintAmt', 'sat',
  'sunMul', 'ambMul', 'mist', 'firefly', 'wind', 'leafRate', 'petalRate', 'snowRate'];
const ENV_COLOR = ['grass', 'foliage', 'tint', 'cloud'];

function createEnvState() {
  const e = {};
  for (const k of ENV_NUMERIC) e[k] = 0;
  for (const k of ENV_COLOR) e[k] = new THREE.Color();
  return e;
}

function copyEnv(dst, src) {
  for (const k of ENV_NUMERIC) dst[k] = src[k];
  for (const k of ENV_COLOR) dst[k].copy(src[k]);
}

function setEnvFromProfile(dst, prof) {
  for (const k of ENV_NUMERIC) dst[k] = prof[k];
  for (const k of ENV_COLOR) dst[k].setHex(prof[k]);
}

/** out = a + (b - a) * t（數字與顏色皆可），不配置新物件 */
function lerpEnv(out, a, b, t) {
  for (const k of ENV_NUMERIC) out[k] = a[k] + (b[k] - a[k]) * t;
  for (const k of ENV_COLOR) out[k].copy(a[k]).lerp(b[k], t);
}

/** 季節控制器：維護一年的時鐘，並在季節交界時做 smoothstep 交叉淡化 */
class SeasonController {
  constructor(seasonDuration, blendTime, startIndex) {
    this.seasonDuration = seasonDuration;
    this.blendTime = Math.max(0.001, blendTime);
    this.yearLength = seasonDuration * SEASON_IDS.length;
    this.index = startIndex;
    this.clock = startIndex * seasonDuration;      // 一年之中的時間（秒）
    this.from = createEnvState();
    this.to = createEnvState();
    this.current = createEnvState();               // 目前畫面上實際使用的狀態
    setEnvFromProfile(this.to, SEASON_PROFILES[SEASON_IDS[startIndex]]);
    copyEnv(this.from, this.to);
    copyEnv(this.current, this.to);
    this.blendT = this.blendTime;                 // 開場不需要過渡
  }

  get seasonId() { return SEASON_IDS[this.index]; }

  /** 目前季節內的進度 0~1 */
  get progress() { return (this.clock % this.seasonDuration) / this.seasonDuration; }

  /** 推進季節時鐘（dt 為模擬時間，暫停時為 0） */
  update(dt) {
    this.clock = MathUtil.mod(this.clock + dt, this.yearLength);
    const idx = Math.floor(this.clock / this.seasonDuration);
    if (idx !== this.index) this._beginBlend(idx);
    if (this.blendT < this.blendTime) {
      this.blendT = Math.min(this.blendTime, this.blendT + dt);
    }
    const k = MathUtil.smoothstep(0, this.blendTime, this.blendT);
    lerpEnv(this.current, this.from, this.to, k);
  }

  /** 手動切換到指定季節（0 春 1 夏 2 秋 3 冬）。季節會重新計時。 */
  jumpTo(idx) {
    const n = MathUtil.mod(idx, SEASON_IDS.length);
    this.clock = n * this.seasonDuration;
    if (n !== this.index) this._beginBlend(n);
  }

  _beginBlend(idx) {
    copyEnv(this.from, this.current);             // 從「畫面上現在的樣子」開始過渡
    this.index = idx;
    setEnvFromProfile(this.to, SEASON_PROFILES[SEASON_IDS[idx]]);
    this.blendT = 0;
  }
}

/* ----------------------------------------------------------- 楓葉 / 花瓣 */
/**
 * 以 InstancedMesh 承載所有飄落物（一次 draw call）。
 * 每個實例：位置（積分的下落 + 風）、擺動（sin/cos）、三軸旋轉、顏色。
 * 死亡的實例會被寫入零矩陣（不可見）並歸還對象池，之後重用。
 */
class FallingParticles {
  constructor(scene, mats, opts) {
    this.opts = opts;
    const cap = opts.capacity;
    this.pool = new ParticlePool(cap);
    this._bx = new Float32Array(cap); this._by = new Float32Array(cap); this._bz = new Float32Array(cap);
    this._vy = new Float32Array(cap); this._age = new Float32Array(cap);
    this._ph = new Float32Array(cap); this._fr = new Float32Array(cap); this._amp = new Float32Array(cap);
    this._ex = new Float32Array(cap); this._ey = new Float32Array(cap); this._ez = new Float32Array(cap);
    this._sx = new Float32Array(cap); this._sy = new Float32Array(cap); this._sz = new Float32Array(cap);
    this._sc = new Float32Array(cap);

    const mat = mats.make(0xffffff, { side: THREE.DoubleSide });
    mat.map = opts.texture;
    mat.alphaTest = 0.5;
    mat.needsUpdate = true;
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._white = new THREE.Color(0xffffff);
    // 初始化：所有實例先設為零矩陣（不可見）並給定預設顏色，
    // 之後不再改變 instanceColor 的「存在與否」，避免 shader 重新編譯
    for (let i = 0; i < cap; i++) {
      this.mesh.setMatrixAt(i, this._zero);
      this.mesh.setColorAt(i, this._white);
    }
    scene.add(this.mesh);
  }

  get count() { return this.pool.activeCount; }

  /** 在圓柱區域頂端生成一片新的飄落物；池滿時放棄（不會丟出錯誤） */
  spawn(rng) {
    const o = this.opts;
    const i = this.pool.acquire();
    if (i < 0) return false;
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * o.spawnRadius;
    this._bx[i] = Math.cos(a) * r;
    this._by[i] = o.yMin + rng() * (o.yMax - o.yMin);
    this._bz[i] = Math.sin(a) * r;
    this._vy[i] = o.speed[0] + rng() * (o.speed[1] - o.speed[0]);
    this._age[i] = 0;
    this._ph[i] = rng() * Math.PI * 2;
    this._fr[i] = 0.8 + rng() * 0.9;
    this._amp[i] = o.sway * (0.6 + 0.6 * rng());
    this._ex[i] = rng() * Math.PI * 2;
    this._ey[i] = rng() * Math.PI * 2;
    this._ez[i] = rng() * Math.PI * 2;
    this._sx[i] = (rng() - 0.5) * o.spin * 2;
    this._sy[i] = (rng() - 0.5) * o.spin * 2;
    this._sz[i] = (rng() - 0.5) * o.spin * 2;
    this._sc[i] = o.size * (0.8 + 0.4 * rng());
    this.mesh.setColorAt(i, this._tmpColor(o.palette[Math.floor(rng() * o.palette.length)]));
    this.mesh.instanceColor.needsUpdate = true;
    return true;
  }

  _tmpColor(hex) {
    if (!this._tc) this._tc = new THREE.Color();
    return this._tc.setHex(hex);
  }

  /**
   * 每幀更新。dt 模擬時間、t 模擬總時間、wind 風力（0~1）。
   * 擺動公式：x 方向 = A·sin(ω·age + φ)，z 方向 = 0.6·A·cos(1.3·ω·age + φ)
   */
  update(dt, wind) {
    const o = this.opts;
    const pool = this.pool;
    for (let i = 0; i < pool.highWater; i++) {
      if (!pool.alive[i]) continue;
      this._age[i] += dt;
      // 下落與風的漂移（積分，位置會隨時間連續改變）
      this._by[i] -= this._vy[i] * dt;
      this._bx[i] += wind * o.windX * dt;
      this._bz[i] += wind * o.windZ * dt;
      if (this._by[i] < o.killY || this._age[i] > o.life) {
        pool.release(i);
        this.mesh.setMatrixAt(i, this._zero);
        continue;
      }
      // 左右擺動 + 前後擺動（sin / cos，基於個別相位）
      const w = this._age[i] * this._fr[i] + this._ph[i];
      const swayX = this._amp[i] * Math.sin(w);
      const swayZ = this._amp[i] * 0.6 * Math.cos(w * 1.3);
      // 三軸旋轉：飄落時持續翻轉，並以擺動角度輔助「左右搖擺」的視覺
      this._ex[i] += this._sx[i] * dt;
      this._ey[i] += this._sy[i] * dt;
      this._ez[i] += this._sz[i] * dt;
      this._e.set(this._ex[i], this._ey[i] + swayX * 0.6, this._ez[i] + swayZ * 0.5);
      this._q.setFromEuler(this._e);
      this._p.set(this._bx[i] + swayX, this._by[i], this._bz[i] + swayZ);
      this._s.setScalar(this._sc[i]);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ----------------------------------------------------------- 雪花 */
/** 雪花：Points + 對象池。位置為積分結果，死亡時移到遠處並由 highWater 控制繪製範圍。 */
class SnowSystem {
  constructor(scene, texture) {
    this.cap = 520;
    this.pool = new ParticlePool(this.cap);
    this._pos = new Float32Array(this.cap * 3);
    this._vy = new Float32Array(this.cap);
    this._age = new Float32Array(this.cap);
    this._ph = new Float32Array(this.cap);
    this._fr = new Float32Array(this.cap);
    this._amp = new Float32Array(this.cap);
    this._geo = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(this._pos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    this._geo.setAttribute('position', attr);
    for (let i = 0; i < this.cap; i++) this._pos[i * 3 + 1] = -1000; // 未使用的粒子藏在遠處
    this._geo.setDrawRange(0, 1);
    const mat = new THREE.PointsMaterial({
      map: texture, color: 0xffffff, size: 0.9, sizeAttenuation: true,
      transparent: true, depthWrite: false, opacity: 0.95,
    });
    this.points = new THREE.Points(this._geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  get count() { return this.pool.activeCount; }

  spawn(rng) {
    const i = this.pool.acquire();
    if (i < 0) return false;
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 24;
    this._pos[i * 3] = Math.cos(a) * r;
    this._pos[i * 3 + 1] = 14 + rng() * 5;
    this._pos[i * 3 + 2] = Math.sin(a) * r;
    this._vy[i] = 0.9 + rng() * 0.7;
    this._age[i] = 0;
    this._ph[i] = rng() * Math.PI * 2;
    this._fr[i] = 0.5 + rng() * 0.8;
    this._amp[i] = 0.4 + rng() * 0.5;
    return true;
  }

  /** 雪花：下降 + 風力漂移 + 微小的螺旋擺動（積分），超出範圍即回收 */
  update(dt, wind) {
    const pool = this.pool;
    const pos = this._pos;
    for (let i = 0; i < pool.highWater; i++) {
      if (!pool.alive[i]) continue;
      this._age[i] += dt;
      const w = this._age[i] * this._fr[i] + this._ph[i];
      pos[i * 3] += (wind * 0.9 + Math.sin(w) * this._amp[i]) * dt;
      pos[i * 3 + 2] += Math.cos(w * 0.7) * this._amp[i] * dt;
      pos[i * 3 + 1] -= this._vy[i] * dt;
      if (pos[i * 3 + 1] < -20 || this._age[i] > 45) {
        pool.release(i);
        pos[i * 3 + 1] = -1000;
      }
    }
    this._geo.attributes.position.needsUpdate = true;
    this._geo.setDrawRange(0, Math.max(1, pool.highWater));
  }
}

/* ----------------------------------------------------------- 霧氣 / 螢火蟲 */
/** 春季霧氣：島周圍低空的柔和光點，整體緩慢繞島旋轉（不需逐點計算） */
class MistSystem {
  constructor(scene, texture, rng) {
    const n = 64;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      const r = 15 + rng() * 12;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = -7 + rng() * 10;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      map: texture, color: 0xf5fbff, size: 4.5, sizeAttenuation: true,
      transparent: true, depthWrite: false, opacity: 0,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  update(t, alpha) {
    this.points.rotation.y = t * 0.02;
    this.points.material.opacity = alpha;
  }
}

/** 夏夜螢火蟲：加法混合的小光點，沿 Lissajous 曲線緩慢飛舞 */
class FireflySystem {
  constructor(scene, texture, rng) {
    this.n = 36;
    this._base = new Float32Array(this.n * 3);
    this._f = new Float32Array(this.n * 3);
    this._ph = new Float32Array(this.n * 3);
    const pos = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) {
      const a = rng() * Math.PI * 2;
      const r = 6 + rng() * 8;
      this._base[i * 3] = Math.cos(a) * r;
      this._base[i * 3 + 1] = 0.8 + rng() * 6;
      this._base[i * 3 + 2] = Math.sin(a) * r;
      for (let k = 0; k < 3; k++) {
        this._f[i * 3 + k] = 0.2 + rng() * 0.35;
        this._ph[i * 3 + k] = rng() * Math.PI * 2;
      }
      pos[i * 3] = this._base[i * 3];
      pos[i * 3 + 1] = this._base[i * 3 + 1];
      pos[i * 3 + 2] = this._base[i * 3 + 2];
    }
    this._attr = new THREE.BufferAttribute(pos, 3);
    this._attr.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this._attr);
    const mat = new THREE.PointsMaterial({
      map: texture, color: 0xfff27a, size: 1.1, sizeAttenuation: true,
      transparent: true, depthWrite: false, opacity: 0, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  update(t, alpha) {
    const arr = this._attr.array;
    for (let i = 0; i < this.n; i++) {
      for (let k = 0; k < 3; k++) {
        const j = i * 3 + k;
        arr[j] = this._base[j] + Math.sin(t * this._f[j] + this._ph[j]) * 2.2;
      }
    }
    this._attr.needsUpdate = true;
    this.points.material.opacity = alpha;
  }
}

/** 天氣總管：季節 → 粒子生成速率與環境參數 */
class WeatherSystem {
  constructor(scene, mats, textures) {
    this.season = new SeasonController(CONFIG.SEASON_DURATION, CONFIG.SEASON_BLEND, 0);
    this._rng = createRng(CONFIG.SEED + 99);
    this._acc = { leaf: 0, petal: 0, snow: 0 };
    this._t = 0;   // 模擬時間（給霧氣與螢火蟲的飄動使用）
    this.leaves = new FallingParticles(scene, mats, {
      capacity: 300, texture: textures.maple, size: 1.6, palette: [0xe2572b, 0xf08a24, 0xd7332d, 0xf4b43a, 0xb5402a],
      spawnRadius: 22, yMin: 9, yMax: 17, killY: -19, speed: [1.3, 2.1], life: 40,
      sway: 1.1, spin: 2.2, windX: 0.6, windZ: 0.25,
    });
    this.petals = new FallingParticles(scene, mats, {
      capacity: 150, texture: textures.petal, size: 1.1, palette: [0xffc2d9, 0xffd6e6, 0xff9ec2, 0xffffff],
      spawnRadius: 22, yMin: 9, yMax: 17, killY: -19, speed: [0.7, 1.2], life: 50,
      sway: 1.4, spin: 1.6, windX: 0.5, windZ: 0.2,
    });
    this.snow = new SnowSystem(scene, textures.snow);
    this.mist = new MistSystem(scene, textures.mist, createRng(CONFIG.SEED + 5));
    this.fireflies = new FireflySystem(scene, textures.glow, createRng(CONFIG.SEED + 17));
  }

  get env() { return this.season.current; }
  get seasonId() { return this.season.seasonId; }

  jumpTo(idx) { this.season.jumpTo(idx); }

  /**
   * 每幀更新。dt 為模擬時間（暫停時為 0 → 粒子也會停住）。
   * nightFactor：0 白天 ~ 1 夜晚，只影響螢火蟲。
   */
  update(dt, nightFactor) {
    this.season.update(dt);
    const e = this.season.current;
    // 生成速率：累加器 → 每滿 1 個就生成一個（速率淡化時，數量會平滑增減）
    this._acc.leaf += e.leafRate * dt;
    while (this._acc.leaf >= 1) { this._acc.leaf -= 1; this.leaves.spawn(this._rng); }
    this._acc.petal += e.petalRate * dt;
    while (this._acc.petal >= 1) { this._acc.petal -= 1; this.petals.spawn(this._rng); }
    this._acc.snow += e.snowRate * dt;
    while (this._acc.snow >= 1) { this._acc.snow -= 1; this.snow.spawn(this._rng); }

    this.leaves.update(dt, e.wind);
    this.petals.update(dt, e.wind * 0.6);
    this.snow.update(dt, e.wind);
    this._t += dt;
    this.mist.update(this._t, e.mist * 0.3);
    this.fireflies.update(this._t, e.firefly * nightFactor * 0.9);
  }

  /** 目前存活的粒子總數（給除錯面板用） */
  get particleCount() {
    return this.leaves.count + this.petals.count + this.snow.count;
  }
}
