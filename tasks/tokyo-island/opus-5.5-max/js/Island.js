/* =============================================================================
 * Island.js — the floating island (grass top, dripping grass lip, faceted
 * rock underside, pond, stream + waterfall, trees, stepping-stone paths) and
 * the little floating islets drifting around it.
 *
 * Island.group is the bobbing root: the Tokyo Tower and all landmarks are
 * attached to it, so the whole island floats as one piece.
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const { TAU, clamp, smoothstep, hash1, createRng } = TI.MathX;
  const P = TI.Palette;
  const IDENTITY = new THREE.Matrix4();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const C = (hex) => new THREE.Color(hex);

  const GRASS = C(P.grass);
  const GRASS_LIGHT = C(P.grassLight);
  const GRASS_DARK = C(P.grassDark);
  const STRATA = [
    [0.0, C(0x8d5a3a)], [-1.2, C(0x7b4b35)], [-2.4, C(0x735f58)],
    [-3.8, C(0x625466)], [-5.4, C(0x4c445a)], [-7.0, C(0x3e3852)],
  ];

  /** Cliff colour: warm soil at the top → cool violet rock at the tip, with strata bands. */
  function strataColor(p, n, out) {
    const y = p.y;
    let i = 0;
    while (i < STRATA.length - 2 && y < STRATA[i + 1][0]) i++;
    const y0 = STRATA[i][0], y1 = STRATA[i + 1][0];
    out.copy(STRATA[i][1]).lerp(STRATA[i + 1][1], clamp((y0 - y) / (y0 - y1), 0, 1));
    const band = Math.floor(-y / 0.62 + 0.3 * Math.sin(Math.atan2(p.z, p.x) * 3)) % 2 === 0 ? 1.0 : 0.88;
    return out.multiplyScalar(band * (n.y < -0.4 ? 0.9 : 1));
  }

  function meadowColor(p, n, out) {
    const k = 0.5 + 0.5 * (Math.sin(p.x * 0.85 + 1.3) * Math.sin(p.z * 0.75 - 0.4) * 0.75 + Math.sin(p.x * 2.1 + p.z * 1.6) * 0.25);
    return out.copy(GRASS_DARK).lerp(GRASS_LIGHT, clamp(k, 0, 1));
  }

  /* --------------------------------------------------- geometry helpers */
  /** Flat polar disc (fan + rings) whose rim follows radiusFn(angle). */
  function polarDisc(radiusFn, segments, rings, y) {
    const pos = [0, y, 0];
    for (let j = 1; j <= rings; j++) {
      for (let s = 0; s < segments; s++) {
        const a = (s / segments) * TAU;
        const r = (radiusFn(a) * j) / rings;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      }
    }
    const ring = (j) => 1 + (j - 1) * segments;
    const idx = [];
    for (let s = 0; s < segments; s++) idx.push(0, ring(1) + ((s + 1) % segments), ring(1) + s);
    for (let j = 2; j <= rings; j++) {
      for (let s = 0; s < segments; s++) {
        const s1 = (s + 1) % segments;
        const a = ring(j - 1) + s, b = ring(j - 1) + s1, c = ring(j) + s, d = ring(j) + s1;
        idx.push(a, b, d, a, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const nor = new Float32Array(pos.length);
    for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx);
    return geo;
  }

  /** Loft through closed rings (top → bottom), optional tip vertex.  Faces point outward. */
  function loft(rows, tip) {
    const n = rows[0].length;
    const pos = [];
    for (const row of rows) for (const v of row) pos.push(v[0], v[1], v[2]);
    const idx = [];
    for (let k = 0; k < rows.length - 1; k++) {
      for (let s = 0; s < n; s++) {
        const s1 = (s + 1) % n;
        const t0 = k * n + s, t1 = k * n + s1, b0 = (k + 1) * n + s, b1 = (k + 1) * n + s1;
        idx.push(t0, t1, b0, t1, b1, b0);
      }
    }
    if (tip) {
      const ti = pos.length / 3;
      pos.push(tip[0], tip[1], tip[2]);
      const k = rows.length - 1;
      for (let s = 0; s < n; s++) idx.push(k * n + s, k * n + ((s + 1) % n), ti);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  /* ------------------------------------------------------------ shaders */
  const WATER_VS = [
    'uniform float uRadius;',
    'varying vec2 vP;',
    '#include <fog_pars_vertex>',
    'void main() {',
    '  vP = position.xz / uRadius;',
    '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  #include <fog_vertex>',
    '}',
  ].join('\n');

  const POND_FS = [
    'uniform float uTime;',
    'uniform vec3 uDeep;',
    'uniform vec3 uShallow;',
    'uniform vec3 uLight;',
    'uniform vec3 uGlow;',
    'varying vec2 vP;',
    '#include <fog_pars_fragment>',
    'void main() {',
    '  float r = length(vP);',
    '  vec3 c = mix(uDeep, uShallow, smoothstep(0.1, 1.0, r));',
    // cartoon ripple rings drifting outward + sparkles
    '  float w = sin(r * 17.0 - uTime * 2.2) * 0.5 + 0.5;',
    '  float ring = smoothstep(0.88, 1.0, w) * (1.0 - smoothstep(0.55, 0.95, r));',
    '  float s = sin(vP.x * 9.0 + uTime * 0.8) * sin(vP.y * 7.0 - uTime * 0.6);',
    '  float sparkle = smoothstep(0.85, 0.98, s);',
    '  c += vec3(0.9, 1.0, 1.0) * (ring * 0.28 + sparkle * 0.3);',
    '  c = mix(c, vec3(0.92, 0.98, 1.0), smoothstep(0.88, 0.99, r) * 0.8);',
    '  c *= uLight;',
    '  c += uGlow * (0.35 + 0.65 * (1.0 - r));', // lantern light mirrored at night
    '  gl_FragColor = vec4(c, 1.0);',
    '  #include <fog_fragment>',
    '}',
  ].join('\n');

  const FALL_VS = [
    'varying vec2 vUv;',
    '#include <fog_pars_vertex>',
    'void main() {',
    '  vUv = uv;',
    '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  #include <fog_vertex>',
    '}',
  ].join('\n');

  const FALL_FS = [
    'uniform float uTime;',
    'uniform float uLen;',
    'uniform float uFall;',
    'uniform vec3 uColorA;',
    'uniform vec3 uColorB;',
    'uniform vec3 uLight;',
    'uniform vec3 uGlow;',
    'varying vec2 vUv;',
    '#include <fog_pars_fragment>',
    'float hash(float n) { return fract(sin(n) * 43758.5453123); }',
    'void main() {',
    // Scrolling streak lanes: each lane has its own speed/offset → lively water.
    '  float lanes = 6.0;',
    '  float lane = floor(vUv.x * lanes);',
    '  float speed = 1.5 + hash(lane) * 1.2;',
    '  float y = vUv.y * uLen * 1.3 - uTime * speed + hash(lane + 3.7) * 10.0;',
    '  float s = fract(y);',
    '  float streak = smoothstep(0.0, 0.1, s) * (1.0 - smoothstep(0.3, 0.5, s));',
    '  vec3 col = mix(uColorA, uColorB, streak * 0.9);',
    '  float lip = smoothstep(uFall - 0.05, uFall, vUv.y) * (1.0 - smoothstep(uFall, uFall + 0.07, vUv.y));',
    '  col = mix(col, vec3(1.0), lip * 0.8);',
    '  float edge = smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.8, 1.0, vUv.x));',
    '  float fade = 1.0 - smoothstep(0.55, 0.96, vUv.y);',
    '  gl_FragColor = vec4(col * uLight + uGlow * 0.4, edge * fade * 0.95);',
    '  #include <fog_fragment>',
    '}',
  ].join('\n');

  const MIST_VS = [
    'attribute float aPhase;',
    'attribute vec3 aDrift;',
    'uniform float uTime;',
    'uniform float uScale;',
    'varying float vAlpha;',
    'void main() {',
    // Stateless GPU particles: position is a pure function of time → zero CPU cost.
    '  float life = fract(uTime * 0.2 + aPhase);',
    '  vec3 p = position + aDrift * life + vec3(0.0, -1.3 * life, 0.0);',
    '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  vAlpha = sin(life * 3.14159) * 0.5;',
    '  gl_PointSize = min(200.0, (0.9 + 1.5 * life) * uScale / max(0.1, -mv.z));',
    '}',
  ].join('\n');

  const MIST_FS = [
    'uniform vec3 uLight;',
    'varying float vAlpha;',
    'void main() {',
    '  vec2 p = gl_PointCoord * 2.0 - 1.0;',
    '  float d = dot(p, p);',
    '  if (d > 1.0) discard;',
    '  float a = (1.0 - d);',
    '  gl_FragColor = vec4(uLight, a * a * vAlpha);',
    '}',
  ].join('\n');

  /* ================================================================= Island */
  class Island {
    constructor(opts) {
      opts = opts || {};
      this.rng = createRng(opts.seed || 20241115);
      this.radius = 8.6;
      this.group = new THREE.Group();
      this.group.name = 'Island';
      this.footprints = [];
      this.mat = {
        toon: TI.Mat.toonVC(),
        outlineThick: TI.Mat.outline(P.outline, 0.075),
        outline: TI.Mat.outline(P.outline, 0.035),
      };
      this.waterUniforms = [];

      // Landmark anchor points (island-local XZ).
      this.anchors = {
        tower: { x: 0, z: -0.4 },
        fuji: { x: -4.4, z: -3.3 },
        pagoda: { x: 4.4, z: -3.7 },
        pond: { x: 3.3, z: 3.0, r: 1.85 },
        torii: { x: 3.62, z: 3.32 },
        gate: { x: -3.7, z: 3.7 },
        lanterns: [
          { x: -2.35, z: 3.16 }, { x: -3.65, z: 2.64 }, // flanking the gate path
          { x: 3.93, z: -2.32 }, { x: 2.87, z: -3.08 }, // pagoda approach
          { x: -1.0, z: 2.15 }, { x: 1.75, z: 0.45 },   // near the tower
        ],
      };
      const a = this.anchors;
      this.reserve(a.tower.x, a.tower.z, 2.15);
      this.reserve(a.fuji.x, a.fuji.z, 2.6);
      this.reserve(a.pagoda.x, a.pagoda.z, 1.35);
      this.reserve(a.pond.x, a.pond.z, a.pond.r + 0.25);
      this.reserve(a.gate.x, a.gate.z, 1.5);
      for (const l of a.lanterns) this.reserve(l.x, l.z, 0.35);

      const b = new TI.MeshBuilder();
      this._buildTerrain(b);
      this._buildPaths(b);
      this._buildPond(b);
      this._buildWaterfall();
      this._buildRocks(b);
      this._buildVegetation(b);

      const m = this.mat;
      const add = (mesh) => mesh && this.group.add(mesh);
      add(b.build('terrain', m.toon, { outline: m.outlineThick, receiveShadow: true, name: 'Terrain' }));
      add(b.build('details', m.toon, { receiveShadow: true, name: 'GroundDetails' }));
      add(b.build('rocks', m.toon, { outline: m.outline, receiveShadow: true, castShadow: true, name: 'Rocks' }));
      add(b.build('trees', m.toon, { outline: m.outline, receiveShadow: true, castShadow: true, name: 'Trees' }));
    }

    /** Wobbly rim radius — the island is not a perfect circle. */
    radiusAt(a) {
      return this.radius * (1 + 0.045 * Math.sin(3 * a + 0.6) + 0.03 * Math.sin(5 * a + 2.2) + 0.018 * Math.sin(8 * a + 4.1));
    }

    reserve(x, z, r) {
      this.footprints.push({ x, z, r });
    }

    /** True if a circle (x,z,r) is on the grass and clear of every reserved footprint. */
    isFree(x, z, r, rimFrac) {
      const d = Math.hypot(x, z);
      if (d + r > this.radiusAt(Math.atan2(z, x)) * (rimFrac || 0.92)) return false;
      for (const f of this.footprints) {
        const dx = x - f.x, dz = z - f.z, rr = r + f.r;
        if (dx * dx + dz * dz < rr * rr) return false;
      }
      return true;
    }

    /* ----------------------------------------------------------- terrain */
    _buildTerrain(b) {
      const rng = this.rng;
      const rad = (a) => this.radiusAt(a);

      // 1. Grass top with soft meadow patches.
      b.add('terrain', polarDisc(rad, 72, 7, 0), IDENTITY, meadowColor);

      // 2. Grass lip that overhangs the soil, with cartoon "drips".
      const SS = 144;
      const top = [], mid = [], bot = [];
      for (let s = 0; s < SS; s++) {
        const a = (s / SS) * TAU;
        const r = rad(a);
        const drip = Math.pow(Math.max(0, Math.sin(a * 13 + 2 * Math.sin(a * 3))), 4);
        top.push([Math.cos(a) * r, 0, Math.sin(a) * r]);
        mid.push([Math.cos(a) * r * 1.02, -0.08, Math.sin(a) * r * 1.02]);
        bot.push([Math.cos(a) * r * 1.025, -0.28 - 0.3 * drip, Math.sin(a) * r * 1.025]);
      }
      b.add('terrain', loft([top, mid, bot]), IDENTITY, (p, n, out) => out.copy(GRASS).lerp(GRASS_DARK, clamp(-p.y / 0.45, 0, 1)));

      // 3. Faceted rock underside — rings get smaller and noisier towards the tip.
      const PROFILE = [
        [-0.1, 0.985, 0.0], [-0.7, 0.965, 0.025], [-1.4, 0.9, 0.045], [-2.25, 0.77, 0.06],
        [-3.2, 0.6, 0.075], [-4.15, 0.43, 0.085], [-5.1, 0.27, 0.09], [-5.95, 0.13, 0.08],
      ];
      const SB = 32;
      const rows = PROFILE.map(([y, sc, nz], k) => {
        const row = [];
        for (let s = 0; s < SB; s++) {
          const a = (s / SB) * TAU + k * 0.09;
          const r = rad(a) * sc * (1 + nz * hash1(k * 31 + s * 7));
          row.push([Math.cos(a) * r, y + (k > 0 ? hash1(k * 13 + s * 3) * 0.12 : 0), Math.sin(a) * r]);
        }
        return row;
      });
      b.add('terrain', loft(rows, [0.3, -6.9, -0.2]), IDENTITY, strataColor, { flat: true, faceColor: true });

      // 4. Hanging rock spikes under the island.
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + 0.4 + rng.range(-0.2, 0.2);
        const d = this.radius * rng.range(0.36, 0.5);
        const h = rng.range(1.6, 2.6);
        const r = rng.range(0.55, 0.95);
        b.put('terrain', TI.Geo.cone(5), {
          x: Math.cos(a) * d, y: -2.0 - h / 2 + 0.2, z: Math.sin(a) * d,
          rx: Math.PI, ry: rng() * TAU, sx: r, sy: h, sz: r * rng.range(0.8, 1.1),
        }, strataColor, { flat: true, faceColor: true });
      }

      // 5. Dangling ivy under the grass lip (chains of small leaf blobs).
      const ivy = [C(0x4c9a40), C(0x5fae4b), C(0x3f8a3a)];
      for (let i = 0; i < 14; i++) {
        const a = rng() * TAU;
        const r = rad(a) * 1.0;
        const len = 2 + Math.floor(rng() * 4);
        for (let k = 0; k < len; k++) {
          b.put('details', TI.Geo.ico(0), {
            x: Math.cos(a) * r, y: -0.3 - k * 0.17, z: Math.sin(a) * r,
            s: 0.1 - k * 0.012, ry: rng() * TAU,
          }, ivy[(i + k) % 3], { flat: true });
        }
      }
    }

    /* ------------------------------------------------------------- paths */
    _buildPaths(b) {
      const rng = this.rng;
      const curves = [
        [V(-3.0, 0, 2.9), V(-2.4, 0, 1.4), V(-1.5, 0, 1.3)],   // gate → tower
        [V(1.75, 0, -1.6), V(2.6, 0, -1.7), V(3.4, 0, -2.7)],  // tower → pagoda
        [V(1.55, 0, 1.05), V(1.7, 0, 1.35), V(2.0, 0, 1.75)],   // tower → pond
      ];
      const stoneA = C(P.stone), stoneB = C(P.stoneDark);
      for (const [p0, c, p1] of curves) {
        const curve = new THREE.QuadraticBezierCurve3(p0, c, p1);
        const n = Math.max(2, Math.round(curve.getLength() / 0.48));
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          const p = curve.getPointAt(t);
          const tan = curve.getTangentAt(t);
          const side = (i % 2 ? 1 : -1) * 0.09;
          const x = p.x - tan.z * side, z = p.z + tan.x * side;
          const r = rng.range(0.2, 0.27);
          b.put('details', TI.Geo.cyl(7), { x, y: 0.03, z, sx: r, sy: 0.07, sz: r * rng.range(0.8, 1), ry: rng() * TAU },
            stoneA.clone().lerp(stoneB, rng() * 0.5));
          this.reserve(x, z, 0.28);
        }
      }
    }

    /* -------------------------------------------------------------- pond */
    _pondRadius(phi) {
      const r = this.anchors.pond.r;
      return r * (1 + 0.07 * Math.sin(3 * phi + 1) + 0.05 * Math.sin(5 * phi + 2));
    }

    _pondShape(scale) {
      const pts = [];
      for (let i = 0; i < 48; i++) {
        const phi = (i / 48) * TAU;
        const r = this._pondRadius(phi) * scale;
        // shape-y is negated so that after rotateX(-90°) world z = sin(phi)·r
        pts.push(new THREE.Vector2(Math.cos(phi) * r, -Math.sin(phi) * r));
      }
      const geo = new THREE.ShapeGeometry(new THREE.Shape(pts));
      geo.rotateX(-Math.PI / 2);
      return geo;
    }

    _buildPond(b) {
      const pond = this.anchors.pond;
      const rng = this.rng;
      // sandy bank
      b.put('details', this._pondShape(1.13), { x: pond.x, y: 0.012, z: pond.z }, P.sand);

      // water surface (custom cartoon water shader)
      const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 },
        uRadius: { value: pond.r * 1.1 },
        uDeep: { value: C(0x2f86b8) },
        uShallow: { value: C(0x7fdcec) },
        uLight: { value: C(0xffffff) },
        uGlow: { value: C(0x000000) },
      }]);
      const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: WATER_VS, fragmentShader: POND_FS, fog: true });
      const water = new THREE.Mesh(this._pondShape(1.0), mat);
      water.name = 'Pond';
      water.position.set(pond.x, 0.035, pond.z);
      water.receiveShadow = false;
      this.group.add(water);
      this.waterUniforms.push(mat.uniforms);

      // rim stones (leave a gap where the stream flows out)
      const exit = Math.atan2(pond.z, pond.x);
      for (let i = 0; i < 20; i++) {
        const phi = (i / 20) * TAU + rng.range(-0.08, 0.08);
        let dA = Math.abs(phi - exit) % TAU;
        if (dA > Math.PI) dA = TAU - dA;
        if (dA < 0.4) continue;
        const r = this._pondRadius(phi) * 1.04;
        const s = rng.range(0.16, 0.28);
        b.put('rocks', TI.Geo.dodeca(), {
          x: pond.x + Math.cos(phi) * r, y: 0.05, z: pond.z + Math.sin(phi) * r,
          sx: s * 1.2, sy: s * 0.7, sz: s, ry: rng() * TAU,
        }, C(P.stoneDark).lerp(C(P.stone), rng()), { flat: true });
      }
    }

    /* --------------------------------------------- stream + waterfall */
    _buildWaterfall() {
      const pond = this.anchors.pond;
      const alpha = Math.atan2(pond.z, pond.x);
      const dir = V(Math.cos(alpha), 0, Math.sin(alpha));
      const perp = V(-Math.sin(alpha), 0, Math.cos(alpha));
      const rim = this.radiusAt(alpha);
      const d0 = Math.hypot(pond.x, pond.z) + pond.r * 0.8;

      // centre-line samples: [distance from island centre, height, width]
      const path = [];
      const groundSteps = 6;
      for (let i = 0; i <= groundSteps; i++) path.push([d0 + ((rim - 0.15 - d0) * i) / groundSteps, 0.05, 0.5]);
      path.push([rim + 0.1, 0.03, 0.56], [rim + 0.3, -0.14, 0.62], [rim + 0.4, -0.5, 0.66]);
      for (let k = 1; k <= 10; k++) path.push([rim + 0.4 + k * 0.05, -0.5 - k * 0.62, 0.66 + k * 0.045]);
      for (let i = 0; i < path.length; i += 2) this.reserve(dir.x * path[i][0], dir.z * path[i][0], 0.4);

      const lens = [0];
      let total = 0;
      for (let i = 1; i < path.length; i++) {
        total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
        lens.push(total);
      }
      const pos = [], uv = [], idx = [];
      path.forEach(([d, y, w], i) => {
        const meander = i <= groundSteps ? Math.sin(i * 1.3) * 0.08 : 0;
        for (let side = -1; side <= 1; side += 2) {
          const off = (side * w) / 2 + meander;
          pos.push(dir.x * d + perp.x * off, y, dir.z * d + perp.z * off);
          uv.push(side < 0 ? 0 : 1, lens[i] / total);
        }
      });
      for (let i = 0; i < path.length - 1; i++) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeBoundingSphere();

      const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 },
        uLen: { value: total },
        uFall: { value: lens[groundSteps + 1] / total },
        uColorA: { value: C(0x5cc8e6) },
        uColorB: { value: C(0xeafcff) },
        uLight: { value: C(0xffffff) },
        uGlow: { value: C(0x000000) },
      }]);
      const mat = new THREE.ShaderMaterial({
        uniforms, vertexShader: FALL_VS, fragmentShader: FALL_FS,
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      });
      const fall = new THREE.Mesh(geo, mat);
      fall.name = 'Waterfall';
      fall.renderOrder = 2;
      this.group.add(fall);
      this.waterUniforms.push(mat.uniforms);

      // Spray / mist where the falling water dissolves.
      const n = 16;
      const mp = new Float32Array(n * 3), ph = new Float32Array(n), dr = new Float32Array(n * 3);
      const rng = this.rng;
      for (let i = 0; i < n; i++) {
        const off = rng.range(-0.55, 0.55);
        const d = rim + 0.7 + rng.range(-0.2, 0.3);
        mp[i * 3] = dir.x * d + perp.x * off;
        mp[i * 3 + 1] = rng.range(-5.2, -3.6);
        mp[i * 3 + 2] = dir.z * d + perp.z * off;
        ph[i] = i / n;
        const out = rng.range(0.3, 0.9), sideways = rng.range(-0.5, 0.5);
        dr[i * 3] = dir.x * out + perp.x * sideways;
        dr[i * 3 + 1] = rng.range(-0.3, 0.2);
        dr[i * 3 + 2] = dir.z * out + perp.z * sideways;
      }
      const mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
      mg.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      mg.setAttribute('aDrift', new THREE.BufferAttribute(dr, 3));
      this.mistUniforms = { uTime: TI.Shared.time, uScale: TI.Shared.pointScale, uLight: { value: C(0xffffff) } };
      const mist = new THREE.Points(mg, new THREE.ShaderMaterial({
        uniforms: this.mistUniforms, vertexShader: MIST_VS, fragmentShader: MIST_FS,
        transparent: true, depthWrite: false,
      }));
      mist.name = 'WaterfallMist';
      mist.frustumCulled = false;
      mist.renderOrder = 3;
      this.group.add(mist);
    }

    /* ------------------------------------------------------------- rocks */
    _buildRocks(b) {
      const rng = this.rng;
      let placed = 0;
      for (let tries = 0; tries < 200 && placed < 9; tries++) {
        const a = rng() * TAU;
        const d = this.radiusAt(a) * rng.range(0.8, 0.9);
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        const s = rng.range(0.25, 0.5);
        if (!this.isFree(x, z, s, 0.97)) continue;
        b.put('rocks', TI.Geo.dodeca(), { x, y: s * 0.35, z, sx: s * 1.3, sy: s, sz: s * 1.1, ry: rng() * TAU, rx: rng.range(-0.2, 0.2) },
          C(P.stoneDark).lerp(C(0x7d7488), rng()), { flat: true });
        if (rng() < 0.6) {
          const s2 = s * 0.5;
          b.put('rocks', TI.Geo.dodeca(), { x: x + s * 0.9, y: s2 * 0.3, z: z + s * 0.4, s: s2, ry: rng() * TAU }, C(P.stoneDark), { flat: true });
        }
        this.reserve(x, z, s + 0.1);
        placed++;
      }
    }

    /* ------------------------------------------------------- vegetation */
    _buildVegetation(b) {
      const rng = this.rng;
      // Hand-picked hero trees first (composition), then a seeded scatter.
      const plan = [
        ['maple', -1.9, 5.5, 1.25], ['maple', 5.9, 1.1, 1.1], ['ginkgo', -6.0, 1.0, 1.1],
        ['maple', 1.4, -5.9, 1.15], ['pine', 6.3, 4.0, 1.0], ['maple', -6.4, -1.1, 1.0],
        ['ginkgo', 2.2, -3.6, 0.9], ['pine', -1.6, -5.5, 1.05], ['maple', 0.9, 6.4, 0.95],
        ['maple', -5.0, 5.4, 0.85],
      ];
      const trees = [];
      const tryPlace = (type, x, z, s) => {
        const r = 0.75 * s;
        if (!this.isFree(x, z, r, 0.93)) return false;
        this.reserve(x, z, r);
        trees.push([type, x, z, s]);
        return true;
      };
      for (const t of plan) tryPlace(t[0], t[1], t[2], t[3]);
      const types = ['maple', 'maple', 'maple', 'ginkgo', 'pine'];
      for (let tries = 0; tries < 400 && trees.length < 17; tries++) {
        const a = rng() * TAU;
        const d = this.radiusAt(a) * Math.sqrt(0.3 + 0.7 * rng()) * 0.86;
        tryPlace(rng.pick(types), Math.cos(a) * d, Math.sin(a) * d, rng.range(0.75, 1.05));
      }
      this.trees = trees;
      for (const [type, x, z, s] of trees) {
        if (type === 'maple') this._maple(b, x, z, s);
        else if (type === 'ginkgo') this._ginkgo(b, x, z, s);
        else this._pine(b, x, z, s);
      }

      // bushes (azalea greens + a few red ones)
      const bushCols = [C(0x3f8f45), C(0x4f9f48), C(0xb8322a), C(0x2f7d4a)];
      let bushes = 0;
      for (let tries = 0; tries < 300 && bushes < 12; tries++) {
        const a = rng() * TAU;
        const d = this.radiusAt(a) * rng.range(0.35, 0.88);
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (!this.isFree(x, z, 0.35)) continue;
        const col = rng.pick(bushCols);
        for (let k = 0; k < 3; k++) {
          const r = rng.range(0.2, 0.32);
          b.put('trees', TI.Geo.sphere(10, 8), { x: x + rng.range(-0.22, 0.22), y: r * 0.7, z: z + rng.range(-0.22, 0.22), sx: r, sy: r * 0.8, sz: r }, col);
        }
        this.reserve(x, z, 0.35);
        bushes++;
      }

      // grass tufts + tiny flowers (no outline: they read as texture)
      const tuftCols = [GRASS_DARK, C(0x5fae4b), GRASS_LIGHT];
      const flowerCols = [C(0xffffff), C(0xffd1e0), C(0xffe066), C(0xf7a8c4)];
      for (let tries = 0, n = 0; tries < 500 && n < 60; tries++) {
        const a = rng() * TAU;
        const d = this.radiusAt(a) * Math.sqrt(rng()) * 0.9;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (!this.isFree(x, z, 0.08)) continue;
        if (rng() < 0.7) {
          for (let k = 0; k < 3; k++) {
            const h = rng.range(0.18, 0.34);
            b.put('details', TI.Geo.cone(4), {
              x: x + (k - 1) * 0.06, y: h / 2, z: z + rng.range(-0.04, 0.04),
              sx: 0.045, sy: h, sz: 0.045, rz: (k - 1) * 0.35, ry: rng() * TAU,
            }, tuftCols[k]);
          }
        } else {
          b.put('details', TI.Geo.ico(0), { x, y: 0.08, z, s: 0.06 }, rng.pick(flowerCols), { flat: true });
          b.put('details', TI.Geo.ico(0), { x: x + 0.12, y: 0.07, z: z + 0.05, s: 0.05 }, rng.pick(flowerCols), { flat: true });
        }
        n++;
      }
    }

    _fallenLeaves(b, x, z, s, palette) {
      // a carpet of fallen leaves around the trunk
      const rng = this.rng;
      for (let i = 0; i < 12; i++) {
        const a = rng() * TAU;
        const d = rng.range(0.25, 0.95) * s;
        const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
        if (Math.hypot(px, pz) > this.radiusAt(Math.atan2(pz, px)) * 0.95) continue;
        b.put('details', TI.Geo.cyl(5), { x: px, y: 0.012, z: pz, sx: 0.09, sy: 0.012, sz: 0.06, ry: rng() * TAU }, rng.pick(palette));
      }
    }

    _maple(b, x, z, s) {
      const rng = this.rng;
      const h = 1.15 * s;
      const top = V(x + rng.range(-0.12, 0.12) * s, h, z + rng.range(-0.12, 0.12) * s);
      b.rod('trees', V(x, 0, z), top, 0.12 * s, P.bark, 0.6);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + rng() * 0.8;
        b.rod('trees', V(x, h * 0.6, z), V(top.x + Math.cos(a) * 0.45 * s, h + 0.25 * s, top.z + Math.sin(a) * 0.45 * s), 0.05 * s, P.bark, 0.6, 5);
      }
      const ca = rng.pick(P.maple), cb = rng.pick(P.maple);
      const cy = h + 0.38 * s;
      b.put('trees', TI.Geo.sphere(14, 10), { x: top.x, y: cy + 0.2 * s, z: top.z, sx: 0.8 * s, sy: 0.72 * s, sz: 0.8 * s }, ca);
      const n = 5 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rng.range(-0.3, 0.3);
        const d = rng.range(0.45, 0.65) * s;
        const r = rng.range(0.4, 0.58) * s;
        b.put('trees', TI.Geo.sphere(12, 9), {
          x: top.x + Math.cos(a) * d, y: cy + rng.range(-0.18, 0.3) * s, z: top.z + Math.sin(a) * d,
          sx: r, sy: r * 0.88, sz: r,
        }, i % 2 ? ca : cb);
      }
      this._fallenLeaves(b, x, z, s, P.maple);
    }

    _ginkgo(b, x, z, s) {
      const rng = this.rng;
      const h = 1.0 * s;
      b.rod('trees', V(x, 0, z), V(x, h * 1.6, z), 0.12 * s, P.bark, 0.5);
      const tiers = [[h + 0.3 * s, 0.78], [h + 0.95 * s, 0.6], [h + 1.45 * s, 0.4]];
      tiers.forEach(([y, r], i) => {
        b.put('trees', TI.Geo.sphere(14, 10), {
          x: x + rng.range(-0.08, 0.08) * s, y, z: z + rng.range(-0.08, 0.08) * s,
          sx: r * s, sy: r * s * 0.85, sz: r * s,
        }, P.ginkgo[i % P.ginkgo.length]);
      });
      b.put('trees', TI.Geo.sphere(10, 8), { x: x + 0.45 * s, y: h + 0.55 * s, z: z + 0.1 * s, s: 0.36 * s }, P.ginkgo[1]);
      b.put('trees', TI.Geo.sphere(10, 8), { x: x - 0.4 * s, y: h + 0.5 * s, z: z - 0.2 * s, s: 0.33 * s }, P.ginkgo[2]);
      this._fallenLeaves(b, x, z, s, P.ginkgo);
    }

    _pine(b, x, z, s) {
      // Japanese garden pine (niwaki): bent trunk with cloud-pruned foliage pads.
      const rng = this.rng;
      const lean = rng() * TAU;
      const p1 = V(x + Math.cos(lean) * 0.25 * s, 0.85 * s, z + Math.sin(lean) * 0.25 * s);
      const p2 = V(x + Math.cos(lean) * 0.08 * s, 1.6 * s, z + Math.sin(lean) * 0.08 * s);
      b.rod('trees', V(x, 0, z), p1, 0.12 * s, P.woodDark, 0.8);
      b.rod('trees', p1, p2, 0.095 * s, P.woodDark, 0.7);
      const pine = P.pine;
      b.put('trees', TI.Geo.sphere(14, 9), { x: p2.x, y: p2.y + 0.1 * s, z: p2.z, sx: 0.55 * s, sy: 0.3 * s, sz: 0.55 * s }, pine[0]);
      for (let i = 0; i < 3; i++) {
        const a = lean + Math.PI * 0.6 + i * 2.1 + rng.range(-0.3, 0.3);
        const y = (0.75 + i * 0.28) * s;
        const tip = V(x + Math.cos(a) * 0.65 * s, y + 0.1 * s, z + Math.sin(a) * 0.65 * s);
        b.rod('trees', V(x + Math.cos(lean) * 0.15 * s, y - 0.05 * s, z + Math.sin(lean) * 0.15 * s), tip, 0.045 * s, P.woodDark, 0.6, 5);
        b.put('trees', TI.Geo.sphere(12, 8), { x: tip.x, y: tip.y + 0.06 * s, z: tip.z, sx: 0.42 * s, sy: 0.22 * s, sz: 0.42 * s }, pine[(i + 1) % pine.length]);
      }
    }

    /* ------------------------------------------------------------ update */
    /**
     * Gentle float: two incommensurate sines for the bob + a slow tilt.
     * @param {object} st  DayNightCycle state (for water lighting)
     */
    update(dt, time, st) {
      const g = this.group;
      g.position.y = 0.3 * Math.sin(time * 0.85) + 0.07 * Math.sin(time * 2.1 + 1.3);
      g.rotation.x = 0.012 * Math.sin(time * 0.55 + 1.0);
      g.rotation.z = 0.014 * Math.sin(time * 0.7);

      const glowK = st.lightLevel * 0.55;
      for (const u of this.waterUniforms) {
        u.uTime.value = time;
        u.uLight.value.copy(st.lightTint);
        u.uGlow.value.setRGB(1.0 * glowK, 0.62 * glowK, 0.3 * glowK);
      }
      this.mistUniforms.uLight.value.copy(st.lightTint);
    }

    /**
     * World-space plane of the (bobbing, tilting) grass top: y = a·x + b·z + c.
     * Derived analytically from the island's Euler tilt so the leaf system
     * can test thousands of leaves against it without matrix maths.
     */
    groundPlane(out) {
      const g = this.group;
      const rx = g.rotation.x, rz = g.rotation.z;
      // local up axis rotated by Rx·Rz  →  (-sin rz, cos rx·cos rz, sin rx·cos rz)
      const nx = -Math.sin(rz), ny = Math.cos(rx) * Math.cos(rz), nz = Math.sin(rx) * Math.cos(rz);
      out.a = -nx / ny;
      out.b = -nz / ny;
      out.c = g.position.y - out.a * g.position.x - out.b * g.position.z;
      return out;
    }
  }

  /* ========================================================= FloatingIslets */
  class FloatingIslets {
    constructor(rng) {
      this.group = new THREE.Group();
      this.group.name = 'Islets';
      this.items = [];
      const mat = TI.Mat.toonVC();
      const outline = TI.Mat.outline(P.outline, 0.045);
      const defs = [
        { a: 0.95, r: 12.6, y: 1.6, s: 1.25, deco: 'maple' },
        { a: 2.45, r: 13.2, y: -1.4, s: 1.0, deco: 'pine' },
        { a: 3.75, r: 12.4, y: 2.6, s: 0.9, deco: 'torii' },
        { a: 5.2, r: 13.0, y: -0.6, s: 1.1, deco: 'rocks' },
      ];
      for (const d of defs) {
        const b = new TI.MeshBuilder();
        const rad = (a) => d.s * (1 + 0.12 * Math.sin(2 * a + d.a) + 0.08 * Math.sin(3 * a));
        b.add('i', polarDisc(rad, 24, 2, 0), IDENTITY, meadowColor);
        const lip = [], lip2 = [];
        for (let s = 0; s < 24; s++) {
          const a = (s / 24) * TAU;
          lip.push([Math.cos(a) * rad(a), 0, Math.sin(a) * rad(a)]);
          lip2.push([Math.cos(a) * rad(a) * 1.04, -0.18, Math.sin(a) * rad(a) * 1.04]);
        }
        b.add('i', loft([lip, lip2]), IDENTITY, GRASS_DARK);
        const prof = [[-0.12, 0.97], [-0.5, 0.78], [-1.0, 0.52], [-1.5, 0.26]];
        const rows = prof.map(([y, sc], k) => {
          const row = [];
          for (let s = 0; s < 12; s++) {
            const a = (s / 12) * TAU + k * 0.2;
            const r = rad(a) * sc * (1 + 0.08 * hash1(k * 17 + s * 5 + d.a));
            row.push([Math.cos(a) * r, y * d.s + hash1(s * 9 + k) * 0.06, Math.sin(a) * r]);
          }
          return row;
        });
        b.add('i', loft(rows, [0.05, -2.0 * d.s, 0]), IDENTITY, strataColor, { flat: true, faceColor: true });
        this._decorate(b, d, rng);
        const mesh = b.build('i', mat, { outline, castShadow: false, receiveShadow: true, name: 'Islet' });
        const holder = new THREE.Group();
        holder.add(mesh);
        holder.position.set(Math.cos(d.a) * d.r, d.y, Math.sin(d.a) * d.r);
        holder.rotation.y = rng() * TAU;
        this.group.add(holder);
        this.items.push({ holder, baseY: d.y, phase: rng() * TAU, spin: rng.range(-0.05, 0.05) });
      }
    }

    _decorate(b, d, rng) {
      const s = d.s;
      if (d.deco === 'maple') {
        b.rod('i', V(0, 0, 0), V(0.05, 0.8 * s, 0), 0.08 * s, P.bark, 0.6);
        const c1 = P.maple[0], c2 = P.maple[3];
        b.put('i', TI.Geo.sphere(12, 9), { y: 1.0 * s, s: 0.5 * s }, c1);
        b.put('i', TI.Geo.sphere(10, 8), { x: 0.35 * s, y: 0.9 * s, z: 0.1, s: 0.34 * s }, c2);
        b.put('i', TI.Geo.sphere(10, 8), { x: -0.3 * s, y: 0.92 * s, z: -0.15, s: 0.32 * s }, c2);
      } else if (d.deco === 'pine') {
        b.rod('i', V(0, 0, 0), V(0.2 * s, 0.7 * s, 0), 0.08 * s, P.woodDark, 0.7);
        b.put('i', TI.Geo.sphere(12, 8), { x: 0.2 * s, y: 0.8 * s, sx: 0.45 * s, sy: 0.22 * s, sz: 0.45 * s }, P.pine[0]);
        b.put('i', TI.Geo.sphere(12, 8), { x: -0.25 * s, y: 0.5 * s, sx: 0.32 * s, sy: 0.17 * s, sz: 0.32 * s }, P.pine[1]);
      } else if (d.deco === 'torii') {
        const red = P.vermilion;
        b.put('i', TI.Geo.cyl(8), { x: -0.32, y: 0.4, sx: 0.05, sy: 0.8, sz: 0.05 }, red);
        b.put('i', TI.Geo.cyl(8), { x: 0.32, y: 0.4, sx: 0.05, sy: 0.8, sz: 0.05 }, red);
        b.put('i', TI.Geo.box(), { y: 0.62, sx: 0.8, sy: 0.06, sz: 0.07 }, red);
        b.put('i', TI.Geo.box(), { y: 0.82, sx: 0.98, sy: 0.07, sz: 0.1, }, P.ink);
      } else {
        for (let i = 0; i < 3; i++) {
          const r = rng.range(0.18, 0.32) * s;
          b.put('i', TI.Geo.dodeca(), { x: rng.range(-0.4, 0.4) * s, y: r * 0.5, z: rng.range(-0.4, 0.4) * s, s: r, ry: rng() * TAU }, C(P.stoneDark), { flat: true });
        }
        b.put('i', TI.Geo.sphere(10, 8), { x: 0.3 * s, y: 0.18 * s, z: -0.3 * s, sx: 0.3 * s, sy: 0.22 * s, sz: 0.3 * s }, 0xc1121f);
      }
    }

    update(dt, time) {
      for (const it of this.items) {
        it.holder.position.y = it.baseY + Math.sin(time * 0.9 + it.phase) * 0.35;
        it.holder.rotation.y += it.spin * dt;
      }
    }
  }

  TI.Island = Island;
  TI.FloatingIslets = FloatingIslets;
  TI.IslandGeo = { polarDisc, loft, strataColor, meadowColor };
})(window);
