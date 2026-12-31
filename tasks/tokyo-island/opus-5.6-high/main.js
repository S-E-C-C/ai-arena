'use strict';
/* ==========================================================================
 * main.js — 組裝場景、主迴圈、HUD、畫質自適應
 * ======================================================================== */

/** 依視窗大小決定初始負載；小卡片不需要桌面等級的粒子與陰影 */
function chooseQuality() {
  const small = Math.min(window.innerWidth, window.innerHeight * 1.6) < 560;
  return small
    ? { leaves: 460, cover: 420, shadowSize: 1024, denseClouds: false, maxPixelRatio: 2 }
    : { leaves: 1100, cover: 900, shadowSize: 2048, denseClouds: true, maxPixelRatio: 2 };
}

/**
 * 畫質自適應：每 1.5 秒統計一次平均 FPS，連續兩次低於門檻才降一級。
 * 只降不升，避免在臨界值來回切換造成閃動。
 */
class QualityGovernor {
  constructor(app) {
    this.app = app;
    this.level = 0;
    this.time = 0;
    this.frames = 0;
    this.strikes = 0;
    this.fps = 60;
    this.warmup = 3; // 忽略載入與 shader 編譯期
  }

  update(dt) {
    this.time += dt;
    this.frames++;
    if (this.time < (this.warmup > 0 ? 1 : 1.5)) return;
    this.fps = this.frames / this.time;
    this.time = this.frames = 0;
    if (this.warmup-- > 0) return;
    this.warmup = 0;
    this.strikes = this.fps < 38 ? this.strikes + 1 : 0;
    if (this.strikes >= 2 && this.level < 3) {
      this.level++;
      this.strikes = 0;
      this.app.applyQualityLevel(this.level);
    }
  }
}

class App {
  constructor(canvas) {
    this.canvas = canvas;
    this.embedded = window.self !== window.top;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.quality = chooseQuality();
    this.pixelRatioScale = 1;
    this.time = 0;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    if ('outputColorSpace' in this.renderer) this.renderer.outputColorSpace = 'srgb';
    else this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1.6, 1, 520);
    this.rig = new OrbitRig(this.camera, canvas, {
      embedded: this.embedded,
      autoRotate: !this.reducedMotion,
    });

    this._buildWorld();
    this.sound = new AmbientSound();
    this.governor = new QualityGovernor(this);
    this.hud = new Hud(this);

    this.resize();
    if ('ResizeObserver' in window) new ResizeObserver(() => this.resize()).observe(document.documentElement);
    else window.addEventListener('resize', () => this.resize());

