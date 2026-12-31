/* scenery.js — 視差背景、樹木、水塘、草浪。形狀只在 build() 產生一次，每幀僅換色與擺動 */
'use strict';

const blob = (path, x, y, rx, ry) => { path.moveTo(x + rx, y); path.ellipse(x, y, rx, ry, 0, 0, TAU); };

/** 金合歡（Acacia tortilis）：叉狀樹幹 + 傘狀平頂樹冠。原點在樹根。 */
class Acacia {
  constructor(rng, height, spread, perch = false) {
    this.height = height;
    this.spread = spread;
    this.phase = rng(TAU);
    this.trunk = new Path2D();
    this.dark = new Path2D();
    this.light = new Path2D();
    const h = height, s = spread, w = h * 0.047;

    if (perch) {
      // 可供豹攀爬：直立主幹 + 向右伸出的粗橫枝
      tube(this.trunk, [-4, 6, -1, -60, 0, -120, 4, -172, 16, -h * 0.66, 34, -h * 0.84], [23, 17, 15, 14, 10, 5], 8);
      tube(this.trunk, [2, -150, 26, -170, 84, -174, 158, -178, 196, -212, 206, -h * 0.84], [13, 12, 10.5, 9, 6, 3], 8);
      tube(this.trunk, [2, -168, -26, -h * 0.58, -74, -h * 0.7, -118, -h * 0.82], [11, 9, 6, 3], 8);
      tube(this.trunk, [-40, -h * 0.62, -40, -h * 0.72, -52, -h * 0.84], [6, 5, 3], 6);
      tube(this.trunk, [14, -h * 0.6, 58, -h * 0.72, 96, -h * 0.85], [8, 5, 3], 6);
    } else {
      const lean = rng(-0.08, 0.08) * h;
      tube(this.trunk, [0, 4, lean * 0.3, -h * 0.25, lean, -h * 0.46], [w * 1.2, w * 0.85, w * 0.8], 6);
      for (let i = 0; i < 4; i++) {
        const t = i / 3 - 0.5;
        tube(this.trunk, [lean, -h * 0.4, lean + t * s * 0.5, -h * 0.62, lean + t * s * 1.25, -h * 0.85], [w * 0.65, w * 0.45, w * 0.2], 6);
      }
    }
    // 樹冠由多層扁平葉團堆疊；底部平、上緣凹凸
    const layers = perch
      ? [[-86, -h * 0.82, 0.52, 1], [92, -h * 0.86, 0.6, 1], [0, -h * 0.95, 0.66, 1.05]]
      : [[-s * 0.3, -h * 0.84, 0.62, 0.9], [s * 0.32, -h * 0.87, 0.6, 0.9], [0, -h * 0.94, 0.72, 1]];
    for (const [cx, cy, k, tall] of layers) {
      const rx = s * k, ry = h * 0.062 * tall, n = 9;
      blob(this.dark, cx, cy, rx * 0.94, ry * 0.62);
      for (let i = 0; i < n; i++) {
        const t = (i / (n - 1)) * 2 - 1, fall = Math.sqrt(1 - t * t * 0.86);
        const r = rx * rng(0.17, 0.25);
        const x = cx + t * rx * 0.86, y = cy - ry * fall * rng(0.45, 0.85);
        blob(this.dark, x, y, r, ry * (0.5 + 0.5 * fall));
        blob(this.light, x - r * 0.1, y - ry * 0.34, r * 0.8, ry * (0.24 + 0.28 * fall));
      }
      for (let i = 0; i < 16; i++) { // 邊緣零碎小葉
        const t = rng(-1, 1);
        blob(this.dark, cx + t * rx * 1.04, cy - rng(-0.5, 1.5) * ry * (1 - Math.abs(t) * 0.6), rng(2, 5), rng(1.5, 3));
      }
    }
  }

