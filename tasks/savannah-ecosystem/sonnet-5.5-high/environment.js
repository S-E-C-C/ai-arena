'use strict';
/* ==========================================================================
 * environment.js — SeasonManager, Tree and the parallax Environment
 * (sky, sun, clouds, birds, Kilimanjaro, hills, ground, waterhole, puddles,
 *  foreground grass, atmospheric overlays).
 * ========================================================================== */

/* ==========================================================================
 * SeasonManager — Dry ↔ Wet season, auto-rotating every 60 s.
 *
 * `index` is the *target* season (0 dry, 1 wet). `blend` slides toward it at
 * 1/6 per second and `wet` (= smoothstep(blend)) is what every system reads
 * (palette, animal behaviour, particle rates). Because everything is driven
 * by that one continuous number, a season change fades in over ~6 seconds
 * instead of snapping, and animals are never reset or interrupted.
 * ========================================================================== */
class SeasonManager {
  constructor() {
    this.duration = 60;
    this.index = 0;
    this.timer = this.duration;
    this.blend = 0;
    this.auto = true;
    this.onChange = null;
  }
  get wet() { return smooth(this.blend); }
  get name() { return this.index ? 'Wet Season' : 'Dry Season'; }
  get short() { return this.index ? 'Wet' : 'Dry'; }
  toggle() { this.set(this.index ? 0 : 1); }
  set(i) {
    if (i === this.index) return;
    this.index = i;
    this.timer = this.duration;
    if (this.onChange) this.onChange(this);
  }
  update(dt) {
    if (this.auto) {
      this.timer -= dt;
      if (this.timer <= 0) this.toggle();
    }
    const target = this.index;
    const step = dt / 6; // full transition ≈ 6 s
    if (this.blend < target) this.blend = Math.min(target, this.blend + step);
    else if (this.blend > target) this.blend = Math.max(target, this.blend - step);
  }
}

/* ---- colour palettes for the two seasons ------------------------------- */
const PAL = {
  dry: {
    skyTop: [66, 134, 204], skyBot: [252, 214, 152],
    ground: [214, 182, 108], groundNear: [170, 128, 66],
    mtnFar: [168, 142, 164], mtnNear: [148, 118, 112], hill: [182, 150, 94],
    farTree: [112, 104, 60], canopy: [128, 128, 54], trunk: [92, 64, 40],
    grass: [[150, 112, 52], [196, 160, 80], [226, 196, 118]],
    dust: [214, 184, 132], debrisA: [190, 160, 90], debrisB: [130, 96, 56],
    sun: [255, 212, 140], water: [58, 112, 124],
  },
  wet: {
    skyTop: [48, 146, 228], skyBot: [198, 232, 246],
    ground: [136, 182, 76], groundNear: [60, 122, 48],
    mtnFar: [112, 148, 180], mtnNear: [76, 122, 128], hill: [104, 150, 78],
    farTree: [52, 96, 56], canopy: [44, 128, 52], trunk: [78, 54, 36],
    grass: [[40, 100, 40], [76, 148, 52], [140, 198, 84]],
    dust: [124, 98, 68], debrisA: [92, 150, 64], debrisB: [64, 110, 50],
    sun: [255, 250, 228], water: [44, 120, 150],
  },
};
const WHITE = [240, 245, 252];
const STORM_TINT = [54, 64, 86];

/* ==========================================================================
 * Tree — stylised acacia. Climbable trees host leopards.
 * ========================================================================== */
class Tree {
  constructor(env, fx, fy, size, climbable, seed) {
    this.env = env; this.fx = fx; this.fy = fy; this.size = size; this.climbable = climbable;
    this.occupant = null;
    this.x = 0; this.baseY = 0; this.scale = 1;
    const rng = mulberry32(seed);
    this.blobs = [];
    for (let i = 0; i < 11; i++) {
      const bx = (rng() - 0.5) * 230;
      this.blobs.push({
        x: bx, y: -228 + (rng() - 0.5) * 24 + Math.abs(bx) * 0.05,
        rx: 38 + rng() * 34, ry: 12 + rng() * 10, ph: rng() * TAU,
      });
    }
  }
  layout(w) {
    this.x = this.fx * w.W;
    this.baseY = this.fy * w.H;
    this.scale = this.size * w.sc(this.baseY);
  }
  get sortY() { return this.baseY; }

