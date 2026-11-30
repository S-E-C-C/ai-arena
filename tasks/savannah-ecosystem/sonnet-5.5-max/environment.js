/* ==========================================================================
 * environment.js  -  everything that is NOT an animal:
 *   sky / sun / clouds / parallax mountains & hills / ground / waterhole / puddles /
 *   acacia trees (leopards climb them) / grass tufts / foreground grass / birds / butterflies /
 *   atmosphere overlays (fog, darkness, tint, vignette).
 *
 * Parallax: the "camera" is static but `world.camX` (pointer + slow idle drift) shifts each layer by a
 * depth dependent factor, far layers move less than near ones.
 * All colours come from SeasonManager (dry<->wet crossfade) mixed with the weather state.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, smoothstep, mixc, rgb, rgba, hex, mulberry32, TAU, rr } = SV;

  /* weather palettes the sky is mixed toward (weights come from the weather state) */
  const OVER = { top: hex('#6e7a8a'), mid: hex('#98a4b0'), hor: hex('#c2c8ce') };
  const STORM = { top: hex('#1a202e'), mid: hex('#3a4458'), hor: hex('#6a7484') };
  const SNOWC = { top: hex('#9eaaba'), mid: hex('#c6d0dc'), hor: hex('#e6ebf0') };
  const DUSTC = { top: hex('#85694a'), mid: hex('#b38f62'), hor: hex('#d9b784') };
  const FLOWERS = ['#ffd84a', '#fff4f0', '#ff80aa', '#b890ff', '#ff9a3c'];
  const SKY_KEYS = ['top', 'mid', 'hor'];
  const SNOW_W = [245, 250, 255], SNOW_W2 = [248, 252, 255], ICE = [244, 248, 252], FROST = [236, 242, 250], FROST2 = [240, 245, 250];

  /* ------------------------------------------------------------ cloud sprites */
  function makeCloudSprite(seed, dark) {
    const c = document.createElement('canvas');
    c.width = 320; c.height = 150;
    const g = c.getContext('2d'), rng = mulberry32(seed), n = 11 + ((rng() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const t = (i + rng() * 0.6) / n, px = 46 + t * 228, dome = Math.sin(Math.min(1, t) * Math.PI);
      const r = 24 + dome * 26 + rng() * 14, py = 112 - dome * 34 - rng() * 12 - r * 0.35;
      const gr = g.createRadialGradient(px, py, r * 0.1, px, py, r);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.72, 'rgba(255,255,255,0.93)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, TAU); g.fill();
    }
    g.globalCompositeOperation = 'source-atop';           // tint + shade only where the cloud is
    if (dark) { g.fillStyle = 'rgb(98,106,122)'; g.fillRect(0, 0, 320, 150); }
    const sh = g.createLinearGradient(0, 34, 0, 128);
    if (dark) { sh.addColorStop(0, 'rgba(60,66,82,0)'); sh.addColorStop(1, 'rgba(22,26,38,0.85)'); }
    else { sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(150,168,204,0.78)'); }
    g.fillStyle = sh; g.fillRect(0, 0, 320, 150);
    g.globalCompositeOperation = 'destination-out';       // flat, slightly soft base like a real cumulus
    const fl = g.createLinearGradient(0, 114, 0, 130);
    fl.addColorStop(0, 'rgba(0,0,0,0)'); fl.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fl; g.fillRect(0, 114, 320, 40);
    return c;
  }

  /* ----------------------------------------------------------- scenery items */
  class Tree {
    /** acacia umbrella tree; `climbable` ones carry a perch branch used by leopards */
    constructor(xRel, d, size, seed, climbable) {
      this.xRel = xRel; this.d = d; this.size = size; this.climbable = climbable;
      this.x = 0; this.baseY = 0; this.s = 1; this.sortY = 0;
      this.occupant = null;                         // leopard currently in the tree (drawn between canopy layers)
      const rng = mulberry32(seed);
      this.lean = (rng() - 0.5) * 26;
      this.blobs = [];
      const n = 15;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1), bx = (t - 0.5) * 212 + (rng() - 0.5) * 12, dome = 1 - Math.pow((t - 0.5) * 2, 2);
        this.blobs.push({ x: bx, y: -168 - dome * 18 + (rng() - 0.5) * 7, rx: 27 + rng() * 20, ry: 13 + rng() * 8 + dome * 5, thr: rng(), ph: rng() * TAU, front: false });
      }
      this.hi = [];
      for (let i = 0; i < 8; i++) { const bx = (rng() - 0.35) * 150; this.hi.push({ x: bx, y: -184 - (1 - Math.pow(bx / 112, 2)) * 10 + rng() * 4, rx: 20 + rng() * 16, ry: 8 + rng() * 5, ph: rng() * TAU }); }
      this.fringe = [{ x: 64, y: -152, rx: 19, ry: 8 }, { x: 40, y: -149, rx: 14, ry: 7 }, { x: 92, y: -154, rx: 16, ry: 7 }];
    }
    layout(world) {
      this.x = this.xRel * world.W; this.baseY = world.groundY(this.d);
      this.s = world.scaleAt(this.d) * this.size; this.sortY = this.baseY;
    }
    /** x of the trunk's centre at local height h (>=0, local units) */
    trunkX(h) { return this.x + (this.lean * clamp(h / 118, 0, 1)) * this.s; }
    /** perch = top of the horizontal branch (world coordinates) */
    perch() { return { x: this.x + (this.lean + 58) * this.s, y: this.baseY - 128 * this.s }; }
    get branchLocalH() { return 118; }

    draw(ctx, app) {
      const w = app.world, season = app.season, env = app.weather.env, sh = w.shiftAt(this.d);
      const s = this.s, x = this.x + sh, y = this.baseY, lean = this.lean, t = season.t;
      ctx.save();
      ctx.translate(x, y); ctx.scale(s, s);
      // ground shadow (sun is on the right => shadow falls to the left)
      ctx.fillStyle = 'rgba(24,16,8,' + (0.15 * (0.35 + 0.65 * env.sun)).toFixed(3) + ')';
      ctx.beginPath(); ctx.ellipse(lean - 30, 3, 100, 9, 0, 0, TAU); ctx.fill();
      // trunk
      const trunk = season.css.trunk;
      ctx.fillStyle = trunk;
      ctx.beginPath();
      ctx.moveTo(-14, 3);
      ctx.bezierCurveTo(-9, -34, lean - 10, -78, lean - 7, -120);
      ctx.lineTo(lean + 7, -120);
      ctx.bezierCurveTo(lean + 9, -78, 10, -34, 15, 3);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,224,170,0.16)';           // lit side
      ctx.beginPath(); ctx.moveTo(2, 2); ctx.bezierCurveTo(4, -34, lean * 0.5 + 2, -78, lean + 1, -118); ctx.lineTo(lean + 7, -118); ctx.bezierCurveTo(lean + 9, -78, 10, -34, 15, 3); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(20,10,4,0.35)'; ctx.lineWidth = 1.2; ctx.beginPath();
      ctx.moveTo(-6, -6); ctx.quadraticCurveTo(-3 + lean * 0.2, -40, lean * 0.5 - 4, -84);
      ctx.moveTo(4, -2); ctx.quadraticCurveTo(6 + lean * 0.3, -34, lean * 0.6 + 2, -76); ctx.stroke();
      // branches (the first one is the perch the leopards lie on)
      ctx.lineCap = 'round'; ctx.strokeStyle = trunk;
      ctx.lineWidth = 11; ctx.beginPath(); ctx.moveTo(lean, -112); ctx.quadraticCurveTo(lean + 50, -118, lean + 100, -134); ctx.stroke();
      ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(lean, -114); ctx.quadraticCurveTo(lean - 30, -134, lean - 84, -164); ctx.stroke();
      ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(lean, -116); ctx.quadraticCurveTo(lean + 8, -142, lean + 34, -168); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,224,170,0.14)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(lean + 6, -116); ctx.quadraticCurveTo(lean + 52, -122, lean + 98, -137); ctx.stroke();
      // canopy: season dependent density (dry season => thinner crown)
      const dens = lerp(0.5, 1.06, t), gust = 1 + env.wind * 3.5, tm = w.time;
      const cx = lean * 0.6, cDark = season.css.canopyDark, cMain = season.css.canopy;
      ctx.fillStyle = cDark; ctx.beginPath(); ctx.ellipse(cx + 4, -158, 112, 15, 0, 0, TAU); ctx.fill();
      for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass === 0 ? cDark : cMain;
        ctx.beginPath();
        for (let i = 0; i < this.blobs.length; i++) {
          const b = this.blobs[i]; if (b.thr > dens) continue;
          const bx = cx + b.x + Math.sin(tm * 0.9 + b.ph) * gust, by = b.y + (pass === 0 ? 5 : 0);
          ctx.moveTo(bx + b.rx, by); ctx.ellipse(bx, by, b.rx, b.ry * (pass === 0 ? 1.12 : 1), 0, 0, TAU);
        }
        ctx.fill();
      }
      ctx.fillStyle = season.css.canopyHi; ctx.globalAlpha = 0.88; ctx.beginPath();
      for (let i = 0; i < this.hi.length; i++) {
        const b = this.hi[i], bx = cx + b.x + Math.sin(tm * 0.9 + b.ph) * gust;
        ctx.moveTo(bx + b.rx, b.y); ctx.ellipse(bx, b.y, b.rx, b.ry, 0, 0, TAU);
      }
      ctx.fill(); ctx.globalAlpha = 1;
      if (env.snowCover > 0.05) {                          // snow dusting the crown
        ctx.fillStyle = 'rgba(246,250,255,' + (env.snowCover * 0.85).toFixed(3) + ')'; ctx.beginPath();
        for (let i = 0; i < this.hi.length; i++) { const b = this.hi[i], bx = cx + b.x; ctx.moveTo(bx + b.rx * 0.8, b.y - 2); ctx.ellipse(bx, b.y - 2, b.rx * 0.8, b.ry * 0.7, 0, 0, TAU); }
        ctx.fill();
      }
      ctx.restore();
      // --- occupant (climbing / perched leopard) is drawn between the crown and the front leaves
      if (this.occupant) this.occupant.draw(ctx, app);
      if (this.occupant && this.occupant.perchAmount > 0.4) {
        ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
        ctx.fillStyle = cMain; ctx.beginPath();
        for (let i = 0; i < this.fringe.length; i++) { const b = this.fringe[i], bx = lean + b.x + Math.sin(tm * 1.1 + i) * gust * 0.6; ctx.moveTo(bx + b.rx, b.y); ctx.ellipse(bx, b.y, b.rx, b.ry, 0, 0, TAU); }
        ctx.fill(); ctx.restore();
      }
    }
  }

  class Tuft {
    constructor(xRel, d, h, n, variant, ph, flower) {
      this.xRel = xRel; this.d = d; this.h = h; this.n = n; this.variant = variant; this.ph = ph; this.flower = flower;
      this.x = 0; this.baseY = 0; this.sortY = 0; this.s = 1;
    }
    layout(world) { this.x = this.xRel * world.W; this.baseY = world.groundY(this.d); this.s = world.scaleAt(this.d); this.sortY = this.baseY; }
    draw(ctx, app) {
      const env = app.environment, w = app.world, s = this.s, h = this.h * s, n = this.n, x0 = this.x + w.shiftAt(this.d), y0 = this.baseY;
      const wind = env.windSway, tm = w.time, torn = app.weather.tornado;
      let push = 0;
      if (torn.alpha > 0.05) { const dx = torn.x - x0; push = clamp(dx / 160, -1, 1) * torn.alpha * Math.max(0, 1 - Math.abs(dx) / 520) * 26 * s; }
      const sway = Math.sin(tm * 1.7 + this.ph + x0 * 0.012) * wind * 6 * s + wind * 3 * s + push;
      const gap = 3.2 * s, cols = env.grassCols[this.variant];
      for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = cols[pass];
        ctx.beginPath();
        for (let i = pass; i < n; i += 2) {
          const bx = x0 + (i - n / 2) * gap, f = 0.62 + 0.38 * Math.sin(i * 2.3 + this.ph), bh = h * f;
          const lean = (i - n / 2) * 1.3 * s + sway * (0.55 + 0.45 * f), bw = 1.5 * s + 0.6;
          ctx.moveTo(bx - bw, y0);
          ctx.quadraticCurveTo(bx + lean * 0.35, y0 - bh * 0.6, bx + lean, y0 - bh);
          ctx.quadraticCurveTo(bx + lean * 0.45 + bw * 0.6, y0 - bh * 0.55, bx + bw, y0);
        }
        ctx.fill();
      }
      if (this.flower && env.flowerAmt > 0.04) {
        const fa = env.flowerAmt, bx = x0 + 2 * s, bh = h * 0.95 * fa, lean = sway * 0.8, fr = (2.2 + this.h * 0.05) * s * fa;
        ctx.strokeStyle = cols[0]; ctx.lineWidth = 1 * s + 0.4;
        ctx.beginPath(); ctx.moveTo(bx, y0); ctx.quadraticCurveTo(bx + lean * 0.3, y0 - bh * 0.5, bx + lean, y0 - bh); ctx.stroke();
        ctx.fillStyle = FLOWERS[(this.variant + (this.n | 0)) % FLOWERS.length];
        ctx.beginPath();
        for (let k = 0; k < 5; k++) { const a = k / 5 * TAU + this.ph, px = bx + lean + Math.cos(a) * fr, py = y0 - bh + Math.sin(a) * fr * 0.8; ctx.moveTo(px + fr * 0.62, py); ctx.arc(px, py, fr * 0.62, 0, TAU); }
        ctx.fill();
        ctx.fillStyle = '#ffe9a0'; ctx.beginPath(); ctx.arc(bx + lean, y0 - bh, fr * 0.5, 0, TAU); ctx.fill();
      }
    }
  }

  class Rock {
    constructor(xRel, d, size, kind, seed) { this.xRel = xRel; this.d = d; this.size = size; this.kind = kind; this.seed = seed; this.x = 0; this.baseY = 0; this.sortY = 0; this.s = 1; }
    layout(world) { this.x = this.xRel * world.W; this.baseY = world.groundY(this.d); this.s = world.scaleAt(this.d) * this.size; this.sortY = this.baseY; }
    draw(ctx, app) {
      const season = app.season, env = app.weather.env, s = this.s, x = this.x + app.world.shiftAt(this.d), y = this.baseY;
      ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
      ctx.fillStyle = 'rgba(24,16,8,0.22)'; ctx.beginPath(); ctx.ellipse(-8, 2, 38, 6, 0, 0, TAU); ctx.fill();
      if (this.kind === 'mound') {                            // termite mound
        const c = season.cur.soil;
        ctx.fillStyle = 'rgb(' + (c[0] * 0.95 | 0) + ',' + (c[1] * 0.85 | 0) + ',' + (c[2] * 0.8 | 0) + ')';
        ctx.beginPath(); ctx.moveTo(-30, 2); ctx.bezierCurveTo(-26, -20, -14, -50, -4, -74); ctx.bezierCurveTo(0, -80, 8, -78, 10, -70); ctx.bezierCurveTo(18, -48, 28, -20, 34, 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,230,190,0.22)'; ctx.beginPath(); ctx.moveTo(4, 2); ctx.bezierCurveTo(6, -24, 6, -52, 6, -74); ctx.bezierCurveTo(14, -52, 26, -20, 34, 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(40,24,12,0.28)'; ctx.beginPath(); ctx.moveTo(-30, 2); ctx.bezierCurveTo(-26, -20, -14, -50, -4, -74); ctx.lineTo(-10, -74); ctx.bezierCurveTo(-22, -46, -30, -20, -34, 2); ctx.closePath(); ctx.fill();
      } else {                                                // boulder
        const rng = mulberry32(this.seed), pts = [];
        for (let i = 0; i < 9; i++) { const a = Math.PI + i / 8 * Math.PI, r = 30 + rng() * 9; pts.push([Math.cos(a) * r * 1.25, Math.sin(a) * r * 0.78]); }
        ctx.fillStyle = '#8b8378'; ctx.beginPath(); ctx.moveTo(pts[0][0], 2);
        for (let i = 0; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.lineTo(pts[pts.length - 1][0], 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,248,230,0.26)'; ctx.beginPath(); ctx.moveTo(0, 2);
        for (let i = 4; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.lineTo(pts[pts.length - 1][0], 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(30,24,20,0.3)'; ctx.beginPath(); ctx.moveTo(pts[0][0], 2);
        for (let i = 0; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.lineTo(0, 2); ctx.closePath(); ctx.fill();
      }
      if (env.snowCover > 0.05) { ctx.fillStyle = 'rgba(250,252,255,' + (env.snowCover * 0.9).toFixed(3) + ')'; ctx.beginPath(); ctx.ellipse(0, this.kind === 'mound' ? -72 : -24, this.kind === 'mound' ? 8 : 26, this.kind === 'mound' ? 5 : 9, 0, 0, TAU); ctx.fill(); }
      ctx.restore();
    }
  }

  /* --------------------------------------------------------------- Environment */
  class Environment {
    constructor(app) {
      this.app = app;
      this.sky = { top: [0, 0, 0], mid: [0, 0, 0], hor: [0, 0, 0] };
      this.fogCol = [0, 0, 0];
      this.tmp = [0, 0, 0];
      this.grassCols = [['', ''], ['', ''], ['', '']];
      this.windSway = 0.3; this.flowerAmt = 0;
      this.cloudSprites = [];
      for (let i = 0; i < 5; i++) this.cloudSprites.push([makeCloudSprite(11 + i * 7, false), makeCloudSprite(11 + i * 7, true)]);
      this.clouds = []; this.birds = []; this.butterflies = []; this.puddles = []; this.trees = []; this.tufts = []; this.rocks = [];
      this.pond = { x: 0, y: 0, rx: 100, ry: 20, d: 0.4, level: 1 };
      this.texGrass = document.createElement('canvas'); this.texSoil = document.createElement('canvas'); this.texSnow = document.createElement('canvas');
      this.ridges = null; this.fgBlades = []; this.reeds = [];
      this.rippleT = 0;
      this.layout();
    }

    /* ------------------------------------------------------------- layout */
    /** (re)build all static geometry; deterministic seeds => a resize keeps the same landscape */
    layout() {
      const w = this.app.world, W = w.W, H = w.H, hy = w.horizon, k = H / 600;
      const mkRidge = (seed, base, amp, freq, step, peaks) => {
        const rng = mulberry32(seed), n = Math.ceil((W + 160) / step) + 1, ys = new Float32Array(n), p1 = rng() * 9, p2 = rng() * 9, p3 = rng() * 9;
        for (let i = 0; i < n; i++) {
          const x = -80 + i * step, xr = x / W;
          let y = Math.sin(x * freq + p1) * 0.5 + Math.sin(x * freq * 2.3 + p2) * 0.3 + Math.sin(x * freq * 5.1 + p3) * 0.12;
          y = base - amp * (0.5 + y);
          if (peaks) for (const pk of peaks) { const q = (xr - pk.x) / pk.w; y -= pk.h * Math.exp(-q * q) * (pk.flat ? 1 / (1 + Math.pow(Math.abs(q), 6)) : 1); }
          ys[i] = y;
        }
        const path = new Path2D();
        path.moveTo(-80, hy + 6);
        for (let i = 0; i < n; i++) path.lineTo(-80 + i * step, ys[i]);
        path.lineTo(-80 + (n - 1) * step, hy + 6); path.closePath();
        return { path, ys, step };
      };
      this.ridges = {
        far: mkRidge(7, hy - 22 * k, 26 * k, 0.0042, 8, [{ x: 0.2, w: 0.1, h: 80 * k, flat: true }, { x: 0.78, w: 0.06, h: 26 * k }]),
        mid: mkRidge(21, hy - 10 * k, 24 * k, 0.0068, 8, [{ x: 0.52, w: 0.13, h: 18 * k }]),
        near: mkRidge(33, hy - 3 * k, 12 * k, 0.011, 8, null)
      };
      // far trees on the near ridge + baobabs
      const rng = mulberry32(99); this.farTrees = [];
      for (let i = 0; i < 22; i++) { const xr = rng(); this.farTrees.push({ xr, size: 0.5 + rng() * 0.55, kind: rng() < 0.12 ? 'baobab' : 'acacia' }); }
      // clouds
      this.clouds.length = 0;
      for (let i = 0; i < 15; i++) {
        const far = i < 7, r = mulberry32(300 + i);
        this.clouds.push({ x: r() * (W + 500) - 250, y: far ? hy * (0.5 + r() * 0.28) : hy * (0.08 + r() * 0.4), sc: far ? 0.4 + r() * 0.3 : 0.72 + r() * 0.5, sp: far ? 2.5 + r() * 3 : 5 + r() * 6, spr: (r() * 5) | 0, thr: r(), layer: far ? 0 : 1, flip: r() < 0.5 });
      }
      // birds
      this.birds.length = 0;
      for (let i = 0; i < 6; i++) this.birds.push({ x: Math.random() * W, y: hy * (0.15 + Math.random() * 0.4), sp: 24 + Math.random() * 20, ph: Math.random() * 9, sz: 0.8 + Math.random() * 0.6 });
      this.butterflies.length = 0;
      for (let i = 0; i < 7; i++) this.butterflies.push({ x: Math.random() * W, d: 0.6 + Math.random() * 0.35, h: 20 + Math.random() * 40, ph: Math.random() * 9, col: FLOWERS[i % FLOWERS.length] });
      // trees (the first three are leopard-climbable and stand in the leopard lane).
      // The Tree objects are created ONCE and only re-laid-out on resize: a leopard may be sitting in one right now.
      if (this.trees.length === 0) {
        this.trees.push(new Tree(0.13, 0.66, 1.0, 5, true), new Tree(0.41, 0.71, 1.04, 17, true), new Tree(0.89, 0.63, 0.96, 29, true));
        this.trees.push(new Tree(0.29, 0.26, 0.78, 41, false), new Tree(0.97, 0.3, 0.8, 53, false), new Tree(0.68, 0.22, 0.62, 61, false));
      }
      for (const t of this.trees) t.layout(w);
      // grass tufts + rocks
      this.tufts.length = 0;
      const tr = mulberry32(2024), count = Math.round(70 * clamp(W / 1000, 0.9, 1.6));
      for (let i = 0; i < count; i++) {
        const d = 0.06 + Math.pow(tr(), 0.85) * 0.86, h = 22 + tr() * 22, f = tr() < 0.34;
        this.tufts.push(new Tuft(tr() * 1.04 - 0.02, d, h, 6 + ((tr() * 4) | 0) * 1, (tr() * 3) | 0, tr() * TAU, f));
      }
      this.rocks.length = 0;
      this.rocks.push(new Rock(0.28, 0.5, 0.8, 'rock', 3), new Rock(0.72, 0.84, 0.9, 'rock', 8), new Rock(0.9, 0.56, 0.85, 'mound', 5), new Rock(0.06, 0.8, 0.7, 'mound', 6));
      for (const t of this.tufts) t.layout(w);
      for (const r of this.rocks) r.layout(w);
      // puddles
      this.puddles.length = 0;
      const pr = mulberry32(555);
      for (let i = 0; i < 9; i++) this.puddles.push({ xr: 0.06 + pr() * 0.88, d: 0.58 + pr() * 0.38, rx: 30 + pr() * 46, ph: pr() * 9 });
      // foreground blades
      this.fgBlades.length = 0;
      const fr = mulberry32(808), nb = Math.round(W / 5.2);
      for (let i = 0; i < nb; i++) this.fgBlades.push({ x: (i / nb) * (W + 80) - 40 + fr() * 8, h: 16 + fr() * 34, w: 1.8 + fr() * 2.0, ph: fr() * TAU, row: fr() < 0.5 ? 0 : 1, v: (fr() * 3) | 0 });
      // reeds around the pond
      this.reeds.length = 0;
      const rr2 = mulberry32(71);
      for (let i = 0; i < 16; i++) this.reeds.push({ u: rr2() * 2 - 1, h: 20 + rr2() * 26, ph: rr2() * TAU, side: rr2() < 0.78 ? -1 : 1 });
      this.buildTextures();
    }

    /** ground textures are rendered once (neutral colours + alpha) and tinted at draw time by globalAlpha */
    buildTextures() {
      const w = this.app.world, gw = Math.ceil(w.W + 4), gh = Math.ceil(w.H - w.horizon + 2);
      for (const c of [this.texGrass, this.texSoil, this.texSnow]) { c.width = gw; c.height = gh; }
      let g = this.texGrass.getContext('2d'), rng = mulberry32(1234);
      g.lineCap = 'round';
      const n = Math.round(gw * gh / 230);
      for (let i = 0; i < n; i++) {
        const yd = rng(), y = yd * gh, size = lerp(2.2, 12, yd), x = rng() * gw, lit = rng() < 0.5;
        g.strokeStyle = lit ? 'rgba(255,255,225,' + (0.1 + rng() * 0.12).toFixed(2) + ')' : 'rgba(18,26,0,' + (0.1 + rng() * 0.12).toFixed(2) + ')';
        g.lineWidth = Math.max(0.7, size * 0.1);
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + size * 0.35 * (rng() - 0.5), y - size * 0.6, x + size * 0.5 * (rng() - 0.5), y - size); g.stroke();
      }
      g = this.texSoil.getContext('2d'); rng = mulberry32(4321);
      for (let i = 0; i < 26; i++) {
        const yd = Math.pow(rng(), 0.8), y = yd * gh, rx = lerp(40, 150, yd) * (0.6 + rng() * 0.7), x = rng() * gw;
        g.save(); g.translate(x, y); g.scale(1, 0.22);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
        gr.addColorStop(0, 'rgba(132,96,58,0.55)'); gr.addColorStop(0.65, 'rgba(132,96,58,0.28)'); gr.addColorStop(1, 'rgba(132,96,58,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(0, 0, rx, 0, TAU); g.fill(); g.restore();
      }
      for (let i = 0; i < 90; i++) { const yd = rng(), s = lerp(0.8, 3.2, yd); g.fillStyle = rng() < 0.5 ? 'rgba(90,70,50,0.35)' : 'rgba(230,214,190,0.3)'; g.beginPath(); g.ellipse(rng() * gw, yd * gh, s * 1.4, s * 0.7, 0, 0, TAU); g.fill(); }
      g = this.texSnow.getContext('2d'); rng = mulberry32(777);
      g.fillStyle = 'rgba(255,255,255,0.62)'; g.fillRect(0, 0, gw, gh);
      for (let i = 0; i < 64; i++) {
        const yd = rng(), y = yd * gh, rx = lerp(50, 150, yd), x = rng() * gw;
        g.save(); g.translate(x, y); g.scale(1, 0.26);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
        gr.addColorStop(0, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(0, 0, rx, 0, TAU); g.fill(); g.restore();
      }
    }

    /* ------------------------------------------------------------- update */
    update(dt) {
      const app = this.app, w = app.world, env = app.weather.env, season = app.season, t = season.t;
      // sky colours: season base -> overcast -> storm -> snow -> dust
      const s = this.sky, tmp = this.tmp, cur = season.cur;
      for (let i = 0; i < 3; i++) {                       // 0 = top, 1 = mid, 2 = horizon (no per-frame allocations)
        const o = i === 0 ? s.top : i === 1 ? s.mid : s.hor, b = i === 0 ? cur.skyTop : i === 1 ? cur.skyMid : cur.skyHorizon, k = SKY_KEYS[i];
        o[0] = b[0]; o[1] = b[1]; o[2] = b[2];
        mixc(o, OVER[k], env.overcast * 0.85, o);
        mixc(o, STORM[k], env.storm, o);
        mixc(o, SNOWC[k], env.snowy, o);
        mixc(o, DUSTC[k], env.dusty * 0.8, o);
      }
      mixc(season.cur.fog, s.hor, 0.55, this.fogCol);
      // grass colours (3 variants) with wetness darkening + snow whitening
      const wet = env.wetness * 0.16, snow = env.snowCover * 0.8;
      const dk = season.cur.grassDark, lt = season.cur.grassLight;
      for (let v = 0; v < 3; v++) {
        const kd = 0.82 + v * 0.12 - wet, kl = 0.92 + v * 0.08 - wet;
        tmp[0] = dk[0] * kd; tmp[1] = dk[1] * kd; tmp[2] = dk[2] * kd; mixc(tmp, SNOW_W, snow, tmp); this.grassCols[v][0] = rgb(tmp);
        tmp[0] = lt[0] * kl; tmp[1] = lt[1] * kl; tmp[2] = lt[2] * kl; mixc(tmp, SNOW_W2, snow, tmp); this.grassCols[v][1] = rgb(tmp);
      }
      this.windSway = 0.22 + env.wind * 0.85 + env.gust * 0.5;
      this.flowerAmt = smoothstep(0.35, 0.95, t) * (1 - env.snowCover);
      // clouds drift with the wind (near layer faster => parallax)
      const spd = 1 + env.wind * 4.5, W = w.W;
      for (const c of this.clouds) { c.x += c.sp * spd * dt; if (c.x > W + 260) { c.x = -260 - Math.random() * 120; c.thr = Math.random(); } }
      const fly = 1 - clamp(env.rain * 1.6 + env.storm + env.tornado + env.snow, 0, 1);
      for (const b of this.birds) { b.x += b.sp * dt; b.ph += dt * 9; if (b.x > W + 40) { b.x = -40; b.y = w.horizon * (0.15 + Math.random() * 0.4); } }
      this.birdAlpha = fly;
      this.butterAmt = smoothstep(0.5, 1, t) * fly;
      for (const b of this.butterflies) { b.ph += dt * 6; b.x += Math.sin(b.ph * 0.31 + b.h) * 22 * dt + 6 * dt; if (b.x > W + 20) b.x = -20; }
      // pond geometry follows the season (shrinks in the dry season, swells after rain)
      const p = this.pond, sc = w.scaleAt(p.d);
      p.level = lerp(0.72, 1.12, t) + env.wetness * 0.22;
      p.rx = 215 * sc * p.level; p.ry = p.rx * 0.2; p.x = w.W * 0.6; p.y = w.groundY(p.d);
      // rain rings on the pond and puddles
      if (env.rain > 0.08 && (this.rippleT -= dt) <= 0) {
        this.rippleT = 0.16 / Math.max(0.2, env.rain);
        const a = Math.random() * TAU, rd = Math.sqrt(Math.random());
        app.particles.ripple(p.x + Math.cos(a) * p.rx * 0.85 * rd, p.y + Math.sin(a) * p.ry * 0.85 * rd, 8 + Math.random() * 8, 5, 1.1);
        if (env.wetness > 0.25 && Math.random() < 0.7) {
          const pd = this.puddles[(Math.random() * this.puddles.length) | 0];
          app.particles.ripple(pd.xr * w.W + w.shiftAt(pd.d), w.groundY(pd.d) + (Math.random() - 0.5) * 4, pd.rx * 0.3, 5, 0.9);
        }
      }
    }

    /* --------------------------------------------------------------- sky */
    drawSky(ctx) {
      const app = this.app, w = app.world, env = app.weather.env, season = app.season, W = w.W, hy = w.horizon, t = season.t, tm = w.time;
      const s = this.sky;
      let g = ctx.createLinearGradient(0, 0, 0, hy + 4);
      g.addColorStop(0, rgb(s.top)); g.addColorStop(0.5, rgb(s.mid)); g.addColorStop(1, rgb(s.hor));
      ctx.fillStyle = g; ctx.fillRect(-4, -4, W + 8, hy + 12);
      // sun (hidden behind the weather)
      if (env.sun > 0.02) {
        const sx = W * 0.76 + w.par(0.02), sy = hy * lerp(0.5, 0.34, t), r = lerp(40, 29, t), a = env.sun;
        g = ctx.createRadialGradient(sx, sy, r * 0.4, sx, sy, r * 7.5);
        g.addColorStop(0, rgba(season.cur.sunGlow, 0.62 * a)); g.addColorStop(0.35, rgba(season.cur.sunGlow, 0.2 * a)); g.addColorStop(1, rgba(season.cur.sunGlow, 0));
        ctx.fillStyle = g; ctx.fillRect(sx - r * 7.5, sy - r * 7.5, r * 15, r * 15);
        g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 1.25);
        g.addColorStop(0, rgba(season.cur.sunCore, a)); g.addColorStop(0.8, rgba(season.cur.sunCore, a)); g.addColorStop(1, rgba(season.cur.sunGlow, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r * 1.25, 0, TAU); ctx.fill();
      }
      // far clouds
      this.drawClouds(ctx, 0);
      // distant mountains (snow cap on the signature peak), mid ridge, near ridge + trees
      const R = this.ridges, fogK = clamp(env.fog * 0.9 + env.dusty * 0.35 + 0.18, 0, 0.9);
      const farC = this.tmp2 || (this.tmp2 = [0, 0, 0]), midC = this.tmp3 || (this.tmp3 = [0, 0, 0]), nearC = this.tmp4 || (this.tmp4 = [0, 0, 0]);
      mixc(season.cur.farMount, s.hor, 0.35 + fogK * 0.4, farC);
      mixc(season.cur.midMount, s.hor, 0.18 + fogK * 0.35, midC);
      mixc(season.cur.hill, s.hor, 0.08 + fogK * 0.25, nearC);
      mixc(farC, FROST, env.snowCover * 0.7, farC); mixc(midC, FROST, env.snowCover * 0.6, midC); mixc(nearC, FROST2, env.snowCover * 0.8, nearC);
      ctx.save(); ctx.translate(w.par(0.05), 0); ctx.fillStyle = rgb(farC); ctx.fill(R.far.path);
      const snowCap = 0.45 + 0.45 * t + env.snowCover * 0.4;
      const pk = this.peakY(R.far, 0.2 * W);
      ctx.fillStyle = 'rgba(248,250,255,' + (0.8 * snowCap).toFixed(3) + ')'; ctx.beginPath();
      ctx.moveTo(0.2 * W - 62, pk + 30); ctx.lineTo(0.2 * W - 44, pk + 12); ctx.lineTo(0.2 * W - 30, pk + 2); ctx.lineTo(0.2 * W + 30, pk + 2); ctx.lineTo(0.2 * W + 46, pk + 14);
      ctx.lineTo(0.2 * W + 62, pk + 30); ctx.lineTo(0.2 * W + 40, pk + 24); ctx.lineTo(0.2 * W + 22, pk + 34); ctx.lineTo(0.2 * W + 4, pk + 22); ctx.lineTo(0.2 * W - 14, pk + 33); ctx.lineTo(0.2 * W - 34, pk + 22); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.save(); ctx.translate(w.par(0.09), 0); ctx.fillStyle = rgb(midC); ctx.fill(R.mid.path); ctx.restore();
      // mid clouds sit in front of the far hills
      this.drawClouds(ctx, 1);
      ctx.save(); ctx.translate(w.par(0.15), 0);
      ctx.fillStyle = rgb(nearC); ctx.fill(R.near.path);
      this.drawFarTrees(ctx, R.near, nearC);
      ctx.restore();
      // heat haze / fog band along the horizon
      const fa = clamp(0.2 + env.fog * 0.75 + env.dusty * 0.3, 0, 0.92);
      g = ctx.createLinearGradient(0, hy - 90, 0, hy + 30);
      g.addColorStop(0, rgba(this.fogCol, 0)); g.addColorStop(0.62, rgba(this.fogCol, fa)); g.addColorStop(1, rgba(this.fogCol, fa * 0.3));
      ctx.fillStyle = g; ctx.fillRect(-4, hy - 90, W + 8, 122);
      // storm ceiling
      if (env.storm > 0.02 || env.overcast > 0.3) {
        const k = clamp(env.storm * 0.8 + env.overcast * 0.25, 0, 1);
        g = ctx.createLinearGradient(0, 0, 0, hy * 0.75);
        g.addColorStop(0, 'rgba(14,18,28,' + (k * 0.85).toFixed(3) + ')'); g.addColorStop(1, 'rgba(14,18,28,0)');
        ctx.fillStyle = g; ctx.fillRect(-4, -4, W + 8, hy * 0.75 + 4);
      }
      this.drawBirds(ctx);
    }

    peakY(ridge, x) { const i = clamp(Math.round((x + 80) / ridge.step), 0, ridge.ys.length - 1); return ridge.ys[i]; }

    drawClouds(ctx, layer) {
      const env = this.app.weather.env, w = this.app.world, cover = env.cloud, dark = clamp(env.storm * 1.1 + env.overcast * 0.45, 0, 1), light = 1 - dark;
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i]; if (c.layer !== layer) continue;
        const vis = smoothstep(c.thr - 0.12, c.thr + 0.1, cover + 0.06); if (vis < 0.01) continue;
        const sc = c.sc * (1 + env.storm * 0.25), wd = 320 * sc, ht = 150 * sc, x = c.x + w.par(layer === 0 ? 0.03 : 0.06) - wd / 2, y = c.y - ht / 2;
        ctx.globalAlpha = vis * (layer === 0 ? 0.82 : 0.95);
        if (light > 0.02) { ctx.globalAlpha = vis * (layer === 0 ? 0.82 : 0.95) * Math.min(1, light + 0.05); ctx.drawImage(this.cloudSprites[c.spr][0], x, y, wd, ht); }
        if (dark > 0.02) { ctx.globalAlpha = vis * (layer === 0 ? 0.85 : 0.97) * dark; ctx.drawImage(this.cloudSprites[c.spr][1], x, y, wd, ht); }
      }
      ctx.globalAlpha = 1;
    }

    drawFarTrees(ctx, ridge, col) {
      const W = this.app.world.W, tmp = this.tmp, c = mixc(col, [30, 40, 20], 0.35, tmp), css = rgb(c);
      ctx.fillStyle = css; ctx.strokeStyle = css;
      for (let i = 0; i < this.farTrees.length; i++) {
        const t = this.farTrees[i], x = t.xr * W, y = this.peakY(ridge, x) + 4, s = t.size * this.app.world.boost;
        if (t.kind === 'baobab') {
          ctx.beginPath(); ctx.moveTo(x - 7 * s, y); ctx.bezierCurveTo(x - 6 * s, y - 14 * s, x - 5 * s, y - 24 * s, x - 6 * s, y - 32 * s); ctx.lineTo(x + 6 * s, y - 32 * s); ctx.bezierCurveTo(x + 5 * s, y - 24 * s, x + 6 * s, y - 14 * s, x + 7 * s, y); ctx.fill();
          ctx.lineWidth = 1.6 * s; ctx.lineCap = 'round'; ctx.beginPath();
          ctx.moveTo(x, y - 30 * s); ctx.lineTo(x - 14 * s, y - 42 * s); ctx.moveTo(x, y - 30 * s); ctx.lineTo(x + 15 * s, y - 40 * s); ctx.moveTo(x, y - 31 * s); ctx.lineTo(x - 3 * s, y - 46 * s); ctx.moveTo(x, y - 31 * s); ctx.lineTo(x + 6 * s, y - 45 * s); ctx.stroke();
          ctx.beginPath(); ctx.ellipse(x, y - 42 * s, 16 * s, 5 * s, 0, 0, TAU); ctx.fill();
        } else {
          ctx.lineWidth = 1.5 * s; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 1.5 * s, y - 15 * s); ctx.stroke();
          ctx.beginPath(); ctx.ellipse(x + 1.5 * s, y - 17 * s, 15 * s, 4.6 * s, 0, 0, TAU); ctx.fill();
        }
      }
    }

    drawBirds(ctx) {
      const a = this.birdAlpha; if (a < 0.03) return;
      const dry = 1 - this.app.season.t;
      ctx.strokeStyle = 'rgba(40,36,40,' + (0.7 * a).toFixed(3) + ')'; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.beginPath();
      for (const b of this.birds) {
        const f = Math.sin(b.ph) * 5 * b.sz, sz = b.sz * (1 + dry * 0.35), x = b.x + this.app.world.par(0.04);
        ctx.moveTo(x - 9 * sz, b.y - f * 0.8); ctx.quadraticCurveTo(x - 4 * sz, b.y - 4 * sz - f * 0.3, x, b.y);
        ctx.quadraticCurveTo(x + 4 * sz, b.y - 4 * sz - f * 0.3, x + 9 * sz, b.y - f * 0.8);
      }
      ctx.stroke();
    }

    /* ------------------------------------------------------------ ground */
    drawGround(ctx) {
      const app = this.app, w = app.world, env = app.weather.env, season = app.season, W = w.W, H = w.H, hy = w.horizon, gh = H - hy, t = season.t;
      const fogK = clamp(env.fog * 0.6 + env.dusty * 0.3, 0, 0.7);
      let g = ctx.createLinearGradient(0, hy, 0, H);
      const far = season.cur.groundFar, near = season.cur.groundNear, mid = mixc(far, near, 0.45, this.tmp);
      const wet = 1 - env.wetness * 0.2, snow = env.snowCover * 0.9;
      const gc = this.tmp5 || (this.tmp5 = [0, 0, 0]);
      const col = (c, k) => { gc[0] = c[0] * k; gc[1] = c[1] * k; gc[2] = c[2] * k; return rgb(mixc(gc, ICE, snow, gc)); };
      g.addColorStop(0, col(far, wet)); g.addColorStop(0.4, col(mid, wet)); g.addColorStop(1, col(near, wet));
      ctx.fillStyle = g; ctx.fillRect(-4, hy - 1, W + 8, gh + 5);
      // textures: bare soil (strong in the dry season), grass strokes, snow
      ctx.globalAlpha = lerp(0.95, 0.35, t) * (1 - snow * 0.8); ctx.drawImage(this.texSoil, -2, hy, this.texSoil.width, this.texSoil.height);
      ctx.globalAlpha = (0.9 - snow * 0.5); ctx.drawImage(this.texGrass, -2, hy, this.texGrass.width, this.texGrass.height);
      if (env.snowCover > 0.02) { ctx.globalAlpha = env.snowCover * 0.92; ctx.drawImage(this.texSnow, -2, hy, this.texSnow.width, this.texSnow.height); }
      ctx.globalAlpha = 1;
      // atmospheric perspective on the far ground
      g = ctx.createLinearGradient(0, hy, 0, hy + gh * 0.42);
      g.addColorStop(0, rgba(this.fogCol, 0.5 + fogK * 0.4)); g.addColorStop(1, rgba(this.fogCol, 0));
      ctx.fillStyle = g; ctx.fillRect(-4, hy, W + 8, gh * 0.42);
      this.drawPond(ctx);
      this.drawPuddles(ctx);
    }

    drawPond(ctx) {
      const app = this.app, w = app.world, season = app.season, env = app.weather.env, p = this.pond, x = p.x + w.shiftAt(p.d), y = p.y, rx = p.rx, ry = p.ry, tm = w.time;
      // muddy bank
      ctx.fillStyle = rgba(season.cur.mud, 0.92); ctx.beginPath(); ctx.ellipse(x, y + ry * 0.12, rx * 1.1, ry * 1.28, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = rgba(season.cur.soil, 0.5); ctx.beginPath(); ctx.ellipse(x, y + ry * 0.2, rx * 1.2, ry * 1.4, 0, 0, TAU); ctx.fill();
      // water body with depth gradient + sky reflection
      let g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
      const frz = env.snowCover * 0.55;
      g.addColorStop(0, rgb(mixc(season.cur.waterDeep, [200, 220, 235], frz, this.tmp))); g.addColorStop(1, rgb(mixc(season.cur.water, [226, 238, 246], frz, this.tmp)));
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();
      g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
      g.addColorStop(0, rgba(this.sky.mid, 0.55)); g.addColorStop(0.7, rgba(this.sky.hor, 0.18)); g.addColorStop(1, rgba(this.sky.hor, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, rx * 0.98, ry * 0.97, 0, 0, TAU); ctx.fill();
      // glitter
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.42 * (0.3 + env.sun * 0.7)).toFixed(3) + ')'; ctx.lineWidth = 1.2; ctx.lineCap = 'round'; ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const a = i * 2.399 + 1, rxk = ((Math.sin(a * 3.1) * 0.5 + 0.5) * 0.8 + 0.05), ryk = (Math.cos(a * 1.7) * 0.5 + 0.5) * 0.7 - 0.1;
        const gx = x + (rxk * 2 - 1) * rx * 0.85 + Math.sin(tm * 0.9 + i) * 3, gy = y + ryk * ry * 0.8, gl = 5 + (i % 4) * 3;
        ctx.moveTo(gx - gl, gy); ctx.lineTo(gx + gl, gy);
      }
      ctx.stroke();
      // bank highlight on the near edge
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0.18 * Math.PI, 0.82 * Math.PI); ctx.stroke();
      // reeds
      const sway = this.windSway;
      ctx.lineCap = 'round'; ctx.lineWidth = 1.7;
      for (let i = 0; i < this.reeds.length; i++) {
        const r = this.reeds[i], rxp = x + r.u * rx * 1.02, ryp = y + r.side * ry * Math.sqrt(Math.max(0, 1 - r.u * r.u)) * 1.05 - (r.side < 0 ? 2 : 0);
        const sw = Math.sin(tm * 1.6 + r.ph) * 3 * (0.5 + sway), hh = r.h * w.scaleAt(p.d);
        ctx.strokeStyle = i % 2 ? season.css.grassDark : season.css.canopy;
        ctx.beginPath(); ctx.moveTo(rxp, ryp); ctx.quadraticCurveTo(rxp + sw * 0.4, ryp - hh * 0.6, rxp + sw + r.u * 3, ryp - hh); ctx.stroke();
        if (i % 3 === 0) { ctx.fillStyle = '#6e4a2a'; ctx.beginPath(); ctx.ellipse(rxp + sw + r.u * 3, ryp - hh - 3, 1.5, 4.4, 0.1 * sw, 0, TAU); ctx.fill(); }
      }
    }

    drawPuddles(ctx) {
      const app = this.app, w = app.world, env = app.weather.env, k = smoothstep(0.04, 0.9, env.wetness); if (k < 0.01) return;
      for (let i = 0; i < this.puddles.length; i++) {
        const p = this.puddles[i], x = p.xr * w.W + w.shiftAt(p.d), y = w.groundY(p.d), sc = w.scaleAt(p.d), rx = p.rx * sc * k, ry = rx * 0.24;
        ctx.fillStyle = 'rgba(60,44,30,' + (0.35 * k).toFixed(3) + ')'; ctx.beginPath(); ctx.ellipse(x, y, rx * 1.12, ry * 1.2, 0, 0, TAU); ctx.fill();
        const g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
        g.addColorStop(0, rgba(this.sky.mid, 0.85 * k)); g.addColorStop(1, rgba(this.sky.hor, 0.7 * k));
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.3 * k).toFixed(3) + ')'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x, y, rx * 0.9, ry * 0.8, 0, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      }
    }

    /* --------------------------------------------- sorted scenery + foreground */
    /** push every depth-sorted scenery object into `list` */
    collect(list) {
      for (let i = 0; i < this.trees.length; i++) list.push(this.trees[i]);
      for (let i = 0; i < this.tufts.length; i++) list.push(this.tufts[i]);
      for (let i = 0; i < this.rocks.length; i++) list.push(this.rocks[i]);
    }

    drawButterflies(ctx) {
      if (this.butterAmt < 0.05) return;
      const w = this.app.world;
      ctx.globalAlpha = this.butterAmt;
      for (const b of this.butterflies) {
        const x = b.x + w.shiftAt(b.d), y = w.groundY(b.d) - b.h * w.scaleAt(b.d) + Math.sin(b.ph * 0.5) * 6, f = Math.abs(Math.sin(b.ph)), s = w.scaleAt(b.d) * 1.1;
        ctx.fillStyle = b.col;
        ctx.beginPath(); ctx.ellipse(x - 2.4 * s, y - 1.2 * s, 3 * s * (0.4 + f * 0.6), 3.2 * s, -0.5, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.ellipse(x + 2.4 * s, y - 1.2 * s, 3 * s * (0.4 + f * 0.6), 3.2 * s, 0.5, 0, TAU); ctx.fill();
        ctx.fillStyle = '#2a2018'; ctx.fillRect(x - 0.4 * s, y - 2.6 * s, 0.9 * s, 4.4 * s);
      }
      ctx.globalAlpha = 1;
    }

    /** big, slightly translucent blades along the bottom edge: strongest parallax layer */
    drawForeground(ctx) {
      const app = this.app, w = app.world, W = w.W, H = w.H, tm = w.time, wind = this.windSway, torn = app.weather.tornado;
      const sh = w.par(1.5), cols = this.grassCols;
      for (let row = 0; row < 2; row++) {
        for (let v = 0; v < 3; v++) {
          ctx.fillStyle = row === 0 ? cols[v][0] : cols[v][1];
          ctx.beginPath();
          for (let i = 0; i < this.fgBlades.length; i++) {
            const b = this.fgBlades[i]; if (b.row !== row || b.v !== v) continue;
            let push = 0; if (torn.alpha > 0.05) { const dx = torn.x - b.x; push = clamp(dx / 200, -1, 1) * torn.alpha * Math.max(0, 1 - Math.abs(dx) / 560) * 30; }
            const sw = Math.sin(tm * 1.9 + b.ph + b.x * 0.02) * wind * 9 + wind * 5 + push;
            const x = b.x + sh * (0.7 + row * 0.5), y = H + 6, h = b.h * (row === 0 ? 0.78 : 1), bw = b.w * (row === 0 ? 0.9 : 1.1);
            ctx.moveTo(x - bw, y);
            ctx.quadraticCurveTo(x - bw * 0.3 + sw * 0.35, y - h * 0.6, x + sw, y - h);
            ctx.quadraticCurveTo(x + bw * 0.5 + sw * 0.5, y - h * 0.55, x + bw, y);
          }
          ctx.fill();
        }
      }
    }

    /* --------------------------------------------------- atmosphere overlays */
    drawAtmosphere(ctx) {
      const app = this.app, w = app.world, env = app.weather.env, season = app.season, W = w.W, H = w.H, t = season.t;
      // rain / snow haze across the whole frame
      const haze = clamp(env.fog * 0.28 + env.rain * 0.1 + env.snow * 0.1, 0, 0.5);
      if (haze > 0.01) { ctx.fillStyle = rgba(this.fogCol, haze); ctx.fillRect(-4, -4, W + 8, H + 8); }
      // darkness of the weather (storm clouds block the sun)
      const dark = clamp((1 - env.light) * 0.62, 0, 0.7);
      if (dark > 0.01) { ctx.fillStyle = 'rgba(8,12,30,' + dark.toFixed(3) + ')'; ctx.fillRect(-4, -4, W + 8, H + 8); }
      // dry season = warm golden light, wet season = cool clean light
      const warm = (1 - t) * env.sun * 0.1;
      if (warm > 0.005) { ctx.fillStyle = 'rgba(255,170,70,' + warm.toFixed(3) + ')'; ctx.fillRect(-4, -4, W + 8, H + 8); }
      if (env.snowy > 0.02) { ctx.fillStyle = 'rgba(200,225,255,' + (env.snowy * 0.1).toFixed(3) + ')'; ctx.fillRect(-4, -4, W + 8, H + 8); }
      if (env.dusty > 0.3) { ctx.fillStyle = 'rgba(160,120,70,' + ((env.dusty - 0.3) * 0.2 * env.tornado).toFixed(3) + ')'; ctx.fillRect(-4, -4, W + 8, H + 8); }
      // vignette
      const g = ctx.createRadialGradient(W * 0.5, H * 0.55, Math.min(W, H) * 0.45, W * 0.5, H * 0.55, Math.max(W, H) * 0.78);
      g.addColorStop(0, 'rgba(10,8,20,0)'); g.addColorStop(1, 'rgba(10,8,20,' + (0.2 + env.storm * 0.12).toFixed(3) + ')');
      ctx.fillStyle = g; ctx.fillRect(-4, -4, W + 8, H + 8);
    }
  }

  SV.Environment = Environment; SV.Tree = Tree;
})(window.SV = window.SV || {});
