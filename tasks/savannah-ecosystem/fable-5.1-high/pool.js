'use strict';
/* ------------------------------------------------------------------
 * pool.js — generic fixed-capacity Object Pool.
 *
 * Why a pool?  Weather effects create and destroy thousands of short
 * lived particles every second.  Allocating a fresh object per particle
 * would hammer the garbage collector and cause periodic frame hitches
 * during a long-running session.  Instead every particle object is
 * created ONCE here and then recycled forever:
 *
 *   acquire()  -> pops a free object (O(1)), or null when exhausted
 *   release(o) -> pushes it back on the free stack (O(1))
 *
 * The capacity is hard-capped, so memory usage is bounded no matter how
 * long the page runs or how many times the weather is switched.
 * ------------------------------------------------------------------ */

class ObjectPool {
  /**
   * @param {() => T} factory   creates a brand new object
   * @param {number}  capacity  maximum simultaneous objects
   */
  constructor(factory, capacity) {
    this.capacity = capacity;
    this.free = new Array(capacity);
    for (let i = 0; i < capacity; i++) this.free[i] = factory();
    this.freeCount = capacity;
    this.peakInUse = 0;
    this.totalAcquired = 0;
  }

  /** @returns {T|null} an object ready for use, or null if the pool is exhausted */
  acquire() {
    if (this.freeCount === 0) return null;
    const o = this.free[--this.freeCount];
    this.free[this.freeCount] = null;
    this.totalAcquired++;
    const inUse = this.capacity - this.freeCount;
    if (inUse > this.peakInUse) this.peakInUse = inUse;
    return o;
  }

  /** Return an object to the pool. The caller must not touch it afterwards. */
  release(o) {
    if (this.freeCount >= this.capacity) return; // defensive: double release
    this.free[this.freeCount++] = o;
  }

  get inUse() { return this.capacity - this.freeCount; }
}
