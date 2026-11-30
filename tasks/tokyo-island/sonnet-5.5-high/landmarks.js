'use strict';
/* ==========================================================================
 * landmarks.js — Landmark base class + TokyoTower, MtFuji, ToriiGate, Pagoda
 *
 * Every landmark can "light up": the DayNightCycle calls setGlow(f) with
 * f in [0,1] (already staggered per landmark). setGlow drives
 *   - emissive intensity of window / lattice materials,
 *   - PointLight intensity (lights are never toggled off => no shader recompiles),
 *   - additive halo sprites.
 * ========================================================================== */

class Landmark {
  constructor(name) {
    this.name = name;
    this.group = new THREE.Group();
    this.group.name = name;
    this.glow = 0;
    this.glowDelay = 0; // phase offset so landmarks switch on one after another
    this._mats = [];
    this._lights = [];
    this._sprites = [];
  }

  /** Toon material whose emissive channel is driven by the glow factor. */
  glowMaterial(color, emissive, base, peak, extra) {
    const m = toon(color, Object.assign({ emissive: emissive, emissiveIntensity: base }, extra || {}));
    this._mats.push({ mat: m, base: base, peak: peak });
    return m;
  }

  glowLight(color, peak, distance, decay, x, y, z) {
    const l = new THREE.PointLight(color, 0, distance, decay);
    l.position.set(x, y, z);
    this.group.add(l);
    this._lights.push({ light: l, peak: peak });
    return l;
  }

  glowSprite(color, scale, peak, x, y, z) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: color, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    s.scale.setScalar(scale);
    s.position.set(x, y, z);
    s.visible = false;
    this.group.add(s);
    this._sprites.push({ sprite: s, peak: peak });
    return s;
  }

  /** f: 0 = lights off (day) … 1 = fully lit (night). */
  setGlow(f) {
    this.glow = f;
    for (const m of this._mats) m.mat.emissiveIntensity = lerp(m.base, m.peak, f);
    for (const l of this._lights) l.light.intensity = l.peak * f;
    for (const s of this._sprites) {
      s.sprite.material.opacity = s.peak * f;
      s.sprite.visible = f > 0.004;
    }
  }

  place(parent, x, z, rotY, scale) {
    this.group.position.set(x, 0, z);
    this.group.rotation.y = rotY || 0;
    if (scale) this.group.scale.setScalar(scale);
    parent.add(this.group);
    return this;
  }

  update(dt, t) {}
}

/* ==========================================================================
 * Tokyo Tower — merged lattice (2 draw calls for ~150 beams)
 * ========================================================================== */
