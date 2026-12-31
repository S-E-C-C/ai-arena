'use strict';
/* ------------------------------------------------------------------
 * traffic.js — 紅色雙層巴士、黑色計程車、泰晤士帆船、熱氣球與海鷗
 * ---------------------------------------------------------------- */

class Traffic {
  constructor(lib, island) {
    this.lib = lib;
    this.road = island.road;
    this.river = island.river;
    this.group = new THREE.Group();   // 跟著島一起浮動
    this.sky = new THREE.Group();     // 獨立於島之外
    this._p = {};

    const bus = this.buildBus(), L = this.road.length;
    this.vehicles = [
      { model: bus, s: 0.12, dir: 1, len: 2.5, v: 3.3 },
      { model: this.buildCab('#2a2f4a'), s: 0.24, dir: 1, len: 1.5, v: 3.8 },
      { model: this.buildCab('#2f8f6b'), s: 0.55, dir: 1, len: 1.5, v: 3.6 },
      { model: bus, s: 0.62, dir: -1, len: 2.5, v: 3.1 },
      { model: this.buildCab('#2a2f4a'), s: 0.78, dir: -1, len: 1.5, v: 3.7 },
      { model: this.buildCab('#f0b93a'), s: 0.05, dir: -1, len: 1.5, v: 3.5 },
    ].map((c) => {
      const node = new THREE.Group();
      node.rotation.order = 'YXZ';
      node.add(lib.mesh(c.model.geo), c.model.halos.build(lib));
      this.group.add(node);
      return { ...c, node, s: c.s * L, max: c.v, v: c.v };
    });

    this.boat = this.buildBoat();
    this.group.add(this.boat);
    const sBridge = this.river.nearestS(LAYOUT.towerBridge.x, LAYOUT.towerBridge.z);
    this.berths = [sBridge - 6.4, sBridge + 3.9];
    this.berth = 0; this.boatS = this.berths[0]; this.boatYaw = null; this.boatMoving = false;

    this.balloon = this.buildBalloon();
    this.birds = this.buildBirds();
    this.sky.add(this.balloon, this.birds);
  }

  /* ---- 模型 ---- */
  buildBus() {
    const b = new GeometryBuilder(), RED = '#e3342f', G = LIGHT.STREET, glass = { ...WINDOW(G, 0.05, 0.85) };
    b.box(2.3, 0.62, 0.86, 0, 0.14, 0, RED).box(2.3, 0.66, 0.86, 0, 0.8, 0, RED).box(2.32, 0.09, 0.88, 0, 0.74, 0, PALETTE.cream, { ol: 0 });
    b.box(2.16, 0.1, 0.76, 0, 1.46, 0, '#fbeee0');
    for (const z of [-1, 1]) {
      for (let i = 0; i < 5; i++) b.box(0.36, 0.3, 0.03, -0.88 + i * 0.44, 0.98, z * 0.43, '#a8d8ea', glass);
      for (let i = 0; i < 4; i++) b.box(0.36, 0.28, 0.03, -0.88 + i * 0.44, 0.4, z * 0.43, '#a8d8ea', glass);
      for (const x of [-0.7, 0.72]) b.disc(0.2, 0.12, x, 0.18, z * 0.41, '#2b2d42', { seg: 14 }).disc(0.09, 0.14, x, 0.18, z * 0.41, '#dfe4ee', { seg: 10, ol: 0 });
    }
    b.box(0.03, 0.34, 0.7, 1.15, 0.96, 0, '#a8d8ea', glass).box(0.03, 0.36, 0.7, 1.15, 0.36, 0, '#a8d8ea', glass).box(0.03, 0.3, 0.6, -1.15, 0.98, 0, '#a8d8ea', glass);
    b.box(0.04, 0.12, 0.5, 1.16, 0.76, 0, '#262b4d', { ol: 0, glow: '#ffcf5a', group: G });
    return { geo: b.build(), halos: this.headlights(1.2, 0.26, 0.3) };
  }

  buildCab(color) {
    const b = new GeometryBuilder(), glass = WINDOW(LIGHT.STREET, 0.1, 0.55);
    b.box(1.35, 0.34, 0.66, 0, 0.13, 0, color).taper(0.86, 0.62, 0.36, 0.84, -0.08, 0.47, 0, color);
    for (const z of [-1, 1]) {
      b.box(0.62, 0.2, 0.03, -0.08, 0.52, z * 0.29, '#b7dcea', glass);
      for (const x of [-0.4, 0.42]) b.disc(0.16, 0.1, x, 0.15, z * 0.31, '#23253a', { seg: 12 }).disc(0.07, 0.12, x, 0.15, z * 0.31, '#dfe4ee', { seg: 8, ol: 0 });
    }
    b.box(0.03, 0.2, 0.46, 0.32, 0.52, 0, '#b7dcea', glass);
    b.box(0.12, 0.09, 0.26, 0.02, 0.83, 0, '#ffd166', { glow: '#ffb02e', group: LIGHT.STREET, ol: 0.5 });
    return { geo: b.build(), halos: this.headlights(0.72, 0.3, 0.22) };
  }

