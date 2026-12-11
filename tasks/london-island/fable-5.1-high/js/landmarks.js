/* global THREE, Utils, LAYOUT */
'use strict';

/**
 * Landmark base — every landmark exposes:
 *   group            : THREE.Group added to the island
 *   update(dt, time, state)  : per-frame animation (optional)
 *   setNightLights(f)        : 0..1 lamp factor from DayNightCycle
 */
class Landmark {
  constructor(parent, x, z) {
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z);
    parent.add(this.group);
  }
  update() {}
  setNightLights() {}
  box(w, h, d, mat, x, y, z, cast = true) {
    const m = Utils.mesh(new THREE.BoxGeometry(w, h, d), mat, cast, true);
    m.position.set(x, y, z);
    this.group.add(m);
    return m;
  }
}

/* ------------------------------------------------------------------ Big Ben */
class BigBen extends Landmark {
  constructor(parent, x, z) {
    super(parent, x, z);
    const stone = Utils.toon(0xdcc08a);
    const stoneDark = Utils.toon(0xb8975c);
    const roof = Utils.toon(0x3f4f63);
    const gold = Utils.toon(0xf2c14e, { emissive: 0xf2c14e, emissiveIntensity: 0 });
    this.gold = gold;

    // Shaft with corner pilasters
    this.box(3.2, 17, 3.2, stone, 0, 8.5, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(0.42, 17.4, 0.42, stoneDark, sx * 1.5, 8.7, sz * 1.5);

    // Windows (shared emissive material) — three rows on every face
    const win = Utils.shared.window;
    for (let k = 0; k < 4; k++) {
      const g = new THREE.Group();
      g.rotation.y = k * Math.PI / 2;
      for (let row = 0; row < 4; row++) for (const sx of [-0.55, 0.55]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.9, 0.1), win);
        w.position.set(sx, 3.2 + row * 3.6, 1.62);
        g.add(w);
      }
      this.group.add(g);
    }

    // Clock stage
    this.box(4.3, 4.3, 4.3, stone, 0, 19.3, 0);
    this.box(4.6, 0.5, 4.6, stoneDark, 0, 17.0, 0);
    this.box(4.6, 0.4, 4.6, stoneDark, 0, 21.55, 0);

    this.faceMat = Utils.toon(0xfdf6e1, { emissive: 0xffe9b0, emissiveIntensity: 0 });
    const dialRing = Utils.toon(0x2b3442);
    const handMat = Utils.toon(0x1d2430);
    this.hourHands = [];
    this.minuteHands = [];
    for (let k = 0; k < 4; k++) {
      const f = new THREE.Group();
      f.rotation.y = k * Math.PI / 2;
      const ring = new THREE.Mesh(new THREE.CircleGeometry(1.75, 32), dialRing);
      ring.position.z = 2.16;
      const dial = new THREE.Mesh(new THREE.CircleGeometry(1.45, 32), this.faceMat);
      dial.position.z = 2.19;
      f.add(ring, dial);
      // hour tick marks
      for (let t = 0; t < 12; t++) {
        const tick = new THREE.Mesh(new THREE.BoxGeometry(0.08, t % 3 === 0 ? 0.3 : 0.16, 0.02), handMat);
        const a = t / 12 * Utils.TAU;
        tick.position.set(Math.sin(a) * 1.28, Math.cos(a) * 1.28, 2.21);
        tick.rotation.z = -a;
        f.add(tick);
      }
      const hourGeo = new THREE.BoxGeometry(0.14, 0.95, 0.04); hourGeo.translate(0, 0.4, 0);
      const minGeo = new THREE.BoxGeometry(0.1, 1.3, 0.04); minGeo.translate(0, 0.55, 0);
      const hh = new THREE.Mesh(hourGeo, handMat); hh.position.z = 2.23;
      const mh = new THREE.Mesh(minGeo, handMat); mh.position.z = 2.25;
      f.add(hh, mh);
      this.hourHands.push(hh); this.minuteHands.push(mh);
      f.position.y = 19.3;
      this.group.add(f);
    }

