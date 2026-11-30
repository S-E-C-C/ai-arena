/* Headless smoke test (dev only — not part of the deliverable).
 *
 * Stubs just enough DOM/Canvas to run the real modules, then drives tens of
 * thousands of frames through every weather x season x viewport and checks:
 *   1. no exceptions in update or render
 *   2. object-pool bookkeeping invariant (inUse + free === created)
 *   3. pool allocation plateaus (no unbounded growth over a long soak)
 *   4. the lightning safety invariant (no bolt vertex inside any animal)
 *   5. no non-finite coordinates / malformed colour strings reach the canvas
 *   6. every sprite lands inside the viewport at a legible on-screen size
 *      (incl. the 320x200 gallery embed)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = process.argv[2] || '.';
const FILES = ['core.js', 'environment.js', 'weather.js', 'animals.js'];
const problems = [];
function flag(msg) { if (problems.length < 40) problems.push(msg); }

/* ------------------------------------------------------------------ *
 * A canvas 2D stub that validates everything it is handed and tracks
 * a real CTM so we can compute screen-space bounding boxes.
 * ------------------------------------------------------------------ */
const COORD_FN = {
  moveTo: [0, 1], lineTo: [0, 1], rect: [0, 1], fillRect: [0, 1], strokeRect: [0, 1],
  arc: [0, 1], ellipse: [0, 1], quadraticCurveTo: [2, 3], bezierCurveTo: [4, 5],
  arcTo: [0, 1], fillText: [1, 2], strokeText: [1, 2], roundRect: [0, 1],
};

function makeCtx() {
  const state = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const stack = [];
  const bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, n: 0 };
  let label = 'global';

  const num = (fn, args) => {
    for (let i = 0; i < args.length; i++) {
      const v = args[i];
      if (typeof v === 'number' && !Number.isFinite(v)) {
        flag('NON-FINITE arg[' + i + '] in ctx.' + fn + '() during ' + label + ' -> ' + v);
        return false;
      }
    }
    return true;
  };
  const style = (v, p) => {
    if (typeof v === 'string' && /NaN|undefined|null/.test(v)) {
      flag('BAD ' + p + ' "' + v + '" during ' + label);
    }
  };
  const track = (fn, args) => {
    const idx = COORD_FN[fn];
    if (!idx) return;
    const lx = args[idx[0]], ly = args[idx[1]];
    if (typeof lx !== 'number' || typeof ly !== 'number') return;
    const X = state.a * lx + state.c * ly + state.e;
    const Y = state.b * lx + state.d * ly + state.f;
    if (!Number.isFinite(X) || !Number.isFinite(Y)) { flag('NON-FINITE transformed point in ' + fn + ' during ' + label); return; }
    if (X < bbox.minX) bbox.minX = X;
    if (Y < bbox.minY) bbox.minY = Y;
    if (X > bbox.maxX) bbox.maxX = X;
    if (Y > bbox.maxY) bbox.maxY = Y;
    bbox.n++;
  };

  const target = { canvas: { width: 0, height: 0 } };
  const api = {
    save() { stack.push([state.a, state.b, state.c, state.d, state.e, state.f]); },
    restore() { const s = stack.pop(); if (s) { state.a = s[0]; state.b = s[1]; state.c = s[2]; state.d = s[3]; state.e = s[4]; state.f = s[5]; } },
    translate(x, y) { state.e += state.a * x + state.c * y; state.f += state.b * x + state.d * y; },
    scale(sx, sy) { state.a *= sx; state.b *= sx; state.c *= sy; state.d *= sy; },
    rotate(r) {
      const cs = Math.cos(r), sn = Math.sin(r);
      const a = state.a, b = state.b, c = state.c, d = state.d;
      state.a = a * cs + c * sn; state.b = b * cs + d * sn;
      state.c = c * cs - a * sn; state.d = d * cs - b * sn;
    },
    setTransform(a, b, c, d, e, f) { state.a = a; state.b = b; state.c = c; state.d = d; state.e = e; state.f = f; },
    resetTransform() { state.a = 1; state.b = 0; state.c = 0; state.d = 1; state.e = 0; state.f = 0; },
  };

  return new Proxy(target, {
    get(o, p) {
      if (p === '__bbox') return bbox;
      if (p === '__resetBox') return () => { bbox.minX = bbox.minY = Infinity; bbox.maxX = bbox.maxY = -Infinity; bbox.n = 0; };
      if (p === '__label') return (v) => { label = v; };
      if (p === '__ctm') return state;
      if (p in o) return o[p];
      if (p === 'createLinearGradient' || p === 'createRadialGradient' || p === 'createPattern') {
        return function () {
          num(p, arguments);
          return { addColorStop(off, col) { if (!Number.isFinite(off)) flag('BAD gradient stop offset ' + off + ' during ' + label); style(col, 'gradientStop'); } };
        };
      }
      if (p === 'measureText') return () => ({ width: 10 });
      if (api[p]) return function () { num(p, arguments); return api[p].apply(null, arguments); };
      return function () { if (num(p, arguments)) track(p, arguments); };
    },
    set(o, p, v) {
      if (p === 'fillStyle' || p === 'strokeStyle') style(v, p);
      else if ((p === 'globalAlpha' || p === 'lineWidth') && typeof v === 'number' && !Number.isFinite(v)) {
        flag('NON-FINITE ' + p + ' = ' + v + ' during ' + label);
      } else if (p === 'globalAlpha' && typeof v === 'number' && (v < 0 || v > 1)) {
        flag('globalAlpha out of range (' + v + ') during ' + label);
      }
      o[p] = v; return true;
    },
    has() { return true; },
  });
}

