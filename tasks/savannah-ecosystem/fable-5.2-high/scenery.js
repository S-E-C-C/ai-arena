'use strict';
/* ==========================================================================
 * scenery.js — SeasonManager, Palette (season × weather colour blending) and
 *              the parallax scenery: sky, sun, clouds, mountains, hills,
 *              ground, waterhole, puddles, grass, trees and props.
 * ========================================================================== */

const SEASON_LENGTH = 60;   // seconds per season (auto-rotation)
const SEASON_FADE = 7;      // seconds for the visual / behavioural cross-fade

class SeasonManager {
  constructor() {
    this.current = 'dry';
    this.raw = 0;            // linear transition progress 0 (dry) … 1 (wet)
    this.blend = 0;          // eased version used by everything else
    this.timer = 0;
    this.duration = SEASON_LENGTH;
    this.listeners = [];
  }
  get remaining() { return Math.max(0, this.duration - this.timer); }
  get progress() { return clamp(this.timer / this.duration, 0, 1); }
  onChange(fn) { this.listeners.push(fn); }

  toggle(manual) {
    this.current = this.current === 'dry' ? 'wet' : 'dry';
    this.timer = 0;                                    // manual switch restarts the 60 s clock
    for (const fn of this.listeners) fn(this.current, !!manual);
  }

  update(dt) {
    this.timer += dt;
    if (this.timer >= this.duration) this.toggle(false);
    /* SEASON TRANSITION
     * `raw` walks linearly toward the target season over SEASON_FADE seconds and
     * `blend` = smoothstep(raw). Every season-dependent quantity (sky / grass /
     * canopy colours, waterhole size, sun height, cloud cover, animal speed,
     * herd spacing, action frequency …) is a pure function of `blend`, so a
     * switch never pops and never needs to touch or reset any animal. */
    const target = this.current === 'wet' ? 1 : 0;
    this.raw = approach(this.raw, target, dt / SEASON_FADE);
    this.blend = this.raw * this.raw * (3 - 2 * this.raw);
  }
}

/* ------------------------------ colour palette ------------------------------ */
const _H = hex;
const SEASON_PALETTE = {
  dry: {   // golden, dusty late-afternoon
    skyTop: _H('#4a86c8'), skyMid: _H('#f1d2a2'), skyBot: _H('#f4a660'),
    sunCore: _H('#fff0c4'), sunGlow: _H('#ffab52'),
    mtnFar: _H('#b7a0b8'), mtnNear: _H('#a1879f'), kili: _H('#8f7ba6'),
    hill: _H('#b98f56'),
    groundFar: _H('#e3bb69'), groundNear: _H('#b27d2e'),
    grassA: _H('#eecd72'), grassB: _H('#c99b3d'), grassC: _H('#98702a'),
    canopy: _H('#7f8b3c'), canopyDark: _H('#586428'), canopyLight: _H('#a8ae54'),
    trunk: _H('#5d4433'),
    water: _H('#7fb0c0'), mud: _H('#916d45'),
    cloudLight: _H('#fff4e2'), cloudShade: _H('#edbf96'),
    haze: _H('#f7c58a'),
  },
  wet: {   // lush, bright and fresh
    skyTop: _H('#2575d0'), skyMid: _H('#86cdf0'), skyBot: _H('#d6f2ea'),
    sunCore: _H('#fffce8'), sunGlow: _H('#fff2a6'),
    mtnFar: _H('#88a9cb'), mtnNear: _H('#6c93b4'), kili: _H('#5f86b6'),
    hill: _H('#5f9c4e'),
    groundFar: _H('#a9d164'), groundNear: _H('#4a9133'),
    grassA: _H('#a8da60'), grassB: _H('#5fae3a'), grassC: _H('#347e2b'),
    canopy: _H('#3f8c36'), canopyDark: _H('#2a6a2c'), canopyLight: _H('#72c04d'),
    trunk: _H('#4b3729'),
    water: _H('#4f9fd6'), mud: _H('#6d5a3a'),
    cloudLight: _H('#ffffff'), cloudShade: _H('#c4d9ea'),
    haze: _H('#dff3f0'),
  },
};
const PAL_KEYS = Object.keys(SEASON_PALETTE.dry);
const _SNOW = [238, 243, 250];
const _WETDARK = [52, 62, 58];
const _WHITE = [255, 255, 255];

class Palette {
  constructor() {
    this.c = {};
    this.css = {};
    for (const k of PAL_KEYS) this.c[k] = [0, 0, 0];
    this.c.farTree = [0, 0, 0];
    this.c.snowCap = [0, 0, 0];
    this.c.mudLight = [0, 0, 0];
  }
  /** Season blend first, then the weather pulls the result toward its own mood. */
  update(blend, wx) {
    const c = this.c, D = SEASON_PALETTE.dry, W = SEASON_PALETTE.wet, L = wx.levels;
    for (let i = 0; i < PAL_KEYS.length; i++) { const k = PAL_KEYS[i]; mix3(c[k], D[k], W[k], blend); }
    const oc = L.overcast;
    mix3(c.skyTop, c.skyTop, wx.sky.top, oc);
    mix3(c.skyMid, c.skyMid, wx.sky.mid, oc);
    mix3(c.skyBot, c.skyBot, wx.sky.bot, oc);
    mix3(c.cloudLight, c.cloudLight, wx.cloudCol.light, oc);
    mix3(c.cloudShade, c.cloudShade, wx.cloudCol.shade, oc);
    mix3(c.haze, c.haze, wx.sky.bot, oc);
    // aerial perspective: distant layers drift toward the sky colour when overcast
    mix3(c.mtnFar, c.mtnFar, wx.sky.mid, oc * 0.6);
    mix3(c.kili, c.kili, wx.sky.mid, oc * 0.55);
    mix3(c.mtnNear, c.mtnNear, wx.sky.mid, oc * 0.45);
    mix3(c.hill, c.hill, wx.sky.mid, oc * 0.22);
    mix3(c.water, c.water, c.skyMid, 0.22 + 0.45 * oc);        // water mirrors the sky
    // rain-soaked ground gets darker, snow cover whitens everything
    const wt = wx.ground.wetness, sn = wx.ground.snow;
    mix3(c.groundFar, c.groundFar, _WETDARK, wt * 0.16);
    mix3(c.groundNear, c.groundNear, _WETDARK, wt * 0.2);
    if (sn > 0.002) {
      mix3(c.groundFar, c.groundFar, _SNOW, sn * 0.86);
      mix3(c.groundNear, c.groundNear, _SNOW, sn * 0.8);
      mix3(c.hill, c.hill, _SNOW, sn * 0.62);
      mix3(c.mtnNear, c.mtnNear, _SNOW, sn * 0.4);
      mix3(c.mtnFar, c.mtnFar, _SNOW, sn * 0.35);
      mix3(c.grassA, c.grassA, _SNOW, sn * 0.55);
      mix3(c.grassB, c.grassB, _SNOW, sn * 0.5);
      mix3(c.grassC, c.grassC, _SNOW, sn * 0.4);
      mix3(c.canopy, c.canopy, _SNOW, sn * 0.22);
      mix3(c.mud, c.mud, _SNOW, sn * 0.55);
    }
    const fl = wx.lightning.flash;
    if (fl > 0.01) {
      mix3(c.cloudLight, c.cloudLight, _WHITE, fl * 0.55);
      mix3(c.cloudShade, c.cloudShade, _WHITE, fl * 0.3);
    }
    mix3(c.farTree, c.canopyDark, c.hill, 0.35);
    mix3(c.snowCap, _WHITE, c.skyMid, 0.12 + 0.35 * oc);
    mix3(c.mudLight, c.mud, c.groundFar, 0.5);
    for (const k in c) this.css[k] = rgbStr(c[k]);
  }
}

