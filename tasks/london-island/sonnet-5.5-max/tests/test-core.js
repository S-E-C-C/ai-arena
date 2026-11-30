// Node tests for src/core.js (pure logic, no browser / WebGL needed).
//   node tests/test-core.js
const path = require('path');
require(path.join(__dirname, '..', 'src', 'core.js'));
const C = globalThis.LondonIsland.core;
let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.log('  FAIL: ' + msg); } };
const finite = (v) => Number.isFinite(v);
const allFinite = (o, p = '') => {
  for (const k in o) {
    const v = o[k];
    if (typeof v === 'number') { if (!finite(v)) { fails++; console.log('  NaN/Inf at ' + p + k); } }
    else if (Array.isArray(v)) v.forEach((x, i) => { if (typeof x === 'number') { if (!finite(x)) { fails++; console.log('  NaN/Inf at ' + p + k + '[' + i + ']'); } } else if (x && typeof x === 'object') allFinite(x, p + k + '[' + i + '].'); });
    else if (v && typeof v === 'object' && k !== 'season') allFinite(v, p + k + '.');
  }
};

console.log('== SeasonTimeline');
{
  const st = new C.SeasonTimeline();
  const dt = 1 / 60;
  let seen = new Set(), maxDev = 0, t = 0;
  const log = [];
  for (let i = 0; i < 60 * 140; i++) {
    st.update(dt); t += dt;
    const s = st.weights.reduce((a, b) => a + b, 0);
    maxDev = Math.max(maxDev, Math.abs(s - 1));
    seen.add(st.index);
    for (const w of st.weights) ok(w >= -1e-9 && w <= 1 + 1e-9, 'weight in range ' + w);
    if (Math.abs(t % 32) < dt || Math.abs(t % 32 - 25) < dt) log.push([t.toFixed(1), st.weights.map((x) => x.toFixed(2)).join(',')]);
  }
  ok(maxDev < 1e-6, 'weights sum to 1 (dev=' + maxDev + ')');
  ok(seen.size === 4, 'all four seasons visited');
  console.log('  sample', log.slice(0, 6).map((x) => x.join(' -> ')).join(' | '));
  st.lock(3);
  for (let i = 0; i < 60 * 4; i++) st.update(dt);
  ok(st.weights[3] > 0.99, 'lock(winter) converges: ' + st.weights[3].toFixed(3));
  st.setAuto(true);
  st.update(dt);
  ok(st.index === 3, 'auto resumes from winter');
}

console.log('== DayClock');
{
  const dc = new C.DayClock();
  const dt = 1 / 60;
  let t = 0;
  while (t < 15 - 1e-6) { dc.update(dt); t += dt; }
  ok(Math.abs(dc.phase - 0.12) < 0.01, 'one 15 s cycle returns to start phase: ' + dc.phase.toFixed(3));
  dc.jumpTo(0.5, 1.0);
  let guard = 0;
  while (dc.tween && guard++ < 1000) dc.update(dt);
  ok(Math.abs(dc.phase - 0.5) < 1e-9 && !dc.tween, 'jumpTo reaches target exactly (' + dc.phase + ')');
  dc.paused = true; const p0 = dc.phase; dc.update(1); ok(dc.phase === p0, 'pause holds');
  ok(Math.abs(new C.DayClock({ start: 0.25 }).hours - 12) < 1e-9, 'phase .25 => 12:00');
}

