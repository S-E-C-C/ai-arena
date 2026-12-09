'use strict';
/* ------------------------------------------------------------------
 * utils.js — small math / colour helpers shared by every module.
 * Everything here is allocation-free where possible so it can be
 * called thousands of times per frame without creating GC pressure.
 * ------------------------------------------------------------------ */

const TAU = Math.PI * 2;

const Util = {
  clamp(v, a, b) { return v < a ? a : (v > b ? b : v); },
  lerp(a, b, t) { return a + (b - a) * t; },
  rand(a = 0, b = 1) { return a + Math.random() * (b - a); },
  randInt(a, b) { return Math.floor(a + Math.random() * (b - a + 1)); },
  pick(arr) { return arr[(Math.random() * arr.length) | 0]; },
  smoothstep(t) { t = t < 0 ? 0 : (t > 1 ? 1 : t); return t * t * (3 - 2 * t); },

  /** Move `cur` toward `target` by at most `maxDelta` (frame-rate independent when maxDelta ∝ dt). */
  approach(cur, target, maxDelta) {
    const d = target - cur;
    if (d > maxDelta) return cur + maxDelta;
    if (d < -maxDelta) return cur - maxDelta;
    return target;
  },

  /** Exponential smoothing that is independent of frame rate. */
  damp(cur, target, rate, dt) { return cur + (target - cur) * (1 - Math.exp(-rate * dt)); },

  /** Mix two [r,g,b] colours into `out` (reused array → no allocation). */
  mix(a, b, t, out) {
    out = out || [0, 0, 0];
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  },

  /** Multiply colour brightness by k, into `out`. */
  shade(c, k, out) {
    out = out || [0, 0, 0];
    out[0] = Util.clamp(c[0] * k, 0, 255);
    out[1] = Util.clamp(c[1] * k, 0, 255);
    out[2] = Util.clamp(c[2] * k, 0, 255);
    return out;
  },

  rgba(c, a) {
    return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (a === undefined ? 1 : a) + ')';
  },

  /** Deterministic pseudo-random hash in [0,1) — used for procedural scenery. */
  hash(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  },

  /** Smooth 1-D value noise in [0,1). */
  noise1(x) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return Util.lerp(Util.hash(i), Util.hash(i + 1), u);
  },

  /** Fractal 1-D noise (2 octaves) in roughly [0,1). */
  fnoise1(x) {
    return Util.noise1(x) * 0.65 + Util.noise1(x * 2.3 + 17.7) * 0.35;
  },

  /** Point on a cubic bezier (writes into out[0], out[1]). */
  bezier(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y, t, out) {
    const mt = 1 - t;
    const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    out[0] = a * p0x + b * p1x + c * p2x + d * p3x;
    out[1] = a * p0y + b * p1y + c * p2y + d * p3y;
    return out;
  }
};
