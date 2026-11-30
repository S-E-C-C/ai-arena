/* ==========================================================================
 * daynight.js — Sky (gradient dome, stars, sun & moon sprites) and the
 * DayNightCycle that drives sky colour, fog colour, ambient/sun/moon light
 * and the dusk-to-dawn lamp switch.
 *
 * TIME MODEL
 *   phase ∈ [0,1) advances at dt / DAY_LENGTH (15 s per full cycle).
 *   phase 0.00 = noon, 0.25 = sunset, 0.50 = midnight, 0.75 = sunrise.
 *   sun elevation  e = cos(2π·phase)   (+1 noon, 0 horizon, -1 midnight)
 *
 * COLOUR MODEL
 *   A cyclic table of key-frames (KEYS) holds sky top / horizon, hemisphere
 *   light colours + intensity and sun colour + intensity. Each frame the two
 *   surrounding key-frames are blended with a softened smoothstep, then the
 *   current season tints the result (WeatherSystem params).
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;
  const TAU = Math.PI * 2;

  // [t, skyTop, skyHorizon, hemiSky, hemiGround, hemiIntensity, sunColor, sunIntensity]
  const KEYS_RAW = [
    [0.00, 0x2f86e8, 0xaee0ff, 0xc4e4ff, 0x7a9a58, 0.62, 0xfff1d0, 1.00],  // noon
    [0.12, 0x3b8fe6, 0xbfe2ff, 0xc6e4ff, 0x7a9a58, 0.62, 0xfff0cc, 0.95],  // afternoon
    [0.20, 0x4a7fd0, 0xffcf8a, 0xffd9b0, 0x7d6a4a, 0.52, 0xffb866, 0.85],  // golden hour
    [0.26, 0x3b4a9e, 0xff7a5c, 0xd88aa0, 0x5a4050, 0.42, 0xff7447, 0.50],  // sunset
    [0.32, 0x1c2260, 0xb04a8a, 0x7a6ab0, 0x2a2040, 0.34, 0xff5a4a, 0.12],  // dusk
    [0.40, 0x0a1038, 0x23306e, 0x4a60b0, 0x1a1a3a, 0.36, 0x203060, 0.00],  // night
    [0.50, 0x050a28, 0x182660, 0x4a62b8, 0x161838, 0.38, 0x203060, 0.00],  // midnight
    [0.62, 0x0a1038, 0x23306e, 0x4a60b0, 0x1a1a3a, 0.36, 0x203060, 0.00],
    [0.70, 0x1e2a70, 0x6a5aa0, 0x6a70b8, 0x2a2a48, 0.38, 0xff8a5a, 0.00],  // pre-dawn
    [0.76, 0x4a62b8, 0xff9a78, 0xe0a8a0, 0x6a5a4a, 0.46, 0xffa26a, 0.45],  // sunrise
    [0.84, 0x4a8fe6, 0xffe0b8, 0xe6e4f0, 0x7a8a58, 0.56, 0xffe6c0, 0.85],  // morning
    [1.00, 0x2f86e8, 0xaee0ff, 0xc4e4ff, 0x7a9a58, 0.62, 0xfff1d0, 1.00]   // = noon (wraps)
  ];

  const SKY_VS = [
    'varying vec3 vDir;',
    'void main(){',
    '  vDir = normalize(position);',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}'
  ].join('\n');

  const SKY_FS = [
    'uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom;',
    'uniform vec3 uSunColor; uniform vec3 uSunDir; uniform float uSunAmt;',
    'varying vec3 vDir;',
    'void main(){',
    '  vec3 d = normalize(vDir);',
    '  float h = d.y;',
    '  vec3 col = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.5));',
    '  col = mix(col, uBottom, smoothstep(0.0, -0.45, h));',
    '  col = mix(col, uHorizon, exp(-abs(h) * 7.0) * 0.35);',          // soft haze band at the horizon
    '  float s = max(dot(d, normalize(uSunDir)), 0.0);',
    '  col += uSunColor * (pow(s, 6.0) * 0.30 + pow(s, 48.0) * 0.45) * uSunAmt;',   // sun halo
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  class Sky {
    constructor(scene) {
      this.uniforms = {
        uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunAmt: { value: 1 }
      };
      this.dome = new THREE.Mesh(
        new THREE.SphereGeometry(450, 24, 16),
        new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false })
      );
      this.dome.renderOrder = -1000;
      this.dome.frustumCulled = false;
      scene.add(this.dome);

      // ---- stars: two groups twinkling out of phase
      const dot = U.glowTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.9)'], [1, 'rgba(255,255,255,0)']], 32);
      const rand = U.rng(5);
      this.stars = [];
      for (let g = 0; g < 2; g++) {
        const n = 260, arr = new Float32Array(n * 3), col = new Float32Array(n * 3);
        const c = new THREE.Color();
        for (let i = 0; i < n; i++) {
          let x, y, z, l;
          do { x = rand() * 2 - 1; y = rand() * 2 - 0.35; z = rand() * 2 - 1; l = Math.hypot(x, y, z); } while (l > 1 || l < 0.2);
          arr[i * 3] = (x / l) * 420; arr[i * 3 + 1] = (y / l) * 420; arr[i * 3 + 2] = (z / l) * 420;
          c.setHSL(rand() < 0.5 ? 0.6 : 0.12, 0.5, 0.75 + rand() * 0.25);
          col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        const mat = new THREE.PointsMaterial({ size: 3.2, sizeAttenuation: false, map: dot, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false });
        const pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false;
        pts.renderOrder = -900;
        scene.add(pts);
        this.stars.push(pts);
      }

      // ---- sun & moon (sprites kept at a fixed distance from the camera)
      const mk = function (tex, scale, additive) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
        s.scale.set(scale, scale, 1);
        s.renderOrder = -800;
        scene.add(s);
        return s;
      };
      this.sunDisc = mk(U.glowTexture([[0, 'rgba(255,252,235,1)'], [0.5, 'rgba(255,246,215,1)'], [0.58, 'rgba(255,240,200,0)']], 128), 34, false);
      this.sunGlow = mk(U.glowTexture([[0, 'rgba(255,225,160,0.85)'], [0.3, 'rgba(255,195,110,0.30)'], [1, 'rgba(255,170,80,0)']], 128), 170, true);
      // moon texture with craters
      const mc = U.canvas(128, 128), g = mc.getContext('2d');
      const rg = g.createRadialGradient(64, 64, 10, 64, 64, 62);
      rg.addColorStop(0, '#fffdf0'); rg.addColorStop(0.8, '#f1ecd2'); rg.addColorStop(1, 'rgba(241,236,210,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(64, 64, 62, 0, TAU); g.fill();
      g.fillStyle = 'rgba(180,170,140,0.35)';
      [[44, 50, 9], [78, 44, 6], [70, 78, 11], [48, 82, 5], [86, 68, 4]].forEach(function (c) { g.beginPath(); g.arc(c[0], c[1], c[2], 0, TAU); g.fill(); });
      this.moonDisc = mk(new THREE.CanvasTexture(mc), 30, false);
      this.moonGlow = mk(U.glowTexture([[0, 'rgba(190,210,255,0.55)'], [0.4, 'rgba(150,175,255,0.18)'], [1, 'rgba(120,150,255,0)']], 128), 120, true);
    }

    setPixelRatio(dpr) {
      for (let i = 0; i < this.stars.length; i++) this.stars[i].material.size = 3.2 * dpr;
    }
  }

  class DayNightCycle {
    /**
     * @param scene  THREE.Scene (needs scene.fog = FogExp2)
     * @param camera THREE.PerspectiveCamera (sky/sun follow it)
     * @param rig    LampRig that receives the lamp level
     */
    constructor(scene, camera, rig) {
      this.scene = scene;
      this.camera = camera;
      this.rig = rig;
      this.DAY_LENGTH = 15;          // seconds for one full day -> dusk -> night -> dawn cycle
      this.phase = 0.9;              // start on a bright morning
      this.paused = false;
      this.skip = null;

      // pre-converted palette (avoid allocations in update)
      this.keys = KEYS_RAW.map(function (k) {
        return { t: k[0], top: new THREE.Color(k[1]), hor: new THREE.Color(k[2]), hemiSky: new THREE.Color(k[3]), hemiGnd: new THREE.Color(k[4]), hemiInt: k[5], sunCol: new THREE.Color(k[6]), sunInt: k[7] };
      });
      this.cur = { top: new THREE.Color(), hor: new THREE.Color(), hemiSky: new THREE.Color(), hemiGnd: new THREE.Color(), hemiInt: 0, sunCol: new THREE.Color(), sunInt: 0 };

      this.sky = new Sky(scene);

      // Lights --------------------------------------------------------------
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 0.6);
      scene.add(this.hemi);
      this.sun = new THREE.DirectionalLight(0xffffff, 1);
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(1536, 1536);
      const sc = this.sun.shadow.camera;
      sc.left = -22; sc.right = 22; sc.top = 24; sc.bottom = -20; sc.near = 5; sc.far = 160;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.04;
      scene.add(this.sun);
      this.moon = new THREE.DirectionalLight(0x8fa6ff, 0);
      scene.add(this.moon);

      // Outputs read by other systems
      this.e = 1;
      this.daylight = 1;
      this.night = 0;
      this.lamp = 0;
      this.morning = 0;
      this._tmpDir = new THREE.Vector3();
      this._tmpColor = new THREE.Color();
    }

    // ------------------------------------------------------------ time ---
    /** Advance the clock. A manual "skip" sweeps quickly to a target phase. */
    advance(dt) {
      if (this.skip) {
        const step = Math.min(this.skip.remaining, this.skip.speed * dt);
        this.phase = (this.phase + step) % 1;
        this.skip.remaining -= step;
        if (this.skip.remaining <= 1e-5) this.skip = null;
      } else if (!this.paused) {
        this.phase = (this.phase + dt / this.DAY_LENGTH) % 1;
      }
    }

    skipTo(target) {
      const d = (((target - this.phase) % 1) + 1) % 1;
      this.skip = { remaining: d, speed: Math.max(d, 0.15) / 1.4 };   // ~1.4 s sweep
    }

    /** Next of noon / sunset / midnight / sunrise (at least 3 % ahead). */
    nextMilestone() {
      const ms = [0, 0.25, 0.5, 0.75];
      let best = null;
      for (let i = 0; i < ms.length; i++) {
        let d = (((ms[i] - this.phase) % 1) + 1) % 1;
        if (d < 0.03) d += 1;
        if (!best || d < best.d) best = { d: d, m: ms[i] };
      }
      return best.m;
    }

    label() {
      const p = this.phase;
      if (p >= 0.86 || p < 0.15) return { name: 'Day', icon: '☀️' };
      if (p < 0.31) return { name: 'Dusk', icon: '🌇' };
      if (p < 0.69) return { name: 'Night', icon: '🌙' };
      return { name: 'Dawn', icon: '🌅' };
    }

    /** Simulated clock string (phase 0 == 12:00). */
    clock() {
      const h = (this.phase * 24 + 12) % 24;
      const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
      return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    }

    // ---------------------------------------------------------- palette ---
    /** Blend the two key-frames surrounding `p` into this.cur (no allocations). */
    _sample(p) {
      const K = this.keys;
      let i = 0;
      while (i < K.length - 2 && p >= K[i + 1].t) i++;
      const a = K[i], b = K[i + 1];
      let f = (p - a.t) / (b.t - a.t);
      f = f * 0.4 + 0.6 * (f * f * (3 - 2 * f));           // softened ease: no visible "kinks" at key-frames
      const c = this.cur;
      c.top.copy(a.top).lerp(b.top, f);
      c.hor.copy(a.hor).lerp(b.hor, f);
      c.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, f);
      c.hemiGnd.copy(a.hemiGnd).lerp(b.hemiGnd, f);
      c.sunCol.copy(a.sunCol).lerp(b.sunCol, f);
      c.hemiInt = U.lerp(a.hemiInt, b.hemiInt, f);
      c.sunInt = U.lerp(a.sunInt, b.sunInt, f);
    }

    update(dt, t, wp) {
      const p = this.phase, a = p * TAU, sinA = Math.sin(a), cosA = Math.cos(a);
      const e = (this.e = cosA);                               // true sun elevation (-1..1)
      this._sample(p);
      const c = this.cur;

      const day = (this.daylight = U.smoothstep(-0.12, 0.3, e));
      this.night = U.smoothstep(0.12, -0.25, e);
      this.morning = U.smoothstep(0.66, 0.76, p) * U.smoothstep(1.0, 0.86, p);   // dawn mist envelope

      // Season tint (only during the day so nights stay deep blue)
      const tintK = wp.tintAmt * day;
      c.top.lerp(wp.skyTint, tintK * 0.5);
      c.hor.lerp(wp.skyTint, tintK);
      c.hemiSky.lerp(wp.skyTint, tintK * 0.6);

      // ---- sky dome follows the camera -----------------------------------------
      const cam = this.camera.position, sky = this.sky, u = sky.uniforms;
      sky.dome.position.copy(cam);
      u.uTop.value.copy(c.top);
      u.uHorizon.value.copy(c.hor);
      u.uBottom.value.copy(c.hor).lerp(c.top, 0.3);
      // Visual sun path: a flattened arc placed behind the island so it is visible from the default camera
      const vis = this._tmpDir.set(sinA, cosA * 0.7, -1.8).normalize();
      u.uSunDir.value.copy(vis);
      u.uSunColor.value.copy(c.sunCol);
      u.uSunAmt.value = U.smoothstep(-0.25, 0.15, e) * (0.6 + 0.4 * wp.sunFactor);

      // sun / moon sprites
      sky.sunDisc.position.copy(cam).addScaledVector(vis, 300);
      sky.sunGlow.position.copy(sky.sunDisc.position);
      const horizonWarm = 1 - U.smoothstep(0.0, 0.5, e);
      this._tmpColor.set(0xfff6d8).lerp(this._tmp2 || (this._tmp2 = new THREE.Color(0xff8a4a)), horizonWarm);
      sky.sunDisc.material.color.copy(this._tmpColor);
      sky.sunGlow.material.color.copy(this._tmpColor);
      const sunVis = U.smoothstep(-0.1, 0.05, e);
      sky.sunDisc.material.opacity = sunVis;
      sky.sunGlow.material.opacity = sunVis * (0.55 + 0.45 * wp.heat);           // bigger blaze in summer
      sky.sunGlow.scale.setScalar(170 * (1 + 0.35 * wp.heat));

      const mvis = this._tmpDir.set(-sinA, -cosA * 0.7, -1.8).normalize();
      sky.moonDisc.position.copy(cam).addScaledVector(mvis, 300);
      sky.moonGlow.position.copy(sky.moonDisc.position);
      const moonVis = U.smoothstep(-0.1, 0.05, -e) * (1 - 0.6 * wp.mist);
      sky.moonDisc.material.opacity = moonVis;
      sky.moonGlow.material.opacity = moonVis;

      // stars
      const starA = this.night * (1 - 0.7 * wp.mist);
      sky.stars[0].material.opacity = starA * (0.75 + 0.25 * Math.sin(t * 2.3));
      sky.stars[1].material.opacity = starA * (0.75 + 0.25 * Math.cos(t * 1.9));
      sky.stars[0].position.copy(cam);
      sky.stars[1].position.copy(cam);

      // ---- fog colour tracks the horizon so distant objects melt into the sky
      this.scene.fog.color.copy(c.hor);
      this.scene.fog.density = wp.fogDensity * (1 + 0.7 * wp.mist * this.morning);

      // ---- lights ---------------------------------------------------------------
      // Sun: strength fades out as it dips under the horizon (gate), scaled by season.
      const gate = U.smoothstep(-0.02, 0.15, e);
      this.sun.color.copy(c.sunCol);
      this.sun.intensity = c.sunInt * wp.sunFactor * gate;
      this.sun.position.set(sinA * 0.9, cosA, 0.5).normalize().multiplyScalar(70);
      // Moon: mirror image of the sun, dim bluish key light for the night
      this.moon.intensity = 0.55 * U.smoothstep(-0.02, 0.22, -e);
      this.moon.position.set(-sinA * 0.9, -cosA, 0.5).normalize().multiplyScalar(70);
      this.hemi.color.copy(c.hemiSky);
      this.hemi.groundColor.copy(c.hemiGnd);
      this.hemi.intensity = c.hemiInt;

      // ---- lamps ---------------------------------------------------------------
      // ON: ramps in from golden hour (0.19) to full at 0.27 (just after sunset).
      // OFF: ramps out 0.66 -> 0.73, i.e. *before* sunrise (0.75) — "lights off before dawn".
      this.lamp = U.smoothstep(0.19, 0.27, p) * (1 - U.smoothstep(0.66, 0.73, p));
      this.rig.setLevel(this.lamp);
    }
  }

  LI.DayNightCycle = DayNightCycle;
})();