    // Belfry & spire
    this.box(3.4, 1.8, 3.4, stone, 0, 22.6, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(0.3, 2.2, 0.3, stoneDark, sx * 1.45, 22.7, sz * 1.45);
    const spire = Utils.mesh(new THREE.ConeGeometry(2.7, 4.6, 4), roof);
    spire.position.y = 25.8; spire.rotation.y = Math.PI / 4;
    const spire2 = Utils.mesh(new THREE.ConeGeometry(0.7, 3.0, 4), roof);
    spire2.position.y = 29.3; spire2.rotation.y = Math.PI / 4;
    const finial = Utils.mesh(new THREE.SphereGeometry(0.28, 10, 8), gold, false, false);
    finial.position.y = 31.0;
    this.group.add(spire, spire2, finial);

    // Warm point light that switches on at dusk
    this.light = new THREE.PointLight(0xffc77a, 0, 26, 2);
    this.light.position.set(0, 19.3, 3.5);
    this.group.add(this.light);
  }

  /** Clock hands follow the simulated hour (dawn = 06:00). */
  update(dt, time, state) {
    const h = state.hour;
    const hourA = (h % 12) / 12 * Utils.TAU;
    const minA = (h % 1) * Utils.TAU;
    for (let i = 0; i < 4; i++) {
      this.hourHands[i].rotation.z = -hourA;
      this.minuteHands[i].rotation.z = -minA;
    }
  }

  setNightLights(f) {
    this.faceMat.emissiveIntensity = f * 0.9;
    this.gold.emissiveIntensity = f * 0.6;
    this.light.intensity = f * 1.6;
  }
}

/* ------------------------------------------------- Houses of Parliament block */
class Parliament extends Landmark {
  constructor(parent, x, z) {
    super(parent, x, z);
    const stone = Utils.toon(0xdcc08a);
    const stoneDark = Utils.toon(0xb8975c);
    const roof = Utils.toon(0x3f4f63);
    this.box(7.4, 3.6, 3.4, stone, 0, 1.8, 0);
    this.box(7.6, 0.4, 3.6, stoneDark, 0, 3.8, 0);
    this.box(7.0, 0.9, 2.6, roof, 0, 4.4, 0);
    // pinnacles along the roof line
    for (let i = 0; i < 6; i++) for (const sz of [-1, 1]) {
      const p = Utils.mesh(new THREE.ConeGeometry(0.18, 1.0, 4), stoneDark, false, false);
      p.position.set(-3.1 + i * 1.24, 4.4, sz * 1.65);
      this.group.add(p);
    }
    // Victoria Tower
    this.box(2.6, 10, 2.6, stone, -3.1, 5, 0);
    this.box(2.9, 0.4, 2.9, stoneDark, -3.1, 10.1, 0);
    const vroof = Utils.mesh(new THREE.ConeGeometry(2.0, 2.4, 4), roof);
    vroof.position.set(-3.1, 11.4, 0); vroof.rotation.y = Math.PI / 4;
    this.group.add(vroof);
    // windows on the long façade
    for (let i = 0; i < 5; i++) for (let row = 0; row < 2; row++) for (const sz of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.0, 0.1), Utils.shared.window);
      w.position.set(-0.6 + i * 0.95 - 0.4, 1.1 + row * 1.5, sz * 1.72);
      this.group.add(w);
    }
    for (let row = 0; row < 4; row++) for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.45), Utils.shared.window);
      w.position.set(-3.1 + sx * 1.32, 2 + row * 2.1, 0.4);
      this.group.add(w);
    }
  }
}

