/* world.js
 * Scene content: floating island, Big Ben, London Eye, Tower Bridge,
 * the Thames ribbon, a telephone box and drifting clouds.
 *
 * Class layout:
 *   Landmark            base class: group placement + lamp registration
 *     BigBen, LondonEye, TowerBridge, TelephoneBox
 *   Island              rock + grass + trees, owns the floating bob
 *   River               wavy Thames ribbon (CPU-animated vertices)
 *   CloudLayer          toon clouds slowly orbiting the island
 *   World               owns everything above and exposes update/apply hooks
 *
 * Lamp system: every light that should switch on at dusk is registered in
 * `world.lamps` (emissive materials + PointLights). World.setLamp(level) drives all
 * of them from one 0..1 value computed by DayNightCycle.
 */

/** Add a mesh with shadows enabled. Returns the mesh for further tweaking. */
function addMesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Thin box stretched between two points (used for lattice legs and spokes). */
function beam(parent, from, to, thickness, material) {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, len, thickness), material);
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * Inverted cone used as the island's underside. Vertices get a seeded jitter and
 * the geometry is de-indexed with flat normals, which gives a low-poly rock look.
 */
function buildRockGeometry(radius, height) {
  const geo = new THREE.ConeGeometry(radius, height, 10, 3, false);
  geo.rotateX(Math.PI);                                    // apex points down
  const rnd = mulberry32(99);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const j = 1 + (rnd() - 0.5) * 0.12;                    // radial jitter
    pos.setXYZ(i, x * j, y + (rnd() - 0.5) * 0.4, z * j);
  }
  // Base sits just under the grass slab (grass bottom is at y = -0.6).
  geo.translate(0, -0.6 - height / 2, 0);
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

/** All materials live here so the season/lamp code can reach them by name. */
function createMaterials() {
  const gradientMap = getToonGradient();
  const toon = (color, opts) =>
    new THREE.MeshToonMaterial(Object.assign({ color: color, gradientMap: gradientMap }, opts || {}));
  return {
    grass: toon(0x8fd66b),
    rock: toon(0x8f7b66),
    stone: toon(0xf1dfb0),        // Portland-stone cream
    stoneDark: toon(0x9c8a66),
    roof: toon(0x4d5a6b),
    gold: toon(0xf5c84c),
    white: toon(0xf6f6f0),
    steel: toon(0xa8b8c8),
    red: toon(0xc9372f),          // London phone-box red
    blue: toon(0x2f6fb0),
    trunk: toon(0x6e4e2e),
    tree: toon(0x2e9e4a),
    hand: toon(0x2b2b33),
    water: toon(0x47b4ec),
    // Emissive "lamp" materials: their emissiveIntensity is driven by the day/night cycle.
    windowLit: toon(0x3d3a4a, { emissive: 0xffd27a, emissiveIntensity: 0 }),
    faceLit: toon(0xffffff, { emissive: 0xfff1c0, emissiveIntensity: 0 }),
    cabinLit: toon(0xe9f2ff, { emissive: 0xffe08a, emissiveIntensity: 0 }),
  };
}

// Tree positions chosen by hand so nothing overlaps the landmarks or the river.
const TREE_SPOTS = [
  [-10, -5], [-7, -9.5], [-3.5, -10], [1, -10.5], [5.5, -9], [9.5, -6],
  [10.5, -1], [10, 5], [8, 8.5], [4, 9.5], [0, 9.5], [-4, 8.5], [-8.5, 7.5], [-11.5, -1.5],
];

function buildTrees(parent, mats, spots) {
  const trunkGeo = new THREE.CylinderGeometry(0.13, 0.17, 0.95, 6);
  const canopyGeo = new THREE.ConeGeometry(0.8, 2.0, 7);
  spots.forEach(([x, z], i) => {
    const group = new THREE.Group();
    group.position.set(x, 1.0, z);                       // grass top surface
    group.scale.setScalar(0.85 + ((i * 37) % 10) / 25);   // deterministic size variety
    parent.add(group);
    addMesh(group, trunkGeo, mats.trunk, 0, 0.47, 0);
    addMesh(group, canopyGeo, mats.tree, 0, 1.95, 0);
  });
}

