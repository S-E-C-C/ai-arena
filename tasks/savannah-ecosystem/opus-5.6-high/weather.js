/* weather.js — 天氣狀態、降水發射器、閃電安全區、龍捲風追逐 */
'use strict';

const WEATHERS = {
  sunny:   { name: '晴天',   en: 'Sunny',        wind: 0.12, cover: 0 },
  rain:    { name: '下雨',   en: 'Rain',         wind: 0.3,  cover: 0.72 },
  heavy:   { name: '暴雨',   en: 'Heavy Rain',   wind: 0.72, cover: 1 },
  snow:    { name: '下雪',   en: 'Snow',         wind: 0.18, cover: 0.6 },
  thunder: { name: '雷暴',   en: 'Thunderstorm', wind: 0.6,  cover: 1 },
  tornado: { name: '龍捲風', en: 'Tornado',      wind: 1,    cover: 0.9 },
};

class WeatherManager {
  constructor(world, bus) {
    this.world = world;
    this.bus = bus;
    this.current = 'sunny';
    this.weights = {};         // 各天氣的混合權重，總和恆為 1
    for (const id of WEATHER_IDS) this.weights[id] = id === 'sunny' ? 1 : 0;
    this.strength = 1;         // 當季少見的天氣會減弱
    this.wind = WEATHERS.sunny.wind;
    this.cover = 0;
    this.time = 0;
    this.auto = false;
    this.autoTimer = 0;
    this._emit = { rain: 0, snow: 0, mote: 0, leaf: 0 };
    this.lightning = new LightningSystem(world);
    this.tornado = new Tornado(world);
  }

  set(id) {
    if (id === this.current || !WEATHERS[id]) return;
    const prev = this.current;
    this.current = id;
    this.autoTimer = 0;
    // 舊天氣粒子：停止發射 + 限時退場，全部走 pool.release 歸還
    const ps = this.world.particles;
    if (prev === 'snow') ps.retire('snow', 1.6);
    if (prev === 'sunny') ps.retire('mote', 1.2);
    if (prev === 'tornado') { ps.retire('debris', 1.8); ps.retire('leaf', 1.5); }
    if (id === 'tornado') this.tornado.touchdown();
    if (id === 'thunder') this.lightning.timer = 0.9;
    this.bus.emit('weather', { id, prev });
  }

  update(dt) {
    this.time += dt;
    const k = 1 - Math.exp(-1.5 * dt);
    let wind = 0, cover = 0;
    for (const id of WEATHER_IDS) {
      const target = id === this.current ? 1 : 0;
      let w = this.weights[id];
      w += (target - w) * k;
      if (Math.abs(target - w) < 0.0015) w = target;
      this.weights[id] = w;
      wind += WEATHERS[id].wind * w; cover += WEATHERS[id].cover * w;
    }
    this.strength = approach(this.strength, this.world.season.strengthOf(this.current), 1, dt);
    this.wind = wind * (0.82 + 0.18 * Math.sin(this.time * 0.7) + 0.1 * Math.sin(this.time * 1.9));
    this.cover = Math.min(1, cover);

    if (this.auto && (this.autoTimer += dt) > 16) this.set(this.world.season.drawWeather(this.current));
    this._precipitate(dt);
    this.lightning.update(dt, this.weights.thunder * this.strength);
    this.tornado.update(dt, this.weights.tornado, this.strength);
  }

  /** 以累加器把「每秒 N 顆」換算成本幀發射數，與幀率無關。 */
  _due(key, rate, dt) {
    this._emit[key] += rate * dt;
    const n = Math.floor(this._emit[key]);
    this._emit[key] -= n;
    return n;
  }

