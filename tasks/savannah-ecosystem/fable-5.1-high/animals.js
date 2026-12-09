'use strict';
/* ------------------------------------------------------------------
 * animals.js — Animal base class, Herd behaviour, Lion / Elephant / Leopard.
 *
 * Every animal walks left → right along a depth "lane" (0 = far, 1 = near)
 * and wraps seamlessly to the left edge once it has fully left the right
 * edge.  Behaviour is a small state machine per species, modulated by the
 * blended weather + season modifiers in env.mods:
 *
 *   speed    overall activity multiplier
 *   rest     likelihood / length of resting
 *   huddle   0..1 → herds tighten up (storm, snow, dry season)
 *   drink    elephant water-hole visits
 *   climb    leopard tree climbing
 *   skittish 0..1 → startled by lightning, no resting
 *   play     elephant trunk raising / spraying
 *
 * All drawing happens in a local unit space (translate to the animal's
 * ground point, scale by u × laneScale), so the same path code works at
 * every screen size.
 * ------------------------------------------------------------------ */

const MOODS = {
  walk: '🐾', patrol: '👀', rest: '😴', drink: '💧', raise: '🎺', stalk: '🐾', trot: '💨', sprint: '⚡',
  pause: '👀', climbUp: '🧗', perch: '🌳', climbDown: '🧗', flee: '🌪️', startled: '😱', hot: '🥵', cold: '🥶'
};

class Animal {
  constructor(kind, lane, x) {
    this.kind = kind;
    this.lane = lane;          // nominal lane
    this.laneNow = lane;       // smoothed lane actually used
    this.x = x;
    this.y = 0;
    this.u = 40; this.k = 1;   // unit size & depth scale
    this.sizeMul = 1;
    this.speed = 0;            // px/s
    this.targetSpeed = 0;      // px/s
    this.phase = Util.rand(0, TAU); // gait phase (radians, advances with distance travelled)
    this.strideRate = 1.6;
    this.time = Util.rand(0, 100);
    this.state = 'walk'; this.stateTime = 0; this.dur = Util.rand(4, 8);
    this.mood = '🐾';
    this.flee = 0; this.startle = 0;
    this.herd = null; this.isLeader = true; this.followOffset = 0; this.laneOffset = 0;
    this.bodyLen = 2.4;        // units, used for lightning safety & wrapping
    this.fleeSpeedU = 3.0;     // units/s when fleeing
    this.maxFollowU = 3.0;
    this.sortY = 0;
    this.drawX = x; this.drawY = 0;
    this.ux = 0; this.uy = 0;  // scratch
    this.passedWaterhole = false;
    this.lastTree = null;
  }

  get halfWidth() { return this.bodyLen * 0.5 * this.u * this.k; }
  get maxSpeed() { return this.fleeSpeedU * this.u * this.k; }
  get stationary() { return Animal.STATIONARY.has(this.state); }
  get uk() { return this.u * this.k; }

  setState(s, dur) { this.state = s; this.stateTime = 0; this.dur = dur !== undefined ? dur : Util.rand(4, 8); }

  wake() { if (this.stationary) this.setState('walk', Util.rand(5, 9)); }

  update(dt, env) {
    this.u = env.u;
    this.time += dt;
    const mods = env.mods;

    // lane: followers trail the leader's lane with an offset that shrinks when huddling
    let laneTarget = this.lane;
    if (this.herd && !this.isLeader) laneTarget = this.herd.leader.lane + this.laneOffset * (1 - mods.huddle * 0.55);
    laneTarget = Util.clamp(laneTarget, 0.02, 0.98);
    this.laneNow = Util.damp(this.laneNow, laneTarget, 0.8, dt);
    this.k = env.laneScale(this.laneNow) * this.sizeMul;
    this.y = env.laneY(this.laneNow);

    // tornado proximity → flee factor 0..1
    this.flee = 0;
    const T = env.tornado;
    if (T && T.scale > 0.15) {
      const R = env.u * 5.5;
      const d = Math.abs(T.x - this.x);
      if (d < R && Math.abs(T.y - this.y) < env.H * 0.35) this.flee = (1 - d / R) * T.scale;
    }
    // lightning → startle (skittish weather only)
    if (env.lightningStrike && mods.skittish > 0.2) this.startle = 1;
    if (this.startle > 0) this.startle = Math.max(0, this.startle - dt / 1.6);

    this.stateTime += dt;
    if (this.herd && !this.isLeader) this.follow(dt, env);
    else this.think(dt, env);

    // overrides: danger beats everything
    const uk = this.uk;
    if (this.flee > 0.05) {
      if (this.stationary) this.wake();
      this.targetSpeed = Math.max(this.targetSpeed, this.fleeSpeedU * uk * (0.55 + 0.45 * this.flee));
      this.mood = MOODS.flee;
    } else if (this.startle > 0.25) {
      if (this.stationary) this.wake();
      this.targetSpeed = Math.max(this.targetSpeed, this.fleeSpeedU * uk * 0.7 * this.startle);
      this.mood = MOODS.startled;
    }

    this.speed = Util.damp(this.speed, this.targetSpeed, 3.2, dt);
    if (this.canMove()) this.x += this.speed * dt;
    this.phase += (this.speed / uk) * dt * this.strideRate;

    // seamless wrap: once fully past the right edge, re-enter from the left
    const m = this.halfWidth + env.u * 1.5;
    if (this.x - m > env.W) {
      this.x -= env.W + 2 * m;
      this.onWrap();
    }
    this.drawX = this.x; this.drawY = this.y; this.sortY = this.y;
  }

