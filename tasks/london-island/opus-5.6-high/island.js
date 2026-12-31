'use strict';
/* ------------------------------------------------------------------
 * island.js — 浮空島：地形、岩壁、泰晤士河、環島道路、樹木與街道家具
 *
 * 座標：+x 右、+z 朝向預設鏡頭、y=0 為島面。大笨鐘位於原點。
 * ---------------------------------------------------------------- */

const LAYOUT = {
  river: [[-25, -5], [-15, -0.5], [-7, 5], [0, 7.6], [5.6, 9.4], [8.7, 13.0], [9.6, 19], [9.9, 26]],
  waterY: -0.38,
  towerBridge: { x: 8.9, z: 13.4, yaw: 0.16, deckY: 1.1 },
  westBridge: { x: -5.6, z: 5.7, yaw: 1.287, deckY: 0.8 },
  eye: { x: -13.6, z: 8.6, yaw: 0.18 },
};

/** 島緣半徑：橢圓 + 低頻起伏 */
function islandRadius(theta) {
  const c = Math.cos(theta) / 25, s = Math.sin(theta) / 21.5;
  return (1 / Math.hypot(c, s)) *
    (1 + 0.045 * Math.sin(theta * 3 + 1) + 0.03 * Math.sin(theta * 5 + 2.1) + 0.014 * Math.sin(theta * 11));
}
/** 0 = 島心、1 = 島緣 */
const islandFrac = (x, z) => Math.hypot(x, z) / islandRadius(Math.atan2(z, x));