  _precipitate(dt) {
    const { view, particles: ps, quality } = this.world, W = view.w, w = this.weights;
    const area = quality * Math.min(1.6, W / 1440);

    const wetness = w.rain * 640 + w.heavy * 1900 + w.thunder * 900;
    if (wetness > 8) {
      const heavy = w.heavy + w.thunder * 0.5;
      for (let n = this._due('rain', wetness * this.strength * area, dt); n > 0; n--) {
        const d = Math.random(), floor = view.groundY(-0.1 + d * 1.25);
        const vy = lerp(900, 1350, d) * (1 + heavy * 0.35), vx = this.wind * lerp(260, 420, d);
        const p = ps.spawn('rain', rand(-160, W + 160) - vx * (floor / vy), -40, vx, vy, 4, 1, floor);
        if (p) p.tone = Math.min(2, (d * 3) | 0);
      }
    }
    if (this.current === 'snow') {
      for (let n = this._due('snow', 170 * this.strength * area, dt); n > 0; n--) {
        const d = Math.random(), size = lerp(1.4, 4.6, d * d);
        ps.spawn('snow', rand(-180, W + 180), rand(-60, view.horizon * 0.75), rand(-12, 12), lerp(52, 118, d), 11, size, view.groundY(-0.05 + d * 1.2));
      }
    }
    if (this.current === 'sunny' && ps.active.mote.length < 80 * area) {
      for (let n = this._due('mote', 16, dt); n > 0; n--) {
        const p = ps.spawn('mote', rand(-60, W + 60), rand(view.horizon * 0.5, view.h - view.inset), rand(4, 18), rand(-7, 3), rand(4, 8), rand(1.2, 2.9));
        if (p) p.tone &= 1;
      }
    }
    const gale = Math.max(0, this.wind - 0.42);
    if (gale > 0) {
      for (let n = this._due('leaf', gale * 34 * area, dt); n > 0; n--) {
        const y = rand(view.horizon - 160, view.h - view.inset * 0.6);
        ps.spawn('leaf', -80, y, rand(200, 420), rand(-60, 10), 7, rand(3.5, 7.5), view.h);
      }
    }
  }
}

/* ======================================================================
 * 閃電：永不擊中動物
 * ----------------------------------------------------------------------
 * 1. 每次落雷前，讀取所有動物「當下」的位置，轉成 x 軸上的危險區間：
 *      [ x − back − M ,  x + front + M + v · T ]
 *    back/front 為該動物實際輪廓（含尾巴、象鼻）的長度，M 為安全邊距，
 *    v · T 是閃電存在期間（T 秒）動物還會往前走的距離。
 * 2. 區間依左端排序後合併 → 其補集就是「安全空隙」。
 * 3. 以空隙寬度加權抽一個空隙，再於其中選落點；空隙太窄則捨棄。
 *    若整個畫面都沒有安全空隙，就不落雷，改為高於所有動物的雲間放電。
 * 4. 電弧每一個頂點與分支都夾在該空隙內，折線不會歪到動物身上。
 * 5. 閃電存活的每一幀都重新量測距離；若有動物意外逼近就立即熄滅。
 * 用 x 軸投影而非 2D 距離，是因為閃電從天而降，會跨越同一 x 上的所有深度。
 * 複雜度 O(n log n)，n = 動物數。
 * ====================================================================== */
const BOLT_LIFE = 0.42;
const BOLT_MARGIN = 46;
const BOLT_MIN_GAP = 70;
const BOLT_POINTS = 26;

class LightningBolt {
  constructor() {
    this.life = 0; this.aerial = false; this.x = 0; this.y = 0; this.lo = 0; this.hi = 0; this.minX = 0; this.maxX = 0;
    this.xs = new Float32Array(BOLT_POINTS); this.ys = new Float32Array(BOLT_POINTS);
    this.branches = Array.from({ length: 5 }, () => ({ n: 0, xs: new Float32Array(7), ys: new Float32Array(7) }));
  }

  get sortY() { return this.y; }

  strike(gap, x, topY, groundY) {
    this.life = BOLT_LIFE; this.aerial = false; this.x = x; this.y = groundY; this.lo = gap.lo + 4; this.hi = gap.hi - 4;
    const width = this.hi - this.lo, wander = Math.min(90, width * 0.3), fit = (v) => clamp(v, this.lo, this.hi);
    let cx = fit(x + rand(-wander, wander) * 1.3);
    for (let i = 0; i < BOLT_POINTS; i++) {
      const t = i / (BOLT_POINTS - 1);
      cx = lerp(cx + rand(-wander, wander) * 0.34, x, t * t * 0.55);
      this.xs[i] = i === BOLT_POINTS - 1 ? x : fit(cx);
      this.ys[i] = lerp(topY, groundY, t);
    }
    for (const b of this.branches) {
      const from = 3 + ((Math.random() * (BOLT_POINTS - 10)) | 0), dir = Math.random() < 0.5 ? -1 : 1;
      let bx = this.xs[from], by = this.ys[from];
      b.n = 4 + ((Math.random() * 4) | 0);
      for (let i = 0; i < b.n; i++) {
        if (bx < this.lo || bx > this.hi) { b.n = i; break; } // 分支碰到空隙邊界就截斷
        b.xs[i] = bx; b.ys[i] = by;
        bx += dir * rand(8, 30); by += rand(10, 30);
      }
    }
    this._bounds();
  }

