'use strict';
/* ==========================================================================
 * weather.js — WeatherManager (6 weather types), Lightning (pooled bolts +
 * animal-aware safe zone) and Tornado (chases the nearest animal).
 * ========================================================================== */

/** Numeric parameters that are smoothly interpolated whenever the weather changes. */
const NUM_KEYS = ['overcast', 'dark', 'fog', 'rain', 'snow', 'wind', 'cloud', 'speed', 'cohesion', 'rest', 'action', 'climb', 'scatter', 'motes'];

/*
 * Weather table.
 *  visual : overcast / dark / fog / wind / cloud, rain (drops/s), snow (flakes/s)
 *  ecology: speed (walk speed ×), cohesion (>1 = tighter groups), rest (rest probability ×),
 *           action (drink / trumpet / playfulness ×), climb (leopard tree-climbing ×),
 *           scatter (1 = animals are fleeing)
 */
const WEATHER = {
  sunny: {
    name: 'Sunny', icon: '☀️', overcast: 0, dark: 0, fog: 0, rain: 0, snow: 0, wind: 0.25, cloud: 0.2, motes: 26,
    speed: 1.0, cohesion: 1.0, rest: 1.0, action: 1.0, climb: 1.0, scatter: 0, bolts: 0, tornado: 0,
    ovTop: [110, 130, 150], ovBot: [190, 200, 210], kinds: [PK.MOTE],
  },
  rain: {
    name: 'Rain', icon: '🌦️', overcast: 0.6, dark: 0.25, fog: 0.2, rain: 420, snow: 0, wind: 0.5, cloud: 0.8, motes: 0,
    speed: 0.85, cohesion: 1.15, rest: 1.3, action: 1.2, climb: 1.3, scatter: 0, bolts: 0, tornado: 0,
    ovTop: [92, 106, 128], ovBot: [158, 170, 184], kinds: [PK.RAIN, PK.SPLASH, PK.RIPPLE],
  },
  heavy: {
    name: 'Heavy Rain', icon: '🌧️', overcast: 0.88, dark: 0.5, fog: 0.4, rain: 1000, snow: 0, wind: 0.8, cloud: 1, motes: 0,
    speed: 0.55, cohesion: 1.5, rest: 1.9, action: 0.7, climb: 2.0, scatter: 0, bolts: 0, tornado: 0,
    ovTop: [58, 68, 88], ovBot: [112, 124, 142], kinds: [PK.RAIN, PK.SPLASH, PK.RIPPLE],
  },
  snow: {
    name: 'Snow', icon: '❄️', overcast: 0.75, dark: 0.12, fog: 0.45, rain: 0, snow: 130, wind: 0.35, cloud: 0.9, motes: 0,
    speed: 0.45, cohesion: 1.6, rest: 1.7, action: 0.5, climb: 0.6, scatter: 0, bolts: 0, tornado: 0,
    ovTop: [168, 182, 202], ovBot: [226, 232, 240], kinds: [PK.SNOW],
  },
  thunder: {
    name: 'Thunderstorm', icon: '⛈️', overcast: 1, dark: 0.62, fog: 0.3, rain: 850, snow: 0, wind: 1.0, cloud: 1, motes: 0,
    speed: 0.7, cohesion: 1.9, rest: 0.8, action: 1.5, climb: 2.6, scatter: 0, bolts: 1, tornado: 0,
    ovTop: [38, 44, 64], ovBot: [92, 100, 120], kinds: [PK.RAIN, PK.SPLASH, PK.RIPPLE],
  },
  tornado: {
    name: 'Tornado', icon: '🌪️', overcast: 0.95, dark: 0.5, fog: 0.3, rain: 0, snow: 0, wind: 1.6, cloud: 1, motes: 0,
    speed: 1.5, cohesion: 0.5, rest: 0, action: 0.15, climb: 0.3, scatter: 1, bolts: 0, tornado: 1,
    ovTop: [80, 86, 62], ovBot: [158, 152, 112], kinds: [PK.DEBRIS],
  },
};
const WEATHER_ORDER = ['sunny', 'rain', 'heavy', 'snow', 'thunder', 'tornado'];

