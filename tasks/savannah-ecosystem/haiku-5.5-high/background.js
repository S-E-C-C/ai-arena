'use strict';
/* background.js — parallax scenery: sky, sun, drifting clouds, distant peaks, hills, acacia trees,
   grass, waterhole, puddles and snow cover. Colours blend between the DRY and WET palettes. */

const PALETTE_KEYS = ['skyTop', 'skyLow', 'sun', 'cloud', 'far', 'hill', 'grassBack', 'grass', 'ground', 'tree', 'water'];
const PALETTE = Object.freeze({
  dry: {
    skyTop: [74, 136, 198], skyLow: [250, 208, 146], sun: [255, 238, 176], cloud: [255, 247, 232],
    far: [150, 118, 132], hill: [178, 140, 92], grassBack: [156, 142, 62], grass: [204, 168, 80],
    ground: [184, 138, 74], tree: [72, 58, 34], water: [72, 128, 150],
  },
  wet: {
    skyTop: [62, 118, 176], skyLow: [188, 224, 226], sun: [255, 246, 206], cloud: [238, 244, 248],
    far: [94, 124, 140], hill: [84, 142, 98], grassBack: [50, 110, 52], grass: [96, 182, 74],
    ground: [80, 136, 62], tree: [36, 60, 34], water: [60, 130, 160],
  },
});
const STORM_TINT = [38, 42, 58];
const SNOW_WHITE = [240, 246, 255];
/* Distant peaks as fractions of (width, height). The shape spans exactly one screen width, so it tiles. */
const PEAKS = [[0, 0.46], [0.09, 0.34], [0.17, 0.4], [0.3, 0.16], [0.38, 0.3], [0.5, 0.26],
  [0.6, 0.34], [0.72, 0.2], [0.84, 0.38], [0.92, 0.3], [1, 0.44]];
const TREE_FRACTIONS = [0.13, 0.39, 0.64, 0.9];

class Background {
  constructor() {
    this.W = 1; this.H = 1; this.groundY = 1; this.u = 1;
    this.t = 0;
    this.scroll = 0;          // parallax offset of the distant peaks
    this.trees = [];          // {x, height} — also used by leopards for climbing
    this.clouds = [];
    this.blades = [];         // front grass (drawn over animals)
    this.backBlades = [];     // rear grass (drawn under animals)
    this.puddles = [];
    this.waterX = 0;
    this.cur = {};            // blended palette, reused every frame (no per-frame allocation)
    for (const k of PALETTE_KEYS) this.cur[k] = [0, 0, 0];
    this.tmp = [0, 0, 0];
  }

  resize(W, H, groundY, u) {
    this.W = W; this.H = H; this.groundY = groundY; this.u = u;
    this.trees = TREE_FRACTIONS.map(f => ({ x: f * W, height: 14 }));
    this.waterX = 0.55 * W;

    if (this.clouds.length === 0) {
      for (let i = 0; i < 6; i++) {
        this.clouds.push({ x: rand(0, W), y: rand(0.05, 0.32) * H, s: rand(0.7, 1.3) * H * 0.09, sp: rand(0.6, 1.4) });
      }
    }

    this.blades = [];
    this.backBlades = [];
    const nFront = Math.round(W / 3), nBack = Math.round(W / 5);
    for (let i = 0; i < nFront; i++) {
      this.blades.push({ x: rand(0, W), y: rand(groundY + 0.06 * H, H), h: rand(2.5, 5) * u, ph: rand(0, TAU) });
    }
    for (let i = 0; i < nBack; i++) {
      this.backBlades.push({ x: rand(0, W), y: rand(groundY - 0.01 * H, groundY + 0.04 * H), h: rand(1.6, 3.2) * u, ph: rand(0, TAU) });
    }

    this.puddles = [0.09, 0.3, 0.52, 0.76].map((f, i) => ({
      x: f * W, y: groundY + (0.09 + (i % 2) * 0.07) * H, w: rand(5, 8) * u, h: 0.9 * u, ph: rand(0, 1),
    }));
  }

