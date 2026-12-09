'use strict';
/* ==========================================================================
 * weather.js — WeatherManager (6 weather types, smooth level transitions,
 *              particle emitters, ground wetness / snow cover),
 *              LightningSystem (safe-zone strikes) and Tornado (chaser).
 * ========================================================================== */

const WEATHER_ORDER = ['sunny', 'rain', 'heavy', 'snow', 'thunder', 'tornado'];
/* overcast: how far the sky is pulled toward the weather's own colours
 * gloom:    darkness of the full-screen light overlay
 * rain/snow: particles emitted per second per 1000 world units of width      */
const WEATHER = {
  sunny:   { label: 'Sunny',        overcast: 0.00, gloom: 0.00, cloud: 0.0,  fog: 0.0,  rain: 0,    snow: 0,  wind: 14,
             sky: null, cloudCol: null, gloomCol: [14, 20, 40] },
  rain:    { label: 'Rain',         overcast: 0.72, gloom: 0.14, cloud: 0.72, fog: 0.15, rain: 360,  snow: 0,  wind: -45,
             sky: ['#5f7186', '#93a5b3', '#bcc8cc'], cloudCol: ['#aab4c0', '#77828f'], gloomCol: [14, 20, 40] },
  heavy:   { label: 'Heavy Rain',   overcast: 0.92, gloom: 0.26, cloud: 0.95, fog: 0.45, rain: 1050, snow: 0,  wind: -120,
             sky: ['#3f4c5c', '#677683', '#8f9ca3'], cloudCol: ['#7d8792', '#4f5965'], gloomCol: [12, 18, 36] },
  snow:    { label: 'Snow',         overcast: 0.86, gloom: 0.04, cloud: 0.85, fog: 0.5,  rain: 0,    snow: 95, wind: 22,
             sky: ['#93a3b6', '#c5d0db', '#e8eef3'], cloudCol: ['#e6ebf1', '#b3bfcc'], gloomCol: [30, 40, 70] },
  thunder: { label: 'Thunderstorm', overcast: 1.00, gloom: 0.38, cloud: 1.0,  fog: 0.3,  rain: 820,  snow: 0,  wind: -90, lightning: true,
             sky: ['#232a3d', '#3f485c', '#636d7d'], cloudCol: ['#59627a', '#2d3346'], gloomCol: [10, 12, 34] },
  tornado: { label: 'Tornado',      overcast: 0.95, gloom: 0.26, cloud: 1.0,  fog: 0.2,  rain: 70,   snow: 0,  wind: 150, tornado: true,
             sky: ['#414739', '#74775a', '#b5a873'], cloudCol: ['#6f7260', '#3d4136'], gloomCol: [30, 30, 12] },
};
for (const k in WEATHER) {
  const d = WEATHER[k];
  if (d.sky) d.sky = d.sky.map(hex);
  if (d.cloudCol) d.cloudCol = d.cloudCol.map(hex);
}

/* =============================== Lightning =============================== */
const BOLT_LIFE = 0.3;        // seconds a ground bolt stays visible
const SAFE_PAD = 16;          // clearance (world units) kept on both sides of every animal
const BOLT_CORRIDOR = 24;     // the impact point stays this far inside a safe gap
const MIN_GAP = BOLT_CORRIDOR * 2 + 12;
/* Farthest an animal can travel while a bolt is visible. Animal.integrate()
 * eases speed with v' = (target − v)·ACCEL and target ≤ vMax, therefore
 *   distance(T) ≤ v0·T + (vMax − v0)·(T − (1 − e^(−ACCEL·T)) / ACCEL)
 * K_ACC is the bracket — a strict upper bound, not a guess.                    */
const K_ACC = BOLT_LIFE - (1 - Math.exp(-ANIMAL_ACCEL * BOLT_LIFE)) / ANIMAL_ACCEL;

class LightningBolt {
  constructor() {
    this.pts = new Float32Array(48);            // main channel (x, y pairs) — reused
    this.n = 0;
    this.br = [new Float32Array(16), new Float32Array(16), new Float32Array(16)];
    this.brN = [0, 0, 0];
    this.life = 0; this.maxLife = BOLT_LIFE;
    this.minX = 0; this.maxX = 0; this.gx = 0; this.gy = 0;
    this.ground = true;
  }
}

