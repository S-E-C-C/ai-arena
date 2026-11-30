// Smoke test: boots the REAL application modules against the stub three.js / fake DOM and drives a long
// scripted session (auto cycle, every season, every time preset, UI + camera input, resize, quality changes).
//   node --expose-gc tests/smoke.js [width height]
'use strict';
const path = require('path');
const { installDom, stats } = require('./mock-three.js');

const W = parseInt(process.argv[2], 10) || 960, H = parseInt(process.argv[3], 10) || 600;
const dom = installDom(W, H);
global.__LI_SYNC_BOOT = true;            // boot synchronously on require (the browser defers one frame so the loader can paint)
const errors = [], warns = [];
console.error = (...a) => errors.push(a.map(String).join(' '));
console.warn = (...a) => warns.push(a.map(String).join(' '));
const log = console.log;

const root = path.join(__dirname, '..');
['src/core.js', 'src/world.js', 'src/toolkit.js', 'src/island.js', 'src/river.js', 'src/bigben.js', 'src/landmarks.js', 'src/town.js', 'src/nature.js',
  'src/sky.js', 'src/daynight.js', 'src/weather.js', 'src/controls.js', 'src/audio.js', 'src/ui.js', 'main.js'].forEach((f) => require(path.join(root, f)));

const NS = global.LondonIsland, app = global.LondonIslandApp;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; log('  FAIL: ' + m); } };

let now = 1000;
function frame(n, dtMs) {
  for (let i = 0; i < (n || 1); i++) { now += dtMs || 16.667; const cb = global.__raf; global.__raf = null; if (!cb) throw new Error('rAF not re-armed'); cb(now); }
}
const summary = (label) => {
  const a = app.atm, w = app.weather, S = a.season, L = w.layers;
  log(`  [${label}] t=${app.time.toFixed(1)}s season-w=[${app.weather.timeline.weights.map((x) => x.toFixed(2))}] phase=${app.cycle.clock.phase.toFixed(3)} ${a.name} ${a.hours.toFixed(1)}h el=${a.elDeg.toFixed(0)}° ` +
    `lamps=${a.lamps.toFixed(2)} fog=${a.fogDensity.toFixed(4)} sunI=${a.sunIntensity.toFixed(2)} | alive leaf=${L.leaf.pool.alive} petal=${L.petal.pool.alive} snow=${L.snow.pool.alive} rain=${L.rain.pool.alive} | draws=${stats.drawCalls} snowU=${NS.kit.hooks.snow.value.toFixed(2)}`);
};

log(`== boot (${W}x${H})`);
ok(app && app.ready, 'app booted and is ready');
if (!app || !app.ready) { log(errors.join('\n')); process.exit(1); }
ok(app.mods.length >= 12, 'modules constructed: ' + app.mods.map((m) => m.name).join(','));
ok(errors.length === 0, 'no errors during construction: ' + errors.join(' | '));
log('  modules:', app.mods.map((m) => m.name).join(', '));
log(`  placed: houses ${app.town.houses}, lamps ${app.town.lampCount}, trees ${app.nature.trees.length}, pines ${app.nature.pineCount}, birds ${app.sky.birdN}`);
ok(app.town.houses >= 7 && app.town.lampCount >= 8 && app.nature.trees.length >= 10, 'enough props survived collision filtering');
log('  hook compiled materials:', stats.compiled.length, ' compile errors:', stats.errors.join(';') || 'none');
frame(1);
ok(stats.renders > 0, 'rendered at least once');
log('  snow-hook programs compiled:', stats.compiled.length, ' hook/skeleton mismatches:', stats.errors.join(';') || 'none');
ok(stats.errors.length === 0, 'onBeforeCompile replacements match the toon shader skeleton');
log('  first frame: draw calls', stats.drawCalls, 'triangles', app.renderer.info.render.triangles, 'geometries', app.renderer.info.memory.geometries);
ok(app.compact === (W < 520 || H < 340), 'compact mode flag follows stage size');

