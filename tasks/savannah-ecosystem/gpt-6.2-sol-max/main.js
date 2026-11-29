"use strict";

const FIELD_W = 1440;
const FIELD_H = 600;
const TAU = Math.PI * 2;
const SEASON_LENGTH = 60_000;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (from, to, amount) => from + (to - from) * amount;
const random = (min, max) => lerp(min, max, Math.random());
const ease = (t) => t * t * (3 - 2 * t);
const approach = (value, target, rate, dt) => lerp(value, target, 1 - Math.exp(-rate * dt));
const wrap = (x, length) => ((x % length) + length) % length;
const path = (definition) => new Path2D(definition);

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function rgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function mixColor(a, b, t) {
  return `rgb(${Math.round(lerp(a[0], b[0], t))}, ${Math.round(lerp(a[1], b[1], t))}, ${Math.round(lerp(a[2], b[2], t))})`;
}

function fill(ctx, shape, color) {
  ctx.fillStyle = color;
  ctx.fill(shape);
}

function stroke(ctx, shape, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(shape);
}

function ellipse(ctx, x, y, width, height, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, width, height, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

const TERRAIN = {
  far: path("M-100 263 Q12 232 133 241 T327 231 C389 225 439 202 498 202 Q547 204 582 220 C627 232 672 197 710 180 Q743 159 776 159 C824 160 837 177 865 182 Q887 185 914 207 C952 224 980 212 1029 228 Q1112 255 1195 220 T1530 238 V355 H-100Z"),
  ridge: path("M-100 278 C56 270 94 242 180 249 C229 253 252 267 309 260 Q390 248 437 260 C508 279 549 250 611 254 C676 259 720 235 773 232 Q821 222 874 244 C954 262 985 231 1035 244 C1118 268 1163 252 1235 244 Q1340 223 1530 272 V365 H-100Z"),
  slope: path("M-100 309 C40 299 90 284 177 286 Q277 279 349 293 C428 313 472 275 559 282 C621 288 670 292 742 278 C815 263 887 288 958 276 Q1027 257 1109 276 C1181 290 1300 258 1540 288 V368 H-100Z"),
  ridgeLight: path("M568 220 C629 231 676 195 710 180 Q745 159 776 159 C824 160 836 177 865 182 L882 188 Q815 180 784 176 C755 176 730 194 698 207 Q643 235 568 220Z"),
  plain: path("M-55 319 Q123 296 239 311 C353 329 451 300 572 305 Q712 318 868 303 C1020 285 1105 315 1214 307 Q1333 296 1495 317 V650 H-55Z"),
  midBands: [
    path("M-22 335 Q152 317 307 337 T587 329 Q651 320 747 325 Q722 342 571 353 Q483 366 321 347 Q179 335 -22 363Z"),
    path("M469 374 Q598 351 744 367 Q855 378 960 352 Q1049 328 1167 345 Q1324 354 1470 340 L1467 389 Q1322 387 1161 373 C1060 367 959 390 852 392 Q680 368 469 374Z"),
    path("M-20 447 Q117 404 251 407 Q356 412 467 392 L525 407 Q376 426 259 430 Q102 445 -20 477Z"),
    path("M592 460 Q777 412 933 433 Q1035 446 1177 417 Q1327 386 1470 412 L1470 457 Q1310 435 1161 460 Q1018 474 916 455 Q778 436 592 460Z"),
    path("M-25 546 C141 496 354 528 482 495 C626 459 744 521 858 507 Q907 501 982 484 C1140 446 1259 502 1464 468 L1464 529 Q1243 550 1100 505 Q1053 493 986 512 Q820 554 670 511 Q586 484 454 520 Q333 556 222 543 Q61 538 -25 581Z"),
    path("M702 593 Q796 567 922 582 Q1073 596 1135 554 C1236 503 1332 560 1470 548 V610 H760Z")
  ],
  bank: path("M297 434 C303 417 341 412 365 404 C408 390 452 395 472 394 C513 390 531 397 541 407 C554 417 581 419 588 432 C605 464 535 480 505 485 C438 505 388 484 361 481 C318 479 275 453 297 434Z"),
  water: path("M312 435 C329 423 352 423 380 414 C410 406 449 405 476 405 C514 400 524 409 538 416 C551 424 578 423 577 437 C580 454 545 466 514 473 C475 486 432 480 393 474 C363 467 328 468 311 451 Q302 443 312 435Z"),
  trunk: path("M-13 0 Q-6 -17 -8 -45 L-12 -92 Q-21 -117 -53 -129 L-91 -143 L-96 -152 Q-71 -145 -45 -141 Q-26 -132 -12 -122 Q-17 -144 -40 -156 L-36 -164 Q-8 -150 0 -128 Q9 -142 29 -150 Q50 -158 79 -159 L82 -153 Q51 -148 34 -139 Q7 -124 7 -102 L8 -55 Q7 -19 16 0 Q1 -6 -13 0Z"),
  barkLit: path("M0 -4 Q3 -41 -1 -81 Q-4 -110 10 -131 Q19 -144 51 -151 L66 -154 Q44 -147 29 -139 Q3 -125 5 -100 L8 -57 Q5 -18 13 -1Z"),
  branch: path("M-4 -112 Q-30 -135 -69 -140 M-45 -141 Q-62 -156 -74 -159 M6 -112 Q15 -136 43 -142 Q61 -146 89 -141 M27 -141 Q42 -153 55 -155 M8 -124 Q-3 -153 7 -167"),
  canopy: path("M-150 -149 C-150 -157 -137 -164 -124 -164 C-123 -174 -107 -178 -93 -177 C-94 -186 -79 -191 -65 -186 C-55 -201 -27 -203 -14 -194 C-7 -205 23 -204 32 -196 C49 -202 71 -196 76 -187 C93 -194 113 -184 115 -177 C133 -181 155 -171 153 -161 C168 -161 174 -151 156 -146 Q143 -140 122 -145 Q110 -137 83 -142 Q64 -134 41 -140 Q20 -133 1 -140 Q-15 -133 -32 -140 Q-55 -134 -77 -139 Q-94 -134 -111 -141 Q-137 -137 -150 -149Z"),
  canopyShade: path("M-150 -149 Q-140 -153 -127 -152 Q-119 -160 -99 -159 Q-81 -167 -64 -163 Q-42 -171 -25 -161 Q-12 -171 6 -163 Q23 -168 36 -159 Q60 -167 78 -157 Q98 -166 118 -156 Q140 -161 153 -153 L164 -150 Q153 -139 122 -145 Q112 -137 84 -142 Q61 -134 41 -140 Q19 -133 1 -140 Q-17 -132 -32 -140 Q-55 -134 -77 -139 Q-94 -134 -111 -141 Q-137 -137 -150 -149Z"),
  canopyLight: path("M-123 -164 Q-119 -177 -94 -177 Q-92 -187 -65 -186 Q-53 -200 -36 -197 Q-23 -199 -14 -194 Q-4 -202 16 -200 Q26 -201 32 -196 Q55 -200 75 -188 Q92 -191 109 -183 Q113 -180 115 -177 Q131 -181 144 -171 Q124 -175 108 -170 Q93 -175 76 -171 Q63 -180 50 -176 Q36 -184 23 -179 Q7 -184 -6 -178 Q-26 -185 -45 -175 Q-59 -183 -74 -173 Q-92 -175 -106 -167Z"),
  twig: path("M-24 -143 Q-30 -159 -48 -175 M45 -143 Q58 -161 91 -170 M69 -142 L112 -154 M-75 -141 L-116 -151")
};

const ACACIAS = [
  {x: 111, y: 309, size: 0.12}, {x: 261, y: 324, size: 0.17, flip: true},
  {x: 435, y: 324, size: 0.14}, {x: 641, y: 329, size: 0.27, flip: true},
  {x: 711, y: 317, size: 0.13}, {x: 854, y: 328, size: 0.16},
  {x: 1003, y: 338, size: 0.26}, {x: 1089, y: 318, size: 0.12, flip: true},
  {x: 1333, y: 341, size: 0.23}, {x: 1394, y: 334, size: 0.13, flip: true},
  {x: 192, y: 418, size: 1.04, flip: true}, {x: 1210, y: 425, size: 0.90}
];

const DRY_LAND = {
  hills: ["#c59782", "#cfad86", "#c0a26b"].map(rgb),
  light: rgb("#dfb69a"),
  plain: ["#d3b779", "#d9b26e", "#bf874b"],
  bandLight: "#f9df9a49", bandDark: "#936a3828",
  farTree: "#8e8a56", farShade: "#78774b",
  bark: "#65503a", barkLight: "#9d7651", twigs: "#554332",
  leaf: "#596045", leafLight: "#6b704b", leafShade: "#434c37",
  straw: ["#f3d78f8a", "#8a6e3e74", "#af894b7d"],
  shore: "#a6814c", water: ["#b7aa71", "#8a9b7b", "#6a896f"],
  stones: ["#bc9a68", "#a58354"]
};

const WET_LAND = {
  hills: ["#a5a194", "#a5aa88", "#929b6c"].map(rgb),
  light: rgb("#c6c1a3"),
  plain: ["#afb27a", "#a7ac61", "#7e8b50"],
  bandLight: "#dcdd994d", bandDark: "#56623635",
  farTree: "#768653", farShade: "#627149",
  bark: "#55503b", barkLight: "#85805a", twigs: "#474533",
  leaf: "#485e3d", leafLight: "#6d7d49", leafShade: "#394f36",
  straw: ["#cfcd7f8a", "#62794394", "#8993539c"],
  shore: "#909555", water: ["#a1ad78", "#729680", "#567f71"],
  stones: ["#a7a478", "#7b8153"]
};

const CLOUD = path("M-171 6 C-156 -2 -138 -2 -114 -3 Q-100 -12 -72 -11 Q-53 -19 -30 -17 C-11 -34 19 -39 43 -26 Q74 -27 89 -15 Q115 -17 129 -8 Q158 -7 172 5 Q132 12 91 9 Q55 17 18 12 Q-18 17 -57 10 Q-117 14 -171 6Z");
const CLOUD_LIGHT = path("M-129 2 Q-112 -8 -86 -7 Q-70 -16 -46 -13 C-26 -22 -9 -35 17 -33 Q38 -33 49 -24 Q72 -27 90 -15 Q115 -19 142 -6 Q107 -10 83 -6 Q47 -19 12 -17 Q-19 -15 -45 -6 Q-64 -8 -83 1Z");
const CLOUDS = [
  {x: 186, y: 92, sx: 1.13, sy: 0.58, speed: 4.0, alpha: 0.73},
  {x: 496, y: 148, sx: 0.85, sy: 0.44, speed: 2.4, alpha: 0.50},
  {x: 704, y: 63, sx: 1.10, sy: 0.61, speed: 3.1, alpha: 0.50},
  {x: 1199, y: 90, sx: 1.08, sy: 0.54, speed: 4.7, alpha: 0.66},
  {x: 1366, y: 175, sx: 0.70, sy: 0.39, speed: 2.6, alpha: 0.58}
];

class SeasonManager {
  constructor(now) {
    this.name = "dry";
    this.cycleStart = now;
    this.wetness = 0;
    this.from = 0;
    this.progress = 1;
  }

  select(name, now) {
    if (name === this.name) return false;
    this.cycleStart = now;
    this.transition(name);
    return true;
  }

  transition(name) {
    this.name = name;
    // Start from the current mixture so quick reversals never jump in color or behavior.
    this.from = this.wetness;
    this.progress = 0;
  }

  update(now, dt) {
    const cycles = Math.floor((now - this.cycleStart) / SEASON_LENGTH);
    if (cycles > 0) {
      this.cycleStart += cycles * SEASON_LENGTH;
      if (cycles % 2 === 1) this.transition(this.name === "dry" ? "wet" : "dry");
    }
    this.progress = Math.min(1, this.progress + dt / 2.7);
    this.wetness = lerp(this.from, Number(this.name === "wet"), ease(this.progress));
    return cycles > 0 && cycles % 2 === 1;
  }

  secondsLeft(now) {
    return clamp(Math.ceil((this.cycleStart + SEASON_LENGTH - now) / 1000), 1, 60);
  }
}

class Landscape {
  constructor() {
    this.dry = document.createElement("canvas");
    this.wet = document.createElement("canvas");
    const rand = seededRandom(13073);
    this.grasses = [];
    this.foreground = [];
    this.pebbles = [];
    this.canopyGrain = [];
    this.ripples = [];
    for (let i = 0; i < 4100; i++) {
      const x = rand() * FIELD_W;
      const y = lerp(314, FIELD_H + 3, rand());
      const pond = ((x - 443) / 151) ** 2 + ((y - 442) / 44) ** 2;
      if (pond < 1.05) continue;
      const size = (0.5 + rand() * 2.8) * lerp(0.55, 2.8, (y - 310) / 290);
      this.grasses.push({x, y, size, lean: lerp(-1, 1, rand()), color: i % 3});
    }
    for (let i = 0; i < 84; i++) {
      this.foreground.push({
        x: rand() * (FIELD_W + 50) - 25,
        y: lerp(521, 612, rand()),
        size: lerp(8, 28, rand()),
        lean: lerp(-1.3, 1.3, rand()),
        phase: rand() * TAU,
        color: i % 3
      });
    }
    for (const [x, y, height] of [[7, 594, 52], [46, 606, 40], [1380, 601, 42], [1430, 594, 49]]) {
      for (let i = 0; i < 7; i++) {
        this.foreground.push({
          x: x + rand() * 15,
          y: y + rand() * 8,
          size: height * lerp(0.53, 1.06, rand()),
          lean: lerp(-0.77, 1.09, rand()),
          phase: rand() * 2,
          color: i % 2 + 1
        });
      }
    }
    for (let i = 0; i < 116; i++) {
      const x = rand() * FIELD_W;
      const y = lerp(330, 587, rand());
      if (((x - 443) / 159) ** 2 + ((y - 442) / 46) ** 2 < 1) continue;
      this.pebbles.push({x, y, size: lerp(2, 8, rand()) * (y / FIELD_H), angle: rand() - 0.5});
    }
    for (let i = 0; i < 240; i++) {
      const x = lerp(-153, 162, rand());
      const y = lerp(-198, -138, rand());
      this.canopyGrain.push({x, y, size: lerp(0.9, 6, rand()), color: i % 3});
    }
    for (let i = 0; i < 29; i++) {
      const x = lerp(324, 555, rand());
      const y = lerp(410, 474, rand());
      this.ripples.push({x, y, size: lerp(7, 42, rand()), phase: rand() * TAU});
    }
    this.grain = this.makeGrain(rand);
    this.grainPattern = null;
  }

  makeGrain(rand) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 150;
    const ctx = tile.getContext("2d");
    const pixels = ctx.createImageData(tile.width, tile.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const shade = rand() > 0.5 ? 255 : 37;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = shade;
      pixels.data[i + 3] = rand() * 14;
    }
    ctx.putImageData(pixels, 0, 0);
    return tile;
  }

  resize(width, height) {
    for (const surface of [this.dry, this.wet]) {
      surface.width = width;
      surface.height = height;
      const ctx = surface.getContext("2d");
      ctx.setTransform(width / FIELD_W, 0, 0, height / FIELD_H, 0, 0);
      this.paintGround(ctx, surface === this.dry ? DRY_LAND : WET_LAND);
    }
  }

  paintSky(ctx, time, cloudTime, climate, parallax, aspect) {
    const wet = climate.wetness;
    const palette = climate.sky;
    const sky = ctx.createLinearGradient(0, 0, 0, 336);
    sky.addColorStop(0, mixColor(palette.top, palette.wetTop, wet));
    sky.addColorStop(0.56, mixColor(palette.mid, palette.wetMid, wet));
    sky.addColorStop(1, mixColor(palette.bottom, palette.wetBottom, wet));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, FIELD_W, FIELD_H);

    const sunX = 1030 + parallax * 0.18;
    const sunY = 116;
    const glow = ctx.createRadialGradient(sunX, sunY, 26, sunX, sunY, 279);
    glow.addColorStop(0, "#ffeac6b0");
    glow.addColorStop(0.49, "#fff0c344");
    glow.addColorStop(1, "#ffdfb400");
    ctx.globalAlpha = climate.sun * (1 - wet * 0.2);
    ctx.fillStyle = glow;
    ctx.fillRect(735, 0, 593, 336);
    ellipse(ctx, sunX, sunY, 53, 53 * aspect, "#fff2c9");
    ellipse(ctx, sunX, sunY - 1, 49, 49 * aspect, "#fff6db");
    ctx.globalAlpha = 1;

    for (const cloud of CLOUDS) {
      const x = wrap(cloud.x + 310 + cloudTime * cloud.speed, FIELD_W + 620) - 310;
      ctx.save();
      ctx.translate(x + parallax * cloud.speed * 0.15, cloud.y);
      ctx.scale(cloud.sx * (1 + climate.overcast * 0.52), cloud.sy * (1 + climate.overcast * 1.65));
      ctx.globalAlpha = cloud.alpha * (1 - climate.overcast * 0.12);
      fill(ctx, CLOUD, mixColor(palette.cloud, palette.wetCloud, wet));
      ctx.globalAlpha *= 0.58;
      fill(ctx, CLOUD_LIGHT, "#fff7e1");
      ctx.restore();
    }

    this.paintBirds(ctx, time, climate);

    ctx.save();
    ctx.translate(parallax * 0.24, 0);
    fill(ctx, TERRAIN.far, mixColor(DRY_LAND.hills[0], WET_LAND.hills[0], wet));
    fill(ctx, TERRAIN.ridgeLight, mixColor(DRY_LAND.light, WET_LAND.light, wet));
    ctx.translate(parallax * 0.24, 0);
    fill(ctx, TERRAIN.ridge, mixColor(DRY_LAND.hills[1], WET_LAND.hills[1], wet));
    ctx.translate(parallax * 0.14, 0);
    fill(ctx, TERRAIN.slope, mixColor(DRY_LAND.hills[2], WET_LAND.hills[2], wet));
    ctx.restore();
  }

  paintBirds(ctx, time, climate) {
    const x = wrap(546 - time * 17, FIELD_W + 330) - 165;
    const y = 125 + Math.sin(time * 0.36) * 17;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const bx = x + i * 24;
      const by = y + 6 * i + Math.sin(i * 1.7 + time * 2) * 6;
      const wings = 3 + Math.sin(time * 4.2 + i * 1.85) * 3;
      ctx.moveTo(bx - 7, by - wings);
      ctx.quadraticCurveTo(bx - 3, by - wings - 2, bx, by);
      ctx.quadraticCurveTo(bx + 4, by - wings - 2, bx + 8, by - wings);
    }
    ctx.globalAlpha = 1 - climate.overcast * 0.6;
    ctx.strokeStyle = "#735f4e";
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  paintGround(ctx, color) {
    const base = ctx.createLinearGradient(0, 300, 0, FIELD_H);
    base.addColorStop(0, color.plain[0]);
    base.addColorStop(0.38, color.plain[1]);
    base.addColorStop(1, color.plain[2]);
    fill(ctx, TERRAIN.plain, base);
    TERRAIN.midBands.forEach((band, i) => fill(ctx, band, i % 2 ? color.bandDark : color.bandLight));

    for (let group = 0; group < color.straw.length; group++) {
      ctx.beginPath();
      for (const grass of this.grasses) {
        if (grass.color !== group) continue;
        const {x, y, size, lean} = grass;
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + lean * size * 0.25, y - size * 0.75, x + lean * size, y - size);
        ctx.quadraticCurveTo(x + lean * size * 0.46 + 1, y - size * 0.47, x + 0.65, y);
      }
      ctx.fillStyle = color.straw[group];
      ctx.fill();
    }

    for (const stone of this.pebbles) {
      ellipse(ctx, stone.x, stone.y, stone.size, stone.size * 0.33, "#5f54352c", stone.angle);
      ellipse(ctx, stone.x - 0.6, stone.y - 0.7, stone.size * 0.71, stone.size * 0.37, color.stones[0], stone.angle);
    }

    fill(ctx, TERRAIN.bank, color.shore);
    stroke(ctx, TERRAIN.bank, "#e4c9878a", 1.8);
    const water = ctx.createLinearGradient(0, 404, 0, 484);
    color.water.forEach((shade, i) => water.addColorStop(i / 2, shade));
    fill(ctx, TERRAIN.water, water);
    ctx.save();
    ctx.clip(TERRAIN.water);
    ctx.translate(315, 430);
    ctx.scale(0.48, -0.13);
    ctx.globalAlpha = 0.35;
    fill(ctx, TERRAIN.trunk, color.twigs);
    fill(ctx, TERRAIN.canopy, color.leafShade);
    ctx.restore();
    stroke(ctx, TERRAIN.water, "#f1d59b96", 1.4);

    for (const tree of ACACIAS) this.paintTree(ctx, tree, color);
  }

  paintTree(ctx, tree, color) {
    const large = tree.size > 0.5;
    if (large) {
      ellipse(ctx, tree.x + 22, tree.y + 5, 121 * tree.size, 11 * tree.size, "#54482720", 0.05);
      ellipse(ctx, tree.x + 11, tree.y + 2, 39 * tree.size, 5.5 * tree.size, "#52442637");
    }
    ctx.save();
    ctx.translate(tree.x, tree.y);
    ctx.scale(tree.flip ? -tree.size : tree.size, tree.size);
    if (!large) {
      fill(ctx, TERRAIN.trunk, color.farShade);
      fill(ctx, TERRAIN.canopy, color.farTree);
      ctx.restore();
      return;
    }
    fill(ctx, TERRAIN.trunk, color.bark);
    fill(ctx, TERRAIN.barkLit, color.barkLight);
    ctx.lineCap = "round";
    stroke(ctx, TERRAIN.branch, color.twigs, 3.2);
    stroke(ctx, TERRAIN.twig, color.bark, 2.0);
    fill(ctx, TERRAIN.canopy, color.leaf);
    fill(ctx, TERRAIN.canopyShade, color.leafShade);
    fill(ctx, TERRAIN.canopyLight, color.leafLight);

    ctx.save();
    ctx.clip(TERRAIN.canopy);
    const specks = ["#c2b96b41", "#dac98729", "#273d2f48"];
    for (const leaf of this.canopyGrain) {
      ellipse(ctx, leaf.x, leaf.y, leaf.size, leaf.size * 0.39, specks[leaf.color], -0.13);
    }
    ctx.restore();
    stroke(ctx, path("M-5 -5 Q-3 -24 -4 -41 M-6 -52 Q-7 -77 -8 -83 M1 -79 Q-1 -101 4 -114"), "#d2a36b67", 0.95);
    ctx.restore();
  }

  paintMeadow(ctx, time, climate) {
    const wet = climate.wetness;
    ctx.drawImage(wet === 1 ? this.wet : this.dry, 0, 0, FIELD_W, FIELD_H);
    if (wet > 0 && wet < 1) {
      ctx.globalAlpha = wet;
      ctx.drawImage(this.wet, 0, 0, FIELD_W, FIELD_H);
      ctx.globalAlpha = 1;
    }

    ctx.save();
    ctx.clip(TERRAIN.water);
    ctx.lineWidth = 1.0;
    for (const ripple of this.ripples) {
      const phase = time + ripple.phase;
      ctx.globalAlpha = 0.17 + Math.sin(phase) * 0.11;
      ctx.beginPath();
      ctx.moveTo(ripple.x + Math.sin(phase) * 9, ripple.y);
      ctx.quadraticCurveTo(ripple.x + ripple.size * 0.6, ripple.y - 1.1, ripple.x + ripple.size, ripple.y);
      ctx.strokeStyle = "#fff5ba";
      ctx.stroke();
    }
    ctx.restore();

    if (!this.grainPattern) this.grainPattern = ctx.createPattern(this.grain, "repeat");
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = this.grainPattern;
    ctx.fillRect(0, 0, FIELD_W, FIELD_H);
    ctx.globalAlpha = 1;
  }

  paintForeground(ctx, time, climate, parallax) {
    const dry = DRY_LAND.straw;
    const wet = WET_LAND.straw;
    ctx.save();
    ctx.translate(parallax * 0.57, 0);
    for (let color = 0; color < 3; color++) {
      ctx.beginPath();
      for (const t of this.foreground) {
        if (t.color !== color) continue;
        const lean = t.lean + Math.sin(time * 1.8 + t.phase) * (0.15 + climate.wind * 0.13) + climate.wind * 0.09;
        const tip = t.x + lean * t.size;
        ctx.moveTo(t.x, t.y);
        ctx.quadraticCurveTo(t.x + lean * t.size * 0.33, t.y - t.size * 0.7, tip, t.y - t.size);
        ctx.quadraticCurveTo(t.x + lean * t.size * 0.54 + 2, t.y - t.size * 0.5, t.x + 1.7, t.y);
        ctx.moveTo(t.x, t.y);
        ctx.quadraticCurveTo(t.x - t.size * 0.4, t.y - t.size * 0.47, t.x - t.size * (0.7 - lean * 0.5), t.y - t.size * 0.69);
        ctx.quadraticCurveTo(t.x - t.size * 0.28, t.y - t.size * 0.37, t.x + 1.3, t.y);
      }
      ctx.globalAlpha = 1 - climate.wetness;
      ctx.fillStyle = dry[color];
      ctx.fill();
      if (climate.wetness > 0) {
        ctx.globalAlpha = climate.wetness;
        ctx.fillStyle = wet[color];
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

const LION_ART = {
  body: path("M-61 -43 C-69 -56 -57 -65 -38 -66 C-3 -64 12 -67 27 -69 Q50 -74 57 -53 C56 -41 47 -34 29 -32 Q10 -27 -7 -31 Q-26 -34 -40 -31 C-49 -31 -54 -34 -61 -43Z"),
  light: path("M-60 -49 Q-65 -60 -46 -64 C-19 -65 3 -60 27 -67 Q44 -72 51 -59 L42 -54 Q20 -57 3 -55 Q-20 -58 -42 -53Z"),
  belly: path("M-39 -39 Q-30 -40 -7 -36 Q15 -34 42 -46 L42 -38 Q28 -28 6 -29 Q-19 -31 -37 -32Z"),
  muscle: path("M-54 -51 Q-41 -58 -35 -46 Q-32 -39 -38 -34 M25 -52 Q42 -52 43 -40"),
  mane: path("M21 -48 Q14 -53 19 -66 L17 -70 L23 -75 Q25 -87 38 -85 Q45 -94 53 -87 Q63 -89 70 -81 L77 -80 L78 -73 Q88 -67 82 -58 Q82 -46 71 -41 L69 -33 Q64 -36 56 -29 L52 -33 L42 -29 L37 -35 Q25 -33 25 -40 L17 -41Z"),
  maneLight: path("M21 -62 Q27 -80 38 -82 Q45 -91 54 -84 Q70 -87 75 -72 Q59 -80 53 -74 Q44 -78 37 -66 Q28 -65 24 -53Z"),
  maneDeep: path("M22 -51 Q32 -48 37 -44 Q44 -41 51 -36 Q60 -37 69 -48 Q65 -38 59 -34 L51 -29 L48 -35 L42 -29 L36 -35 L25 -35Z"),
  maneLines: path("M29 -69 Q27 -63 30 -58 M36 -78 Q31 -72 35 -65 M28 -50 Q33 -46 38 -45 M46 -47 Q47 -42 51 -39 M59 -78 Q63 -80 69 -74"),
  face: path("M38 -67 Q43 -77 53 -77 Q61 -75 68 -72 L74 -66 L83 -63 Q87 -61 84 -56 Q78 -50 72 -49 Q68 -43 58 -44 L48 -47 Q40 -50 38 -58Z"),
  muzzle: path("M60 -60 Q70 -64 80 -62 Q86 -62 84 -56 Q77 -53 72 -51 L70 -47 Q62 -45 58 -50 Q60 -54 60 -60Z"),
  nose: path("M79 -64 Q84 -65 87 -62 Q87 -58 83 -56 L79 -59Z"),
  brow: path("M61 -68 Q65 -69 68 -67 M80 -57 Q78 -53 71 -53"),
  neck: path("M33 -61 Q35 -74 44 -76 Q57 -81 64 -72 L70 -67 L80 -64 Q85 -60 79 -55 L72 -52 Q68 -46 60 -44 L51 -36 Q41 -33 35 -43Z"),
  femaleMuzzle: path("M63 -62 Q70 -63 80 -63 Q84 -59 79 -55 L72 -52 Q69 -47 62 -47 Q56 -50 59 -55Z")
};

const ELEPHANT_ART = {
  body: path("M-79 -76 C-82 -98 -68 -116 -45 -119 C-21 -131 7 -123 28 -118 C48 -118 65 -105 64 -85 Q71 -64 48 -48 Q26 -41 6 -44 Q-6 -43 -16 -47 Q-44 -40 -63 -48 Q-77 -52 -79 -76Z"),
  light: path("M-77 -86 Q-71 -114 -45 -119 C-21 -129 8 -124 29 -117 Q53 -115 58 -95 Q41 -103 16 -106 C-11 -113 -43 -109 -59 -101 Q-70 -92 -77 -86Z"),
  belly: path("M-75 -70 Q-60 -52 -43 -56 Q-13 -61 13 -54 Q48 -52 58 -65 Q55 -47 38 -46 Q15 -40 -16 -47 Q-42 -40 -63 -48 Q-74 -52 -75 -70Z"),
  farEar: path("M70 -116 C81 -123 94 -114 97 -98 Q99 -84 87 -72 L79 -58 Q70 -56 64 -67 Q59 -83 65 -94Z"),
  head: path("M46 -109 Q58 -124 74 -119 C93 -117 96 -100 95 -88 C96 -77 90 -69 87 -64 Q74 -59 62 -73 C54 -76 43 -89 46 -109Z"),
  headLight: path("M57 -113 Q70 -124 84 -113 Q94 -108 94 -96 Q87 -106 79 -106 Q71 -111 60 -102Z"),
  ear: path("M60 -113 C40 -123 11 -114 3 -94 C-1 -84 6 -72 17 -65 C23 -59 24 -50 30 -48 C46 -42 57 -60 60 -73 C62 -87 72 -104 60 -113Z"),
  earLight: path("M57 -109 Q32 -119 15 -99 Q8 -92 11 -81 Q20 -73 24 -66 Q27 -58 32 -55 Q41 -52 49 -65 Q52 -74 55 -97Z"),
  earFold: path("M55 -108 Q41 -102 42 -87 Q42 -71 34 -59 M47 -94 Q50 -84 45 -76 M17 -91 Q18 -82 25 -78"),
  wrinkles: path("M-65 -89 Q-68 -81 -66 -72 M-61 -77 Q-66 -65 -62 -57 M-51 -66 Q-55 -62 -54 -56 M74 -98 Q81 -102 87 -97 M85 -91 Q89 -90 92 -88"),
  farTusk: path("M85 -75 Q104 -65 112 -79 Q110 -65 101 -64 Q91 -64 83 -69Z"),
  tusk: path("M79 -78 Q97 -69 108 -73 Q115 -75 119 -82 Q119 -73 111 -67 Q101 -61 77 -70Z")
};

const LEOPARD_ART = {
  body: path("M-67 -43 Q-65 -59 -49 -63 Q-34 -66 -11 -61 Q5 -58 30 -65 Q47 -70 54 -55 Q57 -43 40 -34 Q22 -29 8 -30 Q-16 -32 -35 -32 Q-57 -29 -67 -43Z"),
  spine: path("M-65 -46 Q-60 -61 -48 -63 Q-31 -65 -12 -61 Q10 -58 30 -65 Q44 -69 51 -59 L44 -54 Q33 -60 22 -55 Q3 -51 -13 -55 Q-38 -57 -50 -53Z"),
  belly: path("M-56 -42 Q-46 -37 -24 -38 Q-6 -35 8 -36 Q27 -36 47 -45 Q49 -37 39 -33 Q21 -28 8 -30 Q-15 -31 -35 -32 Q-53 -30 -56 -42Z"),
  face: path("M36 -56 Q40 -71 53 -73 Q65 -72 68 -65 L77 -61 Q82 -57 76 -52 L67 -49 Q62 -43 52 -44 Q39 -44 36 -50Z"),
  muzzle: path("M62 -60 Q71 -61 77 -59 Q81 -56 76 -52 L67 -49 Q63 -44 57 -47 L56 -51Z"),
  faceMarks: path("M71 -58 Q64 -56 63 -53 M76 -56 Q75 -52 71 -52 M56 -66 L62 -65 M54 -61 L51 -59 M55 -53 L52 -51 M47 -65 L45 -62"),
  nose: path("M75 -61 Q79 -62 81 -59 L78 -55 L74 -58Z")
};

const CAT_SPOTS = [
  [-54,-48,3.1], [-49,-57,2.6], [-44,-40,2.6], [-43,-51,3.4], [-35,-58,2.6], [-34,-44,3.5], [-25,-52,3],
  [-24,-39,2.7], [-15,-56,2.5], [-14,-46,3.4], [-6,-39,3], [-3,-55,2.7], [4,-47,3.6], [11,-56,2.6],
  [15,-39,3.3], [23,-49,3.5], [25,-59,2.8], [32,-40,3], [37,-59,2.9], [37,-50,2.6], [47,-54,2.4]
];

function leg(ctx, rootX, rootY, phase, stride, rise, thigh, ankle, bend, color) {
  const footX = rootX + Math.sin(phase) * stride;
  const footY = -Math.max(0, Math.cos(phase)) * rise;
  const kneeX = lerp(rootX, footX, 0.52) + bend;
  const kneeY = lerp(rootY, footY, 0.55);
  ctx.beginPath();
  ctx.moveTo(rootX - thigh, rootY);
  ctx.quadraticCurveTo(kneeX - thigh, kneeY - 6, kneeX - ankle, kneeY);
  ctx.lineTo(footX - ankle, footY - 5);
  ctx.quadraticCurveTo(footX - ankle, footY, footX - ankle + 3, footY);
  ctx.lineTo(footX + ankle + 4, footY);
  ctx.quadraticCurveTo(footX + ankle + 8, footY - 2, footX + ankle + 3, footY - 6);
  ctx.lineTo(footX + ankle - 1, footY - 9);
  ctx.quadraticCurveTo(kneeX + ankle, kneeY, kneeX + thigh * 0.63, kneeY - 7);
  ctx.quadraticCurveTo(rootX + thigh, rootY + 1, rootX + thigh, rootY);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  return footX;
}

class Animal {
  constructor(kind, name, x, lane, size, speed, span, height) {
    this.kind = kind;
    this.name = name;
    this.x = x;
    this.y = this.lane = lane;
    this.size = size;
    this.baseSpeed = speed;
    this.speed = speed * 0.82;
    this.span = span;
    this.height = height;
    this.phase = x * 0.037;
    this.routePhase = x * 0.011;
    this.strength = 0.8;
    this.elevation = 0;
    this.tilt = 0;
    this.state = "";
    this.leader = null;
    this.left = 0;
    this.right = 0;
  }

  cruise(climate) {
    return this.baseSpeed * lerp(0.84, 1.19, climate.wetness) * climate.motion;
  }

  follow(pace, climate, closeSpacing, wideSpacing) {
    if (!this.leader) return pace;
    const spacing = lerp(closeSpacing, wideSpacing, climate.wetness) * climate.spacing;
    const offset = wrap(this.leader.x - spacing - this.x + FIELD_W * 0.5, FIELD_W) - FIELD_W * 0.5;
    return pace * clamp(1 + offset * 0.0055, 0.42, 1.43);
  }

  update(dt, climate) {
    const wanted = this.behave(dt, climate);
    this.speed = approach(this.speed, wanted, 4.4, dt);
    if (this.state !== "Climbing") this.x += this.speed * dt;
    if (this.x >= FIELD_W) {
      this.x -= FIELD_W;
      this.onWrap(climate);
    }
    this.phase = wrap(this.phase + this.speed * dt * TAU / this.strideLength, TAU);
    this.strength = approach(this.strength, clamp(wanted / this.baseSpeed, 0, 1.35), 4.8, dt);
    this.y = this.routeY();
  }

  routeY() {
    return this.lane + Math.sin(this.x / FIELD_W * TAU + this.routePhase) * 5.5;
  }

  onWrap() {}

  measure() {
    // Art bounds include the full tail, walking stride, raised trunk, and climbing rotation.
    const rotatedMargin = Math.abs(Math.sin(this.tilt)) * this.height;
    this.left = this.x - (this.span[0] + rotatedMargin) * this.size;
    this.right = this.x + (this.span[1] + rotatedMargin) * this.size;
  }

  drawCopies(ctx, time, aspect) {
    this.draw(ctx, time, aspect, 0);
    if (this.left < 0) this.draw(ctx, time, aspect, FIELD_W);
    if (this.right > FIELD_W) this.draw(ctx, time, aspect, -FIELD_W);
  }

  draw(ctx, time, aspect, offset) {
    const shadow = 1 - clamp(this.elevation / 138, 0, 0.8);
    ctx.save();
    ctx.globalAlpha = shadow;
    ellipse(ctx, this.x + offset - 4, this.y + 2, this.span[1] * this.size * 0.82, 7 * this.size * aspect, "#49341d30");
    ellipse(ctx, this.x + offset - 2, this.y + 1, this.span[1] * this.size * 0.56, 3.2 * this.size * aspect, "#49341d27");
    ctx.globalAlpha = 1;
    ctx.translate(this.x + offset, this.y - this.elevation);
    ctx.scale(this.size, this.size * aspect);
    ctx.rotate(this.tilt);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    this.paint(ctx, time);
    ctx.restore();
  }
}

class Lion extends Animal {
  constructor(name, x, lane, male) {
    super("lion", name, x, lane, male ? 1.02 : 0.91, male ? 27 : 28, [118, 98], 104);
    this.male = male;
    this.state = "Patrolling";
    this.timer = male ? 5.8 : 6.9;
    this.crouch = 0;
    this.strideLength = 51;
  }

  behave(dt, climate) {
    this.timer -= dt;
    if (this.timer <= 0) {
      const patrol = this.state === "Resting";
      this.state = patrol ? "Patrolling" : "Resting";
      this.timer = patrol
        ? random(8, 15) * lerp(0.88, 1.35, climate.wetness) * climate.activity
        : random(2.3, 4.4) * lerp(1.15, 0.65, climate.wetness) / climate.activity;
    }
    this.crouch = approach(this.crouch, Number(this.state === "Resting"), 3.5, dt);
    const pace = this.follow(this.cruise(climate), climate, 132, 192);
    return this.state === "Resting" ? 0 : pace;
  }

  paint(ctx, time) {
    const step = this.strength * 13.2;
    const lift = this.strength * 7;
    const drop = this.crouch * 19 + Math.sin(this.phase * 2) * this.strength * 1.1;
    const fur = this.male ? "#be884b" : "#c99453";
    const shade = this.male ? "#946034" : "#a26d3d";
    leg(ctx, -44, -43 + drop, this.phase + Math.PI, step, lift, 9, 3.6, -5, shade);
    leg(ctx, 38, -46 + drop, this.phase, step, lift, 8, 3.8, 3, shade);

    ctx.save();
    ctx.translate(0, drop);
    const tail = Math.sin(time * 2.3 + this.routePhase) * 8 - this.crouch * 8;
    ctx.beginPath();
    ctx.moveTo(-58, -53);
    ctx.bezierCurveTo(-77, -47, -74, -29, -92, -33 + tail);
    ctx.quadraticCurveTo(-103, -37 + tail, -104, -45 + tail);
    ctx.strokeStyle = shade;
    ctx.lineWidth = 4.2;
    ctx.stroke();
    ellipse(ctx, -105, -46 + tail, 4.8, 7.5, "#67432e", -0.53);

    fill(ctx, LION_ART.body, fur);
    fill(ctx, LION_ART.light, "#edb96e88");
    fill(ctx, LION_ART.belly, "#ebbb7c");
    stroke(ctx, LION_ART.muscle, "#905c343e", 1.5);
    ctx.restore();

    leg(ctx, -45, -42 + drop, this.phase, step, lift, 9.2, 3.7, -5, fur);
    leg(ctx, 36, -43 + drop, this.phase + Math.PI, step, lift, 9.2, 3.6, 3, fur);
    ctx.translate(0, drop + this.crouch * 5);
    if (this.male) {
      fill(ctx, LION_ART.mane, "#684334");
      fill(ctx, LION_ART.maneLight, "#8a5b3a");
      fill(ctx, LION_ART.maneDeep, "#51352d");
      stroke(ctx, LION_ART.maneLines, "#b18356a3", 1.4);
      ellipse(ctx, 49, -76, 6.2, 6.7, "#a47147", -0.35);
      ellipse(ctx, 49, -77, 3.4, 4.2, "#6a4631", -0.35);
      fill(ctx, LION_ART.face, "#c99156");
      fill(ctx, LION_ART.muzzle, "#e5b987");
      fill(ctx, LION_ART.nose, "#50362c");
    } else {
      ellipse(ctx, 47, -75, 6.2, 7.5, "#b7834c", -0.58);
      ellipse(ctx, 47, -76, 3.5, 4.5, "#805239", -0.58);
      fill(ctx, LION_ART.neck, "#d09955");
      fill(ctx, LION_ART.femaleMuzzle, "#efd098");
      ctx.translate(-3, 0);
      fill(ctx, LION_ART.nose, "#644831");
    }
    stroke(ctx, LION_ART.brow, "#704929", 1.3);
    ellipse(ctx, 65, -66, 1.7, this.crouch > 0.8 ? 0.55 : 1.3, "#382b21");
    ellipse(ctx, 74, -57, 0.9, 0.8, "#82593a");
    ellipse(ctx, 70, -57.5, 0.9, 0.8, "#82593a");
    ellipse(ctx, 71, -55.2, 0.9, 0.8, "#82593a");
  }
}

class Elephant extends Animal {
  constructor(name, x, lane, calf) {
    super("elephant", name, x, lane, calf ? 0.66 : 1.05, calf ? 21 : 20, [116, 141], 146);
    this.calf = calf;
    this.state = "Walking";
    this.timer = calf ? 7 : 10;
    this.visitedWater = false;
    this.firstDrink = !calf;
    this.trunk = 0;
    this.strideLength = 60;
  }

  onWrap() {
    this.visitedWater = false;
  }

  behave(dt, climate) {
    this.timer -= dt;
    if (this.state === "Walking") {
      if (!this.visitedWater && this.x >= 389 && this.x < 451) {
        this.visitedWater = true;
        if (this.firstDrink || Math.random() < lerp(0.95, 0.78, climate.wetness)) {
          this.state = "Drinking";
          this.timer = random(2.6, 4.0) * lerp(1.12, 0.78, climate.wetness) / climate.activity;
        }
        this.firstDrink = false;
      }
      if (this.state === "Walking" && this.timer <= 0) {
        this.state = "Trunk raised";
        this.timer = random(1.0, 2.2);
      }
    } else if (this.timer <= 0) {
      if (this.state === "Drinking") {
        this.state = "Trunk raised";
        this.timer = random(0.9, 1.6);
      } else {
        this.state = "Walking";
        this.timer = random(8, 15) / climate.activity;
      }
    }
    const target = this.state === "Drinking" ? -1 : Number(this.state === "Trunk raised");
    this.trunk = approach(this.trunk, target, 3.8, dt);
    const pace = this.follow(this.cruise(climate), climate, 128, 173);
    return pace * (this.state === "Drinking" ? 0.06 : this.state === "Trunk raised" ? 0.55 : 1);
  }

  paint(ctx, time) {
    const step = this.strength * 13;
    const lift = this.strength * 5.8;
    const hide = this.calf ? "#909184" : "#85877f";
    const shade = this.calf ? "#6e756d" : "#646c66";
    const tail = Math.sin(time * 1.65 + this.phase) * 7;
    ctx.beginPath();
    ctx.moveTo(-72, -94);
    ctx.quadraticCurveTo(-90, -82, -85 + tail, -53);
    ctx.strokeStyle = "#5f645a";
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ellipse(ctx, -85 + tail, -50, 3, 6.2, "#565d55", -0.27);

    leg(ctx, -51, -65, this.phase + Math.PI, step, lift, 10, 5.6, -2, shade);
    leg(ctx, 37, -63, this.phase, step, lift, 11, 6.3, 2, shade);
    fill(ctx, ELEPHANT_ART.body, hide);
    fill(ctx, ELEPHANT_ART.light, "#afa993");
    fill(ctx, ELEPHANT_ART.belly, "#6b746a");
    const hind = leg(ctx, -53, -61, this.phase, step, lift, 12.1, 6.9, -2.1, hide);
    const front = leg(ctx, 43, -62, this.phase + Math.PI, step, lift, 11.5, 6.2, 1, hide);
    ellipse(ctx, hind + 3, -Math.max(0, Math.cos(this.phase)) * lift - 2.1, 5.2, 1.5, "#c0b49d");
    ellipse(ctx, front + 3, -Math.max(0, Math.cos(this.phase + Math.PI)) * lift - 2.1, 5.2, 1.5, "#c0b49d");
    stroke(ctx, ELEPHANT_ART.wrinkles, "#606860aa", 1.25);
    fill(ctx, ELEPHANT_ART.farEar, "#6b7268");

    const raised = Math.max(0, this.trunk);
    const lowered = Math.max(0, -this.trunk);
    const tipX = 105 + Math.sin(this.phase + 1.4) * 6 * this.strength + raised * 20 + lowered * 14;
    const tipY = -24 + lowered * 27 - raised * 86;
    const middleX = 89 + raised * 18;
    const middleY = -33 - raised * 8 + lowered * 11;
    ctx.beginPath();
    ctx.moveTo(72, -90);
    ctx.bezierCurveTo(104, -94, middleX + 10, middleY - 2, middleX + 10, middleY);
    ctx.quadraticCurveTo(tipX - 5, tipY + 10 + raised * 17, tipX, tipY);
    ctx.quadraticCurveTo(tipX + 4, tipY - 4, tipX + 5, tipY + 1);
    ctx.quadraticCurveTo(tipX + 2, tipY + 20 + raised * 18, middleX + 2, middleY + 5);
    ctx.quadraticCurveTo(middleX - 5, middleY - 7, 75, -68);
    ctx.closePath();
    ctx.fillStyle = "#777e74";
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(87, -76);
    ctx.quadraticCurveTo(middleX + 6, middleY, tipX + 0.6, tipY + 5);
    ctx.strokeStyle = "#aaa491a8";
    ctx.lineWidth = 1.7;
    ctx.stroke();

    if (!this.calf) fill(ctx, ELEPHANT_ART.farTusk, "#e3d8b9");
    fill(ctx, ELEPHANT_ART.head, hide);
    fill(ctx, ELEPHANT_ART.headLight, "#a7a38e");
    if (!this.calf) fill(ctx, ELEPHANT_ART.tusk, "#f4e8ce");
    fill(ctx, ELEPHANT_ART.ear, "#747d73");
    fill(ctx, ELEPHANT_ART.earLight, "#999889");
    stroke(ctx, ELEPHANT_ART.earFold, "#c0b59b80", 1.3);
    stroke(ctx, ELEPHANT_ART.wrinkles, "#535b53a8", 1.15);
    ellipse(ctx, 83, -93, 1.9, 1.65, "#333b35");
    ellipse(ctx, 83.55, -93.5, 0.58, 0.51, "#f2dec1");
  }
}

class Leopard extends Animal {
  constructor(name, x, lane, size, tree, climbsFirst) {
    super("leopard", name, x, lane, size, 51, [131, 102], 92);
    this.tree = tree;
    this.visitTree = climbsFirst;
    this.treeRoute = climbsFirst;
    this.state = "Stalking";
    this.timer = climbsFirst ? 3.9 : 2.7;
    this.climbTime = 0;
    this.climbLength = 2.9;
    this.strideLength = 60;
  }

  onWrap(climate) {
    this.visitTree = Math.random() < lerp(0.63, 0.89, climate.wetness) * climate.climbing;
    this.treeRoute = this.visitTree;
  }

  routeY() {
    const closeness = this.treeRoute ? clamp(1 - Math.abs(this.x - this.tree.x) / 132, 0, 1) : 0;
    return lerp(super.routeY(), this.tree.y + 1, ease(closeness));
  }

  behave(dt, climate) {
    if (this.state === "Climbing") {
      const ratio = (this.climbTime += dt) / this.climbLength;
      const rise = ease(clamp(ratio / 0.39, 0, 1));
      const fall = ease(clamp((ratio - 0.52) / 0.48, 0, 1));
      this.elevation = (rise - fall) * 96 * this.tree.size;
      const lean = lerp(-0.72, 0.08, ease(clamp((ratio - 0.40) / 0.36, 0, 1)));
      this.tilt = Math.sin(Math.min(1, ratio) * Math.PI) * lean;
      if (ratio >= 1) {
        this.elevation = this.tilt = 0;
        this.state = "Stalking";
        this.timer = random(1.8, 3.6);
      }
      return 0;
    }
    if (this.visitTree && this.x >= this.tree.x - 9 && this.x < this.tree.x + 16) {
      this.visitTree = false;
      this.state = "Climbing";
      this.climbTime = 0;
      this.climbLength = lerp(3.4, 2.6, climate.wetness);
      return 0;
    }

    this.timer -= dt;
    if (this.timer <= 0) {
      const running = this.state === "Stalking";
      this.state = running ? "Running" : "Stalking";
      this.timer = running
        ? random(2.3, 4.4) * climate.activity
        : random(2.8, 5.3) / climate.activity;
    }
    return this.cruise(climate) * (this.state === "Running" ? 1.53 : 0.82);
  }

  paint(ctx, time) {
    const climbing = this.state === "Climbing";
    const cycle = climbing ? time * 11 : this.phase;
    const step = climbing ? 11 : this.strength * 19;
    const lift = climbing ? 8 : this.strength * 11;
    const drop = this.state === "Stalking" ? 4 : 0;
    const bob = drop + Math.sin(cycle * 2) * Math.max(this.strength, 0.3) * 1.45;
    leg(ctx, -51, -45 + bob, cycle + 2.5, step, lift, 7.5, 2.8, -5.2, "#9b6338");
    leg(ctx, 32, -45 + bob, cycle + 5.9, step, lift, 6.8, 2.8, 3.0, "#9b6338");
    ctx.save();
    ctx.translate(0, bob);
    const tail = Math.sin(time * 3.25 + this.routePhase) * 10;
    ctx.beginPath();
    ctx.moveTo(-63, -49);
    ctx.bezierCurveTo(-85, -45, -96, -31 + tail, -113, -39 + tail);
    ctx.quadraticCurveTo(-128, -46 + tail, -119, -57 + tail);
    ctx.strokeStyle = "#b78043";
    ctx.lineWidth = 5.2;
    ctx.stroke();
    ctx.strokeStyle = "#5a3c2b";
    ctx.lineWidth = 5.0;
    ctx.setLineDash([3.7, 7.6]);
    ctx.lineDashOffset = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    ellipse(ctx, -119, -56 + tail, 3.4, 4.2, "#51372a", 0.57);
    fill(ctx, LEOPARD_ART.body, "#d7a155");
    fill(ctx, LEOPARD_ART.spine, "#e8b66a");
    fill(ctx, LEOPARD_ART.belly, "#edcc90");
    for (let i = 0; i < CAT_SPOTS.length; i++) {
      const [x, y, spot] = CAT_SPOTS[i];
      ctx.beginPath();
      ctx.ellipse(x, y, spot, spot * 0.75, i * 1.3, 0.35, TAU - 0.37);
      ctx.strokeStyle = "#53382a";
      ctx.lineWidth = 1.65;
      ctx.stroke();
      if (i % 3 !== 0) ellipse(ctx, x - 0.55, y + 0.4, spot * 0.36, spot * 0.32, "#a46b3d");
    }
    ctx.restore();

    leg(ctx, -46, -40 + bob, cycle, step, lift, 7.4, 2.8, -4.5, "#ce954b");
    leg(ctx, 34, -42 + bob, cycle + 3.2, step, lift, 6.9, 3.1, 3.3, "#d6a45c");
    ellipse(ctx, -47, -37 + bob, 1.8, 1.25, "#65432c");
    ellipse(ctx, -42, -39 + bob, 1.8, 1.35, "#65432c");
    ellipse(ctx, 33, -37 + bob, 1.55, 1.25, "#65432c");
    ellipse(ctx, 38, -39 + bob, 1.7, 1.2, "#65432c");
    ctx.translate(0, bob);
    ellipse(ctx, 49, -72, 5.4, 6.7, "#775337", -0.39);
    ellipse(ctx, 49.5, -72.5, 2.6, 3.2, "#e1bf82", -0.39);
    fill(ctx, LEOPARD_ART.face, "#daa75c");
    fill(ctx, LEOPARD_ART.muzzle, "#f4ddb0");
    fill(ctx, LEOPARD_ART.nose, "#5b3c2f");
    stroke(ctx, LEOPARD_ART.faceMarks, "#67472d", 1.4);
    ellipse(ctx, 62, -64, 1.6, 1.1, "#30291e");
  }
}

class Wildlife {
  constructor() {
    const bull = new Elephant("Adult", 433, 445, false);
    const calf = new Elephant("Calf", 292, 463, true);
    const male = new Lion("Male", 920, 480, true);
    const female = new Lion("Female", 771, 489, false);
    calf.leader = bull;
    female.leader = male;
    this.animals = [
      bull, calf, male, female,
      new Leopard("Leopard A", 1162, 446, 0.92, ACACIAS[11], true),
      new Leopard("Leopard B", 115, 536, 0.96, ACACIAS[10], false)
    ];
    this.layers = this.animals.slice();
    this.left = new Float32Array(this.animals.length * 2);
    this.right = new Float32Array(this.animals.length * 2);
    this.count = 0;
  }

  step(dt, climate) {
    for (const animal of this.animals) animal.update(dt, climate);
    this.measure();
  }

  measure() {
    this.count = 0;
    for (const animal of this.animals) {
      animal.measure();
      this.addInterval(animal.left, animal.right);
      if (animal.left < 0) this.addInterval(animal.left + FIELD_W, animal.right + FIELD_W);
      if (animal.right > FIELD_W) this.addInterval(animal.left - FIELD_W, animal.right - FIELD_W);
    }
  }

  addInterval(left, right) {
    this.left[this.count] = left;
    this.right[this.count] = right;
    this.count++;
  }

  paint(ctx, time, aspect) {
    this.layers.sort((a, b) => a.y - b.y);
    for (const animal of this.layers) animal.drawCopies(ctx, time, aspect);
  }
}

const DUST = 0;
const RAIN = 1;
const SNOW = 2;
const DEBRIS = 3;
const SPLASH = 4;

const WEATHER = {
  sunny: {
    label: "Sunny", sun: 1, overcast: 0, wind: 0.22, veil: 0, tint: "#948977",
    colors: ["#ebb78e", "#f1c88f", "#f7dfa9", "#f7d9aa", "#c2c59f", "#d5d5a4", "#e8dfac", "#e6dfb4"],
    motion: 1, spacing: 1, activity: 1, climbing: 1, groundWater: 0, frost: 0, rates: [17, 0, 0, 0]
  },
  rain: {
    label: "Rain", sun: 0.1, overcast: 0.68, wind: 0.8, veil: 0.17, tint: "#566e75",
    colors: ["#839a9e", "#a4b7b3", "#c7cbb3", "#8fa2a1", "#738e93", "#9aaea8", "#c0c7ac", "#819b98"],
    motion: 0.94, spacing: 0.94, activity: 1.17, climbing: 0.81, groundWater: 0.65, frost: 0, rates: [0, 284, 0, 0]
  },
  "heavy-rain": {
    label: "Heavy Rain", sun: 0, overcast: 0.96, wind: 1.55, veil: 0.36, tint: "#384d5c",
    colors: ["#4e6974", "#77939a", "#a7b4ac", "#556e76", "#456373", "#6c898f", "#9cab9e", "#4c6670"],
    motion: 0.78, spacing: 0.80, activity: 0.79, climbing: 0.46, groundWater: 1, frost: 0, rates: [0, 745, 0, 0]
  },
  snow: {
    label: "Snow", sun: 0.33, overcast: 0.54, wind: 0.39, veil: 0.30, tint: "#e1e5df",
    colors: ["#8ca8bf", "#becbd1", "#dedbd1", "#c6d1d2", "#8da5bf", "#b2c7d3", "#d2d9d9", "#b8ccd2"],
    motion: 0.74, spacing: 0.85, activity: 0.67, climbing: 0.58, groundWater: 0, frost: 1, rates: [0, 0, 110, 0]
  },
  thunderstorm: {
    label: "Thunderstorm", sun: 0, overcast: 1, wind: 1.79, veil: 0.44, tint: "#3c495b",
    colors: ["#3b4a61", "#657788", "#a0aaab", "#536276", "#374d60", "#5f7384", "#8d9f9f", "#485c6b"],
    motion: 1.12, spacing: 0.82, activity: 0.86, climbing: 0.31, groundWater: 0.89, frost: 0, rates: [0, 523, 0, 0]
  },
  tornado: {
    label: "Tornado", sun: 0.08, overcast: 0.76, wind: 2.57, veil: 0.28, tint: "#6d6451",
    colors: ["#7c7b69", "#a99b7c", "#d1b48b", "#aaa084", "#737e6b", "#a0a280", "#c0b991", "#9a9e81"],
    motion: 1.23, spacing: 0.73, activity: 1.14, climbing: 0.21, groundWater: 0, frost: 0, rates: [44, 0, 0, 206]
  }
};
const WEATHER_KEYS = Object.keys(WEATHER);
const SKY_FIELDS = ["top", "mid", "bottom", "cloud", "wetTop", "wetMid", "wetBottom", "wetCloud"];
const CLIMATE_FIELDS = ["sun", "overcast", "wind", "veil", "motion", "spacing", "activity", "climbing"];
for (const weather of Object.values(WEATHER)) {
  weather.sky = Object.fromEntries(SKY_FIELDS.map((key, i) => [key, rgb(weather.colors[i])]));
  weather.tint = rgb(weather.tint);
}

class ParticleSystem {
  constructor(capacity) {
    this.capacity = capacity;
    this.active = new Array(capacity).fill(null);
    this.free = Array.from({length: capacity}, () => ({
      kind: 0, x: 0, y: 0, dx: 0, dy: 0, size: 0,
      age: 0, life: 0, floor: 0, seed: 0, group: 0
    }));
    this.count = 0;
    this.freeCount = capacity;
  }

  acquire(kind) {
    if (this.freeCount === 0) return null;
    const particle = this.free[--this.freeCount];
    this.free[this.freeCount] = null;
    this.active[this.count++] = particle;
    particle.kind = kind;
    particle.age = 0;
    particle.group = Math.floor(Math.random() * 3);
    return particle;
  }

  release(index) {
    this.free[this.freeCount++] = this.active[index];
    this.active[index] = this.active[--this.count];
    this.active[this.count] = null;
  }

  clear() {
    while (this.count > 0) this.release(this.count - 1);
  }

  emit(kind, wind, seeded = false) {
    const p = this.acquire(kind);
    if (!p) return;
    p.seed = random(0, TAU);
    if (kind === RAIN) {
      p.x = random(-145, FIELD_W + 35);
      p.floor = random(329, FIELD_H + 20);
      p.y = seeded ? random(-35, p.floor) : random(-93, -16);
      p.dx = random(51, 116) + wind * 111;
      p.dy = random(480, 720) + wind * 77;
      p.size = random(10, 22) + wind * 8;
    } else if (kind === SNOW) {
      p.x = random(-65, FIELD_W + 48);
      p.y = seeded ? random(-30, FIELD_H) : random(-49, -5);
      p.dx = random(-10, 32);
      p.dy = random(47, 113);
      p.size = random(1.5, 4.0);
      p.floor = random(402, FIELD_H + 12);
    } else if (kind === DUST) {
      p.x = random(-10, FIELD_W + 10);
      p.y = random(366, FIELD_H);
      p.dx = random(8, 23) + wind * 36;
      p.dy = random(-9, -2);
      p.size = random(0.8, 2.4) + wind * 0.25;
      p.life = random(1.1, 3.8);
      if (seeded) p.age = random(0, p.life * 0.91);
    } else {
      p.dx = random(7.4, 16.2);
      p.dy = random(0.73, 1.23);
      p.size = random(0.85, 3.9);
      p.life = random(1.25, 2.9);
      if (seeded) p.age = random(0, p.life * 0.98);
    }
  }

  splash(x, y) {
    const p = this.acquire(SPLASH);
    if (!p) return;
    p.x = x;
    p.y = y;
    p.life = random(0.20, 0.54);
    p.size = random(2, 5);
  }

  step(dt, time, wind, funnel) {
    // Iterate backward so a swap-removal only moves an already updated object.
    for (let i = this.count - 1; i >= 0; i--) {
      const p = this.active[i];
      p.age += dt;
      switch (p.kind) {
        case RAIN:
          p.x += p.dx * dt;
          p.y += p.dy * dt;
          if (p.y >= p.floor || p.x > FIELD_W + 35) {
            const landed = p.y >= p.floor && p.x > 0 && p.x < FIELD_W;
            this.release(i);
            if (landed && Math.random() < 0.25) this.splash(p.x, p.floor);
          }
          break;
        case SNOW:
          p.x = wrap(p.x + (p.dx + Math.sin(p.seed + p.age * 2.15) * 25 + wind * 14) * dt + 34, FIELD_W + 68) - 34;
          p.y += p.dy * dt;
          if (p.y >= p.floor) this.release(i);
          break;
        case DUST:
          p.x = wrap(p.x + (p.dx + Math.sin(p.age * 2 + p.seed) * 11) * dt, FIELD_W);
          p.y += p.dy * dt;
          if (p.age >= p.life) this.release(i);
          break;
        case DEBRIS: {
          const height = p.age / p.life;
          if (height >= 1) {
            this.release(i);
            break;
          }
          const angle = p.seed + p.age * p.dx;
          const radius = funnel.radius(height) * p.dy;
          p.x = funnel.axis(height, time) + Math.cos(angle) * radius;
          p.y = funnel.y - height * funnel.height + Math.sin(angle) * radius * 0.16;
          break;
        }
        default:
          if (p.age >= p.life) this.release(i);
      }
    }
  }

  paint(ctx, rainStrength, alpha) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.globalAlpha = alpha;
    for (let layer = 0; layer < 2; layer++) {
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        const p = this.active[i];
        if (p.kind !== RAIN || Number(p.group > 0) !== layer) continue;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.dx / p.dy * p.size, p.y - p.size);
      }
      ctx.strokeStyle = layer ? "#e9f4e192" : "#dbe9e852";
      ctx.lineWidth = (layer ? 1.55 : 0.9) + rainStrength * 0.48;
      ctx.stroke();
    }
    ctx.beginPath();
    for (let i = 0; i < this.count; i++) {
      const p = this.active[i];
      if (p.kind !== SPLASH) continue;
      const radius = p.size * (0.35 + p.age / p.life);
      ctx.moveTo(p.x + radius, p.y);
      ctx.ellipse(p.x, p.y, radius, radius * 0.25, 0, 0, TAU);
    }
    ctx.strokeStyle = "#ecf5d886";
    ctx.lineWidth = 1.05;
    ctx.stroke();
    for (let kind = DUST; kind <= DEBRIS; kind++) {
      if (kind === RAIN) continue;
      ctx.beginPath();
      for (let i = 0; i < this.count; i++) {
        const p = this.active[i];
        if (p.kind !== kind) continue;
        const size = kind === SNOW ? p.size : p.size * Math.sin(Math.PI * p.age / p.life);
        ctx.moveTo(p.x + size, p.y);
        ctx.ellipse(p.x, p.y, size, size * (kind === DEBRIS ? 0.6 : 0.91), 0, 0, TAU);
      }
      ctx.fillStyle = kind === SNOW ? "#fffdf0e3" : kind === DEBRIS ? "#66523ebd" : "#f7dd9d80";
      ctx.fill();
    }
    ctx.restore();
  }
}