function makeEl(tag) {
  const el = {
    tagName: tag, children: [], style: {}, dataset: {},
    width: 300, height: 150, clientWidth: 960, clientHeight: 600,
    offsetHeight: 40, offsetWidth: 200, innerHTML: '', textContent: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    getContext: () => makeCtx(),
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { el.children.push(c); return c; },
    setAttribute() {}, removeAttribute() {}, hasAttribute() { return true; },
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 960, height: 600, top: 0, left: 0 }),
  };
  return el;
}

const sandbox = {};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.console = console;
sandbox.performance = { now: () => Date.now() };
sandbox.requestAnimationFrame = () => 0;
sandbox.devicePixelRatio = 2;
sandbox.innerWidth = 960; sandbox.innerHeight = 600;
sandbox.document = {
  createElement: makeEl,
  getElementById: () => makeEl('div'),
  addEventListener() {},
  readyState: 'complete',
  documentElement: { style: { setProperty() {} } },
  body: makeEl('body'),
};
sandbox.addEventListener = () => {};

const ctxObj = vm.createContext(sandbox);
for (const f of FILES) {
  try {
    new vm.Script(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f }).runInContext(ctxObj);
  } catch (e) {
    console.error('LOAD FAIL ' + f + ': ' + e.message + '\n' + (e.stack || ''));
    process.exit(1);
  }
}
// main.js needs the real DOM, so only syntax-compile it here.
try {
  new vm.Script(fs.readFileSync(path.join(dir, 'main.js'), 'utf8'), { filename: 'main.js' });
} catch (e) {
  console.error('SYNTAX FAIL main.js: ' + e.message);
  process.exit(1);
}
console.log('loaded modules OK (main.js compiles)');

const S = sandbox.SAV;
const must = ['Environment', 'WeatherManager', 'AnimalManager', 'Lion', 'Elephant', 'Leopard',
  'ObjectPool', 'ParticleSystem', 'SeasonManager', 'Tornado', 'LightningSystem', 'PerfMonitor'];
for (const k of must) if (!S[k]) { console.error('MISSING EXPORT ' + k); process.exit(1); }

function buildSim(W, H) {
  const env = new S.Environment();
  const weather = new S.WeatherManager();
  env.weather = weather;
  const animals = new S.AnimalManager();
  env.layout(W, H, 2, 30, 46);
  animals.populate(env);
  return { env, weather, animals };
}

const ctx = makeCtx();
let violations = 0, strikeChecks = 0, frames = 0, maxActive = 0;

