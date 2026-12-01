'use strict';
/* =========================================================================
 * camera.js — CameraRig: a small self-written orbit controller
 *
 *   • Horizontal drag  → azimuth (the main interaction required)
 *   • Vertical drag    → gentle tilt, clamped so the island stays framed
 *   • Wheel / pinch    → zoom (clamped)
 *   • Arrow keys       → nudge (via UI)
 *   • Inertia: the last drag velocity keeps spinning and decays
 *     exponentially after release.
 *   • Idle auto-rotate kicks in after a few seconds without input.
 *   • fit(aspect) recomputes the base distance so the whole island fits in
 *     any aspect ratio — from a 320×200 iframe to a tall phone screen.
 *
 * Pointer Events + setPointerCapture handle mouse, touch and pen uniformly;
 * the animation loop never stops while dragging (input only writes state,
 * the render loop consumes it).
 * ========================================================================= */

class CameraRig {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3(0, 2.0, 1.5);
    this.azimuth = 0.62;
    this.polar = 1.2;            // radians from +Y
    this.zoom = 1;
    this.zoomSmooth = 1;
    this.baseDist = 48;
    this.azVel = 0;
    this.idle = 0;
    this.autoRotate = 0.05;      // rad/s when idle
    this.dragging = false;
    this.onInteract = null;      // callback (UI hides the hint)
    this.pointers = new Map();
    this._pinchDist = 0;
    this._pinchZoom = 1;
    this._lastMoveT = 0;
    this._bind();
  }

  _bind() {
    const el = this.dom;
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.dragging = true;
      this.azVel = 0;
      this.idle = 0;
      el.classList.add('dragging');
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this._pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        this._pinchZoom = this.zoom;
      }
      if (this.onInteract) this.onInteract();
    });

    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this.idle = 0;
      if (this.pointers.size === 1) {
        // Rotation speed scales with element width so a full-width drag
        // gives the same turn on a tiny iframe and a big monitor.
        const k = (Math.PI * 1.5) / Math.max(320, el.clientWidth);
        const dAz = -dx * k;
        this.azimuth += dAz;
        this.polar = clamp(this.polar - dy * k * 0.5, 0.78, 1.42);
        const now = performance.now();
        const dtm = Math.max(1, now - this._lastMoveT) / 1000;
        this._lastMoveT = now;
        // low-pass the instantaneous velocity for a smooth fling
        this.azVel = lerp(this.azVel, clamp(dAz / dtm, -6, 6), 0.4);
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this._pinchDist > 0) this.zoom = clamp(this._pinchZoom * (this._pinchDist / d), 0.55, 1.6);
      }
    });

    const end = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) {
        this.dragging = false;
        el.classList.remove('dragging');
        // no recent movement → no fling
        if (performance.now() - this._lastMoveT > 80) this.azVel = 0;
      } else if (this.pointers.size === 1) {
        this._pinchDist = 0;
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = clamp(this.zoom * Math.exp(e.deltaY * 0.0011), 0.55, 1.6);
      this.idle = 0;
      if (this.onInteract) this.onInteract();
    }, { passive: false });
  }

  nudge(rad) {
    this.azVel = rad * 3;
    this.idle = 0;
    if (this.onInteract) this.onInteract();
  }

  /** Choose a distance that keeps the island (~±20 wide, ~34 tall) in view. */
  fit(aspect) {
    const vHalf = (this.camera.fov * DEG) / 2;
    const hHalf = Math.atan(Math.tan(vHalf) * aspect);
    const needW = 20.5, needH = 15;
    this.baseDist = Math.max(needH / Math.tan(vHalf), needW / Math.tan(hHalf));
  }

  update(dt) {
    this.idle += dt;
    if (!this.dragging) {
      // Inertia: exponential decay of the fling velocity.
      this.azimuth += this.azVel * dt;
      this.azVel *= Math.exp(-3.2 * dt);
      if (Math.abs(this.azVel) < 0.001) this.azVel = 0;
      // Idle auto-rotate eases in after 4 s.
      this.azimuth += this.autoRotate * smoothstep(4, 7, this.idle) * dt;
    }
    this.azimuth %= TAU;
    this.zoomSmooth = damp(this.zoomSmooth, this.zoom, 8, dt);
    const r = this.baseDist * this.zoomSmooth;
    const sp = Math.sin(this.polar);
    this.camera.position.set(
      this.target.x + sp * Math.sin(this.azimuth) * r,
      this.target.y + Math.cos(this.polar) * r,
      this.target.z + sp * Math.cos(this.azimuth) * r);
    this.camera.lookAt(this.target);
  }
}
