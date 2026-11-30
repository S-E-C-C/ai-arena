'use strict';
/* weather.js — seasons, weather rules, lightning safe-zone, tornado chase. */

const SEASON_DURATION = 60; // seconds between automatic season rotations

/* Season modifiers for animal behaviour. Dry season → more clustering and drinking; wet season → livelier. */
const SEASON_FX = Object.freeze({
  dry: Object.freeze({ id: 'dry', label: 'Dry Season', speed: 0.92, rest: 1.25, cluster: 1.35, drink: 1.5 }),
  wet: Object.freeze({ id: 'wet', label: 'Wet Season', speed: 1.12, rest: 0.8, cluster: 0.85, drink: 0.7 }),
});

/* Availability: which seasons each weather may occur in. Manual selection is disabled otherwise. */
const WEATHER_DEFS = Object.freeze([
  { id: 'sunny', label: 'Sunny', icon: '☀️', seasons: ['dry', 'wet'] },
  { id: 'rain', label: 'Rain', icon: '🌦️', seasons: ['dry', 'wet'] },
  { id: 'heavyRain', label: 'Heavy Rain', icon: '🌧️', seasons: ['wet'] },
  { id: 'snow', label: 'Snow', icon: '❄️', seasons: ['dry'] },           // rare: dry season only
  { id: 'thunderstorm', label: 'Thunderstorm', icon: '⛈️', seasons: ['wet'] },
  { id: 'tornado', label: 'Tornado', icon: '🌪️', seasons: ['dry', 'wet'] },
]);

const FX_DEFAULT = {
  dark: 0,        // sky darkening 0..1
  rainRate: 0, snowRate: 0, moteRate: 0, dustRate: 0,   // particles per second
  wind: 0.05,     // slant of rain/snow
  puddle: 0,      // target puddle fill 0..1
  mist: false, snowCover: false, lightning: false, tornado: false,
  speed: 1, rest: 1, cluster: 1,  // animal behaviour multipliers
};
function makeFx(o) { return Object.freeze(Object.assign({}, FX_DEFAULT, o)); }

const WEATHER_FX = Object.freeze({
  sunny: makeFx({ moteRate: 5, wind: 0.05, speed: 1.0, rest: 1.3, cluster: 0.8 }),
  rain: makeFx({ dark: 0.22, rainRate: 170, puddle: 1, wind: 0.12, speed: 0.85, rest: 1.5, cluster: 1.0 }),
  heavyRain: makeFx({ dark: 0.42, rainRate: 480, puddle: 1, mist: true, wind: 0.28, speed: 0.65, rest: 2.0, cluster: 1.3 }),
  snow: makeFx({ dark: 0.16, snowRate: 110, snowCover: true, wind: 0.08, speed: 0.6, rest: 1.8, cluster: 1.4 }),
  thunderstorm: makeFx({ dark: 0.6, rainRate: 560, puddle: 1, mist: true, wind: 0.4, speed: 0.5, rest: 2.2, cluster: 1.6, lightning: true }),
  tornado: makeFx({ dark: 0.3, dustRate: 200, wind: 0.3, speed: 1.15, rest: 0.35, cluster: 1.8, tornado: true }),
});

/* ----------------------------------------------------------- SEASONS -- */
class SeasonManager {
  constructor() {
    this.current = 'dry';
    this.timer = SEASON_DURATION;
    this.blend = 0;               // 0 = dry palette, 1 = wet palette (eased for a smooth transition)
  }

  get fx() { return SEASON_FX[this.current]; }

  /** Manual change. Returns true if the season actually changed. */
  setSeason(id) {
    if (id === this.current || !SEASON_FX[id]) return false;
    this.current = id;
    this.timer = SEASON_DURATION;   // manual switch restarts the 60 s rotation
    return true;
  }

