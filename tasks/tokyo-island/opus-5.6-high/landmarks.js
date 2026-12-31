'use strict';
/* ==========================================================================
 * landmarks.js — 富士山、五重塔、水上鳥居、千本鳥居、町屋街、太鼓橋、石燈籠
 * 每個景點繼承 Landmark：在 construct(kit, glow, lights) 內描述零件即可，
 * 合併幾何、材質、描邊、燈組綁定都由基底類別處理。
 * ======================================================================== */

class Landmark {
  constructor(materials, glow, lights, { x, z, ry = 0, scale = 1, y = null, lamp, height }) {
    this.group = new THREE.Group();
    this.x = x;
    this.z = z;
    this.y = y === null ? Terrain.height(x, z) : y;
    this.ry = ry;
    this.scale = scale;
    this.lamp = lamp;
    this.glow = glow;
    this.lights = lights;
    const kit = new GeometryKit();
    kit.place(this.x, this.y, this.z, ry, scale, () => this.construct(kit));
    this.group.add(kit.build(
      materials.toon({ lamp, lampHeight: height, side: THREE.DoubleSide }),
      materials.ink()
    ));
  }

  construct() {}

  /** 區域座標 → 島座標，讓光暈與 PointLight 能跟著景點的位置與旋轉 */
  toIsland(x, y, z) {
    const c = Math.cos(this.ry), s = Math.sin(this.ry), k = this.scale;
    return [this.x + (x * c + z * s) * k, this.y + y * k, this.z + (-x * s + z * c) * k];
  }

  halo(x, y, z, size, hex, options) {
    this.glow.add(...this.toIsland(x, y, z), size, hex, this.lamp, options);
  }
}

/**
 * 日式曲面屋頂：四面坡 + 內凹弧線 + 翹起的簷角。
 * hx/hz 為簷口半寬，tx/tz 為屋脊半寬（tz≈0 即成為歇山 / 切妻的長屋脊）。
 */
