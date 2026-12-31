/**
 * main.js — 進入點
 * ------------------------------------------------------------------
 *   1. 載入 Three.js r160（多個 CDN 依序備援）
 *   2. App：建立渲染器與場景、串接所有系統
 *   3. 主迴圈：requestAnimationFrame + deltaTime
 *   4. QualityGovernor：依實測幀率自動調整畫質
 *
 * 每幀資料流（單向）：
 *   SeasonClock → WeatherSystem.updateClimate → DayNightCycle → 島嶼 / 地標 / 粒子 → 鏡頭 → 繪製 → UI
 */
(function (LI) {
  'use strict';
  const { clamp, damp, lerp } = LI.math;

  /* ================================================================== *
   * Three.js 載入
   * ================================================================== */
  const THREE_SOURCES = [
    'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js',
    'https://unpkg.com/three@0.160.0/build/three.module.js',
    'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js',
    'https://esm.sh/three@0.160.0',
  ];

  async function loadThree() {
    let reason;
    for (const url of THREE_SOURCES) {
      try {
        const timeout = new Promise((_, reject) => { setTimeout(() => reject(new Error('timeout')), 15000); });
        return await Promise.race([import(url), timeout]);
      } catch (e) { reason = e; }
    }
    throw reason;
  }

  /* ================================================================== *
   * 自動畫質
   * ================================================================== */
  const LEVELS = [
    { name: '高', ratio: 2, shadowSize: 2048, shadowEvery: 1, outlines: true, density: 1 },
    { name: '中', ratio: 1.5, shadowSize: 2048, shadowEvery: 2, outlines: true, density: 0.85 },
    { name: '低', ratio: 1.1, shadowSize: 1024, shadowEvery: 3, outlines: true, density: 0.6 },
    { name: '省電', ratio: 0.85, shadowSize: 1024, shadowEvery: 4, outlines: false, density: 0.4 },
  ];

  /**
   * 每累積約 1.2 秒的樣本評估一次：
   *   平均 < 40 FPS → 降一級；若降級後幀率幾乎沒有改善，代表瓶頸不在 GPU（例如螢幕本身鎖 30 Hz），
   *   就退回原畫質並停止調整。平均 > 57 FPS 且穩定一段時間才嘗試升級，升級失敗過的等級不再嘗試。
   */
  class QualityGovernor {
    constructor(apply, start = 0) {
      this.apply = apply;
      this.level = start;
      this.best = 0;
      this.frames = 0;
      this.time = 0;
      this.fps = 60;
      this.steady = 0;
      this.warmup = 2.5;           // 開場編譯著色器與上傳資料的卡頓不列入評估
      this.trial = null;
      this.frozen = false;
    }
    set(level) {
      this.level = level;
      this.apply(LEVELS[level]);
      this.frames = this.time = 0;
      this.warmup = 0.6;
    }
    sample(dt) {
      if (dt > 0.4) { this.frames = this.time = 0; return; } // 切換分頁等造成的長間隔
      if (this.warmup > 0) { this.warmup -= dt; return; }
      this.frames++;
      this.time += dt;
      if (this.time < 1.2) return;
      this.fps = this.frames / this.time;
      this.frames = this.time = 0;
      if (this.frozen) return;
      if (this.trial) { // 檢查上一次降級是否真的有效
        const { fps, from } = this.trial;
        this.trial = null;
        if (this.fps < fps * 1.12 && this.fps > 24) { this.frozen = true; this.set(from); return; }
      }
      if (this.fps < 40 && this.level < LEVELS.length - 1) {
        this.trial = { fps: this.fps, from: this.level };
        this.best = Math.max(this.best, this.level + 1);
        this.steady = 0;
        this.set(this.level + 1);
      } else if (this.fps > 57 && this.level > this.best) {
        if (++this.steady >= 6) { this.steady = 0; this.set(this.level - 1); }
      } else this.steady = 0;
    }
  }

  /* ================================================================== *
   * App
   * ================================================================== */
  class App {
    constructor(stage) {
      this.stage = stage;
      this.clockTime = 0;      // 動畫時間（秒）；永遠前進，不受「暫停日夜」影響
      this.frameIndex = 0;
      this.fps = 60;
      this.frameMs = 16.7;
      this.phaseTarget = 1;

      const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: false }));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;     // 卡通配色要「所見即所得」，不做色調映射
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;          // 由主迴圈決定更新頻率
      renderer.info.autoReset = false;                // 自行歸零，統計數字才會包含陰影那一次繪製
      stage.appendChild(renderer.domElement);

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(38, 1, 2, 1200);
      this.buildWorld();

      this.controls = new LI.OrbitController(this.camera, stage);
      this.controls.onTap = (x, y) => this.tap(x, y);
      this.audio = new LI.Soundscape();
      this.ui = new LI.Interface(this);
      this.governor = new QualityGovernor((level) => this.applyQuality(level));
      this.applyQuality(LEVELS[0]);
      this.bindEvents();
      this.resize();
    }

    /** 建立順序即相依順序：後面的系統會用到前面的 ctx 成員 */
    buildWorld() {
      const ctx = (this.ctx = { scene: this.scene, toon: new LI.ToonKit(), haze: { value: 0 }, crowns: [] });
      ctx.sky = new LI.Sky(ctx);
      ctx.day = this.day = new LI.DayNightCycle(ctx);
      ctx.island = this.island = new LI.Island(ctx);
      ctx.glows = new LI.GlowField(ctx, this.island.group);

      this.bigBen = new LI.BigBen(ctx);
      this.eye = new LI.LondonEye(ctx);
      this.bridge = new LI.TowerBridge(ctx);
      this.landmarks = [this.bigBen, this.eye, this.bridge, new LI.Palace(ctx), new LI.WestminsterBridge(ctx), new LI.StPauls(ctx), new LI.Shard(ctx), new LI.Gherkin(ctx)];

      this.town = new LI.Town(ctx);
      this.vegetation = new LI.Vegetation(ctx);
      ctx.crowns = this.vegetation.crowns;
      this.decor = new LI.SeasonalDecor(ctx);
      this.traffic = new LI.Traffic(ctx);
      this.boat = new LI.TourBoat(ctx);
      this.balloons = new LI.Balloons(ctx);
      this.gulls = new LI.GullFlock(ctx);
      this.smoke = new LI.ChimneySmoke(ctx, this.town.chimneys);
      this.weather = new LI.WeatherSystem(ctx);
      ctx.glows.build();

      const L = LI.LAYOUT;
      /** 可點擊的地標：以投影後的螢幕距離判定，不需要逐三角形射線檢測 */
      this.hotspots = [
        { zh: '大笨鐘', en: 'Big Ben', at: [0, 9.5, 0], r: 5.2, act: () => this.audio.chime() },
        { zh: '倫敦眼', en: 'London Eye', at: [L.eye.x, 6.5, L.eye.z], r: 5.4 },
        { zh: '倫敦塔橋', en: 'Tower Bridge', at: [L.towerBridge.x, 4.6, L.towerBridge.z], r: 5, act: () => { this.bridgeCall = 7; } },
        { zh: '西敏宮', en: 'Palace of Westminster', at: [7.2, 3, -2.2], r: 3 },
        { zh: '聖保羅大教堂', en: "St Paul's", at: [L.stPauls.x, 3, L.stPauls.z], r: 3 },
        { zh: '碎片大廈', en: 'The Shard', at: [L.shard.x, 6, L.shard.z], r: 3.2 },
        { zh: '小黃瓜', en: 'The Gherkin', at: [L.gherkin.x, 4, L.gherkin.z], r: 2.6 },
        { zh: '環球劇院', en: "Shakespeare's Globe", at: [LI.PLAN.globe.x, 1, LI.PLAN.globe.z], r: 2 },
        { zh: '特拉法加廣場', en: 'Trafalgar Square', at: [LI.PLAN.trafalgar.x, 3.4, LI.PLAN.trafalgar.z], r: 2.6 },
      ];
      this.bridgeCall = 0;
      this.probe = new THREE.Vector3();
    }

    bindEvents() {
      // 只做記號，實際調整留到下一幀繪製前：改變畫布尺寸會清空內容，同一幀內重畫才不會閃白
      const onResize = () => { this.resizePending = true; };
      window.addEventListener('resize', onResize);
      if (window.ResizeObserver) new ResizeObserver(onResize).observe(this.stage);
      document.addEventListener('visibilitychange', () => {
        this.last = 0;                                  // 回到分頁時重新起算 deltaTime
        this.audio.suspend(document.hidden);
      });
      // 滑鼠移到地標上時換成手指游標
      this.stage.addEventListener('pointermove', (e) => { this.pointer = e.pointerType === 'mouse' ? [e.clientX, e.clientY] : null; });
      this.stage.addEventListener('pointerleave', () => { this.pointer = null; });
      const canvas = this.renderer.domElement;
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        LI.Interface.fail('繪圖環境中斷了，正在等待瀏覽器恢復…', () => location.reload());
      });
      canvas.addEventListener('webglcontextrestored', () => { this.shadowDirty = true; LI.Interface.ready(); });
    }

    resize() {
      const w = Math.max(this.stage.clientWidth, 1), h = Math.max(this.stage.clientHeight, 1);
      const ratio = Math.min(window.devicePixelRatio || 1, this.quality.ratio, LI.CONFIG.MAX_PIXEL_RATIO);
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.width = w; this.height = h; this.ratio = ratio;
      this.controls.fit(w, h);
      // 點精靈大小（世界單位 → 像素）
      const focal = (h * ratio) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
      this.weather.resize(focal, ratio, this.controls.compact, h);
      // 小畫面上墨線要細一點，否則會糊成一片
      this.ctx.toon.uniforms.uOutline.value = clamp(0.03 + 9 / h, 0.036, 0.062) * clamp(h / 420, 0.55, 1);
      this.ui.resize();
    }

    applyQuality(level) {
      this.quality = level;
      this.ctx.toon.setOutlinesVisible(level.outlines);
      this.weather.density = level.density;
      const shadow = this.day.key.shadow;
      if (shadow.mapSize.x !== level.shadowSize) {
        shadow.mapSize.set(level.shadowSize, level.shadowSize);
        if (shadow.map) { shadow.map.dispose(); shadow.map = null; } // 釋放舊貼圖，下次更新時依新尺寸重建
      }
      this.shadowDirty = true;
      if (this.width) this.resize();
    }

    /* ---------------- UI 呼叫的動作 ---------------- */
    selectSeason(i) { this.weather.seasons.select(i); }
    jumpToPhase(i) { this.phaseTarget = i; this.phaseHold = 1.2; this.day.jumpTo(LI.PHASES[i].at); }
    togglePause() { this.day.paused = this.weather.seasons.paused = !this.day.paused; }
    toggleLock() { this.weather.seasons.locked = !this.weather.seasons.locked; }
    toggleSound() { this.audio.toggle(); }
    resetView() { this.controls.reset(); }
    nudge(az, el, zoom) { this.controls.nudge(az, el, zoom); }

    /** 島嶼座標 → 螢幕座標；回傳 false 代表在鏡頭後方 */
    project(at, out) {
      out.set(at[0], at[1] + this.island.offsetY, at[2]).project(this.camera);
      if (out.z > 1) return false;
      out.set((out.x * 0.5 + 0.5) * this.width, (0.5 - out.y * 0.5) * this.height, out.z);
      return true;
    }
    /** 找出游標下的地標 */
    pick(clientX, clientY) {
      const box = this.stage.getBoundingClientRect(), x = clientX - box.left, y = clientY - box.top;
      const perUnit = this.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
      let hit = null, best = 1;
      for (const h of this.hotspots) {
        if (!this.project(h.at, this.probe)) continue;
        const { x: px, y: py } = this.probe;
        const distance = Math.hypot(this.camera.position.x - h.at[0], this.camera.position.y - h.at[1], this.camera.position.z - h.at[2]);
        const d = Math.hypot(px - x, py - y) / ((h.r * perUnit) / distance);
        if (d < best) { best = d; hit = h; }
      }
      return hit;
    }
    tap(clientX, clientY) {
      const hit = this.pick(clientX, clientY);
      if (!hit) return;
      this.tagged = hit;
      this.ui.showTag(hit.zh, hit.en);
      if (hit.act) hit.act();
    }

    /* ---------------- 主迴圈 ---------------- */
    /**
     * 開場前先編譯所有著色器（含尚未出現的季節物件），避免第一次換季時卡頓。
     * compileAsync 讓驅動程式在背景平行編譯，載入動畫不會停格；最多等 8 秒，逾時就直接開始。
     */
    async warmUp() {
      const { renderer, scene, camera } = this, hidden = [];
      this.step(0, 0);
      scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
      if (renderer.compileAsync) {
        const limit = new Promise((done) => { setTimeout(done, 8000); });
        try {
          await Promise.race([renderer.compileAsync(scene, camera), limit]);
        } catch (e) { console.warn('預先編譯失敗，改為繪製時才編譯', e); } // 只是加速手段，失敗也照常開始
      }
      renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);           // 順便把所有幾何資料上傳 GPU
      for (const o of hidden) o.visible = false;
    }

    start() {
      this.last = 0;
      const loop = (now) => {
        requestAnimationFrame(loop);
        const real = this.last ? (now - this.last) / 1000 : 1 / 60;
        this.last = now;
        if (this.resizePending) { this.resizePending = false; this.resize(); }
        this.governor.sample(real);
        this.frameMs = damp(this.frameMs, real * 1000, 4, Math.min(real, 0.1));
        // realDt 推進時鐘（15 秒一天與幀率無關）；dt 給物理與動畫用，限制上限避免卡頓後粒子瞬移
        const realDt = Math.min(real, 1), dt = Math.min(real, 0.1);
        this.step(dt, realDt);
        this.render();
        this.refreshInterface(realDt);
      };
      requestAnimationFrame(loop);
    }

    /** 推進整個世界一幀（不含繪製） */
    step(dt, realDt) {
      const { day, weather, island, ctx, controls } = this;
      const u = ctx.toon.uniforms;
      const time = (this.clockTime += dt);
      u.uTime.value = time;

      // 1. 鏡頭
      controls.update(dt);
      u.uEye.value.copy(this.camera.position);

      // 2. 季節與日夜
      weather.updateClimate(dt, realDt, time, controls.radius);
      day.skyScale = Math.max(1, controls.radius / 58);
      day.update(realDt, weather.seasons.weights);

      // 3. 小島與地標
      const wind = weather.value.wind, lights = day.lightLevel;
      island.update(dt, {
        time, lights, daylight: day.daylight, waterDeep: weather.waterDeep, waterLight: weather.waterLight, waterFoam: weather.waterFoam,
        keyDirection: day.keyDirection, glint: weather.glint, ice: weather.ice, rain: weather.rain,
      });
      const env = this.env || (this.env = {});
      env.time = time; env.dayTime = day.time; env.wind = wind;
      for (const l of this.landmarks) { l.update(dt, env); l.setLights(lights * u.uGlowGain.value); }

      // 4. 橋與交通：遊船靠近（或使用者點擊塔橋）→ 等橋面淨空 → 升起
      this.bridgeCall = Math.max(0, this.bridgeCall - dt);
      const wanted = this.boat.update(dt, this.bridge, time) || this.bridgeCall > 0;
      this.bridge.targetOpen = wanted && (this.bridge.open > 0.02 || this.traffic.bridgeClear) ? 1 : 0;
      this.traffic.update(dt, wanted || this.bridge.open > 0.01, lights);

      // 5. 植栽、擺設、空中物件
      this.vegetation.setCanopy(weather.value.canopy);
      this.vegetation.setBloom(weather.value.bloom);
      this.decor.update(weather.seasons.weights, time);
      this.balloons.update(time, wind);
      this.gulls.update(day.daylight);
      this.smoke.update(u.uMistColor.value, weather.seasons.weights[3]);

      // 6. 天氣粒子與天空
      weather.updateParticles(dt, time, day);
      ctx.sky.stars.set(day.nightness * lerp(1, 0.55, weather.value.mist), this.ratio);
      ctx.sky.clouds.update(dt, weather.value.clouds, 0.6 + wind, day.skyScale);
      ctx.sky.meteor.update(dt, day.nightness * (1 - weather.value.mist));
      ctx.sky.rainbow.update(this.camera, day.sunDirection, weather.rainbowStrength * day.phaseWeights[1]);
    }

    render() {
      const every = this.quality.shadowEvery;
      this.renderer.shadowMap.needsUpdate = this.shadowDirty || this.frameIndex % every === 0;
      this.shadowDirty = false;
      this.frameIndex++;
      this.renderer.info.reset();
      this.renderer.render(this.scene, this.camera);
    }

    refreshInterface(dt) {
      const { day, weather, ui, audio } = this, info = this.renderer.info;
      const seasons = weather.seasons;
      // 快轉途中按鈕先反映目標時段，抵達後才跟隨實際時間
      this.phaseHold = Math.max(0, (this.phaseHold || 0) - dt);
      if (!day.jump && !this.phaseHold) this.phaseTarget = day.phaseIndex;
      const s = this.state || (this.state = {});
      s.season = seasons.index; s.progress = seasons.progress; s.phase = day.phaseIndex; s.time = day.time; s.clock = day.clockText;
      s.paused = day.paused; s.locked = seasons.locked; s.sound = audio.enabled;
      const d = this.stats || (this.stats = {});
      d.fps = 1000 / this.frameMs; d.ms = this.frameMs; d.particles = weather.particleCount; d.calls = info.render.calls; d.triangles = info.render.triangles;
      d.geometries = info.memory.geometries; d.textures = info.memory.textures; d.quality = `${this.quality.name}（${this.ratio.toFixed(2)}×）`;
      ui.update(dt, s, d);
      if (ui.tagLife > 0 && this.project(this.tagged.at, this.probe)) ui.moveTag(this.probe.x, this.probe.y, this.width);

      if ((this.hoverIn = (this.hoverIn || 0) - dt) <= 0) {
        this.hoverIn = 0.12;
        this.stage.classList.toggle('is-hot', !!this.pointer && !this.controls.dragging && !!this.pick(...this.pointer));
      }

      const a = this.soundState || (this.soundState = {});
      a.weights = seasons.weights; a.daylight = day.daylight; a.nightness = day.nightness; a.phase = s.phase; a.wind = weather.wind.length(); a.rain = weather.rain;
      audio.update(dt, a);
    }
  }
  LI.App = App;
  LI.QualityGovernor = QualityGovernor;

  /* ================================================================== *
   * 啟動
   * ================================================================== */
  async function boot() {
    try {
      window.THREE = await loadThree();
    } catch (e) {
      console.error(e);
      LI.Interface.fail('無法載入 Three.js，請確認網路連線後再試一次。', () => location.reload());
      return;
    }
    try {
      LI.app = new App(document.getElementById('stage'));
      await LI.app.warmUp();
      LI.app.start();
      LI.Interface.ready();
    } catch (e) {
      console.error(e);
      LI.Interface.fail('這個瀏覽器無法啟動 WebGL，請更新瀏覽器或開啟硬體加速。', () => location.reload());
    }
  }

  boot();
})(window.LondonIsland);
