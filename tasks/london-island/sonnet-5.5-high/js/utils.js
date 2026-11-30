/* ==========================================================================
 * utils.js — shared helpers (math, seeded RNG, toon materials, cached geometry)
 * Everything lives on the global `LI` namespace so the project runs from
 * file:// without ES-module / CORS problems.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = (window.LI = window.LI || {});
  const U = (LI.Utils = {});

  U.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  U.lerp = function (a, b, t) { return a + (b - a) * t; };
  /** Hermite smoothstep. Works for descending edges too (e0 > e1). */
  U.smoothstep = function (e0, e1, x) {
    const t = U.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  /** Frame-rate independent exponential smoothing. */
  U.damp = function (cur, target, lambda, dt) {
    return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
  };

  /** Small deterministic PRNG (mulberry32) so the island layout is identical every run. */
  U.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  U.UP = new THREE.Vector3(0, 1, 0);

  // ---------------------------------------------------------------- toon ---
  let gradient = null;
  /** 4-band gradient ramp -> strong "cel shaded" look for MeshToonMaterial. */
  U.gradientMap = function () {
    if (!gradient) {
      const data = new Uint8Array([
        78, 78, 78, 255,
        150, 150, 150, 255,
        214, 214, 214, 255,
        255, 255, 255, 255
      ]);
      gradient = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
      gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
      gradient.generateMipmaps = false;
      gradient.needsUpdate = true;
    }
    return gradient;
  };

  U.toon = function (color, opts) {
    return new THREE.MeshToonMaterial(Object.assign({ color: color, gradientMap: U.gradientMap() }, opts || {}));
  };

  // ------------------------------------------------------------ geometry ---
  const geoCache = {};
  function cached(key, make) { return geoCache[key] || (geoCache[key] = make()); }

  function place(m, x, y, z) {
    m.position.set(x || 0, y || 0, z || 0);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  U.box = function (w, h, d, mat, x, y, z) {
    return place(new THREE.Mesh(cached('b' + w + ',' + h + ',' + d, function () { return new THREE.BoxGeometry(w, h, d); }), mat), x, y, z);
  };
  U.cyl = function (rt, rb, h, seg, mat, x, y, z) {
    return place(new THREE.Mesh(cached('c' + [rt, rb, h, seg].join(','), function () { return new THREE.CylinderGeometry(rt, rb, h, seg); }), mat), x, y, z);
  };
  U.cone = function (r, h, seg, mat, x, y, z) {
    return place(new THREE.Mesh(cached('k' + [r, h, seg].join(','), function () { return new THREE.ConeGeometry(r, h, seg); }), mat), x, y, z);
  };
  U.sphere = function (r, mat, x, y, z, ws, hs) {
    ws = ws || 12; hs = hs || 9;
    return place(new THREE.Mesh(cached('s' + [r, ws, hs].join(','), function () { return new THREE.SphereGeometry(r, ws, hs); }), mat), x, y, z);
  };
  /** Cylinder "strut" between two points (unit cylinder re-scaled -> geometry is shared). */
  U.strut = function (a, b, r, mat, seg) {
    seg = seg || 6;
    const g = cached('strut' + seg, function () { return new THREE.CylinderGeometry(1, 1, 1, seg); });
    const m = new THREE.Mesh(g, mat);
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(U.UP, dir.normalize());
    m.scale.set(r, len, r);
    m.castShadow = true;
    return m;
  };

  // -------------------------------------------------------------- canvas ---
  U.canvas = function (w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  };
  /** Radial gradient sprite texture. stops = [[0,'rgba(...)'],[1,'rgba(...)']] */
  U.glowTexture = function (stops, size) {
    size = size || 128;
    const c = U.canvas(size, size), g = c.getContext('2d');
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (let i = 0; i < stops.length; i++) gr.addColorStop(stops[i][0], stops[i][1]);
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(c);
  };
})();
