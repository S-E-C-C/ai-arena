/* Dev-only headless simulation (run with jsc tools/sim.js).
   Boots the real scene code against the three.js mock and runs many simulated
   minutes to check for exceptions, NaNs, pool overflows, leaks and to verify
   the day/night + season behaviour the spec asks for. Not part of the deliverable. */

load('tools/three-mock.js');
load('art.js');
load('controls.js');
load('daynight.js');
load('weather.js');
load('world.js');
load('audio.js');
load('main.js');

const LDN = this.LDN;
const S = this.MOCK_STATS;
let fails = 0, checks = 0;
function ok (cond, msg) {
  checks++;
  if (!cond) { fails++; print('  FAIL: ' + msg); }
}
function finite (v, msg) { ok(typeof v === 'number' && isFinite(v), msg + ' (got ' + v + ')'); }
function snap () { return JSON.parse(JSON.stringify(S)); }

print('=== boot ===');
const app = new LDN.App();
app.init();
const base = snap();
print('after init: geometries=' + base.geometries + ' materials=' + base.materials +
      ' textures=' + base.textures + ' objects=' + base.objects);

/* ---------------------------------------------------------------- */
/* structural checks                                                 */
/* ---------------------------------------------------------------- */
print('=== structure ===');
const w = app.world;
ok(!!w.island && !!w.bigBen && !!w.eye && !!w.bridge, 'all landmarks built');
ok(w.props.houses >= 8, 'houses placed: ' + w.props.houses);
ok(w.props.trees >= 14, 'trees placed: ' + w.props.trees);
ok(w.props.buses.length === 2 && w.props.boats.length === 2, 'vehicles + boats');
ok(w.eye.podCount === 24, 'eye pods: ' + w.eye.podCount);
ok(w.bridge.leaves.length === 2, 'bascule leaves');
ok(LDN.NightLights.materials.length >= 6, 'night emissive materials: ' + LDN.NightLights.materials.length);
ok(LDN.NightLights.lights.length >= 3, 'night point lights: ' + LDN.NightLights.lights.length);
ok(LDN.NightLights.fades.length >= 6, 'night glow sprites: ' + LDN.NightLights.fades.length);
ok(w.props.roadBridges.length >= 1, 'road bridges over the Thames: ' + w.props.roadBridges.length);

/* terrain sanity */
const isl = w.island;
let above = 0, below = 0, minH = 99, maxH = -99;
for (let i = 0; i < 2000; i++) {
  const a = i * 0.618 * 6.283, r = Math.sqrt((i % 100) / 100) * 33;
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  const h = isl.height(x, z);
  finite(h, 'terrain height finite');
  if (h > LDN.CFG.WATER_Y) above++; else below++;
  minH = Math.min(minH, h); maxH = Math.max(maxH, h);
}
ok(above > 1200, 'most of the island is dry land: ' + above + '/2000');
ok(below > 40, 'river bed is below the water line: ' + below + '/2000');
print('terrain height range: ' + minH.toFixed(2) + ' .. ' + maxH.toFixed(2));
const riverMid = isl.height(LDN.River.pts[90].x, LDN.River.pts[90].z);
ok(riverMid < LDN.CFG.WATER_Y, 'river centre is carved below the surface: ' + riverMid.toFixed(2));

/* vertex colours were painted */
let painted = 0;
const ca = isl.colAttr.array;
for (let i = 0; i < ca.length; i += 3) if (ca[i] + ca[i + 1] + ca[i + 2] > 0.05) painted++;
ok(painted > ca.length / 3 * 0.95, 'terrain vertex colours written: ' + painted);

/* ---------------------------------------------------------------- */
/* simulation                                                        */
/* ---------------------------------------------------------------- */
let now = 0;
function run (seconds, dtFn, hook) {
  const end = now / 1000 + seconds;
  while (now / 1000 < end) {
    const dt = dtFn();
    now += dt * 1000;
    app.frame(now);
    if (hook) hook();
  }
}
const fixed60 = () => 1000 / 60 / 1000;
const jitter = () => (1 / 50 + Math.random() * (1 / 24 - 1 / 50));

