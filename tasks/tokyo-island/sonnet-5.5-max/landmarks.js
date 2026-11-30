/* ==========================================================================
 * landmarks.js  –  the Landmark base class and the simple Japanese sights
 *
 *   Landmark        base class: owns glow materials / point lights / halo sprites and
 *                   switches them on and off from a single `level` (0..1) with a
 *                   per-object stagger, so the lights come on one after another.
 *   FujiMountain    concave low-poly cone, jagged snow cap, hut + zig-zag trail lamps
 *   ToriiGate       vermilion gate with a hanging paper lantern
 *   Pagoda          three-tier pagoda, glowing windows, corner lanterns
 *   StoneLanterns   a row of tōrō along the path
 *   ArchBridge      red arched bridge over the pond (with lanterns)
 *
 *  Geometry is merged with GeometryBuilder (vertex colours) => 1-2 draw calls each.
 * ========================================================================== */
(function (NS) {
  'use strict';
  const THREE = window.THREE;
  const { TAU, clamp, lerp, smoothstep, GeometryBuilder, toonMaterial, enableEmissiveFromAlbedo, createHalo, vnoise, hexToRGB, mixRGB } = NS;

  /* ====================================================================== *
   *  Landmark (base)
   * ====================================================================== */
  class Landmark {
    constructor(name) {
      this.name = name;
      this.group = new THREE.Group();
      this.group.name = name;
      this.delay = 0;            // 0..0.5  stagger inside the light-up sequence
      this._glow = []; this._lights = []; this._halos = [];
      this._meshes = [];
    }
    place(x, y, z, ry) {
      this.group.position.set(x, y, z);
      this.group.rotation.y = ry || 0;
      return this;
    }
    addMesh(geometry, material, opts) {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = !(opts && opts.cast === false);
      m.receiveShadow = !(opts && opts.receive === false);
      this.group.add(m);
      this._meshes.push(m);
      return m;
    }
    /** Toon material whose emissive channel is driven by the light-up level. */
    glowMaterial(color, emissive, max, delay, extra) {
      const m = toonMaterial(Object.assign({ color: color, emissive: emissive, emissiveIntensity: 0 }, extra || {}));
      this._glow.push({ material: m, max: max || 1, delay: delay || 0 });
      return m;
    }
    addLight(color, intensity, distance, decay, x, y, z, opts) {
      opts = opts || {};
      const l = new THREE.PointLight(color, 0, distance, decay);
      l.position.set(x, y, z);
      this.group.add(l);
      this._lights.push({ light: l, max: intensity, flicker: opts.flicker || 0, phase: Math.random() * 100, delay: opts.delay || 0 });
      return l;
    }
    addHalo(color, size, x, y, z, max, opts) {
      opts = opts || {};
      const s = createHalo(color, size);
      s.position.set(x, y, z);
      this.group.add(s);
      this._halos.push({ sprite: s, max: max, pulse: opts.pulse || 0, delay: opts.delay || 0, phase: Math.random() * 100 });
      return s;
    }
    /**
     * LIGHT CONTROL.  `level` is the global lamp level from DayNightCycle (0 = day, 1 = fully lit).
     * Every glow material / PointLight / halo has its own start offset (this.delay + element delay)
     * and ramps with a smoothstep over the remaining half of the range -> lights come on one by
     * one in dusk and go out again in reverse order before dawn.  Point lights get a gentle flicker.
     */
    setIllumination(level, time) {
      const base = this.delay;
      for (let i = 0; i < this._glow.length; i++) {
        const g = this._glow[i];
        const s = Math.min(0.5, base + g.delay);
        g.material.emissiveIntensity = g.max * smoothstep(s, s + 0.5, level);
      }
      for (let i = 0; i < this._lights.length; i++) {
        const l = this._lights[i];
        const s = Math.min(0.5, base + l.delay);
        const k = smoothstep(s, s + 0.5, level);
        const f = l.flicker ? 1 + l.flicker * (0.6 * Math.sin(time * 11 + l.phase) + 0.4 * Math.sin(time * 27.3 + l.phase * 1.7)) : 1;
        l.light.intensity = l.max * k * f;
      }
      for (let i = 0; i < this._halos.length; i++) {
        const h = this._halos[i];
        const s = Math.min(0.5, base + h.delay);
        const k = smoothstep(s, s + 0.5, level);
        h.sprite.visible = k > 0.01;
        h.sprite.material.opacity = h.max * k * (h.pulse ? 1 + h.pulse * Math.sin(time * 3 + h.phase) : 1);
      }
    }
    /** Ground height of this landmark at island-local (x,z), or -Infinity (used by falling leaves). */
    heightAt() { return -Infinity; }
    /** Per-frame animation hook. env = DayNightCycle state. */
    update() {}
    dispose() { NS.disposeObject(this.group); }
  }

  /* ====================================================================== *
   *  Mt. Fuji
   * ====================================================================== */
  class FujiMountain extends Landmark {
    constructor(opts) {
      super('Fuji');
      opts = opts || {};
      const R = (this.R = opts.radius || 3.3), H = (this.H = opts.height || 5.8);
      this.curve = 1.45;
      const body = new GeometryBuilder(5);
      const seg = 22;
      // concave "Fuji curve":  y = H * (1 - r/R)^k  (steep summit, gentle foot)
      const prof = [[0, H]];
      const N = 7;
      for (let i = 1; i <= N; i++) { const r = R * (i / N); prof.push([r, H * Math.pow(1 - r / R, this.curve)]); }
      const green = hexToRGB(0x4f9d5a), greenHi = hexToRGB(0x6cb86a), blue = hexToRGB(0x6a7cc6), blueHi = hexToRGB(0x8a9be4);
      const colorFn = (x, y) => {
        const t = clamp(y / H, 0, 1);
        if (t < 0.1) return green;
        if (t < 0.2) return mixRGB(green, blue, (t - 0.1) / 0.1);
        return mixRGB(blue, blueHi, clamp((t - 0.2) / 0.6, 0, 1));
      };
      body.lathe(prof, seg, colorFn, {}, {
        vertex: (j, i, r, y, a) => (j === 0 ? [r, y] : [r * (1 + (vnoise(i * 1.3, j * 2.1, 4) - 0.5) * 0.07), y + (vnoise(i * 0.7, j * 1.9, 9) - 0.5) * 0.12])
      });
      // snow cap: its lower edge is a zig-zag of "drips"
      const snowC = hexToRGB(0xf7faff), snowShade = hexToRGB(0xe3ebff);
      const M = 3;
      const snowLine = H * 0.6;
      const rAt = (y) => R * (1 - Math.pow(clamp(y / H, 0, 1), 1 / this.curve));
      const ring = [];
      for (let j = 0; j <= M; j++) {
        const row = [];
        for (let i = 0; i < seg; i++) {
          const a = (i / seg) * TAU;
          const drip = (i % 2 === 0 ? 0.05 : -0.075) * H + (vnoise(i * 0.9, 3.3, 21) - 0.5) * 0.5 - (vnoise(i * 1.7, 8.1, 5) > 0.72 ? 0.5 : 0);
          const yEdge = snowLine + drip;
          const y = lerp(H, yEdge, j / M);
          const r = j === 0 ? 0 : rAt(y) + 0.04;
          row.push([r * Math.cos(a), y + (j === 0 ? 0.01 : 0.025), r * Math.sin(a), j]);
        }
        ring.push(row);
      }
      const snow = new NS.Soup();
      for (let j = 0; j < M; j++) {
        for (let i = 0; i < seg; i++) {
          const i2 = (i + 1) % seg;
          const am = ((i + 0.5) / seg) * TAU;
          snow.quad(ring[j][i], ring[j + 1][i], ring[j + 1][i2], ring[j][i2], [Math.cos(am), 0.7, Math.sin(am)]);
        }
      }
      body.add(snow, (x, y) => (y < snowLine - 0.2 ? snowShade : snowC), {}, { tone: 0.015 });

      this.bodyMaterial = toonMaterial({ vertexColors: true, emissive: new THREE.Color(0.45, 0.58, 1.0), emissiveIntensity: 0 });
      enableEmissiveFromAlbedo(this.bodyMaterial);
      this.addMesh(body.build(), this.bodyMaterial);

      // ---- mountain hut + trail lamps (these light up at dusk) -------------------------
      const hutB = new GeometryBuilder(6);
      const glowB = new GeometryBuilder(7);
      const phi = Math.PI / 2 - 0.16;          // direction towards +Z (the default camera)
      const yAt = (r) => H * Math.pow(1 - r / R, this.curve);
      const hr = 2.05, hx = Math.cos(phi) * hr, hz = Math.sin(phi) * hr, hy = yAt(hr) - 0.08;
      hutB.box(0.62, 0.36, 0.46, 0xf1e4cc, { x: hx, y: hy + 0.18, z: hz, ry: -phi + Math.PI / 2 });
      hutB.cyl(0.52, 0.06, 0.26, 4, 0xb8442e, { x: hx, y: hy + 0.36, z: hz, ry: -phi + Math.PI / 2 + Math.PI / 4, sx: 1.05, sz: 0.8 });
      glowB.box(0.2, 0.14, 0.04, 0xc9b27a, { x: hx + Math.cos(phi) * 0.25, y: hy + 0.2, z: hz + Math.sin(phi) * 0.25, ry: -phi + Math.PI / 2 });
      const lamps = [];
      for (let k = 0; k < 8; k++) {
        const f = 0.11 + k * 0.095;
        const y = H * f, r = rAt(y);
        const a = phi + (k % 2 ? 1 : -1) * 0.5 * (1 - k / 9);
        const lx = Math.cos(a) * (r + 0.05), lz = Math.sin(a) * (r + 0.05);
        glowB.sphere(0.065, 0xd8c088, { x: lx, y: y + 0.06, z: lz });
        lamps.push([lx, y + 0.1, lz]);
      }
      this.addMesh(hutB.build(), toonMaterial({ vertexColors: true }));
      // glow geometry keeps its dim "day" colour in the vertex colours; the emissive term does the night glow
      const glowMat = this.glowMaterial(0xffffff, 0xffc65a, 1.6, 0.1, { vertexColors: true });
      this.addMesh(glowB.build(), glowMat, { cast: false });
      this.addHalo(0xffc860, 0.9, hx + Math.cos(phi) * 0.3, hy + 0.25, hz + Math.sin(phi) * 0.3, 0.8, { delay: 0.1 });
      lamps.forEach((p, k) => this.addHalo(0xffd070, 0.5, p[0], p[1], p[2], 0.9, { delay: 0.12 + k * 0.035, pulse: 0.1 }));
    }
    heightAt(x, z) {
      const dx = x - this.group.position.x, dz = z - this.group.position.z;
      const r = Math.sqrt(dx * dx + dz * dz);
      if (r >= this.R - 0.05) return -Infinity;
      return this.H * Math.pow(1 - r / this.R, this.curve);
    }
    update(dt, time, env) {
      // moonlit snow: a faint cool glow that follows the albedo (snow glows, forest does not)
      this.bodyMaterial.emissiveIntensity = 0.3 * (env ? env.night : 0);
    }
  }

  /* ====================================================================== *
   *  Torii gate
   * ====================================================================== */
  class ToriiGate extends Landmark {
    constructor() {
      super('Torii');
      const red = 0xdc3a22, redDark = 0xc22f1c, black = 0x23232e, gold = 0xe8c050;
      const b = new GeometryBuilder(12);
      for (const sx of [-1, 1]) {
        b.cyl(0.21, 0.165, 3.3, 10, red, { x: sx * 1.45, y: 0.22 }, { smooth: true });
        b.cyl(0.27, 0.27, 0.3, 10, black, { x: sx * 1.45, y: 0 }, { smooth: true });
      }
      b.box(3.6, 0.2, 0.22, redDark, { y: 2.55 });                 // nuki (tie beam)
      b.box(0.24, 0.62, 0.2, red, { y: 2.9 });                      // gakuzuka (strut)
      b.box(0.28, 0.42, 0.05, gold, { y: 2.92, z: 0.12 });          // name plaque
      b.box(3.7, 0.24, 0.36, red, { y: 3.46 });                     // kasagi (top lintel)
      b.box(3.9, 0.1, 0.5, black, { y: 3.66 });                     // shimaki (black cap)
      for (const sx of [-1, 1]) {                                  // up-swept tips
        b.box(1.0, 0.24, 0.36, red, { x: sx * 2.2, y: 3.56, rz: sx * 0.2 });
        b.box(1.05, 0.1, 0.5, black, { x: sx * 2.22, y: 3.77, rz: sx * 0.2 });
      }
      // lantern caps + string (not glowing)
      b.box(0.34, 0.05, 0.34, black, { y: 2.3 });
      b.box(0.3, 0.05, 0.3, black, { y: 1.66 });
      b.box(0.025, 0.28, 0.025, black, { y: 2.45 });
      this.addMesh(b.build(), toonMaterial({ vertexColors: true }));

      // hanging paper lantern (chōchin): dim red paper by day, glowing orange at night
      const g = new GeometryBuilder(13);
      g.sphere(0.3, 0xd8613a, { x: 0, y: 1.98, z: 0, sx: 0.78, sy: 1.0, sz: 0.78 }, { ws: 10, hs: 8 });
      const gm = this.glowMaterial(0xffffff, 0xff8a3a, 1.2, 0.05, { vertexColors: true });
      this.addMesh(g.build(), gm, { cast: false });

      this.addLight(0xff9a50, 1.5, 7.5, 1.6, 0, 2.0, 0.9, { flicker: 0.08, delay: 0.05 });
      this.addHalo(0xff8a40, 2.2, 0, 1.98, 0.25, 0.9, { delay: 0.05, pulse: 0.06 });
    }
  }

  /* ====================================================================== *
   *  Five... er, three-storey pagoda
   * ====================================================================== */
  class Pagoda extends Landmark {
    constructor() {
      super('Pagoda');
      this.S = 0.84; // overall scale
      const wall = 0xf3e7d1, post = 0xcf3a2a, roofC = 0x3f506b, trim = 0x7a3b2e, gold = 0xe6bf55, stone = 0x9d99a8;
      const b = new GeometryBuilder(21);
      const g = new GeometryBuilder(22);
      b.box(3.9, 0.2, 3.9, stone, { y: 0.1 }, { tone: 0.03 });
      b.box(3.5, 0.2, 3.5, 0xb2aebd, { y: 0.3 }, { tone: 0.03 });
      let y = 0.4;
      const tiers = [
        { w: 2.1, h: 1.0, rb: 2.8, rt: 1.38, rh: 0.64 },
        { w: 1.75, h: 0.92, rb: 2.34, rt: 1.06, rh: 0.6 },
        { w: 1.4, h: 0.85, rb: 1.92, rt: 0.1, rh: 0.66 }
      ];
      this.roofY = [];        // top of the walls of every tier (= eave height), used by heightAt
      const lanternPos = [];
      const win = 0xc9ab72, lampDay = 0xd8a050; // dim "day" colours, the emissive term lights them at night
      tiers.forEach((T) => {
        b.box(T.w, T.h, T.w, wall, { y: y + T.h / 2 }, { tone: 0.02 });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.15, T.h + 0.02, 0.15, post, { x: sx * T.w / 2, y: y + T.h / 2, z: sz * T.w / 2 });
        b.box(T.w + 0.14, 0.1, T.w + 0.14, post, { y: y + T.h - 0.05 });
        // glowing paper windows (two per face)
        for (const o of [-0.36, 0.36]) {
          const wy = y + T.h * 0.5;
          g.box(0.3, 0.46, 0.05, win, { x: o * (T.w / 2.1), y: wy, z: T.w / 2 + 0.03 });
          g.box(0.3, 0.46, 0.05, win, { x: o * (T.w / 2.1), y: wy, z: -T.w / 2 - 0.03 });
          g.box(0.05, 0.46, 0.3, win, { x: T.w / 2 + 0.03, y: wy, z: o * (T.w / 2.1) });
          g.box(0.05, 0.46, 0.3, win, { x: -T.w / 2 - 0.03, y: wy, z: o * (T.w / 2.1) });
        }
        y += T.h;
        this.roofY.push(y);
        const half = T.rb * Math.SQRT1_2;
        b.box(half * 2 + 0.08, 0.1, half * 2 + 0.08, trim, { y: y + 0.05 });
        b.cyl(T.rb, T.rt, T.rh, 4, roofC, { y: y + 0.1, ry: Math.PI / 4 }, { tone: 0.035 });
        // corner lanterns hanging from the eaves
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const p = [sx * (half - 0.05), y - 0.06, sz * (half - 0.05)];
          g.sphere(0.1, lampDay, { x: p[0], y: p[1], z: p[2], sy: 1.25 }, { ws: 8, hs: 6 });
          lanternPos.push(p);
        }
        y += 0.1 + T.rh;
      });
      // spire (sōrin)
      b.cyl(0.06, 0.045, 1.3, 8, gold, { y: y - 0.05 });
      for (let k = 0; k < 6; k++) b.cyl(0.17 - k * 0.012, 0.17 - k * 0.012, 0.045, 10, gold, { y: y + 0.1 + k * 0.17 });
      b.sphere(0.1, gold, { y: y + 1.32 });
      this.topY = y + 1.4;

      this.addMesh(b.build(), toonMaterial({ vertexColors: true }));
      const gm = this.glowMaterial(0xffffff, 0xffb347, 1.5, 0.25, { vertexColors: true });
      this.addMesh(g.build(), gm, { cast: false });

      this.addLight(0xffa850, 1.5, 9, 1.5, 0, 2.2, 1.6, { flicker: 0.06, delay: 0.25 });
      this.addHalo(0xffb050, 3.4, 0, 1.0, 1.2, 0.5, { delay: 0.25 });
      lanternPos.forEach((p, k) => this.addHalo(0xffb050, 0.55, p[0], p[1], p[2], 0.85, { delay: 0.25 + (k % 5) * 0.03, pulse: 0.08 }));
      this.group.scale.setScalar(this.S);
    }
    heightAt(x, z) {
      // Stepped footprint (square, in unscaled units): leaves come to rest on the eaves / base
      // instead of disappearing inside the building.  The highest surface under (x,z) wins.
      const S = this.S, R = this.roofY;
      const dx = Math.abs(x - this.group.position.x) / S, dz = Math.abs(z - this.group.position.z) / S;
      const d = Math.max(dx, dz);
      if (d > 1.98) return -Infinity;
      if (d > 1.65) return (R[0] + 0.15) * S;
      if (d > 1.36) return (R[1] + 0.1) * S;
      if (d > 0.7) return (R[2] + 0.1) * S;
      return (R[2] + 0.5) * S;
    }
  }

  /* ====================================================================== *
   *  Stone lanterns (tōrō)
   * ====================================================================== */
  class StoneLanterns extends Landmark {
    /** @param spots [[x,z,scale], ...] in island-local coordinates */
    constructor(spots) {
      super('Lanterns');
      const st = 0xaaa7b5, st2 = 0x8f8c9b, roofC = 0x6c6a78;
      const b = new GeometryBuilder(31), g = new GeometryBuilder(32);
      spots.forEach((p, idx) => {
        const x = p[0], z = p[1], s = p[2] || 1;
        b.cyl(0.34 * s, 0.3 * s, 0.12 * s, 8, st2, { x, y: 0, z });
        b.cyl(0.13 * s, 0.11 * s, 0.6 * s, 8, st, { x, y: 0.12 * s, z }, { smooth: true });
        b.cyl(0.27 * s, 0.24 * s, 0.1 * s, 8, st2, { x, y: 0.72 * s, z });
        b.box(0.38 * s, 0.3 * s, 0.38 * s, st, { x, y: 0.97 * s, z });
        const wcol = 0xc4a870; // dim by day, emissive at night
        g.box(0.2 * s, 0.17 * s, 0.03 * s, wcol, { x, y: 0.97 * s, z: z + 0.2 * s });
        g.box(0.2 * s, 0.17 * s, 0.03 * s, wcol, { x, y: 0.97 * s, z: z - 0.2 * s });
        g.box(0.03 * s, 0.17 * s, 0.2 * s, wcol, { x: x + 0.2 * s, y: 0.97 * s, z });
        g.box(0.03 * s, 0.17 * s, 0.2 * s, wcol, { x: x - 0.2 * s, y: 0.97 * s, z });
        b.cyl(0.46 * s, 0.06 * s, 0.26 * s, 4, roofC, { x, y: 1.12 * s, z, ry: Math.PI / 4 });
        b.sphere(0.07 * s, st, { x, y: 1.42 * s, z });
        this.addHalo(0xffc060, 1.3 * s, x, 1.0 * s, z, 0.8, { delay: 0.4 + (idx % 4) * 0.04, pulse: 0.08 });
        if (idx % 3 === 0) this.addLight(0xffa850, 0.7, 5, 1.6, x, 1.1 * s, z, { flicker: 0.1, delay: 0.4 });
      });
      this.addMesh(b.build(), toonMaterial({ vertexColors: true }));
      const gm = this.glowMaterial(0xffffff, 0xffb84a, 1.5, 0.4, { vertexColors: true });
      this.addMesh(g.build(), gm, { cast: false });
    }
  }

  /* ====================================================================== *
   *  Arched bridge (taikobashi)
   * ====================================================================== */
  class ArchBridge extends Landmark {
    constructor(opts) {
      super('Bridge');
      opts = opts || {};
      const L = (this.half = opts.half || 2.7), arch = opts.arch || 0.95, w = 1.05;
      const red = 0xd23a2c, dark = 0xa92b1e, gold = 0xe6bf55;
      const b = new GeometryBuilder(41), g = new GeometryBuilder(42);
      const yAt = (x) => 0.18 + arch * (1 - (x / L) * (x / L));
      const N = 10;
      for (let i = 0; i < N; i++) {
        const x0 = -L + (2 * L * i) / N, x1 = -L + (2 * L * (i + 1)) / N;
        const p0 = [x0, yAt(x0), 0], p1 = [x1, yAt(x1), 0];
        b.beam(p0, p1, w, 0.12, i % 2 ? red : dark); // w across the bridge (Z), 0.12 = plank thickness
        // supports
        b.box(0.08, Math.max(0.1, yAt((x0 + x1) / 2)), 0.08, dark, { x: (x0 + x1) / 2, y: Math.max(0.1, yAt((x0 + x1) / 2)) / 2 - 0.04, z: w / 2 - 0.05 });
        b.box(0.08, Math.max(0.1, yAt((x0 + x1) / 2)), 0.08, dark, { x: (x0 + x1) / 2, y: Math.max(0.1, yAt((x0 + x1) / 2)) / 2 - 0.04, z: -w / 2 + 0.05 });
      }
      const posts = [-L, -L / 2, 0, L / 2, L];
      for (const sz of [-1, 1]) {
        const zz = sz * (w / 2 - 0.04);
        let prev = null;
        posts.forEach((px, idx) => {
          const y0 = yAt(px);
          b.box(0.1, 0.62, 0.1, red, { x: px, y: y0 + 0.31, z: zz });
          if (idx === 0 || idx === posts.length - 1) {
            b.sphere(0.09, gold, { x: px, y: y0 + 0.7, z: zz });
            g.sphere(0.11, 0xd8a050, { x: px, y: y0 + 0.92, z: zz, sy: 1.2 }, { ws: 8, hs: 6 });
            this.addHalo(0xffb050, 0.9, px, y0 + 0.92, zz, 0.85, { delay: 0.45, pulse: 0.08 });
          }
          if (prev) b.beam([prev[0], prev[1] + 0.58, zz], [px, y0 + 0.58, zz], 0.07, 0.07, dark);
          prev = [px, y0];
        });
      }
      this.addMesh(b.build(), toonMaterial({ vertexColors: true }));
      const gm = this.glowMaterial(0xffffff, 0xffa840, 1.5, 0.45, { vertexColors: true });
      this.addMesh(g.build(), gm, { cast: false });
    }
  }

  Object.assign(NS, { Landmark, FujiMountain, ToriiGate, Pagoda, StoneLanterns, ArchBridge });
})(window.TokyoIsland);
