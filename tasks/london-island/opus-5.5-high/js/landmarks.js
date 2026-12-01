'use strict';
/* =========================================================================
 * landmarks.js — Landmark base class + London icons built from primitives
 *
 *   BigBen        Elizabeth Tower: animated clock hands, glowing faces
 *   Westminster   Palace of Westminster + Victoria Tower with waving flag
 *   LondonEye     rotating wheel, capsules stay upright, colour-cycling rim
 *   TowerBridge   Gothic towers, blue walkways & chains, opening bascules
 *   Shard         glass spire with blinking aviation beacon
 *
 * LIGHT CONTROL
 *   main.js computes one eased "lamp level" (0 … 1) from the day/night
 *   schedule and calls setLightLevel(level) on every landmark. Each landmark
 *   scales its PointLights, emissive materials and halo sprites by it.
 *   PointLights are NEVER removed / hidden — only their intensity goes to 0 —
 *   because changing the number of lights forces three.js to recompile every
 *   lit shader (a visible hitch at every dusk).
 * ========================================================================= */

class Landmark {
  constructor(name) {
    this.name = name;
    this.group = new THREE.Group();
    this.group.name = name;
    this.lights = [];
    this.halos = [];
    this.level = 0;
  }

  addLight(color, intensity, distance, x, y, z, parent = this.group) {
    const l = new THREE.PointLight(color, 0, distance, 1.5);
    l.position.set(x, y, z);
    l.userData.base = intensity;
    parent.add(l);
    this.lights.push(l);
    return l;
  }

  addHalo(color, scale, x, y, z, strength = 0.6, parent = this.group) {
    const h = makeHalo(color, scale, parent, 0);
    h.position.set(x, y, z);
    h.userData.strength = strength;
    h.visible = false;
    this.halos.push(h);
    return h;
  }

  setLightLevel(level) {
    this.level = level;
    for (const l of this.lights) l.intensity = l.userData.base * level;
    for (const h of this.halos) {
      h.material.opacity = h.userData.strength * level;
      h.visible = level > 0.01;
    }
  }

  update() {}
}

/** Place a thin box on each of the four faces of a square tower. */
function addOnFaces(batch, d, y, offsets, faces = [0, 1, 2, 3], scale = 1) {
  for (const f of faces) {
    const a = f * Math.PI / 2;
    for (const lx of offsets) {
      batch.add(Math.sin(a) * d + Math.cos(a) * lx, y, Math.cos(a) * d - Math.sin(a) * lx, a, scale);
    }
  }
}

/* ======================================================================= */
class BigBen extends Landmark {
  constructor() {
    super('Big Ben');
    const g = this.group;
    const stone = Mats.get('stone', 0xedcb8f);
    const trim = Mats.get('stoneTrim', 0xc79c5e);
    const gold = Mats.get('gold', 0xffc94a, { emissive: 0x6a4400, emissiveIntensity: 0.35 });
    const slate = Mats.get('slate', 0x35607a);
    const win = Mats.get('window', 0x3d4670, { emissive: 0xffc56a, emissiveIntensity: 0 });

    mesh(Geo.box(3.2, 0.6, 3.2), trim, 0, 0.3, 0, g);
    addOutline(mesh(Geo.box(2.2, 8, 2.2), stone, 0, 4.6, 0, g), 0.05);
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      mesh(Geo.box(0.34, 8.4, 0.34), trim, x * 1.1, 4.8, z * 1.1, g);
    }
    mesh(Geo.box(2.5, 0.2, 2.5), trim, 0, 3.1, 0, g);
    mesh(Geo.box(2.5, 0.2, 2.5), trim, 0, 6.1, 0, g);

    const windows = new InstanceBatch(Geo.box(0.26, 0.5, 0.06), win, { cast: false });
    for (const y of [1.6, 2.35, 4.2, 4.95, 7.0, 7.75]) addOnFaces(windows, 1.11, y, [-0.45, 0.45]);
    windows.build(g);

