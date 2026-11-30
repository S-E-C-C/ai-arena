/* ==========================================================================
 * bigben.js — Big Ben (Elizabeth Tower), the Palace of Westminster and a
 *             waving Union Jack. Everything static is merged into a handful of
 *             vertex-coloured meshes; only the clock hands / flag animate.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit, W = NS.world;
  const { TAU, clamp, mulberry32, mod } = core;

  const C = {
    stone: 0xe3cf9c, stoneL: 0xf0e1b6, stoneD: 0xc4ac76, roof: 0x4d6c68, roofD: 0x3b5552,
    roofP: 0x6a5460, roofPD: 0x4f3f4c,                 // the palace uses warm dusty plum slate (Big Ben keeps its green-teal)
    gold: 0xf0bb3a, dark: 0x2e3a52, navy: 0x22304f, iron: 0x3a3f4d,
  };
  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const ARCH = Kit.archTop(0.5, 1);                       // unit half-cylinder (radius .5, depth 1)

  /**
   * Add an arched (gothic) window to one of the three emissive window builders.
   * (lx, ly, lz) is in the face's local frame (yaw ψ); (ox, oz) shifts the whole face in the group frame.
   */
  function addWindow(builders, rand, ψ, lx, ly, lz, w, h, d, ox, oz) {
    const b = builders[Math.floor(rand() * builders.length) % builders.length];
    const c = Math.cos(ψ), s = Math.sin(ψ);
    const x = (ox || 0) + lx * c + lz * s, z = (oz || 0) - lx * s + lz * c;
    const hb = Math.max(0.05, h - w / 2);
    b.add(BOX, { x, y: ly + hb / 2, z, sx: w, sy: hb, sz: d, ry: ψ, color: 0xffffff });
    b.add(ARCH, { x, y: ly + hb, z, sx: w, sy: w, sz: d, ry: ψ, color: 0xffffff });
  }
  /** Add a part positioned in a face's local frame (yaw ψ about the tower axis). */
  function faceAdd(b, geo, ψ, lx, ly, lz, o) {
    const c = Math.cos(ψ), s = Math.sin(ψ);
    b.add(geo, Object.assign({ x: lx * c + lz * s, y: ly, z: -lx * s + lz * c, ry: ψ }, o));
  }

  /* =============================================================== Union Jack */
  class Flag {
    constructor(w, h, parent, x, y, z) {
      this.geo = new THREE.PlaneGeometry(w, h, 10, 6);
      this.geo.translate(w / 2, 0, 0);                    // pole at x = 0
      this.base = this.geo.attributes.position.array.slice();
      this.mesh = new THREE.Mesh(this.geo, Kit.toon({ map: Kit.tex.flag(), side: THREE.DoubleSide }, false));
      this.mesh.position.set(x, y, z);
      this.mesh.castShadow = true;
      parent.add(this.mesh);
      this.w = w;
    }
    update(t, wind) {
      const p = this.geo.attributes.position, a = p.array, b = this.base;
      const amp = 0.05 + 0.09 * wind;
      for (let i = 0; i < p.count; i++) {
        const u = b[i * 3] / this.w;                       // 0 at the pole -> 1 at the free edge
        a[i * 3 + 2] = Math.sin(u * 7.0 - t * (4.0 + 3.0 * wind) + b[i * 3 + 1] * 1.3) * amp * u;
        a[i * 3 + 1] = b[i * 3 + 1] - Math.sin(u * 5.0 - t * 3.0) * 0.02 * u;
      }
      p.needsUpdate = true;
      this.geo.computeVertexNormals();
    }
  }

  /* ================================================================= Big Ben */
  class BigBen {
    constructor(island) {
      const g = (this.group = new THREE.Group());
      g.name = 'BigBen';
      g.position.set(W.bigBen.x, 0, W.bigBen.z);
      g.scale.setScalar(0.93);
      island.root.add(g);

      const rand = mulberry32(21);
      const b = new Kit.GeoBuilder(11);
      const wins = [new Kit.GeoBuilder(1), new Kit.GeoBuilder(2), new Kit.GeoBuilder(3)];
      const dials = new Kit.GeoBuilder(4);
      const faces = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
      const cyl = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 10, 1);

      /* --- plinth + shaft: darker at the foot (fake AO), lighter at the top --- */
      b.add(BOX, { y: 0.3, sx: 3.35, sy: 0.6, sz: 3.35, color: C.stoneD, shade: [0, 0.6, 0.72] });
      b.add(BOX, { y: 3.3, sx: 2.5, sy: 5.4, sz: 2.5, color: C.stone, shade: [0.6, 5.6, 0.82] });
      // corner buttresses
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach((q) => {
        b.add(BOX, { x: q[0] * 1.22, y: 3.3, z: q[1] * 1.22, sx: 0.4, sy: 5.4, sz: 0.4, color: C.stoneL, shade: [0.6, 5.6, 0.85] });
        b.add(Kit.pyramid(0.46, 0.7), { x: q[0] * 1.22, y: 6.0, z: q[1] * 1.22, color: C.gold });
      });
      // horizontal belts
      [2.6, 4.35].forEach((y) => b.add(BOX, { y, sx: 2.72, sy: 0.14, sz: 2.72, color: C.stoneD }));
      // gothic lancet windows on every face
      faces.forEach((ψ) => {
        [[-0.48, 1.35, 1.05], [0.48, 1.35, 1.05], [-0.48, 3.15, 1.05], [0.48, 3.15, 1.05], [0, 4.85, 0.85]].forEach((w) => {
          addWindow(wins, rand, ψ, w[0], w[1], 1.27, 0.34, w[2], 0.1);
          faceAdd(b, BOX, ψ, w[0], w[1] - 0.06, 1.25, { sx: 0.5, sy: 0.08, sz: 0.1, color: C.stoneD });   // sill
        });
      });

      /* --- clock stage: gilded belt, stone block, corner turrets, crowns --- */
      b.add(BOX, { y: 6.1, sx: 3.35, sy: 0.24, sz: 3.35, color: C.gold });
      b.add(BOX, { y: 7.75, sx: 3.1, sy: 3.1, sz: 3.1, color: C.stoneL, shade: [6.2, 9.0, 0.9] });
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach((q) => {
        b.add(cyl(0.26, 0.3, 3.5, 8), { x: q[0] * 1.55, y: 7.95, z: q[1] * 1.55, color: C.stone });
        b.add(new THREE.ConeGeometry(0.34, 1.05, 8, 1), { x: q[0] * 1.55, y: 10.2, z: q[1] * 1.55, color: C.gold });
        b.add(new THREE.SphereGeometry(0.09, 6, 5), { x: q[0] * 1.55, y: 10.78, z: q[1] * 1.55, color: C.gold });
      });
      // dials: navy backing + gilded ring + glowing textured face
      const disc = new THREE.CylinderGeometry(1.36, 1.36, 0.1, 40, 1); disc.rotateX(Math.PI / 2);
      const ring = new THREE.TorusGeometry(1.26, 0.09, 8, 48);
      const dial = new THREE.CircleGeometry(1.14, 48);
      faces.forEach((ψ) => {
        faceAdd(b, disc, ψ, 0, 7.75, 1.57, { color: C.navy });
        faceAdd(b, ring, ψ, 0, 7.75, 1.64, { color: C.gold });
        faceAdd(dials, dial, ψ, 0, 7.75, 1.635, { color: 0xffffff });
        // small gilded gable above each dial
        faceAdd(b, Kit.gableRoof(1.7, 0.55, 0.3), ψ, 0, 9.12, 1.45, { color: C.gold });
        // little studs at the four quarter points
        [[0, 1.36], [0, -1.36], [1.36, 0], [-1.36, 0]].forEach((p) => faceAdd(b, new THREE.SphereGeometry(0.08, 6, 5), ψ, p[0], 7.75 + p[1], 1.66, { color: C.gold }));
      });

      /* --- belfry --- */
      b.add(BOX, { y: 9.38, sx: 3.0, sy: 0.16, sz: 3.0, color: C.gold });
      b.add(BOX, { y: 10.15, sx: 2.55, sy: 1.6, sz: 2.55, color: C.stone, shade: [9.4, 11.0, 0.88] });
      faces.forEach((ψ) => {
        [-0.5, 0.5].forEach((x) => addWindow(wins, rand, ψ, x, 9.6, 1.27, 0.46, 1.15, 0.1));
        faceAdd(b, Kit.gableRoof(2.2, 0.35, 0.22), ψ, 0, 10.9, 1.2, { color: C.stoneD });
      });
      b.add(BOX, { y: 11.06, sx: 2.95, sy: 0.22, sz: 2.95, color: C.stoneD });

      /* --- the spire: slate pyramid, gilded ribs, dormers, finial --- */
      b.add(Kit.pyramid(2.8, 2.45), { y: 11.17, color: C.roof, shade: [11.1, 13.6, 0.8] });
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach((q) => {
        Kit.strut(b, q[0] * 1.4, 11.17, q[1] * 1.4, 0, 13.62, 0, 0.045, C.gold, 5);
      });
      faces.forEach((ψ) => {                               // dormers rooted in the slope
        faceAdd(b, BOX, ψ, 0, 11.65, 1.0, { sx: 0.5, sy: 0.5, sz: 0.5, color: C.roofD });
        faceAdd(b, Kit.gableRoof(0.62, 0.4, 0.5), ψ, 0, 11.9, 1.0, { color: C.roofD });
        faceAdd(b, BOX, ψ, 0, 11.66, 1.26, { sx: 0.16, sy: 0.26, sz: 0.04, color: 0x15202f });
      });
      b.add(cyl(0.16, 0.2, 0.7, 8), { y: 13.97, color: C.gold });                  // neck below the lantern
      b.add(Kit.pyramid(0.52, 0.5), { y: 13.62, color: C.gold });
      b.add(new THREE.ConeGeometry(0.19, 0.95, 8, 1), { y: 15.25, color: C.gold });   // finial above the lantern
      b.add(new THREE.SphereGeometry(0.12, 8, 6), { y: 15.76, color: C.gold });

      const geo = b.build();
      this.stone = Kit.mesh(geo, Kit.vcol(), { name: 'BenStone' });
      g.add(this.stone);
      const ol = Kit.outline(geo, 0.055); g.add(ol);
      this.windows = wins.map((wb, i) => {
        const m = Kit.mesh(wb.build(), Kit.night.win[i], { cast: false, receive: false });
        g.add(m); return m;
      });

      /* --- illuminated dials --- */
      this.clockTex = Kit.tex.clock();
      this.clockMat = Kit.toon({ map: this.clockTex, emissive: 0xffe6a8, emissiveMap: this.clockTex, emissiveIntensity: 0 }, false);
      this.dials = Kit.mesh(dials.build(), this.clockMat, { cast: false, receive: false });
      g.add(this.dials);

      /* --- hands (pivot at the dial centre, driven by the simulated clock) --- */
      this.hands = [];
      const handMat = Kit.toon({ color: 0x1b1a22 }, false);
      const hourGeo = new THREE.BoxGeometry(0.12, 0.66, 0.05); hourGeo.translate(0, 0.27, 0);
      const minGeo = new THREE.BoxGeometry(0.075, 1.0, 0.05); minGeo.translate(0, 0.4, 0);
      const hub = new THREE.CylinderGeometry(0.11, 0.11, 0.07, 10); hub.rotateX(Math.PI / 2);
      faces.forEach((ψ) => {
        const fg = new THREE.Group();
        fg.rotation.y = ψ;
        fg.position.set(Math.sin(ψ) * 1.68, 7.75, Math.cos(ψ) * 1.68);
        const hourP = new THREE.Group(), minP = new THREE.Group();
        const hm = new THREE.Mesh(hourGeo, handMat), mm = new THREE.Mesh(minGeo, handMat);
        hm.position.z = 0.02; mm.position.z = 0.055;
        hourP.add(hm); minP.add(mm);
        const hb = new THREE.Mesh(hub, handMat); hb.position.z = 0.07;
        fg.add(hourP, minP, hb);
        g.add(fg);
        this.hands.push({ hour: hourP, min: minP });
      });

      /* --- Ayrton light: the lantern on the spire glows when Parliament sits (i.e. at night) --- */
      this.lanternMat = Kit.toon({ color: 0xfff3c8, emissive: 0xffd36b, emissiveIntensity: 0 }, false);
      this.lantern = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.46), this.lanternMat);
      this.lantern.position.set(0, 14.55, 0);
      g.add(this.lantern);

      /* --- warm point light washing the stone at night --- */
      this.light = new THREE.PointLight(0xffd29a, 0, 17, 1.5);
      this.light.position.set(0, 7.2, 2.4);
      g.add(this.light);

      /* --- plaza disc around the tower --- */
      const plaza = new THREE.CircleGeometry(3.5, 40); plaza.rotateX(-Math.PI / 2);
      const plazaIn = new THREE.CircleGeometry(2.45, 40); plazaIn.rotateX(-Math.PI / 2);
      const pm = Kit.toon({ color: 0xe6d9ba, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      const pm2 = Kit.toon({ color: 0xd2c19a, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const p1 = Kit.mesh(plaza, pm, { cast: false }); p1.position.y = 0.025;
      const p2 = Kit.mesh(plazaIn, pm2, { cast: false }); p2.position.y = 0.035;
      g.add(p1, p2);
    }

    /** @param {number} hours simulated clock time (0..24) */
    update(dt, t, atm) {
      const h = atm.hours;
      const hourA = (mod(h, 12) / 12) * TAU, minA = mod(h, 1) * TAU;
      for (const hd of this.hands) { hd.hour.rotation.z = -hourA; hd.min.rotation.z = -minA; }
      const L = atm.lamps;
      this.clockMat.emissiveIntensity = Math.pow(L, 0.8) * 1.0;
      this.lanternMat.emissiveIntensity = L * (1.1 + 0.25 * Math.sin(t * 4.0));
      this.light.intensity = 1.5 * L;
    }
  }

  /* ========================================================= Palace of Westminster */
  class Parliament {
    constructor(island) {
      const g = (this.group = new THREE.Group());
      g.name = 'Parliament';
      g.position.set(W.palace.x, 0, W.palace.z);
      island.root.add(g);
      const rand = mulberry32(5);
      const b = new Kit.GeoBuilder(15);
      const wins = [new Kit.GeoBuilder(7), new Kit.GeoBuilder(8), new Kit.GeoBuilder(9)];
      const L = W.palace.hw * 2, D = W.palace.hd * 2, H = 2.5;
      const cyl = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 8, 1);

      b.add(BOX, { y: 0.17, sx: L + 0.3, sy: 0.34, sz: D + 0.2, color: C.stoneD });                     // plinth
      b.add(BOX, { y: 0.34 + H / 2, sx: L, sy: H, sz: D, color: C.stone, shade: [0.3, H + 0.3, 0.84] }); // main block
      b.add(BOX, { y: H + 0.42, sx: L + 0.25, sy: 0.16, sz: D + 0.3, color: C.stoneD });                // cornice
      const roof = Kit.gableRoof(D + 0.4, 0.85, L + 0.35);                                               // ridge along x
      b.add(roof, { y: H + 0.5, ry: Math.PI / 2, color: C.roofP, shade: [H + 0.5, H + 1.4, 0.82] });

      // buttresses + pinnacles + windows (front: 2 rows, back: 1 row)
      const n = Math.round(L / 1.0);
      for (let i = 0; i <= n; i++) {
        const x = -L / 2 + (i * L) / n;
        [1, -1].forEach((side) => {
          b.add(BOX, { x, y: 0.34 + H / 2, z: side * (D / 2 + 0.07), sx: 0.22, sy: H, sz: 0.2, color: C.stoneL });
          b.add(Kit.pyramid(0.3, 0.8), { x, y: H + 0.42, z: side * (D / 2 + 0.07), color: C.gold });
        });
        if (i < n) {
          const wx = x + L / n / 2;
          addWindow(wins, rand, 0, wx, 0.65, D / 2 + 0.02, 0.4, 0.85, 0.1);
          addWindow(wins, rand, 0, wx, 1.65, D / 2 + 0.02, 0.4, 0.75, 0.1);
          addWindow(wins, rand, Math.PI, -wx, 1.1, D / 2 + 0.02, 0.4, 0.85, 0.1);
        }
      }
      // central octagonal spire
      b.add(BOX, { x: 0.4, y: H + 1.35, sx: 1.7, sy: 1.0, sz: 1.7, color: C.stoneL });
      b.add(new THREE.ConeGeometry(0.95, 3.0, 8, 1), { x: 0.4, y: H + 3.35, color: C.roofP });
      b.add(new THREE.ConeGeometry(0.1, 0.8, 6, 1), { x: 0.4, y: H + 5.25, color: C.gold });
      // Victoria Tower (square, taller, flat crown)
      const vx = W.victoria.x - W.palace.x, vz = W.victoria.z - W.palace.z, VH = 7.0;
      b.add(BOX, { x: vx, y: 0.5, z: vz, sx: 2.7, sy: 1.0, sz: 2.7, color: C.stoneD });
      b.add(BOX, { x: vx, y: 0.5 + VH / 2, z: vz, sx: 2.3, sy: VH, sz: 2.3, color: C.stone, shade: [0.5, VH, 0.86] });
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach((q) => {
        b.add(cyl(0.22, 0.26, 1.3, 8), { x: vx + q[0] * 1.12, y: VH + 0.35, z: vz + q[1] * 1.12, color: C.stoneL });
        b.add(new THREE.ConeGeometry(0.3, 0.9, 8, 1), { x: vx + q[0] * 1.12, y: VH + 1.45, z: vz + q[1] * 1.12, color: C.gold });
      });
      b.add(BOX, { x: vx, y: VH + 0.58, z: vz, sx: 2.7, sy: 0.2, sz: 2.7, color: C.gold });
      b.add(Kit.pyramid(1.7, 0.9), { x: vx, y: VH + 0.7, z: vz, color: C.roofPD });
      [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((ψ) => {
        [[-0.4, 0.9], [0.4, 0.9], [0, 2.6], [0, 4.3], [0, 5.9]].forEach((w) => {
          addWindow(wins, rand, ψ, w[0], w[1], 1.17, 0.34, 0.9, 0.1, vx, vz);
        });
      });
      // flag pole rising from the apex of the tower roof
      b.add(cyl(0.025, 0.03, 2.2, 5), { x: vx, y: VH + 2.7, z: vz, color: 0x777777 });

      const geo = b.build();
      this.stone = Kit.mesh(geo, Kit.vcol(), { name: 'PalaceStone' });
      g.add(this.stone);
      g.add(Kit.outline(geo, 0.05));
      this.windows = wins.map((wb, i) => {
        const m = Kit.mesh(wb.build(), Kit.night.win[i], { cast: false, receive: false });
        g.add(m); return m;
      });
      this.flag = new Flag(1.15, 0.7, g, vx + 0.02, VH + 3.15, vz);
      this.light = new THREE.PointLight(0xffd8a0, 0, 15, 1.6);
      this.light.position.set(0, 2.8, 3.2);
      g.add(this.light);
    }
    update(dt, t, atm) {
      this.flag.update(t, atm.season.wind);
      this.light.intensity = 0.9 * atm.lamps;
    }
  }

  NS.BigBen = BigBen;
  NS.Parliament = Parliament;
  NS.Flag = Flag;
})(typeof window !== 'undefined' ? window : globalThis);
