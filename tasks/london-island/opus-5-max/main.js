/* =====================================================================
   main.js — application shell
   ---------------------------------------------------------------------
   * renderer / scene / camera setup (version tolerant colour pipeline)
   * requestAnimationFrame loop driven by a clamped deltaTime
   * per-frame order: camera -> day/night -> weather -> atmosphere tint ->
     season style -> world animation -> render
   * responsive sizing (ResizeObserver), adaptive quality, HUD + keyboard
   ===================================================================== */
(function (LDN) {
  'use strict';
  const M = LDN.M;
  const CFG = LDN.CFG;

  function App () {
    this.canvas = document.getElementById('scene');
    this.elapsed = 0;
    this.frames = 0;
    this.fps = 60;
    this.fpsAvg = 60;
    this.hudTimer = 0;
    this.quality = 1;
    this.qTimer = 0;
    this.qDowngrades = 0;
    this.running = false;
    this.showStats = true;
    this._lastTime = 0;
  }

  /* ================================================================== */
  /* setup                                                               */
  /* ================================================================== */
  App.prototype.init = function () {
    const THREE = window.THREE;

    /* ---- colour pipeline: identical look on r137 … r160+ ----------
       Hex colours are authored in sRGB. With colour management on, three
       converts them to linear working space and converts back on output, so
       what you author is what you see. `cm` records whether that happened,
       because the custom sky/particle shaders have to convert themselves. */
    let cm = false;
    if (THREE.ColorManagement) {
      if ('enabled' in THREE.ColorManagement) { THREE.ColorManagement.enabled = true; cm = true; }
      if ('legacyMode' in THREE.ColorManagement) { THREE.ColorManagement.legacyMode = false; cm = true; }
    }

    const small = Math.min(window.innerWidth, window.innerHeight) < 420;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !small,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false
    });
    const r = this.renderer;
    let outSRGB = false;
    if ('outputColorSpace' in r && THREE.SRGBColorSpace) { r.outputColorSpace = THREE.SRGBColorSpace; outSRGB = true; }
    else if ('outputEncoding' in r && THREE.sRGBEncoding) { r.outputEncoding = THREE.sRGBEncoding; outSRGB = true; }
    if ('useLegacyLights' in r) r.useLegacyLights = true;              // stable light units
    if ('physicallyCorrectLights' in r) r.physicallyCorrectLights = false;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.setClearColor(0x0a1026, 1);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xcfe8ff, 0.005);

    this.camera = new THREE.PerspectiveCamera(42, 1.6, 0.5, 1400);

    LDN.Art.init(r);
    // custom shaders only need to encode sRGB themselves when colour
    // management is active and the renderer really writes sRGB
    LDN.Art.setOutputSRGB(cm && outSRGB);

    this.dayNight = new LDN.DayNight(this.scene, { startT: 0.13 });
    this.weather = new LDN.WeatherSystem(this.scene, { startSeason: 0 });
    this.world = new LDN.World(this.scene);
    this.world.applyStyle(this.weather.style, true);

    // framing: the island spans r=34 and Big Ben's finial sits near y=38,
    // so we look at y=10 from 82 units out — that keeps the whole silhouette
    // inside a 16:10 card while still feeling close.
    this.controls = new LDN.OrbitCamera(this.camera, this.canvas, {
      targetY: 10, radius: 82, polar: 1.11, azimuth: Math.PI * 0.21
    });
    const self = this;
    this.controls._onChange = function () { self.hideHint(); };

    this.audio = new LDN.Ambience();

    this.ctx = {
      scene: this.scene, camera: this.camera, renderer: r,
      dayNight: this.dayNight, weather: this.weather, world: this.world,
      camYaw: 0
    };

    this.bindUI();
    this.resize();
    window.addEventListener('resize', function () { self.resize(); });
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(function () { self.resize(); });
      this._ro.observe(document.getElementById('app'));
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { self.audio.suspend(); } else { self._lastTime = 0; self.audio.resumeIfEnabled(); }
    });
    this.canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      self.running = false;
      self.fatal('WebGL context lost — please reload the page.');
    });

    this.running = true;
  };

  /* ================================================================== */
  /* responsive sizing                                                   */
  /* ================================================================== */
  App.prototype.resize = function () {
    const app = document.getElementById('app');
    const w = Math.max(1, app.clientWidth || window.innerWidth);
    const h = Math.max(1, app.clientHeight || window.innerHeight);
    const aspect = w / h;

    // Narrow cards need a wider vertical field of view so the whole island
    // (and Big Ben's spire) still fits in frame.
    const fov = M.clamp(42 * (1.55 / Math.max(0.5, aspect)), 42, 68);
    this.camera.fov = fov;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.controls.fit(aspect);

    const tiny = Math.min(w, h) < 360;
    const dprCap = tiny ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap) * (this.quality < 0.7 ? 0.75 : 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);

    // world-space point sizing for the particle shaders
    const bufH = h * dpr;
    this.pixelScale = bufH / (2 * Math.tan((fov * Math.PI / 180) / 2));
    this.weather.syncFog(this.scene.fog, this.pixelScale);
  };

  /* ================================================================== */
  /* main loop                                                           */
  /* ================================================================== */
  App.prototype.frame = function (now) {
    const self = this;
    requestAnimationFrame(function (t) { self.frame(t); });
    if (!this.running) return;

    /* ---- deltaTime (clamped so a tab switch can't jolt the scene) -- */
    if (!this._lastTime) this._lastTime = now;
    let dt = (now - this._lastTime) / 1000;
    this._lastTime = now;
    if (!(dt > 0)) dt = 0.0001;
    const rawDt = dt;
    if (dt > 0.05) dt = 0.05;
    this.elapsed += dt;

    const ctx = this.ctx;

    /* 1. camera (keeps animating while dragging) */
    this.controls.update(dt);
    ctx.camYaw = this.controls.azimuth;

    /* 2. day / night cycle */
    const pal = this.dayNight.update(dt, this.elapsed, this.camera);

    /* 3. weather + seasons */
    const style = this.weather.update(dt, this.elapsed, ctx);

    /* 4. atmosphere: season tint multiplies the time-of-day palette */
    const fog = this.scene.fog;
    fog.color.copy(pal.fog).multiply(style.fogTint);
    const u = this.dayNight.skyMat.uniforms;
    u.uTop.value.multiply(style.skyTint);
    u.uMid.value.multiply(style.skyTint);
    u.uBot.value.multiply(style.skyTint);
    this.dayNight.sunLight.color.multiply(style.sunTint);
    this.dayNight.hemi.color.multiply(style.skyTint);

    /* 5. season colours on the world + 6. animation */
    this.world.applyStyle(style, false);
    this.world.update(dt, this.elapsed, ctx);

    /* 7. keep the particle shaders in sync with the fog */
    this.weather.syncFog(fog, this.pixelScale);

    /* 8. audio + HUD + adaptive quality */
    this.audio.update(dt, ctx);
    this.updateHud(dt, rawDt);
    this.adaptQuality(dt, rawDt);

    this.renderer.render(this.scene, this.camera);

    if (!this._booted) {
      this._booted = true;
      const l = document.getElementById('loader');
      l.classList.add('fade');
      setTimeout(function () { l.hidden = true; }, 600);
    }
  };

  /* ================================================================== */
  /* adaptive quality — protects long running sessions on weak GPUs      */
  /* ================================================================== */
  App.prototype.adaptQuality = function (dt, rawDt) {
    const inst = 1 / Math.max(0.0005, rawDt);
    this.fpsAvg = M.damp(this.fpsAvg, Math.min(inst, 240), 0.9, dt);
    this.qTimer += dt;
    if (this.qTimer < 2.5) return;
    this.qTimer = 0;
    if (this.fpsAvg < 42 && this.quality > 0.5) {
      this.quality = this.quality > 0.8 ? 0.7 : 0.45;
      this.qDowngrades++;
      this.weather.quality = this.quality;
      this.setShadows(this.quality > 0.5);
      this.resize();
    } else if (this.fpsAvg > 58 && this.quality < 1 && this.qDowngrades < 3) {
      this.quality = Math.min(1, this.quality + 0.25);
      this.weather.quality = this.quality;
      this.setShadows(this.quality > 0.5);
      this.resize();
    }
  };

  /** Toggling shadows needs every material recompiled, so do it rarely. */
  App.prototype.setShadows = function (on) {
    if (this.renderer.shadowMap.enabled === on) return;
    this.renderer.shadowMap.enabled = on;
    this.scene.traverse(function (o) {
      if (o.material) o.material.needsUpdate = true;
    });
  };

  /* ================================================================== */
  /* HUD                                                                 */
  /* ================================================================== */
  App.prototype.updateHud = function (dt, rawDt) {
    this.hudTimer += dt;
    if (this.hudTimer < 0.22) return;
    this.hudTimer = 0;
    const season = this.weather.season();
    const phase = this.dayNight.phase();
    this.el.seasonIcon.textContent = season.icon;
    this.el.seasonText.textContent = season.name;
    this.el.phaseIcon.textContent = phase.icon;
    this.el.clockText.textContent = this.dayNight.clock();
    if (this.showStats) {
      const fps = Math.round(this.fpsAvg);
      this.el.fpsText.textContent = fps;
      this.el.partText.textContent = this.weather.activeParticles();
      this.el.chipStats.classList.toggle('warn', fps < 40);
    }
    this.el.timeIcon.textContent = this.dayNight.paused ? '▶' : '⏸';
    if (this.el.timeText) this.el.timeText.textContent = this.dayNight.paused ? 'Resume' : 'Pause';
    this.el.speedText.textContent = this.dayNight.speed + '×';
    this.el.nightIcon.textContent = this.dayNight.isNight() ? '☀️' : '🌙';
    // the season button advertises what tapping it will do
    if (this.el.seasonBtnIcon) {
      const all = this.weather.seasons();
      this.el.seasonBtnIcon.textContent = all[(this.weather.seasonIndex() + 1) % 4].icon;
    }
  };

  App.prototype.hideHint = function () {
    const h = document.getElementById('hint');
    if (h && !h.classList.contains('gone')) h.classList.add('gone');
  };

  App.prototype.bindUI = function () {
    const self = this;
    const id = function (x) { return document.getElementById(x); };
    this.el = {
      seasonIcon: id('seasonIcon'), seasonText: id('seasonText'),
      phaseIcon: id('phaseIcon'), clockText: id('clockText'),
      fpsText: id('fpsText'), partText: id('partText'), chipStats: id('chipStats'),
      timeIcon: id('timeIcon'), timeText: id('timeText'), speedText: id('speedText'),
      nightIcon: id('nightIcon'), soundIcon: id('soundIcon'), seasonBtnIcon: id('seasonBtnIcon'),
      panel: id('panel'), hud: id('hud'), toolbar: id('toolbar')
    };
    const open = id('openNew');
    if (open) open.href = window.location.href;

    const act = function (name, btn) {
      switch (name) {
        case 'season':
          self.weather.nextSeason();
          self.hideHint();
          break;
        case 'time':
          self.dayNight.paused = !self.dayNight.paused;
          self.weather.paused = self.dayNight.paused;
          if (btn) btn.classList.toggle('on', self.dayNight.paused);
          break;
        case 'speed': {
          const next = { 1: 2, 2: 4, 4: 1 };
          self.dayNight.speed = next[self.dayNight.speed] || 1;
          self.weather.speed = self.dayNight.speed;
          if (btn) btn.classList.toggle('on', self.dayNight.speed !== 1);
          break;
        }
        case 'night':
          self.dayNight.skipTo(self.dayNight.isNight() ? 'noon' : 'night');
          break;
        case 'sound': {
          const on = self.audio.toggle();
          self.el.soundIcon.textContent = on ? '🔊' : '🔇';
          if (btn) btn.classList.toggle('on', !!on);
          break;
        }
        case 'panel': {
          const p = self.el.panel;
          p.hidden = !p.hidden;
          const b = self.el.toolbar.querySelector('[data-act="panel"]');
          if (b) { b.classList.toggle('on', !p.hidden); b.setAttribute('aria-expanded', String(!p.hidden)); }
          self.syncPanel();
          break;
        }
      }
    };

    document.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        act(b.getAttribute('data-act'), b.classList.contains('btn') ? b : null);
      });
    });
    document.querySelectorAll('#seasonBtns button').forEach(function (b) {
      b.addEventListener('click', function () {
        self.weather.skipToSeason(parseInt(b.getAttribute('data-season'), 10));
        self.syncPanel();
      });
    });
    document.querySelectorAll('#timeBtns button').forEach(function (b) {
      b.addEventListener('click', function () {
        self.dayNight.skipTo(b.getAttribute('data-phase'));
      });
    });

    window.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k >= '1' && k <= '4') { self.weather.skipToSeason(parseInt(k, 10) - 1); self.syncPanel(); }
      else if (k === 's' || k === 'S') act('season');
      else if (k === ' ') { e.preventDefault(); act('time', self.el.toolbar.querySelector('[data-act="time"]')); }
      else if (k === 't' || k === 'T') act('speed', self.el.toolbar.querySelector('[data-act="speed"]'));
      else if (k === 'n' || k === 'N') act('night');
      else if (k === 'm' || k === 'M') act('sound', self.el.toolbar.querySelector('[data-act="sound"]'));
      else if (k === 'h' || k === 'H') self.el.hud.classList.toggle('hidden');
      else if (k === 'r' || k === 'R') self.controls.reset();
      else if (k === 'f' || k === 'F') {
        self.showStats = !self.showStats;
        self.el.chipStats.style.display = self.showStats ? '' : 'none';
      } else if (k === 'ArrowLeft') self.controls.keyNudge(-1);
      else if (k === 'ArrowRight') self.controls.keyNudge(1);
      else if (k === 'Escape') { self.el.panel.hidden = true; }
      if (k !== 'Escape') self.hideHint();
    });
  };

  App.prototype.syncPanel = function () {
    const si = this.weather.seasonIndex();
    document.querySelectorAll('#seasonBtns button').forEach(function (b) {
      b.classList.toggle('on', parseInt(b.getAttribute('data-season'), 10) === si);
    });
  };

  App.prototype.fatal = function (msg) {
    const f = document.getElementById('fatal');
    const d = document.getElementById('fatalDetail');
    if (d && msg) d.textContent = msg;
    if (f) f.hidden = false;
    const l = document.getElementById('loader');
    if (l) l.hidden = true;
  };

  /* ================================================================== */
  /* boot                                                                */
  /* ================================================================== */
  function boot () {
    const app = new App();
    LDN.app = app;
    const ready = window.LDN_THREE_READY || Promise.reject(new Error('loader missing'));
    ready.then(function () {
      try {
        app.init();
        requestAnimationFrame(function (t) { app.frame(t); });
      } catch (err) {
        console.error(err);
        app.fatal((err && err.message) || String(err));
      }
    }, function (err) {
      console.error('Three.js failed to load', err);
      app.fatal((err && err.message) || 'no CDN reachable');
    });
  }

  LDN.App = App;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.LDN);
