/* =============================================================================
 * CameraController.js — hand-written orbit camera (no OrbitControls needed).
 *
 *  • Pointer Events (one code path for mouse, pen and touch)
 *      – drag left/right  → orbit (azimuth)            ← the required control
 *      – drag up/down     → gentle tilt (clamped elevation)
 *      – two-finger pinch → zoom
 *      – wheel            → zoom (inside a gallery iframe only with ctrl/⌘ or
 *                           a trackpad pinch, so the host page still scrolls)
 *      – double-click     → smooth reset to the default view
 *  • Release inertia: the last drag velocity decays exponentially.
 *  • Idle auto-orbit (a slow ±49° pendulum sway) eases back in a few seconds
 *    after the last interaction.
 *  • Purely input-driven state: the render loop never blocks on input, so the
 *    scene keeps animating while the user drags.
 *  • fitToViewport() picks the orbit distance so the whole island + tower fits
 *    any aspect ratio (16:10 gallery card, portrait phone, ultrawide…).
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const { clamp, damp, smoothstep } = TI.MathX;

  class CameraController {
    constructor(camera, dom, opts) {
      opts = opts || {};
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 1.8, 0);
      this.defaults = {
        azimuth: opts.azimuth !== undefined ? opts.azimuth : 0.62,
        elevation: opts.elevation !== undefined ? opts.elevation : 0.22,
      };
      this.azimuth = this.defaults.azimuth;
      this.elevation = this.defaults.elevation;
      this.minElevation = 0.03;
      this.maxElevation = 0.95;
      this.baseDistance = 28;
      this.zoom = 1;
      this.zoomTarget = 1;
      this.minZoom = 0.55;
      this.maxZoom = 1.6;
      this.autoRotate = opts.autoRotate !== false;
      // Idle "auto-orbit" is a slow pendulum (±0.85 rad over 40 s) around the
      // current azimuth rather than an endless spin: the island is shown from
      // many angles while the sun/moon backdrop arc stays in view.
      this.swayAmplitude = 0.85;
      this.swayOmega = (Math.PI * 2) / 40;
      this._swayT = 0;
      this.idleDelay = 3.0;
      this.idleTime = 99;
      this.velAz = 0;
      this.velEl = 0;
      this.dragging = false;
      this.embedded = !!opts.embedded;
      this.onInteract = null;
      this._pointers = new Map();
      this._pinch = 0;
      this._lastMove = 0;
      this._resetting = false;
      this._bind();
    }

    _bind() {
      const el = this.dom;
      this._onDown = this._onDown.bind(this);
      this._onMove = this._onMove.bind(this);
      this._onUp = this._onUp.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._onDbl = () => this.reset();
      this._onCtx = (e) => e.preventDefault();
      el.addEventListener('pointerdown', this._onDown);
      el.addEventListener('pointermove', this._onMove);
      el.addEventListener('pointerup', this._onUp);
      el.addEventListener('pointercancel', this._onUp);
      el.addEventListener('lostpointercapture', this._onUp);
      el.addEventListener('wheel', this._onWheel, { passive: false });
      el.addEventListener('dblclick', this._onDbl);
      el.addEventListener('contextmenu', this._onCtx);
    }

    dispose() {
      const el = this.dom;
      el.removeEventListener('pointerdown', this._onDown);
      el.removeEventListener('pointermove', this._onMove);
      el.removeEventListener('pointerup', this._onUp);
      el.removeEventListener('pointercancel', this._onUp);
      el.removeEventListener('lostpointercapture', this._onUp);
      el.removeEventListener('wheel', this._onWheel);
      el.removeEventListener('dblclick', this._onDbl);
      el.removeEventListener('contextmenu', this._onCtx);
    }

    _pinchDistance() {
      const p = Array.from(this._pointers.values());
      return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
    }

    _interacted() {
      this.idleTime = 0;
      this._swayT = 0; // next idle sway starts centred on the new view
      this._resetting = false;
      if (this.onInteract) this.onInteract();
    }

    _onDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try {
        this.dom.setPointerCapture(e.pointerId);
      } catch (err) { /* capture is optional */ }
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pointers.size === 2) this._pinch = this._pinchDistance();
      this.dragging = true;
      this.velAz = this.velEl = 0;
      this._lastMove = performance.now();
      this.dom.classList.add('is-dragging');
      this._interacted();
    }

    _onMove(e) {
      const p = this._pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this._pointers.size === 1) {
        // Normalise by at least 480 px so tiny embeds aren't over-sensitive.
        const w = Math.max(this.dom.clientWidth, 480);
        const h = Math.max(this.dom.clientHeight, 300);
        const rot = (dx / w) * Math.PI * 1.6; // a full-width drag ≈ 290°
        const tilt = (dy / h) * 1.1;
        this.azimuth -= rot;
        this.elevation = clamp(this.elevation + tilt, this.minElevation, this.maxElevation);
        const now = performance.now();
        const dts = Math.max(8, now - this._lastMove) / 1000;
        this._lastMove = now;
        // smoothed release velocity (rad/s) for the inertia fling
        this.velAz = this.velAz * 0.5 + (-rot / dts) * 0.5;
        this.velEl = this.velEl * 0.5 + (tilt / dts) * 0.5;
      } else if (this._pointers.size === 2) {
        const d = this._pinchDistance();
        if (this._pinch > 0 && d > 0) this.zoomTarget = clamp(this.zoomTarget * (this._pinch / d), this.minZoom, this.maxZoom);
        this._pinch = d;
      }
      this._interacted();
    }

    _onUp(e) {
      if (!this._pointers.has(e.pointerId)) return;
      this._pointers.delete(e.pointerId);
      if (this._pointers.size < 2) this._pinch = 0;
      if (this._pointers.size === 0) {
        this.dragging = false;
        if (performance.now() - this._lastMove > 90) this.velAz = this.velEl = 0; // no fling
        this.velAz = clamp(this.velAz, -3, 3);
        this.velEl = clamp(this.velEl, -1.5, 1.5);
        this.dom.classList.remove('is-dragging');
      }
    }

    _onWheel(e) {
      // In a gallery iframe plain wheel must keep scrolling the host page;
      // ctrl/⌘ + wheel (and trackpad pinch, which sets ctrlKey) still zooms.
      if (this.embedded && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this.zoomTarget = clamp(this.zoomTarget * Math.exp(e.deltaY * 0.0012), this.minZoom, this.maxZoom);
      this._interacted();
    }

    /** Keyboard / button nudges (radians, zoom factor). */
    nudge(dAz, dEl) {
      this.velAz += dAz;
      this.velEl += dEl || 0;
      this._interacted();
    }

    zoomBy(f) {
      this.zoomTarget = clamp(this.zoomTarget * f, this.minZoom, this.maxZoom);
      this._interacted();
    }

    reset() {
      this._resetting = true;
      this.velAz = this.velEl = 0;
      this.zoomTarget = 1;
      this.idleTime = 0;
      this._swayT = 0;
    }

    /** Orbit distance that fits island (±10 wide) and tower top → island tip (≈18 tall). */
    fitToViewport(aspect) {
      const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      const tanH = tanV * aspect;
      const halfH = 10.4, halfW = 11.2;
      this.baseDistance = Math.max(halfH / tanV, halfW / tanH) + 3.4;
    }

    update(dt) {
      if (!this.dragging) {
        // inertia: exponential decay of the release velocity
        this.azimuth += this.velAz * dt;
        this.elevation += this.velEl * dt;
        this.velAz *= Math.exp(-4.2 * dt);
        this.velEl *= Math.exp(-6.0 * dt);
        this.idleTime += dt;
        if (this.autoRotate) {
          // pendulum: integrate v = A·ω·cos(ω·τ) so the sway is centred on where the user left the camera
          const ramp = smoothstep(this.idleDelay, this.idleDelay + 2.5, this.idleTime);
          this._swayT += dt * ramp;
          this.azimuth += ramp * this.swayAmplitude * this.swayOmega * Math.cos(this._swayT * this.swayOmega) * dt;
        }
      }
      if (this._resetting) {
        // shortest way back to the default azimuth
        let dA = (this.defaults.azimuth - this.azimuth) % (Math.PI * 2);
        if (dA > Math.PI) dA -= Math.PI * 2;
        if (dA < -Math.PI) dA += Math.PI * 2;
        const k = 1 - Math.exp(-4 * dt);
        this.azimuth += dA * k;
        this.elevation += (this.defaults.elevation - this.elevation) * k;
        if (Math.abs(dA) < 0.002 && Math.abs(this.defaults.elevation - this.elevation) < 0.002) this._resetting = false;
      }
      this.elevation = clamp(this.elevation, this.minElevation, this.maxElevation);
      this.zoom = damp(this.zoom, this.zoomTarget, 8, dt);

      const d = this.baseDistance * this.zoom;
      const ce = Math.cos(this.elevation);
      const t = this.target;
      this.camera.position.set(
        t.x + d * ce * Math.sin(this.azimuth),
        t.y + d * Math.sin(this.elevation),
        t.z + d * ce * Math.cos(this.azimuth)
      );
      this.camera.lookAt(t);
    }
  }

  TI.CameraController = CameraController;
})(window);