/* --------------------------------- trees --------------------------------- */
const ACACIA_CANOPY = [
  [-62, -158, 58, 19], [8, -170, 72, 23], [70, -157, 56, 18], [-22, -152, 46, 14], [38, -150, 48, 14],
];

class Tree {
  constructor(kind, x, t, scaleMul, climbable, seed) {
    this.kind = kind;
    this.x = x;
    this.t = t;
    this.y = World.laneY(t);
    this.s = World.depthScale(t) * scaleMul;
    this.climbable = climbable;
    this.seed = seed;
    this.occupant = null;            // leopard currently using this tree (they do not share)
    this.sortY = this.y;
  }
  /** Where a leopard lies on the big side limb. */
  get perchX() { return this.x + 44 * this.s; }
  get perchY() { return this.y - 113 * this.s; }

  draw(ctx, env) {
    const css = env.palette.css, s = this.s;
    const wind = env.weather.wind, blend = env.season.blend, snow = env.weather.ground.snow;
    const sway = Math.sin(env.time * 0.9 + this.seed) * (1.2 + Math.abs(wind) * 0.035) + wind * 0.02;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    ctx.fillStyle = env.shadowCss;
    ctx.beginPath();
    ctx.ellipse(12, 2, this.kind === 'acacia' ? 108 : 60, 10, 0, 0, TAU);
    ctx.fill();
    if (this.kind === 'acacia') this._acacia(ctx, css, sway, blend, snow);
    else this._baobab(ctx, css, sway, blend, snow);
    ctx.restore();
  }

  _acacia(ctx, css, sway, blend, snow) {
    // trunk + three main boughs as one silhouette
    ctx.fillStyle = css.trunk;
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.quadraticCurveTo(-5, -50, -7, -92);
    ctx.lineTo(-58 + sway * 0.6, -150); ctx.lineTo(-49 + sway * 0.6, -154);
    ctx.lineTo(-2, -108);
    ctx.lineTo(4 + sway * 0.6, -162); ctx.lineTo(12 + sway * 0.6, -162);
    ctx.lineTo(10, -106);
    ctx.lineTo(62 + sway * 0.6, -152); ctx.lineTo(70 + sway * 0.6, -146);
    ctx.lineTo(11, -88);
    ctx.quadraticCurveTo(8, -45, 13, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,225,170,0.13)';            // warm light on the trunk's left side
    ctx.beginPath();
    ctx.moveTo(-10, 0); ctx.quadraticCurveTo(-5, -50, -7, -92); ctx.lineTo(-2, -92);
    ctx.quadraticCurveTo(-1, -50, -4, 0); ctx.closePath();
    ctx.fill();
    if (this.climbable) {
      // sturdy side limb — the leopards' favourite lookout
      ctx.strokeStyle = css.trunk; ctx.lineWidth = 10; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(6, -99); ctx.quadraticCurveTo(40, -112, 86, -106); ctx.stroke();
      ctx.fillStyle = css.canopyDark;
      ctx.beginPath(); ctx.ellipse(94 + sway, -111, 22, 8, -0.1, 0, TAU); ctx.fill();
      ctx.fillStyle = css.canopy;
      ctx.beginPath(); ctx.ellipse(93 + sway, -114, 18, 5.5, -0.1, 0, TAU); ctx.fill();
    }
    // flat umbrella canopy: dark underside → body → sun-lit tops
    const k = 0.9 + 0.17 * blend;
    let i, e;
    ctx.fillStyle = css.canopyDark;
    ctx.beginPath();
    for (i = 0; i < ACACIA_CANOPY.length; i++) {
      e = ACACIA_CANOPY[i];
      ctx.moveTo(e[0] + sway + e[2] * k, e[1] + 6);
      ctx.ellipse(e[0] + sway, e[1] + 6, e[2] * k, e[3] * k, 0, 0, TAU);
    }
    ctx.fill();
    ctx.fillStyle = css.canopy;
    ctx.beginPath();
    for (i = 0; i < ACACIA_CANOPY.length; i++) {
      e = ACACIA_CANOPY[i];
      ctx.moveTo(e[0] + sway + e[2] * k * 0.96, e[1]);
      ctx.ellipse(e[0] + sway, e[1], e[2] * k * 0.96, e[3] * k * 0.86, 0, 0, TAU);
    }
    ctx.fill();
    ctx.fillStyle = css.canopyLight;
    ctx.beginPath();
    for (i = 0; i < ACACIA_CANOPY.length; i++) {
      e = ACACIA_CANOPY[i];
      const cx = e[0] + sway - e[2] * 0.14, cy = e[1] - e[3] * 0.36;
      ctx.moveTo(cx + e[2] * k * 0.6, cy);
      ctx.ellipse(cx, cy, e[2] * k * 0.6, e[3] * k * 0.42, 0, 0, TAU);
    }
    ctx.fill();
    if (snow > 0.03) {
      ctx.fillStyle = 'rgba(246,249,253,' + (snow * 0.92).toFixed(3) + ')';
      ctx.beginPath();
      for (i = 0; i < 3; i++) {
        e = ACACIA_CANOPY[i];
        const cy = e[1] - e[3] * 0.5;
        ctx.moveTo(e[0] + sway + e[2] * k * 0.84, cy);
        ctx.ellipse(e[0] + sway, cy, e[2] * k * 0.84, e[3] * 0.42, 0, 0, TAU);
      }
      ctx.fill();
    }
  }

