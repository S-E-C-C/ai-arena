/**
 * props.js — 島上的街景與植栽（靜態或隨季節變化）
 *   Town           聯排洋房、特拉法加廣場、環球劇院、步道、路燈、電話亭、郵筒、皇家衛兵
 *   Vegetation     樹、針葉樹、灌木、草叢、花（全部使用 InstancedMesh）
 *   SeasonalDecor  各季限定擺設：春天的鬱金香與綿羊、夏天的冰淇淋車、秋天的南瓜、冬天的聖誕樹
 */
(function (LI) {
  'use strict';
  const { TAU, clamp, lerp, smoothstep, Rand, noise2 } = LI.math;
  const { GeometryBuilder } = LI;

  const WARM = '#ffc56b';
  const GLASS = '#4d6180';
  const plane = (w, h) => new THREE.PlaneGeometry(w, h);
  /** 翻轉面向，用來做傘面等薄殼的內側 */
  const inward = (g) => {
    const a = g.index.array, n = g.attributes.normal.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; }
    for (let i = 0; i < n.length; i++) n[i] = -n[i];
    return g;
  };

  /** 街區配置（島嶼座標）。先登記淨空區，之後種樹時就會自動避開 */
  const PLAN = {
    terraces: [
      { x: 14.6, z: -1.5, ry: 0, count: 5, seed: 3 },
      { x: -15.4, z: -1.7, ry: -0.3, count: 5, seed: 8 },
      { x: 10.8, z: -13.4, ry: 0.42, count: 4, seed: 21 },
    ],
    trafalgar: { x: -2.6, z: -10.2, clear: 3.2 },
    globe: { x: 1.3, z: 12.4, clear: 2.0 },
    squares: [
      { x: -5.1, z: 0.3, clear: 2.1 },   // 國會廣場：每一季的主角
      { x: 14.6, z: 6.0, clear: 2.3 },   // 塔橋東側草坪
      { x: -17.6, z: 10.3, clear: 2.3 }, // 倫敦眼西側草坪
    ],
    /** 北岸公園步道 */
    path: [[-4.2, 2.4], [-7.4, 0.6], [-7.0, -2.6], [-5.4, -6.0], [-2.6, -7.6], [1.6, -8.6], [5.4, -8.8], [10, -7.0], [12.4, -4.4], [17.2, -3.6], [20, -1.0], [20.2, 2.6]],
  };

  /* ================================================================== *
   * 城鎮
   * ================================================================== */
  class Town {
    constructor(ctx) {
      this.ctx = ctx;
      this.chimneys = [];
      const { island } = ctx;
      for (const t of PLAN.terraces) {
        const c = Math.cos(t.ry), s = -Math.sin(t.ry);
        for (let i = -t.count; i <= t.count; i++) island.exclude(t.x + c * i * 0.65, t.z + s * i * 0.65, 1.55);
      }
      for (const p of [PLAN.trafalgar, PLAN.globe, ...PLAN.squares]) island.exclude(p.x, p.z, p.clear);

      const b = new GeometryBuilder();
      this.buildPath(b);
      PLAN.terraces.forEach((t) => this.buildTerrace(b, t));
      this.buildTrafalgar(b, PLAN.trafalgar);
      this.buildGlobe(b, PLAN.globe);
      island.group.add(ctx.toon.mesh(b.build(), { name: 'town', glow: true }));
      this.buildStreetFurniture();
    }

    /** 公園步道：沿曲線掃出的扁平帶狀面 */
    buildPath(b) {
      const { island } = this.ctx;
      const curve = new THREE.CatmullRomCurve3(PLAN.path.map(([x, z]) => new THREE.Vector3(x, 0, z)));
      const pts = [], nrm = [];
      for (let i = 0; i <= 90; i++) {
        const p = curve.getPointAt(i / 90), t = curve.getTangentAt(i / 90);
        pts.push({ x: p.x, y: 0.012, z: p.z, nx: t.z, nz: -t.x });
        nrm.push({ x: t.z, z: -t.x });
        if (i % 2 === 0) island.exclude(p.x, p.z, 0.62);
      }
      const wobble = (i) => 0.05 * Math.sin(i * 0.9);
      const strip = (w, y) => LI.Island.orient(LI.Island.sweep(pts, nrm, (i) => [[-w - wobble(i), y], [w + wobble(i + 3), y]]), pts, true);
      b.add(strip(0.56, 0), '#c9b287', { outline: 0, shade: 0 });
      b.add(strip(0.46, 0.012), '#ecdcb6', { outline: 0, shade: 0 });
    }

    /* ---------------- 彩色聯排洋房 ---------------- */
    buildTerrace(b, t) {
      const rng = new Rand(t.seed * 131);
      const walls = ['#f6b4ac', '#fbe08d', '#a6d6ea', '#fdf8ee', '#c5e3b2', '#e8a27c', '#bdaee0'];
      const doors = ['#d7263d', '#1f6f8b', '#2f8f5b', '#33415c', '#f2a93b'];
      const W = 1.3;
      const start = Math.floor(rng.range(0, 7));
      b.at({ x: t.x, z: t.z, ry: t.ry }, () => {
        for (let i = 0; i < t.count; i++) {
          const x = (i - (t.count - 1) / 2) * W, h = 2.3 + (i % 2) * 0.26 + rng.range(-0.06, 0.06);
          b.at({ x }, () => this.buildHouse(b, rng, walls[(start + i * 2) % 7], [doors[i % 5], doors[(i + 2) % 5]], W, h));
          const c = Math.cos(t.ry), s = -Math.sin(t.ry), cx = x + W / 2 - 0.2, cz = -0.28;
          this.chimneys.push([t.x + c * cx - s * cz, h + 1.3, t.z + s * cx + c * cz]);
        }
      });
    }

    buildHouse(b, rng, color, doors, w, h) {
      const WHITE = '#fffaf0', SLATE = '#5d6f8d';
      const up = (from, to) => ({ uplight: { c: '#ffc98a', from, to, d: 0.12 } });
      b.box('#cfc4b2', w + 0.02, 0.16, 1.86, 0, 0, 0, { outline: 0.5 });
      b.box(color, w - 0.02, h, 1.7, 0, 0.1, 0, { shade: 0.16, ...up(0.42, 0.06) });
      b.box(WHITE, w + 0.04, 0.09, 1.84, 0, 1.0, 0, { outline: 0.4, ...up(0.3, 0.3) });
      b.box(WHITE, w + 0.05, 0.12, 1.92, 0, h + 0.06, 0, { outline: 0.6, ...up(0.15, 0.15) });
      b.gable(SLATE, w, 0.66, 1.84, 0, h + 0.18, 0, { outline: 0.8, shade: 0.2 });
      b.box('#b5694f', 0.3, 0.86, 0.44, w / 2 - 0.2, h + 0.22, -0.28, { outline: 0.7 });
      b.box('#d98a63', 0.36, 0.08, 0.5, w / 2 - 0.2, h + 1.06, -0.28, { outline: 0.4 });
      for (const z of [-0.4, -0.16]) b.cyl('#e79a6a', 0.05, 0.06, 0.16, 6, w / 2 - 0.2, h + 1.12, z, { outline: 0.3 });
      [0, 1].forEach((side) => b.at({ ry: side * Math.PI }, () => {
        const z = 0.852, dx = -0.3;
        const lit = () => ({ glow: { c: rng.next() < 0.78 ? WARM : '#ffe9c2', k: rng.next() < 0.82 ? rng.range(0.75, 1.15) : 0.08, d: rng.range(0.08, 0.85) } });
        const window = (x, y, ww, hh) => {
          b.box(WHITE, ww + 0.12, hh + 0.12, 0.05, x, y - 0.06, z, { outline: 0, shade: 0.05, ...up(0.2, 0.2) });
          b.add(plane(ww, hh), GLASS, { x, y: y + hh / 2, z: z + 0.03, outline: 0, shade: 0, ...lit() });
          b.box(WHITE, ww, 0.022, 0.02, x, y + hh / 2, z + 0.026, { outline: 0, shade: 0 });
          b.box(WHITE, 0.022, hh, 0.02, x, y, z + 0.026, { outline: 0, shade: 0 });
        };
        // 大門、台階、門楣
        b.box('#e6dccb', 0.5, 0.12, 0.3, dx, 0, z + 0.12, { outline: 0.4 });
        b.box(WHITE, 0.44, 0.82, 0.06, dx, 0.12, z, { outline: 0.4, ...up(0.4, 0.4) });
        b.arch(doors[side], 0.31, 0.72, dx, 0.13, z + 0.036, { glow: { c: '#ffb35c', k: 0.12, d: 0.1 } });
        b.arch('#fff2cf', 0.24, 0.14, dx, 0.7, z + 0.042, { glow: { c: '#ffe3a4', k: 1.1, d: 0.1 } });
        b.ball('#ffc244', 0.02, dx + 0.1, 0.46, z + 0.05, { seg: 5, rings: 4, outline: 0 });
        window(0.27, 0.36, 0.4, 0.5);
        for (let f = 0; f < 2; f++) for (const x of [-0.3, 0.27]) window(x, 1.2 + f * 0.62, 0.27, 0.42 - f * 0.06);
        // 窗台花箱
        b.box('#8a5a3d', 0.5, 0.07, 0.09, 0.27, 0.23, z + 0.05, { outline: 0 });
        for (let i = 0; i < 4; i++) b.ball(['#ff6f91', '#ffd23f', '#ffffff', '#ff9a56'][(i + side) % 4], 0.045, 0.1 + i * 0.115, 0.33, z + 0.07, { seg: 6, rings: 4, outline: 0 });
      }));
    }

    /* ---------------- 特拉法加廣場：納爾遜紀念柱、銅獅、噴泉 ---------------- */
    buildTrafalgar(b, { x, z }) {
      const STONE = '#ded3bd', LIGHT = '#f2e9d6', BRONZE = '#7a6652';
      const up = (from, to) => ({ uplight: { c: '#ffd9a0', from, to, d: 0.06 } });
      b.at({ x, z }, () => {
        b.add(new THREE.CylinderGeometry(3.0, 3.05, 0.06, 40), '#cdbf9f', { y: 0.01, outline: 0, shade: 0 });
        b.add(new THREE.CylinderGeometry(2.8, 2.8, 0.06, 40), LIGHT, { y: 0.03, outline: 0, shade: 0 });
        b.box(STONE, 2.0, 0.2, 2.0, 0, 0.05, 0, { outline: 0.6 });
        b.box(LIGHT, 1.6, 0.2, 1.6, 0, 0.25, 0, { outline: 0.6 });
        b.box(STONE, 0.98, 1.1, 0.98, 0, 0.45, 0, up(0.8, 0.5));
        b.box(LIGHT, 1.16, 0.14, 1.16, 0, 1.55, 0, { outline: 0.6, ...up(0.6, 0.6) });
        b.cyl(LIGHT, 0.25, 0.31, 4.3, 14, 0, 1.69, 0, up(0.9, 0.2));
        b.box(BRONZE, 0.68, 0.2, 0.68, 0, 5.98, 0, { outline: 0.6 });
        b.cyl(STONE, 0.24, 0.27, 0.24, 10, 0, 6.18, 0, { outline: 0.5 });
        // 納爾遜：身體、雙角帽
        b.cyl('#9aa0a8', 0.1, 0.17, 0.6, 8, 0, 6.42, 0, { outline: 0.6 });
        b.ball('#9aa0a8', 0.11, 0, 7.12, 0, { seg: 8, rings: 6, outline: 0.5 });
        b.box('#7f858e', 0.34, 0.09, 0.12, 0, 7.18, 0, { outline: 0.5 });
        for (let i = 0; i < 4; i++) b.at({ ry: (i * Math.PI) / 2 + Math.PI / 4 }, () => { // 銅獅
          b.box(LIGHT, 0.5, 0.26, 1.0, 0, 0.05, 1.86, { outline: 0.5 });
          b.box(BRONZE, 0.26, 0.24, 0.72, 0, 0.31, 1.82, { outline: 0.5 });
          b.ball(BRONZE, 0.2, 0, 0.62, 2.14, { seg: 8, rings: 6, outline: 0.5 });
          b.box(BRONZE, 0.3, 0.1, 0.3, 0, 0.31, 2.2, { outline: 0 });
        });
        for (const s of [-1, 1]) { // 噴泉
          b.cyl(STONE, 0.72, 0.76, 0.3, 18, s * 2.0, 0.05, 0, { outline: 0.6 });
          b.cyl('#69c5e2', 0.62, 0.62, 0.03, 18, s * 2.0, 0.34, 0, { outline: 0, shade: 0, glow: { c: '#4fc3ff', k: 0.7, d: 0.1 } });
          b.cyl(STONE, 0.08, 0.13, 0.5, 8, s * 2.0, 0.3, 0, { outline: 0.4 });
          b.cyl('#bfeaf7', 0.34, 0.2, 0.08, 12, s * 2.0, 0.78, 0, { outline: 0.4, glow: { c: '#8fdcff', k: 0.6, d: 0.1 } });
          b.cone('#e9faff', 0.1, 0.42, 7, s * 2.0, 0.86, 0, { outline: 0, glow: { c: '#8fdcff', k: 0.7, d: 0.1 } });
        }
      });
      this.ctx.glows.add(x, 1.4, z, '#ffd9a0', 4.4, 0.08, 0.35);
      for (const s of [-1, 1]) this.ctx.glows.add(x + s * 2.0, 0.7, z, '#5cc4ff', 2.6, 0.12, 0.5);
    }

    /* ---------------- 莎士比亞環球劇院：圓形半木造、茅草屋頂 ---------------- */
    buildGlobe(b, { x, z }) {
      const PLASTER = '#fdf5e2', TIMBER = '#7a4b33', THATCH = '#cf9f52', n = 12, R = 1.5, H = 1.36;
      const up = { uplight: { c: '#ffc98a', from: 0.55, to: 0.15, d: 0.08 } };
      b.at({ x, z, ry: 0.13 }, () => {
        b.add(new THREE.CylinderGeometry(R + 0.34, R + 0.38, 0.06, 24), '#d9c9a3', { y: 0.01, outline: 0, shade: 0 });
        b.cyl(PLASTER, R, R, H, n, 0, 0.04, 0, { shade: 0.16, ...up });
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU, side = R * Math.cos(Math.PI / n);
          b.box(TIMBER, 0.09, H, 0.09, Math.sin(a) * R, 0.04, Math.cos(a) * R, { ry: a, outline: 0.4 });
          b.at({ ry: a + Math.PI / n }, () => {
            for (const y of [0.04, 0.62, 1.3]) b.box(TIMBER, 0.72, 0.065, 0.05, 0, y, side, { outline: 0 });
            if (i % 3 === 0) { // 入口
              b.arch('#4a2f2a', 0.34, 0.5, 0, 0.06, side + 0.012, { glow: { c: WARM, k: 0.8, d: 0.14 } });
            } else {
              b.rod(TIMBER, [-0.32, 0.1, side + 0.01], [0.32, 0.62, side + 0.01], 0.024, 4, { outline: 0 });
              b.rod(TIMBER, [0.32, 0.1, side + 0.01], [-0.32, 0.62, side + 0.01], 0.024, 4, { outline: 0 });
            }
            b.box('#4d3a44', 0.24, 0.3, 0.02, 0, 0.84, side + 0.012, { outline: 0, glow: { c: WARM, k: 1.05, d: 0.1 + (i % 5) * 0.12 } });
          });
        }
        const roof = new THREE.LatheGeometry([[0.72, H - 0.02], [1.2, H + 0.66], [1.74, H - 0.06], [1.62, H - 0.16]].map(([r, y]) => new THREE.Vector2(r, y)).reverse(), n).toNonIndexed();
        roof.computeVertexNormals();
        b.add(roof, THATCH, { shade: 0.2 });
        b.cyl('#c9a777', 0.86, 0.86, 0.04, n, 0, 0.3, 0, { outline: 0, glow: { c: '#ffb45e', k: 0.7, d: 0.06 } });
        b.box(PLASTER, 0.8, 0.6, 0.5, 0, H + 0.18, -0.98, { outline: 0.6, ...up });
        b.gable(THATCH, 0.96, 0.4, 0.66, 0, H + 0.78, -0.98, { outline: 0.7 });
        b.cyl('#f2f2f2', 0.018, 0.025, 0.7, 5, 0, H + 1.12, -0.98, { outline: 0.3 });
        b.add(plane(0.42, 0.24), '#e5484d', { x: 0.22, y: H + 1.68, z: -0.98, outline: 0 });
        b.add(plane(0.42, 0.24), '#e5484d', { x: 0.22, y: H + 1.68, z: -0.985, ry: Math.PI, outline: 0 });
      });
      this.ctx.glows.add(x, 1.5, z, '#ffb45e', 4.2, 0.08, 0.36);
    }

    /* ---------------- 路燈、電話亭、郵筒、長椅、皇家衛兵 ---------------- */
    buildStreetFurniture() {
      const { island, toon, glows } = this.ctx;
      const rng = new Rand(404);
      const place = (list, geometry, o) => {
        const mesh = toon.instanced(geometry, list.length, o), d = new THREE.Object3D();
        list.forEach(([x, z, ry = 0, s = 1], i) => {
          d.position.set(x, 0, z); d.rotation.set(0, ry, 0); d.scale.setScalar(s); d.updateMatrix();
          mesh.setMatrixAt(i, d.matrix);
        });
        island.group.add(mesh);
        for (const [x, z] of list) island.exclude(x, z, 0.35);
        return mesh;
      };

      // 路燈：沿道路左右交錯、再加上步道旁
      const lamps = [];
      island.roadSamples.forEach((p, i) => {
        if (i % 13 !== 4) return;
        const s = (i / 13) % 2 < 1 ? 1 : -1;
        for (const side of [s, -s]) {
          const x = p.x + p.nx * 1.46 * side, z = p.z + p.nz * 1.46 * side;
          if (!island.isFree(x, z, 0.05)) continue;
          lamps.push([x, z, Math.atan2(p.nx, p.nz)]);
          break;
        }
      });
      for (const [x, z] of [[-6.4, 1.6], [-6.3, -4.6], [0.2, -7.6], [7.6, -7.2], [18.9, -2.9], [-13.0, 2.2], [-8.6, 3.3]]) lamps.push([x, z, 0]);
      const DARK = '#2f3a4f';
      const lamp = new GeometryBuilder();
      lamp.cyl(DARK, 0.045, 0.07, 1.36, 6, 0, 0, 0, { outline: 0.5 });
      lamp.cyl(DARK, 0.1, 0.14, 0.18, 8, 0, 0, 0, { outline: 0.4 });
      lamp.box(DARK, 0.36, 0.035, 0.035, 0, 1.16, 0, { outline: 0 });
      lamp.cyl('#fff2cc', 0.125, 0.075, 0.27, 6, 0, 1.36, 0, { outline: 0.5, glow: { c: '#ffdf9a', k: 1.7, d: 0.06 } });
      lamp.cone(DARK, 0.17, 0.15, 6, 0, 1.63, 0, { outline: 0.5 });
      lamp.ball('#ffc244', 0.04, 0, 1.82, 0, { seg: 6, rings: 4, outline: 0 });
      place(lamps, lamp.build(), { name: 'streetLamps', glow: true });
      for (const [x, z] of lamps) glows.add(x, 1.5, z, '#ffd58a', 2.7, rng.range(0.04, 0.5), 0.6);

      // 紅色電話亭
      const RED = '#dc2a3c', booth = new GeometryBuilder();
      booth.box('#a81b2f', 0.56, 0.08, 0.56, 0, 0, 0, { outline: 0.6 });
      booth.box(RED, 0.5, 1.1, 0.5, 0, 0.08, 0);
      booth.box(RED, 0.57, 0.1, 0.57, 0, 1.18, 0, { outline: 0.6 });
      booth.ball(RED, 0.3, 0, 1.27, 0, { seg: 12, rings: 7, sy: 0.42, outline: 0.6 });
      for (let i = 0; i < 4; i++) booth.at({ ry: (i * Math.PI) / 2 }, () => {
        booth.add(plane(0.38, 0.8), '#d3ecf5', { y: 0.62, z: 0.253, outline: 0, shade: 0, glow: { c: '#fff0c4', k: 0.95, d: 0.1 } });
        booth.add(plane(0.4, 0.09), '#fffaf0', { y: 1.1, z: 0.254, outline: 0, shade: 0, glow: { c: '#fff4d0', k: 0.9, d: 0.1 } });
        for (const y of [0.42, 0.62, 0.82]) booth.box(RED, 0.38, 0.022, 0.012, 0, y, 0.256, { outline: 0, shade: 0 });
        for (const x of [-0.07, 0.07]) booth.box(RED, 0.02, 0.8, 0.012, x, 0.22, 0.256, { outline: 0, shade: 0 });
      });
      const booths = [[-2.9, 1.7, 0.2], [10.6, 1.0, 0], [-6.3, 13.7, 0.3], [17.0, -9.6, -0.8], [-7.8, -8.9, 0.6]];
      place(booths, booth.build(), { name: 'phoneBooths', glow: true });
      for (const [x, z] of booths) glows.add(x, 0.75, z, '#ffe3a8', 2.3, 0.12, 0.42);

      // 郵筒
      const post = new GeometryBuilder();
      post.cyl('#23262f', 0.17, 0.18, 0.12, 12, 0, 0, 0, { outline: 0.5 });
      post.cyl(RED, 0.155, 0.155, 0.5, 12, 0, 0.12, 0, { outline: 0.7 });
      post.cyl(RED, 0.19, 0.19, 0.07, 12, 0, 0.62, 0, { outline: 0.5 });
      post.ball(RED, 0.17, 0, 0.68, 0, { seg: 10, rings: 6, sy: 0.4, outline: 0.5 });
      post.box('#23262f', 0.15, 0.03, 0.02, 0, 0.5, 0.152, { outline: 0 });
      post.box('#fffaf0', 0.11, 0.09, 0.02, 0, 0.36, 0.15, { outline: 0 });
      place([[-3.5, 1.9, 0.2], [18.2, 0.2, 0.1], [-11.8, 0.6, -0.3], [2.6, 10.2, 0.4]], post.build(), { name: 'postBoxes' });

      // 皇家衛兵：紅外套、熊皮帽
      const guard = new GeometryBuilder();
      guard.box('#22252f', 0.15, 0.2, 0.11, 0, 0, 0, { outline: 0.4 });
      guard.cyl('#dc2a3c', 0.085, 0.11, 0.27, 8, 0, 0.19, 0, { outline: 0.5 });
      guard.cyl('#fffaf0', 0.103, 0.106, 0.035, 8, 0, 0.27, 0, { outline: 0 });
      for (const x of [-0.12, 0.12]) guard.box('#dc2a3c', 0.05, 0.22, 0.07, x, 0.21, 0, { outline: 0.4 });
      guard.ball('#ffd9b8', 0.075, 0, 0.52, 0, { seg: 8, rings: 6, outline: 0.4 });
      guard.ball('#1d1e26', 0.1, 0, 0.62, -0.01, { seg: 10, rings: 7, sy: 1.25, outline: 0.4 });
      guard.box('#8a5a3d', 0.025, 0.42, 0.025, 0.15, 0.2, 0.06, { outline: 0 });
      place([[-1.0, 2.35, 0], [1.0, 2.35, 0], [6.9, 0.25, 0.16], [8.3, -0.05, 0.16], [9.7, -0.2, 0.16]], guard.build(), { name: 'guards' });

      // 河岸長椅
      const bench = new GeometryBuilder();
      for (const x of [-0.3, 0.3]) bench.box('#2f3a4f', 0.05, 0.4, 0.26, x, 0, 0, { outline: 0.3 });
      bench.box('#b9794a', 0.78, 0.045, 0.24, 0, 0.2, 0.03, { outline: 0.4 });
      bench.box('#c98a57', 0.78, 0.2, 0.04, 0, 0.3, -0.1, { outline: 0.4 });
      place([[-10.2, 3.2, -0.25], [-5.9, 4.0, -0.1], [11.6, 7.6, -1.9], [-20.2, 7.2, 2.9], [2.2, -6.6, 0.1], [9.0, -5.6, -0.3]], bench.build(), { name: 'benches' });
    }
  }

  /* ================================================================== *
   * 植栽
   * ================================================================== */
  class Vegetation {
    constructor(ctx) {
      this.ctx = ctx;
      this.dummy = new THREE.Object3D();
      this.crowns = [];       // 落葉粒子從這些樹冠飄出
      this.canopy = -1;
      this.scatterTrees();
      this.buildBushes();
      this.buildTufts();
      this.buildFlowers();
      this.setCanopy(1);
    }

    /** 飛鏢投擲法：隨機取點、檢查淨空與最小間距；靠近鏡頭的南岸種矮樹，避免遮住主角 */
    scatterTrees() {
      const { island } = this.ctx, rng = new Rand(8086);
      const broad = [], pine = [], all = [];
      for (let i = 0; i < 2600 && all.length < 82; i++) {
        const a = rng.range(0, TAU), k = Math.sqrt(rng.next()) * 0.93;
        const { x, z } = LI.Island.edgePoint(a, k);
        const front = smoothstep(4, 13, z);
        // 成林機率：低頻雜訊造成樹叢與空地，島緣與北岸較密
        const density = smoothstep(0.38, 0.72, noise2(x * 0.17 + 9, z * 0.17 + 4)) * 0.8 + smoothstep(0.62, 0.9, k) * 0.35 + (z < -4 ? 0.12 : 0);
        if (rng.next() > density) continue;
        const s = lerp(rng.range(0.78, 1.22), rng.range(0.5, 0.72), front);
        if (!island.isFree(x, z, 0.35 + s * 0.4)) continue;
        if (x > -16 && x < -5.4 && z > 12) continue;                    // 倫敦眼正前方保持開闊
        if (all.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < (0.95 * (t.s + s)) ** 2)) continue;
        const t = { x, z, s, ry: rng.range(0, TAU), tone: rng.next() < 0.6 ? rng.range(0, 0.3) : rng.range(0.7, 1), vary: rng.range(-0.5, 0.5) };
        all.push(t);
        (rng.next() < 0.22 ? pine : broad).push(t);
      }
      this.trees = broad;
      this.pines = pine;

      const { toon } = this.ctx, C = (this.crownY = 2.25);
      const crown = new GeometryBuilder();
      const puff = (r, x, y, z) => crown.ball('#ffffff', r, x, y, z, { seg: 10, rings: 7, shade: 0.05 });
      puff(0.98, 0, C, 0); puff(0.7, 0.66, C - 0.34, 0.22); puff(0.68, -0.56, C - 0.3, 0.36); puff(0.66, -0.06, C - 0.36, -0.66); puff(0.62, 0.1, C + 0.62, -0.05);
      const crownGeo = crown.build();
      crownGeo.setAttribute('aTone', new THREE.InstancedBufferAttribute(new Float32Array(broad.map((t) => t.tone)), 1));
      this.crownMesh = toon.instanced(crownGeo, broad.length, { name: 'crowns', foliage: C, sway: 0.05, swayFrom: 1.0 });

      const trunk = new GeometryBuilder(), BARK = '#8a5f45';
      trunk.cyl(BARK, 0.1, 0.17, 1.5, 7, 0, 0, 0, { shade: 0.3, outline: 0.7 });
      for (let i = 0; i < 5; i++) { // 枝條：夏天藏在樹冠裡，冬天樹冠縮小後會露出來
        const a = i * 1.257 + 0.4, r = 0.42 + (i % 2) * 0.2, y = 2.05 + (i % 3) * 0.32;
        trunk.rod(BARK, [0, 1.05 + i * 0.09, 0], [Math.cos(a) * r, y, Math.sin(a) * r], 0.055, 5, { rEnd: 0.022, outline: 0.5 });
      }
      this.trunkMesh = toon.instanced(trunk.build(), broad.length, { name: 'trunks' });

      const cone = new GeometryBuilder(), GREEN = ['#2f8057', '#38905f', '#45a06a'];
      cone.cyl(BARK, 0.09, 0.13, 0.6, 6, 0, 0, 0, { outline: 0.6 });
      [[0.86, 1.25, 0.42], [0.68, 1.1, 1.05], [0.48, 1.0, 1.68]].forEach(([r, h, y], i) => cone.cone(GREEN[i], r, h, 9, 0, y, 0, { shade: 0.3 }));
      this.pineMesh = toon.instanced(cone.build(), pine.length, { name: 'pines', sway: 0.03, swayFrom: 0.6 });

      const d = this.dummy;
      const write = (mesh, list) => list.forEach((t, i) => {
        d.position.set(t.x, 0, t.z); d.rotation.set(0, t.ry, 0); d.scale.setScalar(t.s); d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      });
      write(this.trunkMesh, broad);
      write(this.pineMesh, pine);
      island.group.add(this.trunkMesh, this.crownMesh, this.pineMesh);
      for (const t of broad) this.crowns.push({ x: t.x, y: C * t.s, z: t.z, r: t.s * 1.1 });
      for (const t of all) island.exclude(t.x, t.z, 0.3);
    }

    /**
     * 樹冠大小隨季節改變（冬天縮小、露出枝條）。
     * 直接改寫 InstancedMesh 矩陣，本體、描邊與陰影會同步；只有換季期間才需要更新。
     */
    setCanopy(k) {
      if (Math.abs(k - this.canopy) < 0.002) return;
      this.canopy = k;
      const d = this.dummy, C = this.crownY;
      this.trees.forEach((t, i) => {
        const c = clamp(k + t.vary * (1 - k) * 0.9, 0.05, 1.2);
        d.position.set(t.x, C * t.s * (1 - c) * 0.96, t.z);
        d.rotation.set(0, t.ry, 0);
        d.scale.setScalar(t.s * c);
        d.updateMatrix();
        this.crownMesh.setMatrixAt(i, d.matrix);
      });
      this.crownMesh.instanceMatrix.needsUpdate = true;
    }

    /** 在空地上隨機取 n 個點 */
    spots(rng, n, margin, accept) {
      const { island } = this.ctx, out = [];
      for (let i = 0; i < n * 40 && out.length < n; i++) {
        const { x, z } = LI.Island.edgePoint(rng.range(0, TAU), Math.sqrt(rng.next()) * 0.95);
        if (island.isFree(x, z, margin) && (!accept || accept(x, z))) out.push({ x, z, ry: rng.range(0, TAU), r: rng.next() });
      }
      return out;
    }

    fill(geometry, list, scale, options) {
      const mesh = this.ctx.toon.instanced(geometry, list.length, options), d = this.dummy;
      list.forEach((p, i) => {
        d.position.set(p.x, 0, p.z); d.rotation.set(0, p.ry, 0); d.scale.setScalar(scale(p)); d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      });
      this.ctx.island.group.add(mesh);
      return mesh;
    }

    buildBushes() {
      const rng = new Rand(515);
      const b = new GeometryBuilder();
      b.ball('#ffffff', 0.5, 0, 0.3, 0, { seg: 9, rings: 6, sy: 0.85, shade: 0.12 });
      b.ball('#f4f4f4', 0.36, 0.42, 0.22, 0.12, { seg: 8, rings: 5, sy: 0.85, shade: 0.12 });
      b.ball('#f4f4f4', 0.33, -0.36, 0.2, 0.2, { seg: 8, rings: 5, sy: 0.85, shade: 0.12 });
      const list = this.spots(rng, 44, 0.12);
      const g = b.build();
      g.setAttribute('aTone', new THREE.InstancedBufferAttribute(new Float32Array(list.map((p) => p.r * 0.6)), 1));
      this.fill(g, list, (p) => 0.55 + p.r * 0.5, { name: 'bushes', foliage: 0.42 });
    }

    /** 草叢：三片葉片，顏色直接取自地面著色器，因此會跟著季節一起變色、覆雪 */
    buildTufts() {
      const blades = [];
      for (let i = 0; i < 4; i++) {
        const a = i * 1.7, c = Math.cos(a), s = Math.sin(a), w = 0.055, lean = 0.12;
        blades.push(-c * w + s * 0.05, 0, -s * w, c * w + s * 0.05, 0, s * w, s * 0.05 + s * lean, 0.3 - i * 0.035, -c * lean);
      }
      const n = blades.length / 3;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => (Math.floor(i / 3) % 3 === 2 ? 1.32 : 0.86)), 3));
      const list = this.spots(new Rand(99), 520, -0.3);
      this.fill(g, list, (p) => 0.7 + p.r * 0.75, { name: 'tufts', ground: true, double: true, sway: 0.45, outline: false, cast: false });
    }

    buildFlowers() {
      const rng = new Rand(640);
      const b = new GeometryBuilder();
      for (let i = 0; i < 6; i++) {
        const a = i * 1.05 + rng.range(-0.3, 0.3), r = i === 0 ? 0 : rng.range(0.16, 0.38), h = rng.range(0.16, 0.28);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        b.add(new THREE.CylinderGeometry(0.09, 0.03, 0.07, 6), '#ffffff', { x, y: h, z, rx: rng.range(-0.3, 0.3), outline: 0, shade: 0.2 });
        b.cone('#ffe9a0', 0.035, 0.05, 5, x, h + 0.03, z, { outline: 0, shade: 0 });
      }
      const list = this.spots(rng, 58, -0.1, (x, z) => z > -9);
      this.flowers = this.fill(b.build(), list, (p) => 0.85 + p.r * 0.5, { name: 'flowers', instanceColor: true, snow: 0.3, sway: 0.2, outline: false, cast: false });
      const c = new THREE.Color();
      list.forEach((_, i) => this.flowers.setColorAt(i, c.set(['#ff7da6', '#ffd23f', '#ffffff', '#c58bff', '#ff6b5e', '#ff9ecb'][i % 6])));
    }

    /** @param {number} bloom 花開程度 0..1；直接壓縮高度讓花叢從草地長出來 */
    setBloom(bloom) {
      this.flowers.visible = bloom > 0.02;
      this.flowers.scale.y = Math.max(bloom, 0.001);
    }
  }

  /* ================================================================== *
   * 季節限定擺設：權重升高時以「彈跳」方式長出來，淡出時縮回地面
   * ================================================================== */
  class SeasonalDecor {
    constructor(ctx) {
      this.ctx = ctx;
      const [A, B, C] = PLAN.squares;
      const plaza = new GeometryBuilder();
      plaza.add(new THREE.CylinderGeometry(1.95, 2.0, 0.06, 32), '#cdbf9f', { x: A.x, y: 0.005, z: A.z, outline: 0, shade: 0 });
      plaza.add(new THREE.CylinderGeometry(1.76, 1.76, 0.06, 32), '#eee3ca', { x: A.x, y: 0.025, z: A.z, outline: 0, shade: 0 });
      ctx.island.group.add(ctx.toon.mesh(plaza.build(), { name: 'square', outline: false, snow: 0.7, cast: false }));

      this.sets = [
        this.build('spring', [[A, (b) => this.tulips(b)], [B, (b) => this.sheep(b, 4)], [C, (b) => this.sheep(b, 7)]]),
        this.build('summer', [[A, (b) => this.iceCreamVan(b)], [B, (b) => this.picnic(b, '#ff5d73')], [C, (b) => this.picnic(b, '#2fa4d7')]]),
        this.build('autumn', [[A, (b) => this.harvest(b)], [B, (b) => this.leafPiles(b, 5)], [C, (b) => this.leafPiles(b, 9)]]),
        this.build('winter', [[A, (b) => this.christmasTree(b)], [B, (b) => this.snowmen(b)], [C, (b) => this.snowmen(b)]]),
      ];

      // 聖誕樹燈串光暈
      const xmas = this.sets[3].groups[0];
      this.fairy = new LI.GlowField(ctx, xmas);
      for (const [x, y, z, c] of this.bulbs) this.fairy.add(x, y, z, c, 0.95, 0.02 + ((x * 7.3 + y * 3.1) % 1 + 1) % 1 * 0.4, 0.8);
      this.fairy.add(0, 4.5, 0, '#ffe58a', 3.4, 0.03, 0.9);
      this.fairy.build();
    }

    build(name, sites) {
      const groups = sites.map(([site, fn]) => {
        const b = new GeometryBuilder();
        fn(b);
        const group = new THREE.Group();
        group.name = `decor:${name}`;
        group.position.set(site.x, 0.03, site.z);
        group.add(this.ctx.toon.mesh(b.build(), { name: `decor-${name}`, glow: true, snow: name === 'winter' ? 1 : 0.4 }));
        group.visible = false;
        this.ctx.island.group.add(group);
        return group;
      });
      return { groups, k: 0 };
    }

    /* ---- 春 ---- */
    tulips(b) {
      const colors = ['#ff5d73', '#ffd23f', '#ff9ecb', '#ffffff', '#b98bff'];
      b.cyl('#a8764f', 1.5, 1.56, 0.16, 28, 0, 0, 0, { outline: 0.6 });
      b.cyl('#6fae4a', 1.4, 1.4, 0.06, 28, 0, 0.14, 0, { outline: 0 });
      [[1.18, 22], [0.86, 16], [0.52, 10], [0.2, 4]].forEach(([r, n], ring) => {
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + ring, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.3 + ring * 0.09;
          b.cyl('#4c9a3f', 0.018, 0.022, h, 4, x, 0.18, z, { outline: 0 });
          b.add(new THREE.CylinderGeometry(0.085, 0.05, 0.15, 6), colors[ring % 5], { x, y: 0.22 + h, z, outline: 0.4, shade: 0.2 });
        }
      });
    }
    sheep(b, seed) {
      const rng = new Rand(seed * 71);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + rng.range(-0.3, 0.3), r = rng.range(0.6, 1.5);
        b.at({ x: Math.cos(a) * r, z: Math.sin(a) * r, ry: rng.range(0, TAU), s: rng.range(0.85, 1.15) * (i === 3 ? 0.62 : 1) }, () => {
          b.ball('#fffdf6', 0.27, 0, 0.42, 0, { seg: 10, rings: 7, sx: 1.25 });
          for (const [x, y, z] of [[0.2, 0.52, 0.12], [-0.2, 0.52, -0.1], [0, 0.6, 0.05], [-0.26, 0.4, 0.12], [0.18, 0.44, -0.16]]) b.ball('#ffffff', 0.15, x, y, z, { seg: 8, rings: 6, outline: 0.7 });
          b.ball('#3a3440', 0.12, 0.4, 0.52, 0, { seg: 8, rings: 6, sx: 1.2, outline: 0.6 });
          b.ball('#fffdf6', 0.09, 0.36, 0.64, 0, { seg: 7, rings: 5, outline: 0.4 });
          for (const x of [-0.17, 0.17]) for (const z of [-0.12, 0.12]) b.cyl('#3a3440', 0.035, 0.03, 0.24, 5, x, 0, z, { outline: 0.4 });
        });
      }
    }

    /* ---- 夏 ---- */
    parasol(b, x, z, color, s = 1) {
      b.at({ x, z, s }, () => {
        b.cyl('#fffaf0', 0.03, 0.03, 1.5, 6, 0, 0, 0, { outline: 0.4 });
        for (let i = 0; i < 10; i++) b.add(new THREE.ConeGeometry(0.95, 0.42, 1, 1, true, (i / 10) * TAU, TAU / 10), i % 2 ? '#fffaf0' : color, { y: 1.58, shade: 0.06, outline: 0.7 });
        b.add(inward(new THREE.ConeGeometry(0.93, 0.4, 10, 1, true)), '#e9d9c4', { y: 1.57, shade: 0, outline: 0 });
        b.ball(color, 0.06, 0, 1.82, 0, { seg: 7, rings: 5, outline: 0.4 });
      });
    }
    iceCreamVan(b) {
      const PINK = '#ff9ec4', CREAM = '#fff6e2', MINT = '#8fe0cf';
      b.at({ x: -0.15, z: -0.25, ry: 0.3 }, () => {
        b.box(CREAM, 1.9, 0.5, 0.86, 0, 0.16, 0, { shade: 0.08 });
        b.box(PINK, 1.92, 0.12, 0.88, 0, 0.3, 0, { outline: 0, shade: 0 });
        b.box(CREAM, 1.36, 0.62, 0.84, -0.26, 0.66, 0, { shade: 0.05 });
        b.box(PINK, 1.46, 0.09, 0.94, -0.26, 1.26, 0, { outline: 0.6 });
        b.box('#7fc7e6', 0.34, 0.34, 0.72, 0.6, 0.62, 0, { rz: 0.32, outline: 0.5, glow: { c: '#ffe9bd', k: 0.5, d: 0.2 } });
        b.add(plane(0.86, 0.36), '#5a6c86', { x: -0.3, y: 1.0, z: 0.426, outline: 0, glow: { c: '#ffe2a0', k: 1.1, d: 0.08 } });
        for (let i = 0; i < 6; i++) b.box(i % 2 ? '#ffffff' : '#ff6f91', 0.16, 0.04, 0.34, -0.7 + i * 0.16, 1.18, 0.56, { rx: 0.35, outline: 0, shade: 0 });
        b.box(MINT, 0.98, 0.05, 0.16, -0.3, 0.76, 0.5, { outline: 0.4 });
        for (const x of [-0.58, 0.58]) for (const z of [-0.4, 0.4]) {
          b.add(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 14), '#2b2d38', { x, y: 0.17, z, rx: Math.PI / 2, outline: 0.5 });
          b.add(new THREE.CylinderGeometry(0.08, 0.08, 0.13, 10), PINK, { x, y: 0.17, z, rx: Math.PI / 2, outline: 0 });
        }
        for (const z of [-0.26, 0.26]) b.ball('#fff6c9', 0.07, 0.96, 0.42, z, { seg: 8, rings: 6, outline: 0.4, glow: { c: '#fff0b0', k: 1.4, d: 0.1 } });
        // 車頂的巨大甜筒
        b.add(new THREE.ConeGeometry(0.24, 0.62, 10), '#e9a85c', { x: -0.3, y: 1.62, z: 0, rx: Math.PI, outline: 0.7 });
        b.ball('#fff3e0', 0.29, -0.3, 2.04, 0, { seg: 12, rings: 8, glow: { c: '#ffe9c4', k: 0.35, d: 0.1 } });
        b.ball(PINK, 0.23, -0.3, 2.34, 0, { seg: 12, rings: 8, glow: { c: '#ff9ec4', k: 0.35, d: 0.1 } });
        b.ball('#e0263a', 0.08, -0.26, 2.6, 0, { seg: 8, rings: 6, outline: 0.5 });
        b.box('#8a5a3d', 0.06, 0.42, 0.06, -0.12, 2.3, 0.02, { rz: -0.5, outline: 0.4 });
      });
      this.parasol(b, 0.95, 0.95, '#ff6f91', 0.82);
    }
    picnic(b, color) {
      this.parasol(b, 0.5, -0.4, color, 1.05);
      this.parasol(b, -1.05, 0.5, '#ffc93c', 0.9);
      const blanket = (x, z, ry, c) => b.at({ x, z, ry }, () => {
        for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) b.box((i + j) % 2 ? '#ffffff' : c, 0.3, 0.02, 0.3, (i - 1.5) * 0.3, 0.005, (j - 1) * 0.3, { outline: 0, shade: 0 });
        b.box('#c98a57', 0.3, 0.17, 0.2, 0.25, 0.02, 0.1, { outline: 0.5 });
        b.ball('#ff5d5d', 0.07, -0.2, 0.08, 0.1, { seg: 7, rings: 5, outline: 0.3 });
        b.ball('#8fd35f', 0.12, -0.3, 0.1, -0.18, { seg: 8, rings: 6, outline: 0.4 });
      });
      blanket(0.6, 0.7, 0.3, color);
      blanket(-1.0, -0.6, -0.4, '#ffb52e');
      b.ball('#ffffff', 0.17, 0.0, 0.17, 1.3, { seg: 10, rings: 8, outline: 0.6 });
      b.ball(color, 0.172, 0.0, 0.17, 1.3, { seg: 10, rings: 8, sx: 0.4, outline: 0 });
    }

    /* ---- 秋 ---- */
    pumpkin(b, x, z, r, y = 0) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        b.ball(i % 2 ? '#f58a2b' : '#ff9d3b', r * 0.62, x + Math.cos(a) * r * 0.42, y + r * 0.62, z + Math.sin(a) * r * 0.42, { seg: 8, rings: 7, sy: 1.05, outline: 0.6, shade: 0.25 });
      }
      b.cyl('#5d8a3a', r * 0.09, r * 0.14, r * 0.4, 5, x, y + r * 1.15, z, { rz: 0.2, outline: 0.4 });
    }
    harvest(b) {
      const hay = (x, y, z, ry) => b.at({ x, y, z, ry }, () => {
        b.box('#e6b94e', 1.0, 0.46, 0.56, 0, 0, 0, { shade: 0.2 });
        for (const o of [-0.26, 0.26]) b.box('#b9853a', 0.06, 0.48, 0.58, o, -0.01, 0, { outline: 0 });
      });
      hay(-0.55, 0, -0.35, 0.2); hay(0.55, 0, -0.4, -0.15); hay(0, 0.46, -0.4, 0.05);
      this.pumpkin(b, 0, 0.55, 0.46); this.pumpkin(b, -0.85, 0.6, 0.34); this.pumpkin(b, 0.82, 0.62, 0.3); this.pumpkin(b, 0.05, -0.38, 0.28, 0.92);
      this.pumpkin(b, 1.25, 0.05, 0.22);
      // 稻草人
      b.at({ x: -1.15, z: -0.35, ry: 0.35 }, () => {
        b.box('#8a5a3d', 0.07, 1.5, 0.07, 0, 0, 0, { outline: 0.4 });
        b.box('#c8553d', 1.0, 0.17, 0.2, 0, 1.0, 0, { outline: 0.6 });
        b.box('#c8553d', 0.42, 0.5, 0.26, 0, 0.66, 0, { outline: 0.6 });
        b.ball('#f1d9a4', 0.18, 0, 1.36, 0, { seg: 9, rings: 7, outline: 0.6 });
        b.cyl('#7a4b33', 0.3, 0.32, 0.04, 12, 0, 1.46, 0, { outline: 0.5 });
        b.cone('#8a5a3d', 0.19, 0.3, 10, 0, 1.5, 0, { outline: 0.5 });
      });
    }
    leafPiles(b, seed) {
      const rng = new Rand(seed * 37), colors = ['#e8632a', '#f2a12e', '#cf3f2b', '#ffc43d', '#b5432a'];
      for (let p = 0; p < 4; p++) {
        const a = (p / 4) * TAU + rng.range(-0.4, 0.4), r = p === 0 ? 0.2 : rng.range(1.0, 1.6), x = Math.cos(a) * r, z = Math.sin(a) * r, s = p === 0 ? 1 : rng.range(0.5, 0.8);
        b.ball('#cf5a2a', 0.62 * s, x, 0, z, { seg: 11, rings: 6, sy: 0.72, outline: 0.8, shade: 0.25 });
        for (let i = 0; i < 26; i++) { // 覆在表面的葉片
          const t = rng.range(0, TAU), e = Math.acos(rng.range(0.12, 0.98)), q = 0.64 * s;
          b.add(new THREE.CircleGeometry(0.13 * (0.7 + 0.5 * s), 5), rng.pick(colors), {
            x: x + Math.cos(t) * Math.sin(e) * q, y: Math.cos(e) * q * 0.72 + 0.02, z: z + Math.sin(t) * Math.sin(e) * q,
            ry: -t + Math.PI / 2, rx: -Math.PI / 2 + e * 0.8, order: 'YXZ', outline: 0, shade: 0,
          });
        }
      }
      this.pumpkin(b, 0.5, 0.95, 0.27);
    }

    /* ---- 冬 ---- */
    christmasTree(b) {
      this.bulbs = [];
      const colors = ['#ff5a5a', '#ffd23f', '#5cc8ff', '#ff8ad8', '#8dff9a'];
      b.cyl('#c0392b', 0.42, 0.34, 0.42, 12, 0, 0, 0, { outline: 0.7 });
      b.cyl('#8a5f45', 0.14, 0.16, 0.5, 7, 0, 0.3, 0, { outline: 0.5 });
      const tiers = [[1.3, 1.45, 0.55], [1.06, 1.3, 1.3], [0.8, 1.15, 2.05], [0.54, 1.0, 2.8]];
      tiers.forEach(([r, h, y], j) => {
        b.cone(['#1f7a4d', '#258656', '#2c925f', '#359e69'][j], r, h, 14, 0, y, 0, { shade: 0.32, uplight: { c: '#ffd58a', from: 0.5, to: 0.2, d: 0.04 } });
        const n = 9 - j * 2;
        for (let i = 0; i < n; i++) { // 彩球燈泡
          const a = (i / n) * TAU + j * 0.55, k = 0.92, c = colors[(i + j * 2) % 5];
          const x = Math.cos(a) * r * k, z = Math.sin(a) * r * k, yy = y + h * (1 - k) - 0.02;
          b.ball(c, 0.085, x, yy, z, { seg: 8, rings: 6, outline: 0.4, shade: 0, glow: { c, k: 1.5, d: 0.02 + i * 0.05 } });
          this.bulbs.push([x, yy, z, c]);
        }
        // 金色彩帶
        const m = 26;
        for (let i = 0; i < m; i++) {
          const a0 = (i / m) * TAU, a1 = ((i + 1) / m) * TAU, q = (a) => 0.52 + 0.06 * Math.sin(a * 5 + j);
          const at = (a) => [Math.cos(a) * r * (1 - q(a) + 0.03), y + h * q(a), Math.sin(a) * r * (1 - q(a) + 0.03)];
          b.rod('#ffcf4a', at(a0), at(a1), 0.03, 4, { outline: 0, shade: 0, glow: { c: '#ffd76a', k: 0.9, d: 0.05 } });
        }
      });
      const star = new THREE.Shape();
      for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU + Math.PI / 2, r = i % 2 ? 0.14 : 0.34; i ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      b.add(new THREE.ExtrudeGeometry(star, { depth: 0.1, bevelEnabled: false }), '#ffd23f', { y: 4.02, z: -0.05, outline: 0.7, glow: { c: '#ffe58a', k: 1.6, d: 0.02 } });
      // 禮物
      for (const [x, z, s, c, r] of [[0.95, 0.75, 0.38, '#e0263a', '#ffd23f'], [-0.9, 0.85, 0.44, '#2f7fd6', '#ffffff'], [0.2, 1.3, 0.3, '#3fae6a', '#ff5d73'], [1.35, 0.1, 0.28, '#ffb52e', '#e0263a']]) {
        b.at({ x, z, ry: x * 2 }, () => {
          b.box(c, s, s * 0.8, s, 0, 0, 0, { outline: 0.6 });
          b.box(r, s * 0.2, s * 0.82, s * 1.02, 0, 0, 0, { outline: 0, shade: 0 });
          b.box(r, s * 1.02, s * 0.82, s * 0.2, 0, 0, 0, { outline: 0, shade: 0 });
          for (const o of [-1, 1]) b.ball(r, s * 0.16, o * s * 0.16, s * 0.88, 0, { seg: 7, rings: 5, sx: 1.2, sy: 0.6, outline: 0.3 });
        });
      }
    }
    snowmen(b) {
      const man = (x, z, s, ry, scarf) => b.at({ x, z, s, ry }, () => {
        b.ball('#f6faff', 0.44, 0, 0.36, 0, { seg: 13, rings: 9, shade: 0.12 });
        b.ball('#fbfdff', 0.32, 0, 0.94, 0, { seg: 13, rings: 9, shade: 0.12 });
        b.ball('#ffffff', 0.24, 0, 1.38, 0, { seg: 12, rings: 9, shade: 0.1 });
        b.add(new THREE.ConeGeometry(0.05, 0.28, 6), '#ff8a2b', { y: 1.38, z: 0.34, rx: Math.PI / 2, outline: 0.4 });
        for (const e of [-0.08, 0.08]) b.ball('#22252f', 0.032, e, 1.46, 0.215, { seg: 6, rings: 5, outline: 0 });
        for (const y of [0.84, 1.0]) b.ball('#22252f', 0.034, 0, y, 0.315, { seg: 6, rings: 5, outline: 0 });
        b.add(new THREE.TorusGeometry(0.21, 0.06, 6, 14), scarf, { y: 1.19, rx: Math.PI / 2, outline: 0.6 });
        b.box(scarf, 0.11, 0.34, 0.05, 0.13, 0.82, 0.29, { rz: 0.12, outline: 0.5 });
        b.cyl('#2c2f3d', 0.3, 0.3, 0.04, 14, 0, 1.55, 0, { outline: 0.5 });
        b.cyl('#2c2f3d', 0.19, 0.2, 0.27, 14, 0, 1.58, 0, { outline: 0.6 });
        b.cyl(scarf, 0.205, 0.205, 0.06, 14, 0, 1.6, 0, { outline: 0 });
        b.rod('#7a4b33', [0.28, 1.0, 0], [0.72, 1.28, 0.06], 0.026, 4, { outline: 0.4 });
        b.rod('#7a4b33', [-0.28, 1.0, 0], [-0.7, 1.18, 0.1], 0.026, 4, { outline: 0.4 });
      });
      man(-0.35, 0.2, 1.1, 0.25, '#e0263a');
      man(0.85, -0.25, 0.8, -0.35, '#2f7fd6');
      for (let i = 0; i < 5; i++) b.ball('#ffffff', 0.12, 1.3 + (i % 3) * 0.22 - (i > 2 ? -0.11 : 0), i > 2 ? 0.28 : 0.1, 0.9, { seg: 8, rings: 6, outline: 0.5 });
    }

    /** @param {Float32Array} weights 四季權重 */
    update(weights, time) {
      for (let s = 0; s < 4; s++) {
        const set = this.sets[s];
        const w = smoothstep(0.35, 0.95, weights[s]);
        // 帶回彈的彈出曲線（easeOutBack）
        const e = w <= 0 ? 0 : 1 + 2.7 * (w - 1) ** 3 + 1.7 * (w - 1) ** 2;
        set.groups.forEach((g) => { g.visible = e > 0.01; if (g.visible) g.scale.setScalar(Math.max(e, 0.01)); });
      }
      const sway = this.sets[3].groups[0];
      if (sway.visible) sway.rotation.y = Math.sin(time * 0.2) * 0.06;
    }
  }

  Object.assign(LI, { Town, Vegetation, SeasonalDecor });
  LI.PLAN = PLAN;
})(window.LondonIsland);
