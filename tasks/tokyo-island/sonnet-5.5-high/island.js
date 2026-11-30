'use strict';
/* ==========================================================================
 * island.js — the floating island (Island) and its vegetation (Scenery)
 *
 * Island.group is the *bobbing root*: every landmark is parented to it, so
 * the whole island gently floats up/down and sways as one piece.
 * ========================================================================== */

const ISLAND_RADIUS = 10.2;
/** Shared radial wobble => organic (non-circular) outline for all island layers. */
function islandWobble(theta) {
  return 1 + 0.035 * Math.sin(3 * theta + 0.6) + 0.02 * Math.sin(7 * theta + 1.3);
}

class Island extends Landmark {
  /**
   * @param {{exclusions:Array<{x:number,z:number,r:number}>, pond:{x:number,z:number,r:number}, path:{from:{x:number,z:number},to:{x:number,z:number}}}} opts
   */
  constructor(opts) {
    super('Island');
    this.glowDelay = 0.03;
    this.rng = makeRng(20241);
    this.opts = opts;
    this.ripples = [];
    this.orbiters = [];
    this.bobY = 0;

    this._buildBody();
    this._buildSurface();
    this._buildPond(opts.pond);
    this._buildPath(opts.path, opts.exclusions[0]);
    this._buildCrystals();
    this._buildOrbiters();
  }

  /** Radius of the grass rim in direction theta (used by leaves to land on the island). */
  static radiusAt(theta) {
    return ISLAND_RADIUS * islandWobble(theta);
  }

