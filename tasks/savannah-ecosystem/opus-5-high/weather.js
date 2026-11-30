/* ============================================================================
 * weather.js — Particles, lightning, tornado, weather state machine
 * ----------------------------------------------------------------------------
 *  ParticleSystem : one pooled particle array for every effect (rain, snow,
 *                   splash, dust, leaves, debris, sparks, mist, pollen)
 *  Lightning      : bolt generator + "never strike an animal" safe-zone solver
 *  Tornado        : funnel that slowly chases the closest animal
 *  WeatherManager : single-choice weather with cross-fade + particle recycling
 * ==========================================================================*/
(function (root) {
  'use strict';
  const SAV = root.SAV;
  const { TAU, clamp, lerp, smoothstep, approach, Pool, Rand, rgb, mixInto,
    wrapX, wrapDelta } = SAV;

  /* particle kinds */
  const K = { RAIN: 0, SNOW: 1, SPLASH: 2, DUST: 3, LEAF: 4, DEBRIS: 5, SPARK: 6, MIST: 7, POLLEN: 8 };
  const BLEED = 10;        // overdraw margin that absorbs the camera shake

  /* =======================================================================
   * Weather definitions. Every field is numeric (except skyTint) so two
   * weathers can simply be lerped during the cross-fade.
   * ===================================================================== */
  const WEATHER = {
    sunny: {
      id: 'sunny', name: 'Sunny', key: '1',
      cloud: 0.16, bright: 1.05, desat: 0.0, skyMix: 0.0, skyTint: [255, 240, 200],
      rain: 0, snow: 0, fog: 0.0, wind: 0.1, vignette: 0.1, dust: 1.4,
      lightning: false, tornado: false,
    },
    rain: {
      id: 'rain', name: 'Rain', key: '2',
      cloud: 0.62, bright: 0.86, desat: 0.26, skyMix: 0.42, skyTint: [118, 134, 156],
      rain: 1, snow: 0, fog: 0.16, wind: 0.4, vignette: 0.22, dust: 0.25,
      lightning: false, tornado: false,
    },
    heavyrain: {
      id: 'heavyrain', name: 'Heavy Rain', key: '3',
      cloud: 0.92, bright: 0.7, desat: 0.4, skyMix: 0.66, skyTint: [86, 100, 122],
      rain: 2.7, snow: 0, fog: 0.4, wind: 0.85, vignette: 0.34, dust: 0.05,
      lightning: false, tornado: false,
    },
    snow: {
      id: 'snow', name: 'Snow', key: '4',
      cloud: 0.8, bright: 0.98, desat: 0.62, skyMix: 0.6, skyTint: [196, 212, 232],
      rain: 0, snow: 1, fog: 0.3, wind: 0.28, vignette: 0.18, dust: 0.1,
      lightning: false, tornado: false,
    },
    thunderstorm: {
      id: 'thunderstorm', name: 'Thunderstorm', key: '5',
      cloud: 1.0, bright: 0.58, desat: 0.34, skyMix: 0.78, skyTint: [58, 64, 84],
      rain: 1.9, snow: 0, fog: 0.26, wind: 0.7, vignette: 0.46, dust: 0.1,
      lightning: true, tornado: false,
    },
    tornado: {
      id: 'tornado', name: 'Tornado', key: '6',
      cloud: 0.95, bright: 0.8, desat: 0.14, skyMix: 0.62, skyTint: [150, 128, 74],
      rain: 0.22, snow: 0, fog: 0.3, wind: 1.35, vignette: 0.4, dust: 3.2,
      lightning: false, tornado: true,
    },
  };
  const WEATHER_ORDER = ['sunny', 'rain', 'heavyrain', 'snow', 'thunderstorm', 'tornado'];

  function makeParams() {
    return {
      cloud: 0, bright: 1, desat: 0, skyMix: 0, skyTint: [0, 0, 0],
      rain: 0, snow: 0, fog: 0, wind: 0, vignette: 0, dust: 0,
      lightning: false, tornado: false,
    };
  }
  function copyParams(out, a) {
    out.cloud = a.cloud; out.bright = a.bright; out.desat = a.desat;
    out.skyMix = a.skyMix; out.rain = a.rain; out.snow = a.snow;
    out.fog = a.fog; out.wind = a.wind; out.vignette = a.vignette; out.dust = a.dust;
    out.lightning = a.lightning; out.tornado = a.tornado;
    out.skyTint[0] = a.skyTint[0]; out.skyTint[1] = a.skyTint[1]; out.skyTint[2] = a.skyTint[2];
    return out;
  }
  function lerpParams(out, a, b, t) {
    out.cloud = lerp(a.cloud, b.cloud, t);
    out.bright = lerp(a.bright, b.bright, t);
    out.desat = lerp(a.desat, b.desat, t);
    out.skyMix = lerp(a.skyMix, b.skyMix, t);
    out.rain = lerp(a.rain, b.rain, t);
    out.snow = lerp(a.snow, b.snow, t);
    out.fog = lerp(a.fog, b.fog, t);
    out.wind = lerp(a.wind, b.wind, t);
    out.vignette = lerp(a.vignette, b.vignette, t);
    out.dust = lerp(a.dust, b.dust, t);
    mixInto(out.skyTint, a.skyTint, b.skyTint, t);
    out.lightning = t > 0.5 ? b.lightning : a.lightning;
    out.tornado = b.tornado || a.tornado;
    return out;
  }

  /* =======================================================================
   * ParticleSystem
   * ---------------------------------------------------------------------
   * ONE pool backs every effect. Particles are plain objects with a fixed
   * shape (monomorphic => JIT friendly) and are never created after boot.
   * ===================================================================== */
  function particleFactory() {
    return {
      kind: 0, x: 0, y: 0, z: 0.5, vx: 0, vy: 0, size: 1, len: 0,
      life: 0, maxLife: 1, alpha: 1, rot: 0, spin: 0, phase: 0,
      sway: 0, fade: 0, ci: 0, swirl: 0, grabbed: 0,
    };
  }
  function particleReset(p) {
    p.life = 0; p.alpha = 1; p.fade = 0; p.grabbed = 0; p.vx = 0; p.vy = 0;
  }

  class ParticleSystem {
    constructor(capacity) {
      this.pool = new Pool(particleFactory, particleReset, capacity);
      this.acc = { rain: 0, snow: 0, dust: 0, leaf: 0, debris: 0, mist: 0, pollen: 0, splash: 0 };
      this.rand = new Rand(4242);
      this.puddles = [];
      for (let i = 0; i < 12; i++) this.puddles.push({ x: 0, z: 0, w: 0, wet: 0, used: false });
      this.blob = null;
      this.splashBudget = 0;
    }

    ensureBlob() {
      if (this.blob) return;
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const c = cv.getContext('2d');
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 64, 64);
      this.blob = cv;
    }

    spawn(kind) {
      const p = this.pool.acquire();
      if (p) { p.kind = kind; p.fade = 0; p.alpha = 1; p.grabbed = 0; }
      return p;
    }

    /**
     * Graceful cohort retirement: when the weather changes we do NOT drop the
     * old particles on the floor (visual pop) nor leak them. Each live
     * particle gets a fade rate; as soon as its alpha hits 0 the normal update
     * loop recycles it back into the free list.
     */
    retire(kinds, rate) {
      const act = this.pool.active;
      for (let i = 0; i < act.length; i++) {
        const p = act[i];
        if (kinds && kinds.indexOf(p.kind) < 0) continue;
        if (p.fade === 0) p.fade = rate;
      }
    }
    /** hard reset — used on resize so nothing lingers off-screen */
    clear() {
      this.pool.releaseAll();
      for (let i = 0; i < this.puddles.length; i++) {
        this.puddles[i].wet = 0;
        this.puddles[i].used = false;
      }
    }

    /* ----------------------------------------------------------- puddles */
    wetSpot(x, z, env) {
      const pd = this.puddles;
      for (let i = 0; i < pd.length; i++) {
        if (pd[i].used && Math.abs(pd[i].x - x) < pd[i].w * 1.4) {
          pd[i].wet = Math.min(1, pd[i].wet + 0.05);
          return;
        }
      }
      for (let i = 0; i < pd.length; i++) {
        if (!pd[i].used || pd[i].wet <= 0) {
          pd[i].used = true;
          pd[i].x = x;
          pd[i].z = z;
          pd[i].w = (18 + this.rand.range(0, 34)) * env.scale;
          pd[i].wet = 0.08;
          return;
        }
      }
    }

    updatePuddles(dt, env) {
      const drying = env.weather.rain > 0.05 ? 0 : (0.045 + (1 - env.seasonT) * 0.055);
      const pd = this.puddles;
      for (let i = 0; i < pd.length; i++) {
        const q = pd[i];
        if (!q.used) continue;
        if (drying > 0) q.wet -= drying * dt;
        if (q.wet <= 0) { q.wet = 0; q.used = false; }
      }
    }

    /* ------------------------------------------------------------- update */
    update(dt, env) {
      const w = env.weather;
      const W = env.W, H = env.H, S = env.scale;
      const areaF = clamp(W / 820, 0.4, 1.7) * env.quality;
      const tor = env.tornado && env.tornado.strength > 0.01 ? env.tornado : null;
      const a = this.acc;

      /* ------------------------------------------------- emission budgets */
      if (w.rain > 0.02) {
        a.rain += w.rain * 240 * areaF * dt;
        while (a.rain >= 1) {
          a.rain -= 1;
          const p = this.spawn(K.RAIN);
          if (!p) { a.rain = 0; break; }
          p.z = Math.random();
          p.x = Math.random() * (W * 1.5) - W * 0.25 - env.wind * 220;
          p.y = -20 - Math.random() * H * 0.3;
          p.vy = (560 + Math.random() * 300) * S * lerp(0.62, 1.15, p.z);
          p.vx = env.wind * 330 * S;
          p.len = p.vy * 0.042;
          p.size = lerp(0.7, 1.7, p.z);
          p.life = 6; p.maxLife = 6;
          p.alpha = lerp(0.3, 0.75, p.z);
        }
      }
      if (w.snow > 0.02) {
        a.snow += w.snow * 95 * areaF * dt;
        while (a.snow >= 1) {
          a.snow -= 1;
          const p = this.spawn(K.SNOW);
          if (!p) { a.snow = 0; break; }
          p.z = Math.random();
          p.x = Math.random() * (W * 1.3) - W * 0.15;
          p.y = -14 - Math.random() * H * 0.2;
          p.vy = (36 + Math.random() * 64) * S * lerp(0.6, 1.3, p.z);
          p.vx = env.wind * 90 * S;
          p.size = lerp(1.0, 3.2, p.z) * S * (0.7 + Math.random() * 0.7);
          p.phase = Math.random() * TAU;
          p.sway = 10 + Math.random() * 26;
          p.life = 26; p.maxLife = 26;
          p.alpha = lerp(0.45, 0.95, p.z);
        }
      }
      /* ambient life: dust in the dry season, pollen + leaves in the wet */
      const dustRate = w.dust * (1.4 - env.seasonT * 0.8) * 7 * areaF;
      a.dust += dustRate * dt;
      while (a.dust >= 1) {
        a.dust -= 1;
        const p = this.spawn(K.DUST);
        if (!p) { a.dust = 0; break; }
        p.z = Math.random();
        p.x = env.wind >= 0 ? -10 : W + 10;
        if (tor) p.x = Math.random() * W;
        p.y = env.horizonY + Math.random() * (H - env.horizonY) * 0.95;
        p.vx = (24 + Math.random() * 90) * S * (0.4 + Math.abs(env.wind) * 2.4) * (env.wind >= 0 ? 1 : -1);
        p.vy = -Math.random() * 14 * S;
        p.size = (1 + Math.random() * 2.6) * S * lerp(0.6, 1.5, p.z);
        p.life = p.maxLife = 3 + Math.random() * 5;
        p.alpha = 0.3 + Math.random() * 0.35;
        p.phase = Math.random() * TAU;
      }
      if (env.seasonT > 0.35) {
        a.pollen += (env.seasonT - 0.35) * 9 * areaF * dt;
        while (a.pollen >= 1) {
          a.pollen -= 1;
          const p = this.spawn(K.POLLEN);
          if (!p) { a.pollen = 0; break; }
          p.z = Math.random();
          p.x = Math.random() * W;
          p.y = env.horizonY + Math.random() * (H - env.horizonY);
          p.vx = (8 + Math.random() * 24) * S;
          p.vy = -(4 + Math.random() * 10) * S;
          p.size = (0.9 + Math.random() * 1.8) * S;
          p.life = p.maxLife = 4 + Math.random() * 4;
          p.alpha = 0.5 + Math.random() * 0.5;
          p.phase = Math.random() * TAU;
        }
        a.leaf += (env.seasonT - 0.35) * (1.4 + Math.abs(env.wind) * 5) * areaF * dt;
        while (a.leaf >= 1) {
          a.leaf -= 1;
          const p = this.spawn(K.LEAF);
          if (!p) { a.leaf = 0; break; }
          p.z = 0.5 + Math.random() * 0.5;
          p.x = Math.random() * W;
          p.y = env.horizonY - Math.random() * H * 0.1;
          p.vx = (20 + Math.random() * 50) * S * (1 + env.wind * 2);
          p.vy = (14 + Math.random() * 20) * S;
          p.size = (2.6 + Math.random() * 3) * S;
          p.rot = Math.random() * TAU;
          p.spin = (Math.random() * 2 - 1) * 3;
          p.phase = Math.random() * TAU;
          p.life = p.maxLife = 7;
          p.alpha = 0.85;
          p.ci = Math.random() < 0.5 ? 0 : 1;
        }
      }
      /* low fog bank for rain / snow / storm */
      if (w.fog > 0.08) {
        a.mist += w.fog * 2.2 * areaF * dt;
        while (a.mist >= 1) {
          a.mist -= 1;
          const p = this.spawn(K.MIST);
          if (!p) { a.mist = 0; break; }
          p.x = -60 + Math.random() * (W + 120);
          p.z = Math.random();
          p.y = env.horizonY + Math.random() * (H - env.horizonY) * 0.9;
          p.vx = (10 + Math.random() * 26) * S * (1 + env.wind);
          p.vy = -2;
          p.size = (40 + Math.random() * 90) * S;
          p.life = p.maxLife = 6 + Math.random() * 4;
          p.alpha = 0.1 + Math.random() * 0.16;
        }
      }
      /* tornado keeps ripping material off the ground */
      if (tor) {
        a.debris += 60 * areaF * tor.strength * dt;
        while (a.debris >= 1) {
          a.debris -= 1;
          const p = this.spawn(K.DEBRIS);
          if (!p) { a.debris = 0; break; }
          p.z = clamp(tor.z + (Math.random() * 2 - 1) * 0.3, 0, 1);
          p.phase = Math.random() * TAU;
          p.sway = tor.radius * (0.35 + Math.random() * 1.5);
          p.swirl = (3.2 + Math.random() * 3.4) * (Math.random() < 0.85 ? 1 : -1);
          p.y = env.groundTop + (env.groundBottom - env.groundTop) * p.z + Math.random() * 8;
          p.vy = -(90 + Math.random() * 300) * S;
          p.x = tor.x + Math.cos(p.phase) * p.sway;
          p.size = (1.6 + Math.random() * 4) * S;
          p.rot = Math.random() * TAU;
          p.spin = (Math.random() * 2 - 1) * 9;
          p.life = p.maxLife = 1.8 + Math.random() * 2.6;
          p.alpha = 0.8;
          p.ci = Math.random() < 0.55 ? 0 : (Math.random() < 0.6 ? 1 : 2);
        }
      }

      /* --------------------------------------------------- integrate/live */
      const act = this.pool.active;
      const gTop = env.groundTop, gSpan = env.groundBottom - env.groundTop;
      this.splashBudget += dt * 160 * areaF; // caps splash spawning cost
      for (let i = act.length - 1; i >= 0; i--) {
        const p = act[i];
        p.life -= dt;
        if (p.fade > 0) {
          p.alpha -= p.fade * dt;
          if (p.alpha <= 0) { this.pool.releaseIndex(i); continue; }
        }
        if (p.life <= 0) { this.pool.releaseIndex(i); continue; }

        /* ---- vortex influence (shared by every airborne kind) ---------- */
        if (tor && p.kind !== K.DEBRIS && p.kind !== K.SPLASH) {
          const dx = p.x - tor.x;
          const R = tor.radius * 7.5;
          const ad = Math.abs(dx);
          if (ad < R) {
            const f = 1 - ad / R;
            const ff = f * f * tor.strength;
            p.vx -= Math.sign(dx) * 520 * ff * dt * S;           // suction
            p.vy -= 880 * ff * dt * S;                           // updraft
            p.vx += Math.cos(env.time * 7 + p.phase) * 320 * f * dt * S; // orbit
            p.grabbed = Math.max(p.grabbed, ff);
          }
        }

        switch (p.kind) {
          case K.RAIN: {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.len = Math.max(3, Math.hypot(p.vx, p.vy) * 0.04);
            const gy = gTop + gSpan * p.z;
            if (p.y >= gy) {
              /* ground impact -> splash + wet the soil */
              if (this.splashBudget >= 1 && p.grabbed < 0.2) {
                this.splashBudget -= 1;
                const n = 2;
                for (let s = 0; s < n; s++) {
                  const q = this.spawn(K.SPLASH);
                  if (!q) break;
                  q.x = p.x; q.y = gy; q.z = p.z;
                  q.vx = (Math.random() * 2 - 1) * 60 * S;
                  q.vy = -(40 + Math.random() * 70) * S;
                  q.size = (0.8 + Math.random()) * S;
                  q.life = q.maxLife = 0.22 + Math.random() * 0.2;
                  q.alpha = 0.6;
                }
                if (Math.random() < 0.05) this.wetSpot(p.x, p.z, env);
              }
              this.pool.releaseIndex(i);
              continue;
            }
            if (p.x < -W * 0.4 || p.x > W * 1.4) { this.pool.releaseIndex(i); continue; }
            break;
          }
          case K.SNOW: {
            p.phase += dt * 1.6;
            p.x += (p.vx + Math.sin(p.phase) * p.sway * S) * dt;
            p.y += p.vy * dt;
            const gy2 = gTop + gSpan * p.z;
            if (p.y >= gy2) { this.pool.releaseIndex(i); continue; }
            if (p.x < -60 || p.x > W + 60) { this.pool.releaseIndex(i); continue; }
            break;
          }
          case K.SPLASH: {
            p.vy += 520 * S * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.alpha = clamp(p.life / p.maxLife, 0, 1) * 0.7;
            break;
          }
          case K.DUST:
          case K.POLLEN: {
            p.phase += dt * 1.1;
            p.x += (p.vx + Math.sin(p.phase) * 8 * S) * dt;
            p.y += (p.vy + Math.cos(p.phase * 0.8) * 5 * S) * dt;
            const l = p.life / p.maxLife;
            p.alpha = Math.min(p.alpha, smoothstep(l * 3) * smoothstep((1 - l) * 4) + 0.02);
            if (p.x < -40 || p.x > W + 40) { this.pool.releaseIndex(i); continue; }
            break;
          }
          case K.LEAF: {
            p.rot += p.spin * dt;
            p.phase += dt * 3;
            p.x += (p.vx + Math.sin(p.phase) * 26 * S) * dt;
            p.y += p.vy * dt;
            const gy3 = gTop + gSpan * p.z;
            if (p.y > gy3 - 2) { p.vy *= 0.2; p.vx *= 0.86; }
            if (p.x > W + 40 || p.x < -40) { this.pool.releaseIndex(i); continue; }
            break;
          }
          case K.DEBRIS: {
            /* parametric orbit: much more convincing (and cheaper) than
               integrating a real vortex force for every speck */
            if (tor) {
              p.phase += p.swirl * dt;
              p.y += p.vy * dt;
              const hAbove = clamp((gTop + gSpan * p.z - p.y) / (env.H * 0.5), 0, 1);
              const rad = p.sway * (0.5 + hAbove * 2.6);
              p.x = tor.x + Math.cos(p.phase) * rad;
              p.vy -= 60 * S * dt;
            } else {
              p.vy += 460 * S * dt;
              p.x += p.vx * dt;
              p.y += p.vy * dt;
            }
            p.rot += p.spin * dt;
            p.alpha = clamp(p.life / p.maxLife, 0, 1);
            if (p.y < -env.H * 0.5) { this.pool.releaseIndex(i); continue; }
            break;
          }
          case K.SPARK: {
            p.vy += 700 * S * dt;
            p.vx *= 1 - 1.4 * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.alpha = clamp(p.life / p.maxLife, 0, 1);
            break;
          }
          case K.MIST: {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            const l2 = p.life / p.maxLife;
            p.alpha = Math.min(p.alpha, smoothstep(l2 * 2.6) * smoothstep((1 - l2) * 3));
            if (p.x > W + 140) { this.pool.releaseIndex(i); continue; }
            break;
          }
        }
      }
      if (this.splashBudget > 24) this.splashBudget = 24;
      this.updatePuddles(dt, env);
    }

    /* --------------------------------------------------------------- draw */
    /** zMax lets us split the particle field around the animals for depth. */
    draw(ctx, env, zMin, zMax) {
      const act = this.pool.active;
      const n = act.length;
      if (!n) return;
      const S = env.scale;
      this.ensureBlob();

      /* --- rain: two depth buckets, one stroke call each --------------- */
      for (let bucket = 0; bucket < 2; bucket++) {
        let started = false;
        for (let i = 0; i < n; i++) {
          const p = act[i];
          if (p.kind !== K.RAIN || p.z < zMin || p.z >= zMax) continue;
          if ((p.z < 0.5 ? 0 : 1) !== bucket) continue;
          if (!started) {
            ctx.beginPath();
            started = true;
          }
          const sp = 1 / Math.max(1, Math.hypot(p.vx, p.vy));
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * sp * p.len, p.y - p.vy * sp * p.len);
        }
        if (started) {
          ctx.strokeStyle = bucket === 0 ? 'rgba(186,210,236,0.42)' : 'rgba(208,230,252,0.72)';
          ctx.lineWidth = (bucket === 0 ? 0.9 : 1.5) * S;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }

      /* --- snow: 3 alpha buckets -------------------------------------- */
      for (let bucket = 0; bucket < 3; bucket++) {
        let started = false;
        for (let i = 0; i < n; i++) {
          const p = act[i];
          if (p.kind !== K.SNOW || p.z < zMin || p.z >= zMax) continue;
          if (((p.z * 3) | 0) !== bucket) continue;
          if (!started) { ctx.beginPath(); started = true; }
          ctx.moveTo(p.x + p.size, p.y);
          ctx.arc(p.x, p.y, p.size, 0, TAU);
        }
        if (started) {
          ctx.fillStyle = 'rgba(255,255,255,' + (0.4 + bucket * 0.2).toFixed(2) + ')';
          ctx.fill();
        }
      }

      /* --- splashes ---------------------------------------------------- */
      let st = false;
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.kind !== K.SPLASH || p.z < zMin || p.z >= zMax) continue;
        if (!st) { ctx.beginPath(); st = true; }
        ctx.moveTo(p.x + p.size, p.y);
        ctx.arc(p.x, p.y, p.size, 0, TAU);
      }
      if (st) { ctx.fillStyle = 'rgba(214,234,255,0.6)'; ctx.fill(); }

      /* --- dust & pollen ---------------------------------------------- */
      for (let kind = 0; kind < 2; kind++) {
        const want = kind === 0 ? K.DUST : K.POLLEN;
        let started = false;
        for (let i = 0; i < n; i++) {
          const p = act[i];
          if (p.kind !== want || p.z < zMin || p.z >= zMax) continue;
          if (!started) { ctx.beginPath(); started = true; }
          ctx.moveTo(p.x + p.size, p.y);
          ctx.arc(p.x, p.y, p.size, 0, TAU);
        }
        if (started) {
          ctx.globalAlpha = kind === 0 ? 0.4 : 0.55;
          ctx.fillStyle = kind === 0 ? 'rgba(226,198,146,0.85)' : 'rgba(255,248,196,0.9)';
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      /* --- sparks ------------------------------------------------------ */
      let sp2 = false;
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.kind !== K.SPARK || p.z < zMin || p.z >= zMax) continue;
        if (!sp2) { ctx.beginPath(); sp2 = true; }
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02);
      }
      if (sp2) {
        ctx.strokeStyle = 'rgba(255,236,170,0.9)';
        ctx.lineWidth = 1.6 * S;
        ctx.stroke();
      }

      /* --- leaves & debris (few, drawn individually) ------------------- */
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.z < zMin || p.z >= zMax) continue;
        if (p.kind === K.LEAF) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = p.alpha;
          ctx.fillStyle = p.ci === 0 ? 'rgba(126,172,80,0.95)' : 'rgba(196,164,74,0.95)';
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size, p.size * 0.42, 0, 0, TAU);
          ctx.fill();
          ctx.restore();
        } else if (p.kind === K.DEBRIS) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = p.alpha * 0.92;
          if (p.ci === 0) {
            ctx.strokeStyle = 'rgba(190,158,96,0.95)';
            ctx.lineWidth = Math.max(0.8, p.size * 0.35);
            ctx.beginPath();
            ctx.moveTo(-p.size, 0);
            ctx.lineTo(p.size, 0);
            ctx.stroke();
          } else if (p.ci === 1) {
            ctx.fillStyle = 'rgba(132,166,84,0.95)';
            ctx.beginPath();
            ctx.ellipse(0, 0, p.size, p.size * 0.4, 0, 0, TAU);
            ctx.fill();
          } else {
            ctx.fillStyle = 'rgba(146,122,88,0.9)';
            ctx.fillRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
          }
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;

      /* --- mist blobs -------------------------------------------------- */
      for (let i = 0; i < n; i++) {
        const p = act[i];
        if (p.kind !== K.MIST || p.z < zMin || p.z >= zMax) continue;
        ctx.globalAlpha = p.alpha;
        ctx.drawImage(this.blob, p.x - p.size, p.y - p.size * 0.42, p.size * 2, p.size * 0.84);
      }
      ctx.globalAlpha = 1;
    }

    drawPuddles(ctx, env, pal) {
      const pd = this.puddles;
      for (let i = 0; i < pd.length; i++) {
        const q = pd[i];
        if (!q.used || q.wet <= 0.01) continue;
        const y = env.groundTop + (env.groundBottom - env.groundTop) * q.z;
        const w = q.w * clamp(q.wet * 1.4, 0.2, 1);
        const h = w * 0.22;
        ctx.save();
        ctx.globalAlpha = clamp(q.wet * 1.6, 0, 0.9);
        const g = ctx.createLinearGradient(0, y - h, 0, y + h);
        g.addColorStop(0, rgb(pal.skyMid, 0.9));
        g.addColorStop(1, rgb(pal.water, 0.95));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(q.x, y, w, h, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.lineWidth = Math.max(0.6, env.scale);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /* =======================================================================
   * Lightning
   * ---------------------------------------------------------------------
   * HARD REQUIREMENT: a bolt may never touch an animal.
   *
   * The solver works in three stages:
   *
   *  1. CORRIDOR BOUND — the bolt is generated by mid-point displacement but
   *     every vertex x is clamped to [safeX - WANDER, safeX + WANDER]. The
   *     bolt therefore lives inside a known vertical corridor instead of an
   *     unbounded jagged path. Branches are additionally forced to terminate
   *     above the ground plane, so only the main channel can reach the soil.
   *
   *  2. CLEARANCE TEST — we sample N candidate columns across the screen and
   *     score each one by its distance to the closest animal, measured
   *     against the animal's body half-width. A candidate is only valid when
   *     distance > WANDER + halfWidth + MOTION_MARGIN, where MOTION_MARGIN
   *     covers how far the fastest animal could travel during the bolt's
   *     lifetime. If no column passes, the strike is skipped entirely
   *     (the storm simply flashes without a bolt) — failure is safe.
   *
   *  3. LIVE RE-VALIDATION — every frame the live bolt is re-checked against
   *     current animal positions. If anything entered the corridor (possible
   *     only through a panic sprint) the bolt is cancelled instantly. This
   *     makes "lightning hit an animal" unreachable by construction.
   * ===================================================================== */
  const BOLT_LIFE = 0.26;
  const CANDIDATES = 96;

  class Lightning {
    constructor(particles) {
      this.ps = particles;
      this.timer = 2.4;
      this.alive = 0;
      this.flash = 0;
      this.pts = [];           // flat [x,y,...] reused every strike
      this.branches = [];      // array of reused flat arrays
      for (let i = 0; i < 5; i++) this.branches.push([]);
      this.branchCount = 0;
      this.safeX = -1;
      this.wander = 0;
      this.clearance = 0;
      this.impactY = 0;
      this.strikes = 0;
      this.skipped = 0;
      this.aborted = 0;
      this.sheet = 0;        // channel-less cloud flashes (always animal-safe)
      this.closest = 0;        // debug: closest animal to the last bolt
      this.rand = new Rand(99);
    }

    reset() {
      this.alive = 0;
      this.flash = 0;
      this.timer = 1.6;
    }

    /** stage 2 — returns a safe column x, or -1 when none exists */
    findSafeX(env) {
      const animals = env.animals;
      const W = env.W;
      /* Corridor half-width: the bolt is clamped to +-wander of safeX. Keeping
         it tight is what lets a crowded savannah still have safe columns. */
      const wander = (this.wander = Math.min(16 * env.scale, W * 0.03));
      /* How far an animal could travel while the bolt is alive, plus a
         margin. This is belt-and-braces: stage 3 re-validates the corridor
         every frame and cancels the bolt if anything gets close, so the
         margin only has to cover normal motion, not a worst-case sprint. */
      const motion = 70 * env.scale * BOLT_LIFE + 6 * env.scale;
      const clearance = (this.clearance = wander + motion + 16 * env.scale);
      const x0 = W * 0.04, x1 = W * 0.96;
      let bestX = -1, bestScore = -1, pickCount = 0;
      for (let i = 0; i < CANDIDATES; i++) {
        const cx = x0 + ((x1 - x0) * i) / (CANDIDATES - 1);
        let minD = 1e9;
        for (let a = 0; a < animals.length; a++) {
          const an = animals[a];
          /* distance around the cylinder, so an animal straddling the seam
             (drawn at both edges) is respected on BOTH sides */
          const d = Math.abs(wrapDelta(cx - an.x, W)) - an.halfWidth();
          if (d < minD) minD = d;
        }
        if (minD <= clearance) continue;
        /* weighted reservoir sampling: prefer roomier columns but stay random
           so the storm doesn't always strike the same spot */
        const wgt = (minD - clearance) * (minD - clearance);
        pickCount += wgt;
        if (Math.random() * pickCount < wgt) { bestX = cx; bestScore = minD; }
      }
      this.closest = bestScore;
      return bestX;
    }

    /** stage 1 — midpoint-displacement bolt, clamped to the safe corridor */
    buildBolt(env, x, groundY) {
      const pts = this.pts;
      pts.length = 0;
      pts.push(x, -env.H * 0.05, x + this.rand.jit(this.wander * 0.3), groundY);
      let amp = this.wander;
      for (let pass = 0; pass < 6; pass++) {
        for (let i = pts.length - 2; i >= 2; i -= 2) {
          const x2 = pts[i], y2 = pts[i + 1];
          const x1 = pts[i - 2], y1 = pts[i - 1];
          let mx = (x1 + x2) * 0.5 + this.rand.jit(amp);
          const my = (y1 + y2) * 0.5 + this.rand.jit(amp * 0.25);
          /* CORRIDOR CLAMP — this is what makes the safety proof hold */
          mx = clamp(mx, x - this.wander, x + this.wander);
          pts.splice(i, 0, mx, my);
        }
        amp *= 0.55;
      }
      /* branches: forks that stop above the ground plane */
      this.branchCount = 0;
      const nSeg = pts.length / 2;
      const maxB = Math.min(this.branches.length, 3 + this.rand.int(0, 1));
      for (let b = 0; b < maxB; b++) {
        const idx = (2 + this.rand.int(0, Math.max(0, nSeg - 6))) * 2;
        const br = this.branches[this.branchCount++];
        br.length = 0;
        let bx = pts[idx], by = pts[idx + 1];
        const dir = this.rand.sign();
        const limitY = env.horizonY - env.H * 0.02;
        br.push(bx, by);
        const segs = 3 + this.rand.int(0, 2);
        for (let s = 0; s < segs; s++) {
          bx += dir * this.rand.range(6, 20) * env.scale;
          by += this.rand.range(8, 26) * env.scale;
          if (by > limitY) by = limitY;             // never reach the animals
          bx = clamp(bx, x - this.wander * 1.6, x + this.wander * 1.6);
          br.push(bx, by);
        }
      }
      this.impactY = groundY;
    }

    strike(env) {
      const x = this.findSafeX(env);
      /* re-arm the timer; storm rhythm stays natural */
      this.timer = this.rand.range(2.1, 5.4) / (0.6 + env.weather.rain * 0.4);
      if (x < 0) {
        /* No safe column right now — the herd is spread across the whole
           plain. Skip the bolt (failure is always safe) and look again
           shortly: as soon as the animals open a gap, the storm delivers.
           Meanwhile the storm still reads as a storm via SHEET LIGHTNING:
           the cloud deck flares with no channel and no ground contact at
           all, so there is physically nothing that could strike an animal. */
        this.skipped++;
        this.timer = this.rand.range(0.3, 0.8);
        if (Math.random() < 0.5) {
          this.sheet++;
          this.flash = Math.max(this.flash, this.rand.range(0.28, 0.55));
        }
        return;
      }
      this.safeX = x;
      const groundY = env.groundTop + (env.groundBottom - env.groundTop) * (0.25 + Math.random() * 0.5);
      this.buildBolt(env, x, groundY);
      this.alive = BOLT_LIFE;
      this.flash = 1;
      this.strikes++;
      /* sparks at the impact point */
      for (let i = 0; i < 22; i++) {
        const p = this.ps.spawn(K.SPARK);
        if (!p) break;
        const a = -Math.PI * (0.15 + Math.random() * 0.7);
        const sp = (120 + Math.random() * 300) * env.scale;
        p.x = x; p.y = groundY; p.z = 0.5;
        p.vx = Math.cos(a) * sp * (Math.random() < 0.5 ? -1 : 1);
        p.vy = Math.sin(a) * sp;
        p.size = 1; p.life = p.maxLife = 0.3 + Math.random() * 0.5;
        p.alpha = 1;
      }
      /* animals react to the thunderclap (they are startled, never hit) */
      for (let i = 0; i < env.animals.length; i++) {
        const an = env.animals[i];
        const d = Math.abs(wrapDelta(an.x - x, env.W));
        if (d < env.W * 0.45) an.startleBy(clamp(1 - d / (env.W * 0.45), 0, 1));
      }
    }

    /** stage 3 — cancel the bolt if an animal somehow entered the corridor */
    violated(env) {
      const animals = env.animals;
      const lim = this.wander + 4;
      for (let i = 0; i < animals.length; i++) {
        const an = animals[i];
        if (Math.abs(wrapDelta(an.x - this.safeX, env.W)) - an.halfWidth() < lim) return true;
      }
      return false;
    }

    update(dt, env) {
      const on = env.weather.lightning;
      if (on) {
        this.timer -= dt;
        if (this.timer <= 0) this.strike(env);
      }
      if (this.alive > 0) {
        this.alive -= dt;
        if (this.violated(env)) { this.alive = 0; this.aborted++; }
      }
      this.flash = Math.max(0, this.flash - dt * (on ? 3.2 : 6));
    }

    draw(ctx, env) {
      if (this.alive <= 0) return;
      const pts = this.pts;
      if (pts.length < 4) return;
      const k = clamp(this.alive / BOLT_LIFE, 0, 1);
      /* flicker: the channel re-ionises a few times before dying */
      const flick = 0.55 + 0.45 * Math.sin(this.alive * 90);
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalCompositeOperation = 'lighter';
      /* outer glow */
      ctx.strokeStyle = 'rgba(120,170,255,' + (0.3 * k * flick).toFixed(3) + ')';
      ctx.lineWidth = 13 * env.scale;
      this._path(ctx, pts);
      ctx.stroke();
      /* mid */
      ctx.strokeStyle = 'rgba(186,214,255,' + (0.75 * k).toFixed(3) + ')';
      ctx.lineWidth = 4.5 * env.scale;
      ctx.stroke();
      /* hot core */
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.95 * k * flick).toFixed(3) + ')';
      ctx.lineWidth = 1.7 * env.scale;
      ctx.stroke();
      /* branches */
      ctx.strokeStyle = 'rgba(214,230,255,' + (0.6 * k * flick).toFixed(3) + ')';
      ctx.lineWidth = 1.5 * env.scale;
      for (let b = 0; b < this.branchCount; b++) {
        const br = this.branches[b];
        if (br.length < 4) continue;
        this._path(ctx, br);
        ctx.stroke();
      }
      /* ground burst */
      const g = ctx.createRadialGradient(this.safeX, this.impactY, 0, this.safeX, this.impactY, 90 * env.scale);
      g.addColorStop(0, 'rgba(255,248,214,' + (0.75 * k).toFixed(3) + ')');
      g.addColorStop(0.4, 'rgba(255,214,140,' + (0.2 * k).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,200,120,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(this.safeX, this.impactY, 90 * env.scale, 34 * env.scale, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    _path(ctx, pts) {
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    }

    /** debug: forbidden bands + the chosen corridor */
    drawDebug(ctx, env) {
      const animals = env.animals;
      ctx.save();
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = '#ff4d5e';
      const top = env.horizonY - env.H * 0.12;
      const h = env.H - top;
      for (let i = 0; i < animals.length; i++) {
        const an = animals[i];
        const w = an.halfWidth() + this.clearance;
        ctx.fillRect(an.x - w, top, w * 2, h);
        /* the seam ghost occupies a forbidden band on the far side too */
        if (an.x - w < 0) ctx.fillRect(an.x - w + env.W, top, w * 2, h);
        else if (an.x + w > env.W) ctx.fillRect(an.x - w - env.W, top, w * 2, h);
      }
      if (this.alive > 0 || this.flash > 0.02) {
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = '#4dff9b';
        ctx.fillRect(this.safeX - this.wander, top, this.wander * 2, h);
      }
      ctx.restore();
    }
  }

  /* =======================================================================
   * Tornado — chases the nearest animal, but deliberately slower than they
   * can run, so it is a looming threat rather than an instant catch.
   * ===================================================================== */
  class Tornado {
    constructor(particles) {
      this.ps = particles;
      this.active = false;
      this.strength = 0;
      this.x = 0;
      this.z = 0.5;
      this.radius = 20;
      this.phase = 0;
      this.shake = 0;
      this.targetX = 0;
      this.hasTarget = false;
    }
    spawn(env) {
      this.active = true;
      if (this.strength <= 0.02) {
        /* form up on the far side of the plain from the herd, then close in */
        const ref = env.animals && env.animals.length ? env.animals[0].x : env.W * 0.5;
        this.x = wrapX(ref + env.W * 0.5, env.W);
        this.z = 0.45 + Math.random() * 0.3;
      }
    }
    dismiss() { this.active = false; }

    update(dt, env) {
      this.strength = approach(this.strength, this.active ? 1 : 0, this.active ? 0.55 : 1.1, dt);
      if (this.strength < 0.005) { this.shake = 0; this.hasTarget = false; return; }
      this.phase += dt * (2.6 + this.strength * 2.2);
      this.radius = clamp(env.H * 0.052, 11, 46) * (0.55 + 0.45 * this.strength);

      /* ------------------------------------------------- CHASE ALGORITHM
       * 1. pick the animal with the smallest |dx| (horizontal distance is
       *    what matters on a side-on stage)
       * 2. move towards it at CHASE_SPEED, which is tuned below the panic
       *    speed of every species -> the herd can always escape
       * 3. add a slow sine wobble so the path looks organic, and ease the
       *    funnel's depth (z) towards the target's depth
       * 4. with no animals on stage it drifts with the wind
       * ---------------------------------------------------------------- */
      const animals = env.animals;
      let best = null, bestD = 1e9, bestSigned = 0;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const sd = wrapDelta(a.x - this.x, env.W);   // signed, around the loop
        const d = Math.abs(sd);
        if (d < bestD) { bestD = d; best = a; bestSigned = sd; }
      }
      /* Speed profile: closes in faster from far away, then slows to a
         looming drift. The cap (CHASE_SPEED * 2.2 ~= 57px/s at scale 1) stays
         well under every species' panic speed (elephant ~77, leopard ~125,
         lion ~150 px/s), so the herd can always outrun the funnel — it
         threatens and scatters them but never actually catches anybody. */
      const CHASE_SPEED = 26 * env.scale;
      if (best) {
        this.hasTarget = true;
        this.targetX = best.x;
        const dir = Math.sign(bestSigned);
        const far = clamp(bestD / (env.W * 0.45), 0, 1);        // 0 near .. 1 far
        const near = clamp(bestD / (80 * env.scale), 0, 1);     // hover when close
        const speed = CHASE_SPEED * (0.9 + 1.3 * far) * near;
        this.x += dir * speed * dt * this.strength;
        this.z = approach(this.z, clamp(best.z, 0.25, 0.9), 0.25, dt);
      } else {
        this.hasTarget = false;
        this.x += env.wind * 30 * env.scale * dt;
      }
      this.x += Math.sin(env.time * 0.7) * 16 * env.scale * dt;
      this.x = wrapX(this.x, env.W);
      /* camera shake grows as the funnel nears the middle of the stage */
      this.shake = this.strength * 2.6 * env.scale *
        clamp(1.2 - Math.abs(this.x - env.W * 0.5) / (env.W * 0.6), 0, 1);
    }

    baseY(env) { return env.groundTop + (env.groundBottom - env.groundTop) * this.z; }

    /** funnel + its seam ghost, so the vortex never pops at the stage edge */
    draw(ctx, env, pal) {
      if (this.strength < 0.01) return;
      this.drawAt(ctx, env, pal, this.x);
      const pad = this.radius * 6;
      if (this.x > env.W - pad) this.drawAt(ctx, env, pal, this.x - env.W);
      else if (this.x < pad) this.drawAt(ctx, env, pal, this.x + env.W);
    }

    drawAt(ctx, env, pal, cx) {
      const by = this.baseY(env);
      const topY = env.horizonY * 0.12;
      const h = by - topY;
      const baseR = this.radius * (1 + 0.18 * Math.sin(this.phase * 0.6));
      const topR = this.radius * 4.6;
      const S = this.strength;
      const segs = 16;

      ctx.save();
      ctx.globalAlpha = clamp(S, 0, 1);

      /* ground dust skirt */
      const gskirt = ctx.createRadialGradient(cx, by, 0, cx, by, baseR * 5.5);
      gskirt.addColorStop(0, rgb(pal.soil, 0.72));
      gskirt.addColorStop(0.45, rgb(pal.soil, 0.3));
      gskirt.addColorStop(1, rgb(pal.soil, 0));
      ctx.fillStyle = gskirt;
      ctx.beginPath();
      ctx.ellipse(cx, by, baseR * 5.5, baseR * 1.8, 0, 0, TAU);
      ctx.fill();

      /* funnel body: two mirrored wobbling edges */
      const wob = (u) => Math.sin(u * 7 - this.phase * 1.4) * this.radius * 0.35 * u;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;                 // 0 = base, 1 = cloud
        const y = by - h * u;
        const r = lerp(baseR, topR, Math.pow(u, 1.6));
        ctx.lineTo(cx + wob(u) - r, y);
      }
      for (let i = segs; i >= 0; i--) {
        const u = i / segs;
        const y = by - h * u;
        const r = lerp(baseR, topR, Math.pow(u, 1.6));
        ctx.lineTo(cx + wob(u) + r, y);
      }
      ctx.closePath();
      const gf = ctx.createLinearGradient(0, topY, 0, by);
      gf.addColorStop(0, rgb(pal.cloudDark, 0.92));
      gf.addColorStop(0.45, rgb(pal.soil, 0.78));
      gf.addColorStop(1, rgb(pal.soilDark, 0.86));
      ctx.fillStyle = gf;
      ctx.fill();

      /* rotating vortex bands — sells the spin */
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      for (let i = 0; i < 11; i++) {
        const u = (i / 11 + ((this.phase * 0.11) % (1 / 11))) % 1;
        const y = by - h * u;
        const r = lerp(baseR, topR, Math.pow(u, 1.6));
        const off = Math.sin(this.phase * 1.5 + i * 1.3) * r * 0.42;
        ctx.globalAlpha = S * (0.42 - u * 0.24);
        ctx.lineWidth = Math.max(1, this.radius * 0.17 * (1 - u * 0.4));
        ctx.beginPath();
        ctx.ellipse(cx + wob(u) + off * 0.2, y, r * 0.86, r * 0.3, 0, 0.15, Math.PI - 0.15);
        ctx.stroke();
      }
      ctx.globalAlpha = S;
      /* dark inner core */
      ctx.fillStyle = 'rgba(28,22,16,0.3)';
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const y = by - h * u;
        const r = lerp(baseR, topR, Math.pow(u, 1.6)) * 0.42;
        ctx.lineTo(cx + wob(u) - r, y);
      }
      for (let i = segs; i >= 0; i--) {
        const u = i / segs;
        const y = by - h * u;
        const r = lerp(baseR, topR, Math.pow(u, 1.6)) * 0.42;
        ctx.lineTo(cx + wob(u) + r, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  /* =======================================================================
   * WeatherManager
   * ===================================================================== */
  class WeatherManager {
    constructor(capacity) {
      this.particles = new ParticleSystem(capacity);
      this.lightning = new Lightning(this.particles);
      this.tornado = new Tornado(this.particles);
      this.id = 'sunny';
      this.params = copyParams(makeParams(), WEATHER.sunny);
      this._from = copyParams(makeParams(), WEATHER.sunny);
      this._to = WEATHER.sunny;
      this.blend = 1;
      this.blendTime = 1.4;
      this.wind = WEATHER.sunny.wind;
      this.wetness = 0;
      this.snowCover = 0;
      this.onChange = null;
    }

    get name() { return WEATHER[this.id].name; }

    /** Season gate: no snow during the wet (warm) season. */
    available(id, seasonIndex) {
      if (id === 'snow') return seasonIndex === 0;
      return true;
    }

    set(id, seasonIndex) {
      if (!WEATHER[id] || id === this.id) return false;
      if (!this.available(id, seasonIndex)) return false;
      copyParams(this._from, this.params);
      this._to = WEATHER[id];
      this.blend = 0;
      this.id = id;
      /* Recycle the outgoing weather's particles: fade them out so the pool
         reclaims every object instead of letting two storms overlap. */
      const old = [];
      if (!this._to.rain) old.push(K.RAIN, K.SPLASH);
      if (!this._to.snow) old.push(K.SNOW);
      if (!this._to.tornado) old.push(K.DEBRIS);
      if (this._to.fog < 0.1) old.push(K.MIST);
      if (old.length) this.particles.retire(old, 1.6);
      if (this._to.tornado) this.tornado.spawn(this._env || { W: 800 });
      else this.tornado.dismiss();
      if (!this._to.lightning) this.lightning.reset();
      if (this.onChange) this.onChange(id);
      return true;
    }

    update(dt, env) {
      this._env = env;
      if (this.blend < 1) {
        this.blend = Math.min(1, this.blend + dt / this.blendTime);
        lerpParams(this.params, this._from, this._to, smoothstep(this.blend));
      } else {
        copyParams(this.params, this._to);
      }
      /* gusting wind shared by grass, particles and animal fur */
      const gust = 1 + 0.3 * Math.sin(env.time * 0.43) + 0.16 * Math.sin(env.time * 1.17);
      this.wind = this.params.wind * gust;

      /* ground state integrators */
      const p = this.params;
      this.wetness = clamp(
        this.wetness + (p.rain > 0.05 ? p.rain * 0.16 : -(0.05 + (1 - env.seasonT) * 0.06)) * dt,
        0, 1);
      this.snowCover = clamp(
        this.snowCover + (p.snow > 0.05 ? 0.07 : -(0.1 + env.seasonT * 0.2)) * dt,
        0, 1);
    }

    /* weather colour overlays drawn on top of the whole scene */
    drawOverlays(ctx, env, pal) {
      const W = env.W, H = env.H, p = this.params;

      /* low fog bank */
      if (p.fog > 0.05) {
        const g = ctx.createLinearGradient(0, env.horizonY - H * 0.04, 0, H);
        g.addColorStop(0, rgb(pal.haze, 0));
        g.addColorStop(0.45, rgb(pal.haze, 0.16 * p.fog));
        g.addColorStop(1, rgb(pal.haze, 0.3 * p.fog));
        ctx.fillStyle = g;
        ctx.fillRect(-BLEED, env.horizonY - H * 0.04, W + BLEED * 2, H + BLEED);
      }
      /* cold tint for snow */
      if (p.snow > 0.05) {
        ctx.fillStyle = 'rgba(176,204,236,' + (0.16 * p.snow).toFixed(3) + ')';
        ctx.fillRect(-BLEED, -BLEED, W + BLEED * 2, H + BLEED * 2);
      }
      /* heavy-rain sheets */
      if (p.rain > 1.2) {
        ctx.save();
        ctx.globalAlpha = (p.rain - 1.2) * 0.09;
        ctx.fillStyle = '#cfe2ff';
        for (let i = 0; i < 3; i++) {
          const x = ((env.time * (90 + i * 60)) % (W + 400)) - 200;
          ctx.save();
          ctx.translate(x, 0);
          ctx.transform(1, 0, -0.25, 1, 0, 0);
          ctx.fillRect(0, 0, W * 0.22, H);
          ctx.restore();
        }
        ctx.restore();
      }
      /* lightning full-frame flash */
      if (this.lightning.flash > 0.01) {
        ctx.fillStyle = 'rgba(226,238,255,' + (this.lightning.flash * 0.42).toFixed(3) + ')';
        ctx.fillRect(-BLEED, -BLEED, W + BLEED * 2, H + BLEED * 2);
      }
      /* vignette */
      if (p.vignette > 0.02) {
        const g = ctx.createRadialGradient(W * 0.5, H * 0.52, Math.min(W, H) * 0.25,
          W * 0.5, H * 0.52, Math.max(W, H) * 0.78);
        g.addColorStop(0, 'rgba(10,12,20,0)');
        g.addColorStop(1, 'rgba(10,12,20,' + p.vignette.toFixed(3) + ')');
        ctx.fillStyle = g;
        ctx.fillRect(-BLEED, -BLEED, W + BLEED * 2, H + BLEED * 2);
      }
    }
  }

  SAV.WEATHER = WEATHER;
  SAV.WEATHER_ORDER = WEATHER_ORDER;
  SAV.ParticleSystem = ParticleSystem;
  SAV.WeatherManager = WeatherManager;
  SAV.Lightning = Lightning;
  SAV.Tornado = Tornado;
  SAV.PK = K;
})(window);
