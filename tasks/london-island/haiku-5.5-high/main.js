/* main.js
 * Application entry point: renderer, scene graph, camera controller, HUD and main loop.
 * Load order (index.html): three.min.js -> utils.js -> weather.js -> world.js ->
 * environment.js -> audio.js -> main.js
 */

const PITCH_MIN = 0.08;   // camera elevation limits (radians)
const PITCH_MAX = 1.05;

/* ------------------------------------------------------------------ */
/* Camera controller                                                   */
/* ------------------------------------------------------------------ */
/**
 * Orbit camera around the island, driven by pointer events (mouse, touch, pen):
 *  - Horizontal drag  -> yaw (orbit left/right). This is the required interaction.
 *  - Vertical drag    -> pitch (camera elevation, clamped).
 *  - Release          -> yaw keeps drifting briefly (inertia), then eases out.
 *  - Wheel / pinch    -> zoom (scales the fitted distance).
 *  - Idle > 4 s       -> slow auto-orbit so the scene never looks static.
 * Yaw/pitch/zoom are stored as "current" and "target" values and eased each frame,
 * which keeps motion smooth even when pointer events arrive unevenly.
 */
class OrbitController {
  constructor(canvas) {
    this.canvas = canvas;
    this.target = new THREE.Vector3(0, 2.5, 0);     // point the camera looks at
    this.yaw = this.yawTarget = 0.6;
    this.pitch = this.pitchTarget = 0.3;
    this.zoom = this.zoomTarget = 1;
    this.baseDistance = 42;                          // replaced by fit() on resize
    this.inertia = 0;                                // yaw velocity carried after release (rad/s)
    this.idle = 0;                                   // seconds since last interaction
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;

    canvas.addEventListener('pointerdown', (e) => this._down(e));
    canvas.addEventListener('pointermove', (e) => this._move(e));
    canvas.addEventListener('pointerup', (e) => this._up(e));
    canvas.addEventListener('pointercancel', (e) => this._up(e));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomTarget = clamp(this.zoomTarget * (1 + e.deltaY * 0.0015), 0.55, 1.5);
      this.idle = 0;
    }, { passive: false });
  }

  _down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.dragging = true;
    this.inertia = 0;
    this.idle = 0;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.canvas.setPointerCapture(e.pointerId);    // keep receiving moves outside the canvas
    this.canvas.classList.add('dragging');
  }

  _move(e) {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.yawTarget -= dx * 0.009;
    this.pitchTarget = clamp(this.pitchTarget + dy * 0.004, PITCH_MIN, PITCH_MAX);
    // Remember the last drag speed so a flick keeps spinning after release.
    this.inertia = clamp(-dx * 0.54, -4, 4);
  }

  _up(e) {
    if (!this.dragging) return;
    this.dragging = false;
    this.idle = 0;
    this.canvas.classList.remove('dragging');
    if (this.canvas.hasPointerCapture && this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId);
    }
  }

  /** Keyboard nudge (arrow keys). */
  nudge(dYaw, dPitch) {
    this.yawTarget += dYaw;
    this.pitchTarget = clamp(this.pitchTarget + dPitch, PITCH_MIN, PITCH_MAX);
    this.idle = 0;
  }

  /**
   * Choose the orbit radius so the island fits the viewport at any aspect ratio.
   * Vertical fit covers rock + tower height; horizontal fit covers the island's width.
   * The 26-unit floor keeps very tall (portrait) viewports from zooming too far in.
   */
  fit(aspect, fovDeg) {
    const halfV = THREE.MathUtils.degToRad(fovDeg) / 2;
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    const distH = 19 / Math.tan(halfH);
    const distV = 16 / Math.tan(halfV);
    this.baseDistance = Math.max(26, distH, distV);
  }

  update(dt) {
    if (!this.dragging) {
      this.yawTarget += this.inertia * dt;
      this.inertia *= Math.exp(-4 * dt);
      this.idle += dt;
      if (this.idle > 4) this.yawTarget += dt * 0.05;   // slow auto-orbit when idle
    }
    const k = 1 - Math.exp(-dt * 8);                     // frame-rate independent easing
    this.yaw += (this.yawTarget - this.yaw) * k;
    this.pitch += (this.pitchTarget - this.pitch) * k;
    this.zoom += (this.zoomTarget - this.zoom) * k;
  }

  /** Place the camera on a sphere around `target` and look at it. */
  apply(camera) {
    const d = this.baseDistance * this.zoom;
    const cp = Math.cos(this.pitch);
    camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * d,
      this.target.y + Math.sin(this.pitch) * d,
      this.target.z + Math.cos(this.yaw) * cp * d
    );
    camera.lookAt(this.target);
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
function phaseLabel(p) {
  if (p < 0.2) return 'Day';
  if (p < 0.3) return 'Dusk';
  if (p < 0.7) return 'Night';
  if (p < 0.8) return 'Dawn';
  return 'Day';
}

