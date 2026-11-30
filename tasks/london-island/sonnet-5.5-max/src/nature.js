/* ==========================================================================
 * nature.js — trees, pines, bushes, flower beds and boulders.
 *   Seasonal look:  spring blossom -> summer green -> autumn fire -> bare/frosty winter
 *   Placement:      rejection sampling against the shared collision registry
 *                   (never on landmarks, water, roads or each other)
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit, W = NS.world;
  const { TAU, smoothstep, mulberry32, islandRadiusAt } = core;

  const ICO = new THREE.IcosahedronGeometry(1, 1);

  class Nature {
    constructor(island, layout) {
      this.layout = layout;
      this.rand = mulberry32(909);
      const g = (this.group = new THREE.Group());
      g.name = 'Nature';
      island.root.add(g);
      this._buildGarden();                 // first: it reserves its footprint before random props are scattered
      this._buildTrees();
      this._buildPines();
      this._buildBushes();
      this._buildFlowers();
      this._buildRocks();
    }

    /**
     * Random free spot, biased towards the outer meadow.
     * `tall` props (trees, pines) are kept out of the foreground band (z > 7.5): at the default
     * camera elevation they would hide the river, lake and bridge behind them. Low props may go anywhere.
     */
    _spot(radius, rMin, rMax, tall) {
      const r = this.rand, L = this.layout;
      for (let k = 0; k < 600; k++) {
        const th = r() * TAU, rad = rMin + (rMax - rMin) * Math.sqrt(r());
        const x = Math.cos(th) * rad, z = Math.sin(th) * rad;
        if (tall && z > 7.5) continue;
        if (!tall && z > 6.5 && x > -3.5) continue;            // keep the waterfall / bridge approach tidy
        if (L.free(x, z, radius)) return { x, z };
      }
      return null;
    }

    /**
     * Ornamental garden on the open front lawn: fountain, flower-bed ring, benches, shrubs.
     * Everything is LOW (< 1.5 u) so it adds life to the foreground without hiding the river / bridge behind it.
     */
    _buildGarden() {
      const L = this.layout, rand = this.rand;
      const spots = [[-3.5, 12.5], [-4.0, 12.1], [-3.0, 12.6], [-5.0, 11.8], [-6.0, 11.4]];
      this.garden = null;
      for (const s of spots) if (L.free(s[0], s[1], 2.75)) { this.garden = { x: s[0], z: s[1] }; break; }
      if (!this.garden) return;
      const gx = this.garden.x, gz = this.garden.z;
      L.circle(gx, gz, 2.8, 'garden');
      const K = 0.8;                                                   // overall scale: the front lawn is narrow near the rim
      const b = new Kit.GeoBuilder(350);
      const cyl = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 16, 1);
      const BOXG = new THREE.BoxGeometry(1, 1, 1);
      // soil ring for the flower bed + stone kerb
      const ring = new THREE.RingGeometry(1.75 * K, 2.4 * K, 32, 1); ring.rotateX(-Math.PI / 2);
      b.add(ring, { x: gx, y: 0.035, z: gz, color: 0x6b4a32 });
      const kerb = new THREE.RingGeometry(2.4 * K, 2.58 * K, 32, 1); kerb.rotateX(-Math.PI / 2);
      b.add(kerb, { x: gx, y: 0.06, z: gz, color: 0xd8d0be });
      // fountain: basin, water, pillar, bowl, finial, jet
      b.add(cyl(1.28 * K, 1.38 * K, 0.42 * K, 24), { x: gx, y: 0.21 * K, z: gz, color: 0xcfc7b6, shade: [0, 0.4, 0.8] });
      b.add(cyl(1.12 * K, 1.12 * K, 0.05, 24), { x: gx, y: 0.4 * K, z: gz, color: 0x58c9f4 });
      b.add(cyl(0.15 * K, 0.22 * K, 0.8 * K, 10), { x: gx, y: 0.8 * K, z: gz, color: 0xd9d1bf });
      b.add(cyl(0.52 * K, 0.3 * K, 0.17, 16), { x: gx, y: 1.2 * K, z: gz, color: 0xcfc7b6 });
      b.add(cyl(0.44 * K, 0.44 * K, 0.04, 16), { x: gx, y: 1.3 * K, z: gz, color: 0x58c9f4 });
      b.add(new THREE.SphereGeometry(0.15 * K, 10, 8), { x: gx, y: 1.46 * K, z: gz, color: 0xe5b53a });
      b.add(new THREE.ConeGeometry(0.07, 0.5 * K, 8, 1), { x: gx, y: 1.7 * K, z: gz, color: 0x9fe0ff });
      // four benches around it, facing inwards (local +z points at the fountain)
      for (let k = 0; k < 4; k++) {
        const φ = Math.PI / 4 + (k * Math.PI) / 2, bx = gx + Math.cos(φ) * 3.15 * K, bz = gz + Math.sin(φ) * 3.15 * K;
        const ry = Math.atan2(-Math.cos(φ), -Math.sin(φ));
        const at = (lx, lz) => ({ x: bx + lx * Math.cos(ry) + lz * Math.sin(ry), z: bz - lx * Math.sin(ry) + lz * Math.cos(ry) });
        const seat = at(0, 0), back = at(0, -0.17), l1 = at(-0.42, 0), l2 = at(0.42, 0);
        b.add(BOXG, { x: seat.x, y: 0.36, z: seat.z, sx: 1.05, sy: 0.07, sz: 0.34, ry, color: 0x8a5a3a });
        b.add(BOXG, { x: back.x, y: 0.6, z: back.z, sx: 1.05, sy: 0.3, sz: 0.05, ry, color: 0x8a5a3a });
        b.add(BOXG, { x: l1.x, y: 0.18, z: l1.z, sx: 0.07, sy: 0.36, sz: 0.3, ry, color: 0x3d3d46 });
        b.add(BOXG, { x: l2.x, y: 0.18, z: l2.z, sx: 0.07, sy: 0.36, sz: 0.3, ry, color: 0x3d3d46 });
      }
      // clipped shrubs between the benches
      for (let k = 0; k < 4; k++) {
        const φ = (k * Math.PI) / 2, sx = gx + Math.cos(φ) * 3.0 * K, sz = gz + Math.sin(φ) * 3.0 * K;
        b.add(ICO, { x: sx, y: 0.34, z: sz, sx: 0.46, sy: 0.4, sz: 0.46, color: 0x3f9a3c, jitter: 0.04, vary: 0.08 });
      }
      this.gardenMesh = Kit.mesh(b.build(true), Kit.vcol(), { name: 'Garden' });
      this.group.add(this.gardenMesh);
      this.gardenRand = rand;
    }

    _buildTrees() {
      const rand = this.rand;
      // 3 canopy shapes shared between all trees (each one is a merged, jittered cluster of low-poly blobs)
      const shapes = [0, 1, 2].map((v) => {
        const b = new Kit.GeoBuilder(300 + v);
        const blobs = [[0, 0, 0, 1.0], [0.62, -0.28, 0.2, 0.72], [-0.58, -0.22, -0.2, 0.7], [0.1, 0.58, 0.1, 0.62], [-0.12, -0.12, 0.66, 0.6], [0.2, -0.1, -0.62, 0.58]];
        blobs.forEach((s, i) => {
          const k = 1 + (v - 1) * 0.08 + ((i * 7 + v * 3) % 5) * 0.015;
          b.add(ICO, { x: s[0] * k, y: s[1], z: s[2] * k, s: s[3], color: 0xffffff, vary: 0.07, jitter: 0.07 });
        });
        return b.build(true);
      });
      this.canopyMats = [0, 1, 2].map((v) => Kit.toon({ color: 0x4cb847, vertexColors: true }));
      const trunk = new Kit.GeoBuilder(301);
      this.trees = [];
      const TREES = 16;
      for (let i = 0; i < TREES; i++) {
        const p = this._spot(1.0, 4.2, 15.2, true);
        if (!p) continue;
        this.layout.circle(p.x, p.z, 0.95, 'tree');
        const sc = 0.85 + rand() * 0.55, ψ = rand() * TAU;
        const v = i % 3;
        trunk.add(Kit.cyl(0.13 * sc, 0.2 * sc, 1.45 * sc, 7), { x: p.x, z: p.z, color: 0x7b5535, vary: 0.1 });
        for (let k = 0; k < 4; k++) {            // bare branches stay visible in winter
          const a = ψ + (k / 4) * TAU + rand() * 0.4;
          Kit.strut(trunk, p.x, 1.3 * sc, p.z, p.x + Math.cos(a) * 0.62 * sc, (1.9 + rand() * 0.55) * sc, p.z + Math.sin(a) * 0.62 * sc, 0.045 * sc, 0x6e4a2e, 5);
        }
        const mesh = new THREE.Mesh(shapes[v], this.canopyMats[v]);
        mesh.position.set(p.x, 2.15 * sc, p.z);
        mesh.scale.setScalar(sc * 1.05);
        mesh.rotation.y = ψ;
        mesh.castShadow = true; mesh.receiveShadow = true;
        this.group.add(mesh);
        this.trees.push({ mesh, sc: sc * 1.05, y: 2.15 * sc, th: rand() * 0.5, ph: rand() * TAU });
      }
      const tg = trunk.build();
      this.group.add(Kit.mesh(tg, Kit.vcol(), { name: 'Trunks' }));
    }

    _buildPines() {
      const rand = this.rand, b = new Kit.GeoBuilder(310);
      const cone = new THREE.ConeGeometry(1, 1, 8, 1);
      let n = 0;
      for (let i = 0; i < 8; i++) {
        const p = this._spot(0.9, 8, 15.4, true);
        if (!p) continue;
        n++;
        this.layout.circle(p.x, p.z, 0.8, 'tree');
        const sc = 0.8 + rand() * 0.6;
        b.add(Kit.cyl(0.1 * sc, 0.15 * sc, 0.9 * sc, 6), { x: p.x, z: p.z, color: 0x6b4a2f });
        [[0.95, 1.45, 1.0], [0.78, 1.3, 1.95], [0.58, 1.15, 2.8], [0.36, 0.95, 3.55]].forEach((c) => {
          b.add(cone, { x: p.x, y: c[2] * sc, z: p.z, sx: c[0] * sc, sy: c[1] * sc, sz: c[0] * sc, color: 0xffffff, vary: 0.08, jitter: 0.03 });
        });
      }
      this.pineMat = Kit.toon({ vertexColors: true, color: 0x2d7a46 });
      this.pines = Kit.mesh(b.build(true), this.pineMat, { name: 'Pines' });
      this.group.add(this.pines);
      this.pineCount = n;
    }

    _buildBushes() {
      const rand = this.rand, b = new Kit.GeoBuilder(320);
      for (let i = 0; i < 20; i++) {
        const p = this._spot(0.5, 2.8, 15.6);
        if (!p) continue;
        this.layout.circle(p.x, p.z, 0.45, 'bush');
        const s = 0.38 + rand() * 0.3;
        b.add(ICO, { x: p.x, y: s * 0.62, z: p.z, sx: s * 1.15, sy: s * 0.85, sz: s, color: 0xffffff, vary: 0.1, jitter: 0.05, ry: rand() * 3 });
      }
      this.bushMat = Kit.toon({ vertexColors: true, color: 0x3f9a3c });
      this.bushes = Kit.mesh(b.build(true), this.bushMat, { name: 'Bushes' });
      this.group.add(this.bushes);
    }

    _buildFlowers() {
      const rand = this.rand, b = new Kit.GeoBuilder(330);
      const cols = [0xff5c7a, 0xffd23f, 0xffffff, 0xb779ff, 0xff9b42, 0xff7ad0];
      const stem = new THREE.CylinderGeometry(0.012, 0.016, 1, 4, 1), head = new THREE.SphereGeometry(1, 6, 5);
      if (this.garden) {                                              // the garden's flower-bed ring blooms with the season too
        for (let k = 0; k < 34; k++) {
          const a = (k / 34) * TAU + rand() * 0.1, d = (1.78 + rand() * 0.58) * 0.8, h = 0.2 + rand() * 0.2;
          const x = this.garden.x + Math.cos(a) * d, z = this.garden.z + Math.sin(a) * d;
          b.add(stem, { x, y: h / 2, z, sy: h, color: 0x4e9a3a });
          b.add(head, { x, y: h + 0.02, z, s: 0.07 + rand() * 0.03, color: cols[k % cols.length] });
        }
      }
      let patches = 0;
      for (let i = 0; i < 14 && patches < 9; i++) {
        const p = this._spot(0.7, 2.5, 15.2);
        if (!p) continue;
        patches++;
        this.layout.circle(p.x, p.z, 0.55, 'flowers');
        const col = rand.pick(cols), col2 = rand.pick(cols);
        for (let k = 0; k < 11; k++) {
          const a = rand() * TAU, d = Math.sqrt(rand()) * 0.5, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d, h = 0.22 + rand() * 0.2;
          b.add(stem, { x, y: h / 2, z, sy: h, color: 0x4e9a3a });
          b.add(head, { x, y: h + 0.02, z, s: 0.065 + rand() * 0.03, color: rand() < 0.65 ? col : col2 });
        }
      }
      this.flowerMat = Kit.toon({ vertexColors: true });
      this.flowers = Kit.mesh(b.build(), this.flowerMat, { cast: false, name: 'Flowers' });
      this.group.add(this.flowers);
    }

    _buildRocks() {
      const rand = this.rand, b = new Kit.GeoBuilder(340);
      const dod = new THREE.DodecahedronGeometry(1, 0);
      for (let i = 0; i < 9; i++) {
        const p = this._spot(0.6, 3, 15.8);
        if (!p) continue;
        this.layout.circle(p.x, p.z, 0.5, 'rock');
        const s = 0.28 + rand() * 0.38;
        b.add(dod, { x: p.x, y: s * 0.45, z: p.z, sx: s * 1.2, sy: s * 0.8, sz: s, color: rand() < 0.5 ? 0x8f8b88 : 0x7c7a82, jitter: 0.08, vary: 0.06, ry: rand() * 3 });
      }
      this.group.add(Kit.mesh(b.build(true), Kit.vcol(), { name: 'Rocks' }));
    }

    update(dt, t, atm) {
      const S = atm.season;
      // ---- seasonal colours (blended by the season weights inside solveAtmosphere)
      for (let i = 0; i < 3; i++) this.canopyMats[i].color.setRGB(S.canopy[i][0], S.canopy[i][1], S.canopy[i][2]);
      this.pineMat.color.setRGB(S.pine[0], S.pine[1], S.pine[2]);
      this.bushMat.color.setRGB(S.canopy[1][0] * 0.82, S.canopy[1][1] * 0.82, S.canopy[1][2] * 0.82);

      // ---- deciduous trees: leaves fall / grow back (scale), each tree on its own schedule; gentle wind sway
      const winter = 1 - S.canopyScale;                     // 0 in spring..autumn, 1 in deep winter
      const sway = 0.018 + 0.03 * S.wind;
      for (const tr of this.trees) {
        const k = 1 - smoothstep(tr.th, tr.th + 0.45, winter);
        const m = tr.mesh;
        m.visible = k > 0.02;
        if (!m.visible) continue;
        m.scale.setScalar(tr.sc * (0.12 + 0.88 * k));
        m.rotation.z = Math.sin(t * 0.9 + tr.ph) * sway;
        m.rotation.x = Math.cos(t * 0.7 + tr.ph) * sway * 0.7;
      }

      // ---- flower beds bloom in spring/summer, shrink away in winter
      const fl = S.flowers;
      this.flowers.visible = fl > 0.03;
      this.flowers.scale.set(1, Math.max(fl, 0.001), 1);
      this.pines.visible = this.pineCount > 0;
    }
  }

  NS.Nature = Nature;
})(typeof window !== 'undefined' ? window : globalThis);
