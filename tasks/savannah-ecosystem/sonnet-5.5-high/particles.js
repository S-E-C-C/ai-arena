'use strict';
/* ==========================================================================
 * particles.js — pooled particle system.
 *
 * One Particle class represents every kind of particle (rain, snow, splash,
 * ripple, dust, tornado debris, pollen motes, water drops, sparks). Particles
 * are preallocated in an ObjectPool, live in an `active` array and are
 * removed with swap-remove, so nothing is allocated or freed at runtime.
 * ========================================================================== */

const PK = Object.freeze({
  RAIN: 0, SNOW: 1, SPLASH: 2, RIPPLE: 3, DUST: 4, DEBRIS: 5, MOTE: 6, DROP: 7, SPARK: 8,
});
const PK_COUNT = 9;
/** Kinds that belong to one specific weather and must be recycled when the weather changes. */
const WEATHER_KINDS = [PK.RAIN, PK.SNOW, PK.SPLASH, PK.RIPPLE, PK.DEBRIS, PK.MOTE];

class Particle {
  constructor() { this.reset(); }
  reset() {
    this.kind = -1;
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.life = 0; this.maxLife = 1;
    this.size = 1; this.rot = 0; this.vr = 0;
    this.a = 0;      // generic angle / phase
    this.h = 0;      // height inside tornado
    this.rf = 1;     // radius factor (tornado) or base alpha (dust)
    this.landY = 0;  // y where a falling particle hits the ground
    this.fade = 1;   // 1 → 0 while retiring
    this.retiring = false;
    this.free = false; // debris that left the tornado
    this.col = 0; this.z = 1; this.dx = 0; this.dy = 1;
  }
}

class ParticleSystem {
  constructor(world, capacity) {
    this.world = world;
    this.pool = new ObjectPool(() => new Particle(), (p) => p.reset(), capacity);
    this.active = [];
    this.counts = new Int32Array(PK_COUNT);
  }

  get activeCount() { return this.active.length; }

  /** Take a particle from the pool (null when exhausted → spawn is skipped). */
  spawn(kind) {
    const p = this.pool.acquire();
    if (!p) return null;
    p.kind = kind;
    this.active.push(p);
    this.counts[kind]++;
    return p;
  }

  /** Recycle every weather-specific particle whose kind is not in `keep`. */
  retireExcept(keep) {
    const a = this.active;
    for (let i = 0; i < a.length; i++) {
      const p = a[i];
      if (WEATHER_KINDS.indexOf(p.kind) !== -1 && keep.indexOf(p.kind) === -1) p.retiring = true;
    }
  }

  /** Hard clear (returns everything to the pool). */
  clear() {
    for (let i = this.active.length - 1; i >= 0; i--) this.pool.release(this.active[i]);
    this.active.length = 0;
    this.counts.fill(0);
  }

  update(dt) {
    const a = this.active;
    // Iterate backwards so swap-remove never skips an unprocessed element.
    for (let i = a.length - 1; i >= 0; i--) {
      const p = a[i];
      if (!this.step(p, dt)) {
        const last = a.pop();
        if (last !== p) a[i] = last;
        this.counts[p.kind]--;
        this.pool.release(p);
      }
    }
  }