class Tornado {
  constructor() {
    this.reset();
    this.height = 287;
  }

  reset() {
    this.x = 663;
    this.y = 411;
    this.vx = this.vy = 0;
    this.visible = 0;
  }

  axis(height, time) {
    return this.x - 86 * height ** 1.7 + Math.sin(time * 1.9 + height * 5.4) * (5 + height * 12);
  }

  radius(height) {
    return 10 + 120 * height ** 1.32;
  }

  step(dt, animals) {
    this.visible = approach(this.visible, 1, 3.2, dt);
    let target = animals[0];
    let best = Infinity;
    for (const animal of animals) {
      const distance = (animal.x - this.x) ** 2 + (animal.y - this.y) ** 2;
      if (distance < best) {
        best = distance;
        target = animal;
      }
    }
    // Steer toward the closest animal in the visible field, cap speed below a
    // herd's walking pace, and ease to a stop at a small stand-off distance.
    const distance = Math.sqrt(best);
    const speed = clamp((distance - 31) * 0.21, 0, 10.5);
    const factor = speed / Math.max(1, distance);
    this.vx = approach(this.vx, (target.x - this.x) * factor, 2.8, dt);
    this.vy = approach(this.vy, (target.y - this.y) * factor, 2.8, dt);
    this.x = clamp(this.x + this.vx * dt, 40, FIELD_W - 40);
    this.y = clamp(this.y + this.vy * dt, 347, 543);
  }

