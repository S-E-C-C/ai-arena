/* =============================================================================
 * main.js — 應用程式進入點（App）
 *   - 組裝所有模組（日夜、島嶼、地標、天氣、相機、音效、HUD）
 *   - 渲染迴圈：requestAnimationFrame + deltaTime（dt 限制在 0.1 秒以內）
 *   - 模擬時間 simTime 與真實時間分離：暫停只凍結模擬，相機仍可旋轉
 *   - 響應式：ResizeObserver 追蹤容器大小，相機距離依長寬比自動計算
 *   - 效能守門：畫面不可見時停止工作；幀時間過長時自動降低像素比
 * 載入順序（index.html）：three.min.js → core → daynight → island → landmarks
 *                          → weather → camera → audio → ui → main
 * ========================================================================== */
'use strict';

class App {
  constructor(canvas, stage, doc) {
    this.canvas = canvas;
    this.stage = stage;
    this.doc = doc;
    this.paused = false;
    this.simTime = 0;
    this._visible = true;
    this._running = true;
    this._last = performance.now();
    this._fps = 60;
    this._frameMs = 16.7;
    this._frameAcc = 0;
    this._frameCount = 0;
    this._adaptClock = 0;
    this._hudClock = 0;
    this._firstFrame = true;
    this._frame = this._frame.bind(this);

    // ---- 渲染器（WebGLRenderer）
    this.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0xbfe8ff, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this._pixelRatioCap = Math.min(window.devicePixelRatio || 1, CONFIG.MAX_PIXEL_RATIO);
    this._pixelRatio = this._pixelRatioCap;

    // ---- 場景與相機
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xbfe8ff, 20, 100);
    this.camera = new THREE.PerspectiveCamera(CONFIG.CAMERA_FOV, 1.6, 0.5, 1200);

