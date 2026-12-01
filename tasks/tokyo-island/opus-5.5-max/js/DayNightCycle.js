/* =============================================================================
 * DayNightCycle.js
 * Drives time of day.  One full cycle (day → dusk → night → dawn → day) lasts
 * `duration` seconds (15 s by default) and is represented by a normalised
 * phase t ∈ [0, 1):
 *
 *     t = 0.000  12:00  noon            t = 0.500  00:00  midnight
 *     t = 0.170  16:04  dusk begins  →  landmark lights switch on
 *     t = 0.226  17:25  sunset         t = 0.710  05:02  lights switched off
 *     t = 0.720  05:16  dawn begins    t = 0.774  06:34  sunrise
 *
 * Every visual quantity (sky gradient, fog, hemisphere + key light colours and
 * intensities, star opacity, cloud tint…) is described by 8 keyframes evenly
 * spaced around the cycle and blended with a cyclic Catmull-Rom spline, which
 * is C1-continuous — colours never "kink" at a keyframe and t = 1 wraps
 * seamlessly back to t = 0.
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const { clamp, smoothstep, fract, lerp } = TI.MathX;

  /* Keyframe k sits at t = k / 8 (every 1.875 s at 1× speed). */
  const KEYS = [
    { // 0 — noon
      skyTop: 0x2a7edc, skyHorizon: 0x96d0f4, skyBottom: 0xcfe8f7,
      hemiSky: 0xe2f2ff, hemiGround: 0x7f8f68, hemi: 0.56,
      sunColor: 0xfff3df, sun: 0.74, moonColor: 0xa9bcff, moon: 0.0,
      glowColor: 0xfff1c4, glow: 0.42, stars: 0.0, cloud: 0x1c2027,
    },
    { // 1 — afternoon (15:00)
      skyTop: 0x3a7ed6, skyHorizon: 0xf6dcb6, skyBottom: 0xf1e1cf,
      hemiSky: 0xffecd4, hemiGround: 0x7b7a5c, hemi: 0.53,
      sunColor: 0xffe0ac, sun: 0.7, moonColor: 0xa9bcff, moon: 0.0,
      glowColor: 0xffd498, glow: 0.62, stars: 0.0, cloud: 0x2a2018,
    },
    { // 2 — dusk (18:00): sun just set, sky on fire
      skyTop: 0x30388a, skyHorizon: 0xff8e5c, skyBottom: 0xdc6f7c,
      hemiSky: 0xffa889, hemiGround: 0x4c3a60, hemi: 0.5,
      sunColor: 0xff8a4c, sun: 0.5, moonColor: 0xa9bcff, moon: 0.3,
      glowColor: 0xff7638, glow: 1.0, stars: 0.22, cloud: 0x5c2a3c,
    },
    { // 3 — blue hour / early night (21:00)
      skyTop: 0x141a4c, skyHorizon: 0x3c3777, skyBottom: 0x262a5e,
      hemiSky: 0x5a68bc, hemiGround: 0x241e3c, hemi: 0.5,
      sunColor: 0xff8a4c, sun: 0.3, moonColor: 0xaabdff, moon: 0.4,
      glowColor: 0x6a4a9a, glow: 0.18, stars: 0.85, cloud: 0x181c40,
    },
    { // 4 — midnight
      skyTop: 0x070b27, skyHorizon: 0x1e2b60, skyBottom: 0x141b42,
      hemiSky: 0x4d5fb3, hemiGround: 0x17162c, hemi: 0.48,
      sunColor: 0xff8a4c, sun: 0.3, moonColor: 0xb6c7ff, moon: 0.45,
      glowColor: 0x3a3a7a, glow: 0.05, stars: 1.0, cloud: 0x11163a,
    },
    { // 5 — small hours (03:00)
      skyTop: 0x0b1032, skyHorizon: 0x272f68, skyBottom: 0x191e48,
      hemiSky: 0x5060b2, hemiGround: 0x1a1830, hemi: 0.48,
      sunColor: 0xffa070, sun: 0.3, moonColor: 0xb6c7ff, moon: 0.42,
      glowColor: 0x4a3a80, glow: 0.12, stars: 0.95, cloud: 0x14183c,
    },
    { // 6 — dawn (06:00): peach & lavender
      skyTop: 0x4b5aa8, skyHorizon: 0xffb28e, skyBottom: 0xe7a2ba,
      hemiSky: 0xffc7b5, hemiGround: 0x4c4667, hemi: 0.52,
      sunColor: 0xffb48a, sun: 0.5, moonColor: 0xb6c7ff, moon: 0.3,
      glowColor: 0xff9e78, glow: 0.92, stars: 0.18, cloud: 0x4c2c46,
    },
    { // 7 — morning (09:00)
      skyTop: 0x4c99e6, skyHorizon: 0xffe6cb, skyBottom: 0xe3f0f8,
      hemiSky: 0xecf5ff, hemiGround: 0x76876a, hemi: 0.55,
      sunColor: 0xfff0d4, sun: 0.7, moonColor: 0xa9bcff, moon: 0.0,
      glowColor: 0xffe4b4, glow: 0.5, stars: 0.0, cloud: 0x262024,
    },
  ];
  const COLOR_PROPS = ['skyTop', 'skyHorizon', 'skyBottom', 'hemiSky', 'hemiGround', 'sunColor', 'moonColor', 'glowColor', 'cloud'];
  const SCALAR_PROPS = ['hemi', 'sun', 'moon', 'glow', 'stars'];
  const N = KEYS.length;

  // Pre-convert hex colours to [r, g, b] once.
  const KEYDATA = KEYS.map((k) => {
    const o = {};
    for (const p of COLOR_PROPS) {
      const c = new THREE.Color(k[p]);
      o[p] = [c.r, c.g, c.b];
    }
    for (const p of SCALAR_PROPS) o[p] = k[p];
    return o;
  });

  /** Uniform Catmull-Rom spline through p1→p2 (p0, p3 are the neighbours). */
  function catmullRom(p0, p1, p2, p3, u) {
    const u2 = u * u;
    const u3 = u2 * u;
    return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
  }

  /* --- Sun / moon: lighting orbit ----------------------------------------
   * The shadow-casting key light follows a tilted circle whose centre sits
   * below the island (so the sun really sets "into" the sea of clouds) and is
   * tilted towards the default viewpoint: morning light from the left, noon
   * light from the front-top, evening light from the right — the camera sees
   * the lit, cel-shaded faces.  The moon is always diametrically opposite.
   */
  const ORBIT_CENTER = new THREE.Vector3(0, -12, 40);
  const ORBIT_RADIUS = 85;
  const ORBIT_TILT = 0.35;
  const AXIS_X = new THREE.Vector3(1, 0, 0);
  const AXIS_U = new THREE.Vector3(0, Math.cos(ORBIT_TILT), Math.sin(ORBIT_TILT));
  // cos(angle) at which the lighting orbit crosses the horizon (sunrise/sunset)
  const HORIZON_COS = -ORBIT_CENTER.y / (ORBIT_RADIUS * AXIS_U.y);

  /* --- Sun / moon: visible discs ------------------------------------------
   * The camera looks slightly down at the island, so only a thin band of sky
   * above the horizon is on screen.  The visible sun & moon therefore travel
   * a low "backdrop" arc behind the island (seen from the default view):
   * rising on the left, culminating just under the top edge, setting on the
   * right.  The arc shares the lighting orbit's angle, so the discs cross the
   * horizon at exactly the moment the key light fades in / out.
   */
  const BACKDROP = { dist: 120, spread: 75, rise: 16 };

  /* --- Lighting schedule (phase values) ----------------------------------- */
  const LIGHTS_ON = [0.17, 0.205];   // ramp 0 → 1 as dusk begins
  const LIGHTS_OFF = [0.675, 0.71];  // ramp 1 → 0 before dawn begins (0.72)
  const PHASES = [
    { id: 'day', start: 0.85 },
    { id: 'dusk', start: 0.17 },
    { id: 'night', start: 0.31 },
    { id: 'dawn', start: 0.72 },
  ];

  class DayNightCycle {
    /**
     * @param {{duration?:number, start?:number}} [opts]
     */
    constructor(opts) {
      opts = opts || {};
      this.duration = opts.duration || 15; // seconds per full cycle (spec: 15 s)
      this.t = opts.start !== undefined ? opts.start : 0.93;
      this.timeScale = 1;
      this.paused = false;
      this._travel = null; // fast-forward target for "skip to next phase"
      this._listeners = { phase: [], lights: [] };
      this._lastPhase = null;
      this._lightsOn = null;
      // backdrop frame for the visible sun/moon arc (default camera azimuth)
      const az = opts.viewAzimuth !== undefined ? opts.viewAzimuth : 0.62;
      this._bdBack = new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az));
      this._bdRight = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));

      const C = () => new THREE.Color();
      const V = () => new THREE.Vector3();
      this.state = {
        t: this.t, phase: 'day',
        skyTop: C(), skyHorizon: C(), skyBottom: C(), fogColor: C(),
        hemiSky: C(), hemiGround: C(), sunColor: C(), moonColor: C(), glowColor: C(), cloudEmissive: C(),
        hemiIntensity: 0, sunIntensity: 0, moonIntensity: 0, glowStrength: 0, starOpacity: 0,
        sunPos: V(), moonPos: V(), sunDir: V(), moonDir: V(),
        sunVisDir: V(), moonVisDir: V(), // where the sun / moon discs are drawn
        sunVisibility: 0, moonVisibility: 0,
        keyColor: C(), keyDir: V(), keyIntensity: 0,
        lightLevel: 0, dayFactor: 1, nightFactor: 0,
        lightTint: C(), // approximate incoming light colour for unlit shaders (water…)
      };
      this._sampled = {};
      for (const p of COLOR_PROPS) this._sampled[p] = C();
      this._evaluate();
    }

    /* ------------------------------------------------------------ control */
    setTimeScale(s) {
      this.timeScale = clamp(s, 0.1, 16);
    }

    togglePause() {
      this.paused = !this.paused;
      return this.paused;
    }

    /** Smoothly fast-forward (≈1.2 s) to the start of the next phase. */
    skipToNextPhase() {
      const order = ['day', 'dusk', 'night', 'dawn'];
      const targets = { dusk: 0.19, night: 0.36, dawn: 0.75, day: 0.92 };
      const next = order[(order.indexOf(this.state.phase) + 1) % 4];
      let dist = fract(targets[next] - this.t);
      if (dist < 0.01) dist += 1;
      this._travel = { remaining: dist, speed: dist / 1.2 };
      return next;
    }

    on(event, fn) {
      if (this._listeners[event]) this._listeners[event].push(fn);
    }

    _emit(event, a, b) {
      for (const fn of this._listeners[event]) fn(a, b);
    }

    /* ------------------------------------------------------------- update */
    update(dt) {
      if (this._travel) {
        const step = Math.min(this._travel.remaining, this._travel.speed * dt);
        this.t = fract(this.t + step);
        this._travel.remaining -= step;
        if (this._travel.remaining <= 1e-5) this._travel = null;
      } else if (!this.paused) {
        this.t = fract(this.t + (dt * this.timeScale) / this.duration);
      }
      this._evaluate();
    }

    /** Light level (0…1) for any phase.  Smooth ramps so lamps fade/sweep, never pop. */
    lightLevelAt(t) {
      t = fract(t);
      return smoothstep(LIGHTS_ON[0], LIGHTS_ON[1], t) * (1 - smoothstep(LIGHTS_OFF[0], LIGHTS_OFF[1], t));
    }

    /** Same schedule shifted by `delay` (fraction of a cycle) — staggers landmarks. */
    lightLevelDelayed(delay) {
      return this.lightLevelAt(this.t - delay);
    }

    phaseAt(t) {
      t = fract(t);
      if (t >= PHASES[0].start || t < PHASES[1].start) return 'day';
      if (t < PHASES[2].start) return 'dusk';
      if (t < PHASES[3].start) return 'night';
      return 'dawn';
    }

    /** 24 h clock string for the HUD (t = 0 ↔ 12:00). */
    clockString() {
      const minutes = Math.floor(fract(0.5 + this.t) * 1440);
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    }

    orbitPoint(angle, out) {
      return out.copy(ORBIT_CENTER)
        .addScaledVector(AXIS_X, Math.sin(angle) * ORBIT_RADIUS)
        .addScaledVector(AXIS_U, Math.cos(angle) * ORBIT_RADIUS);
    }

    /** Direction of the visible disc on the low backdrop arc (same angle as the light). */
    backdropDir(angle, out) {
      out.copy(this._bdBack).multiplyScalar(BACKDROP.dist)
        .addScaledVector(this._bdRight, Math.sin(angle) * BACKDROP.spread);
      out.y = BACKDROP.rise * (Math.cos(angle) - HORIZON_COS); // y = 0 exactly at sunrise / sunset
      return out.normalize();
    }

    /** Recompute the full lighting state for the current phase. */
    _evaluate() {
      const st = this.state;
      const t = this.t;
      st.t = t;

      // 1. Keyframe blend: segment i (keyframes i-1 … i+2), local parameter u.
      const x = fract(t) * N;
      const i1 = Math.floor(x) % N;
      const u = x - Math.floor(x);
      const k0 = KEYDATA[(i1 - 1 + N) % N];
      const k1 = KEYDATA[i1];
      const k2 = KEYDATA[(i1 + 1) % N];
      const k3 = KEYDATA[(i1 + 2) % N];
      for (const p of COLOR_PROPS) {
        const a = k0[p], b = k1[p], c = k2[p], d = k3[p];
        this._sampled[p].setRGB(
          clamp(catmullRom(a[0], b[0], c[0], d[0], u), 0, 1),
          clamp(catmullRom(a[1], b[1], c[1], d[1], u), 0, 1),
          clamp(catmullRom(a[2], b[2], c[2], d[2], u), 0, 1)
        );
      }
      const sc = (p) => Math.max(0, catmullRom(k0[p], k1[p], k2[p], k3[p], u));
      const S = this._sampled;
      st.skyTop.copy(S.skyTop);
      st.skyHorizon.copy(S.skyHorizon);
      st.skyBottom.copy(S.skyBottom);
      st.fogColor.copy(S.skyHorizon).lerp(S.skyBottom, 0.25);
      st.hemiSky.copy(S.hemiSky);
      st.hemiGround.copy(S.hemiGround);
      st.sunColor.copy(S.sunColor);
      st.moonColor.copy(S.moonColor);
      st.glowColor.copy(S.glowColor);
      st.cloudEmissive.copy(S.cloud);
      st.hemiIntensity = sc('hemi');
      st.sunIntensity = sc('sun');
      st.moonIntensity = sc('moon');
      st.glowStrength = sc('glow');
      st.starOpacity = clamp(sc('stars'), 0, 1);

      // 2. Celestial positions: sun angle 0 = noon; the moon is opposite.
      const angle = t * Math.PI * 2;
      this.orbitPoint(angle, st.sunPos);
      this.orbitPoint(angle + Math.PI, st.moonPos);
      st.sunDir.copy(st.sunPos).normalize();
      st.moonDir.copy(st.moonPos).normalize();
      this.backdropDir(angle, st.sunVisDir);
      this.backdropDir(angle + Math.PI, st.moonVisDir);
      st.sunVisibility = smoothstep(-0.03, 0.12, st.sunDir.y);
      st.moonVisibility = smoothstep(-0.03, 0.12, st.moonDir.y);

      // 3. One shadow-casting key light follows whichever body is higher.
      //    The hand-over happens while BOTH are below the horizon (intensity
      //    0), so the jump in direction is never visible.
      if (st.sunDir.y >= st.moonDir.y) {
        st.keyDir.copy(st.sunDir);
        st.keyColor.copy(st.sunColor);
        st.keyIntensity = st.sunIntensity * st.sunVisibility;
      } else {
        st.keyDir.copy(st.moonDir);
        st.keyColor.copy(st.moonColor);
        st.keyIntensity = st.moonIntensity * st.moonVisibility;
      }

      st.dayFactor = smoothstep(-0.05, 0.25, st.sunDir.y);
      st.nightFactor = 1 - smoothstep(-0.28, 0.02, st.sunDir.y);
      st.lightLevel = this.lightLevelAt(t);

      // Approximate light colour reaching unlit/custom-shaded surfaces.
      st.lightTint.copy(st.hemiSky).multiplyScalar(st.hemiIntensity * 1.05)
        .add(_tmpC.copy(st.keyColor).multiplyScalar(st.keyIntensity * 0.75));
      st.lightTint.r = Math.min(st.lightTint.r, 1.15);
      st.lightTint.g = Math.min(st.lightTint.g, 1.15);
      st.lightTint.b = Math.min(st.lightTint.b, 1.15);

      // 4. Events (phase label changes, lights switched on/off).
      const phase = this.phaseAt(t);
      st.phase = phase;
      if (phase !== this._lastPhase) {
        const prev = this._lastPhase;
        this._lastPhase = phase;
        this._emit('phase', phase, prev);
      }
      const on = st.lightLevel > 0.5;
      if (on !== this._lightsOn) {
        const first = this._lightsOn === null;
        this._lightsOn = on;
        if (!first) this._emit('lights', on);
      }
    }

    /* --------------------------------------------- scene lights + fog */
    /**
     * Creates the hemisphere (sky/ground ambient) light, the single
     * shadow-casting key light (sun or moon) and the distance fog.
     * Lights are never added/removed later — only colours and intensities
     * change — so shader programs are compiled once and never hitch.
     */
    createLights(scene, opts) {
      opts = opts || {};
      this.scene = scene;
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x445544, 0.5);
      scene.add(this.hemi);

      const key = (this.key = new THREE.DirectionalLight(0xffffff, 0.7));
      key.castShadow = opts.shadows !== false;
      const size = opts.shadowMapSize || 2048;
      key.shadow.mapSize.set(size, size);
      const cam = key.shadow.camera;
      cam.left = -13; cam.right = 13; cam.top = 13; cam.bottom = -13;
      cam.near = 1; cam.far = 140;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.035;
      scene.add(key);
      scene.add(key.target);

      scene.fog = new THREE.Fog(0xbfe3f5, 40, 260);
      this._focus = new THREE.Vector3(0, 1.5, 0);
    }

    /** Push the evaluated state into the three.js lights + fog. */
    applyToScene(focus) {
      const st = this.state;
      const f = focus || this._focus;
      this.hemi.color.copy(st.hemiSky);
      this.hemi.groundColor.copy(st.hemiGround);
      this.hemi.intensity = st.hemiIntensity;
      this.key.color.copy(st.keyColor);
      this.key.intensity = st.keyIntensity;
      // Keep the light (and its orthographic shadow frustum) centred on the island.
      this.key.position.copy(f).addScaledVector(st.keyDir, 60);
      this.key.target.position.copy(f);
      this.scene.fog.color.copy(st.fogColor);
    }

    /** 0…1 "how far into dusk" — used for warm tints (sun disc colour etc.). */
    get duskiness() {
      return 1 - smoothstep(0.0, 0.4, this.state.sunDir.y);
    }
  }

  const _tmpC = new THREE.Color();
  DayNightCycle.KEYFRAMES = KEYS;
  DayNightCycle.LIGHTS_ON = LIGHTS_ON;
  DayNightCycle.LIGHTS_OFF = LIGHTS_OFF;
  DayNightCycle.lerp = lerp;
  TI.DayNightCycle = DayNightCycle;
})(window);
