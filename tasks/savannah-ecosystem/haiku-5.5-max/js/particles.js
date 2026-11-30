/*
 * particles.js — ParticleSystem with one object pool per particle type.
 *
 * Why typed pools?
 *  - Each type has a different lifetime and update rule, and a fixed capacity
 *    that bounds the work per frame. A flood of rain can never starve the
 *    tornado debris, and vice versa.
 *  - Every pool is preallocated (ObjectPool). Spawning when a pool is full
 *    simply drops the particle, so frame time stays flat during long storms.
 *
 * Lifecycle
 *  - spawnX()  acquires from a pool and initialises the fields.
 *  - update()  moves every live particle; a particle that lands, expires or
 *              leaves the screen is released back to its pool immediately.
 *  - retire()  is how a weather change cleans up: particles of that type stop
 *              being replenished and fade out over `fadeTime`, then they are
 *              released. Nothing lingers after a switch.
 *  - Drawing is batched where possible (one path per frame for rain streaks).
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { ObjectPool, Num, TAU } = NS;

  const CAPACITY = {
    rain: 1000,
    snow: 520,
    splash: 170,
    motes: 90,
    debris: 150,
    spray: 120,
    puffs: 140,
    sparks: 90,
  };

  const DEBRIS_COLORS = ['#b08a58', '#7d8f3a', '#6b5638', '#d6c19a'];

  /** One shape for every particle. Keeping a single hidden class keeps V8 fast. */
  class Particle {
    constructor() {
      this.x = 0;
      this.y = 0;
      this.vx = 0;
      this.vy = 0;
      this.age = 0;
      this.life = 1;
      this.size = 1;
      this.rot = 0;
      this.vr = 0;
      this.phase = 0;
      this.alpha = 1;
      this.aux = 0;
      this.aux2 = 0;
      this.yLand = 0;
      this.h = 0;
      this.radial = 1;
      this.color = 0;
      this.retiring = false;
      this.fadeTime = 1;
      this._alive = false;
      this._index = -1;
    }
    reset() {
      this.age = 0;
      this.alpha = 1;
      this.retiring = false;
      this.fadeTime = 1;
      this.rot = 0;
      this.vr = 0;
      this.phase = 0;
      this.aux = 0;
      this.aux2 = 0;
      this.h = 0;
      this.radial = 1;
      this.color = 0;
    }
  }

  /** Soft radial sprite drawn once; puffs and sparks are drawImage()'d each frame. */
  function makeSprite(rgb) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${rgb},0.9)`);
    grad.addColorStop(0.5, `rgba(${rgb},0.35)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return c;
  }

  const factory = () => new Particle();

  class ParticleSystem {
    constructor() {
      this.rain = new ObjectPool(CAPACITY.rain, factory);
      this.snow = new ObjectPool(CAPACITY.snow, factory);
      this.splash = new ObjectPool(CAPACITY.splash, factory);
      this.motes = new ObjectPool(CAPACITY.motes, factory);
      this.debris = new ObjectPool(CAPACITY.debris, factory);
      this.spray = new ObjectPool(CAPACITY.spray, factory);
      this.puffs = new ObjectPool(CAPACITY.puffs, factory);
      this.sparks = new ObjectPool(CAPACITY.sparks, factory);

      this.dustSprite = makeSprite('214,196,160');
      this.sparkSprite = makeSprite('255,236,190');

      /** Called when a raindrop lands: (x, y, size). Puddles subscribe here. */
      this.onRainLand = null;
    }

    /* ----------------------------------------------------------------- spawn */

    spawnRain(x, y, yLand, vx, vy, size) {
      const p = this.rain.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.yLand = yLand;
      p.vx = vx;
      p.vy = vy;
      p.size = size;
      return p;
    }

    spawnSnow(x, y, yLand, vx, vy, size, phase) {
      const p = this.snow.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.yLand = yLand;
      p.vx = vx;
      p.vy = vy;
      p.size = size;
      p.phase = phase;
      p.aux = 14; // sway amplitude in px/s (scaled in update)
      return p;
    }

    spawnSplash(x, y, maxR, life) {
      const p = this.splash.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.size = maxR;
      p.life = life;
      return p;
    }

    spawnMote(x, y, vx, vy, size, phase) {
      const p = this.motes.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.size = size;
      p.phase = phase;
      p.life = Infinity; // motes recycle themselves at the screen edge
      return p;
    }

    /**
     * Tornado debris. It orbits the funnel while attached, then flings outward and
     * falls to the ground when the funnel dissolves.
     */
    spawnDebris(h, angle, radial, vy, life, color, angularSpeed, size) {
      const p = this.debris.acquire();
      if (!p) return null;
      p.reset();
      p.h = h;
      p.phase = angle;
      p.radial = radial;
      p.aux = vy; // rise speed while attached to the funnel
      p.life = life;
      p.color = color;
      p.vr = angularSpeed;
      p.size = size;
      p.aux2 = 0; // 0 = attached to the funnel, 1 = detached and falling
      return p;
    }

    spawnSpray(x, y, vx, vy, yLand) {
      const p = this.spray.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.yLand = yLand;
      p.life = 1.4;
      p.size = 1.4;
      return p;
    }

    spawnPuff(x, y, size, growth, vx, life) {
      const p = this.puffs.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.size = size;
      p.aux = growth;
      p.vx = vx;
      p.life = life;
      return p;
    }

    spawnSpark(x, y, vx, vy, yLand) {
      const p = this.sparks.acquire();
      if (!p) return null;
      p.reset();
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.yLand = yLand;
      p.life = 0.45;
      p.size = 1.6;
      return p;
    }

    /**
     * Keeps the dust-mote population at `target`. Extra motes fade out; missing
     * motes are spawned at random positions inside the viewport.
     */
    ensureMotes(target, view) {
      const pool = this.motes;
      let live = 0;
      for (let i = 0; i < pool.activeCount; i++) {
        if (!pool.active[i].retiring) live++;
      }
      while (live < target) {
        const p = this.spawnMote(
          view.rng.range(0, view.W),
          view.rng.range(0, view.H),
          view.rng.range(-6, 6) * view.s,
          view.rng.range(-3, 3) * view.s,
          view.rng.range(0.8, 1.8) * view.s,
          view.rng.range(0, TAU)
        );
        if (!p) break;
        live++;
      }
      for (let i = 0; i < pool.activeCount && live > target; i++) {
        const p = pool.active[i];
        if (!p.retiring) {
          p.retiring = true;
          p.fadeTime = 2.5;
          live--;
        }
      }
    }

    /**
     * Marks every live particle of one pool as retiring: no respawn, fade out
     * over `fadeTime` seconds, then the pool gets the object back.
     */
    retire(poolName, fadeTime = 1) {
      const pool = this[poolName];
      if (!pool) return;
      for (let i = 0; i < pool.activeCount; i++) {
        const p = pool.active[i];
        if (!p.retiring) {
          p.retiring = true;
          p.fadeTime = Math.max(0.05, fadeTime);
        }
      }
    }

    /** Returns every pooled object to its free stack (used on resize and reset). */
    clearAll() {
      for (const name of Object.keys(CAPACITY)) this[name].releaseAll();
    }

    /* ---------------------------------------------------------------- update */

    /**
     * @param {number} dt
     * @param {object} env  {W, H, s, yH, wind, time, tornado}
     *   tornado: {x, y, height, radiusAt(h), attached} or null
     */
    update(dt, env) {
      this._updateRain(dt, env);
      this._updateSnow(dt, env);
      this._updateSplash(dt, env);
      this._updateMotes(dt, env);
      this._updateDebris(dt, env);
      this._updateSpray(dt, env);
      this._updatePuffs(dt, env);
      this._updateSparks(dt, env);
    }

    /** Fades a retiring particle. Returns true if it has just been released. */
    _retireFade(pool, p, dt) {
      if (!p.retiring) return false;
      p.alpha -= dt / p.fadeTime;
      if (p.alpha <= 0) {
        pool.release(p);
        return true;
      }
      return false;
    }

    _updateRain(dt, env) {
      const pool = this.rain;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.x += p.vx * dt; // wind is already baked into vx at spawn time
        p.y += p.vy * dt;
        if (p.y >= p.yLand) {
          // Landing: a splash ring and (optionally) a puddle feed via the callback.
          if (this.onRainLand) this.onRainLand(p.x, p.yLand, p.size);
          if (p.size > 0.9) this.spawnSplash(p.x, p.yLand, 4 + 5 * p.size * env.s, 0.32);
          pool.release(p);
        } else if (p.x < -40 || p.x > env.W + 40) {
          pool.release(p);
        } else {
          this._retireFade(pool, p, dt);
        }
      }
    }

    _updateSnow(dt, env) {
      const pool = this.snow;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.phase += dt * 2.2;
        p.rot += dt * 0.8;
        p.x += (p.vx + Math.sin(p.phase) * p.aux * env.s) * dt;
        p.y += p.vy * dt;
        if (p.y >= p.yLand || p.x < -40 || p.x > env.W + 40) {
          pool.release(p);
          continue;
        }
        this._retireFade(pool, p, dt);
      }
    }

    _updateSplash(dt, env) {
      const pool = this.splash;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.age += dt;
        if (p.age >= p.life) pool.release(p);
      }
    }

    /** Motes never expire: they wrap around the viewport so the population is stable. */
    _updateMotes(dt, env) {
      const pool = this.motes;
      const t = env.t;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.age += dt;
        p.x += (p.vx + env.wind * 30 * env.s + Math.sin(t * 0.7 + p.phase) * 4 * env.s) * dt;
        p.y += (p.vy + Math.cos(t * 0.5 + p.phase) * 2 * env.s) * dt;
        if (p.x < -6) p.x += env.W + 12;
        else if (p.x > env.W + 6) p.x -= env.W + 12;
        if (p.y < -6) p.y += env.H + 12;
        else if (p.y > env.H + 6) p.y -= env.H + 12;
        if (this._retireFade(pool, p, dt)) continue;
      }
    }

    /**
     * Tornado debris: while the funnel stands, each piece climbs and orbits it
     * (radius follows the funnel profile). Once the funnel is gone, the pieces are
     * thrown outward and fall under gravity.
     */
    _updateDebris(dt, env) {
      const pool = this.debris;
      const tor = env.tornado;
      const gravity = 260 * env.s;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.age += dt;
        if (p.age >= p.life) {
          pool.release(p);
          continue;
        }
        if (p.aux2 === 0 && !(tor && tor.attached)) {
          // The funnel has dissolved: release this piece to fall from where it is.
          p.aux2 = 1;
          p.vx = -Math.sin(p.phase) * 20 * env.s;
          p.vy = 0;
        }
        if (p.aux2 === 0) {
          p.h += p.aux * dt;
          if (p.h >= tor.height) {
            // Reached the top of the funnel: detach, keeping the orbital tangent velocity.
            const rr = tor.radiusAt(tor.height) * p.radial;
            p.aux2 = 1;
            p.vx = -Math.sin(p.phase) * rr * p.vr;
            p.vy = 0;
          } else {
            p.phase += p.vr * dt;
            const r = tor.radiusAt(p.h) * p.radial;
            p.x = tor.x + Math.cos(p.phase) * r;
            p.y = tor.y - p.h + Math.sin(p.phase) * r * 0.3;
            p.alpha = Math.min(1, p.age * 4);
            continue;
          }
        }
        if (p.aux2 === 1) {
          p.vy += gravity * dt;
          p.vx *= 1 - 0.6 * dt;
          p.x += (p.vx + env.wind * 80 * env.s) * dt;
          p.y += p.vy * dt;
          const ground = tor ? tor.y : env.H;
          if (p.y >= ground + 6 * env.s || p.x < -60 || p.x > env.W + 60) {
            pool.release(p);
            continue;
          }
          if (p.life - p.age < 0.6) p.alpha = (p.life - p.age) / 0.6;
        }
      }
    }

    _updateSpray(dt, env) {
      const pool = this.spray;
      const gravity = 420 * env.s;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.age += dt;
        p.vy += gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.y >= p.yLand || p.age >= p.life) pool.release(p);
      }
    }

    _updatePuffs(dt, env) {
      const pool = this.puffs;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.age += dt;
        if (p.age >= p.life) {
          pool.release(p);
          continue;
        }
        p.x += (p.vx + env.wind * 40 * env.s) * dt;
        p.y -= 6 * env.s * dt;
        p.size += p.aux * dt;
        p.alpha = 1 - p.age / p.life;
      }
    }

    _updateSparks(dt, env) {
      const pool = this.sparks;
      const gravity = 900 * env.s;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const p = pool.active[i];
        p.age += dt;
        p.vy += gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.age >= p.life || p.y >= p.yLand) pool.release(p);
      }
    }

    /* ------------------------------------------------------------------ draw */

    /** Ground-level effects: splash rings (drawn before the animals). */
    drawGround(g, env) {
      const pool = this.splash;
      if (pool.activeCount === 0) return;
      g.lineWidth = 1;
      for (let i = 0; i < pool.activeCount; i++) {
        const p = pool.active[i];
        const t = p.age / p.life;
        const r = Num.lerp(0.5, p.size, Num.smoothstep(t));
        g.strokeStyle = `rgba(235,246,255,${(0.75 * (1 - t)).toFixed(3)})`;
        g.beginPath();
        g.ellipse(p.x, p.y, r, r * 0.32, 0, 0, TAU);
        g.stroke();
      }
    }

    /** Effects that sit on top of the animals: dust puffs, water spray, sparks. */
    drawFx(g, env) {
      const puffs = this.puffs;
      for (let i = 0; i < puffs.activeCount; i++) {
        const p = puffs.active[i];
        const d = p.size * 2;
        g.globalAlpha = Math.max(0, p.alpha) * 0.55;
        g.drawImage(this.dustSprite, p.x - p.size, p.y - p.size, d, d);
      }

      const spray = this.spray;
      g.fillStyle = '#e9f6ff';
      for (let i = 0; i < spray.activeCount; i++) {
        const p = spray.active[i];
        g.globalAlpha = Math.max(0, 1 - p.age / p.life) * 0.9;
        g.beginPath();
        g.arc(p.x, p.y, p.size * env.s, 0, TAU);
        g.fill();
      }

      const sparks = this.sparks;
      for (let i = 0; i < sparks.activeCount; i++) {
        const p = sparks.active[i];
        const d = 9 * env.s;
        g.globalAlpha = Math.max(0, 1 - p.age / p.life);
        g.drawImage(this.sparkSprite, p.x - d / 2, p.y - d / 2, d, d);
      }
      g.globalAlpha = 1;
    }

    /** Airborne particles: motes, tornado debris, rain and snow. */
    drawAir(g, env) {
      const motes = this.motes;
      g.fillStyle = 'rgb(255,236,190)';
      for (let i = 0; i < motes.activeCount; i++) {
        const p = motes.active[i];
        const pulse = 0.5 + 0.5 * Math.sin(p.age * 1.3 + p.phase);
        g.globalAlpha = Math.max(0, p.alpha) * (0.25 + 0.4 * pulse);
        g.beginPath();
        g.arc(p.x, p.y, p.size, 0, TAU);
        g.fill();
      }

      const debris = this.debris;
      for (let i = 0; i < debris.activeCount; i++) {
        const p = debris.active[i];
        g.globalAlpha = Math.max(0, Math.min(1, p.alpha)) * 0.9;
        g.fillStyle = DEBRIS_COLORS[p.color];
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.phase * 1.7);
        g.fillRect(-p.size, -p.size * 0.5, p.size * 2, p.size);
        g.restore();
      }

      // Rain: all streaks in one path, one stroke call.
      const rain = this.rain;
      if (rain.activeCount > 0) {
        g.strokeStyle = 'rgba(205,222,240,0.8)';
        g.lineWidth = Math.max(1, 1.1 * env.s);
        g.globalAlpha = 0.55;
        g.beginPath();
        for (let i = 0; i < rain.activeCount; i++) {
          const p = rain.active[i];
          const k = 0.04 * p.size;
          g.moveTo(p.x, p.y);
          g.lineTo(p.x - p.vx * k, p.y - p.vy * k);
        }
        g.stroke();
      }

      const snow = this.snow;
      g.fillStyle = '#ffffff';
      for (let i = 0; i < snow.activeCount; i++) {
        const p = snow.active[i];
        g.globalAlpha = Math.max(0, p.alpha) * 0.92;
        g.beginPath();
        g.arc(p.x, p.y, p.size, 0, TAU);
        g.fill();
      }
      g.globalAlpha = 1;
    }

    /** Live/capacity figures for the debug overlay. */
    stats() {
      const out = {};
      for (const name of Object.keys(CAPACITY)) {
        out[name] = [this[name].activeCount, CAPACITY[name]];
      }
      return out;
    }

    totalActive() {
      let n = 0;
      for (const name of Object.keys(CAPACITY)) n += this[name].activeCount;
      return n;
    }
  }

  NS.ParticleSystem = ParticleSystem;
  NS.Particle = Particle;
  NS.PARTICLE_CAPACITY = CAPACITY;
})(window);
