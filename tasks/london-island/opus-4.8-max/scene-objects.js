/* =============================================================================
 * scene-objects.js — The island and everything that stands on it.
 * -----------------------------------------------------------------------------
 * Classes (all registered on window.APP):
 *   FloatingIsland  — grassy disc + rocky underside, gentle bob animation
 *   BigBen          — central clock tower with ticking hands + night windows
 *   LondonEye       — rotating wheel with upright pods (blue night glow)
 *   TowerBridge     — twin towers, high walkways, suspension chains over river
 *   Scenery         — trees (seasonal foliage), hedges, lamps, red bus, boxes
 *   Clouds          — drifting low-poly cloud puffs (day/night tint)
 *   River           — animated cartoon water surface (the Thames)
 *
 * Shared cartoon look: every solid material is a MeshToonMaterial using one
 * 4-step gradient ramp -> consistent cel shading across the whole scene.
 * Night lighting convention: each class keeps `_emis` (emissive materials) and
 * `_plights` (PointLights) lists and exposes setNight(f in 0..1) to drive them.
 * ========================================================================== */
window.APP = window.APP || {};

/* --------------------------- material helpers ---------------------------- */
let _toonGrad = null;
function toonGrad() {
  if (!_toonGrad) _toonGrad = makeToonGradientTexture(4);
  return _toonGrad;
}
// Cartoon solid material sharing the global toon ramp.
function toon(color, opts) {
  opts = opts || {};
  return new THREE.MeshToonMaterial(Object.assign(
    { color: new THREE.Color(color), gradientMap: toonGrad() }, opts));
}
// Darker window material that glows warm at night (emissiveIntensity driven later).
function windowMat(baseHex, emissiveHex) {
  return new THREE.MeshToonMaterial({
    color: new THREE.Color(baseHex || 0x2a2f45),
    emissive: new THREE.Color(emissiveHex || 0xffcf7a),
    emissiveIntensity: 0,
    gradientMap: toonGrad(),
  });
}

/* Mixin helpers so every structure manages its night lights the same way. */
function NightLit(obj) {
  obj._emis = obj._emis || [];       // [{mat, max}]
  obj._plights = obj._plights || []; // [{light, max}]
  obj.setNight = function (f) {
    for (let i = 0; i < obj._emis.length; i++) obj._emis[i].mat.emissiveIntensity = f * obj._emis[i].max;
    for (let i = 0; i < obj._plights.length; i++) obj._plights[i].light.intensity = f * obj._plights[i].max;
  };
  return obj;
}

/* ============================== FloatingIsland ========================== */
class FloatingIsland {
  constructor() {
    this.group = new THREE.Group();
    this.baseY = 0;

    // Grassy top — faceted low-poly disc for the cartoon silhouette.
    this.grassMat = toon(0x76c043);
    const grass = new THREE.Mesh(new THREE.CylinderGeometry(13, 13.4, 1.6, 14, 1), this.grassMat);
    grass.position.y = -0.8;             // top surface sits at y = 0
    grass.receiveShadow = true;          // buildings/trees cast onto the lawn
    this.group.add(grass);

    // Dirt band
    const dirt = new THREE.Mesh(new THREE.CylinderGeometry(13.4, 9.5, 3.2, 14, 1), toon(0x9b6b3f));
    dirt.position.y = -2.4;
    dirt.receiveShadow = true;
    this.group.add(dirt);

    // Rocky underside spike (floating island look)
    const rock = new THREE.Mesh(new THREE.ConeGeometry(9.5, 13, 9, 1), toon(0x7d5a3c));
    rock.position.y = -10.3;
    this.group.add(rock);

    // A couple of small floating rocks for charm
    for (let i = 0; i < 4; i++) {
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(randRange(0.5, 1.1), 0), toon(0x8a6b45));
      const a = randRange(0, TWO_PI), rad = randRange(15, 19);
      r.position.set(Math.cos(a) * rad, randRange(-9, -4), Math.sin(a) * rad);
      r.rotation.set(randRange(0, 3), randRange(0, 3), randRange(0, 3));
      this.group.add(r);
    }
  }
  // Gentle vertical bob + micro-sway; `t` is elapsed seconds.
  update(t) {
    this.group.position.y = this.baseY + Math.sin(t * 0.6) * 0.55;
    this.group.rotation.z = Math.sin(t * 0.37) * 0.012;
    this.group.rotation.x = Math.cos(t * 0.31) * 0.010;
  }
}

