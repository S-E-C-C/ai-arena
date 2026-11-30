/*
 * core.js — shared namespace and low-level utilities.
 *
 * Every module attaches itself to window.Savanna so the project works from
 * file:// (classic <script> tags, no ES modules, no bundler).
 *
 * Contents
 *   Num        numeric helpers (clamp, lerp, frame-rate independent easing)
 *   Random     seeded PRNG (mulberry32) so runs can be reproduced with ?seed=
 *   ObjectPool generic pool: preallocated objects, O(1) acquire/release,
 *              dense "active" array that is iterated without allocation
 *   Track      ring-shaped horizontal track used for the animals' loop
 */
(function (global) {
  'use strict';

  const NS = global.Savanna || (global.Savanna = {});
  const TAU = Math.PI * 2;

  const Num = {
    TAU,
    clamp(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    },
    clamp01(v) {
      return v < 0 ? 0 : v > 1 ? 1 : v;
    },
    lerp(a, b, t) {
      return a + (b - a) * t;
    },
    /** Smoothstep easing: 0 at t=0, 1 at t=1, zero slope at both ends. */
    smoothstep(t) {
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      return t * t * (3 - 2 * t);
    },
    /**
     * Frame-rate independent exponential approach.
     * `rate` is in 1/seconds; after 1/rate seconds ~63% of the gap is closed.
     * Using exp() instead of a fixed factor keeps behaviour identical at 30 and 144 fps.
     */
    approach(value, target, rate, dt) {
      return value + (target - value) * (1 - Math.exp(-rate * dt));
    },
    /** Positive modulo (works for negative numbers, unlike `%`). */
    mod(a, n) {
      const r = a % n;
      return r < 0 ? r + n : r;
    },
  };

  /**
   * mulberry32 PRNG. Small, fast and reproducible: the same seed always yields
   * the same storyline, which makes bugs and screenshots repeatable.
   */
  class Random {
    constructor(seed) {
      this.s = (seed >>> 0) || 0x9e3779b9;
    }
    /** @returns {number} uniform in [0, 1) */
    next() {
      this.s = (this.s + 0x6d2b79f5) | 0;
      let t = this.s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(a, b) {
      return a + (b - a) * this.next();
    }
    /** Inclusive integer range. */
    int(a, b) {
      return Math.floor(this.range(a, b + 1));
    }
    chance(p) {
      return this.next() < p;
    }
    pick(list) {
      return list[Math.floor(this.next() * list.length)];
    }
  }

  /**
   * Generic object pool.
   *
   * - All objects are created up-front by `factory`; nothing is allocated while
   *   the simulation runs, so the garbage collector never stalls the animation.
   * - `free` is a stack of unused objects.
   * - `active` is a dense array of live objects. Each live object remembers its
   *   index (`_index`), so release() is O(1) via swap-with-last.
   * - Iterate with `for (let i = pool.activeCount - 1; i >= 0; i--)`: iterating
   *   backwards makes it safe to release the current object inside the loop.
   */
  class ObjectPool {
    constructor(capacity, factory) {
      this.capacity = capacity;
      this.free = new Array(capacity);
      this.active = new Array(capacity);
      this.freeCount = capacity;
      this.activeCount = 0;
      this.peak = 0;
      this.dropped = 0; // acquire() calls that found the pool exhausted
      for (let i = 0; i < capacity; i++) {
        const obj = factory();
        obj._alive = false;
        obj._index = -1;
        this.free[i] = obj;
      }
    }

    /** @returns {object|null} null when exhausted (caller simply skips the spawn). */
    acquire() {
      if (this.freeCount === 0) {
        this.dropped++;
        return null;
      }
      const obj = this.free[--this.freeCount];
      obj._alive = true;
      obj._index = this.activeCount;
      this.active[this.activeCount++] = obj;
      if (this.activeCount > this.peak) this.peak = this.activeCount;
      return obj;
    }

    release(obj) {
      if (!obj || !obj._alive) return; // double-release guard
      const idx = obj._index;
      const last = this.active[--this.activeCount];
      this.active[idx] = last;
      last._index = idx;
      this.active[this.activeCount] = undefined;
      obj._alive = false;
      obj._index = -1;
      this.free[this.freeCount++] = obj;
    }

    releaseAll() {
      while (this.activeCount > 0) {
        this.release(this.active[this.activeCount - 1]);
      }
    }

    get inUse() {
      return this.activeCount;
    }
  }

  /**
   * Ring track. Animals live on a loop whose length is viewport width plus two
   * margins. Moving past the right edge wraps the coordinate to the left edge,
   * so the loop is seamless and no animal ever teleports or pops in.
   *
   * Coordinates are screen-space x values in the range [-margin, width + margin).
   */
  class Track {
    constructor() {
      this.width = 1;
      this.margin = 0;
      this.length = 1;
    }
    resize(width, margin) {
      this.width = width;
      this.margin = margin;
      this.length = width + 2 * margin;
    }
    /** Map any x onto the ring. */
    wrap(x) {
      const L = this.length;
      return Num.mod(x + this.margin, L) - this.margin;
    }
    /** Signed shortest distance from `from` to `to` going around the ring. */
    delta(from, to) {
      const L = this.length;
      let d = (to - from) % L;
      if (d > L / 2) d -= L;
      else if (d < -L / 2) d += L;
      return d;
    }
  }

  NS.Num = Num;
  NS.TAU = TAU;
  NS.Random = Random;
  NS.ObjectPool = ObjectPool;
  NS.Track = Track;
})(window);
