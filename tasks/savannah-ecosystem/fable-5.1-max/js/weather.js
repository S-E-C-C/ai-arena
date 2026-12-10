'use strict';
/* =============================================================================
 * weather.js — WeatherManager (6 weather types, cross-faded parameters,
 * particle emitters), Lightning (animal-safe strike placement) and Tornado
 * (slow chase behaviour + funnel rendering).
 * ========================================================================== */

const WEATHER_ORDER = ['sunny', 'rain', 'heavyRain', 'snow', 'thunderstorm', 'tornado'];
const WEATHERS = {
  sunny:        { label: 'Sunny',        icon: '☀️',  key: '1', darkness: 0,    cloudiness: 0.22, wind: 12,  rain: 0,    snow: 0, fog: 0,    lightning: 0, tornado: 0, dust: 1 },
  rain:         { label: 'Rain',         icon: '🌦️', key: '2', darkness: 0.33, cloudiness: 0.75, wind: 55,  rain: 0.45, snow: 0, fog: 0.1,  lightning: 0, tornado: 0, dust: 0 },
  heavyRain:    { label: 'Heavy Rain',   icon: '🌧️', key: '3', darkness: 0.55, cloudiness: 0.95, wind: 130, rain: 1,    snow: 0, fog: 0.45, lightning: 0, tornado: 0, dust: 0 },
  snow:         { label: 'Snow',         icon: '❄️',  key: '4', darkness: 0.28, cloudiness: 0.9,  wind: 25,  rain: 0,    snow: 1, fog: 0.3,  lightning: 0, tornado: 0, dust: 0, dryOnly: true },
  thunderstorm: { label: 'Thunderstorm', icon: '⛈️', key: '5', darkness: 0.72, cloudiness: 1,    wind: 110, rain: 0.8,  snow: 0, fog: 0.25, lightning: 1, tornado: 0, dust: 0 },
  tornado:      { label: 'Tornado',      icon: '🌪️', key: '6', darkness: 0.5,  cloudiness: 0.9,  wind: 85,  rain: 0.12, snow: 0, fog: 0.15, lightning: 0, tornado: 1, dust: 0.6 },
};
const WEATHER_NUMERIC = ['darkness', 'cloudiness', 'wind', 'rain', 'snow', 'fog', 'lightning', 'tornado', 'dust'];

/* ----------------------------------------------------------------------------
 * Lightning
 * ------------------------------------------------------------------------- */
class Bolt {
  constructor() {
    this.pts = new Float32Array(48); this.n = 0;
    this.branches = [{ pts: new Float32Array(20), n: 0 }, { pts: new Float32Array(20), n: 0 }]; this.nb = 0;
    this.age = 0; this.life = 0.35; this.x = 0; this.active = false; this.cloudOnly = false;
  }
}

class Lightning {
  constructor(world) {
    this.world = world;
    this.bolts = [new Bolt(), new Bolt(), new Bolt()];
    this.flash = 0; this.timer = rand(1, 2);
    this.jitter = 0;
    this.intervals = []; this.merged = []; this.gaps = [];   // reused between strikes
    this.strikes = 0; this.cloudFlashes = 0;
  }

