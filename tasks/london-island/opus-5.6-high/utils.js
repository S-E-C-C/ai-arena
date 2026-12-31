'use strict';
/* ------------------------------------------------------------------
 * utils.js — 數學工具、亂數/雜訊、幾何合併器 (GeometryBuilder)
 *
 * 全專案使用傳統 <script>（非 module），因此以 file:// 直接開啟也能執行。
 * THREE 由 main.js 動態載入後掛到 window；所有類別只在建構時才取用它。
 * ---------------------------------------------------------------- */

const TAU = Math.PI * 2;

const MathX = {
  clamp: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  lerp: (a, b, t) => a + (b - a) * t,
  /** 任意方向的 smoothstep，a > b 時會得到遞減曲線 */
  smooth(a, b, x) {
    const t = MathX.clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  },
  mod: (x, n) => ((x % n) + n) % n,
  /** 與幀率無關的指數趨近 */
  damp: (cur, target, lambda, dt) => target + (cur - target) * Math.exp(-lambda * dt),
};

/** 可重現的亂數，確保每次開啟的小島長得一樣 */
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 2D value noise（0..1） */
function noise2(x, y) {
  const h = (i, j) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  return MathX.lerp(
    MathX.lerp(h(ix, iy), h(ix + 1, iy), fx),
    MathX.lerp(h(ix, iy + 1), h(ix + 1, iy + 1), fx), fy);
}

/** 表面類型：寫進頂點屬性，讓同一個 shader 知道該怎麼上色與積雪 */
const SURFACE = { PLAIN: 0, GRASS: 1, CLIFF: 2, NO_SNOW: 3, ROAD: 4 };

/** 燈光群組：索引對應 shader 的 uLights[]，由 DayNightCycle 逐一點亮 */
const LIGHT = { BIGBEN: 0, EYE: 1, BRIDGE: 2, WINDOWS: 3, STREET: 4, ALWAYS: 5 };

/* ------------------------------------------------------------------
 * GeometryBuilder
 * 把數百個基本幾何體烘焙成「單一」BufferGeometry，整座地標只需 1 次 draw call。
 * 每個頂點除了 position / normal / color 之外另存：
 *   aGlow (rgb)  夜間自發光顏色
 *   aFx   (x: 燈光群組, y: 點亮門檻, z: SURFACE 類型)
 *   aOut  (xyz)  平滑法線 × 描邊權重，供反向外殼描邊使用（避免方塊轉角裂開）
 * ---------------------------------------------------------------- */
class GeometryBuilder {
  constructor() {
    this.parts = [];
    this.count = 0;
    this.stack = [new THREE.Matrix4()];
  }

