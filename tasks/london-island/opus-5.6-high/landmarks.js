'use strict';
/* ------------------------------------------------------------------
 * landmarks.js — 大笨鐘、倫敦眼、塔橋，以及聖保羅大教堂等街景
 * 每個類別：constructor 建模、update(dt, state) 動畫、interact() 點擊反應
 * ---------------------------------------------------------------- */

const PALETTE = {
  lime: '#f0cf94', limeDark: '#d9ae6d', gold: '#f2b632', slate: '#3f6d86', slateDark: '#2f5570',
  ink: '#262b4d', glass: '#86b9d6', cream: '#fff4d8', warm: '#ffb84d',
};
const WINDOW = (group, th, gi = 1) => ({ glow: '#ffb653', group, th, gi, ol: 0, surface: SURFACE.NO_SNOW });

/** 地標共同介面 */
class Landmark {
  constructor(lib, name, pick) {
    this.lib = lib;
    this.name = name;
    this.pick = pick; // 點擊偵測用的包圍球 {x,y,z,r}（島嶼座標）
    this.group = new THREE.Group();
  }
  /** 點光源常駐場景、只改 intensity：避免燈光數量變動造成 shader 重新編譯 */
  addPointLight(color, max, distance, x, y, z, lightGroup) {
    const l = new THREE.PointLight(color, 0, distance, 1.6);
    l.position.set(x, y, z);
    l.userData = { max, lightGroup };
    this.group.add(l);
    (this.pointLights = this.pointLights || []).push(l);
  }
  updateLights(levels) {
    for (const l of this.pointLights || []) l.intensity = l.userData.max * levels[l.userData.lightGroup];
  }
  update() {}
  interact() {}
}

