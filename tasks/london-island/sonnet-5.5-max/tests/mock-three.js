// A *minimal* stand-in for three.js r149 + a fake DOM, used only to smoke-test the application logic in Node
// (no GPU, no network). Math / geometry topology / scene graph are real enough to catch NaNs, bad indices,
// missing attributes and API typos in OUR code; it can NOT validate GLSL or visual output.
'use strict';

const stats = { nan: [], renders: 0, drawCalls: 0, compiled: [], errors: [] };
const finite = (n) => Number.isFinite(n);
const EPS = 1e-9;

class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } copy(v) { this.x = v.x; this.y = v.y; return this; } }
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  setScalar(s) { this.x = this.y = this.z = s; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vector3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
  cross(v) { return this.crossVectors(this, v); }
  crossVectors(a, b) { const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x; this.x = x; this.y = y; this.z = z; return this; }
  fromBufferAttribute(a, i) { this.x = a.getX(i); this.y = a.getY(i); this.z = a.getZ(i); return this; }
  applyMatrix4(m) {
    const e = m.elements, x = this.x, y = this.y, z = this.z;
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w; this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w; this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
    return this;
  }
  applyMatrix3(m) { const e = m.elements, x = this.x, y = this.y, z = this.z; this.x = e[0] * x + e[3] * y + e[6] * z; this.y = e[1] * x + e[4] * y + e[7] * z; this.z = e[2] * x + e[5] * y + e[8] * z; return this; }
  applyQuaternion(q) {
    const x = this.x, y = this.y, z = this.z, qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
    this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy; this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz; this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
    return this;
  }
}
class Matrix3 {
  constructor() { this.elements = [1, 0, 0, 0, 1, 0, 0, 0, 1]; }
  getNormalMatrix(m4) {
    const e = m4.elements, a = e[0], b = e[4], c = e[8], d = e[1], f = e[5], g = e[9], h = e[2], i = e[6], j = e[10];
    // inverse of upper-left 3x3
    const A = f * j - g * i, B = g * h - d * j, C = d * i - f * h;
    let det = a * A + b * B + c * C; if (Math.abs(det) < 1e-12) det = 1e-12;
    const id = 1 / det;
    const inv = [A * id, (c * i - b * j) * id, (b * g - c * f) * id, B * id, (a * j - c * h) * id, (c * d - a * g) * id, C * id, (b * h - a * i) * id, (a * f - b * d) * id];
    // transpose (col-major 3x3 as three stores): result = inverse^T
    this.elements = [inv[0], inv[3], inv[6], inv[1], inv[4], inv[7], inv[2], inv[5], inv[8]];
    return this;
  }
}
class Matrix4 {
  constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  compose(p, q, s) {
    const te = this.elements, x = q.x, y = q.y, z = q.z, w = q.w, x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    te[0] = (1 - (yy + zz)) * s.x; te[1] = (xy + wz) * s.x; te[2] = (xz - wy) * s.x; te[3] = 0;
    te[4] = (xy - wz) * s.y; te[5] = (1 - (xx + zz)) * s.y; te[6] = (yz + wx) * s.y; te[7] = 0;
    te[8] = (xz + wy) * s.z; te[9] = (yz - wx) * s.z; te[10] = (1 - (xx + yy)) * s.z; te[11] = 0;
    te[12] = p.x; te[13] = p.y; te[14] = p.z; te[15] = 1;
    return this;
  }
  makeTranslation(x, y, z) { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]; return this; }
  makeScale(x, y, z) { this.elements = [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]; return this; }
}
class Euler {
  constructor(x = 0, y = 0, z = 0, order = 'XYZ') { this.x = x; this.y = y; this.z = z; this.order = order; }
  set(x, y, z, order) { this.x = x; this.y = y; this.z = z; if (order) this.order = order; return this; }
  setFromQuaternion(q, order) {
    // via rotation matrix (XYZ extraction – only order used by the app)
    const x = q.x, y = q.y, z = q.z, w = q.w, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    const m11 = 1 - (yy + zz), m12 = xy - wz, m13 = xz + wy, m22 = 1 - (xx + zz), m23 = yz - wx, m32 = yz + wx, m33 = 1 - (xx + yy);
    this.y = Math.asin(Math.max(-1, Math.min(1, m13)));
    if (Math.abs(m13) < 0.9999999) { this.x = Math.atan2(-m23, m33); this.z = Math.atan2(-m12, m11); } else { this.x = Math.atan2(m32, m22); this.z = 0; }
    this.order = order || 'XYZ';
    return this;
  }
}
class Quaternion {
  constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  setFromEuler(e) {
    const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2), s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2);
    if (e.order === 'YXZ') { this.x = s1 * c2 * c3 + c1 * s2 * s3; this.y = c1 * s2 * c3 - s1 * c2 * s3; this.z = c1 * c2 * s3 - s1 * s2 * c3; this.w = c1 * c2 * c3 + s1 * s2 * s3; }
    else { this.x = s1 * c2 * c3 + c1 * s2 * s3; this.y = c1 * s2 * c3 - s1 * c2 * s3; this.z = c1 * c2 * s3 + s1 * s2 * c3; this.w = c1 * c2 * c3 - s1 * s2 * s3; }
    return this;
  }
  setFromUnitVectors(a, b) {
    let r = a.dot(b) + 1;
    if (r < EPS) { r = 0; if (Math.abs(a.x) > Math.abs(a.z)) { this.x = -a.y; this.y = a.x; this.z = 0; this.w = r; } else { this.x = 0; this.y = -a.z; this.z = a.y; this.w = r; } }
    else { this.x = a.y * b.z - a.z * b.y; this.y = a.z * b.x - a.x * b.z; this.z = a.x * b.y - a.y * b.x; this.w = r; }
    const l = Math.hypot(this.x, this.y, this.z, this.w) || 1; this.x /= l; this.y /= l; this.z /= l; this.w /= l;
    return this;
  }
}
class Color {
  constructor(v) { this.r = 1; this.g = 1; this.b = 1; if (v !== undefined) this.set(v); }
  set(v) { if (v instanceof Color) return this.copy(v); if (typeof v === 'number') { this.r = ((v >> 16) & 255) / 255; this.g = ((v >> 8) & 255) / 255; this.b = (v & 255) / 255; } else throw new Error('Color.set: unsupported ' + v); return this; }
  setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; if (![r, g, b].every(finite)) stats.nan.push('Color.setRGB(' + [r, g, b] + ')\n' + new Error().stack.split('\n').slice(2, 5).join('\n')); return this; }
  setHSL(h, s, l) {
    const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1))); };
    this.r = f(0); this.g = f(8); this.b = f(4); return this;
  }
  copy(c) { this.r = c.r; this.g = c.g; this.b = c.b; return this; }
  lerp(c, t) { this.r += (c.r - this.r) * t; this.g += (c.g - this.g) * t; this.b += (c.b - this.b) * t; return this; }
  multiplyScalar(s) { this.r *= s; this.g *= s; this.b *= s; return this; }
}

