/* ==========================================================================
 * weather.js — WeatherManager (6 weathers, smooth cross-fades, auto mode,
 *              ground wetness / snow cover, particle emitters),
 *              LightningSystem (dynamic safe zones — never hits an animal),
 *              Tornado (slow pursuit of the nearest animal, vortex debris)
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { TAU, clamp, lerp, damp, approach, rand, randInt, chance, pick, smoothstep, easeOutCubic } = SV.math;
  const { mix, rgba } = SV.color;
  const PT = SV.PT;
  const M = SV.PT_MASK;

  /* ------------------------------------------------------ definitions */
  SV.WEATHER_ORDER = ['sunny', 'rain', 'heavyRain', 'snow', 'thunderstorm', 'tornado'];
  SV.WEATHER_DEFS = {
    sunny: { label: 'Sunny', rain: 0, snow: 0, wind: 0.14, clouds: 0.24, overcast: 0, cloudShade: 0, sun: 1, fog: 0, lightning: 0, tornado: 0, dust: 0.9, pollen: 1, birds: 1, mist: 0, cold: 0 },
    rain: { label: 'Rain', rain: 0.4, snow: 0, wind: 0.3, clouds: 0.72, overcast: 0.55, cloudShade: 0.42, sun: 0.1, fog: 0.16, lightning: 0, tornado: 0, dust: 0, pollen: 0, birds: 0.35, mist: 0.2, cold: 0.1 },
    heavyRain: { label: 'Heavy Rain', rain: 1, snow: 0, wind: 0.62, clouds: 1, overcast: 0.95, cloudShade: 0.74, sun: 0, fog: 0.55, lightning: 0, tornado: 0, dust: 0, pollen: 0, birds: 0, mist: 1, cold: 0.2 },
    snow: { label: 'Snow', rain: 0, snow: 0.85, wind: 0.22, clouds: 0.86, overcast: 0.78, cloudShade: 0.22, sun: 0.04, fog: 0.32, lightning: 0, tornado: 0, dust: 0, pollen: 0, birds: 0.1, mist: 0, cold: 1 },
    thunderstorm: { label: 'Thunderstorm', rain: 0.78, snow: 0, wind: 0.76, clouds: 1, overcast: 1, cloudShade: 1, sun: 0, fog: 0.3, lightning: 1, tornado: 0, dust: 0, pollen: 0, birds: 0, mist: 0.55, cold: 0.15 },
    tornado: { label: 'Tornado', rain: 0.14, snow: 0, wind: 0.95, clouds: 0.96, overcast: 0.86, cloudShade: 0.85, sun: 0, fog: 0.22, lightning: 0, tornado: 1, dust: 0.4, pollen: 0, birds: 0, mist: 0, cold: 0 },
  };
  const NUM_KEYS = ['rain', 'snow', 'wind', 'clouds', 'overcast', 'cloudShade', 'sun', 'fog', 'lightning', 'tornado', 'dust', 'pollen', 'birds', 'mist', 'cold', 'sleet'];
  const COL_KEYS = ['skyTop', 'skyMid', 'skyHor', 'light'];

  // Sky gradients (top / middle / horizon) and global light (multiply tint).
  const SKY = {
    sunnyDry: [[58, 112, 172], [146, 178, 200], [246, 206, 148]],
    sunnyWet: [[40, 118, 200], [116, 180, 228], [206, 234, 242]],
    rain: [[84, 98, 114], [124, 136, 148], [166, 174, 180]],
    heavyRain: [[46, 54, 64], [74, 82, 92], [106, 112, 118]],
    snow: [[142, 154, 170], [186, 194, 206], [224, 228, 234]],
    thunderstorm: [[20, 22, 36], [44, 44, 64], [84, 78, 96]],
    tornado: [[50, 58, 46], [96, 104, 76], [156, 152, 102]],
  };
  const LIGHT = {
    sunnyDry: [255, 244, 224], sunnyWet: [248, 255, 248], rain: [204, 212, 220], heavyRain: [164, 172, 184],
    snow: [232, 238, 248], thunderstorm: [128, 130, 158], tornado: [176, 182, 152],
  };

  function makeParams() {
    const p = {};
    for (const k of NUM_KEYS) p[k] = 0;
    for (const k of COL_KEYS) p[k] = [0, 0, 0];
    return p;
  }
  function copyParams(src, dst) {
    for (const k of NUM_KEYS) dst[k] = src[k];
    for (const k of COL_KEYS) {
      dst[k][0] = src[k][0];
      dst[k][1] = src[k][1];
      dst[k][2] = src[k][2];
    }
  }
  /** Resolve the target parameters of a weather for the current season blend (0 dry … 1 wet). */
  function resolve(id, sb, out) {
    const d = SV.WEATHER_DEFS[id];
    for (const k of NUM_KEYS) out[k] = d[k] || 0;
    let sky;
    if (id === 'sunny') {
      const a = SKY.sunnyDry;
      const b = SKY.sunnyWet;
      for (let i = 0; i < 3; i++) mix(a[i], b[i], sb, out[COL_KEYS[i]]);
      mix(LIGHT.sunnyDry, LIGHT.sunnyWet, sb, out.light);
      out.dust = d.dust * (1 - sb); // dusty haze only in the dry season
      out.pollen = d.pollen * (0.35 + 0.65 * sb); // insects/pollen thrive in the wet season
    } else {
      sky = SKY[id];
      // dry season: warmer, dustier tint · wet season: cooler, greener tint
      const tint = (1 - sb) * 10;
      for (let i = 0; i < 3; i++) {
        const c = out[COL_KEYS[i]];
        c[0] = clamp(sky[i][0] + tint, 0, 255);
        c[1] = clamp(sky[i][1] + tint * 0.3 + sb * 3, 0, 255);
        c[2] = clamp(sky[i][2] - tint * 0.6 + sb * 4, 0, 255);
      }
      const L = LIGHT[id];
      out.light[0] = L[0];
      out.light[1] = L[1];
      out.light[2] = L[2];
    }
    if (id === 'snow') {
      // snow is "unseasonal" in the wet season: it falls as wet sleet and cannot settle
      out.sleet = sb;
      out.rain = 0.28 * sb;
      out.snow = d.snow * (1 - 0.35 * sb);
    }
    return out;
  }

  // particle types owned by weather (force-recycled when a weather no longer uses them)
  const OWNED = M(PT.RAIN) | M(PT.SNOW) | M(PT.POLLEN) | M(PT.MIST) | M(PT.DEBRIS) | M(PT.LEAF) | M(PT.SPARK);
  const USES = {
    sunny: M(PT.POLLEN) | M(PT.LEAF),
    rain: M(PT.RAIN) | M(PT.MIST) | M(PT.LEAF),
    heavyRain: M(PT.RAIN) | M(PT.MIST) | M(PT.LEAF),
    snow: M(PT.SNOW) | M(PT.RAIN),
    thunderstorm: M(PT.RAIN) | M(PT.MIST) | M(PT.LEAF) | M(PT.SPARK),
    tornado: M(PT.RAIN) | M(PT.DEBRIS) | M(PT.LEAF),
  };

  /* ================================================================ BOLT */
  class Bolt {
    constructor() {
      this.pts = new Float32Array(2 * 42);
      this.n = 0;
      this.branches = [];
      for (let i = 0; i < 4; i++) this.branches.push({ pts: new Float32Array(2 * 12), n: 0 });
      this.nb = 0;
      this.x = 0;
      this.y = 0;
      this.z = 0;
      this.topY = 0;
      this.age = 0;
      this.life = 0.55;
      this.killed = false;
      this.tree = false;
    }
  }

  /* ======================================================== LIGHTNING */
  const BOLT_HALF_W = 52; // max horizontal deviation of channel + branches from the strike x
  const MAIN_HALF_W = 34; // tighter clamp for the main channel
  const SAFETY_MARGIN = 26; // clearance around every creature
  const IMPACT_R = 28; // sparks / glow radius at the contact point
  const BOLT_LIFE = 0.55; // seconds a bolt is visible
  const SWEEP_T = 0.8; // look-ahead (s) used to sweep hazard boxes by each creature's speed
  const MIN_GAP = 6;

  class LightningSystem {
    constructor(world) {
      this.world = world;
      this.pool = new SV.ObjectPool(() => new Bolt(), { initial: 3, max: 4 });
      this.bolts = [];
      this.timer = 2.2;
      this.flash = 0;
      this.cloudFlash = 0;
      this.cloudFlashX = 0;
      this.hazards = [];
      this.hazardCount = 0;
      this.forbidden = [];
      this.forbiddenCount = 0;
      this.safe = [];
      this.safeCount = 0;
      this.debugY = 0;
      this.thunder = new Float32Array(8); // [delay, amp] × 4
      this.stats = { strikes: 0, treeStrikes: 0, sheet: 0, rejected: 0, aborted: 0, hits: 0 };
      this.lastStrike = { x: 0, y: 0, z: 0.5, t: -99 };
      this._sweepT = SWEEP_T;
      this._margin = SAFETY_MARGIN;
      this._push = (x0, y0, x1, y1, speed) => {
        let h = this.hazards[this.hazardCount];
        if (!h) h = this.hazards[this.hazardCount] = { x0: 0, y0: 0, x1: 0, y1: 0 };
        const sweep = speed * this._sweepT;
        const m = this._margin;
        h.x0 = x0 - m - sweep;
        h.x1 = x1 + m + sweep;
        h.y0 = y0 - m;
        h.y1 = y1 + m * 0.5;
        this.hazardCount++;
      };
    }

    /** Gather padded + motion-swept screen-space boxes of EVERY creature (animals, giraffes, birds). */
    collectHazards(sweepT, margin) {
      this._sweepT = sweepT;
      this._margin = margin;
      this.hazardCount = 0;
      this.world.forEachHazard(this._push);
    }

    /**
     * ─── LIGHTNING SAFE-ZONE ALGORITHM ─────────────────────────────────────
     * A bolt comes down from the cloud base and ends at screen-y `ty`, staying
     * within ±BOLT_HALF_W of its strike x (its vertices are clamped to that).
     *  1. Only creatures whose (padded) top edge is above ty+IMPACT_R can be
     *     touched by such a bolt — animals standing entirely in front of /
     *     below the contact point are out of its vertical reach.
     *  2. Each relevant box is projected on the x-axis and widened by
     *     BOLT_HALF_W  → forbidden interval.
     *  3. Intervals are sorted (insertion sort, n is tiny) and swept once to
     *     produce their complement inside the visible strip → safe intervals.
     * Returns the number of safe intervals (stored in this.safe).
     */
    computeSafe(ty) {
      const F = this.forbidden;
      let nf = 0;
      const reach = ty + IMPACT_R;
      for (let i = 0; i < this.hazardCount; i++) {
        const h = this.hazards[i];
        if (h.y0 > reach) continue;
        let iv = F[nf];
        if (!iv) iv = F[nf] = { a: 0, b: 0 };
        iv.a = h.x0 - BOLT_HALF_W;
        iv.b = h.x1 + BOLT_HALF_W;
        nf++;
      }
      for (let i = 1; i < nf; i++) {
        const cur = F[i];
        let j = i - 1;
        while (j >= 0 && F[j].a > cur.a) {
          F[j + 1] = F[j];
          j--;
        }
        F[j + 1] = cur;
      }
      const S = this.safe;
      let ns = 0;
      const xmin = 24;
      const xmax = this.world.W - 24;
      let cursor = xmin;
      for (let i = 0; i < nf && cursor < xmax; i++) {
        const iv = F[i];
        if (iv.b <= cursor) continue;
        if (iv.a > cursor) {
          let s = S[ns];
          if (!s) s = S[ns] = { a: 0, b: 0 };
          s.a = cursor;
          s.b = Math.min(iv.a, xmax);
          if (s.b - s.a >= MIN_GAP) ns++;
        }
        cursor = Math.max(cursor, iv.b);
      }
      if (cursor < xmax) {
        let s = S[ns];
        if (!s) s = S[ns] = { a: 0, b: 0 };
        s.a = cursor;
        s.b = xmax;
        if (s.b - s.a >= MIN_GAP) ns++;
      }
      this.forbiddenCount = nf;
      this.safeCount = ns;
      this.debugY = ty;
      return ns;
    }

    /** Uniform pick over the total safe length (wide gaps are proportionally more likely). */
    pickSafeX() {
      let total = 0;
      for (let i = 0; i < this.safeCount; i++) total += this.safe[i].b - this.safe[i].a;
      let r = Math.random() * total;
      for (let i = 0; i < this.safeCount; i++) {
        const s = this.safe[i];
        const len = s.b - s.a;
        if (r <= len) return s.a + clamp(r, 2, Math.max(2, len - 2));
        r -= len;
      }
      return this.safe[0].a;
    }
    inSafe(x) {
      for (let i = 0; i < this.safeCount; i++) if (x > this.safe[i].a + 4 && x < this.safe[i].b - 4) return true;
      return false;
    }

    strike() {
      const w = this.world;
      this.collectHazards(SWEEP_T, SAFETY_MARGIN);
      // (a) lightning prefers tall acacias when one stands inside a safe zone
      if (chance(0.35)) {
        const start = randInt(0, w.trees.length - 1);
        for (let i = 0; i < w.trees.length; i++) {
          const t = w.trees[(start + i) % w.trees.length];
          const ty = t.topY();
          const tx = w.sx(t.x, t.z);
          if (this.computeSafe(ty) > 0 && this.inSafe(tx) && this.tryBolt(tx, ty, t.z, true)) return;
        }
      }
      // (b) ground strike: random depth first, then progressively farther depths
      const cands = [rand(0.12, 0.95), rand(0.05, 0.6), 0.28, 0.1, 0.02];
      for (const z of cands) {
        const ty = w.zToY(z);
        if (this.computeSafe(ty) === 0) continue;
        if (this.tryBolt(this.pickSafeX(), ty, z, false)) return;
      }
      // (c) no safe ground anywhere → sheet lightning inside the clouds (never reaches the ground)
      this.sheetFlash();
    }

    tryBolt(tx, ty, z, isTree) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const b = this.pool.acquire();
        if (!b) return false;
        this.generate(b, tx, ty, z);
        b.tree = isTree;
        if (this.verify(b)) {
          this.activate(b);
          return true;
        }
        this.pool.release(b);
        this.stats.rejected++;
      }
      return false;
    }

    /** Jagged channel via damped random walk; every vertex clamped inside the safe footprint. */
    generate(b, tx, ty, z) {
      const w = this.world;
      const topY = w.horizonY * 0.12 + rand(-14, 18);
      const sx = tx + rand(-20, 20);
      const N = clamp(Math.round((ty - topY) / 13), 10, 40);
      let off = 0;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        off = clamp(off * 0.55 + rand(-1, 1) * 15, -22, 22);
        const x = clamp(lerp(sx, tx, t) + off * (1 - t * t * t), tx - MAIN_HALF_W, tx + MAIN_HALF_W);
        b.pts[i * 2] = x;
        b.pts[i * 2 + 1] = lerp(topY, ty, t);
      }
      b.pts[N * 2] = tx;
      b.pts[N * 2 + 1] = ty;
      b.n = N + 1;
      b.nb = randInt(1, 3);
      for (let j = 0; j < b.nb; j++) {
        const br = b.branches[j];
        const si = randInt(2, Math.max(3, Math.floor(N * 0.6)));
        let x = b.pts[si * 2];
        let y = b.pts[si * 2 + 1];
        const dir = chance(0.5) ? 1 : -1;
        const m = randInt(4, 10);
        br.pts[0] = x;
        br.pts[1] = y;
        for (let i = 1; i <= m; i++) {
          x = clamp(x + dir * rand(2, 9), tx - BOLT_HALF_W, tx + BOLT_HALF_W);
          y = Math.min(y + rand(7, 14), ty - 8);
          br.pts[i * 2] = x;
          br.pts[i * 2 + 1] = y;
        }
        br.n = m + 1;
      }
      b.x = tx;
      b.y = ty;
      b.z = z;
      b.topY = topY;
      b.age = 0;
      b.life = BOLT_LIFE;
      b.killed = false;
    }

    /** Exact check: no bolt segment and no impact zone may touch any hazard box. */
    verify(b) {
      const H = this.hazards;
      const seg = SV.geom.segmentHitsRect;
      for (let i = 0; i < this.hazardCount; i++) {
        const h = H[i];
        // impact splash zone
        if (b.x + IMPACT_R > h.x0 && b.x - IMPACT_R < h.x1 && b.y + IMPACT_R * 0.5 > h.y0 && b.y - IMPACT_R < h.y1) return false;
        // quick reject: box entirely outside the bolt's footprint
        if (h.x1 < b.x - BOLT_HALF_W || h.x0 > b.x + BOLT_HALF_W) continue;
        const p = b.pts;
        for (let k = 0; k < b.n - 1; k++) {
          if (seg(p[k * 2], p[k * 2 + 1], p[k * 2 + 2], p[k * 2 + 3], h.x0, h.y0, h.x1, h.y1)) return false;
        }
        for (let j = 0; j < b.nb; j++) {
          const br = b.branches[j];
          const q = br.pts;
          for (let k = 0; k < br.n - 1; k++) {
            if (seg(q[k * 2], q[k * 2 + 1], q[k * 2 + 2], q[k * 2 + 3], h.x0, h.y0, h.x1, h.y1)) return false;
          }
        }
      }
      return true;
    }

    activate(b) {
      const w = this.world;
      this.bolts.push(b);
      this.stats.strikes++;
      if (b.tree) this.stats.treeStrikes++;
      this.flash = Math.max(this.flash, 0.9);
      w.particles.spawnSparks(b.x, b.y, b.tree ? 14 : 20);
      if (!b.tree) w.particles.spawnScorch(b.x, b.y, b.z);
      // thunder arrives later for distant strikes
      for (let i = 0; i < 4; i++) {
        if (this.thunder[i * 2] <= 0) {
          this.thunder[i * 2] = 0.2 + (1 - b.z) * 0.9;
          this.thunder[i * 2 + 1] = 0.5 + b.z * 0.6;
          break;
        }
      }
      this.lastStrike.x = b.x;
      this.lastStrike.y = b.y;
      this.lastStrike.z = b.z;
      this.lastStrike.t = w.time;
      w.onLightning(b.x, b.y);
    }

    sheetFlash() {
      this.stats.sheet++;
      this.cloudFlash = 1;
      this.cloudFlashX = rand(0.1, 0.9) * this.world.W;
      this.flash = Math.max(this.flash, 0.4);
    }

    update(dt, intensity) {
      const w = this.world;
      // schedule ground strikes + intra-cloud flicker
      if (intensity > 0.25) {
        this.timer -= dt * intensity;
        if (this.timer <= 0) {
          this.timer = rand(1.6, 4.2);
          this.strike();
        } else if (chance(dt * 0.35 * intensity)) {
          this.cloudFlash = Math.max(this.cloudFlash, rand(0.35, 0.7));
          this.cloudFlashX = rand(0.05, 0.95) * w.W;
        }
      }
      this.flash = Math.max(0, this.flash - dt * 2.6);
      this.cloudFlash = Math.max(0, this.cloudFlash - dt * 3.2);
      for (let i = 0; i < 4; i++) {
        if (this.thunder[i * 2] > 0) {
          this.thunder[i * 2] -= dt;
          if (this.thunder[i * 2] <= 0) w.cam.shake = Math.max(w.cam.shake, this.thunder[i * 2 + 1]);
        }
      }
      if (this.bolts.length === 0) return;
      // live re-verification: a bolt is extinguished the instant anything moves into it
      this.collectHazards(0.12, SAFETY_MARGIN * 0.5);
      for (let i = this.bolts.length - 1; i >= 0; i--) {
        const b = this.bolts[i];
        b.age += dt;
        if (!b.killed && !this.verify(b)) {
          b.killed = true;
          this.stats.aborted++;
        }
        if (b.killed || b.age >= b.life) {
          this.bolts.splice(i, 1);
          this.pool.release(b);
        }
      }
      // Independent audit against the creatures' RAW (unpadded) boxes for every bolt
      // that will be drawn this frame. Counted in stats.hits (shown in the HUD) — stays 0.
      if (this.bolts.length) {
        this.collectHazards(0, 0);
        for (const b of this.bolts) {
          if (!b.killed && this.touches(b)) {
            this.stats.hits++;
            b.killed = true;
          }
        }
      }
    }

    /** True if any segment of the bolt intersects any current hazard box. */
    touches(b) {
      const seg = SV.geom.segmentHitsRect;
      for (let i = 0; i < this.hazardCount; i++) {
        const h = this.hazards[i];
        const p = b.pts;
        for (let k = 0; k < b.n - 1; k++) if (seg(p[k * 2], p[k * 2 + 1], p[k * 2 + 2], p[k * 2 + 3], h.x0, h.y0, h.x1, h.y1)) return true;
        for (let j = 0; j < b.nb; j++) {
          const q = b.branches[j].pts;
          for (let k = 0; k < b.branches[j].n - 1; k++) if (seg(q[k * 2], q[k * 2 + 1], q[k * 2 + 2], q[k * 2 + 3], h.x0, h.y0, h.x1, h.y1)) return true;
        }
      }
      return false;
    }

    /** Release everything (weather change away from storms). */
    clear() {
      for (const b of this.bolts) this.pool.release(b);
      this.bolts.length = 0;
    }

    _strokeBolt(ctx, b) {
      ctx.beginPath();
      const p = b.pts;
      ctx.moveTo(p[0], p[1]);
      for (let k = 1; k < b.n; k++) ctx.lineTo(p[k * 2], p[k * 2 + 1]);
      ctx.stroke();
    }
    _strokeBranches(ctx, b) {
      ctx.beginPath();
      for (let j = 0; j < b.nb; j++) {
        const br = b.branches[j];
        ctx.moveTo(br.pts[0], br.pts[1]);
        for (let k = 1; k < br.n; k++) ctx.lineTo(br.pts[k * 2], br.pts[k * 2 + 1]);
      }
      ctx.stroke();
    }

    /** Cloud illumination + bolts (drawn over the scene, before the light tint). */
    draw(ctx) {
      const w = this.world;
      if (this.cloudFlash > 0.02) {
        const cx = this.cloudFlashX;
        const cy = w.horizonY * 0.18;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 260);
        g.addColorStop(0, 'rgba(200,210,255,' + (0.4 * this.cloudFlash).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(200,210,255,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g;
        ctx.fillRect(cx - 260, cy - 200, 520, 400);
        ctx.globalCompositeOperation = 'source-over';
      }
      if (this.bolts.length === 0) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const b of this.bolts) {
        if (b.killed) continue;
        const t = b.age;
        let a;
        if (t < 0.07) a = 1;
        else if (t < 0.11) a = 0.25;
        else if (t < 0.17) a = 0.95;
        else a = Math.max(0, 1 - (t - 0.17) / (b.life - 0.17));
        // cloud glow at the bolt origin
        const g = ctx.createRadialGradient(b.pts[0], b.topY, 0, b.pts[0], b.topY, 170);
        g.addColorStop(0, 'rgba(210,220,255,' + (0.55 * a).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(210,220,255,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g;
        ctx.fillRect(b.pts[0] - 170, b.topY - 170, 340, 340);
        ctx.strokeStyle = 'rgba(140,160,255,' + (0.25 * a).toFixed(3) + ')';
        ctx.lineWidth = 11;
        this._strokeBolt(ctx, b);
        ctx.strokeStyle = 'rgba(185,200,255,' + (0.5 * a).toFixed(3) + ')';
        ctx.lineWidth = 4.5;
        this._strokeBolt(ctx, b);
        ctx.lineWidth = 2;
        this._strokeBranches(ctx, b);
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.96 * a).toFixed(3) + ')';
        ctx.lineWidth = 1.8;
        this._strokeBolt(ctx, b);
        ctx.lineWidth = 0.9;
        this._strokeBranches(ctx, b);
        // impact glow
        const ig = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, 46);
        ig.addColorStop(0, 'rgba(255,250,230,' + (0.85 * a).toFixed(3) + ')');
        ig.addColorStop(1, 'rgba(255,220,160,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = ig;
        ctx.fillRect(b.x - 46, b.y - 46, 92, 92);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.restore();
    }

    /** Debug overlay: hazard boxes + forbidden (red) / safe (green) intervals at the inspected depth. */
    drawDebug(ctx, active) {
      const w = this.world;
      const ty = this.lastStrike.t > w.time - 3 ? this.lastStrike.y : w.zToY(0.55);
      this.collectHazards(SWEEP_T, SAFETY_MARGIN);
      this.computeSafe(ty);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0,255,255,0.7)';
      ctx.setLineDash([4, 3]);
      for (let i = 0; i < this.hazardCount; i++) {
        const h = this.hazards[i];
        ctx.strokeRect(h.x0, h.y0, h.x1 - h.x0, h.y1 - h.y0);
      }
      ctx.setLineDash([]);
      if (active) {
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = '#ff3b3b';
        for (let i = 0; i < this.forbiddenCount; i++) {
          const f = this.forbidden[i];
          ctx.fillRect(f.a, ty - 2, f.b - f.a, 4);
        }
        ctx.fillStyle = '#39ff7a';
        for (let i = 0; i < this.safeCount; i++) {
          const s = this.safe[i];
          ctx.fillRect(s.a, ty - 1, s.b - s.a, 2);
          ctx.fillRect(s.a, 0, s.b - s.a, 3);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#39ff7a';
        ctx.font = '11px monospace';
        ctx.fillText('lightning safe zones @ depth y=' + ty.toFixed(0), 8, ty - 6);
      }
      ctx.restore();
    }
  }

  /* ============================================================ TORNADO */
  class Tornado {
    constructor(world) {
      this.world = world;
      this.active = false;
      this.state = 'idle';
      this.x = 0;
      this.z = 0.55;
      this.vx = 0;
      this.vg = 0; // velocity in "ground depth units" (z × groundH)
      this.strength = 0;
      this.spin = 1;
      this.time = 0;
      this.target = null;
      this.retargetT = 0;
      this.fleeRadius = 230;
      this.maxSpeed = 27; // deliberately slower than every animal's flee speed
      this.maxAccel = 16;
      this.height = 300;
      this.lean = 0;
      this.dustAcc = 0;
      this.debrisAcc = 0;
    }
    get scale() {
      return this.world.depthScale(this.z);
    }
    get baseY() {
      return this.world.zToY(this.z);
    }
    get screenX() {
      return this.world.sx(this.x, this.z);
    }
    get sortY() {
      return this.baseY + 0.2;
    }
    /** Funnel radius at normalised height hn (0 ground … 1 cloud base). */
    radiusAt(hn) {
      return (7 + 90 * Math.pow(hn, 1.8)) * this.scale * (0.3 + 0.7 * this.strength);
    }
    /** Screen-x of the funnel axis at height hn (sways like a rope, top lags behind). */
    axisX(hn) {
      return this.screenX + Math.sin(this.time * 1.3 + hn * 3.2) * 56 * hn * (1 - hn) * this.scale + this.lean * hn;
    }

    spawn() {
      const w = this.world;
      if (this.active && this.state !== 'dissipating') return;
      if (!this.active) {
        // form over open ground: the sample farthest from every animal
        let bestX = w.W * 0.5;
        let bestD = -1;
        for (let i = 0; i < 14; i++) {
          const x = rand(w.W * 0.12, w.W * 0.88);
          let d = 1e9;
          for (const a of w.allAnimals) d = Math.min(d, Math.abs(a.x - x));
          if (d > bestD) {
            bestD = d;
            bestX = x;
          }
        }
        this.x = bestX;
        this.z = rand(0.5, 0.78);
        this.vx = 0;
        this.vg = 0;
        this.strength = 0;
        this.target = null;
      }
      this.active = true;
      this.state = 'forming';
    }
    dissipate() {
      if (this.active) this.state = 'dissipating';
    }

    /** Nearest visible, grounded animal — with hysteresis so the funnel doesn't dither between two. */
    pickTarget() {
      const w = this.world;
      let best = null;
      let bestD = 1e9;
      let curD = 1e9;
      for (const a of w.allAnimals) {
        if (a.isClimbing() || a.x < 0 || a.x > w.W) continue;
        const d = Math.hypot(a.x - this.x, (a.z - this.z) * w.groundH);
        if (a === this.target) curD = d;
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      if (this.target && curD < 1e8 && bestD > curD * 0.75) return; // keep current prey
      this.target = best;
    }

    update(dt) {
      if (!this.active) return;
      const w = this.world;
      this.time += dt;
      if (this.state === 'forming') {
        this.strength = Math.min(1, this.strength + dt / 3.5);
        if (this.strength >= 1) this.state = 'active';
      } else if (this.state === 'dissipating') {
        this.strength = Math.max(0, this.strength - dt / 3);
        if (this.strength <= 0) {
          this.active = false;
          this.state = 'idle';
          this.target = null;
          return;
        }
      }

      /* ─── TORNADO CHASE ALGORITHM ───────────────────────────────────────
       * 1. Every 0.6 s pick the nearest grounded animal on screen (hysteresis:
       *    only switch if a new one is 25 % closer → no dithering).
       * 2. "Seek" steering on the ground plane (x, depth):
       *       desired  = normalize(target − pos) × maxSpeed
       *       steering = clamp(desired − velocity, maxAccel)
       *    → smooth curved pursuit with inertia instead of a beeline.
       * 3. Low-frequency noise is added so the funnel meanders naturally.
       * 4. |velocity| ≤ maxSpeed (27) which is below every animal's flee speed
       *    (46–150), so it chases but never catches anything.            */
      this.retargetT -= dt;
      if (this.retargetT <= 0) {
        this.retargetT = 0.6;
        this.pickTarget();
      }
      let ax = 0;
      let ag = 0;
      if (this.target && this.state !== 'dissipating') {
        const dx = this.target.x - this.x;
        const dg = (this.target.z - this.z) * w.groundH;
        const d = Math.hypot(dx, dg) || 1;
        ax = (dx / d) * this.maxSpeed - this.vx;
        ag = (dg / d) * this.maxSpeed * 0.7 - this.vg;
        const al = Math.hypot(ax, ag);
        if (al > this.maxAccel) {
          ax *= this.maxAccel / al;
          ag *= this.maxAccel / al;
        }
      }
      ax += SV.noise1(this.time * 0.4 + 11) * 9;
      ag += SV.noise1(this.time * 0.33 + 37) * 6;
      this.vx += ax * dt;
      this.vg += ag * dt;
      const sp = Math.hypot(this.vx, this.vg);
      if (sp > this.maxSpeed) {
        this.vx *= this.maxSpeed / sp;
        this.vg *= this.maxSpeed / sp;
      }
      this.x += this.vx * dt;
      this.z += (this.vg * dt) / w.groundH;
      if (this.x < 70 || this.x > w.W - 70) this.vx *= -0.3;
      this.x = clamp(this.x, 70, w.W - 70);
      this.z = clamp(this.z, 0.4, 0.92);
      this.lean = damp(this.lean, -this.vx * 1.1, 1.4, dt);
      this.spin = 1 + this.strength * 0.4;

      // secondary effects: ground dust skirt + debris lifted into the vortex
      const s = this.strength;
      const ps = w.particles;
      const sc = this.scale;
      const bx = this.screenX;
      const by = this.baseY;
      this.dustAcc += dt * 24 * s;
      while (this.dustAcc >= 1) {
        this.dustAcc -= 1;
        ps.spawnDust(bx + rand(-46, 46) * sc, by - rand(0, 14) * sc, this.z, rand(10, 24) * sc, rand(-34, 34), -rand(6, 26), rand(1.8, 3.4), 0.38);
      }
      this.debrisAcc += dt * 20 * s;
      while (this.debrisAcc >= 1) {
        this.debrisAcc -= 1;
        const p = ps.spawnDebris(bx + rand(-30, 30) * sc, by - rand(0, 10), this.z, randInt(0, 2));
        if (p) {
          p.mode = SV.PMODE.ORBIT;
          p.ang = rand(0, TAU);
          p.rad = rand(8, 34) * sc;
          p.h = rand(0, 16);
          p.maxLife = rand(4, 7);
        }
      }
    }

    draw(ctx) {
      if (!this.active || this.strength <= 0.01) return;
      const w = this.world;
      const s = this.strength;
      const sc = this.scale;
      const baseY = this.baseY;
      const topY = w.horizonY * 0.16;
      const H = baseY - topY;
      this.height = H;
      const forming = this.state === 'forming';
      const reach = forming ? easeOutCubic(Math.min(1, s * 1.15)) : 1;
      const cx = this.axisX(1);
      const alpha = this.state === 'dissipating' ? s : Math.min(1, s * 1.6);

      // rotating wall cloud
      ctx.save();
      ctx.fillStyle = 'rgba(46,48,54,' + (0.5 * alpha).toFixed(3) + ')';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = this.time * 0.7 * this.spin + i * 0.785;
        const ex = cx + Math.cos(a) * 110 * sc;
        const ey = topY - 6 + Math.sin(a) * 12;
        ctx.moveTo(ex + 70 * sc, ey);
        ctx.ellipse(ex, ey, 70 * sc, 20, 0, 0, TAU);
      }
      ctx.fill();

      // funnel body
      const N = 26;
      const bottomHn = 1 - reach; // forming: the funnel grows downward from the cloud
      const g = ctx.createLinearGradient(this.screenX - 70 * sc, 0, this.screenX + 70 * sc, 0);
      g.addColorStop(0, 'rgba(66,60,54,' + (0.9 * alpha).toFixed(3) + ')');
      g.addColorStop(0.42, 'rgba(150,140,124,' + (0.85 * alpha).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(56,52,48,' + (0.9 * alpha).toFixed(3) + ')');
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const hn = lerp(bottomHn, 1, i / N);
        const r = this.radiusAt(hn) * (1 + 0.06 * Math.sin(this.time * 9 + hn * 20));
        const x = this.axisX(hn) - r;
        const y = baseY - H * hn;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = N; i >= 0; i--) {
        const hn = lerp(bottomHn, 1, i / N);
        const r = this.radiusAt(hn) * (1 + 0.06 * Math.sin(this.time * 9 + hn * 20 + 1.5));
        ctx.lineTo(this.axisX(hn) + r, baseY - H * hn);
      }
      ctx.closePath();
      ctx.fill();

      // darker condensation core (gives the cone volume)
      ctx.fillStyle = 'rgba(48,44,40,' + (0.35 * alpha).toFixed(3) + ')';
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const hn = lerp(bottomHn, 1, i / N);
        const r = this.radiusAt(hn) * 0.38;
        const x = this.axisX(hn) + this.radiusAt(hn) * 0.18 - r;
        if (i === 0) ctx.moveTo(x, baseY - H * hn);
        else ctx.lineTo(x, baseY - H * hn);
      }
      for (let i = N; i >= 0; i--) {
        const hn = lerp(bottomHn, 1, i / N);
        const r = this.radiusAt(hn) * 0.38;
        ctx.lineTo(this.axisX(hn) + this.radiusAt(hn) * 0.18 + r, baseY - H * hn);
      }
      ctx.closePath();
      ctx.fill();

      // rotating striations (front half of elliptical rings)
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass === 0 ? 'rgba(36,32,28,' + (0.55 * alpha).toFixed(3) + ')' : 'rgba(205,195,176,' + (0.35 * alpha).toFixed(3) + ')';
        ctx.lineWidth = (pass === 0 ? 2.2 : 1.2) * sc + 0.4;
        ctx.beginPath();
        for (let j = 0; j < 18; j++) {
          const hn = lerp(bottomHn, 1, (j + 0.5 + pass * 0.5) / 18.5);
          const r = this.radiusAt(hn) * 0.98;
          const y = baseY - H * hn;
          const a0 = (this.time * 5.5 * this.spin + j * 0.9 + pass * 1.6) % Math.PI;
          const ax = this.axisX(hn);
          ctx.moveTo(ax + Math.cos(a0) * r, y + Math.sin(a0) * r * 0.22);
          ctx.ellipse(ax, y, r, r * 0.22, 0, a0, a0 + 1.2);
        }
        ctx.stroke();
      }

      // ground debris skirt
      if (reach > 0.95) {
        const R = 96 * sc;
        const dg = ctx.createRadialGradient(this.screenX, baseY - 10 * sc, 0, this.screenX, baseY - 10 * sc, R);
        dg.addColorStop(0, 'rgba(126,100,72,' + (0.75 * alpha).toFixed(3) + ')');
        dg.addColorStop(0.55, 'rgba(126,100,72,' + (0.4 * alpha).toFixed(3) + ')');
        dg.addColorStop(1, 'rgba(126,100,72,0)');
        ctx.fillStyle = dg;
        ctx.beginPath();
        ctx.ellipse(this.screenX, baseY - 10 * sc, R, 34 * sc, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    drawDebug(ctx) {
      if (!this.active || !this.target) return;
      const t = this.target;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,200,0,0.85)';
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(this.screenX, this.baseY);
      ctx.lineTo(t.sx, t.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // flee boundary: animals use d = hypot(dx, 1.6·dy) < fleeRadius
      ctx.strokeStyle = 'rgba(255,120,0,0.5)';
      ctx.beginPath();
      ctx.ellipse(this.screenX, this.baseY, this.fleeRadius, this.fleeRadius / 1.6, 0, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,200,0,0.9)';
      ctx.font = '11px monospace';
      ctx.fillText('tornado → ' + t.label, this.screenX + 8, this.baseY + 14);
      ctx.restore();
    }
  }

  /* ==================================================== WEATHER MANAGER */
  class WeatherManager extends SV.Emitter {
    constructor(world) {
      super();
      this.world = world;
      this.current = 'sunny';
      this.previous = 'sunny';
      this.params = makeParams();
      this.from = makeParams();
      this.to = makeParams();
      resolve('sunny', world.season.blend, this.params);
      copyParams(this.params, this.from);
      copyParams(this.params, this.to);
      this.t = 1;
      this.ease = 1;
      this.duration = 3.2;
      this.auto = true;
      this.autoTimer = 20;
      this.time = 0;
      this.windX = 0;
      this.windStrength = 0;
      this.wetness = 0;
      this.snowCover = 0;
      this.changes = 0;
      this.cleanupPending = false;
      this.acc = new Float64Array(8);
      this.lightning = new LightningSystem(world);
      this.tornado = new Tornado(world);
    }

    get def() {
      return SV.WEATHER_DEFS[this.current];
    }
    availabilityOf(id, season) {
      return SV.WEATHER_AVAILABILITY[season || this.world.season.current][id];
    }
    get unseasonal() {
      return this.availabilityOf(this.current) === 'none';
    }

    set(id, source) {
      if (!SV.WEATHER_DEFS[id]) return;
      if (source === 'user' && this.auto) this.setAuto(false);
      if (id === this.current) return;
      copyParams(this.params, this.from); // snapshot → transitions stay continuous even mid-fade
      this.previous = this.current;
      this.current = id;
      this.t = 0;
      this.changes++;
      this.cleanupPending = true;
      if (id === 'tornado') this.tornado.spawn();
      else this.tornado.dissipate();
      this.emit('change', { id, previous: this.previous, source: source || 'user' });
    }

    setAuto(on) {
      this.auto = !!on;
      if (this.auto) this.autoTimer = rand(14, 22);
      this.emit('auto', this.auto);
    }

    /** Weighted random pick using the current season's availability table. */
    pickAuto() {
      const avail = SV.WEATHER_AVAILABILITY[this.world.season.current];
      const W = SV.AVAILABILITY_WEIGHT;
      let total = 0;
      for (const id of SV.WEATHER_ORDER) if (id !== this.current) total += W[avail[id]];
      let r = Math.random() * total;
      for (const id of SV.WEATHER_ORDER) {
        if (id === this.current) continue;
        r -= W[avail[id]];
        if (r <= 0) return id;
      }
      return 'sunny';
    }

    onSeasonChange() {
      if (this.auto && this.unseasonal) {
        this.set(this.pickAuto(), 'auto');
        this.autoTimer = rand(20, 32);
      }
      this.emit('availability');
    }

    _take(i, rate, dt) {
      this.acc[i] += rate * dt;
      const n = Math.floor(this.acc[i]);
      this.acc[i] -= n;
      return Math.min(n, 220);
    }

    update(dt) {
      const w = this.world;
      const sb = w.season.blend;
      this.time += dt;

      // 1) parameter cross-fade (targets re-resolved every frame so season changes flow in)
      resolve(this.current, sb, this.to);
      if (this.t < 1) this.t = Math.min(1, this.t + dt / this.duration);
      this.ease = smoothstep(0, 1, this.t);
      const P = this.params;
      const e = this.ease;
      for (const k of NUM_KEYS) P[k] = lerp(this.from[k], this.to[k], e);
      for (const k of COL_KEYS) mix(this.from[k], this.to[k], e, P[k]);

      // 2) once the cross-fade is complete, recycle every particle the new weather doesn't use
      if (this.t >= 1 && this.cleanupPending) {
        this.cleanupPending = false;
        w.particles.retire(OWNED & ~USES[this.current], 1.5);
        if (P.lightning < 0.01) this.lightning.clear();
      }

      // 3) wind with gusts
      const gust = 0.75 + 0.45 * SV.fbm1(this.time * 0.35 + 3);
      this.windStrength = P.wind * gust;
      this.windX = P.wind * 150 * gust;

      // 4) integrated ground state (secondary effects)
      const rainK = P.rain + P.mist * 0.15;
      const wetTarget = Math.max(clamp(rainK * 1.25, 0, 1), sb * 0.12);
      const wetRate = wetTarget > this.wetness ? 0.08 * (0.3 + rainK) : 0.012 + P.sun * 0.025 * (1.2 - sb * 0.5);
      this.wetness = approach(this.wetness, wetTarget, wetRate * dt);
      const snowTarget = P.snow > 0.1 ? clamp(1 - P.sleet * 0.88, 0, 1) : 0;
      const snowRate = snowTarget > this.snowCover ? 0.035 * P.snow : 0.02 + P.sun * 0.03 + P.rain * 0.05;
      this.snowCover = approach(this.snowCover, snowTarget, snowRate * dt);
      w.particles.sleet = P.sleet;

      // 5) emitters
      this.emitParticles(dt);

      // 6) lightning + tornado
      this.lightning.update(dt, P.lightning);
      this.tornado.update(dt);

      // 7) auto weather (season-weighted)
      if (this.auto) {
        this.autoTimer -= dt;
        if (this.autoTimer <= 0) {
          this.autoTimer = rand(22, 34);
          this.set(this.pickAuto(), 'auto');
        }
      }
    }

    emitParticles(dt) {
      const w = this.world;
      const ps = w.particles;
      const P = this.params;
      const W = w.W;
      const q = ps.budgetScale;
      const widthK = (W + 200) / 1000;
      const wind = this.windX;

      // rain — spawn position pre-compensates wind drift so coverage stays uniform
      let n = this._take(0, P.rain * 1500 * widthK * q, dt);
      for (let i = 0; i < n; i++) {
        const z = Math.random();
        const vy = (620 + 520 * z) * (0.9 + Math.random() * 0.2) * (0.85 + P.rain * 0.25);
        const vx = wind * (0.5 + 0.5 * z);
        const fall = (w.zToY(z) + 40) / vy;
        ps.spawnRain(rand(-60, W + 60) - vx * fall, -rand(10, 60), z, vx, vy);
      }
      // snow / sleet
      n = this._take(1, P.snow * 120 * widthK * q, dt);
      for (let i = 0; i < n; i++) {
        const z = Math.random();
        const fall = w.zToY(z) / (22 + z * 46 + 6);
        ps.spawnSnow(rand(-60, W + 60) - wind * (0.35 + 0.65 * z) * fall, -rand(5, 40), z);
      }
      // low mist / spray in heavy rain
      n = this._take(2, P.mist * 14 * widthK * q, dt);
      for (let i = 0; i < n; i++) {
        const z = rand(0.15, 1);
        ps.spawnMist(rand(-40, W + 40), w.zToY(z) - rand(0, 10), z);
      }
      // dry-season dust haze drifting with the wind
      n = this._take(3, P.dust * 5 * widthK * q, dt);
      for (let i = 0; i < n; i++) {
        const z = rand(0.05, 1);
        ps.spawnDust(rand(-60, W), w.zToY(z) - rand(0, 18), z, rand(14, 32) * w.depthScale(z), wind * 0.3 + rand(4, 14), -rand(2, 8), rand(4, 7), rand(0.08, 0.16));
      }
      // pollen / insects glinting in the sun
      n = this._take(4, P.pollen * 7 * widthK * q, dt);
      for (let i = 0; i < n; i++) ps.spawnPollen(rand(0, W), w.horizonY + rand(10, w.groundH * 0.85), w.season.blend < 0.5);
      // leaves torn from the acacias by strong wind
      const leafRate = Math.pow(Math.max(0, P.wind - 0.3), 1.4) * 26 * q;
      n = this._take(5, leafRate, dt);
      for (let i = 0; i < n; i++) {
        const t = pick(w.trees);
        const k = t.scale;
        const sb = w.season.localBlend(t.xf);
        const col = Math.random() < sb ? 0 : chance(0.5) ? 1 : 2;
        ps.spawnLeaf(w.sx(t.x, t.z) + rand(-t.R, t.R) * k, w.zToY(t.z) - t.H * k + rand(-6, 10), Math.min(1, t.z + rand(0, 0.15)), col);
      }
    }
  }

  SV.WeatherManager = WeatherManager;
  SV.LightningSystem = LightningSystem;
  SV.Tornado = Tornado;
  SV.LIGHTNING_CONST = { BOLT_HALF_W, SAFETY_MARGIN, IMPACT_R, BOLT_LIFE, SWEEP_T };
})();
