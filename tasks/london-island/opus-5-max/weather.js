/* =====================================================================
   weather.js — four season climate + pooled weather particles
   ---------------------------------------------------------------------
   SEASON MODEL
     `yearT` advances by dt/SEASON_SECONDS. floor(yearT) is the current
     season, the fraction is used to cross-fade into the next one over the
     last SEASON_BLEND seconds, producing a weight per season that always
     sums to 1. Every visual value (fog, grass, foliage, water, particle
     spawn rates, wind) is the weighted sum of the four season presets, so
     nothing ever pops — including a manual season switch, which simply
     fast-forwards `yearT`.

   PARTICLE POOLS  (no allocation after startup, no GC churn)
     * PointPool    — Points + custom shader (snow, mist, pollen/fireflies)
     * InstancedPool— InstancedMesh (maple leaves / blossom petals, rain)
     Both keep their live particles packed at the front of flat typed
     arrays. Recycling is a swap-with-last ("swap remove") which is O(1),
     and the draw call is limited with `setDrawRange` / `mesh.count`, so the
     GPU only ever touches live particles. Spawning is rate based with a
     fractional budget accumulator, and the maximum live count is scaled by
     the adaptive quality level.
   ===================================================================== */
(function (LDN) {
  'use strict';
  const M = LDN.M;
  const CFG = LDN.CFG;

  /* ================================================================== */
  /* Season presets                                                      */
  /* ================================================================== */
  const SEASONS = [
    {
      key: 'spring', name: 'Spring', cn: '春', icon: '🌸',
      fogDensity: 0.0104, fogTint: 0xeaf1f7, skyTint: 0xf0f5fb, sunTint: 0xf6f8ff,
      grass: 0x8ed45f, grassDark: 0x6ab84a, sand: 0xcbb389, rock: 0x8e8a7e,
      foliage: [0x9fdd63, 0xc2e87c, 0xf9bcd4],
      water: 0x7cb6ca, foam: 0xeef7fb, snowAmount: 0.0,
      leafRate: 15, leafColors: [0xf9bfd6, 0xfdf3f6, 0xd7ef9d], leafSize: [0.15, 0.30],
      leafFall: [0.55, 1.25], leafSway: 1.5, leafSpin: 2.6,
      rainRate: 175, snowRate: 0, mist: 1.0,
      moteColor: 0xeaf4ff, moteAlpha: 0.34, wind: 0.55
    },
    {
      key: 'summer', name: 'Summer', cn: '夏', icon: '☀️',
      fogDensity: 0.0032, fogTint: 0xfff2d9, skyTint: 0xfff9ec, sunTint: 0xfff1cc,
      grass: 0x74c452, grassDark: 0x58a43e, sand: 0xe2c998, rock: 0x978f7c,
      foliage: [0x53ae40, 0x6fc24c, 0x418f36],
      water: 0x32aadd, foam: 0xf4fcff, snowAmount: 0.0,
      leafRate: 2.2, leafColors: [0xb7e06a, 0x8ed05a, 0xdcef9a], leafSize: [0.12, 0.22],
      leafFall: [0.5, 1.0], leafSway: 1.1, leafSpin: 2.0,
      rainRate: 0, snowRate: 0, mist: 0.07,
      moteColor: 0xffe39a, moteAlpha: 0.55, wind: 0.3
    },
    {
      key: 'autumn', name: 'Autumn', cn: '秋', icon: '🍁',
      fogDensity: 0.0056, fogTint: 0xffe2bc, skyTint: 0xfff0d8, sunTint: 0xffdfae,
      grass: 0xaa9f4e, grassDark: 0x8b8140, sand: 0xd3b681, rock: 0x8d8472,
      foliage: [0xe4802a, 0xd4452c, 0xf0b32e],
      water: 0x4188ae, foam: 0xe9f2f7, snowAmount: 0.0,
      leafRate: 48, leafColors: [0xe4802a, 0xcf3f28, 0xf3b52c], leafSize: [0.26, 0.50],
      leafFall: [1.25, 2.6], leafSway: 2.1, leafSpin: 4.2,
      rainRate: 0, snowRate: 0, mist: 0.30,
      moteColor: 0xffd79c, moteAlpha: 0.40, wind: 1.0
    },
    {
      key: 'winter', name: 'Winter', cn: '冬', icon: '❄️',
      fogDensity: 0.0082, fogTint: 0xdfeaf8, skyTint: 0xeaf2ff, sunTint: 0xe8f0ff,
      grass: 0xe9f2fd, grassDark: 0xcfe0f2, sand: 0xe8eef7, rock: 0x9aa3b2,
      foliage: [0xe2ecf9, 0xcddcef, 0x93a6bb],
      water: 0x92cadf, foam: 0xffffff, snowAmount: 1.0,
      leafRate: 0, leafColors: [0xffffff, 0xeef6ff, 0xdfeaf8], leafSize: [0.14, 0.24],
      leafFall: [0.6, 1.2], leafSway: 1.2, leafSpin: 1.6,
      rainRate: 0, snowRate: 185, mist: 0.5,
      moteColor: 0xdcebff, moteAlpha: 0.45, wind: 0.78
    }
  ];

  /* ================================================================== */
  /* PointPool — pooled THREE.Points                                     */
  /* ================================================================== */
  function PointPool (max, material) {
    const THREE = window.THREE;
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.data = new Float32Array(max * 4);      // [phase, sway, baseSize, baseAlpha]

    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3);
    this.aSize = new THREE.BufferAttribute(this.size, 1);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1);
    if (THREE.DynamicDrawUsage) {
      this.aPos.setUsage(THREE.DynamicDrawUsage);
      this.aAlpha.setUsage(THREE.DynamicDrawUsage);
      this.aSize.setUsage(THREE.DynamicDrawUsage);
    }
    g.setAttribute('position', this.aPos);
    g.setAttribute('aSize', this.aSize);
    g.setAttribute('aAlpha', this.aAlpha);
    g.setDrawRange(0, 0);
    // particles move far from the origin; skip culling instead of
    // recomputing bounds every frame
    this.geometry = g;
    this.material = material;
    this.points = new THREE.Points(g, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }
  PointPool.prototype.spawn = function (x, y, z, vx, vy, vz, size, alpha, phase, sway) {
    if (this.count >= this.max) return -1;
    const i = this.count++;
    const i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.size[i] = size; this.alpha[i] = alpha;
    this.data[i4] = phase; this.data[i4 + 1] = sway;
    this.data[i4 + 2] = size; this.data[i4 + 3] = alpha;
    return i;
  };
  /** O(1) recycle: move the last live particle into the freed slot */
  PointPool.prototype.kill = function (i) {
    const last = --this.count;
    if (i === last) return;
    const a = i * 3, b = last * 3, c = i * 4, d = last * 4;
    this.pos[a] = this.pos[b]; this.pos[a + 1] = this.pos[b + 1]; this.pos[a + 2] = this.pos[b + 2];
    this.vel[a] = this.vel[b]; this.vel[a + 1] = this.vel[b + 1]; this.vel[a + 2] = this.vel[b + 2];
    this.size[i] = this.size[last]; this.alpha[i] = this.alpha[last];
    this.data[c] = this.data[d]; this.data[c + 1] = this.data[d + 1];
    this.data[c + 2] = this.data[d + 2]; this.data[c + 3] = this.data[d + 3];
  };
  PointPool.prototype.flush = function () {
    this.geometry.setDrawRange(0, this.count);
    this.aPos.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.points.visible = this.count > 0 && this.material.uniforms.uOpacity.value > 0.004;
  };

  /* ================================================================== */
  /* InstancedPool — pooled THREE.InstancedMesh                          */
  /* ================================================================== */
  function InstancedPool (max, geometry, material) {
    const THREE = window.THREE;
    this.max = max;
    this.count = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.rot = new Float32Array(max * 3);       // current euler
    this.spin = new Float32Array(max * 3);      // angular velocity
    this.data = new Float32Array(max * 4);      // [phase, sway, scale, fade]
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    if (THREE.DynamicDrawUsage) this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = 5;
  }
  InstancedPool.prototype.spawn = function (x, y, z, vx, vy, vz, scale, phase, sway, sx, sy, sz) {
    if (this.count >= this.max) return -1;
    const i = this.count++;
    const i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.rot[i3] = Math.random() * 6.283; this.rot[i3 + 1] = Math.random() * 6.283; this.rot[i3 + 2] = Math.random() * 6.283;
    this.spin[i3] = sx; this.spin[i3 + 1] = sy; this.spin[i3 + 2] = sz;
    this.data[i4] = phase; this.data[i4 + 1] = sway; this.data[i4 + 2] = scale; this.data[i4 + 3] = 1;
    return i;
  };
  InstancedPool.prototype.kill = function (i) {
    const last = --this.count;
    if (i === last) return;
    const a = i * 3, b = last * 3, c = i * 4, d = last * 4;
    for (let k = 0; k < 3; k++) {
      this.pos[a + k] = this.pos[b + k];
      this.vel[a + k] = this.vel[b + k];
      this.rot[a + k] = this.rot[b + k];
      this.spin[a + k] = this.spin[b + k];
    }
    for (let k = 0; k < 4; k++) this.data[c + k] = this.data[d + k];
  };
  InstancedPool.prototype.flush = function () {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = this.count > 0;
  };

  /* ================================================================== */
  /* WeatherSystem                                                       */
  /* ================================================================== */
  function WeatherSystem (scene, opts) {
    const THREE = window.THREE;
    const Art = LDN.Art;
    opts = opts || {};

    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.yearT = opts.startSeason === undefined ? 0.12 : opts.startSeason + 0.12;
    this.speed = 1;
    this.paused = false;
    this.skipRate = 0;
    this.skipLeft = 0;
    this.quality = 1;

    this.weights = [0, 0, 0, 0];
    this.wind = new THREE.Vector3(0.6, 0, 0.25);
    this.windPhase = 0;

    /* blended style consumed by the world (grass, foliage, water…) */
    this.style = {
      grass: new THREE.Color(), grassDark: new THREE.Color(), sand: new THREE.Color(),
      rock: new THREE.Color(), water: new THREE.Color(), foam: new THREE.Color(),
      foliage: [new THREE.Color(), new THREE.Color(), new THREE.Color()],
      fogTint: new THREE.Color(), skyTint: new THREE.Color(), sunTint: new THREE.Color(),
      snowAmount: 0, fogDensity: 0.005, mist: 0, wind: 0.5
    };
    this._tmp = new THREE.Color();
    this._mtx = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._eul = new THREE.Euler();
    this._v3 = new THREE.Vector3();
    this._scaleV = new THREE.Vector3(1, 1, 1);

    this._budget = { leaf: 0, snow: 0, rain: 0 };
    this._rng = LDN.makeRng(CFG.SEED + 777);

    this._buildLeaves();
    this._buildRain();
    this._buildSnow();
    this._buildMist();
    this._buildMotes();
    this._buildGroundFog();
    this.update(0, 0, null);
  }

  /* ----------------------------- builders ----------------------------- */

  /** stylised leaf outline generated in polar coordinates (no bezier risk) */
  WeatherSystem.prototype._leafShape = function (kind) {
    const THREE = window.THREE;
    const shape = new THREE.Shape();
    const N = 40;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      let x, y;
      if (kind === 0) {           // maple: five lobes
        const r = 0.62 + 0.30 * Math.cos(5 * a) + 0.08 * Math.cos(10 * a);
        x = c * r * 0.80; y = s * r;
      } else if (kind === 1) {    // pointed teardrop leaf
        x = 0.40 * c * (1 - 0.28 * s);
        y = 0.95 * s;
      } else {                    // round blossom petal
        const r = 0.55 + 0.18 * Math.sin(a * 2) + 0.07 * Math.cos(a * 3);
        x = c * r * 0.92; y = s * r;
      }
      i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y);
    }
    return new THREE.ShapeGeometry(shape, 2);
  };

  WeatherSystem.prototype._buildLeaves = function () {
    const THREE = window.THREE;
    const Art = LDN.Art;
    const per = 190;
    this.leafPools = [];
    this.leafMats = [];
    for (let k = 0; k < 3; k++) {
      const geo = this._leafShape(k);
      const mat = Art.toon(SEASONS[2].leafColors[k], {
        ramp: 'flat', side: THREE.DoubleSide,
        emissive: SEASONS[2].leafColors[k], emissiveIntensity: 0.22
      });
      const pool = new InstancedPool(per, geo, mat);
      this.leafMats.push(mat);
      this.leafPools.push(pool);
      this.group.add(pool.mesh);
    }
  };

  WeatherSystem.prototype._buildRain = function () {
    const THREE = window.THREE;
    const geo = new THREE.PlaneGeometry(0.035, 0.95);
    const mat = LDN.Art.basic(0xcfe8f7, { transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, fog: true });
    this.rain = new InstancedPool(520, geo, mat);
    this.rainMat = mat;
    this.group.add(this.rain.mesh);
  };

  WeatherSystem.prototype._buildSnow = function () {
    this.snowMat = LDN.Art.pointField({ color: 0xffffff, opacity: 1, soft: 0.1, fogAmount: 0.75 });
    this.snow = new PointPool(1700, this.snowMat);
    this.group.add(this.snow.points);
  };

  WeatherSystem.prototype._buildMist = function () {
    this.mistMat = LDN.Art.pointField({ color: 0xeef4ff, opacity: 0, soft: 0.46, fogAmount: 0.4 });
    this.mist = new PointPool(150, this.mistMat);
    this.group.add(this.mist.points);
    // pre-fill: mist is always alive, only its opacity changes with the season
    const rng = this._rng;
    for (let i = 0; i < 150; i++) {
      const a = rng() * 6.283, r = Math.sqrt(rng()) * 44;
      this.mist.spawn(
        Math.cos(a) * r, rng.range(1.5, 13), Math.sin(a) * r,
        rng.range(-0.5, 0.5), 0, rng.range(-0.5, 0.5),
        rng.range(11, 26), rng.range(0.25, 0.8), rng() * 6.283, rng.range(0.3, 1)
      );
    }
    this.mist.flush();
  };

  WeatherSystem.prototype._buildMotes = function () {
    this.moteMat = LDN.Art.pointField({ color: 0xffe39a, opacity: 0, soft: 0.06, additive: true, fogAmount: 0.5 });
    this.motes = new PointPool(220, this.moteMat);
    this.group.add(this.motes.points);
    const rng = this._rng;
    for (let i = 0; i < 220; i++) {
      const a = rng() * 6.283, r = Math.sqrt(rng()) * 32;
      this.motes.spawn(
        Math.cos(a) * r, rng.range(1.5, 16), Math.sin(a) * r,
        rng.range(-0.35, 0.35), rng.range(-0.05, 0.22), rng.range(-0.35, 0.35),
        rng.range(0.1, 0.28), rng.range(0.3, 1), rng() * 6.283, rng.range(0.4, 1.6)
      );
    }
    this.motes.flush();
  };

  /** three slowly rotating haze discs — cheap volumetric ground mist */
  WeatherSystem.prototype._buildGroundFog = function () {
    const THREE = window.THREE;
    this.fogDiscs = [];
    for (let i = 0; i < 3; i++) {
      const mat = LDN.Art.basic(0xeaf2ff, {
        map: LDN.Art.tex.glow, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide, fog: false
      });
      const m = new THREE.Mesh(LDN.Art.plane(1, 1), mat);
      m.rotation.x = -Math.PI / 2;
      m.scale.set(110 - i * 14, 96 - i * 12, 1);
      m.position.set(0, 2.6 + i * 2.3, 0);
      m.renderOrder = 4;
      this.fogDiscs.push(m);
      this.group.add(m);
    }
  };

  /* ----------------------------- seasons ----------------------------- */

  /** weights for the 4 seasons; exactly two are non-zero while cross-fading */
  WeatherSystem.prototype._computeWeights = function () {
    const w = this.weights;
    w[0] = w[1] = w[2] = w[3] = 0;
    const base = Math.floor(this.yearT) % 4;
    const frac = this.yearT - Math.floor(this.yearT);
    const blendSpan = CFG.SEASON_BLEND / CFG.SEASON_SECONDS;
    const b = M.smoothstep(1 - blendSpan, 1, frac);
    w[base] = 1 - b;
    w[(base + 1) % 4] = b;
    return w;
  };

  WeatherSystem.prototype._blendStyle = function () {
    const w = this.weights;
    const s = this.style;
    const tmp = this._tmp;
    s.grass.setRGB(0, 0, 0); s.grassDark.setRGB(0, 0, 0); s.sand.setRGB(0, 0, 0);
    s.rock.setRGB(0, 0, 0); s.water.setRGB(0, 0, 0); s.foam.setRGB(0, 0, 0);
    s.fogTint.setRGB(0, 0, 0); s.skyTint.setRGB(0, 0, 0); s.sunTint.setRGB(0, 0, 0);
    s.foliage[0].setRGB(0, 0, 0); s.foliage[1].setRGB(0, 0, 0); s.foliage[2].setRGB(0, 0, 0);
    s.snowAmount = 0; s.fogDensity = 0; s.mist = 0; s.wind = 0;
    for (let i = 0; i < 4; i++) {
      const k = w[i];
      if (k <= 0) continue;
      const S = SEASONS[i];
      s.grass.add(tmp.setHex(S.grass).multiplyScalar(k));
      s.grassDark.add(tmp.setHex(S.grassDark).multiplyScalar(k));
      s.sand.add(tmp.setHex(S.sand).multiplyScalar(k));
      s.rock.add(tmp.setHex(S.rock).multiplyScalar(k));
      s.water.add(tmp.setHex(S.water).multiplyScalar(k));
      s.foam.add(tmp.setHex(S.foam).multiplyScalar(k));
      s.fogTint.add(tmp.setHex(S.fogTint).multiplyScalar(k));
      s.skyTint.add(tmp.setHex(S.skyTint).multiplyScalar(k));
      s.sunTint.add(tmp.setHex(S.sunTint).multiplyScalar(k));
      for (let f = 0; f < 3; f++) s.foliage[f].add(tmp.setHex(S.foliage[f]).multiplyScalar(k));
      s.snowAmount += S.snowAmount * k;
      s.fogDensity += S.fogDensity * k;
      s.mist += S.mist * k;
      s.wind += S.wind * k;
    }
    return s;
  };

  WeatherSystem.prototype.seasonIndex = function () {
    // report the dominant season (what the HUD shows)
    let bi = 0;
    for (let i = 1; i < 4; i++) if (this.weights[i] > this.weights[bi]) bi = i;
    return bi;
  };
  WeatherSystem.prototype.season = function () { return SEASONS[this.seasonIndex()]; };
  WeatherSystem.prototype.seasons = function () { return SEASONS; };

  /** Fast-forward the year so the requested season arrives within ~1s. */
  WeatherSystem.prototype.skipToSeason = function (index) {
    const want = index + 0.3;
    let d = want - this.yearT;
    while (d < 0) d += 4;
    while (d >= 4) d -= 4;
    if (d < 0.02) return;
    this.skipLeft = d;
    this.skipRate = Math.max(1.6, d / 0.85);
    this.paused = false;
  };
  WeatherSystem.prototype.nextSeason = function () {
    this.skipToSeason((this.seasonIndex() + 1) % 4);
  };

  /* ----------------------------- update ----------------------------- */

  WeatherSystem.prototype.update = function (dt, elapsed, ctx) {
    /* --- advance the year ------------------------------------------- */
    let adv = (this.paused ? 0 : this.speed) * dt / CFG.SEASON_SECONDS;
    if (this.skipLeft > 0) {
      const step = Math.min(this.skipLeft, this.skipRate * dt);
      this.skipLeft -= step;
      adv += step;
    }
    this.yearT += adv;
    if (this.yearT >= 4) this.yearT -= 4;

    this._computeWeights();
    const style = this._blendStyle();

    /* --- wind: slow gusts, shared by every particle ----------------- */
    this.windPhase += dt * 0.37;
    const gust = 0.65 + 0.35 * Math.sin(this.windPhase) + 0.18 * Math.sin(this.windPhase * 2.7);
    const ws = style.wind * gust;
    this.wind.set(Math.cos(this.windPhase * 0.23) * ws, 0, Math.sin(this.windPhase * 0.19) * ws * 0.8);

    if (!ctx) return style;     // first call during construction

    /* --- atmosphere ------------------------------------------------- */
    const fog = ctx.scene.fog;
    if (fog) {
      fog.density = style.fogDensity * (ctx.dayNight ? ctx.dayNight.fogMul : 1);
    }

    /* --- particle systems ------------------------------------------ */
    const q = this.quality;
    this._updateLeaves(dt, elapsed, ctx, q);
    this._updateRain(dt, elapsed, ctx, q);
    this._updateSnow(dt, elapsed, ctx, q);
    this._updateMist(dt, elapsed, ctx);
    this._updateMotes(dt, elapsed, ctx);
    this._updateGroundFog(dt, elapsed, ctx);

    /* --- season colours on the particles --------------------------- */
    const w = this.weights;
    for (let k = 0; k < 3; k++) {
      const c = this._tmp.setRGB(0, 0, 0);
      const t2 = new_tmpColor();
      for (let i = 0; i < 4; i++) {
        if (w[i] <= 0) continue;
        c.add(t2.setHex(SEASONS[i].leafColors[k]).multiplyScalar(w[i]));
      }
      this.leafMats[k].color.copy(c);
      if (this.leafMats[k].emissive) this.leafMats[k].emissive.copy(c);
    }
    return style;
  };

  // tiny helper so _blendStyle's scratch colour is not clobbered
  let _tmpColor = null;
  function new_tmpColor () {
    if (!_tmpColor) _tmpColor = new window.THREE.Color();
    return _tmpColor;
  }

  /* ---------------------------- leaves ----------------------------- */
  /* Physics: terminal-velocity fall + horizontal sine sway + tumbling
     rotation around all three axes + shared wind. Leaves shrink out in
     the last 1.5 units so they never pop at ground level.              */
  WeatherSystem.prototype._updateLeaves = function (dt, elapsed, ctx, q) {
    const w = this.weights;
    let rate = 0, sway = 0, spin = 0, fallLo = 1, fallHi = 2, sLo = 0.2, sHi = 0.4;
    for (let i = 0; i < 4; i++) {
      const k = w[i]; if (k <= 0) continue;
      const S = SEASONS[i];
      rate += S.leafRate * k; sway += S.leafSway * k; spin += S.leafSpin * k;
      fallLo += (S.leafFall[0] - 1) * k; fallHi += (S.leafFall[1] - 2) * k;
      sLo += (S.leafSize[0] - 0.2) * k; sHi += (S.leafSize[1] - 0.4) * k;
    }
    const pools = this.leafPools;
    const maxActive = Math.floor(pools[0].max * q);
    const rng = this._rng;

    /* spawn with a fractional budget so the rate is frame-rate independent */
    this._budget.leaf += rate * dt * q;
    while (this._budget.leaf >= 1) {
      this._budget.leaf -= 1;
      const pool = pools[(rng() * 3) | 0];
      if (pool.count >= maxActive) break;
      const a = rng() * 6.283;
      const fromCanopy = rng() < 0.3;
      const r = fromCanopy ? rng.range(9, 30) : Math.sqrt(rng()) * 38;
      const y = fromCanopy ? rng.range(4.5, 10) : rng.range(14, 40);
      pool.spawn(
        Math.cos(a) * r, y, Math.sin(a) * r,
        0, -rng.range(fallLo, fallHi), 0,
        rng.range(sLo, sHi), rng() * 6.283, rng.range(0.5, 1.4) * sway,
        rng.range(-1, 1) * spin, rng.range(-1, 1) * spin, rng.range(-1, 1) * spin
      );
    }

    const wx = this.wind.x, wz = this.wind.z;
    for (let p = 0; p < pools.length; p++) {
      const pool = pools[p];
      for (let i = pool.count - 1; i >= 0; i--) {
        const i3 = i * 3, i4 = i * 4;
        const phase = pool.data[i4], swayAmp = pool.data[i4 + 1];
        // sideways flutter (two frequencies = natural, non-repetitive motion)
        const s = Math.sin(elapsed * 1.9 + phase) * swayAmp + Math.sin(elapsed * 3.7 + phase * 1.7) * swayAmp * 0.35;
        pool.pos[i3] += (wx + s) * dt;
        pool.pos[i3 + 2] += (wz + s * 0.6) * dt;
        pool.pos[i3 + 1] += pool.vel[i3 + 1] * dt;
        pool.rot[i3] += pool.spin[i3] * dt;
        pool.rot[i3 + 1] += pool.spin[i3 + 1] * dt;
        pool.rot[i3 + 2] += pool.spin[i3 + 2] * dt;

        const y = pool.pos[i3 + 1];
        const px = pool.pos[i3], pz = pool.pos[i3 + 2];
        if (y < 0.35 || px * px + pz * pz > 52 * 52 || pool.count > maxActive) {
          pool.kill(i);
          continue;
        }
        // shrink into the ground
        const fade = M.clamp((y - 0.5) / 1.6, 0.05, 1);
        const sc = pool.data[i4 + 2] * fade;
        this._eul.set(pool.rot[i3], pool.rot[i3 + 1], pool.rot[i3 + 2]);
        this._quat.setFromEuler(this._eul);
        this._v3.set(px, y, pz);
        this._scaleV.set(sc, sc, sc);
        this._mtx.compose(this._v3, this._quat, this._scaleV);
        pool.mesh.setMatrixAt(i, this._mtx);
      }
      pool.flush();
    }
  };

  /* ----------------------------- rain ------------------------------ */
  WeatherSystem.prototype._updateRain = function (dt, elapsed, ctx, q) {
    const w = this.weights;
    let rate = 0;
    for (let i = 0; i < 4; i++) rate += SEASONS[i].rainRate * w[i];
    const pool = this.rain;
    const maxActive = Math.floor(pool.max * q);
    const rng = this._rng;

    this._budget.rain += rate * dt * q;
    while (this._budget.rain >= 1) {
      this._budget.rain -= 1;
      if (pool.count >= maxActive) break;
      const a = rng() * 6.283, r = Math.sqrt(rng()) * 40;
      pool.spawn(
        Math.cos(a) * r, rng.range(18, 40), Math.sin(a) * r,
        0, -rng.range(15, 22), 0,
        rng.range(0.7, 1.5), 0, 0, 0, 0, 0
      );
    }
    this.rainMat.opacity = 0.5 * M.clamp(rate / 90, 0, 1);

    // drops are billboarded to the camera yaw and tilted into the wind
    const yaw = ctx.camYaw || 0;
    const slant = Math.atan2(this.wind.x * 0.55, 16);
    for (let i = pool.count - 1; i >= 0; i--) {
      const i3 = i * 3, i4 = i * 4;
      pool.pos[i3] += this.wind.x * 0.55 * dt;
      pool.pos[i3 + 2] += this.wind.z * 0.55 * dt;
      pool.pos[i3 + 1] += pool.vel[i3 + 1] * dt;
      if (pool.pos[i3 + 1] < 0.6 || pool.count > maxActive) { pool.kill(i); continue; }
      const sc = pool.data[i4 + 2];
      this._eul.set(0, yaw, -slant);
      this._quat.setFromEuler(this._eul);
      this._v3.set(pool.pos[i3], pool.pos[i3 + 1], pool.pos[i3 + 2]);
      this._scaleV.set(1, sc, 1);
      this._mtx.compose(this._v3, this._quat, this._scaleV);
      pool.mesh.setMatrixAt(i, this._mtx);
    }
    pool.flush();
  };

  /* ----------------------------- snow ------------------------------ */
  WeatherSystem.prototype._updateSnow = function (dt, elapsed, ctx, q) {
    const w = this.weights;
    let rate = 0;
    for (let i = 0; i < 4; i++) rate += SEASONS[i].snowRate * w[i];
    const pool = this.snow;
    const maxActive = Math.floor(pool.max * q);
    const rng = this._rng;

    this._budget.snow += rate * dt * q;
    while (this._budget.snow >= 1) {
      this._budget.snow -= 1;
      if (pool.count >= maxActive) break;
      const a = rng() * 6.283, r = Math.sqrt(rng()) * 42;
      // while the pool is still filling, seed flakes through the whole
      // column so a manual switch to winter looks instantly snowy
      const low = pool.count < maxActive * 0.4 ? 2 : 26;
      pool.spawn(
        Math.cos(a) * r, rng.range(low, 46), Math.sin(a) * r,
        0, -rng.range(1.9, 4.2), 0,
        rng.range(0.22, 0.52), rng.range(0.55, 1), rng() * 6.283, rng.range(0.35, 1.1)
      );
    }
    this.snowMat.uniforms.uOpacity.value = M.clamp(rate / 120, 0, 1);

    const wx = this.wind.x, wz = this.wind.z;
    for (let i = pool.count - 1; i >= 0; i--) {
      const i3 = i * 3, i4 = i * 4;
      const phase = pool.data[i4], sway = pool.data[i4 + 1];
      // flakes wobble on two axes and drift with the wind
      pool.pos[i3] += (wx * 0.8 + Math.sin(elapsed * 1.4 + phase) * sway) * dt;
      pool.pos[i3 + 2] += (wz * 0.8 + Math.cos(elapsed * 1.15 + phase * 1.3) * sway) * dt;
      pool.pos[i3 + 1] += pool.vel[i3 + 1] * dt;
      const y = pool.pos[i3 + 1];
      const px = pool.pos[i3], pz = pool.pos[i3 + 2];
      if (y < 0.5 || px * px + pz * pz > 54 * 54 || pool.count > maxActive) { pool.kill(i); continue; }
      pool.alpha[i] = pool.data[i4 + 3] * M.clamp((y - 0.6) / 1.8, 0, 1);
    }
    pool.flush();
  };

  /* ----------------------------- mist ------------------------------ */
  WeatherSystem.prototype._updateMist = function (dt, elapsed, ctx) {
    const pool = this.mist;
    const target = this.style.mist;
    const u = this.mistMat.uniforms;
    u.uOpacity.value = M.damp(u.uOpacity.value, target * 0.17, 2.2, dt);
    // the mist always wears the colour of the current atmosphere
    if (ctx.scene.fog) u.uColor.value.copy(ctx.scene.fog.color).lerp(WHITE(), 0.35);
    for (let i = pool.count - 1; i >= 0; i--) {
      const i3 = i * 3, i4 = i * 4;
      const phase = pool.data[i4];
      pool.pos[i3] += (this.wind.x * 0.22 + Math.sin(elapsed * 0.21 + phase) * 0.35) * dt;
      pool.pos[i3 + 2] += (this.wind.z * 0.22 + Math.cos(elapsed * 0.17 + phase) * 0.35) * dt;
      pool.pos[i3 + 1] += Math.sin(elapsed * 0.3 + phase * 2) * 0.12 * dt;
      const px = pool.pos[i3], pz = pool.pos[i3 + 2];
      const d2 = px * px + pz * pz;
      if (d2 > 48 * 48) {            // wrap back to the other side
        pool.pos[i3] = -px * 0.92;
        pool.pos[i3 + 2] = -pz * 0.92;
      }
    }
    pool.flush();
  };

  /* --------------------- pollen / fireflies ------------------------ */
  WeatherSystem.prototype._updateMotes = function (dt, elapsed, ctx) {
    const pool = this.motes;
    const u = this.moteMat.uniforms;
    const night = ctx.dayNight ? ctx.dayNight.lightsOn : 0;
    let alpha = 0;
    const w = this.weights;
    for (let i = 0; i < 4; i++) { alpha += SEASONS[i].moteAlpha * w[i]; }
    // by day these are pollen/dust; at night they become warm fireflies
    this._tmp.setRGB(0, 0, 0);
    const t2 = new_tmpColor();
    for (let i = 0; i < 4; i++) {
      if (w[i] <= 0) continue;
      this._tmp.add(t2.setHex(SEASONS[i].moteColor).multiplyScalar(w[i]));
    }
    u.uColor.value.copy(this._tmp).lerp(t2.setHex(0xffb257), night * 0.75);
    u.uOpacity.value = M.damp(u.uOpacity.value, alpha * (0.55 + night * 0.85), 1.8, dt);

    for (let i = pool.count - 1; i >= 0; i--) {
      const i3 = i * 3, i4 = i * 4;
      const phase = pool.data[i4], sway = pool.data[i4 + 1];
      pool.pos[i3] += (pool.vel[i3] + Math.sin(elapsed * 0.9 + phase) * sway * 0.5) * dt;
      pool.pos[i3 + 1] += (pool.vel[i3 + 1] + Math.sin(elapsed * 0.7 + phase * 1.6) * 0.25) * dt;
      pool.pos[i3 + 2] += (pool.vel[i3 + 2] + Math.cos(elapsed * 0.8 + phase * 1.3) * sway * 0.5) * dt;
      const px = pool.pos[i3], py = pool.pos[i3 + 1], pz = pool.pos[i3 + 2];
      if (py > 19 || py < 1) pool.vel[i3 + 1] *= -1;
      if (px * px + pz * pz > 36 * 36) { pool.pos[i3] = -px * 0.9; pool.pos[i3 + 2] = -pz * 0.9; }
      // gentle firefly pulse
      pool.alpha[i] = pool.data[i4 + 3] * (0.45 + 0.55 * Math.abs(Math.sin(elapsed * 1.6 + phase * 3)));
    }
    pool.flush();
  };

  WeatherSystem.prototype._updateGroundFog = function (dt, elapsed, ctx) {
    const amount = this.style.mist;
    for (let i = 0; i < this.fogDiscs.length; i++) {
      const d = this.fogDiscs[i];
      d.rotation.z += dt * (0.015 + i * 0.008);
      d.position.y = 2.6 + i * 2.3 + Math.sin(elapsed * 0.25 + i) * 0.5;
      const o = amount * (0.14 - i * 0.025);
      d.material.opacity = M.damp(d.material.opacity, Math.max(0, o), 2.0, dt);
      d.visible = d.material.opacity > 0.005;
      if (ctx.scene.fog) d.material.color.copy(ctx.scene.fog.color).lerp(WHITE(), 0.45);
    }
  };

  /** keep the pooled shader materials in sync with the scene fog */
  WeatherSystem.prototype.syncFog = function (fog, pixelScale) {
    const mats = [this.snowMat, this.mistMat, this.moteMat];
    for (let i = 0; i < mats.length; i++) {
      const u = mats[i].uniforms;
      if (fog) {
        u.uFogColor.value.copy(fog.color);
        u.uFogDensity.value = fog.density;
      }
      if (pixelScale) u.uScale.value = pixelScale;
    }
  };

  WeatherSystem.prototype.activeParticles = function () {
    let n = this.snow.count + this.mist.count + this.motes.count + this.rain.count;
    for (let i = 0; i < this.leafPools.length; i++) n += this.leafPools[i].count;
    return n;
  };

  let _white = null;
  function WHITE () {
    if (!_white) _white = new window.THREE.Color(0xffffff);
    return _white;
  }

  LDN.WeatherSystem = WeatherSystem;
  LDN.SEASONS = SEASONS;
  LDN.PointPool = PointPool;
  LDN.InstancedPool = InstancedPool;
})(window.LDN);
