'use strict';
/* ==========================================================================
 * utils.js — 數學工具、亂數 / 雜訊、GeometryKit（幾何合併器）
 * 全部以傳統 <script> 載入，因此直接雙擊 index.html（file://）也能執行。
 * ======================================================================== */

const TAU = Math.PI * 2;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** 與 frame rate 無關的指數阻尼：不論 30 或 144 FPS，收斂速度一致 */
const damp = (from, to, rate, dt) => lerp(from, to, 1 - Math.exp(-rate * dt));
const wrap01 = (v) => ((v % 1) + 1) % 1;

/** mulberry32：可重現的亂數，讓小島每次載入長得一樣 */
function makeRng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}

function latticeHash(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 三線性 value noise，輸出 0..1 */
function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const n = (i, j, k) => latticeHash(xi + i, yi + j, zi + k);
  return lerp(
    lerp(lerp(n(0, 0, 0), n(1, 0, 0), u), lerp(n(0, 1, 0), n(1, 1, 0), u), v),
    lerp(lerp(n(0, 0, 1), n(1, 0, 1), u), lerp(n(0, 1, 1), n(1, 1, 1), u), v),
    w
  );
}
const noise2 = (x, y) => noise3(x, y, 7.31);

/**
 * sRGB hex → 線性空間 THREE.Color。
 * 自行換算而不依賴 ColorManagement，避免各版本預設值不同造成色偏。
 */
function linearColor(hex, out = new THREE.Color()) {
  const f = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return out.setRGB(
    f(((hex >> 16) & 255) / 255),
    f(((hex >> 8) & 255) / 255),
    f((hex & 255) / 255)
  );
}

/* --------------------------------------------------------------------------
 * GeometryKit
 * 把一個景點的上百個小零件（柱、樑、瓦、窗）在載入時合併成「一個」BufferGeometry，
 * 每個景點因此只需要 2 個 draw call：本體 + 描邊外殼。
 *
 * 每個頂點附帶：
 *   color — 線性空間固有色
 *   glow  — 夜間自發光顏色（由材質的 uLamp 控制亮度），不發光的零件為 0
 * 描邊外殼使用「同位置頂點的平均法線」，避免硬邊幾何在外擴時裂開。
 * ------------------------------------------------------------------------ */
