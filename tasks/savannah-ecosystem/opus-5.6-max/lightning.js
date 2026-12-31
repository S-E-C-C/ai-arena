'use strict';
/* ==========================================================================
 * lightning.js — 雷擊與動物安全區
 *
 * 保證：閃電（主幹與所有分支）亮著的期間不會碰到任何動物。
 *
 * 安全區演算法
 *   1. 威脅框：取每隻動物當下的邊界框，向外擴張 CLEARANCE，並朝前進方向再預留
 *      「（速度 + 起跑餘裕）× 閃電壽命」，把閃電亮著時可能走到的位置也算進去。
 *   2. 逐列掃描：地面由遠到近取數個候選深度。落在深度 z 的閃電會佔據
 *      「雲底 → 落點 y」的垂直範圍；只有與這段範圍重疊的威脅框，才會封鎖
 *      它在水平方向上的 [x0, x1]。（近處的獅子頭頂低於遠方落點時，就不構成阻擋）
 *   3. 補集：把封鎖區間排序、合併，取其補集，就是這一列的安全區間；
 *      寬度小於 MIN_WIDTH 的捨棄，因為容不下閃電的曲折。
 *   4. 抽選：以寬度加權隨機挑一個區間，落點取在內縮後的範圍。
 *   5. 造型：以帶慣性的隨機偏移產生主幹與分支，超出安全走廊的節點會反彈回走廊內。
 *   6. 覆核：所有線段逐一與所有威脅框做相交測試，任何一段不合格就整道重來。
 *   7. 退路：找不到安全區間時，改放位於地面動物上方的雲間閃電，同樣要通過步驟 6。
 *   8. 執行期防護：亮著的每一幀都用最新位置再驗證一次，若有動物靠近到 GUARD 以內就立刻熄滅。
 * ========================================================================== */
