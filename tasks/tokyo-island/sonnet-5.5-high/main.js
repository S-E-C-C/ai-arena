'use strict';
/* ==========================================================================
 * main.js — App: renderer, scene assembly, HUD wiring, rAF loop
 *
 * Modules (classic scripts, loaded before this file):
 *   utils.js        helpers, toon material, geometry tools
 *   landmarks.js    Landmark, TokyoTower, MtFuji, ToriiGate, Pagoda
 *   island.js       Island, Scenery
 *   leaves.js       MapleLeafSystem
 *   environment.js  SkyDome, StarField, CelestialBodies, CloudLayer, DistantMountains
 *   daynight.js     DayNightCycle
 *   audio.js        AmbientAudio
 *   camera.js       CameraRig
 * ========================================================================== */

/** Where things stand on the island (x,z in island space; r = footprint radius). */
const LAYOUT = {
  tower: { x: 0, z: 0, r: 3.6 },
  fuji: { x: -3.9, z: -4.6, r: 3.1 },
  pagoda: { x: 6.4, z: -2.6, r: 2.9 },
  torii: { x: 3.2, z: 6.4, r: 2.6 },
  pond: { x: -5.8, z: 4.6, r: 2.6 }
};

/** Quality ladder used by the adaptive performance governor. */
const QUALITY_LEVELS = [
  { leaves: 1.0, pixelRatio: 2.0 },
  { leaves: 0.75, pixelRatio: 1.6 },
  { leaves: 0.55, pixelRatio: 1.25 },
  { leaves: 0.35, pixelRatio: 1.0 }
];

class App {
  constructor() {
    this.$ = (id) => document.getElementById(id);
    this.canvas = this.$('scene');
    this.time = 0;            // free-running animation clock (never paused)
    this.last = 0;
    this.quality = 0;
    this.fps = 60;
    this.fpsAcc = 0; this.fpsFrames = 0;
    this.slowTime = 0; this.fastTime = 0;
    this.speeds = [0.25, 0.5, 1, 2, 4, 8];
    this.speedIdx = 2;
    this.lastHud = { label: '', hour: -1, debug: 0 };

    this._initRenderer();
    this._buildScene();
    this._initHud();
    this._onResize();

    window.addEventListener('resize', () => this._onResize());
    if (window.ResizeObserver) new ResizeObserver(() => this._onResize()).observe(this.$('app'));
    document.addEventListener('visibilitychange', () => { this.last = 0; });
  }

  /* ----------------------------------------------------------------------- */
  _initRenderer() {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pixelRatioCap = QUALITY_LEVELS[0].pixelRatio;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
  }

  _buildScene() {
    const scene = this.scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xcdeeff, 50, 240);
    this.camera = new THREE.PerspectiveCamera(45, 1.6, 0.5, 900);

    // --- Lights (created once; the DayNightCycle animates them) ---
    this.hemi = new THREE.HemisphereLight(0xd2eaff, 0x8cb86c, 0.85);
    this.sunLight = new THREE.DirectionalLight(0xfff3d2, 1.2);
    this.sunLight.castShadow = true;
    const sh = this.sunLight.shadow;
    sh.mapSize.set(1024, 1024);
    sh.camera.left = -17; sh.camera.right = 17; sh.camera.top = 19; sh.camera.bottom = -17;
    sh.camera.near = 8; sh.camera.far = 100;
    sh.bias = -0.0006; sh.normalBias = 0.05;
    this.moonLight = new THREE.DirectionalLight(0x9db8ff, 0);
    scene.add(this.hemi, this.sunLight, this.sunLight.target, this.moonLight, this.moonLight.target);

    // --- Sky stuff (follows the camera) ---
    this.sky = new SkyDome();
    this.stars = new StarField(520);
    this.bodies = new CelestialBodies();
    this.skyGroup = new THREE.Group();
    this.skyGroup.add(this.sky.mesh, this.stars.points, this.bodies.group);
    scene.add(this.skyGroup);

    this.mountains = new DistantMountains();
    this.clouds = new CloudLayer();
    scene.add(this.mountains.group, this.clouds.group);

    // --- Island + landmarks ---
    const L = LAYOUT;
    this.island = new Island({
      exclusions: [L.tower, L.fuji, L.pagoda, L.torii, L.pond],
      pond: L.pond,
      path: { from: L.torii, to: L.tower }
    });
    scene.add(this.island.group);

    this.tower = new TokyoTower().place(this.island.group, L.tower.x, L.tower.z, 0.4);
    this.fuji = new MtFuji().place(this.island.group, L.fuji.x, L.fuji.z, 0.5);
    this.pagoda = new Pagoda().place(this.island.group, L.pagoda.x, L.pagoda.z, Math.atan2(-L.pagoda.x, -L.pagoda.z));
    this.torii = new ToriiGate().place(this.island.group, L.torii.x, L.torii.z, Math.atan2(-L.torii.x, -L.torii.z));
    this.landmarks = [this.island, this.tower, this.fuji, this.pagoda, this.torii];

