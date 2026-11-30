/* ==========================================================================
 * main.js — application bootstrap, HUD / keyboard wiring and the render loop.
 *
 * Frame order (everything is driven by one requestAnimationFrame + deltaTime):
 *   1. dt = min(frame time, 0.1 s)                       (tab-switch safe)
 *   2. advance simulation clocks   (DayNightCycle.advance, WeatherSystem.advance)
 *   3. WeatherSystem.update        -> blended season parameters (env.wp)
 *   4. DayNightCycle.update        -> sky, fog, lights, lamp level
 *   5. Island / landmarks / clouds / balloon animation
 *   6. WeatherSystem.updateParticles (object pools)
 *   7. camera rig, HUD (throttled), audio, render
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI;
  const U = LI && LI.Utils;

  class App {
    constructor(canvas) {
      this.canvas = canvas;
      const compactEmbed = Math.min(window.innerWidth, window.innerHeight * 1.6) < 520;

      // ---- renderer ------------------------------------------------------------
      const renderer = (this.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' }));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.maxDpr = Math.min(window.devicePixelRatio || 1, 2);
      this.dpr = this.maxDpr;
      canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); }, false);

      // ---- scene / camera ----------------------------------------------------------
      this.scene = new THREE.Scene();
      this.scene.fog = new THREE.FogExp2(0xbfe2ff, 0.02);
      this.camera = new THREE.PerspectiveCamera(50, 1.6, 1, 1000);

      // ---- world --------------------------------------------------------------------
      const rig = (this.rig = new LI.LampRig());
      const M = (this.M = LI.createMaterials(rig));
      const island = (this.island = new LI.Island(M, rig));
      this.scene.add(island.group);

      this.landmarks = [];
      const add = (lm, x, z, ry) => {
        lm.group.position.set(x, 0, z);
        if (ry) lm.group.rotation.y = ry;
        island.group.add(lm.group);
        this.landmarks.push(lm);
        return lm;
      };
      this.bigBen = add(new LI.BigBen(M, rig), 0, -1.2);
      add(new LI.Parliament(M, rig), 6.5, -1.2);
      const bx = 4.2;
      add(new LI.TowerBridge(M, rig), bx, island.riverZ(bx), Math.atan2(-island.riverSlope(bx), 1));
      add(new LI.LondonEye(M, rig), -6.2, 9.1);
      add(new LI.Bus(M, rig), 0, 2);
      add(new LI.Boat(M, rig, island), 0, 6);

      // street props
      [[-3.4, 0.5, 0.5], [-3.95, 0.0, 0.2], [-3.0, 1.05, 0.0]].forEach(function (p) {
        const b = LI.Props.phoneBox(M);
        b.position.set(p[0], 0, p[1]);
        b.rotation.y = p[2];
        island.group.add(b);
      });
      [[-10, 0.8], [-7, 0.8], [-4.8, 0.8], [3, 0.8], [8, 0.8], [11, 0.8], [-2.2, 10.2], [1.5, 10.0], [8.8, 9.2], [-10.5, 7.2]].forEach(function (p) {
        const l = LI.Props.lampPost(M);
        l.position.set(p[0], 0, p[1]);
        island.group.add(l);
      });

      // ---- systems --------------------------------------------------------------------
      this.weather = new LI.WeatherSystem(this.scene);
      this.daynight = new LI.DayNightCycle(this.scene, this.camera, rig);
      this.clouds = new LI.Clouds(this.scene);
      this.balloon = new LI.Balloon(this.scene);
      this.controls = new LI.CameraRig(this.camera, canvas);
      this.audio = new LI.AmbientAudio();

      // shared per-frame environment passed to every update()
      this.env = { dt: 0, t: 0, wp: this.weather.p, daylight: 1, night: 0, lamp: 0, islandY: 0 };

      // ---- HUD refs ------------------------------------------------------------------------
      const $ = function (s) { return document.querySelector(s); };
      this.ui = {
        root: $('#app'), season: $('#seasonLabel'), tod: $('#todLabel'), stats: $('#stats'), debug: $('#debug'),
        timeline: Array.prototype.slice.call(document.querySelectorAll('#timeline b')),
        seasonBtns: Array.prototype.slice.call(document.querySelectorAll('[data-season]')),
        btnTime: $('#btnTime'), btnPause: $('#btnPause'), btnSound: $('#btnSound'), btnDebug: $('#btnDebug'),
        fxWarm: $('.fx-warm'), fxCold: $('.fx-cold'), fxMist: $('.fx-mist'), hint: $('#hint')
      };
      this.debugOn = !compactEmbed;
      this._bindUI();

      this.t = 0;
      this.last = 0;
      this.fpsAcc = 0; this.fpsFrames = 0; this.fps = 60; this.lowFpsCount = 0;
      this.hudAcc = 1;
      this.hintTimer = 6;

      this.resize();
      window.addEventListener('resize', () => this.resize());
      if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(document.documentElement);
    }

    // ------------------------------------------------------------------ UI --
    _bindUI() {
      const ui = this.ui;
      ui.seasonBtns.forEach((b) => b.addEventListener('click', () => this.setSeason(+b.dataset.season)));
      ui.btnTime.addEventListener('click', () => this.nextTime());
      ui.btnPause.addEventListener('click', () => this.togglePause());
      ui.btnSound.addEventListener('click', () => this.toggleSound());
      ui.btnDebug.addEventListener('click', () => this.toggleDebug());
      window.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k >= '1' && k <= '4') this.setSeason(+k - 1);
        else if (k === 't' || k === 'n') this.nextTime();
        else if (k === ' ') { e.preventDefault(); this.togglePause(); }
        else if (k === 'm') this.toggleSound();
        else if (k === 'h' || k === 'd') this.toggleDebug();
      });
      ui.debug.hidden = !this.debugOn;
      ui.btnDebug.classList.toggle('on', this.debugOn);
    }

    setSeason(i) {
      this.weather.setSeason(i);
      this.hideHint();
    }
    nextTime() { this.daynight.skipTo(this.daynight.nextMilestone()); this.hideHint(); }
    togglePause() {
      const p = (this.daynight.paused = this.weather.paused = !this.daynight.paused);
      this.ui.btnPause.textContent = p ? '▶️' : '⏸️';
      this.ui.btnPause.classList.toggle('on', p);
    }
    toggleSound() {
      const on = this.audio.toggle();
      this.ui.btnSound.textContent = on ? '🔊' : '🔇';
      this.ui.btnSound.classList.toggle('on', on);
    }
    toggleDebug() {
      this.debugOn = !this.debugOn;
      this.ui.debug.hidden = !this.debugOn;
      this.ui.btnDebug.classList.toggle('on', this.debugOn);
    }
    hideHint() { this.hintTimer = Math.min(this.hintTimer, 0.01); }

    /** Throttled (5 Hz) HUD refresh – keeps DOM work out of the frame budget. */
    _updateHud() {
      const ui = this.ui, wx = this.weather, dn = this.daynight;
      const S = LI.WeatherSystem.SEASONS, dom = wx.dominant(), tod = dn.label();
      ui.season.textContent = S[dom].icon + ' ' + S[dom].name + ' ' + S[dom].zh;
      ui.tod.textContent = tod.icon + ' ' + dn.clock();
      ui.seasonBtns.forEach(function (b, i) { b.classList.toggle('on', i === dom); });
      for (let i = 0; i < 4; i++) ui.timeline[i].style.width = (U.clamp(wx.seasonPos - i, 0, 1) * 100).toFixed(1) + '%';
      const icons = { 0: '☀️', 0.25: '🌇', 0.5: '🌙', 0.75: '🌅' };
      ui.btnTime.textContent = icons[dn.nextMilestone()];
      const st = wx.stats;
      ui.stats.textContent = Math.round(this.fps) + ' fps · ' + (st.total > 999 ? (st.total / 1000).toFixed(1) + 'k' : st.total) + ' ✦';
      if (this.debugOn) {
        const info = this.renderer.info.render;
        ui.debug.textContent =
          'FPS ' + this.fps.toFixed(0) + '  (' + (1000 / Math.max(this.fps, 1)).toFixed(1) + ' ms)\n' +
          'Draw calls ' + info.calls + ' · Tris ' + info.triangles + '\n' +
          'Particles ' + st.total + '\n  🍁 ' + st.leaves + '  ❄ ' + st.snow + '  🌸 ' + st.petals + '\n' +
          'Phase ' + dn.phase.toFixed(2) + ' · Lamps ' + dn.lamp.toFixed(2) + '\n' +
          'Season ' + wx.seasonPos.toFixed(2) + ' · Q ' + wx.quality.toFixed(2);
      }
      // CSS atmosphere overlays (warm heat haze, cold vignette, soft mist)
      const w = wx.w, day = dn.daylight;
      ui.fxWarm.style.opacity = (w[1] * day * 0.85).toFixed(2);
      ui.fxCold.style.opacity = (w[3] * (0.45 + 0.4 * day)).toFixed(2);
      ui.fxMist.style.opacity = (w[0] * (0.25 + 0.5 * dn.morning) * (0.4 + 0.6 * day)).toFixed(2);
    }

    // -------------------------------------------------------------- resize --
    resize() {
      const w = Math.max(1, Math.floor(window.innerWidth)), h = Math.max(1, Math.floor(window.innerHeight));
      if (w === this._w && h === this._h && this.dpr === this._dpr) return;
      this._w = w; this._h = h; this._dpr = this.dpr;
      // very large canvases get a lower pixel ratio to protect the frame rate
      const dpr = w * h * this.dpr * this.dpr > 4.2e6 ? Math.max(1, Math.sqrt(4.2e6 / (w * h))) : this.dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.controls.setAspect(this.camera.aspect, this.camera.fov);
      this.weather.setViewport(h * dpr, this.camera.fov, h);
      this.daynight.sky.setPixelRatio(dpr);
    }

    // ---------------------------------------------------------------- loop --
    start() {
      const loop = (now) => {
        requestAnimationFrame(loop);
        if (!this.last) this.last = now;
        const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
        this.last = now;
        this.frame(dt);
      };
      requestAnimationFrame(loop);
    }

    frame(dt) {
      const env = this.env, wx = this.weather, dn = this.daynight;
      this.t += dt;
      const t = this.t;
      env.dt = dt; env.t = t;

      // 2-4. clocks, season blend, sky & lights
      dn.advance(dt);
      wx.advance(dt);
      wx.update(dt, t, env);
      dn.update(dt, t, wx.p);
      env.daylight = dn.daylight; env.night = dn.night; env.lamp = dn.lamp;

      // 5. world animation
      this.island.update(dt, t, env);
      env.islandY = this.island.group.position.y + 0.04;
      for (let i = 0; i < this.landmarks.length; i++) this.landmarks[i].update(dt, t, env);
      this.clouds.update(dt, t, wx.p.cloud);
      this.balloon.update(dt, t);

      // 6. weather particles
      wx.updateParticles(dt, t, env);

      // 7. camera, audio, HUD, render
      this.controls.update(dt);
      this.audio.update(dt, { dt: dt, daylight: dn.daylight, night: dn.night, lamp: dn.lamp, w: wx.w });
      this.renderer.render(this.scene, this.camera);

      // fps counter + simple adaptive quality (only ever steps down)
      this.fpsAcc += dt; this.fpsFrames++;
      if (this.fpsAcc >= 0.5) {
        this.fps = this.fpsFrames / this.fpsAcc;
        this.fpsAcc = 0; this.fpsFrames = 0;
        this.lowFpsCount = this.fps < 34 ? this.lowFpsCount + 1 : 0;
        if (this.lowFpsCount >= 6 && (wx.quality > 0.4 || this.dpr > 1)) {
          this.lowFpsCount = 0;
          wx.setQuality(Math.max(0.35, wx.quality * 0.7));
          if (this.dpr > 1) { this.dpr = Math.max(1, this.dpr - 0.5); this.resize(); }
        }
      }
      this.hudAcc += dt;
      if (this.hudAcc >= 0.2) { this.hudAcc = 0; this._updateHud(); }
      if (this.hintTimer > 0) {
        this.hintTimer -= dt;
        if (this.hintTimer <= 0 && this.ui.hint) this.ui.hint.classList.add('gone');
      }
    }
  }

  // ------------------------------------------------------------------ boot --
  function boot() {
    const fail = document.getElementById('fail');
    if (!window.THREE) {
      fail.hidden = false;
      fail.textContent = 'Three.js could not be loaded (CDN unreachable). Please check your connection and reload.';
      return;
    }
    try {
      const app = (window.app = new App(document.getElementById('scene')));
      document.getElementById('loading').classList.add('gone');
      app.start();
    } catch (err) {
      console.error(err);
      fail.hidden = false;
      fail.textContent = 'Could not start the 3D scene: ' + (err && err.message ? err.message : err);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
