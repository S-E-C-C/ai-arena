/**
 * lightning.js — thunderstorm bolts that are guaranteed never to hit an animal.
 *
 * ── LIGHTNING SAFE-ZONE ALGORITHM ────────────────────────────────────────────
 * Run from scratch for every strike, using the animals' live positions:
 *
 *  0. DEPTH     An impact depth on the ground is drawn first.  The bolt will
 *               run from the clouds down to that screen-Y and no further.
 *  1. PROJECT   Every animal exposes a world-space bounding box that follows
 *               its real pose (lying, raised trunk, climbing or resting in a
 *               tree).  Animals whose whole box lies below the impact line
 *               (they stand nearer to the viewer) cannot be crossed and are
 *               skipped; every other box is projected onto the X axis and
 *               widened into a "danger interval":
 *                   [minX − PAD − reachBack ,  maxX + PAD + reachForward]
 *               where reach = |velocity| · boltLifetime + maxSpeed · reaction,
 *               i.e. everywhere the animal could possibly get to while the
 *               bolt is still visible — even if the thunder makes it bolt.
 *  2. SORT      Intervals are insertion-sorted by their left edge (n ≈ 9,
 *               no allocation).
 *  3. SWEEP     One left→right pass merges overlapping intervals; each hole
 *               between merged intervals that is wider than MIN_GAP becomes
 *               a "safe corridor".
 *  4. PICK      A corridor is chosen with probability ∝ its width and the
 *               strike X is sampled inside it, away from the corridor walls.
 *  5. BUILD     The jagged bolt and all of its branches are generated with
 *               every vertex clamped to the corridor, so the whole polyline —
 *               not just the impact point — stays clear of every animal.
 *  6. VERIFY    As an independent proof, every bolt segment is tested against
 *               every padded animal box (Liang–Barsky).  A failing bolt is
 *               discarded and replaced by harmless cloud-to-cloud lightning.
 *               The same test is repeated each frame while the bolt is alive.
 *  7. FALLBACK  Steps 0–4 are retried for up to three depths (the last one on
 *               the far plain, which few animals can block).  If there is
 *               still no corridor, the strike becomes sheet lightning inside
 *               the cloud deck, far above the ground.
 * ─────────────────────────────────────────────────────────────────────────────
 */
