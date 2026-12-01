/* ==========================================================================
 * Island.js — the floating island itself:
 *   - analytic heightfield (rolling hills, park mound, carved Thames channel)
 *   - grassy top with per-vertex seasonal colours (grass / leaf litter / snow)
 *   - grass lip + soil band + low-poly rocky underside with hanging roots
 *   - the Thames: flowing cartoon water shader, waterfall off the east rim,
 *     a little cascade at its west source
 *   - roads, Big Ben plaza and small rocks orbiting the island
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util, L = LND.LAYOUT;

  /* ---------------------------------------------------------------- shaders */
  const NOISE_GLSL = `
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vnoise(vec2 p){
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash(i), b = hash(i + vec2(1.0, 0.0));
      float c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }`;

  const WATER_VS = `
    uniform float uTime;
    uniform float uWave;
    varying vec2 vUv;
    #include <fog_pars_vertex>
    void main() {
      vUv = uv;
      vec3 p = position;
      // two crossing sine swells = gentle ripples (flattened when frozen)
      p.y += (sin(p.x * 1.7 + uTime * 1.6) * 0.035 + sin(p.z * 2.3 - uTime * 1.2 + p.x * 0.6) * 0.025) * uWave;
      vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`;

  const WATER_FS = `
    uniform float uTime;
    uniform float uPhase;      // integrated flow distance (slows when the river freezes)
    uniform vec3 uDeep, uShallow, uFoam, uSky, uLight, uGlint, uIceCol;
    uniform float uIce;
    varying vec2 vUv;
    #include <fog_pars_fragment>
    ${NOISE_GLSL}
    void main() {
      float across = vUv.y;
      float centre = 1.0 - abs(across * 2.0 - 1.0);        // 0 at the banks, 1 mid-stream
      vec3 col = mix(uShallow, uDeep, smoothstep(0.15, 0.85, centre));
      col = mix(col, uSky, 0.15);                           // cheap sky reflection tint
      // cartoon current: noise advected downstream then hard-thresholded into streaks
      vec2 q = vec2(vUv.x * 0.8 - uPhase * 0.9, across * 7.0);
      float n = vnoise(q) * 0.65 + vnoise(q * 2.7 + 3.1) * 0.35;
      float streak = smoothstep(0.66, 0.7, n);
      // wobbling foam line along both banks
      float foam = step(centre, 0.16 + 0.06 * sin(vUv.x * 2.6 + uTime * 1.8));
      col = mix(col, uFoam, max(streak * 0.5, foam * 0.85) * (1.0 - uIce * 0.7));
      // winter: pale ice sheet with white crack lines, frozen first near the banks
      float crack = 1.0 - smoothstep(0.0, 0.04, abs(vnoise(vec2(vUv.x * 1.3, across * 4.0)) - 0.5));
      vec3 ice = mix(uIceCol, vec3(1.0), crack * 0.65);
      col = mix(col, ice, clamp(uIce * (1.25 - centre * 0.45), 0.0, 1.0));
      col *= uLight;
      // glints: white sun sparkles by day, warm lamp reflections at night
      float g = vnoise(vec2(vUv.x * 5.0 - uTime * 0.6, across * 12.0 + uTime * 0.3));
      col += step(0.9, g) * uGlint * (1.0 - uIce * 0.6);
      gl_FragColor = vec4(col, 1.0);
      #include <fog_fragment>
    }`;

  const FALL_VS = `
    varying vec2 vUv;
    #include <fog_pars_vertex>
    void main() {
      vUv = uv;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`;

  const FALL_FS = `
    uniform float uPhase;
    uniform vec3 uColor, uFoam, uLight;
    uniform float uIce, uFade;
    varying vec2 vUv;
    #include <fog_pars_fragment>
    ${NOISE_GLSL}
    void main() {
      float u = vUv.x, v = vUv.y;                         // v: 0 at the lip -> 1 at the bottom
      float n = vnoise(vec2(u * 10.0, v * 4.0 - uPhase * 2.6)) * 0.6
              + vnoise(vec2(u * 23.0 + 4.0, v * 7.0 - uPhase * 3.6)) * 0.4;
      float streak = smoothstep(0.55, 0.6, n);
      float lip = 1.0 - smoothstep(0.0, 0.1, v);
      vec3 col = mix(uColor, uFoam, max(streak * 0.75, lip * 0.9));
      col = mix(col, vec3(0.9, 0.96, 1.0), uIce * 0.6);
      col *= uLight;
      float edge = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.88, 1.0, u));
      float a = edge * (1.0 - smoothstep(uFade, 1.0, v)) * (0.8 + streak * 0.2);
      gl_FragColor = vec4(col, a);
      #include <fog_fragment>
    }`;

  /* ----------------------------------------------------------- palette */
  const C = {
    sand: new THREE.Color(0xd9cba5),
    bed: new THREE.Color(0x6f6a52),
    leaf: new THREE.Color(0xc9792f),
    snow: new THREE.Color(0xf4f8fc),
    soilA: new THREE.Color(0x9c6b47),
    soilB: new THREE.Color(0x85573a),
  };
  /** Quantise 0..1 to 8 bits (used to detect visible colour changes). */
  const q8 = (v) => Math.round(U.clamp(v, 0, 1) * 255);
  const STRATA = [0x8f6446, 0x7d6a5c, 0x8a7566, 0x6e5d52, 0x7a6f68, 0x5f5150, 0x6a5f63, 0x544a52].map((h) => new THREE.Color(h));

  class Island {
    constructor() {
      this.R = L.R;
      this.group = new THREE.Group();
      this.group.name = 'FloatingIsland';
      this.time = 0;
      this.flowPhase = 0;
      this.bob = 0;
      this._key = -1;
      this._tmp = new THREE.Color();
      this.segs = 140;
      this.rings = 36;
      this._buildTop();
      this._buildCliff();
      this._buildUnderside();
      this._buildRiver();
      this._buildWaterfalls();
      this._buildSourceRocks();
      this._buildRoads();
      this.floaters = this._buildFloatingRocks(); // added to the scene (not the island) by the App
    }

    /* --------------------------------------------------- terrain function */
    riverDist(x, z) {
      const sl = LND.riverSlope(x);
      return Math.abs(z - LND.riverZ(x)) / Math.sqrt(1 + sl * sl);
    }
    /** 0..1 how much the river channel replaces the ground at (x,z). */
    riverCarve(x, z) {
      const rv = L.river;
      const across = 1 - U.smoothstep(rv.halfW - 0.5, rv.halfW + 0.55, this.riverDist(x, z));
      if (across <= 0) return 0;
      return across * U.smoothstep(rv.xStart - 0.2, rv.xStart + 1.2, x);
    }
    /** Island-local ground height (without the bobbing offset). */
    getHeight(x, z) {
      const R = this.R, r = Math.sqrt(x * x + z * z);
      // rolling hills only on the outer ring: the city centre stays flat for roads
      let hill = U.smoothstep(10.5, 13.5, r) * (U.fbm2(x * 0.16 + 3.1, z * 0.16 + 7.4) - 0.42) * 1.3;
      if (z > 8) hill *= U.smoothstep(1.2, 2.4, Math.abs(x - L.bridge.x)); // flat Tower Bridge approach
      // grassy mound in the park inside the bus loop
      const mx = (x - L.loop.cx) / 4.2, mz = (z - L.loop.cz) / 2.2;
      const mound = 0.55 * (1 - U.smoothstep(0, 1, Math.sqrt(mx * mx + mz * mz)));
      let h = hill + mound;
      h -= U.smoothstep(R - 1.1, R, r) * 0.4; // rounded cartoon cliff lip
      const c = this.riverCarve(x, z);
      return h * (1 - c) - c * L.river.depth;
    }
    /** True where floating things should sit on the water surface. */
    isWater(x, z) {
      return this.riverCarve(x, z) > 0.6;
    }

    /* ------------------------------------------------------------ top */
    _buildTop() {
      const R = this.R, rings = this.rings, segs = this.segs;
      const n = 1 + rings * segs;
      const pos = new Float32Array(n * 3);
      this._vVar = new Float32Array(n);
      this._vBank = new Float32Array(n);
      this._vBed = new Float32Array(n);
      this._vLeaf = new Float32Array(n);
      this._vSnow = new Float32Array(n);
      let k = 0;
      const put = (x, z) => {
        pos[k * 3] = x;
        pos[k * 3 + 1] = this.getHeight(x, z);
        pos[k * 3 + 2] = z;
        // static per-vertex masks, mixed with the season colours later
        this._vVar[k] = 0.86 + U.fbm2(x * 0.35, z * 0.35) * 0.26;
        const carve = this.riverCarve(x, z);
        this._vBed[k] = U.smoothstep(0.55, 0.9, carve);
        const d = this.riverDist(x, z);
        this._vBank[k] = x > L.river.xStart - 0.3 ? (1 - U.smoothstep(L.river.halfW + 0.45, L.river.halfW + 0.95, d)) * (1 - this._vBed[k]) : 0;
        this._vLeaf[k] = U.smoothstep(0.5, 0.68, U.noise2(x * 0.6 + 11.0, z * 0.6 - 4.0));
        this._vSnow[k] = 0.82 + 0.18 * U.noise2(x * 1.3 + 3.0, z * 1.3);
        k++;
      };
      put(0, 0);
      for (let i = 1; i <= rings; i++) {
        const r = R * Math.pow(i / rings, 0.85); // denser near the rim
        for (let j = 0; j < segs; j++) {
          const a = (j / segs) * Math.PI * 2;
          put(Math.cos(a) * r, Math.sin(a) * r);
        }
      }
      const idx = [];
      for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
      for (let i = 1; i < rings; i++) {
        const a0 = 1 + (i - 1) * segs, a1 = 1 + i * segs;
        for (let j = 0; j < segs; j++) {
          const j1 = (j + 1) % segs;
          idx.push(a0 + j, a0 + j1, a1 + j, a0 + j1, a1 + j1, a1 + j);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.topColor = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
      this.topColor.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('color', this.topColor);
      g.setIndex(idx);
      g.computeVertexNormals();
      this.topPos = pos;
      this.top = new THREE.Mesh(g, new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: LND.GRADIENT }));
      this.top.receiveShadow = true;
      this.group.add(this.top);
    }

    /* ------------------------------------------- grass lip + soil band */
    _buildCliff() {
      const R = this.R, segs = this.segs, ring0 = 1 + (this.rings - 1) * segs;
      const rows = 4, pos = new Float32Array(segs * rows * 3);
      for (let j = 0; j < segs; j++) {
        const a = (j / segs) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const top = this.topPos[(ring0 + j) * 3 + 1];
        const nz = U.noise2(ca * 3 + 7, sa * 3 + 1);
        const y1 = top - 0.22;
        const y2 = Math.min(y1 - 0.25, -0.95 + nz * 0.3);
        const y3 = Math.min(y2 - 0.4, -1.75 + nz * 0.4);
        const rr = [R, R * 1.006, R * 0.99, R * 0.975], yy = [top, y1, y2, y3];
        for (let r = 0; r < rows; r++) {
          const o = (r * segs + j) * 3;
          pos[o] = ca * rr[r];
          pos[o + 1] = yy[r];
          pos[o + 2] = sa * rr[r];
        }
      }
      const idx = [];
      for (let r = 0; r < rows - 1; r++) {
        for (let j = 0; j < segs; j++) {
          const j1 = (j + 1) % segs;
          const a = r * segs + j, b = r * segs + j1, c = (r + 1) * segs + j, d = (r + 1) * segs + j1;
          idx.push(a, b, c, b, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.bandColor = new THREE.BufferAttribute(new Float32Array(segs * rows * 3), 3);
      this.bandColor.setUsage(THREE.DynamicDrawUsage);
      const col = this.bandColor.array;
      for (let i = segs * 2; i < segs * rows; i++) {
        const c = i < segs * 3 ? C.soilA : C.soilB;
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', this.bandColor);
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: LND.GRADIENT }));
      m.receiveShadow = true;
      this.group.add(m);
    }

    /* ------------------------------------------ low-poly rocky underside */
    _buildUnderside() {
      const R = this.R, n = 36;
      const prof = [[-1.0, 1.03], [-2.0, 0.97], [-3.3, 0.86], [-4.8, 0.7], [-6.4, 0.53], [-8.0, 0.37], [-9.6, 0.22], [-11.0, 0.1]];
      const pos = [];
      prof.forEach(([y, f], k) => {
        for (let j = 0; j < n; j++) {
          const a = ((j + (k % 2) * 0.5) / n) * Math.PI * 2;
          const nz = U.noise2(Math.cos(a) * 2.2 + k * 1.7, Math.sin(a) * 2.2 - k);
          const rr = R * f * (k === 0 ? 1 + nz * 0.025 : 1 + (nz - 0.5) * 0.16);
          pos.push(Math.cos(a) * rr, k === 0 ? y : y + (nz - 0.5) * 0.7, Math.sin(a) * rr);
        }
      });
      pos.push(0.4, -12.6, -0.3); // tip
      const tip = prof.length * n, idx = [];
      for (let k = 0; k < prof.length - 1; k++) {
        for (let j = 0; j < n; j++) {
          const j1 = (j + 1) % n;
          const a = k * n + j, b = k * n + j1, c = (k + 1) * n + j, d = (k + 1) * n + j1;
          idx.push(a, b, c, b, d, c);
        }
      }
      const last = (prof.length - 1) * n;
      for (let j = 0; j < n; j++) idx.push(last + j, last + ((j + 1) % n), tip);
      let g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g = g.toNonIndexed();
      // one colour per triangle -> crisp rock strata bands
      const p = g.attributes.position.array, cnt = g.attributes.position.count;
      const col = new Float32Array(cnt * 3);
      for (let t = 0; t < cnt; t += 3) {
        const yAvg = (p[t * 3 + 1] + p[t * 3 + 4] + p[t * 3 + 7]) / 3;
        const xs = p[t * 3], zs = p[t * 3 + 2];
        const band = Math.floor((-yAvg - 0.6) / 1.35 + U.noise2(xs * 0.3, zs * 0.3) * 0.9);
        const c = STRATA[U.clamp(band, 0, STRATA.length - 1)];
        for (let v = 0; v < 3; v++) col.set([c.r, c.g, c.b], (t + v) * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      const rockMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: LND.GRADIENT, flatShading: true });
      const under = new THREE.Mesh(g, rockMat);
      under.castShadow = true;
      this.group.add(under);

      // dangling stalactites + roots, merged into two draw calls
      const deco = new THREE.Group(), rng = U.rng(11);
      const stoneMat = U.toon(0x6f6058, { flat: true }), rootMat = U.toon(0x6b4a33), vineMat = U.toon(0x5f9a4a);
      const surfaceY = (rr) => {
        const f = rr / R;
        for (let k = 0; k < prof.length - 1; k++) {
          if (f <= prof[k][1] && f >= prof[k + 1][1]) {
            const t = (prof[k][1] - f) / (prof[k][1] - prof[k + 1][1]);
            return U.lerp(prof[k][0], prof[k + 1][0], t);
          }
        }
        return -11;
      };
      for (let i = 0; i < 9; i++) {
        const a = rng() * Math.PI * 2, rr = 3 + rng() * 9, h = 1.4 + rng() * 2.6, r0 = 0.45 + rng() * 0.6;
        const y = surfaceY(rr) - h / 2 + 0.6;
        deco.add(U.mesh(new THREE.ConeGeometry(r0, h, 5), stoneMat, Math.cos(a) * rr, y, Math.sin(a) * rr, { rx: Math.PI, ry: rng() * 3, cast: false }));
      }
      for (let i = 0; i < 26; i++) {
        const a = rng() * Math.PI * 2, len = 0.7 + rng() * 2.2, vine = rng() < 0.45;
        const rr = R * (1.034 + rng() * 0.012); // hang from the rocky ledge, outside the rock
        deco.add(U.mesh(U.geoCyl(0.03, 0.05, 1, 5), vine ? vineMat : rootMat, Math.cos(a) * rr, -0.95 - len / 2, Math.sin(a) * rr,
          { sy: len, rz: (rng() - 0.5) * 0.3, cast: false, receive: false }));
      }
      this.group.add(U.mergeStatic(deco));
    }

    /* ------------------------------------------------------------ river */
    _buildRiver() {
      const rv = L.river, segs = 140, across = 8, Rc = this.R - 0.03;
      // starts inside the source pool, ends well past the rim and is then
      // clipped radially to the rim so the water never overhangs the cliff
      const x0 = rv.xStart + 0.3, x1 = rv.xEnd + 1.8, hw = rv.halfW + 0.65;
      const pos = [], uv = [], idx = [];
      let dist = 0, px = x0, pz = LND.riverZ(x0);
      for (let i = 0; i <= segs; i++) {
        const x = x0 + ((x1 - x0) * i) / segs, zc = LND.riverZ(x);
        dist += Math.hypot(x - px, zc - pz);
        px = x;
        pz = zc;
        const sl = LND.riverSlope(x), inv = 1 / Math.sqrt(1 + sl * sl);
        const nx = -sl * inv, nz = inv; // unit normal of the centre-line
        for (let j = 0; j <= across; j++) {
          const v = j / across, o = (v * 2 - 1) * hw;
          let vx = x + nx * o, vz = zc + nz * o;
          const rr = Math.hypot(vx, vz);
          if (rr > Rc) {
            vx *= Rc / rr;
            vz *= Rc / rr;
          }
          pos.push(vx, rv.level, vz);
          uv.push(dist, v);
        }
      }
      for (let i = 0; i < segs; i++) {
        for (let j = 0; j < across; j++) {
          const a = i * (across + 1) + j, b = a + across + 1;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      this.waterMat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: { value: 0 }, uPhase: { value: 0 }, uWave: { value: 1 }, uIce: { value: 0 },
            uDeep: { value: new THREE.Color(0x2a8fa0) }, uShallow: { value: new THREE.Color(0x4fc0c4) },
            uFoam: { value: new THREE.Color(0xf4fbff) }, uSky: { value: new THREE.Color(0x8fd0ff) },
            uLight: { value: new THREE.Color(1, 1, 1) }, uGlint: { value: new THREE.Color(0, 0, 0) },
            uIceCol: { value: new THREE.Color(0xcfe8f3) },
          },
        ]),
        vertexShader: WATER_VS,
        fragmentShader: WATER_FS,
        fog: true,
        side: THREE.DoubleSide,
      });
      this.water = new THREE.Mesh(g, this.waterMat);
      this.water.receiveShadow = false;
      this.group.add(this.water);
    }

    /** Parabolic sheet of falling water: leaves the lip horizontally, then drops. */
    _fallGeometry(lip, dx, dz, width, drop, out, spread) {
      const down = 28, across = 8, lx = -dz, lz = dx;
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= down; i++) {
        const s = i / down, w = width * (1 + spread * s);
        const ox = dx * out * s, oz = dz * out * s, y = lip.y - drop * s * s;
        for (let j = 0; j <= across; j++) {
          const u = j / across, o = (u - 0.5) * w;
          pos.push(lip.x + ox + lx * o, y, lip.z + oz + lz * o);
          uv.push(u, s);
        }
      }
      for (let i = 0; i < down; i++) {
        for (let j = 0; j < across; j++) {
          const a = i * (across + 1) + j, b = a + across + 1;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      return g;
    }
    _fallMaterial(fade) {
      return new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uPhase: { value: 0 }, uIce: { value: 0 }, uFade: { value: fade },
            uColor: { value: new THREE.Color(0x6fd3e0) }, uFoam: { value: new THREE.Color(0xffffff) },
            uLight: { value: new THREE.Color(1, 1, 1) },
          },
        ]),
        vertexShader: FALL_VS,
        fragmentShader: FALL_FS,
        fog: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    /**
     * Curtain of water hanging off the rim arc [t1, t2] (angles): each column
     * leaves the lip radially, moves out linearly and drops quadratically
     * (a ballistic parabola), fanning out slightly as it falls.
     */
    _rimFall(t1, t2, drop, out, spread) {
      const down = 28, across = 14, R = this.R - 0.03, tc = (t1 + t2) / 2, level = L.river.level;
      const pos = [], uv = [], idx = [];
      for (let i = 0; i <= down; i++) {
        const s = i / down, rad = R + out * s, y = level - drop * s * s;
        for (let j = 0; j <= across; j++) {
          const u = j / across, th = tc + (U.lerp(t1, t2, u) - tc) * (1 + spread * s);
          pos.push(Math.cos(th) * rad, y, Math.sin(th) * rad);
          uv.push(u, s);
        }
      }
      for (let i = 0; i < down; i++) {
        for (let j = 0; j < across; j++) {
          const a = i * (across + 1) + j, b = a + across + 1;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      return g;
    }
    _buildWaterfalls() {
      const rv = L.river;
      // find the rim arc where the carved channel dips below the water level
      let t1 = null, t2 = null;
      for (let th = -0.6; th <= 1.3; th += 0.004) {
        const x = Math.cos(th) * (this.R - 0.05), z = Math.sin(th) * (this.R - 0.05);
        const wet = this.riverCarve(x, z) > 0.25 && this.getHeight(x, z) < rv.level - 0.02;
        if (wet && t1 === null) t1 = th;
        if (wet) t2 = th;
      }
      if (t1 === null) {
        t1 = 0.18;
        t2 = 0.52;
      }
      this.lipArc = [t1, t2];
      // big waterfall pouring off the east rim into the sky
      this.fallMat = this._fallMaterial(0.5);
      const fall = new THREE.Mesh(this._rimFall(t1 - 0.01, t2 + 0.01, 11, 2.6, 0.3), this.fallMat);
      fall.renderOrder = 2;
      this.group.add(fall);
      // little cascade at the river source (west)
      const zc = LND.riverZ(-13.62);
      this.cascadeMat = this._fallMaterial(0.88);
      const casc = new THREE.Mesh(this._fallGeometry(new THREE.Vector3(-13.62, 1.15, zc), 1, 0, 1.25, 1.5, 0.55, 0.45), this.cascadeMat);
      casc.renderOrder = 2;
      this.group.add(casc);
      this.fallMats = [this.fallMat, this.cascadeMat];
    }
    _buildSourceRocks() {
      const g = new THREE.Group(), zc = LND.riverZ(-14.3);
      const rock = U.toon(0x8b7d72, { flat: true });
      this.mossMat = U.toon(0x6fae4f, { flat: true, unique: true });
      const rocks = [[-14.3, 0.45, zc, 1.0], [-14.0, 0.15, zc - 1.2, 1.25], [-13.9, 0.1, zc + 1.3, 1.1], [-14.9, 0.4, zc + 0.2, 0.9]];
      rocks.forEach(([x, y, z, r], i) => {
        g.add(U.mesh(new THREE.DodecahedronGeometry(r, 0), rock, x, y, z, { ry: i * 1.3, sy: 1.15, outline: 0.04 }));
        if (i > 0) g.add(U.mesh(U.geoSphere(r * 0.8, 7, 5), this.mossMat, x, y + r * 0.85, z, { sy: 0.32, cast: false }));
      });
      this.group.add(U.mergeStatic(g));
    }

    /* ------------------------------------------------------- roads & plaza */
    _roadTexture() {
      const t = U.canvasTexture(64, 128, (g, w, h) => {
        g.fillStyle = '#5b5f6b';
        g.fillRect(0, 0, w, h);
        const r = U.rng(3);
        for (let i = 0; i < 140; i++) {
          g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
          g.fillRect(r() * w, r() * h, 2, 2);
        }
        g.fillStyle = '#d9d0bd';
        g.fillRect(0, 0, 5, h);
        g.fillRect(w - 5, 0, 5, h);
        g.fillStyle = '#f6f1e2';
        g.fillRect(w / 2 - 2, 0, 4, h * 0.45);
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      return t;
    }
    /** Flat strip along a polyline of [x,z] points. uv.y runs along the strip. */
    _ribbon(pts, width, y, closed) {
      const n = pts.length, pos = [], uv = [], idx = [];
      let dist = 0;
      const count = closed ? n + 1 : n;
      for (let i = 0; i < count; i++) {
        const p = pts[i % n];
        const prev = pts[closed ? (i - 1 + n) % n : Math.max(i - 1, 0)];
        const next = pts[closed ? (i + 1) % n : Math.min(i + 1, n - 1)];
        let tx = next[0] - prev[0], tz = next[1] - prev[1];
        const tl = Math.hypot(tx, tz) || 1;
        tx /= tl;
        tz /= tl;
        const nx = -tz, nz = tx;
        if (i > 0) {
          const q = pts[(i - 1) % n];
          dist += Math.hypot(p[0] - q[0], p[1] - q[1]);
        }
        pos.push(p[0] + (nx * width) / 2, y, p[1] + (nz * width) / 2, p[0] - (nx * width) / 2, y, p[1] - (nz * width) / 2);
        uv.push(0, dist / 1.4, 1, dist / 1.4);
      }
      for (let i = 0; i < count - 1; i++) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    }
    _buildRoads() {
      const lp = L.loop, roadMat = U.toon(0xffffff, { map: this._roadTexture() });
      roadMat.polygonOffset = true;
      roadMat.polygonOffsetFactor = -2;
      roadMat.polygonOffsetUnits = -2;
      const loopPts = [];
      for (let i = 0; i < 128; i++) {
        const a = (i / 128) * Math.PI * 2;
        loopPts.push([lp.cx + Math.cos(a) * lp.rx, lp.cz + Math.sin(a) * lp.rz]);
      }
      const add = (geo, mat, y) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.y = y || 0;
        m.receiveShadow = true;
        this.group.add(m);
        return m;
      };
      add(this._ribbon(loopPts, lp.w, 0.03, true), roadMat);
      const bx = L.bridge.x, bz = LND.riverZ(bx);
      add(this._ribbon([[7.75, -6.0], [8.0, -4.6], [bx, -2], [bx, bz - 5.5]], 0.8, 0.034, false), roadMat);
      add(this._ribbon([[bx, bz + 5.5], [bx - 0.3, bz + 6.3]], 0.8, 0.034, false), roadMat);

      // cobbled plaza around Big Ben + footpaths
      const cobble = U.canvasTexture(256, 256, (g, w, h) => {
        g.fillStyle = '#ddd0b2';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = 'rgba(120,100,70,0.35)';
        g.lineWidth = 2;
        for (let r = 18; r < w / 2; r += 18) {
          g.beginPath();
          g.arc(w / 2, h / 2, r, 0, Math.PI * 2);
          g.stroke();
        }
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          g.beginPath();
          g.moveTo(w / 2 + Math.cos(a) * 18, h / 2 + Math.sin(a) * 18);
          g.lineTo(w / 2 + Math.cos(a) * w, h / 2 + Math.sin(a) * h);
          g.stroke();
        }
      });
      const plazaMat = U.toon(0xffffff, { map: cobble });
      plazaMat.polygonOffset = true;
      plazaMat.polygonOffsetFactor = -1;
      plazaMat.polygonOffsetUnits = -1;
      add(new THREE.CircleGeometry(L.plaza.r + 0.18, 48).rotateX(-Math.PI / 2), U.toon(0xb4a383), 0.022);
      add(new THREE.CircleGeometry(L.plaza.r, 48).rotateX(-Math.PI / 2), plazaMat, 0.028);
      const pathMat = U.toon(0xd6c9a8);
      pathMat.polygonOffset = true;
      pathMat.polygonOffsetFactor = -1;
      pathMat.polygonOffsetUnits = -1;
      add(this._ribbon([[0, -2.3], [0, -3.0]], 0.7, 0.026, false), pathMat);
      add(this._ribbon([[0, 2.3], [0.2, 3.0]], 0.7, 0.026, false), pathMat);
    }

    /* --------------------------------------------- small orbiting rocks */
    _buildFloatingRocks() {
      const grp = new THREE.Group(), rng = U.rng(42);
      grp.name = 'FloatingRocks';
      const rockMat = U.toon(0x8a7466, { flat: true });
      this.floatGrassMat = U.toon(0x7cc35a, { flat: true, unique: true });
      this._floaters = [];
      for (let i = 0; i < 7; i++) {
        const s = 0.5 + rng() * 1.0;
        const holder = new THREE.Group();
        const rock = U.mesh(new THREE.DodecahedronGeometry(s, 0), rockMat, 0, -s * 0.5, 0, { sy: 1.5, ry: rng() * 3, outline: 0.04 });
        const cap = U.mesh(new THREE.CylinderGeometry(s * 0.95, s * 0.75, s * 0.32, 7), this.floatGrassMat, 0, s * 0.2, 0, { outline: 0.04 });
        holder.add(rock, cap);
        if (rng() < 0.6) {
          const tr = U.cyl(0.05, 0.07, 0.5, 5, U.toon(0x7a5236), 0, s * 0.55, 0);
          const crown = U.mesh(U.geoSphere(0.32, 8, 6), this.floatGrassMat, 0, s * 0.55 + 0.4, 0, { outline: 0.03 });
          holder.add(tr, crown);
        }
        grp.add(U.mergeStatic(holder));
        this._floaters.push({
          obj: holder, a: (i / 7) * Math.PI * 2 + rng() * 0.5, r: 19 + rng() * 6,
          y: -7 + rng() * 9, sp: (0.02 + rng() * 0.03) * (rng() < 0.3 ? -1 : 1), ph: rng() * 6, spin: (rng() - 0.5) * 0.3,
        });
      }
      return grp;
    }

    /* ------------------------------------------------------- seasons */
    /**
     * Re-colours the terrain vertices when the blended season changes.
     * Cheap (~5k vertices) and skipped entirely while nothing changes.
     */
    applySeason(s, snow, w) {
      const autumn = w[2];
      // numeric change key (no per-frame string garbage): rgb + snow + autumn, 8 bits each
      const key = (((q8(s.grass.r) * 256 + q8(s.grass.g)) * 256 + q8(s.grass.b)) * 256 + q8(snow)) * 256 + q8(autumn);
      if (key === this._key) return;
      this._key = key;
      const col = this.topColor.array, n = this._vVar.length, g = s.grass;
      for (let i = 0; i < n; i++) {
        const v = this._vVar[i];
        let r = g.r * v, gg = g.g * v, b = g.b * v;
        const lf = autumn * this._vLeaf[i] * 0.75; // autumn leaf litter patches
        r += (C.leaf.r - r) * lf;
        gg += (C.leaf.g - gg) * lf;
        b += (C.leaf.b - b) * lf;
        const bk = this._vBank[i]; // stone embankment along the Thames
        r += (C.sand.r - r) * bk;
        gg += (C.sand.g - gg) * bk;
        b += (C.sand.b - b) * bk;
        const bd = this._vBed[i]; // river bed
        r += (C.bed.r - r) * bd;
        gg += (C.bed.g - gg) * bd;
        b += (C.bed.b - b) * bd;
        const sn = snow * this._vSnow[i] * (1 - bd); // snow blanket
        col[i * 3] = r + (C.snow.r - r) * sn;
        col[i * 3 + 1] = gg + (C.snow.g - gg) * sn;
        col[i * 3 + 2] = b + (C.snow.b - b) * sn;
      }
      this.topColor.needsUpdate = true;
      const lip = this._tmp.copy(g).multiplyScalar(0.9).lerp(C.snow, snow * 0.9);
      const bc = this.bandColor.array;
      for (let i = 0; i < this.segs * 2; i++) {
        bc[i * 3] = lip.r;
        bc[i * 3 + 1] = lip.g;
        bc[i * 3 + 2] = lip.b;
      }
      this.bandColor.needsUpdate = true;
      this.floatGrassMat.color.copy(lip);
      this.mossMat.color.copy(g).multiplyScalar(0.85).lerp(C.snow, snow * 0.85);
    }

    /* --------------------------------------------------------- update */
    update(dt, env) {
      this.time += dt;
      const t = this.time;
      // floating motion: two incommensurate sines so the bob never looks looped
      this.bob = Math.sin(t * 0.55) * 0.32 + Math.sin(t * 0.23 + 1.3) * 0.12;
      this.group.position.y = this.bob;
      this.group.rotation.z = Math.sin(t * 0.31) * 0.012;
      this.group.rotation.x = Math.sin(t * 0.27 + 0.8) * 0.01;

      const s = env.season, ice = s.ice;
      // integrate flow speed so freezing slows the current smoothly (no jumps)
      this.flowPhase += dt * (1 - ice * 0.9);
      const u = this.waterMat.uniforms;
      u.uTime.value = t;
      u.uPhase.value = this.flowPhase;
      u.uWave.value = 1 - ice * 0.85;
      u.uIce.value = ice;
      u.uDeep.value.copy(s.waterDeep);
      u.uShallow.value.copy(s.water);
      u.uSky.value.copy(env.skyTop);
      u.uLight.value.copy(env.lightTint);
      u.uGlint.value.copy(env.glint);
      for (const m of this.fallMats) {
        m.uniforms.uPhase.value = this.flowPhase;
        m.uniforms.uIce.value = ice * 0.8;
        m.uniforms.uColor.value.copy(s.water).lerp(u.uFoam.value, 0.25);
        m.uniforms.uLight.value.copy(env.lightTint);
      }
      for (const f of this._floaters) {
        f.a += f.sp * dt;
        f.obj.position.set(Math.cos(f.a) * f.r, f.y + Math.sin(t * 0.7 + f.ph) * 0.5, Math.sin(f.a) * f.r);
        f.obj.rotation.y += f.spin * dt;
      }
    }
  }

  LND.Island = Island;
})();
