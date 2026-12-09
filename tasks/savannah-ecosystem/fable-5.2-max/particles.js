/**
 * particles.js — ObjectPool + ParticleSystem.
 *
 * Every transient thing on screen (rain, splashes, snow, tornado debris, dust,
 * sparks, pollen, leaves, spray, ripples, butterflies) is a `Particle` taken
 * from ONE fixed-capacity pool:
 *
 *   • all Particle objects are created once at start-up (no allocation later),
 *   • every particle has the same numeric fields → monomorphic, GC-free loops,
 *   • active particles live in one dense array per kind (swap-remove on death)
 *     so each kind can be drawn in a few batched canvas paths,
 *   • when the pool is exhausted spawn() returns null and emitters simply skip:
 *     the particle count has a hard upper bound, however long the page runs.
 */
(function (S) {
  'use strict';
  const { TAU, rand, clamp01 } = S.utils;

  // ------------------------------------------------------------------ ObjectPool
  /** Generic fixed-capacity LIFO pool. acquire() / release() are O(1) and never allocate. */
  class ObjectPool {
    constructor(factory, capacity) {
      this.capacity = capacity;
      this._free = new Array(capacity);
      for (let i = 0; i < capacity; i++) this._free[i] = factory(i);
      this._top = capacity;   // number of objects currently available
      this.peak = 0;          // high-water mark of simultaneously used objects
      this.denied = 0;        // acquire() calls refused because the pool was empty
      this.recycled = 0;      // how many times an object went back for reuse
    }
    get free() { return this._top; }
    get used() { return this.capacity - this._top; }
    acquire() {
      if (this._top === 0) { this.denied++; return null; }
      const obj = this._free[--this._top];
      this._free[this._top] = null;
      const used = this.capacity - this._top;
      if (used > this.peak) this.peak = used;
      return obj;
    }
    release(obj) {
      this._free[this._top++] = obj;
      this.recycled++;
    }
  }

  // ------------------------------------------------------------------ Particle
  const KIND = Object.freeze({
    RAIN: 0, SPLASH: 1, SNOW: 2, DEBRIS: 3, DUST: 4, SPARK: 5, MOTE: 6, LEAF: 7, SPRAY: 8, RIPPLE: 9, BUTTERFLY: 10,
  });
  const KIND_NAMES = ['rain', 'splash', 'snow', 'debris', 'dust', 'spark', 'mote', 'leaf', 'spray', 'ripple', 'butterfly'];

  /** One pooled particle.  Fields a–d are scratch values whose meaning depends on the kind. */
  class Particle {
    constructor() {
      this.kind = 0;
      this.alive = false;
      this.x = 0; this.y = 0;
      this.vx = 0; this.vy = 0;
      this.life = 0; this.maxLife = 1;
      this.size = 1;
      this.rot = 0; this.spin = 0;
      this.alpha = 1;
      this.fade = 1;      // 1 → 0 while a retired particle fades out
      this.retire = 0;    // fade speed (1/s); 0 = not retiring
      this.floor = 0;     // ground y where a falling particle lands
      this.depth = 1;     // 0 = far … 1 = near
      this.tint = 0;      // colour / batch bucket
      this.mode = 0;
      this.a = 0; this.b = 0; this.c = 0; this.d = 0;
    }
  }

  // batch styling tables (index = particle.tint)
  const RAIN_ALPHA = [0.3, 0.42, 0.58];
  const RAIN_WIDTH = [0.7, 1.0, 1.5];
  const SNOW_ALPHA = [0.6, 0.8, 0.96];
  const DEBRIS_COLORS = ['#3d2c20', '#a88a5e', '#5d6b34'];
  const DEBRIS_WIDTH = [2.3, 1.7, 1.4];
  const LEAF_COLORS = ['#b8862e', '#8a9a3c', '#d9a441'];
  const BUTTERFLY_COLORS = ['#ff9a2e', '#fff3d6', '#6fc3ff', '#ffd84a', '#f277a8'];

  /**
   * Secondary tornado effect: any loose particle near the funnel is dragged
   * towards the funnel axis (`pull`) and, if light enough, carried up by the
   * updraft (`lift`).
   */
  function vortexPull(p, T, dt, pull, lift) {
    const h = T.y - p.y; // height above the touchdown point
    if (h < -30 || h > T.height) return;
    const dx = p.x - T.axisX(h / T.height);
    const adx = dx < 0 ? -dx : dx;
    if (adx > T.pullRadius) return;
    const f = (1 - adx / T.pullRadius) * T.strength;
    p.vx -= (dx < 0 ? -1 : 1) * 520 * f * pull * dt;
    p.vy -= 420 * f * lift * dt;
  }

  // ------------------------------------------------------------------ ParticleSystem
  class ParticleSystem {
    constructor(capacity) {
      this.pool = new ObjectPool(() => new Particle(), capacity);
      /** active particles, one dense array per kind */
      this.lists = KIND_NAMES.map(() => []);
      this.spawned = 0;
    }

    get activeCount() { return this.pool.used; }
    count(kind) { return this.lists[kind].length; }

    /** Take a particle from the pool (or null when exhausted) and register it as active. */
    spawn(kind) {
      const p = this.pool.acquire();
      if (p === null) return null;
      p.kind = kind; p.alive = true;
      p.life = 0; p.maxLife = 1;
      p.retire = 0; p.fade = 1;
      p.mode = 0; p.tint = 0; p.alpha = 1;
      p.rot = 0; p.spin = 0; p.vx = 0; p.vy = 0;
      p.depth = 1; p.size = 1;
      this.lists[kind].push(p);
      this.spawned++;
      return p;
    }

    /** Swap-remove particle i from its list and hand it back to the pool. */
    _killAt(list, i) {
      const p = list[i];
      const last = list.pop();
      if (i < list.length) list[i] = last;
      p.alive = false;
      this.pool.release(p);
    }

    /**
     * Graceful clean-up used on weather changes: every active particle of the
     * kind fades out over `seconds` and is then recycled.
     */
    retire(kind, seconds) {
      const rate = 1 / Math.max(0.05, seconds);
      const list = this.lists[kind];
      for (let i = 0; i < list.length; i++) if (list[i].retire < rate) list[i].retire = rate;
    }

    /** Immediately recycle every particle of a kind. */
    clear(kind) {
      const list = this.lists[kind];
      while (list.length) this._killAt(list, list.length - 1);
    }
    clearAll() { for (let k = 0; k < this.lists.length; k++) this.clear(k); }

    // ---------------------------------------------------------------- emit helpers
    emitSplash(x, y, depth) {
      const p = this.spawn(KIND.SPLASH);
      if (p === null) return;
      p.x = x; p.y = y;
      p.maxLife = 0.2 + 0.12 * depth;
      p.size = 2 + 3.6 * depth;
    }

    emitRipple(x, y, size) {
      const p = this.spawn(KIND.RIPPLE);
      if (p === null) return;
      p.x = x; p.y = y; p.size = size;
      p.maxLife = rand(0.7, 1.15);
    }

    /** Soft expanding puffs. tint: 0 earth dust, 1 dark storm dust, 2 white vapour / snow, 3 water mist. */
    emitDust(x, y, count, spread, tint, power) {
      for (let i = 0; i < count; i++) {
        const p = this.spawn(KIND.DUST);
        if (p === null) return;
        p.x = x + rand(-spread, spread);
        p.y = y + rand(-spread * 0.3, spread * 0.15);
        p.vx = rand(-1, 1) * 20 * power;
        p.vy = -rand(4, 24) * power;
        p.size = rand(3, 7) * Math.sqrt(power);
        p.a = rand(7, 15) * power;          // growth (units / s)
        p.maxLife = rand(0.8, 1.7);
        p.alpha = rand(0.22, 0.42);
        p.tint = tint;
      }
    }

    /** A single small breath cloud (cold weather). */
    emitBreath(x, y, dir, scale) {
      const p = this.spawn(KIND.DUST);
      if (p === null) return;
      p.x = x; p.y = y;
      p.vx = dir * rand(9, 16);
      p.vy = -rand(3, 8);
      p.size = 1.6 * scale;
      p.a = 7 * scale;
      p.maxLife = rand(0.9, 1.3);
      p.alpha = 0.5;
      p.tint = 2;
    }

    /** Ballistic water droplets. */
    emitSpray(x, y, count, vx, vy, spread, floor) {
      for (let i = 0; i < count; i++) {
        const p = this.spawn(KIND.SPRAY);
        if (p === null) return;
        p.x = x + rand(-2, 2); p.y = y + rand(-2, 2);
        p.vx = vx + rand(-spread, spread);
        p.vy = vy + rand(-spread, spread * 0.4);
        p.size = rand(0.8, 1.7);
        p.maxLife = rand(0.5, 1.0);
        p.floor = floor;
      }
    }

    emitSparks(x, y, count, floor) {
      for (let i = 0; i < count; i++) {
        const p = this.spawn(KIND.SPARK);
        if (p === null) return;
        const ang = -rand(0.15, Math.PI - 0.15);
        const sp = rand(70, 260);
        p.x = x; p.y = y - 1;
        p.vx = Math.cos(ang) * sp;
        p.vy = Math.sin(ang) * sp;
        p.maxLife = rand(0.25, 0.7);
        p.floor = floor + 2;
      }
    }

    // ---------------------------------------------------------------- update
    /**
     * @param env shared per-frame context: { dt, left, right, bottom, wind,
     *            gravity, tornado (or null) }
     */
    update(env) {
      this._updateRain(env);
      this._updateSimpleLife(this.lists[KIND.SPLASH], env.dt);
      this._updateSimpleLife(this.lists[KIND.RIPPLE], env.dt);
      this._updateSnow(env);
      this._updateDebris(env);
      this._updateDust(env);
      this._updateBallistic(this.lists[KIND.SPARK], env, 1);
      this._updateBallistic(this.lists[KIND.SPRAY], env, 0.8);
      this._updateMotes(env);
      this._updateLeaves(env);
      this._updateButterflies(env);
    }

    _updateRain(env) {
      const list = this.lists[KIND.RAIN];
      const dt = env.dt, left = env.left - 140, right = env.right + 140, T = env.tornado;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        if (p.retire > 0) { p.fade -= p.retire * dt; if (p.fade <= 0) { this._killAt(list, i); continue; } }
        if (T !== null) vortexPull(p, T, dt, 1, 0);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y >= p.floor) {
          if (p.mode === 1) this.emitSplash(p.x, p.floor, p.depth);
          this._killAt(list, i);
        } else if (p.x < left || p.x > right) {
          this._killAt(list, i);
        }
      }
    }

    _updateSimpleLife(list, dt) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        if (p.life >= p.maxLife) this._killAt(list, i);
      }
    }

    _updateSnow(env) {
      const list = this.lists[KIND.SNOW];
      const dt = env.dt, left = env.left - 80, right = env.right + 80, T = env.tornado, wind = env.wind;
      const drag = Math.exp(-1.2 * dt);
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        if (p.retire > 0) { p.fade -= p.retire * dt; if (p.fade <= 0) { this._killAt(list, i); continue; } }
        if (p.fade < 1 && p.retire === 0) p.fade = Math.min(1, p.fade + dt * 1.5); // pre-seeded flakes fade in
        // a = sway phase, b = sway frequency, c = sway amplitude, d = terminal fall speed
        if (T !== null) vortexPull(p, T, dt, 0.5, 0.45);
        p.a += p.b * dt;
        p.vx *= drag;                          // vortex-induced drift decays …
        p.vy += (p.d - p.vy) * (1 - drag);     // … and the flake settles back to its fall speed
        p.x += (p.vx + Math.sin(p.a) * p.c + wind * (0.35 + 0.65 * p.depth)) * dt;
        p.y += p.vy * dt;
        if (p.y >= p.floor || p.x < left || p.x > right) this._killAt(list, i);
      }
    }

    _updateDebris(env) {
      const list = this.lists[KIND.DEBRIS];
      const dt = env.dt, T = env.tornado, left = env.left - 200, right = env.right + 200;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        if (p.mode === 0) {
          // orbiting: position is derived from the funnel (a = angle, b = radius factor, c = height, d = angular speed)
          if (T === null || T.strength < 0.12) {
            p.mode = 1; p.vx = rand(-70, 70); p.vy = rand(-50, 20);
          } else {
            p.c += p.vy * dt * (0.4 + 0.6 * T.strength);
            const u = p.c / T.height;
            const r = T.radiusAt(u) * p.b;
            if (u >= 1) {
              // flung out of the top: keep the tangential speed and go ballistic
              p.mode = 1;
              p.vx = -Math.sin(p.a) * p.d * r * 0.45 + rand(-30, 30);
              p.vy = -rand(10, 70);
            } else {
              p.a += p.d * dt;
              p.x = T.axisX(u) + Math.cos(p.a) * r;
              p.y = T.y - p.c + Math.sin(p.a) * r * 0.24;
              p.rot += p.spin * dt;
              continue;
            }
          }
        }
        p.life += dt;
        p.vy += env.gravity * 0.45 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        if (p.y >= p.floor || p.life > 5 || p.x < left || p.x > right) this._killAt(list, i);
      }
    }

    _updateDust(env) {
      const list = this.lists[KIND.DUST];
      const dt = env.dt, T = env.tornado, wind = env.wind;
      const drag = Math.exp(-1.6 * dt);
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        if (p.life >= p.maxLife) { this._killAt(list, i); continue; }
        if (T !== null) vortexPull(p, T, dt, 0.5, 0.5);
        p.vx *= drag; p.vy *= drag;
        p.x += (p.vx + wind * 0.3) * dt;
        p.y += p.vy * dt;
        p.size += p.a * dt;
      }
    }

    _updateBallistic(list, env, gScale) {
      const dt = env.dt, g = env.gravity * gScale;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        p.vy += g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.life >= p.maxLife || p.y >= p.floor) this._killAt(list, i);
      }
    }

    _updateMotes(env) {
      const list = this.lists[KIND.MOTE];
      const dt = env.dt, T = env.tornado, wind = env.wind, left = env.left - 60, right = env.right + 60;
      const drag = Math.exp(-0.9 * dt);
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        if (p.retire > 0) p.fade -= p.retire * dt;
        if (p.life >= p.maxLife || p.fade <= 0 || p.x < left || p.x > right) { this._killAt(list, i); continue; }
        // a = twinkle phase, b = twinkle speed, c/d = resting drift velocity
        if (T !== null) vortexPull(p, T, dt, 0.35, 0.5);
        p.a += p.b * dt;
        p.vx += (p.c - p.vx) * (1 - drag);     // relax back to the resting drift after a gust / vortex
        p.vy += (p.d - p.vy) * (1 - drag);
        p.x += (p.vx + wind * 0.3) * dt;
        p.y += (p.vy + Math.sin(p.a) * 3) * dt;
      }
    }

    _updateLeaves(env) {
      const list = this.lists[KIND.LEAF];
      const dt = env.dt, T = env.tornado, wind = env.wind, left = env.left - 120, right = env.right + 120;
      const follow = 1 - Math.exp(-1.4 * dt);
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        if (p.retire > 0) p.fade -= p.retire * dt;
        if (p.life >= p.maxLife || p.fade <= 0 || p.x < left || p.x > right) { this._killAt(list, i); continue; }
        if (T !== null) vortexPull(p, T, dt, 0.8, 0.9);
        p.a += p.b * dt;
        p.vx += (wind * p.c - p.vx) * follow;      // leaves follow the wind with some lag
        p.vy += (0 - p.vy) * follow;
        p.x += p.vx * dt;
        p.y += (p.vy + Math.sin(p.a) * 20) * dt;
        if (p.y > p.floor) p.y = p.floor;
        p.rot += p.spin * dt;
      }
    }

    _updateButterflies(env) {
      const list = this.lists[KIND.BUTTERFLY];
      const dt = env.dt, wind = env.wind, left = env.left - 60, right = env.right + 60;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        if (p.retire > 0) p.fade -= p.retire * dt;
        if (p.life >= p.maxLife || p.fade <= 0 || p.x < left || p.x > right) { this._killAt(list, i); continue; }
        p.a += p.b * dt;    // wing flap phase
        p.c += dt;          // wander phase
        const vx = p.vx + Math.cos(p.c * 1.7 + p.d) * 15 + wind * 0.12;
        const vy = Math.sin(p.c * 2.3 + p.d * 1.3) * 17;
        p.x += vx * dt;
        p.y += vy * dt;
        if (p.y > p.floor) p.y = p.floor; else if (p.y < p.floor - 130) p.y = p.floor - 130;
      }
    }

    // ---------------------------------------------------------------- draw
    // Particles store world coordinates; `ox` is the camera x.  Subtracting it
    // here (in double precision) keeps the numbers handed to the canvas small,
    // so nothing jitters even after the camera has travelled for days.
    drawRain(ctx, ox, color) {
      const list = this.lists[KIND.RAIN];
      const n = list.length;
      if (n === 0) return;
      ctx.strokeStyle = color;
      ctx.lineCap = 'butt';
      for (let b = 0; b < 3; b++) {
        let any = false;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = list[i];
          if (p.tint !== b) continue;
          const k = p.size * p.fade;
          ctx.moveTo((p.x - ox), p.y);
          ctx.lineTo((p.x - ox) - p.vx * k, p.y - p.vy * k);
          any = true;
        }
        if (any) { ctx.globalAlpha = RAIN_ALPHA[b]; ctx.lineWidth = RAIN_WIDTH[b]; ctx.stroke(); }
      }
      ctx.globalAlpha = 1;
    }

    drawSplashes(ctx, ox, color) {
      const list = this.lists[KIND.SPLASH];
      const n = list.length;
      if (n === 0) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      for (let b = 0; b < 2; b++) {
        let any = false;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = list[i];
          const t = p.life / p.maxLife;
          if ((t < 0.5 ? 0 : 1) !== b) continue;
          const rx = p.size * (0.35 + t);
          ctx.moveTo((p.x - ox) + rx, p.y);
          ctx.ellipse((p.x - ox), p.y, rx, rx * 0.3, 0, 0, TAU);
          if (b === 0) {
            const hgt = p.size * (1.5 - t * 2);
            ctx.moveTo((p.x - ox) - rx * 0.4, p.y); ctx.lineTo((p.x - ox) - rx * 0.9, p.y - hgt);
            ctx.moveTo((p.x - ox) + rx * 0.4, p.y); ctx.lineTo((p.x - ox) + rx * 0.9, p.y - hgt);
          }
          any = true;
        }
        if (any) { ctx.globalAlpha = b === 0 ? 0.7 : 0.32; ctx.stroke(); }
      }
      ctx.globalAlpha = 1;
    }

    drawRipples(ctx, ox) {
      const list = this.lists[KIND.RIPPLE];
      const n = list.length;
      if (n === 0) return;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 0.8;
      for (let b = 0; b < 2; b++) {
        let any = false;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = list[i];
          const t = p.life / p.maxLife;
          if ((t < 0.45 ? 0 : 1) !== b) continue;
          const rx = p.size * (0.2 + 0.8 * t);
          ctx.moveTo((p.x - ox) + rx, p.y);
          ctx.ellipse((p.x - ox), p.y, rx, rx * 0.3, 0, 0, TAU);
          any = true;
        }
        if (any) { ctx.globalAlpha = b === 0 ? 0.5 : 0.2; ctx.stroke(); }
      }
      ctx.globalAlpha = 1;
    }

    drawSnow(ctx, ox) {
      const list = this.lists[KIND.SNOW];
      const n = list.length;
      if (n === 0) return;
      ctx.fillStyle = '#ffffff';
      for (let b = 0; b < 3; b++) {
        let any = false;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = list[i];
          if (p.tint !== b) continue;
          const r = p.size * p.fade;
          if (r < 0.15) continue;
          ctx.moveTo((p.x - ox) + r, p.y);
          ctx.arc((p.x - ox), p.y, r, 0, TAU);
          any = true;
        }
        if (any) { ctx.globalAlpha = SNOW_ALPHA[b]; ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    }

    /** Debris is drawn in two passes so it can orbit behind and in front of the funnel. */
    drawDebris(ctx, ox, front) {
      const list = this.lists[KIND.DEBRIS];
      const n = list.length;
      if (n === 0) return;
      ctx.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        let any = false;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = list[i];
          if (p.tint !== b) continue;
          const isFront = p.mode === 1 || Math.sin(p.a) > 0;
          if (isFront !== front) continue;
          const c = Math.cos(p.rot) * p.size, s = Math.sin(p.rot) * p.size;
          ctx.moveTo((p.x - ox) - c, p.y - s);
          ctx.lineTo((p.x - ox) + c, p.y + s);
          any = true;
        }
        if (any) { ctx.strokeStyle = DEBRIS_COLORS[b]; ctx.lineWidth = DEBRIS_WIDTH[b]; ctx.stroke(); }
      }
    }

    /** @param colors css colours indexed by dust tint */
    drawDust(ctx, ox, colors) {
      const list = this.lists[KIND.DUST];
      const n = list.length;
      if (n === 0) return;
      let lastTint = -1;
      for (let i = 0; i < n; i++) {
        const p = list[i];
        const t = p.life / p.maxLife;
        const a = p.alpha * (1 - t) * (1 - t) * (t < 0.12 ? t / 0.12 : 1);
        if (a < 0.01) continue;
        if (p.tint !== lastTint) { ctx.fillStyle = colors[p.tint]; lastTint = p.tint; }
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc((p.x - ox), p.y, p.size, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    drawSparks(ctx, ox) {
      const list = this.lists[KIND.SPARK];
      const n = list.length;
      if (n === 0) return;
      ctx.strokeStyle = '#fff3c0';
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = list[i];
        const k = 0.035 * (1 - p.life / p.maxLife);
        ctx.moveTo((p.x - ox), p.y);
        ctx.lineTo((p.x - ox) - p.vx * k, p.y - p.vy * k);
      }
      ctx.stroke();
    }

    drawSpray(ctx, ox) {
      const list = this.lists[KIND.SPRAY];
      const n = list.length;
      if (n === 0) return;
      ctx.fillStyle = '#dcefff';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const p = list[i];
        const r = p.size * (1 - 0.6 * (p.life / p.maxLife));
        ctx.moveTo((p.x - ox) + r, p.y);
        ctx.arc((p.x - ox), p.y, r, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    /** @param colors css colours indexed by mote tint (0 dust, 1 pollen) */
    drawMotes(ctx, ox, colors) {
      const list = this.lists[KIND.MOTE];
      const n = list.length;
      if (n === 0) return;
      let lastTint = -1;
      for (let i = 0; i < n; i++) {
        const p = list[i];
        const t = p.life / p.maxLife;
        const env = t < 0.15 ? t / 0.15 : t > 0.8 ? (1 - t) / 0.2 : 1;
        const a = p.alpha * env * p.fade * (0.62 + 0.38 * Math.sin(p.a * 1.7));
        if (a < 0.02) continue;
        if (p.tint !== lastTint) { ctx.fillStyle = colors[p.tint]; lastTint = p.tint; }
        ctx.globalAlpha = a;
        ctx.fillRect((p.x - ox), p.y, p.size, p.size);
      }
      ctx.globalAlpha = 1;
    }

    drawLeaves(ctx, ox) {
      const list = this.lists[KIND.LEAF];
      const n = list.length;
      if (n === 0) return;
      for (let b = 0; b < 3; b++) {
        let any = false;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = list[i];
          if (p.tint !== b) continue;
          const t = p.life / p.maxLife;
          const sz = p.size * clamp01(p.fade) * (t < 0.1 ? t / 0.1 : t > 0.85 ? (1 - t) / 0.15 : 1);
          if (sz < 0.2) continue;
          ctx.moveTo((p.x - ox) + Math.cos(p.rot) * sz, p.y + Math.sin(p.rot) * sz);
          ctx.ellipse((p.x - ox), p.y, sz, sz * 0.42, p.rot, 0, TAU);
          any = true;
        }
        if (any) { ctx.fillStyle = LEAF_COLORS[b]; ctx.fill(); }
      }
    }

    drawButterflies(ctx, ox) {
      const list = this.lists[KIND.BUTTERFLY];
      const n = list.length;
      if (n === 0) return;
      for (let i = 0; i < n; i++) {
        const p = list[i];
        const t = p.life / p.maxLife;
        const env = (t < 0.08 ? t / 0.08 : t > 0.9 ? (1 - t) / 0.1 : 1) * clamp01(p.fade);
        if (env < 0.03) continue;
        const flap = Math.abs(Math.sin(p.a));
        const w = p.size * (0.22 + 0.78 * flap);
        const hgt = p.size * 0.62;
        ctx.globalAlpha = env;
        ctx.fillStyle = BUTTERFLY_COLORS[p.tint];
        ctx.beginPath();
        ctx.moveTo((p.x - ox), p.y);
        ctx.ellipse((p.x - ox) - w * 0.5, p.y - hgt * 0.2, w * 0.5, hgt, -0.35, 0, TAU);
        ctx.moveTo((p.x - ox), p.y);
        ctx.ellipse((p.x - ox) + w * 0.5, p.y - hgt * 0.2, w * 0.5, hgt, 0.35, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#2b2118';
        ctx.fillRect((p.x - ox) - 0.35, p.y - hgt * 0.7, 0.7, hgt * 1.2);
      }
      ctx.globalAlpha = 1;
    }
  }

  S.ObjectPool = ObjectPool;
  S.Particle = Particle;
  S.ParticleSystem = ParticleSystem;
  S.KIND = KIND;
  S.KIND_NAMES = KIND_NAMES;
})(window.Savanna = window.Savanna || {});
