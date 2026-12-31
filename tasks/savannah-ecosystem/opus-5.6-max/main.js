'use strict';
/* ==========================================================================
 * main.js — 主程式
 *   QualityGovernor  監測幀時間，負載過高時自動降低解析度與粒子密度
 *   Savannah         組裝所有系統，負責主迴圈、更新順序、繪製順序與視窗適應
 *
 * 每幀流程：requestAnimationFrame → deltaTime → update（邏輯）→ render（繪製）
 * ========================================================================== */
(() => {
  const { clamp } = SV;

  const MAX_STEP = 1 / 20; // 模擬步長上限：切回分頁後不會一次跳太遠
  const MAX_PIXELS = 3.7e6; // 畫布像素上限，避免 4K / Retina 螢幕負擔過重

  // ======================================================================
  // QualityGovernor
  // ======================================================================
  class QualityGovernor {
    static LEVELS = [
      { scale: 1, density: 1 },
      { scale: 0.8, density: 0.85 },
      { scale: 0.64, density: 0.65 },
      { scale: 0.5, density: 0.5 },
    ];
    constructor(onChange) {
      this.onChange = onChange;
      this.level = 0;
      this.ema = 16.7; // 平滑後的幀間隔（毫秒）
      this.work = 0; // 平滑後的每幀運算時間
      this.clock = 0;
      this.trial = null;
      this.locked = false;
      this.calm = 0;
      this.raises = 0;
    }
    get scale() {
      return QualityGovernor.LEVELS[this.level].scale;
    }
    get density() {
      return QualityGovernor.LEVELS[this.level].density;
    }
    setLevel(n) {
      this.level = clamp(n, 0, QualityGovernor.LEVELS.length - 1);
      this.onChange();
    }
    sample(ms, work) {
      this.work += (work - this.work) * 0.05;
      if (ms <= 0 || ms > 250) return; // 分頁切換造成的空窗不列入
      this.ema += (ms - this.ema) * 0.06;
      this.clock += ms / 1000;
      if (this.clock < 2) return;
      this.clock = 0;

      if (this.trial) {
        // 降級後若幀率沒有明顯改善，表示瓶頸是螢幕更新率或省電模式，而不是繪圖；恢復並鎖定
        const gain = this.trial.ema / this.ema;
        const { level } = this.trial;
        this.trial = null;
        if (gain < 1.1) {
          this.locked = true;
          this.setLevel(level);
        }
        return;
      }
      if (!this.locked && this.ema > 25 && this.level < QualityGovernor.LEVELS.length - 1) {
        this.trial = { ema: this.ema, level: this.level };
        this.calm = 0;
        this.setLevel(this.level + 1);
      } else if (this.level > 0 && this.ema < 17.6 && this.raises < 2) {
        // 持續順暢 14 秒才嘗試調回，且最多兩次，避免畫質來回跳動
        this.calm += 2;
        if (this.calm >= 14) {
          this.calm = 0;
          this.raises++;
          this.setLevel(this.level - 1);
        }
      } else this.calm = 0;
    }
  }

  // ======================================================================
  // Savannah
  // ======================================================================
  class Savannah {
    constructor() {
      this.stage = document.getElementById('stage');
      this.dock = document.getElementById('dock');
      this.canvas = document.getElementById('scene');
      this.ctx = this.canvas.getContext('2d', { alpha: false });

      const query = new URLSearchParams(location.search);
      this.view = new SV.View();
      this.quality = new QualityGovernor(() => this.fitCanvas());
      this.measure();

      this.bus = new SV.EventBus();
      this.season = new SV.SeasonManager(this.bus, query.get('season') === 'wet' ? 'wet' : 'dry');
      this.env = new SV.Environment(this.season, this.view);
      this.particles = new SV.ParticleSystem(this.view);
      this.scenery = new SV.Scenery(this.view);
      this.weather = new SV.WeatherManager(this);
      this.env.update(0, this.weather.now);
      this.wildlife = new SV.Wildlife(this);
      this.wildlife.tornado = this.scenery.tornado = this.weather.tornado;
      this.weather.animals = this.wildlife.animals;
      this.movers = [];
      this.fitCanvas();

      this.ui = new SV.UI(this);
      this.applyMotionPreference();
      this.applyQuery(query);

      this.last = performance.now();
      this.frame = this.frame.bind(this);
      this.watchSize();
      requestAnimationFrame(this.frame);
    }

    /** 可用網址參數指定初始狀態，例如 index.html?weather=tornado&season=wet&debug=1 */
    applyQuery(query) {
      const w = query.get('weather');
      if (w && SV.WEATHERS[w]) this.weather.set(w);
      if (query.get('auto') === '1') this.weather.setAuto(true);
      if (query.get('debug') === '1') this.ui.useTool('debug');
      if (query.get('moods') === '0') this.ui.useTool('moods');
    }

    /** 尊重系統的「減少動態效果」：關閉鏡頭漂移，並大幅減弱閃電照亮全場的強度 */
    applyMotionPreference() {
      const media = window.matchMedia('(prefers-reduced-motion: reduce)');
      const apply = () => {
        this.scenery.sway = !media.matches;
        this.flashScale = media.matches ? 0.25 : 1;
      };
      apply();
      media.addEventListener('change', apply);
    }

    // ------------------------------------------------------------ 尺寸
    measure() {
      const w = Math.max(160, this.stage.clientWidth);
      const h = Math.max(120, this.stage.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const ratio = Math.min(dpr, Math.sqrt(MAX_PIXELS / (w * h)));
      this.baseRatio = ratio;
      this.view.resize(w, h, ratio, this.dock.offsetHeight);
    }
    /** 依畫質調整畫布實際解析度；離屏資產不需重建 */
    fitCanvas() {
      const { view, canvas } = this;
      const ratio = this.baseRatio * this.quality.scale;
      const w = Math.round(view.cssW * ratio);
      const h = Math.round(view.cssH * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      view.px = view.scale * ratio;
      this.particles.density = this.quality.density;
      this.scenery.sparse = this.quality.level > 1;
    }
    /**
     * 視窗縮放：座標系統立即更新，畫面不中斷；離屏資產較耗時，
     * 等尺寸穩定 120 毫秒後才重建，期間先以拉伸代替。
     */
    watchSize() {
      let timer = 0;
      const onResize = () => {
        const { cssW, cssH, dock, scale } = this.view;
        const { stage } = this;
        const same = stage.clientWidth === cssW && stage.clientHeight === cssH && Math.abs(this.dock.offsetHeight - dock * scale) < 0.5;
        if (same) return;
        this.measure();
        this.fitCanvas();
        this.wildlife.resize();
        clearTimeout(timer);
        timer = setTimeout(() => this.scenery.build(), 120);
      };
      const watcher = new ResizeObserver(onResize);
      watcher.observe(this.stage);
      watcher.observe(this.dock);
    }

    // ------------------------------------------------------------ 主迴圈
    frame(now) {
      requestAnimationFrame(this.frame);
      const elapsed = (now - this.last) / 1000;
      this.last = now;
      const start = performance.now();
      this.step(clamp(elapsed, 0, MAX_STEP), clamp(elapsed, 0, 1));
      this.render();
      this.quality.sample(elapsed * 1000, performance.now() - start);
    }

    /**
     * @param {number} dt   模擬步長（有上限，維持物理穩定）
     * @param {number} real 真實經過時間（季節倒數用）
     */
    step(dt, real) {
      const { env, weather, wildlife, season } = this;
      season.update(real);
      env.update(dt, weather.now);
      this.scenery.update(dt, env);
      wildlife.update(dt, env);
      weather.update(dt, env, wildlife); // 在動物移動之後，閃電與龍捲風才能用最新的位置與速度
      env.flash *= this.flashScale;
      this.particles.update(dt, env, weather.tornado);
      this.ui.update(real);
    }

    render() {
      const { ctx, env, view, scenery, wildlife, particles: fx, weather } = this;
      const { animals } = wildlife;
      const { px } = view;
      ctx.setTransform(px, 0, 0, px, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // 遠景
      scenery.drawSky(ctx, env);
      scenery.drawFar(ctx, env, wildlife.far);
      wildlife.birds.draw(ctx, env);

      // 地面
      scenery.drawWater(ctx, env, animals);
      fx.print.draw(ctx, env, view);
      fx.ripple.draw(ctx);
      fx.splash.draw(ctx); // 水花屬於地面，畫在動物之前才不會浮在牠們身上
      scenery.drawShadows(ctx, env, animals);

      // 依深度交錯繪製動物、龍捲風與景物
      const { movers } = this;
      movers.length = 0;
      for (const a of animals) if (a.visible) movers.push(a);
      if (weather.tornado.power > 0) movers.push(weather.tornado);
      movers.sort((a, b) => a.z - b.z);
      scenery.drawWorld(ctx, env, movers);
      if (weather.tornado.power <= 0 && fx.debris.count) {
        fx.debris.draw(ctx, false);
        fx.debris.draw(ctx, true);
      }
      fx.puff.draw(ctx);
      fx.drop.draw(ctx);
      fx.mote.draw(ctx, env);
      this.grade();

      // 光源與前方的雨雪不受環境光壓暗
      fx.ember.draw(ctx);
      weather.lightning.draw(ctx);
      fx.rain.draw(ctx);
      fx.snow.draw(ctx);
      scenery.drawForeground(ctx, env);

      if (this.ui.showDebug) this.drawDebug();
      wildlife.drawMoods(ctx);
      wildlife.drawLabel(ctx);
    }

    /** 調色：雨雪霧氣 → 環境光（色彩相乘）→ 太陽暈光 */
    grade() {
      const { ctx, env, view, scenery } = this;
      const { W, H } = view;
      scenery.drawFog(ctx, env);

      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = SV.css(env.amb);
      ctx.fillRect(0, 0, W, H);
      if (env.sun.a > 0.02) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = env.sun.a * 0.2;
        SV.drawSprite(ctx, scenery.sunGlow, env.sun.x, env.sun.y, 4.2);
        ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    drawDebug() {
      const { ctx, weather, wildlife, view } = this;
      if (weather.name === 'thunder') weather.lightning.drawDebug(ctx, wildlife.hazards());
      const T = weather.tornado;
      if (T.power > 0 && T.target) {
        ctx.strokeStyle = 'rgba(255,220,120,.9)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(T.sx, T.y);
        ctx.lineTo(T.target.sx, view.laneY(T.target.z));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  SV.Savannah = Savannah;
  SV.app = new Savannah();
})();
