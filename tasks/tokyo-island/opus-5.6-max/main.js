/**
 * main.js — 進入點
 * ---------------------------------------------------------------------------
 * QualityManager  依實測幀時間自動升降畫質
 * App             組裝場景、主迴圈、尺寸 / 分頁 / context 事件
 *
 * 每幀的更新順序（有相依關係，請勿任意調換）：
 *   風 → 日夜 → 共用 uniform → 島與地標 → 粒子 → 相機 → 天空 → 渲染 → HUD
 */
(function (TI) {
  'use strict';

  const { clamp, lerp, smoothstep } = TI.math;
  const { CONFIG } = TI;

  /* ------------------------------------------------------------------ 畫質 */

  /**
   * dpr          像素比上限
   * samples      HDR 緩衝的 MSAA 取樣數（0 = 改用 FXAA）
   * shadow       陰影貼圖邊長
   * shadowEvery  每幾幀更新一次陰影貼圖
   * leaves       楓葉目標數量（小畫面會再減量，見 App._resize）
   * leafShadow   楓葉是否投射陰影
   */
  const TIERS = [
    { label: '極致', dpr: 2, samples: 4, shadow: 2048, shadowEvery: 1, leaves: 1150, leafShadow: true },
    { label: '高', dpr: 1.5, samples: 4, shadow: 2048, shadowEvery: 1, leaves: 950, leafShadow: true },
    { label: '標準', dpr: 1.25, samples: 2, shadow: 1024, shadowEvery: 1, leaves: 800, leafShadow: false },
    { label: '流暢', dpr: 1, samples: 0, shadow: 1024, shadowEvery: 2, leaves: 620, leafShadow: false },
    { label: '省電', dpr: 0.75, samples: 0, shadow: 1024, shadowEvery: 4, leaves: 420, leafShadow: false },
  ];

  const SLOW_FRAME = 1 / 46; // 平均幀時間高於此值視為吃力（48Hz 以上的螢幕都不會誤判）
  const FAST_FRAME = 1 / 57; // 低於此值視為有餘裕

  class QualityManager {
    constructor(renderer, apply, forced) {
      this._apply = apply;
      /** 沒有 GPU、由 CPU 模擬繪製（無頭瀏覽器、遠端桌面、停用硬體加速） */
      this.software = /swiftshader|llvmpipe|software|basic render/i.test(this._rendererName(renderer));
      this.locked = forced !== null;
      this.level = forced !== null ? clamp(forced, 0, TIERS.length - 1) : this._guess();
      this._time = -1.5; // 負值 = 還有幾秒不列入統計（開場與切換畫質時的雜訊）
      this._frames = 0;
      this._slow = 0; // 連續吃力 / 有餘裕的秒數
      this._fast = 0;
      this._origin = null; // 連續降級之前的 { level, average }，用來判斷降級是否有效
      this._upgrades = 1;
    }

    get tier() {
      return TIERS[this.level];
    }

    _rendererName(renderer) {
      const gl = renderer.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    }

    /** 尚未量測前的起始等級 */
    _guess() {
      if (this.software) return 3;
      if (window.matchMedia('(pointer: coarse)').matches) return 2; // 手機 / 平板：先求順與省電
      const pixels = window.innerWidth * window.innerHeight * Math.min(window.devicePixelRatio || 1, 2) ** 2;
      return pixels < 1.6e6 ? 0 : 1; // 大畫面從「高」起步，確認有餘裕才升到「極致」
    }

    /** 每幀呼叫；每累積約 1 秒評估一次 */
    sample(delta) {
      if (this.locked || delta > 0.9) return;
      this._time += delta;
      if (this._time <= 0) return;
      this._frames++;
      if (this._time < 1) return;
      const average = this._time / this._frames;
      this._time = 0;
      this._frames = 0;

      this._slow = average > SLOW_FRAME ? this._slow + 1 : 0;
      this._fast = average < FAST_FRAME ? this._fast + 1 : 0;
      if (this._slow === 0) this._origin = null;

      if (this._slow >= 2 || average > 1 / 16) {
        this._degrade(average);
      } else if (this._fast >= 10 && this.level > 0 && this._upgrades > 0) {
        this._upgrades--; // 只嘗試升級一次，避免在兩級之間來回震盪
        this._set(this.level - 1);
      }
    }

    /**
     * 降一級。如果已經連降兩級、幀時間卻幾乎沒變，瓶頸就不在 GPU（例如系統省電模式把幀率鎖在 30fps），
     * 犧牲畫質沒有意義 → 還原到最初的等級並停止調整。
     */
    _degrade(average) {
      this._origin = this._origin || { level: this.level, average };
      const { level, average: before } = this._origin;
      const capped = average > before * 0.9 && average < 0.037;
      if (this.level - level >= 2 && capped) {
        this.locked = true;
        this._set(level);
      } else if (this.level < TIERS.length - 1) {
        this._set(this.level + 1);
      }
    }

    _set(level) {
      this.level = level;
      this._slow = this._fast = this._frames = 0;
      this._time = -0.5;
      this._apply();
    }
  }

  /* ------------------------------------------------------------------ 應用程式 */

  class App {
    constructor(canvas) {
      this.canvas = canvas;
      this.params = new URLSearchParams(location.search);
      this.embedded = window.self !== window.top;
      this.time = 0;
      this._last = 0;
      this._frame = 0;
      this._raf = 0;
      this._loop = this._loop.bind(this);

      // 場景畫在自己的 HDR 緩衝裡，畫布只接收最後一個全螢幕三角形，不需要深度、模板與抗鋸齒
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      // r160 在舊瀏覽器會默默退回 WebGL 1，這裡的 shader 無法在那裡編譯，直接交給錯誤畫面說明
      if (this.renderer.capabilities.isWebGL2 === false) throw new Error('WebGL 2 is required');
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.shadowMap.autoUpdate = false; // 由 shadowEvery 控制更新頻率
      this.renderer.info.autoReset = false; // 一幀有多個 pass，手動歸零才能得到整幀統計
      this.renderer.debug.onShaderError = (...args) => this._onShaderError(...args);
      this.post = new TI.PostFX(this.renderer);

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(38, 1, 1, 1200);

      this._buildWorld();
      this._buildInterface();

      const forced = this.params.has('quality') ? Number(this.params.get('quality')) || 0 : null;
      this.quality = new QualityManager(this.renderer, () => this._applyQuality(), forced);
      this._applyQuality();
      this.leaves.prewarm();
      this._bindWindow();
    }

    /* ---------------------------------------------------------------- 組裝 */

    _buildWorld() {
      const toon = (this.toon = new TI.ToonKit());
      const lamps = (this.lamps = new TI.LampSystem());
      const ctx = { toon, lamps };
      ctx.flora = new TI.Flora(ctx);

      this.wind = new TI.Wind();
      this.cycle = new TI.DayNightCycle();
      this.scene.fog = this.cycle.fog;
      this.sky = new TI.Sky();
      this.island = new TI.Island(ctx);

      const { MountFuji, FloatingTorii, Pagoda, ThunderGate, Village, Garden } = TI.landmarks;
      this.gate = new ThunderGate(ctx);
      const places = [new TI.TokyoTower(ctx), new MountFuji(ctx), new FloatingTorii(ctx), new Pagoda(ctx), this.gate, new Village(ctx), new Garden(ctx)];
      this.island.group.add(...places.map((p) => p.group), ctx.flora.plant(), lamps.build());

      this.leaves = new TI.MapleLeafSystem(ctx, ctx.flora.crowns, this.island.group);
      this.train = new TI.SkyTrain(ctx);
      this.lanterns = new TI.SkyLanterns();
      this.cranes = new TI.Cranes();
      this.scene.add(this.cycle.group, this.sky.group, this.island.group, this.leaves.mesh, this.train.group, this.lanterns.mesh, this.cranes.mesh);

      /** 每幀傳給所有元件的環境資料；重複使用同一個物件，不在迴圈內配置記憶體 */
      this.env = { dt: 0, time: 0, pixel: 1, cycle: this.cycle, camera: this.camera, wind: this.wind };
    }

    _buildInterface() {
      this.audio = new TI.Soundscape();
      this.rig = new TI.OrbitRig(this.camera, this.canvas, {
        embedded: this.embedded,
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      });
      this.cycle.onPhaseChange.push((phase) => this.audio.setPhase(phase));
      this.hud = new TI.HUD({ cycle: this.cycle, rig: this.rig, audio: this.audio, onGust: () => this._gust() });
      this._hudInfo = { leaves: this.leaves, render: null, lamp: 0, quality: '' };

      // 方便截圖與檢視的網址參數：?t=0.42&pause&debug&quality=0（見 README）
      const t = parseFloat(this.params.get('t'));
      if (Number.isFinite(t)) this.cycle.seek(t);
      if (this.params.has('pause')) this.hud.togglePause(true);
      if (this.params.has('debug')) this.hud.togglePanel();
    }

    _gust() {
      this.wind.blow();
      this.leaves.gust();
    }

    /** shader 編譯失敗時由 Three.js 在繪製途中呼叫（正常情況不會發生） */
    _onShaderError(gl, program, vertex, fragment) {
      console.error('[TI] shader 編譯失敗：', gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment));
      // 出錯的是卡通材質：等這一幀畫完，再整批換成原版材質
      if (String(gl.getShaderSource(vertex)).includes('TI_GLOW')) queueMicrotask(() => this.toon.simplify());
    }

    /* ---------------------------------------------------------------- 尺寸與畫質 */

    _applyQuality() {
      const { tier } = this.quality;
      const { shadow } = this.cycle.keyLight;
      if (shadow.mapSize.x !== tier.shadow) {
        shadow.mapSize.set(tier.shadow, tier.shadow);
        if (shadow.map) {
          shadow.map.dispose();
          shadow.map = null; // Three.js 會在下一次更新時以新尺寸重建
        }
      }
      this.renderer.shadowMap.needsUpdate = true;
      this.leaves.mesh.castShadow = tier.leafShadow;
      this._hudInfo.quality = tier.label;
      this._resize();
    }

    _resize() {
      const width = Math.max(1, this.canvas.clientWidth);
      const height = Math.max(1, this.canvas.clientHeight);
      const { tier } = this.quality;
      // 迷你預覽的像素總量極小，只要還在預算內就用螢幕原生解析度，縮圖才會銳利
      const affordable = Math.min(2, Math.sqrt(420000 / (width * height)));
      const dpr = Math.min(window.devicePixelRatio || 1, Math.max(tier.dpr, affordable));
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(width, height, false);
      const w = Math.floor(width * dpr);
      const h = Math.floor(height * dpr);
      this.post.configure(w, h, tier.samples);

      this.toon.uniforms.uViewport.value.set(w, h);
      this.toon.uniforms.uOutline.value = clamp((h / 800) * 1.15, 0.7, 2.4);
      this.env.pixel = clamp(h / 800, 0.6, 2.4);

      // compact：0 = 一般視窗、1 = 迷你嵌入預覽（320 × 200）
      const compact = 1 - smoothstep(200, 560, height);
      // 縮圖裡的葉子要大一點才看得出形狀；數量相對減少，才不會蓋住景點
      this.leaves.sizeBoost = lerp(1, 1.55, compact);
      this.leaves.setTarget(tier.leaves * lerp(1, 0.5, compact));
      // 控制列在小畫面佔比很高：鏡頭退後一些並把島往上推，露出島底的岩錐才有「漂浮」的感覺
      this.rig.resize(width, height, { lift: lerp(0.02, 0.085, compact), margin: lerp(1, 1.14, compact) });

      const halfView = Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect);
      this.cycle.skySpread = clamp(halfView * 0.72, 0.09, 0.4);
    }

    _bindWindow() {
      new ResizeObserver(() => {
        this._resize();
        if (this._raf) this.step(0); // 改變畫布尺寸會清空內容；立刻補畫一幀，拖曳視窗邊緣時才不會閃爍
      }).observe(this.canvas);
      document.addEventListener('visibilitychange', () => {
        this.audio.setPageVisible(!document.hidden);
        if (document.hidden) this.stop();
        else this.start();
      });
      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault(); // 允許瀏覽器稍後還原
        this.stop();
      });
      this.canvas.addEventListener('webglcontextrestored', () => {
        this.post.disposeTargets();
        this._applyQuality();
        this.start();
      });
    }

    /* ---------------------------------------------------------------- 主迴圈 */

    /**
     * 開場暖機，在開場畫面後面進行：平行編譯所有 shader，接著先畫一幀深夜、再畫一幀開場時刻。
     * 星空、月亮、天燈與燈暈白天是隱藏的，若等到第一次入夜才首次繪製，黃昏會頓一下。
     * 純軟體繪製時畫一幀的代價很高，省略深夜那一幀，讓第一個畫面早點出現。
     */
    async warmUp() {
      await this.post.compile(this.scene, this.camera);
      const { progress } = this.cycle;
      if (!this.quality.software) {
        this.cycle.seek(0.66);
        this.step(0);
        this.cycle.seek(progress);
      }
      this.step(0);
    }

    start() {
      if (this._raf) return;
      this._last = performance.now(); // 重新起算，離開分頁的時間不會一次補回來
      this._raf = requestAnimationFrame(this._loop);
    }

    stop() {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }

    _loop(now) {
      this._raf = requestAnimationFrame(this._loop);
      const raw = Math.max(0, (now - this._last) / 1000);
      this._last = now;
      this.quality.sample(raw);
      this.step(raw);
    }

    /** 推進一幀。delta 為真實經過秒數，內部再分別限制週期與物理的步長 */
    step(raw) {
      const delta = Math.min(raw, CONFIG.MAX_CYCLE_STEP);
      const dt = Math.min(delta, CONFIG.MAX_PHYSICS_STEP);
      this.time += dt;
      const { env, cycle, toon, wind } = this;
      env.dt = dt;
      env.time = this.time;

      wind.update(dt, this.time);
      cycle.fogShift = Math.max(0, this.rig.distance - 42); // 42 = 橫式畫面的預設距離
      cycle.update(delta);
      toon.update(env);

      this.island.update(env);
      this.gate.update(env);
      this.lamps.update(env);
      this.leaves.update(env);
      this.train.update(env);
      this.lanterns.update(env);
      this.cranes.update(env);

      this.rig.update(dt, this.time);
      this.sky.update(env);
      this.audio.update(env);

      if (this._frame % this.quality.tier.shadowEvery === 0) this.renderer.shadowMap.needsUpdate = true;
      this._frame++;
      this.renderer.info.reset();
      this.post.render(this.scene, this.camera, cycle.palette, this.time);

      this._hudInfo.lamp = cycle.lamp;
      this._hudInfo.render = this.renderer.info.render; // context 還原後 info 會是新物件，每幀重新取用
      this.hud.update(raw, this._hudInfo);
    }
  }

  /* ------------------------------------------------------------------ 啟動 */

  const boot = document.getElementById('boot');

  function fail(message) {
    boot.classList.add('is-error');
    boot.querySelector('.boot__text').textContent = message;
    const retry = document.getElementById('boot-retry');
    retry.hidden = false;
    retry.addEventListener('click', () => location.reload());
  }

  async function main() {
    try {
      await window.THREE_READY;
    } catch (error) {
      console.error(error);
      fail('無法載入 Three.js。請確認網路連線後重新載入。');
      return;
    }
    try {
      const app = new App(document.getElementById('stage'));
      await app.warmUp();
      app.start();
      TI.app = app; // 方便在主控台觀察：TI.app.cycle.seek(0.42)
      requestAnimationFrame(() => boot.classList.add('is-done'));
    } catch (error) {
      console.error(error);
      fail('這個瀏覽器無法建立 WebGL 2 畫面。請更新瀏覽器，或開啟硬體加速後再試一次。');
    }
  }

  main();
})(window.TI);
