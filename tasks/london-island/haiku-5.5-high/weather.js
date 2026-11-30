/* weather.js
 * Four-season climate model and weather particle system.
 *
 *  Climate
 *    One "season clock" drives everything. Each season lasts SEASON_DURATION seconds.
 *    The last 30 % of a season cross-fades into the next one, so palette, fog and
 *    particle densities are all continuous (no hard cuts). Manual season jumps
 *    fast-forward the clock (6x) so the change still looks like a smooth transition.
 *
 *  Particles
 *    Each weather type owns a fixed-capacity ParticlePool backed by one
 *    THREE.InstancedMesh (one draw call per pool). Particles are acquired from a
 *    free list and released back to it when they fall out of view, so nothing is
 *    created or destroyed per frame: no GC churn, no leaks, bounded cost.
 */

const SEASON_DURATION = 30;          // seconds per season (a full year = 120 s)
const SEASON_BLEND_START = 0.7;      // last 30 % of each season blends into the next
const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'];

/*
 * Season look & feel.
 *   leaves / snow / mist = particle density weights (0..1) for that season
 *   sunMul               = multiplier on the directional sun light (summer is hot & bright)
 *   fogNear / fogFar     = fog distances (spring = damp & hazy, summer = clear air)
 */
const SEASON_PRESETS = [
  { // Spring: damp, foggy mornings, pink blossom
    grass: 0x9ad870, tree: 0xf7a8c8, fog: 0xcfe6df, tint: 0xbfe3d8,
    fogNear: 9, fogFar: 62, sunMul: 0.85, leaves: 0, snow: 0, mist: 1,
  },
  { // Summer: hot, bright, saturated colours
    grass: 0xd2d64a, tree: 0x2e9e4a, fog: 0xc6ecff, tint: 0xffe2a0,
    fogNear: 48, fogFar: 170, sunMul: 1.35, leaves: 0, snow: 0, mist: 0,
  },
  { // Autumn: orange foliage, falling maple leaves
    grass: 0xb9a24a, tree: 0xe8772e, fog: 0xe0bd9c, tint: 0xf0b070,
    fogNear: 24, fogFar: 115, sunMul: 0.95, leaves: 1, snow: 0, mist: 0,
  },
  { // Winter: snow-covered, cold blue light, falling snow
    grass: 0xf2f8fb, tree: 0xe3f1fa, fog: 0xd0e2ef, tint: 0xbcd8ff,
    fogNear: 16, fogFar: 85, sunMul: 0.65, leaves: 0, snow: 1, mist: 0,
  },
];

const LEAF_COLORS = [0xe8572a, 0xf29b2d, 0xd9472b, 0xf5c242, 0xb3481f];
const LEAF_RATE = 10;        // leaves spawned per second at full autumn weight
const SNOW_RATE = 22;        // snowflakes spawned per second at full winter weight
const SPAWN_Y = 16;          // particles appear above the island...
const FLOOR_Y = -12;         // ...and are recycled once they fall below this height
const SPAWN_RADIUS = 16;     // horizontal spawn disc around the island
const PARTICLE_LIFE = 26;    // hard upper bound on a particle's age (seconds)

function makePresetColors(p) {
  return {
    grass: new THREE.Color(p.grass),
    tree: new THREE.Color(p.tree),
    fog: new THREE.Color(p.fog),
    tint: new THREE.Color(p.tint),
    fogNear: p.fogNear,
    fogFar: p.fogFar,
    sunMul: p.sunMul,
    leaves: p.leaves,
    snow: p.snow,
    mist: p.mist,
  };
}

class Climate {
  constructor() {
    this.clock = 0;            // seconds on the season timeline (never wraps; float64 is plenty)
    this.jumpTarget = null;    // clock value we are fast-forwarding to after a manual pick
    this.index = 0;            // current season 0..3
    this.blend = 0;            // 0..1 cross-fade progress into the next season
    this.presets = SEASON_PRESETS.map(makePresetColors);
    this.palette = makePresetColors(SEASON_PRESETS[0]);   // live, blended values
    this.update(0);
  }

