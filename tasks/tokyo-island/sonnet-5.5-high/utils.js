'use strict';
/* ==========================================================================
 * utils.js — small math helpers, seeded RNG, toon-material factory and
 * geometry helpers (merge / flat-shade / beams / outlines) shared by all
 * modules. Loaded as a classic script so the project also works from file://.
 * ========================================================================== */

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Deterministic PRNG (mulberry32) so the island always looks the same. */
function makeRng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Position-based hash in [0,1) — gives identical jitter to duplicate vertices. */
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/* ---------- Toon material factory -------------------------------------- */

let _gradientMap = null;
/** 4-step ramp texture => strong cel-shaded bands for every MeshToonMaterial. */
function getGradientMap() {
  if (_gradientMap) return _gradientMap;
  const steps = [78, 140, 205, 255];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  });
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _gradientMap = tex;
  return tex;
}

function toon(color, opts) {
  return new THREE.MeshToonMaterial(Object.assign({ color: color, gradientMap: getGradientMap() }, opts || {}));
}

/* ---------- Soft glow sprite texture ------------------------------------ */

let _glowTex = null;
function getGlowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.2, 'rgba(255,255,255,0.65)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}

/* ---------- Geometry helpers -------------------------------------------- */

/**
 * Merge many geometries into one BufferGeometry (=> one draw call).
 * Handles indexed / non-indexed input and optional vertex colours.
 */
function mergeGeoms(list) {
  let vc = 0, ic = 0, hasColor = false;
  for (const g of list) {
    const n = g.attributes.position.count;
    vc += n;
    ic += g.index ? g.index.count : n;
    if (g.attributes.color) hasColor = true;
  }
  const pos = new Float32Array(vc * 3);
  const nor = new Float32Array(vc * 3);
  const uv = new Float32Array(vc * 2);
  const col = hasColor ? new Float32Array(vc * 3).fill(1) : null;
  const idx = vc > 65535 ? new Uint32Array(ic) : new Uint16Array(ic);
  let vo = 0, io = 0;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, vo * 2);
    if (col && g.attributes.color) col.set(g.attributes.color.array, vo * 3);
    if (g.index) {
      const gi = g.index.array;
      for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
      io += gi.length;
    } else {
      for (let i = 0; i < n; i++) idx[io + i] = vo + i;
      io += n;
    }
    vo += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  list.forEach((g) => g.dispose());
  return out;
}

/** Give a geometry hard (faceted) normals => low-poly "paper craft" look. */
function flatShade(geom) {
  let g = geom;
  if (g.index) {
    g = geom.toNonIndexed();
    geom.dispose();
  }
  g.computeVertexNormals();
  return g;
}

const _tmpM = new THREE.Matrix4();
const _tmpQ = new THREE.Quaternion();
const _tmpE = new THREE.Euler();
const _tmpV = new THREE.Vector3();
const _tmpS = new THREE.Vector3();

/** Bake position / rotation / scale into a geometry (for merging). */
function xform(geom, x, y, z, rx, ry, rz, sx, sy, sz) {
  _tmpE.set(rx || 0, ry || 0, rz || 0);
  _tmpQ.setFromEuler(_tmpE);
  _tmpV.set(x || 0, y || 0, z || 0);
  _tmpS.set(sx === undefined ? 1 : sx, sy === undefined ? (sx === undefined ? 1 : sx) : sy, sz === undefined ? (sx === undefined ? 1 : sx) : sz);
  _tmpM.compose(_tmpV, _tmpQ, _tmpS);
  geom.applyMatrix4(_tmpM);
  return geom;
}

const _UP = new THREE.Vector3(0, 1, 0);
/** Cylinder "beam" from point a to point b (used for the tower lattice). */
function beamGeometry(a, b, radius, segments) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(radius, radius, len, segments || 5, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(_UP, dir.normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Paint a vertical colour gradient into a 'color' attribute. */
function paintByHeight(geom, topHex, bottomHex, y0, y1, variation, rng) {
  const g = geom;
  const p = g.attributes.position;
  const cTop = new THREE.Color(topHex), cBot = new THREE.Color(bottomHex), c = new THREE.Color();
  const arr = new Float32Array(p.count * 3);
  const faceVar = new Map();
  for (let i = 0; i < p.count; i++) {
    const t = clamp((p.getY(i) - y0) / (y1 - y0), 0, 1);
    c.copy(cBot).lerp(cTop, t);
    let v = 1;
    if (variation) {
      // one brightness value per triangle (non-indexed geometry) => faceted colour patches
      const f = Math.floor(i / 3);
      if (!faceVar.has(f)) faceVar.set(f, 1 + (rng() - 0.5) * variation);
      v = faceVar.get(f);
    }
    arr[i * 3] = c.r * v;
    arr[i * 3 + 1] = c.g * v;
    arr[i * 3 + 2] = c.b * v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/* ---------- Cartoon outline (inverted hull) ------------------------------ */

const OUTLINE_MATERIAL = new THREE.MeshBasicMaterial({ color: 0x2a1c3d, side: THREE.BackSide });
/** Adds a slightly scaled back-face copy => cheap comic ink outline. */
function addOutline(mesh, thickness) {
  const o = new THREE.Mesh(mesh.geometry, OUTLINE_MATERIAL);
  o.scale.setScalar(1 + (thickness === undefined ? 0.05 : thickness));
  o.name = 'outline';
  o.matrixAutoUpdate = true;
  mesh.add(o);
  return o;
}

function shadowAll(obj, cast, receive) {
  obj.traverse((o) => {
    if (o.isMesh && o.name !== 'outline') {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
}
