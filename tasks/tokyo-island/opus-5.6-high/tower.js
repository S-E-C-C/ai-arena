'use strict';
/* ==========================================================================
 * tower.js — 東京鐵塔
 * 以「高度 → 半寬」的指數曲線產生四支塔腳，再逐層補上橫樑與斜撐，
 * 因此輪廓具有真實鐵塔的內凹弧線，而不是單純的四角錐。
 * ======================================================================== */
class TokyoTower {
  static get HEIGHT() { return 18.2; }

  constructor(materials, glow, lights) {
    this.group = new THREE.Group();
    const kit = new GeometryKit();
    this._buildLattice(kit);
    this._buildFootTown(kit);
    this._buildDecks(kit);
    this._buildAntenna(kit);
    this.group.add(kit.build(
      materials.toon({ lamp: LAMP.TOWER, lampHeight: TokyoTower.HEIGHT }),
      materials.ink()
    ));
    this._addGlow(glow);

    // 塔腳的暖光：照亮草地、參道與鄰近樹木
    lights.add(LAMP.TOWER, 0xff8a3c, 2.1, 17, 0, 4.2, 0);
  }

  static halfWidth(y) {
    return 2.75 * Math.exp(-y / 6.4);
  }

  /** 國際橙與白相間（航空法規配色） */
  static band(y) {
    const white = (y > 4.3 && y < 5.6) || (y > 8 && y < 9.1) || (y > 10.1 && y < 11.1) || (y > 13 && y < 13.7);
    return white
      ? { color: 0xfff3e2, glow: [0xffc27a, 0.62] }
      : { color: 0xf4502a, glow: [0xff6a24, 0.72] };
  }

  _buildLattice(kit) {
    const levels = [0.35, 1.9, 3.2, 4.4, 5.55, 6.6, 7.3, 8.1, 9.1, 10.1, 11.1, 12.0, 13.0, 13.7, 14.3];
    const corner = (y, sx, sz) => {
      const w = TokyoTower.halfWidth(y);
      return [w * sx, y, w * sz];
    };
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];

    for (let i = 0; i < levels.length - 1; i++) {
      const y0 = levels[i], y1 = levels[i + 1];
      const style = TokyoTower.band((y0 + y1) / 2);
      const leg = lerp(0.42, 0.13, Math.pow(i / levels.length, 0.7));
      const brace = leg * 0.38;
      for (let c = 0; c < 4; c++) {
        const [ax, az] = corners[c], [bx, bz] = corners[(c + 1) % 4];
        kit.strut(corner(y0, ax, az), corner(y1 + 0.04, ax, az), leg, style);
        // 橫樑
        kit.strut(corner(y1, ax, az), corner(y1, bx, bz), brace * 1.15, { ...style, outline: false });
        if (i === 0) continue; // 最底層改為拱門
        // X 形斜撐
        kit.strut(corner(y0, ax, az), corner(y1, bx, bz), brace, { ...style, outline: false });
        kit.strut(corner(y0, bx, bz), corner(y1, ax, az), brace, { ...style, outline: false });
        if (i < 5) {
          // 下段塔身寬，補一根中柱讓桁架更密
          const m0 = corner(y0, (ax + bx) / 2, (az + bz) / 2), m1 = corner(y1, (ax + bx) / 2, (az + bz) / 2);
          kit.strut(m0, m1, brace * 0.8, { ...style, outline: false });
        }
      }
    }