  update(dt, env) {
    this.t += dt;
    // Clouds drift; rainy and windy weather pushes them faster. Peaks scroll slowly (parallax layer 1).
    const speed = this.W * 0.008 * (1 + env.wind * 3);
    for (const c of this.clouds) {
      c.x += speed * c.sp * dt;
      if (c.x > this.W + 2 * c.s) c.x = -2 * c.s;
    }
    this.scroll = (this.scroll + this.W * 0.004 * dt) % this.W;
  }

  /** Blend the season palettes, then darken for storms. Writes into this.cur. */
  _palette(env) {
    const b = smoothstep(env.seasonBlend), d = env.dark * 0.8;
    for (const k of PALETTE_KEYS) {
      const out = this.cur[k];
      mixInto(out, PALETTE.dry[k], PALETTE.wet[k], b);
      if (d > 0) mixInto(out, out, STORM_TINT, d);
    }
    return this.cur;
  }

  /** Everything behind the animals. */
  drawBack(ctx, env) {
    const c = this._palette(env), W = this.W, H = this.H, gy = this.groundY, u = this.u;

    // Sky
    const sky = ctx.createLinearGradient(0, 0, 0, gy);
    sky.addColorStop(0, rgb(c.skyTop));
    sky.addColorStop(1, rgb(c.skyLow));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, gy + 1);

