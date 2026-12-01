/* =====================================================================
   daynight.js — sky dome, sun & moon, star field and the 15 second
   day/night cycle that drives every light in the scene.
   ---------------------------------------------------------------------
   HOW THE CYCLE WORKS
   -------------------
   `t` is the normalised time of day in [0,1): t=0 is sunrise, t=0.25 noon,
   t=0.5 sunset, t=0.75 midnight.  One full turn takes CFG.DAY_SECONDS (15s).

   1. KEYFRAME PALETTES
      A table of hand painted keyframes (sunrise / morning / noon / golden /
      sunset / dusk / night / deep night / pre-dawn / dawn) holds every
      atmospheric value: three sky gradient colours, sun light colour and
      intensity, hemisphere colours, fog colour and a fog multiplier, star
      opacity and sky glow strength.  `sample(t)` finds the surrounding pair
      and interpolates them with a smoothstep ease, so no value ever jumps.

   2. CELESTIAL MOTION
      The sun travels a tilted great circle: dir = (cos a, sin a·cosφ,
      sin a·sinφ) with a = 2π·t.  Elevation is therefore sin a·cosφ and the
      moon simply sits on the opposite side.  The single shadow-casting
      directional light follows whichever body is above the horizon, so the
      island keeps a soft moon shadow at night.

   3. LIGHTS ON / OFF  (asymmetric by design)
      `lightsOn` is a damped 0..1 value. While the sun is SETTING it ramps up
      from elevation 0.16 (dusk begins) to 0.  While the sun is RISING it is
      only released below elevation -0.06, i.e. the lamps switch off *before*
      dawn as required.  Everything registered in LDN.NightLights (emissive
      materials, point lights, glow sprites, night-only objects) is driven
      from this one number.
   ===================================================================== */
