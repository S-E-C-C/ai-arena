'use strict';
/* =============================================================================
 * particles.js — one pooled ParticleSystem for every transient effect:
 * rain, splashes, snow, dust, tornado debris, leaves, elephant spray,
 * puddle ripples, ground mist and lightning sparks.
 *
 * Every particle is a plain pre-allocated `Particle` owned by an ObjectPool.
 * update() iterates the live slice backwards and swap-releases dead ones.
 * draw() buckets live indices by type once per frame (Int32Array buckets,
 * no allocation) so each type can be drawn in one batched path / style.
 * ========================================================================== */

const PType = Object.freeze({
  RAIN: 0, SPLASH: 1, SNOW: 2, DUST: 3, DEBRIS: 4,
  LEAF: 5, SPRAY: 6, RIPPLE: 7, MIST: 8, SPARK: 9, COUNT: 10,
});

class Particle {
  constructor() { this.reset(); }
  reset() {
    this.type = 0;
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.age = 0; this.life = 1;
    this.size = 1; this.len = 0; this.alpha = 1;
    this.rot = 0; this.vr = 0;
    this.phase = 0; this.wobble = 0;
    this.ground = 0;          // y where the particle lands / dies
    this.mode = 0;            // DEBRIS: 0 = orbiting the funnel, 1 = free flight
    this.rad = 0; this.ang = 0; this.h = 0;   // DEBRIS orbit parameters
    this.tint = 0;            // palette index for debris/leaves
  }
}

const DEBRIS_COLORS = ['#7f9a3a', '#c9a84a', '#6b4a2b', '#9bb15a'];

class ParticleSystem {
  constructor(capacity = 2000, maxCapacity = 5000) {
    this.pool = new ObjectPool(() => new Particle(), capacity, maxCapacity);
    this.wind = 0;              // px/s (already multiplied by world.unit)
    this.gravity = 900;
    this.unit = 1;
    this.width = 0; this.height = 0;
    this.groundTop = 0; this.groundBottom = 0;
    this.tornado = null;        // Tornado instance (or null) for suction
    this.onRainHit = null;      // (x, y) => void   hook for puddles/ripples
    this.rainAcc = 0; this.snowAcc = 0; this.dustAcc = 0; this.mistAcc = 0;
    this._buckets = [];
    this._counts = new Int32Array(PType.COUNT);
    for (let t = 0; t < PType.COUNT; t++) this._buckets.push(new Int32Array(maxCapacity));
  }

  configure(world) {
    this.unit = world.unit; this.width = world.width; this.height = world.height;
    this.groundTop = world.groundTop; this.groundBottom = world.groundBottom;
  }

  get count() { return this.pool.activeCount; }
  clear() { this.pool.releaseAll(); }

  spawn(type) {
    const p = this.pool.acquire();
    if (!p) return null;
    p.reset(); p.type = type;
    return p;
  }

  /* ------------------------------ emitters ------------------------------ */

