/* =============================================================================
 * main.js — SceneApp orchestrator + render loop + HUD/UI wiring.
 * -----------------------------------------------------------------------------
 * Owns the renderer / scene / camera / lights, builds every object from the
 * other modules, and runs a single requestAnimationFrame loop driven by
 * deltaTime. Each frame it pulls fresh state from DayNightCycle + SeasonSystem
 * and pushes it into the sky, lights, fog, landmarks and weather. All transient
 * math uses the shared scratch pool so the loop allocates nothing.
 * ========================================================================== */
(function () {
  const A = window.APP;
  const {
    CameraController, FloatingIsland, BigBen, LondonEye, TowerBridge, Scenery,
    Clouds, River, Sky, DayNightCycle, SeasonSystem, WeatherSystem, AudioSystem,
  } = A;

  class SceneApp {
    constructor() {
      this.container = document.getElementById('app');
      this.clock = new THREE.Clock();
      this.timeScale = 1;          // day/night + season fast-forward multiplier
      this.fps = 0;
      this._fpsAcc = 0; this._fpsFrames = 0;
      this._hudAcc = 0;
      this._warm = new THREE.Color(0xffe3b0);
      this._cool = new THREE.Color(0xcfe0ff);
    }

    init() {
      A.initScratch();

      /* ----------------------------- renderer ---------------------------- */
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.outputEncoding = THREE.sRGBEncoding;   // natural cartoon colours
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.container.appendChild(this.renderer.domElement);

      /* ------------------------------ scene ------------------------------ */
      this.scene = new THREE.Scene();
      this.bgColor = new THREE.Color(0xbfe6ff);
      this.scene.background = this.bgColor;
      this.scene.fog = new THREE.FogExp2(0xcbe8ff, 0.01); // density animated per season

      this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);

      /* ------------------------------ lights ----------------------------- */
      this.hemi = new THREE.HemisphereLight(0xcfe9ff, 0x7a9a4a, 0.9);
      this.scene.add(this.hemi);
      this.ambient = new THREE.AmbientLight(0x3a425e, 0.16); // floor so nothing is pure black
      this.scene.add(this.ambient);

      this.key = new THREE.DirectionalLight(0xfff2d4, 1.45);
      this.key.castShadow = true;
      this.key.shadow.mapSize.set(1024, 1024);
      this.key.shadow.camera.near = 1;
      this.key.shadow.camera.far = 200;
      this.key.shadow.camera.left = -28; this.key.shadow.camera.right = 28;
      this.key.shadow.camera.top = 28; this.key.shadow.camera.bottom = -28;
      this.key.shadow.bias = -0.0006;
      this.key.shadow.normalBias = 0.02;
      this.keyTarget = new THREE.Object3D();
      this.keyTarget.position.set(0, 3, 0);
      this.scene.add(this.keyTarget);
      this.key.target = this.keyTarget;
      this.scene.add(this.key);

      /* -------------------------- systems + objects ---------------------- */
      this.sky = new Sky(this.scene);
      this.dayNight = new DayNightCycle(15);     // 15 s per full day as required
      this.season = new SeasonSystem(20);        // 20 s per season

      this.island = new FloatingIsland();
      this.scene.add(this.island.group);

      this.bigBen = new BigBen();
      this.londonEye = new LondonEye();
      this.towerBridge = new TowerBridge();
      this.scenery = new Scenery();
      this.river = new River();
      // Everything standing on the island bobs with it.
      this.island.group.add(this.bigBen.group);
      this.island.group.add(this.londonEye.group);
      this.island.group.add(this.towerBridge.group);
      this.island.group.add(this.scenery.group);
      this.island.group.add(this.river.group);

      this.clouds = new Clouds(11);
      this.scene.add(this.clouds.group);

      this.weather = new WeatherSystem(this.scene);
      this.audio = new AudioSystem();

      this.nightLit = [this.bigBen, this.londonEye, this.towerBridge, this.scenery];

      /* ------------------------------ camera ----------------------------- */
      this.controls = new CameraController(this.camera, this.renderer.domElement, {
        targetX: 0, targetY: 5, targetZ: 0,
        radius: 36, azimuth: 0.6, polar: 1.12,
        minRadius: 18, maxRadius: 72, autoRotate: true,
      });

      /* --------------------------- UI + events --------------------------- */
      this._initHUD();
      this._bindKeys();
      window.addEventListener('resize', () => this._resize());
      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(() => this._resize());
        this._ro.observe(this.container);
      }
      this.renderer.domElement.addEventListener('webglcontextlost', (e) => e.preventDefault(), false);

      this._resize();
      // Reveal the scene (hide the loading overlay).
      const loading = document.getElementById('loading');
      if (loading) loading.classList.add('hidden');

      this._raf = this._animate.bind(this);
      requestAnimationFrame(this._raf);
    }

    /* ------------------------------- loop -------------------------------- */
    _animate() {
      requestAnimationFrame(this._raf);
      const rawDt = this.clock.getDelta();
      const t = this.clock.elapsedTime;
      // Clamp simulation dt so a backgrounded tab can't cause a huge jump.
      const dt = Math.min(rawDt, 0.05);
      const sdt = dt * this.timeScale; // scaled time for climate systems

      // 1) advance climate state
      const st = this.dayNight.update(sdt);
      const sp = this.season.update(sdt);

      // 2) sky + celestial bodies
      this.sky.setColors(st.skyTop, st.skyBottom);
      this.sky.setSun(st.sunDir, 480, st.sunOpacity);
      this.sky.setMoon(st.moonDir, 460, st.moonVisible);
      this.sky.setStarOpacity(st.starOpacity);
      this.bgColor.copy(st.skyBottom);

      // 3) lights (hemisphere fill + sun/moon key light with seasonal warmth)
      this.hemi.color.copy(st.hemiSky);
      this.hemi.groundColor.copy(st.hemiGround);
      this.hemi.intensity = st.hemiInt;

      this.key.color.copy(st.keyColor);
      if (sp.warmth > 0) this.key.color.lerp(this._warm, sp.warmth * 0.3);
      else this.key.color.lerp(this._cool, -sp.warmth * 0.4);
      this.key.intensity = st.keyInt * (1 + 0.15 * Math.max(0, sp.warmth));
      this.key.position.copy(st.keyLightDir).multiplyScalar(80).add(this.keyTarget.position);

      // 4) fog = day/night horizon colour, tinted toward the season, season density
      const fc = scratch.colA.copy(st.fog).lerp(sp.fogTint, 0.35);
      this.scene.fog.color.copy(fc);
      this.scene.fog.density = sp.fogDensity;

      // 5) animate the world
      this.island.update(t);
      this.island.grassMat.color.copy(sp.grass);
      this.scenery.setFoliageColor(sp.foliage);
      this.bigBen.update(dt, st.phase);
      this.londonEye.update(dt);
      this.river.update(t);
      this.river.setTint(st.skyBottom);
      this.clouds.update(dt, t);
      // Clouds stay white by day, catch dusk orange, go grey at night.
      const cloudTint = scratch.colB.setRGB(1, 1, 1).lerp(st.fog, clamp(1 - st.ambient, 0, 0.82));
      this.clouds.setTint(cloudTint);

      // 6) weather particles (pooled) + seasonal foliage already applied
      this.weather.update(dt, t, sp, st.ambient);

      // 7) landmark night lights follow the dusk->dawn factor
      for (const s of this.nightLit) s.setNight(st.nightFactor);

      // 8) audio + camera
      this.audio.update(dt, st, sp);
      this.controls.update(dt);

      // 9) HUD (throttled) + render
      this._updateHUD(rawDt, st, sp);
      this.renderer.render(this.scene, this.camera);
    }

    /* ------------------------------ resize ------------------------------- */
    _resize() {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    }

    /* -------------------------------- HUD -------------------------------- */
    _initHUD() {
      const $ = (id) => document.getElementById(id);
      this.hud = {
        seasonIcon: $('seasonIcon'), seasonName: $('seasonName'),
        timeIcon: $('timeIcon'), timeName: $('timeName'),
        fps: $('fps'), clock: $('clockTime'), pcount: $('pcount'),
        panel: $('panel'),
        btnPause: $('btnPause'), btnSound: $('btnSound'), btnSpeed: $('btnSpeed'),
        btnAuto: $('btnAuto'),
        seasonBtns: Array.prototype.slice.call(document.querySelectorAll('[data-season]')),
      };

      // Season buttons
      this.hud.seasonBtns.forEach((b) => {
        b.addEventListener('click', () => {
          this.season.setSeason(parseInt(b.getAttribute('data-season'), 10));
          this._syncSeasonButtons();
        });
      });
      $('btnAuto').addEventListener('click', () => { this.season.setAuto(); this._syncSeasonButtons(); });

      // Time buttons
      $('btnDay').addEventListener('click', () => this.dayNight.jumpTo('day'));
      $('btnDusk').addEventListener('click', () => this.dayNight.jumpTo('dusk'));
      $('btnNight').addEventListener('click', () => this.dayNight.jumpTo('night'));
      this.hud.btnPause.addEventListener('click', () => {
        this.dayNight.paused = !this.dayNight.paused;
        this.hud.btnPause.textContent = this.dayNight.paused ? '▶' : '⏸';
        this.hud.btnPause.title = this.dayNight.paused ? 'Resume time' : 'Pause time';
      });
      this.hud.btnSpeed.addEventListener('click', () => {
        this.timeScale = this.timeScale >= 4 ? 1 : this.timeScale * 2; // 1->2->4->1
        this.hud.btnSpeed.textContent = this.timeScale + '×';
      });

      // Sound
      this.hud.btnSound.addEventListener('click', () => {
        const on = this.audio.toggle();
        this.hud.btnSound.textContent = on ? '🔊' : '🔇';
        this.hud.btnSound.classList.toggle('active', on);
      });

      // Auto-rotate toggle
      $('btnRotate').addEventListener('click', () => {
        const on = !this.controls.autoRotate;
        this.controls.setAutoRotate(on);
        $('btnRotate').classList.toggle('active', on);
      });
      $('btnRotate').classList.toggle('active', this.controls.autoRotate);

      // Drawer open/close
      const menuBtn = $('menuBtn');
      menuBtn.addEventListener('click', () => this.hud.panel.classList.toggle('open'));
      $('panelClose').addEventListener('click', () => this.hud.panel.classList.remove('open'));

      // Open the panel by default on roomy viewports (fuller UI in a new tab),
      // collapsed into the drawer on tiny gallery embeds.
      if (window.innerWidth >= 760) this.hud.panel.classList.add('open');

      this._syncSeasonButtons();

      // Fade the "drag to rotate" hint after a few seconds.
      const hint = $('hint');
      if (hint) setTimeout(() => hint.classList.add('fade'), 4200);
    }

    _syncSeasonButtons() {
      const auto = this.season.autoCycle;
      const idx = this.season.forcedIndex;
      this.hud.seasonBtns.forEach((b) => {
        const i = parseInt(b.getAttribute('data-season'), 10);
        b.classList.toggle('active', !auto && i === idx);
      });
      this.hud.btnAuto.classList.toggle('active', auto);
    }

    _timeOfDay(phase) {
      // Map the day phase to a label + icon (centres: 0 day, .25 dusk, .5 night, .75 dawn)
      if (phase < 0.18 || phase >= 0.82) return ['Day', '☀️'];
      if (phase < 0.32) return ['Dusk', '🌇'];
      if (phase < 0.68) return ['Night', '🌙'];
      return ['Dawn', '🌅'];
    }

    _updateHUD(rawDt, st, sp) {
      // FPS from real frame time (unclamped), smoothed and shown ~2.5x / sec.
      this._fpsAcc += rawDt; this._fpsFrames++;
      this._hudAcc += rawDt;
      if (this._hudAcc < 0.4) return;
      this.fps = this._fpsFrames / this._fpsAcc;
      this._fpsAcc = 0; this._fpsFrames = 0; this._hudAcc = 0;

      const [label, icon] = this._timeOfDay(st.phase);
      const h = this.hud;
      h.seasonIcon.textContent = this.season.icon;
      h.seasonName.textContent = this.season.label;
      h.timeIcon.textContent = icon;
      h.timeName.textContent = label;
      h.fps.textContent = Math.round(this.fps);
      if (h.pcount) h.pcount.textContent = this.weather.particleCount;
      if (h.clock) {
        // phase 0 == noon -> wall-clock HH:MM for flavour
        const hours = (st.phase * 24 + 12) % 24;
        const hh = Math.floor(hours);
        const mm = Math.floor((hours - hh) * 60);
        h.clock.textContent = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
      }
    }

    /* ---------------------------- keyboard ------------------------------- */
    _bindKeys() {
      window.addEventListener('keydown', (e) => {
        switch (e.key) {
          case '1': this.season.setSeason(0); this._syncSeasonButtons(); break;
          case '2': this.season.setSeason(1); this._syncSeasonButtons(); break;
          case '3': this.season.setSeason(2); this._syncSeasonButtons(); break;
          case '4': this.season.setSeason(3); this._syncSeasonButtons(); break;
          case '0': case 'a': case 'A': this.season.setAuto(); this._syncSeasonButtons(); break;
          case 'd': case 'D': this.dayNight.jumpTo('day'); break;
          case 'n': case 'N': this.dayNight.jumpTo('night'); break;
          case ' ':
            this.dayNight.paused = !this.dayNight.paused;
            this.hud.btnPause.textContent = this.dayNight.paused ? '▶' : '⏸';
            e.preventDefault();
            break;
          case 'm': case 'M': {
            const on = this.audio.toggle();
            this.hud.btnSound.textContent = on ? '🔊' : '🔇';
            this.hud.btnSound.classList.toggle('active', on);
            break;
          }
          case 'h': case 'H':
            document.getElementById('hud').classList.toggle('hidden');
            break;
        }
      });
    }
  }

  /* -------------------------------- boot --------------------------------- */
  function boot() {
    try {
      const app = new SceneApp();
      app.init();
      window.__londonApp = app; // handy for debugging
    } catch (err) {
      console.error(err);
      const eo = document.getElementById('error');
      if (eo) {
        eo.classList.remove('hidden');
        const msg = document.getElementById('errorMsg');
        if (msg) msg.textContent = String(err && err.message ? err.message : err);
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
