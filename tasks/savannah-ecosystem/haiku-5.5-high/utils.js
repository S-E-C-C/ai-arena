'use strict';
/* utils.js — shared math and colour helpers.
   Every JS file is a classic <script> (no ES modules, no bundler, no framework),
   so index.html works when opened directly from disk. */

const TAU = Math.PI * 2;

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
function chance(p) { return Math.random() < p; }
function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

/**
 * Move v toward target by at most `step`.
 * Pass step = rate * dt so the motion is frame-rate independent.
 */
function approach(v, target, step) {
  if (v < target) return Math.min(target, v + step);
  return Math.max(target, v - step);
}

/** Shortest signed offset d on a wrapping axis of length `period` (result in [-period/2, period/2)). */
function wrapDelta(d, period) {
  d = ((d % period) + period) % period;
  return d > period * 0.5 ? d - period : d;
}

/** Linear blend of colour arrays a→b written into `out` (allocation-free; `out` may alias `a`). */
function mixInto(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

/** [r, g, b] (0-255) → CSS colour string, with optional alpha. */
function rgb(c, a) {
  const r = c[0] | 0, g = c[1] | 0, b = c[2] | 0;
  return a === undefined
    ? `rgb(${r},${g},${b})`
    : `rgba(${r},${g},${b},${clamp(a, 0, 1).toFixed(3)})`;
}

/** Append a full circle to the current path (moveTo first so no stray connecting segment is drawn). */
function circlePath(ctx, x, y, r) {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, TAU);
}