    // Sun and glow (fades as storms darken the sky)
    const sunA = clamp(1 - env.dark * 1.8, 0, 1);
    if (sunA > 0.01) {
      const sx = 0.8 * W, sy = 0.2 * H;
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, H * 0.5);
      glow.addColorStop(0, rgb(c.sun, 0.55 * sunA));
      glow.addColorStop(1, rgb(c.sun, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, gy);
      ctx.fillStyle = rgb(c.sun, sunA);
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2 * u, 0, TAU);
      ctx.fill();
    }

    this._clouds(ctx, c);

    // Parallax layer 1: distant peaks, drawn twice so the scroll wraps seamlessly.
    ctx.fillStyle = rgb(c.far);
    for (const off of [-this.scroll, W - this.scroll]) {
      ctx.beginPath();
      ctx.moveTo(off, gy - 0.02 * H);
      for (const [fx, fy] of PEAKS) ctx.lineTo(off + fx * W, fy * H);
      ctx.lineTo(off + W, gy - 0.02 * H);
      ctx.closePath();
      ctx.fill();
    }

    // Parallax layer 2: rolling hills.
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 8; x += 8) {
      const k = x / W;
      ctx.lineTo(x, gy - H * (0.11 + 0.05 * Math.sin(k * TAU * 1.2 + 0.7) + 0.025 * Math.sin(k * TAU * 3.1)));
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = rgb(c.hill);
    ctx.fill();

    // Ground
    const ground = ctx.createLinearGradient(0, gy, 0, H);
    ground.addColorStop(0, rgb(c.grass));
    ground.addColorStop(1, rgb(c.ground));
    ctx.fillStyle = ground;
    ctx.fillRect(0, gy, W, H - gy + 1);

    for (const t of this.trees) this._tree(ctx, t, c);
    this._waterhole(ctx, c);
    this._puddles(ctx, c, env);

    if (env.snowCover > 0.01) {
      ctx.fillStyle = `rgba(244,249,255,${(0.75 * env.snowCover).toFixed(3)})`;
      ctx.fillRect(0, gy, W, H - gy);
    }

    const snow = env.snowCover * 0.7;
    this._blades(ctx, this.backBlades, rgb(mixInto(this.tmp, c.grassBack, SNOW_WHITE, snow)), env, 0.5);
  }

  /** Everything in front of the animals (front grass). */
  drawFront(ctx, env) {
    const c = this.cur;
    const col = mixInto(this.tmp, c.grass, SNOW_WHITE, env.snowCover * 0.7);
    this._blades(ctx, this.blades, rgb(col), env, 1);
  }

  _clouds(ctx, c) {
    ctx.fillStyle = rgb(c.cloud, 0.9);
    ctx.beginPath();
    for (const cl of this.clouds) {
      const s = cl.s;
      circlePath(ctx, cl.x, cl.y, s * 0.5);
      circlePath(ctx, cl.x + s * 0.55, cl.y - s * 0.18, s * 0.42);
      circlePath(ctx, cl.x - s * 0.5, cl.y + s * 0.08, s * 0.36);
      circlePath(ctx, cl.x + s * 0.1, cl.y + s * 0.18, s * 0.4);
    }
    ctx.fill();
  }

  /** Flat-topped acacia standing on the ground line. */
  _tree(ctx, t, c) {
    const u = this.u, x = t.x, gy = this.groundY, h = t.height * u;
    ctx.strokeStyle = rgb(c.tree);
    ctx.fillStyle = rgb(c.tree);
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.7 * u;
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.quadraticCurveTo(x + 0.4 * u, gy - h * 0.5, x + 0.1 * u, gy - h * 0.92);
    ctx.stroke();
    ctx.lineWidth = 0.35 * u;
    ctx.beginPath();
    ctx.moveTo(x + 0.2 * u, gy - h * 0.7); ctx.lineTo(x - 2.6 * u, gy - h * 0.95);
    ctx.moveTo(x + 0.2 * u, gy - h * 0.6); ctx.lineTo(x + 3 * u, gy - h * 0.88);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, gy - h, 6 * u, 1.5 * u, 0, 0, TAU);
    ctx.fill();
  }

  _waterhole(ctx, c) {
    const u = this.u, x = this.waterX, y = this.groundY + 0.025 * this.H;
    const g = ctx.createLinearGradient(0, y - 1.8 * u, 0, y + 1.8 * u);
    g.addColorStop(0, rgb(c.water));
    g.addColorStop(1, rgb(c.water, 0.8));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, 9 * u, 2 * u, 0, 0, TAU);
    ctx.fill();
    // Expanding ripple
    const r = (this.t * 0.6) % 1;
    ctx.strokeStyle = `rgba(255,255,255,${(0.45 * (1 - r)).toFixed(3)})`;
    ctx.lineWidth = 0.3 * u;
    ctx.beginPath();
    ctx.ellipse(x + 2 * u, y, (2 + 4 * r) * u, (0.6 + 1.2 * r) * u, 0, 0, TAU);
    ctx.stroke();
  }

  _puddles(ctx, c, env) {
    const k = env.puddle;
    if (k < 0.01) return;
    const u = this.u;
    for (const p of this.puddles) {
      ctx.fillStyle = rgb(c.skyLow, 0.55 * k);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.w, p.h * 1.3, 0, 0, TAU);
      ctx.fill();
      const r = (this.t * 0.9 + p.ph) % 1;               // rain ripples
      ctx.strokeStyle = `rgba(255,255,255,${(0.5 * k * (1 - r)).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.5, 0.2 * u);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.w * (0.2 + r * 0.8), p.h * 1.3 * (0.2 + r * 0.8), 0, 0, TAU);
      ctx.stroke();
    }
  }

  /** Batched blade strokes. Each blade sways with a sine that is stronger in wind. */
  _blades(ctx, list, color, env, amp) {
    const u = this.u, wind = 1 + env.wind * 4;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, 0.35 * u);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const b of list) {
      const sway = Math.sin(this.t * 1.6 + b.ph) * u * 0.7 * wind * amp;
      ctx.moveTo(b.x, b.y);
      ctx.quadraticCurveTo(b.x + sway * 0.4, b.y - b.h * 0.55, b.x + sway, b.y - b.h);
    }
    ctx.stroke();
  }
}