/* --------------------------------------------------------------- London Eye */
class LondonEye extends Landmark {
  constructor(parent, x, z) {
    super(parent, x, z);
    this.R = 7;
    this.hubY = 8.4;
    this.angle = 0;

    const steel = Utils.toon(0xf4f6f8);
    this.rimMat = Utils.toon(0xf4f6f8, { emissive: 0x3a5cff, emissiveIntensity: 0 });
    this.capMat = Utils.toon(0xdfe9f3, { emissive: 0x9fc6ff, emissiveIntensity: 0 });

    this.wheel = new THREE.Group();
    this.wheel.position.y = this.hubY;
    this.group.add(this.wheel);

    const rim = Utils.mesh(new THREE.TorusGeometry(this.R, 0.17, 8, 72), this.rimMat);
    const innerRim = Utils.mesh(new THREE.TorusGeometry(this.R - 0.9, 0.08, 6, 64), steel, false, false);
    this.wheel.add(rim, innerRim);
    const spokeGeo = new THREE.CylinderGeometry(0.035, 0.035, this.R - 0.9, 5);
    for (let i = 0; i < 32; i++) {
      const a = i / 32 * Utils.TAU;
      const sp = new THREE.Mesh(spokeGeo, steel);
      sp.position.set(Math.cos(a) * (this.R - 0.9) / 2, Math.sin(a) * (this.R - 0.9) / 2, 0);
      sp.rotation.z = a - Math.PI / 2;
      this.wheel.add(sp);
    }
    this.wheel.add(Utils.mesh(new THREE.SphereGeometry(0.55, 14, 10), steel, false, false));

    // Capsules sit on the rim but always stay level → positioned manually each frame
    this.capsules = [];
    const capGeo = new THREE.SphereGeometry(0.5, 12, 10);
    for (let i = 0; i < 16; i++) {
      const c = Utils.mesh(capGeo, this.capMat, true, false);
      c.scale.set(1.35, 0.95, 0.95);
      this.group.add(c);
      this.capsules.push(c);
    }

    // A-frame legs + back brace
    const hub = new THREE.Vector3(0, this.hubY, 0.35);
    for (const sx of [-1, 1]) {
      const leg = Utils.cylinderBetween(new THREE.Vector3(sx * 2.6, 0, 3.4), hub, 0.24, steel);
      leg.castShadow = true;
      this.group.add(leg);
    }
    this.group.add(Utils.cylinderBetween(new THREE.Vector3(0, 0.2, 5.4), hub, 0.14, steel));
    const base = Utils.mesh(new THREE.BoxGeometry(7.2, 0.5, 3.0), Utils.shared.stone);
    base.position.set(0, 0.25, 3.6);
    this.group.add(base);
    // ticket pavilion
    this.box(2.2, 1.2, 1.4, Utils.toon(0x8fb9d8), 2.2, 0.6, 5.6);

    this.light = new THREE.PointLight(0x6c7cff, 0, 28, 2);
    this.light.position.set(0, this.hubY, -1.5);
    this.group.add(this.light);
  }

  update(dt) {
    this.angle += 0.12 * dt;
    this.wheel.rotation.z = this.angle;
    const r = this.R + 0.35;
    for (let i = 0; i < this.capsules.length; i++) {
      const a = this.angle + i / this.capsules.length * Utils.TAU;
      this.capsules[i].position.set(Math.cos(a) * r, this.hubY + Math.sin(a) * r, 0);
    }
  }

  setNightLights(f) {
    this.rimMat.emissiveIntensity = f * 1.3;
    this.capMat.emissiveIntensity = f * 0.9;
    this.light.intensity = f * 1.4;
  }
}

