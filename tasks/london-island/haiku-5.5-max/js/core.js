/* =============================================================================
 * core.js — 共用基礎模組（必須最先載入，在 three.min.js 之後）
 *   CONFIG          全域時間 / 取景常數
 *   MathUtil        插值、取模、平滑步階
 *   createRng       可重現亂數（mulberry32）
 *   valueNoise2     程序化 2D 雜訊（免貼圖）
 *   PALETTE         全專案色票
 *   StaticBatch     靜態幾何合併：大量小物件 → 少數 Mesh，降低 draw call
 *   MaterialFactory 卡通材質（MeshToonMaterial）工廠 + 夜燈材質登記表
 *   TextureFactory  canvas 程序化貼圖（楓葉、花瓣、光暈、雪花…）
 *   ParticlePool    固定容量對象池（free-list，零配置回收）
 * 本檔為 classic script：所有名稱皆為全域，供其他檔案使用。
 * ========================================================================== */
'use strict';

/** 全域設定。時間常數集中於此，README 會同步說明。 */
const CONFIG = Object.freeze({
  DAY_DURATION: 15,        // 秒：一次完整日夜循環（規格要求 15 秒）
  SEASON_DURATION: 30,     // 秒：每個季節持續時間（一年 = 4 季 = 120 秒）
  SEASON_BLEND: 4,         // 秒：季節切換時的交叉淡化時間
  FAST_FORWARD_RATE: 0.7,  // 手動跳到指定時段時的快轉速度（每秒幾個完整循環）
  SEED: 20261130,          // 佈局固定種子：每次載入樹木、房屋位置一致
  ISLAND_RADIUS: 14.5,     // 草地頂面半徑（世界單位）
  ROCK_BOTTOM: -16.5,      // 岩體最低點
  CAMERA_FOV: 40,          // 垂直視角（度）
  FRAME_HALF_HEIGHT: 17.5, // 取景需涵蓋的垂直半高（世界單位）
  FRAME_HALF_WIDTH: 17,    // 取景需涵蓋的水平半寬（直式視窗會以此計算距離）
  SUN_DISTANCE: 200,       // 太陽 / 月亮放置距離（只影響方向與陰影）
  MAX_PIXEL_RATIO: 1.5,    // 像素比上限（效能守門）
  MIN_PIXEL_RATIO: 0.75,   // 自動降畫質時的下限
});

const MathUtil = Object.freeze({
  clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); },
  lerp(a, b, t) { return a + (b - a) * t; },
  /** Hermite 平滑步階：x 位於 [e0, e1] 之間時由 0 平滑升到 1（用於所有過渡曲線） */
  smoothstep(e0, e1, x) {
    const t = MathUtil.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  },
  /** 正確處理負數的取模（JS 的 % 對負數會得到負值） */
  mod(a, n) { return ((a % n) + n) % n; },
  degToRad(d) { return (d * Math.PI) / 180; },
});

