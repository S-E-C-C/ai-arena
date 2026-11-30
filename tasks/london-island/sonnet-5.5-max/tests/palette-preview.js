// Software "contact sheet" of the palette: 4 seasons x 6 times of day.
// It re-implements (in plain JS) the sky-dome shader and the toon-lighting formula that the app uses, paints a
// stylised island thumbnail, and writes a PNG - so colours / brightness can be judged without a GPU.
//   node tests/palette-preview.js [out.png]
const fs = require('fs'), zlib = require('zlib'), path = require('path');
require(path.join(__dirname, '..', 'src', 'core.js'));
const C = globalThis.LondonIsland.core;

/* ---------------------------------------------------------------- tiny PNG encoder */
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
function png(w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = px[y * w * 3 + x]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------------------------------------------------------------- canvas helpers */
const CW = 230, CH = 150, COLS = 6, ROWS = 4, PAD = 4;
const W = COLS * (CW + PAD) + PAD, H = ROWS * (CH + PAD) + PAD;
const img = new Float32Array(W * H * 3);
let ox = 0, oy = 0;
const put = (x, y, c, a = 1) => { x = Math.round(x) + ox; y = Math.round(y) + oy; if (x < ox || y < oy || x >= ox + CW || y >= oy + CH) return; const i = (y * W + x) * 3; for (let k = 0; k < 3; k++) img[i + k] = img[i + k] * (1 - a) + c[k] * a; };
const rect = (x0, y0, x1, y1, c, a = 1) => { for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) put(x, y, c, a); };
const ellipse = (cx, cy, rx, ry, c, a = 1) => { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) { const dx = (x - cx) / rx, dy = (y - cy) / ry; if (dx * dx + dy * dy <= 1) put(x, y, c, a); } };
const tri = (p, c) => { const ys = p.map((q) => q[1]), y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys)); for (let y = y0; y <= y1; y++) { const xs = []; for (let i = 0; i < 3; i++) { const a = p[i], b = p[(i + 1) % 3]; if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])); } if (xs.length >= 2) for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) put(x, y, c); } };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const mul = (a, s) => a.map((v) => v * s);

/* ---------------------------------------------------------------- the app's lighting model */
const BAND = [0, 0, 0, 0.5, 0.78, 1.0];
const band = (d) => BAND[Math.min(5, Math.max(0, Math.floor((d * 0.5 + 0.5) * 6)))];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lit(alb, n, a, fogMix) {
  const t = n[1] * 0.5 + 0.5;
  const hemi = mul(mix(a.hemiGround, a.hemiSky, t), a.hemiIntensity);
  // sun direction lifted to >= ~14 degrees exactly like DayNightCycle.apply
  const sd = a.sunDir, ly = Math.max(sd[1], 0.24), hl = Math.hypot(sd[0], sd[2]) || 1, hs = Math.sqrt(Math.max(1 - ly * ly, 1e-4)) / hl;
  const L = [sd[0] * hs, ly, sd[2] * hs];
  const sun = mul(a.sunColor, band(dot(n, L)) * a.sunIntensity);
  const mo = a.moonLightDir, moon = mul(a.moonColor, band(dot(n, mo)) * a.moonIntensity);
  const fill = mul(a.fillColor, band(dot(n, [0, 0.3, 0.95])) * a.fillIntensity);
  let c = [0, 1, 2].map((k) => alb[k] * (hemi[k] + sun[k] + moon[k] + fill[k]));
  c = c.map((v) => Math.min(1, Math.max(0, v)));
  return fogMix ? mix(c, a.fog, fogMix) : c;
}
function skyColor(a, elevDeg) {              // same maths as the sky fragment shader
  const h = Math.sin(elevDeg * Math.PI / 180);
  let col = h >= 0 ? mix(a.horizon, a.zenith, Math.pow(h, 0.5)) : mix(a.horizon, a.nadir, Math.pow(-h, 0.55));
  return mix(col, a.horizon, Math.exp(-Math.abs(h) * 9) * 0.5);
}

