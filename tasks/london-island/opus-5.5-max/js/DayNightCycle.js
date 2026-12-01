/* ==========================================================================
 * DayNightCycle.js — one full day every 15 seconds.
 *
 * Time model
 *   t in [0,1) is the phase of the day:   0.00 sunrise (06:00)
 *                                         0.25 noon    (12:00)
 *                                         0.50 sunset  (18:00)
 *                                         0.75 midnight(00:00)
 *   Day -> Dusk -> Night -> Dawn -> Day, all driven by the same phase.
 *
 * Smooth transitions
 *   Every lighting / sky value is defined by keyframes on t. Between two
 *   keyframes the value is interpolated with smoothstep easing, and the list
 *   wraps around (last key -> first key), so colours never jump.
 *
 * Sun & moon
 *   The sun follows a tilted circular arc (theta = 2*pi*t) that peaks in the
 *   south; the moon is diametrically opposite. A single shadow-casting
 *   "key" DirectionalLight follows whichever body is above the horizon and
 *   is faded to 0 near the horizon, so the hand-over at sunrise / sunset is
 *   invisible.
 *
 * Lamps
 *   Each landmark has a lamp channel with its own on/off time: on just after
 *   dusk begins, off just before dawn (staggered so the city lights up in a
 *   wave). The boolean target is eased with exponential smoothing, which also
 *   keeps lights smooth while the user fast-forwards time.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util;
  const TAU = Math.PI * 2, TILT = 0.55; // sun arc tilt toward the south (+z)

  // t, skyTop, skyHorizon, skyBottom, keyColor, keyI, hemiSky, hemiGround, hemiI, glowColor, glowAmt, stars
  const RAW = [
    [0.0, 0x7a86c9, 0xffb38a, 0x9a8fc0, 0xffb27a, 0.65, 0xf2c4b4, 0x6a5a6a, 0.46, 0xff9a5a, 0.95, 0.05], // sunrise
    [0.05, 0x63a7f2, 0xffd9b5, 0x8fbbe6, 0xffd9ab, 0.7, 0xdbe6f5, 0x7a8a5a, 0.5, 0xffc58a, 0.55, 0.0],
    [0.13, 0x4c9ff5, 0xbfe4ff, 0x8cc2ef, 0xfff3df, 0.74, 0xd4ebff, 0x7d9a55, 0.5, 0xfff0c0, 0.25, 0.0], // day
    [0.37, 0x4c9ff5, 0xc6e7ff, 0x8cc2ef, 0xfff0d8, 0.74, 0xd4ebff, 0x7d9a55, 0.5, 0xfff0c0, 0.25, 0.0],
    [0.45, 0x5e8ee0, 0xffd59c, 0x9db3df, 0xffc07a, 0.74, 0xf3d3b0, 0x7a7a50, 0.48, 0xffb060, 0.65, 0.0], // golden hour
    [0.5, 0x4a4b98, 0xff8f5e, 0x7c5f9a, 0xff8a50, 0.7, 0xe0a4a4, 0x5a4a5a, 0.46, 0xff7040, 1.0, 0.1], // sunset
    [0.55, 0x272a66, 0xa75a86, 0x3a3168, 0x9aa6ff, 0.4, 0x7a74b0, 0x2e2b45, 0.5, 0xc0508a, 0.5, 0.55], // twilight
    [0.62, 0x0c1236, 0x283466, 0x141a40, 0xa9bcff, 0.42, 0x4f63a8, 0x1c2236, 0.56, 0x304080, 0.0, 1.0], // night
    [0.88, 0x0c1236, 0x283466, 0x141a40, 0xa9bcff, 0.42, 0x4f63a8, 0x1c2236, 0.56, 0x304080, 0.0, 1.0],
    [0.95, 0x2d3678, 0x8a6aa0, 0x3a3570, 0xb0a8f0, 0.4, 0x8c7fb8, 0x3a3048, 0.5, 0xd07090, 0.45, 0.4], // pre-dawn
  ];
  const MOON_COLOR = new THREE.Color(0xa9bcff);

  // Phase boundaries (used for names, skipping and lamp timing)
  const PHASES = [
    { name: 'Day', icon: '☀️', start: 0.04 },
    { name: 'Dusk', icon: '🌇', start: 0.44 },
    { name: 'Night', icon: '🌙', start: 0.56 },
    { name: 'Dawn', icon: '🌅', start: 0.94 },
  ];

  class DayNightCycle {
    constructor(opts) {
      opts = opts || {};
      this.period = opts.period || 15; // seconds per full day
      this.t = opts.start == null ? 0.08 : opts.start;
      this.paused = false;
      this.warp = 0; // remaining phase to fast-forward
      this.warpRate = 0;
      this.keys = RAW.map((r) => ({
        t: r[0], top: new THREE.Color(r[1]), hor: new THREE.Color(r[2]), bot: new THREE.Color(r[3]),
        key: new THREE.Color(r[4]), keyI: r[5], hemi: new THREE.Color(r[6]), gnd: new THREE.Color(r[7]), hemiI: r[8],
        glow: new THREE.Color(r[9]), glowAmt: r[10], stars: r[11],
      }));
      this.keys.push(Object.assign({}, this.keys[0], { t: 1 })); // wrap-around sentinel
      // lamp channels: on shortly after dusk begins (0.44), off shortly before dawn (0.94)
      this.channels = {
        bigBen: { on: 0.445, off: 0.935 },
        city: { on: 0.452, off: 0.93 },
        eye: { on: 0.458, off: 0.926 },
        bridge: { on: 0.466, off: 0.922 },
      };
      const s = (this.state = {
        t: 0, hour: 0, phase: 'Day', icon: '☀️', night: 0, dawnMist: 0, lampsOn: false, chime: false,
        sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(), keyDir: new THREE.Vector3(),
        keyColor: new THREE.Color(), keyIntensity: 0,
        skyTop: new THREE.Color(), skyHorizon: new THREE.Color(), skyBottom: new THREE.Color(),
        hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiIntensity: 0,
        glowColor: new THREE.Color(), glowAmt: 0, stars: 0,
        lamps: { bigBen: 0, city: 0, eye: 0, bridge: 0 },
      });
      // initialise lamps to their correct state (no fade-in on load)
      for (const k in this.channels) s.lamps[k] = this._lampTarget(this.channels[k]);
      this._prevHalf = -1;
      this.update(0);
    }

    _lampTarget(ch) {
      return this.t >= ch.on && this.t < ch.off ? 1 : 0;
    }

    /** Smoothstep-eased sampling of the cyclic keyframe list. */
    _sample(t) {
      const K = this.keys, s = this.state;
      let i = 0;
      while (i < K.length - 2 && t >= K[i + 1].t) i++;
      const a = K[i], b = K[i + 1];
      const f = U.smoothstep(0, 1, (t - a.t) / (b.t - a.t));
      s.skyTop.lerpColors(a.top, b.top, f);
      s.skyHorizon.lerpColors(a.hor, b.hor, f);
      s.skyBottom.lerpColors(a.bot, b.bot, f);
      s.keyColor.lerpColors(a.key, b.key, f);
      s.hemiSky.lerpColors(a.hemi, b.hemi, f);
      s.hemiGround.lerpColors(a.gnd, b.gnd, f);
      s.glowColor.lerpColors(a.glow, b.glow, f);
      s.keyIntensity = U.lerp(a.keyI, b.keyI, f);
      s.hemiIntensity = U.lerp(a.hemiI, b.hemiI, f);
      s.glowAmt = U.lerp(a.glowAmt, b.glowAmt, f);
      s.stars = U.lerp(a.stars, b.stars, f);
    }

    update(dt) {
      // advance the clock (paused = frozen time, warp = quick fast-forward)
      let adv = this.paused ? 0 : dt / this.period;
      if (this.warp > 0) {
        const step = Math.min(this.warp, dt * this.warpRate);
        adv += step;
        this.warp -= step;
      }
      this.t = U.fract(this.t + adv);
      const t = this.t, s = this.state;
      s.t = t;
      s.hour = (6 + t * 24) % 24;
      this._sample(t);

      // sun on a tilted arc (east -> high south -> west), moon opposite
      const th = t * TAU;
      s.sunDir.set(Math.cos(th), Math.sin(th) * Math.cos(TILT), Math.sin(th) * Math.sin(TILT));
      s.moonDir.copy(s.sunDir).negate();
      const sunUp = s.sunDir.y > 0;
      const body = sunUp ? s.sunDir : s.moonDir;
      s.keyDir.copy(body);
      // key light fades out as its body reaches the horizon -> seamless sun/moon hand-over
      s.keyIntensity *= U.smoothstep(0.0, 0.12, body.y);
      if (!sunUp) s.keyColor.copy(MOON_COLOR);
      s.night = 1 - U.smoothstep(-0.12, 0.1, s.sunDir.y);
      // spring "morning mist" peaks just after sunrise and burns off before noon
      const dm = U.phaseDist(t, 0.05) / 0.11;
      s.dawnMist = Math.exp(-dm * dm);

      // phase name for the HUD
      let p = PHASES[3];
      for (let i = 0; i < PHASES.length; i++) {
        const a = PHASES[i].start, b = PHASES[(i + 1) % PHASES.length].start;
        if (a < b ? t >= a && t < b : t >= a || t < b) p = PHASES[i];
      }
      s.phase = p.name;
      s.icon = p.icon;

      // lamp channels: boolean schedule -> eased level (time constant ~0.25 s)
      let any = false;
      for (const k in this.channels) {
        const target = this._lampTarget(this.channels[k]);
        s.lamps[k] = U.damp(s.lamps[k], target, 4, dt);
        if (target) any = true;
      }
      s.lampsOn = any;

      // Big Ben chimes at noon and midnight
      const half = Math.floor(s.hour / 12);
      s.chime = this._prevHalf !== -1 && half !== this._prevHalf;
      this._prevHalf = half;
    }

    togglePause() {
      this.paused = !this.paused;
      return this.paused;
    }

    /** Fast-forward smoothly to the start of the next phase (~1 s). */
    skip() {
      let best = 2;
      for (const p of PHASES) {
        const target = p.name === 'Night' ? 0.6 : p.name === 'Day' ? 0.08 : p.start + 0.01;
        const d = U.fract(target - (this.t + this.warp));
        if (d > 0.02 && d < best) best = d;
      }
      this.warp += best;
      this.warpRate = Math.max(this.warp / 1.0, 0.2); // whole skip takes ~1 second
      return best;
    }

    get timeString() {
      const h = Math.floor(this.state.hour), m = Math.floor((this.state.hour % 1) * 60);
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    }
  }

  DayNightCycle.PHASES = PHASES;
  LND.DayNightCycle = DayNightCycle;
})();
