/**
 * main.js — composition root.
 *
 *   Viewport     maps the CSS viewport onto virtual "world units" (responsive scale + layout)
 *   World        owns every system and the shared per-frame state; runs the update order
 *   Renderer     paints the layers back-to-front and depth-sorts everything that stands up
 *   PerfMonitor  FPS meter + adaptive quality governor
 *   App          requestAnimationFrame loop with a clamped delta time
 */
(function (S) {
  'use strict';
  const { clamp, damp } = S.utils;

  const PARTICLE_CAPACITY = 3600;      // hard upper bound for every particle on screen
  const REF_W = 800, REF_H = 500;      // world units visible in a 16:10 viewport
  const MAX_DT = 0.1;                  // long frames (tab switch, GC) are clamped so nothing teleports
  const MAX_PIXELS = 3.2e6;            // backing-store budget for huge / hi-dpi windows

  // ------------------------------------------------------------------ Viewport
  /**
   * The scene is authored in world units.  The scale keeps the visible world
   * area roughly constant (≈ 800 × 500 units), so a 320 × 200 embed shows the
   * same composition as a desktop window, just with fewer pixels.
   */
  class Viewport {
    constructor() {
      this.cssW = 0; this.cssH = 0;
      this.scale = 1;                  // CSS pixels per world unit
      this.w = REF_W; this.h = REF_H;  // visible world size
      this.inset = 0;                  // strip at the bottom covered by the control bar
      this.groundBottom = REF_H;
      this.band = 200;                 // height of the ground band (horizon → groundBottom)
      this.horizon = 250;
      this.groundTop = 250;
    }

    resize(cssW, cssH, insetCss) {
      this.cssW = cssW; this.cssH = cssH;
      let s = Math.sqrt((cssW * cssH) / (REF_W * REF_H));
      s = Math.min(s, cssH / 380, cssW / 540);   // never let the world get too squat or too narrow
      s = Math.max(s, cssW / 2000, 0.02);
      this.scale = s;
      this.w = cssW / s;
      this.h = cssH / s;
      this.inset = Math.min(insetCss / s, this.h * 0.32);
      this.groundBottom = this.h - this.inset;
      this.band = clamp(this.groundBottom * 0.45, 150, 320);
      this.horizon = this.groundBottom - this.band;
      this.groundTop = this.horizon;
    }

    /** Screen y of ground depth t (0 = horizon, 1 = nearest playable ground). */
    groundY(t) { return this.horizon + t * this.band; }
    depthOf(y) { return (y - this.horizon) / this.band; }
    /** Perspective: things nearer to the viewer are drawn larger. */
    depthScale(t) { return 0.7 + 0.4 * t; }
  }

  // ------------------------------------------------------------------ World
  class World {
    constructor() {
      this.bus = new S.EventBus();
      this.view = new Viewport();
      this.cam = { x: 0, speed: 6 };   // slow tracking shot → real parallax between the layers
      this.time = 0;
      this.dt = 0;
      this.particles = new S.ParticleSystem(PARTICLE_CAPACITY);
      this.season = new S.SeasonManager(this.bus, { duration: 60, transitionTime: 7, initial: 'dry' });
      this.weather = new S.WeatherManager(this.bus, this.particles, this.season);
      this.palette = new S.Palette();
      this.sky = new S.Sky();
      this.terrain = new S.Terrain();
      this.eco = new S.Ecology();
      this.animals = [];
      this.groups = [];
      this.wind = -16;
      this.quality = 1;                // particle density factor chosen by the PerfMonitor
      this.density = 1;                // quality × view-area factor (what emitters multiply by)
      this.loopMargin = 118;           // how far outside the view animals wrap around
      this.shake = 0;
      this.shadowStyle = 'rgba(22,14,6,0.24)';
      this._shadowQ = -1;
      this.showMoods = true;
      this.debug = false;
      this.reducedMotion = false;
      /** environment handed to ParticleSystem.update (reused, never reallocated) */
      this.penv = { dt: 0, left: 0, right: 0, bottom: 0, wind: 0, gravity: 900, tornado: null };

      this.bus.on('lightning:strike', (e) => {
        if (e.ground && !this.reducedMotion) this.shake = Math.max(this.shake, 2.4);
      });
    }

    /** Length of the horizontal loop animals travel (view width + off-screen margins). */
    get loopLength() { return this.view.w + this.loopMargin * 2; }

    /** −1 … 1: how strongly vegetation at world x is bent towards the tornado. */
    tornadoLean(x) {
      const T = this.weather.tornado;
      if (T.strength < 0.05) return 0;
      const dx = T.x - x, ad = dx < 0 ? -dx : dx;
      if (ad > 380) return 0;
      return (dx < 0 ? -1 : 1) * (1 - ad / 380) * T.strength;
    }

    /** Create the wildlife: a herd of elephants, a pride of lions and two solitary leopards. */
    populate() {
      const v = this.view, cx = this.cam.x;
      const herd = new S.Herd(this, [
        new S.Elephant(this, { name: 'Tembo', role: 'matriarch' }),
        new S.Elephant(this, { name: 'Nyota', role: 'adult' }),
        new S.Elephant(this, { name: 'Bahati', role: 'calf' }),
      ]);
      const pride = new S.Pride(this, [
        new S.Lion(this, { name: 'Jabari', role: 'male' }),
        new S.Lion(this, { name: 'Zuri', role: 'female' }),
        new S.Lion(this, { name: 'Imara', role: 'female' }),
        new S.Lion(this, { name: 'Kito', role: 'cub' }),
      ]);
      const chui = new S.Leopard(this, { name: 'Chui', laneT: 0.86 });
      const kali = new S.Leopard(this, { name: 'Kali', laneT: 0.935, eager: true });   // climbs the first tree it meets
      chui.rival = kali; kali.rival = chui;
      // Opening shot: everyone already spread across the view (afterwards they loop left → right).
      // The herd starts just short of the waterhole so its first drink happens early on.
      herd.place(cx + v.w * 0.4);
      pride.place(cx + v.w * 0.58);
      chui.x = cx + v.w * 0.9;
      kali.x = cx + v.w * 0.03;
      this.groups.push(herd, pride);
      for (const g of this.groups) for (const a of g.members) this.animals.push(a);
      this.animals.push(chui, kali);
    }

    /** Keep animals at the same relative screen position when the view width changes. */
    onResize(oldW) {
      const newW = this.view.w;
      if (!(oldW > 0) || Math.abs(newW - oldW) < 1) return;
      const k = newW / oldW;
      for (let i = 0; i < this.animals.length; i++) {
        const a = this.animals[i];
        if (!a.attached) a.x = this.cam.x + (a.x - this.cam.x) * k;
      }
    }

    /** One simulation step.  Order matters: season → behaviour → animals → weather → colours → particles. */
    update(dt) {
      const v = this.view;
      this.dt = dt;
      this.time += dt;
      this.cam.x += this.cam.speed * dt;
      this.density = this.quality * clamp((v.w * v.h) / (REF_W * REF_H), 0.6, 1.9);
      this.shake = damp(this.shake, 0, 7, dt);

      this.season.update(dt);
      this.eco.update(dt, this);
      for (let i = 0; i < this.groups.length; i++) this.groups[i].update(dt, this);
      for (let i = 0; i < this.animals.length; i++) this.animals[i].update(dt, this);
      this.weather.update(dt, this);        // lightning reads the animals' fresh bounding boxes
      this.wind = this.weather.wind;
      this.palette.update(this.season.wetness, this.weather.fx);
      // ground shadows are crisp under the sun and nearly vanish under an overcast sky
      const shadowQ = Math.round((0.07 + 0.17 * this.weather.fx.sun) * 200);
      if (shadowQ !== this._shadowQ) { this._shadowQ = shadowQ; this.shadowStyle = 'rgba(22,14,6,' + shadowQ / 200 + ')'; }
      this.sky.update(dt, this);
      this.terrain.update(this);

      const e = this.penv;
      e.dt = dt;
      e.left = this.cam.x; e.right = this.cam.x + v.w; e.bottom = v.h;
      e.wind = this.wind;
      e.tornado = this.weather.tornado.active ? this.weather.tornado : null;
      this.particles.update(e);
    }
  }

  // ------------------------------------------------------------------ Renderer
  class Renderer {
    constructor(canvas, world) {
      this.canvas = canvas;
      this.world = world;
      this.ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
      this.pixelRatio = 1;
      // reusable depth-sort list
      this._items = [];
      for (let i = 0; i < 96; i++) this._items.push({ y: 0, kind: 0, ref: null });
      this._dustColors = ['#000000', '#000000', '#ffffff', '#d2e6f4'];
      this._moteColors = ['#ffffff', '#ffffff'];
    }

    resize(cssW, cssH, pixelRatio) {
      const w = Math.max(1, Math.round(cssW * pixelRatio));
      const h = Math.max(1, Math.round(cssH * pixelRatio));
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;
      this.pixelRatio = pixelRatio;
    }

    render() {
      const w = this.world, v = w.view, ctx = this.ctx, pal = w.palette, weather = w.weather;
      const fx = weather.fx, P = w.particles, camX = w.cam.x, animals = w.animals;
      const k = this.pixelRatio * v.scale;   // world unit → device pixel
      let shx = 0, shy = 0;
      if (w.shake > 0.05) { shx = Math.sin(w.time * 83) * w.shake; shy = Math.cos(w.time * 97) * w.shake * 0.6; }
      ctx.setTransform(k, 0, 0, k, shx * k, shy * k);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // 1-3  sky → distant parallax layers → ground plane with far tree lines
      w.sky.draw(ctx, w);
      w.terrain.drawBackdrop(ctx, w);
      w.terrain.drawGround(ctx, w);

      // 4  flat things lying on the ground
      w.terrain.drawPonds(ctx, w);
      weather.puddles.draw(ctx, w);
      P.drawRipples(ctx, camX);
      weather.lightning.drawScorches(ctx, camX);
      w.terrain.drawTufts(ctx, w);

      // 5  shadows first, then every standing object sorted back-to-front (painter's algorithm)
      w.terrain.collectProps(w);
      w.terrain.drawPropShadows(ctx, w);
      for (let i = 0; i < animals.length; i++) animals[i].drawShadow(ctx, w);
      this._drawSorted(ctx);

      // 6  low particles
      this._dustColors[0] = pal.css.dust;
      this._dustColors[1] = pal.css.trunkDark;
      P.drawSplashes(ctx, camX, pal.css.rain);
      P.drawDust(ctx, camX, this._dustColors);
      P.drawSpray(ctx, camX);
      P.drawSparks(ctx, camX);

      // 7  nearest parallax layer + things fluttering in front of it
      w.terrain.drawForeground(ctx, w);
      this._moteColors[0] = pal.css.mote;
      this._moteColors[1] = pal.css.mote;
      P.drawLeaves(ctx, camX);
      P.drawMotes(ctx, camX, this._moteColors);
      P.drawButterflies(ctx, camX);

      // 8  ground mist (heavy rain, snow, storms)
      if (fx.fog > 0.02) {
        const top = v.horizon - 70;
        const g = ctx.createLinearGradient(0, top, 0, v.h);
        g.addColorStop(0, pal.alpha('skyBot', 0));
        g.addColorStop(0.32, pal.alpha('skyBot', fx.fog * 0.36));
        g.addColorStop(1, pal.alpha('skyBot', fx.fog * 0.2));
        ctx.fillStyle = g;
        ctx.fillRect(0, top, v.w, v.h - top);
      }

      // 9  precipitation
      P.drawRain(ctx, camX, pal.css.rain);
      P.drawSnow(ctx, camX);

      // 10  lightning + its flash
      weather.lightning.draw(ctx, camX, w.reducedMotion);
      if (fx.flash > 0.01) {
        ctx.fillStyle = 'rgba(226,236,255,' + (fx.flash * (w.reducedMotion ? 0.08 : 0.26)).toFixed(3) + ')';
        ctx.fillRect(-12, -12, v.w + 24, v.h + 24);
      }

      // 11  mood bubbles
      if (w.showMoods) for (let i = 0; i < animals.length; i++) animals[i].drawMood(ctx, w);

      // 12  debug visualisation of the two "key algorithm" systems
      if (w.debug) {
        weather.lightning.drawDebug(ctx, w);
        weather.tornado.drawDebug(ctx, camX);
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        for (let i = 0; i < animals.length; i++) {
          const b = animals[i].bounds;
          ctx.strokeRect(b.minX - camX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
        }
      }
    }

    /** Props, animals and the tornado share one list sorted by their ground y. */
    _drawSorted(ctx) {
      const w = this.world, items = this._items, animals = w.animals;
      const props = w.terrain.props, pc = w.terrain.propCount;
      let n = 0;
      for (let i = 0; i < pc && n < items.length; i++) { const it = items[n++]; it.y = props[i].y; it.kind = 0; it.ref = props[i]; }
      for (let i = 0; i < animals.length && n < items.length; i++) { const it = items[n++]; it.y = animals[i].sortY; it.kind = 1; it.ref = animals[i]; }
      const T = w.weather.tornado;
      if (T.active && n < items.length) { const it = items[n++]; it.y = T.y; it.kind = 2; it.ref = T; }
      // insertion sort: n is small and the order hardly changes from frame to frame
      for (let i = 1; i < n; i++) {
        const it = items[i];
        let j = i - 1;
        while (j >= 0 && items[j].y > it.y) { items[j + 1] = items[j]; j--; }
        items[j + 1] = it;
      }
      for (let i = 0; i < n; i++) {
        const it = items[i];
        if (it.kind === 0) w.terrain.drawProp(ctx, it.ref, w);
        else it.ref.draw(ctx, w);
      }
    }
  }

  // ------------------------------------------------------------------ PerfMonitor
  const QUALITY_LEVELS = [
    { particles: 1, res: 1 },
    { particles: 0.7, res: 1 },
    { particles: 0.5, res: 0.8 },
    { particles: 0.38, res: 0.66 },
  ];

  /**
   * Measures FPS twice a second and adapts quality for long, stable sessions:
   * sustained low FPS → fewer particles, then a smaller backing store.  If a
   * downgrade does not actually raise the frame rate (30 Hz display, throttled
   * tab …) it is undone, and upgrades back off exponentially so the level
   * cannot oscillate.
   */
  class PerfMonitor {
    constructor() {
      this.fps = 60;
      this.workMs = 0;        // smoothed JS time per frame (update + render)
      this.level = 0;
      this._acc = 0; this._frames = 0;
      this._slow = 0; this._fast = 0;
      this._probe = 0; this._fpsBefore = 60; this._levelBefore = 0;
      this._hold = 0; this._upgradeHold = 20;
    }
    get particles() { return QUALITY_LEVELS[this.level].particles; }
    get resScale() { return QUALITY_LEVELS[this.level].res; }

    /** @returns true when the quality level changed */
    tick(realDt, workMs) {
      this.workMs += (workMs - this.workMs) * 0.08;
      this._acc += realDt;
      this._frames++;
      if (this._acc < 0.5) return false;
      this.fps = this._frames / this._acc;
      const span = this._acc;
      this._acc = 0; this._frames = 0;
      return this._govern(span);
    }

    _govern(span) {
      const fps = this.fps;
      if (this._hold > 0) this._hold -= span;
      if (this._probe > 0) {
        // a downgrade was just made: did it help?
        this._probe -= span;
        if (this._probe <= 0 && fps < this._fpsBefore * 1.12) {
          this.level = this._levelBefore;   // no → the cap is elsewhere; restore and stop trying
          this._hold = 120;
          return true;
        }
        return false;
      }
      this._slow = fps < 42 ? this._slow + 1 : 0;
      this._fast = fps > 56 ? this._fast + 1 : 0;
      if (this._slow >= 4 && this.level < QUALITY_LEVELS.length - 1 && this._hold <= 0) {
        this._fpsBefore = fps; this._levelBefore = this.level;
        this.level++;
        this._slow = 0; this._probe = 3;
        this._upgradeHold = Math.min(600, this._upgradeHold * 2);
        return true;
      }
      if (this._fast >= 20 && this.level > 0 && this._hold <= 0) {
        this.level--;
        this._fast = 0; this._hold = this._upgradeHold;
        return true;
      }
      return false;
    }
  }

  // ------------------------------------------------------------------ App
  class App {
    constructor(canvas) {
      this.canvas = canvas;
      this.world = new World();
      this.renderer = new Renderer(canvas, this.world);
      this.perf = new PerfMonitor();
      this.paused = false;
      this._last = 0;
      this._raf = 0;
      this._resizePending = false;
      this._frame = this._frame.bind(this);

      const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      this.world.reducedMotion = !!(mq && mq.matches);

      this.resize();
      // Opening shot: start the camera so the first waterhole sits right of centre.
      const pond = this.world.terrain.pondInCell(0, this.world, {});
      this.world.cam.x = pond.x - this.world.view.w * 0.6;
      this.world.populate();
      this.ui = new S.UI(this);

      const flag = () => { this._resizePending = true; };
      window.addEventListener('resize', flag);
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(flag).observe(canvas.parentNode || canvas);
      document.addEventListener('visibilitychange', () => { this._last = 0; });

      // Warm-up: run a simulated second so the very first frame is already alive
      // (weather look settled, legs mid-stride, a few motes in the air).
      for (let i = 0; i < 36; i++) this.world.update(1 / 30);
    }

    /** Fit the canvas backing store and the world layout to the current element size. */
    resize() {
      const cssW = this.canvas.clientWidth || window.innerWidth || 0;
      const cssH = this.canvas.clientHeight || window.innerHeight || 0;
      if (cssW < 8 || cssH < 8) return false;      // hidden / collapsed iframe: keep the last layout
      const bar = document.getElementById('controls');
      let inset = 0;
      if (bar) {
        const r = bar.getBoundingClientRect();
        if (r.height > 0) inset = clamp(cssH - r.top + 2, 0, cssH * 0.4);
      }
      let ratio = Math.min(window.devicePixelRatio || 1, 2) * this.perf.resScale;
      if (cssW * cssH * ratio * ratio > MAX_PIXELS) ratio = Math.sqrt(MAX_PIXELS / (cssW * cssH));
      const oldW = this.world.view.cssW > 0 ? this.world.view.w : 0;
      this.world.view.resize(cssW, cssH, inset);
      this.renderer.resize(cssW, cssH, ratio);
      this.world.onResize(oldW);
      return true;
    }

    /** Animal under a client-space point (front-most first), or null. */
    pick(clientX, clientY) {
      const w = this.world, v = w.view;
      const rect = this.canvas.getBoundingClientRect();
      const wx = w.cam.x + (clientX - rect.left) / v.scale;
      const wy = (clientY - rect.top) / v.scale;
      let best = null;
      for (let i = 0; i < w.animals.length; i++) {
        const a = w.animals[i], b = a.bounds;
        if (wx < b.minX - 4 || wx > b.maxX + 4 || wy < b.minY - 4 || wy > b.maxY + 4) continue;
        if (best === null || a.sortY > best.sortY) best = a;
      }
      return best;
    }

    start() {
      if (!this._raf) this._raf = requestAnimationFrame(this._frame);
    }

    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      if (this._resizePending) { this._resizePending = false; this.resize(); }
      const v = this.world.view;
      if (v.cssW < 8 || v.cssH < 8) { this.resize(); this._last = now; return; }

      // delta time in seconds, clamped so a background tab does not cause a giant step
      let real = this._last ? (now - this._last) / 1000 : 1 / 60;
      this._last = now;
      if (!(real > 0)) return;
      const dt = real > MAX_DT ? MAX_DT : real;

      const t0 = performance.now();
      if (!this.paused) this.world.update(dt);
      this.renderer.render();
      const work = performance.now() - t0;

      if (this.perf.tick(real, work)) {
        this.world.quality = this.perf.particles;
        this._resizePending = true;     // the backing-store scale may have changed
      }
      this.ui.update(real);
    }
  }

  S.Viewport = Viewport;
  S.World = World;
  S.Renderer = Renderer;
  S.PerfMonitor = PerfMonitor;
  S.App = App;

  function boot() {
    const canvas = document.getElementById('scene');
    if (!canvas || !canvas.getContext) return;
    S.app = new App(canvas);
    S.app.start();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.Savanna = window.Savanna || {});