/* trackers */
let maxLeaf = 0, maxSnow = 0, maxRain = 0, maxMote = 0;
let lightsOnMax = 0, lightsOnMin = 1;
let offBeforeDawnOK = null, onAtDuskOK = null;
let prevLights = app.dayNight.lightsOn;
let bridgeOpened = 0, wraps = 0, prevT = app.dayNight.t;
let nanIssues = 0;
const seasonParticles = [[], [], [], []];

function watch () {
  const dn = app.dayNight, we = app.weather;
  if (!isFinite(dn.t) || !isFinite(dn.lightsOn) || !isFinite(dn.sunElev)) nanIssues++;
  if (!isFinite(app.camera.position.x + app.camera.position.y + app.camera.position.z)) nanIssues++;
  if (!isFinite(app.scene.fog.density) || app.scene.fog.density <= 0) nanIssues++;
  if (dn.t < prevT) wraps++;
  prevT = dn.t;

  lightsOnMax = Math.max(lightsOnMax, dn.lightsOn);
  lightsOnMin = Math.min(lightsOnMin, dn.lightsOn);
  /* the spec: lamps come on when dusk starts, and go off BEFORE dawn */
  if (prevLights < 0.5 && dn.lightsOn >= 0.5) onAtDuskOK = (!dn.rising && dn.sunElev < 0.17 && dn.sunElev > -0.1);
  if (prevLights >= 0.5 && dn.lightsOn < 0.5) offBeforeDawnOK = (dn.rising && dn.sunElev < 0);
  prevLights = dn.lightsOn;

  let leaves = 0;
  for (let i = 0; i < we.leafPools.length; i++) {
    const p = we.leafPools[i];
    leaves += p.count;
    if (p.count > p.max) nanIssues++;
    if (p.mesh.count !== p.count) nanIssues++;
  }
  maxLeaf = Math.max(maxLeaf, leaves);
  maxSnow = Math.max(maxSnow, we.snow.count);
  maxRain = Math.max(maxRain, we.rain.count);
  maxMote = Math.max(maxMote, we.motes.count);
  seasonParticles[we.seasonIndex()].push(we.activeParticles());
  if (app.world.bridge.open > 0.9) bridgeOpened++;

  /* sample a few particle positions for NaN */
  const sp = we.snow.pos;
  for (let i = 0; i < 9; i++) {
    const k = ((Math.random() * we.snow.count) | 0) * 3;
    if (we.snow.count && !isFinite(sp[k] + sp[k + 1] + sp[k + 2])) nanIssues++;
  }
}

print('=== phase 1: 60s @ 60fps ===');
run(60, fixed60, watch);
const after1 = snap();
print('frames rendered: ' + app.renderer.renders + '  day wraps: ' + wraps);
print('alloc delta (geo/mat/tex/obj): ' +
  (after1.geometries - base.geometries) + '/' + (after1.materials - base.materials) + '/' +
  (after1.textures - base.textures) + '/' + (after1.objects - base.objects));
ok(after1.geometries === base.geometries, 'no geometry allocated after init');
ok(after1.materials === base.materials, 'no material allocated after init');
ok(after1.textures === base.textures, 'no texture allocated after init');
ok(after1.objects === base.objects, 'no Object3D allocated after init');

print('=== phase 2: manual season + time controls ===');
for (let s = 0; s < 4; s++) {
  app.weather.skipToSeason(s);
  run(3, fixed60, watch);
  ok(app.weather.seasonIndex() === s, 'skipToSeason(' + s + ') landed on ' + app.weather.season().name);
  run(6, fixed60, watch);
  seasonParticles[s].push(app.weather.activeParticles());
}
['noon', 'dusk', 'night', 'dawn'].forEach(function (p) {
  app.dayNight.skipTo(p);
  run(4, fixed60, watch);
  finite(app.dayNight.t, 'time after skipTo ' + p);
});
app.dayNight.paused = true; app.weather.paused = true;
const tPaused = app.dayNight.t;
run(2, fixed60, watch);
ok(Math.abs(app.dayNight.t - tPaused) < 1e-6, 'pause really stops time');
app.dayNight.paused = false; app.weather.paused = false;
app.dayNight.speed = 4; app.weather.speed = 4;
run(4, fixed60, watch);
app.dayNight.speed = 1; app.weather.speed = 1;