/* ------------------------------------------------------------------ */
/* Application                                                         */
/* ------------------------------------------------------------------ */
class LondonIslandApp {
  constructor(canvas, ui) {
    this.canvas = canvas;
    this.ui = ui;

    this.renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    // Cap the pixel ratio: retina screens gain little for cartoon shading and cost a lot.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 800);

    this.environment = new Environment(this.scene);
    this.dayNight = new DayNightCycle();
    this.climate = new Climate();
    this.world = new World(this.scene);
    this.weather = new WeatherSystem(this.scene);
    this.audio = new AmbientSound();
    this.orbit = new OrbitController(canvas);

    this.paused = false;
    this.simTime = 0;

    this.fps = 0;
    this.contextLost = false;
    this._fpsFrames = 0;
    this._fpsTime = performance.now();
    this._lastHud = 0;
    this._lastTime = performance.now();

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    }, false);
    canvas.addEventListener('webglcontextrestored', () => window.location.reload(), false);

    this._bindUI();
    this._bindKeyboard();
    this._bindResize();
    this.resize();

    this._onFrame = this._onFrame.bind(this);
    requestAnimationFrame(this._onFrame);
  }

  /* ---------- sizing ---------- */

  _bindResize() {
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => this.resize()).observe(this.canvas);
    }
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setSize(w, h, false);      // CSS size stays 100%
    this.camera.aspect = w / h;
    this.orbit.fit(this.camera.aspect, this.camera.fov);
    // Small embeds get larger particles so they stay readable.
    this.weather.setSizeMul(h < 300 ? 1.8 : h < 540 ? 1.3 : 1);
    // Shift the view up by half the HUD bar height, so the island is not covered by the controls.
    const reserve = this.ui.controls ? this.ui.controls.offsetHeight + 12 : 0;
    const shift = Math.min(reserve, h * 0.3) / 2;
    this.camera.setViewOffset(w, h, 0, shift, w, h);
    this.camera.updateProjectionMatrix();
  }

  /* ---------- user actions ---------- */

  setSeason(index) {
    this.paused = false;
    this.climate.jumpTo(index);
  }

  togglePause() {
    this.paused = !this.paused;
  }

  toggleNight() {
    this.paused = false;
    const goingToDay = this.dayNight.state.nightness > 0.5;
    this.dayNight.skipTo(goingToDay ? 0.0 : 0.5);
  }

  toggleSound() {
    const on = this.audio.toggle();
    this.ui.sound.disabled = !this.audio.supported;
    return on;
  }

  toggleDebug() {
    this.ui.debug.classList.toggle('hidden');
  }

  /* ---------- input ---------- */

  _bindUI() {
    const ui = this.ui;
    ui.seasonButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.setSeason(Number(btn.dataset.season)));
    });
    ui.pause.addEventListener('click', () => this.togglePause());
    ui.sound.addEventListener('click', () => this.toggleSound());
    ui.debugBtn.addEventListener('click', () => this.toggleDebug());
    if (!this.audio.supported) ui.sound.disabled = true;
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Focused HUD buttons already handle Space/Enter through their own click handler.
      if (e.target && e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
      switch (e.key) {
        case '1': case '2': case '3': case '4':
          this.setSeason(Number(e.key) - 1);
          break;
        case ' ':
          this.togglePause();
          break;
        case 'n': case 'N':
          this.toggleNight();
          break;
        case 'm': case 'M':
          this.toggleSound();
          break;
        case 'd': case 'D':
          this.toggleDebug();
          break;
        case 'ArrowLeft':  this.orbit.nudge(-0.12, 0); break;
        case 'ArrowRight': this.orbit.nudge(0.12, 0); break;
        case 'ArrowUp':    this.orbit.nudge(0, 0.06); break;
        case 'ArrowDown':  this.orbit.nudge(0, -0.06); break;
        default:
          return;
      }
      e.preventDefault();
    });
  }

  /* ---------- main loop ---------- */

  _onFrame(now) {
    requestAnimationFrame(this._onFrame);
    if (this.contextLost) return;

    const frameStart = performance.now();
    // Real delta, clamped so a background tab or a hitch cannot make the simulation jump.
    const dt = clamp((now - this._lastTime) / 1000, 0, 0.05);
    this._lastTime = now;
    const sdt = this.paused ? 0 : dt;     // simulation delta (frozen while paused)
    this.simTime += sdt;

    // 1. Clocks: season timeline and day/night cycle.
    this.climate.update(sdt);
    this.dayNight.update(sdt);

    // 2. Environment: sky, fog, lights, season palette, lamp level.
    this.environment.apply(this.dayNight, this.climate, sdt);
    this.world.applySeason(this.climate.palette);
    this.world.setLamp(this.dayNight.state.lamp);
    this.world.setCloudTint(this.dayNight.state.horizon);

    // 3. Objects and particles.
    this.world.update(sdt, this.simTime);
    this.weather.update(sdt, this.simTime, this.climate.palette);
    this.audio.update(sdt, this.simTime, this.climate, this.dayNight.state.nightness);

    // 4. Camera. Uses real dt, so dragging stays responsive while the sim is paused.
    this.orbit.update(dt);
    this.orbit.apply(this.camera);

    // 5. Render.
    this.renderer.render(this.scene, this.camera);

    // 6. Stats and HUD (throttled, so DOM writes stay cheap).
    this._updateStats(now, performance.now() - frameStart);
  }

  _updateStats(now, cpuMs) {
    this._fpsFrames++;
    if (now - this._fpsTime >= 500) {
      this.fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsTime));
      this._fpsFrames = 0;
      this._fpsTime = now;
    }
    if (now - this._lastHud >= 250) {
      this._lastHud = now;
      this._refreshHud(cpuMs);
    }
  }

  _refreshHud(cpuMs) {
    const ui = this.ui;
    const idx = this.climate.index;
    ui.status.textContent = `${SEASON_NAMES[idx]} · ${phaseLabel(this.dayNight.phase)}`;
    ui.seasonButtons.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.season) === idx);
    });
    ui.pause.textContent = this.paused ? '▶' : '⏸';
    ui.pause.classList.toggle('active', this.paused);
    ui.sound.classList.toggle('active', this.audio.enabled);

    if (!ui.debug.classList.contains('hidden')) {
      const info = this.renderer.info.render;
      ui.debug.textContent =
        `FPS ${this.fps}   CPU ${cpuMs.toFixed(2)} ms\n` +
        `Draw calls ${info.calls}   Triangles ${info.triangles}\n` +
        `Leaves ${this.weather.leafPool.count}/${this.weather.leafPool.capacity}  ` +
        `Snow ${this.weather.snowPool.count}/${this.weather.snowPool.capacity}\n` +
        `Season ${SEASON_NAMES[idx]} (blend ${Math.round(this.climate.blend * 100)}%)\n` +
        `Day phase ${Math.round(this.dayNight.phase * 100)}%  Lamps ${Math.round(this.dayNight.state.lamp * 100)}%`;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Bootstrap                                                           */
/* ------------------------------------------------------------------ */
(function bootstrap() {
  const canvas = document.getElementById('scene');
  const errorBox = document.getElementById('error');
  const showError = (msg) => {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
  };

  if (typeof THREE === 'undefined') {
    showError('Three.js could not be loaded. Check the network connection to unpkg.com.');
    return;
  }

  const ui = {
    controls: document.getElementById('hud-controls'),
    status: document.getElementById('status'),
    seasonButtons: Array.from(document.querySelectorAll('[data-season]')),
    pause: document.getElementById('btn-pause'),
    sound: document.getElementById('btn-sound'),
    debugBtn: document.getElementById('btn-debug'),
    debug: document.getElementById('debug'),
  };

  try {
    window.londonIsland = new LondonIslandApp(canvas, ui);
  } catch (err) {
    console.error(err);
    showError('Could not start WebGL: ' + (err && err.message ? err.message : err));
  }
})();
