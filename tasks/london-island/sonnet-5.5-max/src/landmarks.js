/* ==========================================================================
 * landmarks.js — London Eye, Tower Bridge, and the Shard / Gherkin skyline.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit, W = NS.world;
  const { TAU, clamp, smoothstep, mulberry32 } = core;

  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const ARCH = Kit.archTop(0.5, 1);

  /* =============================================================== London Eye */
  class LondonEye {
    constructor(island) {
      const e = W.eye, R = (this.R = e.R), H = (this.H = e.H);
      const g = (this.group = new THREE.Group());
      g.name = 'LondonEye';
      g.position.set(e.x, 0, e.z);
      g.rotation.y = e.ry;                                 // local +z = towards the front-left (camera side)
      island.root.add(g);

      /* ---- static support: A-frame legs, axle housing, platform, feet ---- */
      const s = new Kit.GeoBuilder(3);
      const white = 0xeef1f7, grey = 0xaab2c2, dark = 0x5d6575;
      [-1, 1].forEach((sx) => {
        Kit.strut(s, sx * 0.45, H, -0.45, sx * 3.15, 0.2, -4.3, 0.27, white, 10);
        Kit.strut(s, sx * 0.45, H, -0.45, sx * 3.0, 0.2, -4.0, 0.2, grey, 8);
        s.add(BOX, { x: sx * 3.2, y: 0.2, z: -4.3, sx: 1.3, sy: 0.4, sz: 1.3, color: dark });
      });
      Kit.strut(s, -1.75, H * 0.42, -2.3, 1.75, H * 0.42, -2.3, 0.1, grey, 6);      // cross brace
      Kit.strut(s, 0, H, -0.2, 0, H, -1.6, 0.34, grey, 10);                          // axle housing
      s.add(BOX, { y: 0.12, z: 0.4, sx: 6.2, sy: 0.24, sz: 3.0, color: 0xc9c0ac });     // boarding platform
      s.add(BOX, { y: 0.3, z: 1.7, sx: 6.2, sy: 0.06, sz: 0.1, color: 0xff6b6b });
      s.add(BOX, { x: 0, y: 0.5, z: -3.2, sx: 7.2, sy: 0.25, sz: 3.6, color: 0xb9b19c });   // base slab under the legs
      const sGeo = s.build();
      this.support = Kit.mesh(sGeo, Kit.vcol(), { name: 'EyeSupport' });
      g.add(this.support);
      g.add(Kit.outline(sGeo, 0.04));

      /* ---- hub pivot (does not rotate; capsules hang from it) ---- */
      const hub = (this.hub = new THREE.Group());
      hub.position.y = H;
      g.add(hub);

      /* ---- rotating wheel: double rim, spokes, ties, hub ---- */
      const w = new Kit.GeoBuilder(6);
      const rimGeo = new THREE.TorusGeometry(R, 0.075, 6, 72);
      w.add(rimGeo, { z: 0.3, color: 0xf4f7ff });
      w.add(rimGeo, { z: -0.3, color: 0xf4f7ff });
      const N = 32;
      this.N = N;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU, a2 = a + 0.5;
        [0.3, -0.3].forEach((z) => {
          Kit.strut(w, 0, 0, z * 1.5, Math.cos(a) * R, Math.sin(a) * R, z, 0.016, 0xdce3f0, 4);
          Kit.strut(w, 0, 0, z * 1.5, Math.cos(a2) * R, Math.sin(a2) * R, z, 0.012, 0xc9d2e4, 4);
        });
      }
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU, cx = Math.cos(a) * R, cy = Math.sin(a) * R;
        Kit.strut(w, cx, cy, -0.3, cx, cy, 0.3, 0.03, 0xe6ebf5, 5);
        Kit.strut(w, cx, cy, 0.3, cx, cy, 0.66, 0.02, 0xcfd6e4, 4);                    // pod arm
      }
      const hubGeo = new THREE.CylinderGeometry(0.44, 0.44, 1.1, 18); hubGeo.rotateX(Math.PI / 2);
      w.add(hubGeo, { color: 0xd5dbe8 });
      const capGeo = new THREE.ConeGeometry(0.36, 0.42, 16); capGeo.rotateX(Math.PI / 2);
      w.add(capGeo, { z: 0.78, color: 0xf2f4fa });
      this.wheelMat = Kit.toon({ vertexColors: true, emissive: 0x4a7dff, emissiveIntensity: 0 }, false);
      this.wheel = Kit.mesh(w.build(), this.wheelMat, { name: 'EyeWheel', receive: false });
      hub.add(this.wheel);

      /* ---- 32 observation pods (instanced; they counter-rotate by simply never rotating) ---- */
      const cb = new Kit.GeoBuilder(8);
      cb.add(new THREE.SphereGeometry(1, 12, 8), { sx: 0.38, sy: 0.28, sz: 0.28, color: 0xbfe8ff });
      cb.add(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 10), { y: 0.27, color: 0xffffff });
      cb.add(new THREE.CylinderGeometry(0.24, 0.24, 0.05, 10), { y: -0.26, color: 0xdfe6f2 });
      this.podMat = Kit.toon({ vertexColors: true, emissive: 0x5fb4ff, emissiveIntensity: 0 }, false);
      this.pods = new THREE.InstancedMesh(cb.build(), this.podMat, N);
      this.pods.castShadow = true; this.pods.frustumCulled = false;
      this.pods.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      hub.add(this.pods);
      this._m = new THREE.Matrix4();
      this.angle = 0.6;

      /* ---- LED light at the hub (colour-cycling at night) ---- */
      this.light = new THREE.PointLight(0x7aa8ff, 0, 15, 1.4);
      this.light.position.set(0, 0, 1.4);
      hub.add(this.light);
      this.hue = 0.6;
    }

    update(dt, t, atm) {
      this.angle += dt * 0.13;                              // one lap every ~48 s
      this.wheel.rotation.z = this.angle;
      const R = this.R, N = this.N, m = this._m;
      for (let i = 0; i < N; i++) {
        const a = this.angle + (i / N) * TAU;
        m.makeTranslation(Math.cos(a) * R, Math.sin(a) * R - 0.0, 0.7);    // pure translation => pods stay upright
        this.pods.setMatrixAt(i, m);
      }
      this.pods.instanceMatrix.needsUpdate = true;

      // slow hue cycle like the real LED wheel; only visible while the lights are on
      const L = atm.lamps;
      this.hue = (t * 0.035) % 1;
      this.wheelMat.emissive.setHSL(this.hue, 0.75, 0.55);
      this.wheelMat.emissiveIntensity = 0.75 * L;
      this.podMat.emissive.setHSL((this.hue + 0.1) % 1, 0.6, 0.62);
      this.podMat.emissiveIntensity = 0.85 * L;
      this.light.color.setHSL(this.hue, 0.8, 0.6);
      this.light.intensity = 1.9 * L;
    }
  }

  /* ============================================================= Tower Bridge */
  class TowerBridge {
    constructor(island) {
      const bd = W.bridge;
      const g = (this.group = new THREE.Group());
      g.name = 'TowerBridge';
      g.position.set(bd.x, 0, bd.z);
      g.rotation.y = bd.ry;                                 // local +x runs along the bridge, +z across it
      island.root.add(g);

      const rand = mulberry32(17);
      // (lighter blue-grey slate than the palace's roofs, so the two landmarks do not merge when they overlap on screen)
      const C = { stone: 0xd2c8b4, stoneL: 0xe6dcc6, stoneD: 0xa89d88, blue: 0x2f6fc2, blueL: 0x5b9bea, white: 0xf3f6fb, slate: 0x5d7db0, gold: 0xe5b53a, road: 0x30343f, deck: 0x3b5f94 };
      const stone = new Kit.GeoBuilder(21), steel = new Kit.GeoBuilder(22);
      const wins = [new Kit.GeoBuilder(1), new Kit.GeoBuilder(2), new Kit.GeoBuilder(3)];
      const TX = 3.25, TW = 1.7, PIER = 0.9, TOP = 6.2, WALK = 4.5, DECK = 1.25, DW = 1.9, ABUT = 7.1;
      this.DECK = DECK; this.TX = TX; this.DW = DW;
      const faces = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
      const cyl = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 8, 1);
      const addWin = (ψ, lx, ly, lz, w, h, d, ox, oz) => {
        const wb = wins[Math.floor(rand() * 3)];
        const c = Math.cos(ψ), s = Math.sin(ψ);
        const x = ox + lx * c + lz * s, z = oz - lx * s + lz * c, hb = Math.max(0.05, h - w / 2);
        wb.add(BOX, { x, y: ly + hb / 2, z, sx: w, sy: hb, sz: d, ry: ψ, color: 0xffffff });
        wb.add(ARCH, { x, y: ly + hb, z, sx: w, sy: w, sz: d, ry: ψ, color: 0xffffff });
      };

      /* ---- the two Gothic towers (built on piers standing in the water) ---- */
      [-1, 1].forEach((sx) => {
        const X = sx * TX;
        stone.add(BOX, { x: X, y: PIER / 2, sx: 2.5, sy: PIER, sz: 2.5, color: C.stoneD });
        stone.add(BOX, { x: X, y: (PIER + TOP) / 2, sx: TW, sy: TOP - PIER, sz: TW, color: C.stone, shade: [PIER, TOP, 0.8] });
        [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach((q) => {
          stone.add(BOX, { x: X + q[0] * (TW / 2 - 0.02), y: (PIER + TOP) / 2, z: q[1] * (TW / 2 - 0.02), sx: 0.26, sy: TOP - PIER, sz: 0.26, color: C.stoneL, shade: [PIER, TOP, 0.85] });
          stone.add(cyl(0.2, 0.22, 1.1, 8), { x: X + q[0] * (TW / 2 - 0.02), y: TOP + 0.35, z: q[1] * (TW / 2 - 0.02), color: C.stoneL });
          stone.add(new THREE.ConeGeometry(0.3, 0.9, 8, 1), { x: X + q[0] * (TW / 2 - 0.02), y: TOP + 1.35, z: q[1] * (TW / 2 - 0.02), color: C.slate });
          stone.add(new THREE.SphereGeometry(0.07, 6, 5), { x: X + q[0] * (TW / 2 - 0.02), y: TOP + 1.85, z: q[1] * (TW / 2 - 0.02), color: C.gold });
        });
        [2.15, 3.55, 5.5].forEach((y) => stone.add(BOX, { x: X, y, sx: TW + 0.1, sy: 0.11, sz: TW + 0.1, color: C.stoneD }));
        steel.add(BOX, { x: X, y: TOP - 0.15, sx: TW + 0.08, sy: 0.24, sz: TW + 0.08, color: C.blue });
        stone.add(Kit.pyramid(TW * 0.95, 1.7), { x: X, y: TOP + 0.1, color: C.slate, shade: [TOP, TOP + 1.8, 0.85] });
        stone.add(new THREE.ConeGeometry(0.07, 0.6, 5, 1), { x: X, y: TOP + 2.1, color: C.gold });
        faces.forEach((ψ) => {
          // gothic windows + the dark road-gate where the deck passes through
          [[-0.38, 2.45, 0.7], [0.38, 2.45, 0.7], [-0.38, 3.65, 0.7], [0.38, 3.65, 0.7]].forEach((w) => addWin(ψ, w[0], w[1], TW / 2 + 0.0, 0.26, w[2], 0.08, X, 0));
          addWin(ψ, 0, 5.0, TW / 2, 0.42, 0.9, 0.08, X, 0);
          const c = Math.cos(ψ), s = Math.sin(ψ);
          stone.add(Kit.gableRoof(1.1, 0.55, 0.3), { x: X + (TW / 2 + 0.05) * s, y: TOP - 0.45, z: (TW / 2 + 0.05) * c, ry: ψ, color: C.stoneL });
        });
        // road gate through each tower on the bridge axis
        [1, -1].forEach((d) => {
          stone.add(BOX, { x: X + d * (TW / 2 + 0.02), y: DECK + 0.7, sx: 0.08, sy: 1.4, sz: 1.1, color: 0x1f2230 });
          stone.add(ARCH, { x: X + d * (TW / 2 + 0.02), y: DECK + 1.4, sx: 1.1, sy: 1.1, sz: 0.1, ry: Math.PI / 2, color: 0x1f2230 });
        });
        // flagpole
        stone.add(cyl(0.02, 0.025, 1.4, 5), { x: X, y: TOP + 2.4, color: 0x777777 });
      });

      /* ---- upper walkway (blue steel truss + glazing) ---- */
      const wl = 2 * (TX - TW / 2);
      steel.add(BOX, { y: WALK, sx: wl, sy: 0.14, sz: 1.35, color: C.blue });
      steel.add(BOX, { y: WALK + 0.95, sx: wl, sy: 0.16, sz: 1.4, color: C.blueL });
      steel.add(BOX, { y: WALK + 1.05, sx: wl, sy: 0.05, sz: 1.5, color: C.white });
      for (let i = 0; i <= 4; i++) {
        const x = -wl / 2 + (i * wl) / 4;
        [-1, 1].forEach((side) => {
          steel.add(BOX, { x, y: WALK + 0.48, z: side * 0.63, sx: 0.1, sy: 0.9, sz: 0.1, color: C.blueL });
          if (i < 4) {
            const x2 = x + wl / 4;
            Kit.strut(steel, x, WALK + 0.05, side * 0.63, x2, WALK + 0.9, side * 0.63, 0.03, C.white, 4);
            Kit.strut(steel, x2, WALK + 0.05, side * 0.63, x, WALK + 0.9, side * 0.63, 0.03, C.white, 4);
          }
        });
      }
      [-1, 1].forEach((side) => {
        wins[0].add(BOX, { y: WALK + 0.5, z: side * 0.6, sx: wl - 0.2, sy: 0.55, sz: 0.05, color: 0xffffff });
      });

      /* ---- suspension chains + hangers + abutment towers + ramps (both outer spans) ---- */
      [-1, 1].forEach((sx) => {
        const x0 = sx * (TX + TW / 2), x1 = sx * ABUT;
        [-1, 1].forEach((side) => {
          const z = side * (DW / 2 - 0.1), y0 = 5.6, y1 = 2.75, sag = 0.9, SEGS = 9;
          let px = x0, py = y0;
          for (let i = 1; i <= SEGS; i++) {
            const t = i / SEGS, cx = x0 + (x1 - x0) * t, cy = y0 + (y1 - y0) * t - sag * 4 * t * (1 - t);
            Kit.strut(steel, px, py, z, cx, cy, z, 0.05, C.blue, 5);
            px = cx; py = cy;
            if (i > 1 && i < SEGS && i % 2 === 0) Kit.strut(steel, cx, cy, z, cx, DECK + 0.3, z, 0.022, C.white, 4);
          }
        });
        // low masonry abutment that anchors the chains (kept small: it is the part of the bridge closest to the camera)
        const AH = 2.8;
        stone.add(BOX, { x: x1, y: AH / 2, sx: 1.1, sy: AH, sz: 1.8, color: C.stone, shade: [0, AH, 0.82] });
        stone.add(BOX, { x: x1, y: AH + 0.09, sx: 1.3, sy: 0.18, sz: 2.0, color: C.stoneD });
        [-1, 1].forEach((dz) => {
          stone.add(cyl(0.15, 0.17, 0.5, 8), { x: x1, y: AH + 0.4, z: dz * 0.78, color: C.stoneL });
          stone.add(new THREE.ConeGeometry(0.2, 0.5, 8, 1), { x: x1, y: AH + 0.9, z: dz * 0.78, color: C.slate });
        });
        stone.add(BOX, { x: x1 - sx * 0.56, y: DECK + 0.62, sx: 0.06, sy: 1.24, sz: 1.0, color: 0x1f2230 });   // road gate through the abutment
        addWin(sx > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 1.75, 0.9, 0.3, 0.7, 0.08, x1, 0);
        // static approach deck (tower -> abutment)
        const len = ABUT - (TX + TW / 2);
        const cxd = sx * (TX + TW / 2 + len / 2);
        steel.add(BOX, { x: cxd, y: DECK, sx: len, sy: 0.26, sz: DW, color: C.deck });
        steel.add(BOX, { x: cxd, y: DECK + 0.15, sx: len, sy: 0.04, sz: DW - 0.5, color: C.road });
        [-1, 1].forEach((side) => {
          steel.add(BOX, { x: cxd, y: DECK + 0.34, z: side * (DW / 2 - 0.04), sx: len, sy: 0.07, sz: 0.06, color: C.white });
          steel.add(BOX, { x: cxd, y: DECK + 0.18, z: side * (DW / 2 - 0.04), sx: len, sy: 0.22, sz: 0.05, color: C.blueL });
        });
      });

      /* ---- bascule leaves (hinged at the tower faces; they lift periodically) ---- */
      this.leaves = [];
      const leafLen = TX - TW / 2;
      [1, -1].forEach((sx) => {
        const lb = new Kit.GeoBuilder(30 + sx);
        const cxl = -sx * leafLen / 2;                       // geometry extends from the hinge towards the centre
        lb.add(BOX, { x: cxl, sx: leafLen, sy: 0.26, sz: DW, color: C.deck });
        lb.add(BOX, { x: cxl, y: 0.15, sx: leafLen, sy: 0.04, sz: DW - 0.5, color: C.road });
        [-1, 1].forEach((side) => {
          lb.add(BOX, { x: cxl, y: 0.34, z: side * (DW / 2 - 0.04), sx: leafLen, sy: 0.07, sz: 0.06, color: C.white });
          lb.add(BOX, { x: cxl, y: 0.18, z: side * (DW / 2 - 0.04), sx: leafLen, sy: 0.22, sz: 0.05, color: C.blueL });
        });
        lb.add(BOX, { x: sx * 0.1, y: -0.4, sx: 0.8, sy: 0.7, sz: DW - 0.2, color: C.blue });      // counterweight
        const pivot = new THREE.Group();
        pivot.position.set(sx * (TX - TW / 2), DECK, 0);
        pivot.add(Kit.mesh(lb.build(), Kit.vcol(), { name: 'Bascule' }));
        g.add(pivot);
        this.leaves.push({ pivot, sx });
      });

      /* ---- final meshes ---- */
      const sGeo = stone.build();
      this.stone = Kit.mesh(sGeo, Kit.vcol(), { name: 'BridgeStone' });
      g.add(this.stone);
      g.add(Kit.outline(sGeo, 0.045));
      this.steelMat = Kit.toon({ vertexColors: true, emissive: 0x2a63ff, emissiveIntensity: 0 });
      this.steel = Kit.mesh(steel.build(), this.steelMat, { name: 'BridgeSteel' });
      g.add(this.steel);
      this.windows = wins.map((wb, i) => {
        const m = Kit.mesh(wb.build(), Kit.night.win[i], { cast: false, receive: false });
        g.add(m); return m;
      });

      /* ---- flags + lights ---- */
      this.flags = [-1, 1].map((sx) => new NS.Flag(0.7, 0.42, g, sx * TX + 0.02, TOP + 2.8, 0));
      this.lights = [-1, 1].map((sx) => {
        const l = new THREE.PointLight(0xfff0d2, 0, 13, 1.5);
        l.position.set(sx * TX, 5.0, 1.8);
        g.add(l);
        return l;
      });
      this.open = 0;
    }

    /** Bascule cycle (26 s): closed 18 s -> lift 3 s -> hold 2 s -> lower 3 s. Smoothstep eased. */
    _openAmount(t) {
      const c = t % 26;
      if (c < 18) return 0;
      if (c < 21) return smoothstep(0, 1, (c - 18) / 3);
      if (c < 23) return 1;
      return 1 - smoothstep(0, 1, (c - 23) / 3);
    }

    update(dt, t, atm) {
      this.open = this._openAmount(t + 9);                  // first lift happens ~9 s after load
      const th = this.open * 0.95;
      for (const l of this.leaves) l.pivot.rotation.z = l.sx > 0 ? -th : th;
      const L = atm.lamps;
      this.steelMat.emissiveIntensity = 0.62 * L;
      for (const l of this.lights) l.intensity = 1.5 * L;
      for (const f of this.flags) f.update(t + 1.3, atm.season.wind);
    }
  }

  /* ================================================================ Skyline */
  class Skyline {
    constructor(island) {
      const g = (this.group = new THREE.Group());
      g.name = 'Skyline';
      island.root.add(g);
      // The Shard: tall hexagonal glass spire
      const s = new Kit.GeoBuilder(41);
      const sp = W.shard;
      s.add(new THREE.ConeGeometry(1.15, 10.8, 6, 1, true), { x: sp.x, y: 5.4, z: sp.z, color: 0xcfe2f4, shade: [0, 10.8, 0.78], ry: 0.3 });
      s.add(new THREE.CylinderGeometry(1.2, 1.3, 0.3, 6), { x: sp.x, y: 0.15, z: sp.z, color: 0x8794a8, ry: 0.3 });
      for (let i = 0; i < 6; i++) {
        const a = 0.3 + (i / 6) * TAU;
        Kit.strut(s, sp.x + Math.sin(a) * 1.17, 0.3, sp.z + Math.cos(a) * 1.17, sp.x + Math.sin(a) * 0.04, 10.8, sp.z + Math.cos(a) * 0.04, 0.03, 0xffffff, 4);
      }
      s.add(new THREE.ConeGeometry(0.1, 1.1, 5, 1), { x: sp.x, y: 11.3, z: sp.z, color: 0xe8eef6 });
      this.shardMat = Kit.toon({ vertexColors: true, emissive: 0xffe2a8, emissiveIntensity: 0, side: THREE.DoubleSide });
      const sg = s.build();
      this.shard = Kit.mesh(sg, this.shardMat, { name: 'Shard' });
      g.add(this.shard);
      // The Gherkin: lathe profile with banded rings
      const gp = W.gherkin, pts = [];
      for (let i = 0; i <= 18; i++) {
        const t = i / 18, y = t * 6.4;
        const r = 1.18 * Math.pow(Math.sin(Math.PI * (0.06 + 0.9 * t)), 0.85) * (t > 0.88 ? 1 - (t - 0.88) * 6.0 : 1);
        pts.push(new THREE.Vector2(Math.max(r, 0.001), y));
      }
      const gb = new Kit.GeoBuilder(42);
      gb.add(new THREE.LatheGeometry(pts, 16), { x: gp.x, z: gp.z, color: 0x7fc4a4, shade: [0, 6.4, 0.78] });
      for (let k = 1; k <= 8; k++) {
        const t = k / 9, y = t * 6.4, r = 1.18 * Math.pow(Math.sin(Math.PI * (0.06 + 0.9 * t)), 0.85) * (t > 0.88 ? 1 - (t - 0.88) * 6.0 : 1);
        const ring = new THREE.TorusGeometry(Math.max(r, 0.05) + 0.01, 0.035, 4, 16); ring.rotateX(Math.PI / 2);
        gb.add(ring, { x: gp.x, y, z: gp.z, color: 0xe8fff4 });
      }
      gb.add(new THREE.SphereGeometry(0.15, 8, 6), { x: gp.x, y: 6.6, z: gp.z, color: 0xd6e8f2 });
      this.gherkinMat = Kit.toon({ vertexColors: true, emissive: 0xfff0b8, emissiveIntensity: 0, side: THREE.DoubleSide });
      this.gherkin = Kit.mesh(gb.build(), this.gherkinMat, { name: 'Gherkin' });
      g.add(this.gherkin);
    }
    update(dt, t, atm) {
      this.shardMat.emissiveIntensity = 0.55 * atm.lamps;
      this.gherkinMat.emissiveIntensity = 0.42 * atm.lamps;
    }
  }

  NS.LondonEye = LondonEye;
  NS.TowerBridge = TowerBridge;
  NS.Skyline = Skyline;
})(typeof window !== 'undefined' ? window : globalThis);
