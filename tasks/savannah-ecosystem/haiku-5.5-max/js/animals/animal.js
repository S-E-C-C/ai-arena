/*
 * animals/animal.js — base class shared by Lion, Elephant and Leopard.
 *
 * Coordinates
 *  - x  : screen x of the body centre, a coordinate on the ring Track.
 *         Walking past the right edge wraps seamlessly to the left edge.
 *  - y  : feet line, derived from `lane` (0 = far away, 1 = close to the viewer).
 *  - scale: pixels per drawing unit = viewport scale * depth * sizeMul.
 *           Drawings are authored in "units" with the feet at (0, 0), facing +x.
 *
 * Template method
 *  update(dt, world, eco) runs the species-specific behave() (sets vx and the
 *  state machine), then integrates position on the ring, updates depth and
 *  scale, and advances the gait. Subclasses only implement behave(), lieTarget()
 *  and drawBody().
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num, TAU } = NS;

  /** Drawing primitives in unit space. */
  const Art = {
    limb(g, x1, y1, x2, y2, width, color) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    },
    blob(g, x, y, rx, ry, rot, color) {
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(x, y, rx, ry, rot, 0, TAU);
      g.fill();
    },
    shadow(g, rx) {
      g.fillStyle = 'rgba(28,18,6,0.24)';
      g.beginPath();
      g.ellipse(0, 0, rx, rx * 0.13, 0, 0, TAU);
      g.fill();
    },
  };

  let nextId = 1;

  class Animal {
    /**
     * @param {object} opts
     * @param {string} opts.species
     * @param {string} opts.label
     * @param {number} opts.x          initial ring coordinate
     * @param {number} opts.lane       depth 0..1
     * @param {number} opts.bodyHalf   half body length in units (used for lightning safety)
     * @param {number} opts.headTop    height of the head in units (mood bubble position)
     * @param {number} opts.stride     stride length in units (controls the gait rate)
     * @param {number} opts.speed      patrol speed in px per second at scale 1
     * @param {number} [opts.sizeMul]  size multiplier (calves are smaller)
     * @param {Random} opts.rng
     */
    constructor(opts) {
      this.id = nextId++;
      this.species = opts.species;
      this.label = opts.label;
      this.x = opts.x || 0;
      this.lane = Num.clamp(opts.lane ?? 0.6, 0, 1);
      this.y = 0;
      this.depth = 1;
      this.sizeMul = opts.sizeMul ?? 1;
      this.scale = 1;
      this.vx = 0;
      this.facing = 1;
      this.moveAmt = 0;
      this.gait = opts.rng ? opts.rng.range(0, TAU) : 0;
      this.lie = 0;
      this.state = 'idle';
      this.stateTime = 0;
      this.mood = '';
      this.moodTimer = 0;
      this.fleeTimer = 0;
      this.fleeDir = 1;
      this.scareCooldown = 0;
      this.bodyHalf = opts.bodyHalf ?? 50;
      this.headTop = opts.headTop ?? 70;
      this.stride = opts.stride ?? 24;
      this.baseSpeed = opts.speed ?? 15;
      this.time = 0;
    }

    /** Half the body width in px. The lightning safe-zone uses this value. */
    get hitHalf() {
      return this.bodyHalf * this.scale;
    }

    setState(name) {
      this.state = name;
      this.stateTime = 0;
    }

    setMood(name, duration = Infinity) {
      this.mood = name;
      this.moodTimer = duration;
    }

    /** Startled: run away from `fromX` for `duration` seconds. Never harms the animal. */
    scare(fromX, duration) {
      this.fleeTimer = duration;
      this.fleeDir = this.x >= fromX ? 1 : -1;
      this.setState('flee');
      this.setMood('alert', duration);
    }

    /**
     * @param {number} dt
     * @param {object} world  {track, s, laneToY(), depthScale(), waterhole, trees, fx, rng, W, H, yH, animals}
     * @param {object} eco    ecology parameters for this frame
     */
    update(dt, world, eco) {
      this.time += dt;
      this.stateTime += dt;
      if (this.scareCooldown > 0) this.scareCooldown -= dt;
      if (this.moodTimer !== Infinity && this.mood) {
        this.moodTimer -= dt;
        if (this.moodTimer <= 0) {
          this.mood = '';
          this.moodTimer = 0;
        }
      }

      this.behave(dt, world, eco);

      this.x = world.track.wrap(this.x + this.vx * dt);
      this.y = world.laneToY(this.lane);
      this.depth = world.depthScale(this.lane);
      this.scale = world.s * this.depth * this.sizeMul;
      if (Math.abs(this.vx) > 0.5) this.facing = this.vx > 0 ? 1 : -1;
      this.moveAmt = Num.clamp(Math.abs(this.vx) / Math.max(1, this.baseSpeed * world.s), 0, 1.6);
      // Gait phase advances by distance walked, so it looks right at any size or speed.
      this.gait += ((Math.abs(this.vx) * dt) / Math.max(1, this.stride * this.scale)) * TAU;
      this.lie = Num.approach(this.lie, this.lieTarget(), 5, dt);
    }

    /* Overridden by species */
    behave() {}
    lieTarget() {
      return 0;
    }
    drawBody() {}

    /**
     * Depth-sorted render pass. Feet at (x, y); the drawing itself is in units.
     */
    drawSelf(g, view) {
      g.save();
      g.translate(this.x, this.y);
      g.scale(this.facing * this.scale, this.scale);
      this.drawBody(g, view);
      g.restore();
      this.drawMood(g, view);
    }

    /** Small bubble above the head: z (sleeping), ! (alarmed), drop (thirsty), * (cold). */
    drawMood(g, view) {
      if (!this.mood) return;
      const sc = this.scale;
      const r = Math.max(7, 9 * view.s);
      const cx = this.x + this.facing * 4 * sc;
      const cy = this.y - this.headTop * sc - r * 1.6;
      g.save();
      g.fillStyle = 'rgba(255,250,240,0.94)';
      g.beginPath();
      g.arc(cx, cy, r, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(cx - 2, cy + r - 1);
      g.lineTo(cx - 3, cy + r + 4);
      g.lineTo(cx + 3, cy + r - 1);
      g.fill();
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      switch (this.mood) {
        case 'sleep':
          g.fillStyle = '#34457a';
          g.font = `italic bold ${Math.round(r * 1.15)}px system-ui, sans-serif`;
          g.fillText('z', cx, cy + 0.5);
          break;
        case 'alert':
          g.fillStyle = '#d6432b';
          g.font = `bold ${Math.round(r * 1.5)}px system-ui, sans-serif`;
          g.fillText('!', cx, cy + 0.5);
          break;
        case 'thirst':
          g.fillStyle = '#2f7fcc';
          g.beginPath();
          g.moveTo(cx, cy - r * 0.7);
          g.quadraticCurveTo(cx + r * 0.7, cy + r * 0.1, cx, cy + r * 0.55);
          g.quadraticCurveTo(cx - r * 0.7, cy + r * 0.1, cx, cy - r * 0.7);
          g.fill();
          break;
        case 'cold':
          g.fillStyle = '#3d78b8';
          g.font = `bold ${Math.round(r * 1.3)}px system-ui, sans-serif`;
          g.fillText('*', cx, cy + 0.5);
          break;
        default:
          break;
      }
      g.restore();
    }
  }

  NS.Animal = Animal;
  NS.Art = Art;
})(window);