/* ------------------------------------------------------------------ attributes / geometry */
class BufferAttribute {
  constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; this._nu = false; this.usage = 0; }
  getX(i) { return this.array[i * this.itemSize]; } getY(i) { return this.array[i * this.itemSize + 1]; } getZ(i) { return this.array[i * this.itemSize + 2]; }
  setX(i, v) { this.array[i * this.itemSize] = v; return this; }
  setUsage(u) { this.usage = u; return this; }
  set needsUpdate(v) {
    if (v) { const a = this.array; for (let i = 0; i < a.length; i++) if (!finite(a[i])) { stats.nan.push('attribute has non-finite value at ' + i + ' (itemSize ' + this.itemSize + ')'); break; } }
    this._nu = v;
  }
  get needsUpdate() { return this._nu; }
}
class Float32BufferAttribute extends BufferAttribute { constructor(arr, size) { super(new Float32Array(arr), size); } }
class InstancedBufferAttribute extends BufferAttribute {}
class BufferGeometry {
  constructor() { this.attributes = {}; this.index = null; this.drawRange = { start: 0, count: Infinity }; this.boundingSphere = null; }
  setAttribute(n, a) { this.attributes[n] = a; return this; }
  getAttribute(n) { return this.attributes[n]; }
  setIndex(i) { this.index = Array.isArray(i) ? new BufferAttribute(new Uint32Array(i), 1) : i; return this; }
  setDrawRange(s, c) { this.drawRange = { start: s, count: c }; }
  computeBoundingSphere() { this.boundingSphere = {}; } computeBoundingBox() {} dispose() {}
  computeVertexNormals() {
    const P = this.attributes.position; if (!P) return;
    const n = new Float32Array(P.count * 3), idx = this.index;
    const tri = (a, b, c) => {
      const ax = P.getX(a), ay = P.getY(a), az = P.getZ(a);
      const ux = P.getX(b) - ax, uy = P.getY(b) - ay, uz = P.getZ(b) - az, vx = P.getX(c) - ax, vy = P.getY(c) - ay, vz = P.getZ(c) - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      [a, b, c].forEach((i) => { n[i * 3] += nx; n[i * 3 + 1] += ny; n[i * 3 + 2] += nz; });
    };
    if (idx) for (let i = 0; i < idx.count; i += 3) tri(idx.array[i], idx.array[i + 1], idx.array[i + 2]);
    else for (let i = 0; i < P.count; i += 3) tri(i, i + 1, i + 2);
    for (let i = 0; i < P.count; i++) { const l = Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) || 1; n[i * 3] /= l; n[i * 3 + 1] /= l; n[i * 3 + 2] /= l; }
    this.attributes.normal = new BufferAttribute(n, 3);
  }
  toNonIndexed() {
    if (!this.index) return this;
    const g = new BufferGeometry(), idx = this.index.array;
    for (const k in this.attributes) {
      const a = this.attributes[k], s = a.itemSize, out = new Float32Array(idx.length * s);
      for (let i = 0; i < idx.length; i++) for (let c = 0; c < s; c++) out[i * s + c] = a.array[idx[i] * s + c];
      g.setAttribute(k, new BufferAttribute(out, s));
    }
    return g;
  }
  _xform(fn) {
    const P = this.attributes.position, N = this.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      const v = [P.getX(i), P.getY(i), P.getZ(i)], r = fn(v, false);
      P.array[i * 3] = r[0]; P.array[i * 3 + 1] = r[1]; P.array[i * 3 + 2] = r[2];
      if (N) { const nv = fn([N.getX(i), N.getY(i), N.getZ(i)], true); N.array[i * 3] = nv[0]; N.array[i * 3 + 1] = nv[1]; N.array[i * 3 + 2] = nv[2]; }
    }
    return this;
  }
  rotateX(a) { const c = Math.cos(a), s = Math.sin(a); return this._xform((v) => [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]); }
  rotateY(a) { const c = Math.cos(a), s = Math.sin(a); return this._xform((v) => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]); }
  translate(x, y, z) { return this._xform((v, isN) => (isN ? v : [v[0] + x, v[1] + y, v[2] + z])); }
}
function geoFrom(pos, idx, uv) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv || new Array((pos.length / 3) * 2).fill(0), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function grid(nx, ny, f) {                         // (nx+1)*(ny+1) vertices, generic quad grid
  const pos = [], idx = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) pos.push(...f(i / nx, j / ny));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  return geoFrom(pos, idx);
}
const Geo = {
  Box(w = 1, h = 1, d = 1) {
    const g = new BufferGeometry(), pos = [], idx = [];
    const faces = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
    faces.forEach((f, k) => {
      const [n, u, v] = f;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pos.push(((n[0] + u[0] * a + v[0] * b) * w) / 2, ((n[1] + u[1] * a + v[1] * b) * h) / 2, ((n[2] + u[2] * a + v[2] * b) * d) / 2);
      idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
    });
    return geoFrom(pos, idx);
  },
  Cylinder(rt = 1, rb = 1, h = 1, rs = 8, hs = 1, open = false, ts = 0, tl = Math.PI * 2) {
    const g = grid(rs, hs, (u, v) => { const r = rt + (rb - rt) * v, th = ts + u * tl; return [r * Math.sin(th), h / 2 - v * h, r * Math.cos(th)]; });
    if (!open) {                                               // simple cap fans
      const P = g.attributes.position, pos = Array.from(P.array), idx = Array.from(g.index.array);
      [[rt, h / 2, 1], [rb, -h / 2, -1]].forEach((cap) => {
        if (cap[0] <= 0) return;
        const c0 = pos.length / 3; pos.push(0, cap[1], 0);
        for (let i = 0; i <= rs; i++) { const th = ts + (i / rs) * tl; pos.push(cap[0] * Math.sin(th), cap[1], cap[0] * Math.cos(th)); }
        for (let i = 0; i < rs; i++) idx.push(c0, c0 + 1 + i, c0 + 2 + i);
      });
      return geoFrom(pos, idx);
    }
    return g;
  },
  Sphere(r = 1, ws = 8, hs = 6) { return grid(ws, hs, (u, v) => [-r * Math.cos(u * Math.PI * 2) * Math.sin(v * Math.PI), r * Math.cos(v * Math.PI), r * Math.sin(u * Math.PI * 2) * Math.sin(v * Math.PI)]); },
  Torus(R = 1, tube = 0.4, rs = 8, ts = 6) { return grid(ts, rs, (u, v) => [(R + tube * Math.cos(v * 6.2832)) * Math.cos(u * 6.2832), (R + tube * Math.cos(v * 6.2832)) * Math.sin(u * 6.2832), tube * Math.sin(v * 6.2832)]); },
  Plane(w = 1, h = 1, ws = 1, hs = 1) { return grid(ws, hs, (u, v) => [(u - 0.5) * w, (0.5 - v) * h, 0]); },
  Circle(r = 1, seg = 8) {
    const pos = [0, 0, 0], idx = [];
    for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; pos.push(r * Math.cos(a), r * Math.sin(a), 0); if (i < seg) idx.push(0, i + 1, i + 2); }
    return geoFrom(pos, idx);
  },
  Ring(ri = 0.5, ro = 1, ts = 8, ps = 1, t0 = 0, tl = Math.PI * 2) { return grid(ts, ps, (u, v) => { const r = ri + (ro - ri) * v, th = t0 + u * tl; return [r * Math.cos(th), r * Math.sin(th), 0]; }); },
  Lathe(points, seg = 12) { const n = points.length - 1; return grid(seg, n, (u, v) => { const p = points[Math.round(v * n)], th = u * Math.PI * 2; return [p.x * Math.sin(th), p.y, p.x * Math.cos(th)]; }); },
};

