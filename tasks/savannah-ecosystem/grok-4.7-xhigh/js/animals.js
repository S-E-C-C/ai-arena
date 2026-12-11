/* Lions, elephants, and leopards: state machines, herds, and canvas drawing. */
(function (S) {
  'use strict';

  /**
   * Behavior profile
   * -----------------
   * Dry season: slower, tighter herds, more resting, leopards climb for shade.
   * Wet season: faster, looser spacing, more drinking and trunk displays.
   * Weather multiplies those tendencies without touching positions.
   * `cluster` is 0 (loose) .. 1 (tight).
   */
  function writeProfile(out, blend, weather) {
    var wet = blend;
    var dry = 1 - blend;
    out.speed = 0.76 + wet * 0.48;
    out.cluster = 0.28 + dry * 0.58;
    out.rest = 0.12 + dry * 0.4;
    out.drink = 0.32 + wet * 0.55;
    out.trunk = 0.22 + wet * 0.4;
    out.climb = 0.4 + dry * 0.4;
    out.active = 0.4 + wet * 0.55;
    if (weather === 'rain') {
      out.speed *= 0.8;
      out.cluster = Math.min(1, out.cluster + 0.12);
      out.drink = Math.min(0.95, out.drink + 0.12);
      out.climb *= 0.45;
      out.rest *= 0.75;
    } else if (weather === 'heavy') {
      out.speed *= 0.6;
      out.cluster = Math.min(1, out.cluster + 0.2);
      out.drink = Math.min(0.95, out.drink + 0.18);
      out.climb *= 0.22;
      out.rest *= 0.55;
    } else if (weather === 'snow') {
      out.speed *= 0.52;
      out.cluster = Math.min(1, out.cluster + 0.16);
      out.rest = Math.min(0.8, out.rest + 0.18);
      out.climb *= 0.35;
      out.active *= 0.55;
    } else if (weather === 'thunder') {
      out.speed *= 0.7;
      out.cluster = Math.min(1, out.cluster + 0.24);
      out.rest *= 0.35;
      out.climb *= 0.2;
    } else if (weather === 'tornado') {
      out.speed *= 1.22;
      out.cluster *= 0.55;
      out.rest = 0.02;
      out.drink *= 0.2;
      out.climb = 0.04;
    }
  }

  function Animal(opts) {
    this.kind = opts.kind;
    this.x = opts.x;
    this.lane = opts.lane;
    this.baseSpeed = opts.baseSpeed;
    this.size = opts.size || 1;
    this.followGap = opts.followGap || 70;
    this.slot = opts.slot || 0;
    this.leader = !!opts.leader;
    this.male = !!opts.male;
    this.state = opts.state || 'walk';
    this.mood = 'walk';
    this.stateT = opts.stateT != null ? opts.stateT : 3 + Math.random() * 3;
    this.cd = Math.random() * 4;
    this.phase = Math.random() * 6.28;
    this.vx = 0;
    this.footY = 0;
    this.yOff = 0;
    this.yOffTarget = 0;
    this.tilt = 0;
    this.tiltTarget = 0;
    this.blink = 0;
    this.blinkT = 1 + Math.random() * 3;
    this.wasNear = false;
    this.wasNearWater = false;
    this.tree = null;
    this.treeSide = -8;
    this.climbDur = 4.2;
    this.boundR = opts.boundR;
    this.boundH = opts.boundH;
    this.bounds = { l: 0, r: 0, t: 0, b: 0 };
  }

  Animal.prototype.speedMul = function (env) {
    var m = 1;
    var st = this.state;
    if (st === 'rest' || st === 'drink') m = 0.045;
    else if (st === 'climb') m = 0.03;
    else if (st === 'patrol') m = 0.48;
    else if (st === 'trunk') m = 0.7;
    else if (st === 'prowl') m = 1.28;
    if (env.tornadoLive) {
      var d = Math.abs(this.x - env.tornadoX);
      var R = 180 * env.s;
      if (d < R) m *= 1 + (1 - d / R) * 0.65;
    }
    if (m > 1.75) m = 1.75;
    return m;
  };

  Animal.prototype.tickBlink = function (dt) {
    this.blinkT -= dt;
    if (this.blink > 0) this.blink -= dt;
    else if (this.blinkT <= 0) {
      this.blink = 0.12;
      this.blinkT = 2.2 + Math.random() * 3.5;
    }
  };

  Animal.prototype.refreshBody = function (env) {
    this.footY = env.groundY + this.lane * env.s;
    var sc = env.s * this.size;
    var extra = Math.abs(this.tilt) * 12 * sc;
    this.bounds.l = this.x - this.boundR * sc - extra;
    this.bounds.r = this.x + this.boundR * sc + extra;
    this.bounds.t = this.footY + this.yOff - this.boundH * sc;
    this.bounds.b = this.footY + 5;
    var k = Math.min(1, env.dt * 6);
    this.yOff += (this.yOffTarget - this.yOff) * k;
    this.tilt += (this.tiltTarget - this.tilt) * k;
  };

  Animal.prototype.fearBreak = function (env) {
    if (!env.tornadoLive) return;
    var d = Math.abs(this.x - env.tornadoX);
    if (d > 190 * env.s) return;
    if (this.state === 'rest' || this.state === 'drink' || this.state === 'climb' || this.state === 'trunk') {
      this.state = 'walk';
      this.mood = 'alert';
      this.stateT = 1.6;
      this.yOffTarget = 0;
      this.tiltTarget = 0;
      this.tree = null;
    } else if (d < 80 * env.s) {
      this.mood = 'alert';
    }
  };

  function Lion(opts) {
    opts.kind = 'lion';
    opts.boundR = opts.boundR || 24;
    opts.boundH = opts.boundH || 36;
    opts.baseSpeed = opts.baseSpeed || (opts.male ? 32 : 36);
    Animal.call(this, opts);
  }
  Lion.prototype = Object.create(Animal.prototype);
  Lion.prototype.constructor = Lion;

  Lion.prototype.chooseState = function (env) {
    if (env.weather === 'tornado') {
      this.state = 'walk';
      this.mood = 'alert';
      this.stateT = 2.2;
      return;
    }
    var roll = Math.random();
    if (roll < env.profile.rest) {
      this.state = 'rest';
      this.mood = 'rest';
      this.stateT = 2.4 + Math.random() * 2.6;
      return;
    }
    if (roll < env.profile.rest + 0.38) {
      this.state = 'patrol';
      this.mood = 'patrol';
      this.stateT = 3 + Math.random() * 3;
      return;
    }
    this.state = 'walk';
    this.mood = 'walk';
    this.stateT = 3.5 + Math.random() * 4;
  };

  function Elephant(opts) {
    opts.kind = 'elephant';
    opts.boundR = 36;
    opts.boundH = 52;
    opts.baseSpeed = opts.baseSpeed || 22;
    Animal.call(this, opts);
  }
  Elephant.prototype = Object.create(Animal.prototype);
  Elephant.prototype.constructor = Elephant;

  Elephant.prototype.chooseState = function (env) {
    if (env.weather === 'tornado') {
      this.state = 'walk';
      this.mood = 'alert';
      this.stateT = 2;
      return;
    }
    if (Math.random() < env.profile.trunk) {
      this.state = 'trunk';
      this.mood = 'trunk';
      this.stateT = 1.5 + Math.random() * 0.8;
      return;
    }
    this.state = 'walk';
    this.mood = 'walk';
    this.stateT = 3 + Math.random() * 4;
  };

  Elephant.prototype.tryDrink = function (env) {
    var near = Math.abs(this.x - env.waterX) < Math.max(36 * env.s, (env.waterRx || 30) * 0.85);
    if (near && !this.wasNearWater && this.cd <= 0 &&
        (this.state === 'walk' || this.state === 'trunk')) {
      if (Math.random() < env.profile.drink) {
        this.state = 'drink';
        this.mood = 'drink';
        this.stateT = 3.3;
        this.cd = 18;
      } else {
        this.cd = 8;
      }
    }
    this.wasNearWater = near;
  };

  function Leopard(opts) {
    opts.kind = 'leopard';
    opts.boundR = 26;
    opts.boundH = 32;
    opts.baseSpeed = opts.baseSpeed || 70;
    Animal.call(this, opts);
  }
  Leopard.prototype = Object.create(Animal.prototype);
  Leopard.prototype.constructor = Leopard;

  Leopard.prototype.chooseState = function (env) {
    if (env.weather === 'tornado') {
      this.state = 'prowl';
      this.mood = 'alert';
      this.stateT = 2;
      this.tiltTarget = 0;
      this.yOffTarget = 0;
      return;
    }
    if (Math.random() < 0.45 + env.profile.active * 0.3) {
      this.state = 'prowl';
      this.mood = 'prowl';
      this.stateT = 2.2 + Math.random() * 2.5;
    } else {
      this.state = 'walk';
      this.mood = 'walk';
      this.stateT = 2 + Math.random() * 2;
    }
    this.tiltTarget = 0;
    this.yOffTarget = 0;
  };

  Leopard.prototype.tryClimb = function (env) {
    if (this.state === 'climb') return;
    var tree = env.nearestTree ? env.nearestTree(this.x) : null;
    var reach = 26 * env.s;
    var near = tree && Math.abs(tree.x - this.x) < reach;
    if (near && !this.wasNear && this.cd <= 0 && (this.state === 'walk' || this.state === 'prowl')) {
      if (Math.random() < env.profile.climb) {
        this.state = 'climb';
        this.mood = 'climb';
        this.climbDur = 4.4;
        this.stateT = this.climbDur;
        this.tree = tree;
        this.treeSide = -6 * env.s;
        this.cd = 14 + Math.random() * 8;
      } else {
        this.cd = 4;
      }
    }
    this.wasNear = !!near;
  };

  function stepLeader(animal, dt, env) {
    animal.cd -= dt;
    animal.tickBlink(dt);
    animal.stateT -= dt;
    if (animal.stateT <= 0) animal.chooseState(env);
    if (animal.tryDrink) animal.tryDrink(env);
    if (animal.tryClimb) animal.tryClimb(env);
    if (animal.state === 'climb' && animal.tree) {
      var tx = animal.tree.x + animal.treeSide;
      animal.x += (tx - animal.x) * Math.min(1, dt * 7);
      var u = 1 - animal.stateT / animal.climbDur;
      if (u < 0) u = 0;
      if (u > 1) u = 1;
      animal.yOffTarget = -Math.sin(u * Math.PI) * animal.tree.h * 0.52;
      animal.tiltTarget = Math.sin(u * Math.PI) * -0.85;
      animal.vx = 0;
      animal.phase += dt * 2.2;
    } else {
      if (animal.kind !== 'leopard' || animal.state !== 'climb') {
        animal.yOffTarget = 0;
        animal.tiltTarget = 0;
      }
      var v = animal.baseSpeed * env.profile.speed * env.s * animal.speedMul(env);
      animal.vx = v;
      animal.x += v * dt;
      animal.phase += dt * (2.4 + v * 0.09);
    }
    animal.fearBreak(env);
    animal.refreshBody(env);
  }

  function stepFollower(animal, dt, env, leader) {
    animal.tickBlink(dt);
    animal.state = leader.state === 'climb' ? 'walk' : leader.state;
    if (animal.state === 'rest') animal.mood = 'rest';
    else if (animal.state === 'drink') animal.mood = 'drink';
    else if (animal.state === 'trunk') animal.mood = 'trunk';
    else if (animal.state === 'patrol') animal.mood = 'patrol';
    else animal.mood = 'walk';
    var loosen = 1.2 - Math.min(env.profile.cluster, 1) * 0.34;
    var gap = animal.followGap * env.s * loosen;
    var target = leader.x - gap * animal.slot;
    var catchUp = (target - animal.x) * 1.5;
    var v = leader.vx + catchUp;
    var vmax = Math.max(8 * env.s, leader.vx + 18 * env.s);
    if (v < 0) v = 0;
    if (v > vmax) v = vmax;
    animal.vx = v;
    animal.x += v * dt;
    animal.phase += dt * (2.4 + v * 0.09);
    animal.yOffTarget = 0;
    animal.tiltTarget = 0;
    animal.fearBreak(env);
    animal.refreshBody(env);
  }

  /**
   * The whole herd has cleared the right edge, so shift it as one formation
   * to just off the left edge. The jump is off-screen, so the loop looks seamless.
   * Weather and season changes never call this.
   */
  function wrapGroup(members, width) {
    var minX = Infinity;
    var maxX = -Infinity;
    for (var i = 0; i < members.length; i++) {
      var x = members[i].x;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    if (minX > width + 28) {
      var shift = maxX + 48;
      for (var j = 0; j < members.length; j++) members[j].x -= shift;
    }
  }

  function Herd(leader, members) {
    this.leader = leader;
    this.members = members;
  }

  Herd.prototype.update = function (dt, env) {
    stepLeader(this.leader, dt, env);
    for (var i = 0; i < this.members.length; i++) {
      var m = this.members[i];
      if (m === this.leader) continue;
      stepFollower(m, dt, env, this.leader);
    }
    wrapGroup(this.members, env.w);
  };

  function Wildlife() {
    this.animals = [];
    this.herds = [];
    this.solos = [];
    this.ready = false;
  }

  Wildlife.prototype.init = function (env) {
    if (this.ready) return;
    var w = env.w;
    var s = env.s;
    var male = new Lion({
      x: w * 0.28, lane: 1, male: true, leader: true, size: 1.08,
      slot: 0, followGap: 0, stateT: 2.8
    });
    var lionB = new Lion({
      x: w * 0.28 - 46 * s, lane: 7, male: false, size: 0.96,
      slot: 1, followGap: 78, stateT: 2.8
    });
    var lionC = new Lion({
      x: w * 0.28 - 88 * s, lane: -3, male: false, size: 0.92,
      slot: 2, followGap: 74, stateT: 2.8
    });
    var elLeader = new Elephant({
      x: w * 0.4, lane: 14, leader: true, size: 1.18,
      slot: 0, followGap: 0, stateT: 1.3
    });
    var elYoung = new Elephant({
      x: w * 0.4 - 70 * s, lane: 18, size: 0.74,
      slot: 1, followGap: 128, stateT: 1.3
    });
    var leoA = new Leopard({
      x: w * 0.1, lane: -10, size: 0.92, baseSpeed: 66, stateT: 1.8, state: 'prowl'
    });
    var leoB = new Leopard({
      x: w * 0.76, lane: -4, size: 1, baseSpeed: 78, stateT: 2.4
    });
    this.herds.push(new Herd(male, [male, lionB, lionC]));
    this.herds.push(new Herd(elLeader, [elLeader, elYoung]));
    this.solos.push(leoA, leoB);
    this.animals = [lionC, lionB, male, elYoung, elLeader, leoA, leoB];
    this.ready = true;
  };

  Wildlife.prototype.update = function (dt, env) {
    if (!this.ready) return;
    for (var i = 0; i < this.herds.length; i++) this.herds[i].update(dt, env);
    for (var j = 0; j < this.solos.length; j++) {
      var a = this.solos[j];
      stepLeader(a, dt, env);
      if (a.x > env.w + 36) {
        a.x = -46 - Math.random() * 70;
        if (a.state === 'climb') {
          a.state = 'walk';
          a.mood = 'walk';
          a.stateT = 1.5;
          a.tree = null;
          a.yOffTarget = 0;
          a.tiltTarget = 0;
        }
      }
    }
  };

  /* Pull a herd back on screen after a big resize. Weather and season never call this. */
  Wildlife.prototype.keepVisible = function (env) {
    var w = env.w;
    var groups = [];
    var g;
    for (g = 0; g < this.herds.length; g++) groups.push(this.herds[g].members);
    for (g = 0; g < this.solos.length; g++) groups.push([this.solos[g]]);
    for (g = 0; g < groups.length; g++) {
      var members = groups[g];
      var minX = Infinity;
      var maxX = -Infinity;
      var i;
      for (i = 0; i < members.length; i++) {
        var x = members[i].x;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      if (minX > w - 16 || maxX < 8) {
        var anchor = w * (0.2 + (g % 4) * 0.18);
        var shift = maxX - anchor;
        for (i = 0; i < members.length; i++) members[i].x -= shift;
      }
    }
  };

  Wildlife.prototype.draw = function (ctx, env) {
    var list = this.animals;
    list.sort(byFoot);
    for (var i = 0; i < list.length; i++) drawAnimal(ctx, list[i], env);
  };

  function byFoot(a, b) { return a.footY - b.footY; }

  function drawLeg(ctx, x, y, len, thick, phase, color) {
    var swing = Math.sin(phase) * 0.48;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(swing);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-thick * 0.45, 0);
    ctx.lineTo(-thick * 0.32, len);
    ctx.lineTo(thick * 0.42, len);
    ctx.lineTo(thick * 0.48, 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, len, thick * 0.55, thick * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function shadow(ctx, x, y, rx, ry, lift) {
    ctx.fillStyle = 'rgba(40,28,12,' + (0.22 * (1 - lift * 0.65)) + ')';
    ctx.beginPath();
    ctx.ellipse(x, y, rx * (1 - lift * 0.45), ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function moodMark(ctx, x, y, mood, sc) {
    if (mood === 'walk' || mood === 'patrol' || !mood) return;
    ctx.save();
    var r = Math.max(6.5, 8 * Math.min(sc, 1));
    ctx.fillStyle = 'rgba(255,248,230,0.92)';
    ctx.strokeStyle = 'rgba(60,36,16,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#3a2414';
    ctx.font = Math.max(9, 11 * Math.min(sc, 1.1)) + 'px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var g = '!';
    if (mood === 'rest') g = 'z';
    else if (mood === 'drink') g = '~';
    else if (mood === 'climb') g = '^';
    else if (mood === 'trunk') g = '^';
    else if (mood === 'prowl') g = '*';
    else if (mood === 'alert') g = '!';
    ctx.fillText(g, x, y + 0.5);
    ctx.restore();
  }

  function drawAnimal(ctx, a, env) {
    if (a.kind === 'lion') drawLion(ctx, a, env);
    else if (a.kind === 'elephant') drawElephant(ctx, a, env);
    else drawLeopard(ctx, a, env);
  }

  function drawLion(ctx, a, env) {
    var sc = env.s * a.size;
    var x = a.x;
    var rest = a.state === 'rest';
    var bob = rest ? 0 : Math.sin(a.phase * 2) * 1.1 * sc;
    var y = a.footY + bob;
    var bodyRx = 17 * sc;
    var bodyRy = (rest ? 6.2 : 8.2) * sc;
    var bodyCy = y - (rest ? 10 : 16) * sc;
    var lift = Math.min(1, Math.abs(a.yOff) / (50 * sc + 1));
    shadow(ctx, x + 2 * sc, y + 1 * sc, 18 * sc, 4.2 * sc, lift);
    var leg = a.male ? '#a56b32' : '#c4843e';
    if (!rest) {
      var hip = bodyCy + bodyRy * 0.45;
      drawLeg(ctx, x - 10 * sc, hip, 12 * sc, 3.1 * sc, a.phase, leg);
      drawLeg(ctx, x - 3 * sc, hip, 12 * sc, 3.1 * sc, a.phase + Math.PI, leg);
      drawLeg(ctx, x + 6 * sc, hip, 11 * sc, 2.8 * sc, a.phase + 1.2, leg);
      drawLeg(ctx, x + 12 * sc, hip, 11 * sc, 2.8 * sc, a.phase + Math.PI + 1.2, leg);
    }
    var wag = Math.sin(a.phase * 0.8) * 5 * sc;
    ctx.strokeStyle = '#b8833e';
    ctx.lineWidth = Math.max(1, 1.6 * sc);
    ctx.beginPath();
    ctx.moveTo(x - bodyRx * 0.75, bodyCy);
    ctx.quadraticCurveTo(x - bodyRx - 2 * sc, bodyCy - 10 * sc + wag, x - bodyRx - 5 * sc, bodyCy - 1 * sc + wag);
    ctx.stroke();
    ctx.fillStyle = a.male ? '#6a3a22' : '#8a5a30';
    ctx.beginPath();
    ctx.arc(x - bodyRx - 5 * sc, bodyCy - 1 * sc + wag, 3.1 * sc, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = a.male ? '#e0a24e' : '#e8b15c';
    ctx.beginPath();
    ctx.ellipse(x, bodyCy, bodyRx, bodyRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,220,170,0.35)';
    ctx.beginPath();
    ctx.ellipse(x + 2 * sc, bodyCy + bodyRy * 0.35, bodyRx * 0.55, bodyRy * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6a4018';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(x, bodyCy, bodyRx, bodyRy, 0, 0, Math.PI * 2);
    ctx.stroke();

    var hx = x + bodyRx * 0.72;
    var hy = bodyCy - bodyRy * 0.35;
    if (a.male) {
      ctx.fillStyle = '#8d4c28';
      ctx.beginPath();
      ctx.arc(hx - 2 * sc, hy, 11 * sc, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a85a30';
      ctx.beginPath();
      ctx.arc(hx - 1 * sc, hy - 1 * sc, 8 * sc, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f0c27a';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 7.2 * sc, 6.2 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6a4018';
    ctx.stroke();
    ctx.fillStyle = '#e7b56a';
    ctx.beginPath();
    ctx.ellipse(hx - 3 * sc, hy - 6 * sc, 2.3 * sc, 3.4 * sc, -0.4, 0, Math.PI * 2);
    ctx.ellipse(hx + 2.5 * sc, hy - 6.2 * sc, 2.1 * sc, 3.1 * sc, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3a2416';
    if (a.blink > 0) {
      ctx.fillRect(hx + 2 * sc, hy - 1 * sc, 3.2 * sc, 0.8 * sc);
    } else {
      ctx.beginPath();
      ctx.ellipse(hx + 3.2 * sc, hy - 1 * sc, 1.15 * sc, 1.4 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f4e2c4';
      ctx.fillRect(hx + 3.5 * sc, hy - 1.5 * sc, 0.7 * sc, 0.7 * sc);
    }
    ctx.fillStyle = '#5a2c22';
    ctx.beginPath();
    ctx.arc(hx + 6.4 * sc, hy + 1.2 * sc, 1.5 * sc, 0, Math.PI * 2);
    ctx.fill();
    moodMark(ctx, hx, hy - 16 * sc, a.mood, sc);
  }

  function trunkCurve(ctx, x, y, sc, mode, phase) {
    var lift = mode === 'trunk' ? -16 * sc : mode === 'drink' ? 10 * sc : -4 * sc;
    var curl = Math.sin(phase * 1.4) * 3 * sc;
    ctx.save();
    ctx.strokeStyle = '#8a8680';
    ctx.lineWidth = Math.max(1.4, 3.2 * sc);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 8 * sc + curl, y + 8 * sc + lift * 0.3, x + 4 * sc + curl, y + 16 * sc + lift);
    ctx.stroke();
    ctx.fillStyle = '#6e6a64';
    ctx.beginPath();
    ctx.arc(x + 4 * sc + curl, y + 16 * sc + lift, 1.8 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawElephant(ctx, a, env) {
    var sc = env.s * a.size;
    var x = a.x;
    var bob = Math.sin(a.phase * 2) * 0.8 * sc;
    var y = a.footY + bob;
    var bodyRx = 26 * sc;
    var bodyRy = 15 * sc;
    var bodyCy = y - 30 * sc;
    shadow(ctx, x, y + 1 * sc, 24 * sc, 5 * sc, 0);
    var legC = '#7e7b76';
    var hip = bodyCy + bodyRy * 0.72;
    var legLen = 16 * sc;
    drawLeg(ctx, x - 14 * sc, hip, legLen, 7.4 * sc, a.phase * 0.85, legC);
    drawLeg(ctx, x - 4 * sc, hip, legLen, 7.6 * sc, a.phase * 0.85 + Math.PI, legC);
    drawLeg(ctx, x + 8 * sc, hip, legLen, 6.6 * sc, a.phase * 0.85 + 0.8, legC);
    drawLeg(ctx, x + 16 * sc, hip, legLen, 6.6 * sc, a.phase * 0.85 + Math.PI + 0.8, legC);

    ctx.strokeStyle = '#6a6762';
    ctx.lineWidth = Math.max(1, 1.5 * sc);
    var wag = Math.sin(a.phase * 0.7) * 4 * sc;
    ctx.beginPath();
    ctx.moveTo(x - bodyRx * 0.8, bodyCy);
    ctx.quadraticCurveTo(x - bodyRx - 6 * sc, bodyCy + 6 * sc, x - bodyRx - 4 * sc, bodyCy + 12 * sc + wag);
    ctx.stroke();

    ctx.fillStyle = '#9a9690';
    ctx.beginPath();
    ctx.ellipse(x, bodyCy, bodyRx, bodyRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b7b3ac';
    ctx.beginPath();
    ctx.ellipse(x + 2 * sc, bodyCy + 4 * sc, bodyRx * 0.62, bodyRy * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4e4b47';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(x, bodyCy, bodyRx, bodyRy, 0, 0, Math.PI * 2);
    ctx.stroke();

    var hx = x + 18 * sc;
    var hy = bodyCy - 6 * sc;
    var flap = Math.sin(env.time * 1.8 + a.phase) * 0.22;
    ctx.save();
    ctx.translate(hx - 6 * sc, hy);
    ctx.rotate(-0.4 + flap);
    ctx.fillStyle = '#8d8984';
    ctx.beginPath();
    ctx.ellipse(0, 0, 9 * sc, 12 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5c5854';
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#a7a39d';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 11 * sc, 10 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4e4b47';
    ctx.stroke();

    ctx.strokeStyle = '#f4efe4';
    ctx.lineWidth = Math.max(1, 1.6 * sc);
    ctx.beginPath();
    ctx.moveTo(hx + 4 * sc, hy + 4 * sc);
    ctx.quadraticCurveTo(hx + 8 * sc, hy + 10 * sc, hx + 6 * sc, hy + 12 * sc);
    ctx.moveTo(hx + 1 * sc, hy + 5 * sc);
    ctx.quadraticCurveTo(hx + 4 * sc, hy + 11 * sc, hx + 2 * sc, hy + 13 * sc);
    ctx.stroke();

    if (a.blink > 0) {
      ctx.strokeStyle = '#2c2a28';
      ctx.beginPath();
      ctx.moveTo(hx + 4 * sc, hy - 1 * sc);
      ctx.lineTo(hx + 7 * sc, hy - 1 * sc);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#2c2a28';
      ctx.beginPath();
      ctx.ellipse(hx + 5 * sc, hy - 1 * sc, 1.1 * sc, 1.3 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    trunkCurve(ctx, hx + 8 * sc, hy + 2 * sc, sc, a.state, a.phase);

    /* Oxpecker riding the shoulder. */
    var bx = x - 4 * sc + Math.sin(env.time * 3 + a.phase) * 3 * sc;
    var by = bodyCy - bodyRy - 1 * sc;
    ctx.fillStyle = '#c4552a';
    ctx.beginPath();
    ctx.ellipse(bx, by, 3.2 * sc, 1.6 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f0d28a';
    ctx.beginPath();
    ctx.arc(bx + 2.4 * sc, by - 0.4 * sc, 0.7 * sc, 0, Math.PI * 2);
    ctx.fill();

    moodMark(ctx, hx + 2 * sc, hy - 18 * sc, a.mood, sc);
  }

  function drawLeopard(ctx, a, env) {
    var sc = env.s * a.size;
    var prowl = a.state === 'prowl';
    var climb = a.state === 'climb';
    var liftAmt = Math.min(1, Math.abs(a.yOff) / (42 * sc + 1));
    shadow(ctx, a.x, a.footY + 2 * sc, 16 * sc, 3.4 * sc, Math.max(liftAmt, Math.min(1, Math.abs(a.tilt))));
    ctx.save();
    ctx.translate(a.x, a.footY + a.yOff);
    ctx.rotate(a.tilt);
    var y = 0;
    var bob = (climb || a.state === 'rest') ? 0 : Math.sin(a.phase * 2) * 1 * sc;
    var bodyRy = (prowl ? 5.4 : 6.6) * sc;
    var bodyRx = 18 * sc;
    var bodyCy = y - (prowl ? 12 : 15) * sc + bob;
    var leg = '#c4883a';
    if (!climb) {
      var hip = bodyCy + bodyRy * 0.55;
      var len = (prowl ? 8 : 11) * sc;
      drawLeg(ctx, -9 * sc, hip, len, 2.4 * sc, a.phase * 1.3, leg);
      drawLeg(ctx, -2 * sc, hip, len, 2.4 * sc, a.phase * 1.3 + Math.PI, leg);
      drawLeg(ctx, 6 * sc, hip, len, 2.2 * sc, a.phase * 1.3 + 1, leg);
      drawLeg(ctx, 11 * sc, hip, len, 2.2 * sc, a.phase * 1.3 + Math.PI + 1, leg);
    } else {
      drawLeg(ctx, -4 * sc, bodyCy + 2 * sc, 8 * sc, 2.2 * sc, a.phase, leg);
      drawLeg(ctx, 4 * sc, bodyCy + 4 * sc, 9 * sc, 2.2 * sc, a.phase + 1, leg);
    }

    var wag = Math.sin(a.phase * 1.1) * 7 * sc;
    ctx.strokeStyle = '#d9a24a';
    ctx.lineWidth = Math.max(1, 1.7 * sc);
    ctx.beginPath();
    ctx.moveTo(-bodyRx * 0.7, bodyCy);
    ctx.quadraticCurveTo(-bodyRx - 4 * sc, bodyCy - 10 * sc, -bodyRx - 6 * sc + wag * 0.3, bodyCy - 4 * sc);
    ctx.stroke();

    ctx.fillStyle = '#e7b15a';
    ctx.beginPath();
    ctx.ellipse(0, bodyCy, bodyRx, bodyRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4e2c0';
    ctx.beginPath();
    ctx.ellipse(2 * sc, bodyCy + bodyRy * 0.35, bodyRx * 0.45, bodyRy * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#2a2118';
    var spots = [[-8, -1], [-2, 1], [6, -1], [11, 1.2], [-5, 2], [3, -2]];
    for (var i = 0; i < spots.length; i++) {
      ctx.beginPath();
      ctx.ellipse(spots[i][0] * sc, bodyCy + spots[i][1] * sc, 1.5 * sc, 1.1 * sc, 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#6a441c';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, bodyCy, bodyRx, bodyRy, 0, 0, Math.PI * 2);
    ctx.stroke();

    var hx = bodyRx * 0.72;
    var hy = bodyCy - bodyRy * 0.45;
    ctx.fillStyle = '#f0c36e';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 6.4 * sc, 5.2 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e7b15a';
    ctx.beginPath();
    ctx.moveTo(hx - 3 * sc, hy - 3 * sc);
    ctx.lineTo(hx - 5 * sc, hy - 8 * sc);
    ctx.lineTo(hx - 0.5 * sc, hy - 4 * sc);
    ctx.moveTo(hx + 2 * sc, hy - 3.5 * sc);
    ctx.lineTo(hx + 1 * sc, hy - 8.5 * sc);
    ctx.lineTo(hx + 5 * sc, hy - 3.2 * sc);
    ctx.fill();
    ctx.fillStyle = '#2a2118';
    if (a.blink > 0) {
      ctx.fillRect(hx + 2 * sc, hy - 0.5 * sc, 2.6 * sc, 0.7 * sc);
    } else {
      ctx.beginPath();
      ctx.ellipse(hx + 2.6 * sc, hy - 0.6 * sc, 1 * sc, 1.15 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#5a3020';
    ctx.beginPath();
    ctx.arc(hx + 5.6 * sc, hy + 1.3 * sc, 1.2 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    moodMark(ctx, a.x + 10 * sc, a.footY + a.yOff - 28 * sc, a.mood, sc);
  }

  S.writeProfile = writeProfile;
  S.Wildlife = Wildlife;
  S.Lion = Lion;
  S.Elephant = Elephant;
  S.Leopard = Leopard;
})(window.Savanna = window.Savanna || {});
