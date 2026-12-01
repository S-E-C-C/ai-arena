/* =====================================================================
 * environment.js — SkyDome (gradient + stars), CelestialBodies (sun/moon),
 * CloudSystem (instanced toon clouds) and DistantScenery (far mountains).
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  /* ------------------------------------------------------------------ */
  /* SkyDome: a camera-centred inverted sphere with a 3-colour gradient   */
  /* shader + soft sun / moon halos, and a twinkling star field.          */
  /* ------------------------------------------------------------------ */
  const SKY_VERT = /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const SKY_FRAG = /* glsl */ `
    uniform vec3 uTop, uHorizon, uBottom, uSunColor, uSunDir, uMoonDir;
    uniform float uSunGlow, uMoonGlow;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float h = d.y;
      vec3 col = h > 0.0
        ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55))
        : mix(uHorizon, uBottom, smoothstep(0.0, 0.35, -h));
      float s = max(dot(d, uSunDir), 0.0);
      col += uSunColor * (pow(s, 6.0) * 0.32 + pow(s, 64.0) * 0.45) * uSunGlow;
      float m = max(dot(d, uMoonDir), 0.0);
      col += vec3(0.55, 0.65, 1.0) * pow(m, 28.0) * 0.22 * uMoonGlow;
      gl_FragColor = vec4(col, 1.0);
    }`;

  const STAR_VERT = /* glsl */ `
    attribute float aPhase;
    attribute float aSize;
    uniform float uTime, uOpacity, uPixelRatio;
    varying float vAlpha;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = aSize * uPixelRatio;
      vAlpha = uOpacity * (0.55 + 0.45 * sin(uTime * (1.5 + fract(aPhase) * 2.0) + aPhase * 6.2831));
    }`;
  const STAR_FRAG = /* glsl */ `
    varying float vAlpha;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float d = length(c);
      // 4-point cartoon sparkle: round core + thin cross
      float core = smoothstep(0.5, 0.0, d);
      float spark = max(smoothstep(0.08, 0.0, abs(c.x)), smoothstep(0.08, 0.0, abs(c.y))) * smoothstep(0.5, 0.1, d);
      float a = max(core * core, spark * 0.8) * vAlpha;
      if (a < 0.01) discard;
      gl_FragColor = vec4(1.0, 0.96, 0.86, a);
    }`;

  class SkyDome {
    constructor() {
      this.uniforms = {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uBottom: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uSunGlow: { value: 1 },
        uMoonGlow: { value: 0 },
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
      this.mesh = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 20), mat);
      this.mesh.renderOrder = -10;
      this.mesh.frustumCulled = false;

      this.stars = this._makeStars(650);
      this.mesh.add(this.stars);
    }

    _makeStars(n) {
      const pos = new Float32Array(n * 3);
      const phase = new Float32Array(n);
      const size = new Float32Array(n);
      const rng = U.rng(77);
      for (let i = 0; i < n; i++) {
        // uniform points on the upper hemisphere (slightly below horizon too)
        const y = rng.range(-0.05, 1);
        const a = rng() * U.TAU;
        const r = Math.sqrt(1 - y * y);
        pos[i * 3] = Math.cos(a) * r * 420;
        pos[i * 3 + 1] = y * 420;
        pos[i * 3 + 2] = Math.sin(a) * r * 420;
        phase[i] = rng();
        size[i] = rng() < 0.08 ? rng.range(7, 10) : rng.range(2, 4.5);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      this.starUniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uPixelRatio: { value: 1 },
      };
      const m = new THREE.ShaderMaterial({
        uniforms: this.starUniforms,
        vertexShader: STAR_VERT,
        fragmentShader: STAR_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      pts.renderOrder = -9;
      return pts;
    }

    setPixelRatio(pr) {
      this.starUniforms.uPixelRatio.value = pr;
    }

    update(state, camera, t) {
      const u = this.uniforms;
      this.mesh.position.copy(camera.position); // sky follows the camera → infinitely far
      u.uTop.value.copy(state.skyTop);
      u.uHorizon.value.copy(state.skyHorizon);
      u.uBottom.value.copy(state.skyBottom);
      u.uSunColor.value.copy(state.sunColor);
      u.uSunDir.value.copy(state.sunDir);
      u.uMoonDir.value.copy(state.moonDir);
      u.uSunGlow.value = U.smoothstep(-0.25, 0.05, state.sunElevation);
      u.uMoonGlow.value = U.smoothstep(-0.1, 0.1, state.moonElevation) * state.starOpacity;

      this.starUniforms.uTime.value = t;
      this.starUniforms.uOpacity.value = state.starOpacity;
      this.stars.visible = state.starOpacity > 0.01;
      this.stars.rotation.y = t * 0.012;
    }
  }

  /* ------------------------------------------------------------------ */
  /* CelestialBodies: cartoon sun & moon that travel along the sky arc.  */
  /* ------------------------------------------------------------------ */
  class CelestialBodies {
    constructor() {
      this.group = new THREE.Group();
      this.distance = 300;

      // Sun: bright disc + two additive halos
      this.sunMat = new THREE.MeshBasicMaterial({ color: 0xfff1b0, fog: false, transparent: true });
      this.sun = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), this.sunMat);
      this.sunGlow = U.glowSprite(0xffd27a, 95, 0.9);
      this.sunGlow2 = U.glowSprite(0xffb060, 200, 0.35);
      this.sun.add(this.sunGlow, this.sunGlow2);
      this.group.add(this.sun);

      // Moon: pale disc with a few craters that always face the camera
      this.moon = new THREE.Group();
      this.moonMat = new THREE.MeshBasicMaterial({ color: 0xf5f1da, fog: false, transparent: true });
      const moonBody = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), this.moonMat);
      this.craterMat = new THREE.MeshBasicMaterial({ color: 0xd9d2b4, fog: false, transparent: true });
      const craterGeo = new THREE.CircleGeometry(1, 16);
      [[-2.2, 1.8, 1.4], [2.4, -0.6, 1.0], [-0.4, -2.8, 0.8], [1.4, 2.6, 0.6]].forEach((c) => {
        const cr = new THREE.Mesh(craterGeo, this.craterMat);
        cr.position.set(c[0], c[1], Math.sqrt(Math.max(49 - c[0] * c[0] - c[1] * c[1], 0)) + 0.05);
        cr.scale.setScalar(c[2]);
        this.moon.add(cr);
      });
      this.moonGlow = U.glowSprite(0x9fb8ff, 70, 0.6);
      this.moon.add(moonBody, this.moonGlow);
      this.group.add(this.moon);

      this._c1 = new THREE.Color(0xfff1b0);
      this._c2 = new THREE.Color(0xff7a45);
    }

    update(state, camera) {
      // Bodies are positioned relative to the camera (like the sky dome) so
      // they line up with the sky shader halos and never get closer.
      this.sun.position.copy(state.sunDir).multiplyScalar(this.distance).add(camera.position);
      this.moon.position.copy(state.moonDir).multiplyScalar(this.distance).add(camera.position);
      this.moon.lookAt(camera.position);

      const sunVis = U.smoothstep(-0.12, 0.03, state.sunElevation);
      const lowSun = 1 - U.smoothstep(0.0, 0.4, state.sunElevation);
      this.sunMat.color.copy(this._c1).lerp(this._c2, lowSun);
      this.sunMat.opacity = sunVis;
      this.sun.visible = sunVis > 0.01;
      U.setSpriteOpacity(this.sunGlow, 0.9 * sunVis);
      U.setSpriteOpacity(this.sunGlow2, (0.25 + 0.35 * lowSun) * sunVis);
      this.sunGlow2.material.color.copy(this.sunMat.color);

      const moonVis = U.smoothstep(-0.12, 0.05, state.moonElevation);
      this.moonMat.opacity = moonVis;
      this.craterMat.opacity = moonVis;
      this.moon.visible = moonVis > 0.01;
      U.setSpriteOpacity(this.moonGlow, 0.55 * moonVis * (0.4 + 0.6 * state.starOpacity));
    }
  }

  /* ------------------------------------------------------------------ */
  /* CloudSystem: every puff of every cloud is one instance of a single  */
  /* InstancedMesh → the whole sky of clouds is ONE draw call.           */
  /* ------------------------------------------------------------------ */
  class CloudSystem {
    constructor(small) {
      const rng = U.rng(2024);
      this.clouds = [];
      let total = 0;
      const addCloud = (o) => {
        const n = o.puffs;
        const puffs = [];
        for (let k = 0; k < n; k++) {
          const f = n === 1 ? 0 : k / (n - 1) - 0.5;
          const mid = 1 - Math.abs(f) * 1.2; // bigger puffs in the middle
          puffs.push({
            x: f * n * 0.85 + rng.range(-0.2, 0.2),
            y: rng.range(0, 0.35) + mid * 0.45,
            z: rng.range(-0.45, 0.45),
            s: (0.65 + mid * 0.6) * rng.range(0.85, 1.15),
          });
        }
        o.puffList = puffs;
        o.offset = total;
        total += n;
        this.clouds.push(o);
      };

      // Mid-level clouds orbiting the island
      const mid = small ? 10 : 14;
      for (let i = 0; i < mid; i++) {
        addCloud({
          angle: (i / mid) * U.TAU + rng.range(-0.2, 0.2),
          radius: rng.range(23, 46),
          y: rng.range(-6, 13),
          speed: rng.range(0.012, 0.03) * (rng() < 0.5 ? 1 : 0.7),
          scale: rng.range(1.1, 2.2),
          phase: rng() * U.TAU,
          puffs: 4 + Math.floor(rng() * 4),
        });
      }
      // Low "sea of clouds" below the island – sells the floating feeling
      const low = small ? 8 : 12;
      for (let i = 0; i < low; i++) {
        addCloud({
          angle: (i / low) * U.TAU + rng.range(-0.25, 0.25),
          radius: rng.range(26, 75),
          y: rng.range(-26, -18),
          speed: rng.range(0.004, 0.01),
          scale: rng.range(3.2, 5.5),
          phase: rng() * U.TAU,
          puffs: 4 + Math.floor(rng() * 3),
        });
      }

      this.material = new THREE.MeshToonMaterial({
        color: 0xffffff,
        gradientMap: U.toonGradient(3),
        emissive: 0x000000,
      });
      this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), this.material, total);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false; // instances span the whole sky
      this.mesh.castShadow = false;
      this.mesh.receiveShadow = false;

      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._s = new THREE.Vector3();
      this._o = new THREE.Vector3();
      this._up = new THREE.Vector3(0, 1, 0);
      this.update(0, 0, null);
    }

    update(dt, t, state) {
      if (state) {
        this.material.emissive.copy(state.cloudGlow);
      }
      for (let c = 0; c < this.clouds.length; c++) {
        const cl = this.clouds[c];
        cl.angle += cl.speed * dt;
        const cx = Math.cos(cl.angle) * cl.radius;
        const cz = Math.sin(cl.angle) * cl.radius;
        const cy = cl.y + Math.sin(t * 0.35 + cl.phase) * 0.35;
        this._q.setFromAxisAngle(this._up, -cl.angle + Math.PI / 2); // long axis tangent to orbit
        for (let k = 0; k < cl.puffList.length; k++) {
          const pf = cl.puffList[k];
          this._o.set(pf.x, pf.y, pf.z).multiplyScalar(cl.scale).applyQuaternion(this._q);
          this._p.set(cx + this._o.x, cy + this._o.y, cz + this._o.z);
          const s = pf.s * cl.scale;
          this._s.set(s, s * 0.72, s);
          this._m.compose(this._p, this._q, this._s);
          this.mesh.setMatrixAt(cl.offset + k, this._m);
        }
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------------ */
  /* DistantScenery: ring of low-poly mountains + a giant far-away Fuji. */
  /* Fog paints them with the current sky colour (aerial perspective).   */
  /* ------------------------------------------------------------------ */
  class DistantScenery {
    constructor() {
      this.group = new THREE.Group();
      const rng = U.rng(9);
      const cone = new THREE.ConeGeometry(1, 1, 7, 1);
      const cols = [0x6f7fc4, 0x7a6fb8, 0x5f88bc, 0x8a78bf];
      const mats = cols.map((c) => U.toon(c, { flatShading: true }));
      const n = 20;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * U.TAU + rng.range(-0.1, 0.1);
        if (Math.abs(a - Math.PI * 1.5) < 0.25) continue; // leave a gap for the big Fuji
        const d = rng.range(175, 215);
        const h = rng.range(35, 75);
        const m = new THREE.Mesh(cone, rng.pick(mats));
        m.scale.set(h * rng.range(0.8, 1.2), h, h * rng.range(0.8, 1.2));
        m.position.set(Math.cos(a) * d, -48 + h / 2, Math.sin(a) * d);
        m.rotation.y = rng() * U.TAU;
        this.group.add(m);
      }

      // Big distant Fuji behind the island (-Z)
      const R = 70, H = 72;
      const prof = [];
      for (let j = 0; j <= 10; j++) {
        const f = j / 10;
        prof.push(new THREE.Vector2(6 + (R - 6) * Math.pow(1 - f, 1.7), f * H));
      }
      const fuji = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), U.toon(0x5a76c8));
      const snowProf = [];
      for (let j = 6; j <= 10; j++) {
        const f = j / 10;
        snowProf.push(new THREE.Vector2((6 + (R - 6) * Math.pow(1 - f, 1.7)) * 1.02, f * H + 0.3));
      }
      const snow = new THREE.Mesh(new THREE.LatheGeometry(snowProf, 28), U.toon(0xf4f7ff));
      const fujiGroup = new THREE.Group();
      fujiGroup.add(fuji, snow);
      fujiGroup.position.set(-20, -55, -235);
      this.group.add(fujiGroup);
    }
  }

  TI.SkyDome = SkyDome;
  TI.CelestialBodies = CelestialBodies;
  TI.CloudSystem = CloudSystem;
  TI.DistantScenery = DistantScenery;
})(window.TI);
