/* ==========================================================================
 * Floating London — a cartoon floating island with four seasons of weather
 * and a 15-second day / night cycle.  Plain Three.js (r149), no build step.
 *
 * Contents
 *   1. Utilities & configuration
 *   2. SeasonController      – season schedule + smooth blending of parameters
 *   3. Textures, toon materials, MeshBuilder (static geometry batching)
 *   4. World                 – layout maths: terrain height, river, bridges, road
 *   5. LandmarkLights        – staggered on/off fading of all night lighting
 *   6. Island                – terrain, rock, river, waterfall
 *   7. BigBen, LondonEye, TowerBridge, WestminsterBridge (landmarks)
 *   8. Roads / Traffic / City / Vegetation / Clouds / Balloon
 *   9. DayNightCycle         – sky, sun & moon, light key-frames
 *  10. WeatherSystem         – pooled particles: leaves, petals, snow, rain, mist
 *  11. OrbitCameraController – drag-to-rotate camera
 *  12. AmbientAudio          – procedural Web Audio ambience
 *  13. HUD                   – DOM overlay
 *  14. App                   – bootstrap + requestAnimationFrame loop
 * ========================================================================== */
(function () {
'use strict';

const THREE = window.THREE;
const errorBox = document.getElementById('error');
function showError(msg) {
  if (errorBox) { errorBox.hidden = false; errorBox.textContent = msg; }
}
if (!THREE) { showError('Three.js failed to load.'); return; }

/* ==========================================================================
 * 1. Utilities & configuration
 * ========================================================================== */
const TAU = Math.PI * 2;
const V3 = THREE.Vector3;
const Y_AXIS = new V3(0, 1, 0);
const C = (hex) => new THREE.Color(hex);

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth01 = (t) => t * t * (3 - 2 * t);
const smoothstep = (a, b, x) => smooth01(clamp((x - a) / (b - a), 0, 1));
/** Frame-rate independent exponential approach. */
const damp = (cur, target, lambda, dt) => lerp(cur, target, 1 - Math.exp(-lambda * dt));
const moveToward = (cur, target, step) =>
  cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step);

/** Small seeded PRNG so the island layout is identical on every load. */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(1859); // 1859: the year Big Ben first chimed
const rand = (a = 1, b) => (b === undefined ? rng() * a : a + rng() * (b - a));
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
/** Runtime (non-layout) randomness for particles. */
const rnd = (a, b) => a + Math.random() * (b - a);

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
/** Smooth 2D value noise in [0, 1]. */
function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = smooth01(x - ix), fy = smooth01(y - iy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

const CONFIG = {
  dayLength: 15,        // seconds for one full day → dusk → night → dawn rotation
  seasonLength: 20,     // seconds each season is held when auto-cycling
  seasonBlend: 4.5,     // seconds a season cross-fade takes
  noonAt: 0.2,          // day-time (0..1) at which the sun is highest
  lightsOnAt: 0.38,     // dusk begins  → landmark lights switch on
  lightsOffAt: 0.865,   // just before dawn (0.88) → lights switch off
  islandRadius: 24,
  pools: { leaves: 720, petals: 220, snow: 2400, rain: 700, fireflies: 70 },
};

/** Day phases shown in the HUD: [name, start] in day-time units (0..1). */
const PHASES = [
  { name: 'Day', start: 0.97 },
  { name: 'Dusk', start: 0.38 },
  { name: 'Night', start: 0.52 },
  { name: 'Dawn', start: 0.88 },
];
function phaseIndexAt(t) {
  if (t < 0.38 || t >= 0.97) return 0;
  if (t < 0.52) return 1;
  if (t < 0.88) return 2;
  return 3;
}

/* ==========================================================================
 * 2. Seasons
 * Every season is a bag of numbers and colours.  The SeasonController keeps a
 * weight per season and exposes `blend`, the weighted mix of all of them, so
 * every other system reads one smooth set of values and never has to know
 * that a transition is happening.
 * ========================================================================== */
const SEASONS = [
  { key: 'spring', name: 'Spring', ui: '#ff9ec4',
    ground: '#8fd672', bank: '#e8d9a6', sunColor: '#fff4de', skyTint: '#d6ebee', cloudTint: '#f1f5fa',
    skyTintAmt: 0.42, fogDensity: 0.0105, sunI: 0.5, hemiMul: 1.08, cloudiness: 0.9, wind: 0.55,
    flowers: 1, snowCover: 0, petals: 1, rain: 0.6, leaves: 0, snow: 0, mist: 1, fireflies: 0, ice: 0, flow: 1 },
  { key: 'summer', name: 'Summer', ui: '#ffd24a',
    ground: '#62c647', bank: '#f1de9e', sunColor: '#fff0c2', skyTint: '#1c84ff', cloudTint: '#ffffff',
    skyTintAmt: 0.3, fogDensity: 0.0028, sunI: 0.72, hemiMul: 1.0, cloudiness: 0.42, wind: 0.3,
    flowers: 0.85, snowCover: 0, petals: 0, rain: 0, leaves: 0, snow: 0, mist: 0, fireflies: 1, ice: 0, flow: 1 },
  { key: 'autumn', name: 'Autumn', ui: '#ff8a3c',
    ground: '#c9b150', bank: '#dcc48e', sunColor: '#ffd6a0', skyTint: '#f1c9a0', cloudTint: '#fff1e2',
    skyTintAmt: 0.2, fogDensity: 0.0058, sunI: 0.62, hemiMul: 0.96, cloudiness: 0.62, wind: 1.0,
    flowers: 0.12, snowCover: 0, petals: 0, rain: 0, leaves: 1, snow: 0, mist: 0.18, fireflies: 0, ice: 0, flow: 0.9 },
  { key: 'winter', name: 'Winter', ui: '#a9dcff',
    ground: '#f3f7fc', bank: '#e2ebf4', sunColor: '#eaf2ff', skyTint: '#cfdbe8', cloudTint: '#e9eef5',
    skyTintAmt: 0.5, fogDensity: 0.0088, sunI: 0.46, hemiMul: 1.1, cloudiness: 0.85, wind: 0.7,
    flowers: 0, snowCover: 1, petals: 0, rain: 0, leaves: 0, snow: 1, mist: 0.3, fireflies: 0, ice: 1, flow: 0.2 },
];
const SEASON_COLOR_KEYS = ['ground', 'bank', 'sunColor', 'skyTint', 'cloudTint'];
const SEASON_NUM_KEYS = ['skyTintAmt', 'fogDensity', 'sunI', 'hemiMul', 'cloudiness', 'wind', 'flowers',
  'snowCover', 'petals', 'rain', 'leaves', 'snow', 'mist', 'fireflies', 'ice', 'flow'];
SEASONS.forEach((s) => SEASON_COLOR_KEYS.forEach((k) => { s[k] = C(s[k]); }));

class SeasonController {
  constructor() {
    this.index = 0;          // season currently targeted
    this.timer = 0;          // seconds spent in the current season (auto mode)
    this.auto = true;
    this.raw = [1, 0, 0, 0]; // linear 0..1 progress per season
    this.w = [1, 0, 0, 0];   // eased + normalised weights (sum = 1)
    this.changed = true;     // true on frames where the weights moved
    this.blend = {};
    SEASON_COLOR_KEYS.forEach((k) => { this.blend[k] = new THREE.Color(); });
    this._mix();
  }

  setSeason(i, lock = true) {
    this.index = ((i % 4) + 4) % 4;
    this.timer = 0;
    if (lock) this.auto = false;
  }

  /**
   * Season transition logic.
   * - In auto mode a timer advances `index` every CONFIG.seasonLength seconds.
   * - Each season owns a raw value that moves linearly toward 1 (the target
   *   season) or 0 (all others) over CONFIG.seasonBlend seconds.
   * - The raw values are eased with smoothstep and normalised, so a change of
   *   season is a cross-fade with zero velocity at both ends: no pops in fog,
   *   light, ground colour or particle emission.
   */
  update(dt) {
    if (this.auto) {
      this.timer += dt;
      if (this.timer >= CONFIG.seasonLength) {
        this.timer -= CONFIG.seasonLength;
        this.index = (this.index + 1) % 4;
      }
    }
    const step = dt / CONFIG.seasonBlend;
    let moved = false;
    for (let i = 0; i < 4; i++) {
      const next = moveToward(this.raw[i], i === this.index ? 1 : 0, step);
      if (next !== this.raw[i]) { this.raw[i] = next; moved = true; }
    }
    this.changed = moved;
    if (moved) this._mix();
  }

  _mix() {
    let sum = 0;
    for (let i = 0; i < 4; i++) { this.w[i] = smooth01(this.raw[i]); sum += this.w[i]; }
    for (let i = 0; i < 4; i++) this.w[i] /= sum || 1;
    const b = this.blend, w = this.w;
    for (const k of SEASON_NUM_KEYS) {
      b[k] = SEASONS[0][k] * w[0] + SEASONS[1][k] * w[1] + SEASONS[2][k] * w[2] + SEASONS[3][k] * w[3];
    }
    for (const k of SEASON_COLOR_KEYS) {
      const c = b[k]; c.setRGB(0, 0, 0);
      for (let i = 0; i < 4; i++) {
        const s = SEASONS[i][k];
        c.r += s.r * w[i]; c.g += s.g * w[i]; c.b += s.b * w[i];
      }
    }
  }

  get progress() { return this.auto ? this.timer / CONFIG.seasonLength : 1; }
}

/* ==========================================================================
 * 3. Textures, toon materials and the static-geometry batcher
 * ========================================================================== */
function canvasTexture(w, h, draw, repeat) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

const Tex = {
  /** Soft round blob used for glows, mist, sun/moon halos. */
  soft: () => Tex._soft || (Tex._soft = canvasTexture(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,0.62)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.16)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  })),

  /** Stylised river: flat blue with lighter ripple strokes (tiles in both axes). */
  water: () => canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#2f9fe8'; g.fillRect(0, 0, w, h);
    g.lineCap = 'round';
    const wave = (y0, amp, color, lw, dash) => {
      g.strokeStyle = color; g.lineWidth = lw; g.setLineDash(dash);
      g.beginPath();
      for (let x = -8; x <= w + 8; x += 4) {
        const y = y0 + Math.sin((x / w) * TAU * 2) * amp;
        if (x === -8) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    };
    for (let k = 0; k < 4; k++) {
      wave(k * 32 + 10, 4, '#58bdf5', 5, []);
      wave(k * 32 + 24, 3, '#c9efff', 2.4, [14, 18]);
    }
    g.setLineDash([]);
  }, true),

  /** Falling water streaks. */
  waterfall: () => canvasTexture(64, 128, (g, w, h) => {
    g.fillStyle = '#7fd0f7'; g.fillRect(0, 0, w, h);
    const r = mulberry32(7);
    for (let i = 0; i < 26; i++) {
      const x = r() * w, y = r() * h, len = 20 + r() * 50;
      g.fillStyle = r() < 0.6 ? 'rgba(255,255,255,0.9)' : 'rgba(64,160,226,0.85)';
      const lw = 1.5 + r() * 3;
      g.fillRect(x, y, lw, len);
      g.fillRect(x, y - h, lw, len); // wrap vertically so the scroll is seamless
    }
  }, true),

  /** Frozen river: pale ice with cracks. */
  ice: () => canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#e3f4ff'; g.fillRect(0, 0, w, h);
    const r = mulberry32(21);
    g.strokeStyle = '#a9d6f0'; g.lineWidth = 1.6; g.lineCap = 'round';
    for (let i = 0; i < 12; i++) {
      let x = r() * w, y = r() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 34; y += (r() - 0.5) * 34; g.lineTo(x, y); }
      g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.75)';
    for (let i = 0; i < 9; i++) { g.beginPath(); g.ellipse(r() * w, r() * h, 6 + r() * 10, 3 + r() * 5, r() * 3, 0, TAU); g.fill(); }
  }, true),

  /** Big Ben clock dial (also used as its own emissive map at night). */
  clock: () => canvasTexture(256, 256, (g, w) => {
    const c = w / 2;
    g.fillStyle = '#1d2433'; g.fillRect(0, 0, w, w);
    const gr = g.createRadialGradient(c, c, 10, c, c, c);
    gr.addColorStop(0, '#fffdf0'); gr.addColorStop(0.75, '#fff6d2'); gr.addColorStop(1, '#f3dfa0');
    g.fillStyle = gr; g.beginPath(); g.arc(c, c, c - 4, 0, TAU); g.fill();
    g.strokeStyle = '#2a3145'; g.lineWidth = 7; g.beginPath(); g.arc(c, c, c - 8, 0, TAU); g.stroke();
    g.lineWidth = 2.5; g.beginPath(); g.arc(c, c, c - 44, 0, TAU); g.stroke();
    g.strokeStyle = '#c9a548'; g.lineWidth = 3; g.beginPath(); g.arc(c, c, c - 16, 0, TAU); g.stroke();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * TAU, big = i % 5 === 0;
      const r0 = c - (big ? 42 : 26), r1 = c - 18;
      g.strokeStyle = '#2a3145'; g.lineWidth = big ? 8 : 2;
      g.beginPath(); g.moveTo(c + Math.sin(a) * r0, c - Math.cos(a) * r0);
      g.lineTo(c + Math.sin(a) * r1, c - Math.cos(a) * r1); g.stroke();
    }
    g.strokeStyle = '#d9c079'; g.lineWidth = 2;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.sin(a) * (c - 50), c - Math.cos(a) * (c - 50)); g.stroke();
    }
    g.fillStyle = '#fff8dc'; g.beginPath(); g.arc(c, c, 26, 0, TAU); g.fill();
  }),

  /** The Gherkin's diagonal glass lattice. */
  gherkin: () => canvasTexture(64, 64, (g, w, h) => {
    g.fillStyle = '#3f9aa8'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#8fe0e4';
    g.beginPath(); g.moveTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.lineTo(0, 32); g.fill();
    g.strokeStyle = '#1f5565'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(-4, 28); g.lineTo(36, -12); g.moveTo(28, 68); g.lineTo(68, 28);
    g.moveTo(-4, 36); g.lineTo(28, 68); g.moveTo(36, -4); g.lineTo(68, 28); g.stroke();
    g.beginPath(); g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath(); g.stroke();
  }, true),

  /** The Shard's glass floors. */
  shard: () => canvasTexture(32, 64, (g, w, h) => {
    g.fillStyle = '#a8dcee'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e4f7ff';
    for (let y = 4; y < h; y += 16) g.fillRect(0, y, w, 6);
    g.fillStyle = '#69abc8';
    for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 2);
    g.fillRect(15, 0, 2, h);
  }, true),
};

/** 4-step ramp → hard cartoon shading bands on every MeshToonMaterial. */
function makeGradientMap(steps) {
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255; });
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
const GRADIENT = makeGradientMap([100, 160, 218, 255]);
const toon = (color, opts) => new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: GRADIENT }, opts));

function TRS(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(
    new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));
}

/** Gabled-roof prism: ridge along X, base at y = 0. */
function prismGeometry(w, h, d) {
  const hw = w / 2, hd = d / 2;
  const A = [-hw, 0, hd], B = [hw, 0, hd], Cc = [hw, h, 0], D = [-hw, h, 0], E = [-hw, 0, -hd], F = [hw, 0, -hd];
  const tris = [A, B, Cc, A, Cc, D, F, E, D, F, D, Cc, E, A, D, B, F, Cc];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  g.computeVertexNormals();
  return g;
}

/**
 * MeshBuilder — performance helper.
 * A landmark is assembled from hundreds of primitive boxes / cylinders.  Instead
 * of one Mesh (= one draw call, twice with shadows) per primitive, the builder
 * bakes each primitive's transform into its vertices and merges everything that
 * shares a material into a single BufferGeometry.  Big Ben + the Palace of
 * Westminster (~230 primitives) end up as 9 meshes.
 */
class MeshBuilder {
  constructor() {
    this.buckets = new Map();
    this.stack = [new THREE.Matrix4()];
  }
  get top() { return this.stack[this.stack.length - 1]; }
  /** Push a local frame (translation + yaw + uniform scale). */
  push(x = 0, y = 0, z = 0, ry = 0, s = 1) {
    this.stack.push(this.top.clone().multiply(TRS(x, y, z, 0, ry, 0, s, s, s)));
    return this;
  }
  pop() { this.stack.pop(); return this; }

