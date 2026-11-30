/* =============================================================================
 * main.js — application entry point.
 *
 *   App            renderer / scene / loop / adaptive performance
 *   OrbitDrag      hand-written camera controller (drag-orbit, zoom, auto-spin)
 *   pickQuality()  viewport-driven quality tier (particle pools, shadows, DPR)
 *
 * The render loop is a single requestAnimationFrame chain driven by deltaTime,
 * so animation speed is identical at 30, 60 or 144 Hz.
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD;
  const M = LD.M;

  /* ======================================================= quality tiers = */
  /**
   * Particle pools are allocated once at boot, so the tier is chosen from the
   * initial viewport. Later resizes only adjust pixel ratio + particle budget
   * (see App._watchPerformance), never reallocate.
   */
  function pickQuality(w, h) {
    const tiny = (w < 420 || h < 300);
    const small = !tiny && (w < 760 || h < 480);
    if (tiny) {
      return {
        tier: 'low', trees: 14, tufts: 0, houses: 7, lamps: 3, clouds: 6,
        leaves: 240, snow: 700, rain: 360, pollen: 90, mist: 5,
        shadow: 512, maxDpr: 1.25, aa: false
      };
    }
    if (small) {
      return {
        tier: 'medium', trees: 21, tufts: 26, houses: 10, lamps: 4, clouds: 9,
        leaves: 420, snow: 1300, rain: 620, pollen: 150, mist: 7,
        shadow: 1024, maxDpr: 1.6, aa: true
      };
    }
    return {
      tier: 'high', trees: 28, tufts: 48, houses: 14, lamps: 5, clouds: 12,
      leaves: 660, snow: 2200, rain: 1000, pollen: 220, mist: 10,
      shadow: 1024, maxDpr: 2, aa: true
    };
  }

  /* ========================================================== OrbitDrag == */
  /**
   * Minimal orbit controller (no Three.js examples dependency).
   *  - left/right drag  -> azimuth      (the required horizontal rotation)
   *  - up/down drag     -> polar angle, clamped so the camera stays above the
   *                        island's horizon and never flips
   *  - wheel / pinch    -> zoom factor applied on top of an aspect-aware
   *                        "fit distance", which is what keeps the whole island
   *                        framed inside a 320x200 iframe
   *  - idle             -> slow automatic spin resumes after 6 s of no input
   * All motion is exponentially damped with a dt-stable factor.
   */
  class OrbitDrag {
    constructor(THREE, camera, dom) {
      this.THREE = THREE;
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 7.5, 0);

      this.az = 0.62; this.azT = 0.62;
      this.pol = 1.08; this.polT = 1.08;       // polar angle from +Y
      this.zoom = 0.95; this.zoomT = 0.95;
      this.fitDist = 70;
      this.dist = 70;

      this.POL_MIN = 0.30;                      // near top-down limit
      this.POL_MAX = 1.46;                      // just above the horizon
      this.ZOOM_MIN = 0.52; this.ZOOM_MAX = 2.1;

      this.dragging = false;
      this.idle = 0;
      this.autoSpeed = 0.055;
      this._pointers = new Map();
      this._pinch = 0;

      this._bind();
    }

    _bind() {
      const dom = this.dom;
      const onDown = (e) => {
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.dragging = true;
        this.idle = 0;
        if (dom.setPointerCapture) { try { dom.setPointerCapture(e.pointerId); } catch (err) {} }
        if (this._pointers.size === 2) this._pinch = this._pinchDist();
      };
      const onMove = (e) => {
        const p = this._pointers.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        this.idle = 0;
        if (this._pointers.size >= 2) {
          // two-finger pinch -> zoom
          const d = this._pinchDist();
          if (this._pinch > 0 && d > 0) {
            this.zoomT = M.clamp(this.zoomT * (this._pinch / d), this.ZOOM_MIN, this.ZOOM_MAX);
          }
          this._pinch = d;
          return;
        }
        // Horizontal drag = orbit (primary requirement), vertical = pitch.
        this.azT -= dx * 0.0062;
        this.polT = M.clamp(this.polT - dy * 0.0045, this.POL_MIN, this.POL_MAX);
      };
      const onUp = (e) => {
        this._pointers.delete(e.pointerId);
        if (this._pointers.size < 2) this._pinch = 0;
        if (this._pointers.size === 0) this.dragging = false;
      };

      dom.addEventListener('pointerdown', onDown);
      dom.addEventListener('pointermove', onMove);
      dom.addEventListener('pointerup', onUp);
      dom.addEventListener('pointercancel', onUp);
      // Fallbacks: a release outside the canvas (or losing focus) must not
      // leave the controller stuck in "dragging" state.
      global.addEventListener('pointerup', onUp);
      global.addEventListener('blur', () => { this._pointers.clear(); this.dragging = false; this._pinch = 0; });
      dom.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.idle = 0;
        this.zoomT = M.clamp(this.zoomT * (1 + e.deltaY * 0.0012), this.ZOOM_MIN, this.ZOOM_MAX);
      }, { passive: false });
      // Block the iOS/Android page-scroll gesture over the canvas.
      dom.addEventListener('touchstart', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
      dom.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    _pinchDist() {
      const it = this._pointers.values();
      const a = it.next().value, b = it.next().value;
      if (!a || !b) return 0;
      return Math.hypot(a.x - b.x, a.y - b.y);
    }

    reset() {
      this.azT = 0.62; this.polT = 1.08; this.zoomT = 0.95; this.idle = 0;
    }

    /** Aspect-aware framing: keeps a sphere of radius `radius` fully visible. */
    fit(aspect, radius) {
      const vFov = this.camera.fov * Math.PI / 180;
      const dV = radius / Math.tan(vFov / 2);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const dH = radius / Math.tan(hFov / 2);
      this.fitDist = Math.max(dV, dH) * 0.92;
    }

    update(dt) {
      // Resume the gentle showreel spin when the user stops interacting.
      if (!this.dragging) {
        this.idle += dt;
        if (this.idle > 6) this.azT += dt * this.autoSpeed;
      }
      this.az = M.damp(this.az, this.azT, 7, dt);
      this.pol = M.damp(this.pol, this.polT, 7, dt);
      this.zoom = M.damp(this.zoom, this.zoomT, 6, dt);
      this.dist = M.damp(this.dist, this.fitDist * this.zoom, 6, dt);

      const sp = Math.sin(this.pol), cp = Math.cos(this.pol);
      const c = this.camera;
      c.position.set(
        this.target.x + this.dist * sp * Math.sin(this.az),
        this.target.y + this.dist * cp,
        this.target.z + this.dist * sp * Math.cos(this.az)
      );
      c.lookAt(this.target);
    }
  }

  /* ================================================================ App == */
  class App {
    constructor(THREE, canvas) {
      this.THREE = THREE;
      this.canvas = canvas;
      LD.initDayNight(THREE);

      const w = Math.max(1, canvas.clientWidth || window.innerWidth);
      const h = Math.max(1, canvas.clientHeight || window.innerHeight);
      this.quality = pickQuality(w, h);

      /* ---------------------------------------------------- renderer ---- */
      this.renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: this.quality.aa,
        powerPreference: 'high-performance',
        alpha: false,
        stencil: false
      });
      this.dpr = Math.min(global.devicePixelRatio || 1, this.quality.maxDpr);
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(w, h, false);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.setClearColor(0x9fd9f7, 1);

      /* ------------------------------------------------- scene/camera ---- */
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(42, w / h, 0.5, 1400);
      this.controls = new OrbitDrag(THREE, this.camera, canvas);

      /* ------------------------------------------------------ systems ---- */
      this.cycle = new LD.DayNightCycle(THREE, this.scene, { cycleSeconds: 15 });
      this.season = new LD.SeasonController({ duration: 20, blend: 0.3 });

      this.island = new LD.Island(THREE, this.quality);
      this.scene.add(this.island.group);

      // Landmarks are children of the island so they float with it.
      this.landmarks = [];

      // Big Ben is the island's centrepiece, set just off the north promenade.
      this.bigBen = new LD.BigBen(THREE);
      this.bigBen.group.position.set(-3, 0, -7);
      this.bigBen.group.rotation.y = 0.26;
      this.island.group.add(this.bigBen.group);
      this.landmarks.push(this.bigBen);

      // ...and the Eye faces it from the south bank, like the real skyline.
      this.eye = new LD.LondonEye(THREE);
      this.eye.group.position.set(3, 0, 12.6);
      this.eye.group.rotation.y = -0.16;
      this.island.group.add(this.eye.group);
      this.landmarks.push(this.eye);

      /* Tower Bridge straddles the Thames: local +X is aligned with the river's
         side vector, so the deck crosses the water at a right angle.        */
      const f = this.island.riverFrame(LD.BRIDGE_T);
      this.bridge = new LD.TowerBridge(THREE, { span: 12.5, towerX: 3.7 });
      this.bridge.group.position.set(f.p.x, -0.3, f.p.z);
      this.bridge.group.rotation.y = Math.atan2(-f.side.z, f.side.x);
      this.island.group.add(this.bridge.group);
      this.landmarks.push(this.bridge);

      this.weather = new LD.WeatherSystem(THREE, this.scene, this.quality);
      this.cycle.setShadowMapSize(this.quality.shadow);

      /* --------------------------------------------------------- misc ---- */
      this.audio = new LD.Ambience();
      this.hud = new LD.HUD(this);

      this.time = 0;
      this.last = 0;
      this.frames = 0; this.fpsAcc = 0; this.fps = 60; this.ms = 16;
      this._perfTimer = 0; this._lowStreak = 0; this._highStreak = 0;
      this._running = true;
      this._info = { fps: 60, ms: 16, particles: 0, budget: 1, dpr: this.dpr,
        tier: this.quality.tier, renderer: { calls: 0, tris: 0 } };

      this._bindWindow();
      this.resize();
      // One warm-up update so the very first displayed frame is fully dressed.
      this.step(0);
    }

    _bindWindow() {
      global.addEventListener('resize', () => this.resize());
      global.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
      document.addEventListener('visibilitychange', () => {
        // Avoid a huge dt (and a particle "teleport") when the tab returns.
        if (!document.hidden) this.last = performance.now();
      });
      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this._running = false;
        const err = document.getElementById('error');
        if (err) {
          err.hidden = false;
          err.innerHTML = '<b>WebGL context lost.</b><br>Please reload the page.';
        }
      }, false);
    }

    resize() {
      const canvas = this.canvas;
      const w = Math.max(1, canvas.clientWidth || window.innerWidth);
      const h = Math.max(1, canvas.clientHeight || window.innerHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      /* Framing sphere centred on the camera target (0, 7.5, 0): radius 33
         reaches Big Ben's finial (y ≈ 38.6) and the bridge approaches (r ≈ 23).
         Very short viewports trade a little headroom for a bigger island.   */
      this.controls.fit(this.camera.aspect, h < 260 ? 29 : 33);
      // On the very first layout, snap instead of easing in from a guess.
      if (!this._fitted) {
        this._fitted = true;
        this.controls.dist = this.controls.fitDist * this.controls.zoom;
      }
      this.hud.applyLayout();
    }

    /* ------------------------------------------- adaptive performance ---- */
    /**
     * Keeps long sessions smooth: if the average frame rate stays low we trim
     * the particle budget, then the pixel ratio, then the shadow resolution.
     * When headroom returns, the steps are restored in reverse order. Nothing
     * is reallocated, so the adjustment itself is free.
     */
    _watchPerformance(dt) {
      this._perfTimer += dt;
      if (this._perfTimer < 1) return;
      this._perfTimer = 0;
      const fps = this.fps;
      if (fps < 42) { this._lowStreak++; this._highStreak = 0; }
      else if (fps > 56) { this._highStreak++; this._lowStreak = 0; }
      else { this._lowStreak = 0; this._highStreak = 0; }

      if (this._lowStreak >= 3) {
        this._lowStreak = 0;
        if (this.weather.budget > 0.55) {
          this.weather.setBudget(this.weather.budget - 0.2);
        } else if (this.dpr > 0.85) {
          this.dpr = Math.max(0.8, this.dpr - 0.25);
          this.renderer.setPixelRatio(this.dpr);
        } else if (this.renderer.shadowMap.enabled && this.quality.shadow > 512) {
          this.cycle.setShadowMapSize(512);
          this.quality.shadow = 512;
        }
      } else if (this._highStreak >= 8) {
        this._highStreak = 0;
        const maxDpr = Math.min(global.devicePixelRatio || 1, this.quality.maxDpr);
        if (this.dpr < maxDpr) {
          this.dpr = Math.min(maxDpr, this.dpr + 0.25);
          this.renderer.setPixelRatio(this.dpr);
        } else if (this.weather.budget < 1) {
          this.weather.setBudget(this.weather.budget + 0.2);
        }
      }
    }

    /* --------------------------------------------------------- one step -- */
    step(dt) {
      const w = this.season.weights;

      this.season.update(dt);
      this.cycle.update(dt, w);

      this.island.update(dt, this.time, w, this.cycle);

      for (let i = 0; i < this.landmarks.length; i++) {
        const l = this.landmarks[i];
        l.update(dt, this.time, this.cycle);
        l.setLights(this.cycle.lampFactor);   // dusk light-up / dawn switch-off
      }

      /* Keep the particle volume locked to the island's bob so snow and leaves
         always disappear exactly at the lawn, never above or below it. */
      this.weather.root.position.y = this.island.group.position.y;
      this.weather.update(dt, this.time, w, this.camera, this.cycle);
      this.controls.update(dt);
      this.cycle.follow(this.camera);
      this.audio.update(dt, w, this.cycle);
    }

    frame(now) {
      if (!this._running) return;
      const raw = (now - this.last) / 1000;
      this.last = now;
      // Clamp dt: a backgrounded tab or a GC pause must not warp the sim.
      const dt = M.clamp(raw, 0, 0.1);
      this.time += dt;

      const t0 = performance.now();
      this.step(dt);
      this.renderer.render(this.scene, this.camera);
      this.ms = M.lerp(this.ms, performance.now() - t0, 0.1);

      /* ---- fps accounting + HUD ---------------------------------------- */
      this.frames++; this.fpsAcc += dt;
      if (this.fpsAcc >= 0.5) {
        this.fps = this.frames / this.fpsAcc;
        this.frames = 0; this.fpsAcc = 0;
      }
      const info = this._info;
      info.fps = this.fps; info.ms = this.ms;
      info.particles = this.weather.count;
      info.budget = this.weather.budget;
      info.dpr = this.dpr; info.tier = this.quality.tier;
      info.renderer.calls = this.renderer.info.render.calls;
      info.renderer.tris = this.renderer.info.render.triangles;
      this.hud.update(dt, info);

      this._watchPerformance(dt);
    }

    start() {
      const loop = (now) => {
        this.frame(now);
        this._raf = requestAnimationFrame(loop);
      };
      this.last = performance.now();
      this._raf = requestAnimationFrame(loop);
    }
  }

  /* =============================================================== boot == */
  LD.boot = function () {
    const THREE = global.THREE;
    const err = document.getElementById('error');
    const loading = document.getElementById('loading');

    function fail(msg) {
      if (loading) loading.hidden = true;
      if (err) { err.hidden = false; err.innerHTML = msg; }
    }

    if (!THREE) { fail('<b>Three.js failed to load.</b><br>Check your network connection and reload.'); return; }

    // WebGL capability probe before we build anything.
    try {
      const test = document.createElement('canvas');
      const gl = test.getContext('webgl') || test.getContext('experimental-webgl');
      if (!gl) throw new Error('no webgl');
    } catch (e) {
      fail('<b>WebGL is not available in this browser.</b>'); return;
    }

    try {
      const canvas = document.getElementById('scene');
      const app = new App(THREE, canvas);
      global.LONDON_APP = app;              // handy for debugging in the console
      app.start();
      if (loading) loading.hidden = true;
    } catch (e) {
      console.error(e);
      fail('<b>Something went wrong while building the scene.</b><br><code>' +
        String(e && e.message ? e.message : e) + '</code>');
    }
  };

  LD.App = App;
  LD.OrbitDrag = OrbitDrag;
  LD.pickQuality = pickQuality;
})(window);