class TokyoTower extends Landmark {
  constructor() {
    super('Tokyo Tower');
    this.glowDelay = 0.0;

    const redMat = this.glowMaterial(0xff4a1c, 0xff6a24, 0.0, 0.75);
    const whiteMat = this.glowMaterial(0xfff3e4, 0xffd9a0, 0.0, 0.7);
    const deckMat = this.glowMaterial(0xf4eadb, 0xffc680, 0.0, 0.35);
    const glassMat = this.glowMaterial(0x35456e, 0xffd37a, 0.05, 1.5);
    this.beaconMat = toon(0xff2a2a, { emissive: 0xff2a2a, emissiveIntensity: 0.4 });

    // Leg profile: [height, half-width]. Legs curve inwards like the real tower.
    const prof = [[0, 2.0], [1.6, 1.58], [3.2, 1.22], [4.8, 1.0], [6.4, 0.86], [7.7, 0.64], [9.0, 0.48], [10.6, 0.34], [12.0, 0.1]];
    const CORN = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const P = (i, c) => new THREE.Vector3(CORN[c][0] * prof[i][1], prof[i][0], CORN[c][1] * prof[i][1]);

    const red = [], white = [];
    const n = prof.length;
    for (let i = 0; i < n - 1; i++) {
      // Alternating international-orange / white bands, like the real paint scheme.
      const legs = i % 2 === 0 ? red : white;
      const diag = i % 2 === 0 ? white : red;
      const r = lerp(0.105, 0.05, i / (n - 2));
      for (let c = 0; c < 4; c++) {
        const c2 = (c + 1) % 4;
        legs.push(beamGeometry(P(i, c), P(i + 1, c), r, 6));
        // X-bracing on every face of this section
        diag.push(beamGeometry(P(i, c), P(i + 1, c2), 0.03, 4));
        diag.push(beamGeometry(P(i, c2), P(i + 1, c), 0.03, 4));
        // horizontal ring on top of the section
        red.push(beamGeometry(P(i + 1, c), P(i + 1, c2), 0.042, 4));
        if (i === 0) red.push(beamGeometry(P(0, c), P(0, c2), 0.05, 4));
      }
    }

    // Mast above the top deck: stacked tapering cylinders, alternating colours.
    const mastY0 = 10.85, mastY1 = 14.0, segs = 6;
    for (let k = 0; k < segs; k++) {
      const y0 = lerp(mastY0, mastY1, k / segs), y1 = lerp(mastY0, mastY1, (k + 1) / segs);
      const rb = lerp(0.17, 0.045, k / segs), rt = lerp(0.17, 0.045, (k + 1) / segs);
      const g = new THREE.CylinderGeometry(rt, rb, y1 - y0, 8, 1);
      xform(g, 0, (y0 + y1) / 2, 0);
      (k % 2 === 0 ? red : white).push(g);
    }
    white.push(xform(new THREE.CylinderGeometry(0.018, 0.03, 1.0, 5), 0, 14.5, 0));

    const redMesh = new THREE.Mesh(mergeGeoms(red), redMat);
    const whiteMesh = new THREE.Mesh(mergeGeoms(white), whiteMat);

    // Decks: body + glowing window band + roof trim.
    const mkDeck = (y, w, h, bandH) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), deckMat);
      const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, bandH, w + 0.05), glassMat);
      band.position.y = h * 0.1;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, 0.09, w + 0.22), redMat);
      trim.position.y = h / 2 + 0.045;
      const under = new THREE.Mesh(new THREE.BoxGeometry(w - 0.3, 0.14, w - 0.3), redMat);
      under.position.y = -h / 2 - 0.07;
      g.add(body, band, trim, under);
      g.position.y = y;
      return g;
    };
    const mainDeck = mkDeck(6.35, 2.9, 0.42, 0.22);
    const topDeck = mkDeck(10.55, 1.35, 0.3, 0.16);

    // Feet
    const feetGeo = [];
    for (let c = 0; c < 4; c++) feetGeo.push(xform(new THREE.BoxGeometry(0.55, 0.22, 0.55), CORN[c][0] * 2.0, 0.08, CORN[c][1] * 2.0));
    const feet = new THREE.Mesh(mergeGeoms(feetGeo), toon(0xb9b2c9));

    // Obstruction beacon on the antenna tip
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), this.beaconMat);
    beacon.position.y = 15.0;

    this.group.add(redMesh, whiteMesh, mainDeck, topDeck, feet, beacon);
    shadowAll(this.group, true, false);

    // Night lighting: warm point light + glow halos + blinking beacon halo.
    this.glowLight(0xffa04a, 2.1, 30, 1.3, 0, 7.0, 0);
    this.glowSprite(0xff8a3a, 11, 0.55, 0, 6.4, 0);
    this.glowSprite(0xff7a30, 6, 0.5, 0, 11.2, 0);
    this.beaconHalo = this.glowSprite(0xff3030, 1.8, 1.0, 0, 15.0, 0);
    this._beaconBase = 0;
  }

  update(dt, t) {
    // Aviation beacon blinks (stronger at night); smooth pulse instead of hard on/off.
    const b = 0.5 + 0.5 * Math.sin(t * 3.4);
    this.beaconMat.emissiveIntensity = 0.35 + (0.4 + 1.1 * this.glow) * b;
    if (this.beaconHalo.visible) this.beaconHalo.material.opacity = this.glow * (0.25 + 0.75 * b);
  }
}

/* ==========================================================================
 * Mt. Fuji — faceted lathe mountain with a jagged snow cap and drifting mist
 * ========================================================================== */