  addGeometry(geometry, material, local, flat) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.applyMatrix4(local ? this.top.clone().multiply(local) : this.top);
    if (flat || !g.attributes.normal) g.computeVertexNormals();
    let list = this.buckets.get(material);
    if (!list) { list = []; this.buckets.set(material, list); }
    list.push(g);
    return this;
  }
  /* All helpers take y as the BOTTOM of the primitive (except sphere/geo). */
  box(mat, w, h, d, x, y, z, ry = 0) {
    return this.addGeometry(new THREE.BoxGeometry(w, h, d), mat, TRS(x, y + h / 2, z, 0, ry, 0));
  }
  cyl(mat, rTop, rBot, h, seg, x, y, z) {
    return this.addGeometry(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat, TRS(x, y + h / 2, z));
  }
  cone(mat, r, h, seg, x, y, z) {
    return this.addGeometry(new THREE.ConeGeometry(r, h, seg), mat, TRS(x, y + h / 2, z));
  }
  /** Square (optionally truncated / stretched) pyramid with flat faces. */
  pyramid(mat, half, h, x, y, z, topHalf = 0, stretchZ = 1) {
    const g = new THREE.CylinderGeometry(topHalf * Math.SQRT2, half * Math.SQRT2, h, 4, 1);
    g.rotateY(Math.PI / 4); g.scale(1, 1, stretchZ);
    return this.addGeometry(g, mat, TRS(x, y + h / 2, z), true);
  }
  sphere(mat, r, x, y, z, sx = 1, sy = 1, sz = 1) {
    return this.addGeometry(new THREE.SphereGeometry(r, 12, 9), mat, TRS(x, y, z, 0, 0, 0, sx, sy, sz));
  }
  prism(mat, w, h, d, x, y, z, ry = 0) {
    return this.addGeometry(prismGeometry(w, h, d), mat, TRS(x, y, z, 0, ry, 0));
  }
  /** Cylinder spanning two points — used for cables, spokes, legs, poles. */
  beam(mat, a, b, r, seg = 6) {
    const dir = new V3().subVectors(b, a);
    const len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize());
    const m = new THREE.Matrix4().compose(new V3().addVectors(a, b).multiplyScalar(0.5), q, new V3(1, 1, 1));
    return this.addGeometry(new THREE.CylinderGeometry(r, r, len, seg), mat, m);
  }
  geo(mat, geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, flat = false) {
    return this.addGeometry(geometry, mat, TRS(x, y, z, rx, ry, rz), flat);
  }

  /** Merge every bucket into one mesh per material and attach to `parent`. */
  build(parent, opts = {}) {
    const meshes = [];
    for (const [material, list] of this.buckets) {
      let count = 0;
      for (const g of list) count += g.attributes.position.count;
      const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
      let o = 0;
      for (const g of list) {
        pos.set(g.attributes.position.array, o * 3);
        nor.set(g.attributes.normal.array, o * 3);
        if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
        o += g.attributes.position.count;
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = opts.cast !== false;
      mesh.receiveShadow = opts.receive !== false;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

/* ==========================================================================
 * 4. World layout
 * Pure maths describing the island: coastline, terrain height, the Thames,
 * the two bridges and the ring road.  Everything else queries this module so
 * buildings, trees, vehicles and landing particles all agree on where the
 * ground is.
 * ========================================================================== */
const World = (() => {
  const R = CONFIG.islandRadius;
  const RIVER_HALF = 2.3;   // half width of the river channel
  const WATER_Y = -0.38;    // water surface height
  const pond = { x: -16, z: 4.5, r: 3.3 }; // the river's source

  /** Slightly wobbly coastline radius for a given polar angle. */
  function rimRadius(theta) {
    return R * (1 + 0.045 * Math.sin(3 * theta + 1.0) + 0.03 * Math.sin(5 * theta + 2.3) + 0.018 * Math.sin(8 * theta + 0.7));
  }

  // ---- River Thames: pond → S-curve → spills over the front-right rim ----
  const riverCurve = new THREE.CatmullRomCurve3(
    [[-16, 4.5], [-10, 8], [-2, 7.5], [6, 9.5], [12.5, 13.5], [18, 16.8], [23, 20]].map((p) => new V3(p[0], 0, p[1])),
    false, 'centripetal');
  const RS = 220;
  const riverPts = riverCurve.getSpacedPoints(RS);

  function riverDist(x, z) {
    let best = Infinity;
    for (let i = 0; i < RS; i++) {
      const a = riverPts[i], b = riverPts[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      let t = ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = x - (a.x + abx * t), dz = z - (a.z + abz * t);
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }
  /** Distance to the water centre-line, treating the pond as a fat start cap. */
  function waterDist(x, z) {
    const dp = Math.hypot(x - pond.x, z - pond.z) - (pond.r - RIVER_HALF);
    return Math.min(riverDist(x, z), Math.max(0, dp));
  }
  function rimU(x, z) { return Math.hypot(x, z) / rimRadius(Math.atan2(z, x)); }
  function rimDrop(x, z) { return -0.6 * smoothstep(0.9, 1.0, rimU(x, z)); }

  /** Terrain height: soft mounds, carved river channel, rounded rim. */
  function groundHeight(x, z) {
    const d = waterDist(x, z);
    const u = rimU(x, z);
    const channel = 1 - smoothstep(RIVER_HALF * 0.6, RIVER_HALF * 1.2, d);
    const land = smoothstep(RIVER_HALF * 1.2, RIVER_HALF * 2.4, d) * (1 - smoothstep(0.78, 0.94, u));
    const mound = (noise2(x * 0.11 + 7.3, z * 0.11 + 2.1) - 0.5) * 0.5 * land;
    return mound - channel - 0.6 * smoothstep(0.9, 1.0, u);
  }
  function isLand(x, z) { return rimU(x, z) < 0.985 && waterDist(x, z) > RIVER_HALF * 0.95; }

  // ---- Bridges: each is a straight deck perpendicular to the river ----
  function riverFrameNearX(x) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i <= RS; i++) { const d = Math.abs(riverPts[i].x - x); if (d < bd) { bd = d; bi = i; } }
    const p = riverPts[bi], a = riverPts[Math.max(0, bi - 1)], b = riverPts[Math.min(RS, bi + 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: p.x, z: p.z, tx: (b.x - a.x) / len, tz: (b.z - a.z) / len };
  }
  function makeBridge(xTarget, deckY, flatHalf, rampEnd) {
    const f = riverFrameNearX(xTarget);
    let ax = -f.tz, az = f.tx;              // deck axis ⟂ river flow …
    if (az < 0) { ax = -ax; az = -az; }      // … pointing toward the front bank
    return { cx: f.x, cz: f.z, ax, az, deckY, flatHalf, rampEnd, angle: -Math.atan2(az, ax) };
  }
  const towerBridge = makeBridge(9.3, 1.05, 7.6, 10.0);
  const westBridge = makeBridge(-3.0, 0.8, 3.1, 5.4);
  const bridges = [towerBridge, westBridge];
  /** Bridge-local (s along deck, t across) → island x/z. */
  const bridgeXZ = (b, s, t = 0) => [b.cx + b.ax * s - b.az * t, b.cz + b.az * s + b.ax * t];

  function deckHeight(x, z) {
    let h = -1e9;
    for (const b of bridges) {
      const dx = x - b.cx, dz = z - b.cz;
      const s = dx * b.ax + dz * b.az, t = -dx * b.az + dz * b.ax;
      if (Math.abs(t) < 2.2 && Math.abs(s) < b.rampEnd + 0.5) {
        h = Math.max(h, b.deckY * (1 - smoothstep(b.flatHalf, b.rampEnd, Math.abs(s))));
      }
    }
    return h;
  }

  // ---- Ring road: Westminster Bridge → south bank → Tower Bridge → city ----
  const bp = (b, s) => new V3(b.cx + b.ax * s, 0, b.cz + b.az * s);
  const TB = towerBridge, WB = westBridge;
  const roadCurve = new THREE.CatmullRomCurve3([
    bp(WB, -6.4), bp(WB, -3.1), bp(WB, -1.0), bp(WB, 1.0), bp(WB, 3.1), bp(WB, 6.4),
    new V3(-2.6, 0, 17.5), new V3(0.2, 0, 20.6),
    bp(TB, 10.6), bp(TB, 7.6), bp(TB, 2.6), bp(TB, -2.6), bp(TB, -7.6), bp(TB, -10.6),
    new V3(16.6, 0, -2.2), new V3(15.6, 0, -7.5), new V3(11.5, 0, -12.3), new V3(4.5, 0, -14),
    new V3(-3, 0, -12.6), new V3(-7.6, 0, -8), new V3(-7.4, 0, -2.5),
  ], true, 'centripetal');
  const RN = 520;
  const ROAD_HALF = 0.88;
  const road = {
    count: RN, length: roadCurve.getLength(), half: ROAD_HALF,
    x: new Float32Array(RN + 1), y: new Float32Array(RN + 1), z: new Float32Array(RN + 1),
    nx: new Float32Array(RN + 1), nz: new Float32Array(RN + 1), yb: new Float32Array(RN + 1),
  };
  (() => {
    const pts = roadCurve.getSpacedPoints(RN);
    for (let i = 0; i <= RN; i++) {
      const p = pts[i], a = pts[(i - 1 + RN) % RN], b = pts[(i + 1) % RN];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len; // lateral unit vector
      const lx = p.x + nx * ROAD_HALF, lz = p.z + nz * ROAD_HALF;
      const rx = p.x - nx * ROAD_HALF, rz = p.z - nz * ROAD_HALF;
      const gMax = Math.max(groundHeight(p.x, p.z), groundHeight(lx, lz), groundHeight(rx, rz));
      const gMin = Math.min(groundHeight(lx, lz), groundHeight(rx, rz));
      // Road surface = terrain, unless a bridge deck / ramp lifts it higher.
      const y = Math.max(gMax + 0.09, deckHeight(p.x, p.z));
      const overWater = waterDist(p.x, p.z) < RIVER_HALF;
      road.x[i] = p.x; road.z[i] = p.z; road.y[i] = y; road.nx[i] = nx; road.nz[i] = nz;
      // Over water the deck is a thin slab; on land it is filled down to the
      // ground so approach ramps become solid embankments.
      road.yb[i] = overWater ? y - 0.3 : Math.min(y - 0.3, gMin - 0.3);
    }
  })();
  function roadDist(x, z) {
    let best = Infinity;
    for (let i = 0; i < RN; i++) {
      const dx = x - road.x[i], dz = z - road.z[i], d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  // ---- Footprints of everything solid, so trees / lamps keep clear ----
  const obstacles = [];
  const addObstacle = (x, z, r) => obstacles.push({ x, z, r });
  function blocked(x, z, margin = 0) {
    for (const o of obstacles) { if (Math.hypot(x - o.x, z - o.z) < o.r + margin) return true; }
    return false;
  }

  return { R, RIVER_HALF, WATER_Y, pond, rimRadius, rimU, rimDrop, riverPts, RS, riverDist, waterDist,
    groundHeight, isLand, towerBridge, westBridge, bridgeXZ, deckHeight, road, roadDist,
    obstacles, addObstacle, blocked, riverFrameNearX };
})();

/** Fixed positions of the hand-placed landmarks (island-local x, z). */
const LAYOUT = {
  bigBen: { x: 0.8, z: 1.2, scale: 0.88 },
  eye: { x: -9.5, z: 13.6 },
  gherkin: { x: 11, z: -5.5 },
  shard: { x: 5.2, z: -8.2 },
  snowman: { x: -14.5, z: 12 },
};

/* ==========================================================================
 * 5. LandmarkLights
 * Central switchboard for everything that lights up at night.  Materials are
 * registered with a base emissive intensity, PointLights with a base
 * intensity.  The DayNightCycle only says "on" or "off"; this class turns that
 * into a staggered, eased fade per landmark group (Big Ben first, then the
 * Eye, the bridge, and finally the city windows and street lamps).
 * ========================================================================== */
class LandmarkLights {
  constructor() {
    this.groups = {};
    ['bigben', 'eye', 'bridge', 'city'].forEach((name, i) => {
      this.groups[name] = { level: 0, applied: -1, delay: i * 0.22, emissive: [], lights: [], custom: [] };
    });
    this.on = false;
    this.sinceSwitch = 99;
    this.onSwitch = null;
    this.fadeTime = 0.7;
  }
  addEmissive(group, material, base = 1) {
    material.emissiveIntensity = 0;
    this.groups[group].emissive.push({ material, base });
    return material;
  }
  addLight(group, light, base) {
    light.intensity = 0;
    this.groups[group].lights.push({ light, base });
    return light;
  }
  addCustom(group, fn) { this.groups[group].custom.push(fn); }

  setOn(on) {
    if (on === this.on) return;
    this.on = on;
    this.sinceSwitch = 0;
    if (this.onSwitch) this.onSwitch(on);
  }
  update(dt) {
    this.sinceSwitch += dt;
    for (const name in this.groups) {
      const g = this.groups[name];
      if (this.sinceSwitch >= g.delay) g.level = moveToward(g.level, this.on ? 1 : 0, dt / this.fadeTime);
      const e = smooth01(g.level);
      if (e === g.applied) continue; // nothing to do while fully on / fully off
      g.applied = e;
      for (const m of g.emissive) m.material.emissiveIntensity = m.base * e;
      for (const l of g.lights) l.light.intensity = l.base * e;
      for (const fn of g.custom) fn(e);
    }
  }
}

function createMaterials(lights) {
  const M = {};
  M.stone = toon(0xe4c58e); M.stoneDark = toon(0xc49f68); M.stoneLight = toon(0xf5e2b6);
  M.slate = toon(0x4a5872); M.gold = toon(0xf6c64f);
  M.white = toon(0xf7f9fc); M.dark = toon(0x262d3f); M.grayLight = toon(0xcfd6e0); M.gray = toon(0x8e98aa);
  M.brStone = toon(0xdcd0b8); M.brStoneDark = toon(0xab9f8a); M.brStoneLight = toon(0xf1e9d8);
  M.brBlue = toon(0x4fb4ea); M.brBlueDark = toon(0x2f7fc0);
  M.green = toon(0x58a887);
  M.red = toon(0xe23a34); M.cab = toon(0x252833); M.tire = toon(0x1c1e26); M.cream = toon(0xf6ecd2);
  M.brick = toon(0xb5654a);
  M.roofA = toon(0xa45745); M.roofB = toon(0x5d6b88);
  M.deck = toon(0xbcc5d1);
  M.trunk = toon(0x8a5a3a);
  M.snow = toon(0xffffff); M.carrot = toon(0xff8a2a);
  M.walls = [0xf7b7c5, 0xa9dcc8, 0xa9cdf2, 0xf9e39a, 0xcdb8ee, 0xf6c7a0, 0xf4efe6].map((c) => toon(c));
  M.doors = [0x2c5fa8, 0xd0443e, 0x2f7d5b, 0x2a2d3a, 0xe0a82e].map((c) => toon(c));
  // Surfaces that collect snow in winter: remember their base colour.
  M.snowy = [M.slate, M.roofA, M.roofB].map((m) => ({ material: m, base: m.color.clone() }));

  // Emissive materials — dark by day, glowing once their light group fades in.
  const glow = (group, color, emissive, base) => lights.addEmissive(group, toon(color, { emissive }), base);
  M.winBen = glow('bigben', 0x3a4a63, 0xffd77a, 1.0);
  M.winBenDim = glow('bigben', 0x3a4a63, 0xffc06a, 0.3);
  M.winBridge = glow('bridge', 0x3b4c66, 0xffdc8a, 1.0);
  M.bridgeStrip = glow('bridge', 0xe6f5ff, 0x8fe0ff, 0.9);
  M.winCityA = glow('city', 0x3d4d68, 0xffd98a, 1.0);
  M.winCityB = glow('city', 0x3d4d68, 0xffb36a, 0.22);
  M.lampBulb = glow('city', 0xfff4d6, 0xffe2a0, 1.0);
  M.headlight = glow('city', 0xfff7d0, 0xfff2b0, 1.0);
  M.capsule = glow('eye', 0xbfe6ff, 0xfff0c8, 0.85);
  M.eyeRim = glow('eye', 0xf4f7fb, 0xff5fae, 0.9);
  return M;
}

/** Additive halo sprites drawn as one THREE.Points batch (street lamps etc.). */
class GlowPoints {
  constructor(texture) {
    this.positions = [];
    this.material = new THREE.PointsMaterial({
      map: texture, color: 0xffd9a0, size: 6.5, sizeAttenuation: true, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = null;
  }
  add(x, y, z) { this.positions.push(x, y, z); }
  build(parent, lights) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    this.points = new THREE.Points(g, this.material);
    this.points.visible = false;
    parent.add(this.points);
    lights.addCustom('city', (e) => { this.material.opacity = 0.75 * e; this.points.visible = e > 0.01; });
  }
}

/* ==========================================================================
 * 6. Island — terrain disc, rocky underside, the Thames and its waterfall
 * ========================================================================== */
/** Shirley–Chiu concentric map: square [-1,1]² → unit disc, low distortion. */
function squareToDisc(a, b) {
  if (a === 0 && b === 0) return [0, 0];
  let r, phi;
  if (Math.abs(a) > Math.abs(b)) { r = a; phi = (Math.PI / 4) * (b / a); }
  else { r = b; phi = Math.PI / 2 - (Math.PI / 4) * (a / b); }
  return [r * Math.cos(phi), r * Math.sin(phi)];
}

class Island {
  constructor() {
    this.group = new THREE.Group();
    this._tmp = new THREE.Color();
    this._buildTerrain();
    this._buildRock();
    this._buildWater();
    this._buildWaterfall();
    this._buildFloatingRocks();
  }

  /* Top surface: a square grid warped into a disc, displaced by
     World.groundHeight and coloured per vertex (grass / sandy bank / dirt). */
  _buildTerrain() {
    const N = 76, n1 = N + 1, H = World.RIVER_HALF;
    const total = n1 * n1 + N * 8; // grid + two skirt rings of 4N vertices
    const pos = new Float32Array(total * 3);
    this.gCol = new Float32Array(total * 3);
    this.gWeight = new Float32Array(total);  // 0 = river bank, 1 = grass
    this.gShade = new Float32Array(total);   // per-vertex brightness variation
    this.gDirt = new Uint8Array(total);
    const idx = (i, j) => j * n1 + i;
    for (let j = 0; j < n1; j++) {
      for (let i = 0; i < n1; i++) {
        const [dx, dz] = squareToDisc((i / N) * 2 - 1, (j / N) * 2 - 1);
        const rr = World.rimRadius(Math.atan2(dz, dx));
        const x = dx * rr, z = dz * rr, v = idx(i, j);
        pos[v * 3] = x; pos[v * 3 + 1] = World.groundHeight(x, z); pos[v * 3 + 2] = z;
        const d = World.waterDist(x, z);
        this.gWeight[v] = smoothstep(H * 1.0, H * 1.5, d);
        this.gShade[v] = (0.9 + 0.2 * noise2(x * 0.32 + 3, z * 0.32 + 9)) * (d < H * 0.85 ? 0.78 : 1);
      }
    }
    // Rim loop (ordered by polar angle) → hanging turf + dirt skirt.
    const ring = [];
    for (let j = N / 2; j < N; j++) ring.push(idx(N, j));
    for (let i = N; i > 0; i--) ring.push(idx(i, N));
    for (let j = N; j > 0; j--) ring.push(idx(0, j));
    for (let i = 0; i < N; i++) ring.push(idx(i, 0));
    for (let j = 0; j < N / 2; j++) ring.push(idx(N, j));
    const RL = ring.length, base1 = n1 * n1, base2 = base1 + RL;
    for (let k = 0; k < RL; k++) {
      const v0 = ring[k], x = pos[v0 * 3], y = pos[v0 * 3 + 1], z = pos[v0 * 3 + 2];
      const a = base1 + k, b = base2 + k;
      pos[a * 3] = x * 1.022; pos[a * 3 + 1] = Math.min(-1.8, y - 0.5); pos[a * 3 + 2] = z * 1.022;
      pos[b * 3] = x * 0.955; pos[b * 3 + 1] = -3.7; pos[b * 3 + 2] = z * 0.955;
      this.gWeight[a] = this.gWeight[v0]; this.gShade[a] = 0.86;
      this.gDirt[b] = 1; this.gShade[b] = 0.95;
    }
    const index = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        index.push(idx(i, j), idx(i, j + 1), idx(i + 1, j), idx(i + 1, j), idx(i, j + 1), idx(i + 1, j + 1));
      }
    }
    for (let k = 0; k < RL; k++) {
      const k2 = (k + 1) % RL;
      const A = ring[k], B = ring[k2], Cc = base1 + k, D = base1 + k2, E = base2 + k, F = base2 + k2;
      index.push(A, B, Cc, B, D, Cc, Cc, D, E, D, F, E);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.gCol, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    this.terrainGeo = geo;
    const mesh = new THREE.Mesh(geo, toon(0xffffff, { vertexColors: true }));
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /* Underside: stacked jittered rings, flat-shaded, dirt → purple-grey rock. */
  _buildRock() {
    const SEG = 44;
    const prof = [[-2.2, 0.965], [-4.2, 0.985], [-6.6, 0.86], [-9.6, 0.68], [-12.6, 0.47], [-15.2, 0.27], [-17.2, 0.11], [-18.8, 0]];
    const cols = [0x9b6a44, 0x8f6146, 0x8a6f7c, 0x7f7696, 0x736c90, 0x676186, 0x5d587c, 0x545074].map(C);
    const rings = prof.map(([y, f], r) => {
      const pts = [];
      for (let s = 0; s < SEG; s++) {
        const th = (s / SEG) * TAU;
        const jit = r >= 2 ? rand(-0.05, 0.05) : rand(0, 0.012);
        const rad = World.rimRadius(th) * Math.max(0, f + (f > 0 ? jit : 0));
        pts.push(new V3(Math.cos(th) * rad, y + (r >= 2 && f > 0 ? rand(-0.6, 0.6) : 0), Math.sin(th) * rad));
      }
      return pts;
    });
    const pos = [], col = [];
    const tri = (a, b, c, ca, shade) => {
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      for (let k = 0; k < 3; k++) col.push(ca.r * shade, ca.g * shade, ca.b * shade);
    };
    for (let r = 0; r < rings.length - 1; r++) {
      for (let s = 0; s < SEG; s++) {
        const s2 = (s + 1) % SEG;
        const A = rings[r][s], B = rings[r][s2], Cc = rings[r + 1][s], D = rings[r + 1][s2];
        tri(A, B, Cc, cols[r], rand(0.9, 1.08));
        tri(B, D, Cc, cols[r + 1], rand(0.9, 1.08));
      }
    }
    // A few extra stalactites break up the silhouette.
    const spikeCol = C(0x6a648a);
    for (let k = 0; k < 7; k++) {
      const th = rand(TAU), rad = rand(5, 13), h = rand(3.5, 6.5), r0 = rand(1.4, 2.6);
      const cone = new THREE.ConeGeometry(r0, h, 6).toNonIndexed();
      cone.rotateX(Math.PI);
      cone.translate(Math.cos(th) * rad, -8.6 - (13 - rad) * 0.55 - h / 2, Math.sin(th) * rad);
      const p = cone.attributes.position.array;
      for (let v = 0; v < p.length; v += 9) {
        const shade = rand(0.88, 1.08);
        for (let q = 0; q < 9; q++) pos.push(p[v + q]);
        for (let q = 0; q < 3; q++) col.push(spikeCol.r * shade, spikeCol.g * shade, spikeCol.b * shade);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals(); // non-indexed → one normal per face → faceted rock
    this.rockMat = toon(0xffffff, { vertexColors: true });
    const mesh = new THREE.Mesh(geo, this.rockMat);
    mesh.castShadow = false; mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  /* River ribbon following the curve + pond disc + a translucent ice layer. */
  _buildWater() {
    const pts = World.riverPts, H = World.RIVER_HALF * 1.08;
    let end = World.RS;
    for (let i = 0; i <= World.RS; i++) {
      if (World.rimU(pts[i].x, pts[i].z) > 0.995) { end = i; break; }
    }
    const pos = [], uv = [], index = [];
    let len = 0;
    for (let i = 0; i <= end; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(World.RS, i + 1)];
      const l = Math.hypot(b.x - a.x, b.z - a.z);
      const nx = -(b.z - a.z) / l, nz = (b.x - a.x) / l;
      if (i > 0) len += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
      const y = World.WATER_Y + World.rimDrop(p.x, p.z);
      pos.push(p.x + nx * H, y, p.z + nz * H, p.x - nx * H, y, p.z - nz * H);
      uv.push(0, len / 7, 1, len / 7);
      if (i < end) { const k = i * 2; index.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
      if (i === end) {
        this.exit = { x: p.x, y, z: p.z, tx: (b.x - a.x) / l, tz: (b.z - a.z) / l, nx, nz };
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    // Make sure the ribbon faces up regardless of winding.
    const nrm = geo.attributes.normal;
    if (nrm.getY(0) < 0) { geo.index.array.reverse(); geo.computeVertexNormals(); }

    const pondGeo = new THREE.CircleGeometry(World.pond.r * 0.98, 30);
    pondGeo.rotateX(-Math.PI / 2);
    pondGeo.translate(World.pond.x, World.WATER_Y - 0.012, World.pond.z);

    this.waterTex = Tex.water();
    this.waterMat = toon(0xffffff, { map: this.waterTex });
    this.iceTex = Tex.ice();
    this.iceTex.repeat.set(1, 0.6);
    this.iceMat = toon(0xffffff, { map: this.iceTex, transparent: true, opacity: 0, depthWrite: false });
    this.iceMeshes = [];
    for (const g of [geo, pondGeo]) {
      const water = new THREE.Mesh(g, this.waterMat);
      water.receiveShadow = true;
      const ice = new THREE.Mesh(g, this.iceMat);
      ice.position.y = 0.025; ice.receiveShadow = true; ice.visible = false;
      this.group.add(water, ice);
      this.iceMeshes.push(ice);
    }
  }

  /* Waterfall: a ribbon following a projectile arc off the rim.  Vertex alpha
     fades it into spray; a scrolling streak texture sells the motion. */
  _buildWaterfall() {
    const e = this.exit, ROWS = 16, W = World.RIVER_HALF * 1.02;
    const pos = [], uv = [], col = [], index = [];
    for (let k = 0; k <= ROWS; k++) {
      const s = k / ROWS;
      const out = 2.9 * s - 0.15, drop = 17 * s * s;   // x = v·t, y = −½g·t²
      const cx = e.x + e.tx * out, cz = e.z + e.tz * out, y = e.y - drop;
      const w = W * (1 + 0.22 * s);
      const alpha = 0.95 * (1 - smoothstep(0.4, 1.0, s));
      pos.push(cx + e.nx * w, y, cz + e.nz * w, cx - e.nx * w, y, cz - e.nz * w);
      uv.push(0, s * 2.4, 1, s * 2.4);
      col.push(1, 1, 1, alpha, 1, 1, 1, alpha);
      if (k < ROWS) { const i = k * 2; index.push(i, i + 2, i + 1, i + 1, i + 2, i + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geo.setIndex(index);
    geo.computeVertexNormals();
    this.fallTex = Tex.waterfall();
    this.fallMat = toon(0xffffff, {
      map: this.fallTex, vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    });
    this.group.add(new THREE.Mesh(geo, this.fallMat));

    // Soft spray where the fall dissolves.
    this.sprayMat = new THREE.SpriteMaterial({ map: Tex.soft(), color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false });
    this.spray = [];
    for (let k = 0; k < 3; k++) {
      const s = 0.45 + k * 0.17, sp = new THREE.Sprite(this.sprayMat);
      sp.position.set(e.x + e.tx * 2.9 * s, e.y - 17 * s * s, e.z + e.tz * 2.9 * s);
      sp.userData.base = 5 + k * 1.6;
      this.spray.push(sp); this.group.add(sp);
    }
  }

  _buildFloatingRocks() {
    this.rocks = [];
    const mat = toon(0x7f7696);
    for (let k = 0; k < 6; k++) {
      const g = new THREE.IcosahedronGeometry(1, 0);
      const mesh = new THREE.Mesh(g, mat);
      const a = rand(TAU), r = rand(17, 26);
      mesh.position.set(Math.cos(a) * r, rand(-13, -6), Math.sin(a) * r);
      mesh.scale.set(rand(0.7, 1.7), rand(0.9, 2.0), rand(0.7, 1.7));
      mesh.rotation.set(rand(3), rand(3), rand(3));
      mesh.userData = { y: mesh.position.y, phase: rand(TAU), speed: rand(0.5, 1.1) };
      this.rocks.push(mesh); this.group.add(mesh);
    }
  }

  /** Re-tint the ground when the season weights change (vertex colours). */
  applySeason(blend) {
    const g = blend.ground, b = blend.bank, col = this.gCol;
    const dirt = this._tmp.set(0x9b6a44).lerp(SNOW_TINT, blend.snowCover * 0.3);
    for (let v = 0, n = this.gWeight.length; v < n; v++) {
      const sh = this.gShade[v];
      if (this.gDirt[v]) {
        col[v * 3] = dirt.r * sh; col[v * 3 + 1] = dirt.g * sh; col[v * 3 + 2] = dirt.b * sh;
      } else {
        const w = this.gWeight[v];
        col[v * 3] = (b.r + (g.r - b.r) * w) * sh;
        col[v * 3 + 1] = (b.g + (g.g - b.g) * w) * sh;
        col[v * 3 + 2] = (b.b + (g.b - b.b) * w) * sh;
      }
    }
    this.terrainGeo.attributes.color.needsUpdate = true;
    this.iceMat.opacity = blend.ice * 0.88;
    for (const m of this.iceMeshes) m.visible = blend.ice > 0.01;
    this.fallMat.color.setRGB(1, 1, 1).lerp(SNOW_TINT, blend.ice * 0.4);
  }

  update(dt, time, blend) {
    // Gentle hover: two out-of-phase sines + a hint of roll and pitch.
    this.group.position.y = Math.sin(time * 0.7) * 0.42 + Math.sin(time * 0.31 + 1.3) * 0.16;
    this.group.rotation.z = Math.sin(time * 0.4) * 0.011;
    this.group.rotation.x = Math.cos(time * 0.33) * 0.009;
    // Scroll textures downstream (slower when the river freezes).
    this.waterTex.offset.y = (this.waterTex.offset.y - dt * 0.22 * blend.flow + 1) % 1;
    this.fallTex.offset.y = (this.fallTex.offset.y - dt * (0.35 + 0.75 * blend.flow) + 1) % 1;
    for (const r of this.rocks) {
      r.position.y = r.userData.y + Math.sin(time * r.userData.speed + r.userData.phase) * 0.7;
      r.rotation.y += dt * 0.08;
    }
    for (let k = 0; k < this.spray.length; k++) {
      const s = this.spray[k].userData.base * (1 + 0.12 * Math.sin(time * 2.1 + k * 2));
      this.spray[k].scale.set(s, s, 1);
    }
  }
}
const SNOW_TINT = C(0xf4f8fd);

/* ==========================================================================
 * 7. Landmarks
 * ========================================================================== */

/** Big Ben (Elizabeth Tower) with a slice of the Palace of Westminster. */
class BigBen {
  constructor(M, lights) {
    this.group = new THREE.Group();
    const L = LAYOUT.bigBen;
    this.group.position.set(L.x, World.groundHeight(L.x, L.z), L.z);
    this.group.scale.setScalar(L.scale);
    const b = new MeshBuilder();

    // ---- Tower shaft ----
    b.box(M.stoneDark, 4.0, 1.2, 4.0, 0, -0.5, 0);
    b.box(M.stone, 3.0, 9.8, 3.0, 0, 0.7, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(M.stoneLight, 0.5, 9.8, 0.5, sx * 1.4, 0.7, sz * 1.4);
    b.box(M.stoneLight, 3.12, 1.2, 3.12, 0, 9.3, 0);
    for (const y of [2.42, 4.02, 5.62, 7.22, 8.82]) b.box(M.stoneLight, 3.14, 0.14, 3.14, 0, y, 0);
    for (let k = 0; k < 4; k++) {
      b.push(0, 0, 0, k * Math.PI / 2);
      for (const u of [-0.58, 0, 0.58]) b.box(M.stoneDark, 0.12, 8.6, 0.1, u, 0.7, 1.5);
      for (const u of [-0.87, -0.29, 0.29, 0.87]) {
        for (const y of [1.3, 2.9, 4.5, 6.1, 7.7]) {
          b.box(rng() < 0.55 ? M.winBen : M.winBenDim, 0.24, 0.9, 0.08, u, y, 1.5);
        }
      }
      // belfry openings + lantern windows (the "Ayrton light")
      for (const u of [-0.85, 0, 0.85]) b.box(M.winBen, 0.5, 1.05, 0.08, u, 15.45, 1.5);
      b.box(M.winBen, 0.95, 0.5, 0.08, 0, 18.65, 0.75);
      // gilded clock surround
      b.geo(M.gold, new THREE.TorusGeometry(1.52, 0.1, 6, 40), 0, 12.9, 1.9);
      b.pop();
    }
    // ---- Clock stage, belfry, roofs, spire ----
    b.box(M.stoneLight, 3.6, 0.45, 3.6, 0, 10.5, 0);
    b.box(M.stone, 3.7, 3.9, 3.7, 0, 10.95, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.box(M.stoneLight, 0.46, 3.9, 0.46, sx * 1.75, 10.95, sz * 1.75);
      b.box(M.stoneLight, 0.42, 0.9, 0.42, sx * 1.8, 15.25, sz * 1.8);
      b.pyramid(M.gold, 0.26, 0.8, sx * 1.8, 16.15, sz * 1.8);
    }
    b.box(M.stoneLight, 4.1, 0.4, 4.1, 0, 14.85, 0);
    b.box(M.stone, 3.0, 1.5, 3.0, 0, 15.25, 0);
    b.pyramid(M.slate, 1.64, 1.7, 0, 16.75, 0, 0.88);
    b.box(M.stoneLight, 1.5, 0.9, 1.5, 0, 18.45, 0);
    b.box(M.gold, 1.66, 0.1, 1.66, 0, 19.3, 0);
    b.pyramid(M.slate, 0.86, 2.4, 0, 19.4, 0);
    b.cyl(M.gold, 0.04, 0.08, 1.0, 6, 0, 21.7, 0);
    b.sphere(M.gold, 0.17, 0, 22.75, 0);

    // ---- Palace of Westminster, stretching along the river ----
    b.box(M.stone, 7.4, 2.9, 3.0, 5.6, -0.4, -0.1);
    b.prism(M.slate, 7.4, 1.0, 3.0, 5.6, 2.5, -0.1);
    for (let x = 2.2; x <= 9.0; x += 0.85) {
      for (const sz of [-1, 1]) {
        b.box(M.stoneLight, 0.2, 3.1, 0.2, x, -0.4, -0.1 + sz * 1.56);
        b.pyramid(M.stoneLight, 0.13, 0.5, x, 2.7, -0.1 + sz * 1.56);
        if (x < 8.6) b.box(rng() < 0.6 ? M.winBen : M.winBenDim, 0.42, 1.15, 0.08, x + 0.425, 0.75, -0.1 + sz * 1.5);
      }
    }
    b.box(M.stone, 1.2, 1.3, 1.2, 5.4, 2.5, -0.1);            // central lantern
    b.cone(M.slate, 0.8, 2.6, 8, 5.4, 3.8, -0.1);
    b.sphere(M.gold, 0.1, 5.4, 6.45, -0.1);
    b.box(M.stone, 2.3, 6.1, 2.3, 9.6, -0.4, -0.1);           // Victoria Tower
    b.box(M.stoneLight, 2.45, 0.25, 2.45, 9.6, 5.5, -0.1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.box(M.stoneLight, 0.45, 6.9, 0.45, 9.6 + sx * 1.05, -0.4, -0.1 + sz * 1.05);
      b.pyramid(M.gold, 0.26, 0.75, 9.6 + sx * 1.05, 6.5, -0.1 + sz * 1.05);
    }
    for (const y of [1.2, 2.8, 4.2]) {
      for (const u of [-0.5, 0.5]) {
        b.box(M.winBen, 0.34, 0.95, 0.08, 9.6 + u, y, 1.07);
        b.box(M.winBenDim, 0.34, 0.95, 0.08, 9.6 + u, y, -1.27);
        b.box(M.winBenDim, 0.08, 0.95, 0.34, 10.77, y, -0.1 + u);
      }
    }
    b.cyl(M.dark, 0.03, 0.03, 1.6, 5, 9.6, 5.7, -0.1);        // flag pole + flag
    b.box(M.red, 0.7, 0.42, 0.04, 9.97, 6.8, -0.1);
    b.build(this.group);

    // ---- Four clock faces with moving hands ----
    this.clockMat = lights.addEmissive('bigben',
      toon(0xffffff, { map: Tex.clock(), emissive: 0xffe7a6 }), 0.95);
    this.clockMat.emissiveMap = this.clockMat.map;
    const faceGeo = new THREE.CircleGeometry(1.46, 40);
    const hourGeo = new THREE.BoxGeometry(0.16, 0.9, 0.05); hourGeo.translate(0, 0.33, 0);
    const minGeo = new THREE.BoxGeometry(0.1, 1.3, 0.05); minGeo.translate(0, 0.52, 0);
    this.hourHands = []; this.minuteHands = [];
    for (let k = 0; k < 4; k++) {
      const f = new THREE.Group();
      f.rotation.y = k * Math.PI / 2;
      f.position.set(Math.sin(f.rotation.y) * 1.9, 12.9, Math.cos(f.rotation.y) * 1.9);
      const face = new THREE.Mesh(faceGeo, this.clockMat);
      const hour = new THREE.Mesh(hourGeo, M.dark); hour.position.z = 0.05;
      const minute = new THREE.Mesh(minGeo, M.dark); minute.position.z = 0.09;
      f.add(face, hour, minute);
      this.group.add(f);
      this.hourHands.push(hour); this.minuteHands.push(minute);
    }
    // Warm pool of light from the dials.
    const lamp = new THREE.PointLight(0xffd690, 0, 24, 1.2);
    lamp.position.set(0, 13, 4.5);
    this.group.add(lamp);
    lights.addLight('bigben', lamp, 1.5);

    World.addObstacle(L.x, L.z, 2.7);
    for (const dx of [3, 5.2, 7.4, 9.2]) World.addObstacle(L.x + dx * L.scale, L.z - 0.1, 2.3);
  }

  /** The hands show the scene's own time of day (noon when the sun is highest). */
  update(dayT) {
    const hours = (((dayT - CONFIG.noonAt) * 24 + 12) % 24 + 24) % 24;
    const hourA = -(hours / 12) * TAU, minA = -(hours / 4) * TAU;
    for (let k = 0; k < 4; k++) { this.hourHands[k].rotation.z = hourA; this.minuteHands[k].rotation.z = minA; }
  }
}

/** The London Eye: rotating wheel, capsules that always hang level. */
class LondonEye {
  constructor(M, lights) {
    this.M = M;
    this.group = new THREE.Group();
    const L = LAYOUT.eye, f = World.riverFrameNearX(L.x);
    this.group.position.set(L.x, World.groundHeight(L.x, L.z), L.z);
    this.group.rotation.y = -Math.atan2(f.tz, f.tx); // wheel plane parallel to the river
    const R = 5.2, HUB = 7.0;
    this.R = R; this.HUB = HUB; this.angle = 0;

    // Static: boarding platform, A-frame legs, back-stay cables.
    const b = new MeshBuilder();
    b.box(M.deck, 8.8, 0.75, 2.0, 0, -0.4, -0.1);
    b.box(M.white, 8.8, 0.07, 0.07, 0, 0.75, 0.85);
    for (let x = -4.3; x <= 4.31; x += 1.075) b.box(M.white, 0.07, 0.42, 0.07, x, 0.35, 0.85);
    for (const sx of [-1, 1]) {
      b.beam(M.white, new V3(0, HUB, 0.95), new V3(sx * 3.3, 0, 4.0), 0.22, 8);
      b.beam(M.grayLight, new V3(0, HUB, 1.0), new V3(sx * 1.2, 0, 4.8), 0.05, 4);
      b.box(M.gray, 0.95, 0.6, 0.95, sx * 3.3, -0.25, 4.0);
    }
    b.box(M.gray, 3.0, 0.55, 0.8, 0, -0.25, 4.8);
    b.beam(M.grayLight, new V3(0, HUB, -0.5), new V3(0, HUB, 1.15), 0.34, 10);
    b.build(this.group);

    // Rotating wheel: twin rims, lattice ties, cable spokes, hub.
    this.wheel = new THREE.Group();
    this.wheel.position.y = HUB;
    const w = new MeshBuilder();
    for (const z of [-0.3, 0.3]) w.geo(M.eyeRim, new THREE.TorusGeometry(R, 0.1, 6, 80), 0, 0, z);
    w.geo(M.white, new THREE.TorusGeometry(R - 0.5, 0.05, 5, 64));
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * TAU, c = Math.cos(a), s = Math.sin(a);
      w.beam(M.white, new V3(R * c, R * s, -0.3), new V3(R * c, R * s, 0.3), 0.04, 4);
      const a2 = a + TAU / 80, ri = R - 0.5;
      w.beam(M.white, new V3(ri * Math.cos(a2), ri * Math.sin(a2), 0), new V3(R * c, R * s, i % 2 ? 0.3 : -0.3), 0.03, 4);
    }
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU, c = Math.cos(a), s = Math.sin(a), ri = R - 0.5;
      w.beam(M.grayLight, new V3(0.3 * c, 0.3 * s, i % 2 ? 0.42 : -0.42), new V3(ri * c, ri * s, 0), 0.032, 4);
    }
    w.geo(M.white, new THREE.CylinderGeometry(0.55, 0.55, 1.0, 14), 0, 0, 0, Math.PI / 2);
    w.geo(M.red, new THREE.CylinderGeometry(0.28, 0.28, 1.12, 10), 0, 0, 0, Math.PI / 2);
    w.build(this.wheel, { receive: false });
    this.group.add(this.wheel);

    // Capsules: two InstancedMeshes (glass pod + frame ring), 2 draw calls.
    this.N = 20;
    const pod = new THREE.SphereGeometry(0.5, 12, 9); pod.scale(1.22, 0.86, 0.86);
    const ringG = new THREE.TorusGeometry(0.45, 0.06, 5, 14); ringG.rotateY(Math.PI / 2);
    this.pods = new THREE.InstancedMesh(pod, M.capsule, this.N);
    this.rings = new THREE.InstancedMesh(ringG, M.white, this.N);
    for (const m of [this.pods, this.rings]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = true; m.frustumCulled = false;
      this.group.add(m);
    }
    this._m = new THREE.Matrix4();

    this.light = new THREE.PointLight(0xff6fb5, 0, 22, 1.2);
    this.light.position.set(0, HUB, -3);
    this.group.add(this.light);
    lights.addLight('eye', this.light, 1.35);
    this._hsl = new THREE.Color();

    World.addObstacle(L.x, L.z, 4.9);
    World.addObstacle(L.x - 3, L.z + 3.4, 2.4); World.addObstacle(L.x + 3, L.z + 3.4, 2.4);
    World.addObstacle(L.x, L.z + 4.6, 2.2);
    this.update(0, 0);
  }

  update(dt, time) {
    this.angle += dt * 0.14;
    this.wheel.rotation.z = this.angle;
    // Capsules ride the rim but are positioned without rotation → always level.
    const r = this.R + 0.6;
    for (let i = 0; i < this.N; i++) {
      const a = this.angle + (i / this.N) * TAU;
      this._m.makeTranslation(Math.cos(a) * r, this.HUB + Math.sin(a) * r, 0);
      this.pods.setMatrixAt(i, this._m);
      this.rings.setMatrixAt(i, this._m);
    }
    this.pods.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;
    // Night illumination slowly drifts through pink → violet → blue.
    this._hsl.setHSL(0.78 + 0.16 * Math.sin(time * 0.35), 0.9, 0.62);
    this.M.eyeRim.emissive.copy(this._hsl);
    this.light.color.copy(this._hsl);
  }
}

/** Tower Bridge: twin Gothic towers, high-level walkways, suspension chains. */
class TowerBridge {
  constructor(M, lights, glow) {
    const br = World.towerBridge, DECK = br.deckY;
    this.group = new THREE.Group();
    this.group.position.set(br.cx, 0, br.cz);
    this.group.rotation.y = br.angle;
    const b = new MeshBuilder();
    for (const sg of [-1, 1]) {
      const x = sg * 2.85;
      b.box(M.brStoneDark, 2.5, 2.5, 3.8, x, -1.5, 0);                         // river pier
      for (const sz of [-1, 1]) b.box(M.brStone, 1.9, 2.1, 0.6, x, 1.0, sz * 1.25); // gateway legs
      b.box(M.brStone, 1.9, 3.3, 3.1, x, 3.1, 0);                              // upper block
      for (const y of [3.02, 4.62, 6.28]) b.box(M.brStoneLight, 2.04, 0.16, 3.24, x, y, 0);
      for (const dx of [-0.95, 0.95]) for (const dz of [-1.55, 1.55]) {
        b.cyl(M.brStone, 0.3, 0.3, 5.9, 8, x + dx, 1.0, dz);
        b.cone(M.slate, 0.38, 1.0, 8, x + dx, 6.9, dz);
        b.sphere(M.gold, 0.08, x + dx, 7.95, dz);
      }
      b.pyramid(M.slate, 0.9, 1.6, x, 6.4, 0, 0.12, 1.45);
      b.cyl(M.gold, 0.03, 0.05, 0.7, 5, x, 8.0, 0);
      b.sphere(M.gold, 0.1, x, 8.75, 0);
      for (const y of [3.45, 5.0]) {
        for (const dz of [-0.75, 0, 0.75]) for (const sx of [-1, 1]) b.box(M.winBridge, 0.08, 0.8, 0.36, x + sx * 0.96, y, dz);
        for (const dx of [-0.38, 0.38]) for (const sz of [-1, 1]) b.box(M.winBridge, 0.34, 0.8, 0.08, x + dx, y, sz * 1.56);
      }
      // Side span: parapet, suspension chain with hangers, abutment gateway.
      for (const sz of [-1, 1]) {
        const z = sz * 0.98;
        b.box(M.brBlue, 3.3, 0.3, 0.1, sg * 5.45, DECK, z);
        b.box(M.white, 3.3, 0.05, 0.13, sg * 5.45, DECK + 0.3, z);
        const chain = new THREE.QuadraticBezierCurve3(
          new V3(sg * 3.8, 5.6, z), new V3(sg * 5.2, 2.0, z), new V3(sg * 7.2, 3.1, z));
        b.geo(M.brBlue, new THREE.TubeGeometry(chain, 14, 0.1, 5));
        for (let i = 1; i <= 6; i++) {
          const p = chain.getPoint(i / 7);
          b.beam(M.brBlue, p, new V3(p.x, DECK + 0.3, z), 0.035, 4);
        }
        b.box(M.brStone, 1.0, 3.5, 0.8, sg * 7.3, -0.3, sz * 1.4);
        b.pyramid(M.slate, 0.56, 0.8, sg * 7.3, 3.2, sz * 1.4);
      }
      b.box(M.brStone, 0.8, 0.5, 2.2, sg * 7.3, 2.7, 0);
    }
    // Central span: parapets, bascule girders, twin high-level walkways.
    for (const sz of [-1, 1]) {
      b.box(M.brBlue, 3.8, 0.3, 0.1, 0, DECK, sz * 0.98);
      b.box(M.white, 3.8, 0.05, 0.13, 0, DECK + 0.3, sz * 0.98);
      b.box(M.brBlueDark, 3.8, 0.36, 0.14, 0, DECK - 0.66, sz * 0.9);
      b.box(M.brBlue, 3.9, 0.62, 0.55, 0, 4.9, sz * 0.85);
      b.box(M.white, 3.9, 0.08, 0.6, 0, 5.52, sz * 0.85);
      b.box(M.bridgeStrip, 3.7, 0.16, 0.59, 0, 5.12, sz * 0.85);
    }
    b.build(this.group);

    const lamp = new THREE.PointLight(0xffd9a0, 0, 20, 1.2);
    lamp.position.set(0, 3.4, 0);
    this.group.add(lamp);
    lights.addLight('bridge', lamp, 1.6);
    for (const s of [-5.4, 0, 5.4]) for (const t of [-1, 1]) {
      const [x, z] = World.bridgeXZ(br, s, t * 0.98);
      glow.add(x, DECK + 0.55, z);
    }
    for (let s = -10; s <= 10; s += 2) { const [x, z] = World.bridgeXZ(br, s); World.addObstacle(x, z, 2.5); }
  }
}

/** Westminster Bridge: low green arches beside Big Ben. */
class WestminsterBridge {
  constructor(M, glow) {
    const br = World.westBridge, DECK = br.deckY;
    this.group = new THREE.Group();
    this.group.position.set(br.cx, 0, br.cz);
    this.group.rotation.y = br.angle;
    const b = new MeshBuilder();
    for (const sz of [-1, 1]) {
      const z = sz * 0.98;
      b.box(M.green, 6.4, 0.28, 0.1, 0, DECK, z);
      for (const x0 of [-2.2, 0, 2.2]) b.geo(M.green, new THREE.TorusGeometry(1.0, 0.09, 5, 10, Math.PI), x0, -0.42, sz * 0.93);
      for (const s of [-2.4, 0, 2.4]) {
        b.cyl(M.dark, 0.035, 0.045, 0.7, 5, s, DECK + 0.28, z);
        b.sphere(M.lampBulb, 0.12, s, DECK + 1.06, z);
        const [x, zz] = World.bridgeXZ(br, s, z);
        glow.add(x, DECK + 1.06, zz);
      }
    }
    for (const s of [-1.1, 1.1]) b.box(M.stoneLight, 0.55, 1.7, 2.3, s, -1.1, 0);
    b.build(this.group);
    for (let s = -5; s <= 5; s += 2) { const [x, z] = World.bridgeXZ(br, s); World.addObstacle(x, z, 1.8); }
  }
}

/* ==========================================================================
 * 8. Roads, traffic, city dressing, vegetation, clouds
 * ========================================================================== */

/** Road ribbon swept along World.road (doubles as both bridge decks). */
class Roads {
  constructor() {
    const rd = World.road, n = rd.count, W = rd.half;
    const pos = [], col = [];
    const asphalt = C(0x4d5466), side = C(0xcfc5b0), paint = C(0xf5f0e0);
    const quad = (a, b, c, d, color) => {
      pos.push(...a, ...b, ...c, ...b, ...d, ...c);
      for (let k = 0; k < 6; k++) col.push(color.r, color.g, color.b);
    };
    const P = (i, lateral, y) => [rd.x[i] + rd.nx[i] * lateral, y, rd.z[i] + rd.nz[i] * lateral];
    for (let i = 0; i < n; i++) {
      const j = i + 1;
      quad(P(i, W, rd.y[i]), P(i, -W, rd.y[i]), P(j, W, rd.y[j]), P(j, -W, rd.y[j]), asphalt);         // top
      quad(P(i, W, rd.y[i]), P(j, W, rd.y[j]), P(i, W, rd.yb[i]), P(j, W, rd.yb[j]), side);            // left wall
      quad(P(j, -W, rd.y[j]), P(i, -W, rd.y[i]), P(j, -W, rd.yb[j]), P(i, -W, rd.yb[i]), side);        // right wall
      quad(P(i, -W, rd.yb[i]), P(i, W, rd.yb[i]), P(j, -W, rd.yb[j]), P(j, W, rd.yb[j]), side);        // underside
      if (i % 8 < 4) {                                                                                   // centre dashes
        quad(P(i, 0.05, rd.y[i] + 0.014), P(i, -0.05, rd.y[i] + 0.014), P(j, 0.05, rd.y[j] + 0.014), P(j, -0.05, rd.y[j] + 0.014), paint);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    this.mesh = new THREE.Mesh(geo, toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide }));
    this.mesh.receiveShadow = true; this.mesh.castShadow = true;
  }
}

/** A red double-decker and a black cab looping around the ring road. */
class Traffic {
  constructor(M, lights, softTex) {
    this.group = new THREE.Group();
    this.vehicles = [];
    this.glowMat = new THREE.SpriteMaterial({
      map: softTex, color: 0xfff0b0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    lights.addCustom('city', (e) => { this.glowMat.opacity = 0.9 * e; });

    const bus = new MeshBuilder();
    bus.box(M.red, 0.86, 1.14, 2.3, 0, 0.2, 0);
    bus.box(M.cream, 0.8, 0.06, 2.2, 0, 1.34, 0);
    bus.box(M.winCityA, 0.89, 0.27, 1.9, 0, 0.52, 0.06);
    bus.box(M.winCityA, 0.89, 0.25, 2.06, 0, 0.98, 0);
    bus.box(M.winCityA, 0.7, 0.27, 0.05, 0, 0.52, 1.14);
    bus.box(M.winCityA, 0.7, 0.25, 0.05, 0, 0.98, 1.14);
    bus.box(M.gold, 0.5, 0.1, 0.05, 0, 0.84, 1.14);
    this._wheels(bus, M, 0.45, 0.72, 0.2);
    this._headlights(bus, M, 0.28, 0.3, 1.16);
    this._add(bus, 0.05, 2.6, 1.25);

    const cab = new MeshBuilder();
    cab.box(M.cab, 0.72, 0.42, 1.5, 0, 0.16, 0);
    cab.box(M.cab, 0.66, 0.36, 0.86, 0, 0.58, -0.1);
    cab.box(M.winCityB, 0.68, 0.22, 0.7, 0, 0.64, -0.1);
    cab.box(M.lampBulb, 0.22, 0.09, 0.12, 0, 0.94, 0.05);
    this._wheels(cab, M, 0.37, 0.48, 0.16);
    this._headlights(cab, M, 0.24, 0.3, 0.76);
    this._add(cab, 0.55, 3.1, 0.8);
  }
  _wheels(b, M, x, z, r) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.geo(M.tire, new THREE.CylinderGeometry(r, r, 0.14, 10), sx * x, r, sz * z, 0, 0, Math.PI / 2);
    }
  }
  _headlights(b, M, x, y, z) {
    for (const sx of [-1, 1]) b.box(M.headlight, 0.16, 0.1, 0.05, sx * x, y, z);
  }
  _add(builder, u, speed, noseZ) {
    const g = new THREE.Group();
    g.rotation.order = 'YXZ';
    builder.build(g);
    const beam = new THREE.Sprite(this.glowMat);
    beam.scale.set(1.5, 1.5, 1);
    beam.position.set(0, 0.36, noseZ + 0.15);
    g.add(beam);
    this.group.add(g);
    this.vehicles.push({ g, u, speed });
  }
  update(dt) {
    const rd = World.road, n = rd.count;
    for (const v of this.vehicles) {
      v.u = (v.u + (v.speed * dt) / rd.length) % 1;
      // Position: linear interpolation between pre-sampled road points;
      // heading / pitch from the segment direction (so ramps tilt the bus).
      const f = v.u * n, i = Math.floor(f) % n, k = f - Math.floor(f), j = i + 1;
      const dx = rd.x[j] - rd.x[i], dy = rd.y[j] - rd.y[i], dz = rd.z[j] - rd.z[i];
      v.g.position.set(rd.x[i] + dx * k, rd.y[i] + dy * k, rd.z[i] + dz * k);
      v.g.rotation.y = Math.atan2(dx, dz);
      v.g.rotation.x = damp(v.g.rotation.x, -Math.atan2(dy, Math.hypot(dx, dz)), 8, dt);
    }
  }
}

/** Terraced houses, the Gherkin, the Shard, phone boxes, lamps, a snowman. */
class City {
  constructor(M, lights, glow) {
    this.group = new THREE.Group();
    const b = new MeshBuilder();

    // Pastel terraces (Notting-Hill style).  [centre x, centre z, yaw, houses]
    const rows = [[-2.2, -5.2, 0, 4], [-13.5, -7.5, Math.PI / 2, 4], [-3.5, -17.3, 0, 4], [8.5, -16.6, -0.3, 3], [19.8, -4.5, -Math.PI / 2, 3]];
    for (const [cx, cz, ry, n] of rows) {
      const W = 1.7;
      for (let k = 0; k < n; k++) {
        const off = (k - (n - 1) / 2) * W;
        const x = cx + Math.cos(ry) * off, z = cz - Math.sin(ry) * off;
        b.push(x, World.groundHeight(x, z), z, ry);
        this._house(b, M, W);
        b.pop();
        World.addObstacle(x, z, 1.7);
      }
    }
    // Red telephone boxes.
    for (const [x, z] of [[-1.0, 13.4], [-5.8, 2.8], [8.2, 18.4]]) {
      b.push(x, World.groundHeight(x, z), z, rand(TAU));
      b.box(M.red, 0.5, 1.2, 0.5, 0, -0.05, 0);
      b.box(M.red, 0.58, 0.1, 0.58, 0, 1.15, 0);
      b.box(M.winCityA, 0.52, 0.7, 0.3, 0, 0.3, 0);
      b.box(M.winCityA, 0.3, 0.7, 0.52, 0, 0.3, 0);
      b.pop();
      World.addObstacle(x, z, 0.9);
    }
    // Street lamps along the road (skipping bridges and the water).
    const rd = World.road;
    let side = 1;
    for (let i = 10; i < rd.count; i += 26) {
      if (World.deckHeight(rd.x[i], rd.z[i]) > 0.02) continue;
      side = -side;
      const x = rd.x[i] + rd.nx[i] * 1.45 * side, z = rd.z[i] + rd.nz[i] * 1.45 * side;
      if (World.waterDist(x, z) < World.RIVER_HALF * 1.35 || World.blocked(x, z, 0.3) || World.rimU(x, z) > 0.93) continue;
      const y = World.groundHeight(x, z);
      b.cyl(M.dark, 0.045, 0.07, 1.75, 5, x, y - 0.1, z);
      b.box(M.dark, 0.3, 0.05, 0.3, x, y + 1.93, z);
      b.sphere(M.lampBulb, 0.15, x, y + 1.78, z);
      glow.add(x, y + 1.78, z);
      World.addObstacle(x, z, 0.6);
    }
    b.build(this.group);

    // The Gherkin — lathe profile with a diamond-lattice glass texture.
    const G = LAYOUT.gherkin;
    const gTex = Tex.gherkin(); gTex.repeat.set(9, 5);
    const gMat = lights.addEmissive('city', toon(0xffffff, { map: gTex, emissive: 0x8fe9ff }), 0.55);
    gMat.emissiveMap = gTex;
    const profile = [[1.3, 0], [1.62, 1.4], [1.78, 3], [1.72, 4.6], [1.48, 6], [1.05, 7.2], [0.52, 8.05], [0.02, 8.45]]
      .map((p) => new THREE.Vector2(p[0], p[1]));
    const gherkin = new THREE.Mesh(new THREE.LatheGeometry(profile, 18), gMat);
    gherkin.position.set(G.x, World.groundHeight(G.x, G.z) - 0.2, G.z);
    gherkin.castShadow = gherkin.receiveShadow = true;
    this.group.add(gherkin);
    World.addObstacle(G.x, G.z, 2.7);

    // The Shard — two interleaved glass spires.
    const S = LAYOUT.shard;
    const sTex = Tex.shard(); sTex.repeat.set(2, 9);
    const sMat = lights.addEmissive('city', toon(0xffffff, { map: sTex, emissive: 0xfff0c4 }), 0.5);
    sMat.emissiveMap = sTex;
    const shard = new THREE.Group();
    const s1 = new THREE.CylinderGeometry(0.1, 2.2, 11.5, 4, 1); s1.rotateY(Math.PI / 4); s1.translate(0, 5.75, 0);
    const s2 = new THREE.CylinderGeometry(0.05, 1.9, 12.4, 4, 1); s2.rotateY(Math.PI / 4 + 0.45); s2.translate(0.1, 6.2, 0.05);
    for (const src of [s1, s2]) {
      const g = src.toNonIndexed();
      g.computeVertexNormals();               // one normal per face → crisp glass shards
      const m = new THREE.Mesh(g, sMat);
      m.castShadow = m.receiveShadow = true;
      shard.add(m);
    }
    shard.position.set(S.x, World.groundHeight(S.x, S.z) - 0.2, S.z);
    this.group.add(shard);
    World.addObstacle(S.x, S.z, 2.7);

    // Snowman — pops up only in winter.
    const sb = new MeshBuilder();
    sb.sphere(M.snow, 0.62, 0, 0.5, 0);
    sb.sphere(M.snow, 0.44, 0, 1.3, 0);
    sb.sphere(M.snow, 0.32, 0, 1.92, 0);
    sb.geo(M.carrot, new THREE.ConeGeometry(0.07, 0.34, 6), 0, 1.92, 0.42, Math.PI / 2);
    sb.cyl(M.dark, 0.2, 0.2, 0.3, 8, 0, 2.2, 0);
    sb.cyl(M.dark, 0.32, 0.32, 0.04, 10, 0, 2.18, 0);
    sb.box(M.red, 0.5, 0.12, 0.5, 0, 1.62, 0);
    for (const sx of [-1, 1]) sb.sphere(M.dark, 0.045, sx * 0.11, 2.0, 0.28);
    this.snowman = new THREE.Group();
    sb.build(this.snowman);
    const SM = LAYOUT.snowman;
    this.snowman.position.set(SM.x, World.groundHeight(SM.x, SM.z), SM.z);
    this.snowman.rotation.y = 0.5;
    this.snowman.visible = false;
    this.group.add(this.snowman);
    World.addObstacle(SM.x, SM.z, 1.3);

    this.M = M;
    this._c = new THREE.Color();
  }

  _house(b, M, W) {
    const d = 1.8, h = rand(2.1, 2.9);
    const wall = pick(M.walls), roof = rng() < 0.5 ? M.roofA : M.roofB, door = pick(M.doors);
    const win = () => (rng() < 0.62 ? M.winCityA : M.winCityB);
    b.box(wall, W, h + 0.5, d, 0, -0.5, 0);
    b.box(M.white, W + 0.08, 0.12, d + 0.08, 0, h - 0.12, 0);
    b.prism(roof, W + 0.04, 0.85, d + 0.26, 0, h, 0);
    b.box(M.brick, 0.28, 0.8, 0.28, W * 0.26, h + 0.25, -d * 0.2);
    b.box(door, 0.38, 0.78, 0.08, -W * 0.22, 0, d / 2);
    b.box(M.white, 0.52, 0.08, 0.14, -W * 0.22, 0.78, d / 2);
    b.box(win(), 0.42, 0.5, 0.07, W * 0.22, 0.32, d / 2);
    const floors = h > 2.5 ? [1.2, 1.95] : [1.25];
    for (const y of floors) for (const sx of [-1, 1]) {
      b.box(win(), 0.4, 0.48, 0.07, sx * W * 0.22, y, d / 2);
      b.box(win(), 0.4, 0.48, 0.07, sx * W * 0.22, y, -d / 2);
    }
  }

  applySeason(blend) {
    // Snow settles on every roof: tint the shared roof / slate materials.
    for (const s of this.M.snowy) s.material.color.copy(s.base).lerp(SNOW_TINT, blend.snowCover * 0.82);
    const k = smoothstep(0.35, 1, blend.snowCover);
    this.snowman.visible = k > 0.01;
    this.snowman.scale.setScalar(Math.max(0.001, k));
  }
}

/**
 * Trees and flowers, all instanced.  Foliage colour is re-blended per tree
 * from a four-entry seasonal palette whenever the season weights move:
 * cherry blossom in spring, deep green in summer, red / amber in autumn and
 * snow-laden white in winter.
 */
class Vegetation {
  constructor(M) {
    this.group = new THREE.Group();
    const PAL = {
      cherry: [['#ffb7d5', '#ff9ec4', '#ffd0e4'], ['#63c04e', '#58b548', '#6cc656'], ['#e8642a', '#d9432a', '#f0892b'], ['#f2f6fb', '#e8eff7', '#f7fafd']],
      oak: [['#a3e06e', '#93d660', '#b4e884'], ['#3fa34d', '#369646', '#4bb058'], ['#f2a93b', '#e07b1f', '#f6c945'], ['#eaf1f8', '#e1eaf3', '#f3f7fb']],
      pine: [['#3f9a5f', '#3a9058'], ['#2e8b57', '#2a8050'], ['#3b8a56', '#35804f'], ['#c5dedd', '#d3e7e6']],
    };
    for (const k in PAL) PAL[k] = PAL[k].map((list) => list.map(C));
    this.PAL = PAL;

    // Rejection-sample tree positions away from water, road and buildings.
    const trees = [];
    for (let tries = 0; tries < 4000 && trees.length < 50; tries++) {
      const a = rand(TAU), r = Math.sqrt(rng()) * 21.5, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (World.rimU(x, z) > 0.9 || World.waterDist(x, z) < World.RIVER_HALF * 1.6) continue;
      if (World.roadDist(x, z) < 1.9 || World.blocked(x, z, 0.9)) continue;
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.1)) continue;
      const q = rng();
      trees.push({ x, z, y: World.groundHeight(x, z), type: q < 0.38 ? 'cherry' : q < 0.74 ? 'oak' : 'pine',
        s: rand(0.85, 1.3), variant: Math.floor(rng() * 3), yaw: rand(TAU) });
    }
    this.trees = trees;
    const round = trees.filter((t) => t.type !== 'pine'), pines = trees.filter((t) => t.type === 'pine');

    const dummy = new THREE.Object3D();
    const put = (mesh, i, x, y, z, sx, sy, sz, ry = 0) => {
      dummy.position.set(x, y, z); dummy.scale.set(sx, sy, sz); dummy.rotation.set(0, ry, 0);
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    };
    const instanced = (geo, mat, count) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    // Trunks
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.22, 1, 6); trunkGeo.translate(0, 0.5, 0);
    const trunks = instanced(trunkGeo, M.trunk, trees.length);
    trees.forEach((t, i) => {
      t.trunkH = (t.type === 'pine' ? 0.7 : rand(1.0, 1.5)) * t.s;
      put(trunks, i, t.x, t.y - 0.15, t.z, t.s, t.trunkH + 0.15, t.s);
    });
    // Round canopies: three faceted blobs per tree
    const blobGeo = new THREE.IcosahedronGeometry(1, 1); blobGeo.computeVertexNormals();
    this.blobs = instanced(blobGeo, toon(0xffffff), round.length * 3);
    this.blobInfo = [];
    this.leafSources = []; this.blossomSources = [];
    round.forEach((t, k) => {
      const top = t.y + t.trunkH, s = t.s;
      const offs = [[0, 0.75, 0, 1.15], [0.62, 0.35, 0.25, 0.8], [-0.5, 0.42, -0.4, 0.86]];
      offs.forEach(([ox, oy, oz, sc], q) => {
        const c = Math.cos(t.yaw), sn = Math.sin(t.yaw);
        put(this.blobs, k * 3 + q, t.x + (ox * c - oz * sn) * s, top + oy * s, t.z + (ox * sn + oz * c) * s, sc * s, sc * s * 0.9, sc * s, rand(TAU));
        this.blobInfo.push({ tree: t, shade: q === 0 ? 1.04 : 0.93 });
      });
      const src = { x: t.x, y: top + 0.8 * s, z: t.z, r: 1.1 * s };
      this.leafSources.push(src);
      if (t.type === 'cherry') this.blossomSources.push(src);
    });
    // Pines: three stacked cones
    const coneGeo = new THREE.ConeGeometry(1, 1, 7); coneGeo.translate(0, 0.5, 0);
    this.cones = instanced(coneGeo, toon(0xffffff), Math.max(1, pines.length * 3));
    this.coneInfo = [];
    pines.forEach((t, k) => {
      const base = t.y + t.trunkH * 0.7, s = t.s;
      [[0, 1.05, 1.5], [0.85, 0.85, 1.35], [1.65, 0.6, 1.25]].forEach(([oy, r, h], q) => {
        put(this.cones, k * 3 + q, t.x, base + oy * s, t.z, r * s, h * s, r * s, t.yaw);
        this.coneInfo.push({ tree: t, shade: 0.92 + q * 0.07 });
      });
    });
    for (const t of trees) World.addObstacle(t.x, t.z, 0.9);

    // Flower dots scattered over the lawns (scaled away outside spring/summer).
    const FL = 150, flowerCols = [0xff6fa5, 0xffe14a, 0xffffff, 0xb48cff, 0xff8a5c].map(C);
    this.flowers = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.15, 0), toon(0xffffff), FL);
    this.flowers.frustumCulled = false;
    let placed = 0;
    for (let tries = 0; tries < 3000 && placed < FL; tries++) {
      const a = rand(TAU), r = Math.sqrt(rng()) * 21, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (World.rimU(x, z) > 0.9 || World.waterDist(x, z) < World.RIVER_HALF * 1.45) continue;
      if (World.roadDist(x, z) < 1.3 || World.blocked(x, z, -0.3)) continue;
      put(this.flowers, placed, x, World.groundHeight(x, z) + 0.12, z, 1, 1, 1);
      this.flowers.setColorAt(placed, pick(flowerCols));
      placed++;
    }
    this.flowers.count = placed;
    this.group.add(this.flowers);
    this._c = new THREE.Color();
  }

  _treeColor(tree, w, out) {
    const pal = this.PAL[tree.type];
    out.setRGB(0, 0, 0);
    for (let s = 0; s < 4; s++) {
      const c = pal[s][tree.variant % pal[s].length];
      out.r += c.r * w[s]; out.g += c.g * w[s]; out.b += c.b * w[s];
    }
    return out;
  }

  applySeason(weights, blend) {
    const c = this._c;
    this.blobInfo.forEach((info, i) => {
      this._treeColor(info.tree, weights, c).multiplyScalar(info.shade);
      this.blobs.setColorAt(i, c);
    });
    this.coneInfo.forEach((info, i) => {
      this._treeColor(info.tree, weights, c).multiplyScalar(info.shade);
      this.cones.setColorAt(i, c);
    });
    if (this.blobs.instanceColor) this.blobs.instanceColor.needsUpdate = true;
    if (this.cones.instanceColor) this.cones.instanceColor.needsUpdate = true;
    this.flowers.visible = blend.flowers > 0.03;
    this.flowers.scale.y = Math.max(0.001, blend.flowers);
  }
}

/** Puffy toon clouds orbiting the island; amount follows the season. */
class Clouds {
  constructor() {
    this.group = new THREE.Group();
    this.items = [];
    const baseMat = toon(0xffffff, { transparent: true });
    const N = 13;
    for (let i = 0; i < N; i++) {
      const b = new MeshBuilder();
      const puffs = 4 + Math.floor(rng() * 3);
      for (let p = 0; p < puffs; p++) {
        const r = rand(0.75, 1.3) * (p === 0 ? 1.25 : 1);
        b.sphere(baseMat, r, (p - (puffs - 1) / 2) * 1.05 + rand(-0.2, 0.2), rand(-0.1, 0.35) + (p === 0 ? 0.3 : 0), rand(-0.5, 0.5), 1, 0.72, 1);
      }
      const holder = new THREE.Group();
      const [mesh] = b.build(holder, { cast: false, receive: false });
      mesh.material = baseMat.clone();
      mesh.material.gradientMap = GRADIENT;
      const high = i % 2 === 0;
      const item = {
        holder, material: mesh.material,
        radius: high ? rand(33, 50) : rand(30, 44),
        y: high ? rand(10, 23) : rand(-17, -3),
        angle: (i / N) * TAU + rand(-0.3, 0.3),
        speed: rand(0.012, 0.03) * (rng() < 0.5 ? 1 : 0.8),
        size: rand(1.7, 3.4),
        threshold: (i * 7 % N) / N,    // clouds beyond the season's "cloudiness" shrink away
        grow: 0, fade: 1, phase: rand(TAU),
      };
      this.items.push(item);
      this.group.add(holder);
    }
    this._v = new V3(); this._d = new V3();
  }

  update(dt, time, blend, day, camera, target) {
    const camDist = camera.position.distanceTo(target);
    this._d.subVectors(target, camera.position).normalize();
    for (const c of this.items) {
      c.angle += c.speed * (0.5 + blend.wind) * dt;
      c.holder.position.set(Math.cos(c.angle) * c.radius, c.y + Math.sin(time * 0.3 + c.phase) * 0.7, Math.sin(c.angle) * c.radius);
      c.holder.rotation.y = -c.angle + Math.PI / 2;
      c.grow = damp(c.grow, blend.cloudiness > c.threshold ? 1 : 0, 1.1, dt);
      const s = c.size * c.grow;
      c.holder.visible = c.grow > 0.02;
      c.holder.scale.setScalar(Math.max(0.001, s));
      // Fade clouds that drift between the camera and the island so the
      // landmarks are never hidden: measure distance to the view axis.
      this._v.subVectors(c.holder.position, camera.position);
      const along = this._v.dot(this._d);
      let fade = 1;
      if (along > 0 && along < camDist * 0.97) {
        const lateral = this._v.addScaledVector(this._d, -along).length();
        const cone = 27 * (along / camDist) + c.size * 1.6;
        fade = smoothstep(cone * 0.75, cone * 1.25, lateral);
      }
      c.fade = damp(c.fade, fade, 3, dt);
      c.material.opacity = c.fade;
      c.material.color.copy(blend.cloudTint);
      // A little self-illumination carries the sky's sunset / night tint.
      c.material.emissive.copy(day.cloudGlow).multiplyScalar(0.3);
    }
  }
}

/** A striped hot-air balloon drifting around the island. */
class Balloon {
  constructor(M) {
    this.group = new THREE.Group();
    const env = new THREE.SphereGeometry(2.3, 12, 10).toNonIndexed();
    env.scale(1, 1.18, 1);
    const p = env.attributes.position, col = new Float32Array(p.count * 3);
    const stripes = [C(0xe23a34), C(0xf7f3e8), C(0x2c5fa8), C(0xf7f3e8)];
    for (let v = 0; v < p.count; v += 3) {
      const cx = (p.getX(v) + p.getX(v + 1) + p.getX(v + 2)) / 3, cz = (p.getZ(v) + p.getZ(v + 1) + p.getZ(v + 2)) / 3;
      const seg = Math.floor(((Math.atan2(cz, cx) + Math.PI) / TAU) * 12 + 0.001) % 12;
      const c = stripes[seg % 4];
      for (let k = 0; k < 3; k++) { col[(v + k) * 3] = c.r; col[(v + k) * 3 + 1] = c.g; col[(v + k) * 3 + 2] = c.b; }
    }
    env.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const envelope = new THREE.Mesh(env, toon(0xffffff, { vertexColors: true }));
    envelope.position.y = 3.6;
    this.group.add(envelope);
    const b = new MeshBuilder();
    b.box(M.trunk, 0.8, 0.6, 0.8, 0, -0.3, 0);
    b.cyl(M.cream, 0.75, 1.0, 0.5, 10, 0, 0.75, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.beam(M.dark, new V3(sx * 0.36, 0.3, sz * 0.36), new V3(sx * 0.7, 1.1, sz * 0.7), 0.025, 4);
    }
    b.build(this.group, { cast: false, receive: false });
    this.angle = 2.2;
  }
  update(dt, time) {
    this.angle -= dt * 0.035;
    this.group.position.set(Math.cos(this.angle) * 31, 12.5 + Math.sin(time * 0.5) * 1.4, Math.sin(this.angle) * 31);
    this.group.rotation.y = time * 0.12;
    this.group.rotation.z = Math.sin(time * 0.7) * 0.04;
  }
}

/* ==========================================================================
 * 9. DayNightCycle
 * Day-time `t` runs 0 → 1 every CONFIG.dayLength (15 s):
 *     0.00 ─ day ─ 0.38 ─ dusk ─ 0.52 ─ night ─ 0.88 ─ dawn ─ 0.97 ─ day
 * Sky gradient, hemisphere light, cloud tint and star visibility are stored
 * as key-frames along `t` and interpolated with smoothstep (the last key
 * repeats the first, so the loop is seamless).  The sun and moon ride
 * opposite ends of a tilted circular orbit; a single shadow-casting
 * DirectionalLight follows whichever of the two is above the horizon and its
 * intensity is forced through zero at the hand-over, so the switch is
 * invisible.
 * ========================================================================== */
const SKY_KEYS = [
  // t,    zenith,    horizon,   nadir,     hemi sky,  hemi gnd,  hemiI, cloud glow, stars, horizon glow, glow colour
  [0.00, '#3d9bf5', '#bfe5ff', '#dff2ff', '#eaf5ff', '#b3a58c', 0.58, '#ffffff', 0.0, 0.20, '#fff3c4'],
  [0.20, '#2b8df2', '#a9dcff', '#d8f0ff', '#f0f8ff', '#b8aa90', 0.60, '#ffffff', 0.0, 0.12, '#fff6d8'],
  [0.34, '#4a8fe6', '#ffe0ad', '#ffe9c8', '#fff0d6', '#a58c6c', 0.57, '#fff0dc', 0.0, 0.40, '#ffd28a'],
  [0.43, '#5a5cba', '#ff9b5e', '#ffb88a', '#ffc9a2', '#7d5c6c', 0.50, '#ffac98', 0.05, 1.00, '#ff8a3d'],
  [0.50, '#2b2f78', '#c76a9e', '#7b4c8e', '#a493dc', '#3f3a68', 0.44, '#b98ac4', 0.45, 0.55, '#ff6a5a'],
  [0.58, '#0b1340', '#26326f', '#141b48', '#7888e0', '#232850', 0.42, '#4c5a9c', 1.0, 0.00, '#3a4a9a'],
  [0.84, '#0b1340', '#26326f', '#141b48', '#7888e0', '#232850', 0.42, '#4c5a9c', 1.0, 0.00, '#3a4a9a'],
  [0.90, '#1d2b70', '#8660a8', '#3c3c7e', '#9690dc', '#34325e', 0.44, '#9a84c0', 0.5, 0.45, '#ff7a8a'],
  [0.955, '#5d93e6', '#ffb07c', '#ffd2ac', '#ffdcc6', '#86707e', 0.52, '#ffc8b4', 0.0, 1.00, '#ffa05a'],
  [1.00, '#3d9bf5', '#bfe5ff', '#dff2ff', '#eaf5ff', '#b3a58c', 0.58, '#ffffff', 0.0, 0.20, '#fff3c4'],
].map((k) => ({ t: k[0], top: C(k[1]), hor: C(k[2]), bot: C(k[3]), hs: C(k[4]), hg: C(k[5]), hi: k[6],
  cloud: C(k[7]), stars: k[8], glow: k[9], glowCol: C(k[10]) }));

class DayNightCycle {
  constructor(scene, shadowSize) {
    this.t = 0.03;
    this.paused = false;
    this.seek = null;            // target time for a fast-forward "jump"
    this.sunDir = new V3(0, 1, 0);
    this.moonDir = new V3(0, -1, 0);
    this.dayness = 1; this.nightness = 0;
    this.lightsOn = false;
    this.cloudGlow = new THREE.Color();
    const col = this.col = { top: C(0), hor: C(0), bot: C(0), hs: C(0), hg: C(0), glow: C(0) };

    scene.fog = new THREE.FogExp2(0xbfe5ff, 0.005);
    this.fog = scene.fog;

    // ---- Sky dome: vertical gradient + glow hugging the horizon near the sun
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        topColor: { value: col.top }, horizonColor: { value: col.hor }, bottomColor: { value: col.bot },
        glowColor: { value: col.glow }, glowStrength: { value: 0 }, sunDir: { value: this.sunDir },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 topColor, horizonColor, bottomColor, glowColor, sunDir;
        uniform float glowStrength;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = h >= 0.0 ? mix(horizonColor, topColor, pow(h, 0.55))
                              : mix(horizonColor, bottomColor, pow(-h, 0.6));
          float sd = max(dot(d, normalize(sunDir)), 0.0);
          float band = exp(-abs(h) * 4.5);
          col += glowColor * glowStrength * (pow(sd, 5.0) * 0.5 * band + pow(sd, 40.0) * 0.45);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 20), this.skyMat);
    sky.renderOrder = -10; sky.frustumCulled = false;
    scene.add(sky);

    // ---- Stars
    const SN = 520, sp = new Float32Array(SN * 3), sc = new Float32Array(SN * 3);
    for (let i = 0; i < SN; i++) {
      const u = rng() * 2 - 1, a = rng() * TAU, r = Math.sqrt(1 - u * u), b = 0.55 + rng() * 0.45;
      sp[i * 3] = Math.cos(a) * r * 600; sp[i * 3 + 1] = u * 600; sp[i * 3 + 2] = Math.sin(a) * r * 600;
      sc[i * 3] = b; sc[i * 3 + 1] = b; sc[i * 3 + 2] = Math.min(1, b + 0.12);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    this.starMat = new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.frustumCulled = false; this.stars.renderOrder = -9;
    scene.add(this.stars);

    // ---- Sun & moon discs with soft halos
    const soft = Tex.soft();
    const disc = (radius, color, haloScale, haloColor) => {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color, fog: false, transparent: true });
      g.add(new THREE.Mesh(new THREE.SphereGeometry(radius, 24, 16), mat));
      const haloMat = new THREE.SpriteMaterial({ map: soft, color: haloColor, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(haloScale, haloScale, 1);
      g.add(halo);
      scene.add(g);
      return { g, mat, haloMat, halo, haloScale };
    };
    this.sun = disc(17, 0xfff3b0, 130, 0xffe9a0);
    this.moon = disc(13, 0xf6f3e2, 80, 0x9fb6ff);
    const craterMat = new THREE.MeshBasicMaterial({ color: 0xd9d6c6, fog: false, transparent: true });
    for (const [x, y, r] of [[-4, 3, 3], [4.5, -2, 2.2], [-1.5, -5.5, 1.6], [3, 5.5, 1.3]]) {
      const c = new THREE.Mesh(new THREE.CircleGeometry(r, 16), craterMat);
      const z = Math.sqrt(13 * 13 - x * x - y * y) + 0.15;
      c.position.set(x, y, z); c.lookAt(x * 2, y * 2, z * 2);
      this.moon.g.add(c);
    }
    this.craterMat = craterMat;

    // ---- Lights
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x998877, 0.6);
    scene.add(this.hemi);
    this.key = new THREE.DirectionalLight(0xffffff, 0.6);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(shadowSize, shadowSize);
    const sc2 = this.key.shadow.camera;
    sc2.left = -34; sc2.right = 34; sc2.top = 34; sc2.bottom = -34; sc2.near = 10; sc2.far = 170;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.06;
    scene.add(this.key, this.key.target);

    this._sunset = C(0xff7a3a); this._moonCol = C(0x9db4ff); this._sunCol = new THREE.Color();
  }

  get phaseIndex() { return phaseIndexAt(this.t); }
  setTime(t) { this.t = ((t % 1) + 1) % 1; this.seek = null; }
  /** Fast-forward (never rewinds) to the start of the next day phase. */
  nextPhase() {
    const next = PHASES[(phaseIndexAt(this.seek !== null ? this.seek : this.t) + 1) % 4];
    this.seek = (next.start + 0.012) % 1;
  }

  update(dt, blend) {
    // ---- 1. advance the clock (dt-based, so 15 s per day at any frame rate)
    if (this.seek !== null) {
      const remaining = (this.seek - this.t + 1) % 1, step = dt * 1.3;
      if (remaining <= step) { this.t = this.seek; this.seek = null; } else this.t = (this.t + step) % 1;
    } else if (!this.paused) {
      this.t = (this.t + dt / CONFIG.dayLength) % 1;
    }
    const t = this.t, col = this.col;

    // ---- 2. key-frame interpolation
    let i = 0;
    while (i < SKY_KEYS.length - 2 && t >= SKY_KEYS[i + 1].t) i++;
    const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    const f = smooth01(clamp((t - a.t) / (b.t - a.t), 0, 1));
    col.top.copy(a.top).lerp(b.top, f);
    col.hor.copy(a.hor).lerp(b.hor, f);
    col.bot.copy(a.bot).lerp(b.bot, f);
    col.hs.copy(a.hs).lerp(b.hs, f);
    col.hg.copy(a.hg).lerp(b.hg, f);
    col.glow.copy(a.glowCol).lerp(b.glowCol, f);
    this.cloudGlow.copy(a.cloud).lerp(b.cloud, f);
    const stars = lerp(a.stars, b.stars, f), glow = lerp(a.glow, b.glow, f);
    this.nightness = stars; this.dayness = 1 - stars;

    // ---- 3. seasonal mood: tint the daytime sky (milky in spring, deep
    //         azure in summer, warm in autumn, pale in winter)
    col.top.lerp(blend.skyTint, blend.skyTintAmt * this.dayness);
    col.hor.lerp(blend.skyTint, blend.skyTintAmt * 0.45 * this.dayness);
    col.hg.lerp(SNOW_TINT, blend.snowCover * 0.45);   // snow bounces light back up

    // ---- 4. sun & moon on opposite ends of a tilted orbit
    const phi = TAU * (t - CONFIG.noonAt);
    this.sunDir.set(-Math.sin(phi) * 0.9, Math.cos(phi), 0.42).normalize();
    this.moonDir.set(Math.sin(phi) * 0.9, -Math.cos(phi), 0.42).normalize();
    const sunH = this.sunDir.y, moonH = this.moonDir.y;
    this.sun.g.position.copy(this.sunDir).multiplyScalar(430);
    this.moon.g.position.copy(this.moonDir).multiplyScalar(430);
    this.moon.g.lookAt(0, 0, 0);
    const sunVis = smoothstep(-0.3, -0.08, sunH), moonVis = smoothstep(-0.3, -0.08, moonH);
    this._sunCol.copy(this._sunset).lerp(blend.sunColor, smoothstep(0.0, 0.42, sunH));
    this.sun.mat.color.copy(this._sunCol).lerp(WHITE, 0.25);
    this.sun.mat.opacity = sunVis; this.sun.g.visible = sunVis > 0.01;
    this.sun.haloMat.color.copy(this._sunCol);
    this.sun.haloMat.opacity = sunVis * (0.55 + 0.3 * blend.sunI);
    const hs = this.sun.haloScale * (1.5 - 0.5 * smoothstep(0, 0.5, sunH)) * (0.8 + 0.4 * blend.sunI);
    this.sun.halo.scale.set(hs, hs, 1);
    this.moon.mat.opacity = moonVis; this.craterMat.opacity = moonVis; this.moon.g.visible = moonVis > 0.01;
    this.moon.haloMat.opacity = moonVis * 0.5;

    // ---- 5. key light: follows the sun by day, the moon by night
    if (sunH > -0.04) {
      this.key.position.copy(this.sunDir).multiplyScalar(85);
      this.key.color.copy(this._sunCol);
      this.key.intensity = blend.sunI * smoothstep(-0.04, 0.22, sunH);
    } else {
      this.key.position.copy(this.moonDir).multiplyScalar(85);
      this.key.color.copy(this._moonCol);
      this.key.intensity = 0.36 * smoothstep(0.0, 0.25, moonH);
    }
    this.hemi.color.copy(col.hs);
    this.hemi.groundColor.copy(col.hg);
    this.hemi.intensity = lerp(a.hi, b.hi, f) * blend.hemiMul;

    // ---- 6. sky uniforms, fog and stars
    this.skyMat.uniforms.glowStrength.value = glow;
    this.fog.color.copy(col.hor).lerp(col.top, 0.22);
    this.fog.density = blend.fogDensity * (1 + 0.3 * glow);
    this.starMat.opacity = stars * 0.95;
    this.stars.visible = stars > 0.01;
    this.stars.rotation.y = t * 0.6;

    // ---- 7. landmark lighting schedule
    this.lightsOn = t >= CONFIG.lightsOnAt && t < CONFIG.lightsOffAt;
  }
}
const WHITE = C(0xffffff);

/* ==========================================================================
 * 10. Weather
 * All falling particles come from fixed-size pools created once at start-up;
 * nothing is allocated while the scene runs.
 * ========================================================================== */

/**
 * Index-based object pool.  `free` is a stack of unused slot indices:
 * acquire() pops one, release() pushes it back.  O(1) both ways, zero garbage.
 */
class ParticlePool {
  constructor(capacity) {
    this.capacity = capacity;
    this.alive = new Uint8Array(capacity);
    this.free = new Int32Array(capacity);
    for (let i = 0; i < capacity; i++) this.free[i] = capacity - 1 - i;
    this.freeTop = capacity;
    this.active = 0;
  }
  acquire() {
    if (this.freeTop === 0) return -1;
    const i = this.free[--this.freeTop];
    this.alive[i] = 1; this.active++;
    return i;
  }
  release(i) {
    if (!this.alive[i]) return;
    this.alive[i] = 0; this.free[this.freeTop++] = i; this.active--;
  }
}

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const VOLUME = { radius: 30, top: 25, bottom: -20 };

/**
 * Shared emission rule for every pooled system.
 * `target` particles should be alive.  While far below target ("filling",
 * e.g. just after a season starts) new particles may appear anywhere in the
 * volume and scale in, so the sky fills within ~2 s instead of waiting for
 * the first flakes to fall all the way down.  Near the target, each particle
 * that lands or leaves the volume is simply respawned at the top.
 */
function emit(system, target, dt, env) {
  const deficit = target - system.pool.active;
  if (deficit <= 0) return;
  const filling = deficit > target * 0.2;
  let n = Math.min(deficit, Math.ceil((system.pool.capacity * dt) / 2.2));
  while (n-- > 0) system.spawn(env, filling);
}

/** Maple-leaf silhouette (flat, lying in the XZ plane). */
function mapleLeafGeometry() {
  const half = [[0.03, -0.55], [0.03, -0.22], [0.28, -0.32], [0.22, -0.1], [0.5, 0.02], [0.3, 0.1], [0.36, 0.32], [0.15, 0.22], [0.1, 0.36], [0, 0.52]];
  const shape = new THREE.Shape();
  shape.moveTo(half[0][0], half[0][1]);
  for (let i = 1; i < half.length; i++) shape.lineTo(half[i][0], half[i][1]);
  for (let i = half.length - 2; i >= 0; i--) shape.lineTo(-half[i][0], half[i][1]);
  shape.closePath();
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  return g;
}
function petalGeometry() {
  const g = new THREE.CircleGeometry(0.5, 7);
  g.scale(0.62, 1, 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

/**
 * Falling foliage (maple leaves in autumn, blossom petals in spring), drawn
 * with ONE InstancedMesh.  Per-leaf physics:
 *   - Sway: each leaf swings like a pendulum along its own horizontal axis.
 *     `phase` advances at `freq`; lateral velocity = amp·freq·cos(phase).
 *   - Flutter: descent speed is tied to the swing — fastest through the
 *     centre of the arc, slowest at the turning points — which produces the
 *     characteristic zig-zag "falling leaf" path.
 *   - Tumble: continuous spin about two axes plus a banking roll equal to
 *     sin(phase), so the leaf leans into each swing.
 *   - Wind: a shared, slowly gusting wind vector scaled by a per-leaf drag.
 *   - Landing: a leaf that reaches the lawn lies flat, rides the island's
 *     bobbing for a few seconds, shrinks, and its slot returns to the pool.
 */
class FoliageSystem {
  constructor(scene, opt) {
    this.opt = opt;
    const n = opt.capacity;
    this.pool = new ParticlePool(n);
    const F = () => new Float32Array(n);
    this.px = F(); this.py = F(); this.pz = F();
    this.vt = F(); this.phase = F(); this.freq = F(); this.amp = F();
    this.dx = F(); this.dz = F(); this.drag = F();
    this.rx = F(); this.ry = F(); this.wx = F(); this.wy = F();
    this.size = F(); this.age = F(); this.timer = F(); this.rest = F();
    this.state = new Uint8Array(n); // 0 = airborne, 1 = resting on the ground
    this.palette = opt.palette.map(C);
    this.mesh = new THREE.InstancedMesh(opt.geometry, toon(0xffffff, { side: THREE.DoubleSide }), n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < n; i++) { this.mesh.setMatrixAt(i, ZERO_MATRIX); this.mesh.setColorAt(i, WHITE); }
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.dummy = new THREE.Object3D();
    this.presence = 0;
  }

  spawn(env, anywhere) {
    const i = this.pool.acquire();
    if (i < 0) return;
    const o = this.opt, src = o.sources;
    if (src && src.length && Math.random() < o.fromTrees) {
      // shaken loose from a tree canopy
      const s = src[(Math.random() * src.length) | 0], a = Math.random() * TAU, r = Math.random() * s.r;
      this.px[i] = s.x + Math.cos(a) * r; this.pz[i] = s.z + Math.sin(a) * r;
      this.py[i] = env.groundY + s.y + rnd(-0.3, 0.5);
    } else {
      const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * VOLUME.radius;
      this.px[i] = Math.cos(a) * r; this.pz[i] = Math.sin(a) * r;
      this.py[i] = anywhere ? rnd(1.5, VOLUME.top) : VOLUME.top + rnd(-3, 2);
    }
    this.vt[i] = rnd(o.fall[0], o.fall[1]);
    this.phase[i] = Math.random() * TAU;
    this.freq[i] = rnd(1.5, 3.1);
    this.amp[i] = rnd(0.45, 1.25) * o.sway;
    const d = Math.random() * TAU;
    this.dx[i] = Math.cos(d); this.dz[i] = Math.sin(d);
    this.drag[i] = rnd(0.55, 1.1);
    this.rx[i] = Math.random() * TAU; this.ry[i] = Math.random() * TAU;
    this.wx[i] = rnd(-2.6, 2.6); this.wy[i] = rnd(-1.8, 1.8);
    this.size[i] = rnd(o.size[0], o.size[1]);
    this.age[i] = 0; this.state[i] = 0;
    this.mesh.setColorAt(i, this.palette[(Math.random() * this.palette.length) | 0]);
    this.mesh.instanceColor.needsUpdate = true;
  }

  _release(i) { this.pool.release(i); this.mesh.setMatrixAt(i, ZERO_MATRIX); }

  update(dt, intensity, env) {
    const pool = this.pool, n = pool.capacity;
    // `presence` lets stragglers shrink away once their season has gone.
    this.presence = moveToward(this.presence, intensity > 0.03 ? 1 : 0, dt / 3);
    if (this.presence <= 0 && pool.active > 0) { for (let i = 0; i < n; i++) if (pool.alive[i]) this._release(i); }
    emit(this, Math.floor(n * intensity * env.quality), dt, env);
    if (pool.active === 0) {
      if (this.mesh.visible) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = false; }
      return;
    }
    this.mesh.visible = true;
    const d = this.dummy, wind = env.wind, gy = env.groundY;
    for (let i = 0; i < n; i++) {
      if (!pool.alive[i]) continue;
      this.age[i] += dt;
      let scale = this.size[i] * Math.min(1, this.age[i] * 2) * this.presence;
      if (this.state[i] === 0) {
        this.phase[i] += this.freq[i] * dt;
        const s = Math.sin(this.phase[i]), c = Math.cos(this.phase[i]);
        const lateral = this.amp[i] * this.freq[i] * c;                    // pendulum sway velocity
        this.px[i] += (wind.x * this.drag[i] + this.dx[i] * lateral) * dt;
        this.pz[i] += (wind.z * this.drag[i] + this.dz[i] * lateral) * dt;
        this.py[i] -= this.vt[i] * (0.5 + 0.5 * c * c) * dt;                // slow at the ends of each swing
        this.rx[i] += this.wx[i] * dt;
        this.ry[i] += this.wy[i] * dt;
        d.rotation.set(this.rx[i], this.ry[i], s * 0.9);                    // bank into the swing
        if (this.py[i] < gy + 0.12 && this.py[i] > gy - 1.2) {
          const x = this.px[i], z = this.pz[i];
          if (x * x + z * z < 23 * 23 && World.rimU(x, z) < 0.97) {
            const onLand = World.waterDist(x, z) > World.RIVER_HALF * 0.95;
            this.state[i] = 1;
            this.rest[i] = onLand ? World.groundHeight(x, z) + 0.05 : World.WATER_Y + 0.04;
            this.timer[i] = onLand ? rnd(2.2, 5) : 1.0;
          }
        } else if (this.py[i] < VOLUME.bottom) { this._release(i); continue; }
      } else {
        this.timer[i] -= dt;
        if (this.timer[i] <= 0) { this._release(i); continue; }
        this.py[i] = gy + this.rest[i];
        scale *= Math.min(1, this.timer[i] / 0.6);
        d.rotation.set(0, this.ry[i], 0);
      }
      d.position.set(this.px[i], this.py[i], this.pz[i]);
      d.scale.setScalar(scale);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/**
 * Snow — one THREE.Points draw call with a tiny custom shader (per-flake size,
 * soft round sprite, scene fog).  Dead slots are parked with size 0 and
 * clipped in the vertex shader.
 */
class SnowSystem {
  constructor(scene, capacity) {
    const n = capacity;
    this.pool = new ParticlePool(n);
    this.pos = new Float32Array(n * 3);
    this.sizeAttr = new Float32Array(n);
    this.size = new Float32Array(n); this.vy = new Float32Array(n);
    this.phase = new Float32Array(n); this.freq = new Float32Array(n);
    this.amp = new Float32Array(n); this.age = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizeAttr, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uScale: { value: 600 }, uColor: { value: new THREE.Color(0xffffff) }, uOpacity: { value: 0.95 },
      }]),
      vertexShader: `
        attribute float aSize;
        uniform float uScale;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = max(aSize * uScale / -mvPosition.z, 1.6);
          if (aSize <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        #include <fog_pars_fragment>
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.2, d);
          if (a < 0.02) discard;
          gl_FragColor = vec4(uColor, a * uOpacity);
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, fog: true,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
    this.presence = 0;
    this._night = C(0x9fb0e6);
  }

  spawn(env, anywhere) {
    const i = this.pool.acquire();
    if (i < 0) return;
    const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * VOLUME.radius;
    this.pos[i * 3] = Math.cos(a) * r;
    this.pos[i * 3 + 1] = anywhere ? rnd(1, VOLUME.top) : VOLUME.top + rnd(-2, 3);
    this.pos[i * 3 + 2] = Math.sin(a) * r;
    this.size[i] = rnd(0.24, 0.6);
    this.vy[i] = rnd(2.4, 4.6) * (0.6 + this.size[i]);   // bigger flakes fall a little faster
    this.phase[i] = Math.random() * TAU;
    this.freq[i] = rnd(0.8, 2.2);
    this.amp[i] = rnd(0.3, 1.1);
    this.age[i] = 0;
  }

  update(dt, intensity, env, dayness) {
    const pool = this.pool, n = pool.capacity, pos = this.pos;
    this.presence = moveToward(this.presence, intensity > 0.03 ? 1 : 0, dt / 2.5);
    if (this.presence <= 0 && pool.active > 0) {
      for (let i = 0; i < n; i++) if (pool.alive[i]) { pool.release(i); this.sizeAttr[i] = 0; }
      this.points.geometry.attributes.aSize.needsUpdate = true;
    }
    emit(this, Math.floor(n * intensity * env.quality), dt, env);
    if (pool.active === 0) { this.points.visible = false; return; }
    this.points.visible = true;
    const wind = env.wind, gy = env.groundY;
    for (let i = 0; i < n; i++) {
      if (!pool.alive[i]) continue;
      const k = i * 3;
      this.age[i] += dt;
      this.phase[i] += this.freq[i] * dt;
      // drift: wind + a lazy horizontal wobble unique to each flake
      pos[k] += (wind.x * 0.8 + Math.cos(this.phase[i]) * this.amp[i]) * dt;
      pos[k + 2] += (wind.z * 0.8 + Math.sin(this.phase[i] * 0.83 + 1.7) * this.amp[i]) * dt;
      pos[k + 1] -= this.vy[i] * dt;
      const y = pos[k + 1];
      // settle on the island (recycle) or fall out of the volume (recycle)
      if (y < VOLUME.bottom || (y < gy + 0.05 && y > gy - 1.0 && pos[k] * pos[k] + pos[k + 2] * pos[k + 2] < 22.5 * 22.5)) {
        pool.release(i); this.sizeAttr[i] = 0;
        continue;
      }
      this.sizeAttr[i] = this.size[i] * Math.min(1, this.age[i] * 2.5) * this.presence;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.aSize.needsUpdate = true;
    this.material.uniforms.uColor.value.copy(this._night).lerp(WHITE, dayness);
  }
}

/** Spring drizzle — pooled streaks drawn as one LineSegments batch. */
class RainSystem {
  constructor(scene, capacity) {
    const n = capacity;
    this.pool = new ParticlePool(n);
    this.pos = new Float32Array(n * 6).fill(0);
    for (let i = 0; i < n; i++) { this.pos[i * 6 + 1] = 9999; this.pos[i * 6 + 4] = 9999; }
    this.hx = new Float32Array(n); this.hy = new Float32Array(n); this.hz = new Float32Array(n);
    this.speed = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.LineBasicMaterial({ color: 0xd4ecff, transparent: true, opacity: 0.5, depthWrite: false });
    this.lines = new THREE.LineSegments(geo, this.material);
    this.lines.frustumCulled = false; this.lines.visible = false;
    scene.add(this.lines);
  }
  spawn(env, anywhere) {
    const i = this.pool.acquire();
    if (i < 0) return;
    const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * VOLUME.radius;
    this.hx[i] = Math.cos(a) * r; this.hz[i] = Math.sin(a) * r;
    this.hy[i] = anywhere ? rnd(0, VOLUME.top) : VOLUME.top + rnd(0, 4);
    this.speed[i] = rnd(20, 28);
  }
  _park(i) {
    this.pool.release(i);
    this.pos[i * 6 + 1] = 9999; this.pos[i * 6 + 4] = 9999;
  }
  update(dt, intensity, env, dayness) {
    const pool = this.pool, n = pool.capacity, pos = this.pos;
    emit(this, Math.floor(n * intensity * env.quality), dt, env);
    if (pool.active === 0) { this.lines.visible = false; return; }
    this.lines.visible = true;
    const wx = env.wind.x * 1.4, wz = env.wind.z * 1.4, gy = env.groundY;
    for (let i = 0; i < n; i++) {
      if (!pool.alive[i]) continue;
      this.hx[i] += wx * dt; this.hz[i] += wz * dt; this.hy[i] -= this.speed[i] * dt;
      const y = this.hy[i];
      if (y < -14 || (y < gy && y > gy - 2 && this.hx[i] * this.hx[i] + this.hz[i] * this.hz[i] < 22.5 * 22.5)) {
        this._park(i);
        continue;
      }
      const k = i * 6, L = 0.035; // streak = velocity × a short exposure time
      pos[k] = this.hx[i]; pos[k + 1] = y; pos[k + 2] = this.hz[i];
      pos[k + 3] = this.hx[i] - wx * L; pos[k + 4] = y + this.speed[i] * L; pos[k + 5] = this.hz[i] - wz * L;
    }
    this.lines.geometry.attributes.position.needsUpdate = true;
    this.material.opacity = 0.22 + 0.3 * dayness;
  }
}

/** Soft billboards drifting low across the island: spring's morning mist. */
class MistSystem {
  constructor(scene, softTex) {
    this.material = new THREE.SpriteMaterial({ map: softTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.sprites = [];
    for (let i = 0; i < 16; i++) {
      const s = new THREE.Sprite(this.material);
      s.userData = { angle: rand(TAU), radius: rand(3, 25), y: rand(0.6, 5.5), speed: rand(0.02, 0.07) * (rng() < 0.5 ? -1 : 1),
        w: rand(15, 27), h: rand(5.5, 10), phase: rand(TAU) };
      s.visible = false;
      this.sprites.push(s); scene.add(s);
    }
  }
  update(dt, time, amount, env, day) {
    // Mist is thickest around dawn / early morning and thins toward midday.
    const morning = 0.75 + 0.5 * Math.cos(TAU * (day.t - 0.98));
    const opacity = 0.2 * amount * clamp(morning, 0.55, 1.25);
    const visible = opacity > 0.004;
    this.material.opacity = opacity;
    this.material.color.copy(day.col.hor).lerp(WHITE, 0.55 * day.dayness + 0.1);
    for (const s of this.sprites) {
      s.visible = visible;
      if (!visible) continue;
      const u = s.userData;
      u.angle += u.speed * dt * (0.5 + env.windStrength);
      s.position.set(Math.cos(u.angle) * u.radius, env.groundY + u.y + Math.sin(time * 0.4 + u.phase) * 0.5, Math.sin(u.angle) * u.radius);
      const breathe = 1 + 0.08 * Math.sin(time * 0.5 + u.phase);
      s.scale.set(u.w * breathe, u.h * breathe, 1);
    }
  }
}

/** Summer-night fireflies wandering over the lawns. */
class FireflySystem {
  constructor(scene, softTex, count) {
    this.count = count;
    this.pos = new Float32Array(count * 3);
    this.seed = [];
    for (let i = 0; i < count; i++) {
      const a = rand(TAU), r = Math.sqrt(rng()) * 20;
      this.seed.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, y: rand(0.6, 4.5), p: rand(TAU), s: rand(0.4, 1.1) });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.PointsMaterial({ map: softTex, color: 0xf4ff8a, size: 2.6, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false; this.points.visible = false;
    scene.add(this.points);
    this.active = 0;
  }
  update(dt, time, amount, env) {
    const visible = amount > 0.02;
    this.points.visible = visible;
    this.active = visible ? this.count : 0;
    if (!visible) return;
    for (let i = 0; i < this.count; i++) {
      const s = this.seed[i], k = i * 3;
      this.pos[k] = s.x + Math.sin(time * s.s + s.p) * 1.6;
      this.pos[k + 1] = env.groundY + s.y + Math.sin(time * s.s * 1.7 + s.p * 2) * 0.7;
      this.pos[k + 2] = s.z + Math.cos(time * s.s * 0.8 + s.p) * 1.6;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.material.opacity = amount * (0.7 + 0.3 * Math.sin(time * 3.1));
  }
}

/** Owns every weather effect and drives them from the blended season state. */
class WeatherSystem {
  constructor(scene, vegetation) {
    const soft = Tex.soft();
    this.leaves = new FoliageSystem(scene, {
      capacity: CONFIG.pools.leaves, geometry: mapleLeafGeometry(), fall: [1.9, 3.4], sway: 1.2, size: [0.75, 1.2],
      palette: [0xd9381e, 0xe8601c, 0xf08a1c, 0xf2b632, 0xb5281c, 0xc9541a, 0xf6c945],
      sources: vegetation.leafSources, fromTrees: 0.3,
    });
    this.petals = new FoliageSystem(scene, {
      capacity: CONFIG.pools.petals, geometry: petalGeometry(), fall: [1.0, 1.9], sway: 0.9, size: [0.34, 0.52],
      palette: [0xffc9de, 0xffb3d1, 0xffe3ee, 0xffffff, 0xff9ec4],
      sources: vegetation.blossomSources, fromTrees: 0.55,
    });
    this.snow = new SnowSystem(scene, CONFIG.pools.snow);
    this.rain = new RainSystem(scene, CONFIG.pools.rain);
    this.mist = new MistSystem(scene, soft);
    this.fireflies = new FireflySystem(scene, soft, CONFIG.pools.fireflies);
    this.env = { wind: { x: 0, z: 0 }, windStrength: 0, groundY: 0, quality: 1 };
    this.quality = 1;
  }

  get particleCount() {
    return this.leaves.pool.active + this.petals.pool.active + this.snow.pool.active + this.rain.pool.active + this.fireflies.active;
  }
  setViewport(bufferHeight, fovDeg) {
    // world-size → pixel-size factor for the snow point sprites
    this.snow.material.uniforms.uScale.value = (bufferHeight * 0.5) / Math.tan((fovDeg * Math.PI) / 360);
  }

  update(dt, time, blend, day, groundY) {
    // Global wind: direction wanders slowly, strength gusts with two sines.
    const env = this.env;
    const dir = 0.5 + 0.7 * Math.sin(time * 0.07);
    const gust = clamp(0.75 + 0.45 * Math.sin(time * 0.31) + 0.3 * Math.sin(time * 0.83 + 1.0), 0.15, 1.6);
    env.windStrength = blend.wind * gust;
    env.wind.x = Math.cos(dir) * env.windStrength * 2.4;
    env.wind.z = Math.sin(dir) * env.windStrength * 2.4;
    env.groundY = groundY;
    env.quality = this.quality;

    // Spring showers come and go instead of raining constantly.
    const shower = smoothstep(-0.2, 0.5, Math.sin(time * 0.33 + 0.6));
    this.leaves.update(dt, blend.leaves, env);
    this.petals.update(dt, blend.petals, env);
    this.snow.update(dt, blend.snow, env, day.dayness);
    this.rain.update(dt, blend.rain * shower, env, day.dayness);
    this.mist.update(dt, time, blend.mist, env, day);
    this.fireflies.update(dt, time, blend.fireflies * day.nightness, env);
  }
}

/* ==========================================================================
 * 11. OrbitCameraController
 * Hand-written orbit camera (no OrbitControls dependency).  Pointer Events
 * cover mouse, pen and touch.  Dragging only changes *target* angles; the
 * real angles ease toward them every frame inside the main loop, so the scene
 * keeps animating while the user drags and the motion stays smooth.
 * ========================================================================== */
class OrbitCameraController {
  constructor(camera, dom) {
    this.camera = camera; this.dom = dom;
    this.target = new V3(0, 0.2, 0);
    this.home = { az: 0.42, pol: 1.2, zoom: 1 };
    this.az = this.azT = this.home.az;
    this.pol = this.polT = this.home.pol;
    this.zoom = this.zoomT = 1;
    this.baseRadius = 71; this.fit = 1;
    this.velAz = 0; this.idle = 10; this.autoRotate = true;
    this.pointers = new Map();
    this.pinch = 0; this.lastMove = 0;

    dom.addEventListener('pointerdown', (e) => this._down(e));
    dom.addEventListener('pointermove', (e) => this._move(e));
    const up = (e) => this._up(e);
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('lostpointercapture', up);
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomT = clamp(this.zoomT * Math.exp(e.deltaY * 0.0012), 0.5, 1.7);
      this.idle = 0;
    }, { passive: false });
    dom.addEventListener('dblclick', () => this.reset());
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  get dragging() { return this.pointers.size > 0; }

  _down(e) {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.velAz = 0; this.idle = 0;
    this.dom.classList.add('dragging');
    if (this.pointers.size === 2) this.pinch = this._pinchDistance();
  }
  _move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    this.idle = 0;
    if (this.pointers.size === 1) {
      // Horizontal drag → azimuth (a full-width drag ≈ 270°); vertical → tilt.
      const kx = (Math.PI * 1.5) / Math.max(240, this.dom.clientWidth);
      const ky = (Math.PI * 0.6) / Math.max(200, this.dom.clientHeight);
      this.azT -= dx * kx;
      this.polT = clamp(this.polT - dy * ky, 0.5, 1.72);
      const now = performance.now(), el = Math.max(8, now - this.lastMove);
      this.velAz = lerp(this.velAz, (-dx * kx) / (el / 1000), 0.5); // for inertia on release
      this.lastMove = now;
    } else if (this.pointers.size === 2) {
      const d = this._pinchDistance();
      if (this.pinch > 0 && d > 0) this.zoomT = clamp(this.zoomT * (this.pinch / d), 0.5, 1.7);
      this.pinch = d;
    }
  }
  _up(e) {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.pointers.size === 0) {
      this.dom.classList.remove('dragging');
      if (performance.now() - this.lastMove > 90) this.velAz = 0;
      this.velAz = clamp(this.velAz, -4, 4);
    }
  }
  _pinchDistance() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  nudge(d) { this.azT += d; this.idle = 0; }
  reset() { this.azT = this.az + ((this.home.az - this.az + Math.PI) % TAU + TAU) % TAU - Math.PI; this.polT = this.home.pol; this.zoomT = 1; this.velAz = 0; }
  /** Keep the whole island in frame for any aspect ratio (incl. 320×200). */
  setAspect(aspect) { this.fit = Math.max(1, 1.42 / aspect); }

  update(dt) {
    if (!this.dragging) {
      this.azT += this.velAz * dt;                 // inertia
      this.velAz *= Math.exp(-3.2 * dt);
      this.idle += dt;
      if (this.autoRotate) this.azT += 0.07 * smoothstep(2.5, 5.5, this.idle) * dt; // idle auto-orbit
    }
    this.az = damp(this.az, this.azT, 14, dt);
    this.pol = damp(this.pol, this.polT, 14, dt);
    this.zoom = damp(this.zoom, this.zoomT, 8, dt);
    const r = this.baseRadius * this.fit * this.zoom, sp = Math.sin(this.pol);
    this.camera.position.set(this.target.x + r * sp * Math.sin(this.az), this.target.y + r * Math.cos(this.pol), this.target.z + r * sp * Math.cos(this.az));
    this.camera.lookAt(this.target);
  }
}

/* ==========================================================================
 * 12. AmbientAudio — fully procedural Web Audio ambience (off until the user
 * enables it).  Wind follows the season, drizzle hiss in spring, birdsong by
 * day, crickets on warm nights and a Big Ben "bong" when the lights come on.
 * ========================================================================== */
class AmbientAudio {
  constructor() { this.ctx = null; this.enabled = false; this.acc = 0; this.birdTimer = 1; }
  _init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0; this.master.connect(ctx.destination);
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = (filterType, freq, q) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filter = ctx.createBiquadFilter(); filter.type = filterType; filter.frequency.value = freq; filter.Q.value = q;
      const gain = ctx.createGain(); gain.gain.value = 0;
      src.connect(filter); filter.connect(gain); gain.connect(this.master); src.start();
      return { filter, gain };
    };
    this.wind = noise('bandpass', 420, 0.6);
    this.rain = noise('highpass', 3200, 0.3);
    // crickets: a high tone chopped by a fast square LFO
    const osc = ctx.createOscillator(); osc.frequency.value = 4300;
    const chop = ctx.createGain(); chop.gain.value = 0;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 24;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.5;
    lfo.connect(lfoGain); lfoGain.connect(chop.gain);
    this.cricket = ctx.createGain(); this.cricket.gain.value = 0;
    osc.connect(chop); chop.connect(this.cricket); this.cricket.connect(this.master);
    osc.start(); lfo.start();
    return true;
  }
  toggle() {
    if (!this.ctx && !this._init()) return false;
    this.enabled = !this.enabled;
    if (this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.setTargetAtTime(this.enabled ? 0.6 : 0, this.ctx.currentTime, 0.12);
    return this.enabled;
  }
  update(dt, blend, day, weather) {
    if (!this.enabled) return;
    this.acc += dt; this.birdTimer -= dt;
    if (this.acc > 0.2) { // throttle parameter automation to 5 Hz
      this.acc = 0;
      const now = this.ctx.currentTime, ws = weather.env.windStrength;
      this.wind.gain.gain.setTargetAtTime(0.035 + 0.11 * ws, now, 0.4);
      this.wind.filter.frequency.setTargetAtTime(320 + 520 * ws, now, 0.6);
      this.rain.gain.gain.setTargetAtTime(0.05 * Math.min(1, weather.rain.pool.active / 300), now, 0.5);
      this.cricket.gain.setTargetAtTime(0.012 * day.nightness * (blend.fireflies + 0.35 * blend.petals), now, 0.6);
    }
    const birds = (blend.flowers + 0.15) * day.dayness;
    if (this.birdTimer <= 0) {
      this.birdTimer = rnd(0.7, 3.2);
      if (birds > 0.3 && Math.random() < birds) this._chirp();
    }
  }
  _chirp() {
    const ctx = this.ctx, t0 = ctx.currentTime, base = rnd(2300, 3600), notes = 1 + ((Math.random() * 3) | 0);
    for (let k = 0; k < notes; k++) {
      const t = t0 + k * 0.13, osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * rnd(1.25, 1.6), t + 0.05);
      osc.frequency.exponentialRampToValueAtTime(base * 0.9, t + 0.1);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);
      osc.connect(g); g.connect(this.master);
      osc.start(t); osc.stop(t + 0.13);
    }
  }
  /** Synthesised bell: inharmonic partials with exponential decay. */
  bell() {
    if (!this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.05;
    [[1, 0.2, 4.5], [2.0, 0.11, 3.2], [2.4, 0.08, 2.6], [3.0, 0.05, 2.0], [4.2, 0.03, 1.4]].forEach(([mul, vol, dur]) => {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.frequency.value = 165 * mul;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      osc.connect(g); g.connect(this.master);
      osc.start(t); osc.stop(t + dur + 0.1);
    });
  }
}

/* ==========================================================================
 * 13. HUD — DOM overlay (status pill, stats, toolbar, keyboard shortcuts)
 * ========================================================================== */
class HUD {
  constructor(app) {
    this.app = app;
    const $ = (id) => document.getElementById(id);
    this.el = {
      seasonName: $('season-name'), phaseName: $('phase-name'), lamp: $('lamp'), fps: $('fps'), pcount: $('pcount'),
      stats: $('stats'), marker: $('timeline-marker'), timeline: $('timeline'), auto: $('btn-auto'),
      pause: $('btn-pause'), sound: $('btn-sound'), hint: $('hint'),
    };
    this.seasonButtons = Array.prototype.slice.call(document.querySelectorAll('.btn.season'));
    this.acc = 0; this.frames = 0; this.fpsTime = 0; this.fps = 60;
    this.last = { season: -1, phase: -1, lamp: null, auto: null };

    this.seasonButtons.forEach((btn) => btn.addEventListener('click', () => {
      app.seasons.setSeason(parseInt(btn.dataset.season, 10), true);
      this.refresh();
    }));
    this.el.auto.addEventListener('click', () => this.toggleAuto());
    this.el.pause.addEventListener('click', () => this.togglePause());
    this.el.sound.addEventListener('click', () => this.toggleSound());

    // Timeline scrubbing
    const tl = this.el.timeline;
    let scrubbing = false;
    const scrub = (e) => {
      const r = tl.getBoundingClientRect();
      app.day.setTime(clamp((e.clientX - r.left) / r.width, 0, 0.9999));
      this.refresh();
    };
    tl.addEventListener('pointerdown', (e) => { scrubbing = true; try { tl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } scrub(e); });
    tl.addEventListener('pointermove', (e) => { if (scrubbing) scrub(e); });
    const end = () => { scrubbing = false; };
    tl.addEventListener('pointerup', end); tl.addEventListener('pointercancel', end);
    tl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        app.day.setTime(app.day.t + (e.key === 'ArrowRight' ? 0.02 : -0.02));
        e.preventDefault(); e.stopPropagation();
      }
    });

    window.addEventListener('keydown', (e) => this._key(e));
    setTimeout(() => { if (this.el.hint) this.el.hint.classList.add('fade'); }, 9000);
    this.refresh();
  }

  toggleAuto() { this.app.seasons.auto = !this.app.seasons.auto; this.refresh(); }
  togglePause() { this.app.day.paused = !this.app.day.paused; this.refresh(); }
  toggleSound() {
    const on = this.app.audio.toggle();
    this.el.sound.classList.toggle('active', on);
    this.el.sound.setAttribute('aria-pressed', String(on));
  }

  _key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const app = this.app, k = e.key.toLowerCase();
    if (k >= '1' && k <= '4') app.seasons.setSeason(parseInt(k, 10) - 1, true);
    else if (k === 'a') this.toggleAuto();
    else if (k === 'n') app.day.nextPhase();
    else if (k === ' ') { this.togglePause(); e.preventDefault(); }
    else if (k === 'm') this.toggleSound();
    else if (k === 'd' || k === 'f') this.el.stats.classList.toggle('hidden');
    else if (k === 'r') app.controls.reset();
    else if (k === 'arrowleft') app.controls.nudge(0.25);
    else if (k === 'arrowright') app.controls.nudge(-0.25);
    else return;
    this.refresh();
  }

  /** Cheap DOM sync; only touches nodes whose value actually changed. */
  refresh() {
    const app = this.app, s = app.seasons, d = app.day, last = this.last;
    if (s.index !== last.season) {
      last.season = s.index;
      this.el.seasonName.textContent = SEASONS[s.index].name;
      document.documentElement.style.setProperty('--season', SEASONS[s.index].ui);
      this.seasonButtons.forEach((b, i) => {
        b.classList.toggle('active', i === s.index);
        b.setAttribute('aria-pressed', String(i === s.index));
      });
    }
    const ph = d.phaseIndex;
    if (ph !== last.phase) { last.phase = ph; this.el.phaseName.textContent = PHASES[ph].name; }
    if (app.lights.on !== last.lamp) { last.lamp = app.lights.on; this.el.lamp.classList.toggle('on', app.lights.on); }
    if (s.auto !== last.auto) {
      last.auto = s.auto;
      this.el.auto.classList.toggle('active', s.auto);
      this.el.auto.setAttribute('aria-pressed', String(s.auto));
    }
    this.el.pause.classList.toggle('active', d.paused);
    this.el.pause.setAttribute('aria-pressed', String(d.paused));
    this.el.marker.style.left = (d.t * 100).toFixed(1) + '%';
    this.el.timeline.setAttribute('aria-valuenow', String(Math.round(d.t * 100)));
    this.seasonButtons[s.index].style.setProperty('--p', s.progress.toFixed(3));
  }

  update(dt) {
    this.frames++; this.fpsTime += dt; this.acc += dt;
    if (this.acc >= 0.1) { this.acc = 0; this.refresh(); }
    if (this.fpsTime >= 0.5) {
      this.fps = this.frames / this.fpsTime;
      this.frames = 0; this.fpsTime = 0;
      this.el.fps.textContent = String(Math.round(this.fps));
      this.el.pcount.textContent = String(this.app.weather.particleCount);
    }
  }
}

/* ==========================================================================
 * 14. App — scene assembly and the main loop
 * ========================================================================== */
class App {
  constructor() {
    const canvas = document.getElementById('scene');
    this.canvas = canvas;
    const small = Math.min(window.innerWidth, window.innerHeight) < 420;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.maxPixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1.6, 1, 2000);

    // ---- systems
    this.seasons = new SeasonController();
    this.day = new DayNightCycle(this.scene, small ? 1024 : 2048);
    this.lights = new LandmarkLights();
    this.audio = new AmbientAudio();
    this.lights.onSwitch = (on) => { if (on) this.audio.bell(); };
    const M = createMaterials(this.lights);
    const softTex = Tex.soft();
    const glow = new GlowPoints(softTex);

    // ---- world (order matters: each piece registers its footprint so later
    //      pieces — lamps, trees, flowers — can avoid it)
    this.island = new Island();
    this.scene.add(this.island.group);
    const root = this.island.group; // everything on the island bobs with it
    this.bigBen = new BigBen(M, this.lights);
    this.eye = new LondonEye(M, this.lights);
    this.towerBridge = new TowerBridge(M, this.lights, glow);
    this.westBridge = new WestminsterBridge(M, glow);
    this.roads = new Roads();
    this.city = new City(M, this.lights, glow);
    this.vegetation = new Vegetation(M);
    this.traffic = new Traffic(M, this.lights, softTex);
    glow.build(root, this.lights);
    root.add(this.bigBen.group, this.eye.group, this.towerBridge.group, this.westBridge.group,
      this.roads.mesh, this.city.group, this.vegetation.group, this.traffic.group);

    this.clouds = new Clouds();
    this.balloon = new Balloon(M);
    this.scene.add(this.clouds.group, this.balloon.group);
    this.weather = new WeatherSystem(this.scene, this.vegetation);

    this.controls = new OrbitCameraController(this.camera, canvas);
    this.hud = new HUD(this);

    // ---- initial state
    this._applySeason();
    this.time = 0;
    this.lastTime = performance.now();
    this.perf = { time: 0, frames: 0, warmup: 4, level: 0 };
    this._resize();
    window.addEventListener('resize', () => this._resize());
    if (window.ResizeObserver) new ResizeObserver(() => this._resize()).observe(canvas.parentElement);
    // Pre-roll the weather so the very first frame already has petals in the air.
    this.day.update(0, this.seasons.blend);
    for (let i = 0; i < 90; i++) this.weather.update(1 / 30, i / 30, this.seasons.blend, this.day, 0);

    this._tick = this._tick.bind(this);
    requestAnimationFrame(this._tick);
  }

  _applySeason() {
    const s = this.seasons;
    this.island.applySeason(s.blend);
    this.city.applySeason(s.blend);
    this.vegetation.applySeason(s.w, s.blend);
  }

  _resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    if (w === this._w && h === this._h) return;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.controls.setAspect(w / h);
    this.weather.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  /**
   * Adaptive quality: if the average frame rate stays under 28 FPS the app
   * steps down — first render resolution, then particle density, finally
   * shadows — so weak devices settle at a smooth frame rate.
   */
  _watchPerformance(dt) {
    const p = this.perf;
    if (p.warmup > 0) { p.warmup -= dt; return; }
    p.time += dt; p.frames++;
    if (p.time < 3) return;
    const fps = p.frames / p.time;
    p.time = 0; p.frames = 0;
    if (fps >= 28 || p.level >= 3) return;
    p.level++;
    if (p.level === 1) {
      this.renderer.setPixelRatio(Math.max(1, this.maxPixelRatio * 0.7));
      this._w = 0; this._resize();
    } else if (p.level === 2) {
      this.weather.quality = 0.55;
    } else {
      this.day.key.castShadow = false;
    }
  }

  _tick(now) {
    requestAnimationFrame(this._tick);
    // deltaTime in seconds, clamped so a background tab does not cause a jump
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.time += dt;
    const time = this.time;

    this.seasons.update(dt);
    const blend = this.seasons.blend;
    if (this.seasons.changed) this._applySeason();

    this.day.update(dt, blend);
    this.lights.setOn(this.day.lightsOn);
    this.lights.update(dt);

    this.island.update(dt, time, blend);
    this.bigBen.update(this.day.t);
    this.eye.update(dt, time);
    this.traffic.update(dt);
    this.balloon.update(dt, time);
    this.weather.update(dt, time, blend, this.day, this.island.group.position.y);

    this.controls.update(dt);   // runs every frame — also while dragging
    this.clouds.update(dt, time, blend, this.day, this.camera, this.controls.target);
    this.audio.update(dt, blend, this.day, this.weather);
    this.hud.update(dt);
    this._watchPerformance(dt);

    this.renderer.render(this.scene, this.camera);
  }
}

try {
  window.__floatingLondon = new App();
} catch (err) {
  console.error(err);
  showError('Sorry — this scene needs WebGL, which could not be started in this browser.');
}
})();