    // Clock stage
    addOutline(mesh(Geo.box(2.8, 2.8, 2.8), stone, 0, 10.0, 0, g), 0.05);
    mesh(Geo.box(3.05, 0.25, 3.05), trim, 0, 8.65, 0, g);
    mesh(Geo.box(3.05, 0.25, 3.05), trim, 0, 11.45, 0, g);
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      mesh(Geo.box(0.3, 3.0, 0.3), trim, x * 1.4, 10.0, z * 1.4, g);
    }

    // Clock faces (emissive at night) with live hands
    this.clockMat = Mats.toon(0xffffff, {
      map: Tex.clockFace(), emissive: 0xffe3a6, emissiveMap: Tex.clockFace(), emissiveIntensity: 0,
    });
    const faceGeo = new THREE.CircleGeometry(1.08, 40);
    const ringGeo = new THREE.TorusGeometry(1.12, 0.09, 6, 40);
    const hourGeo = new THREE.BoxGeometry(0.1, 0.55, 0.03); hourGeo.translate(0, 0.22, 0);
    const minGeo = new THREE.BoxGeometry(0.065, 0.86, 0.03); minGeo.translate(0, 0.36, 0);
    const handMat = Mats.get('hands', 0x1d1a2e);
    this.hands = [];
    for (let f = 0; f < 4; f++) {
      const a = f * Math.PI / 2;
      const face = new THREE.Group();
      face.position.set(Math.sin(a) * 1.41, 10.0, Math.cos(a) * 1.41);
      face.rotation.y = a;
      mesh(faceGeo, this.clockMat, 0, 0, 0.005, face, false);
      mesh(ringGeo, gold, 0, 0, 0.01, face, false);
      const hour = mesh(hourGeo, handMat, 0, 0, 0.04, face, false);
      const min = mesh(minGeo, handMat, 0, 0, 0.07, face, false);
      this.hands.push({ hour, min });
      g.add(face);
      this.addHalo(0xffe2a0, 5.5, Math.sin(a) * 1.6, 10.0, Math.cos(a) * 1.6, 0.5);
    }

    // Belfry with glowing openings
    mesh(Geo.box(2.4, 1.4, 2.4), stone, 0, 12.3, 0, g);
    this.belfryMat = Mats.get('belfry', 0x3a2f55, { emissive: 0xffb050, emissiveIntensity: 0 });
    const openings = new InstanceBatch(Geo.box(0.36, 0.92, 0.06), this.belfryMat, { cast: false });
    addOnFaces(openings, 1.21, 12.3, [-0.65, 0, 0.65]);
    openings.build(g);
    mesh(Geo.box(2.6, 0.14, 2.6), gold, 0, 13.05, 0, g);

    // Spire roof
    addOutline(mesh(Geo.pyramid(1.78, 3.6), slate, 0, 14.92, 0, g), 0.05);
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      mesh(Geo.cone(0.16, 1.1, 6), slate, x * 1.15, 13.65, z * 1.15, g);
      mesh(Geo.sphere(0.09, 8, 6), gold, x * 1.15, 14.25, z * 1.15, g);
    }
    mesh(Geo.cyl(0.05, 0.1, 1.7, 6), gold, 0, 17.4, 0, g);
    mesh(Geo.sphere(0.15, 10, 8), gold, 0, 18.3, 0, g);

    this.addLight(0xffd28a, 1.7, 20, 0, 9.5, 2.6);
    this.group.scale.setScalar(0.82);
  }

  setLightLevel(level) {
    super.setLightLevel(level);
    this.clockMat.emissiveIntensity = level * 0.95;
    this.belfryMat.emissiveIntensity = level * 1.1;
  }

  /** Hands follow the simulated time of day (24 h per 15 s cycle). */
  update(dt, ctx) {
    const h = ctx.hours;
    const hourA = -((h % 12) / 12) * TAU;
    const minA = -(h % 1) * TAU;
    for (const hd of this.hands) {
      hd.hour.rotation.z = hourA;
      hd.min.rotation.z = minA;
    }
  }
}

