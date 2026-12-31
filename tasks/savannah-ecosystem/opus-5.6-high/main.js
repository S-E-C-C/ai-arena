/* main.js — 組裝世界、鏡頭、主迴圈（requestAnimationFrame + deltaTime） */
'use strict';

/** 虛擬座標系：所有邏輯以固定高度的世界單位計算，再等比縮放到任意畫布尺寸。 */
class View {
  constructor() { this.w = 1440; this.h = 900; this.scale = 1; this.dpr = 1; this.inset = 80; this.horizon = 540; this.playH = 280; this.zoom = 1; this.compact = false; }

  resize(cssW, cssH, insetCss, maxDpr) {
    this.compact = cssW < 560 || cssH < 360;
    // 小尺寸用較矮的虛擬高度，等於鏡頭拉近，動物不會縮成小點
    const designH = lerp(690, 900, clamp((cssH - 200) / 500, 0, 1));
    this.scale = Math.min(cssH / designH, cssW / 980);
    this.w = cssW / this.scale; this.h = cssH / this.scale;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.inset = insetCss / this.scale;            // 底部控制列佔用的高度
    const open = this.h - this.inset;
    this.playH = open < 830 ? open * 0.36 : 300 + (open - 830) * 0.24;
    this.horizon = open - this.playH;
    this.zoom = this.compact ? 1.1 : 1;
  }
  groundY(depth) { return this.horizon + this.playH * (0.12 + 0.88 * depth); }
  depthScale(depth) { return (0.8 + 0.34 * depth) * this.zoom; }
}

class World {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bus = new EventBus();
    this.view = new View();
    this.palette = new Palette();
    this.climate = new Climate();
    this.season = new SeasonManager(this.bus);
    this.particles = new ParticleSystem(this);
    this.scenery = new Scenery(this);
    this.weather = new WeatherManager(this, this.bus);
    this.animals = []; this.leopards = []; this.herds = [];
    this.quality = 1; this.maxDpr = 2;
    this.camera = 0; this.pointer = 0; this.time = 0;
    this.paused = false; this.showMood = true; this.debug = false;
    this.fps = 60; this._slow = 0;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this._order = [];

