/* =============================================================================
 * weather.js — SeasonController + WeatherSystem (pooled particle fields).
 *
 * SEASON MODEL
 *   A single floating cursor `pos` walks 0 -> 4 and wraps:
 *     0 = Spring, 1 = Summer, 2 = Autumn, 3 = Winter
 *   Each season holds steady for (1 - BLEND) of its duration and then
 *   cross-fades into the next one over the remaining BLEND. The result is a
 *   4-component weight vector that sums to 1, which every consumer uses:
 *     - Island          -> palette blending (grass, foliage, roofs, water)
 *     - DayNightCycle   -> fog density / sun strength
 *     - WeatherSystem   -> particle budget + opacity per field
 *
 * PARTICLE POOLING
 *   Every field pre-allocates its maximum particle count ONCE. Nothing is
 *   created or destroyed afterwards:
 *     - Points fields use geometry.setDrawRange(0, active) so inactive
 *       particles cost nothing on the GPU.
 *     - The leaf field is a single InstancedMesh; `mesh.count = active`.
 *     - A particle that leaves the simulation volume is re-seeded at the top
 *       (recycling) instead of being freed.
 *   `active` follows the season weight, so turning a season off simply shrinks
 *   the draw range — no allocation, no garbage, no GC spikes over hours.
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD;
  const M = LD.M;

  const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];
  const SEASON_ICONS = ['🌧️', '☀️', '🍁', '❄️'];

  /* ===================================================== SeasonController */
  class SeasonController {
    constructor(opts) {
      opts = opts || {};
      this.duration = opts.duration || 20;   // seconds of a single season
      this.blend = opts.blend || 0.3;        // fraction spent cross-fading
      this.pos = 1.0;                        // start in summer
      this.auto = true;
      this.weights = [0, 1, 0, 0];
      this._recompute();
    }
    get index() { return Math.floor(M.mod(this.pos, 4)); }
    get name() { return SEASON_NAMES[this.index]; }
    get icon() { return SEASON_ICONS[this.index]; }
    /** Blend amount into the *next* season (0 = settled, 1 = arrived). */
    get blendAmount() {
      const u = M.mod(this.pos, 1);
      return M.smoothstep(1 - this.blend, 1, u);
    }
    setSeason(i) { this.pos = M.mod(i, 4); this._recompute(); }
    next() { this.setSeason(Math.floor(this.pos) + 1); }
    _recompute() {
      const p = M.mod(this.pos, 4);
      const i = Math.floor(p);
      const u = p - i;
      // Plateau then smoothstep cross-fade — only ever two seasons are active.
      const k = M.smoothstep(1 - this.blend, 1, u);
      const w = this.weights;
      w[0] = w[1] = w[2] = w[3] = 0;
      w[i] = 1 - k;
      w[(i + 1) % 4] = k;
    }
    update(dt) {
      if (this.auto) this.pos = M.mod(this.pos + dt / this.duration, 4);
      this._recompute();
    }
  }

  /* ============================================================ helpers == */
  const AREA_R = 30;     // horizontal radius of the simulation volume
  const TOP_Y = 34;      // spawn ceiling
  const ISLAND_R2 = 24 * 24;

  /**
   * Height at which a particle is recycled.
   *   over the island -> just under the lawn, so it reads as "landing" and is
   *                      hidden by the opaque grass
   *   off the rim     -> keeps tumbling for a while past the island edge,
   *                      which is a lovely depth cue for a floating island
   *                      (but not so far that we simulate invisible particles)
   */
  function killHeight(x, z) {
    return (x * x + z * z) < ISLAND_R2 ? -0.6 : -14;
  }

  function seedXZ(rnd, out, i) {
    // Uniform-ish disc sample (sqrt keeps the density even).
    const a = rnd() * M.TAU, r = Math.sqrt(rnd()) * AREA_R;
    out[i] = Math.cos(a) * r;
    out[i + 2] = Math.sin(a) * r;
  }

  /* ===================================================== LeafField ======= */
  /**
   * Autumn maple leaves: one InstancedMesh per leaf colour (three batches),
   * each with its own typed-array pool. Using separate batches instead of
   * per-instance colours keeps the material simple (and portable across
   * Three.js builds) at the cost of only three draw calls.
   */
  class LeafField {
    constructor(THREE, max, color, seed) {
      this.THREE = THREE;
      this.max = max;
      this.active = 0;
      const geo = new THREE.PlaneGeometry(0.62, 0.62);
      this.baseColor = new THREE.Color(color);
      this.mat = new THREE.MeshBasicMaterial({
        map: LD.tex.leaf(THREE), color: color, transparent: true, opacity: 1,
        // Low alphaTest: the clip threshold must stay below the lowest opacity
        // reached while the field fades in/out, or leaves would pop instead.
        alphaTest: 0.1, side: THREE.DoubleSide, depthWrite: true
      });
      this.mesh = new THREE.InstancedMesh(geo, this.mat, max);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.mesh.castShadow = false;
      this.mesh.receiveShadow = false;
      this.mesh.count = 0;

      /* ---- flat typed-array pool (no per-particle objects) ------------- */
      this.p = new Float32Array(max * 3);    // position
      this.v = new Float32Array(max);        // fall speed
      this.ph = new Float32Array(max);       // sway phase
      this.fr = new Float32Array(max);       // sway frequency
      this.am = new Float32Array(max);       // sway amplitude
      this.rx = new Float32Array(max);
      this.ry = new Float32Array(max);
      this.rz = new Float32Array(max);
      this.sx = new Float32Array(max);       // spin speeds
      this.sy = new Float32Array(max);
      this.sz = new Float32Array(max);
      this.sc = new Float32Array(max);       // scale

      this.rnd = LD.rng(seed || 4242);
      this._dummy = new THREE.Object3D();
      for (let i = 0; i < max; i++) this._seed(i, true);
    }

    _seed(i, anywhere) {
      const r = this.rnd, i3 = i * 3;
      seedXZ(r, this.p, i3);
      this.p[i3 + 1] = anywhere ? (r() * (TOP_Y + 6) - 2) : (TOP_Y - r() * 5);
      this.v[i] = 1.1 + r() * 1.5;          // leaves fall slowly
      this.ph[i] = r() * M.TAU;
      this.fr[i] = 0.5 + r() * 1.1;
      this.am[i] = 0.7 + r() * 1.5;
      this.rx[i] = r() * M.TAU; this.ry[i] = r() * M.TAU; this.rz[i] = r() * M.TAU;
      this.sx[i] = (r() - 0.5) * 2.6;
      this.sy[i] = (r() - 0.5) * 3.4;
      this.sz[i] = (r() - 0.5) * 2.2;
      this.sc[i] = 0.7 + r() * 0.8;
    }

    setWeight(w, budget) {
      const target = Math.floor(this.max * budget * M.clamp(w * 1.15, 0, 1));
      // Newly activated leaves get re-seeded at the ceiling so none pop in.
      for (let i = this.active; i < target; i++) this._seed(i, false);
      this.active = target;
      this.mesh.count = target;
      this.mat.opacity = M.clamp(w * 1.6, 0, 1);
      this.mesh.visible = target > 0 && this.mat.opacity > 0.02;
    }

    update(dt, time, windX, windZ) {
      if (!this.mesh.visible) return 0;
      const d = this._dummy, p = this.p;
      for (let i = 0; i < this.active; i++) {
        const i3 = i * 3;
        /* PHYSICS -----------------------------------------------------
           y: constant terminal velocity (air drag already "applied")
           x: sinusoidal sway (the flutter of a falling leaf) + wind
           z: 90°-shifted sway so the path is an irregular spiral
           rotation: independent spin on all three axes = tumbling      */
        const sway = Math.sin(time * this.fr[i] + this.ph[i]) * this.am[i];
        const sway2 = Math.cos(time * this.fr[i] * 0.77 + this.ph[i]) * this.am[i] * 0.8;
        p[i3] += (sway * 0.6 + windX) * dt;
        p[i3 + 1] -= this.v[i] * dt;
        p[i3 + 2] += (sway2 * 0.6 + windZ) * dt;
        this.rx[i] += this.sx[i] * dt;
        this.ry[i] += this.sy[i] * dt;
        this.rz[i] += this.sz[i] * dt;

        // RECYCLING: landed (or fell past the rim) -> re-seed at the ceiling.
        if (p[i3 + 1] < killHeight(p[i3], p[i3 + 2])) this._seed(i, false);
        else {
          const r = Math.sqrt(p[i3] * p[i3] + p[i3 + 2] * p[i3 + 2]);
          if (r > AREA_R * 1.25) this._seed(i, false);
        }

        d.position.set(p[i3], p[i3 + 1], p[i3 + 2]);
        d.rotation.set(this.rx[i] + Math.sin(time + this.ph[i]) * 0.3, this.ry[i], this.rz[i]);
        d.scale.setScalar(this.sc[i]);
        d.updateMatrix();
        this.mesh.setMatrixAt(i, d.matrix);
      }
      this.mesh.instanceMatrix.needsUpdate = true;
      return this.active;
    }
  }

  /** Three coloured leaf batches behaving as a single field. */
  class LeafSwarm {
    constructor(THREE, max) {
      const colors = [0xe2612a, 0xcf3f2b, 0xf0b23c];
      const per = Math.max(1, Math.floor(max / colors.length));
      this.batches = colors.map(function (c, i) {
        return new LeafField(THREE, per, c, 4242 + i * 101);
      });
      this.active = 0;
    }
    get meshes() { return this.batches.map(function (b) { return b.mesh; }); }
    setWeight(w, budget) {
      for (let i = 0; i < this.batches.length; i++) this.batches[i].setWeight(w, budget);
    }
    update(dt, time, wx, wz) {
      let n = 0;
      for (let i = 0; i < this.batches.length; i++) n += this.batches[i].update(dt, time, wx, wz);
      this.active = n;
      return n;
    }
    /** Night tint: blend each batch's base colour toward the sky colour. */
    tint(skyColor, amount) {
      for (let i = 0; i < this.batches.length; i++) {
        const b = this.batches[i];
        b.mat.color.copy(b.baseColor).lerp(skyColor, amount);
      }
    }
  }

  /* =============================================== PointField (base) ===== */
  /**
   * Generic pooled Points field. Subclass behaviour via the `step` callback.
   * Inactive particles are excluded with setDrawRange, which costs nothing.
   */
  class PointField {
    constructor(THREE, opts) {
      this.THREE = THREE;
      this.max = opts.max;
      this.active = 0;
      this.pos = new Float32Array(this.max * 3);
      this.vel = new Float32Array(this.max);
      this.ph = new Float32Array(this.max);
      this.fr = new Float32Array(this.max);
      this.rnd = LD.rng(opts.seed || 99);
      this.opts = opts;

      this.geo = new THREE.BufferGeometry();
      this.attr = new THREE.BufferAttribute(this.pos, 3);
      this.attr.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute('position', this.attr);
      this.geo.setDrawRange(0, 0);
      // Large bounding sphere: we never recompute bounds at runtime.
      this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 12, 0), 70);

      this.mat = new THREE.PointsMaterial({
        map: opts.map, color: opts.color, size: opts.size,
        sizeAttenuation: true, transparent: true, opacity: 0,
        depthWrite: false, alphaTest: 0.01,
        blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        fog: true
      });
      this.points = new THREE.Points(this.geo, this.mat);
      this.points.frustumCulled = false;
      for (let i = 0; i < this.max; i++) this.seed(i, true);
    }

    seed(i, anywhere) {
      const r = this.rnd, i3 = i * 3, o = this.opts;
      seedXZ(r, this.pos, i3);
      this.pos[i3 + 1] = anywhere ? (r() * (TOP_Y + 8) - 4) : (TOP_Y - r() * 6);
      this.vel[i] = o.vMin + r() * (o.vMax - o.vMin);
      this.ph[i] = r() * M.TAU;
      this.fr[i] = o.fMin + r() * (o.fMax - o.fMin);
    }

    setWeight(w, budget) {
      const target = Math.floor(this.max * budget * M.clamp(w * 1.15, 0, 1));
      for (let i = this.active; i < target; i++) this.seed(i, false);
      this.active = target;
      this.geo.setDrawRange(0, target);
      this.mat.opacity = M.clamp(w * 1.5, 0, 1) * (this.opts.maxOpacity || 1);
      this.points.visible = target > 0 && this.mat.opacity > 0.02;
    }

    update(dt, time, windX, windZ) {
      if (!this.points.visible) return 0;
      const p = this.pos, o = this.opts;
      for (let i = 0; i < this.active; i++) {
        const i3 = i * 3;
        const s = Math.sin(time * this.fr[i] + this.ph[i]);
        p[i3] += (s * o.sway + windX * o.windScale) * dt;
        p[i3 + 1] -= this.vel[i] * dt;
        p[i3 + 2] += (Math.cos(time * this.fr[i] * 0.8 + this.ph[i]) * o.sway + windZ * o.windScale) * dt;
        if (p[i3 + 1] < killHeight(p[i3], p[i3 + 2])) this.seed(i, false);
      }
      this.attr.needsUpdate = true;
      // Only upload the slice that is actually in use.
      this.attr.updateRange.offset = 0;
      this.attr.updateRange.count = this.active * 3;
      return this.active;
    }
  }

  /* ================================================== PollenField ======== */
  /** Summer: warm motes drifting *upward* in the heat. */
  class PollenField extends PointField {
    update(dt, time, windX, windZ) {
      if (!this.points.visible) return 0;
      const p = this.pos, o = this.opts;
      for (let i = 0; i < this.active; i++) {
        const i3 = i * 3;
        p[i3] += (Math.sin(time * this.fr[i] + this.ph[i]) * o.sway + windX * 0.2) * dt;
        p[i3 + 1] += this.vel[i] * dt;                   // rising, not falling
        p[i3 + 2] += (Math.cos(time * this.fr[i] + this.ph[i]) * o.sway) * dt;
        if (p[i3 + 1] > 22) { this.seed(i, false); p[i3 + 1] = -2 + this.rnd() * 3; }
      }
      this.attr.needsUpdate = true;
      this.attr.updateRange.offset = 0;
      this.attr.updateRange.count = this.active * 3;
      return this.active;
    }
  }

  /* ===================================================== MistField ======= */
  /** Spring: soft camera-facing sheets of ground mist hugging the island. */
  class MistField {
    constructor(THREE, count) {
      this.THREE = THREE;
      this.group = new THREE.Group();
      this.mat = LD.flat(THREE, 0xffffff, {
        transparent: true, opacity: 0, depthWrite: false
      });
      this.mat.map = LD.tex.soft(THREE);
      const geo = new THREE.PlaneGeometry(1, 1);
      this.items = [];
      const r = LD.rng(777);
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(geo, this.mat);
        m.castShadow = m.receiveShadow = false;
        const a = r() * M.TAU, rad = 6 + r() * 24;
        const s = 16 + r() * 20;
        m.scale.set(s, s * 0.55, 1);
        m.position.set(Math.cos(a) * rad, 1.2 + r() * 5, Math.sin(a) * rad);
        this.group.add(m);
        this.items.push({ obj: m, a: a, rad: rad, speed: (0.03 + r() * 0.05) * (r() < 0.5 ? -1 : 1), bob: r() * M.TAU, y: m.position.y });
      }
    }
    setWeight(w) {
      this.mat.opacity = M.clamp(w, 0, 1) * 0.3;
      this.group.visible = this.mat.opacity > 0.01;
    }
    update(dt, time, camera) {
      if (!this.group.visible) return;
      for (let i = 0; i < this.items.length; i++) {
        const it = this.items[i];
        it.a += dt * it.speed;
        it.obj.position.set(
          Math.cos(it.a) * it.rad,
          it.y + Math.sin(time * 0.35 + it.bob) * 0.7,
          Math.sin(it.a) * it.rad
        );
        // Billboard: yaw only, so the sheets stay horizontal-ish.
        it.obj.rotation.y = Math.atan2(
          camera.position.x - it.obj.position.x,
          camera.position.z - it.obj.position.z
        );
      }
    }
  }

  /* ================================================== WeatherSystem ====== */
  class WeatherSystem {
    constructor(THREE, scene, quality) {
      this.THREE = THREE;
      this.scene = scene;
      this.budget = 1;          // adaptive performance multiplier (0.35 .. 1)
      this.count = 0;

      this.root = new THREE.Group();
      scene.add(this.root);

      this.leaves = new LeafSwarm(THREE, quality.leaves);

      this.snow = new PointField(THREE, {
        max: quality.snow, seed: 1212, map: LD.tex.snow(THREE), color: 0xffffff,
        size: 0.52, vMin: 1.0, vMax: 2.4, fMin: 0.4, fMax: 1.3,
        sway: 0.9, windScale: 0.8, maxOpacity: 1
      });

      this.rain = new PointField(THREE, {
        max: quality.rain, seed: 3434, map: LD.tex.drop(THREE), color: 0xcfeeff,
        size: 0.85, vMin: 14, vMax: 22, fMin: 0.2, fMax: 0.5,
        sway: 0.15, windScale: 0.25, maxOpacity: 0.75
      });

      this.pollen = new PollenField(THREE, {
        max: quality.pollen, seed: 5656, map: LD.tex.soft(THREE), color: 0xffe9a8,
        size: 0.34, vMin: 0.25, vMax: 0.8, fMin: 0.3, fMax: 0.9,
        sway: 0.55, windScale: 0.2, maxOpacity: 0.85, additive: true
      });

      this.mist = new MistField(THREE, quality.mist);

      this.leaves.meshes.forEach(function (m) { this.root.add(m); }, this);
      this.root.add(this.snow.points, this.rain.points, this.pollen.points, this.mist.group);

      // Slowly varying wind, shared by every field.
      this.windX = 0; this.windZ = 0;
    }

    /** Lower/raise the particle ceiling without reallocating anything. */
    setBudget(b) { this.budget = M.clamp(b, 0.2, 1); }

    update(dt, time, weights, camera, dayNight) {
      /* Wind: two slow sines so gusts feel organic and never repeat exactly. */
      this.windX = Math.sin(time * 0.17) * 1.5 + Math.sin(time * 0.053) * 0.9 + 0.4;
      this.windZ = Math.cos(time * 0.11) * 1.1 + Math.sin(time * 0.037) * 0.6;

      const b = this.budget;
      this.rain.setWeight(weights[0], b);
      this.mist.setWeight(weights[0]);
      this.pollen.setWeight(weights[1], b);
      this.leaves.setWeight(weights[2], b);
      this.snow.setWeight(weights[3], b);

      let n = 0;
      n += this.leaves.update(dt, time, this.windX, this.windZ);
      n += this.snow.update(dt, time, this.windX, this.windZ);
      n += this.rain.update(dt, time, this.windX * 0.5, this.windZ * 0.5);
      n += this.pollen.update(dt, time, this.windX, this.windZ);
      this.mist.update(dt, time, camera);
      this.count = n;

      /* Night tinting: particles pick up the ambient sky colour so snow does
         not glow white against a midnight blue sky.                        */
      const s = dayNight.state;
      const night = dayNight.nightFactor;
      this.snow.mat.color.setRGB(1, 1, 1).lerp(s.hemiSky, 0.45 * night + 0.1);
      this.rain.mat.color.setRGB(0.81, 0.93, 1).lerp(s.hemiSky, 0.5 * night);
      this.mist.mat.color.setRGB(1, 1, 1).lerp(s.mid, 0.3 + 0.25 * night);
      this.leaves.tint(s.hemiSky, 0.45 * night);
      this.pollen.mat.opacity *= (1 - night * 0.7);
      return n;
    }
  }

  LD.SEASON_NAMES = SEASON_NAMES;
  LD.SEASON_ICONS = SEASON_ICONS;
  LD.SeasonController = SeasonController;
  LD.WeatherSystem = WeatherSystem;
})(window);
