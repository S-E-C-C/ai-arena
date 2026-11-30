/* ==========================================================================
 * pool.js  -  generic Object Pool
 *
 *   acquire() -> pops a recycled object from the free-list (or creates one while below `max`)
 *   release() -> resets the object and pushes it back on the free-list
 *
 * Every particle in the game (rain, snow, splashes, dust, debris, sparks ...) is obtained from
 * one of these pools, so after the pre-warm phase the steady-state allocation rate of the
 * simulation is ~0 and the garbage collector has nothing to do (no GC hiccups in 30+ min runs).
 * ========================================================================== */
(function (SV) {
  'use strict';

  class ObjectPool {
    /**
     * @param {() => object} factory  creates a brand new object (only called while created < max)
     * @param {(o: object) => void} reset  puts a released object back into a clean state
     * @param {{prewarm?: number, max?: number}} [opts]
     */
    constructor(factory, reset, opts) {
      opts = opts || {};
      this.factory = factory;
      this.reset = reset;
      this.max = opts.max || Infinity;
      this.free = [];            // LIFO free-list: hot objects are re-used first (cache friendly)
      this.created = 0;          // objects ever constructed (never grows past `max`)
      this.inUse = 0;            // currently acquired
      this.peak = 0;             // high-water mark of inUse
      this.acquired = 0;         // lifetime acquire() calls
      this.exhausted = 0;        // acquire() calls refused because the pool was at `max`
      if (opts.prewarm) this.prewarm(opts.prewarm);
    }

    /** Allocate `n` objects up-front so that the hot path never has to `new`. */
    prewarm(n) {
      while (this.created < this.max && n-- > 0) {
        const o = this.factory();
        o._pooled = true;
        this.created++;
        this.free.push(o);
      }
    }

    /** @returns {object|null} null when the pool is exhausted (callers simply skip the spawn). */
    acquire() {
      let o;
      if (this.free.length > 0) {
        o = this.free.pop();
      } else if (this.created < this.max) {
        o = this.factory();
        this.created++;
      } else {
        this.exhausted++;
        return null;
      }
      o._pooled = false;
      this.acquired++;
      if (++this.inUse > this.peak) this.peak = this.inUse;
      return o;
    }

    /** Returns an object to the pool. Safe against double release. */
    release(o) {
      if (o._pooled) return false;
      o._pooled = true;
      this.reset(o);
      this.free.push(o);
      this.inUse--;
      return true;
    }

    get freeCount() { return this.free.length; }
  }

  SV.ObjectPool = ObjectPool;
})(window.SV = window.SV || {});
