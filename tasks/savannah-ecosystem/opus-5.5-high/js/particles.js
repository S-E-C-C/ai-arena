/* =====================================================================
 * particles.js — pooled multi-type particle system.
 *
 * Design
 *  - One generic `Particle` record (flat numeric fields, no closures) so a
 *    single ObjectPool can serve every particle type.
 *  - Active particles are kept in one array PER TYPE. This lets the
 *    renderer batch a whole type into a single path + single stroke/fill
 *    (e.g. 900 rain streaks = 1 draw call) and avoids per-particle
 *    fillStyle switches.
 *  - Removal is O(1) "swap-and-pop" while iterating backwards; the dead
 *    particle is reset and returned to the pool. No arrays are created
 *    per frame, so steady-state GC pressure is ~zero.
 *  - Each particle remembers its `owner` (the weather that spawned it) so
 *    a weather switch can retire exactly the old weather's particles.
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;
  const U = SV.util;
  const TAU = U.TAU;

  const PT = (SV.PT = {
    RAIN: 0, SPLASH: 1, SNOW: 2, DUST: 3, DEBRIS: 4, LEAF: 5, SPARK: 6, BREATH: 7,
    MIST: 8, MOTE: 9, RIPPLE: 10, ZZZ: 11, SCORCH: 12, SPRAY: 13, RING: 14,
  });
  const TYPE_COUNT = 15;
  const TYPE_NAMES = ['rain', 'splash', 'snow', 'dust', 'debris', 'leaf', 'spark', 'breath',
    'mist', 'mote', 'ripple', 'zzz', 'scorch', 'spray', 'ring'];

  class Particle {
    constructor() { this.reset(); }
    reset() {
      this.type = 0; this.owner = '';
      this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
      this.life = 0; this.maxLife = 1; this.size = 1;
      this.rot = 0; this.vr = 0; this.groundY = 0;
      this.a = 0; this.b = 0; this.c = 0; this.d = 0; // type-specific params
      this.flag = 0; this.color = 0; this.retired = false;
    }
  }

  class ParticleSystem {
    constructor(maxParticles) {
      this.pool = new SV.ObjectPool({
        name: 'particles',
        create: () => new Particle(),
        reset: (p) => p.reset(),
        initial: 900,
        max: maxParticles || 3600,
      });
      this.lists = [];
      for (let i = 0; i < TYPE_COUNT; i++) this.lists.push([]);
      this.count = 0;
      this.onRainHit = null; // hook installed by WeatherManager
      this.onSnowHit = null;
    }

    spawn(type, owner, x, y) {
      const p = this.pool.acquire();
      if (!p) return null; // pool exhausted: skip, never grow unbounded
      p.type = type;
      p.owner = owner || '';
      p.x = x; p.y = y;
      this.lists[type].push(p);
      this.count++;
      return p;
    }

    /** Weather switch clean-up: old weather's particles get a short fade-out
     *  lifetime and are returned to the pool within ~0.35 s. */
    retireOwner(owner) {
      for (let t = 0; t < TYPE_COUNT; t++) {
        const list = this.lists[t];
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (p.owner === owner && !p.retired) {
            p.retired = true;
            const ttl = U.rand(0.08, 0.35);
            if (p.life > ttl) p.life = ttl;
            if (p.maxLife < ttl) p.maxLife = ttl;
          }
        }
      }
    }

    countByType(type) { return this.lists[type].length; }
    typeName(t) { return TYPE_NAMES[t]; }

    update(dt, world) {
      for (let t = 0; t < TYPE_COUNT; t++) {
        const list = this.lists[t];
        for (let i = list.length - 1; i >= 0; i--) {
          const p = list[i];
          if (!this._step(p, dt, world)) {
            const last = list.pop();
            if (i < list.length) list[i] = last; // swap-remove
            this.pool.release(p);
            this.count--;
          }
        }
      }
    }

    /** Integrates one particle; returns false when it should be recycled. */
    _step(p, dt, w) {
      p.life -= dt;
      if (p.life <= 0) return false;
      const T = w.tornado;
      switch (p.type) {
        case PT.RAIN:
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.y >= p.groundY) {
            if (this.onRainHit && !p.retired) this.onRainHit(p);
            return false;
          }
          return true;

        case PT.SNOW: {
          p.a += dt * p.b; // sway phase
          p.x += (p.vx + Math.sin(p.a) * p.c + w.wind * 40 * w.hScale) * dt;
          p.y += p.vy * dt;
          if (T && T.active) this._swirl(p, T, dt, w, 0.6);
          if (p.y >= p.groundY) {
            if (this.onSnowHit) this.onSnowHit(p);
            return false;
          }
          return true;
        }

        case PT.SPLASH:
        case PT.SPARK:
        case PT.SPRAY:
          p.vy += (p.type === PT.SPARK ? 600 : 520) * w.hScale * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.groundY && p.y > p.groundY) return false;
          return true;

        case PT.DUST:
          p.x += p.vx * dt + w.wind * 18 * w.hScale * dt;
          p.y += p.vy * dt;
          p.vx *= 1 - 0.8 * dt;
          p.vy *= 1 - 0.8 * dt;
          p.size += p.a * dt;
          if (T && T.active) this._swirl(p, T, dt, w, 1);
          return true;

        case PT.DEBRIS: {
          if (p.flag === 0 && T && T.active && T.strength > 0.05) {
            // Orbiting debris: angle a, height fraction b, angular speed c,
            // radial factor d. It is lifted up the funnel and flung out at the top.
            p.a += p.c * dt;
            p.b += p.vr * dt;
            const pt = T.pointAt(p.b);
            const r = T.radiusAt(p.b) * p.d;
            const nx = pt.x + Math.cos(p.a) * r;
            const ny = pt.y + Math.sin(p.a) * r * 0.3;
            p.vx = (nx - p.x) / Math.max(dt, 1e-4);
            p.vy = (ny - p.y) / Math.max(dt, 1e-4);
            p.x = nx; p.y = ny;
            p.rot += dt * 8;
            if (p.b >= 1) {
              p.flag = 1; // fling outward
              p.vx = Math.cos(p.a + 1.57) * U.rand(80, 200) * w.hScale;
              p.vy = U.rand(-60, 20) * w.hScale;
            }
          } else {
            if (p.flag === 0) p.flag = 1;
            p.vy += 260 * w.hScale * dt;
            p.vx *= 1 - 0.5 * dt;
            p.x += p.vx * dt; p.y += p.vy * dt;
            p.rot += dt * 6;
            if (p.y > w.H + 20) return false;
          }
          return true;
        }

        case PT.LEAF:
          p.vy += 40 * w.hScale * dt;
          p.vy *= 1 - 0.9 * dt;
          p.vx += (w.wind * 160 * w.hScale - p.vx) * 0.9 * dt;
          p.a += dt * 3;
          p.x += (p.vx + Math.sin(p.a) * 20) * dt;
          p.y += p.vy * dt;
          p.rot += p.vr * dt;
          if (T && T.active) this._swirl(p, T, dt, w, 1.4);
          if (p.y > p.groundY && p.vy > 0) { p.vy = 0; p.vx *= 0.5; }
          return true;

        case PT.BREATH:
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.size += p.a * dt;
          return true;

        case PT.MIST:
          p.x += (p.vx + w.wind * 30 * w.hScale) * dt;
          return true;

        case PT.MOTE:
          p.a += dt;
          p.x += (p.vx + Math.sin(p.a * 1.3 + p.b) * 8) * dt;
          p.y += (p.vy + Math.cos(p.a * 0.9 + p.b) * 6) * dt;
          return true;

        case PT.RIPPLE:
          p.size += p.a * dt;
          return true;

        case PT.ZZZ:
          p.a += dt * 2;
          p.x += (Math.sin(p.a) * 6 + p.vx) * dt;
          p.y += p.vy * dt;
          return true;

        case PT.SCORCH:
          return true;

        case PT.RING:
          p.size += p.a * dt;
          return true;
      }
      return true;
    }

    /** Tornado suction: tangential + inward + upward force for loose particles
     *  ("the tornado picks up particles"). */
    _swirl(p, T, dt, w, k) {
      const dx = p.x - T.x;
      const dy = (p.y - T.y) * 1.6;
      const r2 = dx * dx + dy * dy;
      const R = T.pullRadius;
      if (r2 > R * R) return;
      const r = Math.sqrt(r2) + 1e-3;
      const f = (1 - r / R) * T.strength * k;
      const tx = -dy / r, ty = dx / r; // tangential direction
      p.vx += (tx * 260 - (dx / r) * 160) * f * dt * w.hScale;
      p.vy += (ty * 90 - 220) * f * dt * w.hScale;
      if (p.type === PT.SNOW) { p.x += p.vx * dt * 0.5; }
    }

    /* --------------------------- rendering --------------------------- */

    /** Ground-level layer drawn BEFORE animals (ripples, scorch marks). */
    drawBack(ctx, pal) {
      let list = this.lists[PT.SCORCH];
      if (list.length) {
        ctx.fillStyle = 'rgb(35,25,15)';
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          ctx.globalAlpha = 0.45 * Math.min(1, p.life / 2);
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.size, p.size * 0.28, 0, 0, TAU);
          ctx.fill();
        }
      }
      list = this.lists[PT.RIPPLE];
      if (list.length) {
        ctx.strokeStyle = pal.s.ripple;
        ctx.lineWidth = 1;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          ctx.globalAlpha = Math.max(0, p.life / p.maxLife) * 0.8;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.size, p.size * 0.32, 0, 0, TAU);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    /** Everything else, drawn AFTER animals. */
    drawFront(ctx, pal, w) {
      const L = this.lists;
      let list, i, p;
      const lw = Math.max(1, w.unit * 0.9);

      // Mist banks (soft, few, big)
      list = L[PT.MIST];
      if (list.length) {
        ctx.fillStyle = pal.s.mist;
        for (i = 0; i < list.length; i++) {
          p = list[i];
          const t = p.life / p.maxLife;
          ctx.globalAlpha = Math.sin(t * Math.PI) * p.a;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.size, p.size * 0.35, 0, 0, TAU);
          ctx.fill();
        }
      }

      // Dust puffs
      list = L[PT.DUST];
      if (list.length) {
        ctx.fillStyle = pal.s.dust;
        for (i = 0; i < list.length; i++) {
          p = list[i];
          const t = p.life / p.maxLife;
          ctx.globalAlpha = t * p.b;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, TAU);
          ctx.fill();
        }
      }

      // Trunk spray (color 0 = water, 1 = dust)
      list = L[PT.SPRAY];
      if (list.length) {
        for (let pass = 0; pass < 2; pass++) {
          ctx.fillStyle = pass === 0 ? 'rgba(200,225,245,0.8)' : pal.s.dust;
          ctx.beginPath();
          for (i = 0; i < list.length; i++) {
            p = list[i];
            if (p.color !== pass) continue;
            ctx.moveTo(p.x + p.size, p.y);
            ctx.arc(p.x, p.y, p.size, 0, TAU);
          }
          ctx.fill();
        }
      }

      // Splashes (batched)
      list = L[PT.SPLASH];
      if (list.length) {
        ctx.fillStyle = pal.s.rainSplash;
        ctx.beginPath();
        for (i = 0; i < list.length; i++) {
          p = list[i];
          ctx.rect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
        }
        ctx.fill();
      }

      // Lightning sparks (additive)
      list = L[PT.SPARK];
      if (list.length) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255,240,190,0.95)';
        ctx.beginPath();
        for (i = 0; i < list.length; i++) {
          p = list[i];
          ctx.rect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
        }
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }

      // Leaves (2 colour batches)
      list = L[PT.LEAF];
      if (list.length) {
        for (let pass = 0; pass < 2; pass++) {
          ctx.fillStyle = pass === 0 ? pal.s.leafA : pal.s.leafB;
          ctx.beginPath();
          for (i = 0; i < list.length; i++) {
            p = list[i];
            if (p.color !== pass) continue;
            const wv = p.size * (0.35 + Math.abs(Math.cos(p.rot)) * 0.9);
            ctx.moveTo(p.x + wv, p.y);
            ctx.ellipse(p.x, p.y, wv, p.size * 0.45, p.rot * 0.3, 0, TAU);
          }
          ctx.fill();
        }
      }

      // Tornado debris (3 colour batches)
      list = L[PT.DEBRIS];
      if (list.length) {
        const cols = ['rgba(92,66,40,0.95)', 'rgba(120,130,60,0.95)', 'rgba(150,130,100,0.9)'];
        for (let pass = 0; pass < 3; pass++) {
          ctx.fillStyle = cols[pass];
          ctx.beginPath();
          for (i = 0; i < list.length; i++) {
            p = list[i];
            if (p.color !== pass) continue;
            const wv = p.size * (0.3 + Math.abs(Math.cos(p.rot)));
            ctx.rect(p.x - wv * 0.5, p.y - p.size * 0.3, wv, p.size * 0.6);
          }
          ctx.fill();
        }
      }

      // Breath vapour in the cold
      list = L[PT.BREATH];
      if (list.length) {
        ctx.fillStyle = 'rgb(245,248,255)';
        for (i = 0; i < list.length; i++) {
          p = list[i];
          ctx.globalAlpha = (p.life / p.maxLife) * 0.55;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, TAU);
          ctx.fill();
        }
      }

      // Sleeping "z"s
      list = L[PT.ZZZ];
      if (list.length) {
        ctx.fillStyle = 'rgb(255,255,255)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (i = 0; i < list.length; i++) {
          p = list[i];
          ctx.globalAlpha = Math.min(1, p.life / p.maxLife * 1.5) * 0.9;
          ctx.font = 'bold ' + Math.max(7, p.size | 0) + 'px system-ui, sans-serif';
          ctx.fillText('z', p.x, p.y);
        }
      }

      // Sound rings (roar / trumpet)
      list = L[PT.RING];
      if (list.length) {
        ctx.strokeStyle = 'rgb(255,250,235)';
        ctx.lineWidth = lw;
        for (i = 0; i < list.length; i++) {
          p = list[i];
          ctx.globalAlpha = (p.life / p.maxLife) * 0.7;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, p.rot - 0.7, p.rot + 0.7);
          ctx.stroke();
        }
      }

      // Pollen / sunlit motes
      list = L[PT.MOTE];
      if (list.length) {
        ctx.fillStyle = pal.s.mote;
        for (i = 0; i < list.length; i++) {
          p = list[i];
          const t = p.life / p.maxLife;
          ctx.globalAlpha = Math.sin(t * Math.PI) * 0.8;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, TAU);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // Snow (single batched fill)
      list = L[PT.SNOW];
      if (list.length) {
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath();
        for (i = 0; i < list.length; i++) {
          p = list[i];
          ctx.moveTo(p.x + p.size, p.y);
          ctx.arc(p.x, p.y, p.size, 0, TAU);
        }
        ctx.fill();
      }

      // Rain streaks: two batches (normal / heavy drops)
      list = L[PT.RAIN];
      if (list.length) {
        ctx.lineCap = 'butt';
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass === 0 ? pal.s.rain : pal.s.rainHeavy;
          ctx.lineWidth = pass === 0 ? lw * 0.9 : lw * 1.4;
          ctx.beginPath();
          for (i = 0; i < list.length; i++) {
            p = list[i];
            if ((p.size > 1.2 ? 1 : 0) !== pass) continue;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022);
          }
          ctx.stroke();
        }
      }
    }
  }

  SV.ParticleSystem = ParticleSystem;
})();
