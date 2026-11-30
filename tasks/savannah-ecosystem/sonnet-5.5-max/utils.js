/* ==========================================================================
 * utils.js  -  shared helpers: math, colour mixing, RNG, EventBus, World
 * All modules live on the single global namespace `SV` (classic <script>
 * tags, so the page also works when opened straight from file://).
 * ========================================================================== */
(function (SV) {
  'use strict';

  const TAU = Math.PI * 2;

  /* ---------------------------------------------------------------- math */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  /** Frame-rate independent exponential smoothing (a.k.a. "damp"). */
  const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
  const approach = (cur, target, step) => (cur < target ? Math.min(cur + step, target) : Math.max(cur - step, target));
  const rr = (a, b) => a + Math.random() * (b - a);            // random float in [a,b)
  const ri = (a, b) => Math.floor(a + Math.random() * (b - a + 1)); // random int in [a,b]
  const chance = (p) => Math.random() < p;
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  /** Small deterministic PRNG (used for the static scenery so that a resize does not reshuffle the world). */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* -------------------------------------------------------------- colour */
  // Colours are plain [r,g,b] arrays (0..255). Mixing writes into a caller supplied array => no per-frame garbage.
  function hex(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mixc(a, b, t, out) {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }
  const rgb = (c) => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
  const rgba = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (a < 0 ? 0 : a > 1 ? 1 : +a.toFixed(3)) + ')';
  /** Multiply brightness of an [r,g,b] colour (k<1 darkens, k>1 lightens) and return a css string. */
  const shade = (c, k) => 'rgb(' + (clamp(c[0] * k, 0, 255) | 0) + ',' + (clamp(c[1] * k, 0, 255) | 0) + ',' + (clamp(c[2] * k, 0, 255) | 0) + ')';

  /* ------------------------------------------------------------ EventBus */
  /** Minimal pub/sub; the weather / season / UI modules talk through it (event-driven design). */
  class EventBus {
    constructor() { this.map = Object.create(null); }
    on(name, fn) { (this.map[name] || (this.map[name] = [])).push(fn); return () => this.off(name, fn); }
    off(name, fn) { const l = this.map[name]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
    emit(name, a, b) { const l = this.map[name]; if (l) for (let i = 0; i < l.length; i++) l[i](a, b); }
  }

  /* --------------------------------------------------------------- World */
  /**
   * World = the logical coordinate system shared by every module.
   *  - everything is simulated/drawn in "logical units"; `u` converts units -> CSS px
   *  - the logical height is >= 560 and the logical width >= 860 whatever the window shape (RWD)
   *  - depth `d` in [0,1]: 0 = horizon, 1 = bottom edge. Perspective: far = small & high, near = big & low.
   *  - animals walk on an unwrapped "loop coordinate" s; xOf(s) maps it to the screen with a seamless wrap.
   */
  class World {
    constructor() {
      this.cssW = 960; this.cssH = 600; this.dpr = 1;
      this.u = 1; this.W = 960; this.H = 600;
      this.horizon = 300;
      this.margin = 270;        // off-screen run-up on both sides (> half the widest animal)
      this.loopLen = this.W + this.margin * 2;
      this.boost = 1;           // animals / trees are drawn a bit bigger in tiny embeds so they stay readable
      this.time = 0;
      this.camX = 0;            // parallax camera offset in logical units (pointer + slow idle drift)
      this.compact = false;
    }
    resize(cssW, cssH, dpr) {
      this.cssW = Math.max(1, cssW); this.cssH = Math.max(1, cssH); this.dpr = dpr;
      this.u = clamp(Math.min(this.cssH / 560, this.cssW / 860), 0.16, 4);
      this.W = this.cssW / this.u; this.H = this.cssH / this.u;
      this.horizon = this.H * 0.5;
      this.loopLen = this.W + this.margin * 2;
      this.boost = lerp(1.34, 1, smoothstep(0.3, 0.62, this.u));
      this.compact = this.u < 0.5;
    }
    groundY(d) { return this.horizon + (this.H - this.horizon) * d; }
    /** Perspective scale of an object standing at depth d. */
    scaleAt(d) { return (0.5 + 0.62 * d) * this.boost; }
    /** Map the unwrapped loop coordinate to a screen x in [-margin, W + margin). */
    xOf(s) { const L = this.loopLen; return (((s % L) + L) % L) - this.margin; }
    /** parallax shift for a layer with factor f (0 = infinitely far ... 1.5 = foreground) */
    par(f) { return this.camX * f; }
    /** parallax shift of anything standing on the ground at depth d (animals, trees, grass share it => they stay glued together) */
    shiftAt(d) { return this.camX * (0.1 + 0.9 * d); }
  }

  SV.TAU = TAU;
  SV.clamp = clamp; SV.lerp = lerp; SV.smoothstep = smoothstep; SV.damp = damp; SV.approach = approach;
  SV.rr = rr; SV.ri = ri; SV.chance = chance; SV.pick = pick; SV.mulberry32 = mulberry32;
  SV.hex = hex; SV.mixc = mixc; SV.rgb = rgb; SV.rgba = rgba; SV.shade = shade;
  SV.EventBus = EventBus; SV.World = World;
})(window.SV = window.SV || {});
