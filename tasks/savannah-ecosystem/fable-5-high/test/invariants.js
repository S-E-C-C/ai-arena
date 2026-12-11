// invariant checks: pool conservation, lightning safety, tornado chase
const world = globalThis.__savannah;
if (!world) throw new Error('world not exposed');

let t = 0;
function step(n, perFrame) {
  for (let i = 0; i < n; i++) {
    t += 16.7;
    __setTime(t);
    const cb = __rafCb; __rafCb = null;
    cb(t);
    // POOL INVARIANT: active + free must always equal the pre-allocated size
    const ps = world.particles;
    if (ps.active.length + ps.pool.free.length !== ps.pool.size) {
      throw new Error('POOL LEAK: active=' + ps.active.length + ' free=' + ps.pool.free.length + ' size=' + ps.pool.size);
    }
    if (perFrame) perFrame(i);
  }
}

// warm-up
step(300);

// --- storm: lightning must never strike near an animal ---
for (const f of __listeners.keydown) f({ key: '5' });
const seen = new Set();
let strikes = 0;
step(60 * 60 * 3, () => {          // 3 simulated minutes of storm
  for (const b of world.lightning.bolts) {
    if (seen.has(b)) continue;
    seen.add(b);
    strikes++;
    const gx = b.pts[b.pts.length - 1][0];
    for (const a of world.animals) {
      const d = Math.abs(a.x - gx);
      if (d < 55 * world.unit) {
        throw new Error('LIGHTNING TOO CLOSE: d=' + d.toFixed(1) + ' (unit ' + world.unit.toFixed(2) + ')');
      }
    }
  }
});
if (strikes < 10) throw new Error('too few lightning strikes observed: ' + strikes);

// --- tornado: must appear and track toward the nearest animal ---
for (const f of __listeners.keydown) f({ key: '6' });
step(240);
if (!world.tornado.visible) throw new Error('tornado never appeared');
let improved = 0, samples = 0;
step(60 * 30, (i) => {
  if (i % 120 !== 0) return;
  const tor = world.tornado;
  let d0 = Infinity;
  for (const a of world.animals) d0 = Math.min(d0, Math.abs(a.x - tor.x));
  samples++;
  if (d0 < world.W * 0.6) improved++;
});
if (improved < samples * 0.5) throw new Error('tornado not chasing (close in ' + improved + '/' + samples + ' samples)');

// --- max-rain pool saturation then clear: particles must drain, pool must refill ---
for (const f of __listeners.keydown) f({ key: '3' });
step(60 * 20);
const peak = world.particles.active.length;
for (const f of __listeners.keydown) f({ key: '1' });
step(60 * 20);
const after = world.particles.active.length;
if (after > peak * 0.2 + 50) throw new Error('particles did not drain after weather change: peak=' + peak + ' after=' + after);

print('INVARIANTS-OK strikes=' + strikes + ' peakParticles=' + peak + ' afterSunny=' + after);
