'use strict';
/* ==========================================================================
 * controls.js — 自行實作的環繞相機
 * 以球座標 (theta, phi, zoom) 表示；輸入只改「目標值」，
 * 每幀再用指數阻尼逼近，因此拖曳手感與 frame rate 無關，動畫也不會被輸入打斷。
 * ======================================================================== */
class OrbitRig {
  constructor(camera, element, { embedded = false, autoRotate = true } = {}) {
    this.camera = camera;
    this.element = element;
    this.embedded = embedded;
    this.autoRotate = autoRotate;

    this.home = { theta: 0.2, phi: 1.335, zoom: 1 };
    this.goal = { ...this.home };
    this.now = { ...this.home };
    this.velocity = 0;       // 放手後的水平慣性（rad/s）
    this.idle = 10;          // 距離上次操作的秒數
    this.pointers = new Map();
    this.pinch = 0;
    this.touched = false;
    this.target = new THREE.Vector3(0, 3.4, 0);
    this.fitDistance = 50;

    // 絕對座標事件使用 pointer capture，拖出畫布或 iframe 邊界也不會中斷
    element.addEventListener('pointerdown', (e) => this._down(e));
    element.addEventListener('pointermove', (e) => this._move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      element.addEventListener(type, (e) => this._up(e));
    }
    element.addEventListener('wheel', (e) => this._wheel(e), { passive: false });
    element.addEventListener('dblclick', () => this.reset());
  }

  /** 依畫面比例計算能完整容納小島的距離（橫式看高度，直式看寬度） */
  fit(aspect) {
    const halfV = (this.camera.fov * Math.PI) / 360;
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    const byHeight = 15.6 / Math.tan(halfV);
    const byWidth = 17.2 / Math.tan(halfH);
    this.fitDistance = Math.max(byHeight, byWidth) + 3;
  }

  _down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.touched = true;
    this.element.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.velocity = 0;
    this.lastMove = performance.now();
    this.element.classList.add('is-dragging');
  }

  _move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    this.idle = 0;

    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const gap = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinch) this._zoom(this.pinch / gap);
      this.pinch = gap;
      return;
    }
    // 拖過整個畫面寬度 = 轉約 200°，與 viewport 大小無關，320px 的卡片裡一樣順手
    const perPixel = 3.5 / Math.max(240, this.element.clientWidth);
    const dTheta = -dx * perPixel;
    this.goal.theta += dTheta;
    this.goal.phi = clamp(this.goal.phi - dy * perPixel * 0.55, 0.72, 1.62);

    const now = performance.now();
    const dt = Math.max(0.008, (now - this.lastMove) / 1000);
    this.lastMove = now;
    this.velocity = lerp(this.velocity, clamp(dTheta / dt, -4, 4), 0.35);
  }

  _up(e) {
    if (!this.pointers.delete(e.pointerId)) return;
    this.pinch = 0;
    if (performance.now() - this.lastMove > 90) this.velocity = 0; // 停住才放手 → 不滑行
    if (!this.pointers.size) this.element.classList.remove('is-dragging');
  }

  _wheel(e) {
    // 嵌入 iframe 時，使用者尚未點過場景就不攔截滾輪，避免卡住外層頁面的捲動
    if (this.embedded && !this.touched) return;
    e.preventDefault();
    this._zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0012));
    this.idle = 0;
  }

  _zoom(factor) {
    this.goal.zoom = clamp(this.goal.zoom * factor, 0.45, 1.35);
  }

  nudge(direction) {
    this.goal.theta += direction * 0.3;
    this.idle = 0;
  }

  reset() {
    // 走最短路徑回到初始角度
    const turns = Math.round((this.goal.theta - this.home.theta) / TAU);
    this.goal = { ...this.home, theta: this.home.theta + turns * TAU };
    this.velocity = 0;
    this.idle = 0;
  }

  update(dt) {
    this.idle += dt;
    const { goal, now } = this;
    if (!this.pointers.size) {
      goal.theta += this.velocity * dt;
      this.velocity *= Math.exp(-3.2 * dt);
      // 閒置 3 秒後以緩入方式恢復自動環繞
      if (this.autoRotate) goal.theta += 0.055 * smoothstep(3, 5.5, this.idle) * dt;
    }
    now.theta = damp(now.theta, goal.theta, 11, dt);
    now.phi = damp(now.phi, goal.phi, 9, dt);
    now.zoom = damp(now.zoom, goal.zoom, 7, dt);

    const d = this.fitDistance * now.zoom;
    const s = Math.sin(now.phi);
    this.camera.position.set(
      this.target.x + Math.sin(now.theta) * s * d,
      this.target.y + Math.cos(now.phi) * d,
      this.target.z + Math.cos(now.theta) * s * d
    );
    this.camera.lookAt(this.target);
  }
}
