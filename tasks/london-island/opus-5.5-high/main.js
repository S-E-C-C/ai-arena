'use strict';
/* =========================================================================
 * main.js — App: renderer, scene graph, main loop and the "environment
 * composer" that merges the DayNightCycle and SeasonSystem outputs into
 * concrete light / fog / sky / material values every frame.
 *
 *   requestAnimationFrame → dt (clamped) → update(dt) → render
 *
 *   update order
 *     1. DayNightCycle  (time of day, sun/moon, keyframed colours)
 *     2. SeasonSystem   (blended seasonal parameters)
 *     3. composeEnvironment (lights, fog, sky, seasonal materials, lamps)
 *     4. island / landmarks / props / vehicles / weather / clouds
 *     5. camera rig, HUD, adaptive quality
 * ========================================================================= */

class App {
  constructor() {
    this.stage = document.getElementById('stage');
    this.time = 0;

    /* ---------- renderer ---------- */
    const dpr = window.devicePixelRatio || 1;
    this.renderer = new THREE.WebGLRenderer({ antialias: dpr < 2, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(dpr, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.stage.appendChild(this.renderer.domElement);

    this.qualityLevels = [
      { name: 'high', pr: Math.min(dpr, 2), particles: 1 },
      { name: 'medium', pr: Math.min(dpr, 1.5), particles: 0.75 },
      { name: 'low', pr: 1, particles: 0.5 },
      { name: 'minimal', pr: 0.75, particles: 0.35 },
    ];
    this.quality = 0;

    /* ---------- scene & camera ---------- */
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xc3e6fa, 0.006);
    this.camera = new THREE.PerspectiveCamera(40, 1.6, 0.5, 2000);
    Mats.init();

    /* ---------- lights ---------- */
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x777777, 0.6);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    const big = Math.min(screen.width, screen.height) >= 700;
    this.sun.shadow.mapSize.set(big ? 2048 : 1024, big ? 2048 : 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22; sc.near = 1; sc.far = 150;
    sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);

    this.moon = new THREE.DirectionalLight(0xaabfff, 0);
    this.scene.add(this.moon, this.moon.target);

    /* ---------- sky ---------- */
    this.sky = new SkyDome(this.scene);
    this.celestial = new Celestial(this.scene);
    this.stars = new Stars(this.scene);
    this.clouds = new Clouds(this.scene);
    this.rainbow = new Rainbow(this.scene);

    /* ---------- island & content ---------- */
    this.island = new Island();
    this.scene.add(this.island.root);
    Layout.island = this.island;
    const W = this.island.float;

    this.bigBen = new BigBen();
    this.bigBen.group.position.set(0.2, 0, -2.2);
    this.westminster = new Westminster();
    this.westminster.group.position.set(-5.1, 0, -1.9);
    this.eye = new LondonEye();
    this.eye.group.position.set(-5.5, 0, 10.5);
    this.eye.group.rotation.y = 0.45;
    this.bridge = new TowerBridge();
    this.bridge.group.position.set(8.5, 0, RIVER.z);
    this.shard = new Shard();
    this.shard.group.position.set(5.6, 0, 11.3);
    this.landmarks = [this.bigBen, this.westminster, this.eye, this.bridge, this.shard];
    this.landmarks.forEach((l) => W.add(l.group));

    this.forest = new Forest(W);
    this.town = new Town(W);
    this.decor = new GroundDecor(W);
    this.vehicles = [new Vehicle('bus', this.island, 0.0, 1.6), new Vehicle('cab', this.island, 0.52, 2.3)];
    this.vehicles.forEach((v) => W.add(v.group));
    this.boat = new Boat();
    W.add(this.boat.group);

    this.weather = new WeatherSystem(W, this.forest.canopies);

    /* ---------- systems ---------- */
    this.dayNight = new DayNightCycle();
    this.seasons = new SeasonSystem(0);
    this.audio = new AmbientAudio();
    this.rig = new CameraRig(this.camera, this.stage);
    this.ui = new UI(this);
    this.rig.onInteract = () => this.ui.hideHint();

    /* ---------- reusable scratch objects (no per-frame allocation) ---------- */
    this.env = {
      daylight: 1, morning: 0,
      particleTint: new THREE.Color(), unlitTint: new THREE.Color(),
      mistColor: new THREE.Color(), iceTint: new THREE.Color(0xe8f6ff),
    };
    this.ctx = { time: 0, hours: 0, S: this.seasons.state, windSpeed: 0, boatX: 0 };
    this._c = { top: new THREE.Color(), bot: new THREE.Color(), haze: new THREE.Color(), fog: new THREE.Color(),
      cloud: new THREE.Color(), warm: new THREE.Color(0xffd9a0), grey: new THREE.Color(0xc4ccd8),
      white: new THREE.Color(1, 1, 1), nightTint: new THREE.Color(0x8090c8), unlitNight: new THREE.Color(0x5a6898) };
    this.mats = {
      grassTop: Mats.get('grassTop'), grassSide: Mats.get('grassSide'), foliageA: Mats.get('foliageA'),
      foliageB: Mats.get('foliageB'), blossom: Mats.get('blossom'), water: Mats.get('water'),
      window: Mats.get('window'), lampBulb: Mats.get('lampBulb'), crystal: Mats.get('crystal'),
    };
    this.lamp = 0;
    this._wasLampsOn = false;

    /* ---------- resize handling (window + container, e.g. iframes) ---------- */
    this._resize = this._resize.bind(this);
    window.addEventListener('resize', this._resize);
    if (window.ResizeObserver) new ResizeObserver(this._resize).observe(this.stage);
    this._resize();

    // Warm-up: one update + compile so the first visible frame is complete.
    this.update(0.016);
    this.renderer.compile(this.scene, this.camera);

    this._frameTime = 1 / 60;
    this._qTimer = 0;
    this._qUpTimer = 0;
    this._last = performance.now();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  get qualityName() { return this.qualityLevels[this.quality].name; }

  _resize() {
    const w = this.stage.clientWidth || window.innerWidth;
    const h = this.stage.clientHeight || window.innerHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rig.fit(this.camera.aspect);
    this.weather.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  setQuality(level) {
    this.quality = clamp(level, 0, this.qualityLevels.length - 1);
    const q = this.qualityLevels[this.quality];
    this.renderer.setPixelRatio(q.pr);
    this.weather.quality = q.particles;
    this._resize();
  }

  /** Adaptive quality: step down if the smoothed frame time stays high. */
  _adapt(dt) {
    if (dt > 0.25 || this.time < 4) return;          // ignore tab switches / warm-up
    this._frameTime = lerp(this._frameTime, dt, 0.05);
    this._qTimer += dt;
    this._qUpTimer += dt;
    if (this._qTimer < 3) return;
    this._qTimer = 0;
    if (this._frameTime > 1 / 34 && this.quality < this.qualityLevels.length - 1) {
      this.setQuality(this.quality + 1);
      this._qUpTimer = 0;
    } else if (this._frameTime < 1 / 58 && this.quality > 0 && this._qUpTimer > 20) {
      this.setQuality(this.quality - 1);
      this._qUpTimer = 0;
    }
  }

  _loop(now) {
    requestAnimationFrame(this._loop);
    // deltaTime in seconds, clamped so a background tab doesn't cause a jump.
    const dt = Math.min((now - this._last) / 1000, 0.1);
    this._last = now;
    if (dt <= 0) return;
    this._adapt(dt);
    this.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * ENVIRONMENT COMPOSER
   * Final value = day/night keyframe value  ×  season modifier.
   *   • colours are multiplied by the season tint (warm summer, cold winter)
   *   • humidity haze (spring) is mixed in, stronger in the morning
   *   • fog density = season density × (1 + morning-mist boost)
   *   • light intensities = day/night intensity × season multiplier
   * Both inputs are already smooth, so the composition is smooth too.
   */
  composeEnvironment(dt) {
    const D = this.dayNight, S = this.seasons.state, o = D.out, c = this._c;

    // --- sky ---
    c.top.copy(o.top).multiply(S.tint);
    c.bot.copy(o.bot).multiply(S.tint);
    c.haze.copy(S.haze).multiplyScalar(lerp(0.2, 1, D.daylight)).lerp(o.fog, 0.35);
    const hazeAmt = S.hazeAmt * (0.75 + 0.5 * D.morning);
    this.sky.update(this.camera, c.top, c.bot, c.haze, hazeAmt, D.sunDir, o.sun,
      D.sunIntensity * (0.55 + 0.6 * S.heat) + smoothstep(0.35, 0.0, Math.abs(D.sunElev)) * 0.5);

    // --- fog: matches the horizon so the floating island melts into the sky ---
    c.fog.copy(o.fog).multiply(S.tint).lerp(c.haze, clamp(hazeAmt * 0.9, 0, 1));
    this.scene.fog.color.copy(c.fog);
    this.scene.fog.density = S.fog * (1 + 0.6 * D.morning * S.mist);   // spring morning mist

    // --- lights ---
    this.hemi.color.copy(o.hSky).multiply(S.tint);
    this.hemi.groundColor.copy(o.hGnd);
    this.hemi.intensity = o.hI * 0.9 * S.ambMul;

    this.sun.position.copy(D.sunDir).multiplyScalar(70);
    this.sun.color.copy(o.sun).lerp(c.warm, S.heat * 0.3);
    this.sun.intensity = D.sunIntensity * 0.78 * S.sunMul;
    this.moon.position.copy(D.moonDir).multiplyScalar(70);
    this.moon.intensity = D.moonIntensity * 0.5 * (1 - S.hazeAmt * 0.4);

    // --- celestial, stars, clouds, rainbow ---
    this.celestial.update(D, S);
    this.stars.update(dt, this.time, this.camera, o.stars * (1 - S.hazeAmt * 0.7));
    c.cloud.copy(o.cloud).multiply(S.tint).lerp(c.grey, (S.snow * 0.35 + S.rain * 0.25) * D.daylight);
    this.clouds.update(dt, this.time, c.cloud, this.weather.wind.speed);
    this.rainbow.update(S.rainbow * smoothstep(0.5, 0.95, D.daylight) * 0.5, this.camera, this.rig.target);

    // --- seasonal materials (shared, so one write recolours every tree) ---
    const m = this.mats;
    m.grassTop.color.copy(S.grass);
    m.grassSide.color.copy(S.grass).multiplyScalar(0.8);
    m.foliageA.color.copy(S.foliageA);
    m.foliageB.color.copy(S.foliageB);
    m.blossom.color.copy(S.blossom);
    m.water.color.copy(S.water);

    // --- LAMP CONTROL ---
    // The schedule is binary (on at dusk, off before dawn) but the brightness
    // is eased toward it so lamps "warm up" over ~0.5 s instead of popping.
    const target = D.lampsOn ? 1 : 0;
    this.lamp = damp(this.lamp, target, D.fastForwarding ? 9 : 4, dt);
    if (D.lampsOn && !this._wasLampsOn) this.audio.bell();   // Big Ben bongs at dusk
    this._wasLampsOn = D.lampsOn;
    m.window.emissiveIntensity = this.lamp * 0.95;
    m.lampBulb.emissiveIntensity = this.lamp * 1.3;
    m.crystal.emissiveIntensity = 0.35 + 0.75 * (1 - D.daylight);
    for (const l of this.landmarks) l.setLightLevel(this.lamp);
    this.town.setLightLevel(this.lamp);

    // --- tints for unlit / particle materials ---
    const e = this.env;
    e.daylight = D.daylight;
    e.morning = D.morning;
    e.particleTint.copy(c.nightTint).lerp(c.white, D.daylight);
    e.unlitTint.copy(c.unlitNight).lerp(c.white, D.daylight);
    e.mistColor.copy(c.fog).lerp(c.white, 0.45 * D.daylight);
  }

  update(dt) {
    this.time += dt;
    this.dayNight.update(dt);
    this.seasons.update(dt);
    this.composeEnvironment(dt);

    const S = this.seasons.state;
    const ctx = this.ctx;
    ctx.time = this.time;
    ctx.hours = this.dayNight.hours;
    ctx.windSpeed = this.weather.wind.speed;

    this.island.update(dt, this.time, S, this.env);
    this.boat.update(dt, ctx);
    ctx.boatX = this.boat.x;
    for (const l of this.landmarks) l.update(dt, ctx);
    for (const v of this.vehicles) v.update(dt, ctx);
    this.town.update(dt, ctx);
    this.forest.update(S);
    this.decor.update(S);
    this.weather.update(dt, this.time, S, this.env);
    this.audio.update(dt, S, this.dayNight, this.weather.wind);

    this.rig.update(dt);
    this.ui.update(dt);
  }
}

/* ---------- boot ---------- */
(function boot() {
  const fail = (err) => {
    console.error(err);
    const fb = document.getElementById('fallback');
    if (fb) fb.hidden = false;
  };
  if (!window.THREE) { fail(new Error('Three.js failed to load')); return; }
  try {
    window.app = new App();
  } catch (err) {
    fail(err);
  }
})();