/* -------------------------------------------------------------- Tower Bridge */
class TowerBridge extends Landmark {
  constructor(parent, x, zCenter, span) {
    super(parent, x, zCenter);
    this.span = span;
    const half = span / 2;
    const stone = Utils.shared.stone;
    const stoneDark = Utils.toon(0xcdbf9f);
    this.steel = Utils.toon(0x4f86b5, { emissive: 0x3a6fd8, emissiveIntensity: 0 });
    const roof = Utils.toon(0x587f9e);
    const road = Utils.toon(0x5f646e);

    const tower = zt => {
      this.box(2.8, 1.0, 2.8, stoneDark, 0, 0.5, zt);
      this.box(2.2, 7.4, 2.2, stone, 0, 4.7, zt);
      this.box(2.6, 0.5, 2.6, stoneDark, 0, 8.6, zt);
      const r = Utils.mesh(new THREE.ConeGeometry(1.6, 2.0, 4), roof);
      r.position.set(0, 9.85, zt); r.rotation.y = Math.PI / 4;
      this.group.add(r);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const t = Utils.mesh(new THREE.CylinderGeometry(0.28, 0.28, 9.0, 8), stone);
        t.position.set(sx * 1.08, 4.9, zt + sz * 1.08);
        const c = Utils.mesh(new THREE.ConeGeometry(0.36, 0.9, 8), roof, false, false);
        c.position.set(sx * 1.08, 9.85, zt + sz * 1.08);
        this.group.add(t, c);
      }
      for (let row = 0; row < 3; row++) {
        for (const sx of [-1, 1]) {
          const w = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.7, 0.4), Utils.shared.window);
          w.position.set(sx * 1.12, 3 + row * 2.2, zt);
          this.group.add(w);
        }
        for (const sz of [-1, 1]) {
          const w = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.7, 0.1), Utils.shared.window);
          w.position.set(0, 3 + row * 2.2, zt + sz * 1.12);
          this.group.add(w);
        }
      }
    };
    tower(-half);
    tower(half);

    // Central bascule deck + railings
    this.box(2.6, 0.3, span, road, 0, 1.1, 0);
    for (const sx of [-1, 1]) this.box(0.08, 0.4, span, this.steel, sx * 1.25, 1.45, 0, false);
    // Upper walkways
    for (const sx of [-1, 1]) this.box(0.7, 0.8, span - 1.6, this.steel, sx * 0.95, 7.0, 0);
    for (let i = -1; i <= 1; i++) this.box(2.6, 0.12, 0.12, this.steel, 0, 6.6, i * (span - 2) / 2, false);

    // Side spans (sloping down to the anchors), chains and hangers
    for (const s of [-1, 1]) {
      const anchorZ = s * (half + 4.0);
      const deck = Utils.mesh(new THREE.BoxGeometry(2.6, 0.25, 4.1), road);
      deck.position.set(0, 0.7, s * (half + 2.0));
      deck.rotation.x = s * Math.atan(0.8 / 4);
      this.group.add(deck);
      this.box(3.0, 1.0, 1.2, stoneDark, 0, 0.5, anchorZ);
      for (const sx of [-1, 1]) {
        const p = Utils.mesh(new THREE.ConeGeometry(0.22, 0.8, 4), stoneDark, false, false);
        p.position.set(sx * 1.2, 1.4, anchorZ);
        this.group.add(p);
        const top = new THREE.Vector3(sx * 0.9, 8.55, s * half);
        const end = new THREE.Vector3(sx * 0.9, 1.3, anchorZ);
        this.group.add(Utils.cylinderBetween(top, end, 0.09, this.steel));
        for (let k = 1; k <= 3; k++) {
          const t = k / 4;
          const onChain = new THREE.Vector3().lerpVectors(top, end, t);
          const onDeck = new THREE.Vector3(sx * 1.2, Utils.lerp(1.1, 0.3, t) + 0.05, onChain.z);
          this.group.add(Utils.cylinderBetween(onChain, onDeck, 0.035, this.steel, 5));
        }
      }
      // approach road on the grass
      this.box(2.6, 0.1, 3.4, road, 0, 0.06, s * (half + 5.7), false);
    }

    this.light = new THREE.PointLight(0xffc890, 0, 22, 2);
    this.light.position.set(0, 3.5, 0);
    this.group.add(this.light);
  }

  /** Height of the road surface at a bridge-local z (used by the taxi). */
  roadHeight(zLocal) {
    const half = this.span / 2, az = Math.abs(zLocal);
    if (az <= half) return 1.1;
    if (az <= half + 4) return Utils.lerp(1.1, 0.3, (az - half) / 4);
    return 0.1;
  }

  setNightLights(f) {
    this.steel.emissiveIntensity = f * 0.6;
    this.light.intensity = f * 1.2;
  }
}

