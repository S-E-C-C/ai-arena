/* =============================================================
 * orbit.js — 自行實作的軌道相機控制（不依賴 OrbitControls.js）
 * -------------------------------------------------------------
 * 設計要點
 *  1. 以球座標 (radius, azimuth, polar) 描述相機，target 為島中心。
 *  2. 拖曳 / 滾輪 / 捏合只改變「目標值」(azTarget...)，實際值每幀
 *     以指數平滑追上目標 → 天然阻尼，且與 frame rate 無關。
 *  3. 控制與動畫完全解耦：render loop 一直跑，拖曳中場景持續動畫。
 *  4. Pointer Events 統一處理滑鼠 / 觸控 / 筆，支援雙指捏合縮放。
 *  5. 閒置 idleDelay 秒後自動緩慢旋轉（gallery 預覽時畫面不死）。
 * ============================================================= */

class OrbitControl {
  constructor(camera, dom, opts = {}) {
    this.camera = camera;
    this.dom = dom;

    this.target = new THREE.Vector3(opts.targetX || 0, opts.targetY ?? 5.5, opts.targetZ || 0);

    this.radius = this.radiusTarget = opts.radius ?? 52;
    this.minRadius = opts.minRadius ?? 20;
    this.maxRadius = opts.maxRadius ?? 170;

    this.azimuth = this.azTarget = opts.azimuth ?? 0.75;   // 水平角（左右拖曳）
    this.polar = this.polarTarget = opts.polar ?? 1.12;    // 極角（上下拖曳）
    this.minPolar = 0.30;                                  // 不要飛到正上方
    this.maxPolar = 1.49;                                  // 不要穿到島底下

    this.rotSpeedX = 0.0062;   // 每 px 的水平旋轉量（rad）
    this.rotSpeedY = 0.0042;   // 每 px 的垂直旋轉量（rad）
    this.smooth = 9.0;         // 平滑係數（越大越硬）

    this.autoRotate = opts.autoRotate !== false;
    this.autoRotateSpeed = opts.autoRotateSpeed ?? 0.06; // rad/s
    this.idleDelay = opts.idleDelay ?? 4.0;
    this._idle = this.idleDelay;                          // 一開始就緩慢旋轉

    this.enabled = true;
    this.dragging = false;
    this.userZoomed = false;      // 使用者手動縮放後，resize 不再自動重新取景

    this._home = {
      radius: this.radius, azimuth: this.azimuth, polar: this.polar,
      target: this.target.clone()
    };

    this._pointers = new Map();
    this._pinchDist = 0;
    this._v = new THREE.Vector3();

    this._bind();
    this.applyNow();
  }

  /* ---------------- 事件綁定 ---------------- */
  _bind() {
    const dom = this.dom;
    dom.style.touchAction = 'none';   // 避免觸控時頁面捲動 / 縮放

    this._onDown = (e) => {
      if (!this.enabled) return;
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.dragging = true;
      this._idle = 0;
      dom.classList.add('grabbing');
      if (dom.setPointerCapture) { try { dom.setPointerCapture(e.pointerId); } catch (_) {} }
      if (this._pointers.size === 2) this._pinchDist = this._twoPointerDist();
    };

    this._onMove = (e) => {
      const p = this._pointers.get(e.pointerId);
      if (!p || !this.enabled) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this._idle = 0;

      if (this._pointers.size >= 2) {
        // 雙指捏合 → 縮放
        const d = this._twoPointerDist();
        if (this._pinchDist > 0 && d > 0) {
          this.zoomBy(this._pinchDist / d);
          this.userZoomed = true;
        }
        this._pinchDist = d;
        return;
      }
      // 單指 / 左鍵拖曳 → 旋轉（左右為主，上下調整俯角）
      this.azTarget -= dx * this.rotSpeedX;
      this.polarTarget = THREE.MathUtils.clamp(
        this.polarTarget - dy * this.rotSpeedY, this.minPolar, this.maxPolar
      );
    };

    this._onUp = (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size === 0) {
        this.dragging = false;
        dom.classList.remove('grabbing');
      }
      this._pinchDist = this._pointers.size === 2 ? this._twoPointerDist() : 0;
      this._idle = 0;
    };

    this._onWheel = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      // deltaMode 0=px 1=line 2=page，統一成合理的縮放步進
      const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 100 : 1);
      this.zoomBy(Math.exp(e.deltaY * unit * 0.0012));
      this.userZoomed = true;
      this._idle = 0;
    };

    this._onDblClick = () => this.reset();

    dom.addEventListener('pointerdown', this._onDown);
    // 只掛在 window：事件會從 canvas 冒泡上來，避免同一次移動被處理兩次
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    dom.addEventListener('dblclick', this._onDblClick);
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _twoPointerDist() {
    const it = this._pointers.values();
    const a = it.next().value, b = it.next().value;
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  zoomBy(f) {
    this.radiusTarget = THREE.MathUtils.clamp(this.radiusTarget * f, this.minRadius, this.maxRadius);
  }

  setHomeRadius(r) {
    this._home.radius = r;
    if (!this.userZoomed) this.radiusTarget = r;
  }

  reset() {
    this.azTarget = this._home.azimuth;
    this.polarTarget = this._home.polar;
    this.radiusTarget = this._home.radius;
    this.target.copy(this._home.target);
    this.userZoomed = false;
    this._idle = 0;
  }

  /* ---------------- 每幀更新 ---------------- */
  update(dt) {
    // 閒置自動旋轉：讓 iframe 預覽即使沒人操作也有動態
    this._idle += dt;
    if (this.autoRotate && !this.dragging && this._idle > this.idleDelay) {
      this.azTarget += this.autoRotateSpeed * dt;
    }
    // 指數平滑（frame-rate independent damping）
    const k = 1 - Math.exp(-this.smooth * dt);
    this.azimuth += (this.azTarget - this.azimuth) * k;
    this.polar += (this.polarTarget - this.polar) * k;
    this.radius += (this.radiusTarget - this.radius) * k;
    this.applyNow();
  }

  applyNow() {
    const sp = Math.sin(this.polar), cp = Math.cos(this.polar);
    this._v.set(
      this.radius * sp * Math.sin(this.azimuth),
      this.radius * cp,
      this.radius * sp * Math.cos(this.azimuth)
    ).add(this.target);
    this.camera.position.copy(this._v);
    this.camera.lookAt(this.target);
  }

  dispose() {
    const dom = this.dom;
    dom.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
    dom.removeEventListener('wheel', this._onWheel);
    dom.removeEventListener('dblclick', this._onDblClick);
  }
}

window.OrbitControl = OrbitControl;
