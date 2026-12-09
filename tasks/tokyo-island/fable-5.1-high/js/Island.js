/* global THREE, Utils */
/**
 * Island — the floating cartoon island: layered soil/rock body, maple trees,
 * a pond, stepping-stone path, stone lanterns, glowing crystals under the
 * island and a few small satellite rocks that bob independently.
 *
 * The island's local origin is the top surface (y = 0); landmarks and the
 * tower are added to `island.group` so they float together.
 */
class Island {
  constructor() {
    this.group = new THREE.Group();
    /** Satellite rocks live in world space (added to the scene by the App) so they bob independently. */
    this.satellites = new THREE.Group();
    this.bobAmplitude = 0.35;
    this.bobSpeed = 0.6;
    this.trees = [];
    this.rocks = [];
    this.lanternMaterial = Utils.toon(0xe7dfcf, { emissive: 0xffc46b, emissiveIntensity: 0 });
    this.crystalMaterial = Utils.toon(0x8fe3ff, { emissive: 0x4fd2ff, emissiveIntensity: 0.25 });
    this.pondMaterial = Utils.toon(0x4fc3f7, { emissive: 0x1e88e5, emissiveIntensity: 0.15 });
    this._build();
  }

  /** Cylinder whose radius is modulated by angle → irregular, hand-drawn silhouette. */
  _layer(rTop, rBottom, height, color, y) {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, height, 28, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const r = Math.hypot(x, z);
      if (r > 0.001) {
        const a = Math.atan2(z, x);
        const f = 1 + 0.07 * Math.sin(3 * a + 0.8) + 0.05 * Math.sin(7 * a + 2.0) + 0.03 * Math.sin(11 * a);
        pos.setXYZ(i, x * f, pos.getY(i), z * f);
      }
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, Utils.toon(color));
    mesh.position.y = y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  _build() {
    // --- Body ---------------------------------------------------------------
    this._layer(12.0, 12.5, 1.4, 0x6fd36a, -0.7);        // grass
    this._layer(12.5, 10.3, 3.0, 0x9b6b47, -2.9);        // top soil
    this._layer(10.3, 6.5, 3.6, 0x7d5236, -6.2);         // deep soil
    this._layer(6.5, 1.3, 5.0, 0x5d5a6e, -10.5);         // bedrock

    // Glowing crystals hanging under the island
    const crystalGeo = new THREE.OctahedronGeometry(1, 0);
    [[3.2, -9.5, 1.5, 1.4], [-2.6, -10.8, 2.2, 1.1], [0.5, -12.6, -1.0, 0.9], [-1.0, -9.0, -3.6, 1.2]].forEach((c) => {
      const crystal = new THREE.Mesh(crystalGeo, this.crystalMaterial);
      crystal.position.set(c[0], c[1], c[2]);
      crystal.scale.set(c[3] * 0.55, c[3] * 1.3, c[3] * 0.55);
      crystal.rotation.set(Utils.rand(-0.4, 0.4), Utils.rand(0, 6), Utils.rand(-0.4, 0.4));
      this.group.add(crystal);
    });

    // --- Pond with sandy rim -------------------------------------------------
    const pond = new THREE.Mesh(new THREE.CircleGeometry(2.3, 24), this.pondMaterial);
    pond.rotation.x = -Math.PI / 2;
    pond.position.set(-4.6, 0.04, 6.4);
    pond.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.RingGeometry(2.3, 2.9, 24), Utils.toon(0xd9c79a));
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(-4.6, 0.03, 6.4);
    rim.receiveShadow = true;
    this.group.add(pond, rim);
    this.pond = pond;

