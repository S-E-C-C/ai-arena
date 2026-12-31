/**
 * flora.js — 植栽
 * ---------------------------------------------------------------------------
 * Flora 負責「種樹的方法」（楓 / 銀杏 / 松，衛星小島也共用）與「整座島的植栽配置」。
 * 樹冠位置會記錄在 crowns，落葉系統以此決定從哪棵樹飄下來。
 */
(function (TI) {
  'use strict';

  const { TAU, lerp, createRandom, clamp } = TI.math;
  const { shapes, Terrain } = TI;

  /** 每種樹的三階配色：樹冠底部 → 主色 → 受光頂部 */
  const FOLIAGE = {
    crimson: { low: '#9c1f3c', mid: '#e2373a', high: '#ff7a52', leaves: ['#ff5a4a', '#e2373a', '#ff8a5a'] },
    vermilion: { low: '#b8331f', mid: '#fb6330', high: '#ffa04d', leaves: ['#ff7a3a', '#fb5a2a', '#ffb05a'] },
    amber: { low: '#cf6a1c', mid: '#ffa22e', high: '#ffd567', leaves: ['#ffb840', '#ff9a2a', '#ffe07a'] },
    ginkgo: { low: '#d69a1a', mid: '#ffd03a', high: '#fff08c', leaves: ['#ffe05a', '#ffd03a', '#fff3a0'] },
    pine: { low: '#1f5a50', mid: '#35806a', high: '#79b880' },
  };

  /** [x, z, 縮放, 樹種] — 圍繞景點配置，並避開預設視角的主要視線 */
  const TREES = [
    [-8.7, 1.1, 1.12, 'vermilion'], [-9.3, -0.7, 0.92, 'amber'], [-7.4, 2.3, 0.72, 'crimson'],
    [-2.0, 7.2, 0.95, 'crimson'], [-3.3, 8.7, 0.8, 'amber'],
    [3.3, 8.6, 0.86, 'vermilion'], [2.75, 5.9, 0.72, 'ginkgo'],
    [8.9, 4.6, 0.95, 'crimson'], [7.7, 7.0, 0.78, 'amber'],
    [9.7, 0.4, 1.05, 'vermilion'], [9.6, -5.6, 1.0, 'crimson'], [4.5, -5.0, 0.98, 'amber'],
    [7.2, -7.6, 1.1, 'vermilion'], [3.1, -9.6, 1.1, 'crimson'], [-2.4, -9.3, 1.05, 'vermilion'],
    [-2.2, -5.3, 0.86, 'crimson'], [-3.7, 1.35, 0.74, 'vermilion'],
  ];

  const PINES = [[-7.9, 4.4, 0.72], [4.3, -1.9, 0.86], [-1.9, 4.5, 0.6], [8.9, -1.7, 0.7]];

  class Flora {
    constructor(ctx) {
      this.ctx = ctx;
      /** 落葉來源：{ x, y, z, r }（島嶼座標） */
      this.crowns = [];
      this._leafShape = shapes.mapleLeaf();
    }

    /* ---------------------------------------------------------------- 單棵樹 */

    /**
     * 在 builder 內種一棵闊葉樹。
     * @param {number[]} at 樹根座標
     * @param {GeometryBuilder} [cards] 若提供，會在樹冠表面黏上葉片，讓輪廓有葉子的鋸齒感
     */
    maple(b, [x, y, z], s, kind, seed, cards = null) {
      const rnd = createRandom(seed);
      const tone = FOLIAGE[kind];
      const tall = kind === 'ginkgo' ? 1.22 : 1;
      const lean = [rnd.range(-0.16, 0.16) * s, rnd.range(-0.16, 0.16) * s];
      const sway = (wx, wy) => clamp((wy - y) / (2.7 * s)) ** 1.5 * 0.9 * s;

      b.add(new THREE.CylinderGeometry(0.075 * s, 0.15 * s, 1.25 * s * tall, 6), {
        at: [x + lean[0] * 0.5, y + 0.58 * s * tall, z + lean[1] * 0.5],
        rot: [lean[1] / (1.25 * s), 0, -lean[0] / (1.25 * s)],
        color: '#7a4f42', top: '#a06a50', sway,
      });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + rnd() * 1.2;
        const from = [x + lean[0] * 0.7, y + 0.8 * s * tall, z + lean[1] * 0.7];
        const to = [x + Math.cos(a) * 0.5 * s, y + 1.35 * s * tall, z + Math.sin(a) * 0.5 * s];
        b.add(shapes.beam(from, to, 0.07 * s), { color: '#8a5a48', sway });
      }

      const cx = x + lean[0];
      const cz = z + lean[1];
      const puffs = [[0, 1.72, 0, 0.8], [0.06, 2.24, 0.02, 0.54]];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU + rnd.range(-0.25, 0.25);
        puffs.push([Math.cos(a) * rnd.range(0.5, 0.66), rnd.range(1.32, 1.56), Math.sin(a) * rnd.range(0.5, 0.66), rnd.range(0.46, 0.6)]);
      }
      puffs.forEach(([px, py, pz, r], i) => {
        const at = [cx + px * s, y + py * s * tall, cz + pz * s];
        b.add(shapes.puff(r * s, seed + i * 2.7, 2, 0.1), {
          at, flat: false, sway,
          color: i === 1 ? tone.mid : tone.low,
          top: i < 2 ? tone.high : tone.mid,
        });
        if (cards) this._leafCards(cards, at, r * s, tone.leaves, rnd, sway, Math.round(15 * s));
      });
      return { x: cx, y: y + 1.6 * s * tall, z: cz, r: 1.0 * s };
    }

    _leafCards(cards, center, radius, colors, rnd, sway, count) {
      for (let i = 0; i < count; i++) {
        const a = rnd() * TAU;
        const h = lerp(-0.35, 1, rnd());
        const k = Math.sqrt(Math.max(0, 1 - h * h));
        const dir = [Math.cos(a) * k, h, Math.sin(a) * k];
        cards.add(this._leafShape, {
          at: [center[0] + dir[0] * radius * 1.03, center[1] + dir[1] * radius * 1.03, center[2] + dir[2] * radius * 1.03],
          rot: [dir[2] * 1.2 + rnd.range(-0.4, 0.4), rnd() * TAU, -dir[0] * 1.2 + rnd.range(-0.4, 0.4)],
          scale: rnd.range(0.12, 0.2), color: rnd.pick(colors), sway,
        });
      }
    }

    /** 盆景式松樹：彎曲主幹 + 一層層壓扁的針葉雲團 */
    pine(b, [x, y, z], s, seed) {
      const rnd = createRandom(seed);
      const tone = FOLIAGE.pine;
      const sway = (wx, wy) => clamp((wy - y) / (2.6 * s)) ** 1.5 * 0.4 * s;
      const bend = rnd.range(0.25, 0.4) * (rnd() < 0.5 ? -1 : 1);
      const joints = [[0, -0.1, 0], [bend, 0.62, 0.05], [bend * 0.35, 1.2, -0.08], [bend * 0.8, 1.85, 0]];
      for (let i = 0; i < 3; i++) {
        const p = joints[i].map((v, k) => v * s + [x, y, z][k]);
        const q = joints[i + 1].map((v, k) => v * s + [x, y, z][k]);
        b.add(shapes.beam(p, q, (0.17 - i * 0.04) * s), { color: '#6d4a44', sway });
      }
      const pads = [[bend * 1.9, 0.82, 0.1, 0.56], [-bend * 1.1, 1.22, -0.1, 0.52], [bend * 1.5, 1.6, -0.12, 0.44], [bend * 0.7, 1.98, 0.02, 0.5]];
      pads.forEach(([px, py, pz, r], i) => {
        b.add(shapes.puff(r * s, seed + i, 2, 0.09), {
          at: [x + px * s, y + py * s, z + pz * s], scale: [1.25, 0.5, 1.05],
          flat: false, color: tone.low, top: i % 2 ? tone.high : '#5ea57a', sway,
        });
      });
    }

    /* ---------------------------------------------------------------- 整島配置 */

    /** 種下主島所有植栽，回傳可掛到島上的 Group */
    plant() {
      const group = new THREE.Group();
      group.name = 'Flora';
      const wood = new TI.GeometryBuilder(5);
      const cards = new TI.GeometryBuilder(6); // 葉片與草葉：不描邊，避免小物件被墨線吃掉

      TREES.forEach(([x, z, s, kind], i) => {
        this.crowns.push(this.maple(wood, [x, Terrain.heightAt(x, z) - 0.04, z], s, kind, 100 + i * 7, cards));
      });
      PINES.forEach(([x, z, s], i) => this.pine(wood, [x, Terrain.heightAt(x, z), z], s, 300 + i * 11));
      this._bushes(wood);
      this._groundCover(cards);

      group.add(
        this.ctx.toon.mesh(wood, { name: 'Trees', rim: true }),
        this.ctx.toon.mesh(cards, { name: 'LeafCards', leaf: true, doubleSide: true, outline: false })
      );
      return group;
    }

    /** 避開建築、道路與水面的隨機落點 */
    _scatter(rnd, count, visit, clearance = 0.2) {
      const { tower, plaza, fuji } = TI.LAYOUT;
      let placed = 0;
      for (let guard = 0; placed < count && guard < count * 20; guard++) {
        const a = rnd() * TAU;
        const d = Math.sqrt(rnd()) * 10.9;
        const x = Math.cos(a) * d;
        const z = Math.sin(a) * d;
        if (Terrain.rimRatio(x, z) > 0.95) continue;
        if (Terrain.waterDistance(x, z) < 0.3 + clearance) continue;
        if (Terrain.pathDistance(x, z) < clearance * 0.5) continue;
        if (Math.hypot(x - tower.x, z - tower.z) < plaza.r + clearance) continue;
        if (Math.hypot(x - fuji.x, z - fuji.z) < fuji.r * 0.92) continue;
        visit(x, z);
        placed++;
      }
    }

    _bushes(b) {
      const rnd = createRandom(515);
      const tones = [['#4f8f49', '#9fd068'], ['#5a9a4c', '#b2d873'], ['#a8324a', '#f0665a'], ['#c8641f', '#ffb24d']];
      this._scatter(rnd, 26, (x, z) => {
        const [low, high] = rnd.pick(tones);
        const r = rnd.range(0.2, 0.34);
        const y = Terrain.heightAt(x, z);
        for (let i = 0; i < 2; i++) {
          b.add(shapes.puff(r * (1 - i * 0.3), x * 3 + i, 1, 0.08), {
            at: [x + i * r * 1.1, y + r * 0.45, z + i * r * 0.4], scale: [1, 0.82, 1], flat: false, color: low, top: high,
          });
        }
      }, 0.5);
    }

    _groundCover(b) {
      const rnd = createRandom(616);
      // 草葉
      this._scatter(rnd, 210, (x, z) => {
        const y = Terrain.heightAt(x, z);
        const tone = rnd.pick(['#7cbb52', '#94cc5c', '#c5c95a']);
        for (let i = 0; i < 3; i++) {
          b.add(new THREE.ConeGeometry(0.035, rnd.range(0.2, 0.34), 3, 1, true), {
            at: [x + rnd.range(-0.09, 0.09), y + 0.1, z + rnd.range(-0.09, 0.09)],
            rot: [rnd.range(-0.35, 0.35), rnd() * TAU, rnd.range(-0.35, 0.35)], color: tone,
          });
        }
      });
      // 地上的落葉：集中在樹下
      const colors = ['#e2373a', '#fb6330', '#ff9a2a', '#ffc845', '#c92c3a'];
      for (const c of this.crowns) {
        const n = Math.round(26 * c.r);
        for (let i = 0; i < n; i++) {
          const a = rnd() * TAU;
          const d = Math.pow(rnd(), 0.7) * 1.9 * c.r;
          const x = c.x + Math.cos(a) * d;
          const z = c.z + Math.sin(a) * d;
          if (!Terrain.isLand(x, z) || Terrain.waterDistance(x, z) < 0.2) continue;
          b.add(this._leafShape, {
            at: [x, Terrain.heightAt(x, z) + 0.05, z], rot: [rnd.range(-0.3, 0.3), rnd() * TAU, rnd.range(-0.3, 0.3)],
            scale: rnd.range(0.11, 0.19), color: rnd.pick(colors),
          });
        }
      }
    }
  }

  TI.Flora = Flora;
})(window.TI);