  /** 雲間放電：橫向電弧，所有頂點的 y 都不低於 maxY（所有動物頭頂之上）。 */
  arc(x0, x1, maxY) {
    this.life = BOLT_LIFE; this.aerial = true; this.y = 0;
    let y = maxY * rand(0.4, 0.7);
    for (let i = 0; i < BOLT_POINTS; i++) {
      this.xs[i] = lerp(x0, x1, i / (BOLT_POINTS - 1)) + rand(-9, 9);
      y = clamp(y + rand(-16, 16), 4, maxY); this.ys[i] = y;
    }
    for (const b of this.branches) {
      const from = 2 + ((Math.random() * (BOLT_POINTS - 8)) | 0), dir = Math.sign(x1 - x0);
      b.n = 4;
      for (let i = 0; i < b.n; i++) { b.xs[i] = this.xs[from] + dir * i * 24; b.ys[i] = i ? clamp(b.ys[i - 1] + rand(-4, 18), 4, maxY) : this.ys[from]; }
    }
  }

  _bounds() {
    let lo = Infinity, hi = -Infinity;
    const scan = (arr, n) => { for (let i = 0; i < n; i++) { if (arr[i] < lo) lo = arr[i]; if (arr[i] > hi) hi = arr[i]; } };
    scan(this.xs, BOLT_POINTS);
    for (const b of this.branches) scan(b.xs, b.n);
    this.minX = lo; this.maxX = hi;
  }

  draw(ctx) {
    const t = this.life / BOLT_LIFE, flicker = t > 0.75 || (t < 0.55 && t > 0.35) ? 1 : 0.55 * t + 0.25;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(this.xs[0], this.ys[0]);
    for (let i = 1; i < BOLT_POINTS; i++) ctx.lineTo(this.xs[i], this.ys[i]);
    ctx.strokeStyle = `rgba(168,140,255,${0.3 * flicker})`; ctx.lineWidth = 20; ctx.stroke();
    ctx.strokeStyle = `rgba(214,200,255,${0.65 * flicker})`; ctx.lineWidth = 8; ctx.stroke();
    ctx.strokeStyle = `rgba(255,253,255,${flicker})`; ctx.lineWidth = 3.4; ctx.stroke();
    ctx.beginPath();
    for (const b of this.branches) { ctx.moveTo(b.xs[0], b.ys[0]); for (let i = 1; i < b.n; i++) ctx.lineTo(b.xs[i], b.ys[i]); }
    ctx.strokeStyle = `rgba(226,214,255,${0.75 * flicker})`; ctx.lineWidth = 2; ctx.stroke();
    ctx.lineCap = 'butt';
    if (this.aerial) return;
    ctx.fillStyle = `rgba(206,190,255,${0.4 * flicker})`; // 落點光暈
    ctx.beginPath(); ctx.ellipse(this.x, this.y, 74 * (1.3 - t * 0.5), 15, 0, 0, TAU); ctx.fill();
  }
}

class LightningSystem {
  constructor(world) {
    this.world = world;
    this.bolts = Array.from({ length: 3 }, () => new LightningBolt());
    this.timer = 1;
    this.flash = 0;
    this.gaps = [];            // 最近一次計算的安全空隙（重複使用）
    this.gapCount = 0;
    this._danger = [];
    this.stats = { strikes: 0, sheet: 0, aborted: 0, hits: 0, clearance: Infinity };
  }

