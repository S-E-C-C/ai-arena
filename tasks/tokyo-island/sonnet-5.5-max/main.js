/* ==========================================================================
 * main.js  –  application glue: renderer, scene assembly, render loop, input, adaptive quality
 *
 * Module map (all classes live on window.TokyoIsland):
 *   util.js         math / noise / procedural geometry / GeometryBuilder / textures / toon materials
 *   environment.js  SkyDome, StarField, CelestialBodies, CloudField, SeaOfClouds, MountainRing, Fireflies
 *   landmarks.js    Landmark (base) + FujiMountain, ToriiGate, Pagoda, StoneLanterns, ArchBridge
 *   tokyo-tower.js  TokyoTower
 *   island.js       Island  (body, trees, pond, waterfall, islets … and the layout of all landmarks)
 *   maple-leaves.js MapleLeafSystem (object pool + particle physics, 1 draw call)
 *   day-night.js    DayNightCycle (15 s palette / light / lamp controller)
 *   camera-rig.js   CameraRig (drag / inertia / pinch / keyboard orbit)
 *   audio.js        AmbientAudio (Web Audio, optional)
 *   hud.js          HUD (DOM overlay)
 *
 * URL parameters (handy for demos / tests):
 *   ?t=0.45        start at day-phase u (0..1)      ?freeze=1   start paused
 *   ?yaw=30&pitch=15&zoom=1.2   initial camera       ?sway=0     no idle camera sway
 *   ?leaves=1200   leaf pool size                    ?q=2&lock=1 force a quality level
 *   ?hud=0         hide the HUD                      ?stats=1    always show the extra stats
 * ========================================================================== */
