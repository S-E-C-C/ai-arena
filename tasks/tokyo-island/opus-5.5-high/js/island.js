/* =====================================================================
 * island.js — Island: the floating landmass (grass, soil, rocky
 * underside), decorations (maple trees, pond + waterfall, stepping
 * stones, tufts, flowers, fallen leaves, fireflies) and small satellite
 * islets. Also exposes ground queries used by MapleLeafSystem for landing.
 *
 * Coordinates: the island top surface is y = 0 in `root` local space.
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  const R = 10.5; // nominal island radius
  /** Organic rim: radius multiplier as a function of polar angle. */
  const rimNoise = (a) => 1 + 0.045 * Math.sin(3 * a + 0.7) + 0.03 * Math.sin(5 * a + 2.0) + 0.015 * Math.sin(9 * a + 1.3);

  const POND = { x: -6.0, z: 3.4, r: 1.9 };

  const WATER_VERT = /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const WATER_FRAG = /* glsl */ `
    uniform float uTime, uLight;
    uniform vec3 uA, uB;
    varying vec2 vUv;
    void main() {
      // Downward-scrolling cartoon streaks; wobble with x for a hand-drawn look
      float w = sin(vUv.y * 16.0 + uTime * 7.0 + sin(vUv.x * 11.0 + uTime) * 1.4);
      float streak = step(0.6, w * 0.5 + 0.5);
      vec3 col = mix(uA, uB, streak) * uLight;
      float edge = 1.0 - smoothstep(0.75, 1.0, abs(vUv.x * 2.0 - 1.0));
      float a = smoothstep(0.0, 0.55, vUv.y) * edge * 0.92;
      gl_FragColor = vec4(col, a);
    }`;

  const FLY_VERT = /* glsl */ `
    attribute float aPhase;
    uniform float uTime, uOpacity, uPixelRatio;
    varying float vA;
    void main() {
      vec3 p = position;
      p.x += sin(uTime * 0.7 + aPhase * 6.0) * 0.5;
      p.y += sin(uTime * 1.1 + aPhase * 9.0) * 0.3;
      p.z += cos(uTime * 0.8 + aPhase * 4.0) * 0.5;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = uPixelRatio * 26.0 / -mv.z * 6.0;
      vA = uOpacity * smoothstep(0.2, 1.0, sin(uTime * 2.3 + aPhase * 20.0) * 0.5 + 0.5);
    }`;
  const FLY_FRAG = /* glsl */ `
    varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = smoothstep(0.5, 0.0, d);
      gl_FragColor = vec4(vec3(1.0, 0.92, 0.45) * a, a * vA);
    }`;

  class Island {
    constructor(small) {
      this.rng = U.rng(1234);
      this.small = small;
      this.group = new THREE.Group(); // world container (islets + main island)
      this.root = new THREE.Group();  // bobbing main island
      this.group.add(this.root);
      this.exclusion = [
        { x: 0, z: 0, r: 2.6 },          // tower
        { x: 5.4, z: -3.2, r: 2.2 },     // pagoda
        { x: -4.8, z: -4.0, r: 3.9 },    // mount fuji (+ foot forest)
        { x: POND.x, z: POND.z, r: POND.r + 0.5 },
      ];
      this.trees = [];
      this.fuji = null;
      this.lightables = []; // { setLightLevel(level,t) }

      this._buildLandmass();
      this._buildPond();
      this._buildPath();
      this._buildTrees();
      this._buildGroundDetails();
      this._buildFireflies();
      this._buildIslets();
    }

    /* ---------- ground queries (island-local space) ---------- */
    static rimRadius(a) { return R * rimNoise(a); }

    isOverIsland(x, z) {
      const r = Math.sqrt(x * x + z * z);
      return r < Island.rimRadius(Math.atan2(z, x)) - 0.25;
    }

    heightAt(x, z) {
      if (this.fuji) {
        const h = this.fuji.heightAtWorld(x, z);
        if (h > 0) return h;
      }
      return 0;
    }

    _isFree(x, z, pad) {
      if (!this.isOverIsland(x, z)) return false;
      if (Math.sqrt(x * x + z * z) > R * 0.93) return false;
      if (Math.abs(x) < 1.1 + pad && z > 1.5 && z < 11) return false; // path
      for (const e of this.exclusion) {
        const dx = x - e.x, dz = z - e.z;
        if (dx * dx + dz * dz < (e.r + pad) * (e.r + pad)) return false;
      }
      return true;
    }

    /* ---------- landmass ---------- */
    _buildLandmass() {
      const rng = this.rng;
      const radial = (v, k) => {
        const r = Math.sqrt(v.x * v.x + v.z * v.z);
        if (r < 1e-4) return v;
        const f = rimNoise(Math.atan2(v.z, v.x)) * (k || 1);
        v.x *= f; v.z *= f;
        return v;
      };

      // Grass cap
      const topGeo = U.deform(new THREE.CylinderGeometry(R, R * 0.985, 0.9, 72, 1), (v) => radial(v));
      const grass = U.mesh(topGeo, U.toon(0x86d45e), { pos: [0, -0.45, 0], outline: 0.07 });
      this.root.add(grass);

      // Soil band
      const soilGeo = U.deform(new THREE.CylinderGeometry(R * 0.975, R * 0.86, 1.7, 72, 2), (v) => radial(v));
      const soil = U.mesh(soilGeo, U.toon(0xb8774a), { pos: [0, -1.75, 0], outline: 0.07 });
      this.root.add(soil);

      // Grass "drips" over the edge → cartoon overhang
      const dripGeo = new THREE.SphereGeometry(1, 14, 10);
      const dripMat = U.toon(0x78c955);
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * U.TAU + rng.range(-0.08, 0.08);
        const rr = Island.rimRadius(a) * 0.985;
        const d = U.mesh(dripGeo, dripMat, {
          pos: [Math.cos(a) * rr, -0.85 - rng() * 0.25, Math.sin(a) * rr],
          scale: [rng.range(0.45, 0.8), rng.range(0.35, 0.65), rng.range(0.45, 0.8)],
          cast: false,
        });
        this.root.add(d);
      }

      // Rocky underside: jittered cone, flat-shaded, with vertex-colour strata
      const H = 11;
      const coneGeo = new THREE.ConeGeometry(R * 0.86, H, 22, 7);
      coneGeo.rotateX(Math.PI); // tip pointing down; base ring at +H/2
      U.deform(coneGeo, (v) => {
        const top = v.y > H / 2 - 0.01;
        radial(v);
        if (!top) {
          const k = rng.range(0.82, 1.14);
          v.x *= k; v.z *= k;
          v.y += rng.range(-0.35, 0.35);
        }
        return v;
      });
      const pos = coneGeo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const strata = [new THREE.Color(0xa7826c), new THREE.Color(0x8e6c5e), new THREE.Color(0x7a5c58), new THREE.Color(0x6a4f55)];
      for (let i = 0; i < pos.count; i++) {
        const depth = (H / 2 - pos.getY(i)) / H; // 0 at top → 1 at tip
        const c = strata[Math.min(strata.length - 1, Math.floor(depth * strata.length * 1.1))];
        colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      }
      coneGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const rockMat = U.toon(0xffffff, { vertexColors: true, flatShading: true });
      const rock = U.mesh(coneGeo, rockMat, { pos: [0, -2.6 - H / 2, 0], outline: 0.08 });
      this.root.add(rock);

      // Small rocks dangling under the island
      this.danglers = [];
      const dodeca = new THREE.DodecahedronGeometry(1, 0);
      for (let i = 0; i < 7; i++) {
        const a = rng() * U.TAU;
        const r = rng.range(3, 8);
        const m = U.mesh(dodeca, U.toon(0x8e6c5e, { flatShading: true }), {
          pos: [Math.cos(a) * r, -rng.range(7, 14) + r * 0.6, Math.sin(a) * r],
          scale: rng.range(0.35, 0.8),
          outline: 0.05,
        });
        m.userData.base = m.position.y;
        m.userData.phase = rng() * U.TAU;
        this.root.add(m);
        this.danglers.push(m);
      }
    }

    /* ---------- pond, stream & waterfall ---------- */
    _buildPond() {
      const waterMat = U.toon(0x5cc8f2, { emissive: 0x0a2a44, emissiveIntensity: 1 });
      this.waterMat = waterMat;
      const pond = U.mesh(new THREE.CylinderGeometry(POND.r, POND.r, 0.1, 36), waterMat, { pos: [POND.x, 0.0, POND.z], cast: false });
      this.root.add(pond);

      // Rim pebbles
      const pebble = new THREE.SphereGeometry(1, 10, 8);
      const stone = U.toon(0xcfc8bc);
      const outward = Math.atan2(POND.z, POND.x);
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * U.TAU;
        if (Math.abs(Math.atan2(Math.sin(a - outward), Math.cos(a - outward))) < 0.3) continue; // stream exit
        const r = POND.r + 0.05;
        this.root.add(U.mesh(pebble, stone, {
          pos: [POND.x + Math.cos(a) * r, 0.05, POND.z + Math.sin(a) * r],
          scale: [0.28 + this.rng() * 0.12, 0.14, 0.28 + this.rng() * 0.12],
          cast: false,
        }));
      }
      // Lily pads
      const pad = new THREE.CircleGeometry(0.32, 14, 0.4, U.TAU - 0.5);
      const padMat = U.toon(0x4fae4a, { side: THREE.DoubleSide });
      [[-0.7, 0.4], [0.6, -0.6], [0.2, 0.9], [-0.4, -0.8]].forEach((p, i) => {
        const m = U.mesh(pad, padMat, { pos: [POND.x + p[0], 0.07, POND.z + p[1]], rot: [-Math.PI / 2, 0, i * 1.7], cast: false });
        this.root.add(m);
      });
      const blossom = U.mesh(new THREE.SphereGeometry(0.12, 10, 8), U.toon(0xff9ac4), { pos: [POND.x + 0.62, 0.14, POND.z - 0.58] });
      this.root.add(blossom);

      // Stream to the edge
      const dir = new THREE.Vector2(POND.x, POND.z).normalize();
      const startR = Math.sqrt(POND.x * POND.x + POND.z * POND.z) + POND.r - 0.2;
      const edgeR = Island.rimRadius(outward) + 0.05;
      const len = edgeR - startR;
      const midR = (startR + edgeR) / 2;
      const stream = U.mesh(new THREE.BoxGeometry(len, 0.1, 0.75), waterMat, {
        pos: [dir.x * midR, 0.0, dir.y * midR],
        rot: [0, -outward, 0],
        cast: false,
      });
      this.root.add(stream);

      // Waterfall: animated shader plane hanging off the rim
      this.waterfallUniforms = {
        uTime: { value: 0 },
        uLight: { value: 1 },
        uA: { value: new THREE.Color(0x6fd6ff) },
        uB: { value: new THREE.Color(0xe8fbff) },
      };
      const wfMat = new THREE.ShaderMaterial({
        uniforms: this.waterfallUniforms,
        vertexShader: WATER_VERT,
        fragmentShader: WATER_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const wfH = 10;
      const wf = new THREE.Mesh(new THREE.PlaneGeometry(0.85, wfH, 1, 1), wfMat);
      wf.position.set(dir.x * (edgeR + 0.15), 0.05 - wfH / 2, dir.y * (edgeR + 0.15));
      wf.rotation.y = -outward + Math.PI / 2;
      this.root.add(wf);
      // Mist puff where the stream spills over
      const mist = U.glowSprite(0xffffff, 2.2, 0.35);
      mist.position.set(dir.x * (edgeR + 0.2), -0.3, dir.y * (edgeR + 0.2));
      this.mist = mist;
      this.root.add(mist);
    }

    /* ---------- stepping stone path from torii to tower ---------- */
    _buildPath() {
      const geo = new THREE.CylinderGeometry(0.46, 0.5, 0.1, 9);
      const mat = U.toon(0xd8cfc0);
      for (let z = 2.6; z < 9.6; z += 0.95) {
        this.root.add(U.mesh(geo, mat, { pos: [this.rng.range(-0.12, 0.12), 0.03, z], rot: [0, this.rng() * 3, 0], cast: false }));
      }
    }

    /* ---------- maple trees ---------- */
    _makeTree(scale, palette) {
      const rng = this.rng;
      const tree = new THREE.Group();
      const trunkMat = U.toon(0x7a4a32);
      const trunk = U.mesh(new THREE.CylinderGeometry(0.11, 0.19, 1.3, 7), trunkMat, { pos: [0, 0.65, 0], outline: 0.04 });
      tree.add(trunk);
      const branch = U.mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.7, 6), trunkMat, { pos: [0.2, 1.1, 0], rot: [0, 0, -0.8] });
      tree.add(branch);
      const canopy = new THREE.Group();
      canopy.position.y = 1.35;
      const sphere = Island._sphereGeo || (Island._sphereGeo = new THREE.SphereGeometry(1, 18, 14));
      const blobs = [[0, 0.55, 0, 0.85], [0.55, 0.3, 0.15, 0.62], [-0.5, 0.35, -0.1, 0.66], [0.05, 0.3, 0.55, 0.58], [-0.1, 1.05, -0.05, 0.55]];
      blobs.forEach((b, i) => {
        const col = palette[i % palette.length];
        canopy.add(U.mesh(sphere, U.toon(col), { pos: [b[0], b[1], b[2]], scale: b[3] * rng.range(0.92, 1.08), outline: 0.05 }));
      });
      tree.add(canopy);
      tree.scale.setScalar(scale);
      tree.userData.canopy = canopy;
      tree.userData.phase = rng() * U.TAU;
      return tree;
    }

    _buildTrees() {
      const palettes = [
        [0xe8432e, 0xf2662a, 0xd8324a],
        [0xf5862a, 0xffb43a, 0xf06a2a],
        [0xe23a3a, 0xff7a3a, 0xffc04a],
        [0xc8283e, 0xe8432e, 0xf5862a],
      ];
      const spots = [
        [7.3, 1.4, 1.1], [4.4, 5.6, 0.95], [-3.4, 7.6, 0.95], [-8.4, -0.6, 1.0],
        [-1.6, -7.4, 1.05], [2.8, -7.4, 0.9], [7.4, -5.6, 0.85], [-2.6, 4.2, 0.75],
      ];
      spots.forEach((s, i) => {
        const t = this._makeTree(s[2], palettes[i % palettes.length]);
        t.position.set(s[0], 0, s[1]);
        t.rotation.y = this.rng() * U.TAU;
        this.root.add(t);
        this.trees.push(t);
        this.exclusion.push({ x: s[0], z: s[1], r: 1.0 * s[2] });
      });

      // A couple of round green bushes & dark pines for contrast
      const bush = Island._sphereGeo;
      const bushMat = U.toon(0x4fa64a);
      [[3.0, 2.2, 0.55], [-3.0, -2.0, 0.6], [6.2, 3.6, 0.45], [-7.3, 1.9, 0.5], [1.8, -4.6, 0.5]].forEach((b) => {
        this.root.add(U.mesh(bush, bushMat, { pos: [b[0], b[2] * 0.55, b[1]], scale: [b[2] * 1.2, b[2], b[2] * 1.2], outline: 0.04 }));
        this.exclusion.push({ x: b[0], z: b[1], r: b[2] * 1.3 });
      });
      const pineGeo = new THREE.ConeGeometry(0.55, 1.6, 7);
      const pineMat = U.toon(0x2f7a4a);
      [[-8.4, -4.6], [-1.4, -3.0], [8.6, -2.6]].forEach((p) => {
        const g = new THREE.Group();
        g.add(U.mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.4, 6), U.toon(0x6a4030), { pos: [0, 0.2, 0] }));
        g.add(U.mesh(pineGeo, pineMat, { pos: [0, 1.1, 0], outline: 0.04 }));
        g.add(U.mesh(pineGeo, pineMat, { pos: [0, 1.65, 0], scale: 0.7, outline: 0.04 }));
        g.position.set(p[0], 0, p[1]);
        this.root.add(g);
        this.exclusion.push({ x: p[0], z: p[1], r: 0.7 });
      });
    }

    /* ---------- tufts, flowers, fallen leaves (all instanced) ---------- */
    _scatter(count, pad, cb) {
      let placed = 0, tries = 0;
      while (placed < count && tries < count * 40) {
        tries++;
        const a = this.rng() * U.TAU;
        const r = Math.sqrt(this.rng()) * R;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!this._isFree(x, z, pad)) continue;
        cb(x, z, placed++);
      }
      return placed;
    }

    _buildGroundDetails() {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      const col = new THREE.Color();

      // Grass tufts: 3 blades each
      const tuftCount = this.small ? 45 : 70;
      const tufts = new THREE.InstancedMesh(new THREE.ConeGeometry(0.09, 0.42, 4), U.toon(0x5fb548), tuftCount * 3);
      let ti = 0;
      this._scatter(tuftCount, 0.1, (x, z) => {
        for (let k = 0; k < 3; k++) {
          e.set((k - 1) * 0.35, this.rng() * 3, (k - 1) * 0.25);
          q.setFromEuler(e);
          p.set(x + (k - 1) * 0.1, 0.18, z + this.rng() * 0.1);
          s.set(1, this.rng.range(0.7, 1.3), 1);
          m.compose(p, q, s);
          tufts.setMatrixAt(ti++, m);
        }
      });
      tufts.count = ti;
      tufts.frustumCulled = false;
      this.root.add(tufts);

      // Flowers
      const flowerCols = [0xffffff, 0xff9ac4, 0xffe066, 0xc9a0ff];
      const flowers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.08, 8, 6), U.toon(0xffffff), 60);
      const fn = this._scatter(60, 0.1, (x, z, i) => {
        p.set(x, 0.1, z); q.identity(); s.set(1, 0.8, 1);
        m.compose(p, q, s);
        flowers.setMatrixAt(i, m);
        flowers.setColorAt(i, col.set(this.rng.pick(flowerCols)));
      });
      flowers.count = fn;
      flowers.frustumCulled = false;
      this.root.add(flowers);

      // Fallen maple leaves carpet (static)
      const leafCount = this.small ? 70 : 120;
      const fallen = new THREE.InstancedMesh(U.mapleLeafGeometry(), U.toon(0xffffff, { side: THREE.DoubleSide }), leafCount);
      fallen.receiveShadow = true;
      const ln = this._scatter(leafCount, -0.4, (x, z, i) => {
        e.set(-Math.PI / 2 + this.rng.range(-0.15, 0.15), 0, this.rng() * U.TAU, 'XYZ');
        q.setFromEuler(e);
        p.set(x, 0.025 + i * 0.0002, z);
        const sc = this.rng.range(0.8, 1.3);
        s.set(sc, sc, sc);
        m.compose(p, q, s);
        fallen.setMatrixAt(i, m);
        fallen.setColorAt(i, col.set(this.rng.pick(U.LEAF_PALETTE)));
      });
      fallen.count = ln;
      fallen.frustumCulled = false;
      this.root.add(fallen);
    }

    /* ---------- fireflies (GPU animated points, visible at night) ---------- */
    _buildFireflies() {
      const n = 46;
      const pos = new Float32Array(n * 3);
      const ph = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let x, z;
        if (i < n / 2) { // around the pond
          const a = this.rng() * U.TAU, r = this.rng.range(1.0, 3.2);
          x = POND.x + Math.cos(a) * r; z = POND.z + Math.sin(a) * r;
        } else {
          const t = this.trees[i % this.trees.length].position;
          x = t.x + this.rng.range(-1.5, 1.5); z = t.z + this.rng.range(-1.5, 1.5);
        }
        pos[i * 3] = x; pos[i * 3 + 1] = this.rng.range(0.4, 2.6); pos[i * 3 + 2] = z;
        ph[i] = this.rng();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      this.flyUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 }, uPixelRatio: { value: 1 } };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.flyUniforms,
        vertexShader: FLY_VERT,
        fragmentShader: FLY_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.fireflies = new THREE.Points(g, mat);
      this.fireflies.frustumCulled = false;
      this.root.add(this.fireflies);
    }

    /* ---------- satellite islets ---------- */
    _makeIslet(r, seed) {
      const rng = U.rng(seed);
      const g = new THREE.Group();
      const top = U.deform(new THREE.CylinderGeometry(r, r * 0.95, 0.45, 16, 1), (v) => {
        const rr = Math.sqrt(v.x * v.x + v.z * v.z);
        if (rr > 1e-4) { const k = 1 + 0.08 * Math.sin(Math.atan2(v.z, v.x) * 3 + seed); v.x *= k; v.z *= k; }
        return v;
      });
      g.add(U.mesh(top, U.toon(0x86d45e), { pos: [0, -0.22, 0], outline: 0.05 }));
      const cone = new THREE.ConeGeometry(r * 0.95, r * 2.4, 9, 3);
      cone.rotateX(Math.PI);
      U.deform(cone, (v) => {
        if (v.y < r * 1.2 - 0.01) { const k = rng.range(0.8, 1.15); v.x *= k; v.z *= k; v.y += rng.range(-0.15, 0.15); }
        return v;
      });
      g.add(U.mesh(cone, U.toon(0x96735f, { flatShading: true }), { pos: [0, -0.45 - r * 1.2, 0], outline: 0.05 }));
      return g;
    }

    _buildIslets() {
      this.islets = [];
      // 1) islet with a little maple tree
      const a = this._makeIslet(1.7, 3);
      const t = this._makeTree(0.7, [0xf5862a, 0xffb43a, 0xe8432e]);
      a.add(t);
      a.position.set(-15, -1.5, -5);
      // 2) islet with a stone lantern that lights up at night
      const b = this._makeIslet(1.3, 7);
      const lantern = TI.Landmark.makeStoneLantern(0.75);
      b.add(lantern.group);
      b.position.set(14, 1.0, 5.5);
      this.lightables.push({
        setLightLevel: (lv) => {
          lantern.windowMat.emissiveIntensity = 0.1 + lv * 1.4;
          U.setSpriteOpacity(lantern.glow, lv * 0.85);
        },
      });
      // 3) rocky islet with a tiny torii
      const c = this._makeIslet(1.1, 11);
      const red = U.toon(0xe8432e);
      const blk = U.toon(0x2b2430);
      const mini = new THREE.Group();
      [-0.35, 0.35].forEach((x) => mini.add(U.mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.8, 8), red, { pos: [x, 0.4, 0] })));
      mini.add(U.mesh(new THREE.BoxGeometry(1.05, 0.08, 0.14), blk, { pos: [0, 0.84, 0], outline: 0.025 }));
      mini.add(U.mesh(new THREE.BoxGeometry(0.85, 0.06, 0.08), red, { pos: [0, 0.68, 0] }));
      mini.rotation.y = 0.6;
      c.add(mini);
      c.position.set(8, -4.5, -14);

      [a, b, c].forEach((g, i) => {
        g.userData.base = g.position.y;
        g.userData.phase = i * 2.1;
        this.group.add(g);
        this.islets.push(g);
      });
    }

    /* ---------- per-frame ---------- */
    setLightLevel(level, state) {
      this.flyUniforms.uOpacity.value = level;
      this.fireflies.visible = level > 0.01;
      this.waterfallUniforms.uLight.value = 0.45 + 0.55 * state.daylight + 0.15 * level;
      for (const l of this.lightables) l.setLightLevel(level);
    }

    setPixelRatio(pr) { this.flyUniforms.uPixelRatio.value = pr; }

    update(dt, t) {
      // Gentle float: slow vertical sine + tiny tilt (two incommensurate
      // frequencies so the motion never looks mechanically periodic).
      this.root.position.y = Math.sin(t * 0.55) * 0.35;
      this.root.rotation.z = Math.sin(t * 0.37) * 0.012;
      this.root.rotation.x = Math.cos(t * 0.29) * 0.01;

      for (const d of this.danglers) d.position.y = d.userData.base + Math.sin(t * 0.9 + d.userData.phase) * 0.18;
      for (const g of this.islets) {
        g.position.y = g.userData.base + Math.sin(t * 0.7 + g.userData.phase) * 0.45;
        g.rotation.y += dt * 0.05;
      }
      for (const tr of this.trees) {
        const c = tr.userData.canopy;
        c.rotation.z = Math.sin(t * 1.3 + tr.userData.phase) * 0.035;
        c.rotation.x = Math.cos(t * 1.1 + tr.userData.phase) * 0.025;
      }
      this.waterfallUniforms.uTime.value = t;
      this.flyUniforms.uTime.value = t;
      this.mist.material.opacity = 0.25 + Math.sin(t * 3) * 0.08;
    }
  }

  Island.R = R;
  Island.POND = POND;
  TI.Island = Island;
})(window.TI);
