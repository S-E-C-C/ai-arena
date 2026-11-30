/*
 * animals/leopard.js — a solitary, stealthy hunter that climbs trees.
 *
 * Real-world habits this models
 *  - Leopards are solitary. They never form groups, they walk low and quietly
 *    (the "stalk" state, with a crouched body), and they burst into short, very
 *    fast dashes (the "dash" state, leaving dust puffs behind).
 *  - They climb acacia trees to rest and to keep food safe (the "approach",
 *    "climb", "branch" and "descend" states). The climb is a simple vertical
 *    animation along the trunk; the leopard then lies along a branch.
 *  - Rain and snow make trunks slippery, so climbing becomes rarer (eco.climb).
 *
 * The tree is fixed in the scene, so the leopard uses the tree's x while it is in the
 * tree. Its lane changes to the tree's lane during the approach, so the feet meet the
 * trunk base exactly.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Animal, Art, Num, TAU } = NS;

  const COLORS = {
    main: '#e0b15b',
    light: '#f1cf8a',
    belly: '#c9913f',
    dark: '#8a5a22',
    rosette: '#3a2412',
  };

  class Leopard extends Animal {
    /**
     * @param {object} opts
     * @param {number} opts.x
     * @param {number} opts.lane
     * @param {Random} opts.rng
     */
    constructor(opts) {
      super({
        species: 'leopard',
        label: 'Leopard',
        x: opts.x,
        lane: opts.lane,
        rng: opts.rng,
        bodyHalf: 46,
        headTop: 40,
        stride: 20,
        speed: 13,
      });
      const rng = opts.rng;
      this.tree = null;
      this.climbT = 0;       // 0 on the ground .. 1 at the branch
      this.poseCrouch = 1;   // smoothed body pose
      this.dashDir = 1;
      this.dashTimer = 0;
      this.stalkTimer = rng.range(2, 4);
      this.branchTimer = 0;
      this.restTimer = 0;
      this.dustAcc = 0;

      // Rosette positions relative to the body centre, fixed for this leopard.
      this.rosettes = [];
      for (let i = 0; i < 14; i++) {
        this.rosettes.push([rng.range(-26, 24), rng.range(-8, 8)]);
      }
      this.setState('stalk');
    }

    setState(name) {
      super.setState(name);
      if (name === 'rest') this.setMood('sleep');
      else if (this.mood === 'sleep') this.setMood('');
    }

    /** Scared animals bolt. A leopard in a tree is safe there and does not move. */
    scare(fromX, duration) {
      if (this.climbT > 0) return;
      this.dashDir = this.x >= fromX ? 1 : -1;
      this.dashTimer = Math.max(1.2, duration * 0.6);
      this.setState('dash');
    }

    behave(dt, world, eco) {
      const s = world.s;
      const rng = world.rng;
      const track = world.track;

      // Pose target, blended smoothly: low when stalking, long when dashing, flat when lying.
      let crouchTarget = 1;
      if (this.state === 'dash') crouchTarget = 0;
      else if (this.state === 'rest') crouchTarget = 0.7;
      else if (this.state === 'approach') crouchTarget = 0.6;
      else if (this.state === 'branch') crouchTarget = 1;
      else if (this.climbT > 0) crouchTarget = 0.2;
      this.poseCrouch = Num.approach(this.poseCrouch, crouchTarget, 6, dt);

      switch (this.state) {
        case 'stalk': {
          this.vx = this.baseSpeed * s * eco.speed;
          this.stalkTimer -= dt;
          if (this.stalkTimer <= 0) this._decide(world, eco);
          return;
        }
        case 'dash': {
          this.vx = this.dashDir * 120 * s;
          this.dashTimer -= dt;
          // Dust kicked up by the paws.
          this.dustAcc += 12 * dt;
          while (this.dustAcc >= 1) {
            this.dustAcc -= 1;
            world.fx.spawnPuff(this.x - this.dashDir * 12 * s, this.y, 3 * s, 12 * s, -this.dashDir * 8 * s, 0.55);
          }
          if (this.dashTimer <= 0) {
            this.stalkTimer = rng.range(2.5, 4.5);
            this.setState('stalk');
          }
          return;
        }
        case 'approach': {
          const tree = this.tree;
          if (!tree) {
            this.setState('stalk');
            return;
          }
          this.lane = Num.approach(this.lane, tree.lane, 0.8, dt);
          const d = track.delta(this.x, tree.x);
          if (Math.abs(d) < 3 * s) {
            this.vx = 0;
            this.climbT = 0;
            this.setState('climb');
            return;
          }
          const v = Num.clamp(d * 1.3, -16 * s, 16 * s);
          this.vx = Math.abs(v) < 6 * s ? (d >= 0 ? 1 : -1) * 6 * s : v;
          return;
        }
        case 'climb': {
          const tree = this.tree;
          this.vx = 0;
          if (!tree) {
            this.setState('stalk');
            return;
          }
          this.x = tree.x; // the trunk is static, so the leopard stays on it
          this.climbT = Math.min(1, this.climbT + dt / 1.2);
          if (this.climbT >= 1) {
            this.branchTimer = rng.range(3, 5);
            this.setState('branch');
          }
          return;
        }
        case 'branch': {
          this.vx = 0;
          this.climbT = 1;
          if (this.tree) this.x = this.tree.x;
          this.branchTimer -= dt;
          if (this.branchTimer <= 0) this.setState('descend');
          return;
        }
        case 'descend': {
          this.vx = 0;
          if (this.tree) this.x = this.tree.x;
          this.climbT = Math.max(0, this.climbT - dt / 0.9);
          if (this.climbT <= 0) {
            this.tree = null;
            this.stalkTimer = rng.range(2, 3.5);
            this.setState('stalk');
          }
          return;
        }
        case 'rest': {
          this.vx = 0;
          this.restTimer -= dt;
          if (this.restTimer <= 0) {
            this.stalkTimer = rng.range(2, 3.5);
            this.setState('stalk');
          }
          return;
        }
        default:
          this.setState('stalk');
      }
    }

    /** Chooses what to do after a stalk. Trees are chosen only when they lie ahead. */
    _decide(world, eco) {
      const rng = world.rng;
      const tree = this._findTree(world);
      if (tree && rng.chance(0.5 * eco.climb)) {
        this.tree = tree;
        this.setState('approach');
        return;
      }
      if (rng.next() < 0.6) {
        this.dashDir = 1;
        this.dashTimer = rng.range(1.0, 1.5);
        this.setState('dash');
      } else {
        this.restTimer = rng.range(2.5, 4.5);
        this.setState('rest');
      }
    }

    /** Nearest climbable tree that lies ahead of the leopard, within 45% of the view width. */
    _findTree(world) {
      let best = null;
      let bestD = Infinity;
      const trees = world.trees;
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        if (!t.climbable) continue;
        const d = world.track.delta(this.x, t.x);
        if (d > 10 * world.s && d < 0.45 * world.W && d < bestD) {
          bestD = d;
          best = t;
        }
      }
      return best;
    }

    lieTarget() {
      return this.state === 'rest' ? 1 : 0;
    }

    /** Vertical or horizontal placement depends on whether the leopard is in a tree. */
    drawSelf(g, view) {
      const sc = this.scale;
      g.save();
      if (this.climbT > 0 && this.tree) {
        const tree = this.tree;
        const climbPx = tree.climbPx;
        if (this.state === 'branch') {
          // Lying on the branch.
          g.translate(tree.x, tree.y - climbPx);
          g.scale(sc, sc);
          this.drawBody(g, view, false);
        } else {
          // Climbing or descending: the body runs up the trunk with the head on top.
          g.translate(tree.x + 22 * sc, tree.y - this.climbT * climbPx);
          g.rotate(-Math.PI / 2);
          g.scale(sc, sc);
          this.drawBody(g, view, false);
        }
      } else {
        g.translate(this.x, this.y);
        g.scale(this.facing * sc, sc);
        this.drawBody(g, view, true);
      }
      g.restore();
      if (this.climbT === 0) this.drawMood(g, view);
    }

    drawBody(g, view, onGround) {
      const cr = this.poseCrouch;
      const st = this.state;
      const A = Num.clamp(this.moveAmt, 0, 1.4) * 0.9 * (1 - this.lie * 0.6);
      const ph = this.gait;
      const bodyY = Num.lerp(-27, -16, cr);
      const ry = Num.lerp(13, 11, cr);
      const headY = bodyY - Num.lerp(9, 4, cr);
      const footY = Num.lerp(0, -3, cr);
      const hipY = bodyY + 6;
      const lying = st === 'branch' || st === 'rest';

      if (onGround) Art.shadow(g, 42);

      // Legs (skipped while lying on a branch; they dangle instead).
      const leg = (hx, off, color) => {
        const p = ph + off;
        const stride = st === 'dash' ? 12 : 7;
        const sw = Math.sin(p) * stride * A;
        const lift = Math.max(0, -Math.cos(p)) * (st === 'dash' ? 7 : 4) * A;
        Art.limb(g, hx, hipY, hx + sw, footY - lift, 5, color);
      };
      if (!lying || !onGround) {
        leg(20, Math.PI, COLORS.dark);
        leg(-20, 0, COLORS.dark);
      }

      // Tail with a ringed tip.
      g.strokeStyle = COLORS.main;
      g.lineWidth = 4.5;
      g.lineCap = 'round';
      const tw = Math.sin(this.time * 2) * 3 * (1 - cr * 0.5);
      g.beginPath();
      g.moveTo(-30, bodyY - 2);
      g.quadraticCurveTo(-48, bodyY + 6 + tw, -60, bodyY - 2 + tw);
      g.stroke();
      g.strokeStyle = COLORS.rosette;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(-53, bodyY - 4 + tw);
      g.lineTo(-54, bodyY + 1 + tw);
      g.stroke();

      // Torso.
      Art.blob(g, 0, bodyY, 34, ry, 0, COLORS.main);
      Art.blob(g, 2, bodyY - ry * 0.45, 24, ry * 0.4, 0, COLORS.light);
      g.fillStyle = 'rgba(120,70,20,0.25)';
      g.beginPath();
      g.ellipse(0, bodyY + ry * 0.5, 22, ry * 0.35, 0, 0, TAU);
      g.fill();

      // Rosettes: one path with many small rings.
      g.strokeStyle = COLORS.rosette;
      g.lineWidth = 1.1;
      g.globalAlpha = 0.75;
      g.beginPath();
      for (let i = 0; i < this.rosettes.length; i++) {
        const rx = this.rosettes[i][0];
        const ry2 = bodyY + this.rosettes[i][1] * (ry / 13);
        g.moveTo(rx + 2.6, ry2);
        g.arc(rx, ry2, 2.6, 0, TAU);
      }
      g.stroke();
      g.globalAlpha = 1;

      // Near legs over the body.
      if (!lying || !onGround) {
        leg(20, 0, COLORS.main);
        leg(-20, Math.PI, COLORS.main);
      }

      // Neck, head, ears, eye and nose.
      Art.limb(g, 22, bodyY - 2, 34, headY, 12, COLORS.main);
      Art.blob(g, 38, headY, 13, 10.5, 0, COLORS.main);
      Art.blob(g, 46, headY + 3, 6, 4.5, 0, COLORS.light);
      Art.blob(g, 51, headY + 1, 2, 1.6, 0, '#2b1a10');
      Art.blob(g, 34, headY - 10, 4, 3.6, 0, COLORS.dark);
      Art.blob(g, 43, headY - 9, 4, 3.6, 0, COLORS.dark);
      Art.blob(g, 42, headY - 2, 2.4, 1.7, 0, '#f4d060');
      Art.blob(g, 42.5, headY - 2, 1, 1.4, 0, '#1a120a');
    }
  }

  NS.Leopard = Leopard;
})(window);