function curvedRoof(kit, { hx, hz, tx, tz, height, y, lift = 0.22, thick = 0.09, tile, under, underGlow = null }) {
  const SEG = 10, ROWS = 5;
  const topV = [], topI = [], botV = [], botI = [], rimV = [], rimI = [];
  for (let side = 0; side < 4; side++) {
    const odd = side % 2 === 1;
    const [ax, az, bx, bz] = odd ? [hz, hx, tz, tx] : [hx, hz, tx, tz];
    const cos = [1, 0, -1, 0][side], sin = [0, 1, 0, -1][side];
    const point = (u, v) => {
      const along = u * lerp(ax, bx, v), out = lerp(az, bz, v);
      const py = height * Math.pow(v, 1.45) + lift * Math.pow(Math.abs(u), 3) * (1 - v) * (1 - v);
      return [along * cos + out * sin, y + py, -along * sin + out * cos];
    };
    const base = topV.length / 3;
    for (let r = 0; r <= ROWS; r++) {
      for (let i = 0; i <= SEG; i++) {
        const p = point((i / SEG) * 2 - 1, r / ROWS);
        topV.push(...p);
        botV.push(p[0], p[1] - thick, p[2]);
      }
    }
    for (let r = 0; r < ROWS; r++) {
      for (let i = 0; i < SEG; i++) {
        const a = base + r * (SEG + 1) + i, b = a + 1, c = a + SEG + 1, d = c + 1;
        topI.push(a, b, c, b, d, c);
        botI.push(a, c, b, b, c, d);
      }
    }
    const rb = rimV.length / 3;
    for (let i = 0; i <= SEG; i++) {
      const p = point((i / SEG) * 2 - 1, 0);
      rimV.push(p[0], p[1] - thick, p[2], ...p);
    }
    for (let i = 0; i < SEG; i++) {
      const a = rb + i * 2;
      rimI.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
    // 降脊：沿簷角的瓦條，向外微微凸出
    let prev = null;
    for (let r = 0; r <= ROWS; r++) {
      const p = point(1, r / ROWS);
      p[1] += 0.035;
      if (prev) kit.strut(prev, p, 0.085, { color: tile, shade: (c) => c.multiplyScalar(1.25), outline: false });
      prev = p;
    }
  }
  const lines = (c, p) => { c.multiplyScalar(0.88 + 0.24 * smoothstep(0, height, p.y - y)); };
  kit.add(indexedGeometry(topV, topI), { color: tile, shade: lines });
  kit.add(indexedGeometry(botV, botI), { color: under, glow: underGlow, outline: false });
  kit.add(indexedGeometry(rimV, rimI), { color: tile, shade: (c) => c.multiplyScalar(1.35), outline: false });
  if (tx > 0.05) {
    kit.box(tx * 2 + 0.24, 0.15, 0.17, { color: tile, shade: (c) => c.multiplyScalar(1.2), at: [0, y + height + 0.03, 0] });
    for (const s of [-1, 1]) {
      kit.box(0.12, 0.28, 0.2, { color: tile, shade: (c) => c.multiplyScalar(1.3), at: [s * (tx + 0.12), y + height + 0.08, 0] });
    }
  }
}

/** 紙燈籠：扁球 + 上下黑蓋 */
function paperLantern(kit, x, y, z, r, hex = 0xe8402c) {
  kit.add(new THREE.SphereGeometry(r, 10, 7), {
    color: hex, glow: [hex === 0xe8402c ? 0xff5a2a : 0xffd490, 1.25],
    at: [x, y, z], scale: [1, 1.2, 1],
  });
  for (const s of [-1, 1]) {
    kit.cylinder(r * 0.5, r * 0.5, r * 0.26, 8, { color: 0x3a2836, at: [x, y + s * r * 1.18, z], outline: false });
  }
}

/** 明神鳥居：笠木兩端上翹、柱身內傾、中央掛額束 */
function toriiGate(kit, { braced = false } = {}) {
  const red = { color: 0xec4a30, glow: [0xff4a22, 0.5] };
  const black = { color: 0x3b2a3c };
  for (const s of [-1, 1]) {
    const foot = [s * 1.42, 0, 0], head = [s * 1.24, 3.0, 0];
    kit.strut(foot, head, 0.3, red);
    kit.cylinder(0.25, 0.29, 0.42, 10, { ...black, at: [s * 1.41, 0.2, 0] });
    if (braced) {
      // 嚴島神社式的前後袖柱
      for (const f of [-1, 1]) {
        kit.strut([s * 1.42, 0, f * 0.85], [s * 1.38, 1.75, f * 0.72], 0.17, red);
        kit.cylinder(0.14, 0.17, 0.3, 8, { ...black, at: [s * 1.42, 0.14, f * 0.85] });
      }
      kit.box(0.12, 0.13, 1.9, { ...red, at: [s * 1.36, 1.38, 0] });
    }
  }
  kit.box(3.5, 0.2, 0.22, { ...red, at: [0, 2.28, 0] }); // 貫
  kit.box(0.42, 0.56, 0.13, { color: 0x3b2a3c, at: [0, 2.62, 0.02] }); // 額束
  kit.box(0.28, 0.42, 0.05, { color: 0xffd76a, glow: [0xffc24a, 1.0], at: [0, 2.62, 0.1], outline: false });
  // 島木 + 笠木：沿拋物線分段，端點上翹
  const curve = (x) => 0.36 * Math.pow(Math.abs(x) / 2.3, 2.4);
  const N = 10;
  for (let i = 0; i < N; i++) {
    const x0 = lerp(-2.05, 2.05, i / N), x1 = lerp(-2.05, 2.05, (i + 1) / N);
    kit.strut([x0, 3.05 + curve(x0), 0], [x1, 3.05 + curve(x1), 0], 0.27, red);
    const k0 = x0 * 1.13, k1 = x1 * 1.13;
    kit.strut([k0, 3.29 + curve(k0), 0], [k1, 3.29 + curve(k1), 0], 0.25, black);
  }
}

/* ------------------------------------------------------------------ 富士山 */
class MountFuji extends Landmark {
  construct(kit) {
    const R = 5.0, H = 7.6, SEG = 64;
    const surface = (s, a) => {
      // s: 0 山腳 → 1 火口；y 以次方上升 → 山腳平緩、山頂陡峭的經典輪廓
      const gully = 1 + (noise2(Math.cos(a) * 3.4 + 6, Math.sin(a) * 3.4 + 2) - 0.5) * 0.16 * (1 - s * 0.4)
                      + (s < 0.05 ? 0.02 : 0);
      const r = lerp(R, 0.62, s) * gully;
      return [Math.cos(a) * r, H * Math.pow(s, 1.55) - 0.12, Math.sin(a) * r];
    };
    // 雪線：兩組鋸齒疊加，像浮世繪裡的雪冠
    const tri = (v) => Math.abs(((v % 1) + 1) % 1 - 0.5) * 2;
    const snowline = (i) => 0.6 + 0.1 * tri((i / SEG) * 8) + 0.055 * tri((i / SEG) * 16 + 0.3);

    const shell = (rows, from, to, inflate) => {
      const v = [], idx = [];
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i < SEG; i++) {
          const a = (i / SEG) * TAU;
          const [x, y, z] = surface(lerp(from(i), to(i), j / rows), a);
          v.push(x * (1 + inflate), y + inflate * 0.6, z * (1 + inflate));
        }
      }
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < SEG; i++) {
          const n = (i + 1) % SEG;
          const a = j * SEG + i, b = j * SEG + n, c = a + SEG, d = b + SEG;
          idx.push(a, c, b, b, c, d);
        }
      }
      return indexedGeometry(v, idx);
    };

    const forest = linearColor(0x5f9f62), slate = linearColor(0x5b86c4), indigo = linearColor(0x4866ae);
    kit.add(shell(16, () => 0, () => 0.86, 0), {
      shade: (c, p) => {
        const k = p.y / H + (noise2(p.x * 1.4, p.z * 1.4) - 0.5) * 0.05;
        c.copy(forest).lerp(slate, smoothstep(0.08, 0.2, k)).lerp(indigo, smoothstep(0.24, 0.44, k));
      },
    });
    const snow = linearColor(0xfbfcff), ice = linearColor(0xcfe0fb);
    kit.add(shell(7, snowline, () => 1, 0.035), {
      glow: [0x8fa8ff, 0.1],
      shade: (c, p) => c.copy(ice).lerp(snow, smoothstep(0.42, 0.6, p.y / H)),
    });
    // 火口
    kit.cylinder(0.6, 0.3, 0.5, 16, { color: 0x3d5590, at: [0, H - 0.36, 0] });

    // 登山道燈火：之字形向上的提燈隊伍
    const N = 26;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const s = lerp(0.1, 0.93, t);
      const swing = Math.asin(Math.sin(t * Math.PI * 5)) * 0.42;
      const [x, y, z] = surface(s, 0.86 + swing * (1 - t * 0.35));
      const k = 1.03 + 0.05 * s;
      kit.box(0.09, 0.09, 0.09, { color: 0xb98d6a, glow: [0xffcf7a, 1.4], at: [x * k, y + 0.1, z * k], outline: false });
      this.halo(x * k, y + 0.12, z * k, 0.5, 0xffb65a, { delay: t * 0.9 });
    }
    this.lights.add(this.lamp, 0xff9d55, 0.9, 9, ...this.toIsland(4.4, 1.6, 4.4));
  }
}

