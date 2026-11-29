/* Little Tokyo — a tiny world made with Three.js primitives. */
(() => {
  'use strict';

  const host = document.getElementById('world');
  const loading = document.getElementById('loading');
  if (!window.THREE) {
    loading.classList.add('error');
    loading.textContent = 'The little world could not load. Please check your connection and refresh.';
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    loading.classList.add('error');
    loading.textContent = 'This little world needs a browser with WebGL enabled.';
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd5e6da, 27, 60);
  const camera = new THREE.OrthographicCamera(-10, 10, 7, -7, 0.1, 100);
  const lookTarget = new THREE.Vector3(0, 1.35, 0);
  const hemisphere = new THREE.HemisphereLight(0xfff8e9, 0x859b83, 1.55);
  scene.add(hemisphere);
  const sunlight = new THREE.DirectionalLight(0xfff1d5, 2.1);
  sunlight.position.set(7, 13, 8);
  sunlight.castShadow = true;
  sunlight.shadow.mapSize.set(1024, 1024);
  sunlight.shadow.camera.left = -9;
  sunlight.shadow.camera.right = 9;
  sunlight.shadow.camera.top = 11;
  sunlight.shadow.camera.bottom = -9;
  sunlight.shadow.camera.near = 0.5;
  sunlight.shadow.camera.far = 40;
  sunlight.shadow.normalBias = 0.035;
  sunlight.shadow.bias = -0.0002;
  sunlight.shadow.camera.updateProjectionMatrix();
  scene.add(sunlight);
  scene.add(sunlight.target);

  // Shared geometries and materials keep the miniature inexpensive to draw.
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitBeam = new THREE.CylinderGeometry(1, 1, 1, 6);
  const puffGeometry = new THREE.IcosahedronGeometry(1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, ...extra });
  const materials = {
    grass: toon(0x9eb981), grassEdge: toon(0x809f6e), path: toon(0xdac69c),
    red: toon(0xd85a3e), redDark: toon(0xa94432), redLight: toon(0xe97350),
    ivory: toon(0xf6e8c9), white: toon(0xfff4dc), teal: toon(0x526d68),
    roof: toon(0x435a56), roofEdge: toon(0x344c48), wood: toon(0x785847),
    cloud: toon(0xfff8e8), fuji: toon(0x7d9e9c),
    foliage: [toon(0xd6603e), toon(0xe98447), toon(0xc74b37), toon(0xe5a557), toon(0x9b5943)],
    window: new THREE.MeshStandardMaterial({ color: 0x668b87, emissive: 0xffac55, emissiveIntensity: 0, roughness: 0.75 }),
    lantern: new THREE.MeshStandardMaterial({ color: 0xf7deb0, emissive: 0xffa943, emissiveIntensity: 0, roughness: 0.8 })
  };

  function addBox(parent, width, height, depth, material, x = 0, y = 0, z = 0, cast = true) {
    const mesh = new THREE.Mesh(unitBox, material);
    mesh.scale.set(width, height, depth);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function addBeam(parent, from, to, radius, material, cast = true) {
    const start = new THREE.Vector3(...from);
    const end = new THREE.Vector3(...to);
    const direction = end.clone().sub(start);
    const beam = new THREE.Mesh(unitBeam, material);
    beam.position.copy(start).add(end).multiplyScalar(0.5);
    beam.scale.set(radius, direction.length(), radius);
    beam.quaternion.setFromUnitVectors(up, direction.normalize());
    beam.castShadow = cast;
    beam.receiveShadow = true;
    parent.add(beam);
    return beam;
  }

  function addPuff(parent, x, y, z, sx, sy, sz, material, cast = true) {
    const mesh = new THREE.Mesh(puffGeometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function addPath(parent, points, width) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], 0.19, p[1])));
    const vertices = [];
    const indices = [];
    const count = 36;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const p = curve.getPoint(t);
      const tangent = curve.getTangent(t);
      const side = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize().multiplyScalar(width / 2);
      vertices.push(p.x + side.x, p.y, p.z + side.z, p.x - side.x, p.y, p.z - side.z);
      if (i < count) {
        const n = i * 2;
        indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const path = new THREE.Mesh(geometry, materials.path);
    path.receiveShadow = true;
    parent.add(path);
  }

  class TokyoTower {
    constructor() {
      this.group = new THREE.Group();
      this.group.position.y = 0.19;
      const g = this.group;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const spread = y => 1.10 + (0.30 - 1.10) * ((y - 0.08) / (3.40 - 0.08));
      const point = (corner, y) => [corner[0] * spread(y), y, corner[1] * spread(y)];
      corners.forEach(corner => {
        addBox(g, 0.40, 0.12, 0.40, materials.ivory, corner[0] * 1.10, 0.06, corner[1] * 1.10);
        addBeam(g, point(corner, 0.08), point(corner, 3.4), 0.085, materials.red);
      });
      const levels = [0.12, 0.75, 1.38, 2.01, 2.64, 3.18, 3.40];
      for (let face = 0; face < 4; face++) {
        const a = corners[face];
        const b = corners[(face + 1) % 4];
        levels.forEach((y, index) => {
          addBeam(g, point(a, y), point(b, y), index === 4 ? 0.055 : 0.035, index === 4 ? materials.ivory : materials.red);
          if (index < levels.length - 1) {
            addBeam(g, point(a, y), point(b, levels[index + 1]), 0.026, materials.red, false);
            addBeam(g, point(b, y), point(a, levels[index + 1]), 0.026, materials.red, false);
          }
        });
      }
      // The observation deck gives the tower its familiar horizontal silhouette.
      addBox(g, 1.72, 0.14, 1.72, materials.redDark, 0, 3.43, 0);
      addBox(g, 1.58, 0.10, 1.58, materials.ivory, 0, 3.54, 0);
      addBox(g, 1.42, 0.45, 1.42, materials.red, 0, 3.81, 0);
      addBox(g, 1.27, 0.24, 0.025, materials.window, 0, 3.82, 0.724, false);
      addBox(g, 1.27, 0.24, 0.025, materials.window, 0, 3.82, -0.724, false);
      addBox(g, 0.025, 0.24, 1.27, materials.window, 0.724, 3.82, 0, false);
      addBox(g, 0.025, 0.24, 1.27, materials.window, -0.724, 3.82, 0, false);
      for (const x of [-0.42, 0, 0.42]) {
        addBox(g, 0.035, 0.27, 0.04, materials.ivory, x, 3.82, 0.74, false);
        addBox(g, 0.035, 0.27, 0.04, materials.ivory, x, 3.82, -0.74, false);
      }
      addBox(g, 1.60, 0.12, 1.60, materials.ivory, 0, 4.08, 0);
      addBox(g, 1.48, 0.10, 1.48, materials.redDark, 0, 4.18, 0);
      const upperPoint = (corner, y) => {
        const size = 0.48 + (0.10 - 0.48) * ((y - 4.2) / 1.43);
        return [corner[0] * size, y, corner[1] * size];
      };
      corners.forEach(c => addBeam(g, upperPoint(c, 4.2), upperPoint(c, 5.63), 0.055, materials.red));
      const upperLevels = [4.22, 4.60, 4.98, 5.36, 5.63];
      for (let face = 0; face < 4; face++) {
        const a = corners[face], b = corners[(face + 1) % 4];
        upperLevels.forEach((y, index) => {
          addBeam(g, upperPoint(a, y), upperPoint(b, y), 0.027, index === 2 ? materials.ivory : materials.red, false);
          if (index < upperLevels.length - 1) addBeam(g, upperPoint(a, y), upperPoint(b, upperLevels[index + 1]), 0.022, materials.red, false);
        });
      }
      addBeam(g, [0, 5.60, 0], [0, 6.22, 0], 0.045, materials.ivory);
      addBeam(g, [0, 5.95, 0], [0, 6.30, 0], 0.028, materials.red);
      addPuff(g, 0, 6.31, 0, 0.055, 0.055, 0.055, materials.red, false);
      this.light = new THREE.PointLight(0xffb15f, 0, 6, 2);
      this.light.position.set(0, 3.6, 1.2);
      g.add(this.light);
    }
  }

  class Landmark {
    static torii() {
      const g = new THREE.Group();
      for (const x of [-0.65, 0.65]) {
        addBox(g, 0.23, 1.75, 0.25, materials.red, x, 0.92, 0);
        addBox(g, 0.30, 0.12, 0.32, materials.roofEdge, x, 0.06, 0);
      }
      addBox(g, 1.87, 0.15, 0.28, materials.red, 0, 1.68, 0);
      addBox(g, 1.54, 0.12, 0.21, materials.redDark, 0, 1.25, 0);
      addBox(g, 2.06, 0.13, 0.38, materials.roofEdge, 0, 1.82, 0);
      addBox(g, 2.16, 0.08, 0.42, materials.redDark, 0, 1.91, 0);
      addBox(g, 0.30, 0.26, 0.10, materials.lantern, 0, 1.48, 0.15);
      addBox(g, 0.12, 0.12, 0.03, materials.redDark, 0, 1.48, 0.215, false);
      const light = new THREE.PointLight(0xffb461, 0, 3.5, 2);
      light.position.set(0, 1.4, 0.7);
      g.add(light);
      g.userData.light = light;
      return g;
    }

    static pagoda() {
      const g = new THREE.Group();
      addBox(g, 1.48, 0.18, 1.35, materials.ivory, 0, 0.09, 0);
      addBox(g, 1.22, 0.89, 1.10, materials.ivory, 0, 0.63, 0);
      for (const x of [-0.58, 0.58]) for (const z of [-0.52, 0.52]) addBox(g, 0.10, 0.97, 0.10, materials.redDark, x, 0.66, z);
      addBox(g, 0.40, 0.54, 0.04, materials.window, 0, 0.55, 0.57, false);
      addBox(g, 0.06, 0.56, 0.05, materials.redDark, 0, 0.55, 0.60, false);
      addBox(g, 1.38, 0.09, 1.26, materials.redDark, 0, 1.10, 0);
      const roof1 = new THREE.Mesh(new THREE.ConeGeometry(1.22, 0.39, 4), materials.roof);
      roof1.rotation.y = Math.PI / 4;
      roof1.position.y = 1.32;
      roof1.castShadow = true;
      roof1.receiveShadow = true;
      g.add(roof1);
      addBox(g, 0.78, 0.53, 0.72, materials.ivory, 0, 1.65, 0);
      for (const x of [-0.36, 0.36]) for (const z of [-0.33, 0.33]) addBox(g, 0.075, 0.58, 0.075, materials.redDark, x, 1.66, z);
      addBox(g, 0.28, 0.27, 0.03, materials.window, 0, 1.65, 0.37, false);
      addBox(g, 0.90, 0.08, 0.85, materials.redDark, 0, 1.94, 0);
      const roof2 = new THREE.Mesh(new THREE.ConeGeometry(0.86, 0.37, 4), materials.roof);
      roof2.rotation.y = Math.PI / 4;
      roof2.position.y = 2.16;
      roof2.castShadow = true;
      g.add(roof2);
      addBeam(g, [0, 2.34, 0], [0, 2.67, 0], 0.045, materials.redDark);
      addPuff(g, 0, 2.68, 0, 0.09, 0.09, 0.09, materials.ivory);
      const light = new THREE.PointLight(0xffb461, 0, 3.5, 2);
      light.position.set(0, 0.9, 1);
      g.add(light);
      g.userData.light = light;
      return g;
    }

    static fuji() {
      const g = new THREE.Group();
      const mountain = new THREE.Mesh(new THREE.ConeGeometry(1.16, 1.78, 7), materials.fuji);
      mountain.position.y = 0.89;
      mountain.rotation.y = 0.15;
      mountain.castShadow = true;
      mountain.receiveShadow = true;
      g.add(mountain);
      const snow = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.82, 7), materials.white);
      snow.position.y = 1.38;
      snow.rotation.y = 0.15;
      snow.castShadow = true;
      g.add(snow);
      return g;
    }
  }

  function addTree(parent, x, z, scale, colorIndex) {
    const g = new THREE.Group();
    g.position.set(x, 0.17, z);
    g.scale.setScalar(scale);
    addBeam(g, [0, 0, 0], [0, 1.05, 0], 0.11, materials.wood);
    addBeam(g, [0, 0.56, 0], [-0.29, 1.02, 0], 0.055, materials.wood);
    addBeam(g, [0, 0.60, 0], [0.33, 1.08, 0], 0.05, materials.wood);
    const c = materials.foliage[colorIndex % materials.foliage.length];
    const c2 = materials.foliage[(colorIndex + 1) % materials.foliage.length];
    addPuff(g, 0, 1.24, 0, 0.62, 0.57, 0.59, c);
    addPuff(g, -0.43, 1.08, 0.02, 0.43, 0.40, 0.42, c2);
    addPuff(g, 0.39, 1.12, 0.03, 0.45, 0.42, 0.43, c);
    addPuff(g, 0.05, 1.48, -0.05, 0.43, 0.39, 0.42, c2);
    parent.add(g);
  }

  function addLantern(parent, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0.18, z);
    addBox(g, 0.25, 0.08, 0.25, materials.roofEdge, 0, 0.04, 0);
    addBox(g, 0.08, 0.45, 0.08, materials.wood, 0, 0.29, 0);
    addBox(g, 0.24, 0.28, 0.24, materials.lantern, 0, 0.64, 0);
    addBox(g, 0.31, 0.07, 0.31, materials.roofEdge, 0, 0.82, 0);
    addBox(g, 0.15, 0.05, 0.15, materials.roofEdge, 0, 0.88, 0);
    parent.add(g);
  }

  class Island {
    constructor() {
      this.group = new THREE.Group();
      const g = this.group;
      // Faceted, vertex-coloured rock gives the underside a carved, low-poly look.
      let rockGeometry = new THREE.CylinderGeometry(4.66, 1.1, 2.75, 11, 1, false);
      const rockPositions = rockGeometry.attributes.position;
      for (let i = 0; i < rockPositions.count; i++) {
        const x = rockPositions.getX(i), z = rockPositions.getZ(i);
        const angle = Math.atan2(z, x);
        const irregularity = 1 + 0.045 * Math.sin(angle * 5 + 0.5) + 0.035 * Math.cos(angle * 3);
        rockPositions.setX(i, x * irregularity);
        rockPositions.setZ(i, z * irregularity);
      }
      rockGeometry = rockGeometry.toNonIndexed();
      rockGeometry.computeVertexNormals();
      const colors = [];
      const rockColors = [0xc99573, 0xd4a47d, 0xb98268, 0xe1b38b, 0xc18c6d, 0xd4a07b];
      const color = new THREE.Color();
      for (let i = 0; i < rockGeometry.attributes.position.count; i += 3) {
        color.setHex(rockColors[(i / 3 * 7 + Math.floor(i / 12)) % rockColors.length]);
        for (let k = 0; k < 3; k++) colors.push(color.r, color.g, color.b);
      }
      rockGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      const rock = new THREE.Mesh(rockGeometry, new THREE.MeshToonMaterial({ vertexColors: true, flatShading: true }));
      rock.position.y = -1.55;
      rock.castShadow = true;
      rock.receiveShadow = true;
      g.add(rock);
      const grass = new THREE.Mesh(new THREE.CylinderGeometry(4.73, 4.68, 0.34, 12), materials.grass);
      grass.position.y = 0;
      grass.castShadow = true;
      grass.receiveShadow = true;
      g.add(grass);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(4.69, 4.60, 0.15, 12), materials.grassEdge);
      rim.position.y = -0.22;
      rim.receiveShadow = true;
      g.add(rim);
      addPath(g, [[-3.85, 1.0], [-2.5, 1.2], [-1.15, 1.05], [0, 0.8], [1.4, 1.0], [3.3, 0.7]], 0.57);
      addPath(g, [[0, 3.8], [-0.12, 2.8], [0.1, 1.4], [0, 0.6]], 0.52);

      const tower = new TokyoTower();
      g.add(tower.group);
      this.towerLight = tower.light;
      const torii = Landmark.torii();
      torii.position.set(-3.25, 0.18, 0.85);
      torii.rotation.y = -0.12;
      g.add(torii);
      this.toriiLight = torii.userData.light;
      const pagoda = Landmark.pagoda();
      pagoda.position.set(2.85, 0.18, -0.10);
      pagoda.rotation.y = -0.2;
      g.add(pagoda);
      this.pagodaLight = pagoda.userData.light;
      const fuji = Landmark.fuji();
      fuji.position.set(-2.2, 0.18, -2.65);
      fuji.scale.setScalar(0.90);
      g.add(fuji);

      [[-4.0,-1.0,.70,0],[-3.45,-2.3,.72,1],[-1.0,-3.75,.60,2],[1.3,-3.65,.72,3],[3.55,-2.2,.75,0],[4.05,1.15,.64,1],[2.7,2.55,.65,2],[-2.65,2.7,.67,3],[-0.9,3.7,.46,0]].forEach(t => addTree(g, ...t));
      addLantern(g, -2.15, 1.7);
      addLantern(g, 1.85, 1.65);
      addLantern(g, 0.65, 3.05);
      // A few small bushes, stones and fallen leaves make the ground feel lived in.
      const dots = [[-3.8,.1],[-2.8,-1.3],[-1.8,2.5],[1.8,-2.7],[3.8,-.65],[2.1,3.5],[-.6,-3.05],[3.5,2.2]];
      dots.forEach((p, i) => {
        addPuff(g, p[0], 0.25, p[1], 0.25 + (i % 2) * 0.08, 0.18, 0.24, i % 3 === 0 ? materials.foliage[3] : materials.grassEdge);
      });
      [[-1.5,2.9],[-3.5,1.8],[2.6,1.8],[1.1,-3.5],[3.6,-1.5],[-2.2,-3.3]].forEach((p, i) => {
        const pebble = addPuff(g, p[0], 0.22, p[1], 0.15, 0.08, 0.12, i % 2 ? materials.ivory : materials.path);
        pebble.rotation.y = i;
      });
    }
    update(time) {
      this.group.position.y = Math.sin(time * 0.8) * 0.12;
      this.group.rotation.z = Math.sin(time * 0.48) * 0.008;
    }
  }

  class MapleLeafSystem {
    constructor(count) {
      this.count = count;
      const shape = new THREE.Shape();
      const outline = [[0,.48],[.075,.23],[.24,.34],[.20,.12],[.44,.20],[.32,.02],[.41,-.03],[.17,-.10],[.13,-.27],[.035,-.19],[.025,-.40],[-.025,-.40],[-.035,-.19],[-.13,-.27],[-.17,-.10],[-.41,-.03],[-.32,.02],[-.44,.20],[-.20,.12],[-.24,.34],[-.075,.23]];
      shape.moveTo(...outline[0]);
      outline.slice(1).forEach(point => shape.lineTo(...point));
      shape.closePath();
      const geometry = new THREE.ShapeGeometry(shape);
      const material = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 1 });
      this.mesh = new THREE.InstancedMesh(geometry, material, count);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.dummy = new THREE.Object3D();
      this.leaves = [];
      const leafColors = [0xb94c32, 0xd46537, 0xe79a4c, 0xe0aa61, 0xa84030];
      for (let i = 0; i < count; i++) {
        const leaf = {
          x: (Math.random() - 0.5) * 16,
          y: -3 + Math.random() * 14,
          z: (Math.random() - 0.5) * 13,
          speed: 0.48 + Math.random() * 0.8,
          sway: 0.25 + Math.random() * 0.7,
          phase: Math.random() * Math.PI * 2,
          spin: 0.5 + Math.random() * 1.5,
          size: 0.13 + Math.random() * 0.17,
          rotation: Math.random() * 6.28
        };
        this.leaves.push(leaf);
        this.mesh.setColorAt(i, new THREE.Color(leafColors[i % leafColors.length]));
      }
    }
    update(dt, time) {
      // Recycle the same instances at the top; sine waves make each descent drift and flutter.
      for (let i = 0; i < this.count; i++) {
        const leaf = this.leaves[i];
        leaf.y -= leaf.speed * dt;
        leaf.rotation += leaf.spin * dt;
        if (leaf.y < -3.7) {
          leaf.y = 10 + Math.random() * 2;
          leaf.x = (Math.random() - 0.5) * 16;
          leaf.z = (Math.random() - 0.5) * 13;
        }
        const flutter = time * 1.1 + leaf.phase;
        this.dummy.position.set(leaf.x + Math.sin(flutter) * leaf.sway, leaf.y, leaf.z + Math.cos(flutter * 0.7) * leaf.sway * 0.5);
        this.dummy.rotation.set(leaf.rotation, Math.sin(flutter) * 1.2, leaf.rotation * 0.65);
        this.dummy.scale.setScalar(leaf.size);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function makeCloud(x, y, z, scale) {
    const g = new THREE.Group();
    addPuff(g, -0.8, 0, 0, 0.8, 0.30, 0.45, materials.cloud, false);
    addPuff(g, -0.25, 0.13, 0, 0.67, 0.47, 0.52, materials.cloud, false);
    addPuff(g, 0.40, 0.08, 0, 0.75, 0.38, 0.50, materials.cloud, false);
    addPuff(g, 1.0, -0.02, 0, 0.55, 0.25, 0.38, materials.cloud, false);
    g.position.set(x, y, z);
    g.scale.setScalar(scale);
    scene.add(g);
    return { group: g, baseY: y, offset: x };
  }

  class DayNightCycle {
    constructor(island) {
      this.phase = 0.035; // Noon is zero; a full turn is exactly 15 seconds at 1×.
      this.island = island;
      this.uiTimer = 0;
      this.stops = [
        { t: 0, top: 0xc3e1de, bottom: 0xf7e5ca, hemi: 1.55, sun: 2.2, light: 0xfff1d5 },
        { t: .18, top: 0xcbded5, bottom: 0xf8dfbb, hemi: 1.45, sun: 2.0, light: 0xffd8ad },
        { t: .30, top: 0xdba99e, bottom: 0xf7c79f, hemi: 1.03, sun: 1.45, light: 0xffb781 },
        { t: .47, top: 0x34465f, bottom: 0x748092, hemi: .60, sun: .55, light: 0xa7bcdb },
        { t: .62, top: 0x34445e, bottom: 0x6d7b8d, hemi: .60, sun: .52, light: 0xa6badb },
        { t: .75, top: 0xd8aaa5, bottom: 0xf5cfad, hemi: 1.03, sun: 1.3, light: 0xffc59f },
        { t: .88, top: 0xc6dfda, bottom: 0xf5e2c7, hemi: 1.45, sun: 2.0, light: 0xffe9cc },
        { t: 1, top: 0xc3e1de, bottom: 0xf7e5ca, hemi: 1.55, sun: 2.2, light: 0xfff1d5 }
      ].map(stop => ({ ...stop, top: new THREE.Color(stop.top), bottom: new THREE.Color(stop.bottom), light: new THREE.Color(stop.light) }));
      this.top = new THREE.Color();
      this.bottom = new THREE.Color();
      this.lightColor = new THREE.Color();
      this.dayWindow = new THREE.Color(0x668b87);
      this.nightWindow = new THREE.Color(0xffcf84);
      this.sun = this.makeOrb(0xffe8ae, 0.54);
      this.moon = this.makeOrb(0xfff4d5, 0.43);
      const starVertices = [];
      for (let i = 0; i < 75; i++) starVertices.push((Math.random() - .5) * 24, Math.random() * 8, -4 - Math.random() * 2);
      const starGeometry = new THREE.BufferGeometry();
      starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starVertices, 3));
      this.starMaterial = new THREE.PointsMaterial({ color: 0xfff5df, size: 0.09, transparent: true, opacity: 0, sizeAttenuation: false, depthWrite: false, fog: false });
      // For an orthographic camera PointsMaterial size is in pixels when attenuation is disabled.
      this.starMaterial.size = 2.1;
      scene.add(new THREE.Points(starGeometry, this.starMaterial));
    }
    makeOrb(color, radius) {
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, fog: false, depthWrite: false });
      const orb = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12), material);
      scene.add(orb);
      return orb;
    }
    update(dt, speed) {
      // Smoothstep interpolation prevents abrupt changes at each colour/light keyframe.
      this.phase = (this.phase + dt * speed / 15) % 1;
      const t = this.phase;
      let index = 0;
      while (index < this.stops.length - 2 && t > this.stops[index + 1].t) index++;
      const a = this.stops[index], b = this.stops[index + 1];
      let mix = (t - a.t) / (b.t - a.t);
      mix = mix * mix * (3 - 2 * mix);
      this.top.lerpColors(a.top, b.top, mix);
      this.bottom.lerpColors(a.bottom, b.bottom, mix);
      this.lightColor.lerpColors(a.light, b.light, mix);
      hemisphere.intensity = THREE.MathUtils.lerp(a.hemi, b.hemi, mix);
      sunlight.intensity = THREE.MathUtils.lerp(a.sun, b.sun, mix);
      sunlight.color.copy(this.lightColor);
      sunlight.position.set(7 + Math.sin(t * Math.PI * 2) * 3, 10 + Math.cos(t * Math.PI * 2) * 3, 8);
      scene.fog.color.copy(this.bottom);

      // Lamps fade on at sunset and are off before the dawn keyframe.
      const lampAmount = THREE.MathUtils.smoothstep(t, .21, .30) * (1 - THREE.MathUtils.smoothstep(t, .63, .68));
      materials.window.color.lerpColors(this.dayWindow, this.nightWindow, lampAmount);
      materials.window.emissiveIntensity = lampAmount * 1.2;
      materials.lantern.emissiveIntensity = lampAmount * 1.6;
      this.island.towerLight.intensity = lampAmount * 9;
      this.island.toriiLight.intensity = lampAmount * 5;
      this.island.pagodaLight.intensity = lampAmount * 5;
      this.starMaterial.opacity = lampAmount * 0.8;

      const placeOrb = (orb, phase) => {
        const angle = phase * Math.PI * 2;
        const elevation = Math.cos(angle);
        orb.position.set(5 + Math.sin(angle) * 1.5, 3 + elevation * 3, -2.5);
        orb.material.opacity = THREE.MathUtils.smoothstep(elevation, -.12, .18);
        orb.visible = orb.material.opacity > .005;
      };
      placeOrb(this.sun, t);
      placeOrb(this.moon, t + .5);
      this.uiTimer += dt;
      if (this.uiTimer > .08) {
        this.uiTimer = 0;
        document.documentElement.style.setProperty('--sky-top', `#${this.top.getHexString()}`);
        document.documentElement.style.setProperty('--sky-bottom', `#${this.bottom.getHexString()}`);
        document.body.classList.toggle('night', t > .39 && t < .72);
        const minutes = Math.floor((12 * 60 + t * 24 * 60) % (24 * 60));
        document.getElementById('local-time').textContent = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        const position = (t <= .5 ? t * 2 : 2 - t * 2) * 100;
        document.getElementById('cycle-progress').style.width = `${position}%`;
        document.getElementById('cycle-dot').style.left = `${position}%`;
        document.getElementById('cycle-name').textContent = t < .21 || t >= .88 ? 'DAYLIGHT' : t < .38 ? 'SUNSET' : t < .69 ? 'NIGHTFALL' : 'DAWN';
      }
    }
  }

  const island = new Island();
  scene.add(island.group);
  const leaves = new MapleLeafSystem(125);
  scene.add(leaves.mesh);
  const clouds = [makeCloud(-6.4, 0.2, -2.5, .95), makeCloud(6.2, 1.1, -4.2, .8), makeCloud(-5.6, -2.0, 2.5, .63), makeCloud(5.8, -2.1, 2.0, .70), makeCloud(0.0, -3.1, -4.7, .55)];
  const cycle = new DayNightCycle(island);

  let viewAngle = 0.48;
  let targetAngle = viewAngle;
  const cameraRadius = 19;
  function updateCamera() {
    camera.position.set(Math.sin(viewAngle) * cameraRadius, 11.8, Math.cos(viewAngle) * cameraRadius);
    camera.lookAt(lookTarget);
  }
  function resize() {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    const aspect = width / height;
    const visibleHeight = Math.max(width <= 760 || height <= 520 ? 11.9 : 13.8, 10.5 / aspect);
    camera.left = -visibleHeight * aspect / 2;
    camera.right = visibleHeight * aspect / 2;
    camera.top = visibleHeight / 2;
    camera.bottom = -visibleHeight / 2;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }
  window.addEventListener('resize', resize);
  resize();
  updateCamera();

  // Pointer events support both mouse and touch, without interrupting the render loop.
  let dragging = false;
  let previousX = 0;
  renderer.domElement.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    previousX = event.clientX;
    renderer.domElement.setPointerCapture(event.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', event => {
    if (!dragging) return;
    targetAngle -= (event.clientX - previousX) * 0.009;
    previousX = event.clientX;
  });
  const endDrag = () => { dragging = false; };
  renderer.domElement.addEventListener('pointerup', endDrag);
  renderer.domElement.addEventListener('pointercancel', endDrag);
  renderer.domElement.addEventListener('lostpointercapture', endDrag);

  let speed = 1;
  const speedButton = document.getElementById('speed-control');
  function toggleSpeed() {
    speed = speed === 1 ? 4 : 1;
    document.getElementById('speed-value').textContent = `${speed}×`;
    speedButton.setAttribute('aria-pressed', String(speed > 1));
    speedButton.setAttribute('aria-label', speed === 1 ? 'Speed up the day and night cycle' : 'Return the day and night cycle to normal speed');
  }
  speedButton.addEventListener('click', toggleSpeed);
  document.getElementById('reset-view').addEventListener('click', () => { targetAngle = 0.48; });
  window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLButtonElement) return;
    if (event.key.toLowerCase() === 'f') toggleSpeed();
    if (event.key === 'ArrowLeft') { targetAngle += 0.22; event.preventDefault(); }
    if (event.key === 'ArrowRight') { targetAngle -= 0.22; event.preventDefault(); }
  });

  let previousTime = performance.now();
  let animationTime = 0;
  function animate(now) {
    requestAnimationFrame(animate);
    const realDelta = Math.max(0, (now - previousTime) / 1000);
    previousTime = now;
    // Clamp physics after a suspended tab; the day clock still follows real elapsed time.
    const dt = Math.min(realDelta, 0.05);
    animationTime += dt;
    viewAngle += (targetAngle - viewAngle) * (1 - Math.exp(-dt * 9));
    updateCamera();
    island.update(animationTime);
    leaves.update(dt, animationTime);
    clouds.forEach(cloud => { cloud.group.position.y = cloud.baseY + Math.sin(animationTime * .55 + cloud.offset) * .12; });
    cycle.update(realDelta, speed);
    renderer.render(scene, camera);
  }
  cycle.update(0.1, speed);
  renderer.render(scene, camera);
  loading.classList.add('is-hidden');
  requestAnimationFrame(animate);
})();