  draw(ctx, x, y, scale, colors, sway) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(scale, scale);
    ctx.fillStyle = colors.trunk; ctx.fill(this.trunk);
    ctx.transform(1, 0, sway, 1, -sway * this.height * 0.4, 0); // 樹冠隨風剪切
    ctx.fillStyle = colors.dark; ctx.fill(this.dark);
    ctx.fillStyle = colors.light; ctx.fill(this.light);
    ctx.restore();
  }
}

/** 一排草：葉片資料平鋪在 Float32Array，每種色調合併為單一 path。 */
class GrassRow {
  constructor(depth, y, blades) { this.depth = depth; this.y = y; this.tones = blades.map((b) => new Float32Array(b)); }

  draw(ctx, time, wind, tall, styles, density) {
    for (let tone = 0; tone < this.tones.length; tone++) {
      const d = this.tones[tone], end = d.length;
      ctx.fillStyle = styles[tone];
      ctx.beginPath();
      for (let i = 0; i < end; i += 5) {
        if (density < 1 && frac(i * 0.1236) > density) continue; // 降畫質時均勻抽掉部分草葉
        const x = d[i], y = d[i + 1], h = d[i + 2] * tall, w = d[i + 4];
        // 風以行進波的形式掃過草原，疊上每根草自己的顫動
        const gust = Math.sin(time * 1.5 - x * 0.006) * 0.5 + 0.5;
        const bend = h * (d[i + 3] + wind * (0.18 + gust * 0.62) + Math.sin(time * (2.1 + wind * 3) + x * 0.35) * (0.05 + wind * 0.07));
        const drop = Math.min(h * 0.45, Math.abs(bend) * 0.32);
        ctx.moveTo(x - w, y);
        ctx.quadraticCurveTo(x - w * 0.6 + bend * 0.3, y - h * 0.6, x + bend, y - h + drop);
        ctx.quadraticCurveTo(x + w * 0.9 + bend * 0.3, y - h * 0.55, x + w, y);
      }
      ctx.fill();
    }
  }
}

class Scenery {
  constructor(world) {
    this.world = world;
    this.puddle = 0;           // 地面積水量 0~1
    this.snow = 0;             // 積雪量 0~1
    this.rainbow = 0;
    this.time = 0;
    this.styleVersion = -1;
    this.styles = {};
  }