/* ------------------------------------------------------------------ scene graph */
class Object3D {
  constructor() { this.position = new Vector3(); this.rotation = new Euler(); this.scale = new Vector3(1, 1, 1); this.quaternion = new Quaternion(); this.children = []; this.parent = null; this.visible = true; this.name = ''; this.userData = {}; this.castShadow = false; this.receiveShadow = false; this.frustumCulled = true; this.renderOrder = 0; this.matrixWorld = new Matrix4(); }
  add(...o) { for (const c of o) { if (c === this) throw new Error('add self'); if (c.parent) c.parent.remove(c); c.parent = this; this.children.push(c); } return this; }
  remove(c) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); c.parent = null; } return this; }
  traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); }
  lookAt(v) { this._lookAt = v.clone ? v.clone() : v; }
  translateZ(d) { const ry = this.rotation.y; this.position.x += Math.sin(ry) * d; this.position.z += Math.cos(ry) * d; return this; }
}
class Group extends Object3D {}
class Scene extends Object3D { constructor() { super(); this.fog = null; this.background = null; } }
class Camera extends Object3D {}
class PerspectiveCamera extends Camera { constructor(fov, aspect, near, far) { super(); this.fov = fov; this.aspect = aspect; this.near = near; this.far = far; } updateProjectionMatrix() { if (!finite(this.aspect)) stats.nan.push('camera aspect'); } }
class Mesh extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isMesh = true; } }
class InstancedMesh extends Mesh {
  constructor(g, m, count) { super(g, m); this.count = count; this.instanceMatrix = new BufferAttribute(new Float32Array(count * 16), 16); this.instanceColor = null; this.isInstancedMesh = true; }
  setMatrixAt(i, m) { if (i >= this.count) throw new Error('setMatrixAt out of range'); for (let k = 0; k < 16; k++) { const v = m.elements[k]; if (!finite(v)) { stats.nan.push('InstancedMesh matrix NaN'); break; } this.instanceMatrix.array[i * 16 + k] = v; } }
  setColorAt(i, c) { if (!this.instanceColor) this.instanceColor = new InstancedBufferAttribute(new Float32Array(this.count * 3), 3); this.instanceColor.array[i * 3] = c.r; this.instanceColor.array[i * 3 + 1] = c.g; this.instanceColor.array[i * 3 + 2] = c.b; }
}
class Points extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isPoints = true; } }
class Line extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isLine = true; } }
class Sprite extends Object3D { constructor(m) { super(); this.material = m; this.isSprite = true; this.geometry = { attributes: { position: {} } }; } }
class Light extends Object3D { constructor(color, intensity) { super(); this.color = new Color(color); this.intensity = intensity; this.isLight = true; } }
class HemisphereLight extends Light { constructor(c, g, i) { super(c, i); this.groundColor = new Color(g); } }
class DirectionalLight extends Light { constructor(c, i) { super(c, i); this.target = new Object3D(); this.shadow = { camera: { left: 0, right: 0, top: 0, bottom: 0, near: 0, far: 0 }, mapSize: new Vector2(512, 512), bias: 0, normalBias: 0, map: null }; } }
class PointLight extends Light { constructor(c, i, d, decay) { super(c, i); this.distance = d; this.decay = decay; } }
class FogExp2 { constructor(c, d) { this.color = new Color(c); this.density = d; } }