(function (LDN) {
  'use strict';
  const M = LDN.M;
  const CFG = LDN.CFG;
  const TAU = Math.PI * 2;
  const TILT = 0.46;                   // orbit tilt => sun peaks in the south

  /* ---------------------------------------------------------------- */
  /* Keyframes. `t` must be ascending; the last one wraps to the first */
  /* ---------------------------------------------------------------- */
  /* Intensities are tuned for three.js "legacy" (non physically correct)
     lights, where a lit surface receives  gradient*sunInt + hemiInt*skyCol +
     ambInt*ambCol  times its albedo. Keeping that sum near 1.2 at noon means
     bright stone just touches white instead of blowing out, and the toon
     shadow band still sits around half the lit value. */
  const KEYS = [
    { t: 0.00, skyTop: 0x2f5aa0, skyMid: 0xff9a6c, skyBot: 0xffd9a4, sun: 0xffb272, sunInt: 0.50,
      hemiSky: 0x8fb6ff, hemiGnd: 0x6d5a46, hemiInt: 0.30, fog: 0xf2c79e, fogMul: 1.18, star: 0.22, glow: 1.55 },
    { t: 0.09, skyTop: 0x3b86d8, skyMid: 0x92c6f2, skyBot: 0xdcefff, sun: 0xfff0cf, sunInt: 0.78,
      hemiSky: 0xa9d2ff, hemiGnd: 0x7f8a62, hemiInt: 0.34, fog: 0xd9ecff, fogMul: 1.00, star: 0.00, glow: 0.72 },
    { t: 0.25, skyTop: 0x2d7cdc, skyMid: 0x74b6ee, skyBot: 0xd2eaff, sun: 0xfffdf4, sunInt: 0.92,
      hemiSky: 0xbcdcff, hemiGnd: 0x87935f, hemiInt: 0.36, fog: 0xd0e8ff, fogMul: 0.86, star: 0.00, glow: 0.52 },
    { t: 0.40, skyTop: 0x3a82cf, skyMid: 0x8cc0e8, skyBot: 0xe8ead8, sun: 0xfff3d2, sunInt: 0.84,
      hemiSky: 0xb6d6fb, hemiGnd: 0x848a5e, hemiInt: 0.35, fog: 0xe4ebea, fogMul: 0.95, star: 0.00, glow: 0.82 },
    { t: 0.47, skyTop: 0x3f6fb0, skyMid: 0xf4ab6c, skyBot: 0xffd79c, sun: 0xffb265, sunInt: 0.74,
      hemiSky: 0xffc89a, hemiGnd: 0x7b6448, hemiInt: 0.32, fog: 0xffd1a0, fogMul: 1.10, star: 0.00, glow: 1.70 },
    { t: 0.52, skyTop: 0x2b3f7a, skyMid: 0xff7c50, skyBot: 0xffb06c, sun: 0xff7d3e, sunInt: 0.52,
      hemiSky: 0xff9a6a, hemiGnd: 0x5b4436, hemiInt: 0.28, fog: 0xf2976c, fogMul: 1.20, star: 0.10, glow: 2.05 },
    { t: 0.58, skyTop: 0x16204e, skyMid: 0x4d3c7c, skyBot: 0xff7f66, sun: 0x9a6fa8, sunInt: 0.28,
      hemiSky: 0x606aa8, hemiGnd: 0x3a3550, hemiInt: 0.24, fog: 0x6d5c86, fogMul: 1.26, star: 0.55, glow: 1.25 },
    { t: 0.66, skyTop: 0x060c26, skyMid: 0x132152, skyBot: 0x203165, sun: 0xa8bdff, sunInt: 0.26,
      hemiSky: 0x44619e, hemiGnd: 0x222a44, hemiInt: 0.30, fog: 0x17234b, fogMul: 1.22, star: 1.00, glow: 0.38 },
    { t: 0.80, skyTop: 0x03061a, skyMid: 0x0a1238, skyBot: 0x141e49, sun: 0x9fb4f5, sunInt: 0.24,
      hemiSky: 0x3c5ca0, hemiGnd: 0x1d2440, hemiInt: 0.28, fog: 0x0f1737, fogMul: 1.20, star: 1.00, glow: 0.32 },
    { t: 0.90, skyTop: 0x0c1842, skyMid: 0x273670, skyBot: 0x4c4b88, sun: 0xa9b6f0, sunInt: 0.26,
      hemiSky: 0x4a63a4, hemiGnd: 0x2a3148, hemiInt: 0.30, fog: 0x2b3661, fogMul: 1.26, star: 0.72, glow: 0.62 },
    { t: 0.96, skyTop: 0x1d4480, skyMid: 0xa06fae, skyBot: 0xffb98c, sun: 0xffa172, sunInt: 0.36,
      hemiSky: 0xb89ad0, hemiGnd: 0x5b5048, hemiInt: 0.28, fog: 0xd8a9a2, fogMul: 1.22, star: 0.28, glow: 1.35 }
  ];

  const PHASES = [
    { name: 'Day', icon: '☀️' },
    { name: 'Dusk', icon: '🌆' },
    { name: 'Night', icon: '🌙' },
    { name: 'Dawn', icon: '🌅' }
  ];

  function DayNight (scene, opts) {
    const THREE = window.THREE;
    opts = opts || {};
    this.scene = scene;
    this.t = opts.startT === undefined ? 0.13 : opts.startT;   // start mid-morning
    this.speed = 1;
    this.paused = false;
    this.skipSpeed = 0;        // temporary fast forward used by the UI buttons
    this.skipTarget = -1;

    this.lightsOn = 0;         // 0 = all landmark lights off, 1 = fully lit
    this.fogMul = 1;
    this.sunElev = 0;
    this.rising = true;

    /* reusable scratch objects — nothing is allocated per frame */
    this.pal = {
      skyTop: new THREE.Color(), skyMid: new THREE.Color(), skyBot: new THREE.Color(),
      sun: new THREE.Color(), hemiSky: new THREE.Color(), hemiGnd: new THREE.Color(),
      fog: new THREE.Color(), sunInt: 1, hemiInt: 0.5, fogMul: 1, star: 0, glow: 1
    };
    this._sunDir = new THREE.Vector3(1, 0, 0);
    this._moonDir = new THREE.Vector3(-1, 0, 0);
    this._tmpV = new THREE.Vector3();
    this._tmpC = new THREE.Color();

    this._buildSky(scene);
    this._buildCelestial(scene);
    this._buildStars(scene);
    this._buildLights(scene);
  }

  /* ------------------------------------------------------------------ */
  /* Sky dome: vertical 3 colour gradient + sun halo + gentle poster
     banding for the cartoon feel.                                      */
  /* ------------------------------------------------------------------ */
  DayNight.prototype._buildSky = function (scene) {
    const THREE = window.THREE;
    this.skyMat = LDN.Art.trackSRGB(new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color(0x2d7cdc) },
        uMid: { value: new THREE.Color(0x74b6ee) },
        uBot: { value: new THREE.Color(0xd2eaff) },
        uSunCol: { value: new THREE.Color(0xfff3d2) },
        uSunDir: { value: this._sunDir },
        uGlow: { value: 0.7 },
        uBandMix: { value: 0.28 },
        uSRGB: { value: LDN.Art.srgbFlag }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = (modelMatrix * vec4(position, 1.0)).xyz;',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uBot;',
        'uniform vec3 uSunCol; uniform vec3 uSunDir;',
        'uniform float uGlow; uniform float uBandMix;',
        'varying vec3 vDir;',
        LDN.Art.SRGB_GLSL,
        'void main() {',
        '  vec3 d = normalize(vDir);',
        '  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);',
        '  vec3 col = mix(uBot, uMid, smoothstep(0.40, 0.54, h));',
        '  col = mix(col, uTop, smoothstep(0.52, 0.86, h));',
        // soft cel banding (mixed with the smooth gradient so it stays subtle)
        '  vec3 banded = floor(col * 15.0 + 0.5) / 15.0;',
        '  col = mix(col, banded, uBandMix);',
        // sun halo: tight core + wide atmospheric wash
        '  float sd = max(0.0, dot(d, normalize(uSunDir)));',
        '  col += uSunCol * uGlow * (pow(sd, 48.0) * 0.55 + pow(sd, 6.0) * 0.20 + pow(sd, 1.7) * 0.07);',
        // horizon haze keeps the island anchored in the sky
        '  col += uSunCol * uGlow * pow(1.0 - abs(d.y), 8.0) * 0.08;',
        '  gl_FragColor = vec4(toOutput(col), 1.0);',
        '}'
      ].join('\n'),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    }));
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(520, 40, 26), this.skyMat);
    this.sky.renderOrder = -1000;
    this.sky.frustumCulled = false;
    scene.add(this.sky);
  };

  /* ------------------------------------------------------------------ */
  /* Sun, moon and their additive halos                                  */
  /* ------------------------------------------------------------------ */
  DayNight.prototype._buildCelestial = function (scene) {
    const THREE = window.THREE;
    const Art = LDN.Art;

    this.sunGroup = new THREE.Group();
    this.sunMat = Art.basic(0xfff6d2, { fog: false });
    const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(11, 20, 14), this.sunMat);
    this.sunHalo = Art.glowSprite(0xffd07a, 120, 0.85);
    this.sunGroup.add(sunMesh, this.sunHalo);
    this.sunGroup.frustumCulled = false;

    this.moonGroup = new THREE.Group();
    this.moonMat = Art.basic(0xffffff, { map: Art.tex.moon, fog: false });
    const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(7.4, 20, 14), this.moonMat);
    this.moonHalo = Art.glowSprite(0xbcd0ff, 56, 0.7);
    this.moonGroup.add(moonMesh, this.moonHalo);
    this.moonGroup.frustumCulled = false;

    // shooting star (a stretched additive sprite) — occasional night treat
    this.shootMat = new THREE.SpriteMaterial({
      map: Art.tex.glow, color: 0xcfe6ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    this.shoot = new THREE.Sprite(this.shootMat);
    this.shoot.scale.set(44, 3.2, 1);
    this.shoot.visible = false;
    this._shootTimer = 5;
    this._shootLife = 0;
    this._shootPos = new THREE.Vector3();
    this._shootVel = new THREE.Vector3();

    scene.add(this.sunGroup, this.moonGroup, this.shoot);
  };

  /* ------------------------------------------------------------------ */
  /* Star field — one Points object, twinkling done in the shader        */
  /* ------------------------------------------------------------------ */
  DayNight.prototype._buildStars = function (scene) {
    const THREE = window.THREE;
    const N = 820;
    const rng = LDN.makeRng(CFG.SEED + 404);
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const alpha = new Float32Array(N);
    const phase = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // uniform-ish distribution over the upper hemisphere
      const u = rng();
      const y = Math.pow(rng(), 0.55) * 0.98 + 0.02;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = u * TAU;
      pos[i * 3] = Math.cos(a) * r * 440;
      pos[i * 3 + 1] = y * 440;
      pos[i * 3 + 2] = Math.sin(a) * r * 440;
      size[i] = rng.range(0.5, 2.3) * (rng() < 0.06 ? 2.1 : 1);
      alpha[i] = rng.range(0.35, 1);
      phase[i] = rng() * TAU;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    this.starMat = LDN.Art.pointField({ color: 0xffffff, opacity: 0, soft: 0.02, additive: true, twinkle: true, fogAmount: 0 });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.renderOrder = -900;
    this.stars.frustumCulled = false;
    scene.add(this.stars);
  };

  DayNight.prototype._buildLights = function (scene) {
    const THREE = window.THREE;
    this.hemi = new THREE.HemisphereLight(0xbcdcff, 0x87935f, 0.55);
    this.ambient = new THREE.AmbientLight(0xcfe0ff, 0.18);

    this.sunLight = new THREE.DirectionalLight(0xfff6e0, 1.4);
    this.sunLight.castShadow = true;
    const sh = this.sunLight.shadow;
    sh.mapSize.width = sh.mapSize.height = 1024;
    sh.camera.left = -48; sh.camera.right = 48;
    sh.camera.top = 52; sh.camera.bottom = -34;
    sh.camera.near = 20; sh.camera.far = 300;
    sh.bias = -0.0007;
    if ('normalBias' in sh) sh.normalBias = 0.03;
    sh.radius = 2.2;

    scene.add(this.hemi, this.ambient, this.sunLight, this.sunLight.target);
  };

  /* ------------------------------------------------------------------ */
  /* Palette sampling                                                    */
  /* ------------------------------------------------------------------ */
  DayNight.prototype.sample = function (t) {
    const pal = this.pal;
    const n = KEYS.length;
    let i = 0;
    while (i < n - 1 && KEYS[i + 1].t <= t) i++;
    const a = KEYS[i];
    const b = KEYS[(i + 1) % n];
    const span = (b.t > a.t ? b.t : b.t + 1) - a.t;
    let f = span > 0 ? (t - a.t) / span : 0;
    f = M.clamp(f, 0, 1);
    f = f * f * (3 - 2 * f);                       // smooth ease between keys
    pal.skyTop.setHex(a.skyTop).lerp(this._tmpC.setHex(b.skyTop), f);
    pal.skyMid.setHex(a.skyMid).lerp(this._tmpC.setHex(b.skyMid), f);
    pal.skyBot.setHex(a.skyBot).lerp(this._tmpC.setHex(b.skyBot), f);
    pal.sun.setHex(a.sun).lerp(this._tmpC.setHex(b.sun), f);
    pal.hemiSky.setHex(a.hemiSky).lerp(this._tmpC.setHex(b.hemiSky), f);
    pal.hemiGnd.setHex(a.hemiGnd).lerp(this._tmpC.setHex(b.hemiGnd), f);
    pal.fog.setHex(a.fog).lerp(this._tmpC.setHex(b.fog), f);
    pal.sunInt = M.lerp(a.sunInt, b.sunInt, f);
    pal.hemiInt = M.lerp(a.hemiInt, b.hemiInt, f);
    pal.fogMul = M.lerp(a.fogMul, b.fogMul, f);
    pal.star = M.lerp(a.star, b.star, f);
    pal.glow = M.lerp(a.glow, b.glow, f);
    return pal;
  };

  /* ------------------------------------------------------------------ */
  /* Main update                                                         */
  /* ------------------------------------------------------------------ */
  DayNight.prototype.update = function (dt, elapsed, camera) {
    const THREE = window.THREE;

    /* ---- advance normalised time -------------------------------- */
    let rate = this.paused ? 0 : this.speed;
    if (this.skipTarget >= 0) {
      // fast forward to a requested phase (always forwards, never a cut)
      let d = this.skipTarget - this.t;
      if (d < 0) d += 1;
      if (d < 0.004) { this.skipTarget = -1; this.skipSpeed = 0; }
      else rate = Math.max(rate, 1) + Math.min(14, d * 46);
    }
    this.t = (this.t + (dt / CFG.DAY_SECONDS) * rate) % 1;
    if (this.t < 0) this.t += 1;

    /* ---- celestial directions ----------------------------------- */
    const a = this.t * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    this._sunDir.set(ca, sa * Math.cos(TILT), sa * Math.sin(TILT));
    this._moonDir.copy(this._sunDir).multiplyScalar(-1);
    this.sunElev = this._sunDir.y;
    this.rising = ca > 0;

    this.sunGroup.position.copy(this._sunDir).multiplyScalar(330);
    this.moonGroup.position.copy(this._moonDir).multiplyScalar(310);
    this.sunGroup.visible = this._sunDir.y > -0.22;
    this.moonGroup.visible = this._moonDir.y > -0.12;

    /* ---- palette ------------------------------------------------- */
    const pal = this.sample(this.t);
    this.fogMul = pal.fogMul;

    const u = this.skyMat.uniforms;
    u.uTop.value.copy(pal.skyTop);
    u.uMid.value.copy(pal.skyMid);
    u.uBot.value.copy(pal.skyBot);
    u.uSunCol.value.copy(pal.sun);
    u.uGlow.value = pal.glow;
    // the halo should follow whichever body is up, so the moon glows too
    u.uSunDir.value.copy(this._sunDir.y > -0.05 ? this._sunDir : this._moonDir);

    /* ---- lights -------------------------------------------------- */
    const up = M.smoothstep(-0.18, 0.06, this.sunElev);     // horizon softening
    this.hemi.color.copy(pal.hemiSky);
    this.hemi.groundColor.copy(pal.hemiGnd);
    this.hemi.intensity = pal.hemiInt;
    // at night the fog colour alone is almost black, so lift the ambient
    // towards the sky tint to keep the island readable in a small preview
    this.ambient.color.copy(pal.fog).lerp(pal.hemiSky, 0.55);
    this.ambient.intensity = M.lerp(0.22, 0.09, up);

    const useSun = this.sunElev > -0.02;
    const dir = useSun ? this._sunDir : this._moonDir;
    this.sunLight.position.copy(dir).multiplyScalar(130);
    this.sunLight.color.copy(pal.sun);
    // fade the directional light out as the body touches the horizon so the
    // long shadows do not snap when the sun swaps for the moon
    const horizonFade = M.smoothstep(0.0, 0.14, Math.abs(dir.y));
    this.sunLight.intensity = pal.sunInt * (0.25 + 0.75 * horizonFade);

    /* ---- sun / moon look ----------------------------------------- */
    this.sunMat.color.copy(pal.sun).lerp(this._tmpC.setHex(0xffffff), 0.45);
    const lowSun = 1 - M.smoothstep(0.0, 0.5, this.sunElev);
    this.sunHalo.material.color.copy(pal.sun);
    this.sunHalo.material.opacity = 0.45 + 0.5 * lowSun;
    const haloScale = 108 + 76 * lowSun;                    // bigger near horizon
    this.sunHalo.scale.set(haloScale, haloScale, 1);
    this.moonMat.color.setHex(0xffffff).multiplyScalar(0.9);
    this.moonHalo.material.opacity = 0.35 + 0.45 * pal.star;

    /* ---- stars ---------------------------------------------------- */
    this.starMat.uniforms.uOpacity.value = pal.star;
    if (this.starMat.uniforms.uTime) this.starMat.uniforms.uTime.value = elapsed;
    this.stars.visible = pal.star > 0.01;
    this._updateShootingStar(dt, pal.star, camera);

    /* ---- LIGHTS ON / OFF (asymmetric, see header comment) --------- */
    const target = this.rising
      ? M.smoothstep(-0.06, -0.20, this.sunElev)   // off well before sunrise
      : M.smoothstep(0.16, 0.00, this.sunElev);    // on as dusk begins
    this.lightsOn = M.damp(this.lightsOn, target, 2.6, dt);
    this._applyNightLights(elapsed);

    return pal;
  };

  /* Drive every registered emissive material / point light / glow sprite. */
  DayNight.prototype._applyNightLights = function (elapsed) {
    const reg = LDN.NightLights;
    const k = this.lightsOn;
    for (let i = 0; i < reg.materials.length; i++) {
      const e = reg.materials[i];
      let v = k * e.base;
      if (e.flicker) {
        // gentle gas-lamp flicker so the night never looks static
        v *= 1 + e.flicker * (Math.sin(elapsed * 7.3 + e.phase) * 0.5 + Math.sin(elapsed * 13.1 + e.phase * 1.7) * 0.5);
      }
      e.mat.emissiveIntensity = v;
    }
    for (let i = 0; i < reg.lights.length; i++) {
      const e = reg.lights[i];
      e.light.intensity = k * e.base;
      e.light.visible = k > 0.02;
    }
    for (let i = 0; i < reg.fades.length; i++) {
      const e = reg.fades[i];
      e.mat.opacity = k * e.base;
      e.mat.visible = k > 0.02;
    }
    for (let i = 0; i < reg.objects.length; i++) {
      const e = reg.objects[i];
      e.obj.visible = e.on ? k > 0.35 : k < 0.65;
    }
  };

  DayNight.prototype._updateShootingStar = function (dt, starAlpha, camera) {
    if (this._shootLife > 0) {
      this._shootLife -= dt;
      this._shootPos.addScaledVector(this._shootVel, dt);
      this.shoot.position.copy(this._shootPos);
      const life = M.clamp(this._shootLife / 1.1, 0, 1);
      this.shootMat.opacity = Math.sin(life * Math.PI) * 0.9 * starAlpha;
      if (camera) {
        // orient the streak along its screen-space travel direction
        this._tmpV.copy(this._shootVel).normalize().transformDirection(camera.matrixWorldInverse);
        this.shootMat.rotation = Math.atan2(this._tmpV.y, this._tmpV.x);
      }
      if (this._shootLife <= 0) this.shoot.visible = false;
      return;
    }
    if (starAlpha < 0.6) return;
    this._shootTimer -= dt;
    if (this._shootTimer > 0) return;
    this._shootTimer = 7 + Math.random() * 11;
    const ang = Math.random() * TAU;
    this._shootPos.set(Math.cos(ang) * 300, 150 + Math.random() * 120, Math.sin(ang) * 300);
    this._shootVel.set(-Math.cos(ang) * 120 + (Math.random() - 0.5) * 60, -70 - Math.random() * 40, -Math.sin(ang) * 120);
    this._shootLife = 1.1;
    this.shoot.visible = true;
    this.shoot.position.copy(this._shootPos);
  };

  /* ------------------------------------------------------------------ */
  /* UI helpers                                                          */
  /* ------------------------------------------------------------------ */
  DayNight.prototype.phase = function () {
    if (this.sunElev > 0.18) return PHASES[0];
    if (this.rising) return this.sunElev > -0.12 ? PHASES[3] : PHASES[2];
    return this.sunElev > -0.12 ? PHASES[1] : PHASES[2];
  };

  /** 24h clock string; sunrise (t=0) reads 06:00 */
  DayNight.prototype.clock = function () {
    const h24 = (6 + this.t * 24) % 24;
    const h = Math.floor(h24);
    const m = Math.floor((h24 - h) * 60);
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  };

  DayNight.prototype.skipTo = function (phase) {
    const map = { dawn: 0.955, sunrise: 0.0, noon: 0.25, day: 0.22, dusk: 0.53, sunset: 0.52, night: 0.70, midnight: 0.75 };
    const t = map[phase] === undefined ? 0.25 : map[phase];
    this.skipTarget = t;
    this.paused = false;
    return t;
  };

  /** true when the scene is in the dark half (used by the audio ambience) */
  DayNight.prototype.isNight = function () { return this.sunElev < 0.02; };

  LDN.DayNight = DayNight;
})(window.LDN);