  build() {
    const v = this.world.view, rng = seeded(20260), W = v.w, hz = v.horizon;
    const far = Math.min(1, hz / 520); // 天空較矮時（小型嵌入）等比縮小遠景
    const L = -260, R = W + 260;

    /* 吉力馬札羅式的平頂雪山 */
    const mx = W * 0.3, mh = 225 * far, mw = 640;
    const m = this.mount = new Path2D();
    m.moveTo(mx - mw, hz + 6);
    m.bezierCurveTo(mx - mw * 0.55, hz - mh * 0.16, mx - mw * 0.34, hz - mh * 0.7, mx - 120, hz - mh * 0.97);
    m.quadraticCurveTo(mx - 60, hz - mh * 1.06, mx, hz - mh * 0.99);
    m.quadraticCurveTo(mx + 60, hz - mh * 1.05, mx + 112, hz - mh * 0.95);
    m.bezierCurveTo(mx + mw * 0.32, hz - mh * 0.66, mx + mw * 0.42, hz - mh * 0.42, mx + mw * 0.52, hz - mh * 0.43);
    m.lineTo(mx + mw * 0.57, hz - mh * 0.52); m.lineTo(mx + mw * 0.63, hz - mh * 0.4);
    m.bezierCurveTo(mx + mw * 0.8, hz - mh * 0.2, mx + mw, hz - mh * 0.06, mx + mw * 1.3, hz + 6);
    m.closePath();
    const c = this.cap = new Path2D();
    c.moveTo(mx - 168, hz - mh * 0.84);
    c.quadraticCurveTo(mx - 138, hz - mh * 0.95, mx - 120, hz - mh * 0.97);
    c.quadraticCurveTo(mx - 60, hz - mh * 1.06, mx, hz - mh * 0.99);
    c.quadraticCurveTo(mx + 60, hz - mh * 1.05, mx + 112, hz - mh * 0.95);
    c.quadraticCurveTo(mx + 140, hz - mh * 0.88, mx + 160, hz - mh * 0.8);
    for (let i = 0; i < 9; i++) { // 冰河鋸齒
      const x0 = mx + 160 - i * 36;
      c.lineTo(x0 - 14, hz - mh * (0.9 - rng(0.02)));
      c.lineTo(x0 - 30, hz - mh * (i % 2 ? rng(0.68, 0.76) : rng(0.8, 0.86)));
    }
    c.closePath();

    this.hillFar = this._ridge(rng, L, R, hz, 46 * far, 330, 3);
    this.hillNear = this._ridge(rng, L, R, hz + 4, 24 * far, 210, 9);

    /* 地平線上的樹群剪影 */
    this.treeLine = new Path2D();
    for (let x = L; x < R; x += rng(26, 120)) {
      const s = rng(0.5, 1.25) * (0.7 + far * 0.3), h = 34 * s, w = 30 * s;
      this.treeLine.rect(x - 1.2 * s, hz - h * 0.8, 2.4 * s, h);
      blob(this.treeLine, x, hz - h, w, h * 0.15);
      blob(this.treeLine, x - w * 0.2, hz - h * 1.13, w * 0.62, h * 0.13);
      if (rng() > 0.5) blob(this.treeLine, x + w * 0.9, hz + 1, w * 0.7, 5 * s);
    }
    this.midTrees = [0.04, 0.42, 0.58, 0.95].map((t) => ({
      x: W * t + rng(-30, 30), y: hz + rng(8, 16), s: rng(0.85, 1.15) * (0.55 + far * 0.45), tree: new Acacia(rng, 150, 92),
    }));

    /* 雲 */
    this.clouds = [];
    for (let i = 0; i < 7; i++) {
      const p = new Path2D(), n = 5 + (rng(3) | 0), w = rng(80, 150);
      for (let k = 0; k < n; k++) {
        const t = (k / (n - 1)) * 2 - 1, r = (1 - t * t * 0.75) * rng(26, 44);
        blob(p, t * w, -r * 0.55, r * 1.35, r);
      }
      p.moveTo(-w * 1.15, 0); p.ellipse(0, 0, w * 1.25, 12, 0, 0, TAU);
      this.clouds.push({ x: rng(L, R), y: hz * rng(0.12, 0.62), s: rng(0.5, 1.15) * (0.6 + far * 0.4), v: rng(4, 11), path: p });
    }
    /* 雨雲層：晴天時藏在畫面上緣外，變天時整片壓下 */
    this.deckH = Math.min(230, hz * 0.36);
    this.decks = [0, 1].map((row) => {
      const p = new Path2D();
      p.rect(L - 100, -420, R - L + 200, 420 + this.deckH * (row ? 0.3 : 0.55));
      for (let x = L - 100; x < R + 100; x += rng(42, 96)) {
        const r = rng(34, 104);
        blob(p, x, this.deckH * (row ? 0.3 : 0.56) + rng(-8, 10), r, Math.min(r * 0.62, this.deckH * 0.42));
      }
      return p;
    });

    /* 地面筆觸：越近越大 */
    const dabs = (n, tone) => {
      const p = new Path2D();
      for (let i = 0; i < n; i++) {
        const t = Math.pow(rng(), 1.3), y = hz + 6 + t * (v.h - hz), k = 0.25 + t * 1.1;
        blob(p, rng(L, R), y, rng(30, 130) * k, rng(1.6, 5) * k * (tone ? 0.8 : 1));
      }
      return p;
    };
    this.dabsDark = dabs(90, 0); this.dabsLight = dabs(90, 1); this.snowDabs = dabs(120, 0);

    /* 水塘、積水 */
    this.pool = { x: W * 0.5, y: v.groundY(0.47), rx: Math.min(225, W * 0.18), ry: 27 };
    this.puddles = [];
    for (let i = 0; i < 11; i++) {
      const d = 0.08 + (i / 10) * 0.98;
      this.puddles.push({ x: W * frac(i * 0.382 + 0.13), y: v.groundY(d), rx: rng(38, 84) * (0.7 + d * 0.6), ry: rng(6, 10) * (0.7 + d * 0.6), rate: rng(0.7, 1.3) });
    }

    /* 前景可攀爬的大樹、石堆、蟻塚 */
    const treeDepth = 0.4;
    this.tree = { x: W * 0.775, y: v.groundY(treeDepth), depth: treeDepth, s: v.depthScale(treeDepth), art: new Acacia(rng, 372, 205, true) };
    this.rocks = [[0.125, 0.12, 1.1], [0.9, 0.2, 0.8]].map(([t, d, s]) => ({ x: W * t, y: v.groundY(d), depth: d, s: s * v.depthScale(d) }));

    /* 草 */
    this.rows = [];
    const rows = 7;
    for (let r = 0; r < rows; r++) {
      const depth = r / (rows - 1) * 1.08, blades = [[], []];
      const k = 0.55 + depth * 0.75;
      for (let x = L; x < R; x += rng(26, 74)) {
        const y = v.groundY(depth) + rng(-9, 9) * k;
        const pdx = (x - this.pool.x) / (this.pool.rx + 14), pdy = (y - this.pool.y) / (this.pool.ry + 12);
        if (pdx * pdx + pdy * pdy < 1) continue;
        const n = 4 + (rng(5) | 0), size = rng(0.7, 1.25);
        for (let b = 0; b < n; b++) {
          const o = (b / (n - 1)) * 2 - 1;
          blades[rng() > 0.45 ? 1 : 0].push(x + o * 9 * k, y + rng(2), rng(17, 34) * k * size * (1 - Math.abs(o) * 0.3), o * 0.38, rng(1.2, 2.1) * k);
        }
      }
      this.rows.push(new GrassRow(depth, v.groundY(depth), blades));
    }
    this.flowers = [];
    for (let i = 0; i < 90; i++) { const d = rng(1.05); this.flowers.push([rng(L, R), v.groundY(d) - rng(8, 20) * (0.6 + d * 0.6), rng(1.6, 3) * (0.6 + d * 0.6)]); }

    /* 近景草叢：兩側高、中間低，形成畫框 */
    const front = [[], []];
    for (let x = L; x < R; x += rng(7, 17)) {
      const e = Math.min(1.1, Math.abs((x / W) * 2 - 1)), h = v.inset * 0.72 + rng(10, 34) + Math.pow(e, 3) * rng(30, 125);
      front[rng() > 0.6 ? 1 : 0].push(x, v.h + 6, h, rng(-0.22, 0.22), rng(2.6, 5));
    }
    this.front = new GrassRow(2, v.h, front);

    this.birds = [0, 1].map((f) => ({
      x: rng(-200, W), y: hz * (0.26 + f * 0.2), v: 34 + f * 14, s: (0.8 + f * 0.35) * (0.7 + far * 0.3),
      list: Array.from({ length: 6 + f * 2 }, (_, i) => [-Math.ceil(i / 2) * rng(24, 30), (i % 2 ? 1 : -1) * Math.ceil(i / 2) * rng(9, 13), rng(TAU)]),
    }));
    this.styleVersion = -1;
  }