/* How likely each weather is in "auto" mode, per season. */
const WEATHER_WEIGHTS = {
  dry: { sunny: 6, rain: 1.5, heavy: 0.5, snow: 0.25, thunder: 1, tornado: 1.2 },
  wet: { sunny: 2.5, rain: 4, heavy: 3, snow: 0.6, thunder: 3, tornado: 0.7 },
};

/* ==========================================================================
 * Tornado
 * ==========================================================================
 * Chase algorithm (see update()):
 *   1. Every frame pick the NEAREST visible animal (|dx| + 0.6·|dy|).
 *   2. Steer horizontally toward it with a *slow* max speed (≈26 u/s) — slower
 *      than every animal's weather-boosted speed, so it can never catch one.
 *   3. Keep a stand-off distance of ~110 u: closer than that it backs off.
 *   4. Its depth lane slowly follows the target's lane.
 * Animals within ~380 u get `panic` (speed boost + they move to another lane).
 */
class Tornado {
  constructor(world) {
    this.world = world;
    this.active = false; this.intensity = 0;
    this.x = 0; this.y = 0; this.vx = 0; this.t = 0;
    this.height = 300; this.target = null; this.maxSpeed = 26;
    this._l = new Float32Array(2 * 21); this._r = new Float32Array(2 * 21);
  }
  start() {
    if (this.active) return;
    const w = this.world;
    this.active = true; this.intensity = 0; this.vx = 0;
    // enter from the left or right edge region, whichever is the farther from the animals' centre
    this.x = w.W * (Math.random() < 0.5 ? 0.1 : 0.9);
    this.y = w.H * 0.8;
  }
  xAt(k) { return this.x + Math.sin(this.t * 2 + k * 5) * 14 * k + clamp(this.vx * 0.9, -30, 30) * k * 1.4; }
  radiusAt(k) { return (6 + 80 * Math.pow(k, 1.5)) * this.intensity; }

