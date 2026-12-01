/* ==========================================================================
 * Landmarks.js — London Eye and Tower Bridge.
 *   LondonEye   : rotating wheel (1 rev / min), 32 capsules that stay level
 *                 (instanced + instanced outline), colour-cycling LED rim at night.
 *   TowerBridge : two gothic towers, blue suspension chains, high walkways and
 *                 bascules that lift when the tour boat approaches. String lights
 *                 along the chains switch on at dusk.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util, L = LND.LAYOUT;
  const TAU = Math.PI * 2;

  // scratch objects (no per-frame allocation)
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

  /* ======================================================== London Eye */
  class LondonEye {
    constructor(island) {
      const x = L.eye.x, z = L.eye.z;
      this.group = new THREE.Group();
      this.group.name = 'LondonEye';
      this.group.position.set(x, island.getHeight(x, z), z);
      this.H = 4.95; // hub height (lowest capsule clears the boarding platform)
      this.R = 4.0; // wheel radius
      this.n = 32; // capsules
      this.angle = 0;
      this._c = new THREE.Color();
      this.rimMat = new THREE.MeshToonMaterial({ color: 0xeef3fa, emissive: 0xff66cc, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.podMat = new THREE.MeshToonMaterial({ color: 0xc4e6f7, emissive: 0xcdeeff, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this._buildStatic();
      this._buildWheel();
      this._buildPods();
      this.light = new THREE.PointLight(0xff88dd, 0, 11, 1.5);
      this.light.position.set(0, this.H, 1.8);
      this.group.add(this.light);
    }

    _buildStatic() {
      const g = new THREE.Group(), H = this.H;
      const white = U.toon(0xf4f6fb), steel = U.toon(0xb7c1cf), deck = U.toon(0xd5dae3), stone = U.toon(0xbfb6a6);
      // boarding platform + leg footings
      g.add(U.box(3.6, 0.28, 1.5, deck, 0, 0.14, 0.1, { outline: 0.04 }));
      g.add(U.box(3.2, 0.5, 0.5, stone, 0, -0.1, 2.6, { outline: 0.04 }));
      // A-frame legs leaning from the land side to the spindle
      for (const sx of [-2.2, 2.2]) g.add(U.beam(sx, 0.1, 2.6, 0, H, 0.85, 0.1, white, { outline: 0.03 }));
      g.add(U.beam(-1.3, 2.4, 1.9, 1.3, 2.4, 1.9, 0.06, white)); // cross tie
      // spindle
      g.add(U.mesh(U.geoCyl(0.16, 0.16, 1.0, 10), steel, 0, H, 0.45, { rx: Math.PI / 2, outline: 0.03 }));
      // backstay cables
      for (const sx of [-1.4, 1.4]) g.add(U.beam(0, H, 0.85, sx, 0.1, 4.2, 0.018, steel, { cast: false }));
      this.group.add(U.mergeStatic(g));
    }

    _buildWheel() {
      const R = this.R, n = this.n;
      this.wheel = new THREE.Group();
      this.wheel.position.y = this.H;
      this.wheel.userData.dynamic = true; // rotates every frame
      const st = new THREE.Group(), steel = U.toon(0xc2cbd8);
      st.add(U.mesh(new THREE.TorusGeometry(R, 0.075, 6, 80), this.rimMat, 0, 0, 0.2));
      st.add(U.mesh(new THREE.TorusGeometry(R, 0.075, 6, 80), this.rimMat, 0, 0, -0.2));
      st.add(U.mesh(new THREE.TorusGeometry(R - 0.32, 0.04, 6, 80), steel, 0, 0, 0, { cast: false }));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU, c = Math.cos(a), s = Math.sin(a);
        st.add(U.mesh(U.geoCyl(0.03, 0.03, 0.44, 5), steel, c * R, s * R, 0, { rx: Math.PI / 2, cast: false }));
        st.add(U.beam(c * (R - 0.32), s * (R - 0.32), 0, c * R, s * R, 0.2, 0.02, steel, { cast: false })); // truss
        st.add(U.beam(0, 0, 0.16, c * (R - 0.05), s * (R - 0.05), 0.2, 0.012, steel, { cast: false })); // spokes
        st.add(U.beam(0, 0, -0.16, c * (R - 0.05), s * (R - 0.05), -0.2, 0.012, steel, { cast: false }));
      }
      st.add(U.mesh(U.geoCyl(0.34, 0.34, 0.7, 16), steel, 0, 0, 0, { rx: Math.PI / 2, outline: 0.04 }));
      U.mergeStatic(st);
      this.wheel.add(st);
      // LED halo points ride on the rim (they rotate with the wheel)
      const pts = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        pts.push({ x: Math.cos(a) * R, y: Math.sin(a) * R, z: 0.22, size: 0.9, color: 0xffffff });
      }
      this.glow = U.makeGlowPoints(pts);
      this.wheel.add(this.glow);
      this.group.add(this.wheel);
    }

    _buildPods() {
      const geo = new THREE.SphereGeometry(1, 14, 10);
      this.pods = new THREE.InstancedMesh(geo, this.podMat, this.n);
      this.podLines = new THREE.InstancedMesh(geo, U.OUTLINE, this.n);
      for (const im of [this.pods, this.podLines]) {
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.frustumCulled = false; // instances spread far beyond the base sphere
        this.group.add(im);
      }
      this.pods.castShadow = true;
      this._placePods();
    }

    /** Capsules ride on the rim but counter-rotate so they always stay level. */
    _placePods() {
      const R = this.R + 0.32;
      _q.identity();
      for (let i = 0; i < this.n; i++) {
        const a = (i / this.n) * TAU + this.angle;
        _p.set(Math.cos(a) * R, this.H + Math.sin(a) * R, 0);
        _m.compose(_p, _q, _s.set(0.24, 0.22, 0.46));
        this.pods.setMatrixAt(i, _m);
        _m.compose(_p, _q, _s.set(0.28, 0.26, 0.5)); // inverted hull = ink outline
        this.podLines.setMatrixAt(i, _m);
      }
      this.pods.instanceMatrix.needsUpdate = true;
      this.podLines.instanceMatrix.needsUpdate = true;
    }

    update(dt, env) {
      this.angle += dt * (TAU / 60); // one revolution per minute
      this.wheel.rotation.z = this.angle;
      this._placePods();
      // night lights: slowly cycling LED colour on the rim, glowing capsules
      const lv = env.lamps.eye;
      this._c.setHSL((env.time * 0.035) % 1, 0.85, 0.62);
      this.rimMat.emissive.copy(this._c);
      this.rimMat.emissiveIntensity = lv * 0.9;
      this.podMat.emissiveIntensity = lv * 0.5;
      this.light.color.copy(this._c);
      this.light.intensity = lv * 1.4;
      const gu = this.glow.material.uniforms;
      gu.uIntensity.value = lv * 0.85;
      if (lv > 0.001) {
        const col = this.glow.geometry.attributes.aColor;
        for (let i = 0; i < col.count; i++) {
          this._c.setHSL((env.time * 0.035 + i / col.count) % 1, 0.8, 0.62);
          col.setXYZ(i, this._c.r, this._c.g, this._c.b);
        }
        col.needsUpdate = true;
      }
    }
  }

  /* ======================================================= Tower Bridge */
  class TowerBridge {
    constructor(island) {
      const bx = L.bridge.x, bz = LND.riverZ(bx);
      this.group = new THREE.Group();
      this.group.name = 'TowerBridge';
      this.group.position.set(bx, 0, bz);
      this.open = 0;
      this.windowMat = new THREE.MeshToonMaterial({ color: 0x3b3654, emissive: 0xffc06a, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.roofMat = U.toon(0x46627a, { unique: true });
      this._roofBase = new THREE.Color(0x46627a);
      this._snow = new THREE.Color(0xf2f6fb);
      this.mats = {
        stone: U.toon(0xe4d8bc), stoneD: U.toon(0xcfc0a0), pier: U.toon(0x9a948a),
        blue: U.toon(0x62b2e2), white: U.toon(0xf3f5f8), asphalt: U.toon(0x4c4f5a),
        gold: U.toon(0xf2c24e, { emissive: 0x3a2600 }),
      };
      const g = new THREE.Group();
      this._tower(g, -1.55);
      this._tower(g, 1.55);
      this._spans(g);
      this._bascules();
      this.group.add(U.mergeStatic(g));
      this.light = new THREE.PointLight(0xffd9a0, 0, 10, 1.5);
      this.light.position.set(0, 2.6, 0);
      this.group.add(this.light);
    }

    _tower(g, z) {
      const m = this.mats, OL = 0.045;
      g.add(U.box(1.5, 1.0, 1.3, m.pier, 0, -0.35, z, { outline: OL }));
      for (const sx of [-0.75, 0.75]) g.add(U.box(0.92, 1.0, 0.92, m.pier, sx, -0.35, z, { ry: Math.PI / 4 })); // cutwaters
      for (const sx of [-0.53, 0.53]) g.add(U.box(0.42, 1.75, 1.0, m.stone, sx, 1.025, z, { outline: OL })); // legs
      g.add(U.box(1.48, 1.95, 1.0, m.stone, 0, 2.875, z, { outline: OL })); // upper body
      g.add(U.box(1.56, 0.1, 1.08, m.stoneD, 0, 1.92, z));
      for (const tx of [-0.62, 0.62]) {
        for (const tz of [-0.42, 0.42]) {
          g.add(U.box(0.34, 3.95, 0.34, m.stoneD, tx, 2.125, z + tz, { outline: 0.035 }));
          g.add(U.mesh(U.geoPyramid(0.2, 0.55), this.roofMat, tx, 4.375, z + tz, { outline: 0.03 }));
          g.add(U.mesh(U.geoSphere(0.05, 6, 4), m.gold, tx, 4.7, z + tz, { cast: false }));
        }
      }
      g.add(U.mesh(U.geoPyramid(0.6, 1.2), this.roofMat, 0, 4.45, z, { outline: OL }));
      g.add(U.mesh(U.geoCone(0.05, 0.5, 6), m.gold, 0, 5.25, z));
      // gothic windows (lit at night) on all four faces
      for (const wx of [-0.745, 0.745]) for (const wz of [-0.18, 0.18]) g.add(U.box(0.05, 0.6, 0.16, this.windowMat, wx, 2.95, z + wz, { cast: false }));
      for (const wz of [-0.505, 0.505]) for (const wx of [-0.25, 0.25]) g.add(U.box(0.16, 0.6, 0.05, this.windowMat, wx, 2.95, z + wz, { cast: false }));
      // dark arch over the road opening
      g.add(U.box(0.64, 0.16, 1.02, U.toon(0x3a3446), 0, 1.82, z, { cast: false }));
    }

    _spans(g) {
      const m = this.mats;
      // high-level walkways
      for (const wx of [-0.42, 0.42]) {
        g.add(U.box(0.32, 0.34, 2.1, m.blue, wx, 3.45, 0, { outline: 0.035 }));
        g.add(U.box(0.34, 0.05, 2.1, m.white, wx, 3.64, 0, { cast: false }));
        g.add(U.box(0.34, 0.05, 2.1, m.white, wx, 3.26, 0, { cast: false }));
      }
      const glow = [];
      for (const sgn of [-1, 1]) {
        // side span decks + ramps down to the banks
        g.add(U.box(0.95, 0.16, 1.95, m.blue, 0, 0.75, sgn * 3.025, { outline: 0.04 }));
        g.add(U.box(0.8, 0.02, 1.95, m.asphalt, 0, 0.84, sgn * 3.025, { cast: false }));
        const ang = Math.atan2(0.8, 1.6), len = Math.hypot(0.8, 1.6);
        g.add(U.box(0.9, 0.12, len, m.asphalt, 0, 0.4, sgn * 4.8, { rx: sgn * ang, outline: 0.035 }));
        g.add(U.box(1.0, 0.7, 0.6, m.stoneD, 0, 0.3, sgn * 4.0, { outline: 0.04 })); // abutment
        for (const sx of [-0.6, 0.6]) {
          // shore towers that anchor the chains
          g.add(U.box(0.26, 1.9, 0.44, m.stone, sx, 0.95, sgn * 4.0, { outline: 0.035 }));
          g.add(U.mesh(U.geoPyramid(0.15, 0.35), this.roofMat, sx, 2.075, sgn * 4.0));
          // blue suspension chain: quadratic curve from the main tower to the shore tower
          const curve = new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(sx * 0.92, 3.55, sgn * 2.05),
            new THREE.Vector3(sx * 0.95, 0.5, sgn * 3.0),
            new THREE.Vector3(sx, 1.85, sgn * 4.0)
          );
          g.add(U.mesh(new THREE.TubeGeometry(curve, 20, 0.055, 6, false), m.blue, 0, 0, 0));
          for (let k = 1; k <= 5; k++) {
            const p = curve.getPoint(k / 6);
            g.add(U.beam(p.x, p.y, p.z, p.x, 0.84, p.z, 0.015, m.white, { cast: false }));
          }
          for (let k = 0; k <= 9; k++) {
            const p = curve.getPoint(k / 9);
            glow.push({ x: p.x, y: p.y + 0.06, z: p.z, size: 0.55, color: 0xfff0c8 });
          }
        }
      }
      for (const wx of [-0.42, 0.42]) for (let k = 0; k < 6; k++) glow.push({ x: wx, y: 3.7, z: -0.9 + k * 0.36, size: 0.5, color: 0xfff0c8 });
      for (const z of [-1.55, 1.55]) for (const wx of [-0.8, 0.8]) glow.push({ x: wx, y: 2.95, z: z, size: 1.0, color: 0xffc070 });
      this.glow = U.makeGlowPoints(glow);
      this.group.add(this.glow);
    }

    /** Two bascule leaves hinged at the tower faces (dynamic pivots). */
    _bascules() {
      const m = this.mats;
      const make = (zPivot, dir) => {
        const piv = new THREE.Group();
        piv.position.set(0, 0.75, zPivot);
        piv.userData.dynamic = true;
        piv.add(U.box(0.95, 0.16, 1.05, m.blue, 0, 0, dir * 0.525, { outline: 0.04 }));
        piv.add(U.box(0.8, 0.02, 1.05, m.asphalt, 0, 0.09, dir * 0.525, { cast: false }));
        this.group.add(piv);
        return piv;
      };
      this.bascN = make(-1.05, 1);
      this.bascS = make(1.05, -1);
    }

    applySeason(snow) {
      this.roofMat.color.copy(this._roofBase).lerp(this._snow, snow * 0.75);
    }

    /** boatX: world x of the tour boat — the bridge opens when it gets close. */
    update(dt, env, boatX) {
      const near = Math.abs(boatX - L.bridge.x) < 3.6;
      this.open = U.damp(this.open, near ? 1 : 0, 1.4, dt);
      const ang = U.smoother(this.open) * 1.1; // ~63 degrees fully open
      this.bascN.rotation.x = -ang;
      this.bascS.rotation.x = ang;
      const lv = env.lamps.bridge;
      this.windowMat.emissiveIntensity = lv * 0.9;
      this.light.intensity = lv * 1.3;
      this.glow.material.uniforms.uIntensity.value = lv * 0.9;
    }
  }

  LND.LondonEye = LondonEye;
  LND.TowerBridge = TowerBridge;
})();
