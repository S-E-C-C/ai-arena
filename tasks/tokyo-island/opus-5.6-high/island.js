'use strict';
/* ==========================================================================
 * island.js — 地形函式、浮空島本體、水池與瀑布、樹木、小浮島
 * ======================================================================== */

/** 地形的單一事實來源：建模、擺放物件、楓葉落地判定都查詢同一組函式 */
const Terrain = {
  WATER_LEVEL: -0.3,
  pond: { x: 4.9, z: 7.9, r: 3.0 },
  outlet: { x: 6.7, z: 15.6 }, // 溪流方向的終點（位於島緣之外）

  /** 需要整平的建地 */
  pads: [
    { x: 0, z: 0, r: 4.2 },
    { x: 7.9, z: -5.6, r: 3.2 },
    { x: -9.4, z: 3.4, r: 2.2 },
    { x: -7.0, z: 7.3, r: 2.2 },
    { x: -11.6, z: 0.2, r: 1.6 },
    { x: -3.6, z: 10.2, r: 1.5 },
  ],

  /** 島緣半徑：以雜訊擾動的圓 */
  edge(theta) {
    const c = Math.cos(theta), s = Math.sin(theta);
    return 14.6 + (noise2(c * 1.5 + 9.2, s * 1.5 + 3.1) - 0.5) * 2.2
                + (noise2(c * 4.5 + 2.7, s * 4.5 + 8.4) - 0.5) * 0.8;
  },

  /** 與水域邊界的有號距離（< 0 為水中） */
  water(x, z) {
    const { pond, outlet } = this;
    const wobble = (noise2(x * 0.7 + 3, z * 0.7) - 0.5) * 0.7;
    const dPond = Math.hypot(x - pond.x, z - pond.z) - pond.r + wobble;
    const ax = outlet.x - pond.x, az = outlet.z - pond.z;
    const k = clamp(((x - pond.x) * ax + (z - pond.z) * az) / (ax * ax + az * az), 0, 1);
    const dStream = Math.hypot(x - pond.x - ax * k, z - pond.z - az * k) - 0.8;
    return Math.min(dPond, dStream);
  },

  height(x, z) {
    const r = Math.hypot(x, z);
    let h = (noise2(x * 0.21 + 5, z * 0.21) - 0.45) * 1.0 + (noise2(x * 0.6, z * 0.6) - 0.5) * 0.18;
    for (const p of this.pads) h *= smoothstep(p.r * 0.75, p.r * 1.35, Math.hypot(x - p.x, z - p.z));
    h = Math.max(h, -0.12);
    const edge = this.edge(Math.atan2(z, x));
    h -= smoothstep(edge - 1.5, edge, r) * 0.32;
    return lerp(h, -0.95, 1 - smoothstep(-0.5, 0.55, this.water(x, z)));
  },
};

class Island {
  constructor(materials, shared) {
    this.group = new THREE.Group();
    this.shared = shared;
    this.rng = makeRng(20240);

    const kit = new GeometryKit();
    this._buildTop(kit);
    this._buildUnderside(kit);
    this._buildScatter(kit);
    this.group.add(kit.build(materials.toon({ rim: true }), materials.ink()));

    this.water = new WaterSystem(shared);
    this.group.add(this.water.group);
  }