class GeometryKit {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.glows = [];
    this.hullPositions = [];
    this.hullNormals = [];
    this.base = new THREE.Matrix4();
  }

  /** 在 (x,y,z)、旋轉 ry、縮放 s 的區域座標系中執行 build()，可巢狀 */
  place(x, y, z, ry, s, build) {
    const saved = this.base.clone();
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new THREE.Vector3(s, s, s)
    );
    this.base.multiply(local);
    build(this);
    this.base.copy(saved);
    return this;
  }

  /**
   * @param geometry THREE.BufferGeometry（僅作為來源，不會上傳 GPU）
   * @param o.color   sRGB hex
   * @param o.shade   (color, localPos, localNormal, faceIndex) => void，逐頂點調色
   * @param o.glow    [hex, strength] 夜間自發光
   * @param o.flat    是否使用面法線（岩石的切面感）
   * @param o.outline 是否加入描邊外殼
   */
  add(geometry, o = {}) {
    const { color = 0xffffff, shade = null, glow = null, flat = false, outline = true } = o;
    const m = new THREE.Matrix4();
    if (o.matrix) {
      m.copy(o.matrix);
    } else {
      const at = o.at || [0, 0, 0];
      const rot = o.rot || [0, 0, 0];
      const sc = Array.isArray(o.scale) ? o.scale : [o.scale || 1, o.scale || 1, o.scale || 1];
      m.compose(
        new THREE.Vector3(at[0], at[1], at[2]),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
        new THREE.Vector3(sc[0], sc[1], sc[2])
      );
    }
    m.premultiply(this.base);
    const nm = new THREE.Matrix3().getNormalMatrix(m);

    const srcPos = geometry.attributes.position;
    const srcNor = geometry.attributes.normal;
    const index = geometry.index;
    const count = index ? index.count : srcPos.count;
    const start = this.positions.length;

    const baseColor = linearColor(color);
    const glowColor = glow ? linearColor(glow[0]).multiplyScalar(glow[1]) : null;
    const c = new THREE.Color();
    const p = new THREE.Vector3(), n = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const vi = index ? index.getX(i) : i;
      p.fromBufferAttribute(srcPos, vi);
      n.fromBufferAttribute(srcNor, vi);
      c.copy(baseColor);
      if (shade) shade(c, p, n, Math.floor(i / 3));
      p.applyMatrix4(m);
      n.applyMatrix3(nm).normalize();
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      this.colors.push(c.r, c.g, c.b);
      if (glowColor) this.glows.push(glowColor.r, glowColor.g, glowColor.b);
      else this.glows.push(0, 0, 0);
    }
    if (flat) this._flatten(start);
    if (outline) this._appendHull(start);
    return this;
  }

  box(w, h, d, o = {}) {
    return this.add(GeometryKit.unitBox(), { ...o, scale: [w, h, d] });
  }

  cylinder(rTop, rBottom, h, segments, o = {}) {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, segments, 1), o);
  }

  sphere(r, o = {}) {
    return this.add(new THREE.SphereGeometry(r, 12, 8), o);
  }

  /** 連接 a、b 兩點的方形桿件（鐵塔桁架、樹枝、屋脊的基本單位） */
  strut(a, b, thickness, o = {}) {
    const from = new THREE.Vector3(a[0], a[1], a[2]);
    const dir = new THREE.Vector3(b[0], b[1], b[2]).sub(from);
    const len = dir.length();
    const mid = from.addScaledVector(dir, 0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize()
    );
    const matrix = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(thickness, len, thickness));
    return this.add(GeometryKit.unitBox(), { ...o, matrix });
  }

  static unitBox() {
    return GeometryKit._box || (GeometryKit._box = new THREE.BoxGeometry(1, 1, 1));
  }

  _flatten(start) {
    const P = this.positions, N = this.normals;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = start; i < P.length; i += 9) {
      a.set(P[i], P[i + 1], P[i + 2]);
      b.set(P[i + 3], P[i + 4], P[i + 5]).sub(a);
      c.set(P[i + 6], P[i + 7], P[i + 8]).sub(a);
      b.cross(c).normalize();
      for (let k = 0; k < 9; k += 3) {
        N[i + k] = b.x; N[i + k + 1] = b.y; N[i + k + 2] = b.z;
      }
    }
  }

  _appendHull(start) {
    const P = this.positions, N = this.normals;
    const groups = new Map();
    const keys = [];
    for (let i = start; i < P.length; i += 3) {
      const key = `${Math.round(P[i] * 400)},${Math.round(P[i + 1] * 400)},${Math.round(P[i + 2] * 400)}`;
      keys.push(key);
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { x: 0, y: 0, z: 0, seen: [] }));
      // 同方向的法線只計一次，否則三角形較多的面會把外擴方向拉歪
      const dup = g.seen.some((s) => s[0] * N[i] + s[1] * N[i + 1] + s[2] * N[i + 2] > 0.98);
      if (!dup) {
        g.seen.push([N[i], N[i + 1], N[i + 2]]);
        g.x += N[i]; g.y += N[i + 1]; g.z += N[i + 2];
      }
    }
    for (let i = start, k = 0; i < P.length; i += 3, k++) {
      const g = groups.get(keys[k]);
      const len = Math.hypot(g.x, g.y, g.z) || 1;
      this.hullPositions.push(P[i], P[i + 1], P[i + 2]);
      this.hullNormals.push(g.x / len, g.y / len, g.z / len);
    }
  }

  /** 輸出 Group：[本體 mesh, 描邊 mesh] */
  build(material, inkMaterial = null, { castShadow = true, receiveShadow = true } = {}) {
    const group = new THREE.Group();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setAttribute('glow', new THREE.Float32BufferAttribute(this.glows, 3));
    const body = new THREE.Mesh(geo, material);
    body.castShadow = castShadow;
    body.receiveShadow = receiveShadow;
    group.add(body);

    if (inkMaterial && this.hullPositions.length) {
      const hull = new THREE.BufferGeometry();
      hull.setAttribute('position', new THREE.Float32BufferAttribute(this.hullPositions, 3));
      hull.setAttribute('normal', new THREE.Float32BufferAttribute(this.hullNormals, 3));
      group.add(new THREE.Mesh(hull, inkMaterial));
    }
    // 釋放建構用的暫存陣列
    this.positions = this.normals = this.colors = this.glows = [];
    this.hullPositions = this.hullNormals = [];
    return group;
  }
}

/** 由頂點 / 索引陣列建立幾何並計算平滑法線 */
function indexedGeometry(vertices, indices) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/**
 * 楓葉（もみじ）輪廓：以葉心為中心的星形多邊形，扇形三角化。
 * @param detailed true → 七裂葉 + 葉柄（飄落用）；false → 五裂葉（樹冠用，較省面）
 */
function mapleLeafGeometry(detailed) {
  // [角度(度, 0 = 葉尖方向), 半徑]，只描述右半邊再鏡射
  const half = detailed
    ? [[0, 1.0], [19, 0.42], [42, 0.92], [60, 0.38], [84, 0.74], [104, 0.3], [132, 0.44], [160, 0.16]]
    : [[0, 1.0], [26, 0.42], [58, 0.9], [84, 0.38], [118, 0.66], [160, 0.18]];
  const outline = half.map(([a, r]) => [a, r]);
  for (let i = half.length - 1; i > 0; i--) outline.push([-half[i][0], half[i][1]]);

  const v = [0, 0, 0];
  for (const [deg, r] of outline) {
    const a = (deg * Math.PI) / 180;
    const x = Math.sin(a) * r, y = Math.cos(a) * r;
    // 葉片沿中脈對折、葉尖微翹，旋轉時才有明暗閃動
    v.push(x, y, Math.abs(x) * 0.28 - r * r * 0.12);
  }
  const idx = [];
  const n = outline.length;
  // 順時針輪廓 → 反轉索引讓正面朝 +Z
  for (let i = 0; i < n; i++) idx.push(0, 1 + ((i + 1) % n), 1 + i);
  if (detailed) {
    const s = v.length / 3;
    v.push(-0.025, -0.1, 0, 0.025, -0.1, 0, 0.05, -0.62, 0.1);
    idx.push(s, s + 2, s + 1);
  }
  return indexedGeometry(v, idx);
}
