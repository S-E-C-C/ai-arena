/**
 * camera.js — 環繞相機
 * ---------------------------------------------------------------------------
 * 自行實作的 orbit 控制（Pointer Events：滑鼠、觸控、筆共用一套邏輯）。
 *
 *   左右拖曳 → 方位角 azimuth      上下拖曳 → 俯仰角 pitch（限制在地平線附近到高空俯視）
 *   滾輪 / 雙指 → 距離              放開後保留慣性；閒置數秒後鏡頭以極小幅度緩慢擺盪
 *
 * 輸入事件只改「目標值」，真正的相機位置在每幀 update(dt) 裡以指數趨近追上，
 * 所以拖曳期間渲染與動畫完全不受影響，也與幀率無關。
 */
(function (TI) {
  'use strict';

  const { clamp, damp, smoothstep } = TI.math;

  const HOME = Object.freeze({ azimuth: TI.CONFIG.CAMERA_AZIMUTH, pitch: 0.215, zoom: 1 });
  const PITCH_RANGE = [-0.02, 1.05];
  const ZOOM_RANGE = [0.36, 1.45];
  const IDLE_DELAY = 3.5;

  class OrbitRig {
    /**
     * @param {THREE.PerspectiveCamera} camera
     * @param {HTMLElement} element 接收指標事件的元素
     * @param {boolean} embedded 是否在 iframe 內（影響滾輪與觸控捲動的行為）
     */
    constructor(camera, element, { embedded = false, reducedMotion = false } = {}) {
      this.camera = camera;
      this.element = element;
      this.embedded = embedded;
      this.swayAmount = reducedMotion ? 0 : 1;
      this.target = new THREE.Vector3(0, 2.35, 0);

      this.azimuth = HOME.azimuth - 0.5; // 開場由側面緩緩轉入主視角
      this.pitch = HOME.pitch + 0.12;
      this.zoom = HOME.zoom * 1.18;
      this.goal = { ...HOME };

      this._distance = 40;
      this._velocity = 0; // 方位角慣性（rad/s）
      this._idle = 0;
      this._sway = 0; // 目前擺盪權重 0..1
      this._swayAzimuth = 0;
      this._pointers = new Map();
      this._pinch = 0;
      this._lastMove = 0;
      /** 使用者第一次拖曳時通知 HUD 收起提示 */
      this.onFirstDrag = null;

      // 嵌入時保留「上下滑動＝捲動外層頁面」，左右滑動才旋轉；獨立分頁則全部接管
      element.style.touchAction = embedded ? 'pan-y' : 'none';
      this._bind();
    }

    get dragging() {
      return this._pointers.size > 0;
    }

    /** 鏡頭與島中心的距離 */
    get distance() {
      return this._distance * this.zoom;
    }

    _bind() {
      const on = (type, handler, options) => this.element.addEventListener(type, handler, options);
      on('pointerdown', (e) => this._down(e));
      on('pointermove', (e) => this._move(e));
      on('pointerup', (e) => this._up(e));
      on('pointercancel', (e) => this._up(e));
      on('lostpointercapture', (e) => this._up(e));
      on('wheel', (e) => this._wheel(e), { passive: false });
      on('contextmenu', (e) => e.preventDefault());
    }

    _wake() {
      // 把當下的擺盪量併入目標角度再歸零，抓住畫面的瞬間才不會跳動
      this.azimuth += this._swayAzimuth;
      this.goal.azimuth += this._swayAzimuth;
      this._swayAzimuth = 0;
      this._sway = 0;
      this._idle = 0;
    }

    _down(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this._wake();
      this._velocity = 0;
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        this.element.setPointerCapture(e.pointerId); // 拖出畫布（或 iframe）之外仍持續收到事件
      } catch {
        // 指標已失效（例如由程式模擬的事件）：少了捕捉，仍可在畫布內拖曳
      }
      this.element.classList.add('is-dragging');
      if (this._pointers.size === 2) this._pinch = this._spread();
    }

    _move(e) {
      const p = this._pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      this._idle = 0;

      if (this._pointers.size === 2) {
        const spread = this._spread();
        if (this._pinch > 0) this.zoomBy(this._pinch / spread);
        this._pinch = spread;
        return;
      }
      // 以畫面寬度正規化：320px 的嵌入預覽與 4K 螢幕，拖過整個畫面都轉約 190°
      const width = Math.max(240, this.element.clientWidth);
      const turn = (-dx / width) * 3.3;
      this.goal.azimuth += turn;
      this.goal.pitch = clamp(this.goal.pitch + (dy / width) * 1.9, PITCH_RANGE[0], PITCH_RANGE[1]);

      const now = e.timeStamp;
      const dt = Math.max(8, now - this._lastMove) / 1000;
      this._lastMove = now;
      this._velocity = damp(this._velocity, turn / dt, 14, Math.min(dt, 0.1));
      if (this.onFirstDrag && Math.abs(dx) + Math.abs(dy) > 1) {
        this.onFirstDrag();
        this.onFirstDrag = null;
      }
    }

    _up(e) {
      if (!this._pointers.delete(e.pointerId)) return;
      if (this._pointers.size === 0) {
        this.element.classList.remove('is-dragging');
        // 停住超過 80ms 才放開，視為刻意定格，不套用慣性
        if (e.timeStamp - this._lastMove > 80) this._velocity = 0;
        this._velocity = clamp(this._velocity, -2.6, 2.6);
      }
      this._pinch = 0;
    }

    _wheel(e) {
      // 嵌入在別人的頁面裡時，不攔截一般滾輪，避免使用者捲不動外層頁面
      if (this.embedded && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this._idle = 0;
      this.zoomBy(Math.exp(clamp(e.deltaY, -120, 120) * 0.0012));
    }

    _spread() {
      const [a, b] = [...this._pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y) || 1;
    }

    /* ---------------------------------------------------------------- 對外操作（鍵盤 / 按鈕） */

    nudge(azimuth, pitch = 0) {
      this._wake();
      this.goal.azimuth += azimuth;
      this.goal.pitch = clamp(this.goal.pitch + pitch, PITCH_RANGE[0], PITCH_RANGE[1]);
    }

    zoomBy(factor) {
      this.goal.zoom = clamp(this.goal.zoom * factor, ZOOM_RANGE[0], ZOOM_RANGE[1]);
    }

    reset() {
      this._wake();
      this._velocity = 0;
      // 走最短路徑回到主視角
      const turns = Math.round((this.goal.azimuth - HOME.azimuth) / (Math.PI * 2));
      Object.assign(this.goal, HOME, { azimuth: HOME.azimuth + turns * Math.PI * 2 });
    }

    /**
     * 依畫面比例計算「剛好框住整座島」的距離。
     * @param {number} [o.lift] 將畫面內容往上推的比例（讓出底部控制列的空間）
     * @param {number} [o.margin] 垂直方向的留白倍率
     */
    resize(width, height, { lift = 0, margin = 1 } = {}) {
      const { camera } = this;
      const aspect = width / height;
      camera.aspect = aspect;
      const t = Math.tan((camera.fov * Math.PI) / 360);
      const fitHeight = (12.7 * margin) / t;
      const fitWidth = 13.6 / (t * aspect);
      this._distance = Math.max(fitHeight, fitWidth) + 2.5;
      camera.setViewOffset(width, height, 0, Math.round(height * lift), width, height);
      camera.updateProjectionMatrix();
    }

    update(dt, time) {
      if (!this.dragging) {
        this._idle += dt;
        this.goal.azimuth += this._velocity * dt;
        this._velocity = damp(this._velocity, 0, 2.6, dt);
      }
      this._sway = damp(this._sway, this._idle > IDLE_DELAY ? this.swayAmount : 0, 0.6, dt);
      this._swayAzimuth = this._sway * 0.15 * Math.sin(time * 0.17);

      const follow = this.dragging ? 16 : 5;
      this.azimuth = damp(this.azimuth, this.goal.azimuth, follow, dt);
      this.pitch = damp(this.pitch, this.goal.pitch, follow, dt);
      this.zoom = damp(this.zoom, this.goal.zoom, 5, dt);

      const a = this.azimuth + this._swayAzimuth;
      const p = this.pitch + this._sway * 0.018 * Math.sin(time * 0.13 + 1);
      const d = this.distance;
      // 拉近時把視線焦點抬高到塔身中段，避免只看到草地
      const focus = this.target.y + 1.4 * (1 - smoothstep(0.4, 0.95, this.zoom));
      this.camera.position.set(Math.sin(a) * Math.cos(p) * d, focus + Math.sin(p) * d, Math.cos(a) * Math.cos(p) * d);
      this.camera.lookAt(0, focus, 0);
    }
  }

  TI.OrbitRig = OrbitRig;
})(window.TI);
