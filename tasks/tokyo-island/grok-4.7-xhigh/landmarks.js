/* Torii, shrine, pagoda on the island, plus a separate floating Mount Fuji. */

class Landmarks {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "Landmarks";
    this.fuji = new THREE.Group();
    this.fuji.name = "Fuji";
    this.lamps = [];
    this._banners = [];
    this._buildTorii();
    this._buildShrine();
    this._buildPagoda();
    this._buildHouses();
    this._buildLanterns();
    this._buildFuji();
    this.fujiBaseY = -1.1;
    this.fuji.position.set(-20.5, this.fujiBaseY, -4.5);
    this.fuji.scale.setScalar(0.82);
  }

  _buildTorii() {
    const g = new THREE.Group();
    const h = 3.9;
    const gap = 1.25;
    for (let s = -1; s <= 1; s += 2) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, h, 8), Mats.torii);
      pillar.position.set(s * gap, SURFACE_Y + h / 2, 0);
      pillar.castShadow = true;
      g.add(pillar);
      addOutline(pillar, 1.06);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, h * 0.16, 8), Mats.toriiDark);
      cap.position.set(s * gap, SURFACE_Y + h - h * 0.1, 0);
      g.add(cap);
    }
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(gap * 2 + 1.15, 0.2, 0.28), Mats.torii);
    nuki.position.y = SURFACE_Y + h * 0.72;
    nuki.castShadow = true;
    g.add(nuki);
    addOutline(nuki, 1.04);
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(gap * 2 + 1.7, 0.22, 0.46), Mats.torii);
    kasagi.position.y = SURFACE_Y + h + 0.02;
    kasagi.castShadow = true;
    g.add(kasagi);
    addOutline(kasagi, 1.035);
    const black = new THREE.Mesh(new THREE.BoxGeometry(gap * 2 + 1.55, 0.1, 0.5), Mats.toriiDark);
    black.position.y = SURFACE_Y + h + 0.16;
    g.add(black);
    for (let s = -1; s <= 1; s += 2) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.42), Mats.torii);
      end.position.set(s * (gap + 0.95), SURFACE_Y + h + 0.18, 0);
      end.rotation.z = s * -0.28;
      g.add(end);
    }
    g.position.set(0, 0, 7.7);
    this.group.add(g);
  }

  _buildShrine() {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.28, 2.3), Mats.stone);
    base.position.y = SURFACE_Y + 0.14;
    base.receiveShadow = true;
    base.castShadow = true;
    g.add(base);
    for (let i = 0; i < 3; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(1.1 - i * 0.12, 0.1, 0.32), Mats.stoneDark);
      step.position.set(0, SURFACE_Y + 0.05 + i * 0.09, 1.25 - i * 0.28);
      g.add(step);
    }
    const wall = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.15, 1.5), Mats.wall);
    wall.position.y = SURFACE_Y + 0.95;
    wall.castShadow = true;
    wall.receiveShadow = true;
    g.add(wall);
    addOutline(wall, 1.03);
    const positions = [[-1, -0.6], [1, -0.6], [-1, 0.6], [1, 0.6]];
    for (let i = 0; i < positions.length; i++) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.35, 6), Mats.torii);
      p.position.set(positions[i][0], SURFACE_Y + 1.0, positions[i][1]);
      p.castShadow = true;
      g.add(p);
    }
    const roofA = new THREE.Mesh(new THREE.ConeGeometry(2.05, 0.7, 4), Mats.roofIndigo);
    roofA.position.y = SURFACE_Y + 1.85;
    roofA.rotation.y = Math.PI / 4;
    roofA.castShadow = true;
    g.add(roofA);
    addOutline(roofA, 1.04);
    const roofB = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.5, 4), Mats.roofIndigo);
    roofB.position.y = SURFACE_Y + 2.35;
    roofB.rotation.y = Math.PI / 4;
    roofB.castShadow = true;
    g.add(roofB);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.7, 0.06), Mats.wood);
    door.position.set(0, SURFACE_Y + 0.7, 0.78);
    g.add(door);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.55), Mats.glow);
    glow.position.set(0, SURFACE_Y + 0.78, 0.82);
    g.add(glow);

    const lamp = new THREE.PointLight(0xffb060, 0, 8, 2);
    lamp.position.set(0, SURFACE_Y + 1.3, 0.4);
    lamp.userData.maxI = 1.1;
    g.add(lamp);
    this.lamps.push(lamp);

    g.position.set(-6.5, 0, -1.4);
    this.group.add(g);
  }

  _buildPagoda() {
    const g = new THREE.Group();
    const stories = 5;
    for (let i = 0; i < stories; i++) {
      const w = 1.6 - i * 0.22;
      const y = SURFACE_Y + 0.45 + i * 0.82;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.48, w * 0.56, 0.55, 6), Mats.wall);
      body.position.y = y;
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      const roof = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.18, w, 0.3, 6), Mats.roofIndigo);
      roof.position.y = y + 0.38;
      roof.castShadow = true;
      g.add(roof);
      addOutline(roof, 1.035);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.04), Mats.glow);
      win.position.set(0, y + 0.05, w * 0.5);
      g.add(win);
    }
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.7, 5), Mats.gold);
    spire.position.y = SURFACE_Y + 4.7;
    g.add(spire);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), Mats.gold);
    finial.position.y = SURFACE_Y + 5.1;
    g.add(finial);
    g.position.set(6.35, 0, -2.5);
    g.rotation.y = 0.4;
    this.group.add(g);
  }

  _buildHouses() {
    const spots = [[4.7, 6.15, 0.4], [5.9, 5.15, -0.5], [-4.8, 6.3, 0.2]];
    const wallGeo = new THREE.BoxGeometry(1.05, 0.78, 0.85);
    const roofGeo = new THREE.ConeGeometry(0.82, 0.42, 4);
    for (let i = 0; i < spots.length; i++) {
      const g = new THREE.Group();
      const wall = new THREE.Mesh(wallGeo, Mats.wall);
      wall.position.y = SURFACE_Y + 0.5;
      wall.castShadow = true;
      wall.receiveShadow = true;
      g.add(wall);
      addOutline(wall, 1.04);
      const roof = new THREE.Mesh(roofGeo, i === 1 ? Mats.roofRed : Mats.roofIndigo);
      roof.position.y = SURFACE_Y + 1.02;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      g.add(roof);
      addOutline(roof, 1.05);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.28, 0.06), Mats.glow);
      win.position.set(0.22, SURFACE_Y + 0.58, 0.44);
      g.add(win);
      g.position.set(spots[i][0], 0, spots[i][1]);
      g.rotation.y = spots[i][2];
      this.group.add(g);
    }
  }

  _buildLanterns() {
    const geoPost = new THREE.CylinderGeometry(0.07, 0.09, 0.55, 6);
    const geoRoof = new THREE.ConeGeometry(0.28, 0.22, 4);
    const zs = [3.15, 5.05, 6.7];
    for (let i = 0; i < zs.length; i++) {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.4), Mats.stone);
      base.position.y = SURFACE_Y + 0.08;
      const post = new THREE.Mesh(geoPost, Mats.stone);
      post.position.y = SURFACE_Y + 0.4;
      const glow = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.28), Mats.glow);
      glow.position.y = SURFACE_Y + 0.8;
      const roof = new THREE.Mesh(geoRoof, Mats.roofIndigo);
      roof.position.y = SURFACE_Y + 1.06;
      roof.rotation.y = Math.PI / 4;
      base.castShadow = post.castShadow = roof.castShadow = true;
      g.add(base, post, glow, roof);
      g.position.set(1.2, 0, zs[i]);
      this.group.add(g);
    }
    const lamp = new THREE.PointLight(0xffcc88, 0, 7, 2);
    lamp.position.set(1.2, SURFACE_Y + 1.1, 5.05);
    lamp.userData.maxI = 0.7;
    this.group.add(lamp);
    this.lamps.push(lamp);
  }

  _buildFuji() {
    const rock = new THREE.Mesh(
      jagGeometry(new THREE.CylinderGeometry(4.4, 1.6, 2.4, 8, 1), 0.12, true),
      Mats.fujiRock
    );
    rock.position.y = -1.15;
    rock.castShadow = true;
    solid(this.fuji, rock, 1.03);

    const tip = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.8, 7), Mats.rockDark);
    tip.position.y = -2.6;
    tip.rotation.x = Math.PI;
    solid(this.fuji, tip, 1.04);

    const mount = new THREE.Mesh(new THREE.ConeGeometry(4.5, 7.3, 8), Mats.fujiRock);
    mount.position.y = 3.65;
    mount.castShadow = true;
    mount.receiveShadow = true;
    solid(this.fuji, mount, 1.02);

    const snow = new THREE.Mesh(new THREE.ConeGeometry(1.35, 2.35, 8), Mats.snow);
    snow.position.y = 6.45;
    snow.castShadow = true;
    solid(this.fuji, snow, 1.03);
    const crest = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), Mats.snow);
    crest.position.y = 7.55;
    this.fuji.add(crest);

    for (let i = 0; i < 4; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.7, 7, 6), Mats.cloud);
      const a = i * 1.6;
      puff.position.set(Math.cos(a) * 2.4, 0.35, Math.sin(a) * 2.1);
      puff.scale.setScalar(0.8 + (i % 2) * 0.35);
      this.fuji.add(puff);
    }

    const gate = new THREE.Group();
    for (let s = -1; s <= 1; s += 2) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.1, 6), Mats.torii);
      p.position.set(s * 0.38, 0.55, 0);
      gate.add(p);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 0.12), Mats.torii);
    bar.position.y = 1.12;
    gate.add(bar);
    gate.position.set(-1.5, 0.05, 2.3);
    gate.rotation.y = 0.5;
    this.fuji.add(gate);
  }

  applyLight(state) {
    const L = state.light;
    for (let i = 0; i < this.lamps.length; i++) {
      this.lamps[i].intensity = this.lamps[i].userData.maxI * L;
    }
  }

  update(dt, time) {
    this.fuji.position.y = this.fujiBaseY + Math.sin(time * 0.42 + 1.3) * 0.32;
  }
}
