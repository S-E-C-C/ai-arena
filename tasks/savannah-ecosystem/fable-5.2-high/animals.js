'use strict';
/* ==========================================================================
 * animals.js — Animal base class, Lion / Elephant / Leopard (each driven by a
 *              StateMachine), Pride / ElephantHerd group logic and Wildlife.
 *
 * All animals walk left → right and wrap seamlessly. Weather and season never
 * touch positions: they only change a smoothed "behaviour profile"
 * (speed, rest, action frequency, spacing, climbing urge) that the state
 * machines read every frame.
 * ========================================================================== */

/* Behaviour profile = weather row × season row (season row is blended dry↔wet).
 *   speed   walking speed multiplier
 *   rest    how willing the animal is to rest (0 = never)
 *   action  frequency of idle actions (roar, trunk raise, drinking, play …)
 *   spacing group spacing (<1 = bunch up, >1 = spread out)
 *   climb   probability that a leopard climbs a tree it passes                */
const BEHAVIOR = {
  lion: {
    weather: {
      sunny:   { speed: 1.00, rest: 1.00, action: 1.0, spacing: 1.00, climb: 0 },
      rain:    { speed: 0.90, rest: 0.45, action: 0.7, spacing: 0.85, climb: 0 },
      heavy:   { speed: 0.68, rest: 0.15, action: 0.4, spacing: 0.66, climb: 0 },
      snow:    { speed: 0.50, rest: 0.25, action: 0.3, spacing: 0.52, climb: 0 },
      thunder: { speed: 1.25, rest: 0.00, action: 0.6, spacing: 0.80, climb: 0 },
      tornado: { speed: 1.40, rest: 0.00, action: 0.2, spacing: 1.25, climb: 0 },
    },
    season: {
      dry: { speed: 0.85, rest: 1.5, action: 0.7, spacing: 0.72, climb: 1 },
      wet: { speed: 1.20, rest: 0.6, action: 1.7, spacing: 1.20, climb: 1 },
    },
  },
  elephant: {
    weather: {
      sunny:   { speed: 1.00, rest: 1, action: 1.0, spacing: 1.00, climb: 0 },
      rain:    { speed: 1.05, rest: 1, action: 1.6, spacing: 0.95, climb: 0 },
      heavy:   { speed: 0.80, rest: 1, action: 0.9, spacing: 0.75, climb: 0 },
      snow:    { speed: 0.55, rest: 1, action: 0.4, spacing: 0.55, climb: 0 },
      thunder: { speed: 1.20, rest: 0, action: 1.3, spacing: 0.75, climb: 0 },
      tornado: { speed: 1.45, rest: 0, action: 0.3, spacing: 0.90, climb: 0 },
    },
    season: {
      dry: { speed: 0.88, rest: 1, action: 0.8, spacing: 0.72, climb: 1 },
      wet: { speed: 1.18, rest: 1, action: 1.5, spacing: 1.18, climb: 1 },
    },
  },
  leopard: {
    weather: {
      sunny:   { speed: 1.00, rest: 1.0, action: 1.0, spacing: 1, climb: 0.55 },
      rain:    { speed: 0.95, rest: 1.3, action: 0.8, spacing: 1, climb: 0.85 },
      heavy:   { speed: 0.75, rest: 1.8, action: 0.5, spacing: 1, climb: 1.00 },
      snow:    { speed: 0.55, rest: 1.2, action: 0.4, spacing: 1, climb: 0.40 },
      thunder: { speed: 1.25, rest: 0.4, action: 0.6, spacing: 1, climb: 0.10 },
      tornado: { speed: 1.35, rest: 0.0, action: 0.2, spacing: 1, climb: 0.00 },
    },
    season: {
      dry: { speed: 0.9, rest: 1.3, action: 0.8, spacing: 1, climb: 1.15 },
      wet: { speed: 1.2, rest: 0.8, action: 1.4, spacing: 1, climb: 0.85 },
    },
  },
};
const PROFILE_KEYS = ['speed', 'rest', 'action', 'spacing', 'climb'];

/** Acceleration rate used by Animal.integrate — also used by the lightning reach bound. */
const ANIMAL_ACCEL = 3;

/* ------------------------------ leg kinematics ------------------------------ */
const _ik = { kx: 0, ky: 0, fx: 0, fy: 0 };
/** Two-bone IK. dir = +1 bends the joint backwards (cat elbow / hock), -1 forwards. */
function solveIK(hx, hy, fx, fy, l1, l2, dir) {
  let dx = fx - hx, dy = fy - hy;
  let d = Math.hypot(dx, dy) || 0.001;
  const maxD = l1 + l2 - 0.01;
  if (d > maxD) { const k = maxD / d; dx *= k; dy *= k; d = maxD; }
  const minD = Math.abs(l1 - l2) + 0.01;
  if (d < minD) d = minD;
  const a = Math.atan2(dy, dx);
  const A = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  _ik.kx = hx + Math.cos(a + dir * A) * l1;
  _ik.ky = hy + Math.sin(a + dir * A) * l1;
  _ik.fx = hx + dx; _ik.fy = hy + dy;
}

const _foot = { x: 0, y: 0 };
/**
 * Foot path of one walk cycle: during the stance part (`duty`) the foot stays
 * planted and slides backwards relative to the body at exactly walking speed
 * (so feet never skate); during the swing part it lifts and reaches forward.
 */
function gaitFoot(phase, stride, lift, duty) {
  phase -= Math.floor(phase);
  if (phase < duty) {
    _foot.x = stride * (0.5 - phase / duty);
    _foot.y = 0;
  } else {
    const u = (phase - duty) / (1 - duty);
    _foot.x = stride * (-0.5 + u * u * (3 - 2 * u));
    _foot.y = -lift * Math.sin(Math.PI * u);
  }
}

function drawIKLeg(ctx, hx, hy, fx, fy, l1, l2, dir, w1, w2, color, paw) {
  solveIK(hx, hy, fx, fy - w2 * 0.5, l1, l2, dir);
  ctx.strokeStyle = color;
  ctx.lineWidth = w1;
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(_ik.kx, _ik.ky); ctx.stroke();
  ctx.lineWidth = w2;
  ctx.beginPath(); ctx.moveTo(_ik.kx, _ik.ky); ctx.lineTo(_ik.fx, _ik.fy);
  if (paw) ctx.lineTo(_ik.fx + paw, _ik.fy + 0.6);
  ctx.stroke();
}

/* ------------------------------- mood glyphs ------------------------------- */
function _bubble(ctx, fill) {
  ctx.fillStyle = fill;
  ctx.strokeStyle = 'rgba(30,30,40,0.3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0.75, Math.PI - 0.75, true);
  ctx.lineTo(0, 15.5);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
}
function drawMoodGlyph(ctx, mood, t) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  switch (mood) {
    case 'sleepy': {
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.45 + i / 3) % 1;
        ctx.save();
        ctx.translate(4 + k * 13 + Math.sin(k * 6) * 2, 8 - k * 24);
        ctx.scale(0.55 + k * 0.7, 0.55 + k * 0.7);
        ctx.globalAlpha *= Math.sin(Math.PI * k);
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(34,44,84,0.75)'; ctx.strokeText('z', 0, 0);
        ctx.fillStyle = '#f3f6ff'; ctx.fillText('z', 0, 0);
        ctx.restore();
      }
      break;
    }
    case 'drink':
      _bubble(ctx, 'rgba(255,255,255,0.94)');
      ctx.fillStyle = '#3aa0e8';
      ctx.beginPath(); ctx.moveTo(0, -7.5); ctx.bezierCurveTo(5, -1, 6, 1.5, 6, 3); ctx.arc(0, 3, 6, 0, Math.PI); ctx.bezierCurveTo(-6, 1.5, -5, -1, 0, -7.5); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath(); ctx.arc(-2, 3, 1.6, 0, TAU); ctx.fill();
      break;
    case 'alert':
      _bubble(ctx, 'rgba(255,255,255,0.95)');
      ctx.strokeStyle = '#f08a1c'; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(0, -6.5); ctx.lineTo(0, 1.2); ctx.stroke();
      ctx.fillStyle = '#f08a1c'; ctx.beginPath(); ctx.arc(0, 6, 1.9, 0, TAU); ctx.fill();
      break;
    case 'scared': {
      ctx.translate(Math.sin(t * 40) * 1.2, 0);
      _bubble(ctx, 'rgba(255,232,228,0.96)');
      ctx.strokeStyle = '#d92c2c'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-3.6, -6.5); ctx.lineTo(-3.6, 1); ctx.moveTo(3.6, -6.5); ctx.lineTo(3.6, 1); ctx.stroke();
      ctx.fillStyle = '#d92c2c';
      ctx.beginPath(); ctx.arc(-3.6, 5.8, 1.7, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(3.6, 5.8, 1.7, 0, TAU); ctx.fill();
      break;
    }
    case 'happy': {
      _bubble(ctx, 'rgba(255,255,255,0.94)');
      const k = 1 + Math.sin(t * 6) * 0.1;
      ctx.save(); ctx.scale(k, k);
      ctx.fillStyle = '#ff5c8a';
      ctx.beginPath(); ctx.moveTo(0, 6.5);
      ctx.bezierCurveTo(-9.5, -0.5, -5.5, -8, 0, -3);
      ctx.bezierCurveTo(5.5, -8, 9.5, -0.5, 0, 6.5); ctx.fill();
      ctx.restore();
      break;
    }
    case 'cold':
      _bubble(ctx, 'rgba(240,248,255,0.95)');
      ctx.strokeStyle = '#4a9be0'; ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI / 3 + t * 0.6;
        ctx.moveTo(Math.cos(a) * 7, Math.sin(a) * 7); ctx.lineTo(-Math.cos(a) * 7, -Math.sin(a) * 7);
      }
      ctx.stroke();
      break;
    case 'hot':
      _bubble(ctx, 'rgba(255,250,235,0.95)');
      ctx.fillStyle = '#ff9a1f'; ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#ff9a1f'; ctx.lineWidth = 1.7;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8 + t * 0.8;
        ctx.moveTo(Math.cos(a) * 5.4, Math.sin(a) * 5.4); ctx.lineTo(Math.cos(a) * 8, Math.sin(a) * 8);
      }
      ctx.stroke();
      break;
    case 'grumpy':
      _bubble(ctx, 'rgba(255,255,255,0.94)');
      ctx.fillStyle = '#5b6474';
      ctx.beginPath(); ctx.arc(-3.2, -1.5, 3.6, 0, TAU); ctx.arc(1.8, -3, 4.3, 0, TAU); ctx.arc(4.6, -0.6, 2.9, 0, TAU); ctx.rect(-3.2, -1.6, 7.8, 3.7); ctx.fill();
      ctx.strokeStyle = '#4a9be0'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-3, 4); ctx.lineTo(-4, 7); ctx.moveTo(1, 4); ctx.lineTo(0, 7); ctx.moveTo(5, 4); ctx.lineTo(4, 7); ctx.stroke();
      break;
    case 'focus':
      _bubble(ctx, 'rgba(255,255,255,0.94)');
      ctx.strokeStyle = '#3b3526'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-7.5, 0); ctx.quadraticCurveTo(0, -7.5, 7.5, 0); ctx.quadraticCurveTo(0, 7.5, -7.5, 0); ctx.stroke();
      ctx.fillStyle = '#c9a227'; ctx.beginPath(); ctx.arc(Math.sin(t * 1.4) * 1.6, 0, 3.1, 0, TAU); ctx.fill();
      ctx.fillStyle = '#1d1a12'; ctx.beginPath(); ctx.ellipse(Math.sin(t * 1.4) * 1.6, 0, 1, 2.6, 0, 0, TAU); ctx.fill();
      break;
    default:
  }
}

