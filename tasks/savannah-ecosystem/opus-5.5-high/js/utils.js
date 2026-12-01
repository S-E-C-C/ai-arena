/* =====================================================================
 * utils.js — math, colour and noise helpers shared by every module.
 * All modules attach themselves to the single global namespace `SV`
 * (plain <script> files so the page also works from file://).
 * ===================================================================== */
(function () {
  'use strict';
  const SV = (window.SV = window.SV || {});

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  const smoothstep = (t) => {
    t = clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
  };
  /** Frame-rate independent exponential approach (critically damped feel). */
  const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  /** Linear blend of two rgb arrays, written into `out` (no allocation if out given). */
  function mixRgb(a, b, t, out) {
    out = out || [0, 0, 0];
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }
  function scaleRgb(c, f, out) {
    out = out || [0, 0, 0];
    out[0] = clamp(c[0] * f, 0, 255);
    out[1] = clamp(c[1] * f, 0, 255);
    out[2] = clamp(c[2] * f, 0, 255);
    return out;
  }
  function rgbStr(c, a) {
    const r = c[0] | 0, g = c[1] | 0, b = c[2] | 0;
    if (a === undefined || a >= 1) return 'rgb(' + r + ',' + g + ',' + b + ')';
    return 'rgba(' + r + ',' + g + ',' + b + ',' + (a < 0 ? 0 : a).toFixed(3) + ')';
  }

  /** Deterministic 1-D value noise (seeded) used for terrain silhouettes. */
  function makeNoise(seed) {
    const N = 256;
    const vals = new Float32Array(N);
    let s = (seed | 0) || 1;
    for (let i = 0; i < N; i++) {
      s = (s * 16807) % 2147483647;
      vals[i] = s / 2147483647;
    }
    return function (x) {
      const i = Math.floor(x);
      const f = x - i;
      const a = vals[i & 255], b = vals[(i + 1) & 255];
      const u = f * f * (3 - 2 * f);
      return a + (b - a) * u;
    };
  }
  function fbm(noise, x, oct) {
    let v = 0, amp = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) {
      v += noise(x * f + i * 17.3) * amp;
      n += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return v / n;
  }

  /** Small seeded PRNG for reproducible scenery layouts. */
  function makeRng(seed) {
    let s = (seed | 0) || 1;
    return function () {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  SV.util = {
    TAU, clamp, lerp, rand, randInt, smoothstep, damp,
    hexToRgb, mixRgb, scaleRgb, rgbStr, makeNoise, fbm, makeRng,
  };
})();