/* ================================= BigBen ============================== */
class BigBen {
  constructor() {
    this.group = new THREE.Group();
    NightLit(this);
    this.hands = [];

    const stone = toon(0xd9c08a);
    const stoneDark = toon(0xb89a63);
    const roof = toon(0x3f6b55);

    // Plinth
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(6, 1.3, 6), stoneDark);
    plinth.position.y = 0.65; plinth.castShadow = true; plinth.receiveShadow = true;
    this.group.add(plinth);

    // Shaft (slightly tapered using two stacked boxes)
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(4.4, 12.5, 4.4), stone);
    shaft.position.y = 7.55; shaft.castShadow = true; shaft.receiveShadow = true;
    this.group.add(shaft);

    // Decorative mid band
    const band = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.5, 4.7), stoneDark);
    band.position.y = 8.6; this.group.add(band);

    // Belfry (clock housing) — a touch wider
    const belfry = new THREE.Mesh(new THREE.BoxGeometry(5, 3.2, 5), stone);
    belfry.position.y = 15.4; belfry.castShadow = true;
    this.group.add(belfry);

    // Clock faces on all four sides
    const faceDefs = [
      { p: [0, 15.4, 2.55], r: [0, 0, 0] },
      { p: [0, 15.4, -2.55], r: [0, Math.PI, 0] },
      { p: [2.55, 15.4, 0], r: [0, Math.PI / 2, 0] },
      { p: [-2.55, 15.4, 0], r: [0, -Math.PI / 2, 0] },
    ];
    for (const d of faceDefs) this._addClockFace(d.p, d.r);

    // Belfry roof + spire
    const beltRoof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.5, 5.2), roof);
    beltRoof.position.y = 17.2; this.group.add(beltRoof);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(3.4, 4.6, 4), roof);
    spire.position.y = 19.7; spire.rotation.y = Math.PI / 4; spire.castShadow = true;
    this.group.add(spire);
    // Golden finial that glows at night
    const finialMat = windowMat(0xb9962f, 0xffd24a);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 10), finialMat);
    finial.position.y = 22.2; this.group.add(finial);
    this._emis.push({ mat: finialMat, max: 1.4 });

    // Windows along the shaft (glow warmly at night)
    const winMat = windowMat(0x2b2e44, 0xffc878);
    this._emis.push({ mat: winMat, max: 1.0 });
    const winGeo = new THREE.BoxGeometry(0.7, 1.3, 0.06);
    const sides = [[0, 2.26, 0], [0, -2.26, Math.PI], [2.26, 0, Math.PI / 2], [-2.26, 0, -Math.PI / 2]];
    for (const s of sides) {
      for (let row = 0; row < 4; row++) {
        for (let cx = -1; cx <= 1; cx++) {
          const w = new THREE.Mesh(winGeo, winMat);
          const y = 3.5 + row * 2.3;
          if (s[0] !== 0) { w.position.set(s[0], y, cx * 1.1); w.rotation.y = s[2]; }
          else { w.position.set(cx * 1.1, y, s[1]); w.rotation.y = s[2]; }
          this.group.add(w);
        }
      }
    }

    // Warm point light at the belfry turns the tower into a night beacon.
    const pl = new THREE.PointLight(0xffd9a0, 0, 26, 2);
    pl.position.set(0, 15.4, 0);
    this.group.add(pl);
    this._plights.push({ light: pl, max: 1.5 });

    this.group.position.set(0, 0, -3);
  }

  _addClockFace(pos, rot) {
    const g = new THREE.Group();
    g.position.set(pos[0], pos[1], pos[2]);
    g.rotation.set(rot[0], rot[1], rot[2]);

    const faceMat = windowMat(0xf3ead0, 0xfff2c0); // glows softly at night
    faceMat.emissiveIntensity = 0;
    this._emis.push({ mat: faceMat, max: 0.8 });
    const face = new THREE.Mesh(new THREE.CircleGeometry(1.25, 24), faceMat);
    face.position.z = 0.04; g.add(face);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.14, 8, 24), toon(0x8a6b2f));
    g.add(ring);

    // Hands pivot at their base (geometry pushed up so origin = pivot).
    const hourGeo = new THREE.BoxGeometry(0.12, 0.72, 0.05); hourGeo.translate(0, 0.36, 0);
    const minGeo = new THREE.BoxGeometry(0.09, 1.02, 0.05); minGeo.translate(0, 0.51, 0);
    const handMat = toon(0x222222);
    const hour = new THREE.Mesh(hourGeo, handMat); hour.position.z = 0.08;
    const minute = new THREE.Mesh(minGeo, handMat); minute.position.z = 0.09;
    g.add(hour); g.add(minute);

    this.group.add(g);
    this.hands.push({ hour, minute });
  }

  // `dayPhase` (0..1) drives the clock so the hands sweep with the day/night cycle.
  update(dt, dayPhase) {
    for (const h of this.hands) {
      h.minute.rotation.z = -dayPhase * TWO_PI * 12; // 12 sweeps per day => lively
      h.hour.rotation.z = -dayPhase * TWO_PI;         // one sweep per day
    }
  }
}