(() => {
  const { clamp, lerp, rand, ObjectPool } = SV;

  const LIFE = 0.46; // 一道閃電的壽命（秒）
  const CLEARANCE = 30; // 生成時與動物的最小安全距離（世界單位）
  const SPRINT = 60; // 預留給突然起跑的額外速度（單位 / 秒）
  const GUARD = 12; // 亮著的期間，動物進入這個距離就立刻熄滅
  const GLOW = 36; // 落點光暈半徑：生成時落點至少離動物 CLEARANCE + 內縮量（約 37），光暈因此碰不到牠們
  const MIN_WIDTH = 34; // 安全區間的最小寬度
  const ROWS = [0.02, 0.2, 0.34, 0.5, 0.68, 0.86, 0.98]; // 候選落點深度
  const MAX_PATHS = 7;
  const MAX_POINTS = 34;

  /**
   * 線段是否與（向外擴張 pad 的）矩形相交；分離軸定理，不配置記憶體
   * 先比較 x、y 兩軸的投影；都重疊時，再看矩形四個角是否全落在線段的同一側。
   */
  function segmentHitsBox(x0, y0, x1, y1, b, pad = 0) {
    const left = b.x0 - pad;
    const right = b.x1 + pad;
    const top = b.y0 - pad;
    const bottom = b.y1 + pad;
    if (Math.max(x0, x1) < left || Math.min(x0, x1) > right) return false;
    if (Math.max(y0, y1) < top || Math.min(y0, y1) > bottom) return false;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const c = dy * x0 - dx * y0;
    const p = dx * top - dy * left + c;
    const q = dx * top - dy * right + c;
    const r = dx * bottom - dy * left + c;
    const s = dx * bottom - dy * right + c;
    return !((p > 0 && q > 0 && r > 0 && s > 0) || (p < 0 && q < 0 && r < 0 && s < 0));
  }

  /** 把 v 摺回 [lo, hi]：超出多少就從邊界反彈多少，窄縫裡的閃電才不會貼著邊緣變成直線 */
  const fold = (v, lo, hi) => {
    const w = hi - lo;
    if (w <= 0) return lo;
    const m = SV.mod(v - lo, w * 2);
    return lo + (m > w ? w * 2 - m : m);
  };

  /** 點到矩形的距離（在內部則為 0） */
  const pointToBox = (x, y, b) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));

  const newBolt = () => ({
    _slot: 0, t: 0, ground: false, x: 0, y: 0, z: 0, top: 0, paths: 0,
    n: new Uint8Array(MAX_PATHS), w: new Float32Array(MAX_PATHS),
    px: Array.from({ length: MAX_PATHS }, () => new Float32Array(MAX_POINTS)),
    py: Array.from({ length: MAX_PATHS }, () => new Float32Array(MAX_POINTS)),
  });

  class LightningSystem {
    constructor({ view, bus, particles, scenery }) {
      this.view = view;
      this.bus = bus;
      this.particles = particles;
      this.scenery = scenery;
      this.pool = new ObjectPool(newBolt, 4);
      this.next = 0.9;
      this.zones = []; // 最近一次掃描的安全區間（供除錯圖層顯示）
      this.threats = []; // 最近一次的威脅框
      this.stats = { ground: 0, cloud: 0, aborted: 0, minGap: Infinity, lastGap: 0 };
    }

    /** 步驟 1：由所有動物的即時位置建立威脅框 */
    buildThreats(hazards) {
      const list = this.threats;
      list.length = 0;
      for (const h of hazards) {
        const lead = (h.v + SPRINT) * LIFE; // 所有動物一律面向右方，只需預留前方
        list.push({
          x0: h.x0 - CLEARANCE,
          x1: h.x1 + CLEARANCE + lead,
          y0: h.y0 - CLEARANCE,
          y1: h.y1 + CLEARANCE,
          body: h,
        });
      }
      return list;
    }

    /** 步驟 2～3：逐列求出安全區間 */
    computeSafeZones(hazards) {
      const { view } = this;
      const threats = this.buildThreats(hazards);
      const zones = this.zones;
      zones.length = 0;
      const sky = view.horizon * 0.1;
      for (const z of ROWS) {
        const y = view.laneY(z);
        const blocked = [];
        for (const t of threats) if (t.y0 < y && t.y1 > sky) blocked.push([t.x0, t.x1]);
        blocked.sort((a, b) => a[0] - b[0]);
        let cursor = 14;
        const close = (x) => {
          if (x - cursor >= MIN_WIDTH) zones.push({ z, y, x0: cursor, x1: x });
        };
        for (const [a, b] of blocked) {
          if (a > cursor) close(Math.min(a, view.W - 14));
          cursor = Math.max(cursor, b);
          if (cursor > view.W - 14) break;
        }
        if (cursor < view.W - 14) close(view.W - 14);
      }
      return zones;
    }

    /** 步驟 4：寬度加權隨機；近處落雷較有張力，權重略高 */
    pickZone(zones) {
      let total = 0;
      for (const s of zones) total += Math.min(s.x1 - s.x0, 260) * (0.7 + s.z * 0.6);
      let r = Math.random() * total;
      for (const s of zones) {
        r -= Math.min(s.x1 - s.x0, 260) * (0.7 + s.z * 0.6);
        if (r <= 0) return s;
      }
      return zones[zones.length - 1];
    }

    /**
     * 步驟 5：折線。節點沿法線方向隨機偏移（偏移量帶有前一點的慣性），
     * 超出走廊 [lo, hi] 或高度上限 floor 的部分由邊界反彈回來。
     */
    trace(bolt, i, x0, y0, x1, y1, points, jag, lo, hi, width, floor = Infinity) {
      const xs = bolt.px[i];
      const ys = bolt.py[i];
      const n = Math.min(points, MAX_POINTS);
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const nx = (y1 - y0) / len;
      const ny = (x0 - x1) / len;
      let drift = 0;
      for (let k = 0; k < n; k++) {
        const inner = k > 0 && k < n - 1;
        const t = (k + (inner ? rand(-0.3, 0.3) : 0)) / (n - 1);
        drift = drift * 0.55 + rand(-jag, jag);
        const off = drift * Math.min(1, t * 8, (1 - t) * 7); // 兩端收斂，才會準確落在起點與終點
        xs[k] = fold(lerp(x0, x1, t) + nx * off, lo, hi);
        const y = lerp(y0, y1, t) + ny * off;
        ys[k] = floor < Infinity ? fold(y, 4, floor) : y;
      }
      bolt.n[i] = n;
      bolt.w[i] = width;
    }

    shapeGround(bolt, zone) {
      const pad = Math.min(16, (zone.x1 - zone.x0) * 0.2);
      const lo = zone.x0 + 3;
      const hi = zone.x1 - 3;
      const x = rand(zone.x0 + pad, zone.x1 - pad);
      const top = this.view.horizon * 0.1;
      const from = clamp(x + rand(-90, 90), lo, hi);
      this.trace(bolt, 0, from, top, x, zone.y, 30, 15, lo, hi, 1);
      bolt.top = top;
      let paths = 1;
      const forks = 3 + ((Math.random() * 3) | 0);
      for (let f = 0; f < forks; f++) {
        const at = 4 + ((Math.random() * 18) | 0);
        const sx = bolt.px[0][at];
        const sy = bolt.py[0][at];
        const dir = Math.random() < 0.5 ? -1 : 1;
        const reach = rand(24, 95);
        const ex = clamp(sx + dir * reach, lo, hi);
        const ey = Math.min(zone.y - 12, sy + reach * rand(0.6, 1.5));
        this.trace(bolt, paths++, sx, sy, ex, ey, 9, 7, lo, hi, 0.45);
      }
      bolt.paths = paths;
      bolt.ground = true;
      bolt.x = x;
      bolt.y = zone.y;
      bolt.z = zone.z;
    }

    /** 步驟 7：雲間閃電，整道都在地面動物的頭頂之上；飛鳥則交給步驟 6 的覆核避開 */
    shapeCloud(bolt) {
      const { view } = this;
      let floor = view.horizon * 0.5;
      for (const t of this.threats) if (!t.body.airborne) floor = Math.min(floor, t.y0);
      floor = Math.max(floor, 16);
      const span = Math.min(rand(180, 380), view.W * 0.7);
      const x = rand(10, view.W - 10 - span);
      const y = () => rand(floor * 0.15, floor * 0.95);
      const y0 = y();
      const y1 = y();
      this.trace(bolt, 0, x, y0, x + span, y1, 24, 10, 4, view.W - 4, 0.9, floor);
      let paths = 1;
      for (let f = 0; f < 4; f++) {
        const at = 3 + f * 4 + ((Math.random() * 3) | 0);
        const sx = bolt.px[0][at];
        const sy = bolt.py[0][at];
        this.trace(bolt, paths++, sx, sy, sx + rand(30, 90), sy + rand(-60, 60), 9, 6, 4, view.W - 4, 0.45, floor);
      }
      bolt.paths = paths;
      bolt.ground = false;
      bolt.x = x + span / 2;
      bolt.y = (y0 + y1) / 2;
      bolt.z = 0;
    }

    /** 步驟 6 / 8：整道閃電是否完全避開給定的框 */
    isClear(bolt, boxes, pad = 0) {
      for (let i = 0; i < bolt.paths; i++) {
        const xs = bolt.px[i];
        const ys = bolt.py[i];
        for (let k = 1; k < bolt.n[i]; k++) {
          for (let j = 0; j < boxes.length; j++) {
            if (segmentHitsBox(xs[k - 1], ys[k - 1], xs[k], ys[k], boxes[j], pad)) return false;
          }
        }
      }
      return true;
    }

    /** 與最近一隻動物的實際距離（統計用） */
    gapTo(bolt, hazards) {
      let best = Infinity;
      for (let i = 0; i < bolt.paths; i++) {
        for (let k = 0; k < bolt.n[i]; k++) {
          for (const h of hazards) best = Math.min(best, pointToBox(bolt.px[i][k], bolt.py[i][k], h));
        }
      }
      return best;
    }

    strike(hazards) {
      const bolt = this.pool.acquire();
      if (!bolt) return null;
      bolt.t = 0;
      const zones = this.computeSafeZones(hazards);
      let ok = false;
      for (let tries = 0; tries < 6 && !ok && zones.length; tries++) {
        this.shapeGround(bolt, this.pickZone(zones));
        ok = this.isClear(bolt, this.threats);
      }
      for (let tries = 0; tries < 8 && !ok; tries++) {
        this.shapeCloud(bolt);
        ok = this.isClear(bolt, this.threats);
      }
      if (!ok) {
        this.pool.release(bolt); // 寧可不打，也不冒險
        return null;
      }
      const gap = this.gapTo(bolt, hazards);
      this.stats.lastGap = gap;
      this.stats.minGap = Math.min(this.stats.minGap, gap);
      this.stats[bolt.ground ? 'ground' : 'cloud']++;
      if (bolt.ground) this.impact(bolt);
      this.bus.emit('strike', { x: bolt.x, z: bolt.z, ground: bolt.ground, gap });
      return bolt;
    }

    /** 落點的次要效果：地面留下焦痕、火星與焦煙；水面則是漣漪、水花與蒸氣 */
    impact({ x, y, z }) {
      const { particles: fx, view } = this;
      const s = view.laneScale(z);
      const wx = x + view.parallax(z);
      const water = this.scenery.inWater(wx, y);
      if (water) {
        for (let i = 0; i < 3; i++) fx.ripple.ring(x, y, (18 + i * 14) * s, 1 + i * 0.35);
        for (let i = 0; i < 18; i++) fx.drop.toss(0, x + rand(-5, 5), y - 1, rand(-62, 62), -rand(60, 175), 1.5, y + 1);
      } else {
        fx.ember.burst(x, y, 22);
        fx.print.stamp(2, wx, y, z, 15 * s, 16);
      }
      for (let i = 0; i < 5; i++) fx.puff.puff(water ? 1 : 3, x + rand(-7, 7), y - rand(0, 6), 5 * s, rand(-9, 9), -rand(16, 40), rand(1.2, 2.4), 0.5);
    }

    /** @returns {number} 目前的閃光亮度 0..1 */
    update(dt, active, hazards) {
      if (active) {
        this.next -= dt;
        if (this.next <= 0) {
          this.next = rand(1.5, 4.2); // 兩次閃光至少相隔 1.5 秒，避免高頻閃爍
          this.strike(hazards);
        }
      } else this.next = 0.7;

      let flash = 0;
      const { items } = this.pool;
      for (let i = this.pool.active - 1; i >= 0; i--) {
        const b = items[i];
        b.t += dt;
        if (b.t < LIFE && !this.isClear(b, hazards, GUARD)) {
          this.stats.aborted++;
          b.t = LIFE;
        }
        if (b.t >= LIFE) {
          this.pool.release(b);
          continue;
        }
        flash = Math.max(flash, LightningSystem.glow(b.t) * (b.ground ? 1 : 0.62));
      }
      return flash;
    }

    /** 亮度曲線：主閃擊 → 短暫變暗 → 回擊 → 衰減 */
    static glow(t) {
      if (t < 0.05) return 1;
      if (t < 0.11) return 0.38;
      return Math.max(0, 0.85 * (1 - (t - 0.11) / (LIFE - 0.11)));
    }

    /** 沿閃電走向的漸層：從雲裡浮現（雲間閃電則兩端都沒入雲中），不會在半空中憑空開始 */
    ink(ctx, b, rgb, alpha) {
      const on = `rgba(${rgb},${alpha.toFixed(3)})`;
      const off = `rgba(${rgb},0)`;
      const xs = b.px[0];
      const g = b.ground ? ctx.createLinearGradient(0, b.top, 0, b.top + 80) : ctx.createLinearGradient(xs[0], 0, xs[b.n[0] - 1], 0);
      g.addColorStop(0, off);
      g.addColorStop(b.ground ? 1 : 0.2, on);
      if (!b.ground) {
        g.addColorStop(0.8, on);
        g.addColorStop(1, off);
      }
      return g;
    }

    draw(ctx) {
      const { items, active } = this.pool;
      if (!active) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < active; i++) {
        const b = items[i];
        const a = LightningSystem.glow(b.t);
        const coats = [
          [this.ink(ctx, b, '112,140,255', 0.16 * a), 15],
          [this.ink(ctx, b, '160,186,255', 0.42 * a), 5.4],
          [this.ink(ctx, b, '255,255,255', a), 2],
        ];
        for (let p = 0; p < b.paths; p++) {
          ctx.beginPath();
          ctx.moveTo(b.px[p][0], b.py[p][0]);
          for (let k = 1; k < b.n[p]; k++) ctx.lineTo(b.px[p][k], b.py[p][k]);
          for (const [ink, width] of coats) {
            ctx.strokeStyle = ink;
            ctx.lineWidth = width * b.w[p];
            ctx.stroke();
          }
        }
        if (!b.ground) {
          // 雲間閃電由內部照亮雲層
          ctx.save();
          ctx.translate(b.x, b.y);
          ctx.scale(1, 0.42);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 230);
          g.addColorStop(0, `rgba(150,168,255,${(0.42 * a).toFixed(3)})`);
          g.addColorStop(1, 'rgba(110,130,240,0)');
          ctx.fillStyle = g;
          ctx.fillRect(-230, -230, 460, 460);
          ctx.restore();
        } else {
          // 落點光暈：先把座標壓扁再畫正圓，漸層才會隨透視一起變成邊緣柔和的橢圓
          ctx.save();
          ctx.translate(b.x, b.y);
          ctx.scale(1, 0.34);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, GLOW);
          g.addColorStop(0, `rgba(236,241,255,${(0.95 * a).toFixed(3)})`);
          g.addColorStop(0.28, `rgba(196,212,255,${(0.55 * a).toFixed(3)})`);
          g.addColorStop(1, 'rgba(120,150,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, GLOW, 0, SV.TAU);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    /** 除錯圖層：紅框為威脅框、綠線為各深度的安全區間 */
    drawDebug(ctx, hazards) {
      this.computeSafeZones(hazards);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(255,92,72,.9)';
      ctx.beginPath();
      for (const t of this.threats) ctx.rect(t.x0, t.y0, t.x1 - t.x0, t.y1 - t.y0);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(112,255,150,.9)';
      ctx.beginPath();
      for (const s of this.zones) {
        ctx.moveTo(s.x0, s.y);
        ctx.lineTo(s.x1, s.y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  SV.LightningSystem = LightningSystem;
})();
