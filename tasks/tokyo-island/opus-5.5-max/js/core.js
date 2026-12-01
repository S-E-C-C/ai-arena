/* =============================================================================
 * core.js
 * Shared namespace (window.TI), math helpers, seeded RNG, colour palette,
 * procedural canvas textures, toon / outline / glow materials and the
 * MeshBuilder geometry merger.
 *
 * Everything is a classic script (no ES modules) so the page also works when
 * index.html is opened straight from disk (file://) — browsers block module
 * scripts on file:// URLs.
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = (global.TI = global.TI || {});

  /* ------------------------------------------------------------------ math */
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const fract = (x) => x - Math.floor(x);
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  /** Frame-rate independent exponential approach towards `target`. */
  const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
  /** Deterministic hash noise in [-1, 1]. */
  const hash1 = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };

  /** Seeded PRNG (mulberry32): the island layout is identical on every load. */
  function createRng(seed) {
    let a = seed >>> 0;
    const rng = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    rng.range = (min, max) => min + (max - min) * rng();
    rng.pick = (arr) => arr[Math.floor(rng() * arr.length) % arr.length];
    rng.sign = () => (rng() < 0.5 ? -1 : 1);
    return rng;
  }

  TI.MathX = { TAU, clamp, lerp, fract, smoothstep, damp, hash1, createRng };

  /* --------------------------------------------------------------- palette */
  TI.Palette = {
    grass: 0x78c45c, grassLight: 0x9ad66c, grassDark: 0x4c9a40, moss: 0x5fae4b,
    dirt: 0x8d5a3a, dirtDark: 0x6c432f, rock: 0x6f5d57, rockDark: 0x4f4553, rockPurple: 0x5b4e66,
    stone: 0xc9c1b4, stoneDark: 0x948b80, sand: 0xe0cc9b,
    vermilion: 0xe5482d, vermilionDark: 0xb7341f, ink: 0x2b2630, gold: 0xf2bb3d,
    wood: 0x7b4a2d, woodDark: 0x553222, bark: 0x6a4330,
    roof: 0x3d4658, roofLight: 0x55617a, copper: 0x58a690,
    white: 0xf7f2e8, cream: 0xf3e3c3, paper: 0xf8e9c8,
    towerOrange: 0xf2552c, towerWhite: 0xf8f3ea,
    maple: [0xd62828, 0xe63946, 0xf25c24, 0xf77f00, 0xfc9e2a, 0xc1121f, 0xff6b35],
    ginkgo: [0xffc93c, 0xf6b42c, 0xffd95e],
    pine: [0x2f7d4a, 0x3a9058, 0x2a6b40],
    glowWarm: 0xffc66e, glowAmber: 0xff9b3d, glowRed: 0xff3b1f,
    outline: 0x2a1f33,
  };

  /* ------------------------------------------------- shared live uniforms */
  // Uniform objects shared by many ShaderMaterials: updating `.value` once per
  // frame (or on resize) updates every material that references them.
  TI.Shared = {
    time: { value: 0 },
    /** pixels-per-world-unit at distance 1 — used for perspective point sizes */
    pointScale: { value: 600 },
  };

  /* -------------------------------------------------------------- textures */
  const texCache = new Map();
  const Tex = {
    get(key, factory) {
      if (!texCache.has(key)) texCache.set(key, factory());
      return texCache.get(key);
    },

    canvas(size) {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      return c;
    },

    /** 1×N gradient map for MeshToonMaterial: N hard light bands = cel shading. */
    toonGradient(tones) {
      const n = tones.length;
      const data = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        const v = Math.round(clamp(tones[i], 0, 1) * 255);
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
        data[i * 4 + 3] = 255;
      }
      // RGBA (not RedFormat) so it also works on WebGL1 fallbacks.
      const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
      tex.minFilter = tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      return tex;
    },

    /** Soft white radial glow; tinted by the material colour, used additively. */
    radialGlow(size = 128) {
      const c = Tex.canvas(size);
      const g = c.getContext('2d');
      const h = size / 2;
      const grd = g.createRadialGradient(h, h, 0, h, h, h);
      grd.addColorStop(0.0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.15, 'rgba(255,255,255,0.8)');
      grd.addColorStop(0.4, 'rgba(255,255,255,0.25)');
      grd.addColorStop(0.7, 'rgba(255,255,255,0.07)');
      grd.addColorStop(1.0, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, size, size);
      return new THREE.CanvasTexture(c);
    },

    /** Crisp cartoon sun disc with a warm rim. */
    sunDisc(size = 256) {
      const c = Tex.canvas(size);
      const g = c.getContext('2d');
      const h = size / 2;
      const r = h * 0.62;
      const grd = g.createRadialGradient(h, h * 0.92, r * 0.1, h, h, r);
      grd.addColorStop(0, '#fffdf2');
      grd.addColorStop(0.55, '#fff1b0');
      grd.addColorStop(1, '#ffc94a');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(h, h, r, 0, TAU);
      g.fill();
      g.lineWidth = size * 0.025;
      g.strokeStyle = 'rgba(255,170,60,0.9)';
      g.stroke();
      return new THREE.CanvasTexture(c);
    },

    /** Stylised sun rays (12 tapered spikes) that slowly rotate behind the disc. */
    sunRays(size = 256, rays = 12) {
      const c = Tex.canvas(size);
      const g = c.getContext('2d');
      const h = size / 2;
      g.translate(h, h);
      for (let i = 0; i < rays; i++) {
        g.rotate(TAU / rays);
        const long = i % 2 === 0;
        const grd = g.createLinearGradient(0, h * 0.4, 0, h * (long ? 0.98 : 0.8));
        grd.addColorStop(0, 'rgba(255,255,255,0.95)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.beginPath();
        g.moveTo(-h * 0.09, h * 0.38);
        g.lineTo(0, h * (long ? 0.98 : 0.8));
        g.lineTo(h * 0.09, h * 0.38);
        g.closePath();
        g.fill();
      }
      return new THREE.CanvasTexture(c);
    },

    /** Pale full moon (tsukimi!) with soft craters. */
    moonDisc(size = 256) {
      const c = Tex.canvas(size);
      const g = c.getContext('2d');
      const h = size / 2;
      const r = h * 0.64;
      const grd = g.createRadialGradient(h * 0.85, h * 0.8, r * 0.1, h, h, r);
      grd.addColorStop(0, '#fffaf0');
      grd.addColorStop(1, '#f1e3c2');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(h, h, r, 0, TAU);
      g.fill();
      g.save();
      g.clip();
      const craters = [[-0.3, -0.25, 0.2], [0.25, 0.05, 0.14], [-0.05, 0.35, 0.12], [0.35, -0.38, 0.09], [-0.42, 0.22, 0.08], [0.05, -0.05, 0.06]];
      for (const [cx, cy, cr] of craters) {
        g.fillStyle = 'rgba(205,188,150,0.55)';
        g.beginPath();
        g.arc(h + cx * r, h + cy * r, cr * r, 0, TAU);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.35)';
        g.beginPath();
        g.arc(h + cx * r - cr * r * 0.25, h + cy * r - cr * r * 0.25, cr * r * 0.55, 0, TAU);
        g.fill();
      }
      g.restore();
      return new THREE.CanvasTexture(c);
    },
  };
  TI.Tex = Tex;

  /* ---------------------------------------------------------- geometries */
  const geoCache = new Map();
  const cachedGeo = (key, make) => {
    if (!geoCache.has(key)) geoCache.set(key, make());
    return geoCache.get(key);
  };
  /** Unit-sized primitives; MeshBuilder scales them into place. */
  TI.Geo = {
    box: () => cachedGeo('box', () => new THREE.BoxGeometry(1, 1, 1)),
    cyl: (seg = 12) => cachedGeo('cyl' + seg, () => new THREE.CylinderGeometry(1, 1, 1, seg)),
    /** Tapered cylinder (top radius = taper, bottom radius = 1). */
    taper: (taper, seg = 10) => cachedGeo('tap' + taper + '_' + seg, () => new THREE.CylinderGeometry(taper, 1, 1, seg)),
    cone: (seg = 8) => cachedGeo('cone' + seg, () => new THREE.ConeGeometry(1, 1, seg)),
    sphere: (w = 12, h = 9) => cachedGeo('sph' + w + '_' + h, () => new THREE.SphereGeometry(1, w, h)),
    ico: (detail = 0) => cachedGeo('ico' + detail, () => new THREE.IcosahedronGeometry(1, detail)),
    dodeca: () => cachedGeo('dod', () => new THREE.DodecahedronGeometry(1, 0)),
    torus: (tube = 0.25, seg = 12) => cachedGeo('tor' + tube + '_' + seg, () => new THREE.TorusGeometry(1, tube, 6, seg)),
  };

  /* ------------------------------------------------------------- materials */
  const Mat = {
    /** Three-band cel shading ramp shared by every toon material. */
    gradient: () => Tex.get('toon3', () => Tex.toonGradient([0.38, 0.72, 1.0])),

    toon(params) {
      return new THREE.MeshToonMaterial(Object.assign({ gradientMap: Mat.gradient() }, params || {}));
    },

    /** Vertex-coloured toon material used by all merged static scenery. */
    toonVC(params) {
      return Mat.toon(Object.assign({ vertexColors: true }, params || {}));
    },

    /**
     * Inverted-hull outline: back faces pushed out along smoothed normals
     * (attribute `outlineNormal`, written by MeshBuilder) and drawn in a flat
     * ink colour.  Gives the scene its hand-drawn cartoon contour lines.
     */
    outline(color, width) {
      return new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          { uColor: { value: new THREE.Color(color === undefined ? TI.Palette.outline : color) }, uWidth: { value: width || 0.04 } },
        ]),
        vertexShader: [
          'attribute vec3 outlineNormal;',
          'uniform float uWidth;',
          '#include <fog_pars_vertex>',
          'void main() {',
          '  vec3 p = position + outlineNormal * uWidth;',
          '  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);',
          '  gl_Position = projectionMatrix * mvPosition;',
          '  #include <fog_vertex>',
          '}',
        ].join('\n'),
        fragmentShader: [
          'uniform vec3 uColor;',
          '#include <fog_pars_fragment>',
          'void main() {',
          '  gl_FragColor = vec4(uColor, 1.0);',
          '  #include <fog_fragment>',
          '}',
        ].join('\n'),
        side: THREE.BackSide,
        fog: true,
      });
    },
  };
  TI.Mat = Mat;

  /* -------------------------------------------------------- MeshBuilder */
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _d = new THREE.Vector3();
  const _eu = new THREE.Euler();
  const _nm = new THREE.Matrix3();
  const _c = new THREE.Color();
  const _ctr = new THREE.Vector3();
  const _cn = new THREE.Vector3();
  const _e1 = new THREE.Vector3();
  const _e2 = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const TRI = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const TRN = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  /**
   * Collects many primitive pieces (with transforms + colours) and merges each
   * "layer" into ONE BufferGeometry with per-vertex colours.  A whole landmark
   * built from hundreds of boxes therefore costs a single draw call (plus one
   * for its outline hull) instead of hundreds.
   */
  class MeshBuilder {
    constructor() {
      this.layers = new Map();
    }

    /**
     * @param {string} key      layer name (one merged mesh per layer)
     * @param {THREE.BufferGeometry} geometry  source geometry (not modified)
     * @param {THREE.Matrix4} matrix  placement
     * @param {number|THREE.Color|Function} color  hex, Color, or fn(pos, normal, outColor)
     * @param {{flat?:boolean, faceColor?:boolean}} [opts]
     */
    add(key, geometry, matrix, color, opts) {
      let list = this.layers.get(key);
      if (!list) this.layers.set(key, (list = []));
      list.push({
        geometry,
        matrix: matrix.clone(),
        color: typeof color === 'function' ? color : new THREE.Color(color),
        flat: !!(opts && opts.flat),
        faceColor: !!(opts && opts.faceColor),
      });
      return this;
    }

    /** Add with a compact transform description {x,y,z, rx,ry,rz, s | sx,sy,sz, parent}. */
    put(key, geometry, t, color, opts) {
      t = t || {};
      _p.set(t.x || 0, t.y || 0, t.z || 0);
      _eu.set(t.rx || 0, t.ry || 0, t.rz || 0, t.order || 'XYZ');
      _q.setFromEuler(_eu);
      const s = t.s !== undefined ? t.s : 1;
      _s.set(t.sx !== undefined ? t.sx : s, t.sy !== undefined ? t.sy : s, t.sz !== undefined ? t.sz : s);
      _m.compose(_p, _q, _s);
      if (t.parent) _m.premultiply(t.parent);
      return this.add(key, geometry, _m, color, opts);
    }

    /** Square-section beam between points a and b (Tokyo Tower lattice, torii beams…). */
    beam(key, a, b, thickness, color, parent) {
      _d.subVectors(b, a);
      const len = _d.length();
      if (len < 1e-5) return this;
      _q.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
      _p.addVectors(a, b).multiplyScalar(0.5);
      _s.set(thickness, len, thickness);
      _m.compose(_p, _q, _s);
      if (parent) _m.premultiply(parent);
      return this.add(key, TI.Geo.box(), _m, color);
    }

    /** Round rod (cylinder, optionally tapered) between points a and b — trunks, branches, poles. */
    rod(key, a, b, radius, color, taper, seg, parent) {
      _d.subVectors(b, a);
      const len = _d.length();
      if (len < 1e-5) return this;
      _q.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
      _p.addVectors(a, b).multiplyScalar(0.5);
      _s.set(radius, len, radius);
      _m.compose(_p, _q, _s);
      if (parent) _m.premultiply(parent);
      const geo = taper && taper !== 1 ? TI.Geo.taper(taper, seg || 7) : TI.Geo.cyl(seg || 7);
      return this.add(key, geo, _m, color);
    }

    has(key) {
      const l = this.layers.get(key);
      return !!(l && l.length);
    }

    /** Merge one layer into a BufferGeometry (non-indexed triangles). */
    buildGeometry(key, withOutline) {
      const list = this.layers.get(key);
      if (!list || !list.length) return null;
      let total = 0;
      for (const part of list) {
        const g = part.geometry;
        total += g.index ? g.index.count : g.attributes.position.count;
      }
      const pos = new Float32Array(total * 3);
      const nor = new Float32Array(total * 3);
      const col = new Float32Array(total * 3);
      let o = 0;
      for (const part of list) {
        const g = part.geometry;
        const P = g.attributes.position;
        const N = g.attributes.normal;
        const idx = g.index ? g.index.array : null;
        const count = idx ? idx.length : P.count;
        _nm.getNormalMatrix(part.matrix);
        // A mirrored transform flips triangle winding; swap two vertices to keep faces front-facing.
        const mirrored = part.matrix.determinant() < 0;
        const fn = typeof part.color === 'function' ? part.color : null;
        for (let i = 0; i + 2 < count; i += 3) {
          for (let k = 0; k < 3; k++) {
            const kk = mirrored && k > 0 ? 3 - k : k;
            const vi = idx ? idx[i + kk] : i + kk;
            TRI[k].fromBufferAttribute(P, vi).applyMatrix4(part.matrix);
            if (N && !part.flat) TRN[k].fromBufferAttribute(N, vi).applyMatrix3(_nm).normalize();
          }
          if (part.flat || !N) {
            _e1.subVectors(TRI[1], TRI[0]);
            _e2.subVectors(TRI[2], TRI[0]);
            _e1.cross(_e2).normalize();
            TRN[0].copy(_e1);
            TRN[1].copy(_e1);
            TRN[2].copy(_e1);
          }
          if (fn && part.faceColor) {
            _ctr.copy(TRI[0]).add(TRI[1]).add(TRI[2]).multiplyScalar(1 / 3);
            _cn.copy(TRN[0]).add(TRN[1]).add(TRN[2]).normalize();
            fn(_ctr, _cn, _c);
          }
          for (let k = 0; k < 3; k++) {
            const j = (o + k) * 3;
            pos[j] = TRI[k].x; pos[j + 1] = TRI[k].y; pos[j + 2] = TRI[k].z;
            nor[j] = TRN[k].x; nor[j + 1] = TRN[k].y; nor[j + 2] = TRN[k].z;
            if (fn) {
              if (!part.faceColor) fn(TRI[k], TRN[k], _c);
              col[j] = _c.r; col[j + 1] = _c.g; col[j + 2] = _c.b;
            } else {
              col[j] = part.color.r; col[j + 1] = part.color.g; col[j + 2] = part.color.b;
            }
          }
          o += 3;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      if (withOutline) geo.setAttribute('outlineNormal', new THREE.BufferAttribute(MeshBuilder.smoothNormals(pos, nor), 3));
      geo.computeBoundingSphere();
      return geo;
    }

    /**
     * Build a mesh for `key`.
     * opts: { outline: ShaderMaterial|null, castShadow, receiveShadow, name }
     * The outline hull is attached as a child sharing the same geometry.
     */
    build(key, material, opts) {
      opts = opts || {};
      const geo = this.buildGeometry(key, !!opts.outline);
      if (!geo) return null;
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = opts.name || key;
      mesh.castShadow = !!opts.castShadow;
      mesh.receiveShadow = !!opts.receiveShadow;
      if (opts.outline) {
        const hull = new THREE.Mesh(geo, opts.outline);
        hull.name = mesh.name + ':outline';
        hull.castShadow = false;
        hull.receiveShadow = false;
        mesh.add(hull);
      }
      return mesh;
    }

    /**
     * Average the normals of coincident vertices so the outline hull can be
     * inflated without cracks at hard edges (boxes, faceted rock, etc.).
     */
    static smoothNormals(pos, nor) {
      const n = pos.length / 3;
      const map = new Map();
      const keys = new Array(n);
      const out = new Float32Array(pos.length);
      for (let i = 0; i < n; i++) {
        const k = Math.round(pos[i * 3] * 500) + '|' + Math.round(pos[i * 3 + 1] * 500) + '|' + Math.round(pos[i * 3 + 2] * 500);
        keys[i] = k;
        let acc = map.get(k);
        if (!acc) map.set(k, (acc = [0, 0, 0]));
        acc[0] += nor[i * 3];
        acc[1] += nor[i * 3 + 1];
        acc[2] += nor[i * 3 + 2];
      }
      for (let i = 0; i < n; i++) {
        const acc = map.get(keys[i]);
        let x = acc[0], y = acc[1], z = acc[2];
        let l = Math.sqrt(x * x + y * y + z * z);
        if (l < 1e-4) {
          x = nor[i * 3]; y = nor[i * 3 + 1]; z = nor[i * 3 + 2];
          l = 1;
        }
        out[i * 3] = x / l;
        out[i * 3 + 1] = y / l;
        out[i * 3 + 2] = z / l;
      }
      return out;
    }
  }
  TI.MeshBuilder = MeshBuilder;

  /* ---------------------------------------------------------- GlowPoints */
  const GLOW_VS = [
    'attribute vec3 aColor;',
    'attribute float aSize;',
    'attribute float aThreshold;',
    'attribute float aPhase;',
    'uniform float uLevel;',
    'uniform float uScale;',
    'uniform float uTime;',
    'uniform float uTwinkle;',
    'varying vec3 vColor;',
    'varying float vAlpha;',
    'void main() {',
    '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mvPosition;',
    // Sequential switch-on: every bulb has a threshold in [0,1]; as the light
    // level ramps 0→1 the bulbs ignite one after another (bottom → top on the
    // tower) and go dark in reverse order when the level ramps back down.
    '  float on = smoothstep(aThreshold, aThreshold + 0.25, uLevel * 1.25);',
    '  float tw = 1.0 + uTwinkle * 0.3 * sin(uTime * 3.1 + aPhase * 6.2831);',
    '  vAlpha = on * tw;',
    '  vColor = aColor;',
    '  gl_PointSize = min(256.0, aSize * uScale / max(0.1, -mvPosition.z) * (0.55 + 0.45 * on));',
    '}',
  ].join('\n');

  const GLOW_FS = [
    'varying vec3 vColor;',
    'varying float vAlpha;',
    'void main() {',
    '  vec2 p = gl_PointCoord * 2.0 - 1.0;',
    '  float d = dot(p, p);',
    '  if (d > 1.0 || vAlpha < 0.003) discard;',
    '  float core = 1.0 - smoothstep(0.0, 0.16, d);',
    '  float halo = pow(1.0 - d, 2.4);',
    '  float a = (halo * 0.6 + core) * vAlpha;',
    '  gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.55), a);',
    '}',
  ].join('\n');

  /**
   * A batch of light "bulbs" rendered as one additive Points draw call.
   * points: [{x,y,z,size,color,threshold,phase}]
   */
  class GlowPoints {
    constructor(points, opts) {
      opts = opts || {};
      const n = points.length;
      const pos = new Float32Array(n * 3);
      const col = new Float32Array(n * 3);
      const size = new Float32Array(n);
      const thr = new Float32Array(n);
      const ph = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const p = points[i];
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
        _c.set(p.color !== undefined ? p.color : 0xffd080);
        col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
        size[i] = p.size || 0.5;
        thr[i] = p.threshold || 0;
        ph[i] = p.phase !== undefined ? p.phase : Math.random();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aThreshold', new THREE.BufferAttribute(thr, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      geo.computeBoundingSphere();
      this.material = new THREE.ShaderMaterial({
        uniforms: {
          uLevel: { value: 0 },
          uScale: TI.Shared.pointScale,
          uTime: TI.Shared.time,
          uTwinkle: { value: opts.twinkle || 0 },
        },
        vertexShader: GLOW_VS,
        fragmentShader: GLOW_FS,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.points = new THREE.Points(geo, this.material);
      this.points.name = opts.name || 'GlowPoints';
      this.points.renderOrder = 5;
      this.points.visible = false;
    }

    setLevel(v) {
      this.material.uniforms.uLevel.value = v;
      this.points.visible = v > 0.002;
    }
  }
  TI.GlowPoints = GlowPoints;

  /** Camera-facing additive halo (soft light bloom faked with a sprite). */
  TI.makeHalo = function (color, sx, sy, opacity) {
    const mat = new THREE.SpriteMaterial({
      map: Tex.get('radialGlow', () => Tex.radialGlow(128)),
      color: new THREE.Color(color),
      transparent: true,
      opacity: opacity === undefined ? 1 : opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const s = new THREE.Sprite(mat);
    s.scale.set(sx, sy || sx, 1);
    s.renderOrder = 6;
    return s;
  };

  /** Dispose every geometry / material / texture below `root` (leak-free teardown). */
  TI.disposeObject = function (root) {
    const seen = new Set();
    root.traverse((o) => {
      if (o.geometry && !seen.has(o.geometry)) {
        seen.add(o.geometry);
        o.geometry.dispose();
      }
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (seen.has(m)) continue;
        seen.add(m);
        for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose();
        m.dispose();
      }
    });
  };
})(window);
