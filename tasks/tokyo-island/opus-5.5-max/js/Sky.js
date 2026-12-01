/* =============================================================================
 * Sky.js — everything "around" the island:
 *   SkyDome          gradient sky shader with sun / moon halos
 *   StarField        twinkling star points (fade in at night)
 *   Celestial        cartoon sun (disc + rotating rays + glow) and full moon
 *   ShootingStars    occasional meteors at night (tiny fixed pool)
 *   CloudLayer       puffy toon clouds drifting around the island
 *   CloudSea         instanced sea of clouds far below (1 draw call)
 *   DistantMountains low-poly ridge on the horizon, softened by fog
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const { TAU, smoothstep, clamp } = TI.MathX;

  /* ================================================================ SkyDome */
  const SKY_VS = [
    'varying vec3 vDir;',
    'void main() {',
    '  vDir = position;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}',
  ].join('\n');

  const SKY_FS = [
    'uniform vec3 uTop;',
    'uniform vec3 uHorizon;',
    'uniform vec3 uBottom;',
    'uniform vec3 uGlowColor;',
    'uniform vec3 uSunDir;',
    'uniform vec3 uMoonDir;',
    'uniform float uGlow;',
    'uniform float uMoonGlow;',
    'varying vec3 vDir;',
    'void main() {',
    '  vec3 d = normalize(vDir);',
    '  float h = d.y;',
    '  vec3 col;',
    '  if (h >= 0.0) {',
    // compressed ramp: the view mostly looks slightly downward, so the
    // saturated zenith colour has to arrive within ~20° of the horizon
    '    col = mix(uHorizon, uTop, pow(clamp(h * 2.6, 0.0, 1.0), 0.55));',
    '  } else {',
    '    col = mix(uHorizon, uBottom, smoothstep(0.0, 0.22, -h));',
    '  }',
    // Warm halo around the sun; stronger along the horizon band (afterglow).
    '  float sd = max(dot(d, uSunDir), 0.0);',
    '  float band = exp(-abs(h) * 5.0);',
    '  col += uGlowColor * uGlow * (pow(sd, 5.0) * 0.5 + pow(sd, 40.0) * 0.45) * (0.5 + 0.5 * band);',
    '  float md = max(dot(d, uMoonDir), 0.0);',
    '  col += vec3(0.55, 0.65, 1.0) * uMoonGlow * pow(md, 18.0) * 0.3;',
    // Tiny dither so the large gradients never show 8-bit banding.
    '  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);',
    '  col += (n - 0.5) / 255.0;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  class SkyDome {
    constructor(radius) {
      this.uniforms = {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uBottom: { value: new THREE.Color() },
        uGlowColor: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uGlow: { value: 0 },
        uMoonGlow: { value: 0 },
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: SKY_VS,
        fragmentShader: SKY_FS,
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false,
      });
      this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius || 480, 32, 20), mat);
      this.mesh.name = 'SkyDome';
      this.mesh.renderOrder = -10;
      this.mesh.frustumCulled = false;
    }

    update(st, camera) {
      this.mesh.position.copy(camera.position); // sky is "at infinity"
      const u = this.uniforms;
      u.uTop.value.copy(st.skyTop);
      u.uHorizon.value.copy(st.skyHorizon);
      u.uBottom.value.copy(st.skyBottom);
      u.uGlowColor.value.copy(st.glowColor);
      // halos sit around the *visible* discs (backdrop arc), not the light orbit
      u.uSunDir.value.copy(st.sunVisDir);
      u.uMoonDir.value.copy(st.moonVisDir);
      u.uGlow.value = st.glowStrength;
      u.uMoonGlow.value = st.moonVisibility * st.starOpacity;
    }
  }

  /* ============================================================== StarField */
  class StarField {
    constructor(count, rng) {
      count = count || 650;
      const pos = new Float32Array(count * 3);
      const size = new Float32Array(count);
      const phase = new Float32Array(count);
      const col = new Float32Array(count * 3);
      const tints = [new THREE.Color(0xffffff), new THREE.Color(0xdfe8ff), new THREE.Color(0xfff2d0), new THREE.Color(0xffe0f0)];
      const R = 400;
      for (let i = 0; i < count; i++) {
        // Uniform on the upper spherical cap (Archimedes: y uniform).
        const y = 0.04 + 0.96 * rng();
        const a = rng() * TAU;
        const r = Math.sqrt(1 - y * y);
        pos[i * 3] = Math.cos(a) * r * R;
        pos[i * 3 + 1] = y * R;
        pos[i * 3 + 2] = Math.sin(a) * r * R;
        const big = rng() < 0.06;
        size[i] = big ? 4.5 + rng() * 2.5 : 1.4 + rng() * 2.2;
        phase[i] = rng();
        const c = tints[Math.floor(rng() * tints.length)];
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      this.uniforms = {
        uOpacity: { value: 0 },
        uTime: TI.Shared.time,
        uPixelRatio: { value: 1 },
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: [
          'attribute float aSize;',
          'attribute float aPhase;',
          'attribute vec3 aColor;',
          'uniform float uOpacity;',
          'uniform float uTime;',
          'uniform float uPixelRatio;',
          'varying float vAlpha;',
          'varying vec3 vColor;',
          'void main() {',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
          '  float tw = 0.6 + 0.4 * sin(uTime * (1.3 + aPhase * 2.0) + aPhase * 40.0);',
          '  vAlpha = uOpacity * tw;',
          '  vColor = aColor;',
          '  gl_PointSize = aSize * uPixelRatio * (0.75 + 0.35 * tw);',
          '}',
        ].join('\n'),
        fragmentShader: [
          'varying float vAlpha;',
          'varying vec3 vColor;',
          'void main() {',
          '  vec2 c = gl_PointCoord - 0.5;',
          '  float d = length(c);',
          '  float a = 1.0 - smoothstep(0.05, 0.5, d);',
          // little four-point sparkle → reads as a cartoon star
          '  float sx = max(0.0, 1.0 - abs(c.x) * 10.0) * max(0.0, 1.0 - abs(c.y) * 2.1);',
          '  float sy = max(0.0, 1.0 - abs(c.y) * 10.0) * max(0.0, 1.0 - abs(c.x) * 2.1);',
          '  a = max(a * a, (sx + sy) * 0.85);',
          '  gl_FragColor = vec4(vColor, a * vAlpha);',
          '}',
        ].join('\n'),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      this.points = new THREE.Points(geo, mat);
      this.points.name = 'Stars';
      this.points.frustumCulled = false;
      this.points.renderOrder = -9;
      this.points.rotation.z = 0.25;
    }

    setPixelRatio(pr) {
      this.uniforms.uPixelRatio.value = pr;
    }

    update(st, camera, dt) {
      this.points.position.copy(camera.position);
      this.points.rotation.y += dt * 0.012; // slow sidereal drift
      this.uniforms.uOpacity.value = st.starOpacity;
      this.points.visible = st.starOpacity > 0.01;
    }
  }

  /* ============================================================== Celestial */
  const _tmpV = new THREE.Vector3();
  const SUN_DUSK = new THREE.Color(0xff8a50);
  const WHITE = new THREE.Color(0xffffff);

  class Celestial {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'SunMoon';
      const sprite = (map, color, additive, opacity) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({
          map, color: new THREE.Color(color), transparent: true, opacity: opacity || 1,
          blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
          depthWrite: false, fog: false,
        }));
        s.renderOrder = -8;
        this.group.add(s);
        return s;
      };
      const glowTex = TI.Tex.get('radialGlow', () => TI.Tex.radialGlow(128));
      this.sunGlow = sprite(glowTex, 0xffcf70, true, 0.7);
      this.sunRays = sprite(TI.Tex.get('sunRays', () => TI.Tex.sunRays(256, 12)), 0xffe18c, true, 0.45);
      this.sunDisc = sprite(TI.Tex.get('sunDisc', () => TI.Tex.sunDisc(256)), 0xffffff, false, 1);
      this.moonGlow = sprite(glowTex, 0x8fa8ff, true, 0.5);
      this.moonDisc = sprite(TI.Tex.get('moonDisc', () => TI.Tex.moonDisc(256)), 0xffffff, false, 1);
      this.sunGlow.scale.set(110, 110, 1);
      this.sunRays.scale.set(78, 78, 1);
      this.sunDisc.scale.set(40, 40, 1);
      this.moonGlow.scale.set(90, 90, 1);
      this.moonDisc.scale.set(30, 30, 1);
      this.distance = 300; // rendered "at infinity" in front of the sky dome
    }

    update(st, camera, dt, duskiness) {
      // The discs follow the low backdrop arc (st.*VisDir), placed along their
      // direction from the camera so they never parallax-swim; they fade out
      // as they sink below the horizon into the sea of clouds.
      _tmpV.copy(st.sunVisDir).multiplyScalar(this.distance).add(camera.position);
      this.sunDisc.position.copy(_tmpV);
      this.sunRays.position.copy(_tmpV);
      this.sunGlow.position.copy(_tmpV);
      const sunA = smoothstep(-0.1, 0.02, st.sunVisDir.y);
      this.sunDisc.material.opacity = sunA;
      this.sunRays.material.opacity = sunA * 0.4;
      this.sunGlow.material.opacity = sunA * 0.55;
      this.sunRays.material.rotation += dt * 0.12;
      this.sunDisc.material.color.copy(WHITE).lerp(SUN_DUSK, duskiness * 0.85);
      this.sunGlow.material.color.copy(st.glowColor);
      const sunVisible = sunA > 0.003;
      this.sunDisc.visible = this.sunRays.visible = this.sunGlow.visible = sunVisible;

      _tmpV.copy(st.moonVisDir).multiplyScalar(this.distance).add(camera.position);
      this.moonDisc.position.copy(_tmpV);
      this.moonGlow.position.copy(_tmpV);
      const moonA = smoothstep(-0.1, 0.02, st.moonVisDir.y);
      this.moonDisc.material.opacity = moonA;
      this.moonGlow.material.opacity = moonA * 0.5;
      this.moonDisc.visible = this.moonGlow.visible = moonA > 0.003;
    }
  }

  /* ========================================================== ShootingStars */
  class ShootingStars {
    constructor(poolSize) {
      this.group = new THREE.Group();
      this.group.name = 'ShootingStars';
      const c = TI.Tex.canvas(128);
      const g = c.getContext('2d');
      const grd = g.createLinearGradient(0, 0, 128, 0);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.85, 'rgba(255,255,255,0.7)');
      grd.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = grd;
      g.fillRect(0, 56, 128, 16);
      const tex = new THREE.CanvasTexture(c);
      this.pool = [];
      for (let i = 0; i < (poolSize || 2); i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({
          map: tex, color: 0xfff4d8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        }));
        s.visible = false;
        s.renderOrder = -7;
        s.userData = { life: 0, dur: 1, from: new THREE.Vector3(), to: new THREE.Vector3() };
        this.group.add(s);
        this.pool.push(s);
      }
      this._cooldown = 3;
      this._a = new THREE.Vector3();
      this._b = new THREE.Vector3();
    }

    _spawn(s, camera, rng) {
      const d = s.userData;
      const az = rng() * TAU;
      const el = 0.35 + rng() * 0.45;
      d.from.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).multiplyScalar(330);
      const az2 = az + (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.2);
      const el2 = el - 0.12 - rng() * 0.1;
      d.to.set(Math.cos(az2) * Math.cos(el2), Math.sin(el2), Math.sin(az2) * Math.cos(el2)).multiplyScalar(330);
      d.life = 0;
      d.dur = 0.7 + rng() * 0.5;
      // Screen-space angle of travel so the streak sprite points along its path.
      this._a.copy(d.from).add(camera.position).project(camera);
      this._b.copy(d.to).add(camera.position).project(camera);
      s.material.rotation = Math.atan2(this._b.y - this._a.y, (this._b.x - this._a.x) * camera.aspect);
      s.visible = true;
    }

    update(st, camera, dt, rng) {
      this._cooldown -= dt;
      if (this._cooldown <= 0) {
        this._cooldown = 2.5 + rng() * 4;
        if (st.starOpacity > 0.6) {
          const free = this.pool.find((s) => !s.visible);
          if (free) this._spawn(free, camera, rng);
        }
      }
      for (const s of this.pool) {
        if (!s.visible) continue;
        const d = s.userData;
        d.life += dt;
        const k = d.life / d.dur;
        if (k >= 1) {
          s.visible = false;
          continue;
        }
        s.position.copy(d.from).lerp(d.to, k).add(camera.position);
        s.scale.set(26 * Math.sin(k * Math.PI) + 4, 2.2, 1);
        s.material.opacity = Math.sin(k * Math.PI) * st.starOpacity;
      }
    }
  }

  /* ============================================================ Cloud tools */
  const CLOUD_TOP = new THREE.Color(0xffffff);
  const CLOUD_BOTTOM = new THREE.Color(0xc9d3ea);
  function cloudColor(p, n, out) {
    // white crowns, cool blue-grey bellies (classic anime cloud shading)
    out.copy(CLOUD_BOTTOM).lerp(CLOUD_TOP, smoothstep(-0.3, 0.8, p.y));
  }

  /** Squash everything below y=0 so clouds get flat bellies. */
  function flattenBottom(geo, k) {
    const P = geo.attributes.position.array;
    const N = geo.attributes.normal.array;
    for (let i = 0; i < P.length; i += 3) {
      if (P[i + 1] < 0) {
        P[i + 1] *= k;
        // inverse-transpose of the y-scale keeps the normals correct
        const nx = N[i], ny = N[i + 1] / k, nz = N[i + 2];
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        N[i] = nx / l; N[i + 1] = ny / l; N[i + 2] = nz / l;
      }
    }
    geo.computeBoundingSphere();
    return geo;
  }

  function buildCloudGeometry(rng) {
    const b = new TI.MeshBuilder();
    const puffs = 4 + Math.floor(rng() * 4);
    for (let i = 0; i < puffs; i++) {
      const t = i / (puffs - 1) - 0.5;
      const r = 1.05 - Math.abs(t) * 0.95 + rng.range(-0.08, 0.15);
      b.put('c', TI.Geo.sphere(16, 12), {
        x: t * 3.4 + rng.range(-0.15, 0.15),
        y: r * 0.3 + rng.range(-0.05, 0.12),
        z: rng.range(-0.35, 0.35),
        sx: r * 1.15, sy: r, sz: r * 1.05,
      }, cloudColor);
    }
    // a couple of small top puffs for a bumpier silhouette
    for (let i = 0; i < 2; i++) {
      b.put('c', TI.Geo.sphere(14, 10), {
        x: rng.range(-0.9, 0.9), y: 0.75 + rng.range(0, 0.2), z: rng.range(-0.2, 0.2), s: rng.range(0.45, 0.7),
      }, cloudColor);
    }
    return flattenBottom(b.buildGeometry('c'), 0.32);
  }

  /* ============================================================= CloudLayer */
  class CloudLayer {
    constructor(rng, count) {
      this.group = new THREE.Group();
      this.group.name = 'Clouds';
      this.material = TI.Mat.toonVC({ emissive: new THREE.Color(0x000000) });
      const protos = [];
      for (let i = 0; i < 4; i++) protos.push(buildCloudGeometry(rng));
      this.clouds = [];
      const n = count || 14;
      for (let i = 0; i < n; i++) {
        const mesh = new THREE.Mesh(protos[i % protos.length], this.material);
        const s = rng.range(2.0, 4.2);
        mesh.scale.set(s, s * rng.range(0.85, 1.1), s);
        const cloud = {
          mesh,
          angle: (i / n) * TAU + rng.range(-0.2, 0.2),
          radius: rng.range(42, 80),
          y: rng.range(-6, 17),
          speed: rng.range(0.008, 0.02) * (rng() < 0.8 ? 1 : -1),
          bob: rng() * TAU,
        };
        mesh.rotation.y = rng() * TAU;
        this.clouds.push(cloud);
        this.group.add(mesh);
      }
    }

    update(st, dt, time) {
      this.material.emissive.copy(st.cloudEmissive);
      // moonlit clouds: dim the albedo at night so they don't glow white
      const n = st.nightFactor;
      this.material.color.setRGB(1 - 0.42 * n, 1 - 0.38 * n, 1 - 0.22 * n);
      for (const c of this.clouds) {
        c.angle += c.speed * dt;
        c.mesh.position.set(Math.cos(c.angle) * c.radius, c.y + Math.sin(time * 0.3 + c.bob) * 0.6, Math.sin(c.angle) * c.radius);
      }
    }
  }

  /* =============================================================== CloudSea */
  class CloudSea {
    constructor(rng, material, count) {
      const n = count || 130;
      const geo = flattenBottom(
        new TI.MeshBuilder().put('p', TI.Geo.sphere(14, 9), {}, cloudColor).buildGeometry('p'),
        0.4
      );
      this.mesh = new THREE.InstancedMesh(geo, material, n);
      this.mesh.name = 'CloudSea';
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      const e = new THREE.Euler();
      for (let i = 0; i < n; i++) {
        const r = 6 + 165 * Math.sqrt(rng());
        const a = rng() * TAU;
        p.set(Math.cos(a) * r, -19.5 + rng() * 2.5 - (r < 14 ? 2.5 : 0), Math.sin(a) * r);
        const w = 5 + rng() * 9 + r * 0.03;
        s.set(w, 2.2 + rng() * 2.4, w * rng.range(0.6, 0.95));
        q.setFromEuler(e.set(0, rng() * TAU, 0));
        m.compose(p, q, s);
        this.mesh.setMatrixAt(i, m);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.frustumCulled = false; // instances span far beyond the base geometry bounds
    }

    update(dt) {
      this.mesh.rotation.y += dt * 0.006;
    }
  }

  /* ======================================================= DistantMountains */
  class DistantMountains {
    constructor(rng) {
      const b = new TI.MeshBuilder();
      const body = new THREE.Color(0x6a78ad);
      const shade = new THREE.Color(0x4f5b8c);
      const snow = new THREE.Color(0xf4f6ff);
      // A low ridge just under the horizon line, poking out of the sea of clouds.
      const count = 22;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * TAU + rng.range(-0.08, 0.08);
        const r = rng.range(175, 230);
        const h = rng.range(15, 34);
        const w = h * rng.range(1.3, 1.9);
        const base = -26;
        const peak = base + h;
        const snowy = h > 26;
        const color = (p, n, out) => {
          if (snowy && p.y > peak - h * 0.2 + Math.sin(p.x * 0.7 + p.z * 0.5) * 2.2) out.copy(snow);
          else out.copy(shade).lerp(body, clamp(n.y * 0.5 + 0.5 + (p.y - base) / h * 0.3, 0, 1));
        };
        b.put('m', TI.Geo.cone(7), {
          x: Math.cos(a) * r, y: base + h / 2, z: Math.sin(a) * r,
          sx: w, sy: h, sz: w * rng.range(0.7, 1.0), ry: rng() * TAU,
        }, color, { flat: true, faceColor: true });
      }
      this.mesh = b.build('m', TI.Mat.toonVC(), { name: 'DistantMountains' });
    }
  }

  TI.SkyDome = SkyDome;
  TI.StarField = StarField;
  TI.Celestial = Celestial;
  TI.ShootingStars = ShootingStars;
  TI.CloudLayer = CloudLayer;
  TI.CloudSea = CloudSea;
  TI.DistantMountains = DistantMountains;
})(window);