  /**
   * LIGHTNING SAFE-ZONE ALGORITHM
   * 1. Every animal projects an exclusion interval onto the ground axis (screen space):
   *        [sx - halfWidth - margin, sx + halfWidth + margin]
   *    margin = bolt jitter envelope J + (animal top speed × bolt lifetime) + comfort gap.
   *    Even an animal sprinting toward the strike for the bolt's whole life can't reach it.
   * 2. Intervals are sorted and merged; their complement inside the viewport is the safe set.
   * 3. Gaps narrower than the full envelope (2J + slack) are discarded. One remaining gap is chosen
   *    with probability proportional to its width, and the strike x is drawn from its interior shrunk
   *    by J, so EVERY point of the bolt (trunk and branches are clamped to ±J) lies in free space.
   * 4. No qualifying gap → returns null and the caller fires a cloud-to-cloud flash instead,
   *    which never reaches the ground.
   */
  computeZones(animals) {
    const w = this.world, u = w.unit;
    const J = this.jitter = 26 * u, life = 0.45;
    const iv = this.intervals; iv.length = 0;
    for (const a of animals) {
      const topSpeed = a.baseSpeed * 2.1 * 1.12 * 1.15 * u;       // flee × max depth scale × wet-season boost
      const margin = J + topSpeed * life + 24 * u;
      const sx = a.screenX();
      iv.push([sx - a.halfWidth - margin, sx + a.halfWidth + margin]);
    }
    iv.sort((p, q) => p[0] - q[0]);
    const merged = this.merged; merged.length = 0;
    for (const s of iv) {
      const last = merged[merged.length - 1];
      if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else merged.push([s[0], s[1]]);
    }
    const gaps = this.gaps; gaps.length = 0;
    const minGap = 2 * J + 6 * u;
    let cursor = 8 * u; const right = w.width - 8 * u;
    for (const m of merged) {
      if (m[0] - cursor >= minGap) gaps.push([cursor, m[0]]);
      cursor = Math.max(cursor, m[1]);
    }
    if (right - cursor >= minGap) gaps.push([cursor, right]);
    return gaps;
  }
  pickStrikeX(animals) {
    const gaps = this.computeZones(animals);
    if (gaps.length === 0) return null;
    let total = 0; for (const g of gaps) total += g[1] - g[0];
    let r = Math.random() * total;
    for (const g of gaps) {
      const wd = g[1] - g[0];
      if (r <= wd) return rand(g[0] + this.jitter, g[1] - this.jitter);
      r -= wd;
    }
    const g = gaps[gaps.length - 1];
    return rand(g[0] + this.jitter, g[1] - this.jitter);
  }

  freeBolt() { for (const b of this.bolts) if (!b.active) return b; return null; }

