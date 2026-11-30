/* =====================================================================
 * weather.js — Weather state machine, particle systems, lightning, tornado
 * ---------------------------------------------------------------------
 *   WeatherManager   : 6 mutually-exclusive weather states, cross-faded.
 *                      Owns 2 pooled ParticleSystems (precipitation and
 *                      ambient/debris) and recycles everything on switch.
 *   LightningSystem  : safe-zone solver — a bolt can never touch an animal.
 *   Tornado          : seeks the nearest animal at sub-animal speed and
 *                      vacuums nearby particles into its funnel.
 * ===================================================================== */
(function (global) {
  'use strict';
  const S = global.SAV;
  const {
    TAU, clamp, lerp, saturate, smoothstep, easeOutCubic, rand, randInt, chance, pick,
    approach, wrapDelta, fbm1, noise1, Rng, ParticleSystem, PK,
    fillEllipse, fillCircle, mixStr, rgbaStr, parseColor,
  } = S;

  /* ------------------------------------------------------------------ *
   * Weather definitions. Every field is numeric so two states can be
   * linearly cross-faded into the live `v` object.
   * ------------------------------------------------------------------ */
  const WEATHER_DEFS = {
    sunny: {
      id: 'sunny', name: 'Sunny', hot: '1',
      wind: 0.07, gust: 0.05, cloudCover: 0.16, cloudDark: 0.0,
      tint: '#ffe6ad', tintAmount: 0.05, exposure: 1.06, desat: 0,
      precip: 'none', rate: 0, fog: 0, severity: 0,
      lightning: 0, tornado: 0, puddleGain: -0.085, snowGain: -0.1,
      ambient: 'heat',
    },
    rain: {
      id: 'rain', name: 'Rain', hot: '2',
      wind: 0.26, gust: 0.12, cloudCover: 0.6, cloudDark: 0.34,
      tint: '#7e93ab', tintAmount: 0.22, exposure: 0.88, desat: 0.2,
      precip: 'rain', rate: 0.42, fog: 0.1, severity: 0.35,
      lightning: 0, tornado: 0, puddleGain: 0.11, snowGain: -0.12,
      ambient: 'none',
    },
    heavyRain: {
      id: 'heavyRain', name: 'Heavy Rain', hot: '3',
      wind: 0.5, gust: 0.2, cloudCover: 0.86, cloudDark: 0.58,
      tint: '#5c7389', tintAmount: 0.34, exposure: 0.74, desat: 0.32,
      precip: 'rain', rate: 1, fog: 0.26, severity: 0.66,
      lightning: 0, tornado: 0, puddleGain: 0.22, snowGain: -0.14,
      ambient: 'mist',
    },
    snow: {
      id: 'snow', name: 'Snow', hot: '4',
      wind: 0.17, gust: 0.1, cloudCover: 0.74, cloudDark: 0.26,
      tint: '#cfe3f3', tintAmount: 0.3, exposure: 0.97, desat: 0.46,
      precip: 'snow', rate: 0.62, fog: 0.2, severity: 0.42,
      lightning: 0, tornado: 0, puddleGain: -0.03, snowGain: 0.085,
      ambient: 'none',
    },
    thunderstorm: {
      id: 'thunderstorm', name: 'Thunderstorm', hot: '5',
      wind: 0.58, gust: 0.26, cloudCover: 0.95, cloudDark: 0.8,
      tint: '#404b63', tintAmount: 0.42, exposure: 0.62, desat: 0.28,
      precip: 'rain', rate: 0.92, fog: 0.3, severity: 0.86,
      lightning: 1, tornado: 0, puddleGain: 0.23, snowGain: -0.14,
      ambient: 'mist',
    },
    tornado: {
      id: 'tornado', name: 'Tornado', hot: '6',
      wind: 0.95, gust: 0.4, cloudCover: 0.9, cloudDark: 0.68,
      tint: '#6d6150', tintAmount: 0.4, exposure: 0.73, desat: 0.4,
      precip: 'none', rate: 0, fog: 0.3, severity: 1,
      lightning: 0, tornado: 1, puddleGain: -0.04, snowGain: -0.2,
      ambient: 'dust',
    },
  };

  const WEATHER_ORDER = ['sunny', 'rain', 'heavyRain', 'snow', 'thunderstorm', 'tornado'];

  const NUM_KEYS = ['wind', 'gust', 'cloudCover', 'cloudDark', 'tintAmount', 'exposure',
    'desat', 'rate', 'fog', 'severity', 'lightning', 'tornado', 'puddleGain', 'snowGain'];

  /* ================================================================== *
   * LightningSystem
   * ------------------------------------------------------------------ *
   * SAFE-ZONE ALGORITHM (see README for the long form)
   *
   *   1. Every animal projects a forbidden interval on the x axis:
   *        [x - m, x + m]  with  m = hitRadius + MARGIN + |vx| * LOOKAHEAD
   *      The velocity term is a *predictive* pad: during the ~0.4 s the
   *      bolt is alive the animal may keep walking, so we reserve the
   *      ground it is about to cover. Animals straddling the wrap seam
   *      also project a ghost interval on the opposite edge.
   *   2. Intervals are insertion-sorted and merged (classic sweep).
   *   3. The complement of the merged set inside [pad, W-pad] gives the
   *      candidate gaps; gaps narrower than 2*CLEARANCE are discarded.
   *   4. One gap is chosen with width-weighted probability and the strike
   *      x is jittered inside it, never closer than CLEARANCE to an edge.
   *   5. The polyline (and every branch vertex) is then *verified* against
   *      the real animal bodies. Any violation -> regenerate, and after
   *      3 failures the ground strike is cancelled (sky flash only).
   *   6. While the bolt is alive it is re-verified every frame; if an
   *      animal somehow enters the channel the bolt is cut immediately.
   *
   *   => Invariant: a rendered bolt is always CLEARANCE px away from
   *      every animal body. `blocked`/`vetoed` counters expose how often
   *      the guard fired (visible in the debug overlay).
   * ================================================================== */
  class LightningSystem {
    constructor(particles) {
      this.ps = particles;
      this.MARGIN = 54;          // base safety pad (scaled by sceneScale)
      this.LOOKAHEAD = 0.5;      // seconds of predicted animal travel
      this.CLEARANCE = 34;       // min distance bolt<->animal body
      this.EDGE_PAD = 26;
      this.timer = rand(1.2, 3);
      this.flash = 0;
      this.skyFlash = 0;
      this.bolt = null;
      this.boltLife = 0;
      this.boltMax = 0.42;
      this.flicker = 0;
      this.strikes = 0; this.blocked = 0; this.vetoed = 0;
      this.scorch = [];
      this.gaps = [];
      this._iv = []; this._ivN = 0;
      this._merged = [];
      this._pts = [];
      this._branches = [];
      this._bn = 0;
      this.lastStrikeX = -1;
      this.active = 0;           // blended availability from WeatherManager
    }

    /* ---------- interval maths ---------- */
    _collect(animals, env) {
      const iv = this._iv;
      let n = 0;
      const sc = env.sceneScale;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const m = a.hitRadius + this.MARGIN * sc + Math.abs(a.vx) * this.LOOKAHEAD;
        let o = iv[n] || (iv[n] = { a: 0, b: 0 }); o.a = a.x - m; o.b = a.x + m; n++;
        // wrap ghosts
        if (a.x < m) { o = iv[n] || (iv[n] = { a: 0, b: 0 }); o.a = a.x + env.W - m; o.b = a.x + env.W + m; n++; }
        else if (a.x > env.W - m) { o = iv[n] || (iv[n] = { a: 0, b: 0 }); o.a = a.x - env.W - m; o.b = a.x - env.W + m; n++; }
      }
      // insertion sort by start (n is tiny, allocation-free)
      for (let i = 1; i < n; i++) {
        const cur = iv[i]; const ca = cur.a, cb = cur.b;
        let j = i - 1;
        while (j >= 0 && iv[j].a > ca) { iv[j + 1].a = iv[j].a; iv[j + 1].b = iv[j].b; j--; }
        iv[j + 1].a = ca; iv[j + 1].b = cb;
      }
      this._ivN = n;
      return iv;
    }

    computeSafeGaps(animals, env) {
      const iv = this._collect(animals, env);
      const n = this._ivN;
      const merged = this._merged;
      let mn = 0;
      for (let i = 0; i < n; i++) {
        if (mn > 0 && iv[i].a <= merged[mn - 1].b) {
          if (iv[i].b > merged[mn - 1].b) merged[mn - 1].b = iv[i].b;
        } else {
          const o = merged[mn] || (merged[mn] = { a: 0, b: 0 });
          o.a = iv[i].a; o.b = iv[i].b; mn++;
        }
      }
      this._mergedN = mn;

      const gaps = this.gaps;
      gaps.length = 0;
      const lo = this.EDGE_PAD, hi = env.W - this.EDGE_PAD;
      const minW = this.CLEARANCE * env.sceneScale * 2;
      let cursor = lo;
      for (let i = 0; i < mn; i++) {
        const m = merged[i];
        if (m.b < lo || m.a > hi) continue;
        if (m.a - cursor >= minW) gaps.push({ a: cursor, b: Math.min(m.a, hi) });
        cursor = Math.max(cursor, m.b);
      }
      if (hi - cursor >= minW) gaps.push({ a: cursor, b: hi });
      return gaps;
    }

    /* ---------- bolt construction ---------- */
    _buildBolt(x, env, gap) {
      const topY = -10;
      const groundY = env.laneY(clamp(0.2 + Math.random() * 0.6, 0, 1));
      const pts = this._pts;
      pts.length = 0;
      pts.push(x + rand(-40, 40), topY, x, groundY);
      // midpoint displacement with per-level shrinking offset
      let spread = Math.min(env.W * 0.06, 54) * env.sceneScale;
      for (let level = 0; level < 5; level++) {
        for (let i = pts.length - 2; i >= 2; i -= 2) {
          const x1 = pts[i - 2], y1 = pts[i - 1], x2 = pts[i], y2 = pts[i + 1];
          const mx = (x1 + x2) * 0.5 + rand(-spread, spread);
          const my = (y1 + y2) * 0.5 + rand(-spread, spread) * 0.22;
          pts.splice(i, 0, clamp(mx, gap.a + this.CLEARANCE * env.sceneScale * 0.5, gap.b - this.CLEARANCE * env.sceneScale * 0.5), my);
        }
        spread *= 0.55;
      }
      // branches (also constrained to the safe gap)
      this._bn = 0;
      const nb = randInt(2, 4);
      for (let b = 0; b < nb; b++) {
        const at = randInt(6, (pts.length / 2 | 0) - 3) * 2;
        const bx = pts[at], by = pts[at + 1];
        const dir = Math.random() < 0.5 ? -1 : 1;
        const len = rand(0.1, 0.3) * (groundY - by);
        const arr = this._branches[this._bn] || (this._branches[this._bn] = []);
        arr.length = 0;
        arr.push(bx, by);
        let cx = bx, cy = by;
        const steps = randInt(3, 5);
        for (let k = 0; k < steps; k++) {
          cx += dir * rand(6, 22) * env.sceneScale;
          cy += len / steps;
          arr.push(clamp(cx, gap.a + 4, gap.b - 4), cy);
        }
        this._bn++;
      }
      return { pts, groundY, x };
    }

    /** Hard geometric test of the rendered polyline against every animal. */
    verify(bolt, animals, env) {
      if (!bolt) return true;
      const clear = this.CLEARANCE * env.sceneScale;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const cx = a.x, cy = a.y - a.bodyH * 0.45;
        const r = a.hitRadius + clear;
        const r2 = r * r;
        const pts = bolt.pts;
        for (let k = 0; k < pts.length; k += 2) {
          const dx = pts[k] - cx, dy = pts[k + 1] - cy;
          if (dx * dx + dy * dy < r2) return false;
        }
        for (let b = 0; b < this._bn; b++) {
          const arr = this._branches[b];
          for (let k = 0; k < arr.length; k += 2) {
            const dx = arr[k] - cx, dy = arr[k + 1] - cy;
            if (dx * dx + dy * dy < r2) return false;
          }
        }
      }
      return true;
    }

    strike(animals, env, onStrike) {
      const gaps = this.computeSafeGaps(animals, env);
      if (!gaps.length) {           // nowhere safe -> sky flash only
        this.blocked++;
        this.skyFlash = Math.max(this.skyFlash, rand(0.35, 0.6));
        return false;
      }
      // width-weighted gap choice (wide clearings get hit more often)
      let total = 0;
      for (const g of gaps) total += (g.b - g.a);
      let r = Math.random() * total, chosen = gaps[gaps.length - 1];
      for (const g of gaps) { r -= (g.b - g.a); if (r <= 0) { chosen = g; break; } }
      const clear = this.CLEARANCE * env.sceneScale;
      const half = Math.max(0, (chosen.b - chosen.a) * 0.5 - clear);
      for (let attempt = 0; attempt < 3; attempt++) {
        const x = (chosen.a + chosen.b) * 0.5 + rand(-half, half);
        const bolt = this._buildBolt(x, env, chosen);
        if (this.verify(bolt, animals, env)) {
          this.bolt = bolt;
          this.boltLife = this.boltMax;
          this.flash = 1;
          this.flicker = 0;
          this.strikes++;
          this.lastStrikeX = x;
          this._impact(x, bolt.groundY, env);
          if (onStrike) onStrike(x, bolt.groundY);
          return true;
        }
        this.vetoed++;
      }
      this.skyFlash = Math.max(this.skyFlash, 0.45);
      this.blocked++;
      return false;
    }

    _impact(x, y, env) {
      // scorch decal (capped ring buffer, no unbounded growth)
      if (this.scorch.length > 7) this.scorch.shift();
      this.scorch.push({ x, y, t: 0, life: 9, r: rand(10, 18) * env.sceneScale });
      // sparks
      const n = Math.round(22 * env.quality);
      for (let i = 0; i < n; i++) {
        const p = this.ps.spawn();
        if (!p) break;
        const a = rand(-Math.PI * 0.92, -Math.PI * 0.08);
        const sp = rand(60, 230) * env.sceneScale;
        p.kind = PK.SPARK;
        p.x = x + rand(-4, 4); p.y = y;
        p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
        p.grav = 420; p.drag = 1.6;
        p.size = rand(1, 2.6) * env.sceneScale;
        p.maxLife = rand(0.3, 0.85); p.life = 0; p.fade = 1;
        p.z = 0.9;
      }
      env.shake = Math.min(1, env.shake + 0.75);
    }

    update(dt, animals, env, onStrike) {
      // decay visuals
      this.flash = Math.max(0, this.flash - dt * 5.5);
      this.skyFlash = Math.max(0, this.skyFlash - dt * 3.4);
      if (this.boltLife > 0) {
        this.boltLife -= dt;
        this.flicker -= dt;
        if (this.flicker <= 0) { this.flicker = rand(0.04, 0.12); this.flash = Math.max(this.flash, rand(0.25, 0.9)); }
        // continuous safety re-check: if the scene moved under the bolt,
        // kill it rather than let it overlap an animal for even 1 frame.
        if (!this.verify(this.bolt, animals, env)) { this.bolt = null; this.boltLife = 0; this.vetoed++; }
        if (this.boltLife <= 0) this.bolt = null;
      }
      for (let i = this.scorch.length - 1; i >= 0; i--) {
        this.scorch[i].t += dt;
        if (this.scorch[i].t > this.scorch[i].life) this.scorch.splice(i, 1);
      }
      if (this.active < 0.3) { this.timer = Math.max(this.timer, 0.8); return; }
      this.timer -= dt * this.active;
      if (this.timer <= 0) {
        this.timer = rand(1.8, 5.2);
        this.strike(animals, env, onStrike);
      }
    }

    drawScorch(ctx, env) {
      for (const s of this.scorch) {
        const a = (1 - s.t / s.life) * 0.5;
        ctx.globalAlpha = a;
        ctx.fillStyle = '#2b2118';
        fillEllipse(ctx, s.x, s.y, s.r, s.r * 0.3);
        ctx.globalAlpha = a * 0.6;
        ctx.fillStyle = '#5c4a32';
        fillEllipse(ctx, s.x, s.y, s.r * 0.6, s.r * 0.18);
        ctx.globalAlpha = 1;
      }
    }

    draw(ctx, env) {
      if (!this.bolt) return;
      const pts = this.bolt.pts;
      const t = saturate(this.boltLife / this.boltMax);
      const a = 0.35 + 0.65 * t;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      const stroke = (w, col, alpha) => {
        ctx.strokeStyle = col; ctx.lineWidth = w; ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
        ctx.stroke();
        for (let b = 0; b < this._bn; b++) {
          const arr = this._branches[b];
          ctx.lineWidth = w * 0.45;
          ctx.beginPath();
          ctx.moveTo(arr[0], arr[1]);
          for (let i = 2; i < arr.length; i += 2) ctx.lineTo(arr[i], arr[i + 1]);
          ctx.stroke();
        }
      };
      const sc = env.sceneScale;
      stroke(16 * sc, '#6e8cff', 0.16 * a);
      stroke(7 * sc, '#9fc4ff', 0.4 * a);
      stroke(3.2 * sc, '#dceaff', 0.8 * a);
      stroke(1.4 * sc, '#ffffff', a);
      // ground burst
      const gy = this.bolt.groundY, gx = pts[pts.length - 2];
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, 70 * sc);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.7 * a).toFixed(3) + ')');
      g.addColorStop(0.4, 'rgba(170,205,255,' + (0.22 * a).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(120,160,255,0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = g;
      fillCircle(ctx, gx, gy, 70 * sc);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    /** Debug visualisation of the solver state. */
    drawDebug(ctx, env, animals) {
      const y0 = env.laneTop - 6, h = env.laneBottom - env.laneTop + 12;
      ctx.save();
      ctx.globalAlpha = 0.17;
      ctx.fillStyle = '#ff3b3b';
      for (let i = 0; i < this._mergedN; i++) {
        const m = this._merged[i];
        ctx.fillRect(m.a, y0, m.b - m.a, h);
      }
      ctx.fillStyle = '#35ff8a';
      for (const g of this.gaps) ctx.fillRect(g.a, y0, g.b - g.a, h);
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#ffe14d';
      ctx.lineWidth = 1;
      for (const a of animals) {
        ctx.beginPath();
        ctx.arc(a.x, a.y - a.bodyH * 0.45, a.hitRadius + this.CLEARANCE * env.sceneScale, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }

  /* ================================================================== *
   * Tornado
   * ------------------------------------------------------------------ *
   * CHASE ALGORITHM
   *   target  = animal minimising |wrapDelta(x, a.x)| + depthPenalty
   *   desired = sign(dx) * maxSpeed * ramp(|dx|)     (eases in near target)
   *   vx      = exponential approach toward desired + wander noise
   *   maxSpeed is derived from the herd: 0.7 x the SLOWEST animal's flee
   *   speed, so the funnel is always visibly pursuing yet mathematically
   *   incapable of catching anything. Depth is also eased toward the
   *   target's lane, which reads as the funnel moving "into" the scene.
   * Particles inside `radius` get an inward + tangential impulse, i.e.
   * the funnel literally picks up rain, dust and leaves.
   * ================================================================== */
  class Tornado {
    constructor(debris) {
      this.debris = debris;
      this.active = false;
      this.strength = 0;
      this.x = 0; this.depth = 0.5;
      this.vx = 0;
      this.maxSpeed = 22;
      this.spin = 0;
      this.wander = rand(TAU);
      this.target = null;
      this.seed = 1234;
      this.radius = 70;
    }
    spawn(env, animals) {
      this.active = true;
      // appear at the far edge from the nearest animal so the chase reads
      let avg = 0;
      if (animals && animals.length) { for (const a of animals) avg += a.x; avg /= animals.length; }
      else avg = env.W * 0.5;
      this.x = avg < env.W * 0.5 ? env.W * 0.96 : env.W * 0.04;
      this.depth = 0.45;
      this.vx = 0;
      this.strength = Math.max(this.strength, 0.001);
    }
    dismiss() { this.active = false; }

    update(dt, env, animals) {
      const target = this.active ? 1 : 0;
      this.strength = approach(this.strength, target, this.active ? 1.1 : 1.6, dt);
      if (!this.active && this.strength < 0.01) { this.strength = 0; return; }
      this.spin += dt * (2.4 + this.strength * 2.2);

      // --- speed budget --------------------------------------------------
      // The funnel is capped at 62% of the SLOWEST animal's escape speed
      // (and scaled with the scene so it behaves the same at any size).
      // It therefore gains on a strolling herd — which is what makes the
      // pursuit readable — but can never run anything down once the
      // animal reacts and flees.
      let slowestFlee = 1e9;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const f = a.cruise * a.fleeMul;
        if (f < slowestFlee) slowestFlee = f;
      }
      if (slowestFlee > 1e8) slowestFlee = 40;
      this.maxSpeed = slowestFlee * 0.62 * env.sceneScale;

      // --- pick nearest animal (horizontal distance + depth penalty) ---
      let best = null, bestD = 1e9;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        if (a.state === 'climb' || a.state === 'perch') continue;  // treed animals are not chased
        const dx = Math.abs(wrapDelta(this.x, a.x, env.W));
        const d = dx + Math.abs(a.depth - this.depth) * 90;
        if (d < bestD) { bestD = d; best = a; }
      }
      this.target = best;
      if (best) {
        const dx = wrapDelta(this.x, best.x, env.W);
        const ramp = clamp(Math.abs(dx) / (110 * env.sceneScale), 0.22, 1);
        this.wander += dt * 0.7;
        const wob = Math.sin(this.wander) * this.maxSpeed * 0.22;
        const desired = Math.sign(dx) * this.maxSpeed * ramp + wob;
        this.vx = approach(this.vx, desired * this.strength, 1.3, dt);
        this.depth = approach(this.depth, clamp(best.depth, 0.15, 0.95), 0.45, dt);
      }
      this.x += this.vx * dt;
      // seamless wrap, same torus as the animals
      if (this.x < -40) this.x += env.W; else if (this.x > env.W + 40) this.x -= env.W;

      this.radius = (62 + 26 * Math.sin(env.time * 0.7)) * env.sceneScale * this.strength;

      // --- debris emission at the base ---
      if (this.strength > 0.25) {
        const n = Math.round(rand(0, 4) * env.quality * this.strength);
        const baseY = env.laneY(this.depth);
        for (let i = 0; i < n; i++) {
          const p = this.debris.spawn();
          if (!p) break;
          const isLeaf = chance(0.33);
          p.kind = isLeaf ? PK.LEAF : PK.DUST;
          const a = rand(TAU);
          p.x = this.x + Math.cos(a) * this.radius * rand(0.2, 1.4);
          p.y = baseY + rand(-6, 10) * env.sceneScale;
          p.vx = rand(-30, 30); p.vy = rand(-60, -10);
          p.size = (isLeaf ? rand(2.4, 5) : rand(1.2, 3.4)) * env.sceneScale;
          p.rot = rand(TAU); p.vrot = rand(-7, 7);
          p.maxLife = rand(1.4, 3.2); p.life = 0; p.fade = 1;
          p.z = clamp(this.depth + rand(-0.15, 0.15), 0.05, 1);
          p.colorIdx = isLeaf ? (chance(0.5) ? 1 : 0) : 0;
          p.grav = isLeaf ? 36 : 14;
          p.drag = 0.7;
        }
      }
    }

    /** Suck nearby particles into the vortex (called for each system). */
    applySuction(ps, dt, env) {
      if (this.strength < 0.1) return;
      const R = this.radius * 3.4;
      const R2 = R * R;
      const baseY = env.laneY(this.depth);
      const arr = ps.active;
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        const dx = this.x - p.x, dy = (baseY - 40) - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > R2) continue;
        const d = Math.sqrt(d2) + 1e-3;
        const f = (1 - d / R) * 1400 * this.strength * dt;
        // inward pull + tangential spin + lift
        p.vx += (dx / d) * f * 0.55 - (dy / d) * f * 0.75;
        p.vy += (dy / d) * f * 0.35 + (dx / d) * f * 0.55 - f * 0.5;
        if (d < this.radius * 0.6) { p.vy -= f * 1.2; }
      }
    }

    draw(ctx, env) {
      if (this.strength < 0.02) return;
      const s = env.sceneScale;
      const baseY = env.laneY(this.depth);
      const topY = env.horizonY * 0.18;
      const h = baseY - topY;
      const st = easeOutCubic(this.strength);
      const baseR = 16 * s * st;
      const topR = 92 * s * st * clamp(env.W / 700, 0.7, 1.5);
      const steps = 22;

      // --- ragged dark funnel, 3 overlapping shells -------------------
      for (let shell = 0; shell < 3; shell++) {
        const inset = shell * 0.22;
        const alpha = [0.5, 0.34, 0.22][shell] * st;
        const g = ctx.createLinearGradient(0, topY, 0, baseY);
        g.addColorStop(0, 'rgba(56,50,44,' + (alpha * 1.1).toFixed(3) + ')');
        g.addColorStop(0.5, 'rgba(96,86,72,' + alpha.toFixed(3) + ')');
        g.addColorStop(1, 'rgba(140,124,100,' + (alpha * 0.8).toFixed(3) + ')');
        ctx.fillStyle = g;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;                        // 0 at base, 1 at top
          const y = baseY - t * h;
          const r = lerp(baseR, topR, Math.pow(t, 0.72)) * (1 - inset * 0.3);
          const wob = Math.sin(t * 5.2 - this.spin * 1.6 + shell) * (5 + 16 * t) * s * st;
          const x = this.x + wob + Math.sin(env.time * 0.8 + t * 2) * 6 * s * t;
          if (i === 0) ctx.moveTo(x - r, y); else ctx.lineTo(x - r, y);
        }
        for (let i = steps; i >= 0; i--) {
          const t = i / steps;
          const y = baseY - t * h;
          const r = lerp(baseR, topR, Math.pow(t, 0.72)) * (1 - inset * 0.3);
          const wob = Math.sin(t * 5.2 - this.spin * 1.6 + shell) * (5 + 16 * t) * s * st;
          const x = this.x + wob + Math.sin(env.time * 0.8 + t * 2) * 6 * s * t;
          ctx.lineTo(x + r, y);
        }
        ctx.closePath();
        ctx.fill();
      }

      // --- rotating spiral bands --------------------------------------
      ctx.lineCap = 'round';
      for (let b = 0; b < 7; b++) {
        const ph = this.spin * 1.5 + b * 0.9;
        ctx.strokeStyle = 'rgba(226,214,196,' + (0.16 * st).toFixed(3) + ')';
        ctx.lineWidth = (1.2 + 1.6 * s) * st;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const y = baseY - t * h;
          const r = lerp(baseR, topR, Math.pow(t, 0.72));
          const wob = Math.sin(t * 5.2 - this.spin * 1.6) * (5 + 16 * t) * s * st;
          const x = this.x + wob + Math.cos(ph + t * 7.5) * r * 0.92;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // --- dust skirt at the base -------------------------------------
      const dg = ctx.createRadialGradient(this.x, baseY, 0, this.x, baseY, this.radius * 2.6);
      dg.addColorStop(0, 'rgba(150,132,104,' + (0.5 * st).toFixed(3) + ')');
      dg.addColorStop(0.6, 'rgba(150,132,104,' + (0.18 * st).toFixed(3) + ')');
      dg.addColorStop(1, 'rgba(150,132,104,0)');
      ctx.fillStyle = dg;
      fillEllipse(ctx, this.x, baseY, this.radius * 2.6, this.radius * 0.95);
      // swirling ground ring
      ctx.strokeStyle = 'rgba(214,198,170,' + (0.2 * st).toFixed(3) + ')';
      ctx.lineWidth = 1.4 * s;
      for (let i = 0; i < 3; i++) {
        const rr = this.radius * (1.1 + i * 0.6);
        ctx.beginPath();
        ctx.ellipse(this.x + Math.sin(this.spin + i) * 6 * s, baseY, rr, rr * 0.3, 0, 0, TAU);
        ctx.stroke();
      }
    }
  }

  /* ================================================================== *
   * WeatherManager
   * ================================================================== */
  class WeatherManager {
    constructor() {
      this.defs = WEATHER_DEFS;
      this.order = WEATHER_ORDER;
      this.id = 'sunny';
      this.from = WEATHER_DEFS.sunny;
      this.to = WEATHER_DEFS.sunny;
      this.blend = 1;
      this.TRANSITION = 2.4;
      this.changes = 0;
      this.onChange = null;

      // Two pooled systems: precipitation (high churn) and ambient/debris.
      this.precip = new ParticleSystem({ initial: 300, max: 3200, softMax: 900, name: 'precip' });
      this.ambient = new ParticleSystem({ initial: 120, max: 1400, softMax: 320, name: 'ambient' });
      this.lightning = new LightningSystem(this.ambient);
      this.tornado = new Tornado(this.ambient);

      this._precipAcc = 0;
      this._ambientAcc = 0;
      this._mistAcc = 0;
      this.rareCap = 1;

      // live blended parameters consumed by the rest of the app
      this.v = {
        wind: 0.07, gust: 0.05, cloudCover: 0.16, cloudDark: 0,
        tint: '#ffe6ad', tintAmount: 0.05, exposure: 1.06, desat: 0,
        precip: 'none', rate: 0, fog: 0, severity: 0,
        lightning: 0, tornado: 0, puddleGain: -0.085, snowGain: -0.1,
      };
      this._tintA = parseColor('#ffe6ad');
      this._tintB = parseColor('#ffe6ad');
      this._tintOut = this._tintA.slice();
      this._pendingTornado = false;
      this.stormSeed = 77;
    }

    get name() { return this.to.name; }
    get blending() { return this.blend < 1; }
    /** Snow is a rarity on the dry savannah — flagged, never forbidden. */
    isRare(id, season) { return id === 'snow' && season.isDry; }

    set(id, season, silent) {
      const def = this.defs[id];
      if (!def || id === this.id) return false;
      const prev = this.to;
      this.from = this._snapshot();
      this.to = def;
      this.id = id;
      this.blend = 0;
      this.changes++;

      // --- particle hand-off: old precipitation is RETIRED (faded then
      // returned to the pool), never leaked and never hard-cut.
      if (def.precip !== prev.precip) this.precip.retireAll(0.75);
      if (def.ambient !== prev.ambient) this.ambient.retireAll(0.9);

      if (def.tornado) {
        // may be called before the first update(), so defer if needed
        if (this._env) this.tornado.spawn(this._env, this._animals);
        else this._pendingTornado = true;
      } else { this.tornado.dismiss(); this._pendingTornado = false; }
      if (!def.lightning) { this.lightning.bolt = null; this.lightning.boltLife = 0; }

      if (this.onChange && !silent) this.onChange(this, def, prev);
      return true;
    }

    /** Freeze the current blended values so a mid-transition switch is smooth. */
    _snapshot() {
      const v = this.v, s = { id: 'blend-' + this.id, name: this.to.name, precip: v.precip, ambient: this.to.ambient, tint: S.rgbStr(this._tintOut) };
      for (const k of NUM_KEYS) s[k] = v[k];
      return s;
    }

    cycle(dir, season) {
      const i = this.order.indexOf(this.id);
      const n = this.order.length;
      this.set(this.order[(i + dir + n) % n], season);
    }

    update(dt, env, animals, hooks) {
      this._env = env; this._animals = animals;
      if (this._pendingTornado) { this._pendingTornado = false; this.tornado.spawn(env, animals); }
      if (this.blend < 1) this.blend = Math.min(1, this.blend + dt / this.TRANSITION);
      const t = smoothstep(this.blend);
      const v = this.v, A = this.from, B = this.to;

      // Rare-weather damping: snow in the dry season is weak and brief.
      this.rareCap = this.isRare(this.id, env.season) ? 0.55 : 1;

      for (let i = 0; i < NUM_KEYS.length; i++) {
        const k = NUM_KEYS[i];
        v[k] = lerp(A[k], B[k], t);
      }
      v.rate *= this.rareCap;
      v.precip = B.precip;           // target governs spawning immediately
      v.ambient = B.ambient;
      // tint colour interpolation
      this._tintA = parseColor(A.tint); this._tintB = parseColor(B.tint);
      this._tintOut[0] = lerp(this._tintA[0], this._tintB[0], t);
      this._tintOut[1] = lerp(this._tintA[1], this._tintB[1], t);
      this._tintOut[2] = lerp(this._tintA[2], this._tintB[2], t);
      v.tint = this._tintOut;

      // --- particle budgets follow the adaptive quality controller ----
      const areaF = clamp((env.W * env.H) / (1280 * 720), 0.35, 2.1);
      this.precip.softMax = Math.round(clamp(1500 * areaF * env.quality, 90, 2600));
      this.ambient.softMax = Math.round(clamp(420 * areaF * env.quality, 50, 900));

      this._spawnPrecip(dt, env);
      this._spawnAmbient(dt, env);

      // --- systems ---------------------------------------------------
      this.lightning.active = v.lightning;
      this.lightning.update(dt, animals, env, hooks && hooks.onStrike);
      this.tornado.update(dt, env, animals);
      this.tornado.applySuction(this.precip, dt, env);
      this.tornado.applySuction(this.ambient, dt, env);

      this._updateParticles(this.precip, dt, env);
      this._updateParticles(this.ambient, dt, env);

      // --- surface accumulation --------------------------------------
      env.wetness = clamp(env.wetness + v.puddleGain * dt * 0.42, 0, 1);
      env.snowCover = clamp(env.snowCover + v.snowGain * dt * 0.5, 0, 1);
      env.flash = Math.max(this.lightning.flash * 0.75, this.lightning.skyFlash * 0.5);
      env.shake = Math.max(0, env.shake - dt * 2.4);

      // Idle housekeeping: hand a slice of the free lists back to the GC
      // when the weather is calm (keeps RSS flat over long sessions).
      if (v.severity < 0.1 && this.precip.count === 0) this.precip.pool.trim(400);
    }

    /* ---------------- spawning ---------------- */
    _spawnPrecip(dt, env) {
      const v = this.v;
      if (v.precip === 'none' || v.rate <= 0.01) return;
      const widthF = env.W / 900;
      if (v.precip === 'rain') {
        const rate = 820 * v.rate * widthF * env.quality;
        this._precipAcc += rate * dt;
        while (this._precipAcc >= 1) {
          this._precipAcc--;
          const p = this.precip.spawn();
          if (!p) { this._precipAcc = 0; break; }
          const z = rand(0.05, 1.12);
          p.kind = PK.RAIN;
          p.z = z;
          p.x = rand(-80, env.W + 80);
          p.y = rand(-40, env.horizonY * 0.4);
          p.groundY = env.laneY(z);
          const sp = lerp(380, 820, z) * env.sceneScale * lerp(0.8, 1.25, v.rate);
          p.vy = sp;
          p.vx = env.wind * 420 * lerp(0.5, 1.1, z);
          p.len = lerp(6, 17, z) * env.sceneScale * lerp(0.7, 1.2, v.rate);
          p.size = lerp(0.6, 1.5, z) * env.sceneScale;
          p.alpha = lerp(0.25, 0.6, z);
          p.maxLife = 4; p.life = 0; p.fade = 1;
        }
      } else if (v.precip === 'snow') {
        const rate = 120 * v.rate * widthF * env.quality;
        this._precipAcc += rate * dt;
        while (this._precipAcc >= 1) {
          this._precipAcc--;
          const p = this.precip.spawn();
          if (!p) { this._precipAcc = 0; break; }
          const z = rand(0.05, 1.12);
          const big = chance(0.12);
          p.kind = big ? PK.FLAKE_BIG : PK.SNOW;
          p.z = z;
          p.x = rand(-60, env.W + 60);
          p.y = rand(-50, -2);
          p.groundY = env.laneY(z);
          p.vy = lerp(22, 62, z) * env.sceneScale;
          p.vx = env.wind * 120;
          p.size = (big ? rand(2.4, 4.2) : rand(0.9, 2.2)) * lerp(0.7, 1.25, z) * env.sceneScale;
          p.phase = rand(TAU); p.freq = rand(0.7, 1.9); p.amp = rand(10, 34);
          p.rot = rand(TAU); p.vrot = rand(-1.6, 1.6);
          p.alpha = lerp(0.5, 0.95, z);
          p.maxLife = 30; p.life = 0; p.fade = 1;
        }
      }
    }

    _spawnAmbient(dt, env) {
      const v = this.v;
      const widthF = env.W / 900;
      const amb = v.ambient;
      // Fair weather ambience is season-dependent: shimmering heat haze and
      // dust devils on the parched dry plain, drifting pollen / fireflies
      // over the green wet-season grass. Tornado weather = heavy dust.
      if (amb === 'heat' || amb === 'dust') {
        const rate = (amb === 'dust' ? 26 : 11) * widthF * env.quality;
        this._ambientAcc += rate * dt;
        while (this._ambientAcc >= 1) {
          this._ambientAcc--;
          const p = this.ambient.spawn();
          if (!p) { this._ambientAcc = 0; break; }
          const z = rand(0.1, 1.1);
          const pollen = amb === 'heat' && chance(env.season.t * 0.85);
          p.z = z;
          p.x = rand(-20, env.W + 20);
          if (pollen) {
            p.kind = PK.POLLEN;
            p.y = env.laneY(z) - rand(4, 60) * env.sceneScale;
            p.vx = rand(-14, 14); p.vy = rand(-10, 4);
            p.size = rand(1, 2.2) * env.sceneScale;
            p.maxLife = rand(3, 7);
            p.phase = rand(TAU); p.freq = rand(1.4, 3.4); p.amp = rand(6, 20);
            p.drag = 0.8; p.grav = 0;
          } else {
            p.kind = amb === 'dust' ? PK.DUST : PK.EMBER;
            p.y = env.laneY(z) - rand(0, 46) * env.sceneScale;
            p.vx = env.wind * rand(40, 180) + rand(-10, 10);
            p.vy = rand(-16, -3) * env.sceneScale;
            p.size = rand(1, 3.2) * env.sceneScale;
            p.maxLife = rand(1.6, 4);
            p.drag = 0.5; p.grav = amb === 'dust' ? 8 : -2;
            p.phase = rand(TAU); p.freq = rand(0.8, 2.4); p.amp = rand(4, 16);
          }
          p.life = 0; p.fade = 1;
        }
      }
      // low mist bank for heavy rain / thunderstorm
      if (v.fog > 0.2) {
        this._mistAcc += 5 * widthF * env.quality * v.fog * dt;
        while (this._mistAcc >= 1) {
          this._mistAcc--;
          const p = this.ambient.spawn();
          if (!p) { this._mistAcc = 0; break; }
          const z = rand(0.1, 1.1);
          p.kind = PK.MIST;
          p.z = z;
          p.x = rand(-100, env.W + 100);
          p.y = env.laneY(z) - rand(0, 30) * env.sceneScale;
          p.vx = env.wind * rand(50, 130);
          p.vy = rand(-5, 2);
          p.size = rand(24, 70) * env.sceneScale;
          p.maxLife = rand(2.4, 5); p.life = 0; p.fade = 1;
          p.alpha = rand(0.05, 0.14);
        }
      }
    }

    /** Elephants splashing, lightning sparks etc. all reuse this pool. */
    emitWater(x, y, n, env, power) {
      for (let i = 0; i < n * env.quality; i++) {
        const p = this.ambient.spawn();
        if (!p) return;
        p.kind = PK.WATER;
        p.x = x + rand(-3, 3); p.y = y;
        const a = rand(-Math.PI * 0.85, -Math.PI * 0.15);
        const sp = rand(40, 150) * (power || 1) * env.sceneScale;
        p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
        p.grav = 330; p.drag = 0.4;
        p.size = rand(1, 2.8) * env.sceneScale;
        p.maxLife = rand(0.4, 1.1); p.life = 0; p.fade = 1;
        p.z = 0.9;
      }
    }
    emitDust(x, y, n, env, power) {
      for (let i = 0; i < n * env.quality; i++) {
        const p = this.ambient.spawn();
        if (!p) return;
        p.kind = PK.DUST;
        p.x = x + rand(-6, 6); p.y = y + rand(-2, 2);
        p.vx = rand(-28, 28) * (power || 1); p.vy = rand(-46, -6) * (power || 1);
        p.grav = 26; p.drag = 1.1;
        p.size = rand(1.4, 4) * env.sceneScale;
        p.maxLife = rand(0.6, 1.8); p.life = 0; p.fade = 1;
        p.z = 0.8;
        p.phase = rand(TAU); p.freq = 1; p.amp = 3;
      }
    }

    /* ---------------- particle integration ---------------- */
    _updateParticles(ps, dt, env) {
      const arr = ps.active;
      const windPx = env.wind * 300;
      for (let i = arr.length - 1; i >= 0; i--) {
        const p = arr[i];
        p.life += dt;
        if (p.retire > 0) {
          p.fade -= dt / p.retire;
          if (p.fade <= 0) { ps.killAt(i); continue; }
        }
        let dead = p.life > p.maxLife;
        switch (p.kind) {
          case PK.RAIN: {
            p.vx = approach(p.vx, windPx * lerp(0.6, 1.3, p.z), 3, dt);
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.y >= p.groundY) {
              this._onRainLand(p, env);
              dead = true;
            }
            break;
          }
          case PK.SNOW:
          case PK.FLAKE_BIG: {
            p.vx = approach(p.vx, windPx * 0.45, 1.2, dt);
            p.x += (p.vx + Math.sin(p.life * p.freq + p.phase) * p.amp) * dt;
            p.y += p.vy * dt;
            p.rot += p.vrot * dt;
            if (p.y >= p.groundY) {
              env.snowCover = clamp(env.snowCover + 0.00035, 0, 1);
              dead = true;
            }
            break;
          }
          case PK.SPLASH:
          case PK.SPARK:
          case PK.WATER: {
            p.vy += p.grav * dt;
            p.vx -= p.vx * p.drag * dt;
            p.x += p.vx * dt; p.y += p.vy * dt;
            break;
          }
          case PK.RIPPLE: {
            p.size += p.vy * dt;
            break;
          }
          case PK.DUST:
          case PK.EMBER: {
            p.vy += p.grav * dt;
            p.vx -= p.vx * p.drag * dt;
            p.vx += (windPx * 0.25 - p.vx) * 0.8 * dt;
            p.x += (p.vx + Math.sin(p.life * p.freq + p.phase) * p.amp) * dt;
            p.y += p.vy * dt;
            break;
          }
          case PK.LEAF: {
            p.vy += p.grav * dt;
            p.vx -= p.vx * p.drag * dt * 0.5;
            p.x += (p.vx + Math.sin(p.life * 2.2 + p.phase) * 22) * dt;
            p.y += p.vy * dt;
            p.rot += p.vrot * dt;
            if (p.y > env.laneY(p.z) && p.vy > 0) { p.vy *= -0.2; p.y = env.laneY(p.z); p.vrot *= 0.4; }
            break;
          }
          case PK.MIST: {
            p.vx = approach(p.vx, windPx * 0.5, 0.6, dt);
            p.x += p.vx * dt; p.y += p.vy * dt;
            break;
          }
          case PK.POLLEN: {
            p.vx -= p.vx * p.drag * dt;
            p.vx += windPx * 0.1 * dt;
            p.x += (p.vx + Math.sin(p.life * p.freq + p.phase) * p.amp) * dt;
            p.y += (p.vy + Math.cos(p.life * p.freq * 0.7) * 8) * dt;
            break;
          }
        }
        if (!dead && (p.x < -160 || p.x > env.W + 160 || p.y > env.H + 80 || p.y < -260)) dead = true;
        if (dead) ps.killAt(i);
      }
    }

    _onRainLand(p, env) {
      const q = env.quality;
      // waterhole / puddle -> ripple, otherwise a little splash crown
      const wh = env.waterhole;
      const onWater = Math.abs(p.x - wh.x) < wh.rx * wh.level && Math.abs(p.y - env.waterY) < wh.ry * 1.4;
      if (onWater) {
        if (chance(0.25)) env.addRipple(p.x, p.y, 0.8);
        return;
      }
      if (!chance(0.33 * q)) return;
      const n = 2 + (Math.random() * 2 | 0);
      for (let i = 0; i < n; i++) {
        const sp = this.precip.spawn();
        if (!sp) return;
        sp.kind = PK.SPLASH;
        sp.x = p.x; sp.y = p.groundY;
        const a = rand(-Math.PI * 0.8, -Math.PI * 0.2);
        const v = rand(26, 72) * env.sceneScale;
        sp.vx = Math.cos(a) * v; sp.vy = Math.sin(a) * v;
        sp.grav = 420; sp.drag = 0.5;
        sp.size = rand(0.7, 1.6) * env.sceneScale;
        sp.maxLife = rand(0.16, 0.34); sp.life = 0; sp.fade = 1;
        sp.z = p.z;
      }
    }

    /* ---------------- rendering ---------------- */
    /** Dark, roiling storm deck that grows out of the top of the sky. */
    drawStormDeck(ctx, env) {
      const a = this.v.cloudDark;
      if (a < 0.02) return;
      const H = env.horizonY;
      const deckH = H * lerp(0.25, 0.78, a);
      const g = ctx.createLinearGradient(0, 0, 0, deckH);
      const dark = this.v.tornado > 0.3 ? [62, 54, 44] : [38, 44, 58];
      g.addColorStop(0, 'rgba(' + dark[0] + ',' + dark[1] + ',' + dark[2] + ',' + (0.96 * a).toFixed(3) + ')');
      g.addColorStop(0.65, 'rgba(' + (dark[0] + 26) + ',' + (dark[1] + 28) + ',' + (dark[2] + 30) + ',' + (0.82 * a).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + (dark[0] + 60) + ',' + (dark[1] + 62) + ',' + (dark[2] + 64) + ',0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(env.W, 0);
      ctx.lineTo(env.W, deckH * 0.55);
      const t = env.time * 0.09;
      for (let x = env.W; x >= 0; x -= 18) {
        const n = fbm1(x * 0.0042 + t, 4, this.stormSeed);
        ctx.lineTo(x, deckH * (0.4 + n * 0.75));
      }
      ctx.lineTo(0, deckH * 0.55);
      ctx.closePath();
      ctx.fill();

      // roiling underside blobs
      ctx.globalAlpha = 0.3 * a;
      ctx.fillStyle = 'rgba(24,26,34,1)';
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const x = ((i * 137.5 + env.time * 7) % (env.W + 200)) - 100;
        const n = fbm1(i * 3.1 + env.time * 0.2, 2, 5);
        const r = (18 + n * 40) * env.cloudScale;
        const y = deckH * (0.45 + n * 0.5);
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    /** Precipitation + ambient particles, filtered by depth slice. */
    drawParticles(ctx, env, zMin, zMax) {
      this._drawSystem(ctx, env, this.precip, zMin, zMax);
      this._drawSystem(ctx, env, this.ambient, zMin, zMax);
    }

    _drawSystem(ctx, env, ps, zMin, zMax) {
      const arr = ps.active;
      if (!arr.length) return;
      // --- pass 1: rain streaks, batched into two stroke calls --------
      for (let pass = 0; pass < 2; pass++) {
        let started = false;
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i];
          if (p.kind !== PK.RAIN) continue;
          if (p.z < zMin || p.z >= zMax) continue;
          if ((p.z < 0.55) !== (pass === 0)) continue;
          if (!started) { ctx.beginPath(); started = true; }
          const sx = p.x - p.vx * 0.016, sy = p.y - p.vy * 0.016;
          ctx.moveTo(sx, sy);
          ctx.lineTo(p.x, p.y);
        }
        if (started) {
          ctx.strokeStyle = pass === 0 ? 'rgba(186,214,236,0.4)' : 'rgba(214,236,252,0.62)';
          ctx.lineWidth = pass === 0 ? 0.9 * env.sceneScale : 1.5 * env.sceneScale;
          ctx.lineCap = 'butt';
          ctx.stroke();
        }
      }
      // --- pass 2: snow, batched by size bucket -----------------------
      for (let pass = 0; pass < 2; pass++) {
        let started = false;
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i];
          if (p.kind !== PK.SNOW) continue;
          if (p.z < zMin || p.z >= zMax) continue;
          if ((p.z < 0.55) !== (pass === 0)) continue;
          if (!started) { ctx.beginPath(); started = true; }
          ctx.moveTo(p.x + p.size, p.y);
          ctx.arc(p.x, p.y, p.size, 0, TAU);
        }
        if (started) {
          ctx.fillStyle = pass === 0 ? 'rgba(236,246,255,0.55)' : 'rgba(252,254,255,0.92)';
          ctx.fill();
        }
      }
      // --- pass 3: everything else, individually ----------------------
      // Graded base colours are resolved once per frame, not per particle.
      const cDust = env.grade.css('#b59a6d');
      const cEmber = env.grade.css('#ffe7b0');
      const cLeafA = env.grade.css(env.pal.css.leafDark);
      const cLeafB = env.grade.css(env.pal.css.leafMid);
      const rgba = (base, a) => base.replace('rgb(', 'rgba(').replace(')', ',' + a + ')');
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        const k = p.kind;
        if (k === PK.RAIN || k === PK.SNOW) continue;
        if (p.z < zMin || p.z >= zMax) continue;
        const lifeT = p.life / p.maxLife;
        const a = p.fade * (1 - lifeT * lifeT);
        if (a <= 0.01) continue;
        switch (k) {
          case PK.FLAKE_BIG: {
            ctx.save();
            ctx.translate(p.x, p.y); ctx.rotate(p.rot);
            ctx.strokeStyle = 'rgba(255,255,255,' + (0.85 * p.fade).toFixed(3) + ')';
            ctx.lineWidth = Math.max(0.7, p.size * 0.28);
            ctx.lineCap = 'round';
            ctx.beginPath();
            for (let s = 0; s < 3; s++) {
              const ang = (s / 3) * Math.PI;
              ctx.moveTo(-Math.cos(ang) * p.size, -Math.sin(ang) * p.size);
              ctx.lineTo(Math.cos(ang) * p.size, Math.sin(ang) * p.size);
            }
            ctx.stroke();
            ctx.restore();
            break;
          }
          case PK.SPLASH:
            ctx.fillStyle = 'rgba(222,240,252,' + (0.7 * a).toFixed(3) + ')';
            fillCircle(ctx, p.x, p.y, p.size);
            break;
          case PK.WATER:
            ctx.fillStyle = 'rgba(206,236,250,' + (0.8 * a).toFixed(3) + ')';
            fillEllipse(ctx, p.x, p.y, p.size * 0.8, p.size * 1.15);
            break;
          case PK.SPARK:
            ctx.fillStyle = 'rgba(255,' + (210 + 40 * a | 0) + ',150,' + a.toFixed(3) + ')';
            fillCircle(ctx, p.x, p.y, p.size);
            break;
          case PK.DUST:
            ctx.fillStyle = rgba(cDust, (0.42 * a).toFixed(3));
            fillCircle(ctx, p.x, p.y, p.size);
            break;
          case PK.EMBER:
            ctx.fillStyle = rgba(cEmber, (0.3 * a).toFixed(3));
            fillCircle(ctx, p.x, p.y, p.size * 0.9);
            break;
          case PK.LEAF: {
            ctx.save();
            ctx.translate(p.x, p.y); ctx.rotate(p.rot);
            ctx.fillStyle = rgba(p.colorIdx ? cLeafB : cLeafA, (0.85 * a).toFixed(3));
            ctx.beginPath();
            ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, TAU);
            ctx.fill();
            ctx.restore();
            break;
          }
          case PK.MIST: {
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size);
            const al = p.alpha * a * 1.2;
            g.addColorStop(0, 'rgba(226,234,242,' + al.toFixed(3) + ')');
            g.addColorStop(1, 'rgba(226,234,242,0)');
            ctx.fillStyle = g;
            fillCircle(ctx, p.x, p.y, p.size);
            break;
          }
          case PK.POLLEN: {
            const tw = 0.55 + 0.45 * Math.sin(p.life * 5 + p.phase);
            ctx.fillStyle = 'rgba(255,246,186,' + (0.75 * a * tw).toFixed(3) + ')';
            fillCircle(ctx, p.x, p.y, p.size);
            ctx.fillStyle = 'rgba(255,250,214,' + (0.18 * a * tw).toFixed(3) + ')';
            fillCircle(ctx, p.x, p.y, p.size * 2.6);
            break;
          }
        }
      }
    }

    /** Full-screen grading: fog, rain veil, vignette, lightning flash. */
    drawOverlay(ctx, env) {
      const v = this.v, W = env.W, H = env.H;
      if (v.fog > 0.02) {
        const g = ctx.createLinearGradient(0, env.horizonY - 10, 0, H);
        g.addColorStop(0, 'rgba(206,218,230,' + (0.42 * v.fog).toFixed(3) + ')');
        g.addColorStop(0.5, 'rgba(198,212,226,' + (0.2 * v.fog).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(190,206,222,' + (0.06 * v.fog).toFixed(3) + ')');
        ctx.fillStyle = g;
        ctx.fillRect(0, env.horizonY - 10, W, H - env.horizonY + 10);
      }
      // wind streaks for the tornado
      if (v.tornado > 0.15) {
        ctx.strokeStyle = 'rgba(226,214,190,0.10)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < 22; i++) {
          const y = ((i * 97.3 + env.time * 140) % (H + 60)) - 30;
          const x = ((i * 211.7 - env.time * 520) % (W + 400)) - 200;
          ctx.moveTo(x, y); ctx.lineTo(x + 120 + 60 * Math.sin(i), y + 6);
        }
        ctx.stroke();
      }
      // vignette — subtle, keeps the eye centred
      const vg = ctx.createRadialGradient(W * 0.5, H * 0.52, Math.min(W, H) * 0.28, W * 0.5, H * 0.52, Math.max(W, H) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(12,10,20,' + (0.2 + v.severity * 0.22).toFixed(3) + ')');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);

      const fl = Math.max(this.lightning.flash, this.lightning.skyFlash);
      if (fl > 0.01) {
        ctx.fillStyle = 'rgba(214,230,255,' + (0.5 * fl).toFixed(3) + ')';
        ctx.fillRect(0, 0, W, H);
      }
    }

    stats() {
      return {
        precip: this.precip.stats(),
        ambient: this.ambient.stats(),
        strikes: this.lightning.strikes,
        blocked: this.lightning.blocked,
        vetoed: this.lightning.vetoed,
      };
    }
  }

  Object.assign(S, { WeatherManager, LightningSystem, Tornado, WEATHER_DEFS, WEATHER_ORDER });
})(window);
