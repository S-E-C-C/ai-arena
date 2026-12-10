// The floating landmass itself, plus a small shimmering Thames river segment
// that Tower Bridge straddles.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  LDN.Island = function (THREE, opts) {
    opts = opts || {};
    this.radius = opts.radius || 30;
    this.rockHeight = opts.rockHeight || 20;
    this.grassHeight = opts.grassHeight || 4;
    this.group = new THREE.Group();

    var gradientMap = opts.gradientMap;
    var rockTopRadius = this.radius - 4;

    // Rocky underside tapering to a point - the classic "floating island" silhouette.
    var rockGeo = new THREE.CylinderGeometry(rockTopRadius, 3.2, this.rockHeight, 12, 4, false);
    LDN.jitterRadial(rockGeo, 0.22, 3.1);
    var rockMat = new THREE.MeshToonMaterial({ color: 0x8a7a66, gradientMap: gradientMap, flatShading: true });
    this.rock = new THREE.Mesh(rockGeo, rockMat);
    this.rock.position.y = -this.rockHeight / 2;
    this.rock.castShadow = true;
    this.rock.receiveShadow = true;
    LDN.addToonOutline(THREE, this.rock, 1.045, 0x14100c);
    this.group.add(this.rock);

    // Grass cap - overhangs the rock slightly and is what everything else stands on.
    var grassGeo = new THREE.CylinderGeometry(this.radius, rockTopRadius, this.grassHeight, 12, 2, false);
    LDN.jitterRadial(grassGeo, 0.06, 7.4);
    this.grassMat = new THREE.MeshToonMaterial({ color: 0x6fbf5c, gradientMap: gradientMap, flatShading: true });
    this.grass = new THREE.Mesh(grassGeo, this.grassMat);
    this.grass.position.y = this.grassHeight / 2;
    this.grass.receiveShadow = true;
    LDN.addToonOutline(THREE, this.grass, 1.035, 0x14100c);
    this.group.add(this.grass);

    this.topY = this.grassHeight; // local Y of the flat usable top surface

    // Dangling roots / loose rocks hanging off the underside edge, for character.
    var rng = LDN.makeRng(opts.seed || 99);
    this.dangles = new THREE.Group();
    var dangleMat = new THREE.MeshToonMaterial({ color: 0x75604a, gradientMap: gradientMap, flatShading: true });
    var count = 7;
    for (var i = 0; i < count; i++) {
      var a = (i / count) * Math.PI * 2 + rng() * 0.4;
      var rr = rockTopRadius * (0.7 + rng() * 0.22);
      var len = LDN.lerp(2.5, 6, rng());
      var geo = new THREE.ConeGeometry(LDN.lerp(0.6, 1.3, rng()), len, 6);
      var m = new THREE.Mesh(geo, dangleMat);
      m.position.set(Math.cos(a) * rr, -len / 2 - rng() * 2.5, Math.sin(a) * rr);
      m.rotation.x = Math.PI;
      m.rotation.z = (rng() - 0.5) * 0.3;
      m.castShadow = true;
      this.dangles.add(m);
    }
    this.group.add(this.dangles);

    this._floatPhase = rng() * Math.PI * 2;
    this._baseY = opts.baseY || 0;
  };

  // Gentle bob + sway so the island reads as weightless, without disorienting the camera.
  LDN.Island.prototype.update = function (dt, elapsed) {
    this.group.position.y = this._baseY + Math.sin(elapsed * 0.35 + this._floatPhase) * 0.9;
    this.group.rotation.z = Math.sin(elapsed * 0.22 + this._floatPhase) * 0.015;
    this.group.rotation.x = Math.cos(elapsed * 0.18 + this._floatPhase * 1.3) * 0.012;
  };

  // --- River -----------------------------------------------------------

  var RIVER_VERTEX = [
    "uniform float time;",
    "varying vec2 vUv;",
    "varying float vWave;",
    "#include <fog_pars_vertex>",
    "void main() {",
    "  vUv = uv;",
    "  vec3 pos = position;",
    "  float w = sin(pos.x * 0.55 + time * 1.3) * 0.12 + sin(pos.y * 0.9 - time * 0.9) * 0.08;",
    "  pos.z += w;",
    "  vWave = w;",
    "  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);",
    "  gl_Position = projectionMatrix * mvPosition;",
    "  #include <fog_vertex>",
    "}",
  ].join("\n");

  var RIVER_FRAGMENT = [
    "uniform vec3 waterColor;",
    "uniform vec3 waterColorDeep;",
    "uniform vec3 highlightColor;",
    "uniform float time;",
    "varying vec2 vUv;",
    "varying float vWave;",
    "#include <fog_pars_fragment>",
    "void main() {",
    "  float shimmer = sin(vUv.x * 46.0 + time * 2.0) * sin(vUv.y * 24.0 - time * 1.5);",
    "  shimmer = smoothstep(0.78, 1.0, shimmer) * 0.65;",
    "  vec3 base = mix(waterColorDeep, waterColor, smoothstep(-0.15, 0.15, vWave));",
    "  vec3 color = base + highlightColor * shimmer;",
    "  gl_FragColor = vec4(color, 0.9);",
    "  #include <fog_fragment>",
    "}",
  ].join("\n");

  // Small animated Thames segment: vertex ripples + a moving specular-like shimmer band.
  LDN.River = function (THREE, opts) {
    opts = opts || {};
    var length = opts.length || 46;
    var width = opts.width || 9;
    var geo = new THREE.PlaneGeometry(length, width, 40, 10);
    this.uniforms = {
      time: { value: 0 },
      waterColor: { value: new THREE.Color(0x2f8fae) },
      waterColorDeep: { value: new THREE.Color(0x1b5a72) },
      highlightColor: { value: new THREE.Color(0xe8fbff) },
    };
    var mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: RIVER_VERTEX,
      fragmentShader: RIVER_FRAGMENT,
      transparent: true,
      fog: true,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.rotation.x = -Math.PI / 2;
  };

  LDN.River.prototype.update = function (dt, elapsed) {
    this.uniforms.time.value = elapsed;
  };
})(window.LDN);