/* ================================================================== */
class BigBen extends Landmark {
  constructor(lib) {
    super(lib, '大笨鐘', { x: 0, y: 9, z: 0, r: 4.2 });
    this.ring = 0;
    const b = new GeometryBuilder(), P = PALETTE, G = LIGHT.BIGBEN;
    const flood = (gi) => ({ glow: '#c86a1e', group: G, th: 0.1, gi }); // 石材被泛光燈打亮的效果

    // 基座與塔身
    b.box(4.5, 0.3, 4.5, 0, 0, 0, '#d9c19a').box(3.9, 0.45, 3.9, 0, 0.3, 0, P.limeDark, flood(0.34));
    b.box(2.9, 8.9, 2.9, 0, 0.7, 0, P.lime, flood(0.3));
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.box(0.56, 9.0, 0.56, x * 1.42, 0.7, z * 1.42, P.limeDark, flood(0.42));
    // 橫向線腳
    [2.7, 5.0, 7.3].forEach((y) => b.box(3.28, 0.2, 3.28, 0, y, 0, P.limeDark, flood(0.4)));

    for (let k = 0; k < 4; k++) { // 四面相同的細節
      b.push(0, 0, 0, (k * Math.PI) / 2);
      for (const x of [-0.72, -0.24, 0.24, 0.72]) b.box(0.13, 8.8, 0.14, x, 0.75, 1.5, P.limeDark, { ...flood(0.4), ol: 0.5 });
      for (let j = 0; j < 4; j++) for (const x of [-0.48, 0, 0.48]) {
        b.box(0.2, 1.25, 0.05, x, 1.15 + j * 2.3 - (j ? 0.1 : 0), 1.46, '#5b4b5f', WINDOW(G, 0.15 + 0.6 * Math.abs(Math.sin(j * 7 + x * 9 + k * 3))));
      }
      // 門
      b.box(0.8, 1.1, 0.12, 0, 0.75, 1.93, '#6b3f34', { ol: 0.5 });
      b.pop();
    }
    // 鐘室：向外挑出
    b.taper(3.75, 3.75, 0.55, 0.8, 0, 9.35, 0, P.limeDark, { ...flood(0.5), r: [Math.PI, 0, 0] });
    b.box(3.75, 3.5, 3.75, 0, 9.9, 0, P.lime, flood(0.34));
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      b.cyl(0.27, 0.27, 3.9, x * 1.83, 9.7, z * 1.83, P.limeDark, { ...flood(0.45), seg: 8, flat: true });
      b.cyl(0.02, 0.3, 1.0, x * 1.83, 13.6, z * 1.83, P.slate, { seg: 8, flat: true });
      b.sphere(0.1, x * 1.83, 14.65, z * 1.83, P.gold, { seg: 8 });
    }
    for (let k = 0; k < 4; k++) {
      b.push(0, 0, 0, (k * Math.PI) / 2);
      b.box(3.1, 3.1, 0.1, 0, 10.1, 1.88, P.slateDark, { ol: 0 });
      b.disc(1.47, 0.16, 0, 11.65, 1.93, P.gold, { seg: 36, glow: '#c8741a', group: G, gi: 0.6 });
      b.disc(1.29, 0.2, 0, 11.65, 1.95, P.cream, { seg: 36, glow: '#ffd98c', group: G, gi: 0.85, ol: 0, surface: SURFACE.NO_SNOW });
      b.torus(0.82, 0.018, 0, 11.65, 2.05, '#8a6f52', { seg: 32, ol: 0 });
      for (let h = 0; h < 12; h++) {
        const a = (h / 12) * TAU, big = h % 3 === 0, r = 1.06;
        b.box(big ? 0.1 : 0.055, big ? 0.3 : 0.2, 0.03, 0, 0, 0, P.ink, { ol: 0, surface: SURFACE.NO_SNOW });
        const part = b.parts[b.parts.length - 1]; // 重新定位為繞圓心排列
        part.m.copy(b.stack[b.stack.length - 1]).multiply(new THREE.Matrix4().compose(
          new THREE.Vector3(Math.sin(a) * r, 11.65 + Math.cos(a) * r, 2.06),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -a)),
          new THREE.Vector3(big ? 0.1 : 0.055, big ? 0.3 : 0.2, 0.03)));
      }
      for (const [x, y] of [[1.36, 10.3], [-1.36, 10.3], [1.36, 13.0], [-1.36, 13.0]]) b.box(0.26, 0.26, 0.08, x, y - 0.13, 1.95, P.gold, { ol: 0 });
      // 鐘樓拱窗
      b.box(3.3, 1.25, 0.06, 0, 13.7, 1.35, '#7a4b2c', { ...WINDOW(G, 0.05, 1.15) });
      for (let i = -3; i <= 3; i++) b.box(0.16, 1.3, 0.2, i * 0.5, 13.7, 1.48, P.limeDark, { ...flood(0.7), ol: 0.6 });
      // 屋頂老虎窗
      b.box(0.5, 0.6, 0.3, 0, 15.5, 1.42, P.gold, { ol: 0.6 }).box(0.26, 0.34, 0.05, 0, 15.6, 1.58, '#6d4b2a', WINDOW(G, 0.3));
      b.pop();
    }
    b.box(4.1, 0.26, 4.1, 0, 13.4, 0, P.gold);
    b.box(2.7, 1.3, 2.7, 0, 13.66, 0, '#8a5a34', { ol: 0 });
    b.box(3.7, 0.24, 3.7, 0, 14.95, 0, P.gold);
    // 雙段式屋頂與尖塔
    b.taper(3.6, 3.6, 2.0, 0.5, 0, 15.18, 0, P.slate);
    b.box(1.9, 0.16, 1.9, 0, 17.15, 0, P.gold);
    b.box(1.25, 0.85, 1.25, 0, 17.3, 0, '#ffdf9a', { glow: '#ffc861', group: G, gi: 1.2, surface: SURFACE.NO_SNOW });
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.box(0.22, 0.9, 0.22, x * 0.68, 17.3, z * 0.68, P.gold);
    b.box(1.8, 0.16, 1.8, 0, 18.15, 0, P.gold);
    b.taper(1.7, 1.7, 3.0, 0.06, 0, 18.3, 0, P.slate);
    b.cyl(0.05, 0.05, 0.9, 0, 21.2, 0, P.gold, { seg: 6 }).sphere(0.2, 0, 21.4, 0, P.gold, { seg: 10 }).sphere(0.11, 0, 22.05, 0, P.gold, { seg: 8 });
    this.group.add(lib.mesh(b.build()));

    // 指針（四面共 8 支，合併成 2 個 InstancedMesh）
    const hand = (len, w) => {
      const h = new GeometryBuilder();
      h.box(w, len, 0.05, 0, -0.16, 0, PALETTE.ink, { surface: SURFACE.NO_SNOW }).taper(w * 2.1, 0.05, w * 3.2, 0.05, 0, len - 0.26, 0, PALETTE.ink, { surface: SURFACE.NO_SNOW });
      h.disc(w * 1.5, 0.07, 0, 0, 0, PALETTE.ink, { seg: 12, surface: SURFACE.NO_SNOW });
      return h.build();
    };
    this.minute = lib.instanced(hand(1.2, 0.075), 4, { outline: false, cast: false });
    this.hour = lib.instanced(hand(0.82, 0.12), 4, { outline: false, cast: false });
    this.group.add(this.minute, this.hour);
    this._m = new THREE.Matrix4(); this._r = new THREE.Matrix4(); this._t = new THREE.Matrix4();

    const halos = new HaloField();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      halos.add(Math.sin(a) * 2.2, 11.65, Math.cos(a) * 2.2, '#ffb14a', 7.5, G, 0.42);
      halos.add(Math.sin(a) * 1.6, 14.3, Math.cos(a) * 1.6, '#ff9a3a', 3.6, G, 0.3);
    }
    halos.add(0, 17.7, 0, '#ffd27a', 5, G, 0.6);
    this.group.add(halos.build(lib));
    this.addPointLight('#ff9d3c', 22, 20, 3.4, 5.5, 5.2, G);
  }

  /** 指針顯示場景時間：t=0 為午夜；一天 15 秒，因此分針會像縮時攝影般飛轉 */
  update(dt, { dayTime }) {
    const hours = dayTime * 24;
    this.ring = Math.max(0, this.ring - dt * 0.6);
    const set = (mesh, angle, z) => {
      for (let k = 0; k < 4; k++) {
        this._m.makeRotationY((k * Math.PI) / 2)
          .multiply(this._t.makeTranslation(0, 11.65, z))
          .multiply(this._r.makeRotationZ(-angle));
        mesh.setMatrixAt(k, this._m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    set(this.hour, (hours / 12) * TAU, 2.1);
    set(this.minute, (hours % 1) * TAU, 2.17);
    // 被敲響時塔身做一個果凍般的擠壓
    const q = this.ring * Math.sin(this.ring * 26) * 0.035;
    this.group.scale.set(1 - q, 1 + q, 1 - q);
  }
  interact() { this.ring = 1; return 'chime'; }
}

/* ================================================================== */
class LondonEye extends Landmark {
  constructor(lib) {
    const L = LAYOUT.eye;
    super(lib, '倫敦眼', { x: L.x, y: 7.6, z: L.z, r: 7 });
    this.group.position.set(L.x, 0, L.z);
    this.group.rotation.y = L.yaw;
    this.R = 6; this.cy = 7.9; this.n = 16; this.angle = 0; this.boost = 0;
    this.tint = { value: new THREE.Color(1, 1, 1) }; // LED 夜間變色
    const toon = lib.createToon({ glowTint: this.tint }), podToon = lib.createToon({ glowTint: this.tint });
    const G = LIGHT.EYE, WHITE = '#f6f8ff', BLUE = '#5c86d6';

    // 轉輪
    const w = new GeometryBuilder(), led = { glow: '#ffffff', group: G, gi: 0.95, surface: SURFACE.NO_SNOW };
    for (const z of [-0.34, 0.34]) w.torus(this.R, 0.1, 0, 0, z, WHITE, { ...led, seg: 64 });
    w.torus(this.R - 0.62, 0.07, 0, 0, 0, WHITE, { ...led, seg: 64 });
    const M = 32;
    const at = (a, r, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
    for (let i = 0; i < M; i++) {
      const a = (i / M) * TAU, c = ((i + 0.5) / M) * TAU, thin = { ...led, gi: 0.35, ol: 0.4 };
      w.beam(at(a, this.R, 0.34), at(c, this.R - 0.62, 0), 0.055, WHITE, thin);
      w.beam(at(a, this.R, -0.34), at(c, this.R - 0.62, 0), 0.055, WHITE, thin);
      w.beam(at(a, this.R, 0.34), at(a, this.R, -0.34), 0.055, WHITE, thin);
      if (i % 2 === 0) w.beam(at(a, 0.3, i % 4 ? 0.4 : -0.4), at(a, this.R - 0.6, 0), 0.04, '#dfe6f7', { ...led, gi: 0.22, ol: 0.35 });
    }
    w.disc(0.55, 1.1, 0, 0, 0, BLUE, { seg: 16 }).disc(0.32, 1.7, 0, 0, 0, WHITE, { seg: 16, ...led, gi: 0.7 });
    this.wheel = lib.mesh(w.build(), { material: toon });
    this.wheel.position.y = this.cy;
    const halos = new HaloField();
    for (let i = 0; i < M; i++) halos.add(...at((i / M) * TAU, this.R, 0.3), '#ffffff', i % 2 ? 1.5 : 2.3, G, 0.4);
    halos.add(0, 0, 0.9, '#ffffff', 4.5, G, 0.55);
    this.wheel.add(halos.build(lib, this.tint));
    this.group.add(this.wheel);

    // 支架、纜索與登艙平台
    const s = new GeometryBuilder(), cy = this.cy;
    for (const x of [-1, 1]) {
      s.beam([x * 0.25, cy, -0.75], [x * 3.1, 0, -2.6], 0.34, WHITE, { round: true });
      s.beam([x * 0.2, cy, 0.75], [x * 2.3, 0, 2.4], 0.26, WHITE, { round: true });
      s.box(0.95, 0.35, 0.95, x * 3.1, 0, -2.6, BLUE).box(0.8, 0.3, 0.8, x * 2.3, 0, 2.4, BLUE);
      s.beam([x * 0.94, 5.4, -1.35], [-x * 0.0, 5.4, -1.35], 0.14, WHITE);
    }
    s.box(7.6, 0.26, 2.3, 0, 0, 0, '#e6dccb').box(6.8, 0.2, 1.7, 0, 0.26, 0, BLUE);
    s.box(6.8, 0.08, 0.06, 0, 0.78, 1.1, WHITE, { ol: 0.5 }).box(6.8, 0.08, 0.06, 0, 0.78, -1.1, WHITE, { ol: 0.5 });
    for (let x = -3.4; x <= 3.41; x += 0.85) s.box(0.06, 0.55, 0.06, x, 0.26, 1.1, WHITE, { ol: 0 }).box(0.06, 0.55, 0.06, x, 0.26, -1.1, WHITE, { ol: 0 });
    // 售票亭
    s.box(1.5, 0.95, 1.1, -4.8, 0, 1.0, '#fff1dc').box(1.8, 0.14, 1.4, -4.8, 0.95, 1.0, '#e0455a').box(0.9, 0.42, 0.04, -4.8, 0.38, 1.56, PALETTE.glass, WINDOW(G, 0.1));
    this.group.add(lib.mesh(s.build()));

    // 膠囊艙：每幀更新矩陣，使其始終保持水平
    const c = new GeometryBuilder();
    c.sphere(0.46, 0, 0, 0, '#a9dcf0', { seg: 12, s: [0.86, 0.86, 1.25], glow: '#ffffff', group: G, gi: 0.6, th: 0.1, surface: SURFACE.NO_SNOW });
    c.torus(0.41, 0.045, 0, 0, 0.16, WHITE, { seg: 16, ol: 0 }).torus(0.41, 0.045, 0, 0, -0.16, WHITE, { seg: 16, ol: 0 });
    c.box(0.6, 0.12, 0.8, 0, -0.42, 0, BLUE, { ol: 0.6 });
    this.pods = lib.instanced(c.build(), this.n, { material: podToon });
    this.group.add(this.pods);
    this._m = new THREE.Matrix4();
    this.addPointLight('#c86bff', 18, 17, 0, 5, 4.5, G);
  }

  update(dt, { time }) {
    this.boost = Math.max(0, this.boost - dt * 0.35);
    this.angle = MathX.mod(this.angle - dt * (0.16 + this.boost * 2.2), TAU);
    this.wheel.rotation.z = this.angle;
    for (let i = 0; i < this.n; i++) {
      const a = this.angle + ((i + 0.5) / this.n) * TAU, r = this.R + 0.52;
      this.pods.setMatrixAt(i, this._m.makeTranslation(Math.cos(a) * r, this.cy + Math.sin(a) * r, 0));
    }
    this.pods.instanceMatrix.needsUpdate = true;
    // 在洋紅 → 紫 → 湖藍之間循環
    const k = 0.5 + 0.5 * Math.sin(time * 0.55);
    this.tint.value.setRGB(MathX.lerp(1.0, 0.16, k), MathX.lerp(0.13, 0.5, k), MathX.lerp(0.62, 1.0, k));
    this.pointLights[0].color.copy(this.tint.value);
  }
  interact() { this.boost = 1; return 'whoosh'; }
}

/* ================================================================== */
class TowerBridge extends Landmark {
  constructor(lib, road) {
    const L = LAYOUT.towerBridge;
    super(lib, '倫敦塔橋', { x: L.x, y: 4.5, z: L.z, r: 5.2 });
    this.group.position.set(L.x, 0, L.z);
    this.group.rotation.y = L.yaw;
    this.road = road;
    this.state = 'closed'; this.open = 0; this.hold = 0;
    const D = L.deckY, TX = 3.2, G = LIGHT.BRIDGE, b = new GeometryBuilder();
    const STONE = '#ecdcc0', TRIM = '#fff6e3', BLUE = '#4aa8df', DEEP = '#2f74b8', ROOF = '#4d6a94';
    const flood = (gi) => ({ glow: '#7c86d8', group: G, th: 0.1, gi });

    for (const sx of [-1, 1]) {
      const x = sx * TX;
      // 橋墩：船形基座
      b.box(2.3, 2.3, 4.2, x, -1.45, 0, '#c8b59a');
      b.cyl(1.15, 1.15, 2.3, x, -1.45, 2.1, '#c8b59a', { seg: 12 }).cyl(1.15, 1.15, 2.3, x, -1.45, -2.1, '#c8b59a', { seg: 12 });
      b.box(2.5, 0.16, 4.3, x, 0.82, 0, TRIM);
      // 塔身：拱門讓車輛穿過（拱門面向 ±x，故旋轉 90°）
      b.push(x, 0.95, 0, Math.PI / 2);
      b.arch(3.3, 6.2, 1.9, 2.3, 2.75, 0, 0, 0, STONE, flood(0.4));
      b.pop();
      for (const y of [3.95, 5.55]) b.box(2.06, 0.16, 3.46, x, y, 0, TRIM, flood(0.4));
      b.box(2.2, 0.28, 3.6, x, 7.05, 0, TRIM, flood(0.5));
      // 四角小塔
      for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const cx = x + dx * 0.95, cz = dz * 1.65;
        b.cyl(0.3, 0.34, 7.0, cx, 0.95, cz, STONE, { ...flood(0.5), seg: 8, flat: true });
        b.cyl(0.38, 0.38, 0.16, cx, 7.9, cz, TRIM, { seg: 8, flat: true });
        b.cyl(0.02, 0.36, 1.25, cx, 8.05, cz, ROOF, { seg: 8, flat: true });
        b.sphere(0.09, cx, 9.35, cz, PALETTE.gold, { seg: 8 });
      }
      // 主屋頂
      b.taper(1.95, 3.3, 2.5, 0.16, x, 7.3, 0, ROOF);
      b.box(0.42, 0.14, 0.6, x, 9.78, 0, PALETTE.gold).cyl(0.03, 0.03, 0.85, x, 9.9, 0, PALETTE.gold, { seg: 6 }).sphere(0.13, x, 10.8, 0, PALETTE.gold, { seg: 8 });
      // 窗戶（前後與側面）
      for (const sz of [-1, 1]) {
        for (let j = 0; j < 2; j++) for (const dx of [-0.36, 0, 0.36]) {
          b.box(0.22, 0.85, 0.06, x + dx, 4.35 + j * 1.55 - (j ? 0.05 : 0), sz * 1.66, '#47618f', WINDOW(G, 0.2 + 0.5 * Math.abs(Math.sin(j * 5 + dx * 11 + sx * 3 + sz))));
        }
        b.box(0.7, 1.3, 0.06, x, 1.75, sz * 1.66, '#47618f', WINDOW(G, 0.25));
        b.box(0.8, 0.12, 0.1, x, 3.05, sz * 1.68, TRIM, { ol: 0.4 });
        b.gable(0.36, 0.55, 0.9, x, 7.33, sz * 1.38, TRIM, { r: [0, Math.PI / 2, 0], ol: 0.6 });
        for (const z of [-0.55, 0.55]) b.box(0.06, 0.95, 0.26, x + sz * 0.97, 5.85, z, '#47618f', WINDOW(G, 0.5));
      }
      // 岸邊橋台小塔
      const ax = sx * 5.9;
      for (const sz of [-1, 1]) {
        b.box(0.75, 3.6, 0.55, ax, -0.6, sz * 1.62, STONE, flood(0.4)).box(0.9, 0.14, 0.7, ax, 3.0, sz * 1.62, TRIM);
        b.taper(0.72, 0.52, 0.7, 0.1, ax, 3.14, sz * 1.62, ROOF);
      }
      // 懸索：拋物線分段 + 吊桿；夜間發光
      for (const sz of [-1, 1]) {
        const z = sz * 1.52, N = 8, pt = (t) => {
          const X = MathX.lerp(4.15, 5.75, t);
          return [sx * X, MathX.lerp(5.4, 2.75, t) - Math.sin(t * Math.PI) * 0.95, z];
        };
        for (let i = 0; i < N; i++) {
          b.beam(pt(i / N), pt((i + 1) / N), 0.17, BLUE, { glow: '#38a8ff', group: G, gi: 0.9, th: 0.25 });
          if (i) b.beam(pt(i / N), [pt(i / N)[0], D + 0.1, z], 0.05, TRIM, { ol: 0 });
        }
        // 邊跨藍色桁架
        b.box(1.7, 0.42, 0.14, sx * 4.95, D - 0.22, z, BLUE).box(1.7, 0.08, 0.18, sx * 4.95, D + 0.2, z, TRIM, { ol: 0.4 });
      }
    }
    // 高空步道
    for (const z of [-0.95, 0.95]) {
      const len = TX * 2 - 1.9;
      b.box(len, 0.16, 0.7, 0, 5.75, z, BLUE, { glow: '#38a8ff', group: G, gi: 0.55, th: 0.3 }).box(len, 0.62, 0.5, 0, 5.9, z, '#bfe3f2', { glow: '#9fd0ff', group: G, gi: 0.5, th: 0.35, surface: SURFACE.NO_SNOW });
      b.box(len, 0.14, 0.74, 0, 6.5, z, TRIM);
      for (let i = 0; i < 6; i++) {
        const x0 = -len / 2 + (len * i) / 6, x1 = x0 + len / 6, zz = z + Math.sign(z) * 0.28;
        b.beam([x0, 5.9, zz], [x1, 6.5, zz], 0.07, BLUE, { ol: 0 }).beam([x1, 5.9, zz], [x0, 6.5, zz], 0.07, BLUE, { ol: 0 });
      }
    }
    b.sphere(0.32, 0, 6.35, 1.36, '#e0322f', { seg: 10, s: [1, 1.15, 0.35] }).box(0.12, 0.5, 0.06, 0, 6.1, 1.5, TRIM, { ol: 0 });
    this.group.add(lib.mesh(b.build()));

    // 可掀橋面（左右各一，支點在塔身內側）
    this.leaves = [-1, 1].map((sx) => {
      const g = new GeometryBuilder(), len = 2.24, m = -sx * (len / 2);
      g.box(len, 0.2, 2.9, m, -0.2, 0, DEEP).box(len, 0.03, 2.2, m, 0, 0, '#5d6283', { surface: SURFACE.ROAD, ol: 0 });
      for (const z of [-1.4, 1.4]) g.box(len, 0.34, 0.14, m, -0.02, z, BLUE).box(len, 0.07, 0.18, m, 0.32, z, TRIM, { ol: 0.4 });
      for (const k of [0.25, 0.75]) g.box(0.5, 0.02, 0.09, -sx * len * k, 0.03, 0, '#fdf3d6', { ol: 0 });
      const mesh = lib.mesh(g.build());
      mesh.position.set(sx * 2.25, D, 0);
      this.group.add(mesh);
      return { mesh, sx };
    });

    const halos = new HaloField();
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (let i = 0; i < 5; i++) {
          const t = i / 4;
          halos.add(sx * MathX.lerp(4.2, 5.7, t), MathX.lerp(5.4, 2.75, t) - Math.sin(t * Math.PI) * 0.95, sz * 1.6, '#4fb4ff', 1.5, G, 0.5);
        }
      }
      halos.add(sx * TX, 9.0, 0, '#7fa8ff', 4.2, G, 0.32).add(sx * TX, 2.5, 1.9, '#ffb868', 3.4, G, 0.4);
    }
    for (let i = -2; i <= 2; i++) halos.add(i * 0.95, 5.75, 1.4, '#8fd0ff', 1.4, G, 0.5);
    this.group.add(halos.build(lib));
    this.addPointLight('#7fb2ff', 20, 16, 0, 4.2, 5.0, G);
  }

  /** 請求升橋；實際開啟會等橋面淨空 */
  request() { if (this.state === 'closed') this.state = 'waiting'; }
  interact() { this.request(); return 'horn'; }
  get blocked() { return this.state !== 'closed'; }

  /** 狀態機：closed → waiting（等車離開）→ opening → open（等船通過）→ closing */
  update(dt, { traffic }) {
    const SPEED = 0.85;
    switch (this.state) {
      case 'waiting': if (traffic.isBridgeClear()) this.state = 'opening'; break;
      case 'opening':
        this.open = Math.min(1, this.open + dt * SPEED);
        if (this.open === 1) { this.state = 'open'; traffic.launchBoat(); }
        break;
      case 'open': if (!traffic.boatMoving) this.state = 'closing'; break;
      case 'closing':
        this.open = Math.max(0, this.open - dt * SPEED);
        if (this.open === 0) this.state = 'closed';
        break;
    }
    const a = MathX.smooth(0, 1, this.open) * 1.25;
    for (const { mesh, sx } of this.leaves) mesh.rotation.z = -sx * a;
  }
}