  /** Build a ground strike whose every vertex stays within ±J of x. */
  strike(x) {
    const bolt = this.freeBolt(); if (!bolt) return;
    const w = this.world, J = this.jitter;
    bolt.active = true; bolt.age = 0; bolt.life = rand(0.28, 0.45); bolt.x = x; bolt.cloudOnly = false;
    const y0 = w.horizon * rand(0.1, 0.28);
    const y1 = lerp(w.groundTop, w.groundBottom, rand(0.1, 0.9));
    const n = bolt.n = randInt(12, 20);
    const x0 = x + rand(-0.4, 0.4) * J;
    let off = 0;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      off = clamp(off + rand(-1, 1) * J * 0.4, -J * 0.5, J * 0.5);
      bolt.pts[2 * i] = lerp(x0, x, t) + off * Math.sin(Math.PI * t);
      bolt.pts[2 * i + 1] = lerp(y0, y1, t);
    }
    bolt.pts[2 * (n - 1)] = x;
    bolt.nb = randInt(1, 2);
    for (let b = 0; b < bolt.nb; b++) {
      const br = bolt.branches[b], start = randInt(3, n - 6);
      let bx = bolt.pts[2 * start], by = bolt.pts[2 * start + 1];
      const dir = Math.random() < 0.5 ? -1 : 1, m = br.n = randInt(5, 9);
      for (let i = 0; i < m; i++) {
        br.pts[2 * i] = bx; br.pts[2 * i + 1] = by;
        bx = clamp(bx + dir * rand(0.08, 0.22) * J, x - J, x + J);
        by += rand(0.035, 0.08) * (y1 - y0);
      }
    }
    this.flash = 1; this.strikes++;
    if (w.particles) w.particles.emitSpark(x, y1, 14);
    if (w.onLightning) w.onLightning(x);
  }

  /** Fallback when no safe ground gap exists: a flash that stays inside the cloud deck. */
  cloudFlash() {
    const bolt = this.freeBolt(); if (!bolt) return;
    const w = this.world, u = w.unit;
    bolt.active = true; bolt.age = 0; bolt.life = rand(0.2, 0.35); bolt.cloudOnly = true; bolt.nb = 0;
    const n = bolt.n = randInt(8, 12);
    let x = rand(0.15, 0.85) * w.width, y = w.horizon * rand(0.08, 0.22);
    const dir = Math.random() < 0.5 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      bolt.pts[2 * i] = x; bolt.pts[2 * i + 1] = y;
      x += dir * rand(8, 22) * u; y += rand(-8, 10) * u;
    }
    this.flash = 0.7; this.cloudFlashes++;
  }

  update(dt, intensity, animals) {
    this.flash = Math.max(0, this.flash - dt * 3.2);
    for (const b of this.bolts) if (b.active) { b.age += dt; if (b.age >= b.life) b.active = false; }
    if (intensity < 0.5) { this.timer = rand(0.6, 1.6); return; }
    this.timer -= dt * intensity;
    if (this.timer > 0) return;
    this.timer = rand(1.8, 5.5);
    const x = this.pickStrikeX(animals);
    if (x === null) { this.cloudFlash(); return; }
    this.strike(x);
    if (Math.random() < 0.3) { const x2 = this.pickStrikeX(animals); if (x2 !== null) this.strike(x2); }
  }

  _path(ctx, pts, n) {
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
    for (let i = 1; i < n; i++) ctx.lineTo(pts[2 * i], pts[2 * i + 1]);
    ctx.stroke();
  }
  draw(ctx) {
    const u = this.world.unit;
    for (const b of this.bolts) {
      if (!b.active) continue;
      const k = 1 - b.age / b.life, flick = (Math.random() < 0.25 ? 0.55 : 1) * k;
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.35 * flick; ctx.strokeStyle = '#9ec5ff'; ctx.lineWidth = 7 * u; this._path(ctx, b.pts, b.n);
      ctx.globalAlpha = flick; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, 2 * u); this._path(ctx, b.pts, b.n);
      ctx.lineWidth = Math.max(0.8, 1.1 * u); ctx.globalAlpha = flick * 0.85;
      for (let i = 0; i < b.nb; i++) this._path(ctx, b.branches[i].pts, b.branches[i].n);
      ctx.restore();
    }
  }
  drawFlash(ctx) {
    if (this.flash < 0.01) return;
    ctx.fillStyle = `rgba(220,230,255,${this.flash * 0.38})`;
    ctx.fillRect(0, 0, this.world.width, this.world.height);
  }
  /** Debug overlay: red = exclusion intervals around animals, green = valid strike gaps. */
  drawDebug(ctx, animals) {
    const w = this.world, gaps = this.computeZones(animals), y = w.groundBottom + 2, h = 4;
    ctx.fillStyle = 'rgba(230,60,60,0.55)';
    for (const m of this.merged) ctx.fillRect(m[0], y, m[1] - m[0], h);
    ctx.fillStyle = 'rgba(70,220,110,0.75)';
    for (const g of gaps) ctx.fillRect(g[0] + this.jitter, y, (g[1] - g[0]) - 2 * this.jitter, h);
  }
}

/* ----------------------------------------------------------------------------
 * Tornado
 * ------------------------------------------------------------------------- */
class Tornado {
  constructor(world) {
    this.world = world; this.kind = 'tornado';
    this.active = false; this.dissipating = false; this.scaleT = 0;
    this.x = 0; this.baseY = 0; this.topY = 0; this.leanX = 0; this.time = 0;
    this.spinDir = 1; this.target = null; this.retarget = 0; this.wander = rand(TAU);
    this.debrisAcc = 0; this.dustAcc = 0;
  }
  /** Deliberately slower than the slowest walking animal (elephant ≈ 24·unit px/s). */
  get speed() { return 14 * this.world.unit; }
  get baseR() { return 15 * this.world.unit * this.scaleT; }
  get topR() { return 72 * this.world.unit * this.scaleT; }
  get midY() { return (this.baseY + this.topY) * 0.5; }
  get influenceRadius() { return 160 * this.world.unit * this.scaleT; }
  get strength() { return this.scaleT; }
  get sortY() { return this.baseY; }
  get screenX() { return this.x - this.world.camX * parallaxFactor(this.world, this.baseY); }
  widthAt(h) { return lerp(this.baseR, this.topR, Math.pow(clamp(h, 0, 1), 1.35)); }
  /** Funnel centre line (screen x) at normalised height h: leans and wobbles. */
  centerAt(h) {
    return this.screenX + this.leanX * h + Math.sin(this.time * 2.1 + h * 4.2) * 9 * this.world.unit * h * this.scaleT;
  }
  activate() {
    const w = this.world;
    if (this.active && !this.dissipating) return;
    this.active = true; this.dissipating = false;
    if (this.scaleT <= 0.01) { this.x = -80 * w.unit; this.baseY = lerp(w.groundTop, w.groundBottom, 0.5); }
    this.spinDir = Math.random() < 0.5 ? -1 : 1; this.target = null; this.retarget = 0;
  }
  deactivate() { this.dissipating = true; }

