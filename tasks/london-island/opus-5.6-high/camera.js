'use strict';
/* ------------------------------------------------------------------
 * camera.js — OrbitRig：自行實作的環繞鏡頭
 *
 * 左右拖曳 → 方位角（可無限旋轉，放手後有慣性）；上下拖曳 → 小幅仰角；
 * 滾輪 / 雙指 → 縮放。拖曳只改「目標值」，實際角度每幀以指數阻尼追上，
 * 因此拖曳與場景動畫共用同一個 requestAnimationFrame，永遠不會互相阻塞。
 * ---------------------------------------------------------------- */

class OrbitRig {
  constructor(camera, element, { onTap } = {}) {
    this.camera = camera;
    this.el = element;
    this.onTap = onTap;
    this.az = this.azGoal = 0.12;
    this.el0 = this.elGoal = 0.2;
    this.zoom = this.zoomGoal = 1;
    this.velocity = 0;
    this.idle = 0;
    this.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.target = new THREE.Vector3(0, 4.9, 0);
    this.distance = 72;
    this.bottomInset = 0; // 底部控制列佔畫面高度的比例，用來把主體上移
    this.pointers = new Map();
    this.embedded = window.self !== window.top;
    this.bind();
  }

  bind() {
    const el = this.el;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) { this.moved = 0; this.velocity = 0; this.lastMove = performance.now(); }
      if (this.pointers.size === 2) this.pinch = this.pinchDistance();
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (this.pointers.size === 1) {
        // 拖過整個畫面寬度 ≈ 轉 230°，小預覽與大螢幕手感一致
        const k = 4 / Math.max(260, el.clientWidth);
        this.azGoal -= dx * k;
        this.elGoal = MathX.clamp(this.elGoal + dy * k * 0.55, -0.1, 1.05);
        const now = performance.now(), dt = Math.max(8, now - this.lastMove) / 1000;
        this.velocity = MathX.lerp(this.velocity, (-dx * k) / dt, 0.35);
        this.lastMove = now;
        this.moved += Math.abs(dx) + Math.abs(dy);
      } else if (this.pointers.size === 2) {
        const d = this.pinchDistance();
        this.setZoom(this.zoomGoal * (this.pinch / Math.max(1, d)));
        this.pinch = d; this.moved = 99;
      }
      this.idle = 0;
    });
    const up = (e) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.pointers.size) return;
      el.classList.remove('dragging');
      if (performance.now() - this.lastMove > 90) this.velocity = 0; // 停住後才放手 → 不甩動
      if (e.type === 'pointerup' && this.moved < 6 && this.onTap) {
        const r = el.getBoundingClientRect();
        this.onTap(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => {
      // 內嵌於 gallery 時把滾輪留給外層頁面捲動，按住 Ctrl/⌘ 才縮放
      if (this.embedded && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this.setZoom(this.zoomGoal * Math.exp(MathX.clamp(e.deltaY, -120, 120) * 0.0013));
    }, { passive: false });
  }

  pinchDistance() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  setZoom(z) { this.zoomGoal = MathX.clamp(z, 0.36, 1.35); this.idle = 0; }
  nudge(az, el) { this.azGoal += az; this.elGoal = MathX.clamp(this.elGoal + el, -0.1, 1.05); this.idle = 0; }

  update(dt) {
    this.idle += dt;
    if (!this.pointers.size) {
      this.azGoal += this.velocity * dt;               // 慣性
      this.velocity *= Math.exp(-dt * 3.2);
      if (this.autoRotate && this.idle > 5) this.azGoal += dt * 0.035 * MathX.clamp((this.idle - 5) / 3);
    }
    this.az = MathX.damp(this.az, this.azGoal, 11, dt);
    this.el0 = MathX.damp(this.el0, this.elGoal, 9, dt);
    this.zoom = MathX.damp(this.zoom, this.zoomGoal, 7, dt);

    // 依畫面比例決定距離：確保整座島（半寬 25、塔尖到島底半高約 19.6）都在視野內
    const cam = this.camera, tan = Math.tan((cam.fov * Math.PI) / 360);
    const fitV = 19.6 / tan / (1 - this.bottomInset * 0.72), fitH = 26 / (tan * cam.aspect);
    const d = (this.distance = Math.max(fitV, fitH) * this.zoom);
    const shift = this.bottomInset * d * tan * 0.8;
    const ce = Math.cos(this.el0), ty = this.target.y * MathX.lerp(1.5, 1, MathX.clamp(this.zoom)) - shift;
    cam.position.set(Math.sin(this.az) * ce * d, ty + Math.sin(this.el0) * d, Math.cos(this.az) * ce * d);
    cam.lookAt(0, ty, 0);
  }
}