  _baobab(ctx, css, sway, blend, snow) {
    ctx.fillStyle = css.trunk;
    ctx.beginPath();
    ctx.moveTo(-34, 0);
    ctx.bezierCurveTo(-42, -50, -30, -100, -22, -130);
    ctx.lineTo(22, -130);
    ctx.bezierCurveTo(30, -100, 42, -50, 36, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,230,190,0.12)';
    ctx.beginPath();
    ctx.moveTo(-34, 0); ctx.bezierCurveTo(-42, -50, -30, -100, -22, -130); ctx.lineTo(-10, -130);
    ctx.bezierCurveTo(-18, -100, -26, -50, -20, 0); ctx.closePath();
    ctx.fill();
    const B = [[-16, -128, -58, -170], [-6, -130, -20, -186], [8, -130, 26, -188], [16, -128, 62, -166]];
    ctx.strokeStyle = css.trunk; ctx.lineCap = 'round';
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(lerp(b[0], b[2], 0.6) + sway * 0.4, lerp(b[1], b[3], 0.6)); ctx.stroke();
      ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(lerp(b[0], b[2], 0.6) + sway * 0.4, lerp(b[1], b[3], 0.6)); ctx.lineTo(b[2] + sway, b[3]); ctx.stroke();
    }
    const r = 9 + 11 * blend;                        // almost bare in the dry season
    ctx.fillStyle = css.canopyDark;
    ctx.beginPath();
    for (let i = 0; i < B.length; i++) { ctx.moveTo(B[i][2] + sway + r, B[i][3] + 2); ctx.arc(B[i][2] + sway, B[i][3] + 2, r, 0, TAU); }
    ctx.fill();
    ctx.fillStyle = css.canopy;
    ctx.beginPath();
    for (let i = 0; i < B.length; i++) { ctx.moveTo(B[i][2] + sway + r * 0.8, B[i][3] - 3); ctx.arc(B[i][2] + sway - 2, B[i][3] - 3, r * 0.8, 0, TAU); }
    ctx.fill();
    if (snow > 0.03) {
      ctx.fillStyle = 'rgba(246,249,253,' + (snow * 0.9).toFixed(3) + ')';
      ctx.beginPath();
      for (let i = 0; i < B.length; i++) { ctx.moveTo(B[i][2] + sway + r * 0.8, B[i][3] - r * 0.6); ctx.ellipse(B[i][2] + sway, B[i][3] - r * 0.6, r * 0.8, r * 0.35, 0, 0, TAU); }
      ctx.fill();
    }
  }
}

/** Static ground props (termite mound, rocks) that take part in depth sorting. */
class Prop {
  constructor(kind, x, t, scaleMul) {
    this.kind = kind; this.x = x; this.y = World.laneY(t); this.s = World.depthScale(t) * scaleMul;
    this.sortY = this.y;
  }
  draw(ctx, env) {
    const s = this.s, snow = env.weather.ground.snow;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    ctx.fillStyle = env.shadowCss;
    ctx.beginPath(); ctx.ellipse(6, 1, 38, 6, 0, 0, TAU); ctx.fill();
    if (this.kind === 'mound') {
      ctx.fillStyle = '#a5643c';
      ctx.beginPath();
      ctx.moveTo(-27, 0); ctx.quadraticCurveTo(-21, -40, -9, -58); ctx.quadraticCurveTo(-2, -78, 6, -60);
      ctx.quadraticCurveTo(12, -44, 17, -38); ctx.quadraticCurveTo(27, -20, 31, 0); ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,214,160,0.25)';
      ctx.beginPath();
      ctx.moveTo(-27, 0); ctx.quadraticCurveTo(-21, -40, -9, -58); ctx.quadraticCurveTo(-4, -70, -1, -70);
      ctx.quadraticCurveTo(-10, -40, -12, 0); ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(60,25,10,0.28)';
      ctx.beginPath(); ctx.ellipse(8, -22, 3, 4.5, 0, 0, TAU); ctx.ellipse(-3, -40, 2.2, 3.2, 0, 0, TAU); ctx.fill();
      if (snow > 0.05) {
        ctx.fillStyle = 'rgba(246,249,253,' + (snow * 0.9).toFixed(3) + ')';
        ctx.beginPath(); ctx.ellipse(-1, -64, 9, 6, 0, Math.PI, TAU); ctx.fill();
      }
    } else {
      ctx.fillStyle = '#8b8376';
      ctx.beginPath();
      ctx.moveTo(-34, 0); ctx.quadraticCurveTo(-36, -22, -16, -27); ctx.quadraticCurveTo(2, -31, 10, -16);
      ctx.quadraticCurveTo(22, -24, 34, -13); ctx.quadraticCurveTo(40, -5, 36, 0); ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.beginPath(); ctx.ellipse(-16, -19, 13, 5, -0.2, 0, TAU); ctx.ellipse(24, -13, 7, 3, 0.2, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.beginPath(); ctx.moveTo(-34, 0); ctx.quadraticCurveTo(0, -9, 36, 0); ctx.closePath(); ctx.fill();
      if (snow > 0.05) {
        ctx.fillStyle = 'rgba(246,249,253,' + (snow * 0.9).toFixed(3) + ')';
        ctx.beginPath(); ctx.ellipse(-14, -24, 15, 5, -0.1, Math.PI, TAU); ctx.fill();
      }
    }
    ctx.restore();
  }
}

