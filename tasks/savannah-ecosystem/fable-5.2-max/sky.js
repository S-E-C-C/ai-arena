/**
 * sky.js — everything above the horizon: gradient sky, sun, drifting clouds,
 * rainbow after rain and a flock of birds.
 */
(function (S) {
  'use strict';
  const { TAU, clamp01, lerp, smoothstep, seededRandom, mixRGB, css, cssA, rand, chance, damp } = S.utils;

  const STORM_LIGHT = [92, 98, 116];
  const STORM_SHADE = [38, 42, 60];
  const WHITE = [255, 255, 255];
  const RAINBOW = ['#ff5a5a', '#ff9d3c', '#ffe14a', '#6fd66a', '#4ab8f0', '#6d7cf0', '#a86be0'];

  /** Pre-computes one cloud silhouette (a row of overlapping discs on a flat base). */
  function makeCloud(rng, i, n) {
    const layer = i % 3; // 0 = far/low, 1 = middle, 2 = near/high
    const scale = [0.5, 0.82, 1.22][layer] * (0.8 + rng() * 0.5);
    const yF = [0.52, 0.3, 0.08][layer] + rng() * [0.14, 0.16, 0.14][layer];
    const count = 5 + ((rng() * 3) | 0);
    const W = 130;
    const blobs = new Float32Array(count * 3);
    for (let b = 0; b < count; b++) {
      const xn = (b / (count - 1)) * 2 - 1;
      const r = W * (0.15 + rng() * 0.09) * (1 - 0.55 * xn * xn);
      blobs[b * 3] = xn * W * 0.42 + (rng() - 0.5) * 8;
      blobs[b * 3 + 1] = -r * (0.55 + rng() * 0.35);
      blobs[b * 3 + 2] = r;
    }
    return {
      pos: rng(),                         // 0..1 position along the wrap span
      yF, scale, layer, blobs, w: W,
      speed: [0.3, 0.55, 1][layer] * (0.8 + rng() * 0.4),
      th: (i + 0.6) / n,                  // cloud is visible once cover exceeds this threshold
      puff: rng() * TAU,
    };
  }

  /** A loose V of birds that crosses the sky now and then (never during storms). */
  class BirdFlock {
    constructor() {
      this.active = false;
      this.timer = 4;
      this.x = 0; this.y = 0; this.vx = 0; this.count = 0; this.time = 0;
      this.offsets = new Float32Array(9 * 3); // dx, dy, flap phase
    }
    update(dt, world) {
      const v = world.view, fx = world.weather.fx;
      this.time += dt;
      const calm = fx.rain < 0.25 && fx.snow < 0.3 && fx.gust < 0.8;
      if (!this.active) {
        this.timer -= dt;
        if (this.timer <= 0 && calm) {
          const dir = chance(0.65) ? -1 : 1;
          this.active = true;
          this.count = 4 + ((Math.random() * 5) | 0);
          this.vx = dir * rand(34, 52);
          this.x = dir < 0 ? v.w + 60 : -60;
          this.y = v.horizon * rand(0.22, 0.6);
          for (let i = 0; i < this.count; i++) {
            const row = Math.ceil(i / 2), side = i % 2 === 0 ? 1 : -1;
            this.offsets[i * 3] = -dir * row * rand(11, 15);
            this.offsets[i * 3 + 1] = side * row * rand(5, 8);
            this.offsets[i * 3 + 2] = rand(TAU);
          }
        }
        return;
      }
      this.x += this.vx * (calm ? 1 : 2.4) * dt; // hurry away when the weather turns
      if (this.x < -140 || this.x > v.w + 140) { this.active = false; this.timer = rand(14, 30); }
    }
    draw(ctx, world) {
      if (!this.active) return;
      const sizeK = Math.min(1.25, Math.max(0.8, world.view.horizon / 240));
      ctx.strokeStyle = world.palette.alpha('trunkDark', 0.78);
      ctx.lineWidth = 1.3 * sizeK;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        const bx = this.x + this.offsets[i * 3];
        const by = this.y + this.offsets[i * 3 + 1] + Math.sin(this.time * 1.3 + i) * 1.6;
        const flap = Math.sin(this.time * 8.5 + this.offsets[i * 3 + 2]);
        const span = 5.6 * sizeK, lift = (1.2 + flap * 3) * sizeK;
        ctx.moveTo(bx - span, by - lift);
        ctx.quadraticCurveTo(bx - span * 0.45, by - lift * 0.2 - 1.2, bx, by);
        ctx.quadraticCurveTo(bx + span * 0.45, by - lift * 0.2 - 1.2, bx + span, by - lift);
      }
      ctx.stroke();
    }
  }

  class Sky {
    constructor() {
      const rng = seededRandom(20260917);
      this.clouds = [];
      const N = 18;
      for (let i = 0; i < N; i++) this.clouds.push(makeCloud(rng, i, N));
      this.clouds.sort((a, b) => a.scale - b.scale); // far (small) clouds are painted first
      this.birds = new BirdFlock();
      this.rainMemory = 0;   // seconds of "it rained recently" left
      this.rainbow = 0;      // current rainbow opacity
      this.sunX = 0; this.sunY = 0; this.sunR = 0;
      this._light = [0, 0, 0]; this._shade = [0, 0, 0]; this._tmp = [0, 0, 0];
      this._skyGrad = null; this._skyVersion = -1; this._skyHorizon = -1;
      this._time = 0;
    }

    update(dt, world) {
      const v = world.view, fx = world.weather.fx;
      this._time += dt;
      // clouds drift with the wind (plus a touch of camera parallax)
      const span = v.w + 440;
      const windK = Math.min(46, 3 + Math.abs(world.wind) * 0.62);
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        c.pos -= ((windK * c.speed + world.cam.speed * 0.03) * dt) / span;
        if (c.pos < 0) c.pos += 1;
      }
      // rainbow: appears when the sun returns shortly after rain, strongest in the wet season
      if (fx.rain > 0.2) this.rainMemory = 26;
      else this.rainMemory = Math.max(0, this.rainMemory - dt);
      const want = clamp01(this.rainMemory / 8) * smoothstep(0.55, 0.95, fx.sun) * (1 - clamp01(fx.rain * 5)) * 0.46;
      this.rainbow = damp(this.rainbow, want, 0.8, dt);
      this.birds.update(dt, world);

      const wet = world.season.wetness;
      const skyH = Math.min(v.horizon, 430);
      this.sunX = v.w * lerp(0.74, 0.69, wet);
      this.sunY = v.horizon - skyH * lerp(0.23, 0.63, wet);
      this.sunR = lerp(33, 22, wet);
    }

    draw(ctx, world) {
      const v = world.view, pal = world.palette, fx = world.weather.fx;
      const hz = v.horizon;

      // --- sky gradient (cached until the palette or the layout changes)
      if (pal.version !== this._skyVersion || hz !== this._skyHorizon || this._skyGrad === null) {
        const g = ctx.createLinearGradient(0, 0, 0, hz + 2);
        g.addColorStop(0, pal.css.skyTop);
        g.addColorStop(0.58, pal.css.skyMid);
        g.addColorStop(1, pal.css.skyBot);
        this._skyGrad = g; this._skyVersion = pal.version; this._skyHorizon = hz;
      }
      ctx.fillStyle = this._skyGrad;
      ctx.fillRect(-8, -8, v.w + 16, hz + 11);   // a little overdraw so camera shake never exposes an edge

      this._drawSun(ctx, world);
      if (this.rainbow > 0.01) this._drawRainbow(ctx, world);
      this._drawClouds(ctx, world);
      this.birds.draw(ctx, world);

      // heavy overcast: a dark ceiling pressing down from the top of the frame
      const deck = smoothstep(0.72, 1, fx.cover) * (0.25 + 0.5 * fx.cloudDark);
      if (deck > 0.01) {
        const flash = fx.flash;
        mixRGB(this._tmp, STORM_SHADE, WHITE, flash * 0.5);
        const g = ctx.createLinearGradient(0, 0, 0, hz * 0.62);
        g.addColorStop(0, cssA(this._tmp, deck));
        g.addColorStop(1, cssA(this._tmp, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, v.w, hz * 0.62);
      }
    }

    _drawSun(ctx, world) {
      const pal = world.palette, fx = world.weather.fx;
      const vis = fx.sun;
      if (vis < 0.015) return;
      const x = this.sunX, y = this.sunY, r = this.sunR;
      const wet = world.season.wetness;
      // wide atmospheric glow
      const R = r * lerp(7.5, 5.2, wet);
      let g = ctx.createRadialGradient(x, y, r * 0.6, x, y, R);
      g.addColorStop(0, pal.alpha('sunGlow', 0.62 * vis));
      g.addColorStop(0.3, pal.alpha('sunGlow', 0.24 * vis));
      g.addColorStop(1, pal.alpha('sunGlow', 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - R, y - R, R * 2, R * 2);
      // slow rotating rays
      ctx.fillStyle = pal.alpha('sun', 0.075 * vis);
      ctx.beginPath();
      const rays = 10, rot = this._time * 0.04;
      for (let i = 0; i < rays; i++) {
        const a = rot + (i / rays) * TAU;
        const len = r * (3.6 + 1.3 * Math.sin(i * 2.4 + this._time * 0.6));
        const wdt = 0.09;
        ctx.moveTo(x + Math.cos(a - wdt) * r * 1.15, y + Math.sin(a - wdt) * r * 1.15);
        ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
        ctx.lineTo(x + Math.cos(a + wdt) * r * 1.15, y + Math.sin(a + wdt) * r * 1.15);
        ctx.closePath();
      }
      ctx.fill();
      // disc
      g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
      g.addColorStop(0, pal.alpha('sun', vis));
      g.addColorStop(0.7, pal.alpha('sun', vis));
      g.addColorStop(1, pal.alpha('sunEdge', vis));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
    }

    _drawRainbow(ctx, world) {
      const v = world.view;
      const skyH = Math.min(v.horizon, 430);
      const cx = v.w * 0.3, cy = v.horizon + skyH * 0.22;
      const R = Math.min(v.w * 0.46, skyH * 1.02);
      const band = Math.max(2.2, R * 0.017);
      ctx.lineWidth = band + 0.4;
      ctx.lineCap = 'butt';
      ctx.globalAlpha = this.rainbow;
      for (let i = 0; i < RAINBOW.length; i++) {
        ctx.strokeStyle = RAINBOW[i];
        ctx.beginPath();
        ctx.arc(cx, cy, R - i * band, Math.PI, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    _drawClouds(ctx, world) {
      const v = world.view, pal = world.palette, fx = world.weather.fx;
      const span = v.w + 440;
      const skyH = v.horizon;
      // cloud colours: season palette → storm grey → brief lightning flash
      const d = fx.cloudDark * 0.82;
      mixRGB(this._light, pal.rgb.cloudLight, STORM_LIGHT, d);
      mixRGB(this._shade, pal.rgb.cloudShade, STORM_SHADE, d);
      if (fx.flash > 0.01) {
        mixRGB(this._light, this._light, WHITE, fx.flash * 0.6);
        mixRGB(this._shade, this._shade, WHITE, fx.flash * 0.35);
      }
      const light = css(this._light), shade = css(this._shade);
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        const a = smoothstep(c.th - 0.07, c.th + 0.07, fx.cover);
        if (a < 0.01) continue;
        const s = c.scale * Math.min(1.35, Math.max(0.85, skyH / 230));
        const x = c.pos * span - 220;
        const y = skyH * c.yF + 24 * s;
        const g = ctx.createLinearGradient(0, y - 50 * s, 0, y + 4 * s);
        g.addColorStop(0, light);
        g.addColorStop(1, shade);
        ctx.fillStyle = g;
        ctx.globalAlpha = a * (c.layer === 0 ? 0.86 : 0.96);
        ctx.beginPath();
        const b = c.blobs;
        const breathe = 1 + 0.025 * Math.sin(this._time * 0.4 + c.puff);
        for (let k = 0; k < b.length; k += 3) {
          const bx = x + b[k] * s, by = y + b[k + 1] * s, r = b[k + 2] * s * breathe;
          ctx.moveTo(bx + r, by);
          ctx.arc(bx, by, r, 0, TAU);
        }
        const bw = c.w * 0.5 * s;
        ctx.moveTo(x + bw, y - 4 * s);
        ctx.ellipse(x, y - 4 * s, bw, 8 * s, 0, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  S.Sky = Sky;
})(window.Savanna = window.Savanna || {});
