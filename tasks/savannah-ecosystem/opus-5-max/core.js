/* =====================================================================
 * core.js — Foundation layer for the Savannah Ecosystem
 * ---------------------------------------------------------------------
 * Contains zero-dependency building blocks shared by every other module:
 *   - math / random / easing helpers
 *   - deterministic value noise (terrain, clouds, grass scatter)
 *   - colour parsing, blending and a "grade" cache (season+weather tint)
 *   - ObjectPool          -> generic recycling container (hard memory cap)
 *   - ParticleSystem      -> pooled particle store with O(1) removal
 *   - LayerCache          -> throttled offscreen canvas for static art
 *   - PerfMonitor         -> frame timing + adaptive quality controller
 *
 * Loaded as a classic script (no ES modules) so that index.html can be
 * opened straight from the filesystem (file://) without a dev server.
 * ===================================================================== */
(function (global) {
  'use strict';

  const SAV = (global.SAV = global.SAV || {});

  /* ------------------------------------------------------------------ *
   * 1. Math & random
   * ------------------------------------------------------------------ */
  const TAU = Math.PI * 2;
  const PI = Math.PI;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
  const saturate = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smoothstep = (t) => { t = saturate(t); return t * t * (3 - 2 * t); };
  const smootherstep = (t) => { t = saturate(t); return t * t * t * (t * (t * 6 - 15) + 10); };
  const easeOutCubic = (t) => 1 - Math.pow(1 - saturate(t), 3);
  const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(PI * saturate(t));

  const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const randSign = () => (Math.random() < 0.5 ? -1 : 1);
  const chance = (p) => Math.random() < p;
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  /** Frame-rate independent exponential smoothing towards a target. */
  const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

  /** Signed shortest delta from a->b on a torus of width w (seamless wrap). */
  function wrapDelta(a, b, w) {
    let d = b - a;
    const h = w * 0.5;
    if (d > h) d -= w;
    else if (d < -h) d += w;
    return d;
  }

  /* ------------------------------------------------------------------ *
   * 2. Deterministic noise
   *    Integer hash -> smooth 1D value noise -> fbm. Because the noise is
   *    defined over an infinite domain we can scroll parallax layers by
   *    simply offsetting the sample coordinate: no seams, no wrapping.
   * ------------------------------------------------------------------ */
  function ihash(n) {
    n = (n << 13) ^ n;
    return ((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 0x7fffffff;
  }
  function hash2(x, y) { return ihash((x | 0) * 374761393 + (y | 0) * 668265263); }

  function noise1(x, seed) {
    seed = seed || 0;
    const i = Math.floor(x);
    const f = x - i;
    const a = ihash(i + seed * 7919);
    const b = ihash(i + 1 + seed * 7919);
    return lerp(a, b, smoothstep(f));
  }
  function fbm1(x, octaves, seed) {
    let amp = 0.5, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < (octaves || 4); o++) {
      sum += noise1(x * freq, (seed || 0) + o) * amp;
      norm += amp;
      amp *= 0.5; freq *= 2.03;
    }
    return sum / norm;
  }

  /** Tiny seeded PRNG for reproducible per-object detail (spots, manes...). */
  class Rng {
    constructor(seed) { this.s = (seed | 0) || 12345; }
    next() { this.s = (this.s * 1664525 + 1013904223) & 0x7fffffff; return this.s / 0x7fffffff; }
    range(a, b) { return a + this.next() * (b - a); }
    int(a, b) { return Math.floor(this.range(a, b + 1)); }
    sign() { return this.next() < 0.5 ? -1 : 1; }
    chance(p) { return this.next() < p; }
  }

  /* ------------------------------------------------------------------ *
   * 3. Colour utilities
   * ------------------------------------------------------------------ */
  const _parseCache = new Map();
  function parseColor(c) {
    if (Array.isArray(c)) return c;
    let v = _parseCache.get(c);
    if (v) return v;
    let r = 0, g = 0, b = 0;
    if (c[0] === '#') {
      if (c.length === 4) {
        r = parseInt(c[1] + c[1], 16); g = parseInt(c[2] + c[2], 16); b = parseInt(c[3] + c[3], 16);
      } else {
        r = parseInt(c.slice(1, 3), 16); g = parseInt(c.slice(3, 5), 16); b = parseInt(c.slice(5, 7), 16);
      }
    } else {
      const m = c.match(/(\d+(\.\d+)?)/g);
      if (m) { r = +m[0]; g = +m[1]; b = +m[2]; }
    }
    v = [r, g, b];
    _parseCache.set(c, v);
    return v;
  }

  const _s = [0, 0, 0];
  function mixRGB(c1, c2, t, out) {
    const a = parseColor(c1), b = parseColor(c2);
    out = out || _s;
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }
  const rgbStr = (c) => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
  const rgbaStr = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';
  function mixStr(c1, c2, t) { return rgbStr(mixRGB(c1, c2, t)); }
  function shadeStr(c, f, a) {
    const k = parseColor(c);
    const r = clamp(k[0] * f, 0, 255), g = clamp(k[1] * f, 0, 255), b = clamp(k[2] * f, 0, 255);
    return a === undefined ? 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')'
      : 'rgba(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ',' + a + ')';
  }
  /** Perceptual-ish luminance, used to decide label contrast. */
  const luma = (c) => { const k = parseColor(c); return (0.299 * k[0] + 0.587 * k[1] + 0.114 * k[2]) / 255; };

  /**
   * Grade — a cached "colour grading" stage.
   * Every sprite colour in the scene is pushed through the same tint +
   * exposure transform so that animals, grass and props all belong to the
   * same weather. Results are memoised per source colour and only flushed
   * when the (quantised) grading parameters actually change, which keeps
   * the per-frame cost at ~zero even with hundreds of lookups.
   */
  class Grade {
    constructor() {
      this.tint = [140, 150, 170];
      this.amount = 0;      // 0..1 how much tint
      this.exposure = 1;    // multiplier
      this.desat = 0;       // 0..1 pull toward luminance
      this._cache = new Map();
      this._key = '';
    }
    set(tint, amount, exposure, desat) {
      this.tint = parseColor(tint);
      this.amount = amount; this.exposure = exposure; this.desat = desat;
      // Quantise so smooth transitions don't thrash the cache every frame.
      const k = ((amount * 48) | 0) + '|' + ((exposure * 48) | 0) + '|' + ((desat * 24) | 0) +
        '|' + (this.tint[0] | 0) + ',' + (this.tint[1] | 0) + ',' + (this.tint[2] | 0);
      if (k !== this._key) { this._key = k; this._cache.clear(); }
    }
    /** Grade a colour, returning a css string (memoised). */
    css(color, extraShade) {
      const key = extraShade === undefined ? color : color + '@' + ((extraShade * 32) | 0);
      let out = this._cache.get(key);
      if (out !== undefined) return out;
      const c = parseColor(color);
      let r = c[0], g = c[1], b = c[2];
      if (this.desat > 0) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lerp(r, l, this.desat); g = lerp(g, l, this.desat); b = lerp(b, l, this.desat);
      }
      const t = this.tint, a = this.amount;
      r = lerp(r, t[0], a); g = lerp(g, t[1], a); b = lerp(b, t[2], a);
      const e = this.exposure * (extraShade === undefined ? 1 : extraShade);
      out = 'rgb(' + (clamp(r * e, 0, 255) | 0) + ',' + (clamp(g * e, 0, 255) | 0) + ',' + (clamp(b * e, 0, 255) | 0) + ')';
      if (this._cache.size > 900) this._cache.clear(); // safety valve
      this._cache.set(key, out);
      return out;
    }
    /** Graded colour with alpha (not cached — alpha varies continuously). */
    rgba(color, alpha, extraShade) {
      const s = this.css(color, extraShade);
      return s.replace('rgb(', 'rgba(').replace(')', ',' + alpha + ')');
    }
  }

  /**
   * PaletteBlender — blends two keyed palettes (dry <-> wet) into a live
   * palette of rgb arrays + css strings, allocation-free after construction.
   */
  class PaletteBlender {
    constructor(a, b) {
      this.keys = Object.keys(a);
      this.a = {}; this.b = {}; this.rgb = {}; this.css = {};
      for (const k of this.keys) {
        this.a[k] = parseColor(a[k]);
        this.b[k] = parseColor(b[k] !== undefined ? b[k] : a[k]);
        this.rgb[k] = [0, 0, 0];
        this.css[k] = '#000';
      }
    }
    blend(t) {
      for (let i = 0; i < this.keys.length; i++) {
        const k = this.keys[i], A = this.a[k], B = this.b[k], o = this.rgb[k];
        o[0] = A[0] + (B[0] - A[0]) * t;
        o[1] = A[1] + (B[1] - A[1]) * t;
        o[2] = A[2] + (B[2] - A[2]) * t;
        this.css[k] = rgbStr(o);
      }
      return this;
    }
  }

  /* ------------------------------------------------------------------ *
   * 4. ObjectPool
   *    Recycles objects to keep the GC quiet during long sessions.
   *    `max` is a HARD allocation ceiling: once `created` hits it the pool
   *    refuses new objects (returns null) instead of growing without bound,
   *    which is what keeps a 30+ minute run flat on memory.
   * ------------------------------------------------------------------ */
  class ObjectPool {
    constructor(factory, reset, opts) {
      opts = opts || {};
      this._factory = factory;
      this._reset = reset || null;
      this._free = [];
      this.name = opts.name || 'pool';
      this.max = opts.max || 100000;
      this.created = 0;   // high-water mark of allocations
      this.inUse = 0;
      this.reused = 0;    // how many obtains were served from the free list
      this.denied = 0;    // how many obtains hit the ceiling
      const n = opts.initial || 0;
      for (let i = 0; i < n; i++) this._free.push(this._make());
    }
    _make() { this.created++; return this._factory(); }
    obtain() {
      let o;
      if (this._free.length) { o = this._free.pop(); this.reused++; }
      else if (this.created < this.max) { o = this._make(); }
      else { this.denied++; return null; }
      this.inUse++;
      return o;
    }
    release(o) {
      if (!o) return;
      if (this._reset) this._reset(o);
      this.inUse--;
      this._free.push(o);
    }
    /** Hand a chunk of the free list back to the GC (called when idle). */
    trim(keep) {
      if (this._free.length > keep) {
        const removed = this._free.length - keep;
        this._free.length = keep;
        this.created -= removed;      // allow re-allocation later
      }
    }
    get freeCount() { return this._free.length; }
    get reuseRate() { const n = this.reused + (this.created - this._free.length); return n ? this.reused / (this.reused + this.created) : 0; }
  }

  /* ------------------------------------------------------------------ *
   * 5. Particles
   * ------------------------------------------------------------------ */
  /** Particle kinds (ints keep the hot loop branch-friendly). */
  const PK = {
    RAIN: 1, SPLASH: 2, RIPPLE: 3, SNOW: 4, DUST: 5, LEAF: 6,
    SPARK: 7, MIST: 8, POLLEN: 9, WATER: 10, FLAKE_BIG: 11, EMBER: 12,
  };

  /** A flat, monomorphic particle record — pooled, never re-allocated. */
  class Particle {
    constructor() { Particle.reset(this); }
    static reset(p) {
      p.kind = 0;
      p.x = 0; p.y = 0; p.z = 0.5;       // z = depth (parallax / scale)
      p.vx = 0; p.vy = 0;
      p.ax = 0; p.ay = 0;
      p.size = 1; p.len = 1;
      p.life = 0; p.maxLife = 1;
      p.alpha = 1; p.fade = 1;
      p.rot = 0; p.vrot = 0;
      p.phase = 0; p.freq = 1; p.amp = 0;
      p.drag = 0; p.grav = 0;
      p.groundY = 0;
      p.colorIdx = 0;
      p.retire = 0;     // >0 => weather changed, particle is fading out
      p.flags = 0;
      return p;
    }
  }

  /**
   * ParticleSystem — thin owner of an ObjectPool + a dense active array.
   * Removal is swap-with-last ("swap-remove") so updating N particles and
   * killing arbitrary ones stays O(N) with no array shifting.
   */
  class ParticleSystem {
    constructor(opts) {
      opts = opts || {};
      this.pool = new ObjectPool(() => new Particle(), Particle.reset, {
        initial: opts.initial || 128,
        max: opts.max || 6000,
        name: opts.name || 'particles',
      });
      this.active = [];
      this.softMax = opts.softMax || 1200; // runtime budget (quality-scaled)
    }
    get count() { return this.active.length; }
    spawn() {
      if (this.active.length >= this.softMax) return null;
      const p = this.pool.obtain();
      if (!p) return null;
      this.active.push(p);
      return p;
    }
    killAt(i) {
      const arr = this.active;
      const p = arr[i];
      const last = arr.pop();
      if (i < arr.length) arr[i] = last;
      this.pool.release(p);
    }
    /** Soft cleanup used on weather change: particles fade then recycle. */
    retireAll(seconds) {
      const arr = this.active;
      for (let i = 0; i < arr.length; i++) if (arr[i].retire <= 0) arr[i].retire = seconds || 0.8;
    }
    /** Hard cleanup — every particle returns to the pool immediately. */
    clear() {
      const arr = this.active;
      for (let i = arr.length - 1; i >= 0; i--) this.pool.release(arr[i]);
      arr.length = 0;
    }
    stats() {
      const p = this.pool;
      return { active: this.active.length, free: p.freeCount, created: p.created, denied: p.denied, soft: this.softMax };
    }
  }

  /* ------------------------------------------------------------------ *
   * 6. LayerCache — offscreen canvas with dirty flag + redraw throttle.
   *    Static art (mountain silhouettes, ground speckle) is expensive to
   *    path every frame but only changes when the palette shifts, so we
   *    re-bake at most every `minInterval` ms while a transition runs.
   * ------------------------------------------------------------------ */
  class LayerCache {
    constructor(name) {
      this.name = name;
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d');
      this.w = 0; this.h = 0;
      this.dirty = true;
      this._last = -1e9;
      this.bakes = 0;
    }
    resize(w, h, dpr) {
      w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
      const pw = Math.ceil(w * dpr), ph = Math.ceil(h * dpr);
      if (this.canvas.width !== pw || this.canvas.height !== ph) {
        this.canvas.width = pw; this.canvas.height = ph;
        this.dirty = true;
      }
      this.w = w; this.h = h; this.dpr = dpr;
      return this;
    }
    /** Re-bake if dirty and enough time has passed; then blit. */
    draw(ctx, now, minInterval, bakeFn) {
      if (this.dirty && now - this._last >= (minInterval || 0)) {
        const c = this.ctx;
        c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        c.clearRect(0, 0, this.w, this.h);
        bakeFn(c, this.w, this.h);
        this.dirty = false;
        this._last = now;
        this.bakes++;
      }
      ctx.drawImage(this.canvas, 0, 0, this.w, this.h);
    }
  }

  /* ------------------------------------------------------------------ *
   * 7. PerfMonitor + adaptive quality
   * ------------------------------------------------------------------ */
  class PerfMonitor {
    constructor() {
      this.samples = new Float32Array(90);
      this.idx = 0; this.filled = 0;
      this.avgMs = 16.7; this.fps = 60;
      this.quality = 1;          // 0.4 .. 1 — scales particle budgets & detail
      this._cool = 0;
      this.worstMs = 0;
      this.history = new Float32Array(64); // for the debug graph
      this.hIdx = 0;
      this._acc = 0; this._accN = 0;
    }
    frame(dtMs) {
      this.samples[this.idx] = dtMs;
      this.idx = (this.idx + 1) % this.samples.length;
      this.filled = Math.min(this.filled + 1, this.samples.length);
      let s = 0, w = 0;
      for (let i = 0; i < this.filled; i++) { s += this.samples[i]; if (this.samples[i] > w) w = this.samples[i]; }
      this.avgMs = s / this.filled;
      this.worstMs = w;
      this.fps = 1000 / Math.max(1e-3, this.avgMs);

      this._acc += dtMs; this._accN++;
      if (this._accN >= 6) { // ~10Hz graph
        this.history[this.hIdx] = this._acc / this._accN;
        this.hIdx = (this.hIdx + 1) % this.history.length;
        this._acc = 0; this._accN = 0;
      }

      // Adaptive quality: nudge the budget until frames land in the sweet spot.
      this._cool -= dtMs;
      if (this._cool <= 0 && this.filled >= 30) {
        this._cool = 500;
        if (this.avgMs > 21.5) this.quality = clamp(this.quality - 0.09, 0.4, 1);
        else if (this.avgMs < 14.5) this.quality = clamp(this.quality + 0.05, 0.4, 1);
      }
      return this;
    }
  }

  /* ------------------------------------------------------------------ *
   * 8. Small canvas drawing helpers shared by every renderer
   * ------------------------------------------------------------------ */
  function ellipse(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, TAU);
  }
  function fillEllipse(ctx, x, y, rx, ry, rot) { ellipse(ctx, x, y, rx, ry, rot); ctx.fill(); }
  function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, r), 0, TAU); }
  function fillCircle(ctx, x, y, r) { circle(ctx, x, y, r); ctx.fill(); }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  /** Two-segment limb (thigh + shank) with rounded joints. */
  function limb(ctx, x, y, l1, l2, a1, a2, w, color, hoof) {
    const kx = x + Math.sin(a1) * l1, ky = y + Math.cos(a1) * l1;
    const fx = kx + Math.sin(a2) * l2, fy = ky + Math.cos(a2) * l2;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(kx, ky); ctx.stroke();
    ctx.lineWidth = w * 0.78;
    ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
    if (hoof) { ctx.fillStyle = hoof; fillEllipse(ctx, fx, fy, w * 0.62, w * 0.42); }
    return { x: fx, y: fy, kx, ky };
  }

  /* ------------------------------------------------------------------ *
   * Exports
   * ------------------------------------------------------------------ */
  Object.assign(SAV, {
    TAU, PI,
    clamp, lerp, invLerp, saturate, smoothstep, smootherstep,
    easeOutCubic, easeInOutSine,
    rand, randInt, randSign, chance, pick, approach, wrapDelta,
    ihash, hash2, noise1, fbm1, Rng,
    parseColor, mixRGB, rgbStr, rgbaStr, mixStr, shadeStr, luma,
    Grade, PaletteBlender,
    ObjectPool, Particle, ParticleSystem, PK,
    LayerCache, PerfMonitor,
    ellipse, fillEllipse, circle, fillCircle, roundRect, limb,
  });
})(window);
