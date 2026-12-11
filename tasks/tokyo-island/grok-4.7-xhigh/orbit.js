/*
 * Drag orbit. Camera sits on a sphere around a fixed target.
 * theta = 0, phi = 1 puts the camera on +Z, above the target, looking toward the origin:
 *   x = r * sin(phi) * sin(theta)
 *   y = r * cos(phi)
 *   z = r * sin(phi) * cos(theta)
 * Dragging right decreases theta (grab-the-model feel). Animation never stops while dragging;
 * the pointer only writes goal angles, and update() eases the camera every frame.
 */
class OrbitRig {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3(0, 5.2, 0);
    this.theta = 0.62;
    this.phi = 1.22;
    this.radius = 40;
    this.goalTheta = this.theta;
    this.goalPhi = this.phi;
    this.goalRadius = this.radius;
    this.homeTheta = this.theta;
    this.homePhi = this.phi;
    this.homeRadius = this.radius;
    this.minPhi = 0.72;
    this.maxPhi = 1.38;
    this.minR = 16;
    this.maxR = 62;
    this.compact = null;
    this.dragging = false;
    this._bind();
  }

  _bind() {
    const dom = this.dom;
    dom.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      this.dragging = true;
      this._lx = e.clientX;
      this._ly = e.clientY;
      if (dom.setPointerCapture) dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this._lx;
      const dy = e.clientY - this._ly;
      this._lx = e.clientX;
      this._ly = e.clientY;
      const k = 0.0052;
      this.goalTheta -= dx * k;
      this.goalPhi = clamp(this.goalPhi + dy * k * 0.72, this.minPhi, this.maxPhi);
    });
    const end = () => { this.dragging = false; };
    dom.addEventListener("pointerup", end);
    dom.addEventListener("pointercancel", end);
    dom.addEventListener("wheel", (e) => {
      e.preventDefault();
      const dir = Math.sign(e.deltaY) || 0;
      this.goalRadius = clamp(this.goalRadius * (1 + dir * 0.07), this.minR, this.maxR);
    }, { passive: false });
    dom.addEventListener("dblclick", () => {
      this.goalTheta = this.homeTheta;
      this.goalPhi = this.homePhi;
      this.goalRadius = this.homeRadius;
    });
    dom.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  setCompact(compact) {
    if (this.compact === compact) return;
    this.compact = compact;
    this.homeRadius = compact ? 27 : 40;
    this.goalRadius = this.homeRadius;
    this.radius = this.homeRadius;
    this.homePhi = compact ? 1.24 : 1.22;
    this.goalPhi = this.homePhi;
    this.phi = this.homePhi;
    this.minR = compact ? 14 : 18;
    this.target.y = compact ? 4.6 : 5.4;
    this.camera.fov = compact ? 56 : 48;
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    const k = 1 - Math.exp(-10 * dt);
    this.theta += (this.goalTheta - this.theta) * k;
    this.phi += (this.goalPhi - this.phi) * k;
    this.radius += (this.goalRadius - this.radius) * k;
    const sp = Math.sin(this.phi);
    const cp = Math.cos(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * sp * Math.sin(this.theta),
      this.target.y + this.radius * cp,
      this.target.z + this.radius * sp * Math.cos(this.theta)
    );
    this.camera.lookAt(this.target);
  }
}
