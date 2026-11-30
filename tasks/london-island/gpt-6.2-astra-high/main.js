"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const TAU = Math.PI * 2,
    clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n)),
    mix = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  let seed = 31097;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const range = (a, b) => mix(a, b, random());
  const palette = new Map();
  function rgb(c) {
    if (Array.isArray(c)) return c;
    if (!palette.has(c))
      palette.set(
        c,
        [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255),
      );
    return palette.get(c);
  }
  const tint = (c, k) => rgb(c).map((v) => clamp(v * k)),
    blend = (a, b, t) => rgb(a).map((v, i) => mix(v, rgb(b)[i], t));
  const seasons = [
    ["Spring", "Soft mist"],
    ["Summer", "Clear skies"],
    ["Autumn", "Drifting leaves"],
    ["Winter", "Snowfall"],
  ];
  const illustrations = [
    `<g stroke="#596e4d" stroke-linejoin="round"><path d="M16 53Q29 36 36 11m-9 24-13-8m15 3 13-8m-9 1-7-10" fill="none" stroke-width="1.5"/><path d="M25 41Q10 41 10 30q11 1 15 11m4-9q-14-1-14-13 11 1 14 13m4-9q8-1 14-14-13 0-14 14m-7 15q14 3 21-10-13-2-21 10" fill="#99a984"/><path d="m12 32 10 7m-5-17 10 8m8-10 10-9m-16 25 15-6" stroke-width=".8"/><g fill="#ead5c6" stroke="#9b7d70"><path d="M30 13c-8 1-8-6-3-6-3-7 5-9 7-3 5-6 10-1 6 4 7-1 7 7 0 8 1 6-6 7-8 0z"/><circle cx="34" cy="11" r="2.5" fill="#bb965c"/></g></g>`,
    `<g stroke="#ab7a39" fill="none" stroke-width="1.2">${Array.from({ length: 16 }, (_, i) => `<path transform="rotate(${i * 22.5} 28 28)" d="M28 3v${i % 2 ? 6 : 8}m-1 2 1 2 1-2"/>`).join("")}<circle cx="28" cy="28" r="12" fill="#e7c37e"/><circle cx="28" cy="28" r="9.4" stroke-dasharray="1 2"/><path d="M21 31q4 7 10 4"/></g>`,
    `<g stroke="#956549" stroke-linejoin="round"><path d="m13 49 8-12L8 35l3-4-7-8 10 2-2-12 9 6 2-13 5 6 9-9-1 16 9-6-2 10 9-1-8 10 2 3-18 4-5-1z" fill="#c98e63"/><path d="m13 49 21-39m-11 27-9-8m13 2 14-6m-11 1-5-13m-5 22 13-3" fill="none"/></g>`,
    `<g stroke="#6c8e98" fill="none" stroke-linecap="round">${Array.from({ length: 6 }, (_, i) => `<g transform="rotate(${i * 60} 28 28)"><path d="M28 28V4m0 15-7-6m7 6 7-6m-7 0-4-4m4 4 4-4" stroke-width="1.6"/></g>`).join("")}<path d="m28 20 7 4v8l-7 4-7-4v-8z" fill="#b4c8c9"/></g>`,
  ];
  const seasonGrid = $("seasonGrid");
  seasons.forEach(([name], i) => {
    const b = document.createElement("button");
    b.className = "season-card";
    b.setAttribute("aria-pressed", String(i === 0));
    b.title = `Select ${name} (${i + 1})`;
    b.innerHTML = `<svg class="season-art" viewBox="0 0 56 56" aria-hidden="true">${illustrations[i]}</svg><span><span class="card-kicker">Season 0${i + 1}</span><strong>${name}</strong></span><span class="selected-dot" aria-hidden="true">✓</span>`;
    b.addEventListener("click", () => weather.choose(i));
    seasonGrid.append(b);
  });

  // Geometry is baked into a few static triangle buffers. Local transforms are applied
  // here, once, including for repeated trees, window frames and bridge cables.
  class Geometry {
    constructor() {
      this.p = [];
      this.n = [];
      this.c = [];
      this.fx = [];
      this.frame = [0, 0, 0, 0, 1, 0];
      this.kind = 0;
    }
    local(x, y, z, angle, scale, fn) {
      const last = this.frame,
        [px, py, pz] = this.point([x, y, z]);
      this.frame = [px, py, pz, last[3] + angle, last[4] * scale, 0];
      fn();
      this.frame = last;
    }
    point([x, y, z]) {
      const [px, py, pz, a, s] = this.frame,
        cs = Math.cos(a),
        sn = Math.sin(a);
      return [px + s * (cs * x + sn * z), py + s * y, pz + s * (-sn * x + cs * z)];
    }
    face(pts, color, kind = this.kind) {
      const v = pts.map((p) => this.point(p)),
        a = v[0],
        b = v[1],
        c = v[2],
        ab = b.map((q, i) => q - a[i]),
        ac = c.map((q, i) => q - a[i]);
      let n = [
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0],
      ];
      const l = Math.hypot(...n) || 1;
      n = n.map((k) => k / l);
      const col = rgb(color);
      for (let j = 2; j < v.length; j++)
        for (const p of [a, v[j - 1], v[j]]) {
          this.p.push(...p);
          this.n.push(...n);
          this.c.push(...col);
          this.fx.push(kind);
        }
    }
    box(x, y, z, w, h, d, c, k = this.kind) {
      const a = x - w / 2,
        b = x + w / 2,
        e = y + h,
        f = z - d / 2,
        g = z + d / 2;
      this.face(
        [
          [a, y, g],
          [b, y, g],
          [b, e, g],
          [a, e, g],
        ],
        c,
        k,
      );
      this.face(
        [
          [b, y, f],
          [a, y, f],
          [a, e, f],
          [b, e, f],
        ],
        c,
        k,
      );
      this.face(
        [
          [b, y, g],
          [b, y, f],
          [b, e, f],
          [b, e, g],
        ],
        c,
        k,
      );
      this.face(
        [
          [a, y, f],
          [a, y, g],
          [a, e, g],
          [a, e, f],
        ],
        c,
        k,
      );
      this.face(
        [
          [a, e, g],
          [b, e, g],
          [b, e, f],
          [a, e, f],
        ],
        c,
        k,
      );
      this.face(
        [
          [a, y, f],
          [b, y, f],
          [b, y, g],
          [a, y, g],
        ],
        c,
        k,
      );
    }
    ring(x, y, z, r, n, offset, rz = r) {
      return Array.from({ length: n }, (_, i) => [
        x + Math.cos(offset + (i * TAU) / n) * r,
        y,
        z + Math.sin(offset + (i * TAU) / n) * rz,
      ]);
    }
    cone(x, y, z, r1, r2, h, n, c, offset = 0, kind = this.kind) {
      const a = this.ring(x, y, z, r1, n, offset),
        b = this.ring(x, y + h, z, r2, n, offset);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.face([a[j], a[i], b[i], b[j]], c, kind);
      }
      if (r2) this.face(b.reverse(), c, kind);
    }
    beam(a, b, r, c, n = 5, kind = this.kind) {
      const v = b.map((s, i) => s - a[i]),
        l = Math.hypot(...v);
      if (l < 0.00001) return;
      const [x, y, z] = v.map((k) => k / l);
      let u = Math.abs(y) > 0.9 ? [0, -z, y] : [-z, 0, x];
      const ul = Math.hypot(...u);
      u = u.map((k) => k / ul);
      const w = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
      const aRing = [],
        bRing = [];
      for (let i = 0; i < n; i++) {
        const t = (TAU * i) / n,
          o = u.map((k, j) => r * (k * Math.cos(t) + w[j] * Math.sin(t)));
        aRing.push(a.map((k, j) => k + o[j]));
        bRing.push(b.map((k, j) => k + o[j]));
      }
      for (let i = 0; i < n; i++) {
        let j = (i + 1) % n;
        this.face([aRing[i], aRing[j], bRing[j], bRing[i]], c, kind);
      }
      this.face(bRing, c, kind);
    }
    finish() {
      this.p = new Float32Array(this.p);
      this.n = new Float32Array(this.n);
      this.c = new Float32Array(this.c);
      this.fx = new Float32Array(this.fx);
      return this;
    }
  }
  const stone = "#d1bd91",
    cream = "#eee2bd",
    slate = "#425a60",
    dark = "#374b49",
    gold = "#bd9a56",
    river = "#83bac0";
  const ground = new Geometry(),
    wheel = new Geometry();
  function groundPatch(g, poly, y, c, kind = 0) {
    // The clipped shoreline can have concave corners. A centre fan keeps the
    // surface normals facing the sky even when the first three corners turn inward.
    const mid = poly.reduce(
      (a, p) => [a[0] + p[0] / poly.length, y, a[2] + p[2] / poly.length],
      [0, y, 0],
    );
    for (let i = 0; i < poly.length; i++) {
      let a = [...poly[i]],
        b = [...poly[(i + 1) % poly.length]];
      a[1] = b[1] = y;
      const ny = (a[2] - mid[2]) * (b[0] - mid[0]) - (a[0] - mid[0]) * (b[2] - mid[2]);
      g.face(ny < 0 ? [mid, b, a] : [mid, a, b], c, kind);
    }
  }
  function disk(g, x, y, z, rx, rz, c, k = 0) {
    g.face(g.ring(x, y, z, rx, 24, 0, rz).reverse(), c, k);
  }
  function roof(g, x, y, z, w, d, h, c) {
    const r = w * 0.32;
    g.face(
      [
        [x - w / 2, y, z + d / 2],
        [x + w / 2, y, z + d / 2],
        [x + r, y + h, z],
        [x - r, y + h, z],
      ],
      c,
    );
    g.face(
      [
        [x + w / 2, y, z - d / 2],
        [x - w / 2, y, z - d / 2],
        [x - r, y + h, z],
        [x + r, y + h, z],
      ],
      c,
    );
    g.face(
      [
        [x - w / 2, y, z - d / 2],
        [x - w / 2, y, z + d / 2],
        [x - r, y + h, z],
      ],
      c,
    );
    g.face(
      [
        [x + w / 2, y, z + d / 2],
        [x + w / 2, y, z - d / 2],
        [x + r, y + h, z],
      ],
      c,
    );
  }
  function spire(g, x, y, z, w, h, c) {
    g.cone(x, y, z, w / Math.sqrt(2), w * 0.035, h, 4, c, Math.PI / 4);
  }
  function clockFace(g) {
    const z = 0.515,
      y = 4.85,
      r = 0.393;
    const circle = (radius, depth, c, k) => {
      g.face(
        Array.from({ length: 48 }, (_, i) => [
          Math.cos((i * TAU) / 48) * radius,
          y + Math.sin((i * TAU) / 48) * radius,
          z + depth,
        ]),
        c,
        k,
      );
    };
    circle(r + 0.04, 0, gold);
    circle(r + 0.02, 0.006, "#384741");
    circle(r, 0.012, "#f9ecc5", 3);
    for (let i = 0; i < 60; i++) {
      const a = (i * TAU) / 60,
        rr = i % 5 ? r * 0.93 : r * 0.79,
        w = i % 5 ? 0.003 : 0.013;
      g.beam(
        [Math.sin(a) * rr, y + Math.cos(a) * rr, z + 0.02],
        [Math.sin(a) * r * 0.97, y + Math.cos(a) * r * 0.97, z + 0.02],
        w,
        "#3e443c",
        4,
      );
    }
    g.beam([0, y, z + 0.032], [-0.163, y + 0.13, z + 0.032], 0.022, "#303e39");
    g.beam([0, y, z + 0.034], [0.185, y + 0.218, z + 0.034], 0.013, "#303e39");
    circle(0.032, 0.044, gold);
  }
  class BigBen {
    constructor(g) {
      g.local(-0.65, 0.14, -0.82, 0, 1.055, () => {
        g.box(0, 0, 0, 1.12, 0.22, 1.12, stone);
        g.box(0, 0.18, 0, 0.86, 3.98, 0.86, "#c8ad76");
        for (let side = 0; side < 4; side++)
          g.local(0, 0, 0, (side * Math.PI) / 2, 1, () => {
            for (let i = -2; i <= 2; i++) {
              g.box(i * 0.155, 0.38, 0.436, 0.079, 3.42, 0.028, "#867955");
              g.box(i * 0.155, 0.46, 0.46, 0.033, 3.22, 0.022, "#b7a275");
            }
            for (const x of [-0.412, 0.412]) g.box(x, 0.18, 0.438, 0.092, 3.95, 0.072, "#e1cca0");
            for (const y of [0.54, 2.65, 3.73, 3.91, 4.1]) g.box(0, y, 0.448, 0.9, 0.065, 0.06, cream);
          });
        g.box(0, 4.15, 0, 0.97, 1.32, 0.97, stone);
        g.box(0, 4.19, 0, 1.05, 0.09, 1.05, gold);
        g.box(0, 5.35, 0, 1.06, 0.1, 1.06, cream);
        for (let s = 0; s < 4; s++)
          g.local(0, 0, 0, (s * Math.PI) / 2, 1, () => {
            for (let col = -2; col <= 2; col++) {
              g.box(col * 0.155, 3.98, 0.463, 0.076, 0.19, 0.015, "#756e52");
              g.box(col * 0.155, 5.28, 0.501, 0.064, 0.048, 0.018, "#aa9166");
            }
            for (const y of [1.55, 3.24]) g.box(0, y, 0.465, 0.86, 0.032, 0.02, "#bea77c");
          });
        for (let s = 0; s < 4; s++) g.local(0, 0, 0, (s * Math.PI) / 2, 1, () => clockFace(g));
        for (const x of [-0.47, 0.47])
          for (const z of [-0.47, 0.47]) {
            g.box(x, 4.22, z, 0.09, 1.22, 0.09, "#e0cd9d");
            spire(g, x, 5.46, z, 0.14, 0.3, gold);
          }
        spire(g, 0, 5.43, 0, 1.22, 0.79, slate);
        g.box(0, 5.99, 0, 0.47, 0.4, 0.47, "#63695a");
        for (const x of [-0.23, 0.23])
          for (const z of [-0.23, 0.23]) g.box(x, 6.01, z, 0.048, 0.4, 0.048, gold);
        for (let s = 0; s < 4; s++)
          g.local(0, 0, 0, (s * Math.PI) / 2, 1, () => {
            for (const x of [-0.14, 0, 0.14]) g.box(x, 6.09, 0.241, 0.062, 0.22, 0.018, "#394d4c");
          });
        g.box(0, 6.37, 0, 0.53, 0.07, 0.53, gold);
        spire(g, 0, 6.43, 0, 0.55, 0.76, slate);
        g.cone(0, 7.12, 0, 0.065, 0, 0.33, 6, gold);
      });
    }
  }
  function palace(g) {
    g.local(-2.15, 0.12, -0.97, 0, 1, () => {
      g.box(0, 0, 0, 2.5, 1.32, 0.93, "#c7ac7c");
      roof(g, 0, 1.32, 0, 2.64, 0.98, 0.43, "#72796c");
      g.box(0, 1.24, 0, 2.61, 0.12, 1, cream);
      for (let i = -5; i <= 5; i++) {
        const x = i * 0.218;
        g.box(x, 0.35, 0.474, 0.123, 0.63, 0.022, "#66766b", 3);
        g.box(x, 0.69, 0.492, 0.137, 0.049, 0.026, stone);
        g.box(x, 0.35, 0.494, 0.023, 0.65, 0.025, stone);
        g.box(x + 0.108, 0.11, 0.491, 0.038, 1.29, 0.064, cream);
        spire(g, x + 0.108, 1.4, 0.49, 0.055, 0.16, gold);
      }
      for (const x of [-1.23, 1.23])
        for (const z of [-0.42, 0.42]) {
          g.box(x, 0, z, 0.25, 1.65, 0.25, stone);
          g.box(x, 1.58, z, 0.32, 0.1, 0.32, cream);
          spire(g, x, 1.67, z, 0.34, 0.54, slate);
        }
    });
  }
  const eyePos = [-4.6, 2.57, -0.92],
    eyeR = 2.03;
  class LondonEye {
    constructor(g, w) {
      g.local(...eyePos, 0, 1, () => {
        for (const x of [-0.89, 0.89])
          for (const z of [-0.62, 0.68]) {
            g.beam([x, -2.4, z], [0, 0, z * 0.38], 0.079, "#c9c6ac", 6);
            g.beam([x, -2.4, z], [0, -0.05, z * 0.38], 0.04, "#faf1d6");
          }
        g.beam([0, 0, -0.53], [0, 0, 0.53], 0.14, "#93a29a", 10);
      });
      const count = 28;
      for (let i = 0; i < count; i++) {
        const a = (i * TAU) / count,
          b = ((i + 1) * TAU) / count;
        const p = (t, r, z) => [Math.cos(t) * r, Math.sin(t) * r, z];
        for (const z of [-0.14, 0.14]) {
          w.beam(p(a, eyeR, z), p(b, eyeR, z), 0.042, "#ede7d3");
          w.beam(p(a, eyeR - 0.12, z), p(b, eyeR - 0.12, z), 0.022, "#aab4a6");
          w.beam(p(a, eyeR, z), p(b, eyeR - 0.12, z), 0.014, "#c6cdbe");
          w.beam([0, 0, -z * 1.8], p(a, eyeR - 0.1, z), 0.013, "#a6aaa0", 4);
        }
        w.beam(p(a, eyeR, -0.14), p(a, eyeR, 0.14), 0.023, "#939e94");
        w.beam(p(a, eyeR, 0.16), p(b, eyeR, 0.16), 0.013, "#e4d7ad", 3, 3);
        const [x, y] = p(a, eyeR + 0.052, 0);
        w.box(x, y - 0.081, 0, 0.19, 0.125, 0.27, i % 4 === 0 ? "#ba6a50" : "#819c9a");
        w.box(x, y + 0.035, 0, 0.164, 0.082, 0.225, "#b6cfca", 3);
        w.box(x, y + 0.102, 0, 0.17, 0.029, 0.24, "#f4e9cf");
        w.box(x, y + 0.025, 0.149, 0.065, 0.057, 0.021, "#e7dbac", 3);
      }
      w.beam([0, 0, -0.34], [0, 0, 0.34], 0.16, "#d9c9a8", 12);
    }
  }
  class TowerBridge {
    constructor(g) {
      g.local(1.81, 0.04, 1.58, -0.06, 1, () => {
        const blue = "#688e9a",
          light = "#a0c3c4",
          width = 6.35;
        g.box(0, 0.47, 0, width, 0.22, 0.76, "#91a4a0");
        g.box(0, 0.67, 0, width, 0.035, 0.74, "#a99f88");
        for (const x of [-1.22, 1.22]) {
          g.box(x, -0.04, 0, 0.7, 0.54, 1.22, "#aba48c");
          g.box(x, 0.39, 0, 0.73, 0.16, 1.29, "#d4c8a9");
          for (const z of [-0.45, 0.45]) {
            g.box(x, 0.54, z, 0.54, 1.83, 0.34, "#c9c2a7");
            for (const dx of [-0.23, 0.23]) g.box(x + dx, 0.61, z, 0.079, 1.75, 0.39, "#e2d8bb");
            for (const y of [0.82, 1.46, 1.96, 2.22]) g.box(x, y, z, 0.62, 0.075, 0.4, cream);
            for (const dx of [-0.13, 0.13])
              g.box(x + dx, 1.65, z + 0.181, 0.081, 0.29, 0.02, "#637a76", 3);
            g.box(x, 2.32, z, 0.64, 0.14, 0.45, stone);
            spire(g, x, 2.46, z, 0.63, 0.65, "#527278");
            g.cone(x, 3.08, z, 0.036, 0.002, 0.2, 5, gold);
            for (const dx of [-0.28, 0.28]) {
              g.box(x + dx, 2.21, z + 0.16, 0.1, 0.29, 0.12, cream);
              spire(g, x + dx, 2.49, z + 0.16, 0.13, 0.24, "#638186");
            }
          }
          g.box(x, 1.96, 0, 0.49, 0.4, 1.09, stone);
          g.box(x, 2.34, 0, 0.57, 0.08, 1.21, cream);
          roof(g, x, 2.42, 0, 0.5, 0.76, 0.25, "#718684");
        }
        for (const z of [-0.43, 0.43]) {
          g.box(0, 2.04, z, 2.39, 0.09, 0.11, blue);
          g.box(0, 2.3, z, 2.39, 0.075, 0.12, light);
          for (let i = 0; i < 9; i++) {
            let x = -1.18 + i * 0.264;
            g.beam([x, 2.08, z], [x + 0.132, 2.3, z], 0.027, blue, 4);
            g.beam([x + 0.132, 2.3, z], [x + 0.264, 2.08, z], 0.027, blue, 4);
          }
          g.box(0, 0.81, z, width, 0.06, 0.07, cream);
          for (let i = 0; i < 9; i++) {
            let x = -2.92 + i * 0.73;
            g.box(x, 0.84, z, 0.028, 0.13, 0.028, blue);
            g.box(x, 0.97, z, 0.056, 0.07, 0.056, "#e8d9a9", 3);
          }
          for (let i = 0; i < 34; i++)
            g.box(-width / 2 + (i * width) / 33, 0.69, z, 0.028, 0.14, 0.043, blue);
          for (let side of [-1, 1]) {
            let prev;
            for (let i = 0; i <= 11; i++) {
              let t = i / 11,
                x = side * (1.22 + t * (width / 2 - 1.22)),
                y = 0.86 + 1.09 * (1 - t) ** 2;
              let p = [x, y, z];
              if (prev) g.beam(prev, p, 0.047, blue, 6);
              if (i % 2 === 0) g.beam([x, 0.83, z], p, 0.022, light, 4);
              prev = p;
            }
          }
        }
      });
    }
  }
  function house(g, x, z, w, h, d, angle, wall, cap) {
    g.local(x, 0.12, z, angle, 1, () => {
      g.box(0, 0, 0, w, h, d, wall);
      g.box(0, h - 0.08, 0, w + 0.065, 0.09, d + 0.07, "#e3d6b7");
      roof(g, 0, h, 0, w + 0.1, d + 0.12, 0.38, cap);
      g.box(w * 0.27, h + 0.14, -0.08, 0.17, 0.46, 0.16, "#a07159");
      g.box(w * 0.27, h + 0.57, -0.08, 0.21, 0.08, 0.2, "#c19a7b");
      for (const s of [0, Math.PI])
        g.local(0, 0, 0, s, 1, () => {
          for (const dx of [-0.28, 0, 0.28])
            for (let row = 0; row < 2; row++) {
              let y = 0.2 + row * (h * 0.44),
                xx = w * dx;
              g.box(xx, y, d / 2 + 0.014, 0.145, 0.252, 0.018, "#ece2c7");
              g.box(xx, y + 0.027, d / 2 + 0.03, 0.104, 0.198, 0.018, "#526662", 3);
              g.box(xx, y + 0.134, d / 2 + 0.045, 0.119, 0.017, 0.015, "#e3dbc6");
            }
          g.box(0, 0.04, d / 2 + 0.037, 0.17, 0.31, 0.04, "#526351");
        });
    });
  }
  function blob(g, x, y, z, rx, ry, rz, color, kind = 0) {
    const n = 7,
      phase = range(0, TAU),
      rows = [];
    for (let j = 0; j < 4; j++) {
      let v = [-0.83, -0.32, 0.35, 0.81][j],
        rr = Math.sqrt(1 - v * v);
      rows.push(
        Array.from({ length: n }, (_, i) => {
          let a = phase + (i * TAU) / n + (j % 2) * 0.31,
            k = rr * range(0.86, 1.1);
          return [
            x + Math.cos(a) * rx * k,
            y + ry * v + range(-0.09, 0.09) * ry,
            z + Math.sin(a) * rz * k,
          ];
        }),
      );
    }
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < n; i++) {
        let k = (i + 1) % n;
        g.face([rows[j][k], rows[j][i], rows[j + 1][i]], tint(color, range(0.94, 1.05)), kind);
        g.face([rows[j][k], rows[j + 1][i], rows[j + 1][k]], tint(color, range(0.95, 1.05)), kind);
      }
    for (let i = 0; i < n; i++) {
      let k = (i + 1) % n;
      g.face([rows[3][k], rows[3][i], [x, y + ry, z]], color, kind);
      g.face([rows[0][i], rows[0][k], [x, y - ry, z]], color, kind);
    }
  }
  function tree(g, x, z, s, type = 0) {
    g.local(x, 0.095, z, range(0, TAU), s, () => {
      disk(g, 0.19, 0.019, -0.09, 0.62, 0.42, "#9faa7a", 1);
      g.beam([0, 0, 0], [0.035, 1.35, 0], 0.095, "#807659", 7);
      g.beam([0, 0.7, 0], [-0.32, 1.1, 0.03], 0.053, "#8e8160");
      if (type === 2) {
        for (let i = 0; i < 3; i++)
          g.cone(
            0,
            0.5 + i * 0.39,
            0,
            0.52 - i * 0.095,
            0,
            0.95 - i * 0.16,
            8,
            ["#637a58", "#778b63", "#8f9e71"][i],
            0.28,
            2,
          );
        return;
      }
      const k = type ? 4 : 2,
        c = type ? "#d8ac9b" : ["#91a671", "#8c9d62", "#a5b67d", "#7e9b73"][Math.floor(random() * 4)];
      blob(g, -0.34, 1.18, 0.14, 0.54, 0.5, 0.5, c, k);
      blob(g, 0.31, 1.37, -0.09, 0.58, 0.53, 0.55, tint(c, 1.025), k);
      blob(g, -0.08, 1.7, 0.06, 0.56, 0.54, 0.5, tint(c, 1.04), k);
    });
  }
  function bus(g) {
    g.local(-2.43, 0.13, 2.17, -0.15, 1, () => {
      for (const x of [-0.52, 0.46])
        for (const z of [-0.27, 0.27]) {
          g.beam([x, 0.17, z - 0.06], [x, 0.17, z + 0.06], 0.16, "#41483e", 12);
          g.beam([x, 0.17, z - 0.07], [x, 0.17, z + 0.07], 0.07, "#aaa58d", 8);
        }
      g.box(0, 0.21, 0, 1.49, 0.76, 0.56, "#b9503d");
      g.box(0, 0.92, 0, 1.44, 0.1, 0.55, "#d36f4f");
      for (const z of [-0.284, 0.284]) {
        for (let i = 0; i < 5; i++)
          for (const y of [0.34, 0.69]) g.box(-0.56 + i * 0.28, y, z, 0.212, 0.197, 0.016, "#516462", 3);
        g.box(0, 0.568, z, 1.17, 0.083, 0.024, "#e9d7ad");
      }
      for (const y of [0.37, 0.7]) g.box(0.75, y, 0, 0.021, 0.18, 0.44, "#71847f", 3);
      g.box(0.762, 0.24, 0, 0.038, 0.067, 0.42, "#d9cdb1");
    });
  }
  function clip(poly, fn) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length],
        u = fn(a),
        v = fn(b);
      if (u >= 0) out.push(a);
      if (u >= 0 !== v >= 0) {
        let t = u / (u - v);
        out.push(a.map((s, j) => mix(s, b[j], t)));
      }
    }
    return out;
  }
  const riverAxis = (p) => p[0] + p[2] * 0.39 - 2.03;
  class Island {
    constructor(g) {
      const N = 44,
        ring = [];
      for (let i = 0; i < N; i++) {
        const a = (i * TAU) / N,
          r = 1 + 0.035 * Math.sin(a * 5 + 0.3) + 0.032 * Math.cos(a * 7);
        ring.push([7.15 * Math.cos(a) * r, 0, 4.12 * Math.sin(a) * r]);
      }
      const rings = [ring];
      for (let j = 0; j < 5; j++) {
        const rad = [1.004, 0.975, 0.91, 0.72, 0.34][j];
        rings.push(
          ring.map(([x, y, z], i) => [
            x * rad + range(-0.08, 0.08),
            [-0.14, -0.41, -0.96, -1.92, -2.82][j] +
              range(-0.05, 0.05) * (j + 1) * 1.1 +
              0.14 * Math.sin(((3 * i) / N) * TAU) * (j / 4),
            z * rad + range(-0.08, 0.08),
          ]),
        );
      }
      for (let j = 0; j < rings.length - 1; j++)
        for (let i = 0; i < N; i++) {
          const k = (i + 1) % N,
            a = rings[j][i],
            b = rings[j][k],
            c = rings[j + 1][i],
            d = rings[j + 1][k],
            colors = [
              ["#929a68", "#a2aa77"],
              ["#ad9b77", "#b3a27e"],
              ["#9d8c74", "#ae9a80", "#91846c"],
              ["#8c8271", "#a1937f", "#a79b85", "#827d70"],
              ["#817e70", "#938a7a", "#9a907e"],
            ][j];
          const col = () => colors[Math.floor(random() * colors.length)];
          g.face([a, b, c], col());
          g.face([b, d, c], col());
        }
      for (let i = 0; i < N; i++)
        g.face([rings[5][i], rings[5][(i + 1) % N], [-0.7, -3.35, 0.17]], "#847f72");
      const water = clip(
        clip(ring, (p) => riverAxis(p) + 0.9),
        (p) => 1.02 - riverAxis(p),
      );
      groundPatch(g, water, 0, river, 5);
      for (let s of [-1, 1]) {
        let coast = clip(ring, (p) => s * riverAxis(p) - (s === 1 ? 1.02 : 0.9));
        groundPatch(g, coast, 0.093, "#adbc83", 1);
        for (let i = 0; i < coast.length; i++) {
          let a = coast[i],
            b = coast[(i + 1) % coast.length];
          g.face([a, b, [b[0], 0.093, b[2]], [a[0], 0.093, a[2]]], "#a5a77a");
        }
      }
      for (let i = 0; i < water.length; i++) {
        let a = water[i],
          b = water[(i + 1) % water.length];
        if (a[2] > 3.1 && b[2] > 3.1) {
          for (let j = 0; j < 7; j++) {
            let u = j / 7,
              v = (j + 1) / 7,
              px = mix(a[0], b[0], u),
              qx = mix(a[0], b[0], v),
              pz = mix(a[2], b[2], u),
              qz = mix(a[2], b[2], v),
              fall = 1.37 + 0.24 * Math.cos(px * 3.1) + 0.13 * Math.sin(j * 1.9);
            g.face(
              [
                [px, 0.006, pz],
                [qx, 0.006, qz],
                [qx * 0.99, -fall, qz + 0.048],
                [px * 0.99, -fall * 0.97, pz + 0.048],
              ],
              ["#9bc8c7", "#a9d2d0", "#85b7bd", "#c2ddd4"][j % 4],
              5,
            );
          }
        }
      }
      for (let i = 0; i < 100; i++) {
        let z = range(-3.85, 3.66),
          x = 2.03 - 0.39 * z + range(-0.79, 0.84);
        if ((x / 7.1) ** 2 + (z / 4.12) ** 2 > 0.95) continue;
        g.box(
          x,
          0.012 + random() * 0.004,
          z,
          range(0.07, 0.33),
          0.006,
          range(0.011, 0.033),
          i % 3 ? "#b7d9d4" : "#639fa9",
          5,
        );
      }
      const path = clip(
        clip(
          clip(ring, (p) => p[2] - 1.29 - 0.1 * p[0]),
          (p) => 2.26 + 0.1 * p[0] - p[2],
        ),
        (p) => -riverAxis(p) - 0.93,
      );
      groundPatch(g, path, 0.105, "#c6bda2");
      for (const t of [
        [-6.13, 0.85, 0.91, 0],
        [-5.93, 1.63, 0.64, 0],
        [-4.69, 2.37, 0.73, 1],
        [-3.39, 2.98, 0.55, 0],
        [-1.5, 3.07, 0.67, 0],
        [-0.72, 2.8, 0.5, 1],
        [-5.7, -2.05, 0.72, 0],
        [-3.4, -2.56, 0.94, 0],
        [-2.23, -3.25, 0.76, 2],
        [0.31, -3.49, 1.02, 0],
        [1.28, -2.91, 0.81, 1],
        [2.52, -3.11, 0.74, 2],
        [6.1, -0.8, 0.77, 0],
        [5.81, 0.75, 0.65, 1],
        [4.47, 2.65, 0.69, 0],
        [3.54, 2.93, 0.61, 0],
      ])
        tree(g, ...t);
      for (let i = 0; i < 148; i++) {
        const x = range(-6.9, 6.9),
          z = range(-3.99, 3.99);
        if (
          (x / 7.1) ** 2 + (z / 4.1) ** 2 > 0.89 ||
          Math.abs(riverAxis([x, 0, z])) < 1.17 ||
          Math.abs(z - 1.76 - x * 0.1) < 0.57
        )
          continue;
        let h = range(0.045, 0.13);
        g.face(
          [
            [x - 0.023, 0.098, z],
            [x + 0.02, 0.098, z],
            [x + 0.03, h + 0.09, z],
          ],
          "#78895b",
          2,
        );
        if (i % 3 === 0)
          g.box(x + 0.03, h + 0.075, z, 0.06, 0.038, 0.055, i % 2 ? "#e1c988" : "#edd9b8");
      }
      for (const [x, z, s] of [
        [-6.87, 2.1, 0.34],
        [-5.9, 3.2, 0.22],
        [5.9, 2.9, 0.32],
        [6.93, -0.3, 0.22],
        [2.68, 3.8, 0.22],
        [-3.89, 3.65, 0.3],
      ])
        blob(g, x, -0.24, z, s, 0.28, s, "#a69e84");
      for (const [x, y, z, s] of [
        [-5.7, -2.15, 1.57, 0.35],
        [5.29, -2.51, 0.41, 0.36],
        [-3.48, -3.1, 1.35, 0.21],
        [4.92, -2.88, 0.65, 0.13],
      ])
        blob(g, x, y, z, s * 1.2, s * 0.85, s, "#a09885");
      // Low, flattened contact shadows make the miniature sit on its grass surface.
      disk(g, -0.72, 0.102, -0.85, 0.95, 0.78, "#99a278", 1);
      disk(g, -4.55, 0.105, -0.92, 1.15, 0.83, "#99a477", 1);
      new BigBen(g);
      palace(g);
      new LondonEye(g, wheel);
      new TowerBridge(g);
      bus(g);
      for (const v of [
        [4.42, -1.81, 0.86, 1.2, 0.81, -0.13, "#cfb69c", "#976f5d"],
        [5.36, -1.29, 0.82, 1.04, 0.8, -0.12, "#c2aa85", "#62767b"],
        [4.43, -0.82, 0.82, 0.97, 0.8, -0.12, "#d2bb88", "#a27460"],
        [5.31, -0.25, 0.81, 1.12, 0.74, -0.12, "#c7a18b", "#697b78"],
        [-1.57, -2.57, 0.95, 1.26, 0.81, 0.11, "#b69e81", "#6c7a74"],
        [0.18, -2.29, 0.83, 1.14, 0.82, 0.16, "#cdab91", "#916c59"],
      ])
        house(g, ...v);
      g.local(-3.4, 0.105, 0.48, 0.18, 1, () => {
        g.box(0, 0, 0, 0.29, 0.67, 0.29, "#a74e3b");
        g.box(0, 0.65, 0, 0.32, 0.08, 0.32, "#b35d42");
        spire(g, 0, 0.73, 0, 0.32, 0.07, "#9a4b3c");
        for (let side = 0; side < 4; side++)
          g.local(0, 0, 0, (side * Math.PI) / 2, 1, () => {
            g.box(0, 0.13, 0.15, 0.19, 0.4, 0.012, "#74877a");
            g.box(0, 0.56, 0.15, 0.21, 0.063, 0.012, "#ecdec1");
            for (let j = 0; j < 3; j++) g.box(0, 0.2 + j * 0.105, 0.16, 0.2, 0.012, 0.01, "#a04e3d");
            g.box(0, 0.13, 0.16, 0.014, 0.4, 0.01, "#ab4e39");
          });
      });
    }
  }
  new Island(ground);
  ground.finish();
  wheel.finish();
  // Bake directional occlusion once. Each texel stores the highest surface on a
  // ray toward the key light. Both renderers reuse this map for contact shadows.
  const shadowSize = 512,
    shadowSpan = 22;
  function bakedShadows() {
    const depth = new Uint8Array(shadowSize * shadowSize),
      v = ground.p;
    const u = new Float32Array(3),
      t = new Float32Array(3),
      height = new Float32Array(3);
    for (let i = 0; i < v.length; i += 9) {
      for (let j = 0; j < 3; j++) {
        const k = i + j * 3,
          y = v[k + 1];
        u[j] = ((v[k] + 0.5 * y) / shadowSpan + 0.5) * shadowSize;
        t[j] = ((v[k + 2] - 0.58 * y) / shadowSpan + 0.5) * shadowSize;
        height[j] = y;
      }
      if (Math.max(...height) < 0.18) continue;
      const [ax, bx, cx] = u,
        [ay, by, cy] = t,
        det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(det) < 0.001) continue;
      const left = Math.max(0, Math.floor(Math.min(...u))),
        right = Math.min(shadowSize - 1, Math.ceil(Math.max(...u))),
        top = Math.max(0, Math.floor(Math.min(...t))),
        bottom = Math.min(shadowSize - 1, Math.ceil(Math.max(...t)));
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++) {
          const a = ((by - cy) * (x + 0.5 - cx) + (cx - bx) * (y + 0.5 - cy)) / det,
            b = ((cy - ay) * (x + 0.5 - cx) + (ax - cx) * (y + 0.5 - cy)) / det;
          if (a < 0 || b < 0 || a + b > 1) continue;
          const h = (a * height[0] + b * height[1] + (1 - a - b) * height[2]) * 25.5,
            idx = y * shadowSize + x;
          if (h > depth[idx]) depth[idx] = Math.min(255, h);
        }
    }
    const rgba = new Uint8Array(depth.length * 4);
    for (let i = 0; i < depth.length; i++) {
      rgba[i * 4] = depth[i];
      rgba[i * 4 + 3] = 255;
    }
    return { depth, rgba };
  }
  const sunShadow = bakedShadows();
  const state = {
    angle: 0.28,
    target: 0.28,
    spin: 0,
    time: 0,
    bob: 0,
    paused: false,
    auto: true,
    clock: 0,
    width: 0,
    height: 0,
    scale: 1,
    dpr: 1,
    pitch: 0.393,
    center: 2.08,
    night: 0,
    lamps: 0,
    mist: 0.6,
    warm: 0,
    weights: [1, 0, 0, 0],
    sky: [0.88, 0.91, 0.84],
  };
  class WeatherSystem {
    constructor() {
      this.index = 0;
      this.elapsed = 0;
      this.progress = 1;
      this.from = [1, 0, 0, 0];
      this.pool = Array.from({ length: 500 }, () => ({
        x: range(-9, 9),
        y: range(-4, 10),
        z: range(-5.5, 5.5),
        phase: range(0, TAU),
        speed: range(0.65, 1.5),
        size: range(0.032, 0.081),
      }));
    }
    choose(i) {
      this.from = [...state.weights];
      this.index = i;
      this.elapsed = 0;
      this.progress = 0;
      [...seasonGrid.children].forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
      $("seasonText").textContent = seasons[i][0];
      $("weatherText").textContent = seasons[i][1];
    }
    step(dt, transitionDt = dt) {
      // Sample the current blend when retargeting, so rapid selections stay continuous.
      if (state.auto && (this.elapsed += dt) >= 30) this.choose((this.index + 1) % 4);
      this.progress = Math.min(1, this.progress + transitionDt / 2.6);
      const t = smooth(this.progress);
      for (let i = 0; i < 4; i++) state.weights[i] = mix(this.from[i], Number(i === this.index), t);
      state.mist = 0.16 + 0.71 * state.weights[0] + 0.19 * state.weights[3];
      if (state.weights[2] + state.weights[3] < 0.001) return;
      // Integrate independent fall speeds and sinusoidal crosswind. Recycle at the lower bound.
      for (const p of this.pool) {
        p.y -= dt * p.speed * (0.78 + 0.35 * state.weights[3]);
        p.phase += dt * (0.8 + p.speed);
        p.x += dt * (0.13 + 0.23 * Math.sin(p.phase));
        if (p.y < -3.6) {
          p.y += 13.6;
          p.x = range(-9, 9);
          p.z = range(-5.5, 5.5);
        }
        if (p.x > 9) p.x -= 18;
      }
    }
    draw(ctx, behind = false) {
      const a = state.weights[2],
        w = state.weights[3],
        leaves = Math.floor(260 * a),
        snow = Math.floor(500 * w),
        count = leaves + snow;
      for (let i = 0; i < count; i++) {
        // Fill opposite ends of the pool to mix leaves and snow during a transition.
        const isSnow = i >= leaves;
        const s = this.pool[isSnow ? this.pool.length - 1 - (i - leaves) : i];
        if (s.x * Math.sin(state.angle) + s.z * Math.cos(state.angle) < 0 !== behind) continue;
        let p = project(s.x + 0.18 * Math.sin(s.phase), s.y, s.z, 0);
        const r = s.size * state.scale * (isSnow ? 0.63 : 1.22);
        ctx.globalAlpha = clamp(2 * (a + w)) * (0.64 + Math.sin(s.phase) * 0.2);
        if (isSnow) {
          ctx.fillStyle = "#fffdf2";
          ctx.beginPath();
          ctx.arc(p[0], p[1], Math.max(0.6, r), 0, TAU);
          ctx.fill();
        } else {
          ctx.save();
          ctx.translate(...p);
          ctx.rotate(s.phase);
          ctx.scale(0.32 + 0.68 * Math.abs(Math.cos(s.phase)), 1);
          ctx.fillStyle = ["#ac633e", "#bf8147", "#c89953", "#ab7250"][i % 4];
          ctx.beginPath();
          ctx.moveTo(0, -r * 1.55);
          ctx.lineTo(r * 0.3, -r * 0.61);
          ctx.lineTo(r * 0.85, -r * 0.82);
          ctx.lineTo(r * 0.63, -r * 0.13);
          ctx.lineTo(r * 1.18, -r * 0.18);
          ctx.lineTo(r * 0.53, r * 0.64);
          ctx.lineTo(0, r * 0.58);
          ctx.lineTo(-r * 0.08, r * 1.24);
          ctx.lineTo(-r * 0.2, r * 0.55);
          ctx.lineTo(-r, 0.1 * r);
          ctx.lineTo(-r * 0.55, -r * 0.15);
          ctx.lineTo(-r * 0.72, -r * 0.75);
          ctx.lineTo(-r * 0.27, -r * 0.47);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    }
  }
  const weather = new WeatherSystem();
  const dayKeys = [
    [0, "#dde8df", 0, 0],
    [0.22, "#e6ead9", 0, 0.12],
    [0.34, "#e8d4b7", 0.12, 0.76],
    [0.47, "#b5b9b1", 0.61, 0.38],
    [0.58, "#60778b", 1, 0],
    [0.71, "#647d90", 1, 0],
    [0.83, "#c5c8c2", 0.24, 0.24],
    [0.92, "#e6e3d1", 0, 0.3],
    [1, "#dde8df", 0, 0],
  ];
  class DayNightCycle {
    step(dt) {
      // Normalized solar phase wraps exactly once every 15 seconds of simulated time.
      state.clock = (state.clock + dt / 15) % 1;
      const t = state.clock;
      let i = 0;
      while (i < dayKeys.length - 2 && dayKeys[i + 1][0] < t) i++;
      const a = dayKeys[i],
        b = dayKeys[i + 1],
        p = smooth((t - a[0]) / (b[0] - a[0]));
      state.night = mix(a[2], b[2], p);
      // Fade in at dusk and finish switching off before the dawn keyframe.
      state.lamps = smooth(clamp((t - 0.255) / 0.13)) * (1 - smooth(clamp((t - 0.705) / 0.082)));
      state.warm = mix(a[3], b[3], p);
      let sky = blend(a[1], b[1], p);
      sky = blend(sky, "#f3e5c5", state.weights[1] * 0.31 * (1 - state.night));
      state.sky = blend(sky, "#d9e3e4", state.weights[3] * 0.32);
      const label = t < 0.26 || t > 0.93 ? "Daytime" : t < 0.49 ? "Dusk" : t < 0.8 ? "Night" : "Dawn";
      if ($("dayText").textContent !== label) $("dayText").textContent = label;
    }
    jump() {
      const t = state.clock;
      state.clock = t < 0.27 ? 0.36 : t < 0.49 ? 0.61 : t < 0.8 ? 0.86 : 0;
      this.step(0);
    }
  }
  const dayNight = new DayNightCycle();
  function project(x, y, z, bob = state.bob) {
    const cs = Math.cos(state.angle),
      sn = Math.sin(state.angle),
      sp = Math.sin(state.pitch),
      cp = Math.cos(state.pitch);
    return [
      state.width * 0.5 + (cs * x - sn * z) * state.scale,
      state.height * 0.5 - ((y + bob - state.center) * cp - (sn * x + cs * z) * sp) * state.scale,
    ];
  }
  // Shared GPU shading keeps normals flat, paints the seasonal vegetation and blends
  // warm emissive windows into the diffuse colour between dusk and pre-dawn.
  const shadeVS = `attribute vec3 position;attribute vec3 normal;attribute vec3 color;attribute float effect;
uniform mat4 mvp;uniform vec4 season;uniform vec3 sky;uniform float night,lamps,warm,mist,wheelAngle,tick;uniform vec3 offset;varying vec3 vColor;varying vec3 worldPoint;
void main(){vec3 p=position;vec3 n=normal;float co=cos(wheelAngle),si=sin(wheelAngle);p.xy=mat2(co,si,-si,co)*p.xy;n.xy=mat2(co,si,-si,co)*n.xy;p+=offset;vec3 base=color;
if(effect>0.5 && effect<2.5 || effect>3.5 && effect<4.5){float foliage=step(1.5,effect);float variation=(base.r+base.g+base.b)/3.;base=mix(base,vec3(.44,.60,.30)*(variation+.49),season.y*(.26+.57*foliage));base=mix(base,vec3(.80,.49,.25)*(.46+variation),season.z*(.36+.59*foliage));base=mix(base,vec3(.88,.91,.87)*(.88+.12*variation),season.w*(.65+.27*max(n.y,0.)));if(effect>3.5)base=mix(base,vec3(.56,.68,.40),season.y*.83);}
float light=dot(n,normalize(vec3(-.50,.89,.52)));float lit=.80+(.23+.105*season.y-.045*night)*light+.035*max(n.y,0.);vec3 c=base*lit;c*=mix(vec3(1.015,1.0,.968),vec3(.58,.68,.79),night);c+=vec3(.065,.025,-.018)*warm*max(light,0.);if(effect>2.5 && effect<3.5)c=mix(c,vec3(1.0,.81,.42)*(.93+.07*light),lamps*.93);if(effect>4.5)c+=.013*sin(4.*p.z+tick*1.7+p.x);c=mix(c,sky,.014+mist*.018);vColor=c;worldPoint=p;gl_Position=mvp*vec4(p,1.);}`;
  const shadeFS = `precision highp float;varying vec3 vColor;varying vec3 worldPoint;uniform sampler2D shadeMap;uniform float night;
float occluded(vec2 uv){return smoothstep(.075,.17,texture2D(shadeMap,uv).r*10.-worldPoint.y);}
void main(){vec2 uv=(worldPoint.xz+vec2(.50,-.58)*worldPoint.y)/22.+.5;vec2 d=vec2(.0016,0.);float shadow=(occluded(uv+d)+occluded(uv-d)+occluded(uv+d.yx)+occluded(uv-d.yx))*.25;shadow*=smoothstep(-.12,.02,worldPoint.y)*(1.-.70*night);gl_FragColor=vec4(vColor*(vec3(1.)-shadow*vec3(.23,.19,.16)),1.);}`;
  function matrix() {
    const a = state.angle,
      p = state.pitch,
      s = state.scale,
      cs = Math.cos(a),
      sn = Math.sin(a),
      cp = Math.cos(p),
      sp = Math.sin(p),
      x = (s * 2) / state.width,
      y = (s * 2) / state.height;
    return [
      x * cs,
      -y * sn * sp,
      -sn * cp * 0.035,
      0,
      0,
      y * cp,
      -sp * 0.035,
      0,
      -x * sn,
      -y * cs * sp,
      -cs * cp * 0.035,
      0,
      0,
      (state.bob - state.center) * y * cp,
      0,
      1,
    ];
  }
  const layers = [ground, wheel];
  class ThreeView {
    constructor(canvas) {
      const T = window.THREE;
      this.renderer = new T.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
      this.renderer.setClearColor(0, 0);
      this.texture = new T.DataTexture(
        sunShadow.rgba,
        shadowSize,
        shadowSize,
        T.RGBAFormat,
        T.UnsignedByteType,
      );
      this.texture.minFilter = this.texture.magFilter = T.NearestFilter;
      this.texture.needsUpdate = true;
      this.scene = new T.Scene();
      this.camera = new T.Camera();
      this.materials = [];
      for (const data of layers) {
        const geo = new T.BufferGeometry();
        for (const [name, arr, n] of [
          ["position", data.p, 3],
          ["normal", data.n, 3],
          ["color", data.c, 3],
          ["effect", data.fx, 1],
        ])
          geo.setAttribute(name, new T.BufferAttribute(arr, n));
        const uniforms = {
          shadeMap: { value: this.texture },
          mvp: { value: new T.Matrix4() },
          sky: { value: new T.Vector3() },
          season: { value: new T.Vector4() },
          offset: { value: new T.Vector3() },
          night: { value: 0 },
          lamps: { value: 0 },
          warm: { value: 0 },
          mist: { value: 0 },
          wheelAngle: { value: 0 },
          tick: { value: 0 },
        };
        const mat = new T.RawShaderMaterial({
          vertexShader: "precision highp float;\n" + shadeVS,
          fragmentShader: shadeFS,
          uniforms,
          side: T.DoubleSide,
        });
        const mesh = new T.Mesh(geo, mat);
        mesh.frustumCulled = false;
        this.scene.add(mesh);
        this.materials.push(mat);
      }
    }
    size() {
      this.renderer.setPixelRatio(state.dpr);
      this.renderer.setSize(state.width, state.height, false);
    }
    draw() {
      const m = matrix();
      this.materials.forEach((mat, i) => {
        const u = mat.uniforms;
        u.mvp.value.fromArray(m);
        u.sky.value.set(...state.sky);
        u.season.value.set(...state.weights);
        u.offset.value.set(...(i ? eyePos : [0, 0, 0]));
        u.wheelAngle.value = i ? state.spin : 0;
        for (let k of ["night", "lamps", "warm", "mist"]) u[k].value = state[k];
        u.tick.value = state.time;
      });
      this.renderer.render(this.scene, this.camera);
    }
    dispose() {
      this.scene.children.forEach((m) => {
        m.geometry.dispose();
        m.material.dispose();
      });
      this.texture.dispose();
      this.renderer.dispose();
    }
  }
  // The local-file preview can start immediately while the pinned CDN script loads.
  // This small native WebGL adapter draws the exact same buffers and shader pair.
  class LocalView {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext("webgl", {
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
      if (!gl) throw Error("WebGL unavailable");
      this.gl = gl;
      const pg = gl.createProgram();
      for (let [type, source] of [
        [gl.VERTEX_SHADER, "precision highp float;\n" + shadeVS],
        [gl.FRAGMENT_SHADER, shadeFS],
      ]) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, source);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh));
        gl.attachShader(pg, sh);
        gl.deleteShader(sh);
      }
      gl.linkProgram(pg);
      if (!gl.getProgramParameter(pg, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(pg));
      gl.useProgram(pg);
      this.pg = pg;
      this.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        shadowSize,
        shadowSize,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        sunShadow.rgba,
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(pg, "shadeMap"), 0);
      this.u = {};
      for (let k of [
        "mvp",
        "season",
        "sky",
        "night",
        "lamps",
        "warm",
        "mist",
        "tick",
        "offset",
        "wheelAngle",
      ])
        this.u[k] = gl.getUniformLocation(pg, k);
      this.buffers = layers.map((d) =>
        [
          ["position", d.p, 3],
          ["normal", d.n, 3],
          ["color", d.c, 3],
          ["effect", d.fx, 1],
        ].map(([name, data, size]) => {
          const b = gl.createBuffer(),
            loc = gl.getAttribLocation(pg, name);
          gl.bindBuffer(gl.ARRAY_BUFFER, b);
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
          gl.enableVertexAttribArray(loc);
          return { b, loc, size };
        }),
      );
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clearColor(0, 0, 0, 0);
    }
    size() {
      this.canvas.width = Math.round(state.width * state.dpr);
      this.canvas.height = Math.round(state.height * state.dpr);
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
    draw() {
      const gl = this.gl,
        u = this.u;
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(u.mvp, false, matrix());
      gl.uniform4fv(u.season, state.weights);
      gl.uniform3fv(u.sky, state.sky);
      for (let k of ["night", "lamps", "warm", "mist"]) gl.uniform1f(u[k], state[k]);
      gl.uniform1f(u.tick, state.time);
      this.buffers.forEach((buf, i) => {
        for (const { b, loc, size } of buf) {
          gl.bindBuffer(gl.ARRAY_BUFFER, b);
          gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
        }
        gl.uniform3fv(u.offset, i ? eyePos : [0, 0, 0]);
        gl.uniform1f(u.wheelAngle, i ? state.spin : 0);
        gl.drawArrays(gl.TRIANGLES, 0, layers[i].fx.length);
      });
    }
    dispose() {
      for (const data of this.buffers) for (const { b } of data) this.gl.deleteBuffer(b);
      this.gl.deleteTexture(this.texture);
      this.gl.deleteProgram(this.pg);
      this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
  // A depth-buffered software fallback also supports browsers with GPU access disabled.
  class SoftwareView {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.last = -1;
    }
    size() {
      this.r = Math.min(1, 900 / state.width);
      this.w = this.canvas.width = Math.round(state.width * this.r);
      this.h = this.canvas.height = Math.round(state.height * this.r);
      this.image = this.ctx.createImageData(this.w, this.h);
      this.depth = new Float32Array(this.w * this.h);
      this.pixels = new Uint32Array(this.image.data.buffer);
      this.last = -1;
    }
    draw() {
      const now = performance.now();
      if (now - this.last < 48) return;
      this.last = now;
      this.pixels.fill(0);
      this.depth.fill(-1e5);
      const cs = Math.cos(state.angle),
        sn = Math.sin(state.angle),
        cp = Math.cos(state.pitch),
        sp = Math.sin(state.pitch),
        s = state.scale * this.r,
        ox = this.w * 0.5,
        oy = this.h * 0.5 + (state.center - state.bob) * s * cp;
      const vx = new Float64Array(3),
        vy = new Float64Array(3),
        vd = new Float64Array(3),
        su = new Float32Array(3),
        sv = new Float32Array(3),
        sy = new Float32Array(3);
      for (let m = 0; m < layers.length; m++) {
        const d = layers[m],
          p = d.p,
          co = m ? Math.cos(state.spin) : 1,
          si = m ? Math.sin(state.spin) : 0;
        for (let i = 0; i < p.length; i += 9) {
          for (let j = 0; j < 3; j++) {
            const k = i + 3 * j;
            let x = p[k],
              y = p[k + 1],
              z = p[k + 2];
            if (m) {
              const xx = x * co - y * si;
              y = x * si + y * co + eyePos[1];
              x = xx + eyePos[0];
              z += eyePos[2];
            }
            let along = x * sn + z * cs;
            vx[j] = ox + s * (cs * x - sn * z);
            vy[j] = oy - s * (y * cp - along * sp);
            vd[j] = y * sp + along * cp;
            su[j] = ((x + 0.5 * y) / shadowSpan + 0.5) * shadowSize;
            sv[j] = ((z - 0.58 * y) / shadowSpan + 0.5) * shadowSize;
            sy[j] = y;
          }
          const x0 = vx[0],
            x1 = vx[1],
            x2 = vx[2],
            y0 = vy[0],
            y1 = vy[1],
            y2 = vy[2],
            det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
          if (Math.abs(det) < 0.013) continue;
          const xMin = Math.max(0, Math.ceil(Math.min(x0, x1, x2))),
            xMax = Math.min(this.w - 1, Math.floor(Math.max(x0, x1, x2))),
            yMin = Math.max(0, Math.ceil(Math.min(y0, y1, y2))),
            yMax = Math.min(this.h - 1, Math.floor(Math.max(y0, y1, y2)));
          let r = d.c[i],
            g = d.c[i + 1],
            b = d.c[i + 2];
          const k = d.fx[i / 3],
            wt = state.weights;
          const l =
            0.8 +
            (0.23 + 0.105 * wt[1] - 0.045 * state.night) *
              (-0.447 * d.n[i] + 0.796 * d.n[i + 1] + 0.465 * d.n[i + 2]) +
            0.035 * Math.max(0, d.n[i + 1]);
          if (k === 1 || k === 2 || k === 4) {
            const f = k === 1 ? 0.36 : 0.95,
              avg = (r + g + b) / 3 + 0.46;
            r = mix(r, 0.8 * avg, wt[2] * f);
            g = mix(g, 0.49 * avg, wt[2] * f);
            b = mix(b, 0.25 * avg, wt[2] * f);
            r = mix(r, 0.44, wt[1] * f);
            g = mix(g, 0.6, wt[1] * f);
            b = mix(b, 0.3, wt[1] * f);
            const ice = wt[3] * (0.68 + 0.23 * Math.max(0, d.n[i + 1]));
            r = mix(r, 0.88, ice);
            g = mix(g, 0.91, ice);
            b = mix(b, 0.87, ice);
          }
          r = r * l * (1.015 - 0.435 * state.night) + 0.031 * state.warm;
          g = g * l * (1 - 0.32 * state.night);
          b = b * l * (0.968 - 0.178 * state.night);
          if (k === 3) {
            r = mix(r, 1, state.lamps * 0.93);
            g = mix(g, 0.81, state.lamps * 0.93);
            b = mix(b, 0.42, state.lamps * 0.93);
          }
          const col =
            (255 << 24) | ((clamp(b) * 255) << 16) | ((clamp(g) * 255) << 8) | ((clamp(r) * 255) | 0);
          const darken = 1 - 0.2 * (1 - 0.7 * state.night),
            shadowColor =
              (255 << 24) |
              ((clamp(b * darken) * 255) << 16) |
              ((clamp(g * darken) * 255) << 8) |
              ((clamp(r * darken) * 255) | 0);
          for (let yy = yMin; yy <= yMax; yy++) {
            let a = ((y1 - y2) * (xMin - x2) + (x2 - x1) * (yy - y2)) / det,
              bw = ((y2 - y0) * (xMin - x2) + (x0 - x2) * (yy - y2)) / det;
            const da = (y1 - y2) / det,
              db = (y2 - y0) / det;
            for (let xx = xMin; xx <= xMax; xx++, a += da, bw += db) {
              if (a < -0.0001 || bw < -0.0001 || a + bw > 1.0001) continue;
              const z = vd[2] + a * (vd[0] - vd[2]) + bw * (vd[1] - vd[2]),
                idx = yy * this.w + xx;
              if (z >= this.depth[idx]) {
                this.depth[idx] = z;
                const h = sy[2] + a * (sy[0] - sy[2]) + bw * (sy[1] - sy[2]),
                  u = (su[2] + a * (su[0] - su[2]) + bw * (su[1] - su[2])) | 0,
                  v = (sv[2] + a * (sv[0] - sv[2]) + bw * (sv[1] - sv[2])) | 0;
                this.pixels[idx] =
                  h > -0.09 && sunShadow.depth[v * shadowSize + u] / 25.5 > h + 0.13 ? shadowColor : col;
              }
            }
          }
        }
      }
      this.ctx.putImageData(this.image, 0, 0);
    }
    dispose() {}
  }
  function cssColor(c, alpha = 1) {
    return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${alpha})`;
  }
  const cloudPositions = [
    [0.1, 0.29, 0.087],
    [0.33, 0.15, 0.048],
    [0.81, 0.23, 0.095],
    [0.94, 0.51, 0.057],
    [0.145, 0.72, 0.07],
    [0.72, 0.79, 0.044],
    [0.49, 0.07, 0.036],
  ];
  class Atmosphere {
    constructor() {
      this.ctx = $("map").getContext("2d");
      this.ink = $("overlay").getContext("2d");
      this.texture = document.createElement("canvas");
      this.stars = Array.from({ length: 57 }, () => [random(), random() * 0.83, range(0.57, 1.3)]);
    }
    size() {
      for (const c of [$("map"), $("overlay"), this.texture]) {
        c.width = Math.round(state.width * state.dpr);
        c.height = Math.round(state.height * state.dpr);
      }
      for (const ctx of [this.ctx, this.ink, this.texture.getContext("2d")])
        ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      const c = this.texture.getContext("2d"),
        w = state.width,
        h = state.height;
      // Sparse contour lines and survey crosses are drawn once per resize, like a printed map.
      c.strokeStyle = "rgba(100,123,98,.17)";
      c.lineWidth = 0.7;
      for (const [cx, cy, rx, ry] of [
        [-0.06, 0.01, 0.25, 0.3],
        [1.07, 1.05, 0.36, 0.34],
        [1.09, -0.1, 0.19, 0.23],
        [-0.11, 1.04, 0.24, 0.18],
      ]) {
        for (let j = 0; j < 13; j++) {
          let k = 0.24 + j * 0.085;
          c.beginPath();
          for (let i = 0; i <= 170; i++) {
            const a = (i / 170) * TAU,
              r =
                1 +
                0.095 * Math.sin(a * 3 + 0.6) +
                0.07 * Math.cos(a * 5 + 1.1) +
                0.044 * Math.sin(a * 8 + 0.4 * k);
            const x = (cx + Math.cos(a) * rx * r * k) * w,
              y = (cy + Math.sin(a) * ry * r * k) * h;
            if (i) c.lineTo(x, y);
            else c.moveTo(x, y);
          }
          c.stroke();
        }
      }
      c.strokeStyle = "rgba(100,118,94,.19)";
      for (let x = 22; x < w; x += 41)
        for (let y = 21; y < h; y += 41) {
          c.beginPath();
          c.moveTo(x - 1.5, y);
          c.lineTo(x + 1.5, y);
          c.moveTo(x, y - 1.5);
          c.lineTo(x, y + 1.5);
          c.stroke();
        }
    }
    cloud(c, x, y, s, alpha) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.globalAlpha = alpha;
      const shapes = [
        [-0.53, 0.07, 0.44, 0.15],
        [-0.29, -0.06, 0.36, 0.23],
        [0.04, -0.16, 0.4, 0.3],
        [0.34, -0.06, 0.36, 0.21],
        [0.58, 0.08, 0.38, 0.13],
        [0.03, 0.13, 0.73, 0.13],
      ];
      c.fillStyle = cssColor(blend("#f5f7e9", "#bccbd0", state.night));
      for (const [a, b, rx, ry] of shapes) {
        c.beginPath();
        c.ellipse(a, b, rx, ry, 0, 0, TAU);
        c.fill();
      }
      c.fillStyle = cssColor(blend("#d8e2d4", "#aabcc4", state.night), 0.55);
      c.beginPath();
      c.moveTo(-0.94, 0.095);
      c.bezierCurveTo(-0.56, 0.18, -0.41, 0.09, -0.25, 0.14);
      c.bezierCurveTo(0.12, 0.21, 0.61, 0.07, 0.91, 0.095);
      c.bezierCurveTo(0.81, 0.29, -0.61, 0.36, -0.94, 0.095);
      c.fill();
      c.restore();
    }
    back() {
      const c = this.ctx,
        w = state.width,
        h = state.height;
      c.clearRect(0, 0, w, h);
      const grad = c.createLinearGradient(0, 0, w * 0.2, h);
      grad.addColorStop(0, cssColor(state.sky));
      grad.addColorStop(1, cssColor(blend(state.sky, "#f8f4df", 0.5 - state.night * 0.27)));
      c.fillStyle = grad;
      c.fillRect(0, 0, w, h);
      c.drawImage(this.texture, 0, 0, w, h);
      const phase = state.clock * TAU,
        dayY = 0.81 - 0.69 * Math.cos(phase),
        moonY = 0.82 + 0.68 * Math.cos(phase);
      for (const [y, x, r, alpha, col] of [
        [dayY, 0.76 + 0.15 * Math.sin(phase), 0.035, (1 - state.night) * 0.57, "#fcf2cf"],
        [moonY, 0.24 - 0.15 * Math.sin(phase), 0.025, state.night * 0.87, "#f5eed5"],
      ]) {
        if (alpha < 0.01 || y > 1.06) continue;
        c.fillStyle = cssColor(rgb(col), alpha);
        c.beginPath();
        c.arc(w * x, h * y, h * r, 0, TAU);
        c.fill();
        c.strokeStyle = cssColor(rgb(col), alpha * 0.47);
        c.lineWidth = 1;
        c.beginPath();
        c.arc(w * x, h * y, h * r + 4, 0, TAU);
        c.stroke();
      }
      if (state.night > 0.05) {
        c.fillStyle = `rgba(251,248,221,${state.night * 0.75})`;
        for (const [x, y, r] of this.stars) {
          c.beginPath();
          c.arc(x * w, y * h, r, 0, TAU);
          c.fill();
        }
      }
      for (let i = 0; i < cloudPositions.length; i++) {
        const [px, py, sz] = cloudPositions[i],
          x = (px + 0.018 * Math.sin(state.time * 0.035 + i)) * w,
          y = (py + 0.012 * Math.sin(state.time * 0.042 + i)) * h;
        this.cloud(c, x, y, Math.min(w, h * 1.8) * sz, 0.65 + 0.2 * state.mist);
      }
      // Soft, stretched ground shadow visually separates the cliff from the morning haze.
      const sh = project(-0.06, -3.66, 0, 0);
      c.save();
      c.translate(sh[0], sh[1]);
      c.scale(state.scale * 5.1, state.scale * 0.39);
      const shadow = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      shadow.addColorStop(0, "rgba(83,100,76,.16)");
      shadow.addColorStop(0.54, "rgba(83,100,76,.07)");
      shadow.addColorStop(1, "rgba(83,100,76,0)");
      c.fillStyle = shadow;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
      for (const [px, py, sz] of [
        [0.22, 0.24, 0.8],
        [0.235, 0.232, 0.52],
        [0.81, 0.4, 0.7],
      ]) {
        let x = w * px + 4 * Math.sin(state.time * 0.21),
          y = h * py,
          s = Math.min(w / 120, 6) * sz;
        c.strokeStyle = "rgba(71,85,71,.67)";
        c.lineWidth = 1.15;
        c.beginPath();
        c.moveTo(x - s, y - s * 0.38);
        c.quadraticCurveTo(x - s * 0.36, y - s * 0.48, x, y + s * 0.23);
        c.quadraticCurveTo(x + s * 0.3, y - s * 0.35, x + s, y - s * 0.38);
        c.stroke();
      }
      weather.draw(c, true);
    }
    front() {
      const c = this.ink,
        w = state.width,
        h = state.height;
      c.clearRect(0, 0, w, h);
      weather.draw(c);
      const mist = state.weights[0];
      if (mist > 0.025) {
        const p = project(0, -1.88, 1.7);
        c.save();
        c.translate(p[0] + Math.sin(state.time * 0.08) * w * 0.07, p[1]);
        c.scale(w * 0.47, h * 0.05);
        let fog = c.createRadialGradient(0, 0, 0, 0, 0, 1);
        fog.addColorStop(0, `rgba(244,246,228,${mist * 0.2})`);
        fog.addColorStop(1, "rgba(244,246,228,0)");
        c.fillStyle = fog;
        c.fillRect(-1, -1, 2, 2);
        c.restore();
      }
      if (w < 410 || h < 235) return;
      const scale = state.scale;
      const tag = (txt, pos, side, dy, dx) => {
        const [x, y] = project(...pos);
        const x2 = clamp(x + side * dx * scale, 60, w - 60),
          y2 = clamp(y + dy * scale, 46, h - 48),
          end = x2 + side * 14;
        const color = state.night > 0.52 ? "#3f514e" : "#53634f";
        c.strokeStyle = cssColor(rgb(color), 0.65);
        c.lineWidth = 0.85;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x2, y2);
        c.lineTo(end, y2);
        c.stroke();
        c.beginPath();
        c.arc(x, y, 2, 0, TAU);
        c.fillStyle = "#f8f5df";
        c.fill();
        c.stroke();
        c.font = `italic ${w < 620 ? 12 : 14}px Georgia, serif`;
        const right = side > 0,
          left = right ? end + 5 : end - 5;
        c.textAlign = right ? "left" : "right";
        c.textBaseline = "middle";
        const tw = c.measureText(txt).width,
          tx = right ? Math.min(left, w - tw - 6) : Math.max(left, tw + 6);
        c.lineWidth = 3;
        c.lineJoin = "round";
        c.strokeStyle = cssColor(state.sky, 0.83);
        c.strokeText(txt, tx, y2);
        c.fillStyle = color;
        c.fillText(txt, tx, y2);
      };
      let axis = Math.cos(state.angle);
      if (Math.abs(axis) > 0.54) {
        let s = axis > 0 ? 1 : -1;
        tag("Big Ben", [-0.58, 6.32, -0.82], s, -0.6, 0.8);
        tag("London Eye", [-6.22, 3.78, -0.92], -s, -0.65, 0.64);
        tag("Tower Bridge", [3.0, 2.57, 1.94], s, -1.06, 1.18);
      }
    }
  }
  class Ambience {
    constructor() {
      this.on = false;
      this.ctx = null;
      this.nextBird = 0;
    }
    async toggle() {
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          this.ctx = new AC();
          const ac = this.ctx,
            buf = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate),
            samples = buf.getChannelData(0);
          let last = 0;
          for (let i = 0; i < samples.length; i++)
            samples[i] = last = (last + 0.05 * (2 * Math.random() - 1)) / 1.022;
          const wind = ac.createBufferSource();
          wind.buffer = buf;
          wind.loop = true;
          this.filter = ac.createBiquadFilter();
          this.filter.type = "lowpass";
          this.filter.frequency.value = 750;
          this.master = ac.createGain();
          this.master.gain.value = 0;
          wind.connect(this.filter).connect(this.master).connect(ac.destination);
          wind.start();
        }
        await this.ctx.resume();
        this.on = !this.on;
        this.master.gain.setTargetAtTime(this.on ? 0.15 : 0, this.ctx.currentTime, 0.18);
        $("soundBtn").setAttribute("aria-pressed", String(this.on));
        $("soundBtn")
          .querySelector("use")
          .setAttribute("href", this.on ? "#sound" : "#mute");
        $("soundBtn").querySelector("span").textContent = this.on ? "Sound on" : "Sound off";
      } catch {
        $("soundBtn").title = "Ambient audio is unavailable in this browser";
      }
    }
    step(dt) {
      if (!this.on) return;
      const ac = this.ctx,
        t = ac.currentTime;
      this.filter.frequency.setTargetAtTime(
        500 + state.weights[3] * 500 + state.weights[2] * 210,
        t,
        0.5,
      );
      if ((this.nextBird -= dt) > 0 || state.night > 0.38 || state.weights[3] > 0.5) return;
      this.nextBird = range(2.1, 5.5);
      const chirp = ac.createOscillator(),
        env = ac.createGain();
      chirp.type = "sine";
      chirp.frequency.setValueAtTime(range(1450, 2100), t);
      chirp.frequency.exponentialRampToValueAtTime(2800, t + 0.105);
      chirp.frequency.exponentialRampToValueAtTime(1750, t + 0.21);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.055, t + 0.045);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      chirp.connect(env).connect(this.master);
      chirp.start(t);
      chirp.stop(t + 0.24);
      chirp.onended = () => {
        chirp.disconnect();
        env.disconnect();
      };
    }
  }
  const atmosphere = new Atmosphere(),
    ambient = new Ambience(),
    port = $("viewport");
  let view,
    model = $("model");
  function freshCanvas() {
    const c = document.createElement("canvas");
    c.id = "model";
    c.setAttribute("aria-hidden", "true");
    model.replaceWith(c);
    model = c;
    return c;
  }
  function startLocal() {
    try {
      view = new LocalView(model);
    } catch {
      view = new SoftwareView(freshCanvas());
    }
  }
  startLocal();
  function resize() {
    state.width = port.clientWidth;
    state.height = port.clientHeight;
    if (!state.width || !state.height) return;
    state.dpr = Math.min(window.devicePixelRatio || 1, 1.8);
    const compact = state.height < 225;
    state.scale = Math.min(
      state.width / (compact ? 16.6 : 17.8),
      state.height / (compact ? 12.05 : 12.75),
    );
    state.center = compact ? 2.05 : 2.03;
    view.size();
    atmosphere.size();
  }
  resize();
  new ResizeObserver(resize).observe(port);
  // Upgrade atomically to Three.js. No blank frame or lost simulation time while loading.
  const lib = document.createElement("script");
  lib.src = "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js";
  lib.async = true;
  lib.onload = () => {
    const c = document.createElement("canvas");
    c.id = "model";
    c.setAttribute("aria-hidden", "true");
    try {
      const next = new ThreeView(c);
      next.size();
      next.draw();
      model.replaceWith(c);
      model = c;
      view.dispose();
      view = next;
    } catch {
      /* The local adapter remains usable if a GPU context cannot be created. */
    }
  };
  document.head.append(lib);
  const skip = document.createElement("button");
  skip.title = "Change time of day (D)";
  skip.setAttribute("aria-label", "Change time of day");
  skip.innerHTML = '<svg class="icon"><use href="#sun"/></svg>';
  document.querySelector(".scene-tools").prepend(skip);
  skip.onclick = () => dayNight.jump();
  $("dayBtn").onclick = () => dayNight.jump();
  $("soundBtn").onclick = () => ambient.toggle();
  function autoCycle() {
    state.auto = !state.auto;
    $("autoBtn").setAttribute("aria-pressed", String(state.auto));
    weather.elapsed = 0;
  }
  $("autoBtn").onclick = autoCycle;
  function pause() {
    state.paused = !state.paused;
    const b = $("pauseBtn");
    b.setAttribute("aria-pressed", String(state.paused));
    const label = state.paused ? "Resume time" : "Pause time";
    b.title = label + " (Space)";
    b.setAttribute("aria-label", label);
    b.querySelector("use").setAttribute("href", state.paused ? "#play" : "#pause");
    const status = document.querySelector(".scene-status");
    status.classList.toggle("paused", state.paused);
    status.lastChild.textContent = state.paused ? " TIME PAUSED" : " LIVE SCENE";
  }
  $("pauseBtn").onclick = pause;
  function syncFull() {
    const on = !!document.fullscreenElement || document.body.classList.contains("expanded");
    $("fullBtn").setAttribute("aria-pressed", String(on));
    $("fullBtn").setAttribute("aria-label", on ? "Exit full screen" : "Enter full screen");
    $("fullBtn").title = on ? "Exit full screen" : "Full screen";
  }
  $("fullBtn").onclick = async () => {
    if (document.body.classList.contains("expanded")) document.body.classList.remove("expanded");
    else
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        document.body.classList.add("expanded");
      }
    syncFull();
  };
  document.addEventListener("fullscreenchange", syncFull);
  let pointer = null,
    lastX = 0;
  port.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || pointer !== null || e.button !== 0) return;
    pointer = e.pointerId;
    lastX = e.clientX;
    port.setPointerCapture(pointer);
    port.focus({ preventScroll: true });
  });
  port.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointer) return;
    const dx = e.clientX - lastX;
    state.target -= (dx * TAU) / Math.max(400, state.width * 1.22);
    lastX = e.clientX;
  });
  function endDrag(e) {
    if (e.pointerId === pointer) pointer = null;
  }
  port.addEventListener("pointerup", endDrag);
  port.addEventListener("pointercancel", endDrag);
  port.addEventListener("lostpointercapture", endDrag);
  window.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k >= "1" && k <= "4" && k.length === 1) weather.choose(Number(k) - 1);
    else if (k === "d") dayNight.jump();
    else if (k === "a") autoCycle();
    else if (k === "m") ambient.toggle();
    else if (k === " " && e.target.tagName !== "BUTTON") {
      e.preventDefault();
      pause();
    } else if (k === "arrowleft" || k === "arrowright") {
      e.preventDefault();
      state.target += (k === "arrowleft" ? -1 : 1) * 0.16;
    } else if (k === "escape") {
      document.body.classList.remove("expanded");
      syncFull();
    }
  });
  let previous = performance.now(),
    request = 0;
  function frame(now) {
    const realDt = clamp((now - previous) / 1000, 0, 0.12),
      dt = state.paused ? 0 : realDt;
    previous = now;
    state.time = (state.time + dt) % 7200;
    state.angle += (state.target - state.angle) * (1 - Math.exp(-realDt * 16));
    if (Math.abs(state.angle) > TAU * 4) {
      const turns = Math.trunc(state.angle / TAU) * TAU;
      state.angle -= turns;
      state.target -= turns;
    }
    state.bob = 0.085 * Math.sin(state.time * 1.16);
    state.spin = (state.spin + dt * 0.045) % TAU;
    weather.step(dt, realDt);
    dayNight.step(dt);
    atmosphere.back();
    view.draw();
    atmosphere.front();
    $("compass").style.transform = `rotate(${-state.angle}rad)`;
    ambient.step(dt);
    request = requestAnimationFrame(frame);
  }
  request = requestAnimationFrame(frame);
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(request);
    if (document.hidden) {
      if (ambient.on) ambient.ctx.suspend();
    } else {
      if (ambient.on) ambient.ctx.resume();
      previous = performance.now();
      request = requestAnimationFrame(frame);
    }
  });
})();