  update(dt, on) {
    if (!this.active) return;
    const w = this.world;
    this.t += dt;
    this.intensity = on ? Math.min(1, this.intensity + dt / 3) : Math.max(0, this.intensity - dt / 2);
    if (!on && this.intensity <= 0) { this.active = false; this.target = null; return; }
    this.height = Math.max(120, this.y - w.H * 0.13);
    if (!on) { this.vx = damp(this.vx, 0, 1, dt); this.x += this.vx * dt; return; }

    // 1. nearest visible animal
    let best = null, bd = 1e9;
    const list = w.animals;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.x < -60 || a.x > w.W + 60) continue;
      const d = Math.abs(a.x - this.x) + Math.abs(a.y - this.y) * 0.6;
      if (d < bd) { bd = d; best = a; }
    }
    this.target = best;
    if (best) {
      // 2./3. slow steering with stand-off distance
      const dx = best.x - this.x, dist = Math.abs(dx), standoff = 110;
      let desired = 0;
      if (dist > standoff) desired = Math.sign(dx) * this.maxSpeed * (0.55 + 0.45 * Math.min(dist / 400, 1));
      else desired = -Math.sign(dx) * 10;
      this.vx = damp(this.vx, desired, 0.9, dt);
      // 4. lane follows the target's depth slowly
      this.y = damp(this.y, clamp(best.y, w.H * 0.7, w.H * 0.9), 0.35, dt);
    } else this.vx = damp(this.vx, 0, 1, dt);
    this.x += this.vx * dt + Math.sin(this.t * 1.7) * 6 * dt;
    this.x = clamp(this.x, -80, w.W + 80);
  }

  get sortY() { return this.y; }

  draw(ctx) {
    const I = this.intensity;
    if (I < 0.02) return;
    const N = 20, t = this.t, L = this._l, R = this._r;
    ctx.save();
    // dust skirt at the base
    ctx.fillStyle = 'rgba(96,80,62,0.30)'; ell(ctx, this.x, this.y, 88 * I, 15 * I); ctx.fill();
    ctx.fillStyle = 'rgba(130,112,88,0.24)'; ell(ctx, this.x, this.y - 6, 56 * I, 10 * I); ctx.fill();
    for (let i = 0; i <= N; i++) {
      const k = i / N, cx = this.xAt(k), r = this.radiusAt(k) + 2.5, cy = this.y - k * this.height;
      L[2 * i] = cx - r; L[2 * i + 1] = cy; R[2 * i] = cx + r; R[2 * i + 1] = cy;
    }
    const body = (shrink, fill) => {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) { const cx = (L[2 * i] + R[2 * i]) / 2, h = (R[2 * i] - L[2 * i]) / 2 * shrink; i ? ctx.lineTo(cx - h, L[2 * i + 1]) : ctx.moveTo(cx - h, L[2 * i + 1]); }
      for (let i = N; i >= 0; i--) { const cx = (L[2 * i] + R[2 * i]) / 2, h = (R[2 * i] - L[2 * i]) / 2 * shrink; ctx.lineTo(cx + h, R[2 * i + 1]); }
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    };
    body(1, `rgba(92,86,84,${0.5 * I})`);
    body(0.6, `rgba(52,48,50,${0.34 * I})`);
    // swirling bands
    ctx.strokeStyle = `rgba(232,222,206,${0.3 * I})`; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 1; i <= N; i++) {
      const k = i / N, cx = this.xAt(k), r = this.radiusAt(k) + 2.5, cy = this.y - k * this.height;
      const a0 = t * 6 + k * 11;
      ctx.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r * 0.21);
      ctx.ellipse(cx, cy, r, Math.max(0.5, r * 0.21), 0, a0, a0 + 2.4);
    }
    ctx.stroke();
    ctx.strokeStyle = `rgba(40,36,38,${0.25 * I})`;
    ctx.beginPath();
    for (let i = 2; i <= N; i += 2) {
      const k = i / N, cx = this.xAt(k), r = this.radiusAt(k) + 2.5, cy = this.y - k * this.height;
      const a0 = t * 6 + k * 11 + 3.2;
      ctx.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r * 0.21);
      ctx.ellipse(cx, cy, r, Math.max(0.5, r * 0.21), 0, a0, a0 + 2);
    }
    ctx.stroke();
    // merge into the cloud deck
    ctx.fillStyle = `rgba(48,46,52,${0.4 * I})`;
    ell(ctx, this.xAt(1), this.y - this.height, this.radiusAt(1) * 1.15 + 6, 14 * I + 2); ctx.fill();
    ctx.restore();
  }
}

/* ==========================================================================
 * Lightning
 * ==========================================================================
 * SAFE-ZONE ALGORITHM
 *   An animal "owns" the horizontal interval
 *       [ x + hbL·s − pad ,  x + hbR·s + pad + lookahead ]
 *   (s = its drawn scale, pad = SAFE_MARGIN + SPREAD_BRANCH, lookahead = the
 *   distance it could still travel during the strike). Intervals of all
 *   animals (plus copies shifted by ±P for the wrap-around) are merged;
 *   the *complement* inside the screen is the set of safe gaps. A strike x is
 *   drawn uniformly from the gaps, the bolt is generated with its horizontal
 *   excursion clamped to ±SPREAD_BRANCH, and then every vertex of the bolt is
 *   re-validated against the raw animal boxes. While a bolt is alive a guard
 *   re-checks every frame and aborts the bolt if anything is ever too close.
 *   If no gap exists the storm only produces a cloud-to-cloud flash confined
 *   to the top of the sky, which cannot overlap any animal.
 */
const BOLT_SEG = 18, BOLT_BR = 3, BR_SEG = 8;
const SPREAD_MAIN = 26, SPREAD_BRANCH = 52, SAFE_MARGIN = 18, SAFE_EDGE = 36;
const BOLT_LIFE = 0.42;

