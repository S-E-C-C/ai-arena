'use strict';
/* ------------------------------------------------------------------
 * background.js — multi-layer parallax scenery.
 *
 * Layers (back → front):  sky gradient + sun → clouds → far mountains →
 * near hills → horizon tree-line → ground plane (grass, dirt, water hole,
 * puddles, snow) → mid grass tufts → [entities: trees, animals, tornado]
 * → foreground tufts.  Far layers drift slowly at different speeds for a
 * subtle parallax; everything is procedural (no image assets).
 * ------------------------------------------------------------------ */

class Cloud {
  constructor() { this.puffs = []; this.x = 0; this.y = 0; this.scale = 1; this.speed = 1; }
  init(x, y, scale) {
    this.x = x; this.y = y; this.scale = scale;
    this.speed = Util.rand(0.6, 1.4);
    this.puffs.length = 0;
    const n = Util.randInt(5, 8);
    for (let i = 0; i < n; i++) {
      this.puffs.push({
        dx: Util.rand(-1, 1) * 1.4,
        dy: Util.rand(-0.35, 0.25),
        r: Util.rand(0.45, 0.9)
      });
    }
    this.width = 3.4;
  }
}

class Tree {
  constructor(xFrac, lane, size) {
    this.xFrac = xFrac; this.lane = lane; this.size = size;
    this.x = 0; this.y = 0; this.k = 1; this.h = 1;
    this.branchY = 0; this.perchX = 0; this.trunkX = 0;
    this.sortY = 0;
    this.phase = Util.rand(0, TAU);
    // canopy blobs (umbrella-shaped acacia)
    this.blobs = [];
    const n = 6;
    for (let i = 0; i < n; i++) {
      const t = (i / (n - 1)) * 2 - 1;
      this.blobs.push({ dx: t * 1.35 + Util.rand(-0.08, 0.08), dy: -Math.abs(t) * 0.22 + Util.rand(-0.05, 0.05), rx: 0.6 + Util.rand(-0.1, 0.1), ry: 0.3 + Util.rand(-0.04, 0.06) });
    }
  }

  layout(env) {
    this.x = this.xFrac * env.W;
    this.y = env.laneY(this.lane);
    this.k = env.laneScale(this.lane) * this.size * env.u;
    this.h = 3.0 * this.k;                         // trunk height in px
    this.trunkX = this.x;
    this.branchY = this.y - this.h * 0.7;           // where a leopard lies (just under the canopy)
    this.perchX = this.x + 0.35 * this.k;
    this.sortY = this.y;
  }

