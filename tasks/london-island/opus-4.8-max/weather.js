/* =============================================================================
 * weather.js — Sky, day/night cycle, season system and particle weather.
 * -----------------------------------------------------------------------------
 *   Sky               — gradient dome + sun + moon + stars (unlit, fog-free)
 *   DayNightCycle     — 15 s loop; keyframe-interpolated colours/lights + sun path
 *   SeasonSystem      — 4 seasons; eased "display params" give silky transitions
 *   FlatParticleField — reusable pool of tumbling/swaying quads (petals or leaves)
 *   WeatherSystem     — petals + maple leaves + snow (Points) + spring mist
 *
 * Performance: every particle lives in a pre-allocated pool that is simulated in
 * full each frame; how many are *drawn* is controlled with InstancedMesh.count
 * and BufferGeometry.setDrawRange — so seasons fade in/out with no allocation,
 * no GC and no popping. The hot loop reuses scratch objects from utils.js.
 * ========================================================================== */
window.APP = window.APP || {};

/* ================================== Sky ================================= */
class Sky {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    // Gradient dome (top colour -> horizon colour) via a tiny shader.
    this.domeUniforms = {
      topColor: { value: new THREE.Color(0x2f7fe0) },
      bottomColor: { value: new THREE.Color(0xbfe6ff) },
      offset: { value: 0.15 },
      expo: { value: 0.9 },
    };
    const domeMat = new THREE.ShaderMaterial({
      uniforms: this.domeUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vPos;
        void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 topColor; uniform vec3 bottomColor; uniform float offset; uniform float expo;
        varying vec3 vPos;
        void main(){
          float h = normalize(vPos).y;                 // -1 .. 1
          float t = clamp((h + offset) / (1.0 + offset), 0.0, 1.0);
          t = pow(t, expo);
          vec3 col = mix(bottomColor, topColor, t);
          // This ShaderMaterial does not get the renderer's automatic sRGB output
          // conversion, so apply it here to stay consistent with the lit (built-in)
          // materials when renderer.outputEncoding = sRGBEncoding.
          gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(0.4545)), 1.0);
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(600, 24, 16), domeMat);
    this.group.add(this.dome);

    const softTex = makeSoftCircleTexture(64);

    // Sun: bright unlit disc + additive glow sprite.
    this.sun = new THREE.Group();
    const sunCore = new THREE.Mesh(
      new THREE.SphereGeometry(16, 20, 20),
      new THREE.MeshBasicMaterial({ color: 0xfff3c6, fog: false }));
    const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: softTex, color: 0xffe08a, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    }));
    sunGlow.scale.set(90, 90, 1);
    this.sun.add(sunCore); this.sun.add(sunGlow);
    this.sunGlow = sunGlow;
    this.group.add(this.sun);

    // Moon: pale disc + soft glow.
    this.moon = new THREE.Group();
    const moonCore = new THREE.Mesh(
      new THREE.SphereGeometry(11, 18, 18),
      new THREE.MeshBasicMaterial({ color: 0xeaf0ff, fog: false }));
    const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: softTex, color: 0xafc0ff, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false, opacity: 0.6,
    }));
    moonGlow.scale.set(48, 48, 1);
    this.moon.add(moonCore); this.moon.add(moonGlow);
    this.group.add(this.moon);

    // Stars on the upper hemisphere (fade in at night).
    const starCount = 420;
    const sp = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = Math.random(), v = Math.random() * 0.5; // upper hemisphere
      const theta = u * TWO_PI, phi = Math.acos(1 - v);
      const r = 540;
      sp[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      sp[i * 3 + 1] = r * Math.cos(phi);
      sp[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 2.4, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.group.add(this.stars);
    this.starMat.map = softTex;
  }

  setColors(top, bottom) {
    this.domeUniforms.topColor.value.copy(top);
    this.domeUniforms.bottomColor.value.copy(bottom);
  }
  setSun(dir, dist, opacity) {
    this.sun.position.copy(dir).multiplyScalar(dist);
    this.sunGlow.material.opacity = opacity;
    this.sun.visible = opacity > 0.01;
  }
  setMoon(dir, dist, visible) {
    this.moon.position.copy(dir).multiplyScalar(dist);
    this.moon.visible = visible;
  }
  setStarOpacity(o) { this.starMat.opacity = o; }
}

