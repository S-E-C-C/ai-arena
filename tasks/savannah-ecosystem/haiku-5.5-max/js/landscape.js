/*
 * landscape.js — ground, parallax hills, trees, waterhole, puddles and grass.
 *
 * Coordinates
 *  - Horizon at yH = 50% of the viewport height. Ground lanes run from
 *    yH + 0.2G (far) to yH + 0.96G (near), where G is the ground height.
 *  - Every object that sits on the ground has a `lane` in [0, 1]. Feet y comes
 *    from laneToY() and drawing scale from depthScale(), so objects further
 *    away are smaller and higher on the screen.
 *
 * Parallax
 *  - Ridges are periodic: a sum of sine harmonics with integer frequencies over
 *    the viewport width. Drawing the path twice and offsetting it by `off mod W`
 *    therefore tiles without a seam, and it drifts at a different speed per layer.
 *
 * Puddles
 *  - Each raindrop that lands calls feedRain(). A drop inside a puddle's ellipse
 *    raises its level, and the level evaporates slowly after the rain stops.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num, TAU, rgb } = NS;

  const HORIZON = 0.5;

  /** Harmonic sets for the periodic ridges (k, amplitude). Phases are randomised at creation. */
  const MOUNTAIN_HARMONICS = [
    { k: 1, a: 0.55 },
    { k: 2, a: 0.3 },
    { k: 3, a: 0.18 },
    { k: 5, a: 0.08 },
  ];
  const HILL_HARMONICS = [
    { k: 2, a: 0.5 },
    { k: 3, a: 0.32 },
    { k: 7, a: 0.12 },
  ];

  /** A tree or a baobab, with its drawing in units (feet at 0,0, trunk up). */
  class Tree {
    constructor(spec, rng) {
      this.kind = spec.kind;               // 'acacia' | 'baobab'
      this.climbable = !!spec.climbable;   // leopards can climb acacias
      this.fx = spec.fx;
      this.lane = spec.lane;
      this.sizeVar = spec.sizeVar;
      this.sway = rng.range(0, TAU);
      this.x = 0;
      this.y = 0;
      this.scale = 1;
      this.depthY = 0;
      this.climbUnits = 58;   // trunk height up to the branch where leopards rest
      this.climbPx = 0;
      this.trunk = new Path2D();
      this.canopy = new Path2D();
      if (this.kind === 'acacia') this._buildAcacia(rng);
      else this._buildBaobab(rng);
    }

    _buildAcacia(rng) {
      // Tapered trunk with a slight lean.
      const lean = rng.range(-6, 6);
      this.trunk.moveTo(-4.5, 0);
      this.trunk.quadraticCurveTo(-3 + lean * 0.3, -30, -2.5 + lean, -62);
      this.trunk.lineTo(2.5 + lean, -62);
      this.trunk.quadraticCurveTo(3 + lean * 0.3, -30, 4.5, 0);
      this.trunk.closePath();
      // Flat-topped umbrella canopy: a union of overlapping ellipses.
      const blobs = [
        [0, -74, 46, 13],
        [-28, -68, 26, 10],
        [28, -68, 27, 10],
        [-10 + lean, -84, 26, 9],
        [14 + lean, -85, 22, 8],
      ];
      for (const [cx, cy, rx, ry] of blobs) {
        this.canopy.moveTo(cx + rx, cy);
        this.canopy.ellipse(cx, cy, rx, ry, 0, 0, TAU);
      }
      this.heightUnits = 100;
    }

    _buildBaobab(rng) {
      // Fat bulbous trunk and a few sparse branches.
      this.trunk.ellipse(0, -48, 17, 38, 0, 0, TAU);
      this.canopy.moveTo(-6, -84);
      for (let i = -3; i <= 3; i++) {
        const x = i * 13;
        this.canopy.moveTo(x, -80);
        this.canopy.quadraticCurveTo(x * 1.5, -100 - rng.range(0, 8), x * 1.9, -92 + rng.range(-3, 3));
      }
      this.heightUnits = 110;
    }

    /** Updates layout for this frame. */
    layout(W, s, landscape) {
      this.x = this.fx * W;
      this.y = landscape.laneToY(this.lane);
      this.depthY = this.y;
      this.scale = s * landscape.depthScale(this.lane) * this.sizeVar;
      this.climbPx = this.climbUnits * this.scale;
    }

    drawSelf(g, world) {
      const s = this.scale;
      const pal = world.pal;
      const sway = Math.sin(world.t * 0.9 + this.sway) * (0.012 + 0.025 * world.env.wind);
      g.save();
      g.translate(this.x, this.y);
      g.rotate(sway);
      g.scale(s, s);
      if (this.kind === 'acacia') {
        g.fillStyle = rgb(pal.acacia);
        g.fill(this.trunk);
        g.fill(this.canopy);
      } else {
        g.fillStyle = rgb(pal.baobab);
        g.fill(this.trunk);
        g.strokeStyle = rgb(pal.baobab);
        g.lineWidth = 6;
        g.lineCap = 'round';
        g.stroke(this.canopy);
      }
      g.restore();
    }
  }

  class Landscape {
    constructor(rng) {
      this.rng = rng;
      this.W = 1;
      this.H = 1;
      this.s = 1;
      this.yH = 0.5;
      this.G = 0.5;

      this.farPhases = MOUNTAIN_HARMONICS.map(() => rng.range(0, TAU));
      this.hillFarPhases = HILL_HARMONICS.map(() => rng.range(0, TAU));
      this.hillNearPhases = HILL_HARMONICS.map(() => rng.range(0, TAU));
      this.farOff = 0;
      this.hillFarOff = 0;
      this.hillNearOff = 0;
      this.farPath = new Path2D();
      this.hillFarPath = new Path2D();
      this.hillNearPath = new Path2D();
      this.kili = null;
      this.snowCover = 0;

      // Trees: baobabs in the far distance, acacias in the middle and near ground.
      this.trees = [
        new Tree({ kind: 'baobab', fx: 0.08, lane: 0.04, sizeVar: 1.0 }, rng),
        new Tree({ kind: 'baobab', fx: 0.93, lane: 0.09, sizeVar: 0.9 }, rng),
        new Tree({ kind: 'acacia', fx: 0.18, lane: 0.3, sizeVar: 0.95, climbable: false }, rng),
        new Tree({ kind: 'acacia', fx: 0.44, lane: 0.2, sizeVar: 0.8, climbable: true }, rng),
        new Tree({ kind: 'acacia', fx: 0.7, lane: 0.52, sizeVar: 1.05, climbable: true }, rng),
        new Tree({ kind: 'acacia', fx: 0.31, lane: 0.74, sizeVar: 1.1, climbable: true }, rng),
      ];

      // Waterhole: a fixed feature in the foreground; elephants visit it.
      this.waterhole = { fx: 0.6, lane: 0.7, x: 0, y: 0, rx: 40, ry: 9, occupant: null };

      // Puddle slots (filled by rain).
      this.puddles = [];
      for (let i = 0; i < 8; i++) {
        this.puddles.push({
          fx: rng.range(0.05, 0.95),
          lane: rng.range(0.1, 0.95),
          rxUnits: rng.range(20, 34),
          level: 0,
          phase: rng.range(0, 1),
          px: 0,
          py: 0,
          rx: 1,
          ry: 1,
        });
      }

      // Tufts of grass, batched by depth bucket and colour so each batch is one stroke.
      this.tuftBatches = [[[], []], [[], []], [[], []]];
      const n = 220;
      for (let i = 0; i < n; i++) {
        const lane = Math.pow(rng.next(), 0.7);
        const bucket = lane < 0.35 ? 0 : lane < 0.7 ? 1 : 2;
        const color = rng.chance(0.5) ? 0 : 1;
        const blades = [];
        const count = rng.int(3, 5);
        for (let b = 0; b < count; b++) {
          blades.push({ dx: rng.range(-4, 4), h: rng.range(0.6, 1), lean: rng.range(-2.5, 2.5) });
        }
        this.tuftBatches[bucket][color].push({
          fx: rng.next(),
          lane,
          h: rng.range(14, 24),
          phase: rng.range(0, TAU),
          blades,
        });
      }

      // Soil patches: darker or lighter areas that break up the plain.
      this.patches = [];
      for (let i = 0; i < 14; i++) {
        this.patches.push({ fx: rng.next(), lane: rng.range(0.05, 0.95), rx: rng.range(18, 60), ry: rng.range(3, 7) });
      }
    }

    /** Ground height factor → feet y for a lane. */
    laneToY(lane) {
      return this.yH + this.G * (0.2 + 0.76 * lane);
    }

    /** Perspective scale for a lane: nearer objects are larger. */
    depthScale(lane) {
      return 0.72 + 0.46 * lane;
    }

    /** Periodic ridge path over [0, 2W]: sum of sine harmonics with integer frequencies. */
    _ridgePath(W, baseY, amp, harmonics, phases, H) {
      const p = new Path2D();
      const step = 4;
      p.moveTo(0, H);
      for (let x = 0; x <= 2 * W + step; x += step) {
        let v = 0;
        for (let i = 0; i < harmonics.length; i++) {
          const h = harmonics[i];
          v += h.a * Math.sin((TAU * h.k * x) / W + phases[i]);
        }
        p.lineTo(x, baseY - amp * v);
      }
      p.lineTo(2 * W + step, H);
      p.closePath();
      return p;
    }

    /** Kilimanjaro-style dome: one snow-capped silhouette, drawn at a fixed place. */
    _kilimanjaro(W, H, s) {
      const xc = 0.8 * W;
      const rw = 0.27 * W;
      const base = this.yH + 0.02 * H;
      const peak = this.yH - 0.4 * H;
      const capY = peak + (base - peak) * 0.22;
      const n = 60;
      const dome = new Path2D();
      const body = new Path2D();
      dome.moveTo(xc - rw, base);
      body.moveTo(xc - rw, base);
      for (let i = 0; i <= n; i++) {
        const x = xc - rw + (2 * rw * i) / n;
        const t = (x - xc) / rw;
        const hf = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), 2.1)), 0.6);
        const yp = base - (base - peak) * hf;
        dome.lineTo(x, yp);
        const jag = capY + 3 * s * Math.sin(x * 0.09) + 2 * s * Math.sin(x * 0.31);
        body.lineTo(x, Math.max(yp, jag));
      }
      dome.lineTo(xc + rw, base);
      dome.closePath();
      body.lineTo(xc + rw, base);
      body.closePath();
      return { dome, body };
    }

    resize(W, H, s) {
      this.W = W;
      this.H = H;
      this.s = s;
      this.yH = H * HORIZON;
      this.G = H - this.yH;
      this.farPath = this._ridgePath(W, this.yH - 0.1 * H, 0.07 * H, MOUNTAIN_HARMONICS, this.farPhases, H);
      this.hillFarPath = this._ridgePath(W, this.yH + 0.0 * H, 0.04 * H, HILL_HARMONICS, this.hillFarPhases, H);
      this.hillNearPath = this._ridgePath(W, this.yH + 0.1 * H, 0.03 * H, HILL_HARMONICS, this.hillNearPhases, H);
      this.kili = this._kilimanjaro(W, H, s);
      this.farOff = Num.mod(this.farOff, W);
      this.hillFarOff = Num.mod(this.hillFarOff, W);
      this.hillNearOff = Num.mod(this.hillNearOff, W);
    }

    /** Per-frame layout and slow drift. */
    update(dt, env) {
      const W = this.W;
      const s = this.s;
      this.farOff = Num.mod(this.farOff + (2 + 2 * env.wind) * s * dt, W);
      this.hillFarOff = Num.mod(this.hillFarOff + (5 + 4 * env.wind) * s * dt, W);
      this.hillNearOff = Num.mod(this.hillNearOff + (9 + 6 * env.wind) * s * dt, W);

      const wh = this.waterhole;
      wh.x = wh.fx * W;
      wh.y = this.laneToY(wh.lane);
      wh.rx = 58 * s * this.depthScale(wh.lane);
      wh.ry = wh.rx * 0.2;

      // Puddles: drain slowly; drain faster when it is not raining.
      const drain = (env.rain > 0.05 ? 0.04 : 0.1) * dt;
      for (const p of this.puddles) {
        p.level = Math.max(0, p.level - drain);
        const depth = this.depthScale(p.lane);
        p.px = p.fx * W;
        p.py = this.laneToY(p.lane);
        p.rx = p.rxUnits * s * depth;
        p.ry = p.rx * 0.28;
      }

      this.snowCover = Num.approach(this.snowCover, env.cover, 0.5, dt);

      for (const t of this.trees) t.layout(W, s, this);
    }

    /** Called for every raindrop that reaches the ground. */
    feedRain(x, y, size) {
      for (const p of this.puddles) {
        const dx = (x - p.px) / Math.max(1, p.rx);
        const dy = (y - p.py) / Math.max(1, p.ry);
        if (dx * dx + dy * dy <= 1) {
          p.level = Math.min(1, p.level + 0.12 * size);
        }
      }
    }

    drawFar(g, world) {
      const pal = world.pal;
      // Kilimanjaro: snow cap on top of a darker body.
      g.fillStyle = rgb(pal.kiliSnow);
      g.fill(this.kili.dome);
      g.fillStyle = rgb(pal.mountainNear);
      g.fill(this.kili.body);

      // Ridges, far to near. Each one drifts at its own speed.
      g.fillStyle = rgb(pal.mountainFar);
      g.save();
      g.translate(-this.farOff, 0);
      g.fill(this.farPath);
      g.restore();

      g.fillStyle = rgb(pal.hillFar);
      g.save();
      g.translate(-this.hillFarOff, 0);
      g.fill(this.hillFarPath);
      g.restore();
    }

    drawGround(g, world) {
      const pal = world.pal;
      const W = this.W;
      const H = this.H;
      const yH = this.yH;
      const grad = g.createLinearGradient(0, yH, 0, H);
      grad.addColorStop(0, rgb(pal.groundFar));
      grad.addColorStop(1, rgb(pal.groundNear));
      g.fillStyle = grad;
      g.fillRect(0, yH - 1, W, H - yH + 2);

      // Near-hill band sits on the ground to break the horizon line.
      g.fillStyle = rgb(pal.hillNear);
      g.save();
      g.translate(-this.hillNearOff, 0);
      g.fill(this.hillNearPath);
      g.restore();

      // Soil patches.
      g.fillStyle = rgb(pal.patch, 0.22);
      for (const p of this.patches) {
        const lane = p.lane;
        g.beginPath();
        g.ellipse(p.fx * W, this.laneToY(lane), p.rx * world.s * this.depthScale(lane), p.ry * world.s * this.depthScale(lane), 0, 0, TAU);
        g.fill();
      }

      // Wet ground darkens during rain.
      if (world.env.rain > 0.02) {
        g.fillStyle = `rgba(18,28,38,${(0.2 * world.env.rain).toFixed(3)})`;
        g.fillRect(0, yH, W, H - yH);
      }

      // Snow cover fades in from the horizon.
      if (this.snowCover > 0.01) {
        const sg = g.createLinearGradient(0, yH, 0, H);
        sg.addColorStop(0, `rgba(245,248,255,${(0.78 * this.snowCover).toFixed(3)})`);
        sg.addColorStop(1, `rgba(240,244,252,${(0.9 * this.snowCover).toFixed(3)})`);
        g.fillStyle = sg;
        g.fillRect(0, yH, W, H - yH);
      }
    }

    drawWaterhole(g, world) {
      const pal = world.pal;
      const s = world.s;
      const wh = this.waterhole;
      const x = wh.x;
      const y = wh.y;
      const rx = wh.rx;
      const ry = wh.ry;

      // Muddy bank, then the water with a vertical gradient.
      g.fillStyle = rgb(pal.mud);
      g.beginPath();
      g.ellipse(x, y + 1, rx + 5 * s, ry + 3 * s, 0, 0, TAU);
      g.fill();
      const wg = g.createLinearGradient(0, y - ry, 0, y + ry);
      wg.addColorStop(0, rgb(pal.water));
      wg.addColorStop(1, rgb(pal.waterDeep));
      g.fillStyle = wg;
      g.beginPath();
      g.ellipse(x, y, rx, ry, 0, 0, TAU);
      g.fill();

      // Shimmer lines drift across the surface.
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = Math.max(1, 1 * s);
      g.beginPath();
      for (let i = 0; i < 3; i++) {
        const yy = y - ry * 0.4 + i * ry * 0.4;
        const off = Math.sin(world.t * 0.8 + i * 1.7) * rx * 0.3;
        g.moveTo(x - rx * 0.6 + off, yy);
        g.lineTo(x + rx * 0.2 + off, yy);
      }
      g.stroke();

      // Reeds along the near edge.
      g.strokeStyle = rgb(pal.acacia);
      g.lineWidth = Math.max(1, 1.2 * s);
      g.lineCap = 'round';
      g.beginPath();
      for (let i = 0; i < 5; i++) {
        const rxp = x - rx * 0.9 + (i / 4) * rx * 1.8;
        const top = y - (6 + (i % 2) * 4) * s + Math.sin(world.t * 1.5 + i) * 1.2 * s;
        g.moveTo(rxp, y + ry * 0.6);
        g.lineTo(rxp + Math.sin(world.t + i) * 1.5 * s, top);
      }
      g.stroke();
    }

    drawPuddles(g, world) {
      const pal = world.pal;
      const s = world.s;
      const rain = world.env.rain;
      for (const p of this.puddles) {
        if (p.level < 0.03) continue;
        g.fillStyle = rgb(pal.puddle, (0.45 + 0.4 * p.level).toFixed(3));
        g.beginPath();
        g.ellipse(p.px, p.py, p.rx, p.ry, 0, 0, TAU);
        g.fill();
        // Ripples from the rain: two rings per puddle, out of phase.
        if (rain > 0.2 && p.level > 0.25) {
          g.strokeStyle = `rgba(255,255,255,${(0.35 * rain).toFixed(3)})`;
          g.lineWidth = Math.max(1, 0.9 * s);
          for (let k = 0; k < 2; k++) {
            const ph = (world.t * 0.9 + p.phase + k * 0.5) % 1;
            const r = ph * p.rx * 0.85;
            g.beginPath();
            g.ellipse(p.px, p.py, r, r * 0.28, 0, 0, TAU);
            g.stroke();
          }
        }
      }
    }

    drawTufts(g, world) {
      const pal = world.pal;
      const s = world.s;
      const W = this.W;
      const wind = 0.5 + world.env.wind;
      g.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        const midLane = b === 0 ? 0.2 : b === 1 ? 0.52 : 0.85;
        const lw = Math.max(1, 1.2 * s * this.depthScale(midLane));
        for (let c = 0; c < 2; c++) {
          const list = this.tuftBatches[b][c];
          g.strokeStyle = c === 0 ? rgb(pal.grassLight) : rgb(pal.grassDark);
          g.lineWidth = lw;
          g.beginPath();
          for (let i = 0; i < list.length; i++) {
            const tuft = list[i];
            const depth = this.depthScale(tuft.lane);
            const sc = s * depth;
            const x = tuft.fx * W;
            const y = this.laneToY(tuft.lane);
            const sway = Math.sin(world.t * 1.3 + tuft.phase) * 1.6 * wind * sc;
            for (let k = 0; k < tuft.blades.length; k++) {
              const bl = tuft.blades[k];
              const bx = x + bl.dx * sc;
              const tipX = bx + bl.lean * sc + sway * bl.h;
              const tipY = y - tuft.h * bl.h * sc;
              g.moveTo(bx, y);
              g.quadraticCurveTo(bx + bl.lean * sc * 0.2, y - tuft.h * 0.5 * sc, tipX, tipY);
            }
          }
          g.stroke();
        }
      }
    }
  }

  NS.Landscape = Landscape;
  NS.Tree = Tree;
})(window);