/* ================================ Animal ================================ */
let _animalId = 0;

class Animal {
  constructor(species, o) {
    this.id = _animalId++;
    this.species = species;
    this.name = o.name || species;
    this.size = o.size || 1;
    this.x = o.x; this.prevX = o.x;
    this.laneT = o.laneT; this.laneTarget = o.laneT;
    this.yOff = 0; this.y = World.laneY(o.laneT); this.s = World.depthScale(o.laneT) * this.size;
    this.vx = 0;
    this.baseSpeed = o.speed;
    this.vMax = o.speed * 2.4;          // absolute speed limit (integrate() enforces it)
    this.phase = Math.random(); this.t = Math.random() * 50; this.moveAmt = 0;
    this.stride = 40; this.duty = 0.62;
    this.backExt = 100; this.frontExt = 100;   // drawn extent behind / ahead of x at scale 1
    this.lift = 0; this.rot = 0; this.drawX = o.x; this.drawY = this.y; this.sortY = this.y;
    this.threat = 0; this.startle = 0; this.fleeMul = 1;
    this.mood = 'calm'; this.moodShown = 'calm'; this.moodA = 0;
    this.headX = 60; this.headTop = 90;
    this.dustAcc = 0; this.dustAmt = 1;
    this.prof = null;
  }

  get onScreen() { return this.x > -40 && this.x < World.VW + 40; }

  /** Tornado awareness + decay of lightning startle → flee multiplier & lane dodge. */
  senseThreats(dt, env) {
    const tor = env.weather.tornado;
    let threat = 0, dodge = 0;
    if (tor.strength > 0.25) {
      const dx = this.x - tor.x, dy = (this.y - tor.y) * 2.2;
      threat = (1 - smoothstep(170, 440, Math.hypot(dx, dy))) * tor.strength;
      // side-step in depth, away from the funnel's lane
      dodge = (this.y >= tor.y ? 1 : -1) * 46 * threat;
    }
    this.threat = damp(this.threat, threat, 3, dt);
    this.yOff = damp(this.yOff, dodge, 1.6, dt);
    if (this.startle > 0) this.startle = Math.max(0, this.startle - dt);
    this.fleeMul = 1 + this.threat * 1.3 + Math.min(1, this.startle) * 0.5;
  }

  /** Advance along X with smoothed speed, wrap at the right edge, advance the walk cycle. */
  integrate(dt, desired, accel) {
    desired = clamp(desired, 0, this.vMax);
    this.vx = damp(this.vx, desired, accel || ANIMAL_ACCEL, dt);
    if (desired <= 0 && this.vx < 0.4) this.vx = 0;
    this.prevX = this.x;
    this.x += this.vx * dt;
    if (this.x > World.VW + World.margin) {        // seamless loop: leave right → re-enter left
      this.x -= World.span;
      this.prevX = this.x;
    }
    this.phase = (this.phase + (this.duty * this.vx / (this.stride * this.s)) * dt) % 1;
    this.moveAmt = damp(this.moveAmt, clamp(this.vx / (this.baseSpeed * 0.4), 0, 1), 6, dt);
  }

  /** Resolve lane → world Y, perspective scale and default draw position. */
  place(dt) {
    this.laneT = damp(this.laneT, this.laneTarget, 0.8, dt);
    this.s = World.depthScale(this.laneT) * this.size;
    this.y = clamp(World.laneY(this.laneT) + this.yOff, World.laneTop - 6, World.laneBottom + 6);
    this.drawX = this.x; this.drawY = this.y - this.lift; this.sortY = this.y;
  }

  /**
   * Horizontal zone this animal claims in world space — always a superset of
   * what is drawn now. Used by the lightning planner.
   */
  getBoundsX(out) {
    out.l = this.x - this.backExt * this.s;
    out.r = this.x + this.frontExt * this.s;
  }
  /** Extent of what is actually drawn this frame (used to re-validate live bolts). */
  getDrawnX(out) { this.getBoundsX(out); }

  setMood(mood, dt) {
    this.mood = mood;
    if (mood !== 'calm') this.moodShown = mood;
    this.moodA = damp(this.moodA, mood !== 'calm' ? 1 : 0, 5, dt);
  }
  /** Slow on/off rhythm so ambient moods do not clutter the scene all the time. */
  sometimes(threshold) { return Math.sin(this.t * 0.35 + this.id * 2.3) > threshold; }

  /** Dust in the dry season, splashes when crossing puddles, breath clouds in the snow. */
  emitFootFx(dt, env) {
    if (!this.onScreen) return;
    const ground = env.weather.ground, P = env.particles;
    if (this.vx > 8) {
      const dry = 1 - env.season.blend;
      if (dry > 0.5 && ground.wetness < 0.25 && ground.snow < 0.2) {
        this.dustAcc += dt * this.vx * 0.022 * dry * this.dustAmt;
        if (this.dustAcc > 1) {
          this.dustAcc = 0;
          P.emitDust(this.x + rand(-30, 14) * this.s, this.y - 2, -rand(4, 14), -rand(4, 10), rand(4, 8) * this.s, rand(0.7, 1.2), 0, 0.2);
        }
      }
      if (ground.wetness > 0.3 && Math.random() < dt * this.vx * 0.05 && env.scenery.puddleAt(this.x + 20 * this.s, this.y)) {
        P.emitRipple(this.x + 20 * this.s, this.y, 34, 0.6);
        P.emitSplash(this.x + 20 * this.s, this.y - 2, 3, 0.8);
      }
    }
    if (env.weather.levels.snow > 20 && Math.random() < dt * 0.6) {
      P.emitDust(this.x + (this.headX + 14) * this.s, this.y - (this.headTop - 22) * this.s, rand(4, 10), -rand(2, 6), 2.5 * this.s + 1, 1, 1, 0.4);
    }
  }

  drawMood(ctx, env) {
    if (this.moodA < 0.03) return;
    const k = env.bubbleScale;
    ctx.save();
    ctx.translate(this.moodX(), this.moodY() - 18 * k);
    ctx.scale(k, k);
    ctx.globalAlpha = this.moodA;
    drawMoodGlyph(ctx, this.moodShown, this.t);
    ctx.restore();
  }
  moodX() { return this.drawX + this.headX * this.s; }
  moodY() { return this.drawY - this.headTop * this.s; }
}

/* ================================= Lion ================================= */
const LION_COL = {
  female: { body: '#ddb066', belly: '#f4e2b4', far: '#b0843f', tuft: '#5d3a1c', nose: '#4a2a1c', earIn: '#a87245' },
  male:   { body: '#d3a156', belly: '#eed69e', far: '#a67a3c', tuft: '#50301a', nose: '#4a2a1c', earIn: '#9a6638', mane: '#a9662b', maneDark: '#6d3e1a' },
};

