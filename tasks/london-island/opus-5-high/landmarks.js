/* =============================================================================
 * landmarks.js — Big Ben, the London Eye and Tower Bridge.
 *
 * Every landmark derives from `Landmark`, which standardises:
 *   .group            scene graph root (parented to the floating island)
 *   .update(dt, time, cycle)
 *   .setLights(f)     f = 0 (off, daytime) .. 1 (fully lit, night)
 *
 * Lighting rule (see DayNightCycle.lampFactor): emissive materials + a small
 * number of PointLights ramp up from the moment dusk begins and fade out again
 * just before dawn completes. Point lights are never removed or toggled with
 * `.visible` — only their intensity changes — because changing the light count
 * forces Three.js to recompile every shader program (a visible hitch).
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD;
  const M = LD.M;

  class Landmark {
    constructor(THREE) {
      this.THREE = THREE;
      this.group = new THREE.Group();
      this.glowMats = [];     // materials whose emissive follows lampFactor
      this.lights = [];       // [{ light, max }]
    }
    /** Register an emissive material so it joins the dusk light-up. */
    glow(mat, strength) { this.glowMats.push({ mat: mat, s: strength === undefined ? 1 : strength }); return mat; }
    addLight(light, max) { this.lights.push({ light: light, max: max }); this.group.add(light); return light; }
    setLights(f) {
      for (let i = 0; i < this.glowMats.length; i++) {
        const g = this.glowMats[i];
        g.mat.emissiveIntensity = f * g.s;
      }
      for (let i = 0; i < this.lights.length; i++) {
        this.lights[i].light.intensity = f * this.lights[i].max;
      }
    }
    update() {}
  }

  /* ========================================================= Big Ben ===== */
  class BigBen extends Landmark {
    constructor(THREE) {
      super(THREE);
      const g = this.group;

      const stone = LD.toon(THREE, 0xd8c49a, { soft: true });
      this.matStone = stone;
      const trim = LD.toon(THREE, 0xe0b94e, { soft: true });
      const roof = LD.toon(THREE, 0x4e6b52, { soft: true });
      const dark = LD.toon(THREE, 0x6e5a3c);

      /* --- plinth / terrace ------------------------------------------- */
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(9, 1.0, 9), LD.toon(THREE, 0xc9bda6, { soft: true }), { pos: [0, 0.5, 0] }));
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(7.4, 1.2, 7.4), stone, { pos: [0, 1.5, 0] }));

      /* --- main shaft: square tapered prism (4-sided cylinder) --------
         A 4-segment cylinder's `radius` reaches its CORNERS, so after the 45°
         yaw that squares it up, each wall sits at radius * cos(45°) from the
         axis. `faceDist(y)` returns that distance at a given height and is the
         single source of truth for everything mounted on the walls.        */
      const SHAFT_H = 19;
      const SHAFT_Y0 = 1.2;
      const R_BOT = 3.45, R_TOP = 3.05, COS45 = Math.SQRT1_2;
      const faceDist = function (y) {
        const f = M.clamp((y - SHAFT_Y0) / SHAFT_H, 0, 1);
        return (R_BOT + (R_TOP - R_BOT) * f) * COS45;
      };
      g.add(LD.mesh(THREE, new THREE.CylinderGeometry(R_TOP, R_BOT, SHAFT_H, 4, 1), stone, {
        pos: [0, SHAFT_Y0 + SHAFT_H / 2, 0], rot: [0, Math.PI / 4, 0]
      }));

      /* --- corner pilasters + horizontal string courses --------------- */
      const pil = new THREE.BoxGeometry(0.46, SHAFT_H, 0.46);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        // The prism's corners stay at `radius` from the axis, on the diagonals.
        const rc = (R_BOT + R_TOP) * 0.5 - 0.05;
        g.add(LD.mesh(THREE, pil, dark, {
          pos: [Math.cos(a) * rc, SHAFT_Y0 + SHAFT_H / 2, Math.sin(a) * rc]
        }));
      }
      for (let i = 0; i < 5; i++) {
        const y = 4.2 + i * 3.6;
        const w = faceDist(y) * 2 + 0.55 - i * 0.05;   // slight cornice overhang
        g.add(LD.mesh(THREE, new THREE.BoxGeometry(w, 0.3, w), trim, { pos: [0, y, 0] }));
      }
      /* --- tall lancet windows on all four faces ---------------------- */
      const winMat = this.glow(LD.toon(THREE, 0x3b4668, { emissive: 0xffd98a, emissiveIntensity: 0 }), 1.1);
      this.matWin = winMat;
      const winGeo = new THREE.PlaneGeometry(0.6, 2.0);
      for (let f = 0; f < 4; f++) {
        const a = f * Math.PI / 2;
        for (let row = 0; row < 4; row++) {
          for (let c = -1; c <= 1; c++) {
            const y = 5.3 + row * 3.6;
            const d = faceDist(y) + 0.04;               // sits flush on the wall
            const px = Math.sin(a) * d + Math.cos(a) * c * 1.05;
            const pz = Math.cos(a) * d - Math.sin(a) * c * 1.05;
            g.add(LD.mesh(THREE, winGeo, winMat, {
              pos: [px, y, pz], rot: [0, a, 0], cast: false, receive: false
            }));
          }
        }
      }

      /* --- clock stage ------------------------------------------------ */
      const CLOCK_W = 5.8, CLOCK_HALF = CLOCK_W / 2;
      const CLOCK_Y = SHAFT_Y0 + SHAFT_H + 2.6;
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(CLOCK_W, 5.6, CLOCK_W), stone, { pos: [0, CLOCK_Y, 0] }));
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(6.3, 0.5, 6.3), trim, { pos: [0, CLOCK_Y - 2.9, 0] }));
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(6.4, 0.6, 6.4), trim, { pos: [0, CLOCK_Y + 2.9, 0] }));
      this.clockY = CLOCK_Y;

      /* --- four illuminated clock faces with working hands ------------ */
      const faceMat = this.glow(LD.toon(THREE, 0xfff6e2, { emissive: 0xffe9b0, emissiveIntensity: 0, soft: true }), 1.5);
      this.matFace = faceMat;
      const ringMat = trim;
      const handMat = LD.toon(THREE, 0x2c2a26);
      const faceGeo = new THREE.CircleGeometry(1.95, 24);
      const ringGeo = new THREE.TorusGeometry(2.0, 0.16, 6, 24);
      const hourGeo = new THREE.BoxGeometry(0.17, 1.1, 0.06);
      const minGeo = new THREE.BoxGeometry(0.12, 1.65, 0.06);
      const pipGeo = new THREE.BoxGeometry(0.11, 0.3, 0.05);
      this.hands = [];
      for (let f = 0; f < 4; f++) {
        const a = f * Math.PI / 2;
        const nx = Math.sin(a), nz = Math.cos(a);
        const holder = new THREE.Group();
        holder.position.set(nx * (CLOCK_HALF + 0.04), CLOCK_Y, nz * (CLOCK_HALF + 0.04));
        holder.rotation.y = a;
        holder.add(LD.mesh(THREE, faceGeo, faceMat, { pos: [0, 0, 0], cast: false, receive: false }));
        holder.add(LD.mesh(THREE, ringGeo, ringMat, { pos: [0, 0, 0.02], cast: false }));
        for (let h = 0; h < 12; h++) {
          const ha = h * M.TAU / 12;
          holder.add(LD.mesh(THREE, pipGeo, handMat, {
            pos: [Math.sin(ha) * 1.62, Math.cos(ha) * 1.62, 0.06], rot: [0, 0, -ha], cast: false, receive: false
          }));
        }
        // Hands pivot around their base: offset the mesh inside a pivot group.
        const hp = new THREE.Group(), mp = new THREE.Group();
        const hm = LD.mesh(THREE, hourGeo, handMat, { pos: [0, 0.45, 0.1], cast: false, receive: false });
        const mm = LD.mesh(THREE, minGeo, handMat, { pos: [0, 0.72, 0.12], cast: false, receive: false });
        hp.add(hm); mp.add(mm);
        hp.position.z = 0.06; mp.position.z = 0.06;
        holder.add(hp, mp);
        g.add(holder);
        this.hands.push({ hour: hp, minute: mp });
      }

      /* --- belfry + pinnacles + spire --------------------------------- */
      const BEL_W = 5.0, BEL_HALF = BEL_W / 2;
      const BEL_Y = CLOCK_Y + 4.4;
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(BEL_W, 3.2, BEL_W), stone, { pos: [0, BEL_Y, 0] }));
      const arch = this.glow(LD.toon(THREE, 0x33405f, { emissive: 0xffd08a, emissiveIntensity: 0 }), 1.0);
      const archGeo = new THREE.PlaneGeometry(1.3, 2.1);
      for (let f = 0; f < 4; f++) {
        const a = f * Math.PI / 2;
        g.add(LD.mesh(THREE, archGeo, arch, {
          pos: [Math.sin(a) * (BEL_HALF + 0.04), BEL_Y, Math.cos(a) * (BEL_HALF + 0.04)],
          rot: [0, a, 0], cast: false, receive: false
        }));
      }
      const pinGeo = new THREE.ConeGeometry(0.5, 2.6, 4);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        // Corner pinnacles: diagonal distance to a box corner is half * √2.
        const rp = BEL_HALF * Math.SQRT2 * 0.78;
        g.add(LD.mesh(THREE, pinGeo, roof, {
          pos: [Math.cos(a) * rp, BEL_Y + 2.8, Math.sin(a) * rp], rot: [0, Math.PI / 4, 0]
        }));
      }
      const spireY = BEL_Y + 1.6;
      g.add(LD.mesh(THREE, new THREE.ConeGeometry(3.3, 7.5, 4), roof, {
        pos: [0, spireY + 3.75, 0], rot: [0, Math.PI / 4, 0]
      }));
      g.add(LD.mesh(THREE, new THREE.SphereGeometry(0.55, 10, 8), trim, { pos: [0, spireY + 7.8, 0] }));
      const finialMat = this.glow(LD.toon(THREE, 0xffe9a8, { emissive: 0xffcf5a, emissiveIntensity: 0 }), 2.4);
      g.add(LD.mesh(THREE, new THREE.ConeGeometry(0.16, 1.6, 6), finialMat, { pos: [0, spireY + 9.0, 0], cast: false }));
      this.topY = spireY + 9.8;

      /* --- warm point light washing the clock stage ------------------- */
      const pl = new THREE.PointLight(0xffc878, 0, 26, 2);
      pl.position.set(0, CLOCK_Y, 0);
      this.addLight(pl, 2.6);
    }

    update(dt, time, cycle) {
      /* Clock hands show the in-world time: 1 cycle = 24 h, so the hour hand
         makes two turns per cycle and the minute hand twenty-four.          */
      const h = cycle.hours;
      const hourAngle = -(M.mod(h, 12) / 12) * M.TAU;
      const minAngle = -(M.mod(h * 60, 60) / 60) * M.TAU;
      for (let i = 0; i < this.hands.length; i++) {
        this.hands[i].hour.rotation.z = hourAngle;
        this.hands[i].minute.rotation.z = minAngle;
      }
    }
  }

  /* ======================================================= London Eye ==== */
  class LondonEye extends Landmark {
    constructor(THREE) {
      super(THREE);
      const g = this.group;
      const R = 8.6;
      const steel = LD.toon(THREE, 0xdfe6ee, { soft: true });
      const steelDark = LD.toon(THREE, 0x8f9aa8);
      const base = LD.toon(THREE, 0xc9bda6, { soft: true });

      /* --- wheel: two rims + radial spokes + crossed tension cables --- */
      const wheel = new THREE.Group();
      wheel.position.y = R + 2.2;
      g.add(wheel);
      this.wheel = wheel;

      const rimMat = this.glow(LD.toon(THREE, 0xe8f2ff, { emissive: 0x4fc9ff, emissiveIntensity: 0, soft: true }), 1.6);
      this.rimMat = rimMat;
      const rimGeo = new THREE.TorusGeometry(R, 0.22, 6, 56);
      for (let i = -1; i <= 1; i += 2) {
        wheel.add(LD.mesh(THREE, rimGeo, rimMat, { pos: [0, 0, i * 0.55] }));
      }
      // chords between the two rims
      const chordGeo = new THREE.CylinderGeometry(0.07, 0.07, 1.1, 4);
      const spokeGeo = new THREE.CylinderGeometry(0.055, 0.055, R, 4);
      const POD_N = 16;
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * M.TAU;
        const c = LD.mesh(THREE, chordGeo, steelDark, {
          pos: [Math.cos(a) * R, Math.sin(a) * R, 0], rot: [Math.PI / 2, 0, 0], cast: false
        });
        wheel.add(c);
        // spoke from hub to rim
        const s = LD.mesh(THREE, spokeGeo, steel, {
          pos: [Math.cos(a) * R / 2, Math.sin(a) * R / 2, 0], rot: [0, 0, a - Math.PI / 2], cast: false
        });
        wheel.add(s);
      }
      wheel.add(LD.mesh(THREE, new THREE.CylinderGeometry(0.85, 0.85, 2.2, 12), steelDark, {
        pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0]
      }));

      /* --- passenger capsules: counter-rotated to stay upright -------- */
      const podMat = this.glow(LD.toon(THREE, 0xbfe9ff, {
        emissive: 0x7fd4ff, emissiveIntensity: 0, soft: true, transparent: true, opacity: 0.92
      }), 1.4);
      this.podMat = podMat;
      const podGeo = new THREE.SphereGeometry(0.78, 12, 9);
      const podRing = new THREE.TorusGeometry(0.8, 0.07, 5, 12);
      this.pods = [];
      for (let i = 0; i < POD_N; i++) {
        const a = (i / POD_N) * M.TAU;
        const pod = new THREE.Group();
        pod.position.set(Math.cos(a) * (R + 0.95), Math.sin(a) * (R + 0.95), 0);
        const body = LD.mesh(THREE, podGeo, podMat, { cast: false, receive: false });
        body.scale.set(1, 0.78, 1.25);
        pod.add(body);
        pod.add(LD.mesh(THREE, podRing, steelDark, { rot: [Math.PI / 2, 0, 0], cast: false, receive: false }));
        wheel.add(pod);
        this.pods.push(pod);
      }

      /* --- A-frame legs and back-stay cables -------------------------- */
      const legGeo = new THREE.CylinderGeometry(0.3, 0.46, R + 3.4, 6);
      for (let i = -1; i <= 1; i += 2) {
        const leg = LD.mesh(THREE, legGeo, steel, {
          pos: [i * 2.0, (R + 2.2) / 2, 1.9], rot: [-0.33, 0, -i * 0.26]
        });
        g.add(leg);
      }
      const stayGeo = new THREE.CylinderGeometry(0.1, 0.1, R + 6, 4);
      for (let i = -1; i <= 1; i += 2) {
        g.add(LD.mesh(THREE, stayGeo, steelDark, {
          pos: [i * 2.6, (R + 2.2) * 0.52, -3.6], rot: [0.5, 0, -i * 0.3], cast: false
        }));
      }
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(11, 1.0, 7), base, { pos: [0, 0.5, -0.4] }));
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(12.4, 0.4, 8.4), base, { pos: [0, 0.2, -0.4] }));

      /* --- cool uplight so the wheel reads as a landmark at night ----- */
      const pl = new THREE.PointLight(0x6fd0ff, 0, 34, 2);
      pl.position.set(0, R + 2.2, 0);
      this.addLight(pl, 2.2);
      const pl2 = new THREE.PointLight(0xa26bff, 0, 24, 2);
      pl2.position.set(0, 2.5, 2);
      this.addLight(pl2, 1.2);
    }

    update(dt, time, cycle) {
      // Slow majestic rotation: one revolution ≈ 50 s.
      this.wheel.rotation.z += dt * (M.TAU / 50);
      const z = this.wheel.rotation.z;
      // Keep every capsule level, exactly like the real gondolas.
      for (let i = 0; i < this.pods.length; i++) this.pods[i].rotation.z = -z;
    }
  }

  /* ====================================================== Tower Bridge === */
  class TowerBridge extends Landmark {
    constructor(THREE, opts) {
      super(THREE);
      opts = opts || {};
      const g = this.group;
      const span = opts.span || 15.5;      // half length of the deck
      const towerX = opts.towerX || 4.2;   // towers stand in the water

      const stone = LD.toon(THREE, 0xcdbfa4, { soft: true });
      const stoneDark = LD.toon(THREE, 0xa89779, { soft: true });
      const roof = LD.toon(THREE, 0x3f7f8c, { soft: true });
      const steel = LD.toon(THREE, 0x8fb4d8, { soft: true });
      const road = LD.toon(THREE, 0x55585f, { soft: true });
      const line = LD.flat(THREE, 0xe8d86a);
      const blue = LD.toon(THREE, 0x2f5f9e, { soft: true });

      const winMat = this.glow(LD.toon(THREE, 0x35415f, { emissive: 0xffd08a, emissiveIntensity: 0 }), 1.1);
      const walkMat = this.glow(LD.toon(THREE, 0xcfe6ff, { emissive: 0x6fb8ff, emissiveIntensity: 0, soft: true }), 1.2);

      /* Key clearances (local space, Y = 0 is the island lawn):
           deck surface        y = 2.75     (bus roof reaches ~5.5)
           arch lintel bottom  y = 6.8      -> the bus passes through
           roadway half-width  z = +-2.3    -> tower piers start at z = 2.3   */
      const DECK_W = 4.6, DECK_HALF = DECK_W / 2;
      const ARCH_Y = 6.8;

      /* --- roadway + approaches --------------------------------------- */
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(span * 2, 0.5, DECK_W), road, { pos: [0, 2.5, 0] }));
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(span * 2, 0.06, 0.24), line, { pos: [0, 2.77, 0], cast: false }));
      // kerbs / railings
      for (let i = -1; i <= 1; i += 2) {
        g.add(LD.mesh(THREE, new THREE.BoxGeometry(span * 2, 0.5, 0.3), blue, { pos: [0, 2.95, i * DECK_HALF] }));
        const postGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.9, 5);
        for (let k = -6; k <= 6; k++) {
          if (Math.abs(k) < 2) continue;              // keep the towers clear
          g.add(LD.mesh(THREE, postGeo, blue, { pos: [k * 2.0, 3.4, i * DECK_HALF], cast: false }));
        }
      }
      // ramp abutments on the river banks
      for (let i = -1; i <= 1; i += 2) {
        g.add(LD.mesh(THREE, new THREE.BoxGeometry(5.5, 2.8, 6.0), stoneDark, { pos: [i * (span - 2.2), 1.3, 0] }));
      }

      /* --- the two gothic towers --------------------------------------
         Each tower is TWO piers flanking the roadway plus a lintel and an
         upper block above it, so traffic really drives through the arch.  */
      this.towers = [];
      const PIER_Z = DECK_HALF + 0.9;       // 3.2 — outer face at 4.1
      const TOWER_D = (PIER_Z + 0.9) * 2;   // full depth, 8.2
      for (let i = -1; i <= 1; i += 2) {
        const t = new THREE.Group();
        t.position.set(i * towerX, 0, 0);
        // pier footing standing in the water
        t.add(LD.mesh(THREE, new THREE.BoxGeometry(5.4, 2.6, TOWER_D + 1.0), stoneDark, { pos: [0, 0.4, 0] }));
        // the two legs of the arch
        for (let s = -1; s <= 1; s += 2) {
          t.add(LD.mesh(THREE, new THREE.BoxGeometry(4.4, 11.2, 1.8), stone, { pos: [0, 6.4, s * PIER_Z] }));
        }
        // lintel over the roadway + the solid block above it
        t.add(LD.mesh(THREE, new THREE.BoxGeometry(4.4, 1.6, TOWER_D), stone, { pos: [0, ARCH_Y + 0.8, 0] }));
        t.add(LD.mesh(THREE, new THREE.BoxGeometry(4.4, 4.0, TOWER_D), stone, { pos: [0, 10.4, 0] }));
        t.add(LD.mesh(THREE, new THREE.BoxGeometry(4.9, 0.5, TOWER_D + 0.6), stoneDark, { pos: [0, 12.65, 0] }));
        // corner turrets
        for (let a = 0; a < 4; a++) {
          const sx = (a % 2 ? 1 : -1) * 2.1, sz = (a < 2 ? 1 : -1) * (PIER_Z + 0.6);
          t.add(LD.mesh(THREE, new THREE.CylinderGeometry(0.75, 0.8, 13.4, 8), stone, { pos: [sx, 6.8, sz] }));
          t.add(LD.mesh(THREE, new THREE.ConeGeometry(0.95, 2.2, 8), roof, { pos: [sx, 14.6, sz] }));
        }
        // main pitched roof + spire
        t.add(LD.mesh(THREE, new THREE.ConeGeometry(3.3, 4.2, 4), roof, { pos: [0, 14.9, 0], rot: [0, Math.PI / 4, 0] }));
        t.add(LD.mesh(THREE, new THREE.ConeGeometry(0.2, 1.6, 6), roof, { pos: [0, 17.7, 0] }));
        // lit windows on the upper block and on the pier faces
        const wg = new THREE.PlaneGeometry(0.7, 1.4);
        for (let s = -1; s <= 1; s += 2) {
          const zf = s * (TOWER_D / 2 + 0.03);
          for (let c = -1; c <= 1; c++) {
            t.add(LD.mesh(THREE, wg, winMat, {
              pos: [c * 1.2, 9.5, zf], rot: [0, s > 0 ? 0 : Math.PI, 0], cast: false, receive: false
            }));
            t.add(LD.mesh(THREE, wg, winMat, {
              pos: [c * 1.2, 11.3, zf], rot: [0, s > 0 ? 0 : Math.PI, 0], cast: false, receive: false
            }));
          }
          // a tall window on each pier's outer wall
          t.add(LD.mesh(THREE, new THREE.PlaneGeometry(0.8, 2.6), winMat, {
            pos: [0, 4.3, s * (PIER_Z + 0.93)], rot: [0, s > 0 ? 0 : Math.PI, 0], cast: false, receive: false
          }));
        }
        g.add(t);
        this.towers.push(t);
      }

      /* --- high level walkways between the towers --------------------- */
      for (let i = -1; i <= 1; i += 2) {
        g.add(LD.mesh(THREE, new THREE.BoxGeometry(towerX * 2, 0.9, 1.1), walkMat, { pos: [0, 10.9, i * 1.5] }));
      }
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(towerX * 2, 0.5, 3.9), steel, { pos: [0, 11.6, 0], cast: false }));
      // the bascule leaves, slightly raised between the towers
      for (let i = -1; i <= 1; i += 2) {
        g.add(LD.mesh(THREE, new THREE.BoxGeometry(towerX, 0.45, DECK_W), road, { pos: [i * towerX / 2, 2.52, 0] }));
      }

      /* --- suspension chains: straight segments approximating a catenary */
      const chainMat = steel;
      for (let side = -1; side <= 1; side += 2) {
        for (let s = -1; s <= 1; s += 2) {
          // from the tower top (y 12.4) down to the abutment (y 3.2)
          // Anchor at the OUTER face of the tower top, else the chain would
          // tunnel through the tower block on its way down.
          const x0 = s * (towerX + 2.2), x1 = s * (span - 2.0);
          const segs = 5;
          const TOP_Y = 12.4;
          let prevX = x0, prevY = TOP_Y;
          for (let k = 1; k <= segs; k++) {
            const u = k / segs;
            const x = M.lerp(x0, x1, u);
            // catenary-ish sag
            const y = M.lerp(TOP_Y, 3.2, u) - Math.sin(u * Math.PI) * 1.3;
            const dx = x - prevX, dy = y - prevY;
            const len = Math.sqrt(dx * dx + dy * dy);
            const mid = [(x + prevX) / 2, (y + prevY) / 2, side * (DECK_HALF + 0.25)];
            const rot = [0, 0, Math.atan2(dy, dx) - Math.PI / 2];
            g.add(LD.mesh(THREE, new THREE.CylinderGeometry(0.13, 0.13, len, 5), chainMat, {
              pos: mid, rot: rot, cast: false
            }));
            // vertical hanger down to the deck
            g.add(LD.mesh(THREE, new THREE.CylinderGeometry(0.05, 0.05, Math.max(0.2, y - 3.1), 4), chainMat, {
              pos: [x, (y + 3.1) / 2, side * (DECK_HALF + 0.25)], cast: false
            }));
            prevX = x; prevY = y;
          }
        }
      }

      /* --- deck lamps -------------------------------------------------- */
      const bulbMat = this.glow(LD.toon(THREE, 0xfff1cf, { emissive: 0xffc46b, emissiveIntensity: 0 }), 2.2);
      for (let k = -1; k <= 1; k += 2) {
        for (let s = -1; s <= 1; s += 2) {
          const x = k * (towerX + 4.4), z = s * (DECK_HALF + 0.1);
          g.add(LD.mesh(THREE, new THREE.CylinderGeometry(0.07, 0.1, 2.4, 5), LD.toon(THREE, 0x3b4048), { pos: [x, 4.2, z] }));
          g.add(LD.mesh(THREE, new THREE.SphereGeometry(0.26, 8, 6), bulbMat, { pos: [x, 5.5, z], cast: false }));
        }
      }

      /* --- a red double-decker crossing the bridge --------------------- */
      this.bus = this._makeBus(THREE, winMat);
      g.add(this.bus);
      this.busX = -span + 2;
      this.busDir = 1;
      this.busSpan = span - 1.5;

      /* --- two warm floodlights under the towers ---------------------- */
      for (let i = -1; i <= 1; i += 2) {
        const pl = new THREE.PointLight(0xffb86b, 0, 26, 2);
        pl.position.set(i * towerX, 9.5, 0);
        this.addLight(pl, 1.5);
      }
    }

    _makeBus(THREE, winMat) {
      const g = new THREE.Group();
      const red = LD.toon(THREE, 0xcf2b2b, { soft: true });
      const black = LD.toon(THREE, 0x25282e);
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(1.9, 2.4, 4.4), red, { pos: [0, 1.5, 0] }));
      g.add(LD.mesh(THREE, new THREE.BoxGeometry(1.95, 0.25, 4.45), black, { pos: [0, 2.72, 0], cast: false }));
      // windows: upper and lower decks, both sides
      const wg = new THREE.PlaneGeometry(3.4, 0.62);
      for (let s = -1; s <= 1; s += 2) {
        for (let r = 0; r < 2; r++) {
          g.add(LD.mesh(THREE, wg, winMat, {
            pos: [s * 0.97, 1.15 + r * 1.1, 0], rot: [0, s > 0 ? Math.PI / 2 : -Math.PI / 2, 0],
            cast: false, receive: false
          }));
        }
      }
      g.add(LD.mesh(THREE, new THREE.PlaneGeometry(1.5, 0.9), winMat, { pos: [0, 2.0, 2.23], cast: false, receive: false }));
      const wheel = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 10);
      for (let s = -1; s <= 1; s += 2) {
        for (let k = -1; k <= 1; k += 2) {
          g.add(LD.mesh(THREE, wheel, black, { pos: [s * 0.95, 0.4, k * 1.4], rot: [0, 0, Math.PI / 2], cast: false }));
        }
      }
      return g;
    }

    update(dt, time, cycle) {
      /* Bus ping-pongs across the bridge; its local forward axis is +Z, so a
         ±90° yaw turns it into motion along the deck's X axis.             */
      this.busX += dt * 4.2 * this.busDir;
      if (this.busX > this.busSpan) { this.busX = this.busSpan; this.busDir = -1; }
      else if (this.busX < -this.busSpan) { this.busX = -this.busSpan; this.busDir = 1; }
      this.bus.position.set(this.busX, 2.75, 1.1 * this.busDir);
      this.bus.rotation.y = this.busDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
  }

  LD.Landmark = Landmark;
  LD.BigBen = BigBen;
  LD.LondonEye = LondonEye;
  LD.TowerBridge = TowerBridge;
})(window);