/** mulberry32：小而快的可重現亂數產生器。同一個 seed 每次產生同一串數字。 */
function createRng(seed) {
  let s = seed >>> 0;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 整數格點雜湊 → [0,1)，供 value noise 使用。 */
function hash2i(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 2D value noise，回傳 [-1, 1]。格點之間以 smoothstep 插值，連續且平滑。 */
function valueNoise2(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const tx = x - x0, ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const sd = seed || 0;
  const a = hash2i(x0, y0, sd), b = hash2i(x0 + 1, y0, sd);
  const c = hash2i(x0, y0 + 1, sd), d = hash2i(x0 + 1, y0 + 1, sd);
  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return (ab + (cd - ab) * sy) * 2 - 1;
}

/** 色票（十六進位）。全部集中在這裡，方便統一調整美術風格。 */
const PALETTE = Object.freeze({
  stone: 0xeadfc8, stoneDark: 0xc9b897, plaza: 0xdcd5c6, curb: 0xd8d2c4,
  rock: 0x7f6d60, rockDark: 0x544a4c, soil: 0x8b6b4b,
  brick: 0xc0583f, cream: 0xf4e6c8, sage: 0xa6c49b, blueHouse: 0x86b3cc,
  roof: 0x3d4b5e, roadGrey: 0x5f6672,
  clockFace: 0xfff9ea, clockHand: 0x2b2b2b, gold: 0xf3c04f,
  bus: 0xd42a2a, busRoof: 0xf2f2f2, tyre: 0x222326, busGlass: 0x2b3d52,
  trunk: 0x6b4a2e, postDark: 0x2f3437, phoneRed: 0xc8102e,
  shard: 0x8fb6d6, gherkin: 0x9dddc9, eyeWhite: 0xf6fbff, eyeBlue: 0x9ed8ff,
  bridgeStone: 0xe3d3ae, bridgeRoof: 0x2d6a8f, bridgeGlass: 0xa9dcef, deck: 0x7b818d,
  river: 0x3d86c6, riverEdge: 0xcbbf9f, white: 0xffffff,
});

/** 把多個「非索引」幾何合併成一個 BufferGeometry（只合併 position 與 normal）。 */
function mergeNonIndexed(geometries) {
  let total = 0;
  for (const g of geometries) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  let offset = 0;
  for (const g of geometries) {
    pos.set(g.attributes.position.array, offset * 3);
    nor.set(g.attributes.normal.array, offset * 3);
    offset += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

const _UP = new THREE.Vector3(0, 1, 0);

/**
 * StaticBatch：建置期間收集「永不移動」的小幾何，最後依材質合併成少數 Mesh。
 * 效能理由：每個 Mesh 都是一次 draw call（陰影 pass 還會再來一次）。
 * 例如 60 個窗戶 → 1 個 Mesh。動態物件（時針、船、輪子）不可放進 batch。
 */
class StaticBatch {
  constructor() {
    this._bins = new Map(); // material -> BufferGeometry[]
  }
  /** 以位置 / 歐拉角 / 縮放放置一個幾何（原始 geometry 不會被修改） */
  put(geometry, material, x, y, z, rx, ry, rz, sx, sy, sz) {
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
    const scale = new THREE.Vector3(
      sx === undefined ? 1 : sx,
      sy === undefined ? 1 : sy,
      sz === undefined ? 1 : sz);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), quat, scale);
    return this.putMatrix(geometry, material, m);
  }
  /** 放置一個「高度為 1、沿 Y 軸」的幾何（例如 CylinderGeometry(r, r, 1)）到 a→b 之間 */
  putBetween(geometry, material, a, b) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(_UP, dir.normalize());
    const m = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, len, 1));
    return this.putMatrix(geometry, material, m);
  }
  putMatrix(geometry, material, matrix) {
    // 複製一份非索引幾何再變換；原始幾何可以安全地被多次重用
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    g.applyMatrix4(matrix);
    let list = this._bins.get(material);
    if (!list) { list = []; this._bins.set(material, list); }
    list.push(g);
    return this;
  }
  /** 把每個材質的幾何合併後加入 parent，並釋放暫存幾何 */
  build(parent) {
    for (const [material, list] of this._bins) {
      const merged = mergeNonIndexed(list);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
    this._bins.clear();
  }
}

/**
 * MaterialFactory：
 *  - toon()  快取材質（同色同參數只建立一次）
 *  - make()  不快取（之後會每幀修改顏色的動態材質，例如季節草地）
 *  - lamp()  夜燈材質：登記後由 setLampLevel() 統一調整自發光，
 *            只改 uniform，不會觸發 shader 重新編譯。
 */