/* ------------------------------------------------------------------ */
/* Island                                                              */
/* ------------------------------------------------------------------ */
class Island {
  constructor(scene, mats) {
    this.group = new THREE.Group();
    scene.add(this.group);

    // Grass slab: top at y = 1.0, bottom at y = -0.6.
    addMesh(this.group, new THREE.CylinderGeometry(14, 12.6, 1.6, 56), mats.grass, 0, 0.2, 0);
    // Stone underside (low-poly, flat-shaded).
    addMesh(this.group, buildRockGeometry(12.6, 11), mats.rock, 0, 0, 0);
    // A few loose rock chunks drifting underneath.
    const rnd = mulberry32(2026);
    const chunks = [[-3.5, -13, 2.5, 1.0], [4, -15.5, -1, 0.8], [1.5, -10.2, 6.2, 0.6], [-6, -9.5, -5, 0.55]];
    for (const [x, y, z, s] of chunks) {
      const m = addMesh(this.group, new THREE.DodecahedronGeometry(s * 1.2, 0), mats.rock, x, y, z);
      m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    }
    buildTrees(this.group, mats, TREE_SPOTS);
  }

  /** Gentle vertical bob plus a small sway, so the island reads as floating. */
  update(dt, t) {
    this.group.position.y = Math.sin(t * 0.9) * 0.35;
    this.group.rotation.y = Math.sin(t * 0.15) * 0.05;
    this.group.rotation.z = Math.sin(t * 0.6) * 0.012;
  }
}

/* ------------------------------------------------------------------ */
/* Landmark base class                                                 */
/* ------------------------------------------------------------------ */
class Landmark {
  constructor(parent, position, lamps) {
    this.group = new THREE.Group();
    this.group.position.copy(position);
    parent.add(this.group);
    this.lamps = lamps;                    // shared registry: { materials[], lights[] }
  }

  /** Register a PointLight that should switch on at dusk (intensity is set by World.setLamp). */
  registerLight(light) {
    this.group.add(light);
    this.lamps.lights.push(light);
  }

  update(dt, t) {}
}