  /** Spawn `n` raindrops above the viewport; `heavy` makes longer, faster streaks. */
  emitRain(n, heavy) {
    const u = this.unit, W = this.width;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.RAIN); if (!p) return;
      // pre-shift spawn x against the wind so drops cover the whole screen
      p.x = rand(-0.15, 1.15) * W - this.wind * 0.45;
      p.y = rand(-70, -4) * u;
      p.ground = rand(this.groundTop, this.groundBottom + 8 * u);
      const depth = depthT(this, p.ground);              // perspective: far drops are smaller/slower
      p.vx = rand(-15, 15) * u;
      p.vy = rand(heavy ? 900 : 680, heavy ? 1250 : 920) * u * lerp(0.72, 1.08, depth);
      p.len = rand(9, 16) * u * (heavy ? 1.6 : 1) * lerp(0.55, 1.1, depth);
      p.size = heavy ? rand(1.0, 1.7) : rand(0.7, 1.2);
      p.life = 6;
    }
  }

  emitSnow(n) {
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.SNOW); if (!p) return;
      p.x = rand(-0.1, 1.1) * this.width;
      p.y = rand(-40, -4) * u;
      p.ground = rand(this.groundTop, this.groundBottom + 6 * u);
      const depth = depthT(this, p.ground);
      p.vx = rand(-8, 8) * u;
      p.vy = rand(38, 85) * u * lerp(0.7, 1.1, depth);
      p.size = rand(1.1, 3.1) * u * lerp(0.7, 1.1, depth);
      p.phase = rand(TAU); p.wobble = rand(1.4, 3.2);
      p.life = 40;
    }
  }

  emitDust(n, x0, x1, y0, y1) {
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.DUST); if (!p) return;
      p.x = rand(x0, x1); p.y = rand(y0, y1);
      p.vx = rand(8, 40) * u; p.vy = rand(-16, -4) * u;
      p.size = rand(1.5, 4.5) * u; p.life = rand(1.8, 4.2);
      p.alpha = rand(0.12, 0.35);
    }
  }

  emitMist(n) {
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.MIST); if (!p) return;
      p.x = rand(-120, this.width + 120); p.y = rand(this.groundTop - 20 * u, this.groundBottom);
      p.vx = rand(-6, 6) * u; p.vy = rand(-7, -2) * u;
      p.size = rand(45, 110) * u; p.life = rand(4, 7); p.alpha = rand(0.05, 0.11);
    }
  }

  emitSplash(x, y, n) {
    if (this.pool.load > 0.85) return;          // low priority: skip under pressure
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.SPLASH); if (!p) return;
      p.x = x; p.y = y;
      p.vx = rand(-60, 60) * u; p.vy = rand(-150, -60) * u;
      p.size = rand(0.7, 1.4) * u; p.life = rand(0.16, 0.3);
    }
  }

  emitRipple(x, y, size) {
    if (this.pool.load > 0.9) return;
    const p = this.spawn(PType.RIPPLE); if (!p) return;
    p.x = x; p.y = y; p.size = (size || rand(7, 14)) * this.unit; p.life = rand(0.6, 1.0);
  }

  /** Water sprayed by an elephant's trunk. dir = +1 / -1 (facing). */
  emitSpray(x, y, n, dir) {
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.SPRAY); if (!p) return;
      p.x = x; p.y = y; p.ground = y + rand(10, 40) * u;
      p.vx = dir * rand(20, 90) * u + rand(-20, 20) * u; p.vy = rand(-190, -90) * u;
      p.size = rand(0.8, 1.8) * u; p.life = 1.2;
    }
  }

  /** Grass / twigs sucked into the tornado funnel (orbit mode). */
  emitDebris(n, tor) {
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.DEBRIS); if (!p) return;
      p.mode = 0; p.ang = rand(TAU); p.vr = rand(5, 9) * tor.spinDir;
      p.rad = rand(0.55, 1.15); p.h = rand(0, 0.12); p.vy = rand(0.22, 0.5); // climb rate in funnel-heights/s
      p.tint = randInt(0, DEBRIS_COLORS.length - 1);
      p.len = rand(4, 9) * u; p.rot = rand(TAU); p.life = 14;
      p.ground = rand(this.groundTop, this.groundBottom);
      p.x = tor.x; p.y = tor.baseY;
    }
  }

  /** A leaf torn from a tree canopy by strong wind. */
  emitLeaf(x, y) {
    const p = this.spawn(PType.LEAF); if (!p) return;
    const u = this.unit;
    p.x = x; p.y = y; p.vx = this.wind * rand(0.6, 1.2) + rand(-20, 20) * u; p.vy = rand(-30, 10) * u;
    p.rot = rand(TAU); p.vr = rand(-6, 6); p.len = rand(3, 6) * u; p.tint = randInt(0, 3);
    p.phase = rand(TAU); p.life = rand(3, 6); p.ground = rand(this.groundTop, this.groundBottom);
  }

  emitSpark(x, y, n) {
    const u = this.unit;
    for (let k = 0; k < n; k++) {
      const p = this.spawn(PType.SPARK); if (!p) return;
      p.x = x; p.y = y; p.ground = y + rand(0, 4) * u;
      p.vx = rand(-140, 140) * u; p.vy = rand(-260, -40) * u;
      p.size = rand(1, 2.6) * u; p.life = rand(0.3, 0.8);
    }
  }

  /* ------------------------------- update ------------------------------- */

  /** Tornado suction: swirl + inward pull + lift, strongest near the funnel core. */
  _tornadoPull(p, tor, dt, k) {
    const dx = p.x - tor.x, dy = p.y - tor.midY;
    const r = tor.influenceRadius;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) return;
    const d = Math.sqrt(d2) + 0.001;
    const s = (1 - d / r) * tor.strength * k;
    const u = this.unit;
    p.vx += ((-dy / d) * tor.spinDir * 520 * u * s - (dx / d) * 260 * u * s) * dt;
    p.vy += (-(dy / d) * 120 * u * s - 640 * u * s) * dt;
  }

  update(dt) {
    const pool = this.pool, items = pool.items;
    const wind = this.wind, u = this.unit, g = this.gravity * u;
    const tor = this.tornado && this.tornado.active ? this.tornado : null;
    const W = this.width;
    for (let i = pool.activeCount - 1; i >= 0; i--) {
      const p = items[i];
      p.age += dt;
      let dead = p.age >= p.life;
      switch (p.type) {
        case PType.RAIN:
          if (tor) this._tornadoPull(p, tor, dt, 0.5);
          p.x += (p.vx + wind) * dt; p.y += p.vy * dt;
          if (p.y >= p.ground && p.vy > 0) {
            this.emitSplash(p.x, p.ground, p.size > 1.2 ? 2 : 1);
            if (this.onRainHit) this.onRainHit(p.x, p.ground);
            dead = true;
          } else if (p.x > W + 60 || p.x < -260 || p.y < -200) dead = true;
          break;
        case PType.SPLASH:
          p.vy += g * 0.7 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
          break;
        case PType.SNOW:
          if (tor) this._tornadoPull(p, tor, dt, 0.8);
          p.phase += p.wobble * dt;
          p.x += (p.vx + wind * 0.45 + Math.sin(p.phase) * 13 * u) * dt;
          p.y += p.vy * dt;
          if (p.y >= p.ground) dead = true;
          else if (p.x > W + 60) p.x = -40;
          else if (p.x < -60) p.x = W + 40;
          else if (p.y < -200) dead = true;
          break;
        case PType.DUST:
          if (tor) this._tornadoPull(p, tor, dt, 1.2);
          p.x += (p.vx + wind * 0.8) * dt; p.y += p.vy * dt; p.vy -= 8 * u * dt;
          if (p.x > W + 80 || p.y < -100) dead = true;
          break;
        case PType.MIST:
          p.x += (p.vx + wind * 0.25) * dt; p.y += p.vy * dt;
          break;
        case PType.DEBRIS:
          if (p.mode === 0 && tor) {
            // ride the funnel: orbit at a radius proportional to the funnel width at this height
            p.ang += p.vr * dt; p.h += p.vy * dt; p.rot += p.vr * 1.5 * dt;
            const fw = tor.widthAt(p.h);
            p.x = tor.centerAt(p.h) + Math.cos(p.ang) * fw * p.rad;
            p.y = tor.baseY - (tor.baseY - tor.topY) * p.h + Math.sin(p.ang) * fw * 0.18;
            if (p.h >= 1) {                                   // flung out of the funnel top
              p.mode = 1;
              p.vx = -Math.sin(p.ang) * fw * p.vr * 0.5 + wind;
              p.vy = -rand(40, 120) * u;
              p.life = p.age + rand(1.4, 2.6);
            }
          } else {
            if (p.mode === 0) { p.mode = 1; p.vx = rand(-40, 40) * u; p.vy = rand(-20, 20) * u; p.life = p.age + rand(1, 2.2); }
            p.vy += g * 0.35 * dt; p.vx += (wind - p.vx) * 0.8 * dt;
            p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
            if (p.y >= p.ground) dead = true;
          }
          break;
        case PType.LEAF:
          if (tor) this._tornadoPull(p, tor, dt, 1.0);
          p.phase += 4 * dt;
          p.vy += g * 0.25 * dt; p.vy = Math.min(p.vy, 90 * u);
          p.vx += (wind - p.vx) * 1.2 * dt;
          p.x += (p.vx + Math.sin(p.phase) * 20 * u) * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
          if (p.y >= p.ground || p.x > W + 80) dead = true;
          break;
        case PType.SPRAY:
          p.vy += g * 0.8 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.y >= p.ground) dead = true;
          break;
        case PType.SPARK:
          p.vy += g * 0.9 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
          if (p.y >= p.ground && p.vy > 0) { p.vy *= -0.4; p.y = p.ground; }
          break;
        case PType.RIPPLE:
          break;
      }
      if (dead) pool.releaseAt(i);
    }
  }

  /* -------------------------------- draw -------------------------------- */

  _bucket() {
    const counts = this._counts; counts.fill(0);
    const items = this.pool.items, n = this.pool.activeCount, b = this._buckets;
    for (let i = 0; i < n; i++) { const t = items[i].type; b[t][counts[t]++] = i; }
  }

  draw(ctx) {
    if (this.pool.activeCount === 0) return;
    this._bucket();
    const items = this.pool.items, b = this._buckets, c = this._counts, u = this.unit, wind = this.wind;
    ctx.save();
    ctx.lineCap = 'round';

    /* mist — big soft discs, drawn first so everything else sits on top */
    if (c[PType.MIST]) {
      ctx.fillStyle = '#c9d2dc';
      for (let k = 0; k < c[PType.MIST]; k++) {
        const p = items[b[PType.MIST][k]];
        const fade = Math.sin(Math.PI * clamp(p.age / p.life, 0, 1));
        ctx.globalAlpha = p.alpha * fade;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, p.size, p.size * 0.45, 0, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /* ripples */
    if (c[PType.RIPPLE]) {
      ctx.strokeStyle = '#eaf4ff'; ctx.lineWidth = Math.max(1, 1.1 * u);
      for (let k = 0; k < c[PType.RIPPLE]; k++) {
        const p = items[b[PType.RIPPLE][k]];
        const t = clamp(p.age / p.life, 0, 1);
        ctx.globalAlpha = (1 - t) * 0.55;
        const rx = 2 * u + p.size * t;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, rx, rx * 0.35, 0, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /* dust */
    if (c[PType.DUST]) {
      ctx.fillStyle = '#e3c88f';
      for (let k = 0; k < c[PType.DUST]; k++) {
        const p = items[b[PType.DUST][k]];
        const t = clamp(p.age / p.life, 0, 1);
        ctx.globalAlpha = p.alpha * Math.sin(Math.PI * t);
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 + t * 0.8), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /* debris + leaves — short strokes grouped by colour */
    if (c[PType.DEBRIS] || c[PType.LEAF]) {
      ctx.lineWidth = Math.max(1, 1.8 * u);
      for (let col = 0; col < DEBRIS_COLORS.length; col++) {
        ctx.strokeStyle = DEBRIS_COLORS[col];
        ctx.beginPath(); let any = false;
        for (let pass = 0; pass < 2; pass++) {
          const type = pass === 0 ? PType.DEBRIS : PType.LEAF;
          for (let k = 0; k < c[type]; k++) {
            const p = items[b[type][k]];
            if (p.tint !== col) continue;
            const cs = Math.cos(p.rot) * p.len, sn = Math.sin(p.rot) * p.len;
            ctx.moveTo(p.x - cs * 0.5, p.y - sn * 0.5); ctx.lineTo(p.x + cs * 0.5, p.y + sn * 0.5);
            any = true;
          }
        }
        if (any) ctx.stroke();
      }
    }

    /* rain streaks — one path, one stroke */
    if (c[PType.RAIN]) {
      ctx.strokeStyle = 'rgba(205,222,245,0.55)'; ctx.lineWidth = Math.max(0.8, 1.1 * u);
      ctx.beginPath();
      for (let k = 0; k < c[PType.RAIN]; k++) {
        const p = items[b[PType.RAIN][k]];
        const vx = p.vx + wind, vy = p.vy;
        const inv = p.len / (Math.sqrt(vx * vx + vy * vy) + 1e-3);
        ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - vx * inv, p.y - vy * inv);
      }
      ctx.stroke();
    }

    /* splashes + spray + sparks — small discs */
    if (c[PType.SPLASH]) {
      ctx.fillStyle = 'rgba(225,238,255,0.7)'; ctx.beginPath();
      for (let k = 0; k < c[PType.SPLASH]; k++) {
        const p = items[b[PType.SPLASH][k]];
        ctx.moveTo(p.x + p.size, p.y); ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
    }
    if (c[PType.SPRAY]) {
      ctx.fillStyle = 'rgba(190,225,255,0.85)'; ctx.beginPath();
      for (let k = 0; k < c[PType.SPRAY]; k++) {
        const p = items[b[PType.SPRAY][k]];
        ctx.moveTo(p.x + p.size, p.y); ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
    }
    if (c[PType.SPARK]) {
      ctx.fillStyle = '#fff4b0';
      for (let k = 0; k < c[PType.SPARK]; k++) {
        const p = items[b[PType.SPARK][k]];
        ctx.globalAlpha = 1 - clamp(p.age / p.life, 0, 1);
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /* snow — one white path */
    if (c[PType.SNOW]) {
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.beginPath();
      for (let k = 0; k < c[PType.SNOW]; k++) {
        const p = items[b[PType.SNOW][k]];
        ctx.moveTo(p.x + p.size, p.y); ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      ctx.fill();
    }
    ctx.restore();
  }
}