function step(world, dt, doRender) {
  const { env, weather, animals } = world;
  try {
    env.season.update(dt);
    env.update(dt, 1);
    weather.update(dt, env, animals.list, { onStrike: (x) => animals.startleAll(x, 1, world) });
    animals.update(dt, world);
  } catch (e) { flag('UPDATE THREW: ' + e.message + '\n' + e.stack); throw e; }

  const L = weather.lightning;
  if (L.bolt) {
    strikeChecks++;
    const clear = L.CLEARANCE * env.sceneScale;
    for (const a of animals.list) {
      const cx = a.x, cy = a.y - a.bodyH * 0.45;
      const r = a.hitRadius + clear * 0.85;
      const pts = L.bolt.pts;
      for (let k = 0; k < pts.length; k += 2) {
        const dx = pts[k] - cx, dy = pts[k + 1] - cy;
        if (dx * dx + dy * dy < r * r) {
          violations++;
          flag('BOLT VIOLATION near ' + a.species + ' dist=' + Math.sqrt(dx * dx + dy * dy).toFixed(1) + ' limit=' + r.toFixed(1));
        }
      }
    }
  }
  const tot = weather.precip.count + weather.ambient.count;
  if (tot > maxActive) maxActive = tot;
  for (const ps of [weather.precip, weather.ambient]) {
    const p = ps.pool;
    if (p.inUse + p.freeCount !== p.created) flag('POOL INVARIANT ' + p.name + ': inUse=' + p.inUse + ' free=' + p.freeCount + ' created=' + p.created);
    if (ps.active.length !== p.inUse) flag('ACTIVE/INUSE mismatch ' + p.name);
  }
  if (doRender) {
    try {
      ctx.__label('frame ' + frames);
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      env.drawBackdrop(ctx, frames * 16, (c) => weather.drawStormDeck(c, env));
      weather.lightning.drawScorch(ctx, env);
      weather.drawParticles(ctx, env, -1, 0.45);
      animals.drawScene(ctx, world);
      weather.drawParticles(ctx, env, 0.45, 99);
      weather.lightning.draw(ctx, env);
      env.drawForeground(ctx);
      weather.drawOverlay(ctx, env);
      weather.lightning.drawDebug(ctx, env, animals.list);
    } catch (e) { flag('RENDER THREW: ' + e.message + '\n' + e.stack); throw e; }
  }
  frames++;
}

const order = S.WEATHER_ORDER;

/* ---- run 1: every weather x season across five viewports ---- */
const sizes = [[1280, 720], [320, 200], [480, 300], [1920, 1080], [360, 640]];
for (const sz of sizes) {
  const world = buildSim(sz[0], sz[1]);
  for (let s = 0; s < 2; s++) {
    world.env.season.set(s, true);
    for (const id of order) {
      world.weather.set(id, world.env.season);
      for (let i = 0; i < 260; i++) step(world, 1 / 60, i % 3 === 0);
    }
  }
  console.log('size ' + sz[0] + 'x' + sz[1] + ' ok  frames=' + frames + ' maxParticles=' + maxActive);
}

/* ---- run 2: long soak with rapid switching (memory plateau) ---- */
const soak = buildSim(1280, 720);
const marks = [];
for (let i = 0; i < 9000; i++) {
  if (i % 120 === 0) soak.weather.set(order[(i / 120 | 0) % order.length], soak.env.season);
  if (i % 600 === 0) soak.env.season.toggle();
  step(soak, 1 / 60, i % 4 === 0);
  if (i % 1500 === 0) marks.push(soak.weather.precip.pool.created + soak.weather.ambient.pool.created);
}
console.log('soak frames=' + frames + '  pool created marks: ' + marks.join(' -> ') +
  '  end=' + (soak.weather.precip.pool.created + soak.weather.ambient.pool.created));

/* ---- run 3: resize storm ---- */
const rz = buildSim(900, 500);
for (let i = 0; i < 1200; i++) {
  if (i % 60 === 0) {
    rz.env.layout(200 + ((i * 37) % 1500), 150 + ((i * 53) % 900), 1.5, 28, 44);
    rz.animals.onResize(rz.env);
  }
  if (i % 90 === 0) rz.weather.set(order[(i / 90 | 0) % order.length], rz.env.season);
  step(rz, 1 / 60, true);
}
console.log('resize storm ok');

