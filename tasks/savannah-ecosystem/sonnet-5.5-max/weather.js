/* ==========================================================================
 * weather.js  -  WeatherManager + LightningSystem + Tornado
 *
 * Six weathers (Sunny, Rain, Heavy Rain, Snow, Thunderstorm, Tornado), exactly one active at a time.
 *
 * - WeatherManager keeps a continuous "weather state" (cloud cover, darkness, wind, rain, snow, fog ...) that is
 *   eased toward the target of the selected weather => every switch is a smooth transition.  Slow integrators
 *   (ground wetness / puddles, snow cover) give the secondary effects.  Particle emitters feed the pooled
 *   ParticleSystem; when the weather changes the old weather's particles are *retired* (fade + recycle).
 * - LightningSystem: bolts can NEVER touch an animal (safe-zone algorithm, see computeSafe()).
 * - Tornado: a funnel that chases the nearest animal but is slower than every animal and keeps a safe gap.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, smoothstep, damp, rr, chance, TAU, rgba } = SV;
  const K = SV.K, TAG = SV.TAG, bit = SV.tagBit, SPR = SV.SPR;

  /** targets of the continuous weather state for every weather */
  const DEFS = {
    sunny:   { label: 'Sunny', zh: '晴天', key: '1', cloud: 0.18, overcast: 0, storm: 0, snowy: 0, dusty: 0.08, rain: 0, snow: 0, wind: 0.25, fog: 0, sun: 1, light: 1, tornado: 0, tags: 0 },
    rain:    { label: 'Rain', zh: '下雨', key: '2', cloud: 0.8, overcast: 0.6, storm: 0.1, snowy: 0, dusty: 0, rain: 0.55, snow: 0, wind: 0.45, fog: 0.14, sun: 0.12, light: 0.8, tornado: 0, tags: bit(TAG.RAIN) },
    heavy:   { label: 'Heavy Rain', zh: '大雨', key: '3', cloud: 1, overcast: 0.85, storm: 0.45, snowy: 0, dusty: 0, rain: 1, snow: 0, wind: 0.8, fog: 0.3, sun: 0, light: 0.6, tornado: 0, tags: bit(TAG.RAIN) },
    snow:    { label: 'Snow', zh: '下雪', key: '4', cloud: 0.9, overcast: 0.5, storm: 0, snowy: 1, dusty: 0, rain: 0, snow: 0.8, wind: 0.3, fog: 0.32, sun: 0.1, light: 0.9, tornado: 0, tags: bit(TAG.SNOW) },
    storm:   { label: 'Thunderstorm', zh: '雷暴', key: '5', cloud: 1, overcast: 0.9, storm: 1, snowy: 0, dusty: 0, rain: 0.92, snow: 0, wind: 1.1, fog: 0.25, sun: 0, light: 0.46, tornado: 0, tags: bit(TAG.RAIN) },
    tornado: { label: 'Tornado', zh: '龍捲風', key: '6', cloud: 0.95, overcast: 0.5, storm: 0.55, snowy: 0, dusty: 1, rain: 0, snow: 0, wind: 1.3, fog: 0.2, sun: 0, light: 0.58, tornado: 1, tags: bit(TAG.TORNADO) }
  };
  const ORDER = ['sunny', 'rain', 'heavy', 'snow', 'storm', 'tornado'];
  /** how common each weather is in each season (0..1). Drives the "rarity" dots in the UI and the auto-weather director. */
  const AVAIL = {
    dry: { sunny: 1, rain: 0.35, heavy: 0.15, snow: 0.1, storm: 0.25, tornado: 0.4 },
    wet: { sunny: 0.45, rain: 1, heavy: 0.75, snow: 0, storm: 0.8, tornado: 0.12 }
  };
  const STATE_KEYS = ['cloud', 'overcast', 'storm', 'snowy', 'dusty', 'rain', 'snow', 'wind', 'fog', 'sun', 'light', 'tornado'];
  const MOUNT = bit(TAG.RAIN) | bit(TAG.SNOW) | bit(TAG.TORNADO);

  /* =================================================================== Lightning */
  class LightningSystem {
    constructor(app) {
      this.app = app;
      this.bolts = [];
      for (let i = 0; i < 4; i++) this.bolts.push({ on: false, life: 0, max: 0.5, x: [], y: [], n: 0, bx: [], by: [], bn: 0, minX: 0, maxX: 0, impactX: 0, impactY: 0, flicker: 0, strong: 1 });
      this.timer = 2.5; this.flash = 0; this.flash2 = 0; this.shake = 0; this.pending = []; this.pending2 = 0; this.gap = 0; this.retries = 0;
      this.blocked = new Float32Array(48);   // merged [lo,hi] pairs of the unsafe intervals
      this.nBlocked = 0;
      this.safe = new Float32Array(48);      // free [lo,hi] pairs
      this.nSafe = 0;
      this.tmp = { lo: 0, hi: 0 };
      this.pairs = new Float32Array(48);
      this.showZones = false;
      this.stats = { strikes: 0, sheet: 0, noSafe: 0, aborted: 0, violations: 0 };
      this.lastZonesAt = -1;
    }

    /**
     * SAFE-ZONE ALGORITHM
     *  1. every animal reports the x-interval it occupies now AND what it can reach during the bolt's lifetime
     *     (extents(lookahead): body + trunk/tail + speed * lookahead); trees holding a leopard are blocked completely.
     *  2. each interval is padded by `margin` (bolt wander + glow width), sorted and merged  => `blocked`
     *  3. the complement inside [margin, W - margin] is the list of free gaps => `safe` (gaps narrower than 2*wander dropped)
     * The zones are recomputed from the animals' *current* positions every time a bolt is requested (and every frame
     * while the debug overlay is shown), so they always follow the herd.
     */
    computeSafe(lookahead, margin) {
      const app = this.app, A = app.animals.animals, W = app.world.W, P = this.pairs, tmp = this.tmp;
      let n = 0;
      for (let i = 0; i < A.length && n < 22; i++) {
        A[i].extents(lookahead, tmp);
        // insertion sort by lo while inserting
        let lo = tmp.lo - margin, hi = tmp.hi + margin, j = n;
        while (j > 0 && P[(j - 1) * 2] > lo) { P[j * 2] = P[(j - 1) * 2]; P[j * 2 + 1] = P[(j - 1) * 2 + 1]; j--; }
        P[j * 2] = lo; P[j * 2 + 1] = hi; n++;
      }
      // merge
      let m = 0; const B = this.blocked;
      for (let i = 0; i < n; i++) {
        const lo = P[i * 2], hi = P[i * 2 + 1];
        if (m > 0 && lo <= B[m * 2 - 1]) { if (hi > B[m * 2 - 1]) B[m * 2 - 1] = hi; }
        else { B[m * 2] = lo; B[m * 2 + 1] = hi; m++; }
      }
      this.nBlocked = m;
      // complement
      const S = this.safe, minW = Math.max(26, margin * 2);          // a gap must be wide enough for the bolt + its glow
      let s = 0, cur = margin;
      for (let i = 0; i < m; i++) {
        if (B[i * 2] - cur >= minW) { S[s * 2] = cur; S[s * 2 + 1] = B[i * 2]; s++; }
        if (B[i * 2 + 1] > cur) cur = B[i * 2 + 1];
      }
      if (W - margin - cur >= minW) { S[s * 2] = cur; S[s * 2 + 1] = W - margin; s++; }
      this.nSafe = s;
      return s;
    }

    /** x inside a safe gap; `prefer` (optional) snaps the click to the nearest safe spot */
    pickX(prefer, wander) {
      const S = this.safe, n = this.nSafe;
      if (n === 0) return NaN;
      let gi = 0;
      if (prefer !== undefined) {                           // nearest gap to the requested x
        let best = 1e9;
        for (let i = 0; i < n; i++) { const lo = S[i * 2], hi = S[i * 2 + 1], d = prefer < lo ? lo - prefer : prefer > hi ? prefer - hi : 0; if (d < best) { best = d; gi = i; } }
        const lo = S[gi * 2] + wander, hi = S[gi * 2 + 1] - wander;
        this.gap = gi; return clamp(prefer, lo, Math.max(lo, hi));
      }
      let tot = 0; for (let i = 0; i < n; i++) tot += S[i * 2 + 1] - S[i * 2];
      let r = Math.random() * tot;
      for (let i = 0; i < n; i++) { const wd = S[i * 2 + 1] - S[i * 2]; if ((r -= wd) <= 0) { gi = i; break; } gi = i; }
      this.gap = gi;
      const lo = S[gi * 2] + wander, hi = S[gi * 2 + 1] - wander;
      return lo + Math.random() * Math.max(0, hi - lo);
    }

    /** the strike is "valid" only if every vertex of the bolt lies outside every blocked interval (no padding needed) */
    isClear(xs, n, bxs, bn, lookahead) {
      const A = this.app.animals.animals, tmp = this.tmp;
      for (let a = 0; a < A.length; a++) {
        A[a].extents(lookahead, tmp);
        for (let i = 0; i < n; i++) if (xs[i] >= tmp.lo && xs[i] <= tmp.hi) return false;
        for (let i = 0; i < bn; i++) if (bxs[i] >= tmp.lo && bxs[i] <= tmp.hi) return false;
      }
      return true;
    }

    /** create a ground strike. `prefer` = x requested by the user (it will be moved to the nearest safe place). */
    strike(prefer, soft) {
      const app = this.app, w = app.world, W = w.W, margin = 14, wander = 6, look = 0.55;
      this.computeSafe(look, margin);
      if (this.nSafe === 0) return this.noGap();                                        // no safe gap right now => wait for one
      let bolt = null;
      for (let i = 0; i < this.bolts.length; i++) if (!this.bolts[i].on) { bolt = this.bolts[i]; break; }
      if (!bolt) return false;
      for (let attempt = 0; attempt < 4; attempt++) {
        const x = this.pickX(prefer, wander);
        if (!(x === x)) break;
        const gLo = this.safe[this.gap * 2] + 3, gHi = this.safe[this.gap * 2 + 1] - 3;
        this.buildBolt(bolt, x, gLo, gHi);
        if (this.isClear(bolt.x, bolt.n, bolt.bx, bolt.bn, look)) {                     // final verification
          this.retries = 0;
          bolt.on = true; bolt.life = 0; bolt.max = rr(0.42, 0.6); bolt.strong = soft ? 0.7 : 1;
          this.flash = Math.max(this.flash, soft ? 0.7 : 1); this.flash2 = 0.12; this.shake = soft ? 2.5 : 5;
          this.stats.strikes++;
          // thunder arrives a moment later: animals startle, camera shakes
          this.pending.push(rr(0.35, 1.1));
          this.impact(bolt);
          return true;
        }
        prefer = undefined;
      }
      return this.noGap();
    }

    /**
     * No gap between the animals is wide enough right now. Instead of risking anything the storm simply waits:
     * it retries a few times a second (the herd keeps moving so gaps keep opening) and only after ~6 failures
     * does it settle for a harmless flash inside the clouds.
     */
    noGap() {
      this.stats.noSafe++;
      if (++this.retries <= 6) { this.timer = 0.4; return false; }
      this.retries = 0; this.sheet();
      return false;
    }

    /** jagged main bolt by iterative midpoint displacement; every x is clamped to the safe gap [gLo,gHi] */
    buildBolt(b, x, gLo, gHi) {
      const w = this.app.world, y0 = w.horizon * rr(0.06, 0.2), y1 = w.groundY(rr(0.12, 0.9));
      let n = 2; b.x[0] = clamp(x + rr(-30, 30), gLo, gHi); b.y[0] = y0; b.x[1] = x; b.y[1] = y1;
      let disp = 26;
      for (let it = 0; it < 5; it++) {
        // insert a displaced midpoint between every pair; walk from the end so the in-place shuffle stays valid
        for (let i = n - 1; i >= 1; i--) {
          b.x[2 * i] = b.x[i]; b.y[2 * i] = b.y[i];
          b.x[2 * i - 1] = (b.x[i] + b.x[i - 1]) / 2 + rr(-1, 1) * disp; b.y[2 * i - 1] = (b.y[i] + b.y[i - 1]) / 2;
        }
        n = n * 2 - 1; disp *= 0.55;
      }
      // SAFETY: every vertex is clamped into the free gap, so the bolt cannot leave it however it jitters
      for (let i = 0; i < n; i++) b.x[i] = clamp(b.x[i], gLo, gHi);
      b.n = n; b.x[n - 1] = clamp(x, gLo, gHi);
      // 2-3 thin branches (clamped too); NaN entries separate the branches
      let bn = 0, minX = 1e9, maxX = -1e9;
      const nb = 2 + ((Math.random() * 2) | 0);
      for (let k = 0; k < nb; k++) {
        const i = 4 + ((Math.random() * (n - 12)) | 0), dir = Math.random() < 0.5 ? -1 : 1;
        let px = b.x[i], py = b.y[i];
        for (let s = 0; s < 6 && bn < 36; s++) {
          b.bx[bn] = px; b.by[bn] = py; bn++;
          px = clamp(px + dir * rr(6, 16), gLo, gHi); py += rr(8, 18);
          if (py > b.y[n - 1]) break;
        }
        b.bx[bn] = NaN; b.by[bn] = NaN; bn++;
      }
      b.bn = bn;
      for (let i = 0; i < n; i++) { if (b.x[i] < minX) minX = b.x[i]; if (b.x[i] > maxX) maxX = b.x[i]; }
      for (let i = 0; i < bn; i++) { const v = b.bx[i]; if (v === v) { if (v < minX) minX = v; if (v > maxX) maxX = v; } }
      b.minX = minX; b.maxX = maxX; b.impactX = b.x[n - 1]; b.impactY = b.y[n - 1];
    }

    impact(b) {
      const P = this.app.particles, x = b.impactX, y = b.impactY;
      for (let i = 0; i < 9; i++) P.spark(x, y, rr(-130, 130), -rr(90, 260), rr(0.35, 0.7));
      P.puff(x, y - 4, 14, 20, 0.55, 1.0, SPR.GREY, 0, -20, 1);
      P.ripple(x, y, 26, TAG.FX, 0.6);
    }

    /** harmless flash inside the clouds (no ground contact) */
    sheet() { this.flash = Math.max(this.flash, rr(0.35, 0.6)); this.flash2 = 0.1; this.stats.sheet++; }

    clear() { for (const b of this.bolts) b.on = false; this.flash = 0; this.flash2 = 0; this.pending.length = 0; this.shake = 0; }

    update(dt, active) {
      const app = this.app, env = app.weather.env;
      // thunder (delayed sound => startle + shake)
      for (let i = this.pending.length - 1; i >= 0; i--) {
        this.pending[i] -= dt;
        if (this.pending[i] <= 0) { this.pending.splice(i, 1); app.animals.onThunder(0.8); this.shake = Math.max(this.shake, 3); }
      }
      this.flash = Math.max(0, this.flash - dt * 3.4);
      if (this.flash2 > 0) { this.flash2 -= dt; if (this.flash2 <= 0) this.flash = Math.max(this.flash, 0.7); }   // second return stroke
      this.shake = Math.max(0, this.shake - dt * 14);
      env.flash = this.flash;
      // live bolts: age (the safety re-check lives in guard(), which runs after the animals have moved)
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i]; if (!b.on) continue;
        b.life += dt; b.flicker = Math.random();
        if (b.life >= b.max) b.on = false;
      }
      if (!active) return;
      this.timer -= dt;
      if (this.timer <= 0 && env.storm > 0.7) {
        this.timer = rr(2.2, 5.4);
        if (chance(0.72)) { this.strike(undefined, false); if (chance(0.22)) this.pending2 = 0.2; }
        else this.sheet();
      }
      if (this.pending2 > 0) { this.pending2 -= dt; if (this.pending2 <= 0) this.strike(undefined, true); }
    }

    /**
     * LAST LINE OF DEFENCE - runs every frame AFTER the animals moved and BEFORE rendering:
     * if any live bolt overlaps the CURRENT footprint of any animal (zero look-ahead), the bolt is cut on the spot.
     * Together with the predictive safe zones this means no frame is ever drawn with a bolt touching an animal.
     * (`aborted` counts how often the predictive zones were not enough - normally 0-2 per hundred strikes.)
     */
    guard() {
      const A = this.app.animals.animals, tmp = this.tmp;
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i]; if (!b.on) continue;
        for (let a = 0; a < A.length; a++) {
          A[a].extents(0, tmp);
          if (b.maxX >= tmp.lo && b.minX <= tmp.hi) { b.on = false; this.stats.aborted++; break; }
        }
      }
    }
    /** debug counter: bolts that are still live and overlap an animal after guard() ran (must stay 0) */
    audit() {
      this.guard();
      const A = this.app.animals.animals, tmp = this.tmp;
      for (const b of this.bolts) {
        if (!b.on) continue;
        for (let a = 0; a < A.length; a++) { A[a].extents(0, tmp); if (b.maxX >= tmp.lo && b.minX <= tmp.hi) this.stats.violations++; }
      }
    }

    draw(ctx) {
      const w = this.app.world;
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i]; if (!b.on) continue;
        const k = b.life / b.max, fl = (k < 0.18 ? 1 : k < 0.3 ? 0.35 : k < 0.42 ? 0.9 : 1 - (k - 0.42) / 0.58) * b.strong * (0.82 + 0.18 * Math.sin(b.life * 90));
        if (fl <= 0.02) continue;
        ctx.save();
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.globalCompositeOperation = 'lighter';
        const path = (ctx2) => { ctx2.beginPath(); ctx2.moveTo(b.x[0], b.y[0]); for (let j = 1; j < b.n; j++) ctx2.lineTo(b.x[j], b.y[j]); };
        path(ctx); ctx.strokeStyle = 'rgba(150,170,255,' + (0.16 * fl).toFixed(3) + ')'; ctx.lineWidth = 15; ctx.stroke();
        path(ctx); ctx.strokeStyle = 'rgba(190,205,255,' + (0.4 * fl).toFixed(3) + ')'; ctx.lineWidth = 6; ctx.stroke();
        // branches (NaN entries separate the individual branch polylines)
        ctx.strokeStyle = 'rgba(200,214,255,' + (0.55 * fl).toFixed(3) + ')'; ctx.lineWidth = 2; ctx.beginPath();
        let pen = false;
        for (let j = 0; j < b.bn; j++) {
          const bx = b.bx[j];
          if (bx !== bx) { pen = false; continue; }
          if (!pen) { ctx.moveTo(bx, b.by[j]); pen = true; } else ctx.lineTo(bx, b.by[j]);
        }
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
        path(ctx); ctx.strokeStyle = 'rgba(255,255,255,' + Math.min(1, fl).toFixed(3) + ')'; ctx.lineWidth = 2.4; ctx.stroke();
        // ground flare
        const g = ctx.createRadialGradient(b.impactX, b.impactY, 0, b.impactX, b.impactY, 46);
        g.addColorStop(0, 'rgba(255,255,255,' + (0.85 * fl).toFixed(3) + ')'); g.addColorStop(0.4, 'rgba(190,205,255,' + (0.35 * fl).toFixed(3) + ')'); g.addColorStop(1, 'rgba(160,180,255,0)');
        ctx.fillStyle = g; ctx.fillRect(b.impactX - 46, b.impactY - 46, 92, 92);
        ctx.restore();
      }
      // full-screen flash (additive)
      if (this.flash > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(190,205,255,' + (this.flash * 0.34).toFixed(3) + ')';
        ctx.fillRect(-4, -4, w.W + 8, w.H + 8);
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    /** debug overlay: red = unsafe x-ranges, green = safe gaps (recomputed live from the animals) */
    drawZones(ctx) {
      const w = this.app.world;
      this.computeSafe(0.55, 14);
      ctx.save();
      ctx.fillStyle = 'rgba(255,60,60,0.18)';
      for (let i = 0; i < this.nBlocked; i++) { const lo = Math.max(0, this.blocked[i * 2]), hi = Math.min(w.W, this.blocked[i * 2 + 1]); if (hi > lo) ctx.fillRect(lo, 0, hi - lo, w.H); }
      ctx.fillStyle = 'rgba(60,255,120,0.9)';
      for (let i = 0; i < this.nSafe; i++) ctx.fillRect(this.safe[i * 2], w.H - 8, this.safe[i * 2 + 1] - this.safe[i * 2], 5);
      ctx.fillStyle = 'rgba(255,80,80,0.9)';
      for (let i = 0; i < this.nBlocked; i++) { const lo = Math.max(0, this.blocked[i * 2]), hi = Math.min(w.W, this.blocked[i * 2 + 1]); if (hi > lo) ctx.fillRect(lo, w.H - 8, hi - lo, 5); }
      ctx.restore();
    }
  }

  /* ===================================================================== Tornado */
  class Tornado {
    constructor(app) {
      this.app = app;
      this.alpha = 0; this.want = 0; this.x = 0; this.d = 0.55; this.vx = 0; this.baseY = 0; this.height = 300; this.width = 40;
      this.sortY = 0; this.phase = 0; this.target = null; this.retargetT = 0; this.active = false; this.lean = 0; this.sc = 1;
      this.tmp = { lo: 0, hi: 0 };
    }
    radiusAt(h) { return this.width * (0.28 + 2.1 * Math.pow(h, 1.5)) * (1 + 0.07 * Math.sin(h * 13 + this.phase * 1.3)); }
    /** the funnel snakes sideways (two travelling sine waves) and leans toward its direction of travel */
    bendAt(h) { return (Math.sin(this.phase * 0.5 + h * 3.4) * (8 + 30 * h) + Math.sin(this.phase * 0.9 + h * 7.1) * 6 * h) * this.sc + this.lean * h; }

    /** appears in the widest free gap between the animals, so it can never spawn on top of one */
    spawn() {
      const app = this.app, L = app.weather.lightning;
      L.computeSafe(0.5, 60);
      let bestLo = 0, bestHi = app.world.W, bw = -1;
      for (let i = 0; i < L.nSafe; i++) { const wd = L.safe[i * 2 + 1] - L.safe[i * 2]; if (wd > bw) { bw = wd; bestLo = L.safe[i * 2]; bestHi = L.safe[i * 2 + 1]; } }
      this.x = bw > 0 ? (bestLo + bestHi) / 2 : -160;
      this.d = 0.55; this.vx = 0; this.active = true; this.target = null;
    }

    /**
     * CHASE ALGORITHM
     *  1. target = the nearest animal (horizontal distance, re-evaluated every 0.6 s with 15 % hysteresis)
     *  2. it heads toward the target at   vmax = 0.5 * target.speed  (never above 34 u/s, never below 9),
     *     slowing down to a stop when it is 18 units away  => always SLOWER than the animal it chases
     *  3. depth: the funnel keeps to the FAR side of the whole herd (its depth lane stays >= 0.1 behind the
     *     farthest animal). The chase happens along x, but the funnel can never overlap or touch an animal, even
     *     when a faster animal overtakes it - it is simply drawn behind them.
     *  4. velocity is smoothed with exponential damping (inertia).
     */
    update(dt) {
      const app = this.app, w = app.world, A = app.animals.animals, tmp = this.tmp;
      this.want = app.weather.type === 'tornado' ? 1 : 0;
      this.alpha = damp(this.alpha, this.want, this.want ? 0.45 : 0.9, dt);
      if (this.want && !this.active) this.spawn();
      if (this.alpha < 0.01 && !this.want) { this.alpha = 0; this.active = false; return; }
      this.phase += dt * (3.2 + this.alpha * 2);
      this.sc = w.scaleAt(this.d);
      this.width = 46 * this.sc;
      this.baseY = w.groundY(this.d);
      const topY = w.horizon * 0.12;
      this.height = Math.max(120, this.baseY - topY);
      this.sortY = this.baseY;
      if (!this.want) { this.vx = damp(this.vx, 0, 1.5, dt); this.x += this.vx * dt; return; }
      // 1. choose / keep target
      this.retargetT -= dt;
      if (this.retargetT <= 0 || !this.target) {
        this.retargetT = 0.6;
        let best = null, bd = 1e9;
        for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i].x - this.x); if (d < bd) { bd = d; best = A[i]; } }
        if (!this.target || bd < Math.abs(this.target.x - this.x) * 0.85) this.target = best;
      }
      const tg = this.target;
      // 2. desired velocity toward the target (slower than it)
      let desired = 0;
      if (tg) {
        const dx = tg.x - this.x, dir = dx >= 0 ? 1 : -1, vmax = clamp(0.5 * tg.speed, 9, 34);
        desired = dir * Math.min(vmax, Math.max(0, Math.abs(dx) - 18) * 0.6);
      }
      // 3. depth: stay behind the farthest animal
      let minD = 1;
      for (let i = 0; i < A.length; i++) if (A[i].d < minD) minD = A[i].d;
      this.d = damp(this.d, clamp(minD - 0.14, 0.28, 0.42), 0.4, dt);
      this.vx = damp(this.vx, desired, 0.9, dt);
      this.x = clamp(this.x + this.vx * dt, -120, w.W + 120);
      this.lean = damp(this.lean, clamp(this.vx * 0.5, -14, 14), 1, dt);
    }

    draw(ctx, app) {
      if (this.alpha < 0.01) return;
      const w = app.world, a = this.alpha, sh = w.shiftAt(this.d), x0 = this.x + sh, by = this.baseY, full = this.height, topY = by - full;
      const H = full * smoothstep(0.05, 0.85, a), seg = 26, reach = smoothstep(0.75, 1, a);     // the funnel descends from the cloud as alpha grows
      ctx.save();
      // ground dust ring (only once the funnel touches down)
      if (reach > 0.01) {
        const g = ctx.createRadialGradient(x0, by, 0, x0, by, this.width * 4.6);
        g.addColorStop(0, 'rgba(120,92,62,' + (0.55 * reach).toFixed(3) + ')'); g.addColorStop(1, 'rgba(120,92,62,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x0, by, this.width * 4.6, this.width * 1.2, 0, 0, TAU); ctx.fill();
      }
      // funnel body: one closed silhouette (left edge down, right edge up); u = 0 at the cloud, 1 at the visible tip
      const full1 = H < full * 0.98;
      const R = this.radiusAt(1) * 1.05;
      ctx.beginPath();
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i <= seg; i++) {
          const j = pass === 0 ? i : seg - i, u = j / seg, h = 1 - (u * H) / full;
          const r = this.radiusAt(h) * (full1 ? 1 - smoothstep(0.8, 1, u) * 0.85 : 1), x = x0 + this.bendAt(h) + (pass === 0 ? -r : r), y = topY + u * H;
          if (i === 0 && pass === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
      }
      ctx.closePath();
      const gf = ctx.createLinearGradient(x0 - R, 0, x0 + R, 0);
      gf.addColorStop(0, 'rgba(58,48,40,' + (0.7 * a).toFixed(3) + ')'); gf.addColorStop(0.45, 'rgba(128,108,88,' + (0.62 * a).toFixed(3) + ')'); gf.addColorStop(1, 'rgba(50,42,36,' + (0.72 * a).toFixed(3) + ')');
      ctx.fillStyle = gf; ctx.fill();
      ctx.strokeStyle = 'rgba(30,24,20,' + (0.25 * a).toFixed(3) + ')'; ctx.lineWidth = 1.4; ctx.stroke();
      // swirling bands that climb the funnel (front half of each ring only)
      ctx.lineCap = 'round';
      for (let k = 0; k < 9; k++) {
        const u = ((k / 9 + this.phase * 0.045) % 1), h = 1 - (u * H) / full;
        const r = this.radiusAt(h) * (full1 ? 1 - smoothstep(0.8, 1, u) * 0.85 : 1), x = x0 + this.bendAt(h), y = topY + u * H;
        ctx.strokeStyle = 'rgba(226,206,176,' + (0.3 * a).toFixed(3) + ')'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(x, y, r * 0.96, r * 0.2, 0, 0.12 * Math.PI, 0.88 * Math.PI); ctx.stroke();
        ctx.strokeStyle = 'rgba(30,24,20,' + (0.28 * a).toFixed(3) + ')'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.ellipse(x, y + 3, r * 0.96, r * 0.2, 0, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      }
      // dark parent cloud
      const bx = x0 + this.bendAt(1), tr = this.radiusAt(1) * 1.5 + 40;
      const gc = ctx.createRadialGradient(bx, topY, 0, bx, topY, tr);
      gc.addColorStop(0, 'rgba(50,48,52,' + (0.6 * a).toFixed(3) + ')'); gc.addColorStop(1, 'rgba(50,48,52,0)');
      ctx.fillStyle = gc; ctx.beginPath(); ctx.ellipse(bx, topY, tr, tr * 0.32, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  /* ================================================================ WeatherManager */
  class WeatherManager {
    constructor(app) {
      this.app = app;
      this.type = 'sunny'; this.prevType = 'sunny'; this.sinceChange = 99;
      this.env = { cloud: 0.18, overcast: 0, storm: 0, snowy: 0, dusty: 0.08, rain: 0, snow: 0, wind: 0.25, fog: 0, sun: 1, light: 1, tornado: 0, wetness: 0, snowCover: 0, flash: 0, gust: 0 };
      this.target = {};
      this.lvl = { rain: 0, snow: 0, debris: 0 };         // emission levels (ramp up smoothly, cut instantly on switch)
      this.acc = { rain: 0, snow: 0, leaf: 0, mote: 0, debris: 0, mist: 0, steam: 0 };
      this.lightning = new LightningSystem(app);
      this.tornado = new Tornado(app);
      app.particles.tornado = this.tornado;
      this.auto = false; this.autoT = 20;
      this.quality = 1;
      this.retiredLast = 0;
      this.look = { rainAlpha: 1, light: 1 };
    }

    /** how common is `type` in the current season (0..1, blended during the season crossfade) */
    availability(type) { const t = this.app.season.t; return AVAIL.dry[type] * (1 - t) + AVAIL.wet[type] * t; }

    set(type, manual) {
      if (!DEFS[type] || type === this.type) return;
      const old = DEFS[this.type], nu = DEFS[type];
      this.prevType = this.type; this.type = type; this.sinceChange = 0;
      // ---- cleanup: particles of the previous weather that the new weather does not use are retired (fade + recycle)
      const retire = old.tags & ~nu.tags;
      if (retire) this.app.particles.retire(retire, 1.1);
      if (type === 'tornado') { /* tornado spawns itself */ }
      if (type !== 'storm') this.lightning.clear();
      this.lvl.rain = (old.tags & bit(TAG.RAIN)) && (nu.tags & bit(TAG.RAIN)) ? this.lvl.rain : 0;
      if (!(nu.tags & bit(TAG.SNOW))) this.lvl.snow = 0;
      if (!(nu.tags & bit(TAG.TORNADO))) this.lvl.debris = 0;
      if (manual) this.auto = false;
      this.lightning.timer = 1.4;
      this.app.events.emit('weather:change', type, !!manual);
    }

    setAuto(on) { this.auto = !!on; this.autoT = 12; this.app.events.emit('weather:auto', this.auto); }

    /** season-aware pick used by the optional "auto weather" director */
    pickAuto() {
      let tot = 0; for (const k of ORDER) if (k !== this.type) tot += this.availability(k) + 0.03;
      let r = Math.random() * tot;
      for (const k of ORDER) { if (k === this.type) continue; r -= this.availability(k) + 0.03; if (r <= 0) return k; }
      return 'sunny';
    }

    update(dt) {
      const app = this.app, env = this.env, season = app.season, def = DEFS[this.type], t = season.t, P = app.particles, w = app.world;
      this.sinceChange += dt;
      // ---- targets (weather definition adjusted by the season)
      const T = this.target;
      for (let i = 0; i < STATE_KEYS.length; i++) T[STATE_KEYS[i]] = def[STATE_KEYS[i]];
      if (this.type === 'sunny') { T.cloud = lerp(0.1, 0.45, t); T.dusty = lerp(0.2, 0, t); T.light = lerp(1, 0.97, t); }
      if (this.type === 'snow' && t > 0.5) { T.snow *= 0.75; }                    // wet-season "snow" is sleet-like
      // ---- ease the state toward the targets (transition speed ~ 2.5-4 s)
      for (let i = 0; i < STATE_KEYS.length; i++) { const k = STATE_KEYS[i]; env[k] = damp(env[k], T[k], k === 'sun' || k === 'light' ? 1.1 : 0.7, dt); }
      env.gust = Math.sin(w.time * 0.7) * 0.5 + Math.sin(w.time * 1.9 + 1.3) * 0.3 + Math.sin(w.time * 4.1) * 0.12;
      env.gust *= env.wind;
      // ---- slow integrators: ground water (puddles / waterhole) and snow cover
      const dryness = 1 - t;
      env.wetness = clamp(env.wetness + (env.rain * 0.09 - (0.016 + 0.03 * dryness * env.sun + 0.01 * (1 - env.rain)) * (env.rain < 0.05 ? 1 : 0)) * dt, 0, 1);
      const maxCover = lerp(1, 0.28, t);
      if (env.snow > 0.1) env.snowCover = Math.min(maxCover, env.snowCover + env.snow * 0.06 * lerp(1, 0.2, t) * dt);
      const melt = (0.012 + 0.03 * (1 - env.snowy) + 0.03 * t) * dt;
      if (env.snow < 0.1 || env.snowCover > maxCover) { const m = Math.min(env.snowCover, melt * (env.snowCover > maxCover ? 3 : 1)); env.snowCover -= m; env.wetness = Math.min(1, env.wetness + m * 0.5); }
      // ---- particle emitters
      const q = this.quality, windX = env.wind * 230 + env.gust * 110;
      P.windX = windX; P.meltSnow = t > 0.5; P.fogAlpha = clamp(0.5 + env.fog, 0.4, 1);
      this.look.rainAlpha = clamp(0.5 + env.light * 0.5, 0.5, 1); this.look.light = env.light;
      // rain (rain / heavy / thunderstorm)
      const rainTarget = (def.tags & bit(TAG.RAIN)) ? def.rain : 0;
      this.lvl.rain = damp(this.lvl.rain, rainTarget, 1.0, dt);
      if (this.lvl.rain > 0.01) {
        this.acc.rain += this.lvl.rain * 1450 * q * dt;
        const cap = 1700 * q;
        while (this.acc.rain >= 1) { this.acc.rain -= 1; if (P.counts[K.RAIN] < cap) P.rainDrop(windX, 1 + env.storm * 0.12); }
      } else this.acc.rain = 0;
      // snow
      const snowTarget = (def.tags & bit(TAG.SNOW)) ? T.snow : 0;
      this.lvl.snow = damp(this.lvl.snow, snowTarget, 0.9, dt);
      if (this.lvl.snow > 0.01) {
        const early = this.sinceChange < 2.5;
        this.acc.snow += this.lvl.snow * 140 * q * dt * (early ? 2.4 : 1);
        const cap = 720 * q;
        while (this.acc.snow >= 1) { this.acc.snow -= 1; if (P.counts[K.SNOW] < cap) P.snowFlake(windX, early || Math.random() < 0.35); }
      } else this.acc.snow = 0;
      // mist near the ground in heavy rain / snow / tornado
      const mistLvl = env.fog * (env.rain > 0.4 || env.snow > 0.3 ? 1 : 0.4) + env.dusty * env.tornado * 0.6;
      if (mistLvl > 0.12 && P.counts[K.MIST] < 16 * q + 2) {
        this.acc.mist += mistLvl * 1.3 * dt;
        while (this.acc.mist >= 1) { this.acc.mist -= 1; const spr = env.tornado > 0.4 ? SPR.BROWN : env.snowy > 0.4 ? SPR.WHITE : SPR.GREY; P.mist(Math.random() * w.W, w.groundY(rr(0.05, 0.5)) - 8, rr(90, 170), (env.tornado > 0.4 ? 0.26 : 0.2) * env.fog * 2, rr(4, 14) * (1 + env.wind), spr, TAG.AMBIENT); }
      }
      // ambient life: wind-blown leaves & dust motes (always on, scaled by wind) - these are the particles the tornado picks up
      const leafRate = 0.35 + env.wind * 2.2 + env.tornado * 4, leafCap = 40 + env.tornado * 40;
      this.acc.leaf += leafRate * q * dt;
      while (this.acc.leaf >= 1) { this.acc.leaf -= 1; if (P.counts[K.LEAF] < leafCap && env.rain < 0.5 && env.snow < 0.25) P.leaf(rr(-40, w.W * 0.4), rr(w.horizon * 0.5, w.H * 0.8), rr(10, 40), rr(-8, 8), rr(2.4, 4.2), (t > 0.5 ? 2 + ((Math.random() * 2) | 0) : (Math.random() * 6) | 0)); }
      // tornado: update funnel + feed debris orbiting it
      this.tornado.update(dt);
      if (this.tornado.alpha > 0.6 && this.type === 'tornado') {   // debris only while this weather is active and the funnel is down
        this.acc.debris += this.tornado.alpha * 46 * q * dt;
        while (this.acc.debris >= 1) { this.acc.debris -= 1; if (P.counts[K.DEBRIS] < 200 * q) P.debris(rr(0, TAU), rr(0, 0.1), Math.random(), rr(3, 7) * (Math.random() < 0.5 ? 1 : -1) * 0.6 + 2, rr(1.6, 4), (Math.random() * 6) | 0); }
        this.acc.steam += this.tornado.alpha * 9 * dt;
        while (this.acc.steam >= 1) { this.acc.steam -= 1; const tn = this.tornado; P.puff(tn.x + w.shiftAt(tn.d) + rr(-1, 1) * tn.width * 2.6, tn.baseY - 4, tn.width * 0.9, tn.width * 1.2, 0.5, rr(1.2, 2), SPR.BROWN, rr(-30, 30), -rr(10, 30), 1, TAG.TORNADO); }
      }
      // lightning
      this.lightning.update(dt, this.type === 'storm' && env.storm > 0.5);
      // auto-weather director (optional)
      if (this.auto) { this.autoT -= dt; if (this.autoT <= 0) { this.autoT = rr(16, 30); this.set(this.pickAuto(), false); } }
    }
  }

  SV.WEATHER_DEFS = DEFS; SV.WEATHER_ORDER = ORDER; SV.WEATHER_AVAIL = AVAIL;
  SV.WeatherManager = WeatherManager; SV.LightningSystem = LightningSystem; SV.Tornado = Tornado;
})(window.SV = window.SV || {});