/* ============================= DayNightCycle =========================== */
class DayNightCycle {
  constructor(period) {
    this.period = period || 15;     // seconds for a full day->night->day loop
    this.time = 0;
    this.paused = false;
    this.speed = 1;

    // Keyframes at phases 0 / .25 / .5 / .75 (day / dusk / night / dawn).
    const C = (h) => new THREE.Color(h);
    this.keys = [
      { // DAY
        skyTop: C(0x2f7fe0), skyBottom: C(0xbfe6ff), fog: C(0xcbe8ff),
        keyColor: C(0xfff2d4), keyInt: 1.45,
        hemiSky: C(0xcfe9ff), hemiGround: C(0x7a9a4a), hemiInt: 0.9,
        ambient: 1.0,
      },
      { // DUSK
        skyTop: C(0x2a3f78), skyBottom: C(0xff9a52), fog: C(0xf0a070),
        keyColor: C(0xff9b57), keyInt: 0.9,
        hemiSky: C(0x8a6a9a), hemiGround: C(0x5a4632), hemiInt: 0.55,
        ambient: 0.72,
      },
      { // NIGHT
        skyTop: C(0x070b24), skyBottom: C(0x16203f), fog: C(0x0d1530),
        keyColor: C(0x9fb6ff), keyInt: 0.32,
        hemiSky: C(0x223257), hemiGround: C(0x0c1024), hemiInt: 0.45,
        ambient: 0.42,
      },
      { // DAWN
        skyTop: C(0x394a86), skyBottom: C(0xffc39a), fog: C(0xe4b6a6),
        keyColor: C(0xffd0a0), keyInt: 0.62,
        hemiSky: C(0x7a6f9a), hemiGround: C(0x5a4a44), hemiInt: 0.55,
        ambient: 0.66,
      },
    ];
    this.phases = [0, 0.25, 0.5, 0.75, 1.0]; // last wraps to key[0]

    // Pre-allocated output state (mutated each frame — no per-frame allocation).
    this.state = {
      skyTop: new THREE.Color(), skyBottom: new THREE.Color(), fog: new THREE.Color(),
      keyColor: new THREE.Color(), keyInt: 1,
      hemiSky: new THREE.Color(), hemiGround: new THREE.Color(), hemiInt: 1,
      ambient: 1,
      sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(),
      keyLightDir: new THREE.Vector3(),
      sunOpacity: 1, moonVisible: false, starOpacity: 0,
      nightFactor: 0, phase: 0,
    };
  }

  // 0 = noon, .25 = dusk, .5 = midnight, .75 = dawn
  get phase() { return wrap(this.time / this.period, 1); }

  // Jump smoothly-ish to a named time by setting the loop clock.
  jumpTo(name) {
    const map = { day: 0.0, dusk: 0.25, night: 0.5, dawn: 0.75 };
    if (name in map) this.time = map[name] * this.period;
  }