  _wobble(geom) {
    const p = geom.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const f = islandWobble(Math.atan2(z, x));
      p.setX(i, x * f);
      p.setZ(i, z * f);
    }
    return geom;
  }

  _buildBody() {
    const rng = this.rng;

    // --- grass slab (side / top / bottom materials)
    const grassGeo = this._wobble(new THREE.CylinderGeometry(ISLAND_RADIUS, ISLAND_RADIUS, 0.9, 56, 1));
    const grass = new THREE.Mesh(grassGeo, [toon(0x57b445), toon(0x93e463), toon(0x57b445)]);
    grass.position.y = -0.45;
    addOutline(grass, 0.012);
    grass.receiveShadow = true;
    grass.castShadow = true;

    // --- soil layer with vertical gradient
    const soilGeo = this._wobble(new THREE.CylinderGeometry(ISLAND_RADIUS * 0.97, ISLAND_RADIUS * 0.84, 1.4, 40, 3, true));
    paintByHeight(soilGeo, 0xc08a5c, 0x7d4d33, -0.7, 0.7);
    const soil = new THREE.Mesh(soilGeo, toon(0xffffff, { vertexColors: true }));
    soil.position.y = -1.6;
    soil.receiveShadow = true;

    // --- faceted rock cone hanging underneath
    const coneH = 8.8, coneR = ISLAND_RADIUS * 0.84;
    let cone = new THREE.ConeGeometry(coneR, coneH, 16, 5, true);
    cone.rotateX(Math.PI); // tip points down
    this._wobble(cone);
    {
      const p = cone.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const t = clamp((coneH / 2 - y) / coneH, 0, 1); // 0 at the rim, 1 at the tip
        const amp = t * 1.15;
        p.setXYZ(i,
          x + (hash3(x, y, z) - 0.5) * amp * 2,
          y + (hash3(z, x, y) - 0.5) * amp * 1.0,
          z + (hash3(y, z, x) - 0.5) * amp * 2);
      }
    }
    cone = flatShade(cone);
    paintByHeight(cone, 0x9a86b8, 0x40365f, -coneH / 2, coneH / 2, 0.22, rng);
    const rock = new THREE.Mesh(cone, toon(0xffffff, { vertexColors: true }));
    rock.position.y = -2.3 - coneH / 2;
    addOutline(rock, 0.025);
    rock.castShadow = true;
    rock.receiveShadow = true;

    // --- chunky rock blobs bulging out of the cone (one merged mesh)
    const blobs = [];
    const rAt = (y) => coneR * (1 - clamp((-2.3 - y) / coneH, 0, 1));
    for (let i = 0; i < 11; i++) {
      const a = rng() * TAU;
      const y = -3.2 - rng() * 5.2;
      const r = 0.7 + rng() * 0.9;
      const rr = rAt(y) * 0.98;
      let b = new THREE.IcosahedronGeometry(r, 0);
      xform(b, Math.cos(a) * rr, y, Math.sin(a) * rr, rng() * 3, rng() * 3, rng() * 3, 1, 0.8 + rng() * 0.5, 1);
      b = flatShade(b);
      paintByHeight(b, 0xa28fc0, 0x4a3f6c, y - r, y + r, 0.2, rng);
      blobs.push(b);
    }
    const blobMesh = new THREE.Mesh(mergeGeoms(blobs), toon(0xffffff, { vertexColors: true }));
    blobMesh.castShadow = true;
    blobMesh.receiveShadow = true;

    // --- earth-tone "roots" hanging at the rim (small flat cones)
    const roots = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU + rng() * 0.3;
      const rr = ISLAND_RADIUS * 0.9 * islandWobble(a);
      const h = 0.8 + rng() * 1.4;
      roots.push(xform(new THREE.ConeGeometry(0.22 + rng() * 0.15, h, 5), Math.cos(a) * rr, -2.2 - h / 2 + 0.2, Math.sin(a) * rr, Math.PI, 0, 0));
    }
    const rootMesh = new THREE.Mesh(mergeGeoms(roots), toon(0x7b4a32));

    this.group.add(grass, soil, rock, blobMesh, rootMesh);
  }

  _inExclusion(x, z, pad) {
    for (const e of this.opts.exclusions) {
      const dx = x - e.x, dz = z - e.z;
      if (dx * dx + dz * dz < (e.r + pad) * (e.r + pad)) return true;
    }
    return false;
  }

  _buildSurface() {
    const rng = this.rng;
    // --- grass tufts + flowers as instanced meshes (cheap, many)
    const TUFTS = 170, FLOWERS = 46;
    const tuftGeo = new THREE.ConeGeometry(0.09, 0.42, 4);
    tuftGeo.translate(0, 0.21, 0);
    const tufts = new THREE.InstancedMesh(tuftGeo, toon(0xffffff), TUFTS);
    const flowerGeo = new THREE.SphereGeometry(0.11, 7, 6);
    const flowers = new THREE.InstancedMesh(flowerGeo, toon(0xffffff, { emissive: 0x221100, emissiveIntensity: 0.5 }), FLOWERS);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
    const greens = [0x4fae3d, 0x6cc84a, 0x3f9a3a, 0x86d65a].map((c) => new THREE.Color(c));
    const petals = [0xff8fb8, 0xffffff, 0xffd84a, 0xff6a6a, 0xb59cff].map((c) => new THREE.Color(c));
    const pick = (count, fn) => {
      let placed = 0, guard = 0;
      while (placed < count && guard++ < count * 40) {
        const a = rng() * TAU;
        const r = Math.sqrt(rng()) * (ISLAND_RADIUS * islandWobble(a) - 0.7);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (this._inExclusion(x, z, 0.4)) continue;
        fn(placed, x, z);
        placed++;
      }
      return placed;
    };
    const nT = pick(TUFTS, (i, x, z) => {
      e.set((rng() - 0.5) * 0.4, rng() * TAU, (rng() - 0.5) * 0.4);
      q.setFromEuler(e);
      const sc = 0.7 + rng() * 0.9;
      m.compose(v.set(x, 0.0, z), q, s.set(sc, sc, sc));
      tufts.setMatrixAt(i, m);
      tufts.setColorAt(i, greens[(rng() * greens.length) | 0]);
    });
    tufts.count = nT;
    const nF = pick(FLOWERS, (i, x, z) => {
      const sc = 0.7 + rng() * 0.6;
      m.compose(v.set(x, 0.1, z), q.identity(), s.set(sc, sc, sc));
      flowers.setMatrixAt(i, m);
      flowers.setColorAt(i, petals[(rng() * petals.length) | 0]);
    });
    flowers.count = nF;
    tufts.instanceMatrix.needsUpdate = true;
    flowers.instanceMatrix.needsUpdate = true;
    tufts.receiveShadow = true;
    this.group.add(tufts, flowers);
  }

  _buildPond(pond) {
    const g = new THREE.Group();
    g.position.set(pond.x, 0, pond.z);
    this.pondMat = toon(0x4cc6f2, { emissive: 0x0b4f78, emissiveIntensity: 0.35 });
    const water = new THREE.Mesh(new THREE.CircleGeometry(pond.r * 0.88, 40), this.pondMat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.05;
    water.receiveShadow = true;
    // stone rim
    const rim = new THREE.Mesh(flatShade(new THREE.TorusGeometry(pond.r * 0.9, 0.2, 5, 20)), toon(0xb2abc2));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.06;
    rim.castShadow = true;
    rim.receiveShadow = true;
    g.add(water, rim);
    // lily pads
    const padMat = toon(0x4fb04a);
    [[0.5, 0.4, 0.34], [-0.6, -0.2, 0.28], [0.1, -0.7, 0.24]].forEach(([x, z, r]) => {
      const pad = new THREE.Mesh(new THREE.CircleGeometry(r, 9, 0.5, 5.6), padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(x, 0.07, z);
      g.add(pad);
    });
    // ripples (re-used, never re-allocated)
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 32), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0.3 - i * 0.7, 0.08, -0.1 + i * 0.4);
      g.add(ring);
      this.ripples.push({ mesh: ring, offset: i * 0.5, r: pond.r });
    }
    this.group.add(g);
  }

  /** Stepping-stone path from the torii to the tower plaza + circular plaza. */
  _buildPath(path, towerZone) {
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(3.5, 40), toon(0xe6d6b4));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = 0.03;
    plaza.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.7, 3.15, 40), toon(0xc99b6c));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    ring.receiveShadow = true;
    this.group.add(plaza, ring);

    const rng = this.rng;
    const stones = [];
    const dx = path.to.x - path.from.x, dz = path.to.z - path.from.z;
    const len = Math.hypot(dx, dz);
    const nx = dx / len, nz = dz / len;
    const steps = Math.floor((len - 3.2) / 0.85);
    for (let i = 0; i < steps; i++) {
      const d = 0.9 + i * 0.85;
      const x = path.from.x + nx * d + (rng() - 0.5) * 0.25 - nz * ((i % 2) - 0.5) * 0.35;
      const z = path.from.z + nz * d + (rng() - 0.5) * 0.25 + nx * ((i % 2) - 0.5) * 0.35;
      stones.push(xform(new THREE.CylinderGeometry(0.36, 0.4, 0.1, 7), x, 0.05, z, 0, rng() * 3, 0, 1, 1, 1));
    }
    if (stones.length) {
      const mesh = new THREE.Mesh(flatShade(mergeGeoms(stones)), toon(0xd8cfc2));
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.group.add(mesh);
    }
  }

  /** Glowing crystals under the island — they light up at night. */
  _buildCrystals() {
    const rng = this.rng;
    const mat = this.glowMaterial(0x6af3ff, 0x30e0ff, 0.4, 1.4);
    const geos = [];
    const up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const coneR = ISLAND_RADIUS * 0.84, coneH = 8.8;
    const tips = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + rng() * 0.6;
      const y = -4.2 - rng() * 3.2;
      const rr = coneR * (1 - clamp((-2.3 - y) / coneH, 0, 1)) * 0.92;
      for (let k = 0; k < 3; k++) {
        const len = 1.0 + rng() * 1.0;
        d.set(Math.cos(a) * (0.7 + rng() * 0.3) + (rng() - 0.5) * 0.4, -0.55 - rng() * 0.3, Math.sin(a) * (0.7 + rng() * 0.3) + (rng() - 0.5) * 0.4).normalize();
        q.setFromUnitVectors(up, d);
        const g = new THREE.ConeGeometry(0.2 + rng() * 0.12, len, 5);
        g.translate(0, len / 2, 0); // base at origin, tip along +Y
        g.applyMatrix4(new THREE.Matrix4().compose(
          new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr), q, new THREE.Vector3(1, 1, 1)));
        geos.push(g);
        if (k === 0) tips.push(new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr).addScaledVector(d, len));
      }
    }
    const mesh = new THREE.Mesh(flatShade(mergeGeoms(geos)), mat);
    this.group.add(mesh);
    tips.forEach((t) => this.glowSprite(0x4ff0ff, 2.6, 0.55, t.x, t.y, t.z));
    this.glowLight(0x55f0ff, 1.5, 26, 1.4, 0, -9.0, 0);
  }

  /** A few small grassy rocks orbiting/bobbing around the island. */
  _buildOrbiters() {
    const rng = this.rng;
    const rockMat = toon(0x7a6a9a), grassMat = toon(0x7ad457), grassSide = toon(0x54ac43);
    for (let i = 0; i < 5; i++) {
      const r = 0.45 + rng() * 0.55;
      const g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.95, 0.22, 9), [grassSide, grassMat, grassSide]);
      const under = new THREE.Mesh(flatShade(new THREE.ConeGeometry(r * 0.95, r * 1.7, 7, 1)), rockMat);
      under.rotation.x = Math.PI;
      under.position.y = -0.11 - r * 0.85;
      g.add(top, under);
      addOutline(under, 0.06);
      shadowAll(g, true, true);
      const orb = {
        mesh: g, angle: rng() * TAU, radius: 14 + rng() * 4.5, speed: (0.05 + rng() * 0.07) * (i % 2 ? 1 : -1),
        y: -1 + rng() * 6, bobPhase: rng() * TAU, bobAmp: 0.3 + rng() * 0.3
      };
      this.group.add(g);
      this.orbiters.push(orb);
    }
  }

  update(dt, t) {
    // --- floating: two incommensurate sines => never-repeating, gentle bob
    this.bobY = Math.sin(t * 0.9) * 0.3 + Math.sin(t * 0.37 + 1.0) * 0.12;
    this.group.position.y = this.bobY;
    this.group.rotation.z = Math.sin(t * 0.5) * 0.012;
    this.group.rotation.x = Math.cos(t * 0.43) * 0.012;

    for (const o of this.orbiters) {
      o.angle += o.speed * dt;
      o.mesh.position.set(Math.cos(o.angle) * o.radius, o.y + Math.sin(t * 0.8 + o.bobPhase) * o.bobAmp, Math.sin(o.angle) * o.radius);
      o.mesh.rotation.y += dt * 0.2;
    }

    // --- pond shimmer + ripples
    this.pondMat.emissiveIntensity = 0.3 + 0.12 * Math.sin(t * 1.7);
    for (const r of this.ripples) {
      const ph = (t * 0.28 + r.offset) % 1;
      r.mesh.scale.setScalar(0.25 + ph * 1.5);
      r.mesh.material.opacity = (1 - ph) * 0.45;
    }
  }
}

