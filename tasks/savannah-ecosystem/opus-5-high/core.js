/* ============================================================================
 * core.js — Foundation layer
 * ----------------------------------------------------------------------------
 * Math helpers, deterministic PRNG, colour utilities and the generic
 * Object Pool used by every high-frequency system (particles, sparks, ripples).
 *
 * Everything hangs off a single global namespace (`SAV`) so the project runs
 * from `file://` without ES-module CORS problems.
 * ==========================================================================*/
(function (root) {
  'use strict';
  const SAV = root.SAV || (root.SAV = {});

  const TAU = Math.PI * 2;

  /* ------------------------------------------------------------------ math */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (t) => {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1));
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeInCubic = (t) => Math.pow(clamp(t, 0, 1), 3);

  /**
   * Frame-rate independent exponential smoothing.
   * Using exp(-rate*dt) instead of a naive `cur += (t-cur)*0.1` keeps the
   * animation identical at 30fps, 60fps or 144fps.
   */
  const approach = (cur, target, rate, dt) =>
    cur + (target - cur) * (1 - Math.exp(-rate * dt));

  /* ------------------------------------------------------- cylinder stage */
  /**
   * The savannah is a cylinder: world x lives in [0, W) and the right edge is
   * stitched to the left edge. These two helpers are the whole trick.
   *
   *  wrapX      — normalise a position onto the cylinder
   *  wrapDelta  — shortest signed distance between two positions on it, so
   *               "the acacia 80px ahead of me" still works when the seam is
   *               in between (and lightning/tornado distances stay honest for
   *               an animal that is currently straddling the seam).
   */
  function wrapX(x, W) {
    if (W <= 0) return x;
    x = x % W;
    return x < 0 ? x + W : x;
  }
  function wrapDelta(d, W) {
    if (W <= 0) return d;
    const h = W * 0.5;
    d = d % W;
    if (d > h) d -= W;
    else if (d < -h) d += W;
    return d;
  }

  /* ------------------------------------------------------------------ prng */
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

  /** Small seeded RNG wrapper — deterministic art (spots, mountains, trees). */
  class Rand {
    constructor(seed) {
      this.next = mulberry32(seed);
    }
    range(a, b) {
      return a + (b - a) * this.next();
    }
    int(a, b) {
      return Math.floor(this.range(a, b + 0.999999));
    }
    pick(arr) {
      return arr[Math.min(arr.length - 1, (this.next() * arr.length) | 0)];
    }
    sign() {
      return this.next() < 0.5 ? -1 : 1;
    }
    /** symmetric jitter around 0 */
    jit(a) {
      return (this.next() * 2 - 1) * a;
    }
  }

  /* ---------------------------------------------------------------- colour */
  // Colours live as plain 3-element arrays so they can be blended in place
  // (zero allocation inside the animation loop).
  const rgb = (c, a) =>
    a === undefined
      ? 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')'
      : 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';

  function mixInto(out, a, b, t) {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }
  function copyInto(out, a) {
    out[0] = a[0];
    out[1] = a[1];
    out[2] = a[2];
    return out;
  }
  function shadeInto(out, c, f) {
    out[0] = clamp(c[0] * f, 0, 255);
    out[1] = clamp(c[1] * f, 0, 255);
    out[2] = clamp(c[2] * f, 0, 255);
    return out;
  }
  function desatInto(out, c, amt) {
    const g = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    out[0] = c[0] + (g - c[0]) * amt;
    out[1] = c[1] + (g - c[1]) * amt;
    out[2] = c[2] + (g - c[2]) * amt;
    return out;
  }

  /* ------------------------------------------------------------ ObjectPool */
  /**
   * Generic fixed-capacity object pool.
   *
   * Design notes
   *  - The whole capacity is allocated up front, so after start-up the system
   *    performs **zero** allocations: no GC sawtooth during 30+ minute runs.
   *  - `active` is a dense array; recycling uses swap-with-last + pop so
   *    release is O(1) and never shifts memory.
   *  - When the pool is exhausted `acquire()` returns null (the caller simply
   *    skips spawning). This hard-caps memory and CPU: a storm can never
   *    snowball into a frame-rate collapse.
   */
  class Pool {
    constructor(factory, reset, capacity) {
      this.factory = factory;
      this.resetFn = reset;
      this.capacity = capacity;
      this.free = new Array(capacity);
      this.active = [];
      for (let i = 0; i < capacity; i++) this.free[i] = factory();
      this.freeCount = capacity;
      this.totalAcquired = 0;
      this.exhaustedCount = 0;
    }
    get activeCount() {
      return this.active.length;
    }
    acquire() {
      if (this.freeCount === 0) {
        this.exhaustedCount++;
        return null;
      }
      const o = this.free[--this.freeCount];
      this.free[this.freeCount] = null;
      this.active.push(o);
      this.totalAcquired++;
      return o;
    }
    /** Recycle the active object at index i (swap-pop, O(1)). */
    releaseIndex(i) {
      const act = this.active;
      const o = act[i];
      const last = act.length - 1;
      act[i] = act[last];
      act.pop();
      if (this.resetFn) this.resetFn(o);
      this.free[this.freeCount++] = o;
      return o;
    }
    releaseAll() {
      for (let i = this.active.length - 1; i >= 0; i--) this.releaseIndex(i);
    }
  }

  /* ------------------------------------------------------------- canvas fx */
  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  function ellipse(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot || 0, 0, TAU);
  }

  /**
   * Two-bone IK: given hip + foot, return the knee position.
   * Used by every quadruped leg so walk cycles look jointed rather than rigid.
   */
  const _knee = { x: 0, y: 0 };
  function solveIK(hx, hy, fx, fy, l1, l2, bend) {
    const dx = fx - hx,
      dy = fy - hy;
    let d = Math.hypot(dx, dy);
    const maxD = (l1 + l2) * 0.999;
    if (d > maxD) d = maxD;
    if (d < 1e-4) d = 1e-4;
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const ux = dx / Math.hypot(dx, dy || 1e-4),
      uy = dy / Math.hypot(dx, dy || 1e-4);
    const mx = hx + ux * a,
      my = hy + uy * a;
    _knee.x = mx + -uy * h * bend;
    _knee.y = my + ux * h * bend;
    return _knee;
  }

  SAV.TAU = TAU;
  SAV.clamp = clamp;
  SAV.lerp = lerp;
  SAV.smoothstep = smoothstep;
  SAV.easeInOutSine = easeInOutSine;
  SAV.easeOutCubic = easeOutCubic;
  SAV.easeInCubic = easeInCubic;
  SAV.approach = approach;
  SAV.wrapX = wrapX;
  SAV.wrapDelta = wrapDelta;
  SAV.Rand = Rand;
  SAV.rgb = rgb;
  SAV.mixInto = mixInto;
  SAV.copyInto = copyInto;
  SAV.shadeInto = shadeInto;
  SAV.desatInto = desatInto;
  SAV.Pool = Pool;
  SAV.roundRect = roundRect;
  SAV.ellipse = ellipse;
  SAV.solveIK = solveIK;
})(window);
