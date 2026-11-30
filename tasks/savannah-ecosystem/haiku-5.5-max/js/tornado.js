/*
 * tornado.js — the tornado weather: a funnel that chases the nearest animal.
 *
 * CHASE ALGORITHM
 *  - Target: the animal with the smallest horizontal distance to the funnel.
 *    The target is re-evaluated every 0.6 s rather than every frame. That avoids
 *    flip-flopping between two animals that are at similar distances.
 *  - Speed: the funnel is deliberately slower than the animals. Its maximum
 *    horizontal speed is 7.5 * scale * eco.speed, while lions patrol at about
 *    15 * scale. It closes the gap by accelerating towards the target
 *    (proportional control, desired vx = clamp(0.7 * dx)) and by letting resting
 *    or grazing animals stop. Animals do not get hurt; the funnel only startles
 *    them. Fleeing animals outrun it and the chase carries on.
 *  - Meander: a slow sinusoid is added to vx so the path looks organic.
 *  - Scare: when the funnel reaches an animal (within 46 px horizontally and close
 *    vertically), that animal flees for 2.4 s. A 3.5 s cooldown stops
 *    re-triggering on the same animal.
 *
 * LIFECYCLE
 *  setWanted(true)  -> the funnel grows in from the right edge (strength 0 -> 1).
 *  setWanted(false) -> strength decays; the funnel is detached, so its debris
 *                      falls to the ground and is recycled by the pool.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num, TAU } = NS;

  class Tornado {
    constructor() {
      this.wanted = false;  // weather requests a tornado
      this.active = false;  // exists in the scene (strength > 0 or still wanted)
      this.strength = 0;    // 0..1 visibility / size
      this.attached = false;// funnel still touches the ground and lifts debris
      this.x = 0;
      this.y = 0;
      this.vx = 0;
      this.height = 0;      // funnel height in px (scaled with strength)
      this.rb = 8;          // radius at the ground
      this.rt = 30;         // radius at the top
      this.target = null;
      this.retargetTimer = 0;
      this.time = 0;
      this.emitAcc = 0;
      this.puffAcc = 0;
      this.depthY = 0;      // used for depth sorting with the animals
    }

    /** Radius of the funnel at height h above the ground. Wider at the top. */
    radiusAt(h) {
      const t = Num.clamp(h / Math.max(1, this.height), 0, 1);
      return this.rb + (this.rt - this.rb) * Math.pow(t, 1.2);
    }

    setWanted(on) {
      this.wanted = on;
    }

    get visible() {
      return this.active && this.strength > 0.02;
    }

    /**
     * @param {number} dt
     * @param {object} view    {W, H, s, yH, rng, fx}
     * @param {Animal[]} animals
     * @param {object} eco     behaviour parameters (eco.speed)
     */
    update(dt, view, animals, eco) {
      const s = view.s;
      this.time += dt;
      this.strength = Num.approach(this.strength, this.wanted ? 1 : 0, this.wanted ? 1.2 : 0.7, dt);

      if (this.wanted && !this.active) {
        this.active = true;
        this.x = view.W + 60 * s;
        this.y = view.yH + (view.H - view.yH) * 0.72;
        this.vx = 0;
        this.target = null;
      }
      if (!this.wanted && this.strength < 0.02) {
        this.active = false;
        this.strength = 0;
      }
      this.attached = this.active && this.wanted && this.strength > 0.35;
      this.depthY = this.y;
      if (!this.active) return;

      this.height = view.H * 0.55 * this.strength;
      this.rb = 8 * s;
      this.rt = 30 * s;

      // Choose the nearest animal (re-evaluated every 0.6 s).
      this.retargetTimer -= dt;
      if (this.retargetTimer <= 0 || !this.target) {
        this.retargetTimer = 0.6;
        let best = null;
        let bestD = Infinity;
        for (let i = 0; i < animals.length; i++) {
          const d = Math.abs(animals[i].x - this.x);
          if (d < bestD) {
            bestD = d;
            best = animals[i];
          }
        }
        this.target = best;
      }

      // Chase: proportional steering with a speed cap slower than the animals.
      if (this.target) {
        const dx = this.target.x - this.x;
        const maxSpeed = 7.5 * s * eco.speed;
        const want = Num.clamp(dx * 0.7, -maxSpeed, maxSpeed);
        this.vx = Num.approach(this.vx, want, 2, dt);
        this.y = Num.approach(this.y, this.target.y, 0.8, dt); // follow the target's depth lane
      }
      this.vx += Math.sin(this.time * 0.9) * 2 * s * dt; // meander
      this.x = Num.clamp(this.x + this.vx * dt, -40 * s, view.W + 40 * s);
      this.depthY = this.y;

      // Scare any animal the funnel reaches (never harms it).
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        if (a.scareCooldown > 0) continue;
        if (Math.abs(a.x - this.x) < 46 * s && Math.abs(a.y - this.y) < 16 * s) {
          a.scare(this.x, 2.4);
          a.scareCooldown = 3.5;
        }
      }

      if (!this.attached) return;
      const rng = view.rng;
      const fx = view.fx;

      // Debris lifted by the funnel. The count scales with strength.
      this.emitAcc += 55 * this.strength * dt;
      while (this.emitAcc >= 1) {
        this.emitAcc -= 1;
        fx.spawnDebris(
          0,
          rng.range(0, TAU),
          rng.range(0.75, 1.2),
          rng.range(110, 190) * s,
          rng.range(2.2, 3.4),
          rng.int(0, 3),
          rng.range(2.5, 4.5) * (rng.chance(0.5) ? 1 : -1),
          rng.range(1.2, 2.6) * s
        );
      }
      // Dust kicked up at the base.
      this.puffAcc += 6 * dt;
      while (this.puffAcc >= 1) {
        this.puffAcc -= 1;
        fx.spawnPuff(this.x + rng.range(-14, 14) * s, this.y, rng.range(4, 7) * s, 10 * s, rng.range(-20, 20) * s, 0.8);
      }
    }

    /** Funnel body, cloud cap and base dust. Drawn in the depth-sorted pass. */
    draw(g, view) {
      if (!this.visible) return;
      const s = view.s;
      const k = this.strength;
      const x = this.x;
      const y = this.y;
      const H = this.height;
      const pal = view.pal;

      // Base dust cloud.
      g.fillStyle = NS.rgb(pal.dust, (0.3 * k).toFixed(3));
      g.beginPath();
      g.ellipse(x, y, 30 * s, 8 * s, 0, 0, TAU);
      g.fill();

      // Funnel silhouette with a gentle wobble that grows towards the top.
      const steps = 10;
      const wob = (h) => Math.sin(this.time * 4 + h * 0.05) * 2.5 * s * (h / Math.max(1, H));
      g.beginPath();
      for (let i = 0; i <= steps; i++) {
        const h = (i / steps) * H;
        const r = this.radiusAt(h);
        const px = x - r + wob(h);
        if (i === 0) g.moveTo(px, y - h);
        else g.lineTo(px, y - h);
      }
      for (let i = steps; i >= 0; i--) {
        const h = (i / steps) * H;
        const r = this.radiusAt(h);
        g.lineTo(x + r + wob(h), y - h);
      }
      g.closePath();
      g.fillStyle = `rgba(66,62,58,${(0.82 * k).toFixed(3)})`;
      g.fill();

      // Lighter inner band for volume.
      g.beginPath();
      for (let i = 0; i <= steps; i++) {
        const h = (i / steps) * H;
        const r = this.radiusAt(h) * 0.45;
        const px = x - r + wob(h);
        if (i === 0) g.moveTo(px, y - h);
        else g.lineTo(px, y - h);
      }
      for (let i = steps; i >= 0; i--) {
        const h = (i / steps) * H;
        const r = this.radiusAt(h) * 0.45;
        g.lineTo(x + r + wob(h), y - h);
      }
      g.closePath();
      g.fillStyle = `rgba(170,160,146,${(0.22 * k).toFixed(3)})`;
      g.fill();

      // Dark cloud cap that connects the funnel to the sky.
      g.fillStyle = `rgba(52,50,56,${(0.9 * k).toFixed(3)})`;
      g.beginPath();
      g.ellipse(x, y - H, this.rt * 1.7, 9 * s, 0, 0, TAU);
      g.fill();
    }
  }

  NS.Tornado = Tornado;
})(window);
