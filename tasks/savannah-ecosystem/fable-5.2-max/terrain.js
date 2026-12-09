/**
 * terrain.js — the land: parallax mountain ranges, hills, the ground plane,
 * waterholes, trees, rocks, grass tufts and the foreground grass.
 *
 * The world scrolls forever, so nothing here is stored: every tree / tuft /
 * pond is derived on the fly from hash(cellIndex, seed).  The same function
 * that draws an acacia also tells a leopard where its resting limb is, which
 * keeps rendering and behaviour consistent without shared mutable state.
 */
(function (S) {
  'use strict';
  const { TAU, clamp01, lerp, smoothstep, hash, fbm1, mixRGB, css } = S.utils;

  // How much of the camera travel each layer scrolls by (0 = fixed at infinity, 1 = playfield).
  const PARALLAX = Object.freeze({
    kili: 0.03, mtFar: 0.045, mtNear: 0.08, hills: 0.15,
    rows: [0.22, 0.32, 0.46],
    ground: 1, fgBack: 1.2, fgFront: 1.45, fgNear: 1.8,
  });

  const TREE_CELL = 540;   // one climbable acacia (at most) per cell
  const BACK_CELL = 430;   // back-row trees behind the elephants
  const SMALL_CELL = 150;  // bushes / rocks / termite mounds
  const POND_CELL = 1500;
  const POND_MIN = 705, POND_SPAN = 420;   // a pond sits at cell·1500 + 705 … 1125
  const POND_T = 0.535;    // depth of the waterhole centre (between elephant and lion lanes)
  const KILI_SPACING = 1900;
  const KILI_PROFILE = [-330, 0, -250, 22, -170, 62, -110, 104, -70, 132, -40, 146, -10, 150, 25, 146, 55, 150, 80, 140, 120, 110, 175, 70, 250, 28, 330, 0];
  const FAR_ROWS = [
    { t: 0.035, s: 0.17, cell: 96, mix: 0.6 },
    { t: 0.09, s: 0.26, cell: 150, mix: 0.44 },
    { t: 0.165, s: 0.4, cell: 236, mix: 0.27 },
  ];
  const TUFT_ROWS = [0.3, 0.38, 0.46, 0.55, 0.64, 0.73, 0.82, 0.91, 0.985];
  const FG_PARALLAX = [PARALLAX.fgBack, PARALLAX.fgFront, PARALLAX.fgNear];
  const FG_SPACING = [6.5, 8.5, 11];
  const FG_HEIGHT = [30, 44, 50];
  const FG_VARIATION = [24, 30, 36];
  const FLOWER_COLORS = ['#ffffff', '#ffd94a', '#ff8fb5', '#c9a2ff'];
  const WHITE = [255, 255, 255];
  const BAOBAB_GREY = [150, 132, 118];

  /** Height of the Kilimanjaro silhouette at horizontal offset xr from its centre. */
  function kiliHeight(xr) {
    const P = KILI_PROFILE;
    if (xr <= P[0] || xr >= P[P.length - 2]) return 0;
    for (let i = 0; i < P.length - 2; i += 2) {
      if (xr <= P[i + 2]) {
        const u = (xr - P[i]) / (P[i + 2] - P[i]);
        const e = u * u * (3 - 2 * u);
        return P[i + 1] + (P[i + 3] - P[i + 1]) * e;
      }
    }
    return 0;
  }

  /**
   * Shape parameters of an umbrella acacia, derived from its seed.  Shared by
   * the renderer and by Leopard (which needs the trunk and the resting limb).
   */
  function acaciaGeom(seed, s, out) {
    const h1 = hash(seed, 101), h2 = hash(seed, 102), h3 = hash(seed, 103), h4 = hash(seed, 104);
    out.s = s;
    out.H = (165 + h1 * 50) * s;             // total height
    out.W = (190 + h2 * 70) * s;             // canopy width
    out.lean = (h3 - 0.5) * 0.34;            // sideways lean as a fraction of the height
    out.tw = (13 + h4 * 5) * s;              // trunk width at the base
    out.forkX = out.lean * out.H * 0.45;
    out.forkY = -out.H * 0.5;
    out.crownX = out.lean * out.H * 0.9;
    out.crownY = -out.H * 0.86;
    // resting limb: leaves the trunk at ~37 % of the height and runs to the right
    out.perchBaseX = out.lean * out.H * 0.33;
    out.perchBaseY = -out.H * 0.37;
    out.perchLen = 76 * s;
    out.perchX = out.perchBaseX + out.perchLen * 0.5;         // middle of the limb …
    out.perchY = out.perchBaseY + s - out.tw * 0.23;          // … on its upper surface
    return out;
  }

  class Terrain {
    constructor() {
      this._c = {
        version: -1, kili: '', mtFar: '', mtNear: '', hillTree: '',
        mound: '', moundDark: '', baoTrunk: '', baoDark: '', giraffe: '',
        rows: [{ trunk: '', dark: '', light: '' }, { trunk: '', dark: '', light: '' }, { trunk: '', dark: '', light: '' }],
      };
      this._tmp = [0, 0, 0];
      this._props = [];
      for (let i = 0; i < 48; i++) this._props.push({ kind: '', x: 0, y: 0, t: 0, s: 1, seed: 0, cell: 0, climbable: false });
      this._propCount = 0;
      this._geom = {};
      this._tree = { exists: false, cell: 0, x: 0, y: 0, t: 0, s: 1, seed: 0, geom: {} };
      this._ponds = [this._newPond(), this._newPond(), this._newPond()];
      this._pondCount = 0;
      this._groundGrad = null; this._groundVersion = -1; this._groundKey = -1;
      /** tree cell → id of the leopard currently using it */
      this.occupied = new Map();
    }

    _newPond() { return { exists: false, cell: 0, x: 0, y: 0, t: POND_T, rimRx: 0, rimRy: 0, rx: 0, ry: 0 }; }

    // ------------------------------------------------------------------ deterministic world queries
    /** Waterhole of a cell.  The water surface shrinks towards the dry season. */
    pondInCell(cell, world, out) {
      const v = world.view;
      out.cell = cell;
      out.exists = hash(cell, 601) < 0.88;
      out.x = cell * POND_CELL + POND_MIN + hash(cell, 602) * POND_SPAN;
      out.t = POND_T;
      out.y = v.groundY(POND_T);
      out.rimRx = 150 + hash(cell, 603) * 45;
      out.rimRy = v.band * 0.062;
      const k = lerp(0.6, 1, world.season.wetness) + world.weather.fx.groundWet * 0.04;
      out.rx = out.rimRx * k;
      out.ry = out.rimRy * (0.3 + 0.7 * k);
      return out;
    }

    /** First waterhole whose centre lies in [x0, x1] (world x), or null. */
    findPond(x0, x1, world, out) {
      const c0 = Math.floor((x0 - POND_MIN - POND_SPAN) / POND_CELL), c1 = Math.floor((x1 - POND_MIN) / POND_CELL);
      for (let c = c0; c <= c1; c++) {
        this.pondInCell(c, world, out);
        if (out.exists && out.x >= x0 && out.x <= x1) return out;
      }
      return null;
    }

    /** Climbable acacia of a cell (exists=false when the cell is empty). */
    treeInCell(cell, world, out) {
      out.cell = cell;
      out.exists = hash(cell, 501) < 0.8;
      out.x = cell * TREE_CELL + 80 + hash(cell, 502) * 340;
      out.t = 0.7 + hash(cell, 503) * 0.07;
      out.y = world.view.groundY(out.t);
      out.s = 0.9 + hash(cell, 504) * 0.22;
      out.seed = cell * 7 + 13;
      acaciaGeom(out.seed, out.s, out.geom);
      return out;
    }

    /** First free climbable tree with x in [x0, x1], or null. */
    findClimbTree(x0, x1, world, out) {
      const c0 = Math.floor((x0 - 420) / TREE_CELL), c1 = Math.floor((x1 - 80) / TREE_CELL);
      for (let c = c0; c <= c1; c++) {
        this.treeInCell(c, world, out);
        if (out.exists && out.x >= x0 && out.x <= x1 && !this.occupied.has(c)) return out;
      }
      return null;
    }

    // ------------------------------------------------------------------ derived colours
    _colors(pal) {
      const c = this._c;
      if (c.version === pal.version) return c;
      const t = this._tmp, rgb = pal.rgb;
      c.kili = css(mixRGB(t, rgb.mtFar, rgb.haze, 0.36));
      c.mtFar = css(mixRGB(t, rgb.mtFar, rgb.haze, 0.14));
      c.mtNear = css(mixRGB(t, rgb.mtNear, rgb.haze, 0.05));
      c.hillTree = css(mixRGB(t, rgb.leafDark, rgb.hill, 0.42));
      c.mound = css(mixRGB(t, rgb.groundNear, rgb.trunk, 0.42));
      c.moundDark = css(mixRGB(t, rgb.groundNear, rgb.trunkDark, 0.68));
      mixRGB(t, rgb.trunk, BAOBAB_GREY, 0.5); c.baoTrunk = css(t);
      mixRGB(t, rgb.trunkDark, BAOBAB_GREY, 0.3); c.baoDark = css(t);
      mixRGB(t, rgb.trunk, rgb.dust, 0.5); c.giraffe = css(mixRGB(t, t, rgb.haze, 0.3));   // hazy tan silhouette
      for (let r = 0; r < 3; r++) {
        const m = FAR_ROWS[r].mix;
        c.rows[r].trunk = css(mixRGB(t, rgb.trunk, rgb.haze, m));
        c.rows[r].dark = css(mixRGB(t, rgb.leafDark, rgb.haze, m));
        c.rows[r].light = css(mixRGB(t, rgb.leafMid, rgb.haze, m));
      }
      c.version = pal.version;
      return c;
    }

    // ------------------------------------------------------------------ distant layers
    _ridge(ctx, v, offset, baseY, amp, freq, seed, step, floorY) {
      ctx.beginPath();
      ctx.moveTo(-4, floorY);
      for (let sx = -4; sx <= v.w + step; sx += step) {
        ctx.lineTo(sx, baseY - amp * fbm1((sx + offset) * freq, seed, 3));
      }
      ctx.lineTo(v.w + step, floorY);
      ctx.closePath();
      ctx.fill();
    }

    drawBackdrop(ctx, world) {
      const v = world.view, pal = world.palette, fx = world.weather.fx, camX = world.cam.x;
      const hz = v.horizon, c = this._colors(pal), wet = world.season.wetness;
      const snow = fx.snowCover;

      this._drawKili(ctx, world, c);

      // far range
      ctx.fillStyle = c.mtFar;
      this._ridge(ctx, v, camX * PARALLAX.mtFar, hz - 12, 88, 0.0042, 11, 7, hz + 4);
      if (snow > 0.02) {
        ctx.globalAlpha = snow * 0.5; ctx.fillStyle = '#ffffff';
        this._ridge(ctx, v, camX * PARALLAX.mtFar, hz - 12, 88, 0.0042, 11, 9, hz + 4);
        ctx.globalAlpha = 1;
      }
      // near range
      ctx.fillStyle = c.mtNear;
      this._ridge(ctx, v, camX * PARALLAX.mtNear + 300, hz - 2, 50, 0.0078, 23, 6, hz + 4);
      if (snow > 0.02) {
        ctx.globalAlpha = snow * 0.4; ctx.fillStyle = '#ffffff';
        this._ridge(ctx, v, camX * PARALLAX.mtNear + 300, hz - 2, 50, 0.0078, 23, 8, hz + 4);
        ctx.globalAlpha = 1;
      }

      // atmospheric haze pooling at the foot of the mountains
      const hazeA = clamp01(lerp(0.56, 0.34, wet) + fx.fog * 0.4);
      let g = ctx.createLinearGradient(0, hz - 125, 0, hz + 6);
      g.addColorStop(0, pal.alpha('haze', 0));
      g.addColorStop(1, pal.alpha('haze', hazeA));
      ctx.fillStyle = g;
      ctx.fillRect(0, hz - 125, v.w, 131);

      // rolling hills with a sprinkle of distant trees
      const hOff = camX * PARALLAX.hills + 700;
      ctx.fillStyle = pal.css.hill;
      this._ridge(ctx, v, hOff, hz + 3, 26, 0.011, 37, 6, hz + 9);
      ctx.fillStyle = c.hillTree;
      ctx.beginPath();
      const cell = 62;
      const i0 = Math.floor((hOff - 20) / cell), i1 = Math.floor((hOff + v.w + 20) / cell);
      for (let i = i0; i <= i1; i++) {
        if (hash(i, 411) > 0.55) continue;
        const wx = (i + hash(i, 412)) * cell;
        const sx = wx - hOff;
        const y = hz + 3 - 26 * fbm1(wx * 0.011, 37, 3);
        const hgt = 6 + hash(i, 413) * 6, wdt = 6 + hash(i, 414) * 6;
        ctx.rect(sx - 0.6, y - hgt, 1.2, hgt + 1);
        ctx.moveTo(sx + wdt, y - hgt);
        ctx.ellipse(sx, y - hgt, wdt, 2.6, 0, 0, TAU);
      }
      ctx.fill();
      if (snow > 0.02) {
        ctx.globalAlpha = snow * 0.55; ctx.fillStyle = '#ffffff';
        this._ridge(ctx, v, hOff, hz + 3, 26, 0.011, 37, 8, hz + 9);
        ctx.globalAlpha = 1;
      }
    }

    /** Kilimanjaro-style free-standing volcano with a snow cap that grows in snowy weather. */
    _drawKili(ctx, world, c) {
      const v = world.view, hz = v.horizon, pal = world.palette;
      const off = world.cam.x * PARALLAX.kili;
      const k0 = Math.floor((off - 400 - 300) / KILI_SPACING), k1 = Math.floor((off + v.w + 400 - 300) / KILI_SPACING);
      const cap = lerp(0.2, 0.26, world.season.wetness) + world.weather.fx.snowCover * 0.3;
      for (let k = k0; k <= k1; k++) {
        const cx = k * KILI_SPACING + 300 - off;
        const hs = 0.92 + hash(k, 431) * 0.2; // height scale varies a little per mountain
        const base = hz + 2;
        ctx.fillStyle = c.kili;
        ctx.beginPath();
        ctx.moveTo(cx - 332, base);
        for (let xr = -330; xr <= 330; xr += 10) ctx.lineTo(cx + xr, base - kiliHeight(xr) * hs);
        ctx.lineTo(cx + 332, base);
        ctx.closePath();
        ctx.fill();
        // soft shading on the lee side
        ctx.fillStyle = pal.alpha('mtNear', 0.16);
        ctx.beginPath();
        ctx.moveTo(cx + 30, base - kiliHeight(30) * hs);
        for (let xr = 40; xr <= 330; xr += 10) ctx.lineTo(cx + xr, base - kiliHeight(xr) * hs);
        ctx.lineTo(cx + 150, base);
        ctx.closePath();
        ctx.fill();
        // snow cap with a ragged lower edge
        const snowLine = 150 * (1 - cap);
        ctx.fillStyle = pal.css.snowCap;
        ctx.beginPath();
        let started = false;
        for (let xr = -200; xr <= 200; xr += 6) {
          const top = kiliHeight(xr);
          const edge = snowLine + (hash(Math.round(xr / 6) + k * 97, 433) - 0.5) * 22 + Math.abs(xr) * 0.05;
          if (top <= edge) continue;
          if (!started) { ctx.moveTo(cx + xr, base - top * hs); started = true; } else ctx.lineTo(cx + xr, base - top * hs);
        }
        for (let xr = 200; xr >= -200; xr -= 6) {
          const top = kiliHeight(xr);
          const edge = snowLine + (hash(Math.round(xr / 6) + k * 97, 433) - 0.5) * 22 + Math.abs(xr) * 0.05;
          if (top <= edge) continue;
          ctx.lineTo(cx + xr, base - edge * hs);
        }
        if (started) { ctx.closePath(); ctx.fill(); }
      }
    }

    // ------------------------------------------------------------------ ground plane
    drawGround(ctx, world) {
      const v = world.view, pal = world.palette, fx = world.weather.fx, camX = world.cam.x;
      const hz = v.horizon, c = this._colors(pal), wet = world.season.wetness;

      if (this._groundVersion !== pal.version || this._groundKey !== hz + v.h * 7) {
        const g = ctx.createLinearGradient(0, hz, 0, v.h);
        g.addColorStop(0, pal.css.groundFar);
        g.addColorStop(0.42, pal.css.groundMid);
        g.addColorStop(1, pal.css.groundNear);
        this._groundGrad = g; this._groundVersion = pal.version; this._groundKey = hz + v.h * 7;
      }
      ctx.fillStyle = this._groundGrad;
      ctx.fillRect(-8, hz, v.w + 16, v.h - hz + 8);

      // haze lying on the far plain (atmospheric perspective)
      const hazeA = clamp01(lerp(0.5, 0.3, wet) + fx.fog * 0.35);
      const g2 = ctx.createLinearGradient(0, hz, 0, hz + v.band * 0.34);
      g2.addColorStop(0, pal.alpha('haze', hazeA));
      g2.addColorStop(1, pal.alpha('haze', 0));
      ctx.fillStyle = g2;
      ctx.fillRect(0, hz, v.w, v.band * 0.34);

      // far tree lines (three parallax rows, hazier with distance)
      const sway = Math.sin(world.time * 0.8) * (0.6 + Math.abs(world.wind) * 0.03) + world.wind * 0.02;
      for (let r = 0; r < FAR_ROWS.length; r++) {
        const row = FAR_ROWS[r], col = c.rows[r];
        const off = camX * PARALLAX.rows[r] + r * 1000;
        const y = v.groundY(row.t);
        const i0 = Math.floor((off - 120) / row.cell), i1 = Math.floor((off + v.w + 120) / row.cell);
        for (let i = i0; i <= i1; i++) {
          const h = hash(i, 451 + r);
          if (h > 0.72) continue;
          const sx = (i + 0.15 + hash(i, 461 + r) * 0.7) * row.cell - off;
          const s = row.s * (0.8 + hash(i, 471 + r) * 0.45);
          this._drawFarTree(ctx, h, sx, y + (hash(i, 481 + r) - 0.5) * 3, s, i * 31 + r, col, sway * (0.4 + r * 0.3), wet, fx.snowCover);
        }
      }

      // a few giraffes browsing on the far plain (pure scenery: they belong to the distant parallax layer)
      const gOff = camX * PARALLAX.rows[2] + 2400, gCell = 560, gy = v.groundY(0.2);
      const g0 = Math.floor((gOff - 80) / gCell), g1 = Math.floor((gOff + v.w + 80) / gCell);
      ctx.fillStyle = c.giraffe;
      for (let i = g0; i <= g1; i++) {
        const h = hash(i, 571);
        if (h > 0.46) continue;
        const gx = (i + 0.2 + hash(i, 572) * 0.6) * gCell - gOff;
        const gs = 0.35 + hash(i, 573) * 0.08;
        if (h < 0.3) this._drawGiraffe(ctx, gx + 30 * gs + 14, gy - 1.5, gs * 0.8, i + 0.5, world.time);   // a smaller companion
        this._drawGiraffe(ctx, gx, gy, gs, i, world.time);
      }

      // large soft colour patches so the plain is not a flat gradient
      ctx.fillStyle = pal.alpha('groundPatch', 0.26);
      ctx.beginPath();
      const pc = 250;
      const p0 = Math.floor((camX - 260) / pc), p1 = Math.floor((camX + v.w + 260) / pc);
      for (let i = p0; i <= p1; i++) {
        for (let k = 0; k < 2; k++) {
          const t = k === 0 ? 0.26 + hash(i, 491) * 0.3 : 0.62 + hash(i, 492) * 0.36;
          const sx = (i + hash(i, 493 + k)) * pc - camX;
          const rx = (90 + hash(i, 495 + k) * 90) * v.depthScale(t);
          ctx.moveTo(sx + rx, v.groundY(t));
          ctx.ellipse(sx, v.groundY(t), rx, rx * 0.075 * (0.5 + t), 0, 0, TAU);
        }
      }
      ctx.fill();

      // snow blanket
      if (fx.snowCover > 0.01) {
        const g3 = ctx.createLinearGradient(0, hz, 0, v.h);
        g3.addColorStop(0, 'rgba(250,252,255,' + (0.92 * fx.snowCover).toFixed(3) + ')');
        g3.addColorStop(1, 'rgba(236,242,252,' + (0.8 * fx.snowCover).toFixed(3) + ')');
        ctx.fillStyle = g3;
        ctx.fillRect(0, hz, v.w, v.h - hz);
      }
    }

    /** Distant giraffe silhouette (about 112·s units tall); the neck sways slowly as it browses. */
    _drawGiraffe(ctx, x, y, s, seed, time) {
      ctx.beginPath();
      // legs, tail, sloping body
      ctx.rect(x - 17 * s, y - 50 * s, 3.4 * s, 50 * s);
      ctx.rect(x - 11 * s, y - 50 * s, 3.2 * s, 50 * s);
      ctx.rect(x + 12 * s, y - 54 * s, 3.4 * s, 54 * s);
      ctx.rect(x + 18 * s, y - 54 * s, 3.2 * s, 54 * s);
      ctx.rect(x - 25.5 * s, y - 64 * s, 1.5 * s, 21 * s);
      ctx.moveTo(x - 24 * s, y - 50 * s);
      ctx.lineTo(x - 22 * s, y - 66 * s);
      ctx.lineTo(x + 20 * s, y - 78 * s);
      ctx.lineTo(x + 26 * s, y - 56 * s);
      ctx.lineTo(x + 20 * s, y - 48 * s);
      ctx.closePath();
      ctx.fill();
      // neck and head, hinged at the shoulders
      ctx.save();
      ctx.translate(x + 19 * s, y - 72 * s);
      ctx.rotate(Math.sin(time * 0.5 + seed * 2.1) * 0.07);
      ctx.beginPath();
      ctx.moveTo(-5 * s, 2 * s); ctx.lineTo(18 * s, -44 * s); ctx.lineTo(24 * s, -42 * s); ctx.lineTo(6 * s, 6 * s);
      ctx.closePath();
      ctx.moveTo(18 * s, -47 * s); ctx.lineTo(32 * s, -43 * s); ctx.lineTo(31 * s, -39.5 * s); ctx.lineTo(21 * s, -39 * s);
      ctx.closePath();
      ctx.rect(19 * s, -51 * s, 1.3 * s, 5 * s);
      ctx.rect(22 * s, -50.5 * s, 1.3 * s, 5 * s);
      ctx.fill();
      ctx.restore();
    }

    /** Simplified distant tree. h selects the species. */
    _drawFarTree(ctx, h, x, y, s, seed, col, sway, lush, snow) {
      if (h < 0.5) {
        // umbrella acacia
        const H = 175 * s * (0.8 + hash(seed, 1) * 0.4), W = 205 * s * (0.8 + hash(seed, 2) * 0.5);
        const lean = (hash(seed, 3) - 0.5) * 0.3;
        const fxp = x + lean * H * 0.4, fy = y - H * 0.5;
        const cx = x + lean * H * 0.85 + sway, cy = y - H * 0.88;
        ctx.strokeStyle = col.trunk;
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1, 12 * s);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(fxp, fy); ctx.stroke();
        ctx.lineWidth = Math.max(0.7, 5 * s);
        ctx.beginPath();
        ctx.moveTo(fxp, fy); ctx.lineTo(cx - W * 0.3, cy + H * 0.04);
        ctx.moveTo(fxp, fy); ctx.lineTo(cx, cy + H * 0.02);
        ctx.moveTo(fxp, fy); ctx.lineTo(cx + W * 0.3, cy + H * 0.04);
        ctx.stroke();
        const k = lerp(0.84, 1, lush);
        ctx.fillStyle = col.dark;
        ctx.beginPath(); ctx.ellipse(cx, cy, W * 0.5 * k, H * 0.085, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = snow > 0.3 ? '#f4f7fb' : col.light;
        ctx.beginPath(); ctx.ellipse(cx - W * 0.04, cy - H * 0.045, W * 0.38 * k, H * 0.055, 0, 0, TAU); ctx.fill();
      } else if (h < 0.62) {
        // baobab
        const H = 150 * s, w = 22 * s;
        ctx.fillStyle = col.trunk;
        ctx.beginPath();
        ctx.moveTo(x - w * 1.1, y);
        ctx.quadraticCurveTo(x - w * 1.1, y - H * 0.6, x - w * 0.55, y - H * 0.8);
        ctx.lineTo(x + w * 0.55, y - H * 0.8);
        ctx.quadraticCurveTo(x + w * 1.1, y - H * 0.6, x + w * 1.1, y);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = col.trunk;
        ctx.lineWidth = Math.max(0.8, w * 0.28);
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const kx = i / 3 - 0.5;
          ctx.moveTo(x + kx * w, y - H * 0.78);
          ctx.lineTo(x + kx * w * 4 + sway * 0.4, y - H * (1 + (0.5 - Math.abs(kx)) * 0.2));
        }
        ctx.stroke();
        ctx.fillStyle = col.dark;
        ctx.beginPath();
        const fr = (5 + 7 * lush) * s * 1.6;
        for (let i = 0; i < 4; i++) {
          const kx = i / 3 - 0.5;
          const ex = x + kx * w * 4 + sway * 0.4, ey = y - H * (1 + (0.5 - Math.abs(kx)) * 0.2);
          ctx.moveTo(ex + fr, ey - fr * 0.4);
          ctx.arc(ex, ey - fr * 0.4, fr, 0, TAU);
        }
        ctx.fill();
      } else {
        // shrub
        const r = 26 * s;
        ctx.fillStyle = col.dark;
        ctx.beginPath();
        ctx.moveTo(x - r * 0.2, y - r * 0.5); ctx.arc(x - r * 0.9, y - r * 0.5, r * 0.7, 0, TAU);
        ctx.moveTo(x + r, y - r * 0.8); ctx.arc(x, y - r * 0.8, r, 0, TAU);
        ctx.moveTo(x + r * 1.6, y - r * 0.45); ctx.arc(x + r * 0.95, y - r * 0.45, r * 0.65, 0, TAU);
        ctx.fill();
        ctx.fillStyle = col.light;
        ctx.beginPath(); ctx.arc(x - r * 0.15, y - r * 1.05, r * 0.6, 0, TAU); ctx.fill();
      }
    }

    // ------------------------------------------------------------------ ground detail (ponds, tufts, flowers)
    /** Refresh the list of waterholes near the view (≤ 3). */
    _visiblePonds(world) {
      const v = world.view, camX = world.cam.x;
      let n = 0;
      const c0 = Math.floor((camX - 260 - POND_MIN - POND_SPAN) / POND_CELL), c1 = Math.floor((camX + v.w + 260 - POND_MIN) / POND_CELL);
      for (let cI = c0; cI <= c1 && n < this._ponds.length; cI++) {
        const p = this.pondInCell(cI, world, this._ponds[n]);
        if (p.exists && p.x + p.rimRx * 1.2 > camX - 20 && p.x - p.rimRx * 1.2 < camX + v.w + 20) n++;
      }
      this._pondCount = n;
    }

    _insidePond(wx, y) {
      for (let i = 0; i < this._pondCount; i++) {
        const p = this._ponds[i];
        const dx = (wx - p.x) / (p.rimRx * 1.1), dy = (y - p.y) / (p.rimRy * 1.25);
        if (dx * dx + dy * dy < 1) return true;
      }
      return false;
    }

    /** Waterholes currently near the view (refreshed once per update). */
    get ponds() { return this._ponds; }
    get pondCount() { return this._pondCount; }

    update(world) { this._visiblePonds(world); }

    drawPonds(ctx, world) {
      const pal = world.palette, fx = world.weather.fx, camX = world.cam.x, wet = world.season.wetness;
      for (let i = 0; i < this._pondCount; i++) {
        const p = this._ponds[i];
        const cx = p.x - camX, cy = p.y;
        // sunken muddy bank (thicker on the far side → the water sits lower than the plain)
        ctx.fillStyle = pal.css.mud;
        ctx.beginPath(); ctx.ellipse(cx, cy - p.rimRy * 0.08, p.rimRx * 1.07, p.rimRy * 1.2, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = pal.alpha('groundFar', 0.38);
        ctx.beginPath(); ctx.ellipse(cx, cy + p.rimRy * 0.06, p.rimRx * 1.0, p.rimRy * 1.02, 0, 0, TAU); ctx.fill();
        // drying mud cracks exposed around the shrunken water in the dry season
        const dry = 1 - wet;
        if (dry > 0.05) {
          ctx.strokeStyle = pal.alpha('trunkDark', 0.34 * dry);
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          for (let k = 0; k < 16; k++) {
            const a = (k / 16) * TAU + hash(p.cell * 16 + k, 611) * 0.3;
            const r0 = 0.72 + hash(p.cell * 16 + k, 612) * 0.08, r1 = 0.96;
            ctx.moveTo(cx + Math.cos(a) * p.rimRx * r0, cy + Math.sin(a) * p.rimRy * r0);
            ctx.lineTo(cx + Math.cos(a + 0.08) * p.rimRx * r1, cy + Math.sin(a + 0.08) * p.rimRy * r1);
          }
          ctx.stroke();
        }
        // water
        const g = ctx.createLinearGradient(0, cy - p.ry, 0, cy + p.ry);
        g.addColorStop(0, pal.css.water);
        g.addColorStop(1, pal.css.waterDeep);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.ellipse(cx, cy, p.rx, p.ry, 0, 0, TAU); ctx.fill();
        // sky reflection + moving glints
        ctx.fillStyle = pal.alpha('skyBot', 0.34);
        ctx.beginPath(); ctx.ellipse(cx - p.rx * 0.12, cy - p.ry * 0.36, p.rx * 0.66, p.ry * 0.36, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = pal.alpha('waterShine', 0.6 * (0.35 + 0.65 * fx.sun));
        ctx.lineWidth = 1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const ph = world.time * 0.5 + k * 1.7;
          const gx = cx + Math.sin(ph * 0.7 + k) * p.rx * 0.55;
          const gy = cy + (k / 4 - 0.45) * p.ry * 1.1;
          const len = p.rx * (0.06 + 0.05 * Math.sin(ph));
          ctx.moveTo(gx - len, gy); ctx.lineTo(gx + len, gy);
        }
        ctx.stroke();
        if (fx.snowCover > 0.02) {
          ctx.fillStyle = 'rgba(240,247,255,' + (fx.snowCover * 0.55).toFixed(3) + ')';
          ctx.beginPath(); ctx.ellipse(cx, cy, p.rx, p.ry, 0, 0, TAU); ctx.fill();
        }
        // reeds at both ends
        ctx.strokeStyle = pal.css.grassB;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        const lean = world.wind * 0.05 + Math.sin(world.time * 1.4 + p.cell) * 1.2;
        for (let k = 0; k < 14; k++) {
          const side = k < 7 ? -1 : 1;
          const bx = cx + side * p.rimRx * (0.86 + hash(p.cell * 20 + k, 621) * 0.2);
          const by = cy + (hash(p.cell * 20 + k, 622) - 0.4) * p.rimRy * 0.9;
          const hgt = 9 + hash(p.cell * 20 + k, 623) * 12;
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + lean * 0.4, by - hgt * 0.6, bx + lean + (hash(p.cell * 20 + k, 624) - 0.5) * 5, by - hgt);
        }
        ctx.stroke();
      }
    }

    drawTufts(ctx, world) {
      const v = world.view, pal = world.palette, camX = world.cam.x, wet = world.season.wetness;
      const wind = world.wind, time = world.time;
      const density = lerp(0.5, 0.86, wet);
      const grow = lerp(0.78, 1.3, wet);
      const bloom = smoothstep(0.5, 0.95, wet) * (1 - world.weather.fx.snowCover);
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass === 0 ? pal.css.grassB : pal.css.grassA;
        ctx.lineCap = 'round';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (let r = 0; r < TUFT_ROWS.length; r++) {
          const t = TUFT_ROWS[r], ds = v.depthScale(t);
          const cell = 46 * ds, y0 = v.groundY(t);
          const i0 = Math.floor((camX - 20) / cell), i1 = Math.floor((camX + v.w + 20) / cell);
          for (let i = i0; i <= i1; i++) {
            const h = hash(i, 700 + r);
            if (h > density || (h * 37 % 1 < 0.5 ? 0 : 1) !== pass) continue;
            const wx = (i + hash(i, 720 + r)) * cell;
            const y = y0 + (hash(i, 740 + r) - 0.5) * v.band * 0.07;
            if (this._pondCount > 0 && this._insidePond(wx, y)) continue;
            const x = wx - camX;
            const hgt = (6 + hash(i, 760 + r) * 9) * ds * grow;
            const bend = wind * 0.045 * ds + Math.sin(time * 1.7 + wx * 0.045) * (1 + Math.abs(wind) * 0.03) * ds;
            for (let b = -1; b <= 1; b++) {
              const tipX = x + b * hgt * 0.42 + bend;
              ctx.moveTo(x + b * 1.2, y);
              ctx.quadraticCurveTo(x + b * hgt * 0.16, y - hgt * 0.55, tipX, y - hgt * (b === 0 ? 1 : 0.78));
            }
          }
        }
        ctx.stroke();
      }
      // wet-season wildflowers
      if (bloom > 0.02) {
        ctx.globalAlpha = bloom;
        for (let col = 0; col < FLOWER_COLORS.length; col++) {
          ctx.fillStyle = FLOWER_COLORS[col];
          ctx.beginPath();
          for (let r = 0; r < TUFT_ROWS.length; r++) {
            const t = TUFT_ROWS[r], ds = v.depthScale(t);
            const cell = 46 * ds, y0 = v.groundY(t);
            const i0 = Math.floor((camX - 20) / cell), i1 = Math.floor((camX + v.w + 20) / cell);
            for (let i = i0; i <= i1; i++) {
              const hf = hash(i, 780 + r);
              if (hf > 0.34 || ((hf * 97) | 0) % FLOWER_COLORS.length !== col) continue;
              const wx = (i + hash(i, 790 + r)) * cell;
              const y = y0 + (hash(i, 795 + r) - 0.5) * v.band * 0.08;
              if (this._pondCount > 0 && this._insidePond(wx, y)) continue;
              const x = wx - camX + Math.sin(time * 1.7 + wx * 0.045) * ds;
              const rr = (1 + hash(i, 797 + r) * 0.8) * ds;
              ctx.moveTo(x + rr, y - 5 * ds);
              ctx.arc(x, y - 5 * ds, rr, 0, TAU);
            }
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }

    // ------------------------------------------------------------------ depth-sorted props
    /** Fills the reusable prop list with everything standing on the playfield near the view. */
    collectProps(world) {
      const v = world.view, camX = world.cam.x;
      const x0 = camX - 190, x1 = camX + v.w + 190;
      const props = this._props;
      let n = 0;
      // climbable umbrella acacias
      for (let cI = Math.floor((x0 - 420) / TREE_CELL); cI <= Math.floor((x1 - 80) / TREE_CELL); cI++) {
        const tr = this.treeInCell(cI, world, this._tree);
        if (!tr.exists || tr.x < x0 || tr.x > x1 || n >= props.length) continue;
        const p = props[n++];
        p.kind = 'acacia'; p.x = tr.x; p.y = tr.y; p.t = tr.t; p.s = tr.s; p.seed = tr.seed; p.cell = cI; p.climbable = true;
      }
      // back row (behind the elephants): smaller acacias and baobabs
      for (let cI = Math.floor((x0 - 370) / BACK_CELL); cI <= Math.floor((x1 - 40) / BACK_CELL); cI++) {
        if (hash(cI, 521) > 0.62) continue;
        const x = cI * BACK_CELL + 40 + hash(cI, 523) * 330;
        if (x < x0 || x > x1 || n >= props.length) continue;
        const p = props[n++];
        const bao = hash(cI, 522) < 0.4;
        p.kind = bao ? 'baobab' : 'acacia';
        p.x = x; p.t = 0.25 + hash(cI, 524) * 0.035; p.y = v.groundY(p.t);
        p.s = bao ? 0.58 + hash(cI, 525) * 0.16 : 0.5 + hash(cI, 525) * 0.16;
        p.seed = cI * 11 + 5; p.cell = cI; p.climbable = false;
      }
      // bushes, rocks, termite mounds
      for (let cI = Math.floor((x0 - 120) / SMALL_CELL); cI <= Math.floor(x1 / SMALL_CELL); cI++) {
        const h = hash(cI, 541);
        if (h > 0.6) continue;
        const x = cI * SMALL_CELL + hash(cI, 542) * 120;
        if (x < x0 || x > x1 || n >= props.length) continue;
        const sel = hash(cI, 543);
        const t = sel < 0.4 ? lerp(0.3, 0.44, sel / 0.4) : lerp(0.64, 0.97, (sel - 0.4) / 0.6);
        const p = props[n++];
        p.kind = h < 0.27 ? 'bush' : h < 0.46 ? 'rock' : 'mound';
        p.x = x; p.t = t; p.y = v.groundY(t);
        p.s = v.depthScale(t) * (0.7 + hash(cI, 544) * 0.6);
        p.seed = cI * 13 + 3; p.cell = cI; p.climbable = false;
      }
      this._propCount = n;
      return n;
    }

    get props() { return this._props; }
    get propCount() { return this._propCount; }

    drawPropShadows(ctx, world) {
      const camX = world.cam.x;
      ctx.fillStyle = world.shadowStyle;
      ctx.beginPath();
      for (let i = 0; i < this._propCount; i++) {
        const p = this._props[i];
        const x = p.x - camX;
        if (p.kind === 'acacia') {
          const g = acaciaGeom(p.seed, p.s, this._geom);
          ctx.moveTo(x + g.crownX * 0.45 + g.W * 0.46, p.y + 2);
          ctx.ellipse(x + g.crownX * 0.45, p.y + 2, g.W * 0.46, g.W * 0.05, 0, 0, TAU);
        } else if (p.kind === 'baobab') {
          ctx.moveTo(x + 70 * p.s, p.y + 1);
          ctx.ellipse(x, p.y + 1, 70 * p.s, 7 * p.s, 0, 0, TAU);
        } else {
          ctx.moveTo(x + 12 * p.s, p.y + 0.5);
          ctx.ellipse(x, p.y + 0.5, 12 * p.s, 2.6 * p.s, 0, 0, TAU);
        }
      }
      ctx.fill();
    }

    drawProp(ctx, p, world) {
      const pal = world.palette, fx = world.weather.fx, wet = world.season.wetness;
      const x = p.x - world.cam.x;
      ctx.save();
      ctx.translate(x, p.y);
      const swayAmp = 1.4 + Math.abs(world.wind) * 0.075;
      const sway = (Math.sin(world.time * 0.9 + p.seed) * swayAmp + world.wind * 0.07) * p.s + world.tornadoLean(p.x) * 9 * p.s;
      switch (p.kind) {
        case 'acacia': this._drawAcacia(ctx, p, pal, sway, wet, fx.snowCover); break;
        case 'baobab': this._drawBaobab(ctx, p, pal, sway, wet, fx.snowCover); break;
        case 'bush': this._drawBush(ctx, p, pal, sway * 0.3, wet, fx.snowCover); break;
        case 'rock': this._drawRock(ctx, p, pal, fx.snowCover); break;
        default: this._drawMound(ctx, p, pal, fx.snowCover);
      }
      ctx.restore();
    }

    _drawAcacia(ctx, p, pal, sway, lush, snow) {
      const g = acaciaGeom(p.seed, p.s, this._geom), s = p.s, tw = g.tw, H = g.H, W = g.W;
      const fx = g.forkX + sway * 0.25, fy = g.forkY;
      const cx = g.crownX + sway, cy = g.crownY;
      // trunk with root flare
      ctx.fillStyle = pal.css.trunk;
      ctx.beginPath();
      ctx.moveTo(-tw * 0.95, 0);
      ctx.quadraticCurveTo(-tw * 0.4, -H * 0.16, fx - tw * 0.32, fy);
      ctx.lineTo(fx + tw * 0.32, fy);
      ctx.quadraticCurveTo(tw * 0.42, -H * 0.16, tw, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = pal.css.trunkDark;
      ctx.beginPath();
      ctx.moveTo(tw * 0.3, 0);
      ctx.quadraticCurveTo(tw * 0.16, -H * 0.2, fx + tw * 0.06, fy);
      ctx.lineTo(fx + tw * 0.32, fy);
      ctx.quadraticCurveTo(tw * 0.42, -H * 0.16, tw, 0);
      ctx.closePath();
      ctx.fill();
      // spreading limbs
      ctx.strokeStyle = pal.css.trunk;
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i++) {
        const k = i / 3 - 0.5;
        const ax = cx + k * W * 0.72, ay = cy + Math.abs(k) * H * 0.05 + H * 0.035;
        ctx.lineWidth = tw * (0.38 - Math.abs(k) * 0.14);
        ctx.beginPath();
        ctx.moveTo(fx, fy + 2 * s);
        ctx.quadraticCurveTo(fx + (ax - fx) * 0.28, fy - H * 0.2, ax, ay);
        ctx.stroke();
      }
      // low resting limb used by leopards
      if (p.climbable) {
        const bx = g.perchBaseX + sway * 0.1, by = g.perchBaseY;
        const ex = bx + g.perchLen, ey = by - 6 * s;
        ctx.strokeStyle = pal.css.trunk;
        ctx.lineWidth = tw * 0.46;
        ctx.beginPath();
        ctx.moveTo(bx - 2 * s, by + 2 * s);
        ctx.quadraticCurveTo(bx + g.perchLen * 0.45, by + 5 * s, ex, ey);
        ctx.stroke();
        ctx.lineWidth = tw * 0.2;
        ctx.beginPath();
        ctx.moveTo(ex - 4 * s, ey);
        ctx.lineTo(ex + 13 * s + sway * 0.2, ey - 13 * s);
        ctx.stroke();
        ctx.fillStyle = pal.css.leafDark;
        ctx.beginPath(); ctx.ellipse(ex + 15 * s + sway * 0.25, ey - 17 * s, 19 * s, 6.5 * s, -0.12, 0, TAU); ctx.fill();
        ctx.fillStyle = pal.css.leafMid;
        ctx.beginPath(); ctx.ellipse(ex + 13 * s + sway * 0.25, ey - 20.5 * s, 14 * s, 4.6 * s, -0.12, 0, TAU); ctx.fill();
      }
      // canopy: three stacked rows of flattened lobes (dark underside → sun-lit top)
      const k = lerp(0.8, 1, lush);
      const rows = 3;
      for (let r = 0; r < rows; r++) {
        const count = 6 - r;
        const half = W * [0.4, 0.33, 0.22][r];
        const yOff = -H * [0, 0.045, 0.086][r];
        ctx.fillStyle = r === 0 ? pal.css.leafDark : r === 1 ? pal.css.leafMid : pal.css.leafLight;
        ctx.beginPath();
        for (let j = 0; j < count; j++) {
          const xn = (j / (count - 1)) * 2 - 1;
          const hj = hash(p.seed * 8 + j, 110 + r);
          const lx = cx + xn * half + (hj - 0.5) * W * 0.05;
          const ly = cy + yOff + xn * xn * H * 0.026;
          const rx = W * [0.15, 0.135, 0.11][r] * (0.86 + hj * 0.34) * k;
          const ry = H * [0.056, 0.05, 0.038][r] * (0.9 + hj * 0.3) * k;
          ctx.moveTo(lx + rx, ly);
          ctx.ellipse(lx, ly, rx, ry, 0, 0, TAU);
        }
        ctx.fill();
      }
      // dry-season bare twigs poking out of the thin canopy
      if (lush < 0.6) {
        ctx.strokeStyle = pal.alpha('trunk', 0.8 * (1 - lush / 0.6));
        ctx.lineWidth = Math.max(0.7, 1.2 * s);
        ctx.beginPath();
        for (let j = 0; j < 5; j++) {
          const hj = hash(p.seed * 8 + j, 131);
          const tx = cx + (hj - 0.5) * W * 0.8, ty = cy - H * 0.1;
          ctx.moveTo(tx, ty + H * 0.03);
          ctx.lineTo(tx + (hj - 0.5) * 10 * s, ty - H * (0.03 + hj * 0.035));
        }
        ctx.stroke();
      }
      // wet-season blossom
      if (lush > 0.55 && snow < 0.5) {
        ctx.fillStyle = 'rgba(255,236,150,' + ((lush - 0.55) / 0.45 * 0.9).toFixed(3) + ')';
        ctx.beginPath();
        for (let j = 0; j < 9; j++) {
          const hj = hash(p.seed * 8 + j, 141), hk = hash(p.seed * 8 + j, 142);
          const bx = cx + (hj - 0.5) * W * 0.78, by = cy - H * (0.03 + hk * 0.1);
          ctx.moveTo(bx + 1.5 * s, by);
          ctx.arc(bx, by, 1.5 * s, 0, TAU);
        }
        ctx.fill();
      }
      // snow resting on the crown
      if (snow > 0.02) {
        ctx.fillStyle = 'rgba(250,252,255,' + (snow * 0.92).toFixed(3) + ')';
        ctx.beginPath();
        for (let j = 0; j < 4; j++) {
          const xn = (j / 3) * 2 - 1;
          const lx = cx + xn * W * 0.26, ly = cy - H * 0.1 + xn * xn * H * 0.02;
          ctx.moveTo(lx + W * 0.12, ly);
          ctx.ellipse(lx, ly, W * 0.12, H * 0.022, 0, 0, TAU);
        }
        ctx.fill();
      }
    }

    _drawBaobab(ctx, p, pal, sway, lush, snow) {
      const c = this._c, s = p.s, H = 150 * s, w = 24 * s;
      ctx.fillStyle = c.baoTrunk;
      ctx.beginPath();
      ctx.moveTo(-w * 1.18, 0);
      ctx.bezierCurveTo(-w * 1.2, -H * 0.4, -w * 0.9, -H * 0.72, -w * 0.62, -H * 0.82);
      ctx.lineTo(w * 0.62, -H * 0.82);
      ctx.bezierCurveTo(w * 0.9, -H * 0.72, w * 1.2, -H * 0.4, w * 1.18, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c.baoDark;
      ctx.beginPath();
      ctx.moveTo(w * 0.4, 0);
      ctx.bezierCurveTo(w * 0.55, -H * 0.4, w * 0.42, -H * 0.7, w * 0.26, -H * 0.82);
      ctx.lineTo(w * 0.62, -H * 0.82);
      ctx.bezierCurveTo(w * 0.9, -H * 0.72, w * 1.2, -H * 0.4, w * 1.18, 0);
      ctx.closePath();
      ctx.fill();
      // stubby crown of branches
      ctx.strokeStyle = c.baoTrunk;
      ctx.lineCap = 'round';
      const n = 5;
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1) - 0.5, hj = hash(p.seed * 6 + i, 151);
        const bx = k * w * 1.1, by = -H * 0.8;
        const ex = k * w * 4.3 + sway * 0.5 + (hj - 0.5) * 8 * s;
        const ey = -H * (1.0 + (0.5 - Math.abs(k)) * 0.24 + hj * 0.06);
        ctx.lineWidth = w * 0.3;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + (ex - bx) * 0.3, by - H * 0.13, ex, ey);
        ctx.stroke();
        ctx.lineWidth = w * 0.12;
        ctx.beginPath();
        ctx.moveTo(ex, ey); ctx.lineTo(ex + k * w - 4 * s, ey - 10 * s);
        ctx.moveTo(ex, ey); ctx.lineTo(ex + k * w + 6 * s, ey - 8 * s);
        ctx.stroke();
      }
      // foliage tufts: nearly bare in the dry season, leafy in the wet season
      const fr = lerp(4, 13, lush) * s;
      for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass === 0 ? pal.css.leafDark : (snow > 0.3 ? '#f4f7fb' : pal.css.leafLight);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const k = i / (n - 1) - 0.5, hj = hash(p.seed * 6 + i, 151);
          const ex = k * w * 4.3 + sway * 0.5 + (hj - 0.5) * 8 * s;
          const ey = -H * (1.0 + (0.5 - Math.abs(k)) * 0.24 + hj * 0.06);
          if (pass === 0) {
            ctx.moveTo(ex + fr, ey - 8 * s); ctx.arc(ex, ey - 8 * s, fr, 0, TAU);
            ctx.moveTo(ex + k * w + fr * 0.8, ey - 13 * s); ctx.arc(ex + k * w, ey - 13 * s, fr * 0.8, 0, TAU);
          } else {
            ctx.moveTo(ex - 2 * s + fr * 0.6, ey - 11 * s); ctx.arc(ex - 2 * s, ey - 11 * s, fr * 0.6, 0, TAU);
          }
        }
        ctx.fill();
      }
    }

    _drawBush(ctx, p, pal, sway, lush, snow) {
      const s = p.s * lerp(0.86, 1.08, lush);
      ctx.fillStyle = pal.css.leafDark;
      ctx.beginPath();
      ctx.moveTo(-7 * s + 7 * s, -5 * s); ctx.arc(-7 * s, -5 * s, 7 * s, 0, TAU);
      ctx.moveTo(sway + 8.5 * s, -8 * s); ctx.arc(sway, -8 * s, 8.5 * s, 0, TAU);
      ctx.moveTo(7 * s + 6.5 * s, -5 * s); ctx.arc(7 * s, -5 * s, 6.5 * s, 0, TAU);
      ctx.fill();
      ctx.fillStyle = snow > 0.3 ? '#f4f7fb' : pal.css.leafMid;
      ctx.beginPath();
      ctx.moveTo(-2 * s + sway + 5 * s, -10.5 * s); ctx.arc(-2 * s + sway, -10.5 * s, 5 * s, 0, TAU);
      ctx.moveTo(6 * s + 3.4 * s, -8 * s); ctx.arc(6 * s, -8 * s, 3.4 * s, 0, TAU);
      ctx.fill();
    }

    _drawRock(ctx, p, pal, snow) {
      const s = p.s;
      ctx.fillStyle = pal.css.rockDark;
      ctx.beginPath();
      ctx.moveTo(-11 * s, 0); ctx.lineTo(-8 * s, -6 * s); ctx.lineTo(-2 * s, -10 * s);
      ctx.lineTo(6 * s, -8 * s); ctx.lineTo(11 * s, -3 * s); ctx.lineTo(10 * s, 0);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = snow > 0.3 ? '#f4f7fb' : pal.css.rock;
      ctx.beginPath();
      ctx.moveTo(-8 * s, -6 * s); ctx.lineTo(-2 * s, -10 * s); ctx.lineTo(6 * s, -8 * s);
      ctx.lineTo(3 * s, -4.5 * s); ctx.lineTo(-4 * s, -4 * s);
      ctx.closePath(); ctx.fill();
    }

    _drawMound(ctx, p, pal, snow) {
      const c = this._c, s = p.s;
      ctx.fillStyle = c.mound;
      ctx.beginPath();
      ctx.moveTo(-9 * s, 0);
      ctx.bezierCurveTo(-8 * s, -10 * s, -5 * s, -16 * s, -3 * s, -24 * s);
      ctx.bezierCurveTo(-2 * s, -29 * s, 2 * s, -30 * s, 3 * s, -24 * s);
      ctx.bezierCurveTo(5 * s, -16 * s, 9 * s, -9 * s, 10 * s, 0);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = c.moundDark;
      ctx.beginPath();
      ctx.moveTo(1.5 * s, 0);
      ctx.bezierCurveTo(2.5 * s, -10 * s, 1.5 * s, -20 * s, 1 * s, -27.5 * s);
      ctx.bezierCurveTo(2 * s, -28 * s, 2.6 * s, -27 * s, 3 * s, -24 * s);
      ctx.bezierCurveTo(5 * s, -16 * s, 9 * s, -9 * s, 10 * s, 0);
      ctx.closePath(); ctx.fill();
      if (snow > 0.3) {
        ctx.fillStyle = '#f4f7fb';
        ctx.beginPath(); ctx.ellipse(0, -26 * s, 3.4 * s, 2.2 * s, 0, 0, TAU); ctx.fill();
      }
    }

    // ------------------------------------------------------------------ foreground grass (nearest parallax layers)
    drawForeground(ctx, world) {
      const v = world.view, pal = world.palette, wet = world.season.wetness, fx = world.weather.fx;
      const camX = world.cam.x, wind = world.wind, time = world.time;
      const gb = v.groundBottom;
      const lush = lerp(0.78, 1.18, wet);
      const snow = fx.snowCover;
      // three rows, each nearer, taller, darker and faster-scrolling than the one before
      for (let row = 0; row < 3; row++) {
        const par = FG_PARALLAX[row];
        const off = camX * par;
        const baseY = row === 2 ? Math.max(v.h + 6, gb + 58) : gb + (row === 0 ? 12 : 34);
        const spacing = FG_SPACING[row];
        const hMin = FG_HEIGHT[row] * lush, hVar = FG_VARIATION[row] * lush;
        const key = row === 0 ? 'grassFront' : row === 1 ? 'grassFrontDark' : 'grassFrontDeep';
        const i0 = Math.floor((off - 30) / spacing), i1 = Math.floor((off + v.w + 30) / spacing);
        if (snow > 0.02) {
          mixRGB(this._tmp, pal.rgb[key], WHITE, snow * 0.45);
          ctx.fillStyle = css(this._tmp);
        } else {
          ctx.fillStyle = pal.css[key];
        }
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const h1 = hash(i, 801 + row);
          const wx = (i + h1 * 0.8) * spacing;
          const x = wx - off;
          const hgt = hMin + hash(i, 811 + row) * hVar;
          const k = hgt / 44;
          const bend = (wind * 0.13 + Math.sin(time * 1.5 + wx * 0.04 + h1 * 3) * (2.6 + Math.abs(wind) * 0.07)
            + world.tornadoLean(camX + x) * 16) * k + (h1 - 0.5) * 9;
          const bw = (1.5 + h1 * 1.1) * (row === 2 ? 1.5 : 1);
          ctx.moveTo(x - bw, baseY);
          ctx.quadraticCurveTo(x - bw * 0.3 + bend * 0.35, baseY - hgt * 0.6, x + bend, baseY - hgt);
          ctx.quadraticCurveTo(x + bw * 0.9 + bend * 0.4, baseY - hgt * 0.55, x + bw, baseY);
          ctx.closePath();
        }
        if (baseY < v.h) ctx.rect(0, baseY - 1, v.w, v.h - baseY + 2);   // solid turf below the blades
        ctx.fill();
        // dry-season seed heads catch the light
        if (row === 0) {
          const seedA = (1 - wet) * 0.9 * (1 - snow);
          if (seedA > 0.03) {
            ctx.fillStyle = pal.alpha('grassA', seedA);
            ctx.beginPath();
            for (let i = i0; i <= i1; i++) {
              if (hash(i, 821) > 0.3) continue;
              const h1 = hash(i, 801);
              const wx = (i + h1 * 0.8) * spacing;
              const x = wx - off;
              const hgt = hMin + hash(i, 811) * hVar;
              const k = hgt / 44;
              const bend = (wind * 0.13 + Math.sin(time * 1.5 + wx * 0.04 + h1 * 3) * (2.6 + Math.abs(wind) * 0.07)
                + world.tornadoLean(camX + x) * 16) * k + (h1 - 0.5) * 9;
              const tx = x + bend, ty = baseY - hgt;
              const ang = Math.atan2(-hgt * 0.4, bend * 0.6 || 0.001);
              ctx.moveTo(tx + Math.cos(ang) * 4.4, ty + Math.sin(ang) * 4.4);
              ctx.ellipse(tx, ty, 4.4, 1.5, ang, 0, TAU);
            }
            ctx.fill();
          }
        }
      }
    }
  }

  Terrain.PARALLAX = PARALLAX;
  Terrain.POND_T = POND_T;
  S.Terrain = Terrain;
  S.acaciaGeom = acaciaGeom;
})(window.Savanna = window.Savanna || {});
