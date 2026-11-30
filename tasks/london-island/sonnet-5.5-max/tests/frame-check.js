// Projects landmarks through the default camera (same maths as CameraRig + PerspectiveCamera) and prints an
// ASCII "screenshot" so framing / overlap can be judged without a GPU.
//   node tests/frame-check.js [stageWidth stageHeight] [azimuth] [elevation]
const path = require('path');
require(path.join(__dirname, '..', 'src', 'core.js'));
require(path.join(__dirname, '..', 'src', 'world.js'));
const NS = globalThis.LondonIsland, C = NS.core, W = NS.world;

const SW = parseInt(process.argv[2], 10) || 960, SH = parseInt(process.argv[3], 10) || 600;
const az = parseFloat(process.argv[4]) || 0, el = isNaN(parseFloat(process.argv[5])) ? 0.2 : parseFloat(process.argv[5]);
const compact = SW < 520 || SH < 340;
const aspect = SW / SH, fov = 42 * Math.PI / 180, th = Math.tan(fov / 2);
const dV = 16.2 / th, dH = 19.5 / (aspect * th), D = Math.max(dV, dH) * (compact ? 0.96 : 1);
const T = [0, 0.4, 0], Cm = [T[0] + D * Math.cos(el) * Math.sin(az), T[1] + D * Math.sin(el), T[2] + D * Math.cos(el) * Math.cos(az)];
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const sub = (a, b) => a.map((x, i) => x - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const f = norm(sub(T, Cm)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
function proj(P) {
  const v = sub(P, Cm), z = dot(v, f);
  if (z < 0.5) return null;
  const x = dot(v, r) / (z * th * aspect), y = dot(v, u) / (z * th);
  return [(x * 0.5 + 0.5) * SW, (0.5 - y * 0.5) * SH, z];
}
const COLS = 100, ROWS = Math.round(COLS * SH / SW * 0.5);
const grid = Array.from({ length: ROWS }, () => Array(COLS).fill(' '));
const put = (P, ch) => { const p = proj(P); if (!p) return; const cx = Math.round(p[0] / SW * (COLS - 1)), cy = Math.round(p[1] / SH * (ROWS - 1)); if (cx >= 0 && cx < COLS && cy >= 0 && cy < ROWS) grid[cy][cx] = ch; else offscreen.push(ch + '@' + p[0].toFixed(0) + ',' + p[1].toFixed(0)); };
const offscreen = [];

// island rim + rock tip
for (let i = 0; i < 160; i++) { const t = (i / 160) * Math.PI * 2, R = C.islandRadiusAt(t); put([Math.cos(t) * R, 0, Math.sin(t) * R], '.'); put([Math.cos(t) * R * 0.5, -6, Math.sin(t) * R * 0.5], ':'); }
put([0, -14.4, 0], 'v');
// river
for (let s = 0; s <= W.river.length; s += 0.4) { const o = W.river.at(s); put([o.x, 0.1, o.z], '~'); }
for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; put([W.lake.x + Math.cos(a) * W.lake.rx, 0.1, W.lake.z + Math.sin(a) * W.lake.rz], '~'); }
// road
for (let s = 0; s <= W.road.length; s += 0.5) { const o = W.road.at(s); put([o.x, 0.1, o.z], '-'); }
// palace + victoria tower
for (let x = W.palace.x - W.palace.hw; x <= W.palace.x + W.palace.hw; x += 0.5) { put([x, 2.7, W.palace.z + 1.75], 'p'); put([x, 0.3, W.palace.z + 1.75], 'p'); }
for (let y = 0; y <= 9; y += 0.5) put([W.victoria.x, y, W.victoria.z], 'V');
// Big Ben
for (let y = 0; y <= 14.7; y += 0.4) put([W.bigBen.x, y, W.bigBen.z], y > 14 ? 'B' : 'b');
// London Eye rim (wheel in the plane with normal n = (sin ry, cos ry))
const e = W.eye;
for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2, lx = Math.cos(a) * e.R, ly = Math.sin(a) * e.R; put([e.x + lx * Math.cos(e.ry), e.H + ly, e.z - lx * Math.sin(e.ry)], 'E'); }
[-1, 1].forEach((sx) => { for (let i = 0; i <= 10; i++) { const k = i / 10, lx = sx * 3.15 * k, lz = -4.3 * k; put([e.x + lx * Math.cos(e.ry) + lz * Math.sin(e.ry), e.H * (1 - k), e.z - lx * Math.sin(e.ry) + lz * Math.cos(e.ry)], 'e'); } });
// Tower Bridge towers + deck
const b = W.bridge;
const bp = (lx, y, lz) => [b.x + lx * Math.cos(b.ry) + lz * Math.sin(b.ry), y, b.z - lx * Math.sin(b.ry) + lz * Math.cos(b.ry)];
[-3.25, 3.25].forEach((tx) => { for (let y = 0; y <= 8; y += 0.4) put(bp(tx, y, 0), 'T'); });
for (let x = -9; x <= 9; x += 0.4) put(bp(x, Math.abs(x) < 7 ? 1.25 : Math.max(0, 1.25 - (Math.abs(x) - 7) * 0.65), 0), '=');
for (let x = -2.4; x <= 2.4; x += 0.3) put(bp(x, 4.9, 0), '#');
// shard + gherkin
for (let y = 0; y <= 11.3; y += 0.5) put([W.shard.x, y, W.shard.z], 'S');
for (let y = 0; y <= 6.6; y += 0.5) put([W.gherkin.x, y, W.gherkin.z], 'G');
// waterfall
const ex = W.river.exit;
for (let y = 0; y >= -13; y -= 0.5) put([ex.x + ex.tx * 0.55 * Math.sqrt(-y), y, ex.z + ex.tz * 0.55 * Math.sqrt(-y)], 'w');
// moon at midnight and at moonrise+, sun at sunrise for each season
const at = new C.makeAtmosphere();
for (const ph of [0.55, 0.62, 0.7, 0.75, 0.8, 0.88, 0.95]) { C.solveAtmosphere(ph, [1, 0, 0, 0], at); put(at.moonDir.map((x) => x * 380 + Cm[0] * 0), 'M'); }
const sunMarks = [[0.0, 'a'], [0.5, 'z']];
[[1, 0, 0, 0, 'spr'], [0, 1, 0, 0, 'sum']].forEach((w) => { sunMarks.forEach(([ph, ch]) => { C.solveAtmosphere(ph, w.slice(0, 4), at); const P = at.sunDir.map((x, i) => x * 380 + Cm[i]); put(P, w[4] === 'sum' ? ch.toUpperCase() : ch); }); });

