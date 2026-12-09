'use strict';
/* ==========================================================================
 * utils.js — math / colour helpers, World (virtual camera space),
 *            ObjectPool (generic free-list pool) and StateMachine.
 * ========================================================================== */

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential smoothing. */
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
/** Move `cur` toward `target` by at most `step`. */
const approach = (cur, target, step) =>
  (cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step));
const rand = (a, b) => a + Math.random() * (b - a);
const ease = (t) => t * t * (3 - 2 * t);

/** Small deterministic PRNG (mulberry32) so scenery layout is stable across resizes. */
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- colour helpers (rgb triplets in plain arrays, no per-frame garbage) ---------- */
const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
function mix3(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}
const rgbStr = (c) => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
const rgbaStr = (c, a) =>
  'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (a < 0 ? 0 : a > 1 ? 1 : a).toFixed(3) + ')';

/** Rounded-rect path helper (ctx.roundRect is not available everywhere). */
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
}

/* ==========================================================================
 * World — everything is simulated and drawn in "world units".
 * The virtual view is 640 units tall (at least 880 wide); the canvas transform
 * scales it to the real viewport, so the whole scene is resolution independent
 * and still readable inside a 320×200 embed.
 * ========================================================================== */
const World = {
  cssW: 0, cssH: 0, scale: 1, px: 1,
  VW: 1024, VH: 640,
  horizonY: 300, band: 340, laneTop: 320, laneBottom: 600, inset: 40,
  margin: 260,          // off-screen run-off on each side used for the seamless wrap
  camX: 0, time: 0,

  resize(cssW, cssH, barPx) {
    this.cssW = cssW; this.cssH = cssH;
    this.scale = Math.max(0.05, Math.min(cssH / 640, cssW / 880));
    this.px = 1 / this.scale;                         // world units per CSS pixel
    this.VW = cssW / this.scale;
    this.VH = cssH / this.scale;
    this.inset = barPx / this.scale;                  // space covered by the control bar
    // ground band: ~half the view; portrait screens get proportionally more ground than sky
    this.band = clamp(this.VH * 0.46 + this.inset * 0.6, 220, Math.min(Math.max(430, this.VH * 0.42), this.VH * 0.62));
    this.horizonY = this.VH - this.band;
    this.laneTop = this.horizonY + 20;
    this.laneBottom = Math.max(this.laneTop + 120, this.VH - this.inset - 8);
  },
  /** Ground "lane" (0 = far, next to the horizon … 1 = nearest) → world Y. */
  laneY(t) { return this.laneTop + t * (this.laneBottom - this.laneTop); },
  /** Fake perspective: things nearer to the viewer are drawn larger. */
  depthScale(t) { return 0.62 + 0.5 * t; },
  get span() { return this.VW + 2 * this.margin; },
  /** Shortest signed distance on the wrapping X axis. */
  wrapDelta(d) {
    const s = this.span;
    d = ((d % s) + s) % s;
    return d > s / 2 ? d - s : d;
  },
};

/* ==========================================================================
 * ObjectPool — generic free-list pool.
 *   acquire(): O(1) pop from the free list (allocates only while below `max`)
 *   release(): O(1) push back to the free list
 * Nothing is ever handed to the GC while the simulation runs.
 * ========================================================================== */
class ObjectPool {
  constructor(factory, initial = 0, max = Infinity) {
    this.factory = factory;
    this.max = max;
    this.free = [];
    this.created = 0;
    this.inUse = 0;
    this.peak = 0;
    this.acquired = 0;   // lifetime counters (debug overlay)
    this.recycled = 0;
    for (let i = 0; i < initial; i++) { this.free.push(factory()); this.created++; }
  }
  acquire() {
    let o;
    if (this.free.length) o = this.free.pop();
    else if (this.created < this.max) { o = this.factory(); this.created++; }
    else return null;                      // pool exhausted → caller simply skips the effect
    this.inUse++;
    this.acquired++;
    if (this.inUse > this.peak) this.peak = this.inUse;
    return o;
  }
  release(o) {
    this.free.push(o);
    this.inUse--;
    this.recycled++;
  }
}

/* ==========================================================================
 * StateMachine — tiny finite state machine used by every animal.
 * states = { name: { enter(arg), update(dt, env), exit() } } — all optional,
 * all called with `this` bound to the owner.
 * ========================================================================== */
class StateMachine {
  constructor(owner, states, initial) {
    this.owner = owner;
    this.states = states;
    this.name = null;
    this.time = 0;
    this.go(initial);
  }
  is(name) { return this.name === name; }
  go(name, arg) {
    const prev = this.name && this.states[this.name];
    if (prev && prev.exit) prev.exit.call(this.owner);
    this.name = name;
    this.time = 0;
    const s = this.states[name];
    if (s.enter) s.enter.call(this.owner, arg);
  }
  update(dt, env) {
    this.time += dt;
    const s = this.states[this.name];
    if (s.update) s.update.call(this.owner, dt, env);
  }
}