/* =============================== LondonEye ============================= */
class LondonEye {
  constructor() {
    this.group = new THREE.Group();
    NightLit(this);
    this.spin = 0;
    this.R = 5;
    const cy = this.R + 0.6; // hub height so the wheel nearly touches ground

    const steel = toon(0xdfe6ee);
    const steelDark = toon(0x9fb0c0);

    // A-frame legs
    const legGeo = new THREE.CylinderGeometry(0.16, 0.22, 1, 8);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(legGeo, steelDark);
        const bx = sx * 1.6, bz = sz * 1.2;
        leg.position.set(bx / 2, cy / 2, bz / 2);
        leg.scale.y = Math.hypot(bx, cy, bz);
        leg.lookAt(new THREE.Vector3(0, cy, 0)); // point leg at hub
        leg.rotateX(Math.PI / 2);
        leg.castShadow = true;
        this.group.add(leg);
      }
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.2, 12), steelDark);
    hub.rotation.x = Math.PI / 2; hub.position.y = cy; this.group.add(hub);

    // Rotating sub-group: rim + spokes
    this.wheel = new THREE.Group();
    this.wheel.position.y = cy;
    this.group.add(this.wheel);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(this.R, 0.16, 8, 56), steel);
    this.wheel.add(rim);
    const rimInner = new THREE.Mesh(new THREE.TorusGeometry(this.R - 0.5, 0.07, 6, 56), steelDark);
    this.wheel.add(rimInner);

    const spokeGeo = new THREE.CylinderGeometry(0.03, 0.03, this.R, 5);
    spokeGeo.translate(0, this.R / 2, 0); // pivot at hub end
    const N = 18;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TWO_PI;
      const sp = new THREE.Mesh(spokeGeo, steelDark);
      sp.rotation.z = a;
      this.wheel.add(sp);
    }

    // Capsule pods — kept upright, positioned every frame around the rim.
    this.pods = [];
    const podBaseMat = toon(0xeef3f8);
    this.podGlow = windowMat(0x214b7a, 0x55b6ff); // blue night glow
    this._emis.push({ mat: this.podGlow, max: 1.3 });
    // CapsuleGeometry only exists from r140+, so build a pod from a cylinder
    // (works on the r134 baseline). A domed look is faked with a short cylinder.
    const podGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.9, 12);
    for (let i = 0; i < N; i++) {
      const pod = new THREE.Group();
      const shell = new THREE.Mesh(podGeo, this.podGlow);
      shell.scale.set(1, 1, 0.7);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 6, 12), podBaseMat);
      ring.rotation.x = Math.PI / 2;
      pod.add(shell); pod.add(ring);
      pod.userData.angle = (i / N) * TWO_PI;
      this.group.add(pod); // child of group (not wheel) so it won't inherit spin
      this.pods.push(pod);
    }

    // Blue beacon light at the hub
    const pl = new THREE.PointLight(0x5bb8ff, 0, 24, 2);
    pl.position.y = cy; this.group.add(pl);
    this._plights.push({ light: pl, max: 1.4 });

    this.cy = cy;
    this.group.position.set(7.5, 0, 1.2);
    this.group.rotation.y = -0.35; // angle the wheel toward the default camera
  }

  update(dt) {
    this.spin += dt * 0.22;                 // slow, stately rotation
    this.wheel.rotation.z = this.spin;
    // Pods ride the rim but stay upright (counter-rotate by repositioning).
    for (const pod of this.pods) {
      const a = pod.userData.angle + this.spin;
      pod.position.set(Math.cos(a) * this.R, this.cy + Math.sin(a) * this.R, 0);
    }
  }
}