    // ---- 共用材質與程序化貼圖（不需要任何圖片檔）
    this.mats = new MaterialFactory();
    const textures = {
      sun: TextureFactory.radial(128, [
        [0, 'rgba(255,255,245,1)'], [0.18, 'rgba(255,246,205,1)'], [0.32, 'rgba(255,196,110,0.55)'],
        [0.55, 'rgba(255,160,70,0.16)'], [1, 'rgba(255,160,70,0)']]),
      moon: TextureFactory.radial(128, [
        [0, 'rgba(255,255,255,1)'], [0.34, 'rgba(240,244,255,1)'], [0.40, 'rgba(220,230,255,0.45)'],
        [0.6, 'rgba(200,215,255,0.12)'], [1, 'rgba(200,215,255,0)']]),
      glow: TextureFactory.radial(64, [
        [0, 'rgba(255,250,170,1)'], [0.25, 'rgba(255,240,120,0.8)'], [1, 'rgba(255,220,80,0)']]),
      mist: TextureFactory.radial(128, [
        [0, 'rgba(255,255,255,0.9)'], [0.5, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]),
      snow: TextureFactory.radial(64, [
        [0, 'rgba(255,255,255,1)'], [0.45, 'rgba(255,255,255,0.9)'], [0.7, 'rgba(255,255,255,0.25)'], [1, 'rgba(255,255,255,0)']]),
      maple: TextureFactory.maple(128),
      petal: TextureFactory.petal(128),
    };

    // ---- 模組
    this.dayNight = new DayNightCycle(this.scene, textures, this.mats);
    this.island = new Island(this.scene, this.mats);
    this.bigBen = new BigBen(this.island, this.mats);
    this.eye = new LondonEye(this.island, this.mats);
    this.bridge = new TowerBridge(this.island, this.mats);
    new CityLandmarks(this.island, this.mats);
    this.landmarks = [this.bigBen, this.eye, this.bridge];
    this.weather = new WeatherSystem(this.scene, this.mats, textures);
    this.orbit = new OrbitController(this.camera, canvas);
    this.audio = new AmbientAudio();
    this.hud = new Hud(doc, {
      setSeason: (i) => this.weather.jumpTo(i),
      togglePause: () => { this.paused = !this.paused; },
      toggleNight: () => this.dayNight.seekTo(this.dayNight.isNight ? 0.25 : 0.75),
      toggleSound: () => { this.audio.toggle(); },
      toggleRotate: () => { this.orbit.autoRotate = !this.orbit.autoRotate; },
      resetView: () => this.orbit.reset(),
    });

    // ---- 尺寸、可見性
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this._resize()).observe(this.stage);
    } else {
      window.addEventListener('resize', () => this._resize());
    }
    if (typeof IntersectionObserver !== 'undefined') {
      new IntersectionObserver((entries) => {
        this._visible = entries.some((en) => en.isIntersecting);
      }).observe(canvas);
    }
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this._running = false;
      this.showError('WebGL 畫面遺失（context lost）。請重新整理頁面。');
    });
    this._resize();
    requestAnimationFrame(this._frame);
  }

  /** 依容器長寬比計算相機距離：垂直與水平都要涵蓋島，取較遠者 */
  _fitDistance(aspect) {
    const tanV = Math.tan(MathUtil.degToRad(CONFIG.CAMERA_FOV / 2));
    const byHeight = CONFIG.FRAME_HALF_HEIGHT / tanV;
    const byWidth = CONFIG.FRAME_HALF_WIDTH / (aspect * tanV);
    return Math.max(byHeight, byWidth);
  }

  _resize() {
    const w = Math.max(1, this.stage.clientWidth);
    const h = Math.max(1, this.stage.clientHeight);
    this._w = w;
    this._h = h;
    this.camera.aspect = w / h;
    this.orbit.setBaseDistance(this._fitDistance(w / h));
    this.camera.updateProjectionMatrix();
    this._applySize();
  }

  _applySize() {
    this.renderer.setPixelRatio(this._pixelRatio);
    this.renderer.setSize(this._w, this._h, false); // false：不改 canvas 的 CSS 大小（由 CSS 決定）
  }

  /** 單幀的模擬更新（dt 為真實時間；模擬時間會受暫停影響） */
  _update(dt) {
    const simDt = this.paused ? 0 : dt;
    this.simTime += simDt;

    this.dayNight.update(simDt, dt);      // 快轉（seek）使用真實時間，暫停時也能跳時段
    const dn = this.dayNight.state;
    this.weather.update(simDt, dn.nightFactor);
    const env = this.weather.env;

    this.island.update(this.simTime);
    this.island.applyEnvironment(env);
    this.sky.updateClouds(simDt, this.simTime);
    this.dayNight.apply(env, this.sky.cloudMat);

    this.mats.setLampLevel(dn.lampLevel);
    for (const lm of this.landmarks) {
      lm.update(simDt, this.simTime, this.dayNight.hours);
      lm.setLampLevel(dn.lampLevel);
    }

    const ev = this.dayNight.takeEvent();
    if (ev) this.audio.onEvent(ev);
    this.audio.update(env, dn.nightFactor);

    this.orbit.update(dt);
  }

  get sky() { return this.dayNight.sky; }

  _frame(now) {
    if (!this._running) return;
    requestAnimationFrame(this._frame);
    const dt = MathUtil.clamp((now - this._last) / 1000, 0, 0.1);
    this._last = now;
    if (!this._visible) return;           // 嵌入的 iframe 不在視窗內時，完全不做工作

    this._update(dt);
    this.renderer.render(this.scene, this.camera);
    this._trackPerf(dt);
    this._adaptQuality(dt);
    this._updateHud(dt);
    if (this._firstFrame) {
      this._firstFrame = false;
      const loader = this.doc.getElementById('loader');
      if (loader) loader.classList.add('hidden');
    }
  }

  _trackPerf(dt) {
    this._fps = MathUtil.lerp(this._fps, 1 / Math.max(dt, 1e-3), 0.05);
    this._frameMs = MathUtil.lerp(this._frameMs, dt * 1000, 0.05);
    this._frameAcc += dt;
    this._frameCount++;
  }

  /** 每 3 秒檢查一次平均幀間隔：太慢就降低像素比，夠快就逐步恢復 */
  _adaptQuality(dt) {
    this._adaptClock += dt;
    if (this._adaptClock < 3) return;
    const avg = this._frameAcc / Math.max(1, this._frameCount);
    this._adaptClock = 0;
    this._frameAcc = 0;
    this._frameCount = 0;
    let pr = this._pixelRatio;
    if (avg > 0.03 && pr > CONFIG.MIN_PIXEL_RATIO + 1e-3) {
      pr = Math.max(CONFIG.MIN_PIXEL_RATIO, pr - 0.25);
    } else if (avg < 0.0175 && pr < this._pixelRatioCap - 1e-3) {
      pr = Math.min(this._pixelRatioCap, pr + 0.25);
    }
    if (pr !== this._pixelRatio) {
      this._pixelRatio = pr;
      this._applySize();
    }
  }

  _updateHud(dt) {
    const w = this.weather;
    const dn = this.dayNight;
    this.hud.refresh({
      seasonIndex: w.season.index,
      phase: dn.phase,
      paused: this.paused,
      isNight: dn.isNight,
      soundOn: this.audio.enabled,
    });
    if (this.hud.infoVisible) {
      this._hudClock -= dt;
      if (this._hudClock <= 0) {
        this._hudClock = 0.25;
        const info = this.renderer.info.render;
        this.hud.updateInfo(0.25, {
          fps: this._fps,
          frameMs: this._frameMs,
          calls: info.calls,
          tris: info.triangles,
          particles: w.particleCount,
          leaves: w.leaves.count,
          snow: w.snow.count,
          petals: w.petals.count,
          seasonIndex: w.season.index,
          seasonProgress: w.season.progress,
          phase: dn.phase,
          lampLevel: dn.state.lampLevel,
          azimuthDeg: MathUtil.mod(this.orbit.azimuth * 180 / Math.PI, 360),
          pixelRatio: this._pixelRatio,
        });
      }
    }
  }

  showError(message) {
    const loader = this.doc.getElementById('loader');
    if (!loader) return;
    loader.classList.remove('hidden');
    loader.classList.add('error');
    const msg = loader.querySelector('.loader-text');
    if (msg) msg.textContent = message;
  }
}

/* ---------------------------------------------------------------- 啟動 */
(function boot() {
  const doc = document;
  const canvas = doc.getElementById('scene');
  const stage = doc.getElementById('stage');
  const fail = (message) => {
    const loader = doc.getElementById('loader');
    if (!loader) return;
    loader.classList.remove('hidden');
    loader.classList.add('error');
    const msg = loader.querySelector('.loader-text');
    if (msg) msg.textContent = message;
  };
  if (typeof THREE === 'undefined') {
    fail('無法載入 Three.js（CDN 連線失敗）。請檢查網路後重新整理。');
    return;
  }
  try {
    window.londonIsland = new App(canvas, stage, doc);
  } catch (err) {
    console.error(err);
    fail('無法啟動 3D 場景：' + (err && err.message ? err.message : String(err)));
  }
})();
