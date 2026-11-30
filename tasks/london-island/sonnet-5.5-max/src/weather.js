/* ==========================================================================
 * weather.js — WeatherSystem
 *
 *   • owns the SeasonTimeline (auto 32 s/season with a 7 s smooth cross-fade, or locked)
 *   • four pooled particle species, each = core.ParticlePool (physics) + one
 *     InstancedMesh (rendering):  maple leaves · blossom petals · snow · rain
 *   • spring mist banks, summer/night fireflies, wind gusts, showers + rainbow
 *   • drives the world-wide snow-coverage shader uniform
 *
 * Seasons never "switch": every number below is a weighted blend of the four
 * season records, so a cross-fade is just the weights moving.
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit;
  const { TAU, clamp, smoothstep, mulberry32, islandRadiusAt } = core;

  // Scratch objects: the update loop allocates nothing.
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
  const _p = new THREE.Vector3(), _s = new THREE.Vector3();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  /** One particle species: pooled physics (core.ParticlePool) + a single InstancedMesh. */
  class ParticleLayer {
    constructor(o) {
      this.kind = o.kind;
      this.mode = o.mode;                                  // 'tumble' | 'billboard' | 'streak'
      this.pool = new core.ParticlePool(o.kind, o.count, o.vol, o.seed);
      this.mesh = new THREE.InstancedMesh(o.geometry, o.material, o.count);
      this.mesh.frustumCulled = false;                     // instances are spread over the whole sky volume
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.visible = false;
      this.mesh.name = 'Particles_' + o.kind;
      if (o.palette) {                                     // per-instance tint: fixed at spawn-slot creation
        const c = new THREE.Color();
        for (let i = 0; i < o.count; i++) {
          c.set(o.palette[this.pool.tint[i] % o.palette.length]);
          const k = 0.88 + 0.24 * ((i * 37) % 11) / 10;    // slight brightness variety
          c.multiplyScalar(k);
          this.mesh.setColorAt(i, c);
        }
        this.mesh.instanceColor.needsUpdate = true;
      }
      for (let i = 0; i < o.count; i++) this.mesh.setMatrixAt(i, ZERO);
      this.mesh.instanceMatrix.needsUpdate = true;
    }

    /** Step the physics and upload one matrix per slot. */
    update(dt, time, env, camera, boost) {
      const pool = this.pool, mesh = this.mesh;
      if (pool.active === 0 && pool.alive === 0) { mesh.visible = false; return; }
      pool.step(dt, time, env);
      mesh.visible = pool.alive > 0;
      if (!mesh.visible) return;
      const n = pool.count, cq = camera.quaternion, cx = camera.position.x, cz = camera.position.z;
      for (let i = 0; i < n; i++) {
        const sc = pool.scale[i];
        if (pool.state[i] === 0 || sc < 0.001) { mesh.setMatrixAt(i, ZERO); continue; }
        _p.set(pool.x[i], pool.y[i], pool.z[i]);
        const s = pool.size[i] * sc * boost;
        if (this.mode === 'tumble') {                      // leaves / petals: free 3-D tumbling
          _e.set(pool.rx[i], pool.ry[i], pool.rz[i]);
          _q.setFromEuler(_e);
          _s.set(s, s, s);
        } else if (this.mode === 'billboard') {            // snow: always face the camera
          _q.copy(cq);
          _s.set(s, s, s);
        } else {                                           // rain: vertical streak, yawed towards the camera, slanted by the wind
          _e.set(0, Math.atan2(cx - pool.x[i], cz - pool.z[i]), -clamp(env.windX * 0.04, -0.25, 0.25), 'YXZ');
          _q.setFromEuler(_e);
          _p.y += s * 0.5;
          _s.set(0.045 * boost, s, 1);
        }
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(i, _m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  class WeatherSystem {
    /**
     * @param {THREE.Scene} scene
     * @param {THREE.Camera} camera
     * @param {Island} island  (mist + fireflies hover with it)
     */
    constructor(scene, camera, island) {
      this.camera = camera;
      this.island = island;
      this.timeline = new core.SeasonTimeline();
      this.quality = 1;               // 0..1 adaptive particle budget
      this.boost = 1;                 // particle size boost on tiny viewports
      this.state = { windX: 0, windZ: 0, rain: 0, rainbow: 0, overcast: 0, particles: 0, shower: 0 };
      this.env = { windX: 0, windZ: 0, ground: null };
      this.groundY = 0.03;
      this.env.ground = (x, z) => (Math.hypot(x, z) < islandRadiusAt(Math.atan2(z, x)) - 0.6 ? this.groundY : -Infinity);

      const group = (this.group = new THREE.Group());
      group.name = 'Weather';
      scene.add(group);

      const plane = new THREE.PlaneGeometry(1, 1);
      const vol = (r) => ({ radius: r, top: 24, floor: -28 });
      this.layers = {
        leaf: new ParticleLayer({
          kind: 'leaf', mode: 'tumble', count: 520, vol: vol(27), seed: 11, geometry: plane,
          material: Kit.toon({ map: Kit.tex.leaf(), alphaTest: 0.45, side: THREE.DoubleSide }, false),
          palette: [0xd9381e, 0xf07a1c, 0xf2b72a, 0xb5532a],
        }),
        petal: new ParticleLayer({
          kind: 'petal', mode: 'tumble', count: 320, vol: vol(26), seed: 12, geometry: plane,
          material: Kit.toon({ map: Kit.tex.petal(), alphaTest: 0.4, side: THREE.DoubleSide }, false),
          palette: [0xffc2d6, 0xffe3ec, 0xffffff, 0xffa9c4],
        }),
        snow: new ParticleLayer({
          kind: 'snow', mode: 'billboard', count: 1100, vol: vol(30), seed: 13, geometry: plane,
          material: new THREE.MeshBasicMaterial({ map: Kit.tex.flake(), transparent: true, depthWrite: false, color: 0xffffff }),
        }),
        rain: new ParticleLayer({
          kind: 'rain', mode: 'streak', count: 760, vol: vol(24), seed: 14, geometry: plane,
          material: new THREE.MeshBasicMaterial({ map: Kit.tex.rain(), transparent: true, depthWrite: false, color: 0xd6e9ff, opacity: 0.6 }),
        }),
      };
      Object.values(this.layers).forEach((l) => group.add(l.mesh));

      this._buildMist();
      this._buildFireflies();
    }

    /* ------------------------------------------------------------- mist banks */
    _buildMist() {
      const tex = Kit.tex.mist(), r = mulberry32(555);
      this.mist = [];
      for (let i = 0; i < 18; i++) {
        const low = i >= 14;                                       // a few hang below the rim
        const a = r() * TAU, rad = low ? 12 + r() * 5 : 3 + r() * 15;
        const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, color: 0xffffff });
        const s = new THREE.Sprite(m);
        const sc = low ? 9 + r() * 6 : 6.5 + r() * 6;
        s.scale.set(sc, sc * 0.55, 1);
        s.position.set(Math.cos(a) * rad, low ? -2.5 + r() * 2.2 : 0.5 + r() * 1.8, Math.sin(a) * rad);
        s.userData = { base: s.position.clone(), ph: r() * TAU, f: 0.5 + r() * 0.7, amp: 1 + r() * 1.6 };
        s.visible = false;
        this.island.root.add(s);
        this.mist.push(s);
      }
    }

    /* ------------------------------------------------------------ fireflies */
    _buildFireflies() {
      const tex = Kit.tex.glow(), r = mulberry32(777);
      this.flies = [];
      for (let g = 0; g < 2; g++) {
        const n = 20, arr = new Float32Array(n * 3), base = [];
        for (let i = 0; i < n; i++) {
          const a = r() * TAU, rad = 3 + r() * 12.5;
          base.push({ x: Math.cos(a) * rad, y: 0.5 + r() * 2.2, z: Math.sin(a) * rad, ph: r() * TAU, f: 0.4 + r() * 0.8 });
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const mat = new THREE.PointsMaterial({ map: tex, color: 0xd8ff7a, size: 0.55, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
        const pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false; pts.visible = false;
        this.island.root.add(pts);
        this.flies.push({ pts, mat, base, ph: g * 1.9 });
      }
    }

    /* ------------------------------------------------------------- public API */
    /** Step 1 of a frame: advance the season weights (must run BEFORE the atmosphere is solved). */
    advanceSeason(dt) { this.timeline.update(dt); return this.timeline.weights; }

    setQuality(q) { this.quality = clamp(q, 0.15, 1); }
    setViewportHeight(h) { this.boost = clamp(640 / Math.max(h, 120), 1, 2.4); }

    /** Step 2: run after solveAtmosphere – may modulate `atm` (rain dims the sun, etc). */
    update(dt, t, atm) {
      const S = atm.season, st = this.state, env = this.env, L = this.layers;

      /* --- wind: slowly turning direction + gusts (product of two incommensurate sines) --- */
      const gust = 0.6 + 0.4 * Math.sin(t * 0.31) * Math.sin(t * 0.113 + 1.0);
      const w = S.wind * gust, ang = 0.7 + 0.6 * Math.sin(t * 0.05);
      env.windX = st.windX = Math.cos(ang) * w * 1.5;
      env.windZ = st.windZ = Math.sin(ang) * w * 0.8;
      this.groundY = this.island.root.position.y + 0.03;

      /* --- spring showers: a slow oscillator h; rain when h is high, rainbow on the falling side --- */
      const arg = (TAU * t) / 28 - 2.2, h = 0.5 + 0.5 * Math.sin(arg), cs = Math.cos(arg);
      const shower = smoothstep(0.55, 0.95, h);
      const rainLevel = S.rain * (0.025 + 0.975 * shower);        // a whisper of drizzle between showers
      st.shower = shower;
      st.rain = rainLevel;
      st.rainbow = S.rain * atm.day * smoothstep(0.45, 0.8, h) * smoothstep(0.2, -0.2, cs);

      /* --- how much of each particle species is allowed to live (smooth because S.* are blended) --- */
      const q = this.quality;
      L.leaf.pool.setDensity(S.leaf * q);
      L.petal.pool.setDensity(S.petal * q);
      L.snow.pool.setDensity(S.snow * q);
      L.rain.pool.setDensity(rainLevel * 0.9 * q);

      /* --- weather -> light: rain dims the sun and greys the clouds, snow softens the light --- */
      atm.sunIntensity *= 1 - 0.38 * rainLevel - 0.1 * S.snow;
      atm.sunGlow *= 1 - 0.7 * rainLevel;
      atm.hemiIntensity *= 1 - 0.05 * rainLevel;
      const g = 1 - 0.3 * rainLevel;
      atm.cloud[0] *= g; atm.cloud[1] *= g; atm.cloud[2] *= g;
      st.overcast = clamp(rainLevel * 0.7 + S.snow * 0.35, 0, 1);

      /* --- snow coverage on every up-facing surface in the world (shared shader uniform) --- */
      Kit.hooks.snow.value = smoothstep(0.04, 0.96, S.snow);

      /* --- particle materials follow the light so flakes don't glow at night --- */
      const lv = 0.32 + 0.68 * atm.light;
      L.snow.mesh.material.color.setRGB(lv * 0.96, lv * 0.98, Math.min(1, lv * 1.04 + 0.05));
      L.rain.mesh.material.color.setRGB(0.55 * lv + 0.2, 0.62 * lv + 0.22, 0.75 * lv + 0.22);
      L.rain.mesh.material.opacity = 0.2 + 0.4 * atm.light;

      /* --- step + render every species --- */
      const cam = this.camera;
      let total = 0;
      for (const k in L) { L[k].update(dt, t, env, cam, this.boost); total += L[k].pool.alive; }
      st.particles = total;

      this._updateMist(t, atm, S);
      this._updateFireflies(t, atm, S);
    }

    _updateMist(t, atm, S) {
      // humid season => banks of low mist, thickest in the morning; colour follows the fog
      const lvl = clamp(S.banks, 0, 1) * (0.55 + 0.45 * clamp(atm.fogDensity / Math.max(S.fog, 1e-4) - 0.6, 0, 1));
      const vis = lvl > 0.02 && atm.light > 0.02;
      for (let i = 0; i < this.mist.length; i++) {
        const s = this.mist[i], d = s.userData;
        s.visible = vis;
        if (!vis) continue;
        const k = 0.65 + 0.35 * Math.sin(t * 0.35 * d.f + d.ph);
        s.material.opacity = clamp(0.38 * lvl * k * (0.35 + 0.65 * atm.light), 0, 0.5);
        s.material.color.setRGB(atm.fog[0], atm.fog[1], atm.fog[2]);
        s.position.set(d.base.x + Math.sin(t * 0.07 * d.f + d.ph) * d.amp, d.base.y, d.base.z + Math.cos(t * 0.06 * d.f + d.ph) * d.amp);
      }
    }

    _updateFireflies(t, atm, S) {
      const vis = atm.night * S.fireflies;
      for (const f of this.flies) {
        f.pts.visible = vis > 0.03;
        if (!f.pts.visible) continue;
        f.mat.opacity = clamp(vis * (0.55 + 0.45 * Math.sin(t * 1.7 + f.ph)), 0, 0.95);
        const a = f.pts.geometry.attributes.position.array;
        for (let i = 0; i < f.base.length; i++) {
          const b = f.base[i];
          a[i * 3] = b.x + Math.sin(t * 0.6 * b.f + b.ph) * 0.9;
          a[i * 3 + 1] = b.y + Math.sin(t * 0.9 * b.f + b.ph * 2) * 0.35;
          a[i * 3 + 2] = b.z + Math.cos(t * 0.5 * b.f + b.ph) * 0.9;
        }
        f.pts.geometry.attributes.position.needsUpdate = true;
      }
    }

    /** Total live particles (debug HUD). */
    get particleCount() { return this.state.particles; }
  }

  NS.WeatherSystem = WeatherSystem;
})(typeof window !== 'undefined' ? window : globalThis);
