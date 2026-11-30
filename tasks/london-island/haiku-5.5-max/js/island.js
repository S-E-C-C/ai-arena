/* =============================================================================
 * island.js — 浮空島 Island：地形、岩體、泰晤士河、道路、房屋、樹木、花朵、公車
 * -----------------------------------------------------------------------------
 * 座標：島的中心為原點，草地頂面 y≈0，岩體向下延伸到 ROCK_BOTTOM。
 * 整座島放在 this.root 底下，root 會做上下浮動與輕微搖擺（見 update）。
 * 大笨鐘 / 倫敦眼 / 塔橋等地標由 landmarks.js 建立，並掛在同一個 root 底下。
 * ========================================================================== */
'use strict';

/** 地標與街景的固定配置（世界座標）。修改這裡即可整體調整佈局。 */
const LAYOUT = Object.freeze({
  bigBen: { x: 0, z: 0 },
  eye: { x: -7.6, z: 0.2 },
  bridge: { x: 6.2, z: 5.5 },         // 橋的中心；兩座橋塔位於 x ± 3.6
  gherkin: { x: 8.9, z: -5.4 },
  shard: { x: -8.9, z: -6.2 },
  stPauls: { x: 2.2, z: -9.4 },
  bus: { radius: 12.4 },               // 環形車道的中心半徑
  houses: [
    { x: -4.4, z: -10.0, w: 1.3, h: 1.5, c: 0 },
    { x: -2.9, z: -10.6, w: 1.2, h: 1.8, c: 1 },
    { x: -5.7, z: -8.3, w: 1.2, h: 1.3, c: 2 },
    { x: -4.0, z: 9.3, w: 1.3, h: 1.4, c: 3 },
    { x: -2.5, z: 10.1, w: 1.2, h: 1.7, c: 0 },
    { x: -5.4, z: 8.4, w: 1.2, h: 1.3, c: 1 },
    { x: 10.2, z: 0.6, w: 1.3, h: 1.6, c: 2 },
    { x: 10.4, z: -2.6, w: 1.2, h: 1.9, c: 0 },
  ],
  phoneBooths: [{ x: 2.9, z: -2.6 }, { x: -3.2, z: 2.4 }],
});

/** 泰晤士河：河道中心線 x = centerX(z)，寬度 2·halfWidth */
const RIVER = Object.freeze({
  halfWidth: 1.25,
  zMin: -10.5,
  zMax: 10.5,
  centerX(z) { return 5.6 + 0.9 * Math.sin(0.35 * z); },
  /** 中心線對 z 的斜率 dx/dz，用來算河道的法線方向 */
  slope(z) { return 0.9 * 0.35 * Math.cos(0.35 * z); },
});

/** 島上地形的高度函式（連續、可重現）。地標與樹木都用它來決定自己的 y。 */
function islandHeight(x, z) {
  const r = Math.sqrt(x * x + z * z);
  // 中央（大笨鐘廣場）與邊緣（環形車道）保持平坦，只有中間環帶起伏
  const hillMask = MathUtil.smoothstep(4.0, 7.0, r) * (1 - MathUtil.smoothstep(9.2, 11.0, r));
  // 河道兩側保持平坦，讓河水與河岸貼合
  const riverMask = MathUtil.smoothstep(1.7, 3.4, Math.abs(x - RIVER.centerX(z)));
  const n = valueNoise2(x * 0.21 + 3.1, z * 0.21 - 7.7, 11) * 0.7
          + valueNoise2(x * 0.55, z * 0.55 + 2.0, 23) * 0.3;
  return n * 0.85 * hillMask * riverMask;
}

/** 判斷某點是否落在河道或地標範圍內（用於隨機散佈樹木與花朵時避開） */
function isBlockedPoint(x, z, circles) {
  if (Math.abs(x - RIVER.centerX(z)) < 2.4) return true;
  for (const c of circles) {
    const dx = x - c.x, dz = z - c.z;
    if (dx * dx + dz * dz < c.r * c.r) return true;
  }
  return false;
}

