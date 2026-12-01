/* =============================================================================
 * MapleLeafSystem.js — momiji (紅葉) particle system.
 *
 * • One procedural maple-leaf mesh (7 pointed, serrated lobes, slightly cupped)
 *   rendered with a single THREE.InstancedMesh → 1 draw call for every leaf.
 * • Object pool: a fixed-capacity pool of leaves stored as struct-of-arrays
 *   (Float32Array per attribute).  Nothing is allocated after start-up:
 *   leaves that fall out of the scene or finish resting on the grass are
 *   recycled in place (re-spawned above the island with new random traits).
 * • `active` can be changed at runtime (adaptive quality) — only the first
 *   `active` slots are simulated and drawn (InstancedMesh.count).
 *
 * Motion model ("falling leaf flutter") per leaf:
 *   phase += ω·dt
 *   horizontal  = wind·drift + swayDir · A·ω·cos(phase) + turbulence
 *   vertical    = −vFall · (0.45 + 0.75·|cos(phase)|)
 *                 → the leaf drops fastest through the bottom of each swing
 *                   and hangs at the turning points, like a real leaf
 *   roll        = rollAmp · sin(phase)   (tilts into each swing)
 *   yaw        += spin·dt;  ~30 % of leaves also tumble end-over-end
 * Wind = slowly rotating direction × gusts (sum of incommensurate sines).
 * Leaves that cross the island's grass plane land, follow the bobbing island
 * for a few seconds, shrink away and are recycled.
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const { TAU } = TI.MathX;

  const FALLING = 0, LANDED = 1, FADING = 2;

  /** Acer palmatum outline in polar form around the blade centre (tip = +Y). */
  function mapleOutline(samples) {
    const LOBES = [
      { a: 0, len: 1.0, w: 0.42 },
      { a: 0.8, len: 0.88, w: 0.4 }, { a: -0.8, len: 0.88, w: 0.4 },
      { a: 1.58, len: 0.64, w: 0.37 }, { a: -1.58, len: 0.64, w: 0.37 },
      { a: 2.28, len: 0.36, w: 0.3 }, { a: -2.28, len: 0.36, w: 0.3 },
    ];
    const notch = 0.24, gap = 0.2;
    const pts = [];
    for (let i = 0; i <= samples; i++) {
      const th = -Math.PI + gap + (i / samples) * (TAU - 2 * gap);
      let r = notch;
      for (const l of LOBES) {
        const d = Math.abs(th - l.a) / l.w;
        if (d < 1) {
          const shape = Math.pow(1 - d, 0.75); // pointed tip, convex flanks
          const teeth = 1 + 0.07 * Math.max(0, Math.sin(d * 17)) * (1 - d); // serration
          r = Math.max(r, notch + (l.len - notch) * shape * teeth);
        }
      }
      pts.push([Math.sin(th) * r, Math.cos(th) * r]);
    }
    const sy = -notch * 0.98;
    pts.push([0.028, sy], [0.022, -0.62], [-0.022, -0.62], [-0.028, sy]); // petiole
    return { pts, lobes: LOBES, blade: samples + 1 };
  }

  function buildLeaf() {
    const { pts, lobes, blade } = mapleOutline(60);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    // pivot at the blade centre (ignoring the stem) so the leaf spins naturally
    let bMinY = Infinity;
    for (let i = 0; i < blade; i++) bMinY = Math.min(bMinY, pts[i][1]);
    const cx = 0, cy = (bMinY + maxY) / 2;
    const S = maxY - bMinY;
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2((x - cx) / S, (y - cy) / S)));
    const geo = new THREE.ShapeGeometry(shape);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      // cup the blade a little so the toon ramp catches it as it tumbles
      pos.setZ(i, -0.16 * x * x + 0.05 * y * y);
      uv.setXY(i, ((x * S + cx) - minX) / (maxX - minX), ((y * S + cy) - minY) / (maxY - minY));
    }
    // Bake "lying flat" into the geometry: blade in XZ plane, normal +Y, tip → −Z.
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return { geo, pts, lobes, bounds: { minX, maxX, minY, maxY } };
  }

  /** Canvas vein texture (white base, darker veins & rim) — tinted per instance. */
  function buildVeinTexture(leaf, size) {
    const c = TI.Tex.canvas(size);
    const g = c.getContext('2d');
    const { minX, maxX, minY, maxY } = leaf.bounds;
    const tx = (x) => ((x - minX) / (maxX - minX)) * size;
    const ty = (y) => (1 - (y - minY) / (maxY - minY)) * size;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, size, size);
    const grd = g.createRadialGradient(tx(0), ty(0.05), size * 0.05, tx(0), ty(0.05), size * 0.55);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(1, 'rgba(200,190,185,1)');
    g.fillStyle = grd;
    g.beginPath();
    leaf.pts.forEach(([x, y], i) => (i ? g.lineTo(tx(x), ty(y)) : g.moveTo(tx(x), ty(y))));
    g.closePath();
    g.fill();
    g.lineWidth = size * 0.03;
    g.strokeStyle = 'rgba(90,30,20,0.25)';
    g.stroke();
    g.lineCap = 'round';
    for (const l of leaf.lobes) {
      g.strokeStyle = 'rgba(110,40,25,0.32)';
      g.lineWidth = size * 0.018;
      g.beginPath();
      g.moveTo(tx(0), ty(-0.1));
      g.lineTo(tx(Math.sin(l.a) * l.len * 0.9), ty(Math.cos(l.a) * l.len * 0.9));
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.generateMipmaps = true;
    return tex;
  }

  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _m = new THREE.Matrix4();

  class MapleLeafSystem {
    /**
     * @param {{capacity?:number, count?:number, isOnIsland?:(x:number,z:number)=>boolean}} opts
     */
    constructor(opts) {
      opts = opts || {};
      const N = (this.capacity = opts.capacity || 1400);
      this.active = Math.min(opts.count || 900, N);
      this.isOnIsland = opts.isOnIsland || (() => false);
      this.bounds = { radius: 16, top: 16, bottom: -14, maxDist2: 26 * 26 };

      const f = () => new Float32Array(N);
      this.px = f(); this.py = f(); this.pz = f();
      this.fall = f(); this.amp = f(); this.freq = f(); this.phase = f();
      this.yaw = f(); this.spin = f(); this.pitch = f(); this.tumble = f();
      this.rollAmp = f(); this.drift = f(); this.size = f(); this.timer = f();
      this.state = new Uint8Array(N);

      this.windX = 0;
      this.windZ = 0;
      this.gustBoost = 0;
      this.landed = 0;

      const leaf = buildLeaf();
      this.material = TI.Mat.toon({
        map: buildVeinTexture(leaf, 128),
        side: THREE.DoubleSide,
        emissive: new THREE.Color(0x2a0800),
      });
      this.mesh = new THREE.InstancedMesh(leaf.geo, this.material, N);
      this.mesh.name = 'MapleLeaves';
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false; // instances span the whole scene
      this.mesh.castShadow = false;
      this.mesh.receiveShadow = false;

      // Per-instance autumn colours (assigned once; recycled leaves keep theirs).
      const palette = [
        [0xc1121f, 3], [0xd62828, 4], [0xe63946, 3], [0xf25c24, 4],
        [0xf77f00, 3], [0xfc9e2a, 2], [0xffc93c, 2], [0x9bbf3a, 0.5],
      ];
      const total = palette.reduce((s, p) => s + p[1], 0);
      const col = new THREE.Color();
      for (let i = 0; i < N; i++) {
        let r = Math.random() * total, k = 0;
        while (r > palette[k][1] && k < palette.length - 1) r -= palette[k++][1];
        col.set(palette[k][0]).multiplyScalar(0.85 + Math.random() * 0.25);
        this.mesh.setColorAt(i, col);
        this._spawn(i, true);
      }
      this.mesh.instanceColor.needsUpdate = true;
      this.mesh.count = this.active;
    }

    /** Re-initialise slot i (object-pool recycling — no allocation). */
    _spawn(i, initial) {
      const b = this.bounds;
      const r = b.radius * Math.sqrt(Math.random());
      const a = Math.random() * TAU;
      // spawn biased upwind so the breeze carries leaves across the island
      this.px[i] = Math.cos(a) * r - this.windX * 5;
      this.pz[i] = Math.sin(a) * r - this.windZ * 5;
      this.py[i] = initial ? b.bottom + Math.random() * (b.top - b.bottom) : b.top + Math.random() * 4;
      this.fall[i] = 0.55 + Math.random() * 0.6;
      this.amp[i] = 0.35 + Math.random() * 0.65;
      this.freq[i] = 1.4 + Math.random() * 1.6;
      this.phase[i] = Math.random() * TAU;
      this.yaw[i] = Math.random() * TAU;
      this.spin[i] = (Math.random() - 0.5) * 1.6;
      const tumbler = Math.random() < 0.3;
      this.tumble[i] = tumbler ? (Math.random() < 0.5 ? -1 : 1) * (2.5 + Math.random() * 3.5) : 0;
      this.pitch[i] = tumbler ? Math.random() * TAU : (Math.random() - 0.5) * 0.7;
      this.rollAmp[i] = 0.45 + Math.random() * 0.5;
      this.drift[i] = 0.6 + Math.random() * 0.8;
      this.size[i] = 0.24 + Math.random() * 0.17;
      this.state[i] = FALLING;
      this.timer[i] = 0;
    }

    /** Adaptive quality hook: grow/shrink the number of simulated + drawn leaves. */
    setActiveCount(n) {
      n = Math.max(50, Math.min(this.capacity, Math.round(n)));
      for (let i = this.active; i < n; i++) this._spawn(i, false);
      this.active = n;
      this.mesh.count = n;
    }

    /** A playful wind gust (keyboard G / HUD) — decays over a few seconds. */
    gust(strength) {
      this.gustBoost = Math.min(4, this.gustBoost + (strength || 2.2));
    }

    /**
     * @param {number} dt
     * @param {number} time
     * @param {{a:number,b:number,c:number}} ground  island grass plane y = a·x + b·z + c
     */
    update(dt, time, ground) {
      // --- global wind: slowly veering direction × gusts
      const ang = 0.6 + Math.sin(time * 0.05) * 1.2 + Math.sin(time * 0.013) * 2.0;
      this.gustBoost *= Math.exp(-0.9 * dt);
      const gust = 0.55 + 0.35 * Math.sin(time * 0.37) * Math.sin(time * 0.23 + 1.3) + this.gustBoost;
      const wx = (this.windX = Math.cos(ang) * gust);
      const wz = (this.windZ = Math.sin(ang) * gust);
      const swirl = this.gustBoost * 0.6;

      const { px, py, pz, state, timer } = this;
      const bottom = this.bounds.bottom, maxD2 = this.bounds.maxDist2;
      const ga = ground.a, gb = ground.b, gc = ground.c;
      const arr = this.mesh.instanceMatrix.array;
      let landed = 0;

      for (let i = 0; i < this.active; i++) {
        let scale = this.size[i];
        if (state[i] === FALLING) {
          // --- flutter: pendulum sway along the leaf's own X axis
          const ph = (this.phase[i] += this.freq[i] * dt);
          const s = Math.sin(ph), c = Math.cos(ph);
          const swayVel = this.amp[i] * this.freq[i] * c;
          const yaw = (this.yaw[i] += this.spin[i] * dt);
          const dirX = Math.cos(yaw), dirZ = -Math.sin(yaw);
          // cheap divergence-free-ish turbulence from position & time
          const tx = Math.sin(pz[i] * 0.35 + time * 0.9 + i) * 0.25 - pz[i] * swirl * 0.03;
          const tz = Math.cos(px[i] * 0.33 + time * 0.8 + i * 0.5) * 0.25 + px[i] * swirl * 0.03;
          const d = this.drift[i];
          px[i] += (wx * d + dirX * swayVel + tx) * dt;
          pz[i] += (wz * d + dirZ * swayVel + tz) * dt;
          py[i] -= this.fall[i] * (0.45 + 0.75 * Math.abs(c)) * dt;
          if (this.tumble[i] !== 0) this.pitch[i] += this.tumble[i] * dt;

          // --- landing test against the (moving) grass plane
          const gy = ga * px[i] + gb * pz[i] + gc;
          if (py[i] <= gy + 0.05 && py[i] > gy - 0.5 && this.isOnIsland(px[i], pz[i])) {
            state[i] = LANDED;
            timer[i] = 4 + Math.random() * 5;
            this.pitch[i] = (Math.random() - 0.5) * 0.12;
          } else if (py[i] < bottom || px[i] * px[i] + pz[i] * pz[i] > maxD2) {
            this._spawn(i, false); // recycle
          }
          _e.set(this.pitch[i], yaw, this.rollAmp[i] * s);
        } else {
          // --- resting on the island: ride the bob, then shrink away
          landed++;
          py[i] = ga * px[i] + gb * pz[i] + gc + 0.05; // just above grass / pond surface
          timer[i] -= dt;
          if (state[i] === LANDED && timer[i] <= 0) {
            state[i] = FADING;
            timer[i] = 0.8;
          } else if (state[i] === FADING) {
            if (timer[i] <= 0) {
              this._spawn(i, false);
              scale = this.size[i];
            } else {
              scale *= timer[i] / 0.8;
            }
          }
          _e.set(this.pitch[i], this.yaw[i], 0);
        }
        _p.set(px[i], py[i], pz[i]);
        _s.set(scale, scale, scale);
        _q.setFromEuler(_e);
        _m.compose(_p, _q, _s);
        _m.toArray(arr, i * 16);
      }
      this.landed = landed;
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  MapleLeafSystem.buildLeaf = buildLeaf;
  TI.MapleLeafSystem = MapleLeafSystem;
})(window);