  update(dt) {
    if (!this.paused) this.time += dt * this.speed;
    const p = this.phase;
    const st = this.state;
    st.phase = p;

    // 1) find the keyframe segment and interpolate every field (smootherstep).
    let seg = 0;
    for (let i = 0; i < 4; i++) { if (p >= this.phases[i] && p < this.phases[i + 1]) { seg = i; break; } }
    const a = this.keys[seg], b = this.keys[(seg + 1) % 4];
    const lt = (p - this.phases[seg]) / (this.phases[seg + 1] - this.phases[seg]);
    const t = smootherstep(0, 1, lt);

    st.skyTop.copy(a.skyTop).lerp(b.skyTop, t);
    st.skyBottom.copy(a.skyBottom).lerp(b.skyBottom, t);
    st.fog.copy(a.fog).lerp(b.fog, t);
    st.keyColor.copy(a.keyColor).lerp(b.keyColor, t);
    st.keyInt = lerp(a.keyInt, b.keyInt, t);
    st.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
    st.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
    st.hemiInt = lerp(a.hemiInt, b.hemiInt, t);
    st.ambient = lerp(a.ambient, b.ambient, t);

    // 2) sun / moon travel a full circle across the sky (visual path).
    const ang = p * TWO_PI;                       // 0 at noon
    st.sunDir.set(Math.sin(ang), Math.cos(ang), -0.32).normalize();
    st.moonDir.copy(st.sunDir).multiplyScalar(-1);
    st.sunOpacity = smoothstep(-0.18, 0.08, st.sunDir.y);
    st.moonVisible = st.moonDir.y > -0.1;

    // 3) key (shadow) light: follow whichever body is up, but keep the elevation
    //    high enough that shadows stay well-formed (no grazing at the horizon).
    const up = st.sunDir.y > 0.02 ? st.sunDir : st.moonDir;
    st.keyLightDir.set(up.x, Math.max(0.55, up.y), up.z).normalize();

    // 4) stars fade with darkness; landmark lights switch on at dusk, off pre-dawn.
    st.starOpacity = smoothstep(0.05, -0.2, st.sunDir.y); // brighter as sun drops
    const lon = smoothstep(0.21, 0.30, p);          // ramp ON through dusk
    const loff = 1 - smoothstep(0.66, 0.73, p);     // ramp OFF before dawn (0.75)
    st.nightFactor = Math.min(lon, loff);

    return st;
  }
}

/* ============================== SeasonSystem =========================== */
/* Four seasons. A continuous schedule blends neighbours during the last part of
 * each season; the resulting "target" params are then exponentially eased into
 * `display`, which makes BOTH the automatic cycle AND manual switches smooth. */
class SeasonSystem {
  constructor(seasonDuration) {
    this.duration = seasonDuration || 20; // seconds per season
    this.time = 0;
    this.autoCycle = true;
    this.forcedIndex = -1;

    const C = (h) => new THREE.Color(h);
    // order: Spring, Summer, Autumn, Winter
    this.names = ['Spring 春', 'Summer 夏', 'Autumn 秋', 'Winter 冬'];
    this.icons = ['🌸', '☀️', '🍁', '❄️'];
    this.presets = [
      { // SPRING — humid, misty, fresh; drifting cherry petals
        fogDensity: 0.016, fogTint: C(0xdfeaf0), foliage: C(0x7ec850), grass: C(0x86cf4e),
        petalIntensity: 0.6, leafIntensity: 0.0, snowIntensity: 0.0, mist: 1.0, warmth: 0.1,
      },
      { // SUMMER — hot, clear, saturated; no falling particles
        fogDensity: 0.0035, fogTint: C(0xdff0ff), foliage: C(0x3f9e2a), grass: C(0x62c22f),
        petalIntensity: 0.0, leafIntensity: 0.0, snowIntensity: 0.0, mist: 0.05, warmth: 1.0,
      },
      { // AUTUMN — falling maple leaves
        fogDensity: 0.007, fogTint: C(0xf0dcc0), foliage: C(0xcf7a2a), grass: C(0x9fae4a),
        petalIntensity: 0.0, leafIntensity: 1.0, snowIntensity: 0.0, mist: 0.15, warmth: 0.5,
      },
      { // WINTER — cold, snowfall
        fogDensity: 0.011, fogTint: C(0xdfe7f0), foliage: C(0xd8e4ee), grass: C(0xcad8e0),
        petalIntensity: 0.0, leafIntensity: 0.0, snowIntensity: 1.0, mist: 0.25, warmth: -0.25,
      },
    ];

    // Eased, live-display parameters.
    this.display = {
      fogDensity: 0.01, fogTint: new THREE.Color(0xdfeaf0),
      foliage: new THREE.Color(0x7ec850), grass: new THREE.Color(0x86cf4e),
      petalIntensity: 0, leafIntensity: 0, snowIntensity: 0, mist: 0, warmth: 0.3,
      index: 0, blend: 0,
    };
    this._target = {
      fogDensity: 0.01, fogTint: new THREE.Color(), foliage: new THREE.Color(),
      grass: new THREE.Color(), petalIntensity: 0, leafIntensity: 0,
      snowIntensity: 0, mist: 0, warmth: 0.3,
    };
  }

