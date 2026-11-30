/* ==========================================================================
 * tokyo-tower.js  –  the centre piece
 *
 * A stylised Tokyo Tower built only from box beams:
 *   - 4 tapering legs + X-bracing + horizontal rings (alternating international-orange / white)
 *   - "Foot Town" building under the legs
 *   - main deck (y≈6) and top deck (y≈10) with glass bands
 *   - striped antenna with a blinking red beacon
 *
 * Night lighting
 *   The whole lattice is ONE mesh with vertex colours.  Its emissive term follows the vertex
 *   colour (see enableEmissiveFromAlbedo) and is revealed from the ground upwards by the
 *   `uReveal` uniform – so at dusk the lights "climb" the tower like a real illumination.
 *   Decks / base windows use a plain glow material, point lights tint the nearby grass, and
 *   additive halo sprites act as a cheap bloom.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const { lerp, smoothstep, GeometryBuilder, toonMaterial, enableEmissiveFromAlbedo } = NS;

  class TokyoTower extends NS.Landmark {
    constructor() {
      super('TokyoTower');
      const ORANGE = 0xff5a1f, WHITE = 0xf6f2ea, FOOT = 0x8a8d99;
      // [height, half-width] of the square cross-section at every level of the lattice
      const LV = [[0.0, 2.15], [1.1, 1.8], [2.3, 1.47], [3.5, 1.2], [4.55, 0.99], [5.45, 0.86],
        [6.5, 0.78], [7.6, 0.62], [8.7, 0.49], [9.55, 0.42]];
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; // cyclic order around the tower
      const P = (k, c) => [corners[c][0] * LV[k][1], LV[k][0], corners[c][1] * LV[k][1]];

      const b = new GeometryBuilder(51);
      const g = new GeometryBuilder(52); // glowing glass / windows

      for (let k = 0; k < LV.length - 1; k++) {
        const col = k % 2 === 0 ? ORANGE : WHITE;
        const thick = lerp(0.22, 0.1, k / (LV.length - 2));
        for (let c = 0; c < 4; c++) {
          const c2 = (c + 1) % 4;
          b.beam(P(k, c), P(k + 1, c), thick, thick, col);                // leg segment
          b.beam(P(k, c), P(k + 1, c2), 0.07, 0.07, col);                 // X bracing
          b.beam(P(k, c2), P(k + 1, c), 0.07, 0.07, col);
        }
      }
      for (let k = 0; k < LV.length; k++) {                               // horizontal rings
        const col = k % 2 === 0 ? WHITE : ORANGE;
        for (let c = 0; c < 4; c++) b.beam(P(k, c), P(k, (c + 1) % 4), 0.1, 0.1, col);
      }
      for (const [sx, sz] of corners) b.box(0.62, 0.2, 0.62, FOOT, { x: sx * 2.15, y: 0.1, z: sz * 2.15 });

      // Foot Town (the building between the legs)
      b.box(3.1, 1.0, 3.1, 0xf2ead9, { y: 0.5 }, { tone: 0.02 });
      b.box(3.35, 0.14, 3.35, ORANGE, { y: 1.07 });
      const win = 0xa88e5c; // dim "day" colour of the windows
      for (let i = 0; i < 5; i++) {
        const o = -1.1 + i * 0.55;
        g.box(0.3, 0.32, 0.04, win, { x: o, y: 0.55, z: 1.57 });
        g.box(0.3, 0.32, 0.04, win, { x: o, y: 0.55, z: -1.57 });
        g.box(0.04, 0.32, 0.3, win, { x: 1.57, y: 0.55, z: o });
        g.box(0.04, 0.32, 0.3, win, { x: -1.57, y: 0.55, z: o });
      }

      // main deck
      b.box(3.15, 0.3, 3.15, ORANGE, { y: 5.62 });
      b.box(3.3, 0.14, 3.3, WHITE, { y: 5.84 });
      g.box(3.26, 0.34, 3.26, 0x5a7aa6, { y: 6.08 });
      b.box(3.42, 0.14, 3.42, WHITE, { y: 6.32 });
      b.cyl(1.95, 1.2, 0.22, 4, ORANGE, { y: 6.39, ry: Math.PI / 4 });
      // top deck
      b.box(1.34, 0.26, 1.34, WHITE, { y: 9.6 });
      g.box(1.42, 0.28, 1.42, 0x5a7aa6, { y: 9.87 });
      b.box(1.52, 0.1, 1.52, ORANGE, { y: 10.06 });
      // antenna: striped pyramid + mast
      let ay = 10.11;
      [[0.46, 0.36, 0.28, ORANGE], [0.36, 0.27, 0.28, WHITE], [0.27, 0.19, 0.28, ORANGE], [0.19, 0.12, 0.26, WHITE]].forEach((s) => {
        b.cyl(s[0], s[1], s[2], 4, s[3], { y: ay, ry: Math.PI / 4 });
        ay += s[2];
      });
      for (let k = 0; k < 5; k++) {
        b.cyl(0.075 - k * 0.0065, 0.075 - (k + 1) * 0.0065, 0.28, 8, k % 2 ? WHITE : ORANGE, { y: ay });
        ay += 0.28;
      }
      this.height = ay + 0.1;

      // ---- materials ---------------------------------------------------------------
      this.reveal = { uReveal: { value: -1 }, uTime: { value: 0 } };
      this.bodyMaterial = toonMaterial({ vertexColors: true, emissive: new THREE.Color(1.0, 0.62, 0.22), emissiveIntensity: 1.25 });
      enableEmissiveFromAlbedo(this.bodyMaterial, this.reveal);
      this.addMesh(b.build(), this.bodyMaterial);
      const glass = this.glowMaterial(0xffffff, 0xffc86e, 1.5, 0.0, { vertexColors: true });
      this.addMesh(g.build(), glass, { cast: false });

      // aviation beacon on the very top (blinks day and night)
      this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2a20 }));
      this.beacon.position.set(0, this.height, 0);
      this.group.add(this.beacon);
      this.beaconHalo = NS.createHalo(0xff3a2a, 1.5);
      this.beaconHalo.position.copy(this.beacon.position);
      this.group.add(this.beaconHalo);

      // ---- lights -------------------------------------------------------------------
      this.addLight(0xffa050, 1.7, 15, 1.4, 0, 3.0, 0, { flicker: 0.03 });
      this.addLight(0xffb870, 1.1, 10, 1.4, 0, 9.6, 0, { delay: 0.1, flicker: 0.03 });
      this.addLight(0xffc880, 1.0, 7, 1.5, 0, 1.0, 2.8, { delay: 0.05 });
      this.addHalo(0xffb060, 4.8, 0, 5.95, 0, 0.55, { delay: 0.12 });
      this.addHalo(0xffb868, 3.0, 0, 9.85, 0, 0.6, { delay: 0.2 });
      this.addHalo(0xffc070, 3.6, 0, 0.9, 1.9, 0.4, { delay: 0.0 });
      this._k = 0;
    }

    setIllumination(level, time) {
      super.setIllumination(level, time);
      // the front of the glow climbs from the foot (y = -0.5) to above the antenna tip
      this._k = smoothstep(0.0, 0.9, level);
      this.reveal.uReveal.value = lerp(-0.5, this.height + 1.8, this._k);
    }

    /** Foot Town roof is the only solid surface a falling leaf can land on. */
    heightAt(x, z) {
      const dx = Math.abs(x - this.group.position.x), dz = Math.abs(z - this.group.position.z);
      return dx < 1.7 && dz < 1.7 ? 1.14 : -Infinity;
    }

    update(dt, time) {
      this.reveal.uTime.value = time;
      // beacon: short double flash, repeated
      const p = time % 1.8;
      const flash = p < 0.14 ? 1 : p < 0.26 ? 0.15 : p < 0.4 ? 1 : 0.15;
      this.beacon.material.color.setRGB(flash, 0.1 * flash, 0.08 * flash);
      this.beaconHalo.visible = flash > 0.5 && this._k > 0.05;
      this.beaconHalo.material.opacity = 0.85 * flash * this._k;
    }
  }

  NS.TokyoTower = TokyoTower;
})(window.TokyoIsland);
