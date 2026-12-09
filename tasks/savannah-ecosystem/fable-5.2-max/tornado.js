/**
 * tornado.js — a funnel cloud that hunts the nearest animal.
 *
 * ── TORNADO CHASE ALGORITHM ──────────────────────────────────────────────────
 *  1. TARGET   Every 0.4 s the nearest *visible, grounded* animal is looked up.
 *              Distance is measured on the ground plane: depth (screen Y) is
 *              multiplied by DEPTH_WEIGHT because lanes are foreshortened.
 *              Animals behind the funnel count as BEHIND_PENALTY× farther:
 *              like a real storm cell it tracks with the prevailing flow and
 *              prefers quarry ahead of it, so it drives the herds forward
 *              instead of pinning them against the edge they enter from.
 *              Hysteresis: the current target is only dropped when another
 *              animal is at least 20 % closer, so the funnel does not dither
 *              between two animals at similar range.
 *  2. SEEK     Classic steering: desired velocity = unit vector to the target
 *              × MAX_SPEED.  MAX_SPEED (40 u/s) sits between the animals'
 *              walking speed (≈ 30–50) and the flee speed of every species
 *              (elephant ≈ 59, lion ≈ 90, leopard ≈ 138 u/s): the funnel
 *              gains on a herd that is walking, resting or drinking, the herd
 *              bolts once it comes within the alarm radius, and it can never
 *              run a fleeing animal down — a chase it always loses.
 *  3. INERTIA  The velocity may change by at most MAX_ACCEL·dt per frame, so
 *              the vortex swings wide and overshoots like a heavy object
 *              instead of homing like a missile.
 *  4. MEANDER  A slow sinusoidal side-drift is blended into the desired
 *              velocity; the top of the funnel lags behind the base.
 *  5. BOUNDS   The touchdown point is clamped to the visible playfield.
 *
 * A touchdown lasts 14–22 s (or until it reaches the right edge); the funnel
 * then ropes out and a new one forms in the left half of the view, so herds
 * are never blockaded for long.
 * ─────────────────────────────────────────────────────────────────────────────
 */
