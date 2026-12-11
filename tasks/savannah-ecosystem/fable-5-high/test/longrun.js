// 35 simulated minutes at 60fps, cycling all weathers, watching for growth
const world = globalThis.__savannah;
const keys = ['1','2','3','4','5','6','s'];
let t = 0, ki = 0;
const FRAMES = 60 * 60 * 35;
for (let i = 1; i <= FRAMES; i++) {
  t += 16.7;
  __setTime(t);
  const cb = __rafCb; __rafCb = null;
  cb(t);
  if (i % 900 === 0) {
    for (const f of __listeners.keydown) f({ key: keys[ki++ % keys.length] });
  }
  if (i % 3600 === 0) {
    const ps = world.particles;
    if (ps.active.length + ps.pool.free.length !== ps.pool.size) throw new Error('POOL LEAK at frame ' + i);
    if (world.lightning.bolts.length > 4) throw new Error('bolt array growth');
    if (world.animals.length !== 8) throw new Error('animal count changed');
    for (const a of world.animals) {
      if (!isFinite(a.x) || !isFinite(a.y)) throw new Error('animal NaN at frame ' + i);
    }
    if (!isFinite(world.tornado.x) || !isFinite(world.weather.p.light)) throw new Error('world NaN');
  }
}
print('LONGRUN-OK simMinutes=35 particlesActive=' + world.particles.active.length +
      ' poolFree=' + world.particles.pool.free.length);