  /** Returns true when the automatic 60 s rotation just fired. */
  update(dt) {
    this.timer -= dt;
    let switched = false;
    if (this.timer <= 0) {
      this.current = this.current === 'dry' ? 'wet' : 'dry';
      this.timer = SEASON_DURATION;
      switched = true;
    }
    // Palette blend glides over ~2.5 s. Animal behaviour switches at once, so only visuals ease.
    this.blend = approach(this.blend, this.current === 'wet' ? 1 : 0, dt / 2.5);
    return switched;
  }
}

/* ----------------------------------------------------------- LIGHTNING -- */
class LightningSystem {
  constructor() {
    this.bolt = null;   // {x, t, jit}
    this.flash = 0;     // sky flash intensity 0..1
  }

  clear() { this.bolt = null; this.flash = 0; }

  /**
   * SAFE-ZONE ALGORITHM (lightning never hits an animal)
   *  1. For each animal, build a "danger" interval on the x axis:
   *       [x - (halfWidth + clearance), x + (halfWidth + clearance)]
   *     clearance = 4 units + |vx| · 0.5 s, the distance it could move while the flash is visible,
   *     so fast leopards get a bigger buffer.
   *  2. Sort the intervals by start and merge the overlaps.
   *  3. The gaps between the merged intervals, inside [0, W], are the safe zones.
   *  4. Pick a gap with probability proportional to its length (wide gaps are favoured),
   *     then a uniform x inside it, at least 1 unit from either edge.
   *  5. Defensive re-check of the chosen x against every animal's current position.
   *  6. If there is no safe gap (a crowded screen), return null: the storm then produces a
   *     cloud-only flash with no bolt. Animals are never struck.
   */
  findSafeX(env) {
    const animals = env.animals, W = env.W, u = env.u;
    const danger = [];
    for (const a of animals) {
      const reach = a.halfPx(u) + 4 * u + Math.abs(a.vx) * 0.5;
      danger.push([a.x - reach, a.x + reach]);
    }
    danger.sort((p, q) => p[0] - q[0]);

    const gaps = [];
    let cursor = 0;
    for (const [s, e] of danger) {
      if (s > cursor) gaps.push([cursor, Math.min(s, W)]);
      if (e > cursor) cursor = e;
      if (cursor >= W) break;
    }
    if (cursor < W) gaps.push([cursor, W]);

    const usable = gaps.filter(([s, e]) => e - s > 2 * u);
    if (usable.length === 0) return null;

    let total = 0;
    for (const [s, e] of usable) total += e - s;
    let r = Math.random() * total;
    let gap = usable[usable.length - 1];
    for (const g of usable) {
      r -= g[1] - g[0];
      if (r <= 0) { gap = g; break; }
    }
    const x = rand(gap[0] + u, gap[1] - u);

    for (const a of animals) {
      const reach = a.halfPx(u) + 4 * u + Math.abs(a.vx) * 0.5;
      if (Math.abs(x - a.x) <= reach) return null;
    }
    return x;
  }

  strike(env) {
    const x = this.findSafeX(env);
    if (x === null) {
      this.bolt = null;
      this.flash = 0.7;          // cloud-to-cloud flash only
      return false;
    }
    const jit = [];
    for (let i = 0; i < 10; i++) jit.push(i === 0 || i === 9 ? 0 : rand(-1.4, 1.4));
    this.bolt = { x, t: 0.35, jit };
    this.flash = 1;
    return true;
  }

  update(dt) {
    if (this.bolt) {
      this.bolt.t -= dt;
      if (this.bolt.t <= 0) this.bolt = null;
    }
    this.flash = Math.max(0, this.flash - dt * 1.8);
  }

  draw(ctx, env) {
    const b = this.bolt;
    if (!b) return;
    const u = env.u, a = clamp(b.t / 0.35, 0, 1), n = b.jit.length;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(b.x, 0);
    for (let i = 1; i < n; i++) ctx.lineTo(b.x + b.jit[i] * u, env.groundY * i / (n - 1));
    ctx.strokeStyle = `rgba(190,210,255,${(0.35 * a).toFixed(3)})`;
    ctx.lineWidth = 6 * u * a;
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    ctx.lineWidth = 1.2 * u * a + 0.5;
    ctx.stroke();
    ctx.restore();
  }
}