  canMove() { return true; }
  onWrap() { this.passedWaterhole = false; this.lastTree = null; }
  think(dt, env) { }

  /** Follower logic: keep a spacing behind the leader (shrinks when huddling), copy stationary states on arrival. */
  follow(dt, env) {
    const lead = this.herd.leader;
    const lx = this.herd.leaderXFor(this, env);
    const spacing = this.followOffset * (1 - env.mods.huddle * 0.45) * this.u * lead.k;
    const desired = lx - spacing;
    const err = desired - this.x;
    let target = lead.speed + err * 1.3;
    target = Util.clamp(target, 0, this.maxFollowU * this.uk);
    if (lead.stationary) {
      if (Math.abs(err) < 0.7 * this.uk) {
        target = 0;
        if (this.state !== lead.state) this.setState(lead.state, lead.dur);
      }
    } else if (this.stationary) {
      this.setState('walk', 6);
    }
    this.targetSpeed = target;
    this.mood = MOODS[this.state] || '🐾';
    this.followExtra(dt, env);
  }
  followExtra(dt, env) { }

  /* ------------------------------- drawing ------------------------------- */

  draw(ctx, env) {
    ctx.save();
    ctx.translate(this.drawX, this.drawY);
    ctx.scale(this.uk, this.uk);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    this.drawShadow(ctx);
    this.drawBody(ctx, env);
    ctx.restore();
  }

  drawShadow(ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath(); ctx.ellipse(0.05, 0.03, this.bodyLen * 0.42, 0.13, 0, 0, TAU); ctx.fill();
  }

  drawBody(ctx, env) { }

  /** Two-segment leg: hip → knee → foot, with the knee bending in the swing direction. */
  leg(ctx, hx, hy, len, ang, width, color, bend) {
    const kx = hx + Math.sin(ang) * len * 0.5 + bend * Math.max(0, Math.sin(ang)) * 0.15;
    const ky = hy + Math.cos(ang) * len * 0.5;
    const fx = hx + Math.sin(ang) * len;
    const fy = hy + Math.cos(ang * 0.6) * len;
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
  }

  drawMood(ctx, env) {
    if (!env.showMoods) return;
    const size = Util.clamp(this.uk * 0.5, 9, 22);
    const x = this.drawX + this.uk * this.moodOffsetX;
    const y = this.drawY - this.uk * this.moodOffsetY - size * 0.6 - Math.sin(this.time * 3) * size * 0.08;
    ctx.save();
    ctx.font = size + 'px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    const r = size * 0.72;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    ctx.fillStyle = '#000';
    ctx.fillText(this.mood, x, y + size * 0.05);
    ctx.restore();
  }
}
Animal.STATIONARY = new Set(['rest', 'drink', 'raise', 'pause', 'perch', 'climbUp', 'climbDown']);
Animal.prototype.moodOffsetX = 0.9;
Animal.prototype.moodOffsetY = 1.7;

/* ================================== HERD ================================== */

class Herd {
  constructor(members, spacingU, laneSpread) {
    this.members = members;
    this.leader = members[0];
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      m.herd = this;
      m.isLeader = i === 0;
      m.followOffset = i * spacingU;
      m.laneOffset = (i % 2 === 0 ? 1 : -1) * laneSpread * Math.ceil(i / 2);
    }
  }
  /** Leader X as seen by follower m, unwrapped across the seam so followers never turn around. */
  leaderXFor(m, env) {
    let lx = this.leader.x;
    const span = env.W + 2 * (this.leader.halfWidth + env.u * 1.5);
    if (lx - m.x > span * 0.5) lx -= span;
    else if (m.x - lx > span * 0.5) lx += span;
    return lx;
  }
}

/* ================================== LION ================================== */

const LION_C = {
  fur: 'rgb(203,154,76)', furDark: 'rgb(160,114,52)', belly: 'rgb(230,202,148)',
  mane: 'rgb(118,70,34)', maneLight: 'rgb(154,98,46)', dark: 'rgb(58,38,30)'
};

