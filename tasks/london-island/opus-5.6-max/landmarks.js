/**
 * landmarks.js — 倫敦地標
 *   Landmark（基底）→ BigBen、LondonEye、TowerBridge、Palace、
 *   WestminsterBridge、StPauls、Shard、Gherkin
 *
 * 每座地標的靜態零件都由 GeometryBuilder 合併成單一網格；
 * 會動的部位（指針、摩天輪、開合橋面、旗幟）才獨立出來。
 */
(function (LI) {
  'use strict';
  const { TAU, lerp, damp, smoothstep, Rand } = LI.math;
  const { GeometryBuilder, LAYOUT } = LI;

  const WARM = '#ffc56b';
  const WINDOW = '#4d6180';

  class Landmark {
    constructor(ctx, name, layout) {
      this.ctx = ctx;
      this.name = name;
      this.group = new THREE.Group();
      this.group.name = name;
      this.group.position.set(layout.x, 0, layout.z);
      this.group.rotation.y = layout.ry || 0;
      ctx.island.group.add(this.group);
      this.group.updateMatrix();
      this.lights = [];
      this.rng = new Rand(name.length * 97 + 11);
    }
    addMesh(builder, options = {}) {
      const mesh = this.ctx.toon.mesh(builder.build(), { name: this.name, glow: true, ...options });
      this.group.add(mesh);
      return mesh;
    }
    /** 點光源常駐於場景（強度 0 代表熄滅）；避免燈數改變觸發著色器重編譯而卡頓 */
    addPointLight(color, power, distance, x, y, z) {
      const light = new THREE.PointLight(color, 0, distance, 1.7);
      light.position.set(x, y, z);
      this.group.add(light);
      this.lights.push({ light, power });
      return light;
    }
    addGlow(x, y, z, ...rest) { this.ctx.glows.addLocal(this.group, x, y, z, ...rest); }
    /** 河面倒影燈 */
    addReflection(x, y, z, color, strength) {
      this.group.updateMatrix();
      this.ctx.island.addLamp(new THREE.Vector3(x, y, z).applyMatrix4(this.group.matrix), color, strength);
    }
    /** @param {number} level 0..1，由 DayNightCycle 決定（黃昏點亮、黎明前熄滅） */
    setLights(level) { for (const { light, power } of this.lights) light.intensity = power * level; }
    update() {}
  }

  /** 四面重複：fn 內以 +z 為正面 */
  const fourSides = (b, fn) => { for (let i = 0; i < 4; i++) b.at({ ry: (i * Math.PI) / 2 }, () => fn(i)); };

  /* ================================================================== *
   * 大笨鐘 Elizabeth Tower
   * ================================================================== */
  class BigBen extends Landmark {
    constructor(ctx) {
      super(ctx, 'BigBen', LAYOUT.bigBen);
      const S = (this.scale = 0.88);
      const b = new GeometryBuilder();
      b.at({ s: S }, () => this.buildTower(b));
      this.addMesh(b);
      this.buildHands(S);

      const cy = this.clockY * S;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        this.addGlow(Math.sin(a) * 1.7, cy, Math.cos(a) * 1.7, '#ffdf9a', 5.2, 0.02, 0.62);
      }
      this.addGlow(0, 15.55 * S, 0, '#fff0b8', 3.6, 0.1, 0.8);
      this.addGlow(0, 12.6 * S, 0, '#ff9d4a', 4.4, 0.06, 0.45);
      this.addPointLight('#ffc271', 34, 15, 1.4, 2.2, 3.7);
      this.addPointLight('#ffd08a', 30, 17, -2.6, cy + 0.4, -3.4);
      this.addReflection(0, cy, 1.4, '#ffd587', 0.95);
    }

    buildTower(b) {
      const STONE = '#ecca8d', DARK = '#cd9f60', LIGHT = '#fbe6b8', GOLD = '#ffbd38', SLATE = '#4c5f7f', SHADE = '#5a4658';
      const up = (from, to) => ({ uplight: { c: '#ffb35c', from, to, d: 0.02 } });
      const rng = this.rng;

      // 台階與基座
      b.box(LIGHT, 3.9, 0.22, 3.9, 0, 0, 0, { outline: 0.6 });
      b.box('#eed9ae', 3.45, 0.22, 3.45, 0, 0.22, 0, { outline: 0.6 });
      b.box(STONE, 2.85, 1.55, 2.85, 0, 0.44, 0, up(1.0, 0.7));
      b.box(LIGHT, 3.06, 0.18, 3.06, 0, 1.96, 0, up(0.8, 0.8));
      fourSides(b, () => {
        b.box(DARK, 0.5, 1.75, 0.5, 1.3, 0.44, 1.3, up(1.0, 0.7));
        b.hip(LIGHT, 0.05, 0.56, 0.42, 1.3, 2.18, 1.3, up(0.7, 0.4));
        b.arch(DARK, 1.0, 1.22, 0, 0.44, 1.432, up(0.8, 0.5));
        b.arch('#5b3f4e', 0.72, 1.04, 0, 0.44, 1.445, { glow: { c: WARM, k: 0.8, d: 0.12 } });
      });

      // 塔身：角柱 + 細長窗格 + 腰線
      b.box(STONE, 2.24, 6.7, 2.24, 0, 2.12, 0, { shade: 0.2, ...up(0.95, 0.12) });
      fourSides(b, () => {
        b.box('#f4d79c', 0.5, 6.7, 0.5, 1.0, 2.12, 1.0, { shade: 0.2, ...up(1.1, 0.16) });
        for (const x of [-0.27, 0.27]) b.box('#f4d79c', 0.13, 6.6, 0.12, x, 2.12, 1.14, { outline: 0, shade: 0.2, ...up(1.05, 0.14) });
        for (let r = 0; r < 4; r++) {
          for (const x of [-0.54, 0, 0.54]) {
            const y = 2.42 + r * 1.62;
            b.arch(DARK, 0.36, 1.2, x, y, 1.128, up(0.5, 0.3));
            b.arch(WINDOW, 0.24, 1.06, x, y + 0.05, 1.14, { glow: { c: rng.next() < 0.8 ? WARM : '#ffe3a8', k: rng.range(0.7, 1.1), d: rng.range(0.1, 0.7) } });
          }
        }
      });
      for (let r = 1; r < 4; r++) b.box(LIGHT, 2.56, 0.14, 2.56, 0, 2.12 + r * 1.62, 0, { outline: 0.7, ...up(0.7, 0.7) });

      // 鐘室：逐層外挑
      b.box(GOLD, 2.6, 0.14, 2.6, 0, 8.7, 0, { outline: 0.7, ...up(0.8, 0.8) });
      b.box(LIGHT, 2.84, 0.2, 2.84, 0, 8.84, 0, { outline: 0.7, ...up(0.8, 0.8) });
      b.box(STONE, 3.08, 0.2, 3.08, 0, 9.04, 0, { outline: 0.7, ...up(0.8, 0.8) });
      const y0 = 9.24, h = 2.95;
      const cy = (this.clockY = y0 + h / 2);
      b.box('#efcf94', 3.0, h, 3.0, 0, y0, 0, up(0.75, 0.55));
      fourSides(b, () => {
        // 八角角柱與鎏金尖頂
        b.cyl('#f7dda6', 0.31, 0.31, h + 0.5, 8, 1.46, y0 - 0.1, 1.46, { outline: 0.8, ...up(0.8, 0.6) });
        b.cyl(GOLD, 0.37, 0.37, 0.12, 8, 1.46, y0 + h + 0.36, 1.46, { outline: 0.6, ...up(0.8, 0.8) });
        b.cone(SLATE, 0.33, 0.85, 8, 1.46, y0 + h + 0.48, 1.46, { outline: 0.7 });
        b.ball(GOLD, 0.09, 1.46, y0 + h + 1.38, 1.46, { seg: 8, rings: 6, outline: 0.5, glow: { c: GOLD, k: 0.8, d: 0.1 } });
        this.buildDial(b, cy);
      });
      b.box(LIGHT, 3.24, 0.2, 3.24, 0, y0 + h, 0, { outline: 0.8, ...up(0.7, 0.7) });
      fourSides(b, () => {
        for (let i = -3; i <= 3; i++) b.box(GOLD, 0.2, 0.2, 0.14, i * 0.36, y0 + h + 0.2, 1.53, { outline: 0.4, ...up(0.7, 0.7) });
      });

      // 鐘樓（開放拱廊，夜間透出橙光）
      const y1 = y0 + h + 0.2;
      b.box(SHADE, 2.16, 1.2, 2.16, 0, y1, 0, { glow: { c: '#ff9b45', k: 0.95, d: 0.05 } });
      fourSides(b, () => {
        for (const x of [-1.14, -0.38, 0.38, 1.14]) b.box('#f4d79c', 0.24, 1.2, 0.26, x, y1, 1.14, { outline: 0.6, ...up(0.7, 0.4) });
        for (const x of [-0.76, 0, 0.76]) b.arch(GOLD, 0.56, 0.3, x, y1 + 0.92, 1.24, up(0.6, 0.6));
      });
      b.box(LIGHT, 2.86, 0.2, 2.86, 0, y1 + 1.2, 0, { outline: 0.7, ...up(0.5, 0.5) });

      // 下層屋頂 + 老虎窗 + 金色屋脊
      const y2 = y1 + 1.4;
      b.hip(SLATE, 1.5, 3.0, 1.75, 0, y2, 0, { shade: 0.2, uplight: { c: '#9fb8ff', from: 0.5, to: 0.1, d: 0.05 } });
      fourSides(b, () => {
        b.rod(GOLD, [1.5, y2, 1.5], [0.76, y2 + 1.75, 0.76], 0.05, 5, { outline: 0.4, ...up(0.6, 0.3) });
        for (const [x, y] of [[-0.55, 0.3], [0.55, 0.3], [0, 0.88]]) {
          const z = lerp(1.5, 0.75, (y + 0.1) / 1.75);
          b.box(LIGHT, 0.34, 0.34, 0.3, x, y2 + y, z - 0.06, { outline: 0.5 });
          b.gable('#5d7296', 0.32, 0.22, 0.44, x, y2 + y + 0.34, z - 0.06, { ry: Math.PI / 2, outline: 0.4 });
          b.arch('#54414c', 0.18, 0.26, x, y2 + y + 0.04, z + 0.096, { glow: { c: WARM, k: 1, d: 0.3 } });
        }
      });

      // 艾爾頓燈（國會開會時點亮的頂燈）
      const y3 = y2 + 1.75;
      b.box(GOLD, 1.66, 0.15, 1.66, 0, y3, 0, { outline: 0.6, ...up(0.7, 0.7) });
      b.box('#fff3c9', 1.0, 0.72, 1.0, 0, y3 + 0.15, 0, { outline: 0, glow: { c: '#fff0b0', k: 1.5, d: 0.08 } });
      fourSides(b, () => {
        b.box('#f4d79c', 0.2, 0.72, 0.2, 0.58, y3 + 0.15, 0.58, { outline: 0.6, ...up(0.8, 0.8) });
        b.box('#f4d79c', 0.13, 0.72, 0.13, 0, y3 + 0.15, 0.58, { outline: 0.4, ...up(0.8, 0.8) });
      });
      b.box(GOLD, 1.56, 0.13, 1.56, 0, y3 + 0.87, 0, { outline: 0.6, ...up(0.7, 0.7) });

      // 尖塔與頂飾
      const y4 = y3 + 1.0;
      b.hip(SLATE, 0.06, 1.44, 2.75, 0, y4, 0, { shade: 0.18, uplight: { c: '#9fb8ff', from: 0.45, to: 0.1, d: 0.1 } });
      fourSides(b, () => b.rod(GOLD, [0.72, y4, 0.72], [0.03, y4 + 2.75, 0.03], 0.04, 5, { outline: 0.3, ...up(0.5, 0.3) }));
      b.ball(GOLD, 0.17, 0, y4 + 2.84, 0, { seg: 10, rings: 8, outline: 0.6, glow: { c: GOLD, k: 0.8, d: 0.2 } });
      b.cyl(GOLD, 0.03, 0.045, 0.95, 6, 0, y4 + 2.9, 0, { outline: 0.4 });
      b.box(GOLD, 0.36, 0.07, 0.07, 0, y4 + 3.4, 0, { outline: 0.4 });
      b.box(GOLD, 0.07, 0.07, 0.36, 0, y4 + 3.4, 0, { outline: 0.4 });
      this.topY = y4 + 3.85;
    }

    /** 鐘面：乳白玻璃、鎏金外框、12 時標、60 分刻度 */
    buildDial(b, cy) {
      const z = 1.5, BLUE = '#2a3f7d', GOLD = '#ffbd38';
      const up = { uplight: { c: '#ffb35c', from: 0.6, to: 0.6, d: 0.02 } };
      const facing = { rx: Math.PI / 2 };
      b.box('#dfa945', 2.5, 2.5, 0.08, 0, cy - 1.25, z, { outline: 0.5, ...up });
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { // 四角花飾
        b.add(new THREE.CircleGeometry(0.17, 4), '#fff0c2', { x: sx * 1.02, y: cy + sy * 1.02, z: z + 0.046, outline: 0, shade: 0, ...up });
        b.add(new THREE.CircleGeometry(0.09, 4), BLUE, { x: sx * 1.02, y: cy + sy * 1.02, z: z + 0.052, outline: 0, shade: 0 });
      }
      b.add(new THREE.CylinderGeometry(1.16, 1.16, 0.1, 40), GOLD, { y: cy, z: z + 0.05, ...facing, outline: 0.7, ...up });
      b.add(new THREE.CircleGeometry(1.06, 40), '#fff6dd', { y: cy, z: z + 0.104, outline: 0, shade: 0, glow: { c: '#ffe7ae', k: 0.92, d: 0 } });
      b.add(new THREE.RingGeometry(0.99, 1.03, 40), BLUE, { y: cy, z: z + 0.108, outline: 0, shade: 0 });
      b.add(new THREE.RingGeometry(0.6, 0.63, 36), BLUE, { y: cy, z: z + 0.108, outline: 0, shade: 0 });
      b.add(new THREE.CircleGeometry(0.3, 12), '#f3dda6', { y: cy, z: z + 0.108, outline: 0, shade: 0, glow: { c: '#ffd37a', k: 0.7, d: 0 } });
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * TAU, major = i % 5 === 0;
        const r = major ? 0.81 : 0.95, w = major ? (i % 15 === 0 ? 0.13 : 0.085) : 0.022, h = major ? 0.27 : 0.07;
        b.add(new THREE.PlaneGeometry(w, h), BLUE, { x: Math.sin(a) * r, y: cy + Math.cos(a) * r, z: z + 0.112, rz: -a, outline: 0, shade: 0 });
      }
      // 鐘面下方的銘文飾帶
      b.box(GOLD, 2.3, 0.13, 0.06, 0, cy - 1.42, z + 0.01, { outline: 0, ...up });
    }

    /** 四面鐘的時針與分針各用一個 InstancedMesh（4 個實例） */
    buildHands(S) {
      const make = (len, w, tail) => {
        const b = new GeometryBuilder();
        b.box('#22356f', w, len, 0.03, 0, -tail, 0, { shade: 0, outline: 0.5 });
        b.add(new THREE.CircleGeometry(w * 1.25, 4), '#22356f', { y: len - tail - w * 0.6, z: 0.02, sy: 1.7, outline: 0, shade: 0 });
        b.add(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 12), '#ffbd38', { z: 0.02, rx: Math.PI / 2, outline: 0, shade: 0 });
        return b.build();
      };
      this.hour = this.ctx.toon.instanced(make(0.74, 0.12, 0.14), 4, { name: 'hourHand', cast: false, snow: 0, outline: false });
      this.minute = this.ctx.toon.instanced(make(1.1, 0.075, 0.2), 4, { name: 'minuteHand', cast: false, snow: 0, outline: false });
      this.group.add(this.hour, this.minute);
      this.faces = [];
      for (let i = 0; i < 4; i++) {
        this.faces.push(new THREE.Matrix4().makeRotationY((i * Math.PI) / 2)
          .multiply(new THREE.Matrix4().makeTranslation(0, this.clockY * S, 1.64 * S))
          .multiply(new THREE.Matrix4().makeScale(S, S, S)));
      }
      this.m = new THREE.Matrix4();
      this.r = new THREE.Matrix4();
    }

    update(dt, env) {
      // 時針精確對應場景時刻；分針若照真實 12:1 會每秒轉 1.6 圈，看起來像電風扇，故取 1/3 速
      const hours = env.dayTime * 24 + 6;
      const angles = [-(hours / 12) * TAU, -env.dayTime * 8 * TAU];
      [this.hour, this.minute].forEach((mesh, k) => {
        this.r.makeRotationZ(angles[k]);
        for (let i = 0; i < 4; i++) {
          this.m.multiplyMatrices(this.faces[i], this.r);
          if (k) this.m.multiply(BigBen.LIFT);
          mesh.setMatrixAt(i, this.m);
        }
        mesh.instanceMatrix.needsUpdate = true;
      });
    }
    static get LIFT() { return this._lift || (this._lift = new THREE.Matrix4().makeTranslation(0, 0, 0.05)); }
  }

  /* ================================================================== *
   * 倫敦眼 London Eye
   * ================================================================== */
  class LondonEye extends Landmark {
    constructor(ctx) {
      super(ctx, 'LondonEye', LAYOUT.eye);
      this.R = 5.05;
      this.H = 6.55;
      this.COUNT = 24;
      const b = new GeometryBuilder();
      this.buildSupport(b);
      this.addMesh(b);

      this.wheel = new THREE.Group();
      this.wheel.position.set(0, this.H, 0);
      this.group.add(this.wheel);
      const w = new GeometryBuilder();
      this.buildWheel(w);
      const wheelMesh = ctx.toon.mesh(w.build(), { name: 'eyeWheel', glow: true, snow: 0.35 });
      this.wheel.add(wheelMesh);

      this.buildCapsules();
      this.addPointLight('#ff74d4', 46, 19, 0, this.H - 1.2, 3.2);
      this.addReflection(-1.5, 4.2, -0.4, '#ff7fdc', 0.8);
      this.addReflection(2.2, 7.5, -0.4, '#7d9bff', 0.7);
    }

    /** 夜間燈色：沿圓周由洋紅漸變到青藍 */
    static neon(a) {
      const t = 0.5 + 0.5 * Math.sin(a);
      return new THREE.Color().setHSL(lerp(0.9, 0.56, t), 1, 0.62, THREE.SRGBColorSpace);
    }

    buildSupport(b) {
      const { H } = this, WHITE = '#f8fafd', STEEL = '#d5dfeb', BLUE = '#4d9fd6';
      const lit = { uplight: { c: '#e59bff', from: 0.85, to: 0.35, d: 0.05 } };
      // A 字支腳
      for (const s of [-1, 1]) {
        b.rod(WHITE, [s * 3.0, 0, 2.9], [s * 0.1, H, 0.95], 0.23, 8, { rEnd: 0.14, ...lit });
        b.cyl('#c7cfdb', 0.42, 0.52, 0.3, 10, s * 3.0, 0, 2.9);
        b.rod(STEEL, [s * 1.2, 0, 4.0], [0, H, 1.0], 0.05, 5, { outline: 0.4 });
        b.cyl('#c7cfdb', 0.2, 0.26, 0.2, 8, s * 1.2, 0, 4.0, { outline: 0.6 });
      }
      b.rod(WHITE, [-1.72, H * 0.44, 2.04], [1.72, H * 0.44, 2.04], 0.1, 6, lit);
      // 輪軸
      b.add(new THREE.CylinderGeometry(0.36, 0.36, 2.1, 16), WHITE, { y: H, z: 0.1, rx: Math.PI / 2, ...lit });
      b.add(new THREE.CylinderGeometry(0.48, 0.48, 0.24, 16), BLUE, { y: H, z: 1.12, rx: Math.PI / 2, glow: { c: '#58b8ff', k: 0.8, d: 0.05 } });
      b.add(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 12), '#ffffff', { y: H, z: 1.18, rx: Math.PI / 2, glow: { c: '#ffffff', k: 0.9, d: 0.05 } });
      // 登艙平台
      b.box('#e7ebf1', 6.4, 0.26, 2.0, 0, 0.06, -0.1, lit);
      b.box('#f7f9fc', 5.2, 0.16, 1.5, 0, 0.32, -0.1, { outline: 0.6, ...lit });
      for (const s of [-1, 1]) {
        b.box('#a9dcf2', 1.5, 0.78, 0.9, s * 2.35, 0.32, -0.45, { glow: { c: '#9fe0ff', k: 0.75, d: 0.15 } });
        b.box(WHITE, 1.7, 0.12, 1.1, s * 2.35, 1.1, -0.45, { outline: 0.6 });
        b.box(BLUE, 1.7, 0.08, 1.12, s * 2.35, 1.0, -0.45, { outline: 0 });
      }
      // 售票亭與排隊護欄
      b.box('#ffffff', 1.1, 0.8, 0.8, 3.5, 0.06, 2.0, { glow: { c: '#ffe6b0', k: 0.35, d: 0.2 } });
      b.gable('#e5484d', 1.3, 0.34, 1.05, 3.5, 0.86, 2.0);
      for (let i = 0; i < 7; i++) b.cyl('#8fa2b8', 0.03, 0.03, 0.42, 5, -2.2 + i * 0.7, 0.06, 1.35, { outline: 0.3 });
      b.box('#8fa2b8', 4.3, 0.04, 0.04, -0.1, 0.46, 1.35, { outline: 0.3 });
    }

    buildWheel(b) {
      const { R } = this, WHITE = '#ffffff', n = 48;
      const neon = (k, d) => ({ glow: { c: (x, y) => LondonEye.neon(Math.atan2(y, x)), k, d } });
      for (const z of [-0.34, 0.34]) b.add(new THREE.TorusGeometry(R, 0.075, 6, 96), WHITE, { z, shade: 0, ...neon(0.95, 0.03) });
      b.add(new THREE.TorusGeometry(R - 0.46, 0.05, 6, 96), '#e6edf5', { shade: 0, ...neon(0.55, 0.06) });
      for (let i = 0; i < n; i++) { // 三角桁架
        const a = (i / n) * TAU, c = ((i + 0.5) / n) * TAU;
        const p = [Math.cos(a) * R, Math.sin(a) * R], q = [Math.cos(c) * (R - 0.46), Math.sin(c) * (R - 0.46)];
        for (const z of [-0.34, 0.34]) b.rod('#dfe8f2', [p[0], p[1], z], [q[0], q[1], 0], 0.02, 3, { outline: 0, shade: 0, ...neon(0.35, 0.08) });
      }
      for (let i = 0; i < 32; i++) { // 輻條（鋼索）
        const a = (i / 32) * TAU, z = i % 2 ? 0.5 : -0.5;
        b.rod('#f2f7fc', [Math.cos(a) * 0.3, Math.sin(a) * 0.3, z], [Math.cos(a) * (R - 0.46), Math.sin(a) * (R - 0.46), 0], 0.017, 3, { outline: 0, shade: 0, ...neon(0.3, 0.1) });
      }
      for (const z of [-0.5, 0.5]) b.add(new THREE.CylinderGeometry(0.46, 0.46, 0.1, 20), WHITE, { z, rx: Math.PI / 2, shade: 0, ...neon(0.6, 0.05) });
    }

    buildCapsules() {
      const b = new GeometryBuilder();
      b.ball('#c4ecfb', 0.33, 0, 0, 0, { seg: 12, rings: 8, sz: 1.32, shade: 0.1, glow: { c: '#fff1cf', k: 0.8, d: 0.12 } });
      b.ball('#ffffff', 0.337, 0, -0.012, 0, { seg: 12, rings: 8, sy: 0.42, sz: 1.33, shade: 0.1 });
      for (const z of [-0.2, 0.2]) b.add(new THREE.TorusGeometry(0.325, 0.032, 4, 14), '#ffffff', { z, shade: 0, outline: 0 });
      b.box('#e9493f', 0.12, 0.03, 0.12, 0, 0.32, 0, { outline: 0 });
      this.capsules = this.ctx.toon.instanced(b.build(), this.COUNT, { name: 'capsules', glow: true, snow: 0.8, outline: true });
      this.group.add(this.capsules);
      this.dummy = new THREE.Object3D();

      // 光暈掛在旋轉的輪體上，跟著轉動
      const halo = new LI.GlowField(this.ctx, this.wheel);
      for (let i = 0; i < this.COUNT; i++) {
        const a = (i / this.COUNT) * TAU, c = '#' + LondonEye.neon(a).getHexString();
        halo.add(Math.cos(a) * (this.R + 0.36), Math.sin(a) * (this.R + 0.36), 0, c, 1.9, 0.05 + 0.3 * (i / this.COUNT), 0.55);
      }
      halo.add(0, 0, 0.6, '#c78bff', 4.5, 0.05, 0.4);
      halo.build();
    }

    update(dt, env) {
      this.wheel.rotation.z = -env.time * 0.2; // 約 31 秒轉一圈
      const d = this.dummy, r = this.R + 0.4;
      for (let i = 0; i < this.COUNT; i++) {
        const a = (i / this.COUNT) * TAU + this.wheel.rotation.z;
        d.position.set(Math.cos(a) * r, this.H + Math.sin(a) * r, 0); // 座艙始終保持直立
        d.rotation.z = Math.sin(env.time * 1.3 + i) * 0.05;
        d.updateMatrix();
        this.capsules.setMatrixAt(i, d.matrix);
      }
      this.capsules.instanceMatrix.needsUpdate = true;
    }
  }

  /* ================================================================== *
   * 倫敦塔橋 Tower Bridge（可開合）
   * ================================================================== */
  class TowerBridge extends Landmark {
    constructor(ctx) {
      super(ctx, 'TowerBridge', LAYOUT.towerBridge);
      this.D = LAYOUT.towerBridge.deck;
      this.TX = 3.05;           // 塔心到橋中央的距離
      this.HINGE = 2.2;         // 橋面鉸鏈位置
      this.open = 0;            // 0 = 閉合、1 = 全開
      this.targetOpen = 0;

      const b = new GeometryBuilder();
      for (const s of [-1, 1]) {
        b.at({ x: s * this.TX, ry: s < 0 ? Math.PI : 0 }, () => this.buildTower(b));
        b.at({ ry: s < 0 ? Math.PI : 0 }, () => this.buildSideSpan(b));
      }
      this.buildWalkways(b);
      this.addMesh(b);
      this.buildLeaves();

      this.addPointLight('#a9d4ff', 18, 13, 0, 3.3, 0);
      this.addPointLight('#ffbf73', 17, 15, 0, 2.4, 5.6);
      this.addReflection(-3, 5.6, 0, '#ffcf8a', 0.95);
      this.addReflection(3, 5.6, 0, '#ffcf8a', 0.95);
      this.addReflection(0, 4.9, 0, '#6cc6ff', 0.75);
      for (const s of [-1, 1]) {
        this.addGlow(s * this.TX, 4.4, 1.6, '#ffc77a', 4.4, 0.05, 0.34);
        this.addGlow(s * this.TX, 8.9, 0, '#ffe2a0', 1.6, 0.2, 0.9);
      }
    }

    buildTower(b) {
      const { D } = this, rng = this.rng;
      const STONE = '#e4d9c3', LIGHT = '#f7f0df', DARK = '#c3b69c', SLATE = '#5b7191', GOLD = '#ffc244';
      const up = (from, to) => ({ uplight: { c: '#ffb566', from: from * 0.66, to: to * 0.66, d: 0.03 } }); // 淺色石材，投射燈收斂一些才不會過曝
      const win = (w, h, x, y, z) => {
        b.arch(LIGHT, w + 0.12, h + 0.12, x, y - 0.05, z - 0.006, up(0.5, 0.4));
        b.arch(WINDOW, w, h, x, y, z, { glow: { c: rng.next() < 0.75 ? WARM : '#cfe6ff', k: rng.range(0.7, 1.1), d: rng.range(0.1, 0.75) } });
      };
      // 橋墩：迎水面做成圓弧分水尖
      b.box(DARK, 2.25, 2.5, 3.1, 0, -1.5, 0, { shade: 0.35, ...up(0.1, 0.5) });
      for (const z of [-1.55, 1.55]) b.cyl(DARK, 1.12, 1.18, 2.5, 14, 0, -1.5, z, { shade: 0.35, ...up(0.1, 0.5) });
      b.box(LIGHT, 2.45, 0.2, 3.3, 0, 0.96, 0, { outline: 0.7, ...up(0.8, 0.8) });
      for (const z of [-1.6, 1.6]) b.cyl(LIGHT, 1.24, 1.24, 0.2, 14, 0, 0.96, z, { outline: 0.7, ...up(0.8, 0.8) });
      // 下段：兩側門柱，中間讓道路通過
      for (const z of [-1.1, 1.1]) b.box(STONE, 1.62, 2.1, 0.66, 0, D - 0.1, z, up(1.0, 0.7));
      b.box(STONE, 1.62, 0.5, 1.6, 0, D + 1.62, 0, up(0.7, 0.7));
      for (const x of [-0.82, 0.82]) {
        b.add(new THREE.TorusGeometry(0.76, 0.1, 6, 14, Math.PI), LIGHT, { x, y: D + 0.92, ry: Math.PI / 2, outline: 0.5, ...up(0.9, 0.8) });
      }
      // 上段塔身
      const y0 = D + 2.0, h = 3.35;
      b.box(STONE, 1.62, h, 2.86, 0, y0, 0, { shade: 0.16, ...up(0.85, 0.25) });
      for (const y of [y0 - 0.02, y0 + 1.6, y0 + h - 0.1]) b.box(LIGHT, 1.8, 0.14, 3.02, 0, y, 0, { outline: 0.6, ...up(0.7, 0.6) });
      for (const s of [-1, 1]) {
        b.at({ ry: s < 0 ? Math.PI : 0 }, () => {
          for (const x of [-0.4, 0.4]) { win(0.34, 0.86, x, y0 + 0.42, 1.436); win(0.34, 0.86, x, y0 + 1.98, 1.436); }
          win(0.42, 1.05, 0, D + 0.35, 1.436);
        });
        b.at({ ry: (s * Math.PI) / 2 }, () => {
          for (const x of [-0.78, 0, 0.78]) win(0.32, 0.86, x, y0 + 0.42, 0.816);
          for (const x of [-0.78, 0.78]) win(0.3, 0.8, x, y0 + 1.98, 0.816);
        });
      }
      // 四角小塔
      for (const x of [-0.82, 0.82]) for (const z of [-1.42, 1.42]) {
        b.cyl(LIGHT, 0.29, 0.31, h + 2.5, 8, x, D - 0.1, z, { outline: 0.8, shade: 0.16, ...up(1.0, 0.4) });
        for (const y of [y0, y0 + 1.6, y0 + h]) b.cyl('#fffaf0', 0.36, 0.36, 0.13, 8, x, y, z, { outline: 0.5, ...up(0.7, 0.6) });
        b.cone(SLATE, 0.38, 1.15, 8, x, y0 + h + 0.4, z, { outline: 0.8 });
        b.ball(GOLD, 0.075, x, y0 + h + 1.6, z, { seg: 6, rings: 5, outline: 0.4, glow: { c: GOLD, k: 0.9, d: 0.1 } });
      }
      // 主屋頂：陡峭四坡 + 山牆老虎窗
      const y1 = y0 + h;
      b.hip(SLATE, 0.34, 1.0, 1.85, 0, y1 + 0.02, 0, { sx: 1.52, sz: 2.62, shade: 0.2, uplight: { c: '#9fb8ff', from: 0.5, to: 0.1, d: 0.05 } });
      for (const s of [-1, 1]) {
        b.at({ ry: s < 0 ? Math.PI : 0 }, () => {
          b.box(LIGHT, 0.62, 0.62, 0.3, 0, y1, 1.24, { outline: 0.6, ...up(0.5, 0.4) });
          b.gable(SLATE, 0.42, 0.42, 0.74, 0, y1 + 0.62, 1.2, { ry: Math.PI / 2, outline: 0.6 });
          b.arch(WINDOW, 0.26, 0.44, 0, y1 + 0.08, 1.396, { glow: { c: WARM, k: 1.1, d: 0.3 } });
        });
        b.at({ ry: (s * Math.PI) / 2 }, () => {
          b.box(LIGHT, 0.7, 0.62, 0.3, 0, y1, 0.66, { outline: 0.6, ...up(0.5, 0.4) });
          b.gable(SLATE, 0.42, 0.42, 0.82, 0, y1 + 0.62, 0.62, { ry: Math.PI / 2, outline: 0.6 });
          b.arch(WINDOW, 0.3, 0.44, 0, y1 + 0.08, 0.816, { glow: { c: WARM, k: 1.1, d: 0.35 } });
        });
      }
      b.box(GOLD, 0.44, 0.07, 0.92, 0, y1 + 1.86, 0, { outline: 0.4 });
      b.cyl(GOLD, 0.02, 0.04, 0.62, 5, 0, y1 + 1.92, 0, { outline: 0.4 });
      b.ball(GOLD, 0.09, 0, y1 + 2.56, 0, { seg: 8, rings: 6, outline: 0.4, glow: { c: '#ffe08a', k: 1.4, d: 0.1 } });
      this.walkY = y0 + 1.86;
    }

    /** 兩條高空步道：天藍色桁架 */
    buildWalkways(b) {
      const y = this.walkY, L = (this.TX - 0.8) * 2, BLUE = '#58b9ea', WHITE = '#ffffff';
      const neon = (k) => ({ glow: { c: '#4fb6ff', k, d: 0.04 } });
      for (const z of [-0.86, 0.86]) {
        b.box(BLUE, L, 0.16, 0.42, 0, y, z, { outline: 0.7, ...neon(0.55) });
        b.box(WHITE, L, 0.1, 0.46, 0, y + 0.92, z, { outline: 0.7, ...neon(0.3) });
        b.box('#cfeefb', L, 0.6, 0.26, 0, y + 0.24, z, { outline: 0, glow: { c: '#ffe9bd', k: 0.6, d: 0.16 } });
        b.gable('#6d86ab', L, 0.2, 0.5, 0, y + 1.02, z, { outline: 0.5 });
        const n = 7;
        for (let i = 0; i < n; i++) {
          const x0 = -L / 2 + (i / n) * L, x1 = x0 + L / n;
          for (const o of [-0.2, 0.2]) {
            b.rod(BLUE, [x0, y + 0.12, z + o], [x1, y + 0.94, z + o], 0.028, 4, { outline: 0, shade: 0, ...neon(0.4) });
            b.rod(BLUE, [x1, y + 0.12, z + o], [x0, y + 0.94, z + o], 0.028, 4, { outline: 0, shade: 0, ...neon(0.4) });
          }
        }
      }
      // 步道中央的徽章
      for (const s of [-1, 1]) {
        b.box('#e5484d', 0.5, 0.42, 0.06, 0, y + 0.3, s * 1.1, { outline: 0.6, glow: { c: '#ff7a66', k: 0.5, d: 0.1 } });
        b.add(new THREE.CircleGeometry(0.13, 12), '#ffffff', { y: y + 0.51, z: s * 1.135, ry: s < 0 ? Math.PI : 0, outline: 0, shade: 0 });
      }
    }

    /** 側跨：懸索、吊桿、欄杆、端塔（建在 +x 側，另一側旋轉 180°） */
    buildSideSpan(b) {
      const { D, TX } = this, BLUE = '#4fa9dd', PALE = '#d8f0fb', half = LAYOUT.towerBridge.half;
      const neon = { glow: { c: '#4fb6ff', k: 0.7, d: 0.08 } };
      const x0 = TX - 0.85, x1 = half + 0.02;
      b.box('#8b93a7', x1 - x0, 0.2, 2.3, (x0 + x1) / 2, D - 0.24, 0, { outline: 0.7 });
      b.box('#6b6f80', x1 - x0, 0.04, 1.48, (x0 + x1) / 2, D - 0.035, 0, { outline: 0, shade: 0 });
      for (const s of [-1, 1]) {
        b.box('#d9cfba', x1 - x0, 0.1, 0.36, (x0 + x1) / 2, D - 0.03, s * 0.93, { outline: 0, shade: 0 });
        b.box(BLUE, x1 - x0, 0.3, 0.08, (x0 + x1) / 2, D - 0.3, s * 1.16, { outline: 0.6, ...neon });
        // 欄杆
        b.box(BLUE, x1 - TX - 0.8, 0.05, 0.05, (x1 + TX + 0.8) / 2, D + 0.4, s * 1.12, { outline: 0.4 });
        for (let x = TX + 0.95; x < x1; x += 0.42) b.box(PALE, 0.05, 0.36, 0.05, x, D + 0.05, s * 1.12, { outline: 0.3 });
        // 主懸索：由塔身高處垂到端塔（二次貝茲）
        const A = [TX + 0.7, D + 4.0], C = [TX + 2.0, D + 0.75], E = [half - 0.05, D + 1.75];
        const at = (t) => [lerp(lerp(A[0], C[0], t), lerp(C[0], E[0], t), t), lerp(lerp(A[1], C[1], t), lerp(C[1], E[1], t), t)];
        const n = 12;
        for (let i = 0; i < n; i++) {
          const p = at(i / n), q = at((i + 1) / n);
          b.rod(BLUE, [p[0], p[1], s * 1.12], [q[0], q[1], s * 1.12], 0.075, 5, { outline: 0.6, shade: 0, ...neon });
          if (i > 1 && p[1] > D + 0.5) b.rod(PALE, [p[0], D + 0.1, s * 1.12], [p[0], p[1], s * 1.12], 0.022, 4, { outline: 0, shade: 0, glow: { c: '#8fd0ff', k: 0.5, d: 0.1 } });
          if (i % 3 === 1) b.ball('#fff6d8', 0.075, q[0], q[1] + 0.1, s * 1.12, { seg: 6, rings: 5, outline: 0, glow: { c: '#fff0b8', k: 1.8, d: 0.05 + i * 0.03 } });
        }
        // 端塔
        const up = { uplight: { c: '#ffb566', from: 0.66, to: 0.3, d: 0.05 } };
        b.box('#e4d9c3', 0.62, 2.4, 0.5, half - 0.1, 0.2, s * 1.28, up);
        b.box('#f7f0df', 0.74, 0.12, 0.62, half - 0.1, 2.6, s * 1.28, { outline: 0.5, ...up });
        b.hip('#5b7191', 0.05, 0.66, 0.6, half - 0.1, 2.72, s * 1.28, { outline: 0.6 });
        b.ball('#ffc244', 0.065, half - 0.1, 3.38, s * 1.28, { seg: 6, rings: 5, outline: 0.3 });
      }
      // 側跨下方的石拱橋台
      b.box('#c4b89f', 1.5, 1.4, 2.2, half - 0.72, -0.25, 0, { shade: 0.3 });
    }

    /** 開合橋面：左右兩葉各為一個網格，原點即鉸鏈 */
    buildLeaves() {
      const { D, HINGE } = this, L = HINGE - 0.012, BLUE = '#4fa9dd';
      const b = new GeometryBuilder();
      b.box('#8b93a7', L, 0.14, 2.1, L / 2, -0.18, 0, { outline: 0.7 });
      b.box('#6b6f80', L, 0.04, 1.48, L / 2, -0.035, 0, { outline: 0, shade: 0 });
      for (let i = 0; i < 2; i++) b.box('#fff6dc', 0.5, 0.012, 0.075, 0.55 + i * 1.1, 0.008, 0, { outline: 0, shade: 0 });
      for (const s of [-1, 1]) {
        b.box('#d9cfba', L, 0.1, 0.3, L / 2, -0.03, s * 0.9, { outline: 0, shade: 0 });
        // 側樑：靠鉸鏈處較深
        const shape = new THREE.Shape();
        shape.moveTo(0, 0.05); shape.lineTo(L, 0.05); shape.lineTo(L, -0.16); shape.quadraticCurveTo(L * 0.45, -0.24, 0, -0.62); shape.lineTo(0, 0.05);
        const g = new THREE.ExtrudeGeometry(shape, { depth: 0.09, bevelEnabled: false, curveSegments: 8 });
        b.add(g, BLUE, { z: s * 1.06 - 0.045, outline: 0.6, glow: { c: '#4fb6ff', k: 0.6, d: 0.08 } });
        b.box(BLUE, L, 0.05, 0.05, L / 2, 0.4, s * 1.05, { outline: 0.4 });
        for (let x = 0.2; x < L; x += 0.4) b.box('#d8f0fb', 0.05, 0.36, 0.05, x, 0.05, s * 1.05, { outline: 0.3 });
      }
      b.box('#ffd23f', 0.06, 0.1, 1.9, L - 0.03, -0.1, 0, { outline: 0, shade: 0 });
      const geometry = b.build();
      this.leaves = [-1, 1].map((s) => {
        const pivot = new THREE.Group();
        pivot.position.set(s * HINGE, D, 0);
        pivot.rotation.y = s > 0 ? Math.PI : 0;
        const leaf = this.ctx.toon.mesh(geometry, { name: 'bascule', glow: true, snow: 0.5 });
        pivot.add(leaf);
        this.group.add(pivot);
        return leaf;
      });
    }

    update(dt) {
      this.open = damp(this.open, this.targetOpen, 1.5, dt);
      if (Math.abs(this.open - this.targetOpen) < 0.002) this.open = this.targetOpen;
      const angle = smoothstep(0, 1, this.open) * 1.08;
      for (const leaf of this.leaves) leaf.rotation.z = angle;
    }
  }

  /* ================================================================== *
   * 西敏宮 Palace of Westminster + 維多利亞塔 + 國旗
   * ================================================================== */
  class Palace extends Landmark {
    constructor(ctx) {
      super(ctx, 'Palace', LAYOUT.palace);
      const b = new GeometryBuilder(), rng = this.rng;
      const STONE = '#e8c78f', LIGHT = '#f8e3b6', DARK = '#cfa569', SLATE = '#5a6f8f', GOLD = '#ffbd38';
      const up = (from, to) => ({ uplight: { c: '#ffb35c', from, to, d: 0.04 } });
      const bay = (x, y, z, h, delay) => b.arch(WINDOW, 0.3, h, x, y, z, { glow: { c: rng.next() < 0.75 ? WARM : '#ffe9bd', k: rng.range(0.65, 1.1), d: delay } });

      const L = 6.6, cx = L / 2 - 1.0, H = 2.25, dz = 1.05;
      b.box(LIGHT, L + 0.3, 0.16, 2.5, cx, 0, 0, { outline: 0.6 });
      b.box(STONE, L, H, dz * 2, cx, 0.1, 0, up(0.95, 0.35));
      b.box(LIGHT, L + 0.12, 0.13, dz * 2 + 0.14, cx, 1.2, 0, { outline: 0.5, ...up(0.6, 0.6) });
      b.box(LIGHT, L + 0.16, 0.16, dz * 2 + 0.18, cx, H + 0.08, 0, { outline: 0.6, ...up(0.5, 0.5) });
      b.gable(SLATE, L - 0.1, 0.85, dz * 2 - 0.2, cx, H + 0.22, 0, { shade: 0.2 });
      const bays = 10;
      for (const s of [-1, 1]) {
        b.at({ x: cx, ry: s < 0 ? Math.PI : 0 }, () => {
          for (let i = 0; i <= bays; i++) { // 扶壁與小尖塔
            const x = (i / bays - 0.5) * (L - 0.2);
            b.box(LIGHT, 0.15, H + 0.32, 0.2, x, 0.1, dz + 0.06, { outline: 0.5, ...up(1.0, 0.4) });
            b.cone(LIGHT, 0.12, 0.52, 4, x, H + 0.42, dz + 0.06, { outline: 0.4, ...up(0.4, 0.2) });
          }
          for (let i = 0; i < bays; i++) {
            const x = ((i + 0.5) / bays - 0.5) * (L - 0.2);
            bay(x, 0.36, dz + 0.012, 0.72, rng.range(0.1, 0.8));
            bay(x, 1.42, dz + 0.012, 0.76, rng.range(0.1, 0.8));
          }
        });
      }
      // 中央八角尖塔
      b.cyl(STONE, 0.62, 0.7, 1.5, 8, cx - 0.1, H + 0.2, 0, up(0.5, 0.3));
      b.cyl(LIGHT, 0.74, 0.74, 0.14, 8, cx - 0.1, H + 1.7, 0, { outline: 0.6 });
      b.cone(SLATE, 0.6, 2.1, 8, cx - 0.1, H + 1.84, 0, { shade: 0.2 });
      b.ball(GOLD, 0.1, cx - 0.1, H + 4.0, 0, { seg: 8, rings: 6, outline: 0.4, glow: { c: GOLD, k: 1, d: 0.2 } });

      // 維多利亞塔
      const vx = L - 0.1, W = 1.9, T = 5.5;
      b.box(LIGHT, W + 0.4, 0.2, W + 0.4, vx, 0, 0, { outline: 0.6 });
      b.box(STONE, W, T, W, vx, 0.15, 0, { shade: 0.18, ...up(1.0, 0.2) });
      for (const y of [1.9, 3.7]) b.box(LIGHT, W + 0.16, 0.14, W + 0.16, vx, y, 0, { outline: 0.6, ...up(0.6, 0.6) });
      b.box(LIGHT, W + 0.24, 0.22, W + 0.24, vx, T + 0.1, 0, { outline: 0.7, ...up(0.4, 0.4) });
      b.at({ x: vx }, () => fourSides(b, () => {
        b.cyl(LIGHT, 0.26, 0.28, T + 0.7, 8, W / 2, 0.1, W / 2, { outline: 0.7, ...up(1.0, 0.25) });
        b.cone(SLATE, 0.32, 0.9, 8, W / 2, T + 0.8, W / 2, { outline: 0.7 });
        b.ball(GOLD, 0.07, W / 2, T + 1.76, W / 2, { seg: 6, rings: 5, outline: 0.3 });
        b.arch(DARK, 0.86, 1.36, 0, 0.16, W / 2 + 0.006, up(0.8, 0.5));
        b.arch('#5b4152', 0.66, 1.2, 0, 0.16, W / 2 + 0.014, { glow: { c: WARM, k: 0.7, d: 0.1 } });
        for (const y of [2.2, 4.0]) for (const x of [-0.38, 0.38]) {
          b.arch(DARK, 0.46, 1.26, x, y, W / 2 + 0.006, up(0.5, 0.3));
          b.arch(WINDOW, 0.34, 1.14, x, y + 0.04, W / 2 + 0.014, { glow: { c: WARM, k: rng.range(0.7, 1.1), d: rng.range(0.1, 0.7) } });
        }
        for (let i = -2; i <= 2; i++) b.box(LIGHT, 0.2, 0.22, 0.14, i * 0.34, T + 0.32, W / 2 + 0.02, { outline: 0.3 });
      }));
      b.cyl('#f2f2f2', 0.03, 0.045, 2.5, 6, vx, T + 0.3, 0, { outline: 0.5 });
      b.ball(GOLD, 0.08, vx, T + 2.84, 0, { seg: 8, rings: 6, outline: 0.4 });
      this.addMesh(b);
      this.buildFlag(vx, T + 2.3);
      ctx.island.exclude(...this.world(cx, 0), 3.2);
      ctx.island.exclude(...this.world(vx - 1, 0), 2.6);
      ctx.island.exclude(...this.world(0.5, 0), 2.4);
    }

    world(x, z) {
      const v = new THREE.Vector3(x, 0, z).applyMatrix4(this.group.matrix);
      return [v.x, v.z];
    }

    /** 以純程式產生的英國國旗貼圖（無外部素材） */
    static unionJack() {
      const w = 80, h = 48, data = new Uint8Array(w * h * 4);
      const BLUE = [22, 50, 130], RED = [214, 32, 52], WHITE = [250, 250, 250];
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const x = i - w / 2 + 0.5, y = j - h / 2 + 0.5;
          const d1 = (x * h - y * w) / Math.hypot(w, h), d2 = (x * h + y * w) / Math.hypot(w, h);
          let c = BLUE;
          if (Math.abs(d1) < 4.8 || Math.abs(d2) < 4.8) c = WHITE;
          const inner = (d, side) => (side > 0 ? d > 0 && d < 3.1 : d < 0 && d > -3.1);
          if (inner(d1, x > 0 ? 1 : -1) || inner(d2, x > 0 ? 1 : -1)) c = RED;
          if (Math.abs(x) < 8 || Math.abs(y) < 8) c = WHITE;
          if (Math.abs(x) < 4.8 || Math.abs(y) < 4.8) c = RED;
          data.set([c[0], c[1], c[2], 255], (j * w + i) * 4);
        }
      }
      const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }

    buildFlag(x, y) {
      const g = new THREE.PlaneGeometry(1.7, 1.02, 12, 4);
      g.translate(0.88, 0, 0);
      const mesh = this.ctx.toon.mesh(g, { name: 'flag', map: Palace.unionJack(), double: true, vertexColors: false, outline: false, snow: 0, emissive: ['#ffffff', 0.02] });
      mesh.position.set(x, y, 0);
      this.group.add(mesh);
      this.flag = { mesh, base: g.attributes.position.array.slice() };
    }

    update(dt, env) {
      const { mesh, base } = this.flag, p = mesh.geometry.attributes.position;
      const t = env.time, k = 0.6 + env.wind * 0.5;
      for (let i = 0; i < p.count; i++) {
        const x = base[i * 3], y = base[i * 3 + 1];
        p.setXYZ(i, x * (1 - 0.03 * k), y - x * 0.06 + Math.sin(x * 3.2 - t * 5.2) * 0.035 * x, Math.sin(x * 3.6 - t * 5.6 + y) * 0.17 * x * k);
      }
      p.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.rotation.y = -0.3 + Math.sin(t * 0.4) * 0.25;
    }
  }

  /* ================================================================== *
   * 西敏橋 Westminster Bridge：三孔綠色拱橋
   * ================================================================== */
  class WestminsterBridge extends Landmark {
    constructor(ctx) {
      super(ctx, 'WestminsterBridge', LAYOUT.westminster);
      const b = new GeometryBuilder(), GREEN = '#78b48b', PALE = '#bfe0c4';
      const top = (x) => 0.98 - 0.77 * (x / 3.9) ** 2; // 與道路控制點的拱度一致
      const lit = { uplight: { c: '#ffd08a', from: 0.7, to: 0.4, d: 0.06 } };
      for (const s of [-1, 1]) {
        const shape = new THREE.Shape();
        shape.moveTo(-3.9, -1.3);
        for (const [cx, r, spring] of [[-2.12, 0.68, -0.6], [0, 1.0, -0.42], [2.12, 0.68, -0.6]]) { // 中孔較大，供遊船通過
          shape.lineTo(cx - r, -1.3);
          shape.lineTo(cx - r, spring);
          shape.absarc(cx, spring, r, Math.PI, 0, true);
          shape.lineTo(cx + r, -1.3);
        }
        shape.lineTo(3.9, -1.3);
        for (let i = 0; i <= 14; i++) { const x = 3.9 - (i / 14) * 7.8; shape.lineTo(x, top(x) - 0.02); }
        shape.lineTo(-3.9, -1.3);
        b.add(new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false, curveSegments: 8 }), GREEN, { z: s * 1.18 - 0.08, shade: 0.2, ...lit });
        for (let i = 0; i < 14; i++) {
          const x0 = 3.9 - (i / 14) * 7.8, x1 = 3.9 - ((i + 1) / 14) * 7.8;
          b.rod(PALE, [x0, top(x0) + 0.36, s * 1.2], [x1, top(x1) + 0.36, s * 1.2], 0.045, 5, { outline: 0.5, ...lit });
          b.box(PALE, 0.07, 0.38, 0.07, x0, top(x0) - 0.03, s * 1.2, { outline: 0.4, ...lit });
        }
      }
      for (const x of [-1.22, 1.22]) { // 橋墩
        b.box('#d9cfba', 0.42, 1.3, 2.9, x, -1.5, 0, { shade: 0.3 });
        for (const z of [-1.45, 1.45]) b.cyl('#d9cfba', 0.21, 0.24, 1.5, 8, x, -1.5, z, { shade: 0.3 });
      }
      // 三叉路燈
      for (const x of [-1.72, 0, 1.72]) for (const s of [-1, 1]) {
        const y = top(x);
        b.cyl('#4f7f63', 0.03, 0.05, 1.0, 6, x, y, s * 1.2, { outline: 0.4 });
        for (const [dx, dy] of [[-0.16, 0.92], [0.16, 0.92], [0, 1.08]]) {
          b.ball('#fff6dc', 0.085, x + dx, y + dy, s * 1.2, { seg: 8, rings: 6, outline: 0.4, glow: { c: '#ffe2a0', k: 1.7, d: 0.1 } });
        }
        this.addGlow(x, y + 1.0, s * 1.2, '#ffd58a', 1.9, 0.1, 0.62);
      }
      this.addMesh(b);
    }
  }

  /* ================================================================== *
   * 聖保羅大教堂
   * ================================================================== */
  class StPauls extends Landmark {
    constructor(ctx) {
      super(ctx, 'StPauls', LAYOUT.stPauls);
      const b = new GeometryBuilder(), rng = this.rng;
      const STONE = '#f3ebda', DARK = '#d6cab2', LEAD = '#8fadc4', GOLD = '#ffc244';
      const up = (from, to) => ({ uplight: { c: '#ffd9a0', from, to, d: 0.05 } });
      const win = (x, y, z, h = 0.6) => b.arch(WINDOW, 0.28, h, x, y, z, { glow: { c: WARM, k: rng.range(0.7, 1), d: rng.range(0.1, 0.8) } });
      b.box(DARK, 5.2, 0.16, 3.0, 0, 0, 0, { outline: 0.5 });
      b.box(DARK, 2.8, 0.16, 4.6, 0.2, 0, 0, { outline: 0.5 });
      b.box(STONE, 4.8, 1.6, 2.1, 0, 0.12, 0, up(0.8, 0.4));
      b.box(STONE, 2.1, 1.6, 3.9, 0.2, 0.12, 0, up(0.8, 0.4));
      b.box('#fffaf0', 4.96, 0.14, 2.24, 0, 1.66, 0, { outline: 0.6, ...up(0.4, 0.4) });
      b.box('#fffaf0', 2.24, 0.14, 4.04, 0.2, 1.66, 0, { outline: 0.6, ...up(0.4, 0.4) });
      b.gable(LEAD, 4.8, 0.5, 2.0, 0, 1.8, 0, { outline: 0.6 });
      b.gable(LEAD, 3.8, 0.5, 2.0, 0.2, 1.8, 0, { ry: Math.PI / 2, outline: 0.6 });
      for (const s of [-1, 1]) b.at({ ry: s < 0 ? Math.PI : 0 }, () => {
        for (const x of [-1.9, -1.3, 1.5, 2.05]) win(x * s, 0.5, 1.062, 0.8);
        for (const x of [-0.45, 0.2, 0.85]) win(x * s, 0.5, 1.962, 0.8);
      });
      // 西面雙塔與列柱門廊
      for (const z of [-0.78, 0.78]) {
        b.box(STONE, 0.72, 2.7, 0.72, -2.4, 0.12, z, up(0.8, 0.3));
        b.box('#fffaf0', 0.84, 0.12, 0.84, -2.4, 2.8, z, { outline: 0.5 });
        b.cyl(STONE, 0.26, 0.28, 0.5, 8, -2.4, 2.92, z, { outline: 0.6, ...up(0.4, 0.3) });
        b.ball(LEAD, 0.27, -2.4, 3.42, z, { seg: 10, rings: 8, sy: 1.2, outline: 0.6 });
        b.ball(GOLD, 0.07, -2.4, 3.82, z, { seg: 6, rings: 5, outline: 0.3 });
      }
      for (let i = -1; i <= 1; i++) b.cyl('#fffaf0', 0.07, 0.085, 1.4, 8, -2.62, 0.16, i * 0.28, { outline: 0.4, ...up(0.9, 0.6) });
      // 鼓座、列柱、大圓頂
      const x = 0.2;
      b.cyl(STONE, 1.32, 1.38, 0.4, 24, x, 1.8, 0, { outline: 0.6, ...up(0.5, 0.4) });
      b.cyl(DARK, 0.98, 0.98, 1.0, 24, x, 2.2, 0, { outline: 0, glow: { c: WARM, k: 0.4, d: 0.12 } });
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * TAU;
        b.cyl('#fffaf0', 0.055, 0.065, 1.0, 6, x + Math.cos(a) * 1.17, 2.2, Math.sin(a) * 1.17, { outline: 0.4, ...up(0.8, 0.5) });
      }
      b.cyl('#fffaf0', 1.32, 1.32, 0.14, 24, x, 3.2, 0, { outline: 0.6, ...up(0.4, 0.4) });
      b.cyl(STONE, 1.06, 1.1, 0.3, 24, x, 3.34, 0, { outline: 0.5, ...up(0.4, 0.4) });
      b.add(new THREE.SphereGeometry(1.08, 28, 12, 0, TAU, 0, Math.PI / 2), LEAD, { x, y: 3.62, sy: 1.12, shade: 0.12, uplight: { c: '#bcd6ff', from: 0.6, to: 0.2, d: 0.05 } });
      for (let i = 0; i < 12; i++) { // 圓頂肋條
        const a = (i / 12) * TAU;
        for (let k = 0; k < 5; k++) {
          const e0 = (k / 5) * 1.42, e1 = ((k + 1) / 5) * 1.42, r = 1.095;
          b.rod('#a9c4d8', [x + Math.cos(a) * Math.cos(e0) * r, 3.62 + Math.sin(e0) * r * 1.12, Math.sin(a) * Math.cos(e0) * r],
            [x + Math.cos(a) * Math.cos(e1) * r, 3.62 + Math.sin(e1) * r * 1.12, Math.sin(a) * Math.cos(e1) * r], 0.028, 4, { outline: 0, shade: 0 });
        }
      }
      b.cyl('#fffaf0', 0.24, 0.28, 0.55, 10, x, 4.78, 0, { outline: 0.6, glow: { c: '#ffe7b0', k: 0.8, d: 0.1 } });
      b.ball(LEAD, 0.22, x, 5.34, 0, { seg: 10, rings: 7, outline: 0.5 });
      b.ball(GOLD, 0.1, x, 5.66, 0, { seg: 8, rings: 6, outline: 0.4, glow: { c: GOLD, k: 1, d: 0.1 } });
      b.box(GOLD, 0.05, 0.42, 0.05, x, 5.72, 0, { outline: 0.3 });
      b.box(GOLD, 0.05, 0.05, 0.26, x, 5.96, 0, { outline: 0.3 });
      this.addMesh(b);
      this.addGlow(x, 5.0, 0, '#ffe2a8', 3.4, 0.08, 0.5);
    }
  }

  /* ================================================================== *
   * 碎片大廈 The Shard
   * ================================================================== */
  class Shard extends Landmark {
    constructor(ctx) {
      super(ctx, 'Shard', LAYOUT.shard);
      const b = new GeometryBuilder(), rng = this.rng;
      const H = 10.4, floors = 26, w = (y) => lerp(2.7, 0.42, y / H);
      b.box('#dfe6ee', 3.2, 0.2, 3.2, 0, 0, 0, { outline: 0.6 });
      for (let i = 0; i < floors; i++) {
        const y = 0.2 + (i / floors) * H, h = H / floors;
        const tint = ['#a6daf0', '#8ecbe8', '#b9e4f5'][i % 3];
        const lit = rng.next();
        b.hip(tint, w(y + h - 0.2), w(y - 0.2), h * 0.86, 0, y, 0, {
          shade: 0, outline: 0.8,
          glow: { c: lit < 0.5 ? '#ffe2a0' : '#9fd8ff', k: lit < 0.82 ? rng.range(0.35, 0.75) : 0.12, d: rng.range(0.08, 0.8) },
        });
        b.hip('#f4fbff', w(y + h - 0.2) * 1.01, w(y + h * 0.86 - 0.2) * 1.01, h * 0.14, 0, y + h * 0.86, 0, { shade: 0, outline: 0, glow: { c: '#bfe6ff', k: 0.35, d: 0.1 } });
      }
      // 頂端裂開的玻璃碎片
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        b.at({ y: H + 0.1, ry: a }, () => b.box(i % 2 ? '#d5f0fb' : '#b9e4f5', 0.3, 1.15 + (i % 3) * 0.28, 0.05, 0, 0, 0.17, { rx: -0.1, outline: 0.5, glow: { c: '#d8f2ff', k: 1.1, d: 0.1 } }));
      }
      this.addMesh(b);
      this.addGlow(0, H + 1.0, 0, '#c8ecff', 3.2, 0.1, 0.7);
    }
  }

  /* ================================================================== *
   * 小黃瓜 The Gherkin（30 St Mary Axe）
   * ================================================================== */
  class Gherkin extends Landmark {
    constructor(ctx) {
      super(ctx, 'Gherkin', LAYOUT.gherkin);
      const b = new GeometryBuilder(), rng = this.rng;
      const H = 6.6, rings = 16, seg = 18;
      const radius = (t) => 1.22 * Math.pow(Math.sin(Math.PI * (0.2 + 0.8 * t) * 0.985), 0.62) * (t > 0.985 ? 0.4 : 1);
      const p = (i, j) => {
        const a = ((i + j * 0.5) / seg) * TAU, t = j / rings, r = radius(t);
        return [Math.cos(a) * r, 0.2 + t * H, Math.sin(a) * r];
      };
      const faces = { '#4d93ad': [], '#a5dbe8': [], '#7fc0d4': [] };
      const colors = Object.keys(faces);
      for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
        const a = p(i, j), c = p(i + 1, j), d = p(i, j + 1), e = p(i - 1, j + 1);
        const spiral = (i + j) % 6 < 2 ? 0 : (i + 2 * j) % 5 === 0 ? 2 : 1; // 螺旋深色帶
        faces[colors[spiral]].push(...a, ...d, ...c);
        faces[colors[spiral]].push(...a, ...e, ...d);
      }
      for (const [color, list] of Object.entries(faces)) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
        g.computeVertexNormals();
        const dark = color === colors[0];
        b.add(g, color, { shade: 0.05, outline: 0.8, glow: { c: dark ? '#3fa9d8' : '#ffe7b0', k: dark ? 0.25 : 0.42, d: rng.range(0.1, 0.4) } });
      }
      b.cyl('#dfe6ee', 1.5, 1.6, 0.2, 20, 0, 0, 0, { outline: 0.6 });
      b.ball('#e9f7fb', 0.2, 0, H + 0.16, 0, { seg: 10, rings: 7, outline: 0.5, glow: { c: '#ff6a5a', k: 1.2, d: 0.1 } });
      this.addMesh(b);
      this.addGlow(0, H + 0.3, 0, '#ff8a70', 1.8, 0.1, 0.6);
    }
  }

  Object.assign(LI, { Landmark, BigBen, LondonEye, TowerBridge, Palace, WestminsterBridge, StPauls, Shard, Gherkin });
})(window.LondonIsland);