/* ------------------------------------------------------------------ 五重塔 */
class Pagoda extends Landmark {
  construct(kit) {
    kit.box(4.5, 0.36, 4.5, { color: 0xcabdc0, at: [0, 0.08, 0] });
    kit.box(3.9, 0.3, 3.9, { color: 0xe6dad4, at: [0, 0.38, 0] });
    for (let i = 0; i < 3; i++) {
      kit.box(1.1, 0.16, 0.3, { color: 0xe6dad4, at: [0, 0.42 - i * 0.15, 2.05 + i * 0.26] });
    }
    let y = 0.52;
    for (let i = 0; i < 5; i++) {
      const w = 1.32 - i * 0.14; // 逐層內縮
      const h = i === 0 ? 0.98 : 0.68;
      const red = { color: 0xd8432f, glow: [0xff5a2c, 0.22] };
      kit.box(w * 2, h, w * 2, { color: 0xfff1dc, glow: [0xffb060, 0.16], at: [0, y + h / 2, 0], outline: false });
      for (let side = 0; side < 4; side++) {
        const c = [1, 0, -1, 0][side], s = [0, 1, 0, -1][side];
        const at = (u, v, out) => [u * c + out * s, v, -u * s + out * c];
        const dims = (a, b, d) => (side % 2 ? [d, b, a] : [a, b, d]);
        const panel = (u, v, out, a, b, d, o) => {
          const [bw, bh, bd] = dims(a, b, d);
          kit.box(bw, bh, bd, { ...o, at: at(u, v, out) });
        };
        for (const u of [-1, -0.34, 0.34, 1]) panel(u * w, y + h / 2, w, 0.13, h, 0.13, { ...red, outline: false });
        panel(0, y + h * 0.5, w + 0.02, w * 0.52, h * 0.74, 0.05, { color: 0x7c3c34, glow: [0xffc35c, 1.15], outline: false });
        for (const u of [-0.67, 0.67]) {
          panel(u * w, y + h * 0.55, w + 0.01, w * 0.36, h * 0.44, 0.05, { color: 0x4d7f6c, glow: [0xffb648, 0.95], outline: false });
        }
        panel(0, y + h - 0.04, w + 0.05, w * 2 + 0.25, 0.12, 0.12, { ...red, outline: false });
        if (i > 0) panel(0, y + 0.13, w + 0.2, w * 2 + 0.5, 0.08, 0.06, { ...red, outline: false }); // 高欄
      }
      y += h;
      const eave = w + 0.98 - i * 0.05;
      curvedRoof(kit, {
        hx: eave, hz: eave, tx: w * 0.72, tz: w * 0.72, height: 0.5, y: y - 0.05, lift: 0.26,
        tile: 0x3f5f7d, under: 0xb5523c, underGlow: [0xff8a3a, 0.55],
      });
      for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
        kit.sphere(0.07, { color: 0xf0c04e, glow: [0xffcf70, 1], at: [sx * eave * 0.97, y + 0.02, sz * eave * 0.97], outline: false });
      }
      this.halo(0, y - 0.3, 0, 2.3 - i * 0.18, 0xff8a3a, { delay: y / 9, strength: 0.42 });
      y += 0.4;
    }
    // 相輪
    const gold = { color: 0xf0bd48, glow: [0xffc65a, 0.5] };
    kit.cylinder(0.16, 0.3, 0.2, 8, { ...gold, at: [0, y + 0.14, 0] });
    kit.cylinder(0.035, 0.05, 1.9, 6, { ...gold, at: [0, y + 1.1, 0] });
    for (let i = 0; i < 7; i++) {
      kit.cylinder(0.2 - i * 0.017, 0.2 - i * 0.017, 0.06, 10, { ...gold, at: [0, y + 0.45 + i * 0.17, 0], outline: false });
    }
    kit.sphere(0.11, { ...gold, at: [0, y + 2.05, 0] });
    this.lights.add(this.lamp, 0xffa04a, 1.5, 11, ...this.toIsland(0, 2.2, 3.4));
  }
}

