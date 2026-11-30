// Software rasteriser for the REAL generated scene (via the stub three.js): world transforms, vertex colours,
// instancing, back-face outlines, toon-banded lighting from the app's own atmosphere state, fog and sky gradient.
// No shadows / transparency / textures - it is a layout + colour sanity check, not a pixel-exact render.
//   node tests/scene-preview.js out.png [width height] [season] [time] [az] [el] [frames]
'use strict';
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const { THREE, installDom, stats } = require('./mock-three.js');

const out = process.argv[2] || path.join(__dirname, 'scene-preview.png');
const W = parseInt(process.argv[3], 10) || 960, H = parseInt(process.argv[4], 10) || 600;
const season = process.argv[5] || 'spring', timeArg = process.argv[6] || 'noon';
const az = process.argv[7] !== undefined ? process.argv[7] : '0', el = process.argv[8] !== undefined ? process.argv[8] : '0.2';
const frames = parseInt(process.argv[9], 10) || 240;

installDom(W, H);
global.__LI_SYNC_BOOT = true;
global.location = { search: `?season=${season}&time=${timeArg}&pause=1&rotate=0&az=${az}&el=${el}` };
console.error = (...a) => console.log('[error]', ...a); console.warn = () => {};
const root = path.join(__dirname, '..');
['src/core.js', 'src/world.js', 'src/toolkit.js', 'src/island.js', 'src/river.js', 'src/bigben.js', 'src/landmarks.js', 'src/town.js', 'src/nature.js',
  'src/sky.js', 'src/daynight.js', 'src/weather.js', 'src/controls.js', 'src/audio.js', 'src/ui.js', 'main.js'].forEach((f) => require(path.join(root, f)));
const app = global.LondonIslandApp;
let now = 1000;
for (let i = 0; i < frames; i++) { now += 16.667; const cb = global.__raf; global.__raf = null; cb(now); }
const atm = app.atm;

