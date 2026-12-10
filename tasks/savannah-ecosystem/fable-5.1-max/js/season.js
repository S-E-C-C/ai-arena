'use strict';
/* =============================================================================
 * season.js — Dry ⇄ Wet season clock.
 *
 * Auto-rotates every `period` seconds (60 by default) or on demand.
 *
 * SEASON TRANSITION ALGORITHM
 *   `t` is a raw blend value that moves linearly from the old season (0 = dry,
 *   1 = wet) to the new one over `transition` seconds. Consumers read
 *   `wetness` = smoothstep(t), an eased 0..1 scalar, and interpolate EVERYTHING
 *   with it: the palette (sky, grass, ground, canopy), the water-hole radius,
 *   herd spread, rest / drink / climb probabilities and speed multipliers.
 *   Because every dependent value is a continuous function of one scalar, a
 *   season change never snaps and never touches animal positions.
 * ========================================================================== */
class SeasonManager {
  constructor({ period = 60, transition = 6 } = {}) {
    this.season = 'dry';
    this.period = period; this.transition = transition;
    this.timer = 0; this.t = 0; this.auto = true;
    this.onChange = null;
    this.cycles = 0;
  }
  get target() { return this.season === 'wet' ? 1 : 0; }
  get wetness() { return smoothstep(this.t); }
  get remaining() { return Math.max(0, this.period - this.timer); }
  get progress() { return clamp(this.timer / this.period, 0, 1); }
  get label() { return this.season === 'dry' ? 'Dry Season' : 'Wet Season'; }
  get shortLabel() { return this.season === 'dry' ? 'Dry' : 'Wet'; }
  get icon() { return this.season === 'dry' ? '🌵' : '🌿'; }
  get transitioning() { return Math.abs(this.t - this.target) > 0.001; }

  set(season, manual = false) {
    if (season === this.season) return;
    this.season = season; this.timer = 0; this.cycles++;
    if (this.onChange) this.onChange(season, manual);
  }
  toggle(manual = false) { this.set(this.season === 'dry' ? 'wet' : 'dry', manual); }

  update(dt) {
    if (this.auto) {
      this.timer += dt;
      if (this.timer >= this.period) this.toggle(false);
    }
    this.t = approach(this.t, this.target, dt / this.transition);
  }
}
