/* ==========================================================================
 * core.js
 * Shared namespace (window.LND), island layout constants, math helpers,
 * cached toon materials, inverted-hull outlines, static mesh merging,
 * additive "glow points" (fake bloom) and small procedural textures.
 *
 * Every module is a classic <script> (no ES modules) so the page also works
 * when index.html is opened straight from disk (file://).
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return; // main.js shows an error overlay in this case

  const LND = (window.LND = window.LND || {});
  const U = (LND.util = {});

  /* ------------------------------------------------------------------ math */
  U.clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.smoothstep = (e0, e1, x) => {
    const t = U.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  /** Quintic smootherstep (C2 continuous) – used for season cross-fades. */
  U.smoother = (t) => {
    t = U.clamp(t, 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  };
  /**
   * Frame-rate independent exponential smoothing.
   * The remaining gap shrinks by exp(-lambda*dt) every frame, so the result
   * is identical whether the time is sliced in 8 ms or 33 ms steps.
   */
  U.damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
  U.dampColor = (c, target, lambda, dt) => c.lerp(target, 1 - Math.exp(-lambda * dt));
  U.fract = (x) => x - Math.floor(x);
  /** Shortest distance between two phases on the unit circle [0,1). */
  U.phaseDist = (a, b) => {
    const d = Math.abs(U.fract(a) - U.fract(b));
    return d > 0.5 ? 1 - d : d;
  };
  /** Scales colour saturation around its luma (s < 1 greys, s > 1 boosts). */
  U.saturateColor = (c, s) => {
    const l = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
    c.r = U.clamp(l + (c.r - l) * s, 0, 1);
    c.g = U.clamp(l + (c.g - l) * s, 0, 1);
    c.b = U.clamp(l + (c.b - l) * s, 0, 1);
    return c;
  };

  /** Deterministic PRNG (mulberry32) so the island layout is identical every load. */
  U.rng = function (seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  function hash2(ix, iy) {
    let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  /** 2D value noise in [0,1] (smooth-interpolated lattice hash). */
  U.noise2 = function (x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  U.fbm2 = (x, y) =>
    U.noise2(x, y) * 0.6 + U.noise2(x * 2.1 + 5.2, y * 2.1 + 1.3) * 0.3 + U.noise2(x * 4.3 + 9.1, y * 4.3 + 7.7) * 0.1;

  /* ---------------------------------------------------------------- layout */
  // Island-local coordinates: +x = east, +z = south, y = up. Ground ~ y 0.
  const L = (LND.LAYOUT = {
    R: 16, // island radius
    river: { z0: 5.6, amp: 0.8, k: 0.22, halfW: 2.3, level: -0.28, depth: 0.95, xStart: -14.2, xEnd: 15.0 },
    bigBen: { x: 0, z: 0 },
    eye: { x: -6.2, z: 9.4 },
    bridge: { x: 8 },
    loop: { cx: 0, cz: -6.4, rx: 7.6, rz: 3.1, w: 0.9 }, // elliptical bus loop
    plaza: { x: 0, z: 0, r: 2.4 },
  });
  /** River (Thames) centre-line z for a given x, and its slope dz/dx. */
  LND.riverZ = (x) => L.river.z0 + L.river.amp * Math.sin(L.river.k * x);
  LND.riverSlope = (x) => L.river.amp * L.river.k * Math.cos(L.river.k * x);

  /* -------------------------------------------------------- shared uniforms */
  // One uniform object shared by every point-sprite shader: a single resize
  // updates them all (pixels per world unit at distance 1).
  LND.shared = {
    pointScale: { value: 500 },
    pixelRatio: { value: 1 },
  };

  /* ------------------------------------------------------- toon materials */
  /** 1-pixel-high ramp texture: hard light bands = the cartoon look. */
  U.makeGradientMap = function (levels) {
    const n = levels.length, data = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = levels[i];
      data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  };
  LND.GRADIENT = U.makeGradientMap([95, 178, 255]);

  // Materials are cached by their parameters so identical colours share one
  // material -> static meshes can later be merged into very few draw calls.
  const matCache = new Map();
  U.toon = function (color, o) {
    o = o || {};
    const key = [color, o.emissive || 0, o.ei == null ? 1 : o.ei, o.flat ? 1 : 0, o.side || 0, o.vc ? 1 : 0, o.map ? o.map.uuid : ''].join('|');
    if (!o.unique && matCache.has(key)) return matCache.get(key);
    const m = new THREE.MeshToonMaterial({
      color: color,
      gradientMap: LND.GRADIENT,
      emissive: o.emissive || 0x000000,
      emissiveIntensity: o.ei == null ? 1 : o.ei,
      flatShading: !!o.flat,
      side: o.side || THREE.FrontSide,
      vertexColors: !!o.vc,
      map: o.map || null,
    });
    if (!o.unique) matCache.set(key, m);
    return m;
  };

  /* ------------------------------------------------- geometry + mesh helpers */
  const geoCache = new Map();
  function cachedGeo(key, make) {
    let g = geoCache.get(key);
    if (!g) {
      g = make();
      geoCache.set(key, g);
    }
    return g;
  }
  U.geoBox = (w, h, d) => cachedGeo('b' + w + ',' + h + ',' + d, () => new THREE.BoxGeometry(w, h, d));
  U.geoCyl = (rt, rb, h, seg) => cachedGeo('c' + rt + ',' + rb + ',' + h + ',' + seg, () => new THREE.CylinderGeometry(rt, rb, h, seg || 12));
  U.geoCone = (r, h, seg) => cachedGeo('k' + r + ',' + h + ',' + seg, () => new THREE.ConeGeometry(r, h, seg || 12));
  /** Square pyramid whose faces line up with an axis-aligned box. */
  U.geoPyramid = (halfW, h) =>
    cachedGeo('p' + halfW + ',' + h, () => new THREE.ConeGeometry(halfW * Math.SQRT2, h, 4).rotateY(Math.PI / 4));
  U.geoSphere = (r, ws, hs) => cachedGeo('s' + r + ',' + ws + ',' + hs, () => new THREE.SphereGeometry(r, ws || 14, hs || 10));
  /** Triangular prism (gable roof): width w, height h, ridge along z. */
  U.geoPrism = (w, h, len) =>
    cachedGeo('r' + w + ',' + h + ',' + len, () => {
      const s = new THREE.Shape();
      s.moveTo(-w / 2, 0);
      s.lineTo(w / 2, 0);
      s.lineTo(0, h);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
      g.translate(0, 0, -len / 2);
      return g;
    });

  /* --------------------------------------------- inverted-hull outlines */
  // A slightly enlarged copy rendered with back faces only gives the ink line
  // of a cartoon. Scaling is done around the geometry's bounding-box centre so
  // that the outline has (roughly) the same world thickness on every axis.
  U.OUTLINE = new THREE.MeshBasicMaterial({ color: 0x2b2233, side: THREE.BackSide });
  const _size = new THREE.Vector3(), _center = new THREE.Vector3();
  U.addOutline = function (mesh, t) {
    t = t || 0.045;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    g.boundingBox.getSize(_size);
    g.boundingBox.getCenter(_center);
    const s = mesh.scale;
    const sx = 1 + (2 * t) / Math.max(_size.x * s.x, 0.02);
    const sy = 1 + (2 * t) / Math.max(_size.y * s.y, 0.02);
    const sz = 1 + (2 * t) / Math.max(_size.z * s.z, 0.02);
    const o = new THREE.Mesh(g, U.OUTLINE);
    o.scale.set(sx, sy, sz);
    o.position.set(_center.x * (1 - sx), _center.y * (1 - sy), _center.z * (1 - sz));
    o.castShadow = o.receiveShadow = false;
    mesh.add(o);
    return o;
  };

  /**
   * Creates a mesh. Options: rx/ry/rz rotation, s/sx/sy/sz scale,
   * cast/receive shadow flags (default true), outline (true | thickness).
   */
  U.mesh = function (geo, mat, x, y, z, o) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    o = o || {};
    if (o.rx) m.rotation.x = o.rx;
    if (o.ry) m.rotation.y = o.ry;
    if (o.rz) m.rotation.z = o.rz;
    if (o.s) m.scale.setScalar(o.s);
    if (o.sx) m.scale.x = o.sx;
    if (o.sy) m.scale.y = o.sy;
    if (o.sz) m.scale.z = o.sz;
    m.castShadow = o.cast !== false;
    m.receiveShadow = o.receive !== false;
    if (o.outline) U.addOutline(m, o.outline === true ? 0.045 : o.outline);
    return m;
  };
  U.box = (w, h, d, mat, x, y, z, o) => U.mesh(U.geoBox(w, h, d), mat, x, y, z, o);
  U.cyl = (rt, rb, h, seg, mat, x, y, z, o) => U.mesh(U.geoCyl(rt, rb, h, seg), mat, x, y, z, o);
  /** Cylinder "beam" between two points (struts, spokes, cables). */
  const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3();
  U.beam = function (ax, ay, az, bx, by, bz, r, mat, o) {
    _dir.set(bx - ax, by - ay, bz - az);
    const len = _dir.length();
    o = Object.assign({ sy: len }, o || {});
    const m = U.mesh(U.geoCyl(r, r, 1, 6), mat, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, o);
    m.quaternion.setFromUnitVectors(_up, _dir.divideScalar(len));
    return m;
  };

  /* ------------------------------------------------------- static merging */
  /**
   * Bakes every static mesh below `root` into one merged mesh per material.
   * Landmarks are modelled from dozens of primitives; merging them turns
   * ~400 draw calls into ~40. Objects flagged userData.dynamic (and their
   * children) are left untouched because they animate.
   */
  const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4();
  U.mergeStatic = function (root) {
    root.updateMatrixWorld(true);
    _inv.copy(root.matrixWorld).invert();
    const buckets = new Map(), victims = [];
    root.traverse((obj) => {
      if (!obj.isMesh || obj.isInstancedMesh || obj === root) return;
      for (let p = obj; p && p !== root; p = p.parent) if (p.userData.dynamic) return;
      _rel.multiplyMatrices(_inv, obj.matrixWorld);
      const g = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
      g.applyMatrix4(_rel);
      let b = buckets.get(obj.material);
      if (!b) buckets.set(obj.material, (b = { geos: [], cast: false, receive: false }));
      b.geos.push(g);
      b.cast = b.cast || obj.castShadow;
      b.receive = b.receive || obj.receiveShadow;
      victims.push(obj);
    });
    for (const v of victims) if (v.parent) v.parent.remove(v);
    buckets.forEach((b, mat) => {
      const mesh = new THREE.Mesh(U.mergeGeometries(b.geos), mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.receive;
      mesh.matrixAutoUpdate = false;
      root.add(mesh);
      b.geos.forEach((g) => g.dispose());
    });
    return root;
  };

  /** Concatenates non-indexed geometries (position/normal + uv/color if all have them). */
  U.mergeGeometries = function (geos) {
    let total = 0, hasUv = true, hasCol = true;
    for (const g of geos) {
      total += g.attributes.position.count;
      if (!g.attributes.uv) hasUv = false;
      if (!g.attributes.color) hasCol = false;
    }
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3);
    const uv = hasUv ? new Float32Array(total * 2) : null;
    const col = hasCol ? new Float32Array(total * 3) : null;
    let o = 0;
    for (const g of geos) {
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, o * 3);
      if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
      if (uv) uv.set(g.attributes.uv.array, o * 2);
      if (col) col.set(g.attributes.color.array, o * 3);
      o += n;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  };

  /* ------------------------------------------------ glow points (fake bloom) */
  const GLOW_VS = [
    'uniform float uPointScale;',
    'attribute float aSize;',
    'attribute vec3 aColor;',
    'varying vec3 vColor;',
    'void main() {',
    '  vColor = aColor;',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  gl_PointSize = min(aSize * uPointScale / -mv.z, 220.0);',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ].join('\n');
  const GLOW_FS = [
    'uniform float uIntensity;',
    'varying vec3 vColor;',
    'void main() {',
    '  float d = length(gl_PointCoord - 0.5) * 2.0;',
    '  float a = 1.0 - smoothstep(0.0, 1.0, d);',
    '  a = a * a * (0.6 + 0.4 * step(d, 0.18));', // soft halo + bright core
    '  gl_FragColor = vec4(vColor * a * uIntensity, 1.0);',
    '}',
  ].join('\n');
  /** list: [{x,y,z,size,color}] in the parent's local space. Fade with material.uniforms.uIntensity. */
  U.makeGlowPoints = function (list) {
    const n = list.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
    const c = new THREE.Color();
    list.forEach((p, i) => {
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
      c.set(p.color);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      size[i] = p.size;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uPointScale: LND.shared.pointScale, uIntensity: { value: 0 } },
      vertexShader: GLOW_VS,
      fragmentShader: GLOW_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 6;
    pts.userData.dynamic = true; // never merged
    return pts;
  };

  /* ------------------------------------------------------ canvas textures */
  U.canvasTexture = function (w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
  };
  let glowTex = null, puffTex = null;
  /** Soft radial dot used by sun/moon halos. */
  U.glowTexture = function () {
    if (glowTex) return glowTex;
    glowTex = U.canvasTexture(128, 128, (g, w, h) => {
      const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.22, 'rgba(255,255,255,0.6)');
      grd.addColorStop(0.55, 'rgba(255,255,255,0.15)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
    });
    return glowTex;
  };
  /** Lumpy translucent puff used for mist banks. */
  U.puffTexture = function () {
    if (puffTex) return puffTex;
    const r = U.rng(7);
    puffTex = U.canvasTexture(128, 128, (g, w, h) => {
      for (let i = 0; i < 14; i++) {
        const x = w * (0.28 + r() * 0.44), y = h * (0.34 + r() * 0.32), rad = w * (0.16 + r() * 0.2);
        const grd = g.createRadialGradient(x, y, 0, x, y, rad);
        grd.addColorStop(0, 'rgba(255,255,255,0.22)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(0, 0, w, h);
      }
    });
    return puffTex;
  };
})();
