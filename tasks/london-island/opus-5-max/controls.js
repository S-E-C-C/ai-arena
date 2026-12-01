/* =====================================================================
   controls.js — hand written orbit camera (no OrbitControls dependency)
   ---------------------------------------------------------------------
   * left/right drag  -> azimuth      (the required interaction)
   * up/down drag      -> polar angle (clamped so we never flip under the island)
   * wheel / pinch     -> dolly in-out
   * release           -> inertia, then a slow idle auto-orbit so the
                          gallery card is never a static image
   Everything is damped with `1 - exp(-lambda*dt)` so the feel is identical
   at 30fps and 144fps, and the animation loop is never blocked by input.
   ===================================================================== */
(function (LDN) {
  'use strict';
  const M = LDN.M;

  function OrbitCamera (camera, dom, opts) {
    opts = opts || {};
    this.camera = camera;
    this.dom = dom;
    const THREE = window.THREE;

    this.target = new THREE.Vector3(0, opts.targetY === undefined ? 8.5 : opts.targetY, 0);
    this.home = {
      azimuth: opts.azimuth === undefined ? Math.PI * 0.22 : opts.azimuth,
      polar: opts.polar === undefined ? 1.13 : opts.polar,
      radius: opts.radius === undefined ? 78 : opts.radius
    };

    this.baseRadius = this.home.radius;
    this._userZoom = false;
    this.azimuth = this.home.azimuth;
    this.polar = this.home.polar;
    this.radius = this.home.radius;

    // damped goals
    this.gAzimuth = this.azimuth;
    this.gPolar = this.polar;
    this.gRadius = this.radius;

    this.minPolar = 0.30;
    this.maxPolar = 1.46;      // stay above the horizon of the island
    this.minRadius = opts.minRadius || 34;
    this.maxRadius = opts.maxRadius || 165;

    this.rotateSpeed = 0.0055;  // rad per pixel
    this.zoomSpeed = 0.0016;
    this.damping = 9.0;
    this.autoRotate = true;
    this.autoRotateSpeed = 0.045;  // rad/s
    this.idleDelay = 3.2;
    this.idleTimer = 0;

    this.velAz = 0;             // inertia after a flick
    this.velPol = 0;
    this.isDragging = false;

    this._pointers = new Map();
    this._pinchDist = 0;
    this._onChange = null;
    this._bind();
  }

  OrbitCamera.prototype._bind = function () {
    const dom = this.dom;
    const self = this;

    const down = function (e) {
      if (e.button !== undefined && e.button > 1) return;
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (self._pointers.size === 1) {
        self.isDragging = true;
        self.velAz = self.velPol = 0;
        dom.classList.add('dragging');
      } else if (self._pointers.size === 2) {
        self._pinchDist = self._twoFingerDist();
      }
      self.idleTimer = 0;
      if (dom.setPointerCapture) { try { dom.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
      if (self._onChange) self._onChange();
    };

    const move = function (e) {
      const p = self._pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      self.idleTimer = 0;

      if (self._pointers.size >= 2) {
        // pinch to zoom
        const d = self._twoFingerDist();
        if (self._pinchDist > 0 && d > 0) {
          self.gRadius = M.clamp(self.gRadius * (self._pinchDist / d), self.minRadius, self.maxRadius);
          self._userZoom = true;
        }
        self._pinchDist = d;
        return;
      }
      // horizontal drag -> rotate around the island, vertical -> pitch
      self.gAzimuth -= dx * self.rotateSpeed;
      self.gPolar = M.clamp(self.gPolar - dy * self.rotateSpeed * 0.78, self.minPolar, self.maxPolar);
      self.velAz = -dx * self.rotateSpeed;
      self.velPol = -dy * self.rotateSpeed * 0.78;
      if (self._onChange) self._onChange();
    };

    const up = function (e) {
      self._pointers.delete(e.pointerId);
      if (self._pointers.size === 0) {
        self.isDragging = false;
        dom.classList.remove('dragging');
      }
      if (self._pointers.size < 2) self._pinchDist = 0;
    };

    dom.addEventListener('pointerdown', down);
    dom.addEventListener('pointermove', move);
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('pointerleave', function (e) { if (!self.isDragging) up(e); });
    dom.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    dom.addEventListener('wheel', function (e) {
      e.preventDefault();
      const d = M.clamp(e.deltaY, -120, 120);
      self.gRadius = M.clamp(self.gRadius * (1 + d * self.zoomSpeed), self.minRadius, self.maxRadius);
      self._userZoom = true;
      self.idleTimer = 0;
      if (self._onChange) self._onChange();
    }, { passive: false });

    // keyboard nudge (accessibility / desktop convenience)
    this.keyNudge = function (dir) {
      self.gAzimuth -= dir * 0.22;
      self.idleTimer = 0;
    };
  };

  OrbitCamera.prototype._twoFingerDist = function () {
    const it = this._pointers.values();
    const a = it.next().value, b = it.next().value;
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  OrbitCamera.prototype.reset = function () {
    this.gAzimuth = this.home.azimuth;
    this.gPolar = this.home.polar;
    this.gRadius = this.home.radius;
    this.velAz = this.velPol = 0;
    this.idleTimer = 0;
    this._userZoom = false;
  };

  /** Called when the viewport changes: nudge the distance for narrow cards. */
  OrbitCamera.prototype.fit = function (aspect) {
    if (this._userZoom) return;                 // never fight a manual zoom
    const k = aspect < 1.0 ? 1.08 : aspect < 1.45 ? 1.02 : 1.0;
    this.home.radius = this.baseRadius * k;
    this.gRadius = M.clamp(this.home.radius, this.minRadius, this.maxRadius);
  };

  OrbitCamera.prototype.update = function (dt) {
    // flick inertia -> keeps the view gliding after a fast drag
    if (!this.isDragging && (Math.abs(this.velAz) > 1e-5 || Math.abs(this.velPol) > 1e-5)) {
      this.gAzimuth += this.velAz * dt * 26;
      this.gPolar = M.clamp(this.gPolar + this.velPol * dt * 26, this.minPolar, this.maxPolar);
      const k = Math.exp(-3.4 * dt);
      this.velAz *= k;
      this.velPol *= k;
    }

    // idle auto-orbit (paused while the user is interacting)
    if (this.isDragging) {
      this.idleTimer = 0;
    } else {
      this.idleTimer += dt;
      if (this.autoRotate && this.idleTimer > this.idleDelay) {
        const ramp = M.smoothstep(this.idleDelay, this.idleDelay + 1.6, this.idleTimer);
        this.gAzimuth += this.autoRotateSpeed * ramp * dt;
      }
    }

    // damped approach for a soft, always-animated camera
    this.azimuth = M.damp(this.azimuth, this.gAzimuth, this.damping, dt);
    this.polar = M.damp(this.polar, this.gPolar, this.damping, dt);
    this.radius = M.damp(this.radius, this.gRadius, 6.0, dt);

    const sp = Math.sin(this.polar), cp = Math.cos(this.polar);
    const x = this.target.x + this.radius * sp * Math.sin(this.azimuth);
    const y = this.target.y + this.radius * cp;
    const z = this.target.z + this.radius * sp * Math.cos(this.azimuth);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  };

  LDN.OrbitCamera = OrbitCamera;
})(window.LDN);