/* ============================== TowerBridge ============================ */
class TowerBridge {
  constructor() {
    this.group = new THREE.Group();
    NightLit(this);

    const stone = toon(0xcdd6e0);
    const stoneDark = toon(0x9aa6b4);
    const blue = toon(0x3f74c8);      // iconic Tower Bridge blue
    const blueDark = toon(0x2d5aa0);
    const road = toon(0x565c66);

    // Modelled with the span along local X; the group is rotated so the span
    // crosses the river (world Z) and placed on the island's left side.
    const towerY = 1.2;

    // Road deck across the river
    const deck = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.4, 2.6), road);
    deck.position.y = towerY; deck.receiveShadow = true; deck.castShadow = true;
    this.group.add(deck);
    // low bank pillars
    for (const x of [-6.2, 6.2]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.4, 2.8), stoneDark);
      p.position.set(x, towerY - 0.9, 0); this.group.add(p);
    }

    const winMat = windowMat(0x24324a, 0xffcf85);
    this._emis.push({ mat: winMat, max: 1.0 });

    // Two towers
    this.towerTopY = 0;
    for (const tx of [-3, 3]) {
      const t = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2, 5.4, 2.2), stone);
      body.position.y = towerY + 2.9; body.castShadow = true;
      t.add(body);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.4, 2.4), stoneDark);
      cap.position.y = towerY + 5.7; t.add(cap);
      // four corner turrets with little blue cones
      for (const cxx of [-1, 1]) for (const czz of [-1, 1]) {
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.1, 8), stone);
        tr.position.set(cxx * 0.95, towerY + 6.1, czz * 1.05); t.add(tr);
        const trc = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.9, 8), blue);
        trc.position.set(cxx * 0.95, towerY + 7.1, czz * 1.05); t.add(trc);
      }
      // central spire
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.2, 4), blue);
      spire.position.y = towerY + 7.1; spire.rotation.y = Math.PI / 4; t.add(spire);
      // windows
      const wg = new THREE.BoxGeometry(0.5, 0.9, 0.06);
      for (let r = 0; r < 3; r++) {
        const w = new THREE.Mesh(wg, winMat);
        w.position.set(0, towerY + 1.8 + r * 1.4, 1.12); t.add(w);
        const w2 = new THREE.Mesh(wg, winMat);
        w2.position.set(0, towerY + 1.8 + r * 1.4, -1.12); w2.rotation.y = Math.PI; t.add(w2);
      }
      t.position.x = tx;
      this.group.add(t);
      this.towerTopY = towerY + 5.9;
    }

    // Two famous high-level walkways between the towers
    const walkMat = blue;
    this.walkGlow = windowMat(0x244a86, 0x8fd0ff);
    this._emis.push({ mat: this.walkGlow, max: 0.8 });
    for (const dz of [-0.75, 0.75]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(6, 0.5, 0.5), walkMat);
      w.position.set(0, this.towerTopY, dz);
      this.group.add(w);
    }
    // glowing window strip between the walkways
    const strip = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.7, 1.2), this.walkGlow);
    strip.position.set(0, this.towerTopY - 0.1, 0);
    this.group.add(strip);

    // Suspension chains: tower tops down to the bank pillars
    const chain = blueDark;
    const chainGeo = new THREE.BoxGeometry(0.12, 0.12, 1);
    const addChain = (x1, y1, x2, y2) => {
      for (const z of [-1.1, 1.1]) {
        const c = new THREE.Mesh(chainGeo, chain);
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        c.position.set(mx, my, z);
        const len = Math.hypot(x2 - x1, y2 - y1);
        c.scale.z = len;
        c.lookAt(new THREE.Vector3(x2, y2, z));
        this.group.add(c);
      }
    };
    addChain(-3, this.towerTopY - 0.2, -6.2, towerY + 0.3);
    addChain(3, this.towerTopY - 0.2, 6.2, towerY + 0.3);
    addChain(-3, this.towerTopY - 0.2, 3, this.towerTopY - 0.2); // top tie

    // Warm beacon lights on each tower
    for (const tx of [-3, 3]) {
      const pl = new THREE.PointLight(0xffd9a0, 0, 18, 2);
      pl.position.set(tx, this.towerTopY, 0);
      this.group.add(pl);
      this._plights.push({ light: pl, max: 0.9 });
    }

    this.group.position.set(-8.5, 0, 4.2);
    this.group.rotation.y = Math.PI / 2; // span crosses the river (world Z)
  }
  update() { /* static structure */ }
}

