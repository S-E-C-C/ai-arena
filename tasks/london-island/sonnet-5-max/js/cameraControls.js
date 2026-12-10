// Self-implemented orbit camera: drag (mouse or touch) to rotate, wheel/pinch to zoom,
// with frame-rate independent damping and a gentle idle auto-rotate so the scene still
// reads as 3D in a gallery preview that nobody is actively dragging.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  LDN.CameraControls = function (THREE, camera, domElement, opts) {
    opts = opts || {};
    this.camera = camera;
    this.dom = domElement;
    this.target = opts.target ? opts.target.clone() : new THREE.Vector3(0, opts.targetY || 6, 0);

    this.minDistance = opts.minDistance || 18;
    this.maxDistance = opts.maxDistance || 110;
    this.minPolar = opts.minPolar !== undefined ? opts.minPolar : 0.18;
    this.maxPolar = opts.maxPolar !== undefined ? opts.maxPolar : Math.PI - 0.22;

    var offset = camera.position.clone().sub(this.target);
    this.radius = offset.length();
    this.theta = Math.atan2(offset.x, offset.z);
    this.phi = Math.acos(LDN.clamp(offset.y / this.radius, -1, 1));
    this.targetRadius = this.radius;
    this.targetTheta = this.theta;
    this.targetPhi = this.phi;

    this.rotateSpeed = opts.rotateSpeed || 0.0062;
    this.damping = opts.damping || 0.12;
    this.autoRotateSpeed = opts.autoRotateSpeed !== undefined ? opts.autoRotateSpeed : 0.05;
    this.idleDelay = opts.idleDelay !== undefined ? opts.idleDelay : 4.5;

    this._pointers = new Map();
    this._lastPinchDist = 0;
    this._idleTimer = 0;
    this._dragging = false;

    this._bind();
    this._applyPosition();
  };

  LDN.CameraControls.prototype._pinchDistance = function () {
    var pts = [];
    this._pointers.forEach(function (v) { pts.push(v); });
    if (pts.length < 2) return 0;
    var dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
    return Math.sqrt(dx * dx + dy * dy);
  };

  LDN.CameraControls.prototype._bind = function () {
    var self = this;
    var dom = this.dom;

    function onPointerDown(e) {
      if (dom.setPointerCapture) {
        try { dom.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      self._dragging = true;
      self._idleTimer = 0;
      if (self._pointers.size === 2) self._lastPinchDist = self._pinchDistance();
    }

    function onPointerMove(e) {
      if (!self._pointers.has(e.pointerId)) return;
      var prev = self._pointers.get(e.pointerId);
      var dx = e.clientX - prev.x;
      var dy = e.clientY - prev.y;
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      self._idleTimer = 0;

      if (self._pointers.size === 1) {
        self.targetTheta -= dx * self.rotateSpeed;
        self.targetPhi -= dy * self.rotateSpeed;
        self.targetPhi = LDN.clamp(self.targetPhi, self.minPolar, self.maxPolar);
      } else if (self._pointers.size === 2) {
        var d = self._pinchDistance();
        if (self._lastPinchDist > 0) {
          var scale = d / self._lastPinchDist;
          self.targetRadius = LDN.clamp(self.targetRadius / scale, self.minDistance, self.maxDistance);
        }
        self._lastPinchDist = d;
      }
    }

    function onPointerUp(e) {
      self._pointers.delete(e.pointerId);
      if (self._pointers.size < 2) self._lastPinchDist = 0;
      self._dragging = self._pointers.size > 0;
    }

    function onWheel(e) {
      e.preventDefault();
      var delta = e.deltaY * 0.0022;
      self.targetRadius = LDN.clamp(self.targetRadius * (1 + delta), self.minDistance, self.maxDistance);
      self._idleTimer = 0;
    }

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerUp);
    dom.addEventListener("pointerleave", onPointerUp);
    dom.addEventListener("wheel", onWheel, { passive: false });
    dom.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  };

  // Damping factor is derived so the same "closeness per frame" feel holds regardless
  // of the actual frame rate (otherwise a slow machine would feel far more sluggish).
  LDN.CameraControls.prototype.update = function (dt) {
    if (!this._dragging) {
      this._idleTimer += dt;
      if (this._idleTimer > this.idleDelay) {
        this.targetTheta += this.autoRotateSpeed * dt;
      }
    }

    var ease = 1 - Math.pow(1 - this.damping, dt * 60);
    this.theta += (this.targetTheta - this.theta) * ease;
    this.phi += (this.targetPhi - this.phi) * ease;
    this.radius += (this.targetRadius - this.radius) * ease;

    this._applyPosition();
  };

  LDN.CameraControls.prototype._applyPosition = function () {
    var sinPhi = Math.sin(this.phi);
    var x = this.radius * sinPhi * Math.sin(this.theta);
    var y = this.radius * Math.cos(this.phi);
    var z = this.radius * sinPhi * Math.cos(this.theta);
    this.camera.position.set(this.target.x + x, this.target.y + y, this.target.z + z);
    this.camera.lookAt(this.target);
  };
})(window.LDN);
