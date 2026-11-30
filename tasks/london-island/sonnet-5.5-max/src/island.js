/* ==========================================================================
 * island.js — the floating island: grass cap, faceted rock body, crystals,
 *             vines, orbiting debris rocks and the gentle hover animation.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit;
  const { TAU, clamp, smoothstep, mulberry32, islandRadiusAt } = core;

  const SEG = 128;          // angular resolution of the island meshes

  /** Seamless smooth noise on a circle (integer sine frequencies => periodic). */
  function makeCircNoise(seed) {
    const r = mulberry32(seed);
    const p0 = r() * TAU, p1 = r() * TAU, p2 = r() * TAU, p3 = r() * TAU;
    return (th) => 0.5 * Math.sin(2 * th + p0) + 0.28 * Math.sin(5 * th + p1) + 0.14 * Math.sin(9 * th + p2) + 0.08 * Math.sin(17 * th + p3);
  }

  /** Index buffer for a (rings+1) x (seg+1) polar grid. */
  function gridIndex(rings, seg) {
    const idx = [];
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * (seg + 1) + i, b = a + 1, c = a + (seg + 1), d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    return idx;
  }

  class Island {
    /** @param {THREE.Object3D} parent */
    constructor(parent) {
      this.root = new THREE.Group();          // everything that hovers with the island
      this.root.name = 'IslandRoot';
      parent.add(this.root);
      this.parent = parent;
      this.bobPhase = 0;
      this.rim = [];                           // [ring][i] -> {x,y,z}, used to attach props to the cliff
      this._buildTop();
      this._buildBody();
      this._buildCrystals();
      this._buildVines();
      this._buildFloatingRocks();
    }

    /* ------------------------------------------------------------ grass cap */
    _buildTop() {
      const RINGS = 30;
      const pos = [], col = [], uv = [];
      const cA = new THREE.Color(0x58b53d), cB = new THREE.Color(0x7bd04e), cC = new THREE.Color(0x3f8f35), tmp = new THREE.Color();
      for (let j = 0; j <= RINGS; j++) {
        const f = j / RINGS;
        for (let i = 0; i <= SEG; i++) {
          const th = (i / SEG) * TAU;
          const R = islandRadiusAt(th) * f;
          const x = Math.cos(th) * R, z = Math.sin(th) * R;
          pos.push(x, 0, z);
          uv.push(x / 8, z / 8);
          // patchy lawn: two low-frequency waves + darker verge near the rim
          const n = 0.5 + 0.25 * Math.sin(x * 0.45 + 1.3) * Math.cos(z * 0.38 - 0.4) + 0.25 * Math.sin(x * 0.17 - z * 0.23 + 2.0);
          tmp.copy(cA).lerp(cB, clamp(n, 0, 1));
          tmp.lerp(cC, smoothstep(0.86, 1.0, f) * 0.8);
          col.push(tmp.r, tmp.g, tmp.b);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(gridIndex(RINGS, SEG));
      Kit.orientOutward(geo, 0, -200, 0);            // make sure the cap faces up
      geo.computeVertexNormals();
      this.grassTex = Kit.tex.grass();
      this.topMat = Kit.toon({ vertexColors: true, map: this.grassTex });
      this.top = Kit.mesh(geo, this.topMat, { cast: false, receive: true, name: 'IslandTop' });
      this.root.add(this.top);

      // Winter blanket: a see-through white copy of the lawn that fades in with the snow weight.
      // The snow *shader* already whitens every up-facing surface; this keeps winter white even if that
      // hook were ever unavailable (e.g. a driver rejecting the injected GLSL). Roads / river sit above it.
      this.blanketMat = Kit.toon({ color: 0xf2f7ff, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -0.5, polygonOffsetUnits: -0.5 }, false);
      this.blanket = Kit.mesh(geo, this.blanketMat, { cast: false, receive: true, name: 'SnowBlanket' });
      this.blanket.position.y = 0.012;
      this.blanket.visible = false;
      this.root.add(this.blanket);
    }

    /* ---------------------------------------------------------- rocky body */
    _buildBody() {
      // ring profile: radius factor, depth, colour, radial noise, depth noise, wavy-lip flag
      const spec = [
        { rf: 1.000, y: 0.00, c: 0x3f8f35, ra: 0.000, ya: 0.00, lip: 0 },
        { rf: 1.014, y: -0.30, c: 0x47993a, ra: 0.004, ya: 0.02, lip: 0 },
        { rf: 1.000, y: -0.72, c: 0x3b8433, ra: 0.006, ya: 0.02, lip: 1 },
        { rf: 0.996, y: -0.78, c: 0x8b5a3a, ra: 0.008, ya: 0.02, lip: 1 },
        { rf: 0.965, y: -1.90, c: 0x7a4d33, ra: 0.020, ya: 0.20, lip: 0 },
        { rf: 0.880, y: -3.70, c: 0x8f7d73, ra: 0.050, ya: 0.40, lip: 0 },
        { rf: 0.740, y: -6.00, c: 0x7a6a6c, ra: 0.075, ya: 0.70, lip: 0 },
        { rf: 0.560, y: -8.50, c: 0x66596b, ra: 0.090, ya: 1.00, lip: 0 },
        { rf: 0.360, y: -10.90, c: 0x574d6b, ra: 0.110, ya: 1.20, lip: 0 },
        { rf: 0.170, y: -12.90, c: 0x4b4366, ra: 0.120, ya: 0.90, lip: 0 },
        { rf: 0.000, y: -14.40, c: 0x453d60, ra: 0.000, ya: 0.00, lip: 0 },
      ];
      const K = spec.length - 1;
      const nR = spec.map((_, k) => makeCircNoise(100 + k * 7));
      const nY = spec.map((_, k) => makeCircNoise(300 + k * 11));
      const nS = spec.map((_, k) => makeCircNoise(500 + k * 13));
      const pos = [], col = [];
      const c = new THREE.Color();
      this.rim = [];
      for (let k = 0; k <= K; k++) {
        const s = spec[k];
        const row = [];
        for (let i = 0; i <= SEG; i++) {
          const th = (i / SEG) * TAU;
          const R = islandRadiusAt(th);
          let rad = R * s.rf * (1 + s.ra * nR[k](th));
          let y = s.y + s.ya * nY[k](th);
          if (s.lip) y += 0.2 * Math.sin(15 * th + 0.7) + 0.1 * Math.sin(33 * th + 2.0);      // dripping grass edge
          if (k >= 5 && k <= 8) {                                                             // stalactite spikes
            const sp = Math.max(0, nS[k](th));
            y -= Math.pow(sp, 2.2) * (0.9 + (k - 5) * 0.4);
          }
          const x = Math.cos(th) * rad, z = Math.sin(th) * rad;
          pos.push(x, y, z);
          row.push({ x, y, z });
          const strata = 1 + 0.07 * Kit.hashN(i, k, 3.1, 1);
          c.set(s.c);
          col.push(c.r * strata, c.g * strata, c.b * strata);
        }
        this.rim.push(row);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(gridIndex(K, SEG));
      Kit.orientOutward(geo, 0, -7, 0);                 // guarantee outward-facing triangles
      const flat = geo.toNonIndexed();                   // faceted low-poly look
      flat.computeVertexNormals();
      geo.dispose();
      this.bodyGeo = flat;
      this.bodyMat = Kit.toon({ vertexColors: true });
      this.body = Kit.mesh(flat, this.bodyMat, { cast: true, receive: true, name: 'IslandBody' });
      this.root.add(this.body);
      const ol = Kit.outline(flat, 0.085);
      ol.name = 'IslandOutline';
      this.root.add(ol);
    }

    /* --------------------------------------------------- glowing crystals */
    _buildCrystals() {
      const r = mulberry32(777);
      const groups = [new Kit.GeoBuilder(1), new Kit.GeoBuilder(2)];
      const cone = new THREE.ConeGeometry(0.3, 1.5, 6, 1);
      const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
      for (let n = 0; n < 9; n++) {
        const ring = 5 + (n % 3), i = Math.floor(r() * SEG);
        const p = this.rim[ring][i];
        const b = groups[n % 2];
        const out = Math.hypot(p.x, p.z) || 1;
        for (let k = 0; k < 3; k++) {
          dir.set(p.x / out * 0.9 + (r() - 0.5) * 0.7, -0.35 + (r() - 0.5) * 0.5, p.z / out * 0.9 + (r() - 0.5) * 0.7).normalize();
          q.setFromUnitVectors(up, dir); e.setFromQuaternion(q, 'XYZ');
          const sc = 0.55 + r() * 0.8 - k * 0.12;
          b.add(cone, { x: p.x + dir.x * 0.25, y: p.y + dir.y * 0.25, z: p.z + dir.z * 0.25, rx: e.x, ry: e.y, rz: e.z, sx: sc, sy: sc * 1.1, sz: sc, color: 0xffffff });
        }
      }
      this.crystalMats = [
        Kit.toon({ color: 0xa8f0ff, emissive: 0x2cc8ff, emissiveIntensity: 0.7 }, false),
        Kit.toon({ color: 0xe6b8ff, emissive: 0xb44cff, emissiveIntensity: 0.7 }, false),
      ];
      this.crystals = groups.map((b, i) => {
        const m = Kit.mesh(b.build(), this.crystalMats[i], { cast: false, receive: false, name: 'Crystals' + i });
        this.root.add(m);
        return m;
      });
    }

    /* ----------------------------------------------------------- hanging vines */
    _buildVines() {
      const r = mulberry32(4242);
      const b = new Kit.GeoBuilder(9);
      const stem = new THREE.CylinderGeometry(0.07, 0.025, 1, 5, 1);
      const leaf = new THREE.IcosahedronGeometry(1, 0);
      for (let n = 0; n < 26; n++) {
        const i = Math.floor(r() * SEG), p = this.rim[2][i];
        const len = 1.3 + r() * 3.2;
        b.add(stem, { x: p.x, y: p.y - len / 2 + 0.1, z: p.z, sx: 1, sy: len, sz: 1, color: 0x2f7a35, vary: 0.1 });
        const leaves = 2 + Math.floor(len);
        for (let k = 0; k < leaves; k++) {
          const t = (k + 0.6) / leaves, side = k % 2 ? 1 : -1;
          b.add(leaf, { x: p.x + side * 0.12, y: p.y - len * t, z: p.z + (r() - 0.5) * 0.1, sx: 0.17, sy: 0.1, sz: 0.12, color: 0x4aa83f, vary: 0.12, ry: r() * 3 });
        }
      }
      this.vines = Kit.mesh(b.build(), Kit.toon({ vertexColors: true }), { cast: false, receive: false, name: 'Vines' });
      this.root.add(this.vines);
    }

    /* ----------------------------------------------- orbiting debris rocks */
    _buildFloatingRocks() {
      const r = mulberry32(1337);
      const b = new Kit.GeoBuilder(5);
      b.add(new THREE.DodecahedronGeometry(1, 0), { y: 0, sy: 0.85, color: 0x8a7a76, jitter: 0.1, vary: 0.05 });
      b.add(new THREE.ConeGeometry(0.7, 1.4, 6, 1), { y: -1.0, rx: Math.PI, color: 0x6c6070, jitter: 0.08 });
      b.add(new THREE.CylinderGeometry(0.82, 0.7, 0.28, 9, 1), { y: 0.66, color: 0x5fb447, jitter: 0.03 });
      const geo = b.build(true);
      this.rockCount = 11;
      this.rocks = new THREE.InstancedMesh(geo, Kit.toon({ vertexColors: true }), this.rockCount);
      this.rocks.castShadow = true; this.rocks.receiveShadow = true; this.rocks.frustumCulled = false;
      this.rocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.rockData = [];
      for (let i = 0; i < this.rockCount; i++) {
        const a = (i / this.rockCount) * TAU + r() * 0.5;
        this.rockData.push({
          a, rad: 23 + r() * 12, y: -11 + r() * 15, s: 0.45 + r() * 1.25, ph: r() * TAU, sp: 0.2 + r() * 0.35, spin: (r() - 0.5) * 0.5, orb: (r() - 0.5) * 0.02,
        });
      }
      this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
      this._p = new THREE.Vector3(); this._sc = new THREE.Vector3();
      this.parent.add(this.rocks);                 // world-space (not part of the bobbing root)
    }

    /* -------------------------------------------------------------- update */
    /**
     * @param {number} dt
     * @param {number} t     global time (s)
     * @param {object} atm   atmosphere state (core.solveAtmosphere output)
     */
    update(dt, t, atm) {
      // ---- hover: two incommensurate sines + tiny roll/pitch => never repeats exactly
      const r = this.root;
      r.position.y = Math.sin(t * 0.9) * 0.28 + Math.sin(t * 0.37 + 1.0) * 0.12;
      r.rotation.z = Math.sin(t * 0.5) * 0.012;
      r.rotation.x = Math.sin(t * 0.43 + 2.0) * 0.010;
      r.rotation.y = Math.sin(t * 0.21) * 0.01;

      // ---- seasonal lawn tint (multiplies the vertex colours)
      const g = atm.season.grass;
      this.topMat.color.setRGB(g[0], g[1], g[2]);
      const sn = smoothstep(0.1, 0.9, atm.season.snow);
      this.blanket.visible = sn > 0.01;
      this.blanketMat.opacity = 0.92 * sn;

      // ---- crystals glow brighter at night
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.7);
      const glow = 0.55 + 0.9 * atm.night + 0.12 * pulse;
      this.crystalMats[0].emissiveIntensity = glow;
      this.crystalMats[1].emissiveIntensity = glow * (0.9 + 0.1 * Math.sin(t * 2.3 + 1));

      // ---- debris rocks drift around the island and bob
      for (let i = 0; i < this.rockCount; i++) {
        const d = this.rockData[i];
        const a = d.a + t * d.orb * 3.0;
        this._p.set(Math.cos(a) * d.rad, d.y + Math.sin(t * d.sp + d.ph) * 0.7 + r.position.y * 0.5, Math.sin(a) * d.rad);
        this._e.set(Math.sin(t * 0.3 + d.ph) * 0.15, t * d.spin + d.ph, Math.cos(t * 0.27 + d.ph) * 0.12);
        this._q.setFromEuler(this._e);
        this._sc.set(d.s, d.s, d.s);
        this._m.compose(this._p, this._q, this._sc);
        this.rocks.setMatrixAt(i, this._m);
      }
      this.rocks.instanceMatrix.needsUpdate = true;
    }
  }

  NS.Island = Island;
})(typeof window !== 'undefined' ? window : globalThis);