    // 事件驅動：天氣/季節只「通知」動物，位置與速度完全不受影響
    this.bus.on('weather', () => this.animals.forEach((a) => { a.moodCool = rand(0.4, 1.8); }));
    this.bus.on('season', () => this.animals.forEach((a) => { a.moodCool = rand(1, 4); }));
    this.bus.on('thunder', ({ x }) => {
      for (const a of this.animals) if (x === null || Math.abs(a.x - x) < 520) a.feel('scared', 1.6);
    });
  }

  resize(cssW, cssH, insetCss) {
    const v = this.view, oldW = v.w, first = !this.animals.length;
    this._css = [cssW, cssH, insetCss];
    v.resize(cssW, cssH, insetCss, this.maxDpr);
    this.canvas.width = Math.round(cssW * v.dpr); this.canvas.height = Math.round(cssH * v.dpr);
    this.scenery.build();
    if (first) this.populate();
    else for (const a of this.animals) a.x *= v.w / oldW;
  }

  populate() {
    const W = this.view.w, z = this.view.zoom;
    const spread = SEASONS.dry.behavior.spread * z;
    // 開場時獸群已從左側走進畫面；之後的每一輪都由左緣外進場
    const line = (Type, headX, members) => members.map(([gap, opts]) => new Type(this, { ...opts, x: headX - gap * spread }));
    const eg = [0, 262, 375, 610], lg = [0, 150, 236, 372];
    const elephants = line(Elephant, W * 0.52, [
      [eg[0], { depth: 0.22, size: 1 }], [eg[1], { depth: 0.13, size: 0.88 }],
      [eg[2], { depth: 0.33, size: 0.5, calf: true }], [eg[3], { depth: 0.2, size: 0.95 }],
    ]);
    const lions = line(Lion, W * 0.9, [
      [lg[0], { depth: 0.74, size: 1, role: 'female' }], [lg[1], { depth: 0.62, size: 0.96, role: 'female' }],
      [lg[2], { depth: 0.82, size: 0.54, role: 'cub' }], [lg[3], { depth: 0.7, size: 1.14, role: 'male' }],
    ]);
    this.leopards = [
      new Leopard(this, { x: W * 0.3, depth: 0.9, size: 1.02 }),
      new Leopard(this, { x: -W * 0.28, depth: 0.58, size: 0.96 }),
    ];
    this.herds = [new Herd(this, elephants, eg), new Herd(this, lions, lg)];
    this.animals = [...elephants, ...lions, ...this.leopards];
    for (const a of this.animals) a.speed = a.base * 0.85;
  }

  /** 豹獨行：前方太近就放慢，被追近就加快。 */
  _solitude() {
    const [a, b] = this.leopards, span = this.view.w + EDGE * 2;
    let d = b.x - a.x; d -= Math.round(d / span) * span;
    const close = clamp(1 - Math.abs(d) / 520, 0, 1) * Math.sign(d);
    a.pace = 1 - close * 0.4; b.pace = 1 + close * 0.4;
  }

  update(dt) {
    this.time += dt;
    this.season.update(dt);
    this.weather.update(dt);
    this.scenery.update(dt);
    this.palette.update(this.season.wet, this.weather.weights, this.scenery.snow);
    this.climate.update(this.weather.weights, this.season.behavior);
    for (const h of this.herds) h.update(dt);
    this._solitude();
    for (const a of this.animals) a.update(dt);
    this.particles.update(dt);
    const sway = this.reducedMotion.matches ? 0 : Math.sin(this.time * 0.11) * 72 + this.pointer * 50;
    this.camera = approach(this.camera, sway, 1.4, dt);
  }

  draw() {
    const { ctx, view: v, scenery, weather, particles, camera } = this, k = v.scale * v.dpr;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    scenery.drawBack(ctx, camera);
    scenery.drawGround(ctx, camera);

    ctx.save(); ctx.translate(-camera, 0);
    particles.draw(ctx, true);
    // 畫家演算法：動物、樹、石、草排、龍捲風、閃電依地面 y 由遠到近
    const order = this._order; order.length = 0;
    for (const p of scenery.props()) order.push(p);
    for (const a of this.animals) order.push(a);
    if (weather.tornado.power > 0.02) order.push(weather.tornado);
    for (const b of weather.lightning.bolts) if (b.life > 0) order.push(b);
    order.sort((a, b) => a.sortY - b.sortY);
    for (const o of order) o.draw(ctx);
    scenery.drawFlowers(ctx);
    ctx.restore();

    const mist = weather.weights.heavy * 0.2 + weather.weights.snow * 0.13 + weather.weights.rain * 0.08 + weather.weights.tornado * 0.12;
    if (mist > 0.01) { ctx.fillStyle = this.palette.alpha('skyLow', mist); ctx.fillRect(0, 0, v.w, v.h); }
    scenery.drawFront(ctx, camera);

    ctx.save(); ctx.translate(-camera, 0);
    particles.draw(ctx, false);
    ctx.restore();
    weather.lightning.drawFlash(ctx, v, this.reducedMotion.matches);

    ctx.save(); ctx.translate(-camera, 0);
    if (this.debug) this._drawDebug(ctx);
    for (const a of this.animals) if (this.showMood || a.selected) drawMood(ctx, a, 1 / v.scale);
    ctx.restore();
  }

  _drawDebug(ctx) {
    const { weather, view } = this, t = weather.tornado;
    weather.lightning.drawDebug(ctx, view);
    if (t.power > 0.05 && t.target) {
      ctx.strokeStyle = '#ff5a3c'; ctx.lineWidth = 3; ctx.setLineDash([12, 9]);
      ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(t.target.x, t.target.groundY - 40); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  /** 螢幕座標 → 動物（取最前面的一隻）。 */
  pickAnimal(cssX, cssY) {
    const x = cssX / this.view.scale + this.camera, y = cssY / this.view.scale;
    let hit = null;
    for (const a of this.animals) {
      const top = a.groundY - a.lift + a.headPoint[1] * a.scale;
      if (x > a.x - a.back * 0.7 && x < a.x + a.front && y > top - 10 && y < a.groundY - a.lift + 26 && (!hit || a.depth > hit.depth)) hit = a;
    }
    if (hit) { for (const a of this.animals) a.selected = 0; hit.selected = 4; hit.mood = hit.currentMood(); }
    return hit;
  }

  /** 連續 3 秒低於 42 FPS 就降一級畫質（粒子量、草密度、像素比），保護低階裝置。 */
  measure(raw) {
    if (raw > 0.25) return; // 分頁切換造成的長間隔不列入
    this.fps = lerp(this.fps, 1 / Math.max(raw, 0.001), 0.06);
    this._slow = this.fps < 42 ? this._slow + raw : 0;
    if (this._slow > 3 && this.quality > 0.5) {
      this.quality -= 0.25; this.maxDpr = Math.max(1, this.maxDpr - 0.5); this._slow = 0;
      this.resize(...this._css);
    }
  }

  start() {
    let last = performance.now();
    const frame = (now) => {
      const raw = (now - last) / 1000; last = now;
      this.measure(raw);
      // dt 上限 50ms：從背景分頁回來時不會瞬間跳躍
      if (!this.paused) this.update(clamp(raw, 0, 0.05));
      this.draw();
      this.onFrame && this.onFrame(raw);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}

const world = new World(document.getElementById('scene'));
const ui = new UI(world);
window.savannah = world; // 供 DevTools 檢視
world.start();