  update(dt) {
    if (this.jumpTarget !== null) {
      // Fast-forward (6x) towards the requested season start, then settle exactly on it.
      this.clock += dt * 6;
      if (this.clock >= this.jumpTarget) {
        this.clock = this.jumpTarget;
        this.jumpTarget = null;
      }
    } else {
      this.clock += dt;
    }

    // Split the timeline into "which season" (k) and "how far through it" (f).
    const cycle = this.clock / SEASON_DURATION;
    const k = Math.floor(cycle);
    const f = cycle - k;
    this.index = k % 4;
    const nextIndex = (this.index + 1) % 4;

    // Blend weight: 0 for most of the season, ramping to 1 across the final 30 %.
    // At f -> 1 the blend is fully "next season", and the index then rolls over with
    // w = 0, so the transition is continuous at the boundary.
    const w = smoothstep(SEASON_BLEND_START, 1, f);
    this.blend = w;

    const A = this.presets[this.index];
    const B = this.presets[nextIndex];
    const P = this.palette;
    P.grass.copy(A.grass).lerp(B.grass, w);
    P.tree.copy(A.tree).lerp(B.tree, w);
    P.fog.copy(A.fog).lerp(B.fog, w);
    P.tint.copy(A.tint).lerp(B.tint, w);
    P.fogNear = lerp(A.fogNear, B.fogNear, w);
    P.fogFar = lerp(A.fogFar, B.fogFar, w);
    P.sunMul = lerp(A.sunMul, B.sunMul, w);
    P.leaves = lerp(A.leaves, B.leaves, w);   // particle density weights
    P.snow = lerp(A.snow, B.snow, w);
    P.mist = lerp(A.mist, B.mist, w);
  }

  /** Fast-forward to the start of `season` (0..3). Returns false if already there. */
  jumpTo(season) {
    const current = Math.floor(this.clock / SEASON_DURATION);
    const delta = (season - (current % 4) + 4) % 4;   // seasons ahead on the cycle
    if (delta === 0) return false;
    this.jumpTarget = (current + delta) * SEASON_DURATION + 0.01;
    return true;
  }
}

/** Random point inside the spawn disc; writes into rec.x0 / rec.z0. */
function placeInSpawnArea(rec) {
  const a = Math.random() * TAU;
  const r = Math.sqrt(Math.random()) * SPAWN_RADIUS;   // sqrt => uniform density over the disc
  rec.x0 = Math.cos(a) * r;
  rec.z0 = Math.sin(a) * r;
}

/**
 * Fixed-capacity object pool rendered as one InstancedMesh.
 *  - `free`   : stack of idle records (acquire pops, release pushes)
 *  - `active` : dense array of live records; release uses swap-remove, O(1)
 *  - hidden slots get a zero-scale matrix, so the GPU never draws them
 */
class ParticlePool {
  constructor(scene, opts) {
    this.capacity = opts.capacity;
    // Zero-scale matrix that collapses a free slot to nothing. Created here (not at
    // script load) so that a missing THREE global fails inside the app's error handler.
    this.hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    this.mesh = new THREE.InstancedMesh(opts.geometry, opts.material, opts.capacity);
    this.mesh.frustumCulled = false;                       // instances are spread out; skip the mesh-level cull
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.active = [];
    this.free = [];

    const colour = new THREE.Color();
    for (let i = 0; i < opts.capacity; i++) {
      this.free.push({
        slot: i, activeIndex: -1,
        x: 0, y: 0, z: 0,
        x0: 0, z0: 0,
        rx: 0, ry: 0, rz: 0, baseRz: 0,
        wx: 0, wy: 0, wz: 0,          // angular velocities (rad/s)
        scale: 1, age: 0, life: 1,
        fall: 1, freq: 1, phase: 0, swayAmp: 0,
      });
      this.mesh.setMatrixAt(i, this.hidden);
      if (opts.colors) {
        colour.set(opts.colors[i % opts.colors.length]);   // per-instance colour variety
        this.mesh.setColorAt(i, colour);
      }
    }
    if (opts.colors) this.mesh.instanceColor.needsUpdate = true;
    this.dummy = new THREE.Object3D();
    scene.add(this.mesh);
  }

  get count() {
    return this.active.length;
  }