/* -------------------------------------------------------------- 水上大鳥居 */
class GreatTorii extends Landmark {
  construct(kit) {
    toriiGate(kit, { braced: true });
    for (const s of [-1, 1]) this.halo(s * 1.4, 0.5, 0, 1.7, 0xff5a26, { strength: 0.5 });
    this.halo(0, 2.6, 0.2, 3.0, 0xff5226, { delay: 0.7, strength: 0.5 });
    this.lights.add(this.lamp, 0xff6a38, 1.5, 9, ...this.toIsland(0, 1.4, 1.8));
  }
}

/* ---------------------------------------------------------------- 千本鳥居 */
class ToriiTunnel extends Landmark {
  construct(kit) {
    // 沿弧線排列的小鳥居，通往盡頭的小祠
    const N = 8;
    for (let i = 0; i < N; i++) {
      const a = lerp(-0.62, 0.62, i / (N - 1));
      const x = Math.cos(a) * 5.2 - 5.2, z = Math.sin(a) * 5.2;
      const gy = Terrain.height(this.x + x, this.z + z) - this.y;
      kit.place(x, gy, z, -a, 0.43, () => toriiGate(kit));
      kit.box(0.7, 0.07, 0.5, { color: 0xe2d6c6, at: [x, gy + 0.03, z], rot: [0, -a, 0], outline: false });
      if (i % 2 === 0) this.halo(x, gy + 1.2, z, 1.3, 0xff5a2a, { delay: (i / N) * 0.9, strength: 0.6 });
    }
  }
}