    this.scenery = new Scenery();
    [[-8.0, 1.6, 1.15], [-7.5, -1.3, 1.0], [-1.2, -8.0, 1.2], [2.7, -7.4, 1.05], [9.0, 1.6, 1.1],
     [7.6, 5.3, 1.2], [-3.2, 8.2, 1.0], [0.9, 8.6, 0.9], [8.6, -5.6, 0.95]]
      .forEach(([x, z, s]) => this.scenery.addMaple(x, z, s));
    [[-8.4, -3.8, 1.1], [-8.9, -0.2, 0.9], [4.4, -8.0, 1.0], [9.2, -1.2, 0.85]]
      .forEach(([x, z, s]) => this.scenery.addPine(x, z, s));
    this.island.group.add(this.scenery.group);

    // --- Leaves (adaptive count by viewport area) ---
    this.leafMax = 900;
    this.leaves = new MapleLeafSystem(scene, { island: this.island, maxCount: this.leafMax, count: 600 });

    // --- Day/night ---
    this.dayNight = new DayNightCycle({
      scene: scene, sky: this.sky, bodies: this.bodies, stars: this.stars,
      sunLight: this.sunLight, moonLight: this.moonLight, hemi: this.hemi, landmarks: this.landmarks
    });

    // --- Camera + audio ---
    this.rig = new CameraRig(this.camera, this.canvas);
    this.audio = new AmbientAudio();
  }

  /* ----------------------------------------------------------------------- */
  _initHud() {
    const $ = this.$;
    this.el = {
      chip: $('chip'), dot: $('chipDot'), time: $('chipTime'), label: $('chipLabel'),
      debug: $('debug'), progress: $('progress'), marker: $('marker'), hint: $('dragHint'),
      pause: $('btnPause'), speed: $('btnSpeed'), sound: $('btnSound'), dbg: $('btnDebug')
    };

    this.el.pause.addEventListener('click', () => this.togglePause());
    this.el.speed.addEventListener('click', () => this.cycleSpeed(1));
    this.el.sound.addEventListener('click', () => this.toggleSound());
    this.el.dbg.addEventListener('click', () => this.toggleDebug());

    // click / drag on the progress bar scrubs time of day
    const scrub = (e) => {
      const r = this.el.progress.getBoundingClientRect();
      this.dayNight.setPhase(clamp((e.clientX - r.left) / r.width, 0, 0.9999));
    };
    let scrubbing = false;
    this.el.progress.addEventListener('pointerdown', (e) => { scrubbing = true; this.el.progress.setPointerCapture(e.pointerId); scrub(e); });
    this.el.progress.addEventListener('pointermove', (e) => { if (scrubbing) scrub(e); });
    const end = () => { scrubbing = false; };
    this.el.progress.addEventListener('pointerup', end);
    this.el.progress.addEventListener('pointercancel', end);

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case ' ': e.preventDefault(); this.togglePause(); break;
        case ']': case '+': case '=': this.cycleSpeed(1, true); break;
        case '[': case '-': case '_': this.cycleSpeed(-1, true); break;
        case '1': this.dayNight.setPhase(0.0); break;   // noon
        case '2': this.dayNight.setPhase(0.22); break;  // just before dusk
        case '3': this.dayNight.setPhase(0.5); break;   // midnight
        case '4': this.dayNight.setPhase(0.7); break;   // just before dawn
        case 'm': case 'M': this.toggleSound(); break;
        case 'd': case 'D': this.toggleDebug(); break;
        default: return;
      }
    });

    // The "drag to rotate" hint disappears after the first interaction / a few seconds.
    const hideHint = () => this.el.hint && this.el.hint.classList.add('hide');
    this.rig.onFirstInteract = hideHint;
    setTimeout(hideHint, 7000);

    // Debug panel defaults to visible only on roomy viewports.
    this.debugOn = window.innerWidth >= 600 && window.innerHeight >= 380;
    this._applyDebug();
    this._syncButtons();
  }

  togglePause() { this.dayNight.paused = !this.dayNight.paused; this._syncButtons(); }
  cycleSpeed(dir, clampEnds) {
    const n = this.speeds.length;
    this.speedIdx = clampEnds ? clamp(this.speedIdx + dir, 0, n - 1) : (this.speedIdx + dir + n) % n;
    this.dayNight.speed = this.speeds[this.speedIdx];
    this._syncButtons();
  }
  toggleSound() { this.audio.toggle(); this._syncButtons(); }
  toggleDebug() { this.debugOn = !this.debugOn; this._applyDebug(); this._syncButtons(); }
  _applyDebug() { this.el.debug.hidden = !this.debugOn; }

  _syncButtons() {
    const e = this.el, paused = this.dayNight.paused;
    e.pause.textContent = paused ? '▶' : '❚❚';
    e.pause.setAttribute('aria-pressed', String(paused));
    const sp = this.speeds[this.speedIdx];
    e.speed.textContent = (sp < 1 ? sp : sp) + '×';
    e.sound.classList.toggle('off', !this.audio.enabled);
    e.sound.setAttribute('aria-pressed', String(this.audio.enabled));
    e.dbg.setAttribute('aria-pressed', String(this.debugOn));
  }

  /* ----------------------------------------------------------------------- */
  _onResize() {
    const host = this.$('app');
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rig.fit(w / h);
    // Base leaf budget scales with viewport area (320x200 gets far fewer than 1080p).
    this.leafBase = clamp(Math.round((w * h) / 1500), 320, this.leafMax);
    this._applyQuality();
  }

  _applyQuality() {
    const q = QUALITY_LEVELS[this.quality];
    this.leaves.setCount(this.leafBase * q.leaves);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.renderer.setSize(this.$('app').clientWidth, this.$('app').clientHeight, false);
  }

  /**
   * Adaptive performance governor: if the frame rate stays low for ~2 s, step
   * down one quality level (fewer leaves, lower pixel ratio); if it is solidly
   * high for a long time, step back up.
   */
  _governor(dt) {
    this.fpsAcc += dt; this.fpsFrames++;
    if (this.fpsAcc >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAcc;
      this.fpsAcc = 0; this.fpsFrames = 0;
    }
    if (this.fps < 40) { this.slowTime += dt; this.fastTime = 0; }
    else if (this.fps > 57) { this.fastTime += dt; this.slowTime = 0; }
    else { this.slowTime = 0; this.fastTime = 0; }
    if (this.slowTime > 2.0 && this.quality < QUALITY_LEVELS.length - 1) {
      this.quality++; this.slowTime = 0; this._applyQuality();
    } else if (this.fastTime > 12 && this.quality > 0) {
      this.quality--; this.fastTime = 0; this._applyQuality();
    }
  }

  /* ----------------------------------------------------------------------- */
  start() {
    this.last = 0;
    const loop = (now) => {
      requestAnimationFrame(loop);
      if (!this.last) this.last = now;
      // deltaTime in seconds; clamped so a background tab / hiccup can't teleport things
      const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      this.frame(dt);
    };
    requestAnimationFrame(loop);
  }

  frame(dt) {
    this.time += dt;
    const t = this.time;

    this.dayNight.update(dt);
    this.island.update(dt, t);
    this.tower.update(dt, t);
    this.fuji.update(dt, t);
    this.scenery.update(dt, t);
    this.clouds.update(dt, t);
    this.leaves.update(dt, t, this.island.bobY);
    this.rig.update(dt);

    // sky layers stay centred on the camera (=> infinitely far away)
    this.skyGroup.position.copy(this.camera.position);

    this.audio.update(dt, t, this.dayNight.state.night);
    this._governor(dt);
    this._updateHud();
    this.renderer.render(this.scene, this.camera);
  }

  _updateHud() {
    const s = this.dayNight.state, e = this.el;
    e.marker.style.left = (s.phase * 100).toFixed(2) + '%';
    const hh = Math.floor(s.hour), mm = Math.floor((s.hour - hh) * 60 / 5) * 5;
    const key = hh * 100 + mm;
    if (key !== this.lastHud.hour) {
      this.lastHud.hour = key;
      e.time.textContent = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    }
    if (s.label !== this.lastHud.label) {
      this.lastHud.label = s.label;
      e.label.textContent = s.label;
    }
    // colour dot mirrors the current horizon colour
    const hex = this.dayNight.cur.hor.getHex();
    if (hex !== this.lastHud.dot) {
      this.lastHud.dot = hex;
      e.dot.style.background = '#' + this.dayNight.cur.hor.getHexString();
    }

    if (this.debugOn) {
      this.lastHud.debug += 1;
      if (this.lastHud.debug % 10 === 0) {
        const info = this.renderer.info;
        e.debug.textContent =
          'FPS ' + this.fps.toFixed(0) + '\n' +
          'Leaves ' + this.leaves.count + '\n' +
          'Draws ' + info.render.calls + ' · Tris ' + (info.render.triangles / 1000).toFixed(1) + 'k\n' +
          'Phase ' + s.phase.toFixed(2) + ' · ×' + this.dayNight.speed + ' · Q' + this.quality;
      }
    }
  }
}

(function boot() {
  const fail = (msg) => {
    const f = document.getElementById('fallback');
    if (f) { f.hidden = false; f.querySelector('p').textContent = msg; }
    if (window.console) console.error(msg);
  };
  if (!window.THREE) { fail('Three.js could not be loaded (CDN unreachable?).'); return; }
  try {
    window.__app = new App();
    window.__app.start();
  } catch (err) {
    fail('WebGL is unavailable or failed to start: ' + (err && err.message ? err.message : err));
    throw err;
  }
})();