function _scallop(ctx, cx, cy, R, n, rot) {
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const a0 = rot + (i / n) * TAU;
    const ix = cx + Math.cos(a0) * R * 0.82, iy = cy + Math.sin(a0) * R * 0.82;
    if (i === 0) ctx.moveTo(ix, iy);
    else {
      const ap = rot + ((i - 0.5) / n) * TAU;
      ctx.quadraticCurveTo(cx + Math.cos(ap) * R * 1.12, cy + Math.sin(ap) * R * 1.12, ix, iy);
    }
  }
  ctx.closePath();
}

class Lion extends Animal {
  constructor(o) {
    super('lion', o);
    this.male = !!o.male; this.cub = !!o.cub;
    this.lie = 0; this.sleep = 0; this.roar = 0; this.hop = 0; this.scan = 0;
    this.order = 'go'; this.restDelay = 0; this.groupSpeed = 0; this.slotX = o.x;
    this.stride = 38; this.duty = 0.62;
    this.backExt = 102; this.frontExt = 106;
    this.headX = 58; this.headTop = 92;
    this.dustAmt = 1;
    this.fsm = new StateMachine(this, Lion.STATES, 'walk');
  }

  update(dt, env, prof) {
    this.prof = prof;
    this.t += dt;
    this.senseThreats(dt, env);
    this.fsm.update(dt, env);
    if (!this.fsm.is('lie')) this.sleep = damp(this.sleep, 0, 4, dt);

    // idle actions — frequency follows the behaviour profile
    const walking = this.fsm.is('walk') && this.vx > 4;
    if (this.roar > 0) this.roar -= dt;
    else if (!this.cub && walking && this.onScreen && Math.random() < dt * 0.03 * prof.action * (this.male ? 2 : 1)) this.roar = 1.8;
    if (this.cub) {                                   // cubs bounce around when life is good
      if (this.hop > 0) this.hop -= dt * 2.3;
      else if (walking && Math.random() < dt * 0.14 * prof.action) this.hop = 1;
    }
    this.lift = this.hop > 0 ? Math.sin(Math.PI * clamp(this.hop, 0, 1)) * 16 * this.s : 0;
    this.headTop = 92 - this.lie * 26 - this.sleep * 10;

    this.place(dt);
    this.emitFootFx(dt, env);

    // mood
    const wx = env.weather.type, wet = env.season.blend > 0.5;
    let mood = 'calm';
    if (this.threat > 0.15) mood = 'scared';
    else if (this.startle > 0.3) mood = 'alert';
    else if (this.sleep > 0.5) mood = 'sleepy';
    else if (wx === 'snow') mood = this.sometimes(0.55) ? 'cold' : 'calm';
    else if (wx === 'rain' || wx === 'heavy') mood = this.sometimes(0.6) ? 'grumpy' : 'calm';
    else if (wx === 'thunder') mood = this.sometimes(0.6) ? 'alert' : 'calm';
    else if (wx === 'sunny' && wet) mood = this.sometimes(0.7) ? 'happy' : 'calm';
    else if (wx === 'sunny') mood = this.sometimes(0.88) ? 'hot' : 'calm';
    this.setMood(mood, dt);
  }