/* ------------------------------------------------------------------ */
/* Big Ben                                                             */
/* ------------------------------------------------------------------ */
class BigBen extends Landmark {
  constructor(parent, mats, lamps, position) {
    super(parent, position, lamps);
    const g = this.group;

    // Stacked volumes, bottom to top (local y).
    addMesh(g, new THREE.BoxGeometry(1.8, 0.6, 1.8), mats.stoneDark, 0, 0.3, 0);        // plinth    0.0 - 0.6
    addMesh(g, new THREE.BoxGeometry(1.3, 5.6, 1.3), mats.stone, 0, 3.4, 0);           // shaft     0.6 - 6.2
    addMesh(g, new THREE.BoxGeometry(1.6, 2.4, 1.6), mats.stone, 0, 7.4, 0);           // clock     6.2 - 8.6
    addMesh(g, new THREE.BoxGeometry(1.8, 0.25, 1.8), mats.stoneDark, 0, 8.725, 0);    // cornice   8.6 - 8.85
    addMesh(g, new THREE.BoxGeometry(1.4, 1.6, 1.4), mats.stone, 0, 9.65, 0);          // belfry    8.85 - 10.45
    addMesh(g, new THREE.BoxGeometry(1.6, 0.2, 1.6), mats.stoneDark, 0, 10.55, 0);     // cornice  10.45 - 10.65
    addMesh(g, new THREE.ConeGeometry(1.05, 2.2, 4), mats.roof, 0, 11.75, 0).rotation.y = Math.PI / 4;  // roof
    addMesh(g, new THREE.ConeGeometry(0.14, 1.4, 8), mats.gold, 0, 13.55, 0);          // spire

    // Lit windows on the shaft (4 faces x 2 rows).
    const normals = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    for (const [nx, nz] of normals) {
      for (const y of [3.2, 4.8]) {
        const geo = nz !== 0
          ? new THREE.BoxGeometry(0.4, 0.7, 0.03)
          : new THREE.BoxGeometry(0.03, 0.7, 0.4);
        addMesh(g, geo, mats.windowLit, nx * 0.66, y, nz * 0.66);
      }
    }

    // Four clock faces on the clock stage, each with two hand pivots.
    this.hands = [];
    const faceY = 7.4;
    const off = 0.81;
    const faces = [
      { pos: [0, faceY, off], rot: [Math.PI / 2, 0, 0] },
      { pos: [0, faceY, -off], rot: [-Math.PI / 2, 0, 0] },
      { pos: [off, faceY, 0], rot: [0, 0, -Math.PI / 2] },
      { pos: [-off, faceY, 0], rot: [0, 0, Math.PI / 2] },
    ];
    for (const f of faces) {
      const face = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.05, 32), mats.faceLit);
      face.position.set(f.pos[0], f.pos[1], f.pos[2]);
      face.rotation.set(f.rot[0], f.rot[1], f.rot[2]);
      g.add(face);

      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.06, 6, 32), mats.gold);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.025;
      face.add(rim);

      // Hands: pivot at the face centre, rotate about the face normal (local Y).
      const hour = new THREE.Group();
      hour.position.set(0, 0.03, 0);
      face.add(hour);
      addMesh(hour, new THREE.BoxGeometry(0.07, 0.02, 0.3), mats.hand, 0, 0, 0.15);

      const minute = new THREE.Group();
      minute.position.set(0, 0.035, 0);
      face.add(minute);
      addMesh(minute, new THREE.BoxGeometry(0.04, 0.02, 0.46), mats.hand, 0, 0, 0.23);

      this.hands.push({ hour, minute });
    }

    // Warm light from the clock stage, enabled at dusk.
    const light = new THREE.PointLight(0xffd27a, 0, 14, 1.5);
    light.position.set(0, 7.4, 1.6);
    this.registerLight(light);
  }

  /** Hands run at cartoon speed: one minute revolution per 8 s. */
  update(dt, t) {
    const minuteAngle = -t * (TAU / 8);
    const hourAngle = -t * (TAU / 96);
    for (const h of this.hands) {
      h.minute.rotation.y = minuteAngle;
      h.hour.rotation.y = hourAngle;
    }
  }
}

/* ------------------------------------------------------------------ */
/* London Eye                                                          */
/* ------------------------------------------------------------------ */
class LondonEye extends Landmark {
  constructor(parent, mats, lamps, position) {
    super(parent, position, lamps);
    const g = this.group;
    const R = 3.9;          // wheel radius
    const hubY = 5.6;       // hub height above the plinth

    addMesh(g, new THREE.BoxGeometry(5.6, 0.3, 2.2), mats.stoneDark, 0, 0.15, 0);
    // A-frame support legs.
    beam(g, new THREE.Vector3(-2.6, 0.3, 0), new THREE.Vector3(0, hubY, 0), 0.3, mats.steel);
    beam(g, new THREE.Vector3(2.6, 0.3, 0), new THREE.Vector3(0, hubY, 0), 0.3, mats.steel);

    // The wheel turns around its own pivot (this.wheel), so spokes and cabins rotate with it.
    this.wheel = new THREE.Group();
    this.wheel.position.set(0, hubY, 0);
    g.add(this.wheel);
    addMesh(this.wheel, new THREE.TorusGeometry(R, 0.12, 8, 48), mats.white, 0, 0, 0);
    addMesh(this.wheel, new THREE.CylinderGeometry(0.35, 0.35, 0.7, 12), mats.steel, 0, 0, 0)
      .rotation.x = Math.PI / 2;

    const SPOKES = 16;
    const origin = new THREE.Vector3(0, 0, 0);
    this.holders = [];
    for (let i = 0; i < SPOKES; i++) {
      const a = (i / SPOKES) * TAU;
      const rim = new THREE.Vector3(Math.cos(a) * R, Math.sin(a) * R, 0);
      beam(this.wheel, origin, rim, 0.05, mats.steel);

      // Capsule holder: counter-rotated each frame so cabins always hang upright.
      const holder = new THREE.Group();
      holder.position.copy(rim);
      this.wheel.add(holder);
      addMesh(holder, new THREE.BoxGeometry(0.55, 0.5, 0.55), mats.cabinLit, 0, -0.35, 0);
      this.holders.push(holder);
    }

    this.angle = 0;
    const light = new THREE.PointLight(0xffd27a, 0, 12, 1.5);
    light.position.set(0, hubY, 4.0);
    this.registerLight(light);
  }

