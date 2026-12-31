/**
 * island.js — 漂浮小島
 *   島面多邊形（被泰晤士河切成南北兩岸）、草皮垂邊、岩層、河堤、道路、
 *   河水與瀑布著色器、漂浮碎石，以及給粒子系統使用的地表查詢格。
 *
 * 座標：y = 0 為草地平面，+z 朝向預設鏡頭（南岸），-z 為北方。
 */
(function (LI) {
  'use strict';
  const { TAU, clamp01, lerp, smoothstep, noise2, Rand } = LI.math;
  const { ISLAND_RX: RX, ISLAND_RZ: RZ, WATER_Y } = LI.CONFIG;

  /** 泰晤士河中心線控制點 [x, z, 半寬]：由左側流入視野，繞過大笨鐘，往正面瀑布流出 */
  const RIVER = [
    [-30, 0.2, 2.3], [-23.5, 1.9, 2.3], [-16, 4.4, 2.35], [-8, 6.6, 2.4], [0, 7.2, 2.4],
    [5.4, 8.3, 2.8], [8.6, 11.9, 3.15], [9.5, 16.5, 2.8], [9.7, 22, 2.6], [9.7, 27, 2.6],
  ];

  /** 景點配置：旋轉以 y 軸弧度表示；clear 為淨空半徑（樹木、草叢會避開） */
  const LAYOUT = {
    bigBen: { x: 0, z: 0, ry: 0, clear: 3.3 },
    palace: { x: 3.1, z: -1.5, ry: 0.16, clear: 0 },
    eye: { x: -10.8, z: 11.6, ry: 0.26, clear: 4.2 },
    towerBridge: { u: 0.742, half: 6.6, ramp: 3.0, deck: 1.25 },
    westminster: { u: 0.487 },
    stPauls: { x: -9.6, z: -6.2, ry: 0.5, clear: 3.6 },
    shard: { x: 14.6, z: -7.4, ry: 0.35, clear: 2.4 },
    gherkin: { x: 5.2, z: -11.6, ry: 0, clear: 2.2 },
  };

  /** 把一段 2D 剖面沿折線掃出（河堤、道路、路緣石、草皮垂邊都用它） */
  function sweep(points, normals, profileAt, { smooth = false, closed = false } = {}) {
    const n = points.length;
    const segs = closed ? n : n - 1;
    const rows = [];
    for (let i = 0; i < n; i++) {
      const p = points[i], m = normals[i];
      rows.push(profileAt(i).map(([o, y]) => [p.x + m.x * o, (p.y || 0) + y, p.z + m.z * o]));
    }
    const cols = rows[0].length;
    const position = [], index = [];
    if (smooth) {
      for (const r of rows) for (const v of r) position.push(v[0], v[1], v[2]);
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % n;
        for (let k = 0; k < cols - 1; k++) {
          const a = i * cols + k, b = i * cols + k + 1, c = j * cols + k + 1, d = j * cols + k;
          index.push(a, b, d, b, c, d);
        }
      }
    } else {
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % n;
        for (let k = 0; k < cols - 1; k++) {
          const o = position.length / 3;
          for (const v of [rows[i][k], rows[i][k + 1], rows[j][k + 1], rows[j][k]]) position.push(v[0], v[1], v[2]);
          index.push(o, o + 1, o + 3, o + 1, o + 2, o + 3);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }

  class Island {
    constructor(ctx) {
      this.ctx = ctx;
      this.group = new THREE.Group();
      this.group.name = 'Island';
      ctx.scene.add(this.group);
      this.rng = new Rand(1859); // 大笨鐘啟用的年份
      this.offsetY = 0;
      this.lamps = [];           // 河面倒影用的燈光位置
      this.exclusions = [];

      this.buildRiverPath();
      this.placeBridges();
      this.buildRoadPath();
      for (const key of ['bigBen', 'eye', 'stPauls', 'shard', 'gherkin']) {
        const l = LAYOUT[key];
        this.exclusions.push([l.x, l.z, l.clear]);
      }
      this.buildLand();
      this.buildRock();
      this.buildSurfaceGrid();
      this.buildWater();
      this.buildWaterfalls();
      this.buildRoad();
      this.buildFloatingRocks();
    }

    /* ---------------- 輪廓：帶起伏的橢圓 ---------------- */
    static edge(theta) {
      return 1 + 0.032 * Math.sin(3 * theta + 0.6) + 0.022 * Math.sin(5 * theta + 2.1) + 0.012 * Math.sin(9 * theta + 4);
    }
    static edgePoint(theta, k = 1) {
      const e = Island.edge(theta) * k;
      return { x: RX * e * Math.cos(theta), z: RZ * e * Math.sin(theta) };
    }
    /** 正規化半徑：< 1 在島內 */
    static rho(x, z) {
      return Math.hypot(x / RX, z / RZ) / Island.edge(Math.atan2(z / RZ, x / RX));
    }

    /* ---------------- 河道 ---------------- */
    buildRiverPath() {
      const curve = new THREE.CatmullRomCurve3(RIVER.map(([x, z]) => new THREE.Vector3(x, 0, z)));
      const count = 200;
      this.riverCurve = curve;
      this.river = [];
      for (let i = 0; i <= count; i++) {
        const u = i / count;
        const p = curve.getPointAt(u), t = curve.getTangentAt(u);
        const f = curve.getUtoTmapping(u) * (RIVER.length - 1);
        const k = Math.min(Math.floor(f), RIVER.length - 2);
        this.river.push({
          x: p.x, z: p.z, tx: t.x, tz: t.z,
          nx: t.z, nz: -t.x,                       // 指向北岸 / 東岸
          hw: lerp(RIVER[k][2], RIVER[k + 1][2], f - k),
          s: u * curve.getLength(),
        });
      }
    }

    riverAt(u) {
      const f = clamp01(u) * (this.river.length - 1);
      const i = Math.min(Math.floor(f), this.river.length - 2), k = f - i;
      const a = this.river[i], b = this.river[i + 1];
      const out = {};
      for (const key of Object.keys(a)) out[key] = lerp(a[key], b[key], k);
      return out;
    }

    /** 兩座橋的姿態由河道切線推得，永遠與河流垂直 */
    placeBridges() {
      for (const key of ['towerBridge', 'westminster']) {
        const l = LAYOUT[key], r = this.riverAt(l.u);
        l.x = r.x; l.z = r.z; l.hw = r.hw;
        l.ax = r.nx; l.az = r.nz;                 // 橋軸方向（指向北 / 東岸）
        l.ry = Math.atan2(-r.nz, r.nx);           // 使局部 +x 對齊橋軸
      }
    }

    /* ---------------- 環島道路：經西敏橋與倫敦塔橋跨河的封閉迴圈 ---------------- */
    buildRoadPath() {
      const T = LAYOUT.towerBridge, W = LAYOUT.westminster;
      const tb = (d, y) => new THREE.Vector3(T.x + T.ax * d, y, T.z + T.az * d);
      const wb = (d, y) => new THREE.Vector3(W.x + W.ax * d, y, W.z + W.az * d);
      const g = 0.05, d0 = T.half, d1 = T.half + T.ramp;
      const pts = [
        tb(-d1, g), tb(-d1 + 1.3, 0.42), tb(-d0 + 0.2, T.deck), tb(-3.6, T.deck), tb(0, T.deck), tb(3.6, T.deck),
        tb(d0 - 0.2, T.deck), tb(d1 - 1.3, 0.42), tb(d1, g),
        new THREE.Vector3(19.0, g, 5.2), new THREE.Vector3(18.4, g, 2.3), new THREE.Vector3(14.6, g, 1.7),
        new THREE.Vector3(9.0, g, 2.7), new THREE.Vector3(3.6, g, 3.15), new THREE.Vector3(-0.6, g, 3.0),
        wb(3.9, 0.22), wb(1.9, 0.78), wb(0, 0.95), wb(-1.9, 0.78), wb(-3.9, 0.22),
        new THREE.Vector3(W.x - W.ax * 6.2 + 0.1, g, W.z - W.az * 6.2),
        new THREE.Vector3(-2.4, g, 15.9),
      ];
      this.road = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
      this.road.arcLengthDivisions = 600;
      this.roadLength = this.road.getLength();
      this.roadSamples = [];
      const n = 320;
      for (let i = 0; i < n; i++) {
        const p = this.road.getPointAt(i / n), t = this.road.getTangentAt(i / n);
        const l = Math.hypot(t.x, t.z) || 1;
        this.roadSamples.push({ x: p.x, y: Math.max(p.y, g), z: p.z, nx: t.z / l, nz: -t.x / l, u: i / n });
      }
      // 塔橋在道路弧長上的位置（車輛停等與橋面開合使用）
      const nearest = (x, z) => {
        let best = 1e9, u = 0;
        for (const s of this.roadSamples) {
          const d = (s.x - x) ** 2 + (s.z - z) ** 2;
          if (d < best) { best = d; u = s.u; }
        }
        return u;
      };
      this.bridgeSpan = {
        enter: nearest(T.x - T.ax * 4.4, T.z - T.az * 4.4) * this.roadLength,
        exit: nearest(T.x + T.ax * 4.4, T.z + T.az * 4.4) * this.roadLength,
      };
    }

    /** 塔橋局部座標（d = 沿橋軸、w = 橫向） */
    bridgeLocal(x, z) {
      const T = LAYOUT.towerBridge, dx = x - T.x, dz = z - T.z;
      return { d: dx * T.ax + dz * T.az, w: Math.abs(-dx * T.az + dz * T.ax) };
    }

    /* ---------------- 島面 ---------------- */
    buildLand() {
      const bank = (side) => this.river.map((r) => ({ x: r.x + r.nx * r.hw * side, z: r.z + r.nz * r.hw * side, nx: -r.nx * side, nz: -r.nz * side }));
      const inside = (p) => Island.rho(p.x, p.z) < 1;
      const cross = (a, b) => { // 二分法求河岸與島緣的交點
        let lo = a, hi = b;
        const mid = (p, q) => ({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, nx: p.nx, nz: p.nz });
        for (let i = 0; i < 24; i++) { const m = mid(lo, hi); if (inside(m) === inside(a)) lo = m; else hi = m; }
        return mid(lo, hi);
      };
      const cut = (pts) => {
        const first = pts.findIndex(inside);
        let last = pts.length - 1;
        while (!inside(pts[last])) last--;
        return [cross(pts[first - 1], pts[first]), ...pts.slice(first, last + 1), cross(pts[last], pts[last + 1])];
      };
      const angle = (p) => Math.atan2(p.z / RZ, p.x / RX);
      const arc = (from, to) => {
        const n = Math.max(8, Math.ceil(Math.abs(to - from) / 0.024));
        const out = [];
        for (let i = 0; i <= n; i++) {
          const th = lerp(from, to, i / n);
          const p = Island.edgePoint(th), a = Island.edgePoint(th - 0.01), b = Island.edgePoint(th + 0.01);
          let nx = b.z - a.z, nz = -(b.x - a.x);
          const l = Math.hypot(nx, nz);
          nx /= l; nz /= l;
          out.push({ x: p.x, z: p.z, nx, nz, th });
        }
        return out;
      };

      const north = cut(bank(1)), south = cut(bank(-1));
      const nEnd = angle(north[north.length - 1]), nStart = angle(north[0]);
      const sEnd = angle(south[south.length - 1]), sStart = angle(south[0]);
      const northArc = arc(nEnd, nStart > 0 ? nStart - TAU : nStart);
      const southArc = arc(sEnd, sStart < 0 ? sStart + TAU : sStart);
      this.mouths = [
        { a: north[0], b: south[0], end: 0 },
        { a: north[north.length - 1], b: south[south.length - 1], end: 1 },
      ];

      // --- 草地頂面 ---
      const position = [], index = [];
      for (const [shore, rim] of [[north, northArc], [south, southArc]]) {
        const contour = [...shore, ...rim.slice(1, -1)].map((p) => new THREE.Vector2(p.x, p.z));
        const base = position.length / 3;
        for (const p of contour) position.push(p.x, 0, p.y);
        for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour, [])) {
          const A = contour[a], B = contour[b], C = contour[c];
          const upward = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0;
          index.push(base + a, base + (upward ? b : c), base + (upward ? c : b));
        }
      }
      const top = new THREE.BufferGeometry();
      top.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      top.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(position.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      top.setIndex(index);

      const grass = new LI.GeometryBuilder();
      grass.add(top, '#ffffff', { shade: 0, outline: 0 });
      // --- 草皮垂邊：像糖霜一樣流下來的圓弧邊 ---
      for (const rim of [northArc, southArc]) {
        const drip = rim.map((p, i) => {
          const s = i * 0.52;
          const lobe = 0.5 + 0.5 * Math.cos(s * 1.9 + 2.2 * noise2(i * 0.09, 3.1));
          return 0.12 + 0.95 * lobe * lobe * (0.35 + 0.65 * noise2(i * 0.23, 9.7));
        });
        const g = sweep(rim, rim.map((p) => ({ x: p.nx, z: p.nz })), (i) => {
          const taper = smoothstep(0, 5, i) * smoothstep(0, 5, rim.length - 1 - i);
          const d = drip[i] * taper;
          return [[-0.3, 0.004], [0.1, -0.01], [0.3, -0.12], [0.4, -0.34], [0.36, -0.55 - d * 0.6], [0.2, -0.66 - d], [-0.05, -0.62 - d * 0.9]];
        }, { smooth: true });
        grass.add(Island.orient(g, rim), '#ffffff', { shade: 0, outline: 0 });
      }
      const land = this.ctx.toon.mesh(grass.build(), { name: 'grass', ground: true, outline: false, vertexColors: false });
      this.group.add(land);

      // --- 泥土側壁與河堤 ---
      const b = new LI.GeometryBuilder();
      for (const rim of [northArc, southArc]) {
        const g = sweep(rim, rim.map((p) => ({ x: p.nx, z: p.nz })), () => [[0.02, -0.02], [0.0, -1.0], [-0.1, -1.75]], {});
        b.add(Island.orient(g, rim), '#8a5a3d', { shade: 0.25, outline: 0 });
      }
      for (const shore of [north, south]) {
        const nrm = shore.map((p) => ({ x: p.nx, z: p.nz }));
        // 堤岸面、壓頂石、內側矮牆
        b.add(Island.orient(sweep(shore, nrm, () => [[0.03, 0.2], [0.03, -1.9]]), shore), '#b9ad97', { shade: 0.32, outline: 0 });
        b.add(Island.orient(sweep(shore, nrm, () => [[-0.36, 0.3], [0.1, 0.3]]), shore, true), '#e9dfc8', { shade: 0, outline: 0 });
        b.add(Island.orient(sweep(shore, nrm, () => [[0.1, 0.3], [0.1, 0.17]]), shore), '#d7ccb4', { shade: 0, outline: 0 });
        b.add(Island.orient(sweep(shore, nrm.map((q) => ({ x: -q.x, z: -q.z })), () => [[0.36, 0.3], [0.36, -0.02]]), shore.map((p) => ({ ...p, nx: -p.nx, nz: -p.nz }))), '#cabfa8', { shade: 0.1, outline: 0 });
        // 堤岸石柱
        for (let i = 4; i < shore.length - 4; i += 6) {
          const p = shore[i];
          b.box('#e3d8c0', 0.34, 0.52, 0.34, p.x - p.nx * 0.13, -0.02, p.z - p.nz * 0.13, { ry: Math.atan2(p.nx, p.nz), outline: 0.7 });
        }
      }
      for (const p of [north[0], north[north.length - 1], south[0], south[south.length - 1]]) {
        const ry = Math.atan2(p.nx, p.nz), x = p.x - p.nx * 0.14, z = p.z - p.nz * 0.14;
        b.box('#d9cdb5', 0.62, 2.0, 0.62, x, -1.5, z, { ry, shade: 0.3 });
        b.box('#efe5cd', 0.76, 0.14, 0.76, x, 0.5, z, { ry, outline: 0.7 });
        b.ball('#efe5cd', 0.22, x, 0.8, z, { seg: 10, rings: 8, outline: 0.7 });
      }
      this.banks = { north, south };
      const walls = this.ctx.toon.mesh(b.build(), { name: 'embankment', outline: true });
      this.group.add(walls);
    }

    /** 確保 sweep 出來的面朝向 normals 指定的外側（或朝上） */
    static orient(geometry, points, upward = false) {
      const nor = geometry.attributes.normal, pos = geometry.attributes.position;
      let score = 0;
      const step = Math.max(1, Math.floor(nor.count / 60));
      for (let i = 0; i < nor.count; i += step) {
        if (upward) { score += nor.getY(i); continue; }
        let best = 1e9, q = points[0];
        for (const p of points) {
          const d = (p.x - pos.getX(i)) ** 2 + (p.z - pos.getZ(i)) ** 2;
          if (d < best) { best = d; q = p; }
        }
        score += nor.getX(i) * q.nx + nor.getZ(i) * q.nz;
      }
      if (score < 0) {
        const a = geometry.index.array;
        for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; }
        geometry.computeVertexNormals();
      }
      return geometry;
    }

    /* ---------------- 岩層：一圈圈往下收縮、帶雜訊的低多邊形岩體 ---------------- */
    buildRock() {
      const rng = this.rng;
      const b = new LI.GeometryBuilder();
      const seg = 40;
      // [半徑比例, 高度, 顏色（該層與下一層之間）]：懸崖段接近垂直，層與層之間留出岩階
      const layers = [
        [0.968, -1.3, '#a8704a'], [0.955, -2.5, '#c08457'], [0.925, -3.7, '#9c6a55'], [0.875, -5.3, '#8f6a6c'],
        [0.795, -6.9, '#7f6a80'], [0.69, -8.9, '#70648a'], [0.555, -11.0, '#625a83'], [0.405, -13.3, '#544e78'],
        [0.25, -15.8, '#48446c'], [0.105, -18.2, '#403d63'], [0.012, -20.0, '#403d63'],
      ];
      const ring = layers.map(([k, y], j) => {
        const row = [];
        const depth = j / (layers.length - 1);
        for (let i = 0; i < seg; i++) {
          const th = ((i + (j % 2) * 0.35) / seg) * TAU;
          // 雜訊只會往內削，岩壁因此永遠藏在草皮垂邊之下
          const n = noise2(Math.cos(th) * 2.4 + 10, Math.sin(th) * 2.4 + j * 0.9);
          const rib = noise2(i * 0.83 + 3, 5.5);
          const cut = j === 0 ? 0.01 : 0.13 * n + (0.05 + 0.24 * depth) * rib;
          const p = Island.edgePoint(th, k * (1.02 - cut));
          row.push([p.x, y + (j === 0 ? 0 : (n - 0.5) * 1.3) - (0.5 - rib) * 3.4 * depth * depth, p.z]);
        }
        return row;
      });
      for (let j = 0; j < layers.length - 1; j++) {
        const position = [];
        for (let i = 0; i < seg; i++) {
          const k = (i + 1) % seg;
          const a = ring[j][i], c = ring[j + 1][k], d = ring[j][k], e = ring[j + 1][i];
          if ((i + j) % 2) position.push(...a, ...d, ...e, ...d, ...c, ...e);
          else position.push(...a, ...d, ...c, ...a, ...c, ...e);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
        g.computeVertexNormals();
        b.add(g, layers[j][2], { shade: 0.26, outline: 0 });
      }
      // 岩層頂蓋（河床），避免由河口缺口看穿
      const bed = [];
      for (let i = 0; i < seg; i++) {
        const a = ring[0][i], d = ring[0][(i + 1) % seg];
        bed.push(0, -1.35, 0, d[0], -1.35, d[2], a[0], -1.35, a[2]);
      }
      const bedGeo = new THREE.BufferGeometry();
      bedGeo.setAttribute('position', new THREE.Float32BufferAttribute(bed, 3));
      bedGeo.computeVertexNormals();
      b.add(bedGeo, '#5f7d7c', { shade: 0, outline: 0 });

      // 倒掛的鐘乳石：根部埋進岩壁（以實際岩環頂點定位），打破底部的規則感
      for (let i = 0; i < 26; i++) {
        const j = 3 + (i % 5);                             // 分佈在第 3~7 層岩階
        const [rx, ry0, rz] = ring[j][Math.floor(i * 24.7) % seg];
        const reach = Math.hypot(rx, rz);
        const r = Math.min(rng.range(1.5, 2.6), reach * 0.3), len = r * rng.range(2.2, 3.4);
        const pull = 1 - (r * 0.62) / reach;               // 往內收，讓外緣剛好與岩壁切齊
        const g = new THREE.LatheGeometry([[0.05, -len], [r * 0.34, -len * 0.62], [r * 0.7, -len * 0.3], [r * 0.92, 0], [r * 0.5, r * 0.9]].map(([x, y]) => new THREE.Vector2(x, y)), 7).toNonIndexed();
        const pos = g.attributes.position;
        for (let v = 0; v < pos.count; v++) {
          const f = 0.8 + 0.4 * noise2(pos.getX(v) * 1.3 + i * 5, pos.getY(v) * 0.8 + pos.getZ(v) * 1.3);
          pos.setXYZ(v, pos.getX(v) * f, pos.getY(v), pos.getZ(v) * f);
        }
        g.computeVertexNormals();
        b.add(g, layers[j][2], { x: rx * pull, y: ry0 - 0.2, z: rz * pull, ry: rng.range(0, TAU), shade: 0.3, outline: 0 });
      }
      const rock = this.ctx.toon.mesh(b.build(), { name: 'rock', outline: false, snow: 0.5 });
      this.group.add(rock);
    }

    /* ---------------- 地表查詢格：粒子落地判定 O(1) ---------------- */
    buildSurfaceGrid() {
      const w = 112, h = 96, x0 = -28, z0 = -24, cell = 0.5;
      const type = new Uint8Array(w * h);         // 0 = 虛空、1 = 陸地、2 = 河面
      const flow = new Float32Array(w * h * 2);   // 河面流向
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
          if (Island.rho(x, z) >= 1.01) continue;
          const r = this.nearestRiver(x, z);
          const k = j * w + i;
          type[k] = r.distance < r.sample.hw ? 2 : 1;
          flow[k * 2] = r.sample.tx; flow[k * 2 + 1] = r.sample.tz;
        }
      }
      this.grid = { w, h, x0, z0, cell, type, flow };
    }

    nearestRiver(x, z) {
      let best = 1e9, sample = this.river[0];
      for (const s of this.river) {
        const d = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
        if (d < best) { best = d; sample = s; }
      }
      return { distance: Math.sqrt(best), sample };
    }

    /** 回傳格子索引，-1 代表島外 */
    cellAt(x, z) {
      const g = this.grid;
      const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((z - g.z0) / g.cell);
      if (i < 0 || j < 0 || i >= g.w || j >= g.h) return -1;
      const k = j * g.w + i;
      return g.type[k] === 0 ? -1 : k;
    }

    /** 該位置是否為可種樹的空地 */
    isFree(x, z, margin = 0.6) {
      if (Island.rho(x, z) > 0.965 - margin * 0.03) return false;
      const r = this.nearestRiver(x, z);
      if (r.distance < r.sample.hw + 0.75 + margin * 0.6) return false;
      for (const s of this.roadSamples) if ((s.x - x) ** 2 + (s.z - z) ** 2 < (1.15 + margin) ** 2) return false;
      const b = this.bridgeLocal(x, z);
      if (Math.abs(b.d) < 11 && b.w < 1.3 + margin) return false;
      for (const [ex, ez, er] of this.exclusions) if ((ex - x) ** 2 + (ez - z) ** 2 < (er + margin * 0.5) ** 2) return false;
      return true;
    }

    exclude(x, z, r) { this.exclusions.push([x, z, r]); }

    /* ---------------- 泰晤士河 ---------------- */
    buildWater() {
      const inside = this.river.filter((r) => Island.rho(r.x, r.z) < 1.03);
      const cols = 8;
      const position = [], normal = [], across = [], index = [];
      inside.forEach((r) => {
        for (let k = 0; k <= cols; k++) {
          const o = (k / cols * 2 - 1) * (r.hw + 0.06);
          position.push(r.x + r.nx * o, WATER_Y, r.z + r.nz * o);
          normal.push(0, 1, 0);
          across.push(o, r.s, r.hw);
        }
      });
      for (let i = 0; i < inside.length - 1; i++) {
        for (let k = 0; k < cols; k++) {
          const a = i * (cols + 1) + k, b = a + cols + 1;
          index.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      g.setAttribute('aFlow', new THREE.Float32BufferAttribute(across, 3));
      g.setIndex(index);

      const lampPos = [], lampColor = [];
      for (let i = 0; i < 6; i++) { lampPos.push(new THREE.Vector3(0, -99, 0)); lampColor.push(new THREE.Vector3()); }
      this.waterUniforms = this.ctx.toon.atmosphereUniforms({
        uDeep: { value: new THREE.Vector3() },
        uLight: { value: new THREE.Vector3() },
        uFoam: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uGlint: { value: new THREE.Vector3() },
        uIce: { value: 0 },
        uRain: { value: 0 },
        uLampPos: { value: lampPos },
        uLampColor: { value: lampColor },
      });
      const material = new THREE.ShaderMaterial({
        name: 'Thames',
        side: THREE.DoubleSide,
        uniforms: this.waterUniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aFlow;
          uniform float uTimeV;
          varying vec3 vWPos;
          varying vec3 vFlow;
          void main() {
            vFlow = aFlow;
            vec3 p = position;
            // 微波：三道不同方向的正弦波疊加
            float wave = sin( aFlow.y * 1.5 - uTimeV * 2.1 ) * 0.035
                       + sin( aFlow.y * 0.7 + aFlow.x * 1.9 - uTimeV * 1.4 ) * 0.03
                       + sin( aFlow.x * 3.1 + uTimeV * 1.7 ) * 0.015;
            p.y += wave;
            vec4 w = modelMatrix * vec4( p, 1.0 );
            vWPos = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: LI.GLSL.noise + LI.GLSL.atmosphere + /* glsl */ `
          varying vec3 vWPos;
          varying vec3 vFlow;
          uniform vec3 uDeep;
          uniform vec3 uLight;
          uniform vec3 uFoam;
          uniform vec3 uSunDir;
          uniform vec3 uGlint;
          uniform float uIce;
          uniform float uRain;
          uniform vec3 uLampPos[ 6 ];
          uniform vec3 uLampColor[ 6 ];
          void main() {
            float across = vFlow.x;
            float edge = vFlow.z - abs( across );
            float speed = uTime * mix( 1.15, 0.45, uIce );
            // 岸邊流速較慢，讓波紋自然彎曲
            float along = vFlow.y - speed * ( 0.75 + 0.35 * smoothstep( 0.0, 1.6, edge ) );
            float n1 = liNoise( vec2( across * 0.95, along * 0.5 ) );
            float n2 = liNoise( vec2( across * 2.3 + 4.0, along * 1.1 + uTime * 0.12 ) );
            float w = n1 * 0.62 + n2 * 0.38;

            // 兩階卡通水色 + 波峰亮線
            vec3 col = mix( uDeep, uLight, smoothstep( 0.4, 0.44, w ) * 0.42 + smoothstep( 0.57, 0.6, w ) * 0.58 );
            float crest = ( 1.0 - smoothstep( 0.0, 0.022, abs( w - 0.655 ) ) ) * step( 0.42, n2 );
            col = mix( col, uFoam, crest * 0.75 );

            // 天空倒影（菲涅耳）
            vec3 view = normalize( uEye - vWPos );
            vec3 nrm = normalize( vec3( ( n1 - 0.5 ) * 0.42, 1.0, ( n2 - 0.5 ) * 0.42 ) );
            vec3 refl = reflect( - view, nrm );
            float fres = pow( 1.0 - clamp( view.y, 0.0, 1.0 ), 3.0 );
            col = mix( col, liSky( refl ), 0.08 + 0.42 * fres );

            // 日 / 月光碎影
            float spec = max( dot( refl, uSunDir ), 0.0 );
            col += uGlint * ( smoothstep( 0.955, 0.985, spec + ( n2 - 0.5 ) * 0.07 ) * 0.6 + pow( spec, 10.0 ) * 0.16 );

            // 地標燈光倒影：計算反射光線與燈的最近距離，水波會把光拉成長條
            vec3 lamp = vec3( 0.0 );
            for ( int i = 0; i < 6; i ++ ) {
              vec3 toLamp = uLampPos[ i ] - vWPos;
              float t = max( dot( toLamp, refl ), 0.0 );
              vec3 off = toLamp - refl * t;
              lamp += uLampColor[ i ] * exp( - dot( off, off ) * 0.42 );
            }
            col += lamp * ( 0.35 + 0.9 * smoothstep( 0.42, 0.62, w ) );

            // 雨滴漣漪
            if ( uRain > 0.01 ) {
              vec2 g = vWPos.xz / 0.8;
              vec2 id = floor( g );
              float h = liHash( id );
              float life = fract( uTime * 0.85 + h );
              float r = length( fract( g ) - 0.5 + ( vec2( h, liHash( id + 9.0 ) ) - 0.5 ) * 0.5 );
              col = mix( col, uFoam, ( 1.0 - smoothstep( 0.0, 0.05, abs( r - life * 0.4 ) ) ) * ( 1.0 - life ) * uRain * 0.7 );
            }

            // 冬季浮冰
            if ( uIce > 0.01 ) {
              float drift = vFlow.y - uTime * 0.35;
              float ice = liNoise( vec2( across * 0.8 + 11.0, drift * 0.62 ) ) * 0.7 + liNoise( vec2( across * 1.9, drift * 1.5 ) ) * 0.3
                        + ( 1.0 - smoothstep( 0.0, 1.3, edge ) ) * 0.22;
              float lim = 1.02 - uIce * 0.5;
              float plate = smoothstep( lim, lim + 0.015, ice );
              float rimIce = smoothstep( lim - 0.045, lim - 0.03, ice ) - plate;
              vec3 iceCol = mix( uFoam, uLight, 0.16 );
              col = mix( col, iceCol, plate * 0.95 );
              col = mix( col, mix( uFoam, uDeep, 0.35 ), rimIce * 0.8 );
            }

            // 岸邊泡沫
            float lap = 0.2 + 0.1 * sin( vFlow.y * 2.3 + uTime * 1.6 ) + 0.14 * ( n2 - 0.5 );
            float foam = 1.0 - smoothstep( lap, lap + 0.05, edge );
            float ring = ( 1.0 - smoothstep( 0.0, 0.035, abs( edge - lap - 0.2 ) ) ) * step( 0.45, n1 );
            col = mix( col, uFoam, foam * 0.85 + ring * 0.5 );

            gl_FragColor = vec4( liAtmosphere( col, vWPos ), 1.0 );
          }`,
      });
      material.uniforms.uTimeV = this.ctx.toon.uniforms.uTimeV;
      const mesh = new THREE.Mesh(g, material);
      mesh.name = 'Thames';
      this.group.add(mesh);
    }

    /* ---------------- 兩道瀑布：河水由島緣傾瀉而下 ---------------- */
    buildWaterfalls() {
      this.fallAnchors = [];
      const position = [], normal = [], param = [], index = [];
      const profile = [[-0.5, -0.54], [0.05, -0.55], [0.38, -0.62], [0.66, -0.86], [0.86, -1.3], [0.98, -2.1], [1.06, -3.4], [1.14, -5.2], [1.2, -7.6], [1.26, -10.5], [1.3, -14]];
      for (const m of this.mouths) {
        const cx = (m.a.x + m.b.x) / 2, cz = (m.a.z + m.b.z) / 2;
        let wx = m.b.x - m.a.x, wz = m.b.z - m.a.z;
        const width = Math.hypot(wx, wz) + 0.12;
        wx /= width; wz /= width;
        let dx = -wz, dz = wx;
        if (dx * cx + dz * cz < 0) { dx = -dx; dz = -dz; } // 朝島外
        this.fallAnchors.push({ x: cx + dx * 1.2, z: cz + dz * 1.2, dx, dz, wx, wz, width });
        const cols = 10, base = position.length / 3;
        let run = 0;
        profile.forEach(([o, y], j) => {
          if (j) run += Math.hypot(o - profile[j - 1][0], y - profile[j - 1][1]);
          const spread = 1 - 0.07 * smoothstep(0.5, 2, run) + 0.16 * smoothstep(3, 13, run);
          for (let k = 0; k <= cols; k++) {
            const u = k / cols, s = (u - 0.5) * width * spread;
            const belly = (1 - (u * 2 - 1) ** 2) * 0.35 * smoothstep(0.2, 2.5, run); // 中央微微外凸
            position.push(cx + wx * s + dx * (o + belly), y, cz + wz * s + dz * (o + belly));
            normal.push(dx, 0, dz);
            param.push(u, run);
          }
        });
        for (let j = 0; j < profile.length - 1; j++) for (let k = 0; k < cols; k++) {
          const a = base + j * (cols + 1) + k, b = a + cols + 1;
          index.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      g.setAttribute('aFall', new THREE.Float32BufferAttribute(param, 2));
      g.setIndex(index);
      const w = this.waterUniforms;
      const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
        name: 'Waterfall',
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: this.ctx.toon.atmosphereUniforms({ uDeep: w.uDeep, uLight: w.uLight, uFoam: w.uFoam, uIce: w.uIce }),
        vertexShader: /* glsl */ `
          attribute vec2 aFall;
          varying vec2 vFall;
          varying vec3 vWPos;
          void main() {
            vFall = aFall;
            vec4 w = modelMatrix * vec4( position, 1.0 );
            vWPos = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: LI.GLSL.noise + LI.GLSL.atmosphere + /* glsl */ `
          varying vec2 vFall;
          varying vec3 vWPos;
          uniform vec3 uDeep;
          uniform vec3 uLight;
          uniform vec3 uFoam;
          uniform float uIce;
          void main() {
            float t = uTime * mix( 3.4, 1.1, uIce );
            float s = liNoise( vec2( vFall.x * 13.0, vFall.y * 0.5 - t ) ) * 0.6
                    + liNoise( vec2( vFall.x * 29.0 + 3.0, vFall.y * 0.95 - t * 1.4 ) ) * 0.4;
            vec3 col = mix( uDeep, uLight, 0.35 + 0.65 * smoothstep( 0.34, 0.42, s ) );
            float foam = smoothstep( 0.55, 0.6, s );
            col = mix( col, uFoam, foam * 0.9 );
            // 越往下越白、越碎
            col = mix( col, uFoam, smoothstep( 2.0, 11.0, vFall.y ) * 0.55 );
            float side = min( vFall.x, 1.0 - vFall.x );
            float a = smoothstep( 0.0, 0.05 + 0.07 * s, side );
            a *= 1.0 - smoothstep( 5.5, 13.2, vFall.y + ( s - 0.5 ) * 6.0 );
            a *= smoothstep( 0.0, 0.35, vFall.y );
            gl_FragColor = vec4( liAtmosphere( col, vWPos ), a * 0.96 );
          }`,
      }));
      mesh.name = 'Waterfall';
      mesh.renderOrder = 2;
      this.group.add(mesh);
    }

    /* ---------------- 道路、路緣石、標線、廣場 ---------------- */
    buildRoad() {
      const b = new LI.GeometryBuilder();
      const T = LAYOUT.towerBridge;
      // 塔橋本體自帶橋面，道路在此斷開
      const onBridge = (p) => { const l = this.bridgeLocal(p.x, p.z); return Math.abs(l.d) < T.half - 0.15 && l.w < 1.2; };
      const loop = this.roadSamples;
      const start = loop.findIndex((p, i) => onBridge(loop[(i + loop.length - 1) % loop.length]) && !onBridge(p));
      const run = [];
      for (let i = -1; i < loop.length; i++) {
        const p = loop[(start + i + loop.length) % loop.length];
        if (i >= 0 && onBridge(p)) { run.push(p); break; }
        run.push(p);
      }
      const nrm = run.map((p) => ({ x: p.nx, z: p.nz }));
      const up = (g) => Island.orient(g, run, true);
      const half = 0.74;
      b.add(up(sweep(run, nrm, () => [[-half, 0], [half, 0]])), '#6b6f80', { shade: 0, outline: 0 });
      for (const s of [-1, 1]) {
        b.add(up(sweep(run, nrm, () => [[s * half, 0.075], [s * (half + 0.42), 0.075]])), '#d9cfba', { shade: 0, outline: 0 });
        const inner = s > 0 ? nrm.map((q) => ({ x: -q.x, z: -q.z })) : nrm;
        const pts = run.map((p, i) => ({ ...p, nx: inner[i].x, nz: inner[i].z }));
        b.add(Island.orient(sweep(run, nrm, () => [[s * half, 0.075], [s * half, -0.02]]), pts), '#b5aa95', { shade: 0, outline: 0 });
        const outer = pts.map((p) => ({ ...p, nx: -p.nx, nz: -p.nz }));
        b.add(Island.orient(sweep(run, nrm, () => [[s * (half + 0.42), 0.075], [s * (half + 0.42), -0.5]]), outer), '#b5aa95', { shade: 0.2, outline: 0 });
      }
      // 虛線標線
      const total = this.roadLength;
      for (let d = 0; d < total; d += 1.25) {
        const p = this.road.getPointAt(d / total), t = this.road.getTangentAt(d / total);
        if (onBridge(p)) continue;
        p.y = Math.max(p.y, 0.05);
        b.box('#fff6dc', 0.56, 0.012, 0.075, p.x, p.y + 0.004, p.z, { ry: Math.atan2(-t.z, t.x), rz: Math.asin(t.y), order: 'YZX', outline: 0, shade: 0 });
      }
      // 上橋引道的石砌側牆
      for (const s of [-1, 1]) {
        const x0 = T.half - 0.3, x1 = T.half + T.ramp - 0.5;
        const shape = new THREE.Shape();
        shape.moveTo(x0, 0); shape.lineTo(x1, 0); shape.lineTo(x1 - 1.0, 0.26); shape.lineTo(x0, T.deck - 0.02); shape.lineTo(x0, 0);
        const g = new THREE.ExtrudeGeometry(shape, { depth: 2.3, bevelEnabled: false });
        g.translate(0, 0, -1.15);
        b.at({ x: T.x, z: T.z, ry: T.ry + (s < 0 ? Math.PI : 0) }, () => b.add(g, '#c4b89f', { shade: 0.25, outline: 0 }));
      }
      // 大笨鐘廣場（放射狀鋪面）、倫敦眼碼頭廣場、斑馬線
      const disc = (r, seg, color, x, z, y, o = {}) => b.add(new THREE.CylinderGeometry(r, r + 0.05, 0.06, seg), color, { x, y, z, outline: 0, shade: 0, ...o });
      disc(3.0, 40, '#d6c8a8', 0, 0, 0.0); disc(2.72, 40, '#efe3c6', 0, 0, 0.022); disc(2.3, 8, '#dccfb0', 0, 0, 0.036, { ry: Math.PI / 8 });
      const E = LAYOUT.eye;
      disc(3.7, 40, '#d6c8a8', E.x, E.z, 0.0, { sx: 1.18 }); disc(3.45, 40, '#efe3c6', E.x, E.z, 0.022, { sx: 1.18 });
      const S = LAYOUT.stPauls;
      disc(3.4, 36, '#d6c8a8', S.x, S.z, 0.0); disc(3.15, 36, '#eee4cd', S.x, S.z, 0.022);
      for (let i = -3; i <= 3; i++) {
        b.box('#fffaf0', 0.13, 0.012, 1.3, 1.5 + i * 0.24, 0.056, 3.3, { ry: 0.04, outline: 0, shade: 0 });
      }
      const mesh = this.ctx.toon.mesh(b.build(), { name: 'road', outline: false, snow: 0.62, cast: false });
      this.group.add(mesh);
    }

    /* ---------------- 環繞小島的漂浮碎石 ---------------- */
    buildFloatingRocks() {
      const rng = new Rand(31);
      const b = new LI.GeometryBuilder();
      const g = new THREE.IcosahedronGeometry(1, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const f = 0.82 + 0.4 * noise2(x * 1.6 + 4, z * 1.6 + y * 1.2 + 8);
        p.setXYZ(i, x * f, y > 0 ? y * 0.34 : y * (0.9 + f * 0.75), z * f);
      }
      g.computeVertexNormals();
      b.add(g, '#8d6f7c', { shade: 0.35 });
      b.add(new THREE.CylinderGeometry(0.84, 0.98, 0.3, 9), '#7cc552', { y: 0.27, shade: 0.12 });
      b.ball('#8fd35f', 0.34, 0.3, 0.46, 0.1, { seg: 8, rings: 6 });
      b.ball('#6db84a', 0.24, -0.28, 0.44, -0.2, { seg: 8, rings: 6 });
      this.rocks = [];
      const n = 11;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rng.range(-0.25, 0.25);
        this.rocks.push({ a, r: rng.range(1.12, 1.42), y: rng.range(-9.5, 0.6), s: rng.range(0.45, 1.35), p: rng.range(0, TAU), v: rng.range(0.4, 0.8) });
      }
      this.rockMesh = this.ctx.toon.instanced(b.build(), n, { name: 'floatingRocks' });
      this.ctx.scene.add(this.rockMesh);
      this.dummy = new THREE.Object3D();
    }

    /** 設定第 i 盞河面倒影燈（世界座標） */
    addLamp(position, color, strength) {
      this.lamps.push({ position, color: LI.math.hexToRgb(color), strength });
    }

    /**
     * 每幀更新：島體上下浮動、水色與倒影
     * @param {object} env { time, daylight, lights, water, ice, rain }
     */
    update(dt, env) {
      const t = env.time;
      // 兩個不同頻率的正弦疊加，浮動才不會太機械
      this.offsetY = Math.sin(t * 0.62) * 0.42 + Math.sin(t * 0.27 + 1.3) * 0.16;
      this.group.position.y = this.offsetY;
      this.group.rotation.z = Math.sin(t * 0.41) * 0.0075;
      this.group.rotation.x = Math.sin(t * 0.33 + 0.8) * 0.006;

      const d = this.dummy;
      this.rocks.forEach((r, i) => {
        const e = r.a + t * 0.006;
        d.position.set(Math.cos(e) * RX * r.r, r.y + Math.sin(t * r.v + r.p) * 0.55, Math.sin(e) * RZ * r.r);
        d.rotation.set(Math.sin(t * 0.3 + r.p) * 0.12, r.p + t * 0.05, Math.cos(t * 0.26 + r.p) * 0.12);
        d.scale.setScalar(r.s);
        d.updateMatrix();
        this.rockMesh.setMatrixAt(i, d.matrix);
      });
      this.rockMesh.instanceMatrix.needsUpdate = true;

      const w = this.waterUniforms;
      w.uDeep.value.copy(env.waterDeep);
      w.uLight.value.copy(env.waterLight);
      w.uFoam.value.copy(env.waterFoam);
      w.uSunDir.value.copy(env.keyDirection);
      w.uGlint.value.copy(env.glint);
      w.uIce.value = env.ice;
      w.uRain.value = env.rain;
      this.lamps.forEach((l, i) => {
        if (i >= 6) return;
        w.uLampPos.value[i].copy(l.position);
        const k = l.strength * env.lights;
        w.uLampColor.value[i].set(l.color[0] * k, l.color[1] * k, l.color[2] * k);
      });
    }
  }

  Island.sweep = sweep;
  Object.assign(LI, { Island, LAYOUT });
})(window.LondonIsland);