  setSeason(i) { this.autoCycle = false; this.forcedIndex = i; }
  setAuto() {
    // resume the cycle from the current season to avoid a jump
    if (this.forcedIndex >= 0) this.time = this.forcedIndex * this.duration + 0.05 * this.duration;
    this.autoCycle = true; this.forcedIndex = -1;
  }

  update(dt) {
    let idx, next, blend;
    if (this.autoCycle) {
      this.time += dt;
      const total = this.duration * 4;
      const tt = wrap(this.time, total) / this.duration; // 0..4
      idx = Math.floor(tt) % 4;
      const u = tt - Math.floor(tt);                      // progress within season
      next = (idx + 1) % 4;
      blend = smootherstep(0.70, 1.0, u);                 // cross-fade last 30%
    } else {
      idx = this.forcedIndex; next = this.forcedIndex; blend = 0;
    }

    // Build the (possibly blended) target.
    const A = this.presets[idx], B = this.presets[next], tg = this._target;
    tg.fogDensity = lerp(A.fogDensity, B.fogDensity, blend);
    tg.fogTint.copy(A.fogTint).lerp(B.fogTint, blend);
    tg.foliage.copy(A.foliage).lerp(B.foliage, blend);
    tg.grass.copy(A.grass).lerp(B.grass, blend);
    tg.petalIntensity = lerp(A.petalIntensity, B.petalIntensity, blend);
    tg.leafIntensity = lerp(A.leafIntensity, B.leafIntensity, blend);
    tg.snowIntensity = lerp(A.snowIntensity, B.snowIntensity, blend);
    tg.mist = lerp(A.mist, B.mist, blend);
    tg.warmth = lerp(A.warmth, B.warmth, blend);

    // Dominant season drives the label/icon.
    this.display.index = blend < 0.5 ? idx : next;
    this.display.blend = blend;

    // Exponentially ease display -> target (frame-rate independent). This single
    // mechanism makes both the automatic cycle AND manual switches smooth.
    const k = damp01(1.6, dt);
    const d = this.display;
    d.fogDensity = lerp(d.fogDensity, tg.fogDensity, k);
    d.fogTint.lerp(tg.fogTint, k);
    d.foliage.lerp(tg.foliage, k);
    d.grass.lerp(tg.grass, k);
    d.petalIntensity = lerp(d.petalIntensity, tg.petalIntensity, k);
    d.leafIntensity = lerp(d.leafIntensity, tg.leafIntensity, k);
    d.snowIntensity = lerp(d.snowIntensity, tg.snowIntensity, k);
    d.mist = lerp(d.mist, tg.mist, k);
    d.warmth = lerp(d.warmth, tg.warmth, k);
    return d;
  }

  get label() { return this.names[this.display.index]; }
  get icon() { return this.icons[this.display.index]; }
}

/* =========================== FlatParticleField ========================= */
/* Reusable pool of flat quads (cherry petals OR maple leaves) in ONE
 * InstancedMesh. Each particle tumbles (rotation) and sways left/right while
 * falling — satisfying the "rotation + swing" requirement. The pool is fully
 * pre-allocated and simulated every frame; `intensity` (0..1) only changes how
 * many instances are DRAWN (mesh.count), giving allocation-free, pop-free fades.
 * Using two separate fields (one per particle type) removes any need to swap a
 * shared texture mid-transition. */