  _ridge(rng, L, R, base, amp, wave, seed) {
    const p = new Path2D();
    p.moveTo(L, base + 40);
    for (let x = L; x <= R + 20; x += 20) {
      const n = Math.sin(x / wave + seed) * 0.5 + Math.sin(x / (wave * 0.43) + seed * 2.1) * 0.3 + Math.sin(x / (wave * 0.17) + seed) * 0.12;
      p.lineTo(x, base - amp * (0.75 + n));
    }
    p.lineTo(R + 20, base + 40); p.closePath();
    return p;
  }

  /** 該地面座標是否為水面（水塘或已形成的積水）。 */
  waterAt(x, y) {
    const p = this.pool, k = this.poolScale || 1;
    let dx = (x - p.x) / (p.rx * k), dy = (y - p.y) / (p.ry * k);
    if (dx * dx + dy * dy < 1) return true;
    if (this.puddle < 0.15) return false;
    for (const q of this.puddles) {
      const s = this._puddleSize(q);
      if (s <= 0) continue;
      dx = (x - q.x) / (q.rx * s); dy = (y - q.y) / (q.ry * s);
      if (dx * dx + dy * dy < 1) return true;
    }
    return false;
  }
  _puddleSize(q) { return clamp(this.puddle * 1.5 * q.rate - 0.18, 0, 1.15); }

