'use strict';
/* ==========================================================================
 * core.js — 共用基礎建設
 *   數學 / 色彩工具、EventBus（事件匯流排）、ObjectPool（物件池）、
 *   StateMachine（有限狀態機）、View（視埠與世界座標換算）
 *
 * 為什麼不用 ES module：以 file:// 直接開啟 index.html 時，瀏覽器會以 CORS
 * 擋下 <script type="module">。因此各檔以 IIFE 封裝，只把公開類別掛在 SV 上。
 * ========================================================================== */

const SV = (window.SV = {});

(() => {
  // ---------------------------------------------------------------- 數學工具
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  /** 把 v 在 [a,b] 的位置換算為 0..1（超出範圍會夾住） */
  const inv = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
  const smooth = (a, b, v) => {
    const t = inv(a, b, v);
    return t * t * (3 - 2 * t);
  };
  /** 與幀率無關的指數趨近：不論 30 或 144 FPS，趨近速度都相同 */
  const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
  /**
   * 臨界阻尼彈簧：讓 s.x 趨近 goal，並以 s.v 記住速度（隱式積分，任何步長都穩定）。
   * damp() 一起步就是最快速度，適合顏色、強度；有重量的東西用彈簧，起步與停下都柔和。
   */
  const spring = (s, goal, omega, dt) => {
    const f = 1 + 2 * dt * omega;
    const pull = dt * omega * omega;
    const det = 1 / (f + dt * pull);
    const x = (f * s.x + dt * s.v + dt * pull * goal) * det;
    s.v = (s.v + pull * (goal - s.x)) * det;
    s.x = x;
    return x;
  };
  const mod = (v, n) => ((v % n) + n) % n;
  /** 旅程座標 → 循環後的畫面位置，範圍為 [-margin, loop - margin)，兩端都在畫面外 */
  const wrap = (x, margin, loop) => mod(x + margin, loop) - margin;
  const rand = (a, b) => a + Math.random() * (b - a);

  /** 可重現的亂數（mulberry32）：場景物件用固定種子，縮放視窗時佈局不會亂跳 */
  class Rng {
    constructor(seed) {
      this.s = seed >>> 0;
    }
    next() {
      let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(a, b) {
      return a + this.next() * (b - a);
    }
    pick(list) {
      return list[(this.next() * list.length) | 0];
    }
  }

  // ---------------------------------------------------------------- 色彩工具
  const hex = (h) => {
    const n = parseInt(h.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  };
  /** 混色並寫入 out（可重複使用同一陣列，避免每幀配置記憶體） */
  const mixRGB = (a, b, t, out = [0, 0, 0]) => {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  };
  const css = (c, a = 1) =>
    a >= 1
      ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`
      : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a < 0.001 ? 0 : a.toFixed(3)})`;
  const mixHex = (a, b, t) => css(mixRGB(hex(a), hex(b), t));

  // ---------------------------------------------------------------- 事件匯流排
  /** 系統之間只透過事件溝通（天氣、季節、落雷、動物狀態…），彼此不直接耦合 */
  class EventBus {
    constructor() {
      this.handlers = new Map();
    }
    on(type, fn) {
      if (!this.handlers.has(type)) this.handlers.set(type, []);
      this.handlers.get(type).push(fn);
    }
    emit(type, payload) {
      const list = this.handlers.get(type);
      if (list) for (let i = 0; i < list.length; i++) list[i](payload);
    }
  }

  // ---------------------------------------------------------------- 物件池
  /**
   * ObjectPool — 固定容量、執行期零配置的物件池
   *
   * items 是一條連續陣列，以 active 為界切成兩段：
   *     [ 0 …… active-1 | active …… capacity-1 ]
   *        使用中           閒置
   * acquire()：把界線右移一格，取得邊界上的閒置物件 → O(1)
   * release()：與「最後一個使用中的物件」交換位置，界線左移 → O(1)
   *
   * 所有物件都在建構時一次配置，之後不再 new、也不刪除，因此長時間執行時
   * 不會有粒子造成的 GC 停頓；容量用盡時 acquire() 回傳 null，
   * 由呼叫端放棄這顆粒子，記憶體上限因而固定。
   * 走訪時請由後往前，這樣在迴圈內 release() 也安全。
   */
  class ObjectPool {
    constructor(create, capacity) {
      this.capacity = capacity;
      this.active = 0;
      this.peak = 0;
      this.recycled = 0;
      this.items = new Array(capacity);
      for (let i = 0; i < capacity; i++) {
        const o = create();
        o._slot = i;
        this.items[i] = o;
      }
    }
    acquire() {
      if (this.active >= this.capacity) return null;
      const o = this.items[this.active++];
      if (this.active > this.peak) this.peak = this.active;
      return o;
    }
    release(o) {
      const i = o._slot;
      if (i >= this.active) return; // 已經是閒置物件，避免重複歸還
      const last = --this.active;
      const tail = this.items[last];
      this.items[i] = tail;
      tail._slot = i;
      this.items[last] = o;
      o._slot = last;
      this.recycled++;
    }
    releaseAll() {
      this.recycled += this.active;
      this.active = 0;
    }
  }

  // ---------------------------------------------------------------- 有限狀態機
  /** table 形如 { walk: { enter, update, exit }, … }，每個函式都會收到 owner */
  class StateMachine {
    constructor(owner, table, initial) {
      this.owner = owner;
      this.table = table;
      this.name = initial;
      this.time = 0;
      this.data = null;
    }
    go(name, data = null) {
      const prev = this.table[this.name];
      if (prev.exit) prev.exit(this.owner);
      this.name = name;
      this.time = 0;
      this.data = data;
      const next = this.table[name];
      if (next.enter) next.enter(this.owner, data);
    }
    update(dt, env) {
      this.time += dt;
      const s = this.table[this.name];
      if (s.update) s.update(this.owner, dt, env, this.time);
    }
  }

  // ---------------------------------------------------------------- 視埠
  /**
   * View — 以「世界單位」描述場景，再依視窗大小換算成像素
   *
   * 視窗越矮，可見的世界高度就越小（470 → 640 單位），所以在 320×200 的
   * iframe 預覽中動物會相對放大，不會縮成看不見的小點。
   * 直式螢幕則保證至少看得到 600 單位寬，多出來的高度留給天空。
   */
  class View {
    constructor() {
      this.camX = 0;
      this.resize(1280, 800, 1, 72);
    }
    resize(cssW, cssH, ratio, dockPx) {
      const designH = lerp(470, 640, inv(200, 760, cssH));
      const scale = Math.min(cssH / designH, cssW / 600);
      this.cssW = cssW;
      this.cssH = cssH;
      this.scale = scale; // 世界單位 → CSS px
      this.ratio = ratio; // CSS px → 離屏資產的像素密度
      this.px = scale * ratio; // 世界單位 → 畫布實際像素（畫質調節時會再縮小）
      this.W = cssW / scale;
      this.H = cssH / scale;
      this.dock = dockPx / scale;
      const usable = this.H - this.dock;
      this.band = clamp(usable * 0.5, 186, 430); // 地面在畫面上的高度
      this.horizon = usable - this.band;
      this.groundBottom = usable;
      this.laneTop = this.horizon + 13;
      this.laneSpan = this.band - 13 - 24;
    }
    /** 深度 z（0 = 遠、1 = 近）→ 畫面 y */
    laneY(z) {
      return this.laneTop + z * this.laneSpan;
    }
    laneZ(y) {
      return (y - this.laneTop) / this.laneSpan;
    }
    /** 深度 z → 透視縮放 */
    laneScale(z) {
      return 0.66 + z * 0.46;
    }
    /** 視差：越近的物體隨鏡頭位移越多 */
    parallax(z) {
      return this.camX * (0.42 + 0.58 * z);
    }
  }

  Object.assign(SV, {
    TAU, clamp, lerp, inv, smooth, damp, spring, mod, wrap, rand, Rng,
    hex, mixRGB, css, mixHex,
    EventBus, ObjectPool, StateMachine, View,
  });

  /** 建立離屏畫布並回傳「精靈」；(ax, ay) 為錨點，座標皆為世界單位 */
  SV.makeSprite = (w, h, ax, ay, res, paint) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w * res));
    canvas.height = Math.max(1, Math.ceil(h * res));
    const g = canvas.getContext('2d');
    g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    g.translate(ax, ay);
    paint(g);
    return { canvas, x: -ax, y: -ay, w, h };
  };

  SV.drawSprite = (ctx, sp, x, y, s = 1) =>
    ctx.drawImage(sp.canvas, x + sp.x * s, y + sp.y * s, sp.w * s, sp.h * s);
})();