/* ------------------------------------------------------------------ matrices (column-major, like three) */
const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul4(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion();
function local(o) { tmpQ.setFromEuler(o.rotation); tmpM.compose(o.position, tmpQ, o.scale); return tmpM.elements.slice(); }
function worldOf(o) { let m = local(o); for (let p = o.parent; p; p = p.parent) m = mul4(local(p), m); return m; }
const tp = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

/* ------------------------------------------------------------------ camera */
const cam = app.camera, T = app.rig.target;
const C = [cam.position.x, cam.position.y, cam.position.z];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dotv = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const nrm = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const F = nrm(sub([T.x, T.y, T.z], C)), R = nrm(crs(F, [0, 1, 0])), U = crs(R, F);
const th = Math.tan((cam.fov * Math.PI) / 360), asp = W / H;
function project(p) { const v = sub(p, C), z = dotv(v, F); return [(dotv(v, R) / (z * th * asp) * 0.5 + 0.5) * W, (0.5 - (dotv(v, U) / (z * th)) * 0.5) * H, z]; }

/* ------------------------------------------------------------------ lighting (same model as the app) */
const BAND = [0, 0, 0, 0.5, 0.78, 1.0];
const band = (d) => BAND[Math.min(5, Math.max(0, Math.floor((d * 0.5 + 0.5) * 6)))];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const sd = atm.sunDir, ly = Math.max(sd[1], 0.24), hl = Math.hypot(sd[0], sd[2]) || 1, hs = Math.sqrt(Math.max(1 - ly * ly, 1e-4)) / hl;
const SUN = [sd[0] * hs, ly, sd[2] * hs], MOON = atm.moonLightDir;
const camDirN = nrm([C[0], 22 + (C[1] / Math.hypot(...C)) * 20, C[2]]);        // fill light direction (behind the camera)
function shade(alb, n, emissive) {
  const t = n[1] * 0.5 + 0.5, k = atm.hemiIntensity;
  const hemi = [0, 1, 2].map((i) => (atm.hemiGround[i] + (atm.hemiSky[i] - atm.hemiGround[i]) * t) * k);
  const gs = band(dotv(n, SUN)) * atm.sunIntensity, gm = band(dotv(n, MOON)) * atm.moonIntensity, gf = band(dotv(n, camDirN)) * atm.fillIntensity;
  return [0, 1, 2].map((i) => Math.min(1, Math.max(0, alb[i] * (hemi[i] + atm.sunColor[i] * gs + atm.moonColor[i] * gm + atm.fillColor[i] * gf) + (emissive ? emissive[i] : 0))));
}
function skyAt(dir) {
  const h = dir[1];
  let c = h >= 0 ? mix(atm.horizon, atm.zenith, Math.pow(h, 0.5)) : mix(atm.horizon, atm.nadir, Math.pow(-h, 0.55));
  c = mix(c, atm.horizon, Math.exp(-Math.abs(h) * 9) * 0.5);
  const sd2 = Math.max(0, dotv(dir, atm.sunDir)); const g = (Math.pow(sd2, 7) * 0.5 + Math.pow(sd2, 90) * 0.9) * atm.sunGlow;
  const md = Math.max(0, dotv(dir, atm.moonDir)); const gm = (Math.pow(md, 14) * 0.22 + Math.pow(md, 140) * 0.5) * atm.moonGlow;
  return [0, 1, 2].map((i) => Math.min(1, c[i] + atm.sunGlowColor[i] * g + atm.moonColor[i] * gm));
}

/* ------------------------------------------------------------------ frame buffers */
const col = new Float32Array(W * H * 3), zb = new Float32Array(W * H).fill(Infinity);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const nx = (x / W - 0.5) * 2 * th * asp, ny = (0.5 - y / H) * 2 * th;
  const d = nrm([F[0] + R[0] * nx + U[0] * ny, F[1] + R[1] * nx + U[1] * ny, F[2] + R[2] * nx + U[2] * ny]);
  const c = skyAt(d); const i = (y * W + x) * 3; col[i] = c[0]; col[i + 1] = c[1]; col[i + 2] = c[2];
}
// stars + moon/sun discs
function disc(dir, ang, c, a) { const p = project([C[0] + dir[0] * 380, C[1] + dir[1] * 380, C[2] + dir[2] * 380]); if (p[2] < 1) return; const r = (ang / (th * 2)) * H * 0.5 * 2; for (let y = Math.max(0, Math.floor(p[1] - r)); y < Math.min(H, p[1] + r); y++) for (let x = Math.max(0, Math.floor(p[0] - r)); x < Math.min(W, p[0] + r); x++) if ((x - p[0]) ** 2 + (y - p[1]) ** 2 <= r * r) { const i = (y * W + x) * 3; for (let k = 0; k < 3; k++) col[i + k] = col[i + k] * (1 - a) + c[k] * a; } }
if (atm.moonVisible > 0.02) disc(atm.moonDir, 0.045, [0.96, 0.97, 0.92], atm.moonVisible);
if (atm.sunVisible > 0.02) disc(atm.sunDir, 0.05, atm.sunDisc, atm.sunVisible);

const fogD = atm.fogDensity;
function tri(a, b, c, color, cullMode) {
  // a,b,c: [sx, sy, z]
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(area) < 1e-9) return;
  const front = area < 0;                                     // screen y is down => CCW in world appears CW here
  if (cullMode === 'back' && !front) return;
  if (cullMode === 'front' && front) return;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const ia = 1 / a[2], ib = 1 / b[2], ic = 1 / c[2];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area, w2 = 1 - w0 - w1;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    const z = 1 / (w0 * ia + w1 * ib + w2 * ic);
    const i = y * W + x;
    if (z >= zb[i]) continue;
    zb[i] = z;
    const f = 1 - Math.exp(-Math.pow(fogD * z, 2));
    col[i * 3] = color[0] + (atm.fog[0] - color[0]) * f; col[i * 3 + 1] = color[1] + (atm.fog[1] - color[1]) * f; col[i * 3 + 2] = color[2] + (atm.fog[2] - color[2]) * f;
  }
}