  _buildTop(kit) {
    const SEG = 168, RINGS = 42;
    const v = [0, Terrain.height(0, 0), 0], idx = [];
    for (let j = 1; j <= RINGS; j++) {
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * TAU;
        const r = Terrain.edge(a) * (j / RINGS);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        v.push(x, Terrain.height(x, z), z);
      }
    }
    for (let i = 0; i < SEG; i++) {
      const n = (i + 1) % SEG;
      idx.push(0, 1 + n, 1 + i);
      for (let j = 0; j < RINGS - 1; j++) {
        const a = 1 + j * SEG + i, b = 1 + j * SEG + n;
        const c = a + SEG, d = b + SEG;
        idx.push(a, b, c, b, d, c);
      }
    }
    const lush = linearColor(0x86bf5c), dry = linearColor(0xc9cf62), deep = linearColor(0x5fa559);
    const sand = linearColor(0xe9cf96), bed = linearColor(0x4f9aa0);
    kit.add(indexedGeometry(v, idx), {
      outline: false,
      shade: (c, p) => {
        // 草地色塊：雜訊經階梯化，形成插畫式的平塗色斑
        const n = noise2(p.x * 0.34 + 11, p.z * 0.34) + (noise2(p.x * 1.3, p.z * 1.3) - 0.5) * 0.2;
        c.copy(lush).lerp(dry, smoothstep(0.54, 0.6, n)).lerp(deep, 1 - smoothstep(0.34, 0.4, n));
        const d = Terrain.water(p.x, p.z);
        c.lerp(sand, 1 - smoothstep(0.35, 0.75, d));
        c.lerp(bed, 1 - smoothstep(-0.7, 0.1, d));
      },
    });
  }

  /** 島底：草皮垂簷 → 土層 → 層狀岩體 → 尖端 */
  _buildUnderside(kit) {
    const SEG = 84;
    // [半徑比例, y, 徑向雜訊強度, 高度雜訊強度]
    const profile = [
      [1.0, null, 0, 0],
      [1.022, -0.7, 0.0, 0.1],
      [1.0, -1.15, 0.0, 0.5],
      [0.955, -1.2, 0.03, 0.2],
      [0.94, -2.3, 0.05, 0.3],
      [0.87, -2.7, 0.06, 0.3],
      [0.8, -4.3, 0.1, 0.5],
      [0.66, -5.2, 0.12, 0.6],
      [0.56, -7.2, 0.16, 0.8],
      [0.38, -8.6, 0.18, 0.9],
      [0.26, -10.8, 0.2, 0.9],
      [0.12, -12.3, 0.2, 0.6],
      [0.0, -14.2, 0, 0],
    ];
    const v = [], idx = [];
    profile.forEach(([k, y, nr, ny], j) => {
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * TAU;
        const c = Math.cos(a), s = Math.sin(a);
        const e = Terrain.edge(a);
        const lump = noise3(c * 3.2 + 4, s * 3.2 + 8, j * 0.9) - 0.5;
        const r = e * Math.max(0, k + lump * 2 * nr);
        const x = c * r, z = s * r;
        const drop = noise3(c * 7 + 1, s * 7 + 2, j * 1.7) - 0.5;
        v.push(x, y === null ? Terrain.height(x * 0.999, z * 0.999) : y + drop * 2 * ny, z);
      }
    });
    for (let j = 0; j < profile.length - 1; j++) {
      for (let i = 0; i < SEG; i++) {
        const n = (i + 1) % SEG;
        const a = j * SEG + i, b = j * SEG + n, c = a + SEG, d = b + SEG;
        idx.push(a, b, c, b, d, c);
      }
    }
    const grass = linearColor(0x74b056), grassDark = linearColor(0x4c8f52);
    const soil = linearColor(0xc07a4e), soilDark = linearColor(0x9a5a48);
    const rockA = linearColor(0xcf9ca4), rockB = linearColor(0xa983ac), rockC = linearColor(0x7f6cab);
    const perRow = SEG * 2;
    kit.add(indexedGeometry(v, idx), {
      flat: true,
      shade: (c, p, n, face) => {
        const row = Math.floor(face / perRow);
        const quad = Math.floor((face % perRow) / 2);
        const tint = latticeHash(quad, row, 5);
        if (row === 0) c.copy(grass);
        else if (row === 1) c.copy(grassDark);
        else if (row === 2) c.copy(soilDark);
        else if (row === 3) c.copy(soil).lerp(soilDark, tint * 0.35);
        else {
          const depth = clamp((row - 4) / 7, 0, 1);
          c.copy(rockA).lerp(rockB, smoothstep(0, 0.45, depth)).lerp(rockC, smoothstep(0.4, 1, depth));
          c.multiplyScalar(0.86 + tint * 0.3); // 每個切面略有明度差，像手工雕刻
        }
      },
    });

    // 垂掛的鐘乳岩與藤蔓，打破輪廓的規律
    const rng = this.rng;
    for (let i = 0; i < 15; i++) {
      const a = rng() * TAU, k = rng.range(0.25, 0.75);
      const r = Terrain.edge(a) * k;
      const len = rng.range(1.6, 3.8), w = rng.range(0.45, 0.95);
      const y = -lerp(11.2, 3.6, (k - 0.25) / 0.5);
      kit.add(new THREE.ConeGeometry(w, len, 6), {
        color: rng.pick([0xa983ac, 0x9478ac, 0xb98fa8]),
        flat: true,
        at: [Math.cos(a) * r, y - len * 0.35, Math.sin(a) * r],
        rot: [Math.PI + rng.range(-0.15, 0.15), rng() * TAU, rng.range(-0.15, 0.15)],
      });
    }
    // 垂藤：一串由大到小的葉團
    const tuft = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 30; i++) {
      const a = rng() * TAU;
      const r = Terrain.edge(a) * 1.0;
      const n = 2 + Math.floor(rng() * 4);
      const color = rng.pick([0x5a9e55, 0x74b056, 0x4c8f52]);
      let y = -0.75;
      for (let k = 0; k < n; k++) {
        const s = 0.42 * (1 - (k / n) * 0.6) * rng.range(0.85, 1.15);
        kit.add(tuft, {
          color,
          at: [Math.cos(a) * r + rng.range(-0.08, 0.08), y, Math.sin(a) * r + rng.range(-0.08, 0.08)],
          scale: [s, s * 0.95, s],
        });
        y -= s * 1.15;
      }
    }
  }

  /** 池畔石、草叢、參道飛石 */
  _buildScatter(kit) {
    const rng = this.rng;
    const rock = new THREE.IcosahedronGeometry(1, 0);
    const { pond } = Terrain;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * TAU + rng.range(-0.06, 0.06);
      // 沿放射方向尋找岸線
      let r = 1.5;
      while (r < 5 && Terrain.water(pond.x + Math.cos(a) * r, pond.z + Math.sin(a) * r) < 0.2) r += 0.1;
      if (r >= 5 || rng() < 0.25) continue;
      const x = pond.x + Math.cos(a) * r, z = pond.z + Math.sin(a) * r;
      if (Math.hypot(x, z) > Terrain.edge(Math.atan2(z, x)) - 0.4) continue;
      const s = rng.range(0.16, 0.38);
      kit.add(rock, {
        color: rng.pick([0xb8aebb, 0x9f97ad, 0xcfc4c2]),
        flat: true,
        at: [x, -0.24 + s * 0.3, z],
        rot: [rng() * 3, rng() * 3, rng() * 3],
        scale: [s * 1.25, s * 0.8, s],
      });
    }

    for (let i = 0; i < 300; i++) {
      const a = rng() * TAU, r = Math.sqrt(rng()) * 14;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (r > Terrain.edge(a) - 0.4 || Terrain.water(x, z) < 0.7 || r < 3.4) continue;
      const y = Terrain.height(x, z), h = rng.range(0.18, 0.4);
      const color = rng.pick([0x5fa559, 0x9cc95a, 0xd6cf5e]);
      for (let k = -1; k <= 1; k++) {
        kit.add(new THREE.ConeGeometry(0.045, h, 3), {
          color, outline: false,
          at: [x + k * 0.07, y + h * 0.42, z + (k === 0 ? 0.05 : 0)],
          rot: [0, a, k * -0.38],
        });
      }
    }

    // 參道：由南側島緣蜿蜒到鐵塔
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      const { x, z } = Island.pathPoint(t);
      for (const side of [-0.36, 0.36]) {
        const px = x + side + rng.range(-0.05, 0.05), pz = z + side * 0.2;
        kit.cylinder(0.31, 0.34, 0.1, 7, {
          color: rng.pick([0xe2d6c6, 0xd3c4bb, 0xeee3d0]),
          at: [px, Terrain.height(px, pz) + 0.05, pz],
          rot: [0, rng() * 3, 0],
          outline: false,
        });
      }
    }
  }

  static pathPoint(t) {
    return { x: -1.1 * Math.sin(t * Math.PI * 0.95) + 0.2 * (1 - t), z: lerp(13.6, 3.5, t) };
  }

  /** 輕微上下浮動 + 極小的傾斜，像漂在氣流上 */
  update(time) {
    this.group.position.y = Math.sin(time * 0.75) * 0.38;
    this.group.rotation.x = Math.sin(time * 0.43) * 0.009;
    this.group.rotation.z = Math.cos(time * 0.51) * 0.009;
  }
}