  /** 步驟 1、2：由動物即時位置求安全空隙，結果寫入 this.gaps[0..gapCount)。 */
  computeSafeGaps() {
    const { view, animals, camera } = this.world, danger = this._danger;
    let n = 0;
    for (const a of animals) {
      const d = danger[n] || (danger[n] = { lo: 0, hi: 0 });
      d.lo = a.x - a.back - BOLT_MARGIN;
      d.hi = a.x + a.front + BOLT_MARGIN + Math.max(0, a.speed) * BOLT_LIFE;
      n++;
    }
    danger.length = n;
    danger.sort((p, q) => p.lo - q.lo);
    const start = camera + 30, end = camera + view.w - 30;
    let cursor = start;
    this.gapCount = 0;
    for (let i = 0; i <= n; i++) {
      const lo = i < n ? danger[i].lo : end;
      if (Math.min(lo, end) - cursor >= BOLT_MIN_GAP) {
        const g = this.gaps[this.gapCount] || (this.gaps[this.gapCount] = { lo: 0, hi: 0 });
        g.lo = cursor; g.hi = Math.min(lo, end); this.gapCount++;
      }
      if (i < n) cursor = Math.max(cursor, danger[i].hi);
      if (cursor >= end) break;
    }
    return this.gapCount;
  }

  strike() {
    const { view, particles } = this.world;
    this.flash = 1;
    const n = this.computeSafeGaps();
    const bolt = this.bolts.find((b) => b.life <= 0);
    if (!n || !bolt) {
      // 沒有安全空隙 → 改為雲間放電，高度限制在最高的動物頭頂之上
      let ceiling = this.world.scenery.deckH * 0.7;
      for (const a of this.world.animals) ceiling = Math.min(ceiling, a.groundY - a.lift - a.reachUp * a.scale - 30);
      if (bolt && ceiling > 24) {
        const x = this.world.camera + view.w * rand(0.1, 0.5), dir = Math.random() < 0.5 ? 1 : -1;
        bolt.arc(dir > 0 ? x : x + view.w * 0.4, dir > 0 ? x + view.w * 0.4 : x, ceiling);
      }
      this.stats.sheet++; this.flash = 0.7;
      this.world.bus.emit('thunder', { x: null });
      return null;
    }
    // 步驟 3：寬度加權抽樣
    let total = 0;
    for (let i = 0; i < n; i++) total += this.gaps[i].hi - this.gaps[i].lo;
    let r = Math.random() * total, gap = this.gaps[0];
    for (let i = 0; i < n; i++) { gap = this.gaps[i]; r -= gap.hi - gap.lo; if (r <= 0) break; }
    const pad = (gap.hi - gap.lo) * 0.22;
    const x = rand(gap.lo + pad, gap.hi - pad), y = view.groundY(rand(0.02, 0.6));
    bolt.strike(gap, x, this.world.scenery.deckH * 0.45, y);
    this.stats.strikes++;
    for (let i = 0; i < 14; i++) particles.spawn('spark', x, y - 3, rand(-170, 170), rand(-260, -60), rand(0.25, 0.5), 2);
    for (let i = 0; i < 5; i++) particles.puff(x + rand(-20, 20), y, rand(10, 20));
    this.world.bus.emit('thunder', { x });
    return bolt;
  }

  update(dt, intensity) {
    this.flash = Math.max(0, this.flash - dt * 3.2);
    if (intensity > 0.4 && (this.timer -= dt * intensity) <= 0) {
      this.strike();
      this.timer = Math.random() < 0.25 ? 0.35 : rand(1.8, 4.2);
    }
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      if (!b.aerial) this._verify(b);
    }
  }

  /** 步驟 5：逐幀覆核。clearance 會顯示在除錯面板。 */
  _verify(b) {
    let min = Infinity;
    for (const a of this.world.animals) {
      const gap = Math.max(a.x - a.back - b.maxX, b.minX - (a.x + a.front));
      if (gap < min) min = gap;
    }
    if (min < 8) { b.life = 0; this.stats.aborted++; if (min <= 0) this.stats.hits++; return; }
    if (min < this.stats.clearance) this.stats.clearance = min;
  }

  drawFlash(ctx, view, reduced) {
    if (this.flash < 0.02) return;
    ctx.fillStyle = `rgba(206,196,255,${(this.flash * this.flash * (reduced ? 0.06 : 0.2)).toFixed(3)})`;
    ctx.fillRect(0, 0, view.w, view.h);
  }

  drawDebug(ctx, view) {
    this.computeSafeGaps();
    ctx.fillStyle = 'rgba(230,60,50,0.16)';
    for (const d of this._danger) ctx.fillRect(d.lo, view.horizon - 40, d.hi - d.lo, view.h);
    for (let i = 0; i < this.gapCount; i++) {
      const g = this.gaps[i];
      ctx.fillStyle = 'rgba(70,220,130,0.16)'; ctx.fillRect(g.lo, 0, g.hi - g.lo, view.h);
      ctx.fillStyle = 'rgba(70,220,130,0.9)'; ctx.fillRect(g.lo, view.horizon - 44, g.hi - g.lo, 4);
    }
  }
}

