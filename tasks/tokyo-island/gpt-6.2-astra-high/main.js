/* Orbit Atlas — Tokyo field study. Coordinates are local to the floating island. */
"use strict";
(() => {
  const T = THREE,
    TAU = Math.PI * 2,
    $ = (s) => document.querySelector(s);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  let seed = 81235;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const range = (a, b) => lerp(a, b, random()),
    pick = (a) => a[Math.floor(random() * a.length)];
  const vec = (p) => new T.Vector3(...p);
  const palette = new Map();
  function color(hex) {
    if (!palette.has(hex)) palette.set(hex, new T.Color(hex));
    return palette.get(hex);
  }
  const dummy = new T.Object3D();
  const prims = new Map();
  function primitive(key, create) {
    if (!prims.has(key)) {
      const g = create();
      prims.set(key, g.index ? g.toNonIndexed() : g);
    }
    return prims.get(key);
  }
  const cube = primitive("cube", () => new T.BoxGeometry(1, 1, 1));
  const stone = primitive("stone", () => new T.IcosahedronGeometry(1, 0));
  const leafy = primitive("leafy", () => new T.DodecahedronGeometry(1, 0));
  function cylinder(top, bottom, sides) {
    return primitive([top, bottom, sides].join(","), () => new T.CylinderGeometry(top, bottom, 1, sides));
  }

  // Bake the rigid terrain and hundreds of architectural pieces into a few vertex-colored draws.
  class Batch {
    constructor() {
      this.positions = [];
      this.colors = [];
    }
    tri(a, b, c, hex, shade = 1) {
      this.positions.push(...a, ...b, ...c);
      const col = color(hex);
      for (let i = 0; i < 3; i++) this.colors.push(col.r * shade, col.g * shade, col.b * shade);
    }
    quad(a, b, c, d, hex) {
      this.tri(a, b, c, hex);
      this.tri(a, c, d, hex);
    }
    shape(g, pos, size, hex, rotation = [0, 0, 0], variation = 0, quaternion = null) {
      dummy.position.set(...pos);
      dummy.scale.set(...size);
      if (quaternion) dummy.quaternion.copy(quaternion);
      else dummy.rotation.set(...rotation);
      dummy.updateMatrix();
      const attrs = g.attributes.position,
        v = new T.Vector3(),
        col = color(hex);
      let shade = 1;
      for (let i = 0; i < attrs.count; i++) {
        if (i % 3 === 0 && variation) shade = 1 + range(-variation, variation);
        v.fromBufferAttribute(attrs, i).applyMatrix4(dummy.matrix);
        this.positions.push(v.x, v.y, v.z);
        this.colors.push(col.r * shade, col.g * shade, col.b * shade);
      }
    }
    box(p, s, c, rot = [0, 0, 0]) {
      this.shape(cube, p, s, c, rot);
    }
    cyl(p, top, bottom, h, sides, c, rot = [0, 0, 0]) {
      this.shape(cylinder(top, bottom, sides), p, [1, h, 1], c, rot);
    }
    rod(a, b, r, c, n = 6, r2 = r) {
      const d = vec(b).sub(vec(a)),
        len = d.length();
      const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize());
      this.shape(
        cylinder(r2, r, n),
        a.map((x, i) => (x + b[i]) * 0.5),
        [1, len, 1],
        c,
        [0, 0, 0],
        0,
        q,
      );
    }
    rock(p, s, c) {
      this.shape(stone, p, s, c, [range(-0.25, 0.25), range(0, 6), range(-0.25, 0.25)], 0.055);
    }
    mesh(material) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(this.positions, 3));
      g.setAttribute("color", new T.Float32BufferAttribute(this.colors, 3));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return new T.Mesh(g, material);
    }
  }
  const solidMat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    flatShading: true,
    side: T.DoubleSide,
  });
  const unlitMat = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
  const glowMat = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
  const ground = new Batch(),
    lamps = new Batch(),
    water = new Batch();
  const model = new T.Group();
  function oval(x, z, rx, rz, col, y = 0.037) {
    ground.shape(cylinder(1, 1, 12), [x, y, z], [rx, 0.012, rz], col);
  }

  class Island {
    constructor() {
      this.n = 26;
      this.rim = [];
      for (let i = 0; i < this.n; i++) {
        const a = (i / this.n) * TAU,
          r = range(0.94, 1.045);
        this.rim.push([Math.cos(a) * 5.95 * r, 0, Math.sin(a) * 3.42 * r]);
      }
      this.terrain();
      this.stream();
    }
    terrain() {
      const n = this.n;
      const ring = (scale, height, jitter, yJitter) =>
        this.rim.map(([x, y, z]) => [
          x * scale + range(-jitter, jitter),
          height + range(-yJitter, yJitter),
          z * scale + range(-jitter, jitter),
        ]);
      const inner = ring(0.66, 0.009, 0.16, 0),
        rim = this.rim,
        lip = ring(0.994, -0.17, 0.024, 0.035),
        soil = ring(0.982, -0.38, 0.07, 0.065);
      const upper = ring(0.94, -0.85, 0.22, 0.26),
        mid = ring(0.77, -1.68, 0.34, 0.39),
        lower = ring(0.45, -2.51, 0.36, 0.44),
        end = ring(0.13, -2.86, 0.16, 0.2);
      const strata = [
        [rim, lip, ["#adb86a", "#99ab64", "#b8bd76", "#a7b364"]],
        [lip, soil, ["#968567", "#ac9273", "#857858", "#9c8569"]],
        [soil, upper, ["#6b7080", "#878390", "#8d8690", "#5f6373", "#7b777a"]],
        [upper, mid, ["#65657a", "#545c73", "#777185", "#817687", "#656b80", "#545a70"]],
        [mid, lower, ["#525a72", "#60657c", "#6d657b", "#49516b", "#5d6075"]],
        [lower, end, ["#4d536d", "#565c75", "#5e596e", "#535970"]],
      ];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        ground.tri([0, 0.01, 0], inner[j], inner[i], pick(["#99ae71", "#a2b678", "#a6b87b"]));
        ground.tri(inner[i], rim[j], rim[i], pick(["#a6b96d", "#aebe74", "#96ae69", "#a1b36b"]));
        ground.tri(inner[i], inner[j], rim[j], pick(["#9db06a", "#a7b673", "#a9b975"]));
        for (const [a, b, colors] of strata) {
          ground.tri(a[i], a[j], b[i], pick(colors));
          ground.tri(a[j], b[j], b[i], pick(colors));
        }
        ground.tri(end[i], end[j], [0.15, -3.15, -0.1], "#44495f");
      }
      // Detached fragments echo the facets and taper of the main basalt mass.
      for (const [x, y, z, s] of [
        [-6.18, -1.05, 0.4, 0.37],
        [5.9, -0.95, 1.9, 0.35],
        [4.5, -2.27, 2.4, 0.24],
        [-3.65, -2.8, 1.1, 0.23],
        [2.5, -2.78, 1.4, 0.32],
        [-0.85, -3.1, -0.4, 0.17],
        [6.05, -1.8, 1.7, 0.11],
        [-6.55, -1.52, 0.3, 0.13],
      ]) {
        ground.rock([x, y, z], [s, s * 1.34, s * 0.9], "#798099");
      }
    }
    stream() {
      const path = [
        [-2.9, -1.85, 0.21],
        [-2.6, -1.32, 0.29],
        [-2.18, -0.65, 0.32],
        [-2.52, 0.02, 0.33],
        [-2.47, 0.56, 0.4],
        [-1.95, 1.28, 0.38],
        [-1.55, 1.84, 0.42],
        [-1.66, 2.55, 0.47],
        [-1.66, 3.19, 0.43],
      ];
      for (let i = 1; i < path.length; i++) {
        const [x0, z0, w0] = path[i - 1],
          [x, z, w] = path[i];
        const row = ([a, b, w]) => [
          [a - w, 0.036, b],
          [a + 0.08 * w, 0.039, b],
          [a + w, 0.036, b],
        ];
        const a = row(path[i - 1]),
          b = row(path[i]);
        water.quad(a[0], b[0], b[1], a[1], "#57b7b5");
        water.quad(a[1], b[1], b[2], a[2], "#79d1c3");
        for (let k = 0; k < 2; k++) {
          let f = range(0.15, 0.88);
          water.box(
            [lerp(x0, x, f) + range(-w * 0.5, w * 0.5), 0.045, lerp(z0, z, f)],
            [range(0.08, 0.24), 0.008, 0.018],
            "#c4f1da",
          );
        }
      }
      for (let i = 0; i < 9; i++) {
        const x = -2.09 + i * 0.095;
        const top = [x, 0.034, 3.16],
          bend = [x + 0.015, -0.16, 3.34],
          low = [x + 0.04, -1.8 - range(0.2, 0.95), 3.48];
        const w = 0.097,
          shift = (p) => [p[0] + w, p[1], p[2]];
        if (i % 3 === 0) water.rock([x + 0.04, low[1] - 0.18, 3.48], [0.025, 0.095, 0.025], "#b9e7ed");
        const hue = pick(["#78cfda", "#a9e9e4", "#70bfcf", "#8bd7dc"]);
        water.quad(top, shift(top), shift(bend), bend, hue);
        water.quad(bend, shift(bend), shift(low), low, hue);
      }
      for (const p of [
        [-2.15, 0.09, 1.9],
        [-1.08, 0.07, 2.24],
        [-2.3, 0.08, 2.42],
        [-2.86, 0.09, 0.53],
      ])
        ground.rock(p, [0.2, 0.14, 0.13], "#89948a");
    }
  }

  class TokyoTower {
    constructor(x, z) {
      this.x = x;
      this.z = z;
      this.build();
    }
    build() {
      const x = this.x,
        z = this.z,
        red = "#e85b37",
        bright = "#fc7543",
        white = "#f3e1c6",
        deep = "#ae4333",
        deck = "#3a4953";
      const section = (y, w) =>
        [
          [-w, y, -w],
          [w, y, -w],
          [w, y, w],
          [-w, y, w],
        ].map((p) => [p[0] + x, p[1], p[2] + z]);
      oval(x, z, 1.8, 1.46, "#899463");
      const levels = [
        [0.13, 1.08],
        [0.82, 0.85],
        [1.48, 0.58],
        [2.21, 0.4],
        [2.48, 0.34],
        [2.94, 0.29],
        [3.42, 0.23],
        [3.87, 0.175],
        [4.36, 0.12],
        [4.73, 0.085],
      ];
      for (const p of section(0.09, 1.08)) ground.box(p, [0.35, 0.18, 0.35], "#b8ac94");
      for (let l = 1; l < levels.length; l++) {
        const [y, w] = levels[l],
          [ly, lw] = levels[l - 1],
          base = section(ly, lw),
          top = section(y, w);
        const c = l === 5 || l === 8 ? white : red;
        for (let k = 0; k < 4; k++) {
          const n = (k + 1) % 4;
          ground.rod(base[k], top[k], l < 4 ? 0.074 : 0.041, c, 5);
          ground.rod(top[k], top[n], l < 4 ? 0.046 : 0.028, c, 5);
          if (l > 1) {
            ground.rod(base[k], top[n], l < 4 ? 0.038 : 0.023, c, 4);
            ground.rod(base[n], top[k], l < 4 ? 0.038 : 0.023, c, 4);
          } else {
            const m = base[k].map((v, j) => (v + base[n][j]) * 0.5);
            m[1] = 1.15;
            ground.rod(base[k], m, 0.049, bright);
            ground.rod(m, base[n], 0.049, bright);
          }
        }
      }
      function platform(y, w, h) {
        ground.box([x, y, z], [w, h, w], deep);
        ground.box([x, y + h * 0.08, z], [w * 1.07, h * 0.64, w * 1.07], deck);
        const count = w > 0.8 ? 6 : 4;
        for (let k = 0; k < count; k++) {
          const offset = ((k + 0.5) * w) / count - w * 0.5;
          for (const side of [-1, 1]) {
            lamps.box(
              [x + offset, y + 0.012, z + side * w * 0.541],
              [(w / count) * 0.68, h * 0.38, 0.014],
              "#ffcb70",
            );
            lamps.box(
              [x + side * w * 0.541, y + 0.012, z + offset],
              [0.014, h * 0.38, (w / count) * 0.68],
              "#ffcb70",
            );
          }
        }
        ground.box([x, y + h * 0.5, z], [w * 1.13, 0.07, w * 1.13], white);
        ground.box([x, y - h * 0.5, z], [w * 1.12, 0.075, w * 1.12], bright);
      }
      platform(2.32, 1.29, 0.31);
      platform(4.58, 0.55, 0.25);
      ground.cyl([x, 4.94, z], 0.064, 0.15, 0.53, 8, red);
      for (let i = 0; i < 5; i++)
        ground.cyl(
          [x, 5.28 + i * 0.187, z],
          0.056 - i * 0.009,
          0.075 - i * 0.009,
          0.194,
          8,
          i % 2 ? red : white,
        );
      ground.rod([x, 6.11, z], [x, 6.36, z], 0.016, red);
      lamps.rock([x, 6.36, z], [0.043, 0.046, 0.043], "#ff9164");
    }
  }

  class Landmark {
    static fuji(x, z) {
      const n = 12,
        base = [],
        middle = [],
        snow = [],
        crater = [],
        top = [];
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.12) * TAU) / n,
          dx = Math.cos(a),
          dz = Math.sin(a),
          r = range(0.93, 1.08),
          peak = 2.73;
        base.push([x + dx * 2.04 * r, 0.018, z + dz * 1.45 * r]);
        middle.push([x + 0.08 + dx * 1.2 * r, 1.03 + range(-0.19, 0.12), z + dz * 0.94 * r]);
        const snowEdge = i % 3 === 0 ? range(1.42, 1.59) : range(1.83, 2.09);
        const snowRadius = lerp(1.18, 0.32, (snowEdge - 1.03) / 1.7);
        snow.push([x + 0.16 + dx * snowRadius * r, snowEdge, z + dz * snowRadius * 0.79 * r]);
        crater.push([x + 0.21 + dx * 0.325, peak + range(-0.045, 0.055), z + dz * 0.285]);
        top.push([x + 0.21 + dx * 0.177, peak - 0.095, z + dz * 0.155]);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n,
          blue = pick(["#7192ac", "#829aaf", "#788ba5", "#899bb0", "#647b99"]);
        ground.tri(base[i], base[j], middle[i], blue);
        ground.tri(base[j], middle[j], middle[i], blue);
        ground.tri(middle[i], middle[j], snow[j], blue);
        ground.tri(middle[i], snow[j], snow[i], blue);
        const ice = pick(["#f4f1e4", "#d6e5e8", "#eff0e9", "#e0e8ea"]);
        ground.quad(snow[i], snow[j], crater[j], crater[i], ice);
        ground.quad(crater[i], crater[j], top[j], top[i], "#d6e0e4");
        ground.tri(top[i], top[j], [x + 0.21, 2.51, z], "#8495a3");
      }
    }
    static torii(x, z, s) {
      const p = (a, b, c) => [x + a * s, b * s, z + c * s],
        beam = (a, b, r, c) => ground.rod(p(...a), p(...b), r * s, c, 10);
      oval(x, z, 1.34 * s, 0.57 * s, "#87955d");
      for (const side of [-1, 1]) {
        beam([side * 0.86, 0, 0], [side * 0.8, 2.05, 0], 0.12, "#e46748");
        beam([side * 0.86, 0.04, 0], [side * 0.846, 0.34, 0], 0.145, "#34434a");
      }
      ground.box(p(0, 1.46, 0), [2.15 * s, 0.15 * s, 0.18 * s], "#e16a45");
      ground.box(p(0, 1.72, 0), [0.14 * s, 0.43 * s, 0.17 * s], "#c75236");
      ground.box(p(0, 1.97, 0), [2.65 * s, 0.18 * s, 0.27 * s], "#f2764b");
      for (let i = -2; i <= 2; i++) {
        ground.box(p(i * 0.56, 2.107 + 0.028 * i * i, 0), [0.59 * s, 0.13 * s, 0.39 * s], "#303d46", [
          0,
          0,
          0.085 * i,
        ]);
      }
      ground.box(p(0, 1.73, 0.13), [0.23 * s, 0.33 * s, 0.07 * s], "#d7ac5c");
      ground.box(p(0, 1.73, 0.17), [0.164 * s, 0.26 * s, 0.015 * s], "#344651");
      for (const side of [-1, 1]) {
        const ax = side * 1.1;
        beam([ax, 1.85, 0], [ax, 1.65, 0], 0.018, "#544944");
        lamps.shape(leafy, p(ax, 1.52, 0), [0.105 * s, 0.145 * s, 0.105 * s], "#ffd68c");
        ground.box(p(ax, 1.38, 0), [0.11 * s, 0.035 * s, 0.11 * s], "#6a5945");
      }
    }
    static shrine(x, z, s) {
      function box(a, b, c, w, h, d, col) {
        ground.box([x + a * s, b * s, z + c * s], [w * s, h * s, d * s], col);
      }
      box(0, 0.1, 0, 1.76, 0.2, 1.32, "#9e9c96");
      box(0, 0.26, 0, 1.64, 0.13, 1.25, "#aa6542");
      box(0, 0.65, 0, 1.32, 0.71, 0.98, "#edd4ad");
      for (const side of [-1, 1]) {
        box(side * 0.68, 0.66, 0.52, 0.11, 0.9, 0.12, "#a94830");
        box(side * 0.68, 0.66, -0.52, 0.11, 0.9, 0.12, "#ae4e32");
      }
      box(0, 0.58, 0.51, 0.5, 0.6, 0.04, "#503c36");
      for (const side of [-1, 1]) {
        lamps.box([x + side * 0.46 * s, 0.7 * s, z + 0.516 * s], [0.2 * s, 0.3 * s, 0.04 * s], "#ffd993");
      }
      for (let i = 0; i < 4; i++)
        box(0, 1.08 + i * 0.11, 0, 1.99 - i * 0.3, 0.14, 1.53 - i * 0.23, i === 0 ? "#364c54" : "#4e6061");
      box(0, 1.53, 0, 0.99, 0.105, 0.21, "#34454e");
      for (const side of [-1, 1])
        ground.box([x + side * 0.93 * s, 1.13 * s, z], [0.32 * s, 0.12 * s, 1.5 * s], "#364b53", [
          0,
          0,
          side * 0.24,
        ]);
    }
  }
  function maple(x, z, s, colors) {
    const h = 1.08 * s;
    oval(x, z, 0.68 * s, 0.38 * s, "#82915d");
    ground.rod([x, 0, z], [x - 0.04 * s, h, z], 0.095 * s, "#715340", 6, 0.063 * s);
    const clusters = [
      [-0.35, 0.96, 0.02, 0.53],
      [0.34, 1.08, -0.02, 0.49],
      [0, 1.37, 0.02, 0.63],
      [-0.04, 1.11, 0.26, 0.46],
    ];
    const spin = range(-1.6, 1.6);
    for (const [a, b, c, r] of clusters) {
      const dx = (a * Math.cos(spin) - c * Math.sin(spin)) * s,
        dz = (a * Math.sin(spin) + c * Math.cos(spin)) * s;
      ground.rod([x, 0.49 * s, z], [x + dx, b * s, z + dz], 0.048 * s, "#77513a", 5, 0.029 * s);
      ground.shape(
        leafy,
        [x + dx, b * s, z + dz],
        [r * s, r * 0.86 * s, r * 0.92 * s],
        pick(colors),
        [range(-0.2, 0.25), range(0, TAU), range(-0.25, 0.2)],
        0.045,
      );
    }
  }
  function pine(x, z, s) {
    ground.rod([x, 0, z], [x, s * 0.85, z], s * 0.058, "#7b6951", 5);
    oval(x, z, s * 0.42, s * 0.27, "#919f68");
    for (let i = 0; i < 3; i++)
      ground.cyl(
        [x, (0.55 + i * 0.28) * s, z],
        0,
        (0.42 - i * 0.082) * s,
        (0.72 - i * 0.084) * s,
        7,
        ["#426f68", "#598775", "#74a280"][i],
      );
  }
  function lantern(x, z, s) {
    ground.cyl([x, 0.1 * s, z], 0.22 * s, 0.27 * s, 0.2 * s, 6, "#8c8b7c");
    ground.cyl([x, 0.34 * s, z], 0.095 * s, 0.13 * s, 0.37 * s, 6, "#8a9189");
    ground.box([x, 0.53 * s, z], [0.37 * s, 0.09 * s, 0.37 * s], "#66766f");
    lamps.box([x, 0.69 * s, z], [0.25 * s, 0.26 * s, 0.25 * s], "#ffe0a2");
    for (let a of [-1, 1])
      for (let b of [-1, 1])
        ground.box([x + a * 0.14 * s, 0.69 * s, z + b * 0.14 * s], [0.05 * s, 0.29 * s, 0.05 * s], "#687771");
    ground.cyl([x, 0.91 * s, z], 0.1 * s, 0.32 * s, 0.2 * s, 4, "#72827e", [0, Math.PI * 0.25, 0]);
    ground.rock([x, 1.05 * s, z], [0.105 * s, 0.12 * s, 0.105 * s], "#87938b");
  }
  function landscape() {
    new Island();
    Landmark.fuji(-2.92, -1.44);
    new TokyoTower(0.4, -0.56);
    Landmark.torii(3.48, 0.96, 0.94);
    Landmark.shrine(-3.49, 1.2, 0.81);
    const reds = ["#cc5341", "#e76543", "#d9563f", "#e87847"],
      gold = ["#e8a140", "#efb249", "#e9a341", "#f4bc56"],
      orange = ["#df713a", "#ed8b43", "#f19a48", "#de793c"];
    [
      [-4.64, -0.54, 0.93, orange],
      [-5.08, 0.34, 0.8, gold],
      [-4.38, 1.22, 0.72, reds],
      [-3.65, 2.23, 0.63, gold],
      [-2.83, 2.3, 0.62, reds],
      [-1.55, -2.16, 0.84, orange],
      [-0.77, -2.58, 0.82, gold],
      [0.36, -2.66, 0.73, reds],
      [1.58, -2.53, 1.08, orange],
      [2.45, -2.2, 1.02, reds],
      [3.48, -1.77, 1.0, gold],
      [4.42, -0.96, 1.16, orange],
      [5.1, -0.04, 0.82, reds],
      [4.82, 1.03, 0.67, gold],
      [3.72, 2.21, 0.64, reds],
      [2.09, 2.53, 0.75, orange],
      [0.58, 2.67, 0.68, gold],
      [-0.54, 1.63, 0.67, reds],
      [-3.42, -0.12, 0.53, gold],
      [-1.19, -0.45, 0.55, orange],
    ].forEach((p) => maple(...p));
    [
      [-4.62, -1.34, 1.04],
      [-4.42, -1.67, 0.83],
      [-1.59, -1.35, 0.71],
      [-3.86, -0.38, 0.76],
      [-3.44, -0.43, 0.55],
      [2.04, -1.7, 0.73],
      [4.1, -1.89, 0.63],
    ].forEach((p) => pine(...p));
    // A footbridge spans the stream and meets the stepping-stone trail.
    for (let i = 0; i < 10; i++) {
      const x = -2.59 + (i - 4.5) * 0.14,
        y = 0.17 + 0.13 * Math.sin((Math.PI * (i + 0.5)) / 10);
      ground.box([x, y, 0.36], [0.137, 0.08, 0.54], "#b97e4e");
      if (i % 3 === 0)
        for (const side of [-1, 1])
          ground.box([x, y + 0.16, 0.36 + side * 0.245], [0.058, 0.38, 0.058], "#b55135");
      if (i < 9)
        for (const side of [-1, 1])
          ground.rod(
            [x, y + 0.31, 0.36 + side * 0.245],
            [x + 0.14, 0.48 + 0.13 * Math.sin((Math.PI * (i + 1.5)) / 10), 0.36 + side * 0.245],
            0.025,
            "#d6663b",
            4,
          );
    }
    const trail = [
      [-1.85, 0.36],
      [-0.95, 0.66],
      [0.1, 0.94],
      [1.08, 1.26],
      [1.88, 1.57],
      [2.64, 1.59],
      [3.47, 1.42],
      [3.52, 0.67],
      [3.53, -0.12],
    ];
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1],
        b = trail[i];
      for (let k = 0; k < 3; k++) {
        const f = k / 3,
          x = lerp(a[0], b[0], f),
          z = lerp(a[1], b[1], f);
        ground.shape(
          cylinder(1, 1, 6),
          [x, 0.06, z],
          [0.13, 0.055, 0.235],
          pick(["#d7c5a3", "#cdbfa7", "#d9c9a8"]),
          [0, range(-0.4, 0.4) - Math.atan2(b[1] - a[1], b[0] - a[0]), 0],
        );
      }
    }
    [
      [1.64, 1.06, 0.67],
      [2.75, 1.98, 0.65],
      [-2.94, 1.66, 0.55],
      [-1.66, 0.8, 0.62],
      [3.09, -0.12, 0.6],
    ].forEach((p) => lantern(...p));
    // Tufts, talus and fallen leaves break up the open grass between landmarks.
    for (let i = 0; i < 140; i++) {
      const a = range(0, TAU),
        r = Math.sqrt(random()),
        x = 5.66 * r * Math.cos(a),
        z = 3.18 * r * Math.sin(a);
      if ((x < -0.9 && x > -3.1) || (x > -0.3 && x < 1.5 && z < 0.65)) continue;
      if (i % 5 === 0) {
        const s = range(0.095, 0.25);
        ground.rock([x, s * 0.25, z], [s, s * 0.7, s * 0.83], pick(["#969b88", "#9ba492", "#879380"]));
      } else if (i % 3 === 0)
        for (let k = 0; k < 3; k++)
          ground.tri(
            [x + 0.04 * k, 0.028, z],
            [x + 0.04 * k + 0.035, 0.028, z + 0.022],
            [x + range(-0.05, 0.09), range(0.09, 0.16), z + 0.035],
            "#839850",
          );
      else
        ground.shape(
          cylinder(1, 1, 5),
          [x, 0.044, z],
          [range(0.035, 0.065), 0.008, 0.033],
          pick(["#cb8144", "#e3aa52", "#bb7550"]),
        );
    }
    model.add(ground.mesh(solidMat), water.mesh(unlitMat), lamps.mesh(glowMat));
    for (const batch of [ground, water, lamps]) {
      batch.positions.length = 0;
      batch.colors.length = 0;
    }
  }

  // A faceted seven-lobed maple silhouette, folded along its central vein.
  function mapleGeometry() {
    const outline = [
      [0, -0.48],
      [-0.36, -0.58],
      [-0.27, -0.41],
      [-0.69, -0.29],
      [-0.49, -0.21],
      [-0.93, 0.1],
      [-0.65, 0.12],
      [-0.71, 0.41],
      [-0.3, 0.13],
      [-0.43, 0.76],
      [-0.2, 0.58],
      [0, 1],
      [0.2, 0.58],
      [0.43, 0.76],
      [0.3, 0.13],
      [0.71, 0.41],
      [0.65, 0.12],
      [0.93, 0.1],
      [0.49, -0.21],
      [0.69, -0.29],
      [0.27, -0.41],
      [0.36, -0.58],
      [0.055, -0.48],
      [0.1, -0.94],
      [0.045, -0.96],
    ];
    const p = [],
      c = [];
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i],
        b = outline[(i + 1) % outline.length],
        shade = a[0] > 0 ? 0.9 : 1;
      p.push(0, -0.32, 0.15, a[0], a[1], 0, b[0], b[1], 0);
      for (let k = 0; k < 3; k++) c.push(shade, shade, shade);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(c, 3));
    g.computeVertexNormals();
    return g;
  }
  class MapleLeafSystem {
    constructor(scene) {
      this.count = 100;
      this.particles = [];
      this.mesh = new T.InstancedMesh(
        mapleGeometry(),
        new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }),
        this.count,
      );
      this.mesh.frustumCulled = false;
      this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      for (let i = 0; i < this.count; i++) {
        const p = {
          x: range(-9, 9),
          z: range(-5.4, 5.4),
          y: 0,
          phase: range(0, TAU),
          speed: range(0.4, 0.88),
          spin: range(-1.8, 1.8),
          size: range(0.042, 0.115),
          angle: range(-1.2, 1.2),
        };
        p.y = range(-4.6, 6.2);
        // Larger isolated leaves lend depth to the nearer part of the orbit.
        if (i % 8 === 0) {
          p.size = range(0.14, 0.21);
          p.z = range(3.8, 5.8);
        }
        this.particles.push(p);
        this.mesh.setColorAt(i, color(pick(["#cf6846", "#e78a4e", "#d8a45d", "#b34e3d", "#e17e50"])));
      }
      scene.add(this.mesh);
    }
    update(dt, t) {
      // Integrate descent in seconds. Recycle the same instance above the view after each fall.
      for (let i = 0; i < this.count; i++) {
        const p = this.particles[i];
        p.y -= p.speed * dt;
        p.x += dt * 0.16;
        if (p.y < -4.8) {
          p.y = 6.3;
          p.x = range(-9, 8);
          p.z = range(-5, 5);
        }
        const wave = t * 0.68 + p.phase;
        dummy.position.set(
          p.x + 0.6 * Math.sin(wave),
          p.y + 0.09 * Math.cos(wave * 1.5),
          p.z + 0.24 * Math.sin(wave * 0.7),
        );
        dummy.rotation.set(
          0.2 + 0.65 * Math.sin(wave),
          p.angle + t * p.spin * 0.65,
          0.65 * Math.sin(wave) + t * p.spin * 0.39,
        );
        dummy.scale.setScalar(p.size);
        dummy.updateMatrix();
        this.mesh.setMatrixAt(i, dummy.matrix);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function makeCloud(x, y, z, s) {
    const b = new Batch();
    const puffs = [
      [-0.98, -0.05, 0.03, 0.52, 0.28],
      [-0.59, 0.05, -0.06, 0.61, 0.41],
      [-0.1, 0.2, 0, 0.69, 0.52],
      [0.48, 0.04, 0.04, 0.63, 0.36],
      [0.98, -0.04, 0.08, 0.43, 0.23],
    ];
    for (const [a, h, c, w, d] of puffs)
      b.shape(leafy, [a, h, c], [w, d, w * 0.65], "#bfccd7", [0, range(0, 5), 0]);
    const m = b.mesh(solidMat);
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    return m;
  }
  function surveyLines(scene) {
    const marks = [];
    for (let i = 0; i < 120; i++) {
      let a = (i / 120) * TAU;
      if (i % 2 === 0) {
        for (const t of [a, a + 0.032]) marks.push(6.62 * Math.cos(t), -3.22, 4.01 * Math.sin(t));
      }
      if (i % 5 === 0) {
        for (const s of [1, 1.02]) marks.push(6.62 * s * Math.cos(a), -3.22, 4.01 * s * Math.sin(a));
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(marks, 3));
    scene.add(
      new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x69879a, transparent: true, opacity: 0.25 })),
    );
  }

  class DayNightCycle {
    constructor(scene) {
      this.phase = 0.035;
      this.running = true;
      this.speed = 1;
      this.hemi = new T.HemisphereLight(0xe4f1ff, 0xbfa89e, 1.65);
      this.sunlight = new T.DirectionalLight(0xffe4bf, 2.3);
      this.rim = new T.DirectionalLight(0xbaccff, 0.82);
      this.rim.position.set(3, 4, -7);
      scene.add(this.hemi, this.sunlight, this.rim);
      // Sky colors stay in the atlas's blue palette while the miniature receives full daylight.
      this.frames = [
        ["#213c50", "#ecf3ff", "#ffe7ba", 1.6, 2.15, "#243b4c"],
        ["#443448", "#e5c6d2", "#ffb17e", 1.45, 2.05, "#443449"],
        ["#172847", "#899bc1", "#8db4ff", 0.93, 1.23, "#24304f"],
        ["#263547", "#e4daea", "#ffd1aa", 1.43, 1.84, "#374052"],
      ].map((a) => [new T.Color(a[0]), new T.Color(a[1]), new T.Color(a[2]), a[3], a[4], new T.Color(a[5])]);
      this.sky = new T.Color();
      this.fog = new T.FogExp2(0x243b4c, 0.009);
      scene.fog = this.fog;
      const disc = (r, c) =>
        new T.Mesh(new T.SphereGeometry(r, 22, 14), new T.MeshBasicMaterial({ color: c, fog: false }));
      this.sun = disc(0.32, 0xffdaa0);
      this.moon = disc(0.255, 0xc6dee9);
      scene.add(this.sun, this.moon);
      this.lamp = new T.PointLight(0xffb75c, 0, 6, 2);
      this.lamp.position.set(0.42, 2.45, -0.56);
      model.add(this.lamp);
      // Radial glows are generated in memory and all lanterns share one sprite material.
      const glowCanvas = document.createElement("canvas");
      glowCanvas.width = 64;
      glowCanvas.height = 64;
      const ctx = glowCanvas.getContext("2d"),
        gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, "rgba(255,245,218,0.95)");
      gradient.addColorStop(0.16, "rgba(255,218,160,.49)");
      gradient.addColorStop(0.43, "rgba(255,190,125,.13)");
      gradient.addColorStop(1, "rgba(255,170,100,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      const glowTexture = new T.CanvasTexture(glowCanvas);
      glowTexture.colorSpace = T.SRGBColorSpace;
      this.haloMaterial = new T.SpriteMaterial({
        map: glowTexture,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        opacity: 0,
      });
      for (const [x, y, z, s] of [
        [0.4, 2.35, 0.17, 1.35],
        [0.4, 4.59, -0.24, 0.73],
        [0.4, 6.36, -0.56, 0.3],
        [2.45, 1.43, 0.96, 0.55],
        [4.51, 1.43, 0.96, 0.55],
        [-3.86, 0.57, 1.63, 0.46],
        [2.75, 0.46, 1.98, 0.45],
        [1.64, 0.47, 1.06, 0.45],
      ]) {
        const sprite = new T.Sprite(this.haloMaterial);
        sprite.position.set(x, y, z);
        sprite.scale.set(s, s, 1);
        model.add(sprite);
      }
      this.solarHalo = new T.Sprite(
        new T.SpriteMaterial({
          map: glowTexture,
          color: 0xffdb9f,
          transparent: true,
          blending: T.AdditiveBlending,
          depthWrite: false,
          opacity: 0.52,
        }),
      );
      this.solarHalo.scale.set(2.7, 2.7, 1);
      this.sun.add(this.solarHalo);
      this.current = -1;
      this.hudTime = 1;
    }
    update(dt, camera, target, viewHeight, aspect) {
      if (this.running) this.phase = (this.phase + (dt * this.speed) / 15) % 1;
      const f = this.phase * 4,
        i = Math.floor(f),
        v = f - i,
        s = v * v * (3 - 2 * v),
        a = this.frames[i],
        b = this.frames[(i + 1) % 4];
      // Smoothstep joins the four keyframes with zero slope at each transition.
      this.sky.lerpColors(a[0], b[0], s);
      this.hemi.color.lerpColors(a[1], b[1], s);
      this.sunlight.color.lerpColors(a[2], b[2], s);
      this.hemi.intensity = lerp(a[3], b[3], s);
      this.sunlight.intensity = lerp(a[4], b[4], s);
      this.fog.color.lerpColors(a[5], b[5], s);
      const turn = this.phase * TAU;
      this.sunlight.position.set(-4 + 3 * Math.sin(turn), 7 + 2 * Math.cos(turn), 5);
      // Fade windows in at dusk, then fade them out ahead of dawn.
      const night =
        T.MathUtils.smoothstep(this.phase, 0.17, 0.3) * (1 - T.MathUtils.smoothstep(this.phase, 0.61, 0.735));
      glowMat.color.setScalar(0.56 + night * 1.12);
      this.lamp.intensity = night * 9;
      this.haloMaterial.opacity = night * 0.82;
      this.rim.intensity = 0.75 + night * 0.65;
      const place = (body, angle) => {
        const h = Math.cos(angle);
        body.visible = h > -0.13;
        body.position
          .set(
            -Math.sin(angle) * viewHeight * 0.42 + viewHeight * aspect * 0.25,
            (h * 0.21 + 0.17) * viewHeight,
            -14,
          )
          .applyQuaternion(camera.quaternion)
          .add(target);
        body.material.transparent = true;
        body.material.opacity = T.MathUtils.smoothstep(h, -0.13, 0.25) * 0.94;
      };
      place(this.sun, turn);
      place(this.moon, turn + Math.PI);
      this.hudTime += dt;
      if (this.hudTime >= 0.065) {
        this.hudTime = 0;
        stage.style.setProperty("--sky", this.sky.getStyle());
        $("#needle").style.left = this.phase * 100 + "%";
        const nearest = Math.round(f) % 4;
        if (nearest !== this.current) {
          document
            .querySelectorAll("[data-phase]")
            .forEach((b, k) => b.classList.toggle("current", k === nearest));
          this.current = nearest;
        }
      }
    }
  }
  class OrbitView {
    constructor(camera, canvas) {
      this.camera = camera;
      this.canvas = canvas;
      this.angle = 0.32;
      this.desiredAngle = 0.32;
      this.zoom = 1;
      this.desiredZoom = 1;
      this.target = new T.Vector3(0, 1.31, 0);
      this.focus = this.target.clone();
      this.width = 0;
      this.height = 0;
      this.site = null;
      this.tag = $(".site-tag");
      this.pointer = null;
      this.sites = {
        tower: { at: [0.4, 3.0, -0.56], tag: [0.4, 4.87, -0.56], angle: 0.28, label: "01  /  Tokyo Tower" },
        fuji: { at: [-2.92, 1.25, -1.44], tag: [-2.7, 2.8, -1.44], angle: -0.28, label: "02  /  Mount Fuji" },
        gate: { at: [3.48, 0.94, 0.96], tag: [3.48, 2.23, 0.96], angle: 0.16, label: "03  /  Torii Gate" },
      };
      canvas.addEventListener("pointerdown", (e) => {
        if (this.pointer !== null) return;
        this.pointer = e.pointerId;
        this.lastX = e.clientX;
        canvas.setPointerCapture(e.pointerId);
        canvas.classList.add("dragging");
      });
      canvas.addEventListener("pointermove", (e) => {
        if (e.pointerId !== this.pointer) return;
        const dx = e.clientX - this.lastX;
        this.lastX = e.clientX;
        this.desiredAngle -= (dx / Math.max(240, this.width)) * 4.2;
      });
      const end = () => {
        this.pointer = null;
        canvas.classList.remove("dragging");
      };
      canvas.addEventListener("lostpointercapture", end);
      canvas.addEventListener("pointercancel", end);
      canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          this.changeZoom(e.deltaY > 0 ? -0.08 : 0.08);
        },
        { passive: false },
      );
      $("#zoomin").onclick = () => this.changeZoom(0.16);
      $("#zoomout").onclick = () => this.changeZoom(-0.16);
      $("#reset").onclick = () => this.reset();
      document
        .querySelectorAll("[data-site]")
        .forEach(
          (b) => (b.onclick = () => this.select(this.site === b.dataset.site ? null : b.dataset.site)),
        );
    }
    changeZoom(by) {
      this.desiredZoom = clamp(this.desiredZoom + by, 0.72, 1.68);
      $("#zoomin").disabled = this.desiredZoom >= 1.68;
      $("#zoomout").disabled = this.desiredZoom <= 0.72;
    }
    select(site) {
      this.site = site;
      this.tag.hidden = !site;
      document
        .querySelectorAll("[data-site]")
        .forEach((b) => b.setAttribute("aria-pressed", String(site === b.dataset.site)));
      if (site) {
        const s = this.sites[site];
        this.focus.fromArray(s.at);
        this.desiredZoom = 1.36;
        this.desiredAngle += Math.atan2(
          Math.sin(s.angle - this.desiredAngle),
          Math.cos(s.angle - this.desiredAngle),
        );
        this.tag.querySelector("span").textContent = s.label;
      } else {
        this.focus.set(0, 1.31, 0);
        this.desiredZoom = 1;
        this.desiredAngle += Math.atan2(
          Math.sin(0.32 - this.desiredAngle),
          Math.cos(0.32 - this.desiredAngle),
        );
      }
      this.changeZoom(0);
    }
    reset() {
      this.select(null);
    }
    resize(w, h) {
      this.width = w;
      this.height = h;
      this.aspect = w / h;
      const compact = innerHeight <= 340,
        narrow = w <= 570 && !compact;
      // Allocate the title column in screen space. Portrait mode stacks the title over the model.
      const cx = narrow ? 0.5 : compact ? 0.57 : w <= 720 ? 0.6 : 0.615;
      const cy = narrow ? 0.56 : 0.505;
      const roomWidth = narrow ? w * 0.93 : compact ? w * 0.77 : w * 0.69;
      this.baseHeight = Math.max(10.7, (13.45 * h) / roomWidth);
      this.centerX = cx;
      this.centerY = cy;
    }
    update(dt, bob) {
      const blend = 1 - Math.exp(-dt * 8);
      this.angle = lerp(this.angle, this.desiredAngle, blend);
      this.zoom = lerp(this.zoom, this.desiredZoom, blend);
      this.target.lerp(this.focus, blend);
      const h = this.baseHeight / this.zoom,
        w = h * this.aspect;
      this.camera.left = -w * this.centerX;
      this.camera.right = w * (1 - this.centerX);
      this.camera.top = h * this.centerY;
      this.camera.bottom = -h * (1 - this.centerY);
      this.camera.updateProjectionMatrix();
      this.camera.position.set(Math.sin(this.angle) * 18, 7.7, Math.cos(this.angle) * 18).add(this.target);
      this.camera.lookAt(this.target);
      this.camera.updateMatrixWorld();
      if (this.site) {
        const p = this.tagPos || (this.tagPos = new T.Vector3());
        p.fromArray(this.sites[this.site].tag);
        p.y += bob;
        p.project(this.camera);
        this.tag.style.left = clamp((p.x * 0.5 + 0.5) * this.width, 70, this.width - 70) + "px";
        this.tag.style.top = clamp((0.5 - p.y * 0.5) * this.height, 31, this.height - 20) + "px";
      }
    }
  }

  class Ambience {
    constructor() {
      this.enabled = false;
      this.ctx = null;
    }
    async toggle() {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0;
        this.master.connect(this.ctx.destination);
        // A reusable filtered wind loop and two quiet sustained tones change with the sky.
        const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 3, this.ctx.sampleRate),
          data = buf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < data.length; i++) {
          last = (last + Math.random() * 0.04 - 0.02) / 1.02;
          data[i] = last * 3;
        }
        this.wind = this.ctx.createBufferSource();
        this.wind.buffer = buf;
        this.wind.loop = true;
        this.filter = this.ctx.createBiquadFilter();
        this.filter.type = "lowpass";
        this.wind.connect(this.filter);
        this.filter.connect(this.master);
        this.wind.start();
        this.tones = [196, 293.66].map((f, i) => {
          const o = this.ctx.createOscillator(),
            g = this.ctx.createGain();
          o.frequency.value = f;
          g.gain.value = 0.023 / (i + 1);
          o.connect(g);
          g.connect(this.master);
          o.start();
          return o;
        });
      }
      await this.ctx.resume();
      this.enabled = !this.enabled;
      this.master.gain.setTargetAtTime(this.enabled ? 0.23 : 0, this.ctx.currentTime, 0.15);
      const btn = $("#sound");
      btn.setAttribute("aria-pressed", String(this.enabled));
      btn.title = this.enabled ? "Mute ambient audio" : "Enable ambient audio";
      btn.setAttribute("aria-label", btn.title);
      btn.querySelector("use").setAttribute("href", this.enabled ? "#icon-volume" : "#icon-mute");
    }
    update(phase) {
      if (this.enabled)
        this.filter.frequency.setTargetAtTime(600 + 420 * Math.cos(phase * TAU), this.ctx.currentTime, 0.2);
    }
  }

  const stage = $(".scene"),
    canvas = $("#view");
  let renderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
  } catch (error) {
    const msg = document.createElement("p");
    msg.className = "render-error";
    msg.textContent = "Enable WebGL 2 in your browser to explore the island.";
    stage.append(msg);
    return;
  }
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.8));
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-12, 12, 6, -6, 0.1, 100);
  const view = new OrbitView(camera, canvas),
    cycle = new DayNightCycle(scene),
    audio = new Ambience();
  landscape();
  scene.add(model);
  surveyLines(scene);
  const leaves = new MapleLeafSystem(scene);
  const clouds = [
    [-7.15, 1.37, -3.5, 0.94],
    [6.02, 2.26, -3.23, 0.77],
    [-5.98, -1.4, 1.68, 0.64],
    [6.94, -0.67, -0.8, 0.68],
    [-2.4, 2.56, -6.9, 0.52],
  ].map((p) => {
    const c = makeCloud(...p);
    scene.add(c);
    c.userData.base = c.position.clone();
    return c;
  });

  // A fixed celestial chart behind the orthographic diorama keeps distant stars free of parallax.
  const skyScene = new T.Scene(),
    skyCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 12);
  skyCamera.position.z = 2;
  const starData = [];
  for (let i = 0; i < 215; i++) starData.push(range(-1, 1), range(-1, 1), 0);
  const starsG = new T.BufferGeometry();
  starsG.setAttribute("position", new T.Float32BufferAttribute(starData, 3));
  const starsM = new T.PointsMaterial({
    color: 0xc2d7e7,
    size: 1.4,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  skyScene.add(new T.Points(starsG, starsM));
  const glintsG = new T.BufferGeometry(),
    glints = new Float32Array(15 * 12);
  const seeds = Array.from({ length: 15 }, () => [range(-0.96, 0.96), range(-0.91, 0.91), range(1.8, 3.8)]);
  glintsG.setAttribute("position", new T.BufferAttribute(glints, 3));
  skyScene.add(
    new T.LineSegments(
      glintsG,
      new T.LineBasicMaterial({ color: 0x9fb8ce, transparent: true, opacity: 0.43, depthWrite: false }),
    ),
  );
  renderer.autoClear = false;
  function resize() {
    const w = Math.max(1, stage.clientWidth),
      h = Math.max(1, stage.clientHeight);
    renderer.setSize(w, h, false);
    view.resize(w, h);
    seeds.forEach(([x, y, s], i) =>
      glints.set([x - s / w, y, 0, x + s / w, y, 0, x, y - s / h, 0, x, y + s / h, 0], i * 12),
    );
    glintsG.attributes.position.needsUpdate = true;
    glintsG.computeBoundingSphere();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  resize();

  function pause() {
    cycle.running = !cycle.running;
    const b = $("#pause");
    b.querySelector("use").setAttribute("href", cycle.running ? "#icon-pause" : "#icon-play");
    b.setAttribute("aria-label", cycle.running ? "Pause day and night cycle" : "Resume day and night cycle");
    b.title = b.getAttribute("aria-label") + " (Space)";
  }
  function speed() {
    const speeds = [1, 2, 4, 0.5];
    cycle.speed = speeds[(speeds.indexOf(cycle.speed) + 1) % speeds.length];
    $("#speed").textContent = cycle.speed + "×";
    $("#length").innerHTML = (15 / cycle.speed).toFixed(1) + "<span> s</span>";
  }
  $("#pause").onclick = pause;
  $("#speed").onclick = speed;
  $("#sound").onclick = () => audio.toggle();
  document.querySelectorAll("[data-phase]").forEach(
    (b) =>
      (b.onclick = () => {
        cycle.phase = Number(b.dataset.phase);
        cycle.hudTime = 1;
      }),
  );
  $("#fullscreen").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      document.querySelector("#fullscreen").title = "Fullscreen unavailable in this embed";
    }
  };
  if (!document.fullscreenEnabled) $("#fullscreen").hidden = true;
  document.addEventListener("fullscreenchange", () =>
    $("#fullscreen").setAttribute("aria-pressed", String(!!document.fullscreenElement)),
  );
  window.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    switch (e.code) {
      case "Space":
        if (e.target.closest("button")) return;
        e.preventDefault();
        pause();
        break;
      case "KeyS":
        speed();
        break;
      case "ArrowLeft":
        e.preventDefault();
        view.desiredAngle -= 0.2;
        break;
      case "ArrowRight":
        e.preventDefault();
        view.desiredAngle += 0.2;
        break;
      case "KeyR":
        view.reset();
        break;
    }
  });
  let previous = 0,
    elapsed = 0,
    frames = 0,
    sample = 0,
    request = 0;
  function frame(now) {
    const dt = previous ? (now - previous) / 1000 : 0;
    previous = now;
    // Only the physics step is clamped. The clock retains its 15-second period across slow frames.
    const step = Math.min(dt, 0.08);
    elapsed = (elapsed + step) % 86400;
    model.position.y = 0.095 * Math.sin(elapsed * 0.79);
    view.update(step, model.position.y);
    cycle.update(dt, camera, view.target, view.baseHeight / view.zoom, view.aspect);
    leaves.update(step, elapsed);
    clouds.forEach((c, i) => {
      c.position.x = c.userData.base.x + 0.16 * Math.sin(elapsed * 0.17 + i);
      c.position.y = c.userData.base.y + 0.068 * Math.sin(elapsed * 0.42 + i);
    });
    starsM.opacity = 0.29 + 0.19 * (1 - Math.cos(cycle.phase * TAU));
    audio.update(cycle.phase);
    renderer.clear();
    renderer.render(skyScene, skyCamera);
    renderer.clearDepth();
    renderer.render(scene, camera);
    frames++;
    sample += dt;
    if (sample >= 0.75) {
      $("#fps").textContent = Math.round(frames / sample) + " FPS";
      sample = 0;
      frames = 0;
    }
    request = requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(request);
    previous = 0;
    if (!document.hidden) request = requestAnimationFrame(frame);
  });
  request = requestAnimationFrame(frame);
})();
