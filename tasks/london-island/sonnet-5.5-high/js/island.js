/* ==========================================================================
 * island.js — Island: the floating terrain, Thames, roads, trees, flowers,
 * crystals, waterfalls and the small floating rocks underneath.
 *
 * Coordinate convention (island-local, +y up, camera starts on +z):
 *   Big Ben (0,-1.2)  Parliament (x 1..12, z -2.6..0.2)  Embankment road z≈2
 *   Thames  z = riverZ(x)   Tower Bridge x≈4.2   London Eye (-6.2, 9.1)
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;

  const WATERFALL_VS = [
    'varying vec2 vUv;',
    '#include <fog_pars_vertex>',
    'void main(){',
    '  vUv = uv;',
    '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  #include <fog_vertex>',
    '}'
  ].join('\n');

  const WATERFALL_FS = [
    'uniform float uTime; uniform vec3 uColor;',
    'varying vec2 vUv;',
    '#include <fog_pars_fragment>',
    'float h(float n){ return fract(sin(n * 43.17) * 43758.5453); }',
    'void main(){',
    '  float col = floor(vUv.x * 16.0);',
    '  float rnd = h(col);',
    '  float flow = fract(vUv.y * 2.5 + uTime * (0.9 + rnd * 0.8) + rnd * 7.0);',
    '  float streak = smoothstep(0.0, 0.4, flow) * smoothstep(1.0, 0.6, flow);',
    '  float edge = smoothstep(0.0, 0.07, vUv.x) * smoothstep(1.0, 0.93, vUv.x);',
    '  float fade = smoothstep(0.0, 0.55, vUv.y);',     // fades out towards the bottom
    '  float a = (0.38 + 0.5 * streak) * edge * fade;',
    '  vec3 c = mix(uColor, vec3(1.0), streak * 0.6);',
    '  gl_FragColor = vec4(c, a);',
    '  #include <fog_fragment>',
    '}'
  ].join('\n');

  class Island {
    constructor(M, rig) {
      this.M = M;
      this.rig = rig;
      this.group = new THREE.Group();
      this.group.name = 'Island';
      this.R = 14;               // grass radius
      this.riverHW = 1.55;       // river half width
      this.rand = U.rng(20240607);
      this.floaters = [];
      this.trees = [];
      this.falls = [];

      this._buildTerrain();
      this._buildRiver();
      this._buildRoads();
      this._buildTrees();
      this._buildFlowers();
      this._buildFloaters();
    }

    // ------------------------------------------------------------ layout ---
    /** Centre line of the Thames (z as a function of x). */
    riverZ(x) { return 6.0 + 1.0 * Math.sin(0.26 * x + 0.4); }
    riverSlope(x) { return 0.26 * Math.cos(0.26 * x + 0.4); }

    /** Is (x,z) free grass (no road, river, plaza, building or landmark)? */
    isFree(x, z) {
      if (Math.hypot(x, z) > 12.3) return false;
      if (Math.abs(z - this.riverZ(x)) < this.riverHW + 1.1) return false;
      if (z > 0.7 && z < 3.3) return false;                        // embankment road
      if (Math.hypot(x, z + 1.2) < 3.5) return false;               // Big Ben plaza
      if (x > 0.5 && x < 12.4 && z > -3.4 && z < 1.3) return false; // Parliament
      if (Math.abs(x - 4.2) < 2.2 && z > 1) return false;           // Tower Bridge
      if (x > -11.2 && x < -1.2 && z > 6.2 && z < 11) return false; // London Eye
      if (z > -3 && z < 1.5 && x > -4.8 && x < -2.2) return false;  // phone boxes
      return true;
    }

    // ----------------------------------------------------------- terrain ---
    _buildTerrain() {
      const M = this.M, R = this.R, g = this.group;

      // Grass slab (slightly overhanging lip) + soil band
      const grass = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.15, R + 0.05, 0.4, 72), [M.grassSide, M.ground, M.grassSide]);
      grass.position.y = -0.2;
      grass.receiveShadow = true;
      grass.castShadow = true;
      g.add(grass);
      const soil = new THREE.Mesh(new THREE.CylinderGeometry(R, R - 0.5, 0.7, 48), M.soil);
      soil.position.y = -0.75;
      soil.castShadow = true;
      g.add(soil);

      // Rock underside: lathe profile -> jitter -> flat shaded (non-indexed) -> face colours
      const prof = [[0.0, -13.8], [1.4, -12.6], [3.2, -10.4], [5.8, -7.8], [8.8, -5.4], [11.4, -3.4], [13.2, -2.0], [R - 0.4, -1.05]];
      this.rockProfile = prof;
      let geo = new THREE.LatheGeometry(prof.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), 20);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        if (Math.hypot(x, z) > 0.05) {
          // position based noise => the lathe seam stays closed
          const n = Math.sin(x * 0.9 + y * 1.7) * Math.cos(z * 1.1 - y * 0.8) + 0.5 * Math.sin(x * 2.3 - z * 1.9 + y * 0.5);
          const k = 1 + 0.07 * n;
          pos.setXYZ(i, x * k, y + 0.3 * n, z * k);
        }
      }
      geo = geo.toNonIndexed();
      geo.computeVertexNormals();
      const p2 = geo.attributes.position;
      const col = new Float32Array(p2.count * 3);
      const c = new THREE.Color(), cB = new THREE.Color(0x8d7f88), cC = new THREE.Color(0x5d5170);
      for (let f = 0; f < p2.count; f += 3) {
        const ay = (p2.getY(f) + p2.getY(f + 1) + p2.getY(f + 2)) / 3;
        const t = U.clamp(-ay / 13.5, 0, 1);
        c.set(0x9b6a43).lerp(cB, U.smoothstep(0.1, 0.38, t)).lerp(cC, U.smoothstep(0.5, 1.0, t));
        c.multiplyScalar(0.86 + 0.28 * this.rand());       // per-face brightness jitter = faceted cartoon rock
        for (let k = 0; k < 3; k++) {
          col[(f + k) * 3] = c.r; col[(f + k) * 3 + 1] = c.g; col[(f + k) * 3 + 2] = c.b;
        }
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const rock = new THREE.Mesh(geo, M.rock);
      rock.castShadow = true;
      rock.receiveShadow = true;
      g.add(rock);

      // Glowing crystals hanging from the underside
      const q = new THREE.Quaternion(), dir = new THREE.Vector3();
      for (let k = 0; k < 7; k++) {
        const a = k * 0.93 + 0.4, y = -3.4 - (k % 3) * 1.6;
        const r = this._rockRadiusAt(y) * 0.97;
        const m = U.cone(0.34, 1.7, 5, M.crystal, Math.cos(a) * r, y, Math.sin(a) * r);
        dir.set(Math.cos(a) * 0.55, -0.85, Math.sin(a) * 0.55).normalize();
        q.setFromUnitVectors(U.UP, dir);
        m.quaternion.copy(q);
        m.castShadow = false;
        g.add(m);
      }
    }

    _rockRadiusAt(y) {
      const p = this.rockProfile;
      for (let i = 0; i < p.length - 1; i++) {
        if (y >= p[i][1] && y <= p[i + 1][1]) {
          const t = (y - p[i][1]) / (p[i + 1][1] - p[i][1]);
          return U.lerp(p[i][0], p[i + 1][0], t);
        }
      }
      return 1;
    }

    // ------------------------------------------------------------- river ---
    /** Flat ribbon following the river centre line, clamped to the island rim. */
    _ribbon(hw, y, mat, uvRepeat) {
      const N = 96, R = this.R, lim = R + 0.1;
      const pos = new Float32Array((N + 1) * 2 * 3);
      const nor = new Float32Array((N + 1) * 2 * 3);
      const uv = new Float32Array((N + 1) * 2 * 2);
      const idx = [];
      const baseX = new Float32Array((N + 1) * 2);
      for (let i = 0; i <= N; i++) {
        const x = -R - 1 + ((2 * R + 2) * i) / N;
        const cz = this.riverZ(x), s = this.riverSlope(x), len = Math.sqrt(1 + s * s);
        const nx = -s / len, nz = 1 / len;
        for (let side = 0; side < 2; side++) {
          const sg = side ? 1 : -1;
          let vx = x + nx * hw * sg, vz = cz + nz * hw * sg;
          const r = Math.hypot(vx, vz);
          if (r > lim) { vx *= lim / r; vz *= lim / r; }   // follow the circular rim
          const k = i * 2 + side;
          pos[k * 3] = vx; pos[k * 3 + 1] = y; pos[k * 3 + 2] = vz;
          nor[k * 3 + 1] = 1;
          uv[k * 2] = (i / N) * uvRepeat; uv[k * 2 + 1] = side;
          baseX[k] = vx;
        }
        if (i < N) {
          const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
          idx.push(a, b, c, b, d, c);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.userData.baseX = baseX;
      mesh.userData.N = N;
      return mesh;
    }

    _buildRiver() {
      const M = this.M, g = this.group;
      // stone embankment border slightly below the water surface
      const bank = this._ribbon(this.riverHW + 0.3, 0.035, M.bank, 1);
      g.add(bank);
      // water surface (vertices bobbed every frame -> gentle waves)
      this.water = this._ribbon(this.riverHW, 0.07, M.water, 1);
      g.add(this.water);

      // Waterfalls pouring off the island where the river meets the rim
      const pos = this.water.geometry.attributes.position, N = this.water.userData.N;
      const ends = [0, N];
      for (let e = 0; e < 2; e++) {
        const k = ends[e] * 2;
        const lx = pos.getX(k), lz = pos.getZ(k), rx = pos.getX(k + 1), rz = pos.getZ(k + 1);
        const cx = (lx + rx) / 2, cz = (lz + rz) / 2;
        const width = Math.hypot(rx - lx, rz - lz);
        const ang = Math.atan2(cx, cz);            // rotation.y that points +z towards the outward direction
        const mat = new THREE.ShaderMaterial({
          uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xbfe6ff) } }]),
          vertexShader: WATERFALL_VS,
          fragmentShader: WATERFALL_FS,
          transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, 7.5), mat);
        const out = this.R + 0.22, d = Math.hypot(cx, cz) || 1;
        mesh.position.set((cx / d) * out, -3.75 + 0.02, (cz / d) * out);
        mesh.rotation.y = ang;
        g.add(mesh);
        this.falls.push(mat);
      }
    }

    // ------------------------------------------------------------- roads ---
    _buildRoads() {
      const M = this.M, g = this.group;
      // Embankment road (z ≈ 2)
      const road = U.box(25, 0.06, 1.7, M.road, 0, 0.03, 2.0);
      road.castShadow = false;
      g.add(road);
      // dashed centre line
      for (let x = -11.5; x <= 11.5; x += 1.4) {
        const d = U.box(0.7, 0.07, 0.06, M.roadLine, x, 0.04, 2.0);
        d.castShadow = false;
        g.add(d);
      }
      // pavement strip in front of Parliament + plaza
      const pave = U.box(24, 0.05, 1.0, M.plaza, 0, 0.025, 0.55);
      pave.castShadow = false;
      g.add(pave);
      const plaza = U.cyl(3.0, 3.05, 0.1, 48, M.plaza, 0, 0.05, -1.2);
      plaza.castShadow = false;
      g.add(plaza);
      // decorative inner ring on the plaza
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.4, 48), M.stoneDark);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0, 0.105, -1.2);
      g.add(ring);
    }

    // ------------------------------------------------------------- trees ---
    _makeTree(type, s) {
      const M = this.M, t = new THREE.Group();
      t.add(U.cyl(0.16, 0.22, type === 'pine' ? 0.9 : 1.3, 6, M.trunk, 0, type === 'pine' ? 0.45 : 0.65, 0));
      const foliage = new THREE.Group();
      t.add(foliage);
      if (type === 'pine') {
        foliage.add(U.cone(1.15, 1.5, 8, M.foliageA, 0, 1.55, 0));
        foliage.add(U.cone(0.9, 1.3, 8, M.foliageA, 0, 2.4, 0));
        foliage.add(U.cone(0.62, 1.2, 8, M.foliageA, 0, 3.2, 0));
      } else {
        const a = U.sphere(1.0, M.foliageB, 0, 2.0, 0, 10, 8); a.scale.set(1.25, 1.0, 1.25);
        const b = U.sphere(0.75, M.foliageB, 0.55, 2.7, 0.15, 10, 8);
        const c = U.sphere(0.7, M.foliageB, -0.5, 2.65, -0.3, 10, 8);
        foliage.add(a, b, c);
      }
      t.scale.setScalar(s);
      t.userData.foliage = foliage;
      return t;
    }

    _buildTrees() {
      const rand = this.rand, placed = [];
      let tries = 0;
      while (placed.length < 19 && tries++ < 400) {
        const a = rand() * Math.PI * 2, r = 4.5 + rand() * 8;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!this.isFree(x, z)) continue;
        let ok = true;
        for (let i = 0; i < placed.length; i++) if (Math.hypot(placed[i][0] - x, placed[i][1] - z) < 2.5) { ok = false; break; }
        if (!ok) continue;
        placed.push([x, z]);
        const tree = this._makeTree(placed.length % 2 ? 'pine' : 'round', 0.8 + rand() * 0.45);
        tree.position.set(x, 0, z);
        tree.rotation.y = rand() * 6.28;
        this.group.add(tree);
        this.trees.push(tree);
      }
    }

    _buildFlowers() {
      const M = this.M, rand = this.rand;
      const count = 120;
      const geo = new THREE.SphereGeometry(0.1, 6, 5);
      const mat = U.toon(0xffffff);
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      const dummy = new THREE.Object3D(), col = new THREE.Color();
      const palette = [0xff6fa5, 0xffffff, 0xffd84a, 0xb28dff, 0xff5a4a, 0x6fd0ff];
      let n = 0, tries = 0;
      while (n < count && tries++ < 2000) {
        const a = rand() * 6.283, r = Math.sqrt(rand()) * 12.4;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!this.isFree(x, z)) continue;
        dummy.position.set(x, 0.08, z);
        dummy.scale.setScalar(0.8 + rand() * 0.8);
        dummy.updateMatrix();
        mesh.setMatrixAt(n, dummy.matrix);
        mesh.setColorAt(n, col.set(palette[Math.floor(rand() * palette.length)]));
        n++;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      // Parent group scales on Y only (origin at ground level) -> flowers "grow" in spring/summer
      this.flowers = new THREE.Group();
      this.flowers.add(mesh);
      this.group.add(this.flowers);
    }

    // --------------------------------------------------- floating pebbles ---
    _buildFloaters() {
      const M = this.M, rand = this.rand;
      const defs = [[-18, -3, 5, 1.5, true], [17, -6, -3, 1.9, true], [-13, -9, -10, 1.1, false], [12, -11, 9, 1.3, false], [-3, -15, 15, 1.0, false], [20, -1.5, 8, 0.8, false]];
      for (let i = 0; i < defs.length; i++) {
        const d = defs[i];
        const grp = new THREE.Group();
        let geo = new THREE.IcosahedronGeometry(d[3], 0);
        const p = geo.attributes.position;
        const seed = rand() * 10;
        for (let k = 0; k < p.count; k++) {
          // position-based distortion (the icosahedron is non-indexed, so random-per-vertex would tear the mesh)
          const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
          const n = 1 + 0.16 * Math.sin(x * 2.7 + y * 1.9 + seed) * Math.cos(z * 2.3 - y * 1.3 + seed);
          p.setXYZ(k, x * n, y * (0.95 + 0.1 * n), z * n);
        }
        geo.computeVertexNormals();
        const rock = new THREE.Mesh(geo, M.rockFlat);
        rock.castShadow = true;
        grp.add(rock);
        if (d[4]) {
          const cap = U.cyl(d[3] * 0.85, d[3] * 0.8, 0.25, 10, M.ground, 0, d[3] * 0.62, 0);
          grp.add(cap);
          const tr = this._makeTree(i % 2 ? 'pine' : 'round', d[3] * 0.42);
          tr.position.set(0, d[3] * 0.7, 0);
          grp.add(tr);
          this.trees.push(tr);
        }
        grp.position.set(d[0], d[1], d[2]);
        this.group.add(grp);
        this.floaters.push({ g: grp, y0: d[1], ph: rand() * 6.28, sp: 0.5 + rand() * 0.5 });
      }
    }

    // ------------------------------------------------------------ update ---
    /** Push the blended season parameters into the shared materials. */
    applySeason(wp) {
      const M = this.M;
      M.ground.color.copy(wp.ground);
      M.grassSide.color.copy(wp.ground).multiplyScalar(0.82);
      M.foliageA.color.copy(wp.foliageA);
      M.foliageB.color.copy(wp.foliageB);
      M.roof.color.copy(wp.roof);
      M.road.color.copy(wp.road);
      M.water.color.copy(wp.water);
      M.bank.color.set(0xd2c8b0).lerp(wp.roof, wp.cold * 0.8);
      this.flowers.scale.y = wp.bloom;
      this.flowers.visible = wp.bloom > 0.02;
      const ts = wp.treeScale;
      for (let i = 0; i < this.trees.length; i++) this.trees[i].userData.foliage.scale.setScalar(ts);
    }

    update(dt, t, env) {
      this.applySeason(env.wp);

      // Whole island gently bobs and sways
      this.group.position.y = Math.sin(t * 0.9) * 0.32 + Math.sin(t * 0.37) * 0.12;
      this.group.rotation.z = Math.sin(t * 0.5) * 0.012;
      this.group.rotation.x = Math.cos(t * 0.43) * 0.010;

      // Water: vertex waves + scrolling ripple texture (flow towards +x)
      const pos = this.water.geometry.attributes.position, bx = this.water.userData.baseX;
      for (let k = 0; k < bx.length; k++) {
        pos.setY(k, 0.07 + 0.024 * Math.sin(bx[k] * 1.6 + t * 1.8 + (k & 1) * 0.9) + 0.012 * Math.sin(bx[k] * 3.1 - t * 2.3));
      }
      pos.needsUpdate = true;
      this.M.water.map.offset.x = -t * 0.09;

      // Waterfalls (unlit shader -> brightness follows daylight manually)
      const lum = 0.28 + 0.72 * env.daylight;
      for (let i = 0; i < this.falls.length; i++) {
        const u = this.falls[i].uniforms;
        u.uTime.value = t;
        u.uColor.value.setRGB(0.75 * lum, 0.9 * lum, 1.0 * lum);
      }

      // small floating rocks
      for (let i = 0; i < this.floaters.length; i++) {
        const f = this.floaters[i];
        f.g.position.y = f.y0 + Math.sin(t * f.sp + f.ph) * 0.45;
        f.g.rotation.y += dt * 0.12;
      }
    }
  }

  LI.Island = Island;
})();