class Lion extends Animal {
  constructor(lane, x, male) {
    super('lion', lane, x);
    this.male = male;
    this.sizeMul = male ? 1.0 : 0.9;
    this.bodyLen = 3.0;
    this.fleeSpeedU = 3.2;
    this.strideRate = 1.7;
    this.setState('walk', Util.rand(5, 10));
    this.restPose = 0; // 0 standing → 1 lying (eased)
  }

  think(dt, env) {
    const mods = env.mods, uk = this.uk;
    switch (this.state) {
      case 'walk':
        this.targetSpeed = 1.0 * uk * mods.speed;
        this.mood = MOODS.walk;
        if (this.stateTime > this.dur) {
          const r = Math.random();
          const restP = mods.skittish > 0.5 ? 0 : 0.4 * mods.rest;
          if (r < restP) this.setState('rest', Util.rand(5, 9) * Util.clamp(mods.rest, 0.6, 1.6));
          else if (r < restP + 0.35) this.setState('patrol', Util.rand(4, 8));
          else this.setState('walk', Util.rand(5, 10));
        }
        break;
      case 'patrol':
        this.targetSpeed = 0.55 * uk * mods.speed;
        this.mood = MOODS.patrol;
        if (this.stateTime > this.dur) this.setState('walk', Util.rand(5, 10));
        break;
      case 'rest':
        this.targetSpeed = 0;
        this.mood = env.weatherKey === 'sunny' && env.season.t < 0.5 ? MOODS.hot : MOODS.rest;
        if (this.stateTime > this.dur || mods.skittish > 0.6) this.setState('walk', Util.rand(6, 10));
        break;
      default:
        this.setState('walk', 6);
    }
  }

  update(dt, env) {
    super.update(dt, env);
    this.restPose = Util.damp(this.restPose, this.state === 'rest' ? 1 : 0, 4, dt);
  }

