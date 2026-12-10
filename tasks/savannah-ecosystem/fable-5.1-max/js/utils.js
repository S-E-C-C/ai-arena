'use strict';
/* =============================================================================
 * utils.js — tiny math / colour helpers shared by every module.
 *
 * All scripts are classic (non-module) scripts so the page can be opened
 * straight from the file system (ES modules are blocked on file:// in Chrome).
 * Top-level declarations in classic scripts share one global lexical scope.
 * ========================================================================== */

const TAU = Math.PI * 2;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeInOut = (t) => { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
/** Move `cur` toward `target` by at most `maxDelta` (frame-rate independent when maxDelta = rate*dt). */
const approach = (cur, target, maxDelta) =>
  (cur < target ? Math.min(cur + maxDelta, target) : Math.max(cur - maxDelta, target));

/* ---------- colours are plain [r, g, b] arrays (0-255) ---------- */
function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixColor(a, b, t, out) {
  out = out || [0, 0, 0];
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}
function rgbStr(c) { return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`; }
function rgbaStr(c, a) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }

/* ---------- deterministic value noise (no allocations) ---------- */
function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise1(x) {
  const i = Math.floor(x);
  return lerp(hash1(i), hash1(i + 1), smoothstep(x - i));
}
function fbm1(x, octaves = 3) {
  let v = 0, amp = 0.5, f = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    v += noise1(x * f) * amp; norm += amp; amp *= 0.5; f *= 2.1;
  }
  return v / norm;
}

/* ---------- world-space helpers (depth → scale / parallax) ---------- */
/** 0 at the back of the ground band, 1 at the very front. */
function depthT(world, y) {
  return clamp((y - world.groundTop) / Math.max(1, world.groundBottom - world.groundTop), 0, 1);
}
/** Things further back are drawn smaller. */
function depthScale(world, y) { return lerp(0.68, 1.12, depthT(world, y)); }
/** Things further back shift less when the camera drifts (parallax). */
function parallaxFactor(world, y) { return lerp(0.55, 1.0, depthT(world, y)); }
