/* utils.js
 * Shared helpers used by every other script. Loaded first (see index.html).
 * Plain (non-module) scripts: everything lives in the global scope, THREE comes from the CDN.
 */

const TAU = Math.PI * 2;

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Hermite smoothstep. Also works for reversed ramps (edge0 > edge1),
 * which is handy for "fade out as the sun goes up" style curves.
 */
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Small seeded PRNG (mulberry32). Used for procedural geometry so the island
 * looks identical on every load, while Math.random() drives runtime particles.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let _toonGradient = null;

/**
 * Three-step ramp for MeshToonMaterial (cel shading). Nearest filtering turns the
 * gradient into hard bands. Created once and shared by every toon material.
 */
function getToonGradient() {
  if (!_toonGradient) {
    const data = new Uint8Array([
      96, 96, 96, 255,
      160, 160, 160, 255,
      224, 224, 224, 255,
      255, 255, 255, 255,
    ]);
    const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    _toonGradient = tex;
  }
  return _toonGradient;
}

/** Soft radial-gradient texture used for sun/moon glow and mist puffs. */
function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}