/* ------------------------------------------------------------------ 町屋街 */
class Village extends Landmark {
  construct(kit) {
    const local = (x, z) => [x - this.x, Terrain.height(x, z) - this.y, z - this.z];
    const house = (x, z, ry, spec) => {
      const [lx, ly, lz] = local(x, z);
      kit.place(lx, ly, lz, ry, 1, () => this._house(kit, spec));
      const c = Math.cos(ry), s = Math.sin(ry);
      const front = spec.d / 2 + 0.5;
      this.halo(lx + front * s, ly + 0.9, lz + front * c, 2.1, 0xffa648, { delay: spec.delay, strength: 0.5 });
      for (const u of [-1, 1]) {
        const px = u * (spec.w / 2 - 0.12), pz = spec.d / 2 + 0.34;
        this.halo(lx + px * c + pz * s, ly + 1.12, lz - px * s + pz * c, 0.7, 0xff6a34, { delay: spec.delay });
      }
    };
    house(-9.5, 3.4, 0.95, { w: 2.5, d: 1.9, floors: 2, wall: 0xf6e3c6, tile: 0x4a5f86, noren: 0x2f5fa8, delay: 0.0 });
    house(-7.0, 7.4, 0.62, { w: 2.4, d: 1.9, floors: 1, wall: 0xd9a06f, tile: 0x5a4a6e, noren: 0xd8402f, delay: 0.35 });
    house(-11.7, 0.1, 1.25, { w: 1.8, d: 1.6, floors: 1, wall: 0xfaf0dc, tile: 0x3f7a78, noren: 0x3f8f6a, delay: 0.7 });
    this._ramenStall(kit, ...local(-3.7, 10.3));

    // 橫跨街道的燈籠串：拋物線垂墜
    const spans = [[[-9.0, 6.0], [-5.0, 9.3]], [[-10.9, 2.2], [-9.0, 6.0]]];
    const poles = new Set();
    for (const [p, q] of spans) {
      for (const [px, pz] of [p, q]) {
        const key = `${px},${pz}`;
        if (poles.has(key)) continue;
        poles.add(key);
        const [x, y, z] = local(px, pz);
        kit.cylinder(0.05, 0.07, 2.5, 6, { color: 0x7a4a3c, at: [x, y + 1.2, z] });
      }
      const a = local(...p), b = local(...q);
      let prev = null;
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        const pt = [lerp(a[0], b[0], t), lerp(a[1], b[1], t) + 2.4 - Math.sin(t * Math.PI) * 0.5, lerp(a[2], b[2], t)];
        if (prev) kit.strut(prev, pt, 0.025, { color: 0x3a2836, outline: false });
        if (i % 2 === 1) {
          const white = i % 4 === 1;
          paperLantern(kit, pt[0], pt[1] - 0.24, pt[2], 0.16, white ? 0xfff0d0 : 0xe8402c);
          this.halo(pt[0], pt[1] - 0.24, pt[2], 0.95, white ? 0xffc070 : 0xff5a2a, { delay: t * 0.8 });
        }
        prev = pt;
      }
    }
    this.lights.add(this.lamp, 0xffaa55, 1.9, 11, -7.4, this.y + 2.6, 5.4);
  }

  _house(kit, { w, d, floors, wall, tile, noren }) {
    const wood = 0x8a5642;
    kit.box(w + 0.2, 0.24, d + 0.2, { color: 0xbcaeb4, at: [0, 0.05, 0] });
    let y = 0.15;
    for (let f = 0; f < floors; f++) {
      const fw = w - f * 0.35, fd = d - f * 0.3, h = 1.12 - f * 0.22;
      kit.box(fw, h, fd, { color: wall, glow: [0xff9a4a, 0.1], at: [0, y + h / 2, 0] });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        kit.box(0.12, h, 0.12, { color: wood, at: [sx * fw / 2, y + h / 2, sz * fd / 2], outline: false });
      }
      const front = fd / 2 + 0.02;
      const windowAt = (x, ww, wh, z, ry = 0) => {
        kit.place(x, y + h * 0.52, z, ry, 1, () => {
          kit.box(ww, wh, 0.05, { color: 0xf3dcae, glow: [0xffc45e, 1.2], outline: false });
          for (let k = -2; k <= 2; k++) kit.box(0.035, wh, 0.05, { color: wood, at: [(k / 4) * ww, 0, 0.03], outline: false });
          kit.box(ww + 0.08, 0.05, 0.08, { color: wood, at: [0, wh / 2, 0.02], outline: false });
          kit.box(ww + 0.08, 0.05, 0.08, { color: wood, at: [0, -wh / 2, 0.02], outline: false });
        });
      };
      if (f === 0) {
        kit.box(0.62, 0.86, 0.06, { color: 0x5a3834, glow: [0xffb04e, 0.9], at: [0, y + 0.43, front], outline: false });
        // 暖簾
        for (let k = -1; k <= 1; k++) {
          kit.box(0.23, 0.36, 0.03, { color: noren, glow: [noren, 0.25], at: [k * 0.25, y + 0.8, front + 0.09], rot: [-0.12, 0, 0], outline: false });
        }
        windowAt(-w * 0.32, w * 0.24, 0.5, front);
        windowAt(w * 0.32, w * 0.24, 0.5, front);
      } else {
        windowAt(0, fw * 0.66, 0.42, front);
      }
      windowAt(-fw / 2 - 0.02, fd * 0.42, 0.42, 0, -Math.PI / 2);
      windowAt(fw / 2 + 0.02, fd * 0.42, 0.42, 0, Math.PI / 2);
      windowAt(0, fw * 0.4, 0.42, -front, Math.PI);
      y += h;
      const last = f === floors - 1;
      curvedRoof(kit, {
        hx: fw / 2 + 0.42, hz: fd / 2 + 0.42,
        tx: last ? fw / 2 - 0.12 : fw / 2 - 0.05, tz: last ? 0.03 : fd / 2 - 0.1,
        height: last ? 0.78 : 0.28, y: y - 0.04, lift: 0.1, tile, under: 0x9a6248, underGlow: [0xff9a48, 0.4],
      });
      y += last ? 0 : 0.18;
    }
    for (const s of [-1, 1]) paperLantern(kit, s * (w / 2 - 0.12), 0.98, d / 2 + 0.34, 0.13);
  }

  /** 拉麵屋台 */
  _ramenStall(kit, x, y, z) {
    kit.place(x, y, z, 0.35, 1, () => {
      const wood = 0xa8663f;
      kit.box(1.7, 0.62, 0.8, { color: wood, at: [0, 0.5, 0] });
      kit.box(1.9, 0.08, 1.1, { color: 0xe3b27a, at: [0, 0.84, 0.05] });
      for (const s of [-1, 1]) {
        kit.add(new THREE.CylinderGeometry(0.28, 0.28, 0.09, 12), { color: 0x4a2f34, at: [s * 0.92, 0.3, 0], rot: [0, 0, Math.PI / 2] });
        for (const f of [-1, 1]) kit.box(0.08, 1.3, 0.08, { color: wood, at: [s * 0.8, 1.45, f * 0.38], outline: false });
      }
      // 紅白條紋棚
      for (let k = 0; k < 6; k++) {
        const color = k % 2 ? 0xfff3e2 : 0xe5452f;
        kit.box(0.36, 0.07, 1.5, { color, glow: [color, 0.3], at: [-0.9 + k * 0.36, 2.12, 0.08], rot: [0.1, 0, 0] });
        kit.box(0.34, 0.3, 0.03, { color: k % 2 ? 0xe5452f : 0xfff3e2, glow: [0xffa060, 0.5], at: [-0.9 + k * 0.36, 1.86, 0.78], outline: false });
      }
      // 湯碗
      for (const u of [-0.5, 0, 0.5]) {
        kit.cylinder(0.13, 0.08, 0.1, 10, { color: 0xfdf6ea, at: [u, 0.93, 0.28], outline: false });
        kit.cylinder(0.11, 0.11, 0.02, 10, { color: 0xf2a53c, at: [u, 0.98, 0.28], outline: false });
      }
      for (const u of [-0.5, 0, 0.5]) kit.cylinder(0.14, 0.14, 0.36, 8, { color: 0xc8553a, at: [u, 0.18, 1.0] });
      paperLantern(kit, 1.12, 1.62, 0.7, 0.2);
      paperLantern(kit, -1.12, 1.62, 0.7, 0.2);
      kit.box(1.5, 0.8, 0.03, { color: 0x6b3e34, glow: [0xffb050, 0.8], at: [0, 1.4, -0.4], outline: false });
    });
    this.halo(x + 0.3, y + 1.4, z + 0.5, 2.4, 0xff9a40, { delay: 0.5, strength: 0.65 });
  }
}

