/* =====================================================================
 * mapleLeafSystem.js — MapleLeafSystem
 *
 * Fixed-size object pool rendered by ONE InstancedMesh:
 *   • All particle state lives in pre-allocated typed arrays
 *     (structure-of-arrays). Nothing is allocated per frame → no GC
 *     pauses, constant memory however long the page runs.
 *   • A leaf is never destroyed. When it leaves the volume (falls below
 *     the floor / drifts too far) or finishes resting on the ground it is
 *     recycled by re-initialising its slot at the top (`_spawn`).
 *   • `setActiveCount()` lets the adaptive-quality controller shrink or
 *     grow the visible population without reallocating (mesh.count).
 *
 * Physics of a falling leaf (cheap, but reads as natural):
 *   s(t)        = sin(ω·t + φ)            pendulum oscillator per leaf
 *   lateral vel = s · A  along a per-leaf heading + global wind gusts
 *   fall speed  = v0 · (0.45 + 0.85·s²)   fastest mid-swing, almost hovering
 *                                          at the turning points (like a real
 *                                          leaf "rocking" down)
 *   orientation = tumbling spin (per-axis rates) + roll/pitch tied to s,
 *                 so the leaf banks into each swing.
 * Leaves that touch the island surface land, lie flat for a few seconds,
 * shrink away and respawn.
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  const SPAWN_RADIUS = 17;
  const TOP = 17;
  const FLOOR = -24;
  const MAX_DIST2 = 30 * 30;
  const FALLING = 0, LANDED = 1;

  class MapleLeafSystem {
    /**
     * @param {object} o
     * @param {number} o.maxCount  pool size (upper bound, allocated once)
     * @param {object} o.ground    { isOverIsland(x,z), heightAt(x,z) }
     */
    constructor(o) {
      this.max = o.maxCount;
      this.active = o.maxCount;
      this.ground = o.ground;
      this.landed = 0;

      this.material = new THREE.MeshToonMaterial({
        color: 0xffffff,
        gradientMap: U.toonGradient(3),
        side: THREE.DoubleSide,
        emissive: 0x2a0800,
        emissiveIntensity: 1,
      });
      this.mesh = new THREE.InstancedMesh(U.mapleLeafGeometry(), this.material, this.max);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.mesh.castShadow = false;
      this.mesh.receiveShadow = false;
      this.mesh.name = 'MapleLeaves';

      const n = this.max;
      const F = () => new Float32Array(n);
      this.px = F(); this.py = F(); this.pz = F();
      this.fall = F(); this.amp = F(); this.freq = F(); this.phase = F(); this.heading = F();
      this.rx = F(); this.ry = F(); this.rz = F();
      this.wx = F(); this.wy = F(); this.wz = F();
      this.size = F(); this.timer = F();
      this.state = new Uint8Array(n);

      const col = new THREE.Color();
      for (let i = 0; i < n; i++) {
        this._spawn(i, true);
        this.mesh.setColorAt(i, col.set(U.LEAF_PALETTE[i % U.LEAF_PALETTE.length]).offsetHSL(U.rand(-0.015, 0.015), 0, U.rand(-0.06, 0.04)));
      }
      this.mesh.instanceColor.needsUpdate = true;

      // scratch objects reused every frame
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._e = new THREE.Euler(0, 0, 0, 'YXZ');
      this._s = new THREE.Vector3();
    }

    /** (Re)initialise slot i. `initial` scatters leaves through the whole column. */
    _spawn(i, initial) {
      const a = Math.random() * U.TAU;
      const r = Math.sqrt(Math.random()) * SPAWN_RADIUS; // uniform over the disc
      this.px[i] = Math.cos(a) * r;
      this.pz[i] = Math.sin(a) * r;
      this.py[i] = initial ? U.rand(FLOOR * 0.6, TOP) : U.rand(TOP - 2, TOP + 3);
      this.fall[i] = U.rand(0.55, 1.15);
      this.amp[i] = U.rand(0.6, 1.5);
      this.freq[i] = U.rand(1.1, 2.3);
      this.phase[i] = Math.random() * U.TAU;
      this.heading[i] = Math.random() * U.TAU;
      this.rx[i] = Math.random() * U.TAU;
      this.ry[i] = Math.random() * U.TAU;
      this.rz[i] = Math.random() * U.TAU;
      this.wx[i] = U.rand(-2.2, 2.2);
      this.wy[i] = U.rand(-1.4, 1.4);
      this.wz[i] = U.rand(-2.6, 2.6);
      this.size[i] = U.rand(0.7, 1.3);
      this.state[i] = FALLING;
      this.timer[i] = 0;
    }

    /** Change visible population without any allocation. */
    setActiveCount(n) {
      n = Math.max(0, Math.min(this.max, Math.round(n)));
      for (let i = this.active; i < n; i++) this._spawn(i, true);
      this.active = n;
      this.mesh.count = n;
    }

    update(dt, t) {
      // Global wind: sum of slow sines = gusty but continuous breeze
      const windX = 0.35 * Math.sin(t * 0.21) + 0.2 * Math.sin(t * 0.53 + 1.3);
      const windZ = 0.25 * Math.cos(t * 0.17 + 0.4) + 0.1 * Math.sin(t * 0.41);
      const ground = this.ground;
      const m = this._m, p = this._p, q = this._q, e = this._e, s = this._s;
      let landed = 0;

      for (let i = 0; i < this.active; i++) {
        let scale = this.size[i];

        if (this.state[i] === FALLING) {
          const sw = Math.sin(t * this.freq[i] + this.phase[i]); // pendulum oscillator
          const lateral = sw * this.amp[i];
          this.px[i] += (windX + Math.cos(this.heading[i]) * lateral) * dt;
          this.pz[i] += (windZ + Math.sin(this.heading[i]) * lateral) * dt;
          this.py[i] -= this.fall[i] * (0.45 + 0.85 * sw * sw) * dt;
          this.rx[i] += this.wx[i] * dt;
          this.ry[i] += this.wy[i] * dt;
          this.rz[i] += this.wz[i] * dt;

          const x = this.px[i], y = this.py[i], z = this.pz[i];
          // Landing test only near ground level (cheap early-out)
          if (y < 4.2 && y > -1 && ground.isOverIsland(x, z)) {
            const gh = ground.heightAt(x, z);
            if (y <= gh + 0.04) {
              this.state[i] = LANDED;
              this.py[i] = gh + 0.03 + Math.random() * 0.01;
              this.timer[i] = U.rand(2.5, 6);
            }
          } else if (y < FLOOR || x * x + z * z > MAX_DIST2) {
            this._spawn(i, false);
          }
          // banking into each swing
          e.set(this.rx[i] + sw * 0.5, this.ry[i], this.rz[i] + sw * 0.75);
        }

        if (this.state[i] === LANDED) {
          landed++;
          this.timer[i] -= dt;
          if (this.timer[i] < 0.8) scale *= Math.max(this.timer[i], 0) / 0.8; // shrink away
          if (this.timer[i] <= 0) {
            this._spawn(i, false);
            scale = this.size[i];
            e.set(this.rx[i], this.ry[i], this.rz[i]);
          } else {
            e.set(-Math.PI / 2, this.ry[i], this.rz[i]); // lie flat, keep heading
          }
        }

        p.set(this.px[i], this.py[i], this.pz[i]);
        q.setFromEuler(e);
        s.set(scale, scale, scale);
        m.compose(p, q, s);
        this.mesh.setMatrixAt(i, m);
      }
      this.landed = landed;
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  TI.MapleLeafSystem = MapleLeafSystem;
})(window.TI);
