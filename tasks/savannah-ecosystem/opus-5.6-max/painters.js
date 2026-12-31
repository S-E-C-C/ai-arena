'use strict';
/* ==========================================================================
 * painters.js — 靜態美術資產的「畫法」
 *   山脈、丘陵、地面、草叢、金合歡、猴麵包樹、岩丘、蟻丘、雲、光暈
 *
 * 這些函式只在載入與改變視窗大小時各執行一次，把成果畫進離屏畫布；
 * 每幀只需貼圖，所以能畫得很細而不影響幀率。
 * 每項資產都有乾季 / 濕季兩個版本（必要時再加積雪），執行期以透明度交叉淡化。
 * 所有顏色都是「正午白光下的固有色」，清晨、陰天、閃電等光線由環境光統一套用。
 * ========================================================================== */
(() => {
  const { TAU, lerp, smooth, clamp, hex, css, mixRGB, mixHex } = SV;
  const { limb, blob } = SV.rig;
  const P = (SV.paint = {});

  P.TONES = {
    dry: {
      mountain: ['#8f7e9f', '#c9a996', '#dcbd9a'], rib: '#5f4d73', ribLight: '#f0d0ae', capShade: '#c7b6cd',
      range: '#c4a49a', hills: ['#c2a071', '#b38d58'], hillTree: ['#7f6f3c', '#635630'], hillLight: '#d8b981',
      ground: ['#e6ca94', '#e0ba78', '#d4a354', '#bf873b', '#99632b'],
      tick: ['#f4dc9e', '#e6bd66', '#b67d33', '#8c5a27'], soil: '#b25f35', soilA: 0.3, trail: '#ecd3a4', trailA: 0.5,
      leaf: ['#b9ad52', '#93903d', '#6d6e2e', '#4b4d24'], leafDensity: 0.115,
      blade: ['#f6dfa2', '#e9c26c', '#d09a40', '#a86f2c'], bladeRoot: '#8a5a28',
      rock: ['#d9bfa2', '#a98a72', '#6e5648'], mud: '#b98a58', crack: '#7d5432',
      reed: ['#cdb46a', '#a68f4a', '#7d6a35'],
    },
    wet: {
      mountain: ['#5c80ac', '#8fb2c4', '#b5d0c4'], rib: '#3c5b88', ribLight: '#c5dcea', capShade: '#b4cbe6',
      range: '#93b3bf', hills: ['#86ae86', '#6b9b62'], hillTree: ['#3d7040', '#2b5533'], hillLight: '#a9ca92',
      ground: ['#bdd392', '#a3c86e', '#80b44c', '#5e963a', '#416f2c'],
      tick: ['#c9e581', '#98cb57', '#528f33', '#3a7126'], soil: '#6b5530', soilA: 0.16, trail: '#b09761', trailA: 0.34,
      leaf: ['#8fc74c', '#5c9f38', '#3a7a30', '#245527'], leafDensity: 0.155,
      blade: ['#cdea86', '#97cf55', '#61a53a', '#3b7a2c'], bladeRoot: '#2f6526',
      rock: ['#c3b7a6', '#8f877a', '#565650'], mud: '#8a6b42', crack: '#6a4e2e',
      reed: ['#a4cc5e', '#6ea644', '#46782f'],
    },
  };
  const FLOWERS = ['#ffe36b', '#ff9dbb', '#ffffff', '#c9a8ff', '#ffb35c'];

  /** 一叢葉簇：由下往上、由暗到亮堆疊，做出傘狀樹冠的體積感 */
  function foliage(g, rng, cx, cy, rx, ry, tones, density, size) {
    const n = Math.round(rx * ry * density * 3.4);
    const dabs = [];
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, TAU);
      const r = Math.sqrt(rng.next());
      const y = Math.sin(a) * r;
      dabs.push([Math.cos(a) * r, y < 0 ? y : y * 0.72]);
    }
    dabs.sort((p, q) => q[1] - p[1]);
    for (const [x, y] of dabs) {
      const shade = clamp((y + 1) * 1.55 + rng.range(-0.5, 0.5), 0, 3.2);
      g.fillStyle = tones[Math.min(3, shade | 0)];
      const s = size * rng.range(0.6, 1.2);
      g.beginPath();
      g.ellipse(cx + x * rx, cy + y * ry, s * 1.5, s * 0.74, rng.range(-0.4, 0.4), 0, TAU);
      g.fill();
    }
  }

  // ---------------------------------------------------------------- 遠山
  const PEAK = [
    [-390, 4], [-262, -15], [-178, -46], [-116, -88], [-74, -126], [-52, -139], [-30, -142], [-8, -137],
    [18, -144], [42, -139], [60, -127], [98, -93], [142, -67], [172, -62], [196, -76], [216, -66], [266, -28], [356, -7], [440, 4],
  ];
  const peakY = (x) => {
    for (let i = 1; i < PEAK.length; i++) {
      if (x <= PEAK[i][0]) return lerp(PEAK[i - 1][1], PEAK[i][1], (x - PEAK[i - 1][0]) / (PEAK[i][0] - PEAK[i - 1][0]));
    }
    return 0;
  };
  const massif = (g) => {
    g.beginPath();
    g.moveTo(PEAK[0][0], 10);
    for (const [x, y] of PEAK) g.lineTo(x, y);
    g.lineTo(440, 10);
    g.closePath();
  };

  /** 吉力馬札羅風格的寬肩火山與綿延遠嶺；y = 0 為地平線 */
  P.mountains = (g, W, k, T, rng) => {
    // 後方淡淡的山脈
    const ridge = (base, amp, seed, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(-10, 8);
      for (let x = -10; x <= W + 10; x += 9) {
        const n = Math.sin(x * 0.011 + seed) * 0.5 + Math.sin(x * 0.027 + seed * 2.3) * 0.28 + Math.sin(x * 0.071 + seed * 4.1) * 0.1;
        g.lineTo(x, -(base + n * amp) * k);
      }
      g.lineTo(W + 10, 8);
      g.fill();
    };
    ridge(30, 26, 1.7, mixHex(T.range, T.mountain[2], 0.35));

    g.save();
    g.translate(W * 0.64, 0);
    g.scale(Math.max(0.86, k), k);
    const body = g.createLinearGradient(0, -144, 0, 4);
    body.addColorStop(0, T.mountain[0]);
    body.addColorStop(0.55, T.mountain[1]);
    body.addColorStop(1, T.mountain[2]);
    massif(g);
    g.fillStyle = body;
    g.fill();
    g.clip();
    // 由火山口向外放射的山脊：明暗交錯
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      const x0 = lerp(-84, 74, t) + rng.range(-4, 4);
      const x1 = lerp(-400, 430, t) + rng.range(-20, 20);
      const y0 = peakY(x0) + rng.range(4, 22);
      const w = rng.range(12, 34);
      const mx = lerp(x0, x1, 0.4) + rng.range(-10, 10);
      const my = lerp(y0, 0, 0.62);
      g.globalAlpha = rng.range(0.07, 0.17);
      g.fillStyle = i % 2 ? T.rib : T.ribLight;
      g.beginPath();
      g.moveTo(x0, y0);
      g.quadraticCurveTo(mx, my, x1, 6);
      g.lineTo(x1 + w, 6);
      g.quadraticCurveTo(mx + w * 0.4, my, x0 + 2, y0);
      g.fill();
    }
    g.globalAlpha = 1;
    P.snowCap(g, 26, T.capShade, new SV.Rng(9));
    g.restore();

    ridge(12, 15, 4.4, T.range);
  };

  /** 山頂積雪：下緣沿著山溝往下伸出長短不一的雪舌 */
  P.snowCap = (g, depth, shade, rng) => {
    const pts = [];
    for (let x = -96; x <= 86; x += 7) {
      const edge = smooth(-100, -50, x) * (1 - smooth(48, 88, x));
      pts.push([x, peakY(x) + (depth * rng.range(0.35, 1) + (pts.length % 2 ? depth * 0.6 : 0)) * edge + 1]);
    }
    const trace = (dx, dy) => {
      g.beginPath();
      g.moveTo(-96, peakY(-96) - 4);
      for (let x = -96; x <= 86; x += 7) g.lineTo(x, peakY(x) - 3);
      for (let i = pts.length - 1; i >= 0; i--) g.lineTo(pts[i][0] + dx, pts[i][1] + dy);
      g.closePath();
    };
    g.fillStyle = shade;
    trace(3, 3);
    g.fill();
    g.fillStyle = '#fffaf2';
    trace(0, 0);
    g.fill();
  };

  P.mountainSnow = (g, W, k) => {
    g.save();
    g.translate(W * 0.64, 0);
    g.scale(Math.max(0.86, k), k);
    // 整座山覆上薄雪：山頂最厚、往山腳淡去，底下的山脊仍隱約可見
    const veil = g.createLinearGradient(0, -140, 0, 0);
    veil.addColorStop(0, 'rgba(255,255,255,.96)');
    veil.addColorStop(0.5, 'rgba(246,250,255,.74)');
    veil.addColorStop(1, 'rgba(238,244,252,.34)');
    massif(g);
    g.fillStyle = veil;
    g.fill();
    g.clip();
    // 背光面的山溝
    const rng = new SV.Rng(21);
    g.fillStyle = '#8fa9cf';
    for (let i = 0; i < 15; i++) {
      const t = (i + rng.range(0.1, 0.9)) / 15;
      const x0 = lerp(-70, 66, t);
      const x1 = lerp(-330, 340, t) + rng.range(-14, 14);
      const w = rng.range(7, 20);
      g.globalAlpha = rng.range(0.16, 0.34);
      g.beginPath();
      g.moveTo(x0, peakY(x0) + rng.range(6, 30));
      g.quadraticCurveTo(lerp(x0, x1, 0.45), lerp(peakY(x0), 0, 0.6), x1, 4);
      g.lineTo(x1 + w, 4);
      g.quadraticCurveTo(lerp(x0, x1, 0.45) + w * 0.5, lerp(peakY(x0), 0, 0.6), x0, peakY(x0) + 8);
      g.fill();
    }
    g.restore();
  };

  // ---------------------------------------------------------------- 丘陵與稀樹剪影
  function tinyAcacia(g, rng, x, y, h, tones) {
    g.strokeStyle = tones[1];
    g.lineWidth = Math.max(0.7, h * 0.07);
    g.beginPath();
    g.moveTo(x, y + 1);
    g.lineTo(x + h * 0.04, y - h * 0.62);
    g.moveTo(x, y - h * 0.4);
    g.lineTo(x - h * 0.36, y - h * 0.8);
    g.moveTo(x, y - h * 0.4);
    g.lineTo(x + h * 0.4, y - h * 0.8);
    g.stroke();
    for (let i = 0; i < 4; i++) {
      g.fillStyle = tones[i === 0 ? 1 : 0];
      g.beginPath();
      g.ellipse(x + rng.range(-0.3, 0.3) * h, y - h * (0.8 + i * 0.055), h * rng.range(0.42, 0.68), h * rng.range(0.09, 0.14), 0, 0, TAU);
      g.fill();
    }
  }

  P.hills = (g, W, k, T, rng) => {
    const layer = (hill, base, amp, seed, minTree, maxTree, gapA, gapB) => {
      const y = (x) => -(base + Math.sin(x * 0.0061 + seed) * amp + Math.sin(x * 0.0173 + seed * 2.1) * amp * 0.45) * k;
      const grad = g.createLinearGradient(0, -(base + amp * 1.5) * k, 0, 6);
      grad.addColorStop(0, T.hillLight);
      grad.addColorStop(0.35, T.hills[hill]);
      grad.addColorStop(1, mixHex(T.hills[hill], T.ground[0], 0.55));
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(-10, 12);
      for (let x = -10; x <= W + 10; x += 8) g.lineTo(x, y(x));
      g.lineTo(W + 10, 12);
      g.fill();
      for (let x = rng.range(0, 20); x < W; x += rng.range(gapA, gapB)) {
        if (rng.next() < 0.32) {
          g.fillStyle = T.hillTree[rng.next() < 0.5 ? 0 : 1];
          g.beginPath();
          g.ellipse(x, y(x), rng.range(3, 8), rng.range(1.6, 3.6), 0, 0, TAU);
          g.fill();
        } else tinyAcacia(g, rng, x, y(x), rng.range(minTree, maxTree), T.hillTree);
      }
    };
    layer(0, 24, 14, 2.2, 6, 11, 9, 34);
    layer(1, 8, 6, 5.1, 10, 19, 20, 74);
  };

  // ---------------------------------------------------------------- 地面
  P.ground = (g, W, view, T, rng) => {
    const { band, laneSpan } = view;
    const H = band + view.dock + 4;
    const base = g.createLinearGradient(0, 0, 0, band);
    [0, 0.12, 0.42, 0.76, 1].forEach((s, i) => base.addColorStop(s, T.ground[i]));
    g.fillStyle = base;
    g.fillRect(-10, -1, W + 20, H + 2);

    // 遠處壓縮、近處舒展的水平色帶，暗示平原向遠方延伸
    for (let i = 0; i < 70; i++) {
      const z = Math.pow(rng.next(), 1.7);
      g.globalAlpha = rng.range(0.05, 0.16);
      g.fillStyle = rng.pick(T.tick);
      g.beginPath();
      g.ellipse(rng.range(0, W), 5 + z * band, rng.range(60, 220) * (0.6 + z), rng.range(1.6, 5) * (0.5 + z * 2.4), 0, 0, TAU);
      g.fill();
    }
    // 裸露的紅土
    for (let i = 0; i < 22; i++) {
      const z = rng.next();
      const cx = rng.range(0, W);
      const cy = 12 + z * band;
      const r = rng.range(18, 62) * (0.4 + z);
      g.globalAlpha = T.soilA * rng.range(0.4, 1);
      g.fillStyle = T.soil;
      for (let j = 0; j < 4; j++) {
        g.beginPath();
        g.ellipse(cx + rng.range(-r, r) * 0.6, cy + rng.range(-3, 3), r * rng.range(0.4, 1), r * rng.range(0.05, 0.12), 0, 0, TAU);
        g.fill();
      }
    }
    // 獸徑：動物長年走出的淺色小路
    for (const [z, w] of [[0.1, 5], [0.66, 11]]) {
      g.globalAlpha = T.trailA;
      g.fillStyle = T.trail;
      const y = (x) => 13 + z * laneSpan + Math.sin(x * 0.009 + z * 9) * 5 + Math.sin(x * 0.023) * 2;
      for (let x = -10; x < W + 10; x += rng.range(12, 30)) {
        g.beginPath();
        g.ellipse(x, y(x), rng.range(16, 34), w * rng.range(0.28, 0.6), 0, 0, TAU);
        g.fill();
      }
    }
    g.globalAlpha = 1;

    // 數千筆細草：依遠近分列，同色合併成一條路徑以加快繪製
    g.lineCap = 'round';
    const rows = 40;
    for (let r = 0; r < rows; r++) {
      const z = r / (rows - 1);
      const s = view.laneScale(z);
      const y0 = 4 + z * band;
      const count = Math.round((W / (5.4 * s)) * lerp(0.75, 1.2, z));
      for (let c = 0; c < 4; c++) {
        g.strokeStyle = T.tick[c];
        g.globalAlpha = lerp(0.3, 0.78, z) * (c === 0 ? 0.8 : 1);
        g.lineWidth = lerp(0.6, 1.5, z);
        g.beginPath();
        for (let i = 0; i < count / 4; i++) {
          const x = rng.range(-6, W + 6);
          const y = y0 + rng.range(-0.5, 0.5) * (band / rows) * 1.6;
          const h = rng.range(2.2, 6.4) * s * lerp(0.6, 1.25, z);
          const lean = rng.range(-2.4, 1.6) * s;
          g.moveTo(x, y);
          g.quadraticCurveTo(x + lean * 0.2, y - h * 0.6, x + lean, y - h);
        }
        g.stroke();
      }
    }
    g.globalAlpha = 1;

    // 碎石
    for (let i = 0; i < W / 26; i++) {
      const z = rng.range(0.12, 1);
      const s = view.laneScale(z);
      const x = rng.range(0, W);
      const y = 13 + z * laneSpan;
      const r = rng.range(1.2, 3.4) * s;
      g.fillStyle = T.rock[2];
      g.beginPath();
      g.ellipse(x, y, r * 1.5, r * 0.9, 0, 0, TAU);
      g.fill();
      g.fillStyle = T.rock[0];
      g.beginPath();
      g.ellipse(x - r * 0.2, y - r * 0.3, r * 1.1, r * 0.55, 0, 0, TAU);
      g.fill();
    }
  };

  /** 濕季野花：獨立成一層，乾季不會出現 */
  P.flowers = (g, W, view, rng) => {
    for (let c = 0; c < W / 24; c++) {
      const z = Math.pow(rng.next(), 0.8);
      const s = view.laneScale(z);
      const cx = rng.range(0, W);
      const cy = 13 + z * view.laneSpan;
      const color = rng.pick(FLOWERS);
      for (let i = 0; i < 9; i++) {
        const x = cx + rng.range(-22, 22) * s;
        const y = cy + rng.range(-6, 6) * s;
        g.fillStyle = color;
        g.beginPath();
        g.ellipse(x, y, 1.7 * s, 1.25 * s, 0, 0, TAU);
        g.fill();
      }
    }
  };

  P.groundSnow = (g, W, view, rng) => {
    const { band } = view;
    const base = g.createLinearGradient(0, 0, 0, band);
    base.addColorStop(0, 'rgba(240,245,252,.88)');
    base.addColorStop(0.5, 'rgba(248,250,254,.95)');
    base.addColorStop(1, 'rgba(236,242,251,.97)');
    g.fillStyle = base;
    g.fillRect(-10, -1, W + 20, band + view.dock + 6);
    for (let i = 0; i < 90; i++) {
      const z = Math.pow(rng.next(), 1.4);
      g.globalAlpha = rng.range(0.12, 0.34);
      g.fillStyle = rng.next() < 0.5 ? '#ffffff' : '#b4c8e6';
      g.beginPath();
      g.ellipse(rng.range(0, W), 6 + z * band, rng.range(40, 170) * (0.6 + z), rng.range(1.6, 5) * (0.5 + z * 2), 0, 0, TAU);
      g.fill();
    }
    g.lineCap = 'round';
    g.strokeStyle = '#8c7b56';
    for (let r = 0; r < 20; r++) {
      const z = r / 19;
      const s = view.laneScale(z);
      g.globalAlpha = lerp(0.14, 0.4, z);
      g.lineWidth = lerp(0.6, 1.3, z);
      g.beginPath();
      for (let i = 0; i < W / 22; i++) {
        const x = rng.range(0, W);
        const y = 6 + z * band + rng.range(-5, 5);
        g.moveTo(x, y);
        g.lineTo(x + rng.range(-2, 2), y - rng.range(2, 5) * s);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  };

  // ---------------------------------------------------------------- 草叢
  /** 一片草葉：根部寬、尖端收細；root 為根部高度，讓草叢底緣呈弧形而非平切 */
  const blade = (g, x, h, lean, w, color, root = 1) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x - w * 0.4, root);
    g.quadraticCurveTo(x - w * 0.5 + lean * 0.24, -h * 0.6, x + lean, -h);
    g.quadraticCurveTo(x + w * 0.6 + lean * 0.3, -h * 0.5, x + w * 0.4, root);
    g.quadraticCurveTo(x, root + 0.8, x - w * 0.4, root);
    g.fill();
  };

  /** kind: dry | wet | snow；haze 0..1 越大越接近遠景霧色 */
  P.tuft = (g, kind, haze, rng) => {
    if (kind === 'snow') {
      // 埋住草根的雪堆：頂部最亮，下緣淡出，與雪地自然融合而不留下輪廓
      const heap = g.createLinearGradient(0, -7, 0, 3.4);
      heap.addColorStop(0, '#ffffff');
      heap.addColorStop(0.55, 'rgba(250,252,255,.96)');
      heap.addColorStop(1, 'rgba(232,240,251,0)');
      g.fillStyle = heap;
      g.beginPath();
      g.moveTo(-17, 3);
      for (let i = 0; i < 4; i++) {
        const x = -17 + i * 8.5;
        g.quadraticCurveTo(x + 2, -rng.range(3.4, 6.4) * (i === 0 || i === 3 ? 0.6 : 1), x + 8.5, i === 3 ? 3 : -rng.range(1.6, 3.6));
      }
      g.fill();
      // 壓在草葉上的雪
      for (let i = 0; i < 11; i++) {
        const x = rng.range(-8, 8);
        blade(g, x, rng.range(6, 15), x * 0.6 + rng.range(-4, 3), rng.range(1.7, 2.8), 'rgba(255,255,255,.94)');
      }
      return;
    }
    const T = P.TONES[kind];
    const tone = (i) => mixHex(T.blade[i], T.ground[1], haze);
    const wet = kind === 'wet';
    const n = wet ? 15 : 12;
    // 後排較暗、前排較亮
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1);
      const x = rng.range(-7.4, 7.4);
      const h = (wet ? rng.range(9, 19) : rng.range(11, 24)) * (1 - Math.abs(x) * 0.03);
      const lean = x * rng.range(0.5, 1.05) + rng.range(-3, 2);
      const root = lerp(-1.8, 2.4, k) - x * x * 0.045;
      blade(g, x, h, lean, rng.range(1.6, 2.7) * (wet ? 1.15 : 0.92), tone(k < 0.3 ? 3 : k < 0.62 ? 2 : k < 0.86 ? 1 : 0), root);
    }
    if (!wet) {
      // 乾季抽穗
      for (let i = 0; i < 3; i++) {
        const x = rng.range(-5, 5);
        const h = rng.range(22, 31);
        const lean = rng.range(-7, 3);
        blade(g, x, h, lean, 1, tone(1), 0);
        g.fillStyle = tone(0);
        g.beginPath();
        g.ellipse(x + lean * 0.94, -h + 1, 1.2, 3.8, lean * 0.045, 0, TAU);
        g.fill();
      }
    } else if (rng.next() < 0.5) {
      // 五瓣小花，花莖高低錯落
      const color = mixHex(rng.pick(FLOWERS), T.ground[1], haze * 0.7);
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * 5.4 + rng.range(-1.4, 1.4);
        const h = rng.range(11, 21);
        const lean = rng.range(-2, 2);
        const r = rng.range(0.8, 1.15);
        blade(g, x, h, lean, 0.9, tone(2));
        g.fillStyle = color;
        g.beginPath();
        for (let j = 0; j < 5; j++) {
          const a = (j / 5) * TAU + i;
          g.moveTo(x + lean + Math.cos(a) * r * 1.2 + r, -h + Math.sin(a) * r);
          g.arc(x + lean + Math.cos(a) * r * 1.2, -h + Math.sin(a) * r, r, 0, TAU);
        }
        g.fill();
        g.fillStyle = '#ffd86a';
        g.beginPath();
        g.arc(x + lean, -h, r * 0.6, 0, TAU);
        g.fill();
      }
    }
  };

  P.reeds = (g, T, rng) => {
    for (let i = 0; i < 17; i++) {
      const x = rng.range(-15, 15);
      const h = rng.range(18, 44);
      blade(g, x, h, x * 0.34 + rng.range(-4, 3), rng.range(1.6, 2.8), T.reed[i % 3]);
    }
    for (let i = 0; i < 4; i++) {
      const x = rng.range(-11, 11);
      const h = rng.range(36, 50);
      blade(g, x, h, x * 0.2, 1.1, T.reed[2]);
      g.fillStyle = '#6b4022';
      g.beginPath();
      g.ellipse(x + x * 0.19, -h + 3, 1.7, 5.4, 0, 0, TAU);
      g.fill();
    }
  };

  // ---------------------------------------------------------------- 金合歡
  // 樹木本地座標：樹根為原點、總高約 270。右側有一根近水平的粗枝供花豹棲息。
  const branch = (g, pts, rs) => {
    g.beginPath();
    limb(g, pts.map((p) => p[0]), pts.map((p) => p[1]), rs, pts.length);
    g.fill();
  };
  const LIMBS = [
    [[[0, -10], [1.5, -28], [4, -66], [6.4, -106], [8, -122]], [11, 9.4, 8.2, 7.6, 7]],
    [[[6, -104], [28, -118], [60, -122.5], [94, -131], [122, -150], [143, -171]], [6.6, 5.8, 5.1, 4.1, 3, 1.8]],
    [[[7, -112], [-10, -140], [-38, -170], [-72, -196], [-108, -211]], [6.6, 5.3, 4, 2.7, 1.5]],
    [[[-10, -140], [-13, -176], [-26, -216]], [4.2, 2.9, 1.4]],
    [[[8, -118], [22, -150], [46, -184], [82, -213]], [5.8, 4.5, 3, 1.5]],
    [[[22, -150], [17, -186], [10, -222]], [3.6, 2.5, 1.3]],
    [[[-38, -170], [-50, -200], [-56, -224]], [2.8, 2, 1.1]],
  ];
  P.acaciaTrunk = (g, rng) => {
    g.fillStyle = '#5b3d28';
    // 板根
    g.beginPath();
    g.moveTo(-22, 5);
    g.quadraticCurveTo(-11, -1, -8, -26);
    g.lineTo(11, -26);
    g.quadraticCurveTo(13, -2, 25, 5);
    g.quadraticCurveTo(12, 8, 2, 6);
    g.quadraticCurveTo(-9, 9, -22, 5);
    g.fill();
    for (const [pts, rs] of LIMBS) branch(g, pts, rs);
    // 冠層底部的細枝
    g.strokeStyle = '#573a26';
    g.lineCap = 'round';
    for (const [x, y] of [[-104, -209], [-72, -196], [-52, -204], [-26, -214], [10, -220], [46, -184], [80, -211], [122, -150], [140, -168]]) {
      for (let i = 0; i < 5; i++) {
        g.lineWidth = rng.range(0.7, 1.6);
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + rng.range(-8, 8), y - 10, x + rng.range(-26, 26), y - rng.range(12, 26));
        g.stroke();
      }
    }
    // 樹皮：左側受光、右側縱向裂紋
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(196,140,92,.42)';
    for (const [pts, rs] of LIMBS.slice(0, 5)) branch(g, pts.map(([x, y]) => [x - 2.6, y - 1.8]), rs.map((r) => r * 0.52));
    g.strokeStyle = 'rgba(36,20,12,.4)';
    g.lineWidth = 0.9;
    for (let i = 0; i < 26; i++) {
      const y = rng.range(-116, 0);
      const x = lerp(0, 7, -y / 116) + rng.range(-8, 9);
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + rng.range(-2, 2), y - 8, x + 0.6, y - rng.range(10, 22));
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  };

  const CANOPY = [
    [-104, -213, 42, 10], [104, -217, 40, 10], [142, -176, 40, 11], [-66, -224, 66, 14], [70, -228, 70, 15],
    [-8, -238, 124, 19], [24, -250, 84, 12], [-44, -247, 60, 9],
  ];
  P.acaciaCanopy = (g, T, rng) => {
    for (const [x, y, rx, ry] of CANOPY) {
      g.fillStyle = T.leaf[3];
      g.beginPath();
      g.ellipse(x, y + 2, rx * 0.9, ry * 0.62, 0, 0, TAU);
      g.fill();
      foliage(g, rng, x, y, rx, ry, T.leaf, T.leafDensity, 4.6);
    }
  };
  /** 沿每一團葉簇的上緣堆雪 */
  const capSnow = (g, rng, clumps, size) => {
    for (const [x, y, rx, ry] of clumps) {
      for (let i = 0; i < (rx * 1.1) / size; i++) {
        const t = rng.range(-1, 1);
        g.fillStyle = rng.next() < 0.3 ? '#cddbed' : '#ffffff';
        g.beginPath();
        g.ellipse(x + t * rx * 0.96, y - Math.sqrt(1 - t * t) * ry * rng.range(0.55, 1) - 1, rng.range(4, 8) * size, rng.range(1.8, 3.2) * size, 0, 0, TAU);
        g.fill();
      }
    }
  };
  P.acaciaSnow = (g, rng) => {
    capSnow(g, rng, CANOPY, 1);
    g.strokeStyle = '#ffffff';
    g.lineCap = 'round';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(22, -121);
    g.quadraticCurveTo(60, -129, 94, -136);
    g.stroke();
  };

  // ---------------------------------------------------------------- 猴麵包樹（乾季落葉、濕季長葉）
  P.baobabTrunk = (g, rng) => {
    g.fillStyle = '#7d6353';
    g.beginPath();
    g.moveTo(-32, 5);
    g.bezierCurveTo(-23, -14, -27, -60, -18, -88);
    g.lineTo(18, -88);
    g.bezierCurveTo(27, -60, 23, -14, 33, 5);
    g.quadraticCurveTo(0, 11, -32, 5);
    g.fill();
    const arms = [
      [[-13, -84], [-25, -106], [-50, -121], [-66, -137]], [[-8, -86], [-13, -112], [-25, -133], [-28, -151]],
      [[1, -86], [2, -116], [8, -139], [4, -158]], [[9, -86], [21, -110], [35, -128], [36, -148]], [[14, -84], [30, -102], [54, -114], [70, -132]],
    ];
    for (const a of arms) branch(g, a, [9, 5.4, 3.2, 1.3]);
    g.strokeStyle = '#6d5546';
    g.lineCap = 'round';
    for (const a of arms) {
      for (let i = 0; i < 7; i++) {
        const [x, y] = a[2 + (i % 2)];
        g.lineWidth = rng.range(0.7, 1.7);
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + rng.range(-7, 7), y - 7, x + rng.range(-17, 17), y - rng.range(8, 22));
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-atop';
    g.strokeStyle = 'rgba(48,32,24,.34)';
    for (let i = 0; i < 15; i++) {
      const x = -24 + i * 3.4;
      g.lineWidth = rng.range(0.7, 1.7);
      g.beginPath();
      g.moveTo(x * 1.15, 4);
      g.quadraticCurveTo(x * 0.94 + rng.range(-2, 2), -44, x * 0.78, -88);
      g.stroke();
    }
    g.fillStyle = 'rgba(226,190,160,.26)';
    g.fillRect(-34, -90, 21, 96);
    g.globalCompositeOperation = 'source-over';
  };
  const CROWN = [[-60, -141, 25, 10], [-27, -155, 27, 11], [5, -163, 25, 10], [37, -153, 25, 11], [65, -137, 24, 10], [6, -143, 38, 9]];
  P.baobabLeaves = (g, T, rng) => {
    for (const [x, y, rx, ry] of CROWN) foliage(g, rng, x, y, rx, ry, T.leaf, 0.13, 3.7);
  };
  P.baobabSnow = (g, rng) => capSnow(g, rng, CROWN, 0.72);

  // ---------------------------------------------------------------- 岩丘與蟻丘
  const BOULDERS = [
    [-54, -13, 36, 21], [48, -12, 41, 20], [-8, -21, 44, 28], [24, -40, 29, 20], [-26, -45, 25, 17], [2, -59, 17, 11],
    [-82, -6, 17, 10], [86, -5, 15, 9],
  ];
  const boulder = (g, rng, x, y, rx, ry) => {
    const xs = [];
    const ys = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + 0.3;
      const k = rng.range(0.9, 1.08);
      xs.push(x + Math.cos(a) * rx * k);
      ys.push(Math.min(4, y + Math.sin(a) * ry * k));
    }
    g.beginPath();
    blob(g, xs, ys, 9);
  };
  P.kopje = (g, T, rng) => {
    for (const [x, y, rx, ry] of BOULDERS) {
      const seed = (rng.next() * 1e6) | 0;
      const grad = g.createLinearGradient(x - rx * 0.4, y - ry, x + rx * 0.3, y + ry);
      grad.addColorStop(0, T.rock[0]);
      grad.addColorStop(0.5, T.rock[1]);
      grad.addColorStop(1, T.rock[2]);
      g.fillStyle = grad;
      boulder(g, new SV.Rng(seed), x, y, rx, ry);
      g.fill();
      g.save();
      g.clip();
      g.strokeStyle = 'rgba(50,34,26,.3)';
      g.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        const sx = x + rng.range(-0.7, 0.5) * rx;
        g.beginPath();
        g.moveTo(sx, y - ry);
        g.quadraticCurveTo(sx + rng.range(-6, 12), y, sx + rng.range(-4, 16), y + ry);
        g.stroke();
      }
      g.restore();
    }
  };
  P.kopjeSnow = (g, rng) => {
    g.fillStyle = '#fdfeff';
    for (const [x, y, rx, ry] of BOULDERS) {
      g.beginPath();
      g.moveTo(x - rx * 0.86, y - ry * 0.42);
      g.quadraticCurveTo(x - rx * 0.4, y - ry * 1.22, x + rx * 0.1, y - ry * 1.06);
      g.quadraticCurveTo(x + rx * 0.6, y - ry * 1.02, x + rx * 0.84, y - ry * 0.4);
      for (let i = 3; i >= -3; i--) g.quadraticCurveTo(x + ((i + 0.5) / 4) * rx, y - ry * rng.range(0.3, 0.44), x + (i / 4) * rx * 0.94, y - ry * rng.range(0.56, 0.72));
      g.closePath();
      g.fill();
    }
  };

  P.mound = (g, T) => {
    const grad = g.createLinearGradient(-16, 0, 18, 0);
    grad.addColorStop(0, mixHex(T.soil, '#ffd9a8', 0.45));
    grad.addColorStop(0.5, T.soil);
    grad.addColorStop(1, mixHex(T.soil, '#2b150c', 0.42));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(-23, 3);
    g.bezierCurveTo(-18, -12, -13, -18, -10, -36);
    g.quadraticCurveTo(-7, -46, -3, -40);
    g.quadraticCurveTo(-1, -60, 3, -57);
    g.quadraticCurveTo(8, -54, 7, -38);
    g.quadraticCurveTo(13, -36, 13, -21);
    g.bezierCurveTo(16, -10, 22, -6, 25, 3);
    g.quadraticCurveTo(0, 7, -23, 3);
    g.fill();
    g.fillStyle = 'rgba(40,18,8,.35)';
    for (const [x, y, r] of [[-3, -27, 1.8], [5, -15, 1.6], [1, -42, 1.4], [-9, -12, 1.5]]) {
      g.beginPath();
      g.ellipse(x, y, r, r * 1.4, 0, 0, TAU);
      g.fill();
    }
  };

  // ---------------------------------------------------------------- 雲
  /** 積雲：暗面打底，再往左上偏移堆亮面，形成厚實的手繪體積 */
  P.cloud = (g, w, h, tones, rng) => {
    const puffs = [];
    const n = Math.round(w / 21);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const r = h * (0.2 + 0.36 * Math.sin(Math.PI * t) * rng.range(0.7, 1.2));
      puffs.push([lerp(-w * 0.4, w * 0.4, t) + rng.range(-5, 5), -r * lerp(0.35, rng.range(0.7, 1.05), Math.sin(Math.PI * t)), r]);
    }
    for (let i = 0; i < n * 0.6; i++) {
      const t = rng.range(0.25, 0.75);
      const r = h * rng.range(0.18, 0.3);
      puffs.push([lerp(-w * 0.4, w * 0.4, t), -h * rng.range(0.42, 0.72), r]);
    }
    const pass = (color, dx, dy, k) => {
      g.fillStyle = color;
      g.beginPath();
      for (const [x, y, r] of puffs) {
        // 越靠近兩端，亮面越往雲的中心靠並縮小，尾端才不會像一顆獨立的球
        const side = dx ? x / (w * 0.4) : 0;
        const q = r * k * (1 - 0.42 * side * side);
        const px = x + (dx - side * 0.42) * r;
        g.moveTo(px + q, y + dy * r);
        g.arc(px, y + dy * r, q, 0, TAU);
      }
      g.fill();
    };
    pass(tones[2], 0, 0, 1);
    g.beginPath();
    g.ellipse(0, -h * 0.08, w * 0.45, h * 0.12, 0, 0, TAU);
    g.fill();
    g.globalCompositeOperation = 'source-atop';
    pass(tones[1], -0.12, -0.2, 0.9);
    pass(tones[0], -0.24, -0.38, 0.72);
    const fade = g.createLinearGradient(0, -h * 0.4, 0, h * 0.06);
    fade.addColorStop(0, css(hex(tones[2]), 0));
    fade.addColorStop(1, css(hex(tones[2]), 0.85));
    g.fillStyle = fade;
    g.fillRect(-w, -h * 0.4, w * 2, h);
    g.globalCompositeOperation = 'source-over';
  };
  P.CLOUD_TONES = { fair: ['#ffffff', '#fbf1e4', '#d9d0d6'], storm: ['#a9b0be', '#868da0', '#5f667b'] };

  /** 覆滿天頂的厚雲層；左右可無縫相接 */
  P.deck = (g, W, H, rng) => {
    const lumps = [];
    for (let i = 0; i < 46; i++) lumps.push([rng.range(0, W), H * rng.range(0.1, 0.62), rng.range(26, 62)]);
    lumps.sort((a, b) => a[1] - b[1]);
    const top = g.createLinearGradient(0, 0, 0, H * 0.7);
    top.addColorStop(0, '#6d7488');
    top.addColorStop(1, 'rgba(116,124,144,0)');
    g.fillStyle = top;
    g.fillRect(0, 0, W, H);
    for (const [x, y, r] of lumps) {
      for (const ox of [-W, 0, W]) {
        const grad = g.createRadialGradient(x + ox - r * 0.2, y - r * 0.5, r * 0.1, x + ox, y, r);
        const a = 0.5;
        grad.addColorStop(0, `rgba(150,157,176,${a})`);
        grad.addColorStop(0.62, `rgba(104,111,132,${a})`);
        grad.addColorStop(1, 'rgba(84,90,112,0)');
        g.fillStyle = grad;
        g.beginPath();
        g.ellipse(x + ox, y, r * 1.55, r * 0.8, 0, 0, TAU);
        g.fill();
      }
    }
  };

  // ---------------------------------------------------------------- 光與粒子貼圖
  P.glow = (g, r, rgb, core = 0) => {
    const grad = g.createRadialGradient(0, 0, r * core, 0, 0, r);
    grad.addColorStop(0, `rgba(${rgb},1)`);
    grad.addColorStop(0.35, `rgba(${rgb},.42)`);
    grad.addColorStop(0.7, `rgba(${rgb},.1)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(-r, -r, r * 2, r * 2);
  };
  P.rays = (g, r, rng) => {
    for (let i = 0; i < 17; i++) {
      const a = (i / 17) * TAU + rng.range(-0.1, 0.1);
      const w = rng.range(0.03, 0.1);
      const len = r * rng.range(0.62, 1);
      const grad = g.createRadialGradient(0, 0, r * 0.06, 0, 0, len);
      grad.addColorStop(0, 'rgba(255,236,190,.34)');
      grad.addColorStop(1, 'rgba(255,220,150,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, len, a - w, a + w);
      g.fill();
    }
  };
  /** 一團柔軟的塵 / 煙 / 霧 */
  P.puff = (g, r, rgb, rng) => {
    for (let i = 0; i < 7; i++) {
      const a = rng.range(0, TAU);
      const d = r * rng.range(0, 0.42);
      const q = r * rng.range(0.36, 0.6);
      const x = Math.cos(a) * d;
      const y = Math.sin(a) * d;
      const grad = g.createRadialGradient(x, y, 0, x, y, q);
      grad.addColorStop(0, `rgba(${rgb},.42)`);
      grad.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grad;
      g.fillRect(x - q, y - q, q * 2, q * 2);
    }
  };
  P.flake = (g, r) => {
    g.strokeStyle = '#ffffff';
    g.lineCap = 'round';
    g.lineWidth = r * 0.16;
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.moveTo(0, 0);
      g.lineTo(c * r * 0.86, s * r * 0.86);
      for (const d of [-0.62, 0.62]) {
        g.moveTo(c * r * 0.48, s * r * 0.48);
        g.lineTo(c * r * 0.48 + Math.cos(a + d) * r * 0.3, s * r * 0.48 + Math.sin(a + d) * r * 0.3);
      }
    }
    g.stroke();
  };
  P.blade = blade;
  P.mix = mixRGB;
})();
