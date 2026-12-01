/* =====================================================================
 * cameraRig.js — CameraRig: a small hand-written orbit controller.
 *
 *  • Pointer Events (mouse, pen and touch share one code path).
 *  • Horizontal drag → azimuth θ (main requirement); vertical drag → a
 *    clamped polar angle φ; wheel / pinch → zoom factor.
 *  • Rotation speed is normalised by the canvas width, so dragging across
 *    a 320 px iframe turns the island as much as across a 1920 px window.
 *  • Release keeps the measured angular velocity and decays it
 *    exponentially (inertia) — frame-rate independent via exp(-k·dt).
 *  • Idle → gentle auto-rotate eases back in.
 *  • fit(aspect) computes the distance that keeps the island's bounding
 *    sphere inside both the vertical and horizontal FOV (responsive).
 *  The render loop never waits on input, so the scene keeps animating
 *  while the user drags.
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  class CameraRig {
    constructor(camera, dom) {
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 1.6, 0);
      this.theta = 0.55;
      this.phi = 1.2;
      this.minPhi = 0.6;
      this.maxPhi = 1.5;
      this.zoom = 1;
      this.minZoom = 0.5;
      this.maxZoom = 1.6;
      this.fitDistance = 32;
      this.sceneRadius = 12.8;

      this.vTheta = 0;
      this.vPhi = 0;
      this.autoRotate = true;
      this.autoSpeed = 0.08;
      this.idle = 10;
      this.dragging = false;
      this.pointers = new Map();
      this.pinchDist = 0;
      this.onInteract = null;

      this._down = this._down.bind(this);
      this._move = this._move.bind(this);
      this._up = this._up.bind(this);
      this._wheel = this._wheel.bind(this);
      dom.addEventListener('pointerdown', this._down);
      dom.addEventListener('pointermove', this._move);
      dom.addEventListener('pointerup', this._up);
      dom.addEventListener('pointercancel', this._up);
      dom.addEventListener('lostpointercapture', this._up);
      dom.addEventListener('wheel', this._wheel, { passive: false });
      dom.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    _pinchDistance() {
      const it = this.pointers.values();
      const a = it.next().value, b = it.next().value;
      return Math.hypot(a.x - b.x, a.y - b.y);
    }

    _down(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.idle = 0;
      if (this.pointers.size === 1) {
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.lastT = performance.now();
        this.vTheta = this.vPhi = 0;
      } else if (this.pointers.size === 2) {
        this.pinchDist = this._pinchDistance();
      }
      this.dom.classList.add('dragging');
      if (this.onInteract) this.onInteract();
    }

    _move(e) {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      this.idle = 0;

      if (this.pointers.size >= 2) {
        const d = this._pinchDistance();
        if (this.pinchDist > 0 && d > 0) this.zoom = U.clamp(this.zoom * (this.pinchDist / d), this.minZoom, this.maxZoom);
        this.pinchDist = d;
        return;
      }
      if (!this.dragging) return;

      const now = performance.now();
      const dtm = Math.max((now - this.lastT) / 1000, 1 / 240);
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      // one full canvas width of drag ≈ 0.85 turn, independent of size
      const k = (U.TAU * 0.85) / Math.max(this.dom.clientWidth, 280);
      const dTheta = -dx * k;
      const dPhi = -dy * k * 0.6;
      this.theta += dTheta;
      this.phi = U.clamp(this.phi + dPhi, this.minPhi, this.maxPhi);
      // smoothed velocity estimate for release inertia
      this.vTheta = U.lerp(this.vTheta, dTheta / dtm, 0.5);
      this.vPhi = U.lerp(this.vPhi, dPhi / dtm, 0.5);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.lastT = now;
    }

    _up(e) {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) {
        this.dragging = false;
        this.dom.classList.remove('dragging');
        // if the pointer rested before release, don't fling
        if (performance.now() - this.lastT > 80) this.vTheta = this.vPhi = 0;
        this.vTheta = U.clamp(this.vTheta, -4, 4);
        this.vPhi = U.clamp(this.vPhi, -2, 2);
      } else {
        // continue single-finger drag from the remaining pointer
        const rest = this.pointers.values().next().value;
        this.lastX = rest.x;
        this.lastY = rest.y;
        this.lastT = performance.now();
        this.pinchDist = 0;
      }
    }

    _wheel(e) {
      e.preventDefault();
      this.zoom = U.clamp(this.zoom * Math.exp(e.deltaY * 0.0011), this.minZoom, this.maxZoom);
      this.idle = 0;
      if (this.onInteract) this.onInteract();
    }

    /** Keyboard / button nudge (radians of angular velocity). */
    nudge(dTheta) {
      this.vTheta += dTheta;
      this.idle = 0;
    }

    /** Distance at which a sphere of radius sceneRadius fits the frustum. */
    fit(aspect) {
      const vfov = THREE.MathUtils.degToRad(this.camera.fov);
      const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
      const dV = this.sceneRadius / Math.sin(vfov / 2);
      const dH = this.sceneRadius / Math.sin(hfov / 2);
      this.fitDistance = Math.max(dV, dH);
    }

    update(dt) {
      if (!this.dragging) {
        // inertia: exponential decay is frame-rate independent
        this.theta += this.vTheta * dt;
        this.phi = U.clamp(this.phi + this.vPhi * dt, this.minPhi, this.maxPhi);
        const decay = Math.exp(-3.2 * dt);
        this.vTheta *= decay;
        this.vPhi *= decay;
        this.idle += dt;
        if (this.autoRotate && this.idle > 2.5) {
          const ramp = Math.min(1, (this.idle - 2.5) / 2);
          this.theta += this.autoSpeed * ramp * dt;
        }
      }
      const r = this.fitDistance * this.zoom;
      const sp = Math.sin(this.phi);
      this.camera.position.set(
        this.target.x + r * sp * Math.sin(this.theta),
        this.target.y + r * Math.cos(this.phi),
        this.target.z + r * sp * Math.cos(this.theta)
      );
      this.camera.lookAt(this.target);
    }
  }

  TI.CameraRig = CameraRig;
})(window.TI);