  headlights(x, y, z) {
    const h = new HaloField(), G = LIGHT.STREET;
    return h.add(x, y, z, '#ffe2a3', 1.5, G, 0.75).add(x, y, -z, '#ffe2a3', 1.5, G, 0.75)
      .add(-x, y, z, '#ff3b2e', 0.9, G, 0.6).add(-x, y, -z, '#ff3b2e', 0.9, G, 0.6);
  }

  /** 泰晤士平底帆船：桅杆高過橋面，所以塔橋必須升起 */
  buildBoat() {
    const b = new GeometryBuilder();
    b.box(1.7, 0.36, 0.8, -0.1, 0, 0, '#3a4a78').add(Prim.taper(0.05), '#3a4a78', { p: [1.05, 0.18, 0], r: [0, 0, -Math.PI / 2], s: [0.36, 0.7, 0.8] });
    b.box(1.75, 0.08, 0.86, -0.1, 0.34, 0, '#f7ecd2').box(0.6, 0.3, 0.5, -0.5, 0.42, 0, '#d9875a').box(0.68, 0.07, 0.58, -0.5, 0.72, 0, '#fff5de');
    b.cyl(0.045, 0.06, 3.0, 0.15, 0.4, 0, '#8a5a3c', { seg: 6 });
    const sail = (pts, color) => { // 雙面帆：兩面相隔一點厚度，避免與描邊外殼 z-fighting
      const [p, q, r] = pts, back = ([x, y, z]) => [x, y, z - 0.05];
      b.add(Prim.fromPositions([...p, ...q, ...r]), color, { ol: 0 });
      b.add(Prim.fromPositions([...back(p), ...back(r), ...back(q)]), color, { ol: 0 });
    };
    sail([[0.08, 0.95, 0.02], [0.08, 3.2, 0.02], [-1.15, 1.0, 0.14]], '#c8512f');
    sail([[0.22, 1.0, 0.02], [1.25, 0.6, 0.02], [0.2, 2.9, 0.02]], '#e8743b');
    b.box(0.34, 0.2, 0.02, 0.33, 3.28, 0, '#f2b632', { ol: 0 });
    const g = new THREE.Group();
    g.add(this.lib.mesh(b.build()));
    g.add(new HaloField().add(0.15, 3.45, 0, '#ffd27a', 1.6, LIGHT.STREET, 0.7).add(-0.5, 0.7, 0.3, '#ffb257', 1.6, LIGHT.STREET, 0.5).build(this.lib));
    return g;
  }

  buildBalloon() {
    const b = new GeometryBuilder(), stripes = ['#e0413a', '#fff3dc', '#2f5fb3', '#fff3dc'].map((c) => new THREE.Color(c));
    const colorFn = (x, y, z, i) => { colorFn.tri = Math.floor(i / 3); const a = colorFn.cache[colorFn.tri]; return a || stripes[0]; };
    // 依三角形重心的經度決定條紋，邊界才會筆直
    const S = Prim.sphere(24), n = S.count / 3;
    colorFn.cache = Array.from({ length: n }, (_, t) => {
      const c = [0, 2].map((k) => S.position[t * 9 + k] + S.position[t * 9 + 3 + k] + S.position[t * 9 + 6 + k]);
      return stripes[Math.floor(MathX.mod(Math.atan2(c[1], c[0]) / TAU, 1) * 12) % 4];
    });
    b.add(S, '#ffffff', { s: [1.9, 2.1, 1.9], p: [0, 2.9, 0], colorFn, glow: '#ff8b3d', group: LIGHT.STREET, gi: 0.35 });
    b.cyl(0.95, 0.3, 0.9, 0, 0.75, 0, '#e0413a', { seg: 16, glow: '#ffb14a', group: LIGHT.STREET, gi: 0.7 });
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.beam([x * 0.24, 0.1, z * 0.24], [x * 0.26, 0.8, z * 0.26], 0.035, '#6b4a3a', { ol: 0 });
    b.box(0.62, 0.46, 0.62, 0, -0.35, 0, '#c98a4b').box(0.7, 0.1, 0.7, 0, 0.08, 0, '#8a5a3c');
    const g = new THREE.Group();
    g.add(this.lib.mesh(b.build(), { receive: false }));
    g.add(new HaloField().add(0, 0.9, 0, '#ffa040', 5, LIGHT.STREET, 0.55).build(this.lib));
    return g;
  }

