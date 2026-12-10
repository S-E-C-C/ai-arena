'use strict';
/* =============================================================================
 * animals.js — Animal base class + Herd + Lion / Elephant / Leopard.
 *
 * Each animal is a small state machine. Species decide WHAT to do in think();
 * the base class handles HOW: smooth acceleration, lane drift, seamless
 * left→right wrapping, gait / pose blending and threat reactions (lightning
 * startle, tornado flight). Weather and season enter through world.env, whose
 * numeric fields are already cross-faded by WeatherManager / SeasonManager, so
 * behaviour changes smoothly and positions are never reset.
 * ========================================================================== */

const MOODS = {
  walk: '', patrol: '👀', rest: '😴', huddle: '🥶', drink: '💧', toWater: '💧', trunkUp: '🎺',
  stalk: '🐾', sprint: '💨', approach: '🌳', climbUp: '🌳', perch: '😌', climbDown: '🌳',
  flee: '😱', startled: '⚡',
};

class Animal {
  constructor(world, cfg) {
    this.world = world;
    this.species = cfg.species;
    this.name = cfg.name || cfg.species;
    this.xFrac = cfg.xFrac; this.laneT = cfg.laneT;
    this.x = cfg.xFrac * world.width;
    this.y = lerp(world.groundTop, world.groundBottom, cfg.laneT);
    this.targetY = this.y;
    this.sizeMul = cfg.sizeMul || 1;
    this.baseSpeed = cfg.speed;                 // px/s at unit = 1, depth scale = 1
    this.strideRate = cfg.strideRate || 6;
    this.bodyW = cfg.bodyW; this.bodyH = cfg.bodyH;
    this.sens = cfg.sens;                       // environmental speed sensitivities
    this.facing = 1; this.vx = 0; this.fleeDir = 1;
    this.state = 'walk'; this.stateTime = 0; this.stateDur = 0;
    this.decisionTimer = rand(2, 5);
    this.pending = null; this.pendingDelay = 0;
    this.phase = rand(TAU); this.gait = 0; this.restPose = 0; this.crouch = 0;
    this.lift = 0; this.bounce = 0;
    this.herd = null; this.offset = null;
  }

  /* ------------------------------ geometry ------------------------------ */
  get unit() { return this.world.unit; }
  get scale() { return depthScale(this.world, this.y) * this.unit * this.sizeMul; }
  get halfWidth() { return this.bodyW * 0.5 * this.scale; }
  get height() { return this.bodyH * this.scale; }
  get sortY() { return this.y; }
  get mood() { return MOODS[this.state] || ''; }
  get isLeader() { return !this.herd || this.herd.leader === this; }
  screenX() { return this.x - this.world.camX * parallaxFactor(this.world, this.y); }
  resize(oldW, oldH) {
    const w = this.world;
    this.x = this.x / oldW * w.width;
    this.y = lerp(w.groundTop, w.groundBottom, this.laneT);
    this.targetY = this.y;
  }

  /* ---------------------------- state machine --------------------------- */
  setState(state, dur = 0) { this.state = state; this.stateTime = 0; this.stateDur = dur; this.onEnterState(state); }
  onEnterState() {}
  queueState(state, dur, delay) { this.pending = { state, dur }; this.pendingDelay = delay; }
  onStateEnd() { this.setState('walk', 0); }
  isClimbing() { return false; }
  think() {}

  /** Season/weather speed multiplier — all inputs are cross-faded, so no jumps. */
  envSpeedMul() {
    const e = this.world.env, k = this.sens;
    let m = lerp(k.dry, k.wet, e.seasonT);
    m *= 1 + e.rain * k.rain + e.snow * k.snow + e.lightning * k.storm;
    return Math.max(0.25, m);
  }
  desiredSpeed() {
    const base = this.baseSpeed * this.unit * depthScale(this.world, this.y) * this.envSpeedMul();
    switch (this.state) {
      case 'rest': case 'huddle': case 'drink': case 'trunkUp':
      case 'climbUp': case 'perch': case 'climbDown': return 0;
      case 'patrol': return base * 0.55;
      case 'stalk': return base * 0.3;
      case 'approach': return base * 0.8;
      case 'toWater': return base * 0.9;
      case 'sprint': return base * 1.9;
      case 'flee': return base * 2.1;
      case 'startled': return base * 2.0;
      default: return base * (this.herd ? this.herd.followFactor(this) : 1);
    }
  }

