/* global THREE, Utils */
/**
 * DayNightCycle — pure "state producer" for the 15-second day/night loop.
 *
 * It never touches the scene directly. Every frame it advances the cycle time
 * and evaluates a smooth blend between hand-tuned keyframes (sky colours, fog,
 * light colours / intensities, star & moon visibility, …).  The App then
 * applies `cycle.state` to the sky dome, lights, fog, clouds and landmarks.
 *
 * Phase layout (phase = time / period, in [0,1)):
 *   0.00 – 0.36  Day     (sun rises to its zenith at 0.20 and starts dropping)
 *   0.36 – 0.53  Dusk    (golden hour → sunset at 0.45 → twilight)
 *   0.53 – 0.90  Night   (moon up, stars fully visible)
 *   0.90 – 1.00  Dawn    (pre-dawn purple → sunrise at 0.95 → day)
 */
class DayNightCycle {
  constructor(options) {
    options = options || {};
    this.period = options.period || 15;          // seconds for one full rotation
    this.time = options.startTime != null ? options.startTime : 0.6;
    this.speed = 1;                               // multiplier (keyboard shortcuts)
    this.paused = false;

    // Convert keyframe hex colours to THREE.Color once.
    this.keyframes = DayNightCycle.KEYFRAMES.map((k) => {
      const out = { t: k.t };
      for (const key of Object.keys(k)) {
        if (key === 't') continue;
        out[key] = DayNightCycle.COLOR_KEYS.indexOf(key) >= 0 ? new THREE.Color(k[key]) : k[key];
      }
      return out;
    });

    this.state = {
      phase: 0,
      label: 'day',
      clock: '06:00',
      skyTop: new THREE.Color(), skyHorizon: new THREE.Color(), skyBottom: new THREE.Color(),
      fog: new THREE.Color(), fogNear: 40, fogFar: 170,
      sunColor: new THREE.Color(), sunIntensity: 1,
      hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiIntensity: 0.8,
      cloudColor: new THREE.Color(),
      moonIntensity: 0, starOpacity: 0,
      sunDir: new THREE.Vector3(0, 1, 0), moonDir: new THREE.Vector3(0, -1, 0),
      sunElevation: 1,
      lightsOn: 0,          // 0..1 — landmark lighting (ramps on at dusk, off before dawn)
      nightFactor: 0        // 0..1 — "how dark is it" (audio / leaf glow)
    };
    this._evaluate();
  }

  /** Advance the cycle. dt is real seconds; speed scales it. */
  update(dt) {
    if (!this.paused) {
      this.time = (this.time + dt * this.speed) % this.period;
      if (this.time < 0) this.time += this.period;
    }
    this._evaluate();
  }

  setSpeed(s) { this.speed = s; }
  togglePause() { this.paused = !this.paused; return this.paused; }

  /**
   * Core transition logic.
   * 1. Find the two keyframes surrounding the current phase (wrapping at 1.0).
   * 2. Ease the local parameter with smoothstep so each segment starts/ends with
   *    zero velocity — removes visible "kinks" at keyframe boundaries.
   * 3. Lerp every colour with Color.lerpColors (linear space) and every scalar with lerp.
   */
  _evaluate() {
    const s = this.state;
    const phase = this.time / this.period;
    s.phase = phase;

    const frames = this.keyframes;
    let a = frames[frames.length - 1];
    let b = frames[0];
    let span = 1 - a.t + b.t;
    let local = phase >= a.t ? phase - a.t : phase + (1 - a.t);
    for (let i = 0; i < frames.length - 1; i++) {
      if (phase >= frames[i].t && phase < frames[i + 1].t) {
        a = frames[i]; b = frames[i + 1];
        span = b.t - a.t;
        local = phase - a.t;
        break;
      }
    }
    const u = Utils.smoothstep(0, 1, local / span);

    for (const key of DayNightCycle.COLOR_KEYS) s[key].lerpColors(a[key], b[key], u);
    for (const key of DayNightCycle.SCALAR_KEYS) s[key] = Utils.lerp(a[key], b[key], u);

    // --- Sun / moon positions -------------------------------------------------
    // The sun travels a tilted great circle; theta = 0 is sunrise (phase 0.95),
    // theta = pi/2 is the zenith (phase 0.20), theta = pi is sunset (phase 0.45).
    const theta = phase * Math.PI * 2 + Math.PI * 0.1;
    s.sunDir.set(Math.cos(theta), Math.sin(theta), -0.35).normalize();
    s.moonDir.set(-Math.cos(theta), -Math.sin(theta), 0.3).normalize();
    s.sunElevation = s.sunDir.y;

    // --- Landmark lighting control -------------------------------------------
    // Lights ramp ON when dusk begins (phase 0.43 → 0.47, right before sunset)
    // and ramp OFF shortly before dawn (phase 0.89 → 0.92, sunrise is at 0.95).
    s.lightsOn = Utils.smoothstep(0.43, 0.47, phase) * (1 - Utils.smoothstep(0.89, 0.92, phase));

    // Darkness factor derived from the sun elevation (used by audio + leaf glow).
    s.nightFactor = Utils.smoothstep(0.12, -0.18, s.sunElevation);

    // --- Human-readable label & clock ----------------------------------------
    s.label = phase < 0.36 ? 'day' : phase < 0.53 ? 'dusk' : phase < 0.90 ? 'night' : 'dawn';
    const hours = (6 + phase * 24) % 24;
    const hh = Math.floor(hours);
    const mm = Math.floor((hours - hh) * 60);
    s.clock = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }
}

