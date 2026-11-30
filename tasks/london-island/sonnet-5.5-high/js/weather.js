/* ==========================================================================
 * weather.js — WeatherSystem: four-season timeline, parameter blending and
 * all weather particles (maple leaves, snow, blossom petals, mist, fireflies).
 *
 * SEASON MODEL
 *   seasonPos ∈ [0,4) advances at dt / SEASON_LENGTH (20 s per season).
 *   Inside a season the look is 100 % that season; during the last 22 % it
 *   cross-fades into the next one: s = smoothstep(0.78, 1.0, frac).
 *   The four weights w[i] (sum = 1) are smoothed towards that target with an
 *   exponential filter, so *manual* season jumps (buttons / keys) are also
 *   perfectly smooth. Every visual parameter is  Σ w[i]·season[i].param.
 *
 * PARTICLES — object pools
 *   Every pool allocates its instances once. A particle is in one of four
 *   states: 0 parked, 1 falling, 2 landed (shrinking on the ground),
 *   3 dying (intensity dropped). Particles that leave the volume or finish
 *   landing are *recycled* (respawned at the top) while index < wanted
 *   count, otherwise parked. No object is ever created or destroyed after
 *   start-up => flat memory + no GC spikes during long runs.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------------ data
  const SEASONS = [
    { name: 'Spring', zh: '春', icon: '🌸', ground: 0x74c955, foliageA: 0x93d96b, foliageB: 0xffa9cf, roof: 0x4b7280, road: 0x5f6676, water: 0x7fc9e8, cloud: 0xe0e7ea, skyTint: 0xd2e8dc,
      fog: 0.021, sun: 0.80, tintAmt: 0.30, bloom: 1.0, treeScale: 0.96, heat: 0, mist: 1, cold: 0 },
    { name: 'Summer', zh: '夏', icon: '☀️', ground: 0x3fb02f, foliageA: 0x2fa63a, foliageB: 0x35b247, roof: 0x46707e, road: 0x575e6e, water: 0x35a7f5, cloud: 0xffffff, skyTint: 0xffe2a0,
      fog: 0.0052, sun: 1.22, tintAmt: 0.12, bloom: 0.8, treeScale: 1.08, heat: 1, mist: 0, cold: 0 },
    { name: 'Autumn', zh: '秋', icon: '🍁', ground: 0xb6ae45, foliageA: 0xf08a24, foliageB: 0xd8381e, roof: 0x5b6670, road: 0x5c6070, water: 0x4c8fb0, cloud: 0xe6d8cc, skyTint: 0xffb77a,
      fog: 0.011, sun: 0.92, tintAmt: 0.24, bloom: 0.1, treeScale: 1.0, heat: 0, mist: 0, cold: 0 },
    { name: 'Winter', zh: '冬', icon: '❄️', ground: 0xdfeaf8, foliageA: 0xcfe0e6, foliageB: 0xf0f5fb, roof: 0xf2f6fb, road: 0xaab4c4, water: 0xb2dcf0, cloud: 0xcdd6e2, skyTint: 0xcfe0f5,
      fog: 0.013, sun: 0.72, tintAmt: 0.38, bloom: 0.0, treeScale: 0.92, heat: 0, mist: 0, cold: 1 }
  ];
  const COLOR_KEYS = ['ground', 'foliageA', 'foliageB', 'roof', 'road', 'water', 'cloud', 'skyTint'];
  const NUM_KEYS = ['fog', 'sun', 'tintAmt', 'bloom', 'treeScale', 'heat', 'mist', 'cold'];
  SEASONS.forEach(function (s) { COLOR_KEYS.forEach(function (k) { s[k] = new THREE.Color(s[k]); }); });

  // ============================================================ particle pools
  /**
   * Base pool: handles the state machine + physics bookkeeping. Subclasses
   * implement write(i, t, state, scale) to push the result into GPU buffers.
   */
  class ParticlePool {
    constructor(count, opts) {
      this.count = count;
      this.top = opts.top; this.bottom = opts.bottom; this.radius = opts.radius;
      this.groundR = opts.groundR || 0;
      this.landTime = opts.landTime || 1.8;
      this.dieTime = 1.0;
      this.fall = opts.fall; this.sway = opts.sway; this.freq = opts.freq || [1.0, 2.4];
      this.windK = opts.windK === undefined ? 1 : opts.windK;
      this.boost = 1;
      this.live = 0;
      const n = count;
      this.x = new Float32Array(n); this.y = new Float32Array(n); this.z = new Float32Array(n);
      this.ph = new Float32Array(n); this.fr = new Float32Array(n); this.am = new Float32Array(n);
      this.vf = new Float32Array(n); this.size = new Float32Array(n);
      this.age = new Float32Array(n); this.timer = new Float32Array(n);
      this.state = new Uint8Array(n);
      const rnd = Math.random;
      for (let i = 0; i < n; i++) {
        this.ph[i] = rnd() * TAU;
        this.fr[i] = U.lerp(this.freq[0], this.freq[1], rnd());
        this.am[i] = U.lerp(this.sway[0], this.sway[1], rnd());
        this.vf[i] = U.lerp(this.fall[0], this.fall[1], rnd());
        this.size[i] = U.lerp(opts.size[0], opts.size[1], rnd());
      }
    }

    spawn(i, anywhere, wx) {
      const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * this.radius;
      // spawn up-wind so the drifting particle crosses the island instead of leaving the volume
      this.x[i] = Math.cos(a) * r - wx * this.windK * 5;
      this.z[i] = Math.sin(a) * r;
      this.y[i] = anywhere ? U.lerp(this.bottom + 3, this.top, Math.random()) : this.top + Math.random() * 4;
      this.age[i] = 0;
      this.timer[i] = 0;
      this.state[i] = 1;
    }

    park(i) { this.state[i] = 0; this.write(i, 0, 0, 0); }

    scaleOf(i, st) {
      let s = this.size[i] * this.boost * Math.min(1, this.age[i] / 0.8);   // fade in after spawn
      if (st === 2) s *= 1 - U.smoothstep(this.landTime - 0.8, this.landTime, this.timer[i]);
      else {
        s *= U.smoothstep(this.bottom, this.bottom + 3, this.y[i]);          // fade out at the bottom
        if (st === 3) s *= Math.max(0, 1 - this.timer[i] / this.dieTime);
      }
      return s;
    }

    /**
     * @param intensity 0..1 fraction of the pool that should be active
     * @param wx,wz     wind (units/s)
     * @param groundY   island surface height (follows the island bobbing)
     */
    update(dt, t, wx, wz, intensity, groundY) {
      const N = this.count, desired = Math.round(intensity * N);
      const R2 = this.groundR * this.groundR;
      let live = 0;
      for (let i = 0; i < N; i++) {
        let st = this.state[i];
        if (st === 0) {
          if (i >= desired) continue;               // stays parked (zero cost)
          this.spawn(i, true, wx);                  // newly requested -> appears somewhere in the volume, scales in
          st = 1;
        }
        if (st === 1 && i >= desired) { st = this.state[i] = 3; this.timer[i] = 0; }   // intensity dropped: fade out
        live++;
        this.age[i] += dt;

        if (st === 2) {                             // lying on the ground
          this.timer[i] += dt;
          this.y[i] = groundY;
          if (this.timer[i] > this.landTime) {
            if (i < desired) { this.spawn(i, false, wx); st = 1; } else { this.park(i); live--; continue; }
          }
        } else {
          // ---- physics: sway = horizontal velocity oscillation, flutter = fall-speed modulation
          const arg = this.fr[i] * t + this.ph[i];
          this.x[i] += (wx * this.windK + this.am[i] * Math.cos(arg)) * dt;
          this.z[i] += (wz * this.windK + this.am[i] * 0.55 * Math.cos(arg * 0.7 + this.ph[i])) * dt;
          this.y[i] -= this.vf[i] * (0.8 + 0.2 * Math.sin(arg)) * dt;
          if (st === 3) {
            this.timer[i] += dt;
            if (this.timer[i] > this.dieTime) { this.park(i); live--; continue; }
          }
          if (st === 1 && this.groundR > 0 && this.x[i] * this.x[i] + this.z[i] * this.z[i] < R2 && this.y[i] < groundY) {
            st = this.state[i] = 2; this.timer[i] = 0; this.y[i] = groundY;      // touched the island
          } else if (this.y[i] < this.bottom) {
            if (i < desired && st === 1) this.spawn(i, false, wx); else { this.park(i); live--; continue; }
            st = 1;
          }
        }
        this.write(i, t, st, this.scaleOf(i, st));
      }
      this.live = live;
      this.commit();
    }
  }

  /** Instanced flat shapes (maple leaves / petals) with tumbling rotation. */
  class FlutterPool extends ParticlePool {
    constructor(geometry, material, count, opts) {
      super(count, opts);
      this.mesh = new THREE.InstancedMesh(geometry, material, count);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.mesh.castShadow = false;
      this.dummy = new THREE.Object3D();
      this.dummy.rotation.order = 'YXZ';
      this.tilt = new Float32Array(count); this.sy = new Float32Array(count); this.sz = new Float32Array(count);
      const col = new THREE.Color();
      for (let i = 0; i < count; i++) {
        this.tilt[i] = 0.3 + Math.random() * 1.0;
        this.sy[i] = (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 1.6);
        this.sz[i] = (Math.random() - 0.5) * 2.4;
        this.mesh.setColorAt(i, col.set(opts.colors[Math.floor(Math.random() * opts.colors.length)]));
        this.write(i, 0, 0, 0);
      }
      this.mesh.instanceColor.needsUpdate = true;
      this.mesh.visible = false;
    }

    write(i, t, st, s) {
      const d = this.dummy;
      d.position.set(this.x[i], this.y[i], this.z[i]);
      if (st === 2) d.rotation.set(-Math.PI / 2 + 0.1, 0, this.ph[i] * 5);
      else {
        const sw = Math.sin(this.fr[i] * t + this.ph[i]);
        // tumble: rocking tilt (follows the sway), yaw spin and in-plane twist
        d.rotation.set(this.tilt[i] + 0.85 * sw, this.sy[i] * t + this.ph[i], this.sz[i] * t);
      }
      d.scale.setScalar(s > 0.0001 ? s : 0.0001);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }

    commit() {
      this.mesh.visible = this.live > 0;
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  const SNOW_VS = [
    'uniform float uScale; uniform float uSize;',
    'attribute float aScale;',
    'varying float vAlpha;',
    '#include <fog_pars_vertex>',
    'void main(){',
    '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  gl_PointSize = aScale > 0.0 ? max(aScale * uSize * uScale / -mvPosition.z, 1.6) : 0.0;',
    '  vAlpha = clamp(aScale * 2.0, 0.0, 1.0);',
    '  #include <fog_vertex>',
    '}'
  ].join('\n');
  const SNOW_FS = [
    'uniform vec3 uColor;',
    'varying float vAlpha;',
    '#include <fog_pars_fragment>',
    'void main(){',
    '  float r = length(gl_PointCoord - 0.5);',
    '  float a = smoothstep(0.5, 0.18, r) * vAlpha * 0.95;',
    '  if (a < 0.01) discard;',
    '  gl_FragColor = vec4(uColor, a);',
    '  #include <fog_fragment>',
    '}'
  ].join('\n');

  /** Snow: one THREE.Points object, per-point size attribute (0 = hidden). */
  class SnowPool extends ParticlePool {
    constructor(count, opts) {
      super(count, opts);
      this.positions = new Float32Array(count * 3);
      this.scales = new Float32Array(count);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aScale', new THREE.BufferAttribute(this.scales, 1).setUsage(THREE.DynamicDrawUsage));
      this.material = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 300 }, uSize: { value: 0.3 }, uColor: { value: new THREE.Color(1, 1, 1) } }]),
        vertexShader: SNOW_VS, fragmentShader: SNOW_FS, transparent: true, depthWrite: false, fog: true
      });
      this.points = new THREE.Points(geo, this.material);
      this.points.frustumCulled = false;
      this.points.visible = false;
      this.baseSize = 0.3;
    }
    write(i, t, st, s) {
      this.positions[i * 3] = this.x[i];
      this.positions[i * 3 + 1] = this.y[i];
      this.positions[i * 3 + 2] = this.z[i];
      this.scales[i] = s;
    }
    commit() {
      this.points.visible = this.live > 0;
      this.points.geometry.attributes.position.needsUpdate = true;
      this.points.geometry.attributes.aScale.needsUpdate = true;
    }
  }

  // ============================================================== WeatherSystem
  class WeatherSystem {
    constructor(scene) {
      this.scene = scene;
      this.SEASON_LENGTH = 20;
      this.seasonPos = 0.35;            // start in the middle of spring
      this.paused = false;
      this.manualTimer = 0;             // >0 while a manual jump is blending
      this.w = [1, 0, 0, 0];            // smoothed weights
      this.target = [1, 0, 0, 0];
      this.quality = 1;                 // particle density multiplier (auto-tuned in main.js)
      this.wind = { x: 0.2, z: 0 };

      // Blended output read by Island / DayNight / Clouds
      const p = (this.p = { skyTint: new THREE.Color() });
      COLOR_KEYS.forEach(function (k) { p[k] = new THREE.Color(); });
      p.fogDensity = 0.02; p.sunFactor = 1; p.tintAmt = 0; p.bloom = 0; p.treeScale = 1; p.heat = 0; p.mist = 0; p.cold = 0;

      const opts = { top: 24, bottom: -14, radius: 18, groundR: 14.2 };

      // ---- autumn: maple leaves --------------------------------------------------
      const leafGeo = new THREE.ShapeGeometry(WeatherSystem.mapleShape());
      leafGeo.translate(0, 0.1, 0);
      const leafMat = U.toon(0xffffff, { side: THREE.DoubleSide });
      this.leaves = new FlutterPool(leafGeo, leafMat, 1000, Object.assign({
        fall: [0.9, 1.7], sway: [0.5, 1.3], freq: [1.1, 2.4], size: [0.45, 0.8], windK: 0.7, landTime: 2.4,
        colors: [0xd9381e, 0xf08a24, 0xf2b630, 0xb8501c, 0xe0662a, 0x9c3a1a, 0xe84a1c]
      }, opts));
      scene.add(this.leaves.mesh);

      // ---- spring: blossom petals --------------------------------------------------
      const petalGeo = new THREE.CircleGeometry(0.5, 7);
      petalGeo.scale(0.6, 1, 1);
      const petalMat = U.toon(0xffffff, { side: THREE.DoubleSide, emissive: 0x552233, emissiveIntensity: 0.35 });
      this.petals = new FlutterPool(petalGeo, petalMat, 260, Object.assign({
        fall: [0.45, 0.9], sway: [0.35, 0.9], freq: [0.9, 1.9], size: [0.22, 0.38], windK: 0.9, landTime: 2.0,
        colors: [0xffb7d5, 0xffd1e3, 0xffffff, 0xff9ec4]
      }, opts));
      scene.add(this.petals.mesh);

      // ---- winter: snowflakes ----------------------------------------------------------
      this.snow = new SnowPool(2600, Object.assign({ fall: [0.9, 2.0], sway: [0.12, 0.45], freq: [0.7, 2.0], size: [0.55, 1.25], windK: 1.0, landTime: 0.9 }, opts));
      scene.add(this.snow.points);

      // ---- spring mist sprites -------------------------------------------------------------
      const mistTex = U.glowTexture([[0, 'rgba(255,255,255,0.65)'], [0.5, 'rgba(255,255,255,0.28)'], [1, 'rgba(255,255,255,0)']], 128);
      this.mistMat = new THREE.SpriteMaterial({ map: mistTex, transparent: true, depthWrite: false, opacity: 0 });
      this.mist = [];
      const rnd = U.rng(321);
      for (let i = 0; i < 20; i++) {
        const s = new THREE.Sprite(this.mistMat);
        const sc = 9 + rnd() * 9;
        s.scale.set(sc, sc * 0.6, 1);
        scene.add(s);
        this.mist.push({ s: s, a: rnd() * TAU, r: 3 + rnd() * 17, y: -4 + rnd() * 8, sp: (0.02 + rnd() * 0.03) * (rnd() < 0.5 ? 1 : -1), ph: rnd() * TAU });
      }

      // ---- summer fireflies -------------------------------------------------------------------
      const n = 70;
      this.ffPos = new Float32Array(n * 3);
      this.ff = [];
      for (let i = 0; i < n; i++) this.ff.push({ a: rnd() * TAU, r: 2.5 + rnd() * 10, y: 0.6 + rnd() * 3.2, s: 0.2 + rnd() * 0.5, ph: rnd() * TAU });
      const ffGeo = new THREE.BufferGeometry();
      ffGeo.setAttribute('position', new THREE.BufferAttribute(this.ffPos, 3).setUsage(THREE.DynamicDrawUsage));
      this.ffMat = new THREE.PointsMaterial({
        size: 0.7, map: U.glowTexture([[0, 'rgba(230,255,140,1)'], [0.3, 'rgba(200,255,90,0.55)'], [1, 'rgba(180,255,60,0)']], 64),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, color: 0xffffff
      });
      this.fireflies = new THREE.Points(ffGeo, this.ffMat);
      this.fireflies.frustumCulled = false;
      this.fireflies.visible = false;
      scene.add(this.fireflies);

      this.stats = { leaves: 0, petals: 0, snow: 0, total: 0 };
      this._tmp = new THREE.Color();
      this._fogTmp = new THREE.Color();
    }

    /** Simplified 5-lobed maple leaf outline (half drawn, then mirrored). */
    static mapleShape() {
      const half = [[0, 1.0], [0.14, 0.7], [0.32, 0.8], [0.27, 0.46], [0.62, 0.6], [0.54, 0.3], [0.95, 0.26], [0.62, 0.0], [0.7, -0.2], [0.28, -0.12], [0.07, -0.42], [0.045, -0.85]];
      const sh = new THREE.Shape();
      sh.moveTo(0, 0.5);                                   // top tip (all coords scaled by 0.5 -> leaf is ~1 unit tall)
      for (let i = 1; i < half.length; i++) sh.lineTo(half[i][0] * 0.5, half[i][1] * 0.5);
      sh.lineTo(0, -0.46);                                 // stem end
      for (let i = half.length - 1; i >= 1; i--) sh.lineTo(-half[i][0] * 0.5, half[i][1] * 0.5);
      return sh;                                           // path closes back to the top tip
    }

    // ------------------------------------------------------------ control ---
    get season() { return Math.floor(this.seasonPos) % 4; }
    /** Dominant season (by blended weight). */
    dominant() {
      let b = 0;
      for (let i = 1; i < 4; i++) if (this.w[i] > this.w[b]) b = i;
      return b;
    }
    setSeason(i) {
      this.seasonPos = (((i % 4) + 4) % 4) + 0.3;
      this.manualTimer = 3.0;               // slower smoothing while blending
    }
    nextSeason() { this.setSeason(this.dominant() + 1); }

    advance(dt) {
      if (!this.paused) this.seasonPos = (this.seasonPos + dt / this.SEASON_LENGTH) % 4;
    }

    /** Resolution-dependent sizing for the point shader. */
    setViewport(pixelHeight, fovDeg, cssHeight) {
      const boost = U.clamp(520 / Math.max(cssHeight, 1), 1, 2.4);      // keep particles readable in tiny embeds
      this.snow.material.uniforms.uScale.value = pixelHeight / (2 * Math.tan((fovDeg * Math.PI) / 360));
      this.snow.material.uniforms.uSize.value = 0.2 * boost;
      this.leaves.boost = this.petals.boost = Math.min(boost, 1.8);
      this.ffMat.size = 0.7 * boost;
    }

    setQuality(q) { this.quality = q; }

    // ------------------------------------------------------------- update ---
    update(dt, t, env) {
      // 1. timeline -> target weights
      const i0 = Math.floor(this.seasonPos) % 4, f = this.seasonPos - Math.floor(this.seasonPos);
      const s = U.smoothstep(0.78, 1.0, f);
      for (let i = 0; i < 4; i++) this.target[i] = 0;
      this.target[i0] = 1 - s;
      this.target[(i0 + 1) % 4] += s;

      // 2. exponential smoothing (slower after a manual jump) – convex combination keeps Σw = 1
      if (this.manualTimer > 0) this.manualTimer -= dt;
      const k = 1 - Math.exp(-(this.manualTimer > 0 ? 1.7 : 12) * dt);
      for (let i = 0; i < 4; i++) this.w[i] += (this.target[i] - this.w[i]) * k;

      // 3. blend all parameters: p = Σ w[i]·season[i]
      const w = this.w, p = this.p;
      for (let c = 0; c < COLOR_KEYS.length; c++) {
        const key = COLOR_KEYS[c], out = p[key];
        out.setRGB(0, 0, 0);
        for (let i = 0; i < 4; i++) {
          const col = SEASONS[i][key];
          out.r += w[i] * col.r; out.g += w[i] * col.g; out.b += w[i] * col.b;
        }
      }
      let fog = 0, sun = 0, tint = 0, bloom = 0, ts = 0, heat = 0, mist = 0, cold = 0;
      for (let i = 0; i < 4; i++) {
        const S = SEASONS[i];
        fog += w[i] * S.fog; sun += w[i] * S.sun; tint += w[i] * S.tintAmt; bloom += w[i] * S.bloom;
        ts += w[i] * S.treeScale; heat += w[i] * S.heat; mist += w[i] * S.mist; cold += w[i] * S.cold;
      }
      p.fogDensity = fog; p.sunFactor = sun; p.tintAmt = tint; p.bloom = bloom; p.treeScale = ts; p.heat = heat; p.mist = mist; p.cold = cold;
      env.wp = p;
    }

    /** Particle step (after DayNight update so fog / daylight are current). */
    updateParticles(dt, t, env) {
      const w = this.w, q = this.quality;
      // slowly varying wind: base drift + gusts
      const wx = (this.wind.x = Math.sin(t * 0.23) * 0.35 + 0.3 + Math.max(0, Math.sin(t * 0.7)) * 0.2 * w[2]);
      const wz = (this.wind.z = Math.cos(t * 0.17) * 0.22);
      const gy = env.islandY;

      this.leaves.update(dt, t, wx, wz, w[2] * q, gy);
      this.petals.update(dt, t, wx * 0.8, wz, w[0] * 0.85 * q, gy);
      this.snow.update(dt, t, wx * 0.5, wz * 0.5, w[3] * q, gy);

      // snow colour: bright by day, bluish-grey at night
      const day = 0.35 + 0.65 * env.daylight;
      this.snow.material.uniforms.uColor.value.setRGB(0.85 * day + 0.1, 0.92 * day + 0.08, 1.0 * day);

      // mist sprites: slow orbit, tinted by the current fog colour
      const mAmt = w[0];
      this.mistMat.opacity = mAmt * 0.42 * (0.5 + 0.5 * env.daylight) + mAmt * 0.12;
      this.mistMat.color.copy(this.scene.fog.color).lerp(this._tmp.setRGB(1, 1, 1), 0.35 + 0.4 * env.daylight);
      for (let i = 0; i < this.mist.length; i++) {
        const m = this.mist[i];
        m.a += m.sp * dt;
        m.s.visible = mAmt > 0.01;
        m.s.position.set(Math.cos(m.a) * m.r, gy + m.y + Math.sin(t * 0.3 + m.ph) * 0.5, Math.sin(m.a) * m.r);
      }

      // fireflies: warm summer nights (and a few in spring / autumn)
      const ffAmt = env.night * (w[1] + 0.35 * w[0] + 0.25 * w[2]);
      this.fireflies.visible = ffAmt > 0.01;
      if (this.fireflies.visible) {
        this.ffMat.opacity = ffAmt * (0.75 + 0.25 * Math.sin(t * 3.0));
        for (let i = 0; i < this.ff.length; i++) {
          const f = this.ff[i], a = f.a + t * f.s * 0.3;
          this.ffPos[i * 3] = Math.cos(a) * f.r + Math.sin(t * 0.9 + f.ph) * 0.8;
          this.ffPos[i * 3 + 1] = gy + f.y + Math.sin(t * 1.3 + f.ph * 2) * 0.5;
          this.ffPos[i * 3 + 2] = Math.sin(a) * f.r + Math.cos(t * 0.8 + f.ph) * 0.8;
        }
        this.fireflies.geometry.attributes.position.needsUpdate = true;
      }

      const st = this.stats;
      st.leaves = this.leaves.live; st.petals = this.petals.live; st.snow = this.snow.live;
      st.total = st.leaves + st.petals + st.snow;
    }
  }

  WeatherSystem.SEASONS = SEASONS;
  LI.WeatherSystem = WeatherSystem;
})();
