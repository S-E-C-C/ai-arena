/* ============================================================================
 * world.js — Seasons, palette blending and the parallax scenery
 * ----------------------------------------------------------------------------
 *  SeasonManager : 60s dry <-> wet rotation with a smooth 3.5s cross-fade
 *  Palette       : one blended colour set per frame (season x weather)
 *  World         : sky / clouds / mountains / far acacias / bushes / ground /
 *                  animated grass / waterhole / climbable trees / birds
 * ==========================================================================*/
(function (root) {
  'use strict';
  const SAV = root.SAV;
  const {
    TAU, clamp, lerp, smoothstep, approach, Rand, rgb,
    mixInto, copyInto, shadeInto, desatInto, ellipse,
  } = SAV;

  /* =======================================================================
   * Season palettes.
   * DRY  : bleached golden grass, dusty washed-out sky, hard warm light.
   * WET  : saturated green flush, deeper blue sky, cooler richer shadows.
   * ===================================================================== */
  const DRY = {
    skyTop: [84, 132, 190], skyMid: [172, 196, 214], skyLow: [238, 212, 168],
    sunCore: [255, 246, 214], sunGlow: [255, 208, 128],
    cloudLit: [255, 246, 228], cloudDark: [206, 186, 172],
    mtnFar: [156, 156, 172], mtnNear: [128, 118, 120],
    treeFar: [134, 116, 90], bush: [146, 126, 80], bark: [94, 76, 58],
    foliage: [150, 140, 84],
    grassFar: [214, 184, 118], grassNear: [176, 140, 78],
    blade: [198, 162, 88], bladeLight: [230, 198, 126],
    soil: [152, 118, 76], soilDark: [112, 84, 54],
    water: [96, 134, 142], haze: [240, 216, 176],
  };
  const WET = {
    skyTop: [58, 112, 188], skyMid: [142, 182, 222], skyLow: [206, 226, 218],
    sunCore: [255, 252, 236], sunGlow: [255, 232, 184],
    cloudLit: [250, 250, 252], cloudDark: [176, 184, 196],
    mtnFar: [112, 134, 152], mtnNear: [78, 104, 98],
    treeFar: [66, 98, 68], bush: [64, 112, 60], bark: [78, 66, 52],
    foliage: [74, 126, 62],
    grassFar: [124, 170, 90], grassNear: [66, 118, 58],
    blade: [116, 172, 80], bladeLight: [162, 204, 108],
    soil: [96, 78, 54], soilDark: [64, 52, 38],
    water: [70, 124, 148], haze: [214, 228, 222],
  };
  const PAL_KEYS = Object.keys(DRY);
  const SKY_KEYS = { skyTop: 1, skyMid: 0.85, skyLow: 0.7, haze: 0.6, cloudLit: 0.45, cloudDark: 0.6 };

  class Palette {
    constructor() {
      for (let i = 0; i < PAL_KEYS.length; i++) this[PAL_KEYS[i]] = [0, 0, 0];
      this._t = [0, 0, 0];
      this.bright = 1;
      this.hazeAmt = 0.3;
      this.grassLen = 1;
    }
    /**
     * Blend DRY->WET by seasonT, then apply the weather grade
     * (brightness, desaturation and a sky tint such as storm-slate or
     * tornado-ochre). All writes are in-place => no per-frame allocation.
     */
    update(seasonT, w) {
      const tmp = this._t;
      for (let i = 0; i < PAL_KEYS.length; i++) {
        const k = PAL_KEYS[i];
        const out = this[k];
        mixInto(out, DRY[k], WET[k], seasonT);
        if (w.desat > 0) desatInto(out, out, w.desat);
        const skyMix = SKY_KEYS[k];
        if (skyMix && w.skyMix > 0) {
          mixInto(out, out, w.skyTint, w.skyMix * skyMix);
        }
        shadeInto(out, copyInto(tmp, out), w.bright);
      }
      this.bright = w.bright;
      this.hazeAmt = lerp(0.46, 0.18, seasonT) + w.fog * 0.5;
      this.grassLen = lerp(1.0, 1.18, seasonT);
    }
  }

  /* =======================================================================
   * SeasonManager — 60 second automatic rotation, manual override allowed.
   * `t` is a continuous 0..1 value (0 = dry, 1 = wet) produced by a
   * smoothstep across TRANSITION seconds, so every colour, every animal
   * behaviour weight and the grass length glide instead of snapping.
   * ===================================================================== */
  const SEASON_LENGTH = 60;
  const SEASON_TRANSITION = 3.5;

  class SeasonManager {
    constructor() {
      this.index = 0;            // 0 = dry, 1 = wet  (current target)
      this.t = 0;                // blended value 0..1
      this.clock = 0;            // seconds inside the current season
      this.transition = 0;       // 0..1 progress of the cross-fade
      this.onChange = null;
    }
    get name() { return this.index === 0 ? 'Dry Season' : 'Wet Season'; }
    get shortName() { return this.index === 0 ? 'DRY' : 'WET'; }
    get remaining() { return Math.max(0, SEASON_LENGTH - this.clock); }
    /** true while the cross-fade is running (used for the UI pulse) */
    get blending() { return this.transition < 1; }

    toggle(manual) {
      this.index = this.index === 0 ? 1 : 0;
      this.clock = 0;
      // Restart the fade from wherever the blend currently is, so repeated
      // fast toggles never pop.
      this.transition = 0;
      this._from = this.t;
      if (this.onChange) this.onChange(this.index, !!manual);
    }
    update(dt) {
      this.clock += dt;
      if (this.clock >= SEASON_LENGTH) this.toggle(false);
      if (this.transition < 1) {
        this.transition = Math.min(1, this.transition + dt / SEASON_TRANSITION);
        const from = this._from === undefined ? 1 - this.index : this._from;
        this.t = lerp(from, this.index, smoothstep(this.transition));
      } else {
        this.t = this.index;
      }
    }
  }

  /* =======================================================================
   * World — all scenery. Geometry is generated once per resize with a seeded
   * RNG (stable art), then only cheap transforms happen per frame.
   * ===================================================================== */
  const CLOUD_SPRITE_W = 180, CLOUD_SPRITE_H = 110;
  const BLEED = 10;        // overdraw margin that absorbs the camera shake

  class World {
    constructor() {
      this.rand = new Rand(20260117);
      this.pal = new Palette();
      this.drift = { mtnFar: 0, mtnNear: 0, treeFar: 0, bush: 0, cloudFar: 0, cloudNear: 0 };
      this.clouds = [];
      this.farTrees = [];
      this.bushes = [];
      this.blades = [];
      this.fgBlades = [];
      this.specks = [];
      this.trees = [];
      this.herd = [];
      this.birds = [];
      this.bladeCols = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
      this.ripples = [];
      for (let i = 0; i < 14; i++) this.ripples.push({ x: 0, y: 0, r: 0, max: 1, a: 0 });
      this.ridgeFar = new Float32Array(97);
      this.ridgeNear = new Float32Array(97);
      this.cloudSprites = [null, null, null];
      this._spriteTimer = 9;
      this._spriteKey = '';
      this.water = { x: 0, y: 0, rx: 0, ry: 0, z: 0.42 };
      this.flash = 0; // lightning sky flash, pushed in by the weather manager
      this._sunSprite = null;
    }

    /* ----------------------------------------------------------- generate */
    generate(env) {
      const r = (this.rand = new Rand(20260117));
      const W = env.W, H = env.H, S = env.scale;

      /* periodic mountain ridges: last sample == first sample so the
         horizontal drift can wrap seamlessly forever */
      for (let pass = 0; pass < 2; pass++) {
        const arr = pass === 0 ? this.ridgeFar : this.ridgeNear;
        const n = arr.length;
        for (let i = 0; i < n - 1; i++) {
          const u = i / (n - 1);
          arr[i] =
            0.5 +
            0.5 * Math.sin(u * TAU * (pass ? 3 : 2) + pass * 1.7) * 0.55 +
            0.26 * Math.sin(u * TAU * (pass ? 7 : 5) + 2.1) +
            0.13 * Math.sin(u * TAU * (pass ? 13 : 11) + 0.6) +
            r.jit(0.05);
        }
        arr[n - 1] = arr[0];
      }

      /* clouds — two parallax layers */
      this.clouds.length = 0;
      for (let i = 0; i < 16; i++) {
        const near = i % 2 === 0;
        this.clouds.push({
          x: r.range(-0.1, 1.15) * W,
          y: r.range(0.03, near ? 0.3 : 0.2) * H,
          s: r.range(near ? 0.55 : 0.3, near ? 1.0 : 0.6),
          near: near,
          flip: r.sign(),
          sprite: r.int(0, 2),
          alpha: 0,
          target: 0,
          order: r.next(),
        });
      }

      const horizon = env.horizonY;
      const gTop = env.groundTop, gBot = env.groundBottom;

      /* far acacia silhouettes just under the horizon */
      this.farTrees.length = 0;
      const ftCount = Math.round(clamp(W / 150, 5, 14));
      for (let i = 0; i < ftCount; i++) {
        this.farTrees.push({
          x: r.range(0, W + 240),
          y: horizon + r.range(-1, 10) * S,
          s: r.range(0.5, 1.1) * S,
          lean: r.jit(0.1),
        });
      }

      /* bush band between horizon and the animal stage */
      this.bushes.length = 0;
      const bCount = Math.round(clamp(W / 110, 6, 18));
      for (let i = 0; i < bCount; i++) {
        this.bushes.push({
          x: r.range(0, W + 240),
          y: gTop + r.range(-6, 16) * S,
          s: r.range(0.6, 1.3) * S,
          seed: r.next(),
        });
      }

      /* ------------------------------------------------ waterhole (static) */
      this.water.x = W * 0.46;
      this.water.z = 0.3;
      this.water.y = gTop + (gBot - gTop) * this.water.z;
      this.water.rx = clamp(W * 0.17, 70, 260);
      this.water.ry = this.water.rx * 0.2;

      /* ------------------------------------- climbable acacias (foreground)
         These sit in the animal plane and never drift, so a leopard can latch
         onto a trunk and climb it without the tree sliding away. */
      this.trees.length = 0;
      const treeSpots = W < 520 ? [0.17, 0.78] : [0.14, 0.62, 0.9];
      for (let i = 0; i < treeSpots.length; i++) {
        const z = i === 1 ? 0.62 : 0.78 - i * 0.1;
        const y = gTop + (gBot - gTop) * clamp(z, 0.2, 0.95);
        const h = clamp(H * 0.3, 70, 230) * lerp(0.8, 1.15, z);
        const t = {
          x: W * treeSpots[i], z: z, y: y, h: h,
          trunkW: h * 0.085, branches: [], canopy: [],
          climbTop: h * 0.62, swayPhase: r.range(0, TAU),
        };
        /* branch skeleton: two main forks + sub-forks */
        const forkY = -h * 0.52;
        for (let b = 0; b < 2; b++) {
          const dir = b === 0 ? -1 : 1;
          const bx = dir * h * r.range(0.22, 0.32), by = forkY - h * r.range(0.1, 0.18);
          t.branches.push({ x1: 0, y1: forkY + h * 0.14, x2: bx, y2: by, w: h * 0.05 });
          for (let c = 0; c < 2; c++) {
            t.branches.push({
              x1: bx * 0.6, y1: by + h * 0.05,
              x2: bx * r.range(1.1, 1.6), y2: by - h * r.range(0.02, 0.1),
              w: h * 0.028,
            });
          }
        }
        /* flat-topped acacia canopy: layered squashed ellipses */
        for (let c = 0; c < 7; c++) {
          const front = c >= 5;
          t.canopy.push({
            x: r.jit(h * 0.42), y: -h * r.range(0.62, 0.78),
            rx: h * r.range(0.22, 0.36), ry: h * r.range(0.055, 0.1),
            front: front, shade: r.range(0.78, 1.12),
          });
        }
        this.trees.push(t);
      }

      /* ------------------------------------------------------ grass blades */
      const q = env.quality;
      this.blades.length = 0;
      const bladeCount = Math.round(clamp((W / 4.2) * q, 50, 460));
      for (let i = 0; i < bladeCount; i++) {
        const z = Math.pow(r.next(), 0.75);
        this.blades.push({
          x: r.range(-10, W + 10),
          z: z,
          h: r.range(7, 20) * lerp(0.55, 1.25, z) * S,
          lean: r.jit(5) * S,
          phase: r.range(0, TAU),
          ci: r.int(0, 3),
          pri: r.next(),            // adaptive quality thins the field evenly
        });
      }
      this.blades.sort((a, b) => a.z - b.z);

      this.fgBlades.length = 0;
      const fgCount = Math.round(clamp((W / 7) * q, 26, 220));
      for (let i = 0; i < fgCount; i++) {
        this.fgBlades.push({
          x: r.range(-20, W + 20),
          z: r.range(0.98, 1.3),
          h: r.range(20, 46) * S,
          lean: r.jit(9) * S,
          phase: r.range(0, TAU),
          ci: r.int(0, 3),
          pri: r.next(),
        });
      }

      /* ground texture specks (pebbles, dry twigs).
         Bucketed into 3 opacity groups so the whole field costs 3 fills
         per frame instead of one fill per speck. */
      this.specks.length = 0;
      const sCount = Math.round(clamp(W / 6, 40, 320));
      for (let i = 0; i < sCount; i++) {
        const z = r.next();
        this.specks.push({
          x: r.range(0, W), y: gTop + (gBot + H * 0.12 - gTop) * z,
          w: r.range(1.5, 7) * S * (0.5 + z), b: r.int(0, 2),
        });
      }

      /* distant grazing herd silhouettes (wildebeest / gazelle) */
      this.herd.length = 0;
      const hCount = W < 480 ? 5 : 9;
      for (let i = 0; i < hCount; i++) {
        this.herd.push({
          x: r.range(0, W), y: horizon + r.range(4, 22) * S,
          s: r.range(0.5, 0.95) * S, speed: r.range(2, 7),
          phase: r.range(0, TAU), kind: r.int(0, 1),
        });
      }

      /* birds */
      this.birds.length = 0;
      for (let i = 0; i < 7; i++) {
        this.birds.push({
          x: r.range(0, W), y: r.range(0.08, 0.34) * H,
          s: r.range(0.6, 1.3) * S, speed: r.range(18, 42),
          phase: r.range(0, TAU), alpha: 0,
        });
      }
      this._spriteKey = '';
    }

    /* ------------------------------------------------------------- update */
    update(dt, env) {
      const w = env.weather;
      const windAbs = Math.abs(env.wind);
      const panBase = 7 + windAbs * 16;
      const d = this.drift;
      d.mtnFar += panBase * 0.06 * dt;
      d.mtnNear += panBase * 0.14 * dt;
      d.treeFar += panBase * 0.3 * dt;
      d.bush += panBase * 0.5 * dt;
      d.cloudFar += (12 + env.wind * 55) * dt;
      d.cloudNear += (26 + env.wind * 130) * dt;

      /* cloud coverage: each cloud fades in/out instead of popping, which
         doubles as the weather cross-fade for the sky */
      const cov = w.cloud;
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        c.target = c.order < cov ? clamp((cov - c.order) * 3.2, 0.15, 1) : 0;
        c.alpha = approach(c.alpha, c.target, 1.1, dt);
        const sp = c.near ? d.cloudNear : d.cloudFar;
        c.sx = ((c.x + sp) % (env.W + 420)) - 210;
      }

      /* birds only when the sky is reasonably clear */
      const birdTarget = clamp(1 - cov * 1.7, 0, 1) * (1 - w.rain * 0.5);
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        b.alpha = approach(b.alpha, birdTarget, 0.6, dt);
        b.x += (b.speed + env.wind * 40) * dt;
        b.phase += dt * (6 + b.s);
        if (b.x > env.W + 40) b.x = -40;
      }

      /* distant herd slowly grazes across the horizon */
      for (let i = 0; i < this.herd.length; i++) {
        const h = this.herd[i];
        h.x += h.speed * dt * (0.4 + env.seasonT * 0.9);
        h.phase += dt * 2;
        if (h.x > env.W + 30) h.x = -30;
      }

      /* waterhole ripples (pooled fixed array, never grows) */
      for (let i = 0; i < this.ripples.length; i++) {
        const rp = this.ripples[i];
        if (rp.a <= 0) continue;
        rp.r += dt * rp.max * 0.6;
        rp.a -= dt * 0.7;
      }
      /* rain dimples the waterhole */
      if (w.rain > 0.2 && Math.random() < w.rain * dt * 14) {
        this.spawnRipple(
          this.water.x + (Math.random() * 2 - 1) * this.water.rx * 0.9,
          this.water.y + (Math.random() * 2 - 1) * this.water.ry * 0.7,
          this.water.rx * 0.22
        );
      }
      this.flash = Math.max(0, this.flash - dt * 3.4);
    }

    spawnRipple(x, y, max) {
      let best = -1, bestA = 1e9;
      for (let i = 0; i < this.ripples.length; i++) {
        const rp = this.ripples[i];
        if (rp.a <= 0) { best = i; break; }
        if (rp.a < bestA) { bestA = rp.a; best = i; }
      }
      const rp = this.ripples[best];
      rp.x = x; rp.y = y; rp.r = 1; rp.max = max; rp.a = 0.8;
    }

    /** y of the ground plane for a given depth 0..1 */
    groundY(env, z) {
      return env.groundTop + (env.groundBottom - env.groundTop) * z;
    }

    /* ======================================================== sprite cache
     * The cumulus sprites are regenerated at most ~5x/second and only when
     * the palette actually moved. Clouds then cost one drawImage each
     * instead of a dozen radial gradients.
     * =================================================================== */
    ensureSprites(dt) {
      this._spriteTimer += dt;
      const p = this.pal;
      const key =
        ((p.cloudDark[0] / 12) | 0) + ':' + ((p.cloudDark[2] / 12) | 0) + ':' +
        ((p.cloudLit[0] / 12) | 0) + ':' + ((p.cloudLit[1] / 12) | 0);
      if (this.cloudSprites[0] && (key === this._spriteKey || this._spriteTimer < 0.2)) return;
      this._spriteTimer = 0;
      this._spriteKey = key;
      const r = new Rand(777);
      for (let s = 0; s < 3; s++) {
        let cv = this.cloudSprites[s];
        if (!cv) {
          cv = document.createElement('canvas');
          cv.width = CLOUD_SPRITE_W; cv.height = CLOUD_SPRITE_H;
          this.cloudSprites[s] = cv;
        }
        const c = cv.getContext('2d');
        c.clearRect(0, 0, CLOUD_SPRITE_W, CLOUD_SPRITE_H);
        const puffs = 7 + s;
        for (let i = 0; i < puffs; i++) {
          const u = i / (puffs - 1);
          const px = 26 + u * (CLOUD_SPRITE_W - 52) + r.jit(10);
          const bulge = Math.sin(u * Math.PI);
          const py = CLOUD_SPRITE_H * 0.68 - bulge * CLOUD_SPRITE_H * (0.2 + s * 0.05) + r.jit(5);
          const rad = (16 + bulge * 26 + r.jit(5)) * (0.85 + s * 0.08);
          const g = c.createRadialGradient(px, py - rad * 0.35, rad * 0.1, px, py, rad);
          g.addColorStop(0, rgb(p.cloudLit, 0.95));
          g.addColorStop(0.45, rgb(p.cloudLit, 0.6));
          g.addColorStop(0.8, rgb(p.cloudDark, 0.34));
          g.addColorStop(1, rgb(p.cloudDark, 0));
          c.fillStyle = g;
          c.beginPath();
          c.arc(px, py, rad, 0, TAU);
          c.fill();
        }
        /* flat shaded base */
        const g2 = c.createLinearGradient(0, CLOUD_SPRITE_H * 0.55, 0, CLOUD_SPRITE_H * 0.82);
        g2.addColorStop(0, rgb(p.cloudDark, 0));
        g2.addColorStop(1, rgb(p.cloudDark, 0.3));
        c.fillStyle = g2;
        c.beginPath();
        c.ellipse(CLOUD_SPRITE_W * 0.5, CLOUD_SPRITE_H * 0.7, CLOUD_SPRITE_W * 0.4, CLOUD_SPRITE_H * 0.14, 0, 0, TAU);
        c.fill();
      }
    }

    /* ============================================================ drawing */
    drawSky(ctx, env) {
      const p = this.pal, W = env.W, H = env.H;
      const g = ctx.createLinearGradient(0, 0, 0, env.horizonY + H * 0.08);
      g.addColorStop(0, rgb(p.skyTop));
      g.addColorStop(0.55, rgb(p.skyMid));
      g.addColorStop(1, rgb(p.skyLow));
      ctx.fillStyle = g;
      /* BLEED: the tornado shakes the camera, so every full-screen fill is
         drawn slightly oversized — otherwise the shake would expose the
         canvas edge for a frame. */
      ctx.fillRect(-BLEED, -BLEED, W + BLEED * 2, env.horizonY + H * 0.09 + BLEED);

      /* sun / diffuse light source */
      const sunA = clamp(1 - env.weather.cloud * 1.15, 0, 1);
      const sx = W * 0.76, sy = env.horizonY * (0.34 - env.seasonT * 0.06);
      const sr = clamp(H * 0.055, 12, 46);
      if (sunA > 0.02) {
        const gg = ctx.createRadialGradient(sx, sy, sr * 0.2, sx, sy, sr * 7);
        gg.addColorStop(0, rgb(p.sunGlow, 0.55 * sunA));
        gg.addColorStop(0.35, rgb(p.sunGlow, 0.16 * sunA));
        gg.addColorStop(1, rgb(p.sunGlow, 0));
        ctx.fillStyle = gg;
        ctx.fillRect(sx - sr * 7, sy - sr * 7, sr * 14, sr * 14);
        ctx.fillStyle = rgb(p.sunCore, 0.95 * sunA);
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, TAU);
        ctx.fill();
        /* dry-season light shafts */
        if (env.seasonT < 0.5) {
          ctx.save();
          ctx.globalAlpha = (1 - env.seasonT * 2) * 0.1 * sunA;
          ctx.strokeStyle = rgb(p.sunCore);
          ctx.lineWidth = Math.max(1, H * 0.012);
          for (let i = 0; i < 7; i++) {
            const a = -1.2 + i * 0.34 + Math.sin(env.time * 0.2 + i) * 0.03;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + Math.cos(a) * H, sy + Math.sin(a) * H);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    drawClouds(ctx, env, near) {
      const cs = this.cloudSprites;
      if (!cs[0]) return;
      const H = env.H;
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        if (c.alpha <= 0.01 || c.near !== near) continue;
        const w = CLOUD_SPRITE_W * c.s * clamp(H / 420, 0.45, 1.5);
        const h = CLOUD_SPRITE_H * c.s * clamp(H / 420, 0.45, 1.5);
        ctx.save();
        ctx.globalAlpha = c.alpha;
        ctx.translate(c.sx, c.y);
        ctx.scale(c.flip, 1);
        ctx.drawImage(cs[c.sprite], -w / 2, -h / 2, w, h);
        if (this.flash > 0.01) {
          /* lightning lights the cloud deck from the inside */
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = this.flash * 0.5 * c.alpha;
          ctx.drawImage(cs[c.sprite], -w / 2, -h / 2, w, h);
        }
        ctx.restore();
      }
    }

    sampleRidge(arr, u) {
      const n = arr.length - 1;
      let f = u * n;
      f = f - Math.floor(f / n) * n;
      const i = f | 0;
      const frac = f - i;
      const a = arr[i], b = arr[i + 1 > n ? 0 : i + 1];
      return a + (b - a) * frac;
    }

    drawMountains(ctx, env) {
      const p = this.pal, W = env.W, H = env.H;
      const horizon = env.horizonY;
      for (let pass = 0; pass < 2; pass++) {
        const arr = pass === 0 ? this.ridgeFar : this.ridgeNear;
        const col = pass === 0 ? p.mtnFar : p.mtnNear;
        const drift = pass === 0 ? this.drift.mtnFar : this.drift.mtnNear;
        const amp = (pass === 0 ? 0.1 : 0.072) * H;
        const base = horizon + (pass === 0 ? -H * 0.012 : H * 0.012);
        const period = W + 360;
        const steps = Math.max(24, Math.min(90, (W / 12) | 0));
        ctx.beginPath();
        ctx.moveTo(-4, base + 4);
        for (let i = 0; i <= steps; i++) {
          const x = -4 + (i / steps) * (W + 8);
          const u = (x + drift) / period;
          ctx.lineTo(x, base - this.sampleRidge(arr, u) * amp);
        }
        ctx.lineTo(W + 4, base + 4);
        ctx.closePath();
        const g = ctx.createLinearGradient(0, base - amp * 1.3, 0, base + 4);
        g.addColorStop(0, rgb(col, pass === 0 ? 0.72 : 0.92));
        g.addColorStop(1, rgb(p.haze, pass === 0 ? 0.5 : 0.25));
        ctx.fillStyle = g;
        ctx.fill();
      }
      /* horizon haze — hides the ridge feet and sells the depth */
      const hz = ctx.createLinearGradient(0, horizon - H * 0.08, 0, horizon + H * 0.035);
      hz.addColorStop(0, rgb(p.haze, 0));
      hz.addColorStop(0.75, rgb(p.haze, this.pal.hazeAmt * 0.85));
      hz.addColorStop(1, rgb(p.haze, this.pal.hazeAmt * 0.35));
      ctx.fillStyle = hz;
      ctx.fillRect(0, horizon - H * 0.08, W, H * 0.12);
    }

    drawFarTrees(ctx, env) {
      const p = this.pal, W = env.W;
      const period = W + 240;
      ctx.fillStyle = rgb(p.treeFar, 0.65);
      for (let i = 0; i < this.farTrees.length; i++) {
        const t = this.farTrees[i];
        const x = ((t.x - this.drift.treeFar) % period + period) % period - 120;
        const h = 16 * t.s;
        ctx.save();
        ctx.translate(x, t.y);
        ctx.fillRect(-0.7 * t.s, -h, 1.5 * t.s, h);
        ctx.beginPath();
        ctx.ellipse(t.lean * h, -h, h * 0.62, h * 0.17, 0, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(t.lean * h * 0.6, -h * 1.18, h * 0.4, h * 0.13, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      /* grazing silhouettes on the horizon line */
      for (let i = 0; i < this.herd.length; i++) {
        const h = this.herd[i];
        const s = h.s * 3.2;
        ctx.save();
        ctx.translate(h.x, h.y + Math.sin(h.phase) * 0.3);
        ctx.fillStyle = rgb(p.mtnNear, 0.55);
        ctx.beginPath();
        ctx.ellipse(0, -s * 0.9, s, s * 0.52, 0, 0, TAU);
        ctx.fill();
        ctx.fillRect(-s * 0.7, -s * 0.9, s * 0.25, s * 0.95);
        ctx.fillRect(s * 0.45, -s * 0.9, s * 0.25, s * 0.95);
        if (h.kind === 0) {
          ctx.beginPath();
          ctx.ellipse(-s * 1.0, -s * 1.45, s * 0.34, s * 0.26, -0.4, 0, TAU);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.ellipse(s * 1.05, -s * 1.5, s * 0.3, s * 0.22, 0.5, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    drawGround(ctx, env) {
      const p = this.pal, W = env.W, H = env.H;
      const top = env.horizonY;
      const g = ctx.createLinearGradient(0, top, 0, H);
      g.addColorStop(0, rgb(p.grassFar));
      g.addColorStop(0.42, rgb(p.grassNear));
      g.addColorStop(1, rgb(p.soilDark));
      ctx.fillStyle = g;
      ctx.fillRect(-BLEED, top - 1, W + BLEED * 2, H - top + 1 + BLEED);

      /* subtle lateral bands (worn tracks / drainage) */
      ctx.save();
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = rgb(p.soil);
      for (let i = 0; i < 6; i++) {
        const y = top + (H - top) * (0.14 + i * 0.15);
        const hh = (H - top) * 0.035;
        ctx.beginPath();
        ctx.ellipse(W * (0.2 + 0.14 * i), y, W * 0.5, hh, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      /* pebbles / twigs — 3 batched passes */
      const sp = this.specks;
      for (let b = 0; b < 3; b++) {
        let started = false;
        for (let i = 0; i < sp.length; i++) {
          const s = sp[i];
          if (s.b !== b || s.y > H + 4) continue;
          if (!started) { ctx.beginPath(); started = true; }
          ctx.moveTo(s.x + s.w, s.y);
          ctx.ellipse(s.x, s.y, s.w, s.w * 0.34, 0, 0, TAU);
        }
        if (started) {
          ctx.fillStyle = rgb(p.soilDark, 0.07 + b * 0.06);
          ctx.fill();
        }
      }

      /* rain wetness: darken + a wide specular sheen */
      if (env.wetness > 0.01) {
        ctx.fillStyle = 'rgba(26,38,58,' + (0.22 * env.wetness).toFixed(3) + ')';
        ctx.fillRect(-BLEED, top, W + BLEED * 2, H - top + BLEED);
        const sh = ctx.createLinearGradient(0, env.groundTop, 0, H);
        sh.addColorStop(0, 'rgba(200,220,255,0)');
        sh.addColorStop(1, 'rgba(200,220,255,' + (0.1 * env.wetness).toFixed(3) + ')');
        ctx.fillStyle = sh;
        ctx.fillRect(0, env.groundTop, W, H - env.groundTop);
      }
    }

    drawSnowCover(ctx, env) {
      const sc = env.snowCover;
      if (sc <= 0.01) return;
      const W = env.W, H = env.H;
      const top = env.horizonY + (1 - sc) * 10;
      ctx.save();
      ctx.globalAlpha = clamp(sc, 0, 1) * 0.92;
      const g = ctx.createLinearGradient(0, top, 0, H);
      g.addColorStop(0, 'rgba(238,244,252,0.75)');
      g.addColorStop(0.3, 'rgba(250,252,255,0.9)');
      g.addColorStop(1, 'rgba(226,236,250,0.98)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-BLEED, H + BLEED);
      ctx.lineTo(-BLEED, top + 6);
      const steps = Math.max(10, (W / 26) | 0);
      for (let i = 0; i <= steps; i++) {
        const x = -BLEED + (i / steps) * (W + BLEED * 2);
        const y = top + Math.sin(i * 1.7) * 3 + Math.sin(i * 0.6) * 4 * sc;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W + BLEED, H + BLEED);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawWater(ctx, env) {
      const p = this.pal;
      const w = this.water;
      /* dry season shrinks the waterhole and exposes a cracked mud ring */
      const shrink = lerp(0.62, 1.1, env.seasonT) + env.wetness * 0.12;
      const rx = w.rx * shrink, ry = w.ry * shrink;
      if (rx < 4) return;
      ctx.save();
      /* mud ring */
      ctx.fillStyle = rgb(p.soilDark, 0.5);
      ellipse(ctx, w.x, w.y, rx * 1.22, ry * 1.5);
      ctx.fill();
      ctx.fillStyle = rgb(p.soil, 0.55);
      ellipse(ctx, w.x, w.y, rx * 1.1, ry * 1.28);
      ctx.fill();
      /* water body reflecting the sky */
      const g = ctx.createLinearGradient(0, w.y - ry, 0, w.y + ry);
      g.addColorStop(0, rgb(p.skyMid, 0.95));
      g.addColorStop(0.5, rgb(p.water, 0.95));
      g.addColorStop(1, rgb(p.water, 1));
      ctx.fillStyle = g;
      ellipse(ctx, w.x, w.y, rx, ry);
      ctx.fill();
      /* animated glints */
      ctx.globalAlpha = 0.5 * clamp(1 - env.weather.cloud, 0.12, 1);
      ctx.strokeStyle = rgb(p.sunCore);
      ctx.lineWidth = Math.max(1, ry * 0.08);
      for (let i = 0; i < 5; i++) {
        const t = env.time * 0.6 + i;
        const yy = w.y + Math.sin(i * 1.3) * ry * 0.55;
        const ww = rx * (0.18 + 0.1 * Math.sin(t));
        const xx = w.x + Math.sin(t * 0.7 + i) * rx * 0.5;
        ctx.beginPath();
        ctx.moveTo(xx - ww, yy);
        ctx.lineTo(xx + ww, yy);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      /* ripples */
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      for (let i = 0; i < this.ripples.length; i++) {
        const rp = this.ripples[i];
        if (rp.a <= 0) continue;
        ctx.globalAlpha = clamp(rp.a, 0, 1) * 0.5;
        ctx.lineWidth = Math.max(0.6, 1.4 * env.scale);
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.3, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();

      /* reeds on the far bank */
      ctx.save();
      ctx.strokeStyle = rgb(p.foliage, 0.85);
      ctx.lineWidth = Math.max(1, 1.6 * env.scale);
      for (let i = 0; i < 16; i++) {
        const u = i / 15;
        const x = w.x - rx + u * rx * 2 + Math.sin(i * 3.1) * 4;
        const h = (10 + Math.sin(i * 2.3) * 6) * env.scale * (1 + env.seasonT * 0.5);
        const sway = Math.sin(env.time * 1.6 + i) * 2 * (1 + env.wind * 3);
        ctx.beginPath();
        ctx.moveTo(x, w.y - ry * 0.8);
        ctx.quadraticCurveTo(x + sway * 0.4, w.y - ry - h * 0.6, x + sway, w.y - ry - h);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** blade colours for this frame (4 buckets => 4 strokeStyle changes) */
    updateBladeColours() {
      const p = this.pal;
      for (let i = 0; i < 4; i++) {
        mixInto(this.bladeCols[i], p.blade, p.bladeLight, i / 3);
      }
    }

    /** shared sway maths so grass, reeds and trees all agree on the wind */
    swayAt(env, x, phase, h) {
      const gust = 1 + 0.35 * Math.sin(env.time * 0.7 + x * 0.004) + 0.2 * Math.sin(env.time * 0.23);
      let s = Math.sin(env.time * (1.4 + env.wind * 2.2) + phase + x * 0.012) *
        (1.2 + env.wind * 9) * gust * (h * 0.055);
      s += env.wind * h * 0.22;
      /* tornado drags the grass towards the funnel */
      if (env.tornado && env.tornado.strength > 0.01) {
        const dx = env.tornado.x - x;
        const pull = clamp(1 - Math.abs(dx) / (env.tornado.radius * 7), 0, 1);
        s += Math.sign(dx) * pull * pull * h * 0.5 * env.tornado.strength;
      }
      return s;
    }

    drawBlades(ctx, env, list, alphaMul) {
      const n = list.length;
      if (!n) return;
      ctx.save();
      ctx.lineCap = 'round';
      const len = this.pal.grassLen;
      for (let c = 0; c < 4; c++) {
        ctx.strokeStyle = rgb(this.bladeCols[c], alphaMul);
        ctx.lineWidth = Math.max(0.7, 1.3 * env.scale);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const b = list[i];
          if (b.ci !== c) continue;
          /* adaptive quality: thin the grass field uniformly, not by region */
          if (b.pri > env.quality) continue;
          const y = this.groundY(env, b.z);
          if (y > env.H + 50) continue;
          const h = b.h * len;
          const s = this.swayAt(env, b.x, b.phase, h);
          ctx.moveTo(b.x, y);
          ctx.quadraticCurveTo(b.x + s * 0.4, y - h * 0.6, b.x + s + b.lean, y - h);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    drawBushes(ctx, env) {
      const p = this.pal, W = env.W;
      const period = W + 240;
      for (let i = 0; i < this.bushes.length; i++) {
        const b = this.bushes[i];
        const x = ((b.x - this.drift.bush) % period + period) % period - 120;
        const s = b.s * 13;
        const sway = Math.sin(env.time * 1.1 + b.seed * 9) * env.wind * 4;
        ctx.save();
        ctx.translate(x + sway, b.y);
        ctx.fillStyle = rgb(p.bush, 0.92);
        for (let k = 0; k < 4; k++) {
          const a = k * 1.4 + b.seed * 6;
          ctx.beginPath();
          ctx.ellipse(Math.cos(a) * s * 0.5, -s * 0.5 + Math.sin(a) * s * 0.22,
            s * 0.52, s * 0.4, 0, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = rgb(p.foliage, 0.5);
        ctx.beginPath();
        ctx.ellipse(-s * 0.15, -s * 0.72, s * 0.4, s * 0.24, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }

    /* -------------------------------------------------- climbable acacias */
    drawTree(ctx, env, t, front) {
      const p = this.pal;
      const sway = Math.sin(env.time * 0.9 + t.swayPhase) * (0.012 + env.wind * 0.06);
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.rotate(sway * 0.35);
      if (!front) {
        /* shadow */
        ctx.fillStyle = 'rgba(0,0,0,' + (0.16 * clamp(1 - env.weather.cloud * 0.7, 0.2, 1)).toFixed(3) + ')';
        ctx.beginPath();
        ctx.ellipse(t.h * 0.12, 0, t.h * 0.42, t.h * 0.055, 0, 0, TAU);
        ctx.fill();
        /* trunk */
        const g = ctx.createLinearGradient(-t.trunkW, 0, t.trunkW, 0);
        g.addColorStop(0, rgb(p.bark, 1));
        g.addColorStop(0.45, rgb(p.bark, 1));
        g.addColorStop(1, 'rgba(0,0,0,0.35)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(-t.trunkW, 0);
        ctx.quadraticCurveTo(-t.trunkW * 0.42, -t.h * 0.3, -t.trunkW * 0.3, -t.h * 0.56);
        ctx.lineTo(t.trunkW * 0.3, -t.h * 0.56);
        ctx.quadraticCurveTo(t.trunkW * 0.5, -t.h * 0.3, t.trunkW, 0);
        ctx.closePath();
        ctx.fill();
        /* branches */
        ctx.strokeStyle = rgb(p.bark, 1);
        ctx.lineCap = 'round';
        for (let i = 0; i < t.branches.length; i++) {
          const b = t.branches[i];
          ctx.lineWidth = b.w;
          ctx.beginPath();
          ctx.moveTo(b.x1, b.y1);
          ctx.quadraticCurveTo((b.x1 + b.x2) * 0.5, b.y1 - t.h * 0.06, b.x2, b.y2);
          ctx.stroke();
        }
      }
      /* canopy: back clusters first, 2 front clusters after the animals so a
         perched leopard reads as sitting *inside* the tree */
      const tmp = this._tmpCol || (this._tmpCol = [0, 0, 0]);
      for (let i = 0; i < t.canopy.length; i++) {
        const c = t.canopy[i];
        if (c.front !== front) continue;
        shadeInto(tmp, p.foliage, c.shade);
        ctx.fillStyle = rgb(tmp, front ? 0.93 : 1);
        ctx.beginPath();
        ctx.ellipse(c.x + sway * 40, c.y, c.rx, c.ry, 0, 0, TAU);
        ctx.fill();
        /* rim light on the sunward side */
        shadeInto(tmp, p.foliage, c.shade * 1.45);
        ctx.fillStyle = rgb(tmp, 0.5);
        ctx.beginPath();
        ctx.ellipse(c.x + sway * 40 + c.rx * 0.12, c.y - c.ry * 0.45, c.rx * 0.72, c.ry * 0.4, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    drawTrees(ctx, env, front) {
      for (let i = 0; i < this.trees.length; i++) this.drawTree(ctx, env, this.trees[i], front);
    }

    drawBirds(ctx, env) {
      const p = this.pal;
      ctx.save();
      ctx.strokeStyle = rgb(p.mtnNear, 0.8);
      ctx.lineCap = 'round';
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        if (b.alpha <= 0.02) continue;
        const flap = Math.sin(b.phase) * 0.6;
        const s = b.s * 5;
        ctx.globalAlpha = b.alpha * 0.75;
        ctx.lineWidth = Math.max(0.8, b.s);
        ctx.beginPath();
        ctx.moveTo(b.x - s, b.y + flap * s * 0.6);
        ctx.quadraticCurveTo(b.x - s * 0.3, b.y - flap * s * 0.5, b.x, b.y);
        ctx.quadraticCurveTo(b.x + s * 0.3, b.y - flap * s * 0.5, b.x + s, b.y + flap * s * 0.6);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** heat shimmer: dry season + clear sky only */
    drawHeatShimmer(ctx, env) {
      const amt = (1 - env.seasonT) * clamp(1 - env.weather.cloud * 1.6, 0, 1) * (1 - env.wetness);
      if (amt < 0.05) return;
      const W = env.W, H = env.H;
      ctx.save();
      ctx.globalAlpha = amt * 0.14;
      ctx.fillStyle = rgb(this.pal.haze);
      const band = H * 0.05;
      for (let i = 0; i < 5; i++) {
        const y = env.horizonY - band * 0.4 + i * band * 0.34;
        const off = Math.sin(env.time * 2.2 + i * 1.7) * 3;
        ctx.beginPath();
        ctx.ellipse(W * 0.5 + off, y, W * 0.6, band * 0.16, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  SAV.SeasonManager = SeasonManager;
  SAV.World = World;
  SAV.Palette = Palette;
  SAV.SEASON_LENGTH = SEASON_LENGTH;
})(window);
