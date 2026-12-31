/**
 * landmarks.js — 日本景點
 * ---------------------------------------------------------------------------
 * Landmark        共同基底：一個 builder、一次 toon.mesh，燈光交給 ctx.lamps 統一管理
 * MountFuji       富士山（鋸齒雪線、山腳樹海、登山鳥居道）
 * FloatingTorii   池中的大鳥居
 * Pagoda          五重塔
 * ThunderGate     雷門與仲見世商店街
 * Village         町家與後方的現代樓群
 * Garden          石燈籠、太鼓橋、祭典燈籠串
 */
(function (TI) {
  'use strict';

  const { TAU, lerp, clamp, createRandom, fbm2 } = TI.math;
  const { shapes, LAYOUT, Terrain } = TI;

  const VERMILION = '#ee4528';
  const VERMILION_DEEP = '#c9341f';
  const INK_BLACK = '#352f3d';
  const GOLD = '#f6c453';
  const PLASTER = '#fff4e0';
  const WINDOW_DAY = '#6f94ad';
  const LAMP_WARM = '#ffc06a';

  class Landmark {
    /**
     * @param {object} ctx  共用服務：toon、lamps
     * @param {string} name
     * @param {object} [meshOptions] 傳給 ToonKit.mesh
     */
    constructor(ctx, name, meshOptions = {}) {
      this.ctx = ctx;
      this.group = new THREE.Group();
      this.group.name = name;
      const seed = name.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      this.random = createRandom(seed);
      const builder = new TI.GeometryBuilder(seed);
      this.build(builder);
      this.group.add(ctx.toon.mesh(builder, { name, ...meshOptions }));
    }

    /** 子類別覆寫：把零件加進 builder，並向 ctx.lamps 登記燈具 */
    build() {}
  }

  /* ------------------------------------------------------------------ 共用零件 */

  /** 明神鳥居。原尺寸約 3.2 寬 × 2.75 高，用 within 縮放到需要的大小 */
  function addTorii(b, { grand = false } = {}) {
    for (const s of [-1, 1]) {
      b.add(new THREE.CylinderGeometry(0.12, 0.155, 2.5, grand ? 12 : 7), { at: [s * 0.96, 1.25, 0], rot: [0, 0, s * 0.03], color: VERMILION });
      b.add(new THREE.CylinderGeometry(0.2, 0.22, 0.36, grand ? 12 : 7), { at: [s * 1.0, 0.18, 0], color: INK_BLACK });
    }
    b.add(new THREE.BoxGeometry(2.55, 0.17, 0.15), { at: [0, 1.94, 0], color: VERMILION });
    b.add(shapes.bentBeam(2.95, 0.17, 0.26, 0.12), { at: [0, 2.44, 0], color: VERMILION });
    b.add(shapes.bentBeam(3.3, 0.13, 0.38, 0.19), { at: [0, 2.58, 0], color: INK_BLACK });
    b.add(new THREE.BoxGeometry(0.14, 0.36, 0.12), { at: [0, 2.19, 0], color: VERMILION_DEEP });
    if (!grand) return;

    b.add(new THREE.BoxGeometry(0.4, 0.36, 0.08), { at: [0, 2.2, 0.1], color: GOLD });
    b.add(new THREE.BoxGeometry(0.3, 0.26, 0.09), { at: [0, 2.2, 0.11], color: INK_BLACK });
    // 嚴島式的袖柱
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.add(new THREE.CylinderGeometry(0.075, 0.09, 1.35, 8), { at: [sx, 0.67, sz * 0.62], color: VERMILION_DEEP });
        b.add(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 8), { at: [sx, 1.37, sz * 0.62], color: INK_BLACK });
      }
      b.add(new THREE.BoxGeometry(0.09, 0.1, 1.5), { at: [sx, 0.98, 0], color: VERMILION });
    }
    // 注連繩：中央最粗、向兩端收細的下垂繩索，掛三片紙垂
    const rope = (t) => [lerp(-0.88, 0.88, t), 1.76 - Math.sin(Math.PI * t) * 0.2, 0.02];
    for (let i = 0; i < 12; i++) {
      const mid = 1 - Math.abs((i + 0.5) / 6 - 1);
      b.add(shapes.beam(rope(i / 12), rope((i + 1) / 12), 0.05 + 0.08 * mid), { color: i % 2 ? '#fbe9b8' : '#e8cf8e' });
    }
    for (const t of [0.26, 0.5, 0.74]) {
      const [x, y] = rope(t);
      for (let k = 0; k < 3; k++) {
        b.add(new THREE.BoxGeometry(0.1, 0.1, 0.015), { at: [x + (k % 2 ? 0.035 : -0.035), y - 0.12 - k * 0.09, 0.05], color: '#ffffff' });
      }
    }
  }

  /**
   * 鋪設瓦屋頂。curvedRoof 每列固定有 segments 個四邊形，因此「第幾個三角形」就能換算成
   * 第幾道瓦壟，深淺交錯的條紋會筆直地從屋脊流到簷口；朝下的簷底則維持朱紅。
   * @param {string} [ridge] 指定時沿四個角落加上順著屋面弧度的降脊
   */
  function addRoof(b, at, spec, [light, dark], { under = VERMILION_DEEP, ridge = null, ridgeWidth = 0.08 } = {}) {
    const { segments } = spec;
    b.add(shapes.curvedRoof(spec), {
      at,
      color: (x, y, z, nx, ny, nz, tri) => (ny < -0.05 ? under : (tri >> 1) % segments % 2 ? light : dark),
    });
    if (!ridge) return;
    const STEPS = 4;
    for (const [sx, sz] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      const p = (v) => {
        const [x, y, z] = shapes.roofCorner(spec, v);
        return [at[0] + sx * x, at[1] + y + ridgeWidth * 0.25, at[2] + sz * z];
      };
      for (let i = 0; i < STEPS; i++) b.add(shapes.beam(p(i / STEPS), p((i + 1) / STEPS), ridgeWidth), { color: ridge });
    }
  }

  /** 會發光的紙窗 / 玻璃窗。faces：1 = 只有正面，2 = 正反兩面 */
  function addPane(b, at, w, h, { rotY = 0, color = WINDOW_DAY, glow = LAMP_WARM, power = 1.5, seed = 0 } = {}) {
    b.add(new THREE.PlaneGeometry(w, h), { at, rot: [0, rotY, 0], color, glow, power, seed });
  }

  /* ------------------------------------------------------------------ 富士山 */

  class MountFuji extends Landmark {
    constructor(ctx) {
      super(ctx, 'MountFuji');
    }

    build(b) {
      const { x: cx, z: cz, r: R, h: H } = LAYOUT.fuji;
      const rnd = this.random;
      const SEG = 60;
      const RIM = 0.66; // 火口半徑
      const K = 1.2; // 坡度曲率：指數剖面 = 富士山優美的內凹稜線
      const floor = Math.exp(-K);
      const baseY = Terrain.heightAt(cx + 1.5, cz + 1.5) - 0.1;
      const slopeY = (s) => (H * (Math.exp(-K * s) - floor)) / (1 - floor);
      // 火口緣高低起伏（劍ヶ峰…），只影響山頂附近
      const crest = (a, s) => (0.12 * Math.sin(a * 3 + 0.9) + 0.07 * Math.sin(a * 7 + 2.2)) * Math.pow(1 - s, 7);

      // 靠島緣與鐵塔廣場的一側縮短山腳，避免山體懸空或蓋住廣場
      const { tower, plaza } = LAYOUT;
      const blocked = (x, z) => Terrain.rimRatio(x, z) > 0.965 || Math.hypot(x - tower.x, z - tower.z) < plaza.r + 0.12;
      const reach = [];
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * TAU;
        let r = R;
        while (r > 1.4 && blocked(cx + Math.cos(a) * r, cz + Math.sin(a) * r)) r -= 0.05;
        reach.push(r);
      }
      const point = (i, s, lift = 0) => {
        const k = ((i % SEG) + SEG) % SEG;
        const a = (k / SEG) * TAU;
        const gully = 1 + s * (0.05 * Math.sin(a * 7 + 0.6) + 0.04 * Math.sin(a * 13 + 2.1));
        const r = lerp(RIM, reach[k], s) * gully + lift;
        return [cx + Math.cos(a) * r, baseY + slopeY(s) + crest(a, s) + lift * 0.8, cz + Math.sin(a) * r];
      };
      const grid = (rows, at) => {
        const pos = [];
        const idx = [];
        for (let r = 0; r <= rows; r++) for (let i = 0; i < SEG; i++) pos.push(...at(i, r / rows));
        for (let r = 0; r < rows; r++) {
          for (let i = 0; i < SEG; i++) {
            const n = (i + 1) % SEG;
            const a = r * SEG + i;
            const c = r * SEG + n;
            idx.push(a, c, a + SEG, c, c + SEG, a + SEG);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        return g;
      };

      const tmp = new THREE.Color();
      const stops = [[0, '#7fb566'], [0.1, '#6fae78'], [0.24, '#5f9fa8'], [0.45, '#6a8fc6'], [0.75, '#8ea2dc'], [1, '#a3b2e6']];
      const slopeColor = (x, y, z) => {
        const f = clamp((y - baseY) / H + (fbm2(x * 1.4, z * 1.4) - 0.5) * 0.1);
        let i = 0;
        while (i < stops.length - 2 && f > stops[i + 1][0]) i++;
        return tmp.lerpColors(TI.color(stops[i][1]), TI.color(stops[i + 1][1]), clamp((f - stops[i][0]) / (stops[i + 1][0] - stops[i][0])));
      };
      b.add(grid(13, (i, t) => point(i, Math.pow(t, 0.9))), { color: slopeColor, jitter: 0.07 });

      // 雪冠：下緣是疊加的鋸齒波，沿山溝往下流
      const saw = (v) => Math.abs((v - Math.floor(v)) * 2 - 1);
      const snowLine = (i) => {
        const a = i / SEG;
        return 0.2 + 0.11 * saw(a * 9 + 0.2) + 0.06 * saw(a * 20 + 0.55);
      };
      b.add(grid(5, (i, t) => point(i, lerp(0, snowLine(i % SEG), t), 0.035 + 0.02 * t)), {
        color: (x, y) => (y - baseY > H * 0.66 ? '#ffffff' : '#eef4ff'),
      });
      // 火口：往內凹的藍灰色圓坑
      b.add(grid(3, (i, t) => {
        const a = (i / SEG) * TAU;
        const r = (RIM + 0.03) * t;
        return [cx + Math.cos(a) * r, baseY + H + 0.03 + crest(a, 0) * t - 0.34 * Math.cos(t * Math.PI * 0.5), cz + Math.sin(a) * r];
      }), { color: '#b9c3e6' });

      // 山腳樹海：杉木（圓錐）與紅葉（圓團）混植，越往山上越稀疏
      const forest = [['#b83a2c', '#ff7a45'], ['#c8641f', '#ffb24d'], ['#a8324a', '#f0665a'], ['#d69a1a', '#ffdf6a']];
      for (let i = 0; i < 150; i++) {
        const k = Math.floor(rnd() * SEG);
        const p = point(k, 1 - 0.36 * Math.pow(rnd(), 1.5));
        if (Terrain.rimRatio(p[0], p[2]) > 0.95) continue;
        if (rnd() < 0.55) {
          const h = rnd.range(0.34, 0.62);
          const [low, high] = rnd() < 0.5 ? ['#2f6b57', '#5ea57a'] : ['#3f7f55', '#86c474'];
          b.add(new THREE.ConeGeometry(h * 0.34, h, 7), { at: [p[0], p[1] + h * 0.42, p[2]], color: low, top: high });
        } else {
          const [low, high] = rnd.pick(forest);
          const r = rnd.range(0.13, 0.23);
          b.add(shapes.puff(r, i * 1.3, 1, 0.08), { at: [p[0], p[1] + r * 0.7, p[2]], scale: [1, 1.2, 1], flat: false, color: low, top: high });
        }
      }

      // 登山鳥居道：六座小鳥居沿山坡拾級而上
      const heading = Math.atan2(LAYOUT.tower.z + 0.9 - cz, LAYOUT.tower.x - cx);
      const column = Math.round((heading / TAU) * SEG);
      for (let i = 0; i < 6; i++) {
        const s = lerp(0.93, 0.44, i / 5);
        const p = point(column, s);
        b.within({ at: [p[0], p[1] - 0.05, p[2]], rot: [0, Math.PI / 2 - heading, 0], scale: 0.27 - i * 0.012 }, () => addTorii(b));
        if (i % 2 === 0) this.ctx.lamps.halo(new THREE.Vector3(p[0], p[1] + 0.5, p[2]), '#ff9a4a', 0.75, { seed: 0.25 + i * 0.1, power: 0.7 });
      }
      this.ctx.lamps.light(new THREE.Vector3(cx + 3.3, baseY + 1.9, cz + 2.7), '#ff9a5a', 3.2, 6, 0.3);
    }
  }

  /* ------------------------------------------------------------------ 池中鳥居 */

  class FloatingTorii extends Landmark {
    constructor(ctx) {
      super(ctx, 'FloatingTorii');
    }

    build(b) {
      const { torii, waterLevel } = LAYOUT;
      b.within({ at: [torii.x, waterLevel - 0.42, torii.z], rot: [0, torii.rot, 0], scale: 1.12 }, () => {
        addTorii(b, { grand: true });
        const { lamps } = this.ctx;
        // 掛在貫木兩端的小燈籠
        for (const s of [-1, 1]) {
          b.add(new THREE.CylinderGeometry(0.1, 0.1, 0.26, 8), { at: [s * 1.14, 1.68, 0], color: '#fff0d0', glow: '#ffb45a', power: 1.9, seed: 0.12 });
          b.add(new THREE.CylinderGeometry(0.06, 0.06, 0.32, 6), { at: [s * 1.14, 1.68, 0], color: INK_BLACK });
          lamps.halo(b.point(s * 1.14, 1.68, 0), LAMP_WARM, 1.15, { seed: 0.12 });
        }
        lamps.light(b.point(0, 1.1, 1.25), '#ff8a4a', 6.5, 7, 0.12);
      });
    }
  }

  /* ------------------------------------------------------------------ 五重塔 */

  class Pagoda extends Landmark {
    constructor(ctx) {
      super(ctx, 'Pagoda');
    }

    build(b) {
      const { x, z, rot } = LAYOUT.pagoda;
      const rnd = this.random;
      const { lamps } = this.ctx;
      const tiles = ['#6496ad', '#4f7f98'];
      b.within({ at: [x, Terrain.heightAt(x, z) - 0.05, z], rot: [0, rot, 0], scale: 1.04 }, () => {
        b.add(shapes.frustum(2.75, 2.75, 2.5, 2.5, 0.3), { color: '#c9bba8' });
        b.add(new THREE.BoxGeometry(2.58, 0.07, 2.58), { at: [0, 0.32, 0], color: '#efe3cf' });
        for (let i = 0; i < 3; i++) b.add(new THREE.BoxGeometry(0.8, 0.1, 0.24), { at: [0, 0.05 + i * 0.1, 1.55 - i * 0.14], color: '#ded0bb' });

        let y = 0.34;
        for (let i = 0; i < 5; i++) {
          const w = 1.58 - i * 0.2;
          const h = i === 0 ? 0.74 : 0.55 - i * 0.02;
          const top = i === 4;
          b.add(new THREE.BoxGeometry(w, h, w), { at: [0, y + h / 2, 0], color: PLASTER });
          if (i > 0) b.add(new THREE.BoxGeometry(w + 0.26, 0.09, w + 0.26), { at: [0, y + 0.06, 0], color: VERMILION });
          for (let side = 0; side < 4; side++) {
            b.within({ rot: [0, (side * Math.PI) / 2, 0] }, () => {
              for (const c of [-0.5, -0.17, 0.17, 0.5]) {
                b.add(new THREE.BoxGeometry(0.075, h, 0.075), { at: [c * w, y + h / 2, w / 2], color: VERMILION });
              }
              for (const c of [-0.335, 0, 0.335]) {
                addPane(b, [c * w, y + h * 0.5, w / 2 + 0.012], w * 0.22, h * 0.56, {
                  color: '#a9764f', glow: '#ffc873', power: rnd.range(1.15, 1.7), seed: clamp(i * 0.14 + rnd() * 0.2),
                });
              }
              b.add(new THREE.BoxGeometry(w + 0.05, 0.07, 0.07), { at: [0, y + h - 0.04, w / 2 + 0.01], color: VERMILION_DEEP });
            });
          }
          b.add(shapes.frustum(w + 0.08, w + 0.08, w + 0.5, w + 0.5, 0.12), { at: [0, y + h, 0], color: '#d9533a' });
          const roof = { w: w + 1.06, d: w + 1.06, topW: top ? 0.2 : w * 0.72, topD: top ? 0.2 : w * 0.72, h: top ? 0.62 : 0.36, lift: 0.19, sag: top ? 1.35 : 1.3, thickness: 0.06, segments: 11 };
          addRoof(b, [0, y + h + 0.13, 0], roof, tiles, { ridge: '#3f6277', ridgeWidth: 0.075 });
          // 四角簷下的風鐸燈
          const [ex, ey, ez] = shapes.roofCorner(roof, 0);
          for (const [sx, sz] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
            lamps.halo(b.point(sx * ex, y + h + 0.02 + ey, sz * ez), LAMP_WARM, 0.42, { seed: clamp(0.1 + i * 0.15), power: 0.9 });
          }
          y += h + 0.13 + (top ? 0.62 : 0.3);
        }

        // 相輪
        b.add(new THREE.CylinderGeometry(0.03, 0.05, 1.5, 6), { at: [0, y + 0.72, 0], color: GOLD });
        b.add(new THREE.CylinderGeometry(0.1, 0.15, 0.14, 8), { at: [0, y + 0.04, 0], color: GOLD });
        for (let i = 0; i < 6; i++) {
          b.add(new THREE.TorusGeometry(0.15 - i * 0.014, 0.022, 5, 12), { at: [0, y + 0.3 + i * 0.13, 0], rot: [Math.PI / 2, 0, 0], color: GOLD });
        }
        b.add(new THREE.OctahedronGeometry(0.09, 0), { at: [0, y + 1.48, 0], scale: [1, 1.5, 1], color: GOLD, glow: '#ffd98a', power: 1.2, seed: 0.85 });
        lamps.light(b.point(0.4, 1.2, 1.9), '#ffa860', 7, 7.5, 0.2);
      });
    }
  }

  /* ------------------------------------------------------------------ 雷門 */

  class ThunderGate extends Landmark {
    constructor(ctx) {
      super(ctx, 'ThunderGate');
      this.group.add(this._createSign());
    }

    get _placement() {
      const { x, z, rot } = LAYOUT.gate;
      return { at: [x, Terrain.heightAt(x, z) + 0.02, z], rot: [0, rot, 0], scale: 1.02 };
    }

    build(b) {
      const { lamps } = this.ctx;
      b.within(this._placement, () => {
        b.add(new THREE.BoxGeometry(3.9, 0.22, 1.9), { at: [0, 0.03, 0], color: '#cdbfae' });
        b.add(new THREE.BoxGeometry(3.7, 0.08, 1.7), { at: [0, 0.16, 0], color: '#efe3cf' });
        for (const sx of [-1.55, -0.68, 0.68, 1.55]) {
          for (const sz of [-0.56, 0.56]) {
            b.add(new THREE.CylinderGeometry(0.12, 0.13, 2.0, 10), { at: [sx, 1.18, sz], color: VERMILION });
            b.add(new THREE.CylinderGeometry(0.17, 0.19, 0.14, 10), { at: [sx, 0.26, sz], color: '#a89c94' });
          }
        }
        // 兩側安置風神雷神的格柵間
        for (const s of [-1, 1]) {
          b.add(new THREE.BoxGeometry(0.76, 1.72, 0.9), { at: [s * 1.115, 1.08, 0], color: PLASTER });
          b.add(new THREE.BoxGeometry(0.78, 0.42, 0.98), { at: [s * 1.115, 0.42, 0], color: VERMILION_DEEP });
          for (const face of [-1, 1]) {
            addPane(b, [s * 1.115, 1.2, face * 0.458], 0.66, 1.0, { rotY: face > 0 ? 0 : Math.PI, color: '#8c5a3f', glow: '#ffb765', power: 0.85, seed: 0.2 });
            for (let i = 0; i < 5; i++) b.add(new THREE.BoxGeometry(0.035, 1.04, 0.04), { at: [s * 1.115 + (i - 2) * 0.14, 1.2, face * 0.48], color: '#3f9270' });
          }
        }
        b.add(new THREE.BoxGeometry(3.42, 0.24, 1.36), { at: [0, 2.24, 0], color: VERMILION });
        b.add(new THREE.BoxGeometry(3.46, 0.07, 1.4), { at: [0, 2.4, 0], color: GOLD });
        b.add(shapes.frustum(3.4, 1.34, 4.0, 1.94, 0.22), { at: [0, 2.43, 0], color: '#d9533a' });
        for (let i = 0; i < 11; i++) {
          for (const face of [-1, 1]) b.add(new THREE.BoxGeometry(0.12, 0.14, 0.12), { at: [(i - 5) * 0.33, 2.52, face * 0.86], color: '#fff0d6' });
        }
        addRoof(b, [0, 2.68, 0], { w: 4.7, d: 2.7, topW: 3.1, topD: 0.24, h: 0.98, lift: 0.3, sag: 1.35, segments: 23 }, ['#8593ad', '#6d7b94'], { ridge: '#525d76', ridgeWidth: 0.11 });
        b.add(new THREE.BoxGeometry(3.25, 0.17, 0.26), { at: [0, 3.73, 0], color: '#525d76' });
        for (const s of [-1, 1]) {
          b.add(shapes.frustum(0.2, 0.34, 0.1, 0.12, 0.34), { at: [s * 1.62, 3.68, 0], color: '#525d76' });
          b.add(new THREE.OctahedronGeometry(0.08, 0), { at: [s * 1.62, 4.08, 0], color: GOLD });
        }

        // 大提燈：以正弦剖面做出紙燈籠的稜紋
        const profile = [];
        for (let i = 0; i <= 22; i++) {
          const t = i / 22;
          const body = 0.4 + 0.18 * Math.pow(Math.sin(Math.PI * t), 0.6);
          profile.push(new THREE.Vector2(body + 0.012 * Math.cos(t * Math.PI * 22), (t - 0.5) * 1.12));
        }
        b.add(new THREE.LatheGeometry(profile, 20), { at: [0, 1.42, 0], flat: false, color: '#ec3220', glow: '#ff4a1c', power: 0.42, seed: 0.08 });
        for (const s of [-1, 1]) {
          b.add(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 20), { at: [0, 1.42 + s * 0.59, 0], color: INK_BLACK });
          b.add(new THREE.CylinderGeometry(0.435, 0.435, 0.03, 20), { at: [0, 1.42 + s * 0.535, 0], color: GOLD });
        }
        lamps.halo(b.point(0, 1.42, 0.2), '#ff6a30', 3.0, { seed: 0.08, power: 0.26 });
        lamps.light(b.point(0, 1.0, 2.5), '#ff9c5e', 6.5, 7.5, 0.1); // 放遠一點，燈籠與柱面才不會過曝

        this._buildShops(b);
      });
    }

    /** 仲見世：門後兩排紅白條紋遮陽棚的小店 */
    _buildShops(b) {
      const rnd = this.random;
      for (let i = 0; i < 3; i++) {
        for (const s of [-1, 1]) {
          const at = [s * 1.42, 0, -1.75 - i * 1.02];
          const world = b.point(...at);
          const ground = Terrain.heightAt(world.x, world.z) - b.point(0, 0, 0).y;
          b.within({ at: [at[0], ground - 0.03, at[2]], rot: [0, -s * Math.PI / 2, 0] }, () => {
            b.add(new THREE.BoxGeometry(0.88, 0.7, 0.72), { at: [0, 0.35, 0], color: rnd.pick(['#f8e6c4', '#ffeeda', '#f1d9b4']) });
            addPane(b, [0, 0.27, 0.366], 0.74, 0.4, { color: '#8a5a44', glow: '#ffc46e', power: 1.6, seed: 0.15 + i * 0.13 });
            for (let k = 0; k < 6; k++) {
              b.add(new THREE.BoxGeometry(0.15, 0.025, 0.42), { at: [(k - 2.5) * 0.15, 0.57, 0.52], rot: [0.42, 0, 0], color: k % 2 ? '#ffffff' : '#ee4a3a' });
            }
            addRoof(b, [0, 0.72, 0], { w: 1.06, d: 0.96, topW: 0.86, topD: 0.08, h: 0.3, lift: 0.05, segments: 7, rows: 2, thickness: 0.05 }, ['#8a6a62', '#775a55'], { under: '#6b4a40' });
            this.ctx.lamps.halo(b.point(0, 0.46, 0.66), LAMP_WARM, 0.75, { seed: 0.15 + i * 0.13, power: 0.75 });
          });
        }
      }
    }

    /** 提燈上的「雷門」二字：唯一使用貼圖的地方，由 Canvas 2D 即時繪製，沒有外部檔案 */
    _createSign() {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 320;
      const g = canvas.getContext('2d');
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '900 148px "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK TC", "Songti TC", "PMingLiU", serif';
      g.lineJoin = 'round';
      ['雷', '門'].forEach((ch, i) => {
        const y = 86 + i * 150;
        g.lineWidth = 20;
        g.strokeStyle = '#fff3dc';
        g.strokeText(ch, 128, y);
        g.fillStyle = '#231a22';
        g.fillText(ch, 128, y);
      });
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      this.signMaterial = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
      const sign = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.86, 14, 1, true, -0.58, 1.16), this.signMaterial);
      const placement = this._placement;
      const offset = new THREE.Vector3(0, 1.42 * placement.scale, 0);
      sign.position.set(...placement.at).add(offset);
      sign.rotation.y = placement.rot[1];
      sign.scale.setScalar(placement.scale);
      sign.renderOrder = 5;
      return sign;
    }

    update({ cycle }) {
      // MeshBasicMaterial 不受光，手動讓字牌亮度跟著環境走，夜裡則由燈籠內部透光
      const p = cycle.palette;
      const day = p.hemiPower * 1.25;
      this.signMaterial.color.setScalar(lerp(day, 1.0, cycle.lamp * 0.8));
    }
  }

  /* ------------------------------------------------------------------ 町家與樓群 */

  class Village extends Landmark {
    constructor(ctx) {
      super(ctx, 'Village');
    }

    build(b) {
      // 後方的現代樓群：[x, z, 寬, 深, 高, 旋轉, 外牆, 招牌色]
      const buildings = [
        [2.3, -6.4, 1.1, 1.0, 2.5, 0.1, '#e9dccb', '#ff4f8a'],
        [3.55, -7.6, 1.0, 1.0, 3.5, -0.12, '#b9cbdc', '#3fe0e8'],
        [0.95, -7.5, 1.0, 0.95, 3.0, 0.05, '#f3d9c4', null],
        [-0.45, -6.7, 0.95, 0.95, 2.2, 0.2, '#c8d8d2', '#ffd23f'],
        [-0.75, -8.4, 1.05, 1.0, 3.8, 0.1, '#d8cfe2', '#ff6a4a'],
        [5.0, -8.2, 1.05, 0.95, 2.6, -0.25, '#efe0b8', null],
      ];
      for (const spec of buildings) this._addBuilding(b, ...spec);

      // 散落島緣的町家：[x, z, 旋轉, 縮放, 牆色, 屋瓦]
      const houses = [
        [-9.0, 2.35, 1.2, 0.92, '#fff0d8', ['#7f8da8', '#69778f']],
        [-8.2, -0.05, 0.9, 1.0, '#f7dfc0', ['#c0654a', '#a9543d']],
        [8.85, 2.35, -0.95, 1.0, '#ffeeda', ['#5f8fa6', '#4d7a93']],
        [7.15, 0.5, -0.5, 0.86, '#f3e0c8', ['#c0654a', '#a9543d']],
        [-0.55, 8.0, 0.25, 0.7, '#ffeeda', ['#7f8da8', '#69778f']],
      ];
      for (const spec of houses) this._addHouse(b, ...spec);
    }

    _addBuilding(b, x, z, w, d, h, rot, wall, sign) {
      const rnd = this.random;
      const { lamps } = this.ctx;
      b.within({ at: [x, Terrain.heightAt(x, z) - 0.15, z], rot: [0, rot, 0] }, () => {
        b.add(new THREE.BoxGeometry(w, h, d), { at: [0, h / 2, 0], color: wall });
        b.add(new THREE.BoxGeometry(w + 0.08, 0.09, d + 0.08), { at: [0, h, 0], color: '#fdf6ec' });
        b.add(new THREE.BoxGeometry(w * 0.4, 0.26, d * 0.4), { at: [w * 0.18, h + 0.16, -d * 0.12], color: '#a7b2bd' });
        const rows = Math.floor(h / 0.42);
        for (let side = 0; side < 4; side++) {
          const span = side % 2 ? d : w;
          const face = side % 2 ? w : d;
          b.within({ rot: [0, (side * Math.PI) / 2, 0] }, () => {
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < 3; c++) {
                const lit = rnd() < 0.78;
                addPane(b, [(c - 1) * span * 0.29, 0.42 + r * 0.42, face / 2 + 0.012], span * 0.2, 0.24, {
                  glow: lit ? rnd.pick(['#ffd58a', '#ffe9bf', '#ffc06a', '#bfe4ff']) : '#223', power: lit ? rnd.range(0.9, 1.7) : 0.05, seed: rnd() * 0.95,
                });
              }
            }
          });
        }
        if (sign) {
          b.add(new THREE.BoxGeometry(0.16, h * 0.46, 0.22), { at: [w / 2 + 0.1, h * 0.62, d / 2 - 0.1], color: sign, glow: sign, power: 1.9, seed: rnd.range(0.05, 0.4) });
          lamps.halo(b.point(w / 2 + 0.12, h * 0.62, d / 2), sign, 1.7, { seed: 0.3, power: 0.55 });
        }
      });
    }

    _addHouse(b, x, z, rot, scale, wall, roof) {
      const { lamps } = this.ctx;
      const seed = this.random.range(0.05, 0.45);
      b.within({ at: [x, Terrain.heightAt(x, z) - 0.05, z], rot: [0, rot, 0], scale }, () => {
        b.add(new THREE.BoxGeometry(1.5, 0.12, 1.2), { at: [0, 0.05, 0], color: '#b7a898' });
        b.add(new THREE.BoxGeometry(1.32, 0.82, 1.02), { at: [0, 0.48, 0], color: wall });
        for (const sx of [-0.64, 0, 0.64]) b.add(new THREE.BoxGeometry(0.07, 0.84, 0.07), { at: [sx, 0.49, 0.5], color: '#7a4f42' });
        addPane(b, [-0.32, 0.5, 0.516], 0.46, 0.44, { color: '#d9c39a', glow: '#ffcf80', power: 1.45, seed });
        addPane(b, [0.32, 0.42, 0.516], 0.46, 0.6, { color: '#8a5a44', glow: '#ffb765', power: 1.2, seed: seed + 0.1 });
        for (const s of [-1, 1]) addPane(b, [s * 0.672, 0.52, 0], 0.5, 0.36, { rotY: (s * Math.PI) / 2, color: '#d9c39a', glow: '#ffcf80', power: 1.3, seed: seed + 0.2 });
        addPane(b, [0, 0.52, -0.522], 0.6, 0.36, { rotY: Math.PI, color: '#d9c39a', glow: '#ffcf80', power: 1.2, seed: seed + 0.15 });
        // 暖簾
        for (let i = 0; i < 3; i++) b.add(new THREE.BoxGeometry(0.14, 0.2, 0.02), { at: [0.18 + i * 0.15, 0.74, 0.55], color: i === 1 ? '#ffffff' : '#3f5f9a' });
        addRoof(b, [0, 0.94, 0], { w: 1.86, d: 1.62, topW: 1.4, topD: 0.12, h: 0.62, lift: 0.1, sag: 1.2, segments: 11, rows: 3 }, roof, { under: '#7a4f42', ridge: roof[1], ridgeWidth: 0.08 });
        b.add(new THREE.BoxGeometry(1.5, 0.11, 0.18), { at: [0, 1.6, 0], color: roof[1] });
        // 簷下紅燈籠
        b.add(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 8), { at: [0.62, 0.72, 0.68], color: '#ff5a3a', glow: '#ff5a30', power: 1.7, seed });
        lamps.halo(b.point(0.62, 0.72, 0.7), '#ff7a40', 0.8, { seed, power: 0.8 });
      });
    }
  }

  /* ------------------------------------------------------------------ 庭園 */

  class Garden extends Landmark {
    constructor(ctx) {
      super(ctx, 'Garden');
    }

    build(b) {
      const path = LAYOUT.path;
      // 參道兩側的石燈籠
      const along = [[0, 0.72], [1, 0.55], [2, 0.4], [2, 0.98]];
      for (const [i, t] of along) {
        const p = path[i];
        const q = path[i + 1];
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        const nx = -(q.z - p.z) / len;
        const nz = (q.x - p.x) / len;
        for (const s of [-1, 1]) this._addLantern(b, lerp(p.x, q.x, t) + nx * s * 1.12, lerp(p.z, q.z, t) + nz * s * 1.12, 0.78);
      }
      this._addLantern(b, -2.45, 5.55, 0.9);
      this._addLantern(b, -5.9, 2.15, 0.9);
      this._addBridge(b);
      this._addFestivalString(b);
    }

    _addLantern(b, x, z, scale) {
      if (Terrain.waterDistance(x, z) < 0.15 || Terrain.rimRatio(x, z) > 0.95) return;
      const seed = this.random.range(0.02, 0.3);
      const stone = '#c3bbbf';
      b.within({ at: [x, Terrain.heightAt(x, z) - 0.03, z], rot: [0, this.random.range(-0.2, 0.2), 0], scale }, () => {
        b.add(new THREE.CylinderGeometry(0.2, 0.24, 0.12, 6), { at: [0, 0.06, 0], color: stone });
        b.add(new THREE.CylinderGeometry(0.08, 0.1, 0.5, 6), { at: [0, 0.36, 0], color: '#aea6ad' });
        b.add(new THREE.CylinderGeometry(0.2, 0.12, 0.1, 6), { at: [0, 0.65, 0], color: stone });
        b.add(new THREE.CylinderGeometry(0.13, 0.13, 0.2, 6), { at: [0, 0.8, 0], color: '#ffe3ae', glow: '#ffb14f', power: 2.2, seed });
        b.add(new THREE.CylinderGeometry(0.05, 0.3, 0.17, 6), { at: [0, 0.98, 0], color: stone });
        b.add(new THREE.CylinderGeometry(0.0, 0.05, 0.12, 6), { at: [0, 1.12, 0], color: '#aea6ad' });
        this.ctx.lamps.halo(b.point(0, 0.8, 0), LAMP_WARM, 1.25, { seed });
      });
    }

    /** 跨越溪流的朱紅太鼓橋 */
    _addBridge(b) {
      const s = LAYOUT.stream;
      const x = lerp(s.ax, s.bx, 0.46);
      const z = lerp(s.az, s.bz, 0.46);
      const heading = Math.atan2(s.bx - s.ax, s.bz - s.az);
      const arc = (t) => 0.62 * Math.sin(Math.PI * t) ** 0.9 - 0.02;
      b.within({ at: [x, 0.08, z], rot: [0, heading, 0], scale: 0.86 }, () => {
        const SPAN = 2.9;
        const N = 12;
        for (let i = 0; i < N; i++) {
          const t0 = i / N;
          const t1 = (i + 1) / N;
          const slope = Math.atan2(arc(t1) - arc(t0), SPAN / N);
          b.add(new THREE.BoxGeometry(SPAN / N + 0.02, 0.07, 0.86), { at: [(t0 + t1) / 2 * SPAN - SPAN / 2, (arc(t0) + arc(t1)) / 2, 0], rot: [0, 0, slope], color: i % 2 ? '#d98a5f' : '#c67a52' });
          for (const side of [-0.43, 0.43]) {
            b.add(shapes.beam([t0 * SPAN - SPAN / 2, arc(t0) + 0.36, side], [t1 * SPAN - SPAN / 2, arc(t1) + 0.36, side], 0.075), { color: VERMILION });
            b.add(shapes.beam([t0 * SPAN - SPAN / 2, arc(t0) + 0.18, side], [t1 * SPAN - SPAN / 2, arc(t1) + 0.18, side], 0.045), { color: VERMILION_DEEP });
          }
        }
        for (const t of [0.02, 0.26, 0.5, 0.74, 0.98]) {
          for (const side of [-0.43, 0.43]) {
            const px = t * SPAN - SPAN / 2;
            b.add(new THREE.CylinderGeometry(0.055, 0.055, 0.5, 7), { at: [px, arc(t) + 0.22, side], color: VERMILION });
            b.add(new THREE.OctahedronGeometry(0.075, 0), { at: [px, arc(t) + 0.52, side], color: GOLD });
          }
        }
      });
    }

    /** 祭典燈籠串：四根柱子之間以懸垂線（拋物線近似）掛上紅白燈籠 */
    _addFestivalString(b) {
      const posts = [[2.75, 9.6], [4.65, 8.0], [6.5, 6.4], [8.6, 5.7]];
      const tops = posts.map(([x, z]) => {
        const y = Terrain.heightAt(x, z);
        b.add(new THREE.CylinderGeometry(0.045, 0.06, 1.7, 6), { at: [x, y + 0.8, z], color: '#8a5a48' });
        b.add(new THREE.OctahedronGeometry(0.08, 0), { at: [x, y + 1.7, z], color: GOLD });
        return [x, y + 1.6, z];
      });
      for (let i = 0; i < tops.length - 1; i++) {
        const at = (t) => {
          const p = tops[i].map((v, k) => lerp(v, tops[i + 1][k], t));
          p[1] -= 0.42 * 4 * t * (1 - t);
          return p;
        };
        const N = 6;
        for (let k = 0; k < N; k++) b.add(shapes.beam(at(k / N), at((k + 1) / N), 0.022), { color: INK_BLACK });
        for (let k = 1; k < N; k++) {
          const p = at(k / N);
          const red = k % 2 === 0;
          const seed = clamp(0.05 + (i * N + k) * 0.035);
          b.add(new THREE.CylinderGeometry(0.1, 0.1, 0.2, 8), {
            at: [p[0], p[1] - 0.15, p[2]], color: red ? '#ff5a3e' : '#fff3da', glow: red ? '#ff5630' : '#ffc878', power: 1.6, seed,
          });
          this.ctx.lamps.halo(new THREE.Vector3(p[0], p[1] - 0.15, p[2]), red ? '#ff7a4a' : LAMP_WARM, 0.62, { seed, power: 0.8 });
        }
      }
    }
  }

  TI.landmarks = { Landmark, MountFuji, FloatingTorii, Pagoda, ThunderGate, Village, Garden };
})(window.TI);
