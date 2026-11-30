'use strict';
/* ==========================================================================
 * leaves.js — MapleLeafSystem
 *
 * ONE InstancedMesh (single draw call) + a fixed pool of leaf records stored
 * in typed arrays. Nothing is allocated after construction:
 *   falling leaf  --(touches island top)-->  landed leaf  --(timer)--> shrinks
 *   --> respawn at the top (object-pool recycling). Leaves that drift away
 *   or fall below the island are recycled the same way.
 * ========================================================================== */

/** Draws a maple leaf (silhouette + veins) into a canvas used as colour+alpha map. */
function makeMapleLeafTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const cx = 64, cy = 76, R = 54;

  // Polar silhouette: 5 sharp lobes (top, 2 sides, 2 lower), notches between them.
  const radius = (a) => {
    const lobes = Math.pow(Math.abs(Math.cos(2.5 * a)), 0.75);
    let r = 0.3 + 0.7 * lobes;
    r *= 1 - 0.3 * smoothstep(1.2, 2.6, Math.abs(a));   // lower lobes are smaller
    r *= 1 + 0.14 * Math.exp(-Math.pow(a / 0.35, 2));    // longer centre lobe
    r *= 1 + 0.06 * Math.sin(24 * a);                     // serrated edge
    return r;
  };
  g.beginPath();
  const N = 200;
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI + (i / N) * TAU;
    const r = radius(a) * R;
    const x = cx + Math.sin(a) * r, y = cy - Math.cos(a) * r;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
  const grad = g.createLinearGradient(0, 10, 0, 110);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(1, '#d7d7d7');
  g.fillStyle = grad;
  g.fill();

  // Stem
  g.strokeStyle = '#cfcfcf';
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx, cy + 6); g.lineTo(cx, 124); g.stroke();

  // Veins (darker => tinted by instance colour)
  g.strokeStyle = 'rgba(70,30,20,0.42)';
  g.lineWidth = 2.2;
  [0, 1.256, -1.256, 2.51, -2.51].forEach((a) => {
    const r = radius(a) * R * 0.88;
    g.beginPath(); g.moveTo(cx, cy + 4); g.lineTo(cx + Math.sin(a) * r, cy - Math.cos(a) * r); g.stroke();
  });
  g.lineWidth = 1.2;
  [[0, 0.5], [1.256, 0.55], [-1.256, 0.55]].forEach(([a, f]) => {
    const r = radius(a) * R * f;
    const bx = cx + Math.sin(a) * r, by = cy - Math.cos(a) * r;
    for (const s of [-1, 1]) {
      g.beginPath(); g.moveTo(bx, by);
      g.lineTo(bx + Math.sin(a + s * 0.7) * R * 0.25, by - Math.cos(a + s * 0.7) * R * 0.25); g.stroke();
    }
  });

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

class MapleLeafSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {{island:Island, maxCount:number, count:number}} opts
   */
  constructor(scene, opts) {
    this.island = opts.island;
    this.max = opts.maxCount || 900;
    this.count = Math.min(opts.count || 600, this.max);

    // Simulation volume (world units)
    this.topY = 20;
    this.bottomY = -16;
    this.spawnRadius = 27;
    this.killRadius = 48;
    this.groundOffset = 0.05;

    const N = this.max;
    // --- per-leaf state (structure-of-arrays => cache friendly, zero GC) ---
    this.pos = new Float32Array(N * 3);
    this.fall = new Float32Array(N);       // base fall speed (u/s)
    this.swayAmp = new Float32Array(N);    // horizontal sway amplitude (u)
    this.swayFreq = new Float32Array(N);   // sway angular frequency (rad/s)
    this.swayPhase = new Float32Array(N);
    this.yaw = new Float32Array(N);
    this.spin = new Float32Array(N);       // yaw spin speed (rad/s)
    this.roll = new Float32Array(N);       // in-plane rotation
    this.size = new Float32Array(N);
    this.age = new Float32Array(N);        // used for scale-in
    this.state = new Uint8Array(N);        // 0 falling, 1 landed
    this.timer = new Float32Array(N);      // landed: seconds until shrink
    this.shrink = new Float32Array(N);     // landed: 1 -> 0 scale factor

    const tex = makeMapleLeafTexture();
    this.material = toon(0xffffff, {
      map: tex, alphaTest: 0.5, side: THREE.DoubleSide,
      emissive: 0x3a1204, emissiveIntensity: 0.6
    });
    const geo = new THREE.PlaneGeometry(1, 1);
    this.mesh = new THREE.InstancedMesh(geo, this.material, N);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // leaves surround the camera; bounds are not meaningful
    this.mesh.count = this.count;
    this.mesh.name = 'MapleLeaves';
    scene.add(this.mesh);

    // Autumn palette
    const palette = [0xe0301e, 0xff5a1f, 0xff8a1f, 0xffb21f, 0xd62828, 0xf2711c, 0xffc83d, 0xc0392b].map((c) => new THREE.Color(c));
    this.rng = makeRng(9001);
    for (let i = 0; i < N; i++) {
      this.mesh.setColorAt(i, palette[(this.rng() * palette.length) | 0]);
      this._spawn(i, true);
    }
    this.mesh.instanceColor.needsUpdate = true;

    this._dummy = new THREE.Object3D();
    this._dummy.rotation.order = 'YXZ'; // yaw spin -> flutter tilt -> in-plane roll
    this.wind = { x: 0, z: 0 };
  }

  /** (Re)initialise leaf i. initial=true scatters it through the whole volume. */
  _spawn(i, initial) {
    const r = this.rng;
    const a = r() * TAU, d = Math.sqrt(r()) * this.spawnRadius;
    const i3 = i * 3;
    this.pos[i3] = Math.cos(a) * d - (initial ? 0 : 6);   // spawn slightly upwind
    this.pos[i3 + 1] = initial ? lerp(this.bottomY, this.topY, r()) : this.topY + r() * 5;
    this.pos[i3 + 2] = Math.sin(a) * d;
    this.fall[i] = 1.3 + r() * 1.5;
    this.swayAmp[i] = 0.5 + r() * 1.3;
    this.swayFreq[i] = 0.8 + r() * 1.6;
    this.swayPhase[i] = r() * TAU;
    this.yaw[i] = r() * TAU;
    this.spin[i] = (r() - 0.5) * 3.0;
    this.roll[i] = r() * TAU;
    this.size[i] = 0.62 + r() * 0.55;
    this.age[i] = initial ? 1 : 0;
    this.state[i] = 0;
    this.shrink[i] = 1;
  }

  setCount(n) {
    this.count = clamp(Math.round(n), 100, this.max);
    this.mesh.count = this.count;
  }

  /**
   * @param {number} dt seconds since last frame
   * @param {number} t  global animation time (s)
   * @param {number} groundY world Y of the island top surface (it bobs)
   */
  update(dt, t, groundY) {
    // ---- Wind: slow, layered sines => lazy gusts. Applied as velocity.
    const wx = 0.9 + 0.55 * Math.sin(t * 0.23) + 0.3 * Math.sin(t * 0.71 + 1.3);
    const wz = 0.3 * Math.sin(t * 0.17 + 2.0);
    this.wind.x = wx; this.wind.z = wz;

    const n = this.count, pos = this.pos, d = this._dummy;
    const landY = groundY + this.groundOffset;
    const killR2 = this.killRadius * this.killRadius;

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      let scale = this.size[i];

      if (this.state[i] === 2) {
        // ---- Dying in place (touched the rock): quick shrink, then recycle.
        this.shrink[i] -= dt * 4;
        if (this.shrink[i] <= 0) { this._spawn(i, false); continue; }
        scale *= this.shrink[i];
        d.position.set(pos[i3], pos[i3 + 1], pos[i3 + 2]);
        d.rotation.set(-1.2, this.yaw[i], this.roll[i]);
      } else if (this.state[i] === 1) {
        // ---- Landed: lie flat on the (bobbing) island, then shrink away & recycle.
        this.timer[i] -= dt;
        if (this.timer[i] < 0) {
          this.shrink[i] -= dt * 1.8;
          if (this.shrink[i] <= 0) { this._spawn(i, false); continue; }
        }
        scale *= this.shrink[i];
        pos[i3 + 1] = landY;
        d.position.set(pos[i3], pos[i3 + 1], pos[i3 + 2]);
        d.rotation.set(-Math.PI / 2, this.yaw[i], this.roll[i]);
      } else {
        // ---- Falling leaf physics -------------------------------------------
        // phase of this leaf's personal oscillation
        const ph = t * this.swayFreq[i] + this.swayPhase[i];
        // Vertical: leaves "glide and stall" — speed oscillates 50..100 % of base.
        const flutter = 0.75 + 0.25 * Math.sin(ph * 1.7);
        pos[i3 + 1] -= this.fall[i] * flutter * dt;
        // Horizontal: wind drift + derivative of a sine => position sways as
        // amp*sin(ph) (pendulum-like left/right swing), z uses a different phase.
        pos[i3] += (wx + this.swayAmp[i] * this.swayFreq[i] * Math.cos(ph)) * dt;
        pos[i3 + 2] += (wz + this.swayAmp[i] * 0.6 * this.swayFreq[i] * 0.8 * Math.cos(ph * 0.8 + 1.0)) * dt;
        // Rotation: slow yaw spin + flutter tilt around X + roll that follows the sway.
        this.yaw[i] += this.spin[i] * dt;
        const tilt = -1.15 + Math.sin(ph * 1.3) * 0.75;
        const roll = this.roll[i] + Math.cos(ph) * 0.8;
        if (this.age[i] < 1) this.age[i] = Math.min(1, this.age[i] + dt * 1.5);
        scale *= this.age[i];

        const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
        // Landing test against the real (wobbly) island outline.
        if (y <= landY && y > landY - 0.6) {
          const rr = Math.sqrt(x * x + z * z);
          if (rr < Island.radiusAt(Math.atan2(z, x)) - 0.15) {
            this.state[i] = 1;
            this.timer[i] = 2.5 + this.rng() * 4;
            this.shrink[i] = 1;
            this.roll[i] = this.rng() * TAU;
            pos[i3 + 1] = landY;
          }
        }
        // Drifted *into* the island's rock body (e.g. blown sideways under the rim):
        // fade it out in place instead of letting it clip through the stone.
        if (y < landY - 0.6 && y > -11.2) {
          const rr2 = x * x + z * z;
          const lim = (y > -2.3 ? 9.6 : 8.4 * (1 + (y + 2.3) / 8.8)) + 0.2;
          if (rr2 < lim * lim) { this.state[i] = 2; this.shrink[i] = 1; }
        }
        // Recycle: fell below the world, or blew too far away.
        if (y < this.bottomY || x * x + z * z > killR2) { this._spawn(i, false); continue; }

        d.position.set(x, y, z);
        d.rotation.set(tilt, this.yaw[i], roll);
      }
      d.scale.set(scale, scale, scale);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