/* ================================ Scenery ============================== */
/* Trees (seasonal foliage), hedges, street lamps, a red bus and phone boxes. */
class Scenery {
  constructor() {
    this.group = new THREE.Group();
    NightLit(this);

    // One shared foliage material so a season change recolours every tree at once.
    this.foliageMat = toon(0x4f9e2f);
    this.foliageMat.flatShading = true;
    const trunkMat = toon(0x6e4a2b);

    // Trees scattered around, avoiding the river band (z ~ 2..6) and buildings.
    // Kept within radius ~11.5 and clear of the river band (z in 2.5..5.9).
    const spots = [
      [6, -7], [-5, -8], [9.5, -4], [-9.5, -3.5], [3.5, 8],
      [-3.5, 8.5], [8.5, 7.5], [-9, 6], [7, -9], [-7.5, -8.5],
      [0, 10], [-10, -5.5], [10.5, -1],
    ];
    for (const [x, z] of spots) this._tree(x, z, trunkMat);

    // A few rounded hedges
    for (let i = 0; i < 6; i++) {
      const a = randRange(0, TWO_PI), r = randRange(5, 11.5);
      const h = new THREE.Mesh(new THREE.SphereGeometry(randRange(0.6, 1.0), 8, 6), this.foliageMat);
      h.scale.y = 0.6; h.position.set(Math.cos(a) * r, 0.4, Math.sin(a) * r);
      if (Math.abs(h.position.z - 4) < 2.4) continue; // keep off the river
      h.castShadow = true; this.group.add(h);
    }

    // Street lamps (emissive bulbs only — no extra PointLights, for performance)
    const lampMat = toon(0x2d2d33);
    const bulbMat = windowMat(0x3a3320, 0xffdf8c);
    this._emis.push({ mat: bulbMat, max: 1.6 });
    for (const [x, z] of [[2.6, 6.5], [-2.6, 6.5], [4.5, -2], [-4.5, -2]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), lampMat);
      pole.position.set(x, 1.2, z); this.group.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), bulbMat);
      bulb.position.set(x, 2.5, z); this.group.add(bulb);
    }

    // Iconic red double-decker bus (kept on land, clear of the river band)
    this._bus(4.5, -6.5);
    // Red phone boxes
    this._phoneBox(-2.0, -3.2);
    this._phoneBox(6.8, -3.4);

    this.group.position.set(0, 0, 0);
  }

  _tree(x, z, trunkMat) {
    const g = new THREE.Group();
    const s = randRange(0.85, 1.25);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 1.7, 6), trunkMat);
    trunk.position.y = 0.85; trunk.castShadow = true; g.add(trunk);
    // 3 stacked cones of shared foliage material
    const heights = [[1.7, 1.9, 1.4], [2.7, 1.5, 1.1], [3.5, 1.1, 0.85]];
    for (const [y, rad, hh] of heights) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(rad, hh * 1.6, 7), this.foliageMat);
      c.position.y = y; c.castShadow = true; g.add(c);
    }
    g.position.set(x, 0, z); g.scale.setScalar(s);
    g.rotation.y = randRange(0, TWO_PI);
    this.group.add(g);
  }

  _bus(x, z) {
    const g = new THREE.Group();
    const red = toon(0xcf2b2b);
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.9, 3.2), red);
    body.position.y = 1.35; body.castShadow = true; g.add(body);
    const winMat = windowMat(0x9fd4e6, 0xbfe9ff);
    this._emis.push({ mat: winMat, max: 0.5 });
    for (const yy of [1.0, 1.75]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.4, 2.6), winMat);
      w.position.y = yy; g.add(w);
    }
    for (const sx of [-0.55, 0.55]) for (const sz of [-1.1, 1.1]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.2, 10), toon(0x1c1c1c));
      wheel.rotation.z = Math.PI / 2; wheel.position.set(sx, 0.33, sz); g.add(wheel);
    }
    g.position.set(x, 0, z); g.rotation.y = 0.5;
    this.group.add(g);
  }

  _phoneBox(x, z) {
    const g = new THREE.Group();
    const red = toon(0xc62828);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.7, 0.7), red);
    box.position.y = 0.85; box.castShadow = true; g.add(box);
    const glass = windowMat(0x224a44, 0xbfe9ff);
    this._emis.push({ mat: glass, max: 0.5 });
    const gl = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.2, 0.56), glass);
    gl.position.y = 0.95; g.add(gl);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.22, 0.78), red);
    top.position.y = 1.78; g.add(top);
    g.position.set(x, 0, z); g.rotation.y = randRange(-0.6, 0.6);
    this.group.add(g);
  }

  // Lerp all foliage to a seasonal colour (shared material => one update).
  setFoliageColor(color) { this.foliageMat.color.copy(color); }
}

