/* Floating island: layered terrain, meadow, pond, trees, waterfall. The whole group bobs. */

class Island {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "Island";
    this._koi = [];
    this._banners = [];
    this._mists = [];
    this._buildTerrain();
    this._buildPath();
    this._buildPond();
    this._buildTrees();
    this._buildFlowers();
    this._buildWaterfalls();
    this._buildBanners();
  }

  _buildTerrain() {
    const grassH = 1.15;
    const grassTop = SURFACE_Y - 0.08;
    const grass = new THREE.Mesh(
      jagGeometry(new THREE.CylinderGeometry(10.3, 11.05, grassH, 11, 2), 0.065, true),
      Mats.grass
    );
    grass.position.y = grassTop - grassH / 2;
    grass.castShadow = true;
    grass.receiveShadow = true;
    solid(this.group, grass, 1.028);

    const dirtH = 2.35;
    const dirtTop = grass.position.y - grassH / 2 + 0.08;
    const dirt = new THREE.Mesh(
      jagGeometry(new THREE.CylinderGeometry(11.05, 8.1, dirtH, 10, 2), 0.09, false),
      Mats.dirt
    );
    dirt.position.y = dirtTop - dirtH / 2;
    dirt.castShadow = true;
    dirt.receiveShadow = true;
    solid(this.group, dirt, 1.02);

    const rockH = 2.7;
    const rockTop = dirt.position.y - dirtH / 2 + 0.06;
    const rock = new THREE.Mesh(
      jagGeometry(new THREE.CylinderGeometry(8.1, 3.6, rockH, 9, 2), 0.12, false),
      Mats.rock
    );
    rock.position.y = rockTop - rockH / 2;
    rock.castShadow = true;
    solid(this.group, rock, 1.025);

    const tipH = 3.1;
    const tipTop = rock.position.y - rockH / 2 + 0.05;
    const tip = new THREE.Mesh(
      jagGeometry(new THREE.CylinderGeometry(3.5, 0.35, tipH, 8, 1), 0.14, false),
      Mats.rockDark
    );
    tip.position.y = tipTop - tipH / 2;
    tip.castShadow = true;
    solid(this.group, tip, 1.03);

    const lawn = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.55, 0.12, 12), Mats.lawn);
    lawn.position.y = SURFACE_Y - 0.06;
    lawn.receiveShadow = true;
    solid(this.group, lawn, 1.012);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(9.4, 0.18, 6, 14), Mats.grassDeep);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = grassTop - 0.05;
    rim.castShadow = true;
    this.group.add(rim);

    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.35;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.7, 5), Mats.rockDark);
      const dir = new THREE.Vector3(Math.cos(a) * 0.45, -1, Math.sin(a) * 0.45).normalize();
      spike.position.set(Math.cos(a) * 5.4, rock.position.y - 0.4, Math.sin(a) * 5.4);
      spike.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      spike.castShadow = true;
      solid(this.group, spike, 1.05);
    }

    const blob = new THREE.Mesh(
      new THREE.CircleGeometry(9.2, 24),
      new THREE.MeshBasicMaterial({ color: 0x1a2040, transparent: true, opacity: 0.28, depthWrite: false })
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = tip.position.y - tipH / 2 - 0.6;
    this.group.add(blob);
  }

  _buildPath() {
    const geo = new THREE.BoxGeometry(1.15, 0.06, 1.05);
    for (let i = 0; i < 6; i++) {
      const step = new THREE.Mesh(geo, i % 2 ? Mats.stone : Mats.stoneDark);
      step.position.set(0, SURFACE_Y + 0.02, 2.15 + i * 0.95);
      step.receiveShadow = true;
      this.group.add(step);
    }
  }

  _buildPond() {
    const water = new THREE.Mesh(new THREE.CircleGeometry(1.35, 20), Mats.pond);
    water.rotation.x = -Math.PI / 2;
    water.position.set(3.15, SURFACE_Y + 0.045, 3.55);
    this.group.add(water);
    const deep = new THREE.Mesh(new THREE.CircleGeometry(0.85, 16), Mats.pondDeep);
    deep.rotation.x = -Math.PI / 2;
    deep.position.set(3.15, SURFACE_Y + 0.05, 3.55);
    this.group.add(deep);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(1.38, 0.09, 6, 18), Mats.stone);
    lip.rotation.x = Math.PI / 2;
    lip.position.set(3.15, SURFACE_Y + 0.06, 3.55);
    lip.receiveShadow = true;
    this.group.add(lip);

    const padGeo = new THREE.CircleGeometry(0.22, 8);
    for (let i = 0; i < 3; i++) {
      const pad = new THREE.Mesh(padGeo, Mats.grassDeep);
      const a = i * 2.2;
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(3.15 + Math.cos(a) * 0.7, SURFACE_Y + 0.07, 3.55 + Math.sin(a) * 0.55);
      this.group.add(pad);
    }

    const bodyGeo = new THREE.SphereGeometry(0.16, 8, 6);
    for (let i = 0; i < 3; i++) {
      const fish = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, i === 1 ? Mats.koiWhite : Mats.koiRed);
      body.scale.set(1, 0.55, 1.7);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5), Mats.koiRed);
      /* Nose sits on local -Z. OrbitRig-style yaw uses that as the front. */
      nose.position.z = -0.24;
      fish.add(body, nose);
      fish.userData.r = 0.55 + i * 0.18;
      fish.userData.phase = i * 2.1;
      fish.userData.speed = 0.55 + i * 0.12;
      fish.position.y = SURFACE_Y + 0.12;
      this.group.add(fish);
      this._koi.push(fish);
    }
  }

  _tree(x, z, scale, crownMat, kind) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1 * scale, 0.16 * scale, 1.25 * scale, 6),
      Mats.bark
    );
    trunk.position.y = SURFACE_Y + 0.62 * scale;
    trunk.castShadow = true;
    g.add(trunk);
    addOutline(trunk, 1.06);

    const crownGeo = new THREE.SphereGeometry(0.85 * scale, 8, 6);
    const crowns = kind === "pine" ? 3 : 2;
    for (let i = 0; i < crowns; i++) {
      const crown = new THREE.Mesh(crownGeo, crownMat);
      crown.position.set((i - 0.5) * 0.28 * scale, SURFACE_Y + (1.45 + i * 0.38) * scale, (i % 2) * 0.12);
      crown.scale.y = kind === "pine" ? 0.72 : 0.82;
      crown.castShadow = true;
      crown.receiveShadow = true;
      g.add(crown);
      addOutline(crown, 1.045);
    }
    if (kind === "pine") {
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.7 * scale, 1.3 * scale, 7), Mats.foliageGreen);
      cap.position.y = SURFACE_Y + 2.15 * scale;
      cap.castShadow = true;
      g.add(cap);
      addOutline(cap, 1.04);
    }
    g.position.set(x, 0, z);
    this.group.add(g);
  }

  _buildTrees() {
    this._tree(-4.3, 4.5, 1.15, Mats.foliageRed, "maple");
    this._tree(-7.0, 2.4, 0.95, Mats.foliageOrange, "maple");
    this._tree(2.2, -5.5, 1.2, Mats.foliageRed, "maple");
    this._tree(-2.4, -5.3, 1.05, Mats.foliageGold, "maple");
    this._tree(7.2, 1.5, 0.9, Mats.foliageOrange, "maple");
    this._tree(-5.6, -3.6, 1.25, Mats.foliageGreen, "pine");
    this._tree(5.4, -4.6, 0.85, Mats.foliageGold, "maple");
  }

  _buildFlowers() {
    const geo = new THREE.ConeGeometry(0.1, 0.22, 5);
    const colors = [Mats.flowerPink, Mats.flowerWhite, Mats.flowerYellow];
    const spots = [
      [-2.2, 2.4], [1.6, 1.8], [-1.2, 3.2], [4.6, 2.2], [-3.4, -1.6],
      [1.2, -2.4], [6.2, 3.4], [-6.4, -0.4], [3.8, -1.2], [-2.8, 6.2]
    ];
    for (let i = 0; i < spots.length; i++) {
      const f = new THREE.Mesh(geo, colors[i % colors.length]);
      f.position.set(spots[i][0], SURFACE_Y + 0.12, spots[i][1]);
      this.group.add(f);
    }
  }

  _buildWaterfalls() {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 128;
    const g = canvas.getContext("2d");
    g.clearRect(0, 0, 32, 128);
    for (let i = 0; i < 16; i++) {
      const x = (i + 0.5) * (32 / 16);
      g.strokeStyle = "rgba(255,255,255," + (0.35 + (i % 3) * 0.18) + ")";
      g.lineWidth = 1 + (i % 3);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + ((i % 2) ? 3 : -3), 128);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 2);
    this.fallTex = tex;
    const mat = new THREE.MeshBasicMaterial({
      color: 0xd8f6ff,
      map: tex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this._addFall(mat, 1.15, 1.45, 3.6);
    this._addFall(mat, 1.95, 1.05, 2.8);
  }

  _addFall(mat, angle, width, height) {
    const x = Math.cos(angle) * 10.15;
    const z = Math.sin(angle) * 10.15;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    plane.position.set(x, SURFACE_Y - height * 0.42, z);
    /* PlaneGeometry faces local +Z. Aim that axis outward from the island. */
    const outX = Math.cos(angle);
    const outZ = Math.sin(angle);
    plane.lookAt(x + outX, plane.position.y, z + outZ);
    this.group.add(plane);
    const mist = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), Mats.mist);
    mist.position.set(x + outX * 0.4, SURFACE_Y - height * 0.85, z + outZ * 0.4);
    mist.userData.base = mist.scale.x;
    this.group.add(mist);
    this._mists.push(mist);
  }

  _buildBanners() {
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.7, 5), Mats.wood);
      pole.position.y = SURFACE_Y + 0.85;
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 1.05), i ? Mats.flagRed : Mats.towerWhite);
      flag.position.set(0.22, SURFACE_Y + 1.05, 0);
      flag.material = flag.material.clone();
      flag.material.side = THREE.DoubleSide;
      g.add(pole, flag);
      g.position.set(i ? 1.35 : -1.35, 0, 6.55);
      g.userData.flag = flag;
      g.userData.phase = i * 1.4;
      this.group.add(g);
      this._banners.push(g);
    }
  }

  update(dt, time) {
    this.group.position.y = Math.sin(time * 0.5) * 0.36;
    this.group.rotation.z = Math.sin(time * 0.23) * 0.012;
    this.group.rotation.x = Math.cos(time * 0.19) * 0.01;
    if (this.fallTex) this.fallTex.offset.y = (time * 0.55) % 1;

    for (let i = 0; i < this._koi.length; i++) {
      const fish = this._koi[i];
      const a = time * fish.userData.speed + fish.userData.phase;
      const vx = -Math.sin(a);
      const vz = Math.cos(a);
      fish.position.x = 3.15 + Math.cos(a) * fish.userData.r;
      fish.position.z = 3.55 + Math.sin(a) * fish.userData.r;
      /* Local front is -Z. yaw = atan2(-dir.x, -dir.z) turns that axis onto velocity. */
      fish.rotation.y = Math.atan2(-vx, -vz);
    }
    for (let i = 0; i < this._banners.length; i++) {
      const b = this._banners[i];
      b.userData.flag.rotation.y = Math.sin(time * 2.6 + b.userData.phase) * 0.45;
    }
    for (let i = 0; i < this._mists.length; i++) {
      const m = this._mists[i];
      const s = 0.85 + Math.sin(time * 2 + i) * 0.15;
      m.scale.setScalar(s);
    }
  }
}
