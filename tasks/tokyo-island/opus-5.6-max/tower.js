/**
 * tower.js — 東京鐵塔
 * ---------------------------------------------------------------------------
 * 以一條「塔身半寬曲線」w(y) 決定四隻腳在任意高度的位置，再逐段長出
 * 主柱、水平桿與 X 形斜撐；配色依照現實中的國際橙 / 白相間。
 * 夜間：桁架自發光由下往上點亮，瞭望台窗戶逐格亮起，塔頂航空警示燈閃爍。
 */
(function (TI) {
  'use strict';

  const { lerp, createRandom } = TI.math;
  const { shapes } = TI;

  const ORANGE = '#ff5b2c';
  const ORANGE_DEEP = '#e24620';
  const WHITE = '#fff6ea';
  const STEEL = '#d8d2cc';
  const GLASS = '#5f8fb4';
  const LIGHT_ORANGE = '#ff8b30'; // 夜間打光：偏金的橘，疊在朱紅鋼構上才不會糊成粉紅
  const LIGHT_WARM = '#ffcb80';

  const HEIGHT = 12.9;
  const DECK_Y = 5.1;
  const TOP_DECK_Y = 9.0;

  /** 塔身半寬：線性收分 + 底部指數外張，形成經典的弧形塔腳 */
  const halfWidth = (y) => 0.2 + 0.52 * (1 - y / 10.1) + 1.36 * Math.exp(-y / 1.6);

  /** 由下而上的橙白分段 */
  const bandColor = (y) => {
    const white = (y > 2.75 && y < 3.45) || (y > 6.0 && y < 6.55) || (y > 7.6 && y < 8.1) || y > 9.42;
    return white ? WHITE : ORANGE;
  };

  const CORNERS = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  const corner = (i, y, inset = 1) => {
    const [sx, sz] = CORNERS[i % 4];
    const w = halfWidth(y) * inset;
    return [sx * w, y, sz * w];
  };

  /** 點燈順序：越高越晚亮 */
  const seedAt = (y) => (y / HEIGHT) * 0.85;

  /** 桁架自發光：朝下與朝內的面較亮，彷彿被塔底的投光燈由下往上照 */
  const flood = (gain) => (n, p) => gain * (0.5 + 0.55 * Math.max(0, -n.y) + 0.3 * Math.abs(n.z)) * lerp(1.15, 0.85, p.y / HEIGHT);

  class TokyoTower {
    constructor(ctx) {
      this.ctx = ctx;
      this.group = new THREE.Group();
      this.group.name = 'TokyoTower';
      this._random = createRandom(88);
      const { tower, plaza } = TI.LAYOUT;
      const at = [tower.x, plaza.h + 0.05, tower.z];

      const frame = new TI.GeometryBuilder(71); // 主柱、瞭望台、天線（描邊）
      const lattice = new TI.GeometryBuilder(72); // 細桿件（不描邊，保持輕盈）
      frame.within({ at }, () => {
        lattice.within({ at }, () => {
          this._buildLegs(frame, lattice);
          this._buildArches(frame);
          this._buildBase(frame);
          this._buildMainDeck(frame);
          this._buildTopDeck(frame);
          this._buildAntenna(frame);
          this._placeLamps(frame);
        });
      });
      this.group.add(ctx.toon.mesh(frame, { name: 'TowerFrame' }), ctx.toon.mesh(lattice, { name: 'TowerLattice', outline: false }));
    }

    /** 加入一根鋼構件：顏色依高度分段，並自帶夜間自發光 */
    _strut(b, p, q, w, color) {
      const y = (p[1] + q[1]) / 2;
      const c = color || bandColor(y);
      b.add(shapes.beam(p, q, w), {
        color: c,
        glow: c === WHITE ? LIGHT_WARM : LIGHT_ORANGE,
        power: flood(c === WHITE ? 0.55 : 0.8),
        seed: seedAt(y),
      });
    }

    _buildLegs(frame, lattice) {
      const lower = [0, 1.0, 1.9, 2.75, 3.45, 4.05, 4.6, DECK_Y];
      const upper = [6.0, 6.55, 7.1, 7.6, 8.1, 8.55, TOP_DECK_Y];
      const crown = [9.42, 9.78, 10.1];
      for (const levels of [lower, upper, crown]) {
        for (let k = 0; k < levels.length - 1; k++) {
          const y0 = levels[k];
          const y1 = levels[k + 1];
          const leg = lerp(0.25, 0.095, y0 / 10);
          for (let i = 0; i < 4; i++) {
            this._strut(frame, corner(i, y0), corner(i, y1), leg);
            const a0 = corner(i, y0);
            const b0 = corner(i + 1, y0);
            const a1 = corner(i, y1);
            const b1 = corner(i + 1, y1);
            const brace = lerp(0.085, 0.052, y0 / 10);
            this._strut(lattice, a1, b1, brace * 1.15);
            if (y0 >= 1.9) {
              this._strut(lattice, a0, b1, brace);
              this._strut(lattice, b0, a1, brace);
            }
          }
        }
      }
      // 塔腳：每隻腳再立兩根內柱與細格柵，看起來像真正的桁架而不是單根柱子
      for (let i = 0; i < 4; i++) {
        for (const j of [i + 1, i + 3]) {
          const inner = (y, t) => {
            const a = corner(i, y);
            const c = corner(j, y);
            return [lerp(a[0], c[0], t), y, lerp(a[2], c[2], t)];
          };
          this._strut(frame, inner(0, 0.2), inner(1.0, 0.2), 0.13);
          this._strut(frame, inner(1.0, 0.2), inner(1.9, 0.26), 0.12);
          for (const [y0, y1] of [[0.1, 0.55], [0.55, 1.0], [1.0, 1.45], [1.45, 1.9]]) {
            this._strut(lattice, corner(i, y0), inner(y1, 0.2), 0.06);
            this._strut(lattice, inner(y0, 0.2), corner(i, y1), 0.06);
          }
        }
      }
    }

    /** 四面塔腳之間的拱 */
    _buildArches(b) {
      const STEPS = 10;
      for (let i = 0; i < 4; i++) {
        b.within({ rot: [0, (i * Math.PI) / 2, 0] }, () => {
          const arch = (t) => {
            const a = Math.PI * t;
            const y = 0.42 + Math.sin(a) * 1.4;
            return [-Math.cos(a) * halfWidth(0.42) * 0.72, y, halfWidth(y) * 0.99];
          };
          for (let s = 0; s < STEPS; s++) this._strut(b, arch(s / STEPS), arch((s + 1) / STEPS), 0.1, ORANGE_DEEP);
        });
      }
    }

    _buildBase(b) {
      const w = halfWidth(0);
      for (const [sx, sz] of CORNERS) {
        b.add(shapes.frustum(0.72, 0.72, 0.5, 0.5, 0.3), { at: [sx * w, -0.06, sz * w], color: '#d9cdbd' });
      }
      // 塔下的 FootTown
      b.add(new THREE.BoxGeometry(1.7, 0.62, 1.4), { at: [0, 0.31, 0], color: '#f6ead9' });
      b.add(new THREE.BoxGeometry(1.86, 0.1, 1.56), { at: [0, 0.66, 0], color: '#d9634a' });
      b.add(new THREE.BoxGeometry(0.9, 0.2, 0.8), { at: [0, 0.8, 0], color: '#f6ead9' });
      this._windows(b, { half: 0.85, depth: 0.7, y: 0.34, w: 0.2, h: 0.26, count: 6, seed: [0.0, 0.3], sides: 4 });
    }

    /** 在一個方盒四周貼上成排窗戶，每扇窗有自己的點燈時間 */
    _windows(b, { half, depth = half, y, w, h, count, seed, power = 1.7 }) {
      const rnd = this._random;
      for (let side = 0; side < 4; side++) {
        const span = side % 2 ? depth : half;
        const face = side % 2 ? half : depth;
        b.within({ rot: [0, (side * Math.PI) / 2, 0] }, () => {
          for (let i = 0; i < count; i++) {
            const x = ((i + 0.5) / count - 0.5) * span * 1.9;
            b.add(new THREE.PlaneGeometry(w * (span / half), h), {
              at: [x, y, face + 0.012], color: GLASS,
              glow: rnd() < 0.8 ? '#ffd88f' : '#fff1cf', power: power * rnd.range(0.75, 1.15), seed: rnd.range(seed[0], seed[1]),
            });
          }
        });
      }
    }

    _buildMainDeck(b) {
      const y = DECK_Y;
      b.add(shapes.frustum(1.14, 1.14, 1.6, 1.6, 0.24), { at: [0, y - 0.24, 0], color: STEEL, glow: LIGHT_WARM, power: 0.5, seed: 0.35 });
      b.add(new THREE.BoxGeometry(1.72, 0.09, 1.72), { at: [0, y + 0.04, 0], color: WHITE, glow: LIGHT_WARM, power: 0.3, seed: 0.4 });
      for (const floor of [0, 1]) {
        const fy = y + 0.22 + floor * 0.35;
        b.add(new THREE.BoxGeometry(1.56, 0.27, 1.56), { at: [0, fy, 0], color: '#e9e2da' });
        this._windows(b, { half: 0.78, y: fy, w: 0.19, h: 0.2, count: 7, seed: [0.35, 0.75] });
        b.add(new THREE.BoxGeometry(1.7, 0.08, 1.7), { at: [0, fy + 0.175, 0], color: WHITE, glow: LIGHT_WARM, power: 0.3, seed: 0.45 });
      }
      b.add(shapes.frustum(1.3, 1.3, 1.0, 1.0, 0.16), { at: [0, y + 0.8, 0], color: STEEL });
    }

    _buildTopDeck(b) {
      const y = TOP_DECK_Y;
      b.add(shapes.frustum(0.6, 0.6, 0.92, 0.92, 0.12), { at: [0, y - 0.12, 0], color: STEEL, glow: LIGHT_WARM, power: 0.5, seed: 0.66 });
      b.add(new THREE.BoxGeometry(0.96, 0.06, 0.96), { at: [0, y + 0.03, 0], color: WHITE });
      b.add(new THREE.BoxGeometry(0.84, 0.24, 0.84), { at: [0, y + 0.18, 0], color: '#e9e2da' });
      this._windows(b, { half: 0.42, y: y + 0.18, w: 0.15, h: 0.17, count: 4, seed: [0.66, 0.85] });
      b.add(new THREE.BoxGeometry(0.96, 0.07, 0.96), { at: [0, y + 0.335, 0], color: WHITE });
      b.add(shapes.frustum(0.72, 0.72, 0.46, 0.46, 0.1), { at: [0, y + 0.37, 0], color: STEEL });
    }

    _buildAntenna(b) {
      const parts = [
        [10.05, 0.16, 0.24, 0.24, WHITE], [10.2, 0.8, 0.125, 0.1, WHITE], [11.0, 0.62, 0.095, 0.08, ORANGE],
        [11.62, 0.56, 0.075, 0.06, WHITE], [12.18, 0.46, 0.055, 0.035, ORANGE],
      ];
      for (const [y, h, r0, r1, color] of parts) {
        b.add(new THREE.CylinderGeometry(r1, r0, h, 8), {
          at: [0, y + h / 2, 0], color, glow: color === WHITE ? LIGHT_WARM : LIGHT_ORANGE, power: 0.6, seed: seedAt(y),
        });
      }
    }

    _placeLamps(b) {
      const { lamps } = this.ctx;
      // 沿著四隻腳的點狀燈泡
      for (const y of [0.35, 1.0, 1.9, 2.75, 3.45, 4.05, 4.6, 6.55, 7.1, 7.6, 8.1, 8.55]) {
        for (let i = 0; i < 4; i++) lamps.halo(b.point(...corner(i, y, 1.04)), '#ffb45c', lerp(0.42, 0.26, y / 9), { seed: seedAt(y), power: 1.0 });
      }
      // 瞭望台底部的一圈白燈
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const s = 0.86 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
        lamps.halo(b.point(Math.cos(a) * s, DECK_Y - 0.02, Math.sin(a) * s), '#ffe2ae', 0.3, { seed: 0.42, power: 0.9 });
      }
      lamps.halo(b.point(0, 12.72, 0), '#ff2a1a', 0.85, { seed: 0.2, power: 2.4, blink: 1 }); // 航空警示燈
      lamps.halo(b.point(0, 3.2, 0), '#ff8a34', 7.5, { seed: 0.3, power: 0.18 }); // 塔身的暖色空氣感
      lamps.halo(b.point(0, 7.2, 0), '#ff9440', 5.4, { seed: 0.6, power: 0.14 });

      // 真正參與打光的點光源：塔底投光燈與瞭望台
      lamps.light(b.point(0, 1.5, 0), '#ffa04c', 20, 15, 0.1);
      lamps.light(b.point(0, 6.4, 1.6), '#ffbe78', 7, 11, 0.5);
    }
  }

  TI.TokyoTower = TokyoTower;
})(window.TI);
