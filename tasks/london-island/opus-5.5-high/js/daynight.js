'use strict';
/* =========================================================================
 * daynight.js — DayNightCycle
 *
 * A full day lasts DAY_LENGTH = 15 s.  The cycle position t ∈ [0, 1) maps to:
 *
 *     t:   0.00 ──── 0.31 ─────── 0.46 ───────────── 0.84 ──── 0.95 ── 1.00
 *          │   DAY   │   DUSK     │      NIGHT        │  DAWN   │  DAY  │
 *                    ▲ lamps ON (0.31)                ▲ lamps OFF (0.83)
 *          noon = 0.15, sunset = 0.40, midnight = 0.65, sunrise = 0.90
 *
 * Every colour / intensity is sampled from a keyframe table (DN_KEYS) and the
 * interpolation between neighbouring keys is eased with smoothstep, so the
 * sky, fog, hemisphere light and sun colour all blend without visible steps.
 * Sun and moon travel on opposite sides of a tilted circular orbit.
 * ========================================================================= */

const DAY_LENGTH = 15;          // seconds per complete day → dusk → night → dawn → day
const NOON_T = 0.15;            // cycle position where the sun is highest
const LIGHTS_ON_T = 0.31;       // dusk begins → landmarks light up
const LIGHTS_OFF_T = 0.83;      // just before dawn → lights switch off
const FAST_FORWARD = 9;         // speed multiplier when skipping to the next phase

const PHASES = [
  // `from`/`to` are cycle positions; `land` is where "skip to phase" lands.
  { key: 'day', name: 'Day', icon: '☀️', from: 0.95, to: 0.31, land: 0.04 },
  { key: 'dusk', name: 'Dusk', icon: '🌇', from: 0.31, to: 0.46, land: 0.365 },
  { key: 'night', name: 'Night', icon: '🌙', from: 0.46, to: 0.84, land: 0.56 },
  { key: 'dawn', name: 'Dawn', icon: '🌅', from: 0.84, to: 0.95, land: 0.885 },
];

// Keyframes: sky zenith/horizon, hemisphere light, sun tint, fog, cloud tint, stars.
const DN_KEYS = [
  { t: 0.00, top: 0x3e93ec, bot: 0xb4e2ff, hSky: 0xd4ecff, hGnd: 0x7f9460, hI: 0.66, sun: 0xfff0d2, fog: 0xc3e6fa, cloud: 0xffffff, stars: 0 },
  { t: 0.15, top: 0x2f86f2, bot: 0xa8dcff, hSky: 0xd8eeff, hGnd: 0x84985f, hI: 0.68, sun: 0xfff6e2, fog: 0xbfe3f8, cloud: 0xffffff, stars: 0 },
  { t: 0.29, top: 0x4b8fe2, bot: 0xd2e6fb, hSky: 0xe6e8f0, hGnd: 0x7d8a5c, hI: 0.62, sun: 0xffe0b0, fog: 0xd3e5f2, cloud: 0xfff6ea, stars: 0 },
  { t: 0.37, top: 0x5a63b6, bot: 0xffa06a, hSky: 0xffc6a2, hGnd: 0x6c4a58, hI: 0.54, sun: 0xff9a58, fog: 0xf2ab8a, cloud: 0xffb8a0, stars: 0 },
  { t: 0.44, top: 0x2c2e72, bot: 0xb05f8e, hSky: 0x9677bd, hGnd: 0x3d2c4c, hI: 0.46, sun: 0xff7660, fog: 0x7a5383, cloud: 0xc28fb6, stars: 0.45 },
  { t: 0.53, top: 0x0b1131, bot: 0x223062, hSky: 0x6273c4, hGnd: 0x23263f, hI: 0.44, sun: 0xa8b8ff, fog: 0x1d2a52, cloud: 0x55609a, stars: 1 },
  { t: 0.80, top: 0x0d1435, bot: 0x26346a, hSky: 0x6575c6, hGnd: 0x23263f, hI: 0.44, sun: 0xa8b8ff, fog: 0x203058, cloud: 0x5862a0, stars: 1 },
  { t: 0.87, top: 0x34478c, bot: 0xe28fae, hSky: 0xa592c8, hGnd: 0x3e3350, hI: 0.48, sun: 0xffa0a0, fog: 0x9a83b0, cloud: 0xeeaac6, stars: 0.3 },
  { t: 0.93, top: 0x5da4ea, bot: 0xffd3a2, hSky: 0xffe2cc, hGnd: 0x6e705c, hI: 0.58, sun: 0xffc890, fog: 0xf3d6bc, cloud: 0xffe4d4, stars: 0 },
  { t: 1.00, top: 0x3e93ec, bot: 0xb4e2ff, hSky: 0xd4ecff, hGnd: 0x7f9460, hI: 0.66, sun: 0xfff0d2, fog: 0xc3e6fa, cloud: 0xffffff, stars: 0 },
];
const DN_COLOR_KEYS = ['top', 'bot', 'hSky', 'hGnd', 'sun', 'fog', 'cloud'];
const DN_NUM_KEYS = ['hI', 'stars'];

