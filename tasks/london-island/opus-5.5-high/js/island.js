'use strict';
/* =========================================================================
 * island.js — Island
 *
 *   root ─┬─ float (bobbing group: everything that sits on the island)
 *         │    ├─ grass slab with "dripping" scalloped edge
 *         │    ├─ soil slab + faceted rocky underside (vertex-coloured strata)
 *         │    ├─ River Thames (animated vertex waves) + embankments + foam
 *         │    ├─ east waterfall pouring off the rim (scrolling texture)
 *         │    └─ road loop (ribbon geometry along a closed Catmull-Rom curve)
 *         └─ satellite islets & floating pebbles (independent bobbing)
 *
 * The rim is not a perfect circle: radiusAt(θ) adds a few low-frequency
 * sines so the island reads as hand-made. All rim-dependent geometry
 * (river ends, embankments, waterfall) queries the same function.
 * ========================================================================= */

const ISLAND_R = 16;
const RIVER = { z: 4, width: 5, west: -12.4 };

class Island {
  static radiusAt(theta) {
    return ISLAND_R * (1 + 0.03 * Math.sin(3 * theta + 1.3) + 0.02 * Math.sin(5 * theta + 0.4) + 0.012 * Math.sin(9 * theta));
  }

  /** X coordinate of the rim for a given Z (sign = ±1 for east / west side). */
  static edgeX(z, sign = 1) {
    let x = Math.sqrt(Math.max(0, ISLAND_R * ISLAND_R - z * z)) * sign;
    for (let i = 0; i < 8; i++) {                    // fixed-point refinement
      const r = Island.radiusAt(Math.atan2(z, x));
      x = Math.sqrt(Math.max(0, r * r - z * z)) * sign;
    }
    return x;
  }

  constructor() {
    this.root = new THREE.Group();
    this.float = new THREE.Group();
    this.root.add(this.float);

    this.grassTop = Mats.get('grassTop', 0x8fd56c);
    this.grassSide = Mats.get('grassSide', 0x6fb553);
    this.waterMat = Mats.get('water', 0x4cc0e8);

    this._buildGround();
    this._buildUnderside();
    this._buildRiver();
    this._buildWaterfall();
    this._buildRoad();
    this._buildSatellites();
  }

  /* ---------------------------------------------------------------- ground */
  _buildGround() {
    // Grass slab: top at y = 0, bottom edge scalloped like dripping icing.
    const g = new THREE.CylinderGeometry(1, 1, 0.55, 144, 1, false);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (x * x + z * z < 1e-6) continue;            // cap centre
      const th = Math.atan2(z, x);
      const r = Island.radiusAt(th);
      p.setX(i, x * r);
      p.setZ(i, z * r);
      if (y < 0) {
        const drip = Math.pow(Math.max(0, Math.sin(th * 17 + Math.sin(th * 5) * 1.5)), 2);
        p.setY(i, y - 0.06 - drip * 0.32);
      }
    }
    g.translate(0, -0.275, 0);
    g.computeVertexNormals();
    const grass = new THREE.Mesh(g, [this.grassSide, this.grassTop, this.grassSide]);
    grass.receiveShadow = true;
    grass.castShadow = true;
    this.float.add(grass);

