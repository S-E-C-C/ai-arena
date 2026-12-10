'use strict';
/* =============================================================================
 * pool.js — generic Object Pool.
 *
 * Design: a single dense array. Indices [0, activeCount) are LIVE objects,
 * indices [activeCount, items.length) are FREE objects waiting to be reused.
 *
 *   acquire()      → O(1): hands out items[activeCount] and bumps the counter.
 *   releaseAt(i)   → O(1): swap-removes the live object at i with the last live
 *                    object, so the live slice stays dense (iterate backwards
 *                    when releasing during a loop).
 *   releaseAll()   → O(1): just resets the counter.
 *
 * Objects are never garbage-collected during normal operation; the pool grows
 * in chunks up to `maxCapacity` and then simply refuses extra requests
 * (returning null), which keeps memory bounded over 30+ minute sessions.
 * ========================================================================== */
class ObjectPool {
  /**
   * @param {() => object} factory       creates one pooled object
   * @param {number} capacity            pre-allocated size
   * @param {number} [maxCapacity]       hard upper bound (defaults to capacity)
   */
  constructor(factory, capacity, maxCapacity) {
    this.factory = factory;
    this.maxCapacity = Math.max(capacity, maxCapacity || capacity);
    this.items = new Array(capacity);
    for (let i = 0; i < capacity; i++) this.items[i] = factory();
    this.activeCount = 0;
    this.denied = 0;      // diagnostics: how many acquire() calls hit the ceiling
    this.peak = 0;        // diagnostics: highest simultaneous live count
  }

  /** @returns {object|null} a free object (NOT reset — caller initialises it) */
  acquire() {
    if (this.activeCount >= this.items.length) {
      if (this.items.length >= this.maxCapacity) { this.denied++; return null; }
      const grow = Math.min(this.maxCapacity - this.items.length,
        Math.max(64, this.items.length >> 1));
      for (let i = 0; i < grow; i++) this.items.push(this.factory());
    }
    const obj = this.items[this.activeCount++];
    if (this.activeCount > this.peak) this.peak = this.activeCount;
    return obj;
  }

  /** Release the live object at index i (swap-remove). */
  releaseAt(i) {
    const last = --this.activeCount;
    if (i !== last) {
      const tmp = this.items[i];
      this.items[i] = this.items[last];
      this.items[last] = tmp;
    }
  }

  releaseAll() { this.activeCount = 0; }

  get capacity() { return this.items.length; }
  /** Fraction of the hard ceiling currently in use (used to throttle low-priority spawns). */
  get load() { return this.activeCount / this.maxCapacity; }
}