(function () {
  'use strict';
  const NS = window.TokyoIsland;
  const THREE = window.THREE;
  const $ = (id) => document.getElementById(id);

  function showFallback(msg) {
    const f = $('fallback');
    if (!f) return;
    const m = $('fallback-msg');
    if (m) m.textContent = msg;
    f.hidden = false;
    const l = $('loader');
    if (l) l.style.display = 'none';
  }

  /** Adaptive quality ladder: lower resolution first, then fewer leaves / smaller shadow maps. */
  const QUALITY = [
    { scale: 1.0, leaves: 1.0, shadow: 2048 },
    { scale: 0.85, leaves: 0.8, shadow: 2048 },
    { scale: 0.7, leaves: 0.6, shadow: 1024 },
    { scale: 0.55, leaves: 0.4, shadow: 1024 }
  ];
  const SPEEDS = [1, 2, 4, 8];

  class App {
    constructor(canvas, params) {
      this.canvas = canvas;
      this.params = params;
      this.container = $('app');
      this.disposed = false;
      this.paused = false;
      this.contextLost = false;
      this.elapsed = 0;           // animation clock (never advances more than 0.1 s per frame)
      this.quality = 0;
      this._lowCount = 0; this._highCount = 0; this._pAcc = 0; this._pFrames = 0;
      this.perf = { fps: 60, leaves: 0, calls: 0, tris: 0, res: 1 };

      this._initRenderer();
      this._initScene();
      this._initInput();
      this._initUI();

      this.resize();
      this.setQuality(params.q !== undefined ? Math.max(0, Math.min(3, params.q | 0)) : 0, true);
      // first frame: build every shader program and show the scene
      this.cycle.update(0, this.camera, 0);
      this.island.update(0, 0, this.cycle.state);
      this.render();
      this.container.classList.remove('is-loading');

      this._last = performance.now();
      this._loop = this._frame.bind(this);
      this._raf = requestAnimationFrame(this._loop);
    }

    /* ------------------------------------------------------------ renderer */
    _initRenderer() {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.canvas, antialias: true, alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true // keeps canvas pixels readable (screenshots / toDataURL) at a tiny cost
      });
      if (THREE.ColorManagement) THREE.ColorManagement.enabled = true;
      if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
      else if (THREE.sRGBEncoding !== undefined) renderer.outputEncoding = THREE.sRGBEncoding;
      if ('useLegacyLights' in renderer) renderer.useLegacyLights = true; // classic light units (intensity 1 = full albedo)
      renderer.toneMapping = THREE.NoToneMapping;  // keep the hand-picked cartoon colours untouched
      renderer.shadowMap.enabled = this.params.shadows !== 0;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setClearColor(0xcfeaff, 1);
      this.renderer = renderer;
      this.basePixelRatio = this.params.dpr || Math.min(window.devicePixelRatio || 1, 2);
      this.pixelRatio = this.basePixelRatio;

      this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.contextLost = true; }, false);
      this.canvas.addEventListener('webglcontextrestored', () => { this.contextLost = false; this._last = performance.now(); }, false);
    }

    /** Build a decorative module; if it throws, log it and carry on without it. */
    _optional(name, factory) {
      try { return factory(); } catch (err) { console.warn('[tokyo-island] optional module "' + name + '" disabled:', err); return null; }
    }

    /* --------------------------------------------------------------- scene */
    _initScene() {
      const p = this.params;
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(44, 16 / 10, 1, 2600);

      // environment (core: sky, sun/moon, stars, sea) + optional decoration that must never take the app down
      this.sky = new NS.SkyDome();
      this.stars = new NS.StarField(900);
      this.celestial = new NS.CelestialBodies();
      this.sea = new NS.SeaOfClouds();
      this.scene.add(this.sky.mesh, this.stars.points, this.celestial.group, this.sea.mesh);
      this.mountains = this._optional('mountains', () => new NS.MountainRing());
      this.clouds = this._optional('clouds', () => new NS.CloudField());
      this.birds = this._optional('birds', () => new NS.BirdFlock(7));
      if (this.mountains) this.scene.add(this.mountains.mesh);
      if (this.clouds) this.scene.add(this.clouds.group);
      if (this.birds) this.scene.add(this.birds.mesh);

      // the island and everything on it
      this.island = new NS.Island();
      this.scene.add(this.island.group);

      // leaves (object pool)
      const leafCount = p.leaves ? Math.max(50, Math.min(4000, p.leaves | 0)) : 800;
      this.leaves = new NS.MapleLeafSystem({
        count: leafCount,
        ground: (x, z) => this.island.heightAt(x, z),
        getIslandY: () => this.island.bobY,
        emitters: this.island.leafEmitters
      });
      this.scene.add(this.leaves.mesh);

      // time of day
      this.cycle = new NS.DayNightCycle({
        scene: this.scene, sky: this.sky, stars: this.stars, celestial: this.celestial, sea: this.sea, island: this.island,
        clouds: this.clouds, duration: 15, startPhase: p.t !== undefined ? p.t : 0.06
      });
      if (p.speed) this.cycle.setSpeed(+p.speed);
      if (p.freeze) this.cycle.paused = true;

      // camera
      this.rig = new NS.CameraRig(this.camera, this.canvas, {
        yaw: p.yaw || 0, pitch: p.pitch === undefined ? 13 : p.pitch, autoRotate: p.sway !== 0
      });
      if (p.zoom) { this.rig.zoom = this.rig.zoomTarget = Math.max(0.55, Math.min(1.5, +p.zoom)); }
    }

    /* --------------------------------------------------------------- input */
    _initInput() {
      this.audio = new NS.AmbientAudio();
      this._onKey = this._onKey.bind(this);
      window.addEventListener('keydown', this._onKey);
      // any interaction with the canvas dismisses the "drag to rotate" hint
      this.canvas.addEventListener('pointerdown', () => { if (this.hud) this.hud.dismissHint(); });
      this.canvas.addEventListener('mousedown', () => { if (this.hud) this.hud.dismissHint(); });
      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(this.container);
      }
      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
    }

    _initUI() {
      this.hud = new NS.HUD({
        onPause: () => this.togglePause(),
        onSpeed: () => this.cycleSpeed(),
        onRotate: () => this.toggleSway(),
        onSound: () => this.toggleSound(),
        onSeek: (u) => { this.cycle.setPhase(u); }
      });
      this.hud.setSoundSupported(this.audio.supported);
      this.hud.setSpeed(this.cycle.speed);
      this.hud.setPaused(this.cycle.paused);
      this.hud.setRotate(this.rig.autoRotate);
      if (this.params.hud === 0) this.hud.toggleHidden();
      if (this.params.stats) this.hud.el.stats.classList.remove('is-off');
    }

    /* ------------------------------------------------------------- actions */
    togglePause() {
      const p = this.cycle.togglePause();
      this.hud.setPaused(p);
      this.hud.toast(p ? 'Paused' : 'Running');
    }
    setSpeed(s) {
      this.cycle.setSpeed(s);
      this.hud.setSpeed(this.cycle.speed);
      this.hud.toast('Speed ×' + this.cycle.speed);
    }
    cycleSpeed() {
      const i = SPEEDS.indexOf(this.cycle.speed);
      this.setSpeed(SPEEDS[(i + 1) % SPEEDS.length]);
    }
    stepSpeed(dir) {
      let i = SPEEDS.indexOf(this.cycle.speed);
      if (i < 0) i = 0;
      this.setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i + dir))]);
    }
    toggleSway() {
      const on = this.rig.toggleAutoRotate();
      this.hud.setRotate(on);
      this.hud.toast(on ? 'Camera sway on' : 'Camera sway off');
    }
    async toggleSound() {
      const on = await this.audio.toggle();
      this.hud.setSound(on);
      this.hud.toast(on ? 'Sound on' : 'Sound off');
    }
    _onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const k = e.key;
      switch (k) {
        case ' ': case 'Spacebar': e.preventDefault(); this.togglePause(); break;
        case '1': case '2': case '3': case '4': this.setSpeed(SPEEDS[+k - 1]); break;
        case '+': case '=': this.stepSpeed(1); break;
        case '-': case '_': this.stepSpeed(-1); break;
        case 'n': case 'N': this.cycle.nextPhase(); this.hud.toast('Next phase'); break;
        case 'r': case 'R': this.toggleSway(); break;
        case 'm': case 'M': this.toggleSound(); break;
        case 'd': case 'D': this.hud.toggleStats(); break;
        case 'h': case 'H': this.hud.toggleHidden(); break;
        case '?': case '/': this.hud.toggleHelp(); break;
        case 'Escape': this.hud.toggleHelp(false); break;
        default: break;
      }
    }

    /* -------------------------------------------------------------- sizing */
    resize() {
      const w = Math.max(1, this.container.clientWidth | 0), h = Math.max(1, this.container.clientHeight | 0);
      this.width = w; this.height = h;
      this._applyPixelRatio();
      this.rig.resize(w, h);
      this._applyLeafCount();
      this._applyShadowRes();
    }
    /**
     * Active leaves = pool × quality level × viewport factor.  A 320x200 preview shows the same world
     * density as a full screen, which would look cluttered, so small viewports get fewer leaves.
     */
    _applyLeafCount() {
      const q = QUALITY[this.quality] || QUALITY[0];
      const viewport = Math.max(0.5, Math.min(1, Math.sqrt((this.width * this.height) / 420000)));
      this.leaves.setActiveCount(Math.round(this.leaves.capacity * q.leaves * viewport));
    }
    _applyPixelRatio() {
      const q = QUALITY[this.quality] || QUALITY[0];
      this.pixelRatio = Math.max(0.5, this.basePixelRatio * q.scale);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.width, this.height, false); // CSS keeps the canvas at 100 %
      this.cycle.pixelRatio = this.pixelRatio;
      this.island.fireflies.setViewport(this.height * this.pixelRatio, this.camera.fov);
    }

    /** Shadow-map size follows the quality level, capped for thumbnails (2048² is wasted on 320x200). */
    _applyShadowRes() {
      const q = QUALITY[this.quality] || QUALITY[0];
      const cap = this.width * this.pixelRatio <= 800 ? 1024 : 2048;
      [this.cycle.sun, this.cycle.moon].forEach((l, i) => {
        const size = Math.min(q.shadow, cap) / (i === 0 ? 1 : 2);
        if (l.shadow.mapSize.x !== size) {
          l.shadow.mapSize.set(size, size);
          if (l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; } // re-allocated lazily by three.js
        }
      });
    }

    /** Apply one rung of the adaptive-quality ladder. */
    setQuality(level, silent) {
      level = Math.max(0, Math.min(QUALITY.length - 1, level));
      this.quality = level;
      this._applyPixelRatio();
      this._applyLeafCount();
      this._applyShadowRes();
      if (!silent && this.hud) this.hud.toast('Quality ' + (level === 0 ? 'high' : level === 1 ? 'good' : level === 2 ? 'medium' : 'low'));
    }

    /* ---------------------------------------------------------- main loop */
    _frame(now) {
      if (this.disposed) return;
      this._raf = requestAnimationFrame(this._loop);
      if (this.contextLost) { this._last = now; return; }
      // deltaTime: raw (for the real-time cycle) and clamped (for physics / animation)
      const rawDt = Math.min(Math.max((now - this._last) / 1000, 0), 1.0);
      this._last = now;
      try {
        this.step(rawDt);
        this.render();
      } catch (err) {
        // never let one bad frame kill the loop (rAF is already re-armed above)
        if (!this._errLogged) { this._errLogged = true; console.error('[tokyo-island] frame error:', err); }
      }
      this._measure(rawDt);
    }

    /**
     * Advance the whole simulation by `rawDt` seconds (no rendering).
     * - day / night clock : real time (clamped to 0.5 s) so "15 s per day" holds even on slow machines
     * - physics / animation: clamped to 0.1 s so a hiccup can never make anything explode
     */
    step(rawDt) {
      const dt = Math.min(rawDt, 0.1);
      this.elapsed += dt;
      this.rig.update(dt);
      this.cycle.update(Math.min(rawDt, 0.5), this.camera, this.elapsed);
      const env = this.cycle.state;
      this.island.update(dt, this.elapsed, env);
      this.leaves.setNight(env.night);
      this.leaves.update(dt, this.elapsed);
      if (this.clouds) this.clouds.update(dt);
      this.sea.update(dt);
      if (this.birds) this.birds.update(dt, this.elapsed, env.daylight);
      this.renderer.setClearColor(this.cycle.cur.hor, 1); // safety net if the sky shader were unavailable
      this.hud.update(rawDt, env, this.perf);
    }

    render() {
      this.renderer.render(this.scene, this.camera);
      const info = this.renderer.info.render;
      this.perf.calls = info.calls;
      this.perf.tris = info.triangles;
      this.perf.res = this.pixelRatio;
      this.perf.leaves = this.leaves.active;
    }

    /** FPS meter + adaptive quality (hysteresis: drop fast, recover slowly). */
    _measure(rawDt) {
      if (rawDt > 0.5) { this._pAcc = 0; this._pFrames = 0; return; } // tab was hidden / debugger pause
      // the first 2.5 s include shader compilation / texture uploads: don't judge performance yet
      this._sinceStart = (this._sinceStart || 0) + rawDt;
      if (this._sinceStart < 2.5) { this._pAcc = 0; this._pFrames = 0; return; }
      this._pAcc += rawDt; this._pFrames++;
      if (this._pAcc < 1) return;
      const fps = this._pFrames / this._pAcc;
      this.perf.fps = Math.round(fps);
      this._pAcc = 0; this._pFrames = 0;
      if (this.params.lock) return;
      if (fps < 28) { this._lowCount++; this._highCount = 0; }
      else if (fps > 56) { this._highCount++; this._lowCount = 0; }
      else { this._lowCount = 0; this._highCount = 0; }
      if (this._lowCount >= 2 && this.quality < QUALITY.length - 1) {
        this.setQuality(this.quality + 1);
        this._lowCount = 0;
        this._recoverNeed = Math.min(30, (this._recoverNeed || 10) * 1.5); // back-off: don't oscillate between two levels
      } else if (this._highCount >= (this._recoverNeed || 10) && this.quality > 0) {
        this.setQuality(this.quality - 1);
        this._highCount = 0;
      }
    }

    dispose() {
      this.disposed = true;
      cancelAnimationFrame(this._raf);
      window.removeEventListener('keydown', this._onKey);
      window.removeEventListener('resize', this._onResize);
      if (this._ro) this._ro.disconnect();
      this.rig.dispose();
      this.leaves.dispose();
      this.island.dispose();
      if (this.clouds) NS.disposeObject(this.clouds.group);
      if (this.mountains) NS.disposeObject(this.mountains.mesh);
      if (this.birds) NS.disposeObject(this.birds.mesh);
      NS.disposeObject(this.sea.mesh);
      NS.disposeObject(this.sky.mesh);
      this.renderer.dispose();
    }
  }

  /* ------------------------------------------------------------------ boot */
  function parseParams() {
    const q = new URLSearchParams(window.location.search);
    const num = (k) => (q.has(k) && q.get(k) !== '' && !isNaN(+q.get(k)) ? +q.get(k) : undefined);
    // respect the OS "reduce motion" setting for the camera sway (the scene animation itself stays)
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    return {
      t: num('t'), speed: num('speed'), freeze: q.get('freeze') === '1',
      yaw: num('yaw'), pitch: num('pitch'), zoom: num('zoom'), sway: num('sway') !== undefined ? num('sway') : (reduce ? 0 : undefined),
      leaves: num('leaves'), q: num('q'), lock: q.get('lock') === '1' || num('q') !== undefined,
      hud: num('hud'), stats: q.get('stats') === '1', shadows: num('shadows'), dpr: num('dpr')
    };
  }

  function boot() {
    if (!THREE) {
      showFallback('Three.js could not be loaded (CDN unreachable?). Please check your connection and reload.');
      return;
    }
    const canvas = $('scene');
    try {
      const app = new App(canvas, parseParams());
      NS.app = app; // handy for debugging from the console
    } catch (err) {
      console.error(err);
      showFallback('WebGL is not available or failed to initialise: ' + (err && err.message ? err.message : err));
    }
  }

  boot();
})();
