// Small decorative dressing: trees, cottages, street lamps and a red phone booth,
// plus a Decor manager that scatters them across the island top without overlap.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  LDN.Tree = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();

    var trunkH = opts.trunkHeight || LDN.randRange(2.2, 3.2);
    var trunkMat = new THREE.MeshToonMaterial({ color: 0x6b4a32, gradientMap: gradientMap, flatShading: true });
    var trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, trunkH, 6), trunkMat);
    trunk.position.y = trunkH / 2;
    trunk.castShadow = true;
    this.group.add(trunk);

    this.foliageMat = new THREE.MeshToonMaterial({ color: 0x5fa84a, gradientMap: gradientMap, flatShading: true });
    var foliageCount = 3;
    for (var i = 0; i < foliageCount; i++) {
      var r = LDN.lerp(0.9, 1.4, Math.random());
      var m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), this.foliageMat);
      m.position.set((Math.random() - 0.5) * 0.8, trunkH + i * 0.6 + r * 0.45, (Math.random() - 0.5) * 0.8);
      m.castShadow = true;
      LDN.addToonOutline(THREE, m, 1.08, 0x12300c);
      this.group.add(m);
    }
  };

  LDN.Cottage = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();
    var w = opts.width || 2.6, d = opts.depth || 2.2, h = opts.height || 1.8;

    this.wallMat = new THREE.MeshToonMaterial({
      color: opts.wallColor !== undefined ? opts.wallColor : 0xe7d8b8,
      gradientMap: gradientMap,
      flatShading: true,
    });
    var body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.wallMat);
    body.position.y = h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    LDN.addToonOutline(THREE, body, 1.05);
    this.group.add(body);

    this.roofMat = new THREE.MeshToonMaterial({
      color: opts.roofColor !== undefined ? opts.roofColor : 0xa6513a,
      gradientMap: gradientMap,
      flatShading: true,
    });
    var roofH = opts.roofHeight || 1.1;
    var roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.75, roofH, 4), this.roofMat);
    roof.position.y = h + roofH / 2;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    LDN.addToonOutline(THREE, roof, 1.06);
    this.group.add(roof);

    var chimMat = new THREE.MeshToonMaterial({ color: 0x8a7566, gradientMap: gradientMap, flatShading: true });
    var chimney = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.8, 0.28), chimMat);
    chimney.position.set(w * 0.25, h + roofH * 0.55, d * 0.1);
    this.group.add(chimney);

    var doorMat = new THREE.MeshToonMaterial({ color: 0x5a3a28, gradientMap: gradientMap });
    var door = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.85), doorMat);
    door.position.set(0, 0.45, d / 2 + 0.01);
    this.group.add(door);

    this.windowMat = new THREE.MeshToonMaterial({
      color: 0x2a2520,
      gradientMap: gradientMap,
      emissive: 0xffdf9a,
      emissiveIntensity: 0,
    });
    var win = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), this.windowMat);
    win.position.set(w * 0.28, h * 0.58, d / 2 + 0.01);
    this.group.add(win);
  };
  LDN.Cottage.prototype.setNightLight = function (t) {
    this.windowMat.emissiveIntensity = t;
  };

  LDN.StreetLamp = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();
    var poleH = opts.height || 3.2;
    var poleMat = new THREE.MeshToonMaterial({ color: 0x2e2b26, gradientMap: gradientMap, flatShading: true });
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, poleH, 6), poleMat);
    pole.position.y = poleH / 2;
    pole.castShadow = true;
    this.group.add(pole);

    var arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.06), poleMat);
    arm.position.set(0.24, poleH - 0.05, 0);
    this.group.add(arm);

    this.lampMat = new THREE.MeshToonMaterial({
      color: 0xfff3c9,
      gradientMap: gradientMap,
      emissive: 0xffcf5a,
      emissiveIntensity: 0,
    });
    var lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 8), this.lampMat);
    lamp.position.set(0.46, poleH - 0.14, 0);
    this.group.add(lamp);

    this.light = new THREE.PointLight(0xffd37a, 0, 7, 2);
    this.light.position.copy(lamp.position);
    this.group.add(this.light);
  };
  LDN.StreetLamp.prototype.setNightLight = function (t) {
    this.lampMat.emissiveIntensity = t * 1.4;
    this.light.intensity = t * 1.1;
  };

  LDN.PhoneBooth = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();
    var w = 0.85, d = 0.85, h = 2.1;

    var redMat = new THREE.MeshToonMaterial({ color: 0xb3261a, gradientMap: gradientMap, flatShading: true });
    var body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), redMat);
    body.position.y = h / 2;
    body.castShadow = true;
    LDN.addToonOutline(THREE, body, 1.05);
    this.group.add(body);

    var roof = new THREE.Mesh(new THREE.BoxGeometry(w * 1.08, 0.14, d * 1.08), redMat);
    roof.position.y = h + 0.07;
    this.group.add(roof);
    var dome = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.3, 6), redMat);
    dome.position.y = h + 0.14 + 0.15;
    this.group.add(dome);

    this.windowMat = new THREE.MeshToonMaterial({
      color: 0xcfe9e8,
      gradientMap: gradientMap,
      emissive: 0xcfe9e8,
      emissiveIntensity: 0,
      transparent: true,
      opacity: 0.85,
    });
    var win = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.7, h * 0.55), this.windowMat);
    win.position.set(0, h * 0.58, d / 2 + 0.01);
    this.group.add(win);
  };
  LDN.PhoneBooth.prototype.setNightLight = function (t) {
    this.windowMat.emissiveIntensity = t * 0.8;
  };

  // Scatters decor across the island top using Poisson-ish rejection sampling against
  // a shared list of exclusion circles (landmarks + previously placed decor), so
  // nothing visually overlaps even though placement is randomised.
  LDN.Decor = function (THREE, opts) {
    opts = opts || {};
    this.group = new THREE.Group();
    this.trees = [];
    this.cottages = [];
    this.lamps = [];
    this.booths = [];

    var gradientMap = opts.gradientMap;
    var radius = opts.islandRadius || 30;
    var topY = opts.topY || 0;
    var exclusions = (opts.exclusions || []).slice();
    var rng = LDN.makeRng(opts.seed || 555);

    function isFree(x, z, margin) {
      for (var i = 0; i < exclusions.length; i++) {
        var e = exclusions[i];
        var dx = x - e.x, dz = z - e.z;
        if (Math.sqrt(dx * dx + dz * dz) < e.r + margin) return false;
      }
      return true;
    }

    function placeRandom(margin, maxTries) {
      for (var t = 0; t < maxTries; t++) {
        var a = rng() * Math.PI * 2;
        var r = Math.sqrt(rng()) * (radius - 3);
        var x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (isFree(x, z, margin)) return { x: x, z: z };
      }
      return null;
    }

    this.treeFoliageMats = [];
    var treeCount = opts.treeCount || 9;
    for (var i = 0; i < treeCount; i++) {
      var p = placeRandom(1.6, 24);
      if (!p) continue;
      var tree = new LDN.Tree(THREE, { gradientMap: gradientMap });
      tree.group.position.set(p.x, topY, p.z);
      tree.group.rotation.y = rng() * Math.PI * 2;
      var s = LDN.lerp(0.8, 1.3, rng());
      tree.group.scale.setScalar(s);
      this.group.add(tree.group);
      this.trees.push(tree);
      exclusions.push({ x: p.x, z: p.z, r: 1.2 * s });
      this.treeFoliageMats.push(tree.foliageMat);
    }

    var cottagePalette = [
      { wall: 0xe7d8b8, roof: 0xa6513a },
      { wall: 0xdacdbe, roof: 0x6c5440 },
      { wall: 0xefe3c8, roof: 0x8a3f33 },
      { wall: 0xd8c7a9, roof: 0x4f6b57 },
    ];
    var cottageCount = opts.cottageCount || 4;
    for (var c = 0; c < cottageCount; c++) {
      var p2 = placeRandom(2.6, 28);
      if (!p2) continue;
      var pal = cottagePalette[c % cottagePalette.length];
      var cottage = new LDN.Cottage(THREE, { gradientMap: gradientMap, wallColor: pal.wall, roofColor: pal.roof });
      cottage.group.position.set(p2.x, topY, p2.z);
      cottage.group.rotation.y = rng() * Math.PI * 2;
      this.group.add(cottage.group);
      this.cottages.push(cottage);
      exclusions.push({ x: p2.x, z: p2.z, r: 2.1 });
    }

    var lampCount = opts.lampCount || 7;
    for (var l = 0; l < lampCount; l++) {
      var p3 = placeRandom(0.6, 20);
      if (!p3) continue;
      var lamp = new LDN.StreetLamp(THREE, { gradientMap: gradientMap });
      lamp.group.position.set(p3.x, topY, p3.z);
      this.group.add(lamp.group);
      this.lamps.push(lamp);
      exclusions.push({ x: p3.x, z: p3.z, r: 0.5 });
    }

    var p4 = placeRandom(0.6, 20);
    if (p4) {
      var booth = new LDN.PhoneBooth(THREE, { gradientMap: gradientMap });
      booth.group.position.set(p4.x, topY, p4.z);
      booth.group.rotation.y = rng() * Math.PI * 2;
      this.group.add(booth.group);
      this.booths.push(booth);
    }
  };

  // Gentle per-tree breeze sway (stateless function of elapsed time - no drift).
  LDN.Decor.prototype.update = function (dt, elapsed) {
    for (var i = 0; i < this.trees.length; i++) {
      this.trees[i].group.rotation.z = Math.sin(elapsed * 0.6 + i * 1.7) * 0.02;
    }
  };

  LDN.Decor.prototype.setNightLight = function (t) {
    for (var i = 0; i < this.lamps.length; i++) this.lamps[i].setNightLight(t);
    for (var i = 0; i < this.cottages.length; i++) this.cottages[i].setNightLight(t);
    for (var i = 0; i < this.booths.length; i++) this.booths[i].setNightLight(t);
  };
})(window.LDN);
