/* ==========================================================================
 * particles.js  -  pooled particle system
 *
 * One `ParticleSystem` owns ONE shared ObjectPool<Particle> and a single flat `active` array.
 *   - spawn()    : acquire() from the pool, push on `active`
 *   - update()   : integrates every particle (per-kind switch, no allocations) and releases the dead
 *                  ones back to the pool using O(1) swap-and-pop removal
 *   - draw()     : batched drawing per kind (rain = 3 strokes, snow = 2 fills, soft sprites = drawImage)
 *   - retire()   : weather change => particles of the old weather get a short fade timer and are
 *                  recycled by update() when it expires  ("old particles are cleaned up, not leaked")
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, rr, TAU } = SV;

  /** particle kinds */
  const K = Object.freeze({ RAIN: 1, SPLASH: 2, RIPPLE: 3, SNOW: 4, DUST: 5, LEAF: 6, DEBRIS: 7, SPARK: 8, MIST: 9, DROP: 10 });
  const KIND_NAMES = ['-', 'rain', 'splash', 'ripple', 'snow', 'dust', 'leaf', 'debris', 'spark', 'mist', 'drop'];
  /** owner tags - used to recycle a whole family of particles when the weather changes */
  const TAG = Object.freeze({ NONE: 0, RAIN: 1, SNOW: 2, TORNADO: 3, AMBIENT: 4, FX: 5 });
  const bit = (t) => 1 << t;

  /** soft sprite indices for DUST / MIST particles */
  const SPR = Object.freeze({ SAND: 0, WHITE: 1, GREY: 2, BROWN: 3, WATER: 4 });
  const LEAF_COLORS = ['#8a6a2c', '#a98238', '#6d7f2f', '#5a6b28', '#7a4f26', '#b79a52'];
  const DEBRIS_COLORS = ['#3a2f26', '#5b4733', '#2f3a22', '#6f5a3e', '#40382f', '#7d6a4c'];

  class Particle {
    constructor() {
      this.kind = 0; this.tag = 0; this.layer = 0;
      this.x = 0; this.y = 0; this.vx = 0; this.vy = 0; this.z = 0;
      this.life = 0; this.maxLife = 1; this.size = 1; this.rot = 0; this.vrot = 0; this.alpha = 1;
      this.fade = 0; this.fadeT = 0;
      this.a = 0; this.b = 0; this.c = 0; this.d = 0;     // kind specific scratch registers
      this._pooled = true;
    }
  }
  function resetParticle(p) {
    p.kind = 0; p.tag = 0; p.layer = 0; p.life = 0; p.alpha = 1; p.fade = 0; p.fadeT = 0;
    p.vx = 0; p.vy = 0; p.rot = 0; p.vrot = 0;
  }

  /** pre-render a soft round blob in the given colour (used for dust, mist, steam) */
  function makeSprite(r, g, b) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(' + r + ',' + g + ',' + b + ',0.95)');
    gr.addColorStop(0.5, 'rgba(' + r + ',' + g + ',' + b + ',0.5)');
    gr.addColorStop(1, 'rgba(' + r + ',' + g + ',' + b + ',0)');
    x.fillStyle = gr;
    x.fillRect(0, 0, 64, 64);
    return c;
  }

  class ParticleSystem {
    /**
     * @param {SV.World} world
     * @param {number} capacity hard cap on simultaneously live particles
     */
    constructor(world, capacity) {
      this.world = world;
      this.capacity = capacity || 3600;
      this.pool = new SV.ObjectPool(() => new Particle(), resetParticle, { prewarm: 1600, max: this.capacity });
      this.active = [];
      this.counts = new Int32Array(KIND_NAMES.length);
      this.sprites = [makeSprite(222, 196, 150), makeSprite(255, 255, 255), makeSprite(150, 158, 170), makeSprite(92, 70, 48), makeSprite(190, 220, 245)];
      this.windX = 0;            // current wind (units/s), set by WeatherManager every frame
      this.tornado = null;       // force field, set by WeatherManager
      this.meltSnow = false;     // wet season: snow melts into ripples on contact
      this.fogAlpha = 1;
    }

    /* ----------------------------------------------------------- spawning */
    spawn(kind, tag, layer) {
      const p = this.pool.acquire();
      if (p === null) return null;                    // pool exhausted: skip this particle (graceful degradation)
      p.kind = kind; p.tag = tag; p.layer = layer;
      this.active.push(p);
      this.counts[kind]++;
      return p;
    }

    rainDrop(windX, speed) {
      const w = this.world, p = this.spawn(K.RAIN, TAG.RAIN, 0);
      if (p === null) return null;
      const z = Math.random();
      p.z = z; p.layer = z < 0.45 ? 0 : 1;
      p.vy = (520 + 560 * z) * speed * rr(0.92, 1.08);
      p.vx = windX * (0.55 + 0.45 * z);
      p.size = lerp(9, 27, z) * rr(0.8, 1.2);           // streak length
      p.a = w.groundY(0.02 + 0.98 * Math.pow(z, 0.85));  // y where the drop lands (depth-based => parallax)
      p.x = rr(-50, w.W + 50) - p.vx * (p.a / p.vy) * 0.5;
      p.y = -rr(6, 50);
      return p;
    }

    snowFlake(windX, prefill) {
      const w = this.world, p = this.spawn(K.SNOW, TAG.SNOW, 1);
      if (p === null) return null;
      const z = Math.random();
      p.z = z; p.layer = z < 0.3 ? 0 : 1;
      p.size = lerp(1.1, 3.1, z) * (Math.random() < 0.07 ? 1.6 : 1);
      p.vy = lerp(24, 60, z) * rr(0.8, 1.2);
      p.vx = windX * 0.35;
      p.a = rr(0, TAU); p.b = rr(1.1, 2.6); p.c = rr(7, 24);      // wobble phase / speed / amplitude
      p.d = w.groundY(0.03 + 0.97 * z);
      p.x = rr(-40, w.W + 40);
      p.y = prefill ? rr(-10, p.d * 0.92) : -rr(4, 30);
      return p;
    }

    /** soft expanding puff: footstep dust, breath steam, spray, tornado dust */
    puff(x, y, size, grow, alpha, life, sprite, vx, vy, layer, tag) {
      const p = this.spawn(K.DUST, tag === undefined ? TAG.FX : tag, layer === undefined ? 0 : layer);
      if (p === null) return null;
      p.x = x; p.y = y; p.size = size; p.c = grow; p.alpha = alpha; p.maxLife = life; p.life = 0;
      p.vx = vx; p.vy = vy; p.d = sprite;
      return p;
    }

    mist(x, y, size, alpha, vx, sprite, tag) {
      const p = this.spawn(K.MIST, tag === undefined ? TAG.AMBIENT : tag, 1);
      if (p === null) return null;
      p.x = x; p.y = y; p.size = size; p.c = size * 0.05; p.alpha = alpha; p.maxLife = rr(7, 12); p.life = 0;
      p.vx = vx; p.vy = 0; p.d = sprite;
      return p;
    }

    /** water ring on the ground, `big` ripples live longer (puddles / waterhole) */
    ripple(x, y, size, tag, life) {
      const p = this.spawn(K.RIPPLE, tag === undefined ? TAG.FX : tag, 0);
      if (p === null) return null;
      p.x = x; p.y = y; p.size = size; p.maxLife = life || 1.0; p.life = 0; p.alpha = 0.5;
      return p;
    }

    splash(x, y, z) {
      const p = this.spawn(K.SPLASH, TAG.RAIN, 0);
      if (p === null) return null;
      p.x = x; p.y = y; p.z = z; p.size = 2.5 + z * 5; p.maxLife = 0.34; p.life = 0;
      return p;
    }

    spark(x, y, vx, vy, life) {
      const p = this.spawn(K.SPARK, TAG.FX, 1);
      if (p === null) return null;
      p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.maxLife = life; p.life = 0; p.size = rr(1.2, 2.4);
      return p;
    }

    drop(x, y, vx, vy, groundY, size) {
      const p = this.spawn(K.DROP, TAG.FX, 1);
      if (p === null) return null;
      p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.a = groundY; p.size = size; p.maxLife = 2; p.life = 0;
      return p;
    }

    leaf(x, y, vx, vy, size, colorIdx, tag) {
      const p = this.spawn(K.LEAF, tag === undefined ? TAG.AMBIENT : tag, 1);
      if (p === null) return null;
      p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.size = size; p.d = colorIdx; p.rot = rr(0, TAU); p.vrot = rr(-5, 5);
      p.a = rr(0, TAU); p.maxLife = rr(9, 16); p.life = 0; p.b = 0; p.alpha = 1;
      return p;
    }

    /** a fragment orbiting the tornado funnel: a=angle, b=radius factor(0..1), c=height(0..1), d=colour index */
    debris(angle, height, radiusFactor, angSpeed, size, colorIdx) {
      const p = this.spawn(K.DEBRIS, TAG.TORNADO, 1);
      if (p === null) return null;
      p.a = angle; p.c = height; p.b = radiusFactor; p.vrot = angSpeed; p.size = size; p.d = colorIdx;
      p.vy = rr(0.12, 0.3);            // climb speed (fraction of funnel height per second)
      p.maxLife = 12; p.life = 0; p.alpha = 1;
      return p;
    }

    /* ------------------------------------------------------------ cleanup */
    /**
     * Weather changed: every particle whose tag is in `tagMask` receives a fade timer.  update() will
     * release it back to the pool when the timer expires => old weather particles are recycled, never leaked.
     */
    retire(tagMask, fadeTime) {
      const list = this.active;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if ((tagMask & bit(p.tag)) !== 0 && (p.fade === 0 || p.fadeT > fadeTime)) { p.fade = fadeTime; p.fadeT = fadeTime; }
      }
    }

    /** hard reset: release everything immediately (used by the 'clear' debug shortcut) */
    clear() {
      const list = this.active;
      for (let i = list.length - 1; i >= 0; i--) this.pool.release(list[i]);
      list.length = 0;
      this.counts.fill(0);
    }

    kill(i) {
      const list = this.active, p = list[i], last = list.length - 1;
      this.counts[p.kind]--;
      list[i] = list[last];
      list.pop();
      this.pool.release(p);
    }

    /* ------------------------------------------------------------- update */
    update(dt) {
      const list = this.active, w = this.world, W = w.W, wind = this.windX, torn = this.tornado;
      const tornOn = torn !== null && torn.alpha > 0.05;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        let dead = false;
        p.life += dt;
        if (p.fade > 0) { p.fadeT -= dt; if (p.fadeT <= 0) { this.kill(i); continue; } }

        switch (p.kind) {
          case K.RAIN: {
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.y >= p.a) {
              if (p.fade === 0 && this.counts[K.SPLASH] < 260 && Math.random() < 0.42) this.splash(p.x, p.a, p.z);
              dead = true;
            } else if (p.x < -80 || p.x > W + 80) dead = true;
            break;
          }
          case K.SNOW: {
            p.x += (p.vx + wind * 0.3 + Math.sin(p.life * p.b + p.a) * p.c) * dt;
            p.y += p.vy * dt;
            if (p.y >= p.d) {
              if (this.meltSnow && p.fade === 0 && Math.random() < 0.2) this.ripple(p.x, p.d, 4 + p.z * 5, TAG.SNOW, 0.7);
              dead = true;
            } else if (p.x < -60 || p.x > W + 60) dead = true;
            break;
          }
          case K.SPLASH: case K.RIPPLE: {
            if (p.life >= p.maxLife) dead = true;
            break;
          }
          case K.DUST: case K.MIST: {
            const drag = Math.exp(-1.3 * dt);
            p.x += p.vx * dt; p.y += p.vy * dt;
            p.vx = p.vx * drag + (p.kind === K.MIST ? 0 : wind * 0.25 * dt);
            p.vy *= drag;
            p.size += p.c * dt;
            if (tornOn && p.kind === K.DUST) this.swirl(p, torn, dt, 0.8);
            if (p.life >= p.maxLife) dead = true;
            break;
          }
          case K.LEAF: {
            p.vx += (wind * 0.9 - p.vx) * Math.min(1, 1.2 * dt);
            p.vy += (Math.sin(p.life * 3 + p.a) * 22 + 6 - p.vy) * Math.min(1, 1.5 * dt);
            if (tornOn) this.swirl(p, torn, dt, 1.4);
            p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vrot * dt;
            const gy = w.H - 6;
            if (p.y > gy) { p.y = gy; p.vy = -p.vy * 0.2; p.vx *= 0.6; if (p.life > 6) dead = true; }
            if (p.x < -90 || p.x > W + 90 || p.life >= p.maxLife) dead = true;
            break;
          }
          case K.DEBRIS: {
            if (!tornOn) { dead = true; break; }
            p.c += p.vy * dt; p.a += p.vrot * dt * (1.6 - p.c * 0.7);
            if (p.c >= 1) { dead = true; break; }
            const r = torn.radiusAt(p.c) * (0.45 + 0.8 * p.b);
            p.x = torn.x + torn.bendAt(p.c) + Math.cos(p.a) * r;
            p.y = torn.baseY - p.c * torn.height + Math.sin(p.a) * r * 0.28;
            p.z = Math.sin(p.a);   // >0 in front of the funnel
            break;
          }
          case K.SPARK: {
            p.vy += 520 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.life >= p.maxLife) dead = true;
            break;
          }
          case K.DROP: {
            p.vy += 720 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.y >= p.a) { if (p.size > 1.2 && Math.random() < 0.5) this.ripple(p.x, p.a, 3 + p.size, TAG.FX, 0.5); dead = true; }
            else if (p.life >= p.maxLife) dead = true;
            break;
          }
          default: dead = true;
        }
        if (dead) this.kill(i);
      }
    }

    /** pull a particle into the tornado's spiral (used by leaves / dust, see Tornado for the funnel itself) */
    swirl(p, torn, dt, k) {
      const dx = torn.x - p.x, dy = (torn.baseY - 20) - p.y, d2 = dx * dx + dy * dy, R = torn.width * 3.2;
      if (d2 > R * R || d2 < 1) return;
      const d = Math.sqrt(d2), f = (1 - d / R) * k * torn.alpha;
      p.vx += (dx / d * 150 + (-dy / d) * 260) * f * dt * 4;
      p.vy += (dy / d * 120 + (dx / d) * 120 - 140 * f) * f * dt * 4;
    }

    /* --------------------------------------------------------------- draw */
    /**
     * @param {CanvasRenderingContext2D} ctx   (already scaled to logical units)
     * @param {number} layer 0 = behind the animals, 1 = in front of them
     * @param {{rainAlpha:number, light:number}} look  global look parameters from the weather state
     */
    draw(ctx, layer, look) {
      const list = this.active;
      if (list.length === 0) return;
      this.drawRain(ctx, list, layer, look);
      this.drawGroundFx(ctx, list, layer);
      this.drawSprites(ctx, list, layer);
      if (layer === 1) {
        this.drawSnow(ctx, list);
        this.drawLeaves(ctx, list);
        this.drawDebris(ctx, list);
        this.drawDrops(ctx, list);
        this.drawSparks(ctx, list);
      }
    }

    drawRain(ctx, list, layer, look) {
      if (this.counts[K.RAIN] === 0) return;
      const baseA = look.rainAlpha;
      ctx.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (p.kind !== K.RAIN || p.layer !== layer) continue;
          const bk = p.z < 0.34 ? 0 : p.z < 0.67 ? 1 : 2;
          if (bk !== b) continue;
          const fk = p.fade > 0 ? p.fadeT / p.fade : 1;
          const len = p.size * fk, k = len / p.vy;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * k, p.y - len);
          any = true;
        }
        if (!any) continue;
        ctx.lineWidth = b === 0 ? 0.9 : b === 1 ? 1.25 : 1.8;
        ctx.strokeStyle = 'rgba(' + (200 + (look.light * 40 | 0)) + ',' + (216 + (look.light * 30 | 0)) + ',245,' + (baseA * (b === 0 ? 0.42 : b === 1 ? 0.6 : 0.8)).toFixed(3) + ')';
        ctx.stroke();
      }
    }

    drawGroundFx(ctx, list, layer) {
      if (layer !== 0 || (this.counts[K.SPLASH] === 0 && this.counts[K.RIPPLE] === 0)) return;
      ctx.lineWidth = 0.9;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind === K.SPLASH) {
          const t = p.life / p.maxLife, r = p.size * (0.35 + t), fk = p.fade > 0 ? p.fadeT / p.fade : 1, a = (1 - t) * 0.55 * fk;
          ctx.strokeStyle = 'rgba(215,230,250,' + a.toFixed(3) + ')';
          ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.34, 0, 0, TAU); ctx.stroke();
          const h = Math.sin(t * Math.PI) * (3 + p.z * 5);
          ctx.fillStyle = 'rgba(225,238,255,' + a.toFixed(3) + ')';
          ctx.fillRect(p.x - r * 0.7, p.y - h, 1.2, 1.2); ctx.fillRect(p.x + r * 0.6, p.y - h * 0.8, 1.2, 1.2);
        } else if (p.kind === K.RIPPLE) {
          const t = p.life / p.maxLife, r = p.size * (0.25 + t * 0.9), fk = p.fade > 0 ? p.fadeT / p.fade : 1, a = (1 - t) * p.alpha * fk;
          ctx.strokeStyle = 'rgba(235,245,255,' + a.toFixed(3) + ')';
          ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.3, 0, 0, TAU); ctx.stroke();
          if (t > 0.25) { ctx.beginPath(); ctx.ellipse(p.x, p.y, r * 0.6, r * 0.18, 0, 0, TAU); ctx.stroke(); }
        }
      }
    }

    drawSprites(ctx, list, layer) {
      if (this.counts[K.DUST] === 0 && this.counts[K.MIST] === 0) return;
      const spr = this.sprites;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if ((p.kind !== K.DUST && p.kind !== K.MIST) || p.layer !== layer) continue;
        const t = p.life / p.maxLife;
        if (t >= 1) continue;
        const fk = p.fade > 0 ? p.fadeT / p.fade : 1;
        // quick fade-in, long fade-out
        const a = p.alpha * fk * (t < 0.12 ? t / 0.12 : 1) * (1 - t) * (p.kind === K.MIST ? this.fogAlpha : 1);
        if (a < 0.004) continue;
        ctx.globalAlpha = a > 1 ? 1 : a;
        const s = p.size;
        ctx.drawImage(spr[p.d], p.x - s, p.y - s * (p.kind === K.MIST ? 0.5 : 1), s * 2, s * (p.kind === K.MIST ? 1 : 2));
      }
      ctx.globalAlpha = 1;
    }

    drawSnow(ctx, list) {
      if (this.counts[K.SNOW] === 0) return;
      // two batched fills: small flakes as rects (very cheap), big ones as discs
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== K.SNOW || p.size > 2.3) continue;
        const k = (p.fade > 0 ? p.fadeT / p.fade : 1) * Math.min(1, p.life / 0.5);
        const s = p.size * k;
        ctx.rect(p.x, p.y, s, s);
      }
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== K.SNOW || p.size <= 2.3) continue;
        const k = (p.fade > 0 ? p.fadeT / p.fade : 1) * Math.min(1, p.life / 0.5);
        const r = p.size * 0.5 * k;
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, TAU);
      }
      ctx.fill();
    }

    drawLeaves(ctx, list) {
      if (this.counts[K.LEAF] === 0) return;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== K.LEAF) continue;
        const fk = p.fade > 0 ? p.fadeT / p.fade : 1;
        ctx.globalAlpha = fk * Math.min(1, (p.maxLife - p.life) / 1.5);
        ctx.fillStyle = LEAF_COLORS[p.d];
        ctx.beginPath();
        const s = p.size, cr = Math.cos(p.rot), sr = Math.sin(p.rot);
        ctx.moveTo(p.x + s * cr, p.y + s * sr);
        ctx.ellipse(p.x, p.y, s, s * 0.42, p.rot, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    drawDebris(ctx, list) {
      if (this.counts[K.DEBRIS] === 0) return;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== K.DEBRIS) continue;
        const fk = (p.fade > 0 ? p.fadeT / p.fade : 1) * Math.min(1, (1 - p.c) * 5) * Math.min(1, p.life * 2);
        ctx.globalAlpha = fk;
        ctx.fillStyle = DEBRIS_COLORS[p.d];
        const s = p.size * (0.75 + 0.25 * p.z);
        ctx.fillRect(p.x - s * 0.5, p.y - s * 0.5, s, s * 0.7);
      }
      ctx.globalAlpha = 1;
    }

    drawDrops(ctx, list) {
      if (this.counts[K.DROP] === 0) return;
      ctx.fillStyle = 'rgba(200,228,255,0.85)';
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== K.DROP) continue;
        ctx.moveTo(p.x + p.size * 0.5, p.y);
        ctx.arc(p.x, p.y, p.size * 0.5, 0, TAU);
      }
      ctx.fill();
    }

    drawSparks(ctx, list) {
      if (this.counts[K.SPARK] === 0) return;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,240,190,0.9)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== K.SPARK) continue;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      }
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    /* -------------------------------------------------------------- stats */
    get activeCount() { return this.active.length; }
  }

  SV.K = K; SV.KIND_NAMES = KIND_NAMES; SV.TAG = TAG; SV.SPR = SPR; SV.tagBit = bit;
  SV.ParticleSystem = ParticleSystem;
})(window.SV = window.SV || {});
