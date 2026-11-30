/* =============================================================================
 * utils.js — shared helpers: math, deterministic RNG, toon material factory,
 *            procedurally generated canvas textures, colour palettes.
 *
 * Everything here is created ONCE at boot. No texture / geometry / material is
 * ever allocated inside the animation loop (see README "Performance").
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD || (global.LD = {});
  const TAU = Math.PI * 2;

  /* ---------------------------------------------------------------- math --- */
  const M = {
    TAU,
    clamp(v, a, b) { return v < a ? a : (v > b ? b : v); },
    lerp(a, b, t) { return a + (b - a) * t; },
    /** Hermite smoothstep between two edges (used by every transition curve). */
    smoothstep(e0, e1, x) {
      const t = M.clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
      return t * t * (3 - 2 * t);
    },
    /** Frame-rate independent exponential approach: result is dt-stable. */
    damp(current, target, lambda, dt) {
      return M.lerp(current, target, 1 - Math.exp(-lambda * dt));
    },
    /** Shortest distance on a looping axis of given length. */
    cycleDist(a, b, len) {
      const d = Math.abs(a - b) % len;
      return Math.min(d, len - d);
    },
    mod(a, n) { return ((a % n) + n) % n; }
  };
  LD.M = M;

  /** Deterministic xorshift RNG so the island looks identical on every reload. */
  LD.rng = function rng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  };

  /* ------------------------------------------------------------- palettes --- */
  /* Seasonal colour sets. Index order is always [spring, summer, autumn, winter]
     so a weight vector from the SeasonController can blend them directly.    */
  LD.Palette = {
    grass:    [0x8ed24f, 0x62bb35, 0xc39b3c, 0xe9f3ff],
    grassDark:[0x5fa33a, 0x3f8c28, 0x8f6a24, 0xc3d6ef],
    foliage:  [0xf7b6d2, 0x3f9b42, 0xe3761f, 0xdfe9fa],
    foliage2: [0xa8e06a, 0x2f8238, 0xc0392b, 0xbfd0e6],
    cliff:    [0x9a7f63, 0xa98a67, 0x97765a, 0xa9a6b4],
    water:    [0x4fb8d8, 0x3fc6e8, 0x3f93b8, 0x8fd6e8],
    sand:     [0xdcc79a, 0xe8d6a4, 0xcbab7c, 0xe4ecf6],
    roof:     [0x9c4a4a, 0xa8503f, 0x8e4238, 0xd8e3f2]
  };

  /** Blend a palette entry with a 4-component season weight vector. */
  const _c = { a: null, b: null };
  LD.blendPalette = function (THREE, key, weights, out) {
    const set = LD.Palette[key];
    if (!_c.a) { _c.a = new THREE.Color(); _c.b = new THREE.Color(); }
    out = out || _c.b;
    out.setRGB(0, 0, 0);
    for (let i = 0; i < 4; i++) {
      const w = weights[i];
      if (w <= 0) continue;
      _c.a.setHex(set[i]);
      out.r += _c.a.r * w; out.g += _c.a.g * w; out.b += _c.a.b * w;
    }
    return out;
  };

  /* ------------------------------------------------- toon gradient / mats --- */
  let _gradient3 = null, _gradient5 = null;

  /**
   * Build the gradientMap that gives MeshToonMaterial its hard shading bands.
   * A 1-D DataTexture with NearestFilter = N discrete light steps.
   */
  LD.toonGradient = function (THREE, steps) {
    const n = steps || 4;
    const data = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      // Slightly lifted dark end keeps shadows colourful instead of muddy.
      const v = Math.round(255 * (0.32 + 0.68 * (i / (n - 1))));
      data[i * 4 + 0] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  };

  LD.gradients = function (THREE) {
    if (!_gradient3) {
      _gradient3 = LD.toonGradient(THREE, 3);
      _gradient5 = LD.toonGradient(THREE, 5);
    }
    return { hard: _gradient3, soft: _gradient5 };
  };

  /** MeshToonMaterial factory (the project's default cartoon surface). */
  LD.toon = function (THREE, color, opts) {
    opts = opts || {};
    const g = LD.gradients(THREE);
    const mat = new THREE.MeshToonMaterial({
      color: color,
      gradientMap: opts.soft ? g.soft : g.hard,
      transparent: !!opts.transparent,
      opacity: opts.opacity === undefined ? 1 : opts.opacity,
      side: opts.side || THREE.FrontSide,
      flatShading: !!opts.flat,
      depthWrite: opts.depthWrite === undefined ? true : opts.depthWrite,
      emissive: opts.emissive === undefined ? 0x000000 : opts.emissive,
      emissiveIntensity: opts.emissiveIntensity === undefined ? 1 : opts.emissiveIntensity
    });
    if (opts.vertexColors) mat.vertexColors = true;
    return mat;
  };

  /** Unlit flat material (sun, moon, glows, emissive signage). */
  LD.flat = function (THREE, color, opts) {
    opts = opts || {};
    return new THREE.MeshBasicMaterial({
      color: color,
      transparent: !!opts.transparent,
      opacity: opts.opacity === undefined ? 1 : opts.opacity,
      side: opts.side || THREE.FrontSide,
      depthWrite: opts.depthWrite === undefined ? true : opts.depthWrite,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: opts.fog === undefined ? true : opts.fog
    });
  };

  /* ------------------------------------------------------ geometry tweaks --- */
  /**
   * Nudge vertices by deterministic noise to break CAD-perfect silhouettes.
   * Shared vertices move together (we operate on the indexed buffer) so the
   * mesh stays watertight — important for the island rock and grass cap.
   */
  LD.jitter = function (geo, amount, seed, axisMask) {
    const pos = geo.attributes.position;
    const r = LD.rng(seed || 7);
    const mask = axisMask || [1, 1, 1];
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) + (r() - 0.5) * amount * mask[0],
        pos.getY(i) + (r() - 0.5) * amount * mask[1],
        pos.getZ(i) + (r() - 0.5) * amount * mask[2]
      );
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  };

  /* ----------------------------------------------------- canvas textures --- */
  function canvas(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  }

  function finishTexture(THREE, c) {
    const t = new THREE.CanvasTexture(c);
    t.needsUpdate = true;
    return t;
  }

  const _texCache = {};
  function cached(key, build) {
    if (!_texCache[key]) _texCache[key] = build();
    return _texCache[key];
  }

  /** Soft round blob — snowflake cores, pollen, cloud mist, light glows. */
  LD.tex = {
    soft(THREE) {
      return cached('soft', function () {
        const s = 64, c = canvas(s), x = c.getContext('2d');
        const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        g.addColorStop(0.0, 'rgba(255,255,255,1)');
        g.addColorStop(0.35, 'rgba(255,255,255,0.85)');
        g.addColorStop(1.0, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, s, s);
        return finishTexture(THREE, c);
      });
    },
    /** Six-armed cartoon snowflake. */
    snow(THREE) {
      return cached('snow', function () {
        const s = 64, c = canvas(s), x = c.getContext('2d');
        const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.45, 'rgba(236,246,255,0.45)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, s, s);
        x.strokeStyle = 'rgba(255,255,255,0.95)';
        x.lineWidth = 2.4; x.lineCap = 'round';
        x.translate(s / 2, s / 2);
        for (let i = 0; i < 6; i++) {
          x.rotate(TAU / 6);
          x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -s * 0.36); x.stroke();
          x.beginPath(); x.moveTo(0, -s * 0.2); x.lineTo(s * 0.09, -s * 0.29); x.stroke();
          x.beginPath(); x.moveTo(0, -s * 0.2); x.lineTo(-s * 0.09, -s * 0.29); x.stroke();
        }
        return finishTexture(THREE, c);
      });
    },
    /**
     * Vertical streak for spring drizzle. The canvas is square because a
     * PointsMaterial sprite is always rendered square — the thin painted
     * streak is what makes the drop look elongated.
     */
    drop(THREE) {
      return cached('drop', function () {
        const s = 64, c = canvas(s), x = c.getContext('2d');
        const g = x.createLinearGradient(0, 0, 0, s);
        g.addColorStop(0, 'rgba(210,238,255,0)');
        g.addColorStop(0.45, 'rgba(228,247,255,0.9)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g;
        x.fillRect(s * 0.44, s * 0.05, s * 0.12, s * 0.9);
        return finishTexture(THREE, c);
      });
    },
    /** Maple-leaf silhouette (alpha only — colour comes from instanceColor). */
    leaf(THREE) {
      return cached('leaf', function () {
        const s = 64, c = canvas(s), x = c.getContext('2d');
        x.translate(s / 2, s / 2);
        x.fillStyle = '#ffffff';
        x.beginPath();
        // Five-lobed maple outline drawn with polar spikes.
        const lobes = 5;
        for (let i = 0; i <= 120; i++) {
          const a = (i / 120) * TAU - Math.PI / 2;
          const spike = Math.pow(Math.abs(Math.cos(a * lobes / 2)), 0.65);
          const r = s * (0.16 + 0.26 * spike);
          const px = Math.cos(a) * r, py = Math.sin(a) * r * 1.02;
          if (i === 0) x.moveTo(px, py); else x.lineTo(px, py);
        }
        x.closePath(); x.fill();
        // stem
        x.strokeStyle = '#ffffff'; x.lineWidth = s * 0.05;
        x.beginPath(); x.moveTo(0, s * 0.14); x.lineTo(0, s * 0.42); x.stroke();
        return finishTexture(THREE, c);
      });
    },
    /** Scrolling waterfall stripes. */
    fall(THREE) {
      return cached('fall', function () {
        const w = 64, h = 128, c = document.createElement('canvas');
        c.width = w; c.height = h;
        const x = c.getContext('2d');
        x.fillStyle = 'rgba(255,255,255,0.0)'; x.fillRect(0, 0, w, h);
        const r = LD.rng(31);
        for (let i = 0; i < 26; i++) {
          const px = r() * w, len = 18 + r() * 60, py = r() * h;
          const g = x.createLinearGradient(0, py, 0, py + len);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(0.5, 'rgba(240,252,255,0.75)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          x.fillStyle = g;
          x.fillRect(px, py, 2 + r() * 3, len);
        }
        const t = finishTexture(THREE, c);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
      });
    },
    /** Star sprite for the night sky. */
    star(THREE) {
      return cached('star', function () {
        const s = 32, c = canvas(s), x = c.getContext('2d');
        const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g; x.fillRect(0, 0, s, s);
        return finishTexture(THREE, c);
      });
    }
  };

  /* --------------------------------------------------------------- misc --- */
  /** Add a mesh with shadow flags in one call. */
  LD.mesh = function (THREE, geo, mat, opts) {
    const m = new THREE.Mesh(geo, mat);
    opts = opts || {};
    m.castShadow = opts.cast !== false;
    m.receiveShadow = opts.receive !== false;
    if (opts.pos) m.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
    if (opts.rot) m.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts.scale) {
      if (typeof opts.scale === 'number') m.scale.setScalar(opts.scale);
      else m.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    }
    return m;
  };

  /** Dispose a whole subtree (used only on teardown / context loss). */
  LD.disposeTree = function (root) {
    root.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(function (m) {
          for (const k in m) {
            const v = m[k];
            if (v && v.isTexture) v.dispose();
          }
          m.dispose();
        });
      }
    });
  };
})(window);
