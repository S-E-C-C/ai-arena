// The three required London landmarks: Big Ben, the London Eye and Tower Bridge.
// Each class builds a self-contained THREE.Group (`.group`), exposes update(dt, ...)
// for its own idle animation, and setNightLight(t in [0,1]) for the dusk/dawn lamp fade.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  // ---------------------------------------------------------------- Big Ben

  LDN.BigBen = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();

    var stoneMat = new THREE.MeshToonMaterial({ color: 0xd9c9a0, gradientMap: gradientMap, flatShading: true });
    var roofMat = new THREE.MeshToonMaterial({ color: 0x3f6150, gradientMap: gradientMap, flatShading: true });
    var darkMat = new THREE.MeshToonMaterial({ color: 0x3a3630, gradientMap: gradientMap, flatShading: true });

    var shaftH = 14, shaftW = 4.3;
    var shaft = new THREE.Mesh(new THREE.BoxGeometry(shaftW, shaftH, shaftW), stoneMat);
    shaft.position.y = shaftH / 2;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    LDN.addToonOutline(THREE, shaft, 1.035);
    this.group.add(shaft);

    var tierH = 5, tierW = 3.7;
    var tier = new THREE.Mesh(new THREE.BoxGeometry(tierW, tierH, tierW), stoneMat);
    tier.position.y = shaftH + tierH / 2;
    tier.castShadow = true;
    LDN.addToonOutline(THREE, tier, 1.045);
    this.group.add(tier);

    this.clockPivots = [];
    var faceSize = 1.5;
    var sides = [
      { x: 0, z: tierW / 2 + 0.02, rotY: 0 },
      { x: 0, z: -(tierW / 2 + 0.02), rotY: Math.PI },
      { x: tierW / 2 + 0.02, z: 0, rotY: Math.PI / 2 },
      { x: -(tierW / 2 + 0.02), z: 0, rotY: -Math.PI / 2 },
    ];
    for (var i = 0; i < sides.length; i++) {
      var cf = this._buildClockFace(THREE, gradientMap, faceSize);
      cf.group.position.set(sides[i].x, shaftH + tierH / 2, sides[i].z);
      cf.group.rotation.y = sides[i].rotY;
      this.group.add(cf.group);
      this.clockPivots.push(cf);
    }

    var roofH = 4.4;
    var roof = new THREE.Mesh(new THREE.ConeGeometry(tierW * 0.82, roofH, 4), roofMat);
    roof.position.y = shaftH + tierH + roofH / 2;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    LDN.addToonOutline(THREE, roof, 1.05);
    this.group.add(roof);

    var spire = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 2.6, 6), darkMat);
    spire.position.y = shaftH + tierH + roofH + 1.3;
    this.group.add(spire);
    var finial = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), darkMat);
    finial.position.y = shaftH + tierH + roofH + 2.7;
    this.group.add(finial);

    var half = shaftW / 2 - 0.3;
    for (var pz = -1; pz <= 1; pz += 2) {
      for (var px = -1; px <= 1; px += 2) {
        var pin = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.6, 5), darkMat);
        pin.position.set(px * half, shaftH + 0.8, pz * half);
        this.group.add(pin);
      }
    }

    this.light = new THREE.PointLight(0xffd79a, 0, 22, 2);
    this.light.position.set(0, shaftH + tierH + 1, 0);
    this.group.add(this.light);

    this._clockMaterials = [];
    for (var m = 0; m < this.clockPivots.length; m++) this._clockMaterials.push(this.clockPivots[m].faceMat);
  };

  LDN.BigBen.prototype._buildClockFace = function (THREE, gradientMap, size) {
    var g = new THREE.Group();
    var faceMat = new THREE.MeshToonMaterial({
      color: 0xf3ead2,
      gradientMap: gradientMap,
      emissive: 0x3a2400,
      emissiveIntensity: 0,
    });
    g.add(new THREE.Mesh(new THREE.CircleGeometry(size, 16), faceMat));
    var rimMat = new THREE.MeshToonMaterial({ color: 0x2c2a26, gradientMap: gradientMap });
    g.add(new THREE.Mesh(new THREE.TorusGeometry(size * 0.96, size * 0.1, 6, 16), rimMat));

    var handMat = new THREE.MeshBasicMaterial({ color: 0x1c1a16 });
    var hourPivot = new THREE.Group();
    var hour = new THREE.Mesh(new THREE.BoxGeometry(size * 0.1, size * 0.5, 0.04), handMat);
    hour.position.y = size * 0.22;
    hourPivot.add(hour);
    hourPivot.position.z = 0.03;
    g.add(hourPivot);

    var minutePivot = new THREE.Group();
    var minute = new THREE.Mesh(new THREE.BoxGeometry(size * 0.08, size * 0.75, 0.04), handMat);
    minute.position.y = size * 0.33;
    minutePivot.add(minute);
    minutePivot.position.z = 0.04;
    g.add(minutePivot);

    return { group: g, faceMat: faceMat, hourPivot: hourPivot, minutePivot: minutePivot };
  };

  // `phase` is the 0..1 day/night phase from DayNightCycle - the clock completes one
  // full "hour lap" per day/night cycle and twelve "minute laps", purely for liveliness.
  LDN.BigBen.prototype.update = function (dt, elapsed, phase) {
    var hourAngle = -phase * Math.PI * 2;
    var minuteAngle = -phase * Math.PI * 2 * 12;
    for (var i = 0; i < this.clockPivots.length; i++) {
      this.clockPivots[i].hourPivot.rotation.z = hourAngle;
      this.clockPivots[i].minutePivot.rotation.z = minuteAngle;
    }
  };

  LDN.BigBen.prototype.setNightLight = function (t) {
    this.light.intensity = t * 3.2;
    for (var i = 0; i < this._clockMaterials.length; i++) this._clockMaterials[i].emissiveIntensity = t * 1.1;
  };

  // ------------------------------------------------------------- London Eye

  LDN.LondonEye = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();

    var rimRadius = opts.radius || 7.5;
    var hubRadius = 0.5;
    var tube = 0.18;
    var hubY = rimRadius + 1.2;
    this.hubY = hubY;

    var steelMat = new THREE.MeshToonMaterial({ color: 0xcfd6dd, gradientMap: gradientMap, flatShading: true });
    var legMat = new THREE.MeshToonMaterial({ color: 0x9aa4ad, gradientMap: gradientMap, flatShading: true });

    var legLen = rimRadius * 1.05;
    for (var s = -1; s <= 1; s += 2) {
      var leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, legLen, 0.5), legMat);
      leg.position.set(s * rimRadius * 0.38, (legLen / 2) * 0.92, rimRadius * 0.5);
      leg.rotation.x = -0.22;
      leg.rotation.z = s * 0.26;
      leg.castShadow = true;
      LDN.addToonOutline(THREE, leg, 1.06);
      this.group.add(leg);
    }

    this.wheelGroup = new THREE.Group();
    this.wheelGroup.position.y = hubY;

    var hub = new THREE.Mesh(new THREE.CylinderGeometry(hubRadius, hubRadius, 0.7, 10), steelMat);
    hub.rotation.x = Math.PI / 2;
    this.wheelGroup.add(hub);

    var rim = new THREE.Mesh(new THREE.TorusGeometry(rimRadius, tube, 8, 28), steelMat);
    rim.castShadow = true;
    LDN.addToonOutline(THREE, rim, 1.1, 0x14100c);
    this.wheelGroup.add(rim);

    var spokeCount = 16;
    var dummy = new THREE.Object3D();
    var spokeGeo = new THREE.CylinderGeometry(0.07, 0.07, 1, 5);
    this.spokeMesh = new THREE.InstancedMesh(spokeGeo, steelMat, spokeCount);
    this.spokeMesh.frustumCulled = false;
    for (var i = 0; i < spokeCount; i++) {
      var ang = (i / spokeCount) * Math.PI * 2;
      var mid = (hubRadius + rimRadius) / 2;
      dummy.position.set(Math.cos(ang) * mid, Math.sin(ang) * mid, 0);
      dummy.rotation.set(0, 0, ang - Math.PI / 2);
      dummy.scale.set(1, rimRadius - hubRadius, 1);
      dummy.updateMatrix();
      this.spokeMesh.setMatrixAt(i, dummy.matrix);
    }
    this.wheelGroup.add(this.spokeMesh);
    this.group.add(this.wheelGroup);

    // Hub-mounted light - sits on the rotation axis, so it never visibly spins.
    this.light = new THREE.PointLight(0x7fd0ff, 0, rimRadius * 2.4, 2);
    this.wheelGroup.add(this.light);

    // Pods are deliberately NOT parented to wheelGroup: we orbit their position
    // manually (base angle + wheel angle) but keep their own rotation at 0, exactly
    // like a real observation wheel keeps its capsules level while the rim turns.
    var podCount = 16;
    this.podMat = new THREE.MeshToonMaterial({
      color: 0xff5d5d,
      gradientMap: gradientMap,
      flatShading: true,
      emissive: 0x200000,
      emissiveIntensity: 0,
    });
    this.podMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.85, 0.95, 0.85), this.podMat, podCount);
    this.podMesh.frustumCulled = false;
    this.podMesh.castShadow = true;
    this.podMesh.position.y = hubY;
    this.group.add(this.podMesh);

    this.podBaseAngles = [];
    for (var p = 0; p < podCount; p++) this.podBaseAngles.push((p / podCount) * Math.PI * 2);
    this._podDummy = new THREE.Object3D();
    this._rimRadius = rimRadius;
    this.wheelAngle = 0;
    this._layoutPods();
  };

  LDN.LondonEye.prototype._layoutPods = function () {
    for (var p = 0; p < this.podBaseAngles.length; p++) {
      var ang = this.podBaseAngles[p] + this.wheelAngle;
      this._podDummy.position.set(Math.cos(ang) * this._rimRadius, Math.sin(ang) * this._rimRadius, 0.55);
      this._podDummy.rotation.set(0, 0, 0);
      this._podDummy.updateMatrix();
      this.podMesh.setMatrixAt(p, this._podDummy.matrix);
    }
    this.podMesh.instanceMatrix.needsUpdate = true;
  };

  LDN.LondonEye.prototype.update = function (dt) {
    this.wheelAngle += dt * 0.12;
    this.wheelGroup.rotation.z = this.wheelAngle;
    this._layoutPods();
  };

  LDN.LondonEye.prototype.setNightLight = function (t) {
    this.light.intensity = t * 2.6;
    this.podMat.emissiveIntensity = t * 0.9;
  };

  // ------------------------------------------------------------ Tower Bridge

  LDN.TowerBridge = function (THREE, opts) {
    opts = opts || {};
    var gradientMap = opts.gradientMap;
    this.group = new THREE.Group();

    var gap = opts.gap || 15;
    var half = gap / 2;
    var shaftH = 11, shaftW = 3.6;
    var turretH = 3.2, turretW = 2.9;
    var roofH = 3.2;
    var spireH = 1.6;
    var deckY = opts.deckY !== undefined ? opts.deckY : 2.4;

    var stoneMat = new THREE.MeshToonMaterial({ color: 0xcdbfa0, gradientMap: gradientMap, flatShading: true });
    var roofMat = new THREE.MeshToonMaterial({ color: 0x3f6ea0, gradientMap: gradientMap, flatShading: true });
    var steelMat = new THREE.MeshToonMaterial({ color: 0x8793a0, gradientMap: gradientMap, flatShading: true });
    var darkMat = new THREE.MeshToonMaterial({ color: 0x33302b, gradientMap: gradientMap, flatShading: true });

    this.towerLights = [];
    this.windowMats = [];
    this.flags = [];

    var self = this;
    function buildTower(sign) {
      var tg = new THREE.Group();
      tg.position.x = sign * half;

      var shaft = new THREE.Mesh(new THREE.BoxGeometry(shaftW, shaftH, shaftW), stoneMat);
      shaft.position.y = shaftH / 2;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      LDN.addToonOutline(THREE, shaft, 1.035);
      tg.add(shaft);

      var winMat = new THREE.MeshToonMaterial({
        color: 0x2a2520,
        gradientMap: gradientMap,
        emissive: 0xffcf7a,
        emissiveIntensity: 0,
      });
      for (var wy = 2.2; wy < shaftH - 1; wy += 2.4) {
        var win = new THREE.Mesh(new THREE.BoxGeometry(shaftW * 0.5, 0.9, 0.08), winMat);
        win.position.set(0, wy, shaftW / 2 + 0.02);
        tg.add(win);
        self.windowMats.push(winMat);
      }

      var turret = new THREE.Mesh(new THREE.BoxGeometry(turretW, turretH, turretW), stoneMat);
      turret.position.y = shaftH + turretH / 2;
      turret.castShadow = true;
      LDN.addToonOutline(THREE, turret, 1.045);
      tg.add(turret);

      var roof = new THREE.Mesh(new THREE.ConeGeometry(turretW * 0.8, roofH, 4), roofMat);
      roof.position.y = shaftH + turretH + roofH / 2;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      LDN.addToonOutline(THREE, roof, 1.06);
      tg.add(roof);

      var spire = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.22, spireH, 6), darkMat);
      spire.position.y = shaftH + turretH + roofH + spireH / 2;
      tg.add(spire);

      var flagGroup = new THREE.Group();
      flagGroup.position.y = shaftH + turretH + roofH + spireH + 0.05;
      var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 5), darkMat);
      pole.position.y = 0.45;
      flagGroup.add(pole);
      var flagMat = new THREE.MeshBasicMaterial({ color: 0xcc3b3b, side: THREE.DoubleSide });
      var flag = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.42), flagMat);
      flag.position.set(0.37, 0.75, 0);
      flagGroup.add(flag);
      tg.add(flagGroup);
      self.flags.push({ group: flagGroup, flag: flag, phase: Math.random() * Math.PI * 2 });

      var cHalf = turretW / 2 - 0.2;
      for (var cz = -1; cz <= 1; cz += 2) {
        for (var cx = -1; cx <= 1; cx += 2) {
          var pin = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.9, 5), darkMat);
          pin.position.set(cx * cHalf, shaftH + turretH + 0.4, cz * cHalf);
          tg.add(pin);
        }
      }

      var light = new THREE.PointLight(0xffd79a, 0, 16, 2);
      light.position.set(0, shaftH + turretH + 1, 0);
      tg.add(light);
      self.towerLights.push(light);

      return tg;
    }

    this.group.add(buildTower(-1));
    this.group.add(buildTower(1));

    var walkway = new THREE.Mesh(new THREE.BoxGeometry(gap - shaftW * 0.3, 1.1, 2.0), steelMat);
    walkway.position.y = shaftH + turretH * 0.55;
    walkway.castShadow = true;
    LDN.addToonOutline(THREE, walkway, 1.04);
    this.group.add(walkway);

    var deckLen = gap + shaftW * 1.6;
    var deck = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.5, 3.2), darkMat);
    deck.position.y = deckY;
    deck.castShadow = true;
    deck.receiveShadow = true;
    this.group.add(deck);

    for (var rz = -1; rz <= 1; rz += 2) {
      var rail = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.3, 0.1), steelMat);
      rail.position.set(0, deckY + 0.35, rz * 1.55);
      this.group.add(rail);
    }

    // Vertical support-cable accents between the high walkway and the low deck.
    var topY = shaftH + turretH * 0.55;
    var cableLen = topY - deckY;
    for (var sgn = -1; sgn <= 1; sgn += 2) {
      var cable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, cableLen, 5), darkMat);
      cable.position.set(sgn * half * 0.8, (topY + deckY) / 2, 0);
      this.group.add(cable);
    }
  };

  LDN.TowerBridge.prototype.update = function (dt, elapsed) {
    for (var i = 0; i < this.flags.length; i++) {
      var f = this.flags[i];
      f.flag.rotation.y = Math.sin(elapsed * 3 + f.phase) * 0.4;
      f.group.rotation.z = Math.sin(elapsed * 1.6 + f.phase) * 0.05;
    }
  };

  LDN.TowerBridge.prototype.setNightLight = function (t) {
    for (var i = 0; i < this.towerLights.length; i++) this.towerLights[i].intensity = t * 2.8;
    for (var i = 0; i < this.windowMats.length; i++) this.windowMats[i].emissiveIntensity = t;
  };
})(window.LDN);