class DayNightCycle {
  constructor() {
    // Convert hex numbers to THREE.Color once (no per-frame allocation later).
    this.keys = DN_KEYS.map((k) => {
      const o = { t: k.t };
      DN_COLOR_KEYS.forEach((c) => { o[c] = new THREE.Color(k[c]); });
      DN_NUM_KEYS.forEach((n) => { o[n] = k[n]; });
      return o;
    });
    // Sampled output (read by the rest of the app every frame).
    this.out = {};
    DN_COLOR_KEYS.forEach((c) => { this.out[c] = new THREE.Color(); });
    DN_NUM_KEYS.forEach((n) => { this.out[n] = 0; });

    this.elapsed = 0.04 * DAY_LENGTH;   // start on a bright morning
    this.t = 0;
    this.paused = false;
    this.ffRemaining = 0;                // seconds of cycle time still to fast-forward

    this.sunDir = new THREE.Vector3();
    this.moonDir = new THREE.Vector3();
    this.sunElev = 0;
    this.moonElev = 0;
    this.sunIntensity = 0;
    this.moonIntensity = 0;
    this.daylight = 1;      // 0 = deep night … 1 = full day
    this.morning = 0;       // peaks around sunrise → drives spring morning mist
    this.lampsOn = false;
    this.hours = 0;         // simulated wall-clock (0–24) shown on Big Ben
    this.phase = PHASES[0];
    this.update(0);
  }

  get fastForwarding() { return this.ffRemaining > 0; }

  /** Smoothly fast-forward to the landing point of the next phase. */
  skipToNextPhase() {
    const idx = PHASES.indexOf(this.phase);
    const next = PHASES[(idx + 1) % PHASES.length];
    const delta = ((next.land - this.t) % 1 + 1) % 1;
    this.ffRemaining = delta * DAY_LENGTH;
  }

  update(dt) {
    // --- advance the clock -------------------------------------------------
    let advance = this.paused ? 0 : dt;
    if (this.ffRemaining > 0) {
      // While skipping we run the cycle FAST_FORWARD× faster; every colour is
      // still interpolated, so even a skip looks like a smooth time-lapse.
      const step = Math.min(this.ffRemaining, dt * FAST_FORWARD);
      this.ffRemaining -= step;
      advance = step;
    }
    this.elapsed = (this.elapsed + advance) % DAY_LENGTH;
    const t = (this.t = this.elapsed / DAY_LENGTH);

    // --- keyframe sampling -------------------------------------------------
    this._sample(t);

    // --- sun & moon orbit --------------------------------------------------
    // θ = 0 at noon (sun overhead-ish), θ = π/2 at sunset (+X), θ = −π/2 at
    // sunrise (−X). The constant Z term tilts the orbit toward the viewer so
    // the default camera sees the landmarks front-lit.
    const theta = TAU * (t - NOON_T);
    const s = Math.sin(theta), c = Math.cos(theta);
    this.sunDir.set(s, c, 0.45).normalize();
    this.moonDir.set(-s, -c, 0.3).normalize();
    this.sunElev = this.sunDir.y;
    this.moonElev = this.moonDir.y;

    // Light intensities fade around the horizon instead of switching.
    this.sunIntensity = smoothstep(-0.04, 0.32, this.sunElev);
    this.moonIntensity = smoothstep(-0.02, 0.3, this.moonElev);
    this.daylight = smoothstep(-0.2, 0.25, this.sunElev);

    // Gaussian bump centred on sunrise (t = 0.90, wraps around 1.0).
    let dm = t - 0.92;
    if (dm < -0.5) dm += 1;
    this.morning = Math.exp(-(dm * dm) / (2 * 0.06 * 0.06));

    // Lamp schedule — the actual brightness is eased in main.js.
    this.lampsOn = t >= LIGHTS_ON_T && t < LIGHTS_OFF_T;

    // Simulated clock: noon at NOON_T, 24 h per cycle.
    this.hours = (((12 + (t - NOON_T) * 24) % 24) + 24) % 24;

    // Named phase for the HUD (plain loop: no per-frame closure allocation).
    this.phase = PHASES[0];
    for (let i = 0; i < PHASES.length; i++) {
      const p = PHASES[i];
      const inside = p.from < p.to ? t >= p.from && t < p.to : t >= p.from || t < p.to;
      if (inside) { this.phase = p; break; }
    }
  }

  /**
   * Find the two keyframes around t and blend them. The local factor is
   * passed through smoothstep so the rate of change eases in/out at every key
   * (avoids the "kink" of plain linear interpolation).
   */
  _sample(t) {
    const k = this.keys;
    let i = 0;
    while (i < k.length - 2 && t >= k[i + 1].t) i++;
    const a = k[i], b = k[i + 1];
    const u = smoothstep(0, 1, (t - a.t) / (b.t - a.t));
    for (let n = 0; n < DN_COLOR_KEYS.length; n++) {
      const key = DN_COLOR_KEYS[n];
      this.out[key].copy(a[key]).lerp(b[key], u);
    }
    for (let n = 0; n < DN_NUM_KEYS.length; n++) {
      const key = DN_NUM_KEYS[n];
      this.out[key] = lerp(a[key], b[key], u);
    }
  }

  /** "HH:MM" string for the HUD. */
  clockString() {
    const h = Math.floor(this.hours);
    const m = Math.floor((this.hours - h) * 60);
    return `${h < 10 ? '0' : ''}${h}:${m < 10 ? '0' : ''}${m}`;
  }
}
