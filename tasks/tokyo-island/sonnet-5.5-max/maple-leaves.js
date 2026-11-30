/* ==========================================================================
 * maple-leaves.js  –  MapleLeafSystem
 *
 * ~900 autumn leaves in ONE InstancedMesh (1 draw call).
 *
 * OBJECT POOL
 *   All state lives in pre-allocated typed arrays (structure-of-arrays).  A leaf never gets
 *   created or destroyed: when it leaves the bottom of the volume (or has rested on the ground
 *   for a few seconds) it is simply re-initialised ("recycled") at the top, or at the crown of a
 *   maple tree, with fresh random parameters.  No allocation happens per frame => no GC hitches
 *   and no leak, no matter how long the page runs.  Scale-in / scale-out hides the respawn.
 *
 * PARTICLE PHYSICS (per leaf, per frame – semi-implicit Euler)
 *   • lateral sway   : velocity = derivative of  A·sin(ωt)  (a pendulum-like glide) plus a second,
 *                      slower perpendicular wobble  -> figure-eight / spiral paths
 *   • wind           : global slowly varying vector + occasional gusts, weighted by a per-leaf drag
 *                      and low-pass filtered so the leaf accelerates smoothly
 *   • fall speed     : terminal-velocity style; a flat leaf (tilt≈0) catches more air and falls slower
 *                      than an edge-on leaf  ->  v = v0·(1.25 − 0.7·cos²(tilt))
 *   • attitude       : the leaf banks into its direction of travel (tilt ∝ lateral velocity), spins
 *                      about the vertical axis and ~20 % of the leaves tumble end over end
 *   • ground         : leaves touching the island surface (incl. Fuji's slope, pagoda roofs …) stop,
 *                      flatten, rest for a while and fade away before being recycled.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const { TAU, smoothstep, lerp, angleDiff, Random, GeometryBuilder, Soup, toonMaterial } = NS;

  /* ------------------------------------------------------------ leaf shape */
  // [direction (rad from +Y, clockwise), length, half-width (rad)] of the five lobes
  const LOBES = [[0, 0.6, 0.42], [0.98, 0.54, 0.38], [-0.98, 0.54, 0.38], [1.95, 0.36, 0.32], [-1.95, 0.36, 0.32]];

  function leafRadius(theta, k) {
    let r = 0.15; // sinus (valley) radius between the lobes
    for (let i = 0; i < LOBES.length; i++) {
      const L = LOBES[i];
      const d = Math.abs(angleDiff(L[0], theta)) / L[2];
      if (d < 1) r = Math.max(r, 0.15 + (L[1] - 0.15) * (1 - Math.pow(d, 1.3)));
    }
    if (r > 0.24) r *= 1 + (k % 2 ? 0.05 : -0.04); // serrated edge
    return r;
  }

  /**
   * Maple leaf lying flat in the XZ plane (normal +Y), ≈1.1 units long incl. the stem.
   * Blade = white vertex colour (instance colour tints it); veins = darker grey on both faces.
   */
  function makeMapleLeafGeometry() {
    const b = new GeometryBuilder(1);
    const N = 64;
    const P = (x, y, h) => [x, h || 0, -y]; // leaf plane (x right, y up)  ->  XZ plane, "up" = -Z
    const blade = new Soup();
    const pts = [];
    for (let k = 0; k < N; k++) {
      const th = -Math.PI + (k / N) * TAU;
      const r = leafRadius(th, k);
      pts.push([r * Math.sin(th), r * Math.cos(th) - 0.03]);
    }
    const c = P(0, -0.03);
    for (let k = 0; k < N; k++) {
      const a = pts[k], bb = pts[(k + 1) % N];
      blade.tri(c, P(a[0], a[1]), P(bb[0], bb[1]), [0, 1, 0]);
    }
    // stem
    blade.quad(P(-0.018, -0.1), P(0.018, -0.1), P(0.012, -0.47), P(-0.012, -0.47), [0, 1, 0]);
    b.add(blade, [1, 1, 1]);

    // veins on both faces (slightly above / below the blade to avoid z-fighting)
    const veins = new Soup();
    const addVein = (x0, y0, x1, y1, w0, w1) => {
      const dx = x1 - x0, dy = y1 - y0, l = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = -dy / l, ny = dx / l;
      for (const h of [0.004, -0.004]) {
        const hint = [0, h > 0 ? 1 : -1, 0];
        veins.quad(P(x0 + nx * w0, y0 + ny * w0, h), P(x1 + nx * w1, y1 + ny * w1, h), P(x1 - nx * w1, y1 - ny * w1, h), P(x0 - nx * w0, y0 - ny * w0, h), hint);
      }
    };
    for (let i = 0; i < LOBES.length; i++) {
      const L = LOBES[i];
      addVein(0, -0.03, Math.sin(L[0]) * L[1] * 0.88, Math.cos(L[0]) * L[1] * 0.88 - 0.03, 0.014, 0.004);
    }
    addVein(0, -0.1, 0, -0.46, 0.012, 0.01);
    b.add(veins, [0.55, 0.55, 0.55]);
    return b.build();
  }

  /** Autumn palette (sRGB). Weighted towards reds and oranges. */
  const PALETTE = [0xe02f2f, 0xe63b1f, 0xe85d04, 0xf06a0a, 0xf48c06, 0xfaa307, 0xffba08, 0xf2481c, 0xc9242a, 0xf9c74f, 0xff7b25, 0xe8352a];

  /* ======================================================================== */
  class MapleLeafSystem {
    /**
     * @param opts.count       pool size
     * @param opts.ground      fn(x,z) -> island-local ground height or -Infinity
     * @param opts.getIslandY  fn() -> current vertical bobbing offset of the island
     * @param opts.emitters    [{x,y,z,r}] tree crowns that shed leaves
     */
    constructor(opts) {
      opts = opts || {};
      const n = (this.capacity = opts.count || 900);
      this.active = n;
      this.ground = opts.ground || (() => -Infinity);
      this.getIslandY = opts.getIslandY || (() => 0);
      this.emitters = opts.emitters || [];
      // spawn volume: a cylinder biased away from the default camera so no huge leaf ever fills the lens
      this.bounds = { cx: -2, cz: -3, radius: 17, top: 18, bottom: -22 };
      this.rng = new Random(1234);
      this.landed = 0; // diagnostics

      const f = () => new Float32Array(n);
      this.x = f(); this.y = f(); this.z = f();
      this.vx = f(); this.vz = f();
      this.dirX = f(); this.dirZ = f();
      this.fall = f(); this.amp = f(); this.freq = f(); this.phase = f(); this.drag = f();
      this.tiltAmp = f(); this.flipSpeed = f(); this.flipAngle = f();
      this.yaw = f(); this.yawSpeed = f(); this.size = f(); this.age = f();
      this.rest = f(); this.restTotal = f(); this.landY = f(); this.tiltLast = f();
      this.state = new Uint8Array(n); // 0 = falling, 1 = resting on the ground

      this.geometry = makeMapleLeafGeometry();
      // a little self-illumination (following the leaf colour) keeps the leaves cheerful in the
      // toon shadow band and lets them stay readable against the night sky
      this.material = toonMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 0.18 });
      NS.enableEmissiveFromAlbedo(this.material);
      this.mesh = new THREE.InstancedMesh(this.geometry, this.material, n);
      this.mesh.frustumCulled = false; // instances move outside the geometry's own bounds
      this.mesh.name = 'MapleLeaves';

      const col = new THREE.Color();
      for (let i = 0; i < n; i++) {
        col.setHex(this.rng.pick(PALETTE));
        // small per-leaf brightness variation
        col.multiplyScalar(this.rng.range(0.85, 1.08));
        this.mesh.setColorAt(i, col);
        this._spawn(i, true);
      }
      this.mesh.instanceColor.needsUpdate = true;

      // scratch objects (re-used every frame -> zero garbage)
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._s = new THREE.Vector3();
      this._q1 = new THREE.Quaternion(); this._q2 = new THREE.Quaternion(); this._q3 = new THREE.Quaternion();
      this._ax = new THREE.Vector3(); this._ay = new THREE.Vector3(0, 1, 0);
      this.update(0, 0);
    }

    /** Resize the active part of the pool (adaptive quality / small viewports). */
    setActiveCount(n) {
      this.active = Math.max(0, Math.min(this.capacity, n | 0));
      this.mesh.count = this.active;
    }

    /** night = 0..1 from DayNightCycle: leaves glow a bit more in the dark. */
    setNight(night) {
      this.material.emissiveIntensity = 0.16 + 0.24 * night;
    }

    /** (Re)initialise leaf i – this is the object-pool "acquire". */
    _spawn(i, initial) {
      const R = this.rng, B = this.bounds;
      let x, y, z;
      if (!initial && this.emitters.length && R.next() < 0.3) {
        // shed from a maple crown
        const e = this.emitters[(R.next() * this.emitters.length) | 0];
        x = e.x + (R.next() - 0.5) * 2 * e.r; z = e.z + (R.next() - 0.5) * 2 * e.r;
        y = e.y + (R.next() - 0.4) * 1.2 + this.getIslandY();
      } else {
        const a = R.next() * TAU, r = Math.sqrt(R.next()) * B.radius; // uniform over the disc area
        x = B.cx + Math.cos(a) * r; z = B.cz + Math.sin(a) * r;
        y = initial ? B.bottom + 2 + R.next() * (B.top - B.bottom - 2) : B.top + R.next() * 4;
      }
      this.x[i] = x; this.y[i] = y; this.z[i] = z;
      const da = R.next() * TAU;
      this.dirX[i] = Math.cos(da); this.dirZ[i] = Math.sin(da);
      this.fall[i] = 0.6 + R.next() * 0.9;
      this.amp[i] = 0.5 + R.next() * 1.3;
      this.freq[i] = 0.9 + R.next() * 1.5;
      this.phase[i] = R.next() * TAU;
      this.drag[i] = 0.55 + R.next() * 0.7;
      this.tiltAmp[i] = 0.35 + R.next() * 0.8;
      this.flipSpeed[i] = R.next() < 0.22 ? (R.next() < 0.5 ? -1 : 1) * (1.5 + R.next() * 3) : 0;
      this.flipAngle[i] = R.next() * TAU;
      this.yaw[i] = R.next() * TAU;
      this.yawSpeed[i] = (R.next() - 0.5) * 3.2;
      this.size[i] = 0.42 + R.next() * 0.4;
      this.age[i] = initial ? 5 : 0;
      this.vx[i] = 0.5 * this.drag[i]; this.vz[i] = 0;
      this.state[i] = 0;
      this.rest[i] = 0;
    }

    /**
     * Advance the simulation.  `dt` is clamped by the caller (<= 0.1 s) so a long frame
     * can never make the integration explode.
     */
    update(dt, time) {
      const B = this.bounds;
      const bob = this.getIslandY();
      // --- wind: slow drift + intermittent gusts ------------------------------------------------
      const gust = Math.max(0, Math.sin(time * 0.21) * Math.sin(time * 0.13 + 1.3));
      const wx = 0.55 + 0.3 * Math.sin(time * 0.37) + 0.9 * gust;
      const wz = -0.15 + 0.2 * Math.sin(time * 0.29 + 2.1) - 0.25 * gust;
      const relax = 1 - Math.exp(-2.5 * dt); // low-pass for the horizontal velocity

      const m = this._m, p = this._p, s = this._s, q1 = this._q1, q2 = this._q2, q3 = this._q3, ax = this._ax, ay = this._ay;
      const x = this.x, y = this.y, z = this.z, vx = this.vx, vz = this.vz;

      for (let i = 0; i < this.active; i++) {
        let sc = this.size[i];
        let tilt = 0, roll = 0;
        const dx = this.dirX[i], dz = this.dirZ[i];

        if (this.state[i] === 0) {
          // ------------------------------------------------------------------ falling
          this.age[i] += dt;
          const ph = (this.phase[i] += this.freq[i] * dt);
          const cp = Math.cos(ph);
          // sway velocity = d/dt [A sin(ωt)], plus a slower perpendicular wobble
          const s1 = this.amp[i] * this.freq[i] * cp;
          const s2 = this.amp[i] * 0.46 * this.freq[i] * Math.cos(ph * 0.83 + 1.7);
          const tvx = dx * s1 - dz * s2 + wx * this.drag[i];
          const tvz = dz * s1 + dx * s2 + wz * this.drag[i];
          vx[i] += (tvx - vx[i]) * relax;
          vz[i] += (tvz - vz[i]) * relax;
          // attitude: bank into the motion, plus end-over-end tumbling for some leaves
          this.flipAngle[i] += this.flipSpeed[i] * dt;
          tilt = this.tiltAmp[i] * cp + this.flipAngle[i] * (this.flipSpeed[i] !== 0 ? 1 : 0);
          roll = 0.35 * this.tiltAmp[i] * Math.sin(ph * 1.3 + 0.7);
          const c = Math.cos(tilt);
          const fallV = this.fall[i] * (1.25 - 0.7 * c * c);
          y[i] -= fallV * dt;
          x[i] += vx[i] * dt;
          z[i] += vz[i] * dt;
          this.yaw[i] += this.yawSpeed[i] * dt;
          this.tiltLast[i] = tilt;

          // ---- ground contact (only evaluated near the island's height range)
          if (y[i] < 7) {
            const gh = this.ground(x[i], z[i]);
            if (gh > -1e5 && y[i] < gh + bob + 0.05) {
              this.state[i] = 1;
              this.landY[i] = gh + 0.05;
              this.rest[i] = 0;
              this.restTotal[i] = 2 + this.rng.next() * 4;
              this.landed++;
            }
          }
          if (y[i] < B.bottom) { this._spawn(i, false); continue; }
          sc *= smoothstep(0, 0.7, this.age[i]) * smoothstep(B.bottom, B.bottom + 5, y[i]);
        } else {
          // ------------------------------------------------------------------ resting
          this.rest[i] += dt;
          const flat = smoothstep(0, 0.5, this.rest[i]); // eases the leaf down onto the ground
          tilt = this.tiltLast[i] * (1 - flat);
          roll = 0;
          y[i] = this.landY[i] + bob;
          sc *= 1 - smoothstep(this.restTotal[i] - 1.0, this.restTotal[i], this.rest[i]);
          if (this.rest[i] >= this.restTotal[i]) { this._spawn(i, false); continue; }
        }

        // --------------------------------------------------- compose the instance matrix
        // orientation = tilt about the horizontal axis ⟂ travel direction · roll about the travel direction · yaw
        q3.setFromAxisAngle(ay, this.yaw[i]);
        q2.setFromAxisAngle(ax.set(dx, 0, dz), roll);
        q1.setFromAxisAngle(ax.set(dz, 0, -dx), tilt);
        q1.multiply(q2).multiply(q3);
        p.set(x[i], y[i], z[i]);
        s.set(sc, sc, sc);
        m.compose(p, q1, s);
        this.mesh.setMatrixAt(i, m);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }

    dispose() {
      this.geometry.dispose();
      this.material.dispose();
      if (this.mesh.dispose) this.mesh.dispose();
    }
  }

  Object.assign(NS, { MapleLeafSystem, makeMapleLeafGeometry });
})(window.TokyoIsland);