/* ======================================================================= */
class Westminster extends Landmark {
  constructor() {
    super('Palace of Westminster');
    const g = this.group;
    const stone = Mats.get('stone', 0xedcb8f);
    const trim = Mats.get('stoneTrim', 0xc79c5e);
    const slate = Mats.get('slate', 0x35607a);
    const gold = Mats.get('gold', 0xffc94a);
    const win = Mats.get('window');

    addOutline(mesh(Geo.box(6.6, 2.0, 2.0), stone, 0, 1.0, 0, g), 0.04);
    mesh(Geo.prism(6.6, 2.0, 0.85), slate, 0, 2.0, 0, g);
    const pinn = new InstanceBatch(Geo.cone(0.1, 0.75, 5), trim);
    const windows = new InstanceBatch(Geo.box(0.22, 0.42, 0.06), win, { cast: false });
    for (let x = -3.0; x <= 3.01; x += 0.75) {
      pinn.add(x, 2.3, 1.0); pinn.add(x, 2.3, -1.0);
    }
    for (let x = -2.8; x <= 2.81; x += 0.7) {
      for (const y of [0.7, 1.45]) { windows.add(x, y, 1.01, 0); windows.add(x, y, -1.01, Math.PI); }
    }
    // Central lobby spire
    mesh(Geo.cyl(0.42, 0.48, 1.3, 8), stone, 0.4, 2.55, 0, g);
    mesh(Geo.cone(0.48, 1.5, 8), slate, 0.4, 3.95, 0, g);
    mesh(Geo.sphere(0.07, 6, 4), gold, 0.4, 4.75, 0, g);

    // Victoria Tower
    addOutline(mesh(Geo.box(1.7, 5.4, 1.7), stone, -3.9, 2.7, 0, g), 0.04);
    mesh(Geo.box(1.9, 0.2, 1.9), trim, -3.9, 5.45, 0, g);
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) pinn.add(-3.9 + x * 0.8, 5.85, z * 0.8, 0, 1.3);
    for (const y of [1.2, 2.4, 3.6, 4.6]) {
      windows.add(-3.9, y, 0.86, 0); windows.add(-3.9, y, -0.86, Math.PI);
      windows.add(-3.04, y, 0, Math.PI / 2); windows.add(-4.76, y, 0, -Math.PI / 2);
    }
    pinn.build(g);
    windows.build(g);
    mesh(Geo.cyl(0.035, 0.035, 1.5, 5), Mats.get('hands', 0x1d1a2e), -3.9, 6.3, 0, g);
    const flagGeo = new THREE.PlaneGeometry(0.95, 0.48, 6, 1);
    flagGeo.translate(0.475, 0, 0);
    this.flag = mesh(flagGeo, Mats.toon(0xffffff, { map: Tex.flag(), side: THREE.DoubleSide }), -3.9, 6.8, 0, g, false);
    this.flagBase = flagGeo.attributes.position.array.slice();
  }

  update(dt, ctx) {
    // Flag ripple: travelling sine wave along its length, amplitude grows toward the free end.
    const p = this.flag.geometry.attributes.position;
    const b = this.flagBase;
    const wind = 0.6 + ctx.windSpeed * 0.5;
    for (let i = 0; i < p.count; i++) {
      const x = b[i * 3];
      p.setZ(i, Math.sin(x * 6 - ctx.time * 7 * wind) * 0.09 * x);
    }
    p.needsUpdate = true;
    this.flag.rotation.y = -0.35 + Math.sin(ctx.time * 0.7) * 0.15;
  }
}

