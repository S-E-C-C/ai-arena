/* ==========================================================================
 * City.js — the rest of cartoon London around Big Ben:
 *   Houses of Parliament (+ Victoria Tower with a waving Union flag),
 *   St Paul's Cathedral, The Shard, The Gherkin, a row of pastel terraced
 *   houses, instanced trees that change with the seasons, street lamps,
 *   red phone boxes and spring flower beds.
 * Repeated objects are InstancedMesh (one draw call per part type).
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util, L = LND.LAYOUT;
  const DEG = Math.PI / 180, Y = new THREE.Vector3(0, 1, 0);

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qr = new THREE.Quaternion();
  const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
  const WHITE = new THREE.Color(0xf4f8fc);
  /** Quantise 0..1 to 8 bits (used to detect visible colour changes). */
  const q8 = (v) => Math.round(U.clamp(v, 0, 1) * 255);

  function inst(geo, mat, count, cast) {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(count, 1));
    im.count = count;
    im.frustumCulled = false; // instances are spread over the whole island
    im.castShadow = !!cast;
    im.receiveShadow = mat !== U.OUTLINE;
    return im;
  }

  class City {
    constructor(island) {
      this.island = island;
      this.group = new THREE.Group();
      this.group.name = 'City';
      this.footprints = []; // {x,z,r} circles that keep trees off buildings
      this.time = 0;
      this._seasonKey = -1;
      // windows light up in two waves at dusk (A first, B a little later)
      const win = (e) => new THREE.MeshToonMaterial({ color: 0x3b3654, emissive: e, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.winA = win(0xffb44a);
      this.winB = win(0xffd27a);
      this.winDark = U.toon(0x474c60);
      this.roofMats = []; // [material, baseColor] pairs that whiten with snow
      this._buildParliament();
      this._buildStPauls();
      this._buildShard();
      this._buildGherkin();
      this._buildHouses();
      this._buildPhoneBoxes();
      this._buildLamps();
      this._buildTrees();
      this._buildFlowers();
    }

    gy(x, z) {
      return this.island.getHeight(x, z);
    }
    snowRoof(hex) {
      const m = U.toon(hex, { unique: true });
      this.roofMats.push([m, new THREE.Color(hex)]);
      return m;
    }

    /* ---------------------------------------------------- Parliament */
    _buildParliament() {
      const g = new THREE.Group();
      const sand = U.toon(0xdcc189), sandL = U.toon(0xe8d3a0), sandD = U.toon(0xc2a46e), gold = U.toon(0xf2c24e, { emissive: 0x3a2600 });
      const roof = this.snowRoof(0x4d6373);
      const x0 = -8.0, x1 = -1.25, cx = (x0 + x1) / 2, len = x1 - x0, z = 0.35;
      g.add(U.box(len, 1.5, 1.5, sand, cx, 0.75, z, { outline: 0.05 }));
      g.add(U.box(len - 0.6, 0.55, 1.0, sandL, cx, 1.775, z, { outline: 0.04 }));
      g.add(U.mesh(U.geoPrism(1.0, 0.45, len - 0.6), roof, cx, 2.05, z, { ry: Math.PI / 2, outline: 0.04 }));
      for (let x = x0 + 0.25; x < x1 - 0.1; x += 0.56) {
        for (const ez of [z + 0.7, z - 0.7]) g.add(U.mesh(U.geoCone(0.07, 0.5, 4), sandD, x, 1.75, ez));
      }
      let k = 0;
      for (let x = x0 + 0.4; x < x1 - 0.2; x += 0.42) {
        for (const wy of [0.55, 1.1]) g.add(U.box(0.14, 0.32, 0.04, k++ % 3 ? this.winA : this.winB, x, wy, z + 0.76, { cast: false }));
      }
      // Central Lobby spire
      g.add(U.cyl(0.42, 0.42, 1.1, 8, sandL, cx, 2.55, z, { outline: 0.04 }));
      g.add(U.mesh(U.geoCone(0.42, 1.5, 8), roof, cx, 3.85, z, { outline: 0.04 }));
      g.add(U.mesh(U.geoCone(0.04, 0.4, 6), gold, cx, 4.8, z));
      // Victoria Tower
      const vx = -8.35;
      g.add(U.box(1.6, 4.4, 1.6, sandL, vx, 2.2, z, { outline: 0.05 }));
      for (const o of [-0.45, 0, 0.45]) {
        g.add(U.box(0.1, 4.2, 0.1, sandD, vx + o, 2.2, z + 0.82));
        g.add(U.box(0.1, 4.2, 0.1, sandD, vx + 0.82, 2.2, z + o));
      }
      for (const wy of [1.4, 2.4, 3.4]) {
        for (const o of [-0.22, 0.22]) {
          g.add(U.box(0.14, 0.5, 0.04, this.winB, vx + o, wy, z + 0.82, { cast: false }));
          g.add(U.box(0.04, 0.5, 0.14, this.winA, vx + 0.82, wy, z + o, { cast: false }));
        }
      }
      g.add(U.box(1.74, 0.16, 1.74, sandD, vx, 4.45, z, { outline: 0.04 }));
      for (const tx of [-0.75, 0.75]) {
        for (const tz of [-0.75, 0.75]) {
          g.add(U.box(0.24, 0.9, 0.24, sandL, vx + tx, 4.75, z + tz, { outline: 0.03 }));
          g.add(U.mesh(U.geoCone(0.15, 0.4, 4), gold, vx + tx, 5.4, z + tz));
        }
      }
      g.add(U.cyl(0.025, 0.025, 1.2, 5, U.toon(0xeeeeee), vx, 5.1, z));
      this.group.add(U.mergeStatic(g));

      // Union flag, gently waving (vertex animation on a small plane)
      const flagTex = U.canvasTexture(120, 60, (c, w, h) => {
        c.fillStyle = '#1d3b8b';
        c.fillRect(0, 0, w, h);
        c.lineWidth = 12;
        c.strokeStyle = '#fff';
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(w, h);
        c.moveTo(w, 0);
        c.lineTo(0, h);
        c.stroke();
        c.lineWidth = 4;
        c.strokeStyle = '#d0213a';
        c.stroke();
        c.fillStyle = '#fff';
        c.fillRect(w / 2 - 10, 0, 20, h);
        c.fillRect(0, h / 2 - 10, w, 20);
        c.fillStyle = '#d0213a';
        c.fillRect(w / 2 - 6, 0, 12, h);
        c.fillRect(0, h / 2 - 6, w, 12);
      });
      const fg = new THREE.PlaneGeometry(0.75, 0.42, 10, 4).translate(0.375, 0, 0);
      this.flagBase = Float32Array.from(fg.attributes.position.array);
      this.flag = new THREE.Mesh(fg, U.toon(0xffffff, { map: flagTex, side: THREE.DoubleSide }));
      this.flag.position.set(vx + 0.03, 5.45, z);
      this.flag.castShadow = true;
      this.group.add(this.flag);

      for (let x = x0; x <= x1; x += 0.9) this.footprints.push({ x, z, r: 1.0 });
      this.footprints.push({ x: vx, z, r: 1.3 });
    }

    /* ---------------------------------------------------- St Paul's */
    _buildStPauls() {
      const x = -12.0, z = -3.2;
      const g = new THREE.Group();
      g.position.set(x, this.gy(x, z), z);
      const stone = U.toon(0xf1e9d8), stoneD = U.toon(0xd8ccb3), gold = U.toon(0xf2c24e, { emissive: 0x3a2600 });
      const lead = this.snowRoof(0x93aaa6);
      g.add(U.box(3.0, 0.5, 1.8, stoneD, 0, -0.05, 0, { outline: 0.04 }));
      g.add(U.box(2.7, 1.0, 1.3, stone, 0, 0.7, 0, { outline: 0.045 }));
      g.add(U.box(1.0, 1.0, 2.3, stone, 0.1, 0.7, 0, { outline: 0.045 }));
      g.add(U.mesh(U.geoPrism(1.3, 0.35, 2.7), lead, 0, 1.2, 0, { ry: Math.PI / 2 }));
      // west front: portico columns, pediment, twin towers
      for (let i = 0; i < 6; i++) g.add(U.cyl(0.05, 0.05, 0.85, 6, stone, 1.55, 0.62, -0.45 + i * 0.18));
      g.add(U.box(0.35, 0.14, 1.2, stoneD, 1.55, 1.1, 0));
      g.add(U.mesh(U.geoPrism(1.2, 0.3, 0.35), stone, 1.55, 1.17, 0, { outline: 0.03 }));
      for (const tz of [-0.55, 0.55]) {
        g.add(U.box(0.42, 1.7, 0.42, stone, 1.2, 1.05, tz, { outline: 0.035 }));
        g.add(U.mesh(U.geoSphere(0.2, 10, 6), lead, 1.2, 1.95, tz));
        g.add(U.mesh(U.geoSphere(0.05, 6, 4), gold, 1.2, 2.2, tz));
      }
      // drum, colonnade, dome and lantern
      g.add(U.cyl(0.72, 0.76, 0.6, 20, stone, 0, 1.5, 0, { outline: 0.04 }));
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        g.add(U.cyl(0.035, 0.035, 0.5, 5, stoneD, Math.cos(a) * 0.8, 1.45, Math.sin(a) * 0.8, { cast: false }));
      }
      g.add(U.cyl(0.84, 0.84, 0.06, 20, stoneD, 0, 1.73, 0));
      g.add(U.mesh(new THREE.SphereGeometry(0.74, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), lead, 0, 1.78, 0, { outline: 0.045 }));
      g.add(U.cyl(0.11, 0.13, 0.34, 8, stone, 0, 2.65, 0, { outline: 0.03 }));
      g.add(U.mesh(U.geoCone(0.13, 0.25, 8), lead, 0, 2.94, 0));
      g.add(U.mesh(U.geoSphere(0.06, 8, 6), gold, 0, 3.12, 0));
      this.group.add(U.mergeStatic(g));
      this.footprints.push({ x, z, r: 2.0 });
    }

    /* ---------------------------------------------------- The Shard */
    _buildShard() {
      const x = 11.6, z = -2.6, y = this.gy(x, z);
      const glass = U.canvasTexture(64, 256, (c, w, h) => {
        const grd = c.createLinearGradient(0, 0, 0, h);
        grd.addColorStop(0, '#e6f4ff');
        grd.addColorStop(1, '#9ec3dc');
        c.fillStyle = grd;
        c.fillRect(0, 0, w, h);
        c.fillStyle = 'rgba(255,255,255,0.35)';
        for (let i = 0; i < h; i += 8) c.fillRect(0, i, w, 2);
      });
      const lights = U.canvasTexture(64, 256, (c, w, h) => {
        c.fillStyle = '#000';
        c.fillRect(0, 0, w, h);
        const r = U.rng(5);
        c.fillStyle = '#fff';
        for (let i = 0; i < 160; i++) c.fillRect(Math.floor(r() * 16) * 4, Math.floor(r() * 32) * 8 + 3, 3, 3);
      });
      this.shardMat = new THREE.MeshToonMaterial({ color: 0xffffff, map: glass, emissive: 0xffe2a8, emissiveMap: lights, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.add(U.box(2.3, 0.4, 2.3, U.toon(0xb7bec9), 0, 0, 0, { outline: 0.04 }));
      g.add(U.mesh(new THREE.CylinderGeometry(0.16, 1.15, 5.8, 4, 1), this.shardMat, 0, 3.1, 0, { ry: Math.PI / 4, outline: 0.05 }));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.3;
        g.add(U.mesh(U.geoCone(0.07, 0.9 + i * 0.12, 4), this.shardMat, Math.cos(a) * 0.09, 6.3 + i * 0.06, Math.sin(a) * 0.09, { rz: (i - 1.5) * 0.06 }));
      }
      this.group.add(U.mergeStatic(g));
      this.footprints.push({ x, z, r: 1.6 });
    }

    /* ---------------------------------------------------- The Gherkin */
    _buildGherkin() {
      const x = 10.2, z = -7.9, y = this.gy(x, z);
      const tex = U.canvasTexture(256, 256, (c, w, h) => {
        c.fillStyle = '#62aabd';
        c.fillRect(0, 0, w, h);
        c.lineWidth = 10;
        c.strokeStyle = '#2f6b82'; // dark spiral bands
        for (let i = -4; i < 8; i++) {
          c.beginPath();
          c.moveTo(i * 42, h);
          c.lineTo(i * 42 + 128, 0);
          c.stroke();
        }
        c.lineWidth = 1.5;
        c.strokeStyle = 'rgba(20,50,70,0.55)'; // diamond lattice
        for (let i = -16; i < 32; i++) {
          c.beginPath();
          c.moveTo(i * 16, h);
          c.lineTo(i * 16 + h, 0);
          c.moveTo(i * 16, 0);
          c.lineTo(i * 16 + h, h);
          c.stroke();
        }
      });
      tex.wrapS = THREE.RepeatWrapping;
      this.gherkinMat = new THREE.MeshToonMaterial({ color: 0xffffff, map: tex, emissive: 0x9fe8ff, emissiveMap: tex, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      const prof = [[0, 0], [0.72, 0], [0.86, 0.5], [0.97, 1.3], [0.98, 2.1], [0.88, 2.9], [0.66, 3.6], [0.36, 4.1], [0.1, 4.35], [0, 4.4]];
      const geo = new THREE.LatheGeometry(prof.map(([r, h]) => new THREE.Vector2(r, h)), 28);
      const g = new THREE.Group();
      g.position.set(x, y - 0.15, z);
      g.add(U.cyl(1.0, 1.05, 0.3, 20, U.toon(0xb7bec9), 0, 0.1, 0, { outline: 0.04 }));
      g.add(U.mesh(geo, this.gherkinMat, 0, 0.2, 0, { outline: 0.05 }));
      this.group.add(U.mergeStatic(g));
      this.footprints.push({ x, z, r: 1.3 });
    }

    /* --------------------------------------- pastel terraced houses */
    _buildHouses() {
      const rng = U.rng(77), R = 13.35, a0 = -138 * DEG, a1 = -62 * DEG, n = 17, step = (a1 - a0) / n;
      const pastel = [0xf6b8c8, 0xa8e2cf, 0xa9c8ff, 0xffe29a, 0xd3b8e0, 0xffc9a3, 0xff9fa8, 0xb9e88f, 0xfff1d6];
      const roofCols = [0x5b5f6e, 0x6b5a5a, 0xb4574a, 0x56627a];
      const doorCols = [0x24346f, 0xb3202a, 0x1f6b4a, 0x2a2a2a, 0xe0a92e];
      const unit = U.geoBox(1, 1, 1), prism = U.geoPrism(1, 1, 1);
      const body = inst(unit, U.toon(0xffffff), n, true), bodyOL = inst(unit, U.OUTLINE, n);
      const roof = inst(prism, U.toon(0xffffff), n, true), roofOL = inst(prism, U.OUTLINE, n);
      const door = inst(unit, U.toon(0xffffff), n), chim = inst(unit, U.toon(0x9a6250), n, true);
      const wins = [[], [], []]; // lit-early, lit-late, dark
      this.roofInst = roof;
      this.roofBase = [];
      _qr.setFromAxisAngle(Y, Math.PI / 2); // roof ridge parallel to the street
      const put = (im, i, x, y, z, q, lx, ly, lz, sx, sy, sz, extra) => {
        _p.set(lx, ly, lz).applyQuaternion(q).add(_v.set(x, y, z));
        _q2.copy(q);
        if (extra) _q2.multiply(extra);
        _m.compose(_p, _q2, _s.set(sx, sy, sz));
        im.setMatrixAt(i, _m);
      };
      for (let i = 0; i < n; i++) {
        const a = a0 + (i + 0.5) * step;
        const x = Math.cos(a) * R, z = Math.sin(a) * R, y = this.gy(x, z);
        _q.setFromAxisAngle(Y, Math.atan2(-Math.cos(a), -Math.sin(a))); // front faces the island centre
        const h = 1.25 + Math.floor(rng() * 4) * 0.2, w = 0.95, d = 1.0;
        put(body, i, x, y, z, _q, 0, (h - 0.4) / 2, 0, w, h + 0.4, d);
        put(bodyOL, i, x, y, z, _q, 0, (h - 0.4) / 2, 0, w + 0.08, h + 0.48, d + 0.08);
        put(roof, i, x, y, z, _q, 0, h, 0, d + 0.1, 0.5, w + 0.04, _qr);
        put(roofOL, i, x, y, z, _q, 0, h - 0.03, 0, d + 0.18, 0.6, w + 0.1, _qr);
        put(door, i, x, y, z, _q, 0, 0.22, d / 2 + 0.01, 0.22, 0.44, 0.04);
        put(chim, i, x, y, z, _q, 0.3, h + 0.4, 0.1, 0.14, 0.45, 0.14);
        body.setColorAt(i, _c.set(pastel[i % pastel.length]));
        door.setColorAt(i, _c.set(doorCols[Math.floor(rng() * doorCols.length)]));
        const rc = new THREE.Color(roofCols[Math.floor(rng() * roofCols.length)]);
        this.roofBase.push(rc);
        roof.setColorAt(i, rc);
        for (const ly of [h * 0.36, h * 0.74]) {
          for (const lx of [-0.24, 0.24]) {
            const roll = rng(), bucket = roll < 0.45 ? 0 : roll < 0.8 ? 1 : 2;
            wins[bucket].push([x, y, z, _q.clone(), lx, ly]);
          }
        }
        this.footprints.push({ x, z, r: 0.8 });
      }
      [this.winA, this.winB, this.winDark].forEach((mat, b) => {
        const im = inst(unit, mat, wins[b].length);
        wins[b].forEach((wd, i) => put(im, i, wd[0], wd[1], wd[2], wd[3], wd[4], wd[5], 0.515, 0.2, 0.26, 0.04));
        this.group.add(im);
      });
      this.group.add(body, bodyOL, roof, roofOL, door, chim);
    }

    /* ---------------------------------------------- red phone boxes */
    _buildPhoneBoxes() {
      const g = new THREE.Group();
      const red = U.toon(0xd62a2a), glass = U.toon(0xd8ecf5), dark = U.toon(0x2b2b33);
      this.signMat = new THREE.MeshToonMaterial({ color: 0xf6f2e6, emissive: 0xfff2c0, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      for (const [x, z, ry] of [[2.85, -0.75, -1.2], [2.95, -0.1, -1.6], [-3.4, 8.3, 0.3]]) {
        const b = new THREE.Group();
        b.position.set(x, this.gy(x, z), z);
        b.rotation.y = ry;
        b.add(U.box(0.36, 0.82, 0.36, red, 0, 0.41, 0, { outline: 0.03 }));
        for (let f = 0; f < 4; f++) {
          const a = (f * Math.PI) / 2;
          b.add(U.box(0.22, 0.4, 0.02, glass, Math.sin(a) * 0.185, 0.45, Math.cos(a) * 0.185, { ry: a, cast: false }));
          b.add(U.box(0.26, 0.06, 0.02, this.signMat, Math.sin(a) * 0.185, 0.74, Math.cos(a) * 0.185, { ry: a, cast: false }));
        }
        b.add(U.box(0.42, 0.06, 0.42, red, 0, 0.85, 0, { outline: 0.025 }));
        b.add(U.mesh(U.geoCyl(0.15, 0.2, 0.1, 4), red, 0, 0.92, 0, { ry: Math.PI / 4 }));
        b.add(U.box(0.38, 0.03, 0.38, dark, 0, 0.015, 0));
        g.add(b);
        this.footprints.push({ x, z, r: 0.45 });
      }
      this.group.add(U.mergeStatic(g));
    }

    /* -------------------------------------------------- street lamps */
    _buildLamps() {
      const rv = L.river, pts = [];
      const ok = (x, z) => {
        if (Math.hypot(x, z) > L.R - 1.0) return false;
        if (Math.abs(x - L.bridge.x) < 1.1) return false;
        if (Math.hypot(x, z) < L.plaza.r + 0.25) return false;
        for (const f of this.footprints) if (Math.hypot(x - f.x, z - f.z) < f.r * 0.8) return false;
        return true;
      };
      for (let x = -10.5; x <= 13.5; x += 1.7) {
        const zn = LND.riverZ(x) - rv.halfW - 0.85;
        if (ok(x, zn)) pts.push([x, zn]);
        const xs = x + 0.85, zs = LND.riverZ(xs) + rv.halfW + 0.85;
        if (ok(xs, zs)) pts.push([xs, zs]);
      }
      for (let i = 0; i < 4; i++) {
        const a = (i + 0.5) * (Math.PI / 2);
        pts.push([Math.cos(a) * 2.75, Math.sin(a) * 2.75]);
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2, lp = L.loop;
        pts.push([lp.cx + Math.cos(a) * (lp.rx - 0.75), lp.cz + Math.sin(a) * (lp.rz - 0.75)]);
      }
      const n = pts.length;
      this.lampMat = new THREE.MeshToonMaterial({ color: 0xfff4d6, emissive: 0xffc35e, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      const poles = inst(U.geoCyl(0.03, 0.045, 1, 6), U.toon(0x2f4a3f), n, true);
      const heads = inst(U.geoBox(1, 1, 1), this.lampMat, n, false);
      const caps = inst(U.geoPyramid(0.5, 1), U.toon(0x2f4a3f), n, false);
      const glow = [];
      _q.identity();
      pts.forEach(([x, z], i) => {
        const y = this.gy(x, z);
        poles.setMatrixAt(i, _m.compose(_p.set(x, y + 0.5, z), _q, _s.set(1, 1, 1)));
        heads.setMatrixAt(i, _m.compose(_p.set(x, y + 1.08, z), _q, _s.set(0.13, 0.17, 0.13)));
        caps.setMatrixAt(i, _m.compose(_p.set(x, y + 1.2, z), _q, _s.set(0.2, 0.1, 0.2)));
        glow.push({ x, y: y + 1.08, z, size: 1.1, color: 0xffcf80 });
        this.footprints.push({ x, z, r: 0.3 });
      });
      this.lampGlow = U.makeGlowPoints(glow);
      this.group.add(poles, heads, caps, this.lampGlow);
    }

    /* --------------------------------------------- seasonal trees */
    _free(x, z, rad) {
      const r = Math.hypot(x, z), lp = L.loop;
      if (r > L.R - 1.0 - rad) return false;
      if (this.island.riverDist(x, z) < L.river.halfW + 0.9 + rad) return false;
      if (x < -12.5 && Math.abs(z - LND.riverZ(-14)) < 3) return false; // river source rocks
      const ex = (x - lp.cx) / lp.rx, ez = (z - lp.cz) / lp.rz;
      if (Math.abs(Math.sqrt(ex * ex + ez * ez) - 1) * lp.rz < 0.65 + rad) return false;
      if (Math.abs(x - L.bridge.x) < 0.8 + rad && z > -6.5) return false;
      if (r < L.plaza.r + 0.4 + rad) return false;
      if (Math.abs(x) < 0.6 + rad && z < -2 && z > -3.6) return false; // footpath
      for (const f of this.footprints) if (Math.hypot(x - f.x, z - f.z) < f.r + rad) return false;
      for (const t of this.trees) if (Math.hypot(x - t.x, z - t.z) < t.rad + rad + 0.1) return false;
      // keep the London Eye wheel clear
      if (z > 8.2 && z < 13.5 && x > -10.9 && x < -1.5) return false;
      return true;
    }

    _buildTrees() {
      const rng = U.rng(2024);
      this.trees = [];
      const clusters = [
        [9, 0, -6.4, 5.2, 2.0], [8, 1.5, 10.8, 4.5, 2.2], [6, -11, -7.8, 2.6, 2.6], [7, 11.8, 9.6, 2.4, 2.6],
        [5, 4.6, -11.6, 3, 1.4], [5, 13.4, 1.0, 1.4, 2.6], [5, -12.6, 1.6, 1.6, 2.0], [4, -12.2, 9.6, 1.6, 1.6],
        [5, 4.6, -1.6, 2.2, 1.2], [4, -4.8, -2.4, 2.6, 0.8], [5, 13.0, -6.0, 1.6, 2.4],
      ];
      for (const [n, cx, cz, sx, sz] of clusters) {
        for (let k = 0, tries = 0; k < n && tries < 80; tries++) {
          const x = cx + (rng() * 2 - 1) * sx, z = cz + (rng() * 2 - 1) * sz;
          const s = 0.75 + rng() * 0.5, rad = 0.55 * s;
          if (!this._free(x, z, rad)) continue;
          const conifer = Math.hypot(x, z) > 12 ? rng() < 0.55 : rng() < 0.12;
          this.trees.push({ x, z, y: this.gy(x, z), s, rad, conifer, variant: Math.floor(rng() * 3), ph: rng() * 6.28, rot: rng() * 6.28 });
          k++;
        }
      }
      const round = this.trees.filter((t) => !t.conifer), con = this.trees.filter((t) => t.conifer);
      const trunkGeo = new THREE.CylinderGeometry(0.07, 0.11, 1, 6).translate(0, 0.5, 0);
      this.trunks = inst(trunkGeo, U.toon(0x7a5236), this.trees.length, true);
      _q.identity();
      this.trees.forEach((t, i) => this.trunks.setMatrixAt(i, _m.compose(_p.set(t.x, t.y - 0.1, t.z), _q, _s.set(t.s, (t.conifer ? 0.55 : 1.0) * t.s, t.s))));
      // crown puffs: [tree, offsetX, offsetY, offsetZ, radius] in tree units
      this.crownData = [];
      for (const t of round) {
        const c = Math.cos(t.rot), sn = Math.sin(t.rot);
        this.crownData.push([t, 0, 1.25, 0, 0.62], [t, 0.34 * c, 1.02, 0.34 * sn, 0.42], [t, -0.3 * sn, 1.08, 0.3 * c, 0.45]);
      }
      this.coneData = [];
      for (const t of con) this.coneData.push([t, 0, 0.62, 0, 0.6, 0.8], [t, 0, 1.0, 0, 0.47, 0.66], [t, 0, 1.32, 0, 0.32, 0.54]);
      const sphere = new THREE.SphereGeometry(1, 12, 9), cone = new THREE.ConeGeometry(1, 1, 7);
      this.crownMat = U.toon(0xffffff, { unique: true });
      this.crowns = inst(sphere, this.crownMat, this.crownData.length, true);
      this.crownsOL = inst(sphere, U.OUTLINE, this.crownData.length);
      this.cones = inst(cone, U.toon(0xffffff, { unique: true }), this.coneData.length, true);
      this.conesOL = inst(cone, U.OUTLINE, this.coneData.length);
      for (const im of [this.crowns, this.crownsOL, this.cones, this.conesOL]) im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.crownData.forEach((d, i) => this.crowns.setColorAt(i, _c.set(0x6cc04a)));
      this.coneData.forEach((d, i) => this.cones.setColorAt(i, _c.set(0x3c8f4c)));
      this.canopy = 1;
      this._swayTrees(0, 0);
      this.group.add(this.trunks, this.crowns, this.crownsOL, this.cones, this.conesOL);
    }

    /** Crown positions (island-local) where leaves / petals / fireflies come from. */
    getTreeSpots() {
      return this.trees.filter((t) => !t.conifer).map((t) => [t.x, t.y + 1.25 * t.s, t.z, t.variant]);
    }

    /** Crowns sway with the wind and shrink to bare, snowy tufts in winter. */
    _swayTrees(t, wind) {
      const amp = 0.015 + wind * 0.05, cd = this.crownData, kd = this.coneData;
      _q.identity();
      for (let i = 0; i < cd.length; i++) {
        const d = cd[i], tr = d[0], s = tr.s, r = d[4] * s * this.canopy;
        const k = d[2] / 1.25; // higher puffs move more
        const ox = Math.sin(t * 1.3 + tr.ph) * amp * k, oz = Math.cos(t * 1.1 + tr.ph * 1.3) * amp * 0.6 * k;
        _p.set(tr.x + d[1] * s + ox, tr.y + d[2] * s * (0.75 + 0.25 * this.canopy), tr.z + d[3] * s + oz);
        this.crowns.setMatrixAt(i, _m.compose(_p, _q, _s.set(r, r * 0.92, r)));
        this.crownsOL.setMatrixAt(i, _m.compose(_p, _q, _s.set(r + 0.05, r * 0.92 + 0.05, r + 0.05)));
      }
      for (let i = 0; i < kd.length; i++) {
        const d = kd[i], tr = d[0], s = tr.s, ox = Math.sin(t * 1.2 + tr.ph) * amp * 0.6 * (d[2] / 1.3);
        _p.set(tr.x + ox, tr.y + d[2] * s, tr.z);
        this.cones.setMatrixAt(i, _m.compose(_p, _q, _s.set(d[4] * s, d[5] * s, d[4] * s)));
        this.conesOL.setMatrixAt(i, _m.compose(_p, _q, _s.set(d[4] * s + 0.05, d[5] * s + 0.08, d[4] * s + 0.05)));
      }
      for (const im of [this.crowns, this.crownsOL, this.cones, this.conesOL]) im.instanceMatrix.needsUpdate = true;
    }

    /* --------------------------------------------------- flower beds */
    _buildFlowers() {
      const rng = U.rng(99), pts = [];
      for (let i = 0; i < 30; i++) {
        const a = (i / 30) * Math.PI * 2;
        const x = Math.cos(a) * 2.78, z = Math.sin(a) * 2.78;
        if (Math.abs(x) < 0.5 || x < -1.2) continue; // keep paths + Parliament clear
        if (this.footprints.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + 0.1)) continue;
        pts.push([x, z]);
      }
      for (let i = 0; i < 70 && pts.length < 80; i++) {
        const x = (rng() * 2 - 1) * 4.5, z = L.loop.cz + (rng() * 2 - 1) * 1.8;
        if (this._free(x, z, 0.05)) pts.push([x, z]);
      }
      const cols = [0xff5a7a, 0xffd23f, 0xff9ad5, 0xffffff, 0xb07cff, 0xff7a3d];
      this.flowerPts = pts.map(([x, z]) => [x, this.gy(x, z) + 0.08, z]);
      this.flowers = inst(new THREE.IcosahedronGeometry(1, 0), U.toon(0xffffff, { flat: true }), pts.length, false);
      this.flowerPts.forEach((p, i) => this.flowers.setColorAt(i, _c.set(cols[i % cols.length])));
      this.bloom = -1;
      this.group.add(this.flowers);
    }
    _setBloom(b) {
      if (Math.abs(b - this.bloom) < 0.004) return;
      this.bloom = b;
      _q.identity();
      const r = 0.085 * b;
      this.flowerPts.forEach((p, i) => this.flowers.setMatrixAt(i, _m.compose(_p.set(p[0], p[1] - 0.08 * (1 - b), p[2]), _q, _s.set(r, r, r))));
      this.flowers.instanceMatrix.needsUpdate = true;
      this.flowers.visible = b > 0.01;
    }

    /* ------------------------------------------------------- seasons */
    applySeason(s, snow, w) {
      this.canopy = s.canopy;
      this._setBloom(U.clamp(w[0] + w[1] * 0.7 - snow, 0, 1));
      const f = s.foliage;
      const key = ((q8(f[0].r) * 256 + q8(f[1].g)) * 256 + q8(f[2].b)) * 65536 + q8(snow) * 256 + q8(s.conifer.g);
      if (key === this._seasonKey) return;
      this._seasonKey = key;
      this.crownData.forEach((d, i) => {
        _c.copy(f[d[0].variant]).multiplyScalar(0.92 + (i % 3) * 0.05);
        this.crowns.setColorAt(i, _c.lerp(WHITE, snow * 0.55));
      });
      this.coneData.forEach((d, i) => {
        _c.copy(s.conifer).multiplyScalar(0.9 + (i % 3) * 0.07);
        this.cones.setColorAt(i, _c.lerp(WHITE, snow * (0.35 + (i % 3) * 0.2)));
      });
      this.crowns.instanceColor.needsUpdate = true;
      this.cones.instanceColor.needsUpdate = true;
      this.roofBase.forEach((c, i) => this.roofInst.setColorAt(i, _c.copy(c).lerp(WHITE, snow * 0.85)));
      this.roofInst.instanceColor.needsUpdate = true;
      for (const [m, base] of this.roofMats) m.color.copy(base).lerp(WHITE, snow * 0.75);
    }

    update(dt, env) {
      this.time += dt;
      const t = this.time, lv = env.lamps.city;
      // windows switch on in two waves, the street lamps follow the city channel
      this.winA.emissiveIntensity = U.smoothstep(0.0, 0.45, lv) * 0.95;
      this.winB.emissiveIntensity = U.smoothstep(0.45, 0.95, lv) * 0.9;
      this.lampMat.emissiveIntensity = lv;
      this.lampGlow.material.uniforms.uIntensity.value = lv * 0.85;
      this.signMat.emissiveIntensity = lv * 0.8;
      this.shardMat.emissiveIntensity = lv * 0.9;
      this.gherkinMat.emissiveIntensity = lv * 0.35;
      this._swayTrees(t, env.windStrength);
      // waving flag: travelling sine wave, amplitude grows toward the free edge
      const pos = this.flag.geometry.attributes.position, b = this.flagBase, amp = 0.04 + env.windStrength * 0.05;
      for (let i = 0; i < pos.count; i++) {
        const x0 = b[i * 3];
        pos.array[i * 3 + 2] = Math.sin(x0 * 9 - t * 7) * amp * (x0 / 0.75);
        pos.array[i * 3 + 1] = b[i * 3 + 1] - x0 * x0 * 0.08 * (1 - env.windStrength);
      }
      pos.needsUpdate = true;
    }
  }

  LND.City = City;
})();