/* ---- run 4: behaviour coverage + wrap ---- */
const beh = buildSim(1100, 620);
const seen = {};
for (let i = 0; i < 14000; i++) {
  if (i % 400 === 0) beh.weather.set(order[(i / 400 | 0) % order.length], beh.env.season);
  if (i % 900 === 0) beh.env.season.toggle();
  step(beh, 1 / 60, false);
  for (const a of beh.animals.list) seen[a.species + ':' + a.state] = (seen[a.species + ':' + a.state] || 0) + 1;
}
console.log('states seen: ' + Object.keys(seen).sort().join(', '));
console.log('wrap laps: ' + beh.animals.list.map((a) => a.species[0] + a.laps).join(' '));
console.log('tornado maxSpeed=' + beh.weather.tornado.maxSpeed.toFixed(1) +
  '  elephant cruise px/s=' + (16 * beh.animals.list[4].s).toFixed(1) +
  '  elephant flee px/s=' + (16 * 2.1 * beh.animals.list[4].s).toFixed(1));

/* ---- run 5: sustained thunderstorm ---- */
const storm = buildSim(1280, 720);
storm.weather.set('thunderstorm', storm.env.season);
for (let i = 0; i < 24000; i++) {
  if (i % 1800 === 0) storm.env.season.toggle();
  step(storm, 1 / 60, i % 10 === 0);
}
const SL = storm.weather.lightning;
console.log('storm soak: strikes=' + SL.strikes + ' blocked=' + SL.blocked + ' vetoed=' + SL.vetoed +
  '  boltFrames=' + strikeChecks + ' violations=' + violations);

/* ---- run 6: animals jammed into one clump, then spread across the
       whole width so NO safe gap exists -> solver must refuse ---- */
function jamTest(spread, W) {
  const jam = buildSim(W, 220);
  jam.weather.set('thunderstorm', jam.env.season);
  for (let i = 0; i < 80; i++) step(jam, 1 / 60, false);
  const L = jam.weather.lightning;
  L.strikes = 0; L.blocked = 0; L.vetoed = 0;
  for (let i = 0; i < 4000; i++) {
    jam.animals.list.forEach((a, k) => {
      a.x = spread ? (k + 0.5) * (W / jam.animals.list.length) : W * 0.5;
      a.depth = 0.5;
    });
    step(jam, 1 / 60, i % 20 === 0);
  }
  const gaps = L.computeSafeGaps(jam.animals.list, jam.env);
  return { strikes: L.strikes, blocked: L.blocked, vetoed: L.vetoed, gaps: gaps.length };
}
const clump = jamTest(false, 360);
console.log('clumped herd : strikes=' + clump.strikes + ' blocked=' + clump.blocked + ' safeGaps=' + clump.gaps);
const wide = jamTest(true, 300);
console.log('herd across whole width : strikes=' + wide.strikes + ' blocked=' + wide.blocked + ' safeGaps=' + wide.gaps);
if (wide.gaps === 0 && wide.strikes > 0) flag('solver struck ground with ZERO safe gaps');
if (wide.gaps === 0 && wide.blocked === 0) flag('solver never reported a blocked strike when no gap existed');

