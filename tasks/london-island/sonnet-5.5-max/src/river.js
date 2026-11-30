/* ==========================================================================
 * river.js — the River Thames: lake source, flowing river (3 stacked layers:
 *            tinted base + scrolling foam/wave overlay + additive sparkles),
 *            waterfall pouring off the island rim, mist spray, boat and ducks.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit, W = NS.world;
  const { TAU, clamp, smoothstep, mulberry32, islandRadiusAt, Shuttle } = core;

  /** Flat ribbon along a path (used for the river, banks, roads). Clamped to the island rim. */
  function buildRibbon(path, o) {
    const n = path.x.length, extra = o.extra || 0, y = o.y || 0, tile = o.tile || 6;
    const pos = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2), idx = [];
    for (let i = 0; i < n; i++) {
      const hw = (path.w[i] + extra) * 0.5, nx = -path.tz[i], nz = path.tx[i];
      for (let side = 0; side < 2; side++) {
        const sg = side === 0 ? 1 : -1;
        let x = path.x[i] + nx * hw * sg, z = path.z[i] + nz * hw * sg;
        const rad = Math.hypot(x, z), lim = islandRadiusAt(Math.atan2(z, x)) - 0.04;
        if (rad > lim) { x *= lim / rad; z *= lim / rad; }
        const k = i * 2 + side;
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
        uv[k * 2] = path.s[i] / tile; uv[k * 2 + 1] = side;
      }
      if (i < n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    Kit.orientOutward(g, 0, y - 100, 0);            // face up
    g.computeVertexNormals();
    return g;
  }

  /** Flat blob (ellipse fan) used for the lake, its shore and foam. */
  function buildBlob(cx, cz, rx, rz, y, wobble, seed) {
    const SEG = 48, r = mulberry32(seed || 3);
    const ph = [r() * TAU, r() * TAU];
    const pos = [cx, y, cz], uv = [0.5, 0.5], idx = [];
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * TAU, k = 1 + wobble * (Math.sin(3 * a + ph[0]) * 0.6 + Math.sin(5 * a + ph[1]) * 0.4);
      pos.push(cx + Math.cos(a) * rx * k, y, cz + Math.sin(a) * rz * k);
      uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
      if (i < SEG) idx.push(0, i + 1, i + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    Kit.orientOutward(g, cx, y - 100, cz);
    g.computeVertexNormals();
    return g;
  }

  class Thames {
    /** @param {Island} island */
    constructor(island) {
      this.island = island;
      this.group = new THREE.Group(); this.group.name = 'Thames';
      island.root.add(this.group);
      this.river = W.river;
      this._buildWater();                 // river layers + lake + lilies/reeds
      this._buildWaterfall();
      this._buildBoat();
      this._buildDucks();
    }

    /* ----------------------------------------------------- river & lake water */
    _buildWater() {
      const river = this.river;
      const L = W.lake;
      // stone promenade along both banks
      const bankGeo = buildRibbon(river, { extra: 1.5, y: 0.03, tile: 4 });
      this.bankMat = Kit.toon({ color: 0xd6c6a2, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      this.bank = Kit.mesh(bankGeo, this.bankMat, { cast: false });
      this.group.add(this.bank);

      // tinted body of the water (colour follows the season)
      this.waterMat = Kit.toon({ color: 0x2fa8e0, emissive: 0x000000, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }, false);
      this.water = Kit.mesh(buildRibbon(river, { extra: 0, y: 0.07, tile: 6 }), this.waterMat, { cast: false });
      this.group.add(this.water);

      // white foam edge + wave dashes, scrolling downstream
      this.foamTex = Kit.tex.riverFoam();
      this.foam = Kit.mesh(buildRibbon(river, { extra: 0, y: 0.085, tile: 6 }),
        Kit.toon({ map: this.foamTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }, false), { cast: false });
      this.group.add(this.foam);

      // sun/moon glitter (additive)
      this.sparkTex = Kit.tex.sparkle();
      this.sparkMat = new THREE.MeshBasicMaterial({ map: this.sparkTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.3, fog: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      this.sparkle = Kit.mesh(buildRibbon(river, { extra: -0.3, y: 0.1, tile: 3 }), this.sparkMat, { cast: false, receive: false });
      this.group.add(this.sparkle);

      // lake: stone shore -> white foam rim (slightly larger blob under the water) -> tinted water -> wave overlay
      this.shore = Kit.mesh(buildBlob(L.x, L.z, L.rx + 0.8, L.rz + 0.8, 0.03, 0.06, 5), this.bankMat, { cast: false });
      this.lakeRim = Kit.mesh(buildBlob(L.x, L.z, L.rx + 0.22, L.rz + 0.22, 0.055, 0.06, 5), Kit.toon({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 }, false), { cast: false });
      this.lake = Kit.mesh(buildBlob(L.x, L.z, L.rx, L.rz, 0.07, 0.06, 5), this.waterMat, { cast: false });
      this.group.add(this.shore, this.lakeRim, this.lake);
      this.lakeWaveTex = Kit.tex.waves();
      this.lakeWaveTex.repeat.set(2.4, 2.4);
      this.lakeWaves = Kit.mesh(buildBlob(L.x, L.z, L.rx * 0.98, L.rz * 0.98, 0.085, 0.06, 5),
        Kit.toon({ map: this.lakeWaveTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }, false), { cast: false });
      this.group.add(this.lakeWaves);

      // lily pads, flowers, reeds (merged, vertex colours)
      const r = mulberry32(88), b = new Kit.GeoBuilder(7), pad = new THREE.CylinderGeometry(0.3, 0.3, 0.025, 9, 1);
      const flower = new THREE.ConeGeometry(0.09, 0.14, 6, 1), stalk = new THREE.CylinderGeometry(0.022, 0.03, 1, 5, 1), head = new THREE.CylinderGeometry(0.06, 0.06, 0.24, 6, 1);
      for (let i = 0; i < 9; i++) {
        const a = r() * TAU, d = Math.sqrt(r()) * 0.78;
        const x = L.x + Math.cos(a) * L.rx * d, z = L.z + Math.sin(a) * L.rz * d;
        b.add(pad, { x, y: 0.1, z, sx: 0.7 + r() * 0.7, sz: 0.7 + r() * 0.7, ry: r() * 3, color: 0x4fae48, vary: 0.12 });
        if (r() < 0.45) b.add(flower, { x, y: 0.19, z, color: 0xff8fb4 });
      }
      for (let i = 0; i < 14; i++) {                         // reeds around the shore
        const a = r() * TAU, d = 1.08 + r() * 0.12;
        const x = L.x + Math.cos(a) * L.rx * d, z = L.z + Math.sin(a) * L.rz * d, h = 0.7 + r() * 0.6;
        b.add(stalk, { x, y: h / 2, z, sy: h, color: 0x6e8a3c, vary: 0.1 });
        b.add(head, { x, y: h + 0.05, z, color: 0x6b4423 });
      }
      this.lilies = Kit.mesh(b.build(), Kit.toon({ vertexColors: true }), { cast: false, receive: true });
      this.group.add(this.lilies);
    }

    /* --------------------------------------------------------------- waterfall */
    _buildWaterfall() {
      const ex = this.river.exit, DROP = 13.5, NX = 8, NY = 22;
      const wTop = ex.w;
      const nx = -ex.tz, nz = ex.tx;                        // across the river
      const make = (outOffset) => {
        const pos = [], col = [], uv = [], idx = [];
        for (let j = 0; j <= NY; j++) {
          const t = j / NY, y = -t * DROP;
          const out = 0.55 * Math.sqrt(-y) + outOffset;         // water leaves the lip on a ballistic arc
          const spread = 1 + 0.035 * -y;
          const alpha = Math.pow(1 - t, 1.15);
          for (let i = 0; i <= NX; i++) {
            const a = i / NX - 0.5;
            let x = ex.x + nx * a * wTop * spread * 0.98 + ex.tx * out;
            let z = ex.z + nz * a * wTop * spread * 0.98 + ex.tz * out;
            if (j === 0) {                                      // keep the top row on the island rim
              const rad = Math.hypot(x, z), lim = islandRadiusAt(Math.atan2(z, x)) - 0.03;
              if (rad > lim) { x *= lim / rad; z *= lim / rad; }
            }
            pos.push(x, 0.07 + y, z);
            const edge = 1 - Math.pow(Math.abs(a) * 2, 4) * 0.55;
            col.push(1, 1, 1, alpha * edge);
            uv.push(i / NX * 2, t * 5);
          }
        }
        for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
          const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(idx);
        g.computeVertexNormals();
        return g;
      };
      this.fallMat = Kit.toon({ color: 0x2fa8e0, vertexColors: true, transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false }, false);
      this.fallBase = Kit.mesh(make(0), this.fallMat, { cast: false, receive: false });
      this.fallTex = Kit.tex.fallStreaks();
      this.fallFoam = Kit.mesh(make(0.05), Kit.toon({ map: this.fallTex, vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false }, false), { cast: false, receive: false });
      this.group.add(this.fallBase, this.fallFoam);

      // spray where the falling water dissolves into the clouds
      const mist = Kit.tex.mist();
      this.spray = [];
      for (let i = 0; i < 6; i++) {
        const m = new THREE.SpriteMaterial({ map: mist, transparent: true, depthWrite: false, opacity: 0.5 });
        const s = new THREE.Sprite(m);
        const k = i / 5, y = -6.5 - k * 7.5, out = 0.55 * Math.sqrt(-y) + 0.2;
        s.position.set(ex.x + ex.tx * out, 0.07 + y, ex.z + ex.tz * out);
        s.scale.setScalar(4.5 + k * 4.5);
        s.userData = { base: s.position.clone(), ph: i * 1.3, sc: s.scale.x };
        this.group.add(s);
        this.spray.push(s);
      }
    }

    /* -------------------------------------------------------- tourist boat */
    _buildBoat() {
      const b = new Kit.GeoBuilder(4);
      const sph = new THREE.SphereGeometry(1, 12, 8), box = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(1, 1, 1, 8);
      b.add(sph, { y: 0.05, sx: 0.95, sy: 0.24, sz: 0.36, color: 0x2d6fb6 });                 // hull
      b.add(box, { y: 0.27, sx: 1.25, sy: 0.07, sz: 0.52, color: 0xf2f2f2 });                 // deck
      b.add(box, { x: -0.1, y: 0.47, sx: 0.62, sy: 0.34, sz: 0.44, color: 0xffffff });         // cabin
      b.add(box, { x: -0.1, y: 0.52, sx: 0.64, sy: 0.12, sz: 0.46, color: 0x2b4d78 });         // cabin windows
      b.add(box, { x: -0.1, y: 0.68, sx: 0.7, sy: 0.05, sz: 0.5, color: 0xd9322f });           // roof
      b.add(cyl, { x: 0.28, y: 0.55, sx: 0.07, sy: 0.4, sz: 0.07, color: 0xd9322f });          // funnel
      b.add(cyl, { x: -0.55, y: 0.75, sx: 0.015, sy: 0.55, sz: 0.015, color: 0x777777 });      // mast
      b.add(box, { x: -0.55, y: 0.95, z: 0.07, sx: 0.01, sy: 0.12, sz: 0.2, color: 0xc8102e });  // pennant
      this.boat = new THREE.Group();
      this.boatMesh = Kit.mesh(b.build(), Kit.toon({ vertexColors: true }), { cast: true });
      this.boat.add(this.boatMesh);
      this.boat.scale.setScalar(1.35);
      this.group.add(this.boat);
      this.boatPath = new Shuttle(this.river, 3.0, this.river.length - 2.0, 0.85, 1.6, 1.8);
    }

    /* ---------------------------------------------------------------- ducks */
    _buildDucks() {
      const L = W.lake;
      this.ducks = [];
      for (let i = 0; i < 3; i++) {
        const b = new Kit.GeoBuilder(30 + i);
        b.add(new THREE.SphereGeometry(1, 10, 7), { sx: 0.2, sy: 0.12, sz: 0.14, color: 0xffffff });
        b.add(new THREE.SphereGeometry(1, 8, 6), { x: 0.15, y: 0.11, sx: 0.085, sy: 0.085, sz: 0.085, color: 0xfff4d8 });
        b.add(new THREE.ConeGeometry(0.04, 0.1, 5, 1), { x: 0.25, y: 0.1, rz: -Math.PI / 2, color: 0xff9f1c });
        b.add(new THREE.ConeGeometry(0.07, 0.14, 5, 1), { x: -0.2, y: 0.08, rz: Math.PI / 2 + 0.3, color: 0xf3f3f3 });
        const m = Kit.mesh(b.build(), Kit.toon({ vertexColors: true }), { cast: false });
        m.scale.setScalar(1.3);
        this.group.add(m);
        this.ducks.push({ m, a: i * 2.1, r: 0.35 + i * 0.16, sp: 0.18 + i * 0.05, ph: i });
      }
      this.lakeC = L;
    }

    /* ---------------------------------------------------------------- update */
    update(dt, t, atm) {
      const S = atm.season;
      // flow: textures scroll downstream (offset decreases => pattern moves to +u)
      this.foamTex.offset.x -= dt * 0.12;
      this.lakeWaveTex.offset.x += dt * 0.012; this.lakeWaveTex.offset.y -= dt * 0.008;
      this.sparkTex.offset.x += dt * 0.03; this.sparkTex.offset.y -= dt * 0.021;
      this.fallTex.offset.y -= dt * 1.1;

      // season tint + sky reflection
      this.waterMat.color.setRGB(S.water[0], S.water[1], S.water[2]);
      this.waterMat.emissive.setRGB(atm.waterGlow[0], atm.waterGlow[1], atm.waterGlow[2]);
      this.fallMat.color.setRGB(S.water[0] * 1.05, S.water[1] * 1.05, S.water[2] * 1.05);
      this.fallMat.emissive.setRGB(atm.waterGlow[0] * 0.8, atm.waterGlow[1] * 0.8, atm.waterGlow[2] * 0.8);
      this.bankMat.color.setRGB(S.grass[0] * 0.2 + 0.8, S.grass[1] * 0.2 + 0.8, S.grass[2] * 0.2 + 0.8);

      // glitter: strong with a high sun (summer!), faint under the moon
      this.sparkMat.opacity = clamp(0.1 + 0.62 * atm.sunIntensity * (0.6 + 0.4 * atm.day) + 0.22 * atm.moonIntensity, 0, 0.9);

      // spray pulses
      for (let i = 0; i < this.spray.length; i++) {
        const s = this.spray[i], d = s.userData;
        const k = 0.5 + 0.5 * Math.sin(t * 0.9 + d.ph);
        s.material.opacity = (0.22 + 0.3 * k) * (0.45 + 0.55 * atm.light);
        s.position.y = d.base.y + Math.sin(t * 0.6 + d.ph) * 0.35;
        s.scale.setScalar(d.sc * (0.92 + 0.16 * k));
        s.material.color.setRGB(0.55 + 0.45 * atm.light, 0.6 + 0.4 * atm.light, 0.7 + 0.3 * atm.light);
      }

      // boat cruising under Tower Bridge
      this.boatPath.update(dt);
      const bp = this.boatPath;
      this.boat.position.set(bp.x, 0.1 + Math.sin(t * 1.7) * 0.025, bp.z);
      this.boat.rotation.set(Math.sin(t * 1.3) * 0.015, bp.heading, Math.sin(t * 1.1 + 1) * 0.02);

      // ducks paddle in slow circles
      const L = this.lakeC;
      for (const d of this.ducks) {
        d.a += dt * d.sp;
        const x = L.x + Math.cos(d.a) * L.rx * d.r, z = L.z + Math.sin(d.a) * L.rz * d.r;
        d.m.position.set(x, 0.1 + Math.sin(t * 2 + d.ph) * 0.015, z);
        d.m.rotation.y = -d.a - Math.PI / 2;           // face along the circular path (model forward = +x)
      }
    }
  }

  NS.Thames = Thames;
  NS.buildRibbon = buildRibbon;
})(typeof window !== 'undefined' ? window : globalThis);
