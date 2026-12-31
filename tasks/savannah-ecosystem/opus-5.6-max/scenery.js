'use strict';
/* ==========================================================================
 * scenery.js — 場景組成與動態
 *   天空（漸層、星空、日月、雲、彩虹）→ 遠山 → 丘陵 → 草原 → 水塘 / 積水
 *   → 依深度排序的樹、岩石、草叢（與動物交錯）→ 前景草影
 *
 * 靜態細節由 painters.js 預先畫進離屏畫布；這裡處理每幀會變的部分：
 * 視差位移、季節與積雪的交叉淡化、隨風搖曳、水位、倒影。
 * ========================================================================== */
(() => {
  const { TAU, clamp, lerp, damp, smooth, mod, Rng, css, hex, mixRGB, makeSprite, drawSprite } = SV;
  const { blob } = SV.rig;
  const P = SV.paint;

  const PAD = 44; // 各層左右多畫的寬度，容納視差位移
  const TUFT = { w: 44, h: 38, cols: 6, kinds: ['dry', 'wet', 'snow'], haze: [0.5, 0.22, 0] };
  const FG_DRY = hex('#1e130b');
  const FG_WET = hex('#101b10');
  const DECKS = [[7, 0, 1], [13, -0.26, 0.82]]; // 兩層雨雲：速度、垂直位置、縮放

  class Scenery {
    constructor(view) {
      this.view = view;
      this.camAim = 0;
      this.pointer = 0;
      this.sway = true;
      this.trees = [];
      this.rustlers = [];
      this.spot = { x: 0, y: 0, s: 1 };
      this.fg = [0, 0, 0];
      this.pondLevel = 0.6;
      this.drift = 0; // 風吹過的累積距離；逐幀累加，風速改變時雲才不會瞬移
      this.groundWater = 0;
      this.tornado = null; // 由主程式指定，草木會朝它傾倒
      this.sparse = false; // 低畫質時草叢減半
      this.build();
    }

    // ================================================================
    // 建構：只在載入與視窗尺寸改變時執行
    // ================================================================
    build() {
      const { view } = this;
      const px = Math.min(view.scale * view.ratio, 3.4);
      this.res = px;
      const W = view.W + PAD * 2;
      const k = clamp(view.horizon / 275, 0.6, 1.3);
      const seeded = (n) => new Rng(n);

      const pair = (w, h, ax, ay, res, paint) => ({
        dry: makeSprite(w, h, ax, ay, res, (g) => paint(g, P.TONES.dry)),
        wet: makeSprite(w, h, ax, ay, res, (g) => paint(g, P.TONES.wet)),
      });
      this.far = pair(W, 162 * k + 12, 0, 162 * k, px * 0.85, (g, T) => P.mountains(g, W, k, T, seeded(11)));
      this.far.snow = makeSprite(W, 162 * k + 12, 0, 162 * k, px * 0.85, (g) => P.mountainSnow(g, W, k));
      this.hills = pair(W, 74 * k + 14, 0, 74 * k, px, (g, T) => P.hills(g, W, k, T, seeded(23)));
      const gh = view.band + view.dock + 4;
      this.ground = pair(W, gh, 0, 1, px, (g, T) => {
        P.ground(g, W, view, T, seeded(37));
        if (T === P.TONES.wet) P.flowers(g, W, view, seeded(41));
      });
      this.ground.snow = makeSprite(W, gh, 0, 1, px, (g) => P.groundSnow(g, W, view, seeded(43)));

      this.buildTufts(px);
      this.acacia = {
        trunk: makeSprite(360, 280, 160, 268, px * 1.05, (g) => P.acaciaTrunk(g, seeded(5))),
        ...pair(390, 130, 182, 278, px * 1.05, (g, T) => P.acaciaCanopy(g, T, seeded(8))),
        snow: makeSprite(390, 170, 182, 278, px, (g) => P.acaciaSnow(g, seeded(14))),
      };
      this.baobab = {
        trunk: makeSprite(200, 200, 100, 188, px, (g) => P.baobabTrunk(g, seeded(17))),
        leaves: makeSprite(200, 90, 100, 190, px, (g) => P.baobabLeaves(g, P.TONES.wet, seeded(19))),
        snow: makeSprite(200, 90, 100, 190, px, (g) => P.baobabSnow(g, seeded(20))),
      };
      this.kopje = pair(230, 90, 115, 78, px, (g, T) => P.kopje(g, T, seeded(29)));
      this.kopje.snow = makeSprite(230, 90, 115, 78, px, (g) => P.kopjeSnow(g, seeded(31)));
      this.mound = pair(60, 74, 30, 66, px, (g, T) => P.mound(g, T));
      this.reeds = pair(76, 62, 38, 56, px, (g, T) => P.reeds(g, T, seeded(47)));

      this.buildSky(px, k);
      this.layout(k);
    }

    buildTufts(px) {
      const { w, h, cols, kinds, haze } = TUFT;
      const s = px * 1.1;
      const cw = Math.ceil(w * s);
      const ch = Math.ceil(h * s);
      const canvas = document.createElement('canvas');
      canvas.width = cw * cols;
      canvas.height = ch * kinds.length * haze.length;
      const g = canvas.getContext('2d');
      kinds.forEach((kind, ki) => haze.forEach((hz, hi) => {
        for (let c = 0; c < cols; c++) {
          g.setTransform(cw / w, 0, 0, ch / h, cw * (c + 0.5), ch * (ki * haze.length + hi) + (ch / h) * (h - 4));
          g.save();
          g.beginPath();
          g.rect(-w / 2, -(h - 4), w, h);
          g.clip(); // 避免相鄰格子互相滲色
          P.tuft(g, kind, hz, new Rng(1000 + c * 17));
          g.restore();
        }
      }));
      this.atlas = { canvas, cw, ch };
    }

    buildSky(px, k) {
      const { view } = this;
      const res = px * 0.7;
      const rng = new Rng(61);
      const shapes = [[210, 62], [150, 46], [270, 72], [120, 34], [190, 50], [240, 58]];
      this.cloudArt = shapes.map(([w, h], i) => {
        const paint = (tones) => makeSprite(w * 1.1, h * 1.5, w * 0.55, h * 1.36, res, (g) => P.cloud(g, w, h, tones, new Rng(70 + i)));
        return { fair: paint(P.CLOUD_TONES.fair), storm: paint(P.CLOUD_TONES.storm), w };
      });
      if (!this.clouds) {
        // 雲的位置只建立一次；縮放視窗時沿用，不會整片跳動
        // rank 為浮現門檻：前 5 朵晴天就在，其餘等雲量升高才出現（刻意避開晴天雲量，免得有雲半隱半現）
        this.clouds = Array.from({ length: 13 }, (_, i) => ({
          art: i % 6, at: (i * 0.381 + rng.range(0, 0.06)) % 1, high: rng.range(0.1, 0.62),
          s: rng.range(0.62, 1.12), rank: i < 5 ? 0.03 + i * 0.045 : 0.5 + (i - 5) * 0.05, v: rng.range(5, 12),
        }));
      }
      this.deckW = 760;
      this.deck = makeSprite(this.deckW, 170, 0, 0, Math.min(1.2, res * 0.6), (g) => P.deck(g, this.deckW, 170, new Rng(83)));
      this.stars = makeSprite(view.W, view.horizon, 0, 0, Math.min(px, 1.6), (g) => {
        const r = new Rng(97);
        for (let i = 0; i < 230; i++) {
          g.fillStyle = `rgba(255,${230 + r.range(0, 25) | 0},${205 + r.range(0, 50) | 0},${r.range(0.35, 1).toFixed(2)})`;
          g.beginPath();
          g.arc(r.range(0, view.W), r.range(0, view.horizon), r.range(0.4, 1.3), 0, TAU);
          g.fill();
        }
      });
      if (!this.sunGlow) {
        this.sunGlow = makeSprite(256, 256, 128, 128, 1, (g) => P.glow(g, 128, '255,226,160'));
        this.shade = makeSprite(256, 256, 128, 128, 1, (g) => P.glow(g, 128, '30,22,16'));
        this.rays = makeSprite(520, 520, 260, 260, 1, (g) => P.rays(g, 260, new Rng(3)));
      }
      this.skyK = k;
    }

    /** 擺放樹、岩石、水塘與草叢 */
    layout(k) {
      const { view } = this;
      const { W } = view;
      const rng = new Rng(131);
      const props = [];
      const guests = this.trees.map((t) => t.guest);

      const ry = clamp(view.band * 0.078, 13, 26);
      const rx = clamp(W * 0.155, 96, 190);
      this.pond = {
        x: W * 0.575, z: 0.3, rx, ry, bankZ: 0.16,
        noise: Array.from({ length: 16 }, () => rng.range(0.9, 1.08)),
        xs: new Float32Array(16), ys: new Float32Array(16),
        cracks: Array.from({ length: 34 }, () => {
          const a = rng.range(0, TAU);
          const r = rng.range(0.74, 1.16);
          return [a, r, rng.range(-0.5, 0.5), rng.range(5, 15)];
        }),
      };

      // 可攀爬的金合歡：climb 的數值對應 painters.js 中那根水平粗枝
      const climb = { limb: 126, lean: 7, perch: 47, slope: 0.13 };
      this.trees = [
        { x: W * 0.205, z: 0.52, k: 1.12, climb },
        { x: W * 0.84, z: 0.5, k: 0.86, climb },
      ].map((t, i) => ({ ...t, s: view.laneScale(t.z) * t.k * clamp(k, 0.72, 1), guest: guests[i] || null, seed: i * 2.1 }));
      for (const t of this.trees) {
        if (t.guest) t.guest.tree = t; // 重建後，樹上的豹改指向新的樹
        props.push({ z: t.z, draw: (c, e) => this.drawTree(c, e, t) });
      }

      const add = (z, draw) => props.push({ z, draw });
      add(0.0, (c, e) => this.drawBaobab(c, e, W * 0.45, 0.0, 0.72 * clamp(k, 0.75, 1.1)));
      add(0.012, (c, e) => this.blend(c, e, this.kopje, W * 0.345 - view.parallax(0.01), view.laneY(0.012), 0.86 * clamp(k, 0.75, 1)));
      add(0.47, (c, e) => this.blend(c, e, this.mound, W * 0.71 - view.parallax(0.47), view.laneY(0.47), 0.94 * view.laneScale(0.47)));
      for (const [dx, z, s] of [[-1.02, 0.31, 0.95], [-0.84, 0.36, 0.8], [0.9, 0.34, 1], [1.08, 0.29, 0.8]]) {
        const x = this.pond.x + dx * rx;
        add(z, (c, e) => this.drawReeds(c, e, x, z, s * 0.82));
      }

      // 草叢：越近越大越疏，避開水面；列數隨地面高度增減，小尺寸預覽時草才不會淹沒動物
      const rows = Math.round(clamp(view.band / 22, 7, 18));
      for (let r = 0; r < rows; r++) {
        const z0 = Math.pow(r / (rows - 1), 0.9) * 1.04;
        const s = view.laneScale(z0);
        const gap = lerp(20, 27, z0) * s;
        for (let x = -PAD + rng.range(0, gap); x < W + PAD; x += gap * rng.range(0.6, 1.5)) {
          const z = z0 + rng.range(-0.028, 0.028);
          const y = view.laneY(z);
          const px = (x - this.pond.x) / (rx * 1.06);
          const py = (y - view.laneY(this.pond.z)) / (ry * 1.25);
          if (px * px + py * py < 1) continue;
          if (rng.next() < 0.12) continue;
          const patch = Math.sin(x * 0.013 + z * 7) + Math.sin(x * 0.031 - z * 4); // 高草與矮草成片分布
          props.push({
            tuft: true, x, z, y, s: s * rng.range(0.72, 1.02) * (patch > 0.7 ? 1.3 : 1),
            col: (rng.next() * TUFT.cols) | 0, haze: z < 0.16 ? 0 : z < 0.42 ? 1 : 2, ph: rng.range(0, TAU),
            wave: x * 0.0125 + z * 2.6, delay: Math.abs(x - this.pond.x) / W, flip: rng.next() < 0.5 ? -1 : 1,
          });
        }
      }
      props.sort((a, b) => a.z - b.z);
      this.props = props;

      // 雨天積水：每處有自己的浮現門檻，雨越久水窪越多越大
      this.puddles = [];
      for (let i = 0; i < 60 && this.puddles.length < 13; i++) {
        const z = rng.range(0.38, 1);
        const x = rng.range(20, W - 20);
        const s = view.laneScale(z);
        const w = rng.range(26, 66) * s;
        if (this.puddles.some((q) => Math.abs(q.x - x) < q.w + w && Math.abs(q.z - z) < 0.11)) continue;
        this.puddles.push({ x, z, y: view.laneY(z), w, h: w * rng.range(0.13, 0.17), gate: rng.range(0, 0.55), noise: Array.from({ length: 10 }, () => rng.range(0.84, 1.12)), s });
      }
      this.puddleXs = new Float32Array(10);
      this.puddleYs = new Float32Array(10);

      // 前景草影：越靠近畫面兩側越高，自然形成取景框
      this.blades = [];
      const tall = clamp(view.band / 290, 0.6, 1.1);
      for (let layer = 0; layer < 2; layer++) {
        for (let x = -30; x < W + 30; x += rng.range(3.6, 8)) {
          const edge = Math.pow(Math.abs(x / W - 0.5) * 2, 3.4);
          const h = (rng.range(9, 23) + edge * rng.range(16, 62) + (rng.next() < 0.07 ? rng.range(8, 20) : 0)) * tall * (layer ? 0.8 : 1.12);
          this.blades.push({ layer, x, h, w: rng.range(2.2, 4.2) * tall, lean: rng.range(-0.34, 0.24), ph: rng.range(0, TAU), ear: !layer && h > 26 * tall && rng.next() < 0.3 });
        }
      }
    }

    // ================================================================
    // 更新
    // ================================================================
    update(dt, env) {
      const { view } = this;
      this.camAim = this.sway ? Math.sin(env.time * 0.085) * 13 + this.pointer * 17 : 0;
      view.camX = damp(view.camX, this.camAim, 1.6, dt);
      this.drift += (0.6 + env.wind) * dt;
      this.groundWater = env.groundWater;

      for (const c of this.clouds) {
        const span = 1 + 340 / view.W;
        c.at = mod(c.at - ((c.v * (0.5 + env.wind * 3.4)) / view.W) * dt, span);
      }
      this.pondLevel = damp(this.pondLevel, clamp(lerp(0.56, 0.94, env.seasonBlend) + env.groundWater * 0.3, 0, 1.08), 0.5, dt);
      const pond = this.pond;
      const edge = view.laneY(pond.z) - pond.ry * this.pondLevel * 0.98;
      pond.bankZ = clamp(view.laneZ(edge) - 0.004, 0.03, 0.24);
      mixRGB(FG_DRY, FG_WET, env.seasonBlend, this.fg);
    }

    /** 隨機取一個水面位置，讓雨點激起漣漪 */
    randomWater() {
      const { view, pond, puddles, spot, groundWater: water } = this;
      if (water < 0.12 || Math.random() < 0.42) {
        const a = Math.random() * TAU;
        const r = Math.sqrt(Math.random()) * 0.84 * Math.min(1, this.pondLevel);
        spot.x = pond.x + Math.cos(a) * r * pond.rx - view.parallax(pond.z);
        spot.y = view.laneY(pond.z) + Math.sin(a) * r * pond.ry;
        spot.s = 0.8;
        return spot;
      }
      const q = puddles[(Math.random() * puddles.length) | 0];
      const k = this.puddleSize(q, water);
      if (k < 0.3) return null;
      spot.x = q.x + (Math.random() - 0.5) * q.w * 1.3 * k - view.parallax(q.z);
      spot.y = q.y + (Math.random() - 0.5) * q.h * k;
      spot.s = q.s * 0.72;
      return spot;
    }
    puddleSize(q, water) {
      return smooth(q.gate, q.gate + 0.42, water);
    }
    /** 這個位置是否為水面（水塘或雨後水窪）；踏上去會濺水，雷打下來則激起水花而不留焦痕 */
    inWater(x, y) {
      const { pond, view, groundWater: water } = this;
      const dx = (x - pond.x) / (pond.rx * this.pondLevel);
      const dy = (y - view.laneY(pond.z)) / (pond.ry * this.pondLevel);
      if (dx * dx + dy * dy < 1) return true;
      if (water < 0.05) return false;
      for (const q of this.puddles) {
        const k = this.puddleSize(q, water);
        if (k > 0.2 && Math.abs(x - q.x) < q.w * k && Math.abs(y - q.y) < q.h * k + 5) return true;
      }
      return false;
    }

    // ================================================================
    // 共用繪製
    // ================================================================
    /** 乾 / 濕 / 雪三態交叉淡化 */
    blend(ctx, env, set, x, y, s = 1) {
      const k = env.seasonBlend;
      if (k < 1) drawSprite(ctx, set.dry, x, y, s);
      if (k > 0) {
        ctx.globalAlpha = k;
        drawSprite(ctx, set.wet, x, y, s);
      }
      if (set.snow && env.snowCover > 0.01) {
        ctx.globalAlpha = Math.min(1, env.snowCover * 1.1);
        drawSprite(ctx, set.snow, x, y, s);
      }
      ctx.globalAlpha = 1;
    }

    /** 橫跨整個畫面的圖層：寬度永遠貼合目前視窗，重建完成前先以拉伸代替 */
    wide(ctx, env, set, x, y) {
      const w = this.view.W + PAD * 2;
      const k = env.seasonBlend;
      const put = (sp) => ctx.drawImage(sp.canvas, x, y + sp.y, w, sp.h);
      if (k < 1) put(set.dry);
      if (k > 0) {
        ctx.globalAlpha = k;
        put(set.wet);
      }
      if (env.snowCover > 0.01) {
        ctx.globalAlpha = Math.min(1, env.snowCover * 1.1);
        if (set.snow) put(set.snow);
      }
      ctx.globalAlpha = 1;
    }

    /** 換季時綠意（或枯黃）由水塘向兩側蔓延：越遠的地方越晚轉變 */
    localBlend(k, delay) {
      if (k <= 0 || k >= 1) return k;
      return smooth(delay * 0.72, delay * 0.72 + 0.44, k);
    }

    // ================================================================
    // 天空
    // ================================================================
    drawSky(ctx, env) {
      const { view } = this;
      const { W, horizon: H } = view;
      const g = ctx.createLinearGradient(0, 0, 0, H + 16);
      g.addColorStop(0, env.sky[0]);
      g.addColorStop(0.58, env.sky[1]);
      g.addColorStop(1, env.sky[2]);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H + 18);

      const clear = Math.pow(1 - env.overcast, 1.4);
      if (env.night > 0.02 && clear > 0.02) {
        ctx.globalAlpha = env.night * clear;
        drawSprite(ctx, this.stars, 0, 0);
        ctx.fillStyle = '#fff6dc';
        ctx.beginPath();
        ctx.arc(W * 0.7, H * 0.24, 15, 0, TAU);
        ctx.fill();
        ctx.fillStyle = env.sky[0];
        ctx.beginPath();
        ctx.arc(W * 0.7 - 6.4, H * 0.24 - 3.4, 13.4, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      const { sun } = env;
      if (sun.a > 0.01) {
        const low = 1 - smooth(0.05, 0.6, sun.alt);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = sun.a * lerp(0.36, 0.72, low);
        drawSprite(ctx, this.sunGlow, sun.x, sun.y, lerp(1.7, 2.8, low));
        ctx.save();
        ctx.translate(sun.x, sun.y);
        ctx.rotate(env.time * 0.022);
        ctx.globalAlpha = sun.a * (0.4 + 0.12 * Math.sin(env.time * 0.8));
        drawSprite(ctx, this.rays, 0, 0, 1.12);
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = sun.a;
        ctx.fillStyle = css(sun.rgb, 1);
        ctx.beginPath();
        ctx.arc(sun.x, sun.y, lerp(18, 25, low), 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,253,240,.92)';
        ctx.beginPath();
        ctx.arc(sun.x, sun.y, lerp(15.6, 20.5, low), 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      if (env.rainbow > 0.02) this.drawRainbow(ctx, env);

      // 雲：依雲量逐朵浮現，雨雲以深色版本覆蓋
      for (const c of this.clouds) {
        const a = smooth(c.rank - 0.12, c.rank + 0.1, env.cloud);
        if (a < 0.02) continue;
        const art = this.cloudArt[c.art];
        const x = c.at * W - 170 - view.camX * 0.06;
        const y = H * c.high * 0.86 + 26;
        const s = c.s * clamp(this.skyK, 0.72, 1.1);
        ctx.globalAlpha = a * 0.96;
        drawSprite(ctx, art.fair, x, y, s);
        if (env.cloudDark > 0.02) {
          ctx.globalAlpha = a * Math.min(1, env.cloudDark * 1.15);
          drawSprite(ctx, art.storm, x, y, s);
        }
      }
      const deck = env.overcast * lerp(0.28, 1, env.cloudDark);
      if (deck > 0.03) {
        ctx.globalAlpha = Math.min(1, deck);
        const h = H * 0.68;
        const { px } = view;
        const snap = (v) => Math.round(v * px) / px; // 拼接處對齊實際像素，避免半透明邊緣疊出接縫
        for (const [speed, sy, scale] of DECKS) {
          const w = snap(this.deckW * scale);
          for (let x = -snap(mod(this.drift * speed, w)); x < W; x += w) ctx.drawImage(this.deck.canvas, x, sy * h, w, h * scale);
        }
      }
      ctx.globalAlpha = 1;
    }

    drawRainbow(ctx, env) {
      const { W, horizon: H } = this.view;
      const cx = W * 0.5 - (env.sun.x - W * 0.5) * 0.5;
      const cy = H + 70;
      const r = Math.min(W * 0.46, H * 1.12);
      const g = ctx.createRadialGradient(cx, cy, r - 24, cx, cy, r);
      const bands = ['168,120,255', '90,140,255', '80,214,190', '150,226,96', '255,236,96', '255,170,70', '255,96,84'];
      g.addColorStop(0, `rgba(${bands[0]},0)`);
      bands.forEach((c, i) => g.addColorStop(0.12 + i * 0.125, `rgba(${c},.55)`));
      g.addColorStop(1, `rgba(${bands[6]},0)`);
      ctx.globalAlpha = env.rainbow * 0.62;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI, 0);
      ctx.arc(cx, cy, r - 24, 0, Math.PI, true);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // ================================================================
    // 遠山、丘陵、地面
    // ================================================================
    drawFar(ctx, env, herds) {
      const { view } = this;
      const { W, horizon: H } = view;
      this.wide(ctx, env, this.far, -PAD - view.camX * 0.14, H + 1);
      this.haze(ctx, env, H - 120 * this.skyK, H + 6, 0.3 + env.overcast * 0.34);
      this.wide(ctx, env, this.hills, -PAD - view.camX * 0.3, H + 2);
      if (env.snowCover > 0.02) {
        ctx.globalAlpha = env.snowCover * 0.62;
        ctx.fillStyle = '#eef3fb';
        ctx.fillRect(0, H - 7, W, 12);
        ctx.globalAlpha = 1;
      }
      this.haze(ctx, env, H - 44 * this.skyK, H + 10, 0.16 + env.overcast * 0.3);

      // 地面以剪切變形產生視差：地平線幾乎不動，越近位移越多
      ctx.save();
      const c = (-view.camX * 0.58) / view.laneSpan;
      ctx.transform(1, 0, c, 1, -view.camX * 0.42 - c * view.laneTop, 0);
      const k = env.seasonBlend;
      const full = W + PAD * 2;
      const gh = view.H - H + 6;
      const put = (sp) => ctx.drawImage(sp.canvas, -PAD, H - 1, full, gh);
      if (k < 1) put(this.ground.dry);
      if (k >= 1) put(this.ground.wet);
      else if (k > 0) {
        // 過渡期間切成直條，各自套用延遲後的混合比例 → 綠意由水塘向外推進
        const sp = this.ground.wet;
        const n = 56;
        const cw = sp.canvas.width / n;
        const w = full / n;
        for (let i = 0; i < n; i++) {
          const x = -PAD + i * w;
          ctx.globalAlpha = this.localBlend(k, Math.abs(x + w / 2 - this.pond.x) / W);
          ctx.drawImage(sp.canvas, i * cw, 0, cw, sp.canvas.height, x, H - 1, w + 0.35, gh);
        }
      }
      if (env.snowCover > 0.01) {
        ctx.globalAlpha = Math.min(1, env.snowCover * 1.05);
        put(this.ground.snow);
      }
      // 淋濕的土地顏色較深
      if (env.groundWater > 0.02) {
        ctx.globalAlpha = env.groundWater * 0.2;
        ctx.fillStyle = '#1d2a2c';
        ctx.fillRect(-PAD, H, W + PAD * 2, view.H - H);
      }
      ctx.restore();
      ctx.globalAlpha = 1;

      this.haze(ctx, env, H + 70, H - 4, 0.36 + env.overcast * 0.2);

      // 雲影掠過草原
      if (env.sun.a > 0.1) {
        ctx.globalAlpha = 0.2 * env.sun.a;
        for (let i = 0; i < 3; i++) {
          const w = 260 + i * 60;
          const x = mod(i * 420 - this.drift * 17, W + w * 2) - w;
          ctx.drawImage(this.shade.canvas, x - w, H + view.band * (0.12 + i * 0.27) - 26, w * 2, 58 + i * 16);
        }
        ctx.globalAlpha = 1;
      }
      // 乾季熱浪：地平線上的蜃景
      const mirage = smooth(0.5, 0.9, env.heat) * (1 - env.seasonBlend);
      if (mirage > 0.02) {
        ctx.fillStyle = env.sky[1];
        for (let i = 0; i < 9; i++) {
          const x = ((i * 0.137 + 0.05) % 1) * W + Math.sin(env.time * 0.7 + i * 2) * 9;
          ctx.globalAlpha = mirage * (0.24 + 0.14 * Math.sin(env.time * 3.1 + i * 1.9));
          ctx.beginPath();
          ctx.ellipse(x, H + 9 + (i % 3) * 3.4 + Math.sin(env.time * 5 + i) * 0.5, 44 + (i % 4) * 17, 1.7, 0, 0, TAU);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      for (const h of herds) h.draw(ctx, env);
    }

    /** 大氣霧靄：由 y0（透明）漸濃到 y1 */
    haze(ctx, env, y0, y1, a) {
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, css(env.haze, 0.001));
      g.addColorStop(1, css(env.haze, Math.min(0.85, a)));
      ctx.fillStyle = g;
      ctx.fillRect(0, Math.min(y0, y1), this.view.W, Math.abs(y1 - y0));
    }

    /** 雨雪時的水霧：在地平線一帶最濃，往天頂與近景兩側淡去，把遠近拉開 */
    drawFog(ctx, env) {
      const a = env.rain * 0.24 + env.cold * 0.16;
      if (a < 0.01) return;
      const { W, horizon, band } = this.view;
      const y0 = horizon * 0.4;
      const h = horizon * 0.6 + band * 0.8;
      const g = ctx.createLinearGradient(0, y0, 0, y0 + h);
      g.addColorStop(0, css(env.haze, 0.001));
      g.addColorStop(0.42, css(env.haze, a));
      g.addColorStop(1, css(env.haze, 0.001));
      ctx.fillStyle = g;
      ctx.fillRect(0, y0, W, h);
    }

    // ================================================================
    // 水塘與積水
    // ================================================================
    waterFill(ctx, env, y, ry) {
      const g = ctx.createLinearGradient(0, y - ry, 0, y + ry);
      g.addColorStop(0, env.sky[2]);
      g.addColorStop(0.45, env.sky[1]);
      g.addColorStop(1, env.sky[0]);
      return g;
    }

    pondPath(k, wob) {
      const { pond, view } = this;
      const y = view.laneY(pond.z);
      const x = pond.x - view.parallax(pond.z);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU;
        const r = pond.noise[i] * k + wob * Math.sin(i * 2.3);
        pond.xs[i] = x + Math.cos(a) * pond.rx * r;
        pond.ys[i] = y + Math.sin(a) * pond.ry * r;
      }
    }

    drawWater(ctx, env, animals) {
      const { view, pond } = this;
      const y = view.laneY(pond.z);
      const x = pond.x - view.parallax(pond.z);
      const lv = this.pondLevel;

      // 岸邊泥地；水位下降時露出龜裂
      const mud = mixRGB(hex(P.TONES.dry.mud), hex(P.TONES.wet.mud), env.seasonBlend);
      this.pondPath(1.17, 0);
      ctx.globalAlpha = 0.85 * (1 - env.snowCover * 0.7);
      ctx.fillStyle = css(mud);
      ctx.beginPath();
      blob(ctx, pond.xs, pond.ys, 16);
      ctx.fill();
      if (env.seasonBlend < 0.9) {
        ctx.globalAlpha = 0.5 * (1 - env.seasonBlend) * (1 - env.groundWater);
        ctx.strokeStyle = P.TONES.dry.crack;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const [a, r, turn, len] of pond.cracks) {
          const cx = x + Math.cos(a) * pond.rx * r;
          const cy = y + Math.sin(a) * pond.ry * r;
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + len * 0.6, cy + turn * 5);
          ctx.lineTo(cx + len, cy - turn * 3);
          ctx.moveTo(cx + len * 0.6, cy + turn * 5);
          ctx.lineTo(cx + len * 0.7, cy + turn * 10);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 水面
      this.pondPath(lv, Math.sin(env.time * 0.8) * 0.006);
      ctx.save();
      ctx.beginPath();
      blob(ctx, pond.xs, pond.ys, 16);
      ctx.fillStyle = this.waterFill(ctx, env, y, pond.ry * lv);
      ctx.fill();
      ctx.clip();
      ctx.fillStyle = `rgba(${lerp(96, 18, env.seasonBlend) | 0},${lerp(74, 74, env.seasonBlend) | 0},${lerp(40, 92, env.seasonBlend) | 0},.26)`;
      ctx.fillRect(x - pond.rx * 1.2, y - pond.ry * 1.3, pond.rx * 2.4, pond.ry * 2.6);

      // 倒影：把站在對岸的動物上下翻轉重畫，並隨水波輕晃
      for (const a of animals) {
        if (a.z > pond.z || Math.abs(a.sx - x) > pond.rx + 70 * a.s) continue;
        ctx.save();
        ctx.globalAlpha = 0.34 * (1 - env.snowCover * 0.6);
        ctx.translate(a.sx + Math.sin(env.time * 2 + a.slot.dx) * 0.9, a.sy - 1);
        ctx.scale(a.s, -a.s * 0.56);
        a.detail = 0;
        a.paint(ctx, env);
        ctx.restore();
      }

      // 波光
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      const glint = 0.22 + env.sun.a * 0.42;
      for (let i = 0; i < 15; i++) {
        const u = ((i * 0.618) % 1) * 2 - 1;
        const w = ((i * 0.377) % 1) * 2 - 1;
        const tw = Math.sin(env.time * (1.3 + (i % 5) * 0.3) + i * 1.7);
        if (tw < 0) continue;
        ctx.globalAlpha = tw * glint;
        const gx = x + u * pond.rx * 0.84 * lv + Math.sin(env.time * 0.6 + i) * 3;
        const gy = y + w * pond.ry * 0.76 * lv;
        ctx.beginPath();
        ctx.moveTo(gx - 5 - (i % 4) * 2, gy);
        ctx.lineTo(gx + 5 + (i % 3) * 2, gy);
        ctx.stroke();
      }
      if (env.snowCover > 0.05) {
        ctx.globalAlpha = env.snowCover * 0.5;
        ctx.fillStyle = '#e8f1fb';
        ctx.fillRect(x - pond.rx * 1.2, y - pond.ry * 1.3, pond.rx * 2.4, pond.ry * 2.6);
      }
      ctx.restore();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = '#4a3623';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      blob(ctx, pond.xs, pond.ys, 16);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // 雨後水窪
      if (env.groundWater > 0.02) {
        for (const q of this.puddles) {
          const k = this.puddleSize(q, env.groundWater);
          if (k < 0.05) continue;
          const qx = q.x - view.parallax(q.z);
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * TAU;
            this.puddleXs[i] = qx + Math.cos(a) * q.w * q.noise[i] * k;
            this.puddleYs[i] = q.y + Math.sin(a) * q.h * q.noise[i] * k;
          }
          ctx.globalAlpha = 0.86 * Math.min(1, k * 1.6) * (1 - env.snowCover * 0.8);
          ctx.beginPath();
          blob(ctx, this.puddleXs, this.puddleYs, 10);
          ctx.fillStyle = this.waterFill(ctx, env, q.y, q.h * k);
          ctx.fill();
          ctx.globalAlpha *= 0.5;
          ctx.strokeStyle = '#33291d';
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    // ================================================================
    // 影子
    // ================================================================
    drawShadows(ctx, env, animals) {
      const { view } = this;
      ctx.fillStyle = `rgba(38,24,14,${env.shadowA.toFixed(3)})`;
      ctx.beginPath();
      for (const a of animals) a.drawShadow(ctx, env);
      ctx.fill();
      ctx.globalAlpha = env.shadowA * 1.25;
      for (const t of this.trees) {
        const y = view.laneY(t.z);
        const x = t.x - view.parallax(t.z) + env.shadowDir * env.shadowLen * 74 * t.s;
        ctx.drawImage(this.shade.canvas, x - 185 * t.s, y - 17 * t.s, 370 * t.s, 40 * t.s);
      }
      ctx.globalAlpha = 1;
    }

    // ================================================================
    // 依深度排序的物件：景物與動物交錯繪製
    // ================================================================
    /** movers 需已依 z 由小到大排序 */
    drawWorld(ctx, env, movers) {
      const { props, rustlers, view } = this;
      const { px } = view;
      rustlers.length = 0;
      for (const m of movers) if (m.species && m.elev < 2) rustlers.push(m);
      let i = 0;
      let raw = false; // 目前是否處於草叢專用的變換矩陣
      const base = () => {
        if (raw) ctx.setTransform(px, 0, 0, px, 0, 0);
        raw = false;
      };
      for (let j = 0; j < props.length; j++) {
        const p = props[j];
        while (i < movers.length && movers[i].z <= p.z) {
          base();
          movers[i++].draw(ctx, env);
        }
        if (p.tuft) {
          if (this.sparse && j % 2) continue;
          this.drawTuft(ctx, env, p, px);
          raw = true;
        } else {
          base();
          p.draw(ctx, env, view);
        }
      }
      base();
      while (i < movers.length) movers[i++].draw(ctx, env);
    }

    /** 風場：陣風以波的形式由右往左掃過草原，龍捲風附近則被吸向中心 */
    lean(env, p) {
      const t = env.time;
      const wave = Math.sin(p.wave + t * 1.5) * 0.6 + Math.sin(p.wave * 2.7 + t * 2.7 + p.ph) * 0.25;
      let lean = -env.wind * (0.26 + wave * 0.34 + env.gust * 0.12) + Math.sin(t * 1.25 + p.ph) * 0.045;
      const T = this.tornado;
      if (T && T.power > 0.1) {
        const dx = p.x - T.x;
        if (dx > -170 && dx < 170) lean -= Math.sign(dx) * (1 - Math.abs(dx) / 170) * 0.95 * T.power;
      }
      return lean;
    }

    drawTuft(ctx, env, p, px) {
      const { atlas, view, rustlers } = this;
      const x = p.x - view.parallax(p.z);
      if (x < -30 || x > view.W + 30) return;
      let lean = this.lean(env, p);
      // 動物走過時撥開腳邊的草
      for (let i = 0; i < rustlers.length; i++) {
        const a = rustlers[i];
        const dz = a.z - p.z;
        if (dz > 0.06 || dz < -0.06) continue;
        const dx = x - a.sx;
        const reach = 44 * a.s;
        if (dx > -reach && dx < reach) lean += (dx > 0 ? 1 : -1) * (1 - Math.abs(dx) / reach) * 0.5 * a.moving;
      }
      const s = p.s * px;
      const { cw, ch } = atlas;
      const k = this.localBlend(env.seasonBlend, p.delay);
      const f = p.flip;
      const put = (kind, grow, alpha) => {
        ctx.globalAlpha = alpha;
        ctx.setTransform(s * f, 0, -s * lean, s * grow, x * px, p.y * px);
        ctx.drawImage(atlas.canvas, p.col * cw, (kind * 3 + p.haze) * ch, cw, ch, -TUFT.w / 2, -(TUFT.h - 4), TUFT.w, TUFT.h);
      };
      // 換季：枯草淡去的同時，新草由地面長高
      if (k < 1) put(0, 1 - k * 0.35, 1 - k * k);
      if (k > 0) put(1, 0.25 + 0.75 * k, Math.min(1, k * 1.8));
      if (env.snowCover > 0.03) put(2, 1, Math.min(1, env.snowCover * 1.05));
      ctx.globalAlpha = 1;
    }

    drawTree(ctx, env, t) {
      const { view } = this;
      const A = this.acacia;
      const x = t.x - view.parallax(t.z);
      const y = view.laneY(t.z);
      let sway = -env.wind * (0.035 + env.gust * 0.02) + Math.sin(env.time * 0.9 + t.seed) * 0.006;
      const T = this.tornado;
      if (T && T.power > 0.1) {
        const dx = t.x - T.x;
        if (Math.abs(dx) < 260) sway -= Math.sign(dx) * (1 - Math.abs(dx) / 260) * 0.16 * T.power;
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(t.s, t.s);
      drawSprite(ctx, A.trunk, 0, 0);
      ctx.transform(1, 0, -sway, 1, -sway * 118, 0);
      const k = this.localBlend(env.seasonBlend, Math.abs(t.x - this.pond.x) / view.W);
      if (k < 1) drawSprite(ctx, A.dry, 0, 0);
      if (k > 0) {
        ctx.globalAlpha = k;
        drawSprite(ctx, A.wet, 0, 0);
      }
      if (env.snowCover > 0.02) {
        ctx.globalAlpha = Math.min(1, env.snowCover * 1.2);
        drawSprite(ctx, A.snow, 0, 0);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    drawBaobab(ctx, env, wx, z, s) {
      const { view } = this;
      const x = wx - view.parallax(z);
      const y = view.laneY(z) + 2;
      drawSprite(ctx, this.baobab.trunk, x, y, s);
      if (env.seasonBlend > 0) {
        ctx.save();
        ctx.translate(x, y);
        ctx.transform(1, 0, env.wind * 0.03, 1, env.wind * 0.03 * 100 * s, 0);
        ctx.globalAlpha = env.seasonBlend;
        const g = 0.72 + 0.28 * env.seasonBlend;
        ctx.translate(0, -100 * s * (1 - g));
        drawSprite(ctx, this.baobab.leaves, 0, 0, s);
        if (env.snowCover > 0.02) {
          ctx.globalAlpha = env.seasonBlend * Math.min(1, env.snowCover * 1.2);
          drawSprite(ctx, this.baobab.snow, 0, 0, s);
        }
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    drawReeds(ctx, env, wx, z, s) {
      const { view } = this;
      const lean = -env.wind * (0.16 + env.gust * 0.07) + Math.sin(env.time * 1.3 + wx) * 0.03;
      ctx.save();
      ctx.translate(wx - view.parallax(z), view.laneY(z));
      ctx.scale(s, s);
      ctx.transform(1, 0, -lean, 1, 0, 0);
      const k = env.seasonBlend;
      if (k < 1) drawSprite(ctx, this.reeds.dry, 0, 0);
      if (k > 0) {
        ctx.globalAlpha = k;
        drawSprite(ctx, this.reeds.wet, 0, 0);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // ================================================================
    // 前景草影：與控制列同色，讓介面像是長在前景土壤裡
    // ================================================================
    drawForeground(ctx, env) {
      const { view, blades, fg } = this;
      const y0 = view.groundBottom + 3;
      const shift = view.camX * 1.5;
      for (let layer = 0; layer < 2; layer++) {
        ctx.fillStyle = layer ? css(fg) : css([fg[0] * 1.5 + 9, fg[1] * 1.5 + 8, fg[2] * 1.5 + 5]);
        ctx.beginPath();
        for (const b of blades) {
          if (b.layer !== layer) continue;
          const x = b.x - shift;
          const wave = Math.sin(b.x * 0.012 + env.time * 1.5) * 0.6 + Math.sin(b.ph + env.time * 2.2) * 0.3;
          const tip = x + b.h * (b.lean - env.wind * (0.3 + wave * 0.3) + wave * 0.05);
          const mid = x + (tip - x) * 0.3;
          ctx.moveTo(x - b.w / 2, y0 + 4);
          ctx.quadraticCurveTo(mid - b.w * 0.4, y0 - b.h * 0.6, tip, y0 - b.h);
          ctx.quadraticCurveTo(mid + b.w * 0.5, y0 - b.h * 0.5, x + b.w / 2, y0 + 4);
          if (b.ear) {
            ctx.moveTo(tip + 1.6, y0 - b.h);
            ctx.ellipse(tip, y0 - b.h - 2, 1.8, 6.4, (tip - x) / b.h, 0, TAU);
          }
        }
        ctx.fill();
      }
      ctx.fillStyle = css(fg);
      ctx.fillRect(0, y0, view.W, view.H - y0 + 2);
    }
  }

  SV.Scenery = Scenery;
})();