/** 建立需要避開的圓形區域（地標底座、房屋、電話亭…） */
function buildAvoidCircles() {
  const list = [
    { x: 0, z: 0, r: 4.0 },
    { x: LAYOUT.eye.x, z: LAYOUT.eye.z, r: 3.6 },
    { x: LAYOUT.bridge.x - 3.6, z: LAYOUT.bridge.z, r: 1.5 },
    { x: LAYOUT.bridge.x + 3.6, z: LAYOUT.bridge.z, r: 1.5 },
    { x: LAYOUT.gherkin.x, z: LAYOUT.gherkin.z, r: 1.6 },
    { x: LAYOUT.shard.x, z: LAYOUT.shard.z, r: 1.5 },
    { x: LAYOUT.stPauls.x, z: LAYOUT.stPauls.z, r: 2.0 },
  ];
  for (const h of LAYOUT.houses) list.push({ x: h.x, z: h.z, r: 1.4 });
  for (const p of LAYOUT.phoneBooths) list.push({ x: p.x, z: p.z, r: 0.8 });
  return list;
}

/** 浮空島本體 */
class Island {
  constructor(scene, mats) {
    this.mats = mats;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.time = 0;
    this._rng = createRng(CONFIG.SEED);
    this._avoid = buildAvoidCircles();
    this._profile = [];
    this._trees = [];
    this._flowerPos = [];
    this._bloomShown = -1;
    this._buildMaterials();
    this._buildTerrain();
    this._buildRock();
    this._buildRiverAndRoads();
    this._buildStreetscape();
    this._buildTrees();
    this._buildFlowers();
    this._buildBuses();
  }

  /** 島上任意位置的地面高度（地標與樹木用它決定底座的 y） */
  heightAt(x, z) { return islandHeight(x, z); }

  _buildMaterials() {
    const m = this.mats;
    this.grassMat = m.make(0xffffff, { vertexColors: true });   // 顏色 = 季節色 × 頂點雜訊
    this.rockMat = m.make(0xffffff, { vertexColors: true });    // 岩體頂點色
    this.rockPlainMat = m.toon(PALETTE.rock);                   // 無頂點色的岩石（鐘乳石）
    this.foliageMat = m.make(0xffffff, { flat: true });         // 樹冠：季節色、可變
    this.waterMat = m.make(PALETTE.river, { vertexColors: true, side: THREE.DoubleSide });
    this.plazaMat = m.make(PALETTE.plaza);
    this.plazaMat.polygonOffset = true;
    this.plazaMat.polygonOffsetFactor = -2;
    this.roadMat = m.make(PALETTE.roadGrey);
    this.roadMat.polygonOffset = true;
    this.roadMat.polygonOffsetFactor = -2;
    this.edgeMat = m.toon(PALETTE.riverEdge);
    this.trunkMat = m.toon(PALETTE.trunk);
    this.postMat = m.toon(PALETTE.postDark);
    this.phoneMat = m.toon(PALETTE.phoneRed);
    this.busMat = m.toon(PALETTE.bus);
    this.busRoofMat = m.toon(PALETTE.busRoof);
    this.tyreMat = m.toon(PALETTE.tyre);
    this.busGlassMat = m.lamp(PALETTE.busGlass, 0xffd27a, 1.1);     // 夜間車窗發光
    this.lampHeadMat = m.lamp(0xfff3cf, 0xffd27a, 1.8);             // 路燈燈罩發光
    this.houseWindowMat = m.lamp(0x2c3a4d, 0xffc86b, 1.1);          // 房屋窗戶發光
    this.houseMats = [m.toon(PALETTE.brick), m.toon(PALETTE.cream), m.toon(PALETTE.sage), m.toon(PALETTE.blueHouse)];
    this.roofMat = m.toon(PALETTE.roof);
  }

