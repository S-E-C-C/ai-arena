/* ==========================================================================
 * day-night.js  –  DayNightCycle
 *
 * ONE full day = 15 real seconds (configurable, can be sped up / paused).
 * `time` is a clock in seconds, u = time / duration ∈ [0,1) is the phase of the day:
 *
 *    u:  0.00 ────────── 0.30 ───── 0.50 ───────────── 0.80 ───── 1.00
 *        DAY               DUSK       NIGHT               DAWN       DAY
 *        (4.5 s)           (3 s)      (4.5 s)             (3 s)
 *
 * 1. PALETTE KEYFRAMES   (interpolation)
 *    A ring of key frames stores every colour / intensity that changes during the day: sky gradient,
 *    fog, cloud-sea, sun / moon / hemisphere / fill light, star visibility ...  For the current u we
 *    find the two surrounding keys, ease the blend factor with smoothstep and lerp every field.
 *    Colours are blended in linear space (THREE.Color.lerp) which keeps mid-tones from going muddy.
 *
 * 2. SUN & MOON            (positions)
 *    Both travel along the SAME stylised arc (rise on the left, set on the right, hidden behind the
 *    cloud sea at both ends).  The sun is on its arc for u ∈ [0.90, 1.40) (mod 1), the moon for the
 *    other half u ∈ [0.40, 0.90).  The visible discs sit at a far distance; the directional lights use
 *    the same azimuth but their own, higher elevation curve so the island is always nicely modelled.
 *
 * 3. LAMPS                 (light switching)
 *    lamp(u) = smoothstep(0.30, 0.44, u) · (1 − smoothstep(0.72, 0.80, u))
 *    -> lights start to come on when DUSK begins (u = 0.30), are fully on at night and are switched
 *    off again before DAWN starts (u = 0.80).  Landmarks turn this single number into a staggered
 *    switch-on (see Landmark.setIllumination) and the Tokyo Tower even "climbs" with light.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const { TAU, DEG, clamp, lerp, smoothstep, mod } = NS;

  const PHASES = [
    { name: 'day', label: 'Day', zh: '白天', from: 0.0, to: 0.30 },
    { name: 'dusk', label: 'Dusk', zh: '黃昏', from: 0.30, to: 0.50 },
    { name: 'night', label: 'Night', zh: '夜晚', from: 0.50, to: 0.80 },
    { name: 'dawn', label: 'Dawn', zh: '黎明', from: 0.80, to: 1.0 }
  ];
  const U_SUNRISE = 0.90; // sun appears on the left at this phase and travels for half a day
  const U_MOONRISE = 0.40; // moon rises exactly when the sun has set

  // geometry of the shared celestial arc (azimuth / elevation seen from the island centre)
  const ARC = { azMax: 34 * DEG, elMin: -13 * DEG, elMax: 12.5 * DEG, dist: 420 };

  /* ------------------------------------------------------------------ keyframes */
  const NUM = ['day', 'sunI', 'moonI', 'hemiI', 'fillI', 'stars', 'dusk'];
  const COL = ['top', 'mid', 'hor', 'fog', 'sea', 'sunC', 'moonC', 'hemiSky', 'hemiGnd', 'fillC'];
  const KEYS_SRC = [
    // u     day   sunI moonI hemiI fillI stars dusk | colours: top, mid, horizon, fog, sea, sun, moon, hemiSky, hemiGnd, fill
    { u: 0.00, n: [1.00, 0.95, 0.00, 0.62, 0.42, 0.0, 0.00], c: [0x2c86ec, 0x5fb2f6, 0xbfe8ff, 0xc4e6ff, 0xe4f2fd, 0xfff4dc, 0x9fb4ff, 0xcfe6ff, 0xdccfa6, 0xfff2e2] },
    { u: 0.20, n: [1.00, 1.00, 0.00, 0.62, 0.42, 0.0, 0.05], c: [0x2f84e2, 0x68b4f0, 0xcdeaff, 0xd0e8f8, 0xeaf5fd, 0xfff0d2, 0x9fb4ff, 0xd2e4f6, 0xe0cfa0, 0xfff0dc] },
    { u: 0.30, n: [0.85, 1.00, 0.00, 0.56, 0.36, 0.0, 0.35], c: [0x3a78d6, 0x93bde6, 0xffe2b0, 0xffe0b8, 0xfff0dc, 0xffd496, 0x9fb4ff, 0xe6dcc8, 0xd2a874, 0xffe0c0] },
    { u: 0.40, n: [0.50, 0.95, 0.10, 0.52, 0.30, 0.0, 1.00], c: [0x3e3f9e, 0xb4509a, 0xff8c4a, 0xff9c6e, 0xffae88, 0xff8844, 0xaab8ff, 0xd6a0bc, 0x8a5a5e, 0xffb99a] },
    { u: 0.50, n: [0.18, 0.00, 0.34, 0.54, 0.24, 0.45, 0.50], c: [0x1b2262, 0x4a3a88, 0xc85a7e, 0x7a5894, 0x7a5c9c, 0xff8844, 0xa9bcff, 0x5a5aa8, 0x2a2448, 0x8c8fe0] },
    { u: 0.62, n: [0.00, 0.00, 0.64, 0.62, 0.26, 1.0, 0.00], c: [0x050a2a, 0x0d1a52, 0x203a7c, 0x1a2c60, 0x1c2c66, 0xff8844, 0xb6c6ff, 0x3c52a0, 0x141a3c, 0x8094ec] },
    { u: 0.74, n: [0.00, 0.00, 0.58, 0.60, 0.24, 1.0, 0.00], c: [0x040820, 0x0b1646, 0x1a306e, 0x162456, 0x18255c, 0xff8844, 0xb6c6ff, 0x3a4e9c, 0x121838, 0x8094ec] },
    { u: 0.82, n: [0.10, 0.00, 0.36, 0.55, 0.24, 0.5, 0.40], c: [0x1c2670, 0x4c4896, 0xa8628e, 0x6a5a92, 0x4c4c8c, 0xffa070, 0xb6c6ff, 0x5a5aa8, 0x2a2448, 0x8c8fe0] },
    { u: 0.90, n: [0.55, 0.85, 0.00, 0.56, 0.30, 0.0, 1.00], c: [0x4f80d8, 0xe8a0c0, 0xffc28a, 0xffcfa6, 0xffd8c4, 0xffb882, 0xb6c6ff, 0xf0c8c8, 0xb88a7a, 0xffd8c2] }
  ];

  function buildKeys() {
    const keys = KEYS_SRC.map((k) => {
      const key = { u: k.u, num: {}, col: {} };
      NUM.forEach((f, i) => { key.num[f] = k.n[i]; });
      COL.forEach((f, i) => { key.col[f] = new THREE.Color(k.c[i]); });
      return key;
    });
    // close the ring: the first key again at u = 1
    const first = keys[0];
    keys.push({ u: 1.0, num: first.num, col: first.col });
    return keys;
  }

  /** Stylised sun / moon arc: alpha 0 = rising (left), π/2 = highest, π = setting (right). */
  function arcDirection(alpha, out) {
    const az = -Math.cos(alpha) * ARC.azMax;
    const el = ARC.elMin + (ARC.elMax - ARC.elMin) * Math.sin(alpha);
    out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    return az;
  }

  /* ====================================================================== */
  class DayNightCycle {
    /**
     * @param o.scene,o.sky,o.stars,o.celestial,o.sea,o.island
     * @param o.duration seconds per full day (default 15)
     * @param o.startPhase initial u (default 0.02: bright morning)
     */
    constructor(o) {
      this.scene = o.scene; this.sky = o.sky; this.stars = o.stars; this.celestial = o.celestial;
      this.sea = o.sea; this.island = o.island; this.clouds = o.clouds || null;
      this.duration = o.duration || 15;
      this.time = mod(o.startPhase === undefined ? 0.02 : o.startPhase, 1) * this.duration;
      this.speed = 1;
      this.paused = false;
      this.pixelRatio = 1;
      this.keys = buildKeys();

      // current (interpolated) values – allocated once, mutated every frame
      this.cur = { day: 1, sunI: 1, moonI: 0, hemiI: 0.6, fillI: 0.4, stars: 0, dusk: 0 };
      COL.forEach((f) => { this.cur[f] = new THREE.Color(); });

      // ---- lights (always present, only their intensity changes -> no shader recompiles) ---------
      this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0xdccfa6, 0.6);
      this.sun = new THREE.DirectionalLight(0xfff4dc, 1);
      this.moon = new THREE.DirectionalLight(0xb6c6ff, 0);
      this.fill = new THREE.DirectionalLight(0xfff2e2, 0.4);
      [this.sun, this.moon].forEach((l) => {
        l.castShadow = true;
        l.shadow.mapSize.set(2048, 2048);
        const c = l.shadow.camera;
        c.left = -16; c.right = 16; c.top = 16; c.bottom = -16; c.near = 10; c.far = 140;
        l.shadow.bias = -0.0006;
        l.shadow.normalBias = 0.05;
      });
      this.moon.shadow.mapSize.set(1024, 1024);
      this.shadowTarget = new THREE.Object3D();
      this.shadowTarget.position.set(0, 1.5, 0);
      this.sun.target = this.shadowTarget; this.moon.target = this.shadowTarget;
      this.fillTarget = new THREE.Object3D();
      this.fillTarget.position.set(0, 3, 0);
      this.fill.target = this.fillTarget;
      this.scene.add(this.hemi, this.sun, this.moon, this.fill, this.shadowTarget, this.fillTarget);

      this.fog = new THREE.Fog(0xc4e6ff, 46, 330);
      this.scene.fog = this.fog;

      // scratch
      this._sunDir = new THREE.Vector3(); this._moonDir = new THREE.Vector3();
      this._sunPos = new THREE.Vector3(); this._moonPos = new THREE.Vector3();
      this._tmp = new THREE.Vector3(); this._tmp2 = new THREE.Vector3();

      this.state = {
        u: 0, time: 0, phaseIndex: 0, phase: 'day', phaseLabel: 'Day', phaseProgress: 0,
        clockHours: 8, daylight: 1, night: 0, lamp: 0, sunUp: 0, moonUp: 0, fireflies: 0, stars: 0,
        speed: 1, paused: false
      };
      this.update(0, null, 0);
    }

    /* ------------------------------------------------------------ time control */
    get u() { return this.time / this.duration; }
    setPhase(u) { this.time = mod(u, 1) * this.duration; }
    setSpeed(s) { this.speed = clamp(s, 0.25, 16); }
    togglePause() { this.paused = !this.paused; return this.paused; }
    /** Jump to the start of the next phase (day -> dusk -> night -> dawn -> day). */
    nextPhase() {
      const u = this.u;
      let target = PHASES[0].from + 1;
      for (const p of PHASES) if (p.from > u + 0.002) { target = p.from; break; }
      this.setPhase(target);
    }

    /* ---------------------------------------------------------------- update */
    /**
     * @param dt     real seconds since the last frame (already clamped by the caller)
     * @param camera used to keep the sky dome centred and to aim the fill light
     * @param elapsed total elapsed seconds (for twinkling / ray rotation, independent of pause)
     */
    update(dt, camera, elapsed) {
      if (!this.paused) this.time = mod(this.time + dt * this.speed, this.duration);
      const u = this.time / this.duration;
      this._interpolate(u);
      this._celestial(u, camera, elapsed);
      this._lamps(u, elapsed);
      this._phase(u);
    }

    /** Blend the two surrounding keyframes (eased) into this.cur. */
    _interpolate(u) {
      const K = this.keys;
      let i = 0;
      while (i < K.length - 2 && u >= K[i + 1].u) i++;
      const a = K[i], b = K[i + 1];
      const t = smoothstep(0, 1, (u - a.u) / (b.u - a.u)); // ease-in-out between keys
      const cur = this.cur;
      for (let n = 0; n < NUM.length; n++) { const f = NUM[n]; cur[f] = lerp(a.num[f], b.num[f], t); }
      for (let n = 0; n < COL.length; n++) { const f = COL[n]; cur[f].copy(a.col[f]).lerp(b.col[f], t); }
    }

    /** Sun / moon positions, directional light directions and everything that depends on them. */
    _celestial(u, camera, elapsed) {
      const c = this.cur;
      // progress along each body's arc (0..1 while it is above the horizon, > 1 while hidden)
      const pS = mod(u - U_SUNRISE, 1) / 0.5;
      const pM = mod(u - U_MOONRISE, 1) / 0.5;
      const sunOn = pS <= 1, moonOn = pM <= 1;
      const sunVis = sunOn ? smoothstep(0, 0.02, pS) * (1 - smoothstep(0.98, 1, pS)) : 0;
      const moonVis = moonOn ? smoothstep(0, 0.02, pM) * (1 - smoothstep(0.98, 1, pM)) : 0;

      const azS = arcDirection(Math.PI * pS, this._sunDir);
      const azM = arcDirection(Math.PI * pM, this._moonDir);
      this._sunPos.copy(this._sunDir).multiplyScalar(ARC.dist);
      this._moonPos.copy(this._moonDir).multiplyScalar(ARC.dist);

      // --- directional lights: same azimuth as the disc, but their own elevation curve -----------
      // low (5°) when the body touches the horizon, up to 52° (sun) / 42° (moon) at the top of the arc
      const sunUp = sunOn ? smoothstep(0, 0.12, pS) * (1 - smoothstep(0.88, 1, pS)) : 0;
      const moonUp = moonOn ? smoothstep(0, 0.12, pM) * (1 - smoothstep(0.88, 1, pM)) : 0;
      const eS = lerp(5, 52, Math.pow(Math.sin(Math.PI * clamp(pS, 0, 1)), 0.75)) * DEG;
      const eM = lerp(5, 42, Math.pow(Math.sin(Math.PI * clamp(pM, 0, 1)), 0.75)) * DEG;
      this._lightPos(this.sun, azS, eS);
      this._lightPos(this.moon, azM, eM);
      this.sun.color.copy(c.sunC); this.sun.intensity = c.sunI * sunUp;
      this.moon.color.copy(c.moonC); this.moon.intensity = c.moonI * moonUp;
      this.hemi.color.copy(c.hemiSky); this.hemi.groundColor.copy(c.hemiGnd); this.hemi.intensity = c.hemiI;
      this.fill.color.copy(c.fillC); this.fill.intensity = c.fillI;
      this.fog.color.copy(c.fog);

      // --- discs, glow and sky gradient -------------------------------------------------------------
      this.celestial.apply(this._sunPos, sunVis, c.sunC, this._moonPos, moonVis, elapsed);
      const su = this.sky.uniforms;
      su.uTop.value.copy(c.top); su.uMid.value.copy(c.mid); su.uHorizon.value.copy(c.hor);
      if (camera) {
        this.sky.follow(camera); this.stars.follow(camera);
        su.uSunDir.value.copy(this._sunPos).sub(camera.position).normalize();
        su.uMoonDir.value.copy(this._moonPos).sub(camera.position).normalize();
        // fill light: comes from the camera side (upper-left) so the shaded faces always keep some form
        const dx = camera.position.x, dz = camera.position.z, L = Math.sqrt(dx * dx + dz * dz) || 1;
        const cs = Math.cos(0.7), sn = Math.sin(0.7);
        this.fill.position.set((dx * cs - dz * sn) / L * 24, camera.position.y + 12, (dx * sn + dz * cs) / L * 24);
      }
      su.uSunColor.value.copy(c.sunC); su.uMoonColor.value.copy(c.moonC);
      su.uSunGlow.value = sunVis * lerp(0.45, 1.0, 1 - c.day);
      su.uMoonGlow.value = moonVis * 0.85;
      su.uDusk.value = c.dusk;
      this.sea.material.color.copy(c.sea);
      if (this.clouds) this.clouds.setTint(c.sea, 0.55);
      this.stars.update(elapsed, c.stars, this.pixelRatio);

      const s = this.state;
      s.sunUp = sunUp; s.moonUp = moonUp;
    }

    _lightPos(light, az, el) {
      light.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(70);
    }

    /** Lamp level 0..1 -> every landmark (staggered switch-on / off). */
    _lamps(u, elapsed) {
      const lamp = smoothstep(0.30, 0.44, u) * (1 - smoothstep(0.72, 0.80, u));
      this.island.setIllumination(lamp, elapsed);
      this.state.lamp = lamp;
    }

    _phase(u) {
      const s = this.state, c = this.cur;
      let idx = 0;
      for (let i = 0; i < PHASES.length; i++) if (u >= PHASES[i].from) idx = i;
      const P = PHASES[idx];
      s.u = u; s.time = this.time;
      s.phaseIndex = idx; s.phase = P.name; s.phaseLabel = P.label; s.phaseZh = P.zh;
      s.phaseProgress = (u - P.from) / (P.to - P.from);
      s.clockHours = mod((u - U_SUNRISE) * 24 + 6, 24); // sunrise = 06:00, sunset ≈ 18:00
      s.daylight = c.day;
      s.night = clamp(1 - c.day * 1.15, 0, 1);
      s.fireflies = smoothstep(0.3, 0.85, s.night);
      s.stars = c.stars;
      s.speed = this.speed; s.paused = this.paused;
    }
  }

  Object.assign(NS, { DayNightCycle, DAY_PHASES: PHASES, SKY_ARC: ARC });
})(window.TokyoIsland);