  draw(ctx, env, pal, snowCover, wind, time) {
    const k = this.k;
    const sway = Math.sin(time * 1.3 + this.phase) * 0.015 * (0.4 + wind);
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(k, k);
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath(); ctx.ellipse(0.3, 0.02, 1.5, 0.22, 0, 0, TAU); ctx.fill();
    // trunk
    ctx.strokeStyle = Util.rgba(pal.trunk);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = 0.26;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(0.05, -1.4, 0.12 + sway * 4, -2.3); ctx.stroke();
    ctx.lineWidth = 0.14;
    ctx.beginPath(); ctx.moveTo(0.1, -2.2); ctx.lineTo(-0.75 + sway * 3, -2.75); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0.12, -2.25); ctx.lineTo(0.95 + sway * 3, -2.7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0.12, -2.3); ctx.lineTo(0.25 + sway * 4, -2.95); ctx.stroke();
    // canopy
    ctx.translate(sway * 4, 0);
    for (let i = 0; i < this.blobs.length; i++) {
      const b = this.blobs[i];
      ctx.fillStyle = Util.rgba(pal.canopy);
      ctx.beginPath(); ctx.ellipse(b.dx + 0.1, -2.95 + b.dy, b.rx, b.ry, 0, 0, TAU); ctx.fill();
    }
    for (let i = 0; i < this.blobs.length; i++) {
      const b = this.blobs[i];
      ctx.fillStyle = Util.rgba(pal.canopyLight, 0.75);
      ctx.beginPath(); ctx.ellipse(b.dx + 0.1, -3.05 + b.dy, b.rx * 0.78, b.ry * 0.62, 0, 0, TAU); ctx.fill();
    }
    if (snowCover > 0.02) {
      ctx.fillStyle = 'rgba(255,255,255,' + (snowCover * 0.85) + ')';
      for (let i = 0; i < this.blobs.length; i++) {
        const b = this.blobs[i];
        ctx.beginPath(); ctx.ellipse(b.dx + 0.1, -3.12 + b.dy, b.rx * 0.8, b.ry * 0.42, 0, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
  }
}

class Background {
  constructor() {
    this.clouds = [];
    for (let i = 0; i < 11; i++) this.clouds.push(new Cloud());
    this.trees = [new Tree(0.17, 0.3, 1.25), new Tree(0.46, 0.68, 1.0), new Tree(0.8, 0.22, 1.35)];
    this.midTufts = []; this.frontTufts = [];
    this.puddles = [];
    for (let i = 0; i < 8; i++) {
      this.puddles.push({ xf: Util.rand(0.05, 0.95), lane: Util.rand(0.1, 0.95), rx: Util.rand(0.9, 2.0), ry: Util.rand(0.18, 0.32) });
    }
    this.dirtPatches = [];
    for (let i = 0; i < 9; i++) {
      this.dirtPatches.push({ xf: Util.rand(0, 1), lane: Util.rand(0, 1), rx: Util.rand(1.5, 3.5), ry: Util.rand(0.25, 0.5), a: Util.rand(0.25, 0.5) });
    }
    this.waterhole = { xFrac: 0.63, lane: 0.42, x: 0, y: 0, rx: 0, ry: 0, lane_y: 0 };
    this.scrollFar = 0; this.scrollNear = 0; this.scrollTrees = 0;
    this._c = [0, 0, 0]; this._c2 = [0, 0, 0];
    this.rippleAcc = 0;
    this.W = 0; this.H = 0;
  }

  layout(env) {
    const W = env.W, H = env.H;
    const fresh = this.W === 0;
    this.W = W; this.H = H;
    // clouds
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      if (fresh || c.x > W * 1.4) c.init(Util.rand(-0.1, 1.1) * W, Util.rand(0.05, 0.42) * env.horizon, Util.rand(0.5, 1.1) * env.u * 1.3);
      else c.scale = Util.rand(0.5, 1.1) * env.u * 1.3;
    }
    for (const t of this.trees) t.layout(env);
    // tufts
    this.midTufts.length = 0; this.frontTufts.length = 0;
    const midN = Math.max(40, Math.floor(W / 9));
    for (let i = 0; i < midN; i++) {
      this.midTufts.push({ xf: Util.rand(0, 1), lane: Util.rand(0, 1), h: Util.rand(0.35, 0.7), phase: Util.rand(0, TAU), lean: Util.rand(-0.2, 0.2) });
    }
    this.midTufts.sort((a, b) => a.lane - b.lane);
    const frontN = Math.max(24, Math.floor(W / 16));
    for (let i = 0; i < frontN; i++) {
      this.frontTufts.push({ xf: Util.rand(-0.02, 1.02), h: Util.rand(0.7, 1.3), phase: Util.rand(0, TAU), lean: Util.rand(-0.3, 0.3), yo: Util.rand(0, 0.6) });
    }
    this._layoutWater(env, 0);
  }

  _layoutWater(env, wetT) {
    const wh = this.waterhole;
    wh.x = wh.xFrac * env.W;
    wh.y = env.laneY(wh.lane);
    const k = env.laneScale(wh.lane) * env.u;
    wh.rx = Util.lerp(1.9, 3.6, wetT) * k;
    wh.ry = wh.rx * 0.27;
  }

  update(dt, env, weather) {
    const W = env.W;
    const wind = env.wind;
    const s = env.s;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.x += (6 + Math.abs(wind) * 70) * Math.sign(wind || 1) * c.speed * s * dt;
      const w = c.scale * c.width;
      if (c.x - w > W) { c.x = -w; c.y = Util.rand(0.05, 0.42) * env.horizon; }
      else if (c.x + w < 0) { c.x = W + w; c.y = Util.rand(0.05, 0.42) * env.horizon; }
    }
    this.scrollFar += 1.5 * s * dt;
    this.scrollNear += 3.5 * s * dt;
    this.scrollTrees += 6 * s * dt;
    this._layoutWater(env, env.season.t);

    // rain ripples on the water hole
    if (weather.cur.rain > 0.05) {
      this.rippleAcc += weather.cur.rain * 10 * dt;
      while (this.rippleAcc >= 1) {
        this.rippleAcc -= 1;
        const wh = this.waterhole;
        const a = Util.rand(0, TAU), r = Math.sqrt(Math.random());
        env.particles.emitRipple(wh.x + Math.cos(a) * wh.rx * r * 0.9, wh.y + Math.sin(a) * wh.ry * r * 0.9, s, Util.rand(5, 10));
      }
    }
  }

