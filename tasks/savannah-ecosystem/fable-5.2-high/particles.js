'use strict';
/* ==========================================================================
 * particles.js — pooled particle system.
 *
 *  • ONE ObjectPool of Particle objects serves every effect (rain, splashes,
 *    ripples, snow, tornado debris, dust, leaves, sparks, motes).
 *  • Each kind has its own dense "active" array → swap-remove on death (O(1)),
 *    and batched rendering (one path / one stroke per kind & alpha bucket).
 *  • retire(kind) is used on weather switches: emitters stop instantly and the
 *    leftovers fade for a fraction of a second, then return to the pool.
 * ========================================================================== */

const PK = Object.freeze({
  RAIN: 0, SPLASH: 1, RIPPLE: 2, SNOW: 3, DEBRIS: 4, DUST: 5, LEAF: 6, SPARK: 7, MOTE: 8, COUNT: 9,
});
const PK_NAMES = ['rain', 'splash', 'ripple', 'snow', 'debris', 'dust', 'leaf', 'spark', 'mote'];
/** Hard caps per kind keep the worst case bounded no matter how long the page runs. */
const PK_CAPS = [1900, 260, 150, 950, 340, 240, 90, 80, 50];

const DEBRIS_COL = ['#3d3026', '#b59a6a', '#5f8f3a', '#77736c'];
const LEAF_COL = ['#6fa63c', '#d2a53a', '#8a5a2b'];
const DUST_COL = ['#d9bc8a', '#f3f6fb', '#6b6258', '#cfe6f5'];
const RIPPLE_CSS = ['rgba(255,255,255,0.55)', 'rgba(255,255,255,0.32)', 'rgba(255,255,255,0.14)'];

class Particle {
  constructor() {
    this.kind = 0;
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.life = 0; this.maxLife = 1;
    this.size = 1; this.rot = 0; this.vr = 0;
    this.gy = 0;          // ground Y this particle lands on (gives rain/snow depth)
    this.z = 1;           // depth 0..1 (rain/snow) · base alpha (dust) · eject height (debris)
    this.tone = 0; this.seed = 0;
    this.fade = 0;        // 1 → retiring: shrinks/fades with life / maxLife
    // tornado orbit parameters (debris only)
    this.mode = 0; this.ang = 0; this.rad = 1; this.h = 0; this.w = 0; this.climb = 0; this.rm = 1;
  }
}

class ParticleSystem {
  constructor() {
    this.pool = new ObjectPool(() => new Particle(), 1500, 4200);
    this.lists = [];
    for (let i = 0; i < PK.COUNT; i++) this.lists.push([]);
  }

  get activeCount() { return this.pool.inUse; }
  count(kind) { return this.lists[kind].length; }

  /** Take a particle from the pool and register it in its kind's active list. */
  spawn(kind) {
    const list = this.lists[kind];
    if (list.length >= PK_CAPS[kind]) return null;
    const p = this.pool.acquire();
    if (!p) return null;
    p.kind = kind; p.mode = 0; p.fade = 0; p.rm = 1; p.tone = 0; p.rot = 0; p.vr = 0; p.z = 1;
    list.push(p);
    return p;
  }

  /** Swap-remove from the active list and hand the object back to the pool. */
  _kill(list, i) {
    const p = list[i];
    const last = list.pop();
    if (i < list.length) list[i] = last;
    this.pool.release(p);
  }