console.log(`stage ${SW}x${SH} aspect ${aspect.toFixed(2)} compact=${compact}  camera D=${D.toFixed(1)} az=${az} el=${el}  top edge elevation ${((-el + fov / 2) * 180 / Math.PI).toFixed(1)}deg`);
console.log('+' + '-'.repeat(COLS) + '+');
grid.forEach((row) => console.log('|' + row.join('') + '|'));
console.log('+' + '-'.repeat(COLS) + '+');
console.log('legend: B/b Big Ben  E Eye rim  e Eye leg  T bridge towers  = deck  # walkway  p palace  V Victoria Tower  S Shard  G Gherkin  ~ water  - road  . island rim  : mid-rock  v tip  w waterfall');
console.log('        M moon path (night)  a/z spring sunrise/sunset   A/Z summer sunrise/sunset');
if (offscreen.length) console.log('off-screen markers (first 12):', offscreen.slice(0, 12).join('  '));
// key extents in pixels
const ext = (pts) => { const ps = pts.map(proj).filter(Boolean); return [Math.min(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[1]))].map((x) => Math.round(x)); };
const bb = ext([[0, 14.7, -1], [0, 0, -1]]); console.log('Big Ben px  x', bb[0], 'y', bb[2], '->', bb[3], ` (height ${bb[3] - bb[2]}px of ${SH})`);
const isl = ext([[0, -14.4, 0], [0, 14.7, -1], [17.5, 0, 0], [-17.5, 0, 0], [0, 0, 17]]); console.log('whole island px  x', isl[0], '..', isl[1], ' y', isl[2], '..', isl[3]);