  /* ---------------------------------------------------------------- 地形 */
  /** 極座標網格的草地頂面：頂點高度由 heightAt 決定，頂點色帶輕微明暗雜訊 */
  _buildTerrain() {
    const R = CONFIG.ISLAND_RADIUS, N = 26, M = 120;
    const count = (N + 1) * M;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    let v = 0;
    for (let k = 0; k <= N; k++) {
      const rr = R * (k / N);
      for (let j = 0; j < M; j++) {
        const th = (j / M) * Math.PI * 2;
        const x = Math.cos(th) * rr, z = Math.sin(th) * rr;
        pos[v * 3] = x;
        pos[v * 3 + 1] = this.heightAt(x, z);
        pos[v * 3 + 2] = z;
        const shade = 0.93 + 0.07 * valueNoise2(x * 0.9, z * 0.9, 5);
        col[v * 3] = shade; col[v * 3 + 1] = shade; col[v * 3 + 2] = shade;
        v++;
      }
    }
    // 三角形繞序：(a,b,c)、(b,d,c)，法線朝上（+Y）
    const idx = [];
    for (let k = 0; k < N; k++) {
      for (let j = 0; j < M; j++) {
        const a = k * M + j, b = k * M + ((j + 1) % M);
        const c = (k + 1) * M + j, d = (k + 1) * M + ((j + 1) % M);
        idx.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.grass = new THREE.Mesh(geo, this.grassMat);
    this.grass.receiveShadow = true;
    this.root.add(this.grass);
  }

  /** 岩體：旋轉剖面（LatheGeometry）＋ 頂點扭曲 ＋ 頂點色（土→岩→深色），底部再加鐘乳石 */
  _buildRock() {
    const prof = [
      [0.0, -16.5], [0.9, -15.6], [2.3, -14.4], [4.2, -12.8], [6.6, -10.5],
      [9.0, -8.0], [11.0, -5.4], [12.9, -2.9], [14.1, -1.2], [14.7, -0.35], [14.5, 0.0],
    ];
    this._profile = prof;
    const pts = prof.map((p) => new THREE.Vector2(p[0], p[1]));
    const geo = new THREE.LatheGeometry(pts, 64);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const soil = new THREE.Color(PALETTE.soil);
    const rock = new THREE.Color(PALETTE.rock);
    const deep = new THREE.Color(PALETTE.rockDark);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const th = Math.atan2(z, x);
      // 頂部（y≈0）不變形，確保和草地邊緣接得上；越往下扭曲越大，形成自然的岩層
      const w = MathUtil.smoothstep(0.0, -4.0, y);
      const f = 1 + 0.07 * w * valueNoise2(Math.cos(th) * 1.6 + y * 0.2, Math.sin(th) * 1.6 - y * 0.2, 31);
      pos.setXYZ(i, x * f, y, z * f);
      tmp.lerpColors(soil, rock, MathUtil.smoothstep(-1.2, -2.6, y));
      tmp.lerp(deep, MathUtil.smoothstep(-9.0, -15.0, y));
      const shade = 0.92 + 0.08 * valueNoise2(Math.cos(th) * 2.4, y * 0.5, 41);
      colors[i * 3] = tmp.r * shade;
      colors[i * 3 + 1] = tmp.g * shade;
      colors[i * 3 + 2] = tmp.b * shade;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.rock = new THREE.Mesh(geo, this.rockMat);
    this.rock.castShadow = true;
    this.rock.receiveShadow = true;
    this.root.add(this.rock);

    // 鐘乳石：倒錐形，頂端藏在岩體裡，尖端朝下
    const batch = new StaticBatch();
    const coneGeo = new THREE.ConeGeometry(0.6, 1, 6);
    const rng = createRng(CONFIG.SEED + 3);
    for (let i = 0; i < 9; i++) {
      const th = rng() * Math.PI * 2;
      const rad = 4.5 + rng() * 7.0;
      const x = Math.cos(th) * rad, z = Math.sin(th) * rad;
      const yTop = this._profileY(rad) + 0.3;
      const h = 1.6 + rng() * 2.6;
      const rr = 0.45 + rng() * 0.45;
      batch.put(coneGeo, this.rockPlainMat, x, yTop - h / 2, z, Math.PI, 0, 0, rr / 0.6, h, rr / 0.6);
    }
    batch.build(this.root);
  }

  /** 剖面線上，半徑 r 處的底面高度（線性內插） */
  _profileY(r) {
    const P = this._profile;
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1];
      if (r >= a[0] && r <= b[0]) {
        const t = (r - a[0]) / Math.max(1e-6, b[0] - a[0]);
        return a[1] + (b[1] - a[1]) * t;
      }
    }
    return P[0][1];
  }