    // 底部四面拱門
    const orange = TokyoTower.band(0);
    for (let c = 0; c < 4; c++) {
      const [ax, az] = corners[c], [bx, bz] = corners[(c + 1) % 4];
      let prev = null;
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        const y = 0.75 + Math.sin(t * Math.PI) * 1.75;
        const w = TokyoTower.halfWidth(y);
        const p = [lerp(ax, bx, t) * w, y, lerp(az, bz, t) * w];
        if (prev) kit.strut(prev, p, 0.17, orange);
        prev = p;
      }
      // 混凝土基座
      const w = TokyoTower.halfWidth(0.2);
      kit.box(1.05, 0.7, 1.05, { color: 0xdcd3d6, at: [ax * w, 0.2, az * w] });
      kit.box(0.74, 0.3, 0.74, { color: 0xf0e8e4, at: [ax * w, 0.62, az * w] });
    }

    // 中央電梯井
    kit.box(0.34, 12.6, 0.34, { color: 0xffe9d2, glow: [0xffb45e, 0.5], at: [0, 7.0, 0], outline: false });
  }

  /** 塔腳下的 Foot Town */
  _buildFootTown(kit) {
    kit.box(2.9, 1.0, 2.5, { color: 0xf5e6d3, at: [0, 0.5, 0] });
    kit.box(3.15, 0.14, 2.75, { color: 0xd9563b, at: [0, 1.04, 0] });
    for (const s of [-1, 1]) {
      kit.box(2.6, 0.46, 0.04, { color: 0x5d7fa3, glow: [0xffc766, 1.1], at: [0, 0.52, s * 1.265], outline: false });
      kit.box(0.04, 0.46, 2.2, { color: 0x5d7fa3, glow: [0xffc766, 1.1], at: [s * 1.465, 0.52, 0], outline: false });
      for (let i = -2; i <= 2; i++) {
        kit.box(0.08, 0.5, 0.07, { color: 0xf5e6d3, at: [i * 0.52, 0.52, s * 1.28], outline: false });
      }
    }
  }

  _buildDecks(kit) {
    const oct = Math.PI / 8;
    const ring = (r0, r1, h, y, color, glow, outline = true) =>
      kit.cylinder(r0, r1, h, 8, { color, glow, at: [0, y, 0], rot: [0, oct, 0], outline });

    // 大展望台（雙層）
    ring(1.42, 1.0, 0.3, 6.62, 0xe8472a, [0xff6a24, 0.6]);
    ring(1.5, 1.5, 0.14, 6.84, 0xfff3e2, [0xffc27a, 0.6]);
    ring(1.42, 1.42, 0.36, 7.08, 0x4c6f9c, [0xffd070, 1.25], false);
    ring(1.52, 1.52, 0.14, 7.33, 0xfff3e2, [0xffc27a, 0.6]);
    ring(1.42, 1.42, 0.34, 7.56, 0x4c6f9c, [0xffd070, 1.25], false);
    ring(1.3, 1.54, 0.2, 7.82, 0xfff3e2, [0xffc27a, 0.6]);
    ring(0.7, 0.95, 0.22, 8.02, 0xe8472a, [0xff6a24, 0.6]);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      kit.box(0.05, 0.84, 0.05, { color: 0xfff3e2, at: [Math.cos(a) * 1.4, 7.3, Math.sin(a) * 1.4], outline: false });
    }

    // 特別展望台
    ring(0.7, 0.46, 0.2, 11.98, 0xfff3e2, [0xffc27a, 0.6]);
    ring(0.68, 0.68, 0.28, 12.2, 0x4c6f9c, [0xffd070, 1.35], false);
    ring(0.5, 0.74, 0.18, 12.42, 0xfff3e2, [0xffc27a, 0.6]);
  }

  _buildAntenna(kit) {
    let y = 14.25;
    const parts = [[0.24, 0.35, 0xfff3e2], [0.15, 1.0, 0xf4502a], [0.11, 0.8, 0xfff3e2], [0.08, 0.8, 0xf4502a], [0.055, 0.6, 0xfff3e2]];
    for (const [r, h, color] of parts) {
      kit.cylinder(r * 0.85, r, h, 8, {
        color, at: [0, y + h / 2, 0],
        glow: color === 0xf4502a ? [0xff6a24, 0.7] : [0xffc27a, 0.6],
      });
      y += h;
    }
    kit.sphere(0.13, { color: 0xff3322, glow: [0xff2211, 1.6], at: [0, y + 0.05, 0] });
    this.tipY = y + 0.05;
  }

  _addGlow(glow) {
    const H = TokyoTower.HEIGHT;
    const at = (y) => (y / H) * 0.95;
    glow.add(0, 3.5, 0, 6.2, 0xff6a22, LAMP.TOWER, { delay: at(2), strength: 0.5 });
    glow.add(0, 7.3, 0, 4.6, 0xffa040, LAMP.TOWER, { delay: at(7.3), strength: 0.75 });
    glow.add(0, 12.2, 0, 2.8, 0xffa040, LAMP.TOWER, { delay: at(12.2), strength: 0.75 });
    glow.add(0, this.tipY, 0, 1.5, 0xff3018, LAMP.TOWER, { delay: at(17), strength: 1.3 });
    // 沿塔腳的燈珠（鑽石面紗燈飾）
    for (let y = 1.4; y < 14; y += 1.05) {
      const w = TokyoTower.halfWidth(y) + 0.06;
      for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
        glow.add(w * sx, y, w * sz, 0.42, 0xffd9a0, LAMP.TOWER, { delay: at(y), strength: 0.9 });
      }
    }
  }
}
