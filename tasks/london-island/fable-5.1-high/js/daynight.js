/* global THREE, Utils */
'use strict';

/**
 * DayNightCycle — one full rotation every `period` seconds (15 s by default).
 *
 *  phase ∈ [0,1):  0.00 = dawn (06:00)   0.25 = noon
 *                  0.50 = dusk (18:00)   0.75 = midnight
 *
 * Every frame the phase is advanced by dt/period, the sun/moon directions are
 * derived from it, and all atmospheric values (sky gradient, key light, ambient,
 * cloud tint) are interpolated between hand-tuned keyframes with a smoothstep so
 * the transitions are continuous in value *and* slope — no visible pops.
 */
class DayNightCycle {
  constructor(period = 15) {
    this.period = period;
    this.phase = 0.08;        // start on a fresh morning
    this.paused = false;
    this.speed = 1;
    this.elevationScale = 1;  // seasonal sun height (winter sun stays low)

    const K = (t, top, hor, sun, sunI, amb, ambI, cloud) => ({
      t, top: new THREE.Color(top), hor: new THREE.Color(hor), sun: new THREE.Color(sun),
      sunI, amb: new THREE.Color(amb), ambI, cloud: new THREE.Color(cloud)
    });
    // t, skyTop, skyHorizon, sunColor, sunIntensity, ambientColor, ambientIntensity, cloudColor
    this.keys = [
      K(0.00, 0x3d4f8f, 0xf0a070, 0xffb27a, 0.45, 0x8a7a94, 0.50, 0xf0b8c0), // dawn
      K(0.09, 0x6aa5e6, 0xffd9a8, 0xffe0b0, 1.05, 0xa8b8cf, 0.58, 0xfff0e6), // morning
      K(0.25, 0x3a8de8, 0xbfe6ff, 0xfff8e8, 1.45, 0xbfd2e6, 0.66, 0xffffff), // noon
      K(0.41, 0x4b8fd8, 0xffdcae, 0xffe3b8, 1.20, 0xb6bccd, 0.60, 0xfff4e8), // afternoon
      K(0.50, 0x50458f, 0xff8458, 0xff7e4e, 0.50, 0x8a6c8c, 0.45, 0xffa8b4), // dusk
      K(0.59, 0x1b1f4b, 0x5b4b80, 0x8080c0, 0.20, 0x404a70, 0.36, 0x6e7398), // evening
      K(0.75, 0x06091c, 0x141c3a, 0x9fb4ff, 0.20, 0x2b3458, 0.32, 0x4a5272), // midnight
      K(0.91, 0x1a1e4a, 0x4a3e6e, 0xa090c0, 0.20, 0x3c4064, 0.34, 0x6a6484), // pre-dawn
      K(1.00, 0x3d4f8f, 0xf0a070, 0xffb27a, 0.45, 0x8a7a94, 0.50, 0xf0b8c0)  // wrap → dawn
    ];

    this.state = {
      sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(), lightDir: new THREE.Vector3(),
      skyTop: new THREE.Color(), skyHorizon: new THREE.Color(), sunColor: new THREE.Color(),
      lightColor: new THREE.Color(), ambientColor: new THREE.Color(), cloudColor: new THREE.Color(),
      moonColor: new THREE.Color(0x9fb4ff),
      sunIntensity: 1, lightIntensity: 1, ambientIntensity: 0.5,
      sunY: 0, dayFactor: 1, nightFactor: 0, lampFactor: 0, dawnFactor: 0,
      isSun: true, hour: 6, phase: 0
    };
    this.compute();
  }

  setPhase(p) { this.phase = ((p % 1) + 1) % 1; this.compute(); }

  update(dt) {
    if (!this.paused) this.phase = (this.phase + (dt * this.speed) / this.period) % 1;
    this.compute();
  }

  compute() {
    const s = this.state, p = this.phase;
    s.phase = p;
    const theta = p * Utils.TAU;

    // --- Sun & moon travel on a tilted great circle; moon is roughly opposite the sun.
    s.sunDir.set(Math.cos(theta), Math.sin(theta) * this.elevationScale, -0.38).normalize();
    s.moonDir.set(-Math.cos(theta), -Math.sin(theta) * this.elevationScale * 0.9, 0.30).normalize();
    const sunY = s.sunDir.y;
    s.sunY = sunY;

    // --- Keyframe interpolation (smoothstep between neighbouring keys)
    const keys = this.keys;
    let i = 0;
    while (i < keys.length - 2 && p >= keys[i + 1].t) i++;
    const a = keys[i], b = keys[i + 1];
    let f = (p - a.t) / (b.t - a.t);
    f = f * f * (3 - 2 * f);
    s.skyTop.lerpColors(a.top, b.top, f);
    s.skyHorizon.lerpColors(a.hor, b.hor, f);
    s.sunColor.lerpColors(a.sun, b.sun, f);
    s.ambientColor.lerpColors(a.amb, b.amb, f);
    s.cloudColor.lerpColors(a.cloud, b.cloud, f);
    s.sunIntensity = Utils.lerp(a.sunI, b.sunI, f);
    s.ambientIntensity = Utils.lerp(a.ambI, b.ambI, f);

    // --- Derived factors
    s.dayFactor = Utils.smoothstep(-0.05, 0.18, sunY);
    s.nightFactor = Utils.smoothstep(0.05, -0.22, sunY);
    const dDawn = Math.min(p, 1 - p);                   // circular distance to phase 0 (dawn)
    s.dawnFactor = 1 - Utils.smoothstep(0.0, 0.1, dDawn);

    // --- Street / landmark lights
    // Lights switch ON when dusk begins (sun descending below ~0.2 elevation) and
    // switch OFF before dawn (sun ascending but still below the horizon, −0.14 → −0.02).
    const descending = p > 0.25 && p < 0.75;
    s.lampFactor = descending
      ? Utils.smoothstep(0.20, 0.04, sunY)
      : Utils.smoothstep(-0.02, -0.14, sunY);

    // --- Single shadow-casting key light: the sun by day, the moon by night.
    // Both intensities approach zero at the horizon so the hand-over is seamless.
    if (sunY >= 0) {
      s.isSun = true;
      s.lightDir.copy(s.sunDir);
      s.lightColor.copy(s.sunColor);
      s.lightIntensity = s.sunIntensity * Utils.smoothstep(0, 0.3, sunY);
    } else {
      s.isSun = false;
      s.lightDir.copy(s.moonDir);
      s.lightColor.copy(s.moonColor);
      s.lightIntensity = 0.3 * Utils.smoothstep(0, 0.3, -sunY);
    }

    s.hour = (p * 24 + 6) % 24;
  }
}