  update(dt, animals) {
    if (!this.active) return;
    const w = this.world, u = w.unit;
    this.time += dt;
    this.scaleT = approach(this.scaleT, this.dissipating ? 0 : 1, dt / 2.2);
    if (this.dissipating && this.scaleT <= 0) { this.active = false; return; }
    this.topY = w.horizon * 0.32;
    this.leanX = Math.sin(this.time * 0.6) * 24 * u;

    /* TORNADO CHASE ALGORITHM
     * Every 0.6 s re-select the nearest animal (ground-plane distance, depth weighted ×2 so it
     * prefers animals in its own lane). Move toward the target's x at a constant speed that is
     * lower than any walking animal, so the funnel harasses the herd without ever catching a
     * moving target; animals resting in its path are woken by their own flee logic
     * (Animal.senseThreats). A slow sine wander gives the erratic track and the base drifts
     * toward the target's lane so the chase reads in depth as well. */
    this.retarget -= dt;
    if (this.retarget <= 0 || !this.target) {
      this.retarget = 0.6;
      let best = null, bd = Infinity;
      for (const a of animals) {
        const dx = a.x - this.x, dy = (a.y - this.baseY) * 2, d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = a; }
      }
      this.target = best;
    }
    if (this.target && !this.dissipating) {
      const dx = this.target.x - this.x, dir = Math.abs(dx) < 6 * u ? 0 : Math.sign(dx);
      this.wander += dt * 0.7;
      this.x += (dir * this.speed + Math.sin(this.wander) * 6 * u) * dt;
      this.x = clamp(this.x, -120 * u, w.width + 120 * u);
      this.baseY = approach(this.baseY, clamp(this.target.y, w.groundTop, w.groundBottom), 10 * u * dt);
    }
    const ps = w.particles;
    if (ps && this.scaleT > 0.2) {
      this.debrisAcc += dt * 24 * this.scaleT;
      let n = Math.floor(this.debrisAcc);
      if (n) { this.debrisAcc -= n; ps.emitDebris(n, this); }
      this.dustAcc += dt * 16 * this.scaleT;
      n = Math.floor(this.dustAcc);
      if (n) { this.dustAcc -= n; ps.emitDust(n, this.screenX - 40 * u, this.screenX + 40 * u, this.baseY - 6 * u, this.baseY + 4 * u); }
    }
  }

  draw(ctx) {
    if (!this.active || this.scaleT <= 0.01) return;
    const u = this.world.unit, segs = 18, H = this.baseY - this.topY, st = this.scaleT;
    // top anchor: dark cloud blob the funnel hangs from
    ctx.fillStyle = `rgba(70,74,84,${0.8 * st})`;
    ctx.beginPath(); ctx.ellipse(this.centerAt(1), this.topY, this.topR * 1.5, this.topR * 0.4 + 6 * u, 0, 0, TAU); ctx.fill();
    for (let i = 0; i < segs; i++) {
      const h0 = i / segs, h1 = (i + 1) / segs;
      const c0 = this.centerAt(h0), c1 = this.centerAt(h1), w0 = this.widthAt(h0), w1 = this.widthAt(h1);
      const y0 = this.baseY - H * h0, y1 = this.baseY - H * h1;
      const stripe = 0.5 + 0.5 * Math.sin(i * 0.95 - this.time * 6 * this.spinDir);
      const shade = lerp(0.6, 0.95, stripe);
      ctx.fillStyle = `rgba(${(118 * shade) | 0},${(110 * shade) | 0},${(102 * shade) | 0},${0.8 * st})`;
      ctx.beginPath();
      ctx.moveTo(c0 - w0, y0); ctx.lineTo(c0 + w0, y0); ctx.lineTo(c1 + w1, y1); ctx.lineTo(c1 - w1, y1);
      ctx.closePath(); ctx.fill();
    }
    // lit rim on the sun-facing side
    ctx.strokeStyle = `rgba(200,190,175,${0.35 * st})`; ctx.lineWidth = Math.max(1, 1.5 * u);
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) { const h = i / segs; const px = this.centerAt(h) + this.widthAt(h) * 0.9, py = this.baseY - H * h; if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }
    ctx.stroke();
    // base dust cloud
    const sx = this.screenX;
    ctx.fillStyle = `rgba(160,140,108,${0.5 * st})`;
    ctx.beginPath(); ctx.ellipse(sx, this.baseY, 52 * u * st, 12 * u * st, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = `rgba(190,172,140,${0.35 * st})`;
    ctx.beginPath(); ctx.ellipse(sx - 8 * u, this.baseY - 6 * u * st, 36 * u * st, 10 * u * st, 0, 0, TAU); ctx.fill();
  }
}