/* --------------------------------------------------------------------------
 * WaterSystem — 池水 + 溪流 + 從島緣傾瀉的瀑布（皆為自訂 shader，平塗波紋）
 * ------------------------------------------------------------------------ */
class WaterSystem {
  constructor(shared) {
    this.group = new THREE.Group();
    this.uniforms = {
      uTime: shared.uTime,
      uLamp: shared.lamps[LAMP.TORII],
      uDeep: { value: new THREE.Color() },
      uShallow: { value: new THREE.Color() },
      uFoam: { value: new THREE.Color() },
      uTorii: { value: new THREE.Vector2(Terrain.pond.x, Terrain.pond.z) },
    };
    this.group.add(this._surface(), this._fall());
  }

  _surface() {
    const { pond, outlet, WATER_LEVEL } = Terrain;
    const v = [], shore = [], idx = [];
    const push = (x, z) => {
      v.push(x, WATER_LEVEL, z);
      shore.push(Terrain.water(x, z));
      return v.length / 3 - 1;
    };
    // 池面：同心圓網格，超出岸線的部分自然被地形遮住
    const SEG = 48, RINGS = 14, R = pond.r + 1.0;
    const centre = push(pond.x, pond.z);
    for (let j = 1; j <= RINGS; j++) {
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * TAU, r = (R * j) / RINGS;
        push(pond.x + Math.cos(a) * r, pond.z + Math.sin(a) * r);
      }
    }
    for (let i = 0; i < SEG; i++) {
      const n = (i + 1) % SEG;
      idx.push(centre, 1 + n, 1 + i);
      for (let j = 0; j < RINGS - 1; j++) {
        const a = 1 + j * SEG + i, b = 1 + j * SEG + n;
        idx.push(a, b, a + SEG, b, b + SEG, a + SEG);
      }
    }
    // 溪流：由池邊延伸到出水口
    const o = WaterSystem.outletFrame();
    const L0 = pond.r - 0.4, L1 = o.distance;
    const first = v.length / 3, ROWS = 12, COLS = 8;
    for (let r = 0; r <= ROWS; r++) {
      for (let c = 0; c <= COLS; c++) {
        const along = lerp(L0, L1, r / ROWS), across = lerp(-0.95, 0.95, c / COLS);
        push(pond.x + o.dx * along - o.dz * across, pond.z + o.dz * along + o.dx * across);
      }
    }
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const a = first + r * (COLS + 1) + c;
        idx.push(a, a + COLS + 1, a + 1, a + 1, a + COLS + 1, a + COLS + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1));
    geo.setIndex(idx);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aShore;
        varying float vShore;
        varying vec2 vXZ;
        void main() {
          vShore = aShore;
          vXZ = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uLamp;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        uniform vec2 uTorii;
        varying float vShore;
        varying vec2 vXZ;
        ${NOISE_GLSL}
        void main() {
          float n = vnoise(vXZ * 1.3 + vec2(uTime * 0.18, -uTime * 0.32));
          float m = vnoise(vXZ * 2.6 - vec2(uTime * 0.25, uTime * 0.4) + 7.0);
          // 深度分三階平塗
          float depth = clamp((-vShore) / 1.6 + (n - 0.5) * 0.45, 0.0, 1.0);
          vec3 col = mix(uShallow, uDeep, min(floor(depth * 3.0), 2.0) * 0.45);
          // 波光：兩層雜訊的等值線
          float line = abs(fract((n + m * 0.5) * 3.0 - uTime * 0.12) - 0.5);
          col = mix(col, uFoam, (1.0 - smoothstep(0.03, 0.06, line)) * 0.4);
          // 岸邊呼吸的白沫
          float foam = vShore + 0.16 + 0.07 * sin(uTime * 1.6 + n * 9.0);
          col = mix(col, uFoam, smoothstep(0.0, 0.05, foam));
          // 夜間：鳥居燈光在水面的破碎倒影
          vec2 q = vXZ - uTorii - vec2(0.0, 1.3);
          float glow = exp(-dot(q * vec2(0.55, 0.42), q * vec2(0.55, 0.42)));
          glow *= 0.35 + 0.9 * step(0.48, vnoise(vec2(vXZ.x * 0.9, vXZ.y * 5.0 - uTime * 1.3)));
          col += vec3(1.0, 0.3, 0.09) * glow * uLamp * 0.75;
          gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    return mesh;
  }

  /** 出水口的方向與距池心距離 */
  static outletFrame() {
    const { pond, outlet } = Terrain;
    const len = Math.hypot(outlet.x - pond.x, outlet.z - pond.z);
    const dx = (outlet.x - pond.x) / len, dz = (outlet.z - pond.z) / len;
    let distance = pond.r;
    for (; distance < len; distance += 0.02) {
      const x = pond.x + dx * distance, z = pond.z + dz * distance;
      if (Math.hypot(x, z) >= Terrain.edge(Math.atan2(z, x))) break;
    }
    return { dx, dz, distance };
  }

  _fall() {
    const { pond, WATER_LEVEL } = Terrain;
    const o = WaterSystem.outletFrame();
    const v = [], uv = [], idx = [];
    const ROWS = 30, COLS = 6;
    for (let r = 0; r <= ROWS; r++) {
      const s = r / ROWS;
      const out = o.distance - 0.05 + 1.5 * (1 - Math.exp(-7 * s));
      const y = WATER_LEVEL + 0.005 - 14 * Math.pow(s, 1.65);
      const half = 0.95 + s * 0.55;
      for (let c = 0; c <= COLS; c++) {
        const across = lerp(-half, half, c / COLS);
        v.push(pond.x + o.dx * out - o.dz * across, y, pond.z + o.dz * out + o.dx * across);
        uv.push(c / COLS, s);
      }
    }
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const a = r * (COLS + 1) + c;
        idx.push(a, a + COLS + 1, a + 1, a + 1, a + COLS + 1, a + COLS + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vFall;
        void main() {
          vFall = uv;
          vec3 p = position;
          p.x += sin(uTime * 2.0 + uv.y * 9.0) * 0.12 * uv.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        varying vec2 vFall;
        ${NOISE_GLSL}
        void main() {
          // 縱向拉長的雜訊 → 往下流的水束
          float n = vnoise(vec2(vFall.x * 9.0, vFall.y * 5.0 - uTime * 2.4));
          float m = vnoise(vec2(vFall.x * 17.0 + 4.0, vFall.y * 9.0 - uTime * 3.6));
          float streak = step(0.52, n * 0.65 + m * 0.35);
          vec3 col = mix(uShallow, uFoam, 0.25 + streak * 0.7);
          // 兩側參差、底部散成水霧
          float side = abs(vFall.x - 0.5) * 2.0;
          float a = 1.0 - smoothstep(0.72, 1.0, side + (m - 0.5) * 0.5);
          a *= 1.0 - smoothstep(0.35, 0.95, vFall.y + (n - 0.5) * 0.3);
          gl_FragColor = linearToOutputTexel(vec4(col, a * 0.92));
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 5;
    return mesh;
  }

  /** 依日夜狀態著色：水色 = 固有色 × 環境亮度，再混入天空色作為反射 */
  update(day) {
    const u = this.uniforms;
    u.uDeep.value.setRGB(0.03, 0.3, 0.42).multiply(day.ambientTint).lerp(day.skyMid, 0.22);
    u.uShallow.value.setRGB(0.16, 0.62, 0.62).multiply(day.ambientTint).lerp(day.skyMid, 0.22);
    u.uFoam.value.setRGB(0.95, 0.98, 1.0).multiply(day.ambientTint);
  }
}

/** 給自訂 shader 使用的 2D value noise */
const NOISE_GLSL = /* glsl */ `
  float vhash(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(vhash(i), vhash(i + vec2(1.0, 0.0)), f.x),
      mix(vhash(i + vec2(0.0, 1.0)), vhash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
`;

/* --------------------------------------------------------------------------
 * Grove — 楓樹與松樹
 * 樹冠 = 數顆球狀團塊（提供體積與描邊）+ 表面插滿楓葉片（提供蓬鬆剪影）
 * ------------------------------------------------------------------------ */
class Grove {
  static get PALETTES() {
    return [
      { low: 0xb3202c, high: 0xf04a34 }, // 緋紅
      { low: 0xc83a1e, high: 0xff7a35 }, // 朱橙
      { low: 0xd9761b, high: 0xffb437 }, // 金橙
      { low: 0xcf9a1e, high: 0xffdb57 }, // 銀杏黃
    ];
  }

  constructor(materials) {
    this.kit = new GeometryKit();
    this.materials = materials;
    this.rng = makeRng(777);
    this.canopies = []; // 楓葉系統會從這些位置落葉
    this.leaf = mapleLeafGeometry(false);
    this.blob = new THREE.IcosahedronGeometry(1, 2);
  }

  maple(x, y, z, size, palette, { collect = true } = {}) {
    const { kit, rng } = this;
    const pal = Grove.PALETTES[palette];
    const low = linearColor(pal.low), high = linearColor(pal.high);
    kit.place(x, y, z, rng() * TAU, size, () => {
      const lean = rng.range(-0.25, 0.25);
      const top = [lean, 1.5, 0.05];
      const bark = { color: 0x6b4438 };
      kit.strut([0, -0.2, 0], [lean * 0.4, 0.8, 0], 0.26, bark);
      kit.strut([lean * 0.4, 0.75, 0], top, 0.2, bark);

      const blobs = [[lean, 2.35, 0, 0.98]];
      const n = 4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rng.range(-0.3, 0.3);
        const d = rng.range(0.66, 0.92);
        const b = [lean + Math.cos(a) * d, rng.range(1.62, 2.05), Math.sin(a) * d, rng.range(0.6, 0.8)];
        blobs.push(b);
        kit.strut([lean * 0.5, 0.95, 0], [b[0] * 0.8, b[1] - 0.2, b[2] * 0.8], 0.1, bark);
      }
      const shade = (c, p) => c.copy(low).lerp(high, smoothstep(-0.5, 0.75, p.y));
      const glow = [pal.high, 0.3];
      for (const [bx, by, bz, br] of blobs) {
        kit.add(this.blob, { shade, glow, at: [bx, by, bz], scale: [br, br * 0.8, br] });
        this._stickLeaves(bx, by, bz, br, low, high, glow);
      }
    });
    if (collect) this.canopies.push({ x, y: y + 2.1 * size, z, r: 1.3 * size });
  }

  /** 將葉片插在球面上，法線取球面方向，使整團受光一致 */
  _stickLeaves(cx, cy, cz, r, low, high, glow) {
    const { kit, rng } = this;
    const dir = new THREE.Vector3(), up = new THREE.Vector3(0, 0, 1), q = new THREE.Quaternion();
    const spin = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const count = Math.round(40 * r);
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU, h = rng.range(-0.55, 1);
      const s = Math.sqrt(1 - h * h);
      dir.set(Math.cos(a) * s, h, Math.sin(a) * s);
      q.setFromUnitVectors(up, dir);
      spin.setFromEuler(new THREE.Euler(rng.range(-0.7, 0.7), rng.range(-0.7, 0.7), rng() * TAU));
      q.multiply(spin);
      const out = r * 1.05;
      pos.set(cx + dir.x * out, cy + dir.y * out * 0.8, cz + dir.z * out);
      const size = rng.range(0.24, 0.38);
      const tone = clamp(h * 0.6 + 0.4 + rng.range(-0.2, 0.25), 0, 1);
      kit.add(this.leaf, {
        matrix: new THREE.Matrix4().compose(pos, q, scl.set(size, size, size)),
        shade: (c) => c.copy(low).lerp(high, tone),
        glow, outline: false,
      });
    }
  }

  /** 雲片松：深綠色層疊，平衡滿島的暖色 */
  pine(x, y, z, size) {
    const { kit, rng } = this;
    const low = linearColor(0x1f5f56), high = linearColor(0x4f9a63);
    kit.place(x, y, z, rng() * TAU, size, () => {
      kit.strut([0, -0.2, 0], [0.25, 1.1, 0], 0.24, { color: 0x5b3b38 });
      kit.strut([0.25, 1.05, 0], [-0.1, 2.3, 0.1], 0.17, { color: 0x5b3b38 });
      const shade = (c, p) => c.copy(low).lerp(high, smoothstep(-0.2, 0.7, p.y));
      for (const [px, py, pz, r] of [[0.75, 1.25, 0.1, 0.72], [-0.6, 1.7, 0.15, 0.68], [0.3, 2.15, -0.3, 0.6], [-0.1, 2.6, 0.1, 0.52]]) {
        kit.add(this.blob, { shade, at: [px, py, pz], scale: [r, r * 0.42, r * 0.9] });
      }
    });
  }

  /** 以拒絕取樣散布樹木，避開建物、水域與參道 */
  populate() {
    const { rng } = this;
    const keepOut = [
      [0, 0, 5.0], [-7.6, -5.6, 5.3], [7.9, -5.6, 3.6], [-9.4, 3.4, 2.6], [-7.0, 7.3, 2.6],
      [-11.6, 0.2, 2.2], [-3.6, 10.2, 2.0], [10.9, 0.6, 1.8], [10.1, 2.4, 1.6], [10.7, -1.6, 1.5],
    ];
    const placed = [];
    for (let tries = 0; tries < 4000 && placed.length < 27; tries++) {
      const a = rng() * TAU, r = Math.sqrt(rng.range(0.1, 1)) * 13.4;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (r > Terrain.edge(a) - 1.1 || Terrain.water(x, z) < 1.0) continue;
      if (keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) continue;
      if (z > 3 && Math.abs(x + 0.5) < 2.1) continue; // 參道淨空
      if (placed.some((p) => Math.hypot(x - p.x, z - p.z) < 1.9)) continue;
      placed.push({ x, z });
    }
    placed.forEach(({ x, z }, i) => {
      const y = Terrain.height(x, z);
      if (i % 6 === 5) this.pine(x, y, z, rng.range(0.85, 1.15));
      // 前景（鏡頭預設側）放小樹，避免遮住鳥居與鐵塔
      else this.maple(x, y, z, z > 5 ? rng.range(0.7, 0.9) : rng.range(0.85, 1.25), i % 4);
    });
  }

  build() {
    return this.kit.build(
      this.materials.toon({ lamp: LAMP.GARDEN, lampHeight: 6, sway: true, rim: true, side: THREE.DoubleSide }),
      this.materials.ink({ sway: true })
    );
  }
}

/* --------------------------------------------------------------------------
 * Islets — 環繞主島的小浮島，各自以不同相位浮動，加深空間層次
 * ------------------------------------------------------------------------ */
class Islets {
  constructor(materials, glow) {
    this.group = new THREE.Group();
    this.items = [];
    const specs = [
      { x: -20.5, y: -3.4, z: 5.5, r: 2.3, palette: 1, seed: 3 },
      { x: 20.0, y: 3.2, z: -7.0, r: 1.9, palette: 0, seed: 8 },
      { x: 18.6, y: -5.8, z: 8.5, r: 1.5, palette: 2, seed: 12 },
      { x: -17.0, y: 5.4, z: -14.0, r: 1.5, palette: 3, seed: 21 },
    ];
    for (const s of specs) {
      const rng = makeRng(s.seed);
      const kit = new GeometryKit();
      const v = [], idx = [], SEG = 12;
      const rows = [[0, 0.18], [0.7, 0.14], [1, 0], [1.02, -0.24], [0.86, -0.5], [0.66, -1.1], [0.3, -1.9], [0, -2.6]];
      rows.forEach(([k, y], j) => {
        for (let i = 0; i < SEG; i++) {
          const a = (i / SEG) * TAU;
          const wob = 1 + (rng() - 0.5) * (j > 3 ? 0.34 : j > 1 ? 0.08 : 0);
          v.push(Math.cos(a) * k * wob * s.r, y * (0.6 + s.r * 0.35), Math.sin(a) * k * wob * s.r);
        }
      });
      for (let j = 0; j < rows.length - 1; j++) {
        for (let i = 0; i < SEG; i++) {
          const n = (i + 1) % SEG, a = j * SEG + i, b = j * SEG + n;
          idx.push(a, b, a + SEG, b, b + SEG, a + SEG);
        }
      }
      const tints = [0x86bf5c, 0x86bf5c, 0x5fa559, 0xc8855a, 0xcf9ca4, 0xa983ac, 0x7f6cab].map((h) => linearColor(h));
      kit.add(indexedGeometry(v, idx), {
        flat: true,
        shade: (c, p, n, face) => c.copy(tints[Math.min(6, Math.floor(face / (SEG * 2)))]).multiplyScalar(0.9 + latticeHash(face >> 1, 1, 2) * 0.2),
      });
      const node = new THREE.Group();
      node.add(kit.build(materials.toon({ rim: true }), materials.ink()));

      const grove = new Grove(materials);
      grove.rng = makeRng(s.seed + 100);
      grove.maple(-s.r * 0.15, 0.1, -s.r * 0.1, s.r * 0.42, s.palette);
      node.add(grove.build());
      node.position.set(s.x, s.y, s.z);
      this.group.add(node);
      this.items.push({ node, y: s.y, phase: rng() * TAU, speed: rng.range(0.5, 0.8) });
    }
  }

  update(time) {
    for (const it of this.items) {
      it.node.position.y = it.y + Math.sin(time * it.speed + it.phase) * 0.55;
      it.node.rotation.y = Math.sin(time * 0.12 + it.phase) * 0.35;
    }
  }
}