/* ------------------------------------------------------------------ */
class River {
  constructor() {
    const curve = new THREE.CatmullRomCurve3(LAYOUT.river.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const N = 260;
    curve.arcLengthDivisions = 600;
    this.length = curve.getLength();
    this.path = [];
    for (let i = 0; i <= N; i++) {
      const p = curve.getPointAt(i / N), t = curve.getTangentAt(i / N);
      const tb = Math.hypot(p.x - LAYOUT.towerBridge.x, p.z - LAYOUT.towerBridge.z);
      this.path.push({
        x: p.x, y: 0, z: p.z, tx: t.x, tz: t.z, lx: t.z, lz: -t.x, // 左側 = up × tangent
        s: (i / N) * this.length,
        hw: 2.9 + 1.35 * Math.exp(-(tb * tb) / 22),                // 塔橋處河面加寬
      });
    }
    const inside = this.path.map((p) => islandFrac(p.x, p.z) < 0.992);
    this.i0 = inside.indexOf(true);
    this.i1 = inside.lastIndexOf(true);
  }

  /** 點到河岸的有號距離（< 0 表示在水中） */
  distance(x, z) {
    let best = 1e9;
    for (const p of this.path) {
      const d = Math.hypot(p.x - x, p.z - z) - p.hw;
      if (d < best) best = d;
    }
    return best;
  }

  nearestS(x, z) {
    let best = 1e9, s = 0;
    for (const p of this.path) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) { best = d; s = p.s; }
    }
    return s;
  }

  /** 以弧長取樣，寫入 out（避免每幀配置記憶體） */
  sample(s, out) {
    const f = MathX.clamp(s / this.length) * (this.path.length - 1);
    const i = Math.min(this.path.length - 2, Math.floor(f)), k = f - i;
    const a = this.path[i], b = this.path[i + 1];
    out.x = MathX.lerp(a.x, b.x, k); out.z = MathX.lerp(a.z, b.z, k);
    out.tx = MathX.lerp(a.tx, b.tx, k); out.tz = MathX.lerp(a.tz, b.tz, k);
    return out;
  }

  /** 河面 + 兩端瀑布，為一條連續的帶狀網格，讓水紋無縫流到懸崖外 */
  buildWater(lib) {
    const rows = [], y = LAYOUT.waterY;
    const fall = (idx, dir) => {
      const p = this.path[idx], list = [];
      for (let k = 1; k <= 20; k++) {
        const t = k / 20;
        const out = 1.9 * Math.sqrt(t) + 0.9 * t, drop = 15 * t * t + 0.5 * t;
        list.push({ x: p.x + p.tx * dir * out, y: y - drop, z: p.z + p.tz * dir * out, lx: p.lx, lz: p.lz,
          hw: p.hw * (1 - 0.18 * t), s: p.s + dir * (out + drop), fall: t });
      }
      return list;
    };
    rows.push(...fall(this.i0, -1).reverse());
    for (let i = this.i0; i <= this.i1; i++) rows.push({ ...this.path[i], y, fall: 0 });
    rows.push(...fall(this.i1, 1));

    const M = 10, pos = [], info = [], idx = [];
    // 水流以西敏橋為分水嶺向兩端流，接縫藏在橋下
    const split = this.nearestS(LAYOUT.westBridge.x, LAYOUT.westBridge.z);
    rows.forEach((r, i) => {
      for (let j = 0; j <= M; j++) {
        const u = (j / M) * 2 - 1;
        pos.push(r.x + r.lx * u * r.hw, r.y, r.z + r.lz * u * r.hw);
        info.push(u, Math.abs(r.s - split), r.fall);
        if (i < rows.length - 1 && j < M) {
          const a = i * (M + 1) + j, b = a + 1, c = a + M + 1, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('aInfo', new THREE.BufferAttribute(new Float32Array(info), 3));
    geo.setIndex(idx);
    const L = LAYOUT;
    const mat = new THREE.ShaderMaterial({
      uniforms: lib.uniforms, transparent: true, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec3 aInfo; uniform float uTime; varying vec3 vI, vW, vL;
        void main(){
          vI = aInfo; vec3 p = position;
          float calm = 1.0 - aInfo.z;
          p.y += (sin(aInfo.y * 1.6 - uTime * 2.2) + sin(p.x * 1.3 + uTime * 1.7)) * 0.045 * calm;
          vL = p; vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        uniform vec3 uWaterA, uWaterB; uniform float uSnow; uniform float uLights[${LIGHT_COUNT}];
        varying vec3 vI, vW, vL;
        float streak(vec2 c, float r){
          float d = length((vL.xz - c) * vec2(1.0, 0.55)) / r;
          return smoothstep(1.0, 0.1, d) * step(0.45, ldnNoise(vec2(vL.x * 1.1, vL.z * 5.0 + uTime * 1.6)));
        }
        void main(){
          float fall = step(0.001, vI.z), edge = abs(vI.x);
          float flow = vI.y - uTime * mix(1.5, 7.0, smoothstep(0.0, 0.3, vI.z));
          float n = ldnNoise(vec2(vI.x * 3.0, flow * 0.55));
          float n2 = ldnNoise(vec2(vI.x * 7.0 + 9.0, flow * mix(1.2, 0.35, fall)));
          vec3 c = mix(uWaterB, uWaterA, smoothstep(0.42, 0.47, n));
          vec3 foam = mix(uWaterA, vec3(1.0), 0.72) * (0.35 + 0.65 * max(uWaterA.g, uWaterA.b) * 1.3);
          float lines = smoothstep(0.045, 0.02, abs(n2 - 0.52)) * smoothstep(0.35, 0.6, n);
          float bank = smoothstep(0.90, 0.93, edge + (n2 - 0.5) * 0.12);
          c = mix(c, foam, max(lines * 0.75, bank * 0.8) * (1.0 - fall));
          // 瀑布：垂直水條，越往下越白、越透明，最後化為水霧
          float str = ldnNoise(vec2(vI.x * 9.0, flow * 0.16)) * 0.7 + n2 * 0.3;
          c = mix(c, mix(c, foam, smoothstep(0.45, 0.62, str) * 0.8 + vI.z * 0.3), fall);
          // 冬季浮冰
          float ice = smoothstep(0.52, 0.55, ldnNoise(vL.xz * 0.8 + vec2(uTime * 0.05)) + (edge - 0.5) * 0.3) * uSnow * (1.0 - fall);
          c = mix(c, vec3(0.78, 0.88, 0.98) * (0.4 + 0.6 * foam), ice * 0.85);
          // 夜間：地標燈光在河面拉出的碎光倒影
          float open = 1.0 - ice * 0.6;
          c += vec3(1.0, 0.56, 0.18) * streak(vec2(0.2, 6.6), 5.0) * uLights[0] * 0.75 * open;
          c += vec3(0.75, 0.25, 0.95) * streak(vec2(${(L.eye.x + 1.5).toFixed(1)}, 2.2), 6.0) * uLights[1] * 0.7 * open;
          c += vec3(0.25, 0.65, 1.0) * streak(vec2(${L.towerBridge.x.toFixed(1)}, ${L.towerBridge.z.toFixed(1)}), 6.5) * uLights[2] * 0.7 * open;
          float a = mix(1.0, smoothstep(1.0, 0.35, vI.z + (str - 0.5) * 0.5) * smoothstep(1.0, 0.86, edge + (str - 0.5) * 0.3), fall);
          gl_FragColor = vec4(ldnAtmosphere(c, vW), a);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1;
    return mesh;
  }
}

/* ------------------------------------------------------------------ */
/** 環島道路：封閉曲線，經塔橋與西敏橋兩度跨河；車流沿此移動 */
class Road {
  constructor(river) {
    const tb = LAYOUT.towerBridge, wb = LAYOUT.westBridge, G = 0.1;
    const on = (b, d, y) => [b.x + Math.cos(b.yaw) * d, y, b.z - Math.sin(b.yaw) * d];
    const pts = [
      on(tb, 8.4, G), [18.9, G, 10.4], [19.8, G, 7.2], [19.9, G, 1.6], [18.2, G, -4.5], [13, G, -9.8], [5, G, -11.6], [-2, G, -10],
      [-4.9, G, -4.8], on(wb, 6.4, G), on(wb, 3.5, wb.deckY), on(wb, -3.5, wb.deckY), on(wb, -6.6, G),
      [-5.4, G, 15.1], [-2.4, G, 16.1], on(tb, -8.4, G), on(tb, -5.6, tb.deckY), on(tb, -2, tb.deckY), on(tb, 2, tb.deckY), on(tb, 5.6, tb.deckY),
    ].map((p) => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    curve.arcLengthDivisions = 1200;
    this.length = curve.getLength();
    this.n = 420;
    this.path = [];
    for (let i = 0; i < this.n; i++) {
      const p = curve.getPointAt(i / this.n), t = curve.getTangentAt(i / this.n);
      const l = Math.hypot(t.x, t.z);
      this.path.push({ x: p.x, y: p.y, z: p.z, tx: t.x / l, tz: t.z / l, ty: t.y, lx: t.z / l, lz: -t.x / l,
        water: river.distance(p.x, p.z) < 0.15 });
    }
    this.bridgeS = this.nearestS(tb.x, tb.z);
    this.gap = 2.25; // 塔橋活動橋面半長，路面在此留空
  }

  distance(x, z) {
    let b = 1e9;
    for (const p of this.path) b = Math.min(b, Math.hypot(p.x - x, p.z - z));
    return b;
  }
  nearestS(x, z) {
    let b = 1e9, k = 0;
    this.path.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < b) { b = d; k = i; } });
    return (k / this.n) * this.length;
  }
  sample(s, out) {
    const f = (MathX.mod(s, this.length) / this.length) * this.n;
    const i = Math.floor(f) % this.n, k = f - Math.floor(f);
    const a = this.path[i], b = this.path[(i + 1) % this.n];
    for (const key of ['x', 'y', 'z', 'tx', 'ty', 'tz', 'lx', 'lz']) out[key] = MathX.lerp(a[key], b[key], k);
    return out;
  }

  build(b) {
    const tb = LAYOUT.towerBridge;
    const inGap = (i) => Math.hypot(this.path[i].x - tb.x, this.path[i].z - tb.z) < this.gap;
    const PAVE = '#e3cfae', TAR = '#5d6283', SIDE = '#c9ad8c';
    b.sweep(this.path, (i) => {
      const p = this.path[i], y = p.y, low = p.water ? y - 0.32 : -0.25;
      return [[1.45, low, SIDE], [1.45, y + 0.1, PAVE], [1.1, y + 0.1, PAVE], [1.1, y, TAR, SURFACE.ROAD],
        [-1.1, y, PAVE], [-1.1, y + 0.1, PAVE], [-1.45, y + 0.1, SIDE], [-1.45, low, SIDE]];
    }, { closed: true, skip: (i, j) => inGap(i) || inGap(j), ol: 0 });
    // 中線虛線
    const step = Math.floor(this.n / 74);
    for (let i = 0; i < this.n; i += step) {
      const p = this.path[i];
      if (inGap(i)) continue;
      b.add(Prim.box(), '#fdf3d6', { p: [p.x, p.y + 0.012, p.z], r: [0, Math.atan2(-p.tz, p.tx), Math.asin(p.ty)], s: [0.5, 0.03, 0.09], ol: 0, surface: SURFACE.ROAD });
    }
  }
}

/* ------------------------------------------------------------------ */
class Island {
  constructor(lib) {
    this.lib = lib;
    this.group = new THREE.Group();
    this.river = new River();
    this.road = new Road(this.river);
    this.halos = new HaloField();
    this.rng = createRng(1859); // 大笨鐘啟用年份
    this.blockers = [];         // 不可種樹的圓形區域 {x,z,r}
    this.leafScale = -1;

    this.group.add(this.buildTop(), this.buildCliff());
    this.group.add(this.river.buildWater(lib));
    this.buildStaticProps();
  }

  /** 島面高度：左後方有一座小山丘，河道下陷，邊緣圓潤下垂 */
  height(x, z) {
    const hill = 1.9 * Math.exp(-((x + 15.2) ** 2 + (z + 10.2) ** 2) / 13);
    const lip = -0.55 * MathX.smooth(0.955, 1, islandFrac(x, z));
    return hill + lip;
  }

  buildTop() {
    const R = 74, S = 200, pos = [0, 0, 0], idx = [];
    for (let i = 1; i <= R; i++) {
      for (let j = 0; j < S; j++) {
        const th = (j / S) * TAU, r = (islandRadius(th) * i) / R;
        const x = Math.cos(th) * r, z = Math.sin(th) * r;
        const cut = MathX.smooth(0.42, 0.02, this.river.distance(x, z)); // 過渡帶藏在河堤下方
        pos.push(x, MathX.lerp(this.height(x, z), -1.5, cut), z);
        const a = 1 + (i - 1) * S + j, b = 1 + (i - 1) * S + ((j + 1) % S);
        if (i === 1) idx.push(0, b, a);
        else idx.push(a - S, b - S, a, b - S, b, a);
      }
    }
    this.edgeY = Array.from({ length: S }, (_, j) => pos[(1 + (R - 1) * S + j) * 3 + 1]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return this.surfaceMesh(geo, SURFACE.GRASS, false);
  }

  /** 倒錐狀岩壁：極座標高度場 + 尖塔狀起伏，平面著色呈現切面感 */
  buildCliff() {
    const R = 24, S = 100, pos = [], idx = [];
    for (let i = 0; i <= R; i++) {
      const rho = 1 - i / R; // 1 = 島緣, 0 = 島底中心
      for (let j = 0; j < S; j++) {
        const th = (j / S) * TAU, r = islandRadius(th) * rho;
        const x = Math.cos(th) * r, z = Math.sin(th) * r;
        const ridge = 1 - Math.abs(noise2(x * 0.2 + 20, z * 0.2 + 5) * 2 - 1);
        const profile = 0.42 * (1 - rho ** 12) + 0.58 * (1 - rho ** 2.1);
        const jag = (noise2(x * 0.7 + 3, z * 0.7) - 0.5) * 1.7 * Math.min(1, i / 3);
        const top = this.edgeY[(j * 2) % this.edgeY.length];
        pos.push(x * (i === 0 ? 1.004 : 1), top - 13.5 * profile * (0.66 + 0.55 * ridge) - (i ? jag : 0), z);
        if (i < R) {
          const a = i * S + j, b = i * S + ((j + 1) % S);
          idx.push(a, b, a + S, b, b + S, a + S);
        }
      }
    }
    const src = new THREE.BufferGeometry();
    src.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    src.setIndex(idx);
    const geo = src.toNonIndexed();
    geo.computeVertexNormals();
    src.dispose();
    return this.surfaceMesh(geo, SURFACE.CLIFF, false);
  }

  /** 為自訂地形補齊共用 shader 需要的屬性 */
  surfaceMesh(geo, surface, outline) {
    const n = geo.attributes.position.count;
    const fx = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) fx[i * 3 + 2] = surface;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aFx', new THREE.BufferAttribute(fx, 3));
    return this.lib.mesh(geo, { outline });
  }

  block(x, z, r) { this.blockers.push({ x, z, r }); }

  /** 所有靜態街景合併為單一網格 */
  buildStaticProps() {
    const b = new GeometryBuilder();
    const { i0, i1, path } = this.river;
    // 河堤（Victoria Embankment）
    const STONE = '#e9d8bb', wall = '#c5ad93';
    const seg = path.slice(i0, i1 + 1);
    b.sweep(seg, (i) => { const h = seg[i].hw; return [[h + 0.5, -0.4, wall], [h + 0.5, 0.17, STONE], [h, 0.17, wall], [h, -1.5, wall]]; }, { ol: 0.6 });
    b.sweep(seg, (i) => { const h = seg[i].hw; return [[-h, -1.5, wall], [-h, 0.17, STONE], [-h - 0.5, 0.17, wall], [-h - 0.5, -0.4, wall]]; }, { ol: 0.6 });

    this.road.build(b);
    this.buildWestminsterBridge(b);
    this.placeStreetFurniture(b);
    this.placeTrees(b);
    this.staticBuilder = b;
  }

  /** 由 main.js 在所有地標登記 blockers／街屋之後呼叫 */
  finish() {
    this.group.add(this.lib.mesh(this.staticBuilder.build()));
    this.group.add(this.halos.build(this.lib));
    this.staticBuilder = null;
  }

  buildWestminsterBridge(b) {
    const w = LAYOUT.westBridge, GREEN = '#5fae7b', DARK = '#3f8560';
    b.push(w.x, 0, w.z, w.yaw);
    for (const side of [-1, 1]) {
      const z = side * 1.5;
      for (let k = -1; k <= 1; k++) b.arch(2.35, 1.45, 0.18, 1.95, 1.12, k * 2.35, -0.75, z, GREEN);
      b.box(7.4, 0.12, 0.26, 0, 0.98, z, '#f1e6c8');
      for (let k = -3; k <= 3; k++) b.box(0.12, 0.3, 0.12, k * 1.17, 0.7, z * 1.03, DARK, { ol: 0 });
      for (const k of [-1.18, 1.18]) {
        b.box(0.5, 1.9, 0.55, k, -0.9, z, '#d8cbb0');
        this.lamp(b, k, 1.0, z, 0.9);
      }
    }
    b.pop();
  }

  /** 街燈：燈桿併入靜態網格，光暈登記到 HaloField */
  lamp(b, x, y, z, h = 1.35, group = LIGHT.STREET) {
    b.cyl(0.035, 0.06, h, x, y, z, '#2f3557', { seg: 6 });
    b.sphere(0.13, x, y + h + 0.08, z, '#fff2cf', { seg: 8, glow: '#ffbf5e', group, gi: 1.2 });
    b.cyl(0.02, 0.13, 0.1, x, y + h + 0.17, z, '#2f3557', { seg: 6 });
    const p = new THREE.Vector3(x, y + h + 0.08, z).applyMatrix4(b.stack[b.stack.length - 1]);
    this.halos.add(p.x, p.y, p.z, '#ffa947', 2.3, group, 0.55);
  }

  phoneBox(b, x, z, ry) {
    const RED = '#e0322f', G = { glow: '#ffd28a', group: LIGHT.STREET, gi: 0.9, ol: 0, surface: SURFACE.NO_SNOW };
    b.push(x, 0, z, ry);
    b.box(0.62, 0.1, 0.62, 0, 0.02, 0, '#8d2230');
    b.box(0.54, 1.25, 0.54, 0, 0.1, 0, RED);
    for (let k = 0; k < 4; k++) {
      b.push(0, 0, 0, (k * Math.PI) / 2);
      for (const dx of [-0.11, 0.11]) for (let j = 0; j < 3; j++) b.box(0.17, 0.24, 0.02, dx, 0.27 + j * 0.28, 0.27, '#d9f1f5', G);
      b.box(0.42, 0.09, 0.02, 0, 1.17, 0.272, '#fff7e2', G);
      b.pop();
    }
    b.box(0.6, 0.07, 0.6, 0, 1.35, 0, RED);
    b.sphere(0.34, 0, 1.38, 0, RED, { half: true, s: [0.95, 0.5, 0.95], seg: 10 });
    b.pop();
    this.halos.add(x, 0.8, z, '#ff9a4a', 1.7, LIGHT.STREET, 0.35);
    this.block(x, z, 0.9);
  }

  placeStreetFurniture(b) {
    // 沿道路與河堤佈燈
    const L = this.road.length;
    for (let s = 2; s < L - 2; s += 6.2) {
      const p = this.road.sample(s, {});
      if (this.river.distance(p.x, p.z) < 2.6) continue;
      const side = Math.round(s / 6.2) % 2 ? 1 : -1;
      this.lamp(b, p.x + p.lx * 1.3 * side, p.y + 0.08, p.z + p.lz * 1.3 * side);
    }
    this.phoneBox(b, -1.5, 3.0, 0.2);
    this.phoneBox(b, -2.9, 18.2, 0.1);
    this.phoneBox(b, 15.2, 15.0, -0.4);
    this.phoneBox(b, -8.9, -4.2, 1.2);

    // 納爾遜紀念柱
    const nx = 14.6, nz = 4.2, S = '#e6d9c4';
    b.box(2.6, 0.18, 2.6, nx, 0, nz, '#d2c0a6').box(1.9, 0.2, 1.9, nx, 0.18, nz, S).box(1.0, 1.0, 1.0, nx, 0.38, nz, S);
    b.cyl(0.27, 0.33, 4.2, nx, 1.38, nz, S, { seg: 12 }).taper(0.5, 0.5, 0.25, 1.4, nx, 5.55, nz, S);
    b.cyl(0.13, 0.2, 0.62, nx, 5.8, nz, '#7d8a99', { seg: 8 }).sphere(0.13, nx, 6.5, nz, '#7d8a99', { seg: 8 });
    b.box(0.34, 0.08, 0.16, nx, 6.58, nz, '#5f6b7c');
    for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      b.box(0.62, 0.22, 0.3, nx + dx * 0.98, 0.2, nz + dz * 0.98, S);
      b.box(0.5, 0.18, 0.2, nx + dx * 0.98, 0.42, nz + dz * 0.98, '#c98f3d').sphere(0.14, nx + dx * 1.17, 0.68, nz + dz * 0.98, '#dba04a', { seg: 7 });
    }
    this.block(nx, nz, 2.1);
    // 圓形樹籬，四季常青
    for (const [x, z, r] of [[2.6, 5.0, 0.42], [3.5, 5.3, 0.34], [4.4, 5.5, 0.42], [8.6, 7.1, 0.4], [9.4, 7.6, 0.32], [-9.5, 11.6, 0.42], [-17.8, 11.6, 0.4], [12.4, 5.6, 0.36], [12.3, 2.8, 0.36], [16.9, 5.6, 0.36], [16.9, 2.8, 0.36]]) {
      b.sphere(r, x, r * 0.72, z, '#3f8f58', { seg: 10 });
    }
  }

  placeTrees(b) {
    // 先登記地標佔地，再以拒絕取樣散佈樹木
    const B = [[0, 0, 3.2], [6.8, 0, 2.6], [3.6, 0.2, 2.4], [11.2, 0, 2.6], [8.2, -6, 4.2], [LAYOUT.eye.x, LAYOUT.eye.z, 3.4],
      [LAYOUT.eye.x - 3.6, LAYOUT.eye.z, 2.2], [LAYOUT.eye.x + 3.6, LAYOUT.eye.z, 2.2], [LAYOUT.eye.x, LAYOUT.eye.z + 4.6, 2.6], [LAYOUT.eye.x - 4.8, LAYOUT.eye.z + 1.8, 1.4], [-2.2, 12.6, 2.6], [-2.2, 14.6, 1.4], [15.4, -13.2, 2.3], [11.9, -15.9, 1.8],
      [-9.2, -8.8, 1.9], [-9.2, -6.2, 1.9], [-9.2, -11.4, 1.9], [0.4, -6, 1.4]];
    for (let x = -7; x <= 9; x += 2) B.push([x, -15.6, 1.9]);
    B.forEach((q) => this.block(...q));

    const rng = this.rng, spots = [];
    let guard = 0;
    while (spots.length < 66 && guard++ < 6000) {
      const th = rng() * TAU, r = Math.sqrt(rng()) * 0.93;
      const R = islandRadius(th) * r, x = Math.cos(th) * R, z = Math.sin(th) * R;
      if (this.river.distance(x, z) < 1.15 || this.road.distance(x, z) < 2.15) continue;
      if (this.blockers.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 0.35)) continue;
      if (spots.some((q) => Math.hypot(q.x - x, q.z - z) < 1.75)) continue;
      spots.push({ x, z, s: 0.8 + rng() * 0.45, pine: rng() < 0.24, ry: rng() * TAU });
    }
    const blobs = [];
    for (const t of spots) {
      const y = this.height(t.x, t.z) - 0.04;
      b.push(t.x, y, t.z, t.ry, t.s);
      if (t.pine) {
        b.cyl(0.1, 0.14, 0.5, 0, 0, 0, '#7a4a36', { seg: 6 });
        for (let k = 0; k < 3; k++) b.cyl(0.02, 0.82 - k * 0.2, 0.95, 0, 0.4 + k * 0.58, 0, k % 2 ? '#2f8563' : '#287556', { seg: 9 });
      } else {
        const BARK = '#7b4c3a';
        b.cyl(0.09, 0.16, 1.15, 0, 0, 0, BARK, { seg: 6 });
        const tips = [[0.5, 1.75, 0.15], [-0.42, 1.85, 0.25], [0.05, 2.15, -0.35], [0.0, 2.35, 0.12]];
        for (const q of tips) b.beam([0, 0.95, 0], q, 0.085, BARK, { round: true });
        b.beam([0.28, 1.4, 0.08], [0.72, 1.6, -0.2], 0.05, BARK, { round: true }).beam([-0.22, 1.42, 0.13], [-0.7, 1.55, 0.0], 0.05, BARK, { round: true });
        const tree = rng();
        for (const [dx, dy, dz, r] of [[0, 2.15, 0, 0.78], [0.55, 1.75, 0.18, 0.56], [-0.52, 1.8, 0.24, 0.58], [0.06, 1.75, -0.5, 0.55]]) {
          const c = Math.cos(t.ry), s = Math.sin(t.ry);
          blobs.push({ x: t.x + (dx * c + dz * s) * t.s, y: y + dy * t.s, z: t.z + (-dx * s + dz * c) * t.s,
            r: r * t.s * (0.92 + rng() * 0.16), rnd: MathX.clamp(tree * 0.86 + rng() * 0.14, 0, 0.999), ry: rng() * TAU });
        }
      }
      b.pop();
    }
    this.buildFoliage(blobs);
  }

  /** 樹冠：InstancedMesh；葉量改變時才重寫矩陣（冬季縮為零，露出覆雪枝幹） */
  buildFoliage(blobs) {
    const base = Prim.prepare(new THREE.IcosahedronGeometry(1, 2));
    const n = base.count, pos = base.position.slice();
    for (let i = 0; i < n; i++) {
      const a = i * 3, k = 0.93 + 0.17 * noise2(pos[a] * 2.4 + 10 + pos[a + 2], pos[a + 1] * 2.4 + 10);
      pos[a] *= k; pos[a + 1] *= k * 0.92; pos[a + 2] *= k;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(base.smooth, 3));
    geo.setAttribute('aOut', new THREE.BufferAttribute(base.smooth.slice(), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aFx', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(new Float32Array(blobs.map((q) => q.rnd)), 1));
    this.blobs = blobs;
    this.foliage = this.lib.instanced(geo, blobs.length, { material: this.lib.foliage });
    this.group.add(this.foliage);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._up = new THREE.Vector3(0, 1, 0);
    this.setLeafScale(1);
  }

  setLeafScale(v) {
    if (Math.abs(v - this.leafScale) < 0.002) return;
    this.leafScale = v;
    this.foliage.visible = v > 0.01;
    this.blobs.forEach((q, i) => {
      const local = MathX.smooth(q.rnd * 0.35, q.rnd * 0.35 + 0.65, v); // 每棵樹落葉的先後不同
      this._m.compose(this._p.set(q.x, q.y, q.z), this._q.setFromAxisAngle(this._up, q.ry), this._s.setScalar(Math.max(0.0001, q.r * local)));
      this.foliage.setMatrixAt(i, this._m);
    });
    this.foliage.instanceMatrix.needsUpdate = true;
  }

  /** 漂浮：上下起伏 + 極輕微傾斜，兩者週期互質避免機械感 */
  update(time) {
    this.group.position.y = Math.sin(time * 0.85) * 0.5;
    this.group.rotation.z = Math.sin(time * 0.53) * 0.009;
    this.group.rotation.x = Math.sin(time * 0.41 + 1) * 0.007;
    this.lib.uniforms.uIslandY.value = this.group.position.y;
  }
}
