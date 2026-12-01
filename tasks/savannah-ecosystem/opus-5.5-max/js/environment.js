/* ==========================================================================
 * environment.js — background layers (back → front)
 *   Sky (gradient, sun, god-rays) → CloudLayer ×2 → Terrain (Kilimanjaro,
 *   hills, horizon tree-line) → Ground (texture, trail, cracks, wetness,
 *   snow) → Waterhole → PuddleField
 *
 * Parallax: every layer is shifted by  cam.x × factor  (far = small factor).
 * Ground objects use world.par(z) so the parallax varies continuously with depth.
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { TAU, clamp, lerp, damp, smoothstep, rand } = SV.math;
  const { mix, rgb, rgba } = SV.color;
  const { makeCanvas } = SV.gfx;

  /* --------------------------------------------------------------- palettes */
  const PAL = {
    groundFar: { dry: [212, 176, 112], wet: [146, 170, 92] },
    groundNear: { dry: [170, 126, 66], wet: [80, 122, 48] },
    trail: { dry: [226, 196, 140], wet: [168, 150, 104] },
    mountainFar: { dry: [150, 138, 164], wet: [112, 138, 170] },
    mountainMid: { dry: [150, 118, 92], wet: [88, 120, 92] },
    hillTrees: { dry: [104, 86, 66], wet: [54, 86, 58] },
    waterDeep: { dry: [92, 98, 66], wet: [52, 104, 126] },
    waterShallow: { dry: [140, 134, 96], wet: [104, 160, 172] },
    mud: { dry: [120, 88, 56], wet: [92, 70, 46] },
  };
  SV.PAL = PAL;

  /* ===================================================================== SKY */
  class Sky {
    constructor(world) {
      this.world = world;
      this.rayAngle = 0;
      this._c1 = [0, 0, 0];
      this._c2 = [0, 0, 0];
    }
    update(dt) {
      this.rayAngle += dt * 0.025;
    }
    get sunX() {
      return this.world.W * 0.2 - this.world.cam.x * 0.03;
    }
    get sunY() {
      return this.world.horizonY * 0.36;
    }
    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const g = ctx.createLinearGradient(0, 0, 0, w.horizonY + 4);
      g.addColorStop(0, rgb(P.skyTop));
      g.addColorStop(0.58, rgb(P.skyMid));
      g.addColorStop(1, rgb(P.skyHor));
      ctx.fillStyle = g;
      ctx.fillRect(-80, -80, w.W + 160, w.horizonY + 90);

      const sun = P.sun;
      if (sun > 0.01) {
        const sx = this.sunX;
        const sy = this.sunY;
        const wet = w.season.blend;
        const glow = mix([255, 196, 120], [255, 244, 214], wet, this._c1);
        // big atmospheric glow
        const rg = ctx.createRadialGradient(sx, sy, 0, sx, sy, 260);
        rg.addColorStop(0, rgba(glow, 0.55 * sun));
        rg.addColorStop(0.25, rgba(glow, 0.22 * sun));
        rg.addColorStop(1, rgba(glow, 0));
        ctx.fillStyle = rg;
        ctx.fillRect(sx - 260, sy - 260, 520, 520);
        // god rays (additive, slowly rotating)
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(sx, sy);
        ctx.rotate(this.rayAngle);
        ctx.fillStyle = rgba(glow, 0.045 * sun);
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU;
          const wdt = 0.05 + (i % 3) * 0.02;
          const len = 520 + (i % 4) * 90;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a - wdt) * len, Math.sin(a - wdt) * len);
          ctx.lineTo(Math.cos(a + wdt) * len, Math.sin(a + wdt) * len);
          ctx.closePath();
        }
        ctx.fill();
        ctx.restore();
        // sun disc
        ctx.fillStyle = rgba(mix([255, 236, 196], [255, 252, 238], wet, this._c2), Math.min(1, sun * 1.2));
        ctx.beginPath();
        ctx.arc(sx, sy, 24, 0, TAU);
        ctx.fill();
      }
    }
  }

  /* ================================================================ CLOUDS */
  /** Builds a fluffy cumulus sprite (light + storm variant share the same shape). */
  function makeCloudSprites(seed) {
    const W = 300;
    const H = 130;
    const rng = SV.rng.mulberry32(seed);
    const puffs = [];
    const n = 9 + Math.floor(rng() * 6);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const px = W * (0.14 + 0.72 * u) + (rng() - 0.5) * 20;
      const hump = Math.sin(u * Math.PI);
      const r = H * (0.16 + 0.16 * hump + rng() * 0.1);
      const py = H * 0.7 - r * (0.35 + 0.5 * hump * rng());
      puffs.push([px, py, r]);
    }
    const baseBumps = [];
    for (let i = 0; i < 7; i++) baseBumps.push(0.012 + rng() * 0.035);
    const variants = [];
    const looks = [
      { body: '246,248,252', light: '255,255,255', shade: '176,190,210' },
      { body: '92,98,112', light: '150,156,170', shade: '34,38,48' },
    ];
    for (const look of looks) {
      const c = makeCanvas(W, H);
      const g = c.getContext('2d');
      g.save();
      // flat-ish cumulus base with gentle scallops (not a ruler-straight cut)
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(W, 0);
      g.lineTo(W, H * 0.8);
      for (let i = 0; i < baseBumps.length; i++) {
        const x1 = W * (1 - (i + 1) / baseBumps.length);
        const xm = W * (1 - (i + 0.5) / baseBumps.length);
        g.quadraticCurveTo(xm, H * (0.8 + baseBumps[i]), x1, H * 0.8);
      }
      g.closePath();
      g.clip();
      // 1) one flat silhouette (no per-puff edges → no "bubble wrap")
      g.fillStyle = 'rgb(' + look.body + ')';
      g.beginPath();
      for (const [px, py, r] of puffs) {
        g.moveTo(px + r, py);
        g.arc(px, py, r, 0, TAU);
      }
      g.fill();
      g.globalCompositeOperation = 'source-atop';
      // 2) soft sunlit tops: wide, faint highlights offset up-left
      for (const [px, py, r] of puffs) {
        const grd = g.createRadialGradient(px - r * 0.3, py - r * 0.5, 0, px - r * 0.3, py - r * 0.5, r * 1.1);
        grd.addColorStop(0, 'rgba(' + look.light + ',0.55)');
        grd.addColorStop(1, 'rgba(' + look.light + ',0)');
        g.fillStyle = grd;
        g.fillRect(px - r * 1.5, py - r * 1.7, r * 2.6, r * 2.6);
      }
      // 3) shaded underside
      const sh = g.createLinearGradient(0, H * 0.35, 0, H * 0.8);
      sh.addColorStop(0, 'rgba(' + look.shade + ',0)');
      sh.addColorStop(1, 'rgba(' + look.shade + ',0.85)');
      g.fillStyle = sh;
      g.fillRect(0, 0, W, H);
      g.restore();
      // 4) soften the base edge
      g.globalCompositeOperation = 'destination-out';
      const fade = g.createLinearGradient(0, H * 0.7, 0, H * 0.84);
      fade.addColorStop(0, 'rgba(0,0,0,0)');
      fade.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = fade;
      g.fillRect(0, H * 0.7, W, H * 0.3);
      g.globalCompositeOperation = 'source-over';
      variants.push(c);
    }
    return variants;
  }

  class CloudLayer {
    constructor(world, opts) {
      this.world = world;
      this.opts = opts;
      this.sprites = [];
      for (let i = 0; i < 5; i++) this.sprites.push(makeCloudSprites(opts.seed + i * 31));
      const rng = SV.rng.mulberry32(opts.seed);
      this.clouds = [];
      for (let i = 0; i < opts.count; i++) {
        this.clouds.push({
          shape: i % this.sprites.length,
          x: rng() * 1600 - 200,
          yf: opts.yMin + rng() * (opts.yMax - opts.yMin),
          s: opts.scaleMin + rng() * (opts.scaleMax - opts.scaleMin),
          speed: opts.speed * (0.7 + rng() * 0.6),
          th: (i + rng() * 0.8) / opts.count, // coverage threshold for visibility
          flip: rng() < 0.5,
        });
      }
    }
    rescale(ratio) {
      for (const c of this.clouds) c.x *= ratio;
    }
    update(dt, wind) {
      const W = this.world.W;
      for (const c of this.clouds) {
        c.x += (c.speed + wind * 0.1 * this.opts.parallax) * dt;
        const cw = 300 * c.s;
        if (c.x > W + cw + 80) c.x = -cw - 80 - Math.random() * 120;
        else if (c.x < -cw - 200) c.x = W + cw;
      }
    }
    draw(ctx, coverage, shade) {
      const w = this.world;
      const shift = w.cam.x * this.opts.parallax;
      for (const c of this.clouds) {
        const vis = smoothstep(c.th, c.th + 0.14, coverage);
        if (vis <= 0.01) continue;
        const sp = this.sprites[c.shape];
        const dw = 300 * c.s;
        const dh = 130 * c.s;
        const x = c.x - shift;
        const y = w.horizonY * c.yf - dh * 0.5;
        if (x > w.W + 50 || x + dw < -50) continue;
        ctx.globalAlpha = vis * this.opts.alpha;
        if (c.flip) {
          ctx.save();
          ctx.translate(x + dw, y);
          ctx.scale(-1, 1);
          ctx.drawImage(sp[0], 0, 0, dw, dh);
          if (shade > 0.02) {
            ctx.globalAlpha = vis * this.opts.alpha * shade;
            ctx.drawImage(sp[1], 0, 0, dw, dh);
          }
          ctx.restore();
        } else {
          ctx.drawImage(sp[0], x, y, dw, dh);
          if (shade > 0.02) {
            ctx.globalAlpha = vis * this.opts.alpha * shade;
            ctx.drawImage(sp[1], x, y, dw, dh);
          }
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  /** Low, flat overcast deck that thickens with the weather's `overcast` param. */
  function drawOvercast(ctx, world, overcast, shade) {
    if (overcast < 0.02) return;
    const c = mix([200, 206, 214], [40, 44, 54], shade, [0, 0, 0]);
    const h = world.horizonY;
    const g = ctx.createLinearGradient(0, 0, 0, h * 0.95);
    g.addColorStop(0, rgba(c, 0.95 * overcast));
    g.addColorStop(0.55, rgba(c, 0.6 * overcast));
    g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-80, -80, world.W + 160, h + 80);
  }

  /* =============================================================== TERRAIN */
  class Terrain {
    constructor(world) {
      this.world = world;
      this.far = [];
      this.mid = [];
      this.snowLine = [];
      this.trees = [];
      this.step = 8;
      this._c = [0, 0, 0];
      this._c2 = [0, 0, 0];
    }

    /** Rebuild ridge profiles for the current world width (called on resize). */
    rebuild() {
      const w = this.world;
      const W = w.W;
      const step = this.step;
      const x0 = -160;
      const n = Math.ceil((W + 320) / step) + 1;
      this.x0 = x0;
      this.far.length = 0;
      this.mid.length = 0;
      this.snowLine.length = 0;
      const kx = W * 0.72;
      const kH = Math.min(175, w.horizonY * 0.62);
      this.kx = kx;
      for (let i = 0; i < n; i++) {
        const x = x0 + i * step;
        // distant ridge + Kilimanjaro-like flat-topped volcano
        let h = 26 + 18 * SV.fbm1(x * 0.006 + 3) + 8 * SV.noise1(x * 0.03);
        const dx = Math.abs(x - kx);
        let kili;
        if (dx < 70) kili = 1 - 0.06 * (dx / 70) * (dx / 70);
        else kili = Math.pow(Math.max(0, 1 - (dx - 70) / 330), 1.55) * 0.94;
        kili += 0.03 * SV.noise1(x * 0.08) * (kili > 0.05 ? 1 : 0);
        const maw = Math.pow(Math.max(0, 1 - Math.abs(x - (kx + 250)) / 95), 1.25) * 0.5;
        h = Math.max(h, kH * kili + 10, kH * maw + 14 * SV.noise1(x * 0.07));
        this.far.push(h);
        // snow line follows the summit, jagged
        this.snowLine.push(kH * (0.9 + 0.06 * SV.noise1(x * 0.09 + 11)));
        // mid hills
        const mh = 14 + 20 * Math.max(0, SV.fbm1(x * 0.0045 + 40)) + 5 * SV.noise1(x * 0.04 + 7);
        this.mid.push(mh);
      }
      // horizon tree-line (tiny acacia silhouettes)
      const rng = SV.rng.mulberry32(4242);
      this.trees.length = 0;
      const count = Math.round(W / 55);
      for (let i = 0; i < count; i++) {
        this.trees.push({ x: rng() * (W + 200) - 100, s: 0.5 + rng() * 0.8, bush: rng() < 0.4 });
      }
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const hy = w.horizonY;
      const step = this.step;
      const haze = P.skyHor;
      const wet = w.season.blend;

      /* far mountains (very slow parallax, heavy haze) */
      const farCol = mix(w.season.color(PAL.mountainFar.dry, PAL.mountainFar.wet, this._c), haze, 0.3 + P.fog * 0.45, this._c);
      const shiftF = w.cam.x * 0.08;
      ctx.fillStyle = rgb(farCol);
      ctx.beginPath();
      ctx.moveTo(this.x0 - shiftF, hy + 2);
      for (let i = 0; i < this.far.length; i++) ctx.lineTo(this.x0 + i * step - shiftF, hy - this.far[i]);
      ctx.lineTo(this.x0 + (this.far.length - 1) * step - shiftF, hy + 2);
      ctx.closePath();
      ctx.fill();

      /* Kilimanjaro snow cap: grows downhill with snowCover, thinner in the wet season */
      const snowAmt = clamp(0.55 + w.weather.snowCover * 0.9 - wet * 0.15, 0, 1.4);
      ctx.save();
      ctx.clip();
      ctx.fillStyle = rgba(mix([248, 250, 255], haze, 0.25 + P.fog * 0.3, this._c2), 0.92);
      ctx.beginPath();
      const i0 = Math.max(0, Math.floor((this.kx - 330 - this.x0) / step));
      const i1 = Math.min(this.far.length - 1, Math.ceil((this.kx + 380 - this.x0) / step));
      ctx.moveTo(this.x0 + i0 * step - shiftF, 0);
      for (let i = i0; i <= i1; i++) {
        const lineH = this.snowLine[i] * (1.06 - 0.32 * snowAmt);
        ctx.lineTo(this.x0 + i * step - shiftF, hy - lineH);
      }
      ctx.lineTo(this.x0 + i1 * step - shiftF, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      /* atmospheric haze band at the horizon */
      const hz = ctx.createLinearGradient(0, hy - 70, 0, hy + 6);
      hz.addColorStop(0, rgba(haze, 0));
      hz.addColorStop(1, rgba(haze, 0.55 + P.fog * 0.35));
      ctx.fillStyle = hz;
      ctx.fillRect(-80, hy - 70, w.W + 160, 78);

      /* mid hills */
      const midCol = mix(w.season.color(PAL.mountainMid.dry, PAL.mountainMid.wet, this._c), haze, 0.22 + P.fog * 0.4, this._c);
      const shiftM = w.cam.x * 0.18;
      ctx.fillStyle = rgb(midCol);
      ctx.beginPath();
      ctx.moveTo(this.x0 - shiftM, hy + 3);
      for (let i = 0; i < this.mid.length; i++) ctx.lineTo(this.x0 + i * step - shiftM, hy - this.mid[i]);
      ctx.lineTo(this.x0 + (this.mid.length - 1) * step - shiftM, hy + 3);
      ctx.closePath();
      ctx.fill();

      /* horizon tree-line silhouettes */
      const tc = mix(w.season.color(PAL.hillTrees.dry, PAL.hillTrees.wet, this._c), haze, 0.25 + P.fog * 0.4, this._c);
      const shiftT = w.cam.x * 0.28;
      ctx.fillStyle = rgb(tc);
      ctx.beginPath();
      for (const t of this.trees) {
        const x = t.x - shiftT;
        const s = t.s;
        if (t.bush) {
          ctx.moveTo(x + 9 * s, hy + 1);
          ctx.ellipse(x, hy + 1, 9 * s, 5 * s, 0, 0, Math.PI, true);
        } else {
          ctx.rect(x - 0.8 * s, hy - 12 * s, 1.6 * s, 13 * s);
          ctx.moveTo(x + 11 * s, hy - 12 * s);
          ctx.ellipse(x, hy - 12.5 * s, 11 * s, 3.4 * s, 0, 0, TAU);
        }
      }
      ctx.fill();
    }
  }

  /* ================================================================ GROUND */
  class Ground {
    constructor(world) {
      this.world = world;
      this.tex = null;
      this.snowTex = null;
      this.cracks = [];
      this.trail = [];
      this._c = [0, 0, 0];
      this._c2 = [0, 0, 0];
    }

    rebuild() {
      const w = this.world;
      const pxW = Math.min(2048, Math.max(256, Math.round(w.W * w.scale * Math.min(w.dpr, 1.5))));
      const pxH = Math.min(1024, Math.max(96, Math.round(w.groundH * w.scale * Math.min(w.dpr, 1.5))));
      this.tex = makeCanvas(pxW, pxH);
      const g = this.tex.getContext('2d');
      const rng = SV.rng.mulberry32(777);
      const n = Math.round((pxW * pxH) / 380);
      for (let i = 0; i < n; i++) {
        const v = rng();
        const y = Math.pow(v, 1.35) * pxH; // denser detail toward the horizon
        const depth = y / pxH;
        const x = rng() * pxW;
        const rx = (2 + rng() * 14) * (0.35 + depth * 1.3) * (pxW / 1400);
        const ry = rx * (0.18 + depth * 0.12);
        const light = rng() < 0.42;
        g.fillStyle = light ? 'rgba(255,240,200,' + (0.05 + rng() * 0.08) + ')' : 'rgba(54,36,18,' + (0.06 + rng() * 0.1) + ')';
        g.beginPath();
        g.ellipse(x, y, Math.max(0.6, rx), Math.max(0.4, ry), 0, 0, TAU);
        g.fill();
      }
      // snow cover texture: mostly solid with grass poking through
      this.snowTex = makeCanvas(Math.round(pxW / 2), Math.round(pxH / 2));
      const s = this.snowTex.getContext('2d');
      const sw = this.snowTex.width;
      const sh = this.snowTex.height;
      const sg = s.createLinearGradient(0, 0, 0, sh);
      sg.addColorStop(0, 'rgba(236,242,250,0.95)');
      sg.addColorStop(1, 'rgba(250,252,255,0.9)');
      s.fillStyle = sg;
      s.fillRect(0, 0, sw, sh);
      s.globalCompositeOperation = 'destination-out';
      const holes = Math.round((sw * sh) / 260);
      for (let i = 0; i < holes; i++) {
        const y = Math.pow(rng(), 1.2) * sh;
        const x = rng() * sw;
        const r = (1 + rng() * 6) * (0.4 + (y / sh) * 1.2) * (sw / 700);
        s.fillStyle = 'rgba(0,0,0,' + (0.3 + rng() * 0.6) + ')';
        s.beginPath();
        s.ellipse(x, y, r * 1.8, r * 0.5, 0, 0, TAU);
        s.fill();
      }
      s.globalCompositeOperation = 'source-over';
      // blue-ish shadow streaks for depth
      for (let i = 0; i < holes / 4; i++) {
        const y = rng() * sh;
        s.fillStyle = 'rgba(150,170,200,0.12)';
        s.beginPath();
        s.ellipse(rng() * sw, y, (8 + rng() * 30) * (sw / 700), 1.5 + (y / sh) * 3, 0, 0, TAU);
        s.fill();
      }

      // dry-season cracked earth around the waterhole + a game trail
      const r2 = SV.rng.mulberry32(99);
      this.cracks.length = 0;
      for (let i = 0; i < 26; i++) {
        const a = r2() * TAU;
        const d = 1.1 + r2() * 0.9;
        const pts = [Math.cos(a) * d, Math.sin(a) * d];
        let ca = a + (r2() - 0.5);
        let cx = pts[0];
        let cy = pts[1];
        for (let k = 0; k < 4; k++) {
          ca += (r2() - 0.5) * 1.2;
          cx += Math.cos(ca) * 0.18;
          cy += Math.sin(ca) * 0.18;
          pts.push(cx, cy);
        }
        this.cracks.push(pts);
      }
      this.trail.length = 0;
      for (let x = -200; x <= w.W + 200; x += 40) {
        this.trail.push(x, 0.64 + 0.05 * SV.noise1(x * 0.004 + 5) + 0.02 * SV.noise1(x * 0.02));
      }
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const hy = w.horizonY;
      const far = mix(w.season.color(PAL.groundFar.dry, PAL.groundFar.wet, this._c), P.skyHor, 0.18 + P.fog * 0.3, this._c);
      const near = w.season.color(PAL.groundNear.dry, PAL.groundNear.wet, this._c2);
      const g = ctx.createLinearGradient(0, hy, 0, w.H);
      g.addColorStop(0, rgb(far));
      g.addColorStop(1, rgb(near));
      ctx.fillStyle = g;
      ctx.fillRect(-80, hy, w.W + 160, w.H - hy + 80);

      // texture (slightly parallaxed with mid-depth factor)
      if (this.tex) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(this.tex, -40 - w.cam.x * w.par(0.6), hy, w.W + 80, w.groundH);
        ctx.globalAlpha = 1;
      }

      // game trail (lighter, trampled soil)
      const dryK = 1 - w.season.blend;
      const trailCol = w.season.color(PAL.trail.dry, PAL.trail.wet, this._c);
      ctx.strokeStyle = rgba(trailCol, 0.16 + 0.12 * dryK);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.lineWidth = pass === 0 ? 16 : 5;
        ctx.beginPath();
        for (let i = 0; i < this.trail.length; i += 2) {
          const z = this.trail[i + 1] + (pass === 1 ? 0.012 : 0);
          const x = w.sx(this.trail[i], z);
          const y = w.zToY(z);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // dry-season cracks around the waterhole
      if (dryK > 0.05) {
        const pond = w.pond;
        const cx = w.sx(pond.x, pond.z);
        const cy = w.zToY(pond.z);
        const rx = pond.rx;
        const ry = pond.ry;
        ctx.strokeStyle = rgba([86, 58, 32], 0.42 * dryK);
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const pts of this.cracks) {
          ctx.moveTo(cx + pts[0] * rx, cy + pts[1] * ry);
          for (let k = 2; k < pts.length; k += 2) ctx.lineTo(cx + pts[k] * rx, cy + pts[k + 1] * ry);
        }
        ctx.stroke();
      }

      // wet ground: darker + sky sheen
      const wet = w.weather.wetness;
      if (wet > 0.02) {
        ctx.fillStyle = rgba([34, 26, 18], wet * 0.26);
        ctx.fillRect(-80, hy, w.W + 160, w.H - hy + 80);
        const sh = ctx.createLinearGradient(0, hy, 0, hy + w.groundH * 0.5);
        sh.addColorStop(0, rgba(P.skyHor, wet * 0.28));
        sh.addColorStop(1, rgba(P.skyHor, 0));
        ctx.fillStyle = sh;
        ctx.fillRect(-80, hy, w.W + 160, w.groundH * 0.5);
      }

      // snow blanket
      const snow = w.weather.snowCover;
      if (snow > 0.01 && this.snowTex) {
        ctx.globalAlpha = Math.min(1, snow * 1.1);
        ctx.drawImage(this.snowTex, -40 - w.cam.x * w.par(0.6), hy - 1, w.W + 80, w.groundH + 2);
        ctx.globalAlpha = 1;
      }
    }
  }

  /* ============================================================= WATERHOLE */
  class Waterhole {
    constructor(world) {
      this.world = world;
      this.xf = 0.6; // fraction of world width
      this.z = 0.33;
      this.baseRx = 128;
      this.size = 0.8;
      this.time = 0;
      this._c = [0, 0, 0];
      this._c2 = [0, 0, 0];
    }
    get x() {
      return this.world.W * this.xf;
    }
    get cy() {
      return this.world.zToY(this.z);
    }
    get rx() {
      return this.baseRx * this.size * this.world.depthScale(this.z);
    }
    get ry() {
      return this.world.groundH * 0.062 * this.size;
    }
    update(dt) {
      this.time += dt;
      const w = this.world;
      // wet season & rain raise the level, dry season shrinks it
      const target = lerp(0.68, 1.08, w.season.blend) + w.weather.wetness * 0.2;
      this.size = damp(this.size, target, 0.35, dt);
    }
    /** Normalised elliptic distance (<1 inside) for a world-space point. */
    norm(x, y) {
      const dx = (x - this.x) / this.rx;
      const dy = (y - this.cy) / this.ry;
      return dx * dx + dy * dy;
    }
    containsScreen(sx, sy) {
      const x = sx + this.world.cam.x * this.world.par(this.z);
      return this.norm(x, sy) < 1;
    }
    /** World-x of the left shore at depth-y `y` (or null when that depth misses the pond). */
    shoreX(y) {
      const dy = (y - this.cy) / this.ry;
      if (dy <= -1 || dy >= 1) return null;
      return this.x - this.rx * Math.sqrt(1 - dy * dy);
    }
    /** 0..1 immersion depth (1 at the centre) for creatures wading through. */
    depthAt(x, y) {
      const n = this.norm(x, y);
      return n >= 1 ? 0 : 1 - n;
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const cx = w.sx(this.x, this.z);
      const cy = this.cy;
      const rx = this.rx;
      const ry = this.ry;
      const sb = w.season.blend;

      // wet mud rim
      ctx.fillStyle = rgb(w.season.color(PAL.mud.dry, PAL.mud.wet, this._c));
      ctx.beginPath();
      ctx.ellipse(cx, cy + ry * 0.12, rx * 1.12, ry * 1.38, 0, 0, TAU);
      ctx.fill();

      // water body: sky reflection → deep colour
      const deep = w.season.color(PAL.waterDeep.dry, PAL.waterDeep.wet, this._c);
      const shallow = mix(w.season.color(PAL.waterShallow.dry, PAL.waterShallow.wet, this._c2), P.skyHor, 0.45, this._c2);
      const g = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
      g.addColorStop(0, rgb(shallow));
      g.addColorStop(0.55, rgb(mix(shallow, deep, 0.6, this._c2)));
      g.addColorStop(1, rgb(deep));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
      ctx.fill();

      // shimmering reflection streaks
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
      ctx.clip();
      ctx.strokeStyle = rgba([255, 255, 255], 0.16 + P.sun * 0.14);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < 7; i++) {
        const yy = cy - ry * 0.6 + (i / 6) * ry * 1.3;
        const off = Math.sin(this.time * 0.8 + i * 1.7) * rx * 0.25;
        const len = rx * (0.18 + 0.12 * Math.sin(i * 2.3 + this.time * 0.5));
        ctx.moveTo(cx + off - len, yy);
        ctx.lineTo(cx + off + len, yy);
      }
      ctx.stroke();
      // sun glint
      if (P.sun > 0.05) {
        const gx = cx - rx * 0.35 + Math.sin(this.time * 0.6) * 4;
        const gg = ctx.createRadialGradient(gx, cy - ry * 0.2, 0, gx, cy - ry * 0.2, rx * 0.45);
        gg.addColorStop(0, rgba([255, 246, 220], 0.55 * P.sun));
        gg.addColorStop(1, rgba([255, 246, 220], 0));
        ctx.fillStyle = gg;
        ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
      }
      ctx.restore();

      // bright far-shore edge
      ctx.strokeStyle = rgba([255, 255, 255], 0.22);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();

      // reeds along the far shore (lush in the wet season)
      const reeds = 0.35 + sb * 0.65;
      ctx.strokeStyle = rgb(mix([150, 128, 70], [70, 118, 52], sb, this._c));
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      const sway = w.weather.windStrength * 3;
      for (let i = 0; i < 26; i++) {
        const a = Math.PI * (1.05 + 0.9 * (i / 25));
        const bx = cx + Math.cos(a) * rx * 1.02;
        const by = cy + Math.sin(a) * ry * 1.02;
        const h = (6 + (i * 37) % 9) * reeds * w.depthScale(this.z);
        const s = Math.sin(this.time * 2 + i) * (1 + sway);
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + s * 0.4, by - h * 0.6, bx + s, by - h);
      }
      ctx.stroke();
    }
  }

  /* =========================================================== PUDDLE FIELD */
  /** Secondary rain effect: pooled puddles that fill while it rains and evaporate afterwards. */
  class Puddle {
    constructor() {
      this.x = 0; this.z = 0; this.rx = 0; this.level = 0; this.threshold = 0; this.seed = 0;
    }
  }

  class PuddleField {
    constructor(world) {
      this.world = world;
      this.pool = new SV.ObjectPool(() => new Puddle(), { initial: 14, max: 18 });
      this.list = [];
      this.spawnAcc = 0;
    }
    get count() {
      return this.list.length;
    }
    rescale(ratio) {
      for (const p of this.list) p.x *= ratio;
    }
    update(dt) {
      const w = this.world;
      const wet = w.weather.wetness;
      const raining = w.weather.params.rain;
      const maxP = Math.round(6 + 8 * w.season.blend);
      // spawn new puddles while it is raining on already-wet ground
      if (raining > 0.15 && wet > 0.22 && this.list.length < maxP) {
        this.spawnAcc += dt * raining * 0.9;
        if (this.spawnAcc >= 1) {
          this.spawnAcc = 0;
          const p = this.pool.acquire();
          if (p) {
            let tries = 0;
            do {
              p.x = rand(30, w.W - 30);
              p.z = rand(0.12, 0.96);
              tries++;
            } while (tries < 8 && w.pond.norm(p.x, w.zToY(p.z)) < 2.4);
            p.rx = rand(14, 34);
            p.level = 0;
            p.threshold = rand(0.15, 0.55);
            p.seed = Math.random() * 100;
            this.list.push(p);
          }
        }
      }
      // fill / evaporate; release fully dried puddles back to the pool
      for (let i = this.list.length - 1; i >= 0; i--) {
        const p = this.list[i];
        const target = clamp((wet - p.threshold) / 0.35, 0, 1);
        const rate = target > p.level ? 0.35 : 0.06 + w.weather.params.sun * 0.08;
        p.level = SV.math.approach(p.level, target, rate * dt);
        if (p.level <= 0.001 && target === 0) {
          this.list.splice(i, 1);
          this.pool.release(p);
        }
      }
    }
    containsScreen(sx, sy) {
      const w = this.world;
      for (let i = 0; i < this.list.length; i++) {
        const p = this.list[i];
        if (p.level < 0.2) continue;
        const ds = w.depthScale(p.z);
        const rx = p.rx * ds * p.level;
        const ry = rx * 0.24;
        const dx = (sx - w.sx(p.x, p.z)) / rx;
        const dy = (sy - w.zToY(p.z)) / ry;
        if (dx * dx + dy * dy < 1) return true;
      }
      return false;
    }
    draw(ctx) {
      if (this.list.length === 0) return;
      const w = this.world;
      const P = w.weather.params;
      const refl = rgba(mix(P.skyMid, P.skyHor, 0.5, [0, 0, 0]), 0.85);
      for (const p of this.list) {
        if (p.level < 0.03) continue;
        const ds = w.depthScale(p.z);
        const rx = p.rx * ds * p.level;
        const ry = rx * 0.24;
        const x = w.sx(p.x, p.z);
        const y = w.zToY(p.z);
        ctx.globalAlpha = Math.min(1, p.level * 1.4);
        ctx.fillStyle = 'rgba(60,44,30,0.45)';
        ctx.beginPath();
        ctx.ellipse(x, y + ry * 0.15, rx * 1.12, ry * 1.25, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = refl;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(x - rx * 0.1, y - ry * 0.25, rx * 0.5, ry * 0.35, 0, Math.PI * 1.1, Math.PI * 1.7);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  SV.Sky = Sky;
  SV.CloudLayer = CloudLayer;
  SV.drawOvercast = drawOvercast;
  SV.Terrain = Terrain;
  SV.Ground = Ground;
  SV.Waterhole = Waterhole;
  SV.PuddleField = PuddleField;
})();
