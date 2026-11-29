(() => {
  "use strict";

  const notice = document.querySelector("#scene-notice");
  notice.hidden = false;
  if (!window.THREE) {
    notice.textContent = "Three.js could not load. Keep the atlas files in the same folder.";
    return;
  }

  const TAU = 2 * Math.PI;
  const DAY_SECONDS = 15;
  const SEASON_SECONDS = 20;
  const clamp = THREE.MathUtils.clamp;
  const lerp = THREE.MathUtils.lerp;
  const wrap = (x, length = 1) => THREE.MathUtils.euclideanModulo(x, length);
  const ease = (a, b, value) => THREE.MathUtils.smoothstep(value, a, b);

  function seededRandom(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  const matte = (color, options = {}) => new THREE.MeshStandardMaterial({
    color, roughness: 0.82, ...options
  });
  const lamp = (color, glow) => matte(color, { emissive: glow, emissiveIntensity: 0 });
  const point = (x, y, z) => new THREE.Vector3(x, y, z);
  const newGroup = (parent, x, y, z) => {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    parent.add(group);
    return group;
  };

  function boxWithBevel() {
    const square = new THREE.Shape();
    square.moveTo(-0.45, -0.45);
    square.lineTo(0.45, -0.45);
    square.lineTo(0.45, 0.45);
    square.lineTo(-0.45, 0.45);
    square.closePath();
    return new THREE.ExtrudeGeometry(square, {
      depth: 0.9, steps: 1, bevelEnabled: true, bevelThickness: 0.05,
      bevelSize: 0.05, bevelSegments: 1
    }).translate(0, 0, -0.45);
  }

  function pointedArch() {
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(0.5, 0.12);
    shape.quadraticCurveTo(0.46, 0.31, 0, 0.5);
    shape.quadraticCurveTo(-0.46, 0.31, -0.5, 0.12);
    shape.closePath();
    return new THREE.ShapeGeometry(shape, 3);
  }

  const triangleRoof = new THREE.Shape();
  triangleRoof.moveTo(-0.5, -0.5);
  triangleRoof.lineTo(0.5, -0.5);
  triangleRoof.lineTo(0, 0.5);
  triangleRoof.closePath();
  const prism = new THREE.ExtrudeGeometry(triangleRoof, { depth: 1, bevelEnabled: false })
    .translate(0, 0, -0.5);

  const geometry = {
    box: new THREE.BoxGeometry(1, 1, 1),
    bevel: boxWithBevel(),
    tube: new THREE.CylinderGeometry(1, 1, 1, 8),
    disk: new THREE.CylinderGeometry(1, 1, 1, 40),
    rock: new THREE.IcosahedronGeometry(1, 0),
    foliage: new THREE.IcosahedronGeometry(1, 1),
    oval: new THREE.SphereGeometry(1, 12, 8),
    roof: prism,
    arch: pointedArch()
  };
  const UP = point(0, 1, 0);

  function squareRoof(topRatio) {
    return new THREE.CylinderGeometry(topRatio, 1, 1, 4)
      .rotateY(Math.PI / 4).scale(Math.SQRT1_2, 1, Math.SQRT1_2);
  }

  const roofShapes = [squareRoof(0), squareRoof(0.35), squareRoof(0.68)];

  // A builder frame gives model parts local coordinates while their geometry
  // goes into shared island batches keyed by material and shadow participation.
  class Parts {
    constructor(parent, batches = new Map(), basis = new THREE.Matrix4()) {
      this.parent = parent;
      this.batches = batches;
      this.basis = basis;
      this.transform = new THREE.Object3D();
      this.direction = point();
    }

    at(x, y, z, yaw = 0) {
      const matrix = new THREE.Matrix4().makeRotationY(yaw);
      matrix.setPosition(x, y, z);
      return new Parts(this.parent, this.batches, this.basis.clone().multiply(matrix));
    }

    record(shape, material, castShadow = true) {
      this.transform.updateMatrix();
      const key = material.id * 2 + Number(castShadow);
      if (!this.batches.has(key)) this.batches.set(key, { material, castShadow, parts: [] });
      this.batches.get(key).parts.push({
        shape, matrix: new THREE.Matrix4().multiplyMatrices(this.basis, this.transform.matrix)
      });
    }

    mesh(shape, material, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, castShadow = true) {
      this.transform.position.set(x, y, z);
      this.transform.scale.set(sx, sy, sz);
      this.transform.rotation.set(rx, ry, rz);
      this.record(shape, material, castShadow);
    }

    box(material, x, y, z, width, height, depth, castShadow = true) {
      this.mesh(geometry.box, material, x, y, z, width, height, depth, 0, 0, 0, castShadow);
    }

    rod(material, start, end, radius, castShadow = true) {
      const length = this.direction.subVectors(end, start).length();
      this.transform.position.copy(start).lerp(end, 0.5);
      this.transform.scale.set(radius, length, radius);
      this.transform.quaternion.setFromUnitVectors(UP, this.direction.divideScalar(length));
      this.record(geometry.tube, material, castShadow);
    }

    commit() {
      const vector = point();
      const normalMatrix = new THREE.Matrix3();
      const meshes = [];
      for (const { material, castShadow, parts } of this.batches.values()) {
        const count = parts.reduce((sum, { shape }) => sum + (shape.index || shape.attributes.position).count, 0);
        const positions = new Float32Array(count * 3);
        const normals = new Float32Array(count * 3);
        const uvs = new Float32Array(count * 2);
        let vertex = 0;
        for (const { shape, matrix } of parts) {
          const { position, normal, uv } = shape.attributes;
          const index = shape.index;
          const size = index ? index.count : position.count;
          normalMatrix.getNormalMatrix(matrix);
          for (let i = 0; i < size; i++, vertex++) {
            const source = index ? index.getX(i) : i;
            vector.fromBufferAttribute(position, source).applyMatrix4(matrix).toArray(positions, vertex * 3);
            vector.fromBufferAttribute(normal, source).applyNormalMatrix(normalMatrix).toArray(normals, vertex * 3);
            if (uv) {
              uvs[vertex * 2] = uv.getX(source);
              uvs[vertex * 2 + 1] = uv.getY(source);
            }
          }
        }
        const batch = new THREE.BufferGeometry();
        batch.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        batch.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
        batch.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
        const mesh = new THREE.Mesh(batch, material);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        this.parent.add(mesh);
        meshes.push(mesh);
      }
      this.batches.clear();
      return meshes;
    }
  }

  class Facets {
    constructor() {
      this.positions = [];
      this.colors = [];
    }

    triangle(a, b, c, color) {
      this.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      this.colors.push(color.r, color.g, color.b, color.r, color.g, color.b, color.r, color.g, color.b);
    }

    mesh(parent, material, casts = false) {
      const shape = new THREE.BufferGeometry();
      shape.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
      shape.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
      shape.computeVertexNormals();
      const mesh = new THREE.Mesh(shape, material);
      mesh.castShadow = casts;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    }
  }

  const CLIMATES = [
    { grass: "#a1bb73", leaves: "#64a875", tips: "#a9c980", blossom: "#ecadb2", sky: "#6d90c2", haze: "#c9dce8", water: "#49b2b5", fog: 0.0134, sun: 1.0 },
    { grass: "#83b359", leaves: "#458c62", tips: "#91ba55", blossom: "#c3d571", sky: "#59afd6", haze: "#f5d0a8", water: "#42c0c7", fog: 0.0039, sun: 1.29 },
    { grass: "#bd9b62", leaves: "#d87242", tips: "#efab54", blossom: "#bc553c", sky: "#7f88b6", haze: "#f1c09f", water: "#509aa8", fog: 0.0071, sun: 1.0 },
    { grass: "#e3eaf0", leaves: "#709391", tips: "#b1c9c4", blossom: "#99b2b6", sky: "#7a97bb", haze: "#e3eaf0", water: "#6baebd", fog: 0.0120, sun: 0.86 }
  ];
  const climateColors = ["grass", "leaves", "tips", "blossom", "sky", "haze", "water"];
  for (const climate of CLIMATES) {
    for (const key of climateColors) climate[key] = new THREE.Color(climate[key]);
  }

  class SeasonCycle {
    constructor() {
      this.index = 0;
      this.auto = true;
      this.seconds = 0;
      this.weights = new Float32Array([1, 0, 0, 0]);
      this.startWeights = this.weights.slice();
      this.mixTime = 0;
      this.duration = 0;
      this.climate = Object.fromEntries(climateColors.map(key => [key, new THREE.Color()]));
      this.climate.fog = 0;
      this.climate.sun = 1;
      this.blendClimate();
    }

    select(index, manual = true) {
      if (manual) this.auto = false;
      this.seconds = 0;
      if (index === this.index) return;
      this.startWeights.set(this.weights);
      this.mixTime = 0;
      this.duration = manual ? 1.8 : 3;
      this.index = index;
    }

    toggleAuto() {
      this.auto = !this.auto;
      this.seconds = 0;
    }

    blendClimate() {
      for (const key of climateColors) this.climate[key].setRGB(0, 0, 0);
      this.climate.fog = 0;
      this.climate.sun = 0;
      for (let i = 0; i < CLIMATES.length; i++) {
        const climate = CLIMATES[i];
        const weight = this.weights[i];
        for (const key of climateColors) {
          const mixed = this.climate[key];
          const source = climate[key];
          mixed.r += source.r * weight;
          mixed.g += source.g * weight;
          mixed.b += source.b * weight;
        }
        this.climate.fog += climate.fog * weight;
        this.climate.sun += climate.sun * weight;
      }
    }

    update(delta) {
      if (this.auto) {
        this.seconds += delta;
        if (this.seconds >= SEASON_SECONDS) {
          const periods = Math.floor(this.seconds / SEASON_SECONDS);
          const remaining = this.seconds % SEASON_SECONDS;
          this.select(wrap(this.index + periods, CLIMATES.length), false);
          this.seconds = remaining;
        }
      }
      if (this.mixTime >= this.duration) return;
      this.mixTime = Math.min(this.duration, this.mixTime + delta);
      // Snapshotting the current weights keeps interrupted transitions seamless.
      const amount = ease(0, this.duration, this.mixTime);
      for (let i = 0; i < this.weights.length; i++) {
        this.weights[i] = lerp(this.startWeights[i], Number(i === this.index), amount);
      }
      this.blendClimate();
    }
  }

  // Rows trace the two banks around the Thames. X runs across the water.
  const BANKS = [
    [-7.02, -3.25, 3.60, 5.17, 5.68],
    [-6.58, -5.56, 3.92, 5.72, 6.76],
    [-5.65, -7.09, 4.24, 6.25, 7.90],
    [-4.40, -8.28, 4.53, 6.72, 8.64],
    [-3.04, -8.89, 4.51, 6.91, 9.25],
    [-1.61, -9.51, 4.22, 6.82, 9.49],
    [-0.22, -9.64, 3.83, 6.52, 9.60],
    [1.38, -9.32, 3.10, 5.91, 9.21],
    [2.80, -8.57, 2.48, 5.02, 8.63],
    [4.02, -7.79, 1.95, 4.25, 7.85],
    [5.18, -6.65, 1.53, 3.82, 6.83],
    [6.30, -5.21, 1.70, 3.90, 5.86],
    [7.11, -3.38, 2.00, 4.04, 4.98]
  ];
  const WATER_Y = -0.105;

  function riverBounds(z, target) {
    let row = 1;
    while (row < BANKS.length - 1 && BANKS[row][0] < z) row++;
    const prev = BANKS[row - 1];
    const next = BANKS[row];
    const t = clamp((z - prev[0]) / (next[0] - prev[0]), 0, 1);
    target.set(lerp(prev[2], next[2], t), lerp(prev[3], next[3], t));
    return target;
  }

  class Terrain {
    constructor(parent, materials) {
      const random = seededRandom(51983);
      const grass = new Facets();
      const shore = new Facets();
      const color = new THREE.Color();
      const shade = () => {
        const v = 0.73 + random() * 0.27;
        return color.setRGB(v, v, v * 0.97);
      };

      const bank = (side, divisions) => BANKS.map(([z, left, a, b, right], row) => {
        const edge = row === 0 || row === BANKS.length - 1;
        return Array.from({ length: divisions + 1 }, (_, i) => {
          const t = i / divisions;
          const x = side === 0 ? lerp(left, a, t) : lerp(b, right, t);
          const outer = side === 0 ? 1 - t : t;
          const riverEdge = outer === 0;
          const agitate = i > 0 && i < divisions && !edge ? (random() - 0.5) * 0.30 : 0;
          const coast = edge ? outer ** 2 * (row === 0 ? 0.37 : -0.64) : 0;
          const y = riverEdge ? -0.025 : -0.10 * outer ** 5 - (edge ? 0.065 : 0) + random() * 0.037;
          return point(x + agitate, y, z + coast);
        });
      });

      const left = bank(0, 7);
      const right = bank(1, 4);
      for (const rows of [left, right]) {
        for (let z = 1; z < rows.length; z++) {
          for (let x = 1; x < rows[z].length; x++) {
            const a = rows[z - 1][x - 1];
            const b = rows[z - 1][x];
            const c = rows[z][x - 1];
            const d = rows[z][x];
            grass.triangle(a, c, b, shade());
            grass.triangle(b, c, d, shade());
          }
        }
      }
      grass.mesh(parent, materials.grass);

      for (const [rows, column] of [[left, 7], [right, 0]]) {
        for (let i = 1; i < rows.length; i++) {
          const a = rows[i - 1][column];
          const b = rows[i][column];
          const aLow = point(a.x, -0.27, a.z);
          const bLow = point(b.x, -0.27, b.z);
          shore.triangle(a, b, aLow, shade());
          shore.triangle(b, bLow, aLow, shade());
        }
      }
      shore.mesh(parent, materials.shore);
      const last = left.length - 1;
      const outlet = (p) => point(p.x, WATER_Y - 0.04, p.z);
      const rim = [
        ...left[0], outlet(left[0][7]), outlet(right[0][0]), ...right[0],
        ...right.slice(1, -1).map(row => row[4]),
        ...right[last].slice().reverse(), outlet(right[last][0]), outlet(left[last][7]),
        ...left[last].slice().reverse(), ...left.slice(1, -1).reverse().map(row => row[0])
      ];
      const rings = [rim];
      const tiers = [
        // y, horizontal scale, drift x/z, size and y variation, rock strata
        [-0.33, 1.01, 0.00, 0.00, 0.018, 0.12, "#7e8b57"],
        [-1.02, 1.00, 0.10, 0.02, 0.029, 0.20, "#d4a574"],
        [-2.17, 0.95, 0.06, 0.05, 0.040, 0.42, "#b48266"],
        [-3.18, 0.82, -0.17, 0.44, 0.060, 0.59, "#dcc098"],
        [-4.39, 0.69, -0.24, 0.52, 0.065, 0.77, "#986a66"],
        [-5.77, 0.47, -0.44, 0.40, 0.095, 0.85, "#765b60"],
        [-7.12, 0.22, -0.62, 0.27, 0.078, 0.80, "#574d64"]
      ];
      const strata = new Facets();
      const sod = new Facets();
      for (const [y, size, dx, dz, radialNoise, heightNoise] of tiers) {
        rings.push(rim.map((p, i) => {
          const ripple = 0.3 * Math.sin(i * 1.52 + 0.7) + random() - 0.5;
          const scale = size + radialNoise * ripple;
          return point(p.x * scale + dx, y + ripple * heightNoise, p.z * scale + dz);
        }));
      }
      for (let tier = 1; tier < rings.length; tier++) {
        const materialColor = new THREE.Color(tiers[tier - 1][6]);
        const model = tier === 1 ? sod : strata;
        for (let i = 0; i < rim.length; i++) {
          const j = (i + 1) % rim.length;
          const top = rings[tier - 1];
          const bottom = rings[tier];
          const tinted = materialColor.clone().multiplyScalar(0.77 + random() * 0.45);
          model.triangle(top[i], top[j], bottom[i], tinted);
          tinted.multiplyScalar(0.79 + random() * 0.41);
          model.triangle(top[j], bottom[j], bottom[i], tinted);
        }
      }
      const bottom = rings.at(-1);
      const tip = point(-0.85, -8.25, 0.46);
      for (let i = 0; i < bottom.length; i++) {
        strata.triangle(bottom[i], bottom[(i + 1) % bottom.length], tip,
          color.set("#51465f").multiplyScalar(0.75 + random() * 0.4));
      }
      sod.mesh(parent, materials.sod);
      strata.mesh(parent, materials.cliff);
    }
  }

  const waterVertex = `
    uniform float time;
    uniform float falls;
    varying vec2 vUv;
    #include <fog_pars_vertex>
    void main() {
      vUv = uv;
      vec3 p = position;
      p.y += (1.0 - falls) * 0.014 * sin(p.z * 4.5 + time * 2.0) * sin(uv.x * 3.14159);
      p.z += falls * 0.07 * sin(uv.x * 15.0 + uv.y * 19.0 - time * 3.0) * uv.y;
      vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }
  `;

  const waterFragment = `
    uniform float time;
    uniform float falls;
    uniform float daylight;
    uniform vec3 tint;
    varying vec2 vUv;
    #include <fog_pars_fragment>

    float hash(vec2 p) { return fract(sin(dot(p, vec2(41.43, 289.17))) * 43758.5453); }

    void main() {
      vec2 uv = vUv;
      float bank = min(uv.x, 1.0 - uv.x);
      vec3 light = tint * (0.28 + daylight * 0.86);
      float ribbon = sin(uv.x * 19.0 + uv.y * 17.0 + time * 0.8) * 0.5 + 0.5;
      if (falls > 0.5) {
        vec2 run = vec2(uv.x * 17.0, uv.y * 9.0 - time * 3.1);
        vec2 cell = floor(run);
        float stagger = hash(cell);
        float crossFlow = uv.x + sin(uv.y * 21.0 - time * 2.6 + uv.x * 8.0) * uv.y * 0.016;
        float thread = smoothstep(0.42, 0.98, sin(crossFlow * 115.0 + sin(uv.x * 39.0) * 0.6) * 0.5 + 0.5);
        float drop = smoothstep(0.04, 0.32, fract(run.y)) * (1.0 - smoothstep(0.5, 0.93, fract(run.y)));
        vec3 bright = mix(light * (0.75 + ribbon * 0.36), vec3(0.74, 0.94, 1.0) * (0.46 + daylight * 0.48),
          0.47 * thread + drop * stagger * 0.21 + (1.0 - smoothstep(0.0, 0.13, uv.y)) * 0.21);
        float alpha = smoothstep(0.0, 0.105, bank) * (1.0 - smoothstep(0.51, 0.81, uv.y)) * 0.92;
        gl_FragColor = vec4(bright, alpha);
      } else {
        vec2 waves = uv * vec2(7.0, 33.0);
        waves.y -= time * 1.34;
        waves.x += sin(waves.y * 0.65) * 0.16;
        vec2 cell = floor(waves);
        vec2 wave = fract(waves) - vec2(0.50, 0.50);
        float width = 0.16 + 0.27 * hash(cell + 7.0);
        float glint = (1.0 - smoothstep(0.045, 0.133, abs(wave.y))) *
                      (1.0 - smoothstep(width * 0.45, width, abs(wave.x))) * hash(cell);
        float shoreLine = (1.0 - smoothstep(0.009, 0.052, bank)) * (0.19 + 0.31 * ribbon);
        float crest = smoothstep(0.956, 1.0, uv.y) * (0.16 + 0.37 * ribbon);
        vec3 color = light * (0.86 + ribbon * 0.25 + smoothstep(0.0, 0.18, bank) * 0.12);
        color = mix(color, vec3(0.79, 0.97, 1.0) * (0.34 + daylight * 0.59), glint * 0.55 + shoreLine + crest);
        gl_FragColor = vec4(color, 1.0);
      }
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
    }
  `;

  class River {
    constructor(parent) {
      this.parent = parent;
      const uniforms = {
        time: { value: 0 }, falls: { value: 0 }, daylight: { value: 1 },
        tint: { value: new THREE.Color("#49b2b5") }
      };
      this.water = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, uniforms]),
        vertexShader: waterVertex, fragmentShader: waterFragment, fog: true,
        side: THREE.DoubleSide
      });
      this.falls = this.water.clone();
      this.falls.uniforms.falls.value = 1;
      this.falls.transparent = true;
      this.falls.depthWrite = false;

      this.parent.add(new THREE.Mesh(this.strip(BANKS.length - 1, 9, (u, v, i) => {
        const [z, , a, b] = BANKS[i];
        return [lerp(a - 0.005, b + 0.005, u), WATER_Y, z];
      }), this.water));

      const [z, , a, b] = BANKS.at(-1);
      const waterfall = new THREE.Mesh(this.strip(30, 18, (u, t) => [
        lerp(a, b, u) + (u - 0.5) * t * 0.97 + t * 0.20,
        WATER_Y - t ** 1.21 * 8.25,
        z + 0.85 * (1 - Math.exp(-t * 8.5)) + t * 0.56
      ]), this.falls);
      waterfall.renderOrder = 2;
      this.parent.add(waterfall);

      this.random = seededRandom(91736);
      this.foam = new THREE.InstancedMesh(geometry.oval, new THREE.MeshBasicMaterial({
        color: "#bcf2ef", fog: true, transparent: true, opacity: 0.58, depthWrite: false
      }), 38);
      this.foam.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.foam.frustumCulled = false;
      this.foam.renderOrder = 3;
      this.spray = Array.from({ length: this.foam.count }, () => [
        this.random(), this.random(), this.random(), this.random()
      ]);
      this.parent.add(this.foam);
      this.shape = new THREE.Object3D();
    }

    strip(rows, columns, coordinates) {
      const vertices = [];
      const uv = [];
      const faces = [];
      for (let i = 0; i <= rows; i++) {
        for (let j = 0; j <= columns; j++) {
          const u = j / columns;
          const v = i / rows;
          vertices.push(...coordinates(u, v, i));
          uv.push(u, v);
          if (i > 0 && j > 0) {
            const corner = i * (columns + 1) + j;
            faces.push(corner - columns - 2, corner - 1, corner - columns - 1);
            faces.push(corner - columns - 1, corner - 1, corner);
          }
        }
      }
      const mesh = new THREE.BufferGeometry();
      mesh.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
      mesh.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      mesh.setIndex(faces);
      return mesh;
    }

    update(time, daylight, tint) {
      for (const material of [this.water, this.falls]) {
        material.uniforms.time.value = time % 2048;
        material.uniforms.daylight.value = daylight;
        material.uniforms.tint.value.copy(tint);
      }
      this.foam.material.opacity = 0.27 + daylight * 0.40;
      const [z, , a, b] = BANKS.at(-1);
      for (let i = 0; i < this.spray.length; i++) {
        const [across, offset, spread, size] = this.spray[i];
        const t = wrap(time * (0.32 + spread * 0.21) + offset);
        const x = lerp(a, b, across) + t * (across - 0.5) * 1.2;
        const y = WATER_Y - t ** 1.13 * 6.45;
        this.shape.position.set(x, y, z + (1 - Math.exp(-t * 6)) * 1.24 + spread * 0.27);
        const radius = (0.03 + size * 0.057) * (1 - t * 0.7);
        this.shape.scale.set(radius * 1.6, radius * (1 + t * 2.4), radius);
        this.shape.updateMatrix();
        this.foam.setMatrixAt(i, this.shape.matrix);
      }
      this.foam.instanceMatrix.needsUpdate = true;
    }
  }

  function createMaterials() {
    const ramp = new THREE.DataTexture(new Uint8Array([80, 132, 187, 232, 255]), 5, 1, THREE.RedFormat);
    ramp.minFilter = THREE.NearestFilter;
    ramp.magFilter = THREE.NearestFilter;
    ramp.needsUpdate = true;
    const canopy = (color) => new THREE.MeshToonMaterial({ color, gradientMap: ramp });

    const materials = {
      grass: matte("#ffffff", { vertexColors: true }),
      sod: matte("#ffffff", { vertexColors: true }),
      cliff: matte("#ffffff", { vertexColors: true }),
      shore: matte("#717d57", { vertexColors: true, side: THREE.DoubleSide }),
      leaves: canopy("#64a875"),
      tips: canopy("#a9c980"),
      blossom: canopy("#ecadb2"),
      pine: matte("#315e52"),
      bark: matte("#755849"),
      snow: matte("#ecf8ff", { transparent: true, opacity: 0, depthWrite: false }),
      rock: matte("#a9958b"),
      inkRock: matte("#706983"),
      soilAccent: matte("#bd8f68"),
      stone: matte("#d6ae80"),
      sandstone: matte("#e3b883"),
      ivory: matte("#f3dbb0"),
      carving: matte("#a2785a"),
      paver: matte("#cab89f"),
      pavement: matte("#a49b91"),
      paverLight: matte("#e4cfad"),
      slate: matte("#394a61"),
      dark: matte("#304355"),
      darkTeal: matte("#2b565c"),
      trimTeal: matte("#4a777a"),
      bronze: matte("#d39e58", { metalness: 0.24, roughness: 0.48 }),
      blue: matte("#4ea6bd"),
      blueLight: matte("#8edbe4"),
      cream: matte("#eaeae0"),
      pod: matte("#77b7c8", { roughness: 0.34 }),
      red: matte("#ce4b45"),
      deepRed: matte("#943e47"),
      coral: matte("#cd8878"),
      peach: matte("#e2ad80"),
      lilac: matte("#9f9abb"),
      mint: matte("#83ada3"),
      plum: matte("#69576b"),
      chalk: matte("#f2e9d8"),
      glass: lamp("#435464", "#ffc47b"),
      cameraBlue: lamp("#64b2c8", "#72e9ff"),
      lantern: lamp("#ffe0a1", "#ffad53")
    };
    materials.glows = [[materials.glass, 0.58], [materials.cameraBlue, 1.15], [materials.lantern, 1.75]];
    return materials;
  }

  function makeDial() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff4d2";
    ctx.fillRect(0, 0, 256, 256);
    const circle = (radius, width, color) => {
      ctx.beginPath();
      ctx.arc(128, 128, radius, 0, TAU);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    circle(119, 1.6, "#a47a57");
    circle(109, 2, "#2b3642");
    circle(76, 1.2, "#a88366");
    circle(70, 1.05, "#c6a179");

    for (let i = 0; i < 60; i++) {
      const a = i * TAU / 60;
      const r = i % 5 === 0 ? 99 : 104;
      ctx.beginPath();
      ctx.moveTo(128 + r * Math.cos(a), 128 + r * Math.sin(a));
      ctx.lineTo(128 + 109 * Math.cos(a), 128 + 109 * Math.sin(a));
      ctx.strokeStyle = "#464044";
      ctx.lineWidth = i % 5 === 0 ? 2.6 : 1.4;
      ctx.stroke();
    }

    const numerals = ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"];
    ctx.fillStyle = "#283948";
    ctx.font = "bold 21px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    numerals.forEach((numeral, i) => {
      const a = i * TAU / 12;
      ctx.fillText(numeral, 128 + 89 * Math.sin(a), 129 - 89 * Math.cos(a));
    });
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  function arch(parts, m, x, y, z, width, height, glass = m.glass) {
    parts.mesh(geometry.arch, m.ivory, x, y, z, width, height, 1, 0, 0, 0, false);
    parts.mesh(geometry.arch, glass, x, y - height * 0.01, z + 0.014,
      width * 0.70, height * 0.83, 1, 0, 0, 0, false);
    parts.box(m.carving, x, y - height * 0.50, z + 0.032, width * 1.10, 0.037, 0.082, false);
    parts.box(m.paverLight, x, y - height * 0.07, z + 0.025, width * 0.072, height * 0.65, 0.033, false);
  }

  class BigBen {
    constructor(parent, parts, m) {
      const x = -0.58;
      const z = -1.56;
      const tower = parts.at(x, 0, z);
      this.anchor = point(x + 0.52, 8.18, z);
      this.clocks = [];
      tower.mesh(geometry.bevel, m.paver, 0, 0.10, 0.14, 2.68, 0.22, 2.64);
      tower.box(m.carving, 0, 0.24, 0, 2.30, 0.16, 2.32);
      tower.box(m.stone, 0, 0.47, 0, 2.10, 0.41, 2.10);
      tower.box(m.ivory, 0, 0.71, 0, 2.14, 0.13, 2.14);
      tower.mesh(geometry.bevel, m.sandstone, 0, 3.29, 0, 1.77, 5.11, 1.77);
      for (const y of [1.00, 1.37, 2.48, 3.66, 4.84, 5.68, 5.93, 6.12]) {
        const w = y > 5.6 ? 1.99 + (y - 5.6) * 0.35 : 1.86;
        tower.box(m.carving, 0, y - 0.058, 0, w, 0.070, w);
        tower.box(m.ivory, 0, y, 0, w + 0.065, 0.07, w + 0.065);
      }
      tower.mesh(geometry.bevel, m.stone, 0, 6.85, 0, 2.16, 1.58, 2.16);
      tower.box(m.darkTeal, 0, 7.64, 0, 2.20, 0.15, 2.20);
      tower.box(m.ivory, 0, 7.75, 0, 2.28, 0.12, 2.28);
      tower.box(m.carving, 0, 7.85, 0, 1.88, 0.08, 1.88);

      const dialMap = makeDial();
      const dial = matte("#ffffff", {
        map: dialMap, emissiveMap: dialMap, emissive: "#ffd68c", emissiveIntensity: 0
      });
      m.glows.push([dial, 0.96]);
      const clockDisk = new THREE.CircleGeometry(1, 64);
      const living = newGroup(parent, x, 0, z);
      for (let side = 0; side < 4; side++) {
        const yaw = side * Math.PI / 2;
        const facade = tower.at(0, 0, 0, yaw);
        for (const column of [-0.78, 0.78]) {
          facade.box(m.carving, column, 3.28, 0.909, 0.16, 4.84, 0.101);
          facade.box(m.ivory, column, 3.28, 0.969, 0.065, 4.84, 0.081);
        }
        for (const y of [1.88, 3.05, 4.25, 5.30]) {
          for (const offset of [-0.45, -0.15, 0.15, 0.45]) arch(facade, m, offset, y, 0.894, 0.21, 0.75);
          for (const offset of [-0.60, -0.30, 0, 0.30, 0.60]) {
            facade.box(m.stone, offset, y - 0.06, 0.913, 0.05, 0.88, 0.065);
          }
        }
        for (const offset of [-0.935, 0.935]) {
          facade.box(m.carving, offset, 6.86, 1.081, 0.19, 1.42, 0.17);
          facade.box(m.ivory, offset, 6.90, 1.18, 0.058, 1.36, 0.05);
        }
        facade.box(m.carving, 0, 6.87, 1.072, 1.67, 1.43, 0.085);
        facade.mesh(geometry.disk, m.darkTeal, 0, 6.88, 1.145, 0.765, 0.112, 0.765, Math.PI / 2);
        facade.mesh(geometry.disk, m.bronze, 0, 6.88, 1.216, 0.709, 0.08, 0.709, Math.PI / 2);
        facade.mesh(clockDisk, dial, 0, 6.88, 1.259, 0.637, 0.637, 1, 0, 0, 0, false);
        for (const offset of [-1, 1]) {
          facade.box(m.ivory, offset * 0.676, 7.41, 1.146, 0.115, 0.108, 0.035);
          facade.box(m.ivory, offset * 0.676, 6.34, 1.146, 0.115, 0.108, 0.035);
        }
        const mounts = newGroup(living, 0, 6.88, 0);
        mounts.rotation.y = yaw;
        const hands = newGroup(mounts, 0, 0, 1.274);
        const hour = newGroup(hands, 0, 0, 0);
        const minute = newGroup(hands, 0, 0, 0.019);
        const addHand = (parentGroup, length, width) => {
          const hand = new THREE.Mesh(geometry.bevel, m.darkTeal);
          hand.position.y = length * 0.35;
          hand.scale.set(width, length, 0.022);
          parentGroup.add(hand);
        };
        addHand(hour, 0.41, 0.066);
        addHand(minute, 0.56, 0.044);
        const pivot = new THREE.Mesh(geometry.oval, m.bronze);
        pivot.scale.set(0.054, 0.054, 0.029);
        hands.add(pivot);
        this.clocks.push({ hour, minute });
      }

      tower.mesh(roofShapes[2], m.darkTeal, 0, 8.03, 0, 2.22, 0.35, 2.22);
      tower.mesh(roofShapes[1], m.darkTeal, 0, 8.76, 0, 1.58, 1.19, 1.58);
      tower.mesh(roofShapes[0], m.trimTeal, 0, 9.61, 0, 0.59, 0.52, 0.59);
      for (const y of [8.24, 8.51, 9.34]) {
        const w = lerp(1.53, 0.58, ease(8.23, 9.34, y));
        tower.box(m.trimTeal, 0, y, 0, w, 0.054, w);
      }
      for (const a of [-1, 1]) {
        for (const b of [-1, 1]) {
          tower.box(m.sandstone, a * 0.95, 7.96, b * 0.95, 0.27, 0.54, 0.27);
          tower.box(m.ivory, a * 0.95, 8.16, b * 0.95, 0.32, 0.087, 0.32);
          tower.mesh(roofShapes[0], m.trimTeal, a * 0.95, 8.41, b * 0.95, 0.31, 0.42, 0.31);
          tower.rod(m.bronze, point(a * 0.78, 8.19, b * 0.78), point(a * 0.28, 9.34, b * 0.28), 0.025);
        }
      }
      tower.rod(m.bronze, point(0, 9.78, 0), point(0, 10.18, 0), 0.041);
      tower.mesh(geometry.oval, m.bronze, 0, 10.19, 0, 0.075, 0.080, 0.075);
      tower.box(m.paverLight, 0, 0.12, 1.57, 1.55, 0.18, 0.42);
      tower.box(m.paver, 0, 0.25, 1.40, 1.55, 0.11, 0.35);
      arch(tower, m, 0, 0.64, 1.071, 0.56, 0.80, m.darkTeal);

      this.buildWestminster(parts.at(-0.88, 0, -4.0), m);
    }

    buildWestminster(palace, m) {
      palace.box(m.paver, 0, 0.11, 0, 5.6, 0.24, 1.80);
      palace.mesh(geometry.bevel, m.stone, 0, 1.24, 0, 5.38, 2.25, 1.57);
      palace.box(m.ivory, 0, 1.13, 0, 5.5, 0.093, 1.65);
      palace.box(m.carving, 0, 2.34, 0, 5.49, 0.12, 1.71);
      palace.mesh(geometry.roof, m.slate, 0, 2.66, 0, 1.75, 0.66, 5.52, 0, Math.PI / 2);
      for (let n = -4; n <= 4; n++) {
        const x = n * 0.54;
        for (const side of [0, Math.PI]) {
          const front = palace.at(0, 0, 0, side);
          arch(front, m, x, 0.62, 0.80, 0.30, 0.70);
          arch(front, m, x, 1.68, 0.80, 0.33, 0.91);
          front.box(m.sandstone, x + 0.27, 1.31, 0.82, 0.069, 1.99, 0.10);
        }
        palace.box(m.ivory, x, 2.38, 0.84, 0.23, 0.115, 0.16);
      }
      for (const x of [-2.62, 2.62]) {
        for (const z of [-0.71, 0.71]) {
          palace.mesh(geometry.tube, m.sandstone, x, 1.43, z, 0.22, 2.75, 0.22);
          palace.mesh(geometry.tube, m.ivory, x, 2.71, z, 0.25, 0.16, 0.25);
          palace.mesh(roofShapes[0], m.trimTeal, x, 3.02, z, 0.40, 0.53, 0.40);
        }
      }
    }

    update(phase) {
      for (const { hour, minute } of this.clocks) {
        hour.rotation.z = -phase * 2 * TAU;
        minute.rotation.z = -phase * 24 * TAU;
      }
    }
  }

  class LondonEye {
    constructor(parent, parts, m) {
      const x = -5.61;
      const z = -2.25;
      const yaw = -0.19;
      this.height = 3.56;
      this.radius = 2.87;
      this.anchor = point(x - 1.60, this.height + 2.37, z);
      const frame = parts.at(x, 0, z, yaw);
      const eye = newGroup(parent, x, 0, z);
      eye.rotation.y = yaw;
      frame.mesh(geometry.disk, m.paverLight, 0, 0.10, 0.22, 1.98, 0.19, 1.83);
      frame.mesh(geometry.disk, m.pavement, 0, 0.204, 0.22, 1.81, 0.037, 1.68, 0, 0, 0, false);
      for (const side of [-1, 1]) {
        const floor = point(1.19 * side, 0.23, 1.13);
        const axle = point(0, this.height, 0.39);
        frame.rod(m.cream, floor, axle, 0.137);
        frame.rod(m.blueLight, point(0.39 * side, 0.15, -0.87), point(0, this.height, -0.36), 0.095);
        frame.rod(m.pod, point(1.19 * side, 0.30, 1.13), point(0, 1.55, 0.89), 0.048);
        frame.box(m.stone, floor.x, 0.22, floor.z, 0.45, 0.17, 0.37);
      }
      frame.rod(m.cream, point(0, 0.43, 1.11), point(0, this.height, 0.37), 0.055);
      frame.mesh(geometry.disk, m.blue, 0, this.height, 0.15, 0.31, 0.61, 0.31, Math.PI / 2);
      frame.mesh(geometry.disk, m.cream, 0, this.height, 0.474, 0.25, 0.068, 0.25, Math.PI / 2);
      frame.mesh(geometry.disk, m.cameraBlue, 0, this.height, 0.515, 0.14, 0.044, 0.14, Math.PI / 2);

      this.rotor = newGroup(eye, 0, this.height, 0);
      const wheel = new Parts(this.rotor);
      const rim = new THREE.TorusGeometry(this.radius, 0.071, 8, 112);
      wheel.mesh(rim, m.cream, 0, 0, -0.12, 1, 1, 1);
      wheel.mesh(rim, m.cream, 0, 0, 0.125, 1, 1, 1);
      wheel.mesh(new THREE.TorusGeometry(this.radius - 0.081, 0.026, 6, 112),
        m.cameraBlue, 0, 0, 0.177, 1, 1, 1, 0, 0, 0, false);

      this.count = 16;
      for (let i = 0; i < this.count; i++) {
        const a = TAU * i / this.count;
        const rimX = Math.cos(a) * this.radius;
        const rimY = Math.sin(a) * this.radius;
        wheel.rod(m.cream, point(rimX, rimY, 0.14), point(rimX, rimY, -0.14), 0.050, false);
        wheel.rod(m.cream, point(0, 0, 0.22), point(rimX, rimY, 0.12), 0.022, false);
        wheel.rod(m.blueLight, point(0, 0, -0.24), point(rimX, rimY, -0.09), 0.018, false);
        const next = a + TAU / this.count;
        wheel.rod(m.pod, point(rimX, rimY, 0.13),
          point(Math.cos(next) * this.radius, Math.sin(next) * this.radius, -0.12), 0.020, false);
      }
      wheel.commit();

      this.pods = [
        { mesh: new THREE.InstancedMesh(geometry.oval, m.cream, this.count), offset: -0.062, scale: [0.268, 0.131, 0.231] },
        { mesh: new THREE.InstancedMesh(geometry.oval, m.pod, this.count), offset: 0.022, scale: [0.239, 0.148, 0.207] },
        { mesh: new THREE.InstancedMesh(geometry.oval, m.cameraBlue, this.count), offset: 0.103, scale: [0.178, 0.047, 0.164] }
      ];
      for (const { mesh } of this.pods) {
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        eye.add(mesh);
      }
      this.transform = new THREE.Object3D();
    }

    update(time) {
      const angle = time * 0.135 + 0.14;
      this.rotor.rotation.z = angle;
      // Capsule centres follow the rim while the gondolas stay upright.
      for (const { mesh, offset, scale } of this.pods) {
        this.transform.scale.set(...scale);
        for (let i = 0; i < this.count; i++) {
          const a = angle + i * TAU / this.count;
          const radius = this.radius + 0.115;
          this.transform.position.set(Math.cos(a) * radius, this.height + Math.sin(a) * radius + offset, 0.018);
          this.transform.updateMatrix();
          mesh.setMatrixAt(i, this.transform.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  class TowerBridge {
    constructor(parts, m) {
      const x = 4.47;
      const z = 1.38;
      const bridge = parts.at(x, 0, z);
      this.anchor = point(x + 2.06, 3.47, z + 0.22);
      const span = 7.24;
      const distance = 1.83;
      bridge.box(m.blue, 0, 0.38, 0, span, 0.24, 0.96);
      bridge.box(m.slate, 0, 0.53, 0, span, 0.092, 0.86);
      for (const sign of [-1, 1]) {
        const zEdge = sign * 0.48;
        bridge.box(m.blueLight, 0, 0.62, zEdge, span, 0.067, 0.055);
        bridge.box(m.stone, 0, 0.46, zEdge, span, 0.050, 0.065);
        for (let i = -10; i <= 10; i++) {
          const railX = i * 0.335;
          bridge.box(m.blue, railX, 0.57, zEdge, 0.045, 0.22, 0.052);
          if (i % 2 === 0) bridge.box(m.chalk, railX, 0.582, 0, 0.105, 0.009, 0.027, false);
        }
      }
      for (const sign of [-1, 1]) {
        const tower = bridge.at(sign * distance, 0, 0);
        tower.mesh(geometry.bevel, m.carving, 0, 0.15, 0, 1.25, 0.64, 1.27);
        tower.box(m.ivory, 0, 0.39, 0, 1.19, 0.13, 1.17);
        tower.mesh(geometry.bevel, m.stone, 0, 1.52, 0, 0.94, 2.35, 0.94);
        tower.box(m.ivory, 0, 2.63, 0, 1.06, 0.11, 1.06);
        tower.mesh(geometry.bevel, m.sandstone, 0, 2.84, 0, 1.21, 0.46, 1.17);
        tower.box(m.ivory, 0, 3.10, 0, 1.30, 0.13, 1.25);
        tower.mesh(roofShapes[1], m.trimTeal, 0, 3.54, 0, 1.18, 0.79, 1.13);
        tower.mesh(roofShapes[0], m.darkTeal, 0, 4.00, 0, 0.42, 0.25, 0.40);
        tower.rod(m.bronze, point(0, 3.99, 0), point(0, 4.24, 0), 0.026);
        for (let face = 0; face < 4; face++) {
          const view = tower.at(0, 0, 0, face * Math.PI / 2);
          for (const y of [1.30, 1.95, 2.87]) {
            const depth = y > 2.5 ? 0.599 : 0.477;
            arch(view, m, -0.167, y, depth, 0.211, 0.48);
            arch(view, m, 0.167, y, depth, 0.211, 0.48);
          }
          view.box(m.carving, 0, 2.27, 0.502, 0.92, 0.055, 0.08);
          view.box(m.ivory, 0, 0.91, 0.505, 1.04, 0.07, 0.08);
        }
        for (const dx of [-0.46, 0.46]) {
          for (const dz of [-0.44, 0.44]) {
            tower.box(m.ivory, dx * 0.92, 1.61, dz * 0.92, 0.116, 2.25, 0.111);
            tower.box(m.stone, dx, 3.29, dz, 0.203, 0.48, 0.231);
            tower.mesh(roofShapes[0], m.darkTeal, dx, 3.67, dz, 0.25, 0.37, 0.25);
          }
        }

        for (const zEdge of [-0.45, 0.45]) {
          const cable = new THREE.CatmullRomCurve3([
            point(sign * 1.81, 3.02, zEdge), point(sign * 2.21, 2.10, zEdge),
            point(sign * 2.80, 1.24, zEdge), point(sign * 3.63, 0.59, zEdge)
          ]);
          bridge.mesh(new THREE.TubeGeometry(cable, 23, 0.053, 7, false), m.blueLight, 0, 0, 0, 1, 1, 1);
          for (let i = 2; i < 9; i++) {
            const tip = cable.getPoint(i / 9);
            bridge.rod(m.blue, point(tip.x, 0.59, zEdge), tip, 0.024, false);
          }
        }
      }

      for (const zEdge of [-0.33, 0.33]) {
        bridge.box(m.blue, 0, 2.57, zEdge, 3.38, 0.22, 0.28);
        bridge.box(m.cream, 0, 2.70, zEdge, 3.38, 0.065, 0.30);
        bridge.box(m.blueLight, 0, 2.76, zEdge + 0.14, 3.38, 0.033, 0.039);
        for (let i = -3; i <= 3; i++) {
          const at = i * 0.411;
          bridge.box(m.darkTeal, at + 0.021, 2.582, zEdge + 0.152, 0.32, 0.096, 0.028, false);
          bridge.rod(m.blueLight, point(at - 0.165, 2.52, zEdge + 0.17), point(at + 0.174, 2.655, zEdge + 0.17), 0.02, false);
          bridge.mesh(geometry.oval, m.lantern, at, 2.46, zEdge, 0.046, 0.046, 0.046, 0, 0, 0, false);
        }
      }
      for (const x of [-2.92, -1.04, 1.04, 2.92]) addLamp(bridge, m, x, 0.58, 0.52, 0.60);
    }
  }

  function addLamp(parts, m, x, y, z, height = 0.94) {
    parts.rod(m.darkTeal, point(x, y, z), point(x, y + height, z), 0.029);
    parts.box(m.carving, x, y + 0.041, z, 0.137, 0.086, 0.134);
    parts.mesh(geometry.bevel, m.lantern, x, y + height - 0.02, z, 0.134, 0.173, 0.134, 0, 0, 0, false);
    parts.mesh(roofShapes[0], m.darkTeal, x, y + height + 0.118, z, 0.172, 0.124, 0.172);
  }

  function ribbon(parent, material, curve, width, height, segments = 36) {
    const vertices = [];
    const faces = [];
    for (let i = 0; i <= segments; i++) {
      const p = curve.getPoint(i / segments);
      const dir = curve.getTangent(i / segments);
      const dx = dir.z * width * 0.5;
      const dz = -dir.x * width * 0.5;
      const y = p.y + height;
      vertices.push(p.x - dx, y, p.z - dz, p.x + dx, y, p.z + dz);
      if (i > 0) {
        const a = i * 2;
        faces.push(a - 2, a, a - 1, a - 1, a, a + 1);
      }
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    shape.setIndex(faces);
    shape.computeVertexNormals();
    const mesh = new THREE.Mesh(shape, material);
    mesh.receiveShadow = true;
    parent.add(mesh);
  }

  function house(parts, m, width, height, depth, walls, roof) {
    parts.box(m.paver, 0, 0.064, 0, width * 1.09, 0.13, depth * 1.11);
    parts.mesh(geometry.bevel, walls, 0, height * 0.5, 0, width, height, depth);
    parts.box(m.ivory, 0, height * 0.97, 0, width * 1.045, 0.066, depth * 1.05);
    parts.mesh(geometry.roof, roof, 0, height + 0.257, 0, width * 1.11, 0.55, depth * 1.12);
    parts.mesh(geometry.roof, m.snow, 0, height + 0.424, -0.025,
      width * 0.64, 0.235, depth * 1.075, 0, 0, 0, false);
    parts.box(m.carving, width * 0.24, height + 0.43, -depth * 0.21, 0.18, 0.52, 0.19);
    parts.box(m.stone, width * 0.24, height + 0.69, -depth * 0.21, 0.23, 0.094, 0.22);
    for (const facing of [0, Math.PI]) {
      const front = parts.at(0, 0, 0, facing);
      const z = depth * 0.5;
      front.box(m.paverLight, 0, height * 0.514, z + 0.008, width * 1.016, 0.047, 0.055);
      for (const x of [-0.26, 0.26]) {
        arch(front, m, x * width, height * 0.73, z + 0.016, width * 0.228, 0.377);
        arch(front, m, x * width, height * 0.31, z + 0.016, width * 0.225, 0.324);
      }
      arch(front, m, 0, 0.275, z + 0.022, width * 0.213, 0.43, m.darkTeal);
      arch(front, m, 0, height + 0.175, z + 0.045, width * 0.225, 0.242);
      front.box(m.paver, 0, 0.045, z + 0.13, width * 0.32, 0.09, 0.18);
    }
    for (const yaw of [Math.PI / 2, -Math.PI / 2]) {
      const side = parts.at(0, 0, 0, yaw);
      arch(side, m, 0, height * 0.72, width * 0.5 + 0.015, depth * 0.28, 0.39);
      side.box(m.paverLight, 0, height * 0.514, width * 0.501, depth, 0.044, 0.056);
    }
  }

  function parkTree(parts, m, x, z, scale, flowering, random) {
    const tree = parts.at(x, 0, z, random() * TAU);
    const crown = flowering ? m.blossom : m.leaves;
    const accent = flowering ? m.blossom : m.tips;
    tree.rod(m.bark, point(0, -0.030, 0), point(0.03 * scale, 1.10 * scale, 0), 0.086 * scale);
    tree.rod(m.bark, point(0, 0.54 * scale, 0), point(0.39 * scale, 1.05 * scale, 0.03 * scale), 0.051 * scale);
    tree.rod(m.bark, point(0, 0.64 * scale, 0), point(-0.31 * scale, 1.07 * scale, -0.1 * scale), 0.041 * scale);
    for (const [material, dx, y, dz, sx, sy, sz] of [
      [crown, -0.15, 1.22, -0.12, 0.65, 0.61, 0.61],
      [crown, 0.36, 1.21, 0.21, 0.46, 0.51, 0.44],
      [accent, -0.31, 1.48, 0.19, 0.39, 0.40, 0.39],
      [accent, 0.11, 1.67, -0.08, 0.42, 0.42, 0.41],
      [m.snow, 0.084, 1.94, -0.065, 0.36, 0.15, 0.32],
      [m.snow, -0.306, 1.73, 0.14, 0.29, 0.13, 0.28],
      [m.snow, 0.36, 1.55, 0.27, 0.34, 0.12, 0.31]
    ]) {
      tree.mesh(geometry.foliage, material, dx * scale, y * scale, dz * scale,
        sx * scale, sy * scale, sz * scale, 0, random() * 3, 0, material !== m.snow);
    }
  }

  function bench(parts, m, x, z, yaw) {
    const seat = parts.at(x, 0, z, yaw);
    for (const side of [-1, 1]) {
      seat.box(m.dark, side * 0.26, 0.115, 0, 0.059, 0.26, 0.235);
      seat.box(m.dark, side * 0.26, 0.283, -0.086, 0.047, 0.32, 0.035);
    }
    seat.box(m.bark, 0, 0.225, 0.018, 0.65, 0.055, 0.188);
    seat.box(m.stone, 0, 0.35, -0.086, 0.65, 0.095, 0.058);
  }

  function telephoneBox(parts, m, x, z, yaw) {
    const box = parts.at(x, 0, z, yaw);
    box.box(m.carving, 0, 0.043, 0, 0.41, 0.082, 0.40);
    box.mesh(geometry.bevel, m.red, 0, 0.47, 0, 0.36, 0.81, 0.35);
    box.mesh(roofShapes[2], m.red, 0, 0.916, 0, 0.395, 0.17, 0.395);
    for (let side = 0; side < 4; side++) {
      const view = box.at(0, 0, 0, side * Math.PI / 2);
      view.box(m.ivory, 0, 0.787, 0.182, 0.242, 0.073, 0.025, false);
      view.box(m.darkTeal, 0, 0.499, 0.177, 0.249, 0.435, 0.019, false);
      for (const y of [0.38, 0.50, 0.62]) view.box(m.red, 0, y, 0.193, 0.257, 0.022, 0.022, false);
      view.box(m.red, 0, 0.50, 0.193, 0.027, 0.43, 0.022, false);
    }
  }

  class Streets {
    constructor(parent, parts, m) {
      this.road = new THREE.CatmullRomCurve3([
        point(-7.83, 0, 3.07), point(-5.93, 0, 2.65), point(-3.68, 0, 3.03),
        point(-2.09, 0, 3.01), point(-0.57, 0, 2.51), point(0.86, 0.14, 1.46), point(1.25, 0.52, 1.38)
      ]);
      ribbon(parent, m.paverLight, this.road, 0.97, 0.038);
      ribbon(parent, m.pavement, this.road, 0.79, 0.052);
      const promenade = new THREE.CatmullRomCurve3([
        point(-6.82, 0, -0.83), point(-5.07, 0, -0.39), point(-3.49, 0, -0.31),
        point(-2.28, 0, -0.96), point(-1.07, 0, 0.08), point(-0.42, 0, 1.15), point(-0.54, 0, 2.50)
      ]);
      ribbon(parent, m.paverLight, promenade, 0.64, 0.042);
      ribbon(parent, m.paver, promenade, 0.47, 0.054);
      const eastRoad = new THREE.CatmullRomCurve3([
        point(7.67, 0.51, 1.38), point(8.12, 0.27, 1.40), point(8.55, 0, 0.99),
        point(8.61, 0, -0.55), point(8.48, 0, -2.88)
      ]);
      ribbon(parent, m.paverLight, eastRoad, 0.62, 0.042);
      ribbon(parent, m.pavement, eastRoad, 0.49, 0.053);

      const shops = [
        [-6.3, 0.77, 1.18, 1.57, 0.93, m.lilac, m.slate, -0.12],
        [-4.98, 0.86, 1.21, 1.94, 1.07, m.coral, m.plum, 0.04],
        [-3.63, 1.00, 1.21, 1.71, 1.03, m.peach, m.slate, -0.04],
        [-2.37, 1.10, 1.02, 1.49, 0.99, m.mint, m.darkTeal, 0.03],
        [7.71, -0.72, 0.94, 1.68, 0.78, m.lilac, m.slate, -0.08],
        [7.63, -1.90, 1.09, 1.95, 0.91, m.peach, m.darkTeal, 0.08],
        [8.05, -3.15, 1.02, 1.58, 0.93, m.coral, m.plum, 0.08],
        [2.17, -4.92, 1.08, 1.68, 0.98, m.mint, m.slate, -0.09],
        [0.83, -5.47, 1.13, 1.83, 0.91, m.peach, m.darkTeal, 0.07]
      ];
      for (const [x, z, w, h, d, walls, roof, angle] of shops) house(parts.at(x, 0, z, angle), m, w, h, d, walls, roof);

      const random = seededRandom(4138);
      const trees = [
        [-7.97, -1.51, 1.02, true], [-8.33, -3.50, 0.73, false], [-6.92, -4.30, 0.9, false],
        [-4.95, -5.05, 0.78, true], [-3.52, -5.62, 0.86, false], [-1.66, -6.04, 0.77, false],
        [2.84, -5.93, 0.85, false], [2.89, -3.19, 0.90, true], [1.60, -2.23, 0.74, false],
        [7.07, -4.91, 0.70, false], [8.54, -3.89, 0.83, false], [8.64, -0.54, 0.67, false],
        [7.88, 2.54, 0.97, true], [6.49, 3.43, 0.86, false], [5.57, 4.68, 0.78, false],
        [4.83, 6.28, 0.58, false], [0.88, 4.86, 0.84, false], [-0.54, 5.67, 0.72, true],
        [-3.72, 5.53, 0.97, false], [-5.40, 4.49, 0.83, false], [-7.30, 3.77, 0.61, true],
        [-8.24, 1.13, 0.77, false], [-3.49, -2.12, 0.70, false]
      ];
      for (const [x, z, scale, flowered] of trees) parkTree(parts, m, x, z, scale, flowered, random);

      for (const [x, z, yaw] of [[-0.96, 3.76, 0.21], [-5.05, -0.18, -0.22],
        [0.69, 5.70, 0.6], [7.26, 3.08, -0.12], [-7.05, 3.16, 0.28]]) bench(parts, m, x, z, yaw);
      telephoneBox(parts, m, -1.55, 1.93, 0.12);
      telephoneBox(parts, m, 7.12, 1.85, -0.18);

      for (const [x, z] of [[-6.66, 2.15], [-4.35, 2.28], [-2.85, 3.56], [-0.19, 2.91],
        [0.09, 0.87], [-2.69, -0.31], [-7.26, -0.41], [7.95, 1.89], [8.17, -0.05]]) {
        addLamp(parts, m, x, 0.05, z, 0.80);
      }
      for (let i = 0; i < 15; i++) {
        const u = (i + 0.4) / 22;
        const p = this.road.getPoint(u);
        const dir = this.road.getTangent(u);
        parts.mesh(geometry.box, m.chalk, p.x, p.y + 0.061, p.z, 0.104, 0.009, 0.018,
          0, -Math.atan2(dir.z, dir.x), 0, false);
      }

      this.makeRiverside(parts, m, random);
      this.makeTufts(parts, m, trees, random);
      this.bus = newGroup(parent, 0, 0, 0);
      this.makeBus(this.bus, m);
      this.busPosition = point();
      this.busDirection = point();
    }

    makeRiverside(parts, m, random) {
      const bounds = new THREE.Vector2();
      for (let i = 0; i < 46; i++) {
        const z = -6.65 + 13.55 * (i + random() * 0.4) / 46;
        riverBounds(z, bounds);
        for (const sign of [-1, 1]) {
          const x = (sign < 0 ? bounds.x : bounds.y) + sign * (0.06 + random() * 0.11);
          const scale = 0.06 + random() * 0.123;
          parts.mesh(geometry.rock, i % 3 ? m.rock : m.soilAccent, x, -0.016, z,
            scale, scale * 0.57, scale * 1.34, random(), random() * TAU, 0, false);
          if (i % 4 === 1 && Math.abs(z - 1.38) > 0.85) {
            const height = 0.11 + random() * 0.24;
            for (let blade = 0; blade < 3; blade++) {
              parts.rod(m.pine, point(x + sign * 0.12, -0.009, z),
                point(x + sign * (0.13 + blade * 0.051), height - blade * 0.046, z - 0.09 + blade * 0.081), 0.016, false);
            }
          }
        }
      }
      for (const [x, z] of [[-8.45, 3.01], [-6.71, 5.13], [-5.15, 5.93], [-3.5, 6.62], [6.66, 4.75],
        [7.35, 3.89], [9.01, 1.25], [-8.87, -2.56], [-8.71, -3.67], [8.64, -3.33]]) {
        const scale = 0.21 + random() * 0.24;
        parts.mesh(geometry.rock, m.rock, x, 0.02, z, scale * 1.44, scale * 0.77, scale, 0, random() * TAU);
        const length = 3 + random() * 4;
        for (let i = 0; i < length; i++) {
          const intoRock = 0.08 * i;
          parts.mesh(geometry.foliage, i % 2 ? m.leaves : m.tips, x * (1 - intoRock * 0.075),
            -0.14 - 0.143 * i, z * (1 - intoRock * 0.075),
            0.125 * (1.21 - intoRock), 0.13, 0.128, 0.05, i * 0.46, 0, false);
        }
      }
    }

    makeTufts(parts, m, trees, random) {
      for (const [x, z, scale, flowered] of trees) {
        for (let i = 0; i < 12; i++) {
          const a = random() * TAU;
          const distance = (0.21 + random() * 0.53) * scale;
          const height = 0.035 + random() * 0.085;
          const px = x + Math.cos(a) * distance;
          const pz = z + Math.sin(a) * distance;
          parts.rod(m.leaves, point(px, -0.015, pz), point(px + 0.04, height, pz), 0.013, false);
          if (flowered || i % 4 === 0) {
            parts.mesh(geometry.rock, i % 3 === 0 ? m.blossom : m.chalk,
              px + 0.039, height, pz, 0.045, 0.036, 0.044, 0, a, 0, false);
          }
        }
      }
    }

    makeBus(parent, m) {
      const bus = new Parts(parent);
      bus.mesh(geometry.bevel, m.red, 0, 0.295, 0, 1.32, 0.41, 0.48);
      bus.mesh(geometry.bevel, m.red, -0.034, 0.62, 0, 1.19, 0.35, 0.48);
      bus.mesh(geometry.bevel, m.deepRed, -0.03, 0.795, 0, 1.20, 0.092, 0.50);
      bus.box(m.dark, -0.02, 0.167, 0, 1.39, 0.08, 0.46);
      for (const z of [-0.243, 0.243]) {
        bus.box(m.chalk, -0.004, 0.491, z, 1.21, 0.035, 0.023, false);
        for (const x of [-0.427, -0.196, 0.038, 0.27, 0.45]) {
          for (const y of [0.372, 0.658]) {
            bus.mesh(geometry.bevel, m.dark, x, y, z, 0.156, 0.126, 0.027, 0, 0, 0, false);
          }
        }
        for (const x of [-0.406, 0.437]) {
          bus.mesh(geometry.tube, m.slate, x, 0.13, z, 0.123, 0.074, 0.123, Math.PI / 2);
          bus.mesh(geometry.tube, m.chalk, x, 0.13, z + Math.sign(z) * 0.044,
            0.060, 0.02, 0.060, Math.PI / 2, 0, 0, false);
        }
      }
      for (const x of [-0.640, 0.621]) {
        for (const y of [0.358, 0.653]) bus.mesh(geometry.bevel, m.dark, x, y, 0, 0.035, 0.147, 0.326);
        for (const z of [-0.139, 0.139]) bus.box(m.lantern, x + Math.sign(x) * 0.034, 0.22, z, 0.04, 0.051, 0.067, false);
      }
      bus.commit();
    }

    update(time) {
      const travel = time * 0.25 + 0.65;
      const u = 0.12 + (0.5 - Math.cos(travel) * 0.5) * 0.64;
      this.road.getPoint(u, this.busPosition);
      this.road.getTangent(u, this.busDirection);
      this.bus.position.copy(this.busPosition);
      this.bus.position.y += 0.057;
      this.bus.rotation.y = -Math.atan2(this.busDirection.z, this.busDirection.x) +
        Math.PI * (1 - ease(-0.11, 0.11, Math.sin(travel)));
    }
  }

  class Riverboat {
    constructor(parent, m) {
      this.root = newGroup(parent, 0, 0, 0);
      const boat = new Parts(this.root);
      boat.mesh(geometry.oval, m.deepRed, 0, 0.055, 0, 0.37, 0.155, 0.91);
      boat.mesh(geometry.oval, m.chalk, 0, 0.165, 0, 0.355, 0.085, 0.866);
      boat.mesh(geometry.bevel, m.chalk, 0, 0.32, -0.081, 0.46, 0.31, 0.92);
      boat.mesh(geometry.bevel, m.red, 0, 0.5, -0.081, 0.52, 0.085, 0.98);
      boat.box(m.darkTeal, 0, 0.344, 0.384, 0.31, 0.126, 0.026, false);
      boat.rod(m.slate, point(0, 0.43, -0.28), point(0, 0.65, -0.28), 0.050);
      for (const sign of [-1, 1]) {
        for (const z of [-0.37, -0.16, 0.058, 0.269]) {
          boat.box(m.darkTeal, sign * 0.234, 0.345, z, 0.028, 0.122, 0.133, false);
        }
      }
      boat.commit();
      this.bounds = new THREE.Vector2();
    }

    update(time) {
      const angle = time * 0.205;
      const z = 0.05 + 5.65 * Math.sin(angle);
      riverBounds(z, this.bounds);
      this.root.position.set((this.bounds.x + this.bounds.y) * 0.5, WATER_Y + Math.sin(time * 2.7) * 0.025, z);
      // Ease the turn at the ends of the channel.
      const around = ease(-0.15, 0.15, Math.cos(angle));
      this.root.rotation.set(Math.sin(time * 2.2) * 0.036, Math.PI * (1 - around) - 0.19, Math.sin(time * 1.9) * 0.038);
    }
  }

  class Island {
    constructor(parent, materials) {
      this.root = newGroup(parent, 0, 0, 0);
      this.materials = materials;
      const builder = new Parts(this.root);
      new Terrain(this.root, materials);
      this.river = new River(this.root);
      this.ben = new BigBen(this.root, builder, materials);
      this.eye = new LondonEye(this.root, builder, materials);
      this.bridge = new TowerBridge(builder, materials);
      this.streets = new Streets(this.root, builder, materials);
      this.boat = new Riverboat(this.root, materials);
      this.snowMeshes = builder.commit().filter(mesh => mesh.material === materials.snow);
      this.pebbles = [];
      this.makeAirborneRocks();
    }

    makeAirborneRocks() {
      const random = seededRandom(10519);
      for (const [x, y, z, scale] of [
        [-10.5, -4.1, 0, 0.56], [-9.4, -5.33, 3.0, 0.23], [-5.72, -7.55, 2.21, 0.38],
        [-5.42, -8.74, 0.99, 0.16], [3.46, -7.1, 2.64, 0.33], [8.32, -5.05, 0.81, 0.45],
        [9.8, -3.86, 0.2, 0.25], [8.55, -4.98, -5.2, 0.25], [-9.13, -2.67, -4.5, 0.22]
      ]) {
        const pebble = new THREE.Mesh(geometry.rock, this.materials.inkRock);
        pebble.position.set(x, y, z);
        pebble.scale.set(scale * 0.84, scale * (0.96 + random() * 0.75), scale);
        pebble.rotation.set(random() * 2, random() * 2, random() * 2);
        pebble.receiveShadow = true;
        this.root.add(pebble);
        this.pebbles.push({ mesh: pebble, y, offset: random() * TAU });
      }
    }

    update(time, phase, climate, winter, daylight, glow) {
      this.root.position.y = Math.sin(time * 0.91) * 0.20 + Math.sin(time * 0.32) * 0.075;
      for (const { mesh, y, offset } of this.pebbles) mesh.position.y = y + Math.sin(time * 0.85 + offset) * 0.25;
      const m = this.materials;
      m.grass.color.copy(climate.grass);
      m.sod.color.copy(climate.grass).lerp(m.chalk.color, 0.48);
      m.leaves.color.copy(climate.leaves);
      m.tips.color.copy(climate.tips);
      m.blossom.color.copy(climate.blossom);
      m.snow.opacity = winter * 0.95;
      for (const mesh of this.snowMeshes) mesh.visible = winter > 0.01;
      for (const [mat, max] of m.glows) mat.emissiveIntensity = glow * max;
      this.ben.update(phase);
      this.eye.update(time);
      this.streets.update(time);
      this.boat.update(time);
      this.river.update(time, daylight, climate.water);
    }
  }

  const TIME_KEYS = [
    // Phase, zenith, horizon, ambient colour, sun colour, sun, ambient, daylight, season tint mix
    [0.00, "#202945", "#576989", "#a5b9ec", "#a4c0ff", 0.52, 1.00, 0.17, 0.00],
    [0.17, "#293551", "#637594", "#aabdeb", "#a5c0ff", 0.50, 1.05, 0.20, 0.00],
    [0.25, "#697ca8", "#e9bbaf", "#b7c6e8", "#ffbe99", 0.97, 1.21, 0.46, 0.18],
    [0.34, "#648eb5", "#e5d0bd", "#e6ebff", "#ffe0af", 2.08, 1.39, 0.91, 0.74],
    [0.50, "#6692c1", "#c4d4e6", "#f2f4ff", "#ffeed1", 2.49, 1.39, 1.00, 1.00],
    [0.64, "#7a96c0", "#f0ccb0", "#ededff", "#ffe0b7", 2.24, 1.35, 1.00, 0.66],
    [0.73, "#7879a6", "#f5b997", "#c9c8ed", "#ffb589", 1.42, 1.25, 0.68, 0.12],
    [0.80, "#47486e", "#ad839d", "#aab9ee", "#d0abdb", 0.72, 1.04, 0.35, 0.00],
    [0.89, "#222c4c", "#5a6d8f", "#a2b8ed", "#a7c3ff", 0.51, 0.97, 0.18, 0.00],
    [1.00, "#202945", "#576989", "#a5b9ec", "#a4c0ff", 0.52, 1.00, 0.17, 0.00]
  ].map(([phase, top, horizon, ambient, sunlight, sun, hemi, day, tint]) => ({
    phase, top: new THREE.Color(top), horizon: new THREE.Color(horizon),
    ambient: new THREE.Color(ambient), sunlight: new THREE.Color(sunlight), sun, hemi, day, tint
  }));

  class DayNightCycle {
    constructor(scene) {
      this.phase = 0.421;
      this.mode = "auto";
      this.transitionTime = 1.25;
      this.startPhase = this.phase;
      this.shift = 0;
      this.top = new THREE.Color();
      this.horizon = new THREE.Color();
      this.altitude = 0;
      this.daylight = 1;
      this.glow = 0;
      this.hemi = new THREE.HemisphereLight(0xe3eaff, 0x846b72, 1.39);
      this.key = new THREE.DirectionalLight(0xffe6c5, 2.4);
      this.fill = new THREE.DirectionalLight(0xb5d7ff, 0.65);
      this.fill.position.set(8, 8, -14);
      this.key.castShadow = true;
      this.key.shadow.mapSize.set(1280, 1280);
      const view = this.key.shadow.camera;
      Object.assign(view, { left: -13.5, right: 13.5, top: 13, bottom: -13, near: 2, far: 62 });
      view.updateProjectionMatrix();
      this.key.shadow.bias = -0.00022;
      this.key.shadow.normalBias = 0.027;
      this.key.shadow.radius = 2;
      this.fog = new THREE.FogExp2(0xc3d8e5, 0.0118);
      scene.fog = this.fog;
      scene.add(this.hemi, this.key, this.fill, this.key.target);
    }

    setMode(mode) {
      if (mode === this.mode) return;
      this.mode = mode;
      if (mode === "auto") return;
      const target = mode === "day" ? 0.514 : 0.986;
      this.startPhase = this.phase;
      this.shift = wrap(target - this.phase + 0.5) - 0.5;
      this.transitionTime = 0;
    }

    resizeShadowMap(pixelsPerUnit) {
      const shadow = this.key.shadow;
      const size = pixelsPerUnit < 15 ? 512 : pixelsPerUnit < 27 ? 1024 : 1280;
      if (shadow.mapSize.x === size) return;
      shadow.mapSize.set(size, size);
      if (shadow.map) shadow.map.dispose();
      shadow.map = null;
      shadow.needsUpdate = true;
    }

    update(delta, climate) {
      if (this.mode === "auto") {
        this.phase = wrap(this.phase + delta / DAY_SECONDS);
      } else if (this.transitionTime < 1.25) {
        this.transitionTime = Math.min(1.25, this.transitionTime + delta);
        this.phase = wrap(this.startPhase + this.shift * ease(0, 1.25, this.transitionTime));
      }

      // The first and last keys match, so both colour and intensity ease through midnight.
      let i = 1;
      while (this.phase > TIME_KEYS[i].phase) i++;
      const a = TIME_KEYS[i - 1];
      const b = TIME_KEYS[i];
      const blend = ease(a.phase, b.phase, this.phase);
      const tint = lerp(a.tint, b.tint, blend);
      this.top.copy(a.top).lerp(b.top, blend).lerp(climate.sky, tint);
      this.horizon.copy(a.horizon).lerp(b.horizon, blend).lerp(climate.haze, tint);
      this.daylight = lerp(a.day, b.day, blend);
      this.hemi.color.copy(a.ambient).lerp(b.ambient, blend);
      this.hemi.intensity = lerp(a.hemi, b.hemi, blend);
      this.key.color.copy(a.sunlight).lerp(b.sunlight, blend);
      this.key.intensity = lerp(a.sun, b.sun, blend) * lerp(1, climate.sun, this.daylight);
      this.fill.intensity = lerp(0.38, 0.64, this.daylight);
      this.fog.color.copy(this.horizon).lerp(this.top, lerp(0.51, 0.18, this.daylight));
      this.fog.density = climate.fog * lerp(0.69, 1.06, this.daylight);

      const arc = (this.phase - 0.245) * TAU;
      this.altitude = Math.sin(arc);
      // A single shadow-casting source blends from the sun to a raised moonlight
      // angle at dusk. Keeping both angles above the horizon avoids grazing shadows.
      const sunAbove = ease(-0.20, 0.31, this.altitude);
      this.key.position.set(lerp(11, 19 * Math.cos(arc) - 6.5, sunAbove),
        lerp(16, 10 + 18 * Math.max(0, this.altitude), sunAbove), lerp(-9, 15, sunAbove));
      this.glow = this.phase < 0.5
        ? 1 - ease(0.147, 0.206, this.phase)
        : ease(0.684, 0.796, this.phase);
    }

    get phaseName() {
      if (this.phase < 0.215 || this.phase >= 0.835) return "Night";
      if (this.phase < 0.314) return "Dawn";
      if (this.phase >= 0.681) return "Dusk";
      return "Daylight";
    }
  }

  const skyVertex = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.999, 1.0);
    }
  `;
  const skyFragment = `
    uniform vec3 top;
    uniform vec3 horizon;
    uniform vec2 sun;
    uniform vec2 moon;
    uniform float sunFade;
    uniform float moonFade;
    uniform float night;
    uniform float aspect;
    uniform float time;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    float disc(float distanceToCenter, float radius, float feather) {
      return 1.0 - smoothstep(radius - feather, radius + feather, distanceToCenter);
    }

    void main() {
      vec2 uv = vUv;
      vec2 aspectScale = vec2(aspect, 1.0);
      vec3 color = mix(horizon, top, pow(clamp(uv.y, 0.0, 1.0), 0.72));
      color += horizon * 0.05 * (1.0 - smoothstep(0.0, 0.38, abs(uv.y - 0.27)));
      color *= 1.0 - 0.14 * smoothstep(0.15, 0.76, length((uv - vec2(0.55, 0.47)) * vec2(0.89, 0.66)));

      if (night > 0.001) {
        vec2 stars = uv * vec2(104.0 * aspect, 104.0);
        vec2 starSeed = floor(stars);
        float shine = hash(starSeed + 7.17);
        vec2 starCenter = vec2(hash(starSeed + 4.16), hash(starSeed + 6.45)) * 0.62 + 0.18;
        float star = disc(length(fract(stars) - starCenter), 0.065 + shine * 0.096, 0.075);
        float starTwinkle = 0.75 + 0.25 * sin(time * 1.65 + shine * 461.0);
        color += vec3(0.74, 0.85, 1.0) * star * step(0.976, shine)
          * starTwinkle * night * smoothstep(0.12, 0.65, uv.y);
      }

      vec2 sunlight = (uv - sun) * aspectScale;
      float dist = length(sunlight);
      color += vec3(0.64, 0.34, 0.13) * exp(-dist * 7.1) * 0.53 * sunFade;
      color = mix(color, vec3(1.0, 0.874, 0.656), disc(dist, 0.037, 0.0023) * sunFade);

      vec2 moonlight = (uv - moon) * aspectScale;
      float md = length(moonlight);
      float round = disc(md, 0.038, 0.0022);
      float gibbous = disc(length(moonlight - vec2(0.049, 0.007)), 0.044, 0.0042);
      float mare = disc(length(moonlight - vec2(-0.012, 0.012)), 0.011, 0.005)
        + disc(length(moonlight + vec2(0.008, 0.017)), 0.006, 0.004)
        + disc(length(moonlight - vec2(0.005, 0.021)), 0.005, 0.004);
      color += vec3(0.35, 0.5, 0.83) * exp(-md * 11.5) * 0.32 * moonFade;
      color = mix(color, vec3(0.84, 0.91, 1.0) - mare * vec3(0.15, 0.15, 0.10),
        round * moonFade * (1.0 - gibbous * 0.95));
      color += (hash(gl_FragCoord.xy) - 0.5) * 0.006;
      gl_FragColor = vec4(color, 1.0);
      #include <colorspace_fragment>
    }
  `;

  function cloudTexture(seed) {
    const random = seededRandom(seed);
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 232;
    const ctx = canvas.getContext("2d");
    const puffs = [
      [258, 152, 219, 50], [98, 137, 60, 34], [155, 115, 64, 58],
      [241, 109, 86, 82], [326, 126, 77, 53], [397, 146, 69, 52], [452, 161, 26, 26]
    ].map(([x, y, w, h]) => [x + random() * 18 - 9, y + random() * 17 - 9,
      w * (0.84 + random() * 0.29), h * (0.81 + random() * 0.35)]);

    ctx.beginPath();
    for (const [x, y, w, h] of puffs) {
      ctx.moveTo(x + w, y);
      ctx.ellipse(x, y, w, h, 0, 0, TAU);
    }
    const ground = ctx.createLinearGradient(0, 28, 0, 208);
    ground.addColorStop(0, "#ffffff");
    ground.addColorStop(0.47, "#eef7ff");
    ground.addColorStop(0.75, "#bbcae4");
    ground.addColorStop(1, "#9dafd1");
    ctx.fillStyle = ground;
    ctx.fill();
    ctx.globalCompositeOperation = "source-atop";
    for (const [x, y, w, h] of puffs.slice(1)) {
      ctx.save();
      ctx.translate(x - w * 0.2, y - h * 0.35);
      ctx.scale(w * 1.13, h * 1.20);
      const lobe = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      lobe.addColorStop(0, "#ffffffec");
      lobe.addColorStop(0.55, "#fcfdff45");
      lobe.addColorStop(1, "#ffffff00");
      ctx.fillStyle = lobe;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function mistTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    ctx.scale(1, 0.5);
    const fade = ctx.createRadialGradient(128, 128, 0, 128, 128, 126);
    fade.addColorStop(0, "#ffffff");
    fade.addColorStop(0.38, "#ffffff9a");
    fade.addColorStop(0.74, "#ffffff26");
    fade.addColorStop(1, "#ffffff00");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  class Atmosphere {
    constructor(scene) {
      this.sky = new THREE.ShaderMaterial({
        vertexShader: skyVertex, fragmentShader: skyFragment, depthTest: false, depthWrite: false,
        uniforms: {
          top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
          sun: { value: new THREE.Vector2() }, moon: { value: new THREE.Vector2() },
          sunFade: { value: 1 }, moonFade: { value: 0 }, night: { value: 0 },
          aspect: { value: 1 }, time: { value: 0 }
        }
      });
      const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.sky);
      backdrop.frustumCulled = false;
      backdrop.renderOrder = -20;
      scene.add(backdrop);
      const maps = [cloudTexture(416), cloudTexture(1029), cloudTexture(1982)];
      this.clouds = [
        [-15.5, -2.85, -13.8, 8.4, 3.35, 0.67], [-10.3, -0.70, -18.2, 8.1, 2.53, 0.43],
        [-3.68, -2.7, -21.6, 7.5, 2.40, 0.36], [7.5, -1.62, -13.8, 7.6, 2.24, 0.61],
        [13.6, -5.7, -9.74, 9.0, 3.23, 0.77], [11.8, -1.3, -21.5, 6.65, 2.11, 0.42],
        [-12.9, -7.1, -0.55, 11.0, 3.9, 0.70], [-16.1, -7.0, 3.3, 6.74, 2.65, 0.57],
        [10.9, -7.6, 0.16, 8.31, 3.1, 0.63], [7.24, -9.2, 3.0, 9.2, 3.32, 0.65],
        [-3.2, -9.36, 5.1, 9.34, 2.50, 0.48], [0.8, -9.83, 3.3, 10.7, 2.31, 0.40],
        [2.38, -7.4, -8.0, 10.9, 2.65, 0.33], [-4.45, -5.15, -13.8, 9.1, 2.34, 0.44],
        [-16.9, 2.3, -12.0, 5.8, 1.65, 0.51], [5.3, 3.52, -23.0, 4.6, 1.40, 0.31]
      ].map(([x, y, z, w, h, opacity], i) => {
        const material = new THREE.SpriteMaterial({
          map: maps[i % maps.length], transparent: true, depthWrite: false,
          opacity, fog: false, toneMapped: false
        });
        const sprite = new THREE.Sprite(material);
        sprite.position.set(x, y, z);
        sprite.scale.set(w, h, 1);
        scene.add(sprite);
        return { sprite, x, y, opacity, offset: i * 2.397 };
      });
      const mistMap = mistTexture();
      this.mist = [
        [-5.7, -0.58, 5.2, 14.2, 2.13, 0.71],
        [5.0, -1.29, 6.8, 12.4, 1.57, 0.55],
        [-1.9, 0.58, 4.0, 13.5, 1.78, 0.47],
        [-8.45, 0.14, -1.9, 10.5, 2.38, 0.54],
        [8.25, 0.58, -0.9, 10.8, 2.36, 0.60],
        [-4.74, -5.9, 3.82, 13.4, 2.29, 0.33],
        [3.65, -7.05, 8.2, 12.8, 3.0, 0.71],
        [2.94, 0.67, -6.8, 13.2, 1.4, 0.73]
      ].map(([x, y, z, w, h, opacity], i) => {
        const material = new THREE.SpriteMaterial({
          map: mistMap, depthWrite: false, fog: false, opacity, toneMapped: false
        });
        const sprite = new THREE.Sprite(material);
        sprite.position.set(x, y, z);
        sprite.scale.set(w, h, 1);
        sprite.renderOrder = 4;
        scene.add(sprite);
        return { sprite, x, opacity, offset: 3 * i + 0.2 };
      });
      this.cloudColor = new THREE.Color();
      this.mistColor = new THREE.Color();
    }

    update(time, cycle, weights) {
      const uniforms = this.sky.uniforms;
      uniforms.time.value = time % 2048;
      uniforms.top.value.copy(cycle.top);
      uniforms.horizon.value.copy(cycle.horizon);
      const angle = (cycle.phase - 0.245) * TAU;
      const rise = cycle.altitude;
      const horizontalArc = Math.cos(angle);
      uniforms.sun.value.set(0.70 + 0.24 * horizontalArc, 0.14 + 0.68 * rise);
      uniforms.moon.value.set(0.71 - 0.23 * horizontalArc, 0.17 - 0.63 * rise);
      uniforms.sunFade.value = ease(-0.17, 0.23, rise);
      uniforms.moonFade.value = ease(0.04, 0.43, -rise);
      uniforms.night.value = 1 - ease(0.15, 0.57, cycle.daylight);

      this.cloudColor.setRGB(1, 0.97, 0.96).lerp(cycle.horizon, 0.40);
      this.cloudColor.multiplyScalar(lerp(0.35, 1.08, cycle.daylight));
      for (const { sprite, x, y, opacity, offset } of this.clouds) {
        sprite.position.x = x + Math.sin(time * 0.073 + offset) * 1.07;
        sprite.position.y = y + Math.cos(time * 0.11 + offset) * 0.19;
        sprite.material.color.copy(this.cloudColor);
        sprite.material.opacity = opacity * lerp(0.85, 1, cycle.daylight);
      }

      const humidity = 0.085 + weights[0] * 0.88 + weights[3] * 0.37;
      this.mistColor.copy(cycle.horizon).lerp(this.cloudColor, 0.40);
      for (const { sprite, x, opacity, offset } of this.mist) {
        const drift = time * 0.26 + offset;
        sprite.position.x = x + Math.sin(drift * 0.42) * 2.32;
        sprite.material.opacity = opacity * humidity * (0.79 + 0.21 * Math.cos(drift * 0.67));
        sprite.material.color.copy(this.mistColor);
      }
    }
  }

  function mapleLeaf() {
    const shape = new THREE.Shape();
    const outline = [
      [0, 0.58], [0.105, 0.31], [0.234, 0.40], [0.208, 0.10], [0.49, 0.21],
      [0.375, 0.01], [0.514, -0.032], [0.211, -0.273], [0.04, -0.255],
      [0.014, -0.529], [-0.037, -0.529], [-0.053, -0.265], [-0.235, -0.273],
      [-0.51, -0.048], [-0.369, 0.004], [-0.49, 0.22], [-0.205, 0.10], [-0.22, 0.40], [-0.106, 0.31]
    ];
    shape.moveTo(...outline[0]);
    for (const v of outline.slice(1)) shape.lineTo(...v);
    shape.closePath();
    return new THREE.ShapeGeometry(shape);
  }

  const snowVertex = `
    attribute float size;
    attribute float seed;
    uniform float pixelScale;
    uniform float time;
    varying float spin;
    varying float sparkle;
    #include <fog_pars_vertex>
    void main() {
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      gl_PointSize = clamp(size * pixelScale, 1.65, 23.0);
      spin = seed * 6.283 + time * (0.22 + 0.83 * seed);
      sparkle = 0.97 + 0.22 * sin(time * 3.0 + seed * 140.0);
      #include <fog_vertex>
    }
  `;
  const snowFragment = `
    varying float spin;
    varying float sparkle;
    uniform float alpha;
    #include <fog_pars_fragment>
    void main() {
      vec2 p = gl_PointCoord * 2.0 - 1.0;
      float r = length(p);
      float angle = atan(p.y, p.x) + spin;
      float rays = pow(0.5 + 0.5 * cos(angle * 6.0), 3.0);
      float shape = 1.0 - smoothstep(0.21 + rays * 0.40, 0.48 + rays * 0.46, r);
      float dust = (1.0 - smoothstep(0.08, 0.67, r)) * 0.65;
      gl_FragColor = vec4(vec3(0.78, 0.92, 1.0) * sparkle, max(shape, dust) * alpha);
      #include <colorspace_fragment>
      #include <fog_fragment>
    }
  `;

  // Particles keep fixed slots for their base position, motion and shape.
  // The slot is reseeded in place on landing or when it falls out of the volume.
  class FallingParticles {
    constructor(count, seed, kind) {
      this.capacity = count;
      this.random = seededRandom(seed);
      this.isLeaf = kind === "leaf";
      this.base = new Float32Array(count * 3);
      this.position = new Float32Array(count * 3);
      this.size = new Float32Array(count);
      this.seed = new Float32Array(count);
      this.speed = new Float32Array(count);
      this.age = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        this.seed[i] = this.random();
        this.size[i] = this.isLeaf ? 0.12 + this.random() * 0.29 : 0.069 + this.random() ** 2 * 0.225;
        this.speed[i] = this.isLeaf ? 1.35 + this.random() * 1.38 : 0.65 + this.random() * 1.18;
        this.recycle(i, true);
      }
    }

    recycle(i, scatter = false) {
      const j = i * 3;
      const angle = this.random() * TAU;
      const radius = Math.sqrt(this.random()) * 15.0;
      this.base[j] = Math.cos(angle) * radius;
      this.base[j + 1] = scatter ? lerp(-9.8, 13.9, this.random()) : 12.9 + this.random() * 3.6;
      this.base[j + 2] = Math.sin(angle) * radius * 0.83;
      this.age[i] = this.random() * 3;
    }

    step(i, delta, islandY) {
      const k = i * 3;
      this.age[i] += delta;
      const age = this.age[i];
      const seed = this.seed[i];
      const a = age * (this.isLeaf ? 1.53 + seed : 1.07 + seed * 0.54) + seed * TAU;
      const drift = this.isLeaf ? 0.40 : 0.20;
      const sway = this.isLeaf ? 0.76 : 0.33;
      const x = this.base[k] + age * drift + sway * Math.sin(a);
      const z = this.base[k + 2] + sway * 0.69 * Math.cos(a * 0.81);
      const oldY = this.base[k + 1];
      const y = oldY - delta * this.speed[i] * (1 + Math.cos(a * 0.76) * (this.isLeaf ? 0.27 : 0.10));
      const lands = oldY > islandY && y <= islandY && x * x / 83 + z * z / 42 < 0.90;
      this.base[k + 1] = y;
      if (lands || y < -10.7 || x > 17.2) {
        this.recycle(i);
        this.position[k] = this.base[k];
        this.position[k + 1] = this.base[k + 1];
        this.position[k + 2] = this.base[k + 2];
      } else {
        this.position[k] = x;
        this.position[k + 1] = y;
        this.position[k + 2] = z;
      }
    }
  }

  class WeatherSystem {
    constructor(parent) {
      this.leafPool = new FallingParticles(388, 477163, "leaf");
      this.snowPool = new FallingParticles(740, 61284, "snow");
      const mapleMaterial = matte("#ffffff", {
        side: THREE.DoubleSide, transparent: true, depthWrite: false, opacity: 0
      });
      this.leaves = new THREE.InstancedMesh(mapleLeaf(), mapleMaterial, this.leafPool.capacity);
      this.leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.leaves.frustumCulled = false;
      this.leaves.renderOrder = 5;
      const palette = ["#dc6541", "#eb8d45", "#f0b34f", "#bb553d", "#d6794a", "#f8cc7d"];
      const picker = seededRandom(5718);
      const color = new THREE.Color();
      for (let i = 0; i < this.leafPool.capacity; i++) {
        this.leaves.setColorAt(i, color.set(palette[Math.floor(picker() * palette.length)]));
      }
      parent.add(this.leaves);
      this.leafTransform = new THREE.Object3D();

      const flakeShape = new THREE.BufferGeometry();
      const locations = new THREE.BufferAttribute(this.snowPool.position, 3);
      locations.setUsage(THREE.DynamicDrawUsage);
      flakeShape.setAttribute("position", locations);
      flakeShape.setAttribute("size", new THREE.BufferAttribute(this.snowPool.size, 1));
      flakeShape.setAttribute("seed", new THREE.BufferAttribute(this.snowPool.seed, 1));
      const flakeMaterial = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
          alpha: { value: 1 }, pixelScale: { value: 36 }, time: { value: 0 }
        }]),
        vertexShader: snowVertex, fragmentShader: snowFragment,
        transparent: true, depthWrite: false, fog: true
      });
      this.snow = new THREE.Points(flakeShape, flakeMaterial);
      this.snow.frustumCulled = false;
      this.snow.renderOrder = 5;
      parent.add(this.snow);
      this.count = 0;
    }

    update(time, delta, weights, islandY, pixelScale) {
      const autumn = weights[2];
      const winter = weights[3];
      const leaves = this.leafPool;
      const snow = this.snowPool;
      const leafCount = Math.round(leaves.capacity * autumn);
      const snowCount = Math.round(snow.capacity * winter);
      this.count = leafCount + snowCount;
      this.leaves.count = leafCount;
      this.leaves.visible = leafCount > 0;
      this.snow.visible = snowCount > 0;
      this.snow.geometry.setDrawRange(0, snowCount);

      if (leafCount > 0) {
        this.leaves.material.opacity = Math.min(0.98, autumn * 1.52);
        const transform = this.leafTransform;
        for (let i = 0; i < leafCount; i++) {
          leaves.step(i, delta, islandY);
          transform.position.fromArray(leaves.position, i * 3);
          const age = leaves.age[i];
          const seed = leaves.seed[i];
          // Pitch and roll of a thin leaf use different angular rates.
          transform.rotation.set(age * (1.42 + seed) + seed * 9,
            Math.sin(age * 1.63 + seed * 8) * 1.67, age * (0.57 + seed) + seed * TAU);
          transform.scale.setScalar(leaves.size[i]);
          transform.updateMatrix();
          this.leaves.setMatrixAt(i, transform.matrix);
        }
        this.leaves.instanceMatrix.needsUpdate = true;
      }

      if (snowCount > 0) {
        for (let i = 0; i < snowCount; i++) snow.step(i, delta, islandY);
        this.snow.geometry.attributes.position.needsUpdate = true;
        const uniforms = this.snow.material.uniforms;
        uniforms.alpha.value = Math.min(0.96, winter * 1.62);
        uniforms.time.value = time % 2048;
        uniforms.pixelScale.value = pixelScale;
      }
    }
  }

  class OrbitCamera {
    constructor(canvas) {
      this.canvas = canvas;
      this.camera = new THREE.OrthographicCamera(-16, 16, 10, -10, 0.1, 120);
      this.home = 0.35;
      this.yaw = this.home;
      this.targetYaw = this.home;
      this.focus = point(0, 0.85, 0);
      this.elevation = 0.46;
      this.pointer = null;
      this.previousX = 0;

      canvas.addEventListener("pointerdown", event => {
        if (this.pointer !== null || event.button !== 0) return;
        this.pointer = event.pointerId;
        this.previousX = event.clientX;
        canvas.setPointerCapture(event.pointerId);
        canvas.classList.add("is-dragging");
      });
      canvas.addEventListener("pointermove", event => {
        if (event.pointerId !== this.pointer) return;
        const sensitivity = TAU / clamp(canvas.clientWidth, 320, 750);
        this.turn((this.previousX - event.clientX) * sensitivity);
        this.previousX = event.clientX;
      });
      const release = event => {
        if (this.pointer !== event.pointerId) return;
        this.pointer = null;
        canvas.classList.remove("is-dragging");
      };
      canvas.addEventListener("pointerup", release);
      canvas.addEventListener("pointercancel", release);
      canvas.addEventListener("lostpointercapture", release);

      canvas.addEventListener("keydown", event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        this.turn(event.key === "ArrowLeft" ? 0.21 : -0.21);
      });
    }

    turn(angle) {
      this.targetYaw += angle;
    }

    reset() {
      this.targetYaw = this.yaw + wrap(this.home - this.yaw + Math.PI, TAU) - Math.PI;
    }

    resize(width, height, compact) {
      const aspect = width / height;
      const tall = aspect < 1.13;
      const composition = compact || tall || width < 760 ? 0.5 : 0.573;
      this.elevation = compact ? 0.495 : 0.46;
      this.focus.y = tall ? 1.22 : 0.85;
      const span = Math.max(compact ? 19.75 : 20.9, 22.0 / (aspect * (composition > 0.5 ? 0.89 : 1)));
      const halfWidth = span * aspect / 2;
      const offset = halfWidth * (1 - composition * 2);
      Object.assign(this.camera, {
        left: -halfWidth + offset, right: halfWidth + offset, top: span / 2, bottom: -span / 2
      });
      this.camera.updateProjectionMatrix();
      return height / span;
    }

    update(delta) {
      this.yaw = lerp(this.yaw, this.targetYaw, 1 - Math.exp(-delta * 14));
      const distance = 33.5;
      const radius = distance * Math.cos(this.elevation);
      this.camera.position.set(radius * Math.sin(this.yaw), this.focus.y + distance * Math.sin(this.elevation),
        radius * Math.cos(this.yaw));
      this.camera.lookAt(this.focus);
      this.camera.updateMatrixWorld();
    }
  }

  class AtlasUI {
    constructor(atlas) {
      this.atlas = atlas;
      this.seasons = [...document.querySelectorAll("[data-season]")];
      this.times = [...document.querySelectorAll("[data-time]")];
      this.autoSeason = document.querySelector("#auto-season");
      this.resetView = document.querySelector("#reset-view");
      this.timeText = document.querySelector("#local-time");
      this.marker = document.querySelector("#clock-marker");
      this.phaseText = document.querySelector("#light-phase");
      this.debug = document.querySelector("#debug");
      this.debug.hidden = new URLSearchParams(location.search).get("debug") !== "1";
      this.labels = [
        ["eye", atlas.island.eye.anchor, -27, -20],
        ["ben", atlas.island.ben.anchor, 31, -15],
        ["bridge", atlas.island.bridge.anchor, 30, -13]
      ].map(([key, anchor, dx, dy]) => {
        const el = document.querySelector(`[data-landmark="${key}"]`);
        const angle = Math.atan2(dy, dx);
        el.style.setProperty("--line-angle", `${angle}rad`);
        el.style.setProperty("--line-length", `${Math.hypot(dx, dy)}px`);
        el.style.setProperty("--label-x", `${dx}px`);
        el.style.setProperty("--label-y", `${dy}px`);
        el.style.setProperty("--label-shift", dx < 0 ? "-100%" : "0");
        return { el, anchor, dx, dy };
      });
      this.projection = point();
      this.lastIndex = -1;
      this.lastMode = "";
      this.lastAuto = null;
      this.uiTime = 1;
      this.statisticsTime = 0;
      this.frames = 0;

      for (const [index, button] of this.seasons.entries()) {
        button.addEventListener("click", () => atlas.season.select(index));
      }
      for (const button of this.times) {
        button.addEventListener("click", () => atlas.dayNight.setMode(button.dataset.time));
      }
      this.autoSeason.addEventListener("click", () => atlas.season.toggleAuto());
      this.resetView.addEventListener("click", () => atlas.orbit.reset());
      document.addEventListener("keydown", event => this.shortcut(event));
    }

    shortcut(event) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const key = event.key.toLowerCase();
      const atlas = this.atlas;
      if (/^[1-4]$/.test(key)) atlas.season.select(Number(key) - 1);
      if (key === "a") atlas.season.toggleAuto();
      if (key === "r") atlas.orbit.reset();
      if (key === "d") atlas.dayNight.setMode("day");
      if (key === "n") atlas.dayNight.setMode("night");
      if (key === "t") atlas.dayNight.setMode("auto");
      if (key === "i") this.debug.hidden = !this.debug.hidden;
    }

    update(delta) {
      const { season, dayNight, width, height, orbit, island, renderer, weather, showLabels } = this.atlas;
      if (season.index !== this.lastIndex || season.auto !== this.lastAuto) {
        for (const [index, button] of this.seasons.entries()) {
          button.setAttribute("aria-pressed", String(index === season.index));
          button.style.setProperty("--progress", "0");
        }
        this.autoSeason.setAttribute("aria-pressed", String(season.auto));
        this.lastAuto = season.auto;
        this.lastIndex = season.index;
      }
      if (dayNight.mode !== this.lastMode) {
        for (const button of this.times) button.setAttribute("aria-pressed", String(button.dataset.time === dayNight.mode));
        this.lastMode = dayNight.mode;
      }

      this.updateLabels(showLabels, orbit, island, width, height);

      this.uiTime += delta;
      if (this.uiTime >= 0.10) {
        this.uiTime = 0;
        const minute = Math.floor(dayNight.phase * 1440);
        const clock = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
        this.timeText.textContent = clock;
        this.timeText.dateTime = clock;
        this.phaseText.textContent = dayNight.phaseName;
        this.marker.style.left = `${(dayNight.phase * 100).toFixed(2)}%`;
        if (season.auto) this.seasons[season.index].style.setProperty("--progress", String(season.seconds / SEASON_SECONDS));
      }

      this.statisticsTime += delta;
      this.frames++;
      if (this.statisticsTime >= 0.55) {
        if (!this.debug.hidden) {
          this.debug.textContent = `${Math.round(this.frames / this.statisticsTime)} FPS · ${weather.count} particles · ${renderer.info.render.calls} draws`;
        }
        this.statisticsTime = 0;
        this.frames = 0;
      }
    }

    updateLabels(showLabels, orbit, island, width, height) {
      const turned = Math.abs(wrap(orbit.yaw - orbit.home + Math.PI, TAU) - Math.PI);
      for (const { el, anchor, dx, dy } of this.labels) {
        if (!showLabels || turned > 0.92) {
          el.style.visibility = "hidden";
          continue;
        }
        this.projection.copy(anchor).add(island.root.position).project(orbit.camera);
        const x = (this.projection.x + 1) * width * 0.5;
        const y = (1 - this.projection.y) * height * 0.5;
        const left = x + dx - (dx < 0 ? 93 : 0);
        const right = x + dx + (dx > 0 ? 112 : 0);
        const inFrame = left > 16 && right < width - 16 && y + dy > 15 && y + dy < height - 18;
        const overIntro = left < width * 0.253 && y < Math.min(360, height * 0.52);
        el.style.visibility = inFrame && !overIntro ? "visible" : "hidden";
        el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
      }
    }
  }

  class Atlas {
    constructor() {
      this.stage = document.querySelector("#stage");
      this.scene = new THREE.Scene();
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.shadowMap.autoUpdate = false;

      const canvas = this.renderer.domElement;
      canvas.tabIndex = 0;
      canvas.setAttribute("aria-label", "3D London island with Big Ben, London Eye and Tower Bridge. Drag or use the arrow keys to orbit.");
      document.querySelector("#world").append(canvas);

      this.season = new SeasonCycle();
      this.dayNight = new DayNightCycle(this.scene);
      this.island = new Island(this.scene, createMaterials());
      this.atmosphere = new Atmosphere(this.scene);
      this.weather = new WeatherSystem(this.scene);
      this.orbit = new OrbitCamera(canvas);
      this.ui = new AtlasUI(this);

      this.elapsed = 0;
      this.previousFrame = null;
      this.lastShadow = -Infinity;
      this.frameRequest = null;
      this.contextLost = false;
      this.frame = this.frame.bind(this);
      this.resize = this.resize.bind(this);
      this.compactQuery = matchMedia("(max-height: 440px)");

      this.resize();
      this.observer = new ResizeObserver(this.resize);
      this.observer.observe(this.stage);
      window.addEventListener("resize", this.resize);
      document.addEventListener("visibilitychange", () => this.updateRunningState());
      canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        this.contextLost = true;
        this.updateRunningState();
        notice.hidden = false;
        notice.textContent = "The graphics context was interrupted. Waiting for it to recover…";
      });
      canvas.addEventListener("webglcontextrestored", () => {
        this.contextLost = false;
        this.lastShadow = -Infinity;
        notice.hidden = true;
        this.updateRunningState();
      });
      this.updateRunningState();
    }

    resize() {
      const width = Math.max(1, this.stage.clientWidth);
      const height = Math.max(1, this.stage.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.7, Math.sqrt(2800000 / (width * height)));
      if (width === this.width && height === this.height && dpr === this.dpr) return;
      this.width = width;
      this.height = height;
      this.dpr = dpr;
      this.showLabels = width > 960 && height > 395 && !this.compactQuery.matches;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(width, height, false);
      this.pixelsPerUnit = this.orbit.resize(width, height, this.compactQuery.matches) * dpr;
      this.dayNight.resizeShadowMap(this.pixelsPerUnit);
      this.lastShadow = -Infinity;
      this.atmosphere.sky.uniforms.aspect.value = width / height;
    }

    updateRunningState() {
      if (document.hidden || this.contextLost) {
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
        this.previousFrame = null;
      } else if (this.frameRequest === null) {
        this.frameRequest = requestAnimationFrame(this.frame);
      }
    }

    frame(now) {
      const delta = this.previousFrame === null ? 0 : (now - this.previousFrame) / 1000;
      this.previousFrame = now;
      // Clock time follows elapsed wall time in the foreground. Limit physics
      // step size so a slow frame doesn't fling particles or skip the ground.
      const step = Math.min(delta, 0.06);
      this.elapsed += step;
      this.season.update(delta);
      const { climate, weights } = this.season;
      this.dayNight.update(delta, climate);
      this.orbit.update(step || 0.016);
      const { phase, daylight, glow } = this.dayNight;
      this.island.update(this.elapsed, phase, climate, weights[3], daylight, glow);
      this.atmosphere.update(this.elapsed, this.dayNight, weights);
      this.weather.update(this.elapsed, step, weights, this.island.root.position.y, this.pixelsPerUnit);
      // The soft contact shadows can update at 24 Hz while movement renders at display rate.
      if (this.elapsed - this.lastShadow >= 1 / 24) {
        this.renderer.shadowMap.needsUpdate = true;
        this.lastShadow = this.elapsed;
      }
      this.renderer.render(this.scene, this.orbit.camera);
      this.ui.update(delta);
      notice.hidden = true;
      this.frameRequest = requestAnimationFrame(this.frame);
    }
  }

  try {
    new Atlas();
  } catch (error) {
    notice.textContent = "The atlas needs WebGL 2. Try a browser with hardware acceleration enabled.";
    console.error(error);
  }
})();
