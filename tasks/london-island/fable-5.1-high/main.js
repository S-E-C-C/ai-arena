/* global THREE, Utils, OrbitCamera, DayNightCycle, Sky, Island, Clouds, Landmarks, SeasonCycle, WeatherSystem, AmbientAudio, UI */
'use strict';

/**
 * App — composition root and render loop.
 *
 *  requestAnimationFrame → deltaTime (clamped) →
 *    controls → DayNightCycle → SeasonCycle → environment (sky / lights / fog / water) →
 *    Island → Landmarks → WeatherSystem → Clouds → Audio → render → HUD
 */
class App {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.ui = null;

    // ---------- Renderer ----------
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (err) {
      const t = document.getElementById('loading-text');
      if (t) t.textContent = 'WebGL is not available in this browser.';
      return;
    }
    const r = this.renderer;
    // Colour management: hex colours are sRGB, lighting happens in linear space, output is sRGB
    if (THREE.ColorManagement) {
      if ('enabled' in THREE.ColorManagement) THREE.ColorManagement.enabled = true;
      else THREE.ColorManagement.legacyMode = false;
    }
    if ('outputColorSpace' in r) r.outputColorSpace = THREE.SRGBColorSpace;
    else r.outputEncoding = THREE.sRGBEncoding;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.smallScreen = window.innerWidth * window.innerHeight < 500 * 320;

    // ---------- Scene & camera ----------
    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog(0xbfe6ff, 40, 160);
    this.scene.fog = this.fog;
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 1400);
    this.controls = new OrbitCamera(this.camera, this.canvas);

    // ---------- Lights ----------
    this.ambient = new THREE.AmbientLight(0xbfd2e6, 0.6);
    this.hemi = new THREE.HemisphereLight(0xbfe6ff, 0x5cb847, 0.35);
    this.key = new THREE.DirectionalLight(0xfff8e8, 1.2);
    this.key.castShadow = true;
    const shadowSize = this.smallScreen ? 1024 : 2048;
    this.key.shadow.mapSize.set(shadowSize, shadowSize);
    const sc = this.key.shadow.camera;
    sc.left = sc.bottom = -34; sc.right = sc.top = 34; sc.near = 20; sc.far = 220;
    this.key.shadow.bias = -0.0005;
    this.key.shadow.normalBias = 0.03;
    this.key.target.position.set(0, 0, 0);
    this.scene.add(this.ambient, this.hemi, this.key, this.key.target);

    // ---------- Systems ----------
    this.rng = Utils.seededRandom(20240601);
    this.dayNight = new DayNightCycle(15);
    this.seasons = new SeasonCycle(30);
    this.sky = new Sky(this.scene);
    this.island = new Island(this.rng);
    this.scene.add(this.island.group);
    this.landmarks = new Landmarks(this.island.group, this.rng);
    this.weather = new WeatherSystem(this.island.group, this.rng);
    this.clouds = new Clouds(this.scene, this.rng, this.smallScreen ? 6 : 9);
    this.audio = new AmbientAudio();
    this.ui = new UI(this);

    // ---------- Loop state ----------
    this.time = 0;
    this.paused = false;
    this.last = performance.now();
    this.started = false;
    this.stats = { fps: 0, particles: 0, calls: 0, triangles: 0, _frames: 0, _acc: 0 };
    this._c1 = new THREE.Color();
    this._c2 = new THREE.Color();
    this._white = new THREE.Color(0xffffff);

    this.resize();
    window.addEventListener('resize', () => this.resize());
    // Reset the clock when the tab becomes visible so the first frame back isn't a huge dt
    document.addEventListener('visibilitychange', () => { this.last = performance.now(); });

    this._frame = this._frame.bind(this);
    requestAnimationFrame(this._frame);
  }

  // ---------- Public controls (used by UI) ----------
  setSeason(i) { this.seasons.setSeason(i); this.seasons.auto = false; }
  toggleAuto() { this.seasons.auto = !this.seasons.auto; if (this.seasons.auto) this.seasons.timer = 0; }
  toggleNight() { this.dayNight.setPhase(this.dayNight.state.sunY > 0 ? 0.74 : 0.22); }
  togglePause() { this.paused = !this.paused; }
  toggleSound() { this.audio.toggle(); }

  // ---------- Resize / responsive framing ----------
  resize() {
    const w = window.innerWidth || 1, h = window.innerHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Narrow viewports widen the FOV so the whole island stays in frame
    this.camera.fov = Utils.clamp(45 * Math.pow(Math.max(1, 1.5 / aspect), 0.6), 45, 80);
    this.camera.updateProjectionMatrix();
  }

  // ---------- Environment: sky, lights, fog, water (all driven by DayNight × Season) ----------
  applyEnvironment() {
    const s = this.dayNight.state, S = this.seasons;
    this.dayNight.elevationScale = S.blend('elevation');
    this.sky.update(s, this.camera.position);

    // Key light follows the sun by day and the moon by night
    this.key.position.copy(s.lightDir).multiplyScalar(90);
    this.key.color.copy(s.lightColor);
    if (s.isSun) {
      this.key.color.multiply(S.blendColor(this._c1, 'sunTint'));
      this.key.intensity = s.lightIntensity * S.blend('sunMul');
    } else {
      this.key.intensity = s.lightIntensity;
    }

    this.ambient.color.copy(s.ambientColor);
    this.ambient.intensity = s.ambientIntensity * S.blend('ambientMul');
    this.hemi.color.copy(s.skyTop).lerp(this._white, 0.35);
    this.hemi.groundColor.copy(this.island.grassMat.color).multiplyScalar(0.6);
    this.hemi.intensity = 0.22 + 0.2 * s.dayFactor;

    // Fog: horizon colour tinted by the season's haze during the day, shorter range in spring
    this.fog.color.copy(s.skyHorizon).lerp(S.blendColor(this._c2, 'fogTint'), 0.45 * s.dayFactor);
    this.fog.near = S.blend('fogNear');
    this.fog.far = S.blend('fogFar');

    this.island.applySeason(S);
    const waterLight = 0.3 + 0.7 * s.dayFactor;
    this.island.river.update(this.time, waterLight, S.blendColor(this._c1, 'water', 0), S.blendColor(this._c2, 'water', 1), S.blend('waveAmp'));
  }

  // ---------- Main loop ----------
  _frame(now) {
    requestAnimationFrame(this._frame);
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;             // clamp after tab switches / hitches

    this.controls.update(dt);
    const adt = this.paused ? 0 : dt;    // animation delta (0 while paused; camera still moves)
    if (!this.paused) {
      this.time += dt;
      this.dayNight.update(dt);
      this.seasons.update(dt);
    }
    const st = this.dayNight.state;

    this.applyEnvironment();
    this.island.update(adt, this.time);
    this.landmarks.update(adt, this.time, st);
    this.weather.update(adt, this.time, this.seasons, st, this.fog.color);
    this.clouds.update(adt, this.time, st.cloudColor);
    this.audio.update(dt, this.seasons, st);

    this.renderer.render(this.scene, this.camera);

    // Stats
    const stats = this.stats;
    stats._frames++; stats._acc += dt;
    if (stats._acc >= 0.5) { stats.fps = stats._frames / stats._acc; stats._frames = 0; stats._acc = 0; }
    stats.particles = this.weather.particleCount;
    stats.calls = this.renderer.info.render.calls;
    stats.triangles = this.renderer.info.render.triangles;
    this.ui.update(dt, st, this.seasons, stats);

    if (!this.started) { this.started = true; this.ui.hideLoading(); }
  }
}

window.app = new App();
