/* Dev-only geometry audit (jsc tools/audit.js).
   Walks the scene graph, resolves world transforms by hand and checks that
   everything actually sits where it should: props on the ground, nothing in
   the river, landmarks inside the island, water above the river bed, etc.
   This is how the composition is validated without a GPU. */

load('tools/three-mock.js');
load('art.js');
load('controls.js');
load('daynight.js');
load('weather.js');
load('world.js');
load('audio.js');
load('main.js');

const LDN = this.LDN;
const CFG = LDN.CFG;
const THREE = this.THREE;
let fails = 0, checks = 0;
function ok (c, m) { checks++; if (!c) { fails++; print('  FAIL: ' + m); } }

const app = new LDN.App();
app.init();
const world = app.world;
const island = world.island;

/* ------------------------------------------------------------------ */
/* world transform resolution                                          */
/* ------------------------------------------------------------------ */
function mulMat (a, b, out) {           // out = a * b (column major)
  const ae = a.elements, be = b.elements, te = out.elements;
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      te[c * 4 + r] = ae[r] * be[c * 4] + ae[4 + r] * be[c * 4 + 1] + ae[8 + r] * be[c * 4 + 2] + ae[12 + r] * be[c * 4 + 3];
    }
  }
  return out;
}
const tmpQ = new THREE.Quaternion();
function localMatrix (o, out) {
  // objects either drive .rotation (Euler) or set .quaternion directly (struts)
  const usesQuat = (o.quaternion.x || o.quaternion.y || o.quaternion.z || o.quaternion.w !== 1) &&
                   !(o.rotation.x || o.rotation.y || o.rotation.z);
  const q = usesQuat ? o.quaternion : tmpQ.setFromEuler(o.rotation);
  return out.compose(o.position, q, o.scale);
}
function worldMatrix (o) {
  const chain = [];
  let n = o;
  while (n) { chain.unshift(n); n = n.parent; }
  let acc = new THREE.Matrix4();          // identity
  const lm = new THREE.Matrix4();
  for (let i = 0; i < chain.length; i++) {
    localMatrix(chain[i], lm);
    acc = mulMat(acc, lm, new THREE.Matrix4());
  }
  return acc;
}
function worldPos (o, out) {
  const m = worldMatrix(o);
  out = out || new THREE.Vector3();
  return out.set(m.elements[12], m.elements[13], m.elements[14]);
}

/* ------------------------------------------------------------------ */
/* 1. landmarks                                                        */
/* ------------------------------------------------------------------ */
print('=== landmarks ===');
const p = new THREE.Vector3();
worldPos(world.bigBen.group, p);
print('Big Ben base   : ' + p.x.toFixed(1) + ', ' + p.y.toFixed(2) + ', ' + p.z.toFixed(1));
ok(Math.hypot(p.x, p.z) < 0.01, 'Big Ben stands at the island centre');
ok(Math.abs(p.y - 1.55) < 0.01, 'Big Ben sits on the plaza slab');

worldPos(world.eye.group, p);
const eyeR = Math.hypot(p.x, p.z);
print('London Eye hub : ' + p.x.toFixed(1) + ', ' + p.y.toFixed(2) + ', ' + p.z.toFixed(1) + '  (r=' + eyeR.toFixed(1) + ')');
ok(eyeR < 31, 'London Eye is on the island: r=' + eyeR.toFixed(1));
ok(Math.abs(p.y - island.height(p.x, p.z)) < 0.01, 'London Eye platform meets the terrain');
const eyeLow = p.y + world.eye.hubY - world.eye.R;
ok(eyeLow > island.height(p.x, p.z) + 1.2, 'wheel clears the ground by ' + (eyeLow - island.height(p.x, p.z)).toFixed(2));
// wheel extremes must stay over the island
const exA = Math.hypot(p.x - world.eye.R, p.z), exB = Math.hypot(p.x + world.eye.R, p.z);
ok(Math.max(exA, exB) < 33.5, 'wheel rim stays over land (max r=' + Math.max(exA, exB).toFixed(1) + ')');
ok(LDN.River.dist(p.x, p.z) > CFG.RIVER_HALF + CFG.RIVER_BANK - 0.2,
  'London Eye is clear of the river valley (d=' + LDN.River.dist(p.x, p.z).toFixed(1) + ')');

