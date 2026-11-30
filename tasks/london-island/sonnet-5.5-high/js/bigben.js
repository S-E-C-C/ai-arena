/* ==========================================================================
 * bigben.js — BigBen (Elizabeth Tower), the centrepiece of the island.
 *
 * Built from boxes / cones / cylinders:
 *   plinth -> base -> shaft -> clock block (4 faces) -> belfry -> spire
 * The four clock faces show the viewer's real local time; faces, belfry
 * arches and tower windows are emissive materials registered in the LampRig,
 * and a warm PointLight bathes the tower at night.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;
  const PI = Math.PI;

  class BigBen extends LI.Landmark {
    constructor(M, rig) {
      super(M, rig);
      this.minHands = [];
      this.hourHands = [];
      this._date = new Date();
      this._build();
      this.group.scale.setScalar(0.72);
    }

    /** Returns a Group rotated so that its local +z points out of the given tower face. */
    _face(ry) {
      const f = new THREE.Group();
      f.rotation.y = ry;
      this.group.add(f);
      return f;
    }

    _build() {
      const M = this.M, g = this.group, B = U.box;

      // ---- masonry ---------------------------------------------------------
      g.add(B(3.3, 0.5, 3.3, M.stoneDark, 0, 0.25, 0));                 // plinth
      g.add(B(2.6, 3.3, 2.6, M.stone, 0, 2.15, 0));                     // base 0.5 .. 3.8
      g.add(B(2.1, 3.6, 2.1, M.stone, 0, 5.6, 0));                      // shaft 3.8 .. 7.4
      g.add(B(2.6, 0.5, 2.6, M.stoneDark, 0, 7.65, 0));                 // podium
      g.add(B(2.7, 3.0, 2.7, M.stone, 0, 9.4, 0));                      // clock block 7.9 .. 10.9
      g.add(B(3.1, 0.4, 3.1, M.stoneDark, 0, 11.1, 0));                 // cornice
      g.add(B(3.16, 0.08, 3.16, M.gold, 0, 10.92, 0));
      g.add(B(2.3, 1.7, 2.3, M.stone, 0, 12.15, 0));                    // belfry 11.3 .. 13.0
      g.add(B(2.5, 0.16, 2.5, M.gold, 0, 13.05, 0));
      [4.5, 6.7].forEach(function (y) { g.add(B(2.3, 0.16, 2.3, M.stoneDark, 0, y, 0)); });

      // corner pilasters + turrets
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (c) {
        g.add(B(0.36, 3.3, 0.36, M.stoneDark, c[0] * 1.2, 2.15, c[1] * 1.2));
        g.add(B(0.3, 3.0, 0.3, M.stoneDark, c[0] * 1.3, 9.4, c[1] * 1.3));
        g.add(U.cyl(0.17, 0.19, 1.2, 8, M.stone, c[0] * 1.4, 11.9, c[1] * 1.4));
        g.add(U.cone(0.25, 0.6, 8, M.gold, c[0] * 1.4, 12.8, c[1] * 1.4));
      });

      // ---- four faces ---------------------------------------------------------
      const hourHands = this.hourHands, minHands = this.minHands;
      for (let i = 0; i < 4; i++) {
        const f = this._face((i * PI) / 2);

        // base window + tall tower slits
        f.add(B(0.45, 1.2, 0.08, M.glass, 0, 2.2, 1.3));
        f.add(B(0.26, 1.5, 0.06, M.glass, -0.45, 5.5, 1.06));
        f.add(B(0.26, 1.5, 0.06, M.glass, 0.45, 5.5, 1.06));

        // clock face: disc + gold ring + 12 ticks + two hands
        const disc = new THREE.Mesh(new THREE.CircleGeometry(1.0, 32), M.clockFace);
        disc.position.set(0, 9.4, 1.36);
        f.add(disc);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.03, 0.09, 8, 32), M.gold);
        ring.position.set(0, 9.4, 1.37);
        ring.castShadow = true;
        f.add(ring);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * PI * 2, big = k % 3 === 0;
          const tick = B(big ? 0.09 : 0.05, big ? 0.2 : 0.13, 0.03, M.black, Math.sin(a) * 0.84, 9.4 + Math.cos(a) * 0.84, 1.38);
          tick.rotation.z = -a;
          tick.castShadow = false;
          f.add(tick);
        }
        const hp = new THREE.Group(); hp.position.set(0, 9.4, 1.4);
        hp.add(B(0.1, 0.5, 0.03, M.black, 0, 0.25, 0));
        const mp = new THREE.Group(); mp.position.set(0, 9.4, 1.43);
        mp.add(B(0.065, 0.82, 0.03, M.black, 0, 0.41, 0));
        f.add(hp, mp, U.sphere(0.08, M.gold, 0, 9.4, 1.45, 8, 6));
        hourHands.push(hp); minHands.push(mp);

        // belfry: glowing arched openings
        f.add(B(0.9, 0.95, 0.06, M.belfry, 0, 11.95, 1.16));
        const arch = new THREE.Mesh(new THREE.CircleGeometry(0.45, 16, 0, PI), M.belfry);
        arch.position.set(0, 12.42, 1.165);
        f.add(arch);
        f.add(B(0.1, 1.2, 0.1, M.stoneDark, -0.62, 12.15, 1.15));
        f.add(B(0.1, 1.2, 0.1, M.stoneDark, 0.62, 12.15, 1.15));
      }

      // ---- roof & spire ----------------------------------------------------------
      const flare = U.cone(1.85, 0.8, 4, M.roof, 0, 13.55, 0);
      flare.rotation.y = PI / 4;
      g.add(flare);
      const spire = U.cone(1.25, 2.9, 4, M.roof, 0, 15.4, 0);
      spire.rotation.y = PI / 4;
      g.add(spire);
      const goldBand = U.cyl(1.05, 1.1, 0.12, 4, M.gold, 0, 14.1, 0);
      goldBand.rotation.y = PI / 4;
      g.add(goldBand);
      g.add(U.sphere(0.17, M.gold, 0, 16.95, 0, 10, 8));
      g.add(U.cone(0.07, 0.9, 6, M.gold, 0, 17.5, 0));

      // warm night light
      const l = this.rig.light(0xffc47a, 1.8, 17);
      l.position.set(0, 10.5, 3.2);
      g.add(l);
    }

    update() {
      // Hands follow the visitor's real wall clock (smooth sweep of minute & hour hands)
      this._date.setTime(Date.now());
      const d = this._date;
      const m = d.getMinutes() + d.getSeconds() / 60;
      const h = (d.getHours() % 12) + m / 60;
      const ha = -(h / 12) * PI * 2, ma = -(m / 60) * PI * 2;
      for (let i = 0; i < 4; i++) {
        this.hourHands[i].rotation.z = ha;
        this.minHands[i].rotation.z = ma;
      }
    }
  }

  LI.BigBen = BigBen;
})();
