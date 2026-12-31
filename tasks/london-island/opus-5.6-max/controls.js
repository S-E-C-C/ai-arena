/**
 * controls.js — 自行實作的環繞鏡頭（不依賴 OrbitControls）
 * ------------------------------------------------------------------
 * 鏡頭位置以球座標（方位角 az、仰角 el、距離 radius）表示，永遠看向小島中心。
 *
 *   拖曳   Pointer Events 同時處理滑鼠、觸控與手寫筆；水平位移 → az，垂直位移 → el
 *   慣性   放開後以最後的角速度繼續滑行並指數衰減
 *   緩動   畫面上的角度以 damp() 逼近目標角度，與幀率無關
 *   縮放   滾輪或雙指；嵌入小卡片時需先點過場景，才不會攔截外層頁面的捲動
 *   閒置   無操作 4 秒後鏡頭以目前角度為中心緩慢擺動，任何操作都會立刻中止
 *
 * 拖曳只改變幾個數字，真正的更新都在 requestAnimationFrame 主迴圈裡，
 * 所以拖曳過程中場景動畫不會停頓。
 */
(function (LI) {
  'use strict';
  const { clamp, damp, lerp, smoothstep } = LI.math;
  const DEG = Math.PI / 180;

  const HOME = { az: 3 * DEG, el: 15 * DEG, zoom: 1 };
  const EL_MIN = -14 * DEG, EL_MAX = 68 * DEG;
  const ZOOM_MIN = 0.42, ZOOM_MAX = 1.6;

  class OrbitController {
    constructor(camera, element) {
      this.camera = camera;
      this.element = element;
      this.target = new THREE.Vector3(0, 0.4, 0);

      this.az = HOME.az - 0.62;           // 開場：由側面遠處緩緩推近到預設視角
      this.el = HOME.el + 0.2;
      this.zoom = 1.42;
      this.goal = { ...HOME };
      this.speed = { az: 0, el: 0 };
      this.ease = 1.7;                    // 緩動速率；使用者操作後會變得更跟手

      this.pointers = new Map();
      this.moved = 0;
      this.idle = 99;
      this.sway = 0;
      this.autoRotate = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      this.compact = false;
      this.engaged = false;
      this.fitRadius = 58;
      this.onTap = null;

      const on = (type, fn, opt) => element.addEventListener(type, fn, opt);
      on('pointerdown', (e) => this.down(e));
      on('pointermove', (e) => this.move(e));
      on('pointerup', (e) => this.up(e));
      on('pointercancel', (e) => this.up(e));
      on('lostpointercapture', (e) => this.up(e));
      on('wheel', (e) => this.wheel(e), { passive: false });
      on('contextmenu', (e) => e.preventDefault());
      on('mouseleave', () => { if (!this.pointers.size) this.engaged = false; });
    }

    get dragging() { return this.pointers.size > 0; }
    get radius() { return this.fitRadius * this.zoom; }

    /** 使用者有動作：停止自動擺動、把擺動的偏移量併入目標，避免鏡頭回彈 */
    touch() {
      if (this.sway) { this.goal.az = this.az; this.sway = 0; }
      this.idle = 0;
      this.ease = 11;
    }

    down(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.touch();
      this.engaged = true;
      if (this.element.setPointerCapture) { try { this.element.setPointerCapture(e.pointerId); } catch (_) { /* 合成事件沒有可捕捉的指標 */ } }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.speed.az = this.speed.el = 0;
      this.moved = this.pointers.size > 1 ? 99 : 0;
      this.pinch = 0;
      this.element.classList.add('is-dragging');
    }

    move(e) {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this.idle = 0;
      if (this.pointers.size === 2) { // 雙指縮放
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinch) this.goal.zoom = clamp(this.goal.zoom * (this.pinch / Math.max(d, 1)), ZOOM_MIN, ZOOM_MAX);
        this.pinch = d;
        return;
      }
      this.moved += Math.abs(dx) + Math.abs(dy);
      // 拖曳靈敏度：畫面短邊為基準；小尺寸嵌入時設下限，避免輕輕一拖就轉過頭
      const k = 3.3 / Math.max(Math.min(this.element.clientWidth, this.element.clientHeight), 340);
      const vx = -dx * k, vy = dy * k * 0.8;
      this.goal.az += vx;
      this.goal.el = clamp(this.goal.el + vy, EL_MIN, EL_MAX);
      const now = e.timeStamp || performance.now(), dt = clamp((now - (this.stamp || now)) / 1000, 0.004, 0.05);
      this.stamp = now;
      this.speed.az = lerp(this.speed.az, vx / dt, 0.45);
      this.speed.el = lerp(this.speed.el, vy / dt, 0.45);
    }

    up(e) {
      if (!this.pointers.delete(e.pointerId)) return;
      this.pinch = 0;
      if (this.pointers.size) return;
      this.element.classList.remove('is-dragging');
      if (performance.now() - (this.stamp || 0) > 90) this.speed.az = this.speed.el = 0; // 停住後才放開就不滑行
      this.speed.az = clamp(this.speed.az, -5, 5);
      this.speed.el = clamp(this.speed.el, -2, 2);
      if (this.moved < 6 && e.type === 'pointerup' && this.onTap) this.onTap(e.clientX, e.clientY);
    }

    wheel(e) {
      if (this.compact && !this.engaged && !e.ctrlKey) return; // 交還給外層頁面捲動
      e.preventDefault();
      this.touch();
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.goal.zoom = clamp(this.goal.zoom * Math.exp(clamp(px, -160, 160) * (e.ctrlKey ? 0.006 : 0.0012)), ZOOM_MIN, ZOOM_MAX);
    }

    /** 鍵盤操作 */
    nudge(daz, del, dzoom = 0) {
      this.touch();
      this.goal.az += daz;
      this.goal.el = clamp(this.goal.el + del, EL_MIN, EL_MAX);
      this.goal.zoom = clamp(this.goal.zoom * (1 + dzoom), ZOOM_MIN, ZOOM_MAX);
    }

    reset() {
      const turn = Math.round((this.az - HOME.az) / (Math.PI * 2)) * Math.PI * 2; // 走最短路徑回到正面
      this.goal = { az: HOME.az + turn, el: HOME.el, zoom: HOME.zoom };
      this.speed.az = this.speed.el = 0;
      this.sway = 0;
      this.idle = 0;
      this.ease = 3.2;
    }

    /** 依長寬比決定鏡頭距離，任何比例都能看到整座小島 */
    fit(width, height) {
      const aspect = width / Math.max(height, 1), half = Math.tan((this.camera.fov * DEG) / 2);
      this.fitRadius = Math.max(58, 25.8 / (half * aspect));
      this.compact = width <= 680 || height <= 340; // 與 style.css 的精簡版斷點一致
    }

    update(dt) {
      const g = this.goal, s = this.speed;
      if (!this.dragging) {
        this.idle += dt;
        g.az += s.az * dt;                       // 慣性滑行
        g.el = clamp(g.el + s.el * dt, EL_MIN, EL_MAX);
        s.az = damp(s.az, 0, 3.4, dt);
        s.el = damp(s.el, 0, 5, dt);
      }
      let swayAngle = 0;
      if (this.autoRotate && this.idle > 4) {
        this.sway += dt;
        swayAngle = Math.sin(this.sway * 0.17) * 0.42 * smoothstep(0, 3, this.sway);
      }
      const ease = this.idle > 4 ? Math.min(this.ease, 2.2) : this.ease;
      this.az = damp(this.az, g.az + swayAngle, ease, dt);
      this.el = damp(this.el, g.el, ease, dt);
      this.zoom = damp(this.zoom, g.zoom, Math.min(ease, 7), dt);

      const r = this.radius, c = Math.cos(this.el);
      this.camera.position.set(
        this.target.x + Math.sin(this.az) * c * r,
        this.target.y + Math.sin(this.el) * r,
        this.target.z + Math.cos(this.az) * c * r
      );
      // 拉近時視線略往上抬，讓大笨鐘保持在畫面中央
      const lift = smoothstep(0.95, 0.5, this.zoom) * 2.6;
      this.camera.lookAt(this.target.x, this.target.y + lift, this.target.z);
      this.camera.updateMatrixWorld();
    }
  }

  LI.OrbitController = OrbitController;
})(window.LondonIsland);