log('== 140 s of automatic cycle (a full year = 4 x 32 s, ~9 days)');
const seenSeasons = new Set(), seenNames = new Set();
let maxLeaf = 0, maxSnow = 0, maxPetal = 0, maxRain = 0, lampsOnEvents = 0, lampsOffEvents = 0, minL = 9, maxL = 0;
for (let i = 0; i < 140 * 60; i++) {
  frame(1);
  seenSeasons.add(app.weather.timeline.index); seenNames.add(app.atm.name);
  const L = app.weather.layers;
  maxLeaf = Math.max(maxLeaf, L.leaf.pool.alive); maxSnow = Math.max(maxSnow, L.snow.pool.alive); maxPetal = Math.max(maxPetal, L.petal.pool.alive); maxRain = Math.max(maxRain, L.rain.pool.alive);
  if (app.cycle.events.lampsOn) lampsOnEvents++; if (app.cycle.events.lampsOff) lampsOffEvents++;
  minL = Math.min(minL, app.atm.lamps); maxL = Math.max(maxL, app.atm.lamps);
  if (i % 600 === 0) summary('auto');
}
ok(seenSeasons.size === 4, 'all four seasons shown automatically: ' + [...seenSeasons]);
ok(['Dawn', 'Day', 'Dusk', 'Night'].every((n) => seenNames.has(n)), 'all four day phases shown: ' + [...seenNames]);
ok(maxLeaf > 200 && maxSnow > 400 && maxPetal > 100 && maxRain > 50, `particles appear in their seasons (leaf ${maxLeaf}, snow ${maxSnow}, petal ${maxPetal}, rain ${maxRain})`);
ok(lampsOnEvents >= 8 && lampsOffEvents >= 8, `lights toggled each day (on ${lampsOnEvents}, off ${lampsOffEvents} in 140 s = 9 days)`);
ok(minL === 0 && maxL === 1, 'lamps reach fully off and fully on');
ok(errors.length === 0, 'no console errors in auto cycle: ' + errors.slice(0, 3).join(' | '));
ok(stats.nan.length === 0, 'no NaN/Infinity reached the renderer: ' + stats.nan.slice(0, 3).join(' | '));
ok(Object.keys(app.broken).length === 0, 'no stage disabled: ' + JSON.stringify(app.broken));
ok(app.mods.every((m) => !m.failed), 'no module disabled: ' + app.mods.filter((m) => m.failed).map((m) => m.name));

log('== every season locked from the HUD, every time preset');
const hud = app.ui;
for (let k = 0; k < 4; k++) {
  hud.seasonClick(k);
  frame(60 * 6);
  summary('lock ' + NS.core.SEASONS[k].id);
  const w = app.weather.timeline.weights;
  ok(w[k] > 0.99, 'weights converge to season ' + k);
  const L = app.weather.layers;
  if (k === 2) ok(L.leaf.pool.alive > 300 && L.snow.pool.alive === 0, 'autumn: leaves fall, no snow (' + L.leaf.pool.alive + ')');
  if (k === 3) ok(L.snow.pool.alive > 600 && L.leaf.pool.alive === 0 && NS.kit.hooks.snow.value > 0.99, 'winter: snow falls & covers the world (' + L.snow.pool.alive + ')');
  if (k === 1) ok(L.snow.pool.alive + L.leaf.pool.alive + L.petal.pool.alive === 0, 'summer: clear sky, no particles');
  if (k === 0) ok(L.petal.pool.alive > 100, 'spring: petals (' + L.petal.pool.alive + ')');
  for (let p = 0; p < 4; p++) { hud.nextTime(); frame(60 * 2); }
  ok(app.cycle.clock.tween === null, 'time preset tween finished');
}
hud.setAutoSeasons(true); frame(5);
ok(app.weather.timeline.auto, 'auto seasons resumes');

log('== pause / scrub / sound / debug / drawer / quality via the HUD');
hud.togglePause(); const ph = app.cycle.clock.phase; frame(120); ok(app.cycle.clock.phase === ph, 'pause freezes the day clock');
hud.togglePause();
hud.el.slider.value = '500'; hud.el.slider.dispatch('input', {}); ok(Math.abs(app.cycle.clock.phase - 0.5) < 1e-6, 'slider sets the phase'); hud.el.slider.dispatch('change', {});
hud.toggleSound(); frame(2);
hud.setDebug(true); frame(60); ok(hud.el.debug.textContent.includes('FPS'), 'debug read-out: ' + hud.el.debug.textContent);
hud.toggleDrawer(true); frame(30); hud.toggleDrawer(false);
['low', 'medium', 'high', 'auto'].forEach((q) => { app.setQualityMode(q); frame(10); });
hud.toggleHud(); hud.toggleHud();