class Bolt {
  constructor() {
    this.pts = new Float32Array(2 * (BOLT_SEG + 1));
    this.br = [];
    for (let i = 0; i < BOLT_BR; i++) this.br.push({ pts: new Float32Array(2 * (BR_SEG + 1)), n: 0 });
    this.reset();
  }
  reset() { this.n = 0; this.nb = 0; this.life = 0; this.maxLife = 1; this.ground = false; this.gx = 0; this.gy = 0; }
}

class Lightning {
  constructor(world) {
    this.world = world;
    this.pool = new ObjectPool(() => new Bolt(), (b) => b.reset(), 4);
    this.bolts = [];
    this.timer = rand(2, 4);
    this.pending = false; this.warn = 0;
    this.flash = 0; this.glow = 0;
    this.strikes = 0; this.aborted = 0; this.cloudFlashes = 0;
  }

  cancel() {
    this.pending = false;
    for (const b of this.bolts) b.life = Math.min(b.life, 0.08);
  }

  /** Flat array [lo,hi,lo,hi,…] of horizontal intervals occupied by animals (with wrap copies). */
  dangerSpans(lead, pad) {
    const w = this.world, P = w.P, out = [], list = w.animals;
    for (let i = 0; i < list.length; i++) {
      const a = list[i], s = a.scale;
      const up = Math.min(a.speedCap, Math.abs(a.vx) + 25 * lead) * lead;
      const lo = a.x + a.hbL * s - pad - 6, hi = a.x + a.hbR * s + pad + up;
      for (let k = -1; k <= 1; k++) out.push(lo + k * P, hi + k * P);
    }
    return out;
  }

  /** Complement of the merged danger spans within the visible width. */
  safeGaps(lead) {
    const w = this.world, spans = this.dangerSpans(lead, SAFE_MARGIN + SPREAD_BRANCH), pairs = [];
    for (let i = 0; i < spans.length; i += 2) if (spans[i + 1] > SAFE_EDGE && spans[i] < w.W - SAFE_EDGE) pairs.push([spans[i], spans[i + 1]]);
    pairs.sort((a, b) => a[0] - b[0]);
    const gaps = [];
    let cur = SAFE_EDGE;
    for (const p of pairs) { if (p[0] > cur) gaps.push([cur, p[0]]); if (p[1] > cur) cur = p[1]; }
    if (cur < w.W - SAFE_EDGE) gaps.push([cur, w.W - SAFE_EDGE]);
    return gaps;
  }

  /** True when every vertex of the bolt is clear of all animal boxes (raw box + margin). */
  boltClear(b, lead, pad) {
    const sp = this.dangerSpans(lead, pad);
    const test = (x) => { for (let i = 0; i < sp.length; i += 2) if (x >= sp[i] && x <= sp[i + 1]) return false; return true; };
    for (let i = 0; i < b.n; i++) if (!test(b.pts[2 * i])) return false;
    for (let j = 0; j < b.nb; j++) { const br = b.br[j]; for (let i = 0; i < br.n; i++) if (!test(br.pts[2 * i])) return false; }
    return true;
  }