/* ================================= Clouds ============================== */
class Clouds {
  constructor(count) {
    this.group = new THREE.Group();
    this.clouds = [];
    this.mat = toon(0xffffff, { transparent: true, opacity: 0.95 });
    this.mat.fog = false; // keep clouds bright regardless of scene fog
    count = count || 10;
    for (let i = 0; i < count; i++) {
      const c = new THREE.Group();
      const puffs = randInt(4, 6);
      for (let j = 0; j < puffs; j++) {
        const s = randRange(2.2, 4.2);
        const puff = new THREE.Mesh(new THREE.SphereGeometry(s, 8, 6), this.mat);
        puff.position.set(randRange(-s, s) + j * 2.2 - puffs, randRange(-0.5, 0.5), randRange(-1.2, 1.2));
        puff.scale.y = 0.6;
        c.add(puff);
      }
      const ang = randRange(0, TWO_PI);
      const rad = randRange(44, 82);
      c.position.set(Math.cos(ang) * rad, randRange(-8, 26), Math.sin(ang) * rad);
      c.userData.speed = randRange(0.4, 1.1) * (Math.random() < 0.5 ? -1 : 1);
      c.userData.bob = randRange(0, TWO_PI);
      this.clouds.push(c);
      this.group.add(c);
    }
  }
  update(dt, t) {
    for (const c of this.clouds) {
      c.position.x += c.userData.speed * dt;
      c.position.y += Math.sin(t * 0.3 + c.userData.bob) * 0.02;
      if (c.position.x > 95) c.position.x = -95;
      else if (c.position.x < -95) c.position.x = 95;
    }
  }
  // Tint clouds with the sky (orange dusk, grey night).
  setTint(color) { this.mat.color.copy(color); }
}

/* ================================= River =============================== */
/* Cartoon Thames: a low-segment plane with layered sine ripples recomputed on
 * the CPU each frame (a few hundred verts — cheap) for a gentle toon wave. */
class River {
  constructor() {
    this.group = new THREE.Group();
    this.mat = toon(0x2f8fd0, { transparent: true, opacity: 0.92 });
    this.segX = 44; this.segZ = 8;
    const geo = new THREE.PlaneGeometry(22, 3.4, this.segX, this.segZ);
    geo.rotateX(-Math.PI / 2);                 // lay flat
    this.geo = geo;
    this.base = geo.attributes.position.array.slice(); // rest positions
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.set(0, 0.08, 4.2);
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);
    this._baseColor = new THREE.Color(0x2f8fd0);
  }
  update(t) {
    const pos = this.geo.attributes.position.array;
    const b = this.base;
    // layered sines on the y-channel for rolling cartoon waves
    for (let i = 0; i < pos.length; i += 3) {
      const x = b[i], z = b[i + 2];
      pos[i + 1] = Math.sin(x * 0.8 + t * 1.6) * 0.12
                 + Math.cos(z * 1.6 + t * 1.1) * 0.08
                 + Math.sin((x + z) * 0.5 + t * 0.7) * 0.06;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals(); // keep toon shading reacting to the waves
  }
  setTint(color) { this.mat.color.copy(this._baseColor).lerp(color, 0.5); }
}

/* ------------------------------ registry --------------------------------- */
Object.assign(window.APP, {
  FloatingIsland, BigBen, LondonEye, TowerBridge, Scenery, Clouds, River,
  toon, windowMat,
});