/* ------------------------------------------------------------------ materials / textures */
const colorProps = ['color', 'emissive'];
const DEFAULT_HOOK = function defaultHook() {};
class Material {
  constructor(params, defaults) {
    Object.assign(this, { opacity: 1, transparent: false, side: 0, depthWrite: true, depthTest: true, fog: true, vertexColors: false, needsUpdate: false, onBeforeCompile: DEFAULT_HOOK }, defaults, params);
    colorProps.forEach((p) => { if (p in this && !(this[p] instanceof Color)) this[p] = new Color(this[p]); });
    if (!('color' in this)) this.color = new Color(0xffffff);
  }
}
class MeshToonMaterial extends Material { constructor(p) { super(p, { emissive: 0x000000, emissiveIntensity: 1, isToon: true }); } }
class MeshBasicMaterial extends Material { constructor(p) { super(p, {}); } }
class SpriteMaterial extends Material { constructor(p) { super(p, {}); } }
class PointsMaterial extends Material { constructor(p) { super(p, { size: 1 }); } }
class LineBasicMaterial extends Material { constructor(p) { super(p, {}); } }
class ShaderMaterial extends Material { constructor(p) { super(p, {}); if (!this.uniforms || !this.vertexShader || !this.fragmentShader) throw new Error('ShaderMaterial needs uniforms/shaders'); } }
class Texture { constructor() { this.offset = new Vector2(); this.repeat = new Vector2(1, 1); this.wrapS = 0; this.wrapT = 0; this.needsUpdate = false; } }
class CanvasTexture extends Texture { constructor(c) { super(); if (!c || typeof c.getContext !== 'function') throw new Error('CanvasTexture needs a canvas'); this.image = c; } }
class DataTexture extends Texture { constructor(data, w, h, format) { super(); if (!data || data.length < w * h) throw new Error('DataTexture data too small'); this.image = { data, width: w, height: h }; this.format = format; } }

