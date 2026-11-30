/* ==========================================================================
 * core.js — pure logic layer (NO Three.js dependency, so it is unit-testable)
 *
 *   • math helpers + seeded RNG
 *   • SEASONS table (palettes, sun path, fog, weather targets)
 *   • SeasonTimeline  – weighted four-season state machine with cross-fade
 *   • DayClock        – 15 s day/night phase clock (+ fast-forward tween)
 *   • solveAtmosphere – (phase, season weights) -> sun/moon/sky/light/fog values
 *   • ParticlePool    – object pool + physics for leaves / petals / snow / rain
 *   • RiverPath / Layout – 2-D helpers used to place landmarks without overlap
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = (root.LondonIsland = root.LondonIsland || {});

  /* ------------------------------------------------------------------ math */
  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const saturate = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const mod = (x, n) => ((x % n) + n) % n;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const smootherstep = (t) => {
    t = clamp(t, 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  };

  /** Small, fast, seedable PRNG (deterministic scene layout, no GC). */
  function mulberry32(seed) {
    let a = seed >>> 0;
    const f = function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.range = (lo, hi) => lo + (hi - lo) * f();
    f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f());
    f.pick = (arr) => arr[Math.floor(f() * arr.length) % arr.length];
    return f;
  }

  /* --------------------------------------------------------- colour (arrays)
   * Colours are plain [r,g,b] arrays in 0..1 ("as authored" sRGB values – the
   * renderer runs the classic non-colour-managed pipeline so what we author is
   * what is displayed).                                                      */
  const hex = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
  const set3 = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
  const mix3 = (a, b, t, o) => {
    o[0] = a[0] + (b[0] - a[0]) * t;
    o[1] = a[1] + (b[1] - a[1]) * t;
    o[2] = a[2] + (b[2] - a[2]) * t;
    return o;
  };
  const mul3 = (a, s, o) => { o[0] = a[0] * s; o[1] = a[1] * s; o[2] = a[2] * s; return o; };

  /* ---------------------------------------------------------------- config */
  const CONFIG = {
    dayPeriod: 15,      // seconds for one full day -> dusk -> night -> dawn -> day loop
    seasonLength: 32,   // seconds each season lasts in auto mode (~2.1 day cycles)
    seasonBlend: 7,     // seconds of smooth cross-fade at the end of each season
    startPhase: 0.12,   // morning light when the page opens
    islandRadius: 17,   // nominal island radius (world units)
    moonMaxElevation: 5 * DEG,   // stylised low moon: at midnight it sits right behind Big Ben's spire in the default view
  };

  /* --------------------------------------------------------------- seasons
   * Every season is described by ONE record. The runtime blends records by the
   * four season weights, so manual jumps, auto progress and mid-transition
   * states all go through exactly the same code path.                       */
  const SEASON_DEFS = [
    {
      id: 'spring', zh: '春', en: 'Spring', icon: '🌸',
      zenith: 0x78b6e6, horizon: 0xe3eef2,                    // pale, humid sky
      sunColor: 0xfff0d4, sunPower: 0.92,
      hemiSky: 0xd2e8f6, hemiGround: 0x8fa874, hemiPower: 1.0,
      fog: 0.0120, mist: 0.95, fogTint: 0xe8f0f4, fogTintAmt: 0.38,   // humid + morning mist
      sunA: 0.80, sunB: 0.00, swing: 140,                      // sun path (see solveAtmosphere)
      cloud: 0xeef2f6, cloudCover: 1.15,
      grass: [1.12, 1.08, 0.90], water: 0x74b9d8,
      canopy: [0xffb7cf, 0x9edc62, 0xffd6e4], pine: 0x3f9a58,
      canopyScale: 1.0, flowers: 1.0, birds: 1.0, fireflies: 0.6,
      leaf: 0, petal: 0.85, snow: 0, rain: 1.0,
      wind: 0.35, banks: 1.0, gold: 0.80,
    },
    {
      id: 'summer', zh: '夏', en: 'Summer', icon: '☀️',
      zenith: 0x2b82e8, horizon: 0xb4e3ff,                    // hot, clear, saturated
      sunColor: 0xfff0c8, sunPower: 1.10,
      hemiSky: 0xbfe0ff, hemiGround: 0xb59a62, hemiPower: 1.0,
      fog: 0.0016, mist: 0.30, fogTint: 0xdff1ff, fogTintAmt: 0.0,
      sunA: 0.74, sunB: 0.14, swing: 156,
      cloud: 0xffffff, cloudCover: 0.8,
      grass: [1.0, 1.0, 1.0], water: 0x2fa8e0,
      canopy: [0x3fa23c, 0x4cb847, 0x2f8f3a], pine: 0x2d7a46,
      canopyScale: 1.0, flowers: 1.0, birds: 1.0, fireflies: 1.0,
      leaf: 0, petal: 0, snow: 0, rain: 0,
      wind: 0.2, banks: 0.0, gold: 0.82,
    },
    {
      id: 'autumn', zh: '秋', en: 'Autumn', icon: '🍁',
      zenith: 0x5d98d6, horizon: 0xffe0b0,                    // golden haze
      sunColor: 0xffd9a0, sunPower: 0.98,
      hemiSky: 0xffe2c0, hemiGround: 0xa86f3c, hemiPower: 0.95,
      fog: 0.0060, mist: 0.80, fogTint: 0xffe6c4, fogTintAmt: 0.20,
      sunA: 0.64, sunB: -0.02, swing: 128,
      cloud: 0xf5e9dc, cloudCover: 1.0,
      grass: [1.5, 0.95, 0.55], water: 0x4d93a3,
      canopy: [0xe0501f, 0xf29a1e, 0xf4cf2e], pine: 0x2a6b40,
      canopyScale: 1.0, flowers: 0.25, birds: 0.7, fireflies: 0.5,
      leaf: 1.0, petal: 0, snow: 0, rain: 0,
      wind: 0.7, banks: 0.3, gold: 0.92,
    },
    {
      id: 'winter', zh: '冬', en: 'Winter', icon: '❄️',
      zenith: 0x8aa9c9, horizon: 0xe8f0f8,                    // cold, pale, low sun
      sunColor: 0xdfeaff, sunPower: 0.88,
      hemiSky: 0xcfdcf0, hemiGround: 0x93a2b8, hemiPower: 1.05,
      fog: 0.0068, mist: 0.50, fogTint: 0xe6eef6, fogTintAmt: 0.25,
      sunA: 0.55, sunB: -0.14, swing: 100,
      cloud: 0xdfe7f1, cloudCover: 1.1,
      grass: [0.82, 0.92, 1.0], water: 0x8fb4d0,
      canopy: [0xe9f1f8, 0xdde8f2, 0xf3f8fc], pine: 0x27573d,
      canopyScale: 0.0, flowers: 0.0, birds: 0.0, fireflies: 0.0,
      leaf: 0, petal: 0, snow: 1.0, rain: 0,
      wind: 0.85, banks: 0.2, gold: 0.38,                      // winter stays cold even when the sun is low
    },
  ];

  // Pre-convert hex colours to arrays once.
  const COLOR_KEYS = ['zenith', 'horizon', 'sunColor', 'hemiSky', 'hemiGround', 'fogTint', 'cloud', 'water', 'pine'];
  const SEASONS = SEASON_DEFS.map((d) => {
    const s = Object.assign({}, d);
    COLOR_KEYS.forEach((k) => { s[k] = hex(d[k]); });
    s.canopy = d.canopy.map(hex);
    s.grass = d.grass.slice();
    return s;
  });
  const NUM_KEYS = ['sunPower', 'hemiPower', 'fog', 'mist', 'fogTintAmt', 'sunA', 'sunB', 'swing',
    'cloudCover', 'canopyScale', 'flowers', 'birds', 'fireflies', 'leaf', 'petal', 'snow', 'rain', 'wind', 'banks', 'gold'];

  /** Blend every season record by the 4 weights into `out` (allocation-free after first call). */
  function blendSeasons(w, out) {
    out = out || {};
    for (const k of COLOR_KEYS) {
      const o = out[k] || (out[k] = [0, 0, 0]);
      o[0] = o[1] = o[2] = 0;
      for (let i = 0; i < 4; i++) {
        const c = SEASONS[i][k], wi = w[i];
        o[0] += c[0] * wi; o[1] += c[1] * wi; o[2] += c[2] * wi;
      }
    }
    for (const k of NUM_KEYS) {
      let v = 0;
      for (let i = 0; i < 4; i++) v += SEASONS[i][k] * w[i];
      out[k] = v;
    }
    const g = out.grass || (out.grass = [0, 0, 0]);
    g[0] = g[1] = g[2] = 0;
    for (let i = 0; i < 4; i++) {
      const c = SEASONS[i].grass, wi = w[i];
      g[0] += c[0] * wi; g[1] += c[1] * wi; g[2] += c[2] * wi;
    }
    if (!out.canopy) out.canopy = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let v = 0; v < 3; v++) {
      const o = out.canopy[v];
      o[0] = o[1] = o[2] = 0;
      for (let i = 0; i < 4; i++) {
        const c = SEASONS[i].canopy[v], wi = w[i];
        o[0] += c[0] * wi; o[1] += c[1] * wi; o[2] += c[2] * wi;
      }
    }
    return out;
  }

  /* ---------------------------------------------------------- SeasonTimeline
   * Auto mode: time runs along a 4*seasonLength loop. A season holds fully
   * until `seasonBlend` seconds before its end, then eases (smootherstep) into
   * the next one – so every transition completes exactly on the boundary.
   * Manual mode: the target becomes a one-hot vector and the live weights chase
   * it with an exponential filter => a smooth ~2 s cross-fade, never a pop.   */
  class SeasonTimeline {
    constructor(opts) {
      opts = opts || {};
      this.length = opts.length || CONFIG.seasonLength;
      this.blend = opts.blend || CONFIG.seasonBlend;
      this.time = 0;
      this.auto = true;
      this.locked = 0;
      this.weights = [1, 0, 0, 0];
      this.target = [1, 0, 0, 0];
      this.index = 0;           // dominant season
      this.progress = 0;        // 0..1 inside the dominant season (auto mode)
    }
    lock(i) { this.auto = false; this.locked = ((i % 4) + 4) % 4; }
    setAuto(on) {
      if (on && !this.auto) this.time = this.locked * this.length + 0.0001;
      this.auto = !!on;
    }
    update(dt) {
      const L = this.length, B = this.blend, T = this.target;
      if (this.auto) {
        this.time = mod(this.time + dt, 4 * L);
        const u = this.time / L, k = Math.floor(u) % 4, f = u - Math.floor(u);
        const fb = 1 - B / L;
        const e = f > fb ? smootherstep((f - fb) / (1 - fb)) : 0;
        T[0] = T[1] = T[2] = T[3] = 0;
        T[k] = 1 - e;
        T[(k + 1) % 4] += e;
        this.progress = f;
      } else {
        T[0] = T[1] = T[2] = T[3] = 0;
        T[this.locked] = 1;
        this.progress = 0;
      }
      // Auto: track the analytic target almost exactly; manual: ~0.6 s time-constant.
      const tau = this.auto ? 0.06 : 0.6;
      const kf = 1 - Math.exp(-dt / tau);
      let best = 0, sum = 0;
      for (let i = 0; i < 4; i++) {
        this.weights[i] += (T[i] - this.weights[i]) * kf;
        sum += this.weights[i];
        if (this.weights[i] > this.weights[best]) best = i;
      }
      if (sum > 0 && Math.abs(sum - 1) > 1e-6) for (let i = 0; i < 4; i++) this.weights[i] /= sum; // keep partition of unity
      this.index = best;
    }
  }

  /* ---------------------------------------------------------------- DayClock
   * phase 0 = sunrise, 0.25 = noon, 0.5 = sunset, 0.75 = midnight.           */
  class DayClock {
    constructor(opts) {
      opts = opts || {};
      this.period = opts.period || CONFIG.dayPeriod;
      this.phase = opts.start != null ? opts.start : CONFIG.startPhase;
      this.paused = false;
      this.scrubbing = false;
      this.speed = 1;
      this.tween = null;
      this.days = 0;               // completed cycles (for debug / audio)
    }
    setPhase(p) { this.phase = mod(p, 1); this.tween = null; }
    /** Fast-forward (never backwards) to `p` in `duration` seconds with ease in/out. */
    jumpTo(p, duration) {
      const delta = mod(p - this.phase, 1);
      if (delta < 0.004) return;
      this.tween = { from: this.phase, delta, dur: duration || 1.4, t: 0 };
    }
    update(dt) {
      if (this.tween) {
        const tw = this.tween;
        tw.t += dt;
        const s = smoothstep(0, 1, tw.t / tw.dur);
        this.phase = mod(tw.from + tw.delta * s, 1);
        if (tw.t >= tw.dur) { this.phase = mod(tw.from + tw.delta, 1); this.tween = null; }
        return;
      }
      if (this.paused || this.scrubbing) return;       // scrubbing = user is dragging the time slider
      const p = this.phase + (dt * this.speed) / this.period;
      if (p >= 1) this.days++;
      this.phase = mod(p, 1);
    }
    /** Clock-face hours (0..24): phase 0 -> 06:00, 0.25 -> 12:00, 0.5 -> 18:00, 0.75 -> 00:00. */
    get hours() { return mod(6 + 24 * this.phase, 24); }
  }

  /* ------------------------------------------------------- atmosphere solver
   * Sun elevation  sin(el) = A·sin(2πφ) + B      (A,B,swing blended per season)
   *   -> summer: higher sun, longer day;  winter: low sun, short day.
   * Sun azimuth swings from -swing° (rise) through 0 (front) to +swing° (set).
   * Sky palette is sampled from elevation keyframes (separate dawn/dusk tables)
   * and the noon keyframe is the *season's* palette – so seasons and time of day
   * compose without a combinatorial palette table.                            */
  const KEY_E = [-30, -16, -7, -1, 5, 14, 32];
  const TWI_EVE = {
    z: [0x060b24, 0x121a4a, 0x252f6e, 0x3b4a92, 0x4a6fb5].map(hex),
    h: [0x172455, 0x3d2f78, 0xc2487a, 0xff6b45, 0xffa24f].map(hex),
  };
  const TWI_MOR = {
    z: [0x060b24, 0x141c4c, 0x39467f, 0x5a6aa8, 0x6f94d4].map(hex),
    h: [0x172455, 0x4b3f86, 0xd77fa2, 0xff9db0, 0xffcfa0].map(hex),
  };
  const GOLD_Z = hex(0x6a8ccf), GOLD_H = hex(0xffd49a);
  const SUNSET_EVE = hex(0xff7a3c), SUNSET_MOR = hex(0xffb27a), SUN_WHITE = [1, 0.97, 0.78];
  const NIGHT_HEMI_SKY = hex(0x8c9eff), NIGHT_HEMI_GROUND = hex(0x2c2858);
  const TWI_HEMI_GROUND = hex(0x4a3050);
  const MOON_COLOR = hex(0xb5c8ff);
  const FILL_DAY = hex(0xfff6ea), FILL_NIGHT = hex(0x8fa6ff);
  const CLOUD_NIGHT = hex(0x2a3560);
  const WHITE = [1, 1, 1];

  function makeKeyTables() {
    const mk = (tw) => ({
      gz: [0, 0, 0], dz: [0, 0, 0], gh: [0, 0, 0], dh: [0, 0, 0],
      z: tw.z.concat([null, null]), h: tw.h.concat([null, null]),
    });
    const eve = mk(TWI_EVE), mor = mk(TWI_MOR);
    // keyframes 5 (golden) and 6 (noon) are dynamic -> share scratch arrays
    [eve, mor].forEach((t) => { t.z[5] = t.gz; t.z[6] = t.dz; t.h[5] = t.gh; t.h[6] = t.dh; });
    return { eve, mor };
  }
  const KEYS = makeKeyTables();

  function sampleKeys(table, e, out) {
    if (e <= KEY_E[0]) return set3(out, table[0]);
    if (e >= KEY_E[6]) return set3(out, table[6]);
    let i = 0;
    while (i < 5 && e > KEY_E[i + 1]) i++;
    const t = smoothstep(0, 1, (e - KEY_E[i]) / (KEY_E[i + 1] - KEY_E[i]));
    return mix3(table[i], table[i + 1], t, out);
  }

  function makeAtmosphere() {
    return {
      phase: 0, hours: 6, morning: true, name: 'Day',
      sunEl: 0, sunAz: 0, elDeg: 0, sunDir: [0, 1, 0],
      moonEl: 0, moonAz: 0, moonDir: [0, 1, 0], moonLightDir: [0, 1, 0],
      day: 1, night: 0, twilight: 0, light: 1, lamps: 0, stars: 0,
      zenith: [0, 0, 0], horizon: [0, 0, 0], nadir: [0, 0, 0], fog: [0, 0, 0], fogDensity: 0.005,
      sunColor: [1, 1, 1], sunIntensity: 1, sunGlowColor: [1, 1, 1], sunGlow: 0, sunDisc: [1, 1, 1], sunVisible: 1,
      moonColor: [0.7, 0.78, 1], moonIntensity: 0, moonGlow: 0, moonVisible: 0,
      hemiSky: [1, 1, 1], hemiGround: [0.5, 0.5, 0.5], hemiIntensity: 0.6,
      fillColor: [1, 1, 1], fillIntensity: 0.15,
      cloud: [1, 1, 1], cloudEmissive: [0, 0, 0], waterGlow: [0, 0, 0],
      season: null,           // blended season record (colours + weather targets)
    };
  }

  const _S = {};              // scratch: blended season record
  const _tmp = [0, 0, 0], _sunset = [0, 0, 0];

  function solveAtmosphere(phase, w, out) {
    const S = blendSeasons(w, _S);
    out.season = S;
    out.phase = phase;
    out.hours = mod(6 + 24 * phase, 24);

    /* ---- sun path ---- */
    const a = TAU * phase;
    const sinEl = clamp(S.sunA * Math.sin(a) + S.sunB, -1, 1);
    const el = Math.asin(sinEl), elDeg = el / DEG;
    const az = -S.swing * DEG * Math.cos(a);
    const ce = Math.cos(el);
    out.sunEl = el; out.sunAz = az; out.elDeg = elDeg;
    out.sunDir[0] = Math.sin(az) * ce; out.sunDir[1] = sinEl; out.sunDir[2] = Math.cos(az) * ce;
    out.morning = Math.cos(a) >= 0;
    // Smooth dawn<->dusk selector: used for everything that is *blended* (never a hard switch at noon/midnight).
    const mornW = smoothstep(-0.25, 0.25, Math.cos(a));

    /* ---- moon: rises (left/back) at phase .5, culminates behind the island at .75, sets (right) at 1.0 ---- */
    const mSin = -Math.sin(a);
    const mEl = Math.asin(clamp(mSin * Math.sin(CONFIG.moonMaxElevation), -1, 1));
    const mAz = Math.PI + 1.15 * Math.cos(TAU * (phase - 0.5));
    out.moonEl = mEl; out.moonAz = mAz;
    const mce = Math.cos(mEl);
    out.moonDir[0] = Math.sin(mAz) * mce; out.moonDir[1] = Math.sin(mEl); out.moonDir[2] = Math.cos(mAz) * mce;
    // The *light* from the moon is lifted so it rims the island nicely (artistic, not astronomical).
    const mlEl = Math.max(mEl, 0) + 24 * DEG, mlc = Math.cos(mlEl);
    out.moonLightDir[0] = Math.sin(mAz) * mlc; out.moonLightDir[1] = Math.sin(mlEl); out.moonLightDir[2] = Math.cos(mAz) * mlc;

    /* ---- day / twilight / night weights from sun elevation ---- */
    const wDay = smoothstep(6, 26, elDeg);
    const wNight = 1 - smoothstep(-16, -3, elDeg);
    const wTwi = Math.max(0, 1 - wDay - wNight);
    out.day = wDay; out.night = wNight; out.twilight = wTwi;
    out.light = smoothstep(-8, 20, elDeg);
    out.stars = wNight * wNight;

    /* ---- sky gradient: elevation keyframes, season palette at the top ---- */
    const K = out.morning ? KEYS.mor : KEYS.eve;
    mix3(S.zenith, GOLD_Z, 0.30, K.gz);
    mix3(S.horizon, GOLD_H, S.gold, K.gh);            // per-season warmth of the golden hour (mostly warm: a 50/50 blue+gold mix goes muddy grey)
    set3(K.dz, S.zenith);
    set3(K.dh, S.horizon);
    sampleKeys(K.z, elDeg, out.zenith);
    sampleKeys(K.h, elDeg, out.horizon);
    mix3(out.horizon, out.zenith, 0.25, out.nadir);
    mul3(out.nadir, 0.86, out.nadir);

    /* ---- fog: colour follows the horizon glow, density follows season + dawn mist ---- */
    mix3(out.horizon, out.zenith, 0.10, out.fog);
    mix3(out.fog, S.fogTint, S.fogTintAmt * wDay, out.fog);
    const dawnBell = smoothstep(-12, 2, elDeg) * (1 - smoothstep(8, 34, elDeg));
    const dawn = mornW * dawnBell + (1 - mornW) * 0.12 * (1 - wNight);   // morning mist peaks at sunrise
    out.fogDensity = S.fog * (1 + S.mist * 1.2 * dawn) * (0.82 + 0.18 * wDay);

    /* ---- sun light ---- */
    const sunUp = smoothstep(-3, 16, elDeg);
    // Exposure budget (classic non-PBR lighting): lit surface ≈ hemi(≈.45) + sun(≈.6) ≈ 1.05 × albedo, shadow ≈ hemi only (≈.35)
    out.sunIntensity = 0.62 * S.sunPower * sunUp;
    const warm = 1 - smoothstep(-2, 24, elDeg);
    const sunset = mix3(SUNSET_EVE, SUNSET_MOR, mornW, _sunset);   // peach at dawn, orange-red at dusk
    mix3(S.sunColor, sunset, warm * 0.85, out.sunColor);
    set3(out.sunGlowColor, mix3(out.sunColor, sunset, 0.4, _tmp));
    out.sunGlow = smoothstep(-9, 0, elDeg) * (1 - 0.35 * smoothstep(25, 60, elDeg));
    mix3(SUN_WHITE, sunset, warm * 0.9, out.sunDisc);
    out.sunVisible = smoothstep(-4, 1, elDeg);

    /* ---- moon light ---- */
    out.moonIntensity = 0.52 * (1 - smoothstep(-10, 4, elDeg));
    set3(out.moonColor, MOON_COLOR);
    out.moonGlow = (1 - wDay) * (0.35 + 0.65 * wNight) * smoothstep(-2.5, 0.5, mEl / DEG);
    out.moonVisible = smoothstep(-2.0, 0.6, mEl / DEG) * (1 - smoothstep(-6, 18, elDeg) * 0.92);

    /* ---- hemisphere (sky / ground bounce) ---- */
    mix3(out.horizon, out.zenith, 0.5, _tmp);
    for (let i = 0; i < 3; i++) {
      out.hemiSky[i] = wDay * S.hemiSky[i] + wTwi * (_tmp[i] * 1.05 + 0.04) + wNight * NIGHT_HEMI_SKY[i];
      const gTwi = S.hemiGround[i] * 0.5 + TWI_HEMI_GROUND[i] * 0.5;
      out.hemiGround[i] = wDay * S.hemiGround[i] + wTwi * gTwi + wNight * NIGHT_HEMI_GROUND[i];
    }
    out.hemiIntensity = wDay * 0.50 * S.hemiPower + wTwi * 0.52 + wNight * 0.62;

    /* ---- camera-fill (headlight) keeps faces readable from every orbit angle ---- */
    mix3(FILL_DAY, FILL_NIGHT, wNight, out.fillColor);
    out.fillIntensity = 0.12 * wDay + 0.10 * wTwi + 0.07 * wNight;

    /* ---- clouds / water reflections ---- */
    mix3(out.horizon, WHITE, 0.35, _tmp);
    for (let i = 0; i < 3; i++) {
      out.cloud[i] = wDay * S.cloud[i] + wTwi * _tmp[i] + wNight * CLOUD_NIGHT[i];
      out.cloudEmissive[i] = out.horizon[i] * 0.34 * wTwi + (i === 2 ? 0.07 : 0.04) * wNight;
      out.waterGlow[i] = out.horizon[i] * (0.38 * wTwi + 0.10 * wDay) + 0.03 * wNight;
    }

    /* ---- street / building lights: ON from the start of dusk, OFF *before* dawn ----
     *   evening: ramp 0->1 while the sun sinks from +22° (golden hour) to -6°
     *   morning: ramp 1->0 while it climbs from -16° to -2° (i.e. *before* sunrise) */
    out.lamps = out.morning ? 1 - smoothstep(-16, -2, elDeg) : 1 - smoothstep(-6, 22, elDeg);

    /* ---- label for the HUD ---- */
    out.name = elDeg > 12 ? 'Day' : elDeg < -10 ? 'Night' : out.morning ? 'Dawn' : 'Dusk';
    return out;
  }

  /* ================================================================ particles
   * Object-pool particle simulation. A fixed number of slots is allocated once
   * (typed arrays); a slot is recycled the moment it lands / leaves the volume,
   * so nothing is created or destroyed at runtime -> flat memory, no GC spikes.
   * `active` (density) decides how many slots may be alive; slots above it fade
   * out and stay hidden – this is how seasons cross-fade their weather.        */
  const PARTICLE_KINDS = {
    leaf:  { fall: [0.85, 1.6], sway: [0.6, 1.5], freq: [1.2, 2.4], spin: [-2.4, 2.4], tumble: [0.7, 1.3], size: [0.34, 0.62], land: [2.5, 6.0], lift: 0.04, flutter: 0.28, fade: 2.2 },
    petal: { fall: [0.55, 1.05], sway: [0.4, 1.0], freq: [1.4, 2.8], spin: [-3.0, 3.0], tumble: [0.9, 1.5], size: [0.22, 0.38], land: [1.5, 3.5], lift: 0.03, flutter: 0.22, fade: 2.0 },
    snow:  { fall: [0.9, 1.9], sway: [0.18, 0.55], freq: [0.8, 1.8], spin: [0, 0], tumble: [0, 0], size: [0.20, 0.42], land: [0, 0], lift: 0, flutter: 0.1, fade: 2.5 },
    rain:  { fall: [15, 21], sway: [0, 0], freq: [1, 1], spin: [0, 0], tumble: [0, 0], size: [0.9, 1.5], land: [0, 0], lift: 0, flutter: 0, fade: 4.0 },
  };

  class ParticlePool {
    /**
     * @param {string} kind    key of PARTICLE_KINDS
     * @param {number} count   pool capacity
     * @param {object} vol     {radius, top, floor}  spawn / kill volume (cylinder around the island)
     * @param {number} seed    RNG seed
     */
    constructor(kind, count, vol, seed) {
      this.kind = kind;
      this.P = PARTICLE_KINDS[kind];
      this.count = count;
      this.vol = vol;
      this.rand = mulberry32(seed || 1);
      const f = () => new Float32Array(count);
      this.x = f(); this.y = f(); this.z = f();
      this.rx = f(); this.ry = f(); this.rz = f();      // orientation angles
      this.fall = f(); this.sway = f(); this.freq = f(); this.phase = f();
      this.spin = f(); this.tumble = f(); this.size = f(); this.timer = f();
      this.scale = f();                                  // fade factor 0..1
      this.tint = new Uint8Array(count);                 // colour variant (0..3)
      this.state = new Uint8Array(count);                // 0 hidden, 1 falling, 2 landed
      this.active = 0;                                   // slots allowed to be alive
      this.alive = 0;                                    // visible slots (stats)
      this._init();
    }
    _init() {
      const r = this.rand, P = this.P;
      for (let i = 0; i < this.count; i++) {
        this.fall[i] = r.range(P.fall[0], P.fall[1]);
        this.sway[i] = r.range(P.sway[0], P.sway[1]);
        this.freq[i] = r.range(P.freq[0], P.freq[1]);
        this.phase[i] = r() * TAU;
        this.spin[i] = r.range(P.spin[0], P.spin[1]);
        this.tumble[i] = r.range(P.tumble[0], P.tumble[1]);
        this.size[i] = r.range(P.size[0], P.size[1]);
        this.tint[i] = r.int(0, 3);
        this.state[i] = 0;
        this.scale[i] = 0;
      }
    }
    setDensity(d) { this.active = Math.round(clamp(d, 0, 1) * this.count); }

    /** Place slot i inside the cylinder. `scatter` = anywhere in height, else just above the top. */
    _spawn(i, scatter) {
      const r = this.rand, v = this.vol;
      const ang = r() * TAU, rad = Math.sqrt(r()) * v.radius;
      this.x[i] = Math.cos(ang) * rad;
      this.z[i] = Math.sin(ang) * rad;
      this.y[i] = scatter ? lerp(v.floor * 0.15, v.top, r()) : v.top + r() * 4;
      this.rx[i] = r() * TAU; this.ry[i] = r() * TAU; this.rz[i] = r() * TAU;
      this.state[i] = 1;
      this.scale[i] = 0;
    }

    /**
     * Advance the simulation.
     * @param {number} dt
     * @param {number} time  global time (s) – drives the sway oscillators
     * @param {object} env   {windX, windZ, ground(x,z) -> y or -Infinity}
     */
    step(dt, time, env) {
      const n = this.count, P = this.P, v = this.vol, r = this.rand;
      const active = this.active;
      let alive = 0;
      for (let i = 0; i < n; i++) {
        const enabled = i < active;
        let st = this.state[i];
        if (st === 0) {
          if (!enabled) continue;
          this._spawn(i, true);
          st = 1;
        }
        if (st === 1) {
          /* --- physics: terminal-velocity fall + sinusoidal sway + wind --- */
          const t = time * this.freq[i] + this.phase[i];
          const sw = this.sway[i];
          const vx = env.windX + Math.sin(t) * sw;
          const vz = env.windZ + Math.cos(t * 0.83 + this.phase[i] * 1.7) * sw * 0.7;
          const vy = -this.fall[i] * (1 + P.flutter * Math.sin(t * 2.1));
          this.x[i] += vx * dt; this.y[i] += vy * dt; this.z[i] += vz * dt;
          if (this.tumble[i] > 0) {                       // leaf / petal tumbling
            this.rz[i] = this.phase[i] + this.tumble[i] * Math.sin(t + 0.7);
            this.rx[i] = this.phase[i] * 0.5 + this.tumble[i] * 0.8 * Math.cos(t * 1.3);
            this.ry[i] += this.spin[i] * dt;
          }
          // ground test (inside island radius) / void floor
          const gy = env.ground(this.x[i], this.z[i]);
          if (this.y[i] <= gy) {
            if (P.land[1] > 0 && enabled) {               // settle on the grass for a while, then fade
              st = 2; this.state[i] = 2;
              this.y[i] = gy + P.lift;
              this.rx[i] = -Math.PI / 2 + (r() - 0.5) * 0.5;
              this.rz[i] = 0;
              this.timer[i] = r.range(P.land[0], P.land[1]);
            } else {
              this._recycle(i, enabled);
            }
          } else if (this.y[i] < v.floor) {
            this._recycle(i, enabled);
          } else if (Math.abs(this.x[i]) > v.radius * 1.5 || Math.abs(this.z[i]) > v.radius * 1.5) {
            this._recycle(i, enabled);                    // blown far outside -> recycle
          }
          // fade in while enabled, fade out when density dropped
          if (enabled) this.scale[i] = Math.min(1, this.scale[i] + dt * P.fade);
          else {
            this.scale[i] -= dt * P.fade * 0.8;
            if (this.scale[i] <= 0) { this.scale[i] = 0; this.state[i] = 0; }
          }
        } else {                                          // landed: stay glued to the (bobbing) grass, then fade
          const gl = env.ground(this.x[i], this.z[i]);
          if (gl > -1e8) this.y[i] = gl + P.lift;
          this.timer[i] -= dt;
          if (this.timer[i] <= 0 || !enabled) {
            this.scale[i] -= dt * 1.6;
            if (this.scale[i] <= 0) this._recycle(i, enabled);
          }
        }
        if (this.state[i] !== 0 && this.scale[i] > 0.001) alive++;
      }
      this.alive = alive;
    }
    _recycle(i, enabled) {
      if (enabled) this._spawn(i, false);
      else { this.state[i] = 0; this.scale[i] = 0; }
    }
  }

  /* ============================================================= 2-D layout */
  /** Catmull-Rom helper for scalars */
  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }

  /** Island outline radius as a function of angle (shared by island mesh, river, props, particles). */
  function islandRadiusAt(theta) {
    const R = CONFIG.islandRadius;
    return R * (1 + 0.045 * Math.sin(2 * theta + 0.6) + 0.035 * Math.sin(3 * theta + 2.1) + 0.02 * Math.sin(5 * theta + 0.3));
  }

  /**
   * River centre-line through control points [x, z, width]. Sampled densely, then
   * truncated where it crosses the island rim (`exit` tells the waterfall where to start).
   */
  class RiverPath {
    constructor(ctrl, rimMargin) {
      const stepsPer = 14, N = ctrl.length;
      const xs = [], zs = [], ws = [];
      for (let i = 0; i < N - 1; i++) {
        const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(N - 1, i + 2)];
        for (let s = 0; s < stepsPer; s++) {
          const t = s / stepsPer;
          xs.push(catmull(p0[0], p1[0], p2[0], p3[0], t));
          zs.push(catmull(p0[1], p1[1], p2[1], p3[1], t));
          ws.push(catmull(p0[2], p1[2], p2[2], p3[2], t));
        }
      }
      xs.push(ctrl[N - 1][0]); zs.push(ctrl[N - 1][1]); ws.push(ctrl[N - 1][2]);
      // truncate at the rim
      let end = xs.length, exited = false;
      for (let i = 1; i < xs.length; i++) {
        const th = Math.atan2(zs[i], xs[i]);
        if (Math.hypot(xs[i], zs[i]) > islandRadiusAt(th) - (rimMargin || 0.2)) { end = i + 1; exited = true; break; }
      }
      this.x = xs.slice(0, end); this.z = zs.slice(0, end); this.w = ws.slice(0, end);
      const n = this.x.length;
      this.tx = new Array(n); this.tz = new Array(n); this.s = new Array(n);
      let acc = 0;
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        let dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
        const l = Math.hypot(dx, dz) || 1;
        this.tx[i] = dx / l; this.tz[i] = dz / l;
        if (i > 0) acc += Math.hypot(this.x[i] - this.x[i - 1], this.z[i] - this.z[i - 1]);
        this.s[i] = acc;
      }
      this.length = acc;
      this.exited = exited;
      const L = n - 1;
      this.exit = { x: this.x[L], z: this.z[L], tx: this.tx[L], tz: this.tz[L], w: this.w[L] };
    }
    /** Interpolated sample at arc-length s (clamped). */
    at(s, o) {
      o = o || {};
      s = clamp(s, 0, this.length);
      let i = 0;
      const n = this.s.length;
      while (i < n - 2 && this.s[i + 1] < s) i++;
      const seg = this.s[i + 1] - this.s[i] || 1, t = (s - this.s[i]) / seg;
      o.x = lerp(this.x[i], this.x[i + 1], t); o.z = lerp(this.z[i], this.z[i + 1], t);
      o.w = lerp(this.w[i], this.w[i + 1], t);
      let tx = lerp(this.tx[i], this.tx[i + 1], t), tz = lerp(this.tz[i], this.tz[i + 1], t);
      const l = Math.hypot(tx, tz) || 1; o.tx = tx / l; o.tz = tz / l;
      return o;
    }
    /** Nearest distance from (x,z) to the water surface edge (negative inside the river). */
    edgeDistance(x, z) {
      let best = Infinity;
      for (let i = 0; i < this.x.length; i++) {
        const d = Math.hypot(x - this.x[i], z - this.z[i]) - this.w[i] * 0.5;
        if (d < best) best = d;
      }
      return best;
    }
    /** Arc-length of the sample nearest to (x,z). */
    nearestS(x, z) {
      let best = Infinity, bi = 0;
      for (let i = 0; i < this.x.length; i++) {
        const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2;
        if (d < best) { best = d; bi = i; }
      }
      return this.s[bi];
    }
  }

  /** Collision registry so random props never land on landmarks / water. */
  class Layout {
    constructor() { this.shapes = []; }
    circle(x, z, r, tag) { this.shapes.push({ t: 0, x, z, r, tag }); return this; }
    /** Oriented rectangle: half extents hw (local x) / hd (local z), rotation `rot` about +y (three.js convention). */
    rect(x, z, hw, hd, rot, tag) { this.shapes.push({ t: 1, x, z, hw, hd, c: Math.cos(rot || 0), s: Math.sin(rot || 0), tag }); return this; }
    path(path, extra, tag) { this.shapes.push({ t: 2, path, extra: extra || 0, tag }); return this; }
    /** Is a disc of radius r at (x,z) free of every registered shape and inside the island? */
    free(x, z, r, ignoreTag) {
      const th = Math.atan2(z, x);
      if (Math.hypot(x, z) + r > islandRadiusAt(th) - 0.9) return false;
      const ig = ignoreTag ? (Array.isArray(ignoreTag) ? ignoreTag : [ignoreTag]) : null;   // tag or list of tags to skip
      for (const sh of this.shapes) {
        if (ig && ig.indexOf(sh.tag) >= 0) continue;
        if (sh.t === 0) {
          if (Math.hypot(x - sh.x, z - sh.z) < r + sh.r) return false;
        } else if (sh.t === 1) {
          const dx = x - sh.x, dz = z - sh.z;
          // three.js rotation.y = +a maps local +x to (cos a, 0, -sin a): inverse rotation below
          const lx = dx * sh.c - dz * sh.s, lz = dx * sh.s + dz * sh.c;
          const ox = Math.max(Math.abs(lx) - sh.hw, 0), oz = Math.max(Math.abs(lz) - sh.hd, 0);
          if (Math.hypot(ox, oz) < r) return false;
        } else {
          if (sh.path.edgeDistance(x, z) < r + sh.extra) return false;
        }
      }
      return true;
    }
  }

  /**
   * Ping-pong mover along a SplinePath/RiverPath (boat on the Thames, bus on the embankment).
   * Drives to one end, waits, performs a smooth U-turn on the spot, drives back.
   * Output: x, z, heading (rotation.y for a model whose forward axis is local +x).
   */
  class Shuttle {
    constructor(path, s0, s1, speed, pause, turnTime) {
      this.path = path; this.s0 = s0; this.s1 = s1; this.speed = speed;
      this.pause = pause == null ? 1.2 : pause; this.turnTime = turnTime || 1.4;
      this.s = s0; this.dir = 1; this.mode = 0; this.timer = 0; this.turn = 0;
      this.x = 0; this.z = 0; this.heading = 0; this.moving = true;
      this._o = {};
      this._apply(0);
    }
    _apply(extra) {
      const o = this.path.at(this.s, this._o);
      this.x = o.x; this.z = o.z;
      this.heading = Math.atan2(-o.tz * this.dir, o.tx * this.dir) + extra;
    }
    update(dt) {
      if (this.mode === 0) {                           // driving
        this.s += this.dir * this.speed * dt;
        this.moving = true;
        const end = this.dir > 0 ? this.s1 : this.s0;
        if ((this.dir > 0 && this.s >= end) || (this.dir < 0 && this.s <= end)) { this.s = end; this.mode = 1; this.timer = 0; }
        this._apply(0);
      } else if (this.mode === 1) {                    // waiting at the terminus
        this.timer += dt; this.moving = false;
        if (this.timer >= this.pause) { this.mode = 2; this.turn = 0; }
        this._apply(0);
      } else {                                         // U-turn
        this.turn += dt / this.turnTime; this.moving = false;
        const e = smoothstep(0, 1, this.turn);
        this._apply(Math.PI * e);
        if (this.turn >= 1) { this.dir = -this.dir; this.mode = 0; this._apply(0); }
      }
    }
  }

  NS.core = {
    TAU, DEG, clamp, lerp, saturate, mod, smoothstep, smootherstep, mulberry32,
    hex, set3, mix3, mul3, CONFIG, SEASONS, blendSeasons,
    SeasonTimeline, DayClock, makeAtmosphere, solveAtmosphere,
    ParticlePool, PARTICLE_KINDS, RiverPath, SplinePath: RiverPath, Layout, Shuttle, islandRadiusAt, catmull,
  };
})(typeof window !== 'undefined' ? window : globalThis);
