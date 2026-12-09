/* global THREE, Utils */
/**
 * TokyoTower — a stylised lattice tower built from cylinders (legs, horizontal
 * rings, diagonal braces), two observatories with glowing window bands and a
 * striped antenna with a blinking tip.
 *
 * All orange lattice members are merged into ONE mesh and all white members
 * into another, so the whole tower costs only a handful of draw calls.
 */
class TokyoTower {
  constructor() {
    this.group = new THREE.Group();
    this.nightFactor = 0;

    this.materials = {
      orange: Utils.toon(0xf05a28, { emissive: 0xff6a1a, emissiveIntensity: 0 }),
      white: Utils.toon(0xfdf8ef, { emissive: 0xffd9a8, emissiveIntensity: 0 }),
      glass: Utils.toon(0x2a3c5e, { emissive: 0xffd27a, emissiveIntensity: 0 }),
      red: Utils.toon(0xd93a2a, { emissive: 0xff3b2a, emissiveIntensity: 0 }),
      tip: Utils.toon(0xff3b3b, { emissive: 0xff2020, emissiveIntensity: 0.4 })
    };

    this._build();

    // Warm flood light that switches on at dusk.
    this.light = new THREE.PointLight(0xffa552, 0, 34, 2);
    this.light.position.set(0, 7.5, 0);
    this.group.add(this.light);
  }

  /** Corner positions of the square cross-section at a given height along a tapered section. */
  _corners(halfWidth, y) {
    return [
      new THREE.Vector3(halfWidth, y, halfWidth),
      new THREE.Vector3(-halfWidth, y, halfWidth),
      new THREE.Vector3(-halfWidth, y, -halfWidth),
      new THREE.Vector3(halfWidth, y, -halfWidth)
    ];
  }

  /**
   * Builds a tapered lattice section between y0 (halfWidth w0) and y1 (halfWidth w1)
   * with `levels` horizontal rings and X-braces on every face.
   */
  _lattice(y0, w0, y1, w1, levels, legRadius, braceRadius, orangeParts, whiteParts) {
    const bottom = this._corners(w0, y0);
    const top = this._corners(w1, y1);
    // 4 corner legs
    for (let i = 0; i < 4; i++) {
      orangeParts.push(Utils.cylinderBetween(bottom[i], top[i], legRadius * 0.8, legRadius, this.materials.orange, 6));
    }
    // rings + diagonals
    let prev = bottom;
    for (let l = 1; l <= levels; l++) {
      const s = l / levels;
      const ring = this._corners(Utils.lerp(w0, w1, s), Utils.lerp(y0, y1, s));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        whiteParts.push(Utils.cylinderBetween(ring[i], ring[j], braceRadius, braceRadius, this.materials.white, 5));
        orangeParts.push(Utils.cylinderBetween(prev[i], ring[j], braceRadius * 0.8, braceRadius * 0.8, this.materials.orange, 4));
        orangeParts.push(Utils.cylinderBetween(prev[j], ring[i], braceRadius * 0.8, braceRadius * 0.8, this.materials.orange, 4));
      }
      prev = ring;
    }
  }

  _build() {
    const orangeParts = [];
    const whiteParts = [];

    // Lower legs: wide stance up to the main observatory.
    this._lattice(0, 2.0, 5.2, 1.05, 3, 0.2, 0.06, orangeParts, whiteParts);
    // Upper mast: observatory to the special observatory.
    this._lattice(6.4, 0.95, 11.4, 0.32, 5, 0.1, 0.045, orangeParts, whiteParts);

    this.group.add(Utils.mergeMeshes(orangeParts, this.materials.orange));
    this.group.add(Utils.mergeMeshes(whiteParts, this.materials.white));

    // Main observatory (y 5.2 – 6.4)
    this._deck(5.2, 1.2, 1.78, 1.55, 12);
    // Special observatory (y 11.4 – 12.1)
    this._deck(11.4, 0.7, 0.8, 0.62, 10);

    // Antenna: alternating red/white segments
    const segH = 0.8;
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.07, 0.09, segH, 6),
        i % 2 === 0 ? this.materials.red : this.materials.white
      );
      seg.position.y = 12.1 + segH / 2 + i * segH;
      seg.castShadow = true;
      this.group.add(seg);
    }
    this.tip = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), this.materials.tip);
    this.tip.position.y = 12.1 + 4 * segH + 0.1;
    this.group.add(this.tip);
  }

  _deck(y, height, rTop, rBottom, segments) {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, height, segments), this.materials.white);
    body.position.y = y + height / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(rTop * 1.02, rTop * 1.02, height * 0.38, segments), this.materials.glass);
    band.position.y = y + height * 0.55;
    const lip = new THREE.Mesh(new THREE.CylinderGeometry(rTop * 1.08, rTop * 1.08, 0.1, segments), this.materials.orange);
    lip.position.y = y + height;
    this.group.add(body, band, lip);
  }

  /**
   * Night lighting: emissive "flood light" on the lattice, glowing windows and
   * the point light. f ∈ [0,1] comes from DayNightCycle.state.lightsOn.
   */
  setNightFactor(f) {
    this.nightFactor = f;
    this.materials.orange.emissiveIntensity = 0.6 * f;
    this.materials.white.emissiveIntensity = 0.35 * f;
    this.materials.red.emissiveIntensity = 0.5 * f;
    this.materials.glass.emissiveIntensity = 1.3 * f;
    this.light.intensity = 1.9 * f;
  }

  update(dt, time) {
    // Aviation beacon: blinks all day, brighter at night.
    const blink = Math.sin(time * 4.0) > 0.2 ? 1 : 0.15;
    this.materials.tip.emissiveIntensity = (0.4 + 1.4 * this.nightFactor) * blink;
  }
}

window.TokyoTower = TokyoTower;
