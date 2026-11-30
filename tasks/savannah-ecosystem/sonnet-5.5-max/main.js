/* ==========================================================================
 * main.js  -  App: wires every module together, owns the canvas and the requestAnimationFrame loop.
 *
 *   requestAnimationFrame + deltaTime:   dt = min(real dt, 0.1)  => stable physics after a stall;
 *                                        the 60 s season clock uses real (wall-clock) seconds.
 *   update order:  season -> camera -> weather (state, emitters, lightning, tornado) -> animals -> scenery -> particles
 *   render order:  sky/hills -> ground/waterhole -> far particles -> depth-sorted {trees, grass, rocks, animals, tornado}
 *                  -> butterflies -> foreground grass -> near particles -> atmosphere -> lightning -> mood bubbles
 *   adaptive quality governor lowers pixel budget / particle density if the frame time stays high, and restores
 *   it when there is headroom again (keeps 30+ minute sessions smooth on weak GPUs).
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp, lerp, damp } = SV;

  const byDepth = (a, b) => a.sortY - b.sortY;      // created once: no per-frame closure allocation

  class App {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {{w:number,h:number,dpr:number}} [size]  initial CSS size (measured from the canvas' parent when omitted)
     */
    constructor(canvas, size) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.stage = canvas.parentElement || null;
      this.events = new SV.EventBus();
      this.world = new SV.World();
      this.pixelBudget = 3.2e6;
      this.qualityLevel = 1;
      const m = size || this.measure();
      this.applySize(m.w, m.h, m.dpr, true);
      this.season = new SV.SeasonManager(this.events);
      this.particles = new SV.ParticleSystem(this.world, 3600);
      this.weather = new SV.WeatherManager(this);
      this.environment = new SV.Environment(this);
      this.animals = new SV.AnimalManager(this);
      this.ui = null;
      this.pointerX = 0.5; this.drawList = [];
      this.last = 0; this.raf = 0; this.running = false; this.resizePending = false;
      this.frameBound = (ts) => this.frame(ts);
      // fps / governor bookkeeping
      this.fps = 60; this.frameMs = 16.7; this.fpsAcc = 0; this.fpsN = 0; this.slowWin = 0; this.fastWin = 0; this.worstDt = 0;
      this.frames = 0;
    }

    measure() {
      const r = this.stage ? this.stage.getBoundingClientRect() : { width: 960, height: 600 };
      return { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr: window.devicePixelRatio || 1 };
    }

    /** CSS size -> logical world + backing-store size, honouring the pixel budget (DPR is reduced on huge canvases) */
    applySize(cssW, cssH, dpr, initial) {
      const w = this.world, oldLoop = w.loopLen;
      dpr = clamp(dpr, 1, 2);
      const px = cssW * cssH * dpr * dpr;
      if (px > this.pixelBudget) dpr = Math.max(1, Math.sqrt(this.pixelBudget / (cssW * cssH)));
      w.resize(cssW, cssH, dpr);
      const cw = Math.round(cssW * dpr), ch = Math.round(cssH * dpr);
      if (this.canvas.width !== cw) this.canvas.width = cw;
      if (this.canvas.height !== ch) this.canvas.height = ch;
      if (!initial) { this.environment.layout(); this.animals.relayout(oldLoop, w.loopLen); }
    }

    resize() { const m = this.measure(); this.applySize(m.w, m.h, m.dpr, false); }

    /* ------------------------------------------------------------- update */
    /** advance the simulation by dt seconds (dtReal = wall-clock seconds for the season clock) */
    step(dt, dtReal) {
      const w = this.world;
      w.time += dt;
      this.season.update(dtReal === undefined ? dt : dtReal);
      // parallax camera: pointer + slow idle drift (far layers move less than near ones, see World.par / shiftAt)
      const target = (this.pointerX - 0.5) * 2 * 16 + Math.sin(w.time * 0.08) * 4;
      w.camX = damp(w.camX, target, 2.2, dt);
      this.weather.update(dt);
      this.animals.update(dt);
      this.environment.update(dt);
      this.particles.update(dt);
      this.weather.lightning.audit();
    }

    /* ------------------------------------------------------------- render */
    render() {
      const ctx = this.ctx, w = this.world, L = this.weather.lightning, list = this.drawList, torn = this.weather.tornado;
      const s = w.u * w.dpr;
      ctx.setTransform(s, 0, 0, s, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      if (L.shake > 0.05) ctx.translate((Math.random() - 0.5) * L.shake, (Math.random() - 0.5) * L.shake);   // thunder rumble
      this.environment.drawSky(ctx);
      this.environment.drawGround(ctx);
      this.particles.draw(ctx, 0, this.weather.look);
      list.length = 0;
      this.environment.collect(list);
      this.animals.collect(list);
      if (torn.alpha > 0.01) list.push(torn);
      list.sort(byDepth);                                  // painter's algorithm by ground y => correct overlaps
      for (let i = 0; i < list.length; i++) list[i].draw(ctx, this);
      this.environment.drawButterflies(ctx);
      this.environment.drawForeground(ctx);
      this.particles.draw(ctx, 1, this.weather.look);
      this.environment.drawAtmosphere(ctx);
      L.draw(ctx);
      this.animals.drawOverlays(ctx);
      if (L.showZones) L.drawZones(ctx);
    }

    /* --------------------------------------------------------------- loop */
    frame(ts) {
      if (!this.running) return;
      this.raf = requestAnimationFrame(this.frameBound);
      if (this.last === 0) this.last = ts;
      const dtReal = Math.max(0, (ts - this.last) / 1000);
      this.last = ts;
      if (this.resizePending) { this.resizePending = false; this.resize(); }
      const dt = Math.min(dtReal, 0.1);
      this.step(dt, Math.min(dtReal, 2));
      this.render();
      if (this.ui) this.ui.update(dt);
      this.measureFrame(dtReal);
    }

    /** fps counter + adaptive quality governor (hysteresis: 2 slow windows to degrade, 6 fast ones to recover) */
    measureFrame(dtReal) {
      this.frames++;
      this.fpsAcc += dtReal; this.fpsN++; if (dtReal > this.worstDt) this.worstDt = dtReal;
      if (this.fpsAcc >= 1.5) {
        const avg = this.fpsAcc / this.fpsN;
        this.fps = 1 / avg; this.frameMs = avg * 1000;
        const stall = this.worstDt > 0.4;                    // tab switches etc. are not "slow rendering"
        if (!stall) {
          if (avg > 0.027) { this.slowWin++; this.fastWin = 0; } else if (avg < 0.0185) { this.fastWin++; this.slowWin = 0; } else { this.slowWin = 0; this.fastWin = 0; }
          if (this.slowWin >= 2 && this.qualityLevel > 0.5) this.setQuality(this.qualityLevel - 0.25);
          else if (this.fastWin >= 6 && this.qualityLevel < 1) this.setQuality(this.qualityLevel + 0.25);
        }
        this.fpsAcc = 0; this.fpsN = 0; this.worstDt = 0;
      }
    }
    setQuality(q) {
      this.qualityLevel = q; this.slowWin = 0; this.fastWin = 0;
      this.weather.quality = q;
      this.pixelBudget = 3.2e6 * (0.45 + 0.55 * q);
      this.resize();
    }

    start() {
      if (this.running) return;
      this.running = true; this.last = 0;
      this.raf = requestAnimationFrame(this.frameBound);
      if (typeof ResizeObserver !== 'undefined' && this.stage) {
        this.ro = new ResizeObserver(() => { this.resizePending = true; });
        this.ro.observe(this.stage);
      } else window.addEventListener('resize', () => { this.resizePending = true; });
      document.addEventListener('visibilitychange', () => { this.last = 0; });
    }
    stop() { this.running = false; if (this.raf) cancelAnimationFrame(this.raf); }

    /* --------------------------------------------------------- debug text */
    debugReport() {
      const P = this.particles, c = P.counts, pool = P.pool, K = SV.K, L = this.weather.lightning.stats, s = this.season;
      let heap = '';
      if (window.performance && performance.memory) heap = '\nheap ' + (performance.memory.usedJSHeapSize / 1048576).toFixed(1) + ' MB';
      return 'FPS ' + this.fps.toFixed(0) + '  ' + this.frameMs.toFixed(1) + ' ms  q' + this.qualityLevel.toFixed(2) +
        '\nparticles ' + P.active.length + '/' + P.capacity + '  (pool: ' + pool.created + ' made, ' + pool.free.length + ' free, peak ' + pool.peak + ')' +
        '\n rain ' + c[K.RAIN] + ' splash ' + c[K.SPLASH] + ' ripple ' + c[K.RIPPLE] + ' snow ' + c[K.SNOW] + '\n dust ' + c[K.DUST] + ' leaf ' + c[K.LEAF] + ' debris ' + c[K.DEBRIS] + ' mist ' + c[K.MIST] + ' fx ' + (c[K.SPARK] + c[K.DROP]) +
        '\nanimals ' + this.animals.animals.length + '  season ' + s.current + ' (' + s.t.toFixed(2) + ')  ' + this.weather.type +
        '\nbolts ' + L.strikes + ' aborted ' + L.aborted + ' hits ' + L.violations + (L.noSafe ? ' nosafe ' + L.noSafe : '') + heap;
    }
  }

  SV.App = App;

  /* ----------------------------------------------------------------- boot */
  function boot() {
    const canvas = document.getElementById('scene');
    if (!canvas) return;
    const app = new App(canvas);
    app.ui = new SV.UI(app);
    app.start();
    SV.app = app;                                           // handy for debugging in the console
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }
})(window.SV = window.SV || {});
