'use strict';
/* ------------------------------------------------------------------
 * particles.js — pooled particle system for all weather effects.
 *
 * One ParticleSystem owns ONE ObjectPool of Particle objects.  Active
 * particles live in a dense array; removal is swap-with-last so there is
 * never any array splicing.  Rendering is batched per particle type so
 * a thousand raindrops cost a single stroke() call.
 * ------------------------------------------------------------------ */

const PType = Object.freeze({
  RAIN: 0,    // falling streak, spawns a SPLASH when it lands
  SNOW: 1,    // drifting flake, settles then melts (fades)
  SPLASH: 2,  // expanding ring on the ground
  DUST: 3,    // wind-blown dust / leaf puff (c = 1 → leaf variant)
  DEBRIS: 4,  // grass & dirt orbiting the tornado funnel
  SPRAY: 5,   // water droplets (elephant trunk spray, puddle kicks)
  SPARK: 6,   // lightning impact sparks
  RIPPLE: 7   // ring on water surface
});

class Particle {
  constructor() { this.reset(); }
  reset() {
    this.type = 0;
    this.x = 0; this.y = 0;
    this.vx = 0; this.vy = 0;
    this.life = 0; this.maxLife = 1;
    this.size = 1; this.alpha = 1;
    this.fading = false;   // true → alpha ramps down, then released (used on weather switch)
    this.gy = 0;           // ground y where this particle lands
    this.a = 0; this.b = 0; this.c = 0; // type-specific scratch values
  }
}

class ParticleSystem {
  constructor(capacity = 2600) {
    this.pool = new ObjectPool(() => new Particle(), capacity);
    this.active = [];
    this.counts = new Int32Array(8);
    this.dropped = 0; // spawn requests refused because the pool was full
    this._tmp = [0, 0];
  }

  get activeCount() { return this.active.length; }
  get capacity() { return this.pool.capacity; }

  spawn(type) {
    const p = this.pool.acquire();
    if (!p) { this.dropped++; return null; }
    p.reset();
    p.type = type;
    this.active.push(p);
    return p;
  }

  _release(i) {
    const p = this.active[i];
    const last = this.active.pop();
    if (i < this.active.length) this.active[i] = last;
    this.pool.release(p);
  }

  /** Gracefully retire all particles of a type (used when the weather changes). */
  fadeType(type) {
    for (let i = 0; i < this.active.length; i++) {
      const p = this.active[i];
      if (p.type === type) p.fading = true;
    }
  }

  fadeAll() { for (let i = 0; i < this.active.length; i++) this.active[i].fading = true; }

  /** Hard reset — returns every particle to the pool immediately. */
  clear() {
    for (let i = this.active.length - 1; i >= 0; i--) this.pool.release(this.active[i]);
    this.active.length = 0;
  }

  /* ------------------------------ emitters ------------------------------ */