  draw(ctx, env) {
    const s = this.s, lie = this.lie, m = this.moveAmt, ph = this.phase;
    const C = this.male ? LION_COL.male : LION_COL.female;
    ctx.save();
    ctx.translate(this.drawX, this.drawY);
    ctx.scale(s, s);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.fillStyle = env.shadowCss;
    ctx.beginPath(); ctx.ellipse(2, 1 + this.lift / s, 60 - this.lift / s, 7, 0, 0, TAU); ctx.fill();

    const bob = Math.sin(ph * TAU * 2) * 1.2 * m;
    const by = lie * 30 + bob;                 // body drop (lying) + walking bob
    const g = by - 30;                         // 0 when fully lying
    const lying = lie >= 0.5;

    // tail
    const sw = Math.sin(this.t * 2.1) * 5 + Math.sin(this.t * 0.7) * 3;
    const tipY = Math.min(-5, -36 + by + sw);
    ctx.strokeStyle = C.body; ctx.lineWidth = 4.6;
    ctx.beginPath(); ctx.moveTo(-50, -54 + by);
    ctx.bezierCurveTo(-68, -60 + by, -82, -34 + by * 0.5 + sw * 0.4, -94, tipY);
    ctx.stroke();
    ctx.fillStyle = C.tuft;
    ctx.beginPath(); ctx.ellipse(-96, tipY, 6.5, 4.2, -0.5, 0, TAU); ctx.fill();

    // far-side legs
    if (!lying) {
      this._leg(ctx, 36, -50 + by, ph + 0.75, true, C.far);
      this._leg(ctx, -30, -48 + by, ph + 0.5, false, C.far);
    } else {
      ctx.strokeStyle = C.far; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(42, -11 + g); ctx.lineTo(76, -5); ctx.stroke();
    }

    // torso
    ctx.save();
    ctx.translate(0, by);
    ctx.fillStyle = C.body;
    ctx.beginPath();
    ctx.moveTo(-50, -56);
    ctx.bezierCurveTo(-46, -70, -18, -66, 4, -64);
    ctx.bezierCurveTo(20, -63, 34, -72, 46, -64);
    ctx.bezierCurveTo(54, -54, 50, -36, 40, -30);
    ctx.bezierCurveTo(22, -26, -8, -34, -26, -34);
    ctx.bezierCurveTo(-40, -32, -52, -36, -54, -46);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(96,60,24,0.34)'; ctx.lineWidth = 1.3; ctx.stroke();   // soft contour
    ctx.fillStyle = C.belly;                    // pale underside
    ctx.beginPath();
    ctx.moveTo(40, -30);
    ctx.bezierCurveTo(22, -26, -8, -34, -26, -34);
    ctx.lineTo(-26, -38);
    ctx.bezierCurveTo(-8, -40, 22, -34, 44, -40);
    ctx.closePath();
    ctx.fill();
    const snow = env.weather.ground.snow;
    if (snow > 0.25) {                          // snow settling on the back
      ctx.strokeStyle = 'rgba(248,250,254,' + ((snow - 0.25) * 1.1).toFixed(3) + ')';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(-42, -63); ctx.bezierCurveTo(-30, -67, -14, -66, 6, -64.5); ctx.stroke();
    }
    ctx.restore();

    // near-side legs
    if (!lying) {
      this._leg(ctx, -36, -48 + by, ph, false, C.body);
      this._leg(ctx, 30, -50 + by, ph + 0.25, true, C.body);
    } else {
      ctx.fillStyle = C.body;                   // folded haunch
      ctx.beginPath(); ctx.ellipse(-28, -16 + g, 22, 16, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = C.far; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(-28, -16 + g, 17, -1.2, 0.9); ctx.stroke();
      ctx.strokeStyle = C.body; ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(-22, -4); ctx.lineTo(-3, -4); ctx.stroke();
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.moveTo(34, -13 + g); ctx.lineTo(70, -5); ctx.stroke();
      ctx.strokeStyle = C.belly; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(68, -5); ctx.lineTo(72, -5); ctx.stroke();
    }

    // neck + head
    const sleep = this.sleep;
    const roarK = this.roar > 0 ? Math.sin(Math.PI * clamp(this.roar / 1.8, 0, 1)) : 0;
    const hx = 58 + sleep * 5, hy = -72 + by * 0.86 + sleep * 15 + Math.sin(ph * TAU * 2 + 1) * 1.2 * m;
    if (this.male) {
      ctx.fillStyle = C.maneDark;
      ctx.beginPath(); ctx.ellipse(43, -47 + by, 15, 23, 0.15, 0, TAU); ctx.fill();
    }
    ctx.strokeStyle = C.body; ctx.lineWidth = 23;
    ctx.beginPath(); ctx.moveTo(40, -53 + by); ctx.lineTo(hx - 4, hy + 4); ctx.stroke();

    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(sleep * 0.28 - roarK * 0.38 + Math.sin(this.t * 0.8 + this.id) * 0.05 + this.scan * Math.sin(this.t * 1.1) * 0.14);
    if (this.cub) ctx.scale(1.25, 1.25);
    if (this.male) {
      ctx.fillStyle = C.maneDark; _scallop(ctx, -8, 3, 26, 9, 0.2); ctx.fill();
      ctx.fillStyle = C.mane; _scallop(ctx, -5, 2, 20, 8, 0.6); ctx.fill();
    }
    ctx.fillStyle = C.far;
    ctx.beginPath(); ctx.arc(-1, -13, 4.6, 0, TAU); ctx.fill();
    ctx.fillStyle = C.body;
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(-7, -12, 5.2, 0, TAU); ctx.fill();
    ctx.fillStyle = C.earIn;
    ctx.beginPath(); ctx.arc(-7, -12, 2.7, 0, TAU); ctx.fill();
    if (roarK > 0.05) {                         // open jaws
      ctx.fillStyle = '#5a1f1a';
      ctx.beginPath(); ctx.ellipse(11, 9 + roarK * 3, 6.5, 2 + roarK * 4.5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = C.belly;
      ctx.beginPath(); ctx.ellipse(10, 11.5 + roarK * 8, 6.5, 2.6, 0.15, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = C.belly;
    ctx.beginPath(); ctx.ellipse(11, 4, 9.6, 7.4, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = C.nose;
    ctx.beginPath(); ctx.moveTo(17, -1.2); ctx.lineTo(21.8, 0.6); ctx.lineTo(18.6, 4.2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = C.nose; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(19, 4.2); ctx.quadraticCurveTo(15, 9, 9, 8); ctx.stroke();
    if (sleep > 0.5) {
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(2, -4.2); ctx.quadraticCurveTo(5, -2.4, 8, -4.2); ctx.stroke();
    } else {
      ctx.fillStyle = '#2a1c10';
      ctx.beginPath(); ctx.ellipse(5, -4.6, 1.9, 2.4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath(); ctx.arc(5.6, -5.3, 0.7, 0, TAU); ctx.fill();
    }
    if (roarK > 0.3) {                          // sound waves
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * roarK).toFixed(3) + ')';
      ctx.lineWidth = 1.8;
      for (let i = 0; i < 3; i++) {
        const r = 20 + i * 8 + ((this.t * 14) % 8);
        ctx.beginPath(); ctx.arc(8, 8, r, -0.45, 0.45); ctx.stroke();
      }
    }
    ctx.restore();
    ctx.restore();
  }

  _leg(ctx, hx, hy, phase, front, color) {
    gaitFoot(phase, this.stride, 9, this.duty);
    const m = this.moveAmt;
    drawIKLeg(ctx, hx, hy, hx + (front ? 2 : -5) + _foot.x * m, _foot.y * m, 25, 25, 1, front ? 11 : 13, 8, color, 4.5);
  }
}

Lion.STATES = {
  /** Follow the pride slot. Lies down / stands guard when the pride orders it. */
  walk: {
    update(dt) {
      this.lie = approach(this.lie, 0, dt / 0.7);
      this.scan = damp(this.scan, this.groupSpeed < 20 ? 1 : 0, 2, dt);
      const delta = World.wrapDelta(this.slotX - this.x);
      let v = this.groupSpeed + delta * 0.7;
      v = Math.max(v, this.groupSpeed > 1 ? this.groupSpeed * 0.3 : 0);
      if (this.lie > 0.12) v = 0;               // finish standing up first
      this.integrate(dt, v);
      if (this.threat < 0.1 && delta < 24) {
        if (this.order === 'rest' && this.fsm.time > this.restDelay) this.fsm.go('lie');
        else if (this.order === 'watch') this.fsm.go('watch');
      }
    },
  },
  /** Short rest: settle onto the ground, doze off after a moment. */
  lie: {
    update(dt) {
      this.integrate(dt, 0, 6);
      if (this.vx < 4) this.lie = approach(this.lie, 1, dt / 0.9);
      this.sleep = damp(this.sleep, this.fsm.time > 2.6 ? 1 : 0, 2, dt);
      if (this.order !== 'rest' || this.threat > 0.1 || this.startle > 0.2) this.fsm.go('walk');
    },
  },
  /** One lioness stays on her feet as a sentinel while the others rest. */
  watch: {
    update(dt) {
      this.integrate(dt, 0, 5);
      this.scan = damp(this.scan, 1.6, 2, dt);
      if (this.order !== 'watch' || this.threat > 0.1) this.fsm.go('walk');
    },
  },
};

/* =============================== Elephant =============================== */
// trunk poses: [base angle, curvature at base, curvature at tip] (radians / segment)
const TRUNK = {
  hang:  [1.42, 0.03, -0.07],
  down:  [1.52, 0.0, -0.03],
  mouth: [1.32, -0.03, 0.5],
  raise: [-0.75, -0.12, 0.2],
};
const TRUNK_SEG = 12, TRUNK_LEN = 7.8;
const _tip = { x: 0, y: 0 };
/** Trunk tip in head-local units for a pose (same chain as the renderer). */
function trunkTip(a0, c1, c2) {
  let a = a0, x = 20, y = 14;
  for (let i = 0; i < TRUNK_SEG; i++) {
    a += lerp(c1, c2, i / (TRUNK_SEG - 1));
    x += Math.cos(a) * TRUNK_LEN; y += Math.sin(a) * TRUNK_LEN;
  }
  _tip.x = x; _tip.y = y;
}
trunkTip(TRUNK.hang[0], TRUNK.hang[1], TRUNK.hang[2]);
const TRUNK_HANG_X = 96 + _tip.x;      // tip X (scale 1) relative to the elephant origin

class Elephant extends Animal {
  constructor(o) {
    super('elephant', o);
    this.calf = !!o.calf;
    this.stride = 46; this.duty = 0.66;
    this.backExt = 112; this.frontExt = 190;
    this.headX = 96; this.headTop = 160;
    this.dustAmt = 1.6;
    this.trunk = TRUNK.hang.slice();
    this.trunkTarget = TRUNK.hang;
    this.headTilt = 0; this.headTiltTarget = 0;
    this.earPhase = rand(0, 6);
    this.drinkCd = o.drinkCd || 0; this.fxDone = false; this.trumpet = 0;
    this.groupSpeed = 0; this.slotX = o.x;
    this.wading = false; this.rippleAcc = 0;
    this.fsm = new StateMachine(this, Elephant.STATES, 'walk');
  }

  _follow(dt, factor) {
    const delta = World.wrapDelta(this.slotX - this.x);
    const v = clamp(this.groupSpeed + delta * 0.6, 0, this.baseSpeed * 2.2) * factor;
    this.integrate(dt, v);
  }

  update(dt, env, prof) {
    this.prof = prof;
    this.t += dt;
    this.senseThreats(dt, env);
    if (this.drinkCd > 0) this.drinkCd -= dt;
    if (this.trumpet > 0) this.trumpet -= dt;
    this.fsm.update(dt, env);

    // smooth trunk / head pose
    const T = this.trunk, G = this.trunkTarget;
    T[0] = damp(T[0], G[0], 4, dt); T[1] = damp(T[1], G[1], 4, dt); T[2] = damp(T[2], G[2], 4, dt);
    this.headTilt = damp(this.headTilt, this.headTiltTarget, 4, dt);
    // ears fan faster in the heat, barely at all in the cold
    const heat = (1 - env.season.blend) * (1 - env.weather.levels.overcast);
    this.earPhase += dt * (env.weather.type === 'snow' ? 0.5 : 1.3 + heat * 2.4 + this.threat * 4);

    this.place(dt);
    this.emitFootFx(dt, env);

    // wading through the waterhole
    const pond = env.scenery.pond;
    this.wading = false;
    const dy = (this.y - pond.y) / pond.ry;
    if (Math.abs(dy) < 1) {
      const half = pond.rx * Math.sqrt(1 - dy * dy);
      if (this.x + 62 * this.s > pond.x - half && this.x - 62 * this.s < pond.x + half) {
        this.wading = true;
        this.rippleAcc += dt * (0.6 + this.vx * 0.12);
        if (this.rippleAcc > 1) {
          this.rippleAcc = 0;
          const rx = this.x + (Math.random() < 0.5 ? 50 : -48) * this.s;
          if (pond.contains(rx, this.y)) env.particles.emitRipple(rx, this.y + 2, 30, 0.9);
        }
      }
    }

    const wx = env.weather.type;
    let mood = 'calm';
    if (this.threat > 0.15) mood = 'scared';
    else if (this.startle > 0.3) mood = 'alert';
    else if (this.fsm.is('drink')) mood = 'drink';
    else if (this.fsm.is('trunkUp')) mood = 'happy';
    else if (wx === 'snow') mood = this.sometimes(0.55) ? 'cold' : 'calm';
    else if (wx === 'rain') mood = this.sometimes(0.6) ? 'happy' : 'calm';
    else if (wx === 'sunny' && env.season.blend < 0.5) mood = this.sometimes(0.8) ? 'hot' : 'calm';
    else if (wx === 'sunny') mood = this.sometimes(0.75) ? 'happy' : 'calm';
    this.setMood(mood, dt);
  }

  draw(ctx, env) {
    const s = this.s, m = this.moveAmt, ph = this.phase, col = env.wildlife.elephantCol;
    ctx.save();
    ctx.translate(this.drawX, this.drawY);
    ctx.scale(s, s);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.fillStyle = env.shadowCss;
    ctx.beginPath(); ctx.ellipse(4, 2, 102, 11, 0, 0, TAU); ctx.fill();
    const by = Math.sin(ph * TAU * 2) * 1.6 * m;

    // tail
    const sw = Math.sin(this.t * 1.3) * 5;
    ctx.strokeStyle = col.far; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(-90, -100 + by); ctx.quadraticCurveTo(-106, -78 + by, -101 + sw, -48 + by); ctx.stroke();
    ctx.lineWidth = 5.5;
    ctx.beginPath(); ctx.moveTo(-101 + sw, -50 + by); ctx.lineTo(-101 + sw * 1.2, -42 + by); ctx.stroke();

    // far legs
    this._leg(ctx, 54, -66 + by, ph + 0.75, col.far, col);
    this._leg(ctx, -44, -66 + by, ph + 0.5, col.far, col);

    // far ear peeking out behind the head
    const flap = 0.5 + 0.5 * Math.sin(this.earPhase);
    ctx.save();
    ctx.translate(96, -116 + by);
    ctx.rotate(this.headTilt);
    ctx.translate(4, -12);
    ctx.scale(1 - 0.2 * flap, 1);
    ctx.fillStyle = col.far;
    this._earPath(ctx);
    ctx.fill();
    ctx.restore();

    // body
    ctx.save();
    ctx.translate(0, by);
    ctx.fillStyle = col.body;
    ctx.beginPath();
    ctx.moveTo(-92, -84);
    ctx.bezierCurveTo(-94, -128, -58, -146, -8, -144);
    ctx.bezierCurveTo(26, -143, 58, -150, 74, -128);
    ctx.bezierCurveTo(84, -104, 78, -66, 58, -56);
    ctx.bezierCurveTo(30, -46, -30, -44, -60, -52);
    ctx.bezierCurveTo(-80, -56, -90, -66, -92, -84);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.11)';             // belly shade
    ctx.beginPath();
    ctx.moveTo(70, -70); ctx.bezierCurveTo(40, -62, -40, -60, -86, -72);
    ctx.bezierCurveTo(-82, -58, -70, -54, -60, -52);
    ctx.bezierCurveTo(-30, -44, 30, -46, 58, -56); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 7;   // light along the spine
    ctx.beginPath(); ctx.moveTo(-74, -128); ctx.bezierCurveTo(-52, -141, -20, -141, 4, -140); ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.13)'; ctx.lineWidth = 1.5;      // skin folds
    ctx.beginPath();
    ctx.moveTo(34, -128); ctx.quadraticCurveTo(26, -100, 36, -72);
    ctx.moveTo(-50, -126); ctx.quadraticCurveTo(-60, -100, -50, -70);
    ctx.moveTo(-10, -60); ctx.quadraticCurveTo(-4, -54, 6, -56);
    ctx.stroke();
    const snow = env.weather.ground.snow;
    if (snow > 0.25) {
      ctx.strokeStyle = 'rgba(248,250,254,' + ((snow - 0.25) * 1.1).toFixed(3) + ')';
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(-70, -134); ctx.bezierCurveTo(-48, -145, -16, -145, 20, -144); ctx.stroke();
    }
    ctx.restore();

    // near legs
    this._leg(ctx, -56, -66 + by, ph, col.body, col);
    this._leg(ctx, 44, -66 + by, ph + 0.25, col.body, col);

    // head group (tilts as one piece: skull, trunk, tusk, eye, ear)
    ctx.save();
    ctx.translate(96, -116 + by);
    ctx.rotate(this.headTilt);
    if (this.calf) ctx.scale(1.08, 1.08);
    ctx.fillStyle = col.far;
    ctx.beginPath(); ctx.ellipse(8, 30, 9, 5, 0.2, 0, TAU); ctx.fill();          // lower lip
    ctx.fillStyle = col.body;
    ctx.beginPath(); ctx.ellipse(0, 0, 32, 36, -0.15, 0, TAU); ctx.fill();
    // trunk: chain of tapering segments, pose given by (base angle, curvature gradient)
    const T = this.trunk;
    let a = T[0] + Math.sin(this.t * 1.5 + this.id) * 0.05, x = 20, y = 14;
    ctx.strokeStyle = col.body;
    for (let i = 0; i < TRUNK_SEG; i++) {
      const k = i / (TRUNK_SEG - 1);
      a += lerp(T[1], T[2], k) + Math.sin(this.t * 1.5 + this.id + 1) * 0.008 * i;
      const nx = x + Math.cos(a) * TRUNK_LEN, ny = y + Math.sin(a) * TRUNK_LEN;
      ctx.lineWidth = lerp(21, 8, k);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
      x = nx; y = ny;
    }
    if (this.trumpet > 0) {                          // trumpeting sound waves at the trunk tip
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.6 * clamp(this.trumpet, 0, 1)).toFixed(3) + ')';
      ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const r = 10 + i * 8 + ((this.t * 16) % 8);
        ctx.beginPath(); ctx.arc(x, y, r, a - 0.5, a + 0.5); ctx.stroke();
      }
    }
    if (!this.calf) {                                // tusk
      ctx.fillStyle = '#f5edd9';
      ctx.beginPath(); ctx.moveTo(11, 19); ctx.quadraticCurveTo(24, 45, 49, 34); ctx.quadraticCurveTo(29, 36, 20, 16); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(120,100,70,0.45)'; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.fillStyle = '#2a2420';
    ctx.beginPath(); ctx.arc(14, -8, 2.9, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.arc(14.8, -8.9, 0.9, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(8, -3); ctx.quadraticCurveTo(14, 0, 20, -4); ctx.stroke();
    // near ear — big African "map" ear, flapping about its front hinge
    ctx.translate(-4, -8);
    ctx.scale(1 - 0.24 * flap, 1);
    ctx.fillStyle = col.ear;
    this._earPath(ctx);
    ctx.fill();
    ctx.strokeStyle = col.far; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(-6, -14); ctx.quadraticCurveTo(-30, -10, -40, 12); ctx.stroke();
    ctx.restore();
    ctx.restore();

    // waterline: redraw a slice of pond over the feet + rings around the legs
    if (this.wading) {
      const pond = env.scenery.pond;
      ctx.save();
      ctx.beginPath(); ctx.rect(this.x - 76 * s, this.y - 10 * s, 150 * s, 90); ctx.clip();
      ctx.globalAlpha = 0.9;
      pond.drawWater(ctx, env);                       // identical shading → no visible seam
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.2, World.px * 0.8);
      ctx.beginPath();
      const wob = Math.sin(this.t * 3) * 2 * s;
      ctx.moveTo(this.x - 50 * s + 20 * s + wob, this.y - 10 * s); ctx.ellipse(this.x - 50 * s, this.y - 10 * s, 20 * s + wob, 3.4 * s, 0, 0, TAU);
      ctx.moveTo(this.x + 48 * s + 20 * s - wob, this.y - 10 * s); ctx.ellipse(this.x + 48 * s, this.y - 10 * s, 20 * s - wob, 3.4 * s, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  _earPath(ctx) {
    ctx.beginPath();
    ctx.moveTo(2, -26);
    ctx.bezierCurveTo(-34, -44, -60, -18, -50, 14);
    ctx.bezierCurveTo(-44, 40, -20, 44, -10, 22);
    ctx.bezierCurveTo(-4, 8, 0, -8, 2, -26);
    ctx.closePath();
  }

  /** Column leg: thick curve hip → foot that bulges forward while the foot is lifted. */
  _leg(ctx, hx, hy, phase, color, col) {
    gaitFoot(phase, this.stride, 10, this.duty);
    const m = this.moveAmt;
    const fx = hx + _foot.x * m, liftY = -_foot.y * m, fy = -liftY;
    ctx.strokeStyle = color; ctx.lineWidth = 25;
    ctx.beginPath(); ctx.moveTo(hx, hy);
    ctx.quadraticCurveTo((hx + fx) / 2 + liftY * 1.1 + 2, (hy + fy) / 2, fx, fy - 13);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); roundRectPath(ctx, fx - 13.5, fy - 13, 29, 13, 4); ctx.fill();
    ctx.fillStyle = col.nail;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) { ctx.moveTo(fx + 5 + i * 5 + 2.1, fy - 2.6); ctx.ellipse(fx + 5 + i * 5, fy - 2.6, 2.1, 2.5, 0, 0, TAU); }
    ctx.fill();
  }
}

Elephant.STATES = {
  /** Travel with the herd; decide when to drink or raise the trunk. */
  walk: {
    enter() { this.trunkTarget = TRUNK.hang; this.headTiltTarget = 0; },
    update(dt, env) {
      this._follow(dt, 1);
      const prof = this.prof;
      if (this.threat > 0.1) return;
      const wx = env.weather.type, pond = env.scenery.pond;
      const calmEnough = wx !== 'tornado' && wx !== 'thunder';
      // 1) drink at the waterhole: fires when the hanging trunk tip crosses the near shore
      if (calmEnough && this.drinkCd <= 0 && pond.rx > 30) {
        const trig = pond.x - pond.rx * 0.6;
        const tipPrev = this.prevX + TRUNK_HANG_X * this.s, tipNow = this.x + TRUNK_HANG_X * this.s;
        if (tipPrev < trig && tipNow >= trig && pond.contains(trig + 6, this.y)) {
          // thirstier in the dry season
          if (Math.random() < lerp(0.97, 0.55, env.season.blend)) { this.fsm.go('drink'); return; }
          this.drinkCd = 8;
        }
      }
      if (!this.onScreen) return;
      // 2) lightning makes elephants trumpet
      if (this.startle > 1.1 && this.fsm.time > 1) { this.fsm.go('trunkUp'); return; }
      // 3) spontaneous trunk raise (dust bath / shower / greeting) — rate follows the profile
      if (this.fsm.time > 3 && Math.random() < dt * 0.045 * prof.action) { this.fsm.go('trunkUp'); return; }
      // 4) sip from rain puddles
      if (calmEnough && this.drinkCd <= 0 && env.weather.ground.wetness > 0.55 && Math.random() < dt * 0.03 * prof.action) this.fsm.go('drink');
    },
  },
  /** Dip the trunk, curl it to the mouth, repeat. */
  drink: {
    enter() { this.cycle = 0; this.cycles = 2; this.fxDone = false; },
    update(dt, env) {
      this.integrate(dt, 0, 5);
      const tt = this.fsm.time - this.cycle * 2.9;
      if (tt < 1.5) {
        this.trunkTarget = TRUNK.down; this.headTiltTarget = 0.13;
        if (tt > 0.75 && this.vx < 2 && Math.random() < dt * 5) {
          trunkTip(TRUNK.down[0], TRUNK.down[1], TRUNK.down[2]);
          env.particles.emitRipple(this.x + (96 + _tip.x) * this.s, this.y + 1, 26, 0.7);
        }
      } else if (tt < 2.9) {
        this.trunkTarget = TRUNK.mouth; this.headTiltTarget = -0.06;
      } else {
        this.cycle++;
        if (this.cycle >= this.cycles) { this.drinkCd = rand(32, 48) / clamp(this.prof.action, 0.5, 2); this.fsm.go('walk'); return; }
      }
      if (this.threat > 0.1 || this.startle > 0.6) { this.drinkCd = 12; this.fsm.go('walk'); }
    },
  },
  /** Trunk held high: dust bath when dry, shower in the rain, trumpet in a storm. */
  trunkUp: {
    enter() { this.trunkTarget = TRUNK.raise; this.headTiltTarget = -0.2; this.fxDone = false; },
    update(dt, env) {
      this._follow(dt, 0.35);
      if (!this.fxDone && this.fsm.time > 0.85) {
        this.fxDone = true;
        const P = env.particles, s = this.s, wx = env.weather.type;
        const tx = this.x + 150 * s, ty = this.y - 165 * s;
        if (wx === 'thunder' || this.startle > 0.3) this.trumpet = 1.3;
        else if (env.weather.levels.rain > 100 || this.wading) {
          for (let i = 0; i < 12; i++) P.emitDust(tx - rand(0, 60) * s, ty + rand(-6, 10), -rand(40, 150) * s, -rand(10, 60), rand(2, 4), rand(0.5, 0.9), 3, 0.5);
        } else if (env.season.blend < 0.6) {
          for (let i = 0; i < 12; i++) P.emitDust(tx - rand(0, 50) * s, ty + rand(-4, 12), -rand(50, 170) * s, -rand(0, 40), rand(5, 9) * s, rand(0.9, 1.5), 0, 0.3);
        } else this.trumpet = 1.1;
      }
      if (this.fsm.time > 2.4 || this.threat > 0.2) this.fsm.go('walk');
    },
  },
};

/* ================================ Leopard ================================ */
const LEO_COL = { body: '#e4af46', belly: '#f8ecc9', far: '#b98a34', spot: '#33241a', rosette: '#c58f2f' };

class Leopard extends Animal {
  constructor(o) {
    super('leopard', o);
    this.stride = 32; this.duty = 0.6;
    this.backExt = 110; this.frontExt = 84;
    this.headX = 50; this.headTop = 72;
    this.dustAmt = 0.7;
    this.crouch = 0.15; this.lie = 0; this.tailHang = 0; this.scan = 0;
    this.tree = null; this.climbCd = o.climbCd || 0; this.firstClimb = true;
    this.climbing = false; this.x0 = 0; this.modeT = 5; this.perchT = 6;
    const rng = makeRng(77 + this.id * 13);
    this.spots = [];
    for (let i = 0; i < 30; i++) this.spots.push(-42 + rng() * 80, -50 + rng() * 19, 1.7 + rng() * 1.7);
    this.fsm = new StateMachine(this, Leopard.STATES, 'prowl');
  }

  /** Leopards are loners: hang back from one ahead, hurry away from one close behind, slink past lions. */
  _solitary(env) {
    let f = 1;
    const others = env.wildlife.leopards;
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (o === this || o.climbing) continue;
      const d = World.wrapDelta(o.x - this.x);
      if (d > 0 && d < 320) f *= lerp(0.3, 1, d / 320);
      else if (d <= 0 && d > -200) f *= 1.2;
    }
    const lions = env.wildlife.lions;
    for (let i = 0; i < lions.length; i++) {
      if (Math.abs(lions[i].x - this.x) < 170) { f *= 1.15; break; }
    }
    return f;
  }

  _tryClimb(env) {
    if (this.climbCd > 0 || this.threat > 0.05) return false;
    const p = this.prof.climb;
    if (p <= 0) return false;
    const trees = env.scenery.climbTrees;
    for (let i = 0; i < trees.length; i++) {
      const tr = trees[i], tx = tr.x - 6;
      if (this.prevX < tx && this.x >= tx && !tr.occupant && tr.x > 90 && tr.x < World.VW - 90) {
        if (this.firstClimb || Math.random() < p) {
          this.firstClimb = false;
          this.tree = tr; tr.occupant = this;
          this.fsm.go('climbUp');
          return true;
        }
        this.climbCd = 2;
      }
    }
    return false;
  }

  /** Abort any tree business (used when the scenery is rebuilt on resize). */
  resetToGround() {
    if (this.tree) this.tree.occupant = null;
    this.tree = null; this.climbing = false; this.rot = 0; this.lie = 0; this.tailHang = 0;
    if (!this.fsm.is('prowl')) this.fsm.go('prowl');
  }

  update(dt, env, prof) {
    this.prof = prof;
    this.t += dt;
    this.senseThreats(dt, env);
    if (this.climbCd > 0) this.climbCd -= dt;
    this.place(dt);                    // ground placement first — climbing states override it
    this.fsm.update(dt, env);
    if (!this.climbing) { this.drawX = this.x; this.rot = 0; this.emitFootFx(dt, env); }
    this.headTop = 72 - this.crouch * 12;

    const st = this.fsm.name, wx = env.weather.type;
    let mood = 'calm';
    if (this.threat > 0.15) mood = 'scared';
    else if (this.startle > 0.3) mood = 'alert';
    else if (st === 'perch') mood = this.fsm.time > 1.5 ? 'sleepy' : 'calm';
    else if (st === 'stalk' || st === 'freeze') mood = 'focus';
    else if (wx === 'snow') mood = this.sometimes(0.55) ? 'cold' : 'calm';
    else if (wx === 'heavy' || wx === 'rain') mood = this.sometimes(0.6) ? 'grumpy' : 'calm';
    this.setMood(mood, dt);
  }

  /** Claimed zone: while on a tree the whole approach + trunk + limb area is reserved. */
  getBoundsX(out) {
    if (this.climbing && this.tree) {
      out.l = this.tree.x - 6 - this.backExt * this.s;
      out.r = this.tree.perchX + 88 * this.s;
    } else {
      out.l = this.x - this.backExt * this.s;
      out.r = this.x + this.frontExt * this.s;
    }
  }
  /** Tight extent of the current pose (the body may be rotated against the trunk). */
  getDrawnX(out) {
    if (this.climbing) {
      const c = Math.abs(Math.cos(this.rot)), sn = Math.abs(Math.sin(this.rot));
      out.l = this.drawX - (this.backExt * c + 60 * sn) * this.s;
      out.r = this.drawX + (this.frontExt * c + 60 * sn) * this.s;
    } else this.getBoundsX(out);
  }
  moodX() { return this.climbing ? this.drawX + (this.rot === 0 ? 50 * this.s : 0) : this.drawX + this.headX * this.s; }
  moodY() { return this.climbing && this.rot !== 0 ? this.drawY - 70 * this.s : this.drawY - this.headTop * this.s; }

  draw(ctx, env) {
    const s = this.s, m = this.moveAmt, ph = this.phase, C = LEO_COL;
    const perch = this.lie;
    ctx.save();
    ctx.translate(this.drawX, this.drawY);
    if (this.rot) ctx.rotate(this.rot);
    ctx.scale(s, s);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (!this.climbing) {
      ctx.fillStyle = env.shadowCss;
      ctx.beginPath(); ctx.ellipse(0, 1, 52, 5.5, 0, 0, TAU); ctx.fill();
    }
    const bob = Math.sin(ph * TAU * 2) * 1 * m;
    const by = this.crouch * 9 + perch * 26 + bob;

    // tail: long, ringed, curled up at the tip — hangs straight down when perched
    const h = this.tailHang, sw = Math.sin(this.t * 1.7 + this.id) * 4;
    const x1 = lerp(-62, -52, h), y1 = lerp(-36, -20, h) + by;
    const x2 = lerp(-88, -58, h), y2 = lerp(-18, 8, h) + by * (1 - h);
    const x3 = lerp(-102, -54 + sw * 0.6, h), y3 = lerp(-42 + sw, 34, h) + by * (1 - h) * 0.6;
    ctx.strokeStyle = C.body; ctx.lineWidth = 5.6;
    ctx.beginPath(); ctx.moveTo(-42, -44 + by); ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3); ctx.stroke();
    ctx.strokeStyle = C.spot;
    ctx.setLineDash([2.6, 6.4]);
    ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(-42, -44 + by); ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = 'round';
    ctx.fillStyle = C.spot;
    ctx.beginPath(); ctx.arc(x3, y3, 2.9, 0, TAU); ctx.fill();

    // far legs
    this._leg(ctx, 31, -40 + by, ph + 0.75, true, C.far, perch);
    this._leg(ctx, -25, -40 + by, ph + 0.5, false, C.far, perch);

    // torso with rosettes (clipped to the body outline)
    ctx.save();
    ctx.translate(0, by);
    ctx.beginPath();
    ctx.moveTo(-44, -44);
    ctx.bezierCurveTo(-40, -54, -12, -51, 6, -50);
    ctx.bezierCurveTo(20, -50, 30, -54, 40, -50);
    ctx.bezierCurveTo(47, -44, 44, -30, 36, -26);
    ctx.bezierCurveTo(20, -23, -6, -29, -22, -28);
    ctx.bezierCurveTo(-36, -27, -46, -32, -46, -38);
    ctx.closePath();
    ctx.fillStyle = C.body;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = C.belly;
    ctx.beginPath(); ctx.ellipse(-2, -21, 48, 8, 0.06, 0, TAU); ctx.fill();
    const sp = this.spots;
    ctx.fillStyle = C.spot;
    ctx.beginPath();
    for (let i = 0; i < sp.length; i += 3) { ctx.moveTo(sp[i] + sp[i + 2], sp[i + 1]); ctx.arc(sp[i], sp[i + 1], sp[i + 2], 0, TAU); }
    ctx.fill();
    ctx.fillStyle = C.rosette;
    ctx.beginPath();
    for (let i = 0; i < sp.length; i += 3) {
      if (sp[i + 2] < 2.5) continue;
      ctx.moveTo(sp[i] + sp[i + 2] * 0.45, sp[i + 1]); ctx.arc(sp[i], sp[i + 1], sp[i + 2] * 0.45, 0, TAU);
    }
    ctx.fill();
    ctx.restore();

    // near legs
    this._leg(ctx, -30, -40 + by, ph, false, C.body, perch);
    this._leg(ctx, 26, -40 + by, ph + 0.25, true, C.body, perch);
    ctx.fillStyle = C.spot;                                 // spots on shoulder and haunch
    ctx.beginPath();
    const SL = [-31, -37, -35, -31, -26, -31, 27, -37, 31, -31, 22, -32];
    for (let i = 0; i < SL.length; i += 2) { ctx.moveTo(SL[i] + 1.7, SL[i + 1] + by); ctx.arc(SL[i], SL[i + 1] + by, 1.7, 0, TAU); }
    ctx.fill();

    // neck + head (carried low and forward when stalking)
    const cr = this.crouch;
    const hx = 50 + cr * 5 + perch * 2, hy = -56 + by * 0.8 + cr * 7 + perch * 6;
    ctx.strokeStyle = C.body; ctx.lineWidth = 16;
    ctx.beginPath(); ctx.moveTo(36, -42 + by); ctx.lineTo(hx - 3, hy + 3); ctx.stroke();
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(cr * 0.12 + perch * 0.2 + this.scan * Math.sin(this.t * 1.6) * 0.16);
    ctx.fillStyle = C.far;
    ctx.beginPath(); ctx.arc(-1, -10, 3.7, 0, TAU); ctx.fill();
    ctx.fillStyle = C.body;
    ctx.beginPath(); ctx.arc(0, 0, 10.6, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(-6, -9, 4.3, 0, TAU); ctx.fill();
    ctx.fillStyle = '#2e2218';
    ctx.beginPath(); ctx.arc(-6, -9, 2.2, 0, TAU); ctx.fill();
    ctx.fillStyle = C.belly;
    ctx.beginPath(); ctx.ellipse(7.5, 3.6, 6.6, 5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#3a2218';
    ctx.beginPath(); ctx.moveTo(12.4, 0.8); ctx.lineTo(15.6, 2); ctx.lineTo(13.2, 4.6); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#3a2218'; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(13.4, 4.6); ctx.quadraticCurveTo(10.5, 7.6, 6.5, 6.8); ctx.stroke();
    if (perch > 0.6 && this.fsm.time > 1.5 && this.fsm.is('perch')) {
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(1, -2.8); ctx.quadraticCurveTo(3.5, -1.4, 6, -2.8); ctx.stroke();
    } else {
      ctx.fillStyle = '#d6e36c';
      ctx.beginPath(); ctx.ellipse(3.6, -3.1, 2.2, 2.3, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#17130c';
      ctx.beginPath(); ctx.ellipse(3.9, -3.1, 1, 1.9, 0, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = C.spot;
    ctx.beginPath();
    ctx.moveTo(-1, -5.5); ctx.arc(-2, -5.5, 1, 0, TAU);
    ctx.moveTo(2, -7.6); ctx.arc(1, -7.6, 1, 0, TAU);
    ctx.moveTo(-4, -1.5); ctx.arc(-5, -1.5, 1, 0, TAU);
    ctx.moveTo(-2, 3.5); ctx.arc(-3, 3.5, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  _leg(ctx, hx, hy, phase, front, color, perch) {
    if (perch > 0.5) {            // legs dangle on either side of the branch
      drawIKLeg(ctx, hx, hy, hx + (front ? 4 : -2) + Math.sin(this.t * 1.2 + hx) * 1.5, 26, 20, 20, 1, front ? 8 : 10, 6, color, 3);
      return;
    }
    gaitFoot(phase, this.stride, 8, this.duty);
    const m = this.moveAmt;
    drawIKLeg(ctx, hx, hy, hx + (front ? 2 : -4) + _foot.x * m, _foot.y * m, 20, 20, 1, front ? 8 : 10, 6, color, 3.5);
  }
}

Leopard.STATES = {
  /** Default: fast, low, purposeful trot. */
  prowl: {
    enter() { this.modeT = rand(4, 8); this.climbing = false; },
    update(dt, env) {
      this.crouch = damp(this.crouch, 0.15 + this.threat * 0.3, 4, dt);
      this.scan = damp(this.scan, 0, 3, dt);
      this.integrate(dt, this.baseSpeed * this.prof.speed * this._solitary(env) * this.fleeMul);
      if (this._tryClimb(env)) return;
      if (this.threat < 0.05 && this.startle <= 0 && this.fsm.time > this.modeT / clamp(this.prof.action, 0.5, 2)) {
        this.fsm.go(Math.random() < 0.65 ? 'stalk' : 'freeze');
      }
    },
  },
  /** Stealth: belly to the ground, slow, half hidden by the tall grass. */
  stalk: {
    enter() { this.modeT = rand(2.5, 4.5); },
    update(dt, env) {
      this.crouch = damp(this.crouch, 1, 4, dt);
      this.integrate(dt, this.baseSpeed * 0.3 * this.prof.speed * this._solitary(env));
      if (this._tryClimb(env)) return;
      if (this.threat > 0.1 || this.startle > 0.2) this.fsm.go('prowl');
      else if (this.fsm.time > this.modeT) this.fsm.go(Math.random() < 0.5 ? 'freeze' : 'prowl');
    },
  },
  /** Stop dead and scan the surroundings. */
  freeze: {
    enter() { this.modeT = rand(1, 2.2); },
    update(dt) {
      this.crouch = damp(this.crouch, 0.6, 4, dt);
      this.scan = damp(this.scan, 1, 4, dt);
      this.integrate(dt, 0, 7);
      if (this.fsm.time > this.modeT || this.threat > 0.1 || this.startle > 0.2) this.fsm.go('prowl');
    },
  },
  /** Vertical climb: rear up against the trunk, scramble up, step out onto the limb. */
  climbUp: {
    enter() { this.climbing = true; this.x0 = this.x; this.vx = 0; },
    update(dt) {
      const tr = this.tree, s = this.s, tt = this.fsm.time;
      const ux = tr.x + 34 * s, baseY = tr.y - 58 * s, topY = tr.perchY + 30 * s;
      this.crouch = damp(this.crouch, 0.2, 4, dt);
      if (tt < 0.45) {
        const k = ease(tt / 0.45);
        this.rot = -Math.PI / 2 * k;
        this.drawX = lerp(this.x0, ux, k); this.drawY = lerp(this.y, baseY, k);
        this.moveAmt = k;
      } else if (tt < 1.75) {
        const k = (tt - 0.45) / 1.3;
        this.rot = -Math.PI / 2;
        this.drawX = ux; this.drawY = lerp(baseY, topY, k);
        this.phase = (this.phase + dt * 2.3) % 1; this.moveAmt = 1;
      } else if (tt < 2.35) {
        const k = ease((tt - 1.75) / 0.6);
        this.rot = -Math.PI / 2 * (1 - k);
        this.drawX = lerp(ux, tr.perchX, k); this.drawY = lerp(topY, tr.perchY, k);
        this.lie = k; this.moveAmt = 1 - k;
      } else { this.fsm.go('perch'); return; }
      this.x = this.prevX = tr.x; this.sortY = Math.max(this.y, tr.y + 2);
    },
  },
  /** Draped over the limb, legs and tail dangling. Stays longer in the rain. */
  perch: {
    enter() { this.perchT = rand(5.5, 9) * clamp(this.prof.rest, 0.5, 2); },
    update(dt) {
      const tr = this.tree;
      this.rot = 0; this.lie = 1; this.moveAmt = 0; this.vx = 0;
      this.tailHang = damp(this.tailHang, 1, 3, dt);
      this.crouch = damp(this.crouch, 0, 3, dt);
      this.drawX = tr.perchX; this.drawY = tr.perchY;
      this.x = this.prevX = tr.x; this.sortY = Math.max(this.y, tr.y + 2);
      if (this.fsm.time > this.perchT || this.threat > 0.12 || this.prof.rest < 0.08) this.fsm.go('climbDown');
    },
  },
  /** Head-first descent, then back to the prowl. */
  climbDown: {
    update(dt) {
      const tr = this.tree, s = this.s, tt = this.fsm.time;
      const dx = tr.x - 34 * s, topY = tr.perchY + 34 * s, baseY = tr.y - 58 * s;
      this.tailHang = damp(this.tailHang, 0, 4, dt);
      if (tt < 0.5) {
        const k = ease(tt / 0.5);
        this.rot = Math.PI / 2 * k;
        this.drawX = lerp(tr.perchX, dx, k); this.drawY = lerp(tr.perchY, topY, k);
        this.lie = 1 - k; this.moveAmt = k;
      } else if (tt < 1.5) {
        const k = tt - 0.5;
        this.rot = Math.PI / 2; this.lie = 0;
        this.drawX = dx; this.drawY = lerp(topY, baseY, k);
        this.phase = (this.phase + dt * 2.6) % 1; this.moveAmt = 1;
      } else if (tt < 2.0) {
        const k = ease((tt - 1.5) / 0.5);
        this.rot = Math.PI / 2 * (1 - k);
        this.drawX = lerp(dx, tr.x + 30 * s, k); this.drawY = lerp(baseY, this.y, k);
      } else {
        this.x = this.prevX = tr.x + 30 * s;
        this.rot = 0; this.lie = 0; this.tailHang = 0;
        tr.occupant = null; this.tree = null;
        this.climbCd = rand(14, 24);
        this.fsm.go('prowl');
        return;
      }
      this.x = this.prevX = tr.x; this.sortY = Math.max(this.y, tr.y + 2);
    },
  },
};

/* ============================ group behaviour ============================ */
/**
 * A herd is an invisible anchor moving along X plus one formation slot per
 * member. Members steer toward their slot; the anchor waits for stragglers
 * (e.g. an elephant that stopped to drink), which keeps the group together
 * without ever teleporting anybody. `spacing` scales the formation.
 */
class Herd {
  constructor(members, slots, anchor, centerT, baseSpeed) {
    this.members = members; this.slots = slots;
    this.anchor = anchor; this.centerT = centerT; this.baseSpeed = baseSpeed;
    this.speed = 0; this.state = 'travel'; this.timer = 0;
    for (let i = 0; i < members.length; i++) members[i].slotX = anchor + slots[i].dx;
  }
  _flee() {
    let f = 0;
    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i];
      f = Math.max(f, m.threat * 1.3 + Math.min(1, m.startle) * 0.5);
    }
    return f;
  }
  _advance(dt, v, spacing) {
    let maxLag = 0;
    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i];
      const d = World.wrapDelta(m.slotX - m.x);
      if (d > maxLag) maxLag = d;
    }
    this.speed = v * clamp(1 - (maxLag - 45) / 75, 0, 1);        // wait for whoever fell behind
    this.anchor += this.speed * dt;
    if (this.anchor > World.VW + World.margin) this.anchor -= World.span;
    const laneK = clamp(spacing, 0.5, 1.2);
    const gap = Math.max(0.6, spacing);                        // huddle, but never stack bodies on top of each other
    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i], sl = this.slots[i];
      m.slotX = this.anchor + sl.dx * gap + Math.sin(World.time * 0.11 + i * 2.1) * 14 * spacing;
      m.laneTarget = this.centerT + (sl.t - this.centerT) * laneK;
      m.groupSpeed = this.speed;
    }
  }
}

/** Lions: travel together → slow patrol → short communal rest (one sentinel stays up). */
class Pride extends Herd {
  constructor(members, slots, anchor, centerT, baseSpeed) {
    super(members, slots, anchor, centerT, baseSpeed);
    this.timer = 5;
  }
  _order(o) { for (let i = 0; i < this.members.length; i++) this.members[i].order = o; }
  update(dt, prof) {
    const flee = this._flee();
    const nervous = prof.rest < 0.05 || flee > 0.1;
    this.timer -= dt;
    let v = 0;
    if (this.state === 'travel') {
      v = this.baseSpeed * prof.speed;
      if (this.timer <= 0) {
        const visible = this.anchor > World.VW * 0.34 && this.anchor < World.VW * 0.92;
        if (!nervous && Math.random() < clamp(0.62 * prof.rest, 0, 0.95)) {
          if (visible) {
            this.state = 'rest';
            this.timer = rand(6, 9.5) * clamp(prof.rest, 0.7, 1.5);
            const sentinel = 1 + Math.floor(Math.random() * 2);
            for (let i = 0; i < this.members.length; i++) {
              const m = this.members[i];
              m.order = (i === sentinel && this.members.length > 2) ? 'watch' : 'rest';
              m.restDelay = rand(0, 1.4);
            }
          } else this.timer = 1;                       // wait until the pride is in view
        } else {
          this.state = 'patrol';
          this.timer = rand(5, 8);
        }
      }
    } else if (this.state === 'patrol') {
      v = this.baseSpeed * prof.speed * (nervous ? 1 : 0.5);
      if (this.timer <= 0 || nervous) { this.state = 'travel'; this.timer = rand(7, 12) / clamp(prof.rest, 0.5, 1.6); }
    } else {                                          // rest
      if (this.timer <= 0 || nervous) {
        this.state = 'travel';
        this.timer = rand(8, 13) / clamp(prof.rest, 0.5, 1.6);
        this._order('go');
      }
    }
    this._advance(dt, v * (1 + flee), prof.spacing);
  }
}

/** Elephants: steady single-minded march; the lag rule makes the herd wait at the waterhole. */
class ElephantHerd extends Herd {
  update(dt, prof) {
    this._advance(dt, this.baseSpeed * prof.speed * (1 + this._flee()), prof.spacing);
    let drinking = false;
    for (let i = 0; i < this.members.length; i++) if (this.members[i].fsm.is('drink')) drinking = true;
    this.state = drinking ? 'drinking' : 'travel';
  }
}

/* ================================ Wildlife ================================ */
class Wildlife {
  constructor() {
    const VW = World.VW;
    const lionSlots = [{ dx: 0, t: 0.72 }, { dx: -118, t: 0.85 }, { dx: -228, t: 0.66 }, { dx: -60, t: 0.79 }];
    const la = VW * 0.66;
    this.lions = [
      new Lion({ name: 'Lioness', size: 0.9, x: la, laneT: 0.72, speed: 30 }),
      new Lion({ name: 'Lion', male: true, size: 1.0, x: la - 118, laneT: 0.85, speed: 30 }),
      new Lion({ name: 'Lioness', size: 0.88, x: la - 228, laneT: 0.66, speed: 30 }),
      new Lion({ name: 'Cub', cub: true, size: 0.5, x: la - 60, laneT: 0.79, speed: 30 }),
    ];
    this.pride = new Pride(this.lions, lionSlots, la, 0.76, 30);

    // the calf walks on the viewer's side of the adults so it is never hidden
    const eleSlots = [{ dx: 0, t: 0.27 }, { dx: -104, t: 0.345 }, { dx: -228, t: 0.215 }];
    const ea = VW * 0.3;
    this.elephants = [
      new Elephant({ name: 'Matriarch', size: 1.0, x: ea, laneT: 0.27, speed: 22 }),
      new Elephant({ name: 'Calf', calf: true, size: 0.52, x: ea - 104, laneT: 0.345, speed: 22, drinkCd: 20 }),
      new Elephant({ name: 'Elephant', size: 0.9, x: ea - 228, laneT: 0.215, speed: 22 }),
    ];
    this.herd = new ElephantHerd(this.elephants, eleSlots, ea, 0.28, 22);

    this.leopards = [
      new Leopard({ name: 'Leopard', size: 0.92, x: VW * 0.07, laneT: 0.52, speed: 62 }),
      new Leopard({ name: 'Leopard', size: 0.86, x: VW * 0.6, laneT: 0.58, speed: 58, climbCd: 3 }),
    ];
    this.all = [].concat(this.elephants, this.leopards, this.lions);

    this.profiles = {};
    for (const sp in BEHAVIOR) this.profiles[sp] = { speed: 1, rest: 1, action: 1, spacing: 1, climb: 0.5 };
    this.elephantCol = { body: '#8e8a86', far: '#6e6a67', ear: '#7f7a76', nail: '#ddd6c8' };
    this._c = [0, 0, 0];
  }

  /** Called after the scenery was rebuilt (resize): tree references are stale. */
  onLayout() { for (const l of this.leopards) l.resetToGround(); }

  /** Blend weather row × season row and ease toward it → behaviour changes are gradual. */
  _profiles(dt, env) {
    const b = env.season.blend, wx = env.weather.type;
    for (const sp in BEHAVIOR) {
      const B = BEHAVIOR[sp], w = B.weather[wx], d = B.season.dry, t = B.season.wet, p = this.profiles[sp];
      for (let i = 0; i < PROFILE_KEYS.length; i++) {
        const k = PROFILE_KEYS[i];
        p[k] = damp(p[k], w[k] * lerp(d[k], t[k], b), 1.6, dt);
      }
    }
  }

  update(dt, env) {
    this._profiles(dt, env);
    // elephants: dusty red-brown in the dry season, darker and glossy when rained on
    const c = this._c, b = env.season.blend, wet = env.weather.ground.wetness;
    c[0] = lerp(160, 128, b) * (1 - wet * 0.2); c[1] = lerp(141, 131, b) * (1 - wet * 0.2); c[2] = lerp(124, 136, b) * (1 - wet * 0.16);
    const E = this.elephantCol;
    E.body = rgbStr(c);
    E.far = 'rgb(' + ((c[0] * 0.78) | 0) + ',' + ((c[1] * 0.78) | 0) + ',' + ((c[2] * 0.79) | 0) + ')';
    E.ear = 'rgb(' + ((c[0] * 0.9) | 0) + ',' + ((c[1] * 0.88) | 0) + ',' + ((c[2] * 0.88) | 0) + ')';

    this.pride.update(dt, this.profiles.lion);
    this.herd.update(dt, this.profiles.elephant);
    for (let i = 0; i < this.all.length; i++) {
      const a = this.all[i];
      a.update(dt, env, this.profiles[a.species]);
    }
  }
}
