/* ==========================================================================
 * main.js — application bootstrap
 *   • requestAnimationFrame loop with a clamped deltaTime
 *   • HiDPI + responsive canvas (ResizeObserver, pixel-budget cap)
 *   • adaptive quality (DPR cap + particle budgets) driven by measured FPS
 *   • pointer parallax / hover / tap-to-inspect animals
 *   • pauses cleanly when the tab is hidden (no catch-up explosion on return)
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const QUALITY = [
    { dpr: 1, budget: 0.45 },
    { dpr: 1.5, budget: 0.72 },
    { dpr: 2, budget: 1 },
  ];
  const MAX_DT = 0.05; // never integrate more than 50 ms in one step
  const MAX_BACKING_PIXELS = 3.4e6; // ~4K-safe fill-rate ceiling

  class App {
    constructor() {
      this.canvas = document.getElementById('scene');
      this.stage = document.getElementById('stage');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.world = new SV.World();
      this.quality = 2;
      this.maxQuality = 2;
      this.paused = false;
      this.last = 0;
      this.fps = 60;
      this.frameMs = 0;
      this._frames = 0;
      this._acc = 0;
      this._low = 0;
      this._high = 0;
      this._resizePending = false;
      this.frame = this.frame.bind(this);

      this.setQuality(2, true);
      this.resize();
      if (typeof ResizeObserver !== 'undefined') {
        this.ro = new ResizeObserver(() => this.scheduleResize());
        this.ro.observe(this.stage);
      }
      window.addEventListener('resize', () => this.scheduleResize());
      document.addEventListener('visibilitychange', () => {
        this.last = 0; // fresh timestamp on return → no giant dt
      });
      this.bindPointer();
      this.ui = new SV.UI(this);
      document.documentElement.classList.add('is-ready');
    }

    scheduleResize() {
      if (this._resizePending) return;
      this._resizePending = true;
      requestAnimationFrame(() => {
        this._resizePending = false;
        this.resize();
      });
    }

    resize() {
      const r = this.stage.getBoundingClientRect();
      const cssW = Math.max(1, Math.round(r.width));
      const cssH = Math.max(1, Math.round(r.height));
      let dpr = Math.min(window.devicePixelRatio || 1, QUALITY[this.quality].dpr);
      if (cssW * cssH * dpr * dpr > MAX_BACKING_PIXELS) dpr = Math.sqrt(MAX_BACKING_PIXELS / (cssW * cssH));
      const bw = Math.max(1, Math.round(cssW * dpr));
      const bh = Math.max(1, Math.round(cssH * dpr));
      if (this.canvas.width !== bw || this.canvas.height !== bh) {
        this.canvas.width = bw;
        this.canvas.height = bh;
      }
      this.canvas.style.width = cssW + 'px';
      this.canvas.style.height = cssH + 'px';
      this.world.resize(cssW, cssH, bw / cssW, this.quality);
    }

    setQuality(q, silent) {
      this.quality = q;
      this.world.particles.budgetScale = QUALITY[q].budget;
      if (!silent) this.resize();
    }

    bindPointer() {
      const c = this.canvas;
      const w = this.world;
      const locate = (e) => {
        const r = c.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        return [px, py, r];
      };
      c.addEventListener('pointermove', (e) => {
        const [px, py, r] = locate(e);
        if (e.pointerType === 'mouse') {
          w.pointer.active = true;
          w.pointer.x = (px / r.width) * 2 - 1;
        }
        w.hovered = w.pick(px / w.scale, py / w.scale);
        c.style.cursor = w.hovered ? 'pointer' : 'default';
      });
      c.addEventListener('pointerleave', () => {
        w.pointer.active = false;
        w.hovered = null;
      });
      c.addEventListener('pointerdown', (e) => {
        const [px, py] = locate(e);
        const a = w.pick(px / w.scale, py / w.scale);
        w.selected = a;
        w.selectT = a ? 5 : 0;
      });
    }

    /** Adaptive quality with hysteresis: drop fast when struggling, recover slowly. */
    trackPerf(dt) {
      this._frames++;
      this._acc += dt;
      if (this._acc < 0.5) return;
      this.fps = this._frames / this._acc;
      this._frames = 0;
      this._acc = 0;
      if (document.hidden || this.paused) return;
      if (this.fps < 40) {
        this._low += 0.5;
        this._high = 0;
      } else if (this.fps > 56) {
        this._high += 0.5;
        this._low = 0;
      } else {
        this._low = 0;
        this._high = 0;
      }
      if (this._low >= 3 && this.quality > 0) {
        this.setQuality(this.quality - 1);
        this._low = 0;
      } else if (this._high >= 25 && this.quality < this.maxQuality) {
        this.setQuality(this.quality + 1);
        this._high = 0;
      }
    }

    frame(now) {
      requestAnimationFrame(this.frame);
      if (!this.last) this.last = now;
      let dt = (now - this.last) / 1000;
      this.last = now;
      if (!(dt >= 0)) dt = 0;
      const t0 = performance.now();
      if (!this.paused) this.world.update(Math.min(dt, MAX_DT));
      this.world.render(this.ctx);
      const ms = performance.now() - t0;
      this.frameMs += (ms - this.frameMs) * 0.1;
      this.trackPerf(dt);
      this.ui.update(dt);
    }

    start() {
      requestAnimationFrame(this.frame);
    }
  }

  function boot() {
    try {
      SV.app = new App();
      SV.app.start();
    } catch (err) {
      const el = document.getElementById('fatal');
      if (el) {
        el.hidden = false;
        el.textContent = 'Could not start the savannah: ' + (err && err.message ? err.message : err);
      }
      throw err;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
