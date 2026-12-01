/* ==========================================================================
 * world.js — World: owns every subsystem, the camera/parallax model,
 *            the per-frame update order and the layered render pipeline.
 *
 * Coordinate system: virtual "world units". The canvas is scaled so that the
 * scene is REF_H units tall (landscape) — the plain is always GROUND_H units
 * deep and the world simply gets wider/narrower with the aspect ratio. This
 * keeps animals the same relative size from a 320×200 iframe to 4K.
 *
 *   depth z ∈ [0,1]   0 = horizon … 1 = front edge of the plain
 *   y      = horizonY + z·groundH
 *   scale  = depthScale(z)      (perspective)
 *   screenX = x − cam.x·par(z)  (parallax: near things shift more)
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { clamp, lerp, damp, approach } = SV.math;
  const { rgb } = SV.color;

  const REF_H = 560;
  const REF_W = 640; // portrait screens: never narrower than 640 world units
  const GROUND_H = 250;

  class World {
    constructor() {
      this.time = 0;
      this.W = 1000;
      this.H = REF_H;
      this.groundH = GROUND_H;
      this.horizonY = REF_H - GROUND_H;
      this.scale = 1;
      this.dpr = 1;
      this.cssW = 1000;
      this.cssH = REF_H;
      this.margin = 240; // off-screen run-out before an animal wraps around
      this.period = this.W + 2 * this.margin;
      this.cam = { x: 0, shake: 0, shakeX: 0, shakeY: 0 };
      this.pointer = { x: 0, active: false, px: -1, py: -1 };
      this.debug = false;
      this.showMoods = false;
      this.hovered = null;
      this.selected = null;
      this.selectT = 0;

      this.season = new SV.SeasonManager(60);
      this.particles = new SV.ParticleSystem(this);
      this.mods = {};
      for (const sp in SV.SPECIES_WEATHER_MODS) {
        this.mods[sp] = {};
        for (const k of SV.MOD_KEYS) this.mods[sp][k] = 1;
      }
      this.weather = new SV.WeatherManager(this);
      this.season.on('change', () => this.weather.onSeasonChange());

      // background layers
      this.sky = new SV.Sky(this);
      this.cloudsFar = new SV.CloudLayer(this, { count: 9, yMin: 0.14, yMax: 0.5, scaleMin: 0.42, scaleMax: 0.78, speed: 5, parallax: 0.05, alpha: 0.82, seed: 11 });
      this.cloudsNear = new SV.CloudLayer(this, { count: 8, yMin: 0.2, yMax: 0.42, scaleMin: 0.8, scaleMax: 1.3, speed: 9, parallax: 0.12, alpha: 0.95, seed: 23 });
      this.terrain = new SV.Terrain(this);
      this.ground = new SV.Ground(this);
      this.pond = new SV.Waterhole(this);
      this.puddles = new SV.PuddleField(this);
      this.grass = new SV.GrassField(this);
      this.birds = new SV.BirdSystem(this);

      this.trees = [
        new SV.Acacia(this, { xf: 0.07, z: 0.84, size: 1.08, seed: 8, climbable: true }),
        new SV.Acacia(this, { xf: 0.38, z: 0.55, size: 0.95, seed: 3, climbable: true }),
        new SV.Acacia(this, { xf: 0.86, z: 0.62, size: 1.0, seed: 15, climbable: true }),
        new SV.Acacia(this, { xf: 0.76, z: 0.19, size: 0.85, seed: 21 }),
        new SV.Acacia(this, { xf: 0.47, z: 0.08, size: 0.72, seed: 34 }),
      ];
      this.props = [
        new SV.Prop(this, { kind: 'rocks', xf: 0.95, z: 0.27, size: 1.2, seed: 5 }),
        new SV.Prop(this, { kind: 'mound', xf: 0.2, z: 0.42, size: 1.0, seed: 6 }),
        new SV.Prop(this, { kind: 'mound', xf: 0.69, z: 0.78, size: 0.8, seed: 7 }),
        new SV.Prop(this, { kind: 'bush', xf: 0.26, z: 0.36, size: 1.0, seed: 8 }),
        new SV.Prop(this, { kind: 'bush', xf: 0.6, z: 0.97, size: 1.3, seed: 9 }),
        new SV.Prop(this, { kind: 'bush', xf: 0.8, z: 0.44, size: 0.9, seed: 10 }),
        new SV.Prop(this, { kind: 'rocks', xf: 0.2, z: 0.92, size: 0.75, seed: 12 }),
      ];

      this.createWildlife();
      this.entities = [].concat(this.trees, this.props, this.allAnimals, this.grass.slices, [this.weather.tornado]);
      this._box = { x0: 0, y0: 0, x1: 0, y1: 0 };
      this._anchor = { x: 0, y: 0 };
      this.vignette = null;
    }

    createWildlife() {
      const W = this.W;
      // Lion pride — male leads a slow patrol; lionesses and a cub follow in formation
      const male = new SV.Lion(this, { label: 'Male lion "Kito"', male: true, x: W * 0.64, z: 0.62, size: 1.1 });
      const nala = new SV.Lion(this, { label: 'Lioness "Nala"', x: W * 0.64 - 95, z: 0.56, offsetX: -95, offsetZ: -0.06 });
      const zuri = new SV.Lion(this, { label: 'Lioness "Zuri"', x: W * 0.64 - 180, z: 0.69, size: 0.97, offsetX: -180, offsetZ: 0.07 });
      const cub = new SV.Lion(this, { label: 'Lion cub "Jabari"', cub: true, x: W * 0.64 - 130, z: 0.74, size: 0.55, offsetX: -128, offsetZ: 0.12 });
      this.pride = new SV.Pride(this, [male, nala, zuri, cub]);

      // Elephant herd — matriarch, cow and calf (calf sticks to its mother)
      const matriarch = new SV.Elephant(this, { label: 'Elephant matriarch "Asha"', x: W * 0.24, z: 0.33, size: 1.04 });
      const cow = new SV.Elephant(this, { label: 'Elephant cow "Imani"', x: W * 0.24 - 160, z: 0.37, size: 0.94, offsetX: -160, offsetZ: 0.045 });
      const calf = new SV.Elephant(this, { label: 'Elephant calf "Tembo"', calf: true, x: W * 0.24 - 140, z: 0.41, size: 0.5, offsetX: 22, offsetZ: 0.035 });
      calf.mother = cow;
      calf.followTarget = cow;
      this.herd = new SV.Herd(this, [matriarch, cow, calf]);

      // Leopards — solitary, fast, secretive
      this.leopards = [
        new SV.Leopard(this, { label: 'Leopard "Chui"', x: W * 0.04, z: 0.86 }),
        new SV.Leopard(this, { label: 'Leopard "Siri"', x: W * 0.84, z: 0.54, size: 0.94 }),
      ];
      // Distant giraffes browsing along the horizon (ambient, also lightning-protected)
      this.giraffes = [
        new SV.Giraffe(this, { label: 'Giraffe', x: W * 0.4, z: 0.07 }),
        new SV.Giraffe(this, { label: 'Giraffe', x: W * 0.47, z: 0.1, size: 0.84 }),
      ];
      this.allAnimals = [].concat(this.pride.members, this.herd.members, this.leopards, this.giraffes);
    }

    /* --------------------------------------------------------- geometry */
    par(z) {
      return 0.35 + 0.65 * z;
    }
    sx(x, z) {
      return x - this.cam.x * this.par(z);
    }
    zToY(z) {
      return this.horizonY + z * this.groundH;
    }
    depthScale(z) {
      return 0.42 + 0.78 * z;
    }
    isWaterAt(sx, sy) {
      return this.pond.containsScreen(sx, sy) || this.puddles.containsScreen(sx, sy);
    }

    resize(cssW, cssH, dpr, quality) {
      const s = Math.min(cssH / REF_H, cssW / REF_W);
      const oldW = this.W;
      this.cssW = cssW;
      this.cssH = cssH;
      this.dpr = dpr;
      this.scale = s;
      this.W = cssW / s;
      this.H = cssH / s;
      // tall (portrait) viewports get a deeper plain instead of only more sky
      this.groundH = Math.max(GROUND_H, Math.min(this.H * 0.42, 400));
      this.horizonY = this.H - this.groundH;
      this.period = this.W + 2 * this.margin;
      const ratio = this.W / oldW;
      if (Math.abs(ratio - 1) > 1e-6) {
        // keep everything at the same relative position (never reset)
        for (const a of this.allAnimals) a.x *= ratio;
        this.cloudsFar.rescale(ratio);
        this.cloudsNear.rescale(ratio);
        this.puddles.rescale(ratio);
        this.birds.rescale(ratio);
        this.weather.tornado.x *= ratio;
      }
      this.terrain.rebuild();
      this.ground.rebuild();
      this.grass.rebuild(quality === 0 ? 0.55 : quality === 1 ? 0.8 : 1);
      this.buildVignette();
    }

    buildVignette() {
      const w = Math.max(2, Math.round(this.cssW / 2));
      const h = Math.max(2, Math.round(this.cssH / 2));
      const c = SV.gfx.makeCanvas(w, h);
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(w / 2, h * 0.55, Math.min(w, h) * 0.3, w / 2, h * 0.55, Math.max(w, h) * 0.75);
      grd.addColorStop(0, 'rgba(20,10,0,0)');
      grd.addColorStop(1, 'rgba(20,10,0,0.42)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
      this.vignette = c;
    }

    /* ----------------------------------------------------------- update */
    computeMods() {
      const wt = this.weather;
      const e = wt.ease;
      const sb = this.season.blend;
      const dry = SV.SEASON_MODS.dry;
      const wet = SV.SEASON_MODS.wet;
      for (const sp in SV.SPECIES_WEATHER_MODS) {
        const tbl = SV.SPECIES_WEATHER_MODS[sp];
        const a = tbl[wt.previous] || tbl.sunny;
        const b = tbl[wt.current] || tbl.sunny;
        const out = this.mods[sp];
        for (const k of SV.MOD_KEYS) {
          const av = a[k] === undefined ? 1 : a[k];
          const bv = b[k] === undefined ? 1 : b[k];
          const sv = lerp(dry[k] === undefined ? 1 : dry[k], wet[k] === undefined ? 1 : wet[k], sb);
          out[k] = lerp(av, bv, e) * sv;
        }
      }
    }

    updateCamera(dt) {
      const c = this.cam;
      const sway = Math.sin(this.time * 0.07) * 16 + Math.sin(this.time * 0.023 + 1) * 9;
      const target = sway + (this.pointer.active ? this.pointer.x * 36 : 0);
      // Lightning safety: the camera holds still while a bolt is on screen, so the
      // only relative motion between bolt and creatures is the creatures' own.
      if (this.weather.lightning.bolts.length === 0) {
        c.x = approach(c.x, damp(c.x, target, 1.5, dt), 40 * dt);
      }
      if (c.shake > 0) {
        c.shake = Math.max(0, c.shake - dt * 1.8);
        const a = c.shake * c.shake * 6;
        c.shakeX = (Math.random() * 2 - 1) * a;
        c.shakeY = (Math.random() * 2 - 1) * a * 0.6;
      } else {
        c.shakeX = 0;
        c.shakeY = 0;
      }
    }

    update(dt) {
      this.time += dt;
      this.season.update(dt);
      this.weather.update(dt);
      this.computeMods();
      this.updateCamera(dt);
      this.sky.update(dt);
      this.cloudsFar.update(dt, this.weather.windX);
      this.cloudsNear.update(dt, this.weather.windX);
      this.pond.update(dt);
      this.puddles.update(dt);
      this.birds.update(dt);
      this.pride.update(dt);
      this.herd.update(dt);
      for (let i = 0; i < this.allAnimals.length; i++) this.allAnimals[i].update(dt);
      this.particles.update(dt);
      if (this.selectT > 0) {
        this.selectT -= dt;
        if (this.selectT <= 0) this.selected = null;
      }
    }

    /** Lightning hazard provider: every creature's live screen-space box + speed. */
    forEachHazard(push) {
      const b = this._box;
      for (let i = 0; i < this.allAnimals.length; i++) {
        const a = this.allAnimals[i];
        a.getBounds(b);
        push(b.x0, b.y0, b.x1, b.y1, a.screenSpeed);
      }
      this.birds.collectBounds(push);
    }

    /** Animals near a strike flinch (hop, ears back, "alert" mood). */
    onLightning(x, y) {
      for (const a of this.allAnimals) {
        const d = Math.hypot(a.sx - x, (a.y - y) * 1.5);
        if (d < 460) a.startle(1 - d / 460);
      }
    }

    /** Front-most creature under a screen-world point. */
    pick(wx, wy) {
      let best = null;
      let bestY = -1e9;
      const b = this._box;
      for (const a of this.allAnimals) {
        a.getBounds(b);
        if (wx >= b.x0 && wx <= b.x1 && wy >= b.y0 && wy <= b.y1 && a.sortY > bestY) {
          best = a;
          bestY = a.sortY;
        }
      }
      return best;
    }

    /* ----------------------------------------------------------- render */
    sortEntities() {
      const E = this.entities;
      for (let i = 0; i < E.length; i++) E[i]._sy = E[i].sortY;
      for (let i = 1; i < E.length; i++) {
        const e = E[i];
        let j = i - 1;
        while (j >= 0 && E[j]._sy > e._sy) {
          E[j + 1] = E[j];
          j--;
        }
        E[j + 1] = e;
      }
    }

    render(ctx) {
      const s = this.scale * this.dpr;
      const P = this.weather.params;
      ctx.setTransform(s, 0, 0, s, this.cam.shakeX * s, this.cam.shakeY * s);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // 1 · sky, sun, far clouds, mountains, overcast deck, near clouds, birds
      this.sky.draw(ctx);
      this.cloudsFar.draw(ctx, P.clouds, P.cloudShade);
      this.terrain.draw(ctx);
      SV.drawOvercast(ctx, this, P.overcast, P.cloudShade);
      this.cloudsNear.draw(ctx, P.clouds * 0.92, P.cloudShade);
      this.birds.draw(ctx);

      // 2 · ground plane: soil/grass base, waterhole, puddles, ripples, scorch marks
      this.ground.draw(ctx);
      this.pond.draw(ctx);
      this.puddles.draw(ctx);
      this.particles.drawGround(ctx);

      // 3 · depth-sorted world: trees, props, animals, grass slices, tornado
      this.sortEntities();
      const E = this.entities;
      for (let i = 0; i < E.length; i++) E[i].draw(ctx);

      // 4 · airborne particles
      this.particles.drawAir(ctx);

      // 5 · atmosphere: low fog band (rain / snow / storms)
      if (P.fog > 0.02) {
        const g = ctx.createLinearGradient(0, this.horizonY - 40, 0, this.H);
        const c = P.skyHor;
        g.addColorStop(0, 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (P.fog * 0.55).toFixed(3) + ')');
        g.addColorStop(0.5, 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (P.fog * 0.2).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (P.fog * 0.08).toFixed(3) + ')');
        ctx.fillStyle = g;
        ctx.fillRect(-80, this.horizonY - 40, this.W + 160, this.H - this.horizonY + 120);
      }

      // 6 · foreground grass (strongest parallax)
      this.grass.drawForeground(ctx);

      // 7 · global light: weather darkness + season colour grade (multiply)
      const L = P.light;
      if (L[0] < 254.5 || L[1] < 254.5 || L[2] < 254.5) {
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = rgb(L);
        ctx.fillRect(-80, -80, this.W + 160, this.H + 160);
        ctx.globalCompositeOperation = 'source-over';
      }

      // 8 · lightning (after the tint so it glows) + full-screen flash
      this.weather.lightning.draw(ctx);
      const fl = this.weather.lightning.flash;
      if (fl > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(170,180,230,' + (fl * 0.32).toFixed(3) + ')';
        ctx.fillRect(-80, -80, this.W + 160, this.H + 160);
        ctx.globalCompositeOperation = 'source-over';
      }

      // 9 · vignette
      if (this.vignette) ctx.drawImage(this.vignette, -4, -4, this.W + 8, this.H + 8);

      // 10 · mood bubbles, hover label, debug overlays
      this.drawMoods(ctx);
      if (this.debug) this.drawDebug(ctx);
    }

    drawMoods(ctx) {
      // tiny embeds: bubbles must not cover the animals → only short-lived alarm bubbles
      // (or the hovered / tapped animal), drawn smaller
      const small = this.cssW < 520 || this.cssH < 260;
      const minR = (small ? 5.5 : 10) / this.scale; // on-screen radius floor in CSS px
      const t = this.time;
      const anchor = this._anchor;
      for (const a of this.allAnimals) {
        let alpha = a.moodAlpha(this.showMoods);
        const focus = a === this.hovered || a === this.selected;
        if (small && !focus && !this.showMoods && a.mood !== 'scared' && a.mood !== 'alert') alpha = 0;
        if (focus && a.mood !== 'calm') alpha = Math.max(alpha, 1);
        if (alpha > 0.02) {
          a.bubbleAnchor(anchor);
          const r = small ? minR : Math.max(9 * a.k, minR);
          let x = anchor.x;
          const y = anchor.y - r * 0.4 + Math.sin(t * 2 + a.seed) * r * 0.08;
          if (a.mood === 'scared') x += Math.sin(t * 34) * r * 0.08;
          ctx.globalAlpha = alpha;
          ctx.fillStyle = 'rgba(255,251,242,0.93)';
          ctx.strokeStyle = 'rgba(60,40,20,0.35)';
          ctx.lineWidth = r * 0.08;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.moveTo(x - r * 0.3, y + r * 0.9);
          ctx.lineTo(x + r * 0.05, y + r * 1.35);
          ctx.lineTo(x + r * 0.25, y + r * 0.85);
          ctx.fill();
          ctx.stroke();
          SV.drawMoodIcon(ctx, a.mood, x, y, r * 0.78, t);
          ctx.globalAlpha = 1;
        }
        if (focus) this.drawLabel(ctx, a);
      }
    }

    drawLabel(ctx, a) {
      const anchor = this._anchor;
      a.bubbleAnchor(anchor);
      const fs = 11.5 / this.scale;
      ctx.font = '600 ' + fs.toFixed(2) + 'px system-ui, -apple-system, Segoe UI, sans-serif';
      const text = a.describe();
      const tw = ctx.measureText(text).width;
      const pad = fs * 0.5;
      let x = anchor.x - tw / 2;
      x = clamp(x, pad, this.W - tw - pad * 2);
      const y = anchor.y - Math.max(9 * a.k, 10 / this.scale) * 2.6 - fs;
      ctx.fillStyle = 'rgba(28,20,12,0.82)';
      ctx.beginPath();
      SV.gfx.roundRectPath(ctx, x - pad, y - fs * 0.95, tw + pad * 2, fs * 1.55, fs * 0.5);
      ctx.fill();
      ctx.fillStyle = '#fbe9c8';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(text, x, y + fs * 0.2);
    }

    drawDebug(ctx) {
      const lightningOn = this.weather.params.lightning > 0.05;
      this.weather.lightning.drawDebug(ctx, lightningOn);
      this.weather.tornado.drawDebug(ctx);
      const fs = 9.5 / this.scale;
      ctx.font = fs.toFixed(2) + 'px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const a of this.allAnimals) {
        if (a.x < -40 || a.x > this.W + 40) continue;
        const st = a.fleeing ? 'flee' : a.state;
        const [x, y] = a.isClimbing() && a.anchor ? a.anchor() : [a.sx, a.y];
        ctx.fillText(st, x, y + fs * 1.4);
      }
      ctx.textAlign = 'left';
    }
  }

  SV.World = World;
  SV.WORLD_REF = { REF_H, REF_W, GROUND_H };
})();