  /**
   * Weather-switch cleanup: every live particle of `kind` gets a short random
   * remaining life (≤ maxFade s) so the old effect dissolves quickly and all of
   * its objects are recycled — nothing lingers, nothing is freed.
   */
  retire(kind, maxFade) {
    const list = this.lists[kind];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (kind === PK.DEBRIS && p.mode === 1) this._eject(p, null);
      const l = rand(0.05, maxFade);
      if (p.life > l) p.life = l;
      p.maxLife = Math.max(p.life, 0.01);
      p.fade = 1;
    }
  }

  /** Immediately recycle everything (used on hard resets). */
  clearAll() {
    for (let k = 0; k < PK.COUNT; k++) {
      const list = this.lists[k];
      while (list.length) this.pool.release(list.pop());
    }
  }

  /* ----------------------------- emit helpers ----------------------------- */
  emitDust(x, y, vx, vy, size, life, tone, alpha) {
    const p = this.spawn(PK.DUST);
    if (!p) return;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.size = size; p.vr = size * 0.9;
    p.life = p.maxLife = life; p.tone = tone; p.z = alpha;
  }
  emitRipple(x, y, grow, life) {
    const p = this.spawn(PK.RIPPLE);
    if (!p) return;
    p.x = x; p.y = y; p.size = 2; p.vr = grow; p.life = p.maxLife = life;
  }
  emitSplash(x, y, n, power) {
    for (let i = 0; i < n; i++) {
      const p = this.spawn(PK.SPLASH);
      if (!p) return;
      p.x = x; p.y = y; p.vx = rand(-45, 45) * power; p.vy = -rand(50, 130) * power;
      p.life = p.maxLife = rand(0.18, 0.34);
    }
  }
  emitSparks(x, y, n, spread) {
    for (let i = 0; i < n; i++) {
      const p = this.spawn(PK.SPARK);
      if (!p) return;
      p.x = x; p.y = y; p.vx = rand(-spread, spread); p.vy = -rand(40, 170);
      p.life = p.maxLife = rand(0.2, 0.42);
    }
  }

  /* -------------------------------- update -------------------------------- */
  _rainLand(p, env) {
    if (p.x < -80 || p.x > World.VW + 80) return;
    if (env.scenery.waterAt(p.x, p.gy)) {
      this.emitRipple(p.x, p.gy, 22 + p.z * 30, 0.55);            // rings only on standing water
    } else if (Math.random() < 0.5) {
      this.emitSplash(p.x, p.gy, Math.random() < 0.35 ? 2 : 1, 0.45 + p.z * 0.55);
    }
  }

  /** Tornado lets go of a debris particle: it keeps its tangential speed and falls. */
  _eject(p, tor) {
    const r = tor ? tor.radiusAt(p.h) * p.rad : 40;
    p.mode = 0;
    p.vx = -Math.sin(p.ang) * p.w * r * 0.55 + (tor ? tor.vx : 0);
    p.vy = -rand(20, 90);
    p.life = p.maxLife = rand(1.1, 2.2);
    p.fade = 1;
    p.gy = World.laneBottom + 40;
  }

  /** A wind-blown leaf got sucked into the funnel → it becomes orbiting debris (same object, new list). */
  _capture(p, list, i, tor, dx, h) {
    const last = list.pop();
    if (i < list.length) list[i] = last;
    const deb = this.lists[PK.DEBRIS];
    if (deb.length >= PK_CAPS[PK.DEBRIS]) { this.pool.release(p); return; }
    p.kind = PK.DEBRIS; p.mode = 1; p.fade = 0;
    p.h = Math.max(0, h); p.ang = dx > 0 ? Math.PI : 0;
    p.rad = rand(0.8, 1.2); p.rm = 1.3; p.w = rand(4.5, 7.5); p.climb = rand(40, 100);
    p.z = rand(0.55, 0.95); p.tone = 2; p.life = 99; p.size = Math.max(p.size, 3);
    deb.push(p);
  }

  update(dt, env) {
    const L = this.lists;
    const wind = env.weather.wind;
    const tor = env.weather.tornado;
    const t = env.time;
    let list, i, p;

    // ---- rain: straight streaks that die on their personal ground line
    list = L[PK.RAIN];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.y >= p.gy) { if (!p.fade) this._rainLand(p, env); this._kill(list, i); }
      else if (p.life <= 0) this._kill(list, i);
    }

    // ---- splash droplets (ballistic)
    list = L[PK.SPLASH];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.vy += 520 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.life <= 0) this._kill(list, i);
    }

    // ---- ripples (expanding rings on water)
    list = L[PK.RIPPLE];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.size += p.vr * dt; p.life -= dt;
      if (p.life <= 0) this._kill(list, i);
    }

    // ---- snow: slow fall + sideways sway
    list = L[PK.SNOW];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.x += (wind * 0.45 * (0.5 + p.z * 0.5) + Math.sin(p.seed + t * 1.4) * 16) * dt;
      p.y += p.vy * dt; p.life -= dt;
      if (p.y >= p.gy || p.life <= 0) this._kill(list, i);
    }

    // ---- tornado debris: orbit the funnel while climbing, get flung out at the top
    list = L[PK.DEBRIS];
    const torOn = tor.strength > 0.03;
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      if (p.mode === 1) {
        if (!torOn) { this._eject(p, null); continue; }
        p.rm = damp(p.rm, 1, 1.5, dt);                       // spiral in from the surrounding ground
        const hn = p.h / tor.height;
        p.ang += p.w * dt * (1.7 - hn);                      // spins fastest near the base
        if (p.rm < 1.7) p.h += p.climb * dt;
        const r = tor.radiusAt(p.h) * p.rad * p.rm;
        p.x = tor.axisAt(p.h) + Math.cos(p.ang) * r;
        p.y = tor.y - p.h + Math.sin(p.ang) * r * 0.24;
        p.rot += p.vr * dt;
        if (p.h > tor.height * p.z) this._eject(p, tor);
      } else {
        p.vy += 260 * dt;
        p.vx *= 1 - Math.min(1, 0.7 * dt);
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.life -= dt;
        if (p.life <= 0 || p.y > p.gy) this._kill(list, i);
      }
    }

    // ---- dust / mist puffs
    list = L[PK.DUST];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.x += (p.vx + wind * 0.25) * dt; p.y += p.vy * dt;
      p.vx *= 1 - Math.min(1, 1.5 * dt); p.vy *= 1 - Math.min(1, 1.2 * dt);
      p.size += p.vr * dt; p.life -= dt;
      if (p.life <= 0) this._kill(list, i);
    }

    // ---- wind-blown leaves (can be captured by the tornado)
    list = L[PK.LEAF];
    const pull = tor.strength > 0.4;
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.vx = damp(p.vx, wind * 0.9 + Math.sin(p.seed + t * 2) * 30, 1.5, dt);
      p.vy = damp(p.vy, 26 + Math.cos(p.seed * 1.3 + t * 3.1) * 34 - Math.abs(wind) * 0.12, 2, dt);
      if (pull) {
        const dx = tor.x - p.x, h = tor.y - p.y;
        if (h > -10 && h < tor.height * 0.8 && Math.abs(dx) < 240) {
          p.vx += Math.sign(dx) * 420 * dt * tor.strength;
          p.vy -= 60 * dt;
          if (Math.abs(dx) < tor.radiusAt(Math.max(0, h)) + 16) { this._capture(p, list, i, tor, dx, h); continue; }
        }
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.life -= dt;
      if (p.life <= 0 || p.y > p.gy || p.x < -220 || p.x > World.VW + 220) this._kill(list, i);
    }

    // ---- lightning sparks
    list = L[PK.SPARK];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.vy += 480 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.life <= 0) this._kill(list, i);
    }

    // ---- sunny-day pollen motes
    list = L[PK.MOTE];
    for (i = list.length - 1; i >= 0; i--) {
      p = list[i];
      p.x += (wind * 0.3 + Math.sin(p.seed + t * 0.9) * 7) * dt;
      p.y += (Math.cos(p.seed * 1.7 + t * 0.7) * 5 - 3) * dt;
      p.life -= dt;
      if (p.life <= 0) this._kill(list, i);
    }
  }

  /* --------------------------------- draw --------------------------------- */
  /** Ground-level effects drawn underneath the animals. */
  drawGround(ctx) {
    const list = this.lists[PK.RIPPLE];
    if (!list.length) return;
    ctx.lineWidth = Math.max(1.2, World.px * 0.8);
    for (let b = 0; b < 3; b++) {
      let any = false;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const k = p.life / p.maxLife;
        if ((k > 0.66 ? 0 : k > 0.33 ? 1 : 2) !== b) continue;
        ctx.moveTo(p.x + p.size, p.y);
        ctx.ellipse(p.x, p.y, p.size, p.size * 0.3, 0, 0, TAU);
        any = true;
      }
      if (any) { ctx.strokeStyle = RIPPLE_CSS[b]; ctx.stroke(); }
    }
  }

  /** Tornado debris. orbiting=true → only particles on the given side of the funnel. */
  drawDebris(ctx, orbiting, front) {
    const list = this.lists[PK.DEBRIS];
    if (!list.length) return;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2.3, World.px * 1.1);
    for (let tone = 0; tone < 4; tone++) {
      let any = false;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.tone !== tone) continue;
        if (orbiting) { if (p.mode !== 1 || (Math.sin(p.ang) > 0) !== front) continue; }
        else if (p.mode !== 0) continue;
        const k = p.fade ? p.life / p.maxLife : 1;
        const c = Math.cos(p.rot) * p.size * k, s = Math.sin(p.rot) * p.size * k;
        ctx.moveTo(p.x - c, p.y - s);
        ctx.lineTo(p.x + c, p.y + s);
        any = true;
      }
      if (any) { ctx.strokeStyle = DEBRIS_COL[tone]; ctx.stroke(); }
    }
  }

  /** Mid-air effects that sit between the animals and the falling weather. */
  drawMid(ctx) {
    let list, i, p;

    list = this.lists[PK.DUST];
    if (list.length) {
      let tone = -1;
      for (i = 0; i < list.length; i++) {
        p = list[i];
        const k = p.life / p.maxLife;
        const a = p.z * Math.min(1, (1 - k) * 6) * k;
        if (a < 0.01) continue;
        if (p.tone !== tone) { tone = p.tone; ctx.fillStyle = DUST_COL[tone]; }
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    list = this.lists[PK.LEAF];
    if (list.length) {
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2.6, World.px * 1.2);
      for (let tone = 0; tone < 3; tone++) {
        let any = false;
        ctx.beginPath();
        for (i = 0; i < list.length; i++) {
          p = list[i];
          if (p.tone !== tone) continue;
          const k = p.fade ? p.life / p.maxLife : 1;
          const c = Math.cos(p.rot) * p.size * k, s = Math.sin(p.rot) * p.size * k * 0.6;
          ctx.moveTo(p.x - c, p.y - s);
          ctx.lineTo(p.x + c, p.y + s);
          any = true;
        }
        if (any) { ctx.strokeStyle = LEAF_COL[tone]; ctx.stroke(); }
      }
    }

    this.drawDebris(ctx, false, false);

    list = this.lists[PK.SPLASH];
    if (list.length) {
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1.4, World.px * 0.9);
      ctx.strokeStyle = 'rgba(225,238,250,0.7)';
      ctx.beginPath();
      for (i = 0; i < list.length; i++) {
        p = list[i];
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02);
      }
      ctx.stroke();
    }

    list = this.lists[PK.SPARK];
    if (list.length) {
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2, World.px);
      ctx.strokeStyle = '#fff2b3';
      ctx.beginPath();
      for (i = 0; i < list.length; i++) {
        p = list[i];
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      }
      ctx.stroke();
    }
  }

  /** Falling weather — drawn in front of the whole ground layer. */
  drawWeather(ctx, flash) {
    let list, i, p, b;

    list = this.lists[PK.RAIN];
    if (list.length) {
      ctx.lineCap = 'butt';
      for (b = 0; b < 2; b++) {
        ctx.beginPath();
        for (i = 0; i < list.length; i++) {
          p = list[i];
          if ((p.z >= 0.5) !== (b === 1)) continue;
          const k = p.size / p.vy;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * k, p.y - p.size);
        }
        const a = (b ? 0.5 : 0.28) + flash * 0.3;
        ctx.strokeStyle = 'rgba(206,224,242,' + a.toFixed(2) + ')';
        ctx.lineWidth = b ? Math.max(1.6, World.px * 0.95) : Math.max(1.1, World.px * 0.7);
        ctx.stroke();
      }
    }

    list = this.lists[PK.SNOW];
    if (list.length) {
      const minR = World.px * 0.6;
      for (b = 0; b < 2; b++) {
        ctx.beginPath();
        for (i = 0; i < list.length; i++) {
          p = list[i];
          if ((p.z >= 0.5) !== (b === 1)) continue;
          const r = Math.max(minR, p.size * (p.fade ? p.life / p.maxLife : 1));
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, TAU);
        }
        ctx.fillStyle = b ? 'rgba(255,255,255,0.95)' : 'rgba(240,246,255,0.65)';
        ctx.fill();
      }
    }

    list = this.lists[PK.MOTE];
    if (list.length) {
      ctx.fillStyle = '#fff6cf';
      const r0 = Math.max(1, World.px * 0.7);
      for (i = 0; i < list.length; i++) {
        p = list[i];
        ctx.globalAlpha = Math.sin(Math.PI * clamp(p.life / p.maxLife, 0, 1)) * 0.75;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r0 * p.size, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}
