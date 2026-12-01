/* ==========================================================================
 * Sky.js
 *   Sky    : gradient sky dome (shader), twinkling star field, cartoon sun
 *            with rotating rays, moon with craters, soft halos.
 *            The whole sky follows the camera so it never clips.
 *   Clouds : instanced toon puffs orbiting the island + a "sea of clouds"
 *            far below it. Cloud cover per season makes clouds grow / shrink.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util;
  const WHITE = new THREE.Color(1, 1, 1);

  const SKY_VS = `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const SKY_FS = `
    uniform vec3 uTop, uHorizon, uBottom, uSunDir, uSunGlow, uMoonDir;
    uniform float uGlowAmt, uMoonGlow;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float h = d.y;
      vec3 col = h > 0.0
        ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55))
        : mix(uHorizon, uBottom, pow(clamp(-h * 1.6, 0.0, 1.0), 0.5));
      // warm scattering glow around the sun (strong at dusk / dawn)
      float s = max(dot(d, uSunDir), 0.0);
      col += uSunGlow * (pow(s, 6.0) * 0.35 + pow(s, 48.0) * 0.5) * uGlowAmt;
      float m = max(dot(d, uMoonDir), 0.0);
      col += vec3(0.55, 0.65, 1.0) * pow(m, 24.0) * uMoonGlow * 0.3;
      gl_FragColor = vec4(col, 1.0);
    }`;

  const STAR_VS = `
    uniform float uTime;
    uniform float uPR;
    attribute float aSize;
    attribute float aPhase;
    varying float vTw;
    void main() {
      vTw = 0.55 + 0.45 * sin(uTime * (1.2 + aPhase * 2.0) + aPhase * 30.0);
      gl_PointSize = aSize * uPR * (0.75 + 0.5 * vTw);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const STAR_FS = `
    uniform float uAlpha;
    varying float vTw;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float d = length(c);
      float core = 1.0 - smoothstep(0.0, 0.5, d);
      float spark = max(1.0 - smoothstep(0.0, 0.07, abs(c.x)), 1.0 - smoothstep(0.0, 0.07, abs(c.y))) * (1.0 - smoothstep(0.05, 0.5, d));
      float a = max(core * core, spark * 0.85);
      gl_FragColor = vec4(1.0, 0.96, 0.86, a * uAlpha * vTw);
    }`;

  class Sky {
    constructor(scene) {
      this.group = new THREE.Group();
      this.group.name = 'Sky';
      scene.add(this.group);
      this.time = 0;

      this.uniforms = {
        uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uSunGlow: { value: new THREE.Color() }, uGlowAmt: { value: 0 }, uMoonGlow: { value: 0 },
      };
      this.dome = new THREE.Mesh(
        new THREE.SphereGeometry(420, 40, 20),
        new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false })
      );
      this.dome.renderOrder = -10;
      this.dome.frustumCulled = false;
      this.group.add(this.dome);

      this._buildStars();
      this._buildSunMoon();
    }

    _buildStars() {
      const n = 750, rng = U.rng(9);
      const pos = new Float32Array(n * 3), size = new Float32Array(n), ph = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        // uniform direction on the sphere, mostly above the horizon
        const y = -0.2 + rng() * 1.2, a = rng() * Math.PI * 2, r = Math.sqrt(1 - Math.min(y * y, 1));
        pos[i * 3] = Math.cos(a) * r * 380;
        pos[i * 3 + 1] = y * 380;
        pos[i * 3 + 2] = Math.sin(a) * r * 380;
        size[i] = 1.6 + Math.pow(rng(), 3) * 4.5;
        ph[i] = rng();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      this.starMat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uPR: LND.shared.pixelRatio },
        vertexShader: STAR_VS, fragmentShader: STAR_FS,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      });
      this.stars = new THREE.Points(g, this.starMat);
      this.stars.frustumCulled = false;
      this.stars.renderOrder = -9;
      this.group.add(this.stars);
    }

    _buildSunMoon() {
      const add = (o) => {
        o.renderOrder = -8;
        o.frustumCulled = false;
        this.group.add(o);
        return o;
      };
      this.sun = add(new THREE.Mesh(new THREE.SphereGeometry(13, 24, 16), new THREE.MeshBasicMaterial({ color: 0xfff1b8, fog: false })));
      const rays = U.canvasTexture(256, 256, (g, w, h) => {
        g.translate(w / 2, h / 2);
        for (let i = 0; i < 14; i++) {
          g.rotate((Math.PI * 2) / 14);
          const grd = g.createLinearGradient(0, 30, 0, 125);
          grd.addColorStop(0, 'rgba(255,236,160,0.9)');
          grd.addColorStop(1, 'rgba(255,236,160,0)');
          g.fillStyle = grd;
          g.beginPath();
          g.moveTo(-9, 30);
          g.lineTo(0, i % 2 ? 100 : 125);
          g.lineTo(9, 30);
          g.closePath();
          g.fill();
        }
      });
      this.rayMat = new THREE.SpriteMaterial({ map: rays, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
      this.rays = add(new THREE.Sprite(this.rayMat));
      this.rays.scale.set(95, 95, 1);
      this.sunGlowMat = new THREE.SpriteMaterial({ map: U.glowTexture(), color: 0xffd27a, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
      this.sunGlow = add(new THREE.Sprite(this.sunGlowMat));
      this.sunGlow.scale.set(150, 150, 1);

      const moonTex = U.canvasTexture(128, 128, (g, w, h) => {
        g.fillStyle = '#f6f1dc';
        g.fillRect(0, 0, w, h);
        const r = U.rng(4);
        for (let i = 0; i < 16; i++) {
          g.fillStyle = 'rgba(190,180,160,' + (0.35 + r() * 0.35) + ')';
          g.beginPath();
          g.arc(r() * w, r() * h, 4 + r() * 12, 0, Math.PI * 2);
          g.fill();
        }
      });
      this.moon = add(new THREE.Mesh(new THREE.SphereGeometry(9, 24, 16), new THREE.MeshBasicMaterial({ map: moonTex, fog: false })));
      this.moonGlowMat = new THREE.SpriteMaterial({ map: U.glowTexture(), color: 0x9fb8ff, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
      this.moonGlow = add(new THREE.Sprite(this.moonGlowMat));
      this.moonGlow.scale.set(95, 95, 1);
    }

    update(dt, env, camera) {
      this.time += dt;
      const d = env.day, u = this.uniforms;
      this.group.position.copy(camera.position); // infinitely-far sky
      u.uTop.value.copy(env.skyTop);
      u.uHorizon.value.copy(env.skyHorizon);
      u.uBottom.value.copy(env.skyBottom);
      u.uSunDir.value.copy(d.sunDir);
      u.uMoonDir.value.copy(d.moonDir);
      u.uSunGlow.value.copy(d.glowColor);
      u.uGlowAmt.value = d.glowAmt * (1 - env.season.cloudCover * 0.3);
      u.uMoonGlow.value = d.night;

      // sun & moon ride their arcs (directions come from DayNightCycle)
      this.sun.position.copy(d.sunDir).multiplyScalar(360);
      this.rays.position.copy(this.sun.position);
      this.sunGlow.position.copy(this.sun.position);
      this.sun.material.color.copy(d.glowColor).lerp(WHITE, 0.55);
      this.sunGlowMat.color.copy(d.glowColor);
      const sunUp = U.smoothstep(-0.12, 0.05, d.sunDir.y);
      this.sunGlowMat.opacity = sunUp * 0.9;
      this.rayMat.opacity = sunUp * (1 - d.night) * (0.35 + 0.35 * env.weights[1]); // brighter rays in summer
      this.rayMat.rotation += dt * 0.05;
      this.sun.visible = this.rays.visible = this.sunGlow.visible = d.sunDir.y > -0.25;
      this.moon.position.copy(d.moonDir).multiplyScalar(360);
      this.moonGlow.position.copy(this.moon.position);
      this.moon.visible = this.moonGlow.visible = d.moonDir.y > -0.25;
      this.moonGlowMat.opacity = U.smoothstep(-0.1, 0.1, d.moonDir.y) * (0.4 + d.night * 0.5);

      this.starMat.uniforms.uTime.value = this.time;
      this.starMat.uniforms.uAlpha.value = d.stars * (1 - env.season.cloudCover * 0.35);
      this.stars.rotation.y += dt * 0.008;
      this.stars.visible = d.stars > 0.01;
    }
  }

  /* ============================================================ Clouds */
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _o = new THREE.Vector3();
  const Yax = new THREE.Vector3(0, 1, 0);

  class Clouds {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'Clouds';
      const rng = U.rng(5);
      this.clouds = [];
      let puffs = 0;
      const make = (low) => {
        const n = low ? 7 : 4 + Math.floor(rng() * 4), size = low ? 2.4 + rng() * 1.2 : 1 + rng() * 0.7;
        const c = {
          low, a: rng() * Math.PI * 2, r: low ? 10 + rng() * 22 : 24 + rng() * 16,
          y: low ? -17 - rng() * 7 : 6 + rng() * 12, sp: (low ? 0.004 : 0.01 + rng() * 0.015) * (rng() < 0.5 ? 1 : -1),
          th: low ? -1 : rng() * 0.85, puffs: [], k: 0, bob: rng() * 6,
        };
        const w = n * 0.9 * size;
        for (let i = 0; i < n; i++) {
          const t = n === 1 ? 0.5 : i / (n - 1), mid = 1 - Math.abs(t - 0.5) * 2;
          c.puffs.push([(t - 0.5) * w, mid * 0.6 * size + rng() * 0.3, (rng() - 0.5) * size, (0.8 + mid * 0.9 + rng() * 0.3) * size]);
        }
        puffs += n;
        this.clouds.push(c);
      };
      for (let i = 0; i < 16; i++) make(false);
      for (let i = 0; i < 9; i++) make(true);
      this.mat = new THREE.MeshToonMaterial({ color: 0xffffff, emissive: 0x000000, gradientMap: LND.GRADIENT });
      this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), this.mat, puffs);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.group.add(this.mesh);
      this.time = 0;
    }

    update(dt, env) {
      this.time += dt;
      const cover = env.season.cloudCover;
      this.mat.color.copy(env.season.cloudTint);
      this.mat.emissive.copy(env.skyHorizon).multiplyScalar(0.32); // clouds pick up the sky tone
      let idx = 0;
      for (const c of this.clouds) {
        c.a += c.sp * dt;
        // coverage threshold: each cloud smoothly grows in / shrinks out
        const target = c.low ? 1 : U.smoothstep(c.th, c.th + 0.2, cover);
        c.k = U.damp(c.k, target, 0.8, dt);
        const cx = Math.cos(c.a) * c.r, cz = Math.sin(c.a) * c.r, cy = c.y + Math.sin(this.time * 0.2 + c.bob) * 0.4;
        _q.setFromAxisAngle(Yax, -c.a);
        for (const p of c.puffs) {
          _o.set(p[0], p[1], p[2]).applyQuaternion(_q);
          const r = p[3] * c.k;
          _m.compose(_p.set(cx + _o.x, cy + _o.y * c.k, cz + _o.z), _q, _s.set(r, r * 0.78, r));
          this.mesh.setMatrixAt(idx++, _m);
        }
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  LND.Sky = Sky;
  LND.Clouds = Clouds;
})();