/* ------------------------------------------------------------------ renderer */
// A representative MeshToon shader skeleton (chunk names as in r149) used to verify our onBeforeCompile string replacements match.
const TOON_VERT = '#define TOON\nvarying vec3 vViewPosition;\n#include <common>\n#include <uv_pars_vertex>\nvoid main() {\n#include <uv_vertex>\n#include <begin_vertex>\n#include <project_vertex>\nvViewPosition = - mvPosition.xyz;\n}';
const TOON_FRAG = '#define TOON\nuniform vec3 diffuse;\n#include <common>\n#include <color_pars_fragment>\nvoid main() {\nvec4 diffuseColor = vec4( diffuse, opacity );\n#include <color_fragment>\n#include <normal_fragment_begin>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <lights_toon_fragment>\n}';
class WebGLRenderer {
  constructor(o) {
    this.domElement = o && o.canvas; this.shadowMap = { enabled: false, type: 0, autoUpdate: true, needsUpdate: false };
    this.info = { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } }; this.debug = {};
    this._pr = 1; this._size = [1, 1]; this._clear = new Color(); this._compiled = new Set();
  }
  setSize(w, h) { if (!(w > 0 && h > 0)) throw new Error('bad size ' + w + 'x' + h); this._size = [w, h]; }
  setPixelRatio(r) { this._pr = r; } getPixelRatio() { return this._pr; }
  setClearColor(c, a) { this._clear.copy(c instanceof Color ? c : new Color(c)); }
  compile() {}
  _compileMaterial(m, kind) {                                  // simulate the program build + onBeforeCompile
    if (m._built) return; m._built = true;
    if (typeof m.onBeforeCompile === 'function' && m.onBeforeCompile !== DEFAULT_HOOK && m.onBeforeCompile.name !== 'noopHook' && kind === 'toon') {
      const shader = { uniforms: {}, vertexShader: TOON_VERT, fragmentShader: TOON_FRAG };
      m.onBeforeCompile(shader);
      const ok = shader.vertexShader.includes('vSnowPos = ') && shader.fragmentShader.includes('uSnow') && shader.fragmentShader.includes('snowHash');
      if (!ok) stats.errors.push('onBeforeCompile replacements did not match the toon shader skeleton');
      if (!shader.uniforms.uSnow) stats.errors.push('uSnow uniform not registered');
      stats.compiled.push('toon+hook');
    }
  }
  render(scene, camera) {
    if (!(scene instanceof Scene) || !(camera instanceof Camera)) throw new Error('render(scene,camera) bad args');
    stats.renders++; let calls = 0, tris = 0;
    const geos = new Set(), texs = new Set();
    // resource census counts EVERYTHING in the scene (visible or not): stable unless something really leaks
    scene.traverse((o) => { if (o.geometry && o.geometry.attributes) geos.add(o.geometry); if (o.material && o.material.map) texs.add(o.material.map); });
    scene.traverse((o) => {
      if (!o.visible) return;
      let p = o.parent, vis = true; while (p) { if (!p.visible) { vis = false; break; } p = p.parent; } if (!vis) return;
      for (const k of ['x', 'y', 'z']) if (!finite(o.position[k]) || !finite(o.scale[k])) { stats.nan.push('object transform NaN: ' + (o.name || o.constructor.name)); }
      if (o.isMesh || o.isPoints || o.isLine) {
        const g = o.geometry, P = g && g.attributes && g.attributes.position;
        if (!P) throw new Error('drawable without position attribute: ' + (o.name || o.constructor.name));
        if (o.isMesh && g.index) for (let i = 0; i < g.index.count; i++) if (g.index.array[i] >= P.count) throw new Error('index out of range in ' + (o.name || 'mesh'));
        const m = o.material; if (!m) throw new Error('drawable without material: ' + (o.name || 'mesh'));
        if (m.isToon) this._compileMaterial(m, 'toon');
        if (m.vertexColors && !g.attributes.color) throw new Error('material.vertexColors but geometry has no color attribute: ' + (o.name || 'mesh'));
        if (m.map && !(m.map instanceof Texture)) throw new Error('bad map');
        calls++; geos.add(g); if (m.map) texs.add(m.map);
        tris += o.isMesh ? ((g.index ? g.index.count : P.count) / 3) * (o.isInstancedMesh ? o.count : 1) : 0;
        const pa = P.array; if (pa) { for (let i = 0; i < pa.length; i += Math.max(1, (pa.length / 64) | 0)) if (!finite(pa[i])) { stats.nan.push('geometry position NaN in ' + (o.name || o.constructor.name)); break; } }
      } else if (o.isSprite) { calls++; texs.add(o.material.map); }
    });
    this.info.render.calls = calls; this.info.render.triangles = tris; this.info.memory.geometries = geos.size; this.info.memory.textures = texs.size;
    stats.drawCalls = calls;
  }
}

