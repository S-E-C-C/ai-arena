/* =====================================================================
   art.js — art direction toolkit
   ---------------------------------------------------------------------
   * global config + deterministic RNG + small math helpers
   * toon gradient ramps (for MeshToonMaterial)
   * procedural canvas textures (clock face, bricks, flag, water, glow…)
   * cached geometries + material factories
   * the "night light" registry: anything that should glow after dusk
     registers here and DayNightCycle drives it with a single 0..1 value.
   No external image assets are used anywhere in this project.
   ===================================================================== */
window.LDN = window.LDN || {};
(function (LDN) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Global tuning                                                       */
  /* ------------------------------------------------------------------ */
  LDN.CFG = {
    DAY_SECONDS: 15,          // one full day/night rotation (spec requirement)
    SEASON_SECONDS: 20,       // how long a season holds
    SEASON_BLEND: 5.0,        // cross-fade length between two seasons
    ISLAND_R: 34,             // island top radius
    GRASS_Y: 1.2,             // nominal grass height
    WATER_Y: 0.62,            // Thames surface height
    RIVER_HALF: 4.6,          // river half width
    RIVER_BANK: 5.5,          // valley slope width outside the water
    ROAD_R: 22,               // ring road radius
    ROAD_HALF: 1.7,
    PLAZA_R: 7.2,
    SEED: 20261201
  };

  /* ------------------------------------------------------------------ */
  /* Deterministic RNG (mulberry32) — keeps the layout identical on every
     reload, which makes the composition reproducible.                   */
  /* ------------------------------------------------------------------ */
  LDN.makeRng = function (seed) {
    let a = seed >>> 0;
    const rng = function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    rng.range = (lo, hi) => lo + (hi - lo) * rng();
    rng.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * rng());
    rng.pick = (arr) => arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];
    rng.sign = () => (rng() < 0.5 ? -1 : 1);
    return rng;
  };

  /* ------------------------------------------------------------------ */
  /* Math helpers (allocation free)                                      */
  /* ------------------------------------------------------------------ */
  const M = LDN.M = {
    clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v),
    lerp: (a, b, t) => a + (b - a) * t,
    /** smooth 0..1 ramp; works with e0 > e1 (inverted ramp) too */
    smoothstep (e0, e1, x) {
      const t = M.clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
      return t * t * (3 - 2 * t);
    },
    /** frame-rate independent exponential approach */
    damp: (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt)),
    hash2 (x, y, s) {
      let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    },
    /** smooth value noise in [0,1] */
    noise2 (x, y, s) {
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const a = M.hash2(x0, y0, s), b = M.hash2(x0 + 1, y0, s);
      const c = M.hash2(x0, y0 + 1, s), d = M.hash2(x0 + 1, y0 + 1, s);
      return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    },
    /** 3 octave fractal noise in [0,1] */
    fbm2 (x, y, s) {
      return 0.58 * M.noise2(x, y, s) +
             0.29 * M.noise2(x * 2.07, y * 2.07, s + 31) +
             0.13 * M.noise2(x * 4.13, y * 4.13, s + 71);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Colour palette for the whole scene (cartoon, warm-cool contrast)    */
  /* ------------------------------------------------------------------ */
  LDN.PAL = {
    stoneLight: 0xf0e4c6, stone: 0xdccaa2, stoneDark: 0xb49a6e, stoneShadow: 0x8d7a58,
    gold: 0xffc94d, goldDeep: 0xe09b23, slate: 0x44506c, slateDark: 0x2e3650,
    verdigris: 0x79bda9, copper: 0xc47a4e,
    brick: 0xb8604f, brickDark: 0x8c4436, cream: 0xf5e9d4, creamDeep: 0xe6d0ad,
    roofA: 0x6d5c7e, roofB: 0x9a5c4c, roofC: 0x4c5a7b, roofD: 0x7c6a52,
    red: 0xd8372f, redBright: 0xef4a39, black: 0x2a2e3a,
    bridgeBlue: 0x2f84c4, bridgeLight: 0x8fd0f0,
    eyeWhite: 0xf2f7ff, eyeGlow: 0x5bd4ff,
    grassA: 0x79c257, grassB: 0x5ea847, grassC: 0x46893c,
    sand: 0xd6bd8c, mud: 0x7d6a4a,
    rockA: 0x8f8a7c, rockB: 0x6e6a60, rockC: 0x514d47,
    trunk: 0x7d5a40, trunkDark: 0x5d4230,
    asphalt: 0x4b505e, line: 0xf0ead8,
    window: 0xffd68a, windowCool: 0xbfe4ff,
    water: 0x3aa3d6, foam: 0xeaf7ff,
    cloud: 0xfdfbff, cloudShade: 0xd9e2f5
  };

  /* ================================================================== */
  /* Night-light registry                                                */
  /* ================================================================== */
  LDN.NightLights = {
    materials: [],   // {mat, base, color?}
    lights: [],      // {light, base}
    fades: [],       // {mat, base}  (opacity driven glow sprites / windows)
    objects: [],     // {obj, on:boolean}  shown only at night (or only by day)
    emissive (mat, base, flicker) {
      this.materials.push({ mat, base, flicker: flicker || 0, phase: Math.random() * 6.28 });
      return mat;
    },
    light (light, base) { this.lights.push({ light, base }); return light; },
    fade (mat, base) { this.fades.push({ mat, base: base === undefined ? 1 : base }); return mat; },
    nightOnly (obj) { this.objects.push({ obj, on: true }); return obj; },
    dayOnly (obj) { this.objects.push({ obj, on: false }); return obj; },
    reset () { this.materials.length = this.lights.length = this.fades.length = this.objects.length = 0; }
  };

  /* ================================================================== */
  /* Art: textures, ramps, geometry cache, material factories            */
  /* ================================================================== */
  const Art = LDN.Art = {
    ready: false,
    webgl2: true,
    tex: {},
    ramp: {},
    _geo: new Map(),

    /* GLSL helper: three.js only appends its output colour-space conversion to
       its *built-in* materials, so custom ShaderMaterials have to do it
       themselves or they come out dark. `uSRGB` is set by main.js once it
       knows whether the renderer is really writing sRGB. */
    SRGB_GLSL: [
      'uniform float uSRGB;',
      'vec3 toOutput(vec3 c) {',
      '  if (uSRGB < 0.5) return c;',
      '  vec3 hi = pow(max(c, vec3(0.0)), vec3(0.41666)) * 1.055 - vec3(0.055);',
      '  vec3 lo = c * 12.92;',
      '  return mix(lo, hi, step(vec3(0.0031308), c));',
      '}'
    ].join('\n'),
    srgbFlag: 0,
    /** keeps every custom shader in sync with the renderer's output space */
    setOutputSRGB (on) {
      this.srgbFlag = on ? 1 : 0;
      for (let i = 0; i < this._srgbMats.length; i++) {
        this._srgbMats[i].uniforms.uSRGB.value = this.srgbFlag;
      }
    },
    _srgbMats: [],
    trackSRGB (mat) {
      this._srgbMats.push(mat);
      mat.uniforms.uSRGB.value = this.srgbFlag;
      return mat;
    },

    init (renderer) {
      const THREE = window.THREE;
      this.webgl2 = !renderer || !renderer.capabilities || renderer.capabilities.isWebGL2 !== false;

      // --- toon ramps: hard banded steps are what gives the cartoon look ---
      this.ramp.three = this.makeRamp([90, 185, 255]);
      this.ramp.four = this.makeRamp([74, 140, 205, 255]);
      this.ramp.soft = this.makeRamp([120, 170, 210, 240, 255]);
      this.ramp.flat = this.makeRamp([200, 255]);

      // --- procedural textures ---
      this.tex.glow = this.canvasTex(128, 128, this.drawGlow);
      this.tex.clock = this.canvasTex(256, 256, this.drawClock);
      this.tex.flag = this.canvasTex(128, 72, this.drawFlag);
      this.tex.waves = this.canvasTex(128, 128, this.drawWaves, THREE.RepeatWrapping);
      this.tex.fall = this.canvasTex(64, 256, this.drawFall, THREE.RepeatWrapping);
      this.tex.moon = this.canvasTex(256, 128, this.drawMoon);
      this.tex.brick = this.canvasTex(128, 128, this.drawBrick, THREE.RepeatWrapping);
      this.tex.plank = this.canvasTex(128, 128, this.drawPlank, THREE.RepeatWrapping);
      this.ready = true;
    },

    /** DataTexture ramp used as MeshToonMaterial.gradientMap */
    makeRamp (steps) {
      const THREE = window.THREE;
      if (!this.webgl2 || !THREE.RedFormat) return null;   // WebGL1: plain toon shading
      const data = new Uint8Array(steps);
      for (let i = 0; i < steps.length; i++) data[i] = steps[i];
      const t = new THREE.DataTexture(data, steps.length, 1, THREE.RedFormat);
      t.minFilter = t.magFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    },

    canvasTex (w, h, draw, wrap) {
      const THREE = window.THREE;
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      draw(cv.getContext('2d'), w, h);
      const t = new THREE.CanvasTexture(cv);
      if (wrap) { t.wrapS = t.wrapT = wrap; }
      if ('colorSpace' in t && THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
      else if ('encoding' in t && THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
      t.anisotropy = 4;
      return t;
    },

    /* ---------------------------- canvas art ---------------------------- */
    drawGlow (c, w, h) {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0.00, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.78)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.26)');
      g.addColorStop(0.75, 'rgba(255,255,255,0.06)');
      g.addColorStop(1.00, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    },

    drawClock (c, w) {
      const R = w / 2, cx = R, cy = R;
      c.clearRect(0, 0, w, w);
      // opal glass dial
      const g = c.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R);
      g.addColorStop(0, '#fffdf4'); g.addColorStop(0.7, '#f4ead2'); g.addColorStop(1, '#e3d3af');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, R * 0.94, 0, 6.2832); c.fill();
      // gold frame + inner ring
      c.strokeStyle = '#e8ad31'; c.lineWidth = R * 0.085;
      c.beginPath(); c.arc(cx, cy, R * 0.9, 0, 6.2832); c.stroke();
      c.strokeStyle = '#b08b3a'; c.lineWidth = R * 0.02;
      c.beginPath(); c.arc(cx, cy, R * 0.78, 0, 6.2832); c.stroke();
      // ticks
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * 6.2832;
        const major = i % 5 === 0;
        const r1 = R * (major ? 0.62 : 0.70), r2 = R * 0.77;
        c.strokeStyle = major ? '#3d3627' : 'rgba(61,54,39,0.5)';
        c.lineWidth = major ? R * 0.045 : R * 0.016;
        c.beginPath();
        c.moveTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1);
        c.lineTo(cx + Math.sin(a) * r2, cy - Math.cos(a) * r2);
        c.stroke();
      }
      // gothic quatrefoil hint in the middle
      c.fillStyle = 'rgba(61,54,39,0.10)';
      for (let i = 0; i < 4; i++) {
        const a = i * 1.5708;
        c.beginPath(); c.arc(cx + Math.sin(a) * R * 0.3, cy - Math.cos(a) * R * 0.3, R * 0.17, 0, 6.2832); c.fill();
      }
      c.fillStyle = '#c9972f';
      c.beginPath(); c.arc(cx, cy, R * 0.055, 0, 6.2832); c.fill();
    },

    drawFlag (c, w, h) {
      c.fillStyle = '#10265c'; c.fillRect(0, 0, w, h);
      c.lineCap = 'butt';
      c.strokeStyle = '#ffffff'; c.lineWidth = h * 0.3;
      c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke();
      c.strokeStyle = '#cf2231'; c.lineWidth = h * 0.13;
      c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke();
      c.fillStyle = '#ffffff';
      c.fillRect(w * 0.5 - h * 0.21, 0, h * 0.42, h);
      c.fillRect(0, h * 0.5 - h * 0.21, w, h * 0.42);
      c.fillStyle = '#cf2231';
      c.fillRect(w * 0.5 - h * 0.115, 0, h * 0.23, h);
      c.fillRect(0, h * 0.5 - h * 0.115, w, h * 0.23);
    },

    drawWaves (c, w, h) {
      c.clearRect(0, 0, w, h);
      c.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        const y = (i + 0.5) * (h / 9);
        const alpha = 0.08 + (i % 3) * 0.07;
        c.strokeStyle = 'rgba(255,255,255,' + alpha + ')';
        c.lineWidth = 1.6 + (i % 2) * 2.4;
        c.beginPath();
        for (let x = 0; x <= w; x += 4) {
          const yy = y + Math.sin((x / w) * 6.2832 * 2 + i) * (h / 26);
          x === 0 ? c.moveTo(x, yy) : c.lineTo(x, yy);
        }
        c.stroke();
      }
      // a few sparkles
      c.fillStyle = 'rgba(255,255,255,0.5)';
      for (let i = 0; i < 26; i++) {
        const x = (Math.sin(i * 12.9898) * 0.5 + 0.5) * w;
        const y = (Math.sin(i * 78.233) * 0.5 + 0.5) * h;
        c.fillRect(x, y, 2, 2);
      }
    },

    drawFall (c, w, h) {
      c.clearRect(0, 0, w, h);
      for (let i = 0; i < 26; i++) {
        const x = (Math.sin(i * 7.17) * 0.5 + 0.5) * w;
        const lw = 1 + ((i * 7) % 4);
        const a = 0.18 + ((i * 13) % 7) * 0.09;
        c.strokeStyle = 'rgba(255,255,255,' + a.toFixed(2) + ')';
        c.lineWidth = lw;
        c.beginPath();
        const y0 = ((i * 37) % h);
        c.moveTo(x, y0);
        c.lineTo(x + Math.sin(i) * 3, y0 + h * 0.55);
        c.stroke();
      }
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.3, 'rgba(235,250,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0.5)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    },

    drawMoon (c, w, h) {
      c.fillStyle = '#eef2fb'; c.fillRect(0, 0, w, h);
      const spots = [[0.3, 0.42, 0.1], [0.46, 0.3, 0.06], [0.62, 0.55, 0.08], [0.2, 0.65, 0.05],
                     [0.77, 0.36, 0.05], [0.52, 0.72, 0.045], [0.88, 0.6, 0.06], [0.1, 0.3, 0.04]];
      for (const [x, y, r] of spots) {
        const g = c.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * w);
        g.addColorStop(0, 'rgba(188,200,224,0.85)');
        g.addColorStop(1, 'rgba(188,200,224,0)');
        c.fillStyle = g;
        c.beginPath(); c.arc(x * w, y * h, r * w, 0, 6.2832); c.fill();
      }
    },

    drawBrick (c, w, h) {
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
      const rows = 6, cols = 3;
      const bh = h / rows, bw = w / cols;
      c.strokeStyle = 'rgba(120,105,80,0.33)';
      c.lineWidth = 2;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * bw * 0.5;
        c.beginPath(); c.moveTo(0, r * bh); c.lineTo(w, r * bh); c.stroke();
        for (let i = -1; i < cols + 1; i++) {
          const x = i * bw + off;
          c.beginPath(); c.moveTo(x, r * bh); c.lineTo(x, (r + 1) * bh); c.stroke();
        }
        // faint block shading
        for (let i = -1; i < cols + 1; i++) {
          const x = i * bw + off;
          const v = 0.04 + ((r * 7 + i * 13) % 5) * 0.016;
          c.fillStyle = 'rgba(90,76,52,' + v.toFixed(3) + ')';
          c.fillRect(x + 1, r * bh + 1, bw - 2, bh - 2);
        }
      }
    },

    drawPlank (c, w, h) {
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
      const rows = 8, bh = h / rows;
      for (let r = 0; r < rows; r++) {
        const v = 0.05 + ((r * 11) % 4) * 0.03;
        c.fillStyle = 'rgba(70,56,40,' + v.toFixed(3) + ')';
        c.fillRect(0, r * bh, w, bh - 1.5);
        c.fillStyle = 'rgba(40,30,20,0.18)';
        c.fillRect(0, (r + 1) * bh - 1.5, w, 1.5);
      }
    },

    /* --------------------------- geometry cache -------------------------- */
    box (w, h, d) { return this._cache('b' + w + '_' + h + '_' + d, () => new window.THREE.BoxGeometry(w, h, d)); },
    cyl (rt, rb, h, seg, open) {
      return this._cache('c' + rt + '_' + rb + '_' + h + '_' + (seg || 12) + '_' + (open ? 1 : 0),
        () => new window.THREE.CylinderGeometry(rt, rb, h, seg || 12, 1, !!open));
    },
    sphere (r, w, h) { return this._cache('s' + r + '_' + (w || 12) + '_' + (h || 8), () => new window.THREE.SphereGeometry(r, w || 12, h || 8)); },
    ico (r, d) { return this._cache('i' + r + '_' + (d || 0), () => new window.THREE.IcosahedronGeometry(r, d || 0)); },
    plane (w, h, sw, sh) { return this._cache('p' + w + '_' + h + '_' + (sw || 1) + '_' + (sh || 1), () => new window.THREE.PlaneGeometry(w, h, sw || 1, sh || 1)); },
    circle (r, s) { return this._cache('r' + r + '_' + (s || 24), () => new window.THREE.CircleGeometry(r, s || 24)); },
    torus (r, t, rs, ts) { return this._cache('t' + r + '_' + t + '_' + (rs || 8) + '_' + (ts || 32), () => new window.THREE.TorusGeometry(r, t, rs || 8, ts || 32)); },
    cone (r, h, s) { return this._cache('n' + r + '_' + h + '_' + (s || 10), () => new window.THREE.ConeGeometry(r, h, s || 10)); },
    _cache (key, make) {
      let g = this._geo.get(key);
      if (!g) { g = make(); this._geo.set(key, g); }
      return g;
    },

    /* --------------------------- material factory ------------------------ */
    /**
     * Toon material with a banded gradient ramp. Falls back to Lambert-ish
     * shading automatically on WebGL1 (where RedFormat ramps are unavailable).
     */
    toon (color, opts) {
      const THREE = window.THREE;
      opts = opts || {};
      const p = {
        color: color,
        gradientMap: opts.ramp === null ? null : (this.ramp[opts.ramp || 'three'] || null)
      };
      if (opts.map) p.map = opts.map;
      if (opts.emissive !== undefined) { p.emissive = opts.emissive; p.emissiveIntensity = opts.emissiveIntensity || 1; }
      if (opts.transparent) { p.transparent = true; p.opacity = opts.opacity === undefined ? 1 : opts.opacity; }
      if (opts.side) p.side = opts.side;
      if (opts.flat) p.flatShading = true;
      if (opts.vertexColors) p.vertexColors = true;
      if (opts.depthWrite !== undefined) p.depthWrite = opts.depthWrite;
      if (opts.fog !== undefined) p.fog = opts.fog;
      const m = new THREE.MeshToonMaterial(p);
      if (opts.name) m.name = opts.name;
      return m;
    },

    basic (color, opts) {
      const THREE = window.THREE;
      opts = opts || {};
      const p = { color: color };
      if (opts.map) p.map = opts.map;
      if (opts.transparent) { p.transparent = true; p.opacity = opts.opacity === undefined ? 1 : opts.opacity; }
      if (opts.blending) p.blending = opts.blending;
      if (opts.side) p.side = opts.side;
      if (opts.depthWrite !== undefined) p.depthWrite = opts.depthWrite;
      if (opts.depthTest !== undefined) p.depthTest = opts.depthTest;
      if (opts.fog !== undefined) p.fog = opts.fog;
      if (opts.vertexColors) p.vertexColors = true;
      return new THREE.MeshBasicMaterial(p);
    },

    /** additive billboard sprite used for lamp glow / sun / moon halos */
    glowSprite (color, size, opacity) {
      const THREE = window.THREE;
      const mat = new THREE.SpriteMaterial({
        map: this.tex.glow,
        color: color,
        transparent: true,
        opacity: opacity === undefined ? 1 : opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      });
      const s = new THREE.Sprite(mat);
      s.scale.set(size, size, 1);
      return s;
    },

    /**
     * ShaderMaterial for pooled point fields (snow, mist, pollen…).
     * World-space sizing + hand rolled exponential fog so particles sit
     * correctly in the scene's atmosphere.
     */
    pointField (opts) {
      const THREE = window.THREE;
      opts = opts || {};
      const uniforms = {
        uColor: { value: new THREE.Color(opts.color === undefined ? 0xffffff : opts.color) },
        uOpacity: { value: opts.opacity === undefined ? 1 : opts.opacity },
        uScale: { value: 500 },
        uSoft: { value: opts.soft === undefined ? 0.16 : opts.soft },
        uFogColor: { value: new THREE.Color(0xaabbdd) },
        uFogDensity: { value: 0.006 },
        uFogAmount: { value: opts.fogAmount === undefined ? 0.85 : opts.fogAmount }
      };
      if (opts.twinkle) uniforms.uTime = { value: 0 };
      uniforms.uSRGB = { value: this.srgbFlag };
      return this.trackSRGB(new THREE.ShaderMaterial({
        uniforms: uniforms,
        vertexShader: [
          'attribute float aSize;',
          'attribute float aAlpha;',
          'uniform float uScale;',
          'varying float vAlpha;',
          'varying float vDepth;',
          opts.twinkle ? 'attribute float aPhase;\nuniform float uTime;' : '',
          'void main() {',
          '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
          '  vDepth = -mv.z;',
          '  vAlpha = aAlpha;',
          // zero-cost per-star twinkle, done entirely on the GPU
          opts.twinkle ? '  vAlpha *= 0.62 + 0.38 * sin(uTime * 2.1 + aPhase * 6.283);' : '',
          '  gl_PointSize = aSize * uScale / max(0.6, vDepth);',
          '  gl_Position = projectionMatrix * mv;',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 uColor;',
          'uniform float uOpacity;',
          'uniform float uSoft;',
          'uniform vec3 uFogColor;',
          'uniform float uFogDensity;',
          'uniform float uFogAmount;',
          'varying float vAlpha;',
          'varying float vDepth;',
          this.SRGB_GLSL,
          'void main() {',
          '  vec2 p = gl_PointCoord - 0.5;',
          '  float d = length(p);',
          // soft round sprite. Written out instead of smoothstep() because the
          // GLSL spec leaves smoothstep undefined when edge0 > edge1.
          '  float t = clamp((d - 0.5) / (uSoft - 0.5), 0.0, 1.0);',
          '  float a = t * t * (3.0 - 2.0 * t);',
          '  if (a <= 0.004) discard;',
          '  float f = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);',
          '  vec3 c = mix(uColor, uFogColor, clamp(f * uFogAmount, 0.0, 1.0));',
          '  gl_FragColor = vec4(toOutput(c), a * vAlpha * uOpacity);',
          '}'
        ].join('\n'),
        transparent: true,
        depthWrite: false,
        blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending
      }));
    }
  };

  /* ------------------------------------------------------------------ */
  /* River centreline: one shared definition used by the terrain carve,
     the water ribbon, the boats and every prop placement test.          */
  /* ------------------------------------------------------------------ */
  LDN.River = {
    pts: null,          // sampled centreline [{x,z,tx,tz}]
    build () {
      if (this.pts) return this.pts;
      const THREE = window.THREE;
      const ctrl = [
        new THREE.Vector3(-46, 0, 6),
        new THREE.Vector3(-30, 0, 13.5),
        new THREE.Vector3(-14, 0, 16.6),
        new THREE.Vector3(2, 0, 16.2),
        new THREE.Vector3(16, 0, 12.4),
        new THREE.Vector3(28, 0, 5.5),
        new THREE.Vector3(44, 0, -3)
      ];
      this.curve = new THREE.CatmullRomCurve3(ctrl, false, 'catmullrom', 0.5);
      const N = 180;
      const pts = [];
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const p = this.curve.getPoint(u);
        const t = this.curve.getTangent(u);
        pts.push({ x: p.x, z: p.z, tx: t.x, tz: t.z, u });
      }
      this.pts = pts;
      return pts;
    },
    /** squared-distance search; plenty fast for build time + prop placement */
    dist (x, z) {
      const pts = this.pts || this.build();
      let best = 1e9;
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i].x, dz = z - pts[i].z;
        const d = dx * dx + dz * dz;
        if (d < best) best = d;
      }
      return Math.sqrt(best);
    },
    /** position + tangent at curve parameter u (0..1) */
    at (u, out) {
      const pts = this.pts || this.build();
      const i = M.clamp(Math.round(u * (pts.length - 1)), 0, pts.length - 1);
      const p = pts[i];
      out = out || {};
      out.x = p.x; out.z = p.z; out.tx = p.tx; out.tz = p.tz;
      return out;
    },
    /** curve parameter whose point is closest to (x,z) */
    nearestU (x, z) {
      const pts = this.pts || this.build();
      let best = 1e9, bu = 0;
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i].x, dz = z - pts[i].z;
        const d = dx * dx + dz * dz;
        if (d < best) { best = d; bu = pts[i].u; }
      }
      return bu;
    }
  };

})(window.LDN);
