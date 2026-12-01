/* ==========================================================================
 * season.js — SeasonManager (Dry ⇄ Wet, auto-rotates every 60 s)
 *
 * The season is exposed to the rest of the simulation as ONE scalar:
 *     blend ∈ [0, 1]   (0 = fully Dry, 1 = fully Wet)
 * Every palette (sky, grass, trees, water level, light) and every behaviour
 * multiplier is interpolated from this scalar, so a season change can never
 * "pop" — it is always a continuous transition.
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;
  const { clamp, lerp, easeInOutCubic } = SV.math;

  SV.SEASON_INFO = {
    dry: { id: 'dry', name: 'Dry Season', short: 'Dry' },
    wet: { id: 'wet', name: 'Wet Season', short: 'Wet' },
  };

  /**
   * Behaviour multipliers shared by every species (combined multiplicatively
   * with the per-species weather table in animals.js).
   *  - wet season → more active: faster, less resting, more play/trumpeting
   *  - dry season → herds/prides bunch up (cohesion), rest in the heat, drink more
   */
  SV.SEASON_MODS = {
    dry: { speed: 0.88, rest: 1.45, cohesion: 1.45, activity: 0.8, drink: 1.7, climb: 1.25, play: 0.6, trumpet: 0.75, spray: 1.5, stalk: 0.9 },
    wet: { speed: 1.16, rest: 0.6, cohesion: 0.82, activity: 1.4, drink: 0.6, climb: 0.85, play: 1.7, trumpet: 1.45, spray: 0.6, stalk: 1.25 },
  };

  /**
   * Weather availability per season. Used by:
   *   • the Auto-weather scheduler (weights below)
   *   • the weather buttons (availability badge + tooltip)
   *   • the weather renderer (snow in the Wet season can't settle → falls as sleet)
   */
  SV.WEATHER_AVAILABILITY = {
    dry: { sunny: 'common', rain: 'rare', heavyRain: 'rare', snow: 'rare', thunderstorm: 'rare', tornado: 'rare' },
    wet: { sunny: 'common', rain: 'common', heavyRain: 'common', snow: 'none', thunderstorm: 'common', tornado: 'occasional' },
  };
  SV.AVAILABILITY_WEIGHT = { common: 1, occasional: 0.45, rare: 0.18, none: 0 };

  class SeasonManager extends SV.Emitter {
    constructor(period) {
      super();
      this.period = period || 60; // seconds between automatic rotations
      this.current = 'dry';
      this.elapsed = 0;
      this.autoRotate = true;
      this.blend = 0; // eased global blend 0 = dry … 1 = wet
      this.fromBlend = 0;
      this.toBlend = 0;
      this.t = 1; // raw transition progress 0..1 (1 = settled)
      this.duration = 6; // seconds for a full visual transition
    }

    get info() {
      return SV.SEASON_INFO[this.current];
    }
    get timeLeft() {
      return Math.max(0, this.period - this.elapsed);
    }
    get progress() {
      return clamp(this.elapsed / this.period, 0, 1);
    }
    get transitioning() {
      return this.t < 1;
    }

    update(dt) {
      this.elapsed += dt;
      if (this.autoRotate && this.elapsed >= this.period) this.toggle('auto');

      /* SEASON TRANSITION ALGORITHM
       * When the season flips we snapshot the *current* blend (so flipping again
       * mid-transition stays continuous) and ease toward the new target with an
       * ease-in-out cubic over `duration` seconds. The eased scalar drives every
       * palette and behaviour multiplier in the world.                         */
      if (this.t < 1) {
        this.t = Math.min(1, this.t + dt / this.duration);
        this.blend = lerp(this.fromBlend, this.toBlend, easeInOutCubic(this.t));
      }
    }

    set(id, reason) {
      if (id === this.current || !SV.SEASON_INFO[id]) return;
      const previous = this.current;
      this.current = id;
      this.elapsed = 0;
      this.fromBlend = this.blend;
      this.toBlend = id === 'wet' ? 1 : 0;
      this.t = 0;
      this.emit('change', { id, previous, reason: reason || 'user' });
    }

    toggle(reason) {
      this.set(this.current === 'dry' ? 'wet' : 'dry', reason);
    }

    /**
     * Position-dependent blend used by vegetation: during a transition the colour
     * change sweeps across the plain from left to right like an advancing
     * weather front instead of a flat full-screen cross-fade.
     *   localProgress(x) = clamp(t·(1+band) − x·band, 0, 1)
     * At t=0 every x is at the old season; at t=1 every x has reached the new one.
     */
    localBlend(x01) {
      if (this.t >= 1) return this.blend;
      const band = 0.55;
      const p = clamp(this.t * (1 + band) - clamp(x01, 0, 1) * band, 0, 1);
      return lerp(this.fromBlend, this.toBlend, easeInOutCubic(p));
    }

    /** Blend a dry/wet pair of [r,g,b] colours into `out` for the current season. */
    color(dry, wet, out, x01) {
      return SV.color.mix(dry, wet, x01 === undefined ? this.blend : this.localBlend(x01), out);
    }
  }

  SV.SeasonManager = SeasonManager;
})();
