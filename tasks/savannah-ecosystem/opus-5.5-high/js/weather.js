/* =====================================================================
 * weather.js — WeatherManager, PuddleSystem, LightningSystem, Tornado.
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;
  const U = SV.util;
  const PT = SV.PT;
  const TAU = U.TAU;

  /* Weather catalogue. `seasons` = availability (see README):
   *  - Snow only occurs in the (cold-night, high-altitude) DRY season.
   *  - Heavy Rain only occurs in the WET season (long rains). */
  const WEATHERS = {
    sunny:   { id: 'sunny',   label: 'Sunny',        icon: '☀️', overcast: '#ffffff', amt: 0,    dark: 0,    cloud: 0.28, wind: 0.12, sun: 1,    groundDark: 0,    seasons: ['dry', 'wet'] },
    rain:    { id: 'rain',    label: 'Rain',         icon: '🌦️', overcast: '#8d97a5', amt: 0.55, dark: 0.1,  cloud: 0.8,  wind: 0.3,  sun: 0.25, groundDark: 0.12, seasons: ['dry', 'wet'] },
    heavy:   { id: 'heavy',   label: 'Heavy Rain',   icon: '🌧️', overcast: '#5d6672', amt: 0.8,  dark: 0.24, cloud: 1,    wind: 0.75, sun: 0,    groundDark: 0.24, seasons: ['wet'] },
    snow:    { id: 'snow',    label: 'Snow',         icon: '❄️', overcast: '#d2dae3', amt: 0.7,  dark: 0.03, cloud: 0.9,  wind: 0.2,  sun: 0.3,  groundDark: 0,    seasons: ['dry'] },
    thunder: { id: 'thunder', label: 'Thunderstorm', icon: '⛈️', overcast: '#3a4052', amt: 0.88, dark: 0.38, cloud: 1,    wind: 0.9,  sun: 0,    groundDark: 0.26, seasons: ['dry', 'wet'] },
    tornado: { id: 'tornado', label: 'Tornado',      icon: '🌪️', overcast: '#6c7655', amt: 0.78, dark: 0.26, cloud: 1,    wind: 1.1,  sun: 0.05, groundDark: 0.14, seasons: ['dry', 'wet'] },
  };
  const ORDER = ['sunny', 'rain', 'heavy', 'snow', 'thunder', 'tornado'];
  for (const id of ORDER) WEATHERS[id].rgb = U.hexToRgb(WEATHERS[id].overcast);

  /* ================================================================
   * PuddleSystem — secondary rain effect. Puddles are pooled objects
   * that grow while it rains and evaporate afterwards (faster in the
   * dry season / sun). Rain drops landing inside one spawn ripples.
   * ================================================================ */
  class PuddleSystem {
    constructor() {
      this.MAX = 18;
      this.pool = new SV.ObjectPool({
        name: 'puddles',
        create: () => ({ fx: 0, d: 0, x: 0, y: 0, maxR: 0, level: 0, rx: 0, ry: 0 }),
        initial: this.MAX, max: this.MAX,
      });
      this.active = [];
      this.acc = 0;
    }
    update(dt, world, rainAmt, evap) {
      if (rainAmt > 0.15) {
        this.acc += dt * rainAmt * 0.9;
        while (this.acc >= 1) { this.acc -= 1; this._spawn(world); }
      }
      const ds = world.unit;
      for (let i = this.active.length - 1; i >= 0; i--) {
        const p = this.active[i];
        p.level += (rainAmt * 0.12 - evap * (1 - rainAmt)) * dt;
        if (p.level > 1) p.level = 1;
        if (p.level <= 0) {
          const last = this.active.pop();
          if (i < this.active.length) this.active[i] = last;
          this.pool.release(p);
          continue;
        }
        p.x = p.fx * world.W;
        p.y = world.groundYAt(p.d);
        p.rx = p.maxR * ds * world.depthScale(p.d) * Math.sqrt(p.level);
        p.ry = p.rx * 0.27;
      }
    }
    _spawn(world) {
      if (this.active.length >= this.MAX) return;
      const p = this.pool.acquire();
      if (!p) return;
      const pond = world.pond;
      for (let tries = 0; tries < 6; tries++) {
        p.fx = U.rand(0.04, 0.96);
        p.d = U.rand(0.04, 1);
        const x = p.fx * world.W, y = world.groundYAt(p.d);
        if (Math.abs(x - pond.x) > pond.rx * 1.4 || Math.abs(y - pond.y) > pond.ry * 2.5) break;
      }
      p.maxR = U.rand(16, 46);
      p.level = 0.02;
      this.active.push(p);
    }
    hit(x, y) {
      for (let i = 0; i < this.active.length; i++) {
        const p = this.active[i];
        if (p.rx < 2) continue;
        const dx = (x - p.x) / p.rx, dy = (y - p.y) / p.ry;
        if (dx * dx + dy * dy < 1) return p;
      }
      return null;
    }
    /** Drain puddles under the tornado (water is sucked up). */
    drainNear(x, y, r, dt) {
      for (let i = 0; i < this.active.length; i++) {
        const p = this.active[i];
        if (Math.abs(p.x - x) < r && Math.abs(p.y - y) < r * 0.5) p.level -= dt * 0.25;
      }
    }
    draw(ctx, pal) {
      for (let i = 0; i < this.active.length; i++) {
        const p = this.active[i];
        if (p.rx < 1) continue;
        ctx.globalAlpha = Math.min(1, p.level * 2.2) * 0.55;
        ctx.fillStyle = pal.s.mud;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + p.ry * 0.12, p.rx * 1.12, p.ry * 1.2, 0, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = Math.min(1, p.level * 2.5) * 0.85;
        ctx.fillStyle = pal.s.reflect;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = pal.s.waterHi;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.rx * 0.8, p.ry * 0.6, 0, Math.PI * 1.1, Math.PI * 1.7);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ================================================================
   * LightningSystem
   *
   * LIGHTNING SAFE-ZONE ALGORITHM (lightning must NEVER hit an animal)
   *  1. Forbidden intervals: for every animal take its live horizontal
   *     bounding box [x0, x1] (including leopards up in trees) and
   *     inflate it by
   *       - SAFE_MARGIN  (glow width + clearance), and
   *       - motion prediction: |velocity| * BOLT_LIFE in the direction
   *         of travel, so an animal cannot walk INTO the bolt while it
   *         is still visible.
   *     A bolt runs from the cloud base to the ground, so a vertical
   *     column is the conservative hit-volume (height is ignored).
   *  2. Sort intervals by left edge (insertion sort, tiny n) and merge
   *     overlaps → union of forbidden zones.
   *  3. Complement of the union inside the visible strike range gives the
   *     list of SAFE GAPS. Gaps narrower than MIN_GAP are discarded.
   *  4. Choose a gap at random weighted by width and a strike x inside it.
   *  5. The bolt is generated by recursive midpoint displacement and every
   *     generated vertex (main channel + branches) is CLAMPED into the
   *     chosen gap, so the jagged path can never leave the safe column.
   *  6. Fail-safe: while a bolt is alive, every frame re-checks the real
   *     (un-inflated) animal boxes against the bolt's x-extent and kills
   *     the bolt instantly on any overlap. If no safe gap exists the
   *     strike is deferred.
   * ================================================================ */
  class LightningSystem {
    constructor(ps) {
      this.ps = ps;
      this.BOLT_LIFE = 0.42;
      this.pool = new SV.ObjectPool({
        name: 'bolts',
        create: () => ({ pts: [], br: [[], [], []], brCount: 0, life: 0, maxLife: 0, minX: 0, maxX: 0, x: 0, gy: 0, w: 1 }),
        initial: 4, max: 6,
      });
      this.bolts = [];
      this.timer = 1.2;
      this.flash = 0;
      this.strikes = 0;
      this.aborted = 0;
      this.deferred = 0;
      const mk = (n) => { const a = []; for (let i = 0; i < n; i++) a.push({ l: 0, r: 0 }); return a; };
      this.iv = mk(40); this.merged = mk(40); this.gaps = mk(41);
      this.nI = 0; this.nM = 0; this.nG = 0;
      this.onStrike = null;
      this.rangeL = 0; this.rangeR = 0;
    }

    /** Steps 1-3: builds this.merged (forbidden) and this.gaps (safe). */
    computeSafeZones(world, animals) {
      const u = world.unit;
      const margin = 30 * u + 8; // glow + spark reach + clearance
      const L = 10 - world.camX, R = world.W - 10 - world.camX; // visible world range
      this.rangeL = L; this.rangeR = R;
      // 1) inflated, motion-predicted forbidden intervals
      let n = 0;
      for (let i = 0; i < animals.length && n < this.iv.length; i++) {
        const a = animals[i], b = a.bounds;
        const travel = Math.abs(a.vx) * this.BOLT_LIFE + 4 * u;
        const iv = this.iv[n++];
        iv.l = b.x0 - margin - (a.vx < 0 ? travel : travel * 0.25);
        iv.r = b.x1 + margin + (a.vx >= 0 ? travel : travel * 0.25);
      }
      // 2) insertion sort by left edge, then merge overlaps
      for (let i = 1; i < n; i++) {
        const cur = this.iv[i];
        let j = i - 1;
        while (j >= 0 && this.iv[j].l > cur.l) { this.iv[j + 1] = this.iv[j]; j--; }
        this.iv[j + 1] = cur;
      }
      let m = 0;
      for (let i = 0; i < n; i++) {
        const iv = this.iv[i];
        if (m > 0 && iv.l <= this.merged[m - 1].r) {
          if (iv.r > this.merged[m - 1].r) this.merged[m - 1].r = iv.r;
        } else {
          this.merged[m].l = iv.l; this.merged[m].r = iv.r; m++;
        }
      }
      this.nI = n; this.nM = m;
      // 3) complement inside [L, R] → safe gaps
      const minGap = 14 * u + 10;
      let g = 0, cursor = L;
      for (let i = 0; i <= m; i++) {
        const end = i < m ? this.merged[i].l : R;
        const gl = cursor, gr = Math.min(end, R);
        if (gr - gl >= minGap) { this.gaps[g].l = gl; this.gaps[g].r = gr; g++; }
        if (i < m) cursor = Math.max(cursor, this.merged[i].r);
        if (cursor >= R) break;
      }
      this.nG = g;
      return g;
    }

    update(dt, world, weight, animals) {
      this.flash = Math.max(0, this.flash - dt * 3.2);
      // age + fail-safe check of living bolts
      const pad = 3 * world.unit;
      for (let i = this.bolts.length - 1; i >= 0; i--) {
        const b = this.bolts[i];
        b.life -= dt;
        if (b.life > 0) {
          for (let k = 0; k < animals.length; k++) {
            const ab = animals[k].bounds;
            if (ab.x1 + pad > b.minX && ab.x0 - pad < b.maxX) { b.life = 0; this.aborted++; break; }
          }
        }
        if (b.life <= 0) {
          const last = this.bolts.pop();
          if (i < this.bolts.length) this.bolts[i] = last;
          this.pool.release(b);
        }
      }
      if (weight < 0.55) { this.timer = Math.max(this.timer, 0.8); return; }
      this.timer -= dt;
      if (this.timer > 0) return;
      if (this._strike(world, animals)) this.timer = U.rand(1.3, 4.2) / weight;
      else { this.timer = 0.25; this.deferred++; }
    }

    _strike(world, animals) {
      const g = this.computeSafeZones(world, animals);
      if (!g) return false;
      // 4) weighted gap choice
      let total = 0;
      for (let i = 0; i < g; i++) total += this.gaps[i].r - this.gaps[i].l;
      let r = Math.random() * total, gap = this.gaps[0];
      for (let i = 0; i < g; i++) {
        const wdt = this.gaps[i].r - this.gaps[i].l;
        if (r <= wdt) { gap = this.gaps[i]; break; }
        r -= wdt;
      }
      const bolt = this.pool.acquire();
      if (!bolt) return false;
      const lo = gap.l + 4, hi = gap.r - 4;
      const x = U.lerp(lo, hi, U.rand(0.25, 0.75));
      const gy = world.groundYAt(U.rand(-0.15, 1));
      const topY = world.H * U.rand(0.03, 0.09);
      // 5) jagged path via midpoint displacement, clamped into [lo, hi]
      const pts = bolt.pts;
      pts.length = 0;
      const sx = U.clamp(x + U.rand(-1, 1) * (hi - lo) * 0.3, lo, hi);
      pts.push(sx, topY);
      const disp = Math.min((hi - lo) * 0.5, (gy - topY) * 0.22);
      subdivide(pts, sx, topY, x, gy, disp, 6, lo, hi);
      bolt.brCount = U.randInt(1, 3);
      const nPts = pts.length / 2;
      for (let j = 0; j < bolt.brCount; j++) {
        const k = U.randInt(2, Math.floor(nPts * 0.6)) * 2;
        const bx = pts[k], by = pts[k + 1];
        const ex = U.clamp(bx + U.rand(-1, 1) * (hi - lo) * 0.6, lo, hi);
        const ey = by + (gy - topY) * U.rand(0.1, 0.28);
        const arr = bolt.br[j];
        arr.length = 0;
        arr.push(bx, by);
        subdivide(arr, bx, by, ex, ey, disp * 0.5, 4, lo, hi);
      }
      // bolt horizontal extent (used by the fail-safe)
      let mn = Infinity, mx = -Infinity;
      for (let i = 0; i < pts.length; i += 2) { if (pts[i] < mn) mn = pts[i]; if (pts[i] > mx) mx = pts[i]; }
      for (let j = 0; j < bolt.brCount; j++) {
        const arr = bolt.br[j];
        for (let i = 0; i < arr.length; i += 2) { if (arr[i] < mn) mn = arr[i]; if (arr[i] > mx) mx = arr[i]; }
      }
      bolt.minX = mn; bolt.maxX = mx;
      bolt.x = x; bolt.gy = gy;
      bolt.maxLife = bolt.life = this.BOLT_LIFE;
      bolt.w = Math.max(1, world.unit);
      this.bolts.push(bolt);
      this.strikes++;
      this.flash = 1;
      // ground impact: sparks + scorch mark
      for (let i = 0; i < 16; i++) {
        const p = this.ps.spawn(PT.SPARK, 'thunder', x, gy);
        if (!p) break;
        p.vx = U.rand(-55, 55) * world.unit;
        p.vy = -U.rand(60, 220) * world.unit;
        p.life = p.maxLife = U.rand(0.25, 0.5);
        p.size = Math.max(1, 2 * world.unit);
        p.groundY = gy + 6;
      }
      const sc = this.ps.spawn(PT.SCORCH, 'thunder', x, gy);
      if (sc) { sc.size = 16 * world.unit; sc.life = sc.maxLife = 7; }
      if (this.onStrike) this.onStrike(x, gy);
      return true;
    }

    draw(ctx) {
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i];
        const t = b.life / b.maxLife;
        const flick = Math.sin(b.life * 70) > -0.4 ? 1 : 0.25;
        const a = Math.min(1, t * 1.6) * flick;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        // glow → core passes
        for (let pI = 0; pI < 3; pI++) {
          const ps = BOLT_PASSES[pI];
          ctx.strokeStyle = ps[1] + (ps[2] * a).toFixed(3) + ')';
          ctx.lineWidth = ps[0] * b.w;
          ctx.beginPath();
          strokePoly(ctx, b.pts);
          ctx.stroke();
          ctx.lineWidth = ps[0] * b.w * 0.55;
          ctx.beginPath();
          for (let j = 0; j < b.brCount; j++) strokePoly(ctx, b.br[j]);
          ctx.stroke();
        }
        // impact glow
        const R = 24 * b.w;
        const gr = ctx.createRadialGradient(b.x, b.gy, 0, b.x, b.gy, R);
        gr.addColorStop(0, 'rgba(255,250,220,' + (0.7 * a).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(255,250,220,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(b.x - R, b.gy - R, 2 * R, 2 * R);
      }
    }

    /** Debug visualisation of forbidden (red) and safe (green) columns. */
    drawZones(ctx, world, animals) {
      this.computeSafeZones(world, animals);
      const top = world.horizonY - 30 * world.unit, h = world.laneBottom - top;
      ctx.fillStyle = 'rgba(255,60,60,0.16)';
      for (let i = 0; i < this.nM; i++) ctx.fillRect(this.merged[i].l, top, this.merged[i].r - this.merged[i].l, h);
      ctx.fillStyle = 'rgba(80,255,120,0.12)';
      for (let i = 0; i < this.nG; i++) ctx.fillRect(this.gaps[i].l, top, this.gaps[i].r - this.gaps[i].l, h);
      ctx.strokeStyle = 'rgba(255,80,80,0.6)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      for (let i = 0; i < this.nM; i++) {
        ctx.strokeRect(this.merged[i].l, top, this.merged[i].r - this.merged[i].l, h);
      }
      ctx.setLineDash([]);
    }
  }

  const BOLT_PASSES = [[7, 'rgba(150,170,255,', 0.22], [3.2, 'rgba(200,215,255,', 0.55], [1.3, 'rgba(255,255,255,', 1]];

  /** In-order recursive midpoint displacement; every x is clamped to [lo, hi]. */
  function subdivide(out, x0, y0, x1, y1, disp, depth, lo, hi) {
    if (depth === 0) { out.push(x1, y1); return; }
    const mx = U.clamp((x0 + x1) * 0.5 + U.rand(-disp, disp), lo, hi);
    const my = (y0 + y1) * 0.5 + U.rand(-0.12, 0.12) * disp;
    subdivide(out, x0, y0, mx, my, disp * 0.55, depth - 1, lo, hi);
    subdivide(out, mx, my, x1, y1, disp * 0.55, depth - 1, lo, hi);
  }
  function strokePoly(ctx, arr) {
    if (arr.length < 4) return;
    ctx.moveTo(arr[0], arr[1]);
    for (let i = 2; i < arr.length; i += 2) ctx.lineTo(arr[i], arr[i + 1]);
  }

  /* ================================================================
   * Tornado
   *
   * TORNADO CHASE ALGORITHM (Reynolds-style "seek + arrive" steering)
   *  - Every 1.2 s the tornado re-targets the NEAREST on-screen animal
   *    (Euclidean distance on the ground plane). Re-targeting on a timer
   *    (hysteresis) prevents jitter when two animals are equidistant.
   *  - desired velocity = unit(target - pos) * maxSpeed, scaled down
   *    inside the "arrive" radius so it doesn't overshoot.
   *  - steering = desired - velocity, clamped to maxForce, integrated
   *    with dt → smooth curved pursuit with inertia.
   *  - maxSpeed (15 u/s) is BELOW every animal's walking speed
   *    (lions ≈22, elephants ≈19, leopards ≥36 u/s) and animals also
   *    flee when it is close, so it approaches but never catches them.
   *  - A slow sinusoidal wander term makes the path meander naturally.
   * ================================================================ */
  class Tornado {
    constructor(ps) {
      this.ps = ps;
      this.active = false;
      this.strength = 0;
      this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
      this.target = null;
      this.retarget = 0;
      this.time = 0; this.spin = 0;
      this.debrisAcc = 0; this.dustAcc = 0; this.leafAcc = 0;
      this.pullRadius = 100;
      this.topY = 0; this.baseR = 8; this.topR = 60; this.u = 1;
      this._pt = { x: 0, y: 0 };
      this.kind = 'tornado';
    }
    get sortY() { return this.y; }

    update(dt, world, isCurrent, animals, puddles) {
      if (isCurrent && !this.active) this._spawn(world);
      if (!this.active) return;
      this.strength = U.damp(this.strength, isCurrent ? 1 : 0, isCurrent ? 0.7 : 1.4, dt);
      if (!isCurrent && this.strength < 0.03) {
        this.active = false;
        this.target = null;
        this.ps.retireOwner('tornado');
        return;
      }
      const u = (this.u = world.unit);
      this.time += dt;
      this.spin += dt * (5 + 3 * this.strength);
      this.topY = world.H * 0.07;
      this.baseR = 7 * u;
      this.topR = 95 * u;
      this.pullRadius = 170 * u;

      // ---- chase (seek + arrive) ----
      this.retarget -= dt;
      if (this.retarget <= 0 || !this.target) {
        this.target = this._nearest(animals, world);
        this.retarget = 1.2;
      }
      const maxSpeed = 15 * u, maxForce = 24 * u;
      let ax = 0, ay = 0;
      if (this.target) {
        const dx = this.target.x - this.x;
        const dy = this.target.y - this.y;
        const dist = Math.hypot(dx, dy) || 1;
        const desired = maxSpeed * Math.min(1, dist / (70 * u)); // arrive
        ax = (dx / dist) * desired - this.vx;
        ay = (dy / dist) * desired * 0.7 - this.vy;
        const m = Math.hypot(ax, ay);
        if (m > maxForce) { ax *= maxForce / m; ay *= maxForce / m; }
      }
      // wander
      ax += Math.sin(this.time * 0.9) * 7 * u;
      ay += Math.cos(this.time * 0.67) * 3 * u;
      this.vx += ax * dt;
      this.vy += ay * dt;
      const sp = Math.hypot(this.vx, this.vy), cap = maxSpeed * 1.15;
      if (sp > cap) { this.vx *= cap / sp; this.vy *= cap / sp; }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      const xl = world.W * 0.05, xr = world.W * 0.95;
      if (this.x < xl) { this.x = xl; this.vx = Math.abs(this.vx) * 0.3; }
      if (this.x > xr) { this.x = xr; this.vx = -Math.abs(this.vx) * 0.3; }
      const yl = world.groundYAt(0.05), yr = world.groundYAt(1);
      if (this.y < yl) { this.y = yl; this.vy = 0; }
      if (this.y > yr) { this.y = yr; this.vy = 0; }

      if (puddles) puddles.drainNear(this.x, this.y, this.pullRadius * 0.5, dt);
      this._emit(dt, world);
    }

    _nearest(animals, world) {
      let best = null, bd = Infinity;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        if (a.x < 0 || a.x > world.W) continue;
        const dx = a.x - this.x, dy = a.y - this.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bd) { bd = d2; best = a; }
      }
      return best;
    }

    _spawn(world) {
      this.active = true;
      this.strength = 0;
      this.x = world.W * U.rand(0.15, 0.85);
      this.y = world.groundYAt(U.rand(0.2, 0.5));
      this.vx = 0; this.vy = 0;
      this.retarget = 0;
      this.time = U.rand(0, 10);
    }

    pointAt(h) {
      const u = this.u;
      const lean = -this.vx * 1.6 * h * h; // top lags behind the base
      this._pt.x = this.x + lean + Math.sin(this.time * 0.8) * 28 * u * h * h +
        Math.sin(this.time * 2.3 + h * 5) * 4 * u * h;
      this._pt.y = U.lerp(this.y, this.topY, h);
      return this._pt;
    }
    radiusAt(h) { return U.lerp(this.baseR, this.topR, Math.pow(h, 1.8)) * (0.6 + 0.4 * this.strength); }

    _emit(dt, world) {
      const u = world.unit, s = this.strength;
      this.debrisAcc += dt * 55 * s;
      while (this.debrisAcc >= 1) {
        this.debrisAcc -= 1;
        const p = this.ps.spawn(PT.DEBRIS, 'tornado', this.x, this.y);
        if (!p) break;
        p.a = U.rand(0, TAU); p.b = U.rand(0, 0.08); p.c = U.rand(3, 6.5); p.d = U.rand(0.7, 1.6);
        p.vr = U.rand(0.16, 0.38);
        p.size = U.rand(1.6, 3.6) * Math.max(0.5, u);
        p.color = U.randInt(0, 2);
        p.life = p.maxLife = 9;
      }
      // ground dust picked up around the base and sucked inward
      this.dustAcc += dt * 22 * s;
      while (this.dustAcc >= 1) {
        this.dustAcc -= 1;
        const ang = U.rand(0, TAU), R = U.rand(25, 70) * u;
        const p = this.ps.spawn(PT.DUST, 'tornado', this.x + Math.cos(ang) * R, this.y + Math.sin(ang) * R * 0.3);
        if (!p) break;
        p.vx = -Math.sin(ang) * 60 * u; p.vy = -U.rand(5, 25) * u;
        p.size = U.rand(5, 10) * u; p.a = 10 * u; p.b = 0.35;
        p.life = p.maxLife = U.rand(0.9, 1.6);
      }
      // loose grass/leaves from the surroundings get swept in
      this.leafAcc += dt * 6 * s;
      while (this.leafAcc >= 1) {
        this.leafAcc -= 1;
        const ang = U.rand(0, TAU), R = U.rand(60, 150) * u;
        const p = this.ps.spawn(PT.LEAF, 'tornado', this.x + Math.cos(ang) * R, this.y + Math.sin(ang) * R * 0.3);
        if (!p) break;
        p.vx = 0; p.vy = -U.rand(10, 30) * u;
        p.size = U.rand(2, 3.5) * Math.max(0.5, u);
        p.color = U.randInt(0, 1); p.vr = U.rand(-6, 6);
        p.groundY = this.y + 30 * u;
        p.life = p.maxLife = U.rand(3, 5);
      }
    }

    draw(ctx) {
      if (!this.active || this.strength < 0.01) return;
      const a = this.strength, N = 30, u = this.u;
      // dusty skirt at the base
      ctx.fillStyle = 'rgba(140,110,75,' + (0.28 * a).toFixed(3) + ')';
      for (let i = 0; i < 3; i++) {
        const r = (34 + i * 16) * u * (0.6 + 0.4 * a);
        ctx.beginPath();
        ctx.ellipse(this.x + Math.sin(this.spin + i * 2) * 4 * u, this.y - i * 6 * u, r, r * 0.3, 0, 0, TAU);
        ctx.fill();
      }
      // funnel silhouette
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const h = i / N, p = this.pointAt(h), r = this.radiusAt(h);
        if (i === 0) ctx.moveTo(p.x - r, p.y); else ctx.lineTo(p.x - r, p.y);
      }
      for (let i = N; i >= 0; i--) {
        const h = i / N, p = this.pointAt(h), r = this.radiusAt(h);
        ctx.lineTo(p.x + r, p.y);
      }
      ctx.closePath();
      const g = ctx.createLinearGradient(0, this.y, 0, this.topY);
      g.addColorStop(0, 'rgba(125,100,70,' + (0.75 * a).toFixed(3) + ')');
      g.addColorStop(0.35, 'rgba(110,105,98,' + (0.6 * a).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(70,74,82,' + (0.85 * a).toFixed(3) + ')');
      ctx.fillStyle = g;
      ctx.fill();
      // spinning bands (front-facing elliptical arcs)
      ctx.strokeStyle = 'rgba(225,220,205,' + (0.32 * a).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1, 1.6 * u);
      ctx.beginPath();
      for (let i = 1; i < N; i++) {
        const h = i / N, p = this.pointAt(h), r = this.radiusAt(h);
        const sa = (this.spin * (1.2 + h) + i * 0.9) % TAU;
        ctx.moveTo(p.x + Math.cos(sa) * r, p.y + Math.sin(sa) * r * 0.22);
        ctx.ellipse(p.x, p.y, r, r * 0.22, 0, sa, sa + 1.5);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(40,38,40,' + (0.25 * a).toFixed(3) + ')';
      ctx.beginPath();
      for (let i = 2; i < N; i += 2) {
        const h = i / N, p = this.pointAt(h), r = this.radiusAt(h);
        const sa = (this.spin * (1.2 + h) + i * 0.9 + 3) % TAU;
        ctx.moveTo(p.x + Math.cos(sa) * r, p.y + Math.sin(sa) * r * 0.22);
        ctx.ellipse(p.x, p.y, r, r * 0.22, 0, sa, sa + 1.1);
      }
      ctx.stroke();
    }
  }

  /* ================================================================
   * WeatherManager — owns the single active weather, cross-fades
   * weather weights, drives emitters and secondary effects.
   * ================================================================ */
  class WeatherManager {
    constructor(particles) {
      this.particles = particles;
      this.current = 'sunny';
      this.w = { sunny: 1, rain: 0, heavy: 0, snow: 0, thunder: 0, tornado: 0 };
      this.acc = { rain: 0, heavy: 0, thunder: 0, tornado: 0, snow: 0, mist: 0, mote: 0, leaf: 0, dust: 0 };
      this.mix = {
        overcast: [255, 255, 255], overcastAmt: 0, dark: 0, cloud: 0.28, wind: 0.12,
        sunVis: 1, groundDark: 0, wetLook: 0, rainAmt: 0,
      };
      this.puddles = new PuddleSystem();
      this.lightning = new LightningSystem(particles);
      this.tornado = new Tornado(particles);
      this.snowCover = 0;
      this.world = null;
      this.listeners = [];
      particles.onRainHit = (p) => this._rainHit(p);
    }
    static get DEFS() { return WEATHERS; }
    static get ORDER() { return ORDER; }
    onChange(fn) { this.listeners.push(fn); }

    isAvailable(id, season) { return WEATHERS[id].seasons.indexOf(season) !== -1; }

    set(id) {
      if (!WEATHERS[id] || id === this.current) return false;
      const old = this.current;
      this.current = id;
      // clean-up: retire every particle owned by the previous weather
      this.particles.retireOwner(old);
      for (const fn of this.listeners) fn(id, old);
      return true;
    }

    _computeMix(env) {
      const m = this.mix;
      let tot = 0, amt = 0, r = 0, g = 0, b = 0, dark = 0, cloud = 0, wind = 0, sun = 0, gd = 0;
      for (let i = 0; i < ORDER.length; i++) {
        const id = ORDER[i], wt = this.w[id];
        if (wt <= 0) continue;
        const d = WEATHERS[id];
        tot += wt;
        amt += wt * d.amt;
        r += wt * d.amt * d.rgb[0]; g += wt * d.amt * d.rgb[1]; b += wt * d.amt * d.rgb[2];
        dark += wt * d.dark; cloud += wt * d.cloud; wind += wt * d.wind; sun += wt * d.sun; gd += wt * d.groundDark;
      }
      tot = tot || 1;
      if (amt > 0.0001) { m.overcast[0] = r / amt; m.overcast[1] = g / amt; m.overcast[2] = b / amt; }
      m.overcastAmt = amt / tot;
      m.dark = dark / tot;
      m.cloud = cloud / tot;
      m.wind = wind / tot;
      m.sunVis = sun / tot;
      m.groundDark = gd / tot;
      const w = this.w;
      m.rainAmt = U.clamp(w.rain * 0.55 + w.heavy + w.thunder * 0.85 + w.tornado * 0.3, 0, 1);
      m.wetLook = env ? env.wetLook : 0;
    }

    update(dt, world, env, animals, seasonBlend) {
      this.world = world;
      // smooth cross-fade of weather weights (fade out faster than in)
      for (let i = 0; i < ORDER.length; i++) {
        const id = ORDER[i];
        const target = id === this.current ? 1 : 0;
        let v = U.damp(this.w[id], target, target ? 0.9 : 1.8, dt);
        if (v < 0.002) v = 0;
        if (v > 0.998) v = 1;
        this.w[id] = v;
      }
      this._computeMix(env);
      world.wind = this.mix.wind;
      const w = this.w, ws = world.W / 1000;

      // ---- emitters (rates per second, scaled by screen width) ----
      this._emit('rain', w.rain * 300 * ws, dt, (o) => this._spawnRain(o, 1, 1));
      this._emit('heavy', w.heavy * 950 * ws, dt, (o) => this._spawnRain(o, 1.5, 1.25));
      this._emit('thunder', w.thunder * 760 * ws, dt, (o) => this._spawnRain(o, 1.5, 1.2));
      this._emit('tornado', w.tornado * 180 * ws, dt, (o) => this._spawnRain(o, 1, 1.1));
      this._emit('snow', w.snow * 170 * ws, dt, (o) => this._spawnSnow(o));
      this._emit('mist', (w.heavy * 2.6 + w.thunder * 1.6 + w.snow * 0.8) * ws, dt, () => this._spawnMist());
      this._emit('mote', w.sunny * 7 * ws, dt, () => this._spawnMote());
      this._emit('leaf', (w.heavy * 3 + w.thunder * 5 + w.tornado * 4) * ws, dt, () => this._spawnLeaf());
      this._emit('dust', w.sunny * (1 - seasonBlend) * 3 * ws, dt, () => this._spawnDust());

      // ---- secondary effects ----
      const evap = 0.035 + 0.06 * (1 - seasonBlend) + 0.05 * w.sunny;
      this.puddles.update(dt, world, this.mix.rainAmt, evap);

      // snow accumulates while snowing, melts otherwise
      if (w.snow > 0.3) this.snowCover = Math.min(1, this.snowCover + dt * 0.055 * w.snow);
      else this.snowCover = Math.max(0, this.snowCover - dt * (0.03 + 0.05 * this.mix.rainAmt + 0.05 * w.sunny + 0.03 * seasonBlend));

      // waterhole level: high in wet season, rises with rain, drops in dry heat
      const pond = world.pond;
      const target = U.clamp(0.3 + 0.45 * seasonBlend + 0.4 * this.mix.rainAmt, 0, 1);
      pond.level = U.damp(pond.level, target, 0.12, dt);

      this.lightning.update(dt, world, w.thunder, animals);
      this.tornado.update(dt, world, this.current === 'tornado', animals, this.puddles);
    }

    _emit(key, rate, dt, fn) {
      if (rate <= 0) { this.acc[key] = 0; return; }
      this.acc[key] += rate * dt;
      let n = Math.floor(this.acc[key]);
      this.acc[key] -= n;
      if (n > 80) n = 80;
      const owner = key === 'mist' || key === 'leaf' || key === 'mote' || key === 'dust' ? this._ambientOwner(key) : key;
      for (let i = 0; i < n; i++) fn(owner);
    }
    _ambientOwner(key) {
      // ambient particles belong to whichever weather is dominant
      if (key === 'mote' || key === 'dust') return 'sunny';
      return this.current;
    }

    _spawnRain(owner, sizeK, speedK) {
      const W = this.world;
      const vy = U.rand(620, 820) * speedK * W.hScale;
      const vx = this.mix.wind * 240 * W.hScale + U.rand(-12, 12);
      const gy = U.lerp(W.horizonY, W.H + 10, Math.pow(Math.random(), 0.85));
      const y0 = -U.rand(10, 60);
      const fallT = (gy - y0) / vy;
      const endX = U.rand(-W.pad - W.camX, W.W + W.pad - W.camX);
      const p = this.particles.spawn(PT.RAIN, owner, endX - vx * fallT, y0);
      if (!p) return;
      p.vx = vx; p.vy = vy; p.groundY = gy; p.life = p.maxLife = 6; p.size = sizeK;
    }
    _spawnSnow(owner) {
      const W = this.world;
      const p = this.particles.spawn(PT.SNOW, owner, U.rand(-W.pad - W.camX, W.W + W.pad - W.camX), -U.rand(5, 30));
      if (!p) return;
      const k = U.clamp(W.unit, 0.55, 1.6);
      p.vy = U.rand(35, 75) * W.hScale;
      p.vx = U.rand(-8, 8);
      p.a = U.rand(0, TAU); p.b = U.rand(1, 2.4); p.c = U.rand(8, 26) * W.hScale;
      p.size = U.rand(0.9, 2.5) * k;
      p.groundY = U.lerp(W.horizonY, W.H + 5, Math.pow(Math.random(), 0.8));
      p.life = p.maxLife = 40;
    }
    _spawnMist() {
      const W = this.world;
      const p = this.particles.spawn(PT.MIST, this.current, U.rand(-W.pad, W.W + W.pad), U.rand(W.horizonY - 15 * W.unit, W.laneBottom));
      if (!p) return;
      p.vx = U.rand(-8, 8) * W.unit;
      p.size = U.rand(90, 220) * W.unit;
      p.a = U.rand(0.1, 0.22);
      p.life = p.maxLife = U.rand(6, 11);
    }
    _spawnMote() {
      const W = this.world;
      const p = this.particles.spawn(PT.MOTE, 'sunny', U.rand(0, W.W), U.rand(W.horizonY - 0.15 * W.H, W.laneBottom));
      if (!p) return;
      p.vx = U.rand(-4, 10) * W.unit; p.vy = U.rand(-6, 2) * W.unit;
      p.size = U.rand(0.8, 1.9) * U.clamp(W.unit, 0.6, 1.5);
      p.b = U.rand(0, TAU);
      p.life = p.maxLife = U.rand(4, 7);
    }
    _spawnLeaf() {
      const W = this.world;
      const p = this.particles.spawn(PT.LEAF, this.current, U.rand(-W.pad, W.W * 0.9), U.rand(W.horizonY - 40 * W.unit, W.laneBottom - 30 * W.unit));
      if (!p) return;
      p.vx = this.mix.wind * 120 * W.hScale; p.vy = U.rand(-20, 10) * W.unit;
      p.size = U.rand(2, 3.6) * Math.max(0.5, W.unit);
      p.color = U.randInt(0, 1); p.vr = U.rand(-5, 5);
      p.groundY = p.y + U.rand(30, 120) * W.unit;
      p.life = p.maxLife = U.rand(3.5, 6);
    }
    _spawnDust() {
      const W = this.world;
      const p = this.particles.spawn(PT.DUST, 'sunny', U.rand(0, W.W), U.rand(W.laneTop, W.laneBottom));
      if (!p) return;
      p.vx = U.rand(8, 25) * W.unit; p.vy = -U.rand(1, 5) * W.unit;
      p.size = U.rand(5, 12) * W.unit; p.a = 6 * W.unit; p.b = 0.12;
      p.life = p.maxLife = U.rand(2, 3.5);
    }

    _rainHit(p) {
      const W = this.world;
      const near = U.clamp((p.groundY - W.horizonY) / (W.H - W.horizonY), 0, 1);
      if (Math.random() < 0.4) {
        for (let i = 0; i < 2; i++) {
          const s = this.particles.spawn(PT.SPLASH, p.owner, p.x, p.groundY);
          if (!s) break;
          s.vx = U.rand(-40, 40) * W.hScale;
          s.vy = -U.rand(50, 130) * W.hScale * (0.4 + near);
          s.life = s.maxLife = U.rand(0.18, 0.34);
          s.size = Math.max(1, W.unit * 1.3 * (0.5 + near));
          s.groundY = p.groundY + 2;
        }
      }
      const pond = W.pond;
      const pdx = (p.x - pond.x) / pond.rx, pdy = (p.groundY - pond.y) / pond.ry;
      if ((pdx * pdx + pdy * pdy < 0.9 || this.puddles.hit(p.x, p.groundY)) && Math.random() < 0.55) {
        const r = this.particles.spawn(PT.RIPPLE, p.owner, p.x, p.groundY);
        if (r) {
          r.size = 1;
          r.a = U.rand(10, 20) * W.unit * (0.5 + near);
          r.life = r.maxLife = U.rand(0.45, 0.85);
        }
      }
    }
  }

  SV.WEATHERS = WEATHERS;
  SV.WEATHER_ORDER = ORDER;
  SV.WeatherManager = WeatherManager;
  SV.LightningSystem = LightningSystem;
  SV.Tornado = Tornado;
  SV.PuddleSystem = PuddleSystem;
})();