/* ------------------------------------------------------------------ export */
const THREE = {
  Vector2, Vector3, Matrix3, Matrix4, Euler, Quaternion, Color, BufferAttribute, Float32BufferAttribute, InstancedBufferAttribute, BufferGeometry,
  BoxGeometry: function (...a) { return Geo.Box(...a); }, CylinderGeometry: function (...a) { return Geo.Cylinder(...a); },
  ConeGeometry: function (r, h, rs, hs, open, ts, tl) { return Geo.Cylinder(0, r, h, rs, hs, open, ts, tl); },
  SphereGeometry: function (...a) { return Geo.Sphere(...a); },
  IcosahedronGeometry: function (r, d = 0) { return Geo.Sphere(r, 5 + d * 3, 4 + d * 2); }, DodecahedronGeometry: function (r, d = 0) { return Geo.Sphere(r, 5 + d * 3, 4 + d * 2); },
  TorusGeometry: function (...a) { return Geo.Torus(...a); }, PlaneGeometry: function (...a) { return Geo.Plane(...a); },
  CircleGeometry: function (...a) { return Geo.Circle(...a); }, RingGeometry: function (...a) { return Geo.Ring(...a); }, LatheGeometry: function (...a) { return Geo.Lathe(...a); },
  Object3D, Group, Scene, Camera, PerspectiveCamera, Mesh, InstancedMesh, Points, Line, Sprite, HemisphereLight, DirectionalLight, PointLight, FogExp2,
  MeshToonMaterial, MeshBasicMaterial, SpriteMaterial, PointsMaterial, LineBasicMaterial, ShaderMaterial, CanvasTexture, DataTexture, WebGLRenderer,
  RedFormat: 1028, NearestFilter: 1003, RepeatWrapping: 1000, DoubleSide: 2, BackSide: 1, AdditiveBlending: 2, NormalBlending: 1, PCFSoftShadowMap: 2, DynamicDrawUsage: 35048,
  ColorManagement: { enabled: true, legacyMode: false },
};
// `new THREE.BoxGeometry()` with a plain function returning an object works because constructors may return objects.

