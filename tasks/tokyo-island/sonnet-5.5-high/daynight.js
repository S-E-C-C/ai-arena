'use strict';
/* ==========================================================================
 * daynight.js — DayNightCycle
 *
 * ONE scalar drives everything: phase p in [0,1) = (time mod 15 s) / 15 s.
 *
 *   p = 0.00  noon      sun at zenith
 *   p = 0.25  sunset    sun touches horizon  (DUSK)  -> lights start to turn on
 *   p = 0.50  midnight  moon at zenith       (NIGHT)
 *   p = 0.75  sunrise   sun rises            (DAWN)  -> lights already off
 *   p = 1.00  noon again
 *
 * Sky/fog/light colours come from a keyframe table (SKY_KEYS). Between two
 * keys every value is blended with a smoothstep-eased factor, so all channels
 * (sky gradient, fog, hemisphere light, sun & moon intensity, stars, fog
 * distance) change continuously and the loop is seamless (first key == last key).
 * ========================================================================== */

const DAY_LENGTH = 15; // seconds for one full cycle

const SKY_KEYS = (function () {
  const day = { top: 0x2e8bff, hor: 0xbfe8ff, fog: 0xcdeeff, sun: 0xfff3d2, sunI: 1.25, hs: 0xd2eaff, hg: 0x8cb86c, hI: 0.85, moonI: 0, stars: 0, fogN: 50, fogF: 240 };
  const dusk = { top: 0x5b4db0, hor: 0xff8a4c, fog: 0xff9d72, sun: 0xff9650, sunI: 1.0, hs: 0xffb590, hg: 0x6b4a7a, hI: 0.65, moonI: 0.08, stars: 0.15, fogN: 35, fogF: 170 };
  const twilight = { top: 0x231f66, hor: 0xa8467f, fog: 0x6e3f82, sun: 0xff7a4a, sunI: 0.3, hs: 0x7a68b8, hg: 0x3a2f5a, hI: 0.52, moonI: 0.35, stars: 0.7, fogN: 30, fogF: 150 };
  const night = { top: 0x050a22, hor: 0x17275c, fog: 0x121e4a, sun: 0x6a7cff, sunI: 0, hs: 0x4658b0, hg: 0x1d2142, hI: 0.6, moonI: 0.8, stars: 1, fogN: 28, fogF: 140 };
  const predawn = { top: 0x1e2b72, hor: 0x8a4f94, fog: 0x5a4482, sun: 0xff9a6a, sunI: 0.2, hs: 0x6a68b0, hg: 0x353060, hI: 0.52, moonI: 0.3, stars: 0.6, fogN: 30, fogF: 150 };
  const dawn = { top: 0x5a78d0, hor: 0xffb59a, fog: 0xf4b7ae, sun: 0xffc08a, sunI: 0.95, hs: 0xffd0bc, hg: 0x7c6a86, hI: 0.65, moonI: 0, stars: 0.1, fogN: 38, fogF: 180 };
  const table = [
    [0.00, day], [0.14, day], [0.25, dusk], [0.34, twilight], [0.45, night],
    [0.57, night], [0.66, night], [0.71, predawn], [0.77, dawn], [0.88, day], [1.00, day]
  ];
  const col = (h) => new THREE.Color(h);
  return table.map(([p, k]) => ({
    p: p, name: k,
    top: col(k.top), hor: col(k.hor), fog: col(k.fog), sun: col(k.sun), hs: col(k.hs), hg: col(k.hg),
    sunI: k.sunI, hI: k.hI, moonI: k.moonI, stars: k.stars, fogN: k.fogN, fogF: k.fogF
  }));
})();

class DayNightCycle {
  /**
   * @param {{scene:THREE.Scene, sky:SkyDome, bodies:CelestialBodies, stars:StarField,
   *          sunLight:THREE.DirectionalLight, moonLight:THREE.DirectionalLight,
   *          hemi:THREE.HemisphereLight, landmarks:Landmark[]}} deps
   */
  constructor(deps) {
    Object.assign(this, deps);
    this.time = DAY_LENGTH * 0.04; // start in bright daylight
    this.speed = 1;
    this.paused = false;

    // Orbit plane of the sun: elevation = axisA.y * cos(theta); axisB lies in the horizon plane
    // so the sun crosses the horizon exactly at p = 0.25 and p = 0.75.
    this.axisA = new THREE.Vector3(0.32, 0.94, 0.22).normalize();
    this.axisB = new THREE.Vector3(0.9, 0, -0.42).normalize();

    // reusable scratch objects (no per-frame allocation)
    this.sunDir = new THREE.Vector3();
    this.tmpColor = new THREE.Color();
    this.cur = {
      top: new THREE.Color(), hor: new THREE.Color(), fog: new THREE.Color(), sun: new THREE.Color(),
      hs: new THREE.Color(), hg: new THREE.Color(), sunI: 0, hI: 0, moonI: 0, stars: 0, fogN: 0, fogF: 0
    };
    this.state = { phase: 0, hour: 12, label: 'Day', lamp: 0, sunElev: 1, sky: this.cur.hor };
    this.moonLight.color.set(0x9db8ff);
    this.update(0);
  }

