/* =====================================================================
   world.js — every piece of geometry in the scene
   ---------------------------------------------------------------------
     Island      floating terrain, river valley, Thames water, waterfalls,
                 rock underside, orbiting debris rocks
     BigBen      tapered tower, four working clock faces, spire, flag
     LondonEye   wheel, cable spokes, 24 self-levelling pods, A-frame
     TowerBridge towers, walkways, chains and bascules that lift for boats
     CityProps   houses, trees, ring road, buses, cabs, phone boxes,
                 lamps, boats, fountain, hedges
     Clouds      instanced puff clusters drifting around (and below) the isle
     Birds       instanced swallows by day
     World       assembles everything, applies the season style, bobs the
                 island and forwards per-frame updates
   Repeated props are batched into InstancedMesh builders so the whole
   city costs a few dozen draw calls.
   ===================================================================== */
(function (LDN) {
  'use strict';
  const M = LDN.M;
  const CFG = LDN.CFG;
  const PAL = LDN.PAL;
  const TAU = Math.PI * 2;

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */
  function mesh (geo, mat, x, y, z, cast, receive) {
    const m = new window.THREE.Mesh(geo, mat);
    if (x !== undefined) m.position.set(x, y, z);
    m.castShadow = cast !== false;
    m.receiveShadow = receive !== false;
    return m;
  }

  let _white = null;
  function WHITE () {
    if (!_white) _white = new window.THREE.Color(0xffffff);
    return _white;
  }

  const _UP = { v: null };
  const _sv = { a: null, b: null };
  /** A cylinder stretched between two points — used for legs, cables, arches. */
  function strut (mat, ax, ay, az, bx, by, bz, radius, seg, open) {
    const THREE = window.THREE;
    if (!_UP.v) { _UP.v = new THREE.Vector3(0, 1, 0); _sv.a = new THREE.Vector3(); }
    const d = _sv.a.set(bx - ax, by - ay, bz - az);
    const len = d.length() || 0.001;
    const m = mesh(LDN.Art.cyl(radius, radius, 1, seg || 8, !!open), mat,
      (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, true, false);
    m.scale.y = len;
    m.quaternion.setFromUnitVectors(_UP.v, d.multiplyScalar(1 / len));
    return m;
  }

  /** Collects transforms and bakes them into a single InstancedMesh. */
  function Batch (geo, mat, cast, receive) {
    this.geo = geo; this.mat = mat;
    this.items = [];
    this.cast = cast !== false;
    this.receive = receive !== false;
  }
  Batch.prototype.add = function (x, y, z, rx, ry, rz, sx, sy, sz) {
    this.items.push([x, y, z, rx || 0, ry || 0, rz || 0,
      sx === undefined ? 1 : sx, sy === undefined ? (sx === undefined ? 1 : sx) : sy, sz === undefined ? (sx === undefined ? 1 : sx) : sz]);
    return this;
  };
  Batch.prototype.build = function (parent) {
    const THREE = window.THREE;
    if (!this.items.length) return null;
    const im = new THREE.InstancedMesh(this.geo, this.mat, this.items.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      p.set(it[0], it[1], it[2]);
      e.set(it[3], it[4], it[5]);
      q.setFromEuler(e);
      s.set(it[6], it[7], it[8]);
      m4.compose(p, q, s);
      im.setMatrixAt(i, m4);
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = this.cast;
    im.receiveShadow = this.receive;
    im.frustumCulled = false;
    if (parent) parent.add(im);
    this.mesh = im;
    return im;
  };

  /* ================================================================== */
  /* ISLAND                                                              */
  /* ================================================================== */
  function Island (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    this.group = new THREE.Group();
    LDN.River.build();

    /* ---------------- terrain --------------------------------------
       A radial grid: ring 0 at the centre, ring RINGS at the rim, plus one
       extra "skirt" ring directly below the rim so the grass edge turns into
       a cliff that merges with the rock underside (no seam, whatever the
       hills do at the edge). Winding is CCW seen from above so the surface
       faces up. */
    const RINGS = 30, SEG = 108, R = CFG.ISLAND_R;
    const SKIRT_Y = -7.0;
    const ROWS = RINGS + 1;                       // index of the skirt row
    const vcount = (ROWS + 1) * (SEG + 1);
    const pos = new Float32Array(vcount * 3);
    const col = new Float32Array(vcount * 3);
    const uv = new Float32Array(vcount * 2);
    this.vType = new Uint8Array(vcount);     // 0 grass 1 sand 2 rock 3 riverbed
    this.vVary = new Float32Array(vcount);
    const idx = [];
    let v = 0;
    for (let i = 0; i <= ROWS; i++) {
      const skirt = i === ROWS;
      const rr = R * (Math.min(i, RINGS) / RINGS);
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * TAU;
        const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
        const h = skirt ? SKIRT_Y : this.height(x, z);
        pos[v * 3] = x; pos[v * 3 + 1] = h; pos[v * 3 + 2] = z;
        uv[v * 2] = j / SEG; uv[v * 2 + 1] = i / RINGS;
        // classify the vertex so the season tint knows what it is painting
        const d = LDN.River.dist(x, z);
        const rim = M.smoothstep(29.4, R, rr);
        this.vVary[v] = M.fbm2(x * 0.17, z * 0.17, CFG.SEED + 5);
        this.vType[v] = skirt ? 2 : (h < 0.45 ? 3 : (d < CFG.RIVER_HALF + 2.4 ? 1 : (rim > 0.28 ? 2 : 0)));
        v++;
      }
    }
    // CCW from above: (a, a+1, b) / (a+1, b+1, b) with b one ring further out
    for (let i = 0; i < ROWS; i++) {
      for (let j = 0; j < SEG; j++) {
        const a = i * (SEG + 1) + j, b = a + SEG + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    tg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.colAttr = new THREE.BufferAttribute(col, 3);
    tg.setAttribute('color', this.colAttr);
    tg.setIndex(idx);
    tg.computeVertexNormals();
    this.terrainGeo = tg;
    this.terrainMat = Art.toon(0xffffff, { vertexColors: true, ramp: 'four' });
    this.terrain = mesh(tg, this.terrainMat, 0, 0, 0, false, true);
    this.group.add(this.terrain);

    /* ---------------- rocky underside ------------------------------
       LatheGeometry wants its profile ordered bottom -> top, otherwise the
       surface ends up inside-out. The top ring is slightly wider than the
       terrain skirt so the joint is always covered. */
    const prof = [[0, -33.6], [1.2, -32.8], [4.5, -30.0], [9.0, -26.5], [14.0, -22.5],
                  [19.5, -18.0], [24.5, -13.5], [29.0, -10.0], [32.0, -8.0], [R + 0.2, -6.4]];
    const lp = prof.map(p => new THREE.Vector2(Math.max(0, p[0]), p[1]));
    this.rockMat = Art.toon(PAL.rockB, { ramp: 'four', flat: true });
    const rock = mesh(new THREE.LatheGeometry(lp, 54), this.rockMat, 0, 0, 0, false, false);
    this.group.add(rock);
    // stepped strata ledges give the cartoon "chunk of land" read
    this.strataMat = Art.toon(PAL.rockA, { ramp: 'three', flat: true });
    const strata = [[34.0, -7.2, 1.6], [28.6, -11.0, 1.5], [22.0, -16.5, 1.3], [13.8, -23.0, 1.1]];
    for (const s of strata) {
      this.group.add(mesh(Art.cyl(s[0], s[0] * 0.93, s[2], 32), this.strataMat, 0, s[1], 0, false, false));
    }
    // a couple of boulders poking out of the underside
    const brng = LDN.makeRng(CFG.SEED + 12);
    const bBatch = new Batch(Art.ico(1, 0), this.strataMat, false, false);
    for (let i = 0; i < 14; i++) {
      const a = brng() * TAU, depth = brng.range(-24, -3);
      const rad = M.lerp(R * 0.96, 2, (depth / -32.8)) * brng.range(0.82, 1.0);
      bBatch.add(Math.cos(a) * rad, depth, Math.sin(a) * rad,
        brng() * 3, brng() * 3, brng() * 3, brng.range(1.1, 3.2));
    }
    bBatch.build(this.group);

    /* ---------------- plaza ---------------------------------------- */
    this.stoneMat = Art.toon(0xdcd3bd, { ramp: 'four' });
    this.stoneTrimMat = Art.toon(0xc3b79b, { ramp: 'four' });
    // materials that gain a dusting of snow in winter
    this.snowMats = [
      { mat: this.stoneMat, base: this.stoneMat.color.clone(), k: 0.55 },
      { mat: this.stoneTrimMat, base: this.stoneTrimMat.color.clone(), k: 0.45 },
      { mat: this.strataMat, base: this.strataMat.color.clone(), k: 0.3 },
      { mat: this.rockMat, base: this.rockMat.color.clone(), k: 0.22 }
    ];
    const plaza = mesh(Art.cyl(CFG.PLAZA_R, CFG.PLAZA_R + 0.3, 0.55, 40), this.stoneMat, 0, 1.3, 0, false, true);
    const plazaRing = mesh(Art.torus(CFG.PLAZA_R + 0.02, 0.18, 6, 44), this.stoneTrimMat, 0, 1.56, 0, false, true);
    plazaRing.rotation.x = Math.PI / 2;
    const inner = mesh(Art.cyl(3.5, 3.5, 0.08, 32), this.stoneTrimMat, 0, 1.6, 0, false, true);
    this.group.add(plaza, plazaRing, inner);

    /* ---------------- Thames ribbon -------------------------------- */
    this._buildRiver();
    this._buildWaterfalls();

    /* ---------------- hanging vines --------------------------------
       Placed just outside the skirt wall so they drape over the rim instead
       of being swallowed by the island volume. */
    this.vineMats = [];
    const vrng = LDN.makeRng(CFG.SEED + 31);
    const vineMat = Art.toon(PAL.grassC, { ramp: 'three' });
    this.vineMats.push(vineMat);
    const vineLeaf = new Batch(Art.ico(1, 0), vineMat, false, false);
    for (let i = 0; i < 9; i++) {
      const a = vrng() * TAU;
      const rad = R + 0.16;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const top = this.height(Math.cos(a) * (R - 0.6), Math.sin(a) * (R - 0.6)) + 0.3;
      const len = vrng.range(3.0, 8.5);
      this.group.add(mesh(Art.cyl(0.13, 0.05, len, 6), vineMat, x, top - len / 2, z, false, false));
      for (let k = 0; k < 3; k++) {
        const s = vrng.range(0.45, 0.95);
        vineLeaf.add(x + vrng.range(-0.5, 0.5), top - len * vrng.range(0.15, 1.0), z + vrng.range(-0.5, 0.5),
          vrng() * TAU, vrng() * TAU, 0, s);
      }
    }
    vineLeaf.build(this.group);

    /* ---------------- orbiting rocks ------------------------------- */
    this.orbiters = [];
    const orng = LDN.makeRng(CFG.SEED + 57);
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      const s = orng.range(1.2, 2.8);
      g.add(mesh(Art.ico(s, 0), this.strataMat, 0, 0, 0, false, false));
      if (orng() < 0.6) {
        const gm = Art.toon(PAL.grassB, { ramp: 'three', flat: true });
        this.vineMats.push(gm);
        g.add(mesh(Art.ico(s * 0.82, 0), gm, 0, s * 0.42, 0, false, false));
      }
      this.group.add(g);
      this.orbiters.push({
        obj: g, radius: orng.range(40, 54), angle: orng() * TAU,
        speed: orng.range(0.025, 0.06) * orng.sign(), y: orng.range(-16, 4),
        bob: orng.range(0.4, 1.2), phase: orng() * TAU,
        spin: orng.range(0.1, 0.3)
      });
    }
  }

  /** Terrain height field — the single source of truth for the surface.
      Hills + plaza plateau + road bench + carved river valley + round rim. */
  Island.prototype.height = function (x, z) {
    const R = CFG.ISLAND_R;
    const r = Math.sqrt(x * x + z * z);
    let h = CFG.GRASS_Y + (M.fbm2(x * 0.055, z * 0.055, CFG.SEED) - 0.5) * 2.3;
    h = M.lerp(h, 1.42, M.smoothstep(10.5, 6.8, r));                       // plaza
    h = M.lerp(h, 1.3, M.smoothstep(3.6, 2.1, Math.abs(r - CFG.ROAD_R)) * 0.8);  // road
    const d = LDN.River.dist(x, z);
    const carve = M.smoothstep(CFG.RIVER_HALF + CFG.RIVER_BANK, CFG.RIVER_HALF - 0.6, d);
    h = M.lerp(h, 0.04, carve);                                            // river bed
    const rim = M.smoothstep(30.2, R, r);
    h -= rim * rim * 3.4 * (1 - carve * 0.9);                              // rounded edge
    return h;
  };

  /* --------------------------- river water ---------------------------- */
  Island.prototype._buildRiver = function () {
    const THREE = window.THREE;
    const Art = LDN.Art;
    const pts = LDN.River.pts;
    const CROSS = 4;                       // vertices across the ribbon
    const keep = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (Math.sqrt(p.x * p.x + p.z * p.z) < CFG.ISLAND_R + 2.6) keep.push(p);
    }
    this.riverSamples = keep;
    const n = keep.length;
    const pos = new Float32Array(n * CROSS * 3);
    const nor = new Float32Array(n * CROSS * 3);
    const uv = new Float32Array(n * CROSS * 2);
    const idx = [];
    this._riverBase = new Float32Array(n * CROSS * 2);   // [x,z] of each vertex
    this._riverBaseY = new Float32Array(n * CROSS);      // spill profile at the rim
    for (let i = 0; i < n; i++) {
      const p = keep[i];
      const nx = -p.tz, nz = p.tx;                       // left normal
      const pr = Math.sqrt(p.x * p.x + p.z * p.z);
      // where the Thames reaches the island edge it bends down and narrows,
      // turning smoothly into the waterfall instead of ending in mid air
      const spill = M.smoothstep(CFG.ISLAND_R - 3.0, CFG.ISLAND_R + 2.6, pr);
      for (let j = 0; j < CROSS; j++) {
        const t = (j / (CROSS - 1)) * 2 - 1;             // -1..1 across
        const w = CFG.RIVER_HALF * (1.04 - 0.22 * spill);
        const vi = i * CROSS + j;
        const x = p.x + nx * t * w, z = p.z + nz * t * w;
        const y = CFG.WATER_Y - spill * spill * 3.4;
        pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
        nor[vi * 3 + 1] = 1;
        uv[vi * 2] = i / 7; uv[vi * 2 + 1] = (j / (CROSS - 1));
        this._riverBase[vi * 2] = x; this._riverBase[vi * 2 + 1] = z;
        this._riverBaseY[vi] = y;
      }
    }
    // same CCW-from-above winding as the terrain
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < CROSS - 1; j++) {
        const a = i * CROSS + j, b = (i + 1) * CROSS + j;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const g = new THREE.BufferGeometry();
    this.waterPos = new THREE.BufferAttribute(pos, 3);
    this.waterNor = new THREE.BufferAttribute(nor, 3);
    if (THREE.DynamicDrawUsage) { this.waterPos.setUsage(THREE.DynamicDrawUsage); this.waterNor.setUsage(THREE.DynamicDrawUsage); }
    g.setAttribute('position', this.waterPos);
    g.setAttribute('normal', this.waterNor);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.waterMat = Art.toon(PAL.water, { ramp: 'four' });
    this.water = mesh(g, this.waterMat, 0, 0, 0, false, false);
    this.water.renderOrder = 1;
    this.group.add(this.water);

    // scrolling foam/sparkle ribbon just above the surface
    const g2 = g.clone();
    this.foamMat = Art.basic(0xffffff, {
      map: Art.tex.waves, transparent: true, opacity: 0.4, depthWrite: false, fog: true
    });
    Art.tex.waves.repeat.set(1, 1);
    this.foam = mesh(g2, this.foamMat, 0, 0.055, 0, false, false);
    this.foam.renderOrder = 2;
    this.group.add(this.foam);
    this.foamGeoPos = g2.getAttribute('position');
  };

  Island.prototype._buildWaterfalls = function () {
    const THREE = window.THREE;
    const Art = LDN.Art;
    this.falls = [];
    const samples = this.riverSamples;
    if (!samples.length) return;
    const ends = [samples[0], samples[samples.length - 1]];
    this.fallMat = Art.basic(0xdff2ff, {
      map: Art.tex.fall, transparent: true, opacity: 0.86,
      depthWrite: false, side: THREE.DoubleSide, fog: true
    });
    this.fallMat.map = Art.tex.fall;
    for (let e = 0; e < ends.length; e++) {
      const p = ends[e];
      const dirSign = e === 0 ? -1 : 1;
      const ang = Math.atan2(p.tx * dirSign, p.tz * dirSign);
      const g = new THREE.PlaneGeometry(CFG.RIVER_HALF * 2.1, 22, 1, 8);
      // bend the sheet outwards so it curves off the rim
      const pa = g.getAttribute('position');
      for (let i = 0; i < pa.count; i++) {
        const y = pa.getY(i);
        const t = (0.5 - y / 22);
        pa.setZ(i, -t * t * 2.6);
      }
      g.computeVertexNormals();
      const m = mesh(g, this.fallMat, p.x + p.tx * dirSign * 1.2, CFG.WATER_Y - 10.6, p.z + p.tz * dirSign * 1.2, false, false);
      m.rotation.y = ang;
      m.renderOrder = 2;
      this.group.add(m);
      // spray at the lip
      const spray = Art.glowSprite(0xffffff, 9, 0.3);
      spray.position.set(p.x + p.tx * dirSign * 1.4, CFG.WATER_Y - 1.2, p.z + p.tz * dirSign * 1.4);
      this.group.add(spray);
      this.falls.push({ mesh: m, spray: spray, phase: e * 1.7 });
    }
  };

  /** Repaint the terrain vertex colours for the blended season. */
  Island.prototype.applyStyle = function (style, force) {
    const key = style.grass.r * 7.1 + style.grass.g * 3.3 + style.grass.b * 1.7 +
                style.sand.r * 2.2 + style.rock.g * 1.3 + style.snowAmount * 5;
    if (!force && this._styleKey !== undefined && Math.abs(key - this._styleKey) < 0.004) return;
    this._styleKey = key;
    const col = this.colAttr.array;
    const n = this.vType.length;
    const gA = style.grass, gD = style.grassDark, sa = style.sand, ro = style.rock;
    for (let i = 0; i < n; i++) {
      const t = this.vType[i], v = this.vVary[i];
      let r, g, b;
      if (t === 0) {                        // grass: two tone with noise
        r = M.lerp(gD.r, gA.r, v); g = M.lerp(gD.g, gA.g, v); b = M.lerp(gD.b, gA.b, v);
      } else if (t === 1) {                 // sandy bank
        const k = 0.88 + v * 0.24;
        r = sa.r * k; g = sa.g * k; b = sa.b * k;
      } else if (t === 2) {                 // rim rock
        const k = 0.82 + v * 0.32;
        r = ro.r * k; g = ro.g * k; b = ro.b * k;
      } else {                              // river bed
        const k = 0.7 + v * 0.3;
        r = 0.30 * k; g = 0.26 * k; b = 0.17 * k;
      }
      col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    }
    this.colAttr.needsUpdate = true;
    this.waterMat.color.copy(style.water);
    this.foamMat.color.copy(style.foam);
    for (let i = 0; i < this.vineMats.length; i++) this.vineMats[i].color.copy(style.foliage[2]);
    for (let i = 0; i < this.snowMats.length; i++) {
      const s = this.snowMats[i];
      s.mat.color.copy(s.base).lerp(WHITE(), style.snowAmount * s.k);
    }
  };

  Island.prototype.update = function (dt, elapsed, ctx) {
    /* --- Thames surface: two crossing sine trains, analytic normals --- */
    const pos = this.waterPos.array, nor = this.waterNor.array;
    const base = this._riverBase;
    const n = pos.length / 3;
    const baseY = this._riverBaseY;
    for (let i = 0; i < n; i++) {
      const x = base[i * 2], z = base[i * 2 + 1];
      const w1 = Math.sin(x * 0.55 + elapsed * 1.5) * 0.085;
      const w2 = Math.sin(z * 0.42 - elapsed * 1.1 + x * 0.1) * 0.065;
      pos[i * 3 + 1] = baseY[i] + w1 + w2;
      const dx = Math.cos(x * 0.55 + elapsed * 1.5) * 0.085 * 0.55 + Math.cos(z * 0.42 - elapsed * 1.1 + x * 0.1) * 0.065 * 0.1;
      const dz = Math.cos(z * 0.42 - elapsed * 1.1 + x * 0.1) * 0.065 * 0.42;
      const len = Math.sqrt(dx * dx + 1 + dz * dz);
      nor[i * 3] = -dx / len; nor[i * 3 + 1] = 1 / len; nor[i * 3 + 2] = -dz / len;
    }
    this.waterPos.needsUpdate = true;
    this.waterNor.needsUpdate = true;
    if (this.foamGeoPos) {
      const fa = this.foamGeoPos.array;
      for (let i = 0; i < n; i++) fa[i * 3 + 1] = pos[i * 3 + 1];
      this.foamGeoPos.needsUpdate = true;
    }
    // scrolling highlights
    const wv = LDN.Art.tex.waves;
    wv.offset.x = (wv.offset.x - dt * 0.22) % 1;
    wv.offset.y = (wv.offset.y + dt * 0.05) % 1;
    this.foamMat.opacity = 0.30 + 0.1 * Math.sin(elapsed * 0.7);

    /* --- waterfalls -------------------------------------------------- */
    const ft = LDN.Art.tex.fall;
    ft.offset.y = (ft.offset.y - dt * 1.15) % 1;
    for (let i = 0; i < this.falls.length; i++) {
      const f = this.falls[i];
      f.spray.material.opacity = 0.22 + 0.1 * Math.sin(elapsed * 2.1 + f.phase);
      const s = 8.5 + Math.sin(elapsed * 1.7 + f.phase) * 1.2;
      f.spray.scale.set(s, s, 1);
    }

    /* --- orbiting rocks ---------------------------------------------- */
    for (let i = 0; i < this.orbiters.length; i++) {
      const o = this.orbiters[i];
      o.angle += o.speed * dt;
      o.obj.position.set(Math.cos(o.angle) * o.radius,
        o.y + Math.sin(elapsed * 0.5 + o.phase) * o.bob,
        Math.sin(o.angle) * o.radius);
      o.obj.rotation.y += o.spin * dt;
      o.obj.rotation.x = Math.sin(elapsed * 0.2 + o.phase) * 0.15;
    }
  };

  /* ================================================================== */
  /* BIG BEN                                                             */
  /* ================================================================== */
  function BigBen (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    const NL = LDN.NightLights;
    this.group = new THREE.Group();
    this.group.position.set(0, 1.55, 0);

    const stoneA = Art.toon(PAL.stoneLight, { ramp: 'four', map: Art.tex.brick });
    const stoneB = Art.toon(PAL.stone, { ramp: 'four' });
    const stoneC = Art.toon(PAL.stoneDark, { ramp: 'four' });
    const goldM = Art.toon(PAL.gold, { ramp: 'three', emissive: PAL.goldDeep, emissiveIntensity: 0.12 });
    const slateM = Art.toon(PAL.slate, { ramp: 'four' });
    this.winMat = Art.toon(0x4a5e86, { ramp: 'flat', emissive: PAL.window, emissiveIntensity: 0 });
    NL.emissive(this.winMat, 1.25, 0.03);
    this.dialMat = Art.toon(0xffffff, { ramp: 'flat', map: Art.tex.clock, emissive: 0xfff0c0, emissiveIntensity: 0 });
    NL.emissive(this.dialMat, 1.5);

    const g = this.group;
    g.add(mesh(Art.box(7.2, 1.1, 7.2), stoneC, 0, 0.55, 0));
    g.add(mesh(Art.box(6.2, 2.9, 6.2), stoneB, 0, 2.55, 0));
    g.add(mesh(Art.box(6.6, 0.4, 6.6), stoneC, 0, 4.2, 0));

    /* Tapered shaft in four stages. The repeated details (pilasters,
       windows, stone frames) are batched into three InstancedMeshes so the
       whole tower costs a handful of draw calls. */
    const unit = Art.box(1, 1, 1);
    const pilasterB = new Batch(unit, stoneC);
    const winB = new Batch(unit, this.winMat, false, false);
    const frameB = new Batch(unit, stoneC, false, false);
    const stages = 4, h0 = 4.4, segH = 3.9;
    for (let s = 0; s < stages; s++) {
      const w = 5.0 - s * 0.28;
      const y = h0 + segH * s + segH / 2;
      g.add(mesh(Art.box(w, segH, w), s % 2 ? stoneB : stoneA, 0, y, 0));
      for (let c = 0; c < 4; c++) {
        const a = c * Math.PI / 2 + Math.PI / 4;
        const d = w * 0.5 * Math.SQRT2 * 0.92 * 0.72;
        pilasterB.add(Math.cos(a) * d, y, Math.sin(a) * d, 0, 0, 0, 0.5, segH, 0.5);
      }
      for (let f = 0; f < 4; f++) {
        const a = f * Math.PI / 2;
        winB.add(Math.sin(a) * (w / 2 + 0.04), y + 0.1, Math.cos(a) * (w / 2 + 0.04),
          0, a, 0, 0.9, segH * 0.52, 0.16);
        frameB.add(Math.sin(a) * (w / 2 + 0.005), y + 0.1, Math.cos(a) * (w / 2 + 0.005),
          0, a, 0, 1.25, segH * 0.62, 0.1);
      }
    }

    /* clock stage */
    const clockY = h0 + segH * stages + 2.5;
    g.add(mesh(Art.box(5.6, 0.5, 5.6), stoneC, 0, clockY - 2.5, 0));
    g.add(mesh(Art.box(5.2, 5.0, 5.2), stoneA, 0, clockY, 0));
    g.add(mesh(Art.box(5.7, 0.45, 5.7), stoneC, 0, clockY + 2.7, 0));

    this.hands = [];
    this.glows = [];
    for (let f = 0; f < 4; f++) {
      const a = f * Math.PI / 2;
      const nx = Math.sin(a), nz = Math.cos(a);
      const dial = new THREE.Group();
      dial.position.set(nx * 2.68, clockY, nz * 2.68);
      dial.rotation.y = a;
      dial.add(mesh(Art.circle(1.62, 28), this.dialMat, 0, 0, 0.02, false, false));
      const ring = mesh(Art.torus(1.66, 0.17, 6, 28), goldM, 0, 0, 0, false, false);
      dial.add(ring);
      // hands pivot at the dial centre
      const hour = new THREE.Group();
      const hm = mesh(Art.box(0.17, 0.92, 0.07), slateM, 0, 0.46, 0.09, false, false);
      hour.add(hm);
      const minute = new THREE.Group();
      const mm = mesh(Art.box(0.12, 1.3, 0.07), slateM, 0, 0.65, 0.12, false, false);
      minute.add(mm);
      dial.add(hour, minute);
      dial.add(mesh(Art.sphere(0.13, 8, 6), goldM, 0, 0, 0.14, false, false));
      // warm halo in front of the glowing dial at night
      const glow = Art.glowSprite(0xffd98a, 9, 0);
      glow.position.set(0, 0, 0.9);
      LDN.NightLights.fade(glow.material, 0.5);
      dial.add(glow);
      this.glows.push(glow);
      g.add(dial);
      this.hands.push({ hour: hour, minute: minute });
    }

    /* belfry + spire */
    const belfryY = clockY + 4.4;
    g.add(mesh(Art.box(4.6, 3.2, 4.6), stoneB, 0, belfryY, 0));
    for (let f = 0; f < 4; f++) {
      const a = f * Math.PI / 2;
      winB.add(Math.sin(a) * 2.33, belfryY + 0.2, Math.cos(a) * 2.33, 0, a, 0, 1.5, 1.9, 0.14);
    }
    g.add(mesh(Art.box(5.0, 0.4, 5.0), stoneC, 0, belfryY + 1.8, 0));
    // corner pinnacles (also batched)
    const pinBaseB = new Batch(unit, stoneC);
    const pinB = new Batch(Art.cone(0.42, 2.0, 4), slateM);
    const finialB = new Batch(Art.sphere(0.16, 6, 5), goldM, true, false);
    for (let c = 0; c < 4; c++) {
      const a = c * Math.PI / 2 + Math.PI / 4;
      const d = 2.3;
      const px = Math.cos(a) * d, pz = Math.sin(a) * d;
      pinBaseB.add(px, belfryY + 2.4, pz, 0, 0, 0, 0.6, 1.2, 0.6);
      pinB.add(px, belfryY + 3.9, pz, 0, Math.PI / 4, 0);
      finialB.add(px, belfryY + 5.0, pz);
    }
    pilasterB.build(g); winB.build(g); frameB.build(g);
    pinBaseB.build(g); pinB.build(g); finialB.build(g);
    const spire = mesh(Art.cyl(0.001, 3.0, 7.4, 4), slateM, 0, belfryY + 5.6, 0);
    spire.rotation.y = Math.PI / 4;
    g.add(spire);
    g.add(mesh(Art.cyl(2.1, 2.35, 0.34, 4), goldM, 0, belfryY + 2.4, 0));
    g.add(mesh(Art.sphere(0.4, 10, 8), goldM, 0, belfryY + 9.5, 0));
    g.add(mesh(Art.cyl(0.07, 0.07, 1.6, 6), goldM, 0, belfryY + 10.5, 0));
    this.topY = belfryY + 11;

    /* Union flag on a pole beside the tower */
    const poleX = 4.6, poleZ = 3.4;
    g.add(mesh(Art.cyl(0.11, 0.11, 9, 6), stoneC, poleX, 4.5, poleZ));
    const flagGeo = new THREE.PlaneGeometry(2.6, 1.6, 10, 5);
    this.flagMat = Art.toon(0xffffff, { ramp: 'flat', map: Art.tex.flag, side: THREE.DoubleSide });
    this.flag = mesh(flagGeo, this.flagMat, poleX + 1.32, 8.2, poleZ, true, false);
    this.flagBase = Float32Array.from(flagGeo.getAttribute('position').array);
    this.flagAttr = flagGeo.getAttribute('position');
    if (THREE.DynamicDrawUsage) this.flagAttr.setUsage(THREE.DynamicDrawUsage);
    g.add(this.flag);

    /* night lighting */
    const lamp = new THREE.PointLight(0xffc477, 0, 46, 2);
    lamp.position.set(0, clockY, 0);
    NL.light(lamp, 2.6);
    g.add(lamp);
    const crown = Art.glowSprite(0xffe2a8, 16, 0);
    crown.position.set(0, belfryY + 9.5, 0);
    NL.fade(crown.material, 0.55);
    g.add(crown);
  }

  BigBen.prototype.update = function (dt, elapsed, ctx) {
    /* clock hands follow the day/night cycle: t=0 is 06:00 */
    const h24 = (6 + ctx.dayNight.t * 24) % 24;
    const hourAng = (h24 % 12) / 12 * TAU;
    const minAng = (h24 % 1) * TAU;
    for (let i = 0; i < this.hands.length; i++) {
      this.hands[i].hour.rotation.z = -hourAng;
      this.hands[i].minute.rotation.z = -minAng;
    }
    /* flag wave: travelling sine, amplitude grows away from the pole */
    const a = this.flagAttr, base = this.flagBase;
    const wind = 0.55 + (ctx.weather ? ctx.weather.style.wind * 0.5 : 0.3);
    for (let i = 0; i < a.count; i++) {
      const bx = base[i * 3], by = base[i * 3 + 1];
      const k = (bx + 1.3) / 2.6;
      a.setZ(i, Math.sin(k * 7 - elapsed * 6.5) * 0.42 * k * wind);
      a.setY(i, by + Math.sin(k * 5 - elapsed * 5.5) * 0.12 * k);
    }
    a.needsUpdate = true;
  };

  /* ================================================================== */
  /* LONDON EYE                                                          */
  /* ================================================================== */
  function LondonEye (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    const NL = LDN.NightLights;
    const R = 8.2;
    this.R = R;
    this.group = new THREE.Group();
    const px = -8.5, pz = 27.0;
    const ground = ctx.island.height(px, pz);
    this.group.position.set(px, ground, pz);

    const steel = Art.toon(0xe8eef6, { ramp: 'four' });
    const steelDark = Art.toon(0xb8c2d2, { ramp: 'four' });
    const stone = Art.toon(0xd7cfbb, { ramp: 'four' });
    this.rimMat = Art.toon(PAL.eyeWhite, { ramp: 'three', emissive: PAL.eyeGlow, emissiveIntensity: 0 });
    NL.emissive(this.rimMat, 1.1);
    this.podMat = Art.toon(0xf4fbff, { ramp: 'flat', emissive: 0x9fe8ff, emissiveIntensity: 0 });
    NL.emissive(this.podMat, 1.4);

    // platform so the structure never floats over the rolling terrain
    this.group.add(mesh(Art.cyl(6.4, 6.9, 0.9, 32), stone, 0, 0.1, 0, false, true));
    const kerb = mesh(Art.torus(6.5, 0.22, 6, 36), steelDark, 0, 0.56, 0, true, false);
    kerb.rotation.x = Math.PI / 2;
    this.group.add(kerb);

    const hubY = 10.6;
    this.wheel = new THREE.Group();
    this.wheel.position.set(0, hubY, 0);
    this.group.add(this.wheel);

    // twin rims
    for (let s = -1; s <= 1; s += 2) {
      const rim = mesh(Art.torus(R, 0.2, 6, 60), this.rimMat, 0, 0, s * 0.75, true, false);
      this.wheel.add(rim);
    }
    // inner tension ring
    this.wheel.add(mesh(Art.torus(R * 0.3, 0.12, 5, 28), steelDark, 0, 0, 0, false, false));
    // hub
    const hub = mesh(Art.cyl(0.95, 0.95, 2.6, 14), steelDark, 0, 0, 0, true, false);
    hub.rotation.x = Math.PI / 2;
    this.wheel.add(hub);

    // cable spokes: one batched draw call for both sides
    const spokes = new Batch(Art.cyl(0.045, 0.045, 1, 5), steel, false, false);
    const SP = 20;
    for (let i = 0; i < SP; i++) {
      const a = (i / SP) * TAU;
      for (let s = -1; s <= 1; s += 2) {
        const len = Math.sqrt(R * R + 0.75 * 0.75);
        // place at mid radius, rotate so the cylinder spans hub -> rim
        spokes.add(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, s * 0.38,
          0, 0, a - Math.PI / 2, 1, len, 1);
      }
    }
    spokes.build(this.wheel);

    /* 24 pods. They are instanced at group level (not inside the wheel), so
       keeping them upright is free: their rotation is simply never applied,
       only their position travels around the rim. Two draw calls total. */
    const PODS = 24;
    this.podCount = PODS;
    this.podR = R + 0.12;
    this.hubY = hubY;
    this.podIM = new THREE.InstancedMesh(Art.sphere(0.56, 12, 9), this.podMat, PODS);
    this.podFloorIM = new THREE.InstancedMesh(Art.cyl(0.58, 0.58, 0.1, 12), steelDark, PODS);
    this.podIM.castShadow = true;
    this.podIM.frustumCulled = false;
    this.podFloorIM.frustumCulled = false;
    if (THREE.DynamicDrawUsage) {
      this.podIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.podFloorIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    this.group.add(this.podIM, this.podFloorIM);
    this._podM = new THREE.Matrix4();
    this._podQ = new THREE.Quaternion();
    this._podP = new THREE.Vector3();
    this._podS = new THREE.Vector3(1, 0.82, 1.5);
    this._podS2 = new THREE.Vector3(1, 1, 1);

    // A-frame legs (river side) + tension cables (land side), built with the
    // point-to-point strut helper so the geometry can never drift out of line
    for (let s = -1; s <= 1; s += 2) {
      this.group.add(strut(steel, s * 2.9, 0.5, 4.3, s * 0.55, hubY, 0.9, 0.34, 10));
      this.group.add(strut(steelDark, s * 2.4, 0.5, -5.0, s * 0.5, hubY, -0.8, 0.1, 6));
      this.group.add(mesh(Art.box(1.8, 0.7, 1.8), stone, s * 2.9, 0.5, 4.3, true, true));
      this.group.add(mesh(Art.box(1.3, 0.5, 1.3), stone, s * 2.4, 0.5, -5.0, true, true));
    }
    // cross brace between the legs
    this.group.add(strut(steel, -2.4, 4.6, 2.6, 2.4, 4.6, 2.6, 0.16, 6));

    // boarding jetty
    this.group.add(mesh(Art.box(5.2, 0.3, 2.6), stone, 0, 1.05, 4.4, true, true));

    const light = new THREE.PointLight(0x7fd8ff, 0, 42, 2);
    light.position.set(0, hubY, 0);
    NL.light(light, 2.2);
    this.group.add(light);
    this.hubGlow = Art.glowSprite(0x8fe4ff, 15, 0);
    this.hubGlow.position.set(0, hubY, 0);
    NL.fade(this.hubGlow.material, 0.6);
    this.group.add(this.hubGlow);

    this.angle = 0;
    this._c = new THREE.Color();
  }

  LondonEye.prototype.update = function (dt, elapsed, ctx) {
    this.angle += dt * 0.14;                       // ~45s per revolution
    this.wheel.rotation.z = this.angle;
    // pods ride the rim but never rotate -> they stay perfectly level
    for (let i = 0; i < this.podCount; i++) {
      const a = (i / this.podCount) * TAU + this.angle;
      const px = Math.cos(a) * this.podR, py = this.hubY + Math.sin(a) * this.podR;
      this._podP.set(px, py, 0);
      this._podM.compose(this._podP, this._podQ, this._podS);
      this.podIM.setMatrixAt(i, this._podM);
      this._podP.set(px, py - 0.44, 0);
      this._podM.compose(this._podP, this._podQ, this._podS2);
      this.podFloorIM.setMatrixAt(i, this._podM);
    }
    this.podIM.instanceMatrix.needsUpdate = true;
    this.podFloorIM.instanceMatrix.needsUpdate = true;
    // famous slow colour wash on the rim after dark
    const k = ctx.dayNight.lightsOn;
    if (k > 0.02) {
      const hue = (elapsed * 0.035) % 1;
      this._c.setHSL(0.52 + 0.18 * Math.sin(hue * TAU), 0.85, 0.6);
      this.rimMat.emissive.copy(this._c);
      this.podMat.emissive.copy(this._c).lerp(WHITE(), 0.45);
    }
  };

  /* ================================================================== */
  /* TOWER BRIDGE                                                        */
  /* ================================================================== */
  function TowerBridge (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    const NL = LDN.NightLights;
    this.group = new THREE.Group();

    // Sit on the river and span across it. With rotation.y = river heading,
    // local +Z runs downstream and local +X crosses the water.
    const u = 0.62;
    const p = LDN.River.at(u, {});
    this.u = u;
    const ang = Math.atan2(p.tx, p.tz);            // river direction
    this.group.position.set(p.x, 0, p.z);
    this.group.rotation.y = ang;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const worldAt = function (lx, lz) { return { x: p.x + lx * ca + lz * sa, z: p.z - lx * sa + lz * ca }; };

    const stoneA = Art.toon(0xe3d6bb, { ramp: 'four', map: Art.tex.brick });
    const stoneB = Art.toon(0xcbbb9c, { ramp: 'four' });
    const roofM = Art.toon(0x5b6a86, { ramp: 'four' });
    const goldM = Art.toon(PAL.gold, { ramp: 'three' });
    const blueM = Art.toon(PAL.bridgeBlue, { ramp: 'three' });
    const lightBlue = Art.toon(PAL.bridgeLight, { ramp: 'three' });
    const deckM = Art.toon(0x6e6a63, { ramp: 'four', map: Art.tex.plank });
    this.winMat = Art.toon(0x3f5278, { ramp: 'flat', emissive: PAL.window, emissiveIntensity: 0 });
    NL.emissive(this.winMat, 1.2, 0.04);
    this.lampMat = Art.toon(0xfff3d6, { ramp: 'flat', emissive: 0xffd58f, emissiveIntensity: 0 });
    NL.emissive(this.lampMat, 1.6, 0.05);

    const TOWER_X = 7.0, DECK_Y = 3.5;
    this.deckY = DECK_Y;

    /* repeated details are batched (turrets, windows, hangers, lamps) */
    const unitB = Art.box(1, 1, 1);
    const turretB = new Batch(Art.cyl(0.56, 0.56, 10.5, 10), stoneB);
    const turretRoofB = new Batch(Art.cone(0.74, 2.0, 10), roofM);
    const finialB = new Batch(Art.sphere(0.14, 6, 5), goldM, true, false);
    const winB = new Batch(unitB, this.winMat, false, false);
    const hangerB = new Batch(unitB, blueM, true, false);
    const lampPostB = new Batch(Art.cyl(0.08, 0.08, 1.7, 6), blueM, true, false);
    const lampB = new Batch(Art.sphere(0.22, 8, 6), this.lampMat, false, false);

    /* piers + towers */
    for (let s = -1; s <= 1; s += 2) {
      const x = s * TOWER_X;
      this.group.add(mesh(Art.box(5.0, 8.0, 6.6), stoneB, x, -0.2, 0));
      this.group.add(mesh(Art.box(5.6, 0.5, 7.2), stoneB, x, 3.9, 0));
      this.group.add(mesh(Art.box(4.2, 7.4, 5.4), stoneA, x, 7.8, 0));
      this.group.add(mesh(Art.box(4.6, 0.5, 5.8), stoneB, x, 11.7, 0));
      this.group.add(mesh(Art.box(3.6, 3.4, 4.8), stoneA, x, 13.6, 0));
      // corner turrets
      for (let a = -1; a <= 1; a += 2) {
        for (let b = -1; b <= 1; b += 2) {
          const tx = x + a * 1.85, tz = b * 2.45;
          turretB.add(tx, 9.2, tz);
          turretRoofB.add(tx, 15.4, tz);
          finialB.add(tx, 16.6, tz);
        }
      }
      // main roof + spire
      const roof = mesh(Art.cone(3.1, 4.2, 4), roofM, x, 17.4, 0);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1, 1, 1.2);
      this.group.add(roof);
      this.group.add(mesh(Art.cyl(0.08, 0.08, 1.8, 6), stoneB, x, 20.2, 0, true, false));
      // gothic windows on both faces
      for (let f = -1; f <= 1; f += 2) {
        for (let k = 0; k < 2; k++) {
          winB.add(x + (k - 0.5) * 1.8, 8.4, f * 2.72, 0, 0, 0, 0.8, 1.9, 0.14);
        }
        winB.add(x, 13.6, f * 2.45, 0, 0, 0, 2.3, 1.0, 0.14);
      }
    }

    /* high level walkways */
    const walkLen = TOWER_X * 2 - 4.2;
    for (let s = -1; s <= 1; s += 2) {
      this.group.add(mesh(Art.box(walkLen, 0.85, 1.3), lightBlue, 0, 12.3, s * 1.9));
      this.group.add(mesh(Art.box(walkLen, 0.18, 0.18), blueM, 0, 13.0, s * 1.9, true, false));
    }
    this.group.add(mesh(Art.box(walkLen, 0.4, 4.4), roofM, 0, 13.6, 0));

    /* suspension chains over the approach spans */
    const chainMat = blueM;
    const APPROACH = 7.0;                        // deck length on each side
    const deckCx = TOWER_X + APPROACH / 2 + 0.2; // centre of each approach deck
    for (let s = -1; s <= 1; s += 2) {           // river bank
      for (let w = -1; w <= 1; w += 2) {         // bridge side
        const pts = [
          new THREE.Vector3(s * (TOWER_X + APPROACH + 0.2), DECK_Y + 0.7, w * 2.4),
          new THREE.Vector3(s * (TOWER_X + APPROACH * 0.62), DECK_Y + 1.9, w * 2.4),
          new THREE.Vector3(s * (TOWER_X + APPROACH * 0.22), DECK_Y + 5.0, w * 2.4),
          new THREE.Vector3(s * TOWER_X, 11.2, w * 2.4)
        ];
        const curve = new THREE.CatmullRomCurve3(pts);
        this.group.add(mesh(new THREE.TubeGeometry(curve, 16, 0.13, 5, false), chainMat, 0, 0, 0, true, false));
        // vertical hangers down to the deck
        for (let i = 1; i < 5; i++) {
          const pt = curve.getPoint(i / 5);
          const hh = pt.y - DECK_Y;
          if (hh <= 0.1) continue;
          hangerB.add(pt.x, DECK_Y + hh / 2, pt.z, 0, 0, 0, 0.08, hh, 0.08);
        }
      }
    }

    /* approach decks, railings, lamps and ground columns */
    for (let s = -1; s <= 1; s += 2) {
      this.group.add(mesh(Art.box(APPROACH, 0.5, 5.4), deckM, s * deckCx, DECK_Y, 0));
      for (let w = -1; w <= 1; w += 2) {
        this.group.add(mesh(Art.box(APPROACH, 0.5, 0.2), lightBlue, s * deckCx, DECK_Y + 0.5, w * 2.6, true, false));
      }
      for (let k = 0; k < 2; k++) {
        const lx = s * (TOWER_X + 1.8 + k * 3.8);
        lampPostB.add(lx, DECK_Y + 1.1, 2.5);
        lampB.add(lx, DECK_Y + 2.05, 2.5);
        lampPostB.add(lx, DECK_Y + 1.1, -2.5);
        lampB.add(lx, DECK_Y + 2.05, -2.5);
      }
      // stone columns carry the far end of the deck down to the terrain
      for (let w = -1; w <= 1; w += 2) {
        const lx = s * (TOWER_X + APPROACH - 0.4), lz = w * 2.0;
        const wp = worldAt(lx, lz);
        const gy = ctx.island.height(wp.x, wp.z);
        const hh = DECK_Y - 0.3 - gy;
        if (hh > 0.4) this.group.add(mesh(Art.box(0.8, hh, 0.8), stoneB, lx, gy + hh / 2, lz));
      }
    }

    /* bascules: two leaves hinged just inside each tower */
    this.leaves = [];
    const HINGE = TOWER_X - 2.4;
    for (let s = -1; s <= 1; s += 2) {
      const pivot = new THREE.Group();
      pivot.position.set(s * HINGE, DECK_Y, 0);
      const leafLen = HINGE;
      const leaf = mesh(Art.box(leafLen, 0.45, 5.4), deckM, -s * leafLen / 2, 0, 0);
      pivot.add(leaf);
      for (let w = -1; w <= 1; w += 2) {
        pivot.add(mesh(Art.box(leafLen, 0.45, 0.2), lightBlue, -s * leafLen / 2, 0.45, w * 2.6, true, false));
      }
      this.group.add(pivot);
      this.leaves.push({ pivot: pivot, side: s });
    }

    turretB.build(this.group); turretRoofB.build(this.group); finialB.build(this.group);
    winB.build(this.group); hangerB.build(this.group);
    lampPostB.build(this.group); lampB.build(this.group);

    const light = new THREE.PointLight(0xffd79a, 0, 40, 2);
    light.position.set(0, 9, 0);
    NL.light(light, 1.8);
    this.group.add(light);
    for (let s = -1; s <= 1; s += 2) {
      const gl = Art.glowSprite(0xffe4b0, 11, 0);
      gl.position.set(s * TOWER_X, 16.8, 0);
      NL.fade(gl.material, 0.45);
      this.group.add(gl);
    }

    /* bascule state machine */
    this.open = 0;          // 0 closed .. 1 fully raised
    this.state = 'closed';
    this.timer = 6;
  }

  TowerBridge.prototype.update = function (dt, elapsed, ctx) {
    /* Open when a boat is close, hold, then close again. */
    let boatNear = false;
    if (ctx.props && ctx.props.boats) {
      for (let i = 0; i < ctx.props.boats.length; i++) {
        const b = ctx.props.boats[i];
        let d = Math.abs(b.u - this.u);
        if (d > 0.5) d = 1 - d;
        if (d < 0.085) boatNear = true;
      }
    }
    switch (this.state) {
      case 'closed':
        this.timer -= dt;
        if (boatNear && this.timer <= 0) { this.state = 'opening'; }
        break;
      case 'opening':
        if (this.open >= 0.999) { this.state = 'open'; this.timer = 3.2; }
        break;
      case 'open':
        this.timer -= dt;
        if (this.timer <= 0 && !boatNear) this.state = 'closing';
        break;
      case 'closing':
        if (this.open <= 0.001) { this.state = 'closed'; this.timer = 7; }
        break;
    }
    const target = (this.state === 'opening' || this.state === 'open') ? 1 : 0;
    this.open = M.damp(this.open, target, 1.5, dt);
    const ang = this.open * 0.63;
    for (let i = 0; i < this.leaves.length; i++) {
      const l = this.leaves[i];
      l.pivot.rotation.z = l.side > 0 ? -ang : ang;
    }
  };

  /* ================================================================== */
  /* CITY PROPS                                                          */
  /* ================================================================== */
  function CityProps (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    const NL = LDN.NightLights;
    this.group = new THREE.Group();
    const island = ctx.island;
    const rng = LDN.makeRng(CFG.SEED + 99);
    this.snowMats = [];
    this.foliageMats = [];

    /* ---- shared materials ---------------------------------------- */
    const wallMats = [
      Art.toon(PAL.cream, { ramp: 'four', map: Art.tex.brick }),
      Art.toon(PAL.brick, { ramp: 'four', map: Art.tex.brick }),
      Art.toon(0xe8d6b8, { ramp: 'four', map: Art.tex.brick }),
      Art.toon(0xcfd8e2, { ramp: 'four', map: Art.tex.brick })
    ];
    const roofMats = [
      Art.toon(PAL.roofA, { ramp: 'four' }),
      Art.toon(PAL.roofB, { ramp: 'four' }),
      Art.toon(PAL.roofC, { ramp: 'four' }),
      Art.toon(PAL.roofD, { ramp: 'four' })
    ];
    for (const m of roofMats) this.snowMats.push({ mat: m, base: m.color.clone(), k: 0.85 });
    const doorMat = Art.toon(PAL.red, { ramp: 'three' });
    const chimMat = Art.toon(0x8f6a5a, { ramp: 'four' });
    const stoneM = Art.toon(0xcfc5ae, { ramp: 'four' });
    this.snowMats.push({ mat: stoneM, base: stoneM.color.clone(), k: 0.5 });
    this.winMat = Art.toon(0x3c4c6e, { ramp: 'flat', emissive: PAL.window, emissiveIntensity: 0 });
    NL.emissive(this.winMat, 1.3, 0.05);
    this.winMat2 = Art.toon(0x3c4c6e, { ramp: 'flat', emissive: PAL.windowCool, emissiveIntensity: 0 });
    NL.emissive(this.winMat2, 0.8, 0.02);

    /* ---- batches -------------------------------------------------- */
    const unit = Art.box(1, 1, 1);
    const wallB = wallMats.map(m => new Batch(unit, m));
    const roofB = roofMats.map(m => new Batch(unit, m));
    const gableGeo = (function () {
      const s = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]);
      return new THREE.ShapeGeometry(s);
    })();
    const gableB = roofMats.map(m => new Batch(gableGeo, m, true, false));
    const winB = new Batch(Art.box(1, 1, 0.1), this.winMat, false, false);
    const winB2 = new Batch(Art.box(1, 1, 0.1), this.winMat2, false, false);
    const doorB = new Batch(Art.box(1, 1, 0.12), doorMat, false, false);
    const chimB = new Batch(unit, chimMat);

    /* ---- occupancy driven placement ------------------------------- */
    /* Landmarks reserve space first; houses/trees/props are then placed by
       rejection sampling against the river, the ring road and each other. */
    const bp = ctx.bridge ? ctx.bridge.group.position : { x: 11.5, z: 13.6 };
    const taken = [
      { x: 0, z: 0, r: 10.5 },                     // Big Ben plaza
      { x: -8.5, z: 27, r: 11 },                   // London Eye
      { x: bp.x, z: bp.z, r: 9 },                  // Tower Bridge core
      { x: bp.x * 0.45, z: bp.z * 0.45, r: 6 },    // its southern approach
      { x: bp.x * 1.5, z: bp.z * 1.5, r: 6 }       // its northern approach
    ];
    const free = (x, z, r) => {
      for (let i = 0; i < taken.length; i++) {
        const t = taken[i];
        if ((x - t.x) * (x - t.x) + (z - t.z) * (z - t.z) < (r + t.r) * (r + t.r)) return false;
      }
      return true;
    };
    const place = (opts) => {
      const minY = opts.minY === undefined ? 0.9 : opts.minY;
      const roadGap = opts.road === undefined ? 3.2 : opts.road;
      for (let tries = 0; tries < 90; tries++) {
        const a = rng() * TAU;
        const rad = M.lerp(opts.rMin, opts.rMax, Math.sqrt(rng()));
        const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
        if (LDN.River.dist(x, z) < opts.river) continue;
        if (Math.abs(rad - CFG.ROAD_R) < roadGap) continue;
        if (!free(x, z, opts.r)) continue;
        const y = island.height(x, z);
        if (y < minY) continue;
        taken.push({ x: x, z: z, r: opts.r });
        return { x: x, z: z, y: y, a: a };
      }
      return null;
    };

    /* ---- two modern skyline silhouettes: the Gherkin and the Shard --
       Placed before the houses so these larger footprints get first pick. */
    const glassTower = Art.toon(0x9ccfe0, { ramp: 'three', emissive: 0x63c9ff, emissiveIntensity: 0 });
    NL.emissive(glassTower, 0.75);
    const steelTrim = Art.toon(0xb9c6d2, { ramp: 'four' });
    this.towers = 0;
    const gh = place({ rMin: 13, rMax: 26, river: 8.5, r: 4.6, minY: 0.95 });
    if (gh) {
      const H = 11;
      const egg = mesh(Art.sphere(1, 18, 14), glassTower, gh.x, gh.y + H * 0.52, gh.z);
      egg.scale.set(2.25, H * 0.55, 2.25);           // 30 St Mary Axe, cartoon scale
      this.group.add(egg);
      this.group.add(mesh(Art.sphere(0.5, 12, 9), glassTower, gh.x, gh.y + H + 0.3, gh.z, true, false));
      this.group.add(mesh(Art.cyl(2.5, 2.8, 0.6, 18), stoneM, gh.x, gh.y + 0.3, gh.z));
      for (let r2 = 0; r2 < 3; r2++) {
        // belt courses follow the egg's silhouette
        const dy = 2.6 + r2 * 3.0;
        const rr = 2.3 * Math.sqrt(Math.max(0.04, 1 - Math.pow((dy - H * 0.52) / (H * 0.55), 2)));
        const ring = mesh(Art.torus(1, 0.07, 5, 24), steelTrim, gh.x, gh.y + dy, gh.z, true, false);
        ring.rotation.x = Math.PI / 2;
        ring.scale.set(rr, rr, 1);
        this.group.add(ring);
      }
      this.towers++;
    }
    const sd = place({ rMin: 13, rMax: 27, river: 8.5, r: 4.2, minY: 0.95 });
    if (sd) {
      const H = 15.5;
      const spike = mesh(Art.cyl(0.07, 2.1, H, 4), glassTower, sd.x, sd.y + H / 2, sd.z);
      spike.rotation.y = 0.45;                       // the Shard
      this.group.add(spike);
      const sdBase = mesh(Art.cyl(2.3, 2.5, 0.6, 4), stoneM, sd.x, sd.y + 0.3, sd.z);
      sdBase.rotation.y = 0.45;
      this.group.add(sdBase);
      for (let k = 0; k < 4; k++) {
        const dy = 3.0 + k * 3.2;
        const w2 = 2.0 * (1 - dy / (H * 1.08));
        const band = mesh(Art.box(1, 0.16, 1), steelTrim, sd.x, sd.y + dy, sd.z, true, false);
        band.rotation.y = 0.45;
        band.scale.set(w2 * 2, 1, w2 * 2);
        this.group.add(band);
      }
      this.towers++;
    }

    /* ---- houses --------------------------------------------------- */
    this.houses = 0;
    for (let i = 0; i < 22; i++) {
      const p = place({ rMin: 10.5, rMax: 30, river: 8.0, r: 3.3, minY: 0.95 });
      if (!p) continue;
      const w = rng.range(3.0, 4.6), d = rng.range(2.8, 4.0), h = rng.range(3.0, 5.4);
      const yaw = Math.atan2(-p.x, -p.z) + rng.range(-0.5, 0.5);   // face the centre
      const v = rng.int(0, 3);
      const y0 = p.y - 0.25;
      wallB[v].add(p.x, y0 + h / 2, p.z, 0, yaw, 0, w, h, d);
      // gable roof = two slanted slabs + two flat gable ends
      const rh = rng.range(1.2, 1.9);
      const slope = Math.atan2(rh, w / 2);
      const slabLen = Math.sqrt(rh * rh + (w / 2) * (w / 2)) * 1.06;
      for (let s = -1; s <= 1; s += 2) {
        const ox = s * (w / 4), oy = h + rh / 2;
        const wx = p.x + Math.cos(yaw) * ox, wz = p.z - Math.sin(yaw) * ox;
        roofB[v].add(wx, y0 + oy, wz, 0, yaw, s * -slope, slabLen, 0.22, d * 1.1);
      }
      for (let s = -1; s <= 1; s += 2) {
        const oz = s * d / 2;
        const gx = p.x + Math.sin(yaw) * oz, gz = p.z + Math.cos(yaw) * oz;
        gableB[v].add(gx, y0 + h, gz, 0, yaw + (s > 0 ? 0 : Math.PI), 0, w, rh, 1);
      }
      // chimney
      chimB.add(p.x + Math.cos(yaw) * w * 0.28, y0 + h + rh * 0.9, p.z - Math.sin(yaw) * w * 0.28,
        0, yaw, 0, 0.5, 1.6, 0.5);
      // door + windows on the facing side
      const fz = d / 2 + 0.06;
      const fx = Math.sin(yaw) * fz, fzz = Math.cos(yaw) * fz;
      doorB.add(p.x + fx, y0 + 0.6, p.z + fzz, 0, yaw, 0, 0.7, 1.2, 1);
      const rows = h > 4.2 ? 2 : 1;
      for (let r2 = 0; r2 < rows; r2++) {
        for (let c = -1; c <= 1; c += 2) {
          const ox = c * w * 0.28;
          const bx = p.x + Math.cos(yaw) * ox + fx, bz = p.z - Math.sin(yaw) * ox + fzz;
          const B = rng() < 0.75 ? winB : winB2;
          B.add(bx, y0 + 1.5 + r2 * 1.5, bz, 0, yaw, 0, 0.62, 0.8, 1);
        }
      }
      this.houses++;
    }
    wallB.forEach(b => b.build(this.group));
    roofB.forEach(b => b.build(this.group));
    gableB.forEach(b => b.build(this.group));
    winB.build(this.group); winB2.build(this.group); doorB.build(this.group); chimB.build(this.group);

    /* ---- trees ---------------------------------------------------- */
    const trunkMat = Art.toon(PAL.trunk, { ramp: 'four' });
    this.foliageMats = [
      Art.toon(PAL.grassA, { ramp: 'three', flat: true }),
      Art.toon(PAL.grassB, { ramp: 'three', flat: true }),
      Art.toon(PAL.grassC, { ramp: 'three', flat: true })
    ];
    const trunkB = new Batch(Art.cyl(0.18, 0.3, 1, 7), trunkMat);
    const foliageB = this.foliageMats.map(m => new Batch(Art.ico(1, 0), m));
    const pineB = this.foliageMats.map(m => new Batch(Art.cone(1, 1, 8), m));
    this.trees = 0;
    for (let i = 0; i < 46; i++) {
      const p = place({ rMin: 9, rMax: 32, river: 6.0, r: 1.55, road: 2.5, minY: 0.8 });
      if (!p) continue;
      const v = rng.int(0, 2);
      const th = rng.range(1.8, 3.4);
      trunkB.add(p.x, p.y + th / 2 - 0.2, p.z, 0, rng() * TAU, 0, 1, th, 1);
      if (rng() < 0.26) {                   // conifer
        const ph = rng.range(3.2, 5.2), pr = rng.range(1.1, 1.7);
        pineB[v].add(p.x, p.y + th * 0.6 + ph / 2, p.z, 0, rng() * TAU, 0, pr, ph, pr);
        pineB[v].add(p.x, p.y + th * 0.6 + ph * 0.1, p.z, 0, rng() * TAU, 0, pr * 1.25, ph * 0.6, pr * 1.25);
      } else {                              // broadleaf: 2-3 puffs
        const n = rng.int(2, 3);
        for (let k = 0; k < n; k++) {
          const s = rng.range(1.0, 1.75);
          foliageB[v].add(
            p.x + rng.range(-0.7, 0.7), p.y + th + rng.range(-0.1, 0.9), p.z + rng.range(-0.7, 0.7),
            rng() * TAU, rng() * TAU, rng() * TAU, s, s * rng.range(0.8, 1.05), s);
        }
      }
      this.trees++;
    }
    trunkB.build(this.group);
    foliageB.forEach(b => b.build(this.group));
    pineB.forEach(b => b.build(this.group));

    /* ---- hedges + benches ----------------------------------------- */
    const hedgeB = new Batch(Art.box(1, 1, 1), this.foliageMats[1]);
    const benchMat = Art.toon(0x8a6a4e, { ramp: 'four' });
    const benchB = new Batch(Art.box(1, 1, 1), benchMat);
    for (let i = 0; i < 9; i++) {
      const p = place({ rMin: 10, rMax: 30, river: 6.0, r: 1.6, road: 2.4, minY: 0.9 });
      if (!p) continue;
      hedgeB.add(p.x, p.y + 0.45, p.z, 0, rng() * TAU, 0, rng.range(2.2, 4.4), 0.9, 0.8);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const r = CFG.PLAZA_R + 1.6;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = island.height(x, z);
      benchB.add(x, y + 0.45, z, 0, -a, 0, 1.5, 0.18, 0.55);
      benchB.add(x, y + 0.25, z, 0, -a, 0, 1.4, 0.4, 0.12);
    }
    hedgeB.build(this.group);
    benchB.build(this.group);

    /* ---- ring road + bridges over the river ----------------------- */
    this.roadMat = Art.toon(PAL.asphalt, { ramp: 'four' });
    this.snowMats.push({ mat: this.roadMat, base: this.roadMat.color.clone(), k: 0.6 });
    const roadGeo = new THREE.RingGeometry(CFG.ROAD_R - CFG.ROAD_HALF, CFG.ROAD_R + CFG.ROAD_HALF, 96, 1);
    const road = mesh(roadGeo, this.roadMat, 0, 1.33, 0, false, true);
    road.rotation.x = -Math.PI / 2;
    this.group.add(road);
    // dashes
    const dashB = new Batch(Art.box(1, 0.04, 0.16), Art.basic(PAL.line), false, false);
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * TAU;
      const x = Math.cos(a) * CFG.ROAD_R, z = Math.sin(a) * CFG.ROAD_R;
      if (LDN.River.dist(x, z) < CFG.RIVER_HALF + 2.5) continue;
      dashB.add(x, 1.37, z, 0, -a + Math.PI / 2, 0, 1.1, 1, 1);
    }
    dashB.build(this.group);

    // little stone bridges where the road crosses the Thames
    this.roadBridges = [];
    let inRun = false, runStart = 0;
    for (let i = 0; i <= 180; i++) {
      const a = (i / 180) * TAU;
      const x = Math.cos(a) * CFG.ROAD_R, z = Math.sin(a) * CFG.ROAD_R;
      const near = LDN.River.dist(x, z) < CFG.RIVER_HALF + 3.0;
      if (near && !inRun) { inRun = true; runStart = a; }
      if ((!near || i === 180) && inRun) {
        inRun = false;
        const mid = (runStart + a) / 2;
        this.roadBridges.push(mid);
        const bx = Math.cos(mid) * CFG.ROAD_R, bz = Math.sin(mid) * CFG.ROAD_R;
        const len = (a - runStart) * CFG.ROAD_R + 5;
        const deck = mesh(Art.box(len, 0.5, CFG.ROAD_HALF * 2 + 0.6), stoneM, bx, 1.75, bz);
        deck.rotation.y = -mid + Math.PI / 2;
        this.group.add(deck);
        for (let s = -1; s <= 1; s += 2) {
          const rail = mesh(Art.box(len, 0.5, 0.22), stoneM, bx, 2.2, bz);
          rail.rotation.y = -mid + Math.PI / 2;
          rail.position.x += Math.cos(mid) * s * (CFG.ROAD_HALF + 0.2);
          rail.position.z += Math.sin(mid) * s * (CFG.ROAD_HALF + 0.2);
          this.group.add(rail);
        }
        // arch under the deck, bored along the radial direction so the river
        // appears to flow through it
        const L = CFG.ROAD_HALF + 0.6;
        this.group.add(strut(stoneM,
          bx - Math.cos(mid) * L, 0.35, bz - Math.sin(mid) * L,
          bx + Math.cos(mid) * L, 0.35, bz + Math.sin(mid) * L,
          1.35, 14, true));
      }
    }

    /* ---- street lamps -------------------------------------------- */
    const poleMat = Art.toon(0x3a4050, { ramp: 'four' });
    const poleB = new Batch(Art.cyl(0.07, 0.11, 1, 6), poleMat);
    this.lampMat = Art.toon(0xfff6e0, { ramp: 'flat', emissive: 0xffce7a, emissiveIntensity: 0 });
    NL.emissive(this.lampMat, 1.8, 0.07);
    const lampB = new Batch(Art.sphere(0.23, 8, 6), this.lampMat, false, false);
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * TAU + 0.07;
      const side = i % 2 ? 1 : -1;
      const r = CFG.ROAD_R + side * (CFG.ROAD_HALF + 0.75);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (LDN.River.dist(x, z) < CFG.RIVER_HALF + 3.4) continue;
      const y = island.height(x, z);
      poleB.add(x, y + 1.5, z, 0, 0, 0, 1, 3.0, 1);
      lampB.add(x, y + 3.1, z);
    }
    // plaza lamps
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.4;
      const x = Math.cos(a) * (CFG.PLAZA_R - 0.8), z = Math.sin(a) * (CFG.PLAZA_R - 0.8);
      poleB.add(x, 1.6 + 1.5, z, 0, 0, 0, 1, 3.0, 1);
      lampB.add(x, 1.6 + 3.1, z);
    }
    poleB.build(this.group);
    lampB.build(this.group);

    /* ---- phone boxes + post boxes --------------------------------- */
    const redMat = Art.toon(PAL.red, { ramp: 'four' });
    const glassMat = Art.toon(0xbfe0ee, { ramp: 'flat', emissive: 0x9fd8ff, emissiveIntensity: 0 });
    NL.emissive(glassMat, 0.9);
    const boxB = new Batch(Art.box(1, 1, 1), redMat);
    const glassB = new Batch(Art.box(1, 1, 1), glassMat, false, false);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 1.1;
      const r = CFG.ROAD_R - CFG.ROAD_HALF - 1.5;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (LDN.River.dist(x, z) < CFG.RIVER_HALF + 3.5) continue;
      const y = island.height(x, z);
      boxB.add(x, y + 1.25, z, 0, -a, 0, 1.0, 2.5, 1.0);
      boxB.add(x, y + 2.62, z, 0, -a, 0, 1.15, 0.25, 1.15);
      glassB.add(x, y + 1.45, z, 0, -a, 0, 0.82, 1.5, 1.06);
    }
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + 0.5;
      const r = CFG.ROAD_R + CFG.ROAD_HALF + 1.4;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (LDN.River.dist(x, z) < CFG.RIVER_HALF + 3.5) continue;
      const y = island.height(x, z);
      boxB.add(x, y + 0.75, z, 0, 0, 0, 0.85, 1.5, 0.85);
      boxB.add(x, y + 1.6, z, 0, 0, 0, 0.95, 0.3, 0.95);
    }
    boxB.build(this.group);
    glassB.build(this.group);

    /* ---- fountain in the plaza ------------------------------------ */
    const fx = 0, fz = -4.6;
    this.group.add(mesh(Art.cyl(1.9, 2.1, 0.7, 20), stoneM, fx, 1.85, fz));
    this.group.add(mesh(Art.cyl(1.7, 1.7, 0.12, 20), Art.toon(PAL.water, { ramp: 'three' }), fx, 2.2, fz, false, false));
    this.group.add(mesh(Art.cyl(0.22, 0.3, 1.2, 10), stoneM, fx, 2.7, fz));
    this.fountainTop = mesh(Art.sphere(0.5, 10, 8), Art.toon(0xbfe8ff, { ramp: 'three', transparent: true, opacity: 0.8 }), fx, 3.5, fz, false, false);
    this.group.add(this.fountainTop);

    /* ---- vehicles -------------------------------------------------- */
    this.buses = [];
    for (let i = 0; i < 2; i++) {
      const bus = this._makeBus(Art, redMat);
      this.group.add(bus.group);
      this.buses.push({ obj: bus, angle: i * Math.PI + 0.6, speed: 0.052 * (i ? 1 : 1), headlights: bus.headlights });
    }
    this.cabs = [];
    const cabMat = Art.toon(0x2b2f3a, { ramp: 'four' });
    for (let i = 0; i < 2; i++) {
      const cab = this._makeCab(Art, cabMat);
      this.group.add(cab.group);
      this.cabs.push({ obj: cab, angle: i * 2.1 + 3.1, speed: -0.075 });
    }

    /* ---- boats on the Thames -------------------------------------- */
    this.boats = [];
    const hullMat = Art.toon(0xe4e9ee, { ramp: 'four' });
    const hullMat2 = Art.toon(0x9c5f46, { ramp: 'four' });
    for (let i = 0; i < 2; i++) {
      const boat = this._makeBoat(Art, i ? hullMat2 : hullMat, redMat);
      this.group.add(boat.group);
      this.boats.push({ obj: boat, u: i * 0.42 + 0.1, speed: 0.021 });
    }
  }

  CityProps.prototype._makeBus = function (Art, redMat) {
    const THREE = window.THREE;
    const g = new THREE.Group();
    const dark = Art.toon(0x24272f, { ramp: 'four' });
    const glass = this.winMat2;
    g.add(mesh(Art.box(3.6, 1.5, 1.8), redMat, 0, 1.0, 0));
    g.add(mesh(Art.box(3.4, 1.3, 1.75), redMat, 0, 2.3, 0));
    g.add(mesh(Art.box(3.5, 0.12, 1.85), dark, 0, 1.78, 0, true, false));
    for (let s = -1; s <= 1; s += 2) {
      g.add(mesh(Art.box(2.9, 0.55, 0.06), glass, 0, 2.5, s * 0.9, false, false));
      g.add(mesh(Art.box(2.6, 0.5, 0.06), glass, 0.2, 1.3, s * 0.92, false, false));
    }
    g.add(mesh(Art.box(0.08, 0.7, 1.5), glass, 1.82, 1.25, 0, false, false));
    for (let s = -1; s <= 1; s += 2) {
      for (let f = -1; f <= 1; f += 2) {
        const w = mesh(Art.cyl(0.34, 0.34, 0.22, 10), dark, f * 1.15, 0.36, s * 0.86, true, false);
        w.rotation.x = Math.PI / 2;
        g.add(w);
      }
    }
    const heads = [];
    for (let s = -1; s <= 1; s += 2) {
      const hl = Art.glowSprite(0xfff0c0, 2.4, 0);
      hl.position.set(1.9, 0.9, s * 0.6);
      LDN.NightLights.fade(hl.material, 0.75);
      g.add(hl);
      heads.push(hl);
    }
    return { group: g, headlights: heads };
  };

  CityProps.prototype._makeCab = function (Art, bodyMat) {
    const THREE = window.THREE;
    const g = new THREE.Group();
    const dark = Art.toon(0x1d1f26, { ramp: 'four' });
    g.add(mesh(Art.box(2.4, 0.9, 1.4), bodyMat, 0, 0.75, 0));
    g.add(mesh(Art.box(1.5, 0.7, 1.3), bodyMat, -0.15, 1.45, 0));
    g.add(mesh(Art.box(1.3, 0.42, 1.34), this.winMat2, -0.15, 1.5, 0, false, false));
    for (let s = -1; s <= 1; s += 2) {
      for (let f = -1; f <= 1; f += 2) {
        const w = mesh(Art.cyl(0.26, 0.26, 0.18, 10), dark, f * 0.78, 0.28, s * 0.68, true, false);
        w.rotation.x = Math.PI / 2;
        g.add(w);
      }
    }
    const hl = Art.glowSprite(0xfff0c0, 1.9, 0);
    hl.position.set(1.3, 0.7, 0);
    LDN.NightLights.fade(hl.material, 0.65);
    g.add(hl);
    return { group: g };
  };

  CityProps.prototype._makeBoat = function (Art, hullMat, redMat) {
    const THREE = window.THREE;
    const g = new THREE.Group();
    g.add(mesh(Art.box(3.4, 0.7, 1.4), hullMat, 0, 0.35, 0));
    const bow = mesh(Art.cone(0.72, 1.5, 4), hullMat, 2.05, 0.35, 0, true, false);
    bow.rotation.z = -Math.PI / 2;      // pyramid prow pointing forward (+X)
    bow.scale.set(1, 1, 0.95);
    g.add(bow);
    g.add(mesh(Art.box(1.5, 0.75, 1.1), Art.toon(0xf2f5f8, { ramp: 'four' }), -0.3, 1.05, 0));
    g.add(mesh(Art.box(1.3, 0.34, 1.14), this.winMat2, -0.3, 1.15, 0, false, false));
    g.add(mesh(Art.cyl(0.06, 0.06, 1.8, 6), redMat, -1.3, 1.6, 0, true, false));
    const lamp = Art.glowSprite(0xffe3a0, 2.2, 0);
    lamp.position.set(-1.3, 2.4, 0);
    LDN.NightLights.fade(lamp.material, 0.7);
    g.add(lamp);
    return { group: g };
  };

  CityProps.prototype.applyStyle = function (style) {
    for (let i = 0; i < this.foliageMats.length; i++) this.foliageMats[i].color.copy(style.foliage[i]);
    const white = CityProps._white || (CityProps._white = new window.THREE.Color(0xffffff));
    for (let i = 0; i < this.snowMats.length; i++) {
      const s = this.snowMats[i];
      s.mat.color.copy(s.base).lerp(white, style.snowAmount * s.k);
    }
  };

  /* A vehicle follows the ring road, noses into the direction of travel and
     bumps up as it crosses one of the little stone river bridges. */
  CityProps.prototype._drive = function (v, radius, dt, elapsed) {
    v.angle += v.speed * dt;
    const g = v.obj.group;
    let y = 1.33;
    for (let i = 0; i < this.roadBridges.length; i++) {
      const d = Math.abs(((v.angle - this.roadBridges[i] + Math.PI * 3) % TAU) - Math.PI);
      y += 0.45 * Math.max(0, 1 - d / 0.22);
    }
    g.position.set(Math.cos(v.angle) * radius,
      y + Math.sin(elapsed * 9 + v.angle) * 0.02,
      Math.sin(v.angle) * radius);
    g.rotation.y = -v.angle + Math.PI / 2;
  };

  CityProps.prototype.update = function (dt, elapsed, ctx) {
    for (let i = 0; i < this.buses.length; i++) this._drive(this.buses[i], CFG.ROAD_R - 0.75, dt, elapsed);
    for (let i = 0; i < this.cabs.length; i++) this._drive(this.cabs[i], CFG.ROAD_R + 0.75, dt, elapsed);

    /* boats sail the Thames; they slow down if the bascules are still down */
    for (let i = 0; i < this.boats.length; i++) {
      const b = this.boats[i];
      let gate = 1;
      if (ctx.bridge) {
        let d = Math.abs(b.u - ctx.bridge.u);
        if (d > 0.5) d = 1 - d;
        if (d < 0.05 && ctx.bridge.open < 0.75) gate = 0.08;
      }
      b.u = (b.u + b.speed * dt * gate) % 1;
      const p = LDN.River.at(b.u, this._bp || (this._bp = {}));
      const r = Math.sqrt(p.x * p.x + p.z * p.z);
      b.obj.group.visible = r < CFG.ISLAND_R + 1;
      b.obj.group.position.set(p.x, CFG.WATER_Y + 0.08 + Math.sin(elapsed * 1.6 + i * 2) * 0.07, p.z);
      b.obj.group.rotation.y = Math.atan2(p.tx, p.tz);
      b.obj.group.rotation.z = Math.sin(elapsed * 1.2 + i) * 0.035;
    }

    /* fountain plume */
    if (this.fountainTop) {
      const s = 1 + Math.sin(elapsed * 2.4) * 0.09;
      this.fountainTop.scale.set(s, 1 / s, s);
      this.fountainTop.position.y = 3.45 + Math.sin(elapsed * 2.4) * 0.07;
    }
  };

  /* ================================================================== */
  /* CLOUDS                                                             */
  /* ================================================================== */
  function Clouds (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    this.group = new THREE.Group();
    const rng = LDN.makeRng(CFG.SEED + 303);
    this.mat = Art.toon(PAL.cloud, { ramp: 'three', flat: true });
    this.puffs = [];
    this.clouds = [];
    const N = 11;
    let total = 0;
    const spec = [];
    for (let i = 0; i < N; i++) {
      const puffs = rng.int(4, 7);
      const c = {
        radius: rng.range(46, 150),
        angle: rng() * TAU,
        speed: rng.range(0.008, 0.026) * (rng() < 0.5 ? -1 : 1),
        y: rng.range(-26, 42),
        scale: rng.range(0.8, 2.1),
        bob: rng.range(0.6, 2.2),
        phase: rng() * TAU,
        first: total, count: puffs
      };
      for (let p = 0; p < puffs; p++) {
        spec.push({
          dx: rng.range(-3.4, 3.4), dy: rng.range(-0.7, 0.9), dz: rng.range(-2.2, 2.2),
          s: rng.range(1.5, 3.1), sy: rng.range(0.6, 0.95),
          rx: rng() * TAU, ry: rng() * TAU
        });
      }
      total += puffs;
      this.clouds.push(c);
    }
    this.spec = spec;
    this.im = new THREE.InstancedMesh(Art.ico(1, 1), this.mat, total);
    this.im.frustumCulled = false;
    this.im.castShadow = false;
    this.im.receiveShadow = false;
    this.group.add(this.im);
    this._m4 = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  Clouds.prototype.update = function (dt, elapsed) {
    const spec = this.spec;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.angle += c.speed * dt;
      const cx = Math.cos(c.angle) * c.radius;
      const cz = Math.sin(c.angle) * c.radius;
      const cy = c.y + Math.sin(elapsed * 0.18 + c.phase) * c.bob;
      for (let p = 0; p < c.count; p++) {
        const s = spec[c.first + p];
        this._p.set(cx + s.dx * c.scale, cy + s.dy * c.scale, cz + s.dz * c.scale);
        this._e.set(s.rx, s.ry + c.angle, 0);
        this._q.setFromEuler(this._e);
        const sc = s.s * c.scale;
        this._s.set(sc, sc * s.sy, sc);
        this._m4.compose(this._p, this._q, this._s);
        this.im.setMatrixAt(c.first + p, this._m4);
      }
    }
    this.im.instanceMatrix.needsUpdate = true;
  };

  /* ================================================================== */
  /* BIRDS                                                              */
  /* ================================================================== */
  function Birds (ctx) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    this.group = new THREE.Group();
    const shape = new THREE.Shape([
      new THREE.Vector2(-1, 0), new THREE.Vector2(-0.42, 0.26), new THREE.Vector2(0, 0.06),
      new THREE.Vector2(0.42, 0.26), new THREE.Vector2(1, 0), new THREE.Vector2(0, -0.2)
    ]);
    const geo = new THREE.ShapeGeometry(shape);
    this.mat = Art.toon(0x4a5366, { ramp: 'flat', side: THREE.DoubleSide });
    this.N = 9;
    this.im = new THREE.InstancedMesh(geo, this.mat, this.N);
    this.im.frustumCulled = false;
    this.group.add(this.im);
    LDN.NightLights.dayOnly(this.im);
    const rng = LDN.makeRng(CFG.SEED + 808);
    this.birds = [];
    for (let i = 0; i < this.N; i++) {
      this.birds.push({
        radius: rng.range(22, 42), angle: rng() * TAU, speed: rng.range(0.16, 0.3),
        y: rng.range(13, 26), bob: rng.range(0.5, 1.6), phase: rng() * TAU,
        scale: rng.range(0.5, 0.95), flap: rng.range(9, 14)
      });
    }
    this._m4 = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  Birds.prototype.update = function (dt, elapsed) {
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      b.angle += b.speed * dt;
      this._p.set(Math.cos(b.angle) * b.radius, b.y + Math.sin(elapsed * 0.5 + b.phase) * b.bob, Math.sin(b.angle) * b.radius);
      /* The silhouette lies in its local XY plane with the nose at +Y.
         rot.x ~ -90deg lays it flat (seen from above) and rot.y = PI - angle
         turns the nose onto the circular flight path's tangent. */
      this._e.set(-1.34, Math.PI - b.angle, 0);
      this._q.setFromEuler(this._e);
      const flap = 0.45 + 0.55 * Math.abs(Math.sin(elapsed * b.flap + b.phase));
      this._s.set(b.scale, b.scale * flap, b.scale);
      this._m4.compose(this._p, this._q, this._s);
      this.im.setMatrixAt(i, this._m4);
    }
    this.im.instanceMatrix.needsUpdate = true;
  };

  /* ================================================================== */
  /* WORLD                                                              */
  /* ================================================================== */
  function World (scene) {
    const THREE = window.THREE;
    this.scene = scene;
    this.root = new THREE.Group();
    this.floating = new THREE.Group();     // everything that bobs with the island
    this.root.add(this.floating);
    scene.add(this.root);

    const ctx = { };
    this.island = new Island(ctx);
    ctx.island = this.island;
    this.bigBen = new BigBen(ctx);
    this.eye = new LondonEye(ctx);
    this.bridge = new TowerBridge(ctx);
    ctx.bridge = this.bridge;            // props avoid the bridge footprint
    this.props = new CityProps(ctx);
    this.clouds = new Clouds(ctx);
    this.birds = new Birds(ctx);

    this.floating.add(this.island.group, this.bigBen.group, this.eye.group, this.bridge.group, this.props.group);
    this.root.add(this.clouds.group, this.birds.group);
  }

  World.prototype.applyStyle = function (style, force) {
    this.island.applyStyle(style, force);
    this.props.applyStyle(style);
  };

  World.prototype.update = function (dt, elapsed, ctx) {
    ctx.island = this.island;
    ctx.props = this.props;
    ctx.bridge = this.bridge;
    /* island float: slow vertical bob + a barely perceptible tilt */
    this.floating.position.y = Math.sin(elapsed * 0.42) * 0.55;
    this.floating.rotation.z = Math.sin(elapsed * 0.31) * 0.005;
    this.floating.rotation.x = Math.cos(elapsed * 0.27) * 0.005;

    this.island.update(dt, elapsed, ctx);
    this.bigBen.update(dt, elapsed, ctx);
    this.eye.update(dt, elapsed, ctx);
    this.bridge.update(dt, elapsed, ctx);
    this.props.update(dt, elapsed, ctx);
    this.clouds.update(dt, elapsed);
    this.birds.update(dt, elapsed);
  };

  LDN.World = World;
  LDN.Island = Island;
  LDN.BigBen = BigBen;
  LDN.LondonEye = LondonEye;
  LDN.TowerBridge = TowerBridge;
  LDN.CityProps = CityProps;
  LDN.Clouds = Clouds;
  LDN.Birds = Birds;
})(window.LDN);
