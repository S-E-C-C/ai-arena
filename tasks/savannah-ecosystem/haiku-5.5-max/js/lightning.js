/*
 * lightning.js — thunderstorm lightning with a dynamic animal-safe zone.
 *
 * ============================================================================
 * SAFE-ZONE ALGORITHM (never strike an animal)
 * ============================================================================
 * A bolt is a vertical channel at a single screen x. It can only hit an animal
 * whose horizontal span contains that x, so the problem reduces to 1-D interval
 * arithmetic on the current positions of all animals:
 *
 *  1. Danger interval per animal. For animal i with centre x_i and half-width h_i
 *     (its body, in px), the interval is
 *         [x_i - (h_i + pad + d_i),  x_i + (h_i + pad + d_i)]
 *     - pad  = 10 * scale: a visual margin, so bolts never look like they touch.
 *     - d_i  = |v_i| * T + 4 * scale: how far the animal can walk while the bolt
 *       is on screen (T = bolt life). Positions are read at strike time, and the
 *       margin covers motion that happens while the bolt is still visible.
 *  2. Sort the intervals by their left end (insertion sort: the array is tiny and
 *     nothing is allocated).
 *  3. Sweep from the left edge to the right edge, merging overlaps. The gaps that
 *     are left are the *free* segments: x positions where no animal can be hit.
 *  4. Pick a free segment with probability proportional to its length, then a
 *     uniform x inside it. If there is no free segment at all, no bolt is drawn.
 *     Only a distant flash is shown, so the storm never hits an animal.
 *  5. Confinement. The bolt's jitter is clamped to the free segment it was drawn
 *     in, so even the visible branches stay inside the corridor and cannot cross
 *     an animal's span.
 *  6. Verification. After choosing x, the clearance (distance to the nearest body
 *     edge) is computed again. If it is not strictly positive the strike is
 *     cancelled. This is defensive: steps 1-5 already guarantee it.
 * ============================================================================
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { ObjectPool, Num, TAU } = NS;

  const BOLT_LIFE = 0.42;     // seconds the bolt stays visible
  const MAIN_POINTS = 14;     // polyline vertices of the main channel
  const BRANCH_POINTS = 4;    // vertices per branch
  const MAX_BRANCHES = 2;
  const MAX_ANIMALS = 32;     // scratch-array capacity

  /** A single bolt. Its arrays are allocated once and reused. */
  class Bolt {
    constructor() {
      this.px = new Float64Array(MAIN_POINTS);
      this.py = new Float64Array(MAIN_POINTS);
      this.bx = new Float64Array(MAX_BRANCHES * BRANCH_POINTS);
      this.by = new Float64Array(MAX_BRANCHES * BRANCH_POINTS);
      this.branches = 0;
      this.age = 0;
      this.life = BOLT_LIFE;
      this.x = 0;
      this._alive = false;
      this._index = -1;
    }

    /**
     * @param {number} x        strike column (inside [lo, hi])
     * @param {number} topY     cloud base
     * @param {number} groundY  impact point
     * @param {number} s        scale
     * @param {Random} rng
     * @param {number} lo       corridor: the free segment that contains x
     * @param {number} hi
     */
    init(x, topY, groundY, s, rng, lo, hi) {
      this.age = 0;
      this.life = BOLT_LIFE + rng.range(0, 0.08);
      this.x = x;
      const N = MAIN_POINTS;
      for (let i = 0; i < N; i++) {
        const t = i / (N - 1);
        const jitter = i === 0 || i === N - 1 ? 0 : rng.range(-1, 1) * 6 * s;
        this.px[i] = Num.clamp(x + jitter, lo, hi); // confinement (step 5)
        this.py[i] = topY + (groundY - topY) * t;
      }
      this.branches = rng.int(0, MAX_BRANCHES);
      for (let b = 0; b < this.branches; b++) {
        const start = rng.int(2, N - 5);
        const dir = rng.chance(0.5) ? 1 : -1;
        let bxp = this.px[start];
        let byp = this.py[start];
        for (let k = 0; k < BRANCH_POINTS; k++) {
          const idx = b * BRANCH_POINTS + k;
          if (k > 0) {
            bxp = Num.clamp(bxp + dir * rng.range(2, 5) * s, lo, hi);
            byp = Math.min(groundY, byp + rng.range(4, 8) * s);
          }
          this.bx[idx] = bxp;
          this.by[idx] = byp;
        }
      }
    }

    draw(g, s) {
      const t = this.age / this.life;
      const flicker = 0.8 + 0.2 * Math.sin(this.age * 90);
      const a = Math.pow(1 - t, 1.4) * flicker;
      if (a <= 0.01) return;
      g.lineJoin = 'round';
      g.lineCap = 'round';

      // Outer glow
      g.strokeStyle = `rgba(150,185,255,${(0.32 * a).toFixed(3)})`;
      g.lineWidth = 8 * s;
      g.beginPath();
      g.moveTo(this.px[0], this.py[0]);
      for (let i = 1; i < MAIN_POINTS; i++) g.lineTo(this.px[i], this.py[i]);
      g.stroke();

      // White-hot core
      g.strokeStyle = `rgba(255,255,255,${Math.min(1, a).toFixed(3)})`;
      g.lineWidth = 2 * s;
      g.stroke();

      // Branches (thinner, same corridor)
      g.lineWidth = 1.2 * s;
      for (let b = 0; b < this.branches; b++) {
        g.beginPath();
        const base = b * BRANCH_POINTS;
        g.moveTo(this.bx[base], this.by[base]);
        for (let k = 1; k < BRANCH_POINTS; k++) g.lineTo(this.bx[base + k], this.by[base + k]);
        g.stroke();
      }
    }
  }

  class LightningController {
    constructor() {
      this.bolts = new ObjectPool(3, () => new Bolt());
      this.timer = 1.5;   // seconds until the next strike attempt
      this.flash = 0;     // 0..1 screen flash intensity

      // Scratch buffers for the safe-zone sweep. Preallocated, never resized.
      this.dLo = new Float64Array(MAX_ANIMALS);
      this.dHi = new Float64Array(MAX_ANIMALS);
      this.fLo = new Float64Array(MAX_ANIMALS + 2);
      this.fHi = new Float64Array(MAX_ANIMALS + 2);
      this.dangerCount = 0;
      this.freeCount = 0;
      this.freeTotal = 0;

      this.stats = {
        strikes: 0,       // bolts drawn
        skipped: 0,       // storm moments with no safe x: flash only
        violations: 0,    // strikes that failed the final check (must stay 0)
        minClearance: Infinity,
        lastClearance: null,
        lastX: null,
      };
    }

    /**
     * @param {number} dt
     * @param {number} storm    env.storm, 0..1
     * @param {Array}  animals  live Animal instances (positions are current)
     * @param {object} view     {W, H, s, yH, rng, fx}
     */
    update(dt, storm, animals, view) {
      this.flash = Math.max(0, this.flash - dt * 4.5);
      const pool = this.bolts;
      for (let i = pool.activeCount - 1; i >= 0; i--) {
        const b = pool.active[i];
        b.age += dt;
        if (b.age >= b.life) pool.release(b);
      }
      if (storm <= 0.2) return;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.strike(animals, view);
        // Storms strike more often the stronger they are.
        this.timer = view.rng.range(2.2, 5.2) / (0.5 + storm);
      }
    }

    /**
     * Builds the danger intervals and the free segments for the current animal positions.
     * Writes into dLo/dHi (danger) and fLo/fHi (free), and returns the free count.
     */
    computeSafeZones(animals, view) {
      const s = view.s;
      const pad = 10 * s;
      const edge = 6 * s;
      const minX = edge;
      const maxX = view.W - edge;
      let n = 0;
      for (let i = 0; i < animals.length && n < MAX_ANIMALS; i++) {
        const a = animals[i];
        const half = a.hitHalf;
        const disp = Math.abs(a.vx) * BOLT_LIFE + 4 * s;
        const reach = half + pad + disp;
        // Insertion sort by left edge while inserting.
        const lo = a.x - reach;
        const hi = a.x + reach;
        let j = n - 1;
        while (j >= 0 && this.dLo[j] > lo) {
          this.dLo[j + 1] = this.dLo[j];
          this.dHi[j + 1] = this.dHi[j];
          j--;
        }
        this.dLo[j + 1] = lo;
        this.dHi[j + 1] = hi;
        n++;
      }
      this.dangerCount = n;

      // Sweep: collect the gaps between merged danger intervals.
      let k = 0;
      let cursor = minX;
      for (let i = 0; i < n && cursor < maxX; i++) {
        const lo = this.dLo[i];
        const hi = this.dHi[i];
        if (lo > cursor) {
          this.fLo[k] = cursor;
          this.fHi[k] = Math.min(lo, maxX);
          k++;
        }
        if (hi > cursor) cursor = hi;
      }
      if (cursor < maxX) {
        this.fLo[k] = cursor;
        this.fHi[k] = maxX;
        k++;
      }
      // Drop empty segments and count the total free length.
      let total = 0;
      let m = 0;
      for (let i = 0; i < k; i++) {
        const len = this.fHi[i] - this.fLo[i];
        if (len > 0.5) {
          this.fLo[m] = this.fLo[i];
          this.fHi[m] = this.fHi[i];
          total += len;
          m++;
        }
      }
      this.freeCount = m;
      this.freeTotal = total;
      return m;
    }

    /** Distance from x to the nearest animal body edge. Negative means inside a body. */
    clearance(x, animals) {
      let best = Infinity;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        const c = Math.abs(x - a.x) - a.hitHalf;
        if (c < best) best = c;
      }
      return best;
    }

    /** Attempts one strike. Returns true if a bolt was drawn. */
    strike(animals, view) {
      const rng = view.rng;
      const st = this.stats;
      const free = this.computeSafeZones(animals, view);
      if (free === 0 || this.freeTotal <= 0) {
        // No safe column exists right now: only the distant flash is shown.
        st.skipped++;
        this.flash = Math.max(this.flash, 0.55);
        return false;
      }

      // Choose a free segment proportionally to its length.
      let r = rng.next() * this.freeTotal;
      let seg = 0;
      for (; seg < free - 1; seg++) {
        const len = this.fHi[seg] - this.fLo[seg];
        if (r <= len) break;
        r -= len;
      }
      const lo = this.fLo[seg];
      const hi = this.fHi[seg];
      const x = lo + (hi - lo) * rng.range(0.05, 0.95);

      const clear = this.clearance(x, animals);
      st.lastClearance = clear;
      if (!(clear > 0)) {
        st.violations++; // should be impossible; never draw an unsafe bolt
        return false;
      }
      if (clear < st.minClearance) st.minClearance = clear;

      const bolt = this.bolts.acquire();
      if (!bolt) return false;
      const groundY = view.yH + (view.H - view.yH) * rng.range(0.22, 0.9);
      const topY = view.H * 0.2;
      bolt.init(x, topY, groundY, view.s, rng, lo, hi);

      st.strikes++;
      st.lastX = x;
      this.flash = 1;

      // Animals near the strike get startled, but they are never struck.
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        if (Math.abs(a.x - x) < 110 * view.s) a.scare(x, 1.4);
      }

      // Impact effects on bare ground.
      const fx = view.fx;
      for (let i = 0; i < 6; i++) {
        fx.spawnSpark(x, groundY, rng.range(-70, 70) * view.s, rng.range(-170, -70) * view.s, groundY + 4);
      }
      fx.spawnPuff(x, groundY, 5 * view.s, 14 * view.s, 0, 0.9);
      return true;
    }

    /** Draws the bolts (call after the sky and before the overlays). */
    draw(g, view) {
      const pool = this.bolts;
      for (let i = 0; i < pool.activeCount; i++) pool.active[i].draw(g, view.s);
    }

    /** Debug helper: the free segments of the last computation, for visualisation. */
    freeSegments() {
      const out = [];
      for (let i = 0; i < this.freeCount; i++) out.push([this.fLo[i], this.fHi[i]]);
      return out;
    }
  }

  NS.LightningController = LightningController;
  NS.Bolt = Bolt;
  NS.BOLT_LIFE = BOLT_LIFE;
})(window);
