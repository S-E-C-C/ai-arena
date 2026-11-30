/* =============================================================
 * main.js — 應用程式入口
 * -------------------------------------------------------------
 *  · 建立 WebGLRenderer / Scene / Camera / OrbitControl
 *  · requestAnimationFrame + deltaTime 主迴圈
 *  · 依視窗尺寸自動調整畫質（RWD、iframe 320×200 可用）
 *  · HUD、鍵盤快捷鍵、Web Audio 環境音效
 *  · FPS 監測與自動降級（長時間執行維持穩定）
 * ============================================================= */
(function () {
  'use strict';

  /* ---------------- DOM ---------------- */
  const $ = (id) => document.getElementById(id);
  const app = $('app');
  const canvas = $('scene');
  const loader = $('loader');
  const loaderText = $('loaderText');

  /* ---------------- 設定 ---------------- */
  const LEAF_PRESETS = [
    { n: 360, label: '低' },
    { n: 760, label: '中' },
    { n: 1300, label: '高' }
  ];
  const SPEEDS = [1, 4, 12];
  const MAX_LEAVES = 1400;

  /* ---------------- 狀態 ---------------- */
  const S = {
    renderer: null, scene: null, camera: null, controls: null,
    world: null, cycle: null,
    clock: 0,                 // 累積時間（秒）
    last: 0,
    leafPreset: 1,
    speedIdx: 0,
    hudVisible: true,
    debug: false,
    audio: null,
    autoDowngraded: 0,
    frames: 0, fpsAccum: 0, fps: 0, fpsTimer: 0,
    perfWindow: 0, perfFrames: 0
  };

  /* =============================================================
   * 環境音效（Web Audio API）：日夜不同音色的簡易氛圍墊音
   * ============================================================= */
  class AmbientAudio {
    constructor() {
      this.ctx = null;
      this.on = false;
      this._nextBell = 0;
    }
    _build() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      const ctx = new AC();
      this.ctx = ctx;

      this.master = ctx.createGain();
      this.master.gain.value = 0.0;
      this.master.connect(ctx.destination);

      // 低通濾波器：白天開得亮、夜晚關得暗
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.frequency.value = 900;
      this.filter.Q.value = 0.7;
      this.filter.connect(this.master);

      // 和弦墊音（A2 / E3 / A3 / C#4）
      this.padGain = ctx.createGain();
      this.padGain.gain.value = 0.5;
      this.padGain.connect(this.filter);
      this.oscs = [110, 164.81, 220, 277.18].map((f, i) => {
        const o = ctx.createOscillator();
        o.type = i % 2 ? 'sine' : 'triangle';
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.16 / (1 + i * 0.35);
        o.connect(g); g.connect(this.padGain);
        o.start();
        // 緩慢 detune LFO → 微微漂移的質感
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.05 + i * 0.017;
        const la = ctx.createGain();
        la.gain.value = 2.5 + i;
        lfo.connect(la); la.connect(o.detune);
        lfo.start();
        return o;
      });

      // 風聲（白噪音 → 帶通）
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.6;
      this.noise = ctx.createBufferSource();
      this.noise.buffer = buf;
      this.noise.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 520;
      bp.Q.value = 0.6;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0.05;
      this.noise.connect(bp); bp.connect(this.windGain); this.windGain.connect(this.master);
      this.noise.start();
      return true;
    }
    toggle() {
      if (!this.ctx && !this._build()) return false;
      this.on = !this.on;
      if (this.on && this.ctx.state === 'suspended') this.ctx.resume();
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.on ? 0.17 : 0.0, now, 0.4);
      return this.on;
    }
    /** 夜晚敲一下柔和的鐘（風鈴感） */
    _bell() {
      const ctx = this.ctx;
      const notes = [587.33, 698.46, 880, 1174.66];
      const f = notes[(Math.random() * notes.length) | 0];
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g); g.connect(this.master);
      const t = ctx.currentTime;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 2.6);
      o.start(t);
      o.stop(t + 2.8);
    }
    update(dt, state) {
      if (!this.on || !this.ctx) return;
      const now = this.ctx.currentTime;
      const day = state.dayFactor;
      // 白天明亮、夜晚低沉
      this.filter.frequency.setTargetAtTime(420 + day * 2100, now, 0.6);
      this.windGain.gain.setTargetAtTime(0.02 + day * 0.06, now, 0.8);
      this.padGain.gain.setTargetAtTime(0.34 + (1 - day) * 0.22, now, 0.8);
      // 夜間隨機鐘聲
      this._nextBell -= dt;
      if (state.nightFactor > 0.6 && this._nextBell <= 0) {
        this._bell();
        this._nextBell = 2.5 + Math.random() * 4.5;
      }
    }
  }

  /* =============================================================
   * 初始化
   * ============================================================= */
  function init() {
    const size = viewportSize();

    // ---- Renderer ----
    try {
      S.renderer = new THREE.WebGLRenderer({
        canvas: canvas, antialias: true, powerPreference: 'high-performance'
      });
    } catch (e) {
      fail('此瀏覽器或裝置無法建立 WebGL context');
      return;
    }
    const tiny = size.w * size.h < 380 * 280;
    S.maxPR = tiny ? 1.5 : 1.75;
    S.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, S.maxPR));
    S.renderer.setSize(size.w, size.h, false);
    if (THREE.sRGBEncoding !== undefined) S.renderer.outputEncoding = THREE.sRGBEncoding;
    S.renderer.shadowMap.enabled = true;
    S.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // ---- Scene / Fog ----
    S.scene = new THREE.Scene();
    S.scene.fog = new THREE.Fog(0xa9dcff, 95, 520);

    // ---- Camera ----
    S.camera = new THREE.PerspectiveCamera(45, size.w / size.h, 0.5, 1400);

    // ---- 日夜循環（必須在 scene.fog 之後建立）----
    S.cycle = new DayNightCycle(S.scene, S.renderer, {
      period: 15,
      startT: 0.05,
      shadowMapSize: tiny ? 512 : 1024
    });

    // ---- 世界 ----
    S.leafPreset = tiny ? 0 : 1;
    S.world = new TokyoIslandWorld(S.scene, {
      maxLeaves: MAX_LEAVES,
      leafCount: LEAF_PRESETS[S.leafPreset].n,
      clouds: tiny ? 5 : 7
    });

    // ---- 相機控制 ----
    S.controls = new OrbitControl(S.camera, canvas, {
      targetY: 5.5, radius: 52, azimuth: 0.8, polar: 1.1,
      autoRotate: true, autoRotateSpeed: 0.075, idleDelay: 3.5
    });

    S.audio = new AmbientAudio();

    bindUI();
    onResize();
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) new ResizeObserver(onResize).observe(app);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 120));
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      loader.hidden = false;
      loader.classList.add('error');
      loaderText.textContent = 'WebGL context 遺失，請重新載入頁面。';
    });

    // 嵌入 iframe 時顯示「在新分頁開啟」
    try {
      if (window.self !== window.top) $('btnOpen').hidden = false;
    } catch (_) { $('btnOpen').hidden = false; }

    loader.hidden = true;
    S.last = performance.now();
    requestAnimationFrame(loop);
  }

  function fail(msg) {
    loader.hidden = false;
    loader.classList.add('error');
    loaderText.textContent = '⚠️ ' + msg;
  }

  function viewportSize() {
    const r = app.getBoundingClientRect();
    return {
      w: Math.max(1, Math.round(r.width || window.innerWidth)),
      h: Math.max(1, Math.round(r.height || window.innerHeight))
    };
  }

  /* =============================================================
   * RWD：尺寸變化時調整 renderer / camera / HUD 版型
   * ============================================================= */
  function onResize() {
    if (!S.renderer) return;
    const { w, h } = viewportSize();
    S.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, S.maxPR));
    S.renderer.setSize(w, h, false);
    S.camera.aspect = w / h;
    S.camera.updateProjectionMatrix();
    fitCamera();

    // HUD 版型：compact（中小）/ tiny（極小預覽，例如 320×200）
    app.classList.toggle('compact', w < 620 || h < 440);
    app.classList.toggle('tiny', w < 420 || h < 280);
  }

  /** 依畫面比例計算能完整容納場景的相機距離（小預覽也看得到全景） */
  function fitCamera() {
    const halfH = 19.5, halfW = 15.5;
    const tanV = Math.tan((S.camera.fov * Math.PI / 180) / 2);
    const dV = halfH / tanV;
    const dH = halfW / (tanV * S.camera.aspect);
    const d = Math.max(dV, dH) * 1.06;
    S.controls.minRadius = Math.max(16, d * 0.40);
    S.controls.maxRadius = Math.max(d * 2.8, 160);
    S.controls.setHomeRadius(d);
  }

  /* =============================================================
   * UI 綁定
   * ============================================================= */
  function bindUI() {
    $('btnSpeed').addEventListener('click', cycleSpeed);
    $('btnPause').addEventListener('click', togglePause);
    $('btnLeaves').addEventListener('click', cycleLeaves);
    $('btnAudio').addEventListener('click', toggleAudio);
    $('btnReset').addEventListener('click', () => S.controls.reset());
    $('btnInfo').addEventListener('click', () => togglePanel());
    $('btnInfoClose').addEventListener('click', () => togglePanel(false));
    $('btnOpen').addEventListener('click', () => window.open(location.href, '_blank'));
    $('statusChip').addEventListener('click', () => toggleDebug());

    window.addEventListener('keydown', (e) => {
      switch (e.key) {
        case ' ': e.preventDefault(); togglePause(); break;
        case 'f': case 'F': cycleSpeed(); break;
        case 'l': case 'L': cycleLeaves(); break;
        case 'm': case 'M': toggleAudio(); break;
        case 'r': case 'R': S.controls.reset(); break;
        case 'd': case 'D': toggleDebug(); break;
        case 'i': case 'I': togglePanel(); break;
        case 'h': case 'H':
          S.hudVisible = !S.hudVisible;
          app.classList.toggle('hud-hidden', !S.hudVisible);
          break;
      }
    });

    updateSpeedUI();
    updateLeafUI();
  }

  function cycleSpeed() {
    S.speedIdx = (S.speedIdx + 1) % SPEEDS.length;
    S.cycle.setSpeed(SPEEDS[S.speedIdx]);
    updateSpeedUI();
  }
  function updateSpeedUI() {
    const b = $('btnSpeed');
    b.querySelector('.lbl').textContent = '×' + SPEEDS[S.speedIdx];
    b.classList.toggle('active', S.speedIdx > 0);
  }
  function togglePause() {
    const paused = S.cycle.togglePause();
    const b = $('btnPause');
    b.querySelector('.ico').textContent = paused ? '▶️' : '⏸';
    b.classList.toggle('active', paused);
  }
  function cycleLeaves() {
    S.leafPreset = (S.leafPreset + 1) % LEAF_PRESETS.length;
    S.world.leaves.setCount(LEAF_PRESETS[S.leafPreset].n);
    S.autoDowngraded = 0;    // 使用者手動指定後，重新給效能偵測機會
    updateLeafUI();
  }
  function updateLeafUI() {
    $('btnLeaves').querySelector('.lbl').textContent = LEAF_PRESETS[S.leafPreset].label;
  }
  function toggleAudio() {
    const on = S.audio.toggle();
    const b = $('btnAudio');
    b.querySelector('.ico').textContent = on ? '🔊' : '🔇';
    b.classList.toggle('active', on);
  }
  function toggleDebug(force) {
    S.debug = force === undefined ? !S.debug : force;
    $('debug').hidden = !S.debug;
  }
  function togglePanel(force) {
    const p = $('infoPanel');
    const show = force === undefined ? p.hidden : force;
    p.hidden = !show;
    $('btnInfo').classList.toggle('active', show);
  }

  /* =============================================================
   * 主迴圈：requestAnimationFrame + deltaTime
   * ============================================================= */
  function loop(now) {
    requestAnimationFrame(loop);

    // deltaTime（秒），上限 50ms：切換分頁回來時不會讓粒子瞬移
    let dt = (now - S.last) / 1000;
    S.last = now;
    if (!(dt > 0)) dt = 0.016;
    dt = Math.min(dt, 0.05);
    S.clock += dt;

    // 1) 日夜循環（回傳當前狀態供其他系統使用）
    const state = S.cycle.update(dt, S.clock);
    // 2) 世界（島浮動、景點亮燈、楓葉物理、雲層）
    S.world.update(dt, S.clock, state);
    // 3) 相機（拖曳中場景依然持續動畫）
    S.controls.update(dt);
    // 4) 音效
    S.audio.update(dt, state);

    S.renderer.render(S.scene, S.camera);

    monitor(dt, state);
  }

  /* =============================================================
   * FPS 監測 + 自動降級（確保長時間 / 低階裝置仍流暢）
   * ============================================================= */
  function monitor(dt, state) {
    S.frames++;
    S.fpsAccum += dt;
    if (S.fpsAccum >= 0.4) {
      S.fps = S.frames / S.fpsAccum;
      S.frames = 0; S.fpsAccum = 0;
      updateHud(state);
    }

    // 連續 3 秒平均 < 38fps → 降低楓葉密度；再低則關閉陰影
    // 前 5 秒不計（shader 編譯 / 貼圖上傳的暖機期），分頁隱藏時也不計
    S.perfWindow += dt; S.perfFrames++;
    if (S.perfWindow >= 3) {
      const avg = S.perfFrames / S.perfWindow;
      const valid = S.clock > 5 && !document.hidden;
      S.perfWindow = 0; S.perfFrames = 0;
      if (valid && avg < 38 && S.autoDowngraded < 2) {
        S.autoDowngraded++;
        if (S.leafPreset > 0) {
          S.leafPreset--;
          S.world.leaves.setCount(LEAF_PRESETS[S.leafPreset].n);
          updateLeafUI();
        } else if (S.renderer.shadowMap.enabled) {
          S.renderer.shadowMap.enabled = false;
          S.cycle.sunLight.castShadow = false;
          S.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
        }
      }
    }
  }

  let lastPhase = '';
  function updateHud(state) {
    $('fpsLabel').textContent = Math.round(S.fps) + ' fps';
    $('leafLabel').textContent = '🍁 ' + S.world.leaves.count;
    $('phaseBar').style.width = (state.t * 100).toFixed(1) + '%';
    if (state.phaseName !== lastPhase) {
      lastPhase = state.phaseName;
      $('phaseName').textContent = state.phaseName;
      $('phaseIcon').textContent = state.icon;
    }
    if (S.debug) {
      const info = S.renderer.info;
      $('debug').innerHTML =
        'fps <b>' + Math.round(S.fps) + '</b> · draw <b>' + info.render.calls + '</b>' +
        ' · tri <b>' + (info.render.triangles / 1000).toFixed(1) + 'k</b><br>' +
        '🍁 <b>' + S.world.leaves.count + '</b>/' + S.world.leaves.max +
        ' · 池 <b>' + S.world.leaves.max + '</b><br>' +
        'cycle t=<b>' + state.t.toFixed(3) + '</b> ×' + SPEEDS[S.speedIdx] +
        ' · 燈 <b>' + state.lightLevel.toFixed(2) + '</b><br>' +
        'sunY <b>' + state.sunElev.toFixed(2) + '</b> · shadow ' +
        (S.renderer.shadowMap.enabled ? 'on' : 'off') +
        ' · three r' + (THREE.REVISION || '?');
    }
  }

  /* ---------------- 啟動 ---------------- */
  window.ThreeReady.then(() => {
    try {
      init();
    } catch (err) {
      console.error(err);
      fail('初始化失敗：' + err.message);
    }
  }).catch(() => { /* boot.js 已顯示錯誤訊息 */ });
})();