/* ------------------------------------------------------------- TORNADO -- */
class Tornado {
  constructor() {
    this.x = 0; this.vx = 0;
    this.active = false;
    this.alpha = 0;        // fade in/out
    this.height = 0;
    this.target = null;
    this.phase = 0;
    this.debrisAcc = 0;
    this.placed = false;
  }

  setActive(on) {
    this.active = on;
    if (on) this.placed = false;
  }

  /**
   * CHASE ALGORITHM
   *  - Each frame, find the nearest animal (the prey) by screen x distance.
   *  - Steer toward it at 3.2 units/s. That is slower than the lion walk (4.2) and
   *    much slower than a leopard dash (15). Animals can outrun it by panicking.
   *  - Within 8 units of the prey the tornado slows to 30%, so it lingers over its target.
   *  - Velocity eases toward the desired value (inertia), so it never snaps.
   *  - Debris spirals up around the funnel (see ParticleSystem DEBRIS).
   */
  update(dt, env, P) {
    const u = env.u, W = env.W;
    this.alpha = approach(this.alpha, this.active ? 1 : 0, dt * 0.7);
    this.phase += dt * 3;
    this.height = 26 * u;

    if (this.alpha <= 0.001) {
      P.vortex = null;
      this.target = null;
      return;
    }
    if (!this.placed) { this.x = W * 0.15; this.placed = true; }

    let best = null, bestD = Infinity;
    for (const a of env.animals) {
      const d = Math.abs(a.x - this.x);
      if (d < bestD) { bestD = d; best = a; }
    }
    this.target = best;

    let desired;
    if (best) {
      const near = bestD < 8 * u;
      desired = Math.sign(best.x - this.x) * 3.2 * u * (near ? 0.3 : 1);
    } else {
      desired = (W * 0.5 - this.x) * 0.2;   // nothing to chase → drift to centre
    }
    this.vx = approach(this.vx, desired, dt * 4 * u);
    this.x = clamp(this.x + this.vx * dt, 0.03 * W, 0.97 * W);

    P.vortex = { x: this.x, y: env.groundY, height: this.height, active: this.alpha > 0.5 };

    // Debris lifted by the funnel (rate scales with the fade-in).
    this.debrisAcc += 26 * dt * this.alpha;
    while (this.debrisAcc >= 1) {
      this.debrisAcc -= 1;
      const p = P.spawn(PKIND.DEBRIS, this.x + rand(-1, 1) * u, env.groundY - rand(0, 0.5) * u,
        (Math.random() < 0.5 ? -1 : 1) * rand(4, 8), 0, rand(1.2, 2.2), u * rand(0.25, 0.45));
      if (p) p.aux = u * rand(2, 6);
    }
  }

