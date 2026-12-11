'use strict';
/* ============================================================
 * weather.js — shared utils, Object Pool, ParticleSystem,
 * SeasonManager, WeatherManager, LightningSystem, Tornado
 * ============================================================ */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
// mix two [r,g,b] colors
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const shade = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
const rgb = (c, al = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${al})`;
// frame-rate independent exponential smoothing factor
const smooth = (dt, rate) => 1 - Math.exp(-dt * rate);

/* ============================================================
 * Object Pool — every particle object is pre-allocated once at
 * startup. acquire() pops from the free list; when the pool is
 * exhausted it returns null and the spawner simply skips that
 * particle. release() pushes the object back. The app therefore
 * NEVER allocates particle objects after init → zero GC churn
 * and a hard upper bound on memory, no matter how many times
 * the weather is switched or how long the page runs.
 * ============================================================ */
class Pool {
  constructor(factory, size) {
    this.size = size;
    this.free = [];
    for (let i = 0; i < size; i++) this.free.push(factory());
  }
  acquire() { return this.free.length ? this.free.pop() : null; }
  release(o) { this.free.push(o); }
}

/* particle type ids */
const P_RAIN = 1, P_SNOW = 2, P_SPLASH = 3, P_DEBRIS = 4, P_DUST = 5;

class ParticleSystem {
  constructor(max = 1500) {
    this.max = max;
    this.pool = new Pool(() => ({
      type: 0, x: 0, y: 0, vx: 0, vy: 0,
      life: 0, age: 0, size: 1, phase: 0,
      ang: 0, h: 0, alt: 0
    }), max);
    this.active = [];
  }

  spawn(type, init) {
    const p = this.pool.acquire();
    if (!p) return null;               // pool exhausted → skip (no allocation)
    p.type = type; p.age = 0; p.life = 1; p.phase = rand(TAU);
    Object.assign(p, init);
    this.active.push(p);
    return p;
  }

  /* release with swap-remove (O(1), keeps array dense) */
  kill(i) {
    const a = this.active;
    this.pool.release(a[i]);
    a[i] = a[a.length - 1];
    a.pop();
  }

  update(dt, world) {
    const a = this.active;
    const g = world.groundY;
    for (let i = a.length - 1; i >= 0; i--) {
      const p = a[i];
      p.age += dt;
      let dead = false;
      switch (p.type) {

        case P_RAIN:
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.y >= p.alt) {
            world.wet = Math.min(1, world.wet + 0.0022);   // puddles grow
            // small splash crown (only if pool has headroom)
            if (this.pool.free.length > 60 && Math.random() < 0.5) {
              this.spawn(P_SPLASH, {
                x: p.x, y: p.alt, life: 0.3,
                vx: rand(-45, 45), vy: rand(-110, -40)
              });
            }
            dead = true;
          }
          break;

        case P_SNOW:
          p.phase += dt * 1.8;
          p.x += (p.vx + Math.sin(p.phase) * 16) * dt;
          p.y += p.vy * dt;
          if (p.y >= p.alt) {
            world.snowCover = Math.min(1, world.snowCover + 0.0016);
            dead = true;
          }
          break;

        case P_SPLASH:
          p.vy += 620 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.age >= p.life) dead = true;
          break;

        case P_DEBRIS: {
          // grass / dust flecks sucked up and spun by the tornado funnel
          const t = world.tornado;
          if (!t.visible || p.age >= p.life) { dead = true; break; }
          p.ang += dt * (4.2 + p.size);
          p.h = Math.min(1, p.h + p.vy * dt);        // rise up the funnel
          p.x = t.centerX(p.h) + Math.cos(p.ang) * t.halfW(p.h) * 0.92;
          p.y = g - p.h * t.height();
          break;
        }

        case P_DUST:
          p.x += p.vx * dt;
          p.y += (p.vy + Math.sin(p.phase + p.age * 2.2) * 9) * dt;
          if (p.age >= p.life || p.x > world.W + 30) dead = true;
          break;

        default:
          dead = true;
      }
      // safety: anything that escapes the canvas is recycled
      if (!dead && (p.y > world.H + 60 || p.x < -260 || p.x > world.W + 260)) dead = true;
      if (dead) this.kill(i);
    }
  }

  /* draw in batched passes (one path per type) to minimise state changes */
  draw(ctx, world) {
    const a = this.active;
    const windLean = world.weather.p.wind * 0.06;

    // rain streaks — single stroked path
    ctx.beginPath();
    for (const p of a) if (p.type === P_RAIN) {
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + windLean, p.y - p.size);
    }
    ctx.strokeStyle = 'rgba(188,210,238,0.55)';
    ctx.lineWidth = Math.max(1, world.unit);
    ctx.stroke();

    // splashes
    ctx.beginPath();
    for (const p of a) if (p.type === P_SPLASH) {
      ctx.moveTo(p.x + 1.3, p.y);
      ctx.arc(p.x, p.y, 1.3, 0, TAU);
    }
    ctx.fillStyle = 'rgba(205,225,245,0.5)';
    ctx.fill();

    // snow
    ctx.beginPath();
    for (const p of a) if (p.type === P_SNOW) {
      ctx.moveTo(p.x + p.size, p.y);
      ctx.arc(p.x, p.y, p.size, 0, TAU);
    }
    ctx.fillStyle = 'rgba(250,252,255,0.9)';
    ctx.fill();

    // dust motes
    ctx.beginPath();
    for (const p of a) if (p.type === P_DUST) {
      const r = p.size * (1 - p.age / p.life * 0.5);
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, TAU);
    }
    ctx.fillStyle = 'rgba(205,180,130,0.22)';
    ctx.fill();

    // tornado debris
    ctx.fillStyle = 'rgba(146,128,78,0.8)';
    for (const p of a) if (p.type === P_DEBRIS) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.ang);
      ctx.fillRect(-p.size, -p.size * 0.35, p.size * 2, p.size * 0.7);
      ctx.restore();
    }
  }
}

/* ============================================================
 * SeasonManager — Dry ↔ Wet, auto-rotates every 60 s, manual
 * toggle restarts the timer. `mix` (0 = dry … 1 = wet) is the
 * single value the whole app reads; it eases exponentially so
 * SEASON TRANSITIONS (sky tint, grass colour, waterhole size,
 * animal behaviour) all glide over ~3 s instead of snapping.
 * ============================================================ */
class SeasonManager {
  constructor() {
    this.current = 'dry';
    this.mix = 0;          // eased 0..1
    this.timer = 60;
  }
  toggle() {
    this.current = this.current === 'dry' ? 'wet' : 'dry';
    this.timer = 60;
  }
  update(dt) {
    this.timer -= dt;
    if (this.timer <= 0) this.toggle();
    const target = this.current === 'wet' ? 1 : 0;
    this.mix += (target - this.mix) * smooth(dt, 1.1);
  }
}

/* ============================================================
 * WeatherManager — a parameter table per weather; every frame
 * the live parameter set `p` is exponentially eased toward the
 * target, so switching weather cross-fades sky colour, light,
 * cloud cover, precipitation rate, wind AND the behaviour
 * multipliers (spd / rest / group) that drive the animals.
 * ============================================================ */
const WEATHERS = {
  //        sky top          sky horizon       light clouds rain snow wind dust  spd  rest group
  sunny:   { sky0: [ 96, 170, 228], sky1: [214, 232, 240], light: 1.00, clouds: 0.22, rain: 0,   snow: 0,   wind: 14,  dust: 5,  spd: 1.00, rest: 1.0,  group: 1.00 },
  rain:    { sky0: [ 88, 108, 136], sky1: [172, 186, 198], light: 0.74, clouds: 0.70, rain: 150, snow: 0,   wind: 55,  dust: 0,  spd: 1.12, rest: 0.55, group: 1.05 },
  heavy:   { sky0: [ 54,  68,  92], sky1: [124, 138, 154], light: 0.55, clouds: 0.95, rain: 430, snow: 0,   wind: 115, dust: 0,  spd: 0.78, rest: 1.50, group: 0.80 },
  snow:    { sky0: [148, 166, 188], sky1: [224, 230, 238], light: 0.85, clouds: 0.80, rain: 0,   snow: 120, wind: 26,  dust: 0,  spd: 0.58, rest: 1.90, group: 0.60 },
  storm:   { sky0: [ 36,  42,  62], sky1: [ 92, 100, 120], light: 0.42, clouds: 1.00, rain: 300, snow: 0,   wind: 150, dust: 0,  spd: 1.30, rest: 0.12, group: 0.80 },
  tornado: { sky0: [ 76,  76,  58], sky1: [152, 142, 112], light: 0.60, clouds: 0.90, rain: 0,   snow: 0,   wind: 190, dust: 36, spd: 1.45, rest: 0.05, group: 0.90 },
};
const WEATHER_NAMES = Object.keys(WEATHERS);

class WeatherManager {
  constructor() {
    this.name = 'sunny';
    // live (eased) parameter set — starts as a copy of sunny
    const w = WEATHERS.sunny;
    this.p = {
      sky0: w.sky0.slice(), sky1: w.sky1.slice(),
      light: w.light, clouds: w.clouds, rain: w.rain, snow: w.snow,
      wind: w.wind, dust: w.dust, spd: w.spd, rest: w.rest, group: w.group
    };
  }

  set(name) { if (WEATHERS[name]) this.name = name; }

  /* target params, adjusted by the season:
   * - wet season boosts rainfall, dry season suppresses snow
   *   (snow "availability" shrinks in the wet season — it melts)
   * - dry season warms the horizon with an amber haze           */
  target(seasonMix) {
    const w = WEATHERS[this.name];
    const dry = 1 - seasonMix;
    return {
      sky0: mix3(w.sky0, [226, 196, 142], dry * 0.12),
      sky1: mix3(w.sky1, [238, 206, 150], dry * 0.22),
      light: w.light,
      clouds: clamp(w.clouds + seasonMix * 0.08, 0, 1),
      rain: w.rain * (0.72 + seasonMix * 0.55),
      snow: w.snow * (1 - seasonMix * 0.6),
      wind: w.wind, dust: w.dust * (0.5 + dry),
      spd: w.spd, rest: w.rest, group: w.group
    };
  }

  update(dt, seasonMix) {
    const t = this.target(seasonMix);
    const k = smooth(dt, 1.5);               // ~0.7 s half-life cross-fade
    const p = this.p;
    p.sky0 = mix3(p.sky0, t.sky0, k);
    p.sky1 = mix3(p.sky1, t.sky1, k);
    for (const f of ['light', 'clouds', 'rain', 'snow', 'wind', 'dust', 'spd', 'rest', 'group']) {
      p[f] = lerp(p[f], t[f], k);
    }
  }
}

/* ============================================================
 * LightningSystem — bolts + screen flash.
 *
 * SAFE-ZONE ALGORITHM (lightning must NEVER hit an animal):
 *  1. For every animal build a forbidden x-interval
 *     [x − MARGIN, x + MARGIN] from its LIVE position
 *     (recomputed at the instant of each strike).
 *  2. Sort intervals and merge overlaps.
 *  3. The complement of the merged set inside the visible
 *     strip [pad, W − pad] is the list of SAFE GAPS.
 *  4. Discard gaps narrower than MIN_GAP, then pick a gap with
 *     probability proportional to its width and strike at a
 *     random x inside it (inset from both edges).
 *  5. If no safe gap exists (animals cover the screen) the
 *     strike is skipped entirely — safety beats spectacle.
 * ============================================================ */
class LightningSystem {
  constructor() {
    this.bolts = [];       // {pts:[[x,y]...], branch:[[x,y]...], t, max}
    this.flash = 0;
    this.timer = rand(1.5, 3.5);
  }

  findSafeX(world) {
    const u = world.unit;
    const MARGIN = 95 * u;           // keep-away radius around each animal
    const MIN_GAP = 46 * u;          // a gap must be wide enough to be safe
    const pad = 12;

    // 1. forbidden intervals from live animal positions
    const ivs = world.animals
      .map(a => [a.x - MARGIN, a.x + MARGIN])
      .sort((p, q) => p[0] - q[0]);

    // 2. merge overlapping intervals
    const merged = [];
    for (const iv of ivs) {
      const last = merged[merged.length - 1];
      if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
      else merged.push([iv[0], iv[1]]);
    }

    // 3. complement → safe gaps
    const gaps = [];
    let cursor = pad;
    for (const [a, b] of merged) {
      if (a > cursor) gaps.push([cursor, Math.min(a, world.W - pad)]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < world.W - pad) gaps.push([cursor, world.W - pad]);

    // 4. keep only comfortably wide gaps
    const valid = gaps.filter(g => g[1] - g[0] >= MIN_GAP);
    if (!valid.length) return null;  // 5. no safe spot → skip strike

    // pick a gap weighted by width
    const total = valid.reduce((s, g) => s + (g[1] - g[0]), 0);
    let r = Math.random() * total;
    for (const [a, b] of valid) {
      const w = b - a;
      if (r <= w) {
        const inset = Math.min(w * 0.25, 20 * u);
        return rand(a + inset, b - inset);
      }
      r -= w;
    }
    return null;
  }

  strike(world) {
    const x = this.findSafeX(world);
    if (x === null) return;                       // never endanger an animal
    const pts = [];
    const steps = 9 + (Math.random() * 4 | 0);
    const stepY = (world.groundY + 10) / steps;
    // the bolt zig-zags, but its cumulative wander is clamped and tapers
    // to ZERO at the ground so the strike lands exactly on the safe x
    let wander = 0, py = -10;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const cap = 44 * world.unit * (1 - f);      // shrinking corridor
      wander = clamp(wander + rand(-26, 26) * world.unit, -cap, cap);
      pts.push([x + wander, py]);
      py += stepY * rand(0.8, 1.2);
    }
    pts[pts.length - 1][0] = x;                   // ground contact = safe x
    pts[pts.length - 1][1] = world.groundY;       // ground the bolt
    // one short branch mid-way
    const bi = 3 + (Math.random() * 3 | 0);
    const branch = [[pts[bi][0], pts[bi][1]]];
    let bx = pts[bi][0], by = pts[bi][1];
    for (let i = 0; i < 4; i++) {
      bx += rand(18, 44) * (Math.random() < 0.5 ? -1 : 1) * world.unit * 0.6;
      by += rand(18, 40) * world.unit;
      branch.push([bx, by]);
    }
    this.bolts.push({ pts, branch, t: 0.42, max: 0.42 });
    if (this.bolts.length > 4) this.bolts.shift();  // hard cap, no growth
    this.flash = 1;
  }

  update(dt, world, enabled) {
    this.flash = Math.max(0, this.flash - dt * 3);
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      this.bolts[i].t -= dt;
      if (this.bolts[i].t <= 0) this.bolts.splice(i, 1);
    }
    if (enabled) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = rand(2.2, 6.5);
        this.strike(world);
      }
    }
  }

  draw(ctx) {
    for (const b of this.bolts) {
      const a = clamp(b.t / b.max, 0, 1);
      ctx.save();
      ctx.lineJoin = 'round';
      // outer glow
      ctx.strokeStyle = `rgba(160,190,255,${0.35 * a})`;
      ctx.lineWidth = 7;
      this.path(ctx, b.pts); ctx.stroke();
      // core
      ctx.strokeStyle = `rgba(255,255,245,${0.95 * a})`;
      ctx.lineWidth = 2.2;
      this.path(ctx, b.pts); ctx.stroke();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = `rgba(230,240,255,${0.8 * a})`;
      this.path(ctx, b.branch); ctx.stroke();
      ctx.restore();
    }
  }

  path(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  }
}

/* ============================================================
 * Tornado — a swaying funnel that CHASES the nearest animal:
 * every frame it finds the animal with the smallest horizontal
 * distance and drifts toward it, but its top speed is tuned
 * BELOW the slowest fleeing animal (animals also get a fear
 * boost, see Animal.updateFear), so it menaces without ever
 * catching anyone. Strength eases in/out for smooth appearance.
 * ============================================================ */
class Tornado {
  constructor() {
    this.x = -200;
    this.strength = 0;     // eased 0..1
    this.visible = false;
    this.phase = 0;
    this.spawnAcc = 0;
    this.world = null;
  }

  height() { return this.world ? this.world.groundY * 0.88 : 0; }

  /* funnel centreline sways with height f (0 = ground, 1 = top) */
  centerX(f) {
    return this.x + Math.sin(this.phase * 1.25 + f * 4.2) * 26 * f * (this.world ? this.world.unit : 1);
  }
  halfW(f) {
    const u = this.world ? this.world.unit : 1;
    return lerp(9, 86, Math.pow(f, 1.25)) * u * (0.35 + 0.65 * this.strength);
  }

  update(dt, world, enabled) {
    this.world = world;
    if (enabled && this.strength < 0.02) this.x = -120;   // enter from the left
    this.strength += ((enabled ? 1 : 0) - this.strength) * smooth(dt, 1.4);
    this.visible = this.strength > 0.02;
    if (!this.visible) return;
    this.phase += dt * 3.1;

    // --- CHASE: head for the nearest animal, slower than it can flee ---
    let best = null, bestD = Infinity;
    for (const a of world.animals) {
      const d = Math.abs(a.x - this.x);
      if (d < bestD) { bestD = d; best = a; }
    }
    if (best) {
      const chaseSpeed = 30 * world.unit * this.strength;   // deliberately slow
      const dir = Math.sign(best.x - this.x) || 1;
      this.x += dir * Math.min(chaseSpeed * dt, Math.abs(best.x - this.x));
    }
    this.x = clamp(this.x, -140, world.W + 140);

    // --- secondary effect: pick up grass/dust debris ---
    this.spawnAcc += dt * 26 * this.strength;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      world.particles.spawn(P_DEBRIS, {
        x: this.x, y: world.groundY, h: rand(0, 0.15),
        vy: rand(0.25, 0.6), life: rand(1.6, 3.2),
        size: rand(1.5, 4) * world.unit, ang: rand(TAU)
      });
    }
  }

  draw(ctx, world) {
    if (!this.visible) return;
    const H = this.height();
    const slices = 16;
    ctx.save();
    for (let i = 0; i < slices; i++) {
      const f = i / (slices - 1);
      const cx = this.centerX(f);
      const cy = world.groundY - f * H;
      const hw = this.halfW(f);
      const wob = Math.sin(this.phase * 2.1 + i * 1.4) * hw * 0.12;
      const al = (0.32 - f * 0.1) * this.strength;
      ctx.beginPath();
      ctx.ellipse(cx + wob, cy, hw, Math.max(3, hw * 0.24), 0, 0, TAU);
      ctx.fillStyle = `rgba(96,92,84,${al})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(140,134,120,${al * 0.9})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    // dust skirt at ground contact
    ctx.beginPath();
    ctx.ellipse(this.x, world.groundY, this.halfW(0) * 3.2, 7 * world.unit, 0, 0, TAU);
    ctx.fillStyle = `rgba(150,130,92,${0.3 * this.strength})`;
    ctx.fill();
    ctx.restore();
  }
}
