/* ==========================================================================
 * camera-rig.js  –  CameraRig: hand-written orbit controls (no OrbitControls dependency)
 *
 *   • left / right drag (mouse, pen or touch) orbits the camera around the island (yaw)
 *   • up / down drag tilts a little (clamped) – the main interaction is the horizontal one
 *   • momentum: the release velocity decays exponentially, so a flick keeps gliding
 *   • idle "sway": after a few quiet seconds the camera drifts gently left <-> right around the
 *     last heading, which shows off the 3D parallax (and keeps the sun / moon arcs in frame)
 *   • wheel / pinch zoom (wheel only on large viewports so a tiny embed never hijacks page scroll)
 *   • arrow keys rotate, Z / X zoom
 *   • framing adapts to the aspect ratio (fit distance) so the island is visible even at 320x200
 *
 *  The scene keeps animating while dragging: the rig never touches the render loop, it only
 *  moves the camera in update(dt).
 *
 *  Spherical coordinates:  position = target + R·(cos(pitch)·sin(yaw), sin(pitch), cos(pitch)·cos(yaw))
 *  Dragging right decreases yaw (the camera moves left, so the island appears to turn to the right).
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const { DEG, clamp, damp, smoothstep } = NS;

  class CameraRig {
    constructor(camera, element, opts) {
      opts = opts || {};
      this.camera = camera;
      this.el = element;
      this.target = new THREE.Vector3(0, 2.0, 0);
      this.lookLift = opts.lookLift === undefined ? 1.6 : opts.lookLift; // look above the target => island sits lower, more sky
      this.yawBase = (opts.yaw || 0) * DEG;
      this.pitch = (opts.pitch === undefined ? 13 : opts.pitch) * DEG;
      this.pitchMin = -18 * DEG; this.pitchMax = 46 * DEG;
      this.zoom = 1; this.zoomTarget = 1; this.zoomMin = 0.55; this.zoomMax = 1.5;
      this.yawVel = 0;
      this.fitDistance = 34;
      this.contentHalfH = 13.2; this.contentHalfW = 15;

      this.autoRotate = opts.autoRotate !== false;
      this.swayAmp = 34 * DEG;        // ± amplitude of the idle sway
      this.swayPeriod = 44;           // seconds for a full left-right-left cycle
      this.swayPhase = 0;
      this.swayBlend = 1;
      this.idle = 10;                 // seconds since the last user input
      this.idleDelay = 2.5;

      this.drag = null;               // {source, x, y, t, vx}
      this.pointers = new Map();      // active pointers (for pinch)
      this.pinchStart = null;
      this.keys = Object.create(null);
      this.dragging = false;
      this.wheelEnabled = true;       // main.js turns this off for tiny embeds

      this._onDown = this._onDown.bind(this);
      this._onMove = this._onMove.bind(this);
      this._onUp = this._onUp.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onKeyUp = this._onKeyUp.bind(this);
      this._onMouseDown = this._onMouseDown.bind(this);
      this._onMouseMove = this._onMouseMove.bind(this);
      this._onMouseUp = this._onMouseUp.bind(this);
      this._bind();
      this.yaw = this.yawBase;
      this._place();
    }

    /* ------------------------------------------------------------------ events */
    _bind() {
      const el = this.el;
      el.addEventListener('pointerdown', this._onDown);
      el.addEventListener('pointermove', this._onMove);
      el.addEventListener('pointerup', this._onUp);
      el.addEventListener('pointercancel', this._onUp);
      el.addEventListener('wheel', this._onWheel, { passive: false });
      // plain mouse events as a fallback (synthetic MouseEvents, very old browsers).  They are
      // ignored while a pointer-driven drag is active, so nothing is handled twice.
      el.addEventListener('mousedown', this._onMouseDown);
      window.addEventListener('mousemove', this._onMouseMove);
      window.addEventListener('mouseup', this._onMouseUp);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', () => { this.keys = Object.create(null); });
    }

    dispose() {
      const el = this.el;
      el.removeEventListener('pointerdown', this._onDown);
      el.removeEventListener('pointermove', this._onMove);
      el.removeEventListener('pointerup', this._onUp);
      el.removeEventListener('pointercancel', this._onUp);
      el.removeEventListener('wheel', this._onWheel);
      el.removeEventListener('mousedown', this._onMouseDown);
      window.removeEventListener('mousemove', this._onMouseMove);
      window.removeEventListener('mouseup', this._onMouseUp);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
    }

    _beginDrag(source, x, y) {
      // freeze the idle sway at its current offset so the view never jumps when the user grabs it
      this.yawBase = this.yaw;
      this.swayBlend = 0;
      this.yawVel = 0;
      this.idle = 0;
      this.dragging = true;
      this.drag = { source, x, y, t: performance.now(), vx: 0 };
      this.el.classList.add('dragging');
    }
    _moveDrag(x, y) {
      const d = this.drag;
      if (!d) return;
      const now = performance.now();
      const dt = Math.max(1, now - d.t) / 1000;
      const w = this.el.clientWidth || 640;
      const sens = 2.2 / Math.max(w, 320);          // ≈ 126° per full-width drag
      const dx = x - d.x, dy = y - d.y;
      const dyaw = -dx * sens;
      this.yawBase += dyaw;
      this.pitch = clamp(this.pitch + dy * sens * 0.55, this.pitchMin, this.pitchMax);
      d.vx = d.vx * 0.6 + (dyaw / dt) * 0.4; // smoothed angular velocity
      d.x = x; d.y = y; d.t = now;
      this.idle = 0;
    }
    _endDrag() {
      const d = this.drag;
      if (!d) return;
      // only keep momentum if the pointer was still moving when released
      this.yawVel = performance.now() - d.t < 90 ? clamp(d.vx, -4, 4) : 0;
      this.drag = null;
      this.dragging = false;
      this.el.classList.remove('dragging');
      this.idle = 0;
    }

    _onDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return; // only the primary button drags (right click keeps its menu)
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events have no active pointer */ }
      if (this.pointers.size === 1) {
        if (!this.drag) this._beginDrag('pointer', e.clientX, e.clientY);
      } else if (this.pointers.size === 2) {
        this.drag = null; this.dragging = false;
        this.pinchStart = { d: this._pinchDistance(), z: this.zoomTarget };
      }
    }
    _onMove(e) {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size >= 2 && this.pinchStart) {
        const d = this._pinchDistance();
        if (d > 0) this.zoomTarget = clamp(this.pinchStart.z * (this.pinchStart.d / d), this.zoomMin, this.zoomMax);
        this.idle = 0;
      } else if (this.drag && this.drag.source === 'pointer') {
        this._moveDrag(e.clientX, e.clientY);
      }
    }
    _onUp(e) {
      this.pointers.delete(e.pointerId);
      try { this.el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (this.drag && this.drag.source === 'pointer') this._endDrag();
      if (this.pointers.size < 2) this.pinchStart = null;
      if (this.pointers.size === 1) {
        // a finger was lifted after a pinch: continue dragging with the remaining one
        const p = this.pointers.values().next().value;
        if (!this.drag) this._beginDrag('pointer', p.x, p.y);
      }
    }
    _pinchDistance() {
      const it = this.pointers.values();
      const a = it.next().value, b = it.next().value;
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    }

    _onMouseDown(e) {
      if (this.drag || e.button > 0) return;
      this._beginDrag('mouse', e.clientX, e.clientY);
    }
    _onMouseMove(e) { if (this.drag && this.drag.source === 'mouse') this._moveDrag(e.clientX, e.clientY); }
    _onMouseUp() { if (this.drag && this.drag.source === 'mouse') this._endDrag(); }

    _onWheel(e) {
      if (!this.wheelEnabled) return; // let the page scroll when embedded in a small preview
      e.preventDefault();
      this.zoomTarget = clamp(this.zoomTarget * Math.exp(e.deltaY * 0.0012), this.zoomMin, this.zoomMax);
      this.idle = 0;
    }

    _onKeyDown(e) {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') e.preventDefault();
      this.keys[k] = true;
    }
    _onKeyUp(e) { const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; this.keys[k] = false; }

    /* ------------------------------------------------------------------ framing */
    /** Call on every viewport change. Chooses the distance so the whole island stays in view. */
    resize(width, height) {
      const aspect = width / Math.max(1, height);
      this.camera.aspect = aspect;
      const tanV = Math.tan((this.camera.fov * DEG) / 2);
      const dH = this.contentHalfH / tanV;
      const dW = this.contentHalfW / (tanV * aspect);
      this.fitDistance = Math.max(dH, dW);
      this.camera.updateProjectionMatrix();
      this.wheelEnabled = width >= 560 && height >= 360;
    }

    setView(yawDeg, pitchDeg) {
      if (yawDeg !== undefined) { this.yawBase = yawDeg * DEG; this.yaw = this.yawBase; }
      if (pitchDeg !== undefined) this.pitch = clamp(pitchDeg * DEG, this.pitchMin, this.pitchMax);
      this.swayBlend = 0;
      this.idle = 0;
    }
    toggleAutoRotate() { this.autoRotate = !this.autoRotate; this.idle = this.autoRotate ? this.idleDelay : 0; return this.autoRotate; }

    /* ------------------------------------------------------------------ update */
    update(dt) {
      const k = this.keys;
      // keyboard
      const kin = k.ArrowLeft || k.ArrowRight || k.ArrowUp || k.ArrowDown || k.z || k.x;
      if (kin) {
        // freeze the idle sway at its current offset first, then apply the key rotation on top of it
        if (this.swayBlend > 0) { this.yawBase = this.yaw; this.swayBlend = 0; }
        this.idle = 0;
        if (k.ArrowLeft) this.yawBase += 1.4 * dt;
        if (k.ArrowRight) this.yawBase -= 1.4 * dt;
        if (k.ArrowUp) this.pitch = clamp(this.pitch - 0.8 * dt, this.pitchMin, this.pitchMax);
        if (k.ArrowDown) this.pitch = clamp(this.pitch + 0.8 * dt, this.pitchMin, this.pitchMax);
        if (k.z) this.zoomTarget = clamp(this.zoomTarget * Math.exp(-1.0 * dt), this.zoomMin, this.zoomMax);
        if (k.x) this.zoomTarget = clamp(this.zoomTarget * Math.exp(1.0 * dt), this.zoomMin, this.zoomMax);
      }

      // momentum after a flick
      if (!this.dragging && Math.abs(this.yawVel) > 1e-4) {
        this.yawBase += this.yawVel * dt;
        this.yawVel *= Math.exp(-3.2 * dt);
        if (Math.abs(this.yawVel) < 1e-3) this.yawVel = 0;
      }

      // idle sway
      if (!this.dragging && !kin) this.idle += dt;
      const swaying = this.autoRotate && this.idle > this.idleDelay && !this.dragging;
      this.swayBlend = damp(this.swayBlend, swaying ? 1 : 0, swaying ? 0.9 : 8, dt);
      this.swayPhase += (dt * Math.PI * 2) / this.swayPeriod * (0.25 + 0.75 * this.swayBlend);
      this.yaw = this.yawBase + this.swayAmp * this.swayBlend * Math.sin(this.swayPhase);

      this.zoom = damp(this.zoom, this.zoomTarget, 9, dt);
      this._place();
    }

    _place() {
      const R = this.fitDistance * this.zoom;
      const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      const t = this.target;
      this.camera.position.set(t.x + R * cp * Math.sin(this.yaw), t.y + R * sp, t.z + R * cp * Math.cos(this.yaw));
      this.camera.lookAt(t.x, t.y + this.lookLift, t.z);
    }
  }

  NS.CameraRig = CameraRig;
})(window.TokyoIsland);