/* ======================================================================
 * 龍捲風：追逐最近的動物，但永遠比牠慢
 * ----------------------------------------------------------------------
 * - 目標：每幀找距離最近的動物；新目標要近 15% 以上才更換（遲滯），
 *   避免兩隻動物等距時左右抖動。
 * - 速度上限 = min(94, 0.6 × 目標目前速度)，因此保證追不上；
 *   轉向以加速度逼近，看起來有重量感。
 * - 深度（y）同樣追向目標，但只到象群後方為止，風柱在動物身後掃過，
 *   動物則因 influence() 感受到風壓而加速、身體前傾。
 * ====================================================================== */
class Tornado {
  constructor(world) {
    this.world = world;
    this.x = 0; this.y = 0; this.vx = 0; this.power = 0; this.size = 1; this.time = 0; this.target = null;  }

  /** 著陸點：從數個候選位置中挑離所有動物最遠者。 */
  touchdown() {
    if (this.power > 0.2) return; // 還沒消散就再次召喚 → 沿用原位置
    const { view, animals } = this.world;
    let best = -1;
    for (let i = 1; i <= 7; i++) {
      const x = (view.w * i) / 8;
      let near = Infinity;
      for (const a of animals) near = Math.min(near, Math.abs(a.x - x));
      if (near > best) { best = near; this.x = x; }
    }
    this.y = view.groundY(0.05); this.vx = 0; this.target = null;
  }

  update(dt, weight, strength) {
    this.power = weight; this.time += dt;
    this.size = approach(this.size, 0.72 + strength * 0.28, 1, dt);
    if (weight < 0.02) { this.target = null; return; }
    const { view, animals, particles: ps, quality } = this.world;

    const dist = (a) => Math.hypot(a.x - this.x, (a.groundY - this.y) * 1.5);
    let near = null, best = Infinity;
    for (const a of animals) {
      if (a.x < -120 || a.x > view.w + 120) continue; // 畫面外的不追
      const d = dist(a);
      if (d < best) { best = d; near = a; }
    }
    const lost = !this.target || this.target.x < -120 || this.target.x > view.w + 120;
    if (near && (lost || best < dist(this.target) * 0.85)) this.target = near;
    if (!near) this.target = null;

    let want = 0;
    if (this.target) {
      const dx = this.target.x - this.x;
      want = Math.sign(dx) * Math.min(94, this.target.speed * 0.6) * Math.min(1, Math.abs(dx) / 90);
      this.y = approach(this.y, clamp(this.target.groundY, view.groundY(0), view.groundY(0.1)), 0.3, dt);
    }
    this.vx = approach(this.vx, want, 1.1, dt);
    if (this.target) { // 目標突然減速或換目標時，慣性也不得讓龍捲風比獵物快
      const cap = Math.max(10, this.target.speed * 0.8);
      this.vx = clamp(this.vx, -cap, cap);
    }
    this.x = clamp(this.x + this.vx * dt, -60, view.w + 60);

    // 捲起粒子：從地面吸入，沿螺旋上升
    if (this.world.weather.current === 'tornado') {
      const missing = 280 * quality * weight - ps.active.debris.length;
      for (let i = Math.min(missing, 6); i > 0; i--) {
        const p = ps.spawn('debris', this.x, this.y, rand(3.4, 6.2), 0, rand(4, 7), rand(2.6, 7), rand(1.02, 1.75));
        if (p) p.seed = Math.random() * TAU;
      }
      if (Math.random() < dt * 26) ps.puff(this.x + rand(-70, 70), this.y + rand(-4, 8), rand(14, 30), this.vx);
    }
  }

