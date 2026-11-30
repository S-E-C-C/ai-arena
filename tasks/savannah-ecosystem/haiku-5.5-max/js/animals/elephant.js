/*
 * animals/elephant.js — a slow herd with a calf that visits the waterhole.
 *
 * Real-world habits this models
 *  - Elephants walk slowly and in a family group. The calf stays close to its mother.
 *  - Elephants drink often in the dry season. When the waterhole is free and an
 *    elephant is close enough, it approaches (thirst bubble), stops at the water,
 *    lowers its trunk and sprays. Only one animal can use the water at a time.
 *  - They lift their trunks now and then (greeting, sniffing the air, trumpeting).
 *  - When startled they run for a short distance.
 *
 * States: walk, approach, drink, trunk, rest, flee.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Animal, Art, Num, TAU } = NS;

  /** Bezier point helper (no allocation: writes into an out array). */
  function bezier(out, p0, p1, p2, p3, t) {
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    out[0] = a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0];
    out[1] = a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1];
    return out;
  }

  class Elephant extends Animal {
    /**
     * @param {object} opts
     * @param {number}  opts.x
     * @param {number}  opts.lane
     * @param {boolean} [opts.calf]        smaller, follows `leader`
     * @param {Elephant} [opts.leader]     mother, for a calf
     * @param {number}  [opts.gapUnits]    distance behind the leader, in units
     * @param {Random}  opts.rng
     */
    constructor(opts) {
      super({
        species: 'elephant',
        label: opts.calf ? 'Elephant calf' : 'Elephant',
        x: opts.x,
        lane: opts.lane,
        rng: opts.rng,
        bodyHalf: 100,
        headTop: 150,
        stride: 40,
        speed: 9,
        sizeMul: opts.calf ? 0.62 : 1,
      });
      this.calf = !!opts.calf;
      this.leader = opts.leader || null;
      this.gapUnits = opts.gapUnits || 0;
      this.trunkLift = 0;     // 0 hanging .. 1 raised
      this.trunkTarget = 0;
      this.drinkPose = 0;     // 0 .. 1 blend into the drinking pose
      this.drinkTimer = 0;
      this.trunkTimer = 0;
      this.restTimer = 0;
      this.sprayAcc = 0;
      this.splashAcc = 0;
      this.cool = opts.rng ? opts.rng.range(4, 10) : 6;
      this.wh = null;         // waterhole reference while drinking
      this.setState('walk');
    }

    /** A startled elephant leaves the water at once, so the waterhole is never stuck. */
    scare(fromX, duration) {
      if (this.wh && this.wh.occupant === this) this.wh.occupant = null;
      super.scare(fromX, duration);
    }

    setState(name) {
      super.setState(name);
      if (name === 'approach') this.setMood('thirst');
      else if (name === 'trunk') this.setMood('alert', 1.2);
      else if (this.mood === 'thirst' || this.mood === 'alert') this.setMood('');
    }

    behave(dt, world, eco) {
      const s = world.s;
      const rng = world.rng;
      const track = world.track;
      const wh = world.waterhole;
      this.wh = wh;
      this.cool -= dt;
      this.trunkLift = Num.approach(this.trunkLift, this.trunkTarget, 4, dt);
      this.drinkPose = Num.approach(this.drinkPose, this.state === 'drink' ? 1 : 0, 3, dt);
      const base = this.baseSpeed * s;

      switch (this.state) {
        case 'flee': {
          this.vx = this.fleeDir * 38 * s * eco.speed;
          this.trunkTarget = 1; // trumpets while running
          this.fleeTimer -= dt;
          if (this.fleeTimer <= 0) {
            this.trunkTarget = 0;
            this.setState('walk');
          }
          return;
        }
        case 'trunk': {
          this.vx = 0;
          this.trunkTarget = 1;
          this.trunkTimer -= dt;
          if (this.trunkTimer <= 0) {
            this.trunkTarget = 0;
            this.setState('walk');
          }
          return;
        }
        case 'rest': {
          this.vx = 0;
          this.trunkTarget = 0;
          this.restTimer -= dt;
          if (this.restTimer <= 0) this.setState('walk');
          return;
        }
        case 'approach': {
          if (!wh) {
            this.setState('walk');
            return;
          }
          const d = track.delta(this.x, wh.x);
          if (Math.abs(d) < 5 * s) {
            if (!wh.occupant) {
              wh.occupant = this;
              this.setState('drink');
              this.drinkTimer = rng.range(4, 6.5);
            } else {
              this.setState('walk'); // the water is taken: carry on
              this.cool = rng.range(4, 8);
            }
            this.vx = 0;
            return;
          }
          // Walk to the water with a minimum speed so the approach never stalls.
          let v = Num.clamp(d * 1.2, -base * 1.5, base * 1.5);
          if (Math.abs(v) < 4 * s) v = (d >= 0 ? 1 : -1) * 4 * s;
          this.vx = v;
          this.trunkTarget = 0;
          return;
        }
        case 'drink': {
          this.vx = 0;
          this.trunkTarget = 0;
          this.drinkTimer -= dt;
          if (this.drinkPose > 0.6) this._emitWater(world, dt);
          if (this.drinkTimer <= 0) {
            if (wh && wh.occupant === this) wh.occupant = null;
            this.cool = rng.range(14, 26) * (1.2 - eco.drink * 0.4);
            this.setState('walk');
          }
          return;
        }
        default:
          break;
      }

      // Walking. The calf follows its mother; the mother leads the herd.
      if (this.leader) {
        const m = this.leader;
        const want = m.x - this.gapUnits * s;
        const d = track.delta(this.x, want);
        if (m.state === 'drink' || m.state === 'rest' || m.state === 'trunk') {
          this.vx = Num.clamp(d * 2, -10 * s, 10 * s);
        } else {
          this.vx = m.vx + Num.clamp(d * 1.6, -8 * s, 8 * s);
        }
        return;
      }

      this.vx = base * eco.speed * 0.9;
      if (wh && !wh.occupant && this.cool <= 0 && Math.abs(track.delta(this.x, wh.x)) < 0.5 * world.W && rng.chance(eco.drink * dt * 0.35)) {
        this.setState('approach');
        return;
      }
      if (rng.chance(eco.action * dt)) {
        this.trunkTimer = rng.range(1.0, 1.6);
        this.setState('trunk');
        this.vx = 0;
        return;
      }
      if (rng.chance(eco.rest * 0.5 * dt)) {
        this.restTimer = rng.range(4, 7);
        this.setState('rest');
        this.vx = 0;
      }
    }

    /** Spray and ripples from the trunk tip while drinking. */
    _emitWater(world, dt) {
      const s = world.s;
      const rng = world.rng;
      const fx = world.fx;
      const tip = this.trunkTip();
      const wx = this.x + this.facing * tip[0] * this.scale;
      const wy = this.y + tip[1] * this.scale;
      this.sprayAcc += 10 * dt;
      while (this.sprayAcc >= 1) {
        this.sprayAcc -= 1;
        fx.spawnSpray(wx, wy, rng.range(-45, 45) * s, rng.range(-190, -120) * s, this.y + 3 * s);
      }
      this.splashAcc += 2.5 * dt;
      while (this.splashAcc >= 1) {
        this.splashAcc -= 1;
        fx.spawnSplash(wx, this.y + 2 * s, 9 * s, 0.4);
      }
    }

    /** Trunk tip in unit space, blended between hanging, raised and drinking. */
    trunkTip() {
      const lift = this.trunkLift;
      const dp = this.drinkPose;
      let x = Num.lerp(118, 108, lift);
      let y = Num.lerp(-30, -150, lift);
      x = Num.lerp(x, 124, dp);
      y = Num.lerp(y, -5, dp);
      return [x, y];
    }

    lieTarget() {
      return this.state === 'rest' ? 0.35 : 0;
    }

    drawBody(g) {
      const A = this.moveAmt * (1 - this.lie);
      const ph = this.gait;
      const calf = this.calf;
      const skin = calf ? '#9c948d' : '#8a837c';
      const shade = calf ? '#857d76' : '#746d66';
      const light = calf ? '#b3aca5' : '#9f9790';
      const earColor = calf ? '#8f8680' : '#7c746d';
      const earInner = '#b99f96';

      Art.shadow(g, calf ? 56 : 92);

      // Legs: far pair first, then near. Each has a round foot.
      const leg = (hx, off, color) => {
        const p = ph + off;
        const sw = Math.sin(p) * 8 * A;
        const lift = Math.max(0, -Math.cos(p)) * 4 * A;
        Art.limb(g, hx, -46, hx + sw, -8 - lift, 22, color);
        Art.blob(g, hx + sw, -5 - lift, 15, 7, 0, shade);
      };
      leg(-54, Math.PI, shade);
      leg(42, 0, shade);
      leg(-54, 0, skin);
      leg(42, Math.PI, skin);

      // Tail with a bristled tip.
      g.strokeStyle = shade;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(-80, -96);
      g.quadraticCurveTo(-92, -70, -90 + Math.sin(this.time * 2) * 3, -40);
      g.stroke();
      Art.blob(g, -90, -38, 4, 8, 0, shade);

      // Body and back highlight.
      Art.blob(g, -6, -84, 78, 52, 0, skin);
      g.fillStyle = 'rgba(60,50,44,0.18)';
      g.beginPath();
      g.ellipse(-6, -66, 66, 24, 0, 0, TAU);
      g.fill();
      Art.blob(g, -8, -112, 50, 14, 0, light);

      // Ear, flapping gently (faster and wider when fleeing).
      const fast = this.state === 'flee' ? 0.22 : 0;
      const flap = Math.sin(this.time * (2.1 + fast * 10)) * (0.12 + fast);
      g.save();
      g.translate(42, -96);
      g.rotate(-0.12 + flap);
      Art.blob(g, 0, 0, 32, 40, 0, earColor);
      Art.blob(g, 4, 2, 20, 28, 0, earInner);
      g.restore();

      // Head and forehead dome.
      Art.blob(g, 66, -102, 36, 42, 0, skin);
      Art.blob(g, 58, -124, 26, 18, 0, skin);
      Art.blob(g, 80, -112, 3.2, 3.2, 0, '#1c1714');

      // Tusks (adults only).
      if (!calf) {
        g.strokeStyle = '#efe6cc';
        g.lineWidth = 3.5;
        g.beginPath();
        g.moveTo(84, -88);
        g.quadraticCurveTo(102, -84, 106, -74);
        g.stroke();
      }

      // Trunk: a chain of circles that tapers along a cubic Bezier curve.
      const tip = this.trunkTip();
      const p0 = [84, -90];
      const p1 = [104, Num.lerp(-74, -120, this.trunkLift)];
      const p2 = [tip[0] + 6, Num.lerp(tip[1] - 26, tip[1], this.trunkLift)];
      const p3 = [tip[0], tip[1]];
      const pt = [0, 0];
      g.fillStyle = shade;
      g.beginPath();
      for (let i = 0; i <= 10; i++) {
        bezier(pt, p0, p1, p2, p3, i / 10);
        const r = Num.lerp(9.5, 3.6, i / 10);
        g.moveTo(pt[0] + r, pt[1]);
        g.arc(pt[0], pt[1], r, 0, TAU);
      }
      g.fill();
      // Nostril dot at the tip.
      Art.blob(g, tip[0] - 1, tip[1] - 1, 1.2, 1.2, 0, '#2b2420');
    }
  }

  NS.Elephant = Elephant;
})(window);
