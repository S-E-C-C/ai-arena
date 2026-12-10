'use strict';
/* =============================================================================
 * tests/smoke.js — headless long-run smoke test (Node, no browser needed).
 *
 *   node tests/smoke.js [simulatedSeconds=300]
 *
 * Loads the classic scripts into one vm context with DOM / canvas stubs, then
 * steps the requestAnimationFrame loop at 60 fps for the requested number of
 * simulated seconds while cycling weather every 7 s, toggling the season,
 * shrinking the viewport to 320×200 and back. Reports: thrown exceptions,
 * NaN / undefined draw arguments, lightning-safety violations (any bolt vertex
 * inside an animal's footprint), animal bounds errors and heap growth.
 * ========================================================================== */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const SIM_SECONDS = Number(process.argv[2] || 300);
const files = ['js/utils.js', 'js/pool.js', 'js/particles.js', 'js/background.js', 'js/animals.js',
  'js/weather.js', 'js/season.js', 'js/ui.js', 'main.js'];

let W = 1280, H = 800;
const stats = { calls: 0, nan: 0, nanSamples: [] };
function checkNum(where, args) {
  for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) {
    stats.nan++; if (stats.nanSamples.length < 8) stats.nanSamples.push(where + ' ' + JSON.stringify(args));
  }
}
function checkStr(where, v) {
  if (typeof v === 'string' && /NaN|undefined/.test(v)) { stats.nan++; if (stats.nanSamples.length < 8) stats.nanSamples.push(where + ' ' + v); }
}
function makeCtx() {
  const ctx = {};
  for (const m of ['save', 'restore', 'translate', 'scale', 'rotate', 'setTransform', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'quadraticCurveTo', 'bezierCurveTo', 'arc', 'ellipse', 'rect', 'fill', 'stroke', 'fillRect', 'clearRect', 'fillText', 'clip']) {
    ctx[m] = function (...args) { stats.calls++; checkNum(m, args); };
  }
  const grad = (name) => (...a) => { checkNum(name, a); return { addColorStop(o, c) { checkNum('stop', [o]); checkStr('stop', c); } }; };
  ctx.createLinearGradient = grad('linGrad'); ctx.createRadialGradient = grad('radGrad');
  ctx.measureText = () => ({ width: 10 });
  const store = {};
  for (const p of ['fillStyle', 'strokeStyle', 'font', 'textAlign', 'textBaseline', 'lineCap', 'lineJoin']) {
    Object.defineProperty(ctx, p, { get: () => store[p], set: (v) => { checkStr(p, v); store[p] = v; } });
  }
  for (const p of ['globalAlpha', 'lineWidth']) {
    Object.defineProperty(ctx, p, { get: () => store[p], set: (v) => { checkNum(p, [v]); store[p] = v; } });
  }
  return ctx;
}
const ctx = makeCtx();

function makeClassList() {
  const set = new Set();
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
    toggle: (c, force) => { const on = force === undefined ? !set.has(c) : !!force; on ? set.add(c) : set.delete(c); return on; } };
}
function makeEl(tag, id) {
  return {
    tagName: (tag || 'div').toUpperCase(), id, children: [], style: {}, dataset: {}, classList: makeClassList(),
    attrs: {}, listeners: {}, textContent: '', title: '', type: '', className: '', innerHTML: '', _q: {},
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    querySelector(sel) { return this._q[sel] || (this._q[sel] = makeEl('span')); },
    getBoundingClientRect() { return { width: W, height: H, left: 0, top: 0 }; },
    get offsetHeight() { return (W <= 520 || H <= 360) ? 34 : 52; },
    getContext() { return ctx; },
    click() { for (const fn of this.listeners.click || []) fn({}); },
  };
}
const els = {};
let rafCb = null;
const win = {
  devicePixelRatio: 2, listeners: {},
  addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
  requestAnimationFrame(cb) { rafCb = cb; return 1; },
  ResizeObserver: class { constructor(cb) { this.cb = cb; } observe() {} },
};
const doc = {
  listeners: {},
  getElementById(id) { return els[id] || (els[id] = makeEl(id === 'scene' ? 'canvas' : id === 'debug' ? 'pre' : 'div', id)); },
  createElement(tag) { return makeEl(tag); },
  addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
};
const sandbox = { window: win, document: doc, performance: { now: () => 0 }, console, Math, Number, Array, Object,
  Float32Array, Int32Array, Set, Map, JSON, RegExp, Date, Error, Infinity, NaN, parseInt, parseFloat, isFinite };
sandbox.requestAnimationFrame = win.requestAnimationFrame; sandbox.ResizeObserver = win.ResizeObserver;
sandbox.globalThis = sandbox; sandbox.self = sandbox;
const context = vm.createContext(sandbox);

