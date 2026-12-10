/* =============================================================================
 * controls.js — CameraController
 * -----------------------------------------------------------------------------
 * Self-contained orbit camera (no OrbitControls dependency, so only the Three.js
 * core build is required). Handles:
 *   • Left/right drag  -> azimuth rotation  (primary requirement)
 *   • Up/down   drag   -> polar rotation    (clamped so it can't flip)
 *   • Wheel / pinch    -> dolly (zoom) within min/max radius
 *   • Inertial damping -> motion keeps easing after the pointer is released
 *   • Auto-rotate      -> gentle idle spin for the gallery preview; it pauses the
 *                         instant the user interacts and resumes after a delay.
 *
 * The camera orbits `target` on a sphere described by (radius, azimuth, polar).
 * update(dt) is called every frame from the render loop, so the scene keeps
 * animating during a drag (the drag only writes input deltas; integration is
 * always running).
 * ========================================================================== */
window.APP = window.APP || {};

class CameraController {
  constructor(camera, domElement, opts) {
    opts = opts || {};
    this.camera = camera;
    this.el = domElement;
    this.target = new THREE.Vector3(opts.targetX || 0, opts.targetY || 4, opts.targetZ || 0);

    // Spherical state (radians). azimuth around Y, polar from +Y axis.
    this.radius = opts.radius || 34;
    this.azimuth = opts.azimuth !== undefined ? opts.azimuth : 0.5;
    this.polar = opts.polar !== undefined ? opts.polar : 1.17;

    // Limits
    this.minRadius = opts.minRadius || 16;
    this.maxRadius = opts.maxRadius || 70;
    this.minPolar = 0.35;           // keep camera above the island
    this.maxPolar = 1.52;           // keep it from dropping under the island

    // Input deltas accumulated between frames, then eased out (inertia).
    this._dAz = 0;
    this._dPolar = 0;
    this._dRadius = 0;
    this.rotateSpeed = 0.0045;
    this.zoomSpeed = 0.0016;
    this.damping = 0.12;            // per-frame fraction of delta consumed

    // Auto-rotate (idle presentation spin)
    this.autoRotate = opts.autoRotate !== undefined ? opts.autoRotate : true;
    this.autoRotateSpeed = 0.12;    // rad / sec
    this._idle = 0;                 // seconds since last interaction
    this._idleResume = 2.2;         // resume auto-rotate after this many idle sec

    // Pointer bookkeeping
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._pointers = new Map();     // id -> {x,y} for multi-touch pinch
    this._pinchDist = 0;

    this._bind();
    this.update(0);
  }

  /* ----------------------------- event wiring ---------------------------- */
  _bind() {
    const el = this.el;
    // Pointer Events unify mouse + touch + pen.
    this._onDown = (e) => this._pointerDown(e);
    this._onMove = (e) => this._pointerMove(e);
    this._onUp = (e) => this._pointerUp(e);
    this._onWheel = (e) => this._wheel(e);

    el.addEventListener('pointerdown', this._onDown, { passive: false });
    window.addEventListener('pointermove', this._onMove, { passive: false });
    window.addEventListener('pointerup', this._onUp, { passive: true });
    window.addEventListener('pointercancel', this._onUp, { passive: true });
    el.addEventListener('wheel', this._onWheel, { passive: false });
    // Block the context menu so right-drag never interrupts interaction.
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _notifyInteract() { this._idle = 0; }

  _pointerDown(e) {
    this.el.setPointerCapture && this.el.setPointerCapture(e.pointerId);
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._notifyInteract();

    if (this._pointers.size === 1) {
      this._dragging = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    } else if (this._pointers.size === 2) {
      // start pinch
      this._pinchDist = this._currentPinchDistance();
    }
    e.preventDefault();
  }

  _pointerMove(e) {
    if (!this._pointers.has(e.pointerId)) return;
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._notifyInteract();

    if (this._pointers.size >= 2) {
      // Pinch-to-zoom (touch): change radius from the distance delta.
      const d = this._currentPinchDistance();
      if (this._pinchDist > 0) {
        this._dRadius += (this._pinchDist - d) * 0.05;
      }
      this._pinchDist = d;
      e.preventDefault();
      return;
    }

    if (!this._dragging) return;
    const dx = e.clientX - this._lastX;
    const dy = e.clientY - this._lastY;
    this._lastX = e.clientX;
    this._lastY = e.clientY;
    // Horizontal drag -> azimuth (left/right view rotation), vertical -> polar.
    this._dAz -= dx * this.rotateSpeed;
    this._dPolar -= dy * this.rotateSpeed;
    e.preventDefault();
  }

  _pointerUp(e) {
    this._pointers.delete(e.pointerId);
    if (this._pointers.size < 2) this._pinchDist = 0;
    if (this._pointers.size === 0) this._dragging = false;
    this._notifyInteract();
  }

  _currentPinchDistance() {
    const pts = Array.from(this._pointers.values());
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.hypot(dx, dy);
  }

  _wheel(e) {
    this._dRadius += e.deltaY * this.zoomSpeed * this.radius;
    this._notifyInteract();
    e.preventDefault();
  }

  /* ------------------------------- update -------------------------------- */
  update(dt) {
    // 1) consume a fraction of the accumulated input deltas (inertia/damping)
    const k = this._dragging ? 0.55 : this.damping; // snappier while dragging
    this.azimuth += this._dAz * k;
    this.polar += this._dPolar * k;
    this.radius += this._dRadius * k;
    this._dAz *= (1 - k);
    this._dPolar *= (1 - k);
    this._dRadius *= (1 - k);

    // 2) idle auto-rotate for the preview; pauses during/after interaction
    this._idle += dt;
    if (this.autoRotate && !this._dragging && this._idle > this._idleResume) {
      this.azimuth += this.autoRotateSpeed * dt;
    }

    // 3) clamp
    this.polar = clamp(this.polar, this.minPolar, this.maxPolar);
    this.radius = clamp(this.radius, this.minRadius, this.maxRadius);

    // 4) spherical -> cartesian around target
    const sinP = Math.sin(this.polar);
    const x = this.target.x + this.radius * sinP * Math.sin(this.azimuth);
    const y = this.target.y + this.radius * Math.cos(this.polar);
    const z = this.target.z + this.radius * sinP * Math.cos(this.azimuth);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }

  setAutoRotate(on) { this.autoRotate = on; this._notifyInteract(); }

  dispose() {
    this.el.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
    this.el.removeEventListener('wheel', this._onWheel);
  }
}

window.APP.CameraController = CameraController;
