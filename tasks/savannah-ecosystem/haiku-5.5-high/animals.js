'use strict';
/* animals.js — wildlife actors: Lion (pride), Elephant (herd), Leopard (solitary).

   Coordinates: x is in CSS px across the scene; feet sit on env.groundY.
   Sizes are in units u (u ≈ scene height / 40), so the whole scene scales with the iframe.
   Every animal walks left → right and wraps from the right edge back to the left edge. */

/** Shared per-frame update helper: how far (px) this animal is from its group's average position. */
function groupOffset(self, W) {
  const g = self.group;
  if (g.length < 2) return 0;
  let sum = 0;
  for (const m of g) if (m !== self) sum += wrapDelta(m.x - self.x, W);
  return sum / (g.length - 1);
}

class Animal {
  constructor(o) {
    this.kind = o.kind;
    this.x = o.x;
    this.prevX = o.x;
    this.depth = o.depth;          // 0 = far, 1 = near (slightly changes size and ground line)
    this.group = o.group || [this];
    this.halfWidth = o.halfWidth;  // in units
    this.scale = o.scale;
    this.gait = o.gait;            // leg-cycle speed factor
    this.baseSpeed = o.speed;      // walking speed in units / s
    this.vx = 0;
    this.lift = 0;                 // px above the ground (leopard climbing)
    this.lean = 0;                 // radians (leopard climbing)
    this.facing = 1;
    this.state = 'walk';
    this.timer = rand(2, 6);
    this.phase = Math.random() * TAU;
    this.panic = false;
  }

  get drawScale() { return this.scale * (0.85 + 0.3 * this.depth); }
  halfPx(u) { return this.halfWidth * this.drawScale * u; }
  setState(state, seconds) { this.state = state; this.timer = seconds; }

  /**
   * Per-frame update:
   *   1. timers + tornado panic check
   *   2. subclass behaviour (think) sets the target velocity
   *   3. panic overrides the velocity: flee away from the tornado
   *   4. integrate, wrap to the left edge when leaving on the right
   */
  update(dt, env) {
    const u = env.u;
    this.timer -= dt;
    this.panic = env.tornadoAlpha > 0.5 && Math.abs(env.tornadoX - this.x) < 20 * u;
    this.prevX = this.x;

    this.think(dt, env);

    if (this.panic && this.state !== 'climb') {
      // Flee away from the tornado; never run off the left edge (turn around instead).
      let dir = this.x >= env.tornadoX ? 1 : -1;
      if (this.x < 0.12 * env.W) dir = 1;
      this.vx = approach(this.vx, dir * this.baseSpeed * u * 2.4, dt * 12 * u);
    }

    // Gait animation advances with actual speed (standing animals stop stepping).
    const rate = Math.abs(this.vx) / Math.max(1e-3, this.baseSpeed * u);
    this.phase += dt * this.gait * Math.min(1.6, rate);

    this.x += this.vx * dt;
    if (this.vx > 0.5) this.facing = 1;
    else if (this.vx < -0.5) this.facing = -1;

    // Wrap: leaving on the right → reappear just off the left edge.
    const margin = 12 * u;
    if (this.x > env.W + margin) this.x = -margin;
  }

  /** Subclass hook: decide state transitions and set this.vx. */
  think() {}

  /** Draw in unit space: feet at (0,0), the body extends toward negative y. */
  draw(ctx, env) {
    const s = env.u * this.drawScale;
    const footY = env.groundY + (this.depth - 0.5) * env.H * 0.06;

    // The shadow stays on the grass even while the animal is lifted (climbing).
    ctx.fillStyle = 'rgba(20,12,4,0.28)';
    ctx.beginPath();
    ctx.ellipse(this.x, footY, this.halfWidth * s * 0.95, 0.6 * s, 0, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(this.x, footY - this.lift);
    ctx.rotate(this.lean);
    ctx.scale(this.facing * s, s);
    this.drawBody(ctx);
    ctx.restore();
  }

  drawBody() {}
}

/* ---------------------------------------------------------------- LION --
   Habits: moves as a pride (cohesion toward the group centre), walks slowly,
   often rests. Resting becomes more likely in heat, storms and during the
   dry season. Only the male has a mane. */
class Lion extends Animal {
  constructor(x, depth, male, group) {
    super({ kind: 'lion', x, depth, group, halfWidth: 3.3, scale: 1.0, gait: 7, speed: 4.2 });
    this.male = male;
    this.setState('walk', rand(5, 10));
  }

