/* ==========================================================================
 * camera.js — CameraRig: hand-written orbit controls (no OrbitControls).
 *
 *  - Pointer Events (mouse + touch + pen) on the canvas:
 *      1 pointer  : horizontal drag rotates the azimuth (theta); vertical drag
 *                   nudges the elevation (phi) within a small range
 *      2 pointers : pinch to zoom
 *  - Mouse wheel zoom, ← → keys rotate, ↑ ↓ zoom.
 *  - Release keeps the angular velocity (inertia) which decays exponentially.
 *  - After 3 s without interaction the camera slowly auto-orbits again.
 *  - The orbit distance adapts to the viewport aspect so the whole island
 *    stays in frame even in a 320×200 iframe or a portrait phone.
 * Rendering never stops while dragging; the rig only changes the camera pose.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;

  class CameraRig {
    constructor(camera, dom) {
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 2.6, 0);
      this.theta = 0.45;           // azimuth
      this.phi = 0.34;             // elevation above the horizon (radians)
      this.zoom = 1;
      this.baseDist = 31;
      this.vel = 0;                // angular velocity (rad/s) used for inertia
      this.idle = 0;
      this.dragging = false;
      this.pointers = new Map();
      this.pinchDist = 0;
      this.keys = {};
      this.autoSpeed = 0.07;

      const self = this;
      dom.style.touchAction = 'none';
      dom.addEventListener('pointerdown', function (e) { self._down(e); });
      dom.addEventListener('pointermove', function (e) { self._move(e); });
      dom.addEventListener('pointerup', function (e) { self._up(e); });
      dom.addEventListener('pointercancel', function (e) { self._up(e); });
      dom.addEventListener('lostpointercapture', function (e) { self._up(e); });
      dom.addEventListener('wheel', function (e) {
        e.preventDefault();
        self.zoom = U.clamp(self.zoom * (1 + Math.sign(e.deltaY) * 0.08), 0.55, 1.35);
        self.idle = 0;
      }, { passive: false });
      window.addEventListener('keydown', function (e) { self.keys[e.key] = true; });
      window.addEventListener('keyup', function (e) { self.keys[e.key] = false; });
      window.addEventListener('blur', function () { self.keys = {}; });
    }

    _down(e) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      this.dragging = true;
      this.vel = 0;
      this.idle = 0;
      if (this.pointers.size === 2) this.pinchDist = this._pinch();
      this.dom.classList.add('grabbing');
    }

    _pinch() {
      const p = Array.from(this.pointers.values());
      return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
    }

    _move(e) {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      this.idle = 0;
      if (this.pointers.size >= 2) {                         // pinch zoom
        const d = this._pinch();
        if (this.pinchDist > 0) this.zoom = U.clamp(this.zoom * (this.pinchDist / d), 0.55, 1.35);
        this.pinchDist = d;
        return;
      }
      const k = 5.2 / Math.max(this.dom.clientWidth, 200);   // drag across the full width ≈ 300°
      this.theta -= dx * k;
      this.phi = U.clamp(this.phi + dy * k * 0.35, 0.12, 0.8);
      this._lastDx = dx * k;
      this.vel = U.lerp(this.vel, -dx * k * 60, 0.5);        // rough rad/s estimate for inertia
    }

    _up(e) {
      this.pointers.delete(e.pointerId);
      try { this.dom.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (this.pointers.size === 0) { this.dragging = false; this.dom.classList.remove('grabbing'); }
      else if (this.pointers.size === 1) this.pinchDist = 0;
    }

    /** Keep the whole island visible for any aspect ratio. */
    setAspect(aspect, fovDeg) {
      const tanH = Math.tan((fovDeg * Math.PI) / 360);
      this.baseDist = Math.max(30, 21 / (tanH * aspect));
    }

    update(dt) {
      const keys = this.keys;
      let keyRot = 0;
      if (keys.ArrowLeft) keyRot -= 1;
      if (keys.ArrowRight) keyRot += 1;
      if (keyRot) { this.theta += keyRot * 1.3 * dt; this.idle = 0; }
      if (keys.ArrowUp) { this.zoom = U.clamp(this.zoom * (1 - 0.6 * dt), 0.55, 1.35); this.idle = 0; }
      if (keys.ArrowDown) { this.zoom = U.clamp(this.zoom * (1 + 0.6 * dt), 0.55, 1.35); this.idle = 0; }

      if (!this.dragging) {
        this.idle += dt;
        this.theta += this.vel * dt;                          // inertia after release
        this.vel *= Math.exp(-3.2 * dt);
        if (this.idle > 3) {                                  // gentle auto-orbit when idle
          const k = U.smoothstep(3, 5, this.idle);
          this.theta += this.autoSpeed * k * dt;
        }
      } else {
        this.vel *= Math.exp(-6 * dt);
      }

      const d = this.baseDist * this.zoom, cp = Math.cos(this.phi);
      this.camera.position.set(
        this.target.x + Math.sin(this.theta) * cp * d,
        this.target.y + Math.sin(this.phi) * d,
        this.target.z + Math.cos(this.theta) * cp * d
      );
      this.camera.lookAt(this.target);
    }
  }

  LI.CameraRig = CameraRig;
})();