  /* ------------------------------- SKY ------------------------------- */
  drawSky(ctx, env, pal, weather) {
    const W = env.W, H = env.H, hz = env.horizon;
    const d = weather.cur.darkness, cold = weather.cur.cold;
    const c = this._c, c2 = this._c2;
    // storm colour mixes toward slate grey as darkness rises
    Util.mix(pal.skyTop, [70, 78, 96], d * 0.9, c);
    Util.mix(pal.skyHorizon, [135, 140, 150], d * 0.8, c2);
    if (cold > 0) { Util.mix(c, [190, 205, 220], cold * 0.5, c); Util.mix(c2, [220, 228, 236], cold * 0.5, c2); }
    const g = ctx.createLinearGradient(0, 0, 0, hz);
    g.addColorStop(0, Util.rgba(c));
    g.addColorStop(1, Util.rgba(c2));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, hz + 2);

    // sun: lower & larger in the dry season, higher & whiter in the wet
    const t = env.season.t;
    const sx = Util.lerp(0.78, 0.68, t) * W;
    const sy = Util.lerp(0.36, 0.2, t) * hz;
    const sr = Util.lerp(0.078, 0.055, t) * Math.min(W, H);
    const sunA = 1 - d * 0.95;
    if (sunA > 0.02) {
      const glow = ctx.createRadialGradient(sx, sy, sr * 0.4, sx, sy, sr * 4.5);
      glow.addColorStop(0, Util.rgba(pal.sun, 0.55 * sunA));
      glow.addColorStop(0.35, Util.rgba(pal.sun, 0.18 * sunA));
      glow.addColorStop(1, Util.rgba(pal.sun, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(sx - sr * 4.5, sy - sr * 4.5, sr * 9, sr * 9);
      ctx.fillStyle = Util.rgba(pal.sun, sunA);
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, TAU); ctx.fill();
    }

    // clouds: the number visible grows with cloud cover
    const cover = weather.cur.cloud;
    const n = this.clouds.length;
    Util.mix(pal.cloud, [96, 100, 112], d * 0.9, c);
    Util.mix(pal.cloudShade, [60, 64, 76], d * 0.9, c2);
    for (let i = 0; i < n; i++) {
      const a = Util.clamp(cover * (n + 2) - i, 0, 1);
      if (a <= 0.01) continue;
      const cl = this.clouds[i];
      const k = cl.scale;
      // shaded underside
      ctx.fillStyle = Util.rgba(c2, 0.85 * a);
      ctx.beginPath();
      for (let j = 0; j < cl.puffs.length; j++) {
        const p = cl.puffs[j];
        ctx.moveTo(cl.x + p.dx * k + p.r * k, cl.y + p.dy * k + k * 0.12);
        ctx.arc(cl.x + p.dx * k, cl.y + p.dy * k + k * 0.12, p.r * k, 0, TAU);
      }
      ctx.fill();
      ctx.fillStyle = Util.rgba(c, 0.92 * a);
      ctx.beginPath();
      for (let j = 0; j < cl.puffs.length; j++) {
        const p = cl.puffs[j];
        ctx.moveTo(cl.x + p.dx * k + p.r * k * 0.92, cl.y + p.dy * k - k * 0.04);
        ctx.arc(cl.x + p.dx * k, cl.y + p.dy * k - k * 0.04, p.r * k * 0.92, 0, TAU);
      }
      ctx.fill();
    }
  }