(function (S) {
  'use strict';
  const { TAU, clamp, clamp01, lerp, rand, chance, damp, frac, mixRGB, css, cssA, gradeRGB } = S.utils;
  const KIND = S.KIND;

  const MAX_SPEED = 40;       // world units / s — gains on a walking herd, slower than any fleeing animal
  const MAX_ACCEL = 44;       // world units / s²
  const DEPTH_WEIGHT = 2.4;   // 1 unit of screen depth ≈ 2.4 units of ground distance
  const BEHIND_PENALTY = 2.2; // animals behind the funnel count as this much farther away
  const FORM_TIME = 2.3;
  const FADE_TIME = 2.2;
  const MAX_DEBRIS = 130;

  const FUNNEL_DRY = [[196, 160, 110], [104, 76, 48]];   // dust devil  [lit side, shaded side]
  const FUNNEL_WET = [[150, 156, 160], [50, 54, 64]];    // rain-wrapped funnel

  const STATES = {
    idle: {
      enter(t) { t.strength = 0; t.reach = 0; t.target = null; },
      update(t, dt) {
        if (!t.enabled) return;
        t.cooldown -= dt;
        if (t.cooldown <= 0) t.fsm.set('forming');
      },
    },
    forming: {
      enter(t) { t._placeTouchdown(); t.vx = 0; t.vy = 0; t.age = 0; },
      update(t, dt) {
        // the funnel lowers from the cloud base until it touches the ground
        t.reach = clamp01(t.fsm.time / FORM_TIME);
        t.strength = t.reach;
        if (!t.enabled) { t.fsm.set('dissipating'); return; }
        if (t.reach >= 1) {
          t.lifeLeft = rand(14, 22);
          t.touchdowns++;
          t.bus.emit('tornado:touchdown', { x: t.x, y: t.y });
          t.fsm.set('chasing');
        }
      },
    },
    chasing: {
      update(t, dt) {
        t.reach = 1; t.strength = 1;
        t.lifeLeft -= dt;
        t._chase(dt);
        const w = t.world;
        const atEdge = t.x - w.cam.x > w.view.w * 0.9;      // crossed the whole view
        if (!t.enabled || t.lifeLeft <= 0 || atEdge) t.fsm.set('dissipating');
      },
    },
    dissipating: {
      enter(t) { t._fadeFrom = t.strength; t.bus.emit('tornado:lift', { x: t.x, y: t.y }); },
      update(t, dt) {
        const k = clamp01(t.fsm.time / FADE_TIME);
        t.strength = t._fadeFrom * (1 - k);
        t.reach = 0.3 + 0.7 * (1 - k);
        t.vx *= Math.exp(-2 * dt); t.vy *= Math.exp(-2 * dt);
        t.x += t.vx * dt; t.y += t.vy * dt;
        if (k >= 1) { t.cooldown = rand(2, 3.6); t.fsm.set('idle'); }
      },
    },
  };

  class Tornado {
    constructor(bus, particles) {
      this.bus = bus;
      this.particles = particles;
      this.world = null;
      this.enabled = false;     // the current weather wants a tornado
      this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
      this.strength = 0;        // 0 … 1 intensity (width, opacity, pull)
      this.reach = 0;           // 0 … 1 how far the funnel extends from the cloud to the ground
      this.height = 300;
      this.top = 0;
      this.pullRadius = 175;
      this.target = null;
      this.targetDist = 0;
      this.retarget = 0;
      this.cooldown = 0.6;
      this.lifeLeft = 0;
      this.age = 0;
      this.spin = 0;
      this.wobble = rand(TAU);
      this.touchdowns = 0;
      this._lean = 0;
      this._fadeFrom = 1;
      this._debrisAcc = 0;
      this._dustAcc = 0;
      this._cA = [0, 0, 0]; this._cB = [0, 0, 0];
      this.fsm = new S.StateMachine(this, STATES, 'idle');
    }

    /** True while the funnel is on the ground and dangerous. */
    get grounded() { return this.reach > 0.94 && this.strength > 0.5; }
    /** True as soon as the descending funnel is clearly visible: animals react before it touches down. */
    get threatening() { return this.reach > 0.4 && this.strength > 0.35; }
    get active() { return this.strength > 0.02; }
    get state() { return this.fsm.name; }

    setEnabled(on) {
      if (on && !this.enabled && this.fsm.is('idle')) this.cooldown = 0.5;
      this.enabled = on;
    }

    /** X of the funnel axis at height fraction u (0 = ground, 1 = cloud base). */
    axisX(u) {
      return this.x + this._lean * u * u + Math.sin(this.spin * 0.55 + u * 3.4) * 24 * u;
    }
    /** Funnel radius at height fraction u. */
    radiusAt(u) {
      return (7 + 98 * Math.pow(u, 2.1)) * (0.5 + 0.5 * this.strength) * (1 + 0.05 * Math.sin(this.spin * 1.6 + u * 9));
    }

    /** Ground-plane distance to an animal (depth is weighted, see header). */
    distanceTo(a) {
      const dx = a.x - this.x, dy = (a.y - this.y) * DEPTH_WEIGHT;
      return Math.sqrt(dx * dx + dy * dy);
    }

    _isTarget(a) {
      if (a === null || !a.targetable) return false;
      const w = this.world, sx = a.x - w.cam.x;
      return sx > 24 && sx < w.view.w - 24;
    }

    /**
     * Pick a touchdown spot in the left half of the view (so most animals are
     * ahead of it) that is as far as possible from every animal: nobody is
     * struck out of the blue.
     */
    _placeTouchdown() {
      const w = this.world, v = w.view;
      let bestX = w.cam.x + v.w * 0.25, bestY = v.groundY(0.5), bestD = -1;
      for (let i = 0; i < 10; i++) {
        const x = w.cam.x + v.w * rand(0.08, 0.5), y = v.groundY(rand(0.3, 0.86));
        let d = 1e9;
        for (let k = 0; k < w.animals.length; k++) {
          const a = w.animals[k];
          const dd = Math.hypot(a.x - x, (a.y - y) * DEPTH_WEIGHT);
          if (dd < d) d = dd;
        }
        if (d > bestD) { bestD = d; bestX = x; bestY = y; }
      }
      this.x = bestX; this.y = bestY;
      this.target = null; this.retarget = 0;
    }

    /** Chase cost of an animal: ground distance, penalised when it is behind the funnel. */
    _cost(a) {
      const d = this.distanceTo(a);
      return a.x >= this.x - 40 ? d : d * BEHIND_PENALTY;
    }

    _chase(dt) {
      const w = this.world, v = w.view, animals = w.animals;
      // 1) target selection with hysteresis
      this.retarget -= dt;
      if (this.retarget <= 0 || !this._isTarget(this.target)) {
        let best = null, bestD = Infinity;
        for (let i = 0; i < animals.length; i++) {
          const a = animals[i];
          if (!this._isTarget(a)) continue;
          const d = this._cost(a);
          if (d < bestD) { bestD = d; best = a; }
        }
        if (!this._isTarget(this.target) || (best !== null && bestD < this._cost(this.target) * 0.8)) this.target = best;
        this.retarget = 0.4;
      }
      // 2) seek
      let dvx = 0, dvy = 0;
      if (this.target !== null) {
        const dx = this.target.x - this.x, dy = this.target.y - this.y;
        const d = Math.hypot(dx, dy * DEPTH_WEIGHT) || 1;
        this.targetDist = d;
        dvx = (dx / d) * MAX_SPEED;
        dvy = (dy / d) * MAX_SPEED;
      } else {
        // nothing to hunt: keep travelling with the storm, towards the right
        this.targetDist = 0;
        dvx = MAX_SPEED * 0.6;
        dvy = clamp((v.groundY(0.5) - this.y) * 0.1, -6, 6);
      }
      // 4) meander
      this.wobble += dt;
      dvx += Math.sin(this.wobble * 1.5) * MAX_SPEED * 0.25;
      dvy += Math.cos(this.wobble * 1.05) * MAX_SPEED * 0.08;
      // 3) inertia: limited acceleration (and a hard cap just above MAX_SPEED)
      const maxDv = MAX_ACCEL * dt;
      this.vx += clamp(dvx - this.vx, -maxDv, maxDv);
      this.vy += clamp(dvy - this.vy, -maxDv, maxDv);
      const sp = Math.hypot(this.vx, this.vy * DEPTH_WEIGHT), cap = MAX_SPEED * 1.12;
      if (sp > cap) { this.vx *= cap / sp; this.vy *= cap / sp; }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      // 5) stay on the visible playfield
      const minX = w.cam.x + v.w * 0.05, maxX = w.cam.x + v.w * 0.95;
      if (this.x < minX) { this.x = minX; if (this.vx < 0) this.vx = 0; }
      if (this.x > maxX) { this.x = maxX; if (this.vx > 0) this.vx = 0; }
      const minY = v.groundY(0.26), maxY = v.groundY(0.9);
      if (this.y < minY) { this.y = minY; if (this.vy < 0) this.vy = 0; }
      if (this.y > maxY) { this.y = maxY; if (this.vy > 0) this.vy = 0; }
    }

    update(dt, world) {
      this.world = world;
      const v = world.view;
      this.fsm.update(dt);
      if (this.strength <= 0.02) return;
      this.age += dt;
      this.spin += dt * (5 + 4 * this.strength);
      this.top = v.horizon * 0.07;
      this.y = clamp(this.y, v.groundY(0.2), v.groundY(0.95));
      this.height = Math.max(60, this.y - this.top);
      this._lean = damp(this._lean, -this.vx * 1.15, 1.5, dt);    // the top of the funnel trails behind the base

      // secondary effect: the vortex rips debris and dust off the ground and carries it up
      if (this.grounded) {
        const P = this.particles;
        this._debrisAcc += 30 * world.density * dt;
        while (this._debrisAcc >= 1) {
          this._debrisAcc -= 1;
          if (P.count(KIND.DEBRIS) >= MAX_DEBRIS) continue;
          const p = P.spawn(KIND.DEBRIS);
          if (p === null) break;
          p.mode = 0;
          p.a = rand(TAU);                 // orbit angle
          p.b = rand(0.75, 1.5);           // orbit radius relative to the funnel
          p.c = rand(0, 16);               // height above ground
          p.d = rand(5, 9.5);              // angular speed
          p.vy = rand(38, 96);             // climb speed
          p.size = rand(1.3, 3.4);
          p.spin = rand(-9, 9);
          p.tint = chance(0.45) ? 0 : chance(0.6) ? 1 : 2;
          p.floor = this.y + rand(-4, 8);
          p.x = this.x; p.y = this.y;
        }
        this._dustAcc += 16 * world.density * dt;
        while (this._dustAcc >= 1) {
          this._dustAcc -= 1;
          P.emitDust(this.x + rand(-22, 22), this.y - rand(0, 6), 1, 8, world.season.wetness > 0.5 ? 1 : 0, 1.5);
        }
      }
    }

    // ------------------------------------------------------------------ rendering (everything is drawn camera-relative)
    draw(ctx, world) {
      if (this.strength <= 0.02) return;
      const pal = world.palette, wet = world.season.wetness, fx = world.weather.fx;
      const ox = world.cam.x;
      const N = 26, uMin = 1 - this.reach, H = this.height, y0 = this.y;
      // funnel colours follow the season (dust devil ↔ rain-wrapped) and the weather grade
      mixRGB(this._cA, FUNNEL_DRY[0], FUNNEL_WET[0], wet); gradeRGB(this._cA, this._cA, fx);
      mixRGB(this._cB, FUNNEL_DRY[1], FUNNEL_WET[1], wet); gradeRGB(this._cB, this._cB, fx);
      const light = css(this._cA), dark = css(this._cB);
      const P = this.particles;

      // dust skirt + debris orbiting behind the funnel
      if (this.grounded) this._drawSkirt(ctx, pal, ox, false);
      P.drawDebris(ctx, ox, false);

      // funnel body
      const g = ctx.createLinearGradient(this.x - ox - 105, 0, this.x - ox + 105, 0);
      g.addColorStop(0, dark);
      g.addColorStop(0.38, light);
      g.addColorStop(0.62, light);
      g.addColorStop(1, dark);
      ctx.fillStyle = g;
      ctx.globalAlpha = 0.86 * clamp01(this.strength * 1.4);
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const u = lerp(uMin, 1, i / N);
        const x = (this.axisX(u) - ox) - this.radiusAt(u), y = y0 - u * H;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (let i = N; i >= 0; i--) {
        const u = lerp(uMin, 1, i / N);
        ctx.lineTo((this.axisX(u) - ox) + this.radiusAt(u), y0 - u * H);
      }
      ctx.closePath();
      ctx.fill();

      // rising spiral bands give the illusion of rotation
      ctx.strokeStyle = dark;
      ctx.lineCap = 'round';
      const bands = 11;
      for (let k = 0; k < bands; k++) {
        const u = frac(k / bands + this.spin * 0.045);
        if (u < uMin + 0.02) continue;
        const r = this.radiusAt(u);
        ctx.globalAlpha = 0.4 * this.strength * (1 - u * 0.5);
        ctx.lineWidth = 1 + 3.2 * u;
        ctx.beginPath();
        ctx.ellipse((this.axisX(u) - ox), y0 - u * H, r, r * 0.2 + 1, 0, 0.12, Math.PI - 0.12);
        ctx.stroke();
      }
      // light streak on the sun-ward side
      ctx.strokeStyle = cssA(pal.rgb.cloudLight, 0.16 * this.strength);
      ctx.lineWidth = 3;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const u = lerp(uMin, 1, i / N);
        const x = (this.axisX(u) - ox) - this.radiusAt(u) * 0.45, y = y0 - u * H;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      // collar where the funnel meets the cloud base
      ctx.fillStyle = dark;
      ctx.globalAlpha = 0.7 * this.strength;
      ctx.beginPath();
      ctx.ellipse((this.axisX(1) - ox), y0 - H + 4, this.radiusAt(1) * 1.5, 20, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;

      P.drawDebris(ctx, ox, true);
      if (this.grounded) this._drawSkirt(ctx, pal, ox, true);
    }

    /** Swirling dust at the touchdown point; half of the puffs pass behind the funnel. */
    _drawSkirt(ctx, pal, ox, front) {
      ctx.fillStyle = pal.css.dust;
      for (let k = 0; k < 9; k++) {
        const a = this.spin * 0.9 + (k / 9) * TAU;
        const isFront = Math.sin(a) > 0;
        if (isFront !== front) continue;
        const r = 14 + (k % 3) * 9;
        ctx.globalAlpha = 0.34 * this.strength;
        ctx.beginPath();
        ctx.arc(this.x - ox + Math.cos(a) * r * 1.5, this.y - 5 + Math.sin(a) * r * 0.26, 9 + (k % 4) * 3.4, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /** Debug overlay: chase line to the current target and the alarm radius. */
    drawDebug(ctx, ox) {
      if (!this.grounded) return;
      ctx.strokeStyle = 'rgba(255,90,60,0.9)';
      ctx.lineWidth = 1.2;
      if (this.target !== null) {
        ctx.beginPath();
        ctx.moveTo(this.x - ox, this.y);
        ctx.lineTo(this.target.x - ox, this.target.y - 12);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(this.target.x - ox, this.target.y - 12, 5, 0, TAU);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,200,60,0.55)';
      ctx.beginPath();
      ctx.ellipse(this.x - ox, this.y, Tornado.ALARM_RADIUS, Tornado.ALARM_RADIUS / DEPTH_WEIGHT, 0, 0, TAU);
      ctx.stroke();
    }
  }

  Tornado.MAX_SPEED = MAX_SPEED;
  Tornado.DEPTH_WEIGHT = DEPTH_WEIGHT;
  Tornado.ALARM_RADIUS = 190;   // animals closer than this (ground-plane distance) flee
  Tornado.SAFE_RADIUS = 300;    // … and calm down again beyond this
  S.Tornado = Tornado;
})(window.Savanna = window.Savanna || {});