  paint(ctx, time) {
    const top = this.y - this.height;
    const crown = this.axis(1, time);
    ctx.save();
    ctx.globalAlpha = this.visible;
    ellipse(ctx, this.x + 14, this.y + 4, 81, 14, "#895c3879");
    ellipse(ctx, this.x + 4, this.y + 1, 46, 8, "#d0a462a3");

    ctx.save();
    ctx.translate(crown, top - 1);
    ctx.scale(1.05, 0.81);
    fill(ctx, CLOUD, "#746854ab");
    fill(ctx, CLOUD_LIGHT, "#b8a48673");
    ctx.restore();
    const gradient = ctx.createLinearGradient(this.x - 150, top, this.x + 65, this.y);
    gradient.addColorStop(0, "#81705aa1");
    gradient.addColorStop(0.54, "#a39171bd");
    gradient.addColorStop(1, "#615542bd");
    ctx.beginPath();
    for (let i = 0; i <= 20; i++) {
      const h = i / 20;
      const x = this.axis(h, time) - this.radius(h);
      const y = this.y - h * this.height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = 20; i >= 0; i--) {
      const h = i / 20;
      ctx.lineTo(this.axis(h, time) + this.radius(h), this.y - h * this.height);
    }
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();

    ctx.lineCap = "round";
    for (let i = 0; i < 45; i++) {
      const h = wrap(i / 45 + time * 0.25, 1);
      const radius = this.radius(h);
      const angle = time * (7.1 + (i % 5)) + i * 2.6;
      ctx.beginPath();
      ctx.ellipse(this.axis(h, time), this.y - this.height * h, radius, 5 + radius * 0.15, 0.095, angle, angle + Math.PI * 1.35);
      ctx.globalAlpha = this.visible * (0.42 + 0.52 * Math.sin(Math.PI * h));
      ctx.strokeStyle = i % 3 ? "#d7ba898d" : "#5c5348a8";
      ctx.lineWidth = 1.0 + (i % 5) * 0.63;
      ctx.stroke();
    }
    ctx.restore();
  }
}

