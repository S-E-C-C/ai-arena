// Pooled particle systems (snow / falling leaves / spring mist-sparkle / summer pollen)
// plus the four-season state machine that blends between them and drives fog + palette.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  // ---- Generic InstancedMesh-backed pool (used for leaves, which need per-particle
  // rotation/orientation that simple point sprites cannot express). All `count` slots
  // are allocated once; `setActiveCount` only changes how many are *drawn*
  // (InstancedMesh.count) and simulated, so there is no per-season allocation churn.
  LDN.ParticlePool = function (THREE, opts) {
    this.count = opts.count;
    this.mesh = new THREE.InstancedMesh(opts.geometry, opts.material, this.count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.count = 0;
    this.object3D = this.mesh;

    this._dummy = new THREE.Object3D();
    this._step = opts.step;
    this.bounds = opts.bounds || {};

    var rng = LDN.makeRng(opts.seed || 42);
    this.particles = [];
    for (var i = 0; i < this.count; i++) this.particles.push(opts.init(rng, this.bounds));
    this.activeCount = 0;
  };

  LDN.ParticlePool.prototype.setActiveCount = function (n) {
    this.activeCount = LDN.clamp(Math.round(n), 0, this.count);
    this.mesh.count = this.activeCount;
  };

  LDN.ParticlePool.prototype.update = function (dt, elapsed) {
    var n = this.activeCount;
    if (n <= 0) return;
    for (var i = 0; i < n; i++) {
      this._step(this.particles[i], dt, elapsed, this._dummy, this.bounds);
      this.mesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  };

  // ---- Points-backed pool (snow, spring sparkle, summer pollen). THREE.Points sprites
  // always face the camera for free, which suits soft round glow/snow sprites far better
  // than rotating flat instanced quads would. `setDrawRange` plays the same role here
  // that `InstancedMesh.count` plays above: a cheap way to show only a season-weighted
  // prefix of an already-allocated, never-reallocated buffer.
  LDN.PointsPool = function (THREE, opts) {
    this.count = opts.count;
    var positions = new Float32Array(this.count * 3);
    var geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", this.posAttr);
    geo.setDrawRange(0, 0);
    this.points = new THREE.Points(geo, opts.material);
    this.points.frustumCulled = false;
    this.object3D = this.points;

    this._step = opts.step;
    this.bounds = opts.bounds || {};
    this._out = [0, 0, 0];

    var rng = LDN.makeRng(opts.seed || 7);
    this.particles = [];
    for (var i = 0; i < this.count; i++) this.particles.push(opts.init(rng, this.bounds));
    this.activeCount = 0;

    var arr = this.posAttr.array;
    for (var j = 0; j < this.count; j++) {
      arr[j * 3] = this.particles[j].x;
      arr[j * 3 + 1] = this.particles[j].y;
      arr[j * 3 + 2] = this.particles[j].z;
    }
    this.posAttr.needsUpdate = true;
  };

  LDN.PointsPool.prototype.setActiveCount = function (n) {
    this.activeCount = LDN.clamp(Math.round(n), 0, this.count);
    this.points.geometry.setDrawRange(0, this.activeCount);
  };

  LDN.PointsPool.prototype.update = function (dt, elapsed) {
    var n = this.activeCount;
    if (n <= 0) return;
    var arr = this.posAttr.array;
    var out = this._out;
    for (var i = 0; i < n; i++) {
      this._step(this.particles[i], dt, elapsed, out, this.bounds);
      arr[i * 3] = out[0];
      arr[i * 3 + 1] = out[1];
      arr[i * 3 + 2] = out[2];
    }
    this.posAttr.needsUpdate = true;
  };

  // ---- Per-type init/step behaviours -------------------------------------

  function initSnow(rng, b) {
    return {
      x: (rng() - 0.5) * 2 * b.radius,
      z: (rng() - 0.5) * 2 * b.radius,
      y: LDN.lerp(b.bottomY, b.topY, rng()),
      speed: LDN.lerp(1.3, 2.8, rng()),
      drift: LDN.lerp(0.3, 1.0, rng()),
      driftPhase: rng() * Math.PI * 2,
    };
  }
  // Snow falls straight-ish down with a lazy side-to-side drift; recycles to the top
  // once below the island so the pool never needs to grow or allocate mid-flight.
  function stepSnow(p, dt, elapsed, out, b) {
    p.y -= p.speed * dt;
    if (p.y < b.bottomY) {
      p.y = b.topY;
      p.x = (Math.random() - 0.5) * 2 * b.radius;
      p.z = (Math.random() - 0.5) * 2 * b.radius;
    }
    var dx = Math.sin(elapsed * 0.6 + p.driftPhase) * p.drift;
    out[0] = p.x + dx;
    out[1] = p.y;
    out[2] = p.z;
  }

  function initFloaty(rng, b) {
    return {
      x: (rng() - 0.5) * 2 * b.radius,
      z: (rng() - 0.5) * 2 * b.radius,
      y: LDN.lerp(b.bottomY, b.topY * 0.55, rng()),
      rise: LDN.lerp(0.15, 0.5, rng()),
      driftPhase: rng() * Math.PI * 2,
      driftAmp: LDN.lerp(0.6, 1.6, rng()),
    };
  }
  // Mist sparkle (spring) / pollen (summer): slow upward float with a gentle circular
  // drift, recycling back to the bottom once it rises out of frame.
  function stepFloaty(p, dt, elapsed, out, b) {
    p.y += p.rise * dt;
    if (p.y > b.topY * 0.55) p.y = b.bottomY;
    var dx = Math.sin(elapsed * 0.3 + p.driftPhase) * p.driftAmp;
    var dz = Math.cos(elapsed * 0.25 + p.driftPhase) * p.driftAmp;
    out[0] = p.x + dx;
    out[1] = p.y;
    out[2] = p.z + dz;
  }

  function initLeaf(rng, b) {
    return {
      x: (rng() - 0.5) * 2 * b.radius,
      z: (rng() - 0.5) * 2 * b.radius,
      y: LDN.lerp(b.bottomY, b.topY, rng()),
      speed: LDN.lerp(0.9, 1.8, rng()),
      swayAmp: LDN.lerp(1.2, 2.6, rng()),
      swayFreq: LDN.lerp(0.5, 1.3, rng()),
      swayPhase: rng() * Math.PI * 2,
      rotSpeed: LDN.lerp(1.0, 3.2, rng()) * (rng() < 0.5 ? 1 : -1),
      tilt: rng() * Math.PI * 2,
      rot: rng() * Math.PI * 2,
      scale: LDN.lerp(0.45, 0.8, rng()),
    };
  }
  // Leaves fall slower than snow and add a pronounced rotation + left/right sway,
  // as required for the autumn maple-leaf look.
  function stepLeaf(p, dt, elapsed, dummy, b) {
    p.y -= p.speed * dt;
    if (p.y < b.bottomY) {
      p.y = b.topY;
      p.x = (Math.random() - 0.5) * 2 * b.radius;
      p.z = (Math.random() - 0.5) * 2 * b.radius;
    }
    p.rot += p.rotSpeed * dt;
    var sway = Math.sin(elapsed * p.swayFreq + p.swayPhase) * p.swayAmp;
    var sway2 = Math.cos(elapsed * p.swayFreq * 0.7 + p.swayPhase) * p.swayAmp * 0.5;
    dummy.position.set(p.x + sway, p.y, p.z + sway2);
    dummy.rotation.set(p.tilt, p.rot, p.rot * 0.7);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
  }

  // ---- WeatherSystem: owns every pool + the season blend state machine --------

  LDN.WeatherSystem = function (THREE, opts) {
    opts = opts || {};
    this.THREE = THREE;
    var radius = opts.islandRadius || 30;
    var topY = opts.topY !== undefined ? opts.topY : 4;
    var bounds = {
      radius: radius * 1.15,
      topY: topY + (opts.spawnHeight || 26),
      bottomY: topY - (opts.belowDepth || 22),
    };
    this.bounds = bounds;
    this.group = new THREE.Group();

    var snowTex = LDN.makeSnowflakeTexture(THREE);
    var leafTex = LDN.makeLeafTexture(THREE);
    var sparkleTex = LDN.makeDiscTexture(THREE, "255,255,255", 0.1);
    var pollenTex = LDN.makeDiscTexture(THREE, "255,230,150", 0.15);

    this.snow = new LDN.PointsPool(THREE, {
      count: opts.snowCount || 260,
      bounds: bounds,
      seed: 11,
      init: initSnow,
      step: stepSnow,
      material: new THREE.PointsMaterial({
        map: snowTex,
        color: 0xffffff,
        size: 0.55,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        fog: true,
      }),
    });
    this.group.add(this.snow.object3D);

    var leafColors = [0xd9661f, 0xc23b22, 0xe0a328, 0x8c5a2b];
    this.leafPools = [];
    var perLeafCount = Math.max(8, Math.round((opts.leafCount || 180) / leafColors.length));
    for (var lc = 0; lc < leafColors.length; lc++) {
      var leafMat = new THREE.MeshBasicMaterial({
        map: leafTex,
        color: leafColors[lc],
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
      });
      var pool = new LDN.ParticlePool(THREE, {
        count: perLeafCount,
        geometry: new THREE.PlaneGeometry(0.55, 0.55),
        material: leafMat,
        bounds: bounds,
        seed: 20 + lc,
        init: initLeaf,
        step: stepLeaf,
      });
      this.leafPools.push(pool);
      this.group.add(pool.object3D);
    }

    this.sparkle = new LDN.PointsPool(THREE, {
      count: opts.sparkleCount || 70,
      bounds: bounds,
      seed: 33,
      init: initFloaty,
      step: stepFloaty,
      material: new THREE.PointsMaterial({
        map: sparkleTex,
        color: 0xdff3ff,
        size: 0.5,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        fog: true,
        blending: THREE.AdditiveBlending,
      }),
    });
    this.group.add(this.sparkle.object3D);

    this.pollen = new LDN.PointsPool(THREE, {
      count: opts.pollenCount || 50,
      bounds: bounds,
      seed: 44,
      init: initFloaty,
      step: stepFloaty,
      material: new THREE.PointsMaterial({
        map: pollenTex,
        color: 0xffe39a,
        size: 0.28,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        fog: true,
        blending: THREE.AdditiveBlending,
      }),
    });
    this.group.add(this.pollen.object3D);

    // --- season blend state machine ---
    this.SEASON_NAMES = ["Spring", "Summer", "Autumn", "Winter"];
    this.weights = [1, 0, 0, 0];
    this.target = [1, 0, 0, 0];
    this.autoIndex = 0;
    this.autoTimer = 0;
    this.autoCycle = true;
    this.holdDuration = opts.holdDuration || 55;
    this.transitionRate = opts.transitionRate || 0.3;

    this.fogColors = [
      new THREE.Color(0xcfe8e3),
      new THREE.Color(0xdcefc8),
      new THREE.Color(0xf4d9a0),
      new THREE.Color(0xe8f0f5),
    ];
    this.fogDensities = [0.012, 0.0035, 0.006, 0.01];
    this._fogColor = new THREE.Color();
    this._tints = [];
  };

  LDN.WeatherSystem.prototype.setSeason = function (index) {
    index = LDN.clamp(index, 0, 3);
    this.autoIndex = index;
    this.autoTimer = 0;
    for (var i = 0; i < 4; i++) this.target[i] = i === index ? 1 : 0;
  };

  LDN.WeatherSystem.prototype.toggleAutoCycle = function () {
    this.autoCycle = !this.autoCycle;
    return this.autoCycle;
  };

  // Registers a material whose `.color` should track the season blend every frame
  // (grass, foliage, roofs...). Colours are supplied as {spring, summer, autumn, winter} hex.
  LDN.WeatherSystem.prototype.registerTint = function (material, colorsHex) {
    var THREE = this.THREE;
    this._tints.push({
      material: material,
      colors: [
        new THREE.Color(colorsHex.spring),
        new THREE.Color(colorsHex.summer),
        new THREE.Color(colorsHex.autumn),
        new THREE.Color(colorsHex.winter),
      ],
    });
  };

  // Core per-frame algorithm:
  //  1) advance the auto-cycle target one-hot vector (unless a manual season is pinned)
  //  2) exponentially ease the *continuous* weights array toward that target - this is
  //     what makes spring/summer/autumn/winter cross-fade smoothly instead of popping,
  //     and it transparently handles rapid manual key presses too (weights just chase
  //     whatever the new target is from wherever they currently are).
  //  3) drive every particle pool's visible population and the fog/tint registry from
  //     those same weights, so every visual aspect of a season fades in lock-step.
  LDN.WeatherSystem.prototype.update = function (dt, elapsed) {
    if (this.autoCycle) {
      this.autoTimer += dt;
      if (this.autoTimer > this.holdDuration) {
        this.autoTimer = 0;
        this.autoIndex = (this.autoIndex + 1) % 4;
        for (var i = 0; i < 4; i++) this.target[i] = i === this.autoIndex ? 1 : 0;
      }
    }

    var k = 1 - Math.exp(-this.transitionRate * dt * 3);
    var sum = 0;
    for (var j = 0; j < 4; j++) {
      this.weights[j] += (this.target[j] - this.weights[j]) * k;
      sum += this.weights[j];
    }
    if (sum > 0.0001) for (var j2 = 0; j2 < 4; j2++) this.weights[j2] /= sum;

    var wSpring = this.weights[0], wSummer = this.weights[1], wAutumn = this.weights[2], wWinter = this.weights[3];

    this.snow.setActiveCount(this.snow.count * wWinter);
    this.snow.update(dt, elapsed);

    var leafActive = 0;
    for (var lp = 0; lp < this.leafPools.length; lp++) {
      var pool = this.leafPools[lp];
      pool.setActiveCount(pool.count * wAutumn);
      pool.update(dt, elapsed);
      leafActive += pool.activeCount;
    }

    this.sparkle.setActiveCount(this.sparkle.count * wSpring);
    this.sparkle.update(dt, elapsed);
    this.pollen.setActiveCount(this.pollen.count * wSummer);
    this.pollen.update(dt, elapsed);

    LDN.blendColors(this._fogColor, this.fogColors, this.weights);
    var fogDensity =
      this.fogDensities[0] * wSpring +
      this.fogDensities[1] * wSummer +
      this.fogDensities[2] * wAutumn +
      this.fogDensities[3] * wWinter;

    for (var t = 0; t < this._tints.length; t++) {
      var reg = this._tints[t];
      LDN.blendColors(reg.material.color, reg.colors, this.weights);
    }

    this.particleCount = Math.round(this.snow.activeCount + leafActive + this.sparkle.activeCount + this.pollen.activeCount);

    var dom = 0;
    for (var d = 1; d < 4; d++) if (this.weights[d] > this.weights[dom]) dom = d;

    return {
      fogColor: this._fogColor,
      fogDensity: fogDensity,
      weights: this.weights,
      seasonIndex: dom,
      seasonName: this.SEASON_NAMES[dom],
      particleCount: this.particleCount,
    };
  };
})(window.LDN);
