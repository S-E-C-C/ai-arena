'use strict';
/* =========================================================================
 * core.js — shared helpers used by every module:
 *   • math utilities (clamp / lerp / smoothstep / frame-rate independent damp)
 *   • deterministic RNG so the island layout is identical on every load
 *   • toon material factory + shared material cache
 *   • geometry cache, mesh helpers, outline ("inverted hull") helper
 *   • InstanceBatch: collects many static copies of a mesh → 1 draw call
 *   • procedural canvas textures (no external image assets)
 * ========================================================================= */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/**
 * Exponential smoothing that behaves the same at 30 fps or 144 fps:
 * the remaining distance shrinks by e^(-lambda·dt) every frame.
 */
const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));

/** Cheap smooth pseudo-noise in [-1, 1] built from summed sines (continuous, seam-free). */
const noise3 = (x, y, z) =>
  Math.sin(x * 1.7 + y * 3.1 + z * 2.3) * 0.5 +
  Math.sin(x * 4.3 - z * 1.9 + y * 2.7) * 0.3 +
  Math.sin(y * 5.1 + z * 3.7 - x * 2.2) * 0.2;

/** mulberry32 — tiny deterministic PRNG. */
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = makeRng(0x1859);              // Big Ben's clock started in 1859 :)
const rand = (a = 0, b = 1) => a + (b - a) * rng();
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(rng() * arr.length) % arr.length];

/* -------------------------------------------------------------------------
 * Materials
 * ------------------------------------------------------------------------- */
const Mats = {
  gradient: null,
  outline: null,
  _cache: new Map(),

  init() {
    // 3-step gradient map → crisp cel-shading bands for MeshToonMaterial.
    const data = new Uint8Array([
      96, 96, 104, 255,
      172, 172, 178, 255,
      255, 255, 255, 255,
    ]);
    const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    this.gradient = tex;
    // Shared outline material for the inverted-hull cartoon outlines.
    this.outline = new THREE.MeshBasicMaterial({ color: 0x2a2140, side: THREE.BackSide });
  },

  /** New (unshared) toon material. */
  toon(color, extra = {}) {
    return new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: this.gradient }, extra));
  },

  /** Shared toon material by name — created once, reused everywhere. */
  get(name, color = 0xffffff, extra = {}) {
    let m = this._cache.get(name);
    if (!m) {
      m = this.toon(color, extra);
      this._cache.set(name, m);
    }
    return m;
  },
};

/* -------------------------------------------------------------------------
 * Geometry cache — identical primitives share one BufferGeometry.
 * ------------------------------------------------------------------------- */
const Geo = {
  _c: new Map(),
  _get(key, make) {
    let g = this._c.get(key);
    if (!g) { g = make(); this._c.set(key, g); }
    return g;
  },
  box(w, h, d) { return this._get(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d)); },
  cyl(rt, rb, h, s = 12) { return this._get(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s)); },
  cone(r, h, s = 8) { return this._get(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s)); },
  /** 4-sided pyramid whose square base is axis-aligned. */
  pyramid(r, h) {
    return this._get(`p${r},${h}`, () => {
      const g = new THREE.ConeGeometry(r, h, 4);
      g.rotateY(Math.PI / 4);
      return facet(g);
    });
  },
  sphere(r, ws = 16, hs = 12) { return this._get(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs)); },
  ico(r, detail = 1) { return this._get(`i${r},${detail}`, () => facet(new THREE.IcosahedronGeometry(r, detail))); },
  /** Triangular prism (roof) — ridge runs along X, base width along Z. */
  prism(len, w, h) {
    return this._get(`r${len},${w},${h}`, () => {
      const s = new THREE.Shape();
      s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
      g.translate(0, 0, -len / 2);
      g.rotateY(Math.PI / 2);
      return g;
    });
  },
};

/** Convert to flat-shaded facets (MeshToonMaterial has no flatShading flag). */
function facet(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  return g;
}

/** Create a mesh, position it and optionally parent it. */
function mesh(geo, mat, x = 0, y = 0, z = 0, parent = null, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}

const _bb = new THREE.Box3();
const _bbSize = new THREE.Vector3();
const _bbCenter = new THREE.Vector3();
/**
 * Cartoon outline via the "inverted hull" trick: a slightly enlarged copy of
 * the mesh rendered with back faces only in a dark colour. Thickness is
 * constant per axis because each axis is scaled by its own extent.
 */