worldPos(world.bridge.group, p);
const bx = p.x, bz = p.z;
print('Tower Bridge   : ' + bx.toFixed(1) + ', ' + p.y.toFixed(2) + ', ' + bz.toFixed(1) +
      '  (r=' + Math.hypot(bx, bz).toFixed(1) + ', river d=' + LDN.River.dist(bx, bz).toFixed(2) + ')');
ok(LDN.River.dist(bx, bz) < 0.6, 'Tower Bridge is centred on the Thames');
ok(world.bridge.deckY > CFG.WATER_Y + 2, 'bridge deck is above the water');
// towers + approach ends must land on the island
const ang = world.bridge.group.rotation.y;
const ca = Math.cos(ang), sa = Math.sin(ang);
function bridgeWorld (lx, lz) { return { x: bx + lx * ca + lz * sa, z: bz - lx * sa + lz * ca }; }
[[7, 0], [-7, 0], [14.2, 0], [-14.2, 0]].forEach(function (l) {
  const w = bridgeWorld(l[0], l[1]);
  const r = Math.hypot(w.x, w.z);
  ok(r < 34, 'bridge point x=' + l[0] + ' stays on the island (r=' + r.toFixed(1) + ')');
});
const southEnd = bridgeWorld(-14.2, 0), northEnd = bridgeWorld(14.2, 0);
print('  approach ends: r=' + Math.hypot(southEnd.x, southEnd.z).toFixed(1) +
      ' and r=' + Math.hypot(northEnd.x, northEnd.z).toFixed(1));
ok(Math.hypot(southEnd.x, southEnd.z) > CFG.PLAZA_R, 'southern approach does not hit the plaza');

/* landmark separation */
function dist2 (ax, az, bx2, bz2) { return Math.hypot(ax - bx2, az - bz2); }
worldPos(world.eye.group, p);
ok(dist2(p.x, p.z, 0, 0) > 18, 'Eye and Big Ben are well separated: ' + dist2(p.x, p.z, 0, 0).toFixed(1));
ok(dist2(p.x, p.z, bx, bz) > 18, 'Eye and bridge are well separated: ' + dist2(p.x, p.z, bx, bz).toFixed(1));
ok(dist2(0, 0, bx, bz) > 14, 'Bridge and Big Ben are well separated: ' + dist2(0, 0, bx, bz).toFixed(1));

/* ------------------------------------------------------------------ */
/* 2. props sit on the ground, out of the river                        */
/* ------------------------------------------------------------------ */
print('=== props ===');
print('houses=' + world.props.houses + ' trees=' + world.props.trees + ' skyline towers=' + world.props.towers);
ok(world.props.towers === 2, 'Gherkin + Shard both placed (' + world.props.towers + ')');
let instCount = 0, instMeshes = 0, floaters = 0, sunken = 0, inRiver = 0, offIsland = 0;
let worstHigh = 0, worstLow = 0;
world.props.group.traverse(function (o) {
  if (!o.instanceMatrix) return;
  instMeshes++;
  const m = worldMatrix(o);
  const e = m.elements;
  const arr = o.instanceMatrix.array;
  for (let i = 0; i < o.count; i++) {
    const lx = arr[i * 16 + 12], ly = arr[i * 16 + 13], lz = arr[i * 16 + 14];
    // parent transform is axis aligned here, so a direct apply is enough
    const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
    const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
    const z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
    instCount++;
    const r = Math.hypot(x, z);
    const g = island.height(x, z);
    const above = y - g;
    if (above > worstHigh) worstHigh = above;
    if (above < worstLow) worstLow = above;
    if (above > 9) floaters++;
    if (above < -1.4) sunken++;
    if (r > CFG.ISLAND_R - 0.5) offIsland++;
    if (LDN.River.dist(x, z) < CFG.RIVER_HALF - 0.8) inRiver++;
  }
});
print('instanced prop meshes: ' + instMeshes + ', instances: ' + instCount);
print('height above terrain: min ' + worstLow.toFixed(2) + ', max ' + worstHigh.toFixed(2));
ok(floaters === 0, 'no prop floats above the ground (' + floaters + ')');
ok(sunken === 0, 'no prop is buried (' + sunken + ')');
ok(offIsland === 0, 'no prop hangs over the island edge (' + offIsland + ')');
ok(inRiver === 0, 'no prop stands in the river (' + inRiver + ')');

