/**
 * core.js — 專案的地基
 * ---------------------------------------------------------------------------
 * 命名空間 TI、全域設定、數學 / 亂數 / 雜訊 / 色彩工具。
 *
 * 為什麼不用 ES module？
 *   題目要求「可直接開啟 index.html」。瀏覽器在 file:// 下會因 CORS 擋掉本機的
 *   <script type="module">，因此本機檔案一律採 classic script，每個檔案用 IIFE 包住、
 *   只透過單一命名空間 TI 互相引用；Three.js 則由 index.html 以 CDN ESM 載入後掛在 window.THREE。
 */
(function (global) {
  'use strict';

  const TI = (global.TI = {});

  /* ------------------------------------------------------------------ 設定 */

  TI.CONFIG = Object.freeze({
    /** 一個完整晝夜的長度（秒）——題目要求 15 秒 */
    CYCLE_SECONDS: 15,
    /** 開場時刻：上午，讓使用者先看到明亮的島，約 3.5 秒後進入黃昏 */
    START_PROGRESS: 0.115,
    /** 物理模擬單步上限（秒）。避免掉幀或切回分頁時粒子一次跳太遠 */
    MAX_PHYSICS_STEP: 0.066,
    /** 週期時間單步上限（秒）。比物理寬鬆，低 FPS 時仍能維持「真實 15 秒」 */
    MAX_CYCLE_STEP: 1.0,
    SPEEDS: [1, 2, 4],
    ISLAND_RADIUS: 11.2,
    CAMERA_AZIMUTH: 0.24,
  });

  /** 晝夜四階段（progress 0..1）。燈光控制、HUD、音效都以此為準 */
  TI.PHASES = Object.freeze([
    { id: 'day', label: '白天', seal: '晝', start: 0.0, end: 0.35 },
    { id: 'dusk', label: '黃昏', seal: '夕', start: 0.35, end: 0.5 },
    { id: 'night', label: '夜晚', seal: '夜', start: 0.5, end: 0.85 },
    { id: 'dawn', label: '黎明', seal: '曉', start: 0.85, end: 1.0 },
  ]);

  /**
   * 島上的平面配置（x 向右、z 朝預設鏡頭）。
   * 地形、道路、建築與植栽都讀同一份資料，調整位置只需要改這裡。
   */
  TI.LAYOUT = Object.freeze({
    tower: { x: 0.2, z: -0.7 },
    plaza: { r: 3.45, h: 0.42 },
    fuji: { x: -6.2, z: -4.8, r: 4.6, h: 4.9 },
    pagoda: { x: 7.0, z: -3.9, rot: -0.3 },
    gate: { x: 5.35, z: 4.55, rot: 0.16 },
    torii: { x: -4.75, z: 4.55, rot: 0.3 },
    pond: { x: -4.75, z: 4.6, rx: 2.75, rz: 2.15, rot: 0.45 },
    stream: { ax: -5.6, az: 5.6, bx: -8.6, bz: 9.2, w: 0.62 },
    path: [
      { x: 1.42, z: 9.3 },
      { x: 1.12, z: 8.2 },
      { x: 0.35, z: 6.6 },
      { x: 0.25, z: 4.6 },
      { x: 0.2, z: 2.4 },
    ],
    pathWidth: 0.72,
    waterLevel: -0.16,
  });

  /* ------------------------------------------------------------------ 數學 */

  const TAU = Math.PI * 2;
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  /** 與幀率無關的指數趨近：lambda 越大追得越快 */
  const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
  const wrap01 = (x) => x - Math.floor(x);

  /** 可重現的亂數（mulberry32）。固定種子讓每次載入的島都長一樣，方便調構圖 */
  function createRandom(seed) {
    let s = seed >>> 0;
    const next = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.range = (a, b) => a + (b - a) * next();
    next.pick = (list) => list[Math.floor(next() * list.length)];
    return next;
  }

  function hash2(ix, iy) {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /** 2D value noise，回傳 0..1 */
  function noise2(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    return lerp(
      lerp(hash2(ix, iy), hash2(ix + 1, iy), u),
      lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), u),
      v
    );
  }

  /** 疊加數個八度的雜訊，回傳 0..1 */
  function fbm2(x, y, octaves = 3) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise2(x, y);
      norm += amp;
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.7;
      amp *= 0.5;
    }
    return sum / norm;
  }

  /** 點到線段的距離（道路、溪流遮罩用） */
  function segmentDistance(px, pz, ax, az, bx, bz) {
    const dx = bx - ax;
    const dz = bz - az;
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1));
    return Math.hypot(px - ax - dx * t, pz - az - dz * t);
  }

  TI.math = {
    TAU, clamp, lerp, smoothstep, damp, wrap01,
    createRandom, hash2, noise2, fbm2, segmentDistance,
  };

  /* ------------------------------------------------------------------ 色彩 */

  /**
   * OKLab 轉換（輸入 / 輸出皆為線性 sRGB）。
   * 日夜漸變若直接在 RGB 內插，藍 → 橘的中段會變成髒灰色；
   * OKLab 是感知均勻空間，過渡色能保持乾淨與飽和，黃昏的粉紫就是這樣來的。
   */
  TI.oklab = {
    fromLinear(r, g, b, out, o = 0) {
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      out[o] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
      out[o + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
      out[o + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    },
    /** 寫回 THREE.Color（線性工作空間），不產生任何暫存物件 */
    toColor(L, a, b, color) {
      const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
      const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
      const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
      color.r = Math.max(0, 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
      color.g = Math.max(0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
      color.b = Math.max(0, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
      return color;
    },
  };

  /* ------------------------------------------------------------------ 地形 */

  /**
   * 島嶼地形的「單一事實來源」。
   * Island 用它生成網格，建築 / 樹木用它貼地，落葉用它判斷落點，水面 shader 也用同一條岸線公式。
   */
  const L = TI.LAYOUT;
  const pondCos = Math.cos(L.pond.rot);
  const pondSin = Math.sin(L.pond.rot);

  TI.Terrain = {
    /** 海岸線半徑：幾個低頻正弦疊加，得到有機但連續的輪廓 */
    radiusAt(theta) {
      return (
        TI.CONFIG.ISLAND_RADIUS *
        (1 +
          0.045 * Math.sin(2 * theta + 0.6) +
          0.034 * Math.sin(3 * theta - 1.1) +
          0.018 * Math.sin(5 * theta + 2.0) +
          0.01 * Math.sin(9 * theta + 0.4))
      );
    },

    /** 與岸線的有號距離：< 0 在水裡，> 0 在陸地（池塘橢圓 ∪ 溪流線段，平滑聯集） */
    waterDistance(x, z) {
      const dx = x - L.pond.x;
      const dz = z - L.pond.z;
      const u = (dx * pondCos + dz * pondSin) / L.pond.rx;
      const v = (-dx * pondSin + dz * pondCos) / L.pond.rz;
      const pond = (Math.hypot(u, v) - 1) * Math.min(L.pond.rx, L.pond.rz);
      const s = L.stream;
      const stream = segmentDistance(x, z, s.ax, s.az, s.bx, s.bz) - s.w;
      const k = 0.7; // smooth-min 混合半徑
      const h = clamp(0.5 + (0.5 * (stream - pond)) / k);
      return lerp(stream, pond, h) - k * h * (1 - h);
    },

    pathDistance(x, z) {
      let d = Infinity;
      for (let i = 0; i < L.path.length - 1; i++) {
        const a = L.path[i];
        const b = L.path[i + 1];
        d = Math.min(d, segmentDistance(x, z, a.x, a.z, b.x, b.z));
      }
      return d - L.pathWidth;
    },

    /** 正規化的離岸比例：0 = 島心，1 = 邊緣 */
    rimRatio(x, z) {
      return Math.hypot(x, z) / this.radiusAt(Math.atan2(z, x));
    },

    heightAt(x, z) {
      const rim = this.rimRatio(x, z);
      // 後高前低的緩坡，讓後排景點不會被前排擋住
      let h = clamp((-z + 1) * 0.075, 0, 0.7);
      h += (fbm2(x * 0.32 + 7, z * 0.32 - 3) - 0.5) * 0.55 * smoothstep(3.4, 5.5, Math.hypot(x - L.tower.x, z - L.tower.z));
      // 塔基廣場壓平
      const dt = Math.hypot(x - L.tower.x, z - L.tower.z);
      h = lerp(0.1, h, smoothstep(L.plaza.r - 0.2, L.plaza.r + 1.6, dt));
      // 道路壓平
      h = lerp(0.04, h, smoothstep(-0.1, 1.1, this.pathDistance(x, z)));
      const d = this.waterDistance(x, z);
      // 邊緣微微下垂；水岸例外，兩岸必須高於水面，否則溪口的水會浮在草地上
      h -= 0.32 * smoothstep(0.84, 1.0, rim) * smoothstep(0.4, 1.6, d);
      h = lerp(Math.max(h, 0.06), h, smoothstep(0.5, 1.7, d));
      // 挖出池塘與溪流
      return lerp(-0.62, h, smoothstep(-0.55, 0.42, d));
    },

    isLand(x, z) {
      return this.rimRatio(x, z) < 0.985;
    },
  };
})(window);
