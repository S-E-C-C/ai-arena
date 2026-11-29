'use strict';

const W = 1280;
const H = 480;
const TAU = Math.PI * 2;
const CYCLE = 60;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const mix = (a, b, t) => a + (b - a) * t;
const wrap = (value, length) => ((value % length) + length) % length;
const gap = (from, to) => wrap(to - from + W / 2, W) - W / 2;
const random = (low, high) => mix(low, high, Math.random());
const smooth = t => t * t * (3 - 2 * t);
const approach = (from, to, rate, dt) => mix(from, to, 1 - Math.exp(-rate * dt));

function seededRandom(seed) {
  return (low = 0, high = 1) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return mix(low, high, seed / 4294967296);
  };
}

function ellipse(ctx, x, y, rx, ry, color, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function stroke(ctx, path, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

function filled(ctx, path, color) {
  ctx.fillStyle = color;
  ctx.fill(path);
}

function vertical(ctx, y1, y2, ...stops) {
  const gradient = ctx.createLinearGradient(0, y1, 0, y2);
  for (let i = 0; i < stops.length; i++) gradient.addColorStop(i / (stops.length - 1), stops[i]);
  return gradient;
}

function surface() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  return canvas;
}

const WEATHER = {
  sunny:   { label: 'Sunny', detail: 'Warm light · Calm winds', shade: '#f4bd83', tint: 0, cloud: .15, wind: .12, pace: [1, 1, 1], gather: 0, water: 0, snow: 0, particles: 13 },
  rain:    { label: 'Rain', detail: 'Light showers · Rising water', shade: '#637f81', tint: .43, cloud: .55, wind: .35, pace: [.82, 1.04, .87], gather: .08, water: .66, snow: 0, particles: 285 },
  heavy:   { label: 'Heavy Rain', detail: 'Downpour · Deep puddles', shade: '#3f5363', tint: .72, cloud: .87, wind: .75, pace: [.68, .80, .74], gather: .27, water: 1, snow: 0, particles: 720 },
  snow:    { label: 'Snow', detail: 'Rare dry-season flurries', shade: '#a0b3c1', tint: .67, cloud: .64, wind: .25, pace: [.69, .76, .72], gather: .21, water: .10, snow: 1, particles: 135 },
  thunder: { label: 'Thunderstorm', detail: 'Electrical storm · High winds', shade: '#373d55', tint: .81, cloud: .95, wind: .87, pace: [.86, .90, 1.28], gather: .29, water: .86, snow: 0, particles: 525 },
  tornado: { label: 'Tornado', detail: 'Rotating winds · Airborne debris', shade: '#766452', tint: .62, cloud: .80, wind: 1, pace: [1.23, 1.18, 1.34], gather: .14, water: 0, snow: 0, particles: 255 }
};

const DRY = {
  sky: '#c17e77', glow: '#efb283', rim: '#ffdb9c', sun: '#fff0b6', cloud: '#ffe5ba',
  far: '#ae837e', mid: '#9e716f', near: '#9a715b', haze: '#e8ae82', foot: '#a78b52',
  back: '#987643', grass: '#ba8b4f', field: '#c59b5a', front: '#6f592f', shadow: '#806337',
  tree: '#463b29', canopy: '#3e4936', leaf: '#6e6b43', tuft: '#e3b76d', soil: '#d5ab6a',
  lake: '#54756b', shine: '#a4ac87', deep: '#385f58', shore: '#9b814d'
};
const WET = {
  sky: '#7e9a91', glow: '#bdba92', rim: '#f0d59a', sun: '#fff1bc', cloud: '#f2e9c9',
  far: '#9c9c89', mid: '#79887d', near: '#6a826a', haze: '#cbbe91', foot: '#7d8a55',
  back: '#627c4a', grass: '#849655', field: '#9caa66', front: '#41593a', shadow: '#5b7546',
  tree: '#354335', canopy: '#324d39', leaf: '#5c7748', tuft: '#b9c877', soil: '#b6b17b',
  lake: '#4c7d78', shine: '#9bb5a2', deep: '#355e5d', shore: '#84925b'
};

function channels(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const SKY_COLORS = new Set(['sky', 'glow', 'rim', 'sun', 'cloud', 'far', 'mid', 'near', 'haze']);
const PALETTE_CHANNELS = Object.keys(DRY).map(key => [key, channels(DRY[key]), channels(WET[key]), SKY_COLORS.has(key)]);
for (const weather of Object.values(WEATHER)) weather.rgb = channels(weather.shade);
const color = (r, g, b) => `rgb(${r | 0},${g | 0},${b | 0})`;

class SeasonManager {
  constructor(onChange) {
    this.wet = false;
    this.remaining = CYCLE;
    this.visual = 0;
    this.from = 0;
    this.elapsed = 2.6;
    this.onChange = onChange;
  }

  toggle() {
    this.wet = !this.wet;
    this.remaining = CYCLE;
    this.from = this.visual;
    this.elapsed = 0;
    this.onChange();
  }

  update(dt) {
    this.remaining -= dt;
    if (this.remaining <= 0) this.toggle();
    // Start a new blend at the currently displayed palette, even after a quick reversal.
    this.elapsed = Math.min(2.6, this.elapsed + dt);
    this.visual = mix(this.from, Number(this.wet), smooth(this.elapsed / 2.6));
  }
}

function getPalette(wet, sky) {
  const palette = {};
  for (const [key, dry, wetRgb, isSky] of PALETTE_CHANNELS) {
    const frost = isSky ? 0 : sky.snow * (key === 'tree' || key === 'canopy' ? .16 : .54);
    const shade = sky.tint * (isSky ? 1 : .48);
    const r = mix(mix(mix(dry[0], wetRgb[0], wet), sky.r, shade), 225, frost);
    const g = mix(mix(mix(dry[1], wetRgb[1], wet), sky.g, shade), 230, frost);
    const b = mix(mix(mix(dry[2], wetRgb[2], wet), sky.b, shade), 225, frost);
    palette[key] = color(r, g, b);
  }
  return palette;
}

const WATERLINE = new Path2D('M579 399 C618 390 651 395 683 382 C711 369 750 370 771 362 C802 354 843 358 863 353 C913 348 933 359 970 356 C1012 353 1038 358 1065 362 C1100 371 1119 366 1154 374 C1185 384 1204 381 1217 392 C1230 410 1173 413 1126 420 C1080 428 1049 426 1000 423 C953 420 944 433 882 429 C842 427 821 419 773 425 C724 431 702 416 665 420 C626 423 603 414 573 413 C555 410 558 404 579 399Z');

const RIDGES = [
  new Path2D('M0 237L0 204 C45 197 76 176 116 176 C161 180 167 154 193 148 C226 141 249 147 275 153 C306 160 316 178 353 178 C381 182 400 196 431 195 C462 197 500 173 528 167 C551 160 565 146 590 147 C612 148 623 159 647 168 C682 181 710 181 750 195 C788 210 808 176 851 179 C892 182 905 163 935 158 C965 151 981 142 1000 146 C1021 149 1037 158 1050 164 C1075 168 1086 181 1113 178 C1157 165 1194 174 1214 181 L1280 194V270H0Z'),
  new Path2D('M0 254V219 C57 210 96 203 134 201 C158 199 173 183 202 179 C232 178 246 167 275 166 C306 161 326 170 356 177 C382 182 389 194 416 200 C457 207 483 220 518 217 C548 213 578 191 604 190 C635 183 654 187 683 194 C717 206 740 203 770 214 C816 229 861 210 897 205 C930 201 953 183 984 185 C1017 190 1036 203 1070 213 C1117 229 1142 214 1172 210 C1208 203 1244 207 1280 202 V275H0Z'),
  new Path2D('M0 256V230 C79 237 110 220 181 225 C250 230 284 202 352 212 C415 223 442 219 493 231 C560 247 579 233 621 222 C663 210 693 210 744 228 C781 242 809 223 865 230 C944 244 969 229 1020 223 C1131 210 1156 246 1280 222 V276H0Z')
];

const GROUNDS = [
  new Path2D('M0 254C117 234 154 258 235 247C339 229 363 257 461 247C542 243 569 222 654 239C753 254 779 237 847 248C936 266 1015 223 1112 237C1180 246 1231 238 1280 239V480H0Z'),
  new Path2D('M0 276C157 255 220 305 350 275C442 253 509 261 594 271C688 283 750 272 809 264C902 248 1017 273 1084 258C1152 246 1231 251 1280 264V480H0Z'),
  new Path2D('M0 303C122 314 171 277 266 293C359 306 425 312 529 289C635 263 746 325 838 293C927 265 1048 296 1117 291C1180 284 1232 271 1280 279V480H0Z'),
  new Path2D('M0 342C155 317 239 341 335 330C420 318 439 315 531 323C633 335 680 310 781 315C894 321 947 315 1033 306C1134 296 1216 308 1280 305V480H0Z'),
  new Path2D('M0 374 C110 343 238 344 327 362 C419 380 481 355 610 355 C716 356 778 324 900 334 C1077 345 1159 327 1280 347 V480H0Z'),
  new Path2D('M0 445C131 425 214 460 346 452C456 447 534 415 667 432C828 453 915 436 1006 448C1115 464 1184 425 1280 424V480H0Z')
];

function makeAcacia(seed) {
  const rng = seededRandom(seed);
  const trunks = new Path2D('M-12 2 Q-4 -8 -4 -32 C-3 -53 -10 -60 -13 -81 L-27 -118 L-24 -118 Q-12 -96 -7 -86 C-6 -98 -6 -108 -1 -119 L2 -119 Q-2 -104 0 -86 Q4 -94 11 -101 L36 -120 L40 -120 L20 -102 Q11 -90 8 -76 Q15 -82 29 -85 L68 -100 L69 -97 L33 -82 Q14 -74 9 -62 L6 -28 Q4 -9 15 2 Q1 -2 -12 2Z M-8 -78 Q-16 -90 -34 -94 L-69 -106 L-71 -109 L-34 -99 Q-17 -96 -10 -89Z M19 -85Q40 -86 51 -84L70 -86L68 -84Q47 -79 29 -81Z');
  const trees = new Path2D();
  const highlights = new Path2D();
  const crowns = [[-74,-111,35,9],[-46,-120,39,13],[-15,-125,34,15],[13,-120,40,13],[45,-111,36,11],[70,-102,29,9],[-35,-100,33,9],[1,-101,30,8],[38,-93,27,7],[91,-99,19,5]];
  for (const [x, y, width, height] of crowns) {
    trees.moveTo(x + width, y);
    trees.ellipse(x, y, width, height, 0, 0, TAU);
    for (let i = 0; i < 41; i++) {
      const angle = rng(0, TAU);
      const depth = Math.sqrt(rng());
      const xx = x + Math.cos(angle) * width * depth;
      const yy = y + Math.sin(angle) * height * depth;
      const size = rng(.7, 4.5);
      const target = i < 21 ? trees : highlights;
      target.moveTo(xx + size, yy);
      target.ellipse(xx, yy, size, size * .44, rng(-.25, .25), 0, TAU);
    }
  }
  return { trunks, trees, highlights };
}

class Landscape {
  constructor() {
    this.skyLayer = surface();
    this.ridgeLayer = surface();
    this.landLayer = surface();
    this.reedLayer = surface();
    this.palette = DRY;
    this.stamp = '';
    this.refreshIn = 0;
    const rng = seededRandom(73921);

    this.trees = [
      [38, 250, .30, .30], [141, 248, .17, .31], [333, 259, .25, .42], [384, 253, .15, .34],
      [452, 256, .23, .38], [596, 244, .20, .28], [649, 263, .17, .42], [730, 269, .34, .53],
      [806, 262, .16, .35], [947, 247, .24, .35], [1088, 250, .19, .34], [1213, 258, .30, .44],
      [60, 305, .62, .65], [352, 295, .51, .66], [935, 305, .59, .68], [1180, 309, .70, .71],
      [232, 327, 1.05, 1], [1030, 342, 1.24, 1]
    ].map(([x, y, scale, contrast], index) => ({ x, y, scale, contrast, shape: makeAcacia(140 + index) }));

    this.skyMarks = new Path2D();
    for (let i = 0; i < 1150; i++) {
      const x = rng(0, W), y = rng(0, 257);
      this.skyMarks.rect(x, y, rng(.6, 2.5), rng(.4, 1.1));
    }
    this.clouds = [
      [115,43,1.12,.58], [412,86,.82,.5], [265,117,.49,.44], [681,51,1.05,.52],
      [1063,77,1.28,.49], [972,133,.57,.43], [80,140,.52,.40], [1181,125,.72,.46], [510,129,.39,.4]
    ].map(([x, y, scale, opacity]) => ({ x, y, scale, opacity, shape: this.cloudShape(rng, 19) }));
    this.stormClouds = [
      [161,50,2.6,.5], [468,44,2.8,.65], [766,37,2.6,.62], [1094,58,3.1,.69],
      [1290,54,2.2,.48], [300,115,1.92,.33], [923,106,2.11,.37]
    ].map(([x, y, scale, opacity]) => ({ x, y, scale, opacity, shape: this.cloudShape(rng, 35) }));

    this.fieldMarks = Array.from({ length: 4 }, () => new Path2D());
    for (let i = 0; i < 4400; i++) {
      const x = rng(0, W), y = rng(263, H), depth = (y - 245) / (H - 245);
      const mark = this.fieldMarks[i % 4];
      const length = rng(1, 11) * depth + 1;
      mark.moveTo(x, y);
      mark.quadraticCurveTo(x + length * .55, y - rng(0, 2.0), x + length, y - rng(0, 1.3));
    }

    this.grass = Array.from({ length: 6 }, () => new Path2D());
    this.reeds = Array.from({ length: 4 }, () => new Path2D());
    this.waving = [];
    for (let i = 0; i < 610; i++) {
      const x = rng(-10, W + 10), y = rng(271, H + 10);
      const size = rng(2, 13) * (y - 224) / 210;
      const path = this.grass[i % 6];
      this.tuft(path, rng, x, y, size, i % 4 + 2);
    }
    for (let i = 0; i < 166; i++) {
      const x = rng(-20, W + 20);
      const y = i < 112 ? rng(460, 499) : 417 + Math.sin(x / 36) * 3;
      if (i >= 112 && (x < 631 || x > 1220)) continue;
      const size = rng(5, 22) * (i < 112 ? 1 : .43);
      this.tuft(this.reeds[i % 4], rng, x, y, size, i % 5 + 3);
      if (i % 3 === 0) this.waving.push({ x, y, size: size * 1.2, phase: rng(0, TAU) });
    }

    this.waterMarks = [];
    for (let i = 0; i < 145; i++) this.waterMarks.push({ x: rng(560, 1230), y: rng(351, 432), width: rng(3, 54), phase: rng(0, TAU) });
    this.puddles = [];
    const ground = this.landLayer.getContext('2d');
    while (this.puddles.length < 17) {
      const x = rng(15, W - 15);
      const y = rng(311, 453);
      if (ground.isPointInPath(WATERLINE, x, y)) continue;
      this.puddles.push({ x, y, width: rng(9, 35) * ((y - 260) / 145), phase: rng(0, TAU) });
    }
    this.birds = Array.from({ length: 8 }, (_, i) => ({ x: 32 + i * 23, y: rng(104, 124), phase: rng(0, TAU), size: rng(2.6, 5.9) }));
  }

  cloudShape(rng, count) {
    const shape = new Path2D();
    for (let i = 0; i < count; i++) {
      const x = rng(-95, 95);
      const y = rng(-11, 12) + Math.abs(x) * .037;
      const width = rng(9, 69);
      const height = rng(1, 5.5);
      shape.moveTo(x + width, y);
      shape.ellipse(x, y, width, height, -.03, 0, TAU);
    }
    return shape;
  }

  tuft(path, rng, x, y, size, count) {
    for (let blade = 0; blade < count; blade++) {
      const shift = rng(-.50, .55) * size;
      const tall = rng(.38, 1.3) * size;
      const bend = shift * 1.1 + rng(-.37, .51) * size;
      path.moveTo(x + shift * .22, y);
      path.quadraticCurveTo(x + shift * .61, y - tall * .75, x + bend, y - tall);
      path.quadraticCurveTo(x + shift * .70 + .7, y - tall * .42, x + shift * .22 + size * .09, y);
      path.closePath();
    }
  }

  refresh(dt, wet, visual, aspect) {
    this.refreshIn -= dt;
    if (this.refreshIn > 0) return;
    const stamp = [wet, visual.tint, visual.snow, visual.r / 255, visual.g / 255, visual.b / 255, aspect].map(n => Math.round(n * 100)).join(',');
    if (this.stamp === stamp) return;
    this.stamp = stamp;
    this.refreshIn = .06;
    this.palette = getPalette(wet, visual);
    this.paintSky(visual, aspect);
    this.paintRidges();
    this.paintGround();
    const reeds = this.reedLayer.getContext('2d');
    reeds.clearRect(0, 0, W, H);
    const tones = [this.palette.front, this.palette.tree, this.palette.shadow, this.palette.tuft];
    this.reeds.forEach((path, i) => filled(reeds, path, tones[i]));
  }

  paintSky(visual, aspect) {
    const ctx = this.skyLayer.getContext('2d');
    const p = this.palette;
    ctx.fillStyle = vertical(ctx, 0, 276, p.sky, p.glow, p.rim);
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(914, 120, 29, 914, 120, 216);
    const sunOpacity = clamp(1 - visual.tint * 1.32, 0, 1);
    glow.addColorStop(0, `rgba(255,224,151,${.51 * sunOpacity})`);
    glow.addColorStop(.43, `rgba(254,202,136,${.24 * sunOpacity})`);
    glow.addColorStop(1, 'rgba(255,205,141,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(670, 0, 490, 294);
    ctx.globalAlpha = sunOpacity;
    ellipse(ctx, 914, 117, 45 * aspect, 45, p.sun);
    ctx.globalAlpha = .14 * sunOpacity;
    for (const radius of [51, 60, 72]) {
      ctx.beginPath();
      ctx.ellipse(914, 117, radius * aspect, radius, 0, 0, TAU);
      ctx.strokeStyle = '#fff0bc';
      ctx.lineWidth = .85;
      ctx.stroke();
    }
    ctx.globalAlpha = .17;
    filled(ctx, this.skyMarks, '#fdf1cb');
    ctx.globalAlpha = 1;
  }

  paintRidges() {
    const ctx = this.ridgeLayer.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const p = this.palette;
    filled(ctx, RIDGES[0], vertical(ctx, 145, 271, p.far, p.haze));
    filled(ctx, RIDGES[1], vertical(ctx, 169, 274, p.mid, p.haze));
    filled(ctx, RIDGES[2], vertical(ctx, 203, 273, p.near, p.haze));

    ctx.globalAlpha = .16;
    stroke(ctx, new Path2D('M0 224Q102 202 169 206 T316 184 T487 216M397 203Q452 212 520 212T663 200M740 217Q812 230 885 209T1022 201M988 171Q1024 161 1054 173T1130 179'), p.rim, 1.5);
    ctx.globalAlpha = 1;
  }

  paintGround() {
    const ctx = this.landLayer.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const p = this.palette;
    const fills = [p.foot, p.back, vertical(ctx, 273, 339, p.shadow, p.grass), p.grass, vertical(ctx, 327, H, p.field, p.grass), vertical(ctx, 428, H, p.grass, p.front)];
    GROUNDS.forEach((ground, index) => filled(ctx, ground, fills[index]));

    const bands = [
      ['M0 321C115 321 191 284 300 307 S452 307 533 301 S674 302 730 305', 3, p.tuft, .28],
      ['M360 345C478 344 502 325 622 334S790 322 866 313S1092 321 1240 304', 2, p.tuft, .4],
      ['M0 384C183 344 202 364 333 378S443 372 557 365', 3, p.shadow, .36],
      ['M0 414C140 389 239 406 336 402S461 368 592 386', 7, p.soil, .48],
      ['M0 425C140 399 239 419 336 415S461 386 580 395', 2, p.tuft, .46],
      ['M0 437C144 412 254 440 366 432S504 402 567 409', 1.6, p.shadow, .40],
      ['M489 448C572 424 630 430 705 441S844 451 893 442 M1010 455Q1124 465 1279 433', 2, p.soil, .6]
    ];
    for (const [path, width, tone, opacity] of bands) {
      ctx.globalAlpha = opacity;
      stroke(ctx, new Path2D(path), tone, width);
    }
    const marks = [p.tuft, p.shadow, p.soil, p.front];
    ctx.globalAlpha = .27;
    this.fieldMarks.forEach((path, i) => stroke(ctx, path, marks[i], i === 3 ? .58 : .8));
    ctx.globalAlpha = .64;
    this.grass.forEach((path, i) => filled(ctx, path, [p.shadow, p.tuft, p.soil, p.front, p.field, p.leaf][i]));
    ctx.globalAlpha = 1;

    ctx.lineJoin = 'round';
    stroke(ctx, WATERLINE, p.shore, 13);
    stroke(ctx, WATERLINE, p.soil, 7);
    stroke(ctx, WATERLINE, p.shadow, 2);
    filled(ctx, WATERLINE, vertical(ctx, 351, 430, p.shine, p.lake, p.deep));
    ctx.save();
    ctx.clip(WATERLINE);
    ctx.globalAlpha = .23;
    filled(ctx, new Path2D('M1026 349Q1028 375 1017 393L1025 401 1034 399 1032 385 1045 352Z M941 361Q925 378 956 380L959 373 950 357Z'), p.front);
    for (let i = 0; i < this.waterMarks.length; i++) {
      const { x, y, width } = this.waterMarks[i];
      ctx.fillStyle = i % 3 === 0 ? p.rim : p.deep;
      ctx.fillRect(x, y, width, i % 4 === 0 ? 1.2 : .65);
    }
    ctx.restore();

    for (const tree of this.trees) this.paintTree(ctx, tree);
  }

  paintTree(ctx, tree) {
    const p = this.palette;
    ctx.save();
    ctx.translate(tree.x, tree.y);
    ctx.scale(tree.scale, tree.scale);
    ctx.globalAlpha = .17 * tree.contrast;
    ellipse(ctx, 22, -1, 74, 5, p.tree, -.034);
    ctx.globalAlpha = tree.contrast;
    filled(ctx, tree.shape.trunks, p.tree);
    filled(ctx, tree.shape.trees, p.canopy);
    ctx.globalAlpha = tree.contrast * .73;
    filled(ctx, tree.shape.highlights, p.leaf);
    ctx.globalAlpha = tree.contrast * .38;
    stroke(ctx, new Path2D('M2 -2Q-2 -23 1 -57T9 -78M-6 -76l-9-17M7 -80L26 -98'), p.tuft, 1.25);
    ctx.restore();
  }

  drawClouds(ctx, time, visual) {
    for (const cloud of this.clouds) {
      const x = wrap(cloud.x + time * (1.6 + cloud.scale * 1.1) + 173, W + 346) - 173;
      ctx.save();
      ctx.translate(x, cloud.y);
      ctx.scale(cloud.scale, cloud.scale);
      ctx.globalAlpha = cloud.opacity * (1 - visual.cloud * .78);
      filled(ctx, cloud.shape, this.palette.cloud);
      ctx.restore();
    }
    if (visual.cloud < .24) return;
    for (const cloud of this.stormClouds) {
      const x = wrap(cloud.x + time * (2.5 + cloud.scale) + 420, W + 840) - 420;
      ctx.save();
      ctx.translate(x, cloud.y - visual.cloud * 11);
      ctx.scale(cloud.scale, cloud.scale * 1.2);
      ctx.globalAlpha = cloud.opacity * (visual.cloud - .18);
      filled(ctx, cloud.shape, visual.snow > .45 ? '#687e8e' : '#222d3b');
      ctx.translate(-9, 5);
      ctx.globalAlpha = cloud.opacity * visual.cloud * .24;
      filled(ctx, cloud.shape, '#d2cad0');
      ctx.restore();
    }
  }

  drawBirds(ctx, time, visual) {
    ctx.save();
    ctx.globalAlpha = (1 - visual.cloud) ** 2 * .78;
    ctx.beginPath();
    for (const bird of this.birds) {
      const { y, phase, size } = bird;
      const x = wrap(440 + bird.x + time * 19, W + 170) - 85;
      const yy = y + Math.sin(time * .65 + phase) * 4;
      const motion = Math.sin(time * 5.4 + phase) * 3;
      ctx.moveTo(x - size, yy - motion);
      ctx.quadraticCurveTo(x - size * .51, yy - 4, x, yy);
      ctx.quadraticCurveTo(x + size * .51, yy - 4, x + size, yy - motion);
    }
    ctx.strokeStyle = this.palette.tree;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  }

  drawWater(ctx, time, visual) {
    ctx.save();
    ctx.globalAlpha = visual.water * .55;
    for (const puddle of this.puddles) {
      ellipse(ctx, puddle.x, puddle.y, puddle.width, puddle.width * .16, this.palette.shadow);
      ellipse(ctx, puddle.x + 1, puddle.y - .4, puddle.width * .86, puddle.width * .11, this.palette.shine);
      ctx.beginPath();
      const ripple = wrap(time * 1.25 + puddle.phase, 1);
      ctx.ellipse(puddle.x, puddle.y, .7 + ripple * puddle.width * .66, .4 + ripple * 1.1, 0, 0, TAU);
      ctx.strokeStyle = this.palette.rim;
      ctx.lineWidth = .6;
      ctx.stroke();
    }
    ctx.clip(WATERLINE);
    ctx.globalAlpha = .22;
    ctx.fillStyle = this.palette.rim;
    for (let i = 0; i < this.waterMarks.length; i += 4) {
      const { x, y, width, phase } = this.waterMarks[i];
      const sway = Math.sin(time * 1.15 + phase);
      ctx.fillRect(x + 8 * sway, y, width * (.67 + sway * .22), .95);
    }
    ctx.restore();
  }

  draw(ctx, time, visual) {
    ctx.drawImage(this.skyLayer, 0, 0);
    this.drawClouds(ctx, time, visual);
    ctx.drawImage(this.ridgeLayer, -14 + Math.sin(time * .14) * 8, 0, W + 28, H);
    ctx.drawImage(this.landLayer, 0, 0);
    this.drawBirds(ctx, time, visual);
    this.drawWater(ctx, time, visual);
  }

  foreground(ctx, time, wind) {
    ctx.drawImage(this.reedLayer, 0, 0);
    ctx.beginPath();
    for (const { x, y, size, phase } of this.waving) {
      const bend = Math.sin(time * (1.45 + wind) + phase) * (1.8 + 5.8 * wind) + 3 * wind;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + bend * .35, y - size * .63, x + bend, y - size);
    }
    ctx.strokeStyle = this.palette.tuft;
    ctx.lineWidth = .8;
    ctx.stroke();
  }
}

const ANIMAL_NAMES = { lion: 'Lion', elephant: 'African elephant', leopard: 'Leopard' };

class Animal {
  constructor(species, x, scale, speed, extent) {
    this.species = species;
    this.x = x;
    this.y = 360;
    this.scale = scale;
    this.speed = speed;
    this.extent = extent;
    this.vx = speed;
    this.phase = random(0, TAU);
    this.gait = 1;
    this.action = 0;
    this.height = 0;
    this.state = '';
    this.timer = 0;
  }

  follow(leader, space, tightness) {
    if (!leader) return 1;
    const error = clamp(gap(this.x, leader.x) - space, -100, 115);
    return 1 + error * .004 * tightness;
  }

  move(dt, targetSpeed, lane, stride) {
    this.vx = approach(this.vx, Math.max(0, targetSpeed), 3.2, dt);
    this.x = wrap(this.x + this.vx * dt, W);
    this.y = approach(this.y, lane, 2.25, dt);
    this.gait = approach(this.gait, clamp(this.vx / this.speed, 0, 1.5), 3.4, dt);
    this.phase = (this.phase + this.vx * stride * dt) % TAU;
  }

  draw(ctx, time, aspect, tracked) {
    const sizeX = this.scale * aspect;
    for (let offset = -W; offset <= W; offset += W) {
      const x = this.x + offset;
      if (x + this.extent * sizeX < 0 || x - this.extent * sizeX > W) continue;
      ctx.save();
      ctx.translate(x, this.y);
      ctx.scale(sizeX, this.scale);
      ellipse(ctx, 0, 1.2, this.extent * .61, 3.3, '#2a231e24');
      ellipse(ctx, 0, 1.0, this.extent * .42, 1.9, '#2a231e25');
      if (tracked) {
        ctx.beginPath();
        ctx.ellipse(0, 1, this.extent * .72 + Math.sin(time * 4) * 3, 8, 0, 0, TAU);
        ctx.strokeStyle = '#fff3c6';
        ctx.lineWidth = 1.35;
        ctx.stroke();
      }
      ctx.translate(0, -this.height);
      this.paint(ctx, time);
      if (tracked) {
        ctx.beginPath();
        const pinY = -this.markerHeight + Math.sin(time * 4) * 2;
        ctx.moveTo(0, pinY);
        ctx.lineTo(-5, pinY - 7);
        ctx.lineTo(5, pinY - 7);
        ctx.closePath();
        ctx.fillStyle = '#fff3c6';
        ctx.fill();
      }
      ctx.restore();
    }
  }

  leg(ctx, x, y, width, phase, coat, shade, flex = 1, direction = 1, crouch = 0) {
    const wave = Math.sin(phase) * this.gait;
    const lift = Math.max(0, Math.cos(phase)) * this.gait;
    const toe = x + wave * 12 * flex + direction * 3 + crouch * direction * 7;
    const foot = -.2 - lift * 7 * flex;
    const knee = mix(x, toe, .5) - direction * (4 + lift * 7) * flex;
    const mid = mix(y, foot, .51);
    ctx.beginPath();
    ctx.moveTo(x - width * .56, y);
    ctx.quadraticCurveTo(knee - width * .53, mid - 2, knee - width * .28, mid + 3);
    ctx.lineTo(toe - width * .30, foot - 4);
    ctx.quadraticCurveTo(toe - width * .42, foot, toe - width * .16, foot + .35);
    ctx.lineTo(toe + width * .75, foot + .35);
    ctx.quadraticCurveTo(toe + width * .94, foot - 4, toe + width * .29, foot - 5);
    ctx.lineTo(knee + width * .35, mid + 2);
    ctx.quadraticCurveTo(x + width * .65, y + 5, x + width * .54, y);
    ctx.closePath();
    ctx.fillStyle = coat;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(knee + width * .01, mid + 2);
    ctx.lineTo(toe + width * .06, foot - 3);
    ctx.strokeStyle = shade;
    ctx.lineWidth = Math.max(.6, width * .1);
    ctx.stroke();
  }
}

const LION_BODY = new Path2D('M-49-32C-48-42-37-49-25-48C-9-46 7-47 22-51C36-55 48-48 46-38C45-26 31-20 19-20C7-20-4-27-18-24C-31-22-47-21-49-32Z');
const LION_BELLY = new Path2D('M-43-31C-30-28-20-31-9-29C9-24 29-24 40-35C40-22 26-20 19-20C7-20-4-27-18-24C-29-23-40-23-43-31Z');
const MANE = new Path2D('M22-51Q22-63 30-64L30-71 38-69 45-75 50-70 59-70 60-63 66-58 64-48 68-41 61-38 62-33 54-33 52-25 46-26 45-19 38-25 31-23 30-29 23-29 25-37 18-40 22-45Z');
const LION_HEAD = new Path2D('M37-60Q42-66 54-65Q62-62 65-55L75-49 73-42Q68-36 58-40L50-40Q41-40 37-48Z');
const MANE_LINES = new Path2D('M31-61q-8 12-4 19M34-54q-7 16-1 24M40-48q-4 11 1 18M48-45q-1 8 2 11M44-69l5 6M24-51l-2 6');
const CAT_FACE = new Path2D('M57-47l9 1 8-1-3 6q-7 4-14-1Z');
const LION_NECK = new Path2D('M22-48Q36-61 51-57L52-42Q40-28 28-28Z');
const LION_NOSE = new Path2D('M70-49l5 0-2 3-3-.7Z');
const LION_FACE_LINES = new Path2D('M71-46l-1 4-6 1m-1-3h.4m3-1h.3M54-57q3-1 6 0');

class Lion extends Animal {
  constructor(x, scale, male, leader = null) {
    super('lion', x, scale, 29, 86);
    this.markerHeight = 85;
    this.male = male;
    this.leader = leader;
    this.state = 'Patrolling';
    this.timer = male ? 5.2 : 6.1;
    this.y = 399 + (leader ? 13 : 0);
  }

  update(dt, time, wet, weather, climate) {
    this.timer -= dt;
    if (this.timer <= 0) {
      const atRest = this.state === 'Resting';
      const nearPride = !this.leader || Math.abs(gap(this.x, this.leader.x)) < 165;
      const quiet = weather === 'sunny' || weather === 'rain';
      const restTogether = this.leader?.state === 'Resting' && nearPride;
      if (!atRest && quiet && nearPride && (restTogether || Math.random() < mix(.73, .28, wet))) {
        this.state = 'Resting';
        this.timer = random(1.6, 3.7);
      } else {
        this.state = 'Patrolling';
        this.timer = random(6.5, 12.5);
      }
    }
    const resting = this.state === 'Resting';
    const pack = this.follow(this.leader, mix(103, 144, wet) - climate.gather * 45, mix(1, .57, wet) + climate.gather);
    const desired = resting ? 0 : this.speed * mix(.92, 1.28, wet) * climate.pace[0] * pack;
    const bank = smooth(clamp((this.x - 394) / 187, 0, 1)) * smooth(clamp((W - this.x) / 82, 0, 1));
    this.action = approach(this.action, Number(resting), 2.8, dt);
    this.move(dt, desired, 396 + (this.leader ? 14 : 0) + 36 * bank + Math.sin(this.x / 92 + time * .12) * 3, .13);
  }

  paint(ctx, time) {
    const crouch = this.action;
    const bob = Math.sin(this.phase * 2) * 1.35 * this.gait;
    const coat = this.male ? '#b77a40' : '#c39157';
    const highlight = this.male ? '#d5a465' : '#dab077';
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.moveTo(-43, -35 + crouch * 12);
    const tailY = -29 + Math.sin(time * 2.5 + this.phase * .3) * 8 + crouch * 17;
    ctx.bezierCurveTo(-58, -33 + crouch * 9, -69, -12 + crouch * 9, -81, tailY);
    ctx.strokeStyle = '#875332';
    ctx.lineWidth = 3.3;
    ctx.stroke();
    ellipse(ctx, -81, tailY, 5.6, 2.9, '#412d25', .64);

    this.leg(ctx, -30, -30 + 12 * crouch, 11, this.phase + Math.PI, '#79553a', '#a87953', 1, -1, crouch);
    this.leg(ctx, 29, -28 + 12 * crouch, 10, this.phase, '#79553a', '#ae8153', .9, 1, crouch);

    ctx.save();
    ctx.translate(0, bob + crouch * 12);
    filled(ctx, LION_BODY, vertical(ctx, -47, -19, highlight, coat, '#a0683a'));
    filled(ctx, LION_BELLY, '#dab07b');
    ctx.restore();

    this.leg(ctx, -39, -35 + 12 * crouch + bob, 14, this.phase, coat, highlight, 1, -1, crouch);
    this.leg(ctx, 25, -31 + 12 * crouch + bob, 12, this.phase + Math.PI, coat, highlight, .9, 1, crouch);

    ctx.save();
    ctx.translate(0, bob + 15 * crouch);
    if (this.male) {
      filled(ctx, MANE, vertical(ctx, -74, -23, '#965630', '#624028', '#412e25'));
      stroke(ctx, MANE_LINES, '#c2824d', 1.3);
    } else {
      filled(ctx, LION_NECK, coat);
    }
    ellipse(ctx, 43, -62, 6.3, 5.8, '#a06d4c', -.46);
    ellipse(ctx, 43, -62.5, 3.7, 3.2, '#684637', -.46);
    filled(ctx, LION_HEAD, vertical(ctx, -65, -39, highlight, coat));
    filled(ctx, CAT_FACE, '#e3bf8c');
    ellipse(ctx, 58, -54, 2.1, 1.25, '#302820', -.06);
    ellipse(ctx, 57.9, -54.45, .55, .44, '#f9db9a');
    filled(ctx, LION_NOSE, '#4a342a');
    stroke(ctx, LION_FACE_LINES, '#70482f', 1.04);
    ctx.restore();
  }
}

const ELEPHANT_BODY = new Path2D('M-65-43Q-71-62-55-73Q-36-85 1-79Q26-75 39-68L45-48Q39-38 25-35Q7-32-8-40Q-28-37-38-33Q-55-32-65-43Z');
const ELEPHANT_EAR = new Path2D('M20-69Q5-73 3-61Q1-53 13-32Q21-24 32-38Q42-54 36-65Q31-72 20-69Z');
const ELEPHANT_HEAD = new Path2D('M28-61Q32-74 47-74Q59-74 65-62Q70-56 69-50L61-41Q55-39 43-45Z');
const EAR_LINES = new Path2D('M9-59Q12-52 16-45M12-64q5-3 10-1M18-42q2 5 6 7M-50-59q10-12 21-12M-50-55q5-5 11-7 M48-66q6 0 9 5M50-63q4 0 5 2');

class Elephant extends Animal {
  constructor(x, scale, leader = null) {
    super('elephant', x, scale, 25, 112);
    this.markerHeight = 92;
    this.leader = leader;
    this.state = 'Travelling';
    this.timer = leader ? 3.2 : 5.1;
    this.y = leader ? 343 : 328;
    this.waterCooldown = 0;
    this.drinkX = leader ? 775 : 714;
    this.trunkUp = 0;
  }

  update(dt, time, wet, weather, climate) {
    this.waterCooldown -= dt;
    this.timer -= dt;
    const drinking = this.state === 'Drinking';
    const bankReach = this.x >= this.drinkX && this.x < this.drinkX + 55;
    if (!drinking && bankReach && this.waterCooldown <= 0 && climate.tint < .6) {
      this.waterCooldown = 24;
      if (Math.random() < mix(.96, .54, wet)) {
        this.state = 'Drinking';
        this.timer = random(2.8, 4.8);
      }
    }
    if (this.timer <= 0) {
      this.state = this.state === 'Travelling' ? 'Trunk raised' : 'Travelling';
      this.timer = this.state === 'Trunk raised' ? random(1.4, 2.9) : random(6, 11) * mix(1.28, .65, wet);
    }
    const pack = this.follow(this.leader, mix(138, 170, wet) - climate.gather * 40, mix(1.3, .81, wet) + climate.gather);
    const speed = this.state === 'Drinking' ? 0 : this.speed * pack * mix(.95, 1.34, wet) * climate.pace[1];
    const lane = (this.leader ? 344 : 329) + Math.sin(this.x * .009 + time * .13) * 5;
    this.action = approach(this.action, Number(this.state === 'Drinking'), 2.7, dt);
    this.trunkUp = approach(this.trunkUp, Number(this.state === 'Trunk raised'), 3.3, dt);
    this.move(dt, speed, mix(lane, 355, this.action), .105);
  }

  paint(ctx, time) {
    const bob = Math.sin(this.phase * 2) * 1.3 * this.gait;
    const coat = this.leader ? '#8c8379' : '#807a71';
    const light = this.leader ? '#b4a294' : '#a49a8d';
    const shade = '#625e57';
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.moveTo(-59, -53);
    const tail = -77 + Math.sin(time * 2 + this.phase * .3) * 7;
    ctx.quadraticCurveTo(tail + 9, -37, tail, -26);
    ctx.strokeStyle = shade;
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ellipse(ctx, tail, -24, 2.8, 4.3, '#49453e', .32);
    this.leg(ctx, -42, -39, 17, this.phase + Math.PI, shade, '#80776b', .57, -1);
    this.leg(ctx, 31, -45, 17, this.phase, shade, '#878074', .51);
    ctx.save();
    ctx.translate(0, bob);
    filled(ctx, ELEPHANT_BODY, vertical(ctx, -80, -34, light, coat, '#6e685e'));
    ctx.restore();
    this.leg(ctx, -50, -44 + bob, 19, this.phase, coat, light, .63, -1);
    this.leg(ctx, 20, -45 + bob, 20, this.phase + Math.PI, coat, light, .56);
    ctx.save();
    ctx.translate(0, bob);
    filled(ctx, ELEPHANT_HEAD, vertical(ctx, -74, -39, light, coat));
    const x = 68 + 25 * this.trunkUp + 11 * this.action + Math.sin(time * 2.8 + this.phase * .55) * 5 * (1 - this.action);
    const y = -9 - this.trunkUp * 57 + this.action * 16;
    ctx.beginPath();
    ctx.moveTo(58, -53);
    ctx.bezierCurveTo(72, -53, 67 + 31 * this.trunkUp, -22 + 15 * this.action, x, y);
    ctx.quadraticCurveTo(x + 5, y - 3, x + 6.5, y + 1);
    ctx.bezierCurveTo(x + 4, y + 10, 59 + 14 * this.trunkUp, -7 + this.action * 16, 56, -43);
    ctx.closePath();
    ctx.fillStyle = vertical(ctx, -66, 1, light, coat, shade);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(59, -44);
    ctx.bezierCurveTo(70, -40, 76, -40, 82 + this.trunkUp * 2, -46);
    ctx.quadraticCurveTo(78, -36, 64, -37);
    ctx.closePath();
    ctx.fillStyle = '#ebdbb2';
    ctx.fill();

    ctx.save();
    const ear = (Math.sin(time * 3.5) * .075 + this.trunkUp * .045);
    ctx.translate(24, -65);
    ctx.rotate(ear);
    ctx.translate(-24, 65);
    filled(ctx, ELEPHANT_EAR, vertical(ctx, -68, -30, '#9e8b7d', coat, '#69655b'));
    stroke(ctx, EAR_LINES, '#d8b9a04d', 1.4);
    ctx.restore();
    ellipse(ctx, 52, -58, 1.9, 1.42, '#3a332d');
    ellipse(ctx, 52.4, -58.32, .46, .44, '#f4e2bd');
    ctx.restore();

    if (this.action > .7) {
      ctx.save();
      ctx.globalAlpha = (this.action - .7) * 1.25;
      ctx.strokeStyle = '#fae5bb';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        const r = (time * 1.7 + i / 3) % 1;
        ctx.beginPath();
        ctx.ellipse(88, 9, 2 + r * 17, .8 + r * 2.4, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

const LEOPARD_BODY = new Path2D('M-49-28Q-50-38-36-40Q-26-43-12-39Q6-36 21-42Q33-45 41-38Q47-28 34-22Q25-19 11-21Q-10-24-25-21Q-46-18-49-28Z');
const LEOPARD_HEAD = new Path2D('M24-36Q32-51 46-49Q53-51 59-43L66-39Q65-33 56-32L47-33Q45-28 35-28Z');
const LEOPARD_BELLY = new Path2D('M-25-22Q-10-25 9-21Q24-17 37-25');
const LEOPARD_MUZZLE = new Path2D('M50-37Q56-39 64-39L65-36Q60-31 52-33Z');
const LEOPARD_NOSE = new Path2D('M62-40l4 1-1 2-3-.5Z');
const LEOPARD_FACE_LINES = new Path2D('M52-44l4 .5m3 4 .8 1m-15-5h.4m2 3h.5m-5 3h.5m2 4h.5m-6-1h.5m22-1 4 .1');
const ROSETTES = [[-39,-32],[-30,-37],[-32,-25],[-21,-33],[-18,-25],[-10,-35],[-5,-29],[5,-33],[14,-28],[19,-36],[28,-39],[26,-29],[36,-34],[-39,-24],[-25,-38],[-8,-23],[4,-23],[16,-23],[35,-25],[-43,-33]];

class Leopard extends Animal {
  constructor(x, scale, low) {
    super('leopard', x, scale, low ? 55 : 51, 108);
    this.markerHeight = 60;
    this.low = low;
    this.treeX = low ? 232 : 1030;
    this.treeY = low ? 327 : 342;
    this.climb = 0;
    this.cooldown = 0;
    this.state = 'Stalking';
    this.timer = low ? 4.7 : 2.8;
    this.y = low ? 455 : 347;
  }

  update(dt, time, wet, weather, climate) {
    this.cooldown -= dt;
    this.timer -= dt;
    const inTree = this.state === 'Climbing' || this.state === 'Perched' || this.state === 'Descending';
    if (!inTree && this.cooldown <= 0 && this.x >= this.treeX - 47 && this.x < this.treeX - 22) {
      this.cooldown = 12;
      if (climate.wind < .7 && Math.random() < mix(.78, .99, wet)) {
        this.state = 'Climbing';
        this.timer = 2.7;
      }
    } else if (this.timer <= 0) {
      if (this.state === 'Climbing') {
        this.state = 'Perched';
        this.timer = random(1.4, 3.1);
      } else if (this.state === 'Perched') {
        this.state = 'Descending';
        this.timer = 1.6;
      } else {
        this.state = this.state === 'Stalking' ? 'Dashing' : 'Stalking';
        this.timer = this.state === 'Dashing' ? random(1.2, 2.4) : random(4, 8) * mix(1.12, .74, wet);
      }
    }

    const treeAction = this.state === 'Climbing' || this.state === 'Perched' || this.state === 'Descending';
    const angling = this.state === 'Climbing' || this.state === 'Descending';
    let elevation = 0;
    if (this.state === 'Climbing') elevation = smooth(clamp(1 - this.timer / 2.7, 0, 1));
    if (this.state === 'Perched') elevation = 1;
    if (this.state === 'Descending') elevation = smooth(clamp(this.timer / 1.6, 0, 1));
    this.height = elevation * (this.low ? 108 : 127);
    this.climb = approach(this.climb, angling ? 1 : 0, 4.5, dt);
    const pace = this.state === 'Dashing' ? 1.63 : .82;
    const speed = treeAction ? clamp((this.treeX - 23 - this.x) * 2.3, 0, 67) : this.speed * climate.pace[2] * mix(1, 1.25, wet) * pace;
    const lane = (this.low ? 454 : 346) + Math.sin(this.x / 81 + time * .2) * 6;
    this.move(dt, speed, treeAction ? this.treeY : lane, .148);
    if (angling) {
      this.phase = (this.phase + dt * 9) % TAU;
      this.gait = .75;
    }
  }

  paint(ctx, time) {
    const bob = Math.sin(this.phase * 2) * 1.5 * this.gait;
    const coat = '#d29b56';
    const light = '#efba73';
    const shadow = '#90663e';
    ctx.rotate(-.68 * this.climb);
    ctx.lineCap = 'round';
    const tail = -44 + Math.sin(time * 2.9 + this.phase * .2) * 9;
    ctx.beginPath();
    ctx.moveTo(-44, -30);
    ctx.bezierCurveTo(-68, -24, -79, -31, -89, tail + 6);
    ctx.quadraticCurveTo(-100, tail - 6, -104, tail + 1);
    ctx.strokeStyle = '#7b5838';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = coat;
    ctx.lineWidth = 2.9;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-97, tail - 1);
    ctx.quadraticCurveTo(-101, tail - 4, -104, tail + 1);
    ctx.strokeStyle = '#4c382c';
    ctx.lineWidth = 3.8;
    ctx.stroke();
    this.leg(ctx, -30, -26, 9, this.phase + Math.PI, shadow, '#b88b57', 1.05, -1);
    this.leg(ctx, 27, -29, 8, this.phase, shadow, '#b88b57', 1.02);
    ctx.save();
    ctx.translate(0, bob);
    filled(ctx, LEOPARD_BODY, vertical(ctx, -44, -20, light, coat, '#d1a46b'));
    stroke(ctx, LEOPARD_BELLY, '#f6d5a2', 2);
    for (let i = 0; i < ROSETTES.length; i++) {
      const [x, y] = ROSETTES[i];
      ellipse(ctx, x, y, 1.75 + (i % 3) * .38, 1.1 + (i % 2) * .3, '#61452e', (i % 5 - 2) * .26);
      if (i % 3) ellipse(ctx, x + .35, y + .03, .8, .48, '#b77f4b');
    }
    ctx.restore();
    this.leg(ctx, -39, -29 + bob, 11, this.phase, coat, light, 1.17, -1);
    this.leg(ctx, 31, -29 + bob, 8, this.phase + Math.PI, coat, light, 1.15);
    ctx.save();
    ctx.translate(0, bob);
    filled(ctx, LEOPARD_HEAD, vertical(ctx, -47, -29, light, coat));
    ellipse(ctx, 39, -48, 5, 4.7, '#8e633e', -.42);
    ellipse(ctx, 39, -48, 3, 2.6, '#e3b17b', -.42);
    filled(ctx, LEOPARD_MUZZLE, '#f4d5a7');
    filled(ctx, LEOPARD_NOSE, '#4d392c');
    ellipse(ctx, 54, -42, 1.7, 1, '#413429');
    stroke(ctx, LEOPARD_FACE_LINES, '#61452e', 1.15);
    ctx.restore();
  }
}

const POLLEN = 0;
const RAIN = 1;
const SPLASH = 2;
const SNOW = 3;
const DEBRIS = 4;

class ParticleSystem {
  constructor(capacity) {
    this.items = Array.from({ length: capacity }, () => ({
      type: 0, x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 0, size: 0, ground: 0, phase: 0
    }));
    this.count = 0;
  }

  spawn(type, x, y, vx, vy, life, size, ground = H, phase = 0) {
    if (this.count >= this.items.length) return;
    const p = this.items[this.count++];
    p.type = type;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.size = size;
    p.ground = ground;
    p.phase = phase;
    p.age = 0;
  }

  release(index) {
    const returned = this.items[index];
    this.count--;
    this.items[index] = this.items[this.count];
    this.items[this.count] = returned;
  }

  clear() {
    this.count = 0;
  }

  update(dt, wind, funnel) {
    for (let i = this.count - 1; i >= 0; i--) {
      const p = this.items[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.release(i);
        continue;
      }
      if (p.type === DEBRIS) {
        const t = p.age / p.life;
        const spread = 12 + 85 * t;
        const angle = p.phase + p.age * (6 + p.vx);
        p.x = funnel.x + funnel.lean * t + Math.cos(angle) * spread;
        p.y = funnel.y - t * funnel.height + Math.sin(angle) * spread * .21;
        continue;
      }
      p.x += (p.vx + Math.sin(p.age * 2.8 + p.phase) * p.size * (p.type === SNOW ? 5 : .25)) * dt;
      p.y += p.vy * dt;
      if (p.type === SPLASH) p.vy += 108 * dt;
      if (p.type === RAIN && p.y >= p.ground) {
        if (i % 4 === 0 && p.ground > 300) {
          p.type = SPLASH;
          p.age = 0;
          p.life = .26;
          p.size = 1.5 + wind;
          p.vx = 10 + wind * 17;
          p.vy = -29;
        } else {
          this.release(i);
        }
      } else if (p.x < -160 || p.x > W + 160 || p.y > H + 6) {
        this.release(i);
      }
    }
  }

  draw(ctx, mode) {
    const rain = mode === 'rain' || mode === 'heavy' || mode === 'thunder';
    if (rain) {
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        const p = this.items[i];
        if (p.type !== RAIN || p.y < -40) continue;
        const length = p.size / p.vy;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * length, p.y - p.size);
      }
      ctx.strokeStyle = mode === 'rain' ? '#e1f5ed98' : '#e2eefa9b';
      ctx.lineWidth = mode === 'rain' ? 1.05 : 1.35;
      ctx.stroke();

      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        const p = this.items[i];
        if (p.type !== SPLASH) continue;
        const size = p.size * (1 + p.age * 5);
        ctx.moveTo(p.x + size, p.ground);
        ctx.ellipse(p.x, p.ground, size, size * .27, 0, 0, TAU);
      }
      ctx.strokeStyle = '#e7f2e874';
      ctx.lineWidth = 1;
      ctx.stroke();
      return;
    }

    if (mode === 'snow' || mode === 'tornado') {
      for (let layer = 0; layer < 2; layer++) {
        ctx.beginPath();
        for (let i = layer; i < this.count; i += 2) {
          const p = this.items[i];
          if (p.y < -6) continue;
          const size = p.size * (p.type === DEBRIS ? Math.sin(Math.PI * p.age / p.life) : 1);
          ctx.moveTo(p.x + size, p.y);
          ctx.ellipse(p.x, p.y, size, p.type === DEBRIS ? size * .38 : size, p.phase, 0, TAU);
        }
        ctx.fillStyle = mode === 'snow' ? (layer ? '#f4ffffdf' : '#f4ffff89') : (layer ? '#e4c18480' : '#403a2a91');
        ctx.fill();
      }
      return;
    }

    ctx.save();
    ctx.fillStyle = '#ffe6a6';
    for (let i = 0; i < this.count; i++) {
      const p = this.items[i];
      ctx.globalAlpha = Math.sin(Math.PI * p.age / p.life) * .75;
      ctx.fillRect(p.x, p.y, p.size, p.size * .76);
    }
    ctx.restore();
  }
}

class Lightning {
  constructor() {
    this.life = 0;
    this.next = .5;
    this.x = 0;
    this.y = 0;
    this.radius = 43;
    this.path = null;
    this.strikes = 0;
    this.blocked = Array.from({ length: 18 }, () => ({ left: 0, right: 0 }));
    this.open = Array.from({ length: 19 }, () => ({ left: 0, right: 0 }));
  }

  reset() {
    this.life = 0;
    this.next = .48;
    this.path = null;
  }

  safe(x, animals, aspect) {
    return animals.every(animal => {
      const exclusion = animal.extent * animal.scale * aspect + this.radius + 9;
      return Math.abs(gap(x, animal.x)) > exclusion;
    });
  }

  chooseColumn(animals, aspect) {
    let count = 0;
    // Project every animal, its edge copy and a motion buffer onto X. Expand
    // those intervals by the widest possible bolt fork before finding their complement.
    for (const animal of animals) {
      const padding = animal.extent * animal.scale * aspect + this.radius + 11;
      for (let offset = -W; offset <= W; offset += W) {
        const x = animal.x + offset;
        const interval = this.blocked[count++];
        interval.left = x - padding;
        interval.right = x + padding;
      }
    }
    this.blocked.sort((a, b) => a.left - b.left);
    const inset = this.radius + 8;
    let cursor = inset;
    let available = 0;
    let total = 0;
    for (let i = 0; i <= count; i++) {
      const edge = i === count ? W - inset : Math.min(W - inset, this.blocked[i].left);
      if (edge - cursor >= 2) {
        const interval = this.open[available++];
        interval.left = cursor;
        interval.right = edge;
        total += edge - cursor;
      }
      if (i < count) cursor = Math.max(cursor, this.blocked[i].right);
    }
    if (total === 0) return null;
    let choice = Math.random() * total;
    for (let i = 0; i < available; i++) {
      const { left, right } = this.open[i];
      if (choice <= right - left) return left + choice;
      choice -= right - left;
    }
    return null;
  }

  update(dt, animals, aspect) {
    // Recheck the full occupied column every rendered frame as the animals move.
    if (this.life > 0) this.life = this.safe(this.x, animals, aspect) ? Math.max(0, this.life - dt) : 0;
    this.next -= dt;
    if (this.next > 0) return;
    const x = this.chooseColumn(animals, aspect);
    if (x === null) {
      this.next = .23;
      return;
    }
    this.x = x;
    this.y = random(314, 388);
    this.life = .31;
    this.next = random(1.95, 4.5);
    this.strikes++;
    this.path = new Path2D();
    this.path.moveTo(x + 13, -8);
    const steps = 11;
    for (let i = 1; i <= steps; i++) {
      const y = this.y * i / steps;
      const pivot = x + (i === steps ? 0 : random(-16, 16));
      this.path.lineTo(pivot, y);
      if (i === 3 || i === 6) {
        const branch = i === 3 ? -1 : 1;
        this.path.moveTo(pivot, y);
        this.path.lineTo(x + branch * 26, y + 24);
        this.path.lineTo(x + branch * 20, y + 36);
        this.path.lineTo(x + branch * 38, y + 68);
        this.path.moveTo(pivot, y);
      }
    }
  }

  draw(ctx) {
    if (this.life <= 0) return;
    const age = .31 - this.life;
    const strength = (this.life / .31) * (.66 + .34 * Math.cos(age * 68));
    ctx.save();
    ctx.globalAlpha = strength * .19;
    ctx.fillStyle = '#dbe2ff';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = strength * .38;
    ellipse(ctx, this.x, this.y, 18, 4, '#f7efd9');
    ctx.lineJoin = 'round';
    ctx.globalAlpha = strength * .46;
    stroke(ctx, this.path, '#adb5fb', 9);
    ctx.globalAlpha = strength;
    stroke(ctx, this.path, '#fbf5e6', 2.6);
    ctx.restore();
  }
}

class Tornado {
  constructor() {
    this.alpha = 0;
    this.height = 246;
    this.lean = 39;
    this.x = 848;
    this.y = 376;
    this.target = null;
  }

  update(dt, active, animals, time) {
    this.alpha = approach(this.alpha, Number(active), 3.5, dt);
    if (!active) return;
    let closest = Infinity;
    let target = null;
    // Compare ground positions in view. The funnel does not teleport when its
    // target wraps, and its speed stays below the normal base pace of each species.
    for (const animal of animals) {
      const distance = (animal.x - this.x) ** 2 + (animal.y - this.y) ** 2;
      if (distance < closest) {
        target = animal;
        closest = distance;
      }
    }
    this.target = target;
    const distance = Math.sqrt(closest);
    const speed = Math.min(18, Math.max(0, (distance - 24) * .51));
    if (speed > 0) {
      this.x += (target.x - this.x) / distance * speed * dt;
      this.y += (target.y - this.y) / distance * speed * dt;
    }
    this.lean = Math.sin(time * 1.1) * 22 + 33;
  }

  draw(ctx, time) {
    if (this.alpha < .014) return;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.globalAlpha = this.alpha * .78;
    const funnel = new Path2D();
    funnel.moveTo(this.lean - 105, -this.height);
    funnel.bezierCurveTo(this.lean - 75, -180, -29, -102, -12, -8);
    funnel.bezierCurveTo(-6, 1, 12, 3, 14, -9);
    funnel.bezierCurveTo(7, -69, this.lean + 27, -179, this.lean + 104, -this.height);
    funnel.quadraticCurveTo(this.lean + 23, -this.height - 29, this.lean - 105, -this.height);
    filled(ctx, funnel, vertical(ctx, -this.height, 0, '#514c49cc', '#827361d4', '#bd9a68dd'));
    ctx.beginPath();
    for (let i = 0; i < 26; i++) {
      const p = wrap(i / 26 + time * .45, 1);
      const y = -p * this.height;
      const x = p * this.lean + Math.sin(i * 4.3 + time * 9) * 8;
      const radius = 10 + 99 * p ** 1.32;
      ctx.moveTo(x + radius, y);
      ctx.ellipse(x, y, radius, 3 + p * 16, -.081, 0, TAU);
    }
    ctx.strokeStyle = '#e4c39886';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const swirl = Math.sin(time * 5 + i) * 8;
      ellipse(ctx, swirl, 2 + i * 1.3, 22 + i * 12 + swirl, 4 + i, i % 2 ? '#8b70483b' : '#d5ac7184', -.05);
    }
    ctx.restore();
  }
}

class WeatherManager {
  constructor() {
    this.mode = 'sunny';
    this.particles = new ParticleSystem(960);
    this.lightning = new Lightning();
    this.funnel = new Tornado();
    this.emit = 0;
    const sunny = WEATHER.sunny;
    this.visual = { r: sunny.rgb[0], g: sunny.rgb[1], b: sunny.rgb[2], tint: 0, cloud: sunny.cloud, wind: sunny.wind, water: 0, snow: 0 };
    this.seed();
  }

  get profile() {
    return WEATHER[this.mode];
  }

  select(mode, wet) {
    if (!Object.hasOwn(WEATHER, mode) || mode === this.mode || (wet && mode === 'snow')) return false;
    this.mode = mode;
    this.particles.clear();
    this.lightning.reset();
    this.emit = 0;
    this.seed();
    return true;
  }

  seed() {
    const count = Math.floor(this.profile.particles * (this.mode === 'snow' ? .75 : .30));
    for (let i = 0; i < count; i++) this.spawn(true);
  }

  spawn(initial = false) {
    const p = this.particles;
    const { wind } = this.profile;
    if (this.mode === 'sunny') {
      p.spawn(POLLEN, random(0, W), random(145, 459), random(8, 23), random(-12, -3), random(2, 5.2), random(.8, 2.8), H, random(0, TAU));
    } else if (this.mode === 'snow') {
      p.spawn(SNOW, random(-62, W + 42), initial ? random(0, H) : -5, random(16, 40), random(29, 74), random(5, 14), random(.9, 3.5), H, random(0, TAU));
    } else if (this.mode === 'tornado') {
      p.spawn(DEBRIS, this.funnel.x, this.funnel.y, random(-1.7, 2.6), 0, random(.62, 1.64), random(.7, 4.1), H, random(0, TAU));
      if (initial) p.items[p.count - 1].age = random(0, p.items[p.count - 1].life);
    } else {
      const ground = random(288, H);
      const speed = random(442, 664) + wind * 270;
      const y = initial ? random(-4, ground) : -30;
      p.spawn(RAIN, random(-80 - wind * 180, W + 28), y, random(45, 102) + wind * 218, speed, 1.8, random(11, 22) + wind * 13, ground);
    }
  }

  update(dt, time, animals, aspect) {
    const profile = this.profile;
    const v = this.visual;
    v.r = approach(v.r, profile.rgb[0], 2.8, dt);
    v.g = approach(v.g, profile.rgb[1], 2.8, dt);
    v.b = approach(v.b, profile.rgb[2], 2.8, dt);
    v.tint = approach(v.tint, profile.tint, 2.8, dt);
    v.cloud = approach(v.cloud, profile.cloud, 2.1, dt);
    v.wind = approach(v.wind, profile.wind, 2.3, dt);
    v.snow = approach(v.snow, profile.snow, 1.35, dt);
    v.water = approach(v.water, profile.water, .87, dt);
    this.emit += profile.particles * dt;
    while (this.emit >= 1) {
      this.spawn();
      this.emit--;
    }
    this.funnel.update(dt, this.mode === 'tornado', animals, time);
    this.particles.update(dt, v.wind, this.funnel);
    if (this.mode === 'thunder') this.lightning.update(dt, animals, aspect);
  }

  draw(ctx, time, animals, aspect) {
    this.funnel.draw(ctx, time);
    this.particles.draw(ctx, this.mode);
    if (this.lightning.life > 0 && this.lightning.safe(this.lightning.x, animals, aspect)) this.lightning.draw(ctx);
  }
}

const WEATHER_KEYS = Object.keys(WEATHER);

function setIcon(button, symbol) {
  button.querySelector('use').setAttribute('href', '#' + symbol);
}

class Simulation {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.paused = false;
    this.dirty = true;
    this.time = 0;
    this.lastFrame = 0;
    this.fps = 60;
    this.readoutIn = 0;
    this.tracked = null;
    this.weather = new WeatherManager();
    this.season = new SeasonManager(() => this.seasonChanged());
    this.landscape = new Landscape();
    const lion = new Lion(378, 1.02, true);
    const elephant = new Elephant(645, 1.13);
    this.animals = [lion, new Lion(245, .94, false, lion), elephant, new Elephant(497, .89, elephant), new Leopard(889, .83, false), new Leopard(1114, .96, true)];
    this.depthOrder = this.animals.slice();

    this.ui = {
      weather: Array.from(document.querySelectorAll('[data-weather]')),
      species: Array.from(document.querySelectorAll('[data-species]')),
      states: document.querySelectorAll('[data-state]'),
      weatherDetail: document.querySelector('#weather-detail'),
      sceneWeather: document.querySelector('#scene-weather'),
      seasonName: document.querySelector('#season-name'),
      seasonShort: document.querySelector('#season-short'),
      seasonTime: document.querySelector('#season-time'),
      seasonProgress: document.querySelector('#season-progress'),
      seasonButton: document.querySelector('#season-button'),
      pause: document.querySelector('#pause-button'),
      debugButton: document.querySelector('#debug-button'),
      debug: document.querySelector('#diagnostics'),
      live: document.querySelector('#live-badge'),
      tracking: document.querySelector('#tracking')
    };
    this.connect();
    this.setConditionUI();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    document.addEventListener('visibilitychange', () => { this.lastFrame = 0; });
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  connect() {
    this.ui.weather.forEach(button => button.addEventListener('click', () => this.setWeather(button.dataset.weather)));
    this.ui.seasonButton.addEventListener('click', () => this.season.toggle());
    this.ui.pause.addEventListener('click', () => this.togglePause());
    this.ui.debugButton.addEventListener('click', () => this.toggleDiagnostics());
    this.ui.species.forEach(button => button.addEventListener('click', () => {
      this.tracked = this.tracked === button.dataset.species ? null : button.dataset.species;
      for (const item of this.ui.species) item.setAttribute('aria-pressed', String(item.dataset.species === this.tracked));
      this.dirty = true;
      this.updateReadouts();
    }));

    document.addEventListener('keydown', event => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      if (/^[1-6]$/.test(key)) this.setWeather(WEATHER_KEYS[Number(key) - 1]);
      else if (key === 's') this.season.toggle();
      else if (key === 'd') this.toggleDiagnostics();
      else if (key === ' ' && !event.target.closest('button, a, input, textarea')) {
        event.preventDefault();
        this.togglePause();
      }
    });
  }

  setWeather(mode) {
    if (!this.weather.select(mode, this.season.wet)) return;
    this.setConditionUI();
    this.dirty = true;
  }

  seasonChanged() {
    if (this.season.wet && this.weather.mode === 'snow') this.weather.select('rain', true);
    this.setConditionUI();
    this.updateReadouts();
    this.dirty = true;
  }

  setConditionUI() {
    const { ui, season, weather } = this;
    const seasonName = season.wet ? 'Wet season' : 'Dry season';
    for (const button of ui.weather) {
      const name = button.dataset.weather;
      button.setAttribute('aria-pressed', String(weather.mode === name));
      button.disabled = name === 'snow' && season.wet;
      button.title = name === 'snow' && season.wet ? 'Snow is available in the dry season' : WEATHER[name].label;
    }
    ui.weatherDetail.textContent = weather.profile.detail;
    ui.sceneWeather.replaceChildren(weather.profile.label, document.createElement('i'), seasonName);
    ui.seasonName.textContent = seasonName;
    ui.seasonShort.textContent = season.wet ? 'Wet' : 'Dry';
    ui.seasonButton.setAttribute('aria-label', seasonName + '. Switch to ' + (season.wet ? 'dry season' : 'wet season'));
    ui.seasonButton.title = season.wet ? 'Switch to dry season (S)' : 'Switch to wet season (S)';
    setIcon(ui.seasonButton, season.wet ? 'leaf' : 'sun');
  }

  togglePause() {
    this.paused = !this.paused;
    this.dirty = true;
    this.ui.pause.querySelector('span').textContent = this.paused ? 'Resume' : 'Pause';
    this.ui.pause.setAttribute('aria-label', this.paused ? 'Resume simulation' : 'Pause simulation');
    this.ui.live.classList.toggle('paused', this.paused);
    this.ui.live.querySelector('span').textContent = this.paused ? 'Paused' : 'Live habitat';
    setIcon(this.ui.pause, this.paused ? 'play' : 'pause');
  }

  toggleDiagnostics() {
    this.ui.debug.hidden = !this.ui.debug.hidden;
    this.ui.debugButton.setAttribute('aria-pressed', String(!this.ui.debug.hidden));
    this.updateReadouts();
  }

  status(species) {
    let first = '', second = '';
    for (const animal of this.animals) {
      if (animal.species !== species) continue;
      if (first) second = animal.state;
      else first = animal.state;
    }
    return second && second !== first ? first + ' / ' + second : first;
  }

  updateReadouts() {
    const { ui, season, weather } = this;
    const seconds = Math.ceil(season.remaining);
    const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (ui.seasonTime.textContent !== clock) ui.seasonTime.textContent = clock;
    ui.seasonProgress.style.transform = `scaleX(${season.remaining / CYCLE})`;
    for (const item of ui.states) {
      const state = this.status(item.dataset.state);
      if (item.textContent !== state) item.textContent = state;
    }
    ui.tracking.hidden = !this.tracked;
    if (this.tracked) {
      const text = ANIMAL_NAMES[this.tracked] + ' · ' + this.status(this.tracked);
      if (ui.tracking.textContent !== text) ui.tracking.textContent = text;
    }
    if (!ui.debug.hidden) {
      let detail = '';
      if (weather.mode === 'thunder') detail = ' · ' + weather.lightning.strikes + ' strikes';
      if (weather.mode === 'tornado' && weather.funnel.target) detail = ' · Tracking ' + ANIMAL_NAMES[weather.funnel.target.species].toLowerCase();
      ui.debug.textContent = Math.round(this.fps) + ' FPS · ' + weather.particles.count + '/' + weather.particles.items.length + ' particles' + detail;
    }
  }

  resize() {
    const { canvas } = this;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1, 2000 / width, 1000 / height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    this.skyAspect = clamp((W / H) / (width / height), .65, 1.8);
    this.aspect = clamp(this.skyAspect, .84, 1.31);
    this.dirty = true;
  }

  update(dt) {
    this.time += dt;
    this.season.update(dt);
    const { visual: wet } = this.season;
    const { mode, profile } = this.weather;
    for (const animal of this.animals) animal.update(dt, this.time, wet, mode, profile);
    this.weather.update(dt, this.time, this.animals, this.aspect);
    this.readoutIn -= dt;
    if (this.readoutIn <= 0) {
      this.readoutIn = .22;
      this.updateReadouts();
    }
  }

  draw(dt) {
    const { ctx, canvas, weather, landscape, time } = this;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    landscape.refresh(dt, this.season.visual, weather.visual, this.skyAspect);
    landscape.draw(ctx, time, weather.visual);
    this.depthOrder.sort((a, b) => a.y - b.y);
    for (const animal of this.depthOrder) animal.draw(ctx, time, this.aspect, animal.species === this.tracked);
    landscape.foreground(ctx, time, weather.visual.wind);
    weather.draw(ctx, time, this.animals, this.aspect);
  }

  frame(now) {
    const elapsed = this.lastFrame ? (now - this.lastFrame) / 1000 : 0;
    this.lastFrame = now;
    if (!this.paused && elapsed > 0) {
      this.fps = approach(this.fps, 1 / elapsed, 3, Math.min(elapsed, .2));
      let dt = Math.min(elapsed, .125);
      while (dt > 0) {
        const step = Math.min(dt, 1 / 30);
        this.update(step);
        dt -= step;
      }
    }
    if (!this.paused || this.dirty) this.draw(Math.min(elapsed, .125));
    this.dirty = false;
    requestAnimationFrame(this.frame);
  }
}

const simulation = new Simulation(document.querySelector('#habitat'));