/* ------------------------------------------------------------------ draw the scene */
const OUTLINE = [0.114, 0.082, 0.212];
let drawn = 0, skipped = 0;
function drawMesh(o, world, instM) {
  const g = o.geometry, m = o.material, P = g.attributes.position, N = g.attributes.normal, Cc = g.attributes.color, idx = g.index;
  const mw = instM ? mul4(world, instM) : world;
  const nTri = idx ? idx.count / 3 : P.count / 3;
  const side = m.side;                                       // 0 front, 1 back, 2 double
  const cull = side === 1 ? 'front' : side === 2 ? 'none' : 'back';
  const base = m.color ? [m.color.r, m.color.g, m.color.b] : [1, 1, 1];
  const emi = m.emissive && m.emissiveIntensity ? [m.emissive.r * m.emissiveIntensity, m.emissive.g * m.emissiveIntensity, m.emissive.b * m.emissiveIntensity] : null;
  const isOutline = side === 1 && !m.isToon;
  for (let t = 0; t < nTri; t++) {
    const ids = idx ? [idx.array[t * 3], idx.array[t * 3 + 1], idx.array[t * 3 + 2]] : [t * 3, t * 3 + 1, t * 3 + 2];
    const wp = ids.map((i) => tp(mw, P.getX(i), P.getY(i), P.getZ(i)));
    const pr = wp.map(project);
    if (pr.some((p) => p[2] < 0.6)) continue;
    let color;
    if (isOutline) color = OUTLINE;
    else {
      // flat world normal from the triangle itself (stable even when stub normals are smooth)
      const e1 = sub(wp[1], wp[0]), e2 = sub(wp[2], wp[0]);
      let n = nrm(crs(e1, e2));
      if (side === 2 && dotv(n, sub(C, wp[0])) < 0) n = [-n[0], -n[1], -n[2]];
      let alb = base;
      if (m.vertexColors && Cc) { const k = Cc.itemSize; alb = [0, 1, 2].map((c2) => (Cc.array[ids[0] * k + c2] + Cc.array[ids[1] * k + c2] + Cc.array[ids[2] * k + c2]) / 3 * base[c2]); }
      if (m.isToon) color = shade(alb, n, emi);
      else color = alb.map((v, i) => Math.min(1, v + (emi ? emi[i] : 0)));            // MeshBasic: unlit
      if (m.transparent && (m.opacity < 0.5 || m.map) && !m.alphaTest) { skipped++; continue; }   // alpha-texture overlays (foam, waterfall streaks): need textures
      if (m.blending === 2) { skipped++; continue; }                                     // additive glows: skip
    }
    tri(pr[0], pr[1], pr[2], color, cull);
    drawn++;
  }
}
const SKIP = /Particles_|Sky|Weather/;
(function walk(o) {
  if (!o.visible) return;
  if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position && !(o.material && o.material.uniforms)) {
    const world = worldOf(o);
    if (o.isInstancedMesh) {
      for (let i = 0; i < o.count; i++) { const e = o.instanceMatrix.array.slice(i * 16, i * 16 + 16); if (e[0] === 0 && e[5] === 0) continue; drawMesh(o, world, Array.from(e)); }
    } else drawMesh(o, world, null);
  }
  for (const c of o.children) walk(c);
})(app.scene);

const px = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H * 3; i++) px[i] = Math.round(Math.min(1, Math.max(0, col[i])) * 255);
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(`wrote ${out} ${W}x${H}  (${season} ${timeArg}, az ${az} el ${el}) triangles drawn ${drawn}, skipped ${skipped}, phase ${app.cycle.clock.phase.toFixed(3)} ${atm.name}`);
