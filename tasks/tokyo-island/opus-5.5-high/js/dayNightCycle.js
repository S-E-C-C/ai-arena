/* =====================================================================
 * dayNightCycle.js — DayNightCycle
 *
 * One full day (day → dusk → night → dawn → day) lasts `period` seconds
 * (15 s by default). The cycle is a pure function of a normalised phase
 * p ∈ [0,1):
 *
 *     p = 0.00  noon            p = 0.25  sunset (18:00)
 *     p = 0.50  midnight        p = 0.75  sunrise (06:00)
 *
 * Every visual parameter (sky gradient, fog, hemisphere light, sun colour &
 * intensity, moon, stars, cloud glow) is stored in a small KEYFRAME table.
 * `evaluate(p)` finds the two surrounding keyframes and blends them with a
 * smoothstep-eased factor, so every transition starts and ends with zero
 * velocity → no visible "pops" when a segment changes. The table wraps
 * (last keyframe blends back into the first), so the loop is seamless.
 *
 * The sun/moon positions are computed analytically from the phase (circle
 * in a tilted plane), and the light intensity is additionally gated by the
 * body's elevation so light fades out exactly as the body sinks below the
 * horizon.
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  // sunI / moonI / hemi are light intensities, stars = star opacity,
  // glow = emissive tint for clouds (pink dusk, violet dawn…)
  const KEYFRAMES = [
    { t: 0.00, top: 0x3d9cff, hor: 0xbfe6ff, bot: 0xe9f6ff, fog: 0xc9e7ff, hSky: 0xe2f3ff, hGnd: 0x8dbf6a, hemi: 0.52, sun: 0xfff3d6, sunI: 0.80, moonI: 0.0,  stars: 0.0,  glow: 0x000000 },
    { t: 0.13, top: 0x4b9cf0, hor: 0xffe2b0, bot: 0xfff0d8, fog: 0xf0dec6, hSky: 0xfff0d8, hGnd: 0x93b864, hemi: 0.50, sun: 0xffe2a4, sunI: 0.78, moonI: 0.0,  stars: 0.0,  glow: 0x1a0c04 },
    { t: 0.21, top: 0x5960c0, hor: 0xff9a58, bot: 0xff8770, fog: 0xf2a07e, hSky: 0xffc09a, hGnd: 0x6d4f60, hemi: 0.46, sun: 0xff8f4a, sunI: 0.68, moonI: 0.0,  stars: 0.0,  glow: 0x5a2416 },
    { t: 0.29, top: 0x252a6c, hor: 0xd85e7c, bot: 0x6a3a72, fog: 0x6c4a7e, hSky: 0x9b80c8, hGnd: 0x3a2d4c, hemi: 0.40, sun: 0xff6a50, sunI: 0.25, moonI: 0.15, stars: 0.45, glow: 0x4a1a48 },
    { t: 0.38, top: 0x080c2c, hor: 0x1c2860, bot: 0x121638, fog: 0x18204a, hSky: 0x5868b8, hGnd: 0x1a1a36, hemi: 0.34, sun: 0x000000, sunI: 0.0,  moonI: 0.45, stars: 1.0,  glow: 0x0a1030 },
    { t: 0.62, top: 0x0a0e30, hor: 0x232c66, bot: 0x14183c, fog: 0x1c2450, hSky: 0x5a6ab8, hGnd: 0x1c1c38, hemi: 0.34, sun: 0x000000, sunI: 0.0,  moonI: 0.42, stars: 1.0,  glow: 0x0a1030 },
    { t: 0.71, top: 0x2a2f72, hor: 0x9a6aa8, bot: 0x4c3a70, fog: 0x5c5084, hSky: 0x8c84c8, hGnd: 0x2e2a48, hemi: 0.38, sun: 0xff8a7a, sunI: 0.15, moonI: 0.18, stars: 0.5,  glow: 0x3a1a4a },
    { t: 0.77, top: 0x6a9fe0, hor: 0xffb08a, bot: 0xffcaa8, fog: 0xf6c2ae, hSky: 0xffd6c6, hGnd: 0x7b8a66, hemi: 0.46, sun: 0xffb07a, sunI: 0.58, moonI: 0.0,  stars: 0.05, glow: 0x4a2018 },
    { t: 0.86, top: 0x4aa8ff, hor: 0xd2efff, bot: 0xeaf7ff, fog: 0xd2ecff, hSky: 0xe8f6ff, hGnd: 0x8cc070, hemi: 0.50, sun: 0xfff0d0, sunI: 0.78, moonI: 0.0,  stars: 0.0,  glow: 0x000000 },
  ];
  const COLOR_KEYS = ['top', 'hor', 'bot', 'fog', 'hSky', 'hGnd', 'sun', 'glow'];
  const NUM_KEYS = ['hemi', 'sunI', 'moonI', 'stars'];

  // Phase windows for the artificial lights (see lightLevelAt).
  const LIGHTS_ON_START = 0.18;  // dusk begins → lamps start to glow
  const LIGHTS_ON_FULL = 0.22;
  const LIGHTS_OFF_START = 0.66; // before dawn → lamps fade out
  const LIGHTS_OFF_END = 0.70;   // dawn label starts here; lamps are fully off

  class DayNightCycle {
    constructor(period) {
      this.period = period || 15;
      this.time = 0.06 * this.period; // start in late morning light
      this.speed = 1;
      this.paused = false;

      // Pre-convert keyframe hex values to THREE.Color once.
      this.keys = KEYFRAMES.map((k) => {
        const o = { t: k.t };
        COLOR_KEYS.forEach((c) => (o[c] = new THREE.Color(k[c])));
        NUM_KEYS.forEach((n) => (o[n] = k[n]));
        return o;
      });

      // Output state — allocated once and mutated every frame (no GC churn).
      this.state = {
        phase: 0,
        hours: 12,
        label: 'day',
        skyTop: new THREE.Color(),
        skyHorizon: new THREE.Color(),
        skyBottom: new THREE.Color(),
        fog: new THREE.Color(),
        hemiSky: new THREE.Color(),
        hemiGround: new THREE.Color(),
        hemiIntensity: 0.5,
        sunColor: new THREE.Color(),
        sunIntensity: 1,
        moonColor: new THREE.Color(0x9fb6ff),
        moonIntensity: 0,
        starOpacity: 0,
        cloudGlow: new THREE.Color(),
        sunDir: new THREE.Vector3(),
        moonDir: new THREE.Vector3(),
        sunElevation: 1,
        moonElevation: -1,
        daylight: 1,
        lightLevel: 0,
      };
      this.evaluate(this.time / this.period);
    }

    /** Advance the clock with the frame delta (seconds). */
    update(dt) {
      if (!this.paused) {
        this.time = (this.time + dt * this.speed) % this.period;
        if (this.time < 0) this.time += this.period;
      }
      this.evaluate(this.time / this.period);
      return this.state;
    }

    get phase() { return this.time / this.period; }

    /** Jump to the start of the next quarter (day → dusk → night → dawn). */
    skipToNextPhase() {
      const marks = [0.18, 0.31, 0.70, 0.84];
      const p = this.phase;
      let next = marks.find((m) => m > p + 0.005);
      if (next === undefined) next = marks[0] + 1;
      this.time = (next % 1) * this.period;
    }

    /** Artificial lights: smooth ramp on at dusk, off just before dawn. */
    static lightLevelAt(p) {
      const on = U.smoothstep(LIGHTS_ON_START, LIGHTS_ON_FULL, p);
      const off = 1 - U.smoothstep(LIGHTS_OFF_START, LIGHTS_OFF_END, p);
      return on * off;
    }

    static labelAt(p) {
      if (p < 0.18 || p >= 0.84) return 'day';
      if (p < 0.31) return 'dusk';
      if (p < 0.70) return 'night';
      return 'dawn';
    }

    /**
     * Core blend. Finds keyframes a,b around p and mixes every channel with
     * an eased factor e = smoothstep(0,1,local).
     */
    evaluate(p) {
      const s = this.state;
      const K = this.keys;
      let i = 0;
      while (i < K.length - 1 && p >= K[i + 1].t) i++;
      const a = K[i];
      const b = K[(i + 1) % K.length];
      const bt = i + 1 < K.length ? b.t : 1.0; // wrap: last → first at p = 1
      const local = (p - a.t) / Math.max(bt - a.t, 1e-6);
      const e = U.smoothstep(0, 1, local);

      s.skyTop.copy(a.top).lerp(b.top, e);
      s.skyHorizon.copy(a.hor).lerp(b.hor, e);
      s.skyBottom.copy(a.bot).lerp(b.bot, e);
      s.fog.copy(a.fog).lerp(b.fog, e);
      s.hemiSky.copy(a.hSky).lerp(b.hSky, e);
      s.hemiGround.copy(a.hGnd).lerp(b.hGnd, e);
      s.sunColor.copy(a.sun).lerp(b.sun, e);
      s.cloudGlow.copy(a.glow).lerp(b.glow, e);
      s.hemiIntensity = U.lerp(a.hemi, b.hemi, e);
      const sunKey = U.lerp(a.sunI, b.sunI, e);
      const moonKey = U.lerp(a.moonI, b.moonI, e);
      s.starOpacity = U.lerp(a.stars, b.stars, e);

      // --- celestial positions: circle in a plane tilted towards -Z ---
      const ang = p * U.TAU; // 0 → zenith (noon), π → nadir (midnight)
      s.sunDir.set(Math.sin(ang), Math.cos(ang), -0.38).normalize();
      s.moonDir.set(-Math.sin(ang), -Math.cos(ang), -0.3).normalize();
      s.sunElevation = s.sunDir.y;
      s.moonElevation = s.moonDir.y;

      // Gate light by elevation so it vanishes smoothly at the horizon.
      s.sunIntensity = sunKey * U.smoothstep(-0.04, 0.14, s.sunElevation);
      s.moonIntensity = moonKey * U.smoothstep(-0.04, 0.14, s.moonElevation);
      s.daylight = U.smoothstep(-0.12, 0.3, s.sunElevation);

      s.phase = p;
      s.hours = (12 + p * 24) % 24;
      s.label = DayNightCycle.labelAt(p);
      s.lightLevel = DayNightCycle.lightLevelAt(p);
    }
  }

  TI.DayNightCycle = DayNightCycle;
})(window.TI);
