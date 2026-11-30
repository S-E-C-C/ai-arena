// Exercises src/audio.js against a fake Web Audio implementation (no sound hardware needed).
//   node tests/audio-test.js
'use strict';
const path = require('path');
let created = { osc: 0, gain: 0, src: 0, filt: 0 }, params = 0, errors = [];
const param = (v = 0) => ({ value: v, setTargetAtTime() { params++; }, setValueAtTime() { params++; }, exponentialRampToValueAtTime() { params++; }, cancelScheduledValues() {} });
const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, gain: param(), frequency: param(), detune: param(), Q: param(), type: '', buffer: null, loop: false });
class FakeCtx {
  constructor() { this.sampleRate = 8000; this.currentTime = 1; this.state = 'suspended'; this.destination = {}; }
  createGain() { created.gain++; return node(); }
  createOscillator() { created.osc++; return node(); }
  createBiquadFilter() { created.filt++; return node(); }
  createBufferSource() { created.src++; return node(); }
  createDynamicsCompressor() { return node(); }
  createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData() { return d; } }; }
  resume() { this.state = 'running'; } suspend() { this.state = 'suspended'; }
}
global.window = global; global.AudioContext = FakeCtx;
require(path.join(__dirname, '..', 'src', 'core.js'));
require(path.join(__dirname, '..', 'src', 'audio.js'));
const NS = global.LondonIsland, C = NS.core;

let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('  FAIL: ' + m); } };
const s = new NS.SoundScape();
ok(s.available, 'audio reported available');
ok(s.toggle() === true && s.enabled, 'toggle on creates the graph');
ok(created.osc >= 6 && created.src >= 2 && created.gain >= 6, `graph built (osc ${created.osc}, noise ${created.src}, gain ${created.gain})`);
const atm = C.makeAtmosphere();
for (const seasonIdx of [0, 1, 2, 3]) {
  const w = [0, 0, 0, 0]; w[seasonIdx] = 1;
  for (let i = 0; i < 400; i++) {
    C.solveAtmosphere((i / 400 + seasonIdx * 0.1) % 1, w, atm); atm.seasonWeights = w;
    try { s.update(1 / 60, atm, { rain: seasonIdx === 0 ? 0.8 : 0 }, { lampsOn: i === 100, lampsOff: i === 300 }); } catch (e) { errors.push(e.message); }
  }
}
ok(errors.length === 0, 'update() never throws: ' + errors.slice(0, 2));
ok(params > 100, 'audio params were automated (' + params + ' calls)');
ok(s.toggle() === false, 'toggle off');
console.log(fails ? `\n${fails} FAILURE(S)` : '\nAUDIO TEST PASSED');
process.exit(fails ? 1 : 0);