  update(dt, t) {
    this.angle += dt * 0.25;
    this.wheel.rotation.z = this.angle;
    for (const h of this.holders) h.rotation.z = -this.angle;
  }
}

/* ------------------------------------------------------------------ */
/* Tower Bridge                                                        */
/* ------------------------------------------------------------------ */
class TowerBridge extends Landmark {
  constructor(parent, mats, lamps, position) {
    super(parent, position, lamps);
    const g = this.group;

    // Two towers on either bank of the Thames (local x = +-3.4).
    for (const x of [-3.4, 3.4]) {
      addMesh(g, new THREE.BoxGeometry(1.7, 0.8, 1.7), mats.stoneDark, x, 0.4, 0);       // pier
      addMesh(g, new THREE.BoxGeometry(1.3, 5.2, 1.3), mats.stone, x, 3.4, 0);           // body
      addMesh(g, new THREE.BoxGeometry(1.6, 0.4, 1.6), mats.stoneDark, x, 6.2, 0);       // top band
      addMesh(g, new THREE.ConeGeometry(0.7, 1.6, 4), mats.blue, x, 7.2, 0).rotation.y = Math.PI / 4;
      for (const [dx, dz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
        addMesh(g, new THREE.CylinderGeometry(0.16, 0.16, 1.4, 8), mats.stone, x + dx, 7.1, dz);
        addMesh(g, new THREE.ConeGeometry(0.22, 0.8, 8), mats.blue, x + dx, 8.2, dz);
      }
      // Lit windows on the two broad faces.
      for (const y of [2.0, 3.6, 5.0]) {
        addMesh(g, new THREE.BoxGeometry(0.5, 0.4, 0.03), mats.windowLit, x, y, 0.67);
        addMesh(g, new THREE.BoxGeometry(0.5, 0.4, 0.03), mats.windowLit, x, y, -0.67);
      }
    }

    // Roadway deck spanning the river at y = 2.4 (above the water surface).
    addMesh(g, new THREE.BoxGeometry(7.0, 0.35, 1.5), mats.steel, 0, 2.4, 0);
    // Glass-sided high-level walkway between the towers.
    addMesh(g, new THREE.BoxGeometry(6.6, 0.25, 0.45), mats.stoneDark, 0, 5.0, 0);
    addMesh(g, new THREE.BoxGeometry(6.6, 0.45, 0.04), mats.windowLit, 0, 5.3, 0.24);
    addMesh(g, new THREE.BoxGeometry(6.6, 0.45, 0.04), mats.windowLit, 0, 5.3, -0.24);

    const light = new THREE.PointLight(0xffd27a, 0, 12, 1.5);
    light.position.set(0, 4.5, 2.5);
    this.registerLight(light);
  }
}

/* ------------------------------------------------------------------ */
/* Telephone box                                                       */
/* ------------------------------------------------------------------ */
class TelephoneBox extends Landmark {
  constructor(parent, mats, lamps, position) {
    super(parent, position, lamps);
    addMesh(this.group, new THREE.BoxGeometry(0.62, 1.1, 0.62), mats.red, 0, 0.55, 0);
    addMesh(this.group, new THREE.BoxGeometry(0.7, 0.14, 0.7), mats.white, 0, 1.17, 0);
  }
}

/* ------------------------------------------------------------------ */
/* Thames                                                              */
/* ------------------------------------------------------------------ */
class River {
  constructor(parent, mats) {
    const geo = new THREE.PlaneGeometry(3.6, 26, 2, 16);
    geo.rotateX(-Math.PI / 2);                        // lie flat in XZ
    this.geo = geo;
    this.base = geo.attributes.position.array.slice(); // rest positions for the wave function
    this.mesh = addMesh(parent, geo, mats.water, 3, 1.02, 0);
    this.mesh.castShadow = false;
  }

