/*
 * Stylized Tokyo Tower. A solid red/white core keeps the silhouette readable
 * at 320px; the outer lattice shows up once the view is larger.
 * Local Y starts at the plaza. The group is placed on SURFACE_Y by main.js.
 */

class TokyoTower {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "TokyoTower";
    this.lights = [];
    this.beacon = null;
    this._build();
  }

  _build() {
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 3.05, 0.2, 8), Mats.stone);
    plaza.position.y = 0.1;
    plaza.receiveShadow = true;
    plaza.castShadow = true;
    solid(this.group, plaza, 1.02);

    const levels = [
      { y: 0.28, r: 2.2 },
      { y: 2.5, r: 1.42 },
      { y: 4.7, r: 1.02 },
      { y: 6.55, r: 0.78 },
      { y: 8.7, r: 0.46 },
      { y: 10.35, r: 0.32 },
      { y: 11.45, r: 0.14 }
    ];

    const bandMat = (y) => (Math.floor(y / 2.15) % 2 === 0 ? Mats.towerWhite : Mats.towerRed);

    for (let i = 0; i < levels.length - 1; i++) {
      const A = levels[i];
      const B = levels[i + 1];
      const mat = bandMat((A.y + B.y) * 0.5);
      const thick = i < 2 ? 0.16 : 0.09;
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        strut(
          this.group,
          Math.cos(a) * A.r, A.y, Math.sin(a) * A.r,
          Math.cos(a) * B.r, B.y, Math.sin(a) * B.r,
          thick, mat, i < 3
        );
      }
      for (let k = 0; k < 4; k++) {
        const a0 = (k / 4) * Math.PI * 2 + Math.PI / 4;
        const a1 = ((k + 1) / 4) * Math.PI * 2 + Math.PI / 4;
        strut(
          this.group,
          Math.cos(a0) * B.r, B.y, Math.sin(a0) * B.r,
          Math.cos(a1) * B.r, B.y, Math.sin(a1) * B.r,
          0.07, bandMat(B.y), false
        );
      }
      if (i !== 3 && i < 5) {
        for (let k = 0; k < 4; k++) {
          const a0 = (k / 4) * Math.PI * 2 + Math.PI / 4;
          const a1 = ((k + 1) / 4) * Math.PI * 2 + Math.PI / 4;
          strut(
            this.group,
            Math.cos(a0) * A.r, A.y, Math.sin(a0) * A.r,
            Math.cos(a1) * B.r, B.y, Math.sin(a1) * B.r,
            0.045, mat, false
          );
          strut(
            this.group,
            Math.cos(a1) * A.r, A.y, Math.sin(a1) * A.r,
            Math.cos(a0) * B.r, B.y, Math.sin(a0) * B.r,
            0.045, mat, false
          );
        }
      }
      if (i > 0) {
        const core = new THREE.Mesh(
          new THREE.CylinderGeometry(B.r * 0.62, A.r * 0.62, B.y - A.y, 6),
          mat
        );
        core.position.y = (A.y + B.y) * 0.5;
        core.castShadow = true;
        core.receiveShadow = true;
        this.group.add(core);
      }
    }

    this._deck(6.85, 1.72, 0.62);
    this._deck(10.55, 0.98, 0.42);
    this._windows(7.05, 1.55, 12, 0.28);
    this._windows(10.7, 0.86, 8, 0.2);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.09, 3.4, 6), Mats.towerWhite);
    spire.position.y = 13.35;
    spire.castShadow = true;
    solid(this.group, spire, 1.2);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.55, 6), Mats.towerRed);
    tip.position.y = 15.25;
    this.group.add(tip);

    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), Mats.beacon);
    this.beacon.position.y = 14.85;
    this.group.add(this.beacon);

    const mainLamp = new THREE.PointLight(0xffc58a, 0, 18, 2);
    mainLamp.position.y = 7.1;
    mainLamp.userData.maxI = 2.4;
    this.group.add(mainLamp);
    this.lights.push(mainLamp);

    const topLamp = new THREE.PointLight(0xffe0b0, 0, 10, 2);
    topLamp.position.y = 10.7;
    topLamp.userData.maxI = 1.3;
    this.group.add(topLamp);
    this.lights.push(topLamp);
  }

  _deck(y, radius, height) {
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.04, height, 8), Mats.towerWhite);
    deck.position.y = y;
    deck.castShadow = true;
    deck.receiveShadow = true;
    solid(this.group, deck, 1.03);
    const trim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.05, radius * 1.05, height * 0.18, 8), Mats.towerRed);
    trim.position.y = y + height * 0.28;
    this.group.add(trim);
    const glowBand = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.012, radius * 1.012, height * 0.42, 8),
      Mats.glow
    );
    glowBand.position.y = y - height * 0.05;
    this.group.add(glowBand);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.98, 0.045, 6, 8), Mats.towerRed);
    rail.rotation.x = Math.PI / 2;
    rail.position.y = y + height * 0.55;
    this.group.add(rail);
  }

  _windows(y, radius, count, h) {
    const geo = new THREE.BoxGeometry(0.34, h * 1.35, 0.1);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const win = new THREE.Mesh(geo, Mats.glow);
      win.position.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
      /* Thin axis is local Z. rotation.y = PI/2 - a sends +Z outward. */
      win.rotation.y = Math.PI / 2 - a;
      this.group.add(win);
    }
  }

  applyLight(state) {
    const L = state.light;
    const blink = 0.4 + 0.6 * Math.max(0, Math.sin(state.time * 5.2));
    Mats.beacon.color.copy(Mats.beaconOff).lerp(Mats.beaconOn, L * blink);
    this.beacon.scale.setScalar(0.85 + (L > 0.05 ? blink * 0.45 : 0));
    for (let i = 0; i < this.lights.length; i++) {
      const lamp = this.lights[i];
      const twinkle = i === 1 ? (0.65 + 0.35 * blink) : 1;
      lamp.intensity = lamp.userData.maxI * L * twinkle;
    }
  }
}