  /* --------------------------- FAR LAYERS --------------------------- */
  drawFar(ctx, env, pal, weather) {
    const W = env.W, H = env.H, hz = env.horizon;
    const d = weather.cur.darkness;
    const c = this._c;
    // far mountains
    Util.mix(pal.mountainFar, [90, 96, 110], d * 0.7, c);
    this._mountain(ctx, W, hz, H * 0.14, this.scrollFar, 0.0018, 11.3, Util.rgba(c, 0.85), 32);
    // haze band on the horizon
    const hg = ctx.createLinearGradient(0, hz - H * 0.12, 0, hz);
    Util.mix(pal.haze, [120, 124, 134], d * 0.8, c);
    hg.addColorStop(0, Util.rgba(c, 0));
    hg.addColorStop(1, Util.rgba(c, 0.55));
    ctx.fillStyle = hg;
    ctx.fillRect(0, hz - H * 0.12, W, H * 0.12 + 1);
    // near hills
    Util.mix(pal.mountainNear, [70, 76, 86], d * 0.7, c);
    this._mountain(ctx, W, hz, H * 0.07, this.scrollNear, 0.0032, 47.9, Util.rgba(c, 0.95), 24);
    // horizon tree-line silhouettes
    Util.mix(pal.treeline, [50, 56, 64], d * 0.7, c);
    ctx.fillStyle = Util.rgba(c, 0.8);
    const step = Math.max(26, W / 28);
    const off = this.scrollTrees % step;
    for (let x = -off - step; x < W + step; x += step) {
      const id = Math.floor((x + this.scrollTrees) / step);
      const h = Util.hash(id * 3.1);
      if (h < 0.35) continue;
      const tx = x + Util.hash(id * 7.7) * step * 0.6;
      const th = (0.012 + h * 0.02) * H;
      ctx.fillRect(tx - 0.6, hz - th, 1.2, th);
      ctx.beginPath(); ctx.ellipse(tx, hz - th, th * 0.9, th * 0.32, 0, 0, TAU); ctx.fill();
    }
  }