  /** Cheap wave field: three summed sines per vertex, updated on the CPU. */
  update(dt, t) {
    const pos = this.geo.attributes.position;
    const b = this.base;
    for (let i = 0; i < pos.count; i++) {
      const x = b[i * 3];
      const z = b[i * 3 + 2];
      const y = Math.sin(x * 2.2 + t * 1.8) * 0.03
        + Math.sin(z * 0.9 - t * 1.3) * 0.05
        + Math.sin((x + z) * 3.1 + t * 2.6) * 0.015;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/* Clouds                                                              */
/* ------------------------------------------------------------------ */
class CloudLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.material = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: getToonGradient() });
    this.white = new THREE.Color(0xffffff);
    const geo = new THREE.SphereGeometry(1, 10, 7);
    const rnd = mulberry32(7);
    // Clouds sit well outside the island and fade into fog; the whole layer slowly orbits.
    for (let i = 0; i < 9; i++) {
      const cloud = new THREE.Group();
      const angle = (i / 9) * TAU + rnd() * 0.3;
      const r = 80 + rnd() * 15;
      cloud.position.set(Math.cos(angle) * r, -10 + rnd() * 26, Math.sin(angle) * r);
      const puffs = 3 + Math.floor(rnd() * 3);
      for (let k = 0; k < puffs; k++) {
        const m = new THREE.Mesh(geo, this.material);
        const s = 2.5 + rnd() * 2.2;
        m.scale.set(s * 1.4, s * 0.8, s);
        m.position.set((k - puffs / 2) * 2.8, rnd() * 0.9, (rnd() - 0.5) * 2);
        cloud.add(m);
      }
      this.group.add(cloud);
    }
  }

  /** Clouds darken with the horizon colour, so they follow the day/night cycle. */
  setTint(horizonColor) {
    this.material.color.copy(this.white).lerp(horizonColor, 0.35);
  }

  update(dt) {
    this.group.rotation.y += dt * 0.012;
  }
}

/* ------------------------------------------------------------------ */
/* World: owns every object above                                      */
/* ------------------------------------------------------------------ */
class World {
  constructor(scene) {
    this.mats = createMaterials();
    this.lamps = {
      materials: [this.mats.windowLit, this.mats.faceLit, this.mats.cabinLit],
      lights: [],
    };

    this.island = new Island(scene, this.mats);
    const parent = this.island.group;          // landmarks bob with the island
    this.river = new River(parent, this.mats);
    this.bigBen = new BigBen(parent, this.mats, this.lamps, new THREE.Vector3(0, 1.0, -2.5));
    this.eye = new LondonEye(parent, this.mats, this.lamps, new THREE.Vector3(-8.5, 1.0, 3.0));
    this.bridge = new TowerBridge(parent, this.mats, this.lamps, new THREE.Vector3(3, 1.0, 0));
    this.phoneBox = new TelephoneBox(parent, this.mats, this.lamps, new THREE.Vector3(-4.5, 1.0, -4.5));
    this.clouds = new CloudLayer(scene);
    this.landmarks = [this.bigBen, this.eye, this.bridge, this.phoneBox];
  }

  update(dt, t) {
    this.island.update(dt, t);
    this.river.update(dt, t);
    for (const lm of this.landmarks) lm.update(dt, t);
    this.clouds.update(dt);
  }

  /** Season colours for grass and trees (blossom, leaves, snow are all driven by this). */
  applySeason(palette) {
    this.mats.grass.color.copy(palette.grass);
    this.mats.tree.color.copy(palette.tree);
  }

  /** Lamp level 0..1: emissive glow on windows and clock faces, plus the PointLights. */
  setLamp(level) {
    for (const m of this.lamps.materials) m.emissiveIntensity = level;
    for (const l of this.lamps.lights) l.intensity = level * 1.6;
  }

  setCloudTint(horizonColor) {
    this.clouds.setTint(horizonColor);
  }
}