class FlatParticleField {
  constructor(scene, max, alphaTex, palette, sizeMin, sizeMax) {
    this.max = max;
    this.spawnR = 19; this.topY = 26; this.botY = -1.5;
    this.sizeMin = sizeMin; this.sizeMax = sizeMax;
    this.active = 0;

    this.mat = new THREE.MeshToonMaterial({
      color: 0xffffff,                          // tint comes from per-instance colour
      gradientMap: makeToonGradientTexture(4),
      alphaMap: alphaTex, alphaTest: 0.5, side: THREE.DoubleSide,
      vertexColors: true,                       // see note below
    });
    // r134's color_fragment only applies the colour when USE_COLOR is defined, so
    // we enable vertexColors and give the quad a white per-vertex colour. The final
    // tint is then white(vertex) * instanceColor = instanceColor — reliable across
    // Three.js versions whether or not USE_INSTANCING_COLOR is honoured on its own.
    const quad = new THREE.PlaneGeometry(1, 1);
    quad.setAttribute('color', new THREE.BufferAttribute(
      new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]), 3));
    this.mesh = new THREE.InstancedMesh(quad, this.mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;            // volume is always near the island
    scene.add(this.mesh);

    this.p = new Array(max);
    const c = new THREE.Color();
    for (let i = 0; i < max; i++) {
      this.p[i] = this._make();
      this.mesh.setColorAt(i, c.copy(palette[i % palette.length]));
    }
    this.mesh.instanceColor.needsUpdate = true;
    this.mesh.count = 0;
  }

  _make() {
    // rotAxis gives tumbling; swing* gives the left/right sway.
    const axis = new THREE.Vector3(randRange(-1, 1), randRange(-1, 1), randRange(-1, 1)).normalize();
    return {
      x: randRange(-this.spawnR, this.spawnR),
      y: randRange(this.botY, this.topY),
      z: randRange(-this.spawnR, this.spawnR),
      fall: randRange(1.1, 2.3),
      swingAmp: randRange(0.6, 1.5), swingFreq: randRange(0.5, 1.2), swingPhase: randRange(0, TWO_PI),
      drift: randRange(-0.4, 0.4),
      axis, angle: randRange(0, TWO_PI), rotSpeed: randRange(0.8, 3.0),
      size: randRange(this.sizeMin, this.sizeMax),
    };
  }

  update(dt, t, intensity) {
    this.active = Math.round(this.max * clamp(intensity, 0, 1));
    const m = scratch.m1, q = scratch.q1, v = scratch.v1, sc = scratch.sc;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      p.y -= p.fall * dt;                                    // fall
      p.angle += p.rotSpeed * dt;                            // tumble (rotation)
      p.z += p.drift * dt;
      const swing = Math.sin(t * p.swingFreq + p.swingPhase) * p.swingAmp; // sway
      if (p.y < this.botY) {                                 // recycle to the top
        p.y = this.topY;
        p.x = randRange(-this.spawnR, this.spawnR);
        p.z = randRange(-this.spawnR, this.spawnR);
      }
      // compose instance matrix with reused scratch objects (zero allocation)
      q.setFromAxisAngle(p.axis, p.angle);
      v.set(p.x + swing, p.y, p.z);
      sc.set(p.size, p.size, p.size);
      m.compose(v, q, sc);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.count = this.active;                           // draw only the active prefix
  }
}

