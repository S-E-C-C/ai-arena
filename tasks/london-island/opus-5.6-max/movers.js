/**
 * movers.js — 會自己移動的角色
 *   Traffic       雙層巴士、黑色計程車、迷你車（靠左行駛、保持車距、塔橋升起時停等）
 *   TourBoat      泰晤士河遊船（靠近塔橋時請求開橋）
 *   Balloons      熱氣球
 *   GullFlock     海鷗群（位置與振翅完全在 GPU 計算）
 *   ChimneySmoke  煙囪炊煙
 */
(function (LI) {
  'use strict';
  const { TAU, clamp01, lerp, damp, mod, smoothstep, Rand } = LI.math;
  const { GeometryBuilder, LAYOUT } = LI;
  const plane = (w, h) => new THREE.PlaneGeometry(w, h);

  /* ================================================================== *
   * 車輛造型（車頭朝 +x）
   * ================================================================== */
  const GLASS = '#3f5876';
  const CABIN = { glow: { c: '#ffe6ae', k: 0.85, d: 0.05 } };

  function wheels(b, xs, halfWidth, r) {
    for (const x of xs) for (const s of [-1, 1]) {
      b.add(new THREE.CylinderGeometry(r, r, 0.1, 12), '#23252f', { x, y: r, z: s * halfWidth, rx: Math.PI / 2, outline: 0.4 });
      b.add(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 0.11, 8), '#d6dbe3', { x, y: r, z: s * halfWidth, rx: Math.PI / 2, outline: 0, shade: 0 });
    }
  }
  function lamps(b, front, back, y, halfWidth, r = 0.045) {
    for (const s of [-1, 1]) {
      b.ball('#fff6d2', r, front, y, s * halfWidth, { seg: 7, rings: 5, outline: 0.3, glow: { c: '#fff2c0', k: 1.8, d: 0.02 } });
      b.box('#d7263d', 0.02, 0.07, 0.07, back, y - 0.03, s * halfWidth, { outline: 0, shade: 0, glow: { c: '#ff3b3b', k: 1.4, d: 0.02 } });
    }
  }

  /** 倫敦經典雙層巴士 */
  function busGeometry() {
    const b = new GeometryBuilder(), RED = '#e3262f', L = 1.78, W = 0.62;
    b.box('#2a2c38', L - 0.12, 0.12, W - 0.08, 0, 0.09, 0, { outline: 0.4 });
    b.box(RED, L, 0.46, W, 0, 0.17, 0, { shade: 0.12 });
    b.box('#fff1cf', L + 0.012, 0.055, W + 0.012, 0, 0.62, 0, { outline: 0, shade: 0 });
    b.box(RED, L - 0.05, 0.46, W - 0.02, -0.012, 0.665, 0, { shade: 0.06 });
    b.box('#f7f1e6', L - 0.16, 0.05, W - 0.1, -0.012, 1.12, 0, { outline: 0.6, shade: 0 });
    for (const s of [0, Math.PI]) b.at({ ry: s }, () => {
      const z = W / 2 + 0.004;
      for (let i = 0; i < 5; i++) b.add(plane(0.26, 0.2), GLASS, { x: -0.64 + i * 0.32, y: 0.46, z, outline: 0, shade: 0, ...CABIN });
      for (let i = 0; i < 6; i++) b.add(plane(0.225, 0.2), GLASS, { x: -0.67 + i * 0.268, y: 0.95, z: z - 0.006, outline: 0, shade: 0, ...CABIN });
      b.add(plane(1.3, 0.1), s ? '#ffd23f' : '#3aa0e0', { y: 0.755, z: z - 0.004, outline: 0, shade: 0 });
    });
    for (const [x, ry] of [[L / 2 + 0.004, Math.PI / 2], [-L / 2 - 0.004, -Math.PI / 2]]) {
      b.add(plane(0.5, 0.24), GLASS, { x, y: 0.46, ry, outline: 0, shade: 0, ...CABIN });
      b.add(plane(0.5, 0.2), GLASS, { x: x - Math.sign(x) * 0.036, y: 0.98, ry, outline: 0, shade: 0, ...CABIN });
      b.add(plane(0.4, 0.09), '#23252f', { x: x - Math.sign(x) * 0.034, y: 0.77, ry, outline: 0, shade: 0 });
      b.add(plane(0.26, 0.045), '#ffe08a', { x: x - Math.sign(x) * 0.03, y: 0.77, ry, outline: 0, shade: 0, glow: { c: '#ffd76a', k: 1, d: 0.02 } });
    }
    wheels(b, [-0.54, 0.54], W / 2 - 0.03, 0.14);
    lamps(b, L / 2, -L / 2 - 0.008, 0.27, 0.22);
    return b.build();
  }

  /** 計程車 / 迷你車共用車體 */
  function carGeometry(body, roof, taxi) {
    const b = new GeometryBuilder(), L = taxi ? 1.06 : 0.88, W = 0.47, c = taxi ? -0.1 : -0.06, w = taxi ? 0.66 : 0.52;
    b.box(body, L, 0.22, W, 0, 0.1, 0, { shade: 0.14 });
    b.hip(body, w * 0.82, w, 0.26, c, 0.31, 0, { sz: (W - 0.03) / w });
    b.box(roof, w * 0.8, 0.045, W * 0.76, c, 0.56, 0, { outline: 0.6, shade: 0 });
    for (const s of [0, Math.PI]) b.at({ x: c, ry: s }, () => {
      for (const x of [-0.13, 0.13]) b.add(plane(w * 0.33, 0.15), GLASS, { x, y: 0.45, z: W / 2 - 0.028, rx: -0.2, outline: 0, shade: 0, ...CABIN });
      b.add(plane(W * 0.72, 0.15), GLASS, { x: w * 0.466, y: 0.45, ry: Math.PI / 2, rx: 0, outline: 0, shade: 0, ...CABIN });
    });
    if (taxi) b.box('#ffb52e', 0.07, 0.07, 0.2, c, 0.6, 0, { outline: 0.4, glow: { c: '#ffb52e', k: 1.5, d: 0.02 } });
    else for (const z of [-0.06, 0.06]) b.box('#fffaf0', 0.24, 0.012, 0.05, L / 2 - 0.13, 0.318, z, { outline: 0, shade: 0 });
    b.box('#c9ced8', 0.02, 0.09, 0.2, L / 2 + 0.002, 0.15, 0, { outline: 0, shade: 0 });
    wheels(b, [-L * 0.3, L * 0.31], W / 2 - 0.02, 0.105);
    lamps(b, L / 2, -L / 2 - 0.008, 0.24, 0.16, 0.038);
    return b.build();
  }

  /* ================================================================== *
   * 車流
   * ================================================================== */
  class Traffic {
    constructor(ctx) {
      this.ctx = ctx;
      const { island, toon } = ctx;
      const kinds = [
        { geometry: busGeometry(), len: 1.8, cruise: 1.55, spots: [[0.17, 1], [0.66, 1], [0.42, -1]] },
        { geometry: carGeometry('#23242d', '#2f313d', true), len: 1.06, cruise: 1.95, spots: [[0.3, 1], [0.84, -1]] },
        { geometry: carGeometry('#2f8f6b', '#fffaf0', false), len: 0.88, cruise: 2.1, spots: [[0.9, 1], [0.12, -1]] },
        { geometry: carGeometry('#f2c12e', '#fffaf0', false), len: 0.88, cruise: 2.0, spots: [[0.62, -1]] },
      ];
      this.vehicles = [];
      this.meshes = kinds.map((k, i) => {
        const mesh = toon.instanced(k.geometry, k.spots.length, { name: 'vehicles' + i, glow: true, snow: 0.25 });
        island.group.add(mesh);
        k.spots.forEach(([u, dir], slot) => this.vehicles.push({ mesh, slot, dir, len: k.len, cruise: k.cruise, speed: k.cruise, s: u * island.roadLength }));
        return mesh;
      });

      // 頭燈光暈：同一個 GlowField，逐幀改寫位置
      this.beams = new LI.GlowField(ctx, island.group);
      for (const v of this.vehicles) { this.beams.add(0, 0, 0, '#fff0c0', v.len > 1.5 ? 1.9 : 1.4, 0.02, 0.7); this.beams.add(0, 0, 0, '#ff4a4a', 0.9, 0.02, 0.6); }
      this.beams.build();
      this.dummy = new THREE.Object3D();
      this.p = {};
    }

    /** 依弧長取得道路位置（預先取樣 + 線性內插，不必每幀重算樣條） */
    sample(s, out) {
      const a = this.ctx.island.roadSamples, n = a.length;
      const f = mod(s / this.ctx.island.roadLength, 1) * n, i = Math.floor(f) % n, j = (i + 1) % n, k = f - Math.floor(f);
      for (const key of ['x', 'y', 'z', 'nx', 'nz']) out[key] = lerp(a[i][key], a[j][key], k);
      return out;
    }

    /** 橋面淨空才能升起 */
    get bridgeClear() {
      const { enter, exit } = this.ctx.island.bridgeSpan;
      return this.vehicles.every((v) => v.s + v.len / 2 < enter || v.s - v.len / 2 > exit);
    }

    /** @param {boolean} bridgeClosed 塔橋是否禁止通行（升起中） */
    update(dt, bridgeClosed, lights) {
      const { island } = this.ctx, L = island.roadLength, span = island.bridgeSpan;
      for (const v of this.vehicles) {
        let limit = v.cruise;
        // 跟車：與同向前車保持距離
        for (const o of this.vehicles) {
          if (o === v || o.dir !== v.dir) continue;
          const gap = mod((o.s - v.s) * v.dir, L) - (o.len + v.len) / 2;
          if (gap < 2.4) limit = Math.min(limit, Math.max(0, gap - 0.45) * 1.1);
        }
        // 塔橋停止線
        if (bridgeClosed) {
          const line = v.dir > 0 ? span.enter - 0.5 - v.len / 2 : span.exit + 0.5 + v.len / 2;
          const d = mod((line - v.s) * v.dir, L);
          if (d < 3.2) limit = Math.min(limit, Math.max(0, d - 0.05) * 1.2);
        }
        v.speed = damp(v.speed, limit, limit < v.speed ? 7 : 1.5, dt);
        v.s = mod(v.s + v.speed * v.dir * dt, L);
      }
      this.place(lights);
    }

    place(lights) {
      const d = this.dummy, p = this.p;
      const beam = this.beams.mesh.geometry.attributes.aOffset;
      this.vehicles.forEach((v, i) => {
        // 前後各取一點決定俯仰，上下橋時車身會跟著坡度傾斜
        const front = this.sample(v.s + v.dir * 0.4, p), fy = front.y;
        const back = this.sample(v.s - v.dir * 0.4, p), by = back.y;
        const m = this.sample(v.s, p);
        const side = 0.36 * v.dir;                       // 靠左行駛
        const x = m.x + m.nx * side, z = m.z + m.nz * side, y = m.y + 0.02;
        const tx = -m.nz * v.dir, tz = m.nx * v.dir;      // 行進方向
        d.position.set(x, y, z);
        d.rotation.set(0, Math.atan2(-tz, tx), Math.atan2(fy - by, 0.8), 'YZX');
        d.updateMatrix();
        v.mesh.setMatrixAt(v.slot, d.matrix);
        const h = v.len / 2 + 0.06;
        beam.setXYZ(i * 2, x + tx * h, y + 0.27, z + tz * h);
        beam.setXYZ(i * 2 + 1, x - tx * h, y + 0.26, z - tz * h);
      });
      for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
      beam.needsUpdate = true;
      this.beams.mesh.visible = lights > 0.01;
    }
  }

  /* ================================================================== *
   * 遊船
   * ================================================================== */
  class TourBoat {
    constructor(ctx) {
      this.ctx = ctx;
      this.group = new THREE.Group();
      this.group.name = 'TourBoat';
      ctx.island.group.add(this.group);
      this.group.add(ctx.toon.mesh(this.build(), { name: 'boat', glow: true, snow: 0.8 }));

      // 船尾 V 形尾流
      this.wake = { value: 0 };
      const g = plane(3.4, 1.9);
      g.rotateX(-Math.PI / 2);
      const material = new THREE.ShaderMaterial({
        name: 'Wake', transparent: true, depthWrite: false,
        uniforms: ctx.toon.atmosphereUniforms({ uFoam: ctx.island.waterUniforms.uFoam, uPower: this.wake }),
        vertexShader: /* glsl */ `
          varying vec2 vP;
          varying vec3 vWPos;
          void main() {
            vP = vec2( position.x / 3.4 + 0.5, position.z / 0.95 );
            vec4 w = modelMatrix * vec4( position, 1.0 );
            vWPos = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: LI.GLSL.noise + LI.GLSL.atmosphere + /* glsl */ `
          varying vec2 vP;
          varying vec3 vWPos;
          uniform vec3 uFoam;
          uniform float uPower;
          void main() {
            float back = 1.0 - vP.x;                       // 0 = 船頭、1 = 尾端
            float arm = abs( abs( vP.y ) - ( 0.3 + back * 0.55 ) );
            float n = liNoise( vec2( vP.x * 9.0 + uTime * 2.4, vP.y * 5.0 ) );
            float v = 1.0 - smoothstep( 0.03, 0.12, arm + ( n - 0.5 ) * 0.1 );
            float churn = ( 1.0 - smoothstep( 0.1, 0.36, abs( vP.y ) ) ) * smoothstep( 0.42, 0.55, back ) * step( 0.48, n );
            float a = max( v * 0.85, churn * 0.8 ) * ( 1.0 - smoothstep( 0.45, 1.0, back ) ) * smoothstep( 0.02, 0.2, back );
            gl_FragColor = vec4( liAtmosphere( uFoam, vWPos ), a * uPower );
          }`,
      });
      const wake = new THREE.Mesh(g, material);
      wake.position.set(-0.75, 0.07, 0);
      wake.renderOrder = 1;
      this.group.add(wake);

      this.glow = new LI.GlowField(ctx, this.group);
      for (let i = 0; i < 5; i++) this.glow.add(-0.8 + i * 0.36, 0.72, 0, ['#ffd58a', '#ff9d6b', '#ffe9a8'][i % 3], 0.95, 0.05 + i * 0.05, 0.36);
      this.glow.add(1.28, 0.4, 0, '#fff0c0', 1.4, 0.05, 0.5);
      this.glow.build();

      this.length = ctx.island.riverCurve.getLength();
      this.phase = 0.3;       // 0..1 走完一趟來回
      this.from = 0.16;       // 河道參數：上游折返點
      this.to = 0.812;        // 下游折返點（塔橋外、瀑布前）
    }

    build() {
      const b = new GeometryBuilder(), WHITE = '#fffdf6', BLUE = '#2768b0', RED = '#e3262f';
      const outline = (k) => {
        const s = new THREE.Shape();
        s.moveTo(-1.2 * k, -0.4 * k); s.lineTo(0.6 * k, -0.4 * k);
        s.quadraticCurveTo(1.15 * k, -0.34 * k, 1.42 * k, 0);
        s.quadraticCurveTo(1.15 * k, 0.34 * k, 0.6 * k, 0.4 * k);
        s.lineTo(-1.2 * k, 0.4 * k); s.lineTo(-1.2 * k, -0.4 * k);
        return s;
      };
      const slab = (k, h) => new THREE.ExtrudeGeometry(outline(k), { depth: h, bevelEnabled: false, curveSegments: 5 });
      b.add(slab(0.94, 0.2), BLUE, { y: -0.12, rx: -Math.PI / 2, shade: 0.2 });
      b.add(slab(1, 0.12), WHITE, { y: 0.08, rx: -Math.PI / 2, shade: 0 });
      b.add(slab(1.01, 0.035), RED, { y: 0.1, rx: -Math.PI / 2, outline: 0, shade: 0 });
      b.box('#d8b27c', 1.9, 0.02, 0.7, -0.2, 0.2, 0, { outline: 0, shade: 0 });
      // 玻璃客艙
      b.box('#9fd6ee', 1.5, 0.3, 0.58, -0.24, 0.21, 0, { shade: 0.05, glow: { c: '#ffe0a0', k: 0.95, d: 0.06 } });
      for (let i = 0; i <= 5; i++) for (const s of [-1, 1]) b.box(WHITE, 0.04, 0.3, 0.03, -0.96 + i * 0.29, 0.21, s * 0.295, { outline: 0, shade: 0 });
      b.box(WHITE, 1.66, 0.07, 0.68, -0.24, 0.5, 0, { outline: 0.7 });
      b.box(BLUE, 0.5, 0.05, 0.4, 0.2, 0.57, 0, { outline: 0.5 });
      for (const [x, s] of [[-0.8, 1], [-0.1, 1], [-0.8, -1], [-0.1, -1]]) b.add(new THREE.TorusGeometry(0.085, 0.03, 5, 12), '#ff6b3d', { x, y: 0.12, z: s * 0.415, outline: 0.3, shade: 0 });
      b.cyl('#e9edf2', 0.016, 0.02, 0.44, 5, -1.06, 0.2, 0, { outline: 0.3 });
      b.add(plane(0.26, 0.15), RED, { x: -1.2, y: 0.55, z: 0.003, outline: 0 });
      b.add(plane(0.26, 0.15), RED, { x: -1.2, y: 0.55, z: -0.003, ry: Math.PI, outline: 0 });
      return b.build();
    }

    /** 等加速 → 等速 → 等減速的位移曲線，v 為相對速度 */
    static cruise(t) {
      const a = 0.12, v = 1 / (1 - a);
      if (t < a) return [(v * t * t) / (2 * a), t / a];
      if (t > 1 - a) return [1 - (v * (1 - t) * (1 - t)) / (2 * a), (1 - t) / a];
      return [v * (t - a / 2), 1];
    }

    /**
     * 一趟 64 秒：順流 27 s → 掉頭 5 s → 逆流 27 s → 掉頭 5 s
     * @returns {boolean} 是否需要塔橋升起
     */
    update(dt, bridge, time) {
      const T = [27, 5, 27, 5], total = 64;
      // 接近時提早請求開橋，通過後（或在橋外掉頭時）就放行車流
      const wants = this.near ? this.near < (this.approaching ? 5.2 : 1.9) : false;
      // 橋還沒打開就先在橋前等
      const hold = this.near && this.near < 3.1 && this.approaching && bridge.open < 0.72;
      if (!hold) this.phase = mod(this.phase + dt / total, 1);

      let t = this.phase * total, leg = 0;
      while (t > T[leg]) { t -= T[leg]; leg++; }
      const k = t / T[leg];
      let e = leg === 1 ? 1 : 0, heading = 0, speed = 0;
      if (leg === 0) [e, speed] = TourBoat.cruise(k);
      if (leg === 1) heading = smoothstep(0, 1, k);
      if (leg === 2) { [e, speed] = TourBoat.cruise(k); e = 1 - e; heading = 1; }
      if (leg === 3) heading = 1 + smoothstep(0, 1, k);

      const u = lerp(this.from, this.to, e), r = this.ctx.island.riverAt(u);
      const side = 0.12 * Math.sin(u * 30);
      const g = this.group;
      g.position.set(r.x + r.nx * side, LI.CONFIG.WATER_Y + 0.05 + Math.sin(time * 1.6) * 0.02, r.z + r.nz * side);
      g.rotation.set(Math.sin(time * 1.25) * 0.035, Math.atan2(-r.tz, r.tx) + heading * Math.PI, Math.sin(time * 1.7 + 1) * 0.018, 'YXZ');
      this.wake.value = damp(this.wake.value, hold ? 0 : speed, 3, dt);

      const d = (u - LAYOUT.towerBridge.u) * this.length;
      this.near = Math.abs(d) + 1e-3;
      this.approaching = leg === 0 ? d < 0 : leg === 2 ? d > 0 : false;
      return wants;
    }
  }

  /* ================================================================== *
   * 熱氣球
   * ================================================================== */
  class Balloons {
    constructor(ctx) {
      this.items = [
        { colors: ['#e0263a', '#fffaf0', '#2456a8', '#fffaf0'], a: -0.62, r: 1.04, y: 11.6, s: 1.05, v: 0.013, p: 0 },
        { colors: ['#ffc93c', '#ff8a3d', '#ff5d73', '#ff8a3d'], a: -2.55, r: 1.12, y: 8.4, s: 0.86, v: 0.017, p: 2.1 },
        { colors: ['#38bfa7', '#fffaf0', '#ffd23f', '#fffaf0'], a: 0.5, r: 1.3, y: -7.4, s: 0.8, v: 0.011, p: 4.0 }, // 正從島下升起，不會擋到地標
      ].map((o) => {
        const group = new THREE.Group();
        group.name = 'Balloon';
        group.scale.setScalar(o.s);
        group.add(ctx.toon.mesh(Balloons.build(o.colors), { name: 'balloon', glow: true, snow: 0.35 }));
        const halo = new LI.GlowField(ctx, group);
        halo.add(0, 1.3, 0, '#ffb45e', 6.4, 0.05, 0.5);
        halo.add(0, 0.32, 0, '#ffe08a', 1.5, 0.05, 0.9);
        halo.build();
        ctx.scene.add(group);
        return { ...o, group };
      });
    }

    static build(colors) {
      const b = new GeometryBuilder();
      const profile = [[0.4, 0.55], [0.72, 1.0], [1.24, 1.72], [1.66, 2.5], [1.84, 3.25], [1.74, 3.95], [1.32, 4.55], [0.68, 4.92], [0.001, 5.02]].map(([x, y]) => new THREE.Vector2(x, y));
      const n = 16;
      for (let i = 0; i < n; i++) {
        b.add(new THREE.LatheGeometry(profile, 2, (i / n) * TAU, TAU / n), colors[i % colors.length], {
          shade: 0.12, uplight: { c: '#ffb45e', from: 1.15, to: 0.16, d: 0.05 },
        });
      }
      // 花邊裙帶、吊索、藤籃
      for (let i = 0; i < n; i++) b.at({ ry: (i / n) * TAU }, () => b.add(new THREE.CircleGeometry(0.17, 8, Math.PI, Math.PI), colors[(i + 2) % 4], { y: 2.52, z: 1.7, rx: -0.3, outline: 0, shade: 0, uplight: { c: '#ffb45e', from: 0.8, to: 0.8, d: 0.05 } }));
      for (const x of [-1, 1]) for (const z of [-1, 1]) b.rod('#8a6a4c', [x * 0.22, 0.05, z * 0.22], [x * 0.3, 0.62, z * 0.3], 0.018, 4, { outline: 0.2 });
      b.box('#b97b45', 0.52, 0.4, 0.52, 0, -0.34, 0, { shade: 0.25 });
      b.box('#d99c5e', 0.6, 0.08, 0.6, 0, 0.03, 0, { outline: 0.6 });
      b.box('#8a5a3d', 0.54, 0.05, 0.54, 0, -0.2, 0, { outline: 0 });
      b.cone('#ffd76a', 0.09, 0.34, 7, 0, 0.3, 0, { outline: 0, glow: { c: '#ffb52e', k: 1.6, d: 0.02 } });
      return b.build();
    }

    update(time, wind) {
      for (const o of this.items) {
        const a = o.a + time * o.v;
        o.group.position.set(Math.cos(a) * LI.CONFIG.ISLAND_RX * o.r, o.y + Math.sin(time * 0.32 + o.p) * 0.9, Math.sin(a) * LI.CONFIG.ISLAND_RZ * o.r);
        o.group.rotation.set(Math.sin(time * 0.5 + o.p) * 0.03, time * 0.05 + o.p, Math.sin(time * 0.43 + o.p) * (0.03 + wind * 0.03));
      }
    }
  }

  /* ================================================================== *
   * 海鷗群：每隻鳥 8 個三角形，飛行路徑與振翅都在頂點著色器中
   * ================================================================== */
  class GullFlock {
    constructor(ctx) {
      const rng = new Rand(61);
      // 局部座標：+x 為前方；第 4 個分量 = 翼展位置（0 = 身體、±1 = 翼尖）
      const T = [
        [0.34, 0, 0, 0], [-0.05, 0.02, -0.07, 0], [-0.05, 0.02, 0.07, 0],
        [-0.05, 0.02, 0.07, 0], [-0.05, 0.02, -0.07, 0], [-0.36, 0.01, 0, 0],
        [0.12, 0, 0.05, 0.1], [-0.1, 0, 0.05, 0.1], [0.02, 0, 0.42, 0.6],
        [-0.1, 0, 0.05, 0.1], [-0.12, 0, 0.42, 0.6], [0.02, 0, 0.42, 0.6],
        [0.02, 0, 0.42, 0.6], [-0.12, 0, 0.42, 0.6], [-0.22, 0, 0.82, 1],
        [0.12, 0, -0.05, -0.1], [0.02, 0, -0.42, -0.6], [-0.1, 0, -0.05, -0.1],
        [-0.1, 0, -0.05, -0.1], [0.02, 0, -0.42, -0.6], [-0.12, 0, -0.42, -0.6],
        [0.02, 0, -0.42, -0.6], [-0.22, 0, -0.82, -1], [-0.12, 0, -0.42, -0.6],
      ];
      const n = 13, path = new Float32Array(n * 4), motion = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const flock = i < 8;
        path.set(flock ? [6 + rng.range(-2.4, 2.4), 10.6 + rng.range(-1.2, 1.2), 12.5 + rng.range(-1.6, 1.6), rng.range(0, 0.9)] : [-7 + rng.range(-5, 5), rng.range(5, 13), rng.range(8, 17), rng.range(0, TAU)], i * 4);
        motion.set([flock ? 0.2 : -rng.range(0.14, 0.24), rng.range(7, 10), rng.range(0, TAU), rng.range(0.75, 1.05)], i * 4);
      }
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(T.flatMap((v) => v.slice(0, 3)), 3));
      g.setAttribute('aSpan', new THREE.Float32BufferAttribute(T.map((v) => v[3]), 1));
      g.setAttribute('aPath', new THREE.InstancedBufferAttribute(path, 4));
      g.setAttribute('aMotion', new THREE.InstancedBufferAttribute(motion, 4));
      g.instanceCount = n;
      this.uniforms = ctx.toon.atmosphereUniforms({ uBody: { value: new THREE.Vector3(1, 1, 1) }, uTip: ctx.toon.uniforms.uInk });
      const material = new THREE.ShaderMaterial({
        name: 'Gulls', side: THREE.DoubleSide, uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute float aSpan;
          attribute vec4 aPath;    // 圓心 x、高度、半徑、起始角
          attribute vec4 aMotion;  // 角速度、振翅頻率、相位、大小
          uniform float uTimeV;
          varying float vSpan;
          varying vec3 vWPos;
          void main() {
            float a = aPath.w + uTimeV * aMotion.x;
            float dir = sign( aMotion.x );
            // 振翅幾下之後滑翔一段
            float glide = smoothstep( -0.2, 0.5, sin( uTimeV * 0.7 + aMotion.z ) );
            float flap = sin( uTimeV * aMotion.y + aMotion.z ) * mix( 0.12, 0.75, glide ) + 0.18;
            vec3 p = position;
            float s = abs( aSpan );
            p.y += flap * s * 0.52 + flap * max( s - 0.6, 0.0 ) * 0.3;
            p.z *= 1.0 - 0.16 * abs( flap ) * s;
            // 轉彎時向內側傾斜
            float bank = 0.38 * dir;
            p.yz = mat2( cos( bank ), sin( bank ), - sin( bank ), cos( bank ) ) * p.yz;
            p *= aMotion.w;
            // 切線方向
            vec2 f = vec2( - sin( a ), cos( a ) ) * dir;
            vec3 w = vec3( f.x * p.x - f.y * p.z, p.y, f.y * p.x + f.x * p.z );
            w += vec3( aPath.x + cos( a ) * aPath.z, aPath.y + sin( uTimeV * 0.6 + aMotion.z ) * 0.7, sin( a ) * aPath.z );
            vSpan = s;
            vWPos = w;
            gl_Position = projectionMatrix * viewMatrix * vec4( w, 1.0 );
          }`,
        fragmentShader: LI.GLSL.noise + LI.GLSL.atmosphere + /* glsl */ `
          varying float vSpan;
          varying vec3 vWPos;
          uniform vec3 uBody;
          uniform vec3 uTip;
          void main() {
            gl_FragColor = vec4( liAtmosphere( mix( uBody, uTip, step( 0.84, vSpan ) ), vWPos ), 1.0 );
          }`,
      });
      material.uniforms.uTimeV = ctx.toon.uniforms.uTimeV;
      this.mesh = new THREE.Mesh(g, material);
      this.mesh.name = 'Gulls';
      this.mesh.frustumCulled = false;
      ctx.scene.add(this.mesh);
    }
    update(daylight) {
      const k = lerp(0.42, 1, clamp01(daylight));
      this.uniforms.uBody.value.set(k, k, lerp(0.58, 1, clamp01(daylight)));
    }
  }

  /* ================================================================== */
  class ChimneySmoke {
    constructor(ctx, chimneys) {
      const rng = new Rand(12), puffs = [];
      chimneys.forEach(([x, y, z], i) => {
        if (i % 2) return;
        for (let k = 0; k < 4; k++) puffs.push({ from: [x, y, z], move: [rng.range(0.5, 1.0), rng.range(1.9, 2.7), rng.range(-0.4, 0.2)], size: rng.range(0.9, 1.35), period: 5.2, seed: k / 4 + i * 0.13, alpha: 1 });
      });
      this.color = { value: new THREE.Vector3(1, 1, 1) };
      this.field = new LI.PuffField(ctx, 'ChimneySmoke', puffs, { opacity: 0.4, color: this.color, renderOrder: 9, soft: 0.5 });
      ctx.island.group.add(this.field.mesh);
    }
    /** 天冷時炊煙較濃；顏色在晨霧色與白色之間，夜裡自然變暗 */
    update(mist, cold) {
      this.color.value.copy(mist).multiplyScalar(0.92);
      this.field.opacity = lerp(0.22, 0.6, cold);
    }
  }

  Object.assign(LI, { Traffic, TourBoat, Balloons, GullFlock, ChimneySmoke });
})(window.LondonIsland);
