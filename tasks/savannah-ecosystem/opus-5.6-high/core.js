/* core.js — 共用工具：數學、亂數、事件匯流排、物件池、有機線條繪製 */
'use strict';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const pick = (list) => list[(Math.random() * list.length) | 0];
const frac = (v) => v - Math.floor(v);
/** 與幀率無關的指數逼近：rate 越大越快。 */
const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

/** 可重現的亂數（場景佈置用，resize 後景物不會亂跳）。 */
function seeded(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (a = 1, b) => (b === undefined ? next() * a : a + next() * (b - a));
}

/** 極簡事件匯流排：天氣、季節、UI、動物之間只透過事件溝通。 */
class EventBus {
  constructor() { this.handlers = new Map(); }
  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }
  emit(type, detail) {
    const list = this.handlers.get(type);
    if (list) for (const fn of list) fn(detail);
  }
}

/**
 * ObjectPool — 固定容量物件池。
 * 所有物件在建構時一次配置完成，執行期間只在 free 堆疊與使用者之間搬移參考，
 * 不會 new 也不會讓物件變成垃圾，因此長時間運行不會觸發大型 GC。
 */
class ObjectPool {
  constructor(factory, capacity) {
    this.capacity = capacity;
    this.free = new Array(capacity);
    for (let i = 0; i < capacity; i++) this.free[i] = factory();
    this.top = capacity;      // 堆疊頂端：free[0..top) 為可用物件
    this.acquired = 0;        // 累計借出次數（除錯面板用來證明重複利用）
    this.denied = 0;          // 池子用罄而拒絕的次數
  }
  get inUse() { return this.capacity - this.top; }
  acquire() {
    if (this.top === 0) { this.denied++; return null; }
    this.acquired++;
    const obj = this.free[--this.top];
    this.free[this.top] = null;
    return obj;
  }
  release(obj) { this.free[this.top++] = obj; }
}

/* ---------- 有機管狀圖形：四肢、尾巴、象鼻共用 ---------- */

const TUBE_MAX = 96;
const _tx = new Float32Array(TUBE_MAX), _ty = new Float32Array(TUBE_MAX), _tw = new Float32Array(TUBE_MAX);
const _nx = new Float32Array(TUBE_MAX), _ny = new Float32Array(TUBE_MAX);

/**
 * 沿著控制點以 Catmull-Rom 取樣，往兩側擴張成粗細漸變的封閉外形並加入目前 path。
 * @param {number[]} pts    [x0,y0,x1,y1,...]
 * @param {number[]} widths 每個控制點的半寬
 */
function tube(ctx, pts, widths, steps = 6) {
  const n = pts.length >> 1;
  let m = 0;
  for (let i = 0; i < n - 1; i++) {
    const i0 = Math.max(0, i - 1), i2 = i + 1, i3 = Math.min(n - 1, i + 2);
    const x0 = pts[i0 * 2], y0 = pts[i0 * 2 + 1], x1 = pts[i * 2], y1 = pts[i * 2 + 1];
    const x2 = pts[i2 * 2], y2 = pts[i2 * 2 + 1], x3 = pts[i3 * 2], y3 = pts[i3 * 2 + 1];
    const last = i === n - 2 ? steps : steps - 1;
    for (let k = 0; k <= last && m < TUBE_MAX; k++) {
      const t = k / steps, t2 = t * t, t3 = t2 * t;
      _tx[m] = 0.5 * (2 * x1 + (x2 - x0) * t + (2 * x0 - 5 * x1 + 4 * x2 - x3) * t2 + (3 * x1 - x0 - 3 * x2 + x3) * t3);
      _ty[m] = 0.5 * (2 * y1 + (y2 - y0) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (3 * y1 - y0 - 3 * y2 + y3) * t3);
      _tw[m] = lerp(widths[i], widths[i2], t);
      m++;
    }
  }
  let a0 = 0, a1 = 0;
  for (let i = 0; i < m; i++) {
    const p = Math.max(0, i - 1), q = Math.min(m - 1, i + 1);
    const dx = _tx[q] - _tx[p], dy = _ty[q] - _ty[p], len = Math.hypot(dx, dy) || 1;
    _nx[i] = -dy / len; _ny[i] = dx / len;
    if (i === 0) a0 = Math.atan2(dy, dx);
    if (i === m - 1) a1 = Math.atan2(dy, dx);
  }
  ctx.moveTo(_tx[0] + _nx[0] * _tw[0], _ty[0] + _ny[0] * _tw[0]);
  for (let i = 1; i < m; i++) ctx.lineTo(_tx[i] + _nx[i] * _tw[i], _ty[i] + _ny[i] * _tw[i]);
  ctx.arc(_tx[m - 1], _ty[m - 1], _tw[m - 1], a1 + Math.PI / 2, a1 - Math.PI / 2, true);
  for (let i = m - 2; i >= 0; i--) ctx.lineTo(_tx[i] - _nx[i] * _tw[i], _ty[i] - _ny[i] * _tw[i]);
  ctx.arc(_tx[0], _ty[0], _tw[0], a0 - Math.PI / 2, a0 - Math.PI * 1.5, true);
  ctx.closePath();
  return m;
}

const _ik = { x: 0, y: 0 };
/**
 * 雙骨 IK：已知髖/肩 (ax,ay) 與末端 (bx,by)，解出中間關節。
 * bend = +1 關節朝行進方向（後腿膝蓋），-1 朝後（前腿肘部）。
 */
function solveJoint(ax, ay, bx, by, l1, l2, bend) {
  let dx = bx - ax, dy = by - ay;
  let d = Math.hypot(dx, dy) || 0.001;
  const reach = Math.min(d, (l1 + l2) * 0.999);
  dx /= d; dy /= d; d = reach;
  const along = clamp((l1 * l1 - l2 * l2 + d * d) / (2 * d), -l1, l1);
  const off = Math.sqrt(Math.max(0, l1 * l1 - along * along)) * bend;
  _ik.x = ax + dx * along + dy * off;
  _ik.y = ay + dy * along - dx * off;
  return _ik;
}