  update(dt) {
    const w = this.world.weather, wet = this.world.season.wet, view = this.world.view;
    this.time += dt;
    // 積水與積雪都有慣性：下雨慢慢積、放晴慢慢乾（乾季乾得更快）
    const rain = w.weights.rain * 0.6 + w.weights.heavy + w.weights.thunder * 0.7;
    this.puddle = approach(this.puddle, Math.min(1, rain), rain > this.puddle ? 0.22 : lerp(0.11, 0.05, wet), dt);
    const snowing = w.weights.snow * w.strength;
    this.snow = approach(this.snow, Math.min(1, snowing * 1.15), snowing > this.snow ? 0.4 : 0.5, dt);
    this.rainbow = approach(this.rainbow, w.weights.sunny * smooth((this.puddle - 0.12) * 2.4), 0.8, dt);
    this.poolScale = lerp(0.86, 1.12, wet) + this.puddle * 0.06;
    const span = view.w + 640;
    for (const c of this.clouds) {
      c.x += c.v * (1 + w.wind * 5) * dt;
      if (c.x > view.w + 320) c.x -= span;
    }
    for (const b of this.birds) {
      b.x += b.v * (1 + w.weights.tornado) * dt;
      if (b.x > view.w + 420) b.x = -300;
    }
  }