class MaterialFactory {
  constructor() {
    this.gradientMap = MaterialFactory._createRamp();
    this._cache = new Map();
    this._lamps = [];
  }
  /** 4 階色階的 1×4 貼圖：MeshToonMaterial 依此產生明確的卡通色塊 */
  static _createRamp() {
    const tex = new THREE.DataTexture(new Uint8Array([96, 170, 226, 255]), 4, 1, THREE.LuminanceFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }
  toon(color, opts) {
    const o = opts || {};
    const key = [color, o.emissive || 0, o.flat ? 1 : 0, o.vertexColors ? 1 : 0].join('|');
    let m = this._cache.get(key);
    if (!m) {
      m = this.make(color, o);
      this._cache.set(key, m);
    }
    return m;
  }
  make(color, opts) {
    const o = opts || {};
    return new THREE.MeshToonMaterial({
      color: color,
      emissive: o.emissive || 0x000000,
      gradientMap: this.gradientMap,
      flatShading: !!o.flat,
      vertexColors: !!o.vertexColors,
      transparent: !!o.transparent,
      opacity: o.opacity === undefined ? 1 : o.opacity,
      side: o.side || THREE.FrontSide,
    });
  }
  /** 夜燈材質：glow 為發光顏色，max 為夜間最大亮度倍率 */
  lamp(color, glow, max) {
    const mat = this.make(color);
    this._lamps.push({ mat: mat, glow: new THREE.Color(glow), max: max });
    return mat;
  }
  /** level ∈ [0,1]：0 = 白天全暗，1 = 夜間全亮（由 DayNightCycle.lampLevel 驅動） */
  setLampLevel(level) {
    const k = MathUtil.clamp(level, 0, 1);
    for (const e of this._lamps) {
      e.mat.emissive.copy(e.glow).multiplyScalar(e.max * k);
    }
  }
}

/** 程序化貼圖工廠（不需要外部圖片檔） */
const TextureFactory = Object.freeze({
  _canvas(size) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return { c: c, g: c.getContext('2d') };
  },
  /** 圓形漸層貼圖。stops = [[位置 0~1, 'rgba(...)'], ...] */
  radial(size, stops) {
    const cg = TextureFactory._canvas(size);
    const h = size / 2;
    const grd = cg.g.createRadialGradient(h, h, 0, h, h, h);
    for (const s of stops) grd.addColorStop(s[0], s[1]);
    cg.g.fillStyle = grd;
    cg.g.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(cg.c);
  },
  /** 楓葉：五裂星形輪廓 + 葉柄。顏色由 instanceColor 上色，所以貼圖本身是白色。 */
  maple(size) {
    const cg = TextureFactory._canvas(size);
    const g = cg.g;
    const h = size / 2;
    g.translate(h, h);
    g.fillStyle = '#ffffff';
    g.beginPath();
    const tips = 5;
    for (let i = 0; i < tips * 2; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / tips;
      const rad = (i % 2 === 0) ? size * 0.47 : size * 0.22; // 偶數 = 葉尖，奇數 = 葉谷
      const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    g.fillRect(-size * 0.03, size * 0.12, size * 0.06, size * 0.36); // 葉柄
    return new THREE.CanvasTexture(cg.c);
  },
  /** 櫻花瓣（春季粉色花瓣使用） */
  petal(size) {
    const cg = TextureFactory._canvas(size);
    const g = cg.g;
    const h = size / 2;
    g.translate(h, h);
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(0, -h * 0.9);
    g.bezierCurveTo(h * 0.75, -h * 0.5, h * 0.6, h * 0.6, 0, h * 0.9);
    g.bezierCurveTo(-h * 0.6, h * 0.6, -h * 0.75, -h * 0.5, 0, -h * 0.9);
    g.fill();
    return new THREE.CanvasTexture(cg.c);
  },
});

/**
 * ParticlePool：固定容量的對象池（free-list）。
 *  - acquire() 取出一個空閒索引（O(1)，不配置記憶體）；池滿時回傳 -1
 *  - release(i) 歸還索引（O(1)）
 * 所有粒子系統都用它管理「存活 / 死亡」，避免長時間運行時產生 GC 壓力。
 */
class ParticlePool {
  constructor(capacity) {
    this.capacity = capacity;
    this.alive = new Uint8Array(capacity);
    this._free = new Int32Array(capacity);
    for (let i = 0; i < capacity; i++) this._free[i] = capacity - 1 - i; // 先取到 0
    this._freeCount = capacity;
    this.activeCount = 0;
    this.highWater = 0; // 曾經使用過的最大索引 + 1，用來限制繪製範圍
  }
  acquire() {
    if (this._freeCount === 0) return -1;
    const i = this._free[--this._freeCount];
    this.alive[i] = 1;
    this.activeCount++;
    if (i + 1 > this.highWater) this.highWater = i + 1;
    return i;
  }
  release(i) {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    this._free[this._freeCount++] = i;
    this.activeCount--;
  }
}