/* ======================================================================= */
class LondonEye extends Landmark {
  constructor() {
    super('London Eye');
    const g = this.group;
    this.R = 4.6;
    this.hubY = 5.55;
    this.angle = 0;
    const white = Mats.get('eyeWhite', 0xf3f5fb);
    const steel = Mats.get('eyeSteel', 0xb9c1d6);

    // Base platform & A-frame legs (behind the wheel)
    mesh(Geo.box(3.6, 0.22, 1.6), Mats.get('embank', 0xe0d3b6), 0, 0.11, 0.3, g);
    const hub = new THREE.Vector3(0, this.hubY, -0.35);
    beam(new THREE.Vector3(-1.8, 0, -2.6), hub, 0.16, steel, g);
    beam(new THREE.Vector3(1.8, 0, -2.6), hub, 0.16, steel, g);
    beam(new THREE.Vector3(-1.2, 1.8, -1.95), new THREE.Vector3(1.2, 1.8, -1.95), 0.08, steel, g);
    beam(new THREE.Vector3(0, 0, -3.4), new THREE.Vector3(0, this.hubY - 0.3, -0.5), 0.05, steel, g);

    // Rotating wheel
    this.wheel = new THREE.Group();
    this.wheel.position.y = this.hubY;
    g.add(this.wheel);
    const rimGeo = new THREE.TorusGeometry(this.R, 0.085, 6, 80);
    for (const z of [-0.22, 0.22]) mesh(rimGeo, white, 0, 0, z, this.wheel);
    mesh(new THREE.TorusGeometry(this.R - 0.42, 0.05, 5, 80), white, 0, 0, 0, this.wheel);
    const spokes = new InstanceBatch(Geo.cyl(0.024, 0.024, 1, 4), steel, { cast: true });
    const N = 16;
    for (let i = 0; i < N * 2; i++) {
      const a = (i / (N * 2)) * TAU;
      for (const z of [-0.22, 0.22]) {
        spokes.add(Math.cos(a) * this.R / 2, Math.sin(a) * this.R / 2, z, [0, 0, a - Math.PI / 2], [1, this.R, 1]);
      }
    }
    spokes.build(this.wheel);
    const hubMesh = mesh(Geo.cyl(0.42, 0.42, 0.7, 14), white, 0, 0, 0, this.wheel);
    hubMesh.rotation.x = Math.PI / 2;
    mesh(Geo.sphere(0.2, 10, 8), Mats.get('gold', 0xffc94a), 0, 0, 0.38, this.wheel);

    // Colour-changing LED strip on the rim
    this.ledMat = Mats.toon(0x6b5a8a, { emissive: 0xff66cc, emissiveIntensity: 0 });
    mesh(new THREE.TorusGeometry(this.R + 0.1, 0.05, 4, 120), this.ledMat, 0, 0, 0, this.wheel, false);

    // Capsules: one InstancedMesh, matrices recomputed so they stay upright.
    this.capsuleMat = Mats.toon(0xcdeeff, { emissive: 0xa6e0ff, emissiveIntensity: 0 });
    this.capsules = new THREE.InstancedMesh(Geo.sphere(0.3, 12, 8), this.capsuleMat, N);
    this.capsules.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.capsules.castShadow = true;
    this.capsules.frustumCulled = false;
    g.add(this.capsules);
    this.N = N;
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3(0.95, 0.85, 1.55);

    this.light = this.addLight(0xff77cc, 1.8, 16, 0, this.hubY, 1.6);
    this.hubHalo = this.addHalo(0xff88cc, 14, 0, this.hubY, 0.1, 0.22);
  }

  setLightLevel(level) {
    super.setLightLevel(level);
    this.ledMat.emissiveIntensity = level * 1.25;
    this.capsuleMat.emissiveIntensity = level * 0.55;
  }

  update(dt, ctx) {
    this.angle += dt * 0.16;
    this.wheel.rotation.z = this.angle;
    const r = this.R + 0.36;
    for (let i = 0; i < this.N; i++) {
      const a = this.angle + (i / this.N) * TAU;
      this._p.set(Math.cos(a) * r, this.hubY + Math.sin(a) * r, 0);
      this._m.compose(this._p, this._q, this._s);
      this.capsules.setMatrixAt(i, this._m);
    }
    this.capsules.instanceMatrix.needsUpdate = true;
    // Night illumination slowly cycles pink → violet → blue.
    const hue = 0.8 + 0.12 * Math.sin(ctx.time * 0.45);
    this.ledMat.emissive.setHSL(hue % 1, 0.9, 0.62);
    this.light.color.copy(this.ledMat.emissive);
    this.hubHalo.material.color.copy(this.ledMat.emissive);
  }
}

