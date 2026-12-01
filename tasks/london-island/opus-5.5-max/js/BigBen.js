/* ==========================================================================
 * BigBen.js — the Elizabeth Tower at the island centre.
 * Built from boxes / pyramids, merged to a handful of draw calls.
 * The four clock faces show the simulated time of day (hands animate),
 * and the dials, windows and Ayrton lantern light up at dusk.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util, L = LND.LAYOUT;
  const TAU = Math.PI * 2;

  class BigBen {
    constructor(island) {
      this.group = new THREE.Group();
      this.group.name = 'BigBen';
      const x = L.bigBen.x, z = L.bigBen.z;
      this.group.position.set(x, island.getHeight(x, z), z);

      // animated (unique) materials
      this.dialMat = new THREE.MeshToonMaterial({ color: 0xfff4d8, emissive: 0xffc35a, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.windowMat = new THREE.MeshToonMaterial({ color: 0x3b3654, emissive: 0xffb04a, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.lanternMat = new THREE.MeshToonMaterial({ color: 0xf3e3b0, emissive: 0xfff0b0, emissiveIntensity: 0, gradientMap: LND.GRADIENT });
      this.roofMat = U.toon(0x3f5f6e, { unique: true });
      this._roofBase = new THREE.Color(0x3f5f6e);
      this._snow = new THREE.Color(0xf2f6fb);
      this.hands = [];
      this._build();

      // floodlight washing the south facade at night (intensity driven by DayNightCycle)
      this.light = new THREE.PointLight(0xffc878, 0, 12, 1.5);
      this.light.position.set(0.8, 4.6, 2.8);
      this.group.add(this.light);
    }

    _build() {
      const g = new THREE.Group();
      const stoneL = U.toon(0xe8cf96), stoneM = U.toon(0xcfae70), stoneD = U.toon(0xb38f5a);
      const gold = U.toon(0xf2c24e, { emissive: 0x3a2600 }), dark = U.toon(0x2d2838);
      const OL = 0.05;

      // plinth, base and the long shaft
      g.add(U.box(2.2, 0.35, 2.2, stoneD, 0, 0.175, 0, { outline: OL }));
      g.add(U.box(1.75, 0.5, 1.75, stoneM, 0, 0.6, 0, { outline: OL }));
      g.add(U.box(1.45, 5.0, 1.45, stoneL, 0, 3.35, 0, { outline: OL }));
      for (const by of [0.95, 2.2, 3.7, 5.2]) g.add(U.box(1.55, 0.1, 1.55, stoneM, 0, by, 0));
      g.add(U.box(1.62, 0.14, 1.62, stoneD, 0, 5.86, 0, { outline: OL }));

      for (let f = 0; f < 4; f++) {
        const a = (f * Math.PI) / 2, s = Math.sin(a), c = Math.cos(a);
        // vertical gothic pilasters
        for (const o of [-0.5, 0, 0.5]) g.add(U.box(0.12, 5.0, 0.12, stoneM, s * 0.735 + c * o, 3.35, c * 0.735 - s * o));
        // narrow lancet windows (glow at night)
        for (const wy of [1.55, 2.95, 4.5]) {
          for (const o of [-0.25, 0.25]) g.add(U.box(0.16, 0.6, 0.06, this.windowMat, s * 0.735 + c * o, wy, c * 0.735 - s * o, { ry: a, cast: false }));
        }
      }

      // clock stage
      g.add(U.box(1.8, 1.75, 1.8, stoneL, 0, 6.725, 0, { outline: OL }));
      for (const cx of [-0.9, 0.9]) for (const cz of [-0.9, 0.9]) g.add(U.box(0.2, 1.85, 0.2, stoneM, cx, 6.725, cz, { outline: 0.035 }));
      g.add(U.box(1.95, 0.14, 1.95, stoneD, 0, 7.62, 0, { outline: OL }));

      for (let f = 0; f < 4; f++) {
        const a = (f * Math.PI) / 2;
        const face = new THREE.Group();
        face.position.set(Math.sin(a) * 0.9, 6.725, Math.cos(a) * 0.9);
        face.rotation.y = a;
        face.add(U.box(1.5, 1.5, 0.08, gold, 0, 0, 0.02)); // gilded square surround
        face.add(U.mesh(U.geoCyl(0.6, 0.6, 0.06, 32), this.dialMat, 0, 0, 0.06, { rx: Math.PI / 2, cast: false }));
        face.add(U.mesh(new THREE.TorusGeometry(0.6, 0.045, 6, 32), dark, 0, 0, 0.09, { cast: false }));
        for (let h = 0; h < 12; h++) {
          const ha = (h / 12) * TAU;
          face.add(U.box(0.045, h % 3 === 0 ? 0.16 : 0.1, 0.02, dark, Math.sin(ha) * 0.48, Math.cos(ha) * 0.48, 0.1, { rz: -ha, cast: false }));
        }
        // clock hands live in dynamic pivots so they are not merged
        const hourPivot = new THREE.Group();
        hourPivot.position.z = 0.12;
        hourPivot.userData.dynamic = true;
        hourPivot.add(U.box(0.07, 0.34, 0.02, dark, 0, 0.13, 0, { cast: false }));
        const minPivot = new THREE.Group();
        minPivot.position.z = 0.135;
        minPivot.userData.dynamic = true;
        minPivot.add(U.box(0.045, 0.5, 0.02, dark, 0, 0.2, 0, { cast: false }));
        face.add(hourPivot, minPivot);
        face.add(U.mesh(U.geoCyl(0.05, 0.05, 0.04, 10), gold, 0, 0, 0.15, { rx: Math.PI / 2, cast: false }));
        this.hands.push({ hour: hourPivot, minute: minPivot });
        g.add(face);
      }

      // belfry with arched openings
      g.add(U.box(1.6, 0.86, 1.6, stoneL, 0, 8.12, 0, { outline: OL }));
      for (let f = 0; f < 4; f++) {
        const a = (f * Math.PI) / 2, s = Math.sin(a), c = Math.cos(a);
        for (const o of [-0.45, 0, 0.45]) g.add(U.box(0.22, 0.55, 0.05, this.windowMat, s * 0.81 + c * o, 8.1, c * 0.81 - s * o, { ry: a, cast: false }));
        // little gilded dormers on the roof
        g.add(U.box(0.22, 0.3, 0.14, gold, s * 0.6, 9.3, c * 0.6, { ry: a }));
      }
      g.add(U.box(1.78, 0.12, 1.78, gold, 0, 8.6, 0, { outline: OL }));

      // spire roof, corner pinnacles, Ayrton light lantern, cross spike
      g.add(U.mesh(U.geoPyramid(0.82, 2.25), this.roofMat, 0, 8.66 + 1.125, 0, { outline: OL }));
      for (const cx of [-0.8, 0.8]) for (const cz of [-0.8, 0.8]) g.add(U.mesh(U.geoCone(0.09, 0.62, 6), gold, cx, 8.97, cz, { outline: 0.03 }));
      g.add(U.box(0.34, 0.34, 0.34, this.lanternMat, 0, 10.75, 0, { outline: 0.035 }));
      g.add(U.mesh(U.geoPyramid(0.22, 0.3), gold, 0, 11.07, 0));
      g.add(U.cyl(0.025, 0.06, 0.9, 6, gold, 0, 11.6, 0));
      g.add(U.mesh(U.geoSphere(0.08, 8, 6), gold, 0, 12.07, 0));

      // "fake bloom" halos for the dials + lantern
      const glow = [];
      for (let f = 0; f < 4; f++) {
        const a = (f * Math.PI) / 2;
        glow.push({ x: Math.sin(a) * 1.05, y: 6.725, z: Math.cos(a) * 1.05, size: 2.8, color: 0xffcf7a });
      }
      glow.push({ x: 0, y: 10.75, z: 0, size: 1.6, color: 0xfff0b0 });
      this.glow = U.makeGlowPoints(glow);
      g.add(this.glow);

      this.group.add(U.mergeStatic(g));
    }

    /** Snow settles on the slate roof in winter. */
    applySeason(snow) {
      this.roofMat.color.copy(this._roofBase).lerp(this._snow, snow * 0.75);
    }

    update(dt, env) {
      // clock hands show simulated time (hour 0..24 from the DayNightCycle)
      const hour = env.day.hour;
      const hA = ((hour % 12) / 12) * TAU, mA = (hour % 1) * TAU;
      for (const h of this.hands) {
        h.hour.rotation.z = -hA;
        h.minute.rotation.z = -mA;
      }
      // lamp level 0..1 is eased by the DayNightCycle (on at dusk, off before dawn)
      const lv = env.lamps.bigBen;
      this.dialMat.emissiveIntensity = lv * 0.95;
      this.windowMat.emissiveIntensity = lv * 0.9;
      this.lanternMat.emissiveIntensity = lv;
      this.light.intensity = lv * 1.6;
      this.glow.material.uniforms.uIntensity.value = lv * 0.9;
    }
  }

  LND.BigBen = BigBen;
})();