/* --------------------------------------------------------- St Paul's Cathedral */
class StPauls extends Landmark {
  constructor(parent, x, z) {
    super(parent, x, z);
    this.group.rotation.y = -0.4;
    const stone = Utils.toon(0xe3ded2);
    const stoneDark = Utils.toon(0xc9c2b3);
    const lead = Utils.toon(0x5d7d78);
    this.box(6.6, 3.6, 6.6, stone, 0, 1.8, 0);
    this.box(7.0, 0.4, 7.0, stoneDark, 0, 3.8, 0);
    const drum = Utils.mesh(new THREE.CylinderGeometry(2.6, 2.6, 2.2, 24), stone);
    drum.position.y = 5.1;
    const colonnade = Utils.mesh(new THREE.CylinderGeometry(2.85, 2.85, 0.35, 24), stoneDark, false, false);
    colonnade.position.y = 6.35;
    const dome = Utils.mesh(new THREE.SphereGeometry(2.75, 24, 14, 0, Utils.TAU, 0, Math.PI / 2), lead);
    dome.position.y = 6.5;
    const lantern = Utils.mesh(new THREE.CylinderGeometry(0.45, 0.55, 1.5, 10), stone);
    lantern.position.y = 9.8;
    const ball = Utils.mesh(new THREE.SphereGeometry(0.3, 10, 8), Utils.toon(0xf2c14e), false, false);
    ball.position.y = 10.9;
    this.group.add(drum, colonnade, dome, lantern, ball);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Utils.TAU;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.2, 6), stoneDark);
      col.position.set(Math.cos(a) * 2.7, 5.1, Math.sin(a) * 2.7);
      this.group.add(col);
    }
    // front towers
    for (const sx of [-1, 1]) {
      this.box(1.3, 6.0, 1.3, stone, sx * 2.4, 3.0, 3.3);
      const cap = Utils.mesh(new THREE.ConeGeometry(0.9, 1.4, 8), lead);
      cap.position.set(sx * 2.4, 6.7, 3.3);
      this.group.add(cap);
    }
    for (let i = 0; i < 4; i++) for (const sz of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 0.1), Utils.shared.window);
      w.position.set(-2.1 + i * 1.4, 1.9, sz * 3.32);
      this.group.add(w);
    }
  }
}

/* ------------------------------------------------------------------- Houses */
class House extends Landmark {
  constructor(parent, x, z, rng) {
    super(parent, x, z);
    const palette = [0xf2a19a, 0xf7d58a, 0x9fd3c7, 0xc9b6e8, 0xf4b57a, 0xa9d1f0, 0xe4e0cf];
    const wall = Utils.toon(palette[Math.floor(rng() * palette.length)]);
    const roofMat = Utils.toon([0x8c4a3c, 0x5d6b7a, 0x7a5a48][Math.floor(rng() * 3)]);
    const w = 2.2 + rng() * 0.8, d = 2.2 + rng() * 0.6, h = 1.8 + rng() * 1.4;
    this.group.rotation.y = rng() * Utils.TAU;
    this.box(w, h, d, wall, 0, h / 2, 0);
    if (rng() < 0.5) {
      const roof = Utils.mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, 1.3, 4), roofMat);
      roof.position.y = h + 0.65; roof.rotation.y = Math.PI / 4;
      this.group.add(roof);
    } else {
      // gabled roof: extruded triangle
      const hw = w / 2 + 0.2, depth = d + 0.3;
      const tri = new THREE.Shape();
      tri.moveTo(-hw, 0); tri.lineTo(hw, 0); tri.lineTo(0, 1.3); tri.closePath();
      const geo = new THREE.ExtrudeGeometry(tri, { depth, bevelEnabled: false });
      geo.translate(0, 0, -depth / 2);
      const roof = Utils.mesh(geo, roofMat);
      roof.position.y = h;
      this.group.add(roof);
    }
    this.box(0.3, 0.9, 0.3, Utils.toon(0x8a5a4a), w * 0.3, h + 0.7, -d * 0.2);
    for (const sz of [-1, 1]) for (let i = 0; i < 2; i++) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.08), Utils.shared.window);
      win.position.set(-0.5 + i, h * 0.55, sz * (d / 2 + 0.02));
      this.group.add(win);
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.9, 0.5), Utils.toon(0x4b3a30));
    door.position.set(w / 2 + 0.02, 0.45, 0);
    this.group.add(door);
  }
}

