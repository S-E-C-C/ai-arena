/* =============================================================================
 * Landmarks.js — Japanese landmarks scattered around the Tokyo Tower.
 *
 *   Landmark          base class: merged toon meshes + light-up behaviour
 *   ToriiGate         vermilion torii standing in the pond (Itsukushima-style)
 *                     with drifting paper lanterns (tōrō nagashi)
 *   Pagoda            five-storey pagoda (五重塔) with eave lanterns
 *   MountFuji         ukiyo-e style Fuji with jagged snow cap + climbers' trail
 *   KaminarimonGate   Asakusa's Thunder Gate with its giant red chōchin
 *   StoneLanterns     tōrō lining the paths
 *
 * Light control: each landmark samples DayNightCycle.lightLevelDelayed(delay)
 * with its own small delay, so at dusk the island lights up in a pleasing
 * cascade (tower first, then lanterns, pond, gate, pagoda, Fuji) and switches
 * off in the same order before dawn.  Glow is done with emissive materials,
 * additive GlowPoints and halo sprites; only a handful of PointLights are used
 * and they are never added/removed (intensity only) to avoid shader recompiles.
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const P = TI.Palette;
  const { TAU, smoothstep } = TI.MathX;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const C = (hex) => new THREE.Color(hex);
  const CORNERS = [[1, 1], [1, -1], [-1, -1], [-1, 1]];

  /** Hip roof (寄棟): rectangular eaves (±a, ±c) rising to a ridge of half-length r. */
  function hipRoof(a, c, r, h) {
    const A = [-a, 0, c], B = [a, 0, c], Cc = [a, 0, -c], D = [-a, 0, -c], E = [-r, h, 0], F = [r, h, 0];
    const tris = [A, B, F, A, F, E, Cc, D, E, Cc, E, F, B, Cc, F, D, A, E, A, D, Cc, A, Cc, B];
    const pos = new Float32Array(tris.length * 3);
    tris.forEach((v, i) => {
      pos[i * 3] = v[0];
      pos[i * 3 + 1] = v[1];
      pos[i * 3 + 2] = v[2];
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g; // MeshBuilder derives flat normals for geometry without normals
  }

  /* ============================================================== Landmark */
  class Landmark {
    constructor(name, opts) {
      opts = opts || {};
      this.name = name;
      this.group = new THREE.Group();
      this.group.name = name;
      this.lightDelay = opts.lightDelay || 0; // fraction of a cycle
      this.level = 0;
      this.builder = new TI.MeshBuilder();
      this.glowLayers = [];
      this.glowPoints = [];
      this.halos = [];
      this.lights = [];
    }

    static materials() {
      if (!Landmark._mats) Landmark._mats = { toon: TI.Mat.toonVC(), outline: TI.Mat.outline(P.outline, 0.032) };
      return Landmark._mats;
    }

    /** Declare a builder layer whose material self-illuminates with the light level. */
    glowLayer(key, glowColor, strength) {
      const material = TI.Mat.toonVC({ emissive: new THREE.Color(0x000000) });
      this.glowLayers.push({ key, material, color: C(glowColor), strength: strength === undefined ? 1 : strength });
      return material;
    }

    addGlowPoints(points, opts, parent) {
      const gp = new TI.GlowPoints(points, opts);
      (parent || this.group).add(gp.points);
      this.glowPoints.push(gp);
      return gp;
    }

    addHalo(color, sx, sy, opacity, x, y, z, parent) {
      const h = TI.makeHalo(color, sx, sy, 0);
      h.position.set(x, y, z);
      h.visible = false;
      (parent || this.group).add(h);
      this.halos.push({ sprite: h, opacity });
      return h;
    }

    addPointLight(color, intensity, distance, x, y, z) {
      const l = new THREE.PointLight(color, 0, distance, 2);
      l.position.set(x, y, z);
      this.group.add(l);
      this.lights.push({ light: l, intensity });
      return l;
    }

    /** Merge builder layers into meshes: 1 draw call per layer (+1 outline). */
    finalize(builder, parent) {
      builder = builder || this.builder;
      parent = parent || this.group;
      const m = Landmark.materials();
      const main = builder.build('main', m.toon, { outline: m.outline, castShadow: true, receiveShadow: true, name: this.name });
      if (main) parent.add(main);
      for (const gl of this.glowLayers) {
        if (!builder.has(gl.key)) continue;
        parent.add(builder.build(gl.key, gl.material, { receiveShadow: true, name: this.name + ':' + gl.key }));
      }
    }

    /** Lamp control: emissive, glow sprites/points and point lights all follow one level. */
    setLightLevel(level, time) {
      this.level = level;
      for (const gl of this.glowLayers) gl.material.emissive.copy(gl.color).multiplyScalar(level * gl.strength);
      for (const gp of this.glowPoints) gp.setLevel(level);
      for (const h of this.halos) {
        h.sprite.material.opacity = level * h.opacity;
        h.sprite.visible = level > 0.002;
      }
      for (const l of this.lights) l.light.intensity = level * l.intensity;
    }

    update(dt, time, cycle) {
      this.setLightLevel(cycle.lightLevelDelayed(this.lightDelay), time);
    }
  }

  /* ============================================================= ToriiGate */
  class ToriiGate extends Landmark {
    /** Group origin = pond centre; local +Z points away from the island centre. */
    constructor() {
      super('ToriiGate', { lightDelay: 0.008 });
      const b = this.builder;
      const red = P.vermilion, ink = P.ink;
      const H = 2.4, S = 1.05;
      const gate = new THREE.Matrix4().makeTranslation(0, 0, 0.45);
      for (const s of [-1, 1]) {
        b.rod('main', V(s * S, -0.3, 0), V(s * S * 0.965, H, 0), 0.11, red, 0.88, 12, gate); // hashira
        b.put('main', TI.Geo.cyl(12), { x: s * S, y: 0.06, sx: 0.15, sy: 0.16, sz: 0.15, parent: gate }, ink); // nemaki
      }
      b.put('main', TI.Geo.box(), { y: H * 0.72, sx: 2 * S + 0.5, sy: 0.11, sz: 0.1, parent: gate }, red); // nuki
      b.put('main', TI.Geo.box(), { y: H * 0.83, sx: 0.11, sy: 0.3, sz: 0.09, parent: gate }, red); // gakuzuka
      b.put('main', TI.Geo.box(), { y: H * 0.835, z: 0.07, sx: 0.28, sy: 0.34, sz: 0.04, parent: gate }, ink); // plaque
      b.put('main', TI.Geo.box(), { y: H * 0.835, z: 0.092, sx: 0.18, sy: 0.24, sz: 0.012, parent: gate }, P.gold);
      b.put('main', TI.Geo.box(), { y: H * 0.94, sx: 2 * S + 0.7, sy: 0.12, sz: 0.15, parent: gate }, red); // shimaki
      b.put('main', TI.Geo.box(), { y: H + 0.04, sx: 2 * S + 0.55, sy: 0.12, sz: 0.24, parent: gate }, ink); // kasagi
      for (const s of [-1, 1]) {
        b.put('main', TI.Geo.box(), { x: s * (S + 0.48), y: H + 0.1, sx: 0.5, sy: 0.12, sz: 0.24, rz: s * 0.2, parent: gate }, ink);
      }

      // Floating paper lanterns (tōrō nagashi) slowly circling on the pond.
      this.floaters = new THREE.Group();
      this.floaters.name = 'FloatingLanterns';
      const fb = new TI.MeshBuilder();
      this.glowLayer('float', 0xffb35a, 1.0);
      const pts = [];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU + 0.3;
        const r = 0.45 + (i % 2) * 0.35;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        fb.put('main', TI.Geo.box(), { x, y: 0.06, z, sx: 0.22, sy: 0.04, sz: 0.22, ry: a }, P.woodDark);
        fb.put('float', TI.Geo.box(), { x, y: 0.17, z, sx: 0.15, sy: 0.17, sz: 0.15, ry: a }, P.paper);
        pts.push({ x, y: 0.2, z, size: 0.75, color: 0xffb35a });
      }
      this.finalize(fb, this.floaters);
      this.addGlowPoints(pts, { twinkle: 0.8, name: 'FloatGlow' }, this.floaters);
      this.group.add(this.floaters);

      this.finalize();
      this.addPointLight(0xffa04a, 1.1, 6.5, 0, 1.4, 0.2);
      this.addHalo(0xffa860, 4.6, 2.6, 0.22, 0, 0.45, 0);
    }

    update(dt, time, cycle) {
      super.update(dt, time, cycle);
      this.floaters.rotation.y = time * 0.12;
      this.floaters.position.y = Math.sin(time * 1.3) * 0.012;
    }
  }

  /* ================================================================ Pagoda */
  class Pagoda extends Landmark {
    constructor() {
      super('Pagoda', { lightDelay: 0.016 });
      const b = this.builder;
      this.glowLayer('glow', 0xffc46e, 0.9);
      b.put('main', TI.Geo.box(), { y: 0.1, sx: 2.1, sy: 0.2, sz: 2.1 }, P.stone);
      b.put('main', TI.Geo.box(), { y: 0.26, sx: 1.75, sy: 0.12, sz: 1.75 }, P.stoneDark);
      const lamps = [];
      let y = 0.32;
      for (let i = 0; i < 5; i++) {
        const w = 1.18 - i * 0.1;
        const h = 0.5 - i * 0.025;
        b.put('main', TI.Geo.box(), { y: y + h / 2, sx: w, sy: h, sz: w }, P.cream);
        for (const [cx, cz] of CORNERS) {
          b.put('main', TI.Geo.box(), { x: (cx * w) / 2, y: y + h / 2, z: (cz * w) / 2, sx: 0.09, sy: h, sz: 0.09 }, P.vermilion);
        }
        b.put('main', TI.Geo.box(), { y: y + 0.05, sx: w + 0.03, sy: 0.07, sz: w + 0.03 }, P.vermilion);
        for (let f = 0; f < 4; f++) {
          const a = (f * Math.PI) / 2;
          b.put('glow', TI.Geo.box(), {
            x: Math.sin(a) * (w / 2 + 0.006), y: y + h * 0.55, z: Math.cos(a) * (w / 2 + 0.006), ry: a,
            sx: w * 0.4, sy: h * 0.46, sz: 0.02,
          }, 0xd9b27a);
        }
        b.put('main', TI.Geo.box(), { y: y + h + 0.03, sx: w + 0.18, sy: 0.08, sz: w + 0.18 }, P.woodDark);
        const eave = w / 2 + 0.42;
        const rh = 0.3;
        b.put('main', TI.Geo.cone(4), { y: y + h + 0.07 + rh / 2, sx: eave * Math.SQRT2, sy: rh, sz: eave * Math.SQRT2, ry: Math.PI / 4 }, P.roof, { flat: true });
        for (const [cx, cz] of CORNERS) {
          // upturned eave tips + a hanging lantern under each corner
          b.put('main', TI.Geo.cone(4), {
            x: cx * eave * 0.98, y: y + h + 0.12, z: cz * eave * 0.98,
            sx: 0.07, sy: 0.24, sz: 0.07, rx: cz * 0.6, rz: -cx * 0.6,
          }, P.roofLight, { flat: true });
          const lx = cx * (eave - 0.12), lz = cz * (eave - 0.12);
          b.put('glow', TI.Geo.box(), { x: lx, y: y + h - 0.02, z: lz, sx: 0.07, sy: 0.1, sz: 0.07 }, P.paper);
          lamps.push({ x: lx, y: y + h - 0.02, z: lz, size: 0.55, color: 0xffbf66, threshold: (i / 5) * 0.7 });
        }
        y += h + 0.07 + rh * 0.4;
      }
      // sōrin spire: gold mast with nine rings and a jewel
      y += 0.12;
      b.put('main', TI.Geo.cyl(10), { y: y + 0.6, sx: 0.035, sy: 1.2, sz: 0.035 }, P.gold);
      for (let k = 0; k < 9; k++) {
        const r = 0.11 - k * 0.005;
        b.put('main', TI.Geo.cyl(12), { y: y + 0.18 + k * 0.085, sx: r, sy: 0.025, sz: r }, P.gold);
      }
      b.put('main', TI.Geo.sphere(10, 8), { y: y + 1.24, s: 0.075 }, P.gold);
      this.height = y + 1.3;
      this.finalize();
      this.addGlowPoints(lamps, { twinkle: 0.7, name: 'PagodaLamps' });
      this.addPointLight(0xffb060, 1.0, 6.5, 0, 1.8, 0);
      this.addHalo(0xffb066, 3.6, 5.2, 0.2, 0, 2.0, 0);
    }
  }

  /* ============================================================= MountFuji */
  class MountFuji extends Landmark {
    constructor(radius, height) {
      super('MountFuji', { lightDelay: 0.024 });
      const R = radius || 2.45;
      const H = height || 3.5;
      const top = 0.16;
      // Concave profile r(k) = top + (1-top)·(1-k)^2.2 — Fuji's famous sweeping slopes.
      const rAt = (k) => R * (top + (1 - top) * Math.pow(1 - k, 2.2));
      const pts = [];
      const steps = 18;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        pts.push(new THREE.Vector2(rAt(k), k * H));
      }
      pts.push(new THREE.Vector2(R * top * 0.62, H * 0.975), new THREE.Vector2(0.001, H * 0.955)); // crater rim + dip
      const geo = new THREE.LatheGeometry(pts, 44);

      const SNOW = C(0xf8fbff), BODY_HI = C(0x6f7fcc), BODY_LO = C(0x4a58a0);
      const FOREST = [C(0xc1121f), C(0xf25c24), C(0x4c8a3c), C(0xfcbf49), C(0x3f7a3a)];
      const color = (p, n, out) => {
        const ang = Math.atan2(p.z, p.x);
        const snowLine = H * 0.6 + Math.sin(ang * 9) * H * 0.055 + Math.sin(ang * 4 + 1) * H * 0.035;
        if (p.y > snowLine) return out.copy(SNOW);
        if (p.y < H * 0.13 + Math.sin(ang * 7) * H * 0.03) {
          // autumn forest skirt: patchwork of red / orange / green
          const h = Math.abs(Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453) % 1;
          return out.copy(FOREST[Math.floor(h * FOREST.length)]);
        }
        return out.copy(BODY_LO).lerp(BODY_HI, smoothstep(0.1, 0.6, p.y / H) * 0.7 + Math.max(0, n.x) * 0.3);
      };
      this.builder.add('main', geo, new THREE.Matrix4(), color, { faceColor: true });

      // Climbers' head-lamp trail zig-zagging to the summit + mountain huts.
      const trail = [];
      const a0 = 0.55; // faces the island centre
      for (let i = 0; i <= 30; i++) {
        const k = 0.06 + (i / 30) * 0.88;
        const a = a0 + Math.sin(k * 26) * 0.16 * (1 - k * 0.6);
        const r = rAt(k) + 0.05;
        trail.push({ x: Math.cos(a) * r, y: k * H + 0.04, z: Math.sin(a) * r, size: 0.17, color: 0xffd27a, threshold: k * 0.9 });
      }
      for (const k of [0.35, 0.62]) {
        const r = rAt(k) + 0.08;
        trail.push({ x: Math.cos(a0) * r, y: k * H + 0.08, z: Math.sin(a0) * r, size: 0.42, color: 0xffb35a, threshold: k * 0.9 });
      }
      trail.push({ x: 0, y: H + 0.08, z: 0, size: 0.55, color: 0xffe8b0, threshold: 0.95 }); // summit shrine
      this.finalize();
      this.addGlowPoints(trail, { twinkle: 1.0, name: 'FujiTrail' });
      this.height = H;
    }
  }

  /* ======================================================= KaminarimonGate */
  class KaminarimonGate extends Landmark {
    /** Local +Z = outward (front of the gate); the lantern hangs in the central bay. */
    constructor() {
      super('Kaminarimon', { lightDelay: 0.012 });
      const b = this.builder;
      this.glowLayer('lantern', 0xff5a2a, 0.85);
      const W = 2.3, D = 1.0, H = 1.55;
      b.put('main', TI.Geo.box(), { y: 0.06, sx: W + 0.35, sy: 0.12, sz: D + 0.4 }, P.stone);
      for (const z of [-D / 2, D / 2]) {
        for (const x of [-W / 2, -W / 6, W / 6, W / 2]) {
          b.put('main', TI.Geo.cyl(10), { x, y: 0.12 + H / 2, z, sx: 0.075, sy: H, sz: 0.075 }, P.vermilion);
        }
      }
      // side bays (home of the wind & thunder gods) with dark grilles
      for (const s of [-1, 1]) {
        const cx = (s * (W / 2 + W / 6)) / 2;
        b.put('main', TI.Geo.box(), { x: cx, y: 0.12 + H * 0.45, sx: W / 3 - 0.08, sy: H * 0.9, sz: D - 0.06 }, P.vermilionDark);
        b.put('main', TI.Geo.box(), { x: cx, y: 0.12 + H * 0.5, z: D / 2 - 0.02, sx: W / 3 - 0.2, sy: H * 0.62, sz: 0.04 }, 0x3a2a2a);
        for (let k = -2; k <= 2; k++) {
          b.put('main', TI.Geo.box(), { x: cx + k * 0.1, y: 0.12 + H * 0.5, z: D / 2 + 0.01, sx: 0.025, sy: H * 0.62, sz: 0.03 }, P.vermilion);
        }
      }
      b.put('main', TI.Geo.box(), { y: 0.12 + H, sx: W + 0.25, sy: 0.13, sz: D + 0.12 }, P.vermilion);
      b.put('main', TI.Geo.box(), { y: 0.12 + H + 0.12, sx: W + 0.4, sy: 0.1, sz: D + 0.3 }, P.woodDark);
      const ry = 0.12 + H + 0.17;
      b.put('main', TI.Geo.box(), { y: ry + 0.04, sx: W + 1.0, sy: 0.08, sz: D + 0.9 }, P.roofLight);
      b.add('main', hipRoof((W + 0.95) / 2, (D + 0.85) / 2, W * 0.3, 0.62), new THREE.Matrix4().makeTranslation(0, ry + 0.08, 0), P.roof);
      b.put('main', TI.Geo.box(), { y: ry + 0.71, sx: W * 0.62, sy: 0.08, sz: 0.1 }, P.ink); // ridge
      for (const [cx, cz] of CORNERS) {
        b.put('main', TI.Geo.cone(4), {
          x: (cx * (W + 0.95)) / 2, y: ry + 0.16, z: (cz * (D + 0.85)) / 2,
          sx: 0.07, sy: 0.24, sz: 0.07, rx: cz * 0.6, rz: -cx * 0.6,
        }, P.roofLight, { flat: true });
      }

      // The giant chōchin lantern (lathe barrel) with dark rims and ribs.
      const prof = [];
      for (let i = 0; i <= 10; i++) {
        const k = i / 10;
        prof.push(new THREE.Vector2(0.19 + 0.19 * Math.pow(Math.sin(Math.PI * k), 0.7), 0.3 + k * 0.92));
      }
      b.add('lantern', new THREE.LatheGeometry(prof, 20), new THREE.Matrix4(), 0xd7261e);
      for (const k of [0.25, 0.5, 0.75]) {
        const r = 0.19 + 0.19 * Math.pow(Math.sin(Math.PI * k), 0.7) + 0.006;
        b.put('lantern', TI.Geo.cyl(20), { y: 0.3 + k * 0.92, sx: r, sy: 0.02, sz: r }, 0xb51d16);
      }
      b.put('main', TI.Geo.cyl(16), { y: 0.3, sx: 0.23, sy: 0.07, sz: 0.23 }, P.ink);
      b.put('main', TI.Geo.cyl(16), { y: 1.22, sx: 0.23, sy: 0.07, sz: 0.23 }, P.ink);
      b.put('main', TI.Geo.cyl(16), { y: 0.25, sx: 0.12, sy: 0.06, sz: 0.12 }, P.gold);
      b.rod('main', V(0, 1.24, 0), V(0, 0.12 + H, 0), 0.025, P.ink);
      this.finalize();
      this.addGlowPoints([{ x: 0, y: 0.76, z: 0, size: 2.0, color: 0xff6a30 }], { name: 'GateLanternGlow' });
      this.addPointLight(0xff6a33, 1.3, 5.5, 0, 0.8, 0.6);
      this.addHalo(0xff5a2a, 3.2, 3.2, 0.3, 0, 0.8, 0);
    }
  }

  /* ========================================================= StoneLanterns */
  class StoneLanterns extends Landmark {
    /** positions: [{x, z}] in island-local coordinates (group sits at the island origin). */
    constructor(positions) {
      super('StoneLanterns', { lightDelay: 0.004 });
      const b = this.builder;
      this.glowLayer('glow', 0xffc46e, 1.0);
      const pts = [];
      positions.forEach((p, i) => {
        const ry = i * 0.7;
        const stone = i % 2 ? P.stone : 0xb5ad9f;
        b.put('main', TI.Geo.cyl(8), { x: p.x, y: 0.05, z: p.z, sx: 0.17, sy: 0.1, sz: 0.17 }, P.stoneDark);
        b.put('main', TI.Geo.cyl(8), { x: p.x, y: 0.32, z: p.z, sx: 0.06, sy: 0.46, sz: 0.06 }, stone);
        b.put('main', TI.Geo.box(), { x: p.x, y: 0.58, z: p.z, sx: 0.3, sy: 0.06, sz: 0.3, ry }, stone);
        b.put('glow', TI.Geo.box(), { x: p.x, y: 0.71, z: p.z, sx: 0.19, sy: 0.18, sz: 0.19, ry }, P.paper);
        b.put('main', TI.Geo.cone(4), { x: p.x, y: 0.88, z: p.z, sx: 0.3, sy: 0.16, sz: 0.3, ry: ry + Math.PI / 4 }, stone, { flat: true });
        b.put('main', TI.Geo.sphere(8, 6), { x: p.x, y: 0.98, z: p.z, s: 0.045 }, stone);
        pts.push({ x: p.x, y: 0.72, z: p.z, size: 0.85, color: 0xffc06a, threshold: (i / positions.length) * 0.5 });
      });
      this.finalize();
      this.addGlowPoints(pts, { twinkle: 0.9, name: 'LanternGlow' });
    }
  }

  TI.Landmark = Landmark;
  TI.ToriiGate = ToriiGate;
  TI.Pagoda = Pagoda;
  TI.MountFuji = MountFuji;
  TI.KaminarimonGate = KaminarimonGate;
  TI.StoneLanterns = StoneLanterns;
})(window);
