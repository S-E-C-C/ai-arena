/* =============================================================================
 * daynight.js — Sky dome, celestial bodies and the DayNightCycle controller.
 *
 * TIME MODEL
 *   One full rotation (day -> dusk -> night -> dawn -> day) takes
 *   CYCLE_SECONDS (15 s by default). The normalised cycle phase `p` runs 0..1:
 *       p = 0.00  local noon        (sun at its zenith)
 *       p = 0.25  sunset / dusk start
 *       p = 0.50  midnight
 *       p = 0.75  sunrise / dawn
 *   The sun travels a tilted circle so it rises and sets at an angle instead of
 *   straight up, which reads much better in a 3/4 cartoon view.
 *
 * TRANSITION ALGORITHM
 *   All atmosphere values (3 sky colours, sun tint, fog colour/density, light
 *   intensities, star opacity) are stored as a keyframe table indexed by phase.
 *   Each frame we find the bracketing pair of keyframes, apply a smoothstep to
 *   the local parameter and lerp every channel. Because the table wraps around
 *   (last keyframe == first keyframe at p = 1) the result is C1-smooth and the
 *   loop is seamless, no matter where the user scrubs the clock to.
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD;
  const M = LD.M;

  /* Keyframe table. `t` is the cycle phase. Colours are plain hex. */
  const KEYS = [
    { t: 0.00, top: 0x2e86d8, mid: 0x9fd9f7, bot: 0xd6efff, sun: 0xfff3cf, halo: 0.55,
      dir: 1.25, moon: 0.00, hemi: 0.62, hemiSky: 0xbfe6ff, hemiGnd: 0x8fd46a,
      fog: 0xd2ecff, fogD: 0.0036, star: 0.0 },
    { t: 0.17, top: 0x3a8ed0, mid: 0xbfe2f2, bot: 0xf2e6c8, sun: 0xffe3a0, halo: 0.75,
      dir: 1.10, moon: 0.00, hemi: 0.58, hemiSky: 0xcfe8ff, hemiGnd: 0x93cf72,
      fog: 0xe6e3d2, fogD: 0.0042, star: 0.0 },
    /* --- sunset: strong orange horizon, sky top already deepening --- */
    { t: 0.25, top: 0x1f4f9c, mid: 0xff9a52, bot: 0xffc07a, sun: 0xff7b35, halo: 1.35,
      dir: 0.80, moon: 0.02, hemi: 0.45, hemiSky: 0xffb784, hemiGnd: 0x7a6a52,
      fog: 0xffac74, fogD: 0.0075, star: 0.04 },
    /* --- dusk: magenta/violet band, landmark lights ramping up --- */
    { t: 0.33, top: 0x14204f, mid: 0x8b4a92, bot: 0xd4607e, sun: 0xff5f6d, halo: 0.95,
      dir: 0.34, moon: 0.10, hemi: 0.32, hemiSky: 0xa06894, hemiGnd: 0x4a4260,
      fog: 0xa2567a, fogD: 0.0095, star: 0.38 },
    { t: 0.40, top: 0x0a1030, mid: 0x2c2a63, bot: 0x4b3a6e, sun: 0x6a5aa8, halo: 0.35,
      dir: 0.10, moon: 0.26, hemi: 0.22, hemiSky: 0x404a86, hemiGnd: 0x2a2a46,
      fog: 0x33305f, fogD: 0.0088, star: 0.80 },
    /* --- midnight: cool moonlit blues --- */
    { t: 0.50, top: 0x040a20, mid: 0x101a42, bot: 0x1b2450, sun: 0x3a4a88, halo: 0.18,
      dir: 0.00, moon: 0.42, hemi: 0.20, hemiSky: 0x2a3a74, hemiGnd: 0x1a2038,
      fog: 0x141d44, fogD: 0.0080, star: 1.00 },
    { t: 0.62, top: 0x050c26, mid: 0x13204a, bot: 0x1f2a58, sun: 0x3f5090, halo: 0.20,
      dir: 0.00, moon: 0.40, hemi: 0.20, hemiSky: 0x2c3c78, hemiGnd: 0x1b2139,
      fog: 0x16214a, fogD: 0.0082, star: 0.96 },
    /* --- dawn: pink glow building in the east --- */
    { t: 0.71, top: 0x10234f, mid: 0x5d4a88, bot: 0xa96a8a, sun: 0xd1709a, halo: 0.60,
      dir: 0.14, moon: 0.18, hemi: 0.30, hemiSky: 0x6e5a94, hemiGnd: 0x3e3a56,
      fog: 0x6d5184, fogD: 0.0092, star: 0.50 },
    { t: 0.78, top: 0x1f5aa0, mid: 0xffb47a, bot: 0xffd9ae, sun: 0xffa155, halo: 1.15,
      dir: 0.62, moon: 0.04, hemi: 0.44, hemiSky: 0xffc89c, hemiGnd: 0x7e8a62,
      fog: 0xffc49a, fogD: 0.0082, star: 0.08 },
    { t: 0.88, top: 0x2b84d4, mid: 0xcbe9ff, bot: 0xe8f6ff, sun: 0xfff0c4, halo: 0.70,
      dir: 1.05, moon: 0.00, hemi: 0.58, hemiSky: 0xc6e8ff, hemiGnd: 0x8ccf6e,
      fog: 0xd8f0ff, fogD: 0.0052, star: 0.0 },
    /* wrap — identical to t = 0 */
    { t: 1.00, top: 0x2e86d8, mid: 0x9fd9f7, bot: 0xd6efff, sun: 0xfff3cf, halo: 0.55,
      dir: 1.25, moon: 0.00, hemi: 0.62, hemiSky: 0xbfe6ff, hemiGnd: 0x8fd46a,
      fog: 0xd2ecff, fogD: 0.0036, star: 0.0 }
  ];

  const SKY_VERT = [
    'varying vec3 vDir;',
    'void main(){',
    // Object-space direction: the dome is only ever translated (it follows the
    // camera), never rotated, so this is exactly the world view direction and
    // the gradient does not shear as the camera moves.
    '  vDir = normalize( position );',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );',
    '}'
  ].join('\n');

  /* Three-band vertical gradient + sun halo + wide horizon bloom.
     A little ordered-ish dither removes banding on big flat gradients.      */
  const SKY_FRAG = [
    'uniform vec3 topColor; uniform vec3 midColor; uniform vec3 botColor;',
    'uniform vec3 sunColor; uniform vec3 sunDir; uniform float halo;',
    'varying vec3 vDir;',
    'void main(){',
    '  vec3 d = normalize( vDir );',
    '  float h = clamp( d.y, -1.0, 1.0 );',
    '  // two-stage mix: bottom -> horizon -> zenith',
    '  vec3 col = mix( botColor, midColor, smoothstep( -0.25, 0.08, h ) );',
    '  col = mix( col, topColor, smoothstep( 0.02, 0.62, h ) );',
    '  float sd = max( dot( d, normalize( sunDir ) ), 0.0 );',
    '  col += sunColor * pow( sd, 220.0 ) * 1.6 * halo;',          // tight disc glow
    '  col += sunColor * pow( sd, 9.0 ) * 0.22 * halo;',           // broad bloom
    '  // horizon warm-up near the sun azimuth (sunset / sunrise band)',
    '  float az = max( dot( normalize( vec3( d.x, 0.0, d.z ) ), normalize( vec3( sunDir.x, 0.0, sunDir.z ) ) ), 0.0 );',
    '  col += sunColor * pow( az, 6.0 ) * ( 1.0 - smoothstep( 0.0, 0.35, abs( h ) ) ) * 0.30 * halo;',
    '  float dither = fract( sin( dot( d.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;',
    '  gl_FragColor = vec4( col + dither * 0.004, 1.0 );',
    '}'
  ].join('\n');

  /* ========================================================= DayNightCycle */
  class DayNightCycle {
    constructor(THREE, scene, opts) {
      opts = opts || {};
      this.THREE = THREE;
      this.scene = scene;
      _WHITE = _WHITE || new THREE.Color(0xffffff);
      this.cycleSeconds = opts.cycleSeconds || 15;   // spec: 15 s per full day
      this.phase = 0.08;                             // start in bright morning
      this.autoRun = true;
      this.timeScale = 1;

      /* ---- precompute keyframe colours as THREE.Color (no per-frame alloc) */
      this.keys = KEYS.map(function (k) {
        return {
          t: k.t,
          top: new THREE.Color(k.top), mid: new THREE.Color(k.mid), bot: new THREE.Color(k.bot),
          sun: new THREE.Color(k.sun), fog: new THREE.Color(k.fog),
          hemiSky: new THREE.Color(k.hemiSky), hemiGnd: new THREE.Color(k.hemiGnd),
          halo: k.halo, dir: k.dir, moon: k.moon, hemi: k.hemi, fogD: k.fogD, star: k.star
        };
      });

      /* ---- scratch state, reused every frame -------------------------- */
      this.state = {
        top: new THREE.Color(), mid: new THREE.Color(), bot: new THREE.Color(),
        sun: new THREE.Color(), fog: new THREE.Color(),
        hemiSky: new THREE.Color(), hemiGnd: new THREE.Color(),
        halo: 1, dir: 1, moon: 0, hemi: 0.6, fogD: 0.004, star: 0
      };
      this.sunDir = new THREE.Vector3(0, 1, 0);
      this.moonDir = new THREE.Vector3(0, -1, 0);
      this.lampFactor = 0;     // 0 = lights off, 1 = fully lit
      this.nightFactor = 0;
      this.label = 'Day';

      this._buildSky();
      this._buildLights();
      this._buildCelestials();

      scene.fog = new THREE.FogExp2(0xd2ecff, 0.004);
      this.update(0, [0, 1, 0, 0]);
    }

    /* ------------------------------------------------------------- sky --- */
    _buildSky() {
      const THREE = this.THREE;
      this.skyUniforms = {
        topColor: { value: new THREE.Color(0x2e86d8) },
        midColor: { value: new THREE.Color(0x9fd9f7) },
        botColor: { value: new THREE.Color(0xd6efff) },
        sunColor: { value: new THREE.Color(0xfff3cf) },
        sunDir:   { value: new THREE.Vector3(0, 1, 0) },
        halo:     { value: 0.6 }
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false
      });
      this.sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), mat);
      this.sky.frustumCulled = false;
      this.scene.add(this.sky);

      /* --- stars: one Points cloud, opacity driven by the keyframe table -- */
      const COUNT = 620;
      const pos = new Float32Array(COUNT * 3);
      const sizes = new Float32Array(COUNT);
      const r = LD.rng(2024);
      for (let i = 0; i < COUNT; i++) {
        // cosine-free uniform-ish distribution on the upper hemisphere
        const u = r() * 2 - 1, a = r() * M.TAU, s = Math.sqrt(1 - u * u);
        const rad = 520;
        pos[i * 3 + 0] = Math.cos(a) * s * rad;
        pos[i * 3 + 1] = Math.abs(u) * rad * 0.95 + 12;
        pos[i * 3 + 2] = Math.sin(a) * s * rad;
        sizes[i] = 1 + r() * 2;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.starMat = new THREE.PointsMaterial({
        map: LD.tex.star(THREE), color: 0xffffff, size: 6.5,
        sizeAttenuation: true, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      });
      this.stars = new THREE.Points(g, this.starMat);
      this.stars.frustumCulled = false;
      this.scene.add(this.stars);
    }

    /* ---------------------------------------------------------- lights --- */
    _buildLights() {
      const THREE = this.THREE;

      this.hemi = new THREE.HemisphereLight(0xbfe6ff, 0x8fd46a, 0.6);
      this.scene.add(this.hemi);

      this.sunLight = new THREE.DirectionalLight(0xfff3cf, 1.2);
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      const cam = this.sunLight.shadow.camera;
      cam.near = 1; cam.far = 220;
      cam.left = -46; cam.right = 46; cam.top = 46; cam.bottom = -46;
      this.sunLight.shadow.bias = -0.0012;
      this.sunLight.shadow.normalBias = 0.06;
      this.scene.add(this.sunLight);
      this.scene.add(this.sunLight.target);

      // Cool fill from the moon side so nights stay readable (no shadows).
      this.moonLight = new THREE.DirectionalLight(0x9fc0ff, 0);
      this.scene.add(this.moonLight);

      // Faint constant bounce so toon shadow bands never go pure black.
      this.ambient = new THREE.AmbientLight(0xffffff, 0.22);
      this.scene.add(this.ambient);
    }

    /* ------------------------------------------------------ sun + moon --- */
    _buildCelestials() {
      const THREE = this.THREE;
      this.sunGroup = new THREE.Group();
      this.moonGroup = new THREE.Group();
      this.scene.add(this.sunGroup, this.moonGroup);

      this.sunMat = LD.flat(THREE, 0xfff1b8, { fog: false });
      const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(13, 20, 14), this.sunMat);
      sunDisc.castShadow = sunDisc.receiveShadow = false;
      this.sunGroup.add(sunDisc);

      this.sunGlowMat = LD.flat(THREE, 0xffd27a, {
        transparent: true, opacity: 0.55, additive: true, depthWrite: false, fog: false
      });
      this.sunGlowMat.map = LD.tex.soft(THREE);
      this.sunGlow = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), this.sunGlowMat);
      this.sunGlow.castShadow = this.sunGlow.receiveShadow = false;
      this.sunGroup.add(this.sunGlow);

      this.moonMat = LD.flat(THREE, 0xf2f6ff, { fog: false, transparent: true });
      const moonDisc = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 14), this.moonMat);
      moonDisc.castShadow = moonDisc.receiveShadow = false;
      this.moonGroup.add(moonDisc);
      // craters for a hand-drawn look
      const craterMat = LD.flat(THREE, 0xdbe2f2, { fog: false, transparent: true });
      this.moonCraterMat = craterMat;
      [[3.2, 2.4, 1.9], [-3.4, -1.2, 2.6], [0.6, -3.6, 1.4]].forEach(function (c) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(c[2], 10, 8), craterMat);
        m.position.set(c[0], c[1], 8.4);
        m.scale.z = 0.25;
        m.castShadow = m.receiveShadow = false;
        this.moonGroup.add(m);
      }, this);

      this.moonGlowMat = LD.flat(THREE, 0xaecaff, {
        transparent: true, opacity: 0, additive: true, depthWrite: false, fog: false
      });
      this.moonGlowMat.map = LD.tex.soft(THREE);
      this.moonGlow = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), this.moonGlowMat);
      this.moonGlow.castShadow = this.moonGlow.receiveShadow = false;
      this.moonGroup.add(this.moonGlow);
    }

    /* ------------------------------------------------------------ API ---- */
    /** Jump the clock to a named moment (UI buttons / keyboard shortcuts). */
    setPhase(p) { this.phase = M.mod(p, 1); }
    setTimeOfDay(name) {
      const map = { day: 0.02, noon: 0.0, dusk: 0.27, sunset: 0.25, night: 0.5, dawn: 0.755 };
      if (map[name] !== undefined) this.setPhase(map[name]);
    }
    /** In-world clock: phase 0 == 12:00. */
    get hours() { return M.mod(this.phase * 24 + 12, 24); }

    /** Interpolate the keyframe table into `this.state`. */
    _sampleKeys(p) {
      const keys = this.keys, s = this.state;
      let i = 0;
      while (i < keys.length - 2 && p > keys[i + 1].t) i++;
      const a = keys[i], b = keys[i + 1];
      const local = (p - a.t) / (b.t - a.t || 1e-6);
      const k = local * local * (3 - 2 * local);  // smoothstep => eased blend
      s.top.lerpColors(a.top, b.top, k);
      s.mid.lerpColors(a.mid, b.mid, k);
      s.bot.lerpColors(a.bot, b.bot, k);
      s.sun.lerpColors(a.sun, b.sun, k);
      s.fog.lerpColors(a.fog, b.fog, k);
      s.hemiSky.lerpColors(a.hemiSky, b.hemiSky, k);
      s.hemiGnd.lerpColors(a.hemiGnd, b.hemiGnd, k);
      s.halo = M.lerp(a.halo, b.halo, k);
      s.dir = M.lerp(a.dir, b.dir, k);
      s.moon = M.lerp(a.moon, b.moon, k);
      s.hemi = M.lerp(a.hemi, b.hemi, k);
      s.fogD = M.lerp(a.fogD, b.fogD, k);
      s.star = M.lerp(a.star, b.star, k);
    }

    update(dt, seasonWeights) {
      const THREE = this.THREE;
      if (this.autoRun) this.phase = M.mod(this.phase + (dt * this.timeScale) / this.cycleSeconds, 1);
      const p = this.phase;

      /* ---- celestial geometry: tilted circular orbit ------------------- */
      const a = p * M.TAU;
      this.sunDir.set(Math.sin(a) * 0.92, Math.cos(a), Math.sin(a) * 0.34).normalize();
      this.moonDir.copy(this.sunDir).negate();

      this._sampleKeys(p);
      const s = this.state;

      /* ---- sky uniforms ---------------------------------------------- */
      this.skyUniforms.topColor.value.copy(s.top);
      this.skyUniforms.midColor.value.copy(s.mid);
      this.skyUniforms.botColor.value.copy(s.bot);
      this.skyUniforms.sunColor.value.copy(s.sun);
      this.skyUniforms.sunDir.value.copy(this.sunDir);
      this.skyUniforms.halo.value = s.halo;

      /* ---- fog: seasonal humidity multiplies the time-of-day density ---
         Spring is the damp/foggy London season, so it boosts density the
         most; summer air is clear. Weights come from SeasonController.    */
      const w = seasonWeights || [0, 1, 0, 0];
      const humidity = w[0] * 1.95 + w[1] * 0.72 + w[2] * 1.08 + w[3] * 1.40;
      this.scene.fog.color.copy(s.fog);
      this.scene.fog.density = s.fogD * humidity;
      // Spring mist also desaturates the fog slightly towards grey-white.
      if (w[0] > 0) this.scene.fog.color.lerp(_WHITE, 0.3 * w[0]);

      /* ---- lights ---------------------------------------------------- */
      this.hemi.intensity = s.hemi;
      this.hemi.color.copy(s.hemiSky);
      this.hemi.groundColor.copy(s.hemiGnd);
      // Summer sun is harsher, winter sun is weak and cold.
      const sunBoost = 1 + w[1] * 0.18 - w[3] * 0.12 - w[0] * 0.06;
      this.sunLight.intensity = s.dir * sunBoost;
      this.sunLight.color.copy(s.sun).lerp(_WHITE, 0.35);
      this.sunLight.position.copy(this.sunDir).multiplyScalar(90);
      this.moonLight.intensity = s.moon;
      this.moonLight.position.copy(this.moonDir).multiplyScalar(90);
      this.ambient.intensity = M.lerp(0.26, 0.16, s.star);

      /* ---- star field ------------------------------------------------ */
      this.starMat.opacity = s.star * (1 - w[0] * 0.45);  // haze hides stars in spring
      this.stars.visible = this.starMat.opacity > 0.01;
      this.stars.rotation.y = p * 0.35;

      /* ---- sun / moon billboards ------------------------------------- */
      this.sunGroup.position.copy(this.sunDir).multiplyScalar(430);
      this.moonGroup.position.copy(this.moonDir).multiplyScalar(430);
      this.sunMat.color.copy(s.sun).lerp(_WHITE, 0.4);
      this.sunGlowMat.color.copy(s.sun);
      this.sunGlowMat.opacity = 0.30 + s.halo * 0.30;
      const moonVis = M.smoothstep(-0.02, 0.22, this.moonDir.y);
      this.moonMat.opacity = moonVis;
      this.moonCraterMat.opacity = moonVis * 0.9;
      this.moonGlowMat.opacity = moonVis * 0.42;
      this.moonGroup.visible = moonVis > 0.01;
      this.sunGroup.visible = this.sunDir.y > -0.25;

      /* ---- LIGHT-UP CONTROL ------------------------------------------
         lampFactor ramps 0 -> 1 as the sun sinks through the horizon band.
         Upper edge (+0.12) is reached while the sun is still just above the
         horizon => landmarks begin to glow exactly as dusk starts.
         Lower edge (-0.05) means they are fully lit shortly after sunset and,
         symmetrically, fully off before dawn finishes.                    */
      this.lampFactor = 1 - M.smoothstep(-0.05, 0.12, this.sunDir.y);
      this.nightFactor = s.star;

      /* ---- human readable phase label -------------------------------- */
      const rising = p > 0.5;                 // after midnight the sun climbs
      const y = this.sunDir.y;
      if (y > 0.28) this.label = 'Day';
      else if (y > 0.02) this.label = rising ? 'Sunrise' : 'Sunset';
      else if (y > -0.18) this.label = rising ? 'Dawn' : 'Dusk';
      else this.label = 'Night';
    }

    /** Keep the sky + stars centred on the camera so they never clip. */
    follow(camera) {
      this.sky.position.copy(camera.position);
      this.stars.position.copy(camera.position);
      this.sunGlow.lookAt(camera.position);
      // The moon group (disc + craters + glow) turns as a whole to face us.
      this.moonGroup.lookAt(camera.position);
    }

    /** Shadow quality knob used by the adaptive-performance watchdog. */
    setShadowMapSize(size) {
      if (!this.sunLight.shadow.map) { this.sunLight.shadow.mapSize.set(size, size); return; }
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
      this.sunLight.shadow.mapSize.set(size, size);
    }
  }

  let _WHITE = null;
  LD.initDayNight = function (THREE) { _WHITE = new THREE.Color(0xffffff); };
  LD.DayNightCycle = DayNightCycle;
})(window);
