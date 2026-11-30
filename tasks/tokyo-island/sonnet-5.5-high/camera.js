'use strict';
/* ==========================================================================
 * camera.js — CameraRig: custom orbit controls (no OrbitControls dependency)
 *
 *  - Pointer Events (mouse + touch + pen) on the canvas
 *  - horizontal drag  -> azimuth (main requirement); vertical drag -> small elevation tilt
 *  - release inertia (exponential damping, frame-rate independent)
 *  - wheel / pinch zoom, arrow keys
 *  - slow auto-rotate that resumes after a few idle seconds
 *  - fits the whole island into any viewport (320x200 up to 4K, portrait too)
 *  The scene keeps animating while dragging because rendering is decoupled
 *  from input: handlers only change targets; update(dt) runs in the rAF loop.
 * ========================================================================== */
class CameraRig {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3(0, 1.6, 0);
    this.azimuth = 0.55;
    this.elevation = 0.3;
    this.zoom = 1;
    this.zoomGoal = 1;
    this.azVel = 0;
    this.fitDist = 34;
    this.idle = 0;
    this.autoRotate = true;
    this.dragging = false;
    this.pointers = new Map();
    this.pinchStart = 0;
    this.pinchZoom = 1;
    this.keys = { left: false, right: false };
    this.onFirstInteract = null;

    dom.addEventListener('pointerdown', (e) => this._down(e));
    dom.addEventListener('pointermove', (e) => this._move(e));
    const up = (e) => this._up(e);
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('lostpointercapture', up);
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomGoal = clamp(this.zoomGoal * Math.exp(e.deltaY * 0.0012), 0.4, 1.4);
      this.idle = 0;
    }, { passive: false });
    window.addEventListener('keydown', (e) => this._key(e, true));
    window.addEventListener('keyup', (e) => this._key(e, false));
  }

  /** Distance at which the whole island (tower top .. rock tip) fits the viewport. */
  fit(aspect) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const halfH = 13.2, halfW = 13.0;
    this.fitDist = Math.max(halfH / tanV, halfW / (tanV * aspect)) * 1.02;
  }

  _down(e) {
    this.dom.setPointerCapture && this.dom.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    this.dragging = true;
    this.idle = 0;
    this.azVel = 0;
    this.dom.classList.add('dragging');
    if (this.pointers.size === 2) {
      this.pinchStart = this._pinchDist();
      this.pinchZoom = this.zoomGoal;
    }
    if (this.onFirstInteract) { this.onFirstInteract(); this.onFirstInteract = null; }
  }

  _pinchDist() {
    const p = Array.from(this.pointers.values());
    return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1;
  }

  _move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    const now = performance.now();
    const dtMs = Math.max(1, now - p.t);
    p.x = e.clientX; p.y = e.clientY; p.t = now;
    this.idle = 0;
    if (this.pointers.size >= 2) {
      this.zoomGoal = clamp(this.pinchZoom * (this.pinchStart / this._pinchDist()), 0.4, 1.4);
      return;
    }
    // Rotation speed scales with viewport width so a full-width drag ~ 1 turn on any size.
    const k = (TAU * 0.6) / Math.max(240, this.dom.clientWidth);
    const dAz = -dx * k;
    this.azimuth += dAz;
    this.elevation = clamp(this.elevation + dy * k * 0.5, -0.3, 1.1);
    // smoothed angular velocity (rad/s) for inertia on release
    this.azVel = lerp(this.azVel, dAz / (dtMs / 1000), 0.5);
  }

  _up(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.dragging = false;
      this.dom.classList.remove('dragging');
      this.azVel = clamp(this.azVel, -6, 6);
    } else if (this.pointers.size === 1) {
      this.azVel = 0;
    }
  }

  _key(e, down) {
    if (e.key === 'ArrowLeft') this.keys.left = down;
    else if (e.key === 'ArrowRight') this.keys.right = down;
    else return;
    if (down) { this.idle = 0; e.preventDefault(); }
  }

  update(dt) {
    // keyboard rotation
    if (this.keys.left || this.keys.right) {
      this.azimuth += (this.keys.left ? -1 : 1) * 1.4 * dt;
      this.azVel = 0;
    }
    if (!this.dragging) {
      // inertia: exponential decay is independent of frame rate
      this.azimuth += this.azVel * dt;
      this.azVel *= Math.exp(-3.2 * dt);
      this.idle += dt;
      // gentle auto-rotate after 3.5 s without input (eased in)
      if (this.autoRotate && this.idle > 3.5 && !this.keys.left && !this.keys.right) {
        this.azimuth += 0.1 * smoothstep(3.5, 5.5, this.idle) * dt;
      }
    }
    this.zoom += (this.zoomGoal - this.zoom) * (1 - Math.exp(-8 * dt));

    const d = this.fitDist * this.zoom;
    const ce = Math.cos(this.elevation);
    this.camera.position.set(
      this.target.x + d * Math.sin(this.azimuth) * ce,
      this.target.y + d * Math.sin(this.elevation),
      this.target.z + d * Math.cos(this.azimuth) * ce
    );
    this.camera.lookAt(this.target);
  }
}