  _refreshStyles(ctx) {
    const p = this.world.palette, v = this.world.view, s = this.styles;
    if (this.styleVersion === p.version) return;
    this.styleVersion = p.version;
    const linear = (x0, y0, x1, y1, stops) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; };
    s.sky = linear(0, 0, 0, v.horizon + 10, [[0, p.css.skyTop], [0.55, p.css.skyMid], [1, p.css.skyLow]]);
    s.cloud = linear(0, -56, 0, 14, [[0, p.css.cloudLight], [0.45, p.css.cloudLight], [1, p.css.cloudShade]]);
    s.deckBack = linear(0, 0, 0, this.deckH, [[0, p.css.cloudShade], [1, p.css.cloudLight]]);
    s.deckFront = linear(0, -20, 0, this.deckH * 0.66, [[0, p.css.skyTop], [0.5, p.css.cloudShade], [1, p.css.cloudLight]]);
    s.haze = linear(0, v.horizon - 120, 0, v.horizon + 30, [[0, p.alpha('skyLow', 0)], [0.8, p.alpha('skyLow', 0.72)], [1, p.alpha('skyLow', 0)]]);
    s.ground = linear(0, v.horizon, 0, v.h, [[0, p.css.plain], [0.1, p.css.groundFar], [0.5, p.css.groundMid], [1, p.css.groundNear]]);
    s.water = linear(0, -1, 0, 1, [[0, p.css.water], [0.55, p.css.water], [1, p.css.waterLight]]);
    s.mount = linear(0, v.horizon - 220, 0, v.horizon, [[0, p.css.mount], [1, p.css.hillFar]]);
    s.grass = [p.css.grassDark, p.css.grassLight];
    s.front = [p.css.fg, p.css.grassDark];
    s.tree = { trunk: p.css.trunk, dark: p.css.canopyDark, light: p.css.canopyLight };
    const mix = (a, b, t) => Palette.str(p.rgb[a].map((x, i) => lerp(x, p.rgb[b][i], t)));
    s.midTree = { trunk: mix('trunk', 'skyLow', 0.3), dark: mix('canopyDark', 'skyLow', 0.24), light: mix('canopyLight', 'skyLow', 0.2) };
    s.treeLine = mix('canopyDark', 'skyLow', 0.42);
    s.rock = linear(0, -46, 0, 0, [[0, mix('hillFar', 'cap', 0.3)], [1, mix('trunk', 'soil', 0.5)]]);
  }

  /* 太陽位置隨季節移動：乾季低垂巨大、濕季高掛 */
  sun() {
    const v = this.world.view, wet = this.world.season.wet, k = Math.min(1, v.horizon / 520);
    return { x: v.w * lerp(0.6, 0.68, wet), y: v.horizon - lerp(120, 330, wet) * k, r: lerp(66, 42, wet) * (0.6 + k * 0.4) };
  }

  drawBack(ctx, cam) {
    this._refreshStyles(ctx);
    const v = this.world.view, s = this.styles, p = this.world.palette, w = this.world.weather, W = v.w;
    ctx.fillStyle = s.sky; ctx.fillRect(0, 0, W, v.horizon + 12);

    const sunAlpha = w.weights.sunny + w.weights.snow * 0.3 + w.weights.tornado * 0.25 + w.weights.rain * 0.08;
    if (sunAlpha > 0.01) {
      const u = this.sun(), x = u.x - cam * 0.03, glowR = u.r * 7;
      const g = ctx.createRadialGradient(x, u.y, u.r * 0.6, x, u.y, glowR);
      g.addColorStop(0, p.alpha('glow', 0.85)); g.addColorStop(0.3, p.alpha('glow', 0.32)); g.addColorStop(1, p.alpha('glow', 0));
      ctx.globalAlpha = Math.min(1, sunAlpha);
      ctx.fillStyle = g; ctx.fillRect(x - glowR, u.y - glowR, glowR * 2, glowR * 2);
      ctx.fillStyle = p.css.sun; ctx.beginPath(); ctx.arc(x, u.y, u.r, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (this.rainbow > 0.01) this._drawRainbow(ctx, cam);

    ctx.fillStyle = s.cloud;
    const thin = 1 - Math.max(w.cover - 0.4, 0) * 0.8;
    for (const c of this.clouds) {
      ctx.save(); ctx.translate(c.x - cam * 0.08, c.y); ctx.scale(c.s, c.s);
      ctx.globalAlpha = 0.88 * thin; ctx.fill(c.path); ctx.restore();
    }
    this._drawBirds(ctx, cam, Math.max(w.weights.sunny, w.weights.tornado * 0.6));

    ctx.save(); ctx.translate(-cam * 0.06, 0);
    ctx.fillStyle = s.mount; ctx.fill(this.mount);
    ctx.fillStyle = p.css.cap; ctx.fill(this.cap);
    ctx.restore();

    if (w.cover > 0.01) {
      const lift = (1 - smooth(w.cover)) * (this.deckH * 1.3 + 40);
      ctx.save(); ctx.translate(Math.sin(this.time * 0.05) * 60 - cam * 0.1, -lift); ctx.fillStyle = s.deckBack; ctx.fill(this.decks[0]); ctx.restore();
      ctx.save(); ctx.translate(Math.sin(this.time * 0.08 + 2) * 80 - cam * 0.16, -lift * 1.25); ctx.fillStyle = s.deckFront; ctx.fill(this.decks[1]); ctx.restore();
    }

    ctx.save(); ctx.translate(-cam * 0.14, 0); ctx.fillStyle = p.css.hillFar; ctx.fill(this.hillFar); ctx.restore();
    ctx.save(); ctx.translate(-cam * 0.24, 0); ctx.fillStyle = p.css.hillNear; ctx.fill(this.hillNear); ctx.restore();
    ctx.fillStyle = s.haze; ctx.fillRect(0, v.horizon - 120, W, 150);
    ctx.save(); ctx.translate(-cam * 0.36, 0); ctx.fillStyle = s.treeLine; ctx.fill(this.treeLine); ctx.restore();
  }

  _drawRainbow(ctx, cam) {
    const v = this.world.view, R = v.horizon * 0.92;
    const colors = ['235,96,84', '244,160,72', '247,222,110', '120,196,120', '92,160,220', '140,110,196'];
    ctx.lineWidth = R * 0.022;
    colors.forEach((c, i) => {
      ctx.strokeStyle = `rgba(${c},${(this.rainbow * 0.34).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(v.w * 0.3 - cam * 0.05, v.horizon + R * 0.12, R - i * R * 0.022, Math.PI, TAU); ctx.stroke();
    });
  }

  _drawBirds(ctx, cam, alpha) {
    if (alpha < 0.02) return;
    ctx.globalAlpha = alpha * 0.75; ctx.strokeStyle = this.world.palette.css.trunk; ctx.lineCap = 'round';
    for (const f of this.birds) {
      ctx.lineWidth = 2 * f.s; ctx.beginPath();
      for (const b of f.list) {
        const x = f.x + b[0] * f.s - cam * 0.1, y = f.y + b[1] * f.s + Math.sin(this.time * 0.8 + b[2]) * 4;
        const beat = Math.sin(this.time * 7 + b[2]) * 6 * f.s, a = 10 * f.s;
        ctx.moveTo(x - a, y - beat); ctx.quadraticCurveTo(x - a * 0.4, y - beat * 0.5 - 2, x, y);
        ctx.quadraticCurveTo(x + a * 0.4, y - beat * 0.5 - 2, x + a, y - beat);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.lineCap = 'butt';
  }

  drawGround(ctx, cam) {
    const v = this.world.view, s = this.styles, p = this.world.palette, sway = this.world.weather.wind;
    ctx.fillStyle = s.ground; ctx.fillRect(0, v.horizon, v.w, v.h - v.horizon);
    ctx.save(); ctx.translate(-cam * 0.55, 0);
    for (const t of this.midTrees) t.tree.draw(ctx, t.x, t.y, t.s, s.midTree, Math.sin(this.time * 1.1 + t.tree.phase) * (0.008 + sway * 0.05) + sway * 0.05);
    ctx.restore();

    ctx.save(); ctx.translate(-cam, 0);
    ctx.globalAlpha = 0.3; ctx.fillStyle = p.css.groundNear; ctx.fill(this.dabsDark);
    ctx.globalAlpha = 0.34; ctx.fillStyle = p.css.grassLight; ctx.fill(this.dabsLight);
    if (this.snow > 0.02) { ctx.globalAlpha = this.snow * 0.75; ctx.fillStyle = '#f6f9ff'; ctx.fill(this.snowDabs); }
    ctx.globalAlpha = 1;
    this._drawPool(ctx);
    if (this.puddle > 0.12) {
      for (const q of this.puddles) {
        const k = this._puddleSize(q);
        if (k <= 0) continue;
        ctx.save(); ctx.translate(q.x, q.y);
        ctx.fillStyle = p.alpha('soil', 0.45); ctx.beginPath(); ctx.ellipse(0, 0, q.rx * k + 6, q.ry * k + 3, 0, 0, TAU); ctx.fill();
        ctx.scale(q.rx * k, q.ry * k); ctx.fillStyle = s.water;
        ctx.beginPath(); ctx.ellipse(0, 0, 1, 1, 0, 0, TAU); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  _drawPool(ctx) {
    const q = this.pool, k = this.poolScale, p = this.world.palette, s = this.styles;
    ctx.save(); ctx.translate(q.x, q.y);
    ctx.fillStyle = p.css.soil; ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.ellipse(-6, 2, q.rx * k + 26, q.ry * k + 12, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.ellipse(0, -1, q.rx * k + 10, q.ry * k + 6, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.save(); ctx.scale(q.rx * k, q.ry * k); ctx.fillStyle = s.water; ctx.beginPath(); ctx.ellipse(0, 0, 1, 1, 0, 0, TAU); ctx.fill(); ctx.restore();
    // 粼粼波光
    ctx.strokeStyle = p.css.waterLight; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.globalAlpha = 0.6; ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = i * 2.4, r = 0.25 + frac(i * 0.37) * 0.6, x = Math.cos(a) * q.rx * k * r, y = Math.sin(a) * q.ry * k * r;
      const len = 8 + 14 * (0.5 + 0.5 * Math.sin(this.time * 1.3 + i * 1.7));
      ctx.moveTo(x - len, y); ctx.lineTo(x + len, y);
    }
    ctx.stroke(); ctx.globalAlpha = 1; ctx.lineCap = 'butt';
    ctx.restore();
  }

  /** 依深度插入動物之間的物件（樹、石頭、草排），由主迴圈排序後呼叫。 */
  props() {
    if (this._props && this._propsFor === this.rows) return this._props;
    const list = [], self = this;
    list.push({ sortY: this.tree.y, draw: (ctx) => self._drawTree(ctx) });
    for (const r of this.rocks) list.push({ sortY: r.y, draw: (ctx) => self._drawRock(ctx, r) });
    for (const row of this.rows) {
      list.push({ sortY: row.y + 4, draw: (ctx) => row.draw(ctx, self.time, self.world.weather.wind, lerp(0.86, 1.18, self.world.season.wet), self.styles.grass, self.world.quality) });
    }
    this._props = list; this._propsFor = this.rows;
    return list;
  }

  _drawTree(ctx) {
    const t = this.tree, wind = this.world.weather.wind;
    this.shadow(ctx, t.x + 20, t.y + 2, 150 * t.s, 13 * t.s);
    t.art.draw(ctx, t.x, t.y, t.s, this.styles.tree, Math.sin(this.time * 1.2) * (0.006 + wind * 0.03) + wind * 0.035);
  }

  _drawRock(ctx, r) {
    this.shadow(ctx, r.x + 4, r.y, 70 * r.s, 8 * r.s);
    ctx.save(); ctx.translate(r.x, r.y); ctx.scale(r.s, r.s);
    ctx.fillStyle = this.styles.rock;
    ctx.beginPath(); ctx.moveTo(-64, 3); ctx.lineTo(-56, -20); ctx.quadraticCurveTo(-44, -38, -22, -40); ctx.lineTo(2, -34); ctx.lineTo(16, -16); ctx.lineTo(20, 3); ctx.closePath();
    ctx.moveTo(6, 3); ctx.lineTo(12, -18); ctx.quadraticCurveTo(30, -30, 46, -20); ctx.lineTo(60, 3); ctx.closePath(); ctx.fill();
    ctx.fillStyle = this.world.palette.alpha('cap', 0.35);
    ctx.beginPath(); ctx.moveTo(-54, -20); ctx.quadraticCurveTo(-44, -36, -22, -38); ctx.lineTo(0, -33); ctx.quadraticCurveTo(-28, -30, -54, -20); ctx.fill();
    ctx.restore();
  }

  shadow(ctx, x, y, rx, ry) {
    ctx.fillStyle = this.world.palette.alpha('fg', 0.26);
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();
  }

  drawFlowers(ctx) {
    const a = this.world.season.wet * (1 - this.snow);
    if (a < 0.02) return;
    ctx.globalAlpha = a;
    const tones = ['#fff6da', '#f6b93b', '#e8718d'];
    for (let t = 0; t < 3; t++) {
      ctx.fillStyle = this.world.palette.coat(hex(tones[t]), 0.8);
      ctx.beginPath();
      for (let i = t; i < this.flowers.length; i += 3) {
        const f = this.flowers[i], x = f[0] + Math.sin(this.time * 1.5 - f[0] * 0.006) * 3;
        ctx.moveTo(x + f[2], f[1]); ctx.arc(x, f[1], f[2], 0, TAU);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawFront(ctx, cam) {
    ctx.save(); ctx.translate(-cam * 1.35, 0);
    this.front.draw(ctx, this.time, this.world.weather.wind * 0.8, lerp(0.92, 1.06, this.world.season.wet), this.styles.front, 1);
    ctx.restore();
  }
}
