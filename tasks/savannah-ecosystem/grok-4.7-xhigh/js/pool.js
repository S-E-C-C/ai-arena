/* Particle object pool. Slots are allocated once; weather changes recycle them. */
(function (S) {
  'use strict';

  function Particle(idx) {
    this.idx = idx;
    this.alive = false;
    this.type = '';
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.life = 0;
    this.max = 1;
    this.size = 1;
    this.len = 8;
    this.r = 255;
    this.g = 255;
    this.b = 255;
    this.a = 1;
    this.ang = 0;
    this.spin = 0;
    this.orbit = 0;
    this.lift = 0;
    this.phase = 0;
  }

  function ParticlePool(n) {
    this.items = new Array(n);
    this.free = new Uint16Array(n);
    this.top = n;
    this.aliveCount = 0;
    this.counts = { rain: 0, splash: 0, snow: 0, debris: 0, dust: 0 };
    for (var i = 0; i < n; i++) {
      this.items[i] = new Particle(i);
      this.free[i] = i;
    }
  }

  ParticlePool.prototype.acquire = function () {
    if (this.top === 0) return null;
    var p = this.items[this.free[--this.top]];
    p.alive = true;
    p.type = '';
    this.aliveCount++;
    return p;
  };

  ParticlePool.prototype.tag = function (p, type) {
    if (!p || p.type === type) return;
    if (p.type) this.counts[p.type]--;
    p.type = type;
    this.counts[type] = (this.counts[type] || 0) + 1;
  };

  ParticlePool.prototype.release = function (p) {
    if (!p || !p.alive) return;
    if (p.type) {
      this.counts[p.type]--;
      p.type = '';
    }
    p.alive = false;
    this.aliveCount--;
    if (this.top < this.free.length) this.free[this.top++] = p.idx;
  };

  /* Drop every live particle of a weather type back into the free stack. */
  ParticlePool.prototype.releaseType = function (type) {
    var items = this.items;
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      if (p.alive && p.type === type) this.release(p);
    }
  };

  S.ParticlePool = ParticlePool;
})(window.Savanna = window.Savanna || {});