  acquire() {
    const rec = this.free.pop();
    if (!rec) return null;                 // pool exhausted: caller simply skips this spawn
    rec.activeIndex = this.active.length;
    this.active.push(rec);
    return rec;
  }

  release(rec) {
    const i = rec.activeIndex;
    const last = this.active.pop();
    if (last !== rec) {                    // swap-remove keeps the array dense
      this.active[i] = last;
      last.activeIndex = i;
    }
    rec.activeIndex = -1;
    this.free.push(rec);
    this.mesh.setMatrixAt(rec.slot, this.hidden);
  }

  /** Write transforms of all live particles into the instance buffer (one upload per frame). */
  flush() {
    for (let i = 0; i < this.active.length; i++) this._write(this.active[i]);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  _write(rec) {
    const d = this.dummy;
    d.position.set(rec.x, rec.y, rec.z);
    d.rotation.set(rec.rx, rec.ry, rec.rz);
    d.scale.setScalar(rec.scale);
    d.updateMatrix();
    this.mesh.setMatrixAt(rec.slot, d.matrix);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.parent && this.mesh.parent.remove(this.mesh);
  }
}

/** A small, flat maple-like leaf in the XY plane (tumbled in 3D by rotation). */
function makeLeafGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.14);
  s.quadraticCurveTo(0.16, 0.0, 0.0, 0.16);
  s.quadraticCurveTo(-0.16, 0.0, 0.0, -0.14);
  return new THREE.ShapeGeometry(s, 4);
}

/**
 * Spring mist: a handful of large soft sprites drifting around the island base.
 * Sprites share one material; opacity follows the spring weight.
 */