/* ============================== WeatherSystem ========================== */
class WeatherSystem {
  constructor(scene) {
    this.maxSnow = 1500;
    this.spawnR = 19; this.topY = 26; this.botY = -1.5;

    // Two independent flat fields -> no texture swapping, no popping at all.
    const petalPal = [0xffd6e7, 0xffc0d4, 0xfff0f5, 0xffb3c6].map((h) => new THREE.Color(h));
    const maplePal = [0xe4572e, 0xf3a712, 0xd9772b, 0xb5451f, 0xf0c21b].map((h) => new THREE.Color(h));
    this.petals = new FlatParticleField(scene, 360, makeLeafTexture('petal'), petalPal, 0.35, 0.6);
    this.leaves = new FlatParticleField(scene, 460, makeLeafTexture('maple'), maplePal, 0.55, 1.0);

    /* ---- snow: THREE.Points (very cheap for thousands of flakes) ---- */
    this.snowPos = new Float32Array(this.maxSnow * 3);
    this.snowP = new Array(this.maxSnow);
    for (let i = 0; i < this.maxSnow; i++) {
      this.snowP[i] = this._makeSnow();
      this.snowPos[i * 3] = this.snowP[i].x;
      this.snowPos[i * 3 + 1] = this.snowP[i].y;
      this.snowPos[i * 3 + 2] = this.snowP[i].z;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    this.snowGeo = snowGeo;
    this.snowMat = new THREE.PointsMaterial({
      map: makeSoftCircleTexture(48), color: 0xffffff, size: 0.5,
      sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false,
    });
    this.snow = new THREE.Points(snowGeo, this.snowMat);
    this.snow.frustumCulled = false;
    scene.add(this.snow);
    this.snowGeo.setDrawRange(0, 0);
    this.activeSnow = 0;

    /* ---- spring ground mist: a few big soft horizontal planes ---- */
    this.mistMat = new THREE.MeshBasicMaterial({
      map: makeSoftCircleTexture(128), color: 0xeef4f8,
      transparent: true, opacity: 0, depthWrite: false, fog: false,
    });
    this.mist = new THREE.Group();
    this.mistLayers = [];
    for (let i = 0; i < 3; i++) {
      const layer = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), this.mistMat);
      layer.rotation.x = -Math.PI / 2;
      layer.position.y = 1.5 + i * 1.3;
      layer.userData.spin = randRange(-0.05, 0.05);
      layer.userData.phase = randRange(0, TWO_PI);
      this.mist.add(layer);
      this.mistLayers.push(layer);
    }
    scene.add(this.mist);
  }

  _makeSnow() {
    return {
      x: randRange(-this.spawnR, this.spawnR),
      y: randRange(this.botY, this.topY),
      z: randRange(-this.spawnR, this.spawnR),
      fall: randRange(0.7, 1.5),
      swayAmp: randRange(0.3, 0.9), swayFreq: randRange(0.4, 1.1), swayPhase: randRange(0, TWO_PI),
    };
  }

  get particleCount() { return this.petals.active + this.leaves.active + this.activeSnow; }

  update(dt, t, params, brightness) {
    // petals (spring) and maple leaves (autumn) — independent intensities
    this.petals.update(dt, t, params.petalIntensity);
    this.leaves.update(dt, t, params.leafIntensity);

    /* ----- snow: fall + gentle horizontal sway, recycle at the bottom ----- */
    this.activeSnow = Math.round(this.maxSnow * clamp(params.snowIntensity, 0, 1));
    const arr = this.snowPos;
    for (let i = 0; i < this.maxSnow; i++) {
      const p = this.snowP[i];
      p.y -= p.fall * dt;
      const sway = Math.sin(t * p.swayFreq + p.swayPhase) * p.swayAmp;
      if (p.y < this.botY) {
        p.y = this.topY;
        p.x = randRange(-this.spawnR, this.spawnR);
        p.z = randRange(-this.spawnR, this.spawnR);
      }
      arr[i * 3] = p.x + sway * 0.3;
      arr[i * 3 + 1] = p.y;
      arr[i * 3 + 2] = p.z;
    }
    this.snowGeo.attributes.position.needsUpdate = true;
    this.snowGeo.setDrawRange(0, this.activeSnow);
    this.snowMat.opacity = clamp(params.snowIntensity, 0, 1);
    // dim the unlit snow points a little at night so they aren't glaring white
    const sb = clamp(0.55 + 0.45 * brightness, 0, 1);
    this.snowMat.color.setRGB(sb, sb, sb);

    /* ------------------------------- mist -------------------------------- */
    this.mistMat.opacity = clamp(params.mist, 0, 1) * 0.42;
    for (const layer of this.mistLayers) {
      layer.rotation.z += layer.userData.spin * dt;
      layer.position.x = Math.sin(t * 0.1 + layer.userData.phase) * 3;
    }
  }
}

/* ------------------------------ registry --------------------------------- */
Object.assign(window.APP, { Sky, DayNightCycle, SeasonSystem, WeatherSystem });
