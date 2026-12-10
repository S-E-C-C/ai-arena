// Sky gradient dome, starfield and a lightweight instanced cloud layer.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  var SKY_VERTEX = [
    "varying vec3 vWorldPosition;",
    "void main() {",
    "  vec4 worldPosition = modelMatrix * vec4(position, 1.0);",
    "  vWorldPosition = worldPosition.xyz;",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
    "}",
  ].join("\n");

  var SKY_FRAGMENT = [
    "uniform vec3 topColor;",
    "uniform vec3 bottomColor;",
    "uniform float offset;",
    "uniform float exponent;",
    "varying vec3 vWorldPosition;",
    "void main() {",
    "  float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;",
    "  gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);",
    "}",
  ].join("\n");

  // Large inverted sphere rendered as a two-colour gradient backdrop. Colours are
  // pushed in every frame by DayNightCycle (time-of-day) composited with season tint.
  LDN.SkyDome = function (THREE, radius) {
    radius = radius || 900;
    var geo = new THREE.SphereGeometry(radius, 24, 16);
    this.uniforms = {
      topColor: { value: new THREE.Color(0x3a8de0) },
      bottomColor: { value: new THREE.Color(0xeaf6ec) },
      offset: { value: 15 },
      exponent: { value: 0.65 },
    };
    var mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.renderOrder = -10;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
  };

  LDN.SkyDome.prototype.update = function (topColor, bottomColor) {
    this.uniforms.topColor.value.copy(topColor);
    this.uniforms.bottomColor.value.copy(bottomColor);
  };

  // Simple point-sprite star field whose opacity is driven by DayNightCycle's night factor.
  LDN.StarField = function (THREE, count, radius) {
    count = count || 650;
    radius = radius || 820;
    var positions = new Float32Array(count * 3);
    for (var i = 0; i < count; i++) {
      var theta = Math.random() * Math.PI * 2;
      // Bias toward the upper hemisphere so stars read as "sky", not clutter underfoot.
      var phi = Math.acos(LDN.lerp(-0.15, 1, Math.random()));
      var r = radius * (0.96 + Math.random() * 0.04);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    var tex = LDN.makeDiscTexture(THREE, "255,255,255", 0.1);
    this.material = new THREE.PointsMaterial({
      size: 2.4,
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: false,
      fog: false,
      color: 0xffffff,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.renderOrder = -8;
  };

  LDN.StarField.prototype.setOpacity = function (v) {
    this.material.opacity = v;
  };

  // Low-poly instanced cloud layer drifting slowly around/below the island.
  // One InstancedMesh keeps the whole layer to a single draw call regardless of puff count.
  LDN.CloudField = function (THREE, opts) {
    opts = opts || {};
    var puffsPerCloud = 4;
    var cloudCount = opts.count || 16;
    var total = cloudCount * puffsPerCloud;

    var geo = new THREE.IcosahedronGeometry(1, 0);
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      flatShading: true,
      fog: true,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, total);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;

    var rng = LDN.makeRng(opts.seed || 1337);
    var ringMin = opts.ringMin !== undefined ? opts.ringMin : 55;
    var ringMax = opts.ringMax !== undefined ? opts.ringMax : 135;
    var heightMin = opts.heightMin !== undefined ? opts.heightMin : -36;
    var heightMax = opts.heightMax !== undefined ? opts.heightMax : 8;

    this.clouds = [];
    for (var c = 0; c < cloudCount; c++) {
      var cloud = {
        angle: rng() * Math.PI * 2,
        radius: LDN.lerp(ringMin, ringMax, rng()),
        y: LDN.lerp(heightMin, heightMax, rng()),
        speed: LDN.lerp(0.015, 0.05, rng()) * (rng() < 0.5 ? 1 : -1),
        bobPhase: rng() * Math.PI * 2,
        scale: LDN.lerp(3.5, 8.5, rng()),
        puffs: [],
      };
      for (var p = 0; p < puffsPerCloud; p++) {
        cloud.puffs.push({
          ox: (rng() - 0.5) * 1.7,
          oy: (rng() - 0.5) * 0.35,
          oz: (rng() - 0.5) * 1.1,
          s: LDN.lerp(0.5, 1.0, rng()),
        });
      }
      this.clouds.push(cloud);
    }

    this._dummy = new THREE.Object3D();
  };

  LDN.CloudField.prototype.update = function (dt, elapsed, tintColor) {
    var idx = 0;
    for (var c = 0; c < this.clouds.length; c++) {
      var cl = this.clouds[c];
      cl.angle += cl.speed * dt * 0.06;
      var cx = Math.cos(cl.angle) * cl.radius;
      var cz = Math.sin(cl.angle) * cl.radius;
      var cy = cl.y + Math.sin(elapsed * 0.15 + cl.bobPhase) * 1.4;
      for (var p = 0; p < cl.puffs.length; p++) {
        var pf = cl.puffs[p];
        this._dummy.position.set(cx + pf.ox * cl.scale, cy + pf.oy * cl.scale, cz + pf.oz * cl.scale);
        this._dummy.scale.setScalar(cl.scale * pf.s);
        this._dummy.rotation.set(0, cl.angle, 0.3);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(idx, this._dummy.matrix);
        idx++;
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (tintColor) this.material.color.copy(tintColor);
  };
})(window.LDN);