/* ----------------------------------------------------------------------------
 * WeatherManager — owns the active weather, the cross-fade and the emitters
 * ------------------------------------------------------------------------- */
class WeatherManager {
  constructor(world, particles) {
    this.world = world; this.particles = particles;
    this.current = 'sunny'; this.previous = 'sunny'; this.t = 1; this.transitionTime = 2.5;
    this.params = {};
    for (const k of WEATHER_NUMERIC) this.params[k] = WEATHERS.sunny[k];
    this.lightning = new Lightning(world);
    this.tornado = new Tornado(world);
    this.rainAcc = 0; this.snowAcc = 0; this.dustAcc = 0; this.mistAcc = 0;
    this.onChange = null;
  }
  get def() { return WEATHERS[this.current]; }
  /** Season gating: snow only falls in the (cool, high-pressure) dry season. */
  isAvailable(key, season) { return !(WEATHERS[key].dryOnly && season !== 'dry'); }
  unavailableReason(key, season) {
    return WEATHERS[key].dryOnly && season !== 'dry' ? 'Snow only falls in the Dry Season' : '';
  }
  /**
   * Switch weather. Old particles are NOT deleted: their spawn rate cross-fades
   * to zero over `transitionTime`, they finish falling and are swap-released back
   * into the pool. Animals keep their positions and states.
   */
  set(key) {
    if (!WEATHERS[key] || key === this.current) return false;
    this.previous = this.current; this.current = key; this.t = 0;
    if (key === 'tornado') this.tornado.activate(); else if (this.tornado.active) this.tornado.deactivate();
    if (this.onChange) this.onChange(key, this.previous);
    return true;
  }
  update(dt, animals) {
    const w = this.world, u = w.unit, ps = this.particles;
    if (this.t < 1) this.t = Math.min(1, this.t + dt / this.transitionTime);
    const k = smoothstep(this.t), A = WEATHERS[this.previous], B = WEATHERS[this.current], P = this.params;
    for (const n of WEATHER_NUMERIC) P[n] = lerp(A[n], B[n], k);

    const ws = w.width / 800;
    let n;
    this.rainAcc += dt * P.rain * 430 * ws; n = Math.floor(this.rainAcc);
    if (n) { this.rainAcc -= n; ps.emitRain(n, P.rain > 0.7); }
    this.snowAcc += dt * P.snow * 95 * ws; n = Math.floor(this.snowAcc);
    if (n) { this.snowAcc -= n; ps.emitSnow(n); }
    this.dustAcc += dt * P.dust * (1 - w.env.seasonT) * 3.5 * ws; n = Math.floor(this.dustAcc);
    if (n) { this.dustAcc -= n; ps.emitDust(n, -20, w.width + 20, w.groundTop, w.groundBottom); }
    this.mistAcc += dt * P.fog * 2.5 * ws; n = Math.floor(this.mistAcc);
    if (n) { this.mistAcc -= n; ps.emitMist(n); }

    this.lightning.update(dt, P.lightning, animals);
    this.tornado.update(dt, animals);
    ps.wind = P.wind * u;
    ps.tornado = this.tornado.active ? this.tornado : null;
  }
}
