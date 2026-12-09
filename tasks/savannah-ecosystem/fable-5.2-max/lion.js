/**
 * lion.js — Lion + Pride.
 *
 * Habits modelled:
 *   • lions move as a pride: a leader patrols slowly, the others keep
 *     formation slots behind it (the cub stays near a lioness);
 *   • every so often the whole pride lies down for a rest — some sleep, some
 *     keep watch.  Naps are long and frequent in the dry season, short and
 *     rare in the wet season, and nobody lies down in rain, snow or storms;
 *   • rain makes them sulk (head low, slower, tighter), snow makes them
 *     shiver and bunch up, thunder startles them into a trot and a tornado
 *     sends the whole pride running.
 */
(function (S) {
  'use strict';
  const { TAU, lerp, rand, chance, limb, circle, oval, wrapDelta } = S.utils;

  // Rig description in local units (origin = ground under the body centre, facing +x, y up is negative).
  //   joint   shoulder / hip position          len    [upper, lower] bone lengths
  //   r       limb radii: joint, elbow/knee, ankle, paw end
  //   bend    IK side (+1 elbow back, −1 knee forward)
  //   home    paw x when standing              ankle  [dx, dy, roll] wrist / hock relative to the paw
  //   lie*    paw / ankle targets when lying (sphinx pose)
  const SHAPE = {
    pivot: [-4, -38],
    fore: { joint: [29, -37], len: [16, 16], r: [7.6, 5.6, 4, 3.7], bend: 1, home: 26, ankle: [0.5, -7, 1.5], lieFoot: 57.5, lieFar: -5, lieAnkle: [-6.5, -0.4] },
    hind: { joint: [-31, -42], len: [16, 15.5], r: [11.5, 6.4, 3.9, 3.6], bend: -1, home: -31, ankle: [-3, -13, 4], lieFoot: -12, lieFar: 4, lieAnkle: [-11, -0.5] },
    paw: [5.6, 3.1],
    stride: 24, lift: 6, duty: 0.62,
    runStride: 36, runLift: 11, runDuty: 0.42,
    phases: [0.25, 0.75, 0, 0.5],        // near-fore, far-fore, near-hind, far-hind: lateral-sequence walk
    runPhases: [0, 0.12, 0.5, 0.62],     // gallop: fore pair, then hind pair
    lieDrop: 20, crouchDrop: 8,
    head: [46, -60], headR: 10.5,
  };

  const hexAll = S.animalUtil.hexAll;
  const COLORS = {
    male: hexAll({
      body: '#cf9a4c', far: '#aa7b39', belly: '#edd29b', muzzle: '#f4e3bb', nose: '#3a2418', ear: '#8c5c36',
      mane: '#7a4822', maneDark: '#54301a', maneLight: '#ab6f33', tuft: '#4a2c16', eye: '#241509', line: '#8f6630',
    }),
    female: hexAll({
      body: '#d9ab5f', far: '#b88a45', belly: '#f1d9a8', muzzle: '#f6e6c0', nose: '#3a2418', ear: '#9a6a40',
      mane: '#7a4822', maneDark: '#54301a', maneLight: '#ab6f33', tuft: '#5a3a1e', eye: '#241509', line: '#9c7438',
    }),
    cub: hexAll({
      body: '#e2b873', far: '#c39a5b', belly: '#f5e2b8', muzzle: '#f8ebcb', nose: '#3a2418', ear: '#a87848',
      mane: '#7a4822', maneDark: '#54301a', maneLight: '#ab6f33', tuft: '#8a6238', eye: '#241509', line: '#b48a4c',
    }),
  };
  const LABELS = { male: 'Lion ♂', female: 'Lioness ♀', cub: 'Lion cub' };

  // ------------------------------------------------------------------ states
  const STATES = {
    /** Patrol: the leader sets the pace, followers hold their formation slot. */
    walk: {
      enter(a) { a.goal.lie = 0; a.goal.sleep = 0; },
      update(a, dt) {
        const w = a.world, eco = w.eco.lion, g = a.group;
        if (a.senseTornado(dt, w)) { a.fsm.set('flee'); return; }
        a.facing = 1;
        const jumpy = a.startle > 0;
        const base = a.walkSpeed * eco.speed * (jumpy ? 1.45 : 1);
        let target = g.leader === a ? base : a.followSpeed(w, base);
        // wet-season cubs frolic around their slot
        const play = a.role === 'cub' ? w.eco.wet * w.eco.fair : 0;
        if (play > 0.3) {
          target += Math.sin(a.clock * 1.4) * 15 * play;
          a.pose.hop = Math.abs(Math.sin(a.clock * 5.2)) * 4 * play * a.moveBlend;
        } else {
          a.pose.hop = 0;
        }
        a.goal.run = jumpy ? 0.4 : 0;
        a.goal.headLow = eco.headLow;
        a.goal.crouch = 0;
        a.advance(dt, a.cautionSpeed(w, target), 70);
        a.seekDepth(dt, g.slotT(a.slot), 0.035);

        if (w.eco.snow > 0.5) a.setMood('cold');
        else if (jumpy) a.setMood('alert');
        else if (w.eco.rain > 0.4) a.setMood('grumpy');
        else if (play > 0.5) a.setMood('playful');
        else a.setMood('calm');

        // the pride has decided to rest: lie down once in position (or after a short wait)
        if (a.wantRest) {
          a.restDelay -= dt;
          const inSlot = g.leader === a || Math.abs(wrapDelta(g.slotX(a.slot) - a.x, w.loopLength)) < 16;
          if (a.restDelay <= 0 && (inSlot || a.restDelay < -2.5)) a.fsm.set('settle');
        }
      },
    },
    /** Lying down. */
    settle: {
      enter(a) { a.goal.lie = 1; a.goal.run = 0; a.goal.headLow = 0; a.pose.hop = 0; },
      update(a, dt) {
        a.advance(dt, 0, 110);
        if (!a.wantRest || a.senseTornado(dt, a.world)) { a.fsm.set('rise'); return; }
        if (a.pose.lie >= 1) a.fsm.set('rest');
      },
    },
    /** Resting: sleepers put their head on their paws, the others keep watch. */
    rest: {
      enter(a) {
        a.sleeper = chance(a.role === 'male' ? 0.8 : 0.5);
        a.goal.sleep = a.sleeper ? 1 : 0;
        a.setMood(a.sleeper ? 'sleepy' : 'calm');
      },
      update(a, dt) {
        a.advance(dt, 0, 110);
        if (a.startle > 0) a.goal.sleep = 0;            // thunder: heads come up
        if (a.senseTornado(dt, a.world)) { a.fsm.set('rise'); return; }
        if (!a.wantRest) {
          a.wakeDelay -= dt;
          if (a.wakeDelay <= 0) a.fsm.set('rise');
        }
      },
      exit(a) { a.goal.sleep = 0; if (a.mood === 'sleepy') a.setMood('calm'); },
    },
    /** Getting up. */
    rise: {
      enter(a) { a.goal.lie = 0; a.goal.sleep = 0; },
      update(a, dt) {
        a.advance(dt, 0, 110);
        a.senseTornado(dt, a.world);
        if (a.pose.lie <= 0.02) a.fsm.set(a.fear > 0 ? 'flee' : 'walk');
      },
    },
    /** Tornado nearby: gallop away from it (the whole pride shares the alarm). */
    flee: {
      enter(a) { a.setMood('scared'); a.goal.lie = 0; a.goal.run = 1; a.goal.headLow = 0.2; a.pose.hop = 0; },
      update(a, dt) {
        const w = a.world;
        if (!a.senseTornado(dt, w)) { a.facing = 1; a.fsm.set('walk'); return; }
        a.facing = a.fleeDir;
        a.advance(dt, a.fleeSpeed * (0.92 + 0.08 * Math.sin(a.clock * 3 + a.id)), 190);
        // veer away from the funnel in depth as well
        const T = w.weather.tornado;
        a.seekDepth(dt, a.t + (a.y >= T.y ? 0.3 : -0.3), 0.05);
      },
      exit(a) { a.goal.run = 0; a.setMood('alert'); },
    },
  };

  // ------------------------------------------------------------------ Lion
  class Lion extends S.BigCat {
    constructor(world, opts) {
      super(world, opts);
      this.species = 'lion';
      this.role = (opts && opts.role) || 'female';
      this.kindLabel = LABELS[this.role];
      this.shape = SHAPE;
      this.baseColors = COLORS[this.role];
      this.sizeMul = this.role === 'male' ? 1.02 : this.role === 'female' ? 0.92 : 0.52;
      this.headScale = this.role === 'cub' ? 1.34 : this.role === 'female' ? 0.93 : 1;
      this.walkSpeed = 38;
      this.fleeSpeed = this.role === 'cub' ? 96 : 90;
      this.maxSpeed = 100;
      this.halfLen = 46; this.height = 78; this.reachFront = 18; this.reachBack = 30;
      this.moodX = 44; this.moodY = this.role === 'male' ? 84 : 78;
      this.wantRest = false;
      this.restDelay = 0;
      this.wakeDelay = 0;
      this.sleeper = false;
      this.fsm = new S.StateMachine(this, STATES, 'walk');
    }

    onThunder() {
      this.startle = 3;
      if (this.fear <= 0 && this.mood !== 'scared') this.setMood('alert');
    }

    describe() {
      const names = { walk: 'patrolling', settle: 'lying down', rest: this.sleeper ? 'sleeping' : 'keeping watch', rise: 'getting up', flee: 'fleeing the tornado' };
      return names[this.fsm.name] + ' · mood: ' + this.mood;
    }

    moodAnchorY() {
      // the bubble follows the head when the lion lies down
      return this.y - (this.moodY - this.pose.lie * 24 - this.pose.sleep * 26) * this.scale;
    }

    updateBounds(world) {
      super.updateBounds(world);
      this.bounds.minY = this.y - (this.height - this.pose.lie * 22) * this.scale;
    }

    // ---------------------------------------------------------------- drawing
    _torso(ctx) {
      ctx.moveTo(22, -57);
      ctx.bezierCurveTo(8, -55, -16, -58, -33, -54);
      ctx.bezierCurveTo(-41, -52, -44, -44, -41, -36);
      ctx.bezierCurveTo(-39, -29, -34, -26, -28, -26);
      ctx.bezierCurveTo(-14, -26, 2, -21, 18, -21);
      ctx.bezierCurveTo(27, -21, 33, -27, 34, -37);
      ctx.bezierCurveTo(35, -47, 30, -56, 22, -57);
      ctx.closePath();
    }

    _belly(ctx) {
      ctx.moveTo(-28, -26);
      ctx.bezierCurveTo(-14, -26, 2, -21, 18, -21);
      ctx.bezierCurveTo(24, -21, 29, -24, 31, -30);
      ctx.bezierCurveTo(20, -26, 4, -27.5, -10, -30.5);
      ctx.bezierCurveTo(-18, -32, -24, -30, -28, -26);
      ctx.closePath();
    }

    _tail(ctx, by) {
      const P = this.pose, c = this.col;
      const rx = -40, ry = -45 + by;
      const sw = Math.sin(this.tailSwish), sw2 = Math.sin(this.tailSwish * 0.63 + 1);
      // three tail shapes blended by pose: hanging (walk), streaming (run), on the ground (lying)
      const run = P.run * (1 - P.lie), lie = P.lie;
      let x1 = -12, y1 = 3, x2 = -21, y2 = 25, x3 = -31 + sw * 4, y3 = 19 + sw2 * 2.5;
      x1 = lerp(x1, -16, run); y1 = lerp(y1, -5, run);
      x2 = lerp(x2, -32, run); y2 = lerp(y2, -3, run);
      x3 = lerp(x3, -46, run); y3 = lerp(y3, -11 + sw * 5, run);
      const ground = -2.5 - ry;
      x1 = lerp(x1, -13, lie); y1 = lerp(y1, ground * 0.55, lie);
      x2 = lerp(x2, -25, lie); y2 = lerp(y2, ground + 1, lie);
      x3 = lerp(x3, -38 + sw * 3, lie); y3 = lerp(y3, ground - 1.5 + sw2 * 2.5, lie);
      ctx.strokeStyle = c.body;
      ctx.lineCap = 'round';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.bezierCurveTo(rx + x1, ry + y1, rx + x2, ry + y2, rx + x3, ry + y3);
      ctx.stroke();
      // dark tuft
      ctx.fillStyle = c.tuft;
      ctx.beginPath();
      oval(ctx, rx + x3, ry + y3, this.role === 'cub' ? 3 : 4.6, this.role === 'cub' ? 2.3 : 3.1, Math.atan2(y3 - y2, x3 - x2));
      ctx.fill();
    }

    _head(ctx, by) {
      const sh = this.shape, P = this.pose, c = this.col, male = this.role === 'male', cub = this.role === 'cub';
      // head position: alert → lowered (bad weather) → resting on the fore paws (sleep)
      let hx = sh.head[0] + P.headLow * 5;
      let hy = sh.head[1] + by + P.headLow * 11 + Math.sin(this.gait * TAU * 2 + 1) * 0.9 * this.moveBlend;
      hx = lerp(hx, sh.head[0] + 9, P.sleep);
      hy = lerp(hy, -9.5, P.sleep);
      const tilt = P.headLow * 0.22 + P.sleep * 0.24 + P.flinch * 0.15;
      const nx = 24, ny = -45 + by;                    // neck root on the shoulders
      const hs = this.headScale;

      // neck
      ctx.fillStyle = c.body;
      ctx.beginPath();
      limb(ctx, nx, ny, male ? 13 : 11.5, hx - 3 * hs, hy + 2 * hs, 9 * hs);
      ctx.fill();

      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(tilt);
      ctx.scale(hs, hs);

      if (male) {
        // mane: dark outer mass with a scalloped edge, lighter ruff around the face.
        // `d` tucks the chest part of the mane in when the head rests on the ground.
        const d = 1 - P.sleep * 0.72, dr = 0.5 + 0.5 * d;
        ctx.fillStyle = c.maneDark;
        ctx.beginPath();
        circle(ctx, -9, 3, 16); circle(ctx, -4, -6, 12.6); circle(ctx, -13, 12 * d, 12.6 * dr); circle(ctx, -7, 17 * d, 10 * dr);
        circle(ctx, -21, -3, 6); circle(ctx, -23, 8 * d, 6.2); circle(ctx, -14, -13.5, 5.6); circle(ctx, 1.5, -13, 5.4);
        circle(ctx, -19, 20 * d, 6.2 * dr); circle(ctx, -4, 24 * d, 5.2 * dr);
        ctx.fill();
        ctx.fillStyle = c.mane;
        ctx.beginPath();
        circle(ctx, -6, 3, 14); circle(ctx, -8, 13 * d, 10 * dr); circle(ctx, -3, -6, 9.5);
        ctx.fill();
        ctx.fillStyle = c.maneLight;
        ctx.beginPath();
        circle(ctx, -2.5, 1.5, 12.4); circle(ctx, -4, 10.5 * d, 7.6 * dr);
        ctx.fill();
      }

      // ears (flatten backwards when frightened or soaked); the far ear peeks out behind the near one
      const earX = -6 - P.earBack * 2.2, earY = -9.4 + P.earBack * 2;
      ctx.fillStyle = c.far;
      ctx.beginPath(); circle(ctx, earX + 6.4, earY - 0.6, cub ? 4.4 : 3.8); ctx.fill();
      ctx.fillStyle = c.body;
      ctx.beginPath(); circle(ctx, earX, earY, cub ? 4.8 : 4.2); ctx.fill();
      ctx.fillStyle = c.ear;
      ctx.beginPath(); circle(ctx, earX + 0.6, earY + 0.6, cub ? 2.8 : 2.3); ctx.fill();

      // skull + muzzle
      ctx.fillStyle = c.body;
      ctx.beginPath();
      circle(ctx, 0, 0, 10.5);
      oval(ctx, cub ? 7.6 : 9, 3.2, cub ? 6.4 : 7.4, 5.8, 0);
      ctx.fill();
      ctx.fillStyle = c.muzzle;
      ctx.beginPath();
      oval(ctx, cub ? 8.6 : 10.2, 4.8, cub ? 5.2 : 6, 4.2, 0);
      ctx.fill();
      // nose and mouth
      const tipX = cub ? 13 : 15.4;
      ctx.fillStyle = c.nose;
      ctx.beginPath();
      ctx.moveTo(tipX - 2, 0.2); ctx.lineTo(tipX + 1.2, 0.9); ctx.lineTo(tipX - 0.9, 3.3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = c.nose;
      ctx.lineWidth = 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tipX - 0.9, 3.3); ctx.quadraticCurveTo(tipX - 1.6, 6.4, tipX - 6, 6.6);
      ctx.stroke();
      // eye
      if (P.sleep > 0.5 || this.eyeClosed > 0) {
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(1.8, -2.2); ctx.quadraticCurveTo(3.4, -1.2, 5, -2.2); ctx.stroke();
      } else {
        ctx.fillStyle = c.eye;
        ctx.beginPath(); oval(ctx, 3.4, -2.6, 1.5, 1.75, 0); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(3.5, -3.5, 0.8, 0.8);
        // brow: gives the adults a slightly stern look
        ctx.strokeStyle = c.line;
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(1, -4.9); ctx.lineTo(6, -4.4 + (this.mood === 'grumpy' ? 0.9 : 0)); ctx.stroke();
      }
      ctx.restore();
    }

    render(ctx, world) {
      const sh = this.shape, P = this.pose, c = this.col;
      const by = this._bodyDrop();
      // cold: a quick shiver
      const shiver = world.eco.snow > 0.4 ? Math.sin(this.clock * 46) * 0.45 * world.eco.snow : 0;
      if (shiver !== 0) ctx.translate(shiver, 0);

      this._tail(ctx, by);

      ctx.fillStyle = c.far;
      ctx.beginPath(); this._legs(ctx, false, by); ctx.fill();

      // torso (pitched about the body centre when galloping)
      ctx.save();
      ctx.translate(sh.pivot[0], sh.pivot[1] + by);
      ctx.rotate(P.pitch);
      ctx.translate(-sh.pivot[0], -sh.pivot[1]);
      ctx.fillStyle = c.body;
      ctx.beginPath(); this._torso(ctx); ctx.fill();
      ctx.fillStyle = c.belly;
      ctx.beginPath(); this._belly(ctx); ctx.fill();
      if (this.role === 'cub') {
        // faint rosettes that lion cubs keep for their first months
        ctx.fillStyle = c.far;
        ctx.beginPath();
        circle(ctx, -22, -44, 1.6); circle(ctx, -12, -48, 1.5); circle(ctx, -2, -45, 1.6); circle(ctx, 8, -49, 1.4);
        circle(ctx, -17, -37, 1.4); circle(ctx, -6, -38, 1.5); circle(ctx, 5, -40, 1.4);
        ctx.fill();
      }
      const snow = world.weather.fx.snowCover;
      if (snow > 0.08) {
        ctx.strokeStyle = 'rgba(255,255,255,' + (snow * 0.85).toFixed(3) + ')';
        ctx.lineWidth = 2.4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(18, -56.4); ctx.bezierCurveTo(6, -54.6, -16, -57.6, -31, -54.2); ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = c.body;
      ctx.beginPath(); this._legs(ctx, true, by); ctx.fill();
      // shoulder and haunch contours
      ctx.strokeStyle = c.line;
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(21, -51 + by); ctx.quadraticCurveTo(15, -38 + by, 20, -27 + by);
      ctx.moveTo(-21, -52 + by); ctx.quadraticCurveTo(-14, -41 + by, -20, -31 + by);
      ctx.stroke();
      ctx.globalAlpha = 1;

      this._head(ctx, by);
    }
  }

  // ------------------------------------------------------------------ Pride
  class Pride extends S.Group {
    constructor(world, members) {
      super(world, members, [
        { dx: 0, dt: 0 },
        { dx: -94, dt: 0.055 },
        { dx: -176, dt: -0.04 },
        { dx: -132, dt: 0.115 },     // the cub trots beside the first lioness
      ], 0.665);
      this.activity = 'patrol';
      this.restTimer = rand(3.2, 4.6);      // the first nap comes early so the habit is seen right away
      this.restLeft = 0;
      this.thunder = 0;
      world.bus.on('lightning:strike', () => {
        this.thunder = 2;
        for (let i = 0; i < this.members.length; i++) this.members[i].onThunder();
      });
    }

    update(dt, world) {
      super.update(dt, world);
      const eco = world.eco.lion, v = world.view;
      this.spread = eco.spread;
      if (this.thunder > 0) this.thunder -= dt;
      const sx = this.leader.x - world.cam.x;

      if (this.activity === 'patrol') {
        this.restTimer -= dt;
        // rest only where the whole pride is in view, and only in fair weather
        if (this.restTimer <= 0 && eco.canRest && !this.alarmed && this.thunder <= 0 && sx > v.w * 0.32 && sx < v.w * 0.8) {
          this.activity = 'rest';
          this.restLeft = eco.restFor * rand(0.85, 1.2);
          for (let i = 0; i < this.members.length; i++) {
            const m = this.members[i];
            m.wantRest = true;
            m.restDelay = i * rand(0.25, 0.6) + (m.role === 'cub' ? 1.6 : 0);   // cubs settle last
          }
        }
      } else {
        this.restLeft -= dt;
        if (this.restLeft <= 0 || !eco.canRest || this.alarmed || this.thunder > 0 || sx < v.w * 0.1) {
          this.activity = 'patrol';
          this.restTimer = eco.restEvery * rand(0.8, 1.25);
          for (let i = 0; i < this.members.length; i++) {
            this.members[i].wantRest = false;
            this.members[i].wakeDelay = i * rand(0.2, 0.5);
          }
        }
      }
    }
  }

  S.Lion = Lion;
  S.Pride = Pride;
})(window.Savanna = window.Savanna || {});
