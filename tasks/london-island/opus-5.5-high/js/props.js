'use strict';
/* =========================================================================
 * props.js — everything that makes the island feel lived-in
 *   Forest            instanced trees (crowns tint per season, snow caps grow)
 *   Town              terraced houses, red phone boxes, street lamps (+halos)
 *   Vehicle           red double-decker bus & black cab driving the road loop
 *   Boat              little river boat (Tower Bridge opens for it)
 *   GroundDecor       spring flowers, fallen autumn leaves, winter snow drifts
 *   SeasonalInstances helper: an InstancedMesh whose instances grow/shrink
 *                     with a seasonal weight — matrices are only rewritten
 *                     when that weight actually changes.
 * ========================================================================= */

/** Simple maple-ish leaf in the XY plane (shared by props & weather). */
let _leafGeo = null;
function leafGeometry() {
  if (_leafGeo) return _leafGeo;
  const s = new THREE.Shape();
  const lobes = 5;
  for (let k = 0; k <= lobes * 2; k++) {
    const a = Math.PI / 2 + (k / (lobes * 2)) * TAU;
    const r = k % 2 === 0 ? 1 : 0.46;
    const x = Math.cos(a) * r, y = Math.sin(a) * r * 0.95;
    if (k === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  const g = new THREE.ShapeGeometry(s);
  g.scale(0.17, 0.17, 0.17);
  _leafGeo = g;
  return g;
}

/** Layout helper: is (x, z) free of river, road and building footprints? */
const Layout = {
  blocks: [
    // [minX, maxX, minZ, maxZ]
    [-13.5, 16.5, 1.15, 6.85],      // river + embankments
    [-1.6, 1.9, -3.8, -0.6],        // Big Ben
    [-10.2, -1.6, -3.2, -0.6],      // Westminster
    [2.2, 9.0, -8.8, -6.0],         // north terrace
    [7.5, 9.5, -1.6, 9.6],          // Tower Bridge + ramps
    [-8.6, -2.4, 7.4, 13.2],        // London Eye base & legs
    [4.0, 7.2, 9.7, 12.9],          // The Shard
    [9.6, 12.3, 7.5, 9.5],          // south-east cottages
    [12.3, 13.1, -1.0, -0.2],       // phone box by the bridge
  ],
  island: null,
  isFree(x, z, margin = 0.3, roadClear = 1.1) {
    const r = Math.hypot(x, z);
    if (r > Island.radiusAt(Math.atan2(z, x)) - 1.0) return false;
    for (const b of this.blocks) {
      if (x > b[0] - margin && x < b[1] + margin && z > b[2] - margin && z < b[3] + margin) return false;
    }
    if (this.island && this.island.roadDistance(x, z) < roadClear) return false;
    return true;
  },
  randomFree(margin, roadClear, maxR = 14.5) {
    for (let i = 0; i < 60; i++) {
      const a = rand(0, TAU), r = Math.sqrt(rng()) * maxR;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.isFree(x, z, margin, roadClear)) return [x, z];
    }
    return null;
  },
};

class SeasonalInstances {
  /**
   * @param mode 'grow'  → uniform scale by k
   *             'rise'  → height scales by k, footprint by 0.8 + 0.2k (snow piling up)
   */
  constructor(geo, mat, items, mode, parent, cast = false) {
    this.items = items;
    this.mode = mode;
    this.k = -1;
    this.mesh = new THREE.InstancedMesh(geo, mat, items.length);
    this.mesh.castShadow = cast;
    this.mesh.receiveShadow = true;
    const col = new THREE.Color();
    items.forEach((it, i) => {
      it.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(it.rx || 0, it.ry || 0, it.rz || 0));
      if (it.color !== undefined) this.mesh.setColorAt(i, col.set(it.color));
    });
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    parent.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this.set(0);
  }

  set(k) {
    k = clamp(k, 0, 1);
    if (Math.abs(k - this.k) < 0.004 && !(k === 0 && this.k !== 0) && !(k === 1 && this.k !== 1)) return;
    this.k = k;
    this.mesh.visible = k > 0.01;
    if (!this.mesh.visible) return;
    const e = smoothstep(0, 1, k);
    this.items.forEach((it, i) => {
      this._p.set(it.x, it.y, it.z);
      if (this.mode === 'rise') {
        const f = 0.8 + 0.2 * e;
        this._s.set(it.sx * f, it.sy * Math.max(e, 0.001), it.sz * f);
      } else {
        this._s.set(it.sx * e, it.sy * e, it.sz * e);
      }
      this._m.compose(this._p, it.q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ======================================================================= */
class Forest {
  constructor(parent) {
    this.group = new THREE.Group();
    parent.add(this.group);
    this.canopies = [];
    const trunk = Mats.get('trunk', 0x7b5536);
    const fA = Mats.get('foliageA', 0x86d862);
    const fB = Mats.get('foliageB', 0x63c25a);
    const bl = Mats.get('blossom', 0xffb4d6);
    const snow = Mats.get('snow', 0xf7fbff, { emissive: 0x9fb4d0, emissiveIntensity: 0.15 });

    const trunks = new InstanceBatch(Geo.cyl(0.11, 0.16, 1, 6), trunk);
    const crown = { a: new InstanceBatch(Geo.ico(1, 1), fA), b: new InstanceBatch(Geo.ico(1, 1), fB), bl: new InstanceBatch(Geo.ico(1, 1), bl) };
    const pines = new InstanceBatch(Geo.cone(1, 1, 7), fB);
    const capItems = [], pineCapItems = [];

    const spots = [
      [-9, -6.6], [-6.4, -7.9], [-4.1, -5.8], [-2.4, -9.4], [0.2, -7.0], [3.0, -4.3], [5.6, -4.4], [8.6, -4.6],
      [-6.2, -13.6], [0, -14.3], [6.6, -13.4], [-12.4, -8.4], [13.0, -7.4], [13.6, -1.6], [-14.2, -0.4], [-13.6, -4.2],
      [-12.4, 8.2], [-10.6, 11.7], [-1.0, 9.0], [0.4, 12.3], [-1.6, 14.0], [2.6, 8.6], [3.2, 14.0], [8.4, 12.6],
      [11.4, 11.8], [-8.0, -10.9], [10.5, -9.8], [-11.4, 13.4],
    ];
    let n = 0;
    for (const [x, z] of spots) {
      if (!Layout.isFree(x, z, 0.1, 0.9)) continue;
      const kind = n % 5 === 2 ? 'pine' : n % 4 === 1 ? 'blossom' : n % 2 ? 'b' : 'a';
      const s = rand(0.85, 1.2);
      const h = rand(0.7, 1.1) * s;
      trunks.add(x, h / 2, z, 0, [s, h, s]);
      if (kind === 'pine') {
        pines.add(x, h + 0.55 * s, z, 0, [0.85 * s, 1.3 * s, 0.85 * s]);
        pines.add(x, h + 1.25 * s, z, 0, [0.62 * s, 1.05 * s, 0.62 * s]);
        pineCapItems.push({ x, y: h + 1.45 * s, z, sx: 0.4 * s, sy: 0.6 * s, sz: 0.4 * s });
        this.canopies.push({ x, y: h + 1.0 * s, z, r: 0.7 * s });
      } else {
        const cs = rand(0.75, 0.95) * s;
        const cy = h + cs * 0.75;
        const bucket = kind === 'blossom' ? crown.bl : kind === 'a' ? crown.a : crown.b;
        bucket.add(x, cy, z, rand(0, TAU), cs);
        bucket.add(x + rand(-0.35, 0.35), cy + cs * 0.55, z + rand(-0.35, 0.35), rand(0, TAU), cs * 0.62);
        capItems.push({ x, y: cy - 0.02, z, sx: cs * 1.06, sy: cs * 1.06, sz: cs * 1.06, ry: rand(0, TAU) });
        this.canopies.push({ x, y: cy, z, r: cs });
      }
      n++;
    }
    [trunks, crown.a, crown.b, crown.bl, pines].forEach((b) => b.build(this.group));

    // Snow caps grow out of the crowns in winter.
    const capGeo = new THREE.SphereGeometry(1, 14, 6, 0, TAU, 0, Math.PI * 0.36);
    this.caps = new SeasonalInstances(capGeo, snow, capItems, 'rise', this.group);
    const pineCap = Geo.cone(1, 1, 7);
    this.pineCaps = new SeasonalInstances(pineCap, snow, pineCapItems, 'rise', this.group);
  }

  update(S) {
    this.caps.set(S.snowCover);
    this.pineCaps.set(S.snowCover);
  }
}

/* ======================================================================= */
class Town extends Landmark {
  constructor(parent) {
    super('Town');
    parent.add(this.group);
    const g = this.group;
    const win = Mats.get('window');
    const bulb = Mats.get('lampBulb', 0xfff2c8, { emissive: 0xffcf6a, emissiveIntensity: 0 });
    const snow = Mats.get('snow', 0xf7fbff);
    const roofMat = Mats.get('roof', 0x5d4b70);
    const houseMat = Mats.toon(0xffffff);
    const palette = [0xf7a8a8, 0xffd27a, 0x9fd8c8, 0xc8b5ff, 0xfff0d6, 0x9cc9f0, 0xffb98a];

    const bodies = new InstanceBatch(Geo.box(1, 1, 1), houseMat);
    const roofs = new InstanceBatch(Geo.prism(1, 1, 1), roofMat);
    const chimneys = new InstanceBatch(Geo.box(0.18, 0.5, 0.18), Mats.get('brick', 0xb85c4a));
    const doors = new InstanceBatch(Geo.box(0.28, 0.5, 0.05), Mats.toon(0xffffff), { cast: false });
    const windows = new InstanceBatch(Geo.box(0.22, 0.28, 0.05), win, { cast: false });
    const roofSnow = [];

    const terrace = (x0, z0, count, faceRot) => {
      let x = x0;
      for (let i = 0; i < count; i++) {
        const w = rand(0.95, 1.1), d = 1.5, h = rand(1.6, 2.2);
        const cx = x + w / 2;
        const cosR = Math.cos(faceRot), sinR = Math.sin(faceRot);
        // local (lx, lz) → world, terrace runs along local X
        const W = (lx, lz) => [x0 + (cx - x0 + lx) * cosR + lz * sinR, z0 - (cx - x0 + lx) * sinR + lz * cosR];
        const [bx, bz] = W(0, 0);
        bodies.add(bx, h / 2, bz, faceRot, [w, h, d], pick(palette));
        roofs.add(bx, h, bz, faceRot, [w, 0.75, d]);
        roofSnow.push({ x: bx, y: h + 0.03, z: bz, ry: faceRot, sx: w + 0.04, sy: 0.8, sz: d + 0.12 });
        if (i % 2 === 0) { const [chx, chz] = W(w * 0.3, -0.3); chimneys.add(chx, h + 0.55, chz, faceRot); }
        const [dx, dz] = W(-w * 0.22, d / 2 + 0.01);
        doors.add(dx, 0.25, dz, faceRot, 1, pick([0xd9342b, 0x2f5fb3, 0x2e8b57, 0x2b2440]));
        for (const fl of [0.75, 1.35]) {
          if (fl > h - 0.3) continue;
          for (const side of [1, -1]) {
            const [wx, wz] = W(w * 0.22, side * (d / 2 + 0.01));
            windows.add(wx, fl, wz, faceRot + (side < 0 ? Math.PI : 0));
            if (fl > 1) { const [wx2, wz2] = W(-w * 0.22, side * (d / 2 + 0.01)); windows.add(wx2, fl, wz2, faceRot + (side < 0 ? Math.PI : 0)); }
          }
        }
        x += w + 0.02;
      }
    };
    terrace(2.6, -7.4, 6, 0);              // north terrace, fronts face the river
    terrace(12.0, 8.5, 2, Math.PI);        // south-east cottages
    [bodies, roofs, chimneys, doors, windows].forEach((b) => b.build(g));
    this.roofSnow = new SeasonalInstances(Geo.prism(1, 1, 1), snow, roofSnow, 'rise', g);

    // Red telephone boxes
    const red = Mats.get('phoneRed', 0xe0342c);
    const booths = [[2.4, -1.0], [-1.2, 7.8], [12.7, -0.6]];
    const bBody = new InstanceBatch(Geo.box(0.42, 1.0, 0.42), red);
    const bRoof = new InstanceBatch(Geo.box(0.5, 0.12, 0.5), red);
    const bGlass = new InstanceBatch(Geo.box(0.46, 0.5, 0.3), win, { cast: false });
    for (const [x, z] of booths) {
      bBody.add(x, 0.5, z); bRoof.add(x, 1.06, z);
      bGlass.add(x, 0.6, z, 0); bGlass.add(x, 0.6, z, Math.PI / 2);
    }
    [bBody, bRoof, bGlass].forEach((b) => b.build(g));

    // Victorian street lamps along the embankments
    const lampSpots = [
      [-11.6, 7.3], [-9.4, 7.3], [-3.3, 7.3], [-0.6, 7.3], [2.5, 7.3], [5.6, 7.3], [11.6, 7.3],
      [-9.0, 1.2], [-4.5, 1.2], [3.5, 1.2], [6.2, 1.2],
    ];
    const poles = new InstanceBatch(Geo.cyl(0.035, 0.06, 1.5, 6), Mats.get('ironDark', 0x2d3550));
    const lanterns = new InstanceBatch(Geo.box(0.17, 0.22, 0.17), bulb, { cast: false });
    const caps = new InstanceBatch(Geo.pyramid(0.16, 0.16), Mats.get('ironDark'));
    for (const [x, z] of lampSpots) {
      poles.add(x, 0.75, z); lanterns.add(x, 1.6, z); caps.add(x, 1.79, z);
      this.addHalo(0xffd890, 1.7, x, 1.6, z, 0.75);
    }
    [poles, lanterns, caps].forEach((b) => b.build(g));
  }

  update(dt, ctx) { this.roofSnow.set(ctx.S.snowCover); }
}

/* ======================================================================= */
class Vehicle {
  constructor(type, island, u0, speed) {
    this.curve = island.roadCurve;
    this.length = island.roadLength;
    this.u = u0;
    this.speed = speed;
    this.group = new THREE.Group();
    const win = Mats.get('window');
    const bulb = Mats.get('lampBulb');
    const tyre = Mats.get('tyre', 0x24222e);
    const g = this.group;
    if (type === 'bus') {
      const red = Mats.get('busRed', 0xe2312b);
      addOutline(mesh(Geo.box(0.62, 0.5, 1.5), red, 0, 0.38, 0, g), 0.03);
      addOutline(mesh(Geo.box(0.62, 0.44, 1.5), red, 0, 0.86, 0, g), 0.03);
      mesh(Geo.box(0.64, 0.18, 1.3), win, 0, 0.47, 0.02, g, false);
      mesh(Geo.box(0.64, 0.18, 1.36), win, 0, 0.9, 0, g, false);
      mesh(Geo.box(0.5, 0.16, 0.05), win, 0, 0.92, 0.75, g, false);
      mesh(Geo.box(0.66, 0.05, 1.52), Mats.get('cream', 0xfff1d0), 0, 0.64, 0, g, false);
    } else {
      const black = Mats.get('cabBlack', 0x2a2838);
      addOutline(mesh(Geo.box(0.5, 0.3, 0.95), black, 0, 0.3, 0, g), 0.03);
      mesh(Geo.box(0.46, 0.26, 0.55), black, 0, 0.56, -0.06, g);
      mesh(Geo.box(0.48, 0.16, 0.5), win, 0, 0.58, -0.06, g, false);
      mesh(Geo.box(0.18, 0.07, 0.08), bulb, 0, 0.72, 0.0, g, false);
    }
    for (const [x, z] of [[0.27, 0.45], [-0.27, 0.45], [0.27, -0.45], [-0.27, -0.45]]) {
      const w = mesh(Geo.cyl(0.13, 0.13, 0.08, 10), tyre, x * (type === 'bus' ? 1.1 : 1), 0.13, z * (type === 'bus' ? 1.1 : 0.85), g, false);
      w.rotation.z = Math.PI / 2;
    }
    mesh(Geo.sphere(0.05, 6, 4), bulb, 0.18, 0.3, type === 'bus' ? 0.76 : 0.48, g, false);
    mesh(Geo.sphere(0.05, 6, 4), bulb, -0.18, 0.3, type === 'bus' ? 0.76 : 0.48, g, false);
    this._p = new THREE.Vector3();
    this._t = new THREE.Vector3();
  }

  update(dt, ctx) {
    // Slower on snow, with a gentle "rush-hour" speed variation.
    const v = this.speed * (1 - 0.35 * ctx.S.snowCover) * (0.85 + 0.15 * Math.sin(ctx.time * 0.3 + this.u * 6));
    this.u = (this.u + (v * dt) / this.length) % 1;
    this.curve.getPointAt(this.u, this._p);
    this.curve.getTangentAt(this.u, this._t);
    // Britain drives on the LEFT: offset along the left-hand normal.
    this.group.position.set(this._p.x + this._t.z * 0.32, 0.03, this._p.z - this._t.x * 0.32);
    this.group.rotation.y = Math.atan2(this._t.x, this._t.z);
  }
}

/* ======================================================================= */
class Boat {
  constructor() {
    this.group = new THREE.Group();
    const g = this.group;
    const white = Mats.get('eyeWhite', 0xf3f5fb);
    const red = Mats.get('busRed', 0xe2312b);
    const navy = Mats.get('navy', 0x2b3d6b);
    addOutline(mesh(Geo.box(1.4, 0.3, 0.62), white, 0, 0.15, 0, g), 0.03);
    const bow = mesh(Geo.cyl(0.31, 0.31, 0.3, 3), white, 0.7, 0.15, 0, g);
    bow.rotation.y = Math.PI / 6 * 3; bow.scale.set(1.2, 1, 1);
    mesh(Geo.box(1.42, 0.08, 0.64), red, 0, 0.26, 0, g, false);
    mesh(Geo.box(0.6, 0.34, 0.46), white, -0.15, 0.47, 0, g);
    mesh(Geo.box(0.62, 0.14, 0.48), Mats.get('window'), -0.15, 0.52, 0, g, false);
    mesh(Geo.cyl(0.08, 0.1, 0.4, 8), navy, -0.45, 0.6, 0, g);
    mesh(Geo.cyl(0.025, 0.025, 1.75, 5), navy, 0.25, 1.15, 0, g);
    mesh(Geo.sphere(0.06, 6, 4), Mats.get('lampBulb'), 0.25, 2.05, 0, g, false);
    this.x = -6;
    this.dir = 1;
    this.heading = 0;
    this.speed = 1.25;
  }

  update(dt, ctx) {
    const ice = ctx.S.ice;
    const v = this.speed * (1 - 0.97 * ice);          // frozen in on a deep winter
    this.x += this.dir * v * dt;
    if (this.x > 12.4 && this.dir > 0) this.dir = -1;   // turn back before the waterfall!
    if (this.x < -10.6 && this.dir < 0) this.dir = 1;
    this.heading = damp(this.heading, this.dir > 0 ? 0 : Math.PI, 2.2, dt);
    const lane = Math.cos(this.heading) * -0.6;       // keep left, eases across while turning
    const bob = (1 - ice) * Math.sin(ctx.time * 2.2) * 0.04;
    this.group.position.set(this.x, 0.1 + bob, RIVER.z + lane);
    this.group.rotation.set(0, this.heading, (1 - ice) * Math.sin(ctx.time * 1.7) * 0.04);
  }
}

/* ======================================================================= */
class GroundDecor {
  constructor(parent) {
    const flowers = [], leaves = [], drifts = [];
    const flowerCols = [0xff8fb8, 0xffe36a, 0xffffff, 0xb98cff, 0xff6a6a, 0x8fd0ff];
    const leafCols = [0xe8542a, 0xf07b22, 0xf5a623, 0xd93a2b, 0xc9632c, 0xf2c14e];
    for (let i = 0; i < 110; i++) {
      const p = Layout.randomFree(0.15, 0.8);
      if (!p) continue;
      flowers.push({ x: p[0], y: 0.08, z: p[1], sx: 1, sy: 1, sz: 1, color: pick(flowerCols) });
    }
    for (let i = 0; i < 140; i++) {
      const p = Layout.randomFree(0.05, 0.75);
      if (!p) continue;
      const s = rand(0.8, 1.3);
      leaves.push({ x: p[0], y: 0.02 + i * 0.0002, z: p[1], rx: -Math.PI / 2, ry: 0, rz: rand(0, TAU), sx: s, sy: s, sz: s, color: pick(leafCols) });
    }
    for (let i = 0; i < 30; i++) {
      const p = Layout.randomFree(0.2, 0.9);
      if (!p) continue;
      const s = rand(0.5, 1.2);
      drifts.push({ x: p[0], y: 0, z: p[1], ry: rand(0, TAU), sx: s * 1.4, sy: s * 0.35, sz: s });
    }
    this.flowers = new SeasonalInstances(Geo.ico(0.09, 0), Mats.toon(0xffffff), flowers, 'grow', parent);
    this.leaves = new SeasonalInstances(leafGeometry(), Mats.toon(0xffffff, { side: THREE.DoubleSide }), leaves, 'grow', parent);
    const half = new THREE.SphereGeometry(1, 12, 6, 0, TAU, 0, Math.PI / 2);
    this.drifts = new SeasonalInstances(half, Mats.get('snow'), drifts, 'rise', parent);
  }

  update(S) {
    this.flowers.set(S.flowers);
    this.leaves.set(S.leaves);
    this.drifts.set(S.snowCover);
  }
}
