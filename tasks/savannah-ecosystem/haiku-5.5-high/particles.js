'use strict';
/* particles.js — pooled particle system.

   OBJECT POOLING
   - ParticlePool allocates every Particle exactly once (in its constructor).
   - spawn() pops a free object from a stack; when a particle dies it is pushed back.
     Nothing is allocated while the scene runs → no GC churn, memory stays flat for hours.
   - Capacity is a hard cap. When the pool is empty spawn() returns null and that effect is skipped.
   - Removal is O(1): swap with the last active element and pop, while iterating backwards. */

const PKIND = Object.freeze({ RAIN: 1, SNOW: 2, MOTE: 3, SPLASH: 4, DUST: 5, DEBRIS: 6 });

class Particle {
  constructor() {
    this.kind = 0;
    this.alive = false;
    this.x = 0; this.y = 0;
    this.vx = 0; this.vy = 0;
    this.life = 0; this.maxLife = 1;
    this.size = 1;
    this.phase = 0;
    this.aux = 0;      // kind-specific extra: rain → landing y, debris → orbit radius
  }
}

class ParticlePool {
  constructor(capacity) {
    this.capacity = capacity;
    this.free = [];
    for (let i = 0; i < capacity; i++) this.free.push(new Particle());
    this.active = [];
  }

  acquire() {
    const p = this.free.pop();
    if (p === undefined) return null;      // pool exhausted → caller skips the spawn
    p.alive = true;
    this.active.push(p);
    return p;
  }

  /** O(1) removal by index: move the last active particle into the hole. */
  releaseAt(i) {
    const p = this.active[i];
    const last = this.active.pop();
    if (last !== p) this.active[i] = last;
    p.alive = false;
    this.free.push(p);
  }

  /** Used on weather changes: every live particle goes back to the free stack. */
  releaseAll() {
    for (const p of this.active) { p.alive = false; this.free.push(p); }
    this.active.length = 0;
  }

  get count() { return this.active.length; }
}

class ParticleSystem {
  constructor(capacity = 1600) {
    this.pool = new ParticlePool(capacity);
    this.W = 1; this.H = 1; this.groundY = 1; this.u = 1;
    this.wind = 0;        // set every frame by WeatherManager; slants rain and snow
    this.vortex = null;   // {x, y, height, active} published by the Tornado so debris can spiral
  }

  setBounds(W, H, groundY, u) {
    this.W = W; this.H = H; this.groundY = groundY; this.u = u;
  }

  /** Recycle every live particle (used when the weather changes). */
  releaseAll() {
    this.pool.releaseAll();
  }

  spawn(kind, x, y, vx, vy, life, size) {
    const p = this.pool.acquire();
    if (p === null) return null;
    p.kind = kind;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.life = life; p.maxLife = life; p.size = size;
    p.phase = Math.random() * TAU;
    p.aux = 0;
    return p;
  }

  /** Advance all live particles. Iterates backwards so releases are safe. */
  update(dt) {
    const list = this.pool.active;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.life -= dt;
      if (p.life <= 0 || this._step(p, dt)) this.pool.releaseAt(i);
    }
  }

  /** Per-kind physics. Returns true when the particle should be recycled early (e.g. it hit the ground). */
  _step(p, dt) {
    const u = this.u;
    switch (p.kind) {
      case PKIND.RAIN: {
        // Horizontal velocity eases toward the wind slant.
        p.vx += (this.wind * this.H * 0.6 - p.vx) * Math.min(1, dt * 2);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y >= p.aux) {                          // landed
          if (chance(0.6)) {
            this.spawn(PKIND.SPLASH, p.x, p.aux, rand(-2, 2) * u, -rand(2, 4) * u, 0.22, Math.max(1, 0.35 * u));
          }
          return true;
        }
        return false;
      }
      case PKIND.SPLASH:
        p.vy += this.H * 3.2 * dt;                   // gravity
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        return false;
      case PKIND.SNOW:
        p.phase += dt * 2;
        p.x += (Math.sin(p.phase) * 3 * u + this.wind * this.H * 0.25) * dt;
        p.y += p.vy * dt;
        return p.y >= this.groundY;                  // settles on the grass
      case PKIND.MOTE:                               // golden dust motes in sunshine
        p.phase += dt;
        p.x += (p.vx + Math.sin(p.phase * 0.7) * u * 0.8) * dt;
        p.y += (p.vy + Math.cos(p.phase * 0.9) * u * 0.6) * dt;
        return false;
      case PKIND.DUST:                               // dust puffs at the tornado base; expand and slow
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 1 - Math.min(1, dt * 0.6);
        p.size += u * 1.5 * dt;
        return false;
      case PKIND.DEBRIS: {
        const v = this.vortex;
        if (v && v.active) {
          // VORTEX MOTION: the debris orbits the funnel axis and rises. frac goes 0→1 over its life.
          // p.vx is the angular speed (rad/s). The orbit radius grows as the particle climbs.
          const frac = 1 - p.life / p.maxLife;
          p.phase += p.vx * dt;
          const r = p.aux * (1 + frac * 0.8);
          p.x = v.x + Math.cos(p.phase) * r;
          p.y = v.y - frac * v.height + Math.sin(p.phase) * r * 0.25;
        } else {
          p.vy += this.H * 1.5 * dt;                 // no active vortex → plain fall
          p.y += p.vy * dt;
        }
        return false;
      }
      default:
        return false;
    }
  }

  draw(ctx) {
    const list = this.pool.active, u = this.u;
    ctx.save();
    ctx.lineCap = 'round';

    // 1) Rain streaks: one path, one stroke (batched to keep draw calls low).
    ctx.lineWidth = Math.max(1, 0.28 * u);
    ctx.strokeStyle = 'rgba(190,210,236,0.6)';
    ctx.beginPath();
    for (const p of list) {
      if (p.kind !== PKIND.RAIN) continue;
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
    }
    ctx.stroke();

    // 2) Splashes (batched dots).
    ctx.fillStyle = 'rgba(220,235,255,0.8)';
    ctx.beginPath();
    for (const p of list) {
      if (p.kind !== PKIND.SPLASH) continue;
      ctx.moveTo(p.x + p.size, p.y);
      ctx.arc(p.x, p.y, p.size, 0, TAU);
    }
    ctx.fill();

    // 3) Snowflakes (batched).
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    for (const p of list) {
      if (p.kind !== PKIND.SNOW) continue;
      ctx.moveTo(p.x + p.size, p.y);
      ctx.arc(p.x, p.y, p.size, 0, TAU);
    }
    ctx.fill();

    // 4) Per-particle alpha effects.
    for (const p of list) {
      if (p.kind === PKIND.MOTE) {
        const a = clamp(p.life, 0, 1) * (0.55 + 0.45 * Math.sin(p.phase * 3));
        ctx.fillStyle = `rgba(255,226,130,${clamp(a, 0, 1).toFixed(2)})`;
      } else if (p.kind === PKIND.DUST) {
        ctx.fillStyle = `rgba(176,140,96,${(clamp(p.life / p.maxLife, 0, 1) * 0.45).toFixed(2)})`;
      } else if (p.kind === PKIND.DEBRIS) {
        ctx.fillStyle = 'rgba(58,50,44,0.9)';
      } else {
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.5, p.size), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}