/* ------------------------------------------------------------------ fake DOM */
function makeCtx2d() {
  const grad = { addColorStop() {} };
  return new Proxy({}, {
    get(t, k) { if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => grad; if (k in t) return t[k]; return () => {}; },
    set(t, k, v) { t[k] = v; return true; },
  });
}
function fakeEl(id, extra) {
  const listeners = {};
  const el = Object.assign({
    id, style: {}, hidden: false, checked: false, value: '0', textContent: '', clientWidth: 960, clientHeight: 600, _attrs: {},
    classList: { _s: new Set(), add(...c) { c.forEach((x) => this._s.add(x)); }, remove(...c) { c.forEach((x) => this._s.delete(x)); }, toggle(c, f) { if (f === undefined ? !this._s.has(c) : f) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); }, removeEventListener() {},
    dispatch(t, ev) { (listeners[t] || []).forEach((fn) => fn(ev)); },
    setAttribute(k, v) { this._attrs[k] = String(v); }, getAttribute(k) { return this._attrs[k] !== undefined ? this._attrs[k] : null; },
    querySelector() { return fakeEl('q'); }, setPointerCapture() {}, releasePointerCapture() {}, focus() {}, appendChild() {},
    getBoundingClientRect() { return { width: this.clientWidth, height: this.clientHeight, left: 0, top: 0 }; },
    getContext() { return makeCtx2d(); },
  }, extra);
  return el;
}
function installDom(w = 960, h = 600) {
  const els = {};
  const seasonBtns = [0, 1, 2, 3].map((i) => fakeEl('season' + i, { _attrs: { 'data-season': String(i) } }));
  global.window = global;
  global.document = {
    readyState: 'complete', body: fakeEl('body'), hidden: false, activeElement: null,
    getElementById(id) { if (!els[id]) els[id] = fakeEl(id, id === 'stage' ? { clientWidth: w, clientHeight: h } : {}); return els[id]; },
    querySelectorAll(sel) { return sel === '[data-season]' ? seasonBtns : []; },
    createElement(tag) { if (tag === 'canvas') return fakeEl('canvas', { width: 0, height: 0 }); return fakeEl(tag); },
    addEventListener() {},
  };
  global.document.getElementById('stage').clientWidth = w; global.document.getElementById('stage').clientHeight = h;
  global.__raf = null;
  global.__winListeners = {};
  global.addEventListener = (t, fn) => { (global.__winListeners[t] = global.__winListeners[t] || []).push(fn); };
  global.requestAnimationFrame = (cb) => { global.__raf = cb; return 1; };
  global.ResizeObserver = class { observe() {} };
  global.devicePixelRatio = 2;
  global.innerWidth = w; global.innerHeight = h;
  global.location = { search: '' };
  global.self = global; global.top = global;
  global.THREE = THREE;
  return { els, seasonBtns };
}

module.exports = { THREE, installDom, stats, finite };