for (const f of files) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  try { new vm.Script(src, { filename: f }).runInContext(context); console.log('loaded', f); }
  catch (e) { console.error('FAILED', f, e.stack); process.exit(1); }
}
for (const fn of win.listeners.DOMContentLoaded || []) fn();
const app = sandbox.window.savannah;
if (!app) { console.error('app not created'); process.exit(1); }

/* ------------------------------ simulation ------------------------------ */
const WEATHERS = ['sunny', 'rain', 'heavyRain', 'snow', 'thunderstorm', 'tornado'];
let t = 0, frames = 0, violations = 0, boundsErr = 0, errors = 0, weatherIdx = 0, lastWeatherSwitch = 0, resized = false;
const seenStates = new Set();
let maxParticles = 0, tornadoFrames = 0, fleeFrames = 0, heapMid = 0;
const heapStart = process.memoryUsage().heapUsed;
const dtMs = 1000 / 60, totalFrames = Math.round(SIM_SECONDS * 60);
for (frames = 0; frames < totalFrames; frames++) {
  t += dtMs;
  const sec = t / 1000;
  if (sec - lastWeatherSwitch >= 7) {
    lastWeatherSwitch = sec; weatherIdx = (weatherIdx + 1) % WEATHERS.length;
    app.setWeather(WEATHERS[weatherIdx], true);
  }
  if (frames === 60 * 25) app.toggleSeason(true);
  if (frames === 60 * 100) { W = 320; H = 200; app.resize(); resized = true; }
  if (frames === 60 * 140) { W = 1280; H = 800; app.resize(); }
  if (frames === 60 * 150) { app.ui.toggleDebug(); app.ui.toggleMoods(); }
  if (frames === Math.floor(totalFrames / 2)) heapMid = process.memoryUsage().heapUsed;
  try { rafCb(t); } catch (e) {
    errors++; if (errors < 4) console.error('frame error @', sec.toFixed(1), 's:', e.stack); if (errors > 20) break;
  }

  const w = app.world;
  for (const a of app.animals) {
    seenStates.add(a.species + ':' + a.state);
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) { boundsErr++; continue; }
    if (a.x < -w.width || a.x > 2 * w.width || a.y < w.groundTop - 1 || a.y > w.groundBottom + 2) {
      boundsErr++; if (boundsErr < 4) console.log('bounds', a.name, a.x.toFixed(1), a.y.toFixed(1), a.state);
    }
    if (a.state === 'flee') fleeFrames++;
  }
  for (const b of app.weather.lightning.bolts) {
    if (!b.active || b.cloudOnly) continue;
    for (const a of app.animals) {
      const sx = a.screenX(), hw = a.halfWidth;
      const check = (pts, n) => { for (let i = 0; i < n; i++) if (Math.abs(pts[2 * i] - sx) <= hw && pts[2 * i + 1] >= w.groundTop - a.height) violations++; };
      check(b.pts, b.n); for (let k = 0; k < b.nb; k++) check(b.branches[k].pts, b.branches[k].n);
    }
  }
  if (app.weather.tornado.active) tornadoFrames++;
  maxParticles = Math.max(maxParticles, app.particles.count);
}
if (global.gc) global.gc();
const heapEnd = process.memoryUsage().heapUsed;
console.log('\n=== RESULTS ===');
console.log('simulated seconds', (t / 1000).toFixed(0), 'frames', frames, 'ctx calls', stats.calls);
console.log('frame errors', errors, '| NaN/undefined draw args', stats.nan, stats.nanSamples);
console.log('lightning strikes', app.weather.lightning.strikes, 'cloud flashes', app.weather.lightning.cloudFlashes, '| SAFETY VIOLATIONS', violations);
console.log('animal bounds errors', boundsErr, '| tornado frames', tornadoFrames, '| flee frames', fleeFrames);
console.log('particles peak', maxParticles, 'pool cap', app.particles.pool.capacity, 'denied', app.particles.pool.denied, 'live now', app.particles.count);
console.log('season cycles', app.season.cycles, 'season now', app.season.season, 't', app.season.t.toFixed(2), '| snowCover', app.world.env.snowCover.toFixed(2));
console.log('states seen:', [...seenStates].sort().join(', '));
console.log('heap MB start/mid/end', (heapStart / 1048576).toFixed(1), (heapMid / 1048576).toFixed(1), (heapEnd / 1048576).toFixed(1));
console.log('resized small+back', resized, '| final world', app.world.width, app.world.height, 'groundBottom', app.world.groundBottom.toFixed(0));
const ok = errors === 0 && violations === 0 && boundsErr === 0 && stats.nan === 0;
console.log(ok ? 'SMOKE TEST PASSED' : 'SMOKE TEST FAILED');
process.exit(ok ? 0 : 2);
