'use strict';
/* ==========================================================================
 * utils.js — math helpers, colour helpers, seeded RNG and the generic
 *            ObjectPool used by the particle system and the lightning bolts.
 * ========================================================================== */

const TAU = Math.PI * 2;
/** Off-screen run-up distance (world units). Animals wrap only after they are
 *  completely outside the view, which makes the left→right loop seamless. */
const MARGIN = 320;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
/** Frame-rate independent exponential smoothing: moves `cur` toward `target`. */
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const chance = (p) => Math.random() < p;
/** Shortest signed distance on a ring of circumference P. */
const wrapDiff = (d, P) => d - P * Math.round(d / P);

/** Weighted random choice. `weights` = { key: weight }. */
function weighted(weights) {
  let total = 0;
  for (const k in weights) total += weights[k];
  let r = Math.random() * total;
  let last = null;
  for (const k in weights) {
    last = k;
    if (weights[k] <= 0) continue;
    r -= weights[k];
    if (r <= 0) return k;
  }
  return last;
}

/** Small deterministic RNG so the scenery is identical on every load. */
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

/* ---- colours are [r,g,b] arrays; css() turns them into strings ---------- */
const mixC = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const css = (c, a = 1) =>
  a >= 1
    ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`
    : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/** Path an ellipse (does not fill/stroke). */
function ell(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, TAU);
}

/* ==========================================================================
 * ObjectPool
 * --------------------------------------------------------------------------
 * Fixed-capacity pool. All objects are created once up-front; acquire() pops
 * from a free stack and release() pushes back. After construction the pool
 * NEVER allocates, so the JS heap stays flat no matter how long the page runs
 * (no GC spikes from short-lived particles). If the pool is exhausted
 * acquire() returns null and the caller simply skips that spawn — this is a
 * natural hard cap on the number of simultaneous particles.
 * ========================================================================== */
class ObjectPool {
  constructor(factory, resetFn, capacity) {
    this.resetFn = resetFn;
    this.capacity = capacity;
    this.stack = new Array(capacity);
    for (let i = 0; i < capacity; i++) {
      const o = factory();
      o._pooled = true;
      this.stack[i] = o;
    }
    this.freeCount = capacity;
    this.peak = 0; // highest number of simultaneously live objects
    this.misses = 0; // how many acquire() calls found the pool empty
  }
  get inUse() { return this.capacity - this.freeCount; }
  acquire() {
    if (this.freeCount === 0) { this.misses++; return null; }
    const o = this.stack[--this.freeCount];
    o._pooled = false;
    const used = this.capacity - this.freeCount;
    if (used > this.peak) this.peak = used;
    return o;
  }
  release(o) {
    if (o._pooled) return; // guard against double release
    this.resetFn(o);
    o._pooled = true;
    this.stack[this.freeCount++] = o;
  }
}