  think(dt, env) {
    const u = env.u, fx = env.weatherFx, sf = env.seasonFx;

    if (this.state === 'rest') {
      this.vx = approach(this.vx, 0, dt * 6 * u);
      if (this.timer <= 0) this.setState('walk', rand(6, 12));
      return;
    }

    // Pride cohesion: a lion ahead of or behind the pride adjusts its speed.
    // Dry season and storms make the pride cluster more tightly (stronger k).
    const offU = groupOffset(this, env.W) / u;
    const k = 0.18 * fx.cluster * sf.cluster;
    const target = (this.baseSpeed * fx.speed * sf.speed
      + clamp(offU * k, -this.baseSpeed * 0.8, this.baseSpeed * 0.8)) * u;
    this.vx = approach(this.vx, target, dt * 4 * u);

    if (this.timer <= 0) {
      // Rest probability scales with weather and season (lions rest a lot in heat and rain).
      if (chance(Math.min(0.8, 0.45 * fx.rest * sf.rest))) this.setState('rest', rand(4, 8));
      else this.setState('walk', rand(5, 10));
    }
  }

  drawBody(ctx) {
    const lying = this.state === 'rest';
    const BODY = '#c99a4e', SHADE = '#94642b', MANE = '#5a3412', NOSE = '#2b1a0a';
    ctx.lineCap = 'round';

    if (!lying) {                                        // legs (diagonal gait)
      const s = Math.sin(this.phase);
      ctx.strokeStyle = SHADE;
      ctx.lineWidth = 0.7;
      for (const [lx, k] of [[-2.1, s], [-1.2, -s], [1.2, -s], [2.1, s]]) {
        ctx.beginPath();
        ctx.moveTo(lx, -2.0);
        ctx.lineTo(lx + k * 0.8, 0);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = SHADE;                             // tail
    ctx.lineWidth = 0.4;
    ctx.beginPath();
    ctx.moveTo(-2.8, lying ? -1.4 : -2.6);
    ctx.quadraticCurveTo(-4.6, lying ? -1.0 : -2.8, -4.3, lying ? -0.2 : -1.2);
    ctx.stroke();

    ctx.fillStyle = BODY;                                // torso
    ctx.beginPath();
    if (lying) ctx.ellipse(0, -1.1, 3.0, 1.1, 0, 0, TAU);
    else ctx.ellipse(0, -2.5, 3.0, 1.5, 0, 0, TAU);
    ctx.fill();

    const hx = 3.1, hy = lying ? -1.5 : -3.7;
    if (this.male) {                                     // mane
      ctx.fillStyle = MANE;
      ctx.beginPath();
      ctx.arc(hx - 0.4, hy, 1.75, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = BODY;                                // head, ear, nose, eye
    ctx.beginPath();
    ctx.arc(hx, hy, 1.1, 0, TAU);
    ctx.fill();
    ctx.fillStyle = SHADE;
    ctx.beginPath();
    ctx.arc(hx - 0.6, hy - 0.9, 0.38, 0, TAU);
    ctx.fill();
    ctx.fillStyle = NOSE;
    ctx.beginPath();
    ctx.arc(hx + 0.95, hy + 0.15, 0.25, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff1b8';
    ctx.beginPath();
    ctx.arc(hx + 0.4, hy - 0.3, 0.2, 0, TAU);
    ctx.fill();
  }
}

/* ------------------------------------------------------------ ELEPHANT --
   Habits: slow herd walk with cohesion. Crossing the waterhole gives a chance
   to drink (more likely in the dry season). Now and then it lifts its trunk
   and trumpets. Elephants are the largest and slowest animals. */
class Elephant extends Animal {
  constructor(x, depth, group) {
    super({ kind: 'elephant', x, depth, group, halfWidth: 5.2, scale: 1.0, gait: 3.2, speed: 2.4 });
    this.trunk = 0;    // 0 = hanging forward, 1 = dipped into the water
    this.trumpet = 0;  // 0 = normal, 1 = trunk raised
    this.setState('walk', rand(6, 12));
  }

  think(dt, env) {
    const u = env.u, fx = env.weatherFx, sf = env.seasonFx;

    if (this.state === 'drink') {                        // stand still, trunk in the water
      this.vx = approach(this.vx, 0, dt * 8 * u);
      this.trunk = approach(this.trunk, 1, dt * 1.2);
      if (this.timer <= 0) this.setState('walk', rand(8, 14));
      return;
    }
    if (this.state === 'trumpet') {                      // raise the trunk, keep moving slowly
      this.vx = approach(this.vx, this.baseSpeed * 0.25 * u, dt * 4 * u);
      this.trumpet = approach(this.trumpet, 1, dt * 4);
      if (this.timer <= 0) this.setState('walk', rand(6, 12));
      return;
    }

    this.trunk = approach(this.trunk, 0, dt * 1.5);
    this.trumpet = approach(this.trumpet, 0, dt * 3);

    // WATERHOLE CHECK: did this step cross the waterhole? Then maybe stop and drink.
    const nextX = this.x + this.vx * dt;
    if (this.x < env.waterX && nextX >= env.waterX && chance(Math.min(0.9, 0.6 * sf.drink))) {
      this.setState('drink', rand(3, 5));
      return;
    }

    // Herd cohesion, same pattern as lions but with a smaller gain (elephants stay loose).
    const offU = groupOffset(this, env.W) / u;
    const k = 0.12 * fx.cluster * sf.cluster;
    const target = (this.baseSpeed * fx.speed * sf.speed
      + clamp(offU * k, -this.baseSpeed * 0.8, this.baseSpeed * 0.8)) * u;
    this.vx = approach(this.vx, target, dt * 2 * u);

    if (this.timer <= 0) {
      if (chance(0.35)) this.setState('trumpet', rand(1.0, 1.6));
      else this.setState('walk', rand(6, 12));
    }
  }

  drawBody(ctx) {
    const BODY = '#8d9099', DARK = '#5b5e67', LIGHT = '#a9adb6';
    const walking = this.state === 'walk' || this.state === 'trumpet';
    const s = walking ? Math.sin(this.phase) : 0;
    ctx.lineCap = 'round';

    ctx.strokeStyle = DARK;                              // legs
    ctx.lineWidth = 1.2;
    for (const [lx, k] of [[-2.9, s], [-1.3, -s], [1.5, -s], [3.0, s]]) {
      ctx.beginPath();
      ctx.moveTo(lx, -3.0);
      ctx.lineTo(lx + k * 0.6, 0);
      ctx.stroke();
    }

    ctx.lineWidth = 0.4;                                 // tail
    ctx.beginPath();
    ctx.moveTo(-4.1, -6.4);
    ctx.quadraticCurveTo(-5.4, -5.0, -4.9, -2.6);
    ctx.stroke();

    ctx.fillStyle = BODY;                                // body + back highlight
    ctx.beginPath();
    ctx.ellipse(0, -5.6, 4.4, 3.0, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = LIGHT;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.ellipse(-0.6, -7.4, 3.0, 0.9, 0, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = BODY;                                // head
    ctx.beginPath();
    ctx.ellipse(4.7, -7.0, 2.2, 2.5, 0.15, 0, TAU);
    ctx.fill();
    ctx.fillStyle = DARK;                                // large ear
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.ellipse(3.3, -6.4, 2.0, 2.8, -0.2, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Trunk: the tip height is driven by the drink state (lowered) and trumpet state (raised).
    let tipY = lerp(-3.2, 0.3, this.trunk);
    tipY = lerp(tipY, -11.5, this.trumpet);
    const tipX = 7.6;
    ctx.strokeStyle = DARK;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(6.4, -6.2);
    ctx.quadraticCurveTo(8.4, (-6.2 + tipY) / 2, tipX, tipY);
    ctx.stroke();

    ctx.strokeStyle = '#f5efdc';                         // tusk
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.moveTo(6.2, -5.4);
    ctx.quadraticCurveTo(7.8, -5.0, 7.2, -3.6);
    ctx.stroke();

    ctx.fillStyle = '#1d1d22';                           // eye
    ctx.beginPath();
    ctx.arc(5.2, -7.6, 0.24, 0, TAU);
    ctx.fill();
  }
}

/* ------------------------------------------------------------- LEOPARD --
   Habits: solitary and fast. Alternates sneaking (slow, crouched) and short
   dashes. Hides when rain or storms come. Passing a tree gives a chance to
   climb: rise → perch → descend, animated vertically. */
class Leopard extends Animal {
  constructor(x, depth) {
    super({ kind: 'leopard', x, depth, halfWidth: 3.2, scale: 0.85, gait: 12, speed: 3.4 });
    this.climbTree = null;
    this.climbPhase = 0;   // 0 rise, 1 perch, 2 descend
    this.climbT = 0;
    this.setState('sneak', rand(2, 4));
  }

  think(dt, env) {
    const u = env.u, fx = env.weatherFx, sf = env.seasonFx;

    if (this.state === 'climb') { this.climb(dt, env); return; }

    if (this.state === 'hide') {                         // lies low, nearly still
      this.vx = approach(this.vx, 0, dt * 10 * u);
      if (this.timer <= 0) this.chooseNext(env);
      return;
    }

    const cruise = (this.state === 'dash' ? 15 : this.baseSpeed) * fx.speed * sf.speed * u;
    this.vx = approach(this.vx, cruise, dt * 20 * u);

    // TREE CHECK: did this step cross a tree trunk? Then maybe climb it.
    const nextX = this.x + this.vx * dt;
    for (const t of env.trees) {
      if (this.x < t.x && nextX >= t.x && chance(0.5)) {
        this.startClimb(t);
        return;
      }
    }

    if (this.timer <= 0) this.chooseNext(env);
  }

  chooseNext(env) {
    const fx = env.weatherFx, sf = env.seasonFx;
    if (chance(Math.min(0.5, 0.18 * fx.rest * sf.rest))) this.setState('hide', rand(3, 5));
    else if (this.state === 'sneak' && chance(0.65)) this.setState('dash', rand(1.0, 2.0));
    else this.setState('sneak', rand(2, 4));
  }

  startClimb(tree) {
    this.state = 'climb';
    this.climbTree = tree;
    this.climbPhase = 0;
    this.climbT = 0;
    this.vx = 0;
  }

  /**
   * CLIMB ANIMATION (simple vertical motion):
   *   phase 0 rise    1.4 s  — lift eases from the ground up to the branch (smoothstep)
   *   phase 1 perch   3.0 s  — rests on the branch, leaning into the trunk
   *   phase 2 descend 1.2 s  — lowers back to the ground, then resumes sneaking
   * The lean angle follows the height, so the body tilts as it climbs.
   */
  climb(dt, env) {
    const u = env.u, tree = this.climbTree, h = tree.height * u;
    this.vx = 0;
    // Stay on the trunk's side, just a little to the right, so we don't re-trigger the same tree.
    this.x += (tree.x + 1.2 * u - this.x) * Math.min(1, dt * 6);

    if (this.climbPhase === 0) {
      this.climbT = Math.min(1, this.climbT + dt / 1.4);
      this.lift = h * smoothstep(this.climbT);
      if (this.climbT >= 1) { this.climbPhase = 1; this.climbT = 0; }
    } else if (this.climbPhase === 1) {
      this.climbT += dt / 3;
      this.lift = h;
      if (this.climbT >= 1) { this.climbPhase = 2; this.climbT = 0; }
    } else {
      this.climbT = Math.min(1, this.climbT + dt / 1.2);
      this.lift = h * (1 - smoothstep(this.climbT));
      if (this.climbT >= 1) {
        this.lift = 0;
        this.lean = 0;
        this.climbTree = null;
        this.setState('sneak', rand(2, 3));
        return;
      }
    }
    this.lean = -1.15 * smoothstep(this.lift / h);
  }

  drawBody(ctx) {
    const BODY = '#e2a444', SPOT = '#4e2c10', LEG = '#b57a2a';
    const crouch = (this.state === 'sneak' || this.state === 'hide') ? 0.4 : 0;
    const s = this.state === 'dash' ? Math.sin(this.phase) : 0;
    ctx.lineCap = 'round';

    ctx.strokeStyle = LEG;                               // legs
    ctx.lineWidth = 0.45;
    for (const [lx, k] of [[-1.8, s], [-1.1, -s], [1.1, -s], [1.8, s]]) {
      ctx.beginPath();
      ctx.moveTo(lx, -1.3 + crouch * 0.6);
      ctx.lineTo(lx + k * 0.9, 0);
      ctx.stroke();
    }

    ctx.strokeStyle = BODY;                              // tail
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.moveTo(-2.4, -2.0 + crouch * 0.4);
    ctx.bezierCurveTo(-4.0, -2.6, -4.8, -1.0, -5.6, -1.8 + crouch * 0.2);
    ctx.stroke();

    const by = -1.9 + crouch * 0.45;                     // torso
    ctx.fillStyle = BODY;
    ctx.beginPath();
    ctx.ellipse(0, by, 2.8, 1.0 - crouch * 0.15, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = SPOT;                                // rosettes
    for (const [rx, ry, rr] of [[-1.8, -0.2, 0.28], [-0.6, -0.4, 0.26], [0.5, -0.1, 0.28],
      [1.6, -0.3, 0.24], [-1.1, 0.35, 0.22], [0.2, 0.4, 0.24]]) {
      ctx.beginPath();
      ctx.arc(rx, by + ry, rr, 0, TAU);
      ctx.fill();
    }

    const hx = 2.9, hy = by - 0.7 - crouch * 0.2;        // head
    ctx.fillStyle = BODY;
    ctx.beginPath();
    ctx.arc(hx, hy, 0.85, 0, TAU);
    ctx.fill();
    ctx.fillStyle = SPOT;
    ctx.beginPath();
    ctx.arc(hx - 0.4, hy - 0.7, 0.2, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hx + 0.4, hy - 0.2, 0.14, 0, TAU);
    ctx.fill();
  }
}

/** Build the starting wildlife: 3 lions (pride), 3 elephants (herd), 2 leopards (solitary). */
function createWildlife(W) {
  const lions = [], herd = [], leopards = [];
  for (let i = 0; i < 3; i++) lions.push(new Lion(W * (0.05 + i * 0.035), rand(0.25, 0.55), i === 0, lions));
  for (let i = 0; i < 3; i++) herd.push(new Elephant(W * (0.18 + i * 0.045), rand(0.55, 0.8), herd));
  for (let i = 0; i < 2; i++) leopards.push(new Leopard(W * (0.42 + i * 0.36), rand(0.6, 0.9)));
  return [...lions, ...herd, ...leopards];
}