  /** Jagged polyline from the cloud base to (gx,gy); x never leaves gx ± SPREAD_MAIN, branches gx ± SPREAD_BRANCH. */
  build(b, gx, gy, ground) {
    const N = BOLT_SEG, topX = gx + rand(-SPREAD_MAIN, SPREAD_MAIN), pts = b.pts;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      let x = lerp(topX, gx, smooth(t)) + rand(-1, 1) * SPREAD_MAIN * 0.8 * (1 - t * 0.5);
      x = clamp(x, gx - SPREAD_MAIN, gx + SPREAD_MAIN);
      if (i === N) x = gx;
      pts[2 * i] = x; pts[2 * i + 1] = -10 + t * (gy + 10);
    }
    b.n = N + 1; b.nb = 0; b.ground = ground; b.gx = gx; b.gy = gy;
    const want = 2 + ((Math.random() * 2) | 0);
    for (let j = 0; j < want; j++) {
      const m = 3 + ((Math.random() * (N - 8)) | 0), dir = Math.random() < 0.5 ? -1 : 1, br = b.br[b.nb];
      let x = pts[2 * m], y = pts[2 * m + 1], k = 1;
      br.pts[0] = x; br.pts[1] = y;
      for (; k <= BR_SEG; k++) {
        x += dir * rand(5, 12) + rand(-3, 3); y += rand(10, 20);
        if (Math.abs(x - gx) > SPREAD_BRANCH || y > gy - 8) break;
        br.pts[2 * k] = x; br.pts[2 * k + 1] = y;
      }
      br.n = k;
      if (k >= 3) b.nb++;
    }
  }

  strike() {
    const w = this.world, bolt = this.pool.acquire();
    if (!bolt) return;
    const lead = BOLT_LIFE + 0.1;
    let ok = false;
    const gaps = this.safeGaps(lead);
    if (gaps.length) {
      let total = 0;
      for (const g of gaps) total += g[1] - g[0];
      for (let attempt = 0; attempt < 5 && !ok; attempt++) {
        let r = Math.random() * total, gx = gaps[0][0];
        for (const g of gaps) { if (r <= g[1] - g[0]) { gx = g[0] + r; break; } r -= g[1] - g[0]; }
        const gy = rand(0.62, 0.9) * w.H;
        this.build(bolt, gx, gy, true);
        ok = this.boltClear(bolt, lead, SAFE_MARGIN); // final validation of every vertex
      }
    }
    if (ok) {
      bolt.life = bolt.maxLife = BOLT_LIFE;
      this.flash = 1; this.strikes++;
      for (let i = 0; i < 12; i++) w.particles.spawnSpark(bolt.gx + rand(-8, 8), bolt.gy, bolt.gy);
      for (let i = 0; i < 4; i++) w.particles.spawnDust(bolt.gx + rand(-14, 14), bolt.gy - 2, rand(-40, 40), rand(-30, -8), rand(6, 12), rand(0.8, 1.4), 0.35);
    } else {
      // No safe gap: harmless cloud-to-cloud flash, confined to the sky band y < 0.28H.
      this.build(bolt, rand(0.1, 0.9) * w.W, rand(0.12, 0.26) * w.H, false);
      bolt.life = bolt.maxLife = BOLT_LIFE * 0.7;
      this.flash = 0.55; this.cloudFlashes++;
    }
    this.bolts.push(bolt);
  }

  update(dt, on) {
    this.flash = Math.max(0, this.flash - dt * 3);
    this.glow = Math.max(0, this.glow - dt * 2);
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      if (b.life <= 0) { this.bolts.splice(i, 1); this.pool.release(b); }
    }
    if (!on) { this.pending = false; return; }
    if (this.pending) {
      this.warn -= dt;
      this.glow = Math.max(this.glow, 0.4 + 0.4 * Math.sin(this.warn * 60)); // flicker before the strike
      if (this.warn <= 0) {
        this.pending = false; this.strike();
        this.timer = rand(2.2, 5.5) / lerp(0.75, 1.3, this.world.season.wet);
      }
    } else {
      this.timer -= dt;
      if (this.timer <= 0) { this.pending = true; this.warn = rand(0.35, 0.6); }
    }
  }

  /** Called every frame AFTER the animals moved: abort any ground bolt that got close to an animal. */
  guard() {
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.ground || b.life <= 0) continue;
      if (!this.boltClear(b, 0, 4)) { b.life = 0; this.aborted++; }
    }
  }

  draw(ctx) {
    const bolts = this.bolts;
    for (let i = 0; i < bolts.length; i++) {
      const b = bolts[i], k = b.life / b.maxLife;
      const flick = k > 0.75 ? 1 : (Math.sin(b.life * 70) > -0.2 ? 0.92 : 0.4);
      const a = flick * Math.min(1, k * 2.4);
      if (a <= 0.01) continue;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const passes = [[16, `rgba(150,170,255,${0.16 * a})`, 1], [7, `rgba(200,214,255,${0.38 * a})`, 1], [2.6, `rgba(255,255,255,${0.98 * a})`, 1]];
      for (const [lw, col] of passes) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(b.pts[0], b.pts[1]);
        for (let j = 1; j < b.n; j++) ctx.lineTo(b.pts[2 * j], b.pts[2 * j + 1]);
        ctx.stroke();
        ctx.lineWidth = lw * 0.5;
        ctx.beginPath();
        for (let q = 0; q < b.nb; q++) {
          const br = b.br[q];
          ctx.moveTo(br.pts[0], br.pts[1]);
          for (let j = 1; j < br.n; j++) ctx.lineTo(br.pts[2 * j], br.pts[2 * j + 1]);
        }
        ctx.stroke();
      }
      if (b.ground) {
        const g = ctx.createRadialGradient(b.gx, b.gy, 2, b.gx, b.gy, 70);
        g.addColorStop(0, `rgba(220,230,255,${0.55 * a})`); g.addColorStop(1, 'rgba(220,230,255,0)');
        ctx.fillStyle = g; ctx.fillRect(b.gx - 72, b.gy - 72, 144, 144);
      }
    }
  }
}

