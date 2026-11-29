(() => {
  "use strict";

  const status = document.getElementById("status");
  try {
    start(window.THREE);
  } catch (error) {
    console.error(error);
    status.textContent = "The diorama could not start. Check that WebGL is enabled.";
  }

  function start(THREE) {
    const TAU = Math.PI * 2;
    const { clamp, lerp, smoothstep } = THREE.MathUtils;
    const get = (id) => document.getElementById(id);
    const root = get("atlas");
    const canvas = get("world");
    const viewport = get("viewport");
    const range = get("cycle");

    function randomSequence(seed) {
      return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
    }

    const choose = (array, random) => array[Math.floor(random() * array.length)];
    const vector = (x, y, z) => new THREE.Vector3(x, y, z);
    const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
    const ball = new THREE.IcosahedronGeometry(1, 0);
    const crown = new THREE.IcosahedronGeometry(1, 1);
    const cloudGeometry = new THREE.IcosahedronGeometry(1, 2);
    const cylinders = new Map();
    const yAxis = vector(0, 1, 0);

    const shades = new THREE.DataTexture(new Uint8Array([
      112, 112, 112, 255, 169, 169, 169, 255, 220, 220, 220, 255, 255, 255, 255, 255
    ]), 4, 1);
    shades.minFilter = shades.magFilter = THREE.NearestFilter;
    shades.generateMipmaps = false;
    shades.needsUpdate = true;

    const materials = {
      ground: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .94, flatShading: true }),
      structure: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .78 }),
      foliage: new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: shades }),
      water: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .29, metalness: .12 }),
      fixture: new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: .48, emissive: 0xff9e49, emissiveIntensity: 0
      }),
      cloud: new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 1, transparent: true, opacity: .81, depthWrite: false
      })
    };

    // Bake each static material layer into one mesh. The entire island can still move as a group.
    class Model {
      constructor() {
        this.layers = new Map();
        this.transform = new THREE.Object3D();
        this.point = vector(0, 0, 0);
        this.normal = vector(0, 0, 0);
        this.normalMatrix = new THREE.Matrix3();
        this.color = new THREE.Color();
      }

      layer(name) {
        if (!this.layers.has(name)) this.layers.set(name, { points: [], normals: [], colors: [] });
        return this.layers.get(name);
      }

      geometry(geometry, at, scale, color, name = "structure", rotation = null) {
        const data = this.layer(name);
        const { position, normal } = geometry.attributes;
        const index = geometry.index;
        const count = index ? index.count : position.count;
        const transform = this.transform;
        transform.position.set(...at);
        transform.scale.set(...scale);
        if (rotation) transform.quaternion.copy(rotation);
        else transform.quaternion.identity();
        transform.updateMatrix();
        this.normalMatrix.getNormalMatrix(transform.matrix);
        this.color.set(color);

        for (let i = 0; i < count; i++) {
          const vertex = index ? index.getX(i) : i;
          this.point.fromBufferAttribute(position, vertex).applyMatrix4(transform.matrix);
          this.normal.fromBufferAttribute(normal, vertex).applyNormalMatrix(this.normalMatrix);
          this.write(data, this.point, this.normal);
        }
      }

      write(data, point, normal) {
        data.points.push(point.x, point.y, point.z);
        data.normals.push(normal.x, normal.y, normal.z);
        data.colors.push(this.color.r, this.color.g, this.color.b);
      }

      triangle(a, b, c, color, name = "ground") {
        const data = this.layer(name);
        this.color.set(color);
        this.normal.copy(b).sub(a).cross(this.point.copy(c).sub(a)).normalize();
        this.write(data, a, this.normal);
        this.write(data, b, this.normal);
        this.write(data, c, this.normal);
      }

      quad(a, b, c, d, color, name) {
        this.triangle(a, b, c, color, name);
        this.triangle(a, c, d, color, name);
      }

      box(x, y, z, w, h, d, color, name, rotation) {
        this.geometry(boxGeometry, [x, y, z], [w, h, d], color, name, rotation);
      }

      tube(x, y, z, upper, lower, height, color, name = "structure", sides = 9) {
        const ratio = upper / lower;
        const key = `${sides}/${ratio.toFixed(4)}`;
        if (!cylinders.has(key)) cylinders.set(key, new THREE.CylinderGeometry(ratio, 1, 1, sides));
        this.geometry(cylinders.get(key), [x, y, z], [lower, height, lower], color, name);
      }

      beam(a, b, width, color, name = "structure", depth = width) {
        const direction = b.clone().sub(a);
        const height = direction.length();
        const rotation = new THREE.Quaternion().setFromUnitVectors(yAxis, direction.normalize());
        this.geometry(boxGeometry, a.clone().lerp(b, .5).toArray(), [width, height, depth], color, name, rotation);
      }

      finish(target) {
        for (const [name, data] of this.layers) {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.Float32BufferAttribute(data.points, 3));
          geometry.setAttribute("normal", new THREE.Float32BufferAttribute(data.normals, 3));
          geometry.setAttribute("color", new THREE.Float32BufferAttribute(data.colors, 3));
          const mesh = new THREE.Mesh(geometry, materials[name]);
          mesh.castShadow = name === "ground" || name === "structure" || name === "foliage";
          mesh.receiveShadow = name !== "cloud";
          target.add(mesh);
        }
      }
    }

    const colors = {
      red: 0xc73927, redLight: 0xe65b3a, darkRed: 0x92362d, cream: 0xf8e7cb,
      blue: 0x284652, slate: 0x3a5258, gold: 0xdd9a4e, window: 0x693b37,
      stone: 0xb9a197, path: 0xe1c49c, trim: 0xf3d8a5
    };

    class Island {
      constructor() {
        this.group = new THREE.Group();
        this.random = randomSequence(93724);
        const model = new Model();
        this.terrain(model);
        this.garden(model);
        model.finish(this.group);
        new TokyoTower().build(this.group);
        new Landmark().build(this.group);
      }

      update(elapsed) {
        this.group.position.y = Math.sin(elapsed * .96) * .145;
      }

      terrain(model) {
        const random = this.random;
        const count = 24;
        const angles = Array.from({ length: count }, (_, i) => TAU * (i + (random() - .5) * .43) / count);
        const silhouette = angles.map(() => .87 + random() * .18);
        const ring = (radius, height, variation, dx = 0, dz = 0) => angles.map((angle, i) => {
          const scale = radius * silhouette[i] * (.94 + random() * .12);
          return vector(dx + 5.48 * Math.cos(angle) * scale,
            height + (random() - .5) * variation, dz + 3.90 * Math.sin(angle) * scale);
        });

        const grass = [0x9da95e, 0x8e9f58, 0xa7ad62, 0x879854, 0xa3ae67, 0x98a762, 0xb5b872];
        const edge = [0x758056, 0x899750, 0x98a054, 0x777b4c, 0xa6a750];
        const upper = [0xc6a98f, 0xbc9686, 0xd2ad92, 0x9e7d75, 0xae8a7a, 0xb79585];
        const middle = [0xa87a76, 0x8f6869, 0xab8077, 0xbd9483, 0x946865, 0xb4887f];
        const seam = [0xbc9580, 0xd8ad8d, 0xc69a82, 0xa7857e];
        const deeper = [0x8a6473, 0x9b727d, 0x795b70, 0xa17578, 0x70576a, 0x926f75];

        const inner = ring(.55, .012, .017);
        const rim = ring(1, -.055, .06);
        const tiers = [
          [rim, edge],
          [ring(1.015, -.31, .19), upper],
          [ring(.91, -.98, .36, -.04, .02), middle],
          [ring(.81, -1.47, .38, .06, -.09), seam],
          [ring(.77, -1.63, .38, .12, -.14), deeper],
          [ring(.57, -2.48, .45, .09, -.24), deeper],
          [ring(.28, -3.13, .40, .26, -.17), deeper]
        ];
        const center = vector(0, .024, 0);
        const point = vector(.56, -3.78, -.35);
        for (let i = 0; i < count; i++) {
          const next = (i + 1) % count;
          model.triangle(center, inner[next], inner[i], choose(grass, random));
          model.quad(inner[i], inner[next], rim[next], rim[i], choose(grass, random), "ground");
          for (let tier = 0; tier < tiers.length - 1; tier++) {
            const [top, palette] = tiers[tier];
            const [bottom] = tiers[tier + 1];
            model.triangle(top[i], top[next], bottom[next], choose(palette, random));
            model.triangle(top[i], bottom[next], bottom[i], choose(palette, random));
          }
          const [lower] = tiers[tiers.length - 1];
          model.triangle(lower[i], lower[next], point, choose(deeper, random));
        }

        for (const [x, y, z, s] of [[-5.0, -2.46, 1.1, .37], [-5.55, -2.81, .8, .15], [4.7, -2.0, -.36, .43],
          [4.95, -2.63, -.1, .18], [2.4, -3.15, 1.5, .26], [-2.27, -3.5, -.35, .25]]) {
          model.geometry(ball, [x, y, z], [s, s * 1.35, s * .85], choose(deeper, random), "ground");
          model.geometry(ball, [x, y + s * .48, z], [s * .92, s * .42, s * .82], choose(seam, random), "ground");
        }

        // Root tips follow the sides of the rock into the thinner strata.
        for (const i of [1, 3, 5, 7, 9, 16, 19, 22]) {
          const r = rim[i];
          const m = tiers[2][0][i];
          const tip = tiers[3][0][i];
          const a = vector(r.x * 1.012, r.y, r.z * 1.012);
          const b = vector(m.x * 1.022, m.y + .13, m.z * 1.022);
          const c = vector(tip.x * 1.023, tip.y + .28, tip.z * 1.023);
          model.beam(a, b, .059, 0x785950);
          model.beam(b, c, .03, 0x926d55);
        }
      }

      path(model, points, width) {
        const route = new THREE.CatmullRomCurve3(points.map(([x, z]) => vector(x, .053, z)));
        const steps = 24;
        const left = [];
        const right = [];
        for (let i = 0; i <= steps; i++) {
          const point = route.getPoint(i / steps);
          const tangent = route.getTangent(i / steps);
          const side = vector(-tangent.z, 0, tangent.x).multiplyScalar(width * (.87 + .15 * Math.sin(i * .72)));
          left.push(point.clone().add(side));
          right.push(point.clone().sub(side));
        }
        for (let i = 0; i < steps; i++) {
          model.quad(left[i], left[i + 1], right[i + 1], right[i], i % 3 ? colors.path : 0xdab88f, "ground");
        }
      }

      garden(model) {
        const random = this.random;
        this.path(model, [[-3.18, 3.03], [-2.75, 1.9], [-1.42, 1.22], [-.36, .72], [.37, .38]], .26);
        this.path(model, [[.16, 1.05], [1.08, 1.35], [2.0, 1.17], [2.83, .15], [2.93, -.76]], .22);
        this.path(model, [[-.86, .34], [-1.81, -.49], [-2.2, -1.24]], .17);

        // A layered pond sits inside the grass with hand-placed ripples and stepping stones.
        const pondX = 1.24;
        const pondZ = 2.29;
        const pondRing = (radius, y) => Array.from({ length: 15 }, (_, i) => {
          const angle = i / 15 * TAU;
          const contour = 1 + .09 * Math.sin(angle * 3.0 + .3) + .06 * Math.cos(angle * 5);
          return vector(pondX + Math.cos(angle) * radius * contour * 1.03, y,
            pondZ + Math.sin(angle) * radius * contour * .60);
        });
        const shore = pondRing(1.20, .03);
        const bank = pondRing(1.04, .071);
        const water = pondRing(.91, .067);
        const waterCenter = vector(pondX - .16, .067, pondZ + .16);
        for (let i = 0; i < shore.length; i++) {
          const next = (i + 1) % shore.length;
          model.quad(bank[i], bank[next], shore[next], shore[i], choose([0xc9ad87, 0xb19776, 0xd6b992], random), "ground");
          model.quad(water[i], water[next], bank[next], bank[i], 0x719386, "ground");
          model.triangle(waterCenter, water[next], water[i], choose([0x559f9d, 0x5ea8a4, 0x62b0a8, 0x4d9297], random), "water");
        }
        for (const [x, z, length] of [[.91, 2.02, .37], [1.23, 2.16, .24], [1.51, 2.62, .31], [1.68, 2.44, .32], [.90, 2.50, .42]]) {
          model.box(x, .072, z, length, .006, .014, 0xa9d5c2, "water");
        }
        for (const [x, z, size] of [[.49, 2.52, .21], [.74, 2.48, .14], [1.54, 1.80, .13], [2.12, 2.38, .23], [2.34, 2.48, .19]]) {
          model.geometry(crown, [x, .085, z], [size, size * .38, size * .67], colors.stone, "ground");
        }

        const maples = [
          [-4.25, .20, 1.08, "coral"], [-4.18, 1.42, .82, "gold"], [-3.54, 2.53, .58, "red"],
          [-3.55, -2.39, .70, "coral"], [-1.55, 2.63, .64, "gold"], [-.80, 3.04, .52, "red"],
          [-1.34, -.80, .56, "red"], [-.79, -2.72, 1.05, "gold"], [.75, -2.78, .77, "red"],
          [2.58, -2.76, .85, "gold"], [4.15, -1.70, 1.02, "coral"], [4.37, .61, .95, "red"],
          [3.65, 1.89, .87, "gold"], [2.53, 2.46, .66, "coral"]
        ];
        for (const [x, z, size, type] of maples) this.maple(model, x, z, size, type);

        const mosses = [0x617653, 0x72864f, 0x879450, 0xa4a45e];
        for (let i = 0; i < 132; i++) {
          const angle = random() * TAU;
          const radius = Math.sqrt(random()) * .91;
          const x = Math.cos(angle) * radius * 5.15;
          const z = Math.sin(angle) * radius * 3.64;
          if (Math.hypot((x - pondX) / 1.32, (z - pondZ) / .76) < 1) continue;
          if (Math.abs(x - .21) < 1.35 && Math.abs(z + .33) < 1.25) continue;
          const size = .026 + random() * (radius > .76 ? .16 : .075);
          const isRock = random() < .29;
          model.geometry(ball, [x, .033, z], [size * 1.45, size * .51, size],
            isRock ? choose([0xa48c78, 0xcdb393, 0xd2bb98], random) : choose(mosses, random), "ground");
        }
        const fallen = [0xbb573a, 0xe38d3b, 0xd16649, 0xf0aa48, 0xa34d4a];
        for (let i = 0; i < 90; i++) {
          const [x, z, size] = choose(maples, random);
          const angle = random() * TAU;
          const reach = random() * size;
          const at = vector(x + reach * Math.cos(angle), .061, z + reach * Math.sin(angle));
          if (Math.hypot((at.x - pondX) / 1.04, (at.z - pondZ) / .65) < 1) continue;
          model.triangle(at, at.clone().add(vector(-.037, 0, .05)),
            at.clone().add(vector(.053, 0, .023)), choose(fallen, random));
        }

        for (const [x, z] of [[-1.99, 1.67], [-3.14, 2.57], [2.36, 1.18], [3.54, .62], [.85, -.98]]) {
          this.lantern(model, x, z);
        }

        for (let i = 0; i < 7; i++) {
          const x = -1.72 + .45 * i;
          const z = 3.25 - .085 * Math.cos(i * .75);
          model.box(x, .19, z, .065, .31, .069, 0x8d5b45);
          model.box(x, .355, z, .09, .039, .09, 0xad6d50);
          if (i > 0) {
            const before = 3.25 - .085 * Math.cos((i - 1) * .75);
            model.beam(vector(x - .45, .22, before), vector(x, .22, z), .042, 0xb77c53);
          }
        }
      }

      maple(model, x, z, scale, type) {
        const random = this.random;
        const palettes = {
          red: [0xb83e36, 0xd45438, 0xe7653a, 0xf07a42, 0xcc4d3e, 0xe98246],
          gold: [0xd27e31, 0xe7a23e, 0xf0b746, 0xf8ca61, 0xeab050, 0xda8740],
          coral: [0xaa454b, 0xc95552, 0xe2705d, 0xe98667, 0xd36052, 0xf0976f]
        };
        const palette = palettes[type];
        const trunk = 0x725044;
        const coords = (dx, y, dz) => vector(x + dx * scale, y * scale, z + dz * scale);
        const fork = coords(.055, .72, .035);
        model.beam(coords(0, .01, 0), fork, .13 * scale, trunk);
        model.beam(fork, coords(-.20, 1.39, .02), .084 * scale, 0x855b48);
        model.beam(fork, coords(.40, 1.23, -.10), .07 * scale, trunk);
        model.beam(fork, coords(.02, 1.26, .38), .061 * scale, trunk);

        const clusters = [
          [-.15, 1.49, -.06, .65], [.31, 1.29, -.12, .49], [.04, 1.35, .35, .46],
          [-.46, 1.24, .07, .40], [.17, 1.73, .06, .45], [-.04, 1.83, -.28, .37],
          [.50, 1.52, .18, .35], [-.40, 1.62, .19, .34], [.11, 1.13, -.37, .34]
        ];
        for (const [dx, y, dz, size] of clusters) {
          const s = size * scale;
          const at = coords(dx, y, dz);
          const twist = new THREE.Quaternion().setFromAxisAngle(yAxis, random() * TAU);
          model.geometry(crown, at.toArray(), [s * 1.08, s * .75, s], choose(palette, random), "foliage", twist);
          model.geometry(ball, [at.x - s * .18, at.y + s * .27, at.z + s * .24],
            [s * .78, s * .56, s * .74], choose(palette, random), "foliage", twist);
        }
      }

      lantern(model, x, z) {
        model.box(x, .081, z, .23, .13, .23, 0x9a8c78);
        model.tube(x, .23, z, .058, .091, .23, 0x8d7f74);
        model.box(x, .355, z, .18, .06, .18, colors.stone);
        model.box(x, .429, z, .13, .11, .13, 0xca8b59, "fixture");
        model.tube(x, .535, z, .045, .155, .13, 0x6c6d62, "structure", 4);
        model.tube(x, .61, z, 0, .04, .067, colors.stone, "structure", 6);
      }
    }

    class TokyoTower {
      build(parent) {
        const group = new THREE.Group();
        group.position.set(.24, 0, -.27);
        group.rotation.y = Math.PI / 18;
        const model = new Model();
        const c = colors;

        model.box(0, .075, 0, 2.54, .14, 2.47, 0xaa9283);
        model.box(0, .17, 0, 2.35, .12, 2.29, 0xe1c6a1);
        model.box(0, .12, 1.25, .94, .10, .36, c.stone);
        model.box(0, .056, 1.43, 1.06, .10, .34, 0xc9ad92);

        const radiusAt = (height) => .094 + 1.035 * Math.pow(1 - height / 5.55, 1.52);
        const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        const cornerAt = (corner, height) => {
          const r = radiusAt(height);
          return vector(corner[0] * r, height, corner[1] * r);
        };
        const heights = [.24, .82, 1.38, 1.88, 2.38, 2.90, 3.37, 3.87, 4.32, 4.73, 5.05];
        const paint = [c.redLight, c.red, c.cream, c.cream, c.redLight, c.red, c.cream, c.cream, c.redLight, c.red];

        for (let j = 0; j < corners.length; j++) {
          const corner = corners[j];
          const next = corners[(j + 1) % corners.length];
          const foot = cornerAt(corner, .24);
          model.box(foot.x, .238, foot.z, .27, .13, .27, 0x8e7e76);
          for (let i = 0; i < heights.length - 1; i++) {
            const low = heights[i], high = heights[i + 1];
            const a = cornerAt(corner, low), b = cornerAt(corner, high);
            const d = cornerAt(next, low), e = cornerAt(next, high);
            const width = lerp(.142, .066, low / 5.05);
            model.beam(a, b, width, paint[i]);
            if (i || j % 2 === 0) model.beam(a, d, width * .58, paint[i]);
            if (i) {
              model.beam(a, e, width * .47, paint[i]);
              model.beam(d, b, width * .47, paint[i]);
            }
            if (i === 0) {
              const hinge = a.clone().lerp(b, .38);
              const other = d.clone().lerp(e, .38);
              const key = b.clone().lerp(e, .5).add(vector(0, .145, 0));
              model.beam(hinge, key, .076, c.red);
              model.beam(other, key, .076, c.red);
            }
          }
        }

        model.box(0, 2.33, 0, .19, 4.16, .19, 0x96382e);
        for (const y of [1.25, 2.73, 3.88, 4.52]) model.box(0, y, 0, .23, .12, .23, c.cream);

        this.deck(model, 2.99, 1.24, .37, 5);
        this.deck(model, 4.45, .61, .24, 3);
        model.tube(0, 5.105, 0, .155, .255, .19, c.cream, "structure", 8);
        model.tube(0, 5.26, 0, .104, .159, .17, c.red, "structure", 8);
        const antenna = [[5.44, .12, .105, .20, c.cream], [5.65, .081, .093, .23, c.redLight],
          [5.90, .053, .075, .28, c.red], [6.13, .041, .049, .19, c.cream], [6.32, .022, .031, .23, c.red]];
        for (const [y, top, bottom, height, color] of antenna) model.tube(0, y, 0, top, bottom, height, color, "structure", 8);
        model.geometry(ball, [0, 6.44, 0], [.045, .063, .045], 0xffae74, "fixture");
        for (const y of [.68, 1.31, 1.82, 2.30, 3.43, 3.81, 4.82, 5.03]) {
          for (const corner of corners) {
            const at = cornerAt(corner, y);
            model.geometry(ball, at.toArray(), [.040, .048, .040], 0xfbb672, "fixture");
          }
        }

        model.finish(group);
        parent.add(group);
      }

      deck(model, y, width, height, panes) {
        const c = colors;
        model.box(0, y, 0, width, height, width, c.red);
        model.box(0, y - height * .47, 0, width * 1.09, .066, width * 1.09, c.cream);
        model.box(0, y + height * .48, 0, width * 1.13, .092, width * 1.13, c.redLight);
        model.box(0, y + height * .67, 0, width * .94, .054, width * .94, c.cream);
        for (let i = 0; i < panes; i++) {
          const at = (i - (panes - 1) / 2) * width / (panes + .15);
          const paneWidth = width / panes * .76;
          for (const side of [-1, 1]) {
            model.box(at, y + .011, side * width * .504, paneWidth, height * .47, .023, 0x47565a, "fixture");
            model.box(side * width * .504, y + .011, at, .023, height * .47, paneWidth, 0x47565a, "fixture");
          }
        }
      }
    }

    class Landmark {
      build(parent) {
        const fuji = new Model();
        this.fuji(fuji);
        fuji.finish(parent);

        const torii = new Model();
        const gate = new THREE.Group();
        gate.position.set(-2.55, 0, 1.80);
        gate.rotation.y = -.18;
        this.torii(torii);
        torii.finish(gate);
        parent.add(gate);

        const pagoda = new Model();
        const shrine = new THREE.Group();
        shrine.position.set(2.88, 0, -.70);
        shrine.rotation.y = -.11;
        this.pagoda(pagoda);
        pagoda.finish(shrine);
        parent.add(shrine);
      }

      fuji(model) {
        const random = randomSequence(9082);
        const count = 16;
        const angles = Array.from({ length: count }, (_, i) => TAU * i / count);
        const place = (i, r, h, dx = 0, dz = 0) => vector(-2.93 + dx + Math.cos(angles[i]) * r * 1.97,
          h, -1.68 + dz + Math.sin(angles[i]) * r * 1.58);
        const foot = angles.map((_, i) => place(i, .94 + random() * .13, .035));
        const slope = angles.map((_, i) => place(i, .62 + random() * .13, .69 + random() * .29, .09, -.04));
        const snow = angles.map((_, i) => {
          const height = 1.69 + random() * .42 + (i % 2 ? .33 : 0);
          return place(i, lerp(.47, .18, (height - 1.69) / 1.02), height, .15, -.10);
        });
        const summit = angles.map((_, i) => place(i, .14 + random() * .035, 2.93 + random() * .095, .22, -.11));
        const crater = angles.map((_, i) => place(i, .080, 2.79 + random() * .03, .22, -.11));
        const rock = [0x68748c, 0x75839b, 0x8d8aa0, 0x9292a8, 0x737b94, 0x9b8ea5];
        const white = [0xfaf0e7, 0xe3e5ed, 0xf3e9e1, 0xdaddeb, 0xe9e4eb, 0xfff3e9];
        for (let i = 0; i < count; i++) {
          const j = (i + 1) % count;
          model.quad(slope[i], slope[j], foot[j], foot[i], choose(rock, random), "ground");
          model.triangle(snow[i], snow[j], slope[j], choose(rock, random));
          model.triangle(snow[i], slope[j], slope[i], choose(rock, random));
          model.quad(summit[i], summit[j], snow[j], snow[i], choose(white, random), "ground");
          model.quad(crater[i], crater[j], summit[j], summit[i], choose(white, random), "ground");
          model.triangle(vector(-2.71, 2.78, -1.79), crater[j], crater[i], 0xa3a3b9);
        }
        for (let i = 0; i < 9; i++) {
          const a = random() * TAU;
          const x = -2.97 + Math.cos(a) * 1.56;
          const z = -1.70 + Math.sin(a) * 1.19;
          const s = .16 + random() * .18;
          model.geometry(ball, [x, .12, z], [s * 1.4, s, s * .9], choose(rock, random), "ground");
        }
      }

      torii(model) {
        const c = colors;
        model.box(0, .059, 0, 1.98, .11, .59, 0xc8aa8c);
        model.box(0, .092, 0, 1.80, .08, .45, 0xe1c49d);
        for (const side of [-1, 1]) {
          const x = side * .67;
          model.tube(x, .15, 0, .151, .177, .17, 0x6e645e);
          model.tube(x, .85, 0, .088, .124, 1.40, c.redLight);
          model.tube(x, .29, 0, .126, .128, .16, c.darkRed);
          model.tube(x, 1.51, 0, .108, .093, .11, c.red);
          model.box(side * .46, 1.14, .085, .097, .15, .058, 0xcb7b46, "fixture");
        }
        model.box(0, 1.207, 0, 1.79, .112, .18, c.red);
        model.box(0, 1.37, .103, .19, .27, .06, c.darkRed);
        model.box(0, 1.37, .138, .102, .17, .016, c.gold);
        for (let i = 0; i < 10; i++) {
          const t1 = i / 10 * 2 - 1;
          const t2 = (i + 1) / 10 * 2 - 1;
          const at = (t, y) => vector(t * 1.08, y + .145 * Math.pow(Math.abs(t), 3), 0);
          model.beam(at(t1, 1.59), at(t2, 1.59), .172, i % 2 ? c.red : c.redLight, "structure", .26);
          model.beam(at(t1 * 1.02, 1.686), at(t2 * 1.02, 1.686), .087, c.blue, "structure", .315);
        }
      }

      pagoda(model) {
        const c = colors;
        model.box(0, .065, 0, 1.89, .12, 1.85, 0xa89584);
        model.box(0, .153, 0, 1.68, .105, 1.65, 0xd8ba98);
        for (let i = 0; i < 3; i++) model.box(0, .044 + .049 * i, 1.0 - .08 * i, .77, .082, .22, 0xc7ad95);

        for (let floor = 0; floor < 5; floor++) {
          const base = .21 + floor * .458;
          const w = 1.23 - floor * .167;
          model.box(0, base + .146, 0, w, .34, w, floor % 2 ? c.redLight : c.red);
          model.box(0, base + .041, 0, w * 1.11, .075, w * 1.11, 0xe5ae77);
          model.box(0, base + .296, 0, w * 1.06, .063, w * 1.06, c.darkRed);
          for (const side of [-1, 1]) {
            for (const offset of [-.35, 0, .35]) {
              model.box(offset * w, base + .172, side * w * .51, w * .171, .154, .022, c.window, "fixture");
              model.box(side * w * .51, base + .172, offset * w, .022, .154, w * .171, c.window, "fixture");
            }
          }
          for (const dx of [-.47, .47]) {
            for (const dz of [-.47, .47]) {
              model.box(dx * w, base + .167, dz * w, .084, .29, .084, c.redLight);
            }
          }
          this.roof(model, base + .34, w * .74, w * .47);
        }
        const finial = 2.67;
        model.tube(0, finial, 0, .061, .113, .15, c.gold, "structure", 8);
        model.tube(0, finial + .21, 0, .017, .034, .44, 0xd7a25e, "structure", 8);
        for (let ring = 0; ring < 5; ring++) {
          const r = .082 - ring * .011;
          model.tube(0, finial + .14 + ring * .058, 0, r * .86, r, .028, c.gold, "structure", 8);
        }
        model.geometry(ball, [0, finial + .46, 0], [.045, .064, .045], 0xebb36a, "structure");
      }

      roof(model, y, outer, inner) {
        const tile = [0x324e5c, 0x3c5862, 0x45606a, 0x36545f];
        const sides = [
          (l, r, height) => vector(r, height, l * r),
          (l, r, height) => vector(-l * r, height, r),
          (l, r, height) => vector(-r, height, -l * r),
          (l, r, height) => vector(l * r, height, -r)
        ];
        for (const point of sides) {
          const subdivisions = 8;
          for (let j = 0; j < subdivisions; j++) {
            const t1 = 2 * j / subdivisions - 1;
            const t2 = 2 * (j + 1) / subdivisions - 1;
            const lift = (t) => outer * .14 * Math.pow(Math.abs(t), 4);
            const a = point(t1, outer, y + lift(t1));
            const b = point(t2, outer, y + lift(t2));
            const m1 = point(t1, lerp(outer, inner, .53), y + outer * .121 + lift(t1) * .57);
            const m2 = point(t2, lerp(outer, inner, .53), y + outer * .121 + lift(t2) * .57);
            const c = point(t2, inner, y + outer * .27);
            const d = point(t1, inner, y + outer * .27);
            model.quad(a, m1, m2, b, tile[j % tile.length], "structure");
            model.quad(m1, d, c, m2, tile[(j + 1) % tile.length], "structure");
            model.beam(a, b, .034, 0x263f4d);
            model.beam(a.clone().add(vector(0, -.036, 0)), b.clone().add(vector(0, -.036, 0)), .023, 0xca8c54);
          }
        }
      }
    }

    class MapleLeafSystem {
      constructor(scene, count) {
        this.random = randomSequence(22039);
        const shape = new THREE.Shape();
        const outline = [[0, -.62], [.05, -.32], [.40, -.38], [.33, -.24], [.62, .02], [.51, .06],
          [.64, .27], [.31, .18], [.34, .39], [.18, .31], [0, .68], [-.18, .31], [-.34, .39],
          [-.31, .18], [-.64, .27], [-.51, .06], [-.62, .02], [-.33, -.24], [-.40, -.38], [-.05, -.32]];
        shape.moveTo(...outline[0]);
        for (let i = 1; i < outline.length; i++) shape.lineTo(...outline[i]);
        shape.closePath();

        const geometry = new THREE.ShapeGeometry(shape);
        this.mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({
          side: THREE.DoubleSide, fog: true
        }), count);
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.transform = new THREE.Object3D();
        this.particles = Array.from({ length: count }, () => ({}));
        this.palette = [0xdf6b42, 0xe18949, 0xd4523f, 0xab474d, 0xe9a35c, 0xfbba67, 0xbf5839];
        const tint = new THREE.Color();
        this.particles.forEach((particle, index) => {
          this.reset(particle, true, index);
          this.mesh.setColorAt(index, tint.setHex(this.palette[index % this.palette.length]));
        });
        scene.add(this.mesh);
        this.update(0);
      }

      reset(particle, initial, index) {
        const random = this.random;
        const foreground = index < 9;
        particle.x = (random() - .5) * (foreground ? 18 : 29);
        particle.y = initial ? -5.7 + random() * 17.3 : 7.9 + random() * 5.4;
        particle.z = foreground ? 4.6 + random() * 3.1 : (random() - .5) * 17.7;
        particle.fall = .63 + random() * .99;
        particle.drift = .12 + random() * .39;
        particle.sway = .20 + random() * .62;
        particle.spin = .63 + random() * 2.05;
        particle.angle = random() * TAU;
        particle.age = 0;
        particle.size = foreground ? .23 + random() * .16 : .081 + random() * .145;
      }

      update(dt) {
        const transform = this.transform;
        // Integrate fall and wind in seconds. A separate sine sway and tumble soften the drift.
        // Leaves leaving the volume are reseeded in their original instance slots.
        for (let index = 0; index < this.particles.length; index++) {
          const leaf = this.particles[index];
          leaf.y -= leaf.fall * dt;
          leaf.x += leaf.drift * dt;
          leaf.age += dt;
          if (leaf.y < -6.0 || leaf.x > 17) this.reset(leaf, false, index);
          const flutter = leaf.age * 1.57 + leaf.angle;
          transform.position.set(leaf.x + leaf.sway * Math.sin(flutter), leaf.y,
            leaf.z + leaf.sway * Math.cos(flutter * .82));
          transform.rotation.set(Math.sin(flutter) * 1.08, leaf.angle + leaf.age * leaf.spin * .53,
            leaf.angle + leaf.age * leaf.spin);
          transform.scale.setScalar(leaf.size);
          transform.updateMatrix();
          this.mesh.setMatrixAt(index, transform.matrix);
        }
        this.mesh.instanceMatrix.needsUpdate = true;
      }

      resize(compact) {
        this.mesh.count = compact ? 94 : this.particles.length;
      }
    }

    class CloudBank {
      constructor(scene) {
        this.group = new THREE.Group();
        scene.add(this.group);
        const random = randomSequence(843);
        const forms = [
          [-7.8, -.86, -4.7, 1.32], [-6.25, -2.37, 1.45, .88], [-3.45, -4.67, 1.2, 1.32],
          [6.20, -.93, -3.6, 1.37], [8.05, -2.81, -.62, 1.50],
          [1.25, -4.54, 3.44, .80], [10.92, .70, -8.5, .78],
          [2.09, -.97, -9.40, 1.17], [-10.5, .6, -10.7, .82], [7.05, -4.6, 5.65, 1.2]
        ];
        const model = new Model();
        for (const [x, y, z, scale] of forms) {
          const lobes = [[-1.02, -.016, .01, .75, .20, .41], [-.54, .10, .023, .65, .32, .49],
            [.02, .22, 0, .65, .48, .51], [.56, .055, .03, .62, .32, .48], [1.05, -.084, .016, .62, .18, .34]];
          for (const [dx, dy, dz, sx, sy, sz] of lobes) {
            const color = choose([0xffecd9, 0xffe9e0, 0xf7d9e1, 0xf9e0d5, 0xfff0e2], random);
            model.geometry(cloudGeometry, [x + dx * scale, y + dy * scale, z + dz * scale],
              [sx * scale, sy * scale, sz * scale], color, "cloud");
          }
        }
        model.finish(this.group);
      }

      update(elapsed) {
        this.group.position.x = .51 * Math.sin(elapsed * .11);
        this.group.position.z = .24 * Math.cos(elapsed * .17);
      }
    }

    class DayNightCycle {
      constructor(scene) {
        this.phase = 0;
        this.speed = 1;
        this.paused = false;
        this.scrubbing = false;
        this.duration = 15;
        this.uiElapsed = 0;
        this.phaseNames = ["Daytime", "Dusk", "Night", "Dawn"];
        this.phaseIcons = ["sun", "horizon", "moon", "horizon"];
        this.shownPhase = -1;
        this.sun = get("sun");
        this.moon = get("moon");
        this.stars = get("stars");

        this.hemisphere = new THREE.HemisphereLight();
        this.key = new THREE.DirectionalLight();
        this.fill = new THREE.DirectionalLight(0xf2adce, .44);
        this.fill.position.set(5, 1.4, -6);
        this.key.castShadow = true;
        this.key.shadow.mapSize.set(1024, 1024);
        const shadow = this.key.shadow.camera;
        Object.assign(shadow, { left: -8.8, right: 8.8, top: 8.8, bottom: -8.8, near: .5, far: 38 });
        shadow.updateProjectionMatrix();
        this.key.shadow.bias = -.0004;
        this.key.shadow.normalBias = .024;
        this.key.target.position.set(0, 1, 0);
        scene.add(this.hemisphere, this.key, this.key.target, this.fill);
        scene.fog = new THREE.Fog(0xf8ddd1, 24, 52);
        this.fog = scene.fog;

        const palette = (top, bottom, horizon, ink, muted, accent, glass, sky, ground, key,
          ambient, strength, fill, fogNear, fogFar) => ({
          colors: [top, bottom, horizon, ink, muted, accent, glass, sky, ground, key].map((hex) => new THREE.Color(hex)),
          ambient, strength, fill, fogNear, fogFar
        });

        const day = palette(0xf0dce9, 0xf6d9cc, 0xffe8d0, 0x372635, 0x70515f, 0xa54139, 0xfff7ee,
          0xffe4d8, 0xa281a0, 0xffe9d2, 2.04, 2.52, .48, 22, 53);
        const dusk = palette(0xcd9abd, 0xf1a891, 0xffc4a1, 0x392234, 0x633a4e, 0x842e36, 0xffdfd3,
          0xf3bbcc, 0x765b91, 0xffa977, 1.58, 2.45, .53, 20, 49);
        const night = palette(0x221e3c, 0x473658, 0x67435f, 0xfff1eb, 0xe4c5de, 0xffaa99, 0x392d50,
          0xbdc3ff, 0x996d9c, 0xc5befd, 1.45, 1.35, .62, 19, 47);
        const dawn = palette(0xb49ac6, 0xeebbc0, 0xffcfb2, 0x412c43, 0x67475d, 0x892f40, 0xffe8e3,
          0xd9c5f3, 0x906e9c, 0xffc0a0, 1.83, 2.18, .55, 21, 52);

        this.stops = [[0, day], [.20, day], [.391, dusk], [.567, night],
          [.714, night], [.867, dawn], [1, day]];
        this.mixed = day.colors.map(() => new THREE.Color());
        const random = randomSequence(7143);
        for (let i = 0; i < 69; i++) {
          const star = document.createElement("i");
          star.className = i % 11 === 0 ? "star is-cross" : "star";
          star.style.left = `${random() * 100}%`;
          star.style.top = `${5 + random() * 76}%`;
          star.style.setProperty("--size", `${i % 11 === 0 ? 3.3 : 1 + random() * 1.5}px`);
          star.style.setProperty("--brightness", .24 + random() * .62);
          this.stars.append(star);
        }
        this.paint();
      }

      update(dt) {
        if (!this.paused && !this.scrubbing) this.phase = (this.phase + dt * this.speed / this.duration) % 1;
        this.uiElapsed += dt;
        if (this.uiElapsed >= 1 / 30) {
          this.uiElapsed = 0;
          this.paint();
        }
      }

      paint() {
        const phase = this.phase;
        let i = 1;
        while (this.stops[i][0] < phase) i++;
        const [from, a] = this.stops[i - 1];
        const [to, b] = this.stops[i];
        // Zero slope at each keyframe keeps sky, illumination, and fog continuous through the loop.
        const blend = smoothstep(phase, from, to);
        this.mixed.forEach((color, index) => color.lerpColors(a.colors[index], b.colors[index], blend));
        const [, bottom, horizon, , , accent, , sky, ground, key] = this.mixed;
        const props = ["--sky-top", "--sky-bottom", "--sky-horizon", "--ink", "--muted", "--accent", "--glass"];
        for (let j = 0; j < props.length; j++) root.style.setProperty(props[j], `#${this.mixed[j].getHexString()}`);
        root.style.setProperty("--phase-color", `#${accent.getHexString()}`);

        this.hemisphere.color.copy(sky);
        this.hemisphere.groundColor.copy(ground);
        this.hemisphere.intensity = lerp(a.ambient, b.ambient, blend);
        this.key.color.copy(key);
        this.key.intensity = lerp(a.strength, b.strength, blend);
        this.fill.intensity = lerp(a.fill, b.fill, blend);
        this.fog.color.copy(bottom).lerp(horizon, .33);
        this.fog.near = lerp(a.fogNear, b.fogNear, blend);
        this.fog.far = lerp(a.fogFar, b.fogFar, blend);

        const solarAngle = TAU * (phase + .14);
        const lunarAngle = TAU * (phase - .398);
        const solarAltitude = Math.sin(solarAngle);
        const lunarAltitude = Math.sin(lunarAngle);
        const nightAmount = smoothstep(phase, .34, .57) * (1 - smoothstep(phase, .716, .89));
        const activeAngle = lerp(solarAngle, lunarAngle + Math.PI * 2, nightAmount);
        this.key.position.set(-5 + 4.8 * Math.cos(activeAngle),
          5.3 + 7.1 * lerp(Math.max(0, solarAltitude), Math.max(0, lunarAltitude), nightAmount), 8.5);

        this.sun.style.left = `${77 + 14 * Math.sin(TAU * (phase + .035))}%`;
        this.sun.style.top = `${57 - solarAltitude * 39}%`;
        this.sun.style.opacity = 1 - nightAmount;
        this.moon.style.left = `${83 + Math.cos(lunarAngle) * 11}%`;
        this.moon.style.top = `${58 - lunarAltitude * 37}%`;
        this.moon.style.opacity = nightAmount;
        this.stars.style.opacity = nightAmount * .91;

        // Fixtures warm up from dusk, then fade fully out before dawn begins.
        const lamps = smoothstep(phase, .227, .359) * (1 - smoothstep(phase, .689, .779));
        materials.fixture.emissiveIntensity = 1.58 * lamps;

        const part = phase < .227 ? 0 : phase < .461 ? 1 : phase < .782 ? 2 : phase < .942 ? 3 : 0;
        if (part !== this.shownPhase) {
          this.shownPhase = part;
          get("phase-name").textContent = this.phaseNames[part];
          get("phase-icon").setAttribute("href", `#icon-${this.phaseIcons[part]}`);
          range.setAttribute("aria-valuetext", this.phaseNames[part]);
        }
        range.value = Math.round(phase * 1000);
        range.style.setProperty("--progress", `${phase * 100}%`);
      }

      seek(phase) {
        this.phase = clamp(phase, 0, 1);
        this.paint();
      }

      togglePause() {
        this.paused = !this.paused;
        const label = this.paused ? "Resume time" : "Pause time";
        get("pause-icon").setAttribute("href", this.paused ? "#icon-play" : "#icon-pause");
        get("pause").setAttribute("aria-label", label);
        get("pause").title = `${label} (Space)`;
      }

      faster() {
        this.speed = this.speed === 4 ? 1 : this.speed * 2;
        get("speed").textContent = `${this.speed}×`;
        get("speed").setAttribute("aria-label", `Cycle speed, ${this.speed} times`);
        get("clock-text").textContent = `${this.duration / this.speed}s loop`;
      }
    }

    class Orbit {
      constructor(camera, target) {
        this.camera = camera;
        this.target = target;
        this.home = .29;
        this.angle = this.home;
        this.goal = this.home;
        this.distance = 23;
        this.elevation = .33;
        this.pointer = null;
        this.x = 0;

        viewport.addEventListener("pointerdown", (event) => {
          if (this.pointer !== null || event.button !== 0) return;
          this.pointer = event.pointerId;
          this.x = event.clientX;
          viewport.setPointerCapture(event.pointerId);
          viewport.classList.add("is-dragging");
        });
        viewport.addEventListener("pointermove", (event) => {
          if (event.pointerId !== this.pointer) return;
          this.goal -= (event.clientX - this.x) * .0085;
          this.x = event.clientX;
        });
        const end = (event) => {
          if (event.pointerId !== this.pointer) return;
          this.pointer = null;
          viewport.classList.remove("is-dragging");
        };
        viewport.addEventListener("pointerup", end);
        viewport.addEventListener("pointercancel", end);
        viewport.addEventListener("lostpointercapture", end);
      }

      update(dt) {
        this.angle += (this.goal - this.angle) * (1 - Math.exp(-dt * 16));
        const radius = this.distance * Math.cos(this.elevation);
        this.camera.position.set(this.target.x + Math.sin(this.angle) * radius,
          this.target.y + this.distance * Math.sin(this.elevation),
          this.target.z + Math.cos(this.angle) * radius);
        this.camera.lookAt(this.target);
      }

      reset() {
        // Pick the nearest equivalent forward angle so resetting never spins multiple turns.
        this.goal = this.home + Math.round((this.angle - this.home) / TAU) * TAU;
      }
    }

    const scene = new THREE.Scene();
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 90);
    const orbit = new Orbit(camera, vector(0, 1.34, 0));
    const island = new Island();
    scene.add(island.group);
    const clouds = new CloudBank(scene);
    const leaves = new MapleLeafSystem(scene, 176);
    const cycle = new DayNightCycle(scene);

    const annotations = [
      { element: get("label-tower"), at: vector(.36, 5.68, -.15), dx: 13, dy: -6 },
      { element: get("label-fuji"), at: vector(-2.76, 2.83, -1.78), dx: -106, dy: -11 },
      { element: get("label-pagoda"), at: vector(2.89, 2.67, -.68), dx: 21, dy: -7 }
    ];
    const projection = vector(0, 0, 0);
    const debug = get("debug");
    const stats = get("stats-toggle");
    let width = 1;
    let height = 1;
    let compact = false;
    let contextLost = false;

    function resize() {
      width = Math.max(1, viewport.clientWidth);
      height = Math.max(1, viewport.clientHeight);
      const aspect = width / height;
      compact = height <= 450 || (width <= 800 && height <= 590);
      const wide = width > 800 && !compact;
      const centerX = wide ? .665 : .5;
      const centerY = compact ? .478 : wide ? .471 : aspect < 1 ? .58 : .49;
      const verticalSpan = Math.max(compact ? 14.34 : 13.18, (wide ? 15.0 : 11.4) / aspect);
      const halfY = verticalSpan / 2;
      const halfX = halfY * aspect;
      const panX = (centerX - .5) * halfX * 2;
      const panY = (centerY - .5) * halfY * 2;

      camera.left = -halfX - panX;
      camera.right = halfX - panX;
      camera.top = halfY + panY;
      camera.bottom = -halfY + panY;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.5 : 1.7));
      renderer.setSize(width, height, false);
      leaves.resize(compact);
    }

    function showAnnotations() {
      if (width <= 800 || compact) return;
      const viewAngle = Math.atan2(Math.sin(orbit.angle - orbit.home), Math.cos(orbit.angle - orbit.home));
      for (const label of annotations) {
        projection.copy(label.at);
        projection.y += island.group.position.y;
        projection.project(camera);
        const x = (projection.x + 1) * width * .5 + label.dx;
        const y = (1 - projection.y) * height * .5 + label.dy;
        const visible = Math.abs(viewAngle) < .55 && x > width * .33 && x < width - 149 && y > 85 && y < height - 90;
        label.element.style.opacity = visible ? "1" : "0";
        label.element.style.transform = `translate3d(${x}px,${y}px,0)`;
      }
    }

    range.addEventListener("pointerdown", () => { cycle.scrubbing = true; });
    window.addEventListener("pointerup", () => { cycle.scrubbing = false; });
    window.addEventListener("pointercancel", () => { cycle.scrubbing = false; });
    window.addEventListener("blur", () => { cycle.scrubbing = false; });
    range.addEventListener("input", () => cycle.seek(Number(range.value) / 1000));
    get("pause").addEventListener("click", () => cycle.togglePause());
    get("speed").addEventListener("click", () => cycle.faster());
    get("reset").addEventListener("click", () => orbit.reset());
    stats.addEventListener("click", toggleDebug);

    function toggleDebug() {
      debug.hidden = !debug.hidden;
      stats.setAttribute("aria-pressed", String(!debug.hidden));
    }

    window.addEventListener("keydown", (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const key = event.key.toLowerCase();
      if (key === "t") cycle.faster();
      if (key === "r") orbit.reset();
      if (key === "d") toggleDebug();
      if (key === " " && !event.target.closest?.("button, input")) {
        event.preventDefault();
        cycle.togglePause();
      }
      if (event.target === viewport && (key === "arrowleft" || key === "arrowright")) {
        event.preventDefault();
        orbit.goal += key === "arrowleft" ? .27 : -.27;
      }
    });

    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      contextLost = true;
      status.textContent = "Restoring the 3D scene…";
      status.hidden = false;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      contextLost = false;
      status.hidden = true;
    });
    new ResizeObserver(resize).observe(viewport);
    resize();

    let last = null;
    let elapsed = 0;
    let sampleTime = 0;
    let sampleFrames = 0;
    document.addEventListener("visibilitychange", () => { last = null; });

    function frame(now) {
      requestAnimationFrame(frame);
      const deltaTime = last === null ? 0 : (now - last) / 1000;
      last = now;
      if (contextLost || document.hidden) return;

      // The clock uses actual active time. Clamp the physics step so a stalled frame cannot jump the leaves.
      const step = Math.min(deltaTime, .05);
      elapsed += step;
      cycle.update(deltaTime);
      island.update(elapsed);
      clouds.update(elapsed);
      leaves.update(step);
      orbit.update(step);
      renderer.render(scene, camera);
      showAnnotations();

      if (!debug.hidden) {
        sampleTime += deltaTime;
        sampleFrames++;
        if (sampleTime > .45 || !debug.textContent) {
          const fps = sampleTime > 0 ? Math.round(sampleFrames / sampleTime) : 0;
          debug.textContent = `${fps} FPS · ${leaves.mesh.count} leaves`;
          sampleTime = 0;
          sampleFrames = 0;
        }
      }
    }

    status.hidden = true;
    requestAnimationFrame(frame);
  }
})();
