/* ==========================================================================
 * main.js — application bootstrap and render loop
 *
 *   frame order  ─ advance season weights
 *                ─ advance day clock + solve atmosphere (sun/moon/sky/lights/fog)
 *                ─ weather (particles, wind, showers) may modulate the atmosphere
 *                ─ apply lights/fog  ─ camera rig  ─ scene modules  ─ sky  ─ render
 *
 * Robustness rules:
 *   • every subsystem is constructed and updated inside try/catch – one broken
 *     module is logged and disabled instead of blanking the whole scene
 *   • delta-time is clamped (tab switches / debugger pauses never teleport the simulation)
 *   • an adaptive quality governor lowers resolution / shadows / particle budget if the GPU is slow
 *   • WebGL context loss is handled (preventDefault => three.js restores resources on its own)
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;

  /* ------------------------------------------------------------ fatal screen */
  function showFatal(title, detail) {
    const el = document.getElementById('fatal');
    if (!el) return;
    el.hidden = false;
    el.querySelector('.fatal-title').textContent = title;
    el.querySelector('.fatal-detail').textContent = detail || '';
    const loader = document.getElementById('loader');
    if (loader) loader.classList.add('done');
  }

  if (!THREE || !NS || !NS.core) {
    showFatal('Three.js could not be loaded', 'The page loads Three.js r149 from a CDN (jsDelivr → unpkg → cdnjs). Please check your network connection and reload.');
    return;
  }

  /* Classic (non colour-managed) pipeline: what we author is what is displayed.
     (harmless no-ops on r149; keeps newer builds looking the same)                */
  if (THREE.ColorManagement) { try { THREE.ColorManagement.enabled = false; THREE.ColorManagement.legacyMode = true; } catch (e) { /* ignore */ } }

  const core = NS.core, Kit = NS.kit, W = NS.world;
  const { clamp } = core;

  /** Quality levels used by the governor (and the manual quality menu). */
  // dpr = max device-pixel-ratio, px = max rendered pixels (keeps 4K / retina canvases affordable), shadow = shadow-map size
  const LEVELS = [
    { dpr: 2.0, px: 3.8e6, shadow: 2048, particles: 1.0 },
    { dpr: 1.5, px: 2.8e6, shadow: 2048, particles: 0.8 },
    { dpr: 1.25, px: 2.0e6, shadow: 1024, particles: 0.6 },
    { dpr: 1.0, px: 1.4e6, shadow: 1024, particles: 0.45 },
    { dpr: 0.8, px: 0.9e6, shadow: 0, particles: 0.3 },
  ];

  class App {
    constructor() {
      this.canvas = document.getElementById('scene');
      this.stage = document.getElementById('stage');
      this.time = 0;                    // global animation time (seconds, accumulated from clamped deltas)
      this.last = 0;
      this.mods = [];                   // {name, obj, failed}
      this.level = 0;
      this.qualityMode = 'auto';
      this.compact = false;
      this.size = { w: 1, h: 1 };
      this.metrics = { fps: 60, frameMs: 16, calls: 0, tris: 0, geos: 0, texs: 0, particles: 0 };
      this._fpsAcc = 0; this._fpsFrames = 0; this._gov = { acc: 0, frames: 0, low: 0, warm: 0 };
      this.contextLost = false;
      this.ready = false;
      this.broken = {};                 // stage name -> true once it threw (see step())
      this._w = [1, 0, 0, 0];
      this.atm = null;
    }

    /** Construct a subsystem; failures are isolated. */
    mod(name, factory, critical) {
      try {
        const obj = factory();
        this.mods.push({ name, obj, failed: false });
        return obj;
      } catch (e) {
        console.error('[LondonIsland] module "' + name + '" failed to build:', e);
        if (critical) throw e;
        return null;
      }
    }

    init() {
      /* ---- renderer ---- */
      let renderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
      } catch (e) {
        showFatal('WebGL is not available', 'Your browser or device could not create a WebGL context, so the 3D scene cannot be shown.');
        return false;
      }
      this.renderer = renderer;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setClearColor(0xbfe3ff, 1);
      // If a custom shader hook fails to compile, fall back to plain toon materials instead of a blank world.
      if (renderer.debug) renderer.debug.onShaderError = (gl, program, vs, fs) => {
        console.error('[LondonIsland] shader error', gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs));
        Kit.disableHooks();
      };
      this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.contextLost = true; console.warn('[LondonIsland] WebGL context lost'); }, false);
      this.canvas.addEventListener('webglcontextrestored', () => { this.contextLost = false; console.info('[LondonIsland] WebGL context restored'); }, false);

      /* ---- scene + camera ---- */
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(42, 1.6, 0.5, 1500);
      this.rig = new NS.CameraRig(this.camera, this.canvas);

      /* ---- shared materials ---- */
      Kit.night.init();

      /* ---- world ---- */
      const layout = W.makeLayout();
      this.cycle = this.mod('cycle', () => new NS.DayNightCycle(this.scene, renderer), true);
      this.island = this.mod('island', () => new NS.Island(this.scene)) || { root: (() => { const g = new THREE.Group(); this.scene.add(g); return g; })(), update() {} };
      this.thames = this.mod('thames', () => new NS.Thames(this.island));
      this.bigBen = this.mod('bigben', () => new NS.BigBen(this.island));
      this.parliament = this.mod('parliament', () => new NS.Parliament(this.island));
      this.eye = this.mod('londoneye', () => new NS.LondonEye(this.island));
      this.bridge = this.mod('towerbridge', () => new NS.TowerBridge(this.island));
      this.skyline = this.mod('skyline', () => new NS.Skyline(this.island));
      this.town = this.mod('town', () => new NS.Town(this.island, layout));
      this.nature = this.mod('nature', () => new NS.Nature(this.island, layout));
      this.sky = this.mod('sky', () => new NS.Sky(this.scene, this.camera));
      this.weather = this.mod('weather', () => new NS.WeatherSystem(this.scene, this.camera, this.island), true);
      this.sound = new NS.SoundScape();
      this.ui = this.mod('ui', () => new NS.HUD(this));

      /* ---- sizing ---- */
      this.resize();
      if (root.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.stage);
      root.addEventListener('resize', () => this.resize());
      document.addEventListener('visibilitychange', () => { if (document.hidden && this.sound.enabled) this.sound.toggle(); });

      this.applyUrlParams();
      this.applyLevel(this.compact ? 1 : 0);

      /* ---- warm-up: compile every shader program once, then show the scene ---- */
      try {
        this.step(0.016, 0.016);                 // populate lights / uniforms so programs compile with the right defines
        renderer.compile(this.scene, this.camera);
      } catch (e) { console.warn('[LondonIsland] precompile skipped:', e); }
      this.ready = true;
      return true;
    }

    /* ------------------------------------------------------------- URL deep-links
     *   ?season=winter|0..3   ?time=dawn|noon|dusk|night|0..1   ?pause=1   ?debug=1   ?rotate=0   ?sound=1 ... */
    applyUrlParams() {
      let q;
      try { q = new URLSearchParams(root.location.search); } catch (e) { return; }
      const seasons = { spring: 0, summer: 1, autumn: 2, fall: 2, winter: 3 };
      if (q.has('season')) {
        const v = q.get('season').toLowerCase();
        const k = v in seasons ? seasons[v] : parseInt(v, 10);
        if (k >= 0 && k < 4) { const tl = this.weather.timeline; tl.lock(k); tl.weights.fill(0); tl.weights[k] = 1; tl.index = k; }
      }
      if (q.has('time')) {
        const v = q.get('time').toLowerCase();
        const presets = { dawn: 0.012, morning: 0.12, noon: 0.25, day: 0.25, dusk: 0.47, sunset: 0.5, night: 0.76, midnight: 0.75 };
        const p = v in presets ? presets[v] : parseFloat(v);
        if (isFinite(p)) this.cycle.clock.setPhase(p);
      }
      if (q.get('pause') === '1') this.cycle.clock.paused = true;
      if (q.get('rotate') === '0') this.rig.autoRotate = false;
      if (q.get('debug') === '1' && this.ui) this.ui.setDebug(true);
      if (q.has('az')) this.rig.az = this.rig.azS = parseFloat(q.get('az')) || 0;
      if (q.has('el')) this.rig.el = this.rig.elS = clamp(parseFloat(q.get('el')) || this.rig.el, 0.04, 1.2);
    }

    /* ------------------------------------------------------------------ sizing */
    resize() {
      if (!this.renderer) return;
      const r = this.stage.getBoundingClientRect();
      const w = Math.max(2, Math.floor(r.width)), h = Math.max(2, Math.floor(r.height));
      if (w === this.size.w && h === this.size.h && this._sized) return;
      this._sized = true;
      this.size.w = w; this.size.h = h;
      this.compact = w < 520 || h < 340;
      document.body.classList.toggle('compact', this.compact);
      document.body.classList.toggle('tiny', w < 380 || h < 250);
      this.applyPixelRatio();
      this.renderer.setSize(w, h, false);
      this.rig.setAspect(w / h, this.compact);
      if (this.weather) this.weather.setViewportHeight(h);
      this.rig.update(0);
    }

    /* ---------------------------------------------------------- quality levels */
    /** Device-pixel-ratio for the current level AND the current stage size (so resizing keeps the pixel budget). */
    applyPixelRatio() {
      const L = LEVELS[this.level];
      const budget = Math.sqrt(L.px / Math.max(1, this.size.w * this.size.h));          // pixel-count cap expressed as a ratio
      this.renderer.setPixelRatio(Math.max(0.6, Math.min(root.devicePixelRatio || 1, L.dpr, budget)));
    }
    applyLevel(i) {
      this.level = clamp(i, 0, LEVELS.length - 1);
      const L = LEVELS[this.level];
      this.applyPixelRatio();
      this.renderer.setSize(this.size.w, this.size.h, false);
      if (this.cycle) this.cycle.setShadowSize(this.compact ? Math.min(L.shadow, 1024) : L.shadow);
      if (this.weather) this.weather.setQuality(L.particles);
    }
    setQualityMode(mode) {
      this.qualityMode = mode;
      this._gov.low = 0; this._gov.warm = 0;
      if (mode === 'high') this.applyLevel(0);
      else if (mode === 'medium') this.applyLevel(2);
      else if (mode === 'low') this.applyLevel(4);
      else this.applyLevel(this.compact ? 1 : 0);
    }
    /** Adaptive governor: 2-second windows; two consecutive slow windows (< 30 fps) step the quality down. */
    _govern(rawDt) {
      const g = this._gov;
      if (rawDt > 0.5) { g.acc = 0; g.frames = 0; return; }     // tab was hidden / debugger pause: ignore
      g.warm += rawDt;
      if (g.warm < 3.5 || this.qualityMode !== 'auto') return;   // let shaders compile / textures upload first
      g.acc += rawDt; g.frames++;
      if (g.acc >= 2) {
        const fps = g.frames / g.acc;
        g.low = fps < 30 ? g.low + 1 : 0;
        g.acc = 0; g.frames = 0;
        if (g.low >= 2 && this.level < LEVELS.length - 1) { this.applyLevel(this.level + 1); g.low = 0; console.info('[LondonIsland] quality -> level', this.level); }
      }
    }

    /* ------------------------------------------------------------------- loop */
    /** Run one simulation step (also used once during warm-up). */
    step(dt, now) {
      this.time += dt;
      const t = this.time;
      // each stage is individually guarded: a throwing stage is disabled, the rest of the frame still runs
      const guard = (name, fn) => {
        if (this.broken[name]) return;
        try { fn(); } catch (e) { this.broken[name] = true; console.error('[LondonIsland] stage "' + name + '" disabled after error:', e); }
      };
      let w = this._w, atm = this.atm;
      guard('season', () => { w = this.weather.advanceSeason(dt); this._w = w; });         // 1) season weights
      guard('atmosphere', () => { atm = this.cycle.update(dt, w); atm.seasonWeights = w; this.atm = atm; });   // 2) clock + atmosphere
      if (!atm) return;                                         // nothing sensible to render without an atmosphere
      guard('weather', () => this.weather.update(dt, t, atm));  // 3) weather may modulate the atmosphere
      guard('lights', () => this.cycle.apply(this.camera, t));  // 4) lights / fog / clear colour
      guard('camera', () => this.rig.update(dt));               // 5) camera pose
      for (const m of this.mods) {                              // 6) scene modules
        const o = m.obj;
        if (m.failed || !o || o === this.cycle || o === this.weather || o === this.ui || typeof o.update !== 'function') continue;
        try {
          if (o === this.sky) o.update(dt, t, atm, this.weather.state); else o.update(dt, t, atm);
        } catch (e) { m.failed = true; console.error('[LondonIsland] module "' + m.name + '" disabled after error:', e); }
      }
      if (this.sound.ctx) guard('audio', () => this.sound.update(dt, atm, this.weather.state, this.cycle.events));
    }

    tick(now) {
      root.requestAnimationFrame((n) => this.tick(n));
      const raw = this.last ? (now - this.last) / 1000 : 0.016;
      this.last = now;
      if (this.contextLost || !this.ready) return;
      const dt = clamp(raw, 0.0005, 0.1);                       // never let a stall teleport the simulation

      this.step(dt, now);
      this.renderer.render(this.scene, this.camera);

      // ---- metrics (cheap; renderer.info is reset automatically every render call)
      const info = this.renderer.info, m = this.metrics;
      this._fpsAcc += raw; this._fpsFrames++;
      if (this._fpsAcc >= 0.5) {
        m.fps = this._fpsFrames / this._fpsAcc; m.frameMs = (this._fpsAcc / this._fpsFrames) * 1000;
        this._fpsAcc = 0; this._fpsFrames = 0;
        m.calls = info.render.calls; m.tris = info.render.triangles;
        m.geos = info.memory.geometries; m.texs = info.memory.textures;
        m.particles = this.weather.particleCount;
      }
      this._govern(raw);
      if (this.ui) { try { this.ui.update(dt); } catch (e) { console.error('[LondonIsland] UI error', e); this.ui = null; } }

      if (!this._shown) { this._shown = true; const l = document.getElementById('loader'); if (l) { l.classList.add('done'); setTimeout(() => { l.hidden = true; }, 900); } }
    }

    start() { root.requestAnimationFrame((n) => this.tick(n)); }
  }

  function boot() {
    const app = new App();
    root.LondonIslandApp = app;                                  // handy for debugging in the console
    let ok = false;
    try { ok = app.init(); } catch (e) {
      console.error('[LondonIsland] fatal init error:', e);
      showFatal('Something went wrong while building the scene', String(e && e.message ? e.message : e));
      return;
    }
    if (ok) app.start();
  }

  // Building the world + pre-compiling shaders is synchronous and can take a second on slow machines:
  // yield one frame first so the loader card is actually painted instead of a blank page.
  function bootSoon() {
    if (root.__LI_SYNC_BOOT || typeof root.requestAnimationFrame !== 'function') { boot(); return; }
    root.requestAnimationFrame(() => root.setTimeout(boot, 20));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootSoon);
  else bootSoon();
})(typeof window !== 'undefined' ? window : globalThis);