  /** Advance one particle. Returns false when it should be recycled. */
  step(p, dt) {
    if (p.retiring) {
      p.fade -= dt * 3.5;
      if (p.fade <= 0) return false;
    }
    switch (p.kind) {
      case PK.RAIN:
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.y >= p.landY) {
          if (!p.retiring && this.counts[PK.SPLASH] < 260 && Math.random() < 0.3) this.spawnSplash(p.x, p.landY);
          return false;
        }
        return true;
      case PK.SNOW:
        p.a += dt * 1.6;
        p.x += (p.vx + Math.sin(p.a) * 16) * dt; p.y += p.vy * dt;
        return p.y < p.landY;
      case PK.SPLASH:
      case PK.RIPPLE:
        p.life -= dt;
        return p.life > 0;
      case PK.DUST: {
        const d = 1 - 0.9 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= d; p.vy *= d;
        p.life -= dt;
        return p.life > 0;
      }
      case PK.MOTE:
        p.a += dt;
        p.x += (p.vx + Math.sin(p.a * 0.9) * 7) * dt;
        p.y += (p.vy + Math.cos(p.a * 1.3) * 5) * dt;
        p.life -= dt;
        return p.life > 0;
      case PK.DROP:
      case PK.SPARK:
        p.vy += (p.kind === PK.DROP ? 520 : 380) * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.life -= dt;
        return p.life > 0 && p.y < p.landY;
      case PK.DEBRIS:
        return this.stepDebris(p, dt);
    }
    return false;
  }

  /** Tornado debris: spirals up the funnel, then is flung out and falls. */
  stepDebris(p, dt) {
    const tor = this.world.weather.tornado;
    p.rot += p.vr * dt;
    if (!p.free && !tor.active) p.free = true; // tornado vanished → let debris drop
    if (p.free) {
      p.vy += 240 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.life -= dt;
      return p.life > 0 && p.y < this.world.H + 20;
    }
    const k = clamp(p.h / tor.height, 0, 1);
    p.a += (5.2 + 3.2 * (1 - k)) * dt; // inner/lower layers spin faster
    p.h += (65 + 80 * (1 - k)) * dt;
    const r = tor.radiusAt(k) * p.rf;
    p.x = tor.xAt(k) + Math.cos(p.a) * r;
    p.y = tor.y - p.h + Math.sin(p.a) * r * 0.22;
    if (k >= 1) { // fling away tangentially
      p.free = true;
      p.vx = -Math.sin(p.a) * r * 4.5 + tor.vx;
      p.vy = -110 - Math.random() * 60;
      p.life = 1.6;
    }
    return true;
  }

  /* ------------------------------------------------------------------ *
   * Spawn helpers
   * ------------------------------------------------------------------ */
  spawnRain(heavy, wind) {
    const p = this.spawn(PK.RAIN);
    if (!p) return;
    const w = this.world;
    const z = Math.random(); // 0 = far, 1 = near (parallax: near drops are faster/longer)
    const speed = 560 + 520 * z + (heavy ? 160 : 0);
    p.vx = wind * 190 * (0.6 + 0.4 * z);
    p.vy = speed;
    const len = Math.hypot(p.vx, p.vy);
    p.dx = p.vx / len; p.dy = p.vy / len;
    p.size = 9 + 15 * z;
    p.z = z;
    p.landY = w.horizon + (w.H - w.horizon) * (0.04 + 0.96 * z);
    p.y = -30 - Math.random() * 140;
    const drift = (p.vx / p.vy) * (p.landY - p.y);
    p.x = rand(-0.08 * w.W - drift, 1.08 * w.W - drift);
  }

  spawnSnow(wind) {
    const p = this.spawn(PK.SNOW);
    if (!p) return;
    const w = this.world;
    const z = Math.random();
    p.z = z;
    p.size = 1.1 + 2.4 * z;
    p.vx = wind * 60 * (0.5 + z);
    p.vy = 34 + 56 * z;
    p.a = Math.random() * TAU;
    p.landY = w.horizon + (w.H - w.horizon) * (0.04 + 0.96 * z);
    p.y = -10 - Math.random() * 40;
    p.x = rand(-0.1 * w.W, 1.1 * w.W);
  }

  spawnSplash(x, y) {
    const p = this.spawn(PK.SPLASH);
    if (!p) return;
    p.x = x; p.y = y; p.life = p.maxLife = 0.26; p.size = 5;
  }

  spawnRipple(x, y, maxR) {
    const p = this.spawn(PK.RIPPLE);
    if (!p) return;
    p.x = x; p.y = y; p.life = p.maxLife = 0.9 + Math.random() * 0.3; p.size = maxR;
  }

  spawnDust(x, y, vx, vy, size, life, alpha) {
    const p = this.spawn(PK.DUST);
    if (!p) return;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.size = size;
    p.life = p.maxLife = life; p.rf = alpha;
  }

  spawnMote(x, y) {
    const p = this.spawn(PK.MOTE);
    if (!p) return;
    p.x = x; p.y = y; p.vx = rand(-6, 14); p.vy = rand(-8, 4);
    p.life = p.maxLife = rand(5, 10); p.a = Math.random() * TAU; p.size = rand(0.9, 1.8);
  }

  spawnDrop(x, y, vx, vy, groundY) {
    const p = this.spawn(PK.DROP);
    if (!p) return;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = p.maxLife = 1.2; p.size = rand(1.2, 2.2); p.landY = groundY;
  }

  spawnSpark(x, y, groundY) {
    const p = this.spawn(PK.SPARK);
    if (!p) return;
    const a = rand(Math.PI * 1.1, Math.PI * 1.9), s = rand(60, 200);
    p.x = x; p.y = y; p.vx = Math.cos(a) * s; p.vy = Math.sin(a) * s;
    p.life = p.maxLife = rand(0.35, 0.8); p.size = rand(1, 2.2); p.landY = groundY + 6;
  }

  spawnDebris(tor) {
    const p = this.spawn(PK.DEBRIS);
    if (!p) return;
    p.a = Math.random() * TAU;
    p.h = Math.random() * 20;
    p.rf = 0.55 + Math.random() * 0.6;
    p.size = 2 + Math.random() * 3.2;
    p.vr = (Math.random() - 0.5) * 16;
    p.rot = Math.random() * TAU;
    p.col = Math.random() < 0.5 ? 0 : 1;
    p.free = false;
  }

  /* ------------------------------------------------------------------ *
   * Rendering — particles are batched per kind into as few paths as possible.
   * ------------------------------------------------------------------ */
  draw(ctx) {
    const a = this.active, c = this.counts, pal = this.world.env.pal, wp = this.world.weather.p;
    const n = a.length;

    if (c[PK.RAIN]) {
      const base = clamp(0.26 + wp.rain / 1800, 0.26, 0.62);
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = a[i];
          if (p.kind !== PK.RAIN || (p.z > 0.55) !== (pass === 1)) continue;
          const l = p.size * p.fade;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.dx * l, p.y - p.dy * l);
        }
        ctx.strokeStyle = pass ? `rgba(214,228,248,${base + 0.2})` : `rgba(190,208,232,${base * 0.75})`;
        ctx.lineWidth = pass ? 1.6 : 1.1;
        ctx.stroke();
      }
    }

    if (c[PK.SNOW]) {
      ctx.fillStyle = 'rgba(255,255,255,0.93)';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = a[i];
        if (p.kind !== PK.SNOW) continue;
        const r = p.size * p.fade;
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, TAU);
      }
      ctx.fill();
    }

    if (c[PK.SPLASH]) {
      ctx.strokeStyle = 'rgba(225,238,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = a[i];
        if (p.kind !== PK.SPLASH) continue;
        const t = 1 - p.life / p.maxLife, r = (1.5 + t * 5) * p.fade;
        ctx.moveTo(p.x + r, p.y);
        ctx.ellipse(p.x, p.y, r, r * 0.4, 0, 0, TAU);
        // tiny droplets flying up
        ctx.moveTo(p.x - r * 0.5, p.y - t * 5);
        ctx.lineTo(p.x - r * 0.5, p.y - t * 5 - 2);
        ctx.moveTo(p.x + r * 0.5, p.y - t * 6);
        ctx.lineTo(p.x + r * 0.5, p.y - t * 6 - 2);
      }
      ctx.stroke();
    }

    if (c[PK.RIPPLE]) {
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass ? 'rgba(235,245,255,0.22)' : 'rgba(235,245,255,0.5)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = a[i];
          if (p.kind !== PK.RIPPLE) continue;
          const t = 1 - p.life / p.maxLife;
          if ((t > 0.5) !== (pass === 1)) continue;
          const r = p.size * (0.15 + t * 0.85) * p.fade;
          ctx.moveTo(p.x + r, p.y);
          ctx.ellipse(p.x, p.y, r, r * 0.3, 0, 0, TAU);
        }
        ctx.stroke();
      }
    }

    if (c[PK.DUST]) {
      ctx.fillStyle = css(pal.dust);
      for (let i = 0; i < n; i++) {
        const p = a[i];
        if (p.kind !== PK.DUST) continue;
        const k = p.life / p.maxLife;
        ctx.globalAlpha = p.rf * k * p.fade;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 + (1 - k) * 1.4), 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (c[PK.DEBRIS]) {
      ctx.lineCap = 'round';
      for (let col = 0; col < 2; col++) {
        ctx.strokeStyle = col ? css(pal.debrisB) : css(pal.debrisA);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = a[i];
          if (p.kind !== PK.DEBRIS || p.col !== col) continue;
          const cx = Math.cos(p.rot) * p.size * p.fade, sy = Math.sin(p.rot) * p.size * p.fade;
          ctx.moveTo(p.x - cx, p.y - sy);
          ctx.lineTo(p.x + cx, p.y + sy);
        }
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    }

    if (c[PK.MOTE]) {
      ctx.fillStyle = 'rgb(255,246,200)';
      for (let i = 0; i < n; i++) {
        const p = a[i];
        if (p.kind !== PK.MOTE) continue;
        const k = p.life / p.maxLife;
        ctx.globalAlpha = Math.min(1, k * 4, (1 - k) * 4) * (0.45 + 0.4 * Math.sin(p.a * 3)) * p.fade;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (c[PK.DROP]) {
      ctx.fillStyle = 'rgba(190,228,255,0.9)';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = a[i];
        if (p.kind !== PK.DROP) continue;
        ctx.moveTo(p.x + p.size, p.y);
        ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
    }

    if (c[PK.SPARK]) {
      ctx.fillStyle = 'rgba(255,244,190,0.95)';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = a[i];
        if (p.kind !== PK.SPARK) continue;
        ctx.moveTo(p.x + p.size, p.y);
        ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
    }
  }
}