function addOutline(m, thickness = 0.05) {
  const geo = m.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  _bb.copy(geo.boundingBox);
  _bb.getSize(_bbSize);
  _bb.getCenter(_bbCenter);
  const o = new THREE.Mesh(geo, Mats.outline);
  const sx = 1 + (2 * thickness) / Math.max(_bbSize.x, 0.01);
  const sy = 1 + (2 * thickness) / Math.max(_bbSize.y, 0.01);
  const sz = 1 + (2 * thickness) / Math.max(_bbSize.z, 0.01);
  o.scale.set(sx, sy, sz);
  // scale around the bounding-box centre, not the origin
  o.position.set(_bbCenter.x * (1 - sx), _bbCenter.y * (1 - sy), _bbCenter.z * (1 - sz));
  o.castShadow = false;
  o.receiveShadow = false;
  o.raycast = () => {};
  m.add(o);
  return m;
}

/**
 * Collects transforms for many static copies of one geometry/material and
 * turns them into a single InstancedMesh (one draw call).
 */
class InstanceBatch {
  constructor(geo, mat, { cast = true, receive = true } = {}) {
    this.geo = geo;
    this.mat = mat;
    this.cast = cast;
    this.receive = receive;
    this.items = [];
    this.mesh = null;
  }
  /** Add an instance. `s` may be a number or [sx, sy, sz]; rot is [rx, ry, rz] or a y angle. */
  add(x, y, z, rot = 0, s = 1, color = null) {
    this.items.push({ x, y, z, rot, s, color });
    return this.items.length - 1;
  }
  build(parent) {
    if (!this.items.length) return null;
    const im = new THREE.InstancedMesh(this.geo, this.mat, this.items.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    this.items.forEach((it, i) => {
      if (Array.isArray(it.rot)) e.set(it.rot[0], it.rot[1], it.rot[2]);
      else e.set(0, it.rot, 0);
      q.setFromEuler(e);
      p.set(it.x, it.y, it.z);
      if (Array.isArray(it.s)) sc.set(it.s[0], it.s[1], it.s[2]); else sc.setScalar(it.s);
      m.compose(p, q, sc);
      im.setMatrixAt(i, m);
      if (it.color !== null) im.setColorAt(i, col.set(it.color));
    });
    im.castShadow = this.cast;
    im.receiveShadow = this.receive;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    parent.add(im);
    this.mesh = im;
    return im;
  }
}

/** Orient a unit-height Y cylinder between two points (beams, legs, cables). */
function beam(a, b, radius, mat, parent, segs = 6) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const m = new THREE.Mesh(Geo.cyl(radius, radius, 1, segs), mat);
  m.scale.set(1, len, 1);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/* -------------------------------------------------------------------------
 * Procedural canvas textures (no external images needed)
 * ------------------------------------------------------------------------- */
function canvasTexture(w, h, draw, repeat = false) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}