/* ======================================================================= */
class TowerBridge extends Landmark {
  constructor() {
    super('Tower Bridge');
    const g = this.group;
    const stone = Mats.get('bridgeStone', 0xeee3cc);
    const pier = Mats.get('pier', 0xb9ad98);
    const slate = Mats.get('slate', 0x35607a);
    const blue = Mats.get('bridgeBlue', 0x3f8bd0);
    const deck = Mats.get('deck', 0x615d78);
    const gold = Mats.get('gold', 0xffc94a);
    const win = Mats.get('window');
    const bulb = Mats.get('lampBulb', 0xfff2c8, { emissive: 0xffcf6a, emissiveIntensity: 0 });

    const T = 1.35;          // tower centre offset along Z
    const windows = new InstanceBatch(Geo.box(0.2, 0.36, 0.05), win, { cast: false });
    const turretCaps = new InstanceBatch(Geo.pyramid(0.26, 0.7), slate);
    for (const sz of [-1, 1]) {
      const z = sz * T;
      mesh(Geo.box(1.9, 0.55, 1.35), pier, 0, 0.15, z, g);
      addOutline(mesh(Geo.box(1.3, 3.8, 1.05), stone, 0, 2.3, z, g), 0.04);
      for (const [x, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        mesh(Geo.box(0.34, 4.3, 0.34), stone, x * 0.66, 2.55, z + dz * 0.53, g);
        turretCaps.add(x * 0.66, 5.05, z + dz * 0.53);
      }
      addOutline(mesh(Geo.pyramid(0.86, 1.5), slate, 0, 4.95, z, g), 0.04);
      mesh(Geo.sphere(0.08, 6, 4), gold, 0, 5.75, z, g);
      // dark arch where the road passes through the tower
      mesh(Geo.box(0.95, 0.9, 1.09), Mats.get('archDark', 0x3a3352), 0, 1.45, z, g, false);
      for (const y of [2.5, 3.3]) {
        windows.add(0.66, y, z, Math.PI / 2); windows.add(-0.66, y, z, -Math.PI / 2);
        windows.add(0, y, z + 0.53, 0); windows.add(0, y, z - 0.53, Math.PI);
      }
    }
    turretCaps.build(g);
    windows.build(g);

    // High-level walkways (the iconic blue)
    for (const x of [-0.38, 0.38]) mesh(Geo.box(0.32, 0.34, 2 * T - 1.0), blue, x, 4.05, 0, g);
    mesh(Geo.box(1.0, 0.1, 2 * T - 1.0), blue, 0, 4.25, 0, g);

    // Bascules (drawbridge leaves) — pivot groups at the tower faces
    const leafLen = T - 0.53;
    this.bascules = [];
    for (const sz of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(0, 1.0, sz * leafLen);
      const leaf = mesh(Geo.box(1.1, 0.16, leafLen), deck, 0, 0, -sz * leafLen / 2, pivot);
      mesh(Geo.box(0.06, 0.18, leafLen), blue, 0.52, 0.14, -sz * leafLen / 2, pivot);
      mesh(Geo.box(0.06, 0.18, leafLen), blue, -0.52, 0.14, -sz * leafLen / 2, pivot);
      leaf.castShadow = true;
      g.add(pivot);
      this.bascules.push({ pivot, sign: sz });
    }

    // Side spans, blue suspension chains. The south span ramps down to the
    // bank; the north span ends on a stone abutment beside the road loop.
    const spanStart = T + 0.53;
    for (const sz of [-1, 1]) {
      const spanEnd = sz < 0 ? 2.6 : 3.6;
      const len = spanEnd - spanStart;
      mesh(Geo.box(1.1, 0.16, len), deck, 0, 1.0, sz * (spanStart + len / 2), g);
      if (sz > 0) {
        const rampLen = 1.7;
        const ramp = mesh(Geo.box(1.1, 0.14, Math.hypot(rampLen, 1.0)), deck, 0, 0.5, spanEnd + rampLen / 2, g);
        ramp.rotation.x = Math.atan2(1.0, rampLen);
      } else {
        mesh(Geo.box(1.3, 1.0, 0.5), Mats.get('pier', 0xb9ad98), 0, 0.5, -spanEnd + 0.05, g);
      }
      for (const x of [-0.55, 0.55]) {
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(x, 3.7, sz * (T + 0.45)),
          new THREE.Vector3(x, 1.6, sz * 2.4),
          new THREE.Vector3(x, 1.3, sz * spanEnd));
        mesh(new THREE.TubeGeometry(curve, 16, 0.065, 5, false), blue, 0, 0, 0, g);
      }
      mesh(Geo.box(0.5, 1.5, 0.5), stone, 0.55, 0.75, sz * spanEnd, g);
      mesh(Geo.box(0.5, 1.5, 0.5), stone, -0.55, 0.75, sz * spanEnd, g);
    }

    // Deck lamps
    const lamps = new InstanceBatch(Geo.sphere(0.07, 8, 6), bulb, { cast: false });
    for (const sz of [-1, 1]) for (const x of [-0.56, 0.56]) {
      lamps.add(x, 1.32, sz * 2.15); lamps.add(x, 1.32, sz * (sz < 0 ? 2.5 : 3.3));
    }
    lamps.build(g);

    this.addLight(0xffd59a, 1.5, 12, 0, 3.0, 0);
    this.addHalo(0xffe0a0, 3.0, 0, 4.1, 0, 0.45);
    for (const sz of [-1, 1]) this.addHalo(0xffe6b0, 2.2, 0, 3.0, sz * (T + 0.6), 0.5);
    this.open = 0;
  }

