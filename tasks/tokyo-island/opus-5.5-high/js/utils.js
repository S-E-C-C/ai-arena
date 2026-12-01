/* =====================================================================
 * utils.js — shared helpers (math, seeded RNG, toon materials,
 * inverted-hull outlines, glow sprites, maple-leaf geometry).
 * Every module attaches itself to the global namespace `TI`
 * (Tokyo Island) so the page also works from file:// without modules.
 * ===================================================================== */
window.TI = window.TI || {};

(function (TI) {
  'use strict';

  const U = {};

  /* ---------- math ---------- */
  U.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.smoothstep = (e0, e1, x) => {
    const t = U.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  U.rand = (a, b) => a + Math.random() * (b - a);
  U.TAU = Math.PI * 2;

  /** Deterministic RNG (mulberry32) so the island layout is identical every load. */
  U.rng = function (seed) {
    let s = seed >>> 0;
    const r = function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.range = (a, b) => a + r() * (b - a);
    r.pick = (arr) => arr[Math.floor(r() * arr.length)];
    return r;
  };

  /* ---------- toon shading ---------- */
  const gradientCache = {};
  /**
   * 1×N gradient ramp used by MeshToonMaterial. NearestFilter makes the
   * light→shadow transition snap into hard bands (cel shading).
   */
  U.toonGradient = function (steps) {
    steps = steps || 3;
    if (gradientCache[steps]) return gradientCache[steps];
    const tones = steps === 3 ? [115, 195, 255] : steps === 4 ? [95, 150, 210, 255] : [140, 255];
    const data = new Uint8Array(steps * 4);
    for (let i = 0; i < steps; i++) {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = tones[i];
      data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, steps, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    gradientCache[steps] = tex;
    return tex;
  };

  const toonCache = new Map();
  /**
   * Toon material factory. Plain colours are cached & shared (fewer programs /
   * state changes); anything with extra options gets its own instance so it
   * can be animated independently (e.g. emissive night lights).
   */
  U.toon = function (color, opts) {
    if (!opts) {
      const key = String(color);
      if (toonCache.has(key)) return toonCache.get(key);
      const m = new THREE.MeshToonMaterial({ color, gradientMap: U.toonGradient(3) });
      toonCache.set(key, m);
      return m;
    }
    return new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: U.toonGradient(3) }, opts));
  };

  /* ---------- outlines (inverted hull) ---------- */
  const outlineMats = {};
  const _bbSize = new THREE.Vector3();
  const _bbCenter = new THREE.Vector3();
  /**
   * Classic cartoon outline: render the same geometry again, slightly
   * enlarged, back faces only, in a flat dark colour. Scaling is done per
   * axis around the bbox centre so the rim has a constant absolute width.
   */
  U.addOutline = function (mesh, thickness, color) {
    thickness = thickness || 0.05;
    color = color === undefined ? 0x2a1a30 : color;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    g.boundingBox.getSize(_bbSize);
    g.boundingBox.getCenter(_bbCenter);
    let mat = outlineMats[color];
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
      outlineMats[color] = mat;
    }
    const o = new THREE.Mesh(g, mat);
    const sx = _bbSize.x > 1e-3 ? (_bbSize.x + 2 * thickness) / _bbSize.x : 1;
    const sy = _bbSize.y > 1e-3 ? (_bbSize.y + 2 * thickness) / _bbSize.y : 1;
    const sz = _bbSize.z > 1e-3 ? (_bbSize.z + 2 * thickness) / _bbSize.z : 1;
    o.scale.set(sx, sy, sz);
    o.position.set(_bbCenter.x * (1 - sx), _bbCenter.y * (1 - sy), _bbCenter.z * (1 - sz));
    o.castShadow = false;
    o.receiveShadow = false;
    o.name = 'outline';
    mesh.add(o);
    return o;
  };

  /**
   * Mesh shortcut: U.mesh(geo, mat, { pos:[x,y,z], rot:[x,y,z], scale:[...]|n, outline:0.05, cast, receive })
   */
  U.mesh = function (geo, mat, o) {
    o = o || {};
    const m = new THREE.Mesh(geo, mat);
    if (o.pos) m.position.set(o.pos[0], o.pos[1], o.pos[2]);
    if (o.rot) m.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
    if (o.scale !== undefined) {
      if (typeof o.scale === 'number') m.scale.setScalar(o.scale);
      else m.scale.set(o.scale[0], o.scale[1], o.scale[2]);
    }
    m.castShadow = o.cast !== false;
    m.receiveShadow = o.receive !== false;
    if (o.outline) U.addOutline(m, o.outline, o.outlineColor);
    return m;
  };

  /**
   * Displace vertices with fn(v) => Vector3. Results are cached per unique
   * position so seam vertices (duplicated in Three's primitives) move
   * together and no cracks appear.
   */
  U.deform = function (geo, fn) {
    const pos = geo.attributes.position;
    const cache = new Map();
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const key = v.x.toFixed(3) + '|' + v.y.toFixed(3) + '|' + v.z.toFixed(3);
      let r = cache.get(key);
      if (!r) {
        r = fn(v.clone());
        cache.set(key, r);
      }
      pos.setXYZ(i, r.x, r.y, r.z);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  };

  /* ---------- glow sprites ---------- */
  let glowTex = null;
  U.glowTexture = function () {
    if (glowTex) return glowTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.22, 'rgba(255,255,255,0.6)');
    grd.addColorStop(0.55, 'rgba(255,255,255,0.15)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    glowTex = new THREE.CanvasTexture(c);
    return glowTex;
  };

  /** Additive billboard halo used for lanterns, the sun, the moon… */
  U.glowSprite = function (color, size, opacity) {
    const m = new THREE.SpriteMaterial({
      map: U.glowTexture(),
      color,
      transparent: true,
      opacity: opacity === undefined ? 1 : opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const s = new THREE.Sprite(m);
    s.scale.set(size, size, 1);
    s.renderOrder = 5;
    return s;
  };

  /** Fade a sprite, hiding it completely at 0 so it costs no draw call. */
  U.setSpriteOpacity = function (sprite, o) {
    sprite.material.opacity = o;
    sprite.visible = o > 0.005;
  };

  /* ---------- maple leaf geometry ---------- */
  let leafGeo = null;
  /**
   * Five-lobed maple leaf built from a polar outline (tips / teeth / valleys)
   * + a short stem, triangulated by ShapeGeometry. Lies in the XY plane.
   */
  U.mapleLeafGeometry = function () {
    if (leafGeo) return leafGeo;
    // [angle in degrees from +Y (clockwise), radius]
    const outline = [
      [150, 0.2], [128, 0.42], [118, 0.36], [108, 0.58], [96, 0.38], [82, 0.3],
      [70, 0.66], [62, 0.6], [52, 0.86], [40, 0.5], [26, 0.34],
      [14, 0.72], [7, 0.68], [0, 1.0], [-7, 0.68], [-14, 0.72],
      [-26, 0.34], [-40, 0.5], [-52, 0.86], [-62, 0.6], [-70, 0.66],
      [-82, 0.3], [-96, 0.38], [-108, 0.58], [-118, 0.36], [-128, 0.42], [-150, 0.2],
    ];
    const shape = new THREE.Shape();
    const p = (a, r) => {
      const rad = (a * Math.PI) / 180;
      return [Math.sin(rad) * r, Math.cos(rad) * r];
    };
    // stem
    shape.moveTo(0.035, -0.2);
    shape.lineTo(0.035, -0.48);
    shape.lineTo(-0.035, -0.48);
    shape.lineTo(-0.035, -0.2);
    // walk the outline from the left-bottom around to the right-bottom
    for (let i = outline.length - 1; i >= 0; i--) {
      const q = p(outline[i][0], outline[i][1]);
      shape.lineTo(q[0], q[1]);
    }
    shape.closePath();
    leafGeo = new THREE.ShapeGeometry(shape);
    leafGeo.translate(0, -0.15, 0);
    leafGeo.scale(0.3, 0.3, 0.3);
    leafGeo.computeVertexNormals();
    return leafGeo;
  };

  U.LEAF_PALETTE = [0xe8321e, 0xf2551c, 0xff7f1e, 0xffaa2a, 0xc8183a, 0xdf3d12, 0xffc23d];

  TI.utils = U;
})(window.TI);