    // 分頁隱藏後 rAF 會停止；回來時重設時間基準，避免出現巨大的 deltaTime
    document.addEventListener('visibilitychange', () => { this.lastFrame = null; });
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());

    this._frame = this._frame.bind(this);
    requestAnimationFrame(this._frame);
  }

  _buildWorld() {
    const shared = (this.shared = new SharedUniforms());
    const materials = new ToonMaterials(shared);
    const glow = new GlowField(shared);
    const q = this.quality;

    this.day = new DayNightCycle(this.scene, shared, { shadowSize: q.shadowSize });

    // --- 天空與遠景（不隨小島浮動）
    this.sky = new SkyDome(shared, this.day);
    this.bodies = new CelestialBodies(shared, this.day);
    this.clouds = new CloudSystem(shared, this.day, { dense: q.denseClouds });
    this.cranes = new PaperCranes(shared, this.day);
    this.scene.add(
      this.sky.mesh, this.bodies.group, new MountainRange(shared, this.day).mesh,
      this.clouds.group, this.cranes.mesh
    );

    // --- 浮空島：景點、樹、燈、落葉都是它的子節點，一起浮動
    this.island = new Island(materials, shared);
    this.lampLights = new LampLights(shared);
    this.tower = new TokyoTower(materials, glow, this.lampLights);
    this.landmarks = createLandmarks(materials, glow, this.lampLights);
    const grove = new Grove(materials);
    grove.populate();
    this.leaves = new MapleLeafSystem(materials, q.leaves, grove.canopies);

    // 螢火蟲與天燈
    const rng = makeRng(31);
    for (let i = 0; i < 46; i++) {
      const a = rng() * TAU, r = rng.range(5, 13.5);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      glow.add(x, Math.max(Terrain.height(x, z), 0) + rng.range(0.5, 2.4), z, 0.34, 0xd8ff7a, LAMP.SKY, { motion: 1, strength: 1.2 });
    }
    for (let i = 0; i < 20; i++) {
      const a = rng() * TAU, r = rng.range(7, 22);
      glow.add(Math.cos(a) * r, rng.range(-3, 3), Math.sin(a) * r, rng.range(1.0, 1.5), 0xff9c40, LAMP.SKY, { motion: 2 });
    }

    this.island.group.add(
      this.tower.group,
      ...this.landmarks.map((l) => l.group),
      grove.build(),
      MapleLeafSystem.groundCover(materials, grove.canopies, q.cover),
      this.leaves.mesh,
      this.lampLights.group,
      glow.build()
    );
    this.scene.add(this.island.group);

    this.islets = new Islets(materials);
    this.scene.add(this.islets.group);
  }

  resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio) * this.pixelRatioScale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rig.fit(this.camera.aspect);
    this.shared.uResolution.value.set(w * ratio, h * ratio);
    // 描邊寬度隨畫面高度縮放：大螢幕約 1.8px，200px 高的卡片約 0.65px
    this.shared.uInkWidth.value = clamp(h * 0.0021, 0.65, 1.9) * ratio;
  }

  /** 1：降解析度 → 2：再降並減少陰影更新 → 3：關閉落葉投影 */
  applyQualityLevel(level) {
    this.pixelRatioScale = [1, 0.75, 0.6, 0.5][level];
    if (level >= 2) this.shadowInterval = 3;
    if (level >= 3) this.leaves.mesh.castShadow = false;
    this.resize();
  }

  _frame(now) {
    requestAnimationFrame(this._frame);
    if (this.lastFrame == null) this.lastFrame = now;
    const rawDelta = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    // 日夜循環使用真實時間（低 FPS 也維持 15 秒一輪）；物理模擬則限制單步長度以保持穩定
    const deltaTime = Math.min(rawDelta, 0.05);
    this.update(rawDelta, deltaTime);

    // 低階模式每 3 幀才更新一次陰影貼圖
    if (this.shadowInterval) {
      this.frameIndex = (this.frameIndex || 0) + 1;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = this.frameIndex % this.shadowInterval === 0;
    }
    this.renderer.render(this.scene, this.camera);
    this.governor.update(rawDelta);
  }

  update(rawDelta, deltaTime) {
    this.time += deltaTime;
    this.shared.uTime.value = this.time;

    this.day.update(this.hud.scrubbing ? 0 : Math.min(rawDelta, 1));
    this.rig.update(deltaTime);
    this.sky.update();
    this.bodies.update(this.camera);
    this.clouds.update(deltaTime);
    this.cranes.update(this.time);
    this.island.update(this.time);
    this.island.water.update(this.day);
    this.islets.update(this.time);
    this.lampLights.update(this.time);
    this.leaves.update(deltaTime);
    this.sound.update(this.day);
    this.hud.update(rawDelta);
  }
}

/* --------------------------------------------------------------------------
 * Hud — 控制列、時間軸、鍵盤快捷鍵、除錯資訊
 * ------------------------------------------------------------------------ */
class Hud {
  constructor(app) {
    this.app = app;
    const $ = (id) => document.getElementById(id);
    this.el = {
      root: $('hud'), phase: $('phase'), time: $('time'), timeline: $('timeline'),
      play: $('btn-play'), speed: $('btn-speed'), orbit: $('btn-orbit'),
      sound: $('btn-sound'), help: $('btn-help'), helpPanel: $('help'), stats: $('stats'),
    };
    this.scrubbing = false;
    this.speeds = [1, 2, 4];
    this.statsTimer = 0;
    this.el.timeline.style.setProperty('--sky', DayNightCycle.cssGradient());
    this._bind();
    this._syncButtons();
  }

  _bind() {
    const { app, el } = this;
    el.play.addEventListener('click', () => this.togglePause());
    el.speed.addEventListener('click', () => this.cycleSpeed(1));
    el.orbit.addEventListener('click', () => this.toggleOrbit());
    el.sound.addEventListener('click', () => this.toggleSound());
    el.help.addEventListener('click', () => this.toggleHelp());

    // 拖曳時間軸：按住期間暫停自動前進
    el.time.addEventListener('pointerdown', () => { this.scrubbing = true; });
    for (const type of ['pointerup', 'pointercancel', 'blur']) {
      el.time.addEventListener(type, () => { this.scrubbing = false; });
    }
    el.time.addEventListener('input', () => { app.day.phase = wrap01(el.time.value / 1000); });

    window.addEventListener('keydown', (e) => this._key(e));
    app.canvas.addEventListener('pointerdown', () => this.toggleHelp(false));
  }

