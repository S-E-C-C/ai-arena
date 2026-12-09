/**
 * leopard.js — the solitary cat.
 *
 * Habits modelled:
 *   • always alone: each leopard keeps its distance from the other one;
 *   • stealthy and fast: a low, crouched prowl broken by sudden sprints;
 *   • tree climber: when it passes a suitable acacia it may pounce onto the
 *     trunk, climb straight up, drape itself over a limb for a while and then
 *     leap back down.  It climbs most in the dry-season heat (shade) and in
 *     rain (shelter), rarely in the lively wet season, and never during
 *     thunderstorms or tornadoes — it even abandons its perch when one starts.
 */
(function (S) {
  'use strict';
  const { TAU, clamp, clamp01, lerp, rand, limb, circle, oval, wrapDelta, seededRandom, easeInOut } = S.utils;

  const SHAPE = {
    pivot: [-3, -30],
    fore: { joint: [24, -29.5], len: [12.6, 12.8], r: [5.6, 4.2, 3.1, 2.9], bend: 1, home: 21.5, ankle: [0.4, -5.6, 1.3], lieFoot: 47, lieFar: -4, lieAnkle: [-5.2, -0.3] },
    hind: { joint: [-26, -33], len: [12.8, 12.4], r: [8.8, 5, 3.1, 2.9], bend: -1, home: -26, ankle: [-2.4, -10.4, 3.2], lieFoot: -10, lieFar: 3, lieAnkle: [-8.8, -0.4] },
    paw: [4.5, 2.5],
    stride: 20, lift: 4.6, duty: 0.62,
    runStride: 34, runLift: 9, runDuty: 0.4,
    phases: [0.25, 0.75, 0, 0.5],
    runPhases: [0, 0.1, 0.5, 0.6],
    lieDrop: 16, crouchDrop: 7,
    head: [38, -46], headR: 8.2,
  };

  const COLORS = S.animalUtil.hexAll({
    body: '#e0ac4c', far: '#bd8a36', belly: '#f8efd8', muzzle: '#f8f0dc', nose: '#7a4a3a', ear: '#caa56a',
    spot: '#33241a', rosette: '#b98237', eye: '#c3cc52', pupil: '#1c140c', line: '#a87a30',
  });

  // neck spots: [position along the neck 0-1, sideways offset, radius]
  const NECK_SPOTS = [0.12, -5.4, 1.3, 0.2, 0.6, 1.2, 0.1, 5.6, 1.1, 0.42, -4.2, 1.2, 0.5, 1.6, 1.1, 0.4, 6, 1,
    0.7, -3.4, 1.05, 0.78, 2.6, 0.95, 0.66, 6.2, 0.85, 0.92, -1.4, 0.85];

  const CLIMB_ANGLE = -1.4;      // body rotation while on the trunk (head up)
  const CLIMB_SPEED = 52;        // world units / s up the trunk
  const POUNCE_TIME = 0.42;
  const TRANSFER_TIME = 0.85;
  const LEAP_TIME = 0.62;

  /** X of the trunk's left surface (relative to the tree base) at height h. Mirrors Terrain._drawAcacia. */
  function trunkLeft(g, h) {
    const q = clamp(h / g.H, 0, 0.5);
    const u = (-0.32 + Math.sqrt(0.1024 + 0.72 * q)) / 0.36;        // invert the trunk curve's height
    const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
    return a * (-g.tw * 0.95) + b * (-g.tw * 0.4) + c * (g.forkX - g.tw * 0.32);
  }

  // ------------------------------------------------------------------ states
  const STATES = {
    /** Stealthy, crouched walk. */
    prowl: {
      enter(a) {
        a.goal.run = 0; a.goal.lie = 0; a.goal.sleep = 0;
        a.attached = false; a.targetable = true;
        a.dashTimer = rand(0.6, 1.3) * a.world.eco.leopard.dashEvery;
      },
      update(a, dt) {
        const w = a.world, eco = w.eco.leopard;
        if (a.senseTornado(dt, w)) { a.fsm.set('flee'); return; }
        a.facing = 1;
        a.goal.crouch = eco.crouch;
        a.goal.headLow = 0.4 + w.eco.heavy * 0.3;

        // solitary: hang back if the other leopard is just ahead, hurry on if it is close behind
        let pace = 1, crowded = false;
        const r = a.rival;
        if (r && !r.attached) {
          const gap = wrapDelta(r.x - a.x, w.loopLength);
          if (gap > 0 && gap < 300) pace = 0.55;
          else if (gap < 0 && gap > -240) crowded = true;
        }
        const want = a.walkSpeed * eco.speed * pace * (a.startle > 0 ? 1.5 : 1);
        const speed = a.cautionSpeed(w, want);
        const wary = speed < want;                    // a tornado is ahead: hang back, no sprints
        a.advance(dt, speed, 90);
        a.seekDepth(dt, a.homeT, 0.03);

        if (w.eco.snow > 0.5) a.setMood('cold');
        else if (a.startle > 0) a.setMood('alert');
        else a.setMood('calm');

        // look for a climbable tree a little way ahead (each tree is considered once,
        // and not straight after the previous climb)
        a.treeScan -= dt;
        a.climbRest -= dt;
        if (a.treeScan <= 0 && a.climbRest <= 0) {
          a.treeScan = 0.4;
          const tr = w.terrain.findClimbTree(a.x + 60, a.x + 240, w, a.tree);
          if (tr !== null && tr.cell !== a.lastTreeCell) {
            a.lastTreeCell = tr.cell;
            const sx = tr.x - w.cam.x;
            // `eager` (set for one leopard at start-up) guarantees the very first suitable tree is climbed
            const keen = a.eager && eco.climbChance > 0.05;
            a.eager = false;
            if (sx > w.view.w * 0.18 && sx < w.view.w * 0.93 && (keen || Math.random() < eco.climbChance)) {
              w.terrain.occupied.set(tr.cell, a.id);
              a.treeCell = tr.cell;
              a.fsm.set('toTree');
              return;
            }
          }
        }
        a.dashTimer -= dt;
        if ((a.dashTimer <= 0 || crowded) && !wary) a.fsm.set('dash');
      },
    },

    /** Short sprint. */
    dash: {
      enter(a) { a.goal.run = 1; a.dashLeft = rand(1.5, 2.8); },
      update(a, dt) {
        const w = a.world, eco = w.eco.leopard;
        if (a.senseTornado(dt, w)) { a.fsm.set('flee'); return; }
        a.facing = 1;
        a.goal.crouch = 0.12; a.goal.headLow = 0.3;
        const want = a.runSpeed * eco.speed;
        const speed = a.cautionSpeed(w, want);
        a.advance(dt, speed, 230);
        a.seekDepth(dt, a.homeT, 0.03);
        a.dashLeft -= dt;
        if (a.dashLeft <= 0 || speed < want) a.fsm.set('prowl');
      },
      exit(a) { a.goal.run = 0; },
    },

    /** Walk up to the chosen tree. */
    toTree: {
      update(a, dt) {
        const w = a.world, eco = w.eco.leopard;
        const tr = w.terrain.treeInCell(a.treeCell, w, a.tree);
        if (a.senseTornado(dt, w) || w.eco.storm > 0.4 || w.eco.twister > 0.4) { a.releaseTree(); a.fsm.set(a.fear > 0 ? 'flee' : 'prowl'); return; }
        const standX = tr.x + trunkLeft(tr.geom, 0) - 44 * a.scale;   // nose just short of the trunk
        const dx = standX - a.x;
        a.goal.crouch = eco.crouch * 0.6; a.goal.headLow = 0.2;
        a.advance(dt, clamp(dx * 2.2, 14, a.walkSpeed * eco.speed * 1.25), 120);
        a.seekDepth(dt, tr.t + 0.012, 0.06);          // step just in front of the tree
        if (dx < 1.5) a.fsm.set('climb');
        else if (dx > 400 || tr.x - w.cam.x < w.view.w * 0.1) { a.releaseTree(); a.fsm.set('prowl'); }
      },
    },

    /** Pounce onto the trunk, climb vertically, then step across onto the limb. */
    climb: {
      enter(a) {
        a.attached = true; a.targetable = false;
        a.climbStage = 0; a.climbTime = 0; a.climbH = 0;
        a.startX = a.x; a.startY = a.y;
        a.goal.crouch = 0; a.goal.headLow = 0; a.goal.run = 0;
        a.setMood('calm');
      },
      update(a, dt) {
        const w = a.world, s = a.scale;
        const tr = w.terrain.treeInCell(a.treeCell, w, a.tree), g = tr.geom;
        const h0 = 25.6 * s;                                   // origin height once the cat is upright on the trunk
        const hTop = -g.perchBaseY - 10 * s;
        a.climbTime += dt;
        a.speed = 44; a.vx = 0;                                // drives the paw animation only
        if (a.climbStage === 0) {
          // pounce: swing from standing to upright against the trunk
          const u = clamp01(a.climbTime / POUNCE_TIME), e = easeInOut(u);
          a.drawX = lerp(a.startX, tr.x + trunkLeft(g, h0), e);
          a.drawY = lerp(a.startY, tr.y - h0, e) - Math.sin(u * Math.PI) * 5 * s;
          a.drawRot = CLIMB_ANGLE * e;
          if (u >= 1) { a.climbStage = 1; a.climbH = h0; }
        } else if (a.climbStage === 1) {
          // climb: the same walk cycle, now running up the trunk
          a.climbH = Math.min(hTop, a.climbH + CLIMB_SPEED * dt);
          a.drawX = tr.x + trunkLeft(g, a.climbH);
          a.drawY = tr.y - a.climbH;
          a.drawRot = CLIMB_ANGLE + Math.sin(a.gait * TAU) * 0.035;
          if (a.climbH >= hTop) { a.climbStage = 2; a.climbTime = 0; a.fromX = a.drawX; a.fromY = a.drawY; }
        } else {
          // transfer: turn level and settle along the limb
          const u = clamp01(a.climbTime / TRANSFER_TIME), e = easeInOut(u);
          a.drawX = lerp(a.fromX, tr.x + g.perchX - 3 * s, e);
          a.drawY = lerp(a.fromY, tr.y + g.perchY, e) - Math.sin(u * Math.PI) * 7 * s;
          a.drawRot = lerp(CLIMB_ANGLE, -0.05, e);
          a.goal.lie = u > 0.55 ? 1 : 0;
          a.speed = 44 * (1 - e);
          if (u >= 1) a.fsm.set('perch');
        }
        a.x = a.drawX;
      },
    },

    /** Draped over the limb, tail hanging down. */
    perch: {
      enter(a) {
        const eco = a.world.eco;
        a.perched = true; a.speed = 0; a.vx = 0;
        a.perchLeft = eco.leopard.perchFor * rand(0.85, 1.25);
        a.goal.lie = 1;
        a.goal.sleep = Math.random() < 0.55 ? 1 : 0;
        a.setMood(eco.rain > 0.4 ? 'relaxed' : (a.goal.sleep ? 'sleepy' : 'relaxed'));
      },
      update(a, dt) {
        const w = a.world, s = a.scale;
        const tr = w.terrain.treeInCell(a.treeCell, w, a.tree), g = tr.geom;
        a.drawX = tr.x + g.perchX - 3 * s;
        a.drawY = tr.y + g.perchY;
        a.drawRot = -0.05;
        a.x = a.drawX;
        if (a.startle > 0) a.goal.sleep = 0;
        a.perchLeft -= dt;
        const T = w.weather.tornado;
        const danger = w.eco.storm > 0.35 || w.eco.twister > 0.35 || (T.threatening && T.distanceTo(a) < 260);
        const stillRaining = w.eco.rain > 0.4 && a.perchLeft > -5;       // sit the shower out (within reason)
        const scrolling = tr.x - w.cam.x < w.view.w * 0.14;               // do not ride the tree off-screen
        if (danger || scrolling || (a.perchLeft <= 0 && !stillRaining)) a.fsm.set('leap');
      },
      exit(a) { a.goal.sleep = 0; },
    },

    /** Stand up and jump back to the ground. */
    leap: {
      enter(a) { a.goal.lie = 0; a.goal.sleep = 0; a.leapTime = -0.4; a.setMood('calm'); },
      update(a, dt) {
        const w = a.world, s = a.scale;
        a.leapTime += dt;
        if (a.leapTime < 0) return;                          // still getting up
        if (a.leapTime - dt < 0) {
          a.perched = false;
          a.fromX = a.drawX; a.fromY = a.drawY;
          a.landX = a.drawX + 84 * s;
        }
        const u = clamp01(a.leapTime / LEAP_TIME);
        a.goal.run = 1; a.gait = 0.04;                       // limbs stretched out
        a.drawX = lerp(a.fromX, a.landX, u);
        a.drawY = lerp(a.fromY, w.view.groundY(a.t), u * u) - Math.sin(u * Math.PI) * 13 * s;
        a.drawRot = Math.sin(Math.min(1, u * 1.2) * Math.PI) * 0.5;
        a.x = a.drawX;
        a.vx = (a.landX - a.fromX) / LEAP_TIME;
        if (u >= 1) {
          a.releaseTree();
          a.attached = false; a.targetable = true;
          a.climbRest = rand(9, 16);                         // it will not climb again right away
          a.speed = a.runSpeed * 0.7;
          a.startle = Math.max(a.startle, 0);
          a.pose.crouch = 1;                                 // absorb the landing
          w.particles.emitDust(a.x + 10 * s, w.view.groundY(a.t) - 1, 5, 9, w.weather.fx.snowCover > 0.3 ? 2 : 0, 1.1);
          a.fsm.set(a.fear > 0 ? 'flee' : 'dash');
        }
      },
    },

    /** Tornado nearby: full sprint away from it. */
    flee: {
      enter(a) { a.setMood('scared'); a.goal.run = 1; a.goal.lie = 0; a.attached = false; a.targetable = true; },
      update(a, dt) {
        const w = a.world;
        if (!a.senseTornado(dt, w)) { a.facing = 1; a.fsm.set('prowl'); return; }
        a.facing = a.fleeDir;
        a.goal.crouch = 0.15; a.goal.headLow = 0.3;
        a.advance(dt, a.fleeSpeed, 260);
        const T = w.weather.tornado;
        a.seekDepth(dt, a.t + (a.y >= T.y ? 0.3 : -0.3), 0.05);
      },
      exit(a) { a.goal.run = 0; a.setMood('alert'); },
    },
  };

  // ------------------------------------------------------------------ Leopard
  class Leopard extends S.BigCat {
    constructor(world, opts) {
      super(world, opts);
      this.species = 'leopard';
      this.kindLabel = 'Leopard';
      this.shape = SHAPE;
      this.baseColors = COLORS;
      this.sizeMul = 1.02;
      this.walkSpeed = 46;
      this.runSpeed = 126;
      this.fleeSpeed = 138;
      this.maxSpeed = 140;
      this.halfLen = 40; this.height = 60; this.reachFront = 14; this.reachBack = 44;
      this.moodX = 36; this.moodY = 60;
      this.rival = null;
      this.eager = !!(opts && opts.eager);
      // tree climbing
      this.tree = { exists: false, cell: 0, x: 0, y: 0, t: 0, s: 1, seed: 0, geom: {} };
      this.treeCell = null;
      this.lastTreeCell = null;
      this.treeScan = rand(0.5);
      this.perched = false;
      this.drawX = 0; this.drawY = 0; this.drawRot = 0;
      this.climbStage = 0; this.climbTime = 0; this.climbH = 0; this.climbRest = 0;
      this.startX = 0; this.startY = 0; this.fromX = 0; this.fromY = 0; this.landX = 0;
      this.perchLeft = 0; this.leapTime = 0;
      this.dashTimer = 3; this.dashLeft = 0;
      // rosettes: a jittered grid over the flank, generated once per individual
      const rng = seededRandom(977 + this.id * 131);
      const spots = [];
      let row = 0;
      for (let gy = -43.5; gy <= -22; gy += 5.3) {
        row++;
        for (let gx = -35 + (row % 2) * 3.1; gx <= 28; gx += 6.2) {
          const x = gx + (rng() - 0.5) * 2.6, y = gy + (rng() - 0.5) * 2.2;
          if (y > -25 + Math.max(0, x + 8) * 0.14 && x > -22) continue;    // pale belly stays clean
          spots.push(x, y, 1.5 + rng() * 1.0, rng() * Math.PI, rng() < 0.62 ? 1 : 0);
        }
      }
      this.spots = new Float32Array(spots);
      this.fsm = new S.StateMachine(this, STATES, 'prowl');
    }

    onThunder() {
      this.startle = 3;
      if (this.fsm.is('prowl')) this.dashTimer = 0;       // bolt
    }

    releaseTree() {
      if (this.treeCell !== null) this.world.terrain.occupied.delete(this.treeCell);
      this.treeCell = null;
      this.perched = false;
    }

    describe() {
      const names = {
        prowl: 'prowling', dash: 'sprinting', toTree: 'heading for a tree', climb: 'climbing',
        perch: this.goal.sleep ? 'dozing on a branch' : 'resting on a branch', leap: 'leaping down', flee: 'fleeing the tornado',
      };
      return names[this.fsm.name] + ' · mood: ' + this.mood;
    }

    moodAnchorY() {
      if (this.attached) return this.drawY - 34 * this.scale;
      return this.y - (this.moodY - this.pose.crouch * 6) * this.scale;
    }

    updateBounds(world) {
      if (!this.attached) { super.updateBounds(world); return; }
      // on a tree: a generous box around the body wherever it currently is
      const s = this.scale, b = this.bounds;
      b.minX = this.drawX - 56 * s; b.maxX = this.drawX + 56 * s;
      b.minY = this.drawY - 58 * s; b.maxY = this.drawY + 48 * s;
      const tr = this.tree;
      this.sortY = tr.y + 0.6;      // painted right after (in front of) its tree
    }

    drawShadow(ctx, world) { if (!this.attached) super.drawShadow(ctx, world); }

    draw(ctx, world) {
      if (!this.attached) { super.draw(ctx, world); return; }
      if (!this.onScreen(world, 230)) return;
      this.syncColors(world);
      ctx.save();
      ctx.translate(this.drawX - world.cam.x, this.drawY);
      ctx.rotate(this.drawRot);
      ctx.scale(this.scale, this.scale);
      this.render(ctx, world);
      ctx.restore();
    }

    drawMood(ctx, world) {
      if (!this.attached) { super.drawMood(ctx, world); return; }
      // temporarily present the perch position to the shared bubble code
      const x = this.x, f = this.flip;
      this.x = this.drawX; this.flip = 1;
      super.drawMood(ctx, world);
      this.x = x; this.flip = f;
    }

    // ---------------------------------------------------------------- drawing
    _torso(ctx) {
      ctx.moveTo(18, -45.5);
      ctx.bezierCurveTo(6, -43.5, -14, -46, -28, -43.5);
      ctx.bezierCurveTo(-35, -42, -38, -36, -36, -30);
      ctx.bezierCurveTo(-34, -24, -30, -21.5, -25, -21.5);
      ctx.bezierCurveTo(-12, -21.5, 2, -17.5, 15, -17.5);
      ctx.bezierCurveTo(23, -17.5, 28.5, -22, 29.5, -30);
      ctx.bezierCurveTo(30.5, -38, 26, -45, 18, -45.5);
      ctx.closePath();
    }

    _belly(ctx) {
      ctx.moveTo(-25, -21.5);
      ctx.bezierCurveTo(-12, -21.5, 2, -17.5, 15, -17.5);
      ctx.bezierCurveTo(20, -17.5, 25, -20, 27, -25);
      ctx.bezierCurveTo(17, -21.5, 3, -23, -9, -25.5);
      ctx.bezierCurveTo(-16, -27, -21, -25, -25, -21.5);
      ctx.closePath();
    }

    _tail(ctx, by) {
      const P = this.pose, c = this.col;
      const rx = -35, ry = -38 + by;
      const sw = Math.sin(this.tailSwish), sw2 = Math.sin(this.tailSwish * 0.7 + 1.3);
      const run = P.run * (1 - P.lie), lie = P.lie;
      // long tail: low S-curve with an upturned tip (walk), streaming (run),
      // lying on the ground, or dangling from the branch (perched)
      let x1 = -14, y1 = 7, x2 = -27, y2 = 23, x3 = -42 + sw * 3, y3 = 11 + sw2 * 3;
      x1 = lerp(x1, -18, run); y1 = lerp(y1, -3, run);
      x2 = lerp(x2, -37, run); y2 = lerp(y2, 1, run);
      x3 = lerp(x3, -54, run); y3 = lerp(y3, -8 + sw * 4, run);
      if (this.perched) {
        x1 = lerp(x1, -8, lie); y1 = lerp(y1, 10, lie);
        x2 = lerp(x2, -9 + sw * 2, lie); y2 = lerp(y2, 27, lie);
        x3 = lerp(x3, -6 + sw * 6, lie); y3 = lerp(y3, 43 + sw2 * 2, lie);
      } else {
        const ground = -2.2 - ry;
        x1 = lerp(x1, -13, lie); y1 = lerp(y1, ground * 0.6, lie);
        x2 = lerp(x2, -27, lie); y2 = lerp(y2, ground + 1, lie);
        x3 = lerp(x3, -42 + sw * 3, lie); y3 = lerp(y3, ground - 3 + sw2 * 3, lie);
      }
      ctx.lineCap = 'round';
      ctx.strokeStyle = c.body;
      ctx.lineWidth = 4.3;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.bezierCurveTo(rx + x1, ry + y1, rx + x2, ry + y2, rx + x3, ry + y3);
      ctx.stroke();
      // spots along the tail and a dark tip
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      for (let i = 1; i <= 7; i++) {
        const t = i / 7.4, u = 1 - t;
        const bx = rx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
        const by2 = ry + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
        circle(ctx, bx, by2 - 0.4, i === 7 ? 2.3 : 1.25);
      }
      ctx.fill();
    }

    _head(ctx, by) {
      const sh = this.shape, P = this.pose, c = this.col;
      let hx = sh.head[0] + P.headLow * 6;
      let hy = sh.head[1] + by + P.headLow * 11 + Math.sin(this.gait * TAU * 2 + 1) * 0.7 * this.moveBlend;
      hx = lerp(hx, sh.head[0] + 9, P.sleep);
      hy = lerp(hy, -8, P.sleep);
      const tilt = P.headLow * 0.2 + P.sleep * 0.22 + P.flinch * 0.15;

      ctx.fillStyle = c.body;
      ctx.beginPath();
      limb(ctx, 21, -36 + by, 9.4, hx - 2.5, hy + 1.5, 7);
      ctx.fill();
      // spots continue up the neck (placed along the neck axis so they follow the head)
      const nx0 = 21, ny0 = -36 + by, ndx = hx - 2.5 - nx0, ndy = hy + 1.5 - ny0;
      const nlen = Math.hypot(ndx, ndy) || 1;
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      for (let i = 0; i < NECK_SPOTS.length; i += 3) {
        const t = NECK_SPOTS[i], o = NECK_SPOTS[i + 1];
        circle(ctx, nx0 + ndx * t - (ndy / nlen) * o, ny0 + ndy * t + (ndx / nlen) * o, NECK_SPOTS[i + 2]);
      }
      ctx.fill();

      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(tilt);
      // ears: dark backs, pale centres
      const ex = -4.6 - P.earBack * 1.8, ey = -7.5 + P.earBack * 1.8;
      ctx.fillStyle = c.far;
      ctx.beginPath(); circle(ctx, ex + 5.2, ey - 0.4, 3); ctx.fill();
      ctx.fillStyle = c.spot;
      ctx.beginPath(); circle(ctx, ex, ey, 3.4); ctx.fill();
      ctx.fillStyle = c.ear;
      ctx.beginPath(); circle(ctx, ex + 0.5, ey + 0.6, 2); ctx.fill();
      // skull + muzzle
      ctx.fillStyle = c.body;
      ctx.beginPath();
      circle(ctx, 0, 0, 8.2);
      oval(ctx, 6.6, 2.4, 5.6, 4.6, 0);
      ctx.fill();
      ctx.fillStyle = c.muzzle;
      ctx.beginPath();
      oval(ctx, 7.6, 3.6, 4.6, 3.3, 0);
      ctx.fill();
      // forehead / cheek spots
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      circle(ctx, -2.4, -5, 0.9); circle(ctx, 0.8, -6, 0.8); circle(ctx, -5.2, -2.6, 0.9); circle(ctx, -3.4, 0.4, 0.8);
      circle(ctx, -5.4, 3, 0.85); circle(ctx, -1.8, 4.6, 0.75); circle(ctx, 6.4, 3.3, 0.42); circle(ctx, 8, 4.2, 0.42);
      ctx.fill();
      // nose + mouth
      ctx.fillStyle = c.nose;
      ctx.beginPath();
      ctx.moveTo(10.3, 0.3); ctx.lineTo(12.7, 0.9); ctx.lineTo(11.1, 2.7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = c.spot;
      ctx.lineWidth = 0.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(11.1, 2.7); ctx.quadraticCurveTo(10.5, 5.1, 6.8, 5.3);
      ctx.stroke();
      // eye
      if (P.sleep > 0.5 || this.eyeClosed > 0) {
        ctx.lineWidth = 0.85;
        ctx.beginPath(); ctx.moveTo(1.3, -1.8); ctx.quadraticCurveTo(2.8, -0.9, 4.3, -1.8); ctx.stroke();
      } else {
        ctx.fillStyle = c.spot;
        ctx.beginPath(); oval(ctx, 2.8, -2.1, 1.95, 1.75, 0.1); ctx.fill();
        ctx.fillStyle = c.eye;
        ctx.beginPath(); circle(ctx, 2.95, -2.1, 1.25); ctx.fill();
        ctx.fillStyle = c.pupil;
        ctx.beginPath(); circle(ctx, 3.2, -2.1, 0.62); ctx.fill();
      }
      ctx.restore();
    }

    render(ctx, world) {
      const sh = this.shape, P = this.pose, c = this.col;
      const by = this._bodyDrop();
      const shiver = world.eco.snow > 0.4 ? Math.sin(this.clock * 46) * 0.4 * world.eco.snow : 0;
      if (shiver !== 0) ctx.translate(shiver, 0);

      this._tail(ctx, by);

      ctx.fillStyle = c.far;
      ctx.beginPath(); this._legs(ctx, false, by); ctx.fill();

      ctx.save();
      ctx.translate(sh.pivot[0], sh.pivot[1] + by);
      ctx.rotate(P.pitch);
      ctx.translate(-sh.pivot[0], -sh.pivot[1]);
      ctx.fillStyle = c.body;
      ctx.beginPath(); this._torso(ctx); ctx.fill();
      ctx.fillStyle = c.belly;
      ctx.beginPath(); this._belly(ctx); ctx.fill();
      // rosettes, clipped to the flank
      ctx.save();
      ctx.beginPath(); this._torso(ctx); ctx.clip();
      const sp = this.spots;
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      for (let i = 0; i < sp.length; i += 5) oval(ctx, sp[i], sp[i + 1], sp[i + 2], sp[i + 2] * 0.78, sp[i + 3]);
      ctx.fill();
      ctx.fillStyle = c.rosette;
      ctx.beginPath();
      for (let i = 0; i < sp.length; i += 5) if (sp[i + 4] > 0.5 && sp[i + 2] > 1.75) circle(ctx, sp[i] + 0.2, sp[i + 1], sp[i + 2] * 0.42);
      ctx.fill();
      ctx.restore();
      const snow = world.weather.fx.snowCover;
      if (snow > 0.08 && !this.attached) {
        ctx.strokeStyle = 'rgba(255,255,255,' + (snow * 0.85).toFixed(3) + ')';
        ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(15, -45); ctx.bezierCurveTo(4, -43.2, -14, -45.6, -27, -43.4); ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = c.body;
      ctx.beginPath(); this._legs(ctx, true, by); ctx.fill();
      // spots on the near legs: a few dots along thigh and shoulder (positions follow the body, not the IK)
      ctx.fillStyle = c.spot;
      ctx.beginPath();
      const hx = sh.hind.joint[0], hy = sh.hind.joint[1] + by, fx = sh.fore.joint[0], fy = sh.fore.joint[1] + by;
      circle(ctx, hx - 3, hy - 3, 1.5); circle(ctx, hx + 3.4, hy + 0.5, 1.4); circle(ctx, hx - 1.4, hy + 4.4, 1.3); circle(ctx, hx + 4, hy + 6.4, 1.1);
      circle(ctx, fx - 2.6, fy - 2, 1.3); circle(ctx, fx + 1.6, fy + 1.6, 1.2); circle(ctx, fx - 3.4, fy + 4.2, 1.05);
      ctx.fill();

      this._head(ctx, by);
    }
  }

  S.Leopard = Leopard;
})(window.Savanna = window.Savanna || {});