    // --- Stepping-stone path from the torii to the tower ---------------------
    const stones = [];
    const stoneGeo = new THREE.BoxGeometry(0.9, 0.14, 0.7);
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      const stone = new THREE.Mesh(stoneGeo);
      stone.position.set(
        Utils.lerp(5.6, 2.4, t) + Utils.rand(-0.15, 0.15), 0.05,
        Utils.lerp(4.4, 1.9, t) + Utils.rand(-0.15, 0.15)
      );
      stone.rotation.y = Utils.rand(-0.4, 0.4);
      stones.push(stone);
    }
    const path = Utils.mergeMeshes(stones, Utils.toon(0xbdb8b0));
    path.castShadow = false;
    this.group.add(path);

    // --- Stone lanterns (emissive fire boxes at night) ------------------------
    this._lantern(3.9, 4.3);
    this._lantern(5.6, 2.2);

    // --- Maple trees ---------------------------------------------------------
    const treeSpots = [
      [-9.6, 2.4], [-2.4, -9.6], [2.6, 9.1], [9.9, 0.4], [-7.6, 8.4], [3.1, -9.6], [-10.1, -1.6], [9.6, 6.4]
    ];
    const foliageColors = [0xd7263d, 0xf46036, 0xff9f1c, 0xc1121f, 0xe85d04];
    treeSpots.forEach((p, i) => this._tree(p[0], p[1], foliageColors[i % foliageColors.length]));

    // --- Bushes --------------------------------------------------------------
    const bushMat = Utils.toon(0x3fa65b);
    [[-1.6, 10.6, 0.7], [9.6, 3.6, 0.6], [0.4, -10.9, 0.8], [-10.8, 1.0, 0.55], [6.2, -8.6, 0.6], [-5.2, -9.6, 0.65]].forEach((b) => {
      const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(b[2], 1), bushMat);
      bush.position.set(b[0], b[2] * 0.6, b[1]);
      bush.scale.y = 0.8;
      bush.castShadow = true;
      this.group.add(bush);
    });

    // --- Satellite rocks floating around the island ---------------------------
    const rockMat = Utils.toon(0x6b6880);
    const grassMat = Utils.toon(0x6fd36a);
    for (let i = 0; i < 5; i++) {
      const rock = new THREE.Group();
      const size = Utils.rand(0.7, 1.4);
      const body = new THREE.Mesh(new THREE.DodecahedronGeometry(size, 0), rockMat);
      body.castShadow = true;
      const grass = new THREE.Mesh(new THREE.SphereGeometry(size * 0.95, 8, 6), grassMat);
      grass.scale.set(1, 0.3, 1);
      grass.position.y = size * 0.55;
      rock.add(body, grass);
      const angle = (i / 5) * Math.PI * 2 + Utils.rand(-0.4, 0.4);
      const radius = Utils.rand(15, 19);
      rock.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      rock.userData = { baseY: Utils.rand(-6, 3), phase: Math.random() * Math.PI * 2, spin: Utils.rand(0.05, 0.15) };
      this.rocks.push(rock);
      this.satellites.add(rock);
    }
  }

  _lantern(x, z) {
    const g = new THREE.Group();
    const stone = Utils.toon(0xa8a39b);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.55), stone);
    base.position.y = 0.09;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.8, 6), stone);
    pillar.position.y = 0.58;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.5), stone);
    plate.position.y = 1.02;
    const fire = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), this.lanternMaterial);
    fire.position.y = 1.24;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.3, 4), stone);
    roof.position.y = 1.56;
    roof.rotation.y = Math.PI / 4;
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), stone);
    top.position.y = 1.75;
    g.add(base, pillar, plate, fire, roof, top);
    Utils.enableShadows(g, true, false);
    g.position.set(x, 0, z);
    this.group.add(g);
  }

  _tree(x, z, color) {
    const tree = new THREE.Group();
    const h = Utils.rand(2.2, 3.2);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.22, h, 7), Utils.toon(0x6b4a2e));
    trunk.position.y = h / 2;
    trunk.castShadow = true;
    const foliage = new THREE.Group();
    const mat = Utils.toon(color);
    const r = Utils.rand(1.2, 1.7);
    [[0, 0.35, 0, r], [r * 0.6, -0.1, 0.2, r * 0.7], [-r * 0.55, -0.05, -0.3, r * 0.65], [0.1, 0.9, -r * 0.5, r * 0.55]].forEach((b) => {
      const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(b[3], 1), mat);
      blob.position.set(b[0], b[1], b[2]);
      blob.castShadow = true;
      foliage.add(blob);
    });
    foliage.position.y = h;
    tree.add(trunk, foliage);
    tree.position.set(x, 0, z);
    tree.rotation.y = Math.random() * Math.PI * 2;
    tree.userData = { foliage: foliage, phase: Math.random() * Math.PI * 2 };
    this.trees.push(tree);
    this.group.add(tree);
  }

  /** Lantern glow + crystal glow follow the landmark lighting factor. */
  setNightFactor(f) {
    this.lanternMaterial.emissiveIntensity = 1.3 * f;
    this.crystalMaterial.emissiveIntensity = 0.25 + 1.4 * f;
  }

  update(dt, time) {
    // Floating motion: slow vertical sine + a very gentle tilt wobble.
    this.group.position.y = Math.sin(time * this.bobSpeed) * this.bobAmplitude;
    this.group.rotation.z = Math.sin(time * 0.37) * 0.012;
    this.group.rotation.x = Math.cos(time * 0.29) * 0.012;

    // Trees sway in the wind.
    for (const tree of this.trees) {
      const d = tree.userData;
      d.foliage.rotation.z = Math.sin(time * 1.3 + d.phase) * 0.05;
      d.foliage.rotation.x = Math.cos(time * 1.1 + d.phase) * 0.035;
    }
    // Satellite rocks bob with their own rhythm.
    for (const rock of this.rocks) {
      const d = rock.userData;
      rock.position.y = d.baseY + Math.sin(time * 0.8 + d.phase) * 0.6;
      rock.rotation.y += d.spin * dt;
    }
    // Pond shimmer
    this.pondMaterial.emissiveIntensity = 0.18 + 0.1 * Math.sin(time * 2.2);
  }
}

window.Island = Island;