print('=== phase 3: 180s with jittery frame times ===');
run(180, jitter, watch);

print('=== phase 4: resize storm + 240s @ 20fps ===');
[[1440, 900], [320, 200], [768, 1024], [1920, 1080], [320, 200]].forEach(function (d) {
  this.innerWidth = d[0]; this.innerHeight = d[1];
  this.document._els.app.clientWidth = d[0];
  this.document._els.app.clientHeight = d[1];
  app.resize();
  finite(app.camera.fov, 'fov after resize ' + d[0] + 'x' + d[1]);
  finite(app.pixelScale, 'pixelScale after resize');
  ok(app.camera.fov >= 42 && app.camera.fov <= 68, 'fov in range at ' + d[0] + 'x' + d[1] + ': ' + app.camera.fov.toFixed(1));
}, this);
run(240, () => 0.05, watch);

const after4 = snap();
print('=== results ===');
print('geo/mat/tex/obj delta over whole run: ' +
  (after4.geometries - base.geometries) + '/' + (after4.materials - base.materials) + '/' +
  (after4.textures - base.textures) + '/' + (after4.objects - base.objects));
ok(after4.geometries === base.geometries && after4.materials === base.materials &&
   after4.textures === base.textures && after4.objects === base.objects, 'no leak across the whole run');

const mathPer = ((after4.vectors + after4.matrices + after4.colors + after4.quats + after4.eulers) -
                 (base.vectors + base.matrices + base.colors + base.quats + base.eulers)) / app.renderer.renders;
print('math objects allocated per frame: ' + mathPer.toFixed(4));
ok(mathPer < 0.2, 'hot loop is allocation free (' + mathPer.toFixed(4) + '/frame)');

print('peak particles  leaves=' + maxLeaf + ' snow=' + maxSnow + ' rain=' + maxRain + ' motes=' + maxMote);
ok(maxLeaf > 120, 'autumn produces a dense leaf fall: ' + maxLeaf);
ok(maxSnow > 400, 'winter produces dense snow: ' + maxSnow);
ok(maxRain > 100, 'spring drizzle present: ' + maxRain);
ok(maxLeaf <= 570 && maxSnow <= 1700 && maxRain <= 520, 'pools stay inside their budget');

const names = ['spring', 'summer', 'autumn', 'winter'];
for (let i = 0; i < 4; i++) {
  const a = seasonParticles[i];
  if (!a.length) { ok(false, names[i] + ' never active'); continue; }
  let sum = 0, mx = 0;
  for (let k = 0; k < a.length; k++) { sum += a[k]; mx = Math.max(mx, a[k]); }
  print('  ' + names[i] + ': avg ' + (sum / a.length).toFixed(0) + ' particles, peak ' + mx + ' (' + a.length + ' samples)');
}

print('lightsOn range ' + lightsOnMin.toFixed(3) + ' .. ' + lightsOnMax.toFixed(3));
ok(lightsOnMax > 0.95, 'lamps reach full brightness at night');
ok(lightsOnMin < 0.05, 'lamps fully off during the day');
ok(onAtDuskOK === true, 'lamps switch on while the sun is setting (dusk)');
ok(offBeforeDawnOK === true, 'lamps switch off before sunrise (sun still below horizon)');
ok(wraps >= 20, 'many complete day/night rotations: ' + wraps);
ok(bridgeOpened > 0, 'Tower Bridge bascules opened for a boat (' + bridgeOpened + ' frames fully open)');
ok(nanIssues === 0, 'no NaN / overflow issues (' + nanIssues + ')');

/* draw call estimate + night lighting + animation sanity */
let drawables = 0, instanced = 0, sprites = 0, points = 0;
app.scene.traverse(function (o) {
  if (o.isSprite) { sprites++; drawables++; return; }
  if (o.geometry && o.material) {
    drawables++;
    if (o.instanceMatrix) instanced++;
    if (o instanceof this.THREE.Points) points++;
  }
}.bind(this));
print('draw calls (approx): ' + drawables + '  [instanced ' + instanced + ', sprites ' + sprites + ', points ' + points + ']');
ok(drawables < 320, 'draw call budget respected: ' + drawables);

