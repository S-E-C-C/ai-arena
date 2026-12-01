/* ==========================================================================
 * scenery.js — depth-sorted props of the plain
 *   Acacia (umbrella thorn trees, leopard-climbable) · GrassField (tufts in
 *   depth slices so they interleave correctly with animals) · Props (boulders,
 *   termite mounds, shrubs) · BirdSystem (pooled flocks crossing the sky)
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { TAU, clamp, lerp, rand, randInt } = SV.math;
  const { mix, rgb, rgba } = SV.color;

  const S1 = [0, 0, 0]; // scratch colours (no per-frame allocation)
  const S2 = [0, 0, 0];
  const PROP_COL = {
    rock: [126, 112, 100], rockHi: [196, 184, 168], mound: [150, 86, 50],
    bushDry: [120, 110, 60], bushWet: [52, 100, 44], bushHiDry: [156, 144, 80], bushHiWet: [86, 140, 64],
  };
  const TREE_PAL = {
    leafShadow: { dry: [96, 92, 46], wet: [40, 84, 36] },
    leafMain: { dry: [138, 132, 62], wet: [64, 120, 46] },
    leafLight: { dry: [178, 166, 88], wet: [110, 164, 70] },
    bark: [74, 54, 40],
    barkLight: [112, 84, 60],
  };

  /* ================================================================ ACACIA */
  class Acacia {
    constructor(world, opts) {
      this.world = world;
      this.kind = 'tree';
      this.xf = opts.xf;
      this.z = opts.z;
      this.size = opts.size || 1;
      this.climbable = !!opts.climbable;
      this.occupant = null; // leopard currently using the tree
      this.flash = 0;
      const rng = SV.rng.mulberry32(opts.seed || 1);
      this.seed = rng() * 100;
      this.H = 126 + rng() * 30; // canopy underside height (tree space)
      this.R = 74 + rng() * 26; // canopy half-width
      this.lean = (rng() - 0.5) * 16;
      this.forkY = -this.H * (0.5 + rng() * 0.1);
      this.branches = [];
      const nb = 4;
      for (let i = 0; i < nb; i++) {
        const u = i / (nb - 1);
        const tx = (u * 2 - 1) * this.R * (0.62 + rng() * 0.2);
        const ty = -this.H + 2 - rng() * 4;
        this.branches.push({
          tx, ty,
          cx: lerp(this.lean, tx, 0.35) + (rng() - 0.5) * 10,
          cy: lerp(this.forkY, ty, 0.62),
          w: 4.2 - Math.abs(u - 0.5) * 1.6,
        });
      }
      // horizontal perch branch for leopards (right side, under the canopy)
      this.perch = { x: this.R * 0.62, y: -this.H * 0.8 };
      // canopy: flat umbrella of overlapping ellipses
      this.blobs = [];
      const nBlobs = 8 + Math.floor(rng() * 3);
      for (let i = 0; i < nBlobs; i++) {
        const u = i / (nBlobs - 1);
        const x = (u * 2 - 1) * this.R * 0.86 + (rng() - 0.5) * 8;
        const dome = 1 - Math.pow(u * 2 - 1, 2);
        this.blobs.push({
          x,
          y: -this.H - 6 - dome * 10 - rng() * 4,
          rx: this.R * (0.22 + rng() * 0.14),
          ry: 8 + dome * 5 + rng() * 3,
          keepDry: rng() < 0.6, // survives (sparser) in the dry season
        });
      }
    }
    get x() {
      return this.world.W * this.xf;
    }
    get sortY() {
      return this.world.zToY(this.z);
    }
    get scale() {
      return this.world.depthScale(this.z) * this.size;
    }

    /** World-space bounding box (used to keep leopards' climbs inside the visible tree). */
    topY() {
      return this.world.zToY(this.z) + (-this.H - 26) * this.scale;
    }

    /**
     * Climb path in world coordinates: trunk base → fork → along the perch branch.
     * Returned as a flat array [x0,y0,x1,y1,x2,y2] (re-used, allocation free).
     */
    climbPath(out) {
      const k = this.scale;
      const bx = this.x;
      const by = this.world.zToY(this.z);
      out[0] = bx;
      out[1] = by;
      out[2] = bx + this.lean * k;
      out[3] = by + this.forkY * k;
      out[4] = bx + this.perch.x * k * 0.92;
      out[5] = by + this.perch.y * k;
      return out;
    }

    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const k = this.scale;
      const x = w.sx(this.x, this.z);
      const y = w.zToY(this.z);
      const x01 = this.x / w.W;
      const sb = w.season.localBlend(x01);
      const fog = clamp(P.fog * 0.5 + (1 - this.z) * 0.18, 0, 0.7);
      const haze = P.skyHor;
      const wind = w.weather.windStrength;
      const t = w.time;
      const sway = (Math.sin(t * 1.4 + this.seed) * 1.6 + Math.sin(t * 3.1 + this.seed * 2) * 0.6) * (0.3 + wind) + wind * 5;

      // ground shadow (crisper in sunshine)
      ctx.fillStyle = 'rgba(30,20,10,' + (0.1 + P.sun * 0.16).toFixed(3) + ')';
      ctx.beginPath();
      ctx.ellipse(x + 18 * k * P.sun, y + 1, this.R * 0.9 * k, 7 * k, 0, 0, TAU);
      ctx.fill();

      ctx.save();
      ctx.translate(x, y);
      ctx.scale(k, k);

      const bark = rgb(mix(TREE_PAL.bark, haze, fog, S1));
      const barkL = rgb(mix(TREE_PAL.barkLight, haze, fog, S1));
      // trunk
      ctx.fillStyle = bark;
      ctx.beginPath();
      ctx.moveTo(-5.5, 0);
      ctx.quadraticCurveTo(-3, this.forkY * 0.5, this.lean - 3.4, this.forkY);
      ctx.lineTo(this.lean + 3.4, this.forkY);
      ctx.quadraticCurveTo(4, this.forkY * 0.5, 5.5, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = barkL;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-2, -4);
      ctx.quadraticCurveTo(-1, this.forkY * 0.5, this.lean - 1.5, this.forkY + 4);
      ctx.stroke();
      // branches
      ctx.strokeStyle = bark;
      ctx.lineCap = 'round';
      for (const b of this.branches) {
        ctx.lineWidth = b.w;
        ctx.beginPath();
        ctx.moveTo(this.lean, this.forkY + 2);
        ctx.quadraticCurveTo(b.cx + sway * 0.3, b.cy, b.tx + sway * 0.8, b.ty);
        ctx.stroke();
      }
      // perch branch
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(this.lean, this.forkY);
      ctx.quadraticCurveTo(this.perch.x * 0.5, this.perch.y + 6, this.perch.x + sway * 0.4, this.perch.y - 2);
      ctx.stroke();

      // canopy
      const density = 0.6 + sb * 0.4; // drought-hardy acacias stay leafy, just thinner, in the dry season
      for (let L = 0; L < 3; L++) {
        // shadow layer (lower, darker) → main foliage → sunlit top
        const pal = L === 0 ? TREE_PAL.leafShadow : L === 1 ? TREE_PAL.leafMain : TREE_PAL.leafLight;
        const dy = L === 0 ? 4 : L === 1 ? 0 : -5;
        const sc = L === 0 ? 1.0 : L === 1 ? 0.92 : 0.58;
        ctx.fillStyle = rgb(mix(mix(pal.dry, pal.wet, sb, S1), haze, fog, S1));
        ctx.beginPath();
        for (const b of this.blobs) {
          const keep = b.keepDry ? 1 : density * density;
          if (keep < 0.3) continue;
          const bx = b.x + sway * (0.8 + (b.y / -this.H) * 0.2);
          const r = b.rx * sc * (0.75 + 0.25 * keep);
          ctx.moveTo(bx + r, b.y + dy);
          ctx.ellipse(bx, b.y + dy, r, b.ry * sc, 0, 0, TAU);
        }
        ctx.fill();
      }
      // snow on the canopy
      const snow = w.weather.snowCover;
      if (snow > 0.02) {
        ctx.fillStyle = 'rgba(250,252,255,' + Math.min(0.95, snow * 1.2).toFixed(3) + ')';
        ctx.beginPath();
        for (const b of this.blobs) {
          const bx = b.x + sway;
          ctx.moveTo(bx + b.rx * 0.8, b.y - 2);
          ctx.ellipse(bx, b.y - 2, b.rx * 0.8, b.ry * 0.55 * Math.min(1, snow * 1.5), 0, Math.PI, TAU);
        }
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /* ============================================================ GRASS FIELD */
  const GRASS_PAL = [
    { dry: [224, 190, 112], wet: [130, 180, 74] },
    { dry: [198, 158, 84], wet: [98, 152, 58] },
    { dry: [160, 118, 60], wet: [64, 114, 44] },
  ];
  const FLOWER_COLORS = ['#f4e04d', '#ffffff', '#c77dff', '#ff8fa3'];
  const N_SLICES = 12;
  const N_BANDS = 4;

  class GrassSlice {
    constructor(field, i) {
      this.field = field;
      this.kind = 'grass';
      this.i = i;
      this.z0 = i / N_SLICES;
      this.z1 = (i + 1) / N_SLICES;
      this.zMid = (this.z0 + this.z1) / 2;
      this.tufts = [];
    }
    get sortY() {
      // sorts just in front of creatures standing at the slice's back edge
      return this.field.world.zToY(this.z0) + 0.5;
    }
    draw(ctx) {
      this.field.drawSlice(ctx, this);
    }
  }

  class GrassField {
    constructor(world) {
      this.world = world;
      this.slices = [];
      for (let i = 0; i < N_SLICES; i++) this.slices.push(new GrassSlice(this, i));
      this.fore = [];
      this.density = 1;
      this._c = [0, 0, 0];
      this._cols = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    }
    rebuild(density) {
      this.density = density === undefined ? this.density : density;
      const w = this.world;
      const rng = SV.rng.mulberry32(2024);
      for (const s of this.slices) s.tufts.length = 0;
      const count = Math.round(((w.W + 160) / 1000) * 360 * this.density);
      for (let i = 0; i < count; i++) {
        const z = Math.pow(rng(), 0.75); // more tufts toward the front
        const x = rng() * (w.W + 160) - 80;
        const t = {
          x, z,
          h: 7 + rng() * 9,
          n: 3 + Math.floor(rng() * 3),
          col: Math.floor(rng() * 3),
          ph: rng() * TAU,
          band: 0,
          flower: rng() < 0.22 ? Math.floor(rng() * FLOWER_COLORS.length) : -1,
        };
        t.band = clamp(Math.floor(((x + 80) / (w.W + 160)) * N_BANDS), 0, N_BANDS - 1);
        const si = clamp(Math.floor(z * N_SLICES), 0, N_SLICES - 1);
        this.slices[si].tufts.push(t);
      }
      // tall foreground blades framing the bottom edge
      this.fore.length = 0;
      const fc = Math.round((w.W / 1000) * 95 * Math.max(0.5, this.density));
      for (let i = 0; i < fc; i++) {
        this.fore.push({ x: rng() * (w.W + 200) - 100, h: 14 + rng() * 32, lean: (rng() - 0.5) * 0.5, ph: rng() * TAU, col: rng() < 0.5 ? 0 : 1 });
      }
    }
    rescale(ratio) {
      // positions are regenerated on resize (deterministic seed) — nothing to do here
      return ratio;
    }

    /** Sway of a tuft: wind lean + gust wave + bending toward a nearby tornado. */
    _sway(x, ph, t, windLean, windAmp, tor) {
      let s = windLean + Math.sin(t * 2.3 + ph + x * 0.013) * windAmp;
      if (tor) {
        const dx = tor.screenX - x;
        const ad = Math.abs(dx);
        if (ad < 220) s += Math.sign(dx) * tor.strength * (1 - ad / 220) * 0.9;
      }
      return s;
    }

    drawSlice(ctx, slice) {
      if (slice.tufts.length === 0) return;
      const w = this.world;
      const P = w.weather.params;
      const t = w.time;
      const windS = w.weather.windStrength;
      const windLean = clamp(w.weather.windX / 260, -0.6, 0.6);
      const windAmp = 0.06 + windS * 0.16;
      const tor = w.weather.tornado.active && w.weather.tornado.strength > 0.05 ? w.weather.tornado : null;
      const ds = w.depthScale(slice.zMid);
      const shift = w.cam.x * w.par(slice.zMid);
      const snow = w.weather.snowCover;
      const fog = clamp(P.fog * 0.45 + (1 - slice.zMid) * 0.25, 0, 0.75);
      ctx.lineWidth = 0.7 + ds * 1.0;
      ctx.lineCap = 'round';
      for (let band = 0; band < N_BANDS; band++) {
        const sb = w.season.localBlend((band + 0.5) / N_BANDS);
        for (let c = 0; c < 3; c++) {
          const col = mix(GRASS_PAL[c].dry, GRASS_PAL[c].wet, sb, this._c);
          mix(col, P.skyHor, fog, col);
          if (snow > 0.05) mix(col, [240, 244, 250], snow * 0.45, col);
          ctx.strokeStyle = rgb(col);
          ctx.beginPath();
          let any = false;
          for (let i = 0; i < slice.tufts.length; i++) {
            const tf = slice.tufts[i];
            if (tf.band !== band || tf.col !== c) continue;
            const bx = tf.x - shift;
            if (bx < -30 || bx > w.W + 30) continue;
            const by = w.zToY(tf.z);
            const sway = this._sway(bx, tf.ph, t, windLean, windAmp, tor);
            const tds = w.depthScale(tf.z);
            const hh = tf.h * tds * (0.75 + 0.35 * (1 - sb)); // dry grass grows taller & golden
            for (let j = 0; j < tf.n; j++) {
              const o = j - (tf.n - 1) / 2;
              const x0 = bx + o * 1.5 * tds;
              const hj = hh * (0.72 + 0.28 * (((j * 7 + tf.n) % 3) / 2));
              const lean = sway + o * 0.2;
              ctx.moveTo(x0, by);
              ctx.quadraticCurveTo(x0 + lean * hj * 0.2, by - hj * 0.55, x0 + lean * hj, by - hj);
            }
            any = true;
          }
          if (any) ctx.stroke();
        }
      }
      // wet-season wildflowers
      const flowerK = w.season.blend;
      if (flowerK > 0.05 && snow < 0.5) {
        for (let fc = 0; fc < FLOWER_COLORS.length; fc++) {
          ctx.fillStyle = FLOWER_COLORS[fc];
          ctx.globalAlpha = flowerK * (1 - fog * 0.8) * (1 - snow);
          ctx.beginPath();
          for (let i = 0; i < slice.tufts.length; i++) {
            const tf = slice.tufts[i];
            if (tf.flower !== fc) continue;
            const bx = tf.x - shift;
            if (bx < -10 || bx > w.W + 10) continue;
            const tds = w.depthScale(tf.z);
            const lb = w.season.localBlend(tf.x / w.W);
            if (lb < 0.35) continue;
            const by = w.zToY(tf.z) - tf.h * tds * 0.8;
            const r = 1.1 * tds * lb;
            const sway = this._sway(bx, tf.ph, t, windLean, windAmp, tor);
            ctx.moveTo(bx + sway * tf.h * tds * 0.6 + r, by);
            ctx.arc(bx + sway * tf.h * tds * 0.6, by, r, 0, TAU);
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }

    drawForeground(ctx) {
      const w = this.world;
      const t = w.time;
      const windS = w.weather.windStrength;
      const windLean = clamp(w.weather.windX / 300, -0.5, 0.5);
      const shift = w.cam.x * 1.22;
      const base = w.H + 8;
      const sb = w.season.blend;
      const near = w.season.color([150, 108, 52], [52, 92, 36], this._c);
      for (let c = 0; c < 2; c++) {
        const col = SV.color.scale(near, c === 0 ? 0.62 : 0.82, S1);
        if (w.weather.snowCover > 0.05) mix(col, [228, 234, 244], w.weather.snowCover * 0.4, col);
        ctx.strokeStyle = rgb(col);
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (const b of this.fore) {
          if (b.col !== c) continue;
          const x = b.x - shift;
          if (x < -40 || x > w.W + 40) continue;
          const h = b.h * (0.8 + 0.3 * (1 - sb));
          const s = b.lean + windLean + Math.sin(t * 1.9 + b.ph + x * 0.01) * (0.07 + windS * 0.2);
          ctx.moveTo(x, base);
          ctx.quadraticCurveTo(x + s * h * 0.25, base - h * 0.6, x + s * h, base - h);
        }
        ctx.stroke();
      }
    }
  }

  /* ================================================================= PROPS */
  class Prop {
    constructor(world, opts) {
      this.world = world;
      this.kind = opts.kind; // 'rocks' | 'mound' | 'bush'
      this.xf = opts.xf;
      this.z = opts.z;
      this.size = opts.size || 1;
      const rng = SV.rng.mulberry32(opts.seed || 7);
      this.parts = [];
      if (this.kind === 'rocks') {
        const n = 3 + Math.floor(rng() * 2);
        for (let i = 0; i < n; i++) {
          const pts = [];
          const r = 12 + rng() * 16;
          const ox = (i - (n - 1) / 2) * 22 + (rng() - 0.5) * 8;
          for (let a = 0; a < 9; a++) {
            const ang = Math.PI + (a / 8) * Math.PI;
            const rr = r * (0.8 + rng() * 0.3);
            pts.push(ox + Math.cos(ang) * rr * 1.2, Math.sin(ang) * rr * (0.9 + (i % 2) * 0.35));
          }
          this.parts.push({ pts, ox, r });
        }
      } else if (this.kind === 'bush') {
        const n = 4 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) this.parts.push({ x: (rng() - 0.5) * 34, y: -6 - rng() * 10, r: 7 + rng() * 7 });
      }
    }
    get x() {
      return this.world.W * this.xf;
    }
    get sortY() {
      return this.world.zToY(this.z);
    }
    draw(ctx) {
      const w = this.world;
      const P = w.weather.params;
      const k = w.depthScale(this.z) * this.size;
      const x = w.sx(this.x, this.z);
      const y = w.zToY(this.z);
      const fog = clamp(P.fog * 0.5 + (1 - this.z) * 0.15, 0, 0.7);
      const haze = P.skyHor;
      const snow = w.weather.snowCover;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(k, k);
      ctx.fillStyle = 'rgba(30,20,10,0.18)';
      ctx.beginPath();
      ctx.ellipse(6, 1, 40, 5, 0, 0, TAU);
      ctx.fill();
      if (this.kind === 'rocks') {
        for (const p of this.parts) {
          ctx.fillStyle = rgb(mix(PROP_COL.rock, haze, fog, S1));
          ctx.beginPath();
          ctx.moveTo(p.pts[0], 0);
          for (let i = 0; i < p.pts.length; i += 2) ctx.lineTo(p.pts[i], p.pts[i + 1]);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = rgba(mix(PROP_COL.rockHi, haze, fog, S1), 0.55);
          ctx.beginPath();
          ctx.ellipse(p.ox - p.r * 0.3, -p.r * 0.62, p.r * 0.5, p.r * 0.22, -0.3, 0, TAU);
          ctx.fill();
          if (snow > 0.05) {
            ctx.fillStyle = 'rgba(250,252,255,' + Math.min(0.95, snow * 1.2).toFixed(3) + ')';
            ctx.beginPath();
            ctx.ellipse(p.ox, -p.r * 0.78, p.r * 0.85, p.r * 0.28 * Math.min(1, snow * 1.6), 0, Math.PI, TAU);
            ctx.fill();
          }
        }
      } else if (this.kind === 'mound') {
        // termite mound: lumpy red-earth spire
        ctx.fillStyle = rgb(mix(PROP_COL.mound, haze, fog, S1));
        ctx.beginPath();
        ctx.moveTo(-16, 0);
        ctx.quadraticCurveTo(-13, -22, -6, -34);
        ctx.quadraticCurveTo(-4, -50, 0, -56);
        ctx.quadraticCurveTo(4, -48, 5, -38);
        ctx.quadraticCurveTo(9, -30, 10, -22);
        ctx.quadraticCurveTo(16, -12, 18, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = rgba([90, 50, 28], 0.6);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-3, -48);
        ctx.quadraticCurveTo(-8, -24, -10, -2);
        ctx.moveTo(6, -30);
        ctx.quadraticCurveTo(8, -14, 9, -2);
        ctx.stroke();
        ctx.fillStyle = rgba([210, 140, 90], 0.35);
        ctx.beginPath();
        ctx.ellipse(-4, -30, 3, 12, 0.1, 0, TAU);
        ctx.fill();
        if (snow > 0.05) {
          ctx.fillStyle = 'rgba(250,252,255,' + Math.min(0.95, snow * 1.2).toFixed(3) + ')';
          ctx.beginPath();
          ctx.ellipse(0, -52, 4.5, 5 * Math.min(1, snow * 1.5), 0, Math.PI, TAU);
          ctx.fill();
        }
      } else {
        const sb = w.season.localBlend(this.xf);
        const c1 = rgb(mix(mix(PROP_COL.bushDry, PROP_COL.bushWet, sb, S1), haze, fog, S1));
        const c2 = rgb(mix(mix(PROP_COL.bushHiDry, PROP_COL.bushHiWet, sb, S2), haze, fog, S2));
        ctx.fillStyle = c1;
        ctx.beginPath();
        for (const p of this.parts) {
          ctx.moveTo(p.x + p.r, p.y);
          ctx.arc(p.x, p.y, p.r, 0, TAU);
        }
        ctx.fill();
        ctx.fillStyle = c2;
        ctx.beginPath();
        for (const p of this.parts) {
          ctx.moveTo(p.x - p.r * 0.2 + p.r * 0.55, p.y - p.r * 0.3);
          ctx.arc(p.x - p.r * 0.2, p.y - p.r * 0.3, p.r * 0.55, 0, TAU);
        }
        ctx.fill();
        if (snow > 0.05) {
          ctx.fillStyle = 'rgba(250,252,255,' + Math.min(0.9, snow).toFixed(3) + ')';
          ctx.beginPath();
          for (const p of this.parts) {
            ctx.moveTo(p.x + p.r * 0.8, p.y - p.r * 0.5);
            ctx.ellipse(p.x, p.y - p.r * 0.5, p.r * 0.8, p.r * 0.35, 0, Math.PI, TAU);
          }
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  /* ================================================================= BIRDS */
  class Flock {
    constructor() {
      this.birds = [];
      for (let i = 0; i < 9; i++) this.birds.push({ dx: 0, dy: 0, ph: 0 });
      this.n = 0;
      this.x = 0;
      this.y = 0;
      this.speed = 0;
      this.t = 0;
      this.leaving = false;
    }
    init(world) {
      this.n = randInt(4, 9);
      this.x = -80;
      this.y = world.horizonY * rand(0.16, 0.55);
      this.speed = rand(55, 85);
      this.t = 0;
      this.scale = rand(0.7, 1.1);
      this.leaving = false;
      for (let i = 0; i < this.n; i++) {
        const b = this.birds[i];
        const row = Math.ceil(i / 2);
        const side = i % 2 === 0 ? 1 : -1;
        b.dx = -row * 13 * this.scale + rand(-2, 2);
        b.dy = row * 7 * side * this.scale + rand(-2, 2);
        b.ph = rand(0, TAU);
      }
    }
    update(dt, world, leave) {
      if (leave) this.leaving = true;
      const sp = this.leaving ? this.speed * 2.2 : this.speed;
      this.t += dt;
      this.x += sp * dt;
      this.y += (Math.sin(this.t * 0.6) * 6 - (this.leaving ? 28 : 0)) * dt;
      for (let i = 0; i < this.n; i++) this.birds[i].ph += dt * (this.leaving ? 13 : 8.5);
      return this.x < world.W + 160 && this.y > -60;
    }
    draw(ctx, world) {
      const shift = world.cam.x * 0.05;
      ctx.beginPath();
      for (let i = 0; i < this.n; i++) {
        const b = this.birds[i];
        const x = this.x + b.dx - shift;
        const y = this.y + b.dy;
        const span = 5.2 * this.scale;
        const flap = Math.sin(b.ph) * 3.2 * this.scale;
        ctx.moveTo(x - span, y - flap);
        ctx.quadraticCurveTo(x - span * 0.4, y - flap * 0.2 - 1.5, x, y);
        ctx.quadraticCurveTo(x + span * 0.4, y - flap * 0.2 - 1.5, x + span, y - flap);
      }
      ctx.stroke();
    }
    /** Hazard boxes for the lightning safety system. */
    collectBounds(world, push) {
      const shift = world.cam.x * 0.05;
      for (let i = 0; i < this.n; i++) {
        const b = this.birds[i];
        const x = this.x + b.dx - shift;
        const y = this.y + b.dy;
        push(x - 7, y - 6, x + 7, y + 6, this.speed * (this.leaving ? 2.2 : 1));
      }
    }
  }

  class BirdSystem {
    constructor(world) {
      this.world = world;
      this.pool = new SV.ObjectPool(() => new Flock(), { initial: 3, max: 3 });
      this.flocks = [];
      this.timer = 4;
    }
    update(dt) {
      const w = this.world;
      const want = w.weather.params.birds;
      const leave = want < 0.2;
      this.timer -= dt * Math.max(0, want);
      if (this.timer <= 0 && want > 0.2) {
        this.timer = rand(9, 18);
        const f = this.pool.acquire();
        if (f) {
          f.init(w);
          this.flocks.push(f);
        }
      }
      for (let i = this.flocks.length - 1; i >= 0; i--) {
        const f = this.flocks[i];
        if (!f.update(dt, w, leave)) {
          this.flocks.splice(i, 1);
          this.pool.release(f);
        }
      }
    }
    rescale(ratio) {
      for (const f of this.flocks) f.x *= ratio;
    }
    draw(ctx) {
      if (this.flocks.length === 0) return;
      ctx.strokeStyle = 'rgba(40,32,30,0.8)';
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      for (const f of this.flocks) f.draw(ctx, this.world);
    }
    collectBounds(push) {
      for (const f of this.flocks) f.collectBounds(this.world, push);
    }
  }

  SV.Acacia = Acacia;
  SV.GrassField = GrassField;
  SV.Prop = Prop;
  SV.BirdSystem = BirdSystem;
})();
