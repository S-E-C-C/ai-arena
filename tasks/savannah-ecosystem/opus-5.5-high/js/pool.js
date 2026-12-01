/* =====================================================================
 * pool.js — generic Object Pool.
 *
 * Every short-lived object in the simulation (rain drops, splashes,
 * snow flakes, debris, sparks, puddles, lightning bolts …) is obtained
 * through an ObjectPool instead of `new`. Released objects are reset
 * and pushed onto a free-list (LIFO stack) so the next acquire() is
 * O(1) and allocation-free. A hard `max` bounds memory: when the pool
 * is exhausted acquire() returns null and the caller simply skips that
 * particle (graceful degradation instead of unbounded growth).
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;

  class ObjectPool {
    /**
     * @param {object} o
     * @param {Function} o.create  factory returning a fresh object
     * @param {Function} [o.reset] called on release to scrub state
     * @param {number} [o.initial] objects pre-allocated up front (prewarm)
     * @param {number} [o.max]     hard cap on objects ever created
     * @param {string} [o.name]
     */
    constructor(o) {
      this.create = o.create;
      this.resetFn = o.reset || null;
      this.max = o.max || Infinity;
      this.name = o.name || 'pool';
      this.free = [];
      this.created = 0;   // total objects ever allocated (should plateau)
      this.inUse = 0;     // currently checked-out objects
      this.peak = 0;      // high-water mark of inUse
      this.rejected = 0;  // acquire() calls refused because cap reached
      this.prewarm(o.initial || 0);
    }

    prewarm(n) {
      while (this.free.length < n && this.created < this.max) {
        const obj = this.create();
        obj.__pooled = true;
        this.free.push(obj);
        this.created++;
      }
    }

    acquire() {
      let obj;
      if (this.free.length) {
        obj = this.free.pop();
      } else if (this.created < this.max) {
        obj = this.create();
        this.created++;
      } else {
        this.rejected++;
        return null;
      }
      obj.__pooled = false;
      this.inUse++;
      if (this.inUse > this.peak) this.peak = this.inUse;
      return obj;
    }

    release(obj) {
      if (!obj || obj.__pooled) return; // guard against double release
      if (this.resetFn) this.resetFn(obj);
      obj.__pooled = true;
      this.free.push(obj);
      this.inUse--;
    }
  }

  SV.ObjectPool = ObjectPool;
})();