/* ------------------------------------------------- 太鼓橋 + 參道石燈籠 */
class GardenDetails extends Landmark {
  construct(kit) {
    const o = WaterSystem.outletFrame();
    const mid = lerp(Terrain.pond.r + 0.2, o.distance, 0.52);
    const bx = Terrain.pond.x + o.dx * mid - this.x, bz = Terrain.pond.z + o.dz * mid - this.z;
    kit.place(bx, -0.2 - this.y, bz, Math.atan2(o.dx, o.dz), 1, () => this._bridge(kit));

    const spots = [];
    for (const t of [0.04, 0.3, 0.56, 0.82]) {
      const p = Island.pathPoint(t);
      spots.push([p.x - 1.0, p.z], [p.x + 1.0, p.z]);
    }
    spots.push([5.2, -3.0], [9.8, -2.6], [1.8, 6.2], [-3.4, -8.8], [2.6, -9.4]);
    spots.forEach(([x, z], i) => {
      const y = Terrain.height(x, z) - this.y;
      kit.place(x - this.x, y, z - this.z, 0, 1, () => this._stoneLantern(kit));
      this.halo(x - this.x, y + 0.86, z - this.z, 1.25, 0xffb050, { delay: (i / spots.length) * 0.9, strength: 0.85 });
    });
  }