const BOLT_MARGIN = 20;

class Lightning {
  constructor(maxIntervals) {
    this.starts = new Float32Array(maxIntervals);
    this.ends = new Float32Array(maxIntervals);
    this.gapStarts = new Float32Array(maxIntervals + 1);
    this.gapEnds = new Float32Array(maxIntervals + 1);
    this.life = 0;
    this.delay = 0.91;
    this.shape = null;
    this.min = 0;
    this.max = 0;
  }

  reset() {
    this.life = 0;
    this.delay = 0.91;
    this.shape = null;
  }

  strike(wildlife) {
    // Project every drawn animal (including wrap copies) onto X and pad the
    // blocked intervals for the glow. A vertical corridor then protects every
    // altitude, even while a leopard climbs or an elephant raises its trunk.
    for (let i = 0; i < wildlife.count; i++) {
      const left = wildlife.left[i] - BOLT_MARGIN;
      let j = i;
      while (j > 0 && left < this.starts[j - 1]) {
        this.starts[j] = this.starts[j - 1];
        this.ends[j] = this.ends[j - 1];
        j--;
      }
      this.starts[j] = left;
      this.ends[j] = wildlife.right[i] + BOLT_MARGIN;
    }
    let gapCount = 0;
    let cursor = 26;
    for (let i = 0; i <= wildlife.count; i++) {
      const next = i === wildlife.count ? FIELD_W - 26 : Math.min(FIELD_W - 26, this.starts[i]);
      if (next - cursor >= 64) {
        this.gapStarts[gapCount] = cursor;
        this.gapEnds[gapCount++] = next;
      }
      if (i < wildlife.count) cursor = Math.max(cursor, this.ends[i]);
    }
    if (!gapCount) return false;

    const gap = Math.floor(Math.random() * gapCount);
    const left = this.gapStarts[gap];
    const right = this.gapEnds[gap];
    let x = random(left + 22, right - 22);
    const y = random(19, 70);
    const ground = random(311, 385);
    const bolt = new Path2D();
    this.min = this.max = x;
    bolt.moveTo(x, y);
    for (let i = 1; i <= 9; i++) {
      x = clamp(x + random(-42, 42), left, right);
      const level = lerp(y, ground, i / 9);
      bolt.lineTo(x, level);
      this.include(x);
      if (i === 3 || i === 6) {
        const fork = clamp(x + random(-49, 49), left, right);
        const forkTip = clamp(fork + random(-38, 38), left, right);
        bolt.lineTo(fork, level + 28);
        bolt.lineTo(forkTip, level + random(48, 66));
        bolt.moveTo(x, level);
        this.include(fork);
        this.include(forkTip);
      }
    }
    this.shape = bolt;
    this.life = 0.34;
    return true;
  }