DayNightCycle.COLOR_KEYS = ['skyTop', 'skyHorizon', 'skyBottom', 'fog', 'sunColor', 'hemiSky', 'hemiGround', 'cloudColor'];
DayNightCycle.SCALAR_KEYS = ['fogNear', 'fogFar', 'sunIntensity', 'hemiIntensity', 'moonIntensity', 'starOpacity'];

/** Hand-tuned palette. `t` is the phase in [0,1). Colours are sRGB hex. */
DayNightCycle.KEYFRAMES = [
  { t: 0.00, // morning
    skyTop: 0x4a9de8, skyHorizon: 0xbfe6ff, skyBottom: 0xd9efff, fog: 0xc6e4fb, fogNear: 45, fogFar: 180,
    sunColor: 0xfff1cf, sunIntensity: 1.45, hemiSky: 0xcfe8ff, hemiGround: 0x8fb07a, hemiIntensity: 0.75,
    cloudColor: 0xffffff, moonIntensity: 0, starOpacity: 0 },
  { t: 0.20, // noon
    skyTop: 0x2f86e6, skyHorizon: 0xa4d6ff, skyBottom: 0xd4edff, fog: 0xbfe0fb, fogNear: 50, fogFar: 200,
    sunColor: 0xffffff, sunIntensity: 1.65, hemiSky: 0xe0f1ff, hemiGround: 0x97b97c, hemiIntensity: 0.8,
    cloudColor: 0xffffff, moonIntensity: 0, starOpacity: 0 },
  { t: 0.36, // golden hour
    skyTop: 0x4776c9, skyHorizon: 0xffc37e, skyBottom: 0xffdcae, fog: 0xf2c89e, fogNear: 40, fogFar: 170,
    sunColor: 0xffb45e, sunIntensity: 1.25, hemiSky: 0xffd6a8, hemiGround: 0x8c7b5a, hemiIntensity: 0.65,
    cloudColor: 0xffe4c6, moonIntensity: 0, starOpacity: 0 },
  { t: 0.45, // sunset
    skyTop: 0x3b2e72, skyHorizon: 0xff6f5a, skyBottom: 0xffa56f, fog: 0xd48a7e, fogNear: 35, fogFar: 160,
    sunColor: 0xff6a3d, sunIntensity: 0.55, hemiSky: 0xc97d93, hemiGround: 0x5c4c60, hemiIntensity: 0.5,
    cloudColor: 0xf7a98e, moonIntensity: 0.05, starOpacity: 0.15 },
  { t: 0.53, // twilight
    skyTop: 0x141a42, skyHorizon: 0x5c407c, skyBottom: 0x8e5f7a, fog: 0x4b3f6b, fogNear: 30, fogFar: 150,
    sunColor: 0xff4e42, sunIntensity: 0.0, hemiSky: 0x5f5d92, hemiGround: 0x3a3449, hemiIntensity: 0.42,
    cloudColor: 0x8b7ba8, moonIntensity: 0.35, starOpacity: 0.6 },
  { t: 0.62, // night
    skyTop: 0x050816, skyHorizon: 0x101c42, skyBottom: 0x1b2b58, fog: 0x121d3e, fogNear: 30, fogFar: 150,
    sunColor: 0xff4e42, sunIntensity: 0.0, hemiSky: 0x3f5c99, hemiGround: 0x22263c, hemiIntensity: 0.38,
    cloudColor: 0x5d6c98, moonIntensity: 0.6, starOpacity: 1 },
  { t: 0.84, // deep night (hold)
    skyTop: 0x050816, skyHorizon: 0x101c42, skyBottom: 0x1b2b58, fog: 0x121d3e, fogNear: 30, fogFar: 150,
    sunColor: 0xff8f6a, sunIntensity: 0.0, hemiSky: 0x3f5c99, hemiGround: 0x22263c, hemiIntensity: 0.38,
    cloudColor: 0x5d6c98, moonIntensity: 0.6, starOpacity: 1 },
  { t: 0.92, // pre-dawn
    skyTop: 0x2b2654, skyHorizon: 0x7d4b7d, skyBottom: 0xb5728d, fog: 0x6b5479, fogNear: 32, fogFar: 155,
    sunColor: 0xff8f6a, sunIntensity: 0.2, hemiSky: 0x7f6ca0, hemiGround: 0x413b4e, hemiIntensity: 0.42,
    cloudColor: 0xa38db3, moonIntensity: 0.25, starOpacity: 0.4 },
  { t: 0.97, // sunrise
    skyTop: 0x4d72c4, skyHorizon: 0xffb38c, skyBottom: 0xffd6b3, fog: 0xe9bba4, fogNear: 38, fogFar: 165,
    sunColor: 0xffb37a, sunIntensity: 1.0, hemiSky: 0xffd5ba, hemiGround: 0x7d7c64, hemiIntensity: 0.6,
    cloudColor: 0xffdac4, moonIntensity: 0.0, starOpacity: 0.05 }
];

DayNightCycle.LABELS = {
  day: { icon: '☀️', zh: '白天', en: 'Day' },
  dusk: { icon: '🌇', zh: '黃昏', en: 'Dusk' },
  night: { icon: '🌙', zh: '夜晚', en: 'Night' },
  dawn: { icon: '🌄', zh: '黎明', en: 'Dawn' }
};

window.DayNightCycle = DayNightCycle;
