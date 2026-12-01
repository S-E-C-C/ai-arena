/* =============================================================================
 * TokyoTower.js — procedural Tokyo Tower (東京タワー).
 *
 * Built from ~300 box beams following the tower's curved (concave) profile,
 * painted in the real "international orange" / white bands, with the arched
 * base, two octagonal observation decks and the striped antenna mast.
 * All beams are merged by MeshBuilder → the whole frame is ONE draw call
 * (+1 for its ink outline, +1 for the deck windows).
 *
 * Night lighting (driven by DayNightCycle light level):
 *   • "Landmark Light": the steel frame's emissive glows warm orange
 *   • ~120 bulbs along the legs ignite sequentially from the base upward
 *   • deck windows glow, red aviation lights blink, a soft halo sprite
 *     fakes bloom and one PointLight washes the island in warm light
 * ========================================================================== */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const TI = global.TI;
  const P = TI.Palette;
  const { TAU, smoothstep } = TI.MathX;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // Height levels of the lattice rings; segment i spans LEVELS[i] → LEVELS[i+1].
  const LEVELS = [0, 0.7, 1.45, 2.2, 2.6, 3.2, 3.8, 4.1, 4.5, 4.95, 5.35, 5.7, 6.0, 6.4, 6.8, 7.1, 7.45, 7.7, 8.05];
  const WHITE_SEGMENTS = new Set([3, 6, 8, 11, 14, 16]);
  const DECK_SEGMENTS = new Set([8, 16]); // enclosed by observation decks → no bracing
  const LATTICE_TOP = 8.05;
  const TOTAL_HEIGHT = 10.45;
  const CORNERS = [[1, 1], [1, -1], [-1, -1], [-1, 1]];

  class TokyoTower {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'TokyoTower';
      this.height = TOTAL_HEIGHT;
      this.level = 0;
      this.material = TI.Mat.toonVC({ emissive: new THREE.Color(0x000000) });
      this.windowMaterial = TI.Mat.toonVC({ emissive: new THREE.Color(0x000000) });
      this.outline = TI.Mat.outline(0x3a1712, 0.018);
      this._build();
      this._buildLights();
    }

    /** Concave taper of the real tower: wide splayed base, slender top. */
    static halfWidth(y) {
      return 0.13 + 1.25 * Math.pow(Math.max(0, 1 - y / LATTICE_TOP), 1.75);
    }

    _build() {
      const b = new TI.MeshBuilder();
      const hw = TokyoTower.halfWidth;
      const ORANGE = P.towerOrange;
      const WHITE = P.towerWhite;
      const GLASS = 0x5d7ea6;
      const colorFor = (i) => (WHITE_SEGMENTS.has(i) ? WHITE : ORANGE);
      const thick = (y) => 0.17 - 0.11 * (y / LATTICE_TOP);

      // --- lattice: legs, rings and X-bracing per segment
      for (let i = 0; i < LEVELS.length - 1; i++) {
        const y0 = LEVELS[i], y1 = LEVELS[i + 1];
        const h0 = hw(y0), h1 = hw(y1);
        const col = colorFor(i);
        const t = thick((y0 + y1) / 2);
        for (const [cx, cz] of CORNERS) b.beam('tower', V(cx * h0, y0, cz * h0), V(cx * h1, y1, cz * h1), t, col);
        for (let k = 0; k < 4; k++) {
          const [ax, az] = CORNERS[k];
          const [bx, bz] = CORNERS[(k + 1) % 4];
          b.beam('tower', V(ax * h1, y1, az * h1), V(bx * h1, y1, bz * h1), t * 0.62, col);
          if (!DECK_SEGMENTS.has(i) && i >= 2) {
            b.beam('tower', V(ax * h0, y0, az * h0), V(bx * h1, y1, bz * h1), t * 0.42, col);
            b.beam('tower', V(bx * h0, y0, bz * h0), V(ax * h1, y1, az * h1), t * 0.42, col);
          }
        }
      }

      // --- the four great arches between the legs at the base
      const yE = 0.18, yTop = 1.3, steps = 10;
      for (let k = 0; k < 4; k++) {
        const [ax, az] = CORNERS[k];
        const [bx, bz] = CORNERS[(k + 1) % 4];
        const at = (u) => {
          const y = yE + (yTop - yE) * Math.sin(Math.PI * u);
          const w = (1 - Math.cos(Math.PI * u)) / 2;
          const h = hw(y);
          return V((ax + (bx - ax) * w) * h, y, (az + (bz - az) * w) * h);
        };
        let prev = at(0);
        for (let s = 1; s <= steps; s++) {
          const p = at(s / steps);
          b.beam('tower', prev, p, 0.11, ORANGE);
          prev = p;
        }
        // spandrel struts from the arch up to the ring at LEVELS[2]
        for (const u of [0.2, 0.5, 0.8]) {
          const p = at(u);
          const w = (1 - Math.cos(Math.PI * u)) / 2;
          const h = hw(LEVELS[2]);
          b.beam('tower', p, V((ax + (bx - ax) * w) * h, LEVELS[2], (az + (bz - az) * w) * h), 0.06, ORANGE);
        }
      }

      // --- "FootTown" building tucked under the legs
      b.put('tower', TI.Geo.box(), { y: 0.26, sx: 1.9, sy: 0.52, sz: 1.9 }, 0xece4d6);
      b.put('tower', TI.Geo.box(), { y: 0.55, sx: 1.98, sy: 0.07, sz: 1.98 }, 0x9aa3b5);
      b.put('windows', TI.Geo.box(), { y: 0.3, sx: 1.93, sy: 0.16, sz: 1.93 }, GLASS);

      // --- octagonal observation decks (main deck 150 m, top deck 250 m)
      const oct = TI.Geo.cyl(8);
      const ring = (layer, y, r, h, color) => b.put(layer, oct, { y, sx: r, sy: h, sz: r, ry: Math.PI / 8 }, color);
      ring('tower', 4.53, 0.76, 0.07, WHITE);
      ring('windows', 4.65, 0.72, 0.17, GLASS);
      ring('tower', 4.77, 0.78, 0.05, ORANGE);
      ring('windows', 4.86, 0.7, 0.14, GLASS);
      ring('tower', 4.96, 0.74, 0.06, WHITE);
      ring('tower', 5.0, 0.5, 0.06, ORANGE);
      ring('tower', 7.47, 0.37, 0.05, WHITE);
      ring('windows', 7.57, 0.34, 0.15, GLASS);
      ring('tower', 7.68, 0.36, 0.05, ORANGE);

      // --- antenna mast with alternating stripes
      ring('tower', 8.08, 0.22, 0.06, WHITE);
      const mast = [[8.1, 8.6, 0.15, 0.12, 2], [8.6, 9.6, 0.085, 0.06, 4], [9.6, 10.35, 0.042, 0.022, 3]];
      let stripe = 0;
      for (const [ya, yb, rb, rt, n] of mast) {
        const h = (yb - ya) / n;
        for (let i = 0; i < n; i++) {
          const r0 = rb + ((rt - rb) * i) / n, r1 = rb + ((rt - rb) * (i + 1)) / n;
          b.put('tower', TI.Geo.taper(+(r1 / r0).toFixed(2), 8), { y: ya + h * (i + 0.5), sx: r0, sy: h, sz: r0 }, stripe++ % 2 ? WHITE : ORANGE);
        }
      }
      // aviation light housings
      b.put('tower', TI.Geo.sphere(8, 6), { y: 10.4, s: 0.06 }, 0xd62020);

      this.mesh = b.build('tower', this.material, { outline: this.outline, castShadow: true, receiveShadow: true, name: 'TowerFrame' });
      this.windows = b.build('windows', this.windowMaterial, { receiveShadow: true, name: 'TowerWindows' });
      this.group.add(this.mesh, this.windows);
    }

    _buildLights() {
      const hw = TokyoTower.halfWidth;
      const H = TOTAL_HEIGHT;
      const bulbs = [];
      // Bulbs trace the four leg edges; threshold = normalised height so the
      // illumination sweeps upward when the lights switch on.
      for (let y = 0.25; y < LATTICE_TOP; y += 0.3) {
        const h = hw(y) + 0.05;
        for (const [cx, cz] of CORNERS) bulbs.push({ x: cx * h, y, z: cz * h, size: 0.34, color: 0xffd58a, threshold: (y / H) * 0.85 });
      }
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU;
        bulbs.push({ x: Math.cos(a) * 0.82, y: 4.99, z: Math.sin(a) * 0.82, size: 0.3, color: 0xfff1c4, threshold: 0.42 });
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + 0.2;
        bulbs.push({ x: Math.cos(a) * 0.4, y: 7.7, z: Math.sin(a) * 0.4, size: 0.26, color: 0xfff1c4, threshold: 0.66 });
      }
      for (let y = 8.25; y < 10.3; y += 0.32) bulbs.push({ x: 0, y, z: 0, size: 0.26, color: 0xffe2a8, threshold: (y / H) * 0.85 });
      this.bulbs = new TI.GlowPoints(bulbs, { twinkle: 0.6, name: 'TowerBulbs' });

      const red = [{ x: 0, y: 10.42, z: 0, size: 0.9, color: 0xff2a14 }];
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        red.push({ x: Math.cos(a) * 0.42, y: 7.74, z: Math.sin(a) * 0.42, size: 0.5, color: 0xff3a1c });
        red.push({ x: Math.cos(a) * 0.86, y: 5.03, z: Math.sin(a) * 0.86, size: 0.5, color: 0xff3a1c });
      }
      this.aviation = new TI.GlowPoints(red, { name: 'AviationLights' });

      this.halo = TI.makeHalo(0xff9446, 10, 14, 0);
      this.halo.position.y = 4.4;
      this.halo.visible = false;
      this.baseGlow = TI.makeHalo(0xffb066, 7, 3.5, 0);
      this.baseGlow.position.y = 0.6;
      this.baseGlow.visible = false;

      // Constant light count: intensity animates, the light is never removed.
      this.light = new THREE.PointLight(0xffa255, 0, 13, 2);
      this.light.position.set(0, 2.4, 0);
      this.group.add(this.bulbs.points, this.aviation.points, this.halo, this.baseGlow, this.light);
    }

    /**
     * @param {number} level 0…1 from DayNightCycle (already smoothed)
     * @param {number} time  seconds, for blinking / shimmering
     */
    setLightLevel(level, time) {
      this.level = level;
      // "Landmark Light": warm orange self-illumination of the steel frame.
      const shimmer = 1 + 0.04 * Math.sin(time * 2.3);
      this.material.emissive.setRGB(0.95, 0.36, 0.07).multiplyScalar(level * 0.55 * shimmer);
      this.windowMaterial.emissive.setRGB(1.0, 0.78, 0.42).multiplyScalar(level * 0.95);
      this.bulbs.setLevel(level);
      // aviation obstruction lights: ~0.7 Hz on/off pulses
      this.aviation.setLevel(level * smoothstep(-0.15, 0.25, Math.sin(time * 4.4)));
      this.halo.material.opacity = level * 0.3 * shimmer;
      this.halo.visible = level > 0.002;
      this.baseGlow.material.opacity = level * 0.35;
      this.baseGlow.visible = this.halo.visible;
      this.light.intensity = level * 1.7;
    }
  }

  TokyoTower.LEVELS = LEVELS;
  TI.TokyoTower = TokyoTower;
})(window);
