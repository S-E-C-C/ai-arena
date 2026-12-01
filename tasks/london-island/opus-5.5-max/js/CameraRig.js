/* ==========================================================================
 * CameraRig.js — hand-written orbit camera (no OrbitControls dependency).
 *
 *   drag left / right  -> rotate around the island (azimuth)
 *   drag up / down     -> tilt (clamped elevation, can peek under the island)
 *   wheel / pinch      -> zoom, relative to an automatic "fit" distance
 *   release            -> keeps spinning with inertia (exponential decay)
 *   idle 4 s           -> gentle auto-orbit (eases in)
 *
 * Pointer Events give one code path for mouse, touch and pen. The camera is
 * only *updated* inside the render loop, so the scene keeps animating while
 * the user is dragging. The fit distance is recomputed on resize from the
 * narrower field of view, so the whole island stays visible in a 320x200
 * iframe as well as on a portrait phone.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util;

  class CameraRig {
    constructor(camera, dom) {
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 2.4, 0.8);
      this.az = 0.5; // radians, 0 = looking from the south (+z)
      this.polar = 1.12; // radians from the zenith
      this.minPolar = 0.5;
      this.maxPolar = 1.62;
      this.zoom = 1.25; // start slightly out and glide in
      this.zoomTarget = 1;
      this.fitDist = 40;
      this.vAz = 0;
      this.vPolar = 0;
      this.autoRotate = true;
      this.idle = 0;
      this.dragging = false;
      this.pointers = new Map();
      this.pinchDist = 0;
      this.lastT = 0;
      this.onInteract = null;
      this._bind();
    }

    _bind() {
      const el = this.dom;
      el.addEventListener('pointerdown', (e) => this._down(e));
      el.addEventListener('pointermove', (e) => this._move(e));
      el.addEventListener('pointerup', (e) => this._up(e));
      el.addEventListener('pointercancel', (e) => this._up(e));
      el.addEventListener('lostpointercapture', (e) => this._up(e));
      el.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.zoomBy(Math.exp(U.clamp(e.deltaY, -120, 120) * 0.0015));
        this._touch();
      }, { passive: false });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    _touch() {
      this.idle = 0;
      if (this.onInteract) this.onInteract();
    }

    _down(e) {
      try {
        this.dom.setPointerCapture(e.pointerId);
      } catch (err) { /* pointer already gone */ }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.dragging = true;
      this.vAz = this.vPolar = 0;
      this.lastT = performance.now();
      if (this.pointers.size === 2) this.pinchDist = this._pinch();
      this.dom.classList.add('dragging');
      this._touch();
    }

    _move(e) {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 1) {
        const w = Math.max(this.dom.clientWidth, 320), h = Math.max(this.dom.clientHeight, 200);
        const dAz = (-dx / w) * Math.PI * 1.8; // a full-width drag ~ 324 degrees
        const dPol = (-dy / h) * Math.PI * 0.6;
        this.az += dAz;
        this.polar = U.clamp(this.polar + dPol, this.minPolar, this.maxPolar);
        // smoothed angular velocity, used for the inertial fling on release
        const now = performance.now(), dt = Math.max((now - this.lastT) / 1000, 1 / 240);
        this.lastT = now;
        this.vAz = U.lerp(this.vAz, U.clamp(dAz / dt, -6, 6), 0.4);
        this.vPolar = U.lerp(this.vPolar, U.clamp(dPol / dt, -4, 4), 0.4);
      } else if (this.pointers.size === 2) {
        const d = this._pinch();
        if (this.pinchDist > 0) this.zoomBy(this.pinchDist / d);
        this.pinchDist = d;
      }
      this._touch();
    }

    _up(e) {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchDist = 0;
      if (this.pointers.size === 0) {
        this.dragging = false;
        this.dom.classList.remove('dragging');
        if (performance.now() - this.lastT > 90) this.vAz = this.vPolar = 0; // held still: no fling
      }
    }

    _pinch() {
      let a = null, d = 1;
      this.pointers.forEach((p) => {
        if (a) d = Math.hypot(a.x - p.x, a.y - p.y) || 1;
        else a = p;
      });
      return d;
    }

    zoomBy(f) {
      this.zoomTarget = U.clamp(this.zoomTarget * f, 0.45, 1.7);
    }
    /** Keyboard / button nudge (adds angular velocity, so it eases out). */
    nudge(dAz) {
      this.vAz += dAz;
      this._touch();
    }

    resize(w, h) {
      const cam = this.camera;
      cam.aspect = w / h;
      // fit a ~17.5-unit bounding sphere into the narrower field of view
      const vf = (cam.fov * Math.PI) / 180, hf = 2 * Math.atan(Math.tan(vf / 2) * cam.aspect);
      this.fitDist = (17.5 / Math.sin(Math.min(vf, hf) / 2)) * 0.8;
      cam.far = Math.max(1200, this.fitDist * 4);
      cam.updateProjectionMatrix();
    }

    update(dt) {
      if (!this.dragging) {
        // inertia: angular velocity decays exponentially (frame-rate independent)
        this.az += this.vAz * dt;
        this.polar = U.clamp(this.polar + this.vPolar * dt, this.minPolar, this.maxPolar);
        const k = Math.exp(-3.6 * dt);
        this.vAz *= k;
        this.vPolar *= k;
        this.idle += dt;
        if (this.autoRotate && this.idle > 4) this.az += dt * 0.07 * U.smoothstep(4, 7, this.idle);
      }
      this.zoom = U.damp(this.zoom, this.zoomTarget, 3, dt);
      const d = this.fitDist * this.zoom, sp = Math.sin(this.polar), t = this.target;
      this.camera.position.set(t.x + d * sp * Math.sin(this.az), t.y + d * Math.cos(this.polar), t.z + d * sp * Math.cos(this.az));
      this.camera.lookAt(t);
    }
  }

  LND.CameraRig = CameraRig;
})();