  draw(ctx, env) {
    if (this.alpha <= 0.01) return;
    const u = env.u, base = env.groundY, a = this.alpha;
    const sway = Math.sin(this.phase) * 0.6 * u;
    ctx.save();
    ctx.globalAlpha = 0.85 * a;
    for (let i = 0; i < 9; i++) {                     // stacked ellipses: narrow at the base, wide at the top
      const k = i / 8;
      const y = base - k * this.height;
      const rx = (1.2 + k * 4.0) * u * (0.9 + 0.1 * Math.sin(this.phase * 2 + i));
      ctx.fillStyle = `rgba(70,66,62,${(0.55 - k * 0.3).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(this.x + sway * k * 1.4, y, rx, 0.7 * u, 0, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(150,120,80,0.5)';            // dust ring at the base
    ctx.beginPath();
    ctx.ellipse(this.x, base, 7 * u, 1.5 * u, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

/* -------------------------------------------------------- WEATHER MANAGER -- */
class WeatherManager {
  constructor(particles) {
    this.particles = particles;
    this.current = 'sunny';
    this.fx = WEATHER_FX.sunny;
    this.dark = 0;
    this.snowCover = 0;
    this.puddle = 0;
    this.mist = 0;
    this.acc = { rain: 0, snow: 0, mote: 0, dust: 0 };   // fractional spawn accumulators
    this.lightning = new LightningSystem();
    this.tornado = new Tornado();
    this.thunderTimer = rand(2, 4);
  }

  static isAvailable(id, season) {
    const def = WEATHER_DEFS.find(d => d.id === id);
    return !!def && def.seasons.includes(season);
  }

  /**
   * Switch weather. Every pooled particle from the old weather is recycled immediately,
   * lightning and spawn timers reset, and animals are left completely untouched.
   */
  setWeather(id) {
    if (id === this.current || !WEATHER_FX[id]) return false;
    this.current = id;
    this.fx = WEATHER_FX[id];
    this.particles.releaseAll();
    this.lightning.clear();
    this.thunderTimer = rand(1.5, 3);
    this.acc.rain = this.acc.snow = this.acc.mote = this.acc.dust = 0;
    this.tornado.setActive(this.fx.tornado);
    return true;
  }

  update(dt, env) {
    const fx = this.fx, P = this.particles;
    this.dark = approach(this.dark, fx.dark, dt * 0.5);
    this.snowCover = approach(this.snowCover, fx.snowCover ? 1 : 0, dt * 0.12);
    this.puddle = approach(this.puddle, fx.puddle, dt * 0.25);
    this.mist = approach(this.mist, fx.mist ? 1 : 0, dt * 0.5);
    P.wind = fx.wind;

    this._emit('rain', fx.rainRate, dt, env);
    this._emit('snow', fx.snowRate, dt, env);
    this._emit('mote', fx.moteRate, dt, env);
    this._emit('dust', fx.dustRate, dt, env);

    if (fx.lightning) {
      this.thunderTimer -= dt;
      if (this.thunderTimer <= 0) {
        this.lightning.strike(env);
        this.thunderTimer = rand(2.5, 6);
      }
    }
    this.lightning.update(dt);
    this.tornado.update(dt, env, P);
  }

  _emit(key, rate, dt, env) {
    if (rate <= 0) { this.acc[key] = 0; return; }
    this.acc[key] += rate * dt;
    while (this.acc[key] >= 1) {
      this.acc[key] -= 1;
      this._spawn(key, env);
    }
  }

  _spawn(key, env) {
    const P = this.particles, u = env.u, W = env.W, H = env.H;
    switch (key) {
      case 'rain': {
        const p = P.spawn(PKIND.RAIN, rand(-0.1, 1.1) * W, -0.05 * H, 0, H * rand(1.1, 1.5), 2.0, Math.max(1, 0.22 * u));
        if (p) p.aux = env.groundY + rand(0, 0.14) * H;   // landing height
        break;
      }
      case 'snow':
        P.spawn(PKIND.SNOW, rand(0, W), -4, 0, H * rand(0.08, 0.16), 8, u * rand(0.22, 0.42));
        break;
      case 'mote':
        P.spawn(PKIND.MOTE, rand(0, W), rand(0.1, 0.7) * env.groundY,
          rand(-0.6, 0.6) * u, rand(-0.5, 0.5) * u, rand(3, 6), u * rand(0.14, 0.24));
        break;
      case 'dust': {
        if (this.tornado.alpha < 0.05) break;
        P.spawn(PKIND.DUST, this.tornado.x + rand(-2, 2) * u, env.groundY - rand(0, 1) * u,
          rand(-4, 4) * u, -rand(1, 3) * u, rand(1.2, 2.4), u * rand(0.4, 0.9));
        break;
      }
      default: break;
    }
  }
}
