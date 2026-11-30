/* ==========================================================================
 * landmarks.js — Landmark base class + London Eye, Tower Bridge, Houses of
 * Parliament, double-decker Bus, Thames Boat and small street props.
 * All of them are assembled from primitive geometries + shared toon materials.
 * Lights are registered in the LampRig so they switch on/off with the clock.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;
  const V3 = THREE.Vector3;
  const PI = Math.PI;

  /** Base class: owns a Group and knows the shared materials + lamp rig. */
  class Landmark {
    constructor(M, rig) {
      this.M = M;
      this.rig = rig;
      this.group = new THREE.Group();
    }
    update(dt, t, env) { /* override */ }
  }
  LI.Landmark = Landmark;

  // ======================================================== LONDON EYE ===
  class LondonEye extends Landmark {
    constructor(M, rig) {
      super(M, rig);
      this.R = 4.0;
      this.cy = 4.9;
      this.speed = 0.09;        // rad/s — slow, majestic rotation
      this.cabins = [];
      this._build();
    }

    _build() {
      const M = this.M, g = this.group, R = this.R;
      const wheel = (this.wheel = new THREE.Group());
      wheel.position.set(0, this.cy, 0);
      g.add(wheel);

      // Twin rims (LED lit at night, hue slowly cycles)
      const rimGeo = new THREE.TorusGeometry(R, 0.09, 8, 72);
      [-0.28, 0.28].forEach(function (z) {
        const rim = new THREE.Mesh(rimGeo, M.ledRim);
        rim.position.z = z;
        rim.castShadow = true;
        wheel.add(rim);
      });
      const inner = new THREE.Mesh(new THREE.TorusGeometry(R * 0.55, 0.05, 6, 48), M.steel);
      inner.castShadow = true;
      wheel.add(inner);

      // Spokes (cable-stayed look): hub -> rim on both sides
      const hubA = new V3(), hubB = new V3(), rimP = new V3();
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * PI * 2, cx = Math.cos(a) * R, cy = Math.sin(a) * R;
        [-1, 1].forEach(function (s) {
          hubA.set(0, 0, s * 0.22);
          rimP.set(cx, cy, s * 0.28);
          wheel.add(U.strut(hubA.clone(), rimP.clone(), 0.016, M.steel, 4));
        });
      }
      // Hub
      const hub = U.cyl(0.34, 0.34, 1.2, 16, M.red, 0, 0, 0);
      hub.rotation.x = PI / 2;
      wheel.add(hub);

      // 16 egg-shaped cabins that always hang upright (counter-rotated every frame)
      const cabinGeo = new THREE.SphereGeometry(0.3, 12, 10);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * PI * 2;
        const pivot = new THREE.Group();
        pivot.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
        const body = new THREE.Mesh(cabinGeo, M.cabin);
        body.scale.set(0.95, 1.1, 1.7);
        body.position.y = -0.36;
        body.castShadow = true;
        pivot.add(body);
        pivot.add(U.box(0.05, 0.32, 0.05, M.steel, 0, -0.14, 0));
        wheel.add(pivot);
        this.cabins.push(pivot);
      }

      // A-frame support on the back side of the wheel
      const hubTop = new V3(0, this.cy, -0.55);
      [-1, 1].forEach(function (s) {
        g.add(U.strut(hubTop.clone(), new V3(s * 2.1, 0, -2.2), 0.15, M.steel, 8));
        g.add(U.box(0.8, 0.25, 0.8, M.stoneGrey, s * 2.1, 0.12, -2.2));
      });
      g.add(U.strut(new V3(-2.1, 0.3, -2.2), new V3(2.1, 0.3, -2.2), 0.08, M.steel, 6));
      g.add(U.strut(new V3(0, this.cy, -0.55), new V3(0, this.cy, 0.5), 0.2, M.steel, 8));

      // boarding platform + night light
      g.add(U.box(2.8, 0.22, 1.5, M.stoneGrey, 0, 0.11, 1.8));
      g.add(U.box(2.8, 0.5, 0.06, M.blue, 0, 0.47, 2.55));
      const l = this.rig.light(0x9db8ff, 1.5, 14);
      l.position.set(0, 3.2, 2.8);
      g.add(l);
    }

    update(dt, t) {
      this.wheel.rotation.z -= this.speed * dt;
      const inv = -this.wheel.rotation.z;
      for (let i = 0; i < this.cabins.length; i++) this.cabins[i].rotation.z = inv; // keep cabins upright
      // slow LED colour cycling (only visible when lit)
      const h = (t * 0.03) % 1;
      this.M.ledRim.emissive.setHSL(h, 0.85, 0.55);
      this.M.cabin.emissive.setHSL((h + 0.5) % 1, 0.8, 0.62);
    }
  }
  LI.LondonEye = LondonEye;

  // ======================================================= TOWER BRIDGE ===
  class TowerBridge extends Landmark {
    constructor(M, rig) {
      super(M, rig);
      this._build();
    }

    _tower(sz) {
      const M = this.M, t = new THREE.Group();
      t.position.z = sz * 2.7;
      t.add(U.box(1.95, 1.0, 1.95, M.stoneGreyDark, 0, 0.5, 0));
      t.add(U.box(1.5, 4.9, 1.5, M.stoneGrey, 0, 3.45, 0));
      // corner buttresses
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (c) {
        t.add(U.box(0.3, 4.9, 0.3, M.stoneGreyDark, c[0] * 0.72, 3.45, c[1] * 0.72));
        t.add(U.cyl(0.2, 0.2, 0.9, 8, M.stoneGrey, c[0] * 0.72, 6.35, c[1] * 0.72));
        t.add(U.cone(0.26, 0.75, 8, M.roof, c[0] * 0.72, 7.2, c[1] * 0.72));
      });
      t.add(U.box(1.7, 0.22, 1.7, M.blue, 0, 5.95, 0));
      // glowing window slits on all four faces
      for (let level = 0; level < 3; level++) {
        const y = 2.2 + level * 1.3;
        t.add(U.box(0.22, 0.7, 0.06, M.glass, 0, y, 0.77));
        t.add(U.box(0.22, 0.7, 0.06, M.glass, 0, y, -0.77));
        t.add(U.box(0.06, 0.7, 0.22, M.glass, 0.77, y, 0));
        t.add(U.box(0.06, 0.7, 0.22, M.glass, -0.77, y, 0));
      }
      // steep roof + flag pole
      const roof = U.cone(1.25, 1.9, 4, M.roof, 0, 6.95, 0);
      roof.rotation.y = PI / 4;
      t.add(roof);
      t.add(U.cyl(0.03, 0.03, 0.8, 4, M.gold, 0, 8.3, 0));
      t.add(U.sphere(0.07, M.gold, 0, 8.72, 0, 6, 5));
      return t;
    }

    _build() {
      const M = this.M, g = this.group;
      const deckY = 1.0;
      // Deck (road) with blue girders
      g.add(U.box(2.2, 0.3, 8.4, M.road, 0, deckY, 0));
      g.add(U.box(0.14, 0.5, 8.4, M.blue, 1.08, deckY + 0.3, 0));
      g.add(U.box(0.14, 0.5, 8.4, M.blue, -1.08, deckY + 0.3, 0));
      for (let z = -4; z <= 4; z += 1.0) g.add(U.box(0.5, 0.04, 0.07, M.roadLine, 0, deckY + 0.16, z));
      // Approach ramps (rotated boxes) + supports
      [-1, 1].forEach(function (s) {
        const len = 1.5, rise = deckY + 0.15, ang = Math.atan2(rise, len);
        const ramp = U.box(2.2, 0.25, Math.hypot(len, rise), M.road, 0, rise / 2, s * (4.2 + len / 2));
        ramp.rotation.x = s * ang;
        g.add(ramp);
        const rl = U.box(0.14, 0.5, Math.hypot(len, rise), M.blue, 1.08, rise / 2 + 0.3, s * (4.2 + len / 2));
        rl.rotation.x = s * ang;
        const rr = rl.clone();
        rr.position.x = -1.08;
        g.add(rl, rr);
        [3.4, 4.0].forEach(function (z) {
          g.add(U.box(0.3, deckY - 0.15, 0.3, M.stoneGreyDark, 0.85, (deckY - 0.15) / 2, s * z));
          g.add(U.box(0.3, deckY - 0.15, 0.3, M.stoneGreyDark, -0.85, (deckY - 0.15) / 2, s * z));
        });
      });

      // Two towers
      g.add(this._tower(-1), this._tower(1));

      // High level glazed walkway (lights up at night)
      g.add(U.box(0.9, 0.18, 3.9, M.blue, 0, 5.05, 0));
      g.add(U.box(0.9, 0.18, 3.9, M.blue, 0, 4.1, 0));
      g.add(U.box(0.05, 0.8, 3.9, M.glass, 0.4, 4.58, 0));
      g.add(U.box(0.05, 0.8, 3.9, M.glass, -0.4, 4.58, 0));
      [-1.4, 0, 1.4].forEach(function (z) { g.add(U.box(0.95, 1.1, 0.1, M.blueDark, 0, 4.58, z)); });

      // Suspension chains (quadratic Bézier tubes) + hangers + glowing beads
      [-1, 1].forEach(function (sz) {
        [-1, 1].forEach(function (sx) {
          const x = sx * 1.12;
          const p0 = new V3(x, 5.4, sz * 3.4), p1 = new V3(x, 2.0, sz * 4.55), p2 = new V3(x, deckY + 0.55, sz * 4.9);
          const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
          const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.06, 5, false), M.blue);
          tube.castShadow = true;
          g.add(tube);
          g.add(U.strut(new V3(sx * 0.75, 5.4, sz * 3.4), p0, 0.05, M.blue, 5));
          for (let k = 1; k <= 4; k++) {
            const p = curve.getPoint(k / 5);
            g.add(U.strut(p, new V3(p.x, deckY + 0.5, p.z), 0.025, M.blue, 4));
            g.add(U.sphere(0.075, M.bridgeGlow, p.x, p.y, p.z, 6, 5));
          }
        });
      });

      const l = this.rig.light(0x9fd0ff, 1.6, 15);
      l.position.set(0, 4.6, 0);
      g.add(l);
    }
  }
  LI.TowerBridge = TowerBridge;

  // ====================================================== PARLIAMENT ===
  class Parliament extends Landmark {
    constructor(M, rig) {
      super(M, rig);
      this.L = 10.8;
      this._build();
    }

    _tower(w, h, roofH) {
      const M = this.M, t = new THREE.Group();
      t.add(U.box(w, h, w, M.stone, 0, h / 2, 0));
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (c) {
        t.add(U.box(w * 0.2, h, w * 0.2, M.stoneDark, (c[0] * w) / 2, h / 2, (c[1] * w) / 2));
      });
      for (let y = 1.3; y < h - 0.6; y += 1.2) {
        t.add(U.box(w * 0.25, 0.6, 0.05, M.glass, 0, y, w / 2 + 0.01));
        t.add(U.box(w * 0.25, 0.6, 0.05, M.glass, 0, y, -w / 2 - 0.01));
        t.add(U.box(0.05, 0.6, w * 0.25, M.glass, w / 2 + 0.01, y, 0));
        t.add(U.box(0.05, 0.6, w * 0.25, M.glass, -w / 2 - 0.01, y, 0));
      }
      t.add(U.box(w * 1.15, 0.2, w * 1.15, M.stoneDark, 0, h + 0.1, 0));
      const roof = U.cone(w * 0.85, roofH, 4, M.roof, 0, h + 0.2 + roofH / 2, 0);
      roof.rotation.y = PI / 4;
      t.add(roof);
      t.add(U.cyl(0.03, 0.03, 0.7, 4, M.gold, 0, h + roofH + 0.5, 0));
      return t;
    }

    _build() {
      const M = this.M, g = this.group, L = this.L;
      g.add(U.box(L, 2.2, 2.8, M.stone, 0, 1.1, 0));
      g.add(U.box(L + 0.2, 0.18, 3.0, M.stoneDark, 0, 0.09, 0));
      g.add(U.box(L + 0.1, 0.12, 2.9, M.stoneDark, 0, 2.2, 0));
      // pitched slate roof: a box rotated 45° about the long axis shows only its ridge
      const roof = U.box(L - 0.2, 2.0, 2.0, M.roof, 0, 2.25, 0);
      roof.rotation.x = PI / 4;
      g.add(roof);
      // gothic window bays on both long faces
      const n = 14;
      for (let i = 0; i < n; i++) {
        const x = -L / 2 + 0.7 + (i * (L - 1.4)) / (n - 1);
        [-1, 1].forEach(function (s) {
          g.add(U.box(0.3, 0.75, 0.06, M.glass, x, 1.25, s * 1.42));
          g.add(U.box(0.26, 0.45, 0.06, M.glass, x, 1.9, s * 1.42));
          g.add(U.cone(0.1, 0.35, 4, M.stoneDark, x + (L - 1.4) / (2 * (n - 1)), 2.45, s * 1.35));
        });
      }
      // end towers
      const victoria = this._tower(1.7, 5.4, 1.5);
      victoria.position.set(L / 2 - 0.3, 0, -0.2);
      g.add(victoria);
      const mid = this._tower(1.2, 3.6, 1.2);
      mid.position.set(-0.8, 0.0, 0);
      mid.position.y = 1.9;
      g.add(mid);
      const west = this._tower(1.0, 3.0, 1.0);
      west.position.set(-L / 2 + 0.8, 0, 0.2);
      g.add(west);

      const l = this.rig.light(0xffc070, 1.2, 12);
      l.position.set(0, 3.2, 2.2);
      g.add(l);
    }
  }
  LI.Parliament = Parliament;

  // ============================================================== BUS ===
  /** Red double-decker driving a stadium-shaped loop on the Embankment road. */
  class Bus extends Landmark {
    constructor(M, rig) {
      super(M, rig);
      this.wheels = [];
      this.xmin = -10; this.xmax = 10; this.zA = 1.6; this.zB = 2.4;
      this.r = (this.zB - this.zA) / 2;
      this.len = 2 * (this.xmax - this.xmin) + 2 * PI * this.r;
      this.s = 3;
      this.speed = 2.2;
      this._build();
    }

    _build() {
      const M = this.M, b = new THREE.Group();
      b.add(U.box(2.4, 0.7, 1.0, M.red, 0, 0.62, 0));
      b.add(U.box(2.2, 0.62, 0.96, M.red, -0.05, 1.28, 0));
      b.add(U.box(2.26, 0.06, 1.0, M.redDark, -0.05, 1.62, 0));
      b.add(U.box(2.42, 0.08, 1.02, M.redDark, 0, 0.3, 0));
      for (let k = 0; k < 4; k++) b.add(U.box(0.42, 0.28, 1.02, M.black, -0.8 + k * 0.52, 0.72, 0));
      for (let k = 0; k < 4; k++) b.add(U.box(0.42, 0.3, 0.99, M.black, -0.8 + k * 0.5, 1.3, 0));
      b.add(U.box(0.05, 0.5, 0.82, M.black, 1.2, 0.74, 0));
      b.add(U.box(0.05, 0.3, 0.8, M.black, 1.05, 1.3, 0));
      b.add(U.box(0.04, 0.12, 0.5, M.white, 1.21, 1.08, 0));
      [-0.3, 0.3].forEach(function (z) {
        b.add(U.sphere(0.07, M.headlight, 1.22, 0.45, z, 6, 5));
        b.add(U.sphere(0.06, M.red, -1.21, 0.45, z, 6, 5));
      });
      const wheelGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.14, 12);
      const self = this;
      [[0.78, 0.5], [0.78, -0.5], [-0.78, 0.5], [-0.78, -0.5]].forEach(function (p) {
        const w = new THREE.Group();
        w.position.set(p[0], 0.22, p[1]);
        const m = new THREE.Mesh(wheelGeo, M.black);
        m.rotation.x = PI / 2;
        m.castShadow = true;
        w.add(m);
        w.add(U.box(0.08, 0.08, 0.16, M.white, 0.12, 0, 0));
        b.add(w);
        self.wheels.push(w);
      });
      b.scale.setScalar(0.95);
      this.body = b;
      this.group.add(b);
    }

    update(dt, t) {
      this.s = (this.s + this.speed * dt) % this.len;
      const s = this.s, run = this.xmax - this.xmin, r = this.r, arc = PI * r;
      let x, z, head;
      if (s < run) { x = this.xmin + s; z = this.zA; head = 0; }
      else if (s < run + arc) {                         // U-turn at the east end
        const phi = (s - run) / r;
        x = this.xmax + r * Math.sin(phi); z = this.zA + r - r * Math.cos(phi); head = -phi;
      } else if (s < 2 * run + arc) {
        x = this.xmax - (s - run - arc); z = this.zB; head = -PI;
      } else {                                         // U-turn at the west end
        const phi = PI + (s - 2 * run - arc) / r;
        x = this.xmin + r * Math.sin(phi); z = this.zA + r - r * Math.cos(phi); head = -phi;
      }
      this.group.position.set(x, 0.03 + Math.abs(Math.sin(t * 9)) * 0.01, z);
      this.group.rotation.y = head;
      const spin = (this.speed * dt) / 0.22;
      for (let i = 0; i < this.wheels.length; i++) this.wheels[i].rotation.z -= spin;
    }
  }
  LI.Bus = Bus;

  // ============================================================= BOAT ===
  /** Little tour boat cruising up the Thames; fades in/out at the island rim. */
  class Boat extends Landmark {
    constructor(M, rig, island) {
      super(M, rig);
      this.island = island;
      this.x = -9;
      this.speed = 1.3;
      const b = new THREE.Group();
      b.add(U.box(1.5, 0.28, 0.55, M.white, 0, 0.1, 0));
      const bow = U.cone(0.3, 0.5, 4, M.white, 0.98, 0.1, 0);
      bow.rotation.z = -PI / 2;   // cone tip (+y) now points along +x (travel direction)
      b.add(bow);
      b.add(U.box(1.5, 0.08, 0.57, M.red, 0, 0.0, 0));
      b.add(U.box(0.8, 0.34, 0.45, M.stoneGrey, -0.15, 0.4, 0));
      b.add(U.box(0.84, 0.1, 0.5, M.blue, -0.15, 0.62, 0));
      b.add(U.box(0.5, 0.14, 0.46, M.glass, -0.15, 0.42, 0));
      b.add(U.cyl(0.07, 0.07, 0.12, 6, M.redDark, -0.45, 0.68, 0));   // low funnel (must clear the bridge deck)
      this.body = b;
      this.group.add(b);
    }
    update(dt, t) {
      this.x += this.speed * dt;
      if (this.x > 11.5) this.x = -11.5;
      const x = this.x, isl = this.island;
      const z = isl.riverZ(x) + Math.sin(x * 0.7) * 0.18;
      this.group.position.set(x, 0.09 + Math.sin(t * 2.0) * 0.03, z);
      this.group.rotation.y = -Math.atan2(isl.riverSlope(x), 1);
      this.group.rotation.z = Math.sin(t * 1.7) * 0.03;
      this.group.scale.setScalar(U.smoothstep(-11.5, -9.5, x) * U.smoothstep(11.5, 9.5, x)); // fade at rim
    }
  }
  LI.Boat = Boat;

  // ============================================================ PROPS ===
  LI.Props = {
    /** Red K6 telephone box. */
    phoneBox: function (M) {
      const g = new THREE.Group();
      g.add(U.box(0.55, 0.12, 0.55, M.redDark, 0, 0.06, 0));
      g.add(U.box(0.5, 1.05, 0.5, M.red, 0, 0.64, 0));
      g.add(U.box(0.56, 0.1, 0.56, M.redDark, 0, 1.2, 0));
      g.add(U.cyl(0.2, 0.26, 0.12, 4, M.red, 0, 1.3, 0));
      [0, PI / 2, PI, -PI / 2].forEach(function (ry) {   // one glazed panel per face
        const holder = new THREE.Group();
        holder.rotation.y = ry;
        holder.add(U.box(0.34, 0.74, 0.04, M.glass, 0, 0.66, 0.26));
        g.add(holder);
      });
      return g;
    },
    /** Victorian street lamp (bulb switches colour via LampRig). */
    lampPost: function (M) {
      const g = new THREE.Group();
      g.add(U.cyl(0.07, 0.1, 1.9, 6, M.black, 0, 0.95, 0));
      g.add(U.cyl(0.14, 0.1, 0.12, 6, M.black, 0, 0.06, 0));
      g.add(U.sphere(0.17, M.lampBulb, 0, 2.05, 0, 8, 6));
      g.add(U.cone(0.22, 0.2, 6, M.black, 0, 2.28, 0));
      return g;
    }
  };
})();