class MistBank {
  constructor(scene, count) {
    this.material = new THREE.SpriteMaterial({
      map: makeGlowTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.items = [];
    const rnd = mulberry32(11);
    for (let i = 0; i < count; i++) {
      const sprite = new THREE.Sprite(this.material);
      const sc = 9 + rnd() * 8;
      sprite.scale.set(sc, sc * 0.5, 1);             // flattened, like low-lying banks
      scene.add(sprite);
      this.items.push({
        sprite,
        angle: rnd() * TAU,
        radius: 12 + rnd() * 12,
        height: -1 + rnd() * 4,
        speed: (0.015 + rnd() * 0.03) * (rnd() < 0.5 ? -1 : 1),
        bob: rnd() * TAU,
      });
    }
  }

  update(dt, t, amount, color) {
    this.material.opacity = 0.35 * amount;
    this.material.color.copy(color);
    const visible = amount > 0.01;
    for (const it of this.items) {
      it.angle += it.speed * dt;
      const s = it.sprite;
      s.visible = visible;                           // skip the draw entirely outside spring
      if (!visible) continue;
      s.position.set(
        Math.cos(it.angle) * it.radius,
        it.height + Math.sin(t * 0.4 + it.bob) * 0.4,
        Math.sin(it.angle) * it.radius
      );
    }
  }
}

class WeatherSystem {
  constructor(scene) {
    this.leafPool = new ParticlePool(scene, {
      capacity: 160,
      geometry: makeLeafGeometry(),
      material: new THREE.MeshToonMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        gradientMap: getToonGradient(),
      }),
      colors: LEAF_COLORS,
    });
    this.snowPool = new ParticlePool(scene, {
      capacity: 300,
      geometry: new THREE.SphereGeometry(0.1, 6, 4),
      material: new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: getToonGradient() }),
    });
    this.mist = new MistBank(scene, 14);
    this.sizeMul = 1;          // enlarged for tiny embeds so particles stay readable
    this.leafAcc = 0;          // fractional spawn accumulators
    this.snowAcc = 0;
    this.gust = 0;
  }

  setSizeMul(m) {
    this.sizeMul = m;
  }

  /**
   * @param dt  simulation delta (0 when paused)
   * @param t   simulation time in seconds
   * @param p   climate palette (density weights, fog colour)
   */
  update(dt, t, p) {
    // Global wind: a slow sum of sines. Particles add it as a position offset,
    // so gusts are a pure function of time and never cause jumps.
    this.gust = Math.sin(t * 0.21) * 0.7 + Math.sin(t * 0.57 + 1.3) * 0.3;

    // Spawn: accumulate fractional counts so the rate is frame-rate independent.
    this.leafAcc += p.leaves * LEAF_RATE * dt;
    while (this.leafAcc >= 1) {
      this.leafAcc -= 1;
      if (!this._spawnLeaf()) { this.leafAcc = 0; break; }
    }
    this.snowAcc += p.snow * SNOW_RATE * dt;
    while (this.snowAcc >= 1) {
      this.snowAcc -= 1;
      if (!this._spawnSnow()) { this.snowAcc = 0; break; }
    }

    // Step live particles. Iterate backwards because release() swap-removes.
    const leaves = this.leafPool.active;
    for (let i = leaves.length - 1; i >= 0; i--) {
      const q = leaves[i];
      this._stepLeaf(q, dt);
      if (q.age >= q.life || q.y < FLOOR_Y) this.leafPool.release(q);
    }
    const flakes = this.snowPool.active;
    for (let i = flakes.length - 1; i >= 0; i--) {
      const q = flakes[i];
      this._stepSnow(q, dt);
      if (q.age >= q.life || q.y < FLOOR_Y) this.snowPool.release(q);
    }

    this.leafPool.flush();
    this.snowPool.flush();
    this.mist.update(dt, t, p.mist, p.fog);
  }

  _spawnLeaf() {
    const q = this.leafPool.acquire();
    if (!q) return false;
    placeInSpawnArea(q);
    q.x = q.x0;
    q.y = SPAWN_Y + Math.random() * 3;
    q.z = q.z0;
    q.age = 0;
    q.life = PARTICLE_LIFE;
    q.fall = 1.3 + Math.random() * 0.9;            // units per second
    q.freq = 0.9 + Math.random() * 0.9;            // sway frequency (rad/s)
    q.phase = Math.random() * TAU;
    q.swayAmp = 0.6 + Math.random() * 0.8;         // left-right swing amplitude
    q.baseRz = Math.random() * TAU;
    q.rx = Math.random() * TAU;
    q.ry = Math.random() * TAU;
    q.rz = q.baseRz;
    q.wx = (Math.random() * 2 - 1) * 3;           // tumble speeds
    q.wy = (Math.random() * 2 - 1) * 3;
    q.wz = 0;
    q.scale = (0.8 + Math.random() * 0.6) * 1.2 * this.sizeMul;
    return true;
  }

  _spawnSnow() {
    const q = this.snowPool.acquire();
    if (!q) return false;
    placeInSpawnArea(q);
    q.x = q.x0;
    q.y = SPAWN_Y + Math.random() * 3;
    q.z = q.z0;
    q.age = 0;
    q.life = PARTICLE_LIFE;
    q.fall = 1.6 + Math.random() * 1.0;
    q.freq = 0.8 + Math.random() * 0.8;
    q.phase = Math.random() * TAU;
    q.swayAmp = 0.15 + Math.random() * 0.35;
    q.rx = q.ry = q.rz = 0;
    q.scale = (0.6 + Math.random() * 0.9) * this.sizeMul;
    return true;
  }

  /**
   * Autumn leaf physics:
   *  - constant-ish fall speed (a simple drag model, pre-randomised per leaf)
   *  - sideways sway: x = anchor + sin(phase) * amplitude (+ gust)
   *  - tumbling: integrated angular velocity on x/y, plus a rocking z swing
   */
  _stepLeaf(q, dt) {
    q.age += dt;
    q.y -= q.fall * dt;
    const s = q.age * q.freq + q.phase;
    q.x = q.x0 + Math.sin(s) * q.swayAmp + this.gust * 0.6;
    q.z = q.z0 + Math.cos(s * 0.7) * q.swayAmp * 0.5;
    q.rx += q.wx * dt;
    q.ry += q.wy * dt;
    q.rz = q.baseRz + Math.sin(s) * 0.7;
  }

  /** Snow physics: slower fall, tiny jitter, drifts with the gust. */
  _stepSnow(q, dt) {
    q.age += dt;
    q.y -= q.fall * dt;
    const s = q.age * q.freq + q.phase;
    q.x = q.x0 + Math.sin(s) * q.swayAmp + this.gust * 0.4;
    q.z = q.z0 + Math.cos(s * 0.8) * q.swayAmp * 0.6;
  }
}
