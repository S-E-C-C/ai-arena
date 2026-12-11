/* Season blend, palette chase, and the parallax savannah backdrop. */
(function (S) {
  'use strict';

  var DRY = {
    skyTop: [78, 154, 214],
    skyMid: [142, 196, 232],
    skyHor: [255, 178, 112],
    hillFar: [206, 164, 124],
    hill: [168, 112, 72],
    grass: [196, 162, 74],
    grassMid: [168, 132, 58],
    grassNear: [118, 90, 42],
    soil: [214, 170, 104],
    sun: [255, 214, 120],
    cloud: [255, 248, 236],
    water: [78, 138, 146],
    bright: 1
  };

  var WET = {
    skyTop: [58, 118, 168],
    skyMid: [112, 164, 170],
    skyHor: [176, 204, 164],
    hillFar: [118, 150, 118],
    hill: [72, 108, 74],
    grass: [86, 150, 62],
    grassMid: [58, 118, 46],
    grassNear: [34, 82, 34],
    soil: [132, 122, 74],
    sun: [255, 236, 196],
    cloud: [232, 240, 236],
    water: [42, 112, 124],
    bright: 0.96
  };

  /* Weather palettes are mixed on top of the seasonal base. Weight is how hard they push. */
  var WX = {
    sunny: null,
    rain: {
      weight: 0.72,
      skyTop: [128, 140, 150], skyMid: [158, 166, 170], skyHor: [182, 186, 180],
      hillFar: [140, 144, 136], hill: [104, 108, 100],
      grass: [112, 128, 78], grassMid: [86, 108, 62], grassNear: [58, 78, 46],
      soil: [150, 142, 112], sun: [230, 220, 190], cloud: [206, 212, 214],
      water: [70, 110, 120], bright: 0.8
    },
    heavy: {
      weight: 0.86,
      skyTop: [72, 82, 94], skyMid: [98, 108, 116], skyHor: [128, 134, 136],
      hillFar: [96, 104, 100], hill: [62, 70, 66],
      grass: [64, 88, 58], grassMid: [48, 72, 46], grassNear: [32, 52, 34],
      soil: [96, 98, 84], sun: [180, 186, 190], cloud: [168, 176, 182],
      water: [48, 86, 98], bright: 0.62
    },
    snow: {
      weight: 0.8,
      skyTop: [186, 208, 224], skyMid: [214, 224, 232], skyHor: [228, 234, 238],
      hillFar: [186, 196, 204], hill: [150, 162, 172],
      grass: [198, 206, 208], grassMid: [176, 186, 190], grassNear: [150, 160, 166],
      soil: [206, 210, 214], sun: [244, 248, 252], cloud: [255, 255, 255],
      water: [150, 176, 186], bright: 1
    },
    thunder: {
      weight: 0.9,
      skyTop: [18, 22, 46], skyMid: [36, 40, 68], skyHor: [72, 64, 88],
      hillFar: [58, 56, 78], hill: [36, 34, 52],
      grass: [42, 52, 40], grassMid: [32, 44, 34], grassNear: [22, 32, 26],
      soil: [62, 58, 64], sun: [140, 150, 180], cloud: [62, 64, 84],
      water: [28, 48, 68], bright: 0.4
    },
    tornado: {
      weight: 0.74,
      skyTop: [112, 118, 90], skyMid: [156, 146, 108], skyHor: [188, 156, 104],
      hillFar: [150, 132, 96], hill: [112, 90, 64],
      grass: [138, 116, 62], grassMid: [112, 92, 50], grassNear: [82, 66, 40],
      soil: [168, 132, 84], sun: [210, 180, 120], cloud: [198, 186, 150],
      water: [90, 110, 100], bright: 0.72
    }
  };

  var COLOR_KEYS = [
    'skyTop', 'skyMid', 'skyHor', 'hillFar', 'hill',
    'grass', 'grassMid', 'grassNear', 'soil', 'sun', 'cloud', 'water'
  ];

  function makePal() {
    var p = { bright: 1 };
    for (var i = 0; i < COLOR_KEYS.length; i++) p[COLOR_KEYS[i]] = [0, 0, 0];
    return p;
  }

  function mix3(out, a, b, t) {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
  }

  function mixTo(out, toward, t) {
    out[0] += (toward[0] - out[0]) * t;
    out[1] += (toward[1] - out[1]) * t;
    out[2] += (toward[2] - out[2]) * t;
  }

  /**
   * Season transition
   * -----------------
   * `blend` eases toward 0 (dry) or 1 (wet) instead of snapping.
   * writeTarget bakes season + weather into a reused palette, then chase()
   * eases the painted palette toward it. Weather swaps and the 60s season
   * flip therefore crossfade; neither path resets wildlife.
   * Snow is a dry-season rarity: in the wet season its mix weight is cut
   * so the land only cools a little (flurries, not a blizzard).
   */
  function writeTarget(out, blend, weather, snowInWet) {
    var t = blend;
    for (var i = 0; i < COLOR_KEYS.length; i++) {
      var k = COLOR_KEYS[i];
      mix3(out[k], DRY[k], WET[k], t);
    }
    out.bright = DRY.bright + (WET.bright - DRY.bright) * t;
    var wx = WX[weather];
    if (!wx) return;
    var w = wx.weight;
    if (weather === 'snow') w = snowInWet ? 0.38 : 0.78;
    for (var j = 0; j < COLOR_KEYS.length; j++) {
      var key = COLOR_KEYS[j];
      mixTo(out[key], wx[key], w);
    }
    out.bright = out.bright + (wx.bright - out.bright) * w;
  }

  function chase(cur, tgt, k) {
    for (var i = 0; i < COLOR_KEYS.length; i++) {
      var key = COLOR_KEYS[i];
      var c = cur[key];
      var t = tgt[key];
      c[0] += (t[0] - c[0]) * k;
      c[1] += (t[1] - c[1]) * k;
      c[2] += (t[2] - c[2]) * k;
    }
    cur.bright += (tgt.bright - cur.bright) * k;
  }

  function rgb(c) {
    return 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
  }

  function rgba(c, a) {
    return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';
  }

  function SeasonManager() {
    this.season = 'dry';
    this.blend = 0;
    this.target = 0;
    this.elapsed = 0;
    this.period = 60;
  }

  SeasonManager.prototype.toggle = function () {
    this.season = this.season === 'dry' ? 'wet' : 'dry';
    this.target = this.season === 'wet' ? 1 : 0;
    this.elapsed = 0;
  };

  SeasonManager.prototype.update = function (dt) {
    this.elapsed += dt;
    if (this.elapsed >= this.period) {
      this.elapsed -= this.period;
      this.season = this.season === 'dry' ? 'wet' : 'dry';
      this.target = this.season === 'wet' ? 1 : 0;
    }
    var k = 1 - Math.exp(-dt * 1.35);
    this.blend += (this.target - this.blend) * k;
  };

  SeasonManager.prototype.remaining = function () {
    return Math.max(0, this.period - this.elapsed);
  };

  function Scene() {
    this.t = 0;
    this.scroll = 0;
    this.grass = [];
    this.grassW = -1;
    this.grassS = -1;
    this.clouds = [];
    this.birds = [];
    this.trees = [
      { kind: 'baobab', fx: 0.14, scale: 1.05, x: 0, y: 0, h: 0 },
      { kind: 'acacia', fx: 0.33, scale: 1.0, x: 0, y: 0, h: 0 },
      { kind: 'acacia', fx: 0.57, scale: 1.18, x: 0, y: 0, h: 0 },
      { kind: 'acacia', fx: 0.8, scale: 0.92, x: 0, y: 0, h: 0 }
    ];
    this.mounds = [
      { fx: 0.08, s: 0.8 },
      { fx: 0.7, s: 1.1 },
      { fx: 0.92, s: 0.7 }
    ];
    for (var i = 0; i < 6; i++) {
      this.clouds.push({
        x: Math.random(),
        y: 0.08 + Math.random() * 0.22,
        s: 0.7 + Math.random() * 1.1,
        sp: 0.008 + Math.random() * 0.018,
        p: Math.random() * 6.28
      });
    }
    for (var b = 0; b < 5; b++) {
      this.birds.push({
        x: Math.random(),
        y: 0.12 + Math.random() * 0.18,
        sp: 0.03 + Math.random() * 0.04,
        flap: Math.random() * 6.28,
        s: 0.6 + Math.random() * 0.7
      });
    }
  }

  Scene.prototype.layout = function (env) {
    var w = env.w;
    var g = env.groundY;
    var s = env.s;
    for (var i = 0; i < this.trees.length; i++) {
      var tree = this.trees[i];
      tree.x = tree.fx * w;
      tree.y = g;
      tree.h = (tree.kind === 'baobab' ? 78 : 86) * tree.scale * s;
    }
    if (Math.abs(w - this.grassW) < 2 && Math.abs(s - this.grassS) < 0.03 && this.grass.length) return;
    this.grassW = w;
    this.grassS = s;
    var n = Math.max(36, Math.min(220, (w / 4.5) | 0));
    this.grass.length = 0;
    for (var i = 0; i < n; i++) {
      this.grass.push({
        x: (i + 0.15) * (w / n) + ((i * 17) % 5) - 2,
        h: (8 + ((i * 13) % 16)) * s,
        phase: (i * 0.7) % 6.28,
        shade: i % 3,
        bend: (3 + (i % 4)) * s
      });
    }
  };

  Scene.prototype.nearestTree = function (x) {
    var best = null;
    var bd = 1e9;
    for (var i = 0; i < this.trees.length; i++) {
      var d = Math.abs(this.trees[i].x - x);
      if (d < bd) {
        bd = d;
        best = this.trees[i];
      }
    }
    return best;
  };

  function drawSun(ctx, env, pal, scene) {
    if (env.weather === 'thunder') return;
    var fade = env.weather === 'heavy' ? 0.18 : env.weather === 'rain' ? 0.4 : env.weather === 'tornado' ? 0.35 : env.weather === 'snow' ? 0.7 : 1;
    var x = env.w * (0.74 - env.seasonBlend * 0.08);
    var y = env.h * (0.16 + (1 - env.seasonBlend) * 0.06);
    var R = Math.min(env.w, env.h) * 0.09 * (0.85 + env.s * 0.2);
    if (env.weather === 'sunny') {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(scene.t * 0.15);
      ctx.strokeStyle = rgba(pal.sun, 0.18 * fade);
      ctx.lineWidth = 2;
      for (var i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 8);
        ctx.beginPath();
        ctx.moveTo(R * 1.3, 0);
        ctx.lineTo(R * 3.1, 0);
        ctx.stroke();
      }
      ctx.restore();
    }
    var g = ctx.createRadialGradient(x, y, R * 0.2, x, y, R * 3.2);
    g.addColorStop(0, rgba(pal.sun, 0.95 * fade));
    g.addColorStop(0.25, rgba(pal.sun, 0.35 * fade));
    g.addColorStop(1, rgba(pal.sun, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, R * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgb(pal.sun);
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function hillPath(ctx, w, base, amp, freq, phase, step) {
    ctx.beginPath();
    ctx.moveTo(0, base);
    for (var x = 0; x <= w; x += step) {
      var y = base - amp * (0.55 + 0.45 * Math.sin(x * freq + phase));
      y -= amp * 0.35 * Math.sin(x * freq * 0.37 + phase * 1.7);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, base + amp);
    ctx.lineTo(0, base + amp);
    ctx.closePath();
  }

  function drawAcacia(ctx, x, ground, h, pal, sway) {
    var s = h / 86;
    ctx.fillStyle = '#5c3a24';
    ctx.beginPath();
    ctx.moveTo(x - 3.2 * s, ground);
    ctx.quadraticCurveTo(x - 1 * s, ground - h * 0.45, x - 7 * s, ground - h * 0.72);
    ctx.lineTo(x + 5 * s, ground - h * 0.7);
    ctx.quadraticCurveTo(x + 2 * s, ground - h * 0.4, x + 3.5 * s, ground);
    ctx.fill();
    ctx.fillStyle = rgba(pal.grassNear, 0.95);
    ctx.beginPath();
    ctx.ellipse(x + sway, ground - h * 0.78, 46 * s, 12 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(pal.grass, 0.95);
    ctx.beginPath();
    ctx.ellipse(x - 8 * s + sway, ground - h * 0.9, 32 * s, 9 * s, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 16 * s + sway, ground - h * 0.86, 22 * s, 7 * s, 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBaobab(ctx, x, ground, h) {
    var s = h / 78;
    ctx.fillStyle = '#6a4632';
    ctx.beginPath();
    ctx.moveTo(x - 14 * s, ground);
    ctx.quadraticCurveTo(x - 18 * s, ground - h * 0.35, x - 8 * s, ground - h * 0.62);
    ctx.quadraticCurveTo(x, ground - h * 0.78, x + 8 * s, ground - h * 0.62);
    ctx.quadraticCurveTo(x + 18 * s, ground - h * 0.35, x + 14 * s, ground);
    ctx.fill();
    ctx.strokeStyle = '#8a6248';
    ctx.lineWidth = 2.2 * s;
    ctx.beginPath();
    ctx.moveTo(x - 4 * s, ground - h * 0.58);
    ctx.quadraticCurveTo(x - 26 * s, ground - h * 0.85, x - 34 * s, ground - h * 0.7);
    ctx.moveTo(x + 3 * s, ground - h * 0.6);
    ctx.quadraticCurveTo(x + 24 * s, ground - h * 0.9, x + 32 * s, ground - h * 0.68);
    ctx.moveTo(x, ground - h * 0.66);
    ctx.quadraticCurveTo(x + 2 * s, ground - h, x + 6 * s, ground - h * 0.98);
    ctx.stroke();
    ctx.fillStyle = '#6e8a44';
    ctx.beginPath();
    ctx.arc(x - 34 * s, ground - h * 0.7, 7 * s, 0, Math.PI * 2);
    ctx.arc(x + 32 * s, ground - h * 0.68, 8 * s, 0, Math.PI * 2);
    ctx.arc(x + 6 * s, ground - h * 0.98, 6 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  Scene.prototype.drawBackground = function (ctx, env, pal) {
    var w = env.w;
    var h = env.h;
    var gnd = env.groundY;
    var sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, rgb(pal.skyTop));
    sky.addColorStop(0.45, rgb(pal.skyMid));
    sky.addColorStop(0.72, rgb(pal.skyHor));
    sky.addColorStop(1, rgb(pal.grassNear));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    if (env.weather === 'thunder') {
      var starsA = 0.35 + 0.15 * Math.sin(this.t);
      ctx.fillStyle = 'rgba(255,255,255,' + starsA + ')';
      for (var i = 0; i < 28; i++) {
        var sx = ((i * 97) % 1000) / 1000 * w;
        var sy = ((i * 53) % 1000) / 1000 * gnd * 0.45;
        var tw = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(this.t * 3 + i));
        ctx.globalAlpha = tw;
        ctx.fillRect(sx, sy, 1.4, 1.4);
      }
      ctx.globalAlpha = 1;
    }

    drawSun(ctx, env, pal, this);

    var wind = env.wind || 0;
    for (var c = 0; c < this.clouds.length; c++) {
      var cl = this.clouds[c];
      cl.x += dtSafe(env) * cl.sp * (1 + wind * 0.02);
      if (cl.x > 1.25) cl.x = -0.3;
      var cx = cl.x * w;
      var cy = cl.y * gnd;
      var cs = cl.s * env.s * Math.min(w / 480, 1.6);
      ctx.fillStyle = rgba(pal.cloud, env.weather === 'thunder' ? 0.55 : 0.82);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 34 * cs, 14 * cs, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + 22 * cs, cy + 4 * cs, 24 * cs, 12 * cs, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - 20 * cs, cy + 6 * cs, 22 * cs, 11 * cs, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    hillPath(ctx, w, gnd * 0.72, 18 * env.s, 0.006, this.scroll * 0.15, 16);
    ctx.fillStyle = rgb(pal.hillFar);
    ctx.fill();
    hillPath(ctx, w, gnd * 0.8, 26 * env.s, 0.008, this.scroll * 0.35 + 1.2, 14);
    ctx.fillStyle = rgb(pal.hill);
    ctx.fill();

    /* Distant acacia silhouettes drift slower than the clouds. */
    ctx.save();
    var shift = (this.scroll * 6) % (w + 40);
    for (var d = 0; d < 9; d++) {
      var dx = ((d * w) / 8 - shift + w) % (w + 30) - 15;
      drawAcacia(ctx, dx, gnd * 0.8, 28 * env.s, pal, 0);
    }
    ctx.restore();

    var ground = ctx.createLinearGradient(0, gnd - 24 * env.s, 0, h);
    ground.addColorStop(0, rgb(pal.grass));
    ground.addColorStop(0.45, rgb(pal.grassMid));
    ground.addColorStop(1, rgb(pal.grassNear));
    ctx.fillStyle = ground;
    ctx.fillRect(0, gnd - 18 * env.s, w, h - gnd + 18 * env.s);

    ctx.fillStyle = rgba(pal.soil, 0.45);
    ctx.beginPath();
    ctx.ellipse(w * 0.5, gnd + 8 * env.s, w * 0.48, 16 * env.s, 0, 0, Math.PI * 2);
    ctx.fill();

    for (var m = 0; m < this.mounds.length; m++) {
      var md = this.mounds[m];
      var mx = md.fx * w;
      var ms = md.s * env.s;
      ctx.fillStyle = rgba(pal.soil, 0.85);
      ctx.beginPath();
      ctx.ellipse(mx, gnd - 2 * ms, 14 * ms, 8 * ms, 0, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = rgba(pal.hill, 0.7);
      ctx.beginPath();
      ctx.ellipse(mx, gnd - 6 * ms, 8 * ms, 6 * ms, 0, Math.PI, 0);
      ctx.fill();
    }

    this.drawWater(ctx, env, pal);

    ctx.fillStyle = 'rgba(40,28,16,0.55)';
    for (var b = 0; b < this.birds.length; b++) {
      var bird = this.birds[b];
      bird.x += dtSafe(env) * bird.sp * (1 + wind * 0.01);
      if (bird.x > 1.15) bird.x = -0.1;
      bird.flap += dtSafe(env) * 8;
      var bx = bird.x * w;
      var by = bird.y * gnd + Math.sin(this.t + b) * 3;
      var wing = Math.sin(bird.flap) * 4 * bird.s * env.s;
      ctx.beginPath();
      ctx.moveTo(bx - 6 * bird.s, by + wing);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + 6 * bird.s, by + wing);
      ctx.strokeStyle = 'rgba(50,36,22,0.7)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  };

  function dtSafe(env) {
    return env.dt || 0;
  }

  Scene.prototype.drawWater = function (ctx, env, pal) {
    var rainBoost = (env.weather === 'rain' || env.weather === 'heavy') ? 0.18 : 0;
    var full = 0.42 + env.seasonBlend * 0.5 + rainBoost;
    if (env.weather === 'snow') full *= 0.7;
    var s = env.s;
    var x = env.waterX;
    var y = env.groundY + 2 * s;
    var rx = 46 * s * full + 10 * s;
    var ry = 12 * s * full + 3 * s;
    ctx.fillStyle = rgba(pal.soil, 0.55);
    ctx.beginPath();
    ctx.ellipse(x, y + 2 * s, rx * 1.15, ry * 1.35, 0, 0, Math.PI * 2);
    ctx.fill();
    var wg = ctx.createLinearGradient(x, y - ry, x, y + ry);
    wg.addColorStop(0, rgba(pal.skyMid, 0.85));
    wg.addColorStop(1, rgb(pal.water));
    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(x, y - ry * 0.15, rx * 0.55, ry * 0.28, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.grassNear, 0.9);
    ctx.lineWidth = 1.4;
    for (var i = -2; i <= 2; i++) {
      var rx0 = x + i * rx * 0.38;
      var sway = Math.sin(this.t * 2 + i) * 2 * s;
      ctx.beginPath();
      ctx.moveTo(rx0, y + ry * 0.2);
      ctx.quadraticCurveTo(rx0 + sway, y - 8 * s, rx0 + sway * 1.4, y - (10 + (i & 1) * 6) * s);
      ctx.stroke();
    }
    env.waterRx = rx;
  };

  Scene.prototype.drawTrees = function (ctx, env, pal) {
    var sway = Math.sin(this.t * 0.8) * 2 * env.s * (env.wind ? 0.15 : 0.05);
    for (var i = 0; i < this.trees.length; i++) {
      var tree = this.trees[i];
      if (tree.kind === 'baobab') drawBaobab(ctx, tree.x, tree.y, tree.h);
      else drawAcacia(ctx, tree.x, tree.y, tree.h, pal, sway * (i + 1));
    }
  };

  Scene.prototype.drawForeGrass = function (ctx, env, pal) {
    var gnd = env.groundY;
    var wind = (env.wind || 0) * 0.05;
    /* Blades stay at the feet and below, so they don't stripe across the animals. */
    var shades = [pal.grass, pal.grassMid, pal.grassNear];
    for (var shade = 0; shade < 3; shade++) {
      ctx.beginPath();
      var any = false;
      for (var i = 0; i < this.grass.length; i++) {
        var b = this.grass[i];
        if (b.shade !== shade) continue;
        any = true;
        var sway = Math.sin(this.t * 2.2 + b.phase) * b.bend * 0.45 + wind * b.bend;
        var y0 = gnd + (6 + shade * 5) * env.s;
        var tip = Math.min(b.h * 0.42, 14 * env.s);
        ctx.moveTo(b.x, y0);
        ctx.quadraticCurveTo(b.x + sway * 0.5, y0 - tip * 0.65, b.x + sway, y0 - tip);
      }
      if (!any) continue;
      ctx.strokeStyle = rgb(shades[shade]);
      ctx.lineWidth = Math.max(1.1, 1.6 * env.s);
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    if (env.snowCover > 0.02) {
      ctx.fillStyle = 'rgba(255,255,255,' + (env.snowCover * 0.55) + ')';
      ctx.fillRect(0, gnd - 2, env.w, env.h - gnd + 2);
    }
  };

  Scene.prototype.drawVignette = function (ctx, env) {
    var a = env.h < 240 ? 0.1 : 0.2;
    var g = ctx.createLinearGradient(0, 0, 0, env.h);
    g.addColorStop(0, 'rgba(20,12,6,' + a + ')');
    g.addColorStop(0.3, 'rgba(20,12,6,0)');
    g.addColorStop(0.75, 'rgba(20,12,6,0)');
    g.addColorStop(1, 'rgba(20,12,6,' + (a + 0.08) + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, env.w, env.h);
  };

  Scene.prototype.advance = function (dt, wind) {
    this.t += dt;
    this.scroll += dt * (10 + wind * 0.4);
  };

  S.SeasonManager = SeasonManager;
  S.Scene = Scene;
  S.makePal = makePal;
  S.writeTarget = writeTarget;
  S.chasePalette = chase;
  S.rgb = rgb;
})(window.Savanna = window.Savanna || {});
