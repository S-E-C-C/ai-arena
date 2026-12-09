/* global THREE, Utils */
/**
 * MapleLeafSystem — hundreds of falling maple leaves rendered with a single
 * InstancedMesh (one draw call, one shadow pass).
 *
 * Object pool: the particle array is allocated once. A leaf that falls below
 * the kill plane or drifts too far is *recycled* (re-spawned at the top), so
 * there are zero allocations per frame and no garbage collection pressure.
 */
class MapleLeafSystem {
  constructor(scene, maxCount) {
    this.maxCount = maxCount;
    this.activeCount = maxCount;

    this.spawnRadius = 15;
    this.spawnMinY = 12;
    this.spawnMaxY = 24;
    this.killY = -17;
    this.killRadiusSq = 27 * 27;

    this.geometry = MapleLeafSystem.createLeafGeometry(0.42);
    this.material = Utils.toon(0xffffff, {
      side: THREE.DoubleSide,
      emissive: 0xff7a30,
      emissiveIntensity: 0
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false; // instances span the whole scene; skip bounds checks
    scene.add(this.mesh);

    // Pre-allocated particle pool.
    this.particles = new Array(maxCount);
    const palette = [0xd7263d, 0xf46036, 0xffb000, 0xc1121f, 0xe85d04, 0xffd166, 0xb5171f];
    const color = new THREE.Color();
    for (let i = 0; i < maxCount; i++) {
      const p = {
        x: 0, y: 0, z: 0,
        fallSpeed: 1,
        phase: 0, swayAmp: 1, swayFreq: 1,
        rx: 0, ry: 0, rz: 0,
        srx: 0, sry: 0, srz: 0,
        scale: 1
      };
      this._spawn(p, true);
      this.particles[i] = p;
      color.setHex(palette[i % palette.length]);
      color.offsetHSL(Utils.rand(-0.015, 0.015), 0, Utils.rand(-0.06, 0.06));
      this.mesh.setColorAt(i, color);
    }
    this.mesh.instanceColor.needsUpdate = true;

    this.wind = new THREE.Vector3();
    this.dummy = new THREE.Object3D();
  }

  /**
   * (Re)initialise one particle. `initial` spreads leaves over the whole fall
   * height so the scene starts fully populated instead of with an empty sky.
   */
  _spawn(p, initial) {
    const angle = Math.random() * Math.PI * 2;
    const r = this.spawnRadius * Math.sqrt(Math.random());
    p.x = Math.cos(angle) * r;
    p.z = Math.sin(angle) * r;
    p.y = initial ? Utils.rand(this.killY, this.spawnMaxY) : Utils.rand(this.spawnMinY, this.spawnMaxY);
    p.fallSpeed = Utils.rand(1.3, 2.4);            // terminal velocity (drag-dominated)
    p.phase = Math.random() * Math.PI * 2;
    p.swayAmp = Utils.rand(0.7, 1.8);
    p.swayFreq = Utils.rand(0.8, 1.9);
    p.rx = Math.random() * Math.PI * 2;
    p.ry = Math.random() * Math.PI * 2;
    p.rz = Math.random() * Math.PI * 2;
    p.srx = Utils.rand(-2.6, 2.6);
    p.sry = Utils.rand(-2.0, 2.0);
    p.srz = Utils.rand(-2.6, 2.6);
    p.scale = Utils.rand(0.7, 1.35);
  }

  /** Reduce / restore the number of simulated leaves (adaptive quality). */
  setActiveCount(n) {
    this.activeCount = Utils.clamp(Math.floor(n), 50, this.maxCount);
    this.mesh.count = this.activeCount;
  }

  /**
   * Particle physics (per leaf):
   *  - Vertical: leaves fall at a per-leaf terminal velocity. Air resistance of
   *    a tumbling leaf is modelled by scaling the fall speed with |flutter|: a
   *    leaf falling "flat" is slowed, one falling edge-on drops faster.
   *  - Horizontal: a slowly varying global wind + per-leaf sinusoidal sway
   *    (different frequency per axis gives a figure-8 drift instead of a line).
   *  - Rotation: constant angular velocity on all three axes → tumbling.
   *  - Recycle: when below killY or outside the kill radius, respawn at the top.
   */
  update(dt, time, nightFactor) {
    // Global wind drifts over time so the whole fall pattern slowly changes.
    this.wind.set(0.55 + 0.65 * Math.sin(time * 0.27), 0, 0.45 * Math.cos(time * 0.19));
    const wx = this.wind.x;
    const wz = this.wind.z;
    const dummy = this.dummy;
    const mesh = this.mesh;
    const n = this.activeCount;

    for (let i = 0; i < n; i++) {
      const p = this.particles[i];
      const flutter = Math.sin(time * p.swayFreq + p.phase);
      const swayX = Math.cos(time * p.swayFreq * 0.5 + p.phase) * p.swayAmp;
      const swayZ = flutter * p.swayAmp * 0.6;

      p.x += (wx + swayX) * dt;
      p.z += (wz + swayZ) * dt;
      p.y -= p.fallSpeed * (0.7 + 0.4 * Math.abs(flutter)) * dt;

      p.rx += p.srx * dt;
      p.ry += p.sry * dt;
      p.rz += p.srz * dt;

      if (p.y < this.killY || p.x * p.x + p.z * p.z > this.killRadiusSq) {
        this._spawn(p, false);
      }

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;

    // Slight warm glow at night so leaves stay readable against the dark sky.
    this.material.emissiveIntensity = 0.18 * nightFactor;
  }

  /** Flat maple-leaf outline (5 lobes + stem) extruded into a slightly cupped surface. */
  static createLeafGeometry(size) {
    const half = [
      [0.00, 1.00], [0.08, 0.70], [0.22, 0.80], [0.16, 0.48], [0.42, 0.62], [0.60, 0.70],
      [0.50, 0.42], [0.70, 0.46], [0.40, 0.20], [0.62, 0.08], [0.85, 0.12], [0.62, -0.08],
      [0.74, -0.22], [0.30, -0.22], [0.34, -0.48], [0.12, -0.40], [0.04, -0.50], [0.04, -0.85]
    ];
    const points = [];
    for (const pt of half) points.push(new THREE.Vector2(pt[0] * size, pt[1] * size));
    for (let i = half.length - 1; i >= 1; i--) points.push(new THREE.Vector2(-half[i][0] * size, half[i][1] * size));

    const geometry = new THREE.ShapeGeometry(new THREE.Shape(points));
    // Cup the leaf a little so it catches light differently as it tumbles.
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) / size;
      const y = pos.getY(i) / size;
      pos.setZ(i, (x * x * 0.18 + y * y * 0.06) * size);
    }
    geometry.computeVertexNormals();
    return geometry;
  }
}

window.MapleLeafSystem = MapleLeafSystem;