/** Tall grass clump — depth sorted so animals (especially stalking leopards) pass behind it. */
class GrassClump {
  constructor(x, t, rng) {
    this.x = x; this.y = World.laneY(t); this.s = World.depthScale(t);
    this.sortY = this.y + 1;
    this.ph = rng() * 6;
    this.blades = [];
    const n = 8 + Math.floor(rng() * 5);
    for (let i = 0; i < n; i++) {
      this.blades.push((i - n / 2) * 5 + rng() * 4, 30 + rng() * 30, (rng() - 0.5) * 26, 2.4 + rng() * 1.6);
    }
  }
  draw(ctx, env) {
    const css = env.palette.css, s = this.s, b = this.blades;
    const wind = env.weather.wind;
    const sw = wind * 0.05 + Math.sin(env.time * 1.8 + this.ph) * (2.5 + Math.abs(wind) * 0.04);
    const hk = 0.85 + 0.3 * env.season.blend;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass ? css.grassB : css.grassC;
      ctx.beginPath();
      for (let i = pass * 4; i < b.length; i += 8) {
        const dx = b[i], h = b[i + 1] * hk, lean = b[i + 2], w = b[i + 3];
        const tx = dx + lean + sw * (h / 40), mx = dx + lean * 0.3 + sw * 0.4;
        ctx.moveTo(dx - w, 0);
        ctx.quadraticCurveTo(mx - w * 0.4, -h * 0.6, tx, -h);
        ctx.quadraticCurveTo(mx + w, -h * 0.55, dx + w, 0);
      }
      ctx.fill();
    }
    ctx.restore();
  }
}

/* -------------------------------- waterhole -------------------------------- */
class Pond {
  constructor() { this.x = 0; this.y = 0; this.rxBase = 120; this.ryBase = 20; this.rx = 60; this.ry = 14; this.level = 0.5; this.reeds = []; }
  /** Shrinks in the dry season, fills up in the wet season and during rain. */
  update(env) {
    const lv = clamp(0.5 + 0.38 * env.season.blend + 0.14 * env.weather.ground.wetness, 0.3, 1);
    this.level = lv;
    this.rx = this.rxBase * lv;
    this.ry = this.ryBase * (0.62 + 0.38 * lv);
  }
  contains(x, y) {
    const dx = (x - this.x) / this.rx, dy = (y - this.y) / this.ry;
    return dx * dx + dy * dy < 1;
  }
  /** Water surface only — also re-drawn (clipped) over the legs of wading elephants. */
  drawWater(ctx, env) {
    const x = this.x, y = this.y;
    ctx.fillStyle = env.palette.css.water;
    ctx.beginPath(); ctx.ellipse(x, y, this.rx, this.ry, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(10,40,70,0.14)';
    ctx.beginPath(); ctx.ellipse(x + this.rx * 0.08, y + this.ry * 0.2, this.rx * 0.78, this.ry * 0.58, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    ctx.beginPath();
    ctx.ellipse(x - this.rx * 0.28, y - this.ry * 0.4, this.rx * 0.42, this.ry * 0.13, 0, 0, TAU);
    ctx.moveTo(x + this.rx * 0.5, y - this.ry * 0.12);
    ctx.ellipse(x + this.rx * 0.3, y - this.ry * 0.12, this.rx * 0.2, this.ry * 0.07, 0, 0, TAU);
    ctx.fill();
  }

  draw(ctx, env) {
    const css = env.palette.css, x = this.x, y = this.y;
    const dry = 1 - env.season.blend;
    ctx.fillStyle = css.mudLight;
    ctx.beginPath(); ctx.ellipse(x, y, this.rxBase * 1.12, this.ryBase * 1.22, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = css.mud;
    ctx.beginPath(); ctx.ellipse(x, y + 1, this.rxBase * 1.03, this.ryBase * 1.08, 0, 0, TAU); ctx.fill();
    if (dry > 0.2) {                                      // cracked mud ring exposed by the receding water
      ctx.strokeStyle = 'rgba(60,40,20,' + (0.28 * dry).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1.2, World.px * 0.7);
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = i * 0.7 + 0.3, c = Math.cos(a), s = Math.sin(a);
        ctx.moveTo(x + c * this.rxBase * 0.72, y + s * this.ryBase * 0.74);
        ctx.lineTo(x + c * this.rxBase * 0.86 + s * 5, y + s * this.ryBase * 0.9);
        ctx.lineTo(x + c * this.rxBase * 0.98, y + s * this.ryBase * 1.02 + c * 1.5);
      }
      ctx.stroke();
    }
    this.drawWater(ctx, env);
    const sun = 1 - env.weather.levels.overcast;
    if (sun > 0.3) {                                      // sun glints
      ctx.strokeStyle = 'rgba(255,255,240,' + (0.75 * sun).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1.3, World.px * 0.8);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const tw = Math.sin(env.time * 2.3 + i * 1.9);
        if (tw < 0.2) continue;
        const gx = x + Math.sin(i * 2.4 + 0.5) * this.rx * 0.6, gy = y + Math.cos(i * 1.7) * this.ry * 0.45;
        ctx.moveTo(gx - 5 * tw, gy); ctx.lineTo(gx + 5 * tw, gy);
      }
      ctx.stroke();
    }
    // reeds along the far bank
    const r = this.reeds, wind = env.weather.wind;
    ctx.strokeStyle = css.grassC;
    ctx.lineWidth = Math.max(1.8, World.px * 0.8);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < r.length; i += 3) {
      const a = r[i], rx0 = x + Math.cos(a) * this.rxBase * 0.98, ry0 = y + Math.sin(a) * this.ryBase * 1.02;
      const sw = wind * 0.03 + Math.sin(env.time * 1.6 + r[i + 2]) * 1.8;
      ctx.moveTo(rx0, ry0);
      ctx.quadraticCurveTo(rx0 + sw * 0.4, ry0 - r[i + 1] * 0.6, rx0 + sw, ry0 - r[i + 1]);
    }
    ctx.stroke();
    ctx.fillStyle = css.trunk;
    ctx.beginPath();
    for (let i = 0; i < r.length; i += 6) {
      const a = r[i], rx0 = x + Math.cos(a) * this.rxBase * 0.98, ry0 = y + Math.sin(a) * this.ryBase * 1.02;
      const sw = wind * 0.03 + Math.sin(env.time * 1.6 + r[i + 2]) * 1.8;
      ctx.moveTo(rx0 + sw + 1.6, ry0 - r[i + 1]);
      ctx.ellipse(rx0 + sw, ry0 - r[i + 1], 1.6, 4.2, 0, 0, TAU);
    }
    ctx.fill();
  }
}

