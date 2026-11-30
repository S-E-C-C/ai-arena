/*
 * weather.js — the six weather states and the WeatherManager.
 *
 * Design
 *  - Exactly one *main* weather is active at a time (`current`).
 *  - Each weather defines a `target` set of numeric environment parameters
 *    (rain intensity, cloud cover, wind, darkness, storm, tornado, ...).
 *  - The manager never snaps to these targets: `env` approaches them with an
 *    exponential ease, so clouds darken, rain thickens and tints fade in over
 *    about two seconds. Rendering, emission and animal behaviour all read `env`,
 *    which is why a weather change is smooth and never resets animals.
 *  - Availability depends on the season: snow only falls in the dry season, and
 *    if the season flips to wet while snow is active the manager falls back to
 *    rain (see enforce()).
 *  - Retiring old particles is handled by ParticleSystem.retire(): when the main
 *    weather changes, the game tells the pools to fade out what they no longer
 *    need, and every particle is returned to its pool when it dies.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num } = NS;

  /** Keyboard order: keys 1..6. */
  const WEATHER_ORDER = ['sunny', 'rain', 'heavyRain', 'snow', 'thunderstorm', 'tornado'];

  /**
   * Weather definitions.
   *  seasons        - seasons in which the weather can be selected
   *  dryRainFactor  - multiplier applied to precipitation in the dry season
   *                   (a dry-season storm is mostly virga: rain that evaporates)
   *  target         - environment targets (0..1 unless noted)
   */
  const WEATHER = {
    sunny: {
      id: 'sunny',
      label: 'Sunny',
      icon: 'i-sun',
      hint: 'Clear skies, heat haze and drifting dust motes.',
      seasons: ['dry', 'wet'],
      dryRainFactor: 1,
      target: { rain: 0, snow: 0, cloud: 0.22, wind: 0.16, dark: 0, storm: 0, tornado: 0, puddle: 0, cover: 0, dust: 0.5, sun: 1, tintA: 0.05, tint: [255, 196, 120] },
    },
    rain: {
      id: 'rain',
      label: 'Rain',
      icon: 'i-rain',
      hint: 'Steady rain. Puddles form and ripple.',
      seasons: ['dry', 'wet'],
      dryRainFactor: 0.45,
      target: { rain: 0.55, snow: 0, cloud: 0.72, wind: 0.32, dark: 0.16, storm: 0, tornado: 0, puddle: 0.6, cover: 0, dust: 0.05, sun: 0.25, tintA: 0.12, tint: [120, 150, 190] },
    },
    heavyRain: {
      id: 'heavyRain',
      label: 'Heavy Rain',
      icon: 'i-heavy',
      hint: 'A downpour. Animals shelter and rest more.',
      seasons: ['dry', 'wet'],
      dryRainFactor: 0.6,
      target: { rain: 1, snow: 0, cloud: 0.96, wind: 0.7, dark: 0.34, storm: 0, tornado: 0, puddle: 1, cover: 0, dust: 0, sun: 0, tintA: 0.22, tint: [92, 118, 150] },
    },
    snow: {
      id: 'snow',
      label: 'Snow',
      icon: 'i-snow',
      hint: 'Occasional light flurries (dry season only, and rarer than rain).',
      seasons: ['dry'],
      dryRainFactor: 1,
      // Snow is deliberately sparse: density 0.6 of a full storm, and a partial cover.
      target: { rain: 0, snow: 0.6, cloud: 0.9, wind: 0.22, dark: 0.12, storm: 0, tornado: 0, puddle: 0, cover: 0.8, dust: 0, sun: 0.1, tintA: 0.22, tint: [205, 224, 255] },
    },
    thunderstorm: {
      id: 'thunderstorm',
      label: 'Thunderstorm',
      icon: 'i-storm',
      hint: 'Lightning strikes only where no animal can be hit.',
      seasons: ['dry', 'wet'],
      dryRainFactor: 0.25,
      target: { rain: 1, snow: 0, cloud: 1, wind: 1, dark: 0.46, storm: 1, tornado: 0, puddle: 0.8, cover: 0, dust: 0, sun: 0, tintA: 0.3, tint: [70, 70, 116] },
    },
    tornado: {
      id: 'tornado',
      label: 'Tornado',
      icon: 'i-tornado',
      hint: 'A slow funnel that chases the nearest animal.',
      seasons: ['dry', 'wet'],
      dryRainFactor: 1,
      target: { rain: 0, snow: 0, cloud: 0.86, wind: 1, dark: 0.3, storm: 0, tornado: 1, puddle: 0, cover: 0, dust: 1, sun: 0.3, tintA: 0.22, tint: [126, 108, 82] },
    },
  };

  /** Numeric environment channels that are smoothed toward the target. */
  const CHANNELS = ['rain', 'snow', 'cloud', 'wind', 'dark', 'storm', 'tornado', 'puddle', 'cover', 'dust', 'sun', 'tintA'];
  const ENV_RATE = 1.2; // 1/s — roughly two seconds to settle

  class WeatherManager {
    constructor() {
      this.current = 'sunny';
      this.listeners = [];
      this.env = {};
      for (const k of CHANNELS) this.env[k] = WEATHER.sunny.target[k];
      this.env.tint = WEATHER.sunny.target.tint.slice();
      this._rainAcc = 0;
      this._snowAcc = 0;
    }

    get def() {
      return WEATHER[this.current];
    }

    onChange(fn) {
      this.listeners.push(fn);
    }

    static isAvailable(id, season) {
      const def = WEATHER[id];
      return !!def && def.seasons.indexOf(season) !== -1;
    }

    /** Which weather to fall back to when `id` is not available in `season`. */
    static fallbackFor(id, season) {
      if (WeatherManager.isAvailable(id, season)) return id;
      return 'rain';
    }

    /**
     * Main entry point for user input (buttons, keys).
     * @returns {{ok:boolean, changed:boolean, reason?:string}}
     */
    set(id, season, reason = 'user') {
      if (!WEATHER[id]) return { ok: false, changed: false, reason: 'unknown' };
      if (!WeatherManager.isAvailable(id, season)) {
        return { ok: false, changed: false, reason: 'unavailable' };
      }
      if (id === this.current) return { ok: true, changed: false };
      const prev = this.current;
      this.current = id;
      for (const fn of this.listeners) fn(id, prev, reason);
      return { ok: true, changed: true };
    }

    /**
     * Called when the season changes. Keeps the current weather valid for the
     * new season, e.g. snow melts into rain when the wet season arrives.
     * @returns {string|null} the replacement weather, or null if nothing changed
     */
    enforce(season, reason = 'season') {
      if (WeatherManager.isAvailable(this.current, season)) return null;
      const next = WeatherManager.fallbackFor(this.current, season);
      this.set(next, season, reason);
      return next;
    }

    /**
     * Smooths the environment towards the current weather's targets.
     * @param {number} dt
     * @param {number} wetness  eased season value, 0 = dry .. 1 = wet
     */
    update(dt, wetness) {
      const def = this.def;
      const t = def.target;
      const env = this.env;
      // Precipitation is scaled by season: the dry season produces less of it.
      const rainFactor = Num.lerp(def.dryRainFactor, 1, wetness);
      for (const k of CHANNELS) {
        let goal = t[k];
        if (k === 'rain') goal *= rainFactor;
        env[k] = Num.approach(env[k], goal, ENV_RATE, dt);
      }
      for (let i = 0; i < 3; i++) {
        env.tint[i] = Num.approach(env.tint[i], t.tint[i], ENV_RATE, dt);
      }
    }

    /**
     * Spawns precipitation and ambient dust for this frame.
     * Emission counts are computed as rates (per second) and accumulated, so the
     * density is independent of frame rate.
     * @param {ParticleSystem} fx
     * @param {number} dt
     * @param {object} view   {W, H, s, yH, rng, wetness}
     */
    emit(fx, dt, view) {
      const env = this.env;
      const { W, H, s, yH, rng } = view;
      const area = W * H;
      const wind = env.wind;

      // Emission is gated by the *current* weather, not only by the smoothed channel.
      // Otherwise the decaying env.rain/env.snow keeps spawning for seconds after a
      // switch and the old particles would never clear. The smoothed value still
      // sets the density, so onset ramps up gradually.
      const target = this.def.target;

      // Rain: rate scales with the viewport area so a small embed looks as dense as a large one.
      if (target.rain > 0 && env.rain > 0.02) {
        this._rainAcc += Math.min(900, env.rain * area / 700) * dt;
        while (this._rainAcc >= 1) {
          this._rainAcc -= 1;
          const vy = rng.range(430, 590) * s;
          const vx = wind * 170 * s + vy * 0.06;
          const yLand = rng.range(yH + 4, H);
          const y = rng.range(-0.25 * H, -2);
          fx.spawnRain(rng.range(-20, W + 20), y, yLand, vx, vy, rng.range(0.7, 1.35));
        }
      } else {
        this._rainAcc = 0;
      }

      // Snow: slow, swaying flakes.
      if (target.snow > 0 && env.snow > 0.02) {
        this._snowAcc += Math.min(200, env.snow * area / 2600) * dt;
        while (this._snowAcc >= 1) {
          this._snowAcc -= 1;
          const vy = rng.range(30, 56) * s;
          fx.spawnSnow(rng.range(-20, W + 20), rng.range(-0.2 * H, -2), rng.range(yH + 4, H), wind * 40 * s, vy, rng.range(1.0, 2.4) * s, rng.range(0, Num.TAU));
        }
      } else {
        this._snowAcc = 0;
      }

      // Dust motes: a persistent population that drifts; the count follows the dust channel.
      const motes = Math.min(80, Math.round(env.dust * (1 - 0.7 * view.wetness) * area / 4000));
      fx.ensureMotes(motes, view);
    }
  }

  NS.WEATHER = WEATHER;
  NS.WEATHER_ORDER = WEATHER_ORDER;
  NS.WeatherManager = WeatherManager;
})(window);
