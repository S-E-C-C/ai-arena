/* ==========================================================================
 * core.js — shared namespace + low-level helpers
 *   • math / easing / wrap helpers
 *   • colour helpers (palettes are plain [r,g,b] arrays → cheap to blend)
 *   • deterministic RNG + 1D value noise
 *   • Emitter   (tiny pub/sub used by managers → UI)
 *   • ObjectPool (generic, bounded, allocation-free after warm-up)
 *   • geometry  (segment / AABB test used by the lightning safety check)
 *
 * Every file registers itself on the global `SV` namespace so the project
 * runs from file:// without a bundler or ES-module CORS restrictions.
 * ========================================================================== */
(function () {
  'use strict';

  const SV = (window.SV = window.SV || {});

  /* ------------------------------------------------------------------ math */
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (a === b ? 0 : clamp((v - a) / (b - a), 0, 1));
  const smoothstep = (a, b, v) => {
    const t = invLerp(a, b, v);
    return t * t * (3 - 2 * t);
  };
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  /** Frame-rate independent exponential approach (lambda ≈ responsiveness in 1/s). */
  const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
  /** Move `cur` toward `target` by at most `maxDelta`. */
  const approach = (cur, target, maxDelta) =>
    cur < target ? Math.min(cur + maxDelta, target) : Math.max(cur - maxDelta, target);
  const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
  const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const chance = (p) => Math.random() < p;
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  /** Shortest signed distance on a ring of length `period` (wrap-around aware). */
  const wrapDelta = (d, period) => {
    d %= period;
    if (d > period * 0.5) d -= period;
    else if (d < -period * 0.5) d += period;
    return d;
  };
  /** Frame-rate independent random trigger: an event with `ratePerSec` during `dt`. */
  const perSecond = (ratePerSec, dt) => ratePerSec > 0 && Math.random() < 1 - Math.exp(-ratePerSec * dt);

  SV.math = {
    TAU, clamp, lerp, invLerp, smoothstep, easeInOutCubic, easeOutCubic,
    damp, approach, rand, randInt, chance, pick, wrapDelta, perSecond,
  };

  /* ---------------------------------------------------------------- colour */
  const hex = (h) => {
    const n = parseInt(h.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const mix = (a, b, t, out) => {
    out = out || [0, 0, 0];
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  };
  const scale = (c, f, out) => {
    out = out || [0, 0, 0];
    out[0] = Math.min(255, c[0] * f);
    out[1] = Math.min(255, c[1] * f);
    out[2] = Math.min(255, c[2] * f);
    return out;
  };
  /** Multiply blend of two colours (like Photoshop "multiply"). */
  const mul = (a, b, out) => {
    out = out || [0, 0, 0];
    out[0] = (a[0] * b[0]) / 255;
    out[1] = (a[1] * b[1]) / 255;
    out[2] = (a[2] * b[2]) / 255;
    return out;
  };
  const rgb = (c) => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
  const rgba = (c, a) =>
    'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (a < 0 ? 0 : a > 1 ? 1 : a).toFixed(3) + ')';

  SV.color = { hex, mix, scale, mul, rgb, rgba };

  /* ------------------------------------------------------------ RNG/noise */
  /** Small, fast seeded PRNG (deterministic scenery layout). */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const NOISE = new Float32Array(512);
  (function () {
    const r = mulberry32(90210);
    for (let i = 0; i < 512; i++) NOISE[i] = r() * 2 - 1;
  })();
  /** Smooth 1D value noise in [-1, 1]. */
  function noise1(x) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const a = NOISE[i & 511];
    const b = NOISE[(i + 1) & 511];
    return a + (b - a) * u;
  }
  /** Two-octave fractal noise in roughly [-1, 1]. */
  const fbm1 = (x) => noise1(x) * 0.66 + noise1(x * 2.13 + 17.7) * 0.34;

  SV.rng = { mulberry32 };
  SV.noise1 = noise1;
  SV.fbm1 = fbm1;

  /* --------------------------------------------------------------- Emitter */
  class Emitter {
    constructor() {
      this._handlers = Object.create(null);
    }
    on(evt, fn) {
      (this._handlers[evt] || (this._handlers[evt] = [])).push(fn);
      return () => this.off(evt, fn);
    }
    off(evt, fn) {
      const l = this._handlers[evt];
      if (!l) return;
      const i = l.indexOf(fn);
      if (i >= 0) l.splice(i, 1);
    }
    emit(evt, data) {
      const l = this._handlers[evt];
      if (!l) return;
      for (let i = 0; i < l.length; i++) l[i](data);
    }
  }
  SV.Emitter = Emitter;

  /* ------------------------------------------------------------ ObjectPool */
  /**
   * ObjectPool — generic, bounded object recycler.
   *  • `factory()` is only called when the free-list is empty (lazy growth).
   *  • `max` caps the number of objects that can EVER exist → hard memory ceiling.
   *    When exhausted `acquire()` returns null and the caller simply skips the spawn
   *    (graceful degradation instead of unbounded allocation).
   *  • Objects are recycled LIFO (cache-warm) and never handed to the GC,
   *    so a 30-minute session produces no allocation churn from particles.
   */
  class ObjectPool {
    constructor(factory, opts) {
      opts = opts || {};
      this.factory = factory;
      this.resetFn = opts.reset || null;
      this.max = opts.max || Infinity;
      this.free = [];
      this.created = 0;
      this.totalAcquired = 0;
      this.totalReleased = 0;
      this.misses = 0; // acquire() calls refused because the pool hit `max`
      this.prewarm(opts.initial || 0);
    }
    prewarm(n) {
      while (this.created < this.max && this.free.length < n) {
        this.free.push(this.factory());
        this.created++;
      }
    }
    acquire() {
      let o;
      if (this.free.length > 0) o = this.free.pop();
      else if (this.created < this.max) {
        o = this.factory();
        this.created++;
      } else {
        this.misses++;
        return null;
      }
      this.totalAcquired++;
      return o;
    }
    release(o) {
      if (this.resetFn) this.resetFn(o);
      this.free.push(o);
      this.totalReleased++;
    }
    get inUse() {
      return this.created - this.free.length;
    }
    get available() {
      return this.free.length;
    }
  }
  SV.ObjectPool = ObjectPool;

  /* -------------------------------------------------------------- geometry */
  // Liang–Barsky segment/AABB clipping (allocation free).
  let _t0 = 0;
  let _t1 = 1;
  function clipTest(p, q) {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > _t1) return false;
      if (r > _t0) _t0 = r;
    } else {
      if (r < _t0) return false;
      if (r < _t1) _t1 = r;
    }
    return true;
  }
  /** True when segment (x1,y1)-(x2,y2) touches rectangle [rx0,rx1]×[ry0,ry1]. */
  function segmentHitsRect(x1, y1, x2, y2, rx0, ry0, rx1, ry1) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    _t0 = 0;
    _t1 = 1;
    return (
      clipTest(-dx, x1 - rx0) && clipTest(dx, rx1 - x1) && clipTest(-dy, y1 - ry0) && clipTest(dy, ry1 - y1)
    );
  }
  SV.geom = { segmentHitsRect };

  /* ------------------------------------------------------------- graphics */
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }
  /** Pre-rendered radial "soft dot" sprite (used by dust, mist, glow particles). */
  function softDot(size, rgbStr, mid) {
    const c = makeCanvas(size, size);
    const g = c.getContext('2d');
    const r = size / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(' + rgbStr + ',1)');
    grd.addColorStop(mid || 0.4, 'rgba(' + rgbStr + ',0.5)');
    grd.addColorStop(1, 'rgba(' + rgbStr + ',0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }
  /** Rounded rectangle path (fallback for browsers without ctx.roundRect). */
  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  SV.gfx = { makeCanvas, softDot, roundRectPath };
})();