log('== camera: drag, inertia, wheel, pinch, keys, reset');
const rig = app.rig, cv = app.canvas;
const az0 = rig.azS;
cv.dispatch('pointerdown', { pointerId: 1, clientX: 300, clientY: 300, button: 0 });
for (let i = 1; i <= 20; i++) { cv.dispatch('pointermove', { pointerId: 1, clientX: 300 + i * 12, clientY: 300 + i * 2 }); frame(1); }
cv.dispatch('pointerup', { pointerId: 1 });
frame(60);
ok(Math.abs(rig.azS - az0) > 0.5, 'dragging right rotated the view by ' + (rig.azS - az0).toFixed(2) + ' rad');
ok(Math.abs(rig.azVel) < 3.6, 'inertia bounded');
const pos = app.camera.position;
ok([pos.x, pos.y, pos.z].every(Number.isFinite), 'camera position finite');
cv.dispatch('wheel', { deltaY: -300, preventDefault() {}, ctrlKey: false });
frame(30);
cv.dispatch('pointerdown', { pointerId: 1, clientX: 200, clientY: 200 }); cv.dispatch('pointerdown', { pointerId: 2, clientX: 300, clientY: 200 });
for (let i = 0; i < 10; i++) { cv.dispatch('pointermove', { pointerId: 2, clientX: 300 + i * 8, clientY: 200 }); frame(1); }
cv.dispatch('pointerup', { pointerId: 1 }); cv.dispatch('pointerup', { pointerId: 2 }); frame(20);
(global.__winListeners.keydown || []).forEach((fn) => { ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', 'r', '1', '2', '3', '4', '0', 't', ' ', 'a', 'd', 'm', 'h', 'h', 's', 'Escape'].forEach((key) => fn({ key, target: { tagName: 'DIV' }, preventDefault() {} })); });
frame(120);
ok(Number.isFinite(rig.distance) && rig.distance > 10 && rig.distance < 200, 'rig distance sane: ' + rig.distance.toFixed(1));
rig.reset(); rig.autoRotate = true; frame(90);        // (the 'a' key above toggled auto-rotate off)
log('  idle auto-rotate: az before', rig.az.toFixed(3));
frame(60 * 9); ok(rig.az !== rig.defaults.az, 'auto-rotate engages after idle'); log('  az after 9 s idle', rig.az.toFixed(3));

log('== resize: 1280x720 -> 320x200 embed -> portrait phone');
[[1280, 720], [320, 163], [320, 200], [390, 700], [960, 600]].forEach(([w, h]) => {
  dom.els.stage.clientWidth = w; dom.els.stage.clientHeight = h;
  app.resize(); frame(5);
  const asp = app.camera.aspect;
  log(`  stage ${w}x${h}: aspect ${asp.toFixed(2)} compact=${app.compact} fit distance=${app.rig.fit.toFixed(1)} camera.y=${app.camera.position.y.toFixed(1)}`);
  ok(Math.abs(asp - w / h) < 0.01, 'aspect follows stage');
});

log('== URL deep link');
// (applyUrlParams is exercised at boot with an empty query; call it with a fake query)
global.location.search = '?season=winter&time=night&pause=1&rotate=0&debug=1';
app.applyUrlParams(); frame(30);
ok(app.weather.timeline.index === 3 && !app.weather.timeline.auto, 'season=winter honoured');
ok(Math.abs(app.cycle.clock.phase - 0.76) < 1e-6 && app.cycle.clock.paused, 'time=night & pause=1 honoured');
summary('deep link');
global.location.search = '';

log('== soak: 6 simulated minutes at 60 fps, watching memory-ish counters');
hud.setAutoSeasons(true); app.cycle.clock.paused = false; app.rig.autoRotate = true;
if (global.gc) global.gc();
const heap0 = process.memoryUsage().heapUsed, geos0 = app.renderer.info.memory.geometries, tex0 = app.renderer.info.memory.textures;
let sceneObjs0 = 0; app.scene.traverse(() => sceneObjs0++);
const t0 = Date.now();
frame(60 * 360);
const wall = Date.now() - t0;
if (global.gc) global.gc();
const heap1 = process.memoryUsage().heapUsed;
let sceneObjs1 = 0; app.scene.traverse(() => sceneObjs1++);
log(`  ${(60 * 360)} frames in ${wall} ms wall (${(wall / (60 * 360)).toFixed(2)} ms/frame CPU incl. mock) · heap ${(heap0 / 1e6).toFixed(1)} -> ${(heap1 / 1e6).toFixed(1)} MB · scene objects ${sceneObjs0} -> ${sceneObjs1} · geometries ${geos0} -> ${app.renderer.info.memory.geometries} · textures ${tex0} -> ${app.renderer.info.memory.textures}`);
ok(sceneObjs1 === sceneObjs0, 'scene graph size constant (no object leak)');
ok(app.renderer.info.memory.geometries === geos0 && app.renderer.info.memory.textures === tex0, 'GPU resource counts constant');
ok(heap1 - heap0 < 12e6, 'heap growth < 12 MB over 6 minutes (' + ((heap1 - heap0) / 1e6).toFixed(1) + ' MB)');
ok(errors.length === 0, 'no console errors at all: ' + errors.slice(0, 3).join(' | '));
ok(stats.nan.length === 0, 'no NaN reached the renderer: ' + stats.nan.slice(0, 3).join(' | '));
ok(Object.keys(app.broken).length === 0 && app.mods.every((m) => !m.failed), 'nothing disabled');
if (warns.length) log('  warnings:', warns.slice(0, 5).join(' | '));

log(fails ? `\n${fails} FAILURE(S)` : '\nALL SMOKE TESTS PASSED');
process.exit(fails ? 1 : 0);
