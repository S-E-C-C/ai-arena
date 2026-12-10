'use strict';
/* =============================================================================
 * background.js — everything that is not an animal, a particle or weather:
 * seasonal palette, sky + sun, parallax clouds / mountain ridges / hills,
 * ground, grass tufts, bushes, acacia trees, the water hole, puddles, snow
 * cover and a flock of birds.
 *
 * Parallax: every layer is offset by world.camX * factor, where factor grows
 * from 0 (sky) through 0.1 (far ridge) to 1.0 (front of the ground band).
 * Ground objects use parallaxFactor(world, y) so depth and parallax agree.
 * ========================================================================== */

const SEASON_PALETTES = {
  dry: {
    skyTop: hex('#4C8BD3'), skyMid: hex('#9DC6E8'), skyHorizon: hex('#F4D9A2'),
    sun: hex('#FFE9A6'), haze: hex('#EAD6AE'),
    mountainFar: hex('#9CA7C8'), mountainNear: hex('#8C8CA6'), hills: hex('#B99C5C'),
    groundFar: hex('#DDBB6E'), groundNear: hex('#C69A4C'),
    grass: hex('#DDB85A'), grassDark: hex('#B48D3C'),
    canopy: hex('#8E9E3E'), canopyDark: hex('#606F27'), trunk: hex('#5C4128'),
    water: hex('#6FA6C8'), mud: hex('#8F6B3C'), cloud: hex('#FFF7E8'),
  },
  wet: {
    skyTop: hex('#2E6DBD'), skyMid: hex('#80B4E6'), skyHorizon: hex('#DCEAD6'),
    sun: hex('#FFF5CC'), haze: hex('#CFE0CF'),
    mountainFar: hex('#7E97B8'), mountainNear: hex('#5F7E7A'), hills: hex('#6F9B4C'),
    groundFar: hex('#93BB5E'), groundNear: hex('#6E9A3E'),
    grass: hex('#84B948'), grassDark: hex('#4F7B2B'),
    canopy: hex('#4F8F3A'), canopyDark: hex('#2F6224'), trunk: hex('#4F3A26'),
    water: hex('#4C8FC2'), mud: hex('#6F5B3D'), cloud: hex('#FFFFFF'),
  },
};
const PALETTE_KEYS = Object.keys(SEASON_PALETTES.dry);
const STORM_TINT = hex('#3F4754');
const SNOW_WHITE = hex('#F3F6FA');
const WET_DARK = hex('#2B2416');

/** Per-frame colour table: season blend → storm darkening → wetness → snow. */
class Palette {
  constructor() {
    this.c = {}; this.s = {};
    for (const k of PALETTE_KEYS) { this.c[k] = [0, 0, 0]; this.s[k] = '#000'; }
    this.c.cloudShade = [0, 0, 0]; this.s.cloudShade = '#000';
    this.c.farHaze = [0, 0, 0]; this.s.farHaze = '#000';
    this.c.nearHaze = [0, 0, 0]; this.s.nearHaze = '#000';
    this.brightness = 1;
  }

