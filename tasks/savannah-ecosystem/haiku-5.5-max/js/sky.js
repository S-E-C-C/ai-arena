/*
 * sky.js — sky gradient, sun, two parallax cloud layers, birds and horizon haze.
 *
 * Parallax: the far cloud layer drifts slowly and the near layer faster. Both are
 * driven by wind, so storms push the clouds along. Each cloud appears once the
 * cloud-cover channel passes its personal threshold, which means the sky fills in
 * gradually as a front arrives rather than popping clouds in.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num, TAU, rgb } = NS;

  /** Linear mix of two [r,g,b] colours into a fresh array. */
  function mixc(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  class Cloud {
    constructor(rng, layer) {
      this.layer = layer;               // 0 = far (small, slow), 1 = near (big, faster)
      this.fx = rng.next();             // initial horizontal position as a fraction
      this.fy = layer === 0 ? rng.range(0.04, 0.3) : rng.range(0.08, 0.36);
      this.size = layer === 0 ? rng.range(26, 40) : rng.range(50, 68); // units, scaled later
      this.speed = layer === 0 ? rng.range(3, 6) : rng.range(6, 11);
      this.threshold = rng.range(0, 0.95);
      this.puffs = [];
      const n = rng.int(4, 6);
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1);
        this.puffs.push({
          dx: (k - 0.5) * 2 * this.size * 0.85 + rng.range(-4, 4),
          dy: rng.range(-0.3, 0.1) * this.size * 0.4,
          r: this.size * rng.range(0.42, 0.62),
        });
      }
      this.x = 0;
      this.y = 0;
      this.placed = false;
    }
  }

  class Sky {
    constructor(rng) {
      this.rng = rng;
      this.W = 1;
      this.H = 1;
      this.clouds = [];
      for (let i = 0; i < 7; i++) this.clouds.push(new Cloud(rng, 0));
      for (let i = 0; i < 4; i++) this.clouds.push(new Cloud(rng, 1));
      this.birds = [];
      for (let i = 0; i < 4; i++) {
        this.birds.push({ fx: rng.next(), fy: rng.range(0.1, 0.3), speed: rng.range(10, 18), phase: rng.range(0, TAU) });
      }
      this.rayAngle = 0;
    }

    /** Keeps each cloud at the same relative position when the viewport changes. */
    resize(W, H, s) {
      const oldW = this.W;
      this.W = W;
      this.H = H;
      this.s = s;
      for (const c of this.clouds) {
        if (!c.placed) {
          c.x = c.fx * W;
          c.placed = true;
        } else {
          c.x = (c.x / oldW) * W;
        }
        c.y = c.fy * H;
      }
    }

    update(dt, env) {
      const s = this.s || 1;
      const wind = 0.5 + env.wind;
      for (const c of this.clouds) {
        const span = c.size * s * 2.4;
        c.x += c.speed * wind * s * dt;
        if (c.x > this.W + span) c.x -= this.W + 2 * span;
      }
      this.rayAngle += dt * 0.05;
    }

    /** Sky gradient, desaturated and darkened by cloud cover and storms. */
    drawBackground(g, pal, env, W, H, yH) {
      const over = Num.clamp(env.cloud * 0.35 + env.dark * 0.6, 0, 0.85);
      const gray = pal.cloudDark;
      const top = mixc(pal.skyTop, gray, over);
      const mid = mixc(pal.skyMid, gray, over);
      const hor = mixc(pal.skyHorizon, gray, over * 0.7);
      const grad = g.createLinearGradient(0, 0, 0, yH);
      grad.addColorStop(0, rgb(top));
      grad.addColorStop(0.6, rgb(mid));
      grad.addColorStop(1, rgb(hor));
      g.fillStyle = grad;
      g.fillRect(0, 0, W, yH + 2);
    }

    drawSun(g, pal, env, s, W, H) {
      const vis = Num.clamp(env.sun * (1 - env.cloud * 0.8), 0, 1);
      if (vis < 0.02) return;
      const sx = W * 0.82;
      const sy = H * 0.16;
      const r = 13 * s;

      const glowR = Math.max(r * 5, H * 0.3);
      const glow = g.createRadialGradient(sx, sy, r * 0.5, sx, sy, glowR);
      glow.addColorStop(0, rgb(pal.sunGlow, (0.55 * vis).toFixed(3)));
      glow.addColorStop(1, rgb(pal.sunGlow, 0));
      g.fillStyle = glow;
      g.fillRect(sx - glowR, sy - glowR, glowR * 2, glowR * 2);

      // Slowly turning rays.
      g.save();
      g.translate(sx, sy);
      g.rotate(this.rayAngle);
      g.fillStyle = rgb(pal.sun, (0.09 * vis).toFixed(3));
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU;
        const a1 = a - 0.09;
        const a2 = a + 0.09;
        g.moveTo(Math.cos(a1) * r * 1.4, Math.sin(a1) * r * 1.4);
        g.lineTo(Math.cos(a) * r * 6, Math.sin(a) * r * 6);
        g.lineTo(Math.cos(a2) * r * 1.4, Math.sin(a2) * r * 1.4);
      }
      g.fill();
      g.restore();

      g.fillStyle = rgb(pal.sun, vis.toFixed(3));
      g.beginPath();
      g.arc(sx, sy, r, 0, TAU);
      g.fill();

      // Lens flare: faint discs along the line from the sun to the screen centre.
      const cx = W * 0.5;
      const cy = H * 0.5;
      for (let i = 1; i <= 3; i++) {
        const k = i * 0.27;
        g.fillStyle = rgb(pal.sun, (0.07 * vis * (1 - k * 0.4)).toFixed(3));
        g.beginPath();
        g.arc(sx + (cx - sx) * k, sy + (cy - sy) * k, (2 + i * 2.2) * s, 0, TAU);
        g.fill();
      }
    }

    drawClouds(g, pal, env, s, layer) {
      const cover = env.cloud;
      const darkMix = Num.clamp(env.dark * 1.4 + env.storm * 0.5, 0, 1);
      const body = mixc(pal.cloudLight, pal.cloudDark, darkMix);
      const shade = mixc(body, pal.cloudDark, 0.4);
      for (const c of this.clouds) {
        if (c.layer !== layer) continue;
        const alpha = Num.clamp((cover - c.threshold) * 4, 0, 1) * (layer === 0 ? 0.85 : 0.95);
        if (alpha <= 0.01) continue;
        // Shadow underneath first, then the lit body on top (overlapping arcs union together).
        g.fillStyle = rgb(shade, alpha.toFixed(3));
        g.beginPath();
        for (const p of c.puffs) {
          const px = c.x + p.dx * s;
          const py = c.y + (p.dy + 3) * s;
          g.moveTo(px + p.r * s, py);
          g.arc(px, py, p.r * s, 0, TAU);
        }
        g.fill();
        g.fillStyle = rgb(body, alpha.toFixed(3));
        g.beginPath();
        for (const p of c.puffs) {
          const px = c.x + p.dx * s;
          const py = c.y + p.dy * s;
          g.moveTo(px + p.r * s, py);
          g.arc(px, py, p.r * s, 0, TAU);
        }
        g.fill();
      }
    }

    drawBirds(g, env, W, H, s, t) {
      const alpha = Num.clamp((env.sun - env.storm - env.cloud * 0.5) * 2, 0, 1) * 0.6;
      if (alpha <= 0.02) return;
      g.strokeStyle = `rgba(40,44,56,${alpha.toFixed(3)})`;
      g.lineWidth = Math.max(1, 1.2 * s);
      g.lineCap = 'round';
      g.beginPath();
      for (const b of this.birds) {
        const x = ((b.fx * W + t * b.speed * s) % (W + 40)) - 20;
        const y = b.fy * H + Math.sin(t * 0.4 + b.phase) * 4 * s;
        const flap = Math.sin(t * 7 + b.phase) * 3 * s;
        g.moveTo(x - 5 * s, y - flap);
        g.quadraticCurveTo(x - 2 * s, y - 2 * s, x, y);
        g.quadraticCurveTo(x + 2 * s, y - 2 * s, x + 5 * s, y - flap);
      }
      g.stroke();
    }

    /** Heat haze on the horizon. Strong in the dry season, fades in the wet season. */
    drawHaze(g, pal, env, W, yH, s) {
      const a = Num.clamp(0.18 + env.dust * 0.3, 0, 0.5);
      const top = yH - 22 * s;
      const grad = g.createLinearGradient(0, top, 0, yH + 6 * s);
      grad.addColorStop(0, rgb(pal.haze, 0));
      grad.addColorStop(1, rgb(pal.haze, a.toFixed(3)));
      g.fillStyle = grad;
      g.fillRect(0, top, W, yH + 6 * s - top);
    }
  }

  NS.Sky = Sky;
})(window);
