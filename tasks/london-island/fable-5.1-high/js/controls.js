/* global THREE, Utils */
'use strict';

/**
 * OrbitCamera — a lightweight self-implemented orbit controller.
 *
 *  • Left-drag (or one finger) rotates: horizontal → azimuth, vertical → polar angle.
 *  • Wheel / pinch zooms by changing the orbit radius.
 *  • Release velocity carries over as inertia and decays exponentially.
 *  • After `idleDelay` seconds without input the camera slowly auto-rotates.
 *
 * The camera position is recomputed every frame from spherical coordinates
 * (azimuth, polar, radius) around `target`, so the scene keeps animating while
 * dragging — the render loop never blocks on input.
 */
class OrbitCamera {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;

    this.target = new THREE.Vector3(0, 3.5, 0);
    this.azimuth = 0.55;
    this.polar = 1.12;
    this.radius = 62;

    this.minPolar = 0.3;
    this.maxPolar = 1.5;
    this.minRadius = 26;
    this.maxRadius = 130;

    this.rotateSpeed = 0.0052;   // radians per CSS pixel
    this.autoRotateSpeed = 0.07; // rad/s when idle
    this.idleDelay = 6;
    this.idleTime = 0;

    this.velAz = 0;
    this.velPol = 0;
    this.dragging = false;
    this.pointers = new Map();
    this._pinchDist = 0;
    this._lastMoveTime = 0;

    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onWheel = this._onWheel.bind(this);

    dom.addEventListener('pointerdown', this._onDown);
    dom.addEventListener('pointermove', this._onMove);
    dom.addEventListener('pointerup', this._onUp);
    dom.addEventListener('pointercancel', this._onUp);
    dom.addEventListener('pointerleave', this._onUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    dom.addEventListener('contextmenu', e => e.preventDefault());
  }

  _onDown(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    this.dom.setPointerCapture && this.dom.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.dragging = true;
    this.velAz = this.velPol = 0;
    this.idleTime = 0;
    this._lastMoveTime = performance.now();
    this.dom.classList.add('dragging');
    if (this.pointers.size === 2) this._pinchDist = this._pinchDistance();
  }

  _onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    this.idleTime = 0;

    if (this.pointers.size >= 2) {
      // Pinch zoom
      const d = this._pinchDistance();
      if (this._pinchDist > 0) this.radius = Utils.clamp(this.radius * (this._pinchDist / d), this.minRadius, this.maxRadius);
      this._pinchDist = d;
      return;
    }

    const now = performance.now();
    const dt = Math.max(0.004, (now - this._lastMoveTime) / 1000);
    this._lastMoveTime = now;

    const dAz = -dx * this.rotateSpeed;
    const dPol = -dy * this.rotateSpeed;
    this.azimuth += dAz;
    this.polar = Utils.clamp(this.polar + dPol, this.minPolar, this.maxPolar);
    // Velocity (rad/s) feeds the release inertia
    this.velAz = dAz / dt;
    this.velPol = dPol / dt;
  }

  _onUp(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.dragging = false;
      this.dom.classList.remove('dragging');
      // Ignore stale velocity if the pointer rested before release
      if (performance.now() - this._lastMoveTime > 80) this.velAz = this.velPol = 0;
    } else {
      this._pinchDist = this._pinchDistance();
    }
  }

  _onWheel(e) {
    e.preventDefault();
    const factor = Math.exp(Math.sign(e.deltaY) * 0.09);
    this.radius = Utils.clamp(this.radius * factor, this.minRadius, this.maxRadius);
    this.idleTime = 0;
  }

  _pinchDistance() {
    const it = this.pointers.values();
    const a = it.next().value, b = it.next().value;
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  }

  /** Called every frame with deltaTime in seconds. */
  update(dt) {
    if (!this.dragging) {
      this.idleTime += dt;
      // Inertia: integrate velocity, decay exponentially (frame-rate independent)
      const decay = Math.exp(-dt * 4.5);
      this.azimuth += this.velAz * dt;
      this.polar = Utils.clamp(this.polar + this.velPol * dt, this.minPolar, this.maxPolar);
      this.velAz *= decay;
      this.velPol *= decay;
      if (this.idleTime > this.idleDelay) {
        // ease the auto-rotation in over 3 seconds
        const ease = Utils.smoothstep(0, 3, this.idleTime - this.idleDelay);
        this.azimuth += this.autoRotateSpeed * ease * dt;
      }
    }

    const sp = Math.sin(this.polar), cp = Math.cos(this.polar);
    this.camera.position.set(
      this.target.x + this.radius * sp * Math.sin(this.azimuth),
      this.target.y + this.radius * cp,
      this.target.z + this.radius * sp * Math.cos(this.azimuth)
    );
    this.camera.lookAt(this.target);
  }
}
