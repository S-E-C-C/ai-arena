/* ==========================================================================
 * WeatherSystem.js — pooled particle weather.
 *
 *   ParticlePool  fixed-capacity slot allocator (free stack + dense active list)
 *   FlutterField  autumn maple leaves / spring cherry petals (InstancedMesh)
 *   SnowField     winter snowflakes (Points + custom soft-sprite shader)
 *   RainField     spring drizzle streaks (LineSegments)
 *   MistLayer     spring morning mist banks (soft sprites)
 *   Fireflies     summer-night fireflies (GPU-animated Points)
 *
 * Nothing is allocated after start-up: particles live in typed arrays and are
 * recycled through the pools, render buffers are written in-place and only
 * the live range is drawn (InstancedMesh.count / setDrawRange).
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util, L = LND.LAYOUT;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();

  /* ------------------------------------------------------- ParticlePool */
  /**
   * O(1) acquire / release with zero allocation.
   *  free   : stack of unused slot ids
   *  active : dense list of live slot ids (draw order: instance k = active[k])
   * release(k) swap-removes entry k, so callers iterating the active list must
   * re-visit index k after a release (the last particle moved into it).
   */
  class ParticlePool {
    constructor(capacity) {
      this.capacity = capacity;
      this.active = new Int32Array(capacity);
      this.count = 0;
      this.free = new Int32Array(capacity);
      for (let i = 0; i < capacity; i++) this.free[i] = capacity - 1 - i;
      this.freeTop = capacity;
    }
    acquire() {
      if (this.freeTop === 0) return -1; // pool exhausted -> natural particle cap
      const id = this.free[--this.freeTop];
      this.active[this.count++] = id;
      return id;
    }
    release(k) {
      const id = this.active[k];
      this.active[k] = this.active[--this.count];
      this.free[this.freeTop++] = id;
    }
  }

  /** Random point for spawning: mostly above the island, some beyond its rim. */
  function spawnXZ(out, spread) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() < 0.7 ? Math.sqrt(Math.random()) * 14 : 14 + Math.random() * spread;
    out.x = Math.cos(a) * r;
    out.z = Math.sin(a) * r;
    return out;
  }

  /* ------------------------------------------------------- FlutterField */
  const FALLING = 0, RESTING = 1, FLOATING = 2;

  function mapleGeometry() {
    const pts = [[0, -0.5], [0.08, -0.22], [0.36, -0.3], [0.3, -0.1], [0.5, 0.06], [0.28, 0.12], [0.34, 0.36], [0.12, 0.26],
      [0, 0.5], [-0.12, 0.26], [-0.34, 0.36], [-0.28, 0.12], [-0.5, 0.06], [-0.3, -0.1], [-0.36, -0.3], [-0.08, -0.22]];
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2); // lies flat in XZ
  }
  function petalGeometry() {
    const s = new THREE.Shape();
    s.moveTo(0, -0.5);
    s.quadraticCurveTo(0.55, -0.1, 0.25, 0.45);
    s.lineTo(0, 0.3);
    s.lineTo(-0.25, 0.45);
    s.quadraticCurveTo(-0.55, -0.1, 0, -0.5);
    return new THREE.ShapeGeometry(s, 6).rotateX(-Math.PI / 2);
  }

  class FlutterField {
    constructor(o) {
      const cap = o.capacity;
      this.o = o;
      this.pool = new ParticlePool(cap);
      const F = () => new Float32Array(cap);
      this.px = F(); this.py = F(); this.pz = F(); this.vy = F();
      this.ph = F(); this.fr = F(); this.amp = F(); this.sax = F(); this.saz = F();
      this.yaw = F(); this.spin = F(); this.tilt = F(); this.roll = F();
      this.size = F(); this.timer = F(); this.age = F(); this.resp = F(); this.gh = F();
      this.state = new Uint8Array(cap);
      this.col = new Uint8Array(cap);
      this.palette = o.colors.map((h) => new THREE.Color(h));
      this.mesh = new THREE.InstancedMesh(o.geometry, new THREE.MeshToonMaterial({ color: 0xffffff, side: THREE.DoubleSide, gradientMap: LND.GRADIENT }), cap);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.setColorAt(0, _c.set(0xffffff)); // creates instanceColor before first render
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.mesh.count = 0;
      this.mesh.frustumCulled = false;
      this.mesh.castShadow = !!o.shadow;
      this.acc = 0;
    }

    spawn(x, y, z) {
      const i = this.pool.acquire();
      if (i < 0) return;
      const o = this.o;
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vy[i] = o.fall[0] + Math.random() * (o.fall[1] - o.fall[0]);
      this.ph[i] = Math.random() * 6.283;
      this.fr[i] = 1.4 + Math.random() * 1.6;        // sway frequency (rad/s)
      this.amp[i] = 0.5 + Math.random() * 0.9;        // sway speed amplitude
      const a = Math.random() * 6.283;
      this.sax[i] = Math.cos(a); this.saz[i] = Math.sin(a); // sway axis
      this.yaw[i] = Math.random() * 6.283;
      this.spin[i] = (Math.random() - 0.5) * 3.5;
      this.tilt[i] = 0; this.roll[i] = 0;
      this.size[i] = o.size[0] + Math.random() * (o.size[1] - o.size[0]);
      this.resp[i] = 0.6 + Math.random() * 0.6;       // how strongly wind pushes this one
      this.state[i] = FALLING;
      this.age[i] = 0;
      this.timer[i] = 0;
      this.col[i] = (Math.random() * this.palette.length) | 0;
    }

    /**
     * Falling-leaf physics (cheap "pendulum glider" model):
     *  - the leaf swings back and forth along its own sway axis: v = amp*cos(phase)
     *  - it sinks fastest mid-swing and almost hovers at the turning points
     *    (sink = vy * (0.35 + 0.65*|sin(phase)|)), which reads as fluttering
     *  - pitch follows the swing (tilt = 0.9*sin(phase)), yaw spins steadily
     *  - wind drift is added on top, scaled per particle.
     * Landing: on grass it rests flat for a few seconds; on the Thames it
     * floats downstream (and may tumble over the waterfall); then it shrinks
     * and returns to the pool.
     */
    update(dt, rate, env, sources) {
      const o = this.o, pool = this.pool, isl = env.island, iy = env.islandY, wind = env.wind;
      // spawn (rate is particles / second, accumulated so fractional rates work)
      this.acc += rate * dt;
      let n = Math.min(this.acc | 0, 40);
      this.acc -= n;
      if (this.acc > 3) this.acc = 3;
      while (n-- > 0) {
        if (sources && sources.length && Math.random() < o.fromTrees) {
          const s = sources[(Math.random() * sources.length) | 0];
          this.spawn(s[0] + (Math.random() - 0.5) * 0.8, iy + s[1] + Math.random() * 0.5, s[2] + (Math.random() - 0.5) * 0.8);
        } else {
          spawnXZ(_p, 7);
          this.spawn(_p.x, iy + 12 + Math.random() * 6, _p.z);
        }
      }
      const R2 = (L.R - 0.2) * (L.R - 0.2), flow = 0.55 * (1 - env.season.ice * 0.9);
      const arr = this.mesh.instanceMatrix.array;
      const carr = this.mesh.instanceColor.array;
      let k = 0;
      while (k < pool.count) {
        const i = pool.active[k];
        this.age[i] += dt;
        let alive = true;
        const st = this.state[i];
        if (st === FALLING) {
          this.ph[i] += this.fr[i] * dt;
          const sw = Math.cos(this.ph[i]) * this.amp[i];
          const sink = this.vy[i] * (0.35 + 0.65 * Math.abs(Math.sin(this.ph[i])));
          this.px[i] += (this.sax[i] * sw + wind.x * this.resp[i]) * dt;
          this.pz[i] += (this.saz[i] * sw + wind.z * this.resp[i]) * dt;
          this.py[i] -= sink * dt;
          this.yaw[i] += this.spin[i] * dt;
          this.tilt[i] = Math.sin(this.ph[i]) * 0.9;
          this.roll[i] = Math.cos(this.ph[i] * 0.5) * 0.45;
          const x = this.px[i], z = this.pz[i];
          if (x * x + z * z < R2 && this.py[i] < iy + 2.2) {
            if (isl.isWater(x, z)) {
              if (this.py[i] <= iy + L.river.level + 0.03) {
                this.state[i] = FLOATING;
                this.timer[i] = 5 + Math.random() * 4;
              }
            } else {
              const gh = isl.getHeight(x, z) + 0.03;
              if (this.py[i] <= iy + gh) {
                this.py[i] = iy + gh;
                this.gh[i] = gh; // cache local ground height for the resting phase
                this.state[i] = RESTING;
                this.timer[i] = o.rest[0] + Math.random() * (o.rest[1] - o.rest[0]);
              }
            }
          } else if (this.py[i] < iy - 14) alive = false; // fell past the island
        } else {
          // settle flat (exponential easing toward 0 pitch / roll)
          const k2 = 1 - Math.exp(-6 * dt);
          this.tilt[i] -= this.tilt[i] * k2;
          this.roll[i] -= this.roll[i] * k2;
          this.timer[i] -= dt;
          if (st === FLOATING) {
            // drift downstream with the current; over the lip it tumbles down the waterfall
            this.px[i] += flow * dt;
            this.pz[i] += LND.riverSlope(this.px[i]) * flow * dt;
            this.py[i] = iy + L.river.level + 0.03 + Math.sin(this.age[i] * 2 + i) * 0.015;
            this.yaw[i] += 0.3 * dt;
            if (this.px[i] * this.px[i] + this.pz[i] * this.pz[i] > R2) {
              this.state[i] = FALLING;
              this.vy[i] = 2.5;
            }
          } else {
            this.py[i] = iy + this.gh[i]; // ride the bobbing island
          }
          if (this.timer[i] <= 0) alive = false;
        }
        if (!alive) {
          pool.release(k); // swap-remove: re-visit index k
          continue;
        }
        // fade in at birth, shrink away at the end of the rest timer
        let sc = this.size[i] * Math.min(1, this.age[i] * 2.5);
        if (st !== FALLING && this.timer[i] < 0.8) sc *= this.timer[i] / 0.8;
        _e.set(this.tilt[i], this.yaw[i], this.roll[i]);
        _q.setFromEuler(_e);
        _m.compose(_p.set(this.px[i], this.py[i], this.pz[i]), _q, _s.set(sc, sc, sc));
        _m.toArray(arr, k * 16);
        const cc = this.palette[this.col[i]];
        carr[k * 3] = cc.r;
        carr[k * 3 + 1] = cc.g;
        carr[k * 3 + 2] = cc.b;
        k++;
      }
      this.mesh.count = pool.count;
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------ SnowField */
  const SNOW_VS = `
    uniform float uPointScale;
    attribute float aSize;
    attribute float aAlpha;
    varying float vAlpha;
    #include <fog_pars_vertex>
    void main() {
      vAlpha = aAlpha;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = min(aSize * uPointScale / -mvPosition.z, 48.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`;
  const SNOW_FS = `
    uniform vec3 uColor;
    varying float vAlpha;
    #include <fog_pars_fragment>
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = 1.0 - smoothstep(0.12, 0.5, d);    // soft round flake
      gl_FragColor = vec4(uColor, a * vAlpha);
      #include <fog_fragment>
    }`;

  class SnowField {
    constructor(cap) {
      this.pool = new ParticlePool(cap);
      const F = () => new Float32Array(cap);
      this.px = F(); this.py = F(); this.pz = F(); this.vy = F(); this.ph = F(); this.fr = F(); this.amp = F(); this.size = F(); this.age = F();
      const g = new THREE.BufferGeometry();
      this.aPos = new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
      this.aSize = new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
      this.aAlpha = new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', this.aPos);
      g.setAttribute('aSize', this.aSize);
      g.setAttribute('aAlpha', this.aAlpha);
      g.setDrawRange(0, 0);
      this.mat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(1, 1, 1) } }]),
        vertexShader: SNOW_VS, fragmentShader: SNOW_FS, transparent: true, depthWrite: false, fog: true,
      });
      this.mat.uniforms.uPointScale = LND.shared.pointScale; // shared object, updated on resize
      this.points = new THREE.Points(g, this.mat);
      this.points.frustumCulled = false;
      this.acc = 0;
    }
    /**
     * Snowflake physics: constant terminal velocity + a slow circular
     * drift (cos / sin of a per-flake phase) + wind. Flakes that touch the
     * island are recycled immediately — the accumulated snow is shown by the
     * terrain's snowCover tint instead of millions of resting particles.
     */
    update(dt, rate, env) {
      const pool = this.pool, isl = env.island, iy = env.islandY, wind = env.wind;
      this.acc += rate * dt;
      let n = Math.min(this.acc | 0, 120);
      this.acc -= n;
      if (this.acc > 5) this.acc = 5;
      while (n-- > 0) {
        const i = pool.acquire();
        if (i < 0) break;
        spawnXZ(_p, 9);
        this.px[i] = _p.x; this.pz[i] = _p.z; this.py[i] = iy + 11 + Math.random() * 7;
        this.vy[i] = 0.7 + Math.random() * 0.6;
        this.ph[i] = Math.random() * 6.283;
        this.fr[i] = 0.6 + Math.random() * 1.2;
        this.amp[i] = 0.15 + Math.random() * 0.35;
        this.size[i] = 0.09 + Math.random() * 0.12;
        this.age[i] = 0;
      }
      const R2 = (L.R - 0.3) * (L.R - 0.3), pos = this.aPos.array, sz = this.aSize.array, al = this.aAlpha.array;
      let k = 0;
      while (k < pool.count) {
        const i = pool.active[k];
        this.age[i] += dt;
        this.ph[i] += this.fr[i] * dt;
        this.px[i] += (wind.x * 0.7 + Math.cos(this.ph[i]) * this.amp[i]) * dt;
        this.pz[i] += (wind.z * 0.7 + Math.sin(this.ph[i] * 0.8) * this.amp[i]) * dt;
        this.py[i] -= this.vy[i] * dt;
        const x = this.px[i], z = this.pz[i];
        let dead = this.py[i] < iy - 12; // below the island: recycle early
        if (!dead && x * x + z * z < R2 && this.py[i] < iy + 1.5) dead = this.py[i] < iy + isl.getHeight(x, z);
        if (dead) {
          pool.release(k);
          continue;
        }
        pos[k * 3] = x;
        pos[k * 3 + 1] = this.py[i];
        pos[k * 3 + 2] = z;
        sz[k] = this.size[i];
        al[k] = Math.min(1, this.age[i] * 1.5) * 0.95;
        k++;
      }
      this.points.geometry.setDrawRange(0, pool.count);
      this.aPos.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = true;
      this.mat.uniforms.uColor.value.copy(env.lightTint).addScalar(0.15);
    }
  }

  /* ------------------------------------------------------------ RainField */
  class RainField {
    constructor(cap) {
      this.pool = new ParticlePool(cap);
      const F = () => new Float32Array(cap);
      this.px = F(); this.py = F(); this.pz = F(); this.vy = F();
      const g = new THREE.BufferGeometry();
      this.aPos = new THREE.BufferAttribute(new Float32Array(cap * 6), 3).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', this.aPos);
      g.setDrawRange(0, 0);
      this.mat = new THREE.LineBasicMaterial({ color: 0xcfe3f5, transparent: true, opacity: 0.4, depthWrite: false });
      this.lines = new THREE.LineSegments(g, this.mat);
      this.lines.frustumCulled = false;
      this.acc = 0;
    }
    /** Fast straight fall, slanted by wind; drawn as short streaks along the velocity. */
    update(dt, rate, env) {
      const pool = this.pool, isl = env.island, iy = env.islandY, wind = env.wind;
      this.acc += rate * dt;
      let n = Math.min(this.acc | 0, 80);
      this.acc -= n;
      if (this.acc > 5) this.acc = 5;
      while (n-- > 0) {
        const i = pool.acquire();
        if (i < 0) break;
        spawnXZ(_p, 6);
        this.px[i] = _p.x; this.pz[i] = _p.z; this.py[i] = iy + 10 + Math.random() * 6;
        this.vy[i] = 9 + Math.random() * 3;
      }
      const R2 = (L.R - 0.3) * (L.R - 0.3), pos = this.aPos.array;
      const wx = wind.x * 1.6, wz = wind.z * 1.6;
      let k = 0;
      while (k < pool.count) {
        const i = pool.active[k];
        this.px[i] += wx * dt;
        this.pz[i] += wz * dt;
        this.py[i] -= this.vy[i] * dt;
        const x = this.px[i], z = this.pz[i];
        let dead = this.py[i] < iy - 16;
        if (!dead && x * x + z * z < R2 && this.py[i] < iy + 1.5) dead = this.py[i] < iy + isl.getHeight(x, z);
        if (dead) {
          pool.release(k);
          continue;
        }
        const len = 0.045; // streak = position minus a fraction of the velocity
        pos[k * 6] = x;
        pos[k * 6 + 1] = this.py[i];
        pos[k * 6 + 2] = z;
        pos[k * 6 + 3] = x - wx * len;
        pos[k * 6 + 4] = this.py[i] + this.vy[i] * len;
        pos[k * 6 + 5] = z - wz * len;
        k++;
      }
      this.lines.geometry.setDrawRange(0, pool.count * 2);
      this.aPos.needsUpdate = true;
      this.mat.color.copy(env.lightTint).multiplyScalar(0.85).addScalar(0.12);
    }
  }

  /* ------------------------------------------------------------ MistLayer */
  class MistLayer {
    constructor() {
      this.group = new THREE.Group(); // island-local
      this.items = [];
      const tex = U.puffTexture(), rng = U.rng(12);
      const add = (x, y, z, s, base, orbit) => {
        const m = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
        const sp = new THREE.Sprite(m);
        sp.scale.set(s, s * 0.55, 1);
        sp.position.set(x, y, z);
        sp.renderOrder = 3;
        this.group.add(sp);
        this.items.push({ sp, m, base, a: Math.atan2(z, x), r: Math.hypot(x, z), y, orbit, ph: rng() * 6, x0: x });
      };
      for (let i = 0; i < 9; i++) {
        const x = -11 + i * 2.8 + rng();
        add(x, L.river.level + 0.6 + rng() * 0.4, LND.riverZ(x), 5 + rng() * 3, 0.35, false); // over the Thames
      }
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2, r = 16 + rng() * 5;
        add(Math.cos(a) * r, -1 + rng() * 3, Math.sin(a) * r, 9 + rng() * 5, 0.45, true); // around the rim
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.3, r = 6 + rng() * 9;
        add(Math.cos(a) * r, -4 - rng() * 5, Math.sin(a) * r, 10 + rng() * 6, 0.5, true); // wisps under the island
      }
      this.time = 0;
    }
    update(dt, amount, env) {
      this.time += dt;
      this.group.visible = amount > 0.005;
      if (!this.group.visible) return;
      for (const it of this.items) {
        if (it.orbit) {
          it.a += dt * 0.02;
          it.sp.position.set(Math.cos(it.a) * it.r, it.y + Math.sin(this.time * 0.3 + it.ph) * 0.4, Math.sin(it.a) * it.r);
        } else {
          it.sp.position.x = it.x0 + Math.sin(this.time * 0.15 + it.ph) * 1.2;
        }
        it.m.opacity = amount * it.base * (0.75 + 0.25 * Math.sin(this.time * 0.4 + it.ph));
        it.m.color.copy(env.fogColor).lerp(env.lightTint, 0.25);
      }
    }
  }

  /* ------------------------------------------------------------ Fireflies */
  const FF_VS = `
    uniform float uTime;
    uniform float uPointScale;
    attribute vec3 aSeed;
    varying float vBlink;
    void main() {
      // GPU-only wandering: Lissajous orbit around the base point, no CPU cost
      vec3 p = position + vec3(sin(uTime * (0.6 + aSeed.x) + aSeed.y * 6.0) * 0.7,
                               sin(uTime * (0.9 + aSeed.y) + aSeed.z * 6.0) * 0.35,
                               cos(uTime * (0.5 + aSeed.z) + aSeed.x * 6.0) * 0.7);
      vBlink = pow(max(sin(uTime * (1.5 + aSeed.x * 2.0) + aSeed.z * 20.0), 0.0), 3.0);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = min(0.45 * uPointScale / -mv.z, 40.0);
      gl_Position = projectionMatrix * mv;
    }`;
  const FF_FS = `
    uniform float uIntensity;
    varying float vBlink;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = pow(1.0 - smoothstep(0.0, 1.0, d), 2.0);
      gl_FragColor = vec4(vec3(0.85, 1.0, 0.45) * a * vBlink * uIntensity, 1.0);
    }`;

  class Fireflies {
    constructor(spots) {
      const n = 90, pos = new Float32Array(n * 3), seed = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const s = spots[i % spots.length];
        pos[i * 3] = s[0] + (Math.random() - 0.5) * 2;
        pos[i * 3 + 1] = s[1] - 0.9 + Math.random() * 1.4;
        pos[i * 3 + 2] = s[2] + (Math.random() - 0.5) * 2;
        seed[i * 3] = Math.random();
        seed[i * 3 + 1] = Math.random();
        seed[i * 3 + 2] = Math.random();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
      this.mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 }, uPointScale: LND.shared.pointScale },
        vertexShader: FF_VS, fragmentShader: FF_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      this.points = new THREE.Points(g, this.mat);
      this.points.frustumCulled = false;
      this.points.renderOrder = 6;
      this.count = n;
    }
    update(dt, amount) {
      this.mat.uniforms.uTime.value += dt;
      this.mat.uniforms.uIntensity.value = amount;
      this.points.visible = amount > 0.01;
    }
  }

  /* -------------------------------------------------------- WeatherSystem */
  class WeatherSystem {
    /**
     * scene  : particles that fall through world space (leaves, petals, snow, rain)
     * island : Island instance (height queries, river test, local groups)
     * treeSpots : [[x, crownY, z], ...] island-local crowns leaves can drop from
     */
    constructor(scene, island, treeSpots, opts) {
      opts = opts || {};
      const q = opts.small ? 0.6 : 1;
      this.island = island;
      this.treeSpots = treeSpots;
      this.budget = 1;
      this.time = 0;
      this.wind = new THREE.Vector3();
      this.windStrength = 0;
      this.leaves = new FlutterField({ capacity: Math.round(900 * q), geometry: mapleGeometry(), size: [0.2, 0.34], fall: [0.9, 1.5], rest: [2.5, 5], fromTrees: 0.35, shadow: true,
        colors: [0xe8541e, 0xf08a24, 0xf2c230, 0xc8371f, 0xb5651d, 0xffa53a] });
      this.petals = new FlutterField({ capacity: Math.round(320 * q), geometry: petalGeometry(), size: [0.12, 0.18], fall: [0.6, 0.95], rest: [2, 4], fromTrees: 0.55, shadow: false,
        colors: [0xffc0d9, 0xffd6e6, 0xffb3cc, 0xfff0f5] });
      this.snow = new SnowField(Math.round(2600 * q));
      this.rain = new RainField(Math.round(700 * q));
      this.mist = new MistLayer();
      this.fireflies = new Fireflies(treeSpots);
      scene.add(this.leaves.mesh, this.petals.mesh, this.snow.points, this.rain.lines);
      island.group.add(this.mist.group, this.fireflies.points);
      this.stats = { leaves: 0, petals: 0, snow: 0, rain: 0, total: 0 };
      this.blossomSpots = treeSpots.filter((s) => s[3] === 2); // pink cherry trees
    }

    /**
     * Wind = slowly veering direction x gusts. Gusts are a product of two
     * incommensurate sines, so they never repeat visibly. Strength scales
     * with the season (autumn windy, summer calm).
     */
    updateWind(dt, season) {
      this.time += dt;
      const t = this.time;
      const dir = 0.4 + Math.sin(t * 0.05) * 0.9;
      const gust = 0.62 + 0.38 * Math.sin(t * 0.83) * Math.sin(t * 0.37 + 1.7);
      this.windStrength = U.clamp(season.wind * gust, 0, 1);
      this.wind.set(Math.cos(dir), 0, Math.sin(dir)).multiplyScalar(this.windStrength * 1.6);
    }

    update(dt, env) {
      const s = env.season, b = this.budget;
      // spring drizzle comes in showers (slow on/off noise) between misty spells
      const shower = U.smoothstep(0.45, 0.75, U.noise2(this.time * 0.08, 3.7));
      this.rainAmount = s.drizzle * shower;
      this.leaves.update(dt, s.leafRate * 42 * b, env, this.treeSpots);
      this.petals.update(dt, s.petalRate * 14 * b, env, this.blossomSpots.length ? this.blossomSpots : this.treeSpots);
      this.snow.update(dt, s.snowRate * 125 * b, env);
      this.rain.update(dt, s.drizzle * shower * 320 * b, env);
      this.rain.mat.opacity = 0.18 + 0.25 * s.drizzle;
      this.mist.update(dt, s.mist * (0.55 + 0.45 * env.day.dawnMist), env);
      this.fireflies.update(dt, s.fireflies * env.day.night);
      const st = this.stats;
      st.leaves = this.leaves.pool.count;
      st.petals = this.petals.pool.count;
      st.snow = this.snow.pool.count;
      st.rain = this.rain.pool.count;
      st.total = st.leaves + st.petals + st.snow + st.rain + (this.fireflies.points.visible ? this.fireflies.count : 0);
    }
  }

  LND.ParticlePool = ParticlePool;
  LND.WeatherSystem = WeatherSystem;
})();
