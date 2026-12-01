/* =====================================================================
 * tokyoTower.js — TokyoTower
 *
 * The lattice is generated procedurally: a tapering square frustum whose
 * half-width follows w(y) = 0.17 + 1.2·(1 − y/H)^2.1 (the tower's famous
 * concave silhouette). For every level we emit 4 corner legs, a ring of
 * horizontals and X-bracing on each face. All ~200 beams are instances of
 * ONE unit cylinder in ONE InstancedMesh (per-instance orange/white colour
 * bands) → a single draw call for the whole lattice.
 *
 * Night lighting: emissive glow on the lattice, warm observation-deck
 * windows, a chase of bulbs along the legs (per-instance colours), a
 * blinking aviation beacon and one PointLight that washes the island.
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  const H = 8.0;            // lattice height (antenna sits on top)
  const halfWidth = (y) => 0.17 + 1.2 * Math.pow(Math.max(0, 1 - y / H), 2.1);
  const ORANGE = new THREE.Color(0xff5a1f);
  const WHITE = new THREE.Color(0xfff3e6);

  class TokyoTower {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'TokyoTower';
      this.level = 0;

      this.beamMat = U.toon(0xffffff, { emissive: 0xff6a1a, emissiveIntensity: 0 });
      this.orangeMat = U.toon(0xff5a1f, { emissive: 0xff6a1a, emissiveIntensity: 0 });
      this.whiteMat = U.toon(0xfff3e6, { emissive: 0xff8a3a, emissiveIntensity: 0 });
      this.glassMat = U.toon(0x8fd0ff, { emissive: 0xffd98a, emissiveIntensity: 0.05 });

      this._buildBase();
      this._buildLattice();
      this._buildDecks();
      this._buildAntenna();
      this._buildBulbs();
      this._buildLights();
    }

    _buildBase() {
      const plinth = U.mesh(new THREE.BoxGeometry(3.7, 0.22, 3.7), U.toon(0xd9d2c5), { pos: [0, 0.11, 0], outline: 0.04 });
      this.group.add(plinth);
      // "Foot town" building under the legs
      const foot = U.mesh(new THREE.BoxGeometry(1.5, 0.55, 1.5), U.toon(0xf3ede2), { pos: [0, 0.5, 0], outline: 0.035 });
      this.group.add(foot);
      this.footWindowMat = U.toon(0x5a6a8a, { emissive: 0xffd480, emissiveIntensity: 0 });
      this.group.add(U.mesh(new THREE.BoxGeometry(1.53, 0.14, 1.53), this.footWindowMat, { pos: [0, 0.52, 0], cast: false }));
      // Base arches between the legs (half tori), one per face
      const arch = new THREE.TorusGeometry(1.0, 0.07, 6, 18, Math.PI);
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        const off = halfWidth(0.5) * 0.98;
        const m = U.mesh(arch, this.orangeMat, { pos: [Math.sin(a) * off, 0.22, Math.cos(a) * off], rot: [0, a, 0] });
        this.group.add(m);
      }
    }

    _buildLattice() {
      const levels = [0, 0.7, 1.4, 2.1, 2.8, 3.35, 4.0, 4.65, 5.3, 5.9, 6.45, 7.0, 7.5, 8.0];
      const beams = [];
      const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
      const P = (c, y) => new THREE.Vector3(c[0] * halfWidth(y), y + 0.22, c[1] * halfWidth(y));

      for (let i = 0; i < levels.length - 1; i++) {
        const y0 = levels[i], y1 = levels[i + 1];
        // Real Tokyo Tower: alternating international-orange / white bands
        const col = i % 2 === 1 ? WHITE : ORANGE;
        const legR = 0.035 + 0.075 * (1 - y0 / H);
        for (let k = 0; k < 4; k++) {
          const c = corners[k], d = corners[(k + 1) % 4];
          beams.push([P(c, y0), P(c, y1), legR, col]);           // leg
          beams.push([P(c, y1), P(d, y1), legR * 0.55, col]);    // horizontal
          beams.push([P(c, y0), P(d, y1), legR * 0.38, col]);    // brace /
          beams.push([P(d, y0), P(c, y1), legR * 0.38, col]);    // brace \
        }
      }

      const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
      const mesh = new THREE.InstancedMesh(geo, this.beamMat, beams.length);
      const up = new THREE.Vector3(0, 1, 0);
      const dir = new THREE.Vector3();
      const mid = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      const m = new THREE.Matrix4();
      beams.forEach((b, i) => {
        dir.subVectors(b[1], b[0]);
        const len = dir.length();
        dir.normalize();
        mid.addVectors(b[0], b[1]).multiplyScalar(0.5);
        q.setFromUnitVectors(up, dir);
        s.set(b[2], len + b[2] * 0.8, b[2]);
        m.compose(mid, q, s);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, b[3]);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // r147 culls instanced meshes by the base geometry only
      this.lattice = mesh;
      this.group.add(mesh);
    }

    _deck(y, rBottom, rTop, h, name) {
      const g = new THREE.Group();
      g.position.y = y + 0.22;
      g.add(U.mesh(new THREE.CylinderGeometry(rTop, rBottom, h, 8), this.whiteMat, { rot: [0, Math.PI / 8, 0], outline: 0.035 }));
      g.add(U.mesh(new THREE.CylinderGeometry(rTop * 1.03, rTop * 1.03, h * 0.38, 8), this.glassMat, { pos: [0, h * 0.08, 0], rot: [0, Math.PI / 8, 0], cast: false }));
      g.add(U.mesh(new THREE.CylinderGeometry(rTop * 0.82, rTop * 1.02, h * 0.22, 8), this.orangeMat, { pos: [0, h * 0.6, 0], rot: [0, Math.PI / 8, 0], outline: 0.03 }));
      g.name = name;
      this.group.add(g);
      return g;
    }

    _buildDecks() {
      this.mainDeck = this._deck(3.35, 0.98, 1.08, 0.6, 'MainDeck');
      this.topDeck = this._deck(5.9, 0.46, 0.52, 0.36, 'TopDeck');
    }

    _buildAntenna() {
      const segs = [[0.15, 0.12, 0.55, this.orangeMat], [0.12, 0.09, 0.6, this.whiteMat], [0.09, 0.06, 0.6, this.orangeMat], [0.06, 0.035, 0.55, this.whiteMat]];
      let y = H + 0.22;
      for (const s of segs) {
        this.group.add(U.mesh(new THREE.CylinderGeometry(s[1], s[0], s[2], 8), s[3], { pos: [0, y + s[2] / 2, 0], outline: 0.02 }));
        y += s[2];
      }
      this.beaconMat = U.toon(0xff3030, { emissive: 0xff2020, emissiveIntensity: 0.3 });
      this.beacon = U.mesh(new THREE.SphereGeometry(0.1, 10, 8), this.beaconMat, { pos: [0, y + 0.06, 0], cast: false });
      this.group.add(this.beacon);
      this.beaconGlow = U.glowSprite(0xff4040, 1.6, 0);
      this.beaconGlow.position.copy(this.beacon.position);
      this.group.add(this.beaconGlow);
      this.height = y + 0.2;
    }

    /** Light bulbs: along the 4 legs + around both deck rims (one InstancedMesh). */
    _buildBulbs() {
      const pts = [];
      for (let y = 0.4; y < H - 0.2; y += 0.42) {
        const w = halfWidth(y) + 0.05;
        pts.push([w, y, w], [w, y, -w], [-w, y, -w], [-w, y, w]);
      }
      const ring = (y, r, n) => {
        for (let k = 0; k < n; k++) {
          const a = (k / n) * U.TAU;
          pts.push([Math.cos(a) * r, y, Math.sin(a) * r]);
        }
      };
      ring(3.35 + 0.33, 1.1, 16);
      ring(5.9 + 0.2, 0.55, 10);

      this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffffff }), pts.length);
      this.bulbY = new Float32Array(pts.length);
      const m = new THREE.Matrix4();
      pts.forEach((p, i) => {
        m.makeTranslation(p[0], p[1] + 0.22, p[2]);
        this.bulbs.setMatrixAt(i, m);
        this.bulbs.setColorAt(i, new THREE.Color(0x6b4a3a));
        this.bulbY[i] = p[1];
      });
      this.bulbs.frustumCulled = false;
      this.group.add(this.bulbs);
      this.bulbOff = new THREE.Color(0x6b4a3a);
      this.bulbOn = new THREE.Color(0xffe08a);
      this._c = new THREE.Color();
    }

    _buildLights() {
      this.pointLight = new THREE.PointLight(0xffa04a, 0, 16, 1.4);
      this.pointLight.position.set(0, 4.2, 0);
      this.group.add(this.pointLight);
      // Big soft halo around the upper tower
      this.halo = U.glowSprite(0xff8a3a, 10, 0);
      this.halo.position.set(0, 4.6, 0);
      this.group.add(this.halo);
      this.deckGlow = U.glowSprite(0xffd28a, 3.6, 0);
      this.deckGlow.position.set(0, 3.7, 0);
      this.group.add(this.deckGlow);
    }

    /**
     * Light control. `level` ∈ [0,1] comes from DayNightCycle.lightLevelAt():
     * it ramps up at dusk and down before dawn. Everything scales with it,
     * so lamps fade in/out instead of popping.
     */
    setLightLevel(level, t) {
      this.level = level;
      this.beamMat.emissiveIntensity = level * 0.55;
      this.orangeMat.emissiveIntensity = level * 0.55;
      this.whiteMat.emissiveIntensity = level * 0.45;
      this.glassMat.emissiveIntensity = 0.05 + level * 1.25;
      this.footWindowMat.emissiveIntensity = level * 1.2;
      this.pointLight.intensity = level * 1.7;
      U.setSpriteOpacity(this.halo, level * 0.32);
      U.setSpriteOpacity(this.deckGlow, level * 0.55);

      // Aviation beacon: always blinks a little, much stronger at night
      const blink = Math.sin(t * 4.2) > 0.25 ? 1 : 0.12;
      this.beaconMat.emissiveIntensity = (0.25 + level * 1.5) * blink;
      U.setSpriteOpacity(this.beaconGlow, (0.15 + level * 0.85) * blink);

      // Bulb chase: brightness wave travelling up the legs
      if (level > 0.001 || this._lastLevel > 0.001) {
        const n = this.bulbs.count;
        for (let i = 0; i < n; i++) {
          const wave = 0.65 + 0.35 * Math.sin(t * 5 - this.bulbY[i] * 1.6);
          this._c.copy(this.bulbOff).lerp(this.bulbOn, level * wave);
          this.bulbs.setColorAt(i, this._c);
        }
        this.bulbs.instanceColor.needsUpdate = true;
      }
      this._lastLevel = level;
    }

    update() {}
  }

  TI.TokyoTower = TokyoTower;
})(window.TI);