  /** @param env {seasonT, darkness, snowCover, wetness} */
  compute(env) {
    const d = env.darkness, snow = env.snowCover, wet = env.wetness, c = this.c;
    const dry = SEASON_PALETTES.dry, wetP = SEASON_PALETTES.wet;
    for (const k of PALETTE_KEYS) mixColor(dry[k], wetP[k], env.seasonT, c[k]);

    /* storm darkening — the sky loses the most light, the ground the least */
    const darken = (k, f) => mixColor(c[k], STORM_TINT, clamp(d * f, 0, 1), c[k]);
    darken('skyTop', 0.7); darken('skyMid', 0.65); darken('skyHorizon', 0.6); darken('haze', 0.55);
    darken('mountainFar', 0.5); darken('mountainNear', 0.5); darken('hills', 0.45);
    darken('groundFar', 0.42); darken('groundNear', 0.42); darken('grass', 0.42); darken('grassDark', 0.42);
    darken('canopy', 0.4); darken('canopyDark', 0.4); darken('trunk', 0.3); darken('water', 0.4); darken('mud', 0.35);
    mixColor(c.cloud, STORM_TINT, clamp(d * 0.75, 0, 1), c.cloud);
    mixColor(c.cloud, STORM_TINT, 0.45, c.cloudShade);

    /* rain-soaked ground reads darker and more saturated */
    mixColor(c.groundFar, WET_DARK, wet * 0.18, c.groundFar);
    mixColor(c.groundNear, WET_DARK, wet * 0.22, c.groundNear);

    /* snow cover whitens the ground band, hills and tree tops */
    if (snow > 0.001) {
      mixColor(c.groundFar, SNOW_WHITE, snow * 0.85, c.groundFar);
      mixColor(c.groundNear, SNOW_WHITE, snow * 0.8, c.groundNear);
      mixColor(c.grass, SNOW_WHITE, snow * 0.6, c.grass);
      mixColor(c.grassDark, SNOW_WHITE, snow * 0.4, c.grassDark);
      mixColor(c.hills, SNOW_WHITE, snow * 0.65, c.hills);
      mixColor(c.mountainNear, SNOW_WHITE, snow * 0.5, c.mountainNear);
      mixColor(c.canopy, SNOW_WHITE, snow * 0.3, c.canopy);
    }
    mixColor(c.mountainFar, c.skyHorizon, 0.42, c.farHaze);
    mixColor(c.mountainNear, c.skyHorizon, 0.18, c.nearHaze);
    this.brightness = 1 - d * 0.6;
    for (const k in c) this.s[k] = rgbStr(c[k]);
  }
}

/* ----------------------------------------------------------------------------
 * Sky + sun
 * ------------------------------------------------------------------------- */
class Sky {
  draw(ctx, world) {
    const pal = world.palette, W = world.width, hz = world.horizon;
    const g = ctx.createLinearGradient(0, 0, 0, hz);
    g.addColorStop(0, pal.s.skyTop); g.addColorStop(0.55, pal.s.skyMid); g.addColorStop(1, pal.s.skyHorizon);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, hz + 2);

    const e = world.env;
    const sunAlpha = Math.pow(1 - e.darkness, 1.7) * (1 - e.cloudiness * 0.3);
    if (sunAlpha > 0.02) {
      const x = W * 0.74 - world.camX * 0.02, y = hz * 0.28, r = world.height * 0.06;
      const glow = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 4.5);
      glow.addColorStop(0, rgbaStr(pal.c.sun, 0.55 * sunAlpha));
      glow.addColorStop(0.4, rgbaStr(pal.c.sun, 0.18 * sunAlpha));
      glow.addColorStop(1, rgbaStr(pal.c.sun, 0));
      ctx.fillStyle = glow; ctx.fillRect(x - r * 4.5, y - r * 4.5, r * 9, r * 9);
      ctx.globalAlpha = sunAlpha;
      ctx.fillStyle = pal.s.sun; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}

/* ----------------------------------------------------------------------------
 * Clouds — puffy clusters that fade in with cloudiness and drift with the wind
 * ------------------------------------------------------------------------- */