(function (S) {
  'use strict';
  const { TAU, clamp, lerp, rand, randInt, chance, segmentHitsRect } = S.utils;

  const MAX_POINTS = 28;
  const MAX_BRANCHES = 5;
  const BRANCH_POINTS = 8;
  const BOLT_LIFE = 0.46;       // seconds a bolt stays visible
  const SAFE_PAD = 24;          // clearance kept around every animal (world units)
  const REACTION = 0.25;        // seconds of full-speed sprint budgeted for each animal
  const MIN_GAP = 46;           // narrowest corridor a bolt may use
  const EDGE_PAD = 12;          // keep strikes off the very edge of the view
  const WALL_INSET = 16;        // preferred distance between strike point and corridor walls
  const MAX_INTERVALS = 32;

  /**
   * One pooled bolt.  Vertices are stored relative to `ox` (the camera x at
   * the moment of the strike) so they stay small, float32-exact numbers.
   */
  class Bolt {
    constructor() {
      this.active = false;
      this.cloud = false;       // true = cloud-to-cloud (never reaches the ground)
      this.life = 0;
      this.maxLife = BOLT_LIFE;
      this.ox = 0;
      this.n = 0;
      this.pts = new Float32Array(MAX_POINTS * 2);
      this.branches = [];
      for (let i = 0; i < MAX_BRANCHES; i++) this.branches.push(new Float32Array(BRANCH_POINTS * 2));
      this.branchN = new Uint8Array(MAX_BRANCHES);
      this.branchCount = 0;
      this.x = 0;               // world x of the impact point
      this.groundY = 0; this.topY = 0;
      this.width = 1;
    }
  }

  class LightningSystem {
    constructor(bus, particles) {
      this.bus = bus;
      this.particles = particles;
      this.bolts = [new Bolt(), new Bolt(), new Bolt()];   // tiny pool, reused forever
      this.scorches = [];
      for (let i = 0; i < 6; i++) this.scorches.push({ x: 0, y: 0, life: 1, maxLife: 1, size: 1 });
      this.timer = 2;
      this.flash = 0;
      // statistics (shown in the debug overlay, asserted by the test-suite)
      this.groundStrikes = 0;
      this.cloudStrikes = 0;
      this.aborted = 0;
      // last safe-zone computation (world-space X ranges), kept for the debug visualisation
      this.intervals = new Float64Array(MAX_INTERVALS * 2);
      this.intervalCount = 0;
      this.gaps = new Float64Array((MAX_INTERVALS + 1) * 2);
      this.gapCount = 0;
      this.lastStrikeX = NaN;
      this.debugAge = 99;
    }

    /** Called when a thunderstorm starts so the first strike comes quickly. */
    arm() { this.timer = rand(0.9, 1.5); }

    update(dt, world) {
      const storm = world.weather.def.lightning > 0;
      this.flash = Math.max(0, this.flash - dt * 3.4);
      this.debugAge += dt;

      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i];
        if (!b.active) continue;
        b.life += dt;
        if (b.life >= b.maxLife) { b.active = false; continue; }
        // Step 6 (continuous): if any animal ever came near a live bolt, the bolt is removed at once.
        if (this._boltTouchesAnimal(b, world.animals, 4)) { b.active = false; this.aborted++; }
      }
      for (let i = 0; i < this.scorches.length; i++) {
        const s = this.scorches[i];
        if (s.life < s.maxLife) s.life += dt;
      }

      if (storm) {
        this.timer -= dt;
        if (this.timer <= 0) {
          this.strike(world);
          this.timer = chance(0.24) ? rand(0.22, 0.5) : rand(2.2, 5);
        }
      } else if (this.timer < 1) {
        this.timer = 1;
      }
    }

    _freeBolt() {
      for (let i = 0; i < this.bolts.length; i++) if (!this.bolts[i].active) return this.bolts[i];
      return null;
    }

    /**
     * Steps 1–4 of the safe-zone algorithm.  Fills `this.intervals` / `this.gaps`
     * (world-space X ranges) and returns the index of the chosen corridor or −1.
     */
    computeSafeGaps(world, groundY) {
      const v = world.view, camX = world.cam.x, animals = world.animals;
      const iv = this.intervals, gaps = this.gaps;
      const left = camX + EDGE_PAD, right = camX + v.w - EDGE_PAD;
      let n = 0;

      // 1) danger interval of every animal the bolt could reach
      for (let i = 0; i < animals.length && n < MAX_INTERVALS; i++) {
        const a = animals[i], b = a.bounds;
        // The bolt stops at groundY.  An animal whose whole (padded) box lies below that line —
        // i.e. it stands nearer to the viewer than the impact point — cannot be crossed by it.
        if (b.minY - SAFE_PAD > groundY) continue;
        // reach: full sprint budget in the direction it faces, a shorter one behind it
        const fwd = a.maxSpeed * REACTION + Math.abs(a.vx) * BOLT_LIFE, back = a.maxSpeed * REACTION * 0.5;
        const lo = b.minX - SAFE_PAD - (a.facing < 0 ? fwd : back);
        const hi = b.maxX + SAFE_PAD + (a.facing < 0 ? back : fwd);
        if (hi < left || lo > right) continue;      // completely off-screen
        iv[n * 2] = lo < left ? left : lo;
        iv[n * 2 + 1] = hi > right ? right : hi;
        n++;
      }
      // 2) insertion sort by left edge
      for (let i = 1; i < n; i++) {
        const lo = iv[i * 2], hi = iv[i * 2 + 1];
        let j = i - 1;
        while (j >= 0 && iv[j * 2] > lo) { iv[j * 2 + 2] = iv[j * 2]; iv[j * 2 + 3] = iv[j * 2 + 1]; j--; }
        iv[j * 2 + 2] = lo; iv[j * 2 + 3] = hi;
      }
      this.intervalCount = n;

      // 3) sweep: merge overlaps, collect the holes in between
      let g = 0, cursor = left, total = 0;
      for (let i = 0; i < n; i++) {
        const lo = iv[i * 2], hi = iv[i * 2 + 1];
        if (lo - cursor >= MIN_GAP) { gaps[g * 2] = cursor; gaps[g * 2 + 1] = lo; total += lo - cursor; g++; }
        if (hi > cursor) cursor = hi;
      }
      if (right - cursor >= MIN_GAP) { gaps[g * 2] = cursor; gaps[g * 2 + 1] = right; total += right - cursor; g++; }
      this.gapCount = g;
      this.debugAge = 0;
      if (g === 0) return -1;

      // 4) width-weighted random choice
      let r = Math.random() * total;
      for (let i = 0; i < g; i++) {
        r -= gaps[i * 2 + 1] - gaps[i * 2];
        if (r <= 0) return i;
      }
      return g - 1;
    }

    /** Fire one lightning strike right now. */
    strike(world) {
      const bolt = this._freeBolt();
      if (bolt === null) return;
      const v = world.view;
      // Pick the impact depth first, then look for a corridor at that depth.  Up to three
      // depths are tried; the last one is far-away ground, which few animals can block.
      let gap = -1, t = 0, groundY = 0;
      for (let attempt = 0; attempt < 3 && gap < 0; attempt++) {
        t = attempt < 2 ? rand(0.1, 0.93) : rand(0.07, 0.24);
        groundY = v.groundY(t);
        gap = this.computeSafeGaps(world, groundY);
      }
      let ground = gap >= 0 && !chance(0.15); // a few strikes are sheet lightning for variety

      if (ground) {
        const lo = this.gaps[gap * 2], hi = this.gaps[gap * 2 + 1];
        const inset = Math.min((hi - lo) * 0.5 - 2, WALL_INSET);
        const x = lerp(lo + inset, hi - inset, Math.random());
        this._buildGroundBolt(bolt, x, groundY, lo + 3, hi - 3, world);
        bolt.width = 0.75 + 0.55 * t;
        // 6) independent verification against the real boxes
        if (this._boltTouchesAnimal(bolt, world.animals, SAFE_PAD * 0.5)) {
          bolt.branchCount = 0;
          if (this._boltTouchesAnimal(bolt, world.animals, SAFE_PAD * 0.5)) { ground = false; this.aborted++; }
        }
      }

      if (ground) {
        bolt.cloud = false;
        bolt.active = true; bolt.life = 0; bolt.maxLife = BOLT_LIFE;
        this.groundStrikes++;
        this.lastStrikeX = bolt.x;
        this.flash = 1;
        this.particles.emitSparks(bolt.x, bolt.groundY, 16, bolt.groundY);
        this.particles.emitDust(bolt.x, bolt.groundY, 4, 7, 1, 1.3);
        this._addScorch(bolt.x, bolt.groundY, 9 * bolt.width);
        this.bus.emit('lightning:strike', { x: bolt.x, y: bolt.groundY, ground: true });
      } else {
        // 7) fallback / variety: cloud-to-cloud discharge high above the plain
        this._buildCloudBolt(bolt, world);
        if (this._boltTouchesAnimal(bolt, world.animals, SAFE_PAD)) return; // cannot happen (the deck is far above), but never draw it if it did
        bolt.cloud = true;
        bolt.active = true; bolt.life = 0; bolt.maxLife = BOLT_LIFE * 0.8;
        this.cloudStrikes++;
        this.lastStrikeX = NaN;
        this.flash = Math.max(this.flash, 0.62);
        this.bus.emit('lightning:strike', { x: bolt.x, y: bolt.topY, ground: false });
      }
    }

    /** Step 5: jagged polyline from the cloud deck to (x, groundY), clamped to the corridor [lo, hi] (world x). */
    _buildGroundBolt(bolt, x, groundY, lo, hi, world) {
      const pts = bolt.pts, ox = world.cam.x;
      const topY = world.view.horizon * rand(0.03, 0.14);
      const segs = 16 + randInt(0, MAX_POINTS - 18);
      const startX = clamp(x + rand(-70, 70), lo, hi);
      bolt.ox = ox;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const amp = (1 - u) * 24 + 3;                 // jitter shrinks towards the impact point
        let px = lerp(startX, x, Math.pow(u, 0.8));
        if (i > 0 && i < segs) px += rand(-amp, amp);
        pts[i * 2] = clamp(px, lo, hi) - ox;          // never leave the safe corridor
        pts[i * 2 + 1] = lerp(topY, groundY, u) + (i > 0 && i < segs ? rand(-4, 4) : 0);
      }
      bolt.n = segs + 1;
      bolt.x = pts[segs * 2] + ox;
      bolt.groundY = groundY;
      bolt.topY = topY;
      // side branches: also clamped to the corridor, and they stop well above the ground
      bolt.branchCount = 0;
      for (let i = 3; i < segs - 4 && bolt.branchCount < MAX_BRANCHES; i++) {
        if (!chance(0.22)) continue;
        const br = bolt.branches[bolt.branchCount];
        const dir = chance(0.5) ? -1 : 1;
        let bx = pts[i * 2] + ox, by = pts[i * 2 + 1];
        br[0] = bx - ox; br[1] = by;
        let count = 1;
        const want = randInt(3, BRANCH_POINTS - 1);
        for (let k = 1; k <= want; k++) {
          bx = clamp(bx + dir * rand(5, 19), lo, hi);
          by += rand(8, 20);
          if (by > groundY - 34) break;
          br[k * 2] = bx - ox; br[k * 2 + 1] = by;
          count++;
        }
        if (count >= 3) { bolt.branchN[bolt.branchCount] = count; bolt.branchCount++; }
      }
    }

    _buildCloudBolt(bolt, world) {
      const v = world.view, pts = bolt.pts, ox = world.cam.x;
      const dir = chance(0.5) ? 1 : -1;
      const segs = 12 + randInt(0, 8);
      let x = v.w * rand(0.2, 0.8);
      let y = v.horizon * rand(0.06, 0.2);
      const yMin = v.horizon * 0.02, yMax = v.horizon * 0.3;
      bolt.ox = ox;
      bolt.x = x + ox; bolt.topY = y; bolt.groundY = y;
      for (let i = 0; i <= segs; i++) {
        pts[i * 2] = x; pts[i * 2 + 1] = y;
        x += dir * rand(8, 24);
        y = clamp(y + rand(-9, 10), yMin, yMax);
      }
      bolt.n = segs + 1;
      bolt.branchCount = 0;
      bolt.width = 0.8;
    }

    /** Step 6: does any segment of the bolt intersect any animal's box grown by `pad`? */
    _boltTouchesAnimal(bolt, animals, pad) {
      const ox = bolt.ox, p = bolt.pts;
      for (let a = 0; a < animals.length; a++) {
        const b = animals[a].bounds;
        const x0 = b.minX - pad - ox, y0 = b.minY - pad, x1 = b.maxX + pad - ox, y1 = b.maxY + pad;
        for (let i = 0; i < bolt.n - 1; i++) {
          if (segmentHitsRect(p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], x0, y0, x1, y1)) return true;
        }
        for (let k = 0; k < bolt.branchCount; k++) {
          const br = bolt.branches[k], n = bolt.branchN[k];
          for (let i = 0; i < n - 1; i++) {
            if (segmentHitsRect(br[i * 2], br[i * 2 + 1], br[i * 2 + 2], br[i * 2 + 3], x0, y0, x1, y1)) return true;
          }
        }
      }
      return false;
    }

    _addScorch(x, y, size) {
      let slot = this.scorches[0];
      for (let i = 0; i < this.scorches.length; i++) {
        const s = this.scorches[i];
        if (s.life >= s.maxLife) { slot = s; break; }
        if (s.life > slot.life) slot = s; // otherwise recycle the oldest
      }
      slot.x = x; slot.y = y; slot.size = size; slot.life = 0; slot.maxLife = 9;
    }

    // ------------------------------------------------------------------ rendering (`camX` = camera x)
    /** Burn marks left on the ground; drawn with the ground detail. */
    drawScorches(ctx, camX) {
      for (let i = 0; i < this.scorches.length; i++) {
        const s = this.scorches[i];
        if (s.life >= s.maxLife) continue;
        const t = s.life / s.maxLife, x = s.x - camX;
        ctx.fillStyle = 'rgba(24,18,14,' + (0.5 * (1 - t)).toFixed(3) + ')';
        ctx.beginPath();
        ctx.ellipse(x, s.y, s.size * 1.5, s.size * 0.36, 0, 0, TAU);
        ctx.fill();
        if (t < 0.25) {
          ctx.fillStyle = 'rgba(255,170,60,' + (0.7 * (1 - t / 0.25)).toFixed(3) + ')';
          ctx.beginPath();
          ctx.ellipse(x, s.y, s.size * 0.7, s.size * 0.17, 0, 0, TAU);
          ctx.fill();
        }
      }
    }

    _tracePath(ctx, b, dx, branches) {
      const p = b.pts;
      ctx.beginPath();
      if (!branches) {
        ctx.moveTo(p[0] + dx, p[1]);
        for (let i = 1; i < b.n; i++) ctx.lineTo(p[i * 2] + dx, p[i * 2 + 1]);
      } else {
        for (let k = 0; k < b.branchCount; k++) {
          const br = b.branches[k], n = b.branchN[k];
          ctx.moveTo(br[0] + dx, br[1]);
          for (let i = 1; i < n; i++) ctx.lineTo(br[i * 2] + dx, br[i * 2 + 1]);
        }
      }
    }

    draw(ctx, camX, reducedMotion) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < this.bolts.length; i++) {
        const b = this.bolts[i];
        if (!b.active) continue;
        const t = b.life / b.maxLife;
        const dx = b.ox - camX;       // the camera has moved a little since the strike
        // flicker envelope: flash → dip → return stroke → fade
        let env = t < 0.16 ? 1 : t < 0.25 ? 0.3 : t < 0.5 ? 0.95 : ((1 - t) / 0.5) * 0.9;
        if (reducedMotion) env = 1 - t;
        const w = b.width;
        // glow at both ends
        if (!b.cloud) {
          const R = 74 * w, gx = b.x - camX;
          const g = ctx.createRadialGradient(gx, b.groundY, 0, gx, b.groundY, R);
          g.addColorStop(0, 'rgba(255,246,214,' + (0.75 * env).toFixed(3) + ')');
          g.addColorStop(1, 'rgba(255,220,150,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(gx, b.groundY, R, R * 0.3, 0, 0, TAU);
          ctx.fill();
        }
        const tx = b.pts[0] + dx, ty = b.pts[1];
        const g2 = ctx.createRadialGradient(tx, ty, 0, tx, ty, 150);
        g2.addColorStop(0, 'rgba(214,228,255,' + (0.5 * env).toFixed(3) + ')');
        g2.addColorStop(1, 'rgba(214,228,255,0)');
        ctx.fillStyle = g2;
        ctx.fillRect(tx - 150, ty - 150, 300, 300);
        // bolt: wide halo, mid glow, white-hot core
        ctx.globalAlpha = 0.16 * env; ctx.strokeStyle = '#9fbcff'; ctx.lineWidth = 10 * w;
        this._tracePath(ctx, b, dx, false); ctx.stroke();
        ctx.globalAlpha = 0.42 * env; ctx.strokeStyle = '#cfe0ff'; ctx.lineWidth = 4.2 * w;
        this._tracePath(ctx, b, dx, false); ctx.stroke();
        ctx.globalAlpha = env; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.8 * w;
        this._tracePath(ctx, b, dx, false); ctx.stroke();
        if (b.branchCount > 0) {
          ctx.globalAlpha = 0.3 * env; ctx.strokeStyle = '#cfe0ff'; ctx.lineWidth = 3 * w;
          this._tracePath(ctx, b, dx, true); ctx.stroke();
          ctx.globalAlpha = 0.85 * env; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1 * w;
          this._tracePath(ctx, b, dx, true); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    /** Debug overlay: red = danger intervals, green = safe corridors, white tick = last strike. */
    drawDebug(ctx, world) {
      if (this.debugAge > 4) return;
      const v = world.view, camX = world.cam.x;
      const y = v.groundBottom - 7;
      const a = clamp(1.2 - this.debugAge / 4, 0, 1);
      ctx.globalAlpha = a * 0.8;
      ctx.fillStyle = '#ff4d4d';
      for (let i = 0; i < this.intervalCount; i++) {
        ctx.fillRect(this.intervals[i * 2] - camX, y, this.intervals[i * 2 + 1] - this.intervals[i * 2], 4);
      }
      ctx.fillStyle = '#48e07a';
      for (let i = 0; i < this.gapCount; i++) {
        ctx.fillRect(this.gaps[i * 2] - camX, y - 5, this.gaps[i * 2 + 1] - this.gaps[i * 2], 4);
      }
      if (this.lastStrikeX === this.lastStrikeX) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(this.lastStrikeX - camX - 1, y - 12, 2, 18);
      }
      ctx.globalAlpha = 1;
    }
  }

  LightningSystem.SAFE_PAD = SAFE_PAD;
  S.LightningSystem = LightningSystem;
})(window.Savanna = window.Savanna || {});