  draw(ctx) {
    const env = this.env, w = env.w, pal = env.pal, s = this.scale;
    const wind = w.weather.p.wind, t = env.time, snow = w.weather.snowCover;
    ctx.save();
    ctx.translate(this.x, this.baseY);
    ctx.scale(s, s);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ell(ctx, 30, 3, 124, 11); ctx.fill();

    // trunk with fork
    ctx.fillStyle = css(pal.trunk);
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.bezierCurveTo(-8, -60, -15, -100, -7, -135);
    ctx.lineTo(-32, -206); ctx.lineTo(-20, -214); ctx.lineTo(-2, -165);
    ctx.lineTo(18, -216); ctx.lineTo(30, -208); ctx.lineTo(9, -135);
    ctx.bezierCurveTo(15, -100, 11, -60, 11, 0);
    ctx.closePath();
    ctx.fill();
    // long side branch (leopards rest here — perch point ≈ (40,-140))
    ctx.strokeStyle = css(pal.trunk); ctx.lineCap = 'round'; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(4, -128); ctx.quadraticCurveTo(50, -132, 105, -158); ctx.stroke();
    // bark shading
    ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(4, -4); ctx.bezierCurveTo(5, -60, 1, -100, 2, -135); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,230,190,0.12)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-5, -6); ctx.bezierCurveTo(-5, -60, -9, -100, -3, -130); ctx.stroke();

    // flat umbrella canopy: shadow → body → highlight → snow
    const sway = Math.sin(t * 0.8 + this.fx * 7) * (1 + wind * 4);
    const blobs = this.blobs;
    ctx.fillStyle = css(shade(pal.canopy, 0.62));
    ctx.beginPath();
    for (let i = 0; i < blobs.length; i++) { const b = blobs[i]; ctx.moveTo(b.x + b.rx + sway, b.y + 9); ctx.ellipse(b.x + sway, b.y + 9, b.rx, b.ry, 0, 0, TAU); }
    ctx.fill();
    ctx.fillStyle = css(pal.canopy);
    ctx.beginPath();
    for (let i = 0; i < blobs.length; i++) { const b = blobs[i]; const o = Math.sin(t * 1.1 + b.ph) * wind * 2; ctx.moveTo(b.x + b.rx + sway + o, b.y); ctx.ellipse(b.x + sway + o, b.y, b.rx, b.ry, 0, 0, TAU); }
    ctx.fill();
    ctx.fillStyle = css(mixC(pal.canopy, [220, 235, 120], 0.35));
    ctx.beginPath();
    for (let i = 0; i < blobs.length; i++) { const b = blobs[i]; ctx.moveTo(b.x + b.rx * 0.7 + sway, b.y - 5); ctx.ellipse(b.x + sway, b.y - 5, b.rx * 0.7, b.ry * 0.55, 0, 0, TAU); }
    ctx.fill();
    if (snow > 0.04) {
      ctx.fillStyle = `rgba(246,250,255,${Math.min(0.95, snow * 1.1)})`;
      ctx.beginPath();
      for (let i = 0; i < blobs.length; i++) { const b = blobs[i]; ctx.moveTo(b.x + b.rx * 0.8 + sway, b.y - 9); ctx.ellipse(b.x + sway, b.y - 9, b.rx * 0.8, b.ry * 0.45, 0, 0, TAU); }
      ctx.fill();
    }
    ctx.restore();
  }
}

/* ==========================================================================
 * Environment
 * ========================================================================== */
class Environment {
  constructor(world) {
    this.w = world;
    this.time = 0;
    this.pal = { blade: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] };
    const rng = mulberry32(99);

