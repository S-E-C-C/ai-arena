'use strict';
/* ==========================================================================
 * rig.js — 動物骨架工具
 *   漸細肢體（腿、尾巴、象鼻）、平滑封閉輪廓（軀幹）、二骨 IK、步態取樣
 *
 * 所有函式都只「接續目前路徑」，不做 fill / stroke，方便合併繪製。
 * 內部使用固定的 TypedArray 暫存區，每幀不配置新陣列。
 * ========================================================================== */
(() => {
  const { lerp, smooth, TAU } = SV;

  const N = 40;
  const LX = new Float32Array(N);
  const LY = new Float32Array(N);
  const RX = new Float32Array(N);
  const RY = new Float32Array(N);

  /** Catmull-Rom → Bézier：從第 from 點走到第 to 點（可反向），曲線必通過每個點 */
  function curveThrough(ctx, xs, ys, from, to) {
    const step = to > from ? 1 : -1;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    for (let i = from; i !== to; i += step) {
      const p0 = Math.min(hi, Math.max(lo, i - step));
      const p2 = i + step;
      const p3 = Math.min(hi, Math.max(lo, i + 2 * step));
      ctx.bezierCurveTo(
        xs[i] + (xs[p2] - xs[p0]) / 6, ys[i] + (ys[p2] - ys[p0]) / 6,
        xs[p2] - (xs[p3] - xs[i]) / 6, ys[p2] - (ys[p3] - ys[i]) / 6,
        xs[p2], ys[p2],
      );
    }
  }

  /**
   * 沿著骨架 (xs, ys) 產生「變寬筆劃」輪廓，rs 為各節點半徑。
   * 作法：在每個節點沿法線左右各推出 r，兩側各連成平滑曲線，兩端補半圓。
   */
  function limb(ctx, xs, ys, rs, n) {
    for (let i = 0; i < n; i++) {
      const a = i > 0 ? i - 1 : 0;
      const b = i < n - 1 ? i + 1 : n - 1;
      let tx = xs[b] - xs[a];
      let ty = ys[b] - ys[a];
      const len = Math.hypot(tx, ty) || 1;
      tx /= len;
      ty /= len;
      LX[i] = xs[i] - ty * rs[i];
      LY[i] = ys[i] + tx * rs[i];
      RX[i] = xs[i] + ty * rs[i];
      RY[i] = ys[i] - tx * rs[i];
    }
    const e = n - 1;
    ctx.moveTo(LX[0], LY[0]);
    curveThrough(ctx, LX, LY, 0, e);
    const a1 = Math.atan2(LY[e] - ys[e], LX[e] - xs[e]);
    ctx.arc(xs[e], ys[e], rs[e], a1, a1 - Math.PI, true);
    curveThrough(ctx, RX, RY, e, 0);
    const a0 = Math.atan2(RY[0] - ys[0], RX[0] - xs[0]);
    ctx.arc(xs[0], ys[0], rs[0], a0, a0 - Math.PI, true);
    ctx.closePath();
  }

  /** 平滑封閉輪廓（軀幹、鬃毛、岩石、水塘…） */
  function blob(ctx, xs, ys, n) {
    ctx.moveTo(xs[0], ys[0]);
    for (let i = 0; i < n; i++) {
      const p0 = (i + n - 1) % n;
      const p2 = (i + 1) % n;
      const p3 = (i + 2) % n;
      ctx.bezierCurveTo(
        xs[i] + (xs[p2] - xs[p0]) / 6, ys[i] + (ys[p2] - ys[p0]) / 6,
        xs[p2] - (xs[p3] - xs[i]) / 6, ys[p2] - (ys[p3] - ys[i]) / 6,
        xs[p2], ys[p2],
      );
    }
    ctx.closePath();
  }

  /**
   * 二骨 IK：已知根部 a 與末端 b，求中間關節。
   * bend = +1 關節朝前（後腿膝蓋）、-1 朝後（前腿手肘）。
   *
   * 末端太遠時會把它拉回可及範圍，避免腿被拉長。這個限制是「漸漸收緊」的（soft IK）：
   * 腿越接近打直，關節對距離越敏感，若到極限才硬生生截斷，膝蓋會在一幀內彈出去。
   */
  function ik(ax, ay, bx, by, l1, l2, bend, out) {
    let dx = bx - ax;
    let dy = by - ay;
    let d = Math.hypot(dx, dy) || 0.001;
    const soft = (l1 + l2) * 0.06;
    const near = (l1 + l2) * 0.998 - soft; // 從這裡開始收緊
    const min = Math.abs(l1 - l2) + 0.5;
    let to = d;
    if (d > near) to = near + soft * (1 - Math.exp((near - d) / soft));
    else if (d < min) to = min;
    if (to !== d) {
      const k = to / d;
      dx *= k;
      dy *= k;
      d = to;
      bx = ax + dx;
      by = ay + dy;
    }
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const off = Math.sqrt(Math.max(0, l1 * l1 - along * along)) * bend;
    out.jx = ax + (dx * along + dy * off) / d;
    out.jy = ay + (dy * along - dx * off) / d;
    out.ex = bx;
    out.ey = by;
    return out;
  }

  /**
   * 步態取樣：回傳腳掌相對於站立點的位移。
   *   phase < duty  → 支撐期：腳踩地，等速往後移
   *   phase ≥ duty  → 擺盪期：抬腳往前跨
   * 支撐期移動距離 = stride，呼叫端以「步頻 = 速度 × duty / stride」推進相位，
   * 腳掌向後的速度便剛好抵銷身體前進的速度，因此腳不會在地上打滑。
   */
  function gait(phase, duty, stride, lift, out) {
    if (phase < duty) {
      const k = phase / duty;
      out.x = stride * (0.5 - k);
      out.y = 0;
      out.k = k;
      out.down = true;
    } else {
      const k = (phase - duty) / (1 - duty);
      out.x = stride * (smooth(0, 1, k) - 0.5);
      out.y = -lift * Math.sin(Math.PI * k);
      out.k = k;
      out.down = false;
    }
    return out;
  }

  /**
   * Torso — 可隨骨盆與肩膀變形的軀幹輪廓
   * 建構時把靜止姿勢的輪廓點換算成「沿脊椎 u、垂直脊椎 v」座標；繪製時再依
   * 當下的骨盆 / 肩膀位置還原，因此趴下、伸展、爬樹都能共用同一份輪廓。
   */
  class Torso {
    constructor(hip, sho, points) {
      const dx = sho[0] - hip[0];
      const dy = sho[1] - hip[1];
      this.len = Math.hypot(dx, dy);
      const ux = dx / this.len;
      const uy = dy / this.len;
      this.n = points.length;
      this.u = new Float32Array(this.n);
      this.v = new Float32Array(this.n);
      this.xs = new Float32Array(this.n);
      this.ys = new Float32Array(this.n);
      points.forEach(([x, y], i) => {
        const px = x - hip[0];
        const py = y - hip[1];
        this.u[i] = (px * ux + py * uy) / this.len;
        this.v[i] = px * uy - py * ux; // 脊椎上方為正
      });
    }
    /** arch：弓背量（正值往上拱）；squash：腹背厚度倍率（呼吸、趴下時使用） */
    pose(hx, hy, sx, sy, arch = 0, squash = 1) {
      const dx = sx - hx;
      const dy = sy - hy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      for (let i = 0; i < this.n; i++) {
        const u = this.u[i];
        const mid = u > 0 && u < 1 ? 4 * u * (1 - u) : 0;
        const v = this.v[i] * squash + arch * mid;
        this.xs[i] = hx + ux * u * len + uy * v;
        this.ys[i] = hy + uy * u * len - ux * v;
      }
    }
    /**
     * 刻意反向走訪，使繞行方向與 limb() 相同（皆為逆時針）：
     * 這樣把軀幹、頸、腿放進同一條路徑時，nonzero 規則會得到「聯集」而不是挖洞。
     */
    path(ctx) {
      const { xs, ys, n } = this;
      ctx.moveTo(xs[0], ys[0]);
      for (let i = n; i > 0; i--) {
        const a = i % n;
        const b = i - 1;
        const p = (i + 1) % n;
        const q = (i + n - 2) % n;
        ctx.bezierCurveTo(
          xs[a] + (xs[b] - xs[p]) / 6, ys[a] + (ys[b] - ys[p]) / 6,
          xs[b] - (xs[q] - xs[a]) / 6, ys[b] - (ys[q] - ys[a]) / 6,
          xs[b], ys[b],
        );
      }
      ctx.closePath();
    }
  }

  /** 尾巴 / 象鼻用的關節鏈：由各節角度往外累加座標 */
  class Chain {
    constructor(n, len, r0, r1) {
      this.n = n;
      this.seg = len / (n - 1);
      this.xs = new Float32Array(n);
      this.ys = new Float32Array(n);
      this.rs = new Float32Array(n);
      this.ang = new Float32Array(n);
      for (let i = 0; i < n; i++) this.rs[i] = lerp(r0, r1, i / (n - 1));
    }
    /**
     * @param {number} floor 地面比本地原點低多少（站在地上時為 0）
     * @param {number} tilt  身體的旋轉角；低於地面的節點一律沿鉛直方向推回地面上
     */
    solve(x, y, floor = Infinity, tilt = 0) {
      const { xs, ys, rs, ang, seg } = this;
      const sin = Math.sin(tilt);
      const cos = Math.cos(tilt);
      xs[0] = x;
      ys[0] = y;
      for (let i = 1; i < this.n; i++) {
        const px = xs[i - 1] + Math.cos(ang[i - 1]) * seg;
        const py = ys[i - 1] + Math.sin(ang[i - 1]) * seg;
        const below = Math.max(0, px * sin + py * cos + rs[i] - floor);
        xs[i] = px - sin * below;
        ys[i] = py - cos * below;
      }
    }
    path(ctx) {
      limb(ctx, this.xs, this.ys, this.rs, this.n);
    }
  }

  /** 沿路徑「受光側」描一道內緣光：先裁切到路徑內，再把描邊往光源反方向平移 */
  function innerRim(ctx, trace, dx, dy, width, color) {
    ctx.save();
    ctx.beginPath();
    trace(ctx);
    ctx.clip();
    ctx.translate(dx, dy);
    ctx.beginPath();
    trace(ctx);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }

  const dot = (ctx, x, y, r) => {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, TAU);
  };

  SV.rig = { curveThrough, limb, blob, ik, gait, Torso, Chain, innerRim, dot };
})();
