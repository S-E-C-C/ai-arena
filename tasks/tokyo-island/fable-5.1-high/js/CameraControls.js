/* global THREE, Utils */
/**
 * CameraControls — a small self-written orbit controller.
 *
 * - Horizontal drag  → azimuth (rotate around the island)
 * - Vertical drag    → polar angle (clamped so you never go under the island)
 * - Wheel / pinch    → distance
 * - Idle             → gentle auto-rotation resumes after a short delay
 *
 * Uses Pointer Events so mouse, touch and pen all work (important for the small
 * iframe preview). Motion is smoothed with exponential damping and the camera is
 * updated from the main loop — dragging never blocks the animation.
 */
class CameraControls {
  constructor(camera, domElement, options) {
    options = options || {};
    this.camera = camera;
    this.dom = domElement;

    this.target = options.target ? options.target.clone() : new THREE.Vector3(0, 3.5, 0);
    this.azimuth = options.azimuth != null ? options.azimuth : 0.6;
    this.polar = options.polar != null ? options.polar : 1.12;
    this.distance = options.distance || 36;
    this.targetAzimuth = this.azimuth;
    this.targetPolar = this.polar;
    this.targetDistance = this.distance;

    this.minPolar = 0.3;
    this.maxPolar = 1.5;
    this.minDistance = 16;
    this.maxDistance = 80;
    this.rotateSpeed = 0.0065;
    this.damping = 10;
    this.autoRotateSpeed = 0.07;
    this.idleDelay = 2.5;

    this.idleTime = this.idleDelay; // start auto-rotating immediately
    this.pointers = new Map();
    this.lastPinch = 0;
    this.dragging = false;

    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onWheel = this._onWheel.bind(this);

    domElement.style.touchAction = 'none';
    domElement.addEventListener('pointerdown', this._onDown);
    domElement.addEventListener('pointermove', this._onMove);
    domElement.addEventListener('pointerup', this._onUp);
    domElement.addEventListener('pointercancel', this._onUp);
    domElement.addEventListener('wheel', this._onWheel, { passive: false });
    domElement.addEventListener('contextmenu', (e) => e.preventDefault());

    this.update(0);
  }

  _onDown(e) {
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.dragging = true;
    this.idleTime = 0;
    try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (this.pointers.size === 2) this.lastPinch = this._pinchDistance();
  }

  _onMove(e) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
    this.idleTime = 0;

    if (this.pointers.size === 1) {
      this.targetAzimuth -= dx * this.rotateSpeed;
      this.targetPolar = Utils.clamp(this.targetPolar - dy * this.rotateSpeed, this.minPolar, this.maxPolar);
    } else if (this.pointers.size === 2) {
      const pinch = this._pinchDistance();
      if (this.lastPinch > 0) {
        this.targetDistance = Utils.clamp(this.targetDistance * (this.lastPinch / pinch), this.minDistance, this.maxDistance);
      }
      this.lastPinch = pinch;
    }
  }

  _onUp(e) {
    this.pointers.delete(e.pointerId);
    try { this.dom.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (this.pointers.size === 0) this.dragging = false;
    this.lastPinch = 0;
  }

  _onWheel(e) {
    e.preventDefault();
    this.idleTime = 0;
    const factor = Math.exp(e.deltaY * 0.0012);
    this.targetDistance = Utils.clamp(this.targetDistance * factor, this.minDistance, this.maxDistance);
  }

  _pinchDistance() {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  /** Multiply the preferred distance (used to fit the island in narrow viewports). */
  setDistance(d) {
    this.targetDistance = Utils.clamp(d, this.minDistance, this.maxDistance);
  }

  update(dt) {
    if (!this.dragging) {
      this.idleTime += dt;
      if (this.idleTime > this.idleDelay) this.targetAzimuth += this.autoRotateSpeed * dt;
    }
    this.azimuth = Utils.damp(this.azimuth, this.targetAzimuth, this.damping, dt);
    this.polar = Utils.damp(this.polar, this.targetPolar, this.damping, dt);
    this.distance = Utils.damp(this.distance, this.targetDistance, this.damping * 0.7, dt);

    const sinP = Math.sin(this.polar);
    this.camera.position.set(
      this.target.x + this.distance * sinP * Math.sin(this.azimuth),
      this.target.y + this.distance * Math.cos(this.polar),
      this.target.z + this.distance * sinP * Math.cos(this.azimuth)
    );
    this.camera.lookAt(this.target);
  }

  dispose() {
    const d = this.dom;
    d.removeEventListener('pointerdown', this._onDown);
    d.removeEventListener('pointermove', this._onMove);
    d.removeEventListener('pointerup', this._onUp);
    d.removeEventListener('pointercancel', this._onUp);
    d.removeEventListener('wheel', this._onWheel);
  }
}

window.CameraControls = CameraControls;