  /* ---- 變換堆疊 ---- */
  push(x = 0, y = 0, z = 0, ry = 0, s = 1) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new THREE.Vector3(s, s, s));
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(m));
    return this;
  }
  pop() { this.stack.pop(); return this; }

  /* ---- 核心：加入一個幾何體 ---- */
  add(prepared, color, opt = {}) {
    const { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = opt;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...p),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),
      new THREE.Vector3(...s));
    m.premultiply(this.stack[this.stack.length - 1]);
    this.parts.push({ g: prepared, m, color: new THREE.Color(color), opt });
    this.count += prepared.count;
    return this;
  }

  /* ---- 便利方法：y 皆為「底部」高度，方便堆疊 ---- */
  box(w, h, d, x, y, z, color, opt = {}) {
    return this.add(Prim.box(), color, { ...opt, p: [x, y + h / 2, z], s: [w, h, d] });
  }
  /** 四角錐台（bw/bd: 底部寬深、t: 頂部比例） */
  taper(bw, bd, h, t, x, y, z, color, opt = {}) {
    return this.add(Prim.taper(t), color, { ...opt, p: [x, y + h / 2, z], s: [bw, h, bd] });
  }
  cyl(rt, rb, h, x, y, z, color, opt = {}) {
    const max = Math.max(rt, rb);
    return this.add(Prim.cyl(rt / max, rb / max, opt.seg || 10, opt.flat), color,
      { ...opt, p: [x, y + h / 2, z], s: [max, h, max] });
  }
  /** 以 (x,y,z) 為圓心、軸向沿 z 的圓盤 */
  disc(r, d, x, y, z, color, opt = {}) {
    return this.add(Prim.cyl(1, 1, opt.seg || 28), color,
      { ...opt, p: [x, y, z], r: [Math.PI / 2, 0, 0], s: [r, d, r] });
  }
  sphere(r, x, y, z, color, opt = {}) {
    const s = opt.s || [1, 1, 1];
    return this.add(Prim.sphere(opt.seg || 12, opt.half), color,
      { ...opt, p: [x, y, z], s: [r * s[0], r * s[1], r * s[2]] });
  }
  torus(R, t, x, y, z, color, opt = {}) {
    return this.add(Prim.torus(t / R, opt.seg || 32), color, { ...opt, p: [x, y, z], s: [R, R, R] });
  }
  /** 山牆屋頂，屋脊沿 x 軸 */
  gable(w, h, d, x, y, z, color, opt = {}) {
    return this.add(Prim.gable(), color, { ...opt, p: [x, y, z], s: [w, h, d] });
  }
  /** 帶拱形開口的牆板（XY 平面，厚度沿 z） */
  arch(w, h, d, ow, oh, x, y, z, color, opt = {}) {
    return this.add(Prim.arch(w, h, d, ow, oh), color, { ...opt, p: [x, y, z] });
  }
  /** 兩點之間的樑／纜索 */
  beam(a, b, t, color, opt = {}) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    const dir = B.clone().sub(A), len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    const c = A.add(B).multiplyScalar(0.5);
    return this.add(opt.round ? Prim.cyl(1, 1, 6) : Prim.box(), color,
      { ...opt, p: [c.x, c.y, c.z], r: [e.x, e.y, e.z], s: opt.round ? [t / 2, len, t / 2] : [t, len, t] });
  }

  /**
   * 沿路徑掃出帶狀物（馬路、河堤）。
   * path: [{x,y,z,lx,lz}]，(lx,lz) 為左側單位向量
   * profile: i => [[offset, y, color, surface], ...] 由左至右；color 屬於「該點到下一點」的面
   */
  sweep(path, profile, { closed = false, skip = null, ol = 1 } = {}) {
    const n = path.length, groups = new Map();
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % n;
      if (skip && skip(i, j)) continue;
      const A = profile(i), B = profile(j), a = path[i], b = path[j];
      const P = (st, pr) => [st.x + st.lx * pr[0], pr[1], st.z + st.lz * pr[0]];
      for (let k = 0; k < A.length - 1; k++) {
        const key = A[k][2] + '|' + (A[k][3] || 0);
        if (!groups.has(key)) groups.set(key, []);
        const a0 = P(a, A[k]), a1 = P(a, A[k + 1]), b0 = P(b, B[k]), b1 = P(b, B[k + 1]);
        groups.get(key).push(...a0, ...a1, ...b0, ...a1, ...b1, ...b0);
      }
    }
    groups.forEach((pos, key) => {
      const [color, surface] = key.split('|');
      this.add(Prim.fromPositions(pos), color, { surface: +surface, ol });
    });
    return this;
  }

  build() {
    const N = this.count;
    const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), col = new Float32Array(N * 3);
    const glow = new Float32Array(N * 3), fx = new Float32Array(N * 3), out = new Float32Array(N * 3);
    const v = new THREE.Vector3(), nm = new THREE.Matrix3(), gc = new THREE.Color();
    let o = 0;
    for (const { g, m, color, opt } of this.parts) {
      nm.getNormalMatrix(m);
      const ol = opt.ol === undefined ? 1 : opt.ol;
      const gi = opt.gi === undefined ? 1 : opt.gi;
      if (opt.glow !== undefined) gc.set(opt.glow); else gc.setRGB(0, 0, 0);
      for (let i = 0; i < g.count; i++, o++) {
        const a = i * 3, b = o * 3;
        const c = opt.colorFn ? opt.colorFn(g.position[a], g.position[a + 1], g.position[a + 2], i) : color;
        v.set(g.position[a], g.position[a + 1], g.position[a + 2]).applyMatrix4(m).toArray(pos, b);
        v.set(g.normal[a], g.normal[a + 1], g.normal[a + 2]).applyMatrix3(nm).normalize().toArray(nor, b);
        v.set(g.smooth[a], g.smooth[a + 1], g.smooth[a + 2]).applyMatrix3(nm).normalize().multiplyScalar(ol).toArray(out, b);
        col[b] = c.r; col[b + 1] = c.g; col[b + 2] = c.b;
        glow[b] = gc.r * gi; glow[b + 1] = gc.g * gi; glow[b + 2] = gc.b * gi;
        fx[b] = opt.group || 0;
        fx[b + 1] = opt.th || 0;
        fx[b + 2] = opt.surface || 0;
      }
    }
    const geo = new THREE.BufferGeometry();
    const set = (name, arr) => geo.setAttribute(name, new THREE.BufferAttribute(arr, 3));
    set('position', pos); set('normal', nor); set('color', col);
    set('aGlow', glow); set('aFx', fx); set('aOut', out);
    this.parts.length = 0;
    return geo;
  }
}

/* ------------------------------------------------------------------
 * Prim — 單位尺寸的基本形體快取。
 * 每種形體只計算一次非索引化頂點與「平滑法線」，之後重複使用。
 * ---------------------------------------------------------------- */
