// Headless smoke test (optional, not needed to run the page).
// Mocks the DOM + Canvas 2D context, loads the real modules and simulates N minutes at 60 fps
// while cycling all weathers / seasons. Reports pool growth, NaNs, non-finite canvas args and
// whether any lightning bolt ever overlapped an animal.
// usage: node tools/smoke-test.js [width] [height] [minutes]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');

const W = +process.argv[2] || 1280, H = +process.argv[3] || 800, MINUTES = +process.argv[4] || 32;

function ctxProxy() {
  const grad = { addColorStop() {} };
  const target = {
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    measureText: () => ({ width: 10 }),
  };
  let calls = 0, badArgs = 0;
  return new Proxy(target, {
    get(t, k) {
      if (k === '__calls') return calls;
      if (k === '__bad') return badArgs;
      if (k in t) return t[k];
      return function (...args) {
        calls++;
        for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) { badArgs++; if (badArgs < 5) console.log('non-finite arg to', k, args); }
        if ((k === 'arc' ? args.slice(2, 3) : k === 'ellipse' ? args.slice(2, 4) : []).some((v) => typeof v === 'number' && v < 0)) { badArgs++; if (badArgs < 5) console.log('negative radius', k, args); }
      };
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
const ctx = ctxProxy();
function el(id) {
  return {
    id, hidden: id === 'panel' || id === 'debug', dataset: {}, style: {}, textContent: '', innerHTML: '', checked: id === 'optAuto' || id === 'optMood',
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, setAttribute() {}, getContext: () => ctx,
    getBoundingClientRect: () => id === 'controls' ? (H < 340 ? { top: H - 41, height: 38, left: 0, width: 280 } : { top: H - 60, height: 52, left: 0, width: 400 }) : { top: 0, left: 0, width: W, height: H },
    clientWidth: W, clientHeight: H, width: 0, height: 0,
  };
}
const els = {};
const weatherBtns = ['sunny', 'rain', 'heavy', 'snow', 'thunder', 'tornado'].map((w) => { const e = el('w'); e.dataset.weather = w; return e; });
let rafCb = null;
const sandbox = {
  console, Math, Float32Array, Array, Object, Number, String, JSON, Proxy, Infinity, NaN, isFinite,
  setTimeout: () => 0, clearTimeout() {},
  performance: { now: () => 0 },
  requestAnimationFrame: (cb) => { rafCb = cb; },
  innerWidth: W, innerHeight: H, devicePixelRatio: 1,
  addEventListener() {},
  document: {
    readyState: 'complete',
    getElementById: (id) => (els[id] = els[id] || el(id)),
    querySelectorAll: () => weatherBtns,
    addEventListener() {},
    documentElement: { style: { setProperty() {} } },
    body: { dataset: {} },
  },
};
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['js/utils.js', 'js/pool.js', 'js/particles.js', 'js/environment.js', 'js/weather.js', 'js/background.js', 'js/animals.js', 'main.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f });
}
const app = sandbox.savannah;
const order = sandbox.SV.WEATHER_ORDER;
let t = 0, hits = 0, nanCount = 0, wraps = 0;
const dt = 1 / 60;
const frames = MINUTES * 60 * 60;
const lastX = app.animals.map((a) => a.x);
let createdAt5 = 0;
let maxCount = 0;
const states = {};
const seenClimb = new Set();
for (let f = 0; f < frames; f++) {
  t += dt;
  // change weather every 7 s; toggle season manually sometimes
  if (f % 420 === 0) app.requestWeather(order[(f / 420) % 6 | 0]);
  if (f % 2500 === 1234) app.season.toggle('manual');
  if (f === 600) { sandbox.innerWidth = 900; } // nothing; resize test below
  if (f === 900) { app.resize(); }
  rafCb(t * 1000);
  // checks
  for (let i = 0; i < app.animals.length; i++) {
    const a = app.animals[i];
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.scale)) { nanCount++; if (nanCount < 4) console.log('NaN', a.name, a.x, a.y, a.d); }
    if (a.x < lastX[i] - app.world.W * 0.5) wraps++;
    lastX[i] = a.x;
  }
  for (const b of app.weather.lightning.bolts) {
    for (const a of app.animals) {
      if (a.bounds.x1 > b.minX && a.bounds.x0 < b.maxX) hits++;
    }
  }
  states[app.herd.state] = (states[app.herd.state] || 0) + 1;
  states['pride_' + app.pride.state] = (states['pride_' + app.pride.state] || 0) + 1;
  for (const l of app.leopards) seenClimb.add(l.state);
  if (app.weather.tornado.active) states.tornadoActive = (states.tornadoActive || 0) + 1;
  maxCount = Math.max(maxCount, app.particles.count);
  if (f === 5 * 3600) createdAt5 = app.particles.pool.created;
  if (f % 3600 === 0) app.ui.tick();
}
const P = app.particles.pool;
console.log(JSON.stringify({
  W, H, minutes: MINUTES, unit: app.world.unit.toFixed(3),
  ctxCalls: ctx.__calls, badArgs: ctx.__bad, nanCount, boltHitsDetected: hits, wraps,
  strikes: app.weather.lightning.strikes, aborted: app.weather.lightning.aborted, deferred: app.weather.lightning.deferred,
  poolCreated: P.created, createdAt5min: createdAt5, poolFree: P.free.length, active: app.particles.count, peak: P.peak, maxCount, rejected: P.rejected,
  puddles: app.weather.puddles.active.length, states, leopardStates: [...seenClimb],
  season: app.season.season, blend: app.season.blend.toFixed(2),
}, null, 1));
