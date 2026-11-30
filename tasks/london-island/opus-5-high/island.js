/* =============================================================================
 * island.js — the floating island itself plus all of its scenery:
 *   rock body, grass cap, the river Thames (animated ribbon), riverside
 *   promenades, waterfalls spilling off the rim, trees, townhouses, lamp posts,
 *   boats and the cloud layers.
 *
 * All seasonal surfaces share a small set of materials which are re-tinted once
 * per frame from the season weight vector, so swapping seasons costs a handful
 * of colour lerps instead of touching hundreds of meshes.
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD;
  const M = LD.M;

  const TOP_R = 24;            // island grass radius
  const RIVER_W = 7.2;         // Thames width
  const BRIDGE_T = 0.76;       // where Tower Bridge crosses the river curve

  class Island {
    constructor(THREE, quality) {
      this.THREE = THREE;
      this.q = quality;
      this.group = new THREE.Group();
      this.baseY = 0;

      this.seasonMats = [];    // [{ mat, key, prop }]
      this.rnd = LD.rng(1066); // 1066 — a good English seed

      this._scratchC = new THREE.Color();
      this._white = new THREE.Color(0xffffff);

      this._buildMaterials();
      this._buildRiverCurve();
      this._buildBody();
      this._buildRiver();
      this._buildWaterfalls();
      this._buildVegetation();
      this._buildTown();
      this._buildLamps();
      this._buildBoats();
      this._buildClouds();
    }

    /* ----------------------------------------------------------- shared --- */
    _buildMaterials() {
      const THREE = this.THREE;
      const reg = (mat, key, prop) => { this.seasonMats.push({ mat: mat, key: key, prop: prop || 'color' }); return mat; };

      this.matGrass     = reg(LD.toon(THREE, 0x62bb35, { soft: true }), 'grass');
      this.matGrassDark = reg(LD.toon(THREE, 0x3f8c28), 'grassDark');
      this.matCliff     = reg(LD.toon(THREE, 0xa98a67, { flat: true }), 'cliff');
      this.matSand      = reg(LD.toon(THREE, 0xe8d6a4), 'sand');
      this.matFoliage   = reg(LD.toon(THREE, 0x3f9b42, { flat: true }), 'foliage');
      this.matFoliage2  = reg(LD.toon(THREE, 0x2f8238, { flat: true }), 'foliage2');
      this.matRoof      = reg(LD.toon(THREE, 0xa8503f), 'roof');
      this.matWater     = reg(LD.toon(THREE, 0x3fc6e8, { soft: true, transparent: true, opacity: 0.88 }), 'water');

      this.matTrunk  = LD.toon(THREE, 0x6b4a32, { flat: true });
      this.matWall   = LD.toon(THREE, 0xf2e6d2, { soft: true });
      this.matWall2  = LD.toon(THREE, 0xdcc6b0, { soft: true });
      this.matStone  = LD.toon(THREE, 0xbdb3a6, { soft: true });
      this.matMetal  = LD.toon(THREE, 0x40464f);
      this.matRed    = LD.toon(THREE, 0xc0322c, { soft: true });

      /* Every window in town shares ONE emissive material, so "lights on at
         dusk" is a single assignment (see applyAtmosphere). */
      this.matWindow = LD.toon(THREE, 0x2a3550, { emissive: 0xffc46b, emissiveIntensity: 0 });

      this.matCloud = LD.toon(THREE, 0xffffff, { soft: true });
      this.matFoam  = LD.flat(THREE, 0xffffff, {
        transparent: true, opacity: 0.4, depthWrite: false, additive: true
      });
      // NOTE: clone the cached stripe texture — foam and waterfall need their
      // own repeat/offset while still sharing the same canvas image.
      this.matFoam.map = LD.tex.fall(THREE).clone();
      this.matFoam.map.needsUpdate = true;
      this.matFoam.map.repeat.set(1, 8);

      this.matFall = LD.flat(THREE, 0xd8f4ff, {
        transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide
      });
      this.matFall.map = LD.tex.fall(THREE);
      this.matFall.map.repeat.set(1.5, 2.2);

      this.matMist = LD.flat(THREE, 0xffffff, {
        transparent: true, opacity: 0.28, depthWrite: false
      });
      this.matMist.map = LD.tex.soft(THREE);
    }

    /* ------------------------------------------------------ river curve --- */
    _buildRiverCurve() {
      const THREE = this.THREE;
      // Gentle S-shape crossing the whole island, running off both rims.
      this.riverCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-30, 0, -7),
        new THREE.Vector3(-17, 0, -1.5),
        new THREE.Vector3(-4, 0, 3.2),
        new THREE.Vector3(8, 0, 1.4),
        new THREE.Vector3(17.5, 0, -3.2),
        new THREE.Vector3(30, 0, -8)
      ], false, 'catmullrom', 0.4);

      /* Pre-sample position + side-vector so scenery placement and the ribbon
         builder never have to evaluate the curve again at runtime.          */
      this.SAMPLES = 72;
      this.rSamples = [];
      for (let i = 0; i < this.SAMPLES; i++) {
        const t = i / (this.SAMPLES - 1);
        const p = this.riverCurve.getPointAt(t);
        const tan = this.riverCurve.getTangentAt(t);
        const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
        this.rSamples.push({ t: t, p: p, tan: tan, side: side });
      }
    }

    /** Approximate distance from a point to the river centreline (xz plane). */
    distToRiver(x, z) {
      let best = 1e9;
      for (let i = 0; i < this.SAMPLES; i++) {
        const p = this.rSamples[i].p;
        const dx = p.x - x, dz = p.z - z;
        const d = dx * dx + dz * dz;
        if (d < best) best = d;
      }
      return Math.sqrt(best);
    }

    /** Frame (position + basis) along the river, for bridges and boats. */
    riverFrame(t) {
      const i = M.clamp(Math.round(t * (this.SAMPLES - 1)), 0, this.SAMPLES - 1);
      return this.rSamples[i];
    }

    /* -------------------------------------------------------- the rock ---- */
    _buildBody() {
      const THREE = this.THREE;
      const g = this.group;

      // Grass cap: a thick low-poly disc with a wobbly rim and domed top.
      const capGeo = new THREE.CylinderGeometry(TOP_R, TOP_R * 0.97, 3.2, 15, 2);
      // Wobble the rim in X/Z but keep Y almost untouched: the lawn must stay
      // flat because every prop is placed on the y = 0 plane.
      LD.jitter(capGeo, 1.5, 11, [1, 0.09, 1]);
      const cap = LD.mesh(THREE, capGeo, this.matGrass, { pos: [0, -1.6, 0] });
      g.add(cap);

      /* A whisper of a dome so the lawn is not a perfect disc. Its apex is only
         +0.12 above y = 0 — props stand on the y = 0 plane, so anything taller
         would bury them. */
      const domeGeo = new THREE.SphereGeometry(TOP_R * 0.98, 18, 6, 0, M.TAU, 0, Math.PI * 0.5);
      domeGeo.scale(1, 0.03, 1);
      g.add(LD.mesh(THREE, domeGeo, this.matGrass, { pos: [0, -0.58, 0] }));

      // Rock underside: stacked, shrinking, jittered cylinders + a cone tip.
      const rockGroup = new THREE.Group();
      let r = TOP_R * 0.99, y = -3.2;
      const layers = [
        [0.92, 4.0], [0.80, 4.4], [0.62, 4.6], [0.45, 4.2], [0.30, 3.4]
      ];
      for (let i = 0; i < layers.length; i++) {
        const rNext = TOP_R * layers[i][0], h = layers[i][1];
        const geo = new THREE.CylinderGeometry(r, rNext, h, 13, 1);
        LD.jitter(geo, 1.6, 23 + i, [1, 0.5, 1]);
        rockGroup.add(LD.mesh(THREE, geo, this.matCliff, { pos: [0, y - h / 2, 0] }));
        y -= h; r = rNext;
      }
      const tipGeo = new THREE.ConeGeometry(r, 11, 11, 2);
      LD.jitter(tipGeo, 1.4, 77, [1, 0.6, 1]);
      rockGroup.add(LD.mesh(THREE, tipGeo, this.matCliff, { pos: [0, y - 5.5, 0], rot: [Math.PI, 0.3, 0] }));

      // A few boulders breaking the cone outline.
      for (let i = 0; i < 9; i++) {
        const a = this.rnd() * M.TAU;
        const rad = TOP_R * (0.35 + this.rnd() * 0.55);
        const yy = -4 - this.rnd() * 14;
        const s = 1.6 + this.rnd() * 3.4;
        const geo = new THREE.IcosahedronGeometry(s, 0);
        rockGroup.add(LD.mesh(THREE, geo, this.matCliff, {
          pos: [Math.cos(a) * rad * (1 - Math.abs(yy) / 34), yy, Math.sin(a) * rad * (1 - Math.abs(yy) / 34)],
          rot: [this.rnd() * 3, this.rnd() * 3, this.rnd() * 3]
        }));
      }
      g.add(rockGroup);

      // Grass overhang lip: dark green ring just under the rim.
      const lipGeo = new THREE.CylinderGeometry(TOP_R * 1.01, TOP_R * 0.93, 1.1, 15, 1);
      LD.jitter(lipGeo, 1.2, 41, [1, 0.2, 1]);
      g.add(LD.mesh(THREE, lipGeo, this.matGrassDark, { pos: [0, -3.1, 0] }));
    }

    /* ----------------------------------------------- Thames + promenade --- */
    /**
     * Build a ribbon mesh that follows the river samples.
     *   `width`     ribbon width,  `offset` sideways shift (for the promenades)
     *   `y`         height above the lawn,  `uvRepeat` tiling along the flow
     *
     * The river curve deliberately runs past the island so it can spill off the
     * rim, so each ribbon is trimmed to the contiguous stretch where BOTH of its
     * edges are still over the grass — otherwise slabs of water would float in
     * mid-air outside the island. The surviving index range is stored in
     * `mesh.userData.range` (the waterfalls hook onto the water's last sample).
     */
    _ribbon(width, offset, y, material, uvRepeat) {
      const THREE = this.THREE;
      const n = this.SAMPLES, half = width * 0.5, lim = TOP_R - 0.9;
      const inside = (i) => {
        const s = this.rSamples[i];
        const cx = s.p.x + s.side.x * offset, cz = s.p.z + s.side.z * offset;
        const lr = Math.hypot(cx + s.side.x * half, cz + s.side.z * half);
        const rr = Math.hypot(cx - s.side.x * half, cz - s.side.z * half);
        return Math.max(lr, rr) <= lim;
      };
      let i0 = 0; while (i0 < n - 1 && !inside(i0)) i0++;
      let i1 = n - 1; while (i1 > i0 && !inside(i1)) i1--;
      const m = Math.max(2, i1 - i0 + 1);

      const pos = new Float32Array(m * 2 * 3);
      const uv = new Float32Array(m * 2 * 2);
      const idx = [];
      for (let k = 0; k < m; k++) {
        const s = this.rSamples[i0 + k];
        const cx = s.p.x + s.side.x * offset, cz = s.p.z + s.side.z * offset;
        const li = k * 6, ui = k * 4;
        pos[li + 0] = cx + s.side.x * half; pos[li + 1] = y; pos[li + 2] = cz + s.side.z * half;
        pos[li + 3] = cx - s.side.x * half; pos[li + 4] = y; pos[li + 5] = cz - s.side.z * half;
        const v = (k / (m - 1)) * (uvRepeat || 1);
        uv[ui + 0] = 0; uv[ui + 1] = v;
        uv[ui + 2] = 1; uv[ui + 3] = v;
        if (k < m - 1) {
          const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
          idx.push(a, c, b, b, c, d);   // winding chosen so normals point up
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData.range = [i0, i1];
      return mesh;
    }

    _buildRiver() {
      const THREE = this.THREE;
      /* The grass cap is a solid disc, so the Thames is layered ON TOP of it
         as a stack of ribbons with small y gaps (no z-fighting, no CSG):
            +0.02 dark grass shoreline   (widest)
            +0.05 sandy bank
            +0.07 stone promenades       (outside the bank)
            +0.14 water surface          (ripples stay within +-0.07)
            +0.25 scrolling highlight sheet
         Keeping the gaps >= 0.02 world units is plenty at our camera range. */
      this.group.add(this._ribbon(RIVER_W + 6.2, 0, 0.02, this.matGrassDark));
      this.group.add(this._ribbon(RIVER_W + 3.4, 0, 0.05, this.matSand));

      this.WATER_Y = 0.14;
      this.water = this._ribbon(RIVER_W, 0, this.WATER_Y, this.matWater);
      this.water.renderOrder = 1;
      this.group.add(this.water);
      // Cache the rest pose: ripples are a per-frame displacement of this.
      const p = this.water.geometry.attributes.position;
      this.waterBase = Float32Array.from(p.array);
      this.waterPos = p;

      // Scrolling highlight sheet for the "micro wave" sparkle.
      this.foam = this._ribbon(RIVER_W * 0.92, 0, 0.25, this.matFoam, 6);
      this.foam.renderOrder = 2;
      this.group.add(this.foam);

      // Stone promenades on both banks.
      this.group.add(this._ribbon(2.2, (RIVER_W + 3.4) * 0.5 + 1.2, 0.07, this.matStone));
      this.group.add(this._ribbon(2.2, -(RIVER_W + 3.4) * 0.5 - 1.2, 0.07, this.matStone));
    }

    /* ------------------------------------------------------ waterfalls ---- */
    _buildWaterfalls() {
      const THREE = this.THREE;
      this.falls = [];
      /* Spill the Thames off both rims — the signature floating-island look.
         The curtains hang exactly where the water ribbon was trimmed. */
      const range = this.water.userData.range;
      const ends = [this.rSamples[range[0]], this.rSamples[range[1]]];
      this.fallGroups = [];
      ends.forEach((s, k) => {
        /* k === 0 is the upstream rim, where "outward" is -tangent.
           Walk `push` units along that direction so the curtain hangs just
           beyond the wobbly grass rim instead of cutting through it. The
           tangent is not perfectly radial, hence the 0.85 fudge factor.    */
        const dir = k === 0 ? -1 : 1;
        const rEnd = Math.hypot(s.p.x, s.p.z);
        const push = M.clamp((TOP_R + 0.8 - rEnd) / 0.85, 1.0, 7.0);

        const grp = new THREE.Group();
        // Main curtain: starts at the water line and falls into the void.
        const m = new THREE.Mesh(new THREE.PlaneGeometry(RIVER_W * 1.1, 26, 1, 1), this.matFall);
        m.castShadow = m.receiveShadow = false;
        m.position.y = -13;
        grp.add(m);
        // Spray fanning out further down.
        const m2 = new THREE.Mesh(new THREE.PlaneGeometry(RIVER_W * 1.9, 10, 1, 1), this.matFall);
        m2.castShadow = m2.receiveShadow = false;
        m2.position.y = -27;
        grp.add(m2);
        // Nearly flat "tongue" bridging the trimmed water edge and the lip.
        const lipLen = push + 1.6;
        const lip = new THREE.Mesh(new THREE.PlaneGeometry(RIVER_W * 1.02, lipLen, 1, 1), this.matFall);
        lip.castShadow = lip.receiveShadow = false;
        lip.rotation.x = -Math.PI / 2 + 0.1;       // normal points up
        lip.position.set(0, 0.04, -lipLen / 2);    // extends back upstream
        grp.add(lip);
        // Mist puffs where it leaves the rim.
        for (let i = 0; i < 4; i++) {
          const puff = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), this.matMist);
          puff.castShadow = puff.receiveShadow = false;
          puff.position.set((this.rnd() - 0.5) * 6, -1 - this.rnd() * 4, 0.5 + this.rnd() * 2);
          grp.add(puff);
          this.falls.push({ puff: puff });
        }

        /* Orientation: with rotation.y = ang the group's local +Z is the river
           tangent, so the curtain's face looks downstream and its width spans
           the river. The upstream rim just adds 180°.                       */
        const ang = Math.atan2(s.tan.x, s.tan.z);
        grp.position.set(s.p.x + s.tan.x * push * dir, this.WATER_Y - 0.02,
                         s.p.z + s.tan.z * push * dir);
        grp.rotation.y = dir > 0 ? ang : ang + Math.PI;
        this.group.add(grp);
        this.fallGroups.push(grp);
      });
    }

    /* ------------------------------------------------------ vegetation ---- */
    _makeTree(kind) {
      const THREE = this.THREE;
      const g = new THREE.Group();
      if (!this._treeGeo) {
        this._treeGeo = {
          trunk: new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6),
          blob: new THREE.IcosahedronGeometry(1.7, 0),
          cone: new THREE.ConeGeometry(1.9, 3.0, 7)
        };
      }
      const G = this._treeGeo;
      g.add(LD.mesh(THREE, G.trunk, this.matTrunk, { pos: [0, 1.6, 0] }));
      if (kind === 0) {
        // Rounded deciduous crown out of three overlapping blobs.
        const mats = [this.matFoliage, this.matFoliage2, this.matFoliage];
        const offs = [[0, 4.1, 0, 1.25], [-1.0, 3.4, 0.5, 0.85], [1.0, 3.6, -0.4, 0.95]];
        for (let i = 0; i < 3; i++) {
          g.add(LD.mesh(THREE, G.blob, mats[i], {
            pos: [offs[i][0], offs[i][1], offs[i][2]], scale: offs[i][3]
          }));
        }
      } else {
        for (let i = 0; i < 3; i++) {
          g.add(LD.mesh(THREE, G.cone, i % 2 ? this.matFoliage2 : this.matFoliage, {
            pos: [0, 3.0 + i * 1.5, 0], scale: 1 - i * 0.26
          }));
        }
      }
      return g;
    }

    /** Rejection-sample a free spot on the grass (away from river + blockers). */
    _freeSpot(minR, maxR, riverClear, blockers) {
      for (let tries = 0; tries < 40; tries++) {
        const a = this.rnd() * M.TAU;
        const rad = minR + this.rnd() * (maxR - minR);
        const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
        if (this.distToRiver(x, z) < riverClear) continue;
        let ok = true;
        for (let i = 0; i < blockers.length; i++) {
          const b = blockers[i];
          const dx = b[0] - x, dz = b[1] - z;
          if (dx * dx + dz * dz < b[2] * b[2]) { ok = false; break; }
        }
        if (ok) return [x, z];
      }
      return null;
    }

    _buildVegetation() {
      const THREE = this.THREE;
      /* Keep-out circles [x, z, radius] so trees and houses never grow inside
         a landmark. The bridge needs three of them because its deck occupies a
         long corridor across the river.                                      */
      const bf = this.riverFrame(BRIDGE_T);
      this.blockers = [
        [-3, -7, 10],    // Big Ben
        [3, 12.6, 11],   // London Eye
        [bf.p.x, bf.p.z, 7],                                           // bridge centre
        [bf.p.x + bf.side.x * 8, bf.p.z + bf.side.z * 8, 5],           // north approach
        [bf.p.x - bf.side.x * 8, bf.p.z - bf.side.z * 8, 5]            // south approach
      ];
      const count = this.q.trees;
      this.trees = [];
      for (let i = 0; i < count; i++) {
        const spot = this._freeSpot(4, TOP_R - 2.5, RIVER_W * 0.5 + 3.5, this.blockers);
        if (!spot) continue;
        const kind = this.rnd() < 0.42 ? 1 : 0;
        const t = this._makeTree(kind);
        const s = 0.75 + this.rnd() * 0.75;
        t.position.set(spot[0], -0.05, spot[1]);
        t.scale.setScalar(s);
        t.rotation.y = this.rnd() * M.TAU;
        this.group.add(t);
        this.trees.push({ obj: t, sway: this.rnd() * M.TAU, amp: 0.02 + this.rnd() * 0.03 });
        this.blockers.push([spot[0], spot[1], 2.4]);
      }

      // Grass tufts + flower dots for texture on the lawn (cheap flat quads).
      if (!this._tuftGeo) this._tuftGeo = new THREE.ConeGeometry(0.22, 0.9, 4);
      const tuftMat = this.matGrassDark;
      for (let i = 0; i < this.q.tufts; i++) {
        const spot = this._freeSpot(3, TOP_R - 1.5, RIVER_W * 0.5 + 2.2, []);
        if (!spot) continue;
        const t = LD.mesh(THREE, this._tuftGeo, tuftMat, {
          pos: [spot[0], 0.25, spot[1]], cast: false,
          rot: [0, this.rnd() * 3, (this.rnd() - 0.5) * 0.4]
        });
        this.group.add(t);
      }
    }

    /* ------------------------------------------------------------ town ---- */
    _makeHouse(w, h, d, wallMat) {
      const THREE = this.THREE;
      const g = new THREE.Group();
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(w, h, d), wallMat, { pos: [0, h / 2, 0] }));
      // Pyramid roof (4-sided cone) — reads instantly as a cartoon house.
      g.add(LD.mesh(THREE, new THREE.ConeGeometry(w * 0.82, h * 0.52, 4),
        this.matRoof, { pos: [0, h + h * 0.26, 0], rot: [0, Math.PI / 4, 0] }));
      // Chimney
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(w * 0.16, h * 0.42, w * 0.16),
        this.matStone, { pos: [w * 0.26, h + h * 0.3, d * 0.2] }));
      // Windows on the two long faces (shared emissive material).
      const wg = new THREE.PlaneGeometry(w * 0.2, h * 0.24);
      const rows = h > 4.5 ? 2 : 1;
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= 1; c += 2) {
          const y = h * (0.32 + r * 0.38);
          const a = LD.mesh(THREE, wg, this.matWindow, {
            pos: [c * w * 0.24, y, d / 2 + 0.03], cast: false, receive: false
          });
          const b = LD.mesh(THREE, wg, this.matWindow, {
            pos: [c * w * 0.24, y, -d / 2 - 0.03], rot: [0, Math.PI, 0], cast: false, receive: false
          });
          g.add(a, b);
        }
      }
      // Door
      g.add(LD.mesh(THREE, new THREE.PlaneGeometry(w * 0.22, h * 0.34), this.matRed, {
        pos: [0, h * 0.17, d / 2 + 0.04], cast: false, receive: false
      }));
      return g;
    }

    _buildTown() {
      const THREE = this.THREE;
      const walls = [this.matWall, this.matWall2, this.matStone];
      for (let i = 0; i < this.q.houses; i++) {
        const spot = this._freeSpot(7, TOP_R - 4, RIVER_W * 0.5 + 5.5, this.blockers);
        if (!spot) continue;
        const w = 2.6 + this.rnd() * 1.8;
        const h = 3.2 + this.rnd() * 3.4;
        const house = this._makeHouse(w, h, w * (0.8 + this.rnd() * 0.5), walls[(this.rnd() * 3) | 0]);
        house.position.set(spot[0], 0, spot[1]);
        // Face the island centre so the rows look like streets.
        house.rotation.y = Math.atan2(spot[0], spot[1]) + (this.rnd() - 0.5) * 0.5;
        this.group.add(house);
        this.blockers.push([spot[0], spot[1], w * 1.3]);
      }

      // A couple of red telephone boxes near the promenade.
      const boxGeo = new THREE.BoxGeometry(0.9, 2.2, 0.9);
      const paneGeo = new THREE.PlaneGeometry(0.6, 1.2);
      for (let i = 0; i < 3; i++) {
        const s = this.riverFrame(0.3 + i * 0.18);
        const off = (i % 2 ? 1 : -1) * (RIVER_W * 0.5 + 3.1);
        const grp = new THREE.Group();
        grp.add(LD.mesh(THREE, boxGeo, this.matRed, { pos: [0, 1.1, 0] }));
        grp.add(LD.mesh(THREE, new THREE.ConeGeometry(0.72, 0.4, 4), this.matRed, {
          pos: [0, 2.35, 0], rot: [0, Math.PI / 4, 0]
        }));
        grp.add(LD.mesh(THREE, paneGeo, this.matWindow, { pos: [0, 1.3, 0.46], cast: false, receive: false }));
        grp.position.set(s.p.x + s.side.x * off, 0, s.p.z + s.side.z * off);
        grp.rotation.y = Math.atan2(-s.side.x * off, -s.side.z * off);
        this.group.add(grp);
      }
    }

    /* ----------------------------------------------------------- lamps ---- */
    _buildLamps() {
      const THREE = this.THREE;
      const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 3.4, 6);
      const armGeo = new THREE.SphereGeometry(0.3, 8, 6);
      this.lampBulbs = [];
      /* Victorian lamp posts along both banks. The bulbs all share
         `matLampBulb`, so dusk lighting is a single emissive update.       */
      this.matLampBulb = LD.toon(THREE, 0xfff3d0, { emissive: 0xffc46b, emissiveIntensity: 0 });
      for (let i = 0; i < this.q.lamps; i++) {
        const t = 0.2 + (i / this.q.lamps) * 0.6;
        // Skip the slot occupied by Tower Bridge's deck.
        if (Math.abs(t - BRIDGE_T) < 0.05) continue;
        const s = this.riverFrame(t);
        for (let sgn = -1; sgn <= 1; sgn += 2) {
          const off = sgn * (RIVER_W * 0.5 + 2.3);
          const g = new THREE.Group();
          g.add(LD.mesh(THREE, poleGeo, this.matMetal, { pos: [0, 1.7, 0] }));
          const bulb = LD.mesh(THREE, armGeo, this.matLampBulb, { pos: [0, 3.5, 0], cast: false });
          g.add(bulb);
          g.add(LD.mesh(THREE, new THREE.ConeGeometry(0.42, 0.45, 6), this.matMetal, { pos: [0, 3.9, 0] }));
          g.position.set(s.p.x + s.side.x * off, 0, s.p.z + s.side.z * off);
          this.group.add(g);
          this.lampBulbs.push(bulb);
        }
      }
    }

    /* ----------------------------------------------------------- boats ---- */
    _buildBoats() {
      const THREE = this.THREE;
      this.boats = [];
      // Sail only along the stretch that actually has water under it.
      const r = this.water.userData.range;
      this.boatT0 = this.rSamples[r[0]].t + 0.03;
      this.boatT1 = this.rSamples[r[1]].t - 0.03;
      const hullGeo = new THREE.BoxGeometry(1.5, 0.8, 3.6);
      const cabinGeo = new THREE.BoxGeometry(1.1, 0.8, 1.4);
      for (let i = 0; i < 2; i++) {
        const g = new THREE.Group();
        g.add(LD.mesh(THREE, hullGeo, i ? this.matRed : this.matWall, { pos: [0, 0.3, 0] }));
        g.add(LD.mesh(THREE, cabinGeo, this.matWall2, { pos: [0, 1.0, -0.3] }));
        g.add(LD.mesh(THREE, new THREE.PlaneGeometry(0.7, 0.4), this.matWindow, {
          pos: [0, 1.05, 0.42], cast: false, receive: false
        }));
        // Short funnel: it has to clear Tower Bridge's deck when passing under.
        g.add(LD.mesh(THREE, new THREE.CylinderGeometry(0.07, 0.07, 0.7, 5), this.matMetal, { pos: [0, 1.3, -0.5] }));
        this.group.add(g);
        this.boats.push({ obj: g, t: i * 0.5, speed: 0.045 + i * 0.012, dir: i ? -1 : 1 });
      }
    }

    /* ---------------------------------------------------------- clouds ---- */
    _buildClouds() {
      const THREE = this.THREE;
      this.clouds = [];
      const puffGeo = new THREE.IcosahedronGeometry(1, 1);   // low-poly puff
      const n = this.q.clouds;
      for (let i = 0; i < n; i++) {
        const g = new THREE.Group();
        const puffs = 3 + ((this.rnd() * 3) | 0);
        for (let j = 0; j < puffs; j++) {
          const s = 2.4 + this.rnd() * 3.4;
          const m = LD.mesh(THREE, puffGeo, this.matCloud, {
            pos: [(j - puffs / 2) * 2.6 + this.rnd(), this.rnd() * 1.2, (this.rnd() - 0.5) * 2.4],
            scale: [s, s * (0.62 + this.rnd() * 0.2), s * 0.9],
            cast: false, receive: false
          });
          g.add(m);
        }
        const ring = 34 + this.rnd() * 34;
        const a = this.rnd() * M.TAU;
        // Half the clouds sit below the island to sell the "floating" idea.
        const high = this.rnd() < 0.5;
        const y = high ? 10 + this.rnd() * 16 : -14 - this.rnd() * 16;
        g.position.set(Math.cos(a) * ring, y, Math.sin(a) * ring);
        g.scale.setScalar(high ? 0.9 + this.rnd() * 0.5 : 1.3 + this.rnd() * 0.9);
        this.group.add(g);
        this.clouds.push({ obj: g, a: a, ring: ring, y: y, speed: 0.012 + this.rnd() * 0.02, bob: this.rnd() * M.TAU });
      }
    }

    /* ------------------------------------------------------- per frame ---- */
    /** Re-tint every seasonal material from the 4-component weight vector. */
    applySeason(weights) {
      const THREE = this.THREE;
      for (let i = 0; i < this.seasonMats.length; i++) {
        const e = this.seasonMats[i];
        LD.blendPalette(THREE, e.key, weights, e.mat[e.prop]);
      }
      // Winter: frost the cloud tops and dull the foam.
      const winter = weights[3];
      this.matFoam.opacity = 0.42 - winter * 0.16;
      this.matWater.opacity = 0.88 - winter * 0.06;
      // Spring: mist puffs around the waterfalls get thicker.
      this.matMist.opacity = 0.22 + weights[0] * 0.3;
    }

    /** Atmosphere response: cloud tint + lights-on state. */
    applyAtmosphere(state, lampFactor) {
      const c = this._scratchC;
      // Clouds pick up the horizon colour so they never look pasted-on.
      c.copy(this._white).lerp(state.mid, 0.35).lerp(state.fog, 0.18);
      this.matCloud.color.copy(c);
      this.matFall.color.copy(this._white).lerp(state.mid, 0.3);
      this.matMist.color.copy(this._white).lerp(state.mid, 0.25);

      /* Lights-on: one emissive value shared by every window, lamp and sign.
         Driven by lampFactor (dusk -> 1, dawn -> 0) from DayNightCycle.     */
      this.matWindow.emissiveIntensity = lampFactor * 1.25;
      this.matWindow.color.setRGB(0.16 + lampFactor * 0.25, 0.2 + lampFactor * 0.18, 0.31);
      this.matLampBulb.emissiveIntensity = lampFactor * 2.2;
      this.matLampBulb.color.setRGB(
        M.lerp(0.55, 1.0, lampFactor), M.lerp(0.58, 0.92, lampFactor), M.lerp(0.62, 0.72, lampFactor)
      );
    }

    update(dt, time, weights, dayNight) {
      const THREE = this.THREE;

      /* ---- island float: slow vertical bob + barely visible sway ------- */
      this.group.position.y = this.baseY + Math.sin(time * 0.45) * 0.9;
      this.group.rotation.z = Math.sin(time * 0.33) * 0.012;
      this.group.rotation.x = Math.cos(time * 0.27) * 0.010;

      /* ---- water surface: two crossing sine trains displace the ribbon -- */
      const base = this.waterBase, arr = this.waterPos.array;
      for (let i = 0; i < arr.length; i += 3) {
        const x = base[i], z = base[i + 2];
        arr[i + 1] = base[i + 1]
          + Math.sin(x * 0.45 + time * 2.1) * 0.045
          + Math.sin(z * 0.7 - time * 1.4) * 0.03;
      }
      this.waterPos.needsUpdate = true;
      // Scroll the highlight sheet downstream.
      this.matFoam.map.offset.y = -time * 0.16;
      this.matFall.map.offset.y = -time * 1.25;

      /* ---- waterfall mist puffs breathe --------------------------------- */
      for (let i = 0; i < this.falls.length; i++) {
        const f = this.falls[i];
        const s = 1 + Math.sin(time * 1.3 + i) * 0.12;
        f.puff.scale.setScalar(s);
        f.puff.rotation.z = Math.sin(time * 0.4 + i) * 0.3;
      }

      /* ---- trees sway (wind strength varies by season) ------------------ */
      const wind = 0.6 + weights[0] * 0.5 + weights[3] * 0.7;
      for (let i = 0; i < this.trees.length; i++) {
        const t = this.trees[i];
        t.obj.rotation.z = Math.sin(time * 1.1 + t.sway) * t.amp * wind;
        t.obj.rotation.x = Math.cos(time * 0.9 + t.sway) * t.amp * 0.7 * wind;
      }

      /* ---- boats cruise the Thames ------------------------------------- */
      for (let i = 0; i < this.boats.length; i++) {
        const b = this.boats[i];
        b.t += dt * b.speed * b.dir;
        if (b.t > 1) b.t -= 1; else if (b.t < 0) b.t += 1;
        const tt = this.boatT0 + b.t * (this.boatT1 - this.boatT0);
        const f = this.riverFrame(tt);
        // Sit the hull half-submerged in the raised water ribbon.
        b.obj.position.set(f.p.x, this.WATER_Y - 0.16 + Math.sin(time * 2 + i) * 0.07, f.p.z);
        const ang = Math.atan2(f.tan.x, f.tan.z) + (b.dir < 0 ? Math.PI : 0);
        b.obj.rotation.y = ang;
        b.obj.rotation.z = Math.sin(time * 1.7 + i) * 0.05;
      }

      /* ---- clouds drift around the island ------------------------------ */
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        c.a += dt * c.speed;
        c.obj.position.set(Math.cos(c.a) * c.ring, c.y + Math.sin(time * 0.3 + c.bob) * 0.8, Math.sin(c.a) * c.ring);
        c.obj.rotation.y = -c.a;
      }

      this.applySeason(weights);
      this.applyAtmosphere(dayNight.state, dayNight.lampFactor);
    }
  }

  LD.Island = Island;
  LD.ISLAND_TOP_R = TOP_R;
  LD.RIVER_W = RIVER_W;
  LD.BRIDGE_T = BRIDGE_T;
})(window);
