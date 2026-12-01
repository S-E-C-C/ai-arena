/* ============================================================================
 * lib.js — shared helpers for 浮空東京 / Floating Tokyo Island
 *
 *  · math utilities + a seeded RNG (so the island layout is reproducible)
 *  · the colour palette of the whole scene
 *  · the day/night key-frame table (see systems.js → DayNightCycle)
 *  · procedurally generated textures (maple leaf, glow, moon, water, clouds)
 *    — no external image assets are used anywhere in this project
 *
 * Nothing in this file touches THREE at load time; every THREE call happens
 * inside a function, because the library is loaded asynchronously.
 * ========================================================================== */
(function () {
  'use strict';

  var TI = (window.TI = window.TI || {});

  /* ------------------------------------------------------------------ math */
  var util = (TI.util = {
    TAU: Math.PI * 2,
    lerp: function (a, b, t) { return a + (b - a) * t; },
    clamp: function (v, a, b) { return v < a ? a : (v > b ? b : v); },
    /** classic smoothstep, also used for all colour key-frame easing */
    smoothstep: function (e0, e1, x) {
      var t = util.clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    },
    /** wrap a value into [0,1) — the day/night cycle phase lives there */
    mod1: function (x) { return x - Math.floor(x); },
    rand: function (a, b) { return a + Math.random() * (b - a); },
    randInt: function (a, b) { return Math.floor(a + Math.random() * (b - a + 1)); },
    pick: function (arr) { return arr[(Math.random() * arr.length) | 0]; },
    /** mulberry32 — tiny deterministic PRNG used for scenery placement */
    seeded: function (seed) {
      var s = seed >>> 0;
      return function () {
        s = (s + 0x6D2B79F5) >>> 0;
        var t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
  });

  /* ----------------------------------------------------------- exposure ---
   * Three.js shades Lambertian surfaces with BRDF_Lambert, i.e. the summed
   * light irradiance is divided by PI. With the raw key-frame intensities a
   * fully lit surface would therefore only reach ~0.69 x its albedo and the
   * whole palette would look washed out and dark. This single global factor
   * brings a sunlit surface back to ~1.0 x albedo (and the darker toon band
   * to ~0.67), which is what makes the cartoon colours read as authored.
   * ---------------------------------------------------------------------- */
  TI.EXPOSURE = 1.45;

  /* --------------------------------------------------------------- palette */
  TI.C = {
    grass:       0x8dc357,
    grassAlt:    0xa8c75c,
    grassDark:   0x5f8f41,
    rockTop:     0x8d6b4e,
    rockDeep:    0x3a2a22,
    stone:       0xbdb6a6,
    stoneDark:   0x8d8676,
    water:       0x56c7e6,
    waterDeep:   0x2a86b8,

    towerOrange: 0xf0632c,
    towerLight:  0xff8d4e,
    towerWhite:  0xf6f1e6,
    towerDeck:   0xf3ece0,
    beacon:      0xff3b30,

    toriiRed:    0xe2452b,
    toriiDark:   0x2a1c1a,
    pagodaBody:  0xc43c2c,
    pagodaRoof:  0x3d5a68,
    pagodaRoof2: 0x4e7183,
    gold:        0xeec356,

    fujiRock:    0x6b7cb4,
    fujiRockDk:  0x4d5c90,
    snow:        0xf4f8ff,

    wall:        0xeee3cd,
    roofTile:    0x4a5d6e,
    wood:        0x8a6a4a,
    woodDark:    0x5d452e,

    lanternWarm: 0xffc46b,
    windowWarm:  0xffce7a,

    trunk:       0x7a5538,
    pine:        0x3f6b48,
    pineDark:    0x2f5438,
    mapleReds:   [0xe2452b, 0xf2772e, 0xf0a630, 0xc9303a, 0xe8613c, 0xd99b2b],
    leafTints:   [0xff5a35, 0xff8a3c, 0xffb347, 0xe03a3a, 0xff7152, 0xf2c14a, 0xd9452f]
  };

  /* ================================================================
   * Day/night key-frames.
   * phase t ∈ [0,1): 0 = noon, 0.25 = sunset, 0.5 = midnight, 0.75 = sunrise.
   * Every key defines EVERY field, which keeps the interpolation in
   * DayNightCycle.sample() completely generic.
   *   top/mid/bot : sky gradient (zenith / middle / horizon)
   *   fog         : scene fog colour
   *   sun / sunI  : colour + intensity of the main directional light
   *   amb / ambI  : ambient light
   *   hemiS/hemiG/hemiI : hemisphere light (sky / ground bounce)
   *   cloud       : cloud tint      mtn : distant mountain tint
   *   glow        : sun bloom strength inside the sky shader
   *   star        : star field opacity
   * ================================================================ */
  TI.SKY_KEYS = [
    { t: 0.00, top: 0x2b7fd4, mid: 0x74c2f0, bot: 0xcbeeff, fog: 0xcdeafc,
      sun: 0xfff4d8, sunI: 1.22, amb: 0xc2daf6, ambI: 0.52,
      hemiS: 0xbfe4ff, hemiG: 0x8f7d5c, hemiI: 0.46, cloud: 0xffffff, mtn: 0x7fa8cf,
      glow: 0.55, star: 0.00 },

    { t: 0.16, top: 0x3a8ad8, mid: 0x8ac8ee, bot: 0xffe6bd, fog: 0xe9dcc0,
      sun: 0xffe3ae, sunI: 1.12, amb: 0xd4d9e6, ambI: 0.50,
      hemiS: 0xd0e3ff, hemiG: 0x9b8560, hemiI: 0.44, cloud: 0xfff2e0, mtn: 0x89a8c8,
      glow: 0.85, star: 0.00 },

    { t: 0.235, top: 0x4a56a8, mid: 0xaf6fa6, bot: 0xffa765, fog: 0xe9a876,
      sun: 0xffb169, sunI: 0.95, amb: 0xdaa88c, ambI: 0.47,
      hemiS: 0xf0b48c, hemiG: 0x7d5a48, hemiI: 0.42, cloud: 0xffc79f, mtn: 0x8d70a0,
      glow: 1.30, star: 0.04 },

    { t: 0.30, top: 0x31306c, mid: 0x7a4886, bot: 0xf2744f, fog: 0xb5705f,
      sun: 0xff7a4d, sunI: 0.60, amb: 0xa87c7a, ambI: 0.40,
      hemiS: 0xe08a6e, hemiG: 0x5e4450, hemiI: 0.36, cloud: 0xff9d79, mtn: 0x6d5382,
      glow: 1.55, star: 0.20 },

    { t: 0.37, top: 0x19183f, mid: 0x3a2c60, bot: 0x8a4a6e, fog: 0x573c5c,
      sun: 0xff6a66, sunI: 0.28, amb: 0x6a5e88, ambI: 0.31,
      hemiS: 0x8b6a92, hemiG: 0x392d45, hemiI: 0.28, cloud: 0xc5768f, mtn: 0x453965,
      glow: 0.95, star: 0.55 },

    { t: 0.45, top: 0x070a1e, mid: 0x101639, bot: 0x1d2a52, fog: 0x151b36,
      sun: 0x9dbeff, sunI: 0.24, amb: 0x2b3a68, ambI: 0.27,
      hemiS: 0x2a3a6e, hemiG: 0x191d2f, hemiI: 0.26, cloud: 0x55699b, mtn: 0x1f2a4c,
      glow: 0.32, star: 1.00 },

    { t: 0.60, top: 0x05081a, mid: 0x0d1333, bot: 0x18244a, fog: 0x121830,
      sun: 0xa8c6ff, sunI: 0.23, amb: 0x283564, ambI: 0.26,
      hemiS: 0x273663, hemiG: 0x171b2c, hemiI: 0.25, cloud: 0x4e639a, mtn: 0x1b2647,
      glow: 0.30, star: 1.00 },

    { t: 0.685, top: 0x0f1434, mid: 0x222a58, bot: 0x47386a, fog: 0x2b2a4e,
      sun: 0xb9c8ff, sunI: 0.26, amb: 0x373f72, ambI: 0.28,
      hemiS: 0x3b4578, hemiG: 0x23243a, hemiI: 0.27, cloud: 0x6b6fa4, mtn: 0x2a2f58,
      glow: 0.45, star: 0.80 },

    { t: 0.745, top: 0x2a3d78, mid: 0x6a5a9e, bot: 0xe08a86, fog: 0x7a6a88,
      sun: 0xff9a7a, sunI: 0.46, amb: 0x8878a0, ambI: 0.34,
      hemiS: 0xa6819e, hemiG: 0x3f3a52, hemiI: 0.32, cloud: 0xd58fa0, mtn: 0x5a5288,
      glow: 1.25, star: 0.28 },

    { t: 0.82, top: 0x3a6fc0, mid: 0x9b9ad8, bot: 0xffc79c, fog: 0xd9b69c,
      sun: 0xffd2a0, sunI: 0.86, amb: 0xc7bcc4, ambI: 0.44,
      hemiS: 0xe6c9c0, hemiG: 0x7a6a54, hemiI: 0.40, cloud: 0xffd9c4, mtn: 0x7e8ec0,
      glow: 1.05, star: 0.04 },

    { t: 0.90, top: 0x2d85db, mid: 0x7cc2f0, bot: 0xdef0ff, fog: 0xd3e9fb,
      sun: 0xfff0d2, sunI: 1.14, amb: 0xc8ddf4, ambI: 0.50,
      hemiS: 0xc6e6ff, hemiG: 0x8d7d5e, hemiI: 0.45, cloud: 0xfffaf2, mtn: 0x81a9ce,
      glow: 0.62, star: 0.00 },

    /* wrap-around duplicate of t = 0 */
    { t: 1.00, top: 0x2b7fd4, mid: 0x74c2f0, bot: 0xcbeeff, fog: 0xcdeafc,
      sun: 0xfff4d8, sunI: 1.22, amb: 0xc2daf6, ambI: 0.52,
      hemiS: 0xbfe4ff, hemiG: 0x8f7d5c, hemiI: 0.46, cloud: 0xffffff, mtn: 0x7fa8cf,
      glow: 0.55, star: 0.00 }
  ];

  /* ===================================================================
   *                    PROCEDURAL TEXTURES
   * All textures are drawn once into an offscreen <canvas> and cached,
   * so there is no network traffic and no repeated allocation.
   * =================================================================== */
  var cache = {};

  function canvas2d(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c.getContext('2d');
  }

  function makeTexture(canvas, repeat) {
    var t = new THREE.CanvasTexture(canvas);
    t.anisotropy = 4;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    return t;
  }

  /* ---------------------------------------------------- maple leaf (momiji)
   * The silhouette is sampled in polar coordinates: five lobes whose radius
   * falls linearly from the lobe tip to the notch between lobes, plus a
   * high-frequency ripple that gives the serrated momiji edge.
   * It is painted white so that per-instance colours (instanceColor) can
   * tint every single leaf differently.                                    */
  function drawMapleLeaf(ctx, cx, cy, R) {
    var LOBES = 5, SPREAD = Math.PI * 1.20, NOTCH = 0.30;
    var tip = [0.60, 0.86, 1.00, 0.86, 0.60];       // middle lobe is longest
    var N = 240, k, a, u, near, d, r, x, y;
    ctx.beginPath();
    for (k = 0; k <= N; k++) {
      /* sweep a bit past the outer lobes so the outline closes near the stem */
      u = -0.52 + (LOBES - 1 + 1.04) * (k / N);     // u ∈ [-0.52, 4.52]
      a = (u / (LOBES - 1) - 0.5) * SPREAD;         // angle measured from "up"
      near = Math.max(0, Math.min(LOBES - 1, Math.round(u)));
      d = Math.min(Math.abs(u - near), 0.5) * 2;    // 0 at a tip, 1 in a notch
      r = R * (tip[near] * (1 - d) + NOTCH * d);
      r *= 1 + 0.035 * Math.sin(a * 34);            // serrated edge
      x = cx + Math.sin(a) * r;
      y = cy - Math.cos(a) * r;
      k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    /* stem */
    ctx.lineTo(cx + 0.055 * R, cy + 0.52 * R);
    ctx.lineTo(cx + 0.045 * R, cy + 0.95 * R);
    ctx.lineTo(cx - 0.045 * R, cy + 0.95 * R);
    ctx.lineTo(cx - 0.055 * R, cy + 0.52 * R);
    ctx.closePath();
  }

  function leafTexture() {
    var S = 192, ctx = canvas2d(S, S), cx = S * 0.5, cy = S * 0.46, R = S * 0.41;
    ctx.clearRect(0, 0, S, S);

    drawMapleLeaf(ctx, cx, cy, R);

    /* soft shading: brighter at the tips, slightly darker near the stem */
    var g = ctx.createRadialGradient(cx, cy - R * 0.25, R * 0.12, cx, cy + R * 0.2, R * 1.15);
    g.addColorStop(0.00, '#ffffff');
    g.addColorStop(0.55, '#f2f2f2');
    g.addColorStop(1.00, '#bfbfbf');
    ctx.fillStyle = g;
    ctx.fill();

    /* cartoon outline */
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(96, 36, 14, 0.42)';
    ctx.lineWidth = S * 0.018;
    ctx.stroke();

    /* veins radiating from the stem base to each lobe tip */
    var LOBES = 5, SPREAD = Math.PI * 1.20, tip = [0.60, 0.86, 1.00, 0.86, 0.60], i, a, len;
    ctx.strokeStyle = 'rgba(104, 44, 18, 0.26)';
    ctx.lineCap = 'round';
    for (i = 0; i < LOBES; i++) {
      a = (i / (LOBES - 1) - 0.5) * SPREAD;
      len = R * tip[i] * 0.9;
      ctx.lineWidth = S * (i === 2 ? 0.016 : 0.012);
      ctx.beginPath();
      ctx.moveTo(cx, cy + R * 0.42);
      ctx.lineTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len + R * 0.06);
      ctx.stroke();
    }
    var t = makeTexture(ctx.canvas);
    return t;
  }

  /* ------------------------------------------------------------- soft glow */
  function glowTexture() {
    var S = 128, ctx = canvas2d(S, S);
    var g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0.00, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.78)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.26)');
    g.addColorStop(0.75, 'rgba(255,255,255,0.06)');
    g.addColorStop(1.00, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    return makeTexture(ctx.canvas);
  }

  /* ---------------------------------------------------------------- streak */
  function streakTexture() {
    var S = 128, ctx = canvas2d(S, S), i, x, w, al;
    ctx.clearRect(0, 0, S, S);
    for (i = 0; i < 26; i++) {
      x = Math.random() * S;
      w = 1 + Math.random() * 5;
      al = 0.18 + Math.random() * 0.5;
      var g = ctx.createLinearGradient(0, 0, 0, S);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.15, 'rgba(255,255,255,' + al + ')');
      g.addColorStop(0.85, 'rgba(255,255,255,' + al * 0.8 + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, w, S);
    }
    /* overall white veil so the sheet reads as water, not stripes */
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, 0, S, S);
    return makeTexture(ctx.canvas, true);
  }

  /* ------------------------------------------------------------------ moon */
  function moonTexture() {
    var S = 128, ctx = canvas2d(S, S), i, r, x, y;
    ctx.fillStyle = '#fff6e2';
    ctx.fillRect(0, 0, S, S);
    var rnd = util.seeded(7);
    for (i = 0; i < 26; i++) {
      r = 3 + rnd() * 13;
      x = rnd() * S; y = rnd() * S;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(206,198,178,' + (0.18 + rnd() * 0.26) + ')';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x - r * 0.18, y - r * 0.18, r * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,252,240,0.30)';
      ctx.fill();
    }
    return makeTexture(ctx.canvas);
  }

  /* ------------------------------------------- cloud sheet (sea of clouds) */
  function cloudSheetTexture() {
    var S = 512, ctx = canvas2d(S, S), i, x, y, r, a;
    var rnd = util.seeded(1234);
    ctx.clearRect(0, 0, S, S);
    for (i = 0; i < 190; i++) {
      x = rnd() * S; y = rnd() * S;
      r = S * (0.03 + rnd() * 0.1);
      a = 0.1 + rnd() * 0.3;
      var g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,' + a + ')');
      g.addColorStop(0.6, 'rgba(255,255,255,' + a * 0.4 + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return makeTexture(ctx.canvas, true);
  }

  /* ------------------------------------------------- toon gradient ramps */
  /* A tiny N-step luminance ramp sampled with NearestFilter: this is what
     turns MeshToonMaterial into hard-banded cartoon shading.               */
  function gradientMap(steps) {
    var data = new Uint8Array(steps * 4), i, v;
    for (i = 0; i < steps; i++) {
      /* first band stays fairly bright so shadows keep their colour */
      v = Math.round(255 * (0.42 + 0.58 * (i / (steps - 1))));
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
      data[i * 4 + 3] = 255;
    }
    var t = new THREE.DataTexture(data, steps, 1, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  TI.tex = {
    leaf:   function () { return cache.leaf   || (cache.leaf   = leafTexture()); },
    glow:   function () { return cache.glow   || (cache.glow   = glowTexture()); },
    streak: function () { return cache.streak || (cache.streak = streakTexture()); },
    moon:   function () { return cache.moon   || (cache.moon   = moonTexture()); },
    clouds: function () { return cache.clouds || (cache.clouds = cloudSheetTexture()); },
    gradient: function (steps) {
      steps = steps || 3;
      var k = 'grad' + steps;
      return cache[k] || (cache[k] = gradientMap(steps));
    },
    dispose: function () {
      Object.keys(cache).forEach(function (k) { cache[k].dispose(); delete cache[k]; });
    }
  };

  /* ------------------------------------------------------------- materials */
  TI.mat = {
    /** MeshToonMaterial + banded gradient ramp (the cartoon look of the scene) */
    toon: function (opts) {
      var o = Object.assign({}, opts || {});
      var steps = o.steps || 3;
      delete o.steps;
      var m = new THREE.MeshToonMaterial(o);
      m.gradientMap = TI.tex.gradient(steps);
      return m;
    },
    basic: function (opts) { return new THREE.MeshBasicMaterial(opts || {}); }
  };

  /* -------------------------------------------------------------- geometry */
  TI.geo = {
    /** square pyramid / tent roof — a 4-sided cone aligned with the X/Z axes */
    pyramid: function (radius, height, topRadius) {
      var g = new THREE.CylinderGeometry(topRadius || 0.001, radius, height, 4, 1);
      g.rotateY(Math.PI / 4);
      return g;
    },
    /** gable roof: a triangular prism whose ridge runs along Z, peak up */
    gable: function (halfWidth, depth) {
      var g = new THREE.CylinderGeometry(halfWidth, halfWidth, depth, 3, 1);
      g.rotateX(Math.PI / 2);
      g.rotateZ(Math.PI / 2);
      return g;
    },
    /** apply a per-vertex callback (x,y,z,i) → [x,y,z] and refresh normals */
    deform: function (geometry, fn) {
      var p = geometry.attributes.position, i, v = new THREE.Vector3(), out;
      for (i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        out = fn(v.x, v.y, v.z, i);
        p.setXYZ(i, out[0], out[1], out[2]);
      }
      p.needsUpdate = true;
      geometry.computeVertexNormals();
      return geometry;
    },
    /** attach a COLOR attribute filled by a per-vertex callback */
    paint: function (geometry, fn) {
      var p = geometry.attributes.position, n = p.count;
      var arr = new Float32Array(n * 3), c = new THREE.Color(), i;
      for (i = 0; i < n; i++) {
        c.set(fn(p.getX(i), p.getY(i), p.getZ(i), i));
        arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return geometry;
    }
  };

  /* ---------------------------------------------- disposal / leak control */
  /** Recursively frees every geometry/material/texture below `root`.
      Used on teardown so repeated re-inits cannot leak GPU memory. */
  TI.disposeTree = function (root) {
    root.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      var m = o.material;
      if (!m) return;
      (Array.isArray(m) ? m : [m]).forEach(function (mm) {
        Object.keys(mm).forEach(function (k) {
          var v = mm[k];
          if (v && v.isTexture) v.dispose();
        });
        mm.dispose();
      });
    });
  };
})();
