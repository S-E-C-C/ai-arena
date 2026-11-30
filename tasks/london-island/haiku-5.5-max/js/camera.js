/* =============================================================================
 * camera.js — OrbitController：自訂軌道相機（不依賴 OrbitControls）
 * -----------------------------------------------------------------------------
 * 相機位置 = target + 球座標(azimuth, elevation, distance)
 *   azimuth   方位角：水平拖曳改變它 → 繞島旋轉（左右拖曳的核心）
 *   elevation 仰角：垂直拖曳改變它，夾在 [MIN_ELEV, MAX_ELEV]
 *   distance  = baseDistance × zoom；baseDistance 由 main.js 依視窗比例計算
 * 互動細節
 *   - 使用 Pointer Events，滑鼠 / 觸控 / 觸控筆共用同一套程式碼
 *   - 放開拖曳後保留慣性速度，並以指數衰減（exp(-k·dt)）逐漸停下
 *   - 閒置 4 秒後自動慢速環繞（可由 R 鍵切換）
 *   - 鍵盤 ← → / A D 旋轉；Ctrl + 滾輪、雙指捏合縮放
 *   - 相機更新使用真實時間 dt，因此「暫停時間」時仍可以轉動視角
 * ========================================================================== */
'use strict';

class OrbitController {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3(0, -0.6, 0);
    this.azimuth = 0;
    this.elevation = MathUtil.degToRad(13);
    this.minElevation = MathUtil.degToRad(4);
    this.maxElevation = MathUtil.degToRad(40);
    this.baseDistance = 48;
    this.zoom = 1;
    this.autoRotate = true;
    this.autoSpeed = 0.12;         // rad/s
    this.rotateSpeed = 0.0075;     // rad / 像素（水平拖曳）
    this.tiltSpeed = 0.003;        // rad / 像素（垂直拖曳）
    this._velocity = 0;            // rad/s，慣性速度
    this._idle = 0;                // 距離上次互動的秒數
    this._pointers = new Map();    // pointerId -> {x, y}
    this._drag = null;             // {x, y, time}
    this._pinchDist = 0;
    this._keys = { left: false, right: false };
    this._bind();
    this._apply();
  }

  _bind() {
    const d = this.dom;
    d.style.touchAction = 'none';   // 觸控拖曳時不捲動頁面（嵌入 iframe 時很重要）
    d.addEventListener('pointerdown', (e) => this._onDown(e));
    d.addEventListener('pointermove', (e) => this._onMove(e));
    d.addEventListener('pointerup', (e) => this._onUp(e));
    d.addEventListener('pointercancel', (e) => this._onUp(e));
    d.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this._onKey(e, true));
    window.addEventListener('keyup', (e) => this._onKey(e, false));
  }

  _onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* 某些瀏覽器不支援，忽略 */ }
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._idle = 0;
    if (this._pointers.size === 1) {
      this._drag = { x: e.clientX, y: e.clientY, time: performance.now() };
      this._velocity = 0;
    } else if (this._pointers.size === 2) {
      this._pinchDist = this._pointerDistance();
    }
  }

  _onMove(e) {
    if (!this._pointers.has(e.pointerId)) return;
    const prev = this._pointers.get(e.pointerId);
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this._pointers.size === 1 && this._drag) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      const now = performance.now();
      const dt = Math.max(1, now - this._drag.time) / 1000;
      // 水平拖曳 → 方位角；垂直拖曳 → 仰角（夾在範圍內）
      this.azimuth -= dx * this.rotateSpeed;
      this.elevation = MathUtil.clamp(this.elevation + dy * this.tiltSpeed,
        this.minElevation, this.maxElevation);
      const instant = (-dx * this.rotateSpeed) / dt;
      this._velocity = this._velocity * 0.5 + instant * 0.5;   // 平滑化的速度估計
      this._drag = { x: e.clientX, y: e.clientY, time: now };
    } else if (this._pointers.size >= 2) {
      // 雙指捏合：距離變大 → 拉近（zoom 變小）
      const dist = this._pointerDistance();
      if (this._pinchDist > 0 && dist > 0) this._setZoom(this.zoom * (this._pinchDist / dist));
      this._pinchDist = dist;
    }
  }

  _onUp(e) {
    if (!this._pointers.has(e.pointerId)) return;
    this._pointers.delete(e.pointerId);
    if (this._pointers.size === 0) {
      // 停頓超過 120ms 才放開 → 沒有慣性
      if (this._drag && performance.now() - this._drag.time > 120) this._velocity = 0;
      this._drag = null;
    }
    this._pinchDist = 0;
  }

  _pointerDistance() {
    const pts = Array.from(this._pointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  _onWheel(e) {
    if (!e.ctrlKey) return;               // 一般滾動不攔截，避免干擾嵌入頁面的捲動
    e.preventDefault();
    this._setZoom(this.zoom * Math.exp(e.deltaY * 0.002));
  }

  _onKey(e, down) {
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') this._keys.left = down;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') this._keys.right = down;
    if (down && (this._keys.left || this._keys.right)) this._idle = 0;
  }

  _setZoom(z) { this.zoom = MathUtil.clamp(z, 0.6, 1.5); }

  /** 依視窗比例設定基準距離（由 main.js 呼叫） */
  setBaseDistance(d) { this.baseDistance = d; }

  reset() {
    this.azimuth = 0;
    this.elevation = MathUtil.degToRad(13);
    this.zoom = 1;
    this._velocity = 0;
  }

  get interacting() { return this._pointers.size > 0; }

  /** 每幀呼叫（dt 為真實時間）：慣性、閒置自動旋轉、鍵盤旋轉，最後更新相機 */
  update(dt) {
    if (this._keys.left) this.azimuth += 1.1 * dt;
    if (this._keys.right) this.azimuth -= 1.1 * dt;
    if (this._pointers.size === 0) {
      this.azimuth += this._velocity * dt;
      this._velocity *= Math.exp(-dt * 4.0);     // 慣性指數衰減
      if (Math.abs(this._velocity) < 1e-3) this._velocity = 0;
      this._idle += dt;
      if (this.autoRotate && this._idle > 4 && !this._keys.left && !this._keys.right) {
        this.azimuth += this.autoSpeed * dt;
      }
    }
    this._apply();
  }

  _apply() {
    const dist = this.baseDistance * this.zoom;
    const el = this.elevation, az = this.azimuth;
    const cosEl = Math.cos(el);
    this.camera.position.set(
      this.target.x + Math.sin(az) * cosEl * dist,
      this.target.y + Math.sin(el) * dist,
      this.target.z + Math.cos(az) * cosEl * dist);
    this.camera.lookAt(this.target);
  }
}