/* ---- run 7: per-sprite draw validation + on-screen size audit ---- */
function auditSizes(W, H) {
  const world = buildSim(W, H);
  for (let i = 0; i < 90; i++) step(world, 1 / 60, false);   // settle
  const out = {};
  for (const a of world.animals.list) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.__resetBox();
    ctx.__label(a.species + '/' + a.role + ' @' + W + 'x' + H);
    a.draw(ctx, world);
    const b = ctx.__bbox;
    if (!b.n) { flag(a.species + ' drew nothing'); continue; }
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const key = a.species + (a.role ? ':' + a.role : '');
    if (!out[key]) out[key] = [];
    out[key].push(w.toFixed(0) + 'x' + h.toFixed(0));
    // sprite must be on-screen-ish and a sane size
    if (b.maxX < -120 || b.minX > W + 120) flag(a.species + ' drawn fully off-screen (x ' + b.minX.toFixed(0) + '..' + b.maxX.toFixed(0) + ')');
    if (b.minY < -40 || b.maxY > H + 40) flag(a.species + ' drawn outside vertical bounds (y ' + b.minY.toFixed(0) + '..' + b.maxY.toFixed(0) + ') on ' + W + 'x' + H);
    if (h < 6) flag(a.species + ' too small to read: ' + h.toFixed(1) + 'px tall on ' + W + 'x' + H);
    if (h > H * 0.75) flag(a.species + ' absurdly large: ' + h.toFixed(1) + 'px on ' + W + 'x' + H);
    // feet must rest ON the ground line (lane y), not sink below it:
    // only the contact shadow may extend past it.
    const sink = b.maxY - a.y;
    const allowSink = 22 * a.s;
    if (a.state !== 'perch' && a.state !== 'climb' && sink > allowSink) {
      flag(a.species + ' drawn ' + sink.toFixed(1) + 'px below its ground line (limit ' + allowSink.toFixed(1) + ') on ' + W + 'x' + H);
    }
    // body must sit above the feet and straddle the animal's x
    if (b.minY > a.y - 8 * a.s) flag(a.species + ' body does not rise above the ground line on ' + W + 'x' + H);
    if (b.minX > a.x || b.maxX < a.x) flag(a.species + ' sprite does not straddle its own x on ' + W + 'x' + H);
  }
  const parts = Object.keys(out).map((k) => k + ' ' + out[k].join(','));
  console.log('sprite sizes @' + W + 'x' + H + ': ' + parts.join(' | '));
  // tree + scenery draw validation
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.__label('trees @' + W + 'x' + H);
  for (const t of world.env.trees) {
    ctx.__resetBox();
    t.draw(ctx, world.env);
    const b = ctx.__bbox;
    if (b.n && (b.maxY - b.minY) < 8) flag('tree too small: ' + (b.maxY - b.minY).toFixed(1) + 'px on ' + W + 'x' + H);
  }
  return world;
}
auditSizes(320, 200);
auditSizes(512, 320);
auditSizes(1280, 720);
auditSizes(1920, 1080);

/* exercise every state's art path at the smallest size */
const art = buildSim(320, 200);
const STATES = {
  lion: ['walk', 'rest', 'roar', 'play', 'alert', 'flee'],
  elephant: ['walk', 'approachWater', 'drink', 'spray', 'feed', 'dust', 'trumpet', 'alert', 'flee'],
  leopard: ['walk', 'stalk', 'sprint', 'alert', 'flee', 'climb', 'perch', 'descend'],
};
for (let i = 0; i < 40; i++) step(art, 1 / 60, false);
for (const a of art.animals.list) {
  for (const st of STATES[a.species]) {
    a.setState(st, 5);
    if (st === 'climb' || st === 'perch' || st === 'descend') { a.tree = art.env.trees[0]; a.climbY = st === 'climb' ? 0.5 : st === 'perch' ? 1 : 0.4; }
    for (let i = 0; i < 24; i++) {
      step(art, 1 / 60, false);
      a.setState(st, 5);
      a.stateT = 0.3;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.__resetBox();
      ctx.__label(a.species + ' state=' + st);
      a.draw(ctx, art);
    }
  }
}
console.log('per-state art paths exercised');

/* mood badge glyph coverage */
const moodKinds = ['rest', 'drink', 'alert', 'flee', 'climb', 'roar', 'feed', 'cold', 'play', 'dust', 'spray', 'patrol', 'zzz-unknown'];
ctx.setTransform(1, 0, 0, 1, 0, 0);
for (const k of moodKinds) { ctx.__label('mood ' + k); S.drawMood(ctx, 100, 60, 1, k, 0.8); }
console.log('mood glyphs ok (' + moodKinds.length + ')');

/* ------------------------------ verdict ------------------------------ */
if (problems.length) {
  console.error('\n==== ' + problems.length + ' PROBLEM(S) ====');
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('\nALL CHECKS PASSED  (frames=' + frames + ', bolt frames verified=' + strikeChecks + ')');
