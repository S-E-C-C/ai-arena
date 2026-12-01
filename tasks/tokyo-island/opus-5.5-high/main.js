/* =====================================================================
 * main.js — App bootstrap, render loop, adaptive quality, HUD & keys.
 *
 *   App
 *    ├─ DayNightCycle      (js/dayNightCycle.js)  time → lighting state
 *    ├─ SkyDome / CelestialBodies / CloudSystem / DistantScenery
 *    ├─ Island             (js/island.js)         floating landmass + decor
 *    │    ├─ TokyoTower    (js/tokyoTower.js)
 *    │    ├─ Torii, Pagoda, MountFuji  (js/landmarks.js, extend Landmark)
 *    │    └─ MapleLeafSystem (js/mapleLeafSystem.js)
 *    ├─ CameraRig          (js/cameraRig.js)      drag-to-orbit
 *    ├─ AmbientAudio       (js/ambientAudio.js)   Web Audio soundscape
 *    └─ Hud                (below)                buttons, clock, stats
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  const SPEEDS = [1, 2, 4, 8];

  const ICONS = {
    day: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#ffd34d"/><g stroke="#ffd34d" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g></svg>',
    dusk: '<svg viewBox="0 0 24 24"><path d="M5 16a7 7 0 0 1 14 0z" fill="#ff8a4a"/><g stroke="#ffb27a" stroke-width="2" stroke-linecap="round"><path d="M2 19.5h20M12 4.5V7M4.6 8.6l1.6 1.6M19.4 8.6l-1.6 1.6"/></g></svg>',
    night: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="#e9ecff"/><circle cx="17.5" cy="5.5" r="1.1" fill="#fff"/><circle cx="20.5" cy="9" r=".8" fill="#fff"/></svg>',
    dawn: '<svg viewBox="0 0 24 24"><path d="M5 17a7 7 0 0 1 14 0z" fill="#ffb08a"/><g stroke="#c9a6ff" stroke-width="2" stroke-linecap="round"><path d="M2 20h20M12 3v4M9.5 5.5L12 3l2.5 2.5"/></g></svg>',
  };
  const LABELS = { day: 'Day', dusk: 'Dusk', night: 'Night', dawn: 'Dawn' };

  /* ------------------------------------------------------------------ */
  /* HUD: DOM is written only when values actually change (cheap).       */
  /* ------------------------------------------------------------------ */
  class Hud {
    constructor(app) {
      this.app = app;
      const $ = (id) => document.getElementById(id);
      this.el = {
        icon: $('phaseIcon'), label: $('phaseLabel'), time: $('clockTime'), marker: $('cycleMarker'),
        pause: $('btnPause'), speed: $('btnSpeed'), rotate: $('btnRotate'), sound: $('btnSound'), info: $('btnInfo'),
        panel: $('panel'), hint: $('hint'),
        fps: $('sFps'), leaves: $('sLeaves'), landed: $('sLanded'), calls: $('sCalls'), tris: $('sTris'), pr: $('sPr'), cycle: $('sCycle'),
      };
      this.lastLabel = '';
      this.lastTime = '';
      this.lastMarker = -1;

      this.el.pause.addEventListener('click', () => app.togglePause());
      this.el.speed.addEventListener('click', () => app.cycleSpeed(1));
      this.el.rotate.addEventListener('click', () => app.toggleAutoRotate());
      this.el.sound.addEventListener('click', () => app.toggleSound());
      this.el.info.addEventListener('click', () => this.togglePanel());

      if (!app.audio.supported) this.el.sound.disabled = true;
      // Big screens open the debug panel by default; embeds keep it folded.
      if (window.innerWidth >= 1000 && window.innerHeight >= 650) this.togglePanel(true);
      this.hintTimer = setTimeout(() => this.hideHint(), 7000);
      this.syncButtons();
    }

    hideHint() {
      if (this.el.hint) this.el.hint.classList.add('gone');
    }

    togglePanel(force) {
      const open = force !== undefined ? force : this.el.panel.hidden;
      this.el.panel.hidden = !open;
      this.el.info.setAttribute('aria-pressed', String(open));
      this.el.info.setAttribute('aria-expanded', String(open));
    }

    syncButtons() {
      const a = this.app;
      this.el.pause.setAttribute('aria-pressed', String(a.cycle.paused));
      this.el.pause.classList.toggle('is-paused', a.cycle.paused);
      this.el.pause.setAttribute('aria-label', a.cycle.paused ? 'Resume day cycle' : 'Pause day cycle');
      this.el.speed.textContent = a.cycle.speed + '×';
      this.el.speed.setAttribute('aria-label', 'Cycle speed ' + a.cycle.speed + 'x');
      this.el.rotate.setAttribute('aria-pressed', String(a.rig.autoRotate));
      this.el.sound.setAttribute('aria-pressed', String(a.audio.enabled));
      this.el.sound.classList.toggle('is-on', a.audio.enabled);
    }

    update(state) {
      if (state.label !== this.lastLabel) {
        this.lastLabel = state.label;
        this.el.icon.innerHTML = ICONS[state.label];
        this.el.label.textContent = LABELS[state.label];
        document.body.dataset.phase = state.label;
      }
      const h = Math.floor(state.hours);
      const mm = Math.floor((state.hours - h) * 6) * 10; // 10-minute steps
      const ts = String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
      if (ts !== this.lastTime) {
        this.lastTime = ts;
        this.el.time.textContent = ts;
      }
      const mk = Math.round(state.phase * 400) / 4;
      if (mk !== this.lastMarker) {
        this.lastMarker = mk;
        this.el.marker.style.left = mk + '%';
      }
    }

    updateStats(s) {
      if (this.el.panel.hidden) return;
      this.el.fps.textContent = s.fps.toFixed(0);
      this.el.leaves.textContent = s.leaves + ' / ' + s.pool;
      this.el.landed.textContent = s.landed;
      this.el.calls.textContent = s.calls;
      this.el.tris.textContent = (s.tris / 1000).toFixed(1) + 'k';
      this.el.pr.textContent = s.pr.toFixed(2);
      this.el.cycle.textContent = (s.period / s.speed).toFixed(s.speed > 2 ? 2 : 1) + ' s' + (s.paused ? ' ⏸' : '');
    }
  }

  /* ------------------------------------------------------------------ */
  /* App                                                                  */
  /* ------------------------------------------------------------------ */
  class App {
    constructor(stage) {
      this.stage = stage;
      this.small = Math.min(window.innerWidth, window.innerHeight) < 500;
      this.elapsed = 0;
      this.last = performance.now();

      // --- renderer ---
      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.maxPR = Math.min(window.devicePixelRatio || 1, 2);
      this.pr = this.maxPR;
      renderer.setPixelRatio(this.pr);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.setAttribute('aria-label', 'Floating Tokyo island 3D scene — drag to rotate');
      renderer.domElement.tabIndex = 0;
      stage.appendChild(renderer.domElement);
      this.renderer = renderer;

      // --- scene & camera ---
      const scene = (this.scene = new THREE.Scene());
      scene.fog = new THREE.Fog(0xc9e7ff, 70, 330);
      this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 1200);

      // --- lights: hemisphere (sky/ground ambient) + one key light that is
      //     the sun by day and the moon by night (only one shadow map). ---
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x88aa66, 0.5);
      scene.add(this.hemi);
      const key = (this.keyLight = new THREE.DirectionalLight(0xffffff, 0.8));
      key.castShadow = true;
      const sm = this.small ? 1024 : 2048;
      key.shadow.mapSize.set(sm, sm);
      const sc = key.shadow.camera;
      sc.left = -15; sc.right = 15; sc.top = 15; sc.bottom = -15; sc.near = 1; sc.far = 110;
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.03;
      scene.add(key, key.target);

      // --- modules ---
      this.cycle = new TI.DayNightCycle(15);
      this.sky = new TI.SkyDome();
      scene.add(this.sky.mesh);
      this.celestial = new TI.CelestialBodies();
      scene.add(this.celestial.group);
      this.clouds = new TI.CloudSystem(this.small);
      scene.add(this.clouds.mesh);
      this.distant = new TI.DistantScenery();
      scene.add(this.distant.group);

      this.island = new TI.Island(this.small);
      scene.add(this.island.group);

      this.tower = new TI.TokyoTower();
      this.island.root.add(this.tower.group);

      this.torii = new TI.Torii();
      this.torii.group.position.set(0, 0, 6.6);
      this.pagoda = new TI.Pagoda();
      this.pagoda.group.position.set(5.4, 0, -3.2);
      this.pagoda.group.rotation.y = -0.55;
      this.fuji = new TI.MountFuji();
      this.fuji.group.position.set(-4.8, 0, -4.0);
      this.landmarks = [this.torii, this.pagoda, this.fuji];
      this.landmarks.forEach((l) => this.island.root.add(l.group));
      this.island.fuji = this.fuji; // ground query for landing leaves

      this.leaves = new TI.MapleLeafSystem({ maxCount: this.small ? 420 : 850, ground: this.island });
      this.island.root.add(this.leaves.mesh);

      this.rig = new TI.CameraRig(this.camera, renderer.domElement);
      this.audio = new TI.AmbientAudio();
      this.hud = new Hud(this);
      this.rig.onInteract = () => this.hud.hideHint();

      // --- adaptive quality bookkeeping ---
      this.perf = { frames: 0, acc: 0, fps: 60, low: 0, high: 0 };

      this._onResize = this._onResize.bind(this);
      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(this._onResize);
        this._ro.observe(stage);
      }
      window.addEventListener('resize', this._onResize);
      this._onResize();
      this._bindKeys();
      document.addEventListener('visibilitychange', () => { this.last = performance.now(); });

      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }

    /* ---------- controls ---------- */
    togglePause() {
      this.cycle.paused = !this.cycle.paused;
      this.hud.syncButtons();
    }
    setSpeed(s) {
      this.cycle.speed = s;
      this.hud.syncButtons();
    }
    cycleSpeed(dir) {
      const i = SPEEDS.indexOf(this.cycle.speed);
      this.setSpeed(SPEEDS[(i + dir + SPEEDS.length) % SPEEDS.length]);
    }
    toggleAutoRotate() {
      this.rig.autoRotate = !this.rig.autoRotate;
      this.hud.syncButtons();
    }
    toggleSound() {
      this.audio.toggle();
      this.hud.syncButtons();
    }

    _bindKeys() {
      window.addEventListener('keydown', (e) => {
        if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key;
        let handled = true;
        if (k === ' ') {
          if (e.target && e.target.tagName === 'BUTTON') return; // let buttons click
          this.togglePause();
        } else if (k >= '1' && k <= '4') this.setSpeed(SPEEDS[+k - 1]);
        else if (k === '+' || k === '=' || k === ']') this.cycleSpeed(1);
        else if (k === '-' || k === '_' || k === '[') this.cycleSpeed(-1);
        else if (k === 'n' || k === 'N') this.cycle.skipToNextPhase();
        else if (k === 'r' || k === 'R') this.toggleAutoRotate();
        else if (k === 'm' || k === 'M') this.toggleSound();
        else if (k === 'd' || k === 'D' || k === 'i' || k === 'I') this.hud.togglePanel();
        else if (k === 'ArrowLeft') this.rig.nudge(0.9);
        else if (k === 'ArrowRight') this.rig.nudge(-0.9);
        else handled = false;
        if (handled) {
          e.preventDefault();
          this.hud.hideHint();
        }
      });
    }

    /* ---------- sizing / quality ---------- */
    _onResize() {
      const w = Math.max(1, this.stage.clientWidth || window.innerWidth);
      const h = Math.max(1, this.stage.clientHeight || window.innerHeight);
      if (w === this._w && h === this._h) return;
      this._w = w; this._h = h;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.rig.fit(this.camera.aspect);
      this._syncPixelRatioUniforms();
    }

    _setPixelRatio(pr) {
      this.pr = pr;
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(this._w, this._h, false);
      this._syncPixelRatioUniforms();
    }

    _syncPixelRatioUniforms() {
      this.sky.setPixelRatio(this.pr);
      this.island.setPixelRatio(this.pr);
    }

    /**
     * Adaptive quality: sampled every 0.5 s. Sustained low FPS first lowers
     * the pixel ratio, then thins the leaf population; sustained headroom
     * restores leaves first, then resolution. Hysteresis (4 vs 12 samples)
     * prevents oscillation.
     */
    _adapt(fps) {
      const p = this.perf;
      if (fps < 42) { p.low++; p.high = 0; }
      else if (fps > 56) { p.high++; p.low = 0; }
      else { p.low = 0; p.high = 0; }

      if (p.low >= 4) {
        p.low = 0;
        if (this.pr > 1) this._setPixelRatio(Math.max(1, this.pr - 0.25));
        else if (this.leaves.active > this.leaves.max * 0.35) this.leaves.setActiveCount(this.leaves.active * 0.8);
        else if (this.pr > 0.75) this._setPixelRatio(0.75);
      } else if (p.high >= 12) {
        p.high = 0;
        if (this.leaves.active < this.leaves.max) this.leaves.setActiveCount(Math.min(this.leaves.max, this.leaves.active * 1.15 + 1));
        else if (this.pr < this.maxPR) this._setPixelRatio(Math.min(this.maxPR, this.pr + 0.25));
      }
    }

    /* ---------- frame ---------- */
    _loop(now) {
      requestAnimationFrame(this._loop);
      // deltaTime in seconds, clamped so a background tab / breakpoint
      // doesn't produce a giant simulation step.
      let dt = (now - this.last) / 1000;
      this.last = now;
      if (!(dt > 0)) dt = 0;
      dt = Math.min(dt, 0.1);
      this.elapsed += dt;
      const t = this.elapsed;

      const state = this.cycle.update(dt);
      this._applyLighting(state, t);

      this.island.update(dt, t);
      this.leaves.update(dt, t);
      this.clouds.update(dt, t, state);
      this.rig.update(dt);
      this.sky.update(state, this.camera, t);
      this.celestial.update(state, this.camera);
      this.audio.update(dt, state, this.cycle.speed);
      this.hud.update(state);

      this.renderer.render(this.scene, this.camera);

      // FPS / stats
      const p = this.perf;
      p.frames++;
      p.acc += dt;
      if (p.acc >= 0.5) {
        p.fps = p.frames / p.acc;
        p.frames = 0;
        p.acc = 0;
        if (!document.hidden) this._adapt(p.fps);
        const info = this.renderer.info.render;
        this.hud.updateStats({
          fps: p.fps, leaves: this.leaves.active, pool: this.leaves.max, landed: this.leaves.landed,
          calls: info.calls, tris: info.triangles, pr: this.pr,
          period: this.cycle.period, speed: this.cycle.speed, paused: this.cycle.paused,
        });
      }
    }

    /**
     * Push the DayNightCycle state into Three.js objects. The key light is
     * the sun while it is above the moon, otherwise the moon: the swap
     * happens at the horizon where both intensities are ~0, so it's invisible.
     */
    _applyLighting(s, t) {
      this.scene.fog.color.copy(s.fog);
      this.hemi.color.copy(s.hemiSky);
      this.hemi.groundColor.copy(s.hemiGround);
      this.hemi.intensity = s.hemiIntensity;

      const useSun = s.sunElevation >= s.moonElevation;
      const key = this.keyLight;
      key.position.copy(useSun ? s.sunDir : s.moonDir).multiplyScalar(45);
      key.color.copy(useSun ? s.sunColor : s.moonColor);
      key.intensity = useSun ? s.sunIntensity : s.moonIntensity;

      const lv = s.lightLevel;
      this.tower.setLightLevel(lv, t);
      for (const l of this.landmarks) l.setLightLevel(lv, t);
      this.island.setLightLevel(lv, s);
    }
  }

  /* ---------- boot ---------- */
  function fail(msg) {
    const f = document.getElementById('fallback');
    if (f) {
      f.hidden = false;
      if (msg) f.querySelector('small').textContent = msg;
    }
  }

  function boot() {
    if (!window.THREE) {
      fail('Three.js failed to load from the CDN (check your network).');
      return;
    }
    try {
      TI.app = new App(document.getElementById('stage'));
    } catch (err) {
      console.error(err);
      fail(String(err && err.message ? err.message : err));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.TI);
