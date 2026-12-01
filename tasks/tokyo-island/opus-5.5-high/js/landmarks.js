/* =====================================================================
 * landmarks.js — Landmark base class + Japanese landmarks:
 *   Torii (with stone lanterns), Pagoda (5-storey), MountFuji (mini).
 *
 * Lighting control: every landmark registers its "night" parts
 * (emissive materials, glow sprites, point lights, bulb colours) and
 * Landmark.setLightLevel(level) drives all of them from a single scalar
 * in [0,1] produced by DayNightCycle (0 = off by day, 1 = fully lit).
 * ===================================================================== */
(function (TI) {
  'use strict';
  const U = TI.utils;

  class Landmark {
    constructor(name) {
      this.name = name;
      this.group = new THREE.Group();
      this.group.name = name;
      this.emissives = []; // { mat, base, max, flicker }
      this.glows = [];     // { sprite, max }
      this.lights = [];    // { light, max }
      this.level = 0;
    }

    /** Register a material whose emissiveIntensity follows the light level. */
    addEmissive(mat, max, base, flicker) {
      this.emissives.push({ mat, max, base: base || 0, flicker: !!flicker, seed: Math.random() * 10 });
      return mat;
    }
    addGlow(sprite, max) { this.glows.push({ sprite, max }); U.setSpriteOpacity(sprite, 0); return sprite; }
    addLight(light, max) { this.lights.push({ light, max }); light.intensity = 0; return light; }

    /**
     * level ∈ [0,1]. Candle-like flicker is a cheap sum of two sines,
     * multiplied in only for "paper/flame" lights.
     */
    setLightLevel(level, t) {
      this.level = level;
      for (const e of this.emissives) {
        const f = e.flicker ? 0.9 + 0.06 * Math.sin(t * 13 + e.seed) + 0.04 * Math.sin(t * 29 + e.seed * 2) : 1;
        e.mat.emissiveIntensity = e.base + level * e.max * f;
      }
      for (const g of this.glows) U.setSpriteOpacity(g.sprite, level * g.max);
      for (const l of this.lights) l.light.intensity = level * l.max;
    }

    update() {}

    /** Shared builder: stone lantern (tōrō). Returns { group, windowMat, glow }. */
    static makeStoneLantern(scale) {
      const g = new THREE.Group();
      const stone = U.toon(0xbdb6aa);
      g.add(U.mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.16, 6), stone, { pos: [0, 0.08, 0], outline: 0.03 }));
      g.add(U.mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.6, 6), stone, { pos: [0, 0.46, 0], outline: 0.03 }));
      g.add(U.mesh(new THREE.CylinderGeometry(0.3, 0.26, 0.1, 6), stone, { pos: [0, 0.8, 0], outline: 0.03 }));
      const windowMat = U.toon(0xf6ecc8, { emissive: 0xffa53a, emissiveIntensity: 0 });
      g.add(U.mesh(new THREE.BoxGeometry(0.34, 0.3, 0.34), windowMat, { pos: [0, 1.0, 0], outline: 0.03 }));
      g.add(U.mesh(new THREE.ConeGeometry(0.44, 0.3, 6), U.toon(0x8f897e), { pos: [0, 1.3, 0], outline: 0.03 }));
      g.add(U.mesh(new THREE.SphereGeometry(0.07, 8, 6), stone, { pos: [0, 1.48, 0] }));
      const glow = U.glowSprite(0xffb050, 1.6, 0);
      glow.position.set(0, 1.0, 0);
      g.add(glow);
      g.scale.setScalar(scale || 1);
      return { group: g, windowMat, glow };
    }
  }

  /* ------------------------------------------------------------------ */
  /* Torii gate + two stone lanterns + a row of paper lanterns.          */
  /* ------------------------------------------------------------------ */
  class Torii extends Landmark {
    constructor() {
      super('Torii');
      const red = U.toon(0xec432c);
      const black = U.toon(0x2b2430);
      const g = this.group;

      [-1, 1].forEach((s) => {
        g.add(U.mesh(new THREE.CylinderGeometry(0.15, 0.19, 3.0, 14), red, { pos: [s * 1.35, 1.5, 0], rot: [0, 0, s * 0.035], outline: 0.04 }));
        g.add(U.mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.32, 14), black, { pos: [s * 1.38, 0.16, 0], outline: 0.03 }));
      });
      g.add(U.mesh(new THREE.BoxGeometry(3.45, 0.17, 0.2), red, { pos: [0, 2.25, 0], outline: 0.035 }));        // nuki
      g.add(U.mesh(new THREE.BoxGeometry(3.7, 0.2, 0.32), red, { pos: [0, 2.86, 0], outline: 0.035 }));         // shimaki
      g.add(U.mesh(new THREE.BoxGeometry(3.6, 0.22, 0.44), black, { pos: [0, 3.06, 0], outline: 0.04 }));       // kasagi
      [-1, 1].forEach((s) => {
        g.add(U.mesh(new THREE.BoxGeometry(0.62, 0.22, 0.44), black, { pos: [s * 2.0, 3.14, 0], rot: [0, 0, s * 0.24], outline: 0.04 }));
      });
      g.add(U.mesh(new THREE.BoxGeometry(0.16, 0.62, 0.14), red, { pos: [0, 2.55, 0] }));                        // gakuzuka
      g.add(U.mesh(new THREE.BoxGeometry(0.42, 0.46, 0.06), U.toon(0xf0c460), { pos: [0, 2.55, 0.1], outline: 0.025 }));

      // Stone lanterns in front of the gate
      [-1, 1].forEach((s) => {
        const l = Landmark.makeStoneLantern(1);
        l.group.position.set(s * 1.75, 0, 1.6);
        g.add(l.group);
        this.addEmissive(l.windowMat, 1.5, 0.08, true);
        this.addGlow(l.glow, 0.9);
      });

      // Paper lanterns (chōchin) hanging from the nuki beam
      const paperMat = this.addEmissive(U.toon(0xff5a3a, { emissive: 0xff7a3a, emissiveIntensity: 0 }), 1.2, 0.05, true);
      const chochin = new THREE.SphereGeometry(0.16, 12, 10);
      const capGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.05, 10);
      [-0.8, 0.8].forEach((x) => {
        const lamp = U.mesh(chochin, paperMat, { pos: [x, 1.92, 0], scale: [1, 1.3, 1], outline: 0.02 });
        g.add(lamp);
        g.add(U.mesh(capGeo, black, { pos: [x, 2.13, 0] }));
        g.add(U.mesh(capGeo, black, { pos: [x, 1.71, 0] }));
        const glow = U.glowSprite(0xff7a40, 1.3, 0);
        glow.position.set(x, 1.92, 0);
        g.add(this.addGlow(glow, 0.8));
      });

      // One warm point light shared by the whole torii area
      const pl = new THREE.PointLight(0xffa050, 0, 7, 1.6);
      pl.position.set(0, 1.6, 1.2);
      g.add(this.addLight(pl, 1.6));
    }
  }

  /* ------------------------------------------------------------------ */
  /* Five-storey pagoda with glowing windows and corner lanterns.        */
  /* ------------------------------------------------------------------ */
  class Pagoda extends Landmark {
    constructor() {
      super('Pagoda');
      const g = this.group;
      const wall = U.toon(0xd9442f);
      const roof = U.toon(0x2f6b6e);
      const gold = U.toon(0xf0c050);
      const windowMat = this.addEmissive(U.toon(0x4a2e2a, { emissive: 0xffc56b, emissiveIntensity: 0 }), 1.4, 0, true);

      g.add(U.mesh(new THREE.BoxGeometry(2.8, 0.3, 2.8), U.toon(0xcfc6b6), { pos: [0, 0.15, 0], outline: 0.04 }));
      g.add(U.mesh(new THREE.BoxGeometry(0.8, 0.15, 0.5), U.toon(0xcfc6b6), { pos: [0, 0.075, 1.6] })); // step

      let y = 0.3;
      const lanternGeo = new THREE.SphereGeometry(0.11, 10, 8);
      const lanternMat = this.addEmissive(U.toon(0xff4a3a, { emissive: 0xff8040, emissiveIntensity: 0 }), 1.3, 0.05, true);
      for (let i = 0; i < 5; i++) {
        const s = 1.75 - i * 0.24;
        const h = 0.56 - i * 0.03;
        g.add(U.mesh(new THREE.BoxGeometry(s, h, s), wall, { pos: [0, y + h / 2, 0], outline: 0.03 }));
        // Two crossing thin boxes poke out of all four faces → window strips
        g.add(U.mesh(new THREE.BoxGeometry(s * 0.56, h * 0.42, s + 0.03), windowMat, { pos: [0, y + h * 0.52, 0], cast: false }));
        g.add(U.mesh(new THREE.BoxGeometry(s + 0.03, h * 0.42, s * 0.56), windowMat, { pos: [0, y + h * 0.52, 0], cast: false }));
        y += h;
        // Flared roof: 4-sided cone rotated 45° so its edges are the eaves
        const eave = s / 2 + 0.5 - i * 0.04;
        const rh = 0.42;
        g.add(U.mesh(new THREE.ConeGeometry(eave * Math.SQRT2, rh, 4, 1), roof, { pos: [0, y + rh / 2 - 0.06, 0], rot: [0, Math.PI / 4, 0], outline: 0.04 }));
        if (i === 0) {
          // paper lanterns hanging from the four eave corners of the 1st roof
          for (let k = 0; k < 4; k++) {
            const a = Math.PI / 4 + (k * Math.PI) / 2;
            const x = Math.cos(a) * eave * Math.SQRT2 * 0.82;
            const z = Math.sin(a) * eave * Math.SQRT2 * 0.82;
            g.add(U.mesh(lanternGeo, lanternMat, { pos: [x, y - 0.25, z], scale: [1, 1.3, 1], outline: 0.02 }));
            const gl = U.glowSprite(0xff7040, 1.0, 0);
            gl.position.set(x, y - 0.25, z);
            g.add(this.addGlow(gl, 0.75));
          }
        }
        y += rh - 0.12;
      }
      // Sōrin spire with rings and a jewel on top
      g.add(U.mesh(new THREE.CylinderGeometry(0.04, 0.06, 1.3, 8), gold, { pos: [0, y + 0.6, 0], outline: 0.02 }));
      const ringGeo = new THREE.TorusGeometry(0.11, 0.025, 6, 14);
      for (let k = 0; k < 6; k++) {
        g.add(U.mesh(ringGeo, gold, { pos: [0, y + 0.3 + k * 0.13, 0], rot: [Math.PI / 2, 0, 0], cast: false }));
      }
      this.jewelMat = this.addEmissive(U.toon(0xffd860, { emissive: 0xffc040, emissiveIntensity: 0 }), 1.0, 0.05);
      g.add(U.mesh(new THREE.SphereGeometry(0.1, 10, 8), this.jewelMat, { pos: [0, y + 1.3, 0], outline: 0.02 }));
      this.height = y + 1.4;

      const glow = U.glowSprite(0xffb060, 4.5, 0);
      glow.position.set(0, 1.6, 0);
      g.add(this.addGlow(glow, 0.35));
      const pl = new THREE.PointLight(0xffb060, 0, 7, 1.6);
      pl.position.set(0, 1.4, 1.6);
      g.add(this.addLight(pl, 1.4));
    }
  }

  /* ------------------------------------------------------------------ */
  /* Mini Mount Fuji: concave lathe profile, jagged snow cap, a spiral   */
  /* of hiking-trail lanterns that switch on at night, foot forest.      */
  /* ------------------------------------------------------------------ */
  class MountFuji extends Landmark {
    constructor() {
      super('MountFuji');
      const R = 3.3, H = 3.7, TOP = 0.42;
      this.R = R; this.H = H; this.TOP = TOP;
      const g = this.group;
      const prof = (f) => TOP + (R - TOP) * Math.pow(1 - f, 1.7); // radius at height fraction f

      const pts = [];
      for (let j = 0; j <= 14; j++) {
        const f = j / 14;
        pts.push(new THREE.Vector2(prof(f), f * H));
      }
      const body = U.mesh(new THREE.LatheGeometry(pts, 36), U.toon(0x5d7fd2), { outline: 0.06 });
      g.add(body);

      // Snow cap with alternating drips along its bottom edge
      const SNOW0 = 0.56;
      const sp = [];
      for (let j = 0; j <= 8; j++) {
        const f = SNOW0 + (1 - SNOW0) * (j / 8);
        sp.push(new THREE.Vector2(prof(f) * 1.03 + 0.01, f * H + 0.012));
      }
      const segs = 36;
      const snowGeo = new THREE.LatheGeometry(sp, segs);
      const pos = snowGeo.attributes.position;
      const np = sp.length;
      const DRIPS = [0.42, 0.12, 0.26, 0.08]; // 36 segments is divisible by 4 → seam matches
      for (let i = 0; i <= segs; i++) {
        const idx = i * np; // LatheGeometry layout: meridian i, point j → i*np + j; j=0 is the bottom ring
        const f = SNOW0 - DRIPS[i % DRIPS.length] / H;
        const r = prof(f) * 1.03 + 0.01;
        const phi = (i / segs) * U.TAU;
        pos.setXYZ(idx, Math.sin(phi) * r, f * H, Math.cos(phi) * r);
      }
      snowGeo.computeVertexNormals();
      g.add(U.mesh(snowGeo, U.toon(0xf7fbff), { cast: false }));
      g.add(U.mesh(new THREE.CircleGeometry(TOP * 1.03, 20), U.toon(0xe6eeff), { pos: [0, H + 0.015, 0], rot: [-Math.PI / 2, 0, 0], cast: false }));

      // Hiking trail lanterns spiralling up the flank (one InstancedMesh)
      const n = 16;
      this.trail = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
      const m = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        const f = 0.04 + (i / n) * 0.5;
        const a = f * Math.PI * 4.2 + 0.6;
        const r = prof(f) + 0.06;
        m.makeTranslation(Math.cos(a) * r, f * H + 0.05, Math.sin(a) * r);
        this.trail.setMatrixAt(i, m);
        this.trail.setColorAt(i, new THREE.Color(0x705a50));
      }
      this.trail.frustumCulled = false;
      this.trailOff = new THREE.Color(0x6a5a52);
      this.trailOn = new THREE.Color(0xffd27a);
      this._c = new THREE.Color();
      g.add(this.trail);

      // Little summit glow + forest at the foot
      const summit = U.glowSprite(0xffd890, 1.6, 0);
      summit.position.set(0, H + 0.25, 0);
      g.add(this.addGlow(summit, 0.7));
      const pine = new THREE.ConeGeometry(0.32, 0.95, 7);
      const pineMat = U.toon(0x2f7a4a);
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * U.TAU + 0.3;
        const r = R + 0.15 + (i % 2) * 0.25;
        g.add(U.mesh(pine, pineMat, { pos: [Math.cos(a) * r, 0.47, Math.sin(a) * r], scale: 0.8 + (i % 3) * 0.15, outline: 0.03 }));
      }
    }

    /** Height of the mountain surface at a point given in island space. */
    heightAtWorld(x, z) {
      const dx = x - this.group.position.x;
      const dz = z - this.group.position.z;
      const r = Math.sqrt(dx * dx + dz * dz);
      if (r >= this.R) return 0;
      if (r <= this.TOP) return this.H;
      // invert r = TOP + (R-TOP)(1-f)^1.7
      const f = 1 - Math.pow((r - this.TOP) / (this.R - this.TOP), 1 / 1.7);
      return f * this.H;
    }

    setLightLevel(level, t) {
      super.setLightLevel(level, t);
      // Chase pattern along the trail: a wave of brightness walking uphill
      const n = this.trail.count;
      for (let i = 0; i < n; i++) {
        const wave = 0.7 + 0.3 * Math.sin(t * 3 - i * 0.7);
        this._c.copy(this.trailOff).lerp(this.trailOn, level * wave);
        this.trail.setColorAt(i, this._c);
      }
      this.trail.instanceColor.needsUpdate = true;
    }
  }

  TI.Landmark = Landmark;
  TI.Torii = Torii;
  TI.Pagoda = Pagoda;
  TI.MountFuji = MountFuji;
})(window.TI);