/* ------------------------------------------------------------------ */
/* 3. water / terrain relationship                                     */
/* ------------------------------------------------------------------ */
print('=== water ===');
let aboveGround = 0, maxBed = -99;
const wp = island.waterPos.array;
for (let i = 0; i < wp.length / 3; i++) {
  const x = island._riverBase[i * 2], z = island._riverBase[i * 2 + 1];
  const g = island.height(x, z);
  if (g > CFG.WATER_Y + 0.02 && Math.hypot(x, z) < CFG.ISLAND_R - 1) aboveGround++;
  if (Math.hypot(x, z) < CFG.ISLAND_R - 1) maxBed = Math.max(maxBed, g);
}
print('river vertices: ' + (wp.length / 3) + ', highest bed under the ribbon: ' + maxBed.toFixed(2) +
      ' (water at ' + CFG.WATER_Y + ')');
ok(aboveGround === 0, 'the Thames never floats above its bed (' + aboveGround + ' bad vertices)');
ok(island.falls.length === 2, 'two waterfalls at the river mouths');
island.falls.forEach(function (f, i) {
  const q = worldPos(f.mesh, new THREE.Vector3());
  print('  waterfall ' + i + ' at r=' + Math.hypot(q.x, q.z).toFixed(1) + ', y=' + q.y.toFixed(1));
  ok(Math.hypot(q.x, q.z) > CFG.ISLAND_R - 4, 'waterfall sits at the island rim');
});

/* ------------------------------------------------------------------ */
/* 4. whole-scene extents                                             */
/* ------------------------------------------------------------------ */
print('=== extents ===');
let minY = 1e9, maxY = -1e9, maxR = 0, bad = 0, meshes = 0;
world.floating.traverse(function (o) {
  if (!o.geometry || !o.material) return;
  meshes++;
  const q = worldPos(o, new THREE.Vector3());
  if (!isFinite(q.x + q.y + q.z)) { bad++; return; }
  minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
  maxR = Math.max(maxR, Math.hypot(q.x, q.z));
});
print('island-group meshes: ' + meshes + '  y range ' + minY.toFixed(1) + ' .. ' + maxY.toFixed(1) +
      '  max radius ' + maxR.toFixed(1));
ok(bad === 0, 'every transform is finite');
ok(maxY < 42, 'nothing pokes above the camera frame: ' + maxY.toFixed(1));
ok(maxR < 42, 'everything stays near the island: ' + maxR.toFixed(1));

/* camera frustum sanity for the 320x200 card */
const camH = 82 * Math.tan((42 * Math.PI / 180) / 2);
print('camera: target y=10, radius 82 -> visible half height ' + camH.toFixed(1) +
      ' (y ' + (10 - camH).toFixed(1) + ' .. ' + (10 + camH).toFixed(1) + ')');
ok(10 + camH > maxY - 2, 'Big Ben fits in the default 16:10 framing');

print('=== ' + (fails ? fails + ' FAILURES' : 'AUDIT CLEAN (' + checks + ' checks)') + ' ===');
