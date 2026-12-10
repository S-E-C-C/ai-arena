/* =============================================================================
 * utils.js — Shared math / color / texture helpers
 * -----------------------------------------------------------------------------
 * Everything the scene needs that is NOT tied to a specific object. Procedural
 * textures (toon ramp, soft sprite, leaf / petal silhouettes) are generated on a
 * <canvas> so the project has ZERO external image dependencies.
 *
 * Classic-script friendly: helpers are plain global functions; classes/objects
 * are also registered on window.APP so main.js can pull them out explicitly.
 * ========================================================================== */
window.APP = window.APP || {};

// `var` (not const) so these are genuine window-level globals shared by every
// classic <script> that the loader injects, regardless of execution timing.
var TWO_PI = Math.PI * 2;

/* ----------------------------- math helpers ------------------------------ */

function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }

function lerp(a, b, t) { return a + (b - a) * t; }

// Classic Hermite smoothstep over [e0,e1]; used everywhere for soft fades.
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Ken-Perlin smootherstep (zero 1st & 2nd derivative at ends) — silkier ramps.
function smootherstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function randRange(a, b) { return a + Math.random() * (b - a); }
function randInt(a, b) { return Math.floor(randRange(a, b + 1)); }

// Frame-rate independent exponential smoothing factor.
// `rate` ~ how fast to approach target (higher = snappier). dt in seconds.
function damp01(rate, dt) { return 1 - Math.exp(-rate * dt); }

// Wrap a value into [0, m)
function wrap(x, m) { return ((x % m) + m) % m; }

/* ---------------------------- scratch objects ----------------------------
 * Reused every frame so the hot animation loop performs no allocations
 * (prevents GC hitches during long runs — a core requirement). */
const _s = {
  colA: null, colB: null, colC: null,
  v1: null, v2: null,
  q1: null, m1: null, sc: null,
};
// Global alias so every module can share the same scratch pool (window-level
// global, visible to all classic scripts the loader injects).
var scratch = _s;
function initScratch() {
  _s.colA = new THREE.Color();
  _s.colB = new THREE.Color();
  _s.colC = new THREE.Color();
  _s.v1 = new THREE.Vector3();
  _s.v2 = new THREE.Vector3();
  _s.q1 = new THREE.Quaternion();
  _s.m1 = new THREE.Matrix4();
  _s.sc = new THREE.Vector3(1, 1, 1);
}

/* --------------------------- texture factories --------------------------- */

/**
 * Toon ramp used as MeshToonMaterial.gradientMap. A tiny N-step 1-D texture with
 * NearestFilter produces the hard cel-shading bands that define the cartoon look.
 * We bias the steps so there is a generous bright plateau (cheerful, not murky).
 */
function makeToonGradientTexture(steps) {
  steps = steps || 4;
  const data = new Uint8Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    // ease toward bright so lit faces stay vivid; dark band stays readable
    data[i] = Math.round(clamp(Math.pow(t, 0.8), 0, 1) * 255);
  }
  const tex = new THREE.DataTexture(data, steps, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial white disc — snow flakes, light glows, mist puffs. */
function makeSoftCircleTexture(size) {
  size = size || 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  grd.addColorStop(0.0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

/**
 * White leaf / petal silhouette drawn on canvas, used as MeshToonMaterial.alphaMap
 * on an InstancedMesh (per-instance tint supplies the colour). kind: 'maple'|'petal'.
 * A maple shape is built from a 5-lobe polar curve; a petal is a soft ellipse.
 */
function makeLeafTexture(kind) {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.clearRect(0, 0, s, s);
  g.translate(s / 2, s / 2);
  g.fillStyle = '#ffffff';

  if (kind === 'maple') {
    const R = 26;
    g.beginPath();
    for (let i = 0; i <= 96; i++) {
      const t = (i / 96) * TWO_PI;
      // |cos(2.5t)| completes 5 humps over a full turn -> 5 maple lobes.
      const lobe = Math.abs(Math.cos(2.5 * t));
      const r = R * (0.42 + 0.58 * Math.pow(lobe, 0.65));
      const x = Math.cos(t - Math.PI / 2) * r;
      const y = Math.sin(t - Math.PI / 2) * r;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    g.fillRect(-1.5, 16, 3, 14); // stem
  } else { // petal
    g.beginPath();
    g.ellipse(0, -2, 11, 19, 0, 0, TWO_PI);
    g.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

/* ------------------------------ registry --------------------------------- */
Object.assign(window.APP, {
  TWO_PI, clamp, lerp, smoothstep, smootherstep, randRange, randInt,
  damp01, wrap, initScratch, scratch: _s,
  makeToonGradientTexture, makeSoftCircleTexture, makeLeafTexture,
});
