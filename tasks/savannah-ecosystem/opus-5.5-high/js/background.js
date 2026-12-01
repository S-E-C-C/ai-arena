/* =====================================================================
 * background.js — parallax scenery: sky, sun, clouds, mountains, hills,
 * ground, waterhole, grass, foreground; plus AcaciaTree (depth-sorted
 * together with the animals so leopards can climb them).
 *
 * Parallax factors (relative to the slowly drifting camera):
 *   sky 0 · sun 0.04 · clouds 0.12 · far mountains 0.2 · near range 0.3
 *   far hills 0.42 · near hills 0.58 · ground/animals 1 · foreground 1.35
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;
  const U = SV.util;
  const TAU = U.TAU;

  class Background {
    constructor() {
      this.noise = U.makeNoise(1337);
      this.clouds = [];
      const rng = U.makeRng(42);
      for (let i = 0; i < 11; i++) {
        const puffs = [];
        const n = 6 + Math.floor(rng() * 4);
        for (let k = 0; k < n; k++) {
          const t = k / (n - 1);
          puffs.push({
            dx: (t - 0.5) * 2 * (0.9 + rng() * 0.2),
            dy: -Math.sin(t * Math.PI) * (0.25 + rng() * 0.25) + rng() * 0.08,
            r: 0.28 + Math.sin(t * Math.PI) * 0.3 + rng() * 0.12,
          });
        }
        this.clouds.push({
          fx: rng(), x: 0, fy: 0.04 + rng() * 0.24, size: 0.6 + rng() * 0.7,
          speed: 0.5 + rng(), rank: (i + rng() * 0.6) / 11, vis: 0, puffs,
        });
      }
      this.birds = { x: 0.2, y: 0.18, vis: 1, t: 0, n: 7 };
      this.giraffes = [{ fx: 0.15, speed: 1, ph: 0 }, { fx: 0.22, speed: 1, ph: 1.4 }, { fx: 0.7, speed: 0.9, ph: 2.2 }];
      this.W = 0; this.H = 0;
      this.vignette = null;
    }

    resize(world, ctx) {
      const W = world.W, H = world.H, hy = world.horizonY;
      this.W = W; this.H = H;
      const nz = this.noise;
      const step = Math.max(4, W / 180);
      const M = 80;
      const n = Math.ceil((W + 2 * M) / step) + 1;
      this.step = step; this.M = M;
      this.mtnFar = new Float32Array(n);
      this.mtnNear = new Float32Array(n);
      this.hillFar = new Float32Array(n);
      this.hillNear = new Float32Array(n);
      let peakTop = hy;
      for (let i = 0; i < n; i++) {
        const x = -M + i * step;
        const nx = x / W;
        // broad flat-topped volcanic massif + secondary peak
        const g1 = Math.exp(-Math.pow((nx - 0.27) / 0.12, 2));
        const g2 = Math.exp(-Math.pow((nx - 0.78) / 0.07, 2));
        const massif = Math.min(1, g1 * 1.25) * 0.19 + g2 * 0.075;
        const y = hy - H * (0.045 + 0.06 * U.fbm(nz, nx * 6, 4) + massif);
        this.mtnFar[i] = y;
        if (y < peakTop) peakTop = y;
        this.mtnNear[i] = hy - H * (0.02 + 0.07 * Math.pow(U.fbm(nz, nx * 8 + 40, 4), 1.6));
        this.hillFar[i] = hy - H * (0.008 + 0.03 * U.fbm(nz, nx * 5 + 90, 3));
        this.hillNear[i] = hy + H * 0.004 - H * (0.022 * U.fbm(nz, nx * 9 + 170, 3));
      }
      this.peakTop = peakTop;
      this.peakH = hy - peakTop;

      const rng = U.makeRng(7);
      // tiny acacia silhouettes on the near hills
      this.hillTrees = [];
      const nt = Math.max(4, Math.floor(W / 85));
      for (let i = 0; i < nt; i++) this.hillTrees.push({ x: rng() * (W + 2 * M) - M, s: 0.6 + rng() * 0.6 });

      // ground grass tufts (sorted back → front)
      this.tufts = [];
      const groundH = world.H - hy;
      const nTuft = U.clamp(Math.floor(W * groundH / 2300), 50, 280);
      for (let i = 0; i < nTuft; i++) {
        const fy = Math.pow(rng(), 0.75);
        this.tufts.push({
          x: rng() * (W + 2 * M) - M, y: hy + 3 + fy * (groundH - 3), depth: fy,
          n: 3 + Math.floor(rng() * 3), h: 0.6 + rng() * 0.6, lean: (rng() - 0.5) * 0.8,
          ph: rng() * TAU, flower: rng() < 0.35 ? 1 + Math.floor(rng() * 3) : 0,
        });
      }
      this.tufts.sort((a, b) => a.y - b.y);
      // dirt / vegetation patches
      this.patches = [];
      for (let i = 0; i < 12; i++) {
        const fy = rng();
        this.patches.push({ x: rng() * W, y: hy + 6 + fy * (groundH * 0.75), rx: (30 + rng() * 90) * (0.5 + fy), a: 0.15 + rng() * 0.2 });
      }
      // foreground blades (mostly framing the left & right edges)
      this.fg = [];
      const nFg = U.clamp(Math.floor(W / 6), 40, 260);
      for (let i = 0; i < nFg; i++) {
        let fx = rng();
        if (rng() < 0.7) fx = fx < 0.5 ? fx * 0.36 : 1 - (1 - fx) * 0.36;
        const edge = Math.min(fx, 1 - fx);
        this.fg.push({ x: fx * (W + 80) - 40, h: (0.45 + rng() * 0.55) * (edge < 0.14 ? 1 : 0.45), lean: (rng() - 0.3) * 0.6, ph: rng() * TAU, seed: rng() < 0.3 });
      }
      for (const c of this.clouds) c.x = c.fx * (W + 400) - 200;
      // cached vignette gradient
      if (ctx) {
        const g = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.max(W, H) * 0.78);
        g.addColorStop(0, 'rgba(20,10,0,0)');
        g.addColorStop(1, 'rgba(25,12,0,0.38)');
        this.vignette = g;
      }
    }

    update(dt, world, wm) {
      const W = world.W;
      const wind = wm.mix.wind;
      for (const c of this.clouds) {
        c.x += (c.speed * 6 + wind * 40) * world.hScale * dt;
        const span = c.size * 160 * world.unit * 1.6;
        if (c.x - span > W + 60) c.x = -span - 60;
        const vt = U.clamp((wm.mix.cloud - c.rank) / 0.14, 0, 1);
        c.vis = U.damp(c.vis, vt, 1.2, dt);
      }
      const b = this.birds;
      b.t += dt;
      b.x += dt * 0.022;
      if (b.x > 1.25) { b.x = -0.25; b.y = U.rand(0.1, 0.26); }
      const w = wm.w;
      const birdTarget = U.clamp(w.sunny + w.rain * 0.5 + w.snow * 0.2, 0, 1);
      b.vis = U.damp(b.vis, birdTarget, 1.5, dt);
      for (const g of this.giraffes) {
        g.fx += dt * 0.004 * g.speed;
        g.ph += dt * 2.2 * g.speed;
        if (g.fx > 1.08) g.fx = -0.08;
      }
    }

    /* ---------------- screen-space layers (parallax) ---------------- */
    drawSky(ctx, world, pal, wm) {
      const W = world.W, hy = world.horizonY, cam = world.camX;
      const g = ctx.createLinearGradient(0, 0, 0, hy);
      g.addColorStop(0, pal.s.skyTop);
      g.addColorStop(0.55, pal.s.skyMid);
      g.addColorStop(1, pal.s.skyLow);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, hy + 4);

      // sun
      const vis = wm.mix.sunVis;
      if (vis > 0.02) {
        const sx = W * 0.8 + cam * 0.04, sy = world.H * 0.13;
        const r = Math.max(8, Math.min(W, world.H) * 0.045);
        const gl = ctx.createRadialGradient(sx, sy, r * 0.5, sx, sy, r * 7);
        gl.addColorStop(0, 'rgba(255,240,190,' + (0.55 * vis).toFixed(3) + ')');
        gl.addColorStop(0.3, 'rgba(255,220,150,' + (0.16 * vis).toFixed(3) + ')');
        gl.addColorStop(1, 'rgba(255,220,150,0)');
        ctx.fillStyle = gl;
        ctx.fillRect(sx - r * 7, sy - r * 7, r * 14, r * 14);
        // god rays
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(sx, sy);
        ctx.rotate(world.time * 0.03);
        ctx.fillStyle = 'rgba(255,235,180,' + (0.045 * vis).toFixed(3) + ')';
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * TAU;
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, r * (9 + (i % 3) * 3), a, a + 0.09);
        }
        ctx.fill();
        ctx.restore();
        ctx.globalAlpha = vis;
        ctx.fillStyle = pal.s.sun;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // overcast band
      const oa = wm.mix.overcastAmt;
      if (oa > 0.01) {
        const oc = wm.mix.overcast;
        const og = ctx.createLinearGradient(0, 0, 0, hy * 0.95);
        og.addColorStop(0, U.rgbStr([oc[0] * 0.7, oc[1] * 0.7, oc[2] * 0.72], 0.75 * oa));
        og.addColorStop(1, U.rgbStr(oc, 0));
        ctx.fillStyle = og;
        ctx.fillRect(0, 0, W, hy);
      }

      this._drawBirds(ctx, world);
      this._drawClouds(ctx, world, wm);
    }

    _drawClouds(ctx, world, wm) {
      const oc = wm.mix.overcast, amt = wm.mix.overcastAmt, dark = wm.mix.dark;
      if (!this._cl) {
        this._cl = [[[0, 0, 0], 0, 0.18, 1], [[0, 0, 0], 0, 0, 0.92], [[0, 0, 0], -0.06, -0.12, 0.55]];
      }
      const layers = this._cl;
      const shade = layers[0][0], base = layers[1][0], hi = layers[2][0];
      base[0] = U.lerp(255, oc[0] * 0.8, amt); base[1] = U.lerp(255, oc[1] * 0.8, amt); base[2] = U.lerp(255, oc[2] * 0.82, amt);
      shade[0] = base[0] * 0.78; shade[1] = base[1] * 0.8; shade[2] = base[2] * 0.86;
      hi[0] = Math.min(255, base[0] + 30); hi[1] = Math.min(255, base[1] + 28); hi[2] = Math.min(255, base[2] + 22);
      const ox = world.camX * 0.12;
      const sBase = 160 * world.unit;
      for (const c of this.clouds) {
        if (c.vis < 0.01) continue;
        const S = c.size * sBase * (1 + 0.45 * dark);
        const cx = c.x + ox, cy = c.fy * world.H;
        for (let l = 0; l < 3; l++) {
          const L = layers[l];
          ctx.fillStyle = U.rgbStr(L[0], c.vis * 0.92);
          ctx.beginPath();
          for (const p of c.puffs) {
            const px = cx + (p.dx + L[1]) * S * 0.5, py = cy + (p.dy + L[2]) * S * 0.5, r = p.r * S * 0.5 * L[3];
            ctx.moveTo(px + r, py);
            ctx.arc(px, py, r, 0, TAU);
          }
          ctx.fill();
        }
      }
    }

    _drawBirds(ctx, world) {
      const b = this.birds;
      if (b.vis < 0.02) return;
      const W = world.W, H = world.H;
      const s = Math.max(2.5, 5 * world.unit);
      ctx.strokeStyle = 'rgba(40,30,30,' + (0.7 * b.vis).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1, world.unit);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < b.n; i++) {
        const row = Math.ceil(i / 2), side = i % 2 ? 1 : -1;
        const x = b.x * W - row * s * 2.6 + world.camX * 0.1;
        const y = b.y * H + side * row * s * 1.6 + Math.sin(b.t * 0.7 + i) * s * 0.4;
        const f = Math.sin(b.t * 7 + i * 0.8);
        ctx.moveTo(x - s, y - f * s * 0.6);
        ctx.quadraticCurveTo(x - s * 0.45, y - s * 0.5, x, y);
        ctx.quadraticCurveTo(x + s * 0.45, y - s * 0.5, x + s, y - f * s * 0.6);
      }
      ctx.stroke();
    }

    _ridge(ctx, arr, ox, bottom) {
      const step = this.step, M = this.M;
      ctx.beginPath();
      ctx.moveTo(-M + ox, bottom);
      for (let i = 0; i < arr.length; i++) ctx.lineTo(-M + i * step + ox, arr[i]);
      ctx.lineTo(-M + (arr.length - 1) * step + ox, bottom);
      ctx.closePath();
    }

    drawFar(ctx, world, pal, snowCover) {
      const hy = world.horizonY, cam = world.camX, H = world.H, W = world.W;
      // far massif with snow cap
      this._ridge(ctx, this.mtnFar, cam * 0.2, hy + 2);
      ctx.fillStyle = pal.s.mtnFar;
      ctx.fill();
      ctx.save();
      ctx.clip();
      const capY = this.peakTop + this.peakH * (0.16 + 0.3 * snowCover);
      const cg = ctx.createLinearGradient(0, capY - this.peakH * 0.12, 0, capY + this.peakH * 0.06);
      cg.addColorStop(0, pal.s.snowCap);
      cg.addColorStop(1, U.rgbStr(pal.c.snowCap, 0));
      ctx.fillStyle = cg;
      ctx.fillRect(0, 0, W, capY + this.peakH * 0.06);
      // sun-side shading streaks on the massif
      ctx.fillStyle = 'rgba(40,30,60,0.10)';
      ctx.fillRect(0, hy - this.peakH * 0.55, W, this.peakH * 0.55);
      ctx.restore();
      // haze
      const hz = ctx.createLinearGradient(0, hy - H * 0.22, 0, hy);
      hz.addColorStop(0, U.rgbStr(pal.c.skyLow, 0));
      hz.addColorStop(1, U.rgbStr(pal.c.skyLow, 0.55));
      ctx.fillStyle = hz;
      ctx.fillRect(0, hy - H * 0.22, W, H * 0.22 + 2);

      this._ridge(ctx, this.mtnNear, cam * 0.3, hy + 2);
      ctx.fillStyle = pal.s.mtnNear;
      ctx.fill();
      const hz2 = ctx.createLinearGradient(0, hy - H * 0.08, 0, hy);
      hz2.addColorStop(0, U.rgbStr(pal.c.skyLow, 0));
      hz2.addColorStop(1, U.rgbStr(pal.c.skyLow, 0.4));
      ctx.fillStyle = hz2;
      ctx.fillRect(0, hy - H * 0.08, W, H * 0.08 + 2);

      this._ridge(ctx, this.hillFar, cam * 0.42, hy + 3);
      ctx.fillStyle = pal.s.hillFar;
      ctx.fill();

      // giraffes strolling on the far plain
      this._drawGiraffes(ctx, world, pal, cam * 0.5);

      this._ridge(ctx, this.hillNear, cam * 0.58, hy + 4);
      ctx.fillStyle = pal.s.hillNear;
      ctx.fill();
      // tiny acacias on the near hills
      const ox = cam * 0.58;
      ctx.fillStyle = pal.s.hillTree;
      ctx.strokeStyle = pal.s.hillTree;
      ctx.lineWidth = Math.max(1, world.unit * 1.1);
      const ts = Math.max(3, 8 * world.unit);
      ctx.beginPath();
      for (const t of this.hillTrees) {
        const i = U.clamp(Math.round((t.x + this.M) / this.step), 0, this.hillNear.length - 1);
        const x = t.x + ox, y = this.hillNear[i] + 1, s = ts * t.s;
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - s * 1.1);
        ctx.moveTo(x + s * 1.3, y - s * 1.15);
        ctx.ellipse(x, y - s * 1.15, s * 1.3, s * 0.32, 0, 0, TAU);
      }
      ctx.stroke();
      ctx.fill();
    }

    _drawGiraffes(ctx, world, pal, ox) {
      const hy = world.horizonY;
      const s = Math.max(1.2, world.unit * 3.2);
      ctx.strokeStyle = pal.s.hillTree;
      ctx.fillStyle = pal.s.hillTree;
      ctx.lineCap = 'round';
      for (const g of this.giraffes) {
        const x = g.fx * world.W + ox;
        const i = U.clamp(Math.round((x + this.M) / this.step), 0, this.hillFar.length - 1);
        const y = Math.min(this.hillFar[i] + s * 2, hy) + s * 0.5;
        ctx.lineWidth = Math.max(0.8, s * 0.5);
        ctx.beginPath();
        const sw = Math.sin(g.ph) * s * 0.9;
        ctx.moveTo(x - s * 1.6, y - s * 3.6); ctx.lineTo(x - s * 1.6 + sw, y);
        ctx.moveTo(x - s * 1.2, y - s * 3.6); ctx.lineTo(x - s * 1.2 - sw, y);
        ctx.moveTo(x + s * 1.2, y - s * 3.8); ctx.lineTo(x + s * 1.2 - sw, y);
        ctx.moveTo(x + s * 1.6, y - s * 3.8); ctx.lineTo(x + s * 1.6 + sw, y);
        // neck
        ctx.moveTo(x + s * 1.6, y - s * 4.6);
        ctx.lineTo(x + s * 3.2, y - s * 8.6 + Math.sin(g.ph * 0.5) * s * 0.3);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(x, y - s * 4.2, s * 2.2, s * 0.9, -0.12, 0, TAU);
        ctx.ellipse(x + s * 3.6, y - s * 8.7, s * 0.8, s * 0.4, 0.4, 0, TAU);
        ctx.fill();
      }
    }

    /* ---------------- world-space layers ---------------- */
    drawGround(ctx, world, pal) {
      const hy = world.horizonY, P = world.pad + 40;
      const g = ctx.createLinearGradient(0, hy, 0, world.H);
      g.addColorStop(0, pal.s.groundTop);
      g.addColorStop(1, pal.s.groundBot);
      ctx.fillStyle = g;
      ctx.fillRect(-P, hy, world.W + 2 * P, world.H - hy + 2);
      // patches
      ctx.fillStyle = pal.s.patch;
      for (const p of this.patches) {
        ctx.globalAlpha = p.a;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.rx * world.unit, p.rx * world.unit * 0.16, 0, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // soft horizon haze line
      const hz = ctx.createLinearGradient(0, hy - 2, 0, hy + world.H * 0.05);
      hz.addColorStop(0, U.rgbStr(pal.c.skyLow, 0.5));
      hz.addColorStop(1, U.rgbStr(pal.c.skyLow, 0));
      ctx.fillStyle = hz;
      ctx.fillRect(-P, hy - 2, world.W + 2 * P, world.H * 0.05 + 2);
    }

    drawPond(ctx, world, pal, snowCover) {
      const p = world.pond;
      const t = world.time;
      // muddy shore
      ctx.fillStyle = pal.s.mud;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + p.ry * 0.1, p.rx * 1.14, p.ry * 1.3, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
      // water body
      const g = ctx.createLinearGradient(0, p.y - p.ry, 0, p.y + p.ry);
      g.addColorStop(0, pal.s.water);
      g.addColorStop(1, pal.s.reflect);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, TAU);
      ctx.fill();
      // shimmering highlights
      ctx.strokeStyle = pal.s.waterHi;
      ctx.lineWidth = Math.max(1, world.unit * 1.2);
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const yy = p.y - p.ry * 0.5 + i * p.ry * 0.25;
        const w = p.rx * (0.35 - Math.abs(i - 2) * 0.07);
        const xx = p.x + Math.sin(t * 0.6 + i * 1.7) * p.rx * 0.25;
        ctx.moveTo(xx - w * 0.5, yy);
        ctx.lineTo(xx + w * 0.5, yy);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (snowCover > 0.3) { // icy skin
        ctx.fillStyle = 'rgba(225,238,248,' + ((snowCover - 0.3) * 0.7).toFixed(3) + ')';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.rx * 0.97, p.ry * 0.95, 0, 0, TAU);
        ctx.fill();
      }
      // reeds on the far rim
      ctx.strokeStyle = pal.s.grassA;
      ctx.lineWidth = Math.max(1, world.unit * 1.2);
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = Math.PI + 0.25 + i * 0.32;
        const bx = p.x + Math.cos(a) * p.rx * 1.02, by = p.y + Math.sin(a) * p.ry * 1.02;
        const h = (10 + (i % 3) * 5) * world.unit;
        const sw = Math.sin(t * 1.5 + i) * 2 * world.unit * (1 + world.wind * 2);
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx, by - h * 0.6, bx + sw, by - h);
      }
      ctx.stroke();
    }

    drawGrass(ctx, world, pal, seasonBlend, snowCover) {
      const t = world.time, u = world.unit, wind = world.wind;
      const hk = U.lerp(0.8, 1.3, seasonBlend) * (1 - snowCover * 0.35);
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass ? pal.s.grassB : pal.s.grassA;
        ctx.lineWidth = Math.max(1, u * 1.3);
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < this.tufts.length; i++) {
          const tf = this.tufts[i];
          const dk = 0.35 + tf.depth * 0.95;
          const h = tf.h * 16 * u * dk * hk;
          const sway = Math.sin(t * 2.1 + tf.x * 0.013 + tf.ph) * (1.5 + wind * 7) * u * dk;
          const gap = 2.2 * u * dk;
          for (let j = pass; j < tf.n; j += 2) {
            const bx = tf.x + (j - tf.n / 2) * gap;
            const lean = (tf.lean + (j - tf.n / 2) * 0.35) * h * 0.5 + wind * h * 0.25;
            ctx.moveTo(bx, tf.y);
            ctx.quadraticCurveTo(bx + lean * 0.3, tf.y - h * 0.55, bx + lean + sway, tf.y - h);
          }
        }
        ctx.stroke();
      }
      // wildflowers in the wet season
      if (seasonBlend > 0.05) {
        const cols = ['#fff6d8', '#ffd34d', '#e87fb5'];
        for (let c = 1; c <= 3; c++) {
          ctx.fillStyle = cols[c - 1];
          ctx.globalAlpha = seasonBlend * (1 - snowCover);
          ctx.beginPath();
          for (let i = 0; i < this.tufts.length; i++) {
            const tf = this.tufts[i];
            if (tf.flower !== c) continue;
            const dk = 0.35 + tf.depth * 0.95;
            const r = Math.max(0.8, 1.5 * u * dk);
            const x = tf.x + tf.lean * 4 * u, y = tf.y - tf.h * 9 * u * dk;
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, TAU);
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }

    /** Foreground blades — drawn after the world layer, parallax 1.35. */
    drawForeground(ctx, world, pal, seasonBlend) {
      const H = world.H, u = world.unit, t = world.time, wind = world.wind;
      const ox = world.camX * 1.35;
      const maxH = (H - world.playBottom) + 34 * u;
      ctx.strokeStyle = pal.s.grassFg;
      ctx.lineWidth = Math.max(1.2, 2.2 * u);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const b of this.fg) {
        const h = b.h * maxH;
        const x = b.x + ox;
        const sway = Math.sin(t * 1.7 + b.ph) * (2 + wind * 9) * u + wind * 6 * u;
        ctx.moveTo(x, H + 2);
        ctx.quadraticCurveTo(x + b.lean * h * 0.2, H - h * 0.6, x + b.lean * h * 0.5 + sway, H - h);
      }
      ctx.stroke();
      // seed heads (dry season)
      const dry = 1 - seasonBlend;
      if (dry > 0.05) {
        ctx.fillStyle = pal.s.grassB;
        ctx.globalAlpha = dry;
        ctx.beginPath();
        for (const b of this.fg) {
          if (!b.seed) continue;
          const h = b.h * maxH;
          const sway = Math.sin(t * 1.7 + b.ph) * (2 + wind * 9) * u + wind * 6 * u;
          const x = b.x + ox + b.lean * h * 0.5 + sway, y = H - h;
          ctx.moveTo(x + 1.6 * u, y);
          ctx.ellipse(x, y, Math.max(1, 1.6 * u), Math.max(2, 4.5 * u), b.lean * 0.5, 0, TAU);
        }
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    drawVignette(ctx, world) {
      if (!this.vignette) return;
      ctx.fillStyle = this.vignette;
      ctx.fillRect(0, 0, world.W, world.H);
    }
  }

  /* =====================================================================
   * AcaciaTree — umbrella thorn tree; leopards climb and drape on the limb.
   * Local units: trunk base at (0,0); perch limb at height PERCH_H.
   * ===================================================================== */
  class AcaciaTree {
    constructor(fx, d, size, seed) {
      this.kind = 'tree';
      this.fx = fx; this.d = d; this.size = size;
      this.x = 0; this.y = 0; this.scale = 1;
      this.PERCH_H = 70;   // limb height (local units)
      this.PERCH_X = 22;   // where a draped leopard rests along the limb
      this.occupant = null;
      this.seed = seed;
      const rng = U.makeRng(seed);
      this.puffs = [];
      for (let i = 0; i < 26; i++) {
        const t = rng();
        this.puffs.push({
          dx: (t - 0.5) * 150 + 4, dy: -114 - rng() * 10 + Math.abs(t - 0.5) * 12,
          r: 9 + rng() * 10, rank: rng(),
        });
      }
    }
    get sortY() { return this.y; }
    place(world) {
      this.x = this.fx * world.W;
      this.y = world.groundYAt(this.d);
      this.scale = world.unit * world.depthScale(this.d) * this.size;
    }
    draw(ctx, pal, world, env, snowCover) {
      const s = this.scale;
      const sway = Math.sin(world.time * 1.1 + this.seed) * world.wind * 3;
      ctx.save();
      ctx.translate(this.x, this.y);
      // canopy shadow on the ground
      ctx.fillStyle = pal.s.shadow;
      ctx.beginPath();
      ctx.ellipse(12 * s, 2 * s, 78 * s, 9 * s, 0, 0, TAU);
      ctx.fill();
      ctx.scale(s, s);
      // trunk + forks
      ctx.strokeStyle = pal.s.trunk;
      ctx.fillStyle = pal.s.trunk;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.quadraticCurveTo(-3, -30, -2, -58);
      ctx.lineTo(4, -58);
      ctx.quadraticCurveTo(4, -30, 7, 0);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.moveTo(0, -56); ctx.quadraticCurveTo(-18, -80, -36 + sway, -106);
      ctx.moveTo(1, -56); ctx.quadraticCurveTo(22, -86, 42 + sway, -110);
      ctx.moveTo(1, -58); ctx.lineTo(6 + sway, -116);
      ctx.stroke();
      // perch limb (leopards lie here)
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(1, -62);
      ctx.quadraticCurveTo(22, -70, 48, -74);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-30 + sway, -100); ctx.lineTo(-56 + sway, -110);
      ctx.moveTo(34 + sway, -104); ctx.lineTo(60 + sway, -112);
      ctx.stroke();

      // canopy: dense in wet season, sparse in dry season
      const density = U.lerp(0.55, 1, env.wet);
      ctx.fillStyle = pal.s.canopyDark;
      ctx.beginPath();
      ctx.ellipse(4 + sway, -108, 76, 10, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = pal.s.canopy;
      ctx.beginPath();
      for (const p of this.puffs) {
        if (p.rank > density) continue;
        ctx.moveTo(p.dx + sway + p.r, p.dy);
        ctx.ellipse(p.dx + sway, p.dy, p.r * 1.25, p.r * 0.62, 0, 0, TAU);
      }
      ctx.fill();
      ctx.fillStyle = pal.s.canopyHi;
      ctx.beginPath();
      for (const p of this.puffs) {
        if (p.rank > density * 0.8) continue;
        ctx.moveTo(p.dx + sway - 3 + p.r * 0.7, p.dy - 4);
        ctx.ellipse(p.dx + sway - 3, p.dy - 4, p.r * 0.85, p.r * 0.36, 0, 0, TAU);
      }
      ctx.fill();
      if (snowCover > 0.05) {
        ctx.fillStyle = 'rgba(248,251,255,' + (snowCover * 0.85).toFixed(3) + ')';
        ctx.beginPath();
        for (const p of this.puffs) {
          if (p.rank > density * 0.7) continue;
          ctx.moveTo(p.dx + sway + p.r * 0.8, p.dy - 6);
          ctx.ellipse(p.dx + sway, p.dy - 6, p.r * 0.8, p.r * 0.25, 0, 0, TAU);
        }
        ctx.fill();
      }
      ctx.restore();
    }
  }

  SV.Background = Background;
  SV.AcaciaTree = AcaciaTree;
})();