const Tex = {
  _c: new Map(),
  _get(key, make) {
    let t = this._c.get(key);
    if (!t) { t = make(); this._c.set(key, t); }
    return t;
  },

  /** Soft round dot — particles. */
  dot() {
    return this._get('dot', () => canvasTexture(64, 64, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.45, 'rgba(255,255,255,0.9)');
      gr.addColorStop(0.75, 'rgba(255,255,255,0.35)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    }));
  },

  /** Wide soft glow — halos around lights, sun & moon. */
  glow() {
    return this._get('glow', () => canvasTexture(128, 128, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.18, 'rgba(255,255,255,0.75)');
      gr.addColorStop(0.45, 'rgba(255,255,255,0.22)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    }));
  },

  /** Cartoon snowflake: bright core + six little arms. */
  snowflake() {
    return this._get('snow', () => canvasTexture(64, 64, (g, w) => {
      const c = w / 2;
      const gr = g.createRadialGradient(c, c, 0, c, c, c);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.3, 'rgba(255,255,255,0.85)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 3; g.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.cos(a) * 26, c + Math.sin(a) * 26); g.stroke();
      }
    }));
  },

  /** Puffy mist blob — built from several overlapping soft circles. */
  mist() {
    return this._get('mist', () => canvasTexture(128, 128, (g, w) => {
      const r2 = makeRng(77);
      for (let i = 0; i < 9; i++) {
        const x = w * (0.28 + r2() * 0.44), y = w * (0.35 + r2() * 0.3), r = w * (0.16 + r2() * 0.18);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(255,255,255,0.55)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, w, w);
      }
    }));
  },

  /** Big Ben clock face: cream dial, gothic tracery, bold hour marks. */
  clockFace() {
    return this._get('clock', () => canvasTexture(256, 256, (g, w) => {
      const c = w / 2;
      g.fillStyle = '#2b2440'; g.beginPath(); g.arc(c, c, c, 0, TAU); g.fill();
      g.fillStyle = '#fff4d2'; g.beginPath(); g.arc(c, c, c - 12, 0, TAU); g.fill();
      // tracery spokes
      g.strokeStyle = 'rgba(150,120,80,0.35)'; g.lineWidth = 2;
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        g.beginPath(); g.moveTo(c + Math.cos(a) * 30, c + Math.sin(a) * 30);
        g.lineTo(c + Math.cos(a) * (c - 40), c + Math.sin(a) * (c - 40)); g.stroke();
      }
      g.beginPath(); g.arc(c, c, 30, 0, TAU); g.stroke();
      // chapter ring
      g.strokeStyle = '#c9952d'; g.lineWidth = 6;
      g.beginPath(); g.arc(c, c, c - 22, 0, TAU); g.stroke();
      g.strokeStyle = '#2b2440'; g.lineWidth = 3;
      g.beginPath(); g.arc(c, c, c - 42, 0, TAU); g.stroke();
      // hour marks
      g.fillStyle = '#2b2440';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        g.save(); g.translate(c, c); g.rotate(a);
        g.fillRect(-4, -(c - 24), 8, i % 3 === 0 ? 22 : 16);
        g.restore();
      }
      g.fillStyle = '#c9952d'; g.beginPath(); g.arc(c, c, 9, 0, TAU); g.fill();
    }));
  },

  /** Vertical white streaks — scrolled on the waterfall. */
  streaks() {
    return this._get('streaks', () => canvasTexture(64, 256, (g, w, h) => {
      g.fillStyle = '#7fd0f0'; g.fillRect(0, 0, w, h);
      const r2 = makeRng(5);
      for (let i = 0; i < 40; i++) {
        const x = r2() * w, y = r2() * h, len = 20 + r2() * 70, lw = 1 + r2() * 3;
        g.strokeStyle = `rgba(255,255,255,${0.35 + r2() * 0.55})`;
        g.lineWidth = lw;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + len); g.stroke();
        if (y + len > h) { g.beginPath(); g.moveTo(x, y - h); g.lineTo(x, y + len - h); g.stroke(); }
      }
    }, true));
  },

  /** Asphalt with a dashed centre line (v runs along the road). */
  road() {
    return this._get('road', () => canvasTexture(64, 64, (g, w, h) => {
      g.fillStyle = '#6d6a82'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#8a87a0'; g.fillRect(0, 0, 4, h); g.fillRect(w - 4, 0, 4, h);
      g.fillStyle = '#fff6d8'; g.fillRect(w / 2 - 2, 6, 4, 26);
    }, true));
  },

  /** Moon with soft craters. */
  moon() {
    return this._get('moon', () => canvasTexture(128, 64, (g, w, h) => {
      g.fillStyle = '#f6f2df'; g.fillRect(0, 0, w, h);
      const r2 = makeRng(9);
      for (let i = 0; i < 16; i++) {
        g.fillStyle = `rgba(200,190,160,${0.25 + r2() * 0.35})`;
        g.beginPath(); g.arc(r2() * w, r2() * h, 3 + r2() * 9, 0, TAU); g.fill();
      }
    }));
  },

  /** Simplified Union flag for Victoria Tower. */
  flag() {
    return this._get('flag', () => canvasTexture(96, 48, (g, w, h) => {
      g.fillStyle = '#1f3f8f'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#fff'; g.lineWidth = 10;
      g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke();
      g.strokeStyle = '#d72b2b'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke();
      g.fillStyle = '#fff'; g.fillRect(w / 2 - 9, 0, 18, h); g.fillRect(0, h / 2 - 9, w, 18);
      g.fillStyle = '#d72b2b'; g.fillRect(w / 2 - 5, 0, 10, h); g.fillRect(0, h / 2 - 5, w, 10);
    }));
  },
};

/** Additive glow sprite (halo) used for lamps, clock faces, sun & moon. */
function makeHalo(color, scale, parent, opacity = 0) {
  const mat = new THREE.SpriteMaterial({
    map: Tex.glow(), color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(scale);
  s.raycast = () => {};
  if (parent) parent.add(s);
  return s;
}