class LightningSystem {
  constructor(particles) {
    this.particles = particles;
    this.pool = new ObjectPool(() => new LightningBolt(), 3, 6);
    this.active = [];
    this.timer = 2.5;
    this.flash = 0; this.shake = 0;
    this.strikes = 0; this.cloudFlashes = 0; this.hits = 0;   // hits must stay 0 forever
    this._iv = new Float32Array(4 * 40);      // forbidden intervals (start, end)
    this.ivN = 0;
    this._gaps = new Float32Array(2 * 42);    // safe gaps (start, end)
    this.gapN = 0;
    this._b = { l: 0, r: 0 };
    this.scorch = [];
    for (let i = 0; i < 4; i++) this.scorch.push({ x: 0, y: 0, life: 0 });
    this.scorchI = 0;
    this.reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * LIGHTNING SAFE-ZONE ALGORITHM  (1-D interval sweep, O(n log n), zero allocations)
   *
   * A bolt is a near-vertical channel from the cloud base to the ground, so on
   * screen it can only overlap an animal whose horizontal extent it crosses.
   * The problem is therefore solved on the X axis:
   *
   *  1. FORBIDDEN INTERVALS — every animal reports the live X extent it claims
   *     (tail tip … nose / trunk; a leopard in a tree claims trunk + limb).
   *     The interval is widened by SAFE_PAD on both sides and, on the side it
   *     walks toward, by the farthest it can possibly travel while the bolt is
   *     visible (v0·T + (vMax − v0)·K_ACC, see above). A ghost copy shifted by
   *     one wrap span covers an animal that leaves on the right and re-enters
   *     on the left during the flash.
   *  2. SORT + SWEEP — intervals are sorted by start; one left-to-right sweep
   *     with a running "covered up to" cursor yields the complement inside the
   *     visible range: the safe gaps. Gaps narrower than MIN_GAP are dropped.
   *  3. PICK — a gap is chosen with probability ∝ usable width, the impact X is
   *     uniform inside it (BOLT_CORRIDOR away from the gap edges).
   *  4. BUILD — every vertex of the channel and of its forks is clamped to the
   *     chosen gap, so the whole bolt lives inside a vertical safe strip.
   *  5. RE-VALIDATE — while a bolt is alive, each frame checks its [minX, maxX]
   *     strip against what every animal actually draws; a violation would cancel
   *     the bolt and be counted in `hits` (debug overlay) — it stays at 0.
   *  If no gap exists the storm discharges cloud-to-cloud, high above everything.
   */
  computeSafeGaps(animals, minX, maxX) {
    const iv = this._iv, b = this._b, span = World.span;
    let n = 0;
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      a.getBoundsX(b);
      const reach = a.vx * BOLT_LIFE + (a.vMax - a.vx) * K_ACC;
      const l = b.l - SAFE_PAD, r = b.r + SAFE_PAD + reach;
      iv[n++] = l; iv[n++] = r;
      iv[n++] = l - span; iv[n++] = r - span;          // wrap-around ghost
    }
    // insertion sort of (start, end) pairs by start — n is tiny
    for (let i = 2; i < n; i += 2) {
      const s = iv[i], e = iv[i + 1];
      let j = i - 2;
      while (j >= 0 && iv[j] > s) { iv[j + 2] = iv[j]; iv[j + 3] = iv[j + 1]; j -= 2; }
      iv[j + 2] = s; iv[j + 3] = e;
    }
    // sweep: everything left of `cursor` is already known to be covered or emitted
    const gaps = this._gaps;
    let g = 0, cursor = minX;
    for (let i = 0; i < n && cursor < maxX; i += 2) {
      const s = iv[i], e = iv[i + 1];
      if (e <= cursor) continue;
      if (s > cursor) {
        const ge = Math.min(s, maxX);
        if (ge - cursor >= MIN_GAP) { gaps[g++] = cursor; gaps[g++] = ge; }
      }
      if (e > cursor) cursor = e;
    }
    if (maxX - cursor >= MIN_GAP) { gaps[g++] = cursor; gaps[g++] = maxX; }
    this.ivN = n; this.gapN = g;
    return g;
  }