/* ------------------------------------------------------------ Phone booth */
class PhoneBox extends Landmark {
  constructor(parent, x, z) {
    super(parent, x, z);
    const red = Utils.toon(0xd2302c);
    this.box(0.9, 2.1, 0.9, red, 0, 1.05, 0);
    this.box(1.0, 0.25, 1.0, red, 0, 2.2, 0);
    const dome = Utils.mesh(new THREE.SphereGeometry(0.5, 8, 6, 0, Utils.TAU, 0, Math.PI / 2), red, false, false);
    dome.position.y = 2.3; dome.scale.set(1, 0.4, 1);
    this.group.add(dome);
    for (let k = 0; k < 4; k++) {
      const g = new THREE.Group(); g.rotation.y = k * Math.PI / 2;
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.3, 0.06), Utils.shared.window);
      w.position.set(0, 1.25, 0.45);
      g.add(w); this.group.add(g);
    }
  }
}

/* ------------------------------------------------------- Ring road & lamps */
class RingRoad extends Landmark {
  constructor(parent, def) {
    super(parent, def.cx, def.cz);
    const road = new THREE.Mesh(new THREE.RingGeometry(def.r - def.halfWidth, def.r + def.halfWidth, 72), Utils.toon(0x5a5f69));
    road.rotation.x = -Math.PI / 2; road.position.y = 0.06; road.receiveShadow = true;
    const line = new THREE.Mesh(new THREE.RingGeometry(def.r - 0.05, def.r + 0.05, 72), Utils.toon(0xe9e2cf));
    line.rotation.x = -Math.PI / 2; line.position.y = 0.07;
    this.group.add(road, line);

    // Lamp posts around the outside of the road
    this.lampMat = Utils.shared.lamp;
    const pole = Utils.toon(0x2a2f3a);
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Utils.TAU + 0.2;
      const r = def.r + def.halfWidth + 0.8;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.6, 6), pole);
      p.position.set(Math.cos(a) * r, 1.3, Math.sin(a) * r);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), this.lampMat);
      head.position.set(Math.cos(a) * r, 2.75, Math.sin(a) * r);
      this.group.add(p, head);
    }
  }
}

/* ------------------------------------------------------------ Vehicles */
class Bus {
  constructor(parent, ring) {
    this.ring = ring;
    this.angle = 1.0;
    this.group = new THREE.Group();
    parent.add(this.group);
    const red = Utils.toon(0xd8322b);
    const body = Utils.mesh(new THREE.BoxGeometry(1.4, 2.2, 3.6), red);
    body.position.y = 1.5;
    const roof = Utils.mesh(new THREE.BoxGeometry(1.3, 0.12, 3.5), Utils.toon(0xa8241f), false, false);
    roof.position.y = 2.66;
    this.group.add(body, roof);
    for (const y of [1.15, 2.15]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.55, 3.2), Utils.shared.window);
      band.position.y = y;
      this.group.add(band);
    }
    const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 12);
    for (const sx of [-0.72, 0.72]) for (const sz of [-1.15, 1.15]) {
      const w = new THREE.Mesh(wheelGeo, Utils.shared.steelDark);
      w.rotation.z = Math.PI / 2;
      w.position.set(sx, 0.36, sz);
      this.group.add(w);
    }
    for (const sx of [-0.45, 0.45]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), Utils.shared.lamp);
      hl.position.set(sx, 0.75, 1.82);
      this.group.add(hl);
    }
  }
  update(dt) {
    this.angle += 0.17 * dt;
    const r = this.ring.r + 0.25;
    const x = this.ring.cx + Math.cos(this.angle) * r, z = this.ring.cz + Math.sin(this.angle) * r;
    this.group.position.set(x, 0.06, z);
    // heading = tangent of the circle (+z is the bus's forward axis)
    this.group.rotation.y = Math.atan2(-Math.sin(this.angle), Math.cos(this.angle));
  }
  setNightLights() {}
}

