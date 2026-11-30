/* ==========================================================================
 * town.js — everyday London: terraced houses, red phone boxes, guards,
 *           Victorian lamp posts (with night halos), the embankment road,
 *           and the red double-decker bus + black cab that shuttle along it.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit, W = NS.world;
  const { TAU, mulberry32, Shuttle } = core;

  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const ARCH = Kit.archTop(0.5, 1);

  /** local (lx,lz) -> world offset for a model yawed by ψ. */
  const rot = (ψ, lx, lz) => ({ x: lx * Math.cos(ψ) + lz * Math.sin(ψ), z: -lx * Math.sin(ψ) + lz * Math.cos(ψ) });

  class Town {
    constructor(island, layout) {
      this.layout = layout;
      this.rand = mulberry32(2025);
      const g = (this.group = new THREE.Group());
      g.name = 'Town';
      island.root.add(g);
      this.glow = null;
      this._buildRoad();
      this._buildHouses();
      this._buildPhoneBoxes();
      this._buildGuards();
      this._buildLamps();
      this._buildVehicles();
    }

    /* --------------------------------------------------------------- road */
    _buildRoad() {
      const kerb = NS.buildRibbon(W.road, { extra: 0.55, y: 0.035, tile: 4 });
      const road = NS.buildRibbon(W.road, { extra: 0, y: 0.05, tile: 4 });
      const mk = (c, f) => Kit.toon({ color: c, polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: f });
      this.group.add(Kit.mesh(kerb, mk(0xd5c9ae, -1), { cast: false }), Kit.mesh(road, mk(0x4d515c, -2), { cast: false }));
      // dashed centre line (merged boxes)
      const b = new Kit.GeoBuilder(70), R = W.road, o = {};
      for (let s = 0.8; s < R.length - 0.8; s += 0.9) {
        R.at(s, o);
        b.add(BOX, { x: o.x, y: 0.062, z: o.z, sx: 0.4, sy: 0.012, sz: 0.06, ry: Math.atan2(-o.tz, o.tx), color: 0xf4eecf });
      }
      this.group.add(Kit.mesh(b.build(), Kit.vcol(), { cast: false, receive: true }));
    }

    /* -------------------------------------------------------------- houses */
    _buildHouses() {
      const rand = this.rand, L = this.layout;
      const body = new Kit.GeoBuilder(50);
      const wins = [new Kit.GeoBuilder(51), new Kit.GeoBuilder(52), new Kit.GeoBuilder(53)];
      const walls = [0xc5543a, 0xdcb890, 0xe9d8aa, 0xa4634f, 0xb9c9d8, 0xdb936e];
      const roofs = [0x45506a, 0x4d4756, 0x5c4b49];
      // NOTE: the foreground (z > 8) is deliberately left open: at the default camera elevation anything tall
      // standing there would hide the river, the lake and the bridge behind it.
      const specs = [];
      for (let i = 0; i < 4; i++) specs.push({ x: 12.9 - (i % 2) * 0.3, z: 2.6 + i * 1.78, ψ: -Math.PI / 2, f: i === 1 ? 3 : 2 });   // right-hand terrace (faces the river)
      for (let i = 0; i < 5; i++) specs.push({ x: -11.8 + i * 1.78, z: -10.6 + (i % 2) * 0.35, ψ: 0, f: i === 2 ? 3 : 2 });          // back-left row: distant city behind the Eye
      for (let i = 0; i < 4; i++) specs.push({ x: 7.6 + i * 1.78, z: -9.7 - (i % 2) * 0.4, ψ: 0, f: i === 1 ? 3 : 2 });             // back-right row: behind the palace
      const ok = specs.filter((s) => L.free(s.x, s.z, 0.85));
      ok.forEach((s) => L.circle(s.x, s.z, 0.95, 'house'));
      this.houses = ok.length;
      ok.forEach((s, idx) => {
        const w = 1.62, d = 1.45, FH = 1.05, h = 0.3 + s.f * FH;
        const ψ = s.ψ, wall = rand.pick(walls), roof = rand.pick(roofs);
        const P = (lx, lz) => { const r = rot(ψ, lx, lz); return { x: s.x + r.x, z: s.z + r.z }; };
        body.add(BOX, { x: s.x, y: 0.15, z: s.z, sx: w + 0.08, sy: 0.3, sz: d + 0.08, ry: ψ, color: 0x8a8478 });
        body.add(BOX, { x: s.x, y: 0.3 + (s.f * FH) / 2, z: s.z, sx: w, sy: s.f * FH, sz: d, ry: ψ, color: wall, vary: 0.05, shade: [0.3, h, 0.86] });
        for (let k = 1; k < s.f; k++) body.add(BOX, { x: s.x, y: 0.3 + k * FH, z: s.z, sx: w + 0.05, sy: 0.07, sz: d + 0.05, ry: ψ, color: 0xf2ead2 });
        body.add(Kit.gableRoof(d + 0.38, 0.85, w + 0.12), { x: s.x, y: h, z: s.z, ry: ψ + Math.PI / 2, color: roof });
        const ch = P(w * 0.3 * (idx % 2 ? 1 : -1), 0.0);
        body.add(BOX, { x: ch.x, y: h + 0.55, z: ch.z, sx: 0.26, sy: 0.75, sz: 0.26, ry: ψ, color: 0x8a4b3a });
        body.add(BOX, { x: ch.x, y: h + 0.95, z: ch.z, sx: 0.34, sy: 0.08, sz: 0.34, ry: ψ, color: 0xb0a090 });
        // door
        const dr = P(0, d / 2 + 0.01);
        body.add(BOX, { x: dr.x, y: 0.3 + 0.38, z: dr.z, sx: 0.46, sy: 0.8, sz: 0.04, ry: ψ, color: 0xf4efe0 });
        body.add(BOX, { x: dr.x, y: 0.3 + 0.36, z: dr.z, sx: 0.34, sy: 0.72, sz: 0.06, ry: ψ, color: 0x5e2a2a });
        // windows
        for (let k = 0; k < s.f; k++) {
          const xs = k === 0 ? [-0.52, 0.52] : [-0.52, 0, 0.52];
          xs.forEach((lx) => {
            const p = P(lx, d / 2 + 0.01), y = 0.3 + k * FH + 0.55;
            body.add(BOX, { x: p.x, y, z: p.z, sx: 0.34, sy: 0.5, sz: 0.04, ry: ψ, color: 0xf4efe0 });
            const wb = wins[Math.floor(rand() * 3)];
            const p2 = P(lx, d / 2 + 0.035);
            wb.add(BOX, { x: p2.x, y, z: p2.z, sx: 0.25, sy: 0.4, sz: 0.04, ry: ψ, color: 0xffffff });
          });
        }
        // side windows
        [-1, 1].forEach((sd) => {
          const p = P(sd * (w / 2 + 0.01), 0), wb = wins[Math.floor(rand() * 3)];
          wb.add(BOX, { x: p.x, y: 0.3 + FH * 0.6, z: p.z, sx: 0.04, sy: 0.4, sz: 0.25, ry: ψ, color: 0xffffff });
        });
      });
      const geo = body.build();
      const m = Kit.mesh(geo, Kit.vcol(), { name: 'Houses' });
      this.group.add(m);
      this.group.add(Kit.outline(geo, 0.04));
      wins.forEach((wb, i) => { if (!wb.empty) this.group.add(Kit.mesh(wb.build(), Kit.night.win[i], { cast: false, receive: false })); });
    }

    /* --------------------------------------------------------- phone boxes */
    _buildPhoneBoxes() {
      const b = new Kit.GeoBuilder(71), gl = new Kit.GeoBuilder(72);
      const spots = [[-3.5, 1.1, 0.3], [3.9, 0.9, -0.4], [-6.8, 0.4, 0.1]];
      spots.forEach((p) => {
        const ψ = p[2], x = p[0], z = p[1];
        this.layout.circle(x, z, 0.55, 'prop');
        b.add(BOX, { x, y: 0.56, z, sx: 0.46, sy: 1.12, sz: 0.46, ry: ψ, color: 0xd7262c, shade: [0, 1.1, 0.85] });
        b.add(ARCH, { x, y: 1.12, z, sx: 0.46, sy: 0.46, sz: 0.48, ry: ψ, color: 0xd7262c });
        b.add(BOX, { x, y: 1.2, z, sx: 0.5, sy: 0.07, sz: 0.5, ry: ψ, color: 0xe8434a });
        [[0, 0.235], [0, -0.235]].forEach((q) => {
          const r = rot(ψ, q[0], q[1]);
          gl.add(BOX, { x: x + r.x, y: 0.62, z: z + r.z, sx: 0.3, sy: 0.64, sz: 0.02, ry: ψ, color: 0xffffff });
        });
        [[0.235, 0], [-0.235, 0]].forEach((q) => {
          const r = rot(ψ, q[0], q[1]);
          gl.add(BOX, { x: x + r.x, y: 0.62, z: z + r.z, sx: 0.02, sy: 0.64, sz: 0.3, ry: ψ, color: 0xffffff });
        });
      });
      this.group.add(Kit.mesh(b.build(), Kit.vcol(), { name: 'PhoneBoxes' }));
      this.group.add(Kit.mesh(gl.build(), Kit.night.lamp, { cast: false, receive: false }));
    }

    /* --------------------------------------------------------------- guards */
    _buildGuards() {
      const b = new Kit.GeoBuilder(73);
      const cyl = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 8, 1);
      [[-1.1, 1.55], [1.1, 1.55]].forEach((p) => {
        const x = p[0], z = p[1];
        this.layout.circle(x, z, 0.6, 'prop');
        b.add(cyl(0.05, 0.055, 0.34), { x: x - 0.06, y: 0.17, z, color: 0x232a45 });
        b.add(cyl(0.05, 0.055, 0.34), { x: x + 0.06, y: 0.17, z, color: 0x232a45 });
        b.add(cyl(0.11, 0.125, 0.36), { x, y: 0.5, z, color: 0xd5202a });
        b.add(BOX, { x, y: 0.42, z, sx: 0.26, sy: 0.04, sz: 0.26, color: 0x3a2a1a });
        b.add(new THREE.SphereGeometry(0.085, 8, 6), { x, y: 0.76, z, color: 0xf0c9a6 });
        b.add(cyl(0.1, 0.095, 0.2, 8), { x, y: 0.92, z, color: 0x17141a });
        b.add(new THREE.SphereGeometry(0.1, 8, 6), { x, y: 1.02, z, sy: 0.9, color: 0x17141a });
        Kit.strut(b, x + 0.14, 0.2, z + 0.05, x + 0.14, 0.9, z + 0.05, 0.015, 0x2b2b2b, 4);
      });
      this.group.add(Kit.mesh(b.build(), Kit.vcol(), { name: 'Guards' }));
    }

    /* ---------------------------------------------------------------- lamps */
    _buildLamps() {
      const L = this.layout, R = W.road, river = W.river;
      const pts = [], o = {};
      // along the embankment road (back side), then along the river's left bank
      for (let s = 1.6; s < R.length - 0.8; s += 3.1) {
        R.at(s, o);
        const hw = o.w * 0.5 + 0.55;
        const a = { x: o.x - o.tz * hw, z: o.z + o.tx * hw }, bb = { x: o.x + o.tz * hw, z: o.z - o.tx * hw };
        pts.push(a.z < bb.z ? a : bb);
      }
      for (let s = 3.0; s < river.length - 6; s += 3.4) {
        river.at(s, o);
        const hw = o.w * 0.5 + 1.0;
        pts.push({ x: o.x - o.tz * hw, z: o.z + o.tx * hw }, { x: o.x + o.tz * hw, z: o.z - o.tx * hw });
      }
      [[-2.8, 1.2], [2.8, 1.0], [-3.0, -3.3]].forEach((p) => pts.push({ x: p[0], z: p[1] }));            // plaza corners
      const post = new Kit.GeoBuilder(74), bulbs = new Kit.GeoBuilder(75);
      const placed = [];
      const cyl = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 8, 1);
      pts.forEach((p) => {
        if (!L.free(p.x, p.z, 0.16, ['road', 'river', 'bridge'])) return;
        if (Math.hypot(p.x - W.bridge.x, p.z - W.bridge.z) < 3.2) return;
        if (placed.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1.6)) return;
        placed.push(p);
        post.add(cyl(0.12, 0.15, 0.32, 8), { x: p.x, y: 0.16, z: p.z, color: 0x23382e });
        post.add(cyl(0.035, 0.055, 1.75, 8), { x: p.x, y: 1.15, z: p.z, color: 0x2f5a46 });
        post.add(cyl(0.07, 0.05, 0.1, 8), { x: p.x, y: 1.98, z: p.z, color: 0x23382e });
        bulbs.add(BOX, { x: p.x, y: 2.2, z: p.z, sx: 0.2, sy: 0.32, sz: 0.2, color: 0xffffff });
        post.add(Kit.pyramid(0.34, 0.24), { x: p.x, y: 2.36, z: p.z, color: 0x23382e });
        post.add(new THREE.SphereGeometry(0.04, 6, 5), { x: p.x, y: 2.62, z: p.z, color: 0xe5b53a });
      });
      this.lampCount = placed.length;
      this.group.add(Kit.mesh(post.build(), Kit.vcol(), { name: 'LampPosts' }));
      this.group.add(Kit.mesh(bulbs.build(), Kit.night.lamp, { cast: false, receive: false, name: 'LampBulbs' }));
      // additive halos – ONE draw call for every lamp
      const arr = new Float32Array(placed.length * 3);
      placed.forEach((p, i) => { arr[i * 3] = p.x; arr[i * 3 + 1] = 2.2; arr[i * 3 + 2] = p.z; });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      this.glowMat = new THREE.PointsMaterial({ map: Kit.tex.glow(), color: 0xffcf80, size: 1.7, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
      this.glow = new THREE.Points(geo, this.glowMat);
      this.glow.frustumCulled = false;
      this.group.add(this.glow);
    }

    /* ------------------------------------------------------------- vehicles */
    _buildVehicles() {
      const car = (kind) => {
        const b = new Kit.GeoBuilder(kind === 'bus' ? 80 : 81), gl = new Kit.GeoBuilder(82), hl = new Kit.GeoBuilder(83);
        const wheel = new THREE.CylinderGeometry(1, 1, 1, 10, 1); wheel.rotateX(Math.PI / 2);
        if (kind === 'bus') {
          [[-0.62, 0.2], [0.62, 0.2]].forEach((w) => [-1, 1].forEach((s) => b.add(wheel, { x: w[0], y: w[1], z: s * 0.37, sx: 0.19, sy: 0.19, sz: 0.1, color: 0x1c1c22 })));
          b.add(BOX, { y: 0.5, sx: 1.95, sy: 0.5, sz: 0.8, color: 0xd4242b, shade: [0.25, 0.75, 0.85] });
          b.add(BOX, { y: 0.78, sx: 1.97, sy: 0.06, sz: 0.82, color: 0xf2e8d0 });
          b.add(BOX, { y: 1.04, sx: 1.85, sy: 0.46, sz: 0.78, color: 0xd4242b });
          b.add(BOX, { y: 1.3, sx: 1.87, sy: 0.05, sz: 0.8, color: 0xe5484d });
          [-1, 1].forEach((s) => {
            for (let i = 0; i < 4; i++) gl.add(BOX, { x: -0.7 + i * 0.45, y: 0.55, z: s * 0.402, sx: 0.32, sy: 0.22, sz: 0.02, color: 0xffffff });
            for (let i = 0; i < 5; i++) gl.add(BOX, { x: -0.76 + i * 0.38, y: 1.05, z: s * 0.392, sx: 0.28, sy: 0.24, sz: 0.02, color: 0xffffff });
          });
          gl.add(BOX, { x: 0.98, y: 0.62, sx: 0.02, sy: 0.26, sz: 0.62, color: 0xffffff });
          gl.add(BOX, { x: 0.93, y: 1.05, sx: 0.02, sy: 0.26, sz: 0.62, color: 0xffffff });
          [-1, 1].forEach((s) => hl.add(BOX, { x: 0.985, y: 0.36, z: s * 0.28, sx: 0.04, sy: 0.1, sz: 0.14, color: 0xffffff }));
          b.add(BOX, { x: 0.94, y: 1.27, sx: 0.02, sy: 0.08, sz: 0.4, color: 0xf2e8d0 });
        } else {
          [[-0.34, 0.12], [0.36, 0.12]].forEach((w) => [-1, 1].forEach((s) => b.add(wheel, { x: w[0], y: w[1], z: s * 0.28, sx: 0.12, sy: 0.12, sz: 0.08, color: 0x1c1c22 })));
          b.add(BOX, { y: 0.32, sx: 1.1, sy: 0.3, sz: 0.58, color: 0x1b1b21 });
          b.add(BOX, { x: -0.05, y: 0.6, sx: 0.64, sy: 0.3, sz: 0.54, color: 0x24242c });
          [-1, 1].forEach((s) => gl.add(BOX, { x: -0.05, y: 0.62, z: s * 0.272, sx: 0.5, sy: 0.18, sz: 0.02, color: 0xffffff }));
          gl.add(BOX, { x: 0.27, y: 0.62, sx: 0.02, sy: 0.18, sz: 0.44, color: 0xffffff });
          gl.add(BOX, { x: -0.05, y: 0.82, sx: 0.16, sy: 0.07, sz: 0.2, color: 0xffffff });                 // TAXI light
          [-1, 1].forEach((s) => hl.add(BOX, { x: 0.555, y: 0.32, z: s * 0.2, sx: 0.03, sy: 0.08, sz: 0.1, color: 0xffffff }));
        }
        const grp = new THREE.Group();
        grp.add(Kit.mesh(b.build(), Kit.vcol(), { name: kind }));
        grp.add(Kit.mesh(gl.build(), Kit.night.win[1], { cast: false, receive: false }));
        grp.add(Kit.mesh(hl.build(), Kit.night.headlight, { cast: false, receive: false }));
        this.group.add(grp);
        return grp;
      };
      this.bus = car('bus');
      this.taxi = car('taxi');
      const R = W.road;
      this.busPath = new Shuttle(R, 1.5, R.length - 1.5, 1.25, 2.2, 1.8);
      this.taxiPath = new Shuttle(R, 1.5, R.length - 1.5, 1.7, 1.6, 1.4);
      this.taxiPath.s = R.length - 4.5; this.taxiPath.dir = -1;
    }

    update(dt, t, atm) {
      const place = (obj, p, k) => {
        p.update(dt);
        obj.position.set(p.x, 0.03 + (p.moving ? Math.sin(t * 14 + k) * 0.006 : 0), p.z);
        obj.rotation.y = p.heading;
        // London drives on the LEFT: with forward = +x and up = +y, local +z is the vehicle's right-hand side
        obj.translateZ(-0.38);
      };
      place(this.bus, this.busPath, 0);
      place(this.taxi, this.taxiPath, 3);
      if (this.glowMat) this.glowMat.opacity = 0.95 * atm.lamps;
    }
  }

  NS.Town = Town;
})(typeof window !== 'undefined' ? window : globalThis);