  include(x) {
    this.min = Math.min(this.min, x);
    this.max = Math.max(this.max, x);
  }

  step(dt, wildlife) {
    this.life = Math.max(0, this.life - dt);
    this.delay -= dt;
    if (this.delay <= 0) this.delay = this.strike(wildlife) ? random(2.6, 5.4) : 0.32;
    if (this.life === 0) return;
    // Recheck a visible bolt against this frame's poses and seam copies.
    for (let i = 0; i < wildlife.count; i++) {
      if (this.min - BOLT_MARGIN <= wildlife.right[i] && this.max + BOLT_MARGIN >= wildlife.left[i]) {
        this.life = 0;
        break;
      }
    }
  }

  paint(ctx, reducedMotion) {
    if (this.life === 0) return;
    const flash = this.life / 0.34;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (!reducedMotion) {
      ctx.globalAlpha = flash * 0.16;
      ctx.fillStyle = "#f0f3ff";
      ctx.fillRect(0, 0, FIELD_W, FIELD_H);
    }
    ctx.globalAlpha = flash * 0.42;
    stroke(ctx, this.shape, "#d1d8ff", 15);
    ctx.globalAlpha = flash;
    stroke(ctx, this.shape, "#dde7ff", 5);
    stroke(ctx, this.shape, "#fffbe5", 1.85);
    ctx.restore();
  }
}