  update(dt) {
    this.stateTime += dt;
    if (this.pending) {
      this.pendingDelay -= dt;
      if (this.pendingDelay <= 0) { const p = this.pending; this.pending = null; this.setState(p.state, p.dur); }
    }
    this.senseThreats(dt);
    if (this.stateDur > 0 && this.stateTime >= this.stateDur) this.onStateEnd();
    this.think(dt);
    this.integrate(dt);
    this.animate(dt);
  }

  /** Tornado: run away from the funnel; cornered at the left edge → dash past it. */
  senseThreats() {
    const tor = this.world.tornado, u = this.unit;
    if (tor && tor.active && tor.scaleT > 0.3 && !this.isClimbing()) {
      const dx = tor.x - this.x;
      const near = Math.abs(dx) < 240 * u && Math.abs(tor.baseY - this.y) < 150 * u;
      if (near) {
        if (this.state !== 'flee') { this.pending = null; this.setState('flee', 0); }
        this.fleeDir = dx > 0 ? -1 : 1;
        if (this.fleeDir < 0 && this.x < 40 * u) this.fleeDir = 1;
        this.stateTime = 0;
        return;
      }
    }
    if (this.state === 'flee' && this.stateTime > 1.5) { this.setState('walk'); this.fleeDir = 1; }
  }
  /** Called by the weather system when lightning strikes the ground at x. */
  startle(x) {
    if (Math.abs(x - this.x) > 280 * this.unit) return;
    if (this.state === 'flee' || this.isClimbing()) return;
    this.pending = null;
    this.onStartle();
  }
  onStartle() { this.setState('startled', rand(1.0, 1.7)); this.bounce = 1; }

  /* ------------------------------ movement ------------------------------ */
  integrate(dt) {
    const w = this.world, u = this.unit;
    if (this.isClimbing()) { this.vx = 0; return; }
    const dir = this.state === 'flee' ? this.fleeDir : 1;
    const accel = (this.baseSpeed * 3 + 60) * u;
    this.vx = approach(this.vx, this.desiredSpeed() * dir, accel * dt);
    this.x += this.vx * dt;
    if (Math.abs(this.vx) > 2 * u) this.facing = this.vx > 0 ? 1 : -1;
    const ty = clamp(this.targetY, w.groundTop, w.groundBottom);
    this.y = approach(this.y, ty, 14 * u * dt);
    // seamless loop: leave on the right, re-enter from the left
    const m = this.halfWidth + 70 * u;
    if (this.x > w.width + m) this.x -= w.width + 2 * m;
    else if (this.x < -m - 80 * u) this.x += w.width + 2 * m;
  }
  animate(dt) {
    const u = this.unit;
    const speedN = Math.abs(this.vx) / Math.max(1, this.baseSpeed * u * depthScale(this.world, this.y));
    this.gait = approach(this.gait, Math.min(1, speedN), 4 * dt);
    this.phase += dt * this.strideRate * (0.35 + speedN);
    const resting = (this.state === 'rest' || this.state === 'huddle' || this.state === 'perch') ? 1 : 0;
    this.restPose = approach(this.restPose, resting, 1.5 * dt);
    this.crouch = approach(this.crouch, this.state === 'stalk' ? 1 : 0, 2 * dt);
    if (this.bounce > 0) this.bounce = Math.max(0, this.bounce - 2.2 * dt);
  }