class CloudLayer {
  constructor(n = 11) {
    this.clouds = [];
    for (let i = 0; i < n; i++) {
      const np = randInt(4, 7), puffs = [];
      for (let k = 0; k < np; k++) {
        const edge = (k === 0 || k === np - 1) ? 0.72 : 1;
        puffs.push({ dx: ((k / (np - 1)) - 0.5) * 1.7 + rand(-0.12, 0.12), dy: rand(-0.28, 0.08) * edge, r: rand(0.36, 0.6) * edge });
      }
      this.clouds.push({ fx: rand(-0.2, 1.2), fy: rand(0.06, 0.45), size: rand(0.55, 1.35), speed: rand(4, 11), alpha: i < 3 ? 1 : 0, puffs });
    }
  }
  update(dt, world) {
    const e = world.env, visible = Math.round(e.cloudiness * this.clouds.length), u = world.unit;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.alpha = approach(c.alpha, i < visible ? 1 : 0, dt * 0.3);
      c.fx += ((c.speed + e.wind * 0.22) * u * dt) / world.width;
      if (c.fx > 1.4) { c.fx = -0.4; c.fy = rand(0.06, 0.45); }
      else if (c.fx < -0.45) c.fx = 1.4;
    }
  }
  draw(ctx, world) {
    const pal = world.palette, hz = world.horizon, base = world.height * 0.105;
    for (const c of this.clouds) {
      if (c.alpha <= 0.01) continue;
      const x = c.fx * world.width - world.camX * 0.08, y = c.fy * hz, s = base * c.size;
      ctx.globalAlpha = c.alpha * 0.96;
      ctx.fillStyle = pal.s.cloudShade; ctx.beginPath();
      for (const p of c.puffs) { const px = x + p.dx * s, py = y + p.dy * s + s * 0.14, r = p.r * s; ctx.moveTo(px + r, py); ctx.arc(px, py, r, 0, TAU); }
      ctx.fill();
      ctx.fillStyle = pal.s.cloud; ctx.beginPath();
      for (const p of c.puffs) { const px = x + p.dx * s, py = y + p.dy * s - s * 0.04, r = p.r * s * 0.9; ctx.moveTo(px + r, py); ctx.arc(px, py, r, 0, TAU); }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/* ----------------------------------------------------------------------------
 * Mountain ridges — noise-generated silhouettes, optional snow-capped peak
 * ------------------------------------------------------------------------- */
class Ridge {
  constructor(opts) {
    Object.assign(this, { parallax: 0.1, heightFrac: 0.2, baseFrac: 0.02, rough: 5, points: 40, seed: 1, peak: null, snowCap: false }, opts);
    this.xs = null; this.ys = null;
  }
  resize(world) {
    const n = this.points, span = world.width * 1.6, x0 = -world.width * 0.3;
    this.xs = new Float32Array(n); this.ys = new Float32Array(n);
    let peakIdx = 0, peakY = Infinity;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      let h = fbm1(this.seed + t * this.rough, 3) * 0.75 + fbm1(this.seed * 3 + t * this.rough * 3, 2) * 0.25;
      if (this.peak) { const d = (t - this.peak.t) / this.peak.w; h += this.peak.amp * Math.exp(-d * d); }
      this.xs[i] = x0 + t * span;
      this.ys[i] = world.horizon - (this.baseFrac + this.heightFrac * h) * world.height;
      if (this.ys[i] < peakY) { peakY = this.ys[i]; peakIdx = i; }
    }
    this.peakIdx = peakIdx;
    this.capY = peakY + world.height * 0.055;
  }
  draw(ctx, world, colorStr) {
    const off = world.camX * this.parallax, n = this.xs.length, hz = world.horizon + 3;
    ctx.fillStyle = colorStr;
    ctx.beginPath(); ctx.moveTo(this.xs[0] - off, hz);
    for (let i = 0; i < n; i++) ctx.lineTo(this.xs[i] - off, this.ys[i]);
    ctx.lineTo(this.xs[n - 1] - off, hz); ctx.closePath(); ctx.fill();

    if (this.snowCap) {
      // permanent cap on the tallest peak; grows while it snows
      let i0 = this.peakIdx, i1 = this.peakIdx;
      while (i0 > 0 && this.ys[i0 - 1] < this.capY) i0--;
      while (i1 < n - 1 && this.ys[i1 + 1] < this.capY) i1++;
      const capY = this.capY + world.height * 0.02 * (1 - world.env.snowCover);
      ctx.fillStyle = `rgba(245,248,252,${0.85 * world.palette.brightness + 0.1})`;
      ctx.beginPath(); ctx.moveTo(this.xs[i0] - off, capY);
      for (let i = i0; i <= i1; i++) ctx.lineTo(this.xs[i] - off, Math.min(this.ys[i], capY));
      ctx.lineTo(this.xs[i1] - off, capY); ctx.closePath(); ctx.fill();
    }
  }
}

/* ----------------------------------------------------------------------------
 * Grass — swaying tufts bucketed by depth (4 colour/width groups → 4 strokes)
 * ------------------------------------------------------------------------- */
class GrassField {
  constructor() { this.n = 0; this.buckets = [[], [], [], []]; this.frontBuckets = [[], [], [], []]; }
  resize(world) {
    const n = this.n = clamp(Math.round(world.width / 5.5), 70, 280);
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.h = new Float32Array(n); this.ph = new Float32Array(n);
    for (let b = 0; b < 4; b++) { this.buckets[b].length = 0; this.frontBuckets[b].length = 0; }
    for (let i = 0; i < n; i++) {
      this.x[i] = rand(-0.1, 1.1) * world.width;
      const t = Math.pow(Math.random(), 0.8);          // slightly more tufts in front
      this.y[i] = lerp(world.groundTop, world.groundBottom + 4 * world.unit, t);
      this.h[i] = rand(7, 15) * world.unit * depthScale(world, this.y[i]);
      this.ph[i] = rand(TAU);
      const b = Math.min(3, Math.floor(t * 4));
      (t > 0.86 ? this.frontBuckets : this.buckets)[b].push(i);
    }
  }
  _tmp = [0, 0, 0];
  draw(ctx, world, front) {
    const pal = world.palette, u = world.unit, time = world.time, e = world.env;
    const sway = (1.4 + e.wind * 0.04) * u, cam = world.camX;
    const groups = front ? this.frontBuckets : this.buckets;
    ctx.lineCap = 'round';
    for (let b = 0; b < 4; b++) {
      const idx = groups[b]; if (idx.length === 0) continue;
      const dt_ = (b + 0.5) / 4;
      ctx.strokeStyle = rgbStr(mixColor(pal.c.grassDark, pal.c.grass, 0.2 + 0.8 * dt_, this._tmp));
      ctx.lineWidth = Math.max(0.8, lerp(0.9, 2.1, dt_) * u);
      ctx.beginPath();
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k], y = this.y[i], h = this.h[i];
        const x = this.x[i] - cam * parallaxFactor(world, y);
        const sx = Math.sin(time * 2.2 + this.ph[i] + x * 0.012) * sway * (h / (10 * u));
        for (let bl = -1; bl <= 1; bl++) {
          const bx = x + bl * 1.6 * u, hh = h * (1 - Math.abs(bl) * 0.22);
          ctx.moveTo(bx, y);
          ctx.quadraticCurveTo(bx + sx * 0.35, y - hh * 0.55, bx + bl * 3.2 * u + sx, y - hh);
        }
      }
      ctx.stroke();
    }
  }
}

