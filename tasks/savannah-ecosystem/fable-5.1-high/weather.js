'use strict';
/* ------------------------------------------------------------------
 * weather.js — WeatherManager, Lightning and Tornado.
 *
 * Each weather preset is a bag of continuous parameters (darkness, cloud
 * cover, wind, rain rate, …).  The manager eases the *current* parameters
 * toward the selected preset, so switching weather cross-fades instead
 * of popping, and particle emission simply follows the eased values.
 * ------------------------------------------------------------------ */

const WEATHERS = {
  sunny: {
    key: 'sunny', label: 'Sunny', icon: '☀️', hotkey: '1',
    darkness: 0.0, cloud: 0.18, wind: 0.12, rain: 0, snow: 0, dust: 0.25, cold: 0, lightning: 0, tornado: 0,
    mods: { speed: 1.0, rest: 1.0, huddle: 0.0, drink: 1.0, climb: 1.0, skittish: 0, play: 1.0 }
  },
  rain: {
    key: 'rain', label: 'Rain', icon: '🌦️', hotkey: '2',
    darkness: 0.28, cloud: 0.7, wind: 0.3, rain: 0.42, snow: 0, dust: 0, cold: 0.1, lightning: 0, tornado: 0,
    mods: { speed: 0.95, rest: 0.75, huddle: 0.25, drink: 0.35, climb: 0.6, skittish: 0.1, play: 1.8 }
  },
  heavyRain: {
    key: 'heavyRain', label: 'Heavy Rain', icon: '🌧️', hotkey: '3',
    darkness: 0.5, cloud: 0.95, wind: 0.55, rain: 1.0, snow: 0, dust: 0, cold: 0.2, lightning: 0, tornado: 0,
    mods: { speed: 0.7, rest: 1.4, huddle: 0.8, drink: 0.1, climb: 0.3, skittish: 0.3, play: 1.2 },
    rareIn: 'dry'
  },
  snow: {
    key: 'snow', label: 'Snow', icon: '❄️', hotkey: '4',
    darkness: 0.22, cloud: 0.75, wind: 0.2, rain: 0, snow: 1, dust: 0, cold: 1, lightning: 0, tornado: 0,
    mods: { speed: 0.6, rest: 1.3, huddle: 1.0, drink: 0.05, climb: 0.2, skittish: 0.1, play: 0.4 },
    rareIn: 'wet'
  },
  thunder: {
    key: 'thunder', label: 'Thunderstorm', icon: '⛈️', hotkey: '5',
    darkness: 0.72, cloud: 1.0, wind: 0.75, rain: 0.8, snow: 0, dust: 0, cold: 0.2, lightning: 1, tornado: 0,
    mods: { speed: 1.15, rest: 0.25, huddle: 1.0, drink: 0, climb: 0.1, skittish: 1, play: 0.3 }
  },
  tornado: {
    key: 'tornado', label: 'Tornado', icon: '🌪️', hotkey: '6',
    darkness: 0.55, cloud: 0.9, wind: 1.0, rain: 0, snow: 0, dust: 1.0, cold: 0, lightning: 0, tornado: 1,
    mods: { speed: 1.2, rest: 0.1, huddle: 1.0, drink: 0, climb: 0, skittish: 1, play: 0.2 }
  }
};
const WEATHER_ORDER = ['sunny', 'rain', 'heavyRain', 'snow', 'thunder', 'tornado'];
const WEATHER_PARAMS = ['darkness', 'cloud', 'wind', 'rain', 'snow', 'dust', 'cold'];

/* ================================ Lightning ================================ */

class Lightning {
  constructor() {
    this.enabled = false;
    this.timer = 2.5;
    this.flash = 0;          // 0..1 screen flash intensity
    this.visible = 0;        // seconds the bolt remains drawn
    this.boltLife = 0.32;
    this.hasBolt = false;
    this.strikeEvent = false; // true for exactly one frame when a strike happens
    this.strikeX = 0; this.groundY = 0;
    // Pre-allocated geometry (no per-strike allocations)
    this.main = new Float32Array(2 * 28); this.mainN = 0;
    this.branches = [];
    for (let i = 0; i < 3; i++) this.branches.push({ pts: new Float32Array(2 * 12), n: 0 });
    this.branchCount = 0;
    this.strikes = 0; this.cloudFlashes = 0;
  }

