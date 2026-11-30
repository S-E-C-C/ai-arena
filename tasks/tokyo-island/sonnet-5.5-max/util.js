/* ==========================================================================
 * util.js  –  shared helpers for the "Floating Tokyo Island" scene
 *
 *  - math helpers, seeded random, value noise
 *  - pure-JS procedural geometry ("Soup" = triangle soup) + GeometryBuilder
 *    that merges MANY primitives into ONE BufferGeometry with vertex colours
 *    (one draw call per material instead of hundreds)
 *  - canvas generated textures (halo, sun, moon, ripples, cloud-sea)
 *  - toon material factory (shared gradient ramp) + emissive/"reveal" shader tweak
 *
 *  All files are classic scripts (no ES modules) so index.html also works when
 *  opened directly from disk (file://).  Everything is exported on
 *  window.TokyoIsland.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;

  /* ------------------------------------------------------------------ math */
  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const saturate = (v) => clamp(v, 0, 1);
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const mod = (x, n) => ((x % n) + n) % n;
  /** Frame-rate independent exponential smoothing (critically damped feel). */
  const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
  /** Shortest signed difference between two angles (radians). */
  const angleDiff = (a, b) => mod(b - a + Math.PI, TAU) - Math.PI;

  /* ---------------------------------------------------------------- random */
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

  /** Small seeded RNG so the scenery is identical on every load. */
  class Random {
    constructor(seed) { this._f = mulberry32(seed || 1); }
    next() { return this._f(); }
    range(a, b) { return a + (b - a) * this._f(); }
    int(a, b) { return Math.floor(this.range(a, b + 1)); }
    pick(arr) { return arr[Math.floor(this._f() * arr.length) % arr.length]; }
    sign() { return this._f() < 0.5 ? -1 : 1; }
    /** Roughly N(0,1) (sum of four uniforms). */
    gauss() { return (this._f() + this._f() + this._f() + this._f() - 2) / 0.58; }
  }

  function hash2(ix, iy, seed) {
    let h = (ix * 374761393 + iy * 668265263 + (seed | 0) * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }
  function hash3(ix, iy, iz, seed) {
    let h = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ ((seed | 0) * 2654435761);
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    h = Math.imul(h ^ (h >>> 13), 3266489917);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }
  /** 2D value noise in [0,1]. */
  function vnoise(x, y, seed) {
    seed = seed || 0;
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
    return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
  }
  /** Fractal (3 octave) value noise in [0,1]. */
  function fbm(x, y, seed) {
    let s = 0, a = 0.5, f = 1;
    for (let i = 0; i < 3; i++) { s += a * vnoise(x * f, y * f, (seed || 0) + i * 17); f *= 2; a *= 0.5; }
    return s / 0.875;
  }

  /* ---------------------------------------------------------------- colour */
  function srgbToLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  /** 0xRRGGBB (sRGB) -> [r,g,b] in LINEAR space (what vertex colours / uniforms expect). */
  function hexToRGB(hex) {
    return [
      srgbToLinear(((hex >> 16) & 255) / 255),
      srgbToLinear(((hex >> 8) & 255) / 255),
      srgbToLinear((hex & 255) / 255)
    ];
  }
  /** numbers are sRGB hex, arrays are already linear. */
  function toRGB(c) { return typeof c === 'number' ? hexToRGB(c) : c; }
  function mixRGB(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function mixHex(a, b, t) { return mixRGB(hexToRGB(a), hexToRGB(b), t); }

  /* ====================================================================== *
   *  Procedural geometry (pure JS, independent from THREE's generators)
   * ====================================================================== */

  /** Triangle soup: flat arrays of positions and normals (3 vertices / triangle). */
  class Soup {
    constructor() { this.p = []; this.n = []; }
    get triCount() { return this.p.length / 9; }

    /**
     * Flat-shaded triangle.  `hint` (optional) is an approximate OUTWARD normal;
     * the winding is flipped when needed so the face is never back-face culled.
     */
    tri(a, b, c, hint) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
        const t = b; b = c; c = t; nx = -nx; ny = -ny; nz = -nz;
      }
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (l < 1e-12) return; // degenerate triangle (e.g. cone apex)
      nx /= l; ny /= l; nz /= l;
      this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    }
    /** Smooth triangle with per-vertex normals (winding follows the normals). */
    triN(a, b, c, na, nb, nc) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      if (fx * fx + fy * fy + fz * fz < 1e-18) return;
      const d = fx * (na[0] + nb[0] + nc[0]) + fy * (na[1] + nb[1] + nc[1]) + fz * (na[2] + nb[2] + nc[2]);
      if (d < 0) { const t = b; b = c; c = t; const tn = nb; nb = nc; nc = tn; }
      this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      this.n.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
    }
    /** Flat quad a-b-c-d (cyclic order). */
    quad(a, b, c, d, hint) { this.tri(a, b, c, hint); this.tri(a, c, d, hint); }

    /** Re-compute flat normals after vertices were moved. */
    refreshFlatNormals() {
      const p = this.p, n = this.n;
      for (let i = 0; i < p.length; i += 9) {
        const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
        const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= l; ny /= l; nz /= l;
        for (let k = 0; k < 3; k++) { n[i + k * 3] = nx; n[i + k * 3 + 1] = ny; n[i + k * 3 + 2] = nz; }
      }
      return this;
    }
    /**
     * Displace vertices with a position-hashed offset (shared vertices move together,
     * so no cracks appear) – gives rocks / foliage a hand-modelled, lumpy look.
     */
    jitter(amount, seed) {
      const p = this.p;
      seed = seed || 0;
      for (let i = 0; i < p.length; i += 3) {
        const kx = Math.round(p[i] * 500), ky = Math.round(p[i + 1] * 500), kz = Math.round(p[i + 2] * 500);
        p[i] += (hash3(kx, ky, kz, seed) - 0.5) * 2 * amount;
        p[i + 1] += (hash3(kx, ky, kz, seed + 11) - 0.5) * 2 * amount;
        p[i + 2] += (hash3(kx, ky, kz, seed + 23) - 0.5) * 2 * amount;
      }
      return this.refreshFlatNormals();
    }
  }

  const norm3 = (x, y, z) => { const l = Math.sqrt(x * x + y * y + z * z) || 1; return [x / l, y / l, z / l]; };

  /** Axis aligned box centred on the origin. */
  function boxSoup(sx, sy, sz) {
    const s = new Soup();
    const x = sx / 2, y = sy / 2, z = sz / 2;
    s.quad([x, -y, -z], [x, y, -z], [x, y, z], [x, -y, z], [1, 0, 0]);
    s.quad([-x, -y, z], [-x, y, z], [-x, y, -z], [-x, -y, -z], [-1, 0, 0]);
    s.quad([-x, y, -z], [-x, y, z], [x, y, z], [x, y, -z], [0, 1, 0]);
    s.quad([-x, -y, z], [-x, -y, -z], [x, -y, -z], [x, -y, z], [0, -1, 0]);
    s.quad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], [0, 0, 1]);
    s.quad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], [0, 0, -1]);
    return s;
  }

  /**
   * Frustum / cylinder / cone along +Y, base at y = 0 and top at y = h.
   * o.smooth -> smooth side normals, o.capBottom -> add bottom cap (top cap is automatic).
   */
  function frustumSoup(rb, rt, h, seg, o) {
    o = o || {};
    const s = new Soup();
    const slope = (rb - rt) / (h || 1e-6);
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * TAU, a1 = ((i + 1) / seg) * TAU, am = (a0 + a1) / 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const b0 = [rb * c0, 0, rb * s0], b1 = [rb * c1, 0, rb * s1];
      const t0 = [rt * c0, h, rt * s0], t1 = [rt * c1, h, rt * s1];
      if (o.smooth) {
        const n0 = norm3(c0, slope, s0), n1 = norm3(c1, slope, s1);
        s.triN(b0, b1, t1, n0, n1, n1);
        s.triN(b0, t1, t0, n0, n1, n0);
      } else {
        s.quad(b0, b1, t1, t0, [Math.cos(am), slope, Math.sin(am)]);
      }
      if (o.capTop !== false && rt > 1e-6) s.tri([0, h, 0], t0, t1, [0, 1, 0]);
      if (o.capBottom && rb > 1e-6) s.tri([0, 0, 0], b0, b1, [0, -1, 0]);
    }
    return s;
  }

  /** UV sphere, smooth normals unless o.flat. */
  function sphereSoup(r, ws, hs, o) {
    o = o || {};
    const s = new Soup();
    const grid = [];
    for (let iy = 0; iy <= hs; iy++) {
      const row = [];
      const phi = (iy / hs) * Math.PI;
      for (let ix = 0; ix <= ws; ix++) {
        const th = (ix / ws) * TAU;
        row.push([Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)]);
      }
      grid.push(row);
    }
    const P = (n) => [n[0] * r, n[1] * r, n[2] * r];
    for (let iy = 0; iy < hs; iy++) {
      for (let ix = 0; ix < ws; ix++) {
        const n00 = grid[iy][ix], n10 = grid[iy][ix + 1], n01 = grid[iy + 1][ix], n11 = grid[iy + 1][ix + 1];
        if (o.flat) {
          const hint = norm3(n00[0] + n11[0], n00[1] + n11[1], n00[2] + n11[2]);
          s.tri(P(n00), P(n01), P(n11), hint);
          s.tri(P(n00), P(n11), P(n10), hint);
        } else {
          s.triN(P(n00), P(n01), P(n11), n00, n01, n11);
          s.triN(P(n00), P(n11), P(n10), n00, n11, n10);
        }
      }
    }
    return s;
  }

  /** Icosphere (flat faces by default => low-poly look). */
  function icoSoup(r, detail, o) {
    o = o || {};
    const t = (1 + Math.sqrt(5)) / 2;
    let V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((v) => norm3(v[0], v[1], v[2]));
    let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (let d = 0; d < (detail || 0); d++) {
      const cache = {};
      const mid = (a, b) => {
        const key = a < b ? a + '_' + b : b + '_' + a;
        if (cache[key] !== undefined) return cache[key];
        const m = norm3(V[a][0] + V[b][0], V[a][1] + V[b][1], V[a][2] + V[b][2]);
        V.push(m);
        return (cache[key] = V.length - 1);
      };
      const NF = [];
      for (const f of F) {
        const a = mid(f[0], f[1]), b = mid(f[1], f[2]), c = mid(f[2], f[0]);
        NF.push([f[0], a, c], [f[1], b, a], [f[2], c, b], [a, b, c]);
      }
      F = NF;
    }
    const s = new Soup();
    const P = (n) => [n[0] * r, n[1] * r, n[2] * r];
    for (const f of F) {
      const a = V[f[0]], b = V[f[1]], c = V[f[2]];
      if (o.smooth) s.triN(P(a), P(b), P(c), a, b, c);
      else s.tri(P(a), P(b), P(c), norm3(a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]));
    }
    return s;
  }

  /**
   * Surface of revolution around Y.  `profile` is a list of [radius, y] listed from the
   * centre/apex outwards and DOWN so that the outward normal is (-dy, dr).
   * o.vertex(j,i,r,y,angle) may return [r', y'] to deform a vertex (noise etc.).
   */
  function latheSoup(profile, seg, o) {
    o = o || {};
    const s = new Soup();
    const J = profile.length;
    const grid = [];
    for (let j = 0; j < J; j++) {
      const row = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * TAU;
        let r = profile[j][0], y = profile[j][1];
        if (o.vertex) { const m = o.vertex(j, i, r, y, a); r = m[0]; y = m[1]; }
        row.push([r * Math.cos(a), y, r * Math.sin(a)]);
      }
      grid.push(row);
    }
    const sgn = o.flip ? -1 : 1;
    for (let j = 0; j < J - 1; j++) {
      const dr = profile[j + 1][0] - profile[j][0], dy = profile[j + 1][1] - profile[j][1];
      const nr = -dy * sgn, ny = dr * sgn;
      for (let i = 0; i < seg; i++) {
        const i2 = (i + 1) % seg;
        const am = ((i + 0.5) / seg) * TAU;
        const hint = [nr * Math.cos(am), ny, nr * Math.sin(am)];
        s.quad(grid[j][i], grid[j + 1][i], grid[j + 1][i2], grid[j][i2], hint);
      }
    }
    return s;
  }

  /* ====================================================================== *
   *  GeometryBuilder – merge many primitives into one BufferGeometry
   * ====================================================================== */
  const R3 = {
    mul(A, B) {
      return [
        A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
        A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
        A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]
      ];
    },
    rx(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; },
    ry(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; },
    rz(a) { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }
  };

  /**
   * Placement spec -> {m: 3x3 rotation (row major), s: [sx,sy,sz], t: [x,y,z]}.
   * Order: scale, then rotate (Ry*Rx*Rz), then translate.
   */
  function makeTransform(t) {
    t = t || {};
    const us = t.s === undefined ? 1 : t.s;
    const m = t.m || R3.mul(R3.ry(t.ry || 0), R3.mul(R3.rx(t.rx || 0), R3.rz(t.rz || 0)));
    return {
      m,
      s: [(t.sx === undefined ? 1 : t.sx) * us, (t.sy === undefined ? 1 : t.sy) * us, (t.sz === undefined ? 1 : t.sz) * us],
      t: [t.x || 0, t.y || 0, t.z || 0]
    };
  }

  /**
   * Rotation matrix (row-major 3x3) whose +Y axis points along `dir`.
   * Used to stand a primitive on a sloped surface or lay a beam between two points.
   */
  function basisFromDirection(dir) {
    const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
    const d = [dir[0] / l, dir[1] / l, dir[2] / l];
    const up = Math.abs(d[1]) > 0.98 ? [1, 0, 0] : [0, 1, 0];
    // right = normalize(up x d); fwd = right x d  =>  columns (right, d, fwd) form a proper rotation
    let r = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
    const rl = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]) || 1;
    r = [r[0] / rl, r[1] / rl, r[2] / rl];
    const f = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]];
    return [r[0], d[0], f[0], r[1], d[1], f[1], r[2], d[2], f[2]];
  }

  class GeometryBuilder {
    constructor(seed) {
      this.pos = []; this.nor = []; this.col = [];
      this.rng = new Random(seed || 1);
    }
    get triCount() { return this.pos.length / 9; }

    /**
     * Append a Soup.
     *  color : hex number | linear [r,g,b] | function(x,y,z,nx,ny,nz) -> hex | [r,g,b]
     *          (functions are evaluated per triangle centre, or per vertex with o.perVertex)
     *  t     : placement {x,y,z, rx,ry,rz, sx,sy,sz, s}
     *  o     : {tone: random per-face brightness variation, perVertex, clampY}
     */
    add(soup, color, t, o) {
      o = o || {};
      const T = makeTransform(t);
      const M = T.m, S = T.s, P = T.t;
      const isFn = typeof color === 'function';
      const fixed = isFn ? null : toRGB(color);
      const sp = soup.p, sn = soup.n;
      const nTri = sp.length / 9;
      const wp = new Array(9), wn = new Array(9);
      for (let f = 0; f < nTri; f++) {
        for (let k = 0; k < 3; k++) {
          const i = f * 9 + k * 3;
          const x = sp[i] * S[0], y = sp[i + 1] * S[1], z = sp[i + 2] * S[2];
          wp[k * 3] = M[0] * x + M[1] * y + M[2] * z + P[0];
          wp[k * 3 + 1] = M[3] * x + M[4] * y + M[5] * z + P[1];
          wp[k * 3 + 2] = M[6] * x + M[7] * y + M[8] * z + P[2];
          // normal matrix = R * S^-1 (inverse-transpose of R*S)
          const nx = sn[i] / S[0], ny = sn[i + 1] / S[1], nz = sn[i + 2] / S[2];
          let ox = M[0] * nx + M[1] * ny + M[2] * nz;
          let oy = M[3] * nx + M[4] * ny + M[5] * nz;
          let oz = M[6] * nx + M[7] * ny + M[8] * nz;
          const l = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
          wn[k * 3] = ox / l; wn[k * 3 + 1] = oy / l; wn[k * 3 + 2] = oz / l;
          if (o.clampY !== undefined && wp[k * 3 + 1] < o.clampY) wp[k * 3 + 1] = o.clampY;
        }
        // face colour
        let rgb = fixed;
        let c0, c1, c2;
        if (isFn) {
          if (o.perVertex) {
            c0 = toRGB(color(wp[0], wp[1], wp[2], wn[0], wn[1], wn[2]));
            c1 = toRGB(color(wp[3], wp[4], wp[5], wn[3], wn[4], wn[5]));
            c2 = toRGB(color(wp[6], wp[7], wp[8], wn[6], wn[7], wn[8]));
          } else {
            rgb = toRGB(color((wp[0] + wp[3] + wp[6]) / 3, (wp[1] + wp[4] + wp[7]) / 3, (wp[2] + wp[5] + wp[8]) / 3, wn[0], wn[1], wn[2]));
          }
        }
        const tone = o.tone ? 1 + (this.rng.next() - 0.5) * 2 * o.tone : 1;
        for (let k = 0; k < 3; k++) {
          const c = c0 ? (k === 0 ? c0 : k === 1 ? c1 : c2) : rgb;
          this.pos.push(wp[k * 3], wp[k * 3 + 1], wp[k * 3 + 2]);
          this.nor.push(wn[k * 3], wn[k * 3 + 1], wn[k * 3 + 2]);
          this.col.push(c[0] * tone, c[1] * tone, c[2] * tone);
        }
      }
      return this;
    }

    /** Box centred at t.x/y/z. */
    box(sx, sy, sz, color, t, o) { return this.add(boxSoup(sx, sy, sz), color, t, o); }
    /** Frustum/cylinder with its BASE centre at t.x/y/z. */
    cyl(rb, rt, h, seg, color, t, o) {
      return this.add(frustumSoup(rb, rt, h, seg, { smooth: !!(o && o.smooth), capBottom: !!(o && o.capBottom) }), color, t, o);
    }
    cone(r, h, seg, color, t, o) { return this.cyl(r, 0, h, seg, color, t, o); }
    /** Smooth UV sphere centred at t.x/y/z (use t.sx/sy/sz for ellipsoids). */
    sphere(r, color, t, o) { return this.add(sphereSoup(r, (o && o.ws) || 12, (o && o.hs) || 8, { flat: !!(o && o.flat) }), color, t, o); }
    /** Low-poly icosphere. */
    ico(r, detail, color, t, o) {
      const soup = icoSoup(r, detail, { smooth: !!(o && o.smooth) });
      if (o && o.jitter) soup.jitter(o.jitter * r, o.seed || 0);
      return this.add(soup, color, t, o);
    }
    /** Box-section beam from p0 to p1 (w x d cross-section). */
    beam(p0, p1, w, d, color, o) {
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-6) return this;
      const m = basisFromDirection([dx, dy, dz]);
      return this.add(boxSoup(w, len, d === undefined ? w : d), color,
        { m, x: (p0[0] + p1[0]) / 2, y: (p0[1] + p1[1]) / 2, z: (p0[2] + p1[2]) / 2 }, o);
    }
    lathe(profile, seg, color, t, o) { return this.add(latheSoup(profile, seg, o), color, t, o); }

    /** Convert to a THREE.BufferGeometry (position, normal, colour). */
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      return g;
    }
  }

  /* ====================================================================== *
   *  Textures (generated on a <canvas>, so no external image files needed)
   * ====================================================================== */
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function canvasTexture(canvas, srgb) {
    const tex = new THREE.CanvasTexture(canvas);
    if (srgb !== false) {
      if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
      else if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
    }
    tex.needsUpdate = true;
    return tex;
  }

  const _tex = {};
  const Tex = {
    /** Soft white radial glow – tinted by the sprite/point colour. */
    halo() {
      if (_tex.halo) return _tex.halo;
      const c = makeCanvas(128, 128), g = c.getContext('2d');
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.18, 'rgba(255,255,255,0.65)');
      grd.addColorStop(0.45, 'rgba(255,255,255,0.18)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
      return (_tex.halo = canvasTexture(c));
    },
    /** Round, slightly soft disc used for the cartoon sun. */
    sun() {
      if (_tex.sun) return _tex.sun;
      const c = makeCanvas(256, 256), g = c.getContext('2d');
      const grd = g.createRadialGradient(128, 128, 10, 128, 128, 100);
      grd.addColorStop(0, '#fffef0');
      grd.addColorStop(0.7, '#fff3b0');
      grd.addColorStop(1, '#ffd24a');
      g.fillStyle = grd;
      g.beginPath(); g.arc(128, 128, 100, 0, TAU); g.fill();
      g.lineWidth = 7; g.strokeStyle = 'rgba(255,170,40,0.9)';
      g.beginPath(); g.arc(128, 128, 97, 0, TAU); g.stroke();
      return (_tex.sun = canvasTexture(c));
    },
    /** Triangular sun rays (rotates slowly). */
    rays() {
      if (_tex.rays) return _tex.rays;
      const c = makeCanvas(256, 256), g = c.getContext('2d');
      g.translate(128, 128);
      const n = 16;
      for (let i = 0; i < n; i++) {
        g.save();
        g.rotate((i / n) * TAU);
        const long = i % 2 === 0;
        g.fillStyle = long ? 'rgba(255,214,90,0.95)' : 'rgba(255,190,70,0.75)';
        g.beginPath();
        g.moveTo(-9, -104);
        g.lineTo(0, long ? -126 : -117);
        g.lineTo(9, -104);
        g.closePath(); g.fill();
        g.restore();
      }
      return (_tex.rays = canvasTexture(c));
    },
    /** Moon disc with craters, painted in a soft cartoon style. */
    moon() {
      if (_tex.moon) return _tex.moon;
      const c = makeCanvas(256, 256), g = c.getContext('2d');
      const rng = new Random(77);
      const grd = g.createRadialGradient(108, 104, 8, 128, 128, 104);
      grd.addColorStop(0, '#fffef6');
      grd.addColorStop(0.75, '#f1f0e0');
      grd.addColorStop(1, '#d7dcf4');
      g.fillStyle = grd;
      g.beginPath(); g.arc(128, 128, 100, 0, TAU); g.fill();
      g.save();
      g.beginPath(); g.arc(128, 128, 100, 0, TAU); g.clip();
      // large "maria"
      g.fillStyle = 'rgba(160,170,205,0.28)';
      [[100, 98, 30], [150, 140, 26], [128, 70, 18], [96, 150, 16]].forEach((m) => { g.beginPath(); g.arc(m[0], m[1], m[2], 0, TAU); g.fill(); });
      // craters
      for (let i = 0; i < 16; i++) {
        const x = rng.range(46, 210), y = rng.range(46, 210), r = rng.range(5, 13);
        g.fillStyle = 'rgba(150,160,200,0.30)';
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.55)';
        g.beginPath(); g.arc(x - r * 0.25, y - r * 0.25, r * 0.55, 0, TAU); g.fill();
      }
      g.restore();
      g.lineWidth = 5; g.strokeStyle = 'rgba(190,200,240,0.8)';
      g.beginPath(); g.arc(128, 128, 98, 0, TAU); g.stroke();
      return (_tex.moon = canvasTexture(c));
    },
    /** Tileable water sparkle texture (white dashes on transparent). */
    ripples() {
      if (_tex.ripples) return _tex.ripples;
      const c = makeCanvas(256, 256), g = c.getContext('2d');
      const rng = new Random(5);
      g.fillStyle = '#9fdcf0'; g.fillRect(0, 0, 256, 256);
      g.lineCap = 'round';
      for (let i = 0; i < 46; i++) {
        const x = rng.range(0, 256), y = rng.range(0, 256), w = rng.range(10, 30);
        g.strokeStyle = 'rgba(255,255,255,' + rng.range(0.35, 0.9).toFixed(2) + ')';
        g.lineWidth = rng.range(1.5, 3.2);
        for (const ox of [-256, 0, 256]) {
          g.beginPath(); g.moveTo(x + ox - w / 2, y); g.lineTo(x + ox + w / 2, y); g.stroke();
        }
      }
      const tex = canvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return (_tex.ripples = tex);
    },
    /** Soft blotchy cloud texture that tiles over the big "sea of clouds" disc. */
    cloudSea() {
      if (_tex.cloudSea) return _tex.cloudSea;
      const S = 512;
      const c = makeCanvas(S, S), g = c.getContext('2d');
      const rng = new Random(2024);
      g.fillStyle = '#d6dde8'; g.fillRect(0, 0, S, S);
      for (let i = 0; i < 170; i++) {
        const x = rng.range(0, S), y = rng.range(0, S), r = rng.range(26, 90);
        const bright = rng.range(0.55, 1);
        for (const ox of [-S, 0, S]) {
          for (const oy of [-S, 0, S]) {
            const cx = x + ox, cy = y + oy;
            if (cx < -r || cx > S + r || cy < -r || cy > S + r) continue;
            const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
            grd.addColorStop(0, 'rgba(255,255,255,' + (0.5 * bright).toFixed(2) + ')');
            grd.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = grd; g.fillRect(cx - r, cy - r, r * 2, r * 2);
          }
        }
      }
      const tex = canvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return (_tex.cloudSea = tex);
    }
  };

  /* ====================================================================== *
   *  Materials
   * ====================================================================== */
  let _gradient = null;
  /**
   * Shared toon ramp.  16 texels span dot(N,L) = -1 .. 1 with NEAREST filtering.
   * The value is the fraction of the directional light that reaches the surface:
   *   dot < 0      -> 0     (shadow side: only ambient/hemisphere light remains)
   *   0 .. 0.25    -> 0.38  (terminator band)
   *   0.25 .. 0.62 -> 0.72  (mid tone)
   *   > 0.62       -> 1.0   (fully lit)
   */
  function getToonGradient() {
    if (_gradient) return _gradient;
    const v = [0, 0, 0, 0, 0, 0, 0, 0, 0.38, 0.38, 0.72, 0.72, 0.72, 1, 1, 1];
    const data = new Uint8Array(v.length * 4);
    v.forEach((x, i) => {
      const b = Math.round(x * 255);
      data[i * 4] = b; data[i * 4 + 1] = b; data[i * 4 + 2] = b; data[i * 4 + 3] = 255;
    });
    const tex = new THREE.DataTexture(data, v.length, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    _gradient = tex;
    return tex;
  }

  /** MeshToonMaterial with the shared ramp. */
  function toonMaterial(opts) {
    return new THREE.MeshToonMaterial(Object.assign({ gradientMap: getToonGradient() }, opts || {}));
  }

  /**
   * Make the emissive term follow the albedo (vertex colour) so a glowing building keeps
   * its stripes/colours at night instead of turning into a flat single-colour silhouette.
   * Optional `reveal`: {uReveal:{value}, uTime:{value}} -> the glow "climbs" the object
   * from bottom to top (used by the Tokyo Tower when the lights switch on) and shimmers.
   */
  function enableEmissiveFromAlbedo(material, reveal) {
    material.onBeforeCompile = function (shader) {
      let vs = shader.vertexShader, fs = shader.fragmentShader;
      let extra = '';
      if (reveal) {
        shader.uniforms.uReveal = reveal.uReveal;
        shader.uniforms.uTime = reveal.uTime;
        vs = 'varying float vRevealY;\n' + vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRevealY = position.y;');
        fs = 'varying float vRevealY;\nuniform float uReveal;\nuniform float uTime;\n' + fs;
        extra =
          '\n  float revealK = 1.0 - smoothstep(uReveal - 1.6, uReveal, vRevealY);' +
          '\n  float twinkle = 0.88 + 0.12 * sin(uTime * 5.0 - vRevealY * 2.3);' +
          '\n  totalEmissiveRadiance *= revealK * twinkle;';
      }
      fs = fs.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= diffuseColor.rgb;' + extra);
      shader.vertexShader = vs;
      shader.fragmentShader = fs;
    };
    material.customProgramCacheKey = function () { return reveal ? 'emissiveAlbedoReveal' : 'emissiveAlbedo'; };
    return material;
  }

  /**
   * GLSL helper shared by all custom ShaderMaterials: they output colours already encoded
   * to sRGB (built-in materials get this automatically from the renderer).
   */
  const GLSL_SRGB = [
    'vec3 toSRGB(vec3 c) {',
    '  c = clamp(c, 0.0, 1.0);',
    '  vec3 lo = c * 12.92;',
    '  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;',
    '  return mix(lo, hi, step(vec3(0.0031308), c));',
    '}'
  ].join('\n');

  /** Additive glow sprite (fake bloom) – opacity is animated by the owner. */
  function createHalo(color, size) {
    const mat = new THREE.SpriteMaterial({
      map: Tex.halo(), color: color, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    const s = new THREE.Sprite(mat);
    s.scale.set(size, size, 1);
    s.renderOrder = 6;
    s.visible = false;
    return s;
  }

  /** Dispose geometries / materials / textures below `root` (no leaks on teardown). */
  function disposeObject(root) {
    if (!root) return;
    root.traverse((o) => {
      if (o.geometry && o.geometry.dispose) o.geometry.dispose();
      const m = o.material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => { if (mm && mm.dispose) mm.dispose(); });
    });
  }

  Object.assign(NS, {
    TAU, DEG, clamp, lerp, saturate, smoothstep, mod, damp, angleDiff,
    Random, mulberry32, hash2, hash3, vnoise, fbm,
    srgbToLinear, hexToRGB, toRGB, mixRGB, mixHex,
    Soup, boxSoup, frustumSoup, sphereSoup, icoSoup, latheSoup, GeometryBuilder, norm3, basisFromDirection,
    makeCanvas, canvasTexture, Tex, GLSL_SRGB,
    getToonGradient, toonMaterial, enableEmissiveFromAlbedo, createHalo, disposeObject
  });
})(window.TokyoIsland = window.TokyoIsland || {});