/**
 * Sky — gradient dome (custom shader), sun & moon discs with glow sprites and a star field.
 */
class Sky {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    // Gradient dome
    this.uniforms = {
      uTop: { value: new THREE.Color(0x3a8de8) },
      uHorizon: { value: new THREE.Color(0xbfe6ff) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xffffff) },
      uGlow: { value: 1 }
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uTop, uHorizon, uSunDir, uSunColor;
        uniform float uGlow;
        varying vec3 vDir;
        void main() {
          float h = vDir.y;
          float t = pow(clamp(h, 0.0, 1.0), 0.55);
          vec3 col = mix(uHorizon, uTop, t);
          // Below the horizon fade into a slightly darker ground haze
          col = mix(col, uHorizon * 0.72, smoothstep(0.0, -0.35, h));
          // Sun glow (wide soft halo + tight bright core)
          float sd = max(dot(vDir, uSunDir), 0.0);
          col += uSunColor * (pow(sd, 28.0) * 0.55 + pow(sd, 5.0) * 0.14) * uGlow;
          gl_FragColor = vec4(col, 1.0);
          #include <encodings_fragment>
        }`
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(460, 40, 20), skyMat);
    dome.frustumCulled = false;
    this.group.add(dome);

    // Stars
    const starCount = 900;
    const pos = new Float32Array(starCount * 3);
    const col = new Float32Array(starCount * 3);
    const rng = Utils.seededRandom(7);
    for (let i = 0; i < starCount; i++) {
      const u = rng(), v = rng();
      const th = u * Utils.TAU, ph = Math.acos(1 - 1.6 * v); // concentrate stars above the horizon
      const r = 430;
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = r * Math.cos(ph);
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const b = 0.5 + rng() * 0.5, warm = rng();
      col[i * 3] = b; col[i * 3 + 1] = b * (0.9 + 0.1 * warm); col[i * 3 + 2] = b * (1.1 - 0.2 * warm);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true,
      opacity: 0, depthWrite: false, fog: false
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    this.group.add(this.stars);

    // Sun & moon
    const glowTex = Utils.softCircleTexture(128, 0.05);
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(13, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff4c0, fog: false }));
    this.sunGlowMat = new THREE.SpriteMaterial({
      map: glowTex, color: 0xffd080, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    this.sunGlow = new THREE.Sprite(this.sunGlowMat);
    this.sunGlow.scale.set(110, 110, 1);
    this.group.add(this.sun, this.sunGlow);

    this.moon = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xf2f4ff, fog: false }));
    // a few craters for a cartoon moon
    const craterMat = new THREE.MeshBasicMaterial({ color: 0xcfd4ea, fog: false });
    [[3, 2.5, 7.6, 2.2], [-3.5, -1.5, 7.4, 1.6], [1, -4.5, 7.3, 1.3]].forEach(c => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(c[3], 10, 8), craterMat);
      m.position.set(c[0], c[1], c[2]);
      this.moon.add(m);
    });
    this.moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0x9fb4ff, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    this.moonGlow.scale.set(60, 60, 1);
    this.group.add(this.moon, this.moonGlow);
  }

  update(s, cameraPos) {
    this.uniforms.uTop.value.copy(s.skyTop);
    this.uniforms.uHorizon.value.copy(s.skyHorizon);
    this.uniforms.uSunDir.value.copy(s.sunDir);
    this.uniforms.uSunColor.value.copy(s.sunColor);
    this.uniforms.uGlow.value = 0.35 + 0.65 * s.dayFactor;

    this.sun.position.copy(s.sunDir).multiplyScalar(380);
    this.sunGlow.position.copy(this.sun.position);
    this.sun.visible = this.sunGlow.visible = s.sunY > -0.12;
    this.sunGlowMat.color.copy(s.sunColor);

    this.moon.position.copy(s.moonDir).multiplyScalar(380);
    this.moonGlow.position.copy(this.moon.position);
    this.moon.visible = this.moonGlow.visible = s.moonDir.y > -0.12;
    // moon faces the viewer so the craters are always visible
    if (cameraPos) this.moon.lookAt(cameraPos);

    this.starMat.opacity = s.nightFactor * 0.95;
  }
}