  update(dt, env) {
    this.strikeEvent = false;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3.4);
    if (this.visible > 0) this.visible -= dt;
    if (!this.enabled) return;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = Util.rand(2.2, 6.0);
      this.strike(env);
    }
  }

  /**
   * SAFE-ZONE ALGORITHM (lightning must never hit an animal)
   * --------------------------------------------------------
   * 1. For every animal build an "unsafe" interval on the X axis:
   *       [x - halfWidth - pad, x + halfWidth + pad]
   *    where pad = half the bolt corridor + the farthest the animal can
   *    move while the bolt is visible (maxSpeed × boltLife) + a margin.
   * 2. Sort the intervals and merge overlaps → a few disjoint unsafe spans.
   * 3. The gaps between them (clamped to the screen) are the safe spans.
   *    Keep only gaps wide enough to contain the whole bolt corridor.
   * 4. Pick a gap with probability proportional to its width, then pick a
   *    uniform X inside it, leaving half a corridor free on either side.
   * 5. The bolt geometry is generated as a random walk that is CLAMPED to
   *    [x - corridor/2, x + corridor/2], so no segment or branch can ever
   *    leave the safe span, whatever the jitter does.
   * If no gap is wide enough we return null and only render a diffuse
   * cloud flash (sheet lightning) with no ground strike.
   */
  static findSafeX(animals, W, corridor, boltLife) {
    const half = corridor * 0.5;
    const edge = corridor * 0.6; // keep away from the screen edges
    const spans = Lightning._spans;
    spans.length = 0;
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      const pad = half + a.maxSpeed * boltLife + corridor * 0.25;
      const cx = a.drawX !== undefined ? a.drawX : a.x;
      spans.push([cx - a.halfWidth - pad, cx + a.halfWidth + pad]);
    }
    spans.sort((p, q) => p[0] - q[0]);
    // merge
    const merged = Lightning._merged;
    merged.length = 0;
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i];
      if (merged.length && s[0] <= merged[merged.length - 1][1]) {
        const m = merged[merged.length - 1];
        if (s[1] > m[1]) m[1] = s[1];
      } else merged.push([s[0], s[1]]);
    }
    // gaps
    const gaps = Lightning._gaps;
    gaps.length = 0;
    let cursor = edge;
    for (let i = 0; i < merged.length; i++) {
      const m = merged[i];
      if (m[0] - cursor >= corridor) gaps.push([cursor, m[0]]);
      if (m[1] > cursor) cursor = m[1];
    }
    if (W - edge - cursor >= corridor) gaps.push([cursor, W - edge]);
    if (gaps.length === 0) return null;
    // weighted pick
    let total = 0;
    for (let i = 0; i < gaps.length; i++) total += gaps[i][1] - gaps[i][0];
    let r = Math.random() * total;
    for (let i = 0; i < gaps.length; i++) {
      const g = gaps[i];
      const w = g[1] - g[0];
      if (r <= w) return Util.rand(g[0] + half, g[1] - half);
      r -= w;
    }
    const g = gaps[gaps.length - 1];
    return Util.rand(g[0] + half, g[1] - half);
  }

  strike(env) {
    const corridor = Math.max(env.u * 1.5, 26);
    const x = Lightning.findSafeX(env.animals, env.W, corridor, this.boltLife);
    this.flash = 1;
    this.strikeEvent = true;
    if (x === null) { this.hasBolt = false; this.cloudFlashes++; return; } // sheet lightning only

    this.strikes++;
    this.hasBolt = true;
    this.visible = this.boltLife;
    this.strikeX = x;
    const gy = env.laneY(Util.rand(0.05, 0.95));
    this.groundY = gy;
    const top = env.horizon - env.H * 0.34;
    const lo = x - corridor * 0.5, hi = x + corridor * 0.5;

    // main channel — random walk clamped to the corridor
    const N = 27;
    const pts = this.main;
    let cx = x;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      if (i > 0 && i < N) cx = Util.clamp(cx + Util.rand(-1, 1) * corridor * 0.26, lo, hi);
      if (i === N) cx = Util.clamp(cx, lo, hi);
      pts[i * 2] = cx;
      pts[i * 2 + 1] = top + (gy - top) * t;
    }
    this.mainN = N + 1;

    // branches — also clamped to the corridor
    this.branchCount = Util.randInt(1, 3);
    for (let b = 0; b < this.branchCount; b++) {
      const br = this.branches[b];
      const start = Util.randInt(5, 15);
      const dir = Math.random() < 0.5 ? -1 : 1;
      let bx = pts[start * 2], by = pts[start * 2 + 1];
      const len = Util.randInt(5, 11);
      for (let i = 0; i < len; i++) {
        br.pts[i * 2] = bx; br.pts[i * 2 + 1] = by;
        bx = Util.clamp(bx + dir * Util.rand(0.05, 0.22) * corridor + Util.rand(-0.08, 0.08) * corridor, lo, hi);
        by += (gy - top) / N * Util.rand(0.5, 0.9);
      }
      br.n = len;
    }
    env.particles.emitSpark(x, gy, env.s, 14);
  }

  draw(ctx, env) {
    if (!this.hasBolt || this.visible <= 0) return;
    const k = this.visible / this.boltLife;
    const flicker = 0.55 + 0.45 * Math.random();
    const alpha = Math.min(1, k * 1.6) * flicker;
    const lw = Util.clamp(env.s, 0.6, 1.8);
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // outer glow
    ctx.globalAlpha = alpha * 0.45;
    ctx.strokeStyle = 'rgba(160,190,255,1)';
    ctx.lineWidth = 9 * lw;
    this._path(ctx, this.main, this.mainN); ctx.stroke();
    // core
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(235,242,255,1)';
    ctx.lineWidth = 2.2 * lw;
    this._path(ctx, this.main, this.mainN); ctx.stroke();
    // branches
    ctx.lineWidth = 1.2 * lw;
    ctx.globalAlpha = alpha * 0.85;
    for (let b = 0; b < this.branchCount; b++) {
      const br = this.branches[b];
      this._path(ctx, br.pts, br.n); ctx.stroke();
    }
    // impact glow on the ground
    ctx.globalAlpha = alpha * 0.6;
    const g = ctx.createRadialGradient(this.strikeX, this.groundY, 0, this.strikeX, this.groundY, env.u * 1.4);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(180,200,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(this.strikeX, this.groundY, env.u * 1.4, env.u * 0.45, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }

  _path(ctx, pts, n) {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
  }
}
Lightning._spans = [];
Lightning._merged = [];
Lightning._gaps = [];

/* ================================= Tornado ================================= */

class Tornado {
  constructor() {
    this.active = false;
    this.scale = 0;        // 0 → 1 grows in, 1 → 0 dissipates
    this.x = 0; this.y = 0; this.lane = 0.5;
    this.u = 40; this.top = 0; this.height = 100; this.pullRadius = 0;
    this.time = 0;
    this.emitAcc = 0; this.puffAcc = 0;
    this.target = null;
    this.chaseSpeedU = 0.5;  // units per second — deliberately slower than every walking animal
  }

  setActive(on, env) {
    if (on && !this.active && env) {
      if (this.scale <= 0.01) { this.x = Util.rand(0.25, 0.75) * env.W; this.lane = 0.5; }
    }
    this.active = on;
  }

  update(dt, env) {
    this.time += dt;
    // grow in / dissipate smoothly
    this.scale = Util.approach(this.scale, this.active ? 1 : 0, dt / 2.4);
    if (this.scale <= 0) { this.target = null; return; }

    this.u = env.u;
    this.y = env.laneY(this.lane);
    this.top = env.horizon - env.H * 0.3;
    this.height = this.y - this.top;
    this.pullRadius = env.u * 3.2 * this.scale;

    if (this.active) {
      /**
       * CHASE BEHAVIOUR
       * Pick the nearest animal (horizontal distance dominates because the
       * lanes are depth-compressed) and creep toward it.  The chase speed is a
       * fixed 0.5 u/s, below the slowest cruising speed of any animal (an
       * elephant walks at ~0.7 u/s), so the tornado always threatens but can
       * never catch a moving animal; animals that notice it flee at full speed.
       */
      let best = null, bd = Infinity;
      const animals = env.animals;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const d = Math.abs(a.x - this.x) + Math.abs(a.y - this.y) * 0.6;
        if (d < bd) { bd = d; best = a; }
      }
      this.target = best;
      if (best) {
        const spd = this.chaseSpeedU * env.u * this.scale;
        this.x = Util.approach(this.x, best.x, spd * dt);
        this.lane = Util.approach(this.lane, best.lane, 0.06 * dt);
      }
      this.x = Util.clamp(this.x, -env.u, env.W + env.u);
    }

    // debris & dust emission
    this.emitAcc += dt * 38 * this.scale;
    while (this.emitAcc >= 1) { this.emitAcc -= 1; env.particles.emitDebris(this, 1); }
    this.puffAcc += dt * 14 * this.scale;
    while (this.puffAcc >= 1) {
      this.puffAcc -= 1;
      env.particles.emitPuff(this.x + Util.rand(-1, 1) * env.u * 0.6, this.y, env.s, 1, 0);
    }
  }

  /** Funnel axis X at height fraction hf (0 ground → 1 cloud base). Sway grows with height. */
  centerXAt(hf) {
    return this.x + Math.sin(this.time * 1.9 + hf * 5.5) * this.u * 0.55 * hf * hf
               + Math.sin(this.time * 0.7) * this.u * 0.25 * hf;
  }

  radiusAt(hf) {
    return (0.2 + Math.pow(hf, 1.45) * 1.9) * this.u * this.scale;
  }

  draw(ctx, env) {
    if (this.scale <= 0.01) return;
    const N = 20;
    const lw = Util.clamp(env.s, 0.6, 1.8);
    ctx.save();

    // ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath(); ctx.ellipse(this.x, this.y, this.u * 1.3 * this.scale, this.u * 0.3 * this.scale, 0, 0, TAU); ctx.fill();

    // funnel body: stacked translucent ellipses
    for (let i = 0; i <= N; i++) {
      const hf = i / N;
      const cx = this.centerXAt(hf);
      const r = this.radiusAt(hf);
      const yy = this.y - hf * this.height;
      const shade = 95 + hf * 40;
      ctx.fillStyle = 'rgba(' + (shade | 0) + ',' + ((shade - 6) | 0) + ',' + ((shade - 10) | 0) + ',' + (0.1 + 0.12 * (1 - hf)) + ')';
      ctx.beginPath(); ctx.ellipse(cx, yy, r, r * 0.24 + 1.5, 0, 0, TAU); ctx.fill();
    }

    // silhouette edges
    ctx.strokeStyle = 'rgba(70,65,60,' + (0.45 * this.scale) + ')';
    ctx.lineWidth = 1.6 * lw;
    ctx.beginPath();
    for (let i = 0; i <= N; i++) { const hf = i / N; ctx.lineTo(this.centerXAt(hf) - this.radiusAt(hf), this.y - hf * this.height); }
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i <= N; i++) { const hf = i / N; ctx.lineTo(this.centerXAt(hf) + this.radiusAt(hf), this.y - hf * this.height); }
    ctx.stroke();

    // spiral bands
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.16 * this.scale) + ')';
    ctx.lineWidth = 1.2 * lw;
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const hf = i / N;
        const x = this.centerXAt(hf) + Math.cos(hf * 9 + this.time * 7 + k * 1.57) * this.radiusAt(hf);
        ctx.lineTo(x, this.y - hf * this.height);
      }
      ctx.stroke();
    }

    // cloud collar at the top
    const tx = this.centerXAt(1), tr = this.radiusAt(1);
    ctx.fillStyle = 'rgba(70,70,80,' + (0.55 * this.scale) + ')';
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath(); ctx.ellipse(tx + k * tr * 0.55, this.top + Math.abs(k) * tr * 0.08, tr * 0.7, tr * 0.28, 0, 0, TAU); ctx.fill();
    }

    // base dust cloud
    const br = this.u * this.scale;
    for (let k = 0; k < 5; k++) {
      const ph = this.time * 2.2 + k * 1.3;
      ctx.fillStyle = 'rgba(190,160,115,' + (0.22 * this.scale) + ')';
      ctx.beginPath();
      ctx.ellipse(this.x + Math.cos(ph) * br * 0.9, this.y - br * 0.1 - Math.abs(Math.sin(ph)) * br * 0.25,
        br * 0.7, br * 0.35, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
}

/* ============================== WeatherManager ============================== */

class WeatherManager {
  constructor(particles) {
    this.particles = particles;
    this.key = 'sunny';
    this.def = WEATHERS.sunny;
    this.prevKey = 'sunny';
    this.cur = {};
    this.target = {};
    for (const k of WEATHER_PARAMS) { this.cur[k] = this.def[k]; this.target[k] = this.def[k]; }
    this.intensity = 1;           // season rarity scaling (0.55 when "rare")
    this.wetness = 0;             // 0..1 puddle coverage
    this.snowCover = 0;           // 0..1 snow on the ground
    this.lightning = new Lightning();
    this.tornado = new Tornado();
    this.rainAcc = 0; this.snowAcc = 0; this.dustAcc = 0;
    this.changedAt = 0;
    this.onChange = null;
  }

  /** Is this weather "rare" in the given season?  Rare weather still works, just weaker. */
  static rarity(key, seasonKey) { return WEATHERS[key].rareIn === seasonKey; }

  set(key, env) {
    if (!WEATHERS[key] || key === this.key) return false;
    const def = WEATHERS[key];
    this.prevKey = this.key;
    this.key = key; this.def = def;
    for (const k of WEATHER_PARAMS) this.target[k] = def[k];

    // Particle hygiene: retire particle kinds the new weather does not use.
    // They fade out over ~0.4 s and are returned to the pool (never leaked).
    const P = this.particles;
    if (!def.rain) P.fadeType(PType.RAIN);
    if (!def.snow) P.fadeType(PType.SNOW);
    if (!def.dust) P.fadeType(PType.DUST);
    if (!def.tornado) P.fadeType(PType.DEBRIS);

    this.lightning.enabled = def.lightning > 0;
    if (this.lightning.enabled) this.lightning.timer = Util.rand(1.0, 2.5);
    this.tornado.setActive(def.tornado > 0, env);
    this.changedAt = env ? env.time : 0;
    if (this.onChange) this.onChange(key);
    return true;
  }

  update(dt, env, seasonKey, seasonT) {
    // ease parameters toward the preset (≈2 s to settle)
    for (const k of WEATHER_PARAMS) this.cur[k] = Util.damp(this.cur[k], this.target[k], 1.7, dt);
    this.intensity = Util.damp(this.intensity, WeatherManager.rarity(this.key, seasonKey) ? 0.55 : 1, 1.5, dt);

    const W = env.W, s = env.s;
    const widthK = Util.clamp(W / 1000, 0.3, 2.5);

    // rain
    if (this.cur.rain > 0.01) {
      this.rainAcc += this.cur.rain * this.intensity * 1500 * widthK * dt;
      const n = this.rainAcc | 0;
      if (n > 0) { this.rainAcc -= n; this.particles.emitRain(env, n, this.cur.rain > 0.6); }
    }
    // snow
    if (this.cur.snow > 0.01) {
      this.snowAcc += this.cur.snow * this.intensity * 170 * widthK * dt;
      const n = this.snowAcc | 0;
      if (n > 0) { this.snowAcc -= n; this.particles.emitSnow(env, n); }
    }
    // dust / leaves (dry season sunny wind blows dust; wet season blows a few leaves)
    const dustRate = this.cur.dust * (this.key === 'tornado' ? 20 : 6 + 10 * (1 - seasonT));
    if (dustRate > 0.05) {
      this.dustAcc += dustRate * widthK * dt;
      const n = this.dustAcc | 0;
      if (n > 0) { this.dustAcc -= n; this.particles.emitDust(env, n, seasonT > 0.5 && this.key !== 'tornado'); }
    }

    // ground water: rain accumulates puddles, sunshine evaporates them (faster in the dry season)
    if (this.cur.rain > 0.05) this.wetness = Math.min(1, this.wetness + this.cur.rain * 0.09 * dt);
    else this.wetness = Math.max(0, this.wetness - (0.025 + (1 - this.cur.cloud) * 0.05 + (1 - seasonT) * 0.03) * dt);

    if (this.cur.snow > 0.05) this.snowCover = Math.min(1, this.snowCover + this.cur.snow * this.intensity * 0.05 * dt);
    else this.snowCover = Math.max(0, this.snowCover - (0.05 + (1 - this.cur.cold) * 0.04) * dt);

    env.splashChance = Util.clamp(0.25 - this.particles.activeCount / this.particles.capacity * 0.3, 0.04, 0.25);
    this.lightning.update(dt, env);
    this.tornado.update(dt, env);
  }

  get flash() { return this.lightning.flash; }
}
