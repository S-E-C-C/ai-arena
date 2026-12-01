/* ==========================================================================
 * Life.js — little moving things that make the island feel alive:
 *   a red double-decker bus and a black cab driving (on the left!) around
 *   the loop road, a tour boat cruising the Thames (it makes Tower Bridge
 *   open), and seagulls circling Big Ben by day.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util, L = LND.LAYOUT;
  const Z = new THREE.Vector3(0, 0, 1), Yax = new THREE.Vector3(0, 1, 0);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qw = new THREE.Quaternion();
  const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _s = new THREE.Vector3();

  /** Shortest signed angle difference (for smooth yaw damping). */
  const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

  class CityLife {
    constructor(island) {
      this.island = island;
      this.group = new THREE.Group();
      this.group.name = 'CityLife';
      this.time = 0;
      this.headMat = new THREE.MeshToonMaterial({ color: 0xfff6d0, emissive: 0xfff0b0, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.winMat = new THREE.MeshToonMaterial({ color: 0x33384a, emissive: 0xffd27a, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.glows = [];
      const bus = this._makeBus(), taxi = this._makeTaxi();
      this.vehicles = [
        { obj: bus, a: 0.3, speed: 1.5, dir: 1, lane: 0.22 },
        { obj: taxi, a: 2.9, speed: 2.2, dir: -1, lane: 0.22 },
      ];
      this.boat = this._makeBoat();
      this.boatPhase = -1.2;
      this.boatYaw = Math.PI / 2;
      this.boatLane = 0;
      this.boatX = 0;
      this._buildBirds();
    }

    _wheels(g, w, z0, z1, r) {
      const black = U.toon(0x23232b);
      for (const x of [-w, w]) for (const z of [z0, z1]) g.add(U.mesh(U.geoCyl(r, r, 0.06, 10), black, x, r, z, { rz: Math.PI / 2 }));
    }

    _makeBus() {
      const g = new THREE.Group();
      const red = U.toon(0xd7262b), cream = U.toon(0xf1e6d2);
      g.add(U.box(0.42, 0.66, 1.05, red, 0, 0.45, 0, { outline: 0.03 }));
      g.add(U.box(0.44, 0.13, 0.95, this.winMat, 0, 0.42, 0.02, { cast: false }));
      g.add(U.box(0.44, 0.13, 0.98, this.winMat, 0, 0.66, 0, { cast: false }));
      g.add(U.box(0.34, 0.14, 0.02, this.winMat, 0, 0.42, 0.53, { cast: false }));
      g.add(U.box(0.43, 0.04, 1.02, cream, 0, 0.55, 0, { cast: false }));
      g.add(U.box(0.4, 0.03, 1.0, cream, 0, 0.795, 0));
      g.add(U.box(0.3, 0.05, 0.02, U.toon(0x222222), 0, 0.73, 0.53, { cast: false })); // destination blind
      for (const x of [-0.13, 0.13]) g.add(U.box(0.07, 0.05, 0.02, this.headMat, x, 0.22, 0.53, { cast: false }));
      this._wheels(g, 0.2, -0.33, 0.33, 0.09);
      U.mergeStatic(g);
      const glow = U.makeGlowPoints([{ x: -0.13, y: 0.22, z: 0.6, size: 0.55, color: 0xfff2c8 }, { x: 0.13, y: 0.22, z: 0.6, size: 0.55, color: 0xfff2c8 }]);
      g.add(glow);
      this.glows.push(glow);
      this.group.add(g);
      return g;
    }

    _makeTaxi() {
      const g = new THREE.Group();
      const black = U.toon(0x2a2d36), sign = U.toon(0xffd23f, { emissive: 0xffb000, ei: 0.4 });
      g.add(U.box(0.36, 0.24, 0.72, black, 0, 0.22, 0, { outline: 0.03 }));
      g.add(U.box(0.32, 0.2, 0.42, black, 0, 0.44, -0.04, { outline: 0.025 }));
      g.add(U.box(0.33, 0.12, 0.36, this.winMat, 0, 0.45, -0.04, { cast: false }));
      g.add(U.box(0.12, 0.05, 0.07, sign, 0, 0.565, 0.02, { cast: false }));
      for (const x of [-0.12, 0.12]) g.add(U.box(0.06, 0.05, 0.02, this.headMat, x, 0.24, 0.365, { cast: false }));
      this._wheels(g, 0.17, -0.24, 0.24, 0.08);
      U.mergeStatic(g);
      const glow = U.makeGlowPoints([{ x: -0.12, y: 0.24, z: 0.42, size: 0.45, color: 0xfff2c8 }, { x: 0.12, y: 0.24, z: 0.42, size: 0.45, color: 0xfff2c8 }]);
      g.add(glow);
      this.glows.push(glow);
      this.group.add(g);
      return g;
    }

    _makeBoat() {
      const g = new THREE.Group();
      const white = U.toon(0xf6f7fa), navy = U.toon(0x23356e), blue = U.toon(0x3a7bc8);
      g.add(U.box(0.5, 0.22, 1.1, white, 0, 0.06, 0, { outline: 0.03 }));
      g.add(U.box(0.354, 0.22, 0.354, white, 0, 0.06, 0.55, { ry: Math.PI / 4, outline: 0.03 }));
      g.add(U.box(0.52, 0.05, 1.12, navy, 0, 0.1, 0, { cast: false }));
      g.add(U.box(0.4, 0.24, 0.6, blue, 0, 0.29, -0.08, { outline: 0.03 }));
      g.add(U.box(0.41, 0.08, 0.5, this.winMat, 0, 0.31, -0.08, { cast: false }));
      g.add(U.box(0.44, 0.03, 0.66, white, 0, 0.425, -0.08));
      g.add(U.cyl(0.012, 0.012, 0.35, 4, white, 0, 0.6, -0.35, { cast: false }));
      g.add(U.box(0.01, 0.08, 0.13, U.toon(0xd0213a), 0, 0.72, -0.42, { cast: false }));
      U.mergeStatic(g);
      // foam wake behind the stern
      this.wakeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.0, depthWrite: false });
      const wake = new THREE.Mesh(new THREE.CircleGeometry(0.5, 16).rotateX(-Math.PI / 2), this.wakeMat);
      wake.scale.set(0.55, 1, 1.7);
      wake.position.set(0, -0.03, -0.95);
      wake.userData.dynamic = true;
      g.add(wake);
      const glow = U.makeGlowPoints([{ x: 0, y: 0.31, z: 0.2, size: 0.9, color: 0xffd27a }]);
      g.add(glow);
      this.glows.push(glow);
      this.group.add(g);
      return g;
    }

    _buildBirds() {
      const n = 8, rng = U.rng(31);
      this.birds = [];
      for (let i = 0; i < n; i++) {
        this.birds.push({ a: rng() * 6.28, r: 3.6 + rng() * 4, h: 7.5 + rng() * 4, sp: (0.35 + rng() * 0.25) * (rng() < 0.3 ? -1 : 1), ph: rng() * 6.28, th: i / n });
      }
      const white = U.toon(0xf7f7f2);
      this.birdBody = new THREE.InstancedMesh(U.geoSphere(1, 8, 6), white, n);
      this.birdWings = new THREE.InstancedMesh(U.geoBox(1, 1, 1), U.toon(0xe9ecef), n * 2);
      for (const im of [this.birdBody, this.birdWings]) {
        im.frustumCulled = false;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.castShadow = true;
        this.group.add(im);
      }
    }

    _updateVehicles(dt) {
      const lp = L.loop;
      for (const v of this.vehicles) {
        // advance the ellipse parameter so the *arc-length* speed is constant
        const sa = Math.sin(v.a), ca = Math.cos(v.a);
        const tx = -lp.rx * sa, tz = lp.rz * ca, tl = Math.hypot(tx, tz);
        v.a += (v.dir * v.speed * dt) / tl;
        const dx = (tx / tl) * v.dir, dz = (tz / tl) * v.dir;
        // UK traffic keeps left: offset to the left of the driving direction
        const x = lp.cx + lp.rx * Math.cos(v.a) + dz * v.lane;
        const z = lp.cz + lp.rz * Math.sin(v.a) - dx * v.lane;
        v.obj.position.set(x, this.island.getHeight(x, z) + 0.03, z);
        v.obj.rotation.y = Math.atan2(dx, dz);
      }
    }

    _updateBoat(dt, env) {
      const ice = env.season.ice;
      // sinusoidal ping-pong along the river: it slows down and turns at both ends
      this.boatPhase += dt * 0.11 * (1 - ice * 0.7);
      const xc = 0.5, A = 11.6;
      const x = xc + Math.sin(this.boatPhase) * A;
      const vx = Math.cos(this.boatPhase) * A * 0.11;
      const dir = vx >= 0 ? 1 : -1;
      this.boatLane = U.damp(this.boatLane, dir * 0.55, 0.8, dt);
      const z = LND.riverZ(x) + this.boatLane;
      const vz = LND.riverSlope(x) * vx;
      if (Math.abs(vx) > 0.05) this.boatYaw += angDiff(this.boatYaw, Math.atan2(vx, vz)) * (1 - Math.exp(-2.5 * dt));
      const t = this.time;
      this.boat.position.set(x, L.river.level + 0.02 + Math.sin(t * 2.1) * 0.025, z);
      this.boat.rotation.set(Math.sin(t * 1.7) * 0.03, this.boatYaw, Math.sin(t * 1.3) * 0.04);
      this.wakeMat.opacity = U.clamp(Math.abs(vx) / 1.2, 0, 1) * 0.55 * (1 - ice);
      this.boatX = x;
    }

    _updateBirds(dt, env) {
      // birds go to roost at night and are scarce in winter (threshold per bird)
      const want = (1 - env.day.night) * env.season.birds;
      let k = 0;
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        b.a += (b.sp * dt * 3) / b.r;
        const vis = U.smoothstep(b.th, b.th + 0.12, want);
        const ca = Math.cos(b.a), sa = Math.sin(b.a);
        _p.set(ca * b.r, b.h + Math.sin(this.time * 0.8 + b.ph) * 0.4, sa * b.r);
        const dir = b.sp > 0 ? 1 : -1;
        _q.setFromAxisAngle(Yax, Math.atan2(-sa * dir, ca * dir));
        _q2.setFromAxisAngle(Z, -0.35 * dir); // bank into the turn
        _q.multiply(_q2);
        const sc = vis * 1.0;
        _m.compose(_p, _q, _s.set(0.07 * sc, 0.06 * sc, 0.2 * sc));
        this.birdBody.setMatrixAt(i, _m);
        const flap = Math.sin(this.time * 11 + b.ph) * 0.65;
        for (let side = -1; side <= 1; side += 2) {
          _qw.setFromAxisAngle(Z, flap * side);
          _v.set(0.15 * side * sc, 0, 0).applyQuaternion(_qw).add(_v2.set(0.04 * side * sc, 0.02 * sc, 0)).applyQuaternion(_q).add(_p);
          _q2.copy(_q).multiply(_qw);
          _m.compose(_v, _q2, _s.set(0.3 * sc, 0.015 * sc + 0.0001, 0.12 * sc));
          this.birdWings.setMatrixAt(k++, _m);
        }
      }
      this.birdBody.instanceMatrix.needsUpdate = true;
      this.birdWings.instanceMatrix.needsUpdate = true;
    }

    update(dt, env) {
      this.time += dt;
      this._updateVehicles(dt);
      this._updateBoat(dt, env);
      this._updateBirds(dt, env);
      const lv = env.lamps.city;
      this.headMat.emissiveIntensity = lv;
      this.winMat.emissiveIntensity = lv * 0.85;
      for (const g of this.glows) g.material.uniforms.uIntensity.value = lv * 0.9;
    }
  }

  LND.CityLife = CityLife;
})();