/** A small flock that occasionally crosses the sky in calm weather. */
class BirdFlock {
  constructor() { this.active = false; this.timer = 5; this.x = 0; this.y = 0; this.dir = 1; this.n = 5; this.t = 0; }
  update(dt, env) {
    const calm = env.weather.type === 'sunny' || env.weather.type === 'rain';
    if (!this.active) {
      this.timer -= dt;
      if (this.timer <= 0 && calm) {
        this.active = true;
        this.dir = Math.random() < 0.5 ? 1 : -1;
        this.x = this.dir > 0 ? -80 : World.VW + 80;
        this.y = rand(40, Math.max(70, World.horizonY - 150));
        this.n = 4 + Math.floor(Math.random() * 4);
      }
      return;
    }
    this.t += dt;
    this.x += this.dir * (calm ? 62 : 140) * dt;
    this.y += Math.sin(this.t * 0.6) * 5 * dt - (calm ? 0 : 20 * dt);
    if (this.x < -140 || this.x > World.VW + 140) { this.active = false; this.timer = rand(14, 26); }
  }
  draw(ctx) {
    if (!this.active) return;
    ctx.strokeStyle = 'rgba(40,36,44,0.7)';
    ctx.lineWidth = Math.max(1.6, World.px * 0.9);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < this.n; i++) {
      const row = Math.ceil(i / 2), side = i % 2 ? 1 : -1;
      const bx = this.x - this.dir * row * 17, by = this.y + side * row * 9;
      const f = Math.sin(this.t * 8 + i * 1.3) * 4.5;
      ctx.moveTo(bx - 8, by - f);
      ctx.quadraticCurveTo(bx - 3, by - 2 - f * 0.3, bx, by);
      ctx.quadraticCurveTo(bx + 3, by - 2 - f * 0.3, bx + 8, by - f);
    }
    ctx.stroke();
  }
}

/* ================================ Scenery ================================ */
const KILI_SHAPE = [[-1, 0], [-0.74, 0.17], [-0.5, 0.45], [-0.33, 0.72], [-0.22, 0.9], [-0.1, 0.98], [0.03, 1],
  [0.14, 0.96], [0.24, 0.9], [0.36, 0.7], [0.55, 0.43], [0.78, 0.16], [1, 0]];
const KILI_SNOW = [[-0.5, 1.1], [0.5, 1.1], [0.4, 0.7], [0.31, 0.79], [0.22, 0.66], [0.12, 0.77], [0.03, 0.63],
  [-0.07, 0.76], [-0.16, 0.65], [-0.25, 0.78], [-0.36, 0.69]];

class Scenery {
  constructor() {
    this.pond = new Pond();
    this.birds = new BirdFlock();
    this.clouds = [];
    this.layout();
  }

