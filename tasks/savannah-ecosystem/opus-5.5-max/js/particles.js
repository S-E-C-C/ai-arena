/* ==========================================================================
 * particles.js — pooled, budgeted, batch-rendered particle system
 *
 *  • ONE monomorphic `Particle` class for every effect (rain, snow, dust …):
 *    identical hidden class → fast property access, trivially poolable.
 *  • All particles come from a single bounded SV.ObjectPool.
 *  • Live particles sit in a dense array; removal is O(1) swap-remove and
 *    the dead particle is immediately returned to the pool.
 *  • Per-type live budgets (scaled by the adaptive quality level) keep the
 *    worst case bounded no matter how often the weather is switched.
 *  • Rendering is batched per type/depth-bucket: e.g. ALL raindrops of a depth
 *    bucket are one path and one stroke() call.
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { TAU, clamp, rand, chance, perSecond } = SV.math;

  const PT = {
    RAIN: 0, SPLASH: 1, RIPPLE: 2, SNOW: 3, DUST: 4, LEAF: 5, DEBRIS: 6,
    BREATH: 7, SPARK: 8, POLLEN: 9, MIST: 10, DROP: 11, SCORCH: 12,
  };
  const PT_NAMES = ['rain', 'splash', 'ripple', 'snow', 'dust', 'leaf', 'debris', 'breath', 'spark', 'pollen', 'mist', 'drop', 'scorch'];
  const NT = PT_NAMES.length;
  /** Max simultaneously-alive particles per type (before quality scaling). */
  const BUDGET = [1500, 380, 180, 950, 240, 110, 340, 70, 170, 80, 80, 170, 8];
  const MASK = (t) => 1 << t;

  const MODE_FREE = 0;
  const MODE_ORBIT = 1; // captured by the tornado vortex
  const MODE_FLUNG = 2; // thrown out of the vortex, falls ballistically

  const LEAF_COLORS = ['#5f8f35', '#b8a03c', '#8a5a2b'];
  const DEBRIS_COLORS = ['#4a3424', '#a58a55', '#6b6258'];
  const RAIN_STYLES = [
    { color: 'rgba(190,205,226,0.22)', width: 0.8 },
    { color: 'rgba(200,214,232,0.34)', width: 1.15 },
    { color: 'rgba(214,226,240,0.50)', width: 1.6 },
  ];
  const SNOW_ALPHA = [0.55, 0.78, 0.95];

  class Particle {
    constructor() {
      this.index = -1;
      this.reset();
    }
    reset() {
      this.type = 0;
      this.mode = MODE_FREE;
      this.x = 0; this.y = 0;
      this.vx = 0; this.vy = 0;
      this.z = 0; // depth: 0 = horizon … 1 = front edge
      this.groundY = 0; // y at which the particle meets the ground
      this.life = 0;
      this.maxLife = 1;
      this.size = 1;
      this.grow = 0;
      this.alpha = 1;
      this.rot = 0;
      this.vr = 0;
      this.seed = 0;
      this.color = 0;
      this.fade = 0; // > 0 → being retired, seconds left
      this.landed = false;
      // vortex orbit state
      this.ang = 0;
      this.rad = 0;
      this.h = 0;
    }
  }

  const bucketOf = (z) => (z < 0.34 ? 0 : z < 0.67 ? 1 : 2);

  class ParticleSystem {
    constructor(world) {
      this.world = world;
      this.pool = new SV.ObjectPool(() => new Particle(), { initial: 1200, max: 4800 });
      this.active = [];
      this.counts = new Int32Array(NT);
      this.budgetScale = 1; // adaptive quality hook
      this.spawnedTotal = 0;
      this.sleet = 0; // 0..1 — snow rendered as wet sleet (Wet season)
      const g = SV.gfx;
      this.sprites = {
        white: g.softDot(64, '255,255,255', 0.35),
        dust: g.softDot(64, '176,138,92', 0.35),
        warm: g.softDot(32, '255,226,150', 0.25),
        spark: g.softDot(32, '200,215,255', 0.2),
      };
    }

    /* ---------------------------------------------------------- lifecycle */
    spawn(type) {
      if (this.counts[type] >= BUDGET[type] * this.budgetScale) return null;
      const p = this.pool.acquire();
      if (p === null) return null; // pool exhausted → skip (bounded memory)
      p.reset();
      p.type = type;
      p.index = this.active.length;
      this.active.push(p);
      this.counts[type]++;
      this.spawnedTotal++;
      return p;
    }

    /** O(1) swap-remove + return to pool. */
    _kill(i) {
      const arr = this.active;
      const p = arr[i];
      const last = arr.pop();
      if (last !== p) {
        arr[i] = last;
        last.index = i;
      }
      this.counts[p.type]--;
      p.index = -1;
      this.pool.release(p);
    }

    /** Ask particles of the masked types to fade out within `fadeTime` seconds (then recycle). */
    retire(typeMask, fadeTime) {
      const ft = fadeTime || 0.6;
      const arr = this.active;
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (typeMask & MASK(p.type) && (p.fade === 0 || p.fade > ft)) p.fade = ft;
      }
    }

    /** Immediately recycle every particle of the masked types. */
    releaseAll(typeMask) {
      const m = typeMask === undefined ? ~0 : typeMask;
      for (let i = this.active.length - 1; i >= 0; i--) {
        if (m & MASK(this.active[i].type)) this._kill(i);
      }
    }

    count(type) {
      return this.counts[type];
    }
    get live() {
      return this.active.length;
    }

    /* ------------------------------------------------------------ spawners */
    spawnRain(x, y, z, vx, vy) {
      const p = this.spawn(PT.RAIN);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.vx = vx; p.vy = vy;
      p.groundY = this.world.zToY(z);
      p.size = 0.018 + z * 0.012; // streak length factor (seconds of motion blur)
      return p;
    }

    spawnRipple(x, y, z, size) {
      const p = this.spawn(PT.RIPPLE);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.size = size * (7 + z * 9);
      p.maxLife = 0.75 + Math.random() * 0.35;
      return p;
    }

    spawnSplash(x, y, z, n, vx) {
      for (let k = 0; k < n; k++) {
        const s = this.spawn(PT.SPLASH);
        if (!s) return;
        s.x = x; s.y = y - 1; s.z = z;
        s.groundY = y + 1;
        s.vx = rand(-38, 38) * (0.4 + z) + (vx || 0) * 0.08;
        s.vy = -rand(45, 105) * (0.45 + z);
        s.maxLife = 0.5;
        s.size = 0.7 + z * 1.1;
      }
    }

    spawnSnow(x, y, z) {
      const p = this.spawn(PT.SNOW);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.groundY = this.world.zToY(z);
      p.vx = rand(-6, 6);
      p.vy = 22 + z * 46 + Math.random() * 12;
      p.size = 0.9 + z * 2.6 + Math.random() * 0.6;
      p.rot = 6 + Math.random() * 14; // sway amplitude
      p.vr = 0.8 + Math.random() * 1.6; // sway frequency
      p.seed = Math.random() * TAU;
      p.maxLife = 60;
      return p;
    }

    spawnDust(x, y, z, size, vx, vy, life, alpha) {
      const p = this.spawn(PT.DUST);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.groundY = this.world.zToY(z);
      p.size = size; p.grow = size * 0.6;
      p.vx = vx; p.vy = vy;
      p.maxLife = life; p.alpha = alpha;
      return p;
    }

    spawnMist(x, y, z) {
      const p = this.spawn(PT.MIST);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.size = 24 + z * 40; p.grow = 10;
      p.vx = rand(-8, 8); p.vy = -rand(1, 5);
      p.maxLife = rand(3, 5); p.alpha = 0.16 + z * 0.12;
      return p;
    }

    spawnLeaf(x, y, z, colorIdx) {
      const p = this.spawn(PT.LEAF);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.groundY = this.world.zToY(z);
      p.vx = rand(-10, 10); p.vy = rand(0, 20);
      p.size = 2.2 + z * 2.4;
      p.rot = Math.random() * TAU; p.vr = rand(-6, 6);
      p.seed = Math.random() * TAU;
      p.color = colorIdx;
      p.maxLife = 14;
      return p;
    }

    spawnDebris(x, y, z, colorIdx) {
      const p = this.spawn(PT.DEBRIS);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.groundY = this.world.zToY(z);
      p.size = 1.4 + Math.random() * 2.6;
      p.rot = Math.random() * TAU; p.vr = rand(-9, 9);
      p.color = colorIdx;
      p.seed = Math.random();
      p.maxLife = 9;
      return p;
    }

    spawnBreath(x, y, s, dir) {
      const p = this.spawn(PT.BREATH);
      if (!p) return null;
      p.x = x; p.y = y;
      p.size = 3 * s; p.grow = 9 * s;
      p.vx = 14 * dir * s; p.vy = -6 * s;
      p.maxLife = 1.3; p.alpha = 0.45;
      return p;
    }

    spawnSparks(x, y, n) {
      for (let k = 0; k < n; k++) {
        const p = this.spawn(PT.SPARK);
        if (!p) return;
        const a = -Math.PI * Math.random();
        const sp = rand(60, 260);
        p.x = x; p.y = y;
        p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
        p.groundY = y + 4;
        p.maxLife = rand(0.35, 0.9);
        p.size = rand(1.2, 2.4);
      }
    }

    spawnPollen(x, y, warm) {
      const p = this.spawn(PT.POLLEN);
      if (!p) return null;
      p.x = x; p.y = y;
      p.vx = rand(-6, 10); p.vy = rand(-6, 2);
      p.seed = Math.random() * TAU;
      p.size = rand(1, 2.2);
      p.color = warm ? 1 : 0;
      p.maxLife = rand(4, 8);
      return p;
    }

    spawnDrop(x, y, vx, vy, groundY, z) {
      const p = this.spawn(PT.DROP);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.vx = vx; p.vy = vy;
      p.groundY = groundY;
      p.size = rand(0.9, 1.8);
      p.maxLife = 2.5;
      return p;
    }

    spawnScorch(x, y, z) {
      const p = this.spawn(PT.SCORCH);
      if (!p) return null;
      p.x = x; p.y = y; p.z = z;
      p.size = 10 + z * 16;
      p.maxLife = 7;
      return p;
    }

    /* -------------------------------------------------------------- update */
    update(dt) {
      const w = this.world;
      const wind = w.weather.windX;
      const tor = w.weather.tornado;
      const torOn = tor.active && tor.strength > 0.05;
      const arr = this.active;
      for (let i = arr.length - 1; i >= 0; i--) {
        const p = arr[i];
        p.life += dt;
        let alive = true;
        if (p.fade > 0) {
          p.fade -= dt;
          if (p.fade <= 0) alive = false;
        }
        if (alive) alive = p.mode === MODE_ORBIT ? this._orbit(p, dt, tor, torOn) : this._step(p, dt, wind, tor, torOn);
        if (!alive) this._kill(i);
      }
    }

    _step(p, dt, wind, tor, torOn) {
      switch (p.type) {
        case PT.RAIN:
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.y >= p.groundY) {
            this._rainImpact(p);
            return false;
          }
          return true;

        case PT.SPLASH:
        case PT.DROP:
          p.vy += 980 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.vy > 0 && p.y >= p.groundY) {
            if (p.type === PT.DROP && chance(0.4) && this.world.isWaterAt(p.x, p.groundY)) this.spawnRipple(p.x, p.groundY, p.z, 0.6);
            return false;
          }
          return p.life < p.maxLife;

        case PT.RIPPLE:
        case PT.SCORCH:
          return p.life < p.maxLife;

        case PT.SNOW: {
          if (p.mode === MODE_FREE && torOn && this._tryCapture(p, tor, dt)) return true;
          const sway = Math.cos(p.life * p.vr + p.seed) * p.rot;
          p.x += (p.vx + wind * (0.35 + 0.65 * p.z) + sway) * dt;
          p.y += p.vy * dt;
          if (p.y >= p.groundY) return false; // settles (accumulation is integrated by WeatherManager)
          return p.life < p.maxLife && p.x > -80 && p.x < this.world.W + 80;
        }

        case PT.DUST:
        case PT.MIST:
        case PT.BREATH:
          if (p.type !== PT.BREATH && p.mode === MODE_FREE && torOn && this._tryCapture(p, tor, dt)) return true;
          p.x += (p.vx + wind * (p.type === PT.BREATH ? 0.25 : 0.55)) * dt;
          p.y += p.vy * dt;
          p.size += p.grow * dt;
          return p.life < p.maxLife;

        case PT.LEAF:
          if (p.landed) return p.life < p.maxLife;
          if (p.mode === MODE_FREE && torOn && this._tryCapture(p, tor, dt)) return true;
          p.vx += (wind - p.vx) * 1.4 * dt; // air drag pulls toward wind velocity
          p.vy += (55 - p.vy) * 1.1 * dt; // flutter toward terminal fall speed
          p.x += (p.vx + Math.sin(p.life * 3.1 + p.seed) * 26) * dt;
          p.y += p.vy * dt;
          p.rot += p.vr * dt;
          if (p.y >= p.groundY) {
            p.y = p.groundY;
            p.landed = true;
            p.maxLife = p.life + 2.5;
            p.fade = 2.5;
          }
          return p.life < p.maxLife && p.x > -120 && p.x < this.world.W + 120;

        case PT.DEBRIS:
          if (p.mode === MODE_FREE && torOn && this._tryCapture(p, tor, dt)) return true;
          p.vy += 320 * dt;
          p.vx *= 1 - 0.5 * dt;
          p.x += (p.vx + wind * 0.2) * dt;
          p.y += p.vy * dt;
          p.rot += p.vr * dt;
          if (p.vy > 0 && p.y >= p.groundY) return false;
          return p.life < p.maxLife;

        case PT.SPARK:
          p.vy += 560 * dt;
          p.vx *= 1 - 1.5 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.y > p.groundY) {
            p.y = p.groundY;
            p.vy *= -0.3;
            p.vx *= 0.5;
          }
          return p.life < p.maxLife;

        case PT.POLLEN:
          p.x += (p.vx + wind * 0.35 + Math.sin(p.life * 1.7 + p.seed) * 12) * dt;
          p.y += (p.vy + Math.cos(p.life * 1.3 + p.seed * 2) * 9) * dt;
          return p.life < p.maxLife;
      }
      return false;
    }

    _rainImpact(p) {
      const w = this.world;
      if (w.isWaterAt(p.x, p.groundY)) {
        if (chance(0.45)) this.spawnRipple(p.x, p.groundY, p.z, 0.45 + p.z * 0.6);
      } else if (p.z > 0.2 && chance(0.5)) {
        this.spawnSplash(p.x, p.groundY, p.z, p.z > 0.65 ? 2 : 1, p.vx);
      }
    }

    /* ------------------------------------------------ tornado interaction */
    /** Loose particles near the funnel base get sucked into the vortex. */
    _tryCapture(p, tor, dt) {
      const dx = p.x - tor.screenX;
      const h = tor.baseY - p.y;
      if (h < -40 || h > tor.height * 0.6) return false;
      const reach = tor.radiusAt(clamp(h / tor.height, 0, 1)) * 2.4 + 70 * tor.scale;
      if (dx > reach || dx < -reach) return false;
      if (!perSecond(2.5 * tor.strength, dt)) return false;
      p.mode = MODE_ORBIT;
      p.ang = dx >= 0 ? 0.2 : Math.PI - 0.2;
      p.rad = Math.abs(dx);
      p.h = Math.max(0, h);
      p.fade = 0;
      p.maxLife = p.life + rand(3, 7);
      return true;
    }

    /** Orbit around the (moving, swaying) funnel axis while climbing. */
    _orbit(p, dt, tor, torOn) {
      if (!torOn) {
        this._fling(p, tor);
        return true;
      }
      const H = tor.height;
      const hn = clamp(p.h / H, 0, 1);
      const targetR = tor.radiusAt(hn) * (0.85 + 0.6 * ((p.seed * 7.13) % 1)) + 6;
      p.rad += (targetR - p.rad) * Math.min(1, dt * 2.5);
      const omega = (2.4 + 80 / (p.rad + 25)) * tor.spin; // faster close to the axis
      p.ang += omega * dt;
      p.h += (36 + 80 * hn) * dt * tor.strength;
      p.x = tor.axisX(hn) + Math.cos(p.ang) * p.rad;
      p.y = tor.baseY - p.h + Math.sin(p.ang) * p.rad * 0.22;
      p.rot += p.vr * dt;
      if (hn >= 0.9 || p.life > p.maxLife) this._fling(p, tor);
      return true;
    }

    _fling(p, tor) {
      const omega = (2.4 + 80 / (p.rad + 25)) * (tor.spin || 1);
      p.mode = MODE_FLUNG;
      p.vx = -Math.sin(p.ang) * omega * p.rad * 0.7;
      p.vy = -rand(20, 90);
      p.maxLife = p.life + 4;
      if (p.type === PT.SNOW || p.type === PT.LEAF) {
        p.vy = 10;
      }
      if (p.type === PT.DUST || p.type === PT.MIST) p.fade = 1.6;
    }

    /* ---------------------------------------------------------------- draw */
    /** Ground-attached effects: ripples and lightning scorch marks (drawn under creatures). */
    drawGround(ctx) {
      const arr = this.active;
      if (this.counts[PT.RIPPLE] + this.counts[PT.SCORCH] === 0) return;
      ctx.save();
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (p.type === PT.SCORCH) {
          const k = p.life / p.maxLife;
          ctx.globalAlpha = 0.42 * (1 - k);
          ctx.fillStyle = '#1d140c';
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.size, p.size * 0.3, 0, 0, TAU);
          ctx.fill();
          if (k < 0.25) {
            ctx.globalAlpha = (0.25 - k) * 3.2;
            ctx.fillStyle = '#ffb347';
            ctx.beginPath();
            ctx.ellipse(p.x, p.y, p.size * 0.4, p.size * 0.12, 0, 0, TAU);
            ctx.fill();
          }
        }
      }
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = 'rgba(225,238,248,1)';
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (p.type !== PT.RIPPLE) continue;
        const k = p.life / p.maxLife;
        const r = p.size * (0.25 + 0.75 * k);
        ctx.globalAlpha = 0.55 * (1 - k);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, r, r * 0.28, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** Everything airborne (drawn above creatures). */
    drawAir(ctx) {
      const arr = this.active;
      const n = arr.length;
      if (n === 0) return;
      const c = this.counts;
      ctx.save();
      ctx.lineCap = 'round';

      /* --- soft sprites: mist / dust / breath (behind precipitation) --- */
      if (c[PT.MIST] + c[PT.DUST] + c[PT.BREATH] > 0) {
        for (let i = 0; i < n; i++) {
          const p = arr[i];
          const t = p.type;
          if (t !== PT.MIST && t !== PT.DUST && t !== PT.BREATH) continue;
          const k = p.life / p.maxLife;
          let a = p.alpha * Math.min(1, k * 5) * (1 - k);
          if (p.fade > 0) a *= Math.min(1, p.fade / 0.6);
          if (p.mode === MODE_ORBIT && Math.sin(p.ang) < 0) a *= 0.55;
          if (a <= 0.005) continue;
          ctx.globalAlpha = a;
          const s = p.size;
          ctx.drawImage(t === PT.DUST ? this.sprites.dust : this.sprites.white, p.x - s, p.y - s, s * 2, s * 2);
        }
        ctx.globalAlpha = 1;
      }

      /* --- rain: one path per depth bucket --- */
      if (c[PT.RAIN] > 0) {
        for (let b = 0; b < 3; b++) {
          ctx.beginPath();
          let any = false;
          for (let i = 0; i < n; i++) {
            const p = arr[i];
            if (p.type !== PT.RAIN || bucketOf(p.z) !== b) continue;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * p.size, p.y - p.vy * p.size);
            any = true;
          }
          if (any) {
            ctx.strokeStyle = RAIN_STYLES[b].color;
            ctx.lineWidth = RAIN_STYLES[b].width;
            ctx.stroke();
          }
        }
      }

      /* --- splashes + trunk water drops --- */
      if (c[PT.SPLASH] + c[PT.DROP] > 0) {
        ctx.fillStyle = 'rgba(215,230,245,0.75)';
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const p = arr[i];
          if (p.type !== PT.SPLASH && p.type !== PT.DROP) continue;
          ctx.moveTo(p.x + p.size, p.y);
          ctx.arc(p.x, p.y, p.size, 0, TAU);
        }
        ctx.fill();
      }

      /* --- snow / sleet: one path per depth bucket --- */
      if (c[PT.SNOW] > 0) {
        const sleetK = 1 - this.sleet * 0.45;
        for (let b = 0; b < 3; b++) {
          ctx.beginPath();
          let any = false;
          for (let i = 0; i < n; i++) {
            const p = arr[i];
            if (p.type !== PT.SNOW || bucketOf(p.z) !== b) continue;
            const r = p.size * sleetK;
            ctx.moveTo(p.x + r, p.y);
            ctx.arc(p.x, p.y, r, 0, TAU);
            any = true;
          }
          if (any) {
            ctx.fillStyle = 'rgba(255,255,255,' + (SNOW_ALPHA[b] * (1 - this.sleet * 0.35)).toFixed(3) + ')';
            ctx.fill();
          }
        }
      }

      /* --- leaves & tornado debris: rotated quads batched by colour --- */
      if (c[PT.LEAF] + c[PT.DEBRIS] > 0) {
        for (let col = 0; col < 3; col++) {
          for (let kind = 0; kind < 2; kind++) {
            const type = kind === 0 ? PT.LEAF : PT.DEBRIS;
            if (c[type] === 0) continue;
            ctx.beginPath();
            let any = false;
            for (let i = 0; i < n; i++) {
              const p = arr[i];
              if (p.type !== type || p.color !== col) continue;
              const cs = Math.cos(p.rot);
              const sn = Math.sin(p.rot);
              const L = p.size * (kind === 0 ? 1.6 : 1.2);
              const Wd = p.size * (kind === 0 ? 0.7 : 0.45);
              // diamond (leaf) / sliver (debris) built from 4 rotated points
              ctx.moveTo(p.x + cs * L, p.y + sn * L);
              ctx.lineTo(p.x - sn * Wd, p.y + cs * Wd);
              ctx.lineTo(p.x - cs * L, p.y - sn * L);
              ctx.lineTo(p.x + sn * Wd, p.y - cs * Wd);
              ctx.closePath();
              any = true;
            }
            if (any) {
              ctx.fillStyle = kind === 0 ? LEAF_COLORS[col] : DEBRIS_COLORS[col];
              ctx.fill();
            }
          }
        }
      }

      /* --- additive glows: sparks + pollen/insects --- */
      if (c[PT.SPARK] + c[PT.POLLEN] > 0) {
        ctx.globalCompositeOperation = 'lighter';
        if (c[PT.SPARK] > 0) {
          ctx.strokeStyle = 'rgba(255,240,200,0.9)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const p = arr[i];
            if (p.type !== PT.SPARK) continue;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
          }
          ctx.stroke();
        }
        for (let i = 0; i < n; i++) {
          const p = arr[i];
          if (p.type !== PT.SPARK && p.type !== PT.POLLEN) continue;
          const k = p.life / p.maxLife;
          let a;
          let spr;
          let s;
          if (p.type === PT.SPARK) {
            a = 1 - k;
            spr = this.sprites.spark;
            s = p.size * 4;
          } else {
            a = Math.min(1, k * 4) * (1 - k) * (0.55 + 0.45 * Math.sin(p.life * 6 + p.seed));
            spr = this.sprites.warm;
            s = p.size * 3.2;
          }
          if (p.fade > 0) a *= Math.min(1, p.fade / 0.6);
          if (a <= 0.01) continue;
          ctx.globalAlpha = a;
          ctx.drawImage(spr, p.x - s, p.y - s, s * 2, s * 2);
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }

      ctx.restore();
    }
  }

  SV.PT = PT;
  SV.PMODE = { FREE: MODE_FREE, ORBIT: MODE_ORBIT, FLUNG: MODE_FLUNG };
  SV.PT_NAMES = PT_NAMES;
  SV.PT_MASK = MASK;
  SV.PARTICLE_BUDGET = BUDGET;
  SV.ParticleSystem = ParticleSystem;
})();
