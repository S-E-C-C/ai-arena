/* Clouds, far mountains, birds, fireflies. Not parented to the bobbing island. */

class Scenery {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "Scenery";
    this._clouds = [];
    this._birds = [];
    this.skyPivot = new THREE.Group();
    this.seaPivot = new THREE.Group();
    this.group.add(this.skyPivot, this.seaPivot);
    this._buildClouds(this.skyPivot, 7, 22, 34, 9, 15);
    this._buildClouds(this.seaPivot, 6, 16, 32, -12.5, -9.5);
    this._buildMountains();
    this._buildBirds();
    this._buildFireflies();
  }

  _buildClouds(pivot, count, radiusMin, radiusMax, yMin, yMax) {
    const geo = new THREE.SphereGeometry(1, 8, 6);
    for (let i = 0; i < count; i++) {
      const cloud = new THREE.Group();
      const puffs = 4;
      for (let p = 0; p < puffs; p++) {
        const s = new THREE.Mesh(geo, Mats.cloud);
        s.position.set((p - 1.5) * 0.85, Math.sin(p + i) * 0.18, (p % 2) * 0.28);
        s.scale.setScalar(0.55 + ((p + i) % 3) * 0.22);
        cloud.add(s);
      }
      const a = (i / count) * Math.PI * 2;
      const rad = radiusMin + ((i * 37) % 10) / 10 * (radiusMax - radiusMin);
      const y = yMin + ((i * 53) % 10) / 10 * (yMax - yMin);
      cloud.position.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
      cloud.userData.baseY = y;
      cloud.userData.f = 0.35 + (i % 4) * 0.08;
      cloud.userData.p = i * 1.3;
      pivot.add(cloud);
      this._clouds.push(cloud);
    }
  }

  _buildMountains() {
    const g = new THREE.Group();
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2;
      const h = 8 + ((i * 5) % 7) * 1.6;
      const rad = 108 + (i % 3) * 8;
      const peak = new THREE.Mesh(new THREE.ConeGeometry(7 + (i % 4) * 2.2, h, 5), Mats.mountain);
      peak.position.set(Math.cos(a) * rad, h * 0.35 - 6, Math.sin(a) * rad);
      g.add(peak);
      if (i % 3 === 0) {
        const snow = new THREE.Mesh(new THREE.ConeGeometry(2.4, h * 0.38, 5), Mats.snow);
        snow.position.set(peak.position.x, peak.position.y + h * 0.32, peak.position.z);
        g.add(snow);
      }
    }
    this.group.add(g);
  }

  _buildBirds() {
    const wing = new THREE.BufferGeometry();
    wing.setAttribute("position", new THREE.Float32BufferAttribute([
      0, 0, 0,
      0.85, 0.05, 0,
      0.2, -0.02, 0.12
    ], 3));
    wing.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ color: 0x2a3148, side: THREE.DoubleSide, toneMapped: false });
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Group();
      const left = new THREE.Mesh(wing, mat);
      const right = new THREE.Mesh(wing, mat);
      right.scale.x = -1;
      b.add(left, right);
      b.userData.left = left;
      b.userData.right = right;
      b.userData.ang = (i / 4) * Math.PI * 2;
      b.userData.spd = 0.22 + i * 0.04;
      b.userData.rad = 12 + i * 1.6;
      b.userData.y = 11.5 + i * 0.7;
      this.group.add(b);
      this._birds.push(b);
    }
  }

  _buildFireflies() {
    const n = 28;
    this._ff = {
      n: n,
      cx: new Float32Array(n),
      cy: new Float32Array(n),
      cz: new Float32Array(n),
      rad: new Float32Array(n),
      spd: new Float32Array(n),
      phase: new Float32Array(n)
    };
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 2 + Math.random() * 7.5;
      this._ff.cx[i] = Math.cos(a) * r;
      this._ff.cz[i] = Math.sin(a) * r;
      this._ff.cy[i] = SURFACE_Y + 0.6 + Math.random() * 2.2;
      this._ff.rad[i] = 0.25 + Math.random() * 0.45;
      this._ff.spd[i] = 0.6 + Math.random() * 0.8;
      this._ff.phase[i] = Math.random() * Math.PI * 2;
      pos[i * 3] = this._ff.cx[i];
      pos[i * 3 + 1] = this._ff.cy[i];
      pos[i * 3 + 2] = this._ff.cz[i];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this._ff.pos = geo.attributes.position;
    this.fireflyMat = new THREE.PointsMaterial({
      color: 0xffe7a0,
      size: 0.22,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false
    });
    this.fireflies = new THREE.Points(geo, this.fireflyMat);
    this.fireflies.frustumCulled = false;
    this.group.add(this.fireflies);
  }

  applyMood(state) {
    Mats.cloud.color.copy(state.cloudColor);
    Mats.mountain.color.copy(state.mountainColor);
    this.fireflyMat.opacity = state.light * 0.95;
    this.fireflies.visible = state.light > 0.08;
  }

  update(dt, time) {
    this.skyPivot.rotation.y += dt * 0.012;
    this.seaPivot.rotation.y -= dt * 0.008;
    for (let i = 0; i < this._clouds.length; i++) {
      const c = this._clouds[i];
      c.position.y = c.userData.baseY + Math.sin(time * c.userData.f + c.userData.p) * 0.28;
    }
    for (let i = 0; i < this._birds.length; i++) {
      const b = this._birds[i];
      b.userData.ang += dt * b.userData.spd;
      const a = b.userData.ang;
      const vx = -Math.sin(a);
      const vz = Math.cos(a);
      b.position.set(
        Math.cos(a) * b.userData.rad,
        b.userData.y + Math.sin(time * 1.4 + i) * 0.35,
        Math.sin(a) * b.userData.rad
      );
      b.rotation.y = Math.atan2(-vx, -vz);
      const flap = Math.sin(time * 8 + i) * 0.5;
      b.userData.left.rotation.z = flap;
      b.userData.right.rotation.z = -flap;
    }
    const ff = this._ff;
    for (let i = 0; i < ff.n; i++) {
      const a = time * ff.spd[i] + ff.phase[i];
      ff.pos.setXYZ(
        i,
        ff.cx[i] + Math.cos(a) * ff.rad[i],
        ff.cy[i] + Math.sin(time * 2.2 + ff.phase[i]) * 0.25,
        ff.cz[i] + Math.sin(a) * ff.rad[i]
      );
    }
    ff.pos.needsUpdate = true;
  }
}