  drawBody(ctx, env) {
    const rp = this.restPose;
    const moving = this.speed > 1;
    const amp = Util.clamp(this.speed / (this.uk * 1.0), 0, 1.3) * 0.5 * (1 - rp);
    const ph = this.phase;
    const bob = Math.abs(Math.sin(ph)) * 0.035 * (1 - rp) * (moving ? 1 : 0);
    const headDrop = this.state === 'patrol' ? 0.12 : 0;
    const breathe = Math.sin(this.time * 1.8) * 0.012 * rp;

    // body position interpolates between standing and lying
    const by = Util.lerp(-0.8, -0.42, rp) - bob + breathe;
    const bodyRy = Util.lerp(0.4, 0.33, rp);

    // --- far legs ---
    if (rp < 0.95) {
      ctx.globalAlpha = 1 - rp;
      this.leg(ctx, -0.65, -0.62 - bob, 0.63, Math.sin(ph + Math.PI) * amp, 0.17, LION_C.furDark, 1);
      this.leg(ctx, 0.62, -0.66 - bob, 0.66, Math.sin(ph) * amp, 0.17, LION_C.furDark, 1);
      ctx.globalAlpha = 1;
    }
    // --- tail ---
    ctx.strokeStyle = LION_C.fur; ctx.lineWidth = 0.075;
    const tw = Math.sin(this.time * 2.5) * 0.12;
    ctx.beginPath();
    ctx.moveTo(-0.98, by - 0.1);
    if (rp < 0.5) ctx.quadraticCurveTo(-1.4, by + 0.25 + tw, -1.55, by + 0.45 + tw * 1.5);
    else ctx.quadraticCurveTo(-1.45, by + 0.1, -1.7, by + 0.4 + tw * 0.5);
    ctx.stroke();
    ctx.fillStyle = LION_C.mane;
    const tipX = rp < 0.5 ? -1.55 : -1.7, tipY = rp < 0.5 ? by + 0.45 + tw * 1.5 : by + 0.4 + tw * 0.5;
    ctx.beginPath(); ctx.arc(tipX, tipY, 0.1, 0, TAU); ctx.fill();

    // --- hind haunch when lying ---
    if (rp > 0.05) {
      ctx.globalAlpha = rp;
      ctx.fillStyle = LION_C.fur;
      ctx.beginPath(); ctx.ellipse(-0.72, -0.4, 0.42, 0.34, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // --- body ---
    ctx.fillStyle = LION_C.fur;
    ctx.beginPath(); ctx.ellipse(0, by, 1.02, bodyRy, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = LION_C.belly;
    ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.ellipse(0.05, by + bodyRy * 0.45, 0.72, bodyRy * 0.45, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;

    // --- near legs ---
    if (rp < 0.95) {
      ctx.globalAlpha = 1 - rp;
      this.leg(ctx, -0.6, -0.6 - bob, 0.63, Math.sin(ph) * amp, 0.19, LION_C.fur, 1);
      this.leg(ctx, 0.68, -0.64 - bob, 0.66, Math.sin(ph + Math.PI) * amp, 0.19, LION_C.fur, 1);
      ctx.globalAlpha = 1;
    }
    // --- front paws stretched forward when lying ---
    if (rp > 0.05) {
      ctx.globalAlpha = rp;
      ctx.strokeStyle = LION_C.fur; ctx.lineWidth = 0.2;
      ctx.beginPath(); ctx.moveTo(0.6, -0.28); ctx.lineTo(1.35, -0.12); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0.5, -0.2); ctx.lineTo(1.15, -0.08); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // --- head group ---
    const hx = Util.lerp(1.18, 1.0, rp);
    const hy = Util.lerp(-1.12, -0.95, rp) - bob + headDrop;
    if (this.male) {
      ctx.fillStyle = LION_C.mane;
      ctx.beginPath(); ctx.arc(hx - 0.16, hy + 0.04, 0.5, 0, TAU); ctx.fill();
      ctx.fillStyle = LION_C.maneLight;
      for (let i = 0; i < 7; i++) {
        const a = -2.4 + i * 0.62;
        ctx.beginPath(); ctx.arc(hx - 0.16 + Math.cos(a) * 0.38, hy + 0.04 + Math.sin(a) * 0.38, 0.16, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = LION_C.mane;
      ctx.beginPath(); ctx.arc(hx - 0.1, hy + 0.02, 0.4, 0, TAU); ctx.fill();
    } else {
      // neck
      ctx.strokeStyle = LION_C.fur; ctx.lineWidth = 0.42;
      ctx.beginPath(); ctx.moveTo(0.85, by - 0.1); ctx.lineTo(hx - 0.1, hy + 0.1); ctx.stroke();
    }
    // ears
    ctx.fillStyle = LION_C.fur;
    ctx.beginPath(); ctx.arc(hx - 0.14, hy - 0.26, 0.1, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx + 0.1, hy - 0.28, 0.1, 0, TAU); ctx.fill();
    ctx.fillStyle = LION_C.dark;
    ctx.beginPath(); ctx.arc(hx - 0.14, hy - 0.26, 0.05, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx + 0.1, hy - 0.28, 0.05, 0, TAU); ctx.fill();
    // head
    ctx.fillStyle = LION_C.fur;
    ctx.beginPath(); ctx.arc(hx, hy, 0.3, 0, TAU); ctx.fill();
    // muzzle
    ctx.fillStyle = LION_C.belly;
    ctx.beginPath(); ctx.ellipse(hx + 0.2, hy + 0.08, 0.17, 0.13, 0, 0, TAU); ctx.fill();
    // nose
    ctx.fillStyle = LION_C.dark;
    ctx.beginPath(); ctx.moveTo(hx + 0.3, hy + 0.0); ctx.lineTo(hx + 0.38, hy + 0.05); ctx.lineTo(hx + 0.3, hy + 0.1); ctx.closePath(); ctx.fill();
    // eye
    const blink = (Math.sin(this.time * 1.3) > 0.97 || rp > 0.6) ? 0.3 : 1;
    ctx.fillStyle = LION_C.dark;
    ctx.beginPath(); ctx.ellipse(hx + 0.1, hy - 0.07, 0.04, 0.04 * blink, 0, 0, TAU); ctx.fill();
  }
}

/* ================================ ELEPHANT ================================ */

const ELE_C = {
  skin: 'rgb(134,134,142)', dark: 'rgb(102,102,112)', light: 'rgb(166,166,176)', tusk: 'rgb(242,236,220)',
  eye: 'rgb(40,36,36)', earIn: 'rgb(150,132,138)'
};

class Elephant extends Animal {
  constructor(lane, x, sizeMul) {
    super('elephant', lane, x);
    this.sizeMul = sizeMul || 1;
    this.bodyLen = 4.0;
    this.fleeSpeedU = 2.2;
    this.strideRate = 1.1;
    this.trunk = 0;          // -1 raised … 0 relaxed … 1 drinking (eased)
    this.trunkTarget = 0;
    this.earPhase = Util.rand(0, TAU);
    this.sprayAcc = 0;
    this.setState('walk', Util.rand(5, 9));
  }

  think(dt, env) {
    const mods = env.mods, uk = this.uk;
    switch (this.state) {
      case 'walk': {
        this.targetSpeed = 0.72 * uk * mods.speed;
        this.trunkTarget = 0;
        this.mood = MOODS.walk;
        // water-hole visit: once per pass, when the head reaches the pool
        const wh = env.waterhole;
        const dx = wh.x - this.x;
        if (!this.passedWaterhole && dx < 0.5 * uk && dx > -1.5 * uk) {
          this.passedWaterhole = true;
          if (Math.random() < 0.85 * mods.drink && mods.skittish < 0.6) { this.setState('drink', Util.rand(4, 7)); break; }
        }
        if (this.stateTime > this.dur) {
          if (Math.random() < 0.3 * mods.play && mods.skittish < 0.6) this.setState('raise', Util.rand(2, 3.5));
          else this.setState('walk', Util.rand(5, 9));
        }
        break;
      }
      case 'drink':
        this.targetSpeed = 0;
        this.trunkTarget = 1;
        this.mood = MOODS.drink;
        if (this.stateTime > this.dur || mods.skittish > 0.6) {
          this.setState(Math.random() < 0.6 ? 'raise' : 'walk', Util.rand(2, 3));
          this.sprayAcc = this.state === 'raise' ? 1 : 0;
        }
        break;
      case 'raise':
        this.targetSpeed = 0;
        this.trunkTarget = -1;
        this.mood = this.sprayAcc > 0 ? '💦' : MOODS.raise;
        if (this.sprayAcc > 0 && this.trunk < -0.7) {
          env.particles.emitSpray(this.drawX + 1.9 * uk, this.drawY - 2.2 * uk, env.s, 6, 0.6);
          if (this.stateTime > 1.2) this.sprayAcc = 0;
        }
        if (this.stateTime > this.dur) this.setState('walk', Util.rand(5, 9));
        break;
      default:
        this.setState('walk', 6);
    }
  }

  followExtra(dt, env) {
    this.trunkTarget = this.state === 'drink' ? 1 : (this.state === 'raise' ? -1 : 0);
  }

  update(dt, env) {
    super.update(dt, env);
    this.trunk = Util.damp(this.trunk, this.trunkTarget, 2.5, dt);
    // ripples while drinking
    if (this.state === 'drink' && this.trunk > 0.8 && Math.random() < dt * 2.5) {
      env.particles.emitRipple(this.drawX + 2.3 * this.uk, this.drawY + 0.02 * this.uk, env.s, Util.rand(6, 12));
    }
  }

  drawBody(ctx, env) {
    const moving = this.speed > 1;
    const amp = Util.clamp(this.speed / (this.uk * 0.72), 0, 1.4) * 0.28;
    const ph = this.phase;
    const bob = moving ? Math.abs(Math.sin(ph)) * 0.025 : 0;
    const by = -1.4 - bob;

    // far legs
    this.leg(ctx, -0.85, -1.05 - bob, 1.05, Math.sin(ph + Math.PI) * amp, 0.34, ELE_C.dark, 0);
    this.leg(ctx, 0.72, -1.08 - bob, 1.08, Math.sin(ph) * amp, 0.34, ELE_C.dark, 0);
    // tail
    ctx.strokeStyle = ELE_C.dark; ctx.lineWidth = 0.07;
    const tw = Math.sin(this.time * 2) * 0.1;
    ctx.beginPath(); ctx.moveTo(-1.3, by - 0.3); ctx.quadraticCurveTo(-1.6 + tw, by + 0.2, -1.55 + tw * 2, by + 0.75); ctx.stroke();
    // ear (behind head, flaps slowly)
    const flap = Math.sin(this.time * 2.2 + this.earPhase) * 0.1;
    ctx.save();
    ctx.translate(1.18, by - 0.3);
    ctx.rotate(flap);
    ctx.fillStyle = ELE_C.skin;
    ctx.beginPath(); ctx.ellipse(-0.15, 0.15, 0.42, 0.58, 0.15, 0, TAU); ctx.fill();
    ctx.fillStyle = ELE_C.earIn;
    ctx.beginPath(); ctx.ellipse(-0.17, 0.17, 0.3, 0.44, 0.15, 0, TAU); ctx.fill();
    ctx.restore();
    // body
    ctx.fillStyle = ELE_C.skin;
    ctx.beginPath(); ctx.ellipse(0, by, 1.38, 0.82, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = ELE_C.light;
    ctx.globalAlpha = 0.35;
    ctx.beginPath(); ctx.ellipse(-0.15, by - 0.3, 1.0, 0.4, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ELE_C.dark;
    ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.ellipse(0.05, by + 0.45, 1.05, 0.3, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    // near legs
    this.leg(ctx, -0.78, -1.02 - bob, 1.02, Math.sin(ph) * amp, 0.36, ELE_C.skin, 0);
    this.leg(ctx, 0.82, -1.05 - bob, 1.05, Math.sin(ph + Math.PI) * amp, 0.36, ELE_C.skin, 0);
    // toenails
    ctx.fillStyle = ELE_C.tusk;
    const f1 = -0.78 + Math.sin(Math.sin(ph) * amp) * 1.02, f2 = 0.82 + Math.sin(Math.sin(ph + Math.PI) * amp) * 1.05;
    ctx.beginPath(); ctx.arc(f1 + 0.08, -0.03, 0.06, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(f2 + 0.08, -0.03, 0.06, 0, TAU); ctx.fill();
    // head
    const hx = 1.38, hy = by - 0.22;
    ctx.fillStyle = ELE_C.skin;
    ctx.beginPath(); ctx.arc(hx, hy, 0.56, 0, TAU); ctx.fill();
    ctx.fillStyle = ELE_C.light; ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.arc(hx - 0.1, hy - 0.2, 0.3, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    // tusk
    ctx.strokeStyle = ELE_C.tusk; ctx.lineWidth = 0.09;
    ctx.beginPath(); ctx.moveTo(hx + 0.3, hy + 0.3); ctx.quadraticCurveTo(hx + 0.6, hy + 0.35, hx + 0.72, hy + 0.62); ctx.stroke();
    // trunk: blend between relaxed / drinking / raised control points
    const t = this.trunk;
    const sw = moving ? Math.sin(ph) * 0.08 : Math.sin(this.time * 1.5) * 0.03;
    let c1x, c1y, c2x, c2y, ex, ey;
    if (t >= 0) {
      c1x = Util.lerp(0.75, 0.75, t); c1y = Util.lerp(0.35 + sw, 0.5, t);
      c2x = Util.lerp(0.7 + sw * 2, 1.05, t); c2y = Util.lerp(0.95, 1.2, t);
      ex = Util.lerp(0.72 + sw * 3, 0.95, t); ex += hx; ey = Util.lerp(1.3, 1.62 + Math.sin(this.time * 6) * 0.03 * t, t);
    } else {
      const r = -t;
      c1x = Util.lerp(0.75, 0.85, r); c1y = Util.lerp(0.35 + sw, 0.2, r);
      c2x = Util.lerp(0.7 + sw * 2, 1.0, r); c2y = Util.lerp(0.95, -0.55, r);
      ex = Util.lerp(0.72 + sw * 3, 0.4, r); ex += hx; ey = Util.lerp(1.3, -0.75, r);
    }
    const sx = hx + 0.45, sy = hy + 0.1;
    const p = Animal._pt;
    const segs = 9;
    let px = sx, py = sy;
    for (let i = 1; i <= segs; i++) {
      Util.bezier(sx, sy, hx + c1x, hy + c1y, hx + c2x, hy + c2y, ex, hy + ey, i / segs, p);
      ctx.strokeStyle = ELE_C.skin; ctx.lineWidth = Util.lerp(0.32, 0.13, i / segs);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(p[0], p[1]); ctx.stroke();
      px = p[0]; py = p[1];
    }
    // eye
    ctx.fillStyle = ELE_C.eye;
    ctx.beginPath(); ctx.arc(hx + 0.18, hy - 0.12, 0.055, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.arc(hx + 0.2, hy - 0.14, 0.018, 0, TAU); ctx.fill();
  }
}
Elephant.prototype.moodOffsetX = 1.2;
Elephant.prototype.moodOffsetY = 2.5;
Animal._pt = [0, 0];

/* ================================= LEOPARD ================================= */

const LEO_C = { fur: 'rgb(226,180,96)', furDark: 'rgb(190,142,70)', belly: 'rgb(246,232,204)', spot: 'rgb(62,42,26)', eye: 'rgb(120,170,90)' };

class Leopard extends Animal {
  constructor(lane, x) {
    super('leopard', lane, x);
    this.sizeMul = 0.82;
    this.bodyLen = 3.2;
    this.fleeSpeedU = 4.6;
    this.strideRate = 1.9;
    this.climbTree = null; this.climbT = 0; this.climbFromX = 0; this.climbFromY = 0;
    this.crouch = 0;
    // rosette positions inside the body ellipse (rx 0.9, ry 0.27)
    this.spots = [];
    let tries = 0;
    while (this.spots.length < 13 && tries++ < 200) {
      const dx = Util.rand(-0.85, 0.85), dy = Util.rand(-0.24, 0.24);
      if ((dx / 0.88) ** 2 + (dy / 0.26) ** 2 > 1) continue;
      let ok = true;
      for (const s of this.spots) if (Math.hypot(s.dx - dx, s.dy - dy) < 0.2) { ok = false; break; }
      if (ok) this.spots.push({ dx, dy, r: Util.rand(0.05, 0.08) });
    }
    this.setState('stalk', Util.rand(3, 6));
  }

  canMove() { return !(this.state === 'climbUp' || this.state === 'perch' || this.state === 'climbDown'); }

  think(dt, env) {
    const mods = env.mods, uk = this.uk;
    switch (this.state) {
      case 'stalk':
        this.targetSpeed = 0.95 * uk * mods.speed;
        this.mood = MOODS.stalk;
        this.tryClimb(env);
        if (this.stateTime > this.dur) {
          const r = Math.random();
          if (r < 0.3 * mods.speed) this.setState('sprint', Util.rand(1.2, 2.2));
          else if (r < 0.3 * mods.speed + 0.15 * mods.rest) this.setState('pause', Util.rand(1.5, 3.5));
          else if (r < 0.75) this.setState('trot', Util.rand(3, 5));
          else this.setState('stalk', Util.rand(3, 6));
        }
        break;
      case 'trot':
        this.targetSpeed = 1.7 * uk * mods.speed;
        this.mood = MOODS.trot;
        this.tryClimb(env);
        if (this.stateTime > this.dur) this.setState('stalk', Util.rand(3, 6));
        break;
      case 'sprint':
        this.targetSpeed = 4.2 * uk;
        this.mood = MOODS.sprint;
        if (this.stateTime > this.dur) this.setState(Math.random() < 0.5 ? 'pause' : 'stalk', Util.rand(2, 4));
        break;
      case 'pause':
        this.targetSpeed = 0;
        this.mood = MOODS.pause;
        if (this.stateTime > this.dur || mods.skittish > 0.6) this.setState('stalk', Util.rand(3, 6));
        break;
      case 'climbUp':
        this.targetSpeed = 0; this.mood = MOODS.climbUp;
        this.climbT = Math.min(1, this.climbT + dt / 1.5);
        if (this.climbT >= 1) this.setState('perch', Util.rand(3.5, 7));
        break;
      case 'perch':
        this.targetSpeed = 0; this.mood = MOODS.perch;
        if (this.stateTime > this.dur || this.flee > 0.3 || this.startle > 0.6) this.setState('climbDown', 1);
        break;
      case 'climbDown':
        this.targetSpeed = 0; this.mood = MOODS.climbDown;
        this.climbT = Math.max(0, this.climbT - dt / (this.flee > 0.3 ? 0.5 : 1.1));
        if (this.climbT <= 0) {
          this.x = this.climbTree.trunkX + 0.6 * uk;
          this.lane = this.laneNow;
          this.climbTree = null;
          this.setState('stalk', Util.rand(3, 6));
        }
        break;
      default:
        this.setState('stalk', 4);
    }
  }

  wake() {
    // never interrupt a climb mid-air; perch handles flee itself
    if (this.state === 'pause') this.setState('stalk', 4);
  }

  /** Leopards climb a tree when they cross its trunk, with probability scaled by env.mods.climb. */
  tryClimb(env) {
    if (env.mods.climb <= 0.01 || this.flee > 0.05) return;
    const trees = env.trees;
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      if (t === this.lastTree) continue;
      const dx = t.trunkX - this.x;
      if (dx < 0.4 * this.uk && dx > -0.4 * this.uk) {
        this.lastTree = t;
        if (Math.random() < 0.6 * env.mods.climb) {
          this.climbTree = t;
          this.climbT = 0;
          this.climbFromX = this.x; this.climbFromY = this.y;
          this.setState('climbUp', 2);
        }
        return;
      }
    }
  }

  update(dt, env) {
    super.update(dt, env);
    this.crouch = Util.damp(this.crouch, this.state === 'stalk' ? 1 : 0, 4, dt);
    if (this.climbTree) {
      // interpolate from the ground position to the perch branch; depth-sort just in front of the tree
      const t = Util.smoothstep(this.climbT);
      const tr = this.climbTree;
      this.drawX = Util.lerp(this.climbFromX, tr.perchX, t);
      this.drawY = Util.lerp(this.climbFromY, tr.branchY, t);
      this.sortY = tr.sortY + 0.5;
      this.k = env.laneScale(tr.lane) * this.sizeMul * tr.size * 0.95 * t + this.k * (1 - t);
    }
  }

  draw(ctx, env) {
    ctx.save();
    ctx.translate(this.drawX, this.drawY);
    ctx.scale(this.uk, this.uk);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (this.climbTree) {
      const climbing = this.state === 'climbUp' || this.state === 'climbDown';
      if (climbing) {
        // cling to the trunk: rotate toward vertical while in transit
        const t = Util.smoothstep(this.climbT);
        const rot = -1.15 * Math.sin(Math.PI * t);
        ctx.rotate(rot);
      } else {
        // lying on the branch
        ctx.translate(0, 0.08);
      }
      this.drawBody(ctx, env, true);
    } else {
      this.drawShadow(ctx);
      this.drawBody(ctx, env, false);
    }
    ctx.restore();
  }

  drawBody(ctx, env, onTree) {
    const moving = this.speed > 1 && !onTree;
    const sprint = this.state === 'sprint';
    const speedK = Util.clamp(this.speed / (this.uk * 1.0), 0, 4.5);
    const amp = onTree ? 0 : Util.clamp(speedK * 0.4, 0, 1.0);
    const ph = this.phase;
    const cr = this.crouch * 0.14 + (onTree ? 0.1 : 0);
    const bob = moving ? Math.abs(Math.sin(ph)) * (sprint ? 0.06 : 0.03) : 0;
    const by = -0.74 + cr - bob;
    const stretch = sprint ? 0.12 : 0;

    // far legs
    this.leg(ctx, -0.62 - stretch, -0.56 + cr - bob, 0.56 - cr * 0.7, Math.sin(ph + Math.PI) * amp, 0.12, LEO_C.furDark, 1);
    this.leg(ctx, 0.6 + stretch, -0.58 + cr - bob, 0.58 - cr * 0.7, Math.sin(ph) * amp, 0.12, LEO_C.furDark, 1);
    // tail (long, curls up; hangs when perched)
    ctx.strokeStyle = LEO_C.fur; ctx.lineWidth = 0.085;
    const tw = Math.sin(this.time * 2.2) * 0.1;
    ctx.beginPath(); ctx.moveTo(-0.92, by);
    if (onTree && this.state === 'perch') ctx.quadraticCurveTo(-1.3, by + 0.3, -1.25 + tw, by + 0.95);
    else ctx.quadraticCurveTo(-1.45, by - 0.1 + tw, -1.5, by - 0.55 + tw * 1.5);
    ctx.stroke();
    ctx.fillStyle = LEO_C.spot;
    const tipX = (onTree && this.state === 'perch') ? -1.25 + tw : -1.5;
    const tipY = (onTree && this.state === 'perch') ? by + 0.95 : by - 0.55 + tw * 1.5;
    ctx.beginPath(); ctx.arc(tipX, tipY, 0.07, 0, TAU); ctx.fill();
    // body
    ctx.fillStyle = LEO_C.fur;
    ctx.beginPath(); ctx.ellipse(0, by, 0.95, 0.29, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = LEO_C.belly; ctx.globalAlpha = 0.6;
    ctx.beginPath(); ctx.ellipse(0.05, by + 0.14, 0.7, 0.13, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    // rosettes
    ctx.strokeStyle = LEO_C.spot; ctx.lineWidth = 0.03;
    ctx.fillStyle = LEO_C.furDark;
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i];
      ctx.beginPath(); ctx.arc(s.dx, by + s.dy, s.r, 0, TAU); ctx.fill(); ctx.stroke();
    }
    // near legs
    this.leg(ctx, -0.56 - stretch, -0.54 + cr - bob, 0.56 - cr * 0.7, Math.sin(ph) * amp, 0.13, LEO_C.fur, 1);
    this.leg(ctx, 0.66 + stretch, -0.56 + cr - bob, 0.58 - cr * 0.7, Math.sin(ph + Math.PI) * amp, 0.13, LEO_C.fur, 1);
    // neck + head
    const hx = 1.1, hy = by - 0.18 + this.crouch * 0.1;
    ctx.strokeStyle = LEO_C.fur; ctx.lineWidth = 0.3;
    ctx.beginPath(); ctx.moveTo(0.78, by - 0.05); ctx.lineTo(hx - 0.08, hy + 0.05); ctx.stroke();
    ctx.fillStyle = LEO_C.fur;
    ctx.beginPath(); ctx.arc(hx - 0.1, hy - 0.2, 0.08, 0, TAU); ctx.fill();   // ear
    ctx.beginPath(); ctx.arc(hx + 0.08, hy - 0.22, 0.08, 0, TAU); ctx.fill(); // ear
    ctx.fillStyle = LEO_C.spot;
    ctx.beginPath(); ctx.arc(hx - 0.1, hy - 0.2, 0.04, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx + 0.08, hy - 0.22, 0.04, 0, TAU); ctx.fill();
    ctx.fillStyle = LEO_C.fur;
    ctx.beginPath(); ctx.arc(hx, hy, 0.25, 0, TAU); ctx.fill();
    // head spots
    ctx.fillStyle = LEO_C.spot;
    ctx.beginPath(); ctx.arc(hx - 0.08, hy - 0.05, 0.025, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx - 0.02, hy - 0.14, 0.022, 0, TAU); ctx.fill();
    // muzzle
    ctx.fillStyle = LEO_C.belly;
    ctx.beginPath(); ctx.ellipse(hx + 0.17, hy + 0.06, 0.13, 0.1, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = LEO_C.spot;
    ctx.beginPath(); ctx.moveTo(hx + 0.25, hy); ctx.lineTo(hx + 0.31, hy + 0.04); ctx.lineTo(hx + 0.25, hy + 0.08); ctx.closePath(); ctx.fill();
    // eye
    ctx.fillStyle = LEO_C.eye;
    ctx.beginPath(); ctx.ellipse(hx + 0.08, hy - 0.06, 0.04, 0.035, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = LEO_C.spot;
    ctx.beginPath(); ctx.arc(hx + 0.09, hy - 0.06, 0.015, 0, TAU); ctx.fill();
  }
}
Leopard.prototype.moodOffsetX = 0.9;
Leopard.prototype.moodOffsetY = 1.4;
