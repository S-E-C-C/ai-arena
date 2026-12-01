/* ============================================================================
 * world.js — every piece of geometry in the scene
 *
 *   SkyDome          gradient sky + sun/moon bloom (custom shader)
 *   CelestialBodies  sun & moon discs with glow sprites
 *   StarField        twinkling stars (custom shader points)
 *   ShootingStars    rare streaks across the night sky
 *   CloudBank        cartoon puff clouds drifting around the island
 *   CloudSea         the "sea of clouds" far below + distant mountain ring
 *   Island           the floating rock, grass, plaza, pond, waterfall
 *   TokyoTower       instanced lattice tower (the centrepiece)
 *   MtFuji / ToriiGate / Pagoda / Village / StoneLanterns / Forest  (landmarks)
 *   World            assembles everything and distributes the day/night state
 *
 * Every class exposes `group` and optionally `update(dt, elapsed)`.
 * Objects that react to the day/night cycle register themselves through the
 * small `ctx` helper (ctx.glow / ctx.light / ctx.halo), so DayNightCycle never
 * needs to know what exists in the scene.
 * ========================================================================== */
(function () {
  'use strict';

  var TI = window.TI;
  var U = TI.util, C = TI.C;

  var UP = null;            // lazily created THREE constants
  function up() { return UP || (UP = new THREE.Vector3(0, 1, 0)); }

  /* ======================================================================
   *  SKY DOME
   * ==================================================================== */
  TI.SkyDome = function () {
    this.uniforms = {
      topColor:    { value: new THREE.Color(0x2b7fd4) },
      midColor:    { value: new THREE.Color(0x74c2f0) },
      botColor:    { value: new THREE.Color(0xcbeeff) },
      sunColor:    { value: new THREE.Color(0xfff4d8) },
      sunDir:      { value: new THREE.Vector3(0, 1, 0) },
      sunGlow:     { value: 0.6 },
      moonColor:   { value: new THREE.Color(0xbfd4ff) },
      moonDir:     { value: new THREE.Vector3(0, -1, 0) },
      moonGlow:    { value: 0.0 }
    };

    var mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 topColor, midColor, botColor, sunColor, moonColor;',
        'uniform vec3 sunDir, moonDir;',
        'uniform float sunGlow, moonGlow;',
        'varying vec3 vDir;',
        'void main() {',
        '  vec3 d = normalize(vDir);',
        '  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);',
        /* two stage vertical gradient: horizon -> middle -> zenith */
        '  vec3 col = mix(botColor, midColor, smoothstep(0.40, 0.53, h));',
        '  col = mix(col, topColor, smoothstep(0.52, 0.95, h));',
        /* sun: a tight disc-ish core plus a very wide atmospheric bloom */
        '  float sd = max(dot(d, sunDir), 0.0);',
        '  col += sunColor * (pow(sd, 48.0) * 1.35 + pow(sd, 5.0) * 0.30) * sunGlow;',
        /* moon halo */
        '  float md = max(dot(d, moonDir), 0.0);',
        '  col += moonColor * (pow(md, 110.0) * 0.85 + pow(md, 12.0) * 0.10) * moonGlow;',
        /* subtle banding break so large gradients do not posterise */
        '  col += (fract(sin(dot(d.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.004;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 16), mat);
    this.mesh.frustumCulled = false;
    this.group = this.mesh;
  };
  TI.SkyDome.prototype.apply = function (st) {
    var u = this.uniforms;
    u.topColor.value.copy(st.top);
    u.midColor.value.copy(st.mid);
    u.botColor.value.copy(st.bot);
    u.sunColor.value.copy(st.sunCol);
    u.sunDir.value.copy(st.sunDir);
    u.sunGlow.value = st.glow;
    u.moonDir.value.copy(st.moonDir);
    u.moonGlow.value = st.moonGlow;
  };

  /* ======================================================================
   *  SUN + MOON
   * ==================================================================== */
  TI.CelestialBodies = function () {
    this.group = new THREE.Group();
    this.dist = 420;

    /* --- sun --- */
    this.sunMat = new THREE.MeshBasicMaterial({ color: 0xfff6d0, fog: false, transparent: true });
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 14), this.sunMat);
    this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TI.tex.glow(), color: 0xffd79a, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    this.sunGlow.scale.set(130, 130, 1);
    this.group.add(this.sun, this.sunGlow);

    /* --- moon --- */
    this.moonMat = new THREE.MeshBasicMaterial({
      map: TI.tex.moon(), color: 0xffffff, fog: false, transparent: true
    });
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(6.4, 20, 14), this.moonMat);
    this.moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TI.tex.glow(), color: 0xaecdff, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    this.moonGlow.scale.set(70, 70, 1);
    this.group.add(this.moon, this.moonGlow);
  };
  TI.CelestialBodies.prototype.apply = function (st) {
    var d = this.dist;
    this.sun.position.copy(st.sunDir).multiplyScalar(d);
    this.sunGlow.position.copy(this.sun.position);
    this.moon.position.copy(st.moonDir).multiplyScalar(d);
    this.moonGlow.position.copy(this.moon.position);

    /* fade each body out while it sits below the horizon */
    var sv = U.smoothstep(-0.12, 0.06, st.sunDir.y);
    var mv = U.smoothstep(-0.12, 0.06, st.moonDir.y);
    this.sunMat.opacity = sv;
    this.sunGlow.material.opacity = sv * (0.45 + 0.55 * st.glow * 0.6);
    this.sunGlow.scale.setScalar(110 + 70 * (1 - U.smoothstep(0.0, 0.45, st.sunDir.y)));
    this.moonMat.opacity = mv;
    this.moonGlow.material.opacity = mv * 0.75;
    this.sun.visible = sv > 0.01;
    this.sunGlow.visible = this.sun.visible;
    this.moon.visible = mv > 0.01;
    this.moonGlow.visible = this.moon.visible;
    this.moon.rotation.y += 0.0004;
  };

  /* ======================================================================
   *  STAR FIELD  (custom shader points, each star twinkles on its own phase)
   * ==================================================================== */
  TI.StarField = function (count) {
    count = count || 900;
    var pos = new Float32Array(count * 3);
    var siz = new Float32Array(count);
    var pha = new Float32Array(count);
    var rnd = U.seeded(99);
    var i, u, v, th, ph, r = 480;
    for (i = 0; i < count; i++) {
      /* uniform on a sphere, biased to the upper hemisphere */
      u = rnd(); v = rnd() * 0.82 + 0.18;
      th = u * U.TAU;
      ph = Math.acos(1 - v);
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
      pos[i * 3 + 1] = Math.cos(ph) * r + 40;        /* mostly above the horizon */
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
      siz[i] = 1.1 + rnd() * rnd() * 4.2;
      pha[i] = rnd() * U.TAU;
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1));

    this.uniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uScale: { value: 300 }
    };
    var mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: [
        'attribute float aSize; attribute float aPhase;',
        'uniform float uTime, uScale, uOpacity;',
        'varying float vA;',
        'void main() {',
        '  float tw = 0.55 + 0.45 * sin(uTime * 1.7 + aPhase * 3.1);',
        '  vA = uOpacity * (0.45 + 0.55 * tw);',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_PointSize = aSize * (0.7 + 0.5 * tw) * (uScale / max(-mv.z, 1.0));',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying float vA;',
        'void main() {',
        '  float d = length(gl_PointCoord - 0.5);',
        '  float a = smoothstep(0.5, 0.06, d) * vA;',
        '  if (a < 0.01) discard;',
        '  gl_FragColor = vec4(vec3(1.0, 0.97, 0.92), a);',
        '}'
      ].join('\n')
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.group = this.points;
  };
  TI.StarField.prototype.update = function (dt, elapsed) {
    this.uniforms.uTime.value = elapsed;
    this.points.rotation.y = elapsed * 0.004;           /* slow celestial drift */
  };
  TI.StarField.prototype.apply = function (st) {
    this.uniforms.uOpacity.value = st.star;
    this.points.visible = st.star > 0.01;
  };
  TI.StarField.prototype.setPixelRatio = function (pr) {
    this.uniforms.uScale.value = 300 * pr;
  };

  /* ======================================================================
   *  SHOOTING STARS — one cheap stretched sprite, re-used forever
   * ==================================================================== */
  TI.ShootingStars = function () {
    this.mat = new THREE.SpriteMaterial({
      map: TI.tex.glow(), color: 0xffffff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.visible = false;
    this.group = this.sprite;
    this.timer = U.rand(3, 8);
    this.life = -1;
    this.from = new THREE.Vector3();
    this.to = new THREE.Vector3();
  };
  TI.ShootingStars.prototype.update = function (dt, elapsed, night) {
    if (this.life >= 0) {
      this.life += dt;
      var k = this.life / 1.05;
      if (k >= 1) { this.life = -1; this.sprite.visible = false; return; }
      this.sprite.position.lerpVectors(this.from, this.to, k);
      this.mat.opacity = Math.sin(k * Math.PI) * 0.95 * night;
      return;
    }
    if (night < 0.55) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = U.rand(4.5, 13);
    /* pick a random high arc across the sky */
    var a = U.rand(0, U.TAU), b = a + U.rand(0.5, 1.2);
    var r = 330;
    this.from.set(Math.cos(a) * r, U.rand(120, 260), Math.sin(a) * r);
    this.to.set(Math.cos(b) * r, U.rand(40, 130), Math.sin(b) * r);
    this.sprite.scale.set(46, 2.6, 1);
    this.mat.rotation = Math.atan2(this.to.y - this.from.y, 40);
    this.life = 0;
    this.sprite.visible = true;
  };

  /* ======================================================================
   *  CLOUD BANK — cartoon puffs made of low-poly spheres, all instanced
   *  into a single draw call. Each "cloud" owns a slice of the instances.
   * ==================================================================== */
  TI.CloudBank = function (opts) {
    var o = opts || {};
    var clouds = o.clouds || 14;
    var rnd = U.seeded(o.seed || 4242);
    var puffsPer = 5;
    var max = clouds * puffsPer;

    this.mat = TI.mat.toon({ color: 0xffffff, flatShading: true, steps: 3 });
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), this.mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.group = this.mesh;

    /* per-cloud orbit parameters + per-puff local offsets */
    this.clouds = [];
    this.offsets = new Float32Array(max * 3);
    this.scales = new Float32Array(max * 3);
    var i, j, k, s;
    for (i = 0; i < clouds; i++) {
      this.clouds.push({
        angle: rnd() * U.TAU,
        radius: o.rMin + rnd() * (o.rMax - o.rMin),
        y: o.yMin + rnd() * (o.yMax - o.yMin),
        speed: (0.012 + rnd() * 0.03) * (rnd() < 0.5 ? -1 : 1),
        scale: 2.4 + rnd() * 3.4,
        bob: rnd() * U.TAU
      });
      for (j = 0; j < puffsPer; j++) {
        k = (i * puffsPer + j) * 3;
        s = 0.55 + rnd() * 0.65;
        this.offsets[k] = (j - (puffsPer - 1) / 2) * 0.95 + (rnd() - 0.5) * 0.4;
        this.offsets[k + 1] = (rnd() - 0.5) * 0.35 + (j === 2 ? 0.3 : 0);
        this.offsets[k + 2] = (rnd() - 0.5) * 0.7;
        this.scales[k] = s * (1.1 - Math.abs(j - 2) * 0.16);
        this.scales[k + 1] = s * 0.78;
        this.scales[k + 2] = s;
      }
    }
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this.puffsPer = puffsPer;
  };
  TI.CloudBank.prototype.update = function (dt, elapsed) {
    var m = this._m, p = this._p, q = this._q, s = this._s;
    var i, j, idx, k, c, cs, cos, sin;
    for (i = 0; i < this.clouds.length; i++) {
      c = this.clouds[i];
      c.angle += c.speed * dt;
      cos = Math.cos(c.angle); sin = Math.sin(c.angle);
      cs = c.scale;
      for (j = 0; j < this.puffsPer; j++) {
        idx = i * this.puffsPer + j;
        k = idx * 3;
        /* puff offsets are laid out along the cloud's tangent direction */
        p.set(
          cos * c.radius - sin * this.offsets[k] * cs,
          c.y + this.offsets[k + 1] * cs + Math.sin(elapsed * 0.35 + c.bob) * 0.6,
          sin * c.radius + cos * this.offsets[k] * cs + this.offsets[k + 2] * cs
        );
        s.set(this.scales[k] * cs, this.scales[k + 1] * cs, this.scales[k + 2] * cs);
        m.compose(p, q, s);
        this.mesh.setMatrixAt(idx, m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  };
  TI.CloudBank.prototype.apply = function (st) { this.mat.color.copy(st.cloud); };

  /* ======================================================================
   *  CLOUD SEA + DISTANT MOUNTAINS (far background, unlit, hand tinted)
   * ==================================================================== */
  TI.CloudSea = function () {
    this.group = new THREE.Group();

    /* two layered cloud sheets give parallax to the void below the island */
    this.sheets = [];
    /* radii stay inside the sky dome (520) so the sheets never poke through */
    var cfg = [{ y: -34, r: 320, rep: 4, op: 0.92 }, { y: -62, r: 460, rep: 7, op: 0.6 }];
    var self = this;
    cfg.forEach(function (c, i) {
      var tex = TI.tex.clouds().clone();
      tex.needsUpdate = true;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(c.rep, c.rep);
      var mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, opacity: c.op, depthWrite: false,
        side: THREE.DoubleSide, fog: false, color: 0xffffff
      });
      var mesh = new THREE.Mesh(new THREE.CircleGeometry(c.r, 48), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = c.y;
      mesh.renderOrder = -5 + i;
      self.group.add(mesh);
      self.sheets.push({ mesh: mesh, mat: mat, tex: tex, dir: i ? -1 : 1 });
    });

    /* fluffy rim puffs so the sheet edge is not a visible straight line */
    var rnd = U.seeded(77), i, m = new THREE.Matrix4(), p = new THREE.Vector3(),
        q = new THREE.Quaternion(), s = new THREE.Vector3(), a, r;
    this.puffMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    this.puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), this.puffMat, 46);
    for (i = 0; i < 46; i++) {
      a = rnd() * U.TAU;
      r = 60 + rnd() * 240;
      p.set(Math.cos(a) * r, -30 - rnd() * 26, Math.sin(a) * r);
      s.setScalar(10 + rnd() * 26);
      s.y *= 0.45;
      m.compose(p, q, s);
      this.puffs.setMatrixAt(i, m);
    }
    this.puffs.frustumCulled = false;
    this.group.add(this.puffs);

    /* ring of distant mountains sitting on the cloud sea */
    this.mtnMat = new THREE.MeshBasicMaterial({ color: 0x7fa8cf, fog: false });
    var N = 30;
    this.mountains = new THREE.InstancedMesh(TI.geo.pyramid(1, 1, 0.02), this.mtnMat, N);
    for (i = 0; i < N; i++) {
      a = (i / N) * U.TAU + rnd() * 0.12;
      r = 240 + rnd() * 130;
      p.set(Math.cos(a) * r, -32, Math.sin(a) * r);
      s.set(26 + rnd() * 40, 34 + rnd() * 76, 26 + rnd() * 40);
      p.y += s.y * 0.5;
      m.compose(p, q, s);
      this.mountains.setMatrixAt(i, m);
    }
    this.mountains.frustumCulled = false;
    this.group.add(this.mountains);
  };
  TI.CloudSea.prototype.update = function (dt) {
    for (var i = 0; i < this.sheets.length; i++) {
      var sh = this.sheets[i];
      sh.tex.offset.x += dt * 0.0045 * sh.dir;
      sh.tex.offset.y += dt * 0.0022;
    }
  };
  TI.CloudSea.prototype.apply = function (st) {
    this.mtnMat.color.copy(st.mtn);
    this.puffMat.color.copy(st.cloud).multiplyScalar(0.94);
    for (var i = 0; i < this.sheets.length; i++) this.sheets[i].mat.color.copy(st.cloud);
  };

  /* ======================================================================
   *  ISLAND — floating rock, grass deck, plaza, pond, waterfall
   * ==================================================================== */
  var R_ISLAND = 17;

  /** silhouette wobble so the island is not a perfect circle */
  function rimNoise(th) {
    return 1 + 0.065 * Math.sin(th * 3 + 0.4) + 0.042 * Math.sin(th * 5 + 2.1) +
           0.026 * Math.sin(th * 8 - 1.0);
  }
  TI.rimNoise = rimNoise;
  TI.R_ISLAND = R_ISLAND;

  TI.Island = function (ctx) {
    this.group = new THREE.Group();
    this.radius = R_ISLAND;
    var g, mesh;

    /* ---------- grass deck ---------- */
    g = new THREE.CylinderGeometry(R_ISLAND, R_ISLAND * 0.985, 1.5, 54, 1);
    g.translate(0, -0.75, 0);
    TI.geo.deform(g, function (x, y, z) {
      var th = Math.atan2(z, x), f = rimNoise(th);
      return [x * f, y, z * f];
    });
    TI.geo.paint(g, function (x, y, z) {
      var r = Math.sqrt(x * x + z * z) / R_ISLAND;
      if (y < -0.2) return C.grassDark;                       /* the side band */
      var n = 0.5 + 0.5 * Math.sin(x * 0.55) * Math.cos(z * 0.5);
      var col = new THREE.Color(C.grass).lerp(new THREE.Color(C.grassAlt), n);
      return col.lerp(new THREE.Color(C.grassDark), U.smoothstep(0.82, 1.0, r) * 0.55);
    });
    this.grass = new THREE.Mesh(g, TI.mat.toon({ vertexColors: true, steps: 3 }));
    /* the deck only receives shadows — letting this big disc cast onto itself
       would only produce shadow acne at grazing sun angles */
    this.grass.receiveShadow = true;
    this.group.add(this.grass);

    /* ---------- rocky underside (craggy inverted cone) ---------- */
    var H = 14.5;
    g = new THREE.CylinderGeometry(R_ISLAND * 0.985, 0.7, H, 54, 7, true);
    TI.geo.deform(g, function (x, y, z) {
      var u = (H / 2 - y) / H;                                 /* 0 top → 1 tip */
      var th = Math.atan2(z, x);
      var cur = Math.sqrt(x * x + z * z) || 1e-4;
      /* concave taper + horizontal rock ledges */
      var want = R_ISLAND * 0.985 * Math.pow(1 - u, 0.58) *
                 (0.93 + 0.13 * Math.sin(u * 9.5 + th * 2)) * rimNoise(th);
      var f = Math.max(want, 0.25) / cur;
      return [x * f, y + Math.sin(th * 3.5 + u * 7) * 0.45 * (1 - u * 0.5), z * f];
    });
    TI.geo.paint(g, function (x, y, z) {
      var u = U.clamp((H / 2 - y) / H, 0, 1);
      var c = new THREE.Color(C.rockTop).lerp(new THREE.Color(C.rockDeep),
              U.smoothstep(0.0, 0.85, u));
      var n = 0.5 + 0.5 * Math.sin(x * 1.1 + z * 0.9);
      return c.multiplyScalar(0.88 + 0.22 * n);
    });
    g.translate(0, -1.5 - H / 2, 0);
    this.rock = new THREE.Mesh(g, TI.mat.toon({
      vertexColors: true, flatShading: true, steps: 3
    }));
    this.rock.receiveShadow = true;
    this.group.add(this.rock);

    /* ---------- soft grass hills ---------- */
    var hills = [[-7.5, -5.5, 3.2], [6.0, -9.0, 2.6], [12.0, 3.0, 2.2], [-6.5, 11.0, 2.4]];
    var hillMat = TI.mat.toon({ color: C.grass, flatShading: true, steps: 3 });
    hills.forEach(function (h) {
      var m = new THREE.Mesh(new THREE.IcosahedronGeometry(h[2], 1), hillMat);
      m.position.set(h[0], -0.25, h[1]);
      m.scale.set(1, 0.34, 1);
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
    }, this);

    /* ---------- stone plaza under the tower ---------- */
    var plazaMat = TI.mat.toon({ color: C.stone, steps: 3 });
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(5.9, 6.1, 0.34, 28), plazaMat);
    mesh.position.y = 0.04;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    mesh = new THREE.Mesh(new THREE.TorusGeometry(5.95, 0.17, 6, 30),
                          TI.mat.toon({ color: C.stoneDark, steps: 3 }));
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = 0.2;
    this.group.add(mesh);

    /* ---------- pond ---------- */
    this.pond = new THREE.Vector3(-12.1, 0, 1.4);
    var waterMat = TI.mat.toon({
      color: C.water, transparent: true, opacity: 0.92, steps: 4,
      emissive: new THREE.Color(0x0a2a3a), emissiveIntensity: 0.25
    });
    this.waterMat = waterMat;
    mesh = new THREE.Mesh(new THREE.CircleGeometry(2.6, 26), waterMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(this.pond.x, 0.12, this.pond.z);
    this.group.add(mesh);
    /* pond rim stones */
    var rimStones = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.42, 0), TI.mat.toon({ color: C.stoneDark, flatShading: true }), 16);
    var mm = new THREE.Matrix4(), pp = new THREE.Vector3(), qq = new THREE.Quaternion(),
        ss = new THREE.Vector3(), i, a;
    for (i = 0; i < 16; i++) {
      a = (i / 16) * U.TAU;
      pp.set(this.pond.x + Math.cos(a) * 2.7, 0.1, this.pond.z + Math.sin(a) * 2.7);
      qq.setFromAxisAngle(up(), a);
      ss.set(1 + Math.sin(i) * 0.3, 0.7, 1 + Math.cos(i * 2) * 0.3);
      mm.compose(pp, qq, ss);
      rimStones.setMatrixAt(i, mm);
    }
    rimStones.castShadow = true;
    this.group.add(rimStones);

    /* ripple rings on the pond */
    this.ripples = [];
    var rippleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false
    });
    for (i = 0; i < 2; i++) {
      var rg = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.95, 24), rippleMat.clone());
      rg.rotation.x = -Math.PI / 2;
      rg.position.set(this.pond.x, 0.15, this.pond.z);
      this.group.add(rg);
      this.ripples.push({ mesh: rg, t: i * 1.1 });
    }

    /* ---------- waterfall spilling over the rim ---------- */
    this.waterfall = new THREE.Group();
    var fallTex = TI.tex.streak().clone();
    fallTex.needsUpdate = true;
    fallTex.wrapS = fallTex.wrapT = THREE.RepeatWrapping;
    fallTex.repeat.set(1, 3);
    this.fallTex = fallTex;
    var fallMat = new THREE.MeshBasicMaterial({
      map: fallTex, color: 0xcdf3ff, transparent: true, opacity: 0.78,
      depthWrite: false, side: THREE.DoubleSide
    });
    this.fallMat = fallMat;
    var fg = new THREE.PlaneGeometry(2.6, 16, 1, 1);
    /* two crossed quads so the fall is readable from every camera angle */
    var f1 = new THREE.Mesh(fg, fallMat);
    var f2 = new THREE.Mesh(fg, fallMat);
    f2.rotation.y = Math.PI / 2;
    this.waterfall.add(f1, f2);
    var ang = Math.atan2(this.pond.z, this.pond.x);
    var rr = R_ISLAND * rimNoise(ang) * 0.97;
    this.waterfall.position.set(Math.cos(ang) * rr, -7.4, Math.sin(ang) * rr);
    this.group.add(this.waterfall);
    /* lip of water at the rim */
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.5, 12), waterMat);
    mesh.position.set(Math.cos(ang) * (rr - 0.9), 0.1, Math.sin(ang) * (rr - 0.9));
    this.group.add(mesh);

    /* mist at the bottom of the waterfall */
    var mistCount = 90, mp = new Float32Array(mistCount * 3);
    this.mistData = [];
    for (i = 0; i < mistCount; i++) {
      this.mistData.push({ a: U.rand(0, U.TAU), r: U.rand(0.2, 3.2), y: U.rand(-16.5, -12), v: U.rand(0.5, 1.6) });
      mp[i * 3] = 0; mp[i * 3 + 1] = 0; mp[i * 3 + 2] = 0;
    }
    var mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    this.mistMat = new THREE.PointsMaterial({
      map: TI.tex.glow(), color: 0xdff6ff, size: 2.6, transparent: true, opacity: 0.5,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    this.mist = new THREE.Points(mg, this.mistMat);
    this.mist.position.copy(this.waterfall.position);
    this.mist.position.y = 0;
    this.mist.frustumCulled = false;
    this.group.add(this.mist);

    /* ---------- rim rocks hiding the grass/rock seam ---------- */
    var rnd = U.seeded(2025);
    var rockMat = TI.mat.toon({ color: C.rockTop, flatShading: true, steps: 3 });
    var rimRocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), rockMat, 26);
    for (i = 0; i < 26; i++) {
      a = (i / 26) * U.TAU + rnd() * 0.1;
      var rad = R_ISLAND * rimNoise(a) * (0.95 + rnd() * 0.06);
      pp.set(Math.cos(a) * rad, -1.2 - rnd() * 0.9, Math.sin(a) * rad);
      qq.setFromAxisAngle(up(), rnd() * U.TAU);
      ss.set(0.7 + rnd() * 1.5, 0.6 + rnd() * 1.1, 0.7 + rnd() * 1.5);
      mm.compose(pp, qq, ss);
      rimRocks.setMatrixAt(i, mm);
    }
    rimRocks.castShadow = true;
    this.group.add(rimRocks);

    /* ---------- grass tufts (cheap surface detail, 1 draw call) ---------- */
    var tufts = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.16, 0.6, 4, 1), TI.mat.toon({ color: C.grassDark, steps: 3 }), 120);
    for (i = 0; i < 120; i++) {
      a = rnd() * U.TAU;
      var rr2 = 6.4 + rnd() * 9.6;
      pp.set(Math.cos(a) * rr2, 0.2, Math.sin(a) * rr2);
      qq.setFromAxisAngle(up(), rnd() * U.TAU);
      ss.set(1, 0.7 + rnd() * 0.8, 1);
      mm.compose(pp, qq, ss);
      tufts.setMatrixAt(i, mm);
    }
    this.group.add(tufts);

    /* ---------- fallen maple leaves lying on the deck (1 draw call) ----------
       This static carpet complements the dynamic MapleLeafSystem: it gives the
       island its autumn ground tone without simulating thousands of particles. */
    var FALLEN = 170;
    var leafMat = TI.mat.toon({
      map: TI.tex.leaf(), side: THREE.DoubleSide, alphaTest: 0.45, steps: 3
    });
    this.fallenMat = leafMat;
    var fallen = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), leafMat, FALLEN);
    var lc = new THREE.Color(), eu = new THREE.Euler();
    for (i = 0; i < FALLEN; i++) {
      a = rnd() * U.TAU;
      var fr = 2.2 + Math.sqrt(rnd()) * 12.4;
      pp.set(Math.cos(a) * fr, 0.235 + rnd() * 0.05, Math.sin(a) * fr);
      /* lay the quad flat, then spin it around the up axis */
      qq.setFromEuler(eu.set(-Math.PI / 2, rnd() * U.TAU, (rnd() - 0.5) * 0.25));
      ss.setScalar(0.4 + rnd() * 0.5);
      mm.compose(pp, qq, ss);
      fallen.setMatrixAt(i, mm);
      lc.setHex(C.leafTints[(rnd() * C.leafTints.length) | 0]);
      lc.offsetHSL(0, (rnd() - 0.5) * 0.1, -0.06 + (rnd() - 0.5) * 0.12);
      fallen.setColorAt(i, lc);
    }
    if (fallen.instanceColor) fallen.instanceColor.needsUpdate = true;
    fallen.receiveShadow = true;
    this.group.add(fallen);
    this.fallen = fallen;

    /* ---------- small rocks orbiting beneath the island ---------- */
    this.orbitRocks = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0), rockMat, 18);
    this.orbitRocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.orbitData = [];
    for (i = 0; i < 18; i++) {
      this.orbitData.push({
        a: rnd() * U.TAU, r: 19 + rnd() * 15, y: -3 - rnd() * 15,
        s: 0.45 + rnd() * 1.7, sp: (0.05 + rnd() * 0.12) * (rnd() < 0.5 ? -1 : 1),
        spin: rnd() * U.TAU, spinSp: (rnd() - 0.5) * 0.5, bob: rnd() * U.TAU
      });
    }
    this.orbitRocks.castShadow = true;
    this.orbitRocks.frustumCulled = false;
    this.group.add(this.orbitRocks);

    this._m = mm; this._p = pp; this._q = qq; this._s = ss;
  };

  TI.Island.prototype.update = function (dt, elapsed) {
    var i, d, m = this._m, p = this._p, q = this._q, s = this._s;

    /* orbiting rocks */
    for (i = 0; i < this.orbitData.length; i++) {
      d = this.orbitData[i];
      d.a += d.sp * dt;
      d.spin += d.spinSp * dt;
      p.set(Math.cos(d.a) * d.r, d.y + Math.sin(elapsed * 0.5 + d.bob) * 0.7, Math.sin(d.a) * d.r);
      q.setFromAxisAngle(up(), d.spin);
      s.setScalar(d.s);
      m.compose(p, q, s);
      this.orbitRocks.setMatrixAt(i, m);
    }
    this.orbitRocks.instanceMatrix.needsUpdate = true;

    /* waterfall texture scroll + ripple rings */
    this.fallTex.offset.y -= dt * 0.75;
    for (i = 0; i < this.ripples.length; i++) {
      var rp = this.ripples[i];
      rp.t += dt * 0.45;
      if (rp.t > 1) rp.t -= 1;
      rp.mesh.scale.setScalar(0.6 + rp.t * 2.4);
      rp.mesh.material.opacity = (1 - rp.t) * 0.35;
    }

    /* mist: particles rise and fade near the foot of the waterfall */
    var pos = this.mist.geometry.attributes.position;
    for (i = 0; i < this.mistData.length; i++) {
      d = this.mistData[i];
      d.y += d.v * dt;
      if (d.y > -8.5) { d.y = -17; d.a = U.rand(0, U.TAU); d.r = U.rand(0.2, 3.2); }
      pos.setXYZ(i, Math.cos(d.a) * d.r, d.y, Math.sin(d.a) * d.r);
    }
    pos.needsUpdate = true;
  };

  /* ======================================================================
   *  TOKYO TOWER — lattice built from instanced struts (2 draw calls)
   * ==================================================================== */
  TI.TokyoTower = function (ctx) {
    this.group = new THREE.Group();
    var H1 = 8.8, H2 = 14.2, TOP = 19.4;
    var W0 = 3.35, W1 = 0.95, W2 = 0.5;
    this.height = TOP;

    /* half-width of the leg envelope at height y (concave flare like the real tower) */
    function widthAt(y) {
      if (y <= H1) {
        var u = y / H1;
        return W1 + (W0 - W1) * Math.pow(1 - u, 1.65);
      }
      var v = (y - H1) / (H2 - H1);
      return W1 + (W2 - W1) * v;
    }

    /* sampled heights — closer together near the base, like the real lattice */
    var lower = [0, 0.05, 0.12, 0.215, 0.33, 0.47, 0.63, 0.81, 1].map(function (u) { return u * H1; });
    var upper = [0.25, 0.5, 0.75, 1].map(function (v) { return H1 + v * (H2 - H1); });
    var levels = lower.concat(upper);

    var legMat = TI.mat.toon({ color: 0xffffff, steps: 3, flatShading: true });
    var braceMat = TI.mat.toon({ color: 0xffffff, steps: 3, flatShading: true });
    this.legMat = legMat;
    this.braceMat = braceMat;

    var strutGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    var legs = new THREE.InstancedMesh(strutGeo, legMat, 96);
    var braces = new THREE.InstancedMesh(strutGeo, braceMat, 260);
    var li = 0, bi = 0;

    var m = new THREE.Matrix4(), q = new THREE.Quaternion(), mid = new THREE.Vector3(),
        dir = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    var a = new THREE.Vector3(), b = new THREE.Vector3();

    /* place one strut between two points as an instance of the unit cylinder */
    function strut(mesh, i, p0, p1, thick, hex) {
      dir.subVectors(p1, p0);
      var len = dir.length();
      if (len < 1e-5) return;
      mid.addVectors(p0, p1).multiplyScalar(0.5);
      q.setFromUnitVectors(up(), dir.normalize());
      sc.set(thick, len, thick);
      m.compose(mid, q, sc);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, col.setHex(hex));
    }

    /* corner position of leg `k` (0..3) at height y */
    var CS = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    function corner(k, y, v) {
      var w = widthAt(y);
      return v.set(CS[k][0] * w, y, CS[k][1] * w);
    }

    var i, k, y0, y1, t0 = new THREE.Vector3(), t1 = new THREE.Vector3(),
        u0 = new THREE.Vector3(), u1 = new THREE.Vector3();
    /* colour fades from orange at the base to white near the top (the real
       tower is painted in alternating international-orange / white bands) */
    function bandColor(y) {
      var u = U.clamp(y / H2, 0, 1);
      return new THREE.Color(C.towerOrange).lerp(new THREE.Color(C.towerLight), u * 0.75).getHex();
    }

    for (i = 0; i < levels.length - 1; i++) {
      y0 = levels[i]; y1 = levels[i + 1];
      var thickLeg = U.lerp(0.17, 0.085, y0 / H2);
      var thickBr = thickLeg * 0.52;
      for (k = 0; k < 4; k++) {
        corner(k, y0, t0); corner(k, y1, t1);
        strut(legs, li++, t0, t1, thickLeg, bandColor(y0));          /* leg */
        corner((k + 1) % 4, y0, u0); corner((k + 1) % 4, y1, u1);
        strut(braces, bi++, t1, u1, thickBr, bandColor(y1));         /* horizontal tie */
        strut(braces, bi++, t0, u1, thickBr * 0.9, bandColor(y0));   /* X brace */
        strut(braces, bi++, u0, t1, thickBr * 0.9, bandColor(y0));
      }
      /* ground level ties */
      if (i === 0) {
        for (k = 0; k < 4; k++) {
          corner(k, y0, t0); corner((k + 1) % 4, y0, u0);
          strut(braces, bi++, t0, u0, thickBr, bandColor(0));
        }
      }
    }
    legs.count = li; braces.count = bi;
    legs.instanceMatrix.needsUpdate = braces.instanceMatrix.needsUpdate = true;
    if (legs.instanceColor) legs.instanceColor.needsUpdate = true;
    if (braces.instanceColor) braces.instanceColor.needsUpdate = true;
    legs.castShadow = braces.castShadow = true;
    this.group.add(legs, braces);
    this.strutCount = li + bi;

    /* ---------- base building (Foot Town) ---------- */
    var wallMat = TI.mat.toon({ color: C.towerDeck, steps: 3 });
    var winMat = TI.mat.toon({
      color: 0x2b3448, emissive: new THREE.Color(C.windowWarm), emissiveIntensity: 0, steps: 3
    });
    this.winMat = winMat;
    /* kept narrower than the leg envelope so the four legs stay outside it */
    var base = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.1, 4.6), wallMat);
    base.position.y = 1.05;
    base.castShadow = true; base.receiveShadow = true;
    this.group.add(base);
    [0.72, 1.52].forEach(function (y) {
      var band = new THREE.Mesh(new THREE.BoxGeometry(4.68, 0.42, 4.68), winMat);
      band.position.y = y;
      this.group.add(band);
    }, this);
    var roof = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.3, 5.0), TI.mat.toon({ color: C.stone, steps: 3 }));
    roof.position.y = 2.2;
    roof.castShadow = true;
    this.group.add(roof);

    /* ---------- main observatory ---------- */
    var deckMat = TI.mat.toon({ color: C.towerDeck, steps: 3 });
    var d1 = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.5, 1.15, 16), deckMat);
    d1.position.y = H1 + 0.1;
    d1.castShadow = true;
    this.group.add(d1);
    /* window ring deliberately wider than the deck body so it never z-fights */
    var d1w = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 0.44, 16), winMat);
    d1w.position.y = H1 + 0.2;
    this.group.add(d1w);
    var d1r = new THREE.Mesh(new THREE.CylinderGeometry(2.62, 2.62, 0.14, 16), TI.mat.toon({ color: C.towerOrange, steps: 3 }));
    d1r.position.y = H1 + 0.76;
    this.group.add(d1r);

    /* ---------- special observatory ---------- */
    var d2 = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.32, 0.8, 12), deckMat);
    d2.position.y = H2;
    d2.castShadow = true;
    this.group.add(d2);
    var d2w = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.36, 0.32, 12), winMat);
    d2w.position.y = H2 + 0.02;
    this.group.add(d2w);

    /* ---------- antenna mast with white bands ---------- */
    var mastMat = TI.mat.toon({ color: C.towerOrange, steps: 3 });
    this.mastMat = mastMat;
    var mast = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.3, TOP - H2, 8), mastMat);
    mast.position.y = (TOP + H2) / 2;
    mast.castShadow = true;
    this.group.add(mast);
    var whiteMat = TI.mat.toon({ color: C.towerWhite, steps: 3 });
    [0.22, 0.5, 0.78].forEach(function (u) {
      var r = U.lerp(0.3, 0.1, u) + 0.05;
      var band = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.3, 8), whiteMat);
      band.position.y = U.lerp(H2, TOP, u);
      this.group.add(band);
    }, this);

    /* ---------- blinking aviation beacon ---------- */
    this.beaconMat = new THREE.MeshBasicMaterial({ color: C.beacon });
    var beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), this.beaconMat);
    beacon.position.y = TOP + 0.1;
    this.group.add(beacon);
    this.beaconGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TI.tex.glow(), color: 0xff5a4a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    this.beaconGlow.scale.setScalar(3.2);
    this.beaconGlow.position.y = TOP + 0.1;
    this.group.add(this.beaconGlow);

    /* ---------- warm "light-up" halo around the lattice ---------- */
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: TI.tex.glow(), color: 0xff9a3c, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    }));
    this.halo.scale.set(16, 24, 1);
    this.halo.position.y = H1 * 0.75;
    this.group.add(this.halo);

    /* ---------- night registrations ---------- */
    ctx.glow(winMat, C.windowWarm, 1.0);
    ctx.glow(legMat, 0xff7a28, 0.60);
    ctx.glow(braceMat, 0xff8a38, 0.55);
    ctx.glow(mastMat, 0xff7a28, 0.5);
    ctx.glow(deckMat, 0xffb060, 0.35);
    ctx.halo(this.halo, 0.42);
    /* registered so it is only shown after dark; the blink itself is driven
       by TokyoTower.update(), which runs after World.apply() each frame */
    ctx.halo(this.beaconGlow, 0.9);

    var deckLight = new THREE.PointLight(0xffb067, 0, 30, 2);
    deckLight.position.set(0, H1 + 0.6, 0);
    this.group.add(deckLight);
    ctx.light(deckLight, 2.1);

    var topLight = new THREE.PointLight(0xff8a5a, 0, 16, 2);
    topLight.position.set(0, H2 + 1.5, 0);
    this.group.add(topLight);
    ctx.light(topLight, 0.9);
  };
  TI.TokyoTower.prototype.update = function (dt, elapsed, lamp) {
    /* beacon blinks roughly once per second once the lights are on */
    var blink = Math.pow(Math.max(0, Math.sin(elapsed * 2.6)), 6);
    this.beaconMat.color.setRGB(0.35 + 0.65 * blink, 0.07 + 0.1 * blink, 0.05);
    this.beaconGlow.material.opacity = 0.15 + 0.85 * blink * U.clamp(lamp + 0.25, 0, 1);
  };

  /* ======================================================================
   *  LANDMARK 1 — MT. FUJI (vertex-coloured snow line)
   * ==================================================================== */
  TI.MtFuji = function () {
    this.group = new THREE.Group();
    var R = 5.4, H = 6.6;
    var g = new THREE.ConeGeometry(R, H, 26, 5);
    g.translate(0, H / 2, 0);
    TI.geo.deform(g, function (x, y, z) {
      var th = Math.atan2(z, x);
      var f = 1 + 0.035 * Math.sin(th * 5 + 1.2) + 0.02 * Math.sin(th * 9);
      return [x * f, y, z * f];
    });
    /* snow cap: boundary height wobbles with the azimuth → natural snow line */
    TI.geo.paint(g, function (x, y, z) {
      var th = Math.atan2(z, x);
      var limit = 0.60 + 0.07 * Math.sin(th * 4 + 0.6) + 0.045 * Math.sin(th * 7);
      var k = U.smoothstep(limit - 0.06, limit + 0.06, y / H);
      var rock = new THREE.Color(C.fujiRock).lerp(new THREE.Color(C.fujiRockDk),
                 0.5 + 0.5 * Math.sin(th * 11));
      return rock.lerp(new THREE.Color(C.snow), k);
    });
    this.mesh = new THREE.Mesh(g, TI.mat.toon({
      vertexColors: true, flatShading: true, steps: 4
    }));
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);

    /* crater dimple at the summit */
    var crater = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.3, 10),
                                TI.mat.toon({ color: 0xd8dff0, flatShading: true, steps: 3 }));
    crater.position.y = H - 0.1;
    this.group.add(crater);

    /* conifers around the foot */
    var rnd = U.seeded(515);
    var pineMat = TI.mat.toon({ color: C.pineDark, flatShading: true, steps: 3 });
    var pines = new THREE.InstancedMesh(TI.geo.pyramid(0.75, 2.1), pineMat, 14);
    var m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(),
        s = new THREE.Vector3(), i, a, r;
    for (i = 0; i < 14; i++) {
      a = Math.PI * (0.1 + rnd() * 0.85) + Math.PI * 0.05;
      r = R * (0.84 + rnd() * 0.3);
      p.set(Math.cos(a) * r, 0.5, Math.sin(a) * r);
      q.setFromAxisAngle(up(), rnd() * U.TAU);
      s.setScalar(0.6 + rnd() * 0.75);
      m.compose(p, q, s);
      pines.setMatrixAt(i, m);
    }
    pines.castShadow = true;
    this.group.add(pines);
  };

  /* ======================================================================
   *  LANDMARK 2 — TORII GATE (鳥居)
   * ==================================================================== */
  TI.ToriiGate = function (ctx) {
    this.group = new THREE.Group();
    var redMat = TI.mat.toon({ color: C.toriiRed, steps: 3 });
    var darkMat = TI.mat.toon({ color: C.toriiDark, steps: 3 });
    this.redMat = redMat;
    var W = 1.95, Hp = 4.5, mesh, i;

    /* two slightly tapered pillars, leaning inwards like the real thing */
    for (i = -1; i <= 1; i += 2) {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, Hp, 12), redMat);
      mesh.position.set(i * W, Hp / 2, 0);
      mesh.rotation.z = -i * 0.025;
      mesh.castShadow = true;
      this.group.add(mesh);
      var foot = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.26, 10), darkMat);
      foot.position.set(i * W, 0.1, 0);
      this.group.add(foot);
    }
    /* nuki — lower horizontal beam */
    mesh = new THREE.Mesh(new THREE.BoxGeometry(W * 2 + 0.75, 0.3, 0.42), redMat);
    mesh.position.y = Hp * 0.74;
    mesh.castShadow = true;
    this.group.add(mesh);
    /* shimaki — second beam right under the roof */
    mesh = new THREE.Mesh(new THREE.BoxGeometry(W * 2 + 1.25, 0.26, 0.52), redMat);
    mesh.position.y = Hp + 0.12;
    this.group.add(mesh);
    /* kasagi — the curved top beam, approximated by three segments */
    var kas = [[0, 0, 0], [-1, 0.085, 0.05], [1, 0.085, -0.05]];
    kas.forEach(function (k, idx) {
      var len = idx === 0 ? W * 2 + 0.6 : 1.3;
      var seg = new THREE.Mesh(new THREE.BoxGeometry(len, 0.34, 0.66), darkMat);
      seg.position.set(k[0] * (W + 0.95), Hp + 0.48 + k[1], 0);
      seg.rotation.z = -k[0] * 0.14;
      seg.castShadow = true;
      this.group.add(seg);
    }, this);
    /* gakuzuka — small centre post */
    mesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.68, 0.34), darkMat);
    mesh.position.y = Hp * 0.74 + 0.5;
    this.group.add(mesh);

    /* stone steps in front of the gate */
    var stepMat = TI.mat.toon({ color: C.stone, steps: 3 });
    for (i = 0; i < 3; i++) {
      var st = new THREE.Mesh(new THREE.BoxGeometry(5.0 - i * 0.5, 0.22, 1.1), stepMat);
      st.position.set(0, 0.11 + i * 0.2, 1.6 + i * 1.0);
      st.receiveShadow = true;
      this.group.add(st);
    }

    /* two paper lanterns hanging from the gate (glow at night) */
    var lantMat = TI.mat.toon({
      color: 0xf6e8d2, emissive: new THREE.Color(C.lanternWarm), emissiveIntensity: 0, steps: 3
    });
    for (i = -1; i <= 1; i += 2) {
      var lan = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), lantMat);
      lan.scale.y = 1.25;
      lan.position.set(i * 1.0, Hp * 0.74 - 0.5, 0);
      this.group.add(lan);
      var cord = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 4), darkMat);
      cord.position.set(i * 1.0, Hp * 0.74 - 0.18, 0);
      this.group.add(cord);
    }
    ctx.glow(lantMat, C.lanternWarm, 1.3);
    ctx.glow(redMat, 0x8a1c10, 0.28);
  };

  /* ======================================================================
   *  LANDMARK 3 — FIVE-STORY PAGODA (五重塔)
   * ==================================================================== */
  TI.Pagoda = function (ctx) {
    this.group = new THREE.Group();
    var bodyMat = TI.mat.toon({ color: C.pagodaBody, steps: 3 });
    var roofMat = TI.mat.toon({ color: C.pagodaRoof, flatShading: true, steps: 3 });
    var roofMat2 = TI.mat.toon({ color: C.pagodaRoof2, flatShading: true, steps: 3 });
    var goldMat = TI.mat.toon({ color: C.gold, steps: 4 });
    var winMat = TI.mat.toon({
      color: 0x3a2a24, emissive: new THREE.Color(C.windowWarm), emissiveIntensity: 0, steps: 3
    });
    var woodMat = TI.mat.toon({ color: C.woodDark, steps: 3 });

    /* stone podium */
    var base = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.5, 5.0), TI.mat.toon({ color: C.stone, steps: 3 }));
    base.position.y = 0.25;
    base.receiveShadow = true;
    this.group.add(base);

    var tiers = 5, i, w, y, body, eave, roof;
    for (i = 0; i < tiers; i++) {
      w = 1.95 - i * 0.24;                       /* each storey is a bit smaller */
      y = 0.5 + i * 1.72;
      body = new THREE.Mesh(new THREE.BoxGeometry(w * 1.55, 1.1, w * 1.55), bodyMat);
      body.position.y = y + 0.55;
      body.castShadow = true;
      this.group.add(body);
      /* glowing shoji window band */
      var win = new THREE.Mesh(new THREE.BoxGeometry(w * 1.58, 0.4, w * 1.58), winMat);
      win.position.y = y + 0.62;
      this.group.add(win);
      /* eave plate + tent roof */
      eave = new THREE.Mesh(new THREE.CylinderGeometry(w * 1.5, w * 1.56, 0.14, 4), woodMat);
      eave.rotation.y = Math.PI / 4;
      eave.position.y = y + 1.14;
      this.group.add(eave);
      roof = new THREE.Mesh(TI.geo.pyramid(w * 1.52, 0.78, w * 0.25), i % 2 ? roofMat2 : roofMat);
      roof.position.y = y + 1.5;
      roof.castShadow = true;
      this.group.add(roof);
    }

    /* finial (sorin) */
    var top = 0.5 + tiers * 1.72;
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 1.9, 8), goldMat);
    pole.position.y = top + 0.75;
    this.group.add(pole);
    for (i = 0; i < 4; i++) {
      var ring = new THREE.Mesh(new THREE.TorusGeometry(0.17 - i * 0.025, 0.035, 4, 10), goldMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = top + 0.3 + i * 0.26;
      this.group.add(ring);
    }
    var ball = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), goldMat);
    ball.position.y = top + 1.75;
    this.group.add(ball);

    ctx.glow(winMat, C.windowWarm, 1.1);
    ctx.glow(goldMat, C.gold, 0.45);

    var light = new THREE.PointLight(0xffb878, 0, 18, 2);
    light.position.set(0, 4.5, 0);
    this.group.add(light);
    ctx.light(light, 1.15);
  };

  /* ======================================================================
   *  LANDMARK 4 — VILLAGE (machiya houses + shop lanterns)
   * ==================================================================== */
  TI.Village = function (ctx) {
    this.group = new THREE.Group();
    var wallMat = TI.mat.toon({ color: C.wall, steps: 3 });
    var roofMat = TI.mat.toon({ color: C.roofTile, flatShading: true, steps: 3 });
    var woodMat = TI.mat.toon({ color: C.wood, steps: 3 });
    var winMat = TI.mat.toon({
      color: 0x4a3b2c, emissive: new THREE.Color(C.windowWarm), emissiveIntensity: 0, steps: 3
    });
    var norenMat = TI.mat.toon({
      color: 0xd8452f, emissive: new THREE.Color(0xff6a3a), emissiveIntensity: 0, steps: 3
    });

    var houses = [
      { p: [5.4, 0, 9.0], r: -0.35, s: 1.0 },
      { p: [9.1, 0, 5.6], r: 0.62, s: 0.85 },
      { p: [1.2, 0, 11.3], r: 0.12, s: 0.92 }
    ];
    var self = this;
    houses.forEach(function (h) {
      var g = new THREE.Group();
      var W = 3.1, D = 2.5, Hh = 1.9;
      var body = new THREE.Mesh(new THREE.BoxGeometry(W, Hh, D), wallMat);
      body.position.y = Hh / 2;
      body.castShadow = true; body.receiveShadow = true;
      g.add(body);
      /* Gable roof via a triangular prism. TI.geo.gable(r, depth) returns a
         prism whose base edge is at local y = -r/2 and whose ridge is at +r,
         so with r = 1 the roof is 1.732 wide and 1.5 tall before scaling. */
      var rScale = (W + 0.45) / 1.732;             /* a little eave overhang */
      var roof = new THREE.Mesh(TI.geo.gable(1, D + 0.8), roofMat);
      roof.scale.set(rScale, 0.85, 1);
      roof.position.y = Hh + 0.5 * 0.85;           /* base edge exactly on the wall top */
      roof.castShadow = true;
      g.add(roof);
      /* ridge cap + corner posts */
      var ridge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.15, D + 0.9), roofMat);
      ridge.position.y = Hh + 0.85 * 1.5 - 0.03;
      g.add(ridge);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) {
        var post = new THREE.Mesh(new THREE.BoxGeometry(0.16, Hh, 0.16), woodMat);
        post.position.set(c[0] * W * 0.49, Hh / 2, c[1] * D * 0.49);
        g.add(post);
      });
      /* lit windows on the two long sides + a glowing doorway */
      [-1, 1].forEach(function (sgn) {
        var win = new THREE.Mesh(new THREE.BoxGeometry(W * 0.62, 0.72, 0.1), winMat);
        win.position.set(0, 1.12, sgn * (D / 2 + 0.03));
        g.add(win);
      });
      var door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.1), winMat);
      door.position.set(-W * 0.22, 0.55, D / 2 + 0.04);
      g.add(door);
      var noren = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.34, 0.06), norenMat);
      noren.position.set(-W * 0.22, 1.22, D / 2 + 0.08);
      g.add(noren);

      g.position.set(h.p[0], h.p[1], h.p[2]);
      g.rotation.y = h.r;
      g.scale.setScalar(h.s);
      self.group.add(g);
    });

    ctx.glow(winMat, C.windowWarm, 1.15);
    ctx.glow(norenMat, 0xff6a3a, 0.8);

    var light = new THREE.PointLight(0xffb878, 0, 16, 2);
    light.position.set(5.6, 2.4, 8.4);
    this.group.add(light);
    ctx.light(light, 1.0);
  };

  /* ======================================================================
   *  STONE LANTERNS (石燈籠) along the path — all instanced
   * ==================================================================== */
  TI.StoneLanterns = function (ctx, spots) {
    this.group = new THREE.Group();
    var n = spots.length;
    var stoneMat = TI.mat.toon({ color: C.stoneDark, flatShading: true, steps: 3 });
    var lightMat = TI.mat.toon({
      color: 0xf2e4c8, emissive: new THREE.Color(C.lanternWarm), emissiveIntensity: 0, steps: 3
    });

    var parts = [
      { g: new THREE.CylinderGeometry(0.34, 0.44, 0.22, 6), m: stoneMat, y: 0.11, s: 1 },
      { g: new THREE.CylinderGeometry(0.13, 0.16, 0.95, 6), m: stoneMat, y: 0.7, s: 1 },
      { g: new THREE.CylinderGeometry(0.3, 0.26, 0.42, 6), m: lightMat, y: 1.38, s: 1 },
      { g: TI.geo.pyramid(0.46, 0.34), m: stoneMat, y: 1.72, s: 1 }
    ];
    var m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(),
        s = new THREE.Vector3(), i, j, sp;
    parts.forEach(function (part) {
      var im = new THREE.InstancedMesh(part.g, part.m, n);
      for (i = 0; i < n; i++) {
        sp = spots[i];
        p.set(sp[0], part.y * sp[2], sp[1]);
        q.setFromAxisAngle(up(), sp[3] || 0);
        s.setScalar(sp[2]);
        m.compose(p, q, s);
        im.setMatrixAt(i, m);
      }
      im.castShadow = true;
      this.group.add(im);
    }, this);

    /* one Points object carries all the lantern flames (single draw call) */
    var pos = new Float32Array(n * 3);
    for (i = 0, j = 0; i < n; i++) {
      pos[j++] = spots[i][0];
      pos[j++] = 1.38 * spots[i][2];
      pos[j++] = spots[i][1];
    }
    var pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.flameMat = new THREE.PointsMaterial({
      map: TI.tex.glow(), color: 0xffc46b, size: 2.1, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    this.flames = new THREE.Points(pg, this.flameMat);
    this.group.add(this.flames);

    ctx.glow(lightMat, C.lanternWarm, 1.5);
    ctx.halo(this.flames, 0.95);
  };

  /* ======================================================================
   *  FOREST — instanced maple + pine trees, placed with rejection sampling
   * ==================================================================== */
  TI.Forest = function (blockers) {
    this.group = new THREE.Group();
    var rnd = U.seeded(31337);
    var MAPLES = 26, PINES = 14;

    var trunkMat = TI.mat.toon({ color: C.trunk, steps: 3 });
    var canopyMat = TI.mat.toon({ color: 0xffffff, flatShading: true, steps: 3 });
    var pineMat = TI.mat.toon({ color: C.pine, flatShading: true, steps: 3 });
    this.canopyMat = canopyMat;

    var trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.21, 1.3, 6), trunkMat, MAPLES + PINES);
    var canopy = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.95, 1), canopyMat, MAPLES * 3);
    var pines = new THREE.InstancedMesh(TI.geo.pyramid(0.95, 2.4), pineMat, PINES * 2);

    var m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(),
        s = new THREE.Vector3(), col = new THREE.Color();
    var ti = 0, ci = 0, pi = 0, tries, i, k, a, r, x, z, ok, sc;

    function free(x, z) {
      for (var b = 0; b < blockers.length; b++) {
        var dx = x - blockers[b][0], dz = z - blockers[b][1];
        if (dx * dx + dz * dz < blockers[b][2] * blockers[b][2]) return false;
      }
      return true;
    }

    for (i = 0; i < MAPLES + PINES; i++) {
      ok = false;
      for (tries = 0; tries < 60 && !ok; tries++) {
        a = rnd() * U.TAU;
        r = 6.6 + rnd() * 8.2;
        x = Math.cos(a) * r; z = Math.sin(a) * r;
        ok = free(x, z);
      }
      if (!ok) continue;
      sc = 0.75 + rnd() * 0.75;
      var isPine = i >= MAPLES;

      p.set(x, (isPine ? 0.45 : 0.6) * sc, z);
      q.setFromAxisAngle(up(), rnd() * U.TAU);
      s.set(sc, sc, sc);
      m.compose(p, q, s);
      trunks.setMatrixAt(ti++, m);

      if (isPine) {
        for (k = 0; k < 2; k++) {
          p.set(x, (1.1 + k * 1.05) * sc, z);
          s.setScalar(sc * (1 - k * 0.3));
          m.compose(p, q, s);
          pines.setMatrixAt(pi++, m);
        }
      } else {
        /* three overlapping blobs per canopy, each a different autumn tone */
        col.setHex(C.mapleReds[(rnd() * C.mapleReds.length) | 0]);
        for (k = 0; k < 3; k++) {
          p.set(x + (rnd() - 0.5) * 0.9 * sc,
                (1.5 + k * 0.42 + rnd() * 0.2) * sc,
                z + (rnd() - 0.5) * 0.9 * sc);
          s.setScalar(sc * (0.95 - k * 0.2) * (0.85 + rnd() * 0.3));
          m.compose(p, q, s);
          canopy.setMatrixAt(ci, m);
          canopy.setColorAt(ci, col.clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.1));
          ci++;
        }
      }
    }
    trunks.count = ti; canopy.count = ci; pines.count = pi;
    if (canopy.instanceColor) canopy.instanceColor.needsUpdate = true;
    trunks.castShadow = canopy.castShadow = pines.castShadow = true;
    trunks.receiveShadow = canopy.receiveShadow = pines.receiveShadow = true;
    this.group.add(trunks, canopy, pines);
    this.treeCount = ti;
  };

  /* ======================================================================
   *  PATH — flat stepping stones joining the plaza to the landmarks
   * ==================================================================== */
  TI.StonePath = function (routes) {
    this.group = new THREE.Group();
    var mat = TI.mat.toon({ color: C.stone, steps: 3 });
    var total = 0, i;
    routes.forEach(function (r) { total += r.length; });
    var im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.46, 0.46, 0.14, 7), mat, total);
    var m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(),
        s = new THREE.Vector3(), idx = 0, rnd = U.seeded(808);
    routes.forEach(function (r) {
      for (i = 0; i < r.length; i++) {
        p.set(r[i][0], 0.12, r[i][1]);
        q.setFromAxisAngle(up(), rnd() * U.TAU);
        s.set(0.9 + rnd() * 0.35, 1, 0.9 + rnd() * 0.35);
        m.compose(p, q, s);
        im.setMatrixAt(idx++, m);
      }
    });
    im.receiveShadow = true;
    this.group.add(im);
  };

  /* helper: sample a quadratic bezier into a list of [x,z] points */
  function bezierPath(p0, p1, p2, n) {
    var out = [], i, t, mt;
    for (i = 0; i <= n; i++) {
      t = i / n; mt = 1 - t;
      out.push([
        mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
        mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1]
      ]);
    }
    return out;
  }

  /* ======================================================================
   *  WORLD — assembles the island and relays the day/night state
   * ==================================================================== */
  TI.World = function (scene) {
    this.scene = scene;

    /* --- night-reactive registries (filled by the landmark constructors) --- */
    this.glows = [];   /* { mat, color, max } emissive materials  */
    this.lights = [];  /* { light, base } point lights            */
    this.halos = [];   /* { obj, max } additive sprites / points  */
    var self = this;
    var ctx = {
      glow: function (mat, hex, max) {
        mat.emissive = mat.emissive || new THREE.Color(0x000000);
        mat.emissive.setHex(hex);
        mat.emissiveIntensity = 0;
        self.glows.push({ mat: mat, max: max });
      },
      light: function (light, base) { self.lights.push({ light: light, base: base }); },
      halo: function (obj, max) { self.halos.push({ obj: obj, max: max }); }
    };

    /* --- background --- */
    this.sky = new TI.SkyDome();
    this.bodies = new TI.CelestialBodies();
    this.stars = new TI.StarField(900);
    this.shooting = new TI.ShootingStars();
    this.cloudSea = new TI.CloudSea();
    this.clouds = new TI.CloudBank({ clouds: 16, rMin: 34, rMax: 120, yMin: -16, yMax: 26, seed: 4242 });
    scene.add(this.sky.group, this.bodies.group, this.stars.group, this.shooting.group,
              this.cloudSea.group, this.clouds.group);

    /* --- the floating island itself (this group performs the bobbing) --- */
    this.group = new THREE.Group();
    scene.add(this.group);

    this.island = new TI.Island(ctx);
    this.group.add(this.island.group);

    this.tower = new TI.TokyoTower(ctx);
    this.group.add(this.tower.group);

    this.fuji = new TI.MtFuji();
    this.fuji.group.position.set(-2.8, 0, -10.2);
    this.group.add(this.fuji.group);

    this.pagoda = new TI.Pagoda(ctx);
    this.pagoda.group.position.set(10.6, 0, -4.4);
    this.pagoda.group.rotation.y = -0.55;
    this.pagoda.group.scale.setScalar(0.82);
    this.group.add(this.pagoda.group);

    this.torii = new TI.ToriiGate(ctx);
    this.torii.group.position.set(-9.7, 0, 7.3);
    this.torii.group.rotation.y = -0.92;
    this.group.add(this.torii.group);

    this.village = new TI.Village(ctx);
    this.group.add(this.village.group);

    /* paths: plaza → torii and plaza → pagoda */
    var routeA = bezierPath([-4.4, 2.6], [-7.6, 3.4], [-9.0, 6.0], 9);
    var routeB = bezierPath([5.2, -1.6], [8.4, -2.2], [9.6, -3.4], 7);
    var routeC = bezierPath([3.4, 4.2], [4.6, 7.0], [4.6, 8.0], 7);
    this.path = new TI.StonePath([routeA, routeB, routeC]);
    this.group.add(this.path.group);

    /* lanterns: [x, z, scale, yaw] */
    var lanternSpots = [
      [-5.6, 1.4, 1.0, 0.3], [-7.4, 4.6, 0.95, 1.1], [-8.6, 7.6, 1.05, 0.2],
      [6.2, -1.0, 1.0, 0.8], [8.6, -2.8, 0.9, 0.1],
      [2.6, 5.2, 0.95, 0.5], [4.2, 7.4, 1.0, 1.4],
      [-11.2, -2.6, 1.0, 0.9], [0.4, -6.4, 1.05, 2.1], [-2.4, 4.4, 0.9, 0.6]
    ];
    this.lanterns = new TI.StoneLanterns(ctx, lanternSpots);
    this.group.add(this.lanterns.group);

    /* trees avoid everything that is already standing on the island */
    var blockers = [
      [0, 0, 7.0], [-2.8, -10.2, 6.0], [10.6, -4.4, 3.6], [-9.7, 7.3, 3.8],
      [5.4, 9.0, 2.8], [9.1, 5.6, 2.6], [1.2, 11.3, 2.7], [-12.1, 1.4, 3.6]
    ];
    lanternSpots.forEach(function (s) { blockers.push([s[0], s[1], 1.3]); });
    routeA.concat(routeB, routeC).forEach(function (p) { blockers.push([p[0], p[1], 1.0]); });
    this.forest = new TI.Forest(blockers);
    this.group.add(this.forest.group);

    this.lamp = 0;
    /* scratch colours — reused every frame so apply() allocates nothing */
    this._cWater = new THREE.Color(C.water);
    this._cFoam = new THREE.Color(0xd8f6ff);
    this._tmpCol = new THREE.Color();
  };

  TI.World.prototype.update = function (dt, elapsed) {
    /* Gentle floating motion of the whole island: a clear vertical bob plus a
       very small tilt. The tilt amplitude is deliberately tiny (<0.35°) so the
       leaves resting on the deck — which only track the vertical offset —
       can never be clipped by the tilted ground. */
    this.group.position.y = Math.sin(elapsed * 0.55) * 0.62;
    this.group.rotation.z = Math.sin(elapsed * 0.37) * 0.006;
    this.group.rotation.x = Math.cos(elapsed * 0.31) * 0.005;

    this.island.update(dt, elapsed);
    this.tower.update(dt, elapsed, this.lamp);
    this.clouds.update(dt, elapsed);
    this.cloudSea.update(dt, elapsed);
    this.stars.update(dt, elapsed);
  };

  /* Distributes the interpolated day/night state to everything that cares. */
  TI.World.prototype.apply = function (st) {
    this.lamp = st.lamp;
    this.sky.apply(st);
    this.bodies.apply(st);
    this.stars.apply(st);
    this.clouds.apply(st);
    this.cloudSea.apply(st);

    var i, g;
    /* emissive materials: 0 by day → max once the lanterns are lit */
    for (i = 0; i < this.glows.length; i++) {
      g = this.glows[i];
      g.mat.emissiveIntensity = g.max * st.lamp;
    }
    /* point lights follow the same curve (and the same global exposure) */
    for (i = 0; i < this.lights.length; i++) {
      this.lights[i].light.intensity = this.lights[i].base * st.lamp * TI.EXPOSURE;
      this.lights[i].light.visible = st.lamp > 0.01;
    }
    /* additive halos / flames */
    for (i = 0; i < this.halos.length; i++) {
      var h = this.halos[i];
      h.obj.material.opacity = h.max * st.lamp;
      h.obj.visible = st.lamp > 0.02;
    }
    /* the pond and the waterfall mirror the colour of the sky above them */
    this.island.waterMat.color.copy(st.bot).lerp(this._cWater, 0.55);
    this.island.waterMat.emissiveIntensity = 0.1 + 0.35 * st.lamp;
    this.island.fallMat.color.copy(st.bot).lerp(this._cFoam, 0.6);
    this.island.mistMat.opacity = 0.2 + 0.3 * (1 - st.night);
    /* the fallen-leaf carpet keeps a hint of warmth after dark, like the
       airborne leaves do (see MapleLeafSystem.apply) */
    this.island.fallenMat.emissive.setRGB(0.22 * st.night, 0.08 * st.night, 0.04 * st.night);
    this.island.fallenMat.emissiveIntensity = 0.4 * st.night;
  };

  TI.World.prototype.updateNight = function (dt, elapsed, night) {
    this.shooting.update(dt, elapsed, night);
  };
})();
