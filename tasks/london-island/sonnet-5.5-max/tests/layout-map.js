// ASCII top-down map of the island layout (x right, z down = towards default camera).
//   node tests/layout-map.js
const path = require('path');
require(path.join(__dirname, '..', 'src', 'core.js'));
require(path.join(__dirname, '..', 'src', 'world.js'));
const NS = globalThis.LondonIsland, C = NS.core, W = NS.world;
const L = W.makeLayout();
const sym = { ben: 'B', palace: 'P', lake: 'L', river: '~', road: '=', eye: 'E', bridge: 'T', sky: 'S' };
const single = L.shapes.map((sh) => { const l = new C.Layout(); l.shapes = [sh]; return { tag: sh.tag, l }; });
const rows = [];
for (let z = -19; z <= 19; z += 1) {
  let line = '';
  for (let x = -20; x <= 20; x += 0.5) {
    const th = Math.atan2(z, x), r = Math.hypot(x, z);
    if (r > C.islandRadiusAt(th)) { line += ' '; continue; }
    let ch = '.';
    // priority: bridge/eye/ben/palace/lake over river over road
    const order = ['bridge', 'eye', 'ben', 'palace', 'sky', 'lake', 'river', 'road'];
    for (const t of order) {
      const hit = single.find((s) => s.tag === t && !s.l.free(x, z, 0.0001));
      // `free` also fails near the rim (margin 0.9) -> only trust it for interior cells
      if (hit && r < C.islandRadiusAt(th) - 1.2) { ch = sym[t]; break; }
    }
    line += ch;
  }
  rows.push(String(z).padStart(3) + ' ' + line);
}
console.log('     x from -20 to 20 (0.5/char)   legend: B=BigBen P=Palace L=lake ~=river ==road E=Eye T=TowerBridge S=skyline .=free');
console.log(rows.join('\n'));
const b = W.bridge;
console.log('\nbridge centre', b.x.toFixed(2), b.z.toFixed(2), 'axis', b.axisX.toFixed(2), b.axisZ.toFixed(2), 'ry(deg)', (b.ry * 180 / Math.PI).toFixed(1), 'river width there', b.riverW.toFixed(2));
const ends = [[b.x + b.axisX * b.half, b.z + b.axisZ * b.half], [b.x - b.axisX * b.half, b.z - b.axisZ * b.half]];
ends.forEach((e) => console.log('bridge end', e[0].toFixed(2), e[1].toFixed(2), 'r=', Math.hypot(e[0], e[1]).toFixed(2), 'rim', C.islandRadiusAt(Math.atan2(e[1], e[0])).toFixed(2)));
console.log('river exit', W.river.exit.x.toFixed(2), W.river.exit.z.toFixed(2), 'length', W.river.length.toFixed(1), ' road length', W.road.length.toFixed(1));
const e = W.eye;
console.log('eye hub', e.x, e.z, 'ry(deg)', (e.ry * 180 / Math.PI).toFixed(1), 'wheel ends', (e.x + Math.cos(e.ry) * e.R).toFixed(1), (e.z - Math.sin(e.ry) * e.R).toFixed(1));