console.log('== Atmosphere over a full day, every season');
{
  const atm = C.makeAtmosphere();
  const names = ['spring', 'summer', 'autumn', 'winter'];
  for (let s = 0; s < 4; s++) {
    const w = [0, 0, 0, 0]; w[s] = 1;
    let lampsOnAt = null, lampsOffAt = null, prevLamps = 0, maxStep = 0, prev = null;
    let maxSun = 0, maxEl = -99, minEl = 99;
    const N = 3000;
    for (let i = 0; i <= N; i++) {
      const ph = i / N;
      C.solveAtmosphere(ph, w, atm);
      allFinite(atm);
      if (atm.lamps > 0.5 && prevLamps <= 0.5) lampsOnAt = ph;
      if (atm.lamps < 0.5 && prevLamps >= 0.5) lampsOffAt = ph;
      prevLamps = atm.lamps;
      maxSun = Math.max(maxSun, atm.sunIntensity);
      maxEl = Math.max(maxEl, atm.elDeg); minEl = Math.min(minEl, atm.elDeg);
      const cur = [].concat(atm.zenith, atm.horizon, atm.fog, atm.hemiSky, atm.sunColor, [atm.sunIntensity, atm.hemiIntensity, atm.moonIntensity, atm.fogDensity * 20, atm.lamps]);
      if (prev) for (let k = 0; k < cur.length; k++) maxStep = Math.max(maxStep, Math.abs(cur[k] - prev[k]));
      prev = cur;
    }
    C.solveAtmosphere(0.0, w, atm); const a0 = [].concat(atm.zenith, atm.horizon);
    C.solveAtmosphere(0.99999, w, atm); const a1 = [].concat(atm.zenith, atm.horizon);
    const wrap = Math.max(...a0.map((v, i) => Math.abs(v - a1[i])));
    console.log(`  ${names[s]}: elev ${minEl.toFixed(0)}..${maxEl.toFixed(0)}deg  lamps ON @${lampsOnAt && lampsOnAt.toFixed(3)} OFF @${lampsOffAt && lampsOffAt.toFixed(3)}  sunI max ${maxSun.toFixed(2)}  max per-step jump ${maxStep.toFixed(3)}  wrap jump ${wrap.toFixed(4)}`);
    ok(lampsOnAt != null && lampsOnAt > 0.3 && lampsOnAt < 0.56, names[s] + ': lights switch on around dusk');
    ok(lampsOffAt != null && lampsOffAt > 0.88, names[s] + ': lights switch off before dawn (phase ' + lampsOffAt + ')');
    ok(maxStep < 0.02, names[s] + ': smooth (max step ' + maxStep + ')');
    ok(wrap < 0.01, names[s] + ': no jump at wrap');
    ok(minEl < -25, names[s] + ': real night (min elevation ' + minEl + ')');
    ok(maxEl > 20, names[s] + ': real day');
  }
  for (let s = 0; s < 4; s++) {
    const w = [0, 0, 0, 0]; w[s] = 1;
    C.solveAtmosphere(0.25, w, atm); ok(atm.lamps === 0, 'noon lamps off ' + s);
    ok(atm.day > 0.9, 'noon is day ' + s + ' (' + atm.day.toFixed(2) + ')');
    C.solveAtmosphere(0.75, w, atm); ok(atm.lamps === 1, 'midnight lamps on ' + s);
    ok(atm.night > 0.99, 'midnight is night ' + s);
    ok(atm.stars > 0.9, 'stars out at night');
  }
  C.solveAtmosphere(0.37, [0.25, 0.25, 0.25, 0.25], atm); allFinite(atm);
  const hexs = (c) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
  console.log('  sky zenith/horizon samples (spring | summer | autumn | winter):');
  for (const ph of [0.0, 0.12, 0.25, 0.45, 0.5, 0.56, 0.75, 0.95]) {
    const row = [];
    for (let s = 0; s < 4; s++) { const w = [0, 0, 0, 0]; w[s] = 1; C.solveAtmosphere(ph, w, atm); row.push(`${hexs(atm.zenith)}/${hexs(atm.horizon)}`); }
    console.log('   ph=' + ph.toFixed(2) + '  ' + row.join('  '));
  }
}

console.log('== ParticlePool');
{
  const ground = (x, z) => (Math.hypot(x, z) < 16 ? 0 : -Infinity);
  for (const kind of ['leaf', 'petal', 'snow', 'rain']) {
    const pool = new C.ParticlePool(kind, 500, { radius: 28, top: 22, floor: -26 }, 7);
    pool.setDensity(1);
    let t = 0; const dt = 1 / 60;
    let maxAlive = 0;
    for (let i = 0; i < 60 * 40; i++) {
      t += dt; pool.step(dt, t, { windX: 0.3, windZ: -0.1, ground });
      maxAlive = Math.max(maxAlive, pool.alive);
    }
    let bad = 0;
    for (let i = 0; i < pool.count; i++) {
      if (![pool.x[i], pool.y[i], pool.z[i], pool.rx[i], pool.rz[i], pool.scale[i]].every(finite)) bad++;
      if (pool.y[i] > 27) bad++;
    }
    ok(bad === 0, kind + ': all finite & inside volume');
    ok(pool.alive > 300, kind + ': many alive (' + pool.alive + ')');
    pool.setDensity(0);
    for (let i = 0; i < 60 * 12; i++) { t += dt; pool.step(dt, t, { windX: 0, windZ: 0, ground }); }
    ok(pool.alive === 0, kind + ': fades to 0 when density 0 (alive=' + pool.alive + ')');
    pool.setDensity(0.5);
    for (let i = 0; i < 60 * 6; i++) { t += dt; pool.step(dt, t, { windX: 0, windZ: 0, ground }); }
    ok(pool.alive > 150 && pool.alive <= 250, kind + ': density .5 -> ~250 alive (' + pool.alive + ')');
    console.log(`  ${kind}: peak alive ${maxAlive}, after halving ${pool.alive}`);
  }
}

console.log('== RiverPath / Layout');
{
  const river = new C.RiverPath([[-9, 5.3, 3.0], [-6, 6.2, 3.4], [-2.6, 6.6, 3.8], [1, 6.0, 4.2], [4.2, 6.4, 5.2], [7.2, 8.4, 6.2], [9.6, 11.4, 5.4], [11.2, 14.4, 4.8]]);
  ok(river.exited, 'river leaves the island');
  console.log('  river length', river.length.toFixed(1), 'exit', river.exit.x.toFixed(1), river.exit.z.toFixed(1), 'r=', Math.hypot(river.exit.x, river.exit.z).toFixed(1));
  const o = river.at(river.length / 2); ok([o.x, o.z, o.tx, o.tz, o.w].every(finite), 'at() finite');
  const L = new C.Layout();
  L.rect(0, -1, 1.7, 1.7, 0, 'ben').path(river, 1.0, 'river');
  ok(!L.free(0, -1, 0.5), 'Big Ben footprint blocked');
  ok(!L.free(2.5, 6.2, 0.3), 'river blocked');
  ok(!L.free(30, 0, 0.5), 'outside island blocked');
  const L2 = new C.Layout().rect(0, 0, 3, 0.5, Math.PI / 2, 't');
  ok(!L2.free(0, 2.5, 0.2) && L2.free(2.5, 0, 0.2), 'rotated rect: long axis follows rotation.y convention');
}

console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL CORE TESTS PASSED');
process.exit(fails ? 1 : 0);