  /** (Re)build every static shape for the current world size. Seeded → stable look. */
  layout() {
    const rng = makeRng(20260611);
    const VW = World.VW, VH = World.VH, hz = World.horizonY;
    const ridge = (x0, x1, step, fn) => {
      const n = Math.ceil((x1 - x0) / step) + 1;
      const a = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { const x = x0 + i * step; a[i * 2] = x; a[i * 2 + 1] = fn(x); }
      return a;
    };
    const S = Math.sin;
    this.ridgeFar = ridge(-240, VW + 240, 22, (x) =>
      hz - (48 + 36 * (0.5 + 0.5 * S(x * 0.0058 + 1.3)) + 22 * (0.5 + 0.5 * S(x * 0.0171 + 4.1)) + 6 * S(x * 0.047)));
    this.ridgeNear = ridge(-260, VW + 260, 20, (x) =>
      hz - (22 + 24 * (0.5 + 0.5 * S(x * 0.0083 + 0.4)) + 11 * (0.5 + 0.5 * S(x * 0.027 + 2.2)) + 3 * S(x * 0.071)));
    const hillFn = (x) => hz - (8 + 13 * (0.5 + 0.5 * S(x * 0.0094 + 0.7)) + 6 * (0.5 + 0.5 * S(x * 0.0231 + 2.0)));
    this.hills = ridge(-300, VW + 300, 20, hillFn);
    this.kili = { x: VW * 0.3, w: 250, h: 168 };

    // tiny acacia silhouettes on the hills
    this.farTrees = [];
    const nFar = Math.round(VW / 95);
    for (let i = 0; i < nFar; i++) {
      const x = -200 + (i + rng()) * ((VW + 400) / nFar);
      this.farTrees.push({ x, y: hillFn(x) + 2, s: 0.7 + rng() * 0.9 });
    }

    // clouds — each has a cover threshold, so cloudier weather simply reveals more of them
    this.clouds.length = 0;
    const nC = 13, skyLow = Math.max(70, hz - 165);
    for (let i = 0; i < nC; i++) {
      const s = 0.75 + rng() * 0.75 + (i / nC) * 0.5;
      const puffs = [];
      for (let j = 0; j < 4; j++) puffs.push((j - 1.5) * 30 * s, rng() * 7 * s, (19 + rng() * 10) * s);
      const nt = 2 + Math.floor(rng() * 2);
      for (let j = 0; j < nt; j++) puffs.push((rng() - 0.5) * 56 * s, -(13 + rng() * 13) * s, (21 + rng() * 12) * s);
      this.clouds.push({
        x: rng() * (VW + 640) - 320, y: lerp(30, skyLow, Math.pow(rng(), 1.25)),
        th: (((i * 5) % nC) + 0.5) / nC, sp: 0.6 + rng() * 0.8, puffs,
      });
    }

    // waterhole
    const pond = this.pond, laneSpan = World.laneBottom - World.laneTop;
    pond.x = VW * 0.52; pond.y = World.laneY(0.285);
    pond.rxBase = clamp(VW * 0.125, 105, 175);
    pond.ryBase = laneSpan * 0.105;
    pond.reeds.length = 0;
    for (let i = 0; i < 16; i++) {
      const a = Math.PI + (i < 8 ? 0.05 + rng() * 0.75 : Math.PI - 0.8 + rng() * 0.75);
      pond.reeds.push(a, 12 + rng() * 14, rng() * 6);
    }
    pond.rx = pond.rxBase * 0.5; pond.ry = pond.ryBase * 0.8;

    // rain puddles (appear one after another as the ground gets wetter)
    this.puddles = [];
    for (let i = 0; i < 9; i++) {
      const t = 0.44 + rng() * 0.62, rx = 30 + rng() * 34;
      this.puddles.push({ x: 50 + rng() * (VW - 100), y: World.laneY(t), rx: rx * World.depthScale(t), ry: rx * 0.2 * World.depthScale(t), th: 0.08 + (i / 9) * 0.55, k: 0 });
    }

    // soft terrain patches
    this.patches = [];
    for (let i = 0; i < 12; i++) {
      const d = rng();
      this.patches.push({ x: rng() * (VW + 200) - 100, y: lerp(hz + 12, VH, d), rx: (60 + rng() * 140) * (0.5 + d), ry: (5 + rng() * 9) * (0.5 + d), light: i % 2 === 0 });
    }

    // short grass tufts: three colour buckets of [x, y, h, lean, phase] per blade
    const buckets = [[], [], []];
    const nT = Math.round(clamp(VW * 0.17, 120, 420));
    const mudRx = pond.rxBase * 1.16, mudRy = pond.ryBase * 1.3;
    for (let i = 0; i < nT; i++) {
      const d = Math.pow(rng(), 0.9);
      const x = rng() * (VW + 240) - 120, y = lerp(hz + 5, VH + 8, d);
      const ex = (x - pond.x) / mudRx, ey = (y - pond.y) / mudRy;
      if (ex * ex + ey * ey < 1) continue;
      const nb = 3 + Math.floor(rng() * 3), ph = rng() * 6, tone = Math.floor(rng() * 3);
      for (let j = 0; j < nb; j++) {
        buckets[(tone + (j % 2)) % 3].push(x + (j - nb / 2) * 3.2 * (0.6 + d), y, (7 + rng() * 11) * (0.5 + 0.95 * d), (rng() - 0.5) * 9, ph);
      }
    }
    this.tufts = buckets.map((b) => new Float32Array(b));

    // wet-season wildflowers
    const fl = [[], [], []];
    for (let i = 0; i < 70; i++) {
      const d = rng();
      fl[i % 3].push(rng() * (VW + 200) - 100, lerp(hz + 14, VH, d));
    }
    this.flowers = fl.map((b) => new Float32Array(b));

    // foreground blades (parallax 1.5, frames the bottom edge)
    const fg = [];
    const nF = Math.round((VW + 300) / 11);
    for (let i = 0; i < nF; i++) fg.push(-150 + i * 11 + rng() * 8, 48 + rng() * 72, (rng() - 0.5) * 34, 3.5 + rng() * 4, rng() * 6);
    this.foreground = new Float32Array(fg);

    // trees, props and tall grass take part in the depth sort
    this.trees = [
      new Tree('acacia', VW * 0.2, 0.45, 1.15, true, 1.3),
      new Tree('acacia', VW * 0.745, 0.47, 1.1, true, 4.2),
      new Tree('acacia', VW * 0.4, 0.03, 0.62, false, 2.4),
      new Tree('baobab', VW * 0.91, 0.07, 0.78, false, 0.7),
      new Tree('acacia', VW * 0.045, 0.1, 0.7, false, 5.5),
    ];
    if (VW > 1500) this.trees.push(new Tree('acacia', VW * 0.6, 0.02, 0.6, false, 3.1));
    this.climbTrees = this.trees.filter((t) => t.climbable);
    this.props = [new Prop('mound', VW * 0.6, 0.61, 1), new Prop('rocks', VW * 0.33, 0.93, 1), new Prop('rocks', VW * 0.88, 0.66, 0.8)];
    this.clumps = [];
    const nCl = Math.round(VW / 100);
    for (let i = 0; i < nCl; i++) {
      const x = (i + 0.15 + rng() * 0.7) * (VW / nCl);
      this.clumps.push(new GrassClump(x, i % 2 ? 0.6 + rng() * 0.05 : 0.94 + rng() * 0.1, rng));
    }
    this.sortables = [].concat(this.trees, this.props, this.clumps);
  }

