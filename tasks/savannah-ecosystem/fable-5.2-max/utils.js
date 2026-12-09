/**
 * utils.js — shared maths, random, colour and geometry helpers plus two tiny
 * infrastructure classes (EventBus, StateMachine) used by every other module.
 *
 * Everything hangs off one global namespace (`window.Savanna`) so the project
 * works from file:// without ES-module CORS restrictions.
 */
(function (S) {
  'use strict';

  const TAU = Math.PI * 2;

  // ------------------------------------------------------------------ maths
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (v - a) / (b - a);
  const frac = (v) => v - Math.floor(v);
  const smoothstep = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  /** Perlin's C2-continuous ease (zero 1st and 2nd derivative at both ends). */
  const smootherstep = (t) => {
    t = clamp01(t);
    return t * t * t * (t * (t * 6 - 15) + 10);
  };
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
  const easeInOut = (t) => {
    t = clamp01(t);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };
  const easeOutBack = (t) => {
    t = clamp01(t);
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };
  /**
   * Frame-rate independent exponential smoothing: moves `current` towards
   * `target`, covering ~63% of the remaining distance every 1/rate seconds.
   */
  const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));
  /** Move `current` towards `target` by at most `maxDelta`. */
  const approach = (current, target, maxDelta) =>
    (current < target ? Math.min(target, current + maxDelta) : Math.max(target, current - maxDelta));
  /** Shortest signed difference on a loop of the given length (result in (-len/2, len/2]). */
  const wrapDelta = (d, len) => d - len * Math.round(d / len);

  // ------------------------------------------------------------------ random
  const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const chance = (p) => Math.random() < p;
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  /** Small deterministic PRNG (mulberry32) for reproducible procedural shapes. */
  function seededRandom(seed) {
    let s = seed >>> 0;
    return function next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Integer hash → [0, 1).  The scenery is generated from hash(cellIndex, seed)
   * so the world is infinite, deterministic and needs no stored arrays.
   */
  function hash(i, seed) {
    let h = Math.imul(i | 0, 0x9e3779b1) ^ Math.imul((seed | 0) + 0x7f4a7c15, 0x85ebca6b);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  }
  /** 1-D value noise in [0, 1). */
  function noise1(x, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const a = hash(i, seed);
    return a + (hash(i + 1, seed) - a) * u;
  }
  /** Fractal (multi-octave) value noise in [0, 1). */
  function fbm1(x, seed, octaves) {
    let sum = 0, amp = 0.5, norm = 0, f = 1;
    for (let o = 0; o < octaves; o++) {
      sum += noise1(x * f, seed + o * 17) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  }

  // ------------------------------------------------------------------ colour ([r,g,b] in 0-255)
  const hex = (h) => {
    const n = parseInt(h.charAt(0) === '#' ? h.slice(1) : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const mixRGB = (out, a, b, t) => {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  };
  const ch = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0);
  const css = (c) => 'rgb(' + ch(c[0]) + ',' + ch(c[1]) + ',' + ch(c[2]) + ')';
  const cssA = (c, a) => 'rgba(' + ch(c[0]) + ',' + ch(c[1]) + ',' + ch(c[2]) + ',' + (Math.round(clamp01(a) * 1000) / 1000) + ')';
  /**
   * Weather colour grading: desaturate → brightness → tint.
   * `g` = { desat, light, tint:[r,g,b], tintAmt }.
   */
  function gradeRGB(out, c, g) {
    const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    let r = c[0] + (l - c[0]) * g.desat;
    let gg = c[1] + (l - c[1]) * g.desat;
    let b = c[2] + (l - c[2]) * g.desat;
    r *= g.light; gg *= g.light; b *= g.light;
    out[0] = r + (g.tint[0] - r) * g.tintAmt;
    out[1] = gg + (g.tint[1] - gg) * g.tintAmt;
    out[2] = b + (g.tint[2] - b) * g.tintAmt;
    return out;
  }

  // ------------------------------------------------------------------ geometry / canvas helpers
  /**
   * Adds a tapered capsule (two circles joined by their outer tangents) to the
   * current path.  All limbs share the same winding so several of them can be
   * unioned in a single fill().
   */
  function limb(ctx, x1, y1, r1, x2, y2, r2) {
    const dx = x2 - x1, dy = y2 - y1;
    const d = Math.hypot(dx, dy);
    if (d < 1e-3 || d <= Math.abs(r1 - r2)) {
      const big = r1 >= r2;
      const cx = big ? x1 : x2, cy = big ? y1 : y2, r = big ? r1 : r2;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.closePath();
      return;
    }
    const th = Math.atan2(dy, dx);
    const ph = Math.acos((r1 - r2) / d);
    ctx.moveTo(x1 + r1 * Math.cos(th + ph), y1 + r1 * Math.sin(th + ph));
    ctx.arc(x1, y1, r1, th + ph, th - ph + TAU);
    ctx.arc(x2, y2, r2, th - ph, th + ph);
    ctx.closePath();
  }

  /** Adds a full circle sub-path (same winding as limb()). */
  function circle(ctx, x, y, r) {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, TAU);
    ctx.closePath();
  }

  /** Adds a full (optionally rotated) ellipse sub-path. */
  function oval(ctx, x, y, rx, ry, rot) {
    const r = rot || 0;
    ctx.moveTo(x + rx * Math.cos(r), y + rx * Math.sin(r));
    ctx.ellipse(x, y, rx, ry, r, 0, TAU);
    ctx.closePath();
  }

  /** Rounded-rectangle path (ctx.roundRect is not available everywhere). */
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

  /**
   * Analytic two-bone inverse kinematics.
   * hip (hx,hy) → knee → foot (fx,fy) with bone lengths a and b.
   * `bend` = ±1 selects on which side of the hip→foot line the knee lies.
   * Writes [kneeX, kneeY, footX, footY] into `out` (the foot is pulled in
   * when the target is out of reach).
   */
  function solveIK(out, hx, hy, fx, fy, a, b, bend) {
    let dx = fx - hx, dy = fy - hy;
    let d = Math.hypot(dx, dy);
    if (d < 1e-4) { dx = 0; dy = 1; d = 1; }
    const dc = clamp(d, Math.abs(a - b) + 0.001, (a + b) * 0.9995);
    const base = Math.atan2(dy, dx);
    const cosA = clamp((a * a + dc * dc - b * b) / (2 * a * dc), -1, 1);
    const ang = base + bend * Math.acos(cosA);
    out[0] = hx + Math.cos(ang) * a;
    out[1] = hy + Math.sin(ang) * a;
    out[2] = hx + (dx / d) * dc;
    out[3] = hy + (dy / d) * dc;
    return out;
  }

  /** Liang–Barsky segment vs axis-aligned box test (used to prove lightning misses animals). */
  function segmentHitsRect(x1, y1, x2, y2, minX, minY, maxX, maxY) {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    let p, q, r;
    for (let edge = 0; edge < 4; edge++) {
      if (edge === 0) { p = -dx; q = x1 - minX; }
      else if (edge === 1) { p = dx; q = maxX - x1; }
      else if (edge === 2) { p = -dy; q = y1 - minY; }
      else { p = dy; q = maxY - y1; }
      if (p === 0) {
        if (q < 0) return false;
      } else {
        r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
      }
    }
    return true;
  }

  // ------------------------------------------------------------------ infrastructure
  /** Minimal publish/subscribe hub: systems talk through events instead of referencing each other. */
  class EventBus {
    constructor() { this._map = new Map(); }
    on(type, fn) {
      let list = this._map.get(type);
      if (!list) { list = []; this._map.set(type, list); }
      list.push(fn);
      return () => this.off(type, fn);
    }
    off(type, fn) {
      const list = this._map.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
    emit(type, payload) {
      const list = this._map.get(type);
      if (!list) return;
      for (let i = 0; i < list.length; i++) list[i](payload);
    }
  }

  /**
   * Finite state machine.  `states` maps a name to { enter?, update?, exit? };
   * every hook receives the owner so state tables can be shared by all
   * instances of a class (no per-instance closures).
   */
  class StateMachine {
    constructor(owner, states, initial) {
      this.owner = owner;
      this.states = states;
      this.name = '';
      this.prev = '';
      this.time = 0;
      this.current = null;
      if (initial) this.set(initial);
    }
    is(name) { return this.name === name; }
    set(name, arg) {
      const next = this.states[name];
      if (!next) throw new Error('Unknown state: ' + name);
      if (this.current && this.current.exit) this.current.exit(this.owner, name);
      this.prev = this.name;
      this.name = name;
      this.current = next;
      this.time = 0;
      if (next.enter) next.enter(this.owner, arg);
    }
    update(dt) {
      this.time += dt;
      if (this.current.update) this.current.update(this.owner, dt);
    }
  }

  S.utils = {
    TAU, clamp, clamp01, lerp, invLerp, frac, smoothstep, smootherstep, easeOutCubic, easeInOut, easeOutBack,
    damp, approach, wrapDelta, rand, randInt, chance, pick, seededRandom, hash, noise1, fbm1,
    hex, mixRGB, css, cssA, gradeRGB, limb, circle, oval, roundRectPath, solveIK, segmentHitsRect,
  };
  S.EventBus = EventBus;
  S.StateMachine = StateMachine;
})(window.Savanna = window.Savanna || {});