/* ==========================================================================
 * Scenery — maple + pine trees, gently swaying
 * ========================================================================== */
class Scenery {
  constructor() {
    this.group = new THREE.Group();
    this.trees = [];
    this.rng = makeRng(555);
    this._trunkMat = toon(0x7a4b32);
    this._pineMat = [toon(0x2f8f55), toon(0x3aa561)];
    this._mapleCols = [0xe5392a, 0xff7a1c, 0xffb21f, 0xd1322b, 0xff9a2e].map((c) => toon(c, { emissive: c, emissiveIntensity: 0.07 }));
  }

  addMaple(x, z, scale) {
    const rng = this.rng, g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.5, 7), this._trunkMat);
    trunk.position.y = 0.75;
    trunk.castShadow = true;
    g.add(trunk);
    const crown = new THREE.Group();
    const primary = this._mapleCols[(rng() * this._mapleCols.length) | 0];
    const secondary = this._mapleCols[(rng() * this._mapleCols.length) | 0];
    [[0, 2.15, 0, 1.15], [0.65, 1.8, 0.2, 0.8], [-0.55, 1.85, -0.3, 0.85], [0.1, 2.75, 0.1, 0.7]].forEach(([cx, cy, cz, r], i) => {
      const m = new THREE.Mesh(flatShade(new THREE.IcosahedronGeometry(r, 1)), i % 2 ? secondary : primary);
      m.position.set(cx, cy, cz);
      m.castShadow = true;
      m.receiveShadow = true;
      addOutline(m, 0.07);
      crown.add(m);
    });
    g.add(crown);
    g.position.set(x, 0, z);
    g.scale.setScalar(scale || 1);
    g.rotation.y = rng() * TAU;
    this.group.add(g);
    this.trees.push({ crown: crown, phase: rng() * TAU });
    return g;
  }

  addPine(x, z, scale) {
    const rng = this.rng, g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.9, 6), this._trunkMat);
    trunk.position.y = 0.45;
    trunk.castShadow = true;
    g.add(trunk);
    const crown = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const cone = new THREE.Mesh(flatShade(new THREE.ConeGeometry(1.0 - i * 0.22, 1.2, 7)), this._pineMat[i % 2]);
      cone.position.y = 1.35 + i * 0.7;
      cone.castShadow = true;
      cone.receiveShadow = true;
      addOutline(cone, 0.07);
      crown.add(cone);
    }
    g.add(crown);
    g.position.set(x, 0, z);
    g.scale.setScalar(scale || 1);
    this.group.add(g);
    this.trees.push({ crown: crown, phase: rng() * TAU });
    return g;
  }

  update(dt, t) {
    for (const tr of this.trees) {
      tr.crown.rotation.z = Math.sin(t * 0.9 + tr.phase) * 0.025;
      tr.crown.rotation.x = Math.cos(t * 0.7 + tr.phase) * 0.02;
    }
  }
}