const PUDDLES = [
  {x: 619, y: 455, width: 38, height: 5.1},
  {x: 1053, y: 401, width: 46, height: 6.0},
  {x: 840, y: 522, width: 61, height: 8.8},
  {x: 1254, y: 508, width: 67, height: 8.4},
  {x: 256, y: 523, width: 51, height: 6.6}
];

class WeatherManager {
  constructor(maxIntervals) {
    this.name = "sunny";
    this.target = WEATHER.sunny;
    this.climate = {wetness: 0, sky: {}, tint: this.target.tint.slice()};
    for (const key of SKY_FIELDS) this.climate.sky[key] = this.target.sky[key].slice();
    for (const key of CLIMATE_FIELDS) this.climate[key] = this.target[key];
    this.pool = new ParticleSystem(1400);
    this.bolt = new Lightning(maxIntervals);
    this.funnel = new Tornado();
    this.pending = new Float32Array(4);
    this.density = 1;
    this.puddles = 0;
    this.frost = 0;
    this.particleOpacity = 1;
  }

  select(name) {
    if (name === this.name) return false;
    this.name = name;
    this.target = WEATHER[name];
    // Return both primary and secondary effects before seeding the next weather.
    this.pool.clear();
    this.pending.fill(0);
    this.bolt.reset();
    this.funnel.reset();
    this.particleOpacity = 0.28;
    for (let kind = DUST; kind <= DEBRIS; kind++) {
      const coverage = kind === SNOW ? 1.45 : 0.27;
      const count = Math.floor(this.target.rates[kind] * this.density * coverage);
      for (let i = 0; i < count; i++) this.pool.emit(kind, this.target.wind, true);
    }
    return true;
  }

