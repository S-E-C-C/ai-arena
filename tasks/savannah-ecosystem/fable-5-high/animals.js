'use strict';
/* ============================================================
 * animals.js — Animal base class + Lion / Elephant / Leopard
 *
 * Shared rules:
 *  - all animals travel left → right and wrap seamlessly
 *  - weather (world.weather.p.spd / .rest / .group) and season
 *    (world.season.mix) continuously modulate speed, resting
 *    frequency and herd spacing — switching weather/season
 *    never resets or stops an animal
 *  - a tornado nearby raises `fear`, which boosts speed so the
 *    (slower) funnel can chase but never catch anyone
 * ============================================================ */

class Animal {
  constructor(world, x, depth) {
    this.world = world;
    this.x = x;
    this.depth = depth;        // 0 (far) .. 1 (near) → y offset + draw order
    this.yOff = 0;             // extra vertical offset (leopard climbing)
    this.baseSpeed = 30;       // px/s at unit scale 1
    this.scale = 1;
    this.state = 'walk';
    this.stateT = 0;           // time in current state
    this.stateDur = 0;
    this.walk = rand(TAU);     // leg-cycle phase
    this.fear = 0;             // 0..1, raised by nearby tornado
    this.mood = '';            // tiny status icon above the head
    this.flip = false;
  }

  get y() { return this.world.groundY + this.depth * this.world.H * 0.085 + this.yOff; }
  size() { return this.world.unit * this.scale; }

  /* seamless loop: exit right → re-enter from the left */
  wrapX() {
    const m = 170 * this.size();
    if (this.x > this.world.W + m) this.x -= this.world.W + 2 * m;
  }

  /* combined weather × season speed multiplier */
  speedMul() {
    const w = this.world;
    return w.weather.p.spd * lerp(0.86, 1.14, w.season.mix) * (1 + this.fear * 1.5);
  }

  /* combined weather × season resting multiplier (dry season → more rest) */
  restMul() {
    const w = this.world;
    return w.weather.p.rest * lerp(1.45, 0.65, w.season.mix);
  }

  /* herd gap multiplier: dry season + snow/heavy weather → huddle */
  gapMul() {
    const w = this.world;
    return w.weather.p.group * lerp(0.72, 1.18, w.season.mix);
  }

  updateFear(dt) {
    const t = this.world.tornado;
    let f = 0;
    if (t.visible) {
      const R = 320 * this.world.unit;
      const d = Math.abs(t.x - this.x);
      if (d < R) f = (1 - d / R) * t.strength;
    }
    this.fear += (f - this.fear) * smooth(dt, 3);
  }

  /* advance along the plain; mul lets herds speed up / slow down
   * to hold formation. Returns actual velocity used. */
  moveWalk(dt, mul = 1) {
    const v = this.baseSpeed * this.world.unit * this.speedMul() * mul;
    this.x += v * dt;
    this.walk += v * dt * 0.115;
    this.wrapX();
    return v;
  }

  setState(s, dur) { this.state = s; this.stateT = 0; this.stateDur = dur; }

  drawShadow(ctx, rx, ry) {
    ctx.beginPath();
    ctx.ellipse(0, 2, rx, ry, 0, 0, TAU);
    ctx.fillStyle = `rgba(20,24,16,${0.18 * this.world.weather.p.light + 0.05})`;
    ctx.fill();
  }

