/* ==========================================================================
 * island.js  –  the floating island
 *
 *   Island owns:
 *     - the low-poly body (grass disc, grass lip, soil, rocky underside, stalactites, glow crystals)
 *     - trees (maple / ginkgo / pine), grass tufts, flowers, rocks, path stones
 *     - pond (animated ripples, koi, lily pads), stream + waterfall
 *     - 4 small floating islets that orbit the main island
 *     - fireflies
 *     - the layout of every Landmark (Tokyo Tower, Fuji, torii, pagoda, lanterns, bridge)
 *
 *  Everything lives in `island.group`, which bobs up and down (and tilts a hair), so every child
 *  floats together.  Local coordinates: y = 0 is the grass surface, x/z span the disc (radius ≈ 10).
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const {
    TAU, clamp, lerp, smoothstep, hash2, fbm, vnoise, hexToRGB, mixRGB,
    Random, GeometryBuilder, toonMaterial, enableEmissiveFromAlbedo, basisFromDirection, GLSL_SRGB, Tex
  } = NS;

  /* ------------------------------------------------------------ colours */
  const C = {
    grassLight: 0x8ddc60, grassMid: 0x66c653, grassDark: 0x4fb04a,
    lip: 0xa8e866, fringe: 0x4e9a40,
    soilA: 0x8b5d3d, soilB: 0x7a4f34,
    rockHi: 0xa09084, rockLo: 0x6c6070, rockBlue: 0x7f7a98,
    trunk: 0x7b4b2f
  };
  const grassColor = (x, z) => {
    const n = fbm(x * 0.42 + 10, z * 0.42 + 3, 1);
    if (n > 0.62) return C.grassLight;
    if (n < 0.37) return C.grassDark;
    return C.grassMid;
  };
  /** colour of a face of the island body (evaluated at the face centre). */
  function bodyColor(x, y, z, nx, ny) {
    if (y > -0.04 && ny > 0.5) return grassColor(x, z);
    if (y > -0.5 && ny > -0.2) return C.lip;
    if (y > -1.05) return C.fringe;
    if (y > -2.05) return (x * 3 + z) % 1 > 0.5 ? C.soilA : C.soilB;
    const t = clamp((-y - 2) / 7.2, 0, 1);
    const base = mixRGB(hexToRGB(C.rockHi), hexToRGB(C.rockLo), t);
    const v = vnoise(x * 0.9, z * 0.9 + y * 0.6, 8);
    return mixRGB(base, hexToRGB(C.rockBlue), v > 0.62 ? 0.5 : 0);
  }

  /* ------------------------------------------------------------ layout */
  const LAYOUT = {
    tower: [0, 0],
    fuji: [-4.9, -4.1],
    pagoda: [6.3, -3.3],
    torii: [3.0, 6.1],
    pond: [-5.4, 3.9, 2.7, 2.0], // cx, cz, rx, rz
    lanterns: [[3.4, 3.5, 1.0], [1.4, 4.9, 1.0], [-1.4, 3.5, 0.95], [4.2, 0.3, 0.95], [7.2, -0.5, 0.9], [-3.4, 6.3, 0.9]],
    // keep-out circles (x, z, radius) for grass tufts / flowers
    keepOut: [[0, 0, 3.3], [-4.9, -4.1, 3.4], [6.3, -3.3, 2.7], [3.0, 6.1, 2.0], [-5.4, 3.9, 3.7]],
    paths: [
      [[3.0, 6.1], [2.8, 5.0], [2.3, 4.0], [1.5, 3.1], [0.5, 2.2]],
      [[2.3, 3.9], [3.5, 2.2], [4.6, 0.2], [5.4, -1.4]],
      [[-0.5, 2.4], [-1.6, 3.2], [-2.9, 3.8]]
    ],
    trees: [
      { t: 'maple', x: -8.3, z: -0.4, s: 1.15, hue: 0 },
      { t: 'maple', x: 8.2, z: 3.6, s: 1.0, hue: 1 },
      { t: 'maple', x: 5.2, z: -7.0, s: 1.2, hue: 2 },
      { t: 'maple', x: -1.8, z: -8.5, s: 1.1, hue: 3 },
      { t: 'ginkgo', x: 2.2, z: -8.8, s: 1.0 },
      { t: 'pine', x: 8.5, z: 0.7, s: 1.0 },
      { t: 'pine', x: -9.0, z: 1.9, s: 0.95 }
    ]
  };
  // maple palettes: [base, highlight]
  const MAPLE = [[0xd8322a, 0xf26a2e], [0xf07a2a, 0xf8c23a], [0xc42a2a, 0xee5a30], [0xee5a26, 0xf6a52e]];

  class Island {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'Island';
      this.radius = 10.0;
      this.bobY = 0;
      this.rng = new Random(2025);
      this.crowns = [];
      this.leafEmitters = [];
      this.landmarks = [];
      this.islets = [];
      this.koi = [];

      this._buildBody();
      this._buildCrystals();
      this._buildTrees();
      this._buildGround();
      this._buildPond();
      this._buildWaterfall();
      this._buildLandmarks();
      this._buildIslets();
      this.fireflies = new NS.Fireflies(52, { radius: 8.6, ymin: 0.5, ymax: 4.2 });
      this.group.add(this.fireflies.points);
    }

    /* ----------------------------------------------------------- shape */
    /** Organic outline of the disc: radius multiplier for polar angle `a`. */
    rimScale(a) { return 1 + 0.045 * Math.sin(3 * a + 0.7) + 0.03 * Math.sin(5 * a + 2.1) + 0.02 * Math.sin(9 * a + 4.0); }
    radiusAt(a) { return this.radius * this.rimScale(a); }

    /** Walkable ground height at island-local (x,z); -Infinity beyond the rim (leaves keep falling). */
    heightAt(x, z) {
      const r = Math.sqrt(x * x + z * z);
      if (r > this.radiusAt(Math.atan2(z, x)) - 0.3) return -Infinity;
      let h = 0;
      for (let i = 0; i < this.landmarks.length; i++) {
        const v = this.landmarks[i].heightAt(x, z);
        if (v > h) h = v;
      }
      return h;
    }

    /* ------------------------------------------------------------ body */
    _buildBody() {
      const prof = [[0, 0]];
      [1.3, 2.6, 3.9, 5.2, 6.3, 7.4, 8.2, 9.0, 9.6, 10.0].forEach((r) => prof.push([r, 0]));   // flat grass (1..10)
      prof.push([10.0, -0.05]);
      prof.push([10.55, -0.45], [10.5, -0.95], [9.95, -1.7], [9.0, -2.8], [7.7, -4.2], [6.2, -5.6], [4.6, -6.9], [3.0, -8.0], [1.4, -8.9], [0, -9.6]);
      // profile indices: 0 centre, 1..10 grass, 11 edge, 12 lip, 13 grass fringe, 14 soil, 15.. rock, last = tip
      const b = new GeometryBuilder(61);
      const self = this;
      b.lathe(prof, 40, bodyColor, {}, {
        tone: 0.05,
        vertex(j, i, r, y, a) {
          const w = smoothstep(4, 10, j);
          let rr = r * (1 + (self.rimScale(a) - 1) * w);
          let yy = y;
          const amp = smoothstep(11, 15, j);
          if (amp > 0) {
            rr *= 1 + (hash2(i, j, 3) - 0.5) * 0.17 * amp;
            yy += (hash2(i, j, 7) - 0.5) * 0.55 * amp;
          }
          if (j === prof.length - 1) rr = 0;
          return [rr, yy];
        }
      });
      // stalactites hanging below the rock
      const rng = this.rng;
      const idx = [15, 16, 17];
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * TAU + rng.range(-0.25, 0.25);
        const j = idx[k % 3], t = rng.range(0.1, 0.9);
        const p0 = prof[j], p1 = prof[j + 1];
        const r = lerp(p0[0], p1[0], t) * 0.93, y = lerp(p0[1], p1[1], t);
        const dir = [Math.cos(a) * 0.3, -1, Math.sin(a) * 0.3];
        const rb = rng.range(0.5, 0.95), h = rng.range(1.5, 2.7);
        const soup = NS.frustumSoup(rb, 0.05, h, 6, {});
        soup.jitter(0.12, 40 + k);
        b.add(soup, bodyColor, { x: Math.cos(a) * r, y: y + 0.2, z: Math.sin(a) * r, m: basisFromDirection(dir) }, { tone: 0.05 });
      }
      // rocks on the rim
      for (let k = 0; k < 11; k++) {
        const a = rng.range(0, TAU), r = this.radiusAt(a) - rng.range(0.2, 0.8);
        b.ico(rng.range(0.22, 0.5), 0, rng.pick([0x9a8f9a, 0x8c8497, 0xa89c92]), { x: Math.cos(a) * r, y: 0.08, z: Math.sin(a) * r, sy: 0.7 }, { jitter: 0.2, seed: k, tone: 0.06 });
      }
      this.bodyMesh = new THREE.Mesh(b.build(), toonMaterial({ vertexColors: true }));
      this.bodyMesh.castShadow = true;
      this.bodyMesh.receiveShadow = true;
      this.bodyMesh.name = 'IslandBody';
      this.group.add(this.bodyMesh);
      this._prof = prof;
    }

    _buildCrystals() {
      const b = new GeometryBuilder(62);
      const rng = new Random(77);
      const cols = [0x62f0ff, 0x8ab4ff, 0xb98cff, 0x5af0c8];
      const prof = this._prof;
      const tips = [];
      for (let k = 0; k < 9; k++) {
        const a = rng.range(0, TAU), j = rng.int(16, 19), t = rng.range(0.2, 0.8);
        const p0 = prof[j], p1 = prof[j + 1];
        const r = lerp(p0[0], p1[0], t) * 0.97, y = lerp(p0[1], p1[1], t);
        const dir = NS.norm3(Math.cos(a) * 0.9, -0.55, Math.sin(a) * 0.9);
        const len = rng.range(0.7, 1.35), col = rng.pick(cols);
        const soup = NS.frustumSoup(0.17, 0.0, len, 5, {});
        const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
        b.add(soup, col, { x: bx, y: y, z: bz, m: basisFromDirection(dir) }, { tone: 0.12 });
        tips.push({ x: bx + dir[0] * len * 0.6, y: y + dir[1] * len * 0.6, z: bz + dir[2] * len * 0.6, col });
      }
      this.crystalMaterial = toonMaterial({ vertexColors: true, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 0.3 });
      enableEmissiveFromAlbedo(this.crystalMaterial);
      const m = new THREE.Mesh(b.build(), this.crystalMaterial);
      m.castShadow = false;
      this.group.add(m);
      // soft halos so the crystals read as glowing even without post-processing
      this.crystalHalos = [];
      for (let k = 0; k < 6; k++) {
        const tp = tips[k];
        const h = NS.createHalo(tp.col, rng.range(2.2, 3.4));
        h.position.set(tp.x, tp.y, tp.z);
        this.group.add(h);
        this.crystalHalos.push(h);
      }
    }

    /* ----------------------------------------------------------- trees */
    _crownGeometry(kind, palette, s, seed) {
      const b = new GeometryBuilder(seed);
      const base = hexToRGB(palette[0]), hi = hexToRGB(palette[1]);
      const colorFn = (x, y) => mixRGB(base, hi, clamp(y / (2.6 * s) + (vnoise(x * 1.7, y * 1.3, seed) - 0.5) * 0.5, 0, 1));
      const blobs = kind === 'ginkgo'
        ? [[0, 1.3, 0, 1.15, 1.35], [0.7, 0.8, 0.3, 0.8, 1.0], [-0.7, 0.9, -0.2, 0.85, 1.1], [0.1, 2.0, 0.0, 0.7, 0.9]]
        : [[0, 1.15, 0, 1.4, 1], [0.95, 0.75, 0.3, 1.0, 1], [-0.85, 0.85, -0.35, 1.05, 1], [0.2, 1.95, -0.2, 0.9, 1], [-0.25, 0.7, 0.95, 0.85, 1], [0.35, 0.65, -0.95, 0.8, 1]];
      blobs.forEach((c, i) => {
        b.ico(c[3] * s, 1, colorFn, { x: c[0] * s, y: c[1] * s, z: c[2] * s, sy: c[4] }, { jitter: 0.13, seed: seed + i, tone: 0.07 });
      });
      return b.build();
    }

    _buildTrees() {
      const trunks = new GeometryBuilder(63);
      const pines = new GeometryBuilder(64);
      this.crownMaterial = toonMaterial({ vertexColors: true });
      const rng = this.rng;
      LAYOUT.trees.forEach((T, n) => {
        const s = T.s;
        if (T.t === 'pine') {
          trunks.cyl(0.2 * s, 0.13 * s, 1.1 * s, 6, C.trunk, { x: T.x, y: 0, z: T.z }, { tone: 0.06 });
          const g = hexToRGB(0x2f8a58), gh = hexToRGB(0x46ab6c);
          const layers = [[1.25, 1.55, 0.7], [1.0, 1.35, 1.55], [0.75, 1.2, 2.4], [0.5, 1.0, 3.15]];
          layers.forEach((L, i) => {
            pines.cyl(L[0] * s, 0.04, L[1] * s, 7, (x, y) => mixRGB(g, gh, clamp((y - 0.6 * s) / (3.6 * s), 0, 1)), { x: T.x, y: L[2] * s, z: T.z, ry: i * 0.7 }, { tone: 0.06 });
          });
          return;
        }
        const h = (T.t === 'ginkgo' ? 1.7 : 1.55) * s;
        trunks.cyl(0.27 * s, 0.15 * s, h, 6, C.trunk, { x: T.x, y: 0, z: T.z }, { tone: 0.06 });
        // a pair of branches hint at the structure inside the crown
        trunks.beam([T.x, h * 0.7, T.z], [T.x + 0.55 * s, h * 1.05, T.z + 0.1 * s], 0.1 * s, 0.1 * s, C.trunk);
        trunks.beam([T.x, h * 0.75, T.z], [T.x - 0.5 * s, h * 1.1, T.z - 0.15 * s], 0.09 * s, 0.09 * s, C.trunk);
        const palette = T.t === 'ginkgo' ? [0xf3b92f, 0xf9dd5e] : MAPLE[T.hue % MAPLE.length];
        const mesh = new THREE.Mesh(this._crownGeometry(T.t, palette, s, 700 + n * 31), this.crownMaterial);
        mesh.position.set(T.x, h * 0.92, T.z);
        mesh.castShadow = true; mesh.receiveShadow = true;
        this.group.add(mesh);
        this.crowns.push({ mesh, phase: rng.range(0, TAU), amp: 0.022 });
        if (T.t === 'maple') {
          this.leafEmitters.push({ x: T.x, y: h * 0.92 + 1.1 * s, z: T.z, r: 1.3 * s });
          // carpet of fallen leaves under the tree
          pines.cyl(1.5 * s, 1.5 * s, 0.03, 9, palette[0], { x: T.x + 0.2, y: 0, z: T.z + 0.2 }, { tone: 0.12 });
          pines.cyl(0.9 * s, 0.9 * s, 0.045, 7, palette[1], { x: T.x - 0.5, y: 0, z: T.z + 0.6 }, { tone: 0.12 });
        }
      });
      const tm = new THREE.Mesh(trunks.build(), toonMaterial({ vertexColors: true }));
      tm.castShadow = true; tm.receiveShadow = true; this.group.add(tm);
      const pm = new THREE.Mesh(pines.build(), toonMaterial({ vertexColors: true }));
      pm.castShadow = true; pm.receiveShadow = true; this.group.add(pm);
    }

    /* ------------------------------------------- tufts, flowers, path */
    _isFree(x, z, margin) {
      for (const k of LAYOUT.keepOut) {
        const dx = x - k[0], dz = z - k[1];
        if (dx * dx + dz * dz < (k[2] + margin) * (k[2] + margin)) return false;
      }
      for (const T of LAYOUT.trees) {
        const dx = x - T.x, dz = z - T.z;
        if (dx * dx + dz * dz < 0.5) return false;
      }
      for (const path of LAYOUT.paths) {
        for (let i = 0; i < path.length - 1; i++) {
          const a = path[i], bb = path[i + 1];
          const vx = bb[0] - a[0], vz = bb[1] - a[1];
          const L2 = vx * vx + vz * vz;
          const t = clamp(((x - a[0]) * vx + (z - a[1]) * vz) / L2, 0, 1);
          const px = a[0] + vx * t - x, pz = a[1] + vz * t - z;
          if (px * px + pz * pz < 0.55 * 0.55) return false;
        }
      }
      return true;
    }

    _buildGround() {
      const rng = new Random(909);
      const b = new GeometryBuilder(65);
      const greens = [0x3f9e44, 0x56b94a, 0x76d058];
      // grass tufts (three tilted blades each)
      let placed = 0, guard = 0;
      while (placed < 190 && guard++ < 2000) {
        const a = rng.range(0, TAU), r = Math.sqrt(rng.next()) * 9.5;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (r > this.radiusAt(a) - 0.5 || !this._isFree(x, z, 0.2)) continue;
        const col = rng.pick(greens), blades = rng.int(3, 5);
        for (let k = 0; k < blades; k++) {
          const h = rng.range(0.22, 0.5);
          b.cone(0.045, h, 3, col, { x: x + rng.range(-0.1, 0.1), y: 0, z: z + rng.range(-0.1, 0.1), rx: rng.range(-0.4, 0.4), rz: rng.range(-0.4, 0.4) });
        }
        placed++;
      }
      // flower clusters (spider lilies, cosmos, daisies)
      const fcols = [0xe8334a, 0xff6f91, 0xffd447, 0xffffff, 0xff9a3c];
      const centres = [[-7.0, 4.5], [-2.0, 6.6], [6.5, 5.0], [7.4, -3.8], [-6.4, -1.8], [0.5, -6.0], [2.5, 1.8], [-2.0, -2.8]];
      let guard2 = 0, nf = 0;
      centres.forEach((c, ci) => {
        const col = fcols[ci % fcols.length], col2 = rng.pick(fcols);
        for (let k = 0; k < 9 && guard2 < 400; k++, guard2++) {
          const x = c[0] + rng.gauss() * 0.7, z = c[1] + rng.gauss() * 0.7;
          if (Math.hypot(x, z) > 9.2 || !this._isFree(x, z, 0.1)) continue;
          const h = rng.range(0.28, 0.45);
          b.cyl(0.014, 0.01, h, 4, 0x3f9e44, { x, y: 0, z });
          b.ico(0.075, 0, k % 3 === 0 ? col2 : col, { x, y: h + 0.02, z, sy: 0.8 }, { tone: 0.08 });
          nf++;
        }
      });
      // path stones
      const st = [0xcfc7b5, 0xbdb4a4, 0xd9d1bf];
      LAYOUT.paths.forEach((path) => {
        let carry = 0;
        for (let i = 0; i < path.length - 1; i++) {
          const a = path[i], bb = path[i + 1];
          const L = Math.hypot(bb[0] - a[0], bb[1] - a[1]);
          for (let d = carry; d < L; d += 0.58) {
            const t = d / L;
            const x = lerp(a[0], bb[0], t) + rng.range(-0.1, 0.1), z = lerp(a[1], bb[1], t) + rng.range(-0.1, 0.1);
            const rad = rng.range(0.24, 0.34);
            b.cyl(rad, rad * 0.92, 0.07, 7, rng.pick(st), { x, y: 0, z, ry: rng.range(0, TAU), sx: rng.range(1, 1.35) }, { tone: 0.05 });
            carry = d + 0.58 - L;
          }
        }
      });
      const m = new THREE.Mesh(b.build(), toonMaterial({ vertexColors: true }));
      m.receiveShadow = true;
      this.group.add(m);
    }

    /* ------------------------------------------------------ pond + water */
    _buildPond() {
      const [cx, cz, rx, rz] = LAYOUT.pond;
      const sandMat = toonMaterial({ color: 0xd9c9a0 });
      const sandGeo = new THREE.CircleGeometry(1, 40); sandGeo.rotateX(-Math.PI / 2);
      const sand = new THREE.Mesh(sandGeo, sandMat);
      sand.position.set(cx, 0.03, cz); sand.scale.set(rx + 0.35, 1, rz + 0.35); sand.receiveShadow = true;
      this.group.add(sand);

      const tex = Tex.ripples();
      tex.repeat.set(1.8, 1.4);
      this.waterTex = tex;
      this.waterMaterial = toonMaterial({ map: tex, color: 0x5cc4ea, emissive: 0x1d7fb0, emissiveIntensity: 0.3 });
      const geo = new THREE.CircleGeometry(1, 40); geo.rotateX(-Math.PI / 2);
      const water = new THREE.Mesh(geo, this.waterMaterial);
      water.position.set(cx, 0.06, cz); water.scale.set(rx, 1, rz); water.receiveShadow = true;
      this.group.add(water);

      // stream spilling over the rim towards the waterfall
      const ang = Math.atan2(cz, cx);
      this.fallAngle = ang;
      const rimR = this.radiusAt(ang);
      const startR = Math.hypot(cx, cz) + 1.2, endR = rimR + 0.1;
      const mid = (startR + endR) / 2;
      const stream = new THREE.Mesh(new THREE.PlaneGeometry(endR - startR, 0.85), this.waterMaterial);
      stream.rotation.x = -Math.PI / 2;
      stream.rotation.z = -ang; // after the X rotation the plane's length axis (local X) must run along (cos a, 0, sin a)
      stream.position.set(Math.cos(ang) * mid, 0.065, Math.sin(ang) * mid);
      this.group.add(stream);

      // rocks and lily pads
      const b = new GeometryBuilder(66);
      const rng = new Random(321);
      for (let k = 0; k < 15; k++) {
        const t = (k / 15) * TAU + rng.range(-0.1, 0.1);
        const ex = cx + Math.cos(t) * (rx + 0.3), ez = cz + Math.sin(t) * (rz + 0.3);
        if (Math.hypot(ex, ez) > this.radiusAt(Math.atan2(ez, ex)) - 0.4) continue;
        if (k === 0) continue;
        b.ico(rng.range(0.18, 0.36), 0, rng.pick([0x9a8f9a, 0x8c8497, 0xa89c92]), { x: ex, y: 0.08, z: ez, sy: 0.75 }, { jitter: 0.2, seed: k, tone: 0.06 });
      }
      for (let k = 0; k < 4; k++) {
        const t = rng.range(0, TAU), rr = rng.range(0.2, 0.75);
        const px = cx + Math.cos(t) * rr * rx * 0.8, pz = cz + Math.sin(t) * rr * rz * 0.8;
        b.cyl(0.26, 0.26, 0.02, 9, 0x3fae52, { x: px, y: 0.065, z: pz }, { tone: 0.06 });
        if (k < 2) b.ico(0.09, 0, 0xff9ac0, { x: px + 0.04, y: 0.13, z: pz, sy: 0.8 });
      }
      const rocks = new THREE.Mesh(b.build(), toonMaterial({ vertexColors: true }));
      rocks.castShadow = true; rocks.receiveShadow = true;
      this.group.add(rocks);

      // koi
      const koiMat = toonMaterial({ vertexColors: true });
      [[0xff6a2a, 0.62, 0.9, 0], [0xfff2e6, 0.5, -0.7, 2.4]].forEach((spec) => {
        const kb = new GeometryBuilder(67);
        kb.sphere(0.2, spec[0], { sx: 1.7, sy: 0.45, sz: 0.7 }, { ws: 8, hs: 6 });
        kb.cone(0.14, 0.34, 4, spec[0], { x: -0.38, rz: Math.PI / 2, sy: 1, sx: 1, sz: 0.3 });
        kb.sphere(0.07, 0xe8334a, { x: 0.08, y: 0.07, sx: 1.4, sy: 0.6, sz: 0.8 }, { ws: 6, hs: 4 });
        const mesh = new THREE.Mesh(kb.build(), koiMat);
        mesh.position.set(cx, 0.1, cz);
        this.group.add(mesh);
        this.koi.push({ mesh, speed: spec[2], phase: spec[3], r: spec[1] });
      });
    }

    _buildWaterfall() {
      const ang = this.fallAngle;
      const rimR = this.radiusAt(ang) + 0.14;
      const height = 22;
      this.fallUniforms = {
        uTime: { value: 0 }, uLight: { value: 1 },
        uColor: { value: new THREE.Color(0x6ecbf5) }, uFoam: { value: new THREE.Color(0xffffff) }
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.fallUniforms,
        vertexShader: 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}',
        fragmentShader: [
          'uniform float uTime; uniform float uLight; uniform vec3 uColor; uniform vec3 uFoam;',
          'varying vec2 vUv;',
          GLSL_SRGB,
          'void main() {',
          '  float t = 1.0 - vUv.y;', // 0 at the lip, 1 at the bottom
          '  float s1 = sin(vUv.x * 40.0 + sin(t * 10.0 - uTime * 2.2) * 1.4);',
          '  float flow = fract(t * 5.0 - uTime * 1.1 + vUv.x * 2.0);',
          '  float streak = smoothstep(0.55, 0.95, s1 * 0.5 + 0.5) * 0.6 + smoothstep(0.72, 1.0, flow) * 0.35;',
          '  float edge = smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.8, 1.0, vUv.x));',
          '  float fade = (1.0 - smoothstep(0.25, 1.0, t)) * smoothstep(0.0, 0.02, t);',
          '  float alpha = edge * fade * (0.5 + 0.45 * streak);',
          '  vec3 col = mix(uColor, uFoam, streak) * uLight;',
          '  gl_FragColor = vec4(toSRGB(col), alpha);',
          '}'
        ].join('\n'),
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, height), mat);
      mesh.position.set(Math.cos(ang) * rimR, -0.35 - height / 2, Math.sin(ang) * rimR);
      mesh.rotation.y = Math.atan2(Math.cos(ang), Math.sin(ang)); // face outwards
      mesh.renderOrder = 4;
      mesh.name = 'Waterfall';
      this.group.add(mesh);
      this.waterfall = mesh;
    }

    /* ------------------------------------------------------- landmarks */
    _buildLandmarks() {
      const add = (lm, x, z, ry) => {
        lm.place(x, 0, z, ry || 0);
        this.group.add(lm.group);
        this.landmarks.push(lm);
        return lm;
      };
      this.tower = add(new NS.TokyoTower(), LAYOUT.tower[0], LAYOUT.tower[1]);
      this.tower.delay = 0.0;
      this.fuji = add(new NS.FujiMountain({ radius: 3.0, height: 5.4 }), LAYOUT.fuji[0], LAYOUT.fuji[1], 0.25);
      this.fuji.delay = 0.25;
      this.pagoda = add(new NS.Pagoda(), LAYOUT.pagoda[0], LAYOUT.pagoda[1], -0.5);
      this.pagoda.delay = 0.1;
      this.torii = add(new NS.ToriiGate(), LAYOUT.torii[0], LAYOUT.torii[1], 0.51);
      this.torii.delay = 0.15;
      this.lanterns = add(new NS.StoneLanterns(LAYOUT.lanterns), 0, 0, 0);
      this.lanterns.delay = 0.2;
      this.bridge = add(new NS.ArchBridge({ half: 3.0, arch: 0.95 }), LAYOUT.pond[0], LAYOUT.pond[1], 0);
      this.bridge.delay = 0.3;
    }

    /** Called by DayNightCycle every frame: 0 = lamps off, 1 = fully lit. */
    setIllumination(level, time) {
      for (let i = 0; i < this.landmarks.length; i++) this.landmarks[i].setIllumination(level, time);
    }

    /* ---------------------------------------------------------- islets */
    _buildIslets() {
      // one shared (unit-size) body; each islet is just a scaled copy with its own tree
      const prof = [[0, 0], [0.8, 0], [1.4, 0], [1.7, -0.15], [1.65, -0.5], [1.3, -1.0], [0.9, -1.65], [0.5, -2.3], [0, -2.9]];
      const body = new GeometryBuilder(68);
      body.lathe(prof, 14, (x, y, z, nx, ny) => bodyColor(x * 1.2, y * 1.2, z * 1.2, nx, ny), {}, {
        tone: 0.05,
        vertex(j, i, r, y) {
          const n = (hash2(i, j, 5) - 0.5);
          return [j === prof.length - 1 ? 0 : r * (1 + n * 0.14), y + (j > 3 ? hash2(i, j, 9) - 0.5 : 0) * 0.35];
        }
      });
      const bodyGeo = body.build();
      const bodyMat = toonMaterial({ vertexColors: true });
      // Each islet drifts in a lazy arc (a = a0 + sweep·sin(ωt)) instead of a full orbit, so the set
      // always stays in the back / side half of the default view and never crowds the HUD corners.
      const specs = [
        { r: 17.5, a: -2.55, y: 5.5, s: 1.15, speed: 0.16, sweep: 0.3, tree: 0 },
        { r: 23.5, a: -0.75, y: 9.5, s: 1.35, speed: 0.12, sweep: 0.3, tree: 0 },
        { r: 21.0, a: -0.2, y: -2.0, s: 0.9, speed: 0.14, sweep: 0.25, tree: 1 },
        { r: 18.5, a: -2.8, y: -4.0, s: 0.75, speed: 0.18, sweep: 0.3, tree: 2 }
      ];
      const treeGeos = [
        this._crownGeometry('maple', MAPLE[2], 0.55, 901),
        this._crownGeometry('maple', MAPLE[1], 0.5, 902),
        this._crownGeometry('ginkgo', [0xf3b92f, 0xf9dd5e], 0.5, 903)
      ];
      const trunkB = new GeometryBuilder(69);
      trunkB.cyl(0.14, 0.08, 0.8, 6, C.trunk, {}, { tone: 0.05 });
      const trunkGeo = trunkB.build();
      const trunkMat = toonMaterial({ vertexColors: true });
      specs.forEach((sp, i) => {
        const g = new THREE.Group();
        const rock = new THREE.Mesh(bodyGeo, bodyMat);
        rock.castShadow = true; rock.receiveShadow = true;
        g.add(rock);
        const trunk = new THREE.Mesh(trunkGeo, trunkMat); trunk.position.set(0.1, 0, 0.0); trunk.castShadow = true;
        const crown = new THREE.Mesh(treeGeos[sp.tree], this.crownMaterial);
        crown.position.set(0.1, 0.72, 0); crown.castShadow = true;
        g.add(trunk, crown);
        g.scale.setScalar(sp.s);
        this.group.add(g);
        this.islets.push({ group: g, spec: sp, phase: i * 1.7 });
      });
    }

    /* ---------------------------------------------------------- update */
    /**
     * @param env  DayNightCycle.state  (night, daylight …)
     */
    update(dt, time, env) {
      // --- gentle floating: two incommensurate sines = never repeats exactly -----------------
      this.bobY = Math.sin(time * 0.9) * 0.28 + Math.sin(time * 0.37 + 1.3) * 0.12;
      this.group.position.y = this.bobY;
      this.group.rotation.z = Math.sin(time * 0.55) * 0.012;
      this.group.rotation.x = Math.sin(time * 0.43 + 0.8) * 0.01;

      for (let i = 0; i < this.crowns.length; i++) {
        const c = this.crowns[i];
        c.mesh.rotation.z = Math.sin(time * 1.1 + c.phase) * c.amp;
        c.mesh.rotation.x = Math.sin(time * 0.9 + c.phase * 1.7) * c.amp * 0.7;
      }

      // --- water --------------------------------------------------------------------------------
      this.waterTex.offset.x += dt * 0.012;
      this.waterTex.offset.y += dt * 0.006;
      this.fallUniforms.uTime.value = time;
      this.fallUniforms.uLight.value = 0.3 + 0.7 * env.daylight;
      const [cx, cz, rx, rz] = LAYOUT.pond;
      for (const k of this.koi) {
        const a = time * k.speed * 0.5 + k.phase;
        k.mesh.position.set(cx + Math.cos(a) * rx * k.r, 0.1, cz + Math.sin(a) * rz * k.r);
        // heading = tangent of the ellipse
        const tx = -Math.sin(a) * rx * Math.sign(k.speed), tz = Math.cos(a) * rz * Math.sign(k.speed);
        k.mesh.rotation.y = -Math.atan2(tz, tx);
        k.mesh.rotation.z = Math.sin(time * 4 + k.phase) * 0.08;
      }

      // --- crystals: stronger glow at night ------------------------------------------------------
      const glow = 0.28 + 0.9 * env.night;
      this.crystalMaterial.emissiveIntensity = glow;
      for (let i = 0; i < this.crystalHalos.length; i++) {
        const h = this.crystalHalos[i];
        h.visible = env.night > 0.05;
        h.material.opacity = env.night * (0.28 + 0.12 * Math.sin(time * 1.3 + i * 2.1));
      }

      // --- islets drift along their arcs around the main island and bob independently ------------
      for (let i = 0; i < this.islets.length; i++) {
        const it = this.islets[i], sp = it.spec;
        const a = sp.a + sp.sweep * Math.sin(time * sp.speed + it.phase);
        it.group.position.set(Math.cos(a) * sp.r, sp.y + Math.sin(time * 0.7 + it.phase) * 0.35, Math.sin(a) * sp.r);
        it.group.rotation.y = time * 0.05 + it.phase;
      }

      for (let i = 0; i < this.landmarks.length; i++) this.landmarks[i].update(dt, time, env);
      this.fireflies.update(time, env.fireflies);
    }

    dispose() {
      NS.disposeObject(this.group);
    }
  }

  Object.assign(NS, { Island, ISLAND_LAYOUT: LAYOUT });
})(window.TokyoIsland);
