/*
 * animals/lion.js — pride lions: group travel, slow patrols and shared naps.
 *
 * Real-world habits this models
 *  - Prides move together. The maned leader sets the pace and the lionesses
 *    follow with a spring-like cohesion (stiffness rises with eco.cluster, so
 *    they bunch up in the dry season and spread out in the wet season).
 *  - Lions patrol slowly, with occasional slow stretches, and rest for several
 *    seconds at a time. When the leader lies down, the followers lie down too.
 *  - Lions are startled by a tornado or a nearby strike and run briefly.
 *
 * Follower cohesion
 *  The desired position is `leader.x - gap` on the ring track, and the
 *  displacement uses track.delta(), the signed shortest distance around the loop.
 *  A follower that crosses the wrap point therefore sees the leader as just
 *  ahead of it, and no special case is needed.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Animal, Art, Num, TAU } = NS;

  const COATS = [
    { main: '#d9a05e', light: '#eec27f', dark: '#a86f36', tuft: '#5a3a1d', mane: '#5b3a1d', muzzle: '#f3dcaa', nose: '#3a2516' },
    { main: '#cf9550', light: '#e6b47a', dark: '#9c6330', tuft: '#4d321a', mane: '#6a4324', muzzle: '#efd6a0', nose: '#3a2516' },
    { main: '#e0ad6e', light: '#f4cf98', dark: '#b07e45', tuft: '#5f4120', mane: '#7a5130', muzzle: '#f7e2b8', nose: '#3a2516' },
  ];

  class Lion extends Animal {
    /**
     * @param {object} opts
     * @param {number} opts.x
     * @param {number} opts.lane
     * @param {boolean} [opts.maned]       the pride's male
     * @param {Lion}    [opts.leader]      omit for the leader itself
     * @param {number}  [opts.gapUnits]    distance behind the leader, in units
     * @param {number}  [opts.coat]        coat palette index
     * @param {Random}  opts.rng
     */
    constructor(opts) {
      super({
        species: 'lion',
        label: 'Lion',
        x: opts.x,
        lane: opts.lane,
        rng: opts.rng,
        bodyHalf: 56,
        headTop: 66,
        stride: 22,
        speed: 15,
      });
      this.maned = !!opts.maned;
      this.leader = opts.leader || null;
      this.gapUnits = opts.gapUnits || 0;
      this.coatColors = COATS[(opts.coat || 0) % COATS.length];
      this.restTimer = 0;
      this.slowTimer = 0;
      this.syncTimer = 0;
      this.setState('patrol');
    }

    setState(name) {
      super.setState(name);
      if (name === 'rest') this.setMood('sleep');
      else if (this.mood === 'sleep') this.setMood('');
    }

    behave(dt, world, eco) {
      const s = world.s;
      const rng = world.rng;

      if (this.state === 'flee') {
        this.vx = this.fleeDir * 46 * s * eco.speed;
        this.fleeTimer -= dt;
        if (this.fleeTimer <= 0) this.setState('patrol');
        return;
      }

      if (this.state === 'rest') {
        this.vx = 0;
        this.restTimer -= dt;
        if (this.restTimer <= 0) this.setState('patrol');
        return;
      }

      if (this.leader) {
        const leader = this.leader;
        // Shared nap: after the leader has been resting for a moment, follow it down.
        if (leader.state === 'rest') {
          if (this.syncTimer <= 0) this.syncTimer = rng.range(0.2, 0.9);
          this.syncTimer -= dt;
          if (this.syncTimer <= 0) {
            this.restTimer = Math.max(0.6, leader.restTimer);
            this.setState('rest');
            this.vx = 0;
            return;
          }
        } else {
          this.syncTimer = 0;
        }
        // Spring-like cohesion. Stiffer when the pride is clustering (dry season, snow).
        const want = leader.x - this.gapUnits * s;
        const d = world.track.delta(this.x, want);
        const k = Num.lerp(0.6, 2.4, eco.cluster);
        const corr = Num.clamp(d * k, -14 * s, 14 * s);
        this.vx = leader.vx + corr;
        return;
      }

      // Pride leader: patrols at a steady pace, sometimes slowly, and naps now and then.
      if (this.slowTimer <= 0 && rng.chance(0.25 * dt)) this.slowTimer = rng.range(2.5, 4.5);
      this.slowTimer -= dt;
      const pace = this.slowTimer > 0 ? 0.5 : 1;
      this.vx = this.baseSpeed * s * eco.speed * pace;
      if (rng.chance(eco.rest * dt)) {
        this.restTimer = rng.range(3.5, 7);
        this.setState('rest');
        this.vx = 0;
      }
    }

    lieTarget() {
      return this.state === 'rest' ? 1 : 0;
    }

    drawBody(g) {
      const L = this.lie;
      const A = this.moveAmt * (1 - L); // walk amplitude fades out while lying
      const ph = this.gait;
      const c = this.coatColors;
      const bodyY = Num.lerp(-38, -25, L);
      const bodyRY = Num.lerp(18, 13, L);
      const headX = Num.lerp(38, 40, L);
      const headY = Num.lerp(-56, -30, L) + (A > 0.05 ? Math.sin(ph * 2) * 0.6 : 0);
      const hipY = bodyY + 6;
      const footBase = Num.lerp(0, -4, L);

      Art.shadow(g, 54);

      const leg = (hx, off, color) => {
        const p = ph + off;
        const sw = Math.sin(p) * 9 * A;
        const lift = Math.max(0, -Math.cos(p)) * 6 * A;
        Art.limb(g, hx, hipY, hx + sw, footBase - lift, 7.5, color);
      };
      // Far legs first (darker), so the body overlaps them.
      leg(22, Math.PI, c.dark);
      leg(-26, 0, c.dark);

      // Tail with a dark tuft, swaying gently.
      const tw = Math.sin(this.time * 2.2) * 3 * (1 - L);
      g.strokeStyle = c.dark;
      g.lineWidth = 4;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(-36, bodyY - 2);
      g.quadraticCurveTo(-56, bodyY + 8 + tw, -64, bodyY - 8 + tw * 0.5);
      g.stroke();
      Art.blob(g, -64, bodyY - 8 + tw * 0.5, 4.5, 5.5, 0, c.tuft);

      // Torso with a highlight and a belly shade.
      Art.blob(g, 0, bodyY, 40, bodyRY, 0, c.main);
      Art.blob(g, 2, bodyY - bodyRY * 0.35, 30, bodyRY * 0.45, 0, c.light);
      g.fillStyle = 'rgba(90,55,20,0.22)';
      g.beginPath();
      g.ellipse(0, bodyY + bodyRY * 0.55, 30, bodyRY * 0.35, 0, 0, TAU);
      g.fill();

      // Near legs.
      leg(22, 0, c.main);
      leg(-26, Math.PI, c.main);

      // Mane sits behind the head.
      if (this.maned) {
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * TAU + Math.sin(this.time * 0.6 + i) * 0.05;
          Art.blob(g, headX - 3 + Math.cos(a) * 13, headY + 2 + Math.sin(a) * 12, 9.5, 9, 0, c.mane);
        }
      }

      // Head: skull, muzzle, nose, ear and eye.
      Art.blob(g, headX, headY, 15, 14, 0, c.main);
      Art.blob(g, headX + 9, headY + 6, 9, 6.5, 0, c.muzzle);
      Art.blob(g, headX + 15, headY + 3, 2.6, 2.1, 0, c.nose);
      Art.blob(g, headX - 5, headY - 13, 4.6, 4.2, 0, c.dark);
      Art.blob(g, headX + 4, headY - 3, 1.8, 1.8, 0, '#1d1308');
    }
  }

  NS.Lion = Lion;
})(window);