  blend(dt, wetness) {
    const part = 1 - Math.exp(-2.35 * dt);
    const climate = this.climate;
    climate.wetness = wetness;
    for (const key of CLIMATE_FIELDS) climate[key] = lerp(climate[key], this.target[key], part);
    for (let i = 0; i < 3; i++) {
      climate.tint[i] = lerp(climate.tint[i], this.target.tint[i], part);
      for (const key of SKY_FIELDS) climate.sky[key][i] = lerp(climate.sky[key][i], this.target.sky[key][i], part);
    }
    this.puddles = approach(this.puddles, this.target.groundWater, this.target.groundWater ? 0.72 : 0.15, dt);
    this.frost = approach(this.frost, this.target.frost, this.target.frost ? 0.7 : 0.24, dt);
    this.particleOpacity = approach(this.particleOpacity, 1, 6.5, dt);
  }

  step(dt, time, wildlife) {
    if (this.name === "thunderstorm") this.bolt.step(dt, wildlife);
    if (this.name === "tornado") this.funnel.step(dt, wildlife.animals);
    for (let kind = DUST; kind <= DEBRIS; kind++) {
      this.pending[kind] += this.target.rates[kind] * this.density * dt;
      const count = Math.floor(this.pending[kind]);
      this.pending[kind] -= count;
      for (let i = 0; i < count; i++) this.pool.emit(kind, this.climate.wind);
    }
    this.pool.step(dt, time, this.climate.wind, this.funnel);
  }

  paintGround(ctx, time, wildlife) {
    if (this.frost > 0.02) {
      ctx.save();
      ctx.globalAlpha = this.frost * 0.39;
      for (const band of TERRAIN.midBands) fill(ctx, band, "#f1edda");
      ctx.restore();
    }
    if (this.puddles > 0.025) {
      ctx.save();
      ctx.globalAlpha = this.puddles;
      const swell = lerp(0.63, 1, this.puddles);
      for (const p of PUDDLES) {
        ellipse(ctx, p.x, p.y, p.width * swell + 4, p.height * swell + 1.3, "#6f7050a1", -0.045);
        ellipse(ctx, p.x, p.y, p.width * swell, p.height * swell, "#8fa39bb7", -0.045);
        ctx.beginPath();
        ctx.ellipse(p.x + Math.sin(time * 1.7 + p.x) * 3, p.y, p.width * swell * 0.77, p.height * 0.59, -0.045, 0.56, 2.36);
        ctx.strokeStyle = "#d9e4cd9e";
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.clip(TERRAIN.water);
    for (const animal of wildlife.animals) {
      if (animal.kind !== "elephant" || animal.trunk > -0.65) continue;
      const phase = wrap(time * 1.35, 1);
      const x = animal.x + animal.size * 119;
      const y = animal.y + 2;
      ctx.globalAlpha = (1 - phase) * 0.68;
      ctx.beginPath();
      ctx.ellipse(x, y, 3 + 32 * phase, 1.2 + 6 * phase, 0, 0, TAU);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = "#eee7ba";
      ctx.stroke();
    }
    ctx.restore();
  }

  paintVeil(ctx) {
    if (this.climate.veil < 0.005) return;
    const [r, g, b] = this.climate.tint;
    ctx.globalAlpha = this.climate.veil;
    ctx.fillStyle = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
    ctx.fillRect(0, 0, FIELD_W, FIELD_H);
    ctx.globalAlpha = 1;
  }
}

class Renderer {
  constructor(canvas, onResize) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", {alpha: false});
    this.landscape = new Landscape();
    this.onResize = onResize;
    this.aspect = 1;
    this.cloudTime = 0;
    this.parallax = 0;
    this.pointer = 0;
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.resize = this.resize.bind(this);
    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(this.resize);
      this.observer.observe(canvas);
    }
    window.addEventListener("resize", this.resize);
    canvas.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") return;
      const rect = canvas.getBoundingClientRect();
      this.pointer = 24 * ((event.clientX - rect.left) / rect.width - 0.5);
    }, {passive: true});
    canvas.addEventListener("pointerleave", () => { this.pointer = 0; });
    this.resize();
  }

  resize() {
    const cssWidth = this.canvas.clientWidth;
    const cssHeight = this.canvas.clientHeight;
    if (cssWidth < 2 || cssHeight < 2) return;
    const scale = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(2_500_000 / (cssWidth * cssHeight)));
    const width = Math.round(cssWidth * scale);
    const height = Math.round(cssHeight * scale);
    if (this.width === width && this.height === height) return;
    this.width = this.canvas.width = width;
    this.height = this.canvas.height = height;
    this.aspect = clamp((width / FIELD_W) / (height / FIELD_H), 0.70, 1.32);
    this.landscape.resize(width, height);
    this.onResize(clamp(cssWidth / 920, 0.48, 1));
  }

  paint(dt, time, weather, wildlife) {
    if (!this.width) return;
    const ctx = this.ctx;
    const climate = weather.climate;
    const reducedMotion = this.reducedMotion.matches;
    this.parallax = approach(this.parallax, reducedMotion ? 0 : this.pointer, 3.4, dt);
    this.cloudTime += dt * (1 + climate.wind * 0.40);
    ctx.setTransform(this.width / FIELD_W, 0, 0, this.height / FIELD_H, 0, 0);
    this.landscape.paintSky(ctx, time, this.cloudTime, climate, this.parallax, this.aspect);
    this.landscape.paintMeadow(ctx, this.cloudTime, climate);
    weather.paintGround(ctx, time, wildlife);
    if (weather.name === "tornado") weather.funnel.paint(ctx, time);
    wildlife.paint(ctx, time, this.aspect);
    this.landscape.paintForeground(ctx, time, climate, this.parallax);
    weather.paintVeil(ctx);
    weather.pool.paint(ctx, weather.target.groundWater, weather.particleOpacity);
    weather.bolt.paint(ctx, reducedMotion);
  }
}