  _stoneLantern(kit) {
    const stone = { color: 0xcbbfc4 };
    kit.cylinder(0.24, 0.3, 0.14, 6, { ...stone, at: [0, 0.07, 0] });
    kit.cylinder(0.09, 0.13, 0.5, 6, { ...stone, at: [0, 0.38, 0] });
    kit.cylinder(0.25, 0.14, 0.12, 6, { ...stone, at: [0, 0.68, 0] });
    kit.box(0.25, 0.24, 0.25, { color: 0xf0dcae, glow: [0xffc45c, 1.4], at: [0, 0.86, 0], outline: false });
    kit.cylinder(0.08, 0.36, 0.2, 6, { ...stone, at: [0, 1.07, 0] });
    kit.sphere(0.07, { ...stone, at: [0, 1.2, 0] });
  }

  /** 朱紅太鼓橋：橋面、欄杆皆沿同一條弧線取樣 */
  _bridge(kit) {
    const red = { color: 0xe4472e, glow: [0xff5a2a, 0.35] };
    const L = 2.1, N = 12;
    const arc = (x) => 0.82 * Math.cos((x / L) * Math.PI * 0.5);
    const xs = Array.from({ length: N + 1 }, (_, i) => lerp(-L, L, i / N));
    for (let i = 0; i < N; i++) {
      const x0 = xs[i], x1 = xs[i + 1], xm = (x0 + x1) / 2;
      const slope = Math.atan2(arc(x1) - arc(x0), x1 - x0);
      kit.box((x1 - x0) * 1.12, 0.1, 1.05, { color: i % 2 ? 0xc98a5c : 0xd99c6b, at: [xm, arc(xm), 0], rot: [0, 0, slope], outline: false });
      for (const s of [-0.54, 0.54]) {
        kit.strut([x0, arc(x0) - 0.04, s], [x1, arc(x1) - 0.04, s], 0.16, red);
        kit.strut([x0, arc(x0) + 0.52, s], [x1, arc(x1) + 0.52, s], 0.09, red);
        kit.strut([x0, arc(x0) + 0.28, s], [x1, arc(x1) + 0.28, s], 0.05, { ...red, outline: false });
      }
    }
    for (let i = 0; i <= N; i += 3) {
      for (const s of [-0.54, 0.54]) {
        const y = arc(xs[i]);
        kit.box(0.12, 0.76, 0.12, { ...red, at: [xs[i], y + 0.3, s] });
        kit.sphere(0.09, { color: 0xf0c04e, glow: [0xffcf70, 0.8], at: [xs[i], y + 0.74, s], outline: false });
      }
    }
  }
}