  /* ----------------------------------------------- 河流 / 廣場 / 環形車道 */
  /**
   * 沿河道建立一條帶狀幾何（每列兩個頂點：左岸、右岸）。
   * 回傳 { geo, base }，base 保存每個頂點的 (x,z)，供每幀計算波浪時使用。
   */
  _ribbon(halfWidth) {
    const segs = 44;
    const rows = segs + 1;
    const pos = new Float32Array(rows * 2 * 3);
    const col = new Float32Array(rows * 2 * 3);
    const base = new Float32Array(rows * 2 * 2);
    for (let i = 0; i < rows; i++) {
      const z = RIVER.zMin + (RIVER.zMax - RIVER.zMin) * (i / segs);
      const cx = RIVER.centerX(z);
      const dx = RIVER.slope(z);
      let nx = 1, nz = -dx;               // 河道法線（XZ 平面）
      const nl = Math.hypot(nx, nz);
      nx /= nl; nz /= nl;
      const li = 2 * i, ri = 2 * i + 1;
      base[li * 2] = cx + nx * halfWidth;  base[li * 2 + 1] = z + nz * halfWidth;
      base[ri * 2] = cx - nx * halfWidth;  base[ri * 2 + 1] = z - nz * halfWidth;
      for (const v of [li, ri]) {
        pos[v * 3] = base[v * 2];
        pos[v * 3 + 1] = 0.1;
        pos[v * 3 + 2] = base[v * 2 + 1];
        col[v * 3] = 1; col[v * 3 + 1] = 1; col[v * 3 + 2] = 1;
      }
    }
    const idx = [];
    for (let i = 0; i < segs; i++) {
      const a = 2 * i, b = 2 * i + 1, c = 2 * i + 2, d = 2 * i + 3;
      idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return { geo, base };
  }

  /**
   * 河岸石緣：只在河水兩側各留一條窄帶（innerHW..outerHW），不覆蓋河面，
   * 避免與每幀波動的河水發生 z-fighting。
   */
  _bandGeometry(innerHW, outerHW, y) {
    const segs = 44, rows = segs + 1;
    const pos = new Float32Array(rows * 4 * 3); // 每列 4 個頂點：左外、左內、右內、右外
    const idx = [];
    const setV = (v, x, z) => { pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z; };
    for (let i = 0; i < rows; i++) {
      const z = RIVER.zMin + (RIVER.zMax - RIVER.zMin) * (i / segs);
      const cx = RIVER.centerX(z);
      const dx = RIVER.slope(z);
      let nx = 1, nz = -dx;
      const nl = Math.hypot(nx, nz);
      nx /= nl; nz /= nl;
      const b = i * 4;
      setV(b, cx + nx * outerHW, z + nz * outerHW);
      setV(b + 1, cx + nx * innerHW, z + nz * innerHW);
      setV(b + 2, cx - nx * innerHW, z - nz * innerHW);
      setV(b + 3, cx - nx * outerHW, z - nz * outerHW);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 4, c = (i + 1) * 4;
      idx.push(a, a + 1, c, a + 1, c + 1, c);          // 左帶（法線朝上）
      idx.push(a + 2, a + 3, c + 2, a + 3, c + 3, c + 2); // 右帶（法線朝上）
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  _buildRiverAndRoads() {
    // 河岸石緣（靜態）與河水（每幀波動）
    const edgeMesh = new THREE.Mesh(this._bandGeometry(RIVER.halfWidth, RIVER.halfWidth + 0.28, 0.05), this.edgeMat);
    edgeMesh.receiveShadow = true;
    this.root.add(edgeMesh);

    const water = this._ribbon(RIVER.halfWidth);
    this._water = water;
    this.river = new THREE.Mesh(water.geo, this.waterMat);
    this.river.receiveShadow = true;
    this.root.add(this.river);

    // 廣場（大笨鐘前的石板）
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(3.7, 56), this.plazaMat);
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = 0.03;
    plaza.receiveShadow = true;
    this.root.add(plaza);

    // 環形車道（公車行駛的路線）
    const road = new THREE.Mesh(new THREE.RingGeometry(11.9, 12.9, 128), this.roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.y = 0.035;
    road.receiveShadow = true;
    this.root.add(road);
  }

  /** 河水每幀更新：兩組正弦波疊加成頂點高度，並微調頂點亮度做出粼光 */
  _updateWater(t) {
    const pos = this._water.geo.attributes.position;
    const col = this._water.geo.attributes.color;
    const base = this._water.base;
    const count = pos.count;
    for (let v = 0; v < count; v++) {
      const bx = base[v * 2], bz = base[v * 2 + 1];
      const wave = 0.05 * Math.sin(bz * 1.4 - t * 2.2 + bx * 0.8)
                 + 0.03 * Math.sin(bz * 3.1 + t * 3.3 - bx * 1.3);
      pos.setY(v, 0.1 + wave);   // 基準高度 0.1：最低的波谷仍高於草地，不會穿入地面
      const shine = 0.94 + 0.1 * Math.sin(bz * 2.0 - t * 2.8 + bx);
      col.setXYZ(v, shine, shine, shine);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  /* ----------------------------------------------- 街景：房屋 / 路燈 / 電話亭 */
  _buildStreetscape() {
    const batch = new StaticBatch();
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const roofGeo = new THREE.ConeGeometry(1, 1, 4);   // 四角錐屋頂，底面半徑 1、高 1
    const winGeo = new THREE.BoxGeometry(0.22, 0.3, 0.05);
    for (const h of LAYOUT.houses) {
      const y0 = this.heightAt(h.x, h.z);
      batch.put(boxGeo, this.houseMats[h.c], h.x, y0 + h.h / 2, h.z, 0, 0, 0, h.w, h.h, h.w);
      const R = h.w * 0.5 * Math.SQRT2 * 1.04;          // 讓四角錐的方形底面剛好蓋住牆
      batch.put(roofGeo, this.roofMat, h.x, y0 + h.h + 0.45, h.z, 0, Math.PI / 4, 0, R, 0.9, R);
      for (const sx of [-0.25, 0.25]) {                  // 正面兩扇窗（夜間會亮）
        batch.put(winGeo, this.houseWindowMat, h.x + sx * h.w, y0 + h.h * 0.5, h.z + h.w / 2 + 0.02);
      }
    }

    // 路燈：大笨鐘廣場一圈 + 環形車道外側一圈（避開河道）
    const lamps = [];
    for (let i = 0; i < 8; i++) {
      const th = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(th) * 4.6, z = Math.sin(th) * 4.6;
      if (Math.abs(x - RIVER.centerX(z)) < 2.4) continue;
      lamps.push([x, z]);
    }
    for (let i = 0; i < 12; i++) {
      const th = (i / 12) * Math.PI * 2;
      lamps.push([Math.cos(th) * 13.5, Math.sin(th) * 13.5]);
    }
    const postGeo = new THREE.CylinderGeometry(0.05, 0.07, 1, 6);
    const headGeo = new THREE.SphereGeometry(0.16, 10, 8);
    for (const [x, z] of lamps) {
      const y0 = this.heightAt(x, z);
      batch.put(postGeo, this.postMat, x, y0 + 0.65, z, 0, 0, 0, 1, 1.3, 1);
      batch.put(headGeo, this.lampHeadMat, x, y0 + 1.36, z);
    }

    // 紅色電話亭
    for (const p of LAYOUT.phoneBooths) {
      const y0 = this.heightAt(p.x, p.z);
      batch.put(boxGeo, this.phoneMat, p.x, y0 + 0.48, p.z, 0, 0, 0, 0.5, 0.96, 0.5);
      batch.put(boxGeo, this.postMat, p.x, y0 + 0.98, p.z, 0, 0, 0, 0.58, 0.07, 0.58);
    }
    batch.build(this.root);
  }

  /* ----------------------------------------------- 樹木 / 花朵 */
  /** 隨機散佈（可重現）：在環形區域內取點，避開河道與地標，並保持最小間距 */
  _scatter(count, rMin, rMax, minSep, rng) {
    const out = [];
    let tries = 0;
    while (out.length < count && tries < count * 200) {
      tries++;
      const th = rng() * Math.PI * 2;
      const r = Math.sqrt(MathUtil.lerp(rMin * rMin, rMax * rMax, rng()));
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      if (isBlockedPoint(x, z, this._avoid)) continue;
      let ok = true;
      for (const p of out) {
        const dx = p.x - x, dz = p.z - z;
        if (dx * dx + dz * dz < minSep * minSep) { ok = false; break; }
      }
      if (ok) out.push({ x: x, z: z });
    }
    return out;
  }

  /** 樹：樹幹併入靜態批次；樹冠為獨立 Mesh（季節會改變大小與顏色） */
  _buildTrees() {
    const batch = new StaticBatch();
    const trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 1, 6);
    const crownGeo = new THREE.IcosahedronGeometry(1, 0);
    const spots = this._scatter(16, 5.0, 10.8, 1.7, this._rng);
    for (const s of spots) {
      const y0 = this.heightAt(s.x, s.z);
      const trunkH = 0.9 + this._rng() * 0.4;
      batch.put(trunkGeo, this.trunkMat, s.x, y0 + trunkH / 2, s.z, 0, 0, 0, 1, trunkH, 1);
      const blobs = 2;
      for (let b = 0; b < blobs; b++) {
        const size = 0.8 + this._rng() * 0.45;
        const mesh = new THREE.Mesh(crownGeo, this.foliageMat);
        mesh.position.set(
          s.x + (b === 0 ? 0 : (this._rng() - 0.5) * 0.7),
          y0 + trunkH + size * (0.55 + b * 0.45),
          s.z + (b === 0 ? 0 : (this._rng() - 0.5) * 0.7));
        mesh.scale.set(size, size * 0.88, size);
        mesh.castShadow = true;
        this.root.add(mesh);
        this._trees.push({ mesh: mesh, bx: size, by: size * 0.88, bz: size });
      }
    }
    batch.build(this.root);
  }

  /** 花朵：一個 InstancedMesh 承載全部花（一次 draw call）；bloom 控制盛開程度 */
  _buildFlowers() {
    const spots = this._scatter(60, 4.2, 10.6, 0.8, this._rng);
    const geo = new THREE.IcosahedronGeometry(0.13, 0);
    const mat = this.mats.toon(0xffffff);
    this.flowers = new THREE.InstancedMesh(geo, mat, spots.length);
    this.flowers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flowers.frustumCulled = false;
    const palette = [0xff7aa2, 0xffd166, 0xffffff, 0xb388ff, 0xff6b6b];
    const c = new THREE.Color();
    spots.forEach((p, i) => {
      this._flowerPos.push({ x: p.x, y: this.heightAt(p.x, p.z), z: p.z, s: 0.85 + this._rng() * 0.45 });
      this.flowers.setColorAt(i, c.setHex(palette[i % palette.length]));
    });
    this.flowers.castShadow = false;
    this.root.add(this.flowers);
    this._updateFlowers(1);
  }

  _updateFlowers(bloom) {
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const ps = new THREE.Vector3();
    for (let i = 0; i < this._flowerPos.length; i++) {
      const f = this._flowerPos[i];
      const s = Math.max(0.0001, f.s * bloom);
      ps.set(f.x, f.y + 0.12 * bloom, f.z);
      sc.set(s, s, s);
      m4.compose(ps, q, sc);
      this.flowers.setMatrixAt(i, m4);
    }
    this.flowers.instanceMatrix.needsUpdate = true;
  }

  /* ----------------------------------------------- 公車（沿環形車道行駛） */
  _buildBuses() {
    this._buses = [];
    const tyreGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 12);
    for (let k = 0; k < 2; k++) {
      const group = new THREE.Group();
      const batch = new StaticBatch();
      batch.put(new THREE.BoxGeometry(1.5, 0.62, 0.62), this.busMat, 0, 0.46, 0);
      batch.put(new THREE.BoxGeometry(1.52, 0.2, 0.64), this.busGlassMat, 0, 0.62, 0);
      batch.put(new THREE.BoxGeometry(1.5, 0.05, 0.62), this.busRoofMat, 0, 0.8, 0);
      for (const sx of [-0.5, 0.5]) {
        for (const sz of [-0.33, 0.33]) {
          batch.put(tyreGeo, this.tyreMat, sx, 0.15, sz, 0, 0, Math.PI / 2);
        }
      }
      batch.build(group);
      this.root.add(group);
      this._buses.push({ group: group, theta0: k * Math.PI, speed: 0.16 });
    }
  }

  _updateBuses(t) {
    const R = LAYOUT.bus.radius;
    for (const b of this._buses) {
      const th = b.theta0 + b.speed * t;
      const x = Math.cos(th) * R, z = Math.sin(th) * R;
      b.group.position.set(x, this.heightAt(x, z) + 0.0, z);
      // 車頭沿切線方向：局部 +X 對齊切線 (-sinθ, 0, cosθ)
      b.group.rotation.y = -th - Math.PI / 2;
    }
  }

  /* ----------------------------------------------- 每幀更新與季節外觀 */
  /** 浮動、搖擺、河水、公車。t 為模擬時間（秒）。 */
  update(t) {
    this.time = t;
    this.root.position.y = Math.sin(t * 0.9) * 0.35;      // 上下浮動
    this.root.rotation.z = Math.sin(t * 0.55) * 0.012;    // 輕微搖擺
    this.root.rotation.x = Math.sin(t * 0.4 + 1.3) * 0.008;
    this._updateWater(t);
    this._updateBuses(t);
  }

  /** 套用季節環境：草地 / 樹冠顏色、雪覆蓋、樹木大小、花朵盛開、河水結冰感 */
  applyEnvironment(env) {
    const snow = _SNOW_WHITE;
    this.grassMat.color.copy(env.grass).lerp(snow, env.snowCover * 0.7);
    this.foliageMat.color.copy(env.foliage).lerp(snow, env.snowCover * 0.5);
    const k = env.foliageScale;
    for (const t of this._trees) t.mesh.scale.set(t.bx * k, t.by * k, t.bz * k);
    if (Math.abs(env.bloom - this._bloomShown) > 0.01) {
      this._updateFlowers(env.bloom);
      this._bloomShown = env.bloom;
    }
    this.waterMat.color.setHex(PALETTE.river).lerp(_ICE_BLUE, env.snowCover * 0.45);
  }
}

const _SNOW_WHITE = new THREE.Color(0xf4f9ff);
const _ICE_BLUE = new THREE.Color(0xbfe3f5);