  get phase() { return (((this.time % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH) / DAY_LENGTH; }
  setPhase(p) { this.time = p * DAY_LENGTH; }

  /**
   * Lamp factor in [0,1]: smoothly ramps ON around dusk (0.19–0.27) and OFF
   * before dawn (0.62–0.70). `delay` staggers landmarks so they switch on one
   * after the other (and off in reverse order).
   */
  lampFactor(p, delay) {
    const on = smoothstep(0.19 + delay, 0.27 + delay, p);
    const off = 1 - smoothstep(0.62 - delay, 0.70 - delay, p);
    return on * off;
  }

  _sample(p) {
    const K = SKY_KEYS, c = this.cur;
    let i = 0;
    while (i < K.length - 2 && p >= K[i + 1].p) i++;
    const a = K[i], b = K[i + 1];
    // ease the blend so each key is "held" briefly (feels like a real light change)
    const t = smoothstep(0, 1, (p - a.p) / (b.p - a.p));
    c.top.copy(a.top).lerp(b.top, t);
    c.hor.copy(a.hor).lerp(b.hor, t);
    c.fog.copy(a.fog).lerp(b.fog, t);
    c.sun.copy(a.sun).lerp(b.sun, t);
    c.hs.copy(a.hs).lerp(b.hs, t);
    c.hg.copy(a.hg).lerp(b.hg, t);
    c.sunI = lerp(a.sunI, b.sunI, t);
    c.hI = lerp(a.hI, b.hI, t);
    c.moonI = lerp(a.moonI, b.moonI, t);
    c.stars = lerp(a.stars, b.stars, t);
    c.fogN = lerp(a.fogN, b.fogN, t);
    c.fogF = lerp(a.fogF, b.fogF, t);
  }

  update(dt) {
    if (!this.paused) this.time += dt * this.speed;
    const p = this.phase, c = this.cur;
    this._sample(p);

    // --- Sun / moon positions: circular arc, moon exactly opposite the sun.
    const th = p * TAU;
    this.sunDir.copy(this.axisA).multiplyScalar(Math.cos(th)).addScaledVector(this.axisB, Math.sin(th)).normalize();
    const sunElev = this.sunDir.y;

    // --- Directional lights follow the bodies; intensity fades as they near/cross the horizon
    //     (so light never pops, and nothing is lit from below the horizon).
    this.sunLight.position.copy(this.sunDir).multiplyScalar(45);
    this.sunLight.color.copy(c.sun);
    this.sunLight.intensity = c.sunI * smoothstep(-0.1, 0.2, sunElev);
    this.moonLight.position.copy(this.sunDir).multiplyScalar(-45);
    this.moonLight.intensity = c.moonI * smoothstep(-0.05, 0.3, -sunElev);

    // --- Ambient: hemisphere light colour/intensity from keys
    this.hemi.color.copy(c.hs);
    this.hemi.groundColor.copy(c.hg);
    this.hemi.intensity = c.hI;

    // --- Fog tracks the horizon colour so distant things dissolve into the sky
    const fog = this.scene.fog;
    fog.color.copy(c.fog);
    fog.near = c.fogN;
    fog.far = c.fogF;

    // --- Sky dome uniforms
    const u = this.sky.uniforms;
    u.topColor.value.copy(c.top);
    u.horizonColor.value.copy(c.hor);
    u.bottomColor.value.copy(c.fog);
    u.glowColor.value.copy(c.sun);
    u.sunDir.value.copy(this.sunDir);
    // glow is strongest when the sun is low, and fades once it is below the horizon
    u.glowAmount.value = clamp(1.1 - Math.max(0, sunElev) * 1.0, 0.25, 1) * smoothstep(-0.3, 0.0, sunElev);

    this.bodies.update(this.sunDir, c.sun, sunElev);
    this.stars.update(this.time, c.stars);

    // --- Landmark lights (staggered)
    for (const l of this.landmarks) l.setGlow(this.lampFactor(p, l.glowDelay));

    // --- Public state for HUD / audio
    const s = this.state;
    s.phase = p;
    s.hour = (12 + p * 24) % 24;
    s.label = p < 0.17 || p >= 0.88 ? 'Day' : p < 0.31 ? 'Dusk' : p < 0.69 ? 'Night' : 'Dawn';
    s.lamp = this.lampFactor(p, 0.0);
    s.night = clamp(c.stars, 0, 1);
    s.sunElev = sunElev;
  }
}