    // Soil slab just under the grass.
    const s = new THREE.CylinderGeometry(1, 1, 1.0, 96, 1, true);
    const sp = s.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const th = Math.atan2(sp.getZ(i), sp.getX(i));
      const r = Island.radiusAt(th) * 0.985;
      sp.setX(i, sp.getX(i) * r);
      sp.setZ(i, sp.getZ(i) * r);
    }
    s.translate(0, -0.95, 0);
    s.computeVertexNormals();
    mesh(s, Mats.get('soil', 0xb07a4c), 0, 0, 0, this.float, false);
  }

  /* ------------------------------------------------------------- underside */
  _buildUnderside() {
    const H = 12;
    const geo = new THREE.CylinderGeometry(1, 0.001, H, 40, 8, true);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const th = Math.atan2(z, x);
      const frac = (H / 2 - y) / H;                     // 0 top … 1 tip
      const profile = Math.pow(1 - frac, 0.85);
      const jag = 0.14 * noise3(Math.cos(th) * 2.2, Math.sin(th) * 2.2, frac * 3.4) * smoothstep(0, 0.18, frac);
      const r = Island.radiusAt(th) * 0.985 * profile * (1 + jag);
      p.setXYZ(i, Math.cos(th) * r, y + noise3(Math.cos(th) * 3, frac * 2, Math.sin(th) * 3) * 0.5 * frac, Math.sin(th) * r);
    }
    geo.translate(0, -1.4 - H / 2, 0);
    const g = facet(geo);

    // Vertex colours: horizontal strata from warm brown to cartoon purple.
    const bands = [0xb7794a, 0x9a6140, 0x7c4c44, 0x62415c, 0x4a3562].map((c) => new THREE.Color(c));
    const cols = new Float32Array(g.attributes.position.count * 3);
    const gp = g.attributes.position;
    const tmp = new THREE.Color();
    for (let f = 0; f < gp.count; f += 3) {
      const yc = (gp.getY(f) + gp.getY(f + 1) + gp.getY(f + 2)) / 3;
      const d = clamp((-1.4 - yc) / H, 0, 0.999);
      const band = d < 0.1 ? 0 : d < 0.28 ? 1 : d < 0.5 ? 2 : d < 0.72 ? 3 : 4;
      tmp.copy(bands[band]).multiplyScalar(rand(0.92, 1.06));
      for (let k = 0; k < 3; k++) cols.set([tmp.r, tmp.g, tmp.b], (f + k) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const under = mesh(g, Mats.toon(0xffffff, { vertexColors: true }), 0, 0, 0, this.float, false);
    under.receiveShadow = false;

    // Glowing crystals poking out of the rock — a little magic.
    this.crystalMat = Mats.get('crystal', 0x8fe8ff, { emissive: 0x2a8fbf, emissiveIntensity: 0.5 });
    const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
    for (let i = 0; i < 9; i++) {
      const th = rand(0, TAU), frac = rand(0.25, 0.7);
      const r = Island.radiusAt(th) * 0.92 * Math.pow(1 - frac, 0.85);
      const c = mesh(Geo.cone(0.28, 1.4, 5), this.crystalMat,
        Math.cos(th) * r, -1.4 - frac * H, Math.sin(th) * r, this.float, false);
      dir.set(Math.cos(th), rand(-1.0, -0.3), Math.sin(th)).normalize();   // point outward & down
      c.quaternion.setFromUnitVectors(up, dir);
      c.scale.setScalar(rand(0.7, 1.3));
    }
  }

  /* ----------------------------------------------------------------- river */
  _buildRiver() {
    const W = RIVER.width, z0 = RIVER.z;
    const geo = new THREE.PlaneGeometry(32, W, 96, 8);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    this.waterBaseX = new Float32Array(p.count);
    this.waterBaseZ = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      // remap each row so it spans exactly [west end, island rim at this z]
      const u = (p.getX(i) + 16) / 32;
      const z = p.getZ(i);
      const east = Island.edgeX(z + z0, 1) - 0.02;
      const x = lerp(RIVER.west, east, u);
      p.setX(i, x);
      this.waterBaseX[i] = x;
      this.waterBaseZ[i] = z;
    }
    this.waterGeo = geo;
    this.water = mesh(geo, this.waterMat, 0, 0.12, z0, this.float, false);

    // Stone embankments along both banks + a closing wall at the west end.
    const stone = Mats.get('embank', 0xe0d3b6);
    [-1, 1].forEach((side) => {
      const z = z0 + side * (W / 2 + 0.12);
      const east = Island.edgeX(z, 1) - 0.05;
      const len = east - (RIVER.west - 0.24);
      mesh(Geo.box(len, 0.36, 0.24), stone, (east + RIVER.west - 0.24) / 2, 0.13, z, this.float);
    });
    mesh(Geo.box(0.24, 0.36, W + 0.48), stone, RIVER.west - 0.12, 0.13, z0, this.float);
    const rockMat = Mats.get('rock', 0x9c97ad);
    for (let i = 0; i < 5; i++) {
      const r = mesh(Geo.ico(rand(0.35, 0.6), 0), rockMat, RIVER.west + rand(0.1, 0.9), 0.15, z0 + rand(-2, 2), this.float);
      r.rotation.set(rand(0, 3), rand(0, 3), 0);
    }

    // Foam flecks drifting downstream (one InstancedMesh).
    const fg = new THREE.PlaneGeometry(1, 0.08);
    fg.rotateX(-Math.PI / 2);
    this.fleckMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false });
    this.flecks = new THREE.InstancedMesh(fg, this.fleckMat, 30);
    this.flecks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flecks.frustumCulled = false;
    this.fleckData = [];
    for (let i = 0; i < 30; i++) {
      const z = rand(-W / 2 + 0.4, W / 2 - 0.4);
      this.fleckData.push({ x: rand(RIVER.west, Island.edgeX(z + z0, 1)), z, speed: rand(0.9, 1.6), len: rand(0.3, 0.8) });
    }
    this.float.add(this.flecks);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  /* ------------------------------------------------------------- waterfall */
  _buildWaterfall() {
    // A curved sheet that follows the rim and arcs outward as it falls.
    const cols = 9, rows = 12, H = 13, W = RIVER.width - 0.2, z0 = RIVER.z;
    const pos = [], uv = [], col = [], idx = [];
    for (let i = 0; i <= rows; i++) {
      const v = i / rows;
      for (let j = 0; j <= cols; j++) {
        const z = z0 - W / 2 + (j / cols) * W;
        const x = Island.edgeX(z, 1) + 0.04 + Math.sqrt(v) * 1.1;
        pos.push(x, 0.12 - v * H, z);
        uv.push(j / cols, (1 - v) * 3);
        col.push(1, 1, 1, (1 - Math.pow(v, 1.6)) * 0.92);
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));   // RGBA → per-vertex alpha fade
    g.setIndex(idx);
    this.fallTex = Tex.streaks();
    this.fallMat = new THREE.MeshBasicMaterial({
      map: this.fallTex, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.waterfall = new THREE.Mesh(g, this.fallMat);
    this.waterfall.renderOrder = 2;
    this.float.add(this.waterfall);

    // Spray mist where the waterfall dissolves.
    this.sprayMat = new THREE.SpriteMaterial({ map: Tex.mist(), color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false });
    this.spray = new THREE.Sprite(this.sprayMat);
    this.spray.position.set(Island.edgeX(z0, 1) + 1.4, -9.5, z0);
    this.spray.scale.set(8, 6, 1);
    this.float.add(this.spray);
  }

  /* ------------------------------------------------------------------ road */
  _buildRoad() {
    const pts = [
      [-11.2, 0.35], [-6, 0.45], [0, 0.45], [6, 0.45], [10.6, 0.25],
      [11.7, -4.0], [9.0, -9.7], [3.5, -12.0], [-3.5, -12.0], [-9.4, -9.4], [-12.0, -4.2],
    ].map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.roadCurve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
    this.roadLength = this.roadCurve.getLength();

    const N = 280, W = 1.3;
    const pos = new Float32Array((N + 1) * 2 * 3);
    const uv = new Float32Array((N + 1) * 2 * 2);
    const idx = [];
    const pt = new THREE.Vector3(), tan = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      const u = (i % N) / N;
      this.roadCurve.getPointAt(u, pt);
      this.roadCurve.getTangentAt(u, tan);
      const lx = tan.z, lz = -tan.x;                   // left-hand perpendicular in XZ
      const v = (i / N) * this.roadLength / 1.6;
      pos.set([pt.x + lx * W / 2, 0.03, pt.z + lz * W / 2, pt.x - lx * W / 2, 0.03, pt.z - lz * W / 2], i * 6);
      uv.set([0, v, 1, v], i * 4);
      if (i < N) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mat = Mats.toon(0xffffff, {
      map: Tex.road(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
    });
    mesh(g, mat, 0, 0, 0, this.float, false);

    // Sample points for "keep things off the road" checks (props layout).
    this.roadSamples = [];
    for (let i = 0; i < 90; i++) this.roadSamples.push(this.roadCurve.getPointAt(i / 90));
  }

  /** Distance from (x, z) to the nearest road sample (layout helper). */
  roadDistance(x, z) {
    let best = Infinity;
    for (const p of this.roadSamples) {
      const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  /* ------------------------------------------------------ satellite islets */
  _buildSatellites() {
    this.islets = [];
    const defs = [
      { x: -22.5, y: -2.5, z: -6, r: 2.3, tree: true },
      { x: 19.5, y: 1.5, z: -13, r: 1.6, tree: true },
      { x: -16, y: -7, z: 17.5, r: 1.8, tree: false },
      { x: 22, y: -7.5, z: 12, r: 1.3, tree: false },
      { x: 3, y: -9, z: -23, r: 2.0, tree: true },
    ];
    const dirt = Mats.get('isletDirt', 0x8a5a44);
    const trunk = Mats.get('trunk', 0x7b5536);
    for (const d of defs) {
      const grp = new THREE.Group();
      grp.position.set(d.x, d.y, d.z);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(d.r, d.r * 0.96, 0.45, 18), [this.grassSide, this.grassTop, this.grassSide]);
      top.castShadow = top.receiveShadow = true;
      grp.add(top);
      const cone = facet(new THREE.ConeGeometry(d.r * 0.95, d.r * 2.4, 7, 2));
      const under = mesh(cone, dirt, 0, -0.22 - d.r * 1.2, 0, grp);
      under.rotation.x = Math.PI;
      if (d.tree) {
        mesh(Geo.cyl(0.1, 0.14, 0.8, 6), trunk, 0, 0.6, 0, grp);
        mesh(Geo.ico(0.6, 1), Mats.get('foliageA', 0x86d862), 0, 1.25, 0, grp);
      } else {
        mesh(Geo.ico(0.45, 0), Mats.get('rock', 0x9c97ad), 0.2, 0.35, -0.1, grp);
      }
      grp.userData = { baseY: d.y, phase: rand(0, TAU), speed: rand(0.4, 0.7) };
      this.root.add(grp);
      this.islets.push(grp);
    }
    // Pebbles floating beneath the island.
    const rockMat = Mats.get('rock', 0x9c97ad);
    for (let i = 0; i < 8; i++) {
      const a = rand(0, TAU), r = rand(3, 13);
      const peb = mesh(Geo.ico(rand(0.3, 0.75), 0), rockMat, Math.cos(a) * r, rand(-19, -14), Math.sin(a) * r, this.root);
      peb.userData = { baseY: peb.position.y, phase: rand(0, TAU), speed: rand(0.5, 0.9) };
      this.islets.push(peb);
    }
  }

  /* ---------------------------------------------------------------- update */
  update(dt, time, S, env) {
    // Floating motion: slow vertical bob + tiny wobble on two axes.
    this.float.position.y = Math.sin(time * 0.55) * 0.32;
    this.float.rotation.z = Math.sin(time * 0.37) * 0.012;
    this.float.rotation.x = Math.cos(time * 0.29) * 0.01;
    for (const g of this.islets) {
      const u = g.userData;
      g.position.y = u.baseY + Math.sin(time * u.speed + u.phase) * 0.45;
      g.rotation.y += dt * 0.05;
    }

    // River ripples: two travelling sine waves; ice (winter) flattens them.
    const ice = S.ice;
    const amp = 0.045 * (1 - 0.85 * ice);
    const p = this.waterGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = this.waterBaseX[i], z = this.waterBaseZ[i];
      p.setY(i, amp * (Math.sin(x * 1.15 + time * 2.3) + 0.6 * Math.sin(z * 2.6 - time * 1.8 + x * 0.45)));
    }
    p.needsUpdate = true;
    this.waterGeo.computeVertexNormals();

    // Foam flecks travel downstream (east) and wrap around.
    const flow = 1 - 0.9 * ice;
    const fs = 1 - ice;
    for (let i = 0; i < this.fleckData.length; i++) {
      const f = this.fleckData[i];
      f.x += f.speed * flow * dt;
      const east = Island.edgeX(f.z + RIVER.z, 1) - 0.4;
      if (f.x > east) f.x = RIVER.west + 0.3;
      this._v.set(f.x, 0.19, f.z + RIVER.z);
      this._s.set(f.len * Math.max(fs, 0.001), 1, 1);
      this._m.compose(this._v, this._q, this._s);
      this.flecks.setMatrixAt(i, this._m);
    }
    this.flecks.instanceMatrix.needsUpdate = true;
    this.flecks.visible = fs > 0.02;

    // Waterfall: scroll the streak texture; slows down & turns icy in winter.
    this.fallTex.offset.y += dt * 1.1 * (1 - 0.92 * ice);
    if (this.fallTex.offset.y > 1000) this.fallTex.offset.y -= 1000;
    this.fallMat.color.copy(env.unlitTint).lerp(env.iceTint, ice * 0.6);
    this.sprayMat.color.copy(env.unlitTint);
    this.sprayMat.opacity = 0.65 * (1 - 0.8 * ice);
  }
}