  drawMood(ctx, topY) {
    if (!this.mood) return;
    const s = this.size();
    ctx.font = `${Math.max(9, 13 * s)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.globalAlpha = 0.9;
    ctx.fillText(this.mood, this.x, this.y + topY * s);
    ctx.globalAlpha = 1;
  }
}

/* ============================================================
 * Lion — pride (group) movement, slow patrol, frequent rests.
 * rank 0 leads and runs the state machine; followers hold a
 * slot behind the leader (gap shrinks in the dry season →
 * natural clustering) and copy its rest state.
 * ============================================================ */
class Lion extends Animal {
  constructor(world, x, depth, pride, rank, male) {
    super(world, x, depth);
    this.pride = pride;
    this.rank = rank;
    this.male = male;
    this.baseSpeed = 27;
    this.scale = 1.0;
    this.restCool = rand(4, 10);
  }

  update(dt) {
    this.updateFear(dt);
    this.stateT += dt;
    const leader = this.pride[0];

    if (this.rank === 0) {
      if (this.state === 'walk') {
        this.moveWalk(dt);
        this.restCool -= dt;
        // probability of lying down scales with weather/season rest factor;
        // fear (tornado) suppresses resting entirely
        const p = 0.055 * this.restMul() * (1 - this.fear);
        if (this.restCool <= 0 && Math.random() < p * dt * 10) {
          this.setState('rest', rand(3.5, 7));
          this.restCool = rand(8, 16);
        }
      } else if (this.state === 'rest') {
        if (this.stateT >= this.stateDur || this.fear > 0.4) this.setState('walk', 0);
      }
    } else {
      // follower: steer toward slot behind the leader
      const gap = 74 * this.world.unit * this.gapMul();
      let want = leader.x - gap * this.rank;
      // handle the wrap seam so followers don't sprint across the screen
      let dx = want - this.x;
      const span = this.world.W + 340 * this.size();
      if (dx > span / 2) dx -= span;
      if (dx < -span / 2) dx += span;
      if (leader.state === 'rest' && Math.abs(dx) < 46 * this.world.unit) {
        if (this.state !== 'rest') this.setState('rest', 1);
      } else {
        if (this.state !== 'walk') this.setState('walk', 0);
        const mul = clamp(1 + dx / (70 * this.world.unit), 0.12, 1.9);
        this.moveWalk(dt, mul);
      }
    }
    this.mood = this.state === 'rest' ? '💤' : (this.fear > 0.5 ? '❗' : '');
  }

  draw(ctx) {
    const s = this.size();
    const rest = this.state === 'rest';
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    this.drawShadow(ctx, 32, 6.5);

    const BODY = '#c1883f', LIGHT = '#dcae6b', DARK = '#8a5a26', MANE = '#6e3d14';
    const by = rest ? -15 : -24;                    // body centre height

    // tail
    ctx.strokeStyle = BODY; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-25, by - 2);
    ctx.quadraticCurveTo(-36, by - 2 + Math.sin(this.walk * 0.5) * 3, -38, by - 14);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(-38, by - 15, 3, 0, TAU); ctx.fillStyle = MANE; ctx.fill();

    // legs (walking) or folded paws (resting)
    if (!rest) {
      const xs = [-19, -12, 11, 18], off = [0, Math.PI, Math.PI, 0];
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(xs[i], by + 7);
        ctx.rotate(Math.sin(this.walk + off[i]) * 0.42);
        ctx.fillStyle = i % 2 ? BODY : DARK;
        ctx.fillRect(-2.6, 0, 5.2, 18);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = DARK;
      ctx.beginPath(); ctx.ellipse(12, -3, 9, 3.4, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-14, -3, 8, 3.2, 0, 0, TAU); ctx.fill();
    }

    // body + shoulders
    ctx.fillStyle = BODY;
    ctx.beginPath(); ctx.ellipse(0, by, 26, 12, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = LIGHT;
    ctx.beginPath(); ctx.ellipse(2, by + 5, 20, 6, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = BODY;
    ctx.beginPath(); ctx.ellipse(13, by - 2, 13, 11, 0, 0, TAU); ctx.fill();

    // mane (males only)
    const hx = 26, hy = by - 9;
    if (this.male) {
      ctx.fillStyle = MANE;
      for (let i = 0; i < 9; i++) {
        const a = -Math.PI * 0.95 + i * (Math.PI * 1.9 / 8);
        ctx.beginPath();
        ctx.arc(hx - 3 + Math.cos(a) * 8, hy + Math.sin(a) * 8, 6.5, 0, TAU);
        ctx.fill();
      }
      ctx.beginPath(); ctx.arc(hx - 3, hy, 11, 0, TAU); ctx.fill();
    }

    // head, ears, muzzle
    ctx.fillStyle = BODY;
    ctx.beginPath(); ctx.arc(hx, hy, 8.4, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx - 4, hy - 7.5, 3, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx + 3, hy - 8, 3, 0, TAU); ctx.fill();
    ctx.fillStyle = LIGHT;
    ctx.beginPath(); ctx.ellipse(hx + 5.5, hy + 2.5, 5, 4, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#3a2410';
    ctx.beginPath(); ctx.arc(hx + 9, hy + 1, 1.5, 0, TAU); ctx.fill();   // nose
    ctx.beginPath(); ctx.arc(hx + 2.5, hy - 2, 1.3, 0, TAU); ctx.fill(); // eye
    ctx.restore();

    this.drawMood(ctx, rest ? -38 : -50);
  }
}

/* ============================================================
 * Elephant — slow herd, flapping ears, swinging trunk;
 * pauses to DRINK when passing the waterhole (more eagerly in
 * the dry season) and occasionally raises its trunk to trumpet.
 * ============================================================ */
class Elephant extends Animal {
  constructor(world, x, depth, herd, rank) {
    super(world, x, depth);
    this.herd = herd;
    this.rank = rank;
    this.baseSpeed = 19;
    this.scale = 1.45;
    this.earPhase = rand(TAU);
    this.trunkT = rand(TAU);
    this.drinkCool = rand(4, 12);
    this.trumpet = 0;          // >0 → trunk raised
  }

  update(dt) {
    this.updateFear(dt);
    this.stateT += dt;
    this.earPhase += dt * 2.2;
    this.trunkT += dt * 1.6;
    this.trumpet = Math.max(0, this.trumpet - dt);
    this.drinkCool -= dt;

    const w = this.world;

    if (this.state === 'drink') {
      // standing at the waterhole, trunk dipping
      if (this.stateT >= this.stateDur || this.fear > 0.4) {
        this.setState('walk', 0);
        this.drinkCool = rand(14, 26);
      }
    } else {
      // herd formation like the lions, but wider spacing
      let mul = 1;
      if (this.rank > 0) {
        const gap = 118 * w.unit * this.gapMul();
        let dx = (this.herd[0].x - gap * this.rank) - this.x;
        const span = w.W + 420 * this.size();
        if (dx > span / 2) dx -= span;
        if (dx < -span / 2) dx += span;
        mul = clamp(1 + dx / (90 * w.unit), 0.12, 1.7);
        if (this.herd[0].state === 'drink' && Math.abs(dx) < 40 * w.unit) mul = 0.15;
      }
      this.moveWalk(dt, mul);

      // drink when passing the waterhole — much more likely in the dry season
      const near = Math.abs(this.x - w.water.x) < 70 * w.unit;
      const pDrink = (0.18 + (1 - w.season.mix) * 0.5) * (1 - this.fear);
      if (near && this.drinkCool <= 0 && Math.random() < pDrink * dt * 8) {
        this.setState('drink', rand(3.5, 6));
      }
      // occasional trumpet (trunk raise) — more playful in rain / wet season
      const pTrump = 0.02 + w.season.mix * 0.03 + (w.weather.p.rain > 50 ? 0.04 : 0);
      if (this.trumpet <= 0 && Math.random() < pTrump * dt * 5) this.trumpet = 1.6;
    }
    this.mood = this.state === 'drink' ? '💧' : (this.fear > 0.5 ? '❗' : (this.trumpet > 0 ? '🎺' : ''));
  }

  draw(ctx) {
    const s = this.size();
    const drink = this.state === 'drink';
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    this.drawShadow(ctx, 48, 8);

    const HIDE = '#8e8b96', DARKH = '#6f6c78', LIGHTH = '#a5a2ac';

    // tail
    ctx.strokeStyle = DARKH; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-42, -42);
    ctx.quadraticCurveTo(-50, -30, -49 + Math.sin(this.walk) * 2, -18);
    ctx.stroke();

    // far legs (darker)
    const moving = !drink;
    const legXs = [-28, 24], swing = moving ? 0.17 : 0;
    ctx.fillStyle = DARKH;
    for (let i = 0; i < 2; i++) {
      ctx.save();
      ctx.translate(legXs[i] + 5, -26);
      ctx.rotate(Math.sin(this.walk + i * Math.PI) * swing);
      ctx.fillRect(-5, 0, 10, 27);
      ctx.restore();
    }
    // near legs
    ctx.fillStyle = HIDE;
    for (let i = 0; i < 2; i++) {
      ctx.save();
      ctx.translate(legXs[i], -26);
      ctx.rotate(Math.sin(this.walk + i * Math.PI + Math.PI) * swing);
      ctx.fillRect(-5.5, 0, 11, 28);
      // toenails
      ctx.fillStyle = '#d8d5da';
      ctx.fillRect(-5.5, 24, 11, 4);
      ctx.fillStyle = HIDE;
      ctx.restore();
    }

    // body
    ctx.fillStyle = HIDE;
    ctx.beginPath(); ctx.ellipse(0, -44, 43, 26, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = LIGHTH;
    ctx.beginPath(); ctx.ellipse(-4, -54, 34, 13, -0.08, 0, TAU); ctx.fill();

    // head (lowered while drinking)
    const hx = 42, hy = drink ? -38 : -48;
    ctx.fillStyle = HIDE;
    ctx.beginPath(); ctx.arc(hx, hy, 17, 0, TAU); ctx.fill();

    // tusk
    ctx.strokeStyle = '#efe8d8'; ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(hx + 8, hy + 10);
    ctx.quadraticCurveTo(hx + 15, hy + 16, hx + 19, hy + 12);
    ctx.stroke();

    // trunk: hangs / dips to drink / raises to trumpet
    ctx.strokeStyle = HIDE; ctx.lineWidth = 6.5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hx + 12, hy + 2);
    if (drink) {
      // tip reaches the water at ground level
      ctx.quadraticCurveTo(hx + 26, hy + 22, hx + 20 + Math.sin(this.trunkT * 2) * 2, -1);
    } else if (this.trumpet > 0) {
      ctx.quadraticCurveTo(hx + 26, hy + 4, hx + 22, hy - 18);
    } else {
      const sway = Math.sin(this.trunkT) * 3;
      ctx.quadraticCurveTo(hx + 18 + sway, hy + 18, hx + 13 + sway, hy + 32);
    }
    ctx.stroke();

    // ear (flaps; faster flapping when hot & dry)
    const flap = Math.sin(this.earPhase) * (0.1 + (1 - this.world.season.mix) * 0.08) - 0.12;
    ctx.save();
    ctx.translate(hx - 6, hy - 4);
    ctx.rotate(flap);
    ctx.fillStyle = DARKH;
    ctx.beginPath(); ctx.ellipse(-4, 6, 12, 16, 0.18, 0, TAU); ctx.fill();
    ctx.restore();

    // eye
    ctx.fillStyle = '#2d2a33';
    ctx.beginPath(); ctx.arc(hx + 4, hy - 4, 1.8, 0, TAU); ctx.fill();
    ctx.restore();

    this.drawMood(ctx, -84);
  }
}

/* ============================================================
 * Leopard — solitary, fast, stealthy (low crouch, slight
 * translucency). When it passes one of the acacia trees it may
 * CLIMB: a smooth vertical animation up the trunk, a pause on
 * the branch, then back down — continuing its patrol.
 * ============================================================ */
class Leopard extends Animal {
  constructor(world, x, depth) {
    super(world, x, depth);
    this.baseSpeed = 78;
    this.scale = 0.82;
    this.climbT = 0;          // 0 ground … 1 up the tree
    this.tree = null;
    this.climbCool = rand(3, 8);
    this.pauseCool = rand(2, 6);
    this.spots = [];
    // deterministic-ish rosette layout per individual
    for (let i = 0; i < 11; i++) this.spots.push([rand(-18, 14), rand(-24, -12)]);
  }

  update(dt) {
    this.updateFear(dt);
    this.stateT += dt;
    const w = this.world;
    const climbSpan = () => (this.tree ? this.tree.h * 0.62 : 0);

    switch (this.state) {
      case 'walk': {
        this.moveWalk(dt);
        this.climbCool -= dt;
        this.pauseCool -= dt;
        // brief scanning pause (rarely in storms — too nervous)
        if (this.pauseCool <= 0 && Math.random() < 0.3 * this.restMul() * dt && this.fear < 0.3) {
          this.setState('pause', rand(0.8, 1.8));
          this.pauseCool = rand(5, 11);
        }
        // tree climbing: check proximity to each acacia
        if (this.climbCool <= 0 && this.fear < 0.3) {
          for (const t of w.trees) {
            if (Math.abs(this.x - t.x) < 18 * w.unit && Math.random() < 0.65) {
              this.tree = t;
              this.setState('climbUp', 1.1);
              break;
            }
          }
        }
        break;
      }
      case 'pause':
        if (this.stateT >= this.stateDur || this.fear > 0.4) this.setState('walk', 0);
        break;

      case 'climbUp':
        this.climbT = clamp(this.stateT / this.stateDur, 0, 1);
        this.x = this.tree.x;                       // pinned to the trunk
        this.yOff = -this.climbT * climbSpan();
        this.walk += dt * 10;
        if (this.climbT >= 1) this.setState('inTree', rand(2.5, 5));
        break;

      case 'inTree':
        this.climbT = 1;
        this.yOff = -climbSpan();
        if (this.stateT >= this.stateDur || this.fear > 0.5) this.setState('climbDown', 0.9);
        break;

      case 'climbDown':
        this.climbT = clamp(1 - this.stateT / this.stateDur, 0, 1);
        this.yOff = -this.climbT * climbSpan();
        this.walk += dt * 10;
        if (this.climbT <= 0) {
          this.yOff = 0;
          this.tree = null;
          this.climbCool = rand(9, 18);
          this.setState('walk', 0);
        }
        break;
    }
    this.mood = this.state === 'inTree' ? '🌿' :
      (this.fear > 0.5 ? '❗' : (this.state === 'pause' ? '👀' : ''));
  }

  draw(ctx) {
    const s = this.size();
    const climbing = this.state === 'climbUp' || this.state === 'climbDown';
    const crouch = this.state === 'walk' ? Math.sin(this.walk * 0.5) * 1 : 0;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.scale(s, s);
    if (this.yOff === 0) this.drawShadow(ctx, 24, 5);
    ctx.globalAlpha = 0.95;                      // subtle stealth
    if (climbing) ctx.rotate(-1.15);             // vertical on the trunk
    else if (this.state === 'inTree') ctx.rotate(-0.08);

    const COAT = '#dfb257', PALE = '#f1d9a4', SPOT = '#5a3c14';
    const by = -15 + crouch;

    // tail — long, curls up
    ctx.strokeStyle = COAT; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-20, by - 2);
    ctx.quadraticCurveTo(-32, by - 1, -33, by - 13 + Math.sin(this.walk * 0.7) * 2.5);
    ctx.stroke();
    ctx.strokeStyle = SPOT; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(-33, by - 13, 2, 0, TAU); ctx.stroke();

    // legs — fast cycle
    const xs = [-14, -8, 9, 14], off = [0, Math.PI, Math.PI, 0];
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(xs[i], by + 5);
      ctx.rotate(Math.sin(this.walk * 1.35 + off[i]) * 0.5);
      ctx.fillStyle = i % 2 ? COAT : '#c89a44';
      ctx.fillRect(-1.8, 0, 3.6, 13);
      ctx.restore();
    }

    // body
    ctx.fillStyle = COAT;
    ctx.beginPath(); ctx.ellipse(0, by, 21, 8.2, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = PALE;
    ctx.beginPath(); ctx.ellipse(0, by + 4, 16, 3.6, 0, 0, TAU); ctx.fill();

    // head
    const hx = 20, hy = by - 5;
    ctx.fillStyle = COAT;
    ctx.beginPath(); ctx.arc(hx, hy, 6, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(hx - 4, hy - 4.5); ctx.lineTo(hx - 2, hy - 8.5); ctx.lineTo(hx, hy - 4.8); ctx.fill();
    ctx.beginPath(); ctx.moveTo(hx + 1, hy - 4.8); ctx.lineTo(hx + 3.5, hy - 8); ctx.lineTo(hx + 5, hy - 4); ctx.fill();
    ctx.fillStyle = PALE;
    ctx.beginPath(); ctx.ellipse(hx + 4, hy + 2, 3.4, 2.6, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#2c1d08';
    ctx.beginPath(); ctx.arc(hx + 6.4, hy + 1, 1, 0, TAU); ctx.fill();   // nose
    ctx.beginPath(); ctx.arc(hx + 2, hy - 1.4, 1, 0, TAU); ctx.fill();   // eye

    // rosettes
    ctx.strokeStyle = SPOT; ctx.lineWidth = 1.3;
    for (const [sx, sy] of this.spots) {
      ctx.beginPath(); ctx.arc(sx, sy + crouch + 9, 1.7, 0, TAU); ctx.stroke();
    }
    ctx.restore();

    this.drawMood(ctx, -40);
  }
}