/* ----------------------------------------------------------------------------
 * Acacia tree — flat-topped umbrella canopy; leopards climb to `perch`
 * ------------------------------------------------------------------------- */
class AcaciaTree {
  constructor(fx, ft, size) {
    this.fx = fx; this.ft = ft; this.size = size; this.phase = rand(TAU);
    this.kind = 'tree'; this.x = 0; this.y = 0; this.s = 1; this.h = 0; this.lean = 0;
    this.leafTimer = rand(0.5, 2);
  }
  resize(world) {
    this.world = world;
    this.x = this.fx * world.width;
    this.y = lerp(world.groundTop, world.groundBottom, this.ft);
    this.s = depthScale(world, this.y) * world.unit * this.size;
    this.h = 96 * this.s; this.lean = 9 * this.s;
  }
  get sortY() { return this.y; }
  /** Where a climbing leopard ends up (world coords, relative to the tree base). */
  get perchHeight() { return this.h * 0.5; }
  get perchDx() { return this.lean * 0.95; }
  get canopyX() { return this.x + this.lean + 4 * this.s; }
  get canopyY() { return this.y - this.h * 0.78; }
  screenX(world) { return this.x - world.camX * parallaxFactor(world, this.y); }

  update(dt, world) {
    // strong wind tears a leaf off now and then
    if (world.env.wind > 70 && world.particles) {
      this.leafTimer -= dt;
      if (this.leafTimer <= 0) {
        this.leafTimer = rand(0.4, 1.6) * (140 / world.env.wind);
        world.particles.emitLeaf(this.screenX(world) + rand(-30, 30) * this.s, this.canopyY + rand(-4, 6) * this.s);
      }
    }
  }
  draw(ctx, world = this.world) {
    const pal = world.palette, s = this.s, x = this.screenX(world), y = this.y, h = this.h, e = world.env;
    const sway = Math.sin(world.time * 1.15 + this.phase) * (0.5 + e.wind * 0.025) * s;
    const cx = x + this.lean + 4 * s + sway, cy = y - h * 0.78;

    ctx.fillStyle = `rgba(40,28,8,${0.2 * pal.brightness})`;
    ctx.beginPath(); ctx.ellipse(x + 14 * s, y + 1, 34 * s, 5.5 * s, 0, 0, TAU); ctx.fill();

    ctx.fillStyle = pal.s.trunk;
    ctx.beginPath();
    ctx.moveTo(x - 5.5 * s, y); ctx.lineTo(x + 5.5 * s, y);
    ctx.lineTo(x + this.lean + 2.6 * s, y - h * 0.52); ctx.lineTo(x + this.lean - 2.6 * s, y - h * 0.52);
    ctx.closePath(); ctx.fill();

    ctx.strokeStyle = pal.s.trunk; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1, 2.6 * s);
    const tx = x + this.lean, ty = y - h * 0.52;
    ctx.beginPath();
    ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx - 12 * s, ty - 10 * s, cx - 28 * s, cy + 4 * s);
    ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx + 14 * s, ty - 8 * s, cx + 30 * s, cy + 5 * s);
    ctx.moveTo(tx, ty); ctx.lineTo(cx + 2 * s, cy - 2 * s);
    ctx.stroke();

    ctx.fillStyle = pal.s.canopyDark;
    ctx.beginPath(); ctx.ellipse(cx, cy + 4 * s, 46 * s, 10 * s, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = pal.s.canopy;
    ctx.beginPath();
    ctx.ellipse(cx - 15 * s, cy - 1 * s, 25 * s, 8.5 * s, 0, 0, TAU);
    ctx.ellipse(cx + 12 * s, cy - 3 * s, 28 * s, 9 * s, 0, 0, TAU);
    ctx.ellipse(cx + 1 * s, cy - 8 * s, 20 * s, 6.5 * s, 0, 0, TAU);
    ctx.fill();
    if (e.snowCover > 0.02) {
      ctx.fillStyle = `rgba(245,248,252,${0.85 * e.snowCover})`;
      ctx.beginPath();
      ctx.ellipse(cx - 15 * s, cy - 5 * s, 23 * s, 4 * s, 0, 0, TAU);
      ctx.ellipse(cx + 12 * s, cy - 7.5 * s, 26 * s, 4.2 * s, 0, 0, TAU);
      ctx.ellipse(cx + 1 * s, cy - 12 * s, 18 * s, 3.2 * s, 0, 0, TAU);
      ctx.fill();
    }
  }
}