const Prim = {
  cache: new Map(),

  prepare(geo, flat) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (flat || !g.attributes.normal) g.computeVertexNormals();
    const position = g.attributes.position.array, normal = g.attributes.normal.array;
    const count = g.attributes.position.count;
    // 將同一位置上「不同方向」的法線加總，得到描邊用的平滑法線
    const map = new Map(), keys = new Array(count);
    for (let i = 0; i < count; i++) {
      const a = i * 3;
      const key = Math.round(position[a] * 1000) + ',' + Math.round(position[a + 1] * 1000) + ',' + Math.round(position[a + 2] * 1000);
      keys[i] = key;
      let e = map.get(key);
      if (!e) map.set(key, (e = []));
      const n = [normal[a], normal[a + 1], normal[a + 2]];
      if (!e.some((q) => q[0] * n[0] + q[1] * n[1] + q[2] * n[2] > 0.99)) e.push(n);
    }
    const sums = new Map();
    map.forEach((list, key) => {
      const s = list.reduce((acc, n) => [acc[0] + n[0], acc[1] + n[1], acc[2] + n[2]], [0, 0, 0]);
      const l = Math.hypot(...s) || 1;
      sums.set(key, [s[0] / l, s[1] / l, s[2] / l]);
    });
    const smooth = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) smooth.set(sums.get(keys[i]), i * 3);
    geo.dispose();
    return { position, normal, smooth, count };
  },

  get(key, make, flat) {
    let p = this.cache.get(key);
    if (!p) this.cache.set(key, (p = this.prepare(make(), flat)));
    return p;
  },

  fromPositions(list) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(list), 3));
    return this.prepare(g, true);
  },

  box() { return this.get('box', () => new THREE.BoxGeometry(1, 1, 1)); },
  cyl(rt, rb, seg, flat) {
    return this.get(`cyl${rt.toFixed(3)},${rb.toFixed(3)},${seg},${!!flat}`,
      () => new THREE.CylinderGeometry(rt, rb, 1, seg, 1), flat);
  },
  sphere(seg, half) {
    return this.get(`sph${seg},${!!half}`,
      () => new THREE.SphereGeometry(1, seg, Math.max(4, Math.round(seg * (half ? 0.4 : 0.7))), 0, TAU, 0, half ? Math.PI / 2 : Math.PI));
  },
  torus(t, seg) { return this.get(`tor${t.toFixed(3)},${seg}`, () => new THREE.TorusGeometry(1, t, 6, seg)); },

  /** 由四邊形列表組成的平面化形體，每面以外法線方向逆時針排列 */
  quads(key, make) {
    let p = this.cache.get(key);
    if (!p) {
      const out = [];
      for (const q of make()) {
        out.push(...q[0], ...q[1], ...q[2]);
        if (q[3]) out.push(...q[0], ...q[2], ...q[3]);
      }
      this.cache.set(key, (p = this.fromPositions(out)));
    }
    return p;
  },

  taper(t) {
    return this.quads(`tap${t.toFixed(3)}`, () => {
      const b = 0.5, k = 0.5 * t, y0 = -0.5, y1 = 0.5;
      const B = [[-b, y0, b], [b, y0, b], [b, y0, -b], [-b, y0, -b]];
      const T = [[-k, y1, k], [k, y1, k], [k, y1, -k], [-k, y1, -k]];
      const f = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        f.push(t > 0.001 ? [B[i], B[j], T[j], T[i]] : [B[i], B[j], T[i]]);
      }
      if (t > 0.001) f.push([T[0], T[1], T[2], T[3]]);
      f.push([B[3], B[2], B[1], B[0]]);
      return f;
    });
  },

  gable() {
    return this.quads('gable', () => {
      const x = 0.5, z = 0.5;
      const a = [-x, 0, z], b = [x, 0, z], c = [x, 0, -z], d = [-x, 0, -z], e = [-x, 1, 0], f = [x, 1, 0];
      return [[a, b, f, e], [c, d, e, f], [b, c, f], [d, a, e], [d, c, b, a]];
    });
  },

  arch(w, h, d, ow, oh) {
    return this.quads(`arch${[w, h, d, ow, oh].join()}`, () => {
      const f = [], z = d / 2, hw = w / 2, r = ow / 2, spring = oh - r, N = 10;
      const wall = (x0, x1, y0a, y0b) => { // 一段直條：前、後、拱腹
        f.push([[x0, y0a, z], [x1, y0b, z], [x1, h, z], [x0, h, z]]);
        f.push([[x1, y0b, -z], [x0, y0a, -z], [x0, h, -z], [x1, h, -z]]);
        if (y0a > 0 || y0b > 0) f.push([[x0, y0a, -z], [x1, y0b, -z], [x1, y0b, z], [x0, y0a, z]]);
      };
      wall(-hw, -r, 0, 0);
      wall(r, hw, 0, 0);
      for (let i = 0; i < N; i++) {
        const x0 = -r + (ow * i) / N, x1 = -r + (ow * (i + 1)) / N;
        const y = (x) => spring + Math.sqrt(Math.max(0, r * r - x * x));
        wall(x0, x1, y(x0), y(x1));
      }
      f.push([[-hw, h, z], [hw, h, z], [hw, h, -z], [-hw, h, -z]]);          // 頂
      f.push([[hw, 0, z], [hw, 0, -z], [hw, h, -z], [hw, h, z]]);            // 右
      f.push([[-hw, 0, -z], [-hw, 0, z], [-hw, h, z], [-hw, h, -z]]);        // 左
      f.push([[-r, 0, z], [-r, 0, -z], [-r, spring, -z], [-r, spring, z]]);  // 開口左側（面向 +x）
      f.push([[r, 0, -z], [r, 0, z], [r, spring, z], [r, spring, -z]]);      // 開口右側（面向 -x）
      return f;
    });
  },
};