/* ==========================================================================
 * WeatherManager
 * ========================================================================== */
class WeatherManager {
  constructor(world) {
    this.world = world;
    this.type = 'sunny';
    this.def = WEATHER.sunny;
    this.p = { ovTop: WEATHER.sunny.ovTop.slice(), ovBot: WEATHER.sunny.ovBot.slice() };
    for (const k of NUM_KEYS) this.p[k] = WEATHER.sunny[k];
    this.tgt = {};
    this.tornado = new Tornado(world);
    this.lightning = new Lightning(world);
    this.acc = { rain: 0, snow: 0, mote: 0, dust: 0, debris: 0, ripple: 0, base: 0 };
    this.snowCover = 0;   // 0..1 white ground
    this.wetness = 0;     // 0..1 puddle level
    this.auto = false; this.autoT = 30;
    this.onChange = null;
  }

  /**
   * Switch weather. Particles that belong to other weathers are flagged
   * `retiring`; they shrink away in ~0.3 s and go back to the pool — so
   * nothing from the previous weather lingers or leaks. Animals are untouched.
   */
  set(type) {
    if (type === this.type || !WEATHER[type]) return;
    this.type = type; this.def = WEATHER[type];
    this.world.particles.retireExcept(this.def.kinds);
    this.lightning.cancel();
    if (this.def.tornado > 0) this.tornado.start();
    this.autoT = rand(25, 40);
    if (this.onChange) this.onChange(type);
  }

  take(key, rate, dt, cap) {
    this.acc[key] += rate * dt;
    let n = Math.floor(this.acc[key]);
    this.acc[key] -= n;
    return n > cap ? cap : n;
  }