  _strike(env) {
    const animals = env.wildlife.all;
    const cam = World.camX;
    const g = this.computeSafeGaps(animals, cam + 24, World.VW + cam - 24);
    if (g === 0 || Math.random() < 0.15) { this._cloudBolt(); return; }
    const gaps = this._gaps;
    let total = 0;
    for (let i = 0; i < g; i += 2) total += gaps[i + 1] - gaps[i] - 2 * BOLT_CORRIDOR;
    let r = Math.random() * total, gi = 0;
    for (let i = 0; i < g; i += 2) {
      const w = gaps[i + 1] - gaps[i] - 2 * BOLT_CORRIDOR;
      gi = i;
      if (r <= w) break;
      r -= w;
    }
    const L = gaps[gi], R = gaps[gi + 1];
    const bolt = this.pool.acquire();
    if (!bolt) return;
    const gx = rand(L + BOLT_CORRIDOR, R - BOLT_CORRIDOR);
    const gy = rand(World.laneTop, World.laneBottom + 12);
    this._build(bolt, gx, gy, L + 3, R - 3);
    this.active.push(bolt);
    this.strikes++;
    this.flash = 1; this.shake = this.reduced ? 0 : 1;

    // impact effects stay inside the corridor as well
    const P = this.particles;
    P.emitSparks(gx, gy, 14, 55);
    P.emitDust(gx, gy - 4, 0, -14, 12, 0.7, 1, 0.5);
    if (env.scenery.waterAt(gx, gy)) { P.emitRipple(gx, gy, 60, 0.8); P.emitRipple(gx, gy, 34, 1.0); }
    const sc = this.scorch[this.scorchI++ % this.scorch.length];
    sc.x = gx; sc.y = gy; sc.life = 7;
    // everybody jumps — the closer, the harder
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      a.startle = Math.max(a.startle, 0.5 + 1.2 * (1 - smoothstep(120, 600, Math.abs(a.x - gx))));
    }
  }

  /** Jagged channel + forks, all vertices clamped to the safe strip [L, R]. */
  _build(bolt, gx, gy, L, R) {
    const p = bolt.pts, n = 20;
    const top = rand(6, Math.max(20, World.horizonY * 0.16));
    const xTop = clamp(gx + rand(-150, 150), L, R);
    let minX = gx, maxX = gx;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      let x = lerp(xTop, gx, t);
      if (i > 0 && i < n - 1) x += rand(-1, 1) * lerp(24, 9, t);
      x = clamp(x, L, R);
      if (i === n - 1) x = gx;
      p[i * 2] = x;
      p[i * 2 + 1] = lerp(top, gy, Math.pow(t, 0.92)) + (i > 0 && i < n - 1 ? rand(-5, 5) : 0);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    bolt.n = n;
    for (let b = 0; b < 3; b++) {
      const q = bolt.br[b];
      if (Math.random() < 0.25) { bolt.brN[b] = 0; continue; }
      const k = 3 + Math.floor(Math.random() * 9);
      const dir = Math.random() < 0.5 ? -1 : 1;
      let x = p[k * 2], y = p[k * 2 + 1], m = 0;
      const len = 4 + Math.floor(Math.random() * 4);
      q[0] = x; q[1] = y; m = 1;
      for (let i = 1; i < len; i++) {
        x = clamp(x + dir * rand(8, 26), L, R);
        y += rand(14, 34);
        if (y > gy - 12) break;
        q[m * 2] = x; q[m * 2 + 1] = y; m++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      bolt.brN[b] = m;
    }
    bolt.minX = minX; bolt.maxX = maxX; bolt.gx = gx; bolt.gy = gy;
    bolt.ground = true; bolt.life = bolt.maxLife = BOLT_LIFE;
  }

  /** Intra-cloud discharge: stays in the top of the sky, far above any animal or tree. */
  _cloudBolt() {
    const bolt = this.pool.acquire();
    if (!bolt) return;
    const p = bolt.pts, n = 12;
    const ceil = Math.max(40, World.horizonY - 190);
    let x = rand(60, World.VW - 60), y = rand(16, ceil * 0.7);
    const dir = x > World.VW / 2 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      p[i * 2] = x; p[i * 2 + 1] = y;
      x += dir * rand(14, 34);
      y = clamp(y + rand(-13, 15), 8, ceil);
    }
    bolt.n = n; bolt.brN[0] = bolt.brN[1] = bolt.brN[2] = 0;
    bolt.ground = false; bolt.life = bolt.maxLife = 0.22;
    bolt.minX = bolt.maxX = 0; bolt.gx = p[0]; bolt.gy = p[1];
    this.active.push(bolt);
    this.cloudFlashes++;
    this.flash = Math.max(this.flash, 0.55);
  }

  /** Recycle every live bolt (weather switched away from the storm). */
  cancel() {
    while (this.active.length) this.pool.release(this.active.pop());
  }

  update(dt, enabled, env, intervalMul) {
    this.flash = Math.max(0, this.flash - dt * (this.flash > 0.5 ? 5 : 2.4));
    this.shake = Math.max(0, this.shake - dt * 5);
    for (let i = 0; i < this.scorch.length; i++) if (this.scorch[i].life > 0) this.scorch[i].life -= dt;

    if (enabled) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this._strike(env);
        this.timer = rand(2.2, 5.2) * intervalMul;
      }
    }

    const animals = env.wildlife.all, b = this._b;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const bolt = this.active[i];
      const before = bolt.life;
      bolt.life -= dt;
      // return-stroke flicker re-lights the scene once
      if (bolt.ground && before > BOLT_LIFE * 0.6 && bolt.life <= BOLT_LIFE * 0.6) this.flash = Math.max(this.flash, 0.7);
      let dead = bolt.life <= 0;
      if (!dead && bolt.ground) {
        // step 5: re-validate against the animals' real drawn extents
        for (let j = 0; j < animals.length; j++) {
          animals[j].getDrawnX(b);
          if (b.r > bolt.minX && b.l < bolt.maxX) { this.hits++; dead = true; break; }
        }
      }
      if (dead) {
        const last = this.active.pop();
        if (i < this.active.length) this.active[i] = last;
        this.pool.release(bolt);
      }
    }
  }

  /** Scorch marks left on the ground (drawn under the animals). */
  drawGround(ctx) {
    for (let i = 0; i < this.scorch.length; i++) {
      const s = this.scorch[i];
      if (s.life <= 0) continue;
      const a = Math.min(1, s.life / 3);
      ctx.fillStyle = 'rgba(30,22,16,' + (0.42 * a).toFixed(3) + ')';
      ctx.beginPath(); ctx.ellipse(s.x, s.y, 20, 5, 0, 0, TAU); ctx.fill();
      if (s.life > 5.6) {
        ctx.fillStyle = 'rgba(255,190,90,' + ((s.life - 5.6) * 0.5).toFixed(3) + ')';
        ctx.beginPath(); ctx.ellipse(s.x, s.y, 9, 2.6, 0, 0, TAU); ctx.fill();
      }
    }
  }

  _path(ctx, p, n) {
    ctx.moveTo(p[0], p[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(p[i * 2], p[i * 2 + 1]);
  }

  draw(ctx) {
    if (!this.active.length) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const px = World.px;
    for (let i = 0; i < this.active.length; i++) {
      const bolt = this.active[i];
      const k = bolt.life / bolt.maxLife;                 // 1 → 0
      // bright → dip → return stroke → fade
      let a = k > 0.8 ? 1 : k > 0.62 ? 0.35 : k > 0.42 ? 1 : k / 0.42;
      if (this.reduced) a = Math.min(1, k * 1.5);
      const w = bolt.ground ? 1 : 0.6;
      if (bolt.ground) {                                   // glow where it meets the ground
        ctx.fillStyle = 'rgba(214,224,255,' + (0.5 * a).toFixed(3) + ')';
        ctx.beginPath(); ctx.ellipse(bolt.gx, bolt.gy, 22, 6, 0, 0, TAU); ctx.fill();
      }
      ctx.beginPath();
      this._path(ctx, bolt.pts, bolt.n);
      for (let b = 0; b < 3; b++) if (bolt.brN[b] > 1) this._path(ctx, bolt.br[b], bolt.brN[b]);
      ctx.strokeStyle = 'rgba(170,180,255,' + (0.2 * a).toFixed(3) + ')';
      ctx.lineWidth = Math.max(11, px * 5) * w; ctx.stroke();
      ctx.strokeStyle = 'rgba(205,215,255,' + (0.5 * a).toFixed(3) + ')';
      ctx.lineWidth = Math.max(4.6, px * 2.4) * w; ctx.stroke();
      ctx.beginPath();
      this._path(ctx, bolt.pts, bolt.n);
      ctx.strokeStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')';
      ctx.lineWidth = Math.max(2.2, px * 1.2) * w; ctx.stroke();
    }
  }

  /** Debug view of the planner: red = forbidden, green = safe gaps. */
  drawDebug(ctx, env) {
    const cam = World.camX;
    this.computeSafeGaps(env.wildlife.all, cam + 24, World.VW + cam - 24);
    const y = World.laneTop, h = World.laneBottom - World.laneTop + 10;
    ctx.fillStyle = 'rgba(255,60,60,0.16)';
    for (let i = 0; i < this.ivN; i += 2) ctx.fillRect(this._iv[i], y, this._iv[i + 1] - this._iv[i], h);
    ctx.fillStyle = 'rgba(70,255,140,0.2)';
    for (let i = 0; i < this.gapN; i += 2) ctx.fillRect(this._gaps[i], y - 8, this._gaps[i + 1] - this._gaps[i], h + 16);
  }
}

/* ================================ Tornado ================================ */
const TORNADO_SPEED = 40;     // absolute cap (world units / s)
const TORNADO_STANDOFF = 96;  // closest approach to an animal (depth-weighted world units)

class Tornado {
  constructor(particles) {
    this.particles = particles;
    this.active = false; this.wanted = false;
    this.strength = 0;                         // 0..1 — funnel descends / retracts with it
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.height = 300; this.lean = 0; this.t = 0;
    this.target = null; this.targetDist = 0;
    this.sortY = 0;
  }

  /** Touch down as far from every animal as possible. */
  start(animals) {
    this.wanted = true;
    if (this.active) return;
    this.active = true;
    let bestX = World.VW * 0.5, bestD = -1;
    for (let i = 1; i <= 7; i++) {
      const cx = World.VW * i / 8;
      let d = Infinity;
      for (let j = 0; j < animals.length; j++) d = Math.min(d, Math.abs(animals[j].x - cx));
      if (d > bestD) { bestD = d; bestX = cx; }
    }
    this.x = bestX; this.y = World.laneY(0.55);
    this.vx = this.vy = 0; this.lean = 0; this.strength = 0; this.target = null;
  }
  stop() { this.wanted = false; }

  radiusAt(h) {
    const u = clamp(h / this.height, 0, 1);
    return (12 + 104 * Math.pow(u, 1.8)) * (0.4 + 0.6 * this.strength);
  }
  axisAt(h) {
    const u = clamp(h / this.height, 0, 1);
    return this.x + Math.sin(u * 5 + this.t * 2.4) * (3 + 20 * u) - this.lean * u * u;
  }

  update(dt, animals) {
    if (!this.active) return;
    this.strength = approach(this.strength, this.wanted ? 1 : 0, dt / (this.wanted ? 2.2 : 1.4));
    if (!this.wanted && this.strength <= 0) { this.active = false; this.target = null; return; }
    this.t += dt;
    this.height = Math.min(540, this.y + 40);          // reaches up into (or past) the cloud deck

    /* TORNADO CHASE
     * 1. Target selection: nearest on-screen animal on the ground plane. Depth (Y)
     *    is weighted ×2.2 because lanes are visually compressed by perspective.
     *    Hysteresis: the current target is kept unless another animal is at least
     *    20 % closer — prevents flip-flopping between two equidistant animals.
     * 2. Pursuit: desired velocity points straight at the target; its magnitude is
     *    capped at min(TORNADO_SPEED, 70 % of the target's own top speed), so the
     *    funnel is always slower than whatever it is hunting.
     * 3. Inertia: velocity eases toward the desired one (rate 0.9/s) — the heavy
     *    funnel swings wide when the prey changes, plus a slow sideways wobble.
     * 4. The top of the funnel lags behind the base (lean ∝ velocity).
     * 5. Standoff (below): it can get close, but is never allowed onto an animal.
     * Animals notice it (Animal.senseThreats): they speed up, side-step in depth,
     * wake up and climb down — so the chase is visible but never succeeds.       */
    let best = null, bestD = Infinity, curD = Infinity;
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      if (a.x < -30 || a.x > World.VW + 30) continue;
      const d = Math.hypot(a.x - this.x, (a.y - this.y) * 2.2);
      if (a === this.target) curD = d;
      if (d < bestD) { bestD = d; best = a; }
    }
    if (this.target && curD < Infinity && best !== this.target && bestD > curD * 0.8) { best = this.target; bestD = curD; }
    this.target = best; this.targetDist = best ? bestD : 0;

    let desX = 0, desY = 0;
    if (best) {
      const dx = best.x - this.x, dy = best.y - this.y;
      const d = Math.hypot(dx, dy) || 1;
      const maxV = Math.min(TORNADO_SPEED, best.vMax * 0.7) * this.strength;
      desX = dx / d * maxV;
      desY = dy / d * maxV * 0.3;                    // changes lane only sluggishly
    }
    this.vx = damp(this.vx, desX, 0.9, dt);
    this.vy = damp(this.vy, desY, 0.9, dt);
    this.x += (this.vx + Math.sin(this.t * 1.3) * 9 * this.strength) * dt;
    this.y += this.vy * dt;
    // 5. Standoff: the funnel may loom right next to an animal but never sits on top
    //    of one — inside TORNADO_STANDOFF it is shouldered aside (rate-limited, no jumps).
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      const sx = this.x - a.x, sy = (this.y - a.y) * 2.2;
      const d = Math.hypot(sx, sy);
      if (d < TORNADO_STANDOFF) {
        const push = Math.min(TORNADO_STANDOFF - d, 240 * dt);
        if (d > 0.01) { this.x += sx / d * push; this.y += sy / d * push / 2.2; }
        else this.x -= push;
      }
    }
    this.x = clamp(this.x, 70, World.VW - 70);
    this.y = clamp(this.y, World.laneY(0.2), World.laneY(0.95));
    this.lean = damp(this.lean, this.vx * 1.3, 1.5, dt);
    this.sortY = this.y;

    // secondary effect: rip dust, grass and debris off the ground and spin it up the funnel
    if (this.strength > 0.3) {
      const P = this.particles, q = this.strength;
      let n = Math.random() < dt * 70 * q ? 1 : 0;
      if (Math.random() < dt * 20 * q) n++;
      for (let i = 0; i < n; i++) {
        const p = P.spawn(PK.DEBRIS);
        if (!p) break;
        p.mode = 1; p.ang = rand(0, TAU); p.rad = rand(0.7, 1.25); p.rm = rand(2.2, 6);
        p.h = rand(0, 12); p.w = rand(4.5, 8); p.climb = rand(45, 125);
        p.z = rand(0.5, 0.96); p.tone = Math.floor(Math.random() * 4);
        p.size = rand(2, 5.5); p.vr = rand(-9, 9); p.life = 99;
        p.x = this.x; p.y = this.y;
      }
      if (Math.random() < dt * 16 * q) {
        P.emitDust(this.x + rand(-40, 40), this.y - rand(0, 14), rand(-60, 60), -rand(5, 30), rand(10, 20), rand(0.8, 1.5), Math.random() < 0.5 ? 0 : 2, 0.24);
      }
    }
  }

  draw(ctx, env) {
    const st = this.strength;
    if (!this.active || st <= 0.01) return;
    const Ht = this.height, N = 22;
    const h0 = Ht * (1 - smoothstep(0, 0.75, st));        // funnel grows down from the cloud
    const P = env.particles;
    P.drawDebris(ctx, true, false);                        // debris on the far side
    const a = Math.min(1, st * 1.6);
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const h = lerp(h0, Ht, i / N);
      const x = this.axisAt(h) - this.radiusAt(h), y = this.y - h;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    for (let i = N; i >= 0; i--) {
      const h = lerp(h0, Ht, i / N);
      ctx.lineTo(this.axisAt(h) + this.radiusAt(h), this.y - h);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(72,66,60,' + (0.8 * a).toFixed(3) + ')';
    ctx.fill();
    const topY = this.y - Ht;
    if (topY > -20) {                                      // tall (portrait) skies: a wall cloud caps the funnel
      const tx = this.axisAt(Ht), tr = this.radiusAt(Ht);
      ctx.fillStyle = rgbaStr(env.palette.c.cloudShade, a);
      ctx.beginPath();
      for (let i = -3; i <= 3; i++) {
        const r = tr * (0.44 - Math.abs(i) * 0.04);
        ctx.moveTo(tx + i * tr * 0.42 + r, topY - r * 0.3);
        ctx.arc(tx + i * tr * 0.42, topY - r * 0.3, r, 0, TAU);
      }
      ctx.fill();
    }
    ctx.beginPath();                                       // lit flank
    for (let i = 0; i <= N; i++) {
      const h = lerp(h0, Ht, i / N);
      const x = this.axisAt(h) - this.radiusAt(h) * 0.72, y = this.y - h;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    for (let i = N; i >= 0; i--) {
      const h = lerp(h0, Ht, i / N);
      ctx.lineTo(this.axisAt(h) - this.radiusAt(h) * 0.12, this.y - h);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(168,156,138,' + (0.26 * a).toFixed(3) + ')';
    ctx.fill();
    // rising, sliding streaks on the near side suggest rotation
    ctx.lineCap = 'round';
    for (let k = 0; k < 16; k++) {
      const u = (k / 16 + this.t * 0.1) % 1;
      const h = h0 + u * (Ht - h0);
      const r = this.radiusAt(h), cx = this.axisAt(h);
      const a0 = ((this.t * 0.55 + k * 0.37) % 1) * (Math.PI - 1.1);
      ctx.strokeStyle = k % 2 ? 'rgba(214,200,176,' + (0.34 * a).toFixed(3) + ')' : 'rgba(34,30,28,' + (0.3 * a).toFixed(3) + ')';
      ctx.lineWidth = 1.6 + r * 0.035;
      ctx.beginPath();
      ctx.ellipse(cx, this.y - h, r * 0.98, Math.max(1, r * 0.22), 0, a0, a0 + 1.1);
      ctx.stroke();
    }
    if (h0 < 6) {                                          // dust skirt at the touchdown point
      ctx.fillStyle = 'rgba(128,112,90,' + (0.4 * a).toFixed(3) + ')';
      ctx.beginPath(); ctx.ellipse(this.x, this.y, 52 * st, 10 * st, 0, 0, TAU); ctx.fill();
    }
    P.drawDebris(ctx, true, true);                         // debris on the near side
  }
}

/* ============================= WeatherManager ============================= */
class WeatherManager {
  constructor(env) {
    this.env = env;
    this.particles = env.particles;
    this.season = env.season;
    this.type = 'sunny';
    this.levels = { overcast: 0, gloom: 0, cloud: 0.2, fog: 0, rain: 0, snow: 0, wind: 14 };
    this.wind = 14;
    this.sky = { top: [95, 113, 134], mid: [147, 165, 179], bot: [188, 200, 204] };
    this.cloudCol = { light: [170, 180, 192], shade: [119, 130, 143] };
    this.gloomCol = [14, 20, 40];
    this.ground = { wetness: 0, snow: 0 };        // secondary effects: puddles / snow cover
    this.lightning = new LightningSystem(this.particles);
    this.tornado = new Tornado(this.particles);
    this._rainAcc = 0; this._snowAcc = 0; this._leafAcc = 0; this._moteAcc = 0;
    this.onChange = null; this.onNotice = null;
    this._snapSky = true;
  }

  /** Snow only exists as a rare dry-season cold snap — never in the warm, humid wet season. */
  isAvailable(type) { return !(type === 'snow' && this.season.current === 'wet'); }

  /**
   * Switch the main weather. Animals are never touched. Emitters of effects the
   * new weather does not use stop at once and their live particles are retired
   * (short fade → back to the pool); sky, light, wind and fog cross-fade.
   */
  set(type) {
    const def = WEATHER[type];
    if (!def) return false;
    if (!this.isAvailable(type)) {
      if (this.onNotice) this.onNotice('Snow: Dry Season only — switch season first');
      return false;
    }
    if (type === this.type) return true;
    const P = this.particles;
    if (this.levels.overcast < 0.05) this._snapSky = true;       // nothing visible to fade from
    this.type = type;
    if (def.rain === 0) { this.levels.rain = 0; P.retire(PK.RAIN, 0.45); P.retire(PK.SPLASH, 0.3); }
    if (def.snow === 0) { this.levels.snow = 0; P.retire(PK.SNOW, 0.7); }
    if (def.tornado) this.tornado.start(this.env.wildlife.all);
    else { this.tornado.stop(); P.retire(PK.DEBRIS, 1.4); }
    if (!def.lightning) this.lightning.cancel();
    else this.lightning.timer = 1.4;
    if (def.overcast > 0.3) P.retire(PK.MOTE, 0.6);
    if (def.snow > 0) this._prefillSnow();
    if (this.onChange) this.onChange(type);
    return true;
  }

  /** Called when the season flips: make sure the current weather is still allowed. */
  onSeasonChange() {
    if (!this.isAvailable(this.type)) {
      this.set('rain');
      if (this.onNotice) this.onNotice('Wet Season — the snow turns to rain');
    }
  }

  _spawnRain(heavy) {
    const p = this.particles.spawn(PK.RAIN);
    if (!p) return false;
    const z = Math.random();
    p.z = z;
    p.vy = lerp(640, 1080, z) * (1 + heavy * 0.1);
    p.vx = this.wind * lerp(0.9, 1.5, z);
    p.gy = lerp(World.horizonY + 4, World.VH + 30, z * 0.6 + z * z * 0.4);
    p.y = -20 - Math.random() * 70;
    const T = (p.gy - p.y) / p.vy;
    p.x = rand(-90, World.VW + 90) - p.vx * T;            // aim so that it LANDS inside the view
    p.size = lerp(9, 24, z) * (1 + heavy * 0.4);
    p.life = p.maxLife = T + 0.2;
    return true;
  }

  _spawnSnow(prefill) {
    const p = this.particles.spawn(PK.SNOW);
    if (!p) return false;
    const z = Math.random();
    p.z = z;
    p.size = lerp(1.3, 3.7, z);
    p.vy = lerp(38, 96, z);
    p.gy = lerp(World.horizonY + 4, World.VH + 30, z * 0.6 + z * z * 0.4);
    p.x = rand(-220, World.VW + 220);
    p.y = prefill ? rand(-20, p.gy * 0.8) : -10 - Math.random() * 30;
    p.seed = Math.random() * 50;
    p.life = p.maxLife = 60;
    return true;
  }
  _prefillSnow() {
    const n = Math.round(160 * (World.VW + 440) / 1500 * this.env.quality);
    for (let i = 0; i < n; i++) if (!this._spawnSnow(true)) break;
  }

  update(dt, env) {
    const def = WEATHER[this.type], L = this.levels, b = this.season.blend, q = env.quality;
    const time = env.time;

    // ---- smooth transition of every continuous level
    L.overcast = damp(L.overcast, def.overcast, 1.1, dt);
    L.gloom = damp(L.gloom, def.gloom, 1.1, dt);
    L.fog = damp(L.fog, def.fog, 0.9, dt);
    L.cloud = damp(L.cloud, Math.max(def.cloud, lerp(0.2, 0.44, b)), 0.8, dt);   // wet season = cloudier
    L.wind = damp(L.wind, def.wind, 0.8, dt);
    // season scales intensity: light dry-season showers & flurries, generous wet-season rain
    L.rain = damp(L.rain, def.rain * lerp(0.7, 1.15, b), 1.5, dt);
    L.snow = damp(L.snow, def.snow * lerp(0.62, 1, b), 1.2, dt);
    this.wind = L.wind * (1 + 0.22 * Math.sin(time * 0.6) + 0.12 * Math.sin(time * 1.7 + 1));
    if (def.sky) {
      const k = this._snapSky ? 1 : 1 - Math.exp(-1.3 * dt);
      this._snapSky = false;
      mix3(this.sky.top, this.sky.top, def.sky[0], k);
      mix3(this.sky.mid, this.sky.mid, def.sky[1], k);
      mix3(this.sky.bot, this.sky.bot, def.sky[2], k);
      mix3(this.cloudCol.light, this.cloudCol.light, def.cloudCol[0], k);
      mix3(this.cloudCol.shade, this.cloudCol.shade, def.cloudCol[1], k);
      mix3(this.gloomCol, this.gloomCol, def.gloomCol, k);
    }

    // ---- emitters (rates scale with view width and adaptive quality; bursts are capped)
    const widthK = (World.VW + 180) / 1000;
    if (L.rain > 1) {
      this._rainAcc += L.rain * widthK * q * dt;
      let n = Math.min(90, this._rainAcc | 0);
      this._rainAcc -= this._rainAcc | 0;
      const heavy = clamp((L.rain - 400) / 600, 0, 1);
      while (n-- > 0) if (!this._spawnRain(heavy)) break;
    }
    if (L.snow > 1) {
      this._snowAcc += L.snow * (World.VW + 440) / 1000 * q * dt;
      let n = Math.min(30, this._snowAcc | 0);
      this._snowAcc -= this._snowAcc | 0;
      while (n-- > 0) if (!this._spawnSnow(false)) break;
    }
    // pollen motes drifting in the sunlight
    if (L.overcast < 0.3) {
      this._moteAcc += dt * 7 * q;
      if (this._moteAcc >= 1) {
        this._moteAcc = 0;
        const p = this.particles.spawn(PK.MOTE);
        if (p) {
          p.x = rand(0, World.VW); p.y = rand(World.horizonY - 60, World.VH - 30);
          p.size = rand(0.8, 1.8); p.seed = Math.random() * 40; p.life = p.maxLife = rand(5, 9);
        }
      }
    }
    // leaves torn loose by strong wind
    const gust = Math.abs(this.wind);
    if (gust > 55) {
      this._leafAcc += dt * (gust - 55) * 0.07 * q;
      if (this._leafAcc >= 1) {
        this._leafAcc = 0;
        const p = this.particles.spawn(PK.LEAF);
        if (p) {
          const trees = env.scenery.trees, tr = trees[(Math.random() * trees.length) | 0];
          if (Math.random() < 0.6) { p.x = tr.x + rand(-90, 90) * tr.s; p.y = tr.y - rand(140, 180) * tr.s; }
          else { p.x = this.wind > 0 ? -30 : World.VW + 30; p.y = rand(World.horizonY - 40, World.laneBottom - 40); }
          p.vx = this.wind * 0.5; p.vy = 10;
          p.size = rand(2.5, 4.5); p.rot = rand(0, TAU); p.vr = rand(-7, 7);
          p.tone = b > 0.5 ? (Math.random() < 0.75 ? 0 : 1) : (Math.random() < 0.6 ? 1 : 2);
          p.seed = Math.random() * 30; p.gy = World.laneBottom + 30; p.life = p.maxLife = rand(4, 8);
        }
      }
    }

    // ---- secondary ground effects
    const G = this.ground;
    if (L.rain > 20) G.wetness = Math.min(1, G.wetness + L.rain / 1000 * 0.115 * dt);
    else G.wetness = Math.max(0, G.wetness - (0.012 + 0.03 * (1 - b) * (1 - L.overcast)) * dt);   // dries faster in the dry season sun
    if (L.snow > 15) G.snow = Math.min(1, G.snow + L.snow / 90 * 0.055 * dt);
    else G.snow = Math.max(0, G.snow - (0.045 + L.rain / 1000 * 0.2 + 0.05 * (1 - L.overcast)) * dt);

    this.tornado.update(dt, env.wildlife.all);
    this.lightning.update(dt, !!def.lightning, env, lerp(1.25, 0.8, b));
  }
}
