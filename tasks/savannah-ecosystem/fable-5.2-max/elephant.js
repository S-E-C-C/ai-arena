/**
 * elephant.js — Elephant + Herd.
 *
 * Habits modelled:
 *   • elephants travel slowly as a herd led by the matriarch, the calf tucked
 *     in beside her; the herd bunches up in the dry season and in bad weather;
 *   • thirst builds up (much faster in the dry season); when a waterhole comes
 *     within reach the whole herd lines up on the bank and drinks — trunk down
 *     into the water, then curled up to the mouth;
 *   • every now and then an individual raises its trunk (more often in the
 *     wet season, gleefully in light rain) or, in the dry season, throws dust
 *     over its back;
 *   • thunder makes them trumpet with ears spread; a tornado sends the herd
 *     off at a fast, ear-flapping walk (elephants cannot gallop).
 */
(function (S) {
  'use strict';
  const { TAU, clamp, clamp01, lerp, damp, approach, rand, chance, limb, circle, oval, frac, hex, mixRGB, gradeRGB, css } = S.utils;
  const footCycle = S.footCycle;

  // ------------------------------------------------------------------ rig
  const SEGMENTS = 12;                 // trunk segments
  const SEG_LEN = 5.75;                // in head space (the head group is drawn enlarged, see headScale)
  const TRUNK_BASE = [85, -79];
  const NECK = [50, -84];              // pivot of the head group (head, ear, trunk, tusks)
  const D2R = Math.PI / 180;
  const rad = (list) => list.map((d) => d * D2R);
  // Trunk poses: absolute direction of each segment (0° = forward, 90° = straight down).
  // The live trunk is a weighted blend of these, so it flows smoothly from one pose to the next.
  const TRUNK = {
    hang: rad([75, 78, 81, 83, 85, 86, 86, 80, 70, 56, 40, 22]),
    raise: rad([-20, -32, -44, -54, -62, -68, -70, -66, -58, -48, -38, -30]),
    dip: rad([70, 72, 74, 76, 78, 78, 78, 78, 77, 76, 75, 74]),
    mouth: rad([85, 88, 92, 98, 115, 140, 170, 205, 240, 270, 290, 300]),
    back: rad([-50, -66, -82, -98, -114, -130, -146, -160, -172, -182, -190, -196]),
  };
  const TRUNK_KEYS = ['hang', 'raise', 'dip', 'mouth', 'back'];
  const DRINK_TILT = 0.21;             // head nods down to reach the water
  const DRINK_DROP = 4;

  const LEG = {
    fore: { joint: [32, -56], r: [13, 10.6, 10.4], home: 32 },     // r = limb radii: top, knee, foot
    hind: { joint: [-40, -56], r: [14.5, 11, 10.4], home: -40 },
    stride: 34, lift: 7, duty: 0.72,
    phases: [0.25, 0.75, 0, 0.5],      // near-fore, far-fore, near-hind, far-hind
    footY: -10.4,
  };

  // skin: dusty red-brown in the dry season (dust baths), darker clean grey in the wet season
  const DRY = { body: '#9b8a7c', far: '#7b6c61', ear: '#8e7c6f', earEdge: '#ab9a8c', shade: '#6f6157', tusk: '#f4ecd8', tuskFar: '#d7ccb2', nail: '#dccfba', eye: '#1c1512', tuft: '#3d332c' };
  const WET = { body: '#84878b', far: '#65686d', ear: '#797b80', earEdge: '#9a9da2', shade: '#585b61', tusk: '#f6f0e0', tuskFar: '#d9d2bf', nail: '#d2d0cb', eye: '#16161a', tuft: '#33343a' };
  const DRY_RGB = {}, WET_RGB = {};
  for (const k in DRY) { DRY_RGB[k] = hex(DRY[k]); WET_RGB[k] = hex(WET[k]); }

  const FOOT = [0, 0], TMP = [0, 0, 0];

  // ------------------------------------------------------------------ states
  const STATES = {
    /** Travelling with the herd. */
    walk: {
      enter(a) { a.trunkGoal = 'hang'; a.bodyDropGoal = 0; },
      update(a, dt) {
        const w = a.world, eco = w.eco.elephant, g = a.group;
        if (a.senseTornado(dt, w)) { a.fsm.set('flee'); return; }
        a.facing = 1;
        const base = a.walkSpeed * eco.speed * (a.startle > 0 ? 1.2 : 1);
        let target = g.leader === a ? base : a.followSpeed(w, base);
        // the calf skips about in the wet season
        const play = a.role === 'calf' ? w.eco.wet * w.eco.fair : 0;
        if (play > 0.3) target += Math.sin(a.clock * 1.1) * 9 * play;
        a.advance(dt, a.cautionSpeed(w, target), 40);
        a.seekDepth(dt, g.slotT(a.slot), 0.03);
        a.updateTrunkAction(dt, w, eco);

        if (a.action === 'none') {
          if (w.eco.snow > 0.5) a.setMood('cold');
          else if (a.startle > 0) a.setMood('alert');
          else if (eco.joy > 0.55) a.setMood('happy');
          else if (g.thirst > 0.8 && w.eco.wet < 0.5) a.setMood('thirsty');
          else if (play > 0.5) a.setMood('playful');
          else a.setMood('calm');
        }
        if (g.activity !== 'travel' && a.hasSpot) a.fsm.set('toWater');
      },
    },

    /** Walking to its place on the bank of the waterhole. */
    toWater: {
      enter(a) { a.action = 'none'; a.trunkGoal = 'hang'; a.arrived = false; },
      update(a, dt) {
        const w = a.world, g = a.group;
        if (a.senseTornado(dt, w)) { a.fsm.set('flee'); return; }
        if (g.activity === 'travel') { a.fsm.set('walk'); return; }
        const dx = a.spotX - a.x;
        a.advance(dt, dx > 0 ? clamp(dx * 1.6, 5, a.walkSpeed * 1.15) : 0, 50);
        a.seekDepth(dt, a.spotT, 0.05);
        a.setMood('thirsty');
        if (dx < 2.5 && Math.abs(a.t - a.spotT) < 0.012) {
          a.arrived = true;
          if (g.activity === 'drink') a.fsm.set('drink');
        }
      },
    },

    /** Drinking: dip the trunk into the water, then curl it up to the mouth. Repeat. */
    drink: {
      enter(a) { a.sipTime = rand(0, 0.5); a.sipStage = 0; a.trunkGoal = 'dip'; a.bodyDropGoal = DRINK_DROP; a.setMood('drinking'); a.speed = 0; },
      update(a, dt) {
        const w = a.world, g = a.group;
        if (a.senseTornado(dt, w)) { a.fsm.set('flee'); return; }
        a.advance(dt, 0, 60);
        a.sipTime += dt;
        if (a.sipStage === 0 && a.sipTime > 1.7) {
          a.sipStage = 1; a.sipTime = 0; a.trunkGoal = 'mouth';
        } else if (a.sipStage === 1 && a.sipTime > 1.5) {
          a.sipStage = 0; a.sipTime = 0; a.trunkGoal = 'dip';
        }
        // rings where the trunk touches the water
        if (a.sipStage === 0 && a.sipTime > 0.55) {
          a.rippleTimer -= dt;
          if (a.rippleTimer <= 0) {
            a.rippleTimer = 0.45;
            if (a.onScreen(w, 0)) w.particles.emitRipple(a.tipWX, a.tipWY + 1, 7 * a.scale + 4);
          }
        }
        if (g.activity !== 'drink') a.fsm.set('walk');
      },
      exit(a) {
        a.trunkGoal = 'hang'; a.bodyDropGoal = 0;
        // a refreshing shower over the back to finish (wet season) — or straight back to business
        if (a.world.eco.wet > 0.5 && a.fear <= 0 && chance(0.6)) a.startAction('spray');
      },
    },

    /** Tornado nearby: the herd hurries away together, trunks up, ears out. */
    flee: {
      enter(a) { a.setMood('scared'); a.action = 'none'; a.trunkGoal = 'raise'; a.bodyDropGoal = 0; },
      update(a, dt) {
        const w = a.world;
        if (!a.senseTornado(dt, w)) { a.facing = 1; a.fsm.set('walk'); return; }
        a.facing = a.fleeDir;
        a.advance(dt, a.fleeSpeed * (0.94 + 0.06 * Math.sin(a.clock * 2 + a.id)), 80);
        const T = w.weather.tornado;
        a.seekDepth(dt, a.t + (a.y >= T.y ? 0.25 : -0.25), 0.04);
      },
      exit(a) { a.trunkGoal = 'hang'; a.setMood('alert'); },
    },
  };

  // ------------------------------------------------------------------ Elephant
  class Elephant extends S.Animal {
    constructor(world, opts) {
      super(world, opts);
      const calf = this.role === 'calf';
      this.species = 'elephant';
      this.kindLabel = calf ? 'Elephant calf' : this.role === 'matriarch' ? 'Elephant matriarch' : 'Elephant';
      this.sizeMul = calf ? 0.6 : this.role === 'matriarch' ? 1.18 : 1.06;
      this.headScale = calf ? 1.3 : 1.16;       // big domed head and fan ears; proportionally larger on the calf
      this.trunkLen = calf ? 0.8 : 1;
      this.walkSpeed = 30;
      this.fleeSpeed = calf ? 63 : 59;
      this.maxSpeed = 66;
      this.halfLen = 64; this.height = 122; this.reachFront = 54; this.reachBack = 10;
      this.moodX = 74; this.moodY = 128;
      // trunk: blend weights of the poses in TRUNK
      this.trunkW = { hang: 1, raise: 0, dip: 0, mouth: 0, back: 0 };
      this.trunkGoal = 'hang';
      this._tp = new Float32Array((SEGMENTS + 1) * 2);
      this.tipWX = 0; this.tipWY = 0;       // trunk tip in world space (particles are emitted there)
      this.headTilt = 0;
      this.bodyDrop = 0; this.bodyDropGoal = 0;
      this.ear = 0.2;                       // 0 = folded back, 1 = spread wide
      // occasional trunk actions while walking
      this.action = 'none';
      this.actionTime = 0;
      this.actionTimer = rand(3, 8);
      this.emitTimer = 0;
      // drinking
      this.hasSpot = false; this.spotX = 0; this.spotT = 0.4; this.arrived = false;
      this.sipTime = 0; this.sipStage = 0; this.rippleTimer = 0;
      this._prevPhase = 0;
      this.fsm = new S.StateMachine(this, STATES, 'walk');
      // how far the trunk reaches when drinking (local units): found by solving the dip pose once
      this.trunkW.hang = 0; this.trunkW.dip = 1;
      this._solveTrunk(0);
      const tip = this._headToBody(this._tp[SEGMENTS * 2], this._tp[SEGMENTS * 2 + 1], DRINK_TILT);
      this.dipReachX = tip[0]; this.dipReachY = tip[1] + DRINK_DROP;
      this.trunkW.hang = 1; this.trunkW.dip = 0;
    }

    onThunder() {
      this.startle = 3.2;
      if (this.fsm.is('walk') && this.action === 'none') this.startAction('raise');   // trumpet
    }

    describe() {
      const names = { walk: 'travelling with the herd', toWater: 'walking to the water', drink: 'drinking', flee: 'fleeing the tornado' };
      const act = { raise: ' · trunk raised', dust: ' · dust bathing', spray: ' · showering', none: '' };
      return names[this.fsm.name] + act[this.action] + ' · mood: ' + this.mood;
    }

    startAction(kind) {
      this.action = kind;
      this.actionTime = 0;
      this.emitTimer = 0;
    }

    /** Trunk raises / dust baths / showers that punctuate the walk. */
    updateTrunkAction(dt, world, eco) {
      if (this.action === 'none') {
        this.actionTimer -= dt;
        if (this.actionTimer <= 0) {
          this.actionTimer = eco.trunkEvery * rand(0.7, 1.3);
          if (this.onScreen(world, -20)) this.startAction(chance(eco.dust * 0.7) ? 'dust' : 'raise');
        }
        this.trunkGoal = 'hang';
        return;
      }
      this.actionTime += dt;
      const dur = this.action === 'raise' ? 2.1 : 1.9;
      this.trunkGoal = this.action === 'raise' ? 'raise' : 'back';
      if (this.action === 'raise') {
        this.setMood(this.startle > 0 ? 'alert' : eco.joy > 0.3 ? 'happy' : this.mood);
      } else if (this.actionTime > 0.6 && this.actionTime < 1.5) {
        // dust bath / shower: throw particles from the trunk tip over the back
        this.emitTimer -= dt;
        if (this.emitTimer <= 0) {
          this.emitTimer = 0.07;
          const P = world.particles, f = this.facing, s = this.scale;
          if (this.action === 'dust') {
            P.emitDust(this.tipWX - f * rand(2, 34) * s, this.tipWY + rand(-2, 12) * s, 3, 7 * s, 0, 1.3);
          } else {
            P.emitSpray(this.tipWX, this.tipWY, 3, -f * rand(40, 110), -rand(10, 70), 26, this.y - 30 * s);
          }
        }
      }
      if (this.actionTime >= dur) { this.action = 'none'; this.trunkGoal = 'hang'; }
    }

    // ---------------------------------------------------------------- animation
    animate(dt, world) {
      const eco = world.eco.elephant, W = this.trunkW;
      // trunk pose weights ease towards the goal pose and are re-normalised
      let sum = 0;
      for (let i = 0; i < TRUNK_KEYS.length; i++) {
        const k = TRUNK_KEYS[i];
        W[k] = approach(W[k], k === this.trunkGoal ? 1 : 0, dt * 2.3);
        sum += W[k];
      }
      if (sum > 0) for (let i = 0; i < TRUNK_KEYS.length; i++) W[TRUNK_KEYS[i]] /= sum;

      const local = Math.abs(this.speed) / this.scale;
      this.moveBlend = damp(this.moveBlend, clamp01(local / 9), 7, dt);
      this.gait += (local * LEG.duty / LEG.stride) * dt;
      if (this.gait > 1024) this.gait -= 1024;

      // head: nods with the stride, dips to drink, lifts to trumpet
      const nod = Math.sin(this.gait * TAU * 2) * 0.022 * this.moveBlend;
      this.headTilt = damp(this.headTilt, (W.dip + W.mouth * 0.45) * DRINK_TILT - W.raise * 0.2 - W.back * 0.1, 5, dt) + nod * dt * 8;
      this.bodyDrop = damp(this.bodyDrop, this.bodyDropGoal, 4, dt);

      // ears: slow cooling flaps (livelier in the dry heat), spread wide when alarmed, pinned in downpours / cold
      const alarmed = this.fear > 0 || this.startle > 0 || this.action === 'raise';
      const idle = 0.2 + (0.16 + 0.14 * (1 - eco.earPin) * (1.4 - world.eco.wet * 0.6)) * Math.sin(this.clock * (1.1 + 0.7 * (1 - world.eco.wet)) + this.id);
      const fleeFlap = this.fear > 0 ? 0.75 + 0.25 * Math.sin(this.clock * 9) : 1;
      this.ear = damp(this.ear, alarmed ? fleeFlap : idle * (1 - eco.earPin * 0.9), 6, dt);

      // trunk tip in world space
      this._solveTrunk(this.moveBlend);
      const tip = this._headToBody(this._tp[SEGMENTS * 2], this._tp[SEGMENTS * 2 + 1], this.headTilt);
      this.tipWX = this.x + tip[0] * this.scale * this.facing;
      this.tipWY = this.y + (tip[1] + this.bodyDrop) * this.scale;

      // heavy footfalls
      const ph = frac(this.gait + LEG.phases[0]);
      if (ph < this._prevPhase && this.moveBlend > 0.5) this.footfall(world, LEG.fore.home + LEG.stride * 0.5, this.fear > 0);
      this._prevPhase = ph;
      this.breathe(dt, world, 92, -70);
    }

    updateBounds(world) {
      // a raised trunk reaches further forward and makes the animal much taller
      const W = this.trunkW;
      this.reachFront = 54 + 26 * W.raise;
      super.updateBounds(world);
      this.bounds.minY = this.y - (this.height + 44 * (W.raise + W.back)) * this.scale;
      this.bounds.maxY = this.y + 16 * this.scale;       // the trunk dips below the bank when drinking
    }

    moodAnchorY() { return this.y - (this.moodY + 26 * this.trunkW.raise) * this.scale; }

    /** Forward kinematics of the trunk in head space. */
    _solveTrunk(moveBlend) {
      const W = this.trunkW, tp = this._tp, seg = SEG_LEN * this.trunkLen;
      let x = TRUNK_BASE[0], y = TRUNK_BASE[1];
      tp[0] = x; tp[1] = y;
      const swayAmp = (1 + 2 * W.hang) * D2R;
      const stride = Math.sin(this.gait * TAU) * 5 * D2R * moveBlend * W.hang;
      for (let i = 0; i < SEGMENTS; i++) {
        const k = (i + 1) / SEGMENTS;
        const ang = W.hang * TRUNK.hang[i] + W.raise * TRUNK.raise[i] + W.dip * TRUNK.dip[i] + W.mouth * TRUNK.mouth[i] + W.back * TRUNK.back[i]
          + Math.sin(this.clock * 1.4 + i * 0.5) * swayAmp * k + stride * k;
        x += Math.cos(ang) * seg;
        y += Math.sin(ang) * seg;
        tp[i * 2 + 2] = x; tp[i * 2 + 3] = y;
      }
    }

    /** Head-space point → body space (the head group is scaled and tilted about the neck). */
    _headToBody(px, py, tilt) {
      const hs = this.headScale, c = Math.cos(tilt), s = Math.sin(tilt);
      const rx = (px - NECK[0]) * hs, ry = (py - NECK[1]) * hs;
      TMP[0] = NECK[0] + rx * c - ry * s;
      TMP[1] = NECK[1] + rx * s + ry * c;
      return TMP;
    }

    // ---------------------------------------------------------------- drawing
    syncColors(world) {
      const pal = world.palette;
      if (this._colVersion === pal.version) return;
      const fx = world.weather.fx, wet = world.season.wetness;
      const wetSkin = 1 - 0.12 * fx.groundWet;
      for (const k in DRY_RGB) {
        mixRGB(TMP, DRY_RGB[k], WET_RGB[k], wet);
        gradeRGB(TMP, TMP, fx);
        if (k !== 'tusk' && k !== 'tuskFar') { TMP[0] *= wetSkin; TMP[1] *= wetSkin; TMP[2] *= wetSkin; }
        this.col[k] = css(TMP);
      }
      this._colVersion = pal.version;
    }

    _legs(ctx, near, by) {
      const mb = this.moveBlend;
      const ox = near ? 0 : 5;
      for (let k = 0; k < 2; k++) {
        const front = k === 0;
        const L = front ? LEG.fore : LEG.hind;
        const idx = (front ? 0 : 2) + (near ? 0 : 1);
        footCycle(FOOT, frac(this.gait + LEG.phases[idx]), LEG.duty, LEG.stride, LEG.lift);
        const jx = L.joint[0] + ox + FOOT[0] * mb * 0.3, jy = L.joint[1] + by;
        const tx = L.home + ox + FOOT[0] * mb, ty = LEG.footY + FOOT[1] * mb;
        // pillar leg: it swings from the shoulder / hip and the knee only flexes (forwards) while the foot is lifted
        const dx = tx - jx, dy = ty - jy, len = Math.hypot(dx, dy) || 1;
        const flex = 1.5 - FOOT[1] * mb * 1.25;
        const kx = (jx + tx) * 0.5 + (dy / len) * flex, ky = (jy + ty) * 0.5 - (dx / len) * flex;
        limb(ctx, jx, jy, L.r[0], kx, ky, L.r[1]);
        limb(ctx, kx, ky, L.r[1], tx, ty, L.r[2]);
        oval(ctx, tx + 0.8, ty + 6.6, 11.4, 3.6, 0);               // flat sole
      }
    }

    /** Pale toenails on the near feet (same foot positions as _legs). */
    _nails(ctx, by) {
      const mb = this.moveBlend;
      for (let k = 0; k < 2; k++) {
        const L = k === 0 ? LEG.fore : LEG.hind;
        footCycle(FOOT, frac(this.gait + LEG.phases[k === 0 ? 0 : 2]), LEG.duty, LEG.stride, LEG.lift);
        const fx = L.home + FOOT[0] * mb, fy = LEG.footY + FOOT[1] * mb;
        circle(ctx, fx + 2, fy + 7.6, 1.9); circle(ctx, fx + 6.2, fy + 7.2, 2); circle(ctx, fx + 9.8, fy + 5.9, 1.8);
      }
    }

    _torso(ctx) {
      ctx.moveTo(44, -100);
      ctx.bezierCurveTo(30, -112, 8, -103, -10, -102);
      ctx.bezierCurveTo(-30, -101, -48, -106, -58, -94);
      ctx.bezierCurveTo(-67, -84, -68, -64, -62, -50);
      ctx.bezierCurveTo(-56, -42, -40, -40, -24, -42);
      ctx.bezierCurveTo(-6, -44, 14, -41, 30, -42);
      ctx.bezierCurveTo(44, -43, 56, -52, 58, -66);
      ctx.bezierCurveTo(60, -82, 54, -94, 44, -100);
      ctx.closePath();
    }

    _trunk(ctx) {
      const tp = this._tp, c = this.col;
      ctx.fillStyle = c.body;
      ctx.beginPath();
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k <= SEGMENTS; k++) {
          const i = pass === 0 ? k : SEGMENTS - k;
          const i0 = i > 0 ? i - 1 : 0, i1 = i < SEGMENTS ? i + 1 : SEGMENTS;
          let dx = tp[i1 * 2] - tp[i0 * 2], dy = tp[i1 * 2 + 1] - tp[i0 * 2 + 1];
          const len = Math.hypot(dx, dy) || 1;
          dx /= len; dy /= len;
          const hw = lerp(10.6, 3.5, Math.pow(i / SEGMENTS, 0.85)) * (pass === 0 ? 1 : -1);
          const px = tp[i * 2] - dy * hw, py = tp[i * 2 + 1] + dx * hw;
          if (pass === 0 && k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
      }
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      circle(ctx, tp[SEGMENTS * 2], tp[SEGMENTS * 2 + 1], 3.5);
      ctx.fill();
      // skin creases across the trunk
      ctx.strokeStyle = c.shade;
      ctx.lineWidth = 0.75;
      ctx.globalAlpha = 0.42;
      ctx.beginPath();
      for (let i = 2; i < SEGMENTS; i++) {
        let dx = tp[i * 2 + 2] - tp[i * 2 - 2], dy = tp[i * 2 + 3] - tp[i * 2 - 1];
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const hw = lerp(10.6, 3.5, Math.pow(i / SEGMENTS, 0.85)) * 0.82;
        ctx.moveTo(tp[i * 2] - dy * hw, tp[i * 2 + 1] + dx * hw);
        ctx.lineTo(tp[i * 2] + dy * hw * 0.3, tp[i * 2 + 1] - dx * hw * 0.3);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    render(ctx, world) {
      const c = this.col, calf = this.role === 'calf';
      const by = this.bodyDrop - Math.abs(Math.sin(this.gait * TAU * 2)) * 0.9 * this.moveBlend;
      const shiver = world.eco.snow > 0.4 ? Math.sin(this.clock * 40) * 0.5 * world.eco.snow : 0;
      if (shiver !== 0) ctx.translate(shiver, 0);

      // tail with a dark tuft
      const sw = Math.sin(this.clock * 1.7 + this.id) * (3 + 5 * this.moveBlend);
      ctx.strokeStyle = c.far;
      ctx.lineCap = 'round';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-61, -88 + by);
      ctx.bezierCurveTo(-70, -80 + by, -70 + sw * 0.4, -62 + by, -69 + sw, -47 + by);
      ctx.stroke();
      ctx.strokeStyle = c.tuft;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-69 + sw, -48 + by); ctx.lineTo(-71 + sw * 1.2, -38 + by);
      ctx.moveTo(-69 + sw, -48 + by); ctx.lineTo(-67 + sw * 1.2, -39 + by);
      ctx.stroke();

      // far legs, body, near legs
      ctx.fillStyle = c.far;
      ctx.beginPath(); this._legs(ctx, false, by); ctx.fill();

      ctx.save();
      ctx.translate(0, by);
      ctx.fillStyle = c.body;
      ctx.beginPath(); this._torso(ctx); ctx.fill();
      // belly in shadow
      ctx.fillStyle = c.shade;
      ctx.globalAlpha = 0.34;
      ctx.beginPath();
      ctx.moveTo(-62, -52);
      ctx.bezierCurveTo(-56, -42, -40, -40, -24, -42);
      ctx.bezierCurveTo(-6, -44, 14, -41, 30, -42);
      ctx.bezierCurveTo(42, -43, 52, -50, 56, -60);
      ctx.bezierCurveTo(40, -51, 12, -52, -16, -54);
      ctx.bezierCurveTo(-36, -55, -52, -56, -62, -52);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      // sun-lit back
      ctx.strokeStyle = c.earEdge;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(40, -100); ctx.bezierCurveTo(28, -109, 8, -100.5, -10, -99.5); ctx.bezierCurveTo(-28, -98.5, -44, -102, -54, -93);
      ctx.stroke();
      ctx.globalAlpha = 1;
      const snow = world.weather.fx.snowCover;
      if (snow > 0.08) {
        ctx.strokeStyle = 'rgba(255,255,255,' + (snow * 0.9).toFixed(3) + ')';
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.moveTo(40, -101); ctx.bezierCurveTo(28, -111, 8, -102.5, -10, -101.5); ctx.bezierCurveTo(-28, -100.5, -44, -104.5, -55, -95);
        ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = c.body;
      ctx.beginPath(); this._legs(ctx, true, by); ctx.fill();
      ctx.fillStyle = c.nail;
      ctx.beginPath(); this._nails(ctx, by); ctx.fill();
      // knee wrinkles
      ctx.strokeStyle = c.shade;
      ctx.lineWidth = 0.8;
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.moveTo(24, -33 + by); ctx.quadraticCurveTo(32, -30 + by, 40, -33 + by);
      ctx.moveTo(25, -29 + by); ctx.quadraticCurveTo(32, -26.5 + by, 39, -29 + by);
      ctx.moveTo(-49, -33 + by); ctx.quadraticCurveTo(-40, -30 + by, -32, -33 + by);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // ---- head group: tilts about the neck
      ctx.save();
      ctx.translate(NECK[0], NECK[1] + by);
      ctx.rotate(this.headTilt);
      ctx.scale(this.headScale, this.headScale);
      ctx.translate(-NECK[0], -NECK[1]);

      // lower jaw
      ctx.fillStyle = c.shade;
      ctx.beginPath();
      ctx.moveTo(60, -68); ctx.quadraticCurveTo(70, -57, 81, -64); ctx.quadraticCurveTo(70, -65, 60, -68);
      ctx.closePath();
      ctx.fill();
      // far tusk
      if (!calf) {
        ctx.fillStyle = c.tuskFar;
        ctx.beginPath();
        ctx.moveTo(81, -74); ctx.bezierCurveTo(87, -61, 99, -55, 111, -62); ctx.bezierCurveTo(102, -60, 93, -63, 87, -76);
        ctx.closePath();
        ctx.fill();
      }
      this._trunk(ctx);
      // skull: broad face with a domed forehead
      ctx.fillStyle = c.body;
      ctx.beginPath();
      oval(ctx, 67, -84, 24, 26, -0.16);
      circle(ctx, 62, -99, 13.5);
      ctx.fill();
      // near tusk
      if (!calf) {
        ctx.fillStyle = c.tusk;
        ctx.beginPath();
        ctx.moveTo(76, -73); ctx.bezierCurveTo(82, -59, 95, -52, 108, -60); ctx.bezierCurveTo(98, -58, 89, -61, 83, -75);
        ctx.closePath();
        ctx.fill();
      }
      // eye with a heavy lid
      if (this.eyeClosed > 0) {
        ctx.strokeStyle = c.eye; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(70, -90); ctx.quadraticCurveTo(72.4, -88.6, 74.8, -90); ctx.stroke();
      } else {
        ctx.fillStyle = c.eye;
        ctx.beginPath(); oval(ctx, 72.4, -90.4, 2.1, 2.5, 0); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(72.6, -91.8, 1, 1);
      }
      ctx.strokeStyle = c.shade;
      ctx.lineWidth = 0.9;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(68, -94.6); ctx.quadraticCurveTo(72.6, -96.6, 77, -93.4);
      ctx.moveTo(69.4, -86.4); ctx.quadraticCurveTo(72.6, -85, 75.8, -86.6);
      ctx.stroke();
      ctx.globalAlpha = 1;

      // ear: a big African-elephant fan hinged behind the eye; `ear` swings it open
      const open = clamp(this.ear, -0.1, 1.1);
      ctx.save();
      ctx.translate(57, -90);
      ctx.scale(0.72 + 0.34 * open, 1 + 0.04 * open);
      ctx.fillStyle = c.ear;
      ctx.beginPath();
      ctx.moveTo(-1, -16);
      ctx.bezierCurveTo(-17, -29, -35, -15, -33, 6);
      ctx.bezierCurveTo(-32, 22, -23, 36, -11, 38);
      ctx.bezierCurveTo(-3, 38, 1, 28, 1, 16);
      ctx.bezierCurveTo(3, 6, 3, -6, -1, -16);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = c.earEdge;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.moveTo(-3, -15); ctx.bezierCurveTo(-17, -26, -32, -14, -30.5, 6); ctx.bezierCurveTo(-29.5, 20, -22, 33, -11, 35.4);
      ctx.stroke();
      ctx.strokeStyle = c.shade;
      ctx.lineWidth = 0.9;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(-4, -8); ctx.quadraticCurveTo(-16, 4, -13, 26);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();

      ctx.restore();
    }
  }

  // ------------------------------------------------------------------ Herd
  class Herd extends S.Group {
    constructor(world, members) {
      super(world, members, [
        { dx: 0, dt: 0 },
        { dx: -176, dt: 0.035 },
        { dx: -90, dt: 0.09 },         // the calf walks beside the matriarch, on the viewer's side
      ], 0.375);
      this.activity = 'travel';       // travel → approach → drink → travel
      this.thirst = 0.97;             // the herd arrives thirsty: its first drink comes early
      this.timer = 0;
      this.drinks = 0;
      this._pond = { exists: false, cell: 0, x: 0, y: 0, t: 0, rimRx: 0, rimRy: 0, rx: 0, ry: 0 };
      this.pondCell = null;
      world.bus.on('lightning:strike', () => {
        for (let i = 0; i < this.members.length; i++) this.members[i].onThunder();
      });
    }

    /** Assign each member a place on the far bank where its trunk reaches the water. */
    _planDrink(world, pond) {
      const v = world.view;
      const K = [0.44, -0.5, -0.03];                    // where along the pond each trunk goes in
      for (let i = 0; i < this.members.length; i++) {
        const m = this.members[i];
        const k = K[i % K.length];
        const tipX = pond.x + k * pond.rx;
        const edgeY = pond.y - pond.ry * Math.sqrt(Math.max(0.05, 1 - k * k));   // far edge of the water there
        const s = m.sizeMul * v.depthScale(v.depthOf(edgeY));                    // its scale when standing on the bank
        m.spotX = tipX - m.dipReachX * s;
        m.spotT = clamp(v.depthOf(edgeY + 3.5 - m.dipReachY * s), 0.26, 0.6);
        m.hasSpot = true;
      }
      this.pondCell = pond.cell;
    }

    update(dt, world) {
      super.update(dt, world);
      const eco = world.eco.elephant, v = world.view;
      this.spread = eco.spread;

      if (this.activity === 'travel') {
        this.thirst = Math.min(1.5, this.thirst + (dt / 26) * eco.thirstRate);
        if (this.thirst >= 1 && !this.alarmed && world.eco.twister < 0.3) {
          // is there a waterhole coming up, comfortably inside the view?
          const pond = world.terrain.findPond(this.leader.x + 20, this.leader.x + 330, world, this._pond);
          if (pond !== null) {
            const sx = pond.x - world.cam.x;
            if (sx > v.w * 0.3 && sx < v.w * 0.86) {
              this._planDrink(world, pond);
              this.activity = 'approach';
              this.timer = 0;
            }
          }
        }
      } else if (this.activity === 'approach') {
        this.timer += dt;
        // keep the spots glued to the (seasonally changing) water edge
        const pond = world.terrain.pondInCell(this.pondCell, world, this._pond);
        this._planDrink(world, pond);
        let ready = true;
        for (let i = 0; i < this.members.length; i++) if (!this.members[i].arrived) ready = false;
        if (this.alarmed) this._finish();
        else if (ready || this.timer > 12) { this.activity = 'drink'; this.timer = rand(7, 10); }
      } else {
        this.timer -= dt;
        const gone = this.leader.x - world.cam.x < v.w * 0.08;
        if (this.timer <= 0 || this.alarmed || gone) { this.drinks++; this._finish(); }
      }
    }

    _finish() {
      this.activity = 'travel';
      this.thirst = 0;
      for (let i = 0; i < this.members.length; i++) { this.members[i].hasSpot = false; this.members[i].arrived = false; }
    }
  }

  S.Elephant = Elephant;
  S.Herd = Herd;
})(window.Savanna = window.Savanna || {});