  update(dt) {
    const w = this.world, def = this.def, p = this.p, wet = w.season.wet, tgt = this.tgt, pt = w.particles;
    const q = w.quality, wf = w.W / 960;

    // --- smooth parameter transitions (season modulates intensities) ---
    for (const k of NUM_KEYS) tgt[k] = def[k];
    tgt.rain = def.rain * lerp(0.65, 1.2, wet);
    tgt.snow = def.snow * lerp(0.45, 1.0, wet);   // snow is rarer / thinner in the dry season
    tgt.motes = def.motes * lerp(0.7, 1.5, wet);
    for (const k of NUM_KEYS) p[k] = damp(p[k], tgt[k], 1.1, dt);
    for (let i = 0; i < 3; i++) { p.ovTop[i] = damp(p.ovTop[i], def.ovTop[i], 1.1, dt); p.ovBot[i] = damp(p.ovBot[i], def.ovBot[i], 1.1, dt); }

    // --- accumulated secondary effects ---
    if (def.snow > 0) this.snowCover += p.snow * 0.0004 * dt;
    else this.snowCover -= (0.02 + 0.03 * (1 - wet) + (this.type === 'sunny' ? 0.03 : 0)) * dt;
    this.snowCover = clamp(this.snowCover, 0, 1);
    if (def.rain > 0) this.wetness += p.rain * 0.00006 * dt;
    else this.wetness -= (0.01 + 0.012 * (1 - wet) + (this.type === 'sunny' ? 0.01 : 0)) * dt;
    this.wetness = clamp(this.wetness, wet * 0.12, 1);

    // --- spawn particles (only for the CURRENT weather) ---
    if (def.rain > 0) {
      const n = this.take('rain', p.rain * wf * q, dt, 90);
      const heavy = p.rain > 600;
      for (let i = 0; i < n; i++) pt.spawnRain(heavy, p.wind);
      // ripples on the waterhole and puddles
      const r = this.take('ripple', (p.rain / 55) * q, dt, 8), pd = w.env.pond, pu = w.env.puddles;
      for (let i = 0; i < r; i++) {
        let cx, cy, rx, ry;
        if (Math.random() < 0.55 || this.wetness < 0.15) { cx = pd.x; cy = pd.y; rx = pd.rx; ry = pd.ry; }
        else { const q2 = pu[(Math.random() * pu.length) | 0]; cx = q2.x; cy = q2.y; rx = q2.rx * (0.35 + 0.65 * smooth(this.wetness)); ry = rx * 0.22; }
        const a = Math.random() * TAU, s = Math.sqrt(Math.random()) * 0.9;
        pt.spawnRipple(cx + Math.cos(a) * rx * s, cy + Math.sin(a) * ry * s, rand(8, 16));
      }
    }
    if (def.snow > 0) {
      const n = this.take('snow', p.snow * wf * q, dt, 40);
      for (let i = 0; i < n; i++) pt.spawnSnow(p.wind);
    }
    if (def.motes > 0) {
      const n = this.take('mote', p.motes * q * 0.2, dt, 6);
      for (let i = 0; i < n; i++) pt.spawnMote(rand(0, w.W), rand(w.horizon * 0.95, w.H * 0.92));
    }
    // wind-blown dust streaks (strong in dry season / tornado)
    if (def.rain === 0 && def.snow === 0) {
      const n = this.take('dust', p.wind * (2 + 9 * (1 - wet)) * q * wf, dt, 6);
      for (let i = 0; i < n; i++) pt.spawnDust(-30, rand(w.horizon + 20, w.H * 0.95), p.wind * rand(110, 230), rand(-14, 6), rand(5, 13), rand(2.4, 4), 0.14 * w.dustFactor);
    }

    // --- tornado & lightning ---
    this.tornado.update(dt, def.tornado > 0);
    const tor = this.tornado;
    if (tor.active && tor.intensity > 0.25) {
      const n = this.take('debris', 70 * tor.intensity * q, dt, 8);
      for (let i = 0; i < n; i++) pt.spawnDebris(tor);
      const m = this.take('base', 12 * tor.intensity * q, dt, 3);
      for (let i = 0; i < m; i++) pt.spawnDust(tor.x + rand(-50, 50) * tor.intensity, tor.y - 2, rand(-50, 50), rand(-26, -6), rand(6, 14), rand(0.8, 1.5), 0.3);
    }
    this.lightning.update(dt, def.bolts > 0);

    // --- optional auto weather ---
    if (this.auto) {
      this.autoT -= dt;
      if (this.autoT <= 0) {
        this.autoT = rand(25, 40);
        this.set(weighted(w.season.index ? WEATHER_WEIGHTS.wet : WEATHER_WEIGHTS.dry));
      }
    }
  }
}