  /** 對某個 x 的影響力 0~1（動物用來決定逃跑與前傾程度）。 */
  influence(x) { const d = (x - this.x) / 300; return this.power * Math.exp(-d * d); }

  radius(h) { return (13 + 104 * Math.pow(h, 1.65)) * this.size * (0.35 + 0.65 * this.power); }
  axis(h) { return this.x + Math.sin(this.time * 1.6 - h * 3.4) * 30 * h + Math.sin(this.time * 0.9 - h * 6) * 10 + h * h * 46 - this.vx * h * 0.25; }
  get sortY() { return this.y; }
  get height() { return this.y + 50; } // 風柱一路伸進雲層、超出畫面上緣

  /** debris 欄位借用：seed=角度、vy=高度比、vx=角速度、floor=軌道半徑倍率、depth=前後。 */
  updateDebris(p, dt) {
    p.life -= dt; p.rot += p.spin * dt;
    p.vy += dt * (0.1 + p.vy * 0.16) * this.power;
    p.seed += p.vx * (1.25 - p.vy * 0.55) * dt;
    if (this.power < 0.9) p.floor += dt * (1 - this.power) * 2.4; // 消散時往外甩
    const h = Math.min(1, p.vy), r = this.radius(h) * p.floor + 16 * (1 - h);
    p.depth = Math.sin(p.seed);
    p.x = this.axis(h) + Math.cos(p.seed) * r;
    p.y = this.y - h * this.height + p.depth * r * 0.24;
    return p.life > 0 && p.vy < 1;
  }

  draw(ctx) {
    if (this.power < 0.02) return;
    const { palette, particles } = this.world, N = 24, H = this.height;
    const debris = particles.active.debris, a = Math.min(1, this.power * 1.2);
    drawFlakes(ctx, debris, this.world, -1);

    // 風柱本體：左右輪廓由各高度半徑連成
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const h = i / N, x = this.axis(h) - this.radius(h) * (1 + 0.07 * Math.sin(this.time * 9 + i * 1.3)), y = this.y - h * H;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    for (let i = N; i >= 0; i--) { const h = i / N; ctx.lineTo(this.axis(h) + this.radius(h) * (1 + 0.07 * Math.sin(this.time * 9 + i * 1.7)), this.y - h * H); }
    ctx.closePath();
    const R = this.radius(1), g = ctx.createLinearGradient(this.x - R, 0, this.x + R + 46, 0);
    g.addColorStop(0, palette.alpha('trunk', 0.72 * a)); g.addColorStop(0.36, palette.alpha('soil', 0.8 * a));
    g.addColorStop(0.58, palette.alpha('cloudLight', 0.85 * a)); g.addColorStop(1, palette.alpha('trunk', 0.78 * a));
    ctx.fillStyle = g; ctx.fill();

    // 旋轉的氣流帶
    ctx.lineCap = 'round';
    for (let i = 0; i < 30; i++) {
      const h = frac(i / 30 + this.time * 0.05), r = this.radius(h), a0 = this.time * (7 - h * 3.6) + i * 2.1;
      ctx.strokeStyle = i % 3 ? palette.alpha('skyLow', 0.4 * a) : palette.alpha('trunk', 0.42 * a);
      ctx.lineWidth = 1.6 + h * 5.5;
      ctx.beginPath(); ctx.ellipse(this.axis(h), this.y - h * H, r * 1.02, r * 0.24, 0, a0, a0 + 1.9); ctx.stroke();
    }
    ctx.lineCap = 'butt';
    // 地面塵裙
    for (let i = 0; i < 9; i++) {
      const t = this.time * 3 + i * 0.7, x = this.x + Math.cos(t) * 62 * this.size, y = this.y + Math.sin(t) * 9 - 6;
      ctx.fillStyle = palette.alpha(i % 2 ? 'skyLow' : 'soil', 0.3 * a);
      ctx.beginPath(); ctx.ellipse(x, y, 40 + 10 * Math.sin(i * 2 + t), 19, 0, 0, TAU); ctx.fill();
    }
    drawFlakes(ctx, debris, this.world, 1);
  }
}