class Taxi {
  constructor(parent, bridge) {
    this.bridge = bridge;
    this.group = new THREE.Group();
    parent.add(this.group);
    const black = Utils.toon(0x23262e);
    const body = Utils.mesh(new THREE.BoxGeometry(1.1, 0.6, 2.3), black);
    body.position.y = 0.55;
    const cab = Utils.mesh(new THREE.BoxGeometry(1.0, 0.55, 1.3), black);
    cab.position.set(0, 1.1, -0.1);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.3, 1.1), Utils.shared.window);
    glass.position.set(0, 1.12, -0.1);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.2), Utils.shared.lamp);
    sign.position.set(0, 1.45, -0.1);
    this.group.add(body, cab, glass, sign);
    const wheelGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.2, 10);
    for (const sx of [-0.55, 0.55]) for (const sz of [-0.75, 0.75]) {
      const w = new THREE.Mesh(wheelGeo, Utils.shared.steelDark);
      w.rotation.z = Math.PI / 2; w.position.set(sx, 0.25, sz);
      this.group.add(w);
    }
    this.t = 0;
  }
  update(dt) {
    this.t += dt;
    // shuttles back and forth across the bridge (ease at the ends)
    const zLocal = Math.sin(this.t * 0.22) * 7.0;
    const dir = Math.cos(this.t * 0.22) >= 0 ? 0 : Math.PI;
    const b = this.bridge;
    this.group.position.set(b.group.position.x + 0.6, b.roadHeight(zLocal) + 0.2, b.group.position.z + zLocal);
    this.group.rotation.y = dir;
  }
  setNightLights() {}
}

/* ------------------------------------------------------------ Manager */
class Landmarks {
  constructor(parent, rng) {
    const L = LAYOUT;
    this.bigBen = new BigBen(parent, L.bigBen.x, L.bigBen.z);
    this.parliament = new Parliament(parent, L.parliament.x, L.parliament.z);
    this.eye = new LondonEye(parent, L.eye.x, L.eye.z);
    this.bridge = new TowerBridge(parent, L.bridge.x, L.bridge.zCenter, L.bridge.span);
    this.stPauls = new StPauls(parent, L.stPauls.x, L.stPauls.z);
    this.ring = new RingRoad(parent, L.ring);
    this.phoneBox = new PhoneBox(parent, L.phoneBox.x, L.phoneBox.z);
    this.houses = L.houses.map(h => new House(parent, h[0], h[1], rng));
    this.bus = new Bus(parent, L.ring);
    this.taxi = new Taxi(parent, this.bridge);

    this.items = [this.bigBen, this.parliament, this.eye, this.bridge, this.stPauls, this.ring,
      this.phoneBox, this.bus, this.taxi].concat(this.houses);
    this._lastLamp = -1;
  }

  update(dt, time, state) {
    for (const it of this.items) it.update(dt, time, state);
    // Night lights: only touch materials when the factor actually changed
    const f = state.lampFactor;
    if (Math.abs(f - this._lastLamp) > 0.002) {
      this._lastLamp = f;
      Utils.shared.window.emissiveIntensity = f * 1.0;
      Utils.shared.lamp.emissiveIntensity = f * 1.8;
      for (const it of this.items) it.setNightLights(f);
    }
  }
}