  /** Bascules open while the boat is near (eased, so it looks hydraulic). */
  update(dt, ctx) {
    const worldX = this.group.position.x;
    const near = Math.abs(ctx.boatX - worldX) < 3.6 ? 1 : 0;
    this.open = damp(this.open, near, 1.6, dt);
    const a = this.open * 1.15;
    for (const b of this.bascules) b.pivot.rotation.x = b.sign > 0 ? a : -a;
  }
}

/* ======================================================================= */
class Shard extends Landmark {
  constructor() {
    super('The Shard');
    const g = this.group;
    this.glass = Mats.toon(0xa8d4ec, { emissive: 0x8fd0ff, emissiveIntensity: 0 });
    addOutline(mesh(Geo.pyramid(1.3, 9.6), this.glass, 0, 4.8, 0, g), 0.04);
    const tip = mesh(Geo.pyramid(0.22, 1.4), this.glass, 0.08, 9.65, 0.05, g);
    tip.rotation.z = 0.08;
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0x551111 });
    mesh(Geo.sphere(0.09, 8, 6), this.beaconMat, 0, 10.1, 0, g, false);
    this.beaconHalo = makeHalo(0xff3030, 1.6, g, 0);
    this.beaconHalo.position.set(0, 10.1, 0);
    this.addLight(0x9fd8ff, 1.2, 12, 0, 3.2, 2.0);
  }

  setLightLevel(level) {
    super.setLightLevel(level);
    this.glass.emissiveIntensity = level * 0.32;
  }

  update(dt, ctx) {
    const blink = (Math.sin(ctx.time * 3.2) > 0.6 ? 1 : 0) * this.level;
    this.beaconMat.color.setRGB(0.35 + 0.65 * blink, 0.08, 0.08);
    this.beaconHalo.material.opacity = blink * 0.9;
    this.beaconHalo.visible = blink > 0;
  }
}
