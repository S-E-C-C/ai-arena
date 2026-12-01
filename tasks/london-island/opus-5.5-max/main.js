/* ==========================================================================
 * main.js — application bootstrap and render loop.
 *
 *   App
 *    ├─ WebGLRenderer (toon materials, PCF soft shadows, adaptive pixel ratio)
 *    ├─ DayNightCycle  (15 s day)        ├─ SeasonSystem (30 s / season)
 *    ├─ Island ─┬─ BigBen ─ LondonEye ─ TowerBridge ─ City ─ CityLife
 *    ├─ Sky + Clouds                      ├─ WeatherSystem (pooled particles)
 *    ├─ CameraRig (drag / pinch / wheel)  ├─ AudioAmbience (Web Audio)
 *    └─ HUD
 *
 * Every frame: dt = clamped clock delta -> advance time systems -> blend the
 * day-night keyframes with the season parameters into lights / fog / sky ->
 * update all modules with the same `env` object -> render.
 * ========================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function showError(html) {
    const e = $('error');
    if (e) {
      e.hidden = false;
      e.innerHTML = html;
    }
    const l = $('loader');
    if (l) l.classList.add('hide');
  }

  if (!window.THREE || !window.LND || !window.LND.Island) {
    showError('<b>Three.js could not be loaded.</b><br>Please check your internet connection (the library is loaded from a CDN) and reload.');
    return;
  }
  const LND = window.LND, U = LND.util;
  const _tmp = new THREE.Color(), _tmp2 = new THREE.Color();
  const WARM = new THREE.Color(1.0, 0.78, 0.42), WHITE = new THREE.Color(1, 1, 1);

  class App {
    constructor() {
      this.container = $('app');
      this.canvas = $('scene');
      const w0 = this.container.clientWidth, h0 = this.container.clientHeight;
      this.small = Math.min(w0, h0) < 420 || w0 * h0 < 320000;

      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
      this.maxPR = Math.min(window.devicePixelRatio || 1, 2);
      this.pixelRatio = this.maxPR;
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.setClearColor(0x8cc2ef);

      this.scene = new THREE.Scene();
      this.scene.fog = new THREE.FogExp2(0xbfe4ff, 0.006);
      this.camera = new THREE.PerspectiveCamera(42, w0 / Math.max(h0, 1), 0.5, 1200);

      // one shadow-casting key light (sun by day, moon by night) + sky/ground fill
      this.hemi = new THREE.HemisphereLight(0xd4ebff, 0x7d9a55, 0.58);
      this.key = new THREE.DirectionalLight(0xffffff, 0.9);
      this.key.castShadow = true;
      const sm = this.small ? 1024 : 2048;
      this.key.shadow.mapSize.set(sm, sm);
      const sc = this.key.shadow.camera;
      sc.left = sc.bottom = -21;
      sc.right = sc.top = 21;
      sc.near = 10;
      sc.far = 120;
      this.key.shadow.bias = -0.0005;
      this.key.shadow.normalBias = 0.03;
      this.scene.add(this.hemi, this.key, this.key.target);

      // time systems
      this.day = new LND.DayNightCycle({ period: 15, start: 0.12 });
      this.seasons = new LND.SeasonSystem({ duration: 30, autoBlend: 5, manualBlend: 2.5, start: 0 });

      // world
      this.island = new LND.Island();
      this.scene.add(this.island.group, this.island.floaters);
      this.bigBen = new LND.BigBen(this.island);
      this.eye = new LND.LondonEye(this.island);
      this.bridge = new LND.TowerBridge(this.island);
      this.city = new LND.City(this.island);
      this.life = new LND.CityLife(this.island);
      for (const m of [this.bigBen, this.eye, this.bridge, this.city, this.life]) this.island.group.add(m.group);
      this.sky = new LND.Sky(this.scene);
      this.clouds = new LND.Clouds();
      this.scene.add(this.clouds.group);
      this.weather = new LND.WeatherSystem(this.scene, this.island, this.city.getTreeSpots(), { small: this.small });
      if (this.small) this.weather.budget = 0.75;

      // interaction, audio, HUD
      this.rig = new LND.CameraRig(this.camera, this.canvas);
      this.audio = new LND.AudioAmbience();
      this.hud = new LND.HUD(this);

      // one shared environment object handed to every module (allocated once)
      this.env = {
        time: 0, dt: 0, island: this.island, islandY: 0,
        day: this.day.state, lamps: this.day.state.lamps,
        season: this.seasons.params, weights: this.seasons.weights, snowCover: 0,
        wind: this.weather.wind, windStrength: 0, rainAmount: 0,
        skyTop: new THREE.Color(), skyHorizon: new THREE.Color(), skyBottom: new THREE.Color(),
        fogColor: new THREE.Color(), lightTint: new THREE.Color(), glint: new THREE.Color(),
      };

      this.clock = new THREE.Clock();
      this.fps = 60;
      this._frames = 0;
      this._fpsT = 0;
      this._slow = 0;
      this._fast = 0;
      this._first = true;

      this._resize = this._resize.bind(this);
      window.addEventListener('resize', this._resize);
      if (window.ResizeObserver) new ResizeObserver(this._resize).observe(this.container);
      document.addEventListener('visibilitychange', () => this.clock.getDelta()); // drop the long hidden-tab delta
      this._resize();

      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
    }

    /* ------------------------------------------------------------ actions */
    setSeason(i) {
      this.seasons.setSeason(i);
    }
    togglePause() {
      return this.day.togglePause();
    }
    skipPhase() {
      this.day.skip();
    }
    toggleAutoSeason() {
      return this.seasons.toggleAuto();
    }
    toggleSound() {
      return this.audio.toggle();
    }
    toggleAutoRotate() {
      this.rig.autoRotate = !this.rig.autoRotate;
      this.rig.idle = 0;
      return this.rig.autoRotate;
    }

    /* ------------------------------------------------------------- resize */
    _resize() {
      const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(w, h, false);
      this.rig.resize(w, h);
      // pixels per world unit at distance 1 -> point sprites keep a world size
      LND.shared.pointScale.value = (h * this.pixelRatio) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
      LND.shared.pixelRatio.value = this.pixelRatio;
      this.container.classList.toggle('compact', w < 520 || h < 340);
      this.container.classList.toggle('tiny', w < 380 || h < 240);
    }

    /* ---------------------------------------------------- environment blend */
    /**
     * Combines the day-night keyframes (DayNightCycle.state) with the blended
     * season parameters into the actual scene lighting:
     *  - sky colours: time-of-day palette, tinted by the season mostly by day
     *  - fog: seasonal density (+ spring morning mist bump, slightly more at
     *    night); its colour always equals the horizon so the island melts
     *    into the sky at the same hue
     *  - key light: sun/moon colour x seasonal tint, intensity x seasonal
     *    strength (summer harsh, winter weak); hemisphere fill likewise
     *  - derived colours for the custom shaders (water light, glints)
     */
    _applyEnvironment() {
      const d = this.day.state, s = this.seasons.params, w = this.seasons.weights, env = this.env;
      const dayAmt = 1 - d.night;
      env.snowCover = this.seasons.snowCover;

      env.skyTop.copy(d.skyTop).lerp(s.skyTint, s.skyTintAmt * dayAmt * 0.6);
      env.skyHorizon.copy(d.skyHorizon).lerp(s.fogTint, s.fogTintAmt * dayAmt * 0.6);
      env.skyBottom.copy(d.skyBottom).lerp(s.fogTint, s.fogTintAmt * dayAmt * 0.35);
      const sat = U.lerp(1, s.saturation, dayAmt);
      U.saturateColor(env.skyTop, sat);
      U.saturateColor(env.skyHorizon, sat);

      env.fogColor.copy(env.skyHorizon);
      this.scene.fog.color.copy(env.fogColor);
      // exp2 fog grows with camera distance; normalising by the orbit distance keeps
      // the *look* of each season's haze the same when zoomed out or on a portrait phone
      const distK = U.clamp(40 / Math.max(this.camera.position.distanceTo(this.rig.target), 1), 0.45, 1.6);
      this.scene.fog.density = (s.fogDensity * (1 + d.dawnMist * w[0] * 0.6) + 0.0015 * d.night) * distK;
      this.renderer.setClearColor(env.skyHorizon);

      const key = this.key, hemi = this.hemi;
      key.color.copy(d.keyColor).lerp(_tmp.copy(d.keyColor).multiply(s.sunTint), dayAmt);
      key.intensity = d.keyIntensity * U.lerp(1, s.sunMul, dayAmt);
      key.position.copy(d.keyDir).multiplyScalar(60);
      hemi.color.copy(d.hemiSky).lerp(s.skyTint, 0.2 * dayAmt);
      // snow on the ground bounces light back up (brighter, cooler shadows in winter)
      hemi.groundColor.copy(d.hemiGround).lerp(s.grass, 0.25 * dayAmt).lerp(_tmp.copy(WHITE).multiplyScalar(0.3 + 0.6 * dayAmt), env.snowCover * 0.45);
      hemi.intensity = d.hemiIntensity * s.hemiMul;

      // approximate lighting for unlit shaders (water, waterfall, snow, mist)
      env.lightTint.copy(key.color).multiplyScalar(key.intensity * 0.6).add(_tmp.copy(hemi.color).multiplyScalar(hemi.intensity));
      env.lightTint.r = Math.min(env.lightTint.r, 1.15);
      env.lightTint.g = Math.min(env.lightTint.g, 1.15);
      env.lightTint.b = Math.min(env.lightTint.b, 1.15);
      // water glints: white sun sparkles by day, warm lamp reflections at night
      const lampAvg = (d.lamps.bigBen + d.lamps.city + d.lamps.eye + d.lamps.bridge) * 0.25;
      env.glint.copy(WHITE).multiplyScalar(0.35 * dayAmt * key.intensity).add(_tmp2.copy(WARM).multiplyScalar(lampAvg * 0.55));

      // seasonal re-colouring of static things (each module skips if nothing changed)
      this.island.applySeason(s, env.snowCover, w);
      this.city.applySeason(s, env.snowCover, w);
      this.bigBen.applySeason(env.snowCover);
      this.bridge.applySeason(env.snowCover);
    }

    /* ----------------------------------------------------------- the loop */
    /**
     * Ordered per-frame update steps, created once (no per-frame closures).
     * Each step is guarded: if a module ever throws, the error is logged once
     * and the rest of the frame (including rendering) still runs.
     */
    _buildSteps() {
      const env = this.env;
      this._errors = {};
      this._steps = [
        ['time', (dt) => {
          this.day.update(dt);
          this.seasons.update(dt);
          this.weather.updateWind(dt, this.seasons.params);
          env.windStrength = this.weather.windStrength;
          this._applyEnvironment();
        }],
        ['island', (dt) => {
          this.island.update(dt, env);
          env.islandY = this.island.bob;
        }],
        ['bigBen', (dt) => this.bigBen.update(dt, env)],
        ['eye', (dt) => this.eye.update(dt, env)],
        ['life', (dt) => this.life.update(dt, env)],
        ['bridge', (dt) => this.bridge.update(dt, env, this.life.boatX)],
        ['city', (dt) => this.city.update(dt, env)],
        ['sky', (dt) => this.sky.update(dt, env, this.camera)],
        ['clouds', (dt) => this.clouds.update(dt, env)],
        ['weather', (dt) => {
          this.weather.update(dt, env);
          env.rainAmount = this.weather.rainAmount;
        }],
        ['camera', (dt) => this.rig.update(dt)],
        ['audio', (dt) => this.audio.update(dt, env)],
      ];
    }

    loop() {
      requestAnimationFrame(this.loop);
      // deltaTime, clamped so a hidden tab / hiccup never makes physics explode
      let dt = this.clock.getDelta();
      if (dt > 0.1) dt = 0.1;
      const env = this.env;
      env.time += dt;
      env.dt = dt;
      if (!this._steps) this._buildSteps();
      for (let i = 0; i < this._steps.length; i++) {
        const st = this._steps[i];
        try {
          st[1](dt);
        } catch (err) {
          if (!this._errors[st[0]]) {
            this._errors[st[0]] = true;
            console.error('[' + st[0] + '] update failed:', err);
          }
        }
      }

      this.renderer.render(this.scene, this.camera);
      this._perf(dt);
      this.hud.update(dt, {
        fps: this.fps,
        particles: this.weather.stats.total,
        calls: this.renderer.info.render.calls,
        pr: this.pixelRatio,
      });
      if (this._first) {
        this._first = false;
        $('loader').classList.add('hide');
      }
    }

    /**
     * FPS meter + adaptive quality: if the frame rate stays below 40 FPS the
     * pixel ratio (and particle budget) steps down; with lots of headroom it
     * steps back up. Keeps long sessions smooth on weaker GPUs.
     */
    _perf(dt) {
      this._frames++;
      this._fpsT += dt;
      if (this._fpsT < 0.5) return;
      this.fps = this._frames / this._fpsT;
      this._frames = 0;
      this._fpsT = 0;
      this._slow = this.fps < 40 ? this._slow + 1 : 0;
      this._fast = this.fps > 57 ? this._fast + 1 : 0;
      if (this._slow >= 4 && this.pixelRatio > 0.75) {
        this.pixelRatio = Math.max(0.75, this.pixelRatio - 0.25);
        this.weather.budget = Math.max(0.5, this.weather.budget - 0.15);
        this._slow = 0;
        this._resize();
      } else if (this._fast >= 10 && this.pixelRatio < this.maxPR) {
        this.pixelRatio = Math.min(this.maxPR, this.pixelRatio + 0.25);
        this.weather.budget = Math.min(1, this.weather.budget + 0.15);
        this._fast = 0;
        this._resize();
      }
    }
  }

  function start() {
    try {
      window.app = new App();
    } catch (err) {
      console.error(err);
      showError('<b>Sorry, the 3D scene could not start.</b><br>' + (err && err.message ? err.message : 'WebGL may be unavailable in this browser.'));
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
