/* ==========================================================================
 * environment.js  –  everything that is NOT the island itself
 *
 *   SkyDome         gradient sky shader (+ sun / moon glow, warm horizon band)
 *   StarField       twinkling stars (GPU animated Points)
 *   CelestialBodies cartoon sun (disc + rotating rays + halo) and moon (+ halo)
 *   CloudField      toon cloud puffs, instanced; three layers drift at different speeds
 *   SeaOfClouds     the big flat cloud floor below the island
 *   MountainRing    low-poly far mountains that fade into the fog
 *   Fireflies       night-time glowing specks (GPU animated Points)
 *
 *  They are all driven by DayNightCycle (see day-night.js) through small
 *  `apply…` / `update` methods – no per-frame allocations.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const { TAU, clamp, lerp, Random, GeometryBuilder, Tex, GLSL_SRGB, toonMaterial, createHalo } = NS;

  /* ====================================================================== *
   *  SkyDome
   * ====================================================================== */
  class SkyDome {
    constructor() {
      this.uniforms = {
        uTop: { value: new THREE.Color(0x2f8cf0) },
        uMid: { value: new THREE.Color(0x62b5f7) },
        uHorizon: { value: new THREE.Color(0xc8ecff) },
        uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
        uSunColor: { value: new THREE.Color(0xffe9b0) },
        uSunGlow: { value: 0 },
        uMoonDir: { value: new THREE.Vector3(0, 0.2, -1) },
        uMoonColor: { value: new THREE.Color(0x9bb4ff) },
        uMoonGlow: { value: 0 },
        uDusk: { value: 0 }
      };
      const vertexShader = [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = position;', // unit sphere: the object-space position IS the view direction
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n');
      const fragmentShader = [
        'uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon;',
        'uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunGlow;',
        'uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform float uMoonGlow;',
        'uniform float uDusk;',
        'varying vec3 vDir;',
        GLSL_SRGB,
        'void main() {',
        '  vec3 dir = normalize(vDir);',
        '  float h = dir.y;',
        // 3-stop gradient, compressed towards the horizon: the camera only sees a thin slice of sky
        '  float t1 = smoothstep(0.0, 0.16, h);',
        '  float t2 = smoothstep(0.06, 0.40, h);',
        '  vec3 col = mix(uHorizon, uMid, t1);',
        '  col = mix(col, uTop, t2);',
        // warm band hugging the horizon on the sun side (sunrise / sunset afterglow)
        '  vec2 hd = normalize(dir.xz + vec2(0.00001));',
        '  vec2 sd = normalize(uSunDir.xz + vec2(0.00001));',
        '  float side = pow(max(dot(hd, sd), 0.0), 2.0);',
        '  float band = exp(-h * h * 38.0);',
        '  col += uSunColor * (uDusk * side * band * 0.55);',
        // soft glow around sun and moon
        '  float ds = max(dot(dir, normalize(uSunDir)), 0.0);',
        '  col += uSunColor * (pow(ds, 6.0) * 0.22 + pow(ds, 48.0) * 0.50) * uSunGlow;',
        '  float dm = max(dot(dir, normalize(uMoonDir)), 0.0);',
        '  col += uMoonColor * (pow(dm, 8.0) * 0.18 + pow(dm, 90.0) * 0.45) * uMoonGlow;',
        '  vec3 outc = toSRGB(col);',
        // tiny dither hides 8-bit banding in the smooth gradient
        '  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);',
        '  outc += (n - 0.5) / 255.0;',
        '  gl_FragColor = vec4(outc, 1.0);',
        '}'
      ].join('\n');
      this.material = new THREE.ShaderMaterial({
        uniforms: this.uniforms, vertexShader, fragmentShader,
        side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false
      });
      this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), this.material);
      this.mesh.scale.setScalar(1000);
      this.mesh.renderOrder = -1000;
      this.mesh.frustumCulled = false;
      this.mesh.name = 'SkyDome';
    }
    /** Keep the dome centred on the camera so it never clips / shows parallax. */
    follow(camera) { this.mesh.position.copy(camera.position); }
  }

  /* ====================================================================== *
   *  StarField
   * ====================================================================== */
  class StarField {
    constructor(count) {
      count = count || 900;
      const rng = new Random(4242);
      const pos = new Float32Array(count * 3), size = new Float32Array(count);
      const phase = new Float32Array(count), col = new Float32Array(count * 3);
      const tints = [[1, 1, 1], [0.8, 0.88, 1], [1, 0.92, 0.78], [0.9, 0.8, 1]];
      for (let i = 0; i < count; i++) {
        // directions on the upper hemisphere, biased towards the horizon: the camera looks nearly
        // level, so that is where most of the visible sky is
        const y = Math.pow(rng.next(), 1.7) * 1.04 - 0.04, a = rng.range(0, TAU), r = Math.sqrt(Math.max(0, 1 - y * y));
        pos[i * 3] = Math.cos(a) * r * 800; pos[i * 3 + 1] = y * 800; pos[i * 3 + 2] = Math.sin(a) * r * 800;
        size[i] = rng.next() < 0.1 ? rng.range(3.8, 5.8) : rng.range(2.0, 3.6);
        phase[i] = rng.next();
        const t = rng.pick(tints), b = rng.range(0.55, 1);
        col[i * 3] = t[0] * b; col[i * 3 + 1] = t[1] * b; col[i * 3 + 2] = t[2] * b;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      this.uniforms = { uOpacity: { value: 0 }, uTime: { value: 0 }, uPixelRatio: { value: 1 } };
      this.material = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: [
          'attribute float aSize; attribute float aPhase; attribute vec3 aColor;',
          'uniform float uTime; uniform float uPixelRatio;',
          'varying vec3 vColor; varying float vTw;',
          'void main() {',
          '  vColor = aColor;',
          '  vTw = 0.62 + 0.38 * sin(uTime * (1.1 + aPhase * 1.6) + aPhase * 40.0);',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
          '  gl_PointSize = aSize * uPixelRatio * (0.8 + 0.4 * vTw);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform float uOpacity;',
          'varying vec3 vColor; varying float vTw;',
          'void main() {',
          '  float d = length(gl_PointCoord - vec2(0.5));',
          '  float a = 1.0 - smoothstep(0.05, 0.5, d);', // (edge0 < edge1 is required by the GLSL spec)
          '  gl_FragColor = vec4(vColor * a * vTw * uOpacity, 1.0);',
          '}'
        ].join('\n'),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      });
      this.points = new THREE.Points(geo, this.material);
      this.points.frustumCulled = false;
      this.points.renderOrder = -900;
      this.points.name = 'Stars';
    }
    follow(camera) { this.points.position.copy(camera.position); }
    update(time, opacity, pixelRatio) {
      this.uniforms.uTime.value = time;
      this.uniforms.uOpacity.value = opacity;
      this.uniforms.uPixelRatio.value = pixelRatio;
      this.points.visible = opacity > 0.01;
      // the whole dome turns very slowly (the stars follow the night)
      this.points.rotation.y = time * 0.01;
    }
  }

  /* ====================================================================== *
   *  Sun and moon (sprites at "infinite" distance, see DayNightCycle)
   * ====================================================================== */
  class CelestialBodies {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'Celestial';
      const spriteMat = (map) => new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false });
      this.sunDisc = new THREE.Sprite(spriteMat(Tex.sun()));
      this.sunRays = new THREE.Sprite(spriteMat(Tex.rays()));
      this.sunHalo = createHalo(0xffe0a0, 1);
      this.moonDisc = new THREE.Sprite(spriteMat(Tex.moon()));
      this.moonHalo = createHalo(0xaabfff, 1);
      this.sunHalo.renderOrder = 1; this.sunRays.renderOrder = 2; this.sunDisc.renderOrder = 3;
      this.moonHalo.renderOrder = 1; this.moonDisc.renderOrder = 3;
      this.group.add(this.sunHalo, this.sunRays, this.sunDisc, this.moonHalo, this.moonDisc);
      this.sunRadius = 26;
      this.moonRadius = 21;
    }
    /**
     * @param sunPos/moonPos  world positions of the discs
     * @param sunVis/moonVis  0..1 visibility (fades while rising/setting)
     */
    apply(sunPos, sunVis, sunColor, moonPos, moonVis, time) {
      const s = this.sunRadius * 2.56; // texture disc covers 100/128 of the sprite
      this.sunDisc.position.copy(sunPos); this.sunRays.position.copy(sunPos); this.sunHalo.position.copy(sunPos);
      this.sunDisc.scale.set(s, s, 1); this.sunRays.scale.set(s, s, 1);
      this.sunHalo.scale.set(s * 3.4, s * 3.4, 1);
      this.sunDisc.material.color.copy(sunColor);
      this.sunDisc.material.opacity = sunVis;
      this.sunRays.material.opacity = sunVis * 0.9;
      this.sunRays.material.rotation = time * 0.12;
      this.sunHalo.material.color.copy(sunColor);
      this.sunHalo.material.opacity = sunVis * 0.55;
      const vis = sunVis > 0.01;
      this.sunDisc.visible = vis; this.sunRays.visible = vis; this.sunHalo.visible = vis;

      const m = this.moonRadius * 2.56;
      this.moonDisc.position.copy(moonPos); this.moonHalo.position.copy(moonPos);
      this.moonDisc.scale.set(m, m, 1);
      this.moonHalo.scale.set(m * 3.2, m * 3.2, 1);
      this.moonDisc.material.opacity = moonVis;
      this.moonHalo.material.opacity = moonVis * 0.5;
      const mv = moonVis > 0.01;
      this.moonDisc.visible = mv; this.moonHalo.visible = mv;
    }
  }

  /* ====================================================================== *
   *  Clouds
   * ====================================================================== */
  function makePuffGeometry() {
    const b = new GeometryBuilder(7);
    // a lumpy cumulus built from overlapping spheres with a flattened underside
    const blobs = [[-1.7, 0.0, 0.1, 1.05], [-0.7, 0.35, -0.1, 1.3], [0.6, 0.5, 0.05, 1.45], [1.8, 0.15, -0.05, 1.05],
      [0.0, 0.2, 0.95, 0.95], [0.5, 0.1, -0.95, 0.9]];
    blobs.forEach((c) => b.sphere(c[3], 0xffffff, { x: c[0], y: c[1], z: c[2], sy: 0.82 }, { ws: 9, hs: 6, clampY: -0.45 }));
    return b.build();
  }

  class CloudField {
    /**
     * Three InstancedMesh layers (1 draw call each).  Instead of moving every puff each
     * frame, each layer is rotated rigidly around the island at its own angular speed,
     * which produces parallax between the layers for free.
     */
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'Clouds';
      this.geometry = makePuffGeometry();
      // The emissive term (tinted every frame by DayNightCycle) keeps clouds soft and luminous:
      // white by day, pink at dusk, deep blue at night – instead of going muddy in the toon shadow band.
      this.material = toonMaterial({ vertexColors: true, fog: true, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 0.5 });
      NS.enableEmissiveFromAlbedo(this.material);
      const rng = new Random(31337);
      const layers = [
        { name: 'sea', count: 46, rmin: 22, rmax: 190, ymin: -29, ymax: -21, smin: 2.6, smax: 6.4, speed: 0.0035 },
        { name: 'mid', count: 10, rmin: 26, rmax: 66, ymin: -15, ymax: -6, smin: 1.6, smax: 3.2, speed: -0.0065 },
        { name: 'high', count: 6, rmin: 40, rmax: 96, ymin: 9, ymax: 24, smin: 2.2, smax: 4.2, speed: 0.0095 }
      ];
      this.layers = layers.map((cfg) => {
        const mesh = new THREE.InstancedMesh(this.geometry, this.material, cfg.count);
        const d = new THREE.Object3D();
        for (let i = 0; i < cfg.count; i++) {
          const a = rng.range(0, TAU), r = Math.sqrt(rng.range(cfg.rmin * cfg.rmin, cfg.rmax * cfg.rmax));
          const s = rng.range(cfg.smin, cfg.smax);
          d.position.set(Math.cos(a) * r, rng.range(cfg.ymin, cfg.ymax), Math.sin(a) * r);
          d.rotation.set(0, rng.range(0, TAU), 0);
          d.scale.set(s * rng.range(1.1, 1.6), s * rng.range(0.7, 1.0), s);
          d.updateMatrix();
          mesh.setMatrixAt(i, d.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.frustumCulled = false;
        mesh.name = 'Clouds-' + cfg.name;
        this.group.add(mesh);
        return { mesh, speed: cfg.speed };
      });
    }
    update(dt) {
      for (const L of this.layers) L.mesh.rotation.y += L.speed * dt;
    }
    /** Called by DayNightCycle: colour of the self-illumination of the clouds. */
    setTint(color, intensity) {
      this.material.emissive.copy(color);
      this.material.emissiveIntensity = intensity;
    }
  }

  /** Big flat disc that forms the "sea of clouds" far below the island. */
  class SeaOfClouds {
    constructor() {
      this.y = -24.5;
      const tex = Tex.cloudSea();
      tex.repeat.set(16, 16);
      tex.anisotropy = 4;
      this.map = tex;
      this.material = new THREE.MeshBasicMaterial({ map: tex, color: 0xf2faff, fog: true });
      const geo = new THREE.CircleGeometry(900, 48);
      geo.rotateX(-Math.PI / 2);
      this.mesh = new THREE.Mesh(geo, this.material);
      this.mesh.position.y = this.y;
      this.mesh.name = 'SeaOfClouds';
    }
    update(dt) { this.map.offset.x += dt * 0.0006; this.map.offset.y += dt * 0.00025; }
  }

  /* ====================================================================== *
   *  Far mountains (silhouettes that dissolve into the fog)
   * ====================================================================== */
  class MountainRing {
    constructor() {
      const b = new GeometryBuilder(11);
      const rng = new Random(99);
      // two staggered rings of peaks; heights are relative to the cloud floor (y = -30 .. well below the camera)
      const rings = [
        { r: 205, n: 34, h: [30, 50], w: [16, 30], base: 0x7e9ad0, high: 0xa9bde8 },
        { r: 275, n: 40, h: [44, 74], w: [24, 44], base: 0x92a8d8, high: 0xbfd0f0 }
      ];
      const baseY = -30;
      for (const ring of rings) {
        for (let k = 0; k < ring.n; k++) {
          const ang = ((k + rng.range(-0.4, 0.4)) / ring.n) * TAU;
          const rad = ring.r + rng.range(-16, 16);
          // few tall peaks, many foothills
          const tall = rng.next() < 0.35;
          const h = rng.range(ring.h[0], ring.h[1]) * (tall ? 1 : 0.62), w = rng.range(ring.w[0], ring.w[1]) * (tall ? 1 : 1.3);
          const lo = NS.hexToRGB(ring.base), hi = NS.hexToRGB(ring.high), snow = NS.hexToRGB(0xf6f9ff);
          const colorFn = (x, y) => {
            const t = clamp((y - baseY) / h, 0, 1);
            if (t > 0.8) return snow;
            return NS.mixRGB(lo, hi, t / 0.8);
          };
          // irregular ridge lines: jitter the low-poly cone (shared vertices move together)
          const soup = NS.frustumSoup(w, w * 0.03, h, 5 + (k % 3), {});
          soup.jitter(w * 0.12, 500 + k);
          b.add(soup, colorFn, { x: Math.cos(ang) * rad, y: baseY, z: Math.sin(ang) * rad, ry: rng.range(0, TAU) }, { tone: 0.05 });
        }
      }
      this.material = toonMaterial({ vertexColors: true, fog: true });
      this.mesh = new THREE.Mesh(b.build(), this.material);
      this.mesh.name = 'Mountains';
    }
  }

  /* ====================================================================== *
   *  Fireflies
   * ====================================================================== */
  class Fireflies {
    /** @param bounds {radius, ymin, ymax} region (island local space) */
    constructor(count, bounds) {
      count = count || 48;
      const rng = new Random(808);
      const base = new Float32Array(count * 3), rnd = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const a = rng.range(0, TAU), r = Math.sqrt(rng.next()) * bounds.radius;
        base[i * 3] = Math.cos(a) * r; base[i * 3 + 1] = rng.range(bounds.ymin, bounds.ymax); base[i * 3 + 2] = Math.sin(a) * r;
        for (let k = 0; k < 4; k++) rnd[i * 4 + k] = rng.next();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
      geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
      this.uniforms = { uTime: { value: 0 }, uOpacity: { value: 0 }, uScale: { value: 100 } };
      this.material = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: [
          'attribute vec4 aRand;',
          'uniform float uTime; uniform float uScale;',
          'varying float vBlink;',
          'void main() {',
          '  vec3 p = position;',
          '  p.x += sin(uTime * (0.4 + aRand.x * 0.6) + aRand.y * 6.2831) * 1.5;',
          '  p.y += sin(uTime * (0.5 + aRand.z * 0.5) + aRand.w * 6.2831) * 0.7;',
          '  p.z += cos(uTime * (0.35 + aRand.y * 0.6) + aRand.x * 6.2831) * 1.5;',
          '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
          '  gl_Position = projectionMatrix * mv;',
          '  vBlink = smoothstep(0.15, 0.95, sin(uTime * (1.4 + aRand.z * 2.0) + aRand.w * 20.0) * 0.5 + 0.5);',
          '  gl_PointSize = uScale * (0.5 + 0.5 * vBlink) / max(-mv.z, 1.0);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform float uOpacity;',
          'varying float vBlink;',
          'void main() {',
          '  float d = length(gl_PointCoord - vec2(0.5));',
          '  float a = 1.0 - smoothstep(0.0, 0.5, d);',
          '  a *= a;',
          '  gl_FragColor = vec4(vec3(0.86, 1.0, 0.45) * a * vBlink * uOpacity, 1.0);',
          '}'
        ].join('\n'),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      });
      this.points = new THREE.Points(geo, this.material);
      this.points.frustumCulled = false;
      this.points.renderOrder = 7;
      this.points.name = 'Fireflies';
    }
    /** size in pixels ~ worldSize * viewportHeight / (2 tan(fov/2)) / distance */
    setViewport(heightPx, fovDeg) {
      this.uniforms.uScale.value = 0.34 * heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
    }
    update(time, opacity) {
      this.uniforms.uTime.value = time;
      this.uniforms.uOpacity.value = opacity;
      this.points.visible = opacity > 0.02;
    }
  }

  /* ====================================================================== *
   *  BirdFlock – a handful of paper-cut birds crossing the sky behind the island by day
   * ====================================================================== */
  class BirdFlock {
    constructor(count) {
      count = count || 7;
      const soup = new NS.Soup();
      // flat "V": forward = -Z, wings swept back with raised tips (double-sided material)
      soup.tri([0, 0, -0.1], [-1.1, 0.25, 0.32], [0, 0, 0.22], [0, 1, 0]);
      soup.tri([0, 0, -0.1], [0, 0, 0.22], [1.1, 0.25, 0.32], [0, 1, 0]);
      soup.tri([0, 0.02, -0.42], [-0.1, 0, 0.24], [0.1, 0, 0.24], [0, 1, 0]);
      const b = new GeometryBuilder(3);
      b.add(soup, 0x2b3552);
      this.material = toonMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true });
      this.mesh = new THREE.InstancedMesh(b.build(), this.material, count);
      this.mesh.frustumCulled = false;
      this.mesh.name = 'Birds';
      const rng = new Random(2468);
      this.birds = [];
      for (let i = 0; i < count; i++) {
        this.birds.push({
          x: rng.range(-60, 60), y: rng.range(9, 19), z: rng.range(-40, -15),
          speed: rng.range(2.4, 3.8) * rng.sign(), flap: rng.range(5, 8), phase: rng.range(0, TAU), size: rng.range(0.9, 1.5)
        });
      }
      this._m = new THREE.Matrix4(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
      this._q = new THREE.Quaternion(); this._up = new THREE.Vector3(0, 1, 0);
      this.update(0, 0, 1);
    }
    /** daylight 0..1: the birds fade out (shrink) at dusk and sleep through the night. */
    update(dt, time, daylight) {
      const vis = NS.smoothstep(0.4, 0.75, daylight);
      this.mesh.visible = vis > 0.01;
      if (!this.mesh.visible) return;
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i];
        b.x += b.speed * dt;
        if (b.x > 62) b.x = -62; else if (b.x < -62) b.x = 62;
        const flap = Math.sin(time * b.flap + b.phase);
        this._p.set(b.x, b.y + Math.sin(time * 0.55 + b.phase) * 0.9, b.z);
        this._q.setFromAxisAngle(this._up, b.speed > 0 ? -Math.PI / 2 : Math.PI / 2); // nose along the flight direction
        const s = b.size * vis;
        this._s.set(s, s * (0.15 + 1.25 * flap), s);
        this._m.compose(this._p, this._q, this._s);
        this.mesh.setMatrixAt(i, this._m);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  Object.assign(NS, { SkyDome, StarField, CelestialBodies, CloudField, SeaOfClouds, MountainRing, Fireflies, BirdFlock });
})(window.TokyoIsland);
