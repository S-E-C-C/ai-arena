/* =====================================================================
 * environment.js — World, seasons and parallax scenery
 * ---------------------------------------------------------------------
 *   SeasonManager  : dry <-> wet rotation on a 60 s timer + smooth blend
 *   Environment    : scene geometry (horizon, depth lanes), live palette,
 *                    wind, and the parallax layer stack:
 *                      sky -> sun -> far clouds -> Kilimanjaro -> ridges
 *                      -> storm deck -> birds -> plain -> waterhole
 *                      -> back grass -> [trees + animals] -> fore grass
 * ===================================================================== */
(function (global) {
  'use strict';
  const S = global.SAV;
  const {
    TAU, clamp, lerp, saturate, smoothstep, smootherstep, rand, randInt, chance, pick,
    approach, noise1, fbm1, Rng, PaletteBlender, Grade, LayerCache,
    fillEllipse, fillCircle, mixStr, shadeStr, rgbaStr, parseColor,
  } = S;

  /* ------------------------------------------------------------------ *
   * Season palettes. Every scenery colour is keyed so the two seasons
   * can be cross-faded with a single scalar.
   * ------------------------------------------------------------------ */
  const DRY_PALETTE = {
    skyTop: '#1d6f9c', skyMid: '#8fc0d0', skyLow: '#f6dfa8',
    sunCore: '#fff8d8', sunGlow: '#ffcf72',
    cloudLit: '#fff6e2', cloudShade: '#d9bd97',
    peak: '#8e9fb0', peakSnow: '#eef4f8',
    ridgeFar: '#9aa89f', ridgeNear: '#8a8a63',
    hazeBand: '#e9d7a6',
    groundFar: '#cdab63', groundNear: '#a8863f',
    dirt: '#8f6c35', rock: '#9a8e78',
    grassBase: '#9c7c2c', grassMid: '#c2a046', grassTip: '#e7cd81',
    bushDark: '#6c6630', bushLit: '#9a9448',
    trunk: '#5b4432', trunkLit: '#7a5d42',
    leafDark: '#5f6b33', leafMid: '#7d8a3f', leafLit: '#a2ab5c',
    water: '#3f7f8c', waterDeep: '#235662', mud: '#7a5f34',
    bloom: '#e8c46b',
  };
  const WET_PALETTE = {
    skyTop: '#11528f', skyMid: '#5aa5d8', skyLow: '#d6ecf2',
    sunCore: '#fffdf0', sunGlow: '#ffe9a6',
    cloudLit: '#ffffff', cloudShade: '#b9c9d6',
    peak: '#6c8b9c', peakSnow: '#f4fbff',
    ridgeFar: '#688b96', ridgeNear: '#4a6f4c',
    hazeBand: '#c3e0cf',
    groundFar: '#76a24c', groundNear: '#4b7733',
    dirt: '#5d6b32', rock: '#7d8575',
    grassBase: '#2f6d2c', grassMid: '#4d9439', grassTip: '#8fc552',
    bushDark: '#255c2a', bushLit: '#4d8f3c',
    trunk: '#4a3a2c', trunkLit: '#66503a',
    leafDark: '#2d6433', leafMid: '#3f8138', leafLit: '#69ab49',
    water: '#2f7f9b', waterDeep: '#1a4f66', mud: '#5b4a2c',
    bloom: '#f2e9a0',
  };

  /* ================================================================== *
   * SeasonManager
   * ------------------------------------------------------------------ *
   * `t` is the authoritative season scalar: 0 = full dry, 1 = full wet.
   * Auto rotation fires every PERIOD seconds; the visual change is then
   * eased over TRANSITION seconds using a smootherstep so that colours,
   * grass height, water level and animal behaviour all drift together
   * instead of popping. Manual switching simply retargets and rewinds
   * the timer — nothing else in the scene is reset.
   * ================================================================== */
  class SeasonManager {
    constructor(opts) {
      opts = opts || {};
      this.PERIOD = opts.period || 60;      // seconds per season (spec: 60)
      this.TRANSITION = opts.transition || 7;
      this.target = 0;                      // 0 dry, 1 wet
      this.t = 0;                           // eased value
      this.timer = this.PERIOD;
      this.auto = true;
      this.changes = 0;
      this.onChange = null;
    }
    get name() { return this.target === 0 ? 'Dry Season' : 'Wet Season'; }
    get shortName() { return this.target === 0 ? 'DRY' : 'WET'; }
    get isDry() { return this.target === 0; }
    get transitioning() { return Math.abs(this.t - this.target) > 0.01; }
    /** Fraction of the current season elapsed (drives the HUD ring). */
    get progress() { return 1 - clamp(this.timer / this.PERIOD, 0, 1); }

    set(target, manual) {
      target = target ? 1 : 0;
      if (target === this.target) { if (manual) this.timer = this.PERIOD; return; }
      this.target = target;
      this.timer = this.PERIOD;
      this.changes++;
      if (this.onChange) this.onChange(this, !!manual);
    }
    toggle() { this.set(this.target === 0 ? 1 : 0, true); }

    update(dt) {
      if (this.auto) {
        this.timer -= dt;
        if (this.timer <= 0) this.set(this.target === 0 ? 1 : 0, false);
      }
      // Ease `t` toward the target. Rate is 1/TRANSITION so a full swap
      // takes TRANSITION seconds; smootherstep shaping removes the
      // linear "wipe" feel at the start and end of the blend.
      const dir = this.target - this.t;
      if (Math.abs(dir) > 1e-4) {
        const step = dt / this.TRANSITION;
        const raw = clamp(this.t + Math.sign(dir) * step, 0, 1);
        // blend between linear progress and eased progress
        this.t = lerp(raw, this.target === 1 ? smootherstep(raw) : 1 - smootherstep(1 - raw), 0.55);
        if (Math.abs(this.target - this.t) < 1e-3) this.t = this.target;
      }
    }
  }

  /* ================================================================== *
   * Cloud layer
   * ================================================================== */
  class Cloud {
    constructor(w, h, z, seed) { this.reset(w, h, z, seed, true); }
    reset(w, h, z, seed, spread) {
      const rng = new Rng(seed);
      this.z = z;                                  // 0 far .. 1 near
      this.scale = lerp(0.5, 1.5, rng.next()) * lerp(0.55, 1.15, z);
      this.x = spread ? rng.range(-0.1, 1.1) * w : -0.25 * w;
      this.y = h * lerp(0.04, 0.34, rng.next()) * lerp(0.8, 1.2, 1 - z);
      this.speed = lerp(3.5, 13, z) * rng.range(0.8, 1.3);
      this.puffs = [];
      const n = rng.int(4, 7);
      let px = -n * 9;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        this.puffs.push({
          dx: px + rng.range(-5, 5),
          dy: rng.range(-4, 5) - Math.sin(t * Math.PI) * 10,
          r: (12 + Math.sin(t * Math.PI) * 16) * rng.range(0.8, 1.2),
        });
        px += rng.range(13, 21);
      }
      this.w = px + 40;
      this.flip = rng.chance(0.5);
      this.alpha = rng.range(0.75, 1);
      return this;
    }
  }

  class CloudLayer {
    constructor() { this.clouds = []; this.seed = 1; }
    layout(w, h) {
      this.clouds.length = 0;
      const n = clamp(Math.round(w / 170) + 3, 4, 11);
      for (let i = 0; i < n; i++) {
        this.clouds.push(new Cloud(w, h, i / Math.max(1, n - 1), 1000 + i * 37 + this.seed));
      }
      this.w = w; this.h = h;
    }
    update(dt, env) {
      const push = 1 + env.wind * 2.4;
      for (const c of this.clouds) {
        c.x -= c.speed * push * dt * 0.42;          // clouds drift with the wind
        if (c.x < -c.w * c.scale - 40) {
          c.reset(this.w, this.h, c.z, (Math.random() * 1e6) | 0, false);
          c.x = this.w + c.w * c.scale + rand(10, 90);
        } else if (c.x > this.w + c.w * c.scale + 140) {
          c.x = -c.w * c.scale - 40;
        }
      }
    }
    draw(ctx, env) {
      const pal = env.pal.css;
      const cover = env.weather ? env.weather.v.cloudCover : 0.2;
      const dark = env.weather ? env.weather.v.cloudDark : 0;
      for (const c of this.clouds) {
        // Fair-weather clouds dissolve as the storm deck takes over.
        const a = c.alpha * (0.5 + 0.5 * c.z) * (1 - dark * 0.75) * (0.55 + cover * 0.45);
        if (a < 0.02) continue;
        const s = c.scale * env.cloudScale;
        const g = ctx.createLinearGradient(0, c.y - 26 * s, 0, c.y + 18 * s);
        g.addColorStop(0, env.grade.css(pal.cloudLit));
        g.addColorStop(1, env.grade.css(pal.cloudShade, 1 - dark * 0.35));
        ctx.globalAlpha = a;
        ctx.fillStyle = g;
        ctx.beginPath();
        for (const p of c.puffs) {
          const dx = c.flip ? -p.dx : p.dx;
          ctx.moveTo(c.x + dx * s + p.r * s, c.y + p.dy * s);
          ctx.arc(c.x + dx * s, c.y + p.dy * s, p.r * s, 0, TAU);
        }
        ctx.fill();
        // flat-ish lit base
        ctx.globalAlpha = a * 0.5;
        ctx.fillStyle = env.grade.css(pal.cloudLit, 1.02);
        ctx.beginPath();
        for (const p of c.puffs) {
          const dx = c.flip ? -p.dx : p.dx;
          ctx.moveTo(c.x + dx * s + p.r * 0.7 * s, c.y + p.dy * s - p.r * 0.35 * s);
          ctx.arc(c.x + dx * s, c.y + p.dy * s - p.r * 0.35 * s, p.r * 0.7 * s, 0, TAU);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ================================================================== *
   * Birds — small flock + dry-season vultures. They scatter in storms.
   * ================================================================== */
  class Bird {
    constructor(w, h, i) {
      this.i = i;
      this.x = rand(-0.2, 1.2) * w;
      this.baseY = h * rand(0.08, 0.3);
      this.y = this.baseY;
      this.z = rand(0.3, 1);
      this.phase = rand(TAU);
      this.flap = rand(TAU);
      this.speed = rand(26, 46);
      this.scale = lerp(0.6, 1.25, this.z);
      this.circling = false;
      this.cx = 0; this.cr = 0; this.ca = 0;
    }
  }
  class BirdLayer {
    constructor() { this.birds = []; this.vultures = []; }
    layout(w, h) {
      this.w = w; this.h = h;
      this.birds.length = 0; this.vultures.length = 0;
      const n = clamp(Math.round(w / 220) + 3, 3, 8);
      for (let i = 0; i < n; i++) this.birds.push(new Bird(w, h, i));
      for (let i = 0; i < 2; i++) {
        const v = new Bird(w, h, i);
        v.circling = true;
        v.cx = w * rand(0.25, 0.8);
        v.cr = rand(40, 95);
        v.ca = rand(TAU);
        v.baseY = h * rand(0.1, 0.22);
        v.scale = rand(0.9, 1.35);
        this.vultures.push(v);
      }
    }
    update(dt, env) {
      const storm = env.weather ? env.weather.v.severity : 0;
      const flee = storm > 0.45 ? 1 : 0;
      for (const b of this.birds) {
        b.flap += dt * lerp(9, 19, flee);
        b.x += (b.speed * (1 + flee * 1.9) + env.wind * 55) * dt;
        b.y = b.baseY + Math.sin(env.time * 0.7 + b.phase) * 7 - flee * this.h * 0.06;
        if (b.x > this.w + 60) { b.x = -60; b.baseY = this.h * rand(0.07, 0.3); }
      }
      for (const v of this.vultures) {
        // vultures ride dry-season thermals; they leave when it rains
        v.ca += dt * 0.35;
        v.flap += dt * 2.2;
        v.x = v.cx + Math.cos(v.ca) * v.cr * 1.9;
        v.y = v.baseY + Math.sin(v.ca) * v.cr * 0.3;
        v.cx -= dt * 5;
        if (v.cx < -120) v.cx = this.w + 120;
      }
    }
    _wing(ctx, x, y, s, flap, color) {
      const a = Math.sin(flap) * 0.85;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(0.8, 1.5 * s);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - 7 * s, y + Math.sin(a) * 3.4 * s);
      ctx.quadraticCurveTo(x - 3.2 * s, y - a * 4.6 * s, x, y);
      ctx.quadraticCurveTo(x + 3.2 * s, y - a * 4.6 * s, x + 7 * s, y + Math.sin(a) * 3.4 * s);
      ctx.stroke();
    }
    draw(ctx, env) {
      const storm = env.weather ? env.weather.v.severity : 0;
      const c = env.grade.css(env.pal.css.ridgeNear, 0.55);
      ctx.globalAlpha = 0.72;
      for (const b of this.birds) this._wing(ctx, b.x, b.y, b.scale * env.sceneScale, b.flap, c);
      const vAlpha = (1 - env.season.t) * (1 - storm);
      if (vAlpha > 0.03) {
        ctx.globalAlpha = 0.6 * vAlpha;
        for (const v of this.vultures) {
          const s = v.scale * env.sceneScale * 1.3;
          this._wing(ctx, v.x, v.y, s, v.flap, c);
          ctx.fillStyle = c;
          fillEllipse(ctx, v.x, v.y + 0.6 * s, 2.1 * s, 1.2 * s);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ================================================================== *
   * Acacia trees — the signature savannah silhouette. Leopards climb
   * these, so each tree exposes a trunk line and a perch point.
   * ================================================================== */
  class Acacia {
    constructor(seed, depth, env) {
      const rng = new Rng(seed);
      this.seed = seed;
      this.depth = depth;
      this.rng = rng;
      this.h = rng.range(78, 118);               // trunk+canopy height at scale 1
      this.lean = rng.range(-0.1, 0.1);
      this.trunkW = rng.range(5.5, 8.5);
      this.flip = rng.chance(0.5);
      this.canopy = [];
      const layers = rng.int(3, 5);
      for (let i = 0; i < layers; i++) {
        this.canopy.push({
          dx: rng.range(-30, 30),
          dy: rng.range(-8, 6) - i * rng.range(3, 7),
          rx: rng.range(22, 40),
          ry: rng.range(7, 13),
        });
      }
      // two main forks; the lower/longer one is the leopard's perch
      this.forks = [
        { a: rng.range(-0.95, -0.55), l: rng.range(0.3, 0.42) },
        { a: rng.range(0.55, 0.95), l: rng.range(0.28, 0.4) },
      ];
      this.perchSide = rng.chance(0.5) ? 1 : -1;
      this.leafSeed = rng.int(1, 9999);
      this.x = rng.range(0, 1);                  // normalised, set in layout
    }
    /** Screen-space metrics for the current frame. */
    metrics(env) {
      const s = env.scaleAt(this.depth) * 1.08;
      const baseY = env.laneY(this.depth) + 2 * s;
      const h = this.h * s;
      return { s, baseY, h, topY: baseY - h, x: this.x };
    }
    perch(env) {
      const m = this.metrics(env);
      const f = this.forks[this.perchSide > 0 ? 1 : 0];
      const bx = m.x + Math.sin(this.lean) * m.h * 0.35 + f.a * m.h * 0.3;
      return { x: bx, y: m.topY + m.h * 0.17, s: m.s, baseY: m.baseY, trunkX: m.x };
    }
    draw(ctx, env) {
      const pal = env.pal.css, G = env.grade;
      const m = this.metrics(env);
      const x = m.x, baseY = m.baseY, h = m.h, s = m.s;
      const sway = Math.sin(env.time * 0.9 + this.seed) * (0.01 + env.wind * 0.05) + env.wind * 0.07;
      const leanTotal = this.lean + sway;

      // --- shadow ---------------------------------------------------
      ctx.fillStyle = env.shadowColor;
      ctx.globalAlpha = 0.5 * env.shadowAlpha;
      fillEllipse(ctx, x + h * 0.1, baseY + 1.5 * s, h * 0.33, h * 0.055);
      ctx.globalAlpha = 1;

      // --- trunk ----------------------------------------------------
      const topX = x + Math.sin(leanTotal) * h * 0.7;
      const topY = baseY - h * 0.72;
      const tw = this.trunkW * s;
      const grad = ctx.createLinearGradient(x - tw, 0, x + tw, 0);
      grad.addColorStop(0, G.css(pal.trunk, 0.8));
      grad.addColorStop(0.45, G.css(pal.trunkLit));
      grad.addColorStop(1, G.css(pal.trunk, 0.7));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x - tw * 1.25, baseY);
      ctx.quadraticCurveTo(x - tw * 0.5, baseY - h * 0.4, topX - tw * 0.28, topY);
      ctx.lineTo(topX + tw * 0.28, topY);
      ctx.quadraticCurveTo(x + tw * 0.5, baseY - h * 0.4, x + tw * 1.25, baseY);
      ctx.closePath();
      ctx.fill();

      // --- forks / branches ----------------------------------------
      ctx.strokeStyle = G.css(pal.trunk, 0.92);
      ctx.lineCap = 'round';
      for (const f of this.forks) {
        const len = h * f.l;
        const ex = topX + Math.sin(f.a + leanTotal * 0.6) * len;
        const ey = topY - Math.cos(f.a * 0.55) * len * 0.75;
        ctx.lineWidth = tw * 0.72;
        ctx.beginPath();
        ctx.moveTo(topX, topY + tw * 0.2);
        ctx.quadraticCurveTo(topX + (ex - topX) * 0.45, topY - len * 0.42, ex, ey);
        ctx.stroke();
        // twigs
        ctx.lineWidth = tw * 0.3;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex + Math.sign(f.a) * len * 0.32, ey - len * 0.12);
        ctx.stroke();
      }

      // --- canopy: flat-topped umbrella in 3 tonal layers -----------
      const leafy = lerp(0.72, 1, env.season.t);      // wet season = fuller
      const cy = topY - h * 0.1;
      for (let pass = 0; pass < 3; pass++) {
        const col = pass === 0 ? pal.leafDark : pass === 1 ? pal.leafMid : pal.leafLit;
        const shrink = 1 - pass * 0.17;
        const yOff = -pass * h * 0.035;
        ctx.fillStyle = G.css(col, pass === 2 ? 1.04 : 1);
        ctx.globalAlpha = pass === 2 ? 0.95 * leafy : 1;
        ctx.beginPath();
        for (const c of this.canopy) {
          const dx = (this.flip ? -c.dx : c.dx) * s + Math.sin(leanTotal) * h * 0.55;
          ctx.moveTo(topX + dx + c.rx * s * shrink, cy + c.dy * s + yOff);
          ctx.ellipse(topX + dx, cy + c.dy * s + yOff,
            c.rx * s * shrink * lerp(0.86, 1.04, leafy), c.ry * s * shrink * lerp(0.8, 1.15, leafy), 0, 0, TAU);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // --- leaf speckle (sparse in dry season) ----------------------
      const n = Math.round(10 * leafy * env.quality);
      ctx.fillStyle = G.css(pal.leafLit, 1.1);
      ctx.globalAlpha = 0.5;
      for (let i = 0; i < n; i++) {
        const r = S.ihash(this.leafSeed + i * 13), r2 = S.ihash(this.leafSeed + i * 71);
        const c = this.canopy[i % this.canopy.length];
        const dx = (this.flip ? -c.dx : c.dx) * s + Math.sin(leanTotal) * h * 0.55;
        fillCircle(ctx, topX + dx + (r - 0.5) * c.rx * 1.6 * s,
          cy + c.dy * s + (r2 - 0.5) * c.ry * 1.6 * s, 1.1 * s);
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ================================================================== *
   * Grass — three parallax bands of procedurally swaying blades.
   * Blades are bucketed by colour so the whole band renders with a
   * handful of fillStyle changes instead of one per blade.
   * ================================================================== */
  const GRASS_BUCKETS = 5;
  class GrassBand {
    constructor(opts) {
      this.d0 = opts.d0; this.d1 = opts.d1;
      this.density = opts.density;
      this.hMin = opts.hMin; this.hMax = opts.hMax;
      this.speed = opts.speed;
      this.blades = [];
      this.buckets = [];
      this.offset = 0;
      this.flowers = [];
    }
    layout(w, env) {
      this.w = w;
      const n = clamp(Math.round(w * this.density), 8, 520);
      this.blades.length = 0;
      for (let i = 0; i < GRASS_BUCKETS; i++) this.buckets[i] = [];
      const rng = new Rng(7331 + Math.round(this.d0 * 1000));
      for (let i = 0; i < n; i++) {
        const b = {
          x: rng.range(-20, w + 20),
          d: lerp(this.d0, this.d1, rng.next()),
          h: rng.range(this.hMin, this.hMax),
          wd: rng.range(0.8, 1.9),
          lean: rng.range(-0.42, 0.42),
          phase: rng.range(0, TAU),
          bucket: rng.int(0, GRASS_BUCKETS - 1),
          curl: rng.range(-0.5, 0.5),
          flower: rng.chance(0.09) ? rng.next() : -1,
        };
        this.blades.push(b);
        this.buckets[b.bucket].push(b);
      }
    }
    update(dt, env) {
      this.offset -= this.speed * (0.45 + env.wind * 1.9) * dt;
      const span = this.w + 40;
      if (this.offset < -span) this.offset += span;
      if (this.offset > 0) this.offset -= span;
    }
    draw(ctx, env, snow) {
      const pal = env.pal.css, G = env.grade;
      const t = env.time;
      const wind = env.wind;
      const gust = env.gust;
      const hMul = lerp(0.74, 1.12, env.season.t);
      const span = this.w + 40;
      for (let bi = 0; bi < GRASS_BUCKETS; bi++) {
        const list = this.buckets[bi];
        if (!list.length) continue;
        const ct = bi / (GRASS_BUCKETS - 1);
        const base = ct < 0.5 ? mixStr(pal.grassBase, pal.grassMid, ct * 2)
          : mixStr(pal.grassMid, pal.grassTip, (ct - 0.5) * 2);
        ctx.fillStyle = G.css(base, 0.92 + ct * 0.16);
        ctx.beginPath();
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          let x = b.x + this.offset;
          if (x < -20) x += span; else if (x > this.w + 20) x -= span;
          const s = env.scaleAt(b.d) * env.sceneScale * 0.95;
          const y = env.laneY(b.d) + 1;
          const h = b.h * s * hMul;
          if (h < 0.6) continue;
          // sway: base lean + global wind + travelling wave + gust
          const bend = b.lean + wind * 1.15 + Math.sin(t * 1.7 + b.phase + x * 0.012) * (0.08 + wind * 0.3) + gust * 0.5;
          const tipX = x + bend * h * 0.85;
          const tipY = y - h;
          const wd = b.wd * s;
          const cx = x + bend * h * 0.28;
          ctx.moveTo(x - wd, y);
          ctx.quadraticCurveTo(cx - wd * 0.35, y - h * 0.55, tipX, tipY);
          ctx.quadraticCurveTo(cx + wd * 0.45, y - h * 0.5, x + wd, y);
        }
        ctx.fill();
      }
      // --- blooms (wet season) ---------------------------------------
      const bloomA = env.season.t * 0.9;
      if (bloomA > 0.05) {
        ctx.fillStyle = G.css(pal.bloom, 1.05);
        ctx.globalAlpha = bloomA;
        ctx.beginPath();
        for (let i = 0; i < this.blades.length; i++) {
          const b = this.blades[i];
          if (b.flower < 0) continue;
          let x = b.x + this.offset;
          if (x < -20) x += span; else if (x > this.w + 20) x -= span;
          const s = env.scaleAt(b.d) * env.sceneScale * 0.95;
          const y = env.laneY(b.d) + 1;
          const h = b.h * s * hMul;
          const bend = b.lean + wind * 1.15 + Math.sin(t * 1.7 + b.phase + x * 0.012) * (0.08 + wind * 0.3) + gust * 0.5;
          const r = (0.9 + b.flower * 1.3) * s;
          ctx.moveTo(x + bend * h * 0.85 + r, y - h);
          ctx.arc(x + bend * h * 0.85, y - h, r, 0, TAU);
        }
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      // --- snow caps on blade tips -----------------------------------
      if (snow > 0.18) {
        ctx.fillStyle = 'rgba(255,255,255,' + (0.5 * snow).toFixed(3) + ')';
        ctx.beginPath();
        for (let i = 0; i < this.blades.length; i += 2) {
          const b = this.blades[i];
          let x = b.x + this.offset;
          if (x < -20) x += span; else if (x > this.w + 20) x -= span;
          const s = env.scaleAt(b.d) * env.sceneScale * 0.95;
          const y = env.laneY(b.d) + 1;
          const h = b.h * s * hMul;
          const bend = b.lean + wind * 1.15 + Math.sin(t * 1.7 + b.phase + x * 0.012) * (0.08 + wind * 0.3) + gust * 0.5;
          const r = 1.25 * s * (0.6 + snow * 0.6);
          ctx.moveTo(x + bend * h * 0.85 + r, y - h);
          ctx.arc(x + bend * h * 0.85, y - h, r, 0, TAU);
        }
        ctx.fill();
      }
    }
  }

  /* ================================================================== *
   * Environment
   * ================================================================== */
  class Environment {
    constructor() {
      this.season = new SeasonManager();
      this.pal = new PaletteBlender(DRY_PALETTE, WET_PALETTE);
      this.grade = new Grade();
      this.clouds = new CloudLayer();
      this.birds = new BirdLayer();
      this.ridgeCache = new LayerCache('ridges');
      this.groundCache = new LayerCache('ground');
      this.time = 0;
      this.wind = 0.08;          // 0..1-ish, drives grass/cloud/particles
      this._windBase = 0.08;
      this.gust = 0;
      this.puddles = [];
      this.quality = 1;
      this.weather = null;       // injected by main
      this.flash = 0;            // lightning flash alpha (written by weather)
      this.shake = 0;
      this.wetness = 0;          // ground water accumulation 0..1
      this.snowCover = 0;
      this.sceneScale = 1;
      this.cloudScale = 1;
      this.shadowColor = '#000';
      this.shadowAlpha = 0.3;
      this.trees = [];
      this.scatter = [];
      this.groundScroll = 0;
      this.bands = [
        new GrassBand({ d0: -0.06, d1: 0.16, density: 1 / 7, hMin: 5, hMax: 11, speed: 5 }),
        new GrassBand({ d0: 0.2, d1: 0.62, density: 1 / 6, hMin: 9, hMax: 20, speed: 11 }),
        new GrassBand({ d0: 0.86, d1: 1.14, density: 1 / 4.2, hMin: 26, hMax: 58, speed: 26 }),
      ];
      this.waterhole = { x: 0, depth: 0.52, rx: 0, ry: 0, level: 0.5, ripples: [] };
    }

    /* ---------------- geometry ---------------- */
    layout(w, h, dpr, safeTop, safeBottom) {
      this.W = w; this.H = h; this.dpr = dpr;
      this.safeTop = safeTop; this.safeBottom = safeBottom;
      // Raise the horizon on short viewports so the depth band stays usable
      // inside a 320x200 embed.
      const hz = h < 300 ? 0.355 : h < 460 ? 0.395 : 0.43;
      this.horizonY = Math.round(h * hz);
      this.laneTop = this.horizonY + Math.max(7, h * 0.035);
      this.laneBottom = h - safeBottom * 0.72 - Math.max(3, h * 0.015);
      if (this.laneBottom - this.laneTop < 44) this.laneBottom = this.laneTop + 44;
      // Global art scale: keeps animals readable at 200px tall and from
      // becoming cartoonishly huge on a 4K display.
      this.sceneScale = clamp(Math.pow(h / 560, 0.6), 0.62, 1.2);
      this.cloudScale = clamp(Math.pow(w / 900, 0.35), 0.7, 1.3) * this.sceneScale * 1.1;

      this.clouds.layout(w, h);
      this.birds.layout(w, h);
      for (const b of this.bands) b.layout(w, this);

      // --- trees -----------------------------------------------------
      this.trees.length = 0;
      const nTrees = clamp(Math.round(w / 260) + 2, 3, 7);
      for (let i = 0; i < nTrees; i++) {
        const t = new Acacia(4100 + i * 97, lerp(0.12, 0.92, (i + 0.5) / nTrees + rand(-0.06, 0.06)), this);
        t.x = ((i + 0.5) / nTrees + rand(-0.08, 0.08)) * w;
        this.trees.push(t);
      }
      this.trees.sort((a, b) => a.depth - b.depth);

      // --- ground scatter (rocks, logs, termite mounds, cracks) ------
      this.scatter.length = 0;
      const rng = new Rng(9091);
      const nScatter = clamp(Math.round(w / 70), 6, 34);
      for (let i = 0; i < nScatter; i++) {
        const kind = rng.next();
        this.scatter.push({
          x: rng.range(0, w),
          d: rng.range(0.02, 1.08),
          r: rng.range(2.5, 8),
          rot: rng.range(0, TAU),
          type: kind < 0.5 ? 'rock' : kind < 0.72 ? 'crack' : kind < 0.88 ? 'bush' : kind < 0.96 ? 'log' : 'mound',
          s2: rng.range(0.6, 1.5),
          seed: rng.int(1, 9999),
        });
      }
      this.scatter.sort((a, b) => a.d - b.d);

      // --- waterhole & puddles ---------------------------------------
      const wh = this.waterhole;
      wh.x = w * 0.68;
      wh.depth = 0.5;
      wh.rx = clamp(w * 0.11, 52, 150) * this.sceneScale;
      wh.ry = wh.rx * 0.3;
      wh.ripples.length = 0;

      this.puddles = [];
      const prng = new Rng(555);
      const nP = clamp(Math.round(w / 110), 4, 14);
      for (let i = 0; i < nP; i++) {
        this.puddles.push({
          x: prng.range(0, w), d: prng.range(0.1, 1.05),
          rx: prng.range(10, 34), thr: prng.range(0.05, 0.6), fill: 0,
        });
      }

      this.ridgeCache.resize(w, this.horizonY + 6, dpr);
      this.groundCache.resize(w, h - this.horizonY + 2, dpr);
      this.ridgeCache.dirty = true;
      this.groundCache.dirty = true;
    }

    laneY(d) { return this.laneTop + d * (this.laneBottom - this.laneTop); }
    scaleAt(d) { return this.sceneScale * lerp(0.6, 1.1, clamp(d, -0.2, 1.3)); }
    /** Water surface y for the waterhole (used by elephants). */
    get waterY() { return this.laneY(this.waterhole.depth) + this.waterhole.ry * 0.25; }

    /* ---------------- per-frame update ---------------- */
    update(dt, perfQuality) {
      this.time += dt;
      this.quality = perfQuality;
      const wv = this.weather ? this.weather.v : null;

      // Wind: weather sets the base, a slow noise adds breathing gusts.
      const base = wv ? wv.wind : 0.08;
      const gustAmt = wv ? wv.gust : 0.04;
      const n = fbm1(this.time * 0.55, 3, 11) - 0.5;
      this.gust = approach(this.gust, n * gustAmt * 2, 2.5, dt);
      // NOTE: the steady component is tracked separately from the gust so
      // adding the gust can never feed back into the integrator.
      this._windBase = approach(this._windBase, base, 1.1, dt);
      this.wind = this._windBase + this.gust * 0.5;

      // Season palette blend (+ a lightning-driven exposure lift).
      this.pal.blend(this.season.t);
      const pal = this.pal.css;
      if (wv) {
        const flashLift = this.flash * 0.9;
        this.grade.set(wv.tint, clamp(wv.tintAmount - flashLift * 0.35, 0, 1),
          clamp(wv.exposure + flashLift * 0.55, 0.2, 2), wv.desat);
      } else {
        this.grade.set('#9fb4c8', 0, 1, 0);
      }
      this.shadowColor = mixStr(pal.dirt, '#101820', 0.55);
      this.shadowAlpha = wv ? lerp(0.95, 0.3, wv.cloudCover) : 0.9;

      this.clouds.update(dt, this);
      this.birds.update(dt, this);
      for (const b of this.bands) b.update(dt, this);

      // Ground parallax (slowest layer).
      this.groundScroll -= (3 + this.wind * 9) * dt;
      if (this.groundScroll < -this.W) this.groundScroll += this.W;

      // Waterhole level: season drives the baseline, rain tops it up.
      const target = lerp(0.3, 0.95, this.season.t) * 0.75 + this.wetness * 0.35;
      this.waterhole.level = approach(this.waterhole.level, clamp(target, 0.12, 1.1), 0.5, dt);

      // Puddles follow global wetness with a per-puddle threshold so they
      // appear/disappear at different times (organic drying).
      for (const p of this.puddles) {
        const want = saturate((this.wetness - p.thr) / 0.4);
        p.fill = approach(p.fill, want, want > p.fill ? 1.6 : 0.55, dt);
      }
      // Ripples on the waterhole
      const rip = this.waterhole.ripples;
      for (let i = rip.length - 1; i >= 0; i--) {
        const r = rip[i];
        r.t += dt;
        if (r.t > r.life) rip.splice(i, 1);
      }
      if (this.weather && this.weather.v.precip === 'rain' && chance(dt * 18 * this.weather.v.rate)) {
        this.addRipple(this.waterhole.x + rand(-1, 1) * this.waterhole.rx * 0.8 * this.waterhole.level,
          this.waterY + rand(-1, 1) * this.waterhole.ry * 0.5 * this.waterhole.level, 1);
      }

      // Palette shifts invalidate the baked layers, but we re-bake at
      // most ~8x/second while a transition is running.
      if (this.season.transitioning || (this.weather && this.weather.blending)) {
        this.ridgeCache.dirty = true;
        this.groundCache.dirty = true;
      }
    }

    addRipple(x, y, strength) {
      const rip = this.waterhole.ripples;
      if (rip.length > 26) rip.shift();
      rip.push({ x, y, t: 0, life: rand(0.8, 1.5), r0: rand(1, 3), s: strength || 1 });
    }

    /* =================================================================
     * Rendering
     * ================================================================= */
    drawSky(ctx) {
      const pal = this.pal.css, G = this.grade;
      const H = this.H, W = this.W;
      const g = ctx.createLinearGradient(0, 0, 0, this.horizonY + H * 0.06);
      g.addColorStop(0, G.css(pal.skyTop));
      g.addColorStop(0.55, G.css(pal.skyMid));
      g.addColorStop(1, G.css(pal.skyLow));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, this.horizonY + H * 0.06 + 1);
    }

    drawSun(ctx) {
      const pal = this.pal.css, G = this.grade;
      const wv = this.weather ? this.weather.v : null;
      const vis = wv ? (1 - wv.cloudCover * 0.88) : 1;
      if (vis < 0.03) return;
      const x = this.W * 0.78;
      const y = this.horizonY * (0.3 + 0.06 * Math.sin(this.time * 0.05));
      const r = clamp(Math.min(this.W, this.H) * 0.045, 12, 46) * (1 + (1 - this.season.t) * 0.22);

      // glow
      const gg = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 7);
      gg.addColorStop(0, G.rgba(pal.sunGlow, 0.5 * vis));
      gg.addColorStop(0.35, G.rgba(pal.sunGlow, 0.14 * vis));
      gg.addColorStop(1, G.rgba(pal.sunGlow, 0));
      ctx.fillStyle = gg;
      fillCircle(ctx, x, y, r * 7);

      // god rays (dry + clear only)
      const rays = vis * (1 - this.season.t * 0.45) * (wv ? 1 - wv.severity : 1);
      if (rays > 0.08) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(this.time * 0.02);
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = G.rgba(pal.sunGlow, 0.05 * rays);
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * TAU, wdt = 0.08 + 0.05 * Math.sin(i * 2.3 + this.time * 0.4);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, this.H * 0.9, a - wdt, a + wdt);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.fillStyle = G.rgba(pal.sunCore, 0.95 * vis);
      fillCircle(ctx, x, y, r);
      ctx.fillStyle = G.rgba('#ffffff', 0.5 * vis);
      fillCircle(ctx, x, y, r * 0.62);
    }

    /** Baked: distant mountain (Kilimanjaro) + two fbm ridges + haze. */
    bakeRidges(ctx, w, h) {
      const pal = this.pal.css, G = this.grade;
      const hz = this.horizonY;

      // signature flat-topped mountain
      const mx = w * 0.2, mh = clamp(hz * 0.58, 22, 150), mw = mh * 2.6;
      const mg = ctx.createLinearGradient(0, hz - mh, 0, hz);
      mg.addColorStop(0, G.css(pal.peak, 1.12));
      mg.addColorStop(1, G.css(pal.peak, 0.86));
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.moveTo(mx - mw, hz + 2);
      ctx.lineTo(mx - mw * 0.34, hz - mh * 0.82);
      ctx.lineTo(mx - mw * 0.1, hz - mh);
      ctx.lineTo(mx + mw * 0.16, hz - mh * 0.95);
      ctx.lineTo(mx + mw * 0.42, hz - mh * 0.6);
      ctx.lineTo(mx + mw, hz + 2);
      ctx.closePath();
      ctx.fill();
      // snow cap
      ctx.fillStyle = G.rgba(pal.peakSnow, 0.85);
      ctx.beginPath();
      ctx.moveTo(mx - mw * 0.34, hz - mh * 0.82);
      ctx.lineTo(mx - mw * 0.1, hz - mh);
      ctx.lineTo(mx + mw * 0.16, hz - mh * 0.95);
      ctx.lineTo(mx + mw * 0.26, hz - mh * 0.78);
      ctx.lineTo(mx + mw * 0.02, hz - mh * 0.84);
      ctx.lineTo(mx - mw * 0.14, hz - mh * 0.72);
      ctx.closePath();
      ctx.fill();

      // two noise ridges (far = hazier/flatter)
      for (let layer = 0; layer < 2; layer++) {
        const amp = hz * (layer === 0 ? 0.17 : 0.1);
        const base = hz - (layer === 0 ? hz * 0.1 : 0) + (layer === 0 ? 0 : hz * 0.055);
        const freq = layer === 0 ? 0.0055 : 0.011;
        const off = this.ridgeOffset(layer);
        ctx.fillStyle = G.css(layer === 0 ? pal.ridgeFar : pal.ridgeNear, layer === 0 ? 1 : 0.95);
        ctx.beginPath();
        ctx.moveTo(-4, hz + 4);
        for (let x = -4; x <= w + 8; x += 7) {
          const nz = fbm1((x + off) * freq, 4, layer * 31 + 3);
          ctx.lineTo(x, base - nz * amp);
        }
        ctx.lineTo(w + 8, hz + 4);
        ctx.closePath();
        ctx.fill();
      }

      // horizon haze
      const hg = ctx.createLinearGradient(0, hz - hz * 0.14, 0, hz + 4);
      hg.addColorStop(0, G.rgba(pal.hazeBand, 0));
      hg.addColorStop(1, G.rgba(pal.hazeBand, 0.75));
      ctx.fillStyle = hg;
      ctx.fillRect(0, hz - hz * 0.14, w, hz * 0.14 + 5);
    }
    ridgeOffset(layer) { return this.time * (layer === 0 ? 1.1 : 2.4); }

    /** Baked: plain gradient, dirt patches, speckle. Scrolls by blitting. */
    bakeGround(ctx, w, h) {
      const pal = this.pal.css, G = this.grade;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, G.css(pal.groundFar));
      g.addColorStop(0.35, G.css(pal.groundFar, 0.96));
      g.addColorStop(1, G.css(pal.groundNear, 1.02));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // soft horizontal banding = depth cue
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = G.css(pal.dirt);
      for (let i = 0; i < 7; i++) {
        const y = h * (0.06 + i * 0.13);
        ctx.beginPath();
        for (let x = 0; x <= w; x += 12) {
          const nz = fbm1(x * 0.004 + i * 7.7, 3, i) - 0.5;
          if (x === 0) ctx.moveTo(x, y + nz * h * 0.05); else ctx.lineTo(x, y + nz * h * 0.05);
        }
        ctx.lineTo(w, y + h * 0.045);
        for (let x = w; x >= 0; x -= 12) {
          const nz = fbm1(x * 0.004 + i * 7.7 + 3.3, 3, i) - 0.5;
          ctx.lineTo(x, y + h * 0.05 + nz * h * 0.04);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // speckle / gravel
      const rng = new Rng(2024);
      const n = Math.round(w * h / 1100);
      ctx.fillStyle = G.rgba(pal.dirt, 0.33);
      for (let i = 0; i < n; i++) {
        const x = rng.range(0, w), y = rng.range(0, h);
        const r = rng.range(0.6, 2.2) * (0.4 + y / h);
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
      // dry-season cracks fade in as season.t -> 0
      const crackA = (1 - this.season.t) * 0.3;
      if (crackA > 0.02) {
        ctx.strokeStyle = G.rgba(pal.dirt, crackA);
        ctx.lineWidth = 1;
        for (let i = 0; i < 26; i++) {
          const x = rng.range(0, w), y = rng.range(h * 0.1, h);
          ctx.beginPath();
          ctx.moveTo(x, y);
          let cx = x, cy = y;
          for (let k = 0; k < 3; k++) {
            cx += rng.range(-16, 16); cy += rng.range(-4, 4);
            ctx.lineTo(cx, cy);
          }
          ctx.stroke();
        }
      }
    }

    drawPlain(ctx, now) {
      const h = this.H - this.horizonY + 2;
      ctx.save();
      ctx.translate(0, this.horizonY - 2);
      this.groundCache.draw(ctx, now, 130, (c, w, hh) => this.bakeGround(c, w, hh));
      ctx.restore();
    }

    /** Scatter props (rocks, bushes, logs, termite mounds) with parallax. */
    drawScatter(ctx) {
      const pal = this.pal.css, G = this.grade;
      const W = this.W;
      for (const o of this.scatter) {
        let x = o.x + this.groundScroll * lerp(0.3, 1.4, o.d);
        x = ((x % W) + W) % W;
        const s = this.scaleAt(o.d);
        const y = this.laneY(o.d);
        if (o.type === 'rock') {
          ctx.fillStyle = G.css(pal.rock, 0.9);
          ctx.beginPath();
          ctx.ellipse(x, y, o.r * s, o.r * 0.62 * s, o.rot * 0.2, Math.PI, TAU);
          ctx.fill();
          ctx.fillStyle = G.css(pal.rock, 1.12);
          fillEllipse(ctx, x - o.r * 0.25 * s, y - o.r * 0.3 * s, o.r * 0.4 * s, o.r * 0.2 * s);
          ctx.fillStyle = this.shadowColor;
          ctx.globalAlpha = 0.25 * this.shadowAlpha;
          fillEllipse(ctx, x + o.r * 0.3 * s, y + 1 * s, o.r * 0.9 * s, o.r * 0.18 * s);
          ctx.globalAlpha = 1;
        } else if (o.type === 'crack') {
          ctx.strokeStyle = G.rgba(pal.dirt, 0.3 * (1 - this.season.t * 0.7));
          ctx.lineWidth = Math.max(0.6, 1.1 * s);
          ctx.beginPath();
          ctx.moveTo(x - o.r * 2 * s, y);
          ctx.quadraticCurveTo(x, y + o.r * 0.4 * s, x + o.r * 2 * s, y - o.r * 0.2 * s);
          ctx.stroke();
        } else if (o.type === 'bush') {
          const sway = Math.sin(this.time * 1.2 + o.seed) * (0.3 + this.wind * 2) * s;
          const r = o.r * 1.5 * s * o.s2;
          ctx.fillStyle = G.css(pal.bushDark);
          ctx.beginPath();
          ctx.arc(x + sway * 0.4, y - r * 0.5, r, Math.PI * 1.02, TAU * 0.99);
          ctx.ellipse(x - r * 0.5 + sway * 0.3, y - r * 0.35, r * 0.6, r * 0.5, 0, Math.PI, TAU);
          ctx.ellipse(x + r * 0.55 + sway * 0.5, y - r * 0.3, r * 0.55, r * 0.45, 0, Math.PI, TAU);
          ctx.fill();
          ctx.fillStyle = G.css(pal.bushLit);
          ctx.globalAlpha = 0.8;
          fillEllipse(ctx, x + sway * 0.5, y - r * 0.75, r * 0.6, r * 0.3);
          ctx.globalAlpha = 1;
        } else if (o.type === 'log') {
          const L = o.r * 3 * s;
          ctx.strokeStyle = G.css(pal.trunk, 0.95);
          ctx.lineCap = 'round';
          ctx.lineWidth = Math.max(1.5, o.r * 0.7 * s);
          ctx.beginPath();
          ctx.moveTo(x - L * 0.5, y);
          ctx.quadraticCurveTo(x, y - o.r * 0.3 * s, x + L * 0.5, y + 0.5 * s);
          ctx.stroke();
          ctx.strokeStyle = G.css(pal.trunkLit, 1.05);
          ctx.lineWidth = Math.max(0.6, o.r * 0.22 * s);
          ctx.beginPath();
          ctx.moveTo(x - L * 0.42, y - o.r * 0.2 * s);
          ctx.quadraticCurveTo(x, y - o.r * 0.45 * s, x + L * 0.42, y + 0.2 * s);
          ctx.stroke();
        } else { // termite mound
          const hh = o.r * 3.4 * s * o.s2;
          const gg = ctx.createLinearGradient(x - o.r * s, y - hh, x + o.r * s, y);
          gg.addColorStop(0, G.css(pal.dirt, 1.18));
          gg.addColorStop(1, G.css(pal.dirt, 0.82));
          ctx.fillStyle = gg;
          ctx.beginPath();
          ctx.moveTo(x - o.r * 1.1 * s, y + 1);
          ctx.quadraticCurveTo(x - o.r * 0.5 * s, y - hh * 0.7, x - o.r * 0.1 * s, y - hh);
          ctx.quadraticCurveTo(x + o.r * 0.35 * s, y - hh * 0.6, x + o.r * 1.1 * s, y + 1);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    /** Waterhole with sky reflection, mud rim, reeds and ripples. */
    drawWater(ctx) {
      const wh = this.waterhole;
      const pal = this.pal.css, G = this.grade;
      const lvl = clamp(wh.level, 0, 1.1);
      const rx = wh.rx * (0.45 + 0.6 * lvl), ry = wh.ry * (0.45 + 0.6 * lvl);
      const x = wh.x, y = this.waterY;
      // mud flat (shows how far the water has retreated)
      ctx.fillStyle = G.css(pal.mud, 0.95);
      ctx.globalAlpha = 0.75;
      fillEllipse(ctx, x, y, wh.rx * 1.12, wh.ry * 1.2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = G.css(pal.mud, 1.12);
      fillEllipse(ctx, x, y - ry * 0.1, rx * 1.15, ry * 1.18);

      if (lvl > 0.05) {
        const g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
        g.addColorStop(0, G.css(pal.waterDeep, 1.05));
        g.addColorStop(0.45, G.css(pal.water));
        g.addColorStop(1, G.css(pal.skyMid, 0.92));
        ctx.fillStyle = g;
        fillEllipse(ctx, x, y, rx, ry);
        // specular glints
        ctx.globalAlpha = 0.5 * (this.weather ? 1 - this.weather.v.cloudCover * 0.8 : 1);
        ctx.fillStyle = G.rgba(pal.sunCore, 0.8);
        for (let i = 0; i < 5; i++) {
          const t = this.time * 0.7 + i * 1.7;
          const gx = x + Math.sin(t) * rx * 0.55;
          const gy = y + Math.cos(t * 0.8) * ry * 0.45;
          fillEllipse(ctx, gx, gy, rx * 0.12, ry * 0.07);
        }
        ctx.globalAlpha = 1;
        // ripples
        for (const r of wh.ripples) {
          const p = r.t / r.life;
          const rr = r.r0 + p * 16 * r.s;
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.4 * (1 - p) * r.s).toFixed(3) + ')';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(r.x, r.y, rr, rr * 0.32, 0, 0, TAU);
          ctx.stroke();
        }
      }
      // reeds
      ctx.strokeStyle = G.css(pal.bushDark, 0.9);
      ctx.lineCap = 'round';
      const rng = new Rng(3131);
      for (let i = 0; i < 16; i++) {
        const a = rng.range(0, TAU);
        const rr = rng.range(0.75, 1.1);
        const px = x + Math.cos(a) * wh.rx * rr;
        const py = y + Math.sin(a) * wh.ry * rr;
        const hh = rng.range(7, 20) * this.sceneScale * lerp(0.7, 1.15, this.season.t);
        const bend = this.wind * 1.4 + Math.sin(this.time * 2 + i) * 0.12;
        ctx.lineWidth = Math.max(0.7, 1.3 * this.sceneScale);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(px + bend * hh * 0.4, py - hh * 0.6, px + bend * hh, py - hh);
        ctx.stroke();
      }
    }

    /** Rain puddles on the plain + snow blanket. */
    drawSurface(ctx) {
      const pal = this.pal.css, G = this.grade;
      const W = this.W;
      for (const p of this.puddles) {
        if (p.fill < 0.04) continue;
        let x = p.x + this.groundScroll * lerp(0.3, 1.4, p.d);
        x = ((x % W) + W) % W;
        const s = this.scaleAt(p.d);
        const y = this.laneY(p.d);
        const rx = p.rx * s * p.fill, ry = rx * 0.26;
        ctx.globalAlpha = 0.72 * p.fill;
        const g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
        g.addColorStop(0, G.css(pal.skyMid, 0.9));
        g.addColorStop(1, G.css(pal.water, 0.8));
        ctx.fillStyle = g;
        fillEllipse(ctx, x, y, rx, ry);
        ctx.strokeStyle = G.rgba('#ffffff', 0.22 * p.fill);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // snow blanket
      if (this.snowCover > 0.02) {
        const a = saturate(this.snowCover);
        ctx.globalAlpha = a * 0.9;
        const g = ctx.createLinearGradient(0, this.horizonY, 0, this.H);
        g.addColorStop(0, 'rgba(236,245,252,0.55)');
        g.addColorStop(0.4, 'rgba(246,251,255,0.85)');
        g.addColorStop(1, 'rgba(255,255,255,0.95)');
        ctx.fillStyle = g;
        ctx.beginPath();
        const top = this.horizonY + (1 - a) * 26;
        ctx.moveTo(0, this.H);
        ctx.lineTo(0, top + 10);
        for (let x = 0; x <= this.W; x += 14) {
          ctx.lineTo(x, top + 8 + fbm1(x * 0.02, 3, 5) * 14 * (1.2 - a));
        }
        ctx.lineTo(this.W, this.H);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    drawBackdrop(ctx, now, afterSky) {
      this.drawSky(ctx);
      this.drawSun(ctx);
      this.clouds.draw(ctx, this);
      if (afterSky) afterSky(ctx);
      this.ridgeCache.draw(ctx, now, 130, (c, w, h) => this.bakeRidges(c, w, h));
      this.birds.draw(ctx, this);
      this.drawPlain(ctx, now);
      this.drawScatter(ctx);
      this.drawWater(ctx);
      this.drawSurface(ctx);
      this.bands[0].draw(ctx, this, this.snowCover);
      this.bands[1].draw(ctx, this, this.snowCover);
    }

    drawForeground(ctx) {
      this.bands[2].draw(ctx, this, this.snowCover);
    }
  }

  Object.assign(S, {
    SeasonManager, Environment, Acacia, CloudLayer, BirdLayer, GrassBand,
    DRY_PALETTE, WET_PALETTE,
  });
})(window);