  /* ------------------------------- drawing ------------------------------ */
  drawShadow(ctx, groundOffset) {
    const s = this.scale, u = this.unit;
    const fade = 1 - clamp(this.lift / (80 * u), 0, 0.75);
    ctx.fillStyle = `rgba(30,20,5,${0.26 * this.world.palette.brightness * fade})`;
    ctx.beginPath(); ctx.ellipse(0, groundOffset, this.bodyW * 0.55 * s, this.bodyH * 0.12 * s, 0, 0, TAU); ctx.fill();
  }
  draw(ctx) {
    const s = this.scale, x = this.screenX();
    const hop = Math.sin(this.bounce * Math.PI) * 10 * s;
    ctx.save();
    ctx.translate(x, this.y - this.lift - hop);
    this.drawShadow(ctx, this.lift + hop);
    ctx.scale(s * this.facing, s);
    this.render(ctx);
    ctx.restore();
  }
  drawMood(ctx) {
    const m = this.mood; if (!m) return;
    const u = this.unit, s = this.scale;
    const fs = clamp(12 * u, 10, 22);
    const x = this.screenX(), y = this.y - this.lift - this.bodyH * s - fs * 0.9;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.beginPath(); ctx.arc(x, y, fs * 0.8, 0, TAU); ctx.fill();
    ctx.font = `${fs}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#333';
    ctx.fillText(m, x, y + fs * 0.06);
  }
  /**
   * Two-segment limb. swing ∈ [-1,1] moves the foot fore/aft, lift raises it
   * during the forward swing, rest ∈ [0,1] folds it into a lying pose.
   */
  leg(ctx, hx, hy, len, swing, lift, width, color, rest, dir) {
    let fx = hx + swing * len * 0.42, fy = hy + len - lift * len * 0.18;
    let kx = hx + swing * len * 0.2 + dir * len * 0.1 * (1 - Math.abs(swing)), ky = hy + len * 0.5 - lift * len * 0.1;
    if (rest > 0.001) {
      const rfx = hx + (dir > 0 ? len * 0.95 : len * 0.35), rfy = hy + len * 0.32;
      const rkx = hx + (dir > 0 ? len * 0.45 : len * 0.1), rky = hy + len * 0.3;
      fx = lerp(fx, rfx, rest); fy = lerp(fy, rfy, rest); kx = lerp(kx, rkx, rest); ky = lerp(ky, rky, rest);
    }
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
  }
  render() {}
}

/* ----------------------------------------------------------------------------
 * Herd — leader decides, followers copy with a delay and keep formation.
 * Formation spread shrinks in the dry season (animals bunch around scarce
 * resources) and in snow / heavy rain (huddling), grows in the wet season.
 * ------------------------------------------------------------------------- */
class Herd {
  constructor(members, offsets, spreadDry, spreadWet) {
    this.members = members; this.leader = members[0];
    this.spreadDry = spreadDry; this.spreadWet = spreadWet;
    members.forEach((m, i) => { m.herd = this; m.offset = offsets[i]; });
  }
  get world() { return this.leader.world; }
  get spread() {
    const e = this.world.env;
    let s = lerp(this.spreadDry, this.spreadWet, e.seasonT);
    s *= 1 - 0.4 * Math.max(e.snow, e.rain * 0.6);
    if (this.leader.state === 'huddle') s *= 0.6;
    return s;
  }
  /** Leader switches now; followers copy `followerState` (defaults to the same state) after a short delay. */
  command(state, dur, followerState = state) {
    this.leader.setState(state, dur);
    for (const m of this.members) if (m !== this.leader) m.queueState(followerState, dur, rand(0.3, 1.4));
  }
  /** Speed factor for a follower: speed up when behind its slot, slow when ahead. Handles the wrap seam. */
  followFactor(m) {
    const w = this.world, u = w.unit;
    const span = w.width + 2 * (m.halfWidth + 70 * u);
    let gap = (this.leader.x + m.offset.dx * u * this.spread) - m.x;
    if (gap > span / 2) gap -= span; else if (gap < -span / 2) gap += span;
    return clamp(1 + gap / (90 * u), 0.35, 1.7);
  }
  update() {
    const u = this.world.unit, sp = this.spread;
    for (const m of this.members) if (m !== this.leader) m.targetY = this.leader.targetY + m.offset.dy * u * sp;
  }
}

/* ----------------------------------------------------------------------------
 * Lion — pride animal: slow walk, slow patrols, long rests in the heat
 * ------------------------------------------------------------------------- */
class Lion extends Animal {
  constructor(world, cfg) {
    super(world, Object.assign({
      species: 'lion', speed: 30, strideRate: 6.5, bodyW: 92, bodyH: 48,
      sens: { dry: 0.85, wet: 1.15, rain: -0.25, snow: -0.5, storm: -0.1 },
    }, cfg));
    this.male = !!cfg.male;
    this.colors = { body: '#C9A15A', dark: '#A67B3B', mane: '#7A4A1E', belly: '#E6CF95', nose: '#3a2a1a' };
  }
  think(dt) {
    if (!this.isLeader || this.state !== 'walk' && this.state !== 'patrol') return;
    this.decisionTimer -= dt;
    if (this.decisionTimer > 0) return;
    this.decisionTimer = rand(4, 9);
    const e = this.world.env;
    // Dry-season heat and storms push the pride to lie down; the wet season keeps it on the move.
    const restChance = lerp(0.42, 0.2, e.seasonT) + e.rain * 0.2 + e.snow * 0.45;
    const r = Math.random();
    if (r < restChance) {
      const huddle = e.snow > 0.5 || e.rain > 0.7;
      this.herd.command(huddle ? 'huddle' : 'rest', rand(4, 9) * (1 + e.snow * 0.8));
    } else if (r < restChance + 0.3) this.herd.command('patrol', rand(4, 8));
    else this.herd.command('walk', rand(5, 10));
  }
  render(ctx) {
    const C = this.colors, rp = this.restPose, cr = this.crouch, g = this.gait, t = this.world.time;
    const drop = rp * 14, bodyY = -27 + drop, legLen = 24;
    const sw = (o) => Math.sin(this.phase + o) * g, lf = (o) => Math.max(0, Math.cos(this.phase + o)) * g;
    this.leg(ctx, -20, bodyY + 6, legLen, sw(0), lf(0), 6.5, C.dark, rp, -1);
    this.leg(ctx, 18, bodyY + 6, legLen, sw(Math.PI), lf(Math.PI), 6.5, C.dark, rp, 1);
    // tail
    const tw = Math.sin(t * 3 + this.phase) * 6;
    ctx.strokeStyle = C.body; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-32, bodyY - 2);
    ctx.quadraticCurveTo(-48, bodyY + 4 + tw, -53 - rp * 4, bodyY + 15 + tw * 0.5 + rp * 6); ctx.stroke();
    ctx.fillStyle = C.mane; ctx.beginPath(); ctx.arc(-53 - rp * 4, bodyY + 15 + tw * 0.5 + rp * 6, 3.6, 0, TAU); ctx.fill();
    // body + belly
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.ellipse(0, bodyY, 34, 15 - rp * 2, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = C.belly; ctx.beginPath(); ctx.ellipse(2, bodyY + 6, 24, 6, 0, 0, TAU); ctx.fill();
    this.leg(ctx, -16, bodyY + 8, legLen, sw(Math.PI * 0.9), lf(Math.PI * 0.9), 7, C.body, rp, -1);
    this.leg(ctx, 22, bodyY + 8, legLen, sw(Math.PI * 1.9), lf(Math.PI * 1.9), 7, C.body, rp, 1);
    // head (+ mane for males)
    const hx = 36, hy = bodyY - 10 + cr * 5 + rp * 3;
    if (this.male) {
      ctx.fillStyle = C.mane; ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU + Math.sin(t * 2 + i) * 0.05, px = hx - 4 + Math.cos(a) * 14, py = hy + 1 + Math.sin(a) * 14;
        ctx.moveTo(px + 6.5, py); ctx.arc(px, py, 6.5, 0, TAU);
      }
      ctx.moveTo(hx + 11, hy + 1); ctx.arc(hx - 4, hy + 1, 15, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.arc(hx, hy, 10.5, 0, TAU); ctx.fill();
    ctx.fillStyle = C.dark; ctx.beginPath();
    ctx.moveTo(hx - 2, hy - 9); ctx.arc(hx - 6, hy - 9, 3.6, 0, TAU);
    ctx.moveTo(hx + 8, hy - 10); ctx.arc(hx + 4, hy - 10, 3.4, 0, TAU); ctx.fill();
    ctx.fillStyle = C.belly; ctx.beginPath(); ctx.ellipse(hx + 7, hy + 3, 6, 4.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = C.nose; ctx.beginPath(); ctx.ellipse(hx + 11.5, hy + 1.5, 2.2, 1.6, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx + 4, hy - 2, 1.4, 0, TAU); ctx.fill();
  }
}

/* ----------------------------------------------------------------------------
 * Elephant — herd animal: slow, drinks at the water hole, raises its trunk
 * ------------------------------------------------------------------------- */
class Elephant extends Animal {
  constructor(world, cfg) {
    super(world, Object.assign({
      species: 'elephant', speed: 24, strideRate: 4.2, bodyW: 150, bodyH: 84,
      sens: { dry: 0.9, wet: 1.1, rain: 0.12, snow: -0.45, storm: -0.05 },
    }, cfg));
    this.calf = !!cfg.calf;
    this.thirst = rand(0.3, 0.8);
    this.trunkPose = 0; this.sprayTimer = 0;
    this.colors = { body: '#8E8A85', dark: '#6E6A66', light: '#A9A5A0', tusk: '#F3ECDD', eye: '#2a2622' };
  }
  think(dt) {
    const e = this.world.env, u = this.unit;
    if (this.state === 'flee' || this.state === 'startled') return;
    if (this.state === 'drink') {
      // squirt water from the trunk tip every now and then
      this.sprayTimer -= dt;
      if (this.sprayTimer <= 0 && this.world.particles) {
        this.sprayTimer = rand(1.1, 2.2);
        const s = this.scale;
        this.world.particles.emitSpray(this.screenX() + this.facing * 84 * s, this.y - 6 * s, 10, this.facing);
      }
      return;
    }
    if (this.state === 'toWater') {
      // follower: walk up to the pool edge for its own lane (the pool is an ellipse,
      // so the bank's x depends on depth), then drink for whatever time is left
      const wh = this.world.waterHole;
      const dy = (this.y - wh.y) / Math.max(1, wh.ry);
      const edgeX = wh.x - wh.rx * Math.sqrt(Math.max(0, 1 - dy * dy));
      if (this.x >= edgeX - this.halfWidth - 6 * u) {
        this.vx = 0;
        this.setState('drink', Math.max(1.5, this.stateDur - this.stateTime));
      }
      return;
    }
    if (!this.isLeader) {
      // followers occasionally raise their trunk on their own
      this.decisionTimer -= dt;
      if (this.decisionTimer <= 0 && this.state === 'walk') {
        this.decisionTimer = rand(6, 14);
        if (Math.random() < lerp(0.2, 0.45, e.seasonT)) this.setState('trunkUp', rand(1.6, 2.4));
      }
      return;
    }
    // Thirst builds faster in the dry heat and is quenched by rain.
    this.thirst += dt * lerp(0.09, 0.04, e.seasonT) * (1 - e.rain * 0.6);
    if (this.state === 'walk') {
      const wh = this.world.waterHole;
      const reach = wh.left - this.halfWidth - 4 * u;
      if (this.thirst >= 0.7 && Math.abs(this.x - reach) < 14 * u && Math.abs(this.y - wh.y) < 70 * u) {
        this.thirst = 0;
        this.herd.command('drink', rand(5, 8) * lerp(1.3, 0.9, e.seasonT), 'toWater');
        return;
      }
      this.decisionTimer -= dt;
      if (this.decisionTimer <= 0) {
        this.decisionTimer = rand(5, 10);
        const r = Math.random();
        if (r < lerp(0.18, 0.4, e.seasonT)) this.setState('trunkUp', rand(1.8, 2.6));
        else if (r < 0.52 + e.snow * 0.3) this.herd.command(e.snow > 0.5 ? 'huddle' : 'rest', rand(3.5, 6.5));
        else this.herd.command('walk', rand(6, 12));
      }
    }
  }
  onStartle() { this.setState('startled', rand(1.2, 1.8)); this.bounce = 0.6; }
  animate(dt) {
    super.animate(dt);
    const target = this.state === 'drink' ? -1 : (this.state === 'trunkUp' || this.state === 'startled') ? 1 : 0;
    this.trunkPose = approach(this.trunkPose, target, 2.2 * dt);
  }
  render(ctx) {
    const C = this.colors, g = this.gait, t = this.world.time, rp = this.restPose;
    const sw = (o) => Math.sin(this.phase + o) * g * 0.55, lf = (o) => Math.max(0, Math.cos(this.phase + o)) * g * 0.5;
    const bodyY = -50, legLen = 36;
    this.leg(ctx, -28, bodyY + 12, legLen, sw(0), lf(0), 13, C.dark, 0, -1);
    this.leg(ctx, 26, bodyY + 12, legLen, sw(Math.PI), lf(Math.PI), 13, C.dark, 0, 1);
    // tail
    ctx.strokeStyle = C.dark; ctx.lineWidth = 3; ctx.lineCap = 'round';
    const tsw = Math.sin(t * 2 + this.phase) * 4;
    ctx.beginPath(); ctx.moveTo(-48, bodyY - 8); ctx.quadraticCurveTo(-60, bodyY + 10, -57 + tsw, bodyY + 30); ctx.stroke();
    ctx.fillStyle = '#4a4542'; ctx.beginPath(); ctx.ellipse(-57 + tsw, bodyY + 32, 2.5, 4, 0, 0, TAU); ctx.fill();
    // body
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.ellipse(0, bodyY, 52, 31, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.45; ctx.fillStyle = C.light; ctx.beginPath(); ctx.ellipse(-6, bodyY - 15, 30, 9, 0, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    this.leg(ctx, -22, bodyY + 16, legLen, sw(Math.PI * 0.95), lf(Math.PI * 0.95), 14, C.body, 0, -1);
    this.leg(ctx, 32, bodyY + 16, legLen, sw(Math.PI * 1.95), lf(Math.PI * 1.95), 14, C.body, 0, 1);
    // head
    const hx = 50, hy = bodyY - 12;
    const flap = Math.sin(t * 1.7 + this.phase) * 0.12 + Math.max(0, this.trunkPose) * 0.25 + rp * 0.1;
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.arc(hx, hy, 21, 0, TAU); ctx.fill();
    // trunk: blends between drinking (down), relaxed and raised
    const tp = this.trunkPose, sway = Math.sin(t * 2.3 + this.phase) * 3 * g;
    const sx = hx + 13, sy = hy + 9;
    let c1x, c1y, ex, ey;
    if (tp < 0) { const k = -tp; c1x = lerp(hx + 28, hx + 34, k); c1y = lerp(hy + 34, hy + 48, k); ex = lerp(hx + 26, hx + 42, k) + sway; ey = lerp(bodyY + 40, 1, k); }
    else { c1x = lerp(hx + 28, hx + 44, tp); c1y = lerp(hy + 34, hy - 6, tp); ex = lerp(hx + 26, hx + 34, tp) + sway * (1 - tp); ey = lerp(bodyY + 40, hy - 42, tp); }
    ctx.strokeStyle = C.body; ctx.lineCap = 'round'; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(c1x, c1y, ex, ey); ctx.stroke();
    ctx.lineWidth = 6.5;
    const mx = (sx + 2 * c1x + ex) / 4, my = (sy + 2 * c1y + ey) / 4;
    ctx.beginPath(); ctx.moveTo(mx, my); ctx.quadraticCurveTo((c1x + ex) / 2, (c1y + ey) / 2, ex, ey); ctx.stroke();
    // tusks (adults only)
    if (!this.calf) {
      ctx.strokeStyle = C.tusk; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(hx + 13, hy + 13); ctx.quadraticCurveTo(hx + 26, hy + 22, hx + 32, hy + 17); ctx.stroke();
    }
    // ear (covers the back of the head) and eye
    ctx.fillStyle = C.dark; ctx.beginPath(); ctx.ellipse(hx - 11, hy + 3, 15, 20, -0.25 - flap, 0, TAU); ctx.fill();
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.ellipse(hx - 10, hy + 3, 12, 16, -0.25 - flap, 0, TAU); ctx.fill();
    ctx.fillStyle = C.eye; ctx.beginPath(); ctx.arc(hx + 7, hy - 4, 2.3, 0, TAU); ctx.fill();
  }
}

/* ----------------------------------------------------------------------------
 * Leopard — solitary, fast, secretive; climbs acacias to rest in the shade
 * ------------------------------------------------------------------------- */
class Leopard extends Animal {
  constructor(world, cfg) {
    super(world, Object.assign({
      species: 'leopard', speed: 70, strideRate: 9, bodyW: 84, bodyH: 34,
      sens: { dry: 0.95, wet: 1.15, rain: -0.15, snow: -0.45, storm: -0.1 },
    }, cfg));
    this.tree = null; this.climbBlend = 0;
    this.colors = { body: '#D7A646', dark: '#B5862F', belly: '#F1E2B8', spot: '#3A2A18' };
    this.spots = [];
    for (let i = 0; i < 20; i++) {
      const a = rand(TAU), r = Math.sqrt(Math.random());
      this.spots.push({ x: Math.cos(a) * r * 27, y: Math.sin(a) * r * 7.5, r: rand(1.6, 2.6) });
    }
  }
  isClimbing() { return this.state === 'climbUp' || this.state === 'perch' || this.state === 'climbDown'; }
  get sortY() { return this.tree ? this.tree.y + 1 : this.y; }
  onEnterState(state) {
    // a threat interrupts the walk to a tree (never fired while already up the trunk)
    if ((state === 'flee' || state === 'startled') && this.tree) {
      this.tree = null; this.lift = 0;
      this.targetY = lerp(this.world.groundTop, this.world.groundBottom, this.laneT);
    }
  }
  findTreeAhead() {
    const u = this.unit;
    for (const tree of this.world.trees) {
      const d = tree.x - this.x;
      if (d > 50 * u && d < 260 * u && Math.abs(tree.y - this.y) < 70 * u) return tree;
    }
    return null;
  }
  trunkX(lift) { const tr = this.tree; return tr.x + tr.lean * (lift / (tr.h * 0.52)) - 4 * this.scale; }
  onStateEnd() {
    const e = this.world.env;
    switch (this.state) {
      case 'climbUp':
        this.lift = this.tree.perchHeight;
        // longer siestas in the dry heat; shelter from rain in the canopy
        this.setState('perch', rand(3, 7) * (1 + e.rain * 0.6 + (1 - e.seasonT) * 0.4));
        break;
      case 'perch': this.setState('climbDown', 1.3); break;
      case 'climbDown':
        this.lift = 0; this.tree = null; this.x += 6 * this.unit;
        this.targetY = lerp(this.world.groundTop, this.world.groundBottom, this.laneT);
        this.setState('walk', 0); this.decisionTimer = rand(3, 6);
        break;
      default: super.onStateEnd();
    }
  }
  think(dt) {
    const e = this.world.env, u = this.unit;
    switch (this.state) {
      case 'flee': case 'startled': return;
      case 'approach': {
        const tx = this.trunkX(0);
        this.targetY = this.tree.y + 1;
        if (this.x >= tx - 3 * u) { this.x = tx; this.vx = 0; this.y = this.tree.y + 1; this.setState('climbUp', 1.5); }
        return;
      }
      case 'climbUp':
        this.lift = easeInOut(this.stateTime / this.stateDur) * this.tree.perchHeight;
        this.climbBlend = approach(this.climbBlend, 1, 3 * dt); this.x = this.trunkX(this.lift);
        return;
      case 'perch':
        this.climbBlend = approach(this.climbBlend, 0, 3 * dt);
        this.x = approach(this.x, this.tree.x + this.tree.perchDx, 30 * u * dt);
        return;
      case 'climbDown':
        this.lift = easeInOut(1 - this.stateTime / this.stateDur) * this.tree.perchHeight;
        this.climbBlend = approach(this.climbBlend, 1, 3 * dt); this.x = this.trunkX(this.lift);
        return;
    }
    if (this.state !== 'walk') return;
    this.decisionTimer -= dt;
    if (this.decisionTimer > 0) return;
    this.decisionTimer = rand(2.5, 6);
    const tree = this.findTreeAhead();
    // shade-seeking in the dry season, shelter-seeking in rain
    const climbChance = lerp(0.6, 0.4, e.seasonT) + e.rain * 0.3;
    if (tree && Math.random() < climbChance) { this.tree = tree; this.setState('approach', 0); return; }
    const r = Math.random();
    const sprintChance = lerp(0.2, 0.42, e.seasonT) * (1 - e.snow);
    const stalkChance = 0.3 + e.snow * 0.3;
    if (r < sprintChance) this.setState('sprint', rand(1.2, 2.5));
    else if (r < sprintChance + stalkChance) this.setState('stalk', rand(2, 4));
  }
  onStartle() { this.setState('startled', rand(0.9, 1.5)); this.bounce = 1; }
  animate(dt) {
    super.animate(dt);
    if (this.state === 'climbUp' || this.state === 'climbDown') { this.gait = approach(this.gait, 1, 4 * dt); this.phase += 6 * dt; }
    if (!this.isClimbing()) this.climbBlend = approach(this.climbBlend, 0, 3 * dt);
  }
  draw(ctx) {
    if (this.climbBlend < 0.01) return super.draw(ctx);
    const s = this.scale, x = this.screenX();
    ctx.save(); ctx.translate(x, this.y); this.drawShadow(ctx, 0); ctx.restore();
    ctx.save();
    ctx.translate(x, this.y - this.lift);
    ctx.rotate(-1.35 * this.climbBlend * this.facing);
    ctx.scale(s * this.facing, s);
    this.render(ctx);
    ctx.restore();
  }
  render(ctx) {
    const C = this.colors, g = this.gait, cr = this.crouch, rp = this.restPose, t = this.world.time;
    const drop = cr * 6 + rp * 9, bodyY = -21 + drop, legLen = 17;
    const sw = (o) => Math.sin(this.phase + o) * g, lf = (o) => Math.max(0, Math.cos(this.phase + o)) * g;
    this.leg(ctx, -20, bodyY + 5, legLen, sw(0), lf(0), 4.2, C.dark, rp, -1);
    this.leg(ctx, 18, bodyY + 5, legLen, sw(Math.PI), lf(Math.PI), 4.2, C.dark, rp, 1);
    // tail: curls up when active, hangs when perched
    const w = Math.sin(t * 4 + this.phase) * 3;
    const tx = lerp(-50, -38, rp), ty = lerp(bodyY - 24 + w * 0.5, bodyY + 22, rp);
    ctx.strokeStyle = C.body; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-30, bodyY - 2);
    ctx.bezierCurveTo(-44, bodyY + 2 + w, lerp(-52, -44, rp), lerp(bodyY - 14, bodyY + 10, rp) + w, tx, ty); ctx.stroke();
    ctx.fillStyle = '#f4ecd8'; ctx.beginPath(); ctx.arc(tx, ty, 2.3, 0, TAU); ctx.fill();
    // body, belly, rosettes
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.ellipse(0, bodyY, 32, 10.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = C.belly; ctx.beginPath(); ctx.ellipse(2, bodyY + 4.5, 22, 4, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = C.spot; ctx.lineWidth = 1.1; ctx.beginPath();
    for (const sp of this.spots) { ctx.moveTo(sp.x + sp.r, bodyY + sp.y); ctx.arc(sp.x, bodyY + sp.y, sp.r, 0, TAU); }
    ctx.stroke();
    this.leg(ctx, -16, bodyY + 7, legLen, sw(Math.PI * 0.9), lf(Math.PI * 0.9), 4.6, C.body, rp, -1);
    this.leg(ctx, 22, bodyY + 7, legLen, sw(Math.PI * 1.9), lf(Math.PI * 1.9), 4.6, C.body, rp, 1);
    // neck + head
    const hx = 33, hy = bodyY - 7 + cr * 5 + rp * 4;
    ctx.strokeStyle = C.body; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(24, bodyY - 3); ctx.lineTo(hx - 2, hy + 1); ctx.stroke();
    ctx.fillStyle = C.body; ctx.beginPath(); ctx.arc(hx, hy, 7.5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(hx - 1.4, hy - 7); ctx.arc(hx - 4, hy - 7, 2.6, 0, TAU);
    ctx.moveTo(hx + 5.6, hy - 7.5); ctx.arc(hx + 3, hy - 7.5, 2.6, 0, TAU); ctx.fill();
    ctx.fillStyle = C.belly; ctx.beginPath(); ctx.ellipse(hx + 5, hy + 2, 4.2, 3.2, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = C.spot; ctx.beginPath();
    ctx.ellipse(hx + 8.5, hy + 1, 1.6, 1.2, 0, 0, TAU);
    ctx.moveTo(hx + 4.1, hy - 1.5); ctx.arc(hx + 3, hy - 1.5, 1.1, 0, TAU);
    ctx.moveTo(hx - 3.2, hy - 3); ctx.arc(hx - 4, hy - 3, 0.8, 0, TAU);
    ctx.moveTo(hx - 0.2, hy + 4); ctx.arc(hx - 1, hy + 4, 0.8, 0, TAU);
    ctx.fill();
  }
}

/* ----------------------------------------------------------------------------
 * Factory — builds the default population: 3 lions, 3 elephants, 2 leopards
 * ------------------------------------------------------------------------- */
function createWildlife(world) {
  const lions = [
    new Lion(world, { name: 'Lion ♂', male: true, xFrac: 0.72, laneT: 0.72 }),
    new Lion(world, { name: 'Lioness A', xFrac: 0.66, laneT: 0.78 }),
    new Lion(world, { name: 'Lioness B', xFrac: 0.6, laneT: 0.66 }),
  ];
  new Herd(lions, [{ dx: 0, dy: 0 }, { dx: -60, dy: 14 }, { dx: -118, dy: -12 }], 0.6, 1.0);
  const elephants = [
    new Elephant(world, { name: 'Elephant matriarch', xFrac: 0.3, laneT: 0.42 }),
    new Elephant(world, { name: 'Elephant', xFrac: 0.16, laneT: 0.36, sizeMul: 0.92 }),
    new Elephant(world, { name: 'Elephant calf', xFrac: 0.22, laneT: 0.48, sizeMul: 0.55, calf: true }),
  ];
  new Herd(elephants, [{ dx: 0, dy: 0 }, { dx: -130, dy: -22 }, { dx: -78, dy: 22 }], 0.65, 1.0);
  const leopards = [
    new Leopard(world, { name: 'Leopard (back)', xFrac: 0.05, laneT: 0.12 }),
    new Leopard(world, { name: 'Leopard (front)', xFrac: 0.5, laneT: 0.92 }),
  ];
  return { animals: [...elephants, ...lions, ...leopards], herds: [lions[0].herd, elephants[0].herd] };
}
