/* =============================================================================
 * main.js — application bootstrap and the render loop.
 *
 *   App              owns renderer, scene, camera and every subsystem
 *   QualityManager   adaptive quality: watches the real frame rate and trades
 *                    pixel ratio / leaf count to stay smooth on weak devices
 *
 * Frame loop: requestAnimationFrame → deltaTime (seconds, clamped to 0.1 s so
 * a background tab or a debugger pause can never explode the simulation) →
 * update every system with dt → render → HUD.  The loop never allocates; all
 * temporaries are reused, so it can run for hours without GC pressure.
 * ========================================================================== */
(function () {
  'use strict';

  const fatal = (msg) => {
    if (window.__tiFatal) window.__tiFatal(msg);
    else console.error(msg);
  };
  const THREE = window.THREE;
  const TI = window.TI;
  if (!THREE) {
    fatal('three.js failed to load.');
    return;
  }
  if (!TI || !TI.Island || !TI.MapleLeafSystem || !TI.HUD) {
    fatal('Some scene modules failed to load — please reload the page.');
    return;
  }

  const media = (q) => !!(window.matchMedia && window.matchMedia(q).matches);
  const EMBEDDED = (() => {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  })();
  const REDUCED_MOTION = media('(prefers-reduced-motion: reduce)');
  const MOBILE = media('(pointer: coarse)') || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const SPEEDS = [0.5, 1, 2, 4, 8];
  const SPEED_LABELS = ['½×', '1×', '2×', '4×', '8×'];

  /* ========================================================= QualityManager */
  class QualityManager {
    constructor(app) {
      this.app = app;
      this.acc = 0;
      this.frames = 0;
      this.low = 0;
      this.high = 0;
      this.cooldown = 3; // seconds of warm-up (shader compilation etc.)
    }

    /** @param {number} rawDt un-clamped frame time in seconds */
    sample(rawDt) {
      if (rawDt <= 0 || rawDt > 0.5) return; // tab switches / hitches are not "slowness"
      this.acc += rawDt;
      this.frames++;
      if (this.acc < 1) return;
      const fps = this.frames / this.acc;
      this.acc = 0;
      this.frames = 0;
      if (this.cooldown > 0) {
        this.cooldown--;
        return;
      }
      if (fps < 42) {
        this.low++;
        this.high = 0;
      } else if (fps > 56) {
        this.high++;
        this.low = 0;
      } else {
        this.low = this.high = 0;
      }
      if (this.low >= 2) {
        this.low = 0;
        this.cooldown = 2;
        this._degrade();
      } else if (this.high >= 8) {
        this.high = 0;
        this.cooldown = 2;
        this._improve();
      }
    }

    _degrade() {
      const a = this.app;
      if (a.pixelRatio > 1.01) a.setPixelRatio(Math.max(1, a.pixelRatio - 0.25));
      else if (a.leaves.active > a.minLeaves) a.leaves.setActiveCount(Math.max(a.minLeaves, a.leaves.active * 0.75));
    }

    _improve() {
      const a = this.app;
      if (a.leaves.active < a.targetLeaves) a.leaves.setActiveCount(Math.min(a.targetLeaves, a.leaves.active * 1.15 + 10));
      else if (a.pixelRatio < a.maxPixelRatio - 0.01) a.setPixelRatio(Math.min(a.maxPixelRatio, a.pixelRatio + 0.25));
    }
  }

  /* ==================================================================== App */
  class App {
    constructor() {
      this.canvas = document.getElementById('scene');
      this.time = 0;
      this.lastNow = 0;
      this.speedIndex = 1;
      this.ground = { a: 0, b: 0, c: 0 };
      this.lightFocus = new THREE.Vector3(0, 1.5, 0);
      this.targetLeaves = MOBILE ? 600 : 950;
      this.minLeaves = MOBILE ? 250 : 400;
      this._frame = this._frame.bind(this);

      this._initRenderer();
      this._initScene();
      this._initWorld();
      this._initControls();
      this._initUI();
      this._bindEvents();
      this.resize(true);
      this.quality = new QualityManager(this);
      this._raf = requestAnimationFrame(this._frame);
    }

    /* ------------------------------------------------------------- setup */
    _initRenderer() {
      const r = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        stencil: false,
      });
      r.setClearColor(0x6aa9e0, 1);
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer = r;
      this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, MOBILE ? 1.75 : 2);
      this.pixelRatio = this.maxPixelRatio;
      r.setPixelRatio(this.pixelRatio);
    }

    _initScene() {
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(42, 16 / 10, 0.5, 1200);
      // Start late morning so a first visit plays day → dusk → night → dawn.
      // viewAzimuth = default camera azimuth: the visible sun/moon arc is laid
      // out behind the island as seen from that viewpoint.
      this.cycle = new TI.DayNightCycle({ duration: 15, start: 0.93, viewAzimuth: 0.62 });
      this.cycle.createLights(this.scene, { shadows: true, shadowMapSize: MOBILE ? 1024 : 2048 });
    }

    _initWorld() {
      const scene = this.scene;
      const rng = TI.MathX.createRng(1337);

      // --- backdrop
      this.sky = new TI.SkyDome(480);
      this.stars = new TI.StarField(MOBILE ? 450 : 700, rng);
      this.celestial = new TI.Celestial();
      this.meteors = new TI.ShootingStars(2);
      this.mountains = new TI.DistantMountains(rng);
      this.clouds = new TI.CloudLayer(rng, MOBILE ? 10 : 14);
      this.cloudSea = new TI.CloudSea(rng, this.clouds.material, MOBILE ? 90 : 130);
      scene.add(this.sky.mesh, this.stars.points, this.celestial.group, this.meteors.group,
        this.mountains.mesh, this.clouds.group, this.cloudSea.mesh);

      // --- the floating island and everything that rides on it
      this.island = new TI.Island({ seed: 20241115 });
      scene.add(this.island.group);
      const A = this.island.anchors;
      const outward = (x, z) => Math.PI / 2 - Math.atan2(z, x); // rotate local +Z to face away from the centre
      const place = (obj, x, z, ry) => {
        obj.group.position.set(x, 0, z);
        obj.group.rotation.y = ry || 0;
        this.island.group.add(obj.group);
        return obj;
      };
      this.tower = place(new TI.TokyoTower(), A.tower.x, A.tower.z, 0.55);
      this.fuji = place(new TI.MountFuji(2.45, 3.5), A.fuji.x, A.fuji.z, 0);
      this.pagoda = place(new TI.Pagoda(), A.pagoda.x, A.pagoda.z, outward(A.pagoda.x, A.pagoda.z));
      this.torii = place(new TI.ToriiGate(), A.pond.x, A.pond.z, outward(A.pond.x, A.pond.z));
      this.gate = place(new TI.KaminarimonGate(), A.gate.x, A.gate.z, outward(A.gate.x, A.gate.z));
      this.lanterns = place(new TI.StoneLanterns(A.lanterns), 0, 0, 0);
      // Update order doubles as the dusk switch-on cascade (each has its own delay).
      this.landmarks = [this.lanterns, this.torii, this.gate, this.pagoda, this.fuji];

      this.islets = new TI.FloatingIslets(rng);
      scene.add(this.islets.group);

      // --- maple leaves (object-pooled instanced particles)
      const island = this.island;
      const isOnIsland = (x, z) => {
        const d2 = x * x + z * z;
        if (d2 > 90) return false;
        const r = island.radiusAt(Math.atan2(z, x)) * 0.93;
        return d2 < r * r;
      };
      this.leaves = new TI.MapleLeafSystem({
        capacity: MOBILE ? 900 : 1500,
        count: this.targetLeaves,
        isOnIsland,
      });
      scene.add(this.leaves.mesh);
    }

    _initControls() {
      this.controls = new TI.CameraController(this.camera, this.canvas, {
        embedded: EMBEDDED,
        autoRotate: !REDUCED_MOTION,
      });
      // Inside a gallery iframe: horizontal drags rotate, vertical swipes still scroll the host page.
      if (EMBEDDED) this.canvas.style.touchAction = 'pan-y';
      this.controls.onInteract = () => {
        if (this.hud) this.hud.hideHint();
      };
    }

    _initUI() {
      this.audio = new TI.AmbientAudio();
      this.hud = new TI.HUD(this);
      this.cycle.on('lights', (on) => {
        this.audio.onLights(on);
        this.hud.flashLights(on);
      });
    }

    _bindEvents() {
      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(this._onResize);
        this._ro.observe(this.canvas);
      }
      window.addEventListener('keydown', (e) => this._onKey(e));
      document.addEventListener('visibilitychange', () => {
        this.lastNow = 0; // restart dt measurement on return
        this.audio.setHidden(document.hidden);
      });
      this.canvas.addEventListener('pointerdown', () => {
        try {
          this.canvas.focus({ preventScroll: true }); // keyboard shortcuts work inside an iframe after a click
        } catch (e) { /* ignore */ }
      });
      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        cancelAnimationFrame(this._raf);
        this._raf = 0;
        fatal('The graphics context was lost — restoring…');
      });
      this.canvas.addEventListener('webglcontextrestored', () => window.location.reload());
    }

    /* ----------------------------------------------------- public actions */
    togglePause() {
      this.cycle.togglePause();
    }

    setSpeedIndex(i) {
      this.speedIndex = Math.max(0, Math.min(SPEEDS.length - 1, i));
      this.cycle.setTimeScale(SPEEDS[this.speedIndex]);
    }

    /** Button / F key: 1× → 2× → 4× → 8× → ½× → 1× … */
    cycleSpeed(dir) {
      const n = SPEEDS.length;
      this.setSpeedIndex((this.speedIndex + (dir > 0 ? 1 : n - 1)) % n);
    }

    /** +/− keys: clamped steps. */
    stepSpeed(dir) {
      this.setSpeedIndex(this.speedIndex + (dir > 0 ? 1 : -1));
    }

    speedLabel() {
      return SPEED_LABELS[this.speedIndex];
    }

    toggleSound() {
      return this.audio.toggle();
    }

    toggleAutoRotate() {
      const c = this.controls;
      c.autoRotate = !c.autoRotate;
      if (c.autoRotate) c.idleTime = c.idleDelay; // start easing in right away
    }

    nextPhase() {
      this.cycle.skipToNextPhase();
    }

    gust() {
      this.leaves.gust(2.4);
    }

    setPixelRatio(pr) {
      this.pixelRatio = pr;
      this.resize(true);
    }

    /* ------------------------------------------------------------ input */
    _onKey(e) {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (tag === 'BUTTON' && (k === ' ' || k === 'Enter')) return; // let buttons click natively
      const c = this.controls;
      let handled = true;
      switch (k) {
        case ' ': case 'p': case 'P': this.togglePause(); break;
        case 'f': case 'F': this.cycleSpeed(1); break;
        case '+': case '=': this.stepSpeed(1); break;
        case '-': case '_': this.stepSpeed(-1); break;
        case 'n': case 'N': this.nextPhase(); break;
        case 'g': case 'G': this.gust(); break;
        case 'r': case 'R': this.toggleAutoRotate(); break;
        case 'm': case 'M': this.toggleSound().then(() => this.hud.syncButtons()); break;
        case 'd': case 'D': this.hud.setStatsVisible(!this.hud.statsVisible); break;
        case 'h': case 'H': case '?': this.hud.toggleHelp(); break;
        case 'c': case 'C': case '0': c.reset(); break;
        case 'z': case 'Z': c.zoomBy(0.85); break;
        case 'x': case 'X': c.zoomBy(1.18); break;
        case 'ArrowLeft': c.nudge(-1.4, 0); break;
        case 'ArrowRight': c.nudge(1.4, 0); break;
        case 'ArrowUp': c.nudge(0, 0.6); break;
        case 'ArrowDown': c.nudge(0, -0.6); break;
        case 'Escape':
          this.hud.toggleHelp(false);
          this.hud.toggleDrawer(false);
          break;
        default: handled = false;
      }
      if (handled) {
        e.preventDefault();
        this.hud.hideHint();
        this.hud.syncButtons();
      }
    }

    resize(force) {
      const w = Math.max(1, Math.round(this.canvas.clientWidth || window.innerWidth));
      const h = Math.max(1, Math.round(this.canvas.clientHeight || window.innerHeight));
      if (!force && w === this._w && h === this._h) return;
      this._w = w;
      this._h = h;
      const r = this.renderer;
      r.setPixelRatio(this.pixelRatio);
      r.setSize(w, h, false);
      const aspect = w / h;
      this.camera.aspect = aspect;
      this.camera.fov = aspect < 1 ? 50 : 42; // portrait gets a slightly wider lens
      this.camera.updateProjectionMatrix();
      this.controls.fitToViewport(aspect);
      // pixels per world unit at distance 1 → perspective-correct glow sizes
      TI.Shared.pointScale.value = (h * r.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
      this.stars.setPixelRatio(r.getPixelRatio());
    }

    /* ------------------------------------------------------------- loop */
    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      if (!this.lastNow) this.lastNow = now;
      const raw = (now - this.lastNow) / 1000;
      this.lastNow = now;
      const dt = Math.min(0.1, Math.max(0, raw)); // deltaTime in seconds (clamped)

      this.update(dt);
      this.renderer.render(this.scene, this.camera);
      this.hud.frame(dt, this.renderer.info);
      this.quality.sample(raw);

      if (!this._shown) {
        this._shown = true;
        const loader = document.getElementById('loader');
        if (loader) loader.classList.add('done');
        this.hud.show();
      }
    }

    update(dt) {
      this.time += dt;
      const t = this.time;
      TI.Shared.time.value = t;

      // 1. time of day → lights, fog, sky
      const cycle = this.cycle;
      cycle.update(dt);
      const st = cycle.state;
      this.controls.update(dt); // camera first: sky & sun are positioned relative to it
      cycle.applyToScene(this.lightFocus);
      this.sky.update(st, this.camera);
      this.stars.update(st, this.camera, dt);
      this.celestial.update(st, this.camera, dt, cycle.duskiness);
      this.meteors.update(st, this.camera, dt, Math.random);
      this.clouds.update(st, dt, t);
      this.cloudSea.update(dt);

      // 2. the floating island + landmark lighting cascade
      this.island.update(dt, t, st);
      this.islets.update(dt, t);
      this.tower.setLightLevel(cycle.lightLevelAt(cycle.t), t);
      for (let i = 0; i < this.landmarks.length; i++) this.landmarks[i].update(dt, t, cycle);

      // 3. particles collide with the island's current (bobbing) grass plane
      this.island.groundPlane(this.ground);
      this.leaves.update(dt, t, this.ground);

      // 4. soundscape
      this.audio.update(dt, st);
    }
  }

  /* ================================================================= boot */
  try {
    window.__floatingTokyo = new App();
  } catch (err) {
    console.error(err);
    const m = String((err && err.message) || err);
    fatal(/webgl|context/i.test(m)
      ? 'WebGL is not available — please try a browser with hardware acceleration enabled.'
      : 'Something went wrong while building the scene: ' + m);
  }
})();