/* ----------------------------------------------------------------------------
 * Water hole — shrinks in the dry season, swells with rain
 * ------------------------------------------------------------------------- */
class WaterHole {
  constructor(fx, ft) { this.fx = fx; this.ft = ft; this.x = 0; this.y = 0; this.baseR = 0; this.rx = 0; this.ry = 0; }
  resize(world) {
    this.x = this.fx * world.width; this.y = lerp(world.groundTop, world.groundBottom, this.ft);
    this.baseR = 78 * world.unit * depthScale(world, this.y);
    const e = world.env; this.rx = this.baseR * (0.5 + 0.5 * e.seasonT); this.ry = this.rx * 0.3;
  }
  update(dt, world) {
    const e = world.env;
    // season transition: the pool slowly fills (wet) or evaporates (dry); rain tops it up
    const target = this.baseR * (0.5 + 0.5 * e.seasonT) * (1 + 0.22 * e.wetness);
    this.rx = approach(this.rx, target, this.baseR * 0.12 * dt);
    this.ry = this.rx * 0.3;
  }
  screenX(world) { return this.x - world.camX * parallaxFactor(world, this.y); }
  get left() { return this.x - this.rx; }
  contains(px, py) {
    const dx = (px - this.x) / this.rx, dy = (py - this.y) / this.ry;
    return dx * dx + dy * dy <= 1;
  }
  draw(ctx, world) {
    const pal = world.palette, x = this.screenX(world), y = this.y, rx = this.rx, ry = this.ry, t = world.time;
    ctx.fillStyle = pal.s.mud;
    ctx.beginPath(); ctx.ellipse(x, y + ry * 0.12, rx * 1.16, ry * 1.3, 0, 0, TAU); ctx.fill();
    const g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
    g.addColorStop(0, pal.s.skyMid); g.addColorStop(1, pal.s.water);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = Math.max(0.8, world.unit);
    for (let i = 0; i < 3; i++) {
      const k = ((t * 0.25 + i / 3) % 1);
      ctx.globalAlpha = (1 - k) * 0.5;
      ctx.beginPath(); ctx.ellipse(x - rx * 0.1, y + ry * 0.1, rx * (0.15 + 0.7 * k), ry * (0.15 + 0.7 * k), 0, 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

/* ----------------------------------------------------------------------------
 * Ground state — puddles that fill in rain and evaporate in sun, snow cover
 * ------------------------------------------------------------------------- */
class GroundEffects {
  constructor() {
    this.puddles = [];
    for (let i = 0; i < 9; i++) this.puddles.push({ fx: rand(0.05, 0.95), ft: rand(0.05, 0.95), size: rand(0.6, 1.4), rate: rand(0.7, 1.3), fill: 0, x: 0, y: 0 });
    this.patches = [];
    for (let i = 0; i < 18; i++) this.patches.push({ fx: rand(-0.05, 1.05), ft: rand(0, 1), w: rand(0.6, 1.5), x: 0, y: 0 });
    this.snowCover = 0; this.wetness = 0;
  }
  resize(world) {
    for (const p of this.puddles) { p.x = p.fx * world.width; p.y = lerp(world.groundTop, world.groundBottom, p.ft); }
    for (const p of this.patches) { p.x = p.fx * world.width; p.y = lerp(world.groundTop, world.groundBottom, p.ft); }
  }
  update(dt, world) {
    const e = world.env, raining = e.rain > 0.05, snowing = e.snow > 0.05, sunny = e.darkness < 0.15;
    for (const p of this.puddles) {
      if (raining) p.fill = Math.min(1, p.fill + dt * e.rain * 0.09 * p.rate);
      else p.fill = Math.max(0, p.fill - dt * (sunny ? 0.045 : 0.012) * (1 + 0.5 * (1 - e.seasonT)));
    }
    this.wetness = approach(this.wetness, raining ? 1 : 0, dt * (raining ? 0.25 : (sunny ? 0.08 : 0.03)));
    this.snowCover = approach(this.snowCover, snowing ? 1 : 0, snowing ? dt / 22 : dt / (sunny ? 12 : 35));
  }
  hitPuddle(x, y, world) {
    const u = world.unit;
    for (const p of this.puddles) {
      if (p.fill < 0.2) continue;
      const rx = 26 * u * p.size * (0.3 + 0.7 * p.fill) * depthScale(world, p.y), ry = rx * 0.3;
      const dx = (x - p.x) / rx, dy = (y - p.y) / ry;
      if (dx * dx + dy * dy <= 1) return p;
    }
    return null;
  }
  drawPuddles(ctx, world) {
    const pal = world.palette, u = world.unit;
    for (const p of this.puddles) {
      if (p.fill < 0.03) continue;
      const x = p.x - world.camX * parallaxFactor(world, p.y);
      const rx = 26 * u * p.size * (0.3 + 0.7 * p.fill) * depthScale(world, p.y), ry = rx * 0.3;
      ctx.globalAlpha = Math.min(1, p.fill * 1.6) * 0.85;
      ctx.fillStyle = pal.s.mud;
      ctx.beginPath(); ctx.ellipse(x, p.y + ry * 0.15, rx * 1.12, ry * 1.25, 0, 0, TAU); ctx.fill();
      const g = ctx.createLinearGradient(0, p.y - ry, 0, p.y + ry);
      g.addColorStop(0, pal.s.skyMid); g.addColorStop(1, pal.s.water);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, p.y, rx, ry, 0, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  drawSnow(ctx, world) {
    const sc = this.snowCover; if (sc < 0.02) return;
    const u = world.unit;
    ctx.fillStyle = `rgba(248,250,253,${0.55 * sc})`;
    ctx.beginPath();
    for (const p of this.patches) {
      const x = p.x - world.camX * parallaxFactor(world, p.y), rx = 40 * u * p.w * depthScale(world, p.y) * (0.4 + 0.6 * sc);
      ctx.moveTo(x + rx, p.y); ctx.ellipse(x, p.y, rx, rx * 0.22, 0, 0, TAU);
    }
    ctx.fill();
  }
}

/* ----------------------------------------------------------------------------
 * Birds — a distant flock, hidden in bad weather
 * ------------------------------------------------------------------------- */
class Flock {
  constructor(n = 7) {
    this.birds = [];
    for (let i = 0; i < n; i++) this.birds.push({ fx: rand(0, 1), fy: rand(0.12, 0.4), speed: rand(18, 30), phase: rand(TAU), size: rand(0.7, 1.2) });
  }
  update(dt, world) {
    for (const b of this.birds) {
      b.fx += (b.speed * world.unit * dt) / world.width;
      if (b.fx > 1.1) { b.fx = -0.1; b.fy = rand(0.12, 0.4); }
    }
  }
  draw(ctx, world) {
    const e = world.env, alpha = clamp(1 - e.darkness * 1.8 - e.snow, 0, 1) * 0.75;
    if (alpha < 0.02) return;
    ctx.strokeStyle = `rgba(40,40,50,${alpha})`; ctx.lineWidth = Math.max(0.8, 1.1 * world.unit); ctx.lineCap = 'round';
    ctx.beginPath();
    for (const b of this.birds) {
      const x = b.fx * world.width - world.camX * 0.05, y = b.fy * world.horizon, w = 5 * world.unit * b.size;
      const flap = Math.sin(world.time * 7 + b.phase) * 0.6;
      ctx.moveTo(x - w, y - flap * w); ctx.quadraticCurveTo(x - w * 0.4, y + w * 0.2, x, y); ctx.quadraticCurveTo(x + w * 0.4, y + w * 0.2, x + w, y - flap * w);
    }
    ctx.stroke();
  }
}

/* ----------------------------------------------------------------------------
 * Scenery — owns and orchestrates all of the above
 * ------------------------------------------------------------------------- */
class Scenery {
  constructor(world) {
    this.world = world;
    this.sky = new Sky();
    this.clouds = new CloudLayer();
    this.farRidge = new Ridge({ parallax: 0.1, heightFrac: 0.19, baseFrac: 0.03, rough: 4.5, seed: 11, points: 48, peak: { t: 0.37, w: 0.07, amp: 0.9 }, snowCap: true });
    this.nearRidge = new Ridge({ parallax: 0.22, heightFrac: 0.1, baseFrac: 0.012, rough: 7, seed: 29, points: 44 });
    this.hills = new Ridge({ parallax: 0.34, heightFrac: 0.035, baseFrac: 0.002, rough: 9, seed: 53, points: 36 });
    this.grass = new GrassField();
    this.ground = new GroundEffects();
    this.birds = new Flock();
    this.waterHole = new WaterHole(0.6, 0.42);
    this.trees = [
      new AcaciaTree(0.14, 0.14, 1.0), new AcaciaTree(0.86, 0.1, 0.85),
      new AcaciaTree(0.42, 0.06, 0.7), new AcaciaTree(0.3, 0.9, 1.05), new AcaciaTree(0.93, 0.95, 0.9),
    ];
    this.bushes = [];
    for (let i = 0; i < 9; i++) this.bushes.push({ fx: rand(0, 1), ft: rand(0, 1), size: rand(0.6, 1.2), x: 0, y: 0 });
  }
  resize() {
    const w = this.world;
    this.farRidge.resize(w); this.nearRidge.resize(w); this.hills.resize(w);
    this.grass.resize(w); this.ground.resize(w); this.waterHole.resize(w);
    for (const t of this.trees) t.resize(w);
    for (const b of this.bushes) { b.x = b.fx * w.width; b.y = lerp(w.groundTop, w.groundBottom, b.ft); }
  }
  update(dt) {
    const w = this.world;
    this.clouds.update(dt, w); this.birds.update(dt, w);
    this.ground.update(dt, w); this.waterHole.update(dt, w);
    for (const t of this.trees) t.update(dt, w);
  }
  drawBackdrop(ctx) {
    const w = this.world, pal = w.palette;
    this.sky.draw(ctx, w);
    this.birds.draw(ctx, w);
    this.clouds.draw(ctx, w);
    this.farRidge.draw(ctx, w, pal.s.farHaze);
    this.nearRidge.draw(ctx, w, pal.s.nearHaze);
    this.hills.draw(ctx, w, pal.s.hills);
    // ground
    const g = ctx.createLinearGradient(0, w.horizon, 0, w.height);
    g.addColorStop(0, pal.s.groundFar); g.addColorStop(1, pal.s.groundNear);
    ctx.fillStyle = g; ctx.fillRect(0, w.horizon - 1, w.width, w.height - w.horizon + 1);
    // horizon haze softens the ridge/ground seam
    const hzh = w.height * 0.07;
    const hg = ctx.createLinearGradient(0, w.horizon - hzh * 0.4, 0, w.horizon + hzh);
    hg.addColorStop(0, rgbaStr(pal.c.haze, 0.55)); hg.addColorStop(1, rgbaStr(pal.c.haze, 0));
    ctx.fillStyle = hg; ctx.fillRect(0, w.horizon - hzh * 0.4, w.width, hzh * 1.4);
    this.ground.drawSnow(ctx, w);
    // bushes
    const u = w.unit;
    for (const b of this.bushes) {
      const x = b.x - w.camX * parallaxFactor(w, b.y), s = 9 * u * b.size * depthScale(w, b.y);
      ctx.fillStyle = pal.s.canopyDark; ctx.beginPath();
      ctx.ellipse(x, b.y - s * 0.5, s * 1.5, s * 0.75, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = pal.s.canopy; ctx.beginPath();
      ctx.ellipse(x - s * 0.4, b.y - s * 0.8, s * 0.9, s * 0.6, 0, 0, TAU);
      ctx.ellipse(x + s * 0.5, b.y - s * 0.75, s * 0.8, s * 0.55, 0, 0, TAU); ctx.fill();
    }
    this.waterHole.draw(ctx, w);
    this.ground.drawPuddles(ctx, w);
    this.grass.draw(ctx, w, false);
  }
  drawForeground(ctx) { this.grass.draw(ctx, this.world, true); }
  drawFog(ctx) {
    const w = this.world, f = w.env.fog; if (f < 0.01) return;
    const g = ctx.createLinearGradient(0, w.horizon - w.height * 0.2, 0, w.height);
    g.addColorStop(0, rgbaStr(w.palette.c.haze, 0));
    g.addColorStop(0.3, rgbaStr(w.palette.c.haze, 0.38 * f));
    g.addColorStop(1, rgbaStr(w.palette.c.haze, 0.12 * f));
    ctx.fillStyle = g; ctx.fillRect(0, w.horizon - w.height * 0.2, w.width, w.height);
  }
}