  _mountain(ctx, W, baseY, amp, scroll, freq, seed, color, step) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-2, baseY + 2);
    for (let x = -2; x <= W + step; x += step) {
      const n = Util.fnoise1((x + scroll) * freq + seed);
      ctx.lineTo(x, baseY - n * amp - amp * 0.05);
    }
    ctx.lineTo(W + step, baseY + 2);
    ctx.closePath();
    ctx.fill();
  }

  /* ----------------------------- GROUND ----------------------------- */
  drawGround(ctx, env, pal, weather) {
    const W = env.W, H = env.H, hz = env.horizon;
    const d = weather.cur.darkness, wet = weather.wetness, snow = weather.snowCover;
    const c = this._c, c2 = this._c2;
    Util.mix(pal.grassFar, [70, 80, 70], d * 0.6, c);
    Util.mix(pal.grassNear, [78, 90, 70], d * 0.6, c2);
    // wet ground is darker & more saturated
    Util.shade(c, 1 - wet * 0.22, c); Util.shade(c2, 1 - wet * 0.22, c2);
    const g = ctx.createLinearGradient(0, hz, 0, H);
    g.addColorStop(0, Util.rgba(c));
    g.addColorStop(1, Util.rgba(c2));
    ctx.fillStyle = g;
    ctx.fillRect(0, hz - 1, W, H - hz + 1);

    // dirt patches
    Util.mix(pal.groundDirt, [70, 66, 60], d * 0.6, c);
    Util.shade(c, 1 - wet * 0.3, c);
    for (let i = 0; i < this.dirtPatches.length; i++) {
      const p = this.dirtPatches[i];
      const k = env.laneScale(p.lane) * env.u;
      ctx.fillStyle = Util.rgba(c, p.a);
      ctx.beginPath(); ctx.ellipse(p.xf * W, env.laneY(p.lane), p.rx * k, p.ry * k, 0, 0, TAU); ctx.fill();
    }

    // snow cover
    if (snow > 0.01) {
      const sg = ctx.createLinearGradient(0, hz, 0, H);
      sg.addColorStop(0, 'rgba(245,248,255,' + (snow * 0.9) + ')');
      sg.addColorStop(1, 'rgba(235,240,250,' + (snow * 0.75) + ')');
      ctx.fillStyle = sg;
      ctx.fillRect(0, hz - 1, W, H - hz + 1);
    }

    // water hole (shrinks in the dry season)
    const wh = this.waterhole;
    Util.mix(pal.water, [60, 66, 78], d * 0.6, c);
    Util.mix(pal.groundDirt, [70, 66, 60], d * 0.6, c2);
    ctx.fillStyle = Util.rgba(Util.shade(c2, 0.85, c2), 0.75);
    ctx.beginPath(); ctx.ellipse(wh.x, wh.y + wh.ry * 0.15, wh.rx * 1.18, wh.ry * 1.35, 0, 0, TAU); ctx.fill();
    const wg = ctx.createLinearGradient(0, wh.y - wh.ry, 0, wh.y + wh.ry);
    wg.addColorStop(0, Util.rgba(Util.mix(c, pal.skyHorizon, 0.45 - d * 0.3, this._c2)));
    wg.addColorStop(1, Util.rgba(c));
    ctx.fillStyle = wg;
    ctx.beginPath(); ctx.ellipse(wh.x, wh.y, wh.rx, wh.ry, 0, 0, TAU); ctx.fill();
    // shimmer
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.35 * (1 - d)) + ')';
    ctx.lineWidth = Math.max(1, env.s);
    for (let i = 0; i < 3; i++) {
      const ph = env.time * 1.5 + i * 2.1;
      const lx = wh.x + Math.sin(ph) * wh.rx * 0.45;
      const ly = wh.y + Math.cos(ph * 0.7) * wh.ry * 0.5;
      ctx.beginPath(); ctx.moveTo(lx - wh.rx * 0.18, ly); ctx.lineTo(lx + wh.rx * 0.18, ly); ctx.stroke();
    }

    // puddles (rain accumulation)
    if (wet > 0.01) {
      Util.mix(pal.skyHorizon, [120, 126, 140], d * 0.7, c);
      for (let i = 0; i < this.puddles.length; i++) {
        const p = this.puddles[i];
        const k = env.laneScale(p.lane) * env.u;
        const a = Util.clamp(wet * 1.4 - i * 0.08, 0, 0.75);
        if (a <= 0) continue;
        const grow = Util.clamp(wet * 1.3, 0.3, 1);
        ctx.fillStyle = Util.rgba(c, a);
        ctx.beginPath(); ctx.ellipse(p.xf * W, env.laneY(p.lane), p.rx * k * grow, p.ry * k * grow, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,' + (a * 0.35) + ')';
        ctx.beginPath(); ctx.ellipse(p.xf * W - p.rx * k * 0.3 * grow, env.laneY(p.lane) - p.ry * k * 0.25 * grow, p.rx * k * 0.35 * grow, p.ry * k * 0.25 * grow, 0, 0, TAU); ctx.fill();
      }
    }

    // mid-ground grass tufts (sorted by lane so nearer tufts draw on top)
    this._tufts(ctx, env, pal, weather, this.midTufts, false);
  }

  _tufts(ctx, env, pal, weather, list, front) {
    const W = env.W, H = env.H;
    const d = weather.cur.darkness, snow = weather.snowCover;
    const c = this._c;
    Util.mix(pal.grassTuft, [60, 72, 60], d * 0.6, c);
    if (snow > 0) Util.mix(c, [220, 228, 236], snow * 0.6, c);
    ctx.strokeStyle = Util.rgba(c, front ? 0.95 : 0.8);
    ctx.lineCap = 'round';
    const wind = env.wind;
    const t = env.time;
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const tf = list[i];
      let x, y, k;
      if (front) { x = tf.xf * W; y = H + 2; k = env.u * 1.15; }
      else { x = tf.xf * W; y = env.laneY(tf.lane); k = env.laneScale(tf.lane) * env.u * 0.7; }
      const h = tf.h * k;
      // grass sway: wind bends the blade, gusts ripple through with a phase offset per tuft
      const sway = (Math.sin(t * 2.2 + tf.phase + x * 0.01) * 0.25 + wind * 0.9) * h * 0.45;
      for (let b = -1; b <= 1; b++) {
        const bx = x + b * k * 0.12;
        ctx.moveTo(bx, y);
        ctx.quadraticCurveTo(bx + sway * 0.3 + b * k * 0.1, y - h * 0.6, bx + sway + b * k * 0.22 + tf.lean * h, y - h * (1 - Math.abs(b) * 0.2));
      }
    }
    ctx.lineWidth = front ? Math.max(1.4, env.u * 0.06) : Math.max(1, env.u * 0.035);
    ctx.stroke();
  }

  drawForeground(ctx, env, pal, weather) {
    this._tufts(ctx, env, pal, weather, this.frontTufts, true);
  }
}
