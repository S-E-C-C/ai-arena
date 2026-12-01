/* ============================================================================
 * main.js — application entry point
 *
 *   App   renderer / scene / lights / render loop / resize / quality ladder
 *   Hud   the small overlay widgets, buttons and keyboard shortcuts
 *
 * Loaded as a classic script; it waits for window.ThreeReady (see index.html)
 * before touching anything in the THREE namespace.
 * ========================================================================== */
(function () {
  'use strict';

  var TI = window.TI;
  var U = TI.util;

  /* bounding radius of "the interesting stuff" around the camera target,
     used to frame the scene identically at any aspect ratio (incl. 320x200) */
  var FIT_RADIUS = 23;

  /* ========================================================================
   *  HUD
   * ===================================================================== */
  function Hud(app) {
    this.app = app;
    var $ = function (id) { return document.getElementById(id); };
    this.el = {
      clockChip: $('clockChip'), phaseIcon: $('phaseIcon'), clockTime: $('clockTime'),
      phaseName: $('phaseName'), statsChip: $('statsChip'), fps: $('fpsVal'),
      leaf: $('leafVal'), draw: $('drawVal'),
      play: $('btnPlay'), speed: $('btnSpeed'), leaves: $('btnLeaves'),
      audio: $('btnAudio'), stats: $('btnStats'), info: $('btnInfo'),
      panel: $('panel'), panelClose: $('panelClose')
    };
    this.speeds = [1, 2, 4, 8];
    this.speedIdx = 0;
    this.densities = [0.5, 1, 1.7];
    this.densityIdx = 1;
    this._uiAcc = 0.2;
    this._statAcc = 0;
    this._lastPhase = '';
    this.bind();
    this.syncButtons();
  }

  Hud.prototype.bind = function () {
    var self = this, app = this.app, el = this.el;

    el.play.addEventListener('click', function () { self.togglePause(); });
    el.speed.addEventListener('click', function () { self.cycleSpeed(); });
    el.clockChip.addEventListener('click', function () { self.cycleSpeed(); });
    el.leaves.addEventListener('click', function () { self.cycleDensity(); });
    el.stats.addEventListener('click', function () { self.toggleStats(); });
    el.info.addEventListener('click', function () { self.togglePanel(); });
    el.panelClose.addEventListener('click', function () { self.togglePanel(false); });
    el.audio.addEventListener('click', function () { self.toggleAudio(); });

    /* ---------------- keyboard shortcuts ---------------- */
    window.addEventListener('keydown', function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var k = e.key;
      switch (k) {
        case ' ': case 'Spacebar': self.togglePause(); e.preventDefault(); break;
        case ']': case '+': case '=': self.cycleSpeed(1); break;
        case '[': case '-': case '_': self.cycleSpeed(-1); break;
        case '1': app.cycle.jumpTo(0.02); break;      /* noon    */
        case '2': app.cycle.jumpTo(0.255); break;     /* dusk    */
        case '3': app.cycle.jumpTo(0.5); break;       /* night   */
        case '4': app.cycle.jumpTo(0.73); break;      /* dawn    */
        case 'l': case 'L': self.cycleDensity(); break;
        case 'f': case 'F': self.toggleStats(); break;
        case 'm': case 'M': self.toggleAudio(); break;
        case 'h': case 'H': case '?': self.togglePanel(); break;
        case 'r': case 'R': app.rig.reset(); break;
        case 'ArrowLeft': app.rig.nudge(0.12, 0); e.preventDefault(); break;
        case 'ArrowRight': app.rig.nudge(-0.12, 0); e.preventDefault(); break;
        case 'ArrowUp': app.rig.nudge(0, -0.07); e.preventDefault(); break;
        case 'ArrowDown': app.rig.nudge(0, 0.07); e.preventDefault(); break;
        default: break;
      }
    });
  };

  Hud.prototype.togglePause = function () {
    var c = this.app.cycle;
    c.paused = !c.paused;
    this.el.play.textContent = c.paused ? '▶' : '⏸';
    this.el.play.classList.toggle('on', c.paused);
  };

  Hud.prototype.cycleSpeed = function (dir) {
    this.speedIdx = (this.speedIdx + (dir || 1) + this.speeds.length) % this.speeds.length;
    var s = this.speeds[this.speedIdx];
    this.app.cycle.speed = s;
    this.el.speed.firstChild.textContent = s + '×';
    this.el.speed.classList.toggle('on', s !== 1);
    this.el.speed.title = 'Day-night cycle speed: ' + s + '× (one day = ' +
      (this.app.cycle.period / s).toFixed(1) + 's)';
  };

  Hud.prototype.cycleDensity = function () {
    this.densityIdx = (this.densityIdx + 1) % this.densities.length;
    this.app.leafDensity = this.densities[this.densityIdx];
    this.app.applyQuality();
    var names = ['low', 'medium', 'high'];
    this.el.leaves.title = 'Maple leaf density: ' + names[this.densityIdx] + ' (L)';
    this.el.leaves.classList.toggle('on', this.densityIdx !== 1);
  };

  Hud.prototype.toggleStats = function () {
    var hidden = this.el.statsChip.classList.toggle('hidden');
    this.el.stats.classList.toggle('on', !hidden);
  };

  Hud.prototype.togglePanel = function (force) {
    var open = force !== undefined ? force : this.el.panel.classList.contains('closed');
    this.el.panel.classList.toggle('closed', !open);
    this.el.panel.setAttribute('aria-hidden', open ? 'false' : 'true');
    this.el.info.classList.toggle('on', open);
  };

  Hud.prototype.toggleAudio = function () {
    var on = this.app.audio.toggle();
    this.el.audio.textContent = on ? '🔊' : '🔇';
    this.el.audio.classList.toggle('on', !!on);
    if (on === false && !this.app.audio.ready) {
      this.el.audio.title = 'Web Audio is not available in this browser';
    }
  };

  Hud.prototype.syncButtons = function () {
    this.el.stats.classList.add('on');
    this.el.leaves.title = 'Maple leaf density: medium (L)';
  };

  /** HUD text is refreshed a few times per second, never every frame */
  Hud.prototype.update = function (dt, st) {
    this._uiAcc += dt;
    if (this._uiAcc >= 0.12) {
      this._uiAcc = 0;
      this.el.clockTime.textContent = st.clock;
      if (st.phase !== this._lastPhase) {
        this._lastPhase = st.phase;
        this.el.phaseName.textContent = st.phase;
        this.el.phaseIcon.textContent = st.icon;
      }
    }
    this._statAcc += dt;
    if (this._statAcc >= 0.35) {
      this._statAcc = 0;
      if (!this.el.statsChip.classList.contains('hidden')) {
        this.el.fps.textContent = Math.round(this.app.perf.fps);
        this.el.leaf.textContent = this.app.leaves.count;
        this.el.draw.textContent = this.app.renderer.info.render.calls;
      }
    }
  };

  /* ========================================================================
   *  APP
   * ===================================================================== */
  function App() {
    this.canvas = document.getElementById('scene');
    this.leafDensity = 1;
    this.elapsed = 0;
    this.lastTime = 0;
    this.running = false;
  }

  App.prototype.init = function () {
    var self = this;

    /* ---------------- renderer ---------------- */
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setClearColor(0x0a0f22, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    /* ---------------- scene & camera ---------------- */
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xcdeafc, 80, 430);
    this.camera = new THREE.PerspectiveCamera(42, 1.6, 0.5, 1400);

    /* ---------------- lights ----------------
       One ambient + one hemisphere light for the cartoon base lighting and a
       single shadow casting directional light that follows the sun (or the
       moon once the sun is below the horizon). */
    this.ambient = new THREE.AmbientLight(0xffffff, 0.5);
    this.hemi = new THREE.HemisphereLight(0xbfe4ff, 0x8f7d5c, 0.45);
    this.sunLight = new THREE.DirectionalLight(0xffffff, 1.2);
    this.sunLight.castShadow = true;
    var sh = this.sunLight.shadow;
    sh.mapSize.set(1024, 1024);
    sh.camera.left = -25; sh.camera.right = 25;
    sh.camera.top = 30; sh.camera.bottom = -25;
    sh.camera.near = 25; sh.camera.far = 220;
    /* the ortho frustum is 50 units across a 1024 map → ~0.05 units per texel,
       so normalBias is kept in that order of magnitude to kill shadow acne
       without making small props (lanterns, struts) peter-pan */
    sh.bias = -0.0006;
    sh.normalBias = 0.05;
    this.scene.add(this.ambient, this.hemi, this.sunLight);

    /* ---------------- systems ---------------- */
    this.cycle = new TI.DayNightCycle(15);           /* 15 s per full day */
    this.world = new TI.World(this.scene);

    this.leaves = new TI.MapleLeafSystem({ max: 1200, count: 420, spread: 26 });
    this.scene.add(this.leaves.group);

    this.fireflies = new TI.Fireflies(90);
    this.world.group.add(this.fireflies.group);      /* bobs with the island */

    /* The opening azimuth is chosen so the composition reads well straight
       away: torii + waterfall on the left, Mt. Fuji behind the tower's left
       shoulder, pagoda and village on the right. */
    this.rig = new TI.CameraRig(this.camera, this.canvas, {
      targetY: 6.4, az: -0.56, pol: 1.17, autoSpeed: 0.055
    });
    this.audio = new TI.AmbientAudio();
    this.perf = new TI.PerfMonitor();
    this.hud = new Hud(this);

    /* ---------------- events ---------------- */
    this._onResize = function () { self.resize(); };
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    if (window.ResizeObserver) {
      /* catches iframe / gallery-card resizes that never fire window.resize */
      this._ro = new window.ResizeObserver(this._onResize);
      this._ro.observe(document.getElementById('app'));
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { self.stop(); self.audio.setSuspended(true); }
      else { self.audio.setSuspended(false); self.start(); }
    });
    this.canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      self.stop();
      showBoot('WebGL context lost', 'Please reload the page to continue.', true);
    });

    this.resize();
    this.applyQuality();
    /* one state evaluation + render before the loop so the first frame is correct */
    this.applyState(this.cycle.update(0));
    this.rig.update(0);
    this.renderer.render(this.scene, this.camera);
  };

  /* ---------------------------------------------------------------- resize */
  App.prototype.resize = function () {
    var w = this.canvas.clientWidth || window.innerWidth || 320;
    var h = this.canvas.clientHeight || window.innerHeight || 200;
    this.viewW = w; this.viewH = h;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    /* Frame the island so it stays fully visible in any aspect ratio — the
       distance that fits FIT_RADIUS vertically AND horizontally wins. This is
       what keeps the scene meaningful inside a 320x200 iframe card. */
    var vFov = this.camera.fov * Math.PI / 180;
    var hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    var dist = Math.max(FIT_RADIUS / Math.sin(vFov / 2), FIT_RADIUS / Math.sin(hFov / 2));
    this.rig.baseDistance = U.clamp(dist * 0.92, 34, 150);

    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(w, h, false);
    this.world.stars.setPixelRatio(this.renderer.getPixelRatio());
    this.applyLeafCount();
  };

  /* ------------------------------------------------------- quality ladder */
  App.prototype.pixelRatio = function () {
    var caps = [2, 1.6, 1.25, 1];
    var cap = caps[U.clamp(this.perf.level, 0, 3)];
    /* a tiny gallery preview gains nothing from a 2x buffer */
    if (this.viewW && this.viewW < 460) cap = Math.min(cap, 1.5);
    return Math.min(window.devicePixelRatio || 1, cap);
  };

  App.prototype.applyLeafCount = function () {
    var area = (this.viewW || 320) * (this.viewH || 200);
    var base = area < 140000 ? 300 : (area < 520000 ? 450 : 620);
    var perfScale = [1, 1, 0.68, 0.45][U.clamp(this.perf.level, 0, 3)];
    this.leaves.setCount(Math.round(base * this.leafDensity * perfScale));
  };

  App.prototype.applyQuality = function () {
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.shadowMap.enabled = this.perf.level < 3;
    this.applyLeafCount();
  };

  /* ------------------------------------------------- day/night distribution */
  App.prototype.applyState = function (st) {
    this.scene.fog.color.copy(st.fog);

    /* TI.EXPOSURE compensates for the 1/PI Lambert factor — see lib.js */
    var ex = TI.EXPOSURE;

    this.ambient.color.copy(st.ambCol);
    this.ambient.intensity = st.ambI * ex;

    this.hemi.color.copy(st.hemiS);
    this.hemi.groundColor.copy(st.hemiG);
    this.hemi.intensity = st.hemiI * ex;

    this.sunLight.position.copy(st.lightDir).multiplyScalar(110);
    this.sunLight.color.copy(st.lightCol);
    this.sunLight.intensity = st.lightI * ex;

    this.world.apply(st);
    this.leaves.apply(st);
    this.fireflies.apply(st);
  };

  /* --------------------------------------------------------------- the loop */
  App.prototype.start = function () {
    if (this.running) return;
    this.running = true;
    this.lastTime = 0;
    var self = this;
    this._frame = function (now) {
      if (!self.running) return;
      self._raf = requestAnimationFrame(self._frame);
      self.tick(now);
    };
    this._raf = requestAnimationFrame(this._frame);
  };

  App.prototype.stop = function () {
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  };

  App.prototype.tick = function (now) {
    /* deltaTime in seconds, clamped so a tab switch or a GC hiccup can never
       teleport the simulation (long-run stability) */
    var dt = this.lastTime ? (now - this.lastTime) / 1000 : 1 / 60;
    this.lastTime = now;
    if (!(dt > 0)) dt = 1 / 60;
    dt = Math.min(dt, 0.05);
    this.elapsed += dt;

    var st = this.cycle.update(dt);
    this.applyState(st);

    this.rig.update(dt);                       /* camera keeps moving while dragging */
    this.world.update(dt, this.elapsed);
    this.world.updateNight(dt, this.elapsed, st.night);
    /* the island's bob offset is passed in so landed leaves ride with it */
    this.leaves.update(dt, this.elapsed, this.world.group.position.y);
    this.fireflies.update(dt, this.elapsed);
    this.audio.update(dt, st);
    this.hud.update(dt, st);

    this.renderer.render(this.scene, this.camera);

    /* adaptive quality: step down when slow, back up when there is headroom */
    var q = this.perf.update(dt);
    if (q !== 0) this.applyQuality();
  };

  /* ========================================================================
   *  BOOT
   * ===================================================================== */
  function showBoot(msg, sub, isError) {
    var boot = document.getElementById('boot');
    if (!boot) return;
    document.getElementById('bootMsg').textContent = msg;
    document.getElementById('bootSub').textContent = sub || '';
    boot.classList.remove('gone');
    boot.style.display = '';
    if (isError) boot.classList.add('error');
  }

  function hideBoot() {
    var boot = document.getElementById('boot');
    if (!boot) return;
    boot.classList.add('gone');
    setTimeout(function () { boot.style.display = 'none'; }, 600);
  }

  window.ThreeReady.then(function () {
    var app = new App();
    window.__tokyoApp = app;          /* handy for debugging in the console */
    try {
      app.init();
    } catch (err) {
      console.error(err);
      showBoot('Could not start the 3D scene',
               (err && err.message) ? err.message : 'Unknown error', true);
      return;
    }
    hideBoot();
    app.start();
  }).catch(function (err) {
    console.error(err);
    showBoot('Three.js could not be loaded',
             'This demo pulls three.js r134 from a CDN — check the network connection and reload.',
             true);
  });
})();