  _key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const focused = e.target instanceof HTMLElement ? e.target : document.body;
    const { app } = this;
    const actions = {
      ArrowLeft: () => app.rig.nudge(-1),
      ArrowRight: () => app.rig.nudge(1),
      ArrowUp: () => this.cycleSpeed(1, false),
      ArrowDown: () => this.cycleSpeed(-1, false),
      ' ': () => this.togglePause(),
      f: () => this.cycleSpeed(1),
      m: () => this.toggleSound(),
      o: () => this.toggleOrbit(),
      r: () => app.rig.reset(),
      d: () => this.el.root.classList.toggle('show-stats'),
      h: () => this.el.root.classList.toggle('is-hidden'),
      '?': () => this.toggleHelp(),
      Escape: () => this.toggleHelp(false),
    };
    DAY_PHASES.forEach((p, i) => { actions[String(i + 1)] = () => { app.day.phase = p.jump; }; });

    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!actions[key]) return;
    // 焦點在按鈕（空白鍵）或時間軸（方向鍵）上時，保留瀏覽器原生行為
    if (key === ' ' && focused.closest('button')) return;
    if (key.startsWith('Arrow') && focused.closest('input')) return;
    e.preventDefault();
    actions[key]();
  }

  togglePause() {
    this.app.day.paused = !this.app.day.paused;
    this._syncButtons();
  }

  cycleSpeed(step, wrap = true) {
    const n = this.speeds.length;
    const i = this.speeds.indexOf(this.app.day.speed) + step;
    this.app.day.speed = this.speeds[wrap ? (i + n) % n : clamp(i, 0, n - 1)];
    this._syncButtons();
  }

  toggleOrbit() {
    this.app.rig.autoRotate = !this.app.rig.autoRotate;
    if (this.app.rig.autoRotate) this.app.rig.idle = 10;
    this._syncButtons();
  }

  toggleSound() {
    this.app.sound.toggle();
    this._syncButtons();
  }

  toggleHelp(force) {
    const open = force === undefined ? this.el.helpPanel.hidden : force;
    this.el.helpPanel.hidden = !open;
    this.el.help.setAttribute('aria-expanded', String(open));
  }

  _syncButtons() {
    const { el, app } = this;
    const press = (button, on) => button.setAttribute('aria-pressed', String(on));
    el.play.setAttribute('aria-label', app.day.paused ? '繼續日夜循環' : '暫停日夜循環');
    el.play.classList.toggle('is-paused', app.day.paused);
    el.speed.textContent = `${app.day.speed}×`;
    el.speed.setAttribute('aria-label', `日夜速度 ${app.day.speed} 倍`);
    press(el.orbit, app.rig.autoRotate);
    press(el.sound, app.sound ? app.sound.enabled : false);
  }

  update(dt) {
    const { el, app } = this;
    const { day } = app;
    el.timeline.style.setProperty('--p', day.phase.toFixed(4));
    if (!this.scrubbing) el.time.value = String(Math.round(day.phase * 1000));

    // 文字只在內容改變時寫入 DOM
    const phase = day.currentPhase;
    if (phase.key !== this.shownPhase) {
      this.shownPhase = phase.key;
      el.phase.textContent = phase.label;
      el.time.setAttribute('aria-valuetext', phase.label);
      el.timeline.classList.toggle('is-moon', phase.key === 'night');
    }

    this.statsTimer -= dt;
    if (this.statsTimer <= 0) {
      this.statsTimer = 0.5;
      const { render } = app.renderer.info;
      el.stats.textContent =
        `${Math.round(app.governor.fps)} FPS　楓葉 ${app.leaves.activeCount}/${app.leaves.capacity}　` +
        `${render.calls} draws　${(render.triangles / 1000).toFixed(0)}k tris`;
    }
  }
}

/* ------------------------------------------------------------------ 啟動 */
(function boot() {
  const fail = (message) => {
    document.body.classList.remove('is-loading');
    const box = document.getElementById('error');
    box.textContent = message;
    box.hidden = false;
  };
  if (typeof THREE === 'undefined') {
    fail('無法載入 Three.js，請確認網路連線後重新整理。');
    return;
  }
  // 讓「載入中」先畫出來，再開始約數百毫秒的建模
  requestAnimationFrame(() => setTimeout(() => {
    try {
      window.app = new App(document.getElementById('scene'));
      requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('is-loading')));
    } catch (err) {
      console.error(err);
      fail('此裝置或瀏覽器無法啟用 WebGL，因此無法顯示 3D 場景。');
    }
  }, 0));
})();