  emitRain(env, count, heavy) {
    const s = env.s;
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.RAIN);
      if (!p) return;
      p.x = Util.rand(-env.W * 0.25, env.W * 1.1);
      p.y = Util.rand(-env.H * 0.35, -4);
      p.gy = Util.rand(env.horizon - 2, env.H + 6);
      p.vy = Util.rand(850, 1150) * s * (heavy ? 1.15 : 1);
      p.vx = env.wind * 300 * s + Util.rand(-18, 18) * s;
      p.size = heavy ? Util.rand(1.1, 1.7) : Util.rand(0.8, 1.2);
      p.alpha = Util.rand(0.35, 0.75);
      p.maxLife = 3;
    }
  }

  emitSnow(env, count) {
    const s = env.s;
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.SNOW);
      if (!p) return;
      p.x = Util.rand(-env.W * 0.2, env.W * 1.1);
      p.y = Util.rand(-env.H * 0.2, -4);
      p.gy = Util.rand(env.horizon, env.H + 4);
      p.vy = Util.rand(38, 85) * s;
      p.vx = env.wind * 70 * s;
      p.size = Util.rand(1.1, 2.6) * Util.clamp(s, 0.6, 1.5);
      p.a = Util.rand(0, TAU);          // sway phase
      p.b = Util.rand(0.8, 1.8);        // sway speed
      p.alpha = Util.rand(0.55, 0.95);
      p.maxLife = 14;
    }
  }

  emitSplash(x, y, s) {
    const p = this.spawn(PType.SPLASH);
    if (!p) return;
    p.x = x; p.y = y;
    p.size = Util.rand(3, 6) * Util.clamp(s, 0.6, 1.6);
    p.maxLife = Util.rand(0.25, 0.4);
    p.alpha = 0.6;
  }

  emitRipple(x, y, s, size) {
    const p = this.spawn(PType.RIPPLE);
    if (!p) return;
    p.x = x; p.y = y;
    p.size = (size || Util.rand(6, 14)) * Util.clamp(s, 0.6, 1.6);
    p.maxLife = Util.rand(0.6, 1.0);
    p.alpha = 0.45;
  }

  /** Wind-blown dust (or leaves when `leaf` is true) entering from the upwind edge. */
  emitDust(env, count, leaf) {
    const s = env.s;
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.DUST);
      if (!p) return;
      const fromLeft = env.wind >= 0;
      p.x = fromLeft ? Util.rand(-60, -5) : env.W + Util.rand(5, 60);
      p.y = Util.rand(env.horizon - env.H * 0.05, env.groundBottom);
      p.vx = env.wind * Util.rand(140, 260) * s + (fromLeft ? 30 : -30) * s;
      p.vy = Util.rand(-14, 6) * s;
      p.size = (leaf ? Util.rand(2.2, 4.2) : Util.rand(3, 9)) * Util.clamp(s, 0.6, 1.6);
      p.maxLife = Util.rand(2.5, 5);
      p.a = Util.rand(0, TAU);
      p.b = Util.rand(2, 5);            // spin / flutter speed
      p.c = leaf ? 1 : 0;
      p.alpha = leaf ? 0.9 : Util.rand(0.12, 0.28);
    }
  }

  /** Dust puff at an arbitrary point (tornado base, hooves). */
  emitPuff(x, y, s, count, vxBias) {
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.DUST);
      if (!p) return;
      p.x = x + Util.rand(-6, 6) * s;
      p.y = y + Util.rand(-4, 2) * s;
      p.vx = (Util.rand(-60, 60) + (vxBias || 0)) * s;
      p.vy = Util.rand(-70, -20) * s;
      p.size = Util.rand(5, 12) * Util.clamp(s, 0.6, 1.6);
      p.maxLife = Util.rand(0.8, 1.8);
      p.a = Util.rand(0, TAU);
      p.b = 1;
      p.c = 0;
      p.alpha = 0.3;
    }
  }

  /** Debris orbiting a tornado. Position is derived from the funnel every frame. */
  emitDebris(T, count) {
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.DEBRIS);
      if (!p) return;
      p.a = Util.rand(0, TAU);            // orbit angle
      p.b = Util.rand(0.7, 1.5);          // orbit radius factor
      p.c = Util.rand(0, 0.12);           // height fraction (0 = ground, 1 = cloud base)
      p.vx = Util.rand(5, 9);             // angular speed (rad/s)
      p.vy = Util.rand(0.18, 0.32);       // climb speed (height fraction / s)
      p.size = Util.rand(2, 5) * Util.clamp(T.u / 40, 0.5, 1.8);
      p.maxLife = 6;
      p.alpha = 0.9;
      p.gy = Util.rand(0, 1) < 0.5 ? 0 : 1; // colour variant (0 dirt, 1 grass)
    }
  }

  emitSpray(x, y, s, count, dirX) {
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.SPRAY);
      if (!p) return;
      p.x = x; p.y = y;
      p.vx = (dirX * Util.rand(20, 90) + Util.rand(-30, 30)) * s;
      p.vy = Util.rand(-220, -90) * s;
      p.size = Util.rand(1.2, 2.6) * Util.clamp(s, 0.6, 1.6);
      p.maxLife = Util.rand(0.6, 1.1);
      p.gy = y + Util.rand(0, 8) * s;
      p.alpha = 0.9;
    }
  }

  emitSpark(x, y, s, count) {
    for (let i = 0; i < count; i++) {
      const p = this.spawn(PType.SPARK);
      if (!p) return;
      p.x = x; p.y = y;
      p.vx = Util.rand(-160, 160) * s;
      p.vy = Util.rand(-260, -60) * s;
      p.size = Util.rand(1, 2.4) * Util.clamp(s, 0.6, 1.6);
      p.maxLife = Util.rand(0.3, 0.7);
      p.gy = y + Util.rand(0, 6) * s;
      p.alpha = 1;
    }
  }

  /* ------------------------------- update ------------------------------- */

  update(dt, env) {
    const T = env.tornado && env.tornado.scale > 0.01 ? env.tornado : null;
    const s = env.s;
    const act = this.active;
    this.counts.fill(0);

    for (let i = act.length - 1; i >= 0; i--) {
      const p = act[i];
      p.life += dt;

      if (p.fading) {
        p.alpha -= dt * 2.5;
        if (p.alpha <= 0) { this._release(i); continue; }
      }

      switch (p.type) {
        case PType.RAIN:
          if (T) this._suck(p, T, dt, s);
          p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.y >= p.gy) {
            if (!p.fading && Math.random() < env.splashChance) this.emitSplash(p.x, p.gy, s);
            this._release(i); continue;
          }
          if (p.life > p.maxLife || p.x < -env.W * 0.4 || p.x > env.W * 1.4) { this._release(i); continue; }
          break;

        case PType.SNOW:
          if (T) this._suck(p, T, dt, s);
          p.a += p.b * dt;
          p.x += (p.vx + Math.sin(p.a) * 16 * s) * dt;
          p.y += p.vy * dt;
          if (p.y >= p.gy && !p.fading) { p.fading = true; p.vx = 0; p.vy = 0; p.alpha = Math.min(p.alpha, 0.7); }
          if (p.life > p.maxLife || p.x < -env.W * 0.4 || p.x > env.W * 1.4) { this._release(i); continue; }
          break;

        case PType.SPLASH:
        case PType.RIPPLE:
          if (p.life >= p.maxLife) { this._release(i); continue; }
          break;

        case PType.DUST:
          if (T) this._suck(p, T, dt, s);
          p.a += p.b * dt;
          p.x += p.vx * dt;
          p.y += (p.vy + Math.sin(p.a) * 10 * s) * dt;
          p.vy *= (1 - 0.8 * dt);
          if (p.life >= p.maxLife || p.x < -env.W * 0.3 || p.x > env.W * 1.3) { this._release(i); continue; }
          break;

        case PType.DEBRIS:
          if (!T) { if (!p.fading) p.fading = true; }
          else {
            p.a += p.vx * dt;
            p.c += p.vy * dt;
            if (p.c > 1.02) { this._release(i); continue; }
          }
          if (p.life >= p.maxLife) { this._release(i); continue; }
          break;

        case PType.SPRAY:
        case PType.SPARK:
          p.vy += 820 * s * dt;
          p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.y >= p.gy || p.life >= p.maxLife) { this._release(i); continue; }
          break;
      }
      this.counts[p.type]++;
    }
  }

  /**
   * Tornado suction: particles inside the funnel's pull radius are dragged
   * toward its axis and lifted, so rain, snow and dust visibly swirl into it.
   */
  _suck(p, T, dt, s) {
    const dx = T.x - p.x;
    const ax = Math.abs(dx);
    const R = T.pullRadius;
    if (ax < R && p.y > T.top && p.y < T.y + 10) {
      const k = (1 - ax / R) * T.scale;
      p.vx += dx * 7 * k * dt;
      p.vy -= 1900 * s * k * dt;
      const minVy = -240 * s;
      if (p.vy < minVy) p.vy = minVy;
    }
  }

  /* -------------------------------- draw -------------------------------- */

  draw(ctx, env) {
    const act = this.active;
    const n = act.length;
    if (n === 0) return;
    const s = env.s;
    const lw = Util.clamp(s, 0.6, 1.6);
    const T = env.tornado;
    const c = this.counts;

    ctx.save();
    ctx.lineCap = 'round';

    // --- rain: one batched path (uniform alpha for speed) ---
    if (c[PType.RAIN]) {
      ctx.strokeStyle = 'rgba(205,222,245,0.55)';
      ctx.lineWidth = 1.15 * lw;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.RAIN || p.fading) continue;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.017, p.y - p.vy * 0.017);
      }
      ctx.stroke();
      // heavier drops drawn again a touch thicker for depth variety
      ctx.strokeStyle = 'rgba(225,238,255,0.5)';
      ctx.lineWidth = 1.9 * lw;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.RAIN || p.size < 1.3) continue;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.012, p.y - p.vy * 0.012);
      }
      ctx.stroke();
    }

    // --- snow: batched circles; fading (settled) flakes drawn individually ---
    if (c[PType.SNOW]) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.SNOW || p.fading) continue;
        ctx.moveTo(p.x + p.size, p.y);
        ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.SNOW || !p.fading) continue;
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // --- splashes & ripples ---
    if (c[PType.SPLASH] || c[PType.RIPPLE]) {
      ctx.lineWidth = 1 * lw;
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.SPLASH && p.type !== PType.RIPPLE) continue;
        const t = p.life / p.maxLife;
        ctx.globalAlpha = p.alpha * (1 - t);
        ctx.strokeStyle = p.type === PType.SPLASH ? 'rgba(220,235,255,1)' : 'rgba(235,245,255,1)';
        const r = p.size * (0.3 + t);
        ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.32, 0, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // --- dust & leaves ---
    if (c[PType.DUST]) {
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.DUST) continue;
        const t = p.life / p.maxLife;
        const fade = Math.sin(Math.PI * Util.clamp(t, 0, 1));
        ctx.globalAlpha = p.alpha * fade;
        if (p.c === 1) {
          ctx.fillStyle = 'rgba(126,150,60,1)';
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
          ctx.beginPath(); ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, TAU); ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = 'rgba(214,180,120,1)';
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }

    // --- tornado debris: position derived from the funnel shape ---
    if (c[PType.DEBRIS] && T) {
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.DEBRIS) continue;
        const hf = Util.clamp(p.c, 0, 1);
        const cx = T.centerXAt(hf);
        const rad = T.radiusAt(hf) * p.b;
        const x = cx + Math.cos(p.a) * rad;
        const y = T.y - hf * T.height + Math.sin(p.a) * rad * 0.22;
        ctx.globalAlpha = p.alpha * (0.5 + 0.5 * Math.cos(p.a)) ; // dim when behind the funnel
        ctx.fillStyle = p.gy === 1 ? 'rgba(130,140,70,1)' : 'rgba(120,90,60,1)';
        ctx.save(); ctx.translate(x, y); ctx.rotate(p.a * 2);
        ctx.fillRect(-p.size, -p.size * 0.35, p.size * 2, p.size * 0.7);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    // --- sprays & sparks ---
    if (c[PType.SPRAY] || c[PType.SPARK]) {
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.type !== PType.SPRAY && p.type !== PType.SPARK) continue;
        const t = p.life / p.maxLife;
        ctx.globalAlpha = p.alpha * (1 - t * t);
        ctx.fillStyle = p.type === PType.SPRAY ? 'rgba(200,230,255,1)' : 'rgba(255,245,200,1)';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }
}