  /** 海鷗：在頂點著色器中拍翅與盤旋，CPU 零成本 */
  buildBirds() {
    const n = 9, geo = new THREE.BufferGeometry();
    const tri = [[0, 0, 0.3, 0, 0, -0.25, 0.75, 0, -0.12], [0, 0, 0.3, -0.75, 0, -0.12, 0, 0, -0.25], [0.45, 0, 0.0, 0.75, 0, -0.12, 1.25, 0, -0.32], [-0.45, 0, 0.0, -1.25, 0, -0.32, -0.75, 0, -0.12]].flat();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tri), 3));
    const seeds = new Float32Array(n);
    for (let i = 0; i < n; i++) seeds[i] = i / n;
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: this.lib.uniforms, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute float aSeed; uniform float uTime; varying float vWing; varying vec3 vW;
        void main(){
          float t = uTime * (0.16 + aSeed * 0.05) + aSeed * 2.1, r = 15.0 + aSeed * 9.0 + sin(uTime * 0.3 + aSeed * 9.0) * 2.0;
          vec3 p = position; float w = abs(p.x);
          p.y += w * sin(uTime * (6.0 + aSeed * 3.0) + aSeed * 30.0 - w * 0.9) * 0.45 * (0.55 + 0.45 * sin(uTime * 0.7 + aSeed * 20.0));
          float a = t; mat2 R = mat2(cos(a), sin(a), -sin(a), cos(a));
          p.xz = R * p.xz; // 機首朝切線方向
          vec3 c = vec3(cos(t) * r, 13.0 + aSeed * 7.0 + sin(uTime * 0.6 + aSeed * 12.0) * 1.2, sin(t) * r);
          vWing = w; vec4 q = modelMatrix * vec4(p * 0.8 + c, 1.0); vW = q.xyz;
          gl_Position = projectionMatrix * viewMatrix * q;
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        uniform vec3 uCloudLit, uCloudShade; varying float vWing; varying vec3 vW;
        void main(){
          vec3 c = vWing > 1.0 ? uCloudShade * 0.4 : uCloudLit;
          gl_FragColor = vec4(ldnAtmosphere(c, vW), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) mesh.setMatrixAt(i, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  /* ---- 塔橋協作 ---- */
  isBridgeClear() {
    return this.vehicles.every((v) => Math.abs(this.offset(v.s)) > 4.6 + v.len / 2);
  }
  launchBoat() { this.berth = 1 - this.berth; this.boatMoving = true; }

  /** 相對塔橋中心的弧長差，範圍 (-L/2, L/2] */
  offset(s) {
    const L = this.road.length, d = MathX.mod(s - this.road.bridgeS, L);
    return d > L / 2 ? d - L : d;
  }

  update(dt, time, bridge) {
    this.updateVehicles(dt, time, bridge);
    this.updateBoat(dt, time);
    const a = -Math.PI / 2 + Math.sin(time * 0.06 + 4) * 1.25; // 在島的後半圈來回漂，不擋住主角
    this.balloon.position.set(Math.cos(a) * 29, 12.5 + Math.sin(time * 0.4) * 1.1, Math.sin(a) * 27);
    this.balloon.rotation.y = time * 0.12;
  }

  updateVehicles(dt, time, bridge) {
    const L = this.road.length;
    for (const v of this.vehicles) {
      // 前方可用距離：同向前車、升橋時的停止線
      let free = 1e9;
      for (const o of this.vehicles) {
        if (o === v || o.dir !== v.dir) continue;
        free = Math.min(free, MathX.mod((o.s - v.s) * v.dir, L) - (o.len + v.len) / 2 - 0.45);
      }
      if (bridge.blocked) {
        const toStop = -this.offset(v.s) * v.dir - 5.2 - v.len / 2;
        if (toStop > -0.35) free = Math.min(free, toStop);
      }
      const target = v.max * MathX.clamp(free / 2.2);
      v.v = MathX.damp(v.v, target, target < v.v ? 7 : 1.8, dt);
      v.s = MathX.mod(v.s + Math.min(v.v * dt, Math.max(0, free)) * v.dir, L);

      const p = this.road.sample(v.s, this._p), lane = 0.54 * v.dir; // 英國靠左行駛
      v.node.position.set(p.x + p.lx * lane, p.y + Math.abs(Math.sin(time * 9 + v.max * 7)) * 0.018 * (v.v / v.max), p.z + p.lz * lane);
      v.node.rotation.y = Math.atan2(-p.tz * v.dir, p.tx * v.dir);
      v.node.rotation.z = Math.asin(MathX.clamp(p.ty, -1, 1)) * v.dir;
    }
  }

  updateBoat(dt, time) {
    const goal = this.berths[this.berth], d = goal - this.boatS;
    if (this.boatMoving) {
      this.boatS += Math.sign(d) * Math.min(Math.abs(d), dt * MathX.clamp(Math.abs(d) * 1.6, 0.6, 4.6));
      if (Math.abs(goal - this.boatS) < 0.05) this.boatMoving = false;
    }
    const p = this.river.sample(this.boatS, this._p);
    // 停泊後慢慢調頭，準備下一次通過
    const dir = (this.berth === 1) === this.boatMoving ? 1 : -1;
    const want = Math.atan2(-p.tz * dir, p.tx * dir);
    if (this.boatYaw === null) this.boatYaw = want;
    const diff = MathX.mod(want - this.boatYaw + Math.PI, TAU) - Math.PI;
    this.boatYaw += diff * (1 - Math.exp(-dt * 1.6));
    this.boat.position.set(p.x, LAYOUT.waterY - 0.12 + Math.sin(time * 1.9) * 0.05, p.z);
    this.boat.rotation.set(Math.sin(time * 1.5) * 0.05, this.boatYaw, Math.sin(time * 1.2) * 0.03);
  }
}