/* ================================================================== */
/** 其餘倫敦街景：西敏宮、聖保羅、碎片塔、小黃瓜、彩色排屋、地鐵站 */
class CityScape {
  constructor(lib, island) {
    this.lib = lib;
    const b = island.staticBuilder, halos = island.halos;
    this.palace(b, halos);
    this.stPauls(b, halos);
    this.shard(b, halos);
    this.gherkin(b);
    this.terraces(b);
    this.tubeStation(b, halos);
    this.flag = this.buildFlag();
  }

  palace(b, halos) {
    const P = PALETTE, W = LIGHT.WINDOWS, flood = { glow: '#b8601c', group: LIGHT.BIGBEN, th: 0.2, gi: 0.26 };
    b.push(6.4, 0, 0);
    b.box(8.6, 3.0, 2.5, 0, 0, 0, P.lime, flood).box(8.8, 0.18, 2.7, 0, 1.55, 0, P.limeDark).box(8.8, 0.2, 2.7, 0, 3.0, 0, P.limeDark);
    b.gable(8.5, 1.25, 2.3, 0, 3.2, 0, P.slate);
    for (let i = 0; i <= 8; i++) for (const sz of [-1, 1]) {
      const x = -4.2 + i * 1.05;
      b.box(0.2, 3.5, 0.2, x, 0, sz * 1.32, P.limeDark, { ...flood, ol: 0.7 }).taper(0.24, 0.24, 0.6, 0.05, x, 3.5, sz * 1.32, P.gold, { ol: 0.6 });
      if (i < 8) for (let j = 0; j < 2; j++) b.box(0.5, 0.85, 0.06, x + 0.525, 0.4 + j * 1.5, sz * 1.26, '#5b5470', WINDOW(W, 0.15 + 0.7 * Math.abs(Math.sin(i * 5.3 + j * 2.1 + sz))));
    }
    b.cyl(0.5, 0.6, 1.4, -0.3, 3.6, 0, P.lime, { seg: 8, flat: true }).cyl(0.02, 0.55, 2.2, -0.3, 5.0, 0, P.slate, { seg: 8, flat: true }).sphere(0.1, -0.3, 7.2, 0, P.gold, { seg: 8 });
    b.pop();
    // 維多利亞塔
    b.push(11.6, 0, 0);
    b.box(2.5, 7.2, 2.5, 0, 0, 0, P.lime, flood);
    for (const y of [2.4, 4.8, 7.1]) b.box(2.7, 0.18, 2.7, 0, y, 0, P.limeDark, flood);
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.cyl(0.25, 0.25, 7.8, x * 1.22, 0, z * 1.22, P.limeDark, { ...flood, seg: 8, flat: true }).cyl(0.02, 0.3, 0.9, x * 1.22, 7.8, z * 1.22, P.slate, { seg: 8, flat: true });
    for (let k = 0; k < 4; k++) {
      b.push(0, 0, 0, (k * Math.PI) / 2);
      for (const y of [2.8, 5.2]) for (const x of [-0.5, 0.5]) b.box(0.5, 1.5, 0.06, x, y, 1.26, '#5b5470', WINDOW(W, 0.3 + 0.4 * Math.abs(Math.sin(k * 3 + x + y))));
      b.arch(1.5, 1.9, 0.12, 0.9, 1.6, 0, 0.1, 1.28, P.limeDark, { ol: 0.5 }).box(0.9, 1.5, 0.04, 0, 0.1, 1.26, '#5a3a3a', { ol: 0 });
      b.pop();
    }
    b.taper(2.3, 2.3, 0.7, 0.4, 0, 7.28, 0, P.slate).cyl(0.045, 0.06, 2.6, 0, 7.9, 0, '#f6f0df', { seg: 6 }).sphere(0.1, 0, 10.55, 0, P.gold, { seg: 8 });
    b.pop();
    halos.add(6.4, 1.6, 2.4, '#ff9c42', 6, LIGHT.BIGBEN, 0.28).add(11.6, 5, 1.9, '#ff9c42', 5, LIGHT.BIGBEN, 0.28);
  }

