/*
 * MapleLeafSystem
 * Instanced pools (maple + ginkgo). Each slot is a permanent particle:
 * when it falls past the island it is respawned in place — no mesh alloc,
 * no growth over time. Positions live in typed arrays; one dummy Object3D
 * writes instance matrices.
 */

const MAPLE_COLORS = [0xe23d28, 0xf08a12, 0xc1121f, 0xf4a261, 0x9b2226, 0xffba08];
const GINKGO_COLORS = [0xffe066, 0xf4c430, 0xe8b923, 0xfff1a8];

function mapleGeometry() {
  const s = new THREE.Shape();
  const pts = [
    [0.00, 1.15],
    [0.16, 0.74],
    [0.62, 0.82],
    [0.30, 0.50],
    [0.98, 0.34],
    [0.36, 0.14],
    [0.74, -0.22],
    [0.18, -0.02],
    [0.28, -0.58],
    [0.05, -0.16],
    [0.04, -0.72],
    [-0.04, -0.72],
    [-0.05, -0.16],
    [-0.28, -0.58],
    [-0.18, -0.02],
    [-0.74, -0.22],
    [-0.36, 0.14],
    [-0.98, 0.34],
    [-0.30, 0.50],
    [-0.62, 0.82],
    [-0.16, 0.74]
  ];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const geo = new THREE.ShapeGeometry(s, 2);
  geo.scale(0.46, 0.46, 0.46);
  return geo;
}

function ginkgoGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.55);
  s.quadraticCurveTo(0.08, -0.05, 0.72, 0.28);
  s.quadraticCurveTo(0.35, 0.42, 0.15, 0.78);
  s.quadraticCurveTo(0, 0.5, -0.15, 0.78);
  s.quadraticCurveTo(-0.35, 0.42, -0.72, 0.28);
  s.quadraticCurveTo(-0.08, -0.05, 0, -0.55);
  const geo = new THREE.ShapeGeometry(s, 3);
  geo.scale(0.5, 0.5, 0.5);
  return geo;
}

class MapleLeafSystem {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "MapleLeaves";
    this._dummy = new THREE.Object3D();
    this.maple = this._make(mapleGeometry(), MAPLE_COLORS, 150, 0.92);
    this.ginkgo = this._make(ginkgoGeometry(), GINKGO_COLORS, 40, 0.78);
    this.group.add(this.maple.mesh, this.ginkgo.mesh);
    this.count = this.maple.count + this.ginkgo.count;
  }

  _make(geo, colors, count, baseScale) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const batch = {
      mesh: mesh,
      mat: mat,
      count: count,
      baseScale: baseScale,
      ox: new Float32Array(count),
      oz: new Float32Array(count),
      y: new Float32Array(count),
      rx: new Float32Array(count),
      ry: new Float32Array(count),
      rz: new Float32Array(count),
      spinX: new Float32Array(count),
      spinY: new Float32Array(count),
      spinZ: new Float32Array(count),
      phase: new Float32Array(count),
      freq: new Float32Array(count),
      sway: new Float32Array(count),
      speed: new Float32Array(count),
      scale: new Float32Array(count),
      flutter: new Float32Array(count)
    };
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this._respawn(batch, i, true);
      color.setHex(colors[i % colors.length]);
      mesh.setColorAt(i, color);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this._write(batch, 0);
    return batch;
  }

  /* Recycle one slot. initial=true spreads leaves through the air so the first frame is full. */
  _respawn(batch, i, initial) {
    const a = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * 12.2;
    batch.ox[i] = Math.cos(a) * rad;
    batch.oz[i] = Math.sin(a) * rad;
    batch.y[i] = initial ? -1.5 + Math.random() * 18 : 13.5 + Math.random() * 5.5;
    batch.rx[i] = Math.random() * Math.PI * 2;
    batch.ry[i] = Math.random() * Math.PI * 2;
    batch.rz[i] = Math.random() * Math.PI * 2;
    const flip = Math.random() < 0.5 ? -1 : 1;
    batch.spinX[i] = flip * (0.6 + Math.random() * 2.1);
    batch.spinY[i] = (Math.random() - 0.5) * 0.7;
    batch.spinZ[i] = -flip * (0.5 + Math.random() * 2.0);
    batch.phase[i] = Math.random() * Math.PI * 2;
    batch.freq[i] = 0.75 + Math.random() * 1.25;
    batch.sway[i] = 0.4 + Math.random() * 1.15;
    batch.speed[i] = 0.9 + Math.random() * 1.2;
    batch.scale[i] = batch.baseScale * (0.62 + Math.random() * 0.85);
    batch.flutter[i] = 2.2 + Math.random() * 2.6;
  }

  _write(batch, time) {
    const dummy = this._dummy;
    const windX = Math.sin(time * 0.17) * 1.25;
    const windZ = Math.cos(time * 0.13) * 0.65;
    for (let i = 0; i < batch.count; i++) {
      const sway = Math.sin(time * batch.freq[i] + batch.phase[i]) * batch.sway[i];
      const swayZ = Math.cos(time * batch.freq[i] * 0.82 + batch.phase[i]) * batch.sway[i] * 0.55;
      const flutter = Math.sin(time * batch.flutter[i] + batch.phase[i]) * 0.4;
      dummy.position.set(batch.ox[i] + sway + windX, batch.y[i], batch.oz[i] + swayZ + windZ);
      dummy.rotation.set(batch.rx[i] + flutter, batch.ry[i], batch.rz[i]);
      dummy.scale.setScalar(batch.scale[i]);
      dummy.updateMatrix();
      batch.mesh.setMatrixAt(i, dummy.matrix);
    }
    batch.mesh.instanceMatrix.needsUpdate = true;
  }

  /*
   * 粒子物理：等速下落 + 正弦左右擺動 + 自轉。
   * 低於島底就把同一個 instance 重生到上空（物件池），不 new 網格。
   */
  _step(batch, dt, time) {
    for (let i = 0; i < batch.count; i++) {
      batch.y[i] -= batch.speed[i] * dt;
      batch.rx[i] += batch.spinX[i] * dt;
      batch.ry[i] += batch.spinY[i] * dt;
      batch.rz[i] += batch.spinZ[i] * dt;
      if (batch.y[i] < -8) this._respawn(batch, i, false);
    }
    this._write(batch, time);
  }

  update(dt, time) {
    this._step(this.maple, dt, time);
    this._step(this.ginkgo, dt, time);
  }

  applyMood(state) {
    const dim = 1 - state.light * 0.3;
    this.maple.mat.color.setScalar(dim);
    this.ginkgo.mat.color.setScalar(dim);
  }
}