  update(dt, env) {
    const wind = env.weather.wind;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.x += (7 + wind * 0.14) * c.sp * dt;
      if (c.x > World.VW + 340) c.x -= World.VW + 680;
      else if (c.x < -340) c.x += World.VW + 680;
    }
    this.pond.update(env);
    const wet = env.weather.ground.wetness;
    for (let i = 0; i < this.puddles.length; i++) {
      const p = this.puddles[i];
      p.k = smoothstep(p.th, p.th + 0.3, wet);
    }
    this.birds.update(dt, env);
  }

  puddleAt(x, y) {
    for (let i = 0; i < this.puddles.length; i++) {
      const p = this.puddles[i];
      if (p.k < 0.3) continue;
      const dx = (x - p.x) / (p.rx * p.k), dy = (y - p.y) / (p.ry * p.k);
      if (dx * dx + dy * dy < 1) return true;
    }
    return false;
  }
  waterAt(x, y) { return this.pond.contains(x, y) || this.puddleAt(x, y); }

  /* ------------------------------- drawing ------------------------------- */
  drawSky(ctx, env) {
    const css = env.palette.css;
    const g = ctx.createLinearGradient(0, 0, 0, World.horizonY + 12);
    g.addColorStop(0, css.skyTop);
    g.addColorStop(0.62, css.skyMid);
    g.addColorStop(1, css.skyBot);
    ctx.fillStyle = g;
    ctx.fillRect(-4, -4, World.VW + 8, World.horizonY + 20);
  }

  drawSun(ctx, env) {
    const b = env.season.blend, vis = Math.pow(1 - env.weather.levels.overcast, 2);
    if (vis < 0.01) return;
    const c = env.palette.c;
    // low, big, orange in the dry season — high, small and white-hot in the wet season
    const x = World.VW * lerp(0.76, 0.81, b);
    const y = lerp(World.horizonY - 98, Math.max(64, World.horizonY - 255), b);
    const r = lerp(44, 33, b);
    const g = ctx.createRadialGradient(x, y, r * 0.5, x, y, r * 6);
    g.addColorStop(0, rgbaStr(c.sunGlow, 0.6 * vis));
    g.addColorStop(0.35, rgbaStr(c.sunGlow, 0.2 * vis));
    g.addColorStop(1, rgbaStr(c.sunGlow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r * 6, y - r * 6, r * 12, r * 12);
    ctx.fillStyle = rgbaStr(c.sunCore, 0.11 * vis);       // slowly turning rays
    ctx.beginPath();
    const rot = env.time * 0.04;
    for (let i = 0; i < 10; i++) {
      const a = rot + (i / 10) * TAU, len = r * (i % 2 ? 4.2 : 3.1);
      ctx.moveTo(x + Math.cos(a - 0.06) * r, y + Math.sin(a - 0.06) * r);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.lineTo(x + Math.cos(a + 0.06) * r, y + Math.sin(a + 0.06) * r);
    }
    ctx.fill();
    ctx.fillStyle = rgbaStr(c.sunCore, vis);
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }

  _fillRidge(ctx, pts, baseY, style) {
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.moveTo(pts[0], baseY);
    for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.lineTo(pts[pts.length - 2], baseY);
    ctx.closePath();
    ctx.fill();
  }

  drawFarMountains(ctx, env) {
    const css = env.palette.css, hz = World.horizonY, K = this.kili;
    this._fillRidge(ctx, this.ridgeFar, hz + 4, css.mtnFar);
    // the great snow-capped volcano
    const kx = (p) => K.x + p[0] * K.w, ky = (p) => hz + 2 - p[1] * K.h;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(kx(KILI_SHAPE[0]), ky(KILI_SHAPE[0]));
    for (let i = 1; i < KILI_SHAPE.length - 1; i++) {
      const a = KILI_SHAPE[i], b = KILI_SHAPE[i + 1];
      ctx.quadraticCurveTo(kx(a), ky(a), (kx(a) + kx(b)) / 2, (ky(a) + ky(b)) / 2);
    }
    ctx.lineTo(kx(KILI_SHAPE[KILI_SHAPE.length - 1]), hz + 2);
    ctx.closePath();
    ctx.fillStyle = css.kili;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = css.snowCap;
    ctx.beginPath();
    ctx.moveTo(kx(KILI_SNOW[0]), ky(KILI_SNOW[0]));
    for (let i = 1; i < KILI_SNOW.length; i++) ctx.lineTo(kx(KILI_SNOW[i]), ky(KILI_SNOW[i]));
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(40,30,80,0.13)';                 // shaded eastern face
    ctx.beginPath();
    ctx.moveTo(K.x + 0.03 * K.w, hz - 1.1 * K.h); ctx.lineTo(K.x + 0.16 * K.w, hz - 0.6 * K.h);
    ctx.lineTo(K.x + 0.3 * K.w, hz + 4); ctx.lineTo(K.x + K.w, hz + 4); ctx.lineTo(K.x + K.w, hz - 1.1 * K.h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawNearRidge(ctx, env) { this._fillRidge(ctx, this.ridgeNear, World.horizonY + 4, env.palette.css.mtnNear); }

  drawClouds(ctx, env) {
    const css = env.palette.css, L = env.weather.levels;
    const cover = L.cloud, oc = L.overcast;
    if (oc > 0.02) {                                       // dark storm ceiling
      const h = World.horizonY * 0.8;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, rgbaStr(env.palette.c.cloudShade, oc * 0.85));
      g.addColorStop(1, rgbaStr(env.palette.c.cloudShade, 0));
      ctx.fillStyle = g;
      ctx.fillRect(-400, -4, World.VW + 800, h + 4);
    }
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const a = smoothstep(c.th - 0.09, c.th + 0.09, cover);
      if (a < 0.02) continue;
      const p = c.puffs;
      ctx.globalAlpha = a * 0.96;
      ctx.fillStyle = css.cloudShade;
      ctx.beginPath();
      for (let j = 0; j < p.length; j += 3) {
        const r = p[j + 2];
        ctx.moveTo(c.x + p[j] + r, c.y + p[j + 1] + r * 0.24);
        ctx.arc(c.x + p[j], c.y + p[j + 1] + r * 0.24, r, 0, TAU);
      }
      ctx.fill();
      ctx.fillStyle = css.cloudLight;
      ctx.beginPath();
      for (let j = 0; j < p.length; j += 3) {
        const r = p[j + 2] * 0.9;
        ctx.moveTo(c.x + p[j] - r * 0.07 + r, c.y + p[j + 1] - r * 0.12);
        ctx.arc(c.x + p[j] - r * 0.07, c.y + p[j + 1] - r * 0.12, r, 0, TAU);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawHills(ctx, env) {
    const css = env.palette.css;
    this._fillRidge(ctx, this.hills, World.horizonY + 8, css.hill);
    ctx.fillStyle = css.farTree;
    ctx.beginPath();
    for (let i = 0; i < this.farTrees.length; i++) {
      const f = this.farTrees[i], s = f.s;
      ctx.rect(f.x - 1.1 * s, f.y - 19 * s, 2.2 * s, 20 * s);
      ctx.moveTo(f.x + 15 * s, f.y - 21 * s);
      ctx.ellipse(f.x, f.y - 21 * s, 15 * s, 4.6 * s, 0, 0, TAU);
    }
    ctx.fill();
  }

  /** Warm haze / rain mist hugging the horizon — glues the far layers to the ground. */
  drawHaze(ctx, env) {
    const hz = World.horizonY, fog = env.weather.levels.fog, c = env.palette.c.haze;
    const a = 0.3 + fog * 0.55;
    const g = ctx.createLinearGradient(0, hz - 90, 0, hz + 80);
    g.addColorStop(0, rgbaStr(c, 0));
    g.addColorStop(0.52, rgbaStr(c, a));
    g.addColorStop(1, rgbaStr(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-4, hz - 90, World.VW + 8, 170);
  }

  drawGround(ctx, env) {
    const css = env.palette.css, hz = World.horizonY, VW = World.VW, VH = World.VH;
    const wind = env.weather.wind, t = env.time, blend = env.season.blend;
    const g = ctx.createLinearGradient(0, hz, 0, VH);
    g.addColorStop(0, css.groundFar);
    g.addColorStop(1, css.groundNear);
    ctx.fillStyle = g;
    ctx.fillRect(-300, hz, VW + 600, VH - hz + 4);

    // terrain patches
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass ? 'rgba(40,30,0,0.06)' : 'rgba(255,250,210,0.09)';
      ctx.beginPath();
      for (let i = 0; i < this.patches.length; i++) {
        const p = this.patches[i];
        if (p.light === !!pass) continue;
        ctx.moveTo(p.x + p.rx, p.y);
        ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, TAU);
      }
      ctx.fill();
    }
    // a faint game trail worn along the lions' route
    const ty = World.laneY(0.77);
    ctx.strokeStyle = 'rgba(255,240,200,0.1)';
    ctx.lineWidth = 22; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-300, ty + 6);
    ctx.bezierCurveTo(VW * 0.3, ty - 16, VW * 0.6, ty + 20, VW + 300, ty - 4);
    ctx.stroke();

    this.pond.draw(ctx, env);

    // rain puddles
    let any = false;
    ctx.fillStyle = css.water;
    ctx.globalAlpha = 0.82;
    ctx.beginPath();
    for (let i = 0; i < this.puddles.length; i++) {
      const p = this.puddles[i];
      if (p.k < 0.04) continue;
      ctx.moveTo(p.x + p.rx * p.k, p.y);
      ctx.ellipse(p.x, p.y, p.rx * p.k, p.ry * p.k, 0, 0, TAU);
      any = true;
    }
    if (any) {
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.2 + env.weather.lightning.flash * 0.5).toFixed(3) + ')';
      ctx.beginPath();
      for (let i = 0; i < this.puddles.length; i++) {
        const p = this.puddles[i];
        if (p.k < 0.04) continue;
        ctx.moveTo(p.x - p.rx * p.k * 0.2 + p.rx * p.k * 0.45, p.y - p.ry * p.k * 0.35);
        ctx.ellipse(p.x - p.rx * p.k * 0.2, p.y - p.ry * p.k * 0.35, p.rx * p.k * 0.45, p.ry * p.k * 0.16, 0, 0, TAU);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // grass tufts — three batched paths, swaying with the wind
    const base = wind * 0.04, amp = 2 + Math.abs(wind) * 0.028, hk = 0.85 + 0.35 * blend;
    ctx.lineWidth = Math.max(1.7, World.px * 0.8);
    ctx.lineCap = 'round';
    const tones = [css.grassA, css.grassB, css.grassC];
    for (let k = 0; k < 3; k++) {
      const a = this.tufts[k];
      ctx.strokeStyle = tones[k];
      ctx.beginPath();
      for (let i = 0; i < a.length; i += 5) {
        const x = a[i], y = a[i + 1], h = a[i + 2] * hk;
        const sw = (base + Math.sin(t * 1.8 + a[i + 4] + x * 0.012) * amp) * (h / 14);
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + a[i + 3] * 0.3 + sw * 0.4, y - h * 0.6, x + a[i + 3] + sw, y - h);
      }
      ctx.stroke();
    }

    // wildflowers bloom with the rains
    if (blend > 0.05 && env.weather.ground.snow < 0.5) {
      const cols = ['#ffffff', '#ffd84a', '#ff8fb5'], sz = Math.max(2.6, World.px * 1.3);
      ctx.globalAlpha = blend * (1 - env.weather.ground.snow * 2);
      for (let k = 0; k < 3; k++) {
        const a = this.flowers[k];
        ctx.fillStyle = cols[k];
        ctx.beginPath();
        for (let i = 0; i < a.length; i += 2) ctx.rect(a[i] - sz / 2, a[i + 1] - sz / 2, sz, sz);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  drawForeground(ctx, env) {
    const a = this.foreground, c = env.palette.c, wind = env.weather.wind, t = env.time;
    const y0 = World.VH + 12;
    const base = wind * 0.14, amp = 5 + Math.abs(wind) * 0.07;
    ctx.fillStyle = 'rgb(' + ((c.grassC[0] * 0.74) | 0) + ',' + ((c.grassC[1] * 0.74) | 0) + ',' + ((c.grassC[2] * 0.72) | 0) + ')';
    ctx.beginPath();
    for (let i = 0; i < a.length; i += 5) {
      const x = a[i], h = a[i + 1], lean = a[i + 2], w = a[i + 3];
      const sw = base + Math.sin(t * 1.5 + a[i + 4] + x * 0.01) * amp;
      ctx.moveTo(x - w, y0);
      ctx.quadraticCurveTo(x + lean * 0.3 + sw * 0.4 - w * 0.3, y0 - h * 0.6, x + lean + sw, y0 - h);
      ctx.quadraticCurveTo(x + lean * 0.3 + sw * 0.4 + w, y0 - h * 0.55, x + w, y0);
    }
    ctx.fill();
  }
}