class MtFuji extends Landmark {
  constructor() {
    super('Mt. Fuji');
    this.glowDelay = 0.04;
    const rng = makeRng(77);
    const R = 3.0, H = 5.4, N = 12, RT = 0.3;
    const profR = (y) => RT + (R - RT) * Math.pow(Math.max(0, 1 - y / H), 1.75);

    // Body (concave "volcano" profile)
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const y = (H * i) / N;
      pts.push(new THREE.Vector2(profR(y), y));
    }
    pts.push(new THREE.Vector2(0.001, H));
    let body = flatShade(new THREE.LatheGeometry(pts, 12));
    // Colour by height: green foothills -> blue slopes -> violet near the top.
    const p = body.attributes.position;
    const arr = new Float32Array(p.count * 3);
    const cA = new THREE.Color(0x6bb35a), cB = new THREE.Color(0x4c78c0), cC = new THREE.Color(0x7d8ad8), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) / H;
      if (t < 0.16) c.copy(cA).lerp(cB, smoothstep(0.06, 0.16, t));
      else c.copy(cB).lerp(cC, smoothstep(0.2, 0.9, t));
      const fv = 1 + (hash3(Math.floor(i / 3), 3.1, 7.7) - 0.5) * 0.14;
      arr[i * 3] = c.r * fv; arr[i * 3 + 1] = c.g * fv; arr[i * 3 + 2] = c.b * fv;
    }
    body.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    const bodyMesh = new THREE.Mesh(body, toon(0xffffff, { vertexColors: true }));
    addOutline(bodyMesh, 0.022);

    // Snow cap: same profile (slightly inflated) above y0, lower edge made jagged.
    const y0 = H * 0.56;
    const sp = [];
    const SN = 6;
    for (let i = 0; i <= SN; i++) {
      const y = lerp(y0, H, i / SN);
      sp.push(new THREE.Vector2(profR(y) * 1.035, y + 0.005));
    }
    sp.push(new THREE.Vector2(0.001, H + 0.02));
    let snowGeo = new THREE.LatheGeometry(sp, 24);
    const sPos = snowGeo.attributes.position;
    for (let i = 0; i < sPos.count; i++) {
      const y = sPos.getY(i);
      if (Math.abs(y - (y0 + 0.005)) < 1e-4) {
        const th = Math.atan2(sPos.getZ(i), sPos.getX(i));
        // Jagged "drips" of snow running down the slopes.
        const jag = 0.5 + 0.5 * Math.sin(5 * th) + 0.35 * Math.sin(11 * th + 1.0) + 0.2 * Math.sin(17 * th);
        const ny = y0 - Math.max(0, jag) * 0.95;
        const r = profR(ny) * 1.035;
        sPos.setXYZ(i, Math.cos(th) * r, ny, Math.sin(th) * r);
      }
    }
    snowGeo = flatShade(snowGeo);
    this.snowMat = this.glowMaterial(0xffffff, 0x9fbfff, 0.0, 0.32);
    const snow = new THREE.Mesh(snowGeo, this.snowMat);

    // Misty cloud ring that slowly circles the slopes
    this.mist = new THREE.Group();
    const mistMat = toon(0xffffff, { transparent: true, opacity: 0.92 });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.55 + rng() * 0.25, 10, 8), mistMat);
      m.scale.set(1.8, 0.5, 1.0);
      const rr = profR(1.7) * 1.05;
      m.position.set(Math.cos(a) * rr, 1.7 + rng() * 0.2, Math.sin(a) * rr);
      m.rotation.y = -a;
      this.mist.add(m);
    }

    this.group.add(bodyMesh, snow, this.mist);
    shadowAll(this.group, true, true);
    // Faint moonlit sheen on the snow handled by snowMat emissive; no point light needed.
    this.glowSprite(0xbcd4ff, 5.5, 0.18, 0, H - 0.4, 0);
  }

  update(dt, t) {
    this.mist.rotation.y += dt * 0.12;
    this.mist.position.y = Math.sin(t * 0.6) * 0.06;
  }
}

/* ==========================================================================
 * Torii gate with two stone lanterns (lanterns light up at dusk)
 * ========================================================================== */
class ToriiGate extends Landmark {
  constructor() {
    super('Torii');
    this.glowDelay = 0.02;
    const red = toon(0xe8382a), black = toon(0x2b2733), stone = toon(0xc9c3d3);
    const lampMat = this.glowMaterial(0xffe2a6, 0xffb347, 0.05, 1.6);

    const g = this.group;
    const add = (geo, mat, x, y, z, rx, ry, rz) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) m.rotation.set(rx || 0, ry || 0, rz || 0);
      g.add(m);
      return m;
    };
    for (const s of [-1, 1]) {
      const pil = add(new THREE.CylinderGeometry(0.17, 0.21, 3.1, 12), red, s * 1.35, 1.55, 0);
      addOutline(pil, 0.12);
      add(new THREE.CylinderGeometry(0.25, 0.27, 0.3, 12), black, s * 1.35, 0.15, 0);
    }
    add(new THREE.BoxGeometry(3.3, 0.18, 0.2), red, 0, 2.4, 0); // nuki (lower tie beam)
    add(new THREE.BoxGeometry(0.2, 0.6, 0.2), red, 0, 2.7, 0);  // gakuzuka (strut)
    add(new THREE.BoxGeometry(3.7, 0.22, 0.32), red, 0, 3.0, 0); // shimaki
    add(new THREE.BoxGeometry(3.0, 0.24, 0.55), black, 0, 3.25, 0); // kasagi (centre)
    for (const s of [-1, 1]) {
      // upturned ends of the kasagi
      add(new THREE.BoxGeometry(1.1, 0.24, 0.55), black, s * 1.95, 3.34, 0, 0, 0, s * 0.2);
      add(new THREE.BoxGeometry(0.34, 0.2, 0.34), red, s * 1.8, 3.0, 0, 0, 0, 0);
    }

    // Stone lanterns (toro)
    for (const s of [-1, 1]) {
      const lx = s * 2.5, lz = 0.9;
      add(new THREE.CylinderGeometry(0.34, 0.4, 0.22, 8), stone, lx, 0.11, lz);
      add(new THREE.CylinderGeometry(0.11, 0.14, 0.75, 8), stone, lx, 0.58, lz);
      add(new THREE.CylinderGeometry(0.3, 0.2, 0.14, 8), stone, lx, 1.0, lz);
      add(new THREE.BoxGeometry(0.4, 0.4, 0.4), lampMat, lx, 1.27, lz);
      const cap = add(new THREE.ConeGeometry(0.52, 0.4, 4), stone, lx, 1.67, lz, 0, Math.PI / 4, 0);
      addOutline(cap, 0.06);
      add(new THREE.SphereGeometry(0.07, 8, 6), stone, lx, 1.92, lz);
    }
    shadowAll(g, true, true);

    this.glowLight(0xffb454, 1.4, 11, 1.6, 2.5, 1.4, 1.2);
    this.glowSprite(0xffb050, 1.7, 0.7, 2.5, 1.27, 0.9);
    this.glowSprite(0xffb050, 1.7, 0.7, -2.5, 1.27, 0.9);
  }
}

