/* global THREE */
'use strict';

/**
 * Utils — small shared helpers: math, seeded RNG, toon materials, procedural textures
 * and geometry helpers used by every other module.
 */
const Utils = {
  TAU: Math.PI * 2,
  UP: null, // set after THREE is available (see bottom)

  clamp(v, a, b) { return v < a ? a : v > b ? b : v; },
  lerp(a, b, t) { return a + (b - a) * t; },
  /** Hermite smoothstep; works with reversed edges (e0 > e1) too. */
  smoothstep(e0, e1, x) {
    const t = Utils.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  },

  /** Deterministic PRNG (mulberry32) so the island layout is identical on every load. */
  seededRandom(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  // ---------- Toon shading ----------
  _gradients: {},
  /**
   * Builds a stepped gradient map for MeshToonMaterial. The texture is sampled with
   * N·L on the x axis; each texel is one light band → the classic cel-shaded look.
   */
  toonGradient(steps = 4) {
    if (this._gradients[steps]) return this._gradients[steps];
    const bands = steps === 3 ? [0.45, 0.75, 1.0] : [0.42, 0.64, 0.86, 1.0];
    const data = new Uint8Array(steps * 4);
    for (let i = 0; i < steps; i++) {
      const v = Math.round(bands[Math.min(i, bands.length - 1)] * 255);
      data[i * 4 + 0] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, steps, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    this._gradients[steps] = tex;
    return tex;
  },

  /** Factory for a cel-shaded material. `opts` are passed through to MeshToonMaterial. */
  toon(color, opts = {}) {
    const steps = opts.steps || 4;
    const params = Object.assign({ color, gradientMap: this.toonGradient(steps) }, opts);
    delete params.steps;
    return new THREE.MeshToonMaterial(params);
  },

  // ---------- Procedural textures ----------
  /** Soft radial sprite (used for snow, mist, sun/moon glow). `hard` = radius of the solid core. */
  softCircleTexture(size = 64, hard = 0.0) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    if (hard > 0) g.addColorStop(hard, 'rgba(255,255,255,1)');
    g.addColorStop(Math.min(1, hard + (1 - hard) * 0.55), 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    return tex;
  },

  // ---------- Geometry helpers ----------
  /** Flat maple-ish leaf outline used for the autumn particle instances. */
  leafGeometry(scale = 0.55) {
    const s = new THREE.Shape();
    const pts = [
      [0, -0.5], [0.18, -0.15], [0.5, -0.2], [0.32, 0.1], [0.45, 0.45], [0.12, 0.3],
      [0, 0.6], [-0.12, 0.3], [-0.45, 0.45], [-0.32, 0.1], [-0.5, -0.2], [-0.18, -0.15]
    ];
    s.moveTo(pts[0][0] * scale, pts[0][1] * scale);
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0] * scale, pts[i][1] * scale);
    s.closePath();
    return new THREE.ShapeGeometry(s);
  },

  /** Cylinder connecting two points (struts, cables, legs). */
  cylinderBetween(a, b, radius, material, segments = 8) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(radius, radius, len, segments, 1);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(Utils.UP, dir.normalize());
    return mesh;
  },

  /** Multiplies the radial (x,z) component of every vertex by fn(angle, y, r). */
  displaceRadial(geometry, fn) {
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 1e-4) continue;
      const f = fn(Math.atan2(z, x), y, r);
      pos.setXYZ(i, x * f, y, z * f);
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
    return geometry;
  },

  /** Convenience: mesh with shadow flags. */
  mesh(geometry, material, cast = true, receive = true) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    return m;
  },

  /** Writes Σ w[i]·colors[i] into `out` (colors are linear THREE.Color). */
  blendColors(out, colors, weights) {
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < colors.length; i++) {
      r += colors[i].r * weights[i]; g += colors[i].g * weights[i]; b += colors[i].b * weights[i];
    }
    return out.setRGB(r, g, b);
  },

  formatClock(hour) {
    const h = Math.floor(hour) % 24;
    const m = Math.floor((hour - Math.floor(hour)) * 60);
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
};

Utils.UP = new THREE.Vector3(0, 1, 0);

/* Shared materials whose emissive intensity is driven by the night-light controller. */
Utils.shared = {
  window: Utils.toon(0xf6e7c4, { emissive: 0xffc466, emissiveIntensity: 0 }),
  lamp: Utils.toon(0xfff3d0, { emissive: 0xffd27a, emissiveIntensity: 0 }),
  snow: Utils.toon(0xf7fbff, { steps: 3 }),
  rock: Utils.toon(0x7d5b45),
  stone: Utils.toon(0xe8dcc3),
  steelDark: Utils.toon(0x2b303a)
};