/* --------------------------------------------------------------------------
 * LampLights — 場景 PointLight 管理
 * 重要：熄燈時只把 intensity 設為 0，絕不切換 visible。
 * three.js 的 shader 以「光源數量」編譯，切換 visible 會在每次黃昏觸發整批重新編譯而卡頓。
 * ------------------------------------------------------------------------ */
class LampLights {
  constructor(shared) {
    this.shared = shared;
    this.group = new THREE.Group();
    this.items = [];
  }

  add(lamp, hex, intensity, distance, x, y, z) {
    const light = new THREE.PointLight(linearColor(hex), 0, distance, 1.4);
    light.position.set(x, y, z);
    this.group.add(light);
    this.items.push({ light, lamp, intensity });
  }

  update(time) {
    this.items.forEach((it, i) => {
      const flicker = 1 + 0.035 * Math.sin(time * 9 + i * 2.1) * Math.sin(time * 5.3 + i);
      it.light.intensity = it.intensity * this.shared.lamps[it.lamp].value * flicker;
    });
  }
}

/** 建立所有景點 */
function createLandmarks(materials, glow, lights) {
  const o = WaterSystem.outletFrame();
  const toriiFacing = Math.atan2(o.dx, o.dz);
  return [
    new MountFuji(materials, glow, lights, { x: -7.6, z: -5.6, y: -0.1, lamp: LAMP.GARDEN, height: 7.6 }),
    new Pagoda(materials, glow, lights, { x: 7.9, z: -5.6, ry: -0.35, scale: 1.02, lamp: LAMP.PAGODA, height: 9 }),
    new GreatTorii(materials, glow, lights, {
      x: Terrain.pond.x - 0.1, z: Terrain.pond.z - 0.3, y: -0.78, ry: toriiFacing, scale: 1.15, lamp: LAMP.TORII, height: 4,
    }),
    new ToriiTunnel(materials, glow, lights, { x: 11.2, z: 0.8, lamp: LAMP.TORII, height: 2 }),
    new Village(materials, glow, lights, { x: -8.2, z: 5.2, lamp: LAMP.VILLAGE, height: 3.2 }),
    new GardenDetails(materials, glow, lights, { x: 0, z: 0, y: 0, lamp: LAMP.GARDEN, height: 1.8 }),
  ];
}
