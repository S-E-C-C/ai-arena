/* ==========================================================================
 * sky.js — everything that is *not* the island:
 *   gradient sky dome (shader) with sun / moon halos · stars · sun & moon discs
 *   · cartoon cloud rings · sea of clouds under the island · bird flock
 *   · rainbow · shooting stars
 * Every element is driven by the atmosphere state, nothing here owns time.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit;
  const { TAU, clamp, smoothstep, mulberry32 } = core;

  const SKY_VERT = [
    'varying vec3 vDir;',
    'void main() {',
    '  vDir = position;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );',
    '}',
  ].join('\n');

  const SKY_FRAG = [
    'uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uNadir;',
    'uniform vec3 uSunDir; uniform vec3 uSunGlowColor; uniform float uSunGlow;',
    'uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform float uMoonGlow;',
    'varying vec3 vDir;',
    'float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }',
    'void main() {',
    '  vec3 d = normalize( vDir );',
    '  float h = d.y;',
    '  vec3 col;',
    '  if ( h >= 0.0 ) col = mix( uHorizon, uZenith, pow( h, 0.5 ) );',
    '  else            col = mix( uHorizon, uNadir,  pow( -h, 0.55 ) );',
    '  col = mix( col, uHorizon, exp( -abs( h ) * 9.0 ) * 0.5 );              // haze band on the horizon',
    '  // sun: wide corona + tight core, plus a sunset glow that hugs the horizon at the sun azimuth',
    '  float sd = max( dot( d, uSunDir ), 0.0 );',
    '  col += uSunGlowColor * ( pow( sd, 7.0 ) * 0.5 + pow( sd, 90.0 ) * 0.9 ) * uSunGlow;',
    '  vec2 sa = normalize( uSunDir.xz + vec2( 1e-4 ) ); vec2 da = normalize( d.xz + vec2( 1e-4 ) );',
    '  float az = max( dot( sa, da ), 0.0 );',
    '  col += uSunGlowColor * pow( az, 3.0 ) * exp( -abs( h ) * 6.0 ) * 0.38 * uSunGlow;',
    '  // moon halo',
    '  float md = max( dot( d, uMoonDir ), 0.0 );',
    '  col += uMoonColor * ( pow( md, 14.0 ) * 0.22 + pow( md, 140.0 ) * 0.5 ) * uMoonGlow;',
    '  col += ( hash( gl_FragCoord.xy ) - 0.5 ) / 255.0;                        // dither: no banding in the gradient',
    '  gl_FragColor = vec4( col, 1.0 );',
    '}',
  ].join('\n');

  /** Flat-bottomed low-poly cumulus made of merged jittered blobs. blobs = [x,y,z,r] */
  function cloudGeometry(blobs, seed) {
    const b = new Kit.GeoBuilder(seed);
    const ico = new THREE.IcosahedronGeometry(1, 1);
    blobs.forEach((s) => b.add(ico, { x: s[0], y: s[1], z: s[2], s: s[3], color: 0xffffff, jitter: 0.05, vary: 0.03 }));
    for (let i = 1; i < b.pos.length; i += 3) if (b.pos[i] < -0.42) b.pos[i] = -0.42;     // flat base
    return b.build(true);
  }

  class Sky {
    /** @param {THREE.Scene} scene @param {THREE.Camera} camera */
    constructor(scene, camera) {
      this.camera = camera;
      // `group` rides on the camera (dome, stars, sun, moon: infinitely far => no parallax)
      // `world` is fixed in space (clouds, birds, rainbow: they must parallax when the camera orbits)
      const g = (this.group = new THREE.Group());
      g.name = 'SkyDome';
      scene.add(g);
      this.world = new THREE.Group();
      this.world.name = 'SkyWorld';
      scene.add(this.world);
      this._dome();
      this._stars();
      this._celestials();
      this._clouds();
      this._birds();
      this._rainbow();
      this._meteor();
    }

    /* ----------------------------------------------------------------- dome */
    _dome() {
      this.skyU = {
        uZenith: { value: new THREE.Color(0x3a7bd5) }, uHorizon: { value: new THREE.Color(0xbfe3ff) }, uNadir: { value: new THREE.Color(0x7aaede) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunGlowColor: { value: new THREE.Color(0xffcc88) }, uSunGlow: { value: 0 },
        uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonColor: { value: new THREE.Color(0xb5c8ff) }, uMoonGlow: { value: 0 },
      };
      const mat = new THREE.ShaderMaterial({ uniforms: this.skyU, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
      this.dome = new THREE.Mesh(new THREE.SphereGeometry(500, 36, 22), mat);
      this.dome.renderOrder = -100;
      this.dome.frustumCulled = false;
      this.group.add(this.dome);
    }

    /* ---------------------------------------------------------------- stars */
    _stars() {
      const r = mulberry32(2718), tex = Kit.tex.flake();
      this.starSets = [];
      for (let s = 0; s < 3; s++) {
        const n = 260, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          let x, y, z, l;
          do { x = r() * 2 - 1; y = r() * 1.15 - 0.15; z = r() * 2 - 1; l = Math.hypot(x, y, z); } while (l > 1 || l < 0.2);
          pos[i * 3] = (x / l) * 470; pos[i * 3 + 1] = (y / l) * 470; pos[i * 3 + 2] = (z / l) * 470;
          const k = r(), tint = k < 0.6 ? [1, 1, 1] : k < 0.8 ? [0.75, 0.85, 1] : [1, 0.9, 0.7];
          col[i * 3] = tint[0]; col[i * 3 + 1] = tint[1]; col[i * 3 + 2] = tint[2];
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        // depthTest stays ON: the island must hide the stars behind it (stars sit at 470, island at ~40)
        const mat = new THREE.PointsMaterial({ size: 2.4 + s * 0.7, sizeAttenuation: false, map: tex, vertexColors: true, transparent: true, depthWrite: false, fog: false, opacity: 0 });
        const pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false; pts.renderOrder = -90;
        this.group.add(pts);
        this.starSets.push({ pts, mat, ph: s * 2.1, f: 0.7 + s * 0.45 });
      }
    }

    /* -------------------------------------------------------- sun and moon */
    _celestials() {
      const glow = Kit.tex.glow();
      const mk = (map, blend) => new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false, blending: blend || THREE.NormalBlending, opacity: 0 });
      this.sunGlow = new THREE.Sprite(mk(glow, THREE.AdditiveBlending));
      this.sunDisc = new THREE.Sprite(mk(Kit.tex.disc()));
      this.moonGlow = new THREE.Sprite(mk(glow, THREE.AdditiveBlending));
      this.moonDisc = new THREE.Sprite(mk(Kit.tex.moon()));
      this.sunGlow.scale.setScalar(150); this.sunDisc.scale.setScalar(36);
      this.moonGlow.scale.setScalar(120); this.moonDisc.scale.setScalar(36);
      [this.sunGlow, this.sunDisc, this.moonGlow, this.moonDisc].forEach((s, i) => { s.renderOrder = -50 + i; s.frustumCulled = false; this.group.add(s); });
    }

    /* --------------------------------------------------------------- clouds */
    _clouds() {
      const variants = [
        cloudGeometry([[-1.2, 0, 0, 0.8], [-0.4, 0.35, 0.1, 1.05], [0.5, 0.4, -0.1, 1.0], [1.3, 0.05, 0, 0.75], [0, 0.05, 0.4, 0.8], [0.1, 0, -0.45, 0.78]], 401),
        cloudGeometry([[-0.8, 0, 0, 0.9], [0.2, 0.55, 0, 1.15], [1.0, 0.1, 0.1, 0.85], [0.1, 0, 0.5, 0.8], [0.15, 1.05, 0, 0.7], [-0.2, 0.1, -0.5, 0.75]], 402),
        cloudGeometry([[-2.0, 0, 0, 0.6], [-1.2, 0.15, 0, 0.78], [-0.3, 0.2, 0, 0.9], [0.6, 0.15, 0.1, 0.85], [1.4, 0.05, 0, 0.7], [2.1, 0, 0, 0.55]], 403),
      ];
      this.cloudMat = Kit.toon({ color: 0xffffff, emissive: 0x000000 }, false);
      this.layers = [];
      const r = mulberry32(8080);
      // The three RING layers form a drifting backdrop that always stays in the sector BEHIND the island
      // (relative to the viewer): a cloud can never float in front of the island or through the lens, yet it
      // still drifts and parallaxes. The SEA layer is world-fixed far below the island.
      const layerDefs = [
        { n: 8, rad: [34, 48], y: [-3, 12], sc: [1.8, 3.0], speed: 0.020, follow: true },
        { n: 10, rad: [58, 92], y: [3, 22], sc: [3.0, 5.2], speed: 0.012, follow: true },
        { n: 7, rad: [105, 160], y: [20, 42], sc: [6, 9.5], speed: 0.007, follow: true },
        { n: 70, rad: [40, 170], y: [-34, -24], sc: [6, 14], speed: 0.003, sea: true },     // sea of clouds under the island
      ];
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
      this.SECTOR = 2.7;                                             // radians of "back sky" the ring clouds occupy
      layerDefs.forEach((d, li) => {
        const geo = variants[li % 3];
        const mesh = new THREE.InstancedMesh(geo, this.cloudMat, d.n);
        mesh.frustumCulled = false;
        const inst = [];
        for (let i = 0; i < d.n; i++) {
          const a = r() * TAU, rad = d.rad[0] + (d.rad[1] - d.rad[0]) * Math.sqrt(r());
          const sc = d.sc[0] + (d.sc[1] - d.sc[0]) * r(), y = d.y[0] + (d.y[1] - d.y[0]) * r(), yaw = r() * TAU;
          const sx = sc * (d.sea ? 1.35 : 1), sy = sc * (d.sea ? 0.42 : 0.62);
          inst.push({ base: r() * this.SECTOR, rad, y, yaw, sx, sy, sz: sc });
          if (!d.follow) {                                           // sea: static matrices
            p.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
            e.set(0, yaw, 0); q.setFromEuler(e); s.set(sx, sy, sc);
            m.compose(p, q, s);
            mesh.setMatrixAt(i, m);
          }
        }
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceMatrix.needsUpdate = true;
        this.world.add(mesh);
        this.layers.push({ mesh, speed: d.speed, follow: !!d.follow, inst, t: 0 });
      });
    }

    /* ---------------------------------------------------------------- birds */
    _birds() {
      this.birdN = 7;
      const n = this.birdN;
      this.birdPos = new Float32Array(n * 6 * 3);
      this.birdGeo = new THREE.BufferGeometry();
      this.birdGeo.setAttribute('position', new THREE.BufferAttribute(this.birdPos, 3));
      this.birdGeo.setDrawRange(0, n * 6);
      this.birdMat = new THREE.MeshBasicMaterial({ color: 0x2b3350, side: THREE.DoubleSide, transparent: true, opacity: 0, fog: true });
      this.birds = new THREE.Mesh(this.birdGeo, this.birdMat);
      this.birds.frustumCulled = false;
      this.world.add(this.birds);
      const r = mulberry32(606);
      this.flock = [];
      for (let i = 0; i < n; i++) this.flock.push({ a: r() * TAU, rad: 22 + r() * 7, y: 7 + r() * 9, sp: (0.2 + r() * 0.16) * (r() < 0.5 ? 1 : -1), ph: r() * TAU, fl: 7 + r() * 3, s: 0.8 + r() * 0.5 });
    }

    /* -------------------------------------------------------------- rainbow */
    _rainbow() {
      const R0 = 30, R1 = 36, SEGS = 64, RINGS = 7;
      const geo = new THREE.RingGeometry(R0, R1, SEGS, RINGS, 0, Math.PI);
      const pal = [0x7d3cff, 0x3f7bff, 0x34c6ff, 0x4ddf6a, 0xffe84a, 0xff9a2e, 0xff4a3a, 0xff4a3a];
      const n = geo.attributes.position.count, col = new Float32Array(n * 4), c = new THREE.Color();
      for (let v = 0; v < n; v++) {
        const j = Math.floor(v / (SEGS + 1));
        c.set(pal[Math.min(j, pal.length - 1)]);
        col[v * 4] = c.r; col[v * 4 + 1] = c.g; col[v * 4 + 2] = c.b;
        col[v * 4 + 3] = j === 0 || j === RINGS ? 0 : 0.8;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
      this.rainbowMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false });
      this.rainbow = new THREE.Mesh(geo, this.rainbowMat);
      this.rainbow.frustumCulled = false; this.rainbow.visible = false;
      this.world.add(this.rainbow);
    }

    /* ------------------------------------------------------- shooting stars */
    _meteor() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 0, 0, 0]), 3));
      this.meteorMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      this.meteor = new THREE.Line(geo, this.meteorMat);
      this.meteor.frustumCulled = false; this.meteor.visible = false; this.meteor.renderOrder = -80;
      this.group.add(this.meteor);
      this.meteorT = 4; this.meteorLife = 0; this.meteorRand = mulberry32(31337);
      this.meteorHead = new THREE.Vector3(); this.meteorDir = new THREE.Vector3();
    }

    /* --------------------------------------------------------------- update */
    update(dt, t, atm, wx) {
      const cam = this.camera;
      this.group.position.copy(cam.position);            // sky is infinitely far: it follows the camera

      // ---- dome uniforms
      const u = this.skyU;
      u.uZenith.value.setRGB(atm.zenith[0], atm.zenith[1], atm.zenith[2]);
      u.uHorizon.value.setRGB(atm.horizon[0], atm.horizon[1], atm.horizon[2]);
      u.uNadir.value.setRGB(atm.nadir[0], atm.nadir[1], atm.nadir[2]);
      u.uSunDir.value.set(atm.sunDir[0], atm.sunDir[1], atm.sunDir[2]);
      u.uSunGlowColor.value.setRGB(atm.sunGlowColor[0], atm.sunGlowColor[1], atm.sunGlowColor[2]);
      u.uSunGlow.value = atm.sunGlow;
      u.uMoonDir.value.set(atm.moonDir[0], atm.moonDir[1], atm.moonDir[2]);
      u.uMoonColor.value.setRGB(atm.moonColor[0], atm.moonColor[1], atm.moonColor[2]);
      u.uMoonGlow.value = atm.moonGlow;

      // ---- stars twinkle (three phase groups => cheap shimmer, no per-star CPU work)
      for (const s of this.starSets) s.mat.opacity = atm.stars * (0.62 + 0.38 * Math.sin(t * s.f + s.ph)) * (1 - 0.7 * (wx ? wx.overcast : 0));

      // ---- sun / moon discs sit on the celestial sphere (380 units away, relative to the camera)
      const D = 380;
      this.sunDisc.position.set(atm.sunDir[0] * D, atm.sunDir[1] * D, atm.sunDir[2] * D);
      this.sunGlow.position.copy(this.sunDisc.position);
      this.sunDisc.material.color.setRGB(atm.sunDisc[0], atm.sunDisc[1], atm.sunDisc[2]);
      this.sunGlow.material.color.setRGB(atm.sunGlowColor[0], atm.sunGlowColor[1], atm.sunGlowColor[2]);
      this.sunDisc.material.opacity = atm.sunVisible;
      this.sunGlow.material.opacity = atm.sunGlow * 0.85;
      this.moonDisc.position.set(atm.moonDir[0] * D, atm.moonDir[1] * D, atm.moonDir[2] * D);
      this.moonGlow.position.copy(this.moonDisc.position);
      this.moonDisc.material.opacity = atm.moonVisible;
      this.moonGlow.material.color.setRGB(atm.moonColor[0], atm.moonColor[1], atm.moonColor[2]);
      this.moonGlow.material.opacity = atm.moonGlow * 0.8;
      this.sunDisc.visible = this.sunGlow.visible = atm.sunVisible > 0.01;
      this.moonDisc.visible = this.moonGlow.visible = atm.moonVisible > 0.01;

      // ---- clouds: tint follows the sky, ring layers drift at different speeds (parallax)
      this.cloudMat.color.setRGB(atm.cloud[0], atm.cloud[1], atm.cloud[2]);
      this.cloudMat.emissive.setRGB(atm.cloudEmissive[0], atm.cloudEmissive[1], atm.cloudEmissive[2]);
      this._updateClouds(dt, atm);

      this._updateBirds(dt, t, atm);
      this._updateRainbow(atm, wx);
      this._updateMeteor(dt, atm);
    }

    /**
     * Ring clouds: each instance advances along the back sector and wraps around (a pop at the sector edge
     * is ~77° off-axis, outside the view). The mesh is rotated by the camera azimuth so the sector always faces
     * away from the viewer. The sea of clouds just rotates very slowly.
     */
    _updateClouds(dt, atm) {
      const cam = this.camera.position, camAz = Math.atan2(cam.x, cam.z);
      const wind = 0.6 + 0.8 * atm.season.wind;
      const SEC = this.SECTOR, a0 = Math.PI - SEC / 2;
      const m = this._cm || (this._cm = new THREE.Matrix4()), q = this._cq || (this._cq = new THREE.Quaternion()), e = this._ce || (this._ce = new THREE.Euler());
      const p = this._cp || (this._cp = new THREE.Vector3()), s = this._cs || (this._cs = new THREE.Vector3());
      for (const l of this.layers) {
        if (!l.follow) { l.mesh.rotation.y += l.speed * dt * wind; continue; }
        l.t += l.speed * dt * wind;
        l.mesh.rotation.y = camAz;
        for (let i = 0; i < l.inst.length; i++) {
          const c = l.inst[i];
          const a = a0 + ((c.base + l.t) % SEC);
          p.set(Math.sin(a) * c.rad, c.y, Math.cos(a) * c.rad);
          e.set(0, c.yaw, 0); q.setFromEuler(e); s.set(c.sx, c.sy, c.sz);
          m.compose(p, q, s);
          l.mesh.setMatrixAt(i, m);
        }
        l.mesh.instanceMatrix.needsUpdate = true;
      }
    }

    _updateBirds(dt, t, atm) {
      const S = atm.season, vis = atm.day * clamp(S.birds, 0, 1);
      this.birds.visible = vis > 0.02;
      if (!this.birds.visible) return;
      this.birdMat.opacity = clamp(vis * 1.3, 0, 0.9);
      const P = this.birdPos;
      for (let i = 0; i < this.birdN; i++) {
        const b = this.flock[i];
        b.a += b.sp * dt * 0.5;
        const cx = Math.cos(b.a) * b.rad, cz = Math.sin(b.a) * b.rad, cy = b.y + Math.sin(t * 0.5 + b.ph) * 1.2;
        const hx = -Math.sin(b.a) * Math.sign(b.sp), hz = Math.cos(b.a) * Math.sign(b.sp);    // heading (tangent)
        const sx = -hz, sz = hx;                                                                // wing axis (perpendicular)
        const flap = Math.sin(t * b.fl + b.ph) * 0.55 * b.s;
        const s = b.s * 1.05;
        const o = i * 18;
        // left wing triangle, right wing triangle (root front, root back, tip)
        for (let w = 0; w < 2; w++) {
          const side = w === 0 ? 1 : -1, k = o + w * 9;
          P[k] = cx + hx * 0.22 * s; P[k + 1] = cy; P[k + 2] = cz + hz * 0.22 * s;
          P[k + 3] = cx - hx * 0.2 * s; P[k + 4] = cy; P[k + 5] = cz - hz * 0.2 * s;
          P[k + 6] = cx + sx * side * 0.75 * s - hx * 0.12 * s; P[k + 7] = cy + flap; P[k + 8] = cz + sz * side * 0.75 * s - hz * 0.12 * s;
        }
      }
      this.birdGeo.attributes.position.needsUpdate = true;
      this.birdMat.color.setRGB(0.17 + 0.3 * (1 - atm.day), 0.2 + 0.2 * (1 - atm.day), 0.31 + 0.1 * (1 - atm.day));
    }

    _updateRainbow(atm, wx) {
      const a = wx ? wx.rainbow * atm.day : 0;
      this.rainbow.visible = a > 0.01;
      if (!this.rainbow.visible) return;
      this.rainbowMat.opacity = 0.62 * a;
      // a real rainbow is centred on the anti-solar point -> it follows the viewer: keep it behind the island
      const cam = this.camera.position, dx = cam.x, dz = cam.z, l = Math.hypot(dx, dz) || 1;
      this.rainbow.position.set(-dx / l * 78, -16, -dz / l * 78);       // opposite side of the island from the viewer
      this.rainbow.lookAt(cam);                                          // ring plane faces the camera
    }

    _updateMeteor(dt, atm) {
      this.meteorT -= dt;
      const night = atm.night;
      if (this.meteorLife <= 0) {
        this.meteor.visible = false;
        if (this.meteorT <= 0 && night > 0.8) {
          const r = this.meteorRand, a = r() * TAU;
          this.meteorHead.set(Math.cos(a) * 300, 150 + r() * 120, Math.sin(a) * 300);
          this.meteorDir.set(-Math.sin(a) * 0.8 + (r() - 0.5) * 0.4, -0.35 - r() * 0.3, Math.cos(a) * 0.8).normalize();
          this.meteorLife = 0.7; this.meteorT = 5 + r() * 9;
        }
        return;
      }
      this.meteorLife -= dt;
      this.meteor.visible = true;
      this.meteorHead.addScaledVector(this.meteorDir, 260 * dt);
      const p = this.meteor.geometry.attributes.position.array, h = this.meteorHead;
      p[0] = h.x; p[1] = h.y; p[2] = h.z;
      p[3] = h.x - this.meteorDir.x * 38; p[4] = h.y - this.meteorDir.y * 38; p[5] = h.z - this.meteorDir.z * 38;
      this.meteor.geometry.attributes.position.needsUpdate = true;
      this.meteorMat.opacity = clamp(this.meteorLife / 0.35, 0, 1) * night;
    }
  }

  NS.Sky = Sky;
})(typeof window !== 'undefined' ? window : globalThis);