/* ---------------------------------------------------------------- one thumbnail */
function cell(a, label) {
  const topEl = 9.6, botEl = -32.4;
  for (let y = 0; y < CH; y++) { const el = topEl + (botEl - topEl) * (y / (CH - 1)); const c = skyColor(a, el); for (let x = 0; x < CW; x++) put(x, y, c); }
  // sun / moon glow along the top edge (they are mostly out of frame in the default view)
  if (a.moonVisible > 0.05) { const mx = CW / 2 + (a.moonDir[0] / Math.max(0.2, -a.moonDir[2])) * 160; const my = 18 - a.moonDir[1] * 150; ellipse(mx, my, 26, 26, mix(a.horizon, a.moonColor, 0.4), 0.28 * a.moonGlow); ellipse(mx, my, 11, 11, [0.95, 0.96, 0.9], a.moonVisible); }
  if (a.sunVisible > 0.05 && a.sunDir[1] < 0.2) { const sx = CW / 2 + (a.sunDir[0] / Math.max(0.2, -a.sunDir[2])) * 160; ellipse(sx, 10 - a.sunDir[1] * 200, 20, 20, a.sunGlowColor, 0.35 * a.sunGlow); ellipse(sx, 10 - a.sunDir[1] * 200, 8, 8, a.sunDisc, a.sunVisible); }
  // stars
  if (a.stars > 0.1) for (let i = 0; i < 40; i++) put((i * 53 + 17) % CW, (i * 31 + 5) % 50, [1, 1, 1], 0.7 * a.stars);
  // sea of clouds at the bottom
  const fogK = Math.min(0.9, 1 - Math.exp(-Math.pow(a.fogDensity * 95, 2)));
  const cloud = lit(a.cloud, [0, 1, 0], a, fogK);
  for (let i = 0; i < 16; i++) ellipse(((i * 61) % 260) - 15, 128 + ((i * 37) % 24), 36, 10, cloud, 0.95);
  // island: rock cone + grass cap
  const rockC = lit([0.52, 0.47, 0.47], [0, -0.2, 0.9], a, 0.06), rockL = lit([0.56, 0.5, 0.5], [0.8, -0.3, 0.5], a, 0.06), rockD = lit([0.42, 0.37, 0.42], [0, -0.7, 0.4], a, 0.06);
  tri([[45, 91], [185, 91], [115, 148]], rockC); tri([[45, 91], [115, 91], [115, 148]], rockL); tri([[75, 91], [155, 91], [115, 140]], rockD);
  rect(45, 91, 185, 94, lit([0.45, 0.32, 0.22], [0, 0, 1], a, 0.05));
  const gr = a.season.grass, grass = lit([0.36 * gr[0], 0.72 * gr[1], 0.25 * gr[2]], [0, 1, 0], a, 0.05);
  const snow = a.season.snow;
  ellipse(115, 90, 70, 9, mix(grass, lit([0.93, 0.96, 1], [0, 1, 0], a, 0.05), Math.min(1, snow * 1.2)));
  // river + lake
  ellipse(88, 93, 22, 3, lit([0.2 * 1.5, 0.66, 0.88], [0, 1, 0], a, 0.05), 0.95);
  // landmarks: palace, Big Ben, Eye, Bridge
  const stone = lit([0.89, 0.81, 0.61], [0, 0.3, 1], a, 0.07), stoneS = lit([0.89, 0.81, 0.61], [1, 0.1, 0], a, 0.07), roof = lit([0.3, 0.42, 0.41], [0, 0.8, 0.6], a, 0.07);
  const snowOn = (c, k) => mix(c, lit([0.93, 0.96, 1], [0, 1, 0], a, 0.07), Math.min(1, snow * k));
  rect(120, 80, 178, 90, stone); tri([[120, 80], [178, 80], [149, 73]], snowOn(roof, 0.9));
  rect(110, 38, 119, 91, stone); rect(119, 38, 122, 91, stoneS);
  tri([[108, 38], [124, 38], [116, 18]], snowOn(roof, 0.9)); rect(115.4, 8, 116.6, 18, [0.94, 0.75, 0.25]);
  const glow = a.lamps;
  if (glow > 0.02) { ellipse(114.5, 50, 3.2, 3.2, mix([0.95, 0.9, 0.7], [1, 0.95, 0.75], 1), glow); for (let k = 0; k < 5; k++) rect(113 + (k % 2) * 3, 62 + k * 5, 115 + (k % 2) * 3, 64 + k * 5, [1, 0.78, 0.37], glow); ellipse(115.5, 20, 1.5, 1.5, [1, 0.85, 0.4], glow); }
  else ellipse(114.5, 50, 3.2, 3.2, lit([1, 0.97, 0.85], [0, 0, 1], a, 0.07));
  // Eye (ring + hub + pods)
  for (let i = 0; i < 80; i++) { const t = (i / 80) * 6.2832; put(62 + Math.cos(t) * 24, 62 + Math.sin(t) * 24, mix(lit([0.95, 0.96, 1], [0, 0, 1], a, 0.06), [0.5, 0.7, 1], glow * 0.7)); }
  for (let i = 0; i < 16; i++) { const t = (i / 16) * 6.2832; ellipse(62 + Math.cos(t) * 25, 62 + Math.sin(t) * 25, 2, 1.6, mix(lit([0.75, 0.9, 1], [0, 0, 1], a, 0.06), [0.5, 0.8, 1], glow)); }
  // Tower Bridge
  const bl = lit([0.82, 0.78, 0.7], [0, 0.2, 1], a, 0.05), blue = lit([0.18, 0.43, 0.76], [0, 0.5, 1], a, 0.05);
  rect(160, 66, 166, 96, bl); rect(180, 66, 186, 96, bl); tri([[159, 66], [167, 66], [163, 58]], snowOn(roof, 0.9)); tri([[179, 66], [187, 66], [183, 58]], snowOn(roof, 0.9));
  rect(166, 74, 180, 77, mix(blue, [0.3, 0.55, 1], glow * 0.8)); rect(150, 88, 196, 90, blue);
  if (glow > 0.02) { rect(161, 78, 163, 82, [1, 0.8, 0.4], glow); rect(181, 78, 183, 82, [1, 0.8, 0.4], glow); }
  // label strip
  rect(0, 0, 52, 11, [0, 0, 0], 0.45);
  const font = label; for (let i = 0; i < font.length; i++) { const g = GLYPH[font[i]]; if (!g) continue; for (let r = 0; r < 5; r++) for (let q = 0; q < 3; q++) if (g[r][q] === '#') put(3 + i * 4 + q, 3 + r, [1, 1, 1]); }
}
const GLYPH = {}; ('0123456789:.- spr sum aut win'.split('') && 0);
(function () {  // 3x5 digit font + a few letters
  const d = { '0': ['###', '# #', '# #', '# #', '###'], '1': [' # ', '## ', ' # ', ' # ', '###'], '2': ['###', '  #', '###', '#  ', '###'], '3': ['###', '  #', '###', '  #', '###'], '4': ['# #', '# #', '###', '  #', '  #'], '5': ['###', '#  ', '###', '  #', '###'], '6': ['###', '#  ', '###', '# #', '###'], '7': ['###', '  #', ' ##', ' # ', ' # '], '8': ['###', '# #', '###', '# #', '###'], '9': ['###', '# #', '###', '  #', '###'], ':': ['   ', ' # ', '   ', ' # ', '   '], ' ': ['   ', '   ', '   ', '   ', '   '],
    S: ['###', '#  ', '###', '  #', '###'], P: ['###', '# #', '###', '#  ', '#  '], R: ['###', '# #', '###', '## ', '# #'], U: ['# #', '# #', '# #', '# #', '###'], M: ['# #', '###', '###', '# #', '# #'], A: ['###', '# #', '###', '# #', '# #'], T: ['###', ' # ', ' # ', ' # ', ' # '], W: ['# #', '# #', '###', '###', '# #'], I: ['###', ' # ', ' # ', ' # ', '###'], N: ['## ', '# #', '# #', '# #', '# #'] };
  Object.assign(GLYPH, d);
})();

/* ---------------------------------------------------------------- compose the sheet */
const names = ['SPR', 'SUM', 'AUT', 'WIN'], phases = [0.012, 0.12, 0.25, 0.47, 0.55, 0.76];
const atm = C.makeAtmosphere();
for (let i = 0; i < W * H * 3; i++) img[i] = 0.06;
for (let s = 0; s < 4; s++) for (let p = 0; p < phases.length; p++) {
  const w = [0, 0, 0, 0]; w[s] = 1;
  C.solveAtmosphere(phases[p], w, atm);
  const a = JSON.parse(JSON.stringify(atm, (k, v) => (k === 'season' ? undefined : v))); a.season = JSON.parse(JSON.stringify(atm.season));
  ox = PAD + p * (CW + PAD); oy = PAD + s * (CH + PAD);
  const hh = Math.floor(a.hours), mm = Math.floor((a.hours - hh) * 60);
  cell(a, names[s] + ' ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'));
}
const px = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H * 3; i++) px[i] = Math.round(Math.min(1, Math.max(0, img[i])) * 255);
const out = process.argv[2] || path.join(__dirname, 'palette-preview.png');
fs.writeFileSync(out, png(W, H, px));
console.log('wrote', out, W + 'x' + H);