const ICON_PATHS = {
  atlas: "M3 19.5 Q8 16.5 14.5 19 Q18 20 21 17.4 M5 11 A7.2 7.2 0 0 1 19.1 10 M12.5 17.5 Q12.2 14.4 13.8 11.4 M13.1 12 Q11.1 10.1 9 10.6 M13 12 Q14.9 10.6 17.4 10.7 M8 10.6 Q9 8.7 11.6 9.1 Q14.3 7.4 16 9 Q18 8.6 19.4 10.5Z",
  sun: "M12 2.2V4.7M12 19.3V21.8M2.2 12H4.7M19.3 12H21.8M5 5L6.8 6.8M17.2 17.2L19 19M19 5L17.2 6.8M6.8 17.2L5 19M16.7 12A4.7 4.7 0 1 1 7.3 12A4.7 4.7 0 1 1 16.7 12",
  rain: "M6.7 14.7H17.2A3.3 3.3 0 1 0 16.9 8.1A5 5 0 0 0 7.4 7.5A3.6 3.6 0 1 0 6.7 14.7ZM9 17.6L7.8 20M15.1 17.6L13.9 20",
  "heavy-rain": "M6.7 13.3H17.2A3.3 3.3 0 1 0 16.9 6.7A5 5 0 0 0 7.4 6.1A3.6 3.6 0 1 0 6.7 13.3ZM7.8 16.3L5.4 20M12.3 16.3L9.9 20M16.8 16.3L14.4 20M20.1 16.3L17.7 20",
  snow: "M12 2.4V21.6M3.7 7.2L20.3 16.8M20.3 7.2L3.7 16.8M8.8 4.6L12 7.1L15.2 4.6M8.8 19.4L12 16.9L15.2 19.4M3.9 11L7.6 9.4L7.1 5.5M16.9 18.5L16.4 14.6L20.1 13M3.9 13L7.6 14.6L7.1 18.5M16.9 5.5L16.4 9.4L20.1 11",
  storm: "M9.1 14.6H6.7A3.6 3.6 0 1 1 7.4 7.4A5 5 0 0 1 16.9 8A3.3 3.3 0 1 1 17.2 14.6H16M13.6 12.3L10.4 17.3H14L11.9 22",
  tornado: "M2.8 4.9Q11 7.3 21.2 4.4M5.1 9Q12 11 19.6 8.2M7.8 12.8Q12.2 14.4 17.4 12.2M10 16.6Q12.7 17.3 15.1 15.9M11.8 19.7L13.4 19.3",
  dry: "M3.2 17.5Q7 14.8 12 17.5T20.8 17.5M3.8 20.3H20.2M8.2 13.9A4 4 0 1 1 15.8 13.9M12 4.1V6M5.8 7.3L7.3 8.8M18.2 7.3L16.7 8.8",
  wet: "M5 19.5Q8.1 14.7 15.8 10.8M8.1 15.6C4.5 8 13.3 7.1 20 5C20.3 12.7 16.2 17.9 8.1 15.6ZM9.5 14.4L9.5 11.6",
  clock: "M20.3 12A8.3 8.3 0 1 1 3.7 12A8.3 8.3 0 1 1 20.3 12M12 7.2V12.2L15.1 14",
  view: "M8 3.8H3.8V8M16 3.8H20.2V8M20.2 16V20.2H16M8 20.2H3.8V16M14.6 12A2.6 2.6 0 1 1 9.4 12A2.6 2.6 0 1 1 14.6 12",
  keyboard: "M5 5.9H19Q21 5.9 21 8V16Q21 18.1 19 18.1H5Q3 18.1 3 16V8Q3 5.9 5 5.9ZM6.4 9.5H7.5M11.5 9.5H12.5M16.5 9.5H17.6M6.4 13.6H7.5M10.1 13.6H17.6",
  activity: "M2.7 12H7L10.1 5.5L13.5 18.5L16.6 12H21.3",
  lion: "M4.6 9.6L3.8 7.1L6.8 6.3L8 3.8L11.1 4.7L14.1 4L15.8 6.3L19.2 6.4L19.2 9.3L21 11.6L19.6 14.3L19 17.2L16.4 17.8L14.3 20.5L11.5 19.4L8.8 20L7.1 17.8L4.6 16.8L4.9 14L3.2 12.2ZM8 8.8Q9.7 7.7 12 8.6Q14.1 7.7 16 8.8L16 12.9L14.4 15.8Q12 17.9 9.6 15.8L8 12.9ZM10.4 12.8L12 14L13.6 12.8M12 14V15.6",
  elephant: "M15.2 18.3C14.5 20.5 10.4 20.6 10.5 17.9L10.5 14.6Q7.7 16.5 5.8 14.5Q3.4 12.3 5.7 8.3Q8.8 4.1 12.1 6.3Q15.6 4.5 18.7 8.5Q20.8 12.3 18.2 14.5Q16.5 16.1 14 14.4V17.4Q14 18.6 15.2 18.3ZM10 10.8H10.1M14.1 10.8H14.2",
  leopard: "M7.2 8.7Q4.4 8.1 5.2 5.7Q6.1 4.3 8.4 6.4Q11.9 4.7 15.7 6.4Q17.9 4.4 18.8 5.7Q19.6 8.1 16.9 8.7Q19.6 14.4 15.2 17.5Q12.1 20.2 9 17.5Q4.7 14.4 7.2 8.7ZM10.3 13.6L12 14.9L13.7 13.6M12 14.9V16M9.1 10.5H9.5M14.5 10.5H14.9M8.7 13.4H8.8M15.2 13.4H15.3M11.9 8.3H12"
};
for (const key of Object.keys(ICON_PATHS)) ICON_PATHS[key] = path(ICON_PATHS[key]);

function paintIcon(canvas) {
  const ctx = canvas.getContext("2d");
  ctx.setTransform(canvas.width / 24, 0, 0, canvas.height / 24, 0, 0);
  ctx.clearRect(0, 0, 24, 24);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const color = getComputedStyle(canvas).color;
  stroke(ctx, ICON_PATHS[canvas.dataset.icon], color, canvas.dataset.icon === "atlas" ? 1.16 : 1.55);
}

class Controls {
  constructor(app) {
    this.app = app;
    this.weather = Array.from(document.querySelectorAll("[data-weather]"));
    this.seasons = Array.from(document.querySelectorAll("[data-season]"));
    this.species = Array.from(document.querySelectorAll("[data-species]"));
    this.compact = document.querySelector("#compact-status");
    this.countdown = document.querySelector("#countdown");
    this.announcement = document.querySelector("#announcement");
    this.diagnostics = document.querySelector("#diagnostics");
    this.debugToggle = document.querySelector("#diagnostic-toggle");
    this.fps = document.querySelector("#fps");
    this.particles = document.querySelector("#particle-count");
    this.observation = document.querySelector("#observation");
    this.observationTitle = document.querySelector("#observation-title");
    this.observationList = document.querySelector("#observation-list");
    this.selectedSpecies = null;
    this.lastSeconds = null;

    for (const button of this.weather) button.addEventListener("click", () => app.chooseWeather(button.dataset.weather));
    for (const button of this.seasons) button.addEventListener("click", () => app.chooseSeason(button.dataset.season));
    for (const button of this.species) {
      const kind = button.dataset.species;
      button.querySelector("strong").textContent = app.wildlife.animals.filter((animal) => animal.kind === kind).length;
      button.addEventListener("click", () => this.observe(this.selectedSpecies === kind ? null : kind));
    }
    this.debugToggle.addEventListener("click", () => this.toggleDiagnostics());
    document.querySelector("#close-observation").addEventListener("click", () => this.closeObservation());
    window.addEventListener("keydown", (event) => this.keydown(event));
    for (const icon of document.querySelectorAll("[data-icon]")) paintIcon(icon);
  }

  keydown(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    const key = event.key.toLowerCase();
    if (/^[1-6]$/.test(key)) {
      this.app.chooseWeather(WEATHER_KEYS[Number(key) - 1]);
    } else if (key === "s") {
      this.app.chooseSeason(this.app.season.name === "dry" ? "wet" : "dry");
    } else if (key === "d") {
      this.toggleDiagnostics();
    } else if (key === "escape" && this.selectedSpecies) {
      this.closeObservation();
    }
  }

  updateSelections(message) {
    const weather = this.app.weather.name;
    const season = this.app.season.name;
    for (const group of [this.weather, this.seasons]) {
      for (const button of group) {
        const selected = String(button.dataset.weather === weather || button.dataset.season === season);
        if (selected === button.getAttribute("aria-pressed")) continue;
        button.setAttribute("aria-pressed", selected);
        paintIcon(button.querySelector("canvas"));
      }
    }
    this.compact.textContent = `${WEATHER[weather].label} · ${season === "dry" ? "Dry" : "Wet"} season`;
    if (message) this.announcement.textContent = message;
  }

  updateClock(now) {
    const seconds = this.app.season.secondsLeft(now);
    if (seconds === this.lastSeconds) return;
    this.lastSeconds = seconds;
    this.countdown.textContent = seconds === 60 ? "1:00" : `0:${String(seconds).padStart(2, "0")}`;
    this.countdown.dateTime = `PT${seconds}S`;
  }

  toggleDiagnostics() {
    this.diagnostics.hidden = !this.diagnostics.hidden;
    this.debugToggle.setAttribute("aria-pressed", String(!this.diagnostics.hidden));
  }

  observe(kind) {
    this.selectedSpecies = kind;
    this.observation.hidden = !kind;
    for (const button of this.species) button.setAttribute("aria-pressed", String(button.dataset.species === kind));
    if (!kind) return;
    const label = this.species.find((button) => button.dataset.species === kind).querySelector(".species-copy span");
    this.observationTitle.textContent = label.textContent;
    this.observed = this.app.wildlife.animals.filter((animal) => animal.kind === kind);
    this.observationList.replaceChildren(...this.observed.map(() => document.createElement("li")));
    this.updateObservation();
  }

  closeObservation() {
    if (!this.selectedSpecies) return;
    this.species.find((button) => button.dataset.species === this.selectedSpecies).focus();
    this.observe(null);
  }

  updateObservation() {
    if (!this.selectedSpecies) return;
    this.observed.forEach((animal, i) => {
      const line = `${animal.name} · ${animal.state}`;
      const item = this.observationList.children[i];
      if (item.textContent !== line) item.textContent = line;
    });
  }

  updateReadings(fps) {
    if (!this.diagnostics.hidden) {
      this.fps.textContent = fps;
      this.particles.textContent = this.app.weather.pool.count;
    }
    this.updateObservation();
  }
}

class Ecosystem {
  constructor(canvas) {
    const now = performance.now();
    this.season = new SeasonManager(now);
    this.wildlife = new Wildlife();
    this.weather = new WeatherManager(this.wildlife.left.length);
    this.renderer = new Renderer(canvas, (density) => { this.weather.density = density; });
    this.controls = new Controls(this);
    this.controls.updateSelections();
    this.previous = now;
    this.time = 0;
    this.frames = 0;
    this.sampleStart = now;
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  chooseWeather(name) {
    let message = WEATHER[name].label;
    if (name === "snow" && this.season.select("dry", performance.now())) {
      message += ". The habitat has moved to the dry season.";
    }
    if (this.weather.select(name)) this.controls.updateSelections(message);
  }

  chooseSeason(name) {
    if (this.season.select(name, performance.now())) this.seasonChanged();
  }

  seasonChanged() {
    const wet = this.season.name === "wet";
    const rain = wet && this.weather.name === "snow" && this.weather.select("rain");
    this.controls.updateSelections(wet ? (rain ? "Wet season. Snow has changed to rain." : "Wet season.") : "Dry season.");
  }

  frame(now) {
    // The wall clock still advances the season while a tab is hidden. Clamp
    // the frame delta so physics resumes without a large position jump.
    const dt = clamp((now - this.previous) / 1000, 0, 0.05);
    this.previous = now;
    this.time += dt;
    if (this.season.update(now, dt)) this.seasonChanged();
    this.weather.blend(dt, this.season.wetness);
    this.wildlife.step(dt, this.weather.climate);
    this.weather.step(dt, this.time, this.wildlife);
    this.renderer.paint(dt, this.time, this.weather, this.wildlife);
    this.controls.updateClock(now);
    this.frames++;
    if (now - this.sampleStart >= 300) {
      this.controls.updateReadings(Math.round(this.frames * 1000 / (now - this.sampleStart)));
      this.frames = 0;
      this.sampleStart = now;
    }
    requestAnimationFrame(this.frame);
  }
}

new Ecosystem(document.querySelector("#savannah"));
