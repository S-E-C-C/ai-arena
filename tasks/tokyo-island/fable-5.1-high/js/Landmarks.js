/* global THREE, Utils */
/**
 * Landmarks — simplified Japanese landmarks placed around the tower.
 * Each extends `Landmark`, which handles the shared night-lighting contract:
 * `setNightFactor(f)` scales emissive materials and point lights.
 */
class Landmark {
  constructor() {
    this.group = new THREE.Group();
    this.glowMaterials = [];   // [{ material, intensity }]
    this.lights = [];          // [{ light, intensity }]
  }

  /** Register a material whose emissive glows at night. */
  _glow(material, intensity) {
    this.glowMaterials.push({ material: material, intensity: intensity });
    return material;
  }

  /** Register a PointLight that turns on at night. */
  _light(color, intensity, distance, position) {
    const light = new THREE.PointLight(color, 0, distance, 2);
    light.position.copy(position);
    this.group.add(light);
    this.lights.push({ light: light, intensity: intensity });
    return light;
  }

  setNightFactor(f) {
    for (const g of this.glowMaterials) g.material.emissiveIntensity = g.intensity * f;
    for (const l of this.lights) l.light.intensity = l.intensity * f;
  }

  update(/* dt, time */) {}
}

/** Mount Fuji: blue-violet cone with a jagged snow cap and a tiny hut with a lit window. */
class FujiLandmark extends Landmark {
  constructor() {
    super();
    const body = new THREE.Mesh(new THREE.ConeGeometry(3.9, 4.8, 24, 1), Utils.toon(0x5c6fb0));
    body.position.y = 2.4;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.55, 1.95, 9, 1), Utils.toon(0xf8fbff));
    cap.position.y = 4.8 - 1.95 / 2 + 0.02;
    cap.rotation.y = 0.3;
    this.group.add(body, cap);

    // Hut at the foot of the mountain
    const hut = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.55, 0.65), Utils.toon(0xd9b08c));
    wall.position.y = 0.28;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.45, 4), Utils.toon(0x7a3b2e));
    roof.position.y = 0.78;
    roof.rotation.y = Math.PI / 4;
    const win = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.22),
      this._glow(Utils.toon(0x3a3f55, { emissive: 0xffc46b, emissiveIntensity: 0 }), 1.4)
    );
    win.position.set(0, 0.3, 0.33);
    hut.add(wall, roof, win);
    hut.position.set(2.0, 0, 3.4);
    hut.rotation.y = -0.5;
    this.group.add(hut);
    this._light(0xffb061, 0.8, 7, new THREE.Vector3(2.0, 0.6, 3.9));

    Utils.enableShadows(this.group, true, true);
  }
}

/** Vermilion torii gate with two hanging paper lanterns. */
class ToriiLandmark extends Landmark {
  constructor() {
    super();
    const red = Utils.toon(0xe3432a);
    const black = Utils.toon(0x2c2c34);
    const h = 2.7;

    for (const sx of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, h, 8), red);
      pillar.position.set(sx * 1.3, h / 2, 0);
      pillar.rotation.z = -sx * 0.03;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.18, 8), black);
      foot.position.set(sx * 1.3, 0.09, 0);
      this.group.add(pillar, foot);
    }
    // kasagi (top beam, slightly upturned ends)
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 0.34), black);
    kasagi.position.y = h + 0.1;
    for (const sx of [-1, 1]) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.34), black);
      end.position.set(sx * 1.9, h + 0.18, 0);
      end.rotation.z = sx * 0.32;
      this.group.add(end);
    }
    // shimaki (second beam), nuki (tie beam), gakuzuka (plaque)
    const shimaki = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, 0.28), red);
    shimaki.position.y = h - 0.1;
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 0.2), red);
    nuki.position.y = h - 0.75;
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.42, 0.1), black);
    plaque.position.y = h - 0.42;
    const plaqueFace = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.32), Utils.toon(0xe6b84a));
    plaqueFace.position.set(0, h - 0.42, 0.06);
    this.group.add(kasagi, shimaki, nuki, plaque, plaqueFace);

    // Paper lanterns hanging from the nuki
    const paper = this._glow(Utils.toon(0xfff1d6, { emissive: 0xffb347, emissiveIntensity: 0 }), 1.5);
    for (const sx of [-1, 1]) {
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.34, 10), paper);
      lantern.position.set(sx * 0.7, h - 1.08, 0);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.06, 10), black);
      cap.position.set(sx * 0.7, h - 0.88, 0);
      this.group.add(lantern, cap);
    }
    this._light(0xffb061, 1.1, 9, new THREE.Vector3(0, h - 1.0, 0.3));

    Utils.enableShadows(this.group, true, false);
  }
}

/** Three-tier pagoda with flared roofs, glowing windows and a gold spire. */
class PagodaLandmark extends Landmark {
  constructor() {
    super();
    const cream = Utils.toon(0xf3e9d8);
    const wood = Utils.toon(0x5a2e22);
    const roofMat = Utils.toon(0x3e3d4a);
    const rail = Utils.toon(0xc8402e);
    const glass = this._glow(Utils.toon(0x3a3f55, { emissive: 0xffc86b, emissiveIntensity: 0 }), 1.5);

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.3, 3.0), Utils.toon(0xa8a39b));
    plinth.position.y = 0.15;
    this.group.add(plinth);

    const widths = [2.3, 1.85, 1.45];
    const heights = [1.15, 1.0, 0.9];
    let y = 0.3;
    for (let i = 0; i < 3; i++) {
      const w = widths[i], hgt = heights[i];
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, w), cream);
      body.position.y = y + hgt / 2;
      this.group.add(body);
      // corner pillars
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.12, hgt, 0.12), wood);
        pillar.position.set(sx * w / 2, y + hgt / 2, sz * w / 2);
        this.group.add(pillar);
      }
      // windows on the four faces
      for (let f = 0; f < 4; f++) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.3, hgt * 0.42), glass);
        const angle = f * Math.PI / 2;
        win.position.set(Math.sin(angle) * (w / 2 + 0.01), y + hgt * 0.55, Math.cos(angle) * (w / 2 + 0.01));
        win.rotation.y = angle;
        this.group.add(win);
      }
      // railing plate + flared roof
      const plate = new THREE.Mesh(new THREE.BoxGeometry(w * 1.25, 0.1, w * 1.25), rail);
      plate.position.y = y + hgt;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 1.0, 0.7, 4, 1), roofMat);
      roof.position.y = y + hgt + 0.05 + 0.35;
      roof.rotation.y = Math.PI / 4;
      this.group.add(plate, roof);
      y += hgt + 0.55;
    }
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 1.1, 6), Utils.toon(0xe6b84a));
    spire.position.y = y + 0.45;
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), Utils.toon(0xe6b84a));
    orb.position.y = y + 1.05;
    this.group.add(spire, orb);

    this._light(0xffb061, 1.3, 11, new THREE.Vector3(0, 2.4, 0));
    Utils.enableShadows(this.group, true, true);
  }
}

window.Landmark = Landmark;
window.FujiLandmark = FujiLandmark;
window.ToriiLandmark = ToriiLandmark;
window.PagodaLandmark = PagodaLandmark;