/* ==========================================================================
 * Pagoda — three tiers, pyramid roofs, glowing windows
 * ========================================================================== */
class Pagoda extends Landmark {
  constructor() {
    super('Pagoda');
    this.glowDelay = 0.015;
    const stone = toon(0xcfc8d8), wall = toon(0xfff0d4), pillar = toon(0xd23a2c);
    const roofMat = toon(0x44688c), eaveMat = toon(0x8a2f2b), gold = toon(0xf2c14e, { emissive: 0x6b4a00, emissiveIntensity: 0.25 });
    const winMat = this.glowMaterial(0x5a4a38, 0xffc46a, 0.05, 1.7);
    const g = this.group;

    const add = (geo, mat, x, y, z, ry) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (ry) m.rotation.y = ry;
      g.add(m);
      return m;
    };

    // Stone platform + steps
    addOutline(add(new THREE.BoxGeometry(4.4, 0.38, 4.4), stone, 0, 0.19, 0), 0.03);
    add(new THREE.BoxGeometry(1.3, 0.2, 0.5), stone, 0, 0.1, 2.35);

    let y = 0.38;
    const widths = [2.5, 2.1, 1.7];
    widths.forEach((w, i) => {
      const bh = 1.0;
      add(new THREE.BoxGeometry(w, bh, w), wall, 0, y + bh / 2, 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1])
        add(new THREE.BoxGeometry(0.17, bh, 0.17), pillar, (sx * w) / 2, y + bh / 2, (sz * w) / 2);
      // glowing windows on all four faces
      for (let f = 0; f < 4; f++) {
        const a = (f * Math.PI) / 2;
        const win = add(new THREE.BoxGeometry(0.42, 0.5, 0.06), winMat, Math.sin(a) * (w / 2 + 0.01), y + bh / 2, Math.cos(a) * (w / 2 + 0.01), a);
        win.name = 'window';
      }
      // eave + pyramid roof
      const eaveW = w + 1.1;
      add(new THREE.BoxGeometry(eaveW, 0.14, eaveW), eaveMat, 0, y + bh + 0.07, 0);
      const roofH = 0.85;
      const roof = add(new THREE.ConeGeometry((eaveW / 2) * Math.SQRT2 * 0.98, roofH, 4), roofMat, 0, y + bh + 0.14 + roofH / 2, 0, Math.PI / 4);
      addOutline(roof, 0.035);
      // upturned golden roof tips
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const tip = add(new THREE.ConeGeometry(0.09, 0.32, 5), gold, (sx * eaveW) / 2, y + bh + 0.22, (sz * eaveW) / 2);
        tip.rotation.z = -sx * 0.5; tip.rotation.x = sz * 0.5;
      }
      y += bh + 0.14 + 0.32; // next tier sits inside the previous roof
    });

    // Spire (sorin)
    const topY = y + 0.3;
    add(new THREE.CylinderGeometry(0.06, 0.08, 1.6, 8), gold, 0, topY + 0.5, 0);
    for (let k = 0; k < 5; k++) add(new THREE.TorusGeometry(0.2 - k * 0.025, 0.04, 6, 14), gold, 0, topY + 0.1 + k * 0.28, 0).rotation.x = Math.PI / 2;
    add(new THREE.SphereGeometry(0.14, 10, 8), gold, 0, topY + 1.45, 0);

    shadowAll(g, true, true);
    this.glowLight(0xffb866, 1.5, 14, 1.5, 0, 2.3, 1.6);
    this.glowSprite(0xffa850, 4.2, 0.35, 0, 2.2, 0);
  }
}