  stPauls(b, halos) {
    const S = '#f3eadb', T = '#d8cab6', DOME = '#8fb1bd', W = LIGHT.WINDOWS, fl = { glow: '#8f7a5a', group: W, th: 0.2, gi: 0.4 };
    b.push(8.2, 0, -6);
    b.box(6.4, 0.3, 5.0, 0, 0, 0, T).box(5.8, 2.7, 4.0, 0, 0.3, 0, S, fl).box(6.1, 0.2, 4.3, 0, 3.0, 0, T);
    for (let i = 0; i < 6; i++) b.cyl(0.13, 0.15, 2.1, -1.25 + i * 0.5, 0.35, 2.3, S, { seg: 8, ...fl });
    b.box(3.1, 0.25, 0.8, 0, 2.45, 2.25, T).gable(3.2, 0.85, 0.9, 0, 2.7, 2.2, S);
    b.box(0.7, 1.3, 0.05, 0, 0.35, 2.02, '#6a4a45', WINDOW(W, 0.2));
    for (const x of [-2.3, 2.3]) {
      b.box(1.1, 4.0, 1.1, x, 0.3, 1.7, S, fl).box(1.25, 0.16, 1.25, x, 4.3, 1.7, T).cyl(0.4, 0.45, 0.9, x, 4.46, 1.7, S, { seg: 8, flat: true });
      b.sphere(0.45, x, 5.36, 1.7, DOME, { half: true, seg: 10 }).sphere(0.1, x, 5.95, 1.7, PALETTE.gold, { seg: 6 });
      for (const y of [0.9, 2.6]) b.box(0.4, 0.8, 0.05, x, y, 2.27, '#6d7fa0', WINDOW(W, 0.4));
    }
    b.cyl(1.95, 2.05, 0.5, 0, 3.2, -0.3, T, { seg: 20 }).cyl(1.45, 1.45, 1.7, 0, 3.7, -0.3, S, { seg: 20, ...fl });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      b.cyl(0.09, 0.09, 1.5, Math.cos(a) * 1.72, 3.7, Math.sin(a) * 1.72 - 0.3, S, { seg: 6, ol: 0.5, ...fl });
    }
    b.cyl(1.95, 1.95, 0.2, 0, 5.2, -0.3, T, { seg: 20 }).sphere(1.72, 0, 5.4, -0.3, DOME, { half: true, seg: 20, s: [1, 1.12, 1] });
    for (let i = 0; i < 10; i++) { // 穹頂肋線
      const a = (i / 10) * TAU;
      for (let k = 0; k < 4; k++) {
        const e = (t) => { const p = (t / 4) * 1.4; return [Math.cos(a) * Math.cos(p) * 1.74, 5.4 + Math.sin(p) * 1.95, Math.sin(a) * Math.cos(p) * 1.74 - 0.3]; };
        b.beam(e(k), e(k + 1), 0.06, '#b9d2d8', { ol: 0 });
      }
    }
    b.cyl(0.3, 0.36, 0.85, 0, 7.25, -0.3, S, { seg: 8, glow: '#ffc869', group: W, gi: 0.8 }).sphere(0.32, 0, 8.1, -0.3, DOME, { half: true, seg: 8 });
    b.sphere(0.13, 0, 8.55, -0.3, PALETTE.gold, { seg: 8 }).box(0.06, 0.6, 0.06, 0, 8.6, -0.3, PALETTE.gold).box(0.32, 0.06, 0.06, 0, 8.95, -0.3, PALETTE.gold);
    b.pop();
    halos.add(8.2, 7.7, -6.3, '#ffcf85', 4, W, 0.45);
  }

  shard(b, halos) {
    const W = LIGHT.WINDOWS;
    b.push(15.4, 0, -13.2, 0.35);
    b.box(3.2, 0.3, 3.2, 0, 0, 0, '#cbd6e6').taper(2.8, 2.8, 12.4, 0.1, 0, 0.3, 0, '#8fc6e4');
    for (let k = 0; k < 4; k++) {
      b.push(0, 0, 0, (k * Math.PI) / 2);
      for (let j = 0; j < 15; j++) {
        const t = (j + 0.6) / 17, w = 2.8 * (1 - 0.9 * t), y = 0.3 + 12.4 * t;
        for (const f of w > 1.3 ? [-0.25, 0.25] : [0]) b.box(w * (w > 1.3 ? 0.4 : 0.76), 0.34, 0.05, f * w, y, w / 2 + 0.01, j % 3 ? '#b7e2f3' : '#6fa9d2',
          { ...WINDOW(W, 0.15 + 0.75 * Math.abs(Math.sin(j * 3.7 + k * 1.9 + f * 5)), 0.75), r: [-0.1, 0, 0] });
      }
      b.pop();
    }
    b.taper(0.12, 0.4, 1.5, 0.2, 0.12, 12.4, 0, '#d5effa').taper(0.12, 0.32, 1.0, 0.2, -0.12, 12.4, 0, '#d5effa');
    b.pop();
    halos.add(15.4, 13.4, -13.2, '#cfe4ff', 4.5, W, 0.5);
  }

  gherkin(b) {
    const W = LIGHT.WINDOWS, N = 9, H = 7.6, r = (t) => 1.35 * Math.sin(Math.PI * (0.22 + 0.76 * t)) ** 0.8;
    b.push(11.9, 0, -15.9);
    for (let i = 0; i < N; i++) {
      const a = i / N, c = (i + 1) / N;
      b.cyl(r(c), r(a), H / N, 0, a * H, 0, i % 2 ? '#5aa5a0' : '#3f8796', { seg: 14, flat: true, glow: '#ffbe62', group: W, th: 0.2 + 0.6 * Math.abs(Math.sin(i * 4.1)), gi: i % 2 ? 0.55 : 0.1, surface: SURFACE.NO_SNOW });
    }
    b.sphere(0.24, 0, H, 0, '#cfeef0', { seg: 8 });
    b.pop();
  }

  house(b, x, z, ry, w, h, color, seed) {
    const W = LIGHT.WINDOWS, d = 2.0;
    b.push(x, 0, z, ry);
    b.box(w, h, d, 0, 0, 0, color).box(w + 0.06, 0.12, d + 0.12, 0, h, 0, '#fff7e8');
    b.gable(d + 0.1, 0.95, w + 0.04, 0, h + 0.12, 0, seed % 2 ? '#5b5f86' : '#8a4d55', { r: [0, Math.PI / 2, 0] });
    b.box(0.34, 1.0, 0.34, w * 0.3, h + 0.35, -0.45, '#b9604f');
    for (const k of [-0.07, 0.07]) b.cyl(0.05, 0.05, 0.16, w * 0.3 + k, h + 1.35, -0.45, '#e2a06a', { seg: 6, ol: 0 });
    for (const sz of [1, -1]) {
      b.push(0, 0, 0, sz > 0 ? 0 : Math.PI);
      const floors = h > 2.9 ? 3 : 2;
      for (let j = 0; j < floors; j++) for (const dx of [-0.24, 0.24]) {
        if (j === 0 && dx > 0) continue;
        b.box(w * 0.3, 0.56, 0.05, dx * w, 0.42 + j * 0.92, d / 2, '#fffaf0', { ol: 0 });
        b.box(w * 0.23, 0.46, 0.05, dx * w, 0.47 + j * 0.92, d / 2 + 0.02, '#6f8db8', WINDOW(W, 0.1 + 0.85 * Math.abs(Math.sin(seed * 3.1 + j * 7.7 + dx * 13 + sz))));
      }
      b.box(w * 0.26, 0.85, 0.06, 0.24 * w, 0.06, d / 2, ['#2f5da8', '#c8372f', '#2d7d5a', '#f2b632'][seed % 4], { ol: 0.5 });
      b.box(w * 0.4, 0.08, 0.3, 0.24 * w, 0, d / 2 + 0.14, '#efe2cb', { ol: 0.4 });
      b.pop();
    }
    b.pop();
  }

  terraces(b) {
    const C = ['#f7b8c4', '#f9dd8f', '#9fd8cf', '#f49a7f', '#b9c8f2', '#fff0d6', '#a5d79a', '#e9a6d0'];
    for (let i = 0; i < 9; i++) this.house(b, -7 + i * 2, -15.6 + Math.abs(i - 4) * 0.12, 0, 1.96, 2.5 + ((i * 7) % 3) * 0.55, C[i % 8], i);
    [[-9.2, -11.2], [-9.2, -8.9], [-9.2, -6.6]].forEach(([x, z], i) => this.house(b, x, z, Math.PI / 2, 2.2, 2.6 + (i % 2) * 0.6, C[(i + 3) % 8], i + 11));
  }

  /** 牛血紅磁磚的地鐵站，面向預設鏡頭 */
  tubeStation(b, halos) {
    const RED = '#a5293a', W = LIGHT.WINDOWS;
    b.push(-2.2, 0, 12.3, -0.06);
    b.box(4.0, 2.0, 2.0, 0, 0, 0, RED).box(4.2, 0.18, 2.2, 0, 2.0, 0, '#d6b48c').box(3.7, 0.5, 1.7, 0, 2.18, 0, '#8c2131').box(3.9, 0.1, 1.9, 0, 2.68, 0, '#d6b48c');
    for (const x of [-1.3, 0, 1.3]) {
      b.arch(1.22, 1.6, 0.12, 0.92, 1.35, x, 0.1, 1.0, '#c23a4b', { ol: 0.6 });
      b.box(0.92, 0.85, 0.05, x, 0.12, 0.99, '#5d6d90', WINDOW(W, 0.12, 0.95)).disc(0.46, 0.05, x, 0.99, 0.99, '#5d6d90', { seg: 16, ...WINDOW(W, 0.12, 0.95) });
    }
    b.box(3.6, 0.26, 0.06, 0, 1.7, 1.04, '#24408e', { ol: 0, glow: '#2b56c8', group: W, gi: 0.5 });
    // 圓環站牌
    const sign = { ol: 0.8, surface: SURFACE.NO_SNOW };
    b.cyl(0.05, 0.05, 1.9, 2.55, 0, 1.2, '#2f3557', { seg: 6 });
    b.disc(0.5, 0.1, 2.55, 2.2, 1.2, '#fff8ea', { ...sign, glow: '#ffffff', group: W, gi: 0.35 }).torus(0.46, 0.1, 2.55, 2.2, 1.24, '#e0322f', { ...sign, ol: 0, seg: 24, glow: '#e0322f', group: W, gi: 0.8 });
    b.box(1.3, 0.24, 0.12, 2.55, 2.08, 1.27, '#24408e', { ...sign, glow: '#2b56c8', group: W, gi: 0.8 });
    b.pop();
    halos.add(0.3, 2.2, 13.9, '#ff7a5a', 3, W, 0.35).add(-2.2, 1.0, 13.5, '#ffb257', 4.5, W, 0.35);
  }

  /** 維多利亞塔頂的米字旗：頂點隨風波動 */
  buildFlag() {
    const lib = this.lib;
    const geo = new THREE.PlaneGeometry(1.9, 1.1, 14, 4);
    const mat = new THREE.ShaderMaterial({
      uniforms: lib.uniforms, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        uniform float uTime; varying vec2 vUv; varying float vS; varying vec3 vW;
        void main(){
          vUv = uv; vec3 p = position; p.x += 0.95;
          float k = p.x * 3.2 - uTime * 6.0;
          p.z += sin(k) * 0.15 * uv.x; p.y -= uv.x * 0.08; vS = cos(k) * uv.x;
          vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        uniform vec3 uCloudLit; varying vec2 vUv; varying float vS; varying vec3 vW;
        void main(){
          vec2 p = (vUv - 0.5) * vec2(1.9, 1.1);
          float d = min(abs(p.x * 0.5 - p.y * 0.864), abs(p.x * 0.5 + p.y * 0.864)), c = min(abs(p.x), abs(p.y));
          vec3 col = vec3(0.02, 0.05, 0.30);
          if (d < 0.12) col = vec3(0.95); if (d < 0.045) col = vec3(0.72, 0.02, 0.04);
          if (c < 0.19) col = vec3(0.95); if (c < 0.115) col = vec3(0.72, 0.02, 0.04);
          col *= (0.86 + 0.14 * step(0.0, vS)) * (0.25 + uCloudLit * 0.8);
          gl_FragColor = vec4(ldnAtmosphere(col, vW), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const flag = new THREE.Mesh(geo, mat);
    flag.position.set(11.6, 9.8, 0);
    return flag;
  }
}
