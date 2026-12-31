'use strict';
/* ==========================================================================
 * tornado.js — 會追逐動物的龍捲風
 *
 * 追逐演算法（每幀）
 *   1. 選目標：以地平面距離找出最近的動物並鎖定。鎖定滿 COMMIT 秒後才重新評估，
 *      且新目標必須明顯更近才會改追；否則動物一多，龍捲風會在牠們之間原地抖動。
 *   2. 求速度：朝目標方向取期望速度，加上小幅左右擺盪，再以有限的加速度逼近，
 *      路徑因此是帶有慣性的蛇行弧線，而不是直線平移。
 *   3. 限速：上限取「MAX_SPEED」、「目前最慢群體步速的 80%」與「目標當下速度的 85%」
 *      三者最小值，因此任何一幀都比目標慢，有壓迫感卻追不上；目標靜止時就在原地盤旋。
 *      動物先移動、龍捲風後更新（見 main.js 的 step），比較的一定是同一幀的速度。
 *   4. 保持距離：進入 STANDOFF 後取消逼近分量；動物迎面跑來時，提早往前景或遠景滑開讓牠們通過
 *      （左右方向跑不贏牠們）。只威嚇、不傷害動物。
 * ========================================================================== */
(() => {
  const { TAU, clamp, lerp, damp, smooth, rand } = SV;

  const MAX_SPEED = 34;
  const COMMIT = 3.5; // 鎖定同一目標的最短秒數
  const STANDOFF = 84; // 與動物保持的距離：到此就不再逼近
  const SIDESTEP = 130; // 動物進入這個距離就開始讓開
  const DEPTH = 210; // 把深度差換算成與水平距離可比較的尺度
  const STEPS = 44; // 漏斗輪廓的分段數
  const RISE = 0.055; // 旋轉紋理每秒上升的比例（1 = 整個漏斗高度）

  class Tornado {
    constructor({ view, particles, bus }) {
      this.view = view;
      this.fx = particles;
      this.bus = bus;
      this.power = 0; // 0 不存在 → 1 完整成形
      this.x = 0; // 世界座標（未套用視差）
      this.z = 0.4;
      this.vx = 0;
      this.vz = 0;
      this.sx = 0;
      this.y = 0;
      this.time = 0;
      this.target = null;
      this.locked = 0; // 鎖定目前目標的剩餘秒數
      this.cap = MAX_SPEED;
      this.dust = 0;
      this.lx = new Float32Array(STEPS + 1);
      this.ly = new Float32Array(STEPS + 1);
      this.rx = new Float32Array(STEPS + 1);
    }

    /** 在離所有動物最遠的空地成形，不會憑空出現在動物身上；若上一個尚未消散則原地增強 */
    spawn(animals) {
      if (this.power > 0.05) return;
      const { view } = this;
      let best = -1;
      for (let i = 0; i < 28; i++) {
        const x = view.W * rand(0.2, 0.86);
        const z = rand(0.12, 0.9);
        let room = Infinity;
        for (const a of animals) room = Math.min(room, Math.hypot(a.wrapX + 40 - x, (a.z - z) * DEPTH));
        if (room <= best) continue;
        best = room;
        this.x = x;
        this.z = z;
      }
      this.vx = 0;
      this.vz = 0;
      this.target = null;
    }

    distance(a) {
      return Math.hypot(a.wrapX - this.x, (a.z - this.z) * DEPTH);
    }

    chooseTarget(animals, dt) {
      this.locked -= dt;
      if (this.target && this.target.visible && this.locked > 0) return;
      let best = null;
      let bestD = Infinity;
      for (const a of animals) {
        if (!a.visible) continue;
        const d = this.distance(a);
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      const cur = this.target;
      if (best && best !== cur) {
        const keep = cur && cur.visible && this.distance(cur) * 0.75 < bestD;
        if (!keep) {
          this.target = best;
          this.locked = COMMIT;
          this.bus.emit('note', { zh: `龍捲風轉向最近的${best.label.zh} ${best.name}`, key: 'chase' });
        }
      }
      if (!best) this.target = null;
    }

    update(dt, active, animals, slowest) {
      const { view } = this;
      this.time += dt;
      this.power = clamp(this.power + (active ? dt / 1.8 : -dt / 1.5), 0, 1);
      if (this.power <= 0) {
        this.target = null;
        return;
      }

      this.chooseTarget(animals, dt);
      this.cap = Math.min(MAX_SPEED, slowest * 0.8, this.target ? this.target.v * 0.85 : MAX_SPEED);
      let wx = 0;
      let wz = 0;
      if (this.target) {
        const dx = this.target.wrapX - this.x;
        const dz = (this.target.z - this.z) * DEPTH;
        const d = Math.hypot(dx, dz) || 1;
        const pull = smooth(STANDOFF, STANDOFF + 36, d) * this.cap; // 靠太近就停止逼近
        const weave = Math.sin(this.time * 0.9) * 0.55; // 擺盪角度小於 90°，所以始終在逼近
        const c = Math.cos(weave);
        const s = Math.sin(weave);
        wx = ((dx * c - dz * s) / d) * pull;
        wz = ((dx * s + dz * c) / d) * pull;
      }
      // 對任何靠近的動物都讓路，而不只是目標；深度幾乎相同時，往空間較大的一側滑開
      for (const a of animals) {
        const d = this.distance(a);
        if (d > SIDESTEP || !a.visible) continue;
        const k = (1 - smooth(STANDOFF * 0.6, SIDESTEP, d)) * this.cap;
        const dz = this.z - a.z;
        const side = Math.abs(dz) > 0.05 ? Math.sign(dz) : this.z < 0.5 ? 1 : -1;
        wx -= ((a.wrapX - this.x) / (d || 1)) * k;
        wz += side * k * 2;
      }
      const m = Math.hypot(wx, wz);
      if (m > this.cap) {
        wx *= this.cap / m;
        wz *= this.cap / m;
      }
      this.vx = damp(this.vx, wx, 1.3, dt);
      this.vz = damp(this.vz, wz, 1.3, dt);
      const speed = Math.hypot(this.vx, this.vz);
      if (speed > this.cap) {
        // 目標突然放慢時立即一起減速，不靠慣性超車
        this.vx *= this.cap / speed;
        this.vz *= this.cap / speed;
      }
      this.x = clamp(this.x + this.vx * dt, view.W * 0.04, view.W * 0.96);
      this.z = clamp(this.z + (this.vz / DEPTH) * dt, 0.03, 0.96);

      this.sx = this.x - view.parallax(this.z) + Math.sin(this.time * 2.1) * 4;
      this.y = view.laneY(this.z);
      this.s = view.laneScale(this.z);

      // 捲起地面的碎屑與塵土
      const fx = this.fx;
      const want = active ? fx.quota(330) * this.power : 0;
      for (let i = 0; i < 9 && fx.debris.count < want; i++) fx.debris.lift(this);
      this.dust -= dt;
      if (this.dust < 0 && active) {
        this.dust = 0.05;
        const a = rand(0, TAU);
        const r = rand(8, 34) * this.s;
        fx.puff.puff(4, this.sx + Math.cos(a) * r, this.y + Math.sin(a) * r * 0.3, rand(6, 12) * this.s, -Math.sin(a) * 60, -rand(6, 26), rand(0.7, 1.3), 0.6);
      }
    }

    /** 對動物造成的恐懼 0..1，隨距離遞減 */
    threatTo(a) {
      if (this.power < 0.2) return 0;
      return (1 - smooth(110, 300, this.distance(a))) * this.power;
    }

    // ---- 漏斗幾何：h 由 0（地面）到 1（雲底）
    heightAt(h) {
      return lerp(this.y, this.view.horizon * 0.12, h);
    }
    /** 近地處略為外擴成塵裙，往上先收束再張開 */
    radiusAt(h) {
      return (9 + 104 * Math.pow(h, 1.7) + 15 * Math.exp(-h * 22)) * this.s * lerp(0.35, 1, this.power);
    }
    centerAt(h) {
      return this.sx + Math.sin(this.time * 1.5 - h * 4.8) * 21 * h * (1.25 - h) + (Math.sin(this.time * 0.43) * 40 - this.vx * 0.9) * h * h;
    }

    /** 沿漏斗描出 [k0, k1] 之間的縱向帶狀輪廓（-1 = 左緣、1 = 右緣） */
    band(ctx, k0, k1, ripple) {
      const { lx, ly, rx } = this;
      const edge = (i, k) => lx[i] + rx[i] * k * (1 + ripple * (Math.sin(i * 0.8 - this.time * 7 + k * 4) + 0.6 * Math.sin(i * 0.33 - this.time * 4)));
      ctx.beginPath();
      ctx.moveTo(edge(0, k0), ly[0]);
      for (let i = 1; i <= STEPS; i++) ctx.lineTo(edge(i, k0), ly[i]);
      for (let i = STEPS; i >= 0; i--) ctx.lineTo(edge(i, k1), ly[i]);
      ctx.closePath();
      ctx.fill();
    }

    /** 環繞落地點的塵裙；front 區分漏斗前後 */
    skirt(ctx, front) {
      const img = this.fx.puff.sprites[4].canvas;
      for (let i = 0; i < 14; i++) {
        const spin = this.time * (2.1 + (i % 3) * 0.5) + i * 2.399;
        const depth = Math.sin(spin);
        if (depth > 0 !== front) continue;
        const reach = (16 + (i % 5) * 10) * this.s;
        const r = (17 + (i % 4) * 7) * this.s;
        const x = this.sx + Math.cos(spin) * reach;
        const y = this.y + depth * reach * 0.26 - r * 0.42 - (i % 3) * 5;
        ctx.globalAlpha = (front ? 0.62 : 0.5) * this.power;
        ctx.drawImage(img, x - r * 1.5, y - r, r * 3, r * 2);
      }
    }

    draw(ctx) {
      if (this.power <= 0.01) return;
      const a = this.power;
      ctx.save();
      ctx.fillStyle = `rgba(48,38,26,${(0.26 * a).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(this.sx, this.y + 1, 58 * this.s, 11 * this.s, 0, 0, TAU);
      ctx.fill();

      this.skirt(ctx, false);
      this.fx.debris.draw(ctx, false);

      for (let i = 0; i <= STEPS; i++) {
        const h = i / STEPS;
        this.lx[i] = this.centerAt(h);
        this.ly[i] = this.heightAt(h);
        this.rx[i] = this.radiusAt(h);
      }
      // 頂端逐漸溶入雨雲；外薄內厚的數層輪廓疊出渾圓的體積
      const y0 = this.ly[STEPS];
      const veil = (rgb, alpha) => {
        const g = ctx.createLinearGradient(0, y0, 0, this.y);
        g.addColorStop(0, `rgba(${rgb},0)`);
        g.addColorStop(0.3, `rgba(${rgb},${alpha})`);
        g.addColorStop(0.8, `rgba(${rgb},${alpha})`);
        g.addColorStop(1, `rgba(${rgb},${alpha * 0.75})`);
        return g;
      };
      ctx.globalAlpha = a;
      ctx.fillStyle = veil('150,132,100', 0.3);
      this.band(ctx, -1, 1, 0.05);
      ctx.fillStyle = veil('118,102,76', 0.36);
      this.band(ctx, -0.84, 0.88, 0.05);
      ctx.fillStyle = veil('86,73,55', 0.42);
      this.band(ctx, -0.6, 0.76, 0.04);
      ctx.fillStyle = veil('58,48,38', 0.4);
      this.band(ctx, -0.22, 0.6, 0.04);
      ctx.fillStyle = veil('232,212,166', 0.2);
      this.band(ctx, -0.92, -0.62, 0.05);

      // 旋轉紋理：橢圓弧一邊繞行一邊緩緩上升，看得出旋轉方向與吸力
      ctx.lineCap = 'round';
      for (let i = 0; i < 58; i++) {
        const h = (i * 0.618 + this.time * RISE) % 1;
        const R = this.radiusAt(h) * (0.66 + 0.34 * Math.sin(i * 2.4));
        // 轉速由底部的 8.4 降到頂端的 4（弧度 / 秒）；對上升過程積分得到角度，不能直接用「時間 × 轉速」
        const spin = (8.4 * h - 2.2 * h * h) / RISE + i * 2.399;
        const front = Math.sin(spin + 0.7) > 0;
        const ends = Math.min(1, h * 9, (1 - h) * 3.4); // 兩端淡出，循環時不會突然出現
        ctx.globalAlpha = (front ? 0.42 : 0.26) * a * ends;
        ctx.strokeStyle = front ? '#eedcb4' : '#352a1f';
        ctx.lineWidth = lerp(0.9, 2.6, h) * (0.6 + (i % 3) * 0.35) * this.s;
        ctx.beginPath();
        ctx.ellipse(this.centerAt(h), this.heightAt(h), R, R * 0.2, 0, spin, spin + 1.1 + (i % 4) * 0.4);
        ctx.stroke();
      }
      this.fx.debris.draw(ctx, true);
      this.skirt(ctx, true);
      ctx.restore();
    }
  }

  SV.Tornado = Tornado;
})();
