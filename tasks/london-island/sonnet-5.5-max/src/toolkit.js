/* ==========================================================================
 * toolkit.js — Three.js helpers shared by every scene module
 *
 *   Kit.toon()        MeshToonMaterial factory (shared 6-step gradient map + seasonal snow hook)
 *   Kit.GeoBuilder    merges many primitives into ONE BufferGeometry with vertex colours
 *                     (keeps the whole city to a few dozen draw calls)
 *   Kit.outline()     inverted-hull cartoon outline from a merged geometry
 *   Kit.tex.*         procedural canvas textures (no external assets at all)
 *   Kit.hooks         shared uniforms driving world-wide snow coverage
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = (root.LondonIsland = root.LondonIsland || {});
  const THREE = root.THREE;
  const core = NS.core;
  const { clamp, mulberry32 } = core;

  const Kit = {};
  NS.kit = Kit;

  /* ------------------------------------------------------------- toon ramp */
  let GRAD = null;
  /**
   * 6-texel gradient: indexed by dot(N,L)*0.5+0.5 with NEAREST filtering, so the
   * light falls into hard cel-shaded bands (shadow | rim | mid | lit).
   * Shadow side gets 0 direct light => the hemisphere light alone defines the
   * (cool, tinted) shadow colour, exactly like hand-painted cel shading.
   */
  Kit.gradient = function () {
    if (GRAD) return GRAD;
    const vals = [0, 0, 0, 0.5, 0.78, 1.0];
    const data = new Uint8Array(vals.length);
    for (let i = 0; i < vals.length; i++) data[i] = Math.round(vals[i] * 255);
    const t = new THREE.DataTexture(data, vals.length, 1, THREE.RedFormat);
    t.minFilter = THREE.NearestFilter;
    t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    GRAD = t;
    return t;
  };

  /* -------------------------------------------- seasonal snow shader (hook) */
  // One uniform object is shared by every hooked material -> a single
  // assignment (Kit.hooks.snow.value = x) changes the whole world.
  Kit.hooks = { snow: { value: 0 }, enabled: true };
  const hooked = [];

  function snowHook(shader) {
    shader.uniforms.uSnow = Kit.hooks.snow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;')
      .replace('#include <project_vertex>', [
        '#include <project_vertex>',
        'vec4 snowWp = vec4( transformed, 1.0 );',
        '#ifdef USE_INSTANCING',
        '  snowWp = instanceMatrix * snowWp;',
        '#endif',
        'vSnowPos = ( modelMatrix * snowWp ).xyz;',
      ].join('\n'));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', [
        '#include <common>',
        'uniform float uSnow;',
        'varying vec3 vSnowPos;',
        'float snowHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }',
      ].join('\n'))
      .replace('#include <normal_fragment_maps>', [
        '#include <normal_fragment_maps>',
        '// --- seasonal snow: every up-facing surface (grass, roofs, ledges, tree tops) turns white ---',
        'if ( uSnow > 0.001 ) {',
        '  vec3 nWorld = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );',
        '  float jag = ( snowHash( floor( vSnowPos * 5.0 ) ) - 0.5 ) * 0.22;',
        '  float cover = smoothstep( 0.38, 0.72, nWorld.y + jag ) * uSnow;',
        '  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.93, 0.96, 1.0 ), cover );',
        '}',
      ].join('\n'));
  }
  function noopHook() { /* snow hook disabled after a shader error */ }

  /** Called if any hooked shader fails to compile: fall back to plain toon materials. */
  Kit.disableHooks = function () {
    if (!Kit.hooks.enabled) return;
    Kit.hooks.enabled = false;
    for (const m of hooked) { m.onBeforeCompile = noopHook; m.needsUpdate = true; }
    console.warn('[LondonIsland] snow shader hook disabled (fallback to plain toon).');
  };

  /**
   * Toon material factory.
   * @param {object} params  MeshToonMaterial parameters
   * @param {boolean} [hook=true] apply the seasonal snow coverage hook
   */
  Kit.toon = function (params, hook) {
    const m = new THREE.MeshToonMaterial(Object.assign({ gradientMap: Kit.gradient() }, params));
    if (hook !== false && Kit.hooks.enabled) { m.onBeforeCompile = snowHook; hooked.push(m); }
    return m;
  };

  /** The one shared vertex-colour toon material used by all merged "architecture" meshes. */
  let VCOL = null;
  Kit.vcol = function () {
    if (!VCOL) VCOL = Kit.toon({ vertexColors: true });
    return VCOL;
  };

  /**
   * Night-light bank. Windows are split into 3 groups with staggered thresholds so
   * buildings light up one after another through dusk instead of all at once.
   * Every emissive window / lamp material in the scene is one of these.
   */
  Kit.night = {
    win: null, lamp: null, glass: null, headlight: null,
    init() {
      const mk = () => Kit.toon({ color: 0x4d6f8e, emissive: 0xffc35f, emissiveIntensity: 0 }, false);
      this.win = [mk(), mk(), mk()];
      this.lamp = Kit.toon({ color: 0xfff1c4, emissive: 0xffc24d, emissiveIntensity: 0 }, false);
      this.headlight = Kit.toon({ color: 0xfff6d8, emissive: 0xfff0b0, emissiveIntensity: 0 }, false);
      return this;
    },
    /** @param {number} lamps 0..1 (core.solveAtmosphere().lamps) */
    update(lamps, t) {
      if (!this.win) return;
      const th = [0.12, 0.42, 0.72];
      for (let i = 0; i < 3; i++) {
        const k = smoothstepL(th[i], th[i] + 0.3, lamps);
        this.win[i].emissiveIntensity = k * (0.95 + 0.05 * Math.sin(t * 2.7 + i * 2.0));
      }
      this.lamp.emissiveIntensity = smoothstepL(0.05, 0.5, lamps) * 1.25;
      this.headlight.emissiveIntensity = smoothstepL(0.1, 0.6, lamps) * 1.1;
    },
  };
  function smoothstepL(e0, e1, x) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }

  /* ------------------------------------------------------------ hash noise */
  const _sin = Math.sin;
  function hashN(x, y, z, s) {
    const v = _sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.19) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
  }
  Kit.hashN = hashN;

  /* ------------------------------------------------------------ GeoBuilder */
  class GeoBuilder {
    constructor(seed) {
      this.pos = []; this.nor = []; this.col = []; this.uv = [];
      this.rand = mulberry32(seed || 1);
      this._m = new THREE.Matrix4(); this._nm = new THREE.Matrix3();
      this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
      this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
      this._v = new THREE.Vector3(); this._n = new THREE.Vector3(); this._c = new THREE.Color();
    }
    /**
     * Append a primitive.
     * o: x,y,z (position) · rx,ry,rz (Euler XYZ) · s | sx,sy,sz (scale) · color (hex)
     *    vary (random brightness ±) · shade [yBottom, yTop, bottomFactor] (fake ambient occlusion)
     *    jitter (random vertex displacement – used for faceted rocks)
     */
    add(geo, o) {
      o = o || {};
      const g = geo.index ? geo.toNonIndexed() : geo;
      this._e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'XYZ');
      this._q.setFromEuler(this._e);
      const s = o.s != null ? o.s : 1;
      this._p.set(o.x || 0, o.y || 0, o.z || 0);
      this._s.set(o.sx != null ? o.sx : s, o.sy != null ? o.sy : s, o.sz != null ? o.sz : s);
      this._m.compose(this._p, this._q, this._s);
      this._nm.getNormalMatrix(this._m);
      this._c.set(o.color != null ? o.color : 0xffffff);
      let k0 = 1;
      if (o.vary) k0 = 1 + (this.rand() - 0.5) * 2 * o.vary;
      const cr = this._c.r * k0, cg = this._c.g * k0, cb = this._c.b * k0;
      const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
      const n = P.count, v = this._v, nn = this._n;
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(P, i);
        if (o.jitter) {
          const j = o.jitter;
          v.x += hashN(v.x, v.y, v.z, 0) * j; v.y += hashN(v.x, v.y, v.z, 1) * j; v.z += hashN(v.x, v.y, v.z, 2) * j;
        }
        v.applyMatrix4(this._m);
        this.pos.push(v.x, v.y, v.z);
        if (N) { nn.fromBufferAttribute(N, i).applyMatrix3(this._nm).normalize(); this.nor.push(nn.x, nn.y, nn.z); }
        else this.nor.push(0, 1, 0);
        let k = 1;
        if (o.shade) {
          const t = clamp((v.y - o.shade[0]) / (o.shade[1] - o.shade[0] || 1), 0, 1);
          k = o.shade[2] + (1 - o.shade[2]) * t * t * (3 - 2 * t);
        }
        this.col.push(cr * k, cg * k, cb * k);
        if (U) this.uv.push(U.getX(i), U.getY(i)); else this.uv.push(0, 0);
      }
      if (g !== geo) g.dispose();
      return this;
    }
    /** @param {boolean} flat recompute per-face normals (faceted low-poly look) */
    build(flat) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
      if (flat) geo.computeVertexNormals();
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      return geo;
    }
    get empty() { return this.pos.length === 0; }
  }
  Kit.GeoBuilder = GeoBuilder;

  /** Convenience: merged geometry -> Mesh with shadow flags. */
  Kit.mesh = function (geo, mat, o) {
    o = o || {};
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = o.cast !== false;
    m.receiveShadow = o.receive !== false;
    if (o.name) m.name = o.name;
    return m;
  };

  /* ------------------------------------------------- custom primitive shapes */
  /** Gable (pitched) roof prism: width w (x), height h, depth d (z), ridge along z. Base at y=0. */
  Kit.gableRoof = function (w, h, d) {
    const hw = w / 2, hd = d / 2;
    const A = [-hw, 0, -hd], B = [hw, 0, -hd], C = [hw, 0, hd], D = [-hw, 0, hd], E = [0, h, -hd], F = [0, h, hd];
    const tris = [[B, E, F], [B, F, C], [A, F, E], [A, D, F], [D, C, F], [A, E, B]];
    const pos = [], nor = [];
    const nr = new THREE.Vector3(h, hw, 0).normalize(), nl = new THREE.Vector3(-h, hw, 0).normalize();
    const norms = [nr, nr, nl, nl, new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
    tris.forEach((t, i) => t.forEach((p) => { pos.push(p[0], p[1], p[2]); nor.push(norms[i].x, norms[i].y, norms[i].z); }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(pos.length / 3 * 2).fill(0), 2));
    return g;
  };
  /** Square-based pyramid with side `side` and height h, base at y=0 (edges aligned to x/z axes). */
  Kit.pyramid = function (side, h) {
    const g = new THREE.ConeGeometry(side * Math.SQRT1_2, h, 4, 1, true);
    g.rotateY(Math.PI / 4);
    g.translate(0, h / 2, 0);
    return g;
  };
  /** Half cylinder (arch top), flat side down, axis along z, radius r, depth d, centred at origin. */
  Kit.archTop = function (r, d) {
    const g = new THREE.CylinderGeometry(r, r, d, 10, 1, false, Math.PI / 2, Math.PI);
    g.rotateX(Math.PI / 2);
    return g;
  };
  /** Unit box with base at y=0 (handy for stacking). */
  Kit.box = function (w, h, d) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(0, h / 2, 0);
    return g;
  };
  /** Cylinder with base at y=0. */
  Kit.cyl = function (rt, rb, h, seg) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg || 12);
    g.translate(0, h / 2, 0);
    return g;
  };
  /** Cylinder between two 3-D points (for cables, struts). Returns {geo-params} applied through builder add(). */
  Kit.strut = function (b, x0, y0, z0, x1, y1, z1, r, color, seg) {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) return;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    b.add(Kit._unitCyl(seg || 6), { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, rx: e.x, ry: e.y, rz: e.z, sx: r, sy: len, sz: r, color: color });
  };
  let _unit = {};
  Kit._unitCyl = function (seg) {
    if (!_unit[seg]) _unit[seg] = new THREE.CylinderGeometry(1, 1, 1, seg, 1, false);
    return _unit[seg];
  };

  /**
   * Procedural meshes are easy to get wrong by one winding order, and an inverted
   * hull outline would then cover the model. So: measure which way the triangles
   * face relative to (cx,cy,cz) and flip the index buffer if the majority points inward.
   * Works for INDEXED geometry. Returns true when it had to flip.
   */
  Kit.orientOutward = function (geo, cx, cy, cz) {
    const P = geo.attributes.position, idx = geo.index;
    if (!idx) return false;
    const tris = idx.count / 3;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
    let out = 0, inn = 0;
    for (let t = 0; t < tris; t++) {
      a.fromBufferAttribute(P, idx.getX(t * 3));
      b.fromBufferAttribute(P, idx.getX(t * 3 + 1));
      c.fromBufferAttribute(P, idx.getX(t * 3 + 2));
      n.subVectors(b, a).cross(e.subVectors(c, a));
      const d = n.x * ((a.x + b.x + c.x) / 3 - cx) + n.y * ((a.y + b.y + c.y) / 3 - cy) + n.z * ((a.z + b.z + c.z) / 3 - cz);
      if (d > 1e-9) out++; else if (d < -1e-9) inn++;
    }
    if (inn <= out) return false;
    for (let t = 0; t < tris; t++) {
      const i1 = idx.getX(t * 3 + 1), i2 = idx.getX(t * 3 + 2);
      idx.setX(t * 3 + 1, i2); idx.setX(t * 3 + 2, i1);
    }
    idx.needsUpdate = true;
    return true;
  };

  /* ------------------------------------------------------------- outlines */
  let OUTLINE_MAT = null;
  Kit.outlineMaterial = function () {
    if (!OUTLINE_MAT) OUTLINE_MAT = new THREE.MeshBasicMaterial({ color: 0x1d1536, side: THREE.BackSide });
    return OUTLINE_MAT;
  };
  /**
   * Inverted-hull outline geometry: every vertex is pushed along its *smoothed*
   * normal (normals of coincident vertices are averaged so hard box corners do not tear).
   */
  Kit.outlineGeometry = function (src, t) {
    const P = src.attributes.position, N = src.attributes.normal;
    const n = P.count, acc = new Map(), keys = new Array(n);
    for (let i = 0; i < n; i++) {
      const key = Math.round(P.getX(i) * 200) + '_' + Math.round(P.getY(i) * 200) + '_' + Math.round(P.getZ(i) * 200);
      keys[i] = key;
      let a = acc.get(key);
      if (!a) { a = [0, 0, 0]; acc.set(key, a); }
      a[0] += N.getX(i); a[1] += N.getY(i); a[2] += N.getZ(i);
    }
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = acc.get(keys[i]);
      const l = Math.hypot(a[0], a[1], a[2]) || 1;
      out[i * 3] = P.getX(i) + (a[0] / l) * t;
      out[i * 3 + 1] = P.getY(i) + (a[1] / l) * t;
      out[i * 3 + 2] = P.getZ(i) + (a[2] / l) * t;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    if (src.index) g.setIndex(src.index);
    g.computeBoundingSphere();
    return g;
  };
  /** Mesh outline (not shadow casting) for a merged mesh. */
  Kit.outline = function (geo, t) {
    const m = new THREE.Mesh(Kit.outlineGeometry(geo, t || 0.05), Kit.outlineMaterial());
    m.castShadow = false; m.receiveShadow = false;
    return m;
  };

  /* -------------------------------------------------------------- textures */
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function tex(c, o) {
    o = o || {};
    const t = new THREE.CanvasTexture(c);
    if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    if (o.wrapS) t.wrapS = o.wrapS;
    if (o.wrapT) t.wrapT = o.wrapT;
    t.anisotropy = o.anisotropy || 4;
    t.needsUpdate = true;
    return t;
  }
  /** Draw a soft blob (radial gradient) – used by many textures. */
  function blob(ctx, x, y, r, rgb, a0, a1) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a0 + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',' + (a1 || 0) + ')');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  const T = (Kit.tex = {});

  /** Soft white glow (sun halo, lamp halo, fireflies). */
  T.glow = function () {
    const c = canvas(128, 128), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.7)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    return tex(c);
  };
  /** Crisp cartoon disc (sun). */
  T.disc = function () {
    const c = canvas(128, 128), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 60);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.86, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
    return tex(c);
  };
  /** Cratered moon. */
  T.moon = function () {
    const c = canvas(256, 256), ctx = c.getContext('2d');
    ctx.save();
    ctx.beginPath(); ctx.arc(128, 128, 120, 0, Math.PI * 2); ctx.clip();
    const g = ctx.createRadialGradient(100, 96, 10, 128, 128, 124);
    g.addColorStop(0, '#fffdf2'); g.addColorStop(0.7, '#f1eedd'); g.addColorStop(1, '#d9d8cc');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    const craters = [[88, 92, 26], [160, 78, 18], [172, 150, 30], [104, 168, 22], [60, 150, 14], [140, 200, 14], [200, 100, 10], [128, 128, 12]];
    craters.forEach((cr) => {
      ctx.fillStyle = 'rgba(150,150,140,0.30)';
      ctx.beginPath(); ctx.arc(cr[0], cr[1], cr[2], 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,250,0.35)';
      ctx.beginPath(); ctx.arc(cr[0] - cr[2] * 0.22, cr[1] - cr[2] * 0.22, cr[2] * 0.7, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
    return tex(c);
  };
  /** Soft multi-lobed mist puff (spring fog banks, waterfall spray). */
  T.mist = function () {
    const c = canvas(256, 256), ctx = c.getContext('2d');
    const r = mulberry32(99);
    for (let i = 0; i < 9; i++) blob(ctx, 128 + (r() - 0.5) * 90, 128 + (r() - 0.5) * 50, 50 + r() * 50, '255,255,255', 0.22 + r() * 0.12, 0);
    blob(ctx, 128, 128, 120, '255,255,255', 0.16, 0);
    return tex(c);
  };
  /** Round snowflake dot. */
  T.flake = function () {
    const c = canvas(64, 64), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.92)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(32, 32, 30, 0, Math.PI * 2); ctx.fill();
    return tex(c);
  };
  /** Rain streak: transparent at the top, opaque at the bottom. */
  T.rain = function () {
    const c = canvas(8, 64), ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,0.95)');
    ctx.fillStyle = g; ctx.fillRect(2, 0, 4, 64);
    return tex(c);
  };
  /** Maple leaf silhouette (white, tinted per instance) with a darker vein. */
  T.leaf = function () {
    const S = 128, c = canvas(S, S), ctx = c.getContext('2d');
    const R = [[0.50, 0.03], [0.58, 0.19], [0.66, 0.14], [0.64, 0.31], [0.83, 0.22], [0.75, 0.41], [0.97, 0.46], [0.78, 0.59], [0.85, 0.73], [0.62, 0.67], [0.55, 0.79]];
    const pts = [];
    R.forEach((p) => pts.push([p[0], p[1]]));
    pts.push([0.53, 0.80], [0.53, 0.97], [0.47, 0.97], [0.47, 0.80]);
    for (let i = R.length - 1; i >= 0; i--) pts.push([1 - R[i][0], R[i][1]]);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0] * S, p[1] * S); else ctx.lineTo(p[0] * S, p[1] * S); });
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(120,70,40,0.55)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    const vein = [[0.5, 0.95, 0.5, 0.12], [0.5, 0.70, 0.78, 0.45], [0.5, 0.70, 0.22, 0.45], [0.5, 0.52, 0.72, 0.27], [0.5, 0.52, 0.28, 0.27]];
    vein.forEach((v) => { ctx.beginPath(); ctx.moveTo(v[0] * S, v[1] * S); ctx.lineTo(v[2] * S, v[3] * S); ctx.stroke(); });
    return tex(c);
  };
  /** Cherry-blossom petal. */
  T.petal = function () {
    const S = 64, c = canvas(S, S), ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 40, 2, 32, 34, 30);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#f2dde6');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(32, 58);
    ctx.bezierCurveTo(6, 44, 8, 14, 26, 8);
    ctx.lineTo(32, 14);
    ctx.lineTo(38, 8);
    ctx.bezierCurveTo(56, 14, 58, 44, 32, 58);
    ctx.closePath(); ctx.fill();
    return tex(c);
  };
  /** Seamless river overlay: foam edges + curved wave dashes (alpha). u = along flow, v = across. */
  T.riverFoam = function () {
    const W = 512, H = 256, c = canvas(W, H), ctx = c.getContext('2d');
    const r = mulberry32(2024);
    const wrapBlob = (x, y, rad, a) => { [-W, 0, W].forEach((o) => blob(ctx, x + o, y, rad, '255,255,255', a, 0)); };
    for (let i = 0; i < 70; i++) {
      const x = r() * W, d = r() * H * 0.075, rad = 8 + r() * 15;
      wrapBlob(x, d, rad, 0.78); wrapBlob(r() * W, H - r() * H * 0.075, 8 + r() * 15, 0.78);
    }
    ctx.lineCap = 'round';
    for (let i = 0; i < 34; i++) {
      const x = r() * W, y = H * (0.22 + 0.56 * r()), len = 34 + r() * 60;
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.35 + 0.3 * r()) + ')';
      ctx.lineWidth = 2.5 + r() * 3;
      [-W, 0, W].forEach((o) => {
        ctx.beginPath(); ctx.moveTo(x + o, y); ctx.quadraticCurveTo(x + o + len / 2, y - 7 - r() * 5, x + o + len, y); ctx.stroke();
      });
    }
    return tex(c, { repeat: true });
  };
  /** Tileable wave dashes only (lake overlay). */
  T.waves = function () {
    const W = 256, H = 256, c = canvas(W, H), ctx = c.getContext('2d');
    const r = mulberry32(61);
    ctx.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      const x = r() * W, y = r() * H, len = 22 + r() * 40;
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.35 + 0.35 * r()) + ')';
      ctx.lineWidth = 2 + r() * 2.5;
      [-W, 0, W].forEach((ox) => [-H, 0, H].forEach((oy) => {
        ctx.beginPath(); ctx.moveTo(x + ox, y + oy); ctx.quadraticCurveTo(x + ox + len / 2, y + oy - 6 - r() * 4, x + ox + len, y + oy); ctx.stroke();
      }));
    }
    return tex(c, { repeat: true });
  };
  /** Water sparkles (additive). */
  T.sparkle = function () {
    const W = 256, H = 256, c = canvas(W, H), ctx = c.getContext('2d');
    const r = mulberry32(77);
    for (let i = 0; i < 46; i++) {
      const x = r() * W, y = r() * H, rad = 3 + r() * 6;
      [-W, 0, W].forEach((o) => blob(ctx, x + o, y, rad, '255,255,255', 0.95, 0));
    }
    return tex(c, { repeat: true });
  };
  /** Waterfall streaks (alpha, vertical). */
  T.fallStreaks = function () {
    const W = 128, H = 256, c = canvas(W, H), ctx = c.getContext('2d');
    const r = mulberry32(5);
    for (let i = 0; i < 38; i++) {
      const x = r() * W, y = r() * H, len = 30 + r() * 80, w = 2 + r() * 4;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.5 * r()) + ')';
      [-H, 0, H].forEach((o) => { ctx.fillRect(x, y + o, w, len); });
    }
    return tex(c, { repeat: true });
  };
  /** Subtle grass tufts (near-white, multiplied by vertex colours). */
  T.grass = function () {
    const S = 256, c = canvas(S, S), ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, S, S);
    const r = mulberry32(31);
    for (let i = 0; i < 170; i++) {
      const x = r() * S, y = r() * S, h = 5 + r() * 6;
      ctx.strokeStyle = r() < 0.7 ? 'rgba(70,130,60,0.20)' : 'rgba(255,255,230,0.55)';
      ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      [-S, 0, S].forEach((ox) => [-S, 0, S].forEach((oy) => {
        ctx.beginPath();
        ctx.moveTo(x + ox - 3, y + oy); ctx.lineTo(x + ox - 1, y + oy - h);
        ctx.moveTo(x + ox, y + oy); ctx.lineTo(x + ox, y + oy - h * 1.25);
        ctx.moveTo(x + ox + 3, y + oy); ctx.lineTo(x + ox + 1, y + oy - h);
        ctx.stroke();
      }));
    }
    return tex(c, { repeat: true });
  };
  /** Union Jack flag. */
  T.flag = function () {
    const W = 160, H = 96, c = canvas(W, H), ctx = c.getContext('2d');
    ctx.fillStyle = '#1a2f7a'; ctx.fillRect(0, 0, W, H);
    ctx.lineCap = 'butt';
    const diag = (col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W, H); ctx.moveTo(W, 0); ctx.lineTo(0, H); ctx.stroke(); };
    diag('#ffffff', 20); diag('#c8102e', 7);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 32; ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    ctx.strokeStyle = '#c8102e'; ctx.lineWidth = 18; ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    return tex(c);
  };
  /** Big Ben dial: cream face, gilded ring, Roman numerals, minute ticks. */
  T.clock = function () {
    const S = 256, c = canvas(S, S), ctx = c.getContext('2d');
    const cx = S / 2, cy = S / 2;
    ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.arc(cx, cy, 126, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, 112);
    g.addColorStop(0, '#fffdf0'); g.addColorStop(1, '#fbeec6');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 112, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#3a2a1a';
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2, big = i % 5 === 0;
      ctx.lineWidth = big ? 3.2 : 1.4;
      const r0 = big ? 90 : 98, r1 = 106;
      ctx.beginPath(); ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0); ctx.lineTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1); ctx.stroke();
    }
    ctx.fillStyle = '#2a1d12'; ctx.font = 'bold 24px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const rom = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
    rom.forEach((s, i) => {
      const a = (i / 12) * Math.PI * 2;
      ctx.save(); ctx.translate(cx + Math.sin(a) * 72, cy - Math.cos(a) * 72); ctx.rotate(a);
      ctx.scale(s.length > 2 ? 0.78 : 1, 1); ctx.fillText(s, 0, 1); ctx.restore();
    });
    return tex(c);
  };
  /** Vertical alpha fade helper (waterfall bottom etc.). */
  T.fadeV = function () {
    const c = canvas(4, 64), ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 4, 64);
    return tex(c);
  };
})(typeof window !== 'undefined' ? window : globalThis);
