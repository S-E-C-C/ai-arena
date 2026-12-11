// drive ~2 simulated minutes at 60fps, cycling weathers/seasons, with resizes
const keys = ['1','2','3','4','5','6','s','d'];
let t = 0, ki = 0;
for (let i = 1; i <= 7200; i++) {
  t += 16.7;
  __setTime(t);
  const cb = __rafCb; __rafCb = null;
  cb(t);
  if (!__rafCb) throw new Error('rAF not re-registered at frame ' + i);
  if (i % 400 === 0) {
    for (const f of __listeners.keydown) f({ key: keys[ki++ % keys.length] });
  }
  if (i === 2000) {        // shrink to tiny embed size
    __els.scene.clientWidth = 320; __els.scene.clientHeight = 200;
    for (const f of __listeners.resize) f();
  }
  if (i === 4500) {        // grow back large
    __els.scene.clientWidth = 1400; __els.scene.clientHeight = 800;
    for (const f of __listeners.resize) f();
  }
}
// click every weather button + season + debug
for (const b of __wbtns) b._l.click();
__els.seasonBtn._l.click();
__els.debugBtn._l.click();
for (let i = 0; i < 600; i++) { t += 16.7; __setTime(t); const cb = __rafCb; __rafCb = null; cb(t); }
print('SMOKE-TEST-OK frames=7800');
