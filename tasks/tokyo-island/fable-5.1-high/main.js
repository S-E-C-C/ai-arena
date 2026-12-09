/* global THREE, Utils, DayNightCycle, SkyDome, Lighting, Clouds, Mountains, Island, TokyoTower,
          FujiLandmark, ToriiLandmark, PagodaLandmark, MapleLeafSystem, CameraControls, AmbientAudio, HUD */
/**
 * main.js — application bootstrap and the render loop.
 *
 * App wires the modules together:
 *   DayNightCycle (state) → SkyDome / Lighting / Clouds / landmark lights
 *   Island (+ TokyoTower + Landmarks as children) floats as one group
 *   MapleLeafSystem falls in world space
 *   CameraControls drives the camera from the same loop (drag never pauses animation)
 */
class App {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.elapsed = 0;
    this.lastFrame = performance.now();
    this.fps = 60;
    this.lowFpsTimer = 0;
    this.qualityStage = 0;

    const area = window.innerWidth * window.innerHeight;
    this.quality = area > 700 * 500 ? 'high' : 'low';

    this._initRenderer();
    this._initScene();
    this._initUI();

    this.setSpeed(1);
    this.hud.setSound(false, this.audio.supported);
    this.hud.setPaused(false);

    window.addEventListener('resize', () => this.resize());
    this.resize();

    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    // sRGB output with hex colours interpreted as sRGB (works on r139 … latest).
    if (THREE.ColorManagement) {
      if ('enabled' in THREE.ColorManagement) THREE.ColorManagement.enabled = true;
      else THREE.ColorManagement.legacyMode = false;
    }
    if ('outputColorSpace' in r) r.outputColorSpace = THREE.SRGBColorSpace;
    else r.outputEncoding = THREE.sRGBEncoding;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, 1200);

    this.cycle = new DayNightCycle({ period: 15, startTime: 0.8 });
    this.sky = new SkyDome(this.scene);
    this.lighting = new Lighting(this.scene, this.quality);
    this.mountains = new Mountains(this.scene);
    this.clouds = new Clouds(this.scene, this.quality === 'high' ? 12 : 8);

    // Island + everything riding on it
    this.island = new Island();
    this.scene.add(this.island.group, this.island.satellites);

    this.tower = new TokyoTower();
    this.island.group.add(this.tower.group);

    const fuji = new FujiLandmark();
    fuji.group.position.set(-7, 0, -5);
    const torii = new ToriiLandmark();
    torii.group.position.set(6.6, 0, 5.2);
    torii.group.rotation.y = Math.atan2(-6.6, -5.2);
    const pagoda = new PagodaLandmark();
    pagoda.group.position.set(7, 0, -5.2);
    pagoda.group.rotation.y = 0.4;
    this.landmarks = [fuji, torii, pagoda];
    for (const lm of this.landmarks) this.island.group.add(lm.group);

    this.leaves = new MapleLeafSystem(this.scene, this.quality === 'high' ? 700 : 420);

    this.controls = new CameraControls(this.camera, this.canvas, {
      target: new THREE.Vector3(0, 3.6, 0),
      azimuth: 0.7,
      polar: 1.1,
      distance: 38
    });
    this.baseDistance = 38;
  }

  _initUI() {
    this.audio = new AmbientAudio();
    this.hud = new HUD(this);

    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      switch (e.code) {
        case 'Space': e.preventDefault(); this.togglePause(); break;
        case 'ArrowRight': case 'ArrowUp': e.preventDefault(); this.setSpeed(Math.min(this.cycle.speed * 2, 16)); break;
        case 'ArrowLeft': case 'ArrowDown': e.preventDefault(); this.setSpeed(Math.max(this.cycle.speed / 2, 0.25)); break;
        case 'Digit1': this.setSpeed(1); break;
        case 'KeyD': this.hud.toggleDebug(); break;
        case 'KeyM': this.toggleSound(); break;
        case 'KeyH': case 'Slash': this.hud.toggleHelp(); break;
        case 'KeyR':
          this.controls.targetAzimuth = 0.7;
          this.controls.targetPolar = 1.1;
          this.controls.setDistance(this.fitDistance());
          break;
        default: break;
      }
    });
  }

  // ----- UI actions ---------------------------------------------------------
  togglePause() { this.hud.setPaused(this.cycle.togglePause()); }

  setSpeed(s) {
    this.cycle.setSpeed(s);
    this.hud.setSpeed(s);
  }

  /** Button cycles 1× → 2× → 4× → 8× → 1×. */
  cycleSpeed() {
    const s = this.cycle.speed;
    this.setSpeed(s >= 8 || s < 1 ? 1 : s * 2);
  }

  toggleSound() {
    const on = this.audio.toggle();
    this.hud.setSound(on, this.audio.supported);
  }

  // ----- Layout -------------------------------------------------------------
  /** Pull the camera back on narrow viewports so the whole island still fits. */
  fitDistance() {
    const aspect = this.camera.aspect || 1.6;
    return aspect < 1.4 ? this.baseDistance * Math.pow(1.4 / aspect, 0.8) : this.baseDistance;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.controls.setDistance(this.fitDistance());
  }

  // ----- Frame --------------------------------------------------------------
  _loop(now) {
    requestAnimationFrame(this._loop);
    // Clamp dt: after a tab switch we do not want leaves to teleport.
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    if (dt <= 0) return;
    this.elapsed += dt;
    this.update(dt);
    this.renderer.render(this.scene, this.camera);
    this._adaptQuality(dt);
  }

  update(dt) {
    const t = this.elapsed;

    // 1. Advance the day/night state machine
    this.cycle.update(dt);
    const state = this.cycle.state;

    // 2. Apply it to the environment
    this.sky.update(state, t);
    this.lighting.apply(state);
    this.clouds.update(dt, t, state);

    // 3. Landmark lights (tower, torii, pagoda, Fuji hut, lanterns, crystals)
    this.tower.setNightFactor(state.lightsOn);
    for (const lm of this.landmarks) lm.setNightFactor(state.lightsOn);
    this.island.setNightFactor(state.lightsOn);

    // 4. Animate scene objects
    this.island.update(dt, t);
    this.tower.update(dt, t);
    for (const lm of this.landmarks) lm.update(dt, t);
    this.leaves.update(dt, t, state.nightFactor);

    // 5. Camera + audio + HUD
    this.controls.update(dt);
    this.audio.update(dt, state, t);

    this.fps = Utils.damp(this.fps, 1 / dt, 3, dt);
    this.hud.update(dt, state, {
      fps: this.fps,
      leaves: this.leaves.activeCount,
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles
    });
  }

  /**
   * Adaptive quality: if the frame rate stays below ~28 fps for 3 seconds,
   * first drop the pixel ratio to 1, then reduce the number of simulated leaves.
   * Runs only after warm-up so shader compilation hitches are ignored.
   */
  _adaptQuality(dt) {
    if (this.elapsed < 4 || this.qualityStage >= 2) return;
    if (this.fps < 28) this.lowFpsTimer += dt;
    else this.lowFpsTimer = Math.max(0, this.lowFpsTimer - dt);
    if (this.lowFpsTimer < 3) return;
    this.lowFpsTimer = 0;
    this.qualityStage++;
    if (this.qualityStage === 1) {
      this.renderer.setPixelRatio(1);
      this.resize();
    } else {
      this.leaves.setActiveCount(this.leaves.maxCount * 0.55);
    }
  }
}

// ---------------------------------------------------------------------------
// Bootstrap: if the primary CDN failed, try a second one before giving up.
(function boot() {
  function showError(msg) {
    const el = document.getElementById('error');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function start() {
    try {
      window.app = new App();
    } catch (err) {
      console.error(err);
      showError('無法初始化 WebGL 場景 / Could not start the WebGL scene: ' + err.message);
    }
  }

  if (window.THREE) {
    start();
    return;
  }
  const script = document.createElement('script');
  script.src = 'https://unpkg.com/three@0.147.0/build/three.min.js';
  script.onload = start;
  script.onerror = () => showError('無法載入 Three.js（請確認網路連線）/ Failed to load Three.js from CDN.');
  document.head.appendChild(script);
})();