    // clouds -----------------------------------------------------------
    this.clouds = [];
    for (let i = 0; i < 12; i++) {
      const n = 6 + ((rng() * 3) | 0), puffs = [];
      for (let j = 0; j < n; j++) {
        puffs.push({
          dx: (j - (n - 1) / 2) * 34 + (rng() - 0.5) * 10,
          dy: -Math.sin((j / (n - 1)) * Math.PI) * 16 - rng() * 8,
          r: 24 + rng() * 18,
        });
      }
      this.clouds.push({ x: rng() * (world.W + 600) - 300, fy: 0.05 + rng() * 0.2, s: 0.8 + rng() * 0.9, v: 0.6 + rng() * 0.8, puffs, rank: i / 12 });
    }
    // birds ------------------------------------------------------------
    this.birds = [];
    for (let i = 0; i < 6; i++) this.birds.push({ x: rng() * 1000, fy: 0.1 + rng() * 0.16, v: 16 + rng() * 10, ph: rng() * TAU, s: 0.7 + rng() * 0.5 });
    // far silhouette trees (fraction of width, size)
    this.farTrees = [[0.05, 0.3], [0.19, 0.22], [0.34, 0.26], [0.5, 0.2], [0.63, 0.3], [0.78, 0.24], [0.9, 0.28]];
    // climbable acacias (leopard trees)
    this.trees = [
      new Tree(this, 0.13, 0.87, 1, true, 11),
      new Tree(this, 0.31, 0.87, 1, true, 23),
      new Tree(this, 0.70, 0.87, 1, true, 37),
      new Tree(this, 0.90, 0.87, 1, true, 41),
    ];
    this.puddleDefs = [
      { fx: 0.12, fy: 0.93, rx: 50 }, { fx: 0.27, fy: 0.84, rx: 38 }, { fx: 0.82, fy: 0.80, rx: 42 },
      { fx: 0.90, fy: 0.91, rx: 56 }, { fx: 0.62, fy: 0.915, rx: 46 }, { fx: 0.18, fy: 0.72, rx: 34 },
    ];
    this.puddles = this.puddleDefs.map(() => ({ x: 0, y: 0, rx: 0 }));
    this.pond = { x: 0, y: 0, rx: 100, ry: 20, baseRx: 100, scale: 1 };
    this.blades = { x: [], base: [], h: [], ph: [], b: [] };
    this.groundTex = document.createElement('canvas');
    this.vignette = document.createElement('canvas');
    this._cap = [];
    this.layout();
  }

  /** (Re)compute everything that depends on the world size. Called on resize. */
  layout() {
    const w = this.w, W = w.W, H = w.H;
    const rng = mulberry32(5);
    for (const t of this.trees) t.layout(w);
    for (let i = 0; i < this.puddleDefs.length; i++) {
      const d = this.puddleDefs[i], p = this.puddles[i];
      p.x = d.fx * W; p.y = d.fy * H; p.rx = d.rx;
    }
    const pd = this.pond;
    pd.x = W * 0.5; pd.y = H * 0.765; pd.baseRx = Math.max(115, W * 0.125); pd.ry = H * 0.034; pd.rx = pd.baseRx * pd.scale;

    // foreground grass blades: 2 rows
    const b = this.blades;
    b.x.length = b.base.length = b.h.length = b.ph.length = b.b.length = 0;
    const n = Math.ceil(W / 4.2);
    for (let i = 0; i < n; i++) {
      for (let row = 0; row < 2; row++) {
        b.x.push(-40 + rng() * (W + 80));
        b.base.push(row ? H * (0.985 + rng() * 0.02) : H * (0.935 + rng() * 0.02));
        b.h.push(row ? 42 + rng() * 44 : 30 + rng() * 34);
        b.ph.push(rng() * TAU);
        b.b.push(row ? (rng() < 0.5 ? 1 : 2) : (rng() < 0.6 ? 0 : 1));
      }
    }
    this.buildGroundTexture();
    this.buildVignette();
  }

  /** Pre-render grass tufts / soft bands once (re-done on resize) for cheap per-frame ground. */
  buildGroundTexture() {
    const w = this.w, c = this.groundTex, S = w.px;
    const gh = w.H - w.horizon;
    c.width = Math.max(2, Math.ceil(w.W * S)); c.height = Math.max(2, Math.ceil(gh * S));
    const g = c.getContext('2d');
    g.scale(S, S);
    const rng = mulberry32(7);
    for (let i = 0; i < 16; i++) { // soft perspective bands
      const y = Math.pow(rng(), 1.4) * gh, h = 6 + rng() * 26 * (y / gh + 0.3);
      g.fillStyle = rng() < 0.5 ? 'rgba(0,0,0,0.045)' : 'rgba(255,255,230,0.05)';
      g.beginPath(); g.ellipse(rng() * w.W, y, 120 + rng() * 300, h, 0, 0, TAU); g.fill();
    }
    g.lineCap = 'round';
    const N = Math.round(Math.min(1500, w.W * 1.3));
    for (let i = 0; i < N; i++) { // tufts: small near the horizon, larger near the viewer
      const d = Math.pow(rng(), 0.8), y = d * gh, x = rng() * w.W, sz = 1.5 + d * 11;
      g.strokeStyle = rng() < 0.55 ? 'rgba(0,0,0,0.13)' : 'rgba(255,250,200,0.16)';
      g.lineWidth = 0.8 + d * 1.2;
      g.beginPath();
      for (let k = -1; k <= 1; k++) { g.moveTo(x + k * sz * 0.25, y); g.lineTo(x + k * sz * 0.55, y - sz * (0.8 + rng() * 0.5)); }
      g.stroke();
    }
  }

  buildVignette() {
    const w = this.w, c = this.vignette;
    c.width = Math.max(2, Math.ceil(w.W * w.px * 0.5)); c.height = Math.max(2, Math.ceil(w.H * w.px * 0.5));
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(c.width / 2, c.height / 2, c.height * 0.45, c.width / 2, c.height / 2, c.width * 0.62);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(10,6,0,0.42)');
    g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
  }

  /* ---------------------------------------------------------------- */
  update(dt) {
    const w = this.w, wp = w.weather.p;
    this.time += dt;
    const W = w.W;
    for (const c of this.clouds) {
      c.x += (5 + wp.wind * 46) * c.v * dt;
      if (c.x > W + 320) c.x = -320;
    }
    for (const b of this.birds) { b.x += b.v * dt; if (b.x > W + 100) b.x = -100; }
    // pond grows with accumulated rain and the wet season, shrinks in the dry season
    const target = 0.8 + 0.17 * w.season.wet + 0.28 * w.weather.wetness - 0.1 * w.weather.snowCover;
    this.pond.scale = damp(this.pond.scale, target, 0.6, dt);
    this.pond.rx = this.pond.baseRx * this.pond.scale;
  }

  /** Blend season palette + weather tint (+ snow) into this.pal once per frame. */
  updatePalette() {
    const w = this.w, wet = w.season.wet, p = w.weather.p, pal = this.pal;
    const D = PAL.dry, V = PAL.wet, ov = p.overcast, dk = p.dark * 0.45, sn = w.weather.snowCover;
    const m = (k) => mixC(D[k], V[k], wet);
    const tone = (c) => mixC(c, STORM_TINT, dk);
    pal.skyTop = mixC(m('skyTop'), p.ovTop, ov);
    pal.skyBot = mixC(m('skyBot'), p.ovBot, ov);
    pal.ground = mixC(tone(m('ground')), WHITE, sn * 0.9);
    pal.groundNear = mixC(tone(m('groundNear')), WHITE, sn * 0.85);
    pal.hill = mixC(tone(m('hill')), WHITE, sn * 0.7);
    pal.mtnFar = mixC(tone(m('mtnFar')), pal.skyBot, 0.18 + p.fog * 0.4);
    pal.mtnNear = mixC(tone(m('mtnNear')), pal.skyBot, 0.1 + p.fog * 0.3);
    pal.farTree = mixC(tone(m('farTree')), WHITE, sn * 0.3);
    pal.canopy = tone(m('canopy'));
    pal.trunk = tone(m('trunk'));
    for (let i = 0; i < 3; i++) pal.blade[i] = mixC(tone(mixC(D.grass[i], V.grass[i], wet)), WHITE, sn * 0.75);
    pal.dust = tone(m('dust'));
    pal.debrisA = m('debrisA'); pal.debrisB = m('debrisB');
    pal.sun = m('sun');
    pal.water = mixC(mixC(pal.skyBot, pal.skyTop, 0.35), tone(m('water')), 0.55);
    pal.haze = mixC(pal.skyBot, [255, 255, 255], 0.12);
  }

  /* ---------------------------------------------------------------- *
   * Layers (back → front). Each layer translates by cam*factor to get
   * parallax: factor 1 = same depth as the animals, 0 = infinitely far.
   * ---------------------------------------------------------------- */
  drawBackdrop(ctx) {
    const w = this.w, pal = this.pal, W = w.W, hz = w.horizon, p = w.weather.p, t = this.time;

    // sky -----------------------------------------------------------
    ctx.save(); ctx.translate(-w.cam * 0.02, 0);
    const g = ctx.createLinearGradient(0, 0, 0, hz + 8);
    g.addColorStop(0, css(pal.skyTop)); g.addColorStop(1, css(pal.skyBot));
    ctx.fillStyle = g; ctx.fillRect(-90, -2, W + 180, hz + 12);

    // sun with glow + slow rotating rays (faded out by overcast)
    const sunA = Math.pow(clamp(1 - p.overcast * 1.05, 0, 1), 1.4);
    if (sunA > 0.01) {
      const sx = W * 0.78, sy = hz * 0.4, wet = w.season.wet;
      const rg = ctx.createRadialGradient(sx, sy, 6, sx, sy, 230);
      rg.addColorStop(0, css(pal.sun, 0.75 * sunA)); rg.addColorStop(0.25, css(pal.sun, 0.28 * sunA)); rg.addColorStop(1, css(pal.sun, 0));
      ctx.fillStyle = rg; ctx.fillRect(sx - 240, sy - 240, 480, 480);
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(t * 0.03);
      ctx.fillStyle = css(pal.sun, 0.10 * sunA);
      for (let i = 0; i < 12; i++) { ctx.rotate(TAU / 12); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(300, -16); ctx.lineTo(300, 16); ctx.closePath(); ctx.fill(); }
      ctx.restore();
      ctx.fillStyle = css(mixC(pal.sun, [255, 255, 240], 0.5), sunA);
      ctx.beginPath(); ctx.arc(sx, sy, lerp(38, 31, wet), 0, TAU); ctx.fill();
    }
    ctx.restore();

    // birds ---------------------------------------------------------
    const birdA = clamp(1 - p.overcast * 1.2, 0, 1);
    if (birdA > 0.02) {
      ctx.save(); ctx.translate(-w.cam * 0.08, 0);
      ctx.strokeStyle = `rgba(36,34,44,${0.7 * birdA})`; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath();
      for (const b of this.birds) {
        const y = b.fy * w.H + Math.sin(t * 0.6 + b.ph) * 10, f = Math.sin(t * 7 + b.ph) * 5 * b.s, sx = 10 * b.s;
        ctx.moveTo(b.x - sx, y - f * 0.2); ctx.quadraticCurveTo(b.x - sx * 0.4, y - 4 * b.s - f, b.x, y);
        ctx.quadraticCurveTo(b.x + sx * 0.4, y - 4 * b.s - f, b.x + sx, y - f * 0.2);
      }
      ctx.stroke();
      ctx.restore();
    }

    // clouds (visibility rank vs. cover → smooth appearance) ---------
    ctx.save(); ctx.translate(-w.cam * 0.1, 0);
    const cover = clamp(0.3 + p.cloud * 0.75 + w.season.wet * 0.12, 0, 1.2);
    const cCol = mixC([255, 255, 255], [92, 100, 116], clamp(p.overcast * 0.85 + p.dark * 0.4, 0, 1));
    const cSh = shade(cCol, 0.8);
    for (const c of this.clouds) {
      const vis = clamp((cover - c.rank) * 5, 0, 1);
      if (vis <= 0.01) continue;
      const cy = c.fy * w.H + Math.sin(t * 0.05 + c.rank * 9) * 3;
      ctx.globalAlpha = vis * 0.92;
      ctx.fillStyle = css(cSh);
      ctx.beginPath();
      for (const q of c.puffs) { const r = q.r * c.s; ctx.moveTo(c.x + q.dx * c.s + r, cy + q.dy * c.s + r * 0.28); ctx.arc(c.x + q.dx * c.s, cy + q.dy * c.s + r * 0.28, r, 0, TAU); }
      ctx.fill();
      ctx.fillStyle = css(cCol);
      ctx.beginPath();
      for (const q of c.puffs) { const r = q.r * c.s; ctx.moveTo(c.x + q.dx * c.s + r, cy + q.dy * c.s); ctx.arc(c.x + q.dx * c.s, cy + q.dy * c.s, r, 0, TAU); }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // heavy storm ceiling: lumpy dark cloud deck
    if (p.overcast > 0.3) {
      const k = clamp((p.overcast - 0.3) / 0.7, 0, 1);
      const deckH = w.H * (0.07 + 0.11 * k);
      const dg = ctx.createLinearGradient(0, 0, 0, deckH + 40);
      const dc = mixC(pal.skyTop, [18, 22, 34], 0.45);
      dg.addColorStop(0, css(dc, 0.95 * k)); dg.addColorStop(0.7, css(dc, 0.7 * k)); dg.addColorStop(1, css(dc, 0));
      ctx.fillStyle = dg;
      ctx.beginPath(); ctx.moveTo(-90, -2);
      for (let x = -90; x <= W + 90; x += 24) ctx.lineTo(x, deckH + Math.sin(x * 0.011 + t * 0.2) * 16 + Math.sin(x * 0.029 - t * 0.31) * 9);
      ctx.lineTo(W + 90, -2); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    this.drawMountains(ctx);
    this.drawHills(ctx);
  }

  mtnH(x, layer) {
    const H = this.w.H;
    if (layer === 0) {
      return H * (0.115 + 0.03 * Math.sin(x * 0.0045 + 1.1) + 0.02 * Math.sin(x * 0.013 + 2.3) + 0.008 * Math.sin(x * 0.031)) + this.kili(x);
    }
    return H * (0.07 + 0.024 * Math.sin(x * 0.007 + 0.3) + 0.014 * Math.sin(x * 0.019 + 1.7));
  }
  /** Flat-topped volcano (Kilimanjaro-like) bump. */
  kili(x) {
    const W = this.w.W, u = Math.abs((x - W * 0.27) / (W * 0.21));
    if (u >= 1) return 0;
    return this.w.H * 0.17 * Math.min(1, (1 - Math.pow(u, 1.6)) * 1.4);
  }

  drawMountains(ctx) {
    const w = this.w, pal = this.pal, W = w.W, hz = w.horizon;
    // far range + Kilimanjaro
    ctx.save(); ctx.translate(-w.cam * 0.12, 0);
    ctx.fillStyle = css(pal.mtnFar);
    ctx.beginPath(); ctx.moveTo(-90, hz + 6);
    for (let x = -90; x <= W + 90; x += 14) ctx.lineTo(x, hz - this.mtnH(x, 0));
    ctx.lineTo(W + 90, hz + 6); ctx.closePath(); ctx.fill();
    // snow cap
    const capLine = hz - (w.H * 0.115 + w.H * 0.17 * 0.8);
    const cap = this._cap; cap.length = 0;
    for (let x = w.W * 0.27 - w.W * 0.22; x <= w.W * 0.27 + w.W * 0.22; x += 6) {
      const ty = hz - this.mtnH(x, 0);
      if (ty < capLine) cap.push(x, ty);
    }
    if (cap.length >= 4) {
      ctx.fillStyle = css(mixC(WHITE, pal.skyBot, 0.15 + w.weather.p.fog * 0.3), 0.95);
      ctx.beginPath(); ctx.moveTo(cap[0], cap[1]);
      for (let i = 2; i < cap.length; i += 2) ctx.lineTo(cap[i], cap[i + 1]);
      for (let i = cap.length - 2; i >= 0; i -= 2) { const x = cap[i]; ctx.lineTo(x, capLine + 6 + Math.sin(x * 0.12) * 5 + Math.sin(x * 0.31) * 3); }
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    // nearer range
    ctx.save(); ctx.translate(-w.cam * 0.2, 0);
    ctx.fillStyle = css(pal.mtnNear);
    ctx.beginPath(); ctx.moveTo(-90, hz + 6);
    for (let x = -90; x <= W + 90; x += 14) ctx.lineTo(x, hz - this.mtnH(x, 1));
    ctx.lineTo(W + 90, hz + 6); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  hillH(x) {
    const H = this.w.H;
    return H * (0.028 + 0.02 * Math.sin(x * 0.006 + 2) + 0.012 * Math.sin(x * 0.017 + 0.5));
  }

  drawHills(ctx) {
    const w = this.w, pal = this.pal, W = w.W, hz = w.horizon;
    ctx.save(); ctx.translate(-w.cam * 0.32, 0);
    ctx.fillStyle = css(pal.hill);
    ctx.beginPath(); ctx.moveTo(-90, hz + 8);
    for (let x = -90; x <= W + 90; x += 14) ctx.lineTo(x, hz - this.hillH(x));
    ctx.lineTo(W + 90, hz + 8); ctx.closePath(); ctx.fill();
    // far acacia silhouettes
    ctx.fillStyle = css(pal.farTree); ctx.strokeStyle = css(pal.farTree); ctx.lineWidth = 2;
    ctx.beginPath();
    for (const f of this.farTrees) {
      const x = f[0] * W, s = f[1] * 55, y = hz - this.hillH(x) + 2;
      ctx.moveTo(x, y); ctx.lineTo(x, y - s * 0.85);
      ctx.moveTo(x + s * 1.1, y - s * 0.95); ctx.ellipse(x, y - s * 0.95, s * 1.1, s * 0.3, 0, 0, TAU);
    }
    ctx.stroke(); ctx.fill();
    ctx.restore();
    // atmospheric haze at the horizon
    const hg = ctx.createLinearGradient(0, hz - w.H * 0.1, 0, hz + 14);
    hg.addColorStop(0, css(pal.haze, 0)); hg.addColorStop(1, css(pal.haze, 0.42 + w.weather.p.fog * 0.3));
    ctx.fillStyle = hg; ctx.fillRect(0, hz - w.H * 0.1, W, w.H * 0.1 + 14);
  }

  drawGround(ctx) {
    const w = this.w, pal = this.pal, W = w.W, H = w.H, hz = w.horizon, t = this.time;
    ctx.save(); ctx.translate(-w.cam * 0.9, 0);
    const g = ctx.createLinearGradient(0, hz, 0, H);
    g.addColorStop(0, css(pal.ground)); g.addColorStop(1, css(pal.groundNear));
    ctx.fillStyle = g; ctx.fillRect(-70, hz - 1, W + 140, H - hz + 2);
    // pre-rendered tufts (fade under snow)
    ctx.globalAlpha = 1 - w.weather.snowCover * 0.7;
    ctx.drawImage(this.groundTex, -50, hz, W + 100, H - hz);
    ctx.globalAlpha = 1;
    // horizon glow band
    const gg = ctx.createLinearGradient(0, hz, 0, hz + H * 0.09);
    gg.addColorStop(0, css(pal.haze, 0.35)); gg.addColorStop(1, css(pal.haze, 0));
    ctx.fillStyle = gg; ctx.fillRect(-70, hz, W + 140, H * 0.09);

    // waterhole + puddles
    this.drawPond(ctx, t);
    const wet = w.weather.wetness;
    if (wet > 0.04) {
      const k = smooth(wet);
      for (const p of this.puddles) {
        const rx = p.rx * (0.35 + 0.65 * k), ry = rx * 0.22;
        ctx.fillStyle = css(pal.water, 0.78 * k);
        ell(ctx, p.x, p.y, rx, ry); ctx.fill();
        ctx.fillStyle = css(pal.skyBot, 0.35 * k);
        ell(ctx, p.x - rx * 0.15, p.y - ry * 0.2, rx * 0.7, ry * 0.5); ctx.fill();
      }
    }
    ctx.restore();
  }

  drawPond(ctx, t) {
    const w = this.w, pal = this.pal, pd = this.pond, snow = w.weather.snowCover;
    const rx = pd.rx, ry = pd.ry;
    // muddy rim
    ctx.fillStyle = css(mixC(pal.groundNear, [70, 48, 30], 0.55), 0.8);
    ell(ctx, pd.x, pd.y + 2, rx + 12, ry + 6); ctx.fill();
    ell(ctx, pd.x + rx * 0.4, pd.y + 3, rx * 0.7 + 10, ry * 1.1 + 5); ctx.fill();
    // water body with sky reflection
    const g = ctx.createLinearGradient(0, pd.y - ry, 0, pd.y + ry);
    g.addColorStop(0, css(mixC(pal.water, pal.skyBot, 0.45))); g.addColorStop(1, css(shade(pal.water, 0.75)));
    ctx.fillStyle = g;
    ell(ctx, pd.x, pd.y, rx, ry); ctx.fill();
    ell(ctx, pd.x + rx * 0.4, pd.y + 1, rx * 0.66, ry * 1.04); ctx.fill();
    // shimmering highlights
    ctx.strokeStyle = 'rgba(255,255,255,0.36)'; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const ox = Math.sin(t * 0.5 + i * 2.1) * rx * 0.5, oy = (i % 3 - 1) * ry * 0.45;
      const len = 14 + (i % 3) * 8;
      ctx.moveTo(pd.x + ox - len * 0.5, pd.y + oy); ctx.lineTo(pd.x + ox + len * 0.5, pd.y + oy);
    }
    ctx.stroke();
    // thin ice under snow
    if (snow > 0.08) { ctx.fillStyle = `rgba(232,244,255,${snow * 0.7})`; ell(ctx, pd.x, pd.y, rx, ry); ctx.fill(); }
    // reeds at both ends
    ctx.strokeStyle = css(mixC(pal.blade[0], [60, 90, 40], 0.4)); ctx.lineWidth = 2.2;
    ctx.beginPath();
    const wind = w.weather.p.wind;
    for (let i = 0; i < 16; i++) {
      const side = i < 8 ? -1 : 1, k = (i % 8) / 8;
      const bx = pd.x + side * (rx * (0.78 + k * 0.28)), by = pd.y + ry * (0.25 + k * 0.5) * (i % 2 ? 1 : -0.4);
      const sw = Math.sin(t * 1.7 + i) * (2 + wind * 6), h = 20 + (i % 4) * 7;
      ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx + sw * 0.3, by - h * 0.6, bx + sw, by - h);
    }
    ctx.stroke();
  }

  /** Waving foreground grass — drawn AFTER the animals, so stalking leopards stay partly hidden. */
  drawForeground(ctx) {
    const w = this.w, pal = this.pal, b = this.blades, t = this.time, wind = w.weather.p.wind;
    ctx.save(); ctx.translate(-w.cam * 1.1, 0);
    ctx.lineCap = 'round';
    const gust = Math.sin(t * 0.35) * 0.5 + 0.5;
    const n = b.x.length;
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = css(pal.blade[k]); ctx.lineWidth = 2.6 + k * 0.5;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (b.b[i] !== k) continue;
        const h = b.h[i], x = b.x[i], y = b.base[i];
        const sw = (Math.sin(t * (1.4 + wind) + b.ph[i] + x * 0.011) * (2.5 + 9 * wind) + gust * wind * 8) * (h / 60);
        ctx.moveTo(x, y); ctx.quadraticCurveTo(x + sw * 0.25, y - h * 0.6, x + sw, y - h);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Screen-space atmosphere: storm darkening, season grading, fog, flash, vignette. */
  drawOverlays(ctx) {
    const w = this.w, W = w.W, H = w.H, p = w.weather.p, wet = w.season.wet;
    if (p.dark > 0.01) { ctx.fillStyle = `rgba(10,16,38,${p.dark * 0.34})`; ctx.fillRect(0, 0, W, H); }
    // season colour grading: dry = warm golden haze, wet = cool fresh tint
    const clear = 1 - p.overcast;
    ctx.fillStyle = `rgba(255,176,70,${0.07 * (1 - wet) * clear})`; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = `rgba(70,170,255,${0.045 * wet * clear})`; ctx.fillRect(0, 0, W, H);
    if (p.fog > 0.02) {
      const fg = ctx.createLinearGradient(0, w.horizon - H * 0.2, 0, H);
      fg.addColorStop(0, css(this.pal.haze, p.fog * 0.1)); fg.addColorStop(0.45, css(this.pal.haze, p.fog * 0.34)); fg.addColorStop(1, css(this.pal.haze, p.fog * 0.12));
      ctx.fillStyle = fg; ctx.fillRect(0, w.horizon - H * 0.2, W, H);
    }
    const fl = w.weather.lightning.flash;
    if (fl > 0.01) { ctx.fillStyle = `rgba(228,236,255,${Math.min(0.6, fl * 0.55)})`; ctx.fillRect(0, 0, W, H); }
    ctx.drawImage(this.vignette, 0, 0, W, H);
  }
}