/* hold the clock still at night so the lighting can settle, then inspect */
app.dayNight.skipTo('night');
run(1.2, fixed60, watch);
app.dayNight.paused = true;
run(2.5, fixed60, watch);
let lit = 0, litLights = 0;
LDN.NightLights.materials.forEach(function (e) { if (e.mat.emissiveIntensity > 0.3) lit++; });
LDN.NightLights.lights.forEach(function (e) { if (e.light.visible && e.light.intensity > 0.2) litLights++; });
print('night: lightsOn=' + app.dayNight.lightsOn.toFixed(3) + ' t=' + app.dayNight.t.toFixed(3) +
      ' sunElev=' + app.dayNight.sunElev.toFixed(2));
ok(lit === LDN.NightLights.materials.length, 'every landmark material glows at night (' + lit + '/' + LDN.NightLights.materials.length + ')');
ok(litLights === LDN.NightLights.lights.length, 'every night point light is on (' + litLights + ')');
ok(app.world.birds.im.visible === false, 'birds are hidden at night');

const eye = app.world.eye;
const wheelAng = eye.wheel.rotation.z;
ok(Math.abs(wheelAng) > 0.5, 'the wheel is turning: ' + wheelAng.toFixed(2));
const pm = eye.podIM.instanceMatrix.array;
const podY0 = pm[13];
run(1.0, fixed60, watch);
ok(Math.abs(eye.podIM.instanceMatrix.array[13] - podY0) > 1e-3, 'pods travel around the rim');
/* an upright pod has no rotation in its instance matrix: m01 == m10 == 0 */
ok(Math.abs(pm[1]) < 1e-9 && Math.abs(pm[4]) < 1e-9, 'pods stay perfectly level');

app.dayNight.paused = false;
const hourBefore = app.world.bigBen.hands[0].hour.rotation.z;
run(3, fixed60, watch);
ok(Math.abs(app.world.bigBen.hands[0].hour.rotation.z - hourBefore) > 1e-4, 'Big Ben hands move with the clock');

app.dayNight.skipTo('noon');
run(1.5, fixed60, watch);
app.dayNight.paused = true;
run(3, fixed60, watch);
let dark = 0;
LDN.NightLights.materials.forEach(function (e) { if (e.mat.emissiveIntensity < 0.05) dark++; });
print('noon: lightsOn=' + app.dayNight.lightsOn.toFixed(4) + ' sunElev=' + app.dayNight.sunElev.toFixed(2));
ok(dark === LDN.NightLights.materials.length, 'all lamps are off at midday (' + dark + ')');
ok(app.world.birds.im.visible === true, 'birds fly by day');
app.dayNight.paused = false;

/* camera interaction keeps working while the rest animates */
const az0 = app.controls.azimuth;
app.controls.gAzimuth += 1.2;
run(1.5, fixed60, watch);
ok(Math.abs(app.controls.azimuth - az0) > 0.5, 'drag rotates the camera (azimuth moved)');
app.controls.reset();
run(1.5, fixed60, watch);

/* day length check: how long does one cycle take at speed 1 */
app.dayNight.t = 0.0; app.dayNight.speed = 1; app.weather.speed = 1;
let tt = 0;
while (app.dayNight.t < 0.999 && tt < 40) { now += 16.666; app.frame(now); tt += 1 / 60; }
print('one full day took ' + tt.toFixed(2) + 's (spec: 15s)');
ok(Math.abs(tt - 15) < 0.4, 'day/night cycle is 15 seconds');

const yr0 = app.weather.yearT;
let ts = 0;
while (ts < 20) { now += 16.666; app.frame(now); ts += 1 / 60; }
let adv = app.weather.yearT - yr0;
if (adv < 0) adv += 4;                       // the year wraps at 4 seasons
print('season advance in 20s: ' + adv.toFixed(3) + ' seasons (spec: 1.0)');
ok(Math.abs(adv - 1) < 0.05, 'one season lasts 20 seconds');

print('=== ' + (fails ? fails + ' FAILURES' : 'ALL ' + checks + ' CHECKS PASSED') + ' (' + checks + ' checks) ===');
