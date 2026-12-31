/**
 * ambience.js — 讓島「活起來」的元件
 * ---------------------------------------------------------------------------
 * LampSystem   全島燈具的登記與控制（PointLight + 光暈看板）
 * SkyTrain     環島飛行的銀河新幹線
 * SkyLanterns  入夜後升空的天燈（物件池）
 * Cranes       白天盤旋的鶴群
 */
(function (TI) {
  'use strict';

  const { TAU, lerp, smoothstep, createRandom } = TI.math;

  /* ------------------------------------------------------------------ 燈光控制 */

  /**
   * 地標在建構時呼叫 halo() / light() 登記燈具，全部建完後由 build() 一次生成。
   *
   * 效能重點：
   *  - 光暈是 InstancedMesh 看板，上百盞燈只有 1 個 draw call。
   *  - PointLight 白天只把 intensity 設為 0，而不是切 visible：
   *    光源數量是 shader 的編譯參數，切換 visible 會觸發全場景材質重新編譯，造成明顯卡頓。
   */
  class LampSystem {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'Lamps';
      this._halos = [];
      this._lights = [];
    }

    /**
     * @param {THREE.Vector3} position 島嶼座標
     * @param {number} size 光暈直徑（世界單位）
     * @param {object} [o] seed：點燈順序 0..1；power：亮度；blink：1 = 閃爍警示燈
     */
    halo(position, color, size, { seed = 0, power = 1, blink = 0 } = {}) {
      this._halos.push({ position, color, size, seed, power, blink });
    }

    /** @param {number} intensity 燭光（candela），依距離平方衰減 */
    light(position, color, intensity, distance, seed = 0) {
      const light = new THREE.PointLight(color, 0, distance, 2);
      light.position.copy(position);
      this.group.add(light);
      this._lights.push({ light, intensity, seed, phase: this._lights.length * 1.7 });
    }

    build() {
      const n = this._halos.length;
      const params = new Float32Array(n * 4);
      const tint = new Float32Array(n * 3);
      const geometry = new THREE.PlaneGeometry(2, 2);
      this.uniforms = { uTime: { value: 0 }, uLamp: { value: 0 }, uLampGain: { value: 1 } };
      const material = new THREE.ShaderMaterial({
        name: 'LampHalo',
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute vec4 aHalo; // 直徑、點燈順序、亮度、是否閃爍
          attribute vec3 aTint;
          uniform float uTime, uLamp, uLampGain;
          varying vec2 vP;
          varying vec3 vTint;
          void main() {
            // 與 toon.js 的窗戶使用同一條點燈曲線，燈具本體與光暈才會同時亮
            float on = smoothstep(aHalo.y * 0.72, aHalo.y * 0.72 + 0.28, uLamp);
            float flicker = 0.93 + 0.07 * sin(uTime * 6.0 + aHalo.y * 90.0);
            float blink = mix(flicker, 0.15 + 0.85 * smoothstep(0.2, 0.6, sin(uTime * 3.6)), aHalo.w);
            vTint = aTint * aHalo.z * on * blink * uLampGain;
            vP = position.xy;
            vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            mv.xyz += normalize(-mv.xyz) * min(aHalo.x * 0.4, 0.7); // 往鏡頭推一點，避免被燈具切掉一半
            mv.xy += position.xy * aHalo.x * 0.5 * step(0.001, on);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vP;
          varying vec3 vTint;
          void main() {
            float r = length(vP);
            if (r > 1.0) discard;
            float core = pow(1.0 - r, 3.2);
            float wide = pow(1.0 - r, 1.6) * 0.28;
            gl_FragColor = vec4(vTint * (core + wide), 1.0);
          }`,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, n);
      const m = new THREE.Matrix4();
      const c = new THREE.Color();
      this._halos.forEach((h, i) => {
        mesh.setMatrixAt(i, m.makeTranslation(h.position.x, h.position.y, h.position.z));
        params.set([h.size, h.seed, h.power, h.blink], i * 4);
        c.set(h.color).toArray(tint, i * 3);
      });
      geometry.setAttribute('aHalo', new THREE.InstancedBufferAttribute(params, 4));
      geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
      mesh.name = 'LampHalos';
      mesh.frustumCulled = false;
      mesh.renderOrder = 20;
      this._mesh = mesh;
      this.group.add(mesh);
      this._halos = null;
      return this.group;
    }

    /** 每幀依 cycle.lamp（0..1）決定每盞燈的亮度 */
    update({ time, cycle }) {
      const { lamp, lampGain } = cycle;
      this.uniforms.uTime.value = time;
      this.uniforms.uLamp.value = lamp;
      this.uniforms.uLampGain.value = lampGain;
      this._mesh.visible = lamp > 0.001;
      for (const l of this._lights) {
        const on = smoothstep(l.seed * 0.72, l.seed * 0.72 + 0.28, lamp);
        l.light.intensity = l.intensity * on * lampGain * (0.96 + 0.04 * Math.sin(time * 5.3 + l.phase));
      }
    }
  }

  /* ------------------------------------------------------------------ 銀河新幹線 */

  class SkyTrain {
    constructor(ctx) {
      this.group = new THREE.Group();
      this.group.name = 'SkyTrain';
      this.group.rotation.set(0.17, 0, -0.07); // 軌道傾斜，前低後高，像土星環一樣繞島
      this.group.position.y = -0.6;
      this.radius = 14.9;
      this.cars = 7;
      this.angle = 2.2;

      this.group.add(this._createRail(ctx));
      this._nose = ctx.toon.mesh(this._carGeometry(true), { name: 'TrainNose', instances: 2, receive: false });
      this._body = ctx.toon.mesh(this._carGeometry(false), { name: 'TrainBody', instances: this.cars - 2, receive: false });
      for (const mesh of [this._nose, this._body]) {
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(mesh);
      }
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._e = new THREE.Euler();
      this._s = new THREE.Vector3(1, 1, 1);
    }

    /** 由一節節發光枕木組成的軌道 */
    _createRail(ctx) {
      const b = new TI.GeometryBuilder(41);
      const N = 104;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        b.within({ at: [Math.cos(a) * this.radius, -0.34, Math.sin(a) * this.radius], rot: [0, -a, 0] }, () => {
          b.add(new THREE.BoxGeometry(0.62, 0.05, 0.13), { color: '#fff4dc', glow: '#ffcf7e', power: 0.95, seed: (i % 26) / 40 });
          for (const s of [-1, 1]) b.add(new THREE.BoxGeometry(0.05, 0.05, (TAU * this.radius) / N + 0.02), { at: [s * 0.2, 0.05, 0], color: '#c9d6ea', glow: '#8fb4ff', power: 0.4, seed: 0.3 });
        });
      }
      return ctx.toon.mesh(b, { name: 'TrainRail', cast: false, receive: false, outline: false });
    }

    /** 車廂沿 +Z 前進；nose = true 時前端收成鴨嘴流線 */
    _carGeometry(nose) {
      const b = new TI.GeometryBuilder(nose ? 43 : 42);
      const L = 1.55;
      const body = new THREE.BoxGeometry(0.56, 0.56, L, 4, 4, 10);
      const p = body.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i) / 0.28;
        let y = p.getY(i) / 0.28;
        const z = p.getZ(i) / (L / 2);
        // 方塊 → 圓角截面
        const k = 1 / Math.pow(Math.pow(Math.abs(x), 5) + Math.pow(Math.abs(y), 5), 0.2);
        const m = Math.max(Math.abs(x), Math.abs(y)) * k;
        x *= m;
        y *= m;
        let taper = 1;
        let drop = 0;
        if (nose && z > -0.15) {
          const t = (z + 0.15) / 1.15;
          taper = 1 - 0.62 * t * t;
          drop = y > -0.4 ? (y + 0.4) * 0.62 * t * t : 0;
        }
        p.setXYZ(i, x * 0.28 * taper, (y - drop) * 0.28, z * (L / 2));
      }
      b.add(body, {
        color: (x, y, z) => {
          if (y < -0.15) return '#5c74b8';
          if (y < -0.075 && y > -0.13) return '#2f6fd0';
          if (nose && z > 0.18 && z < 0.44 && y > 0.05) return '#2b3550';
          return '#ffffff';
        },
      });
      const panes = nose ? 2 : 4;
      for (const s of [-1, 1]) {
        for (let i = 0; i < panes; i++) {
          b.add(new THREE.PlaneGeometry(0.2, 0.15), {
            at: [s * 0.284, 0.06, nose ? -0.55 + i * 0.3 : (i - 1.5) * 0.33], rot: [0, (s * Math.PI) / 2, 0],
            color: '#4b6a92', glow: '#ffe0a0', power: 1.9, seed: 0.1,
          });
        }
      }
      if (nose) b.add(new THREE.BoxGeometry(0.16, 0.05, 0.03), { at: [0, -0.08, L / 2], color: '#fff6da', glow: '#fff2c8', power: 4, seed: 0 });
      return b;
    }

    update({ dt, time }) {
      this.angle = (this.angle + dt * 0.15) % TAU;
      const spacing = 1.66 / this.radius;
      for (let i = 0; i < this.cars; i++) {
        const tail = i === this.cars - 1;
        const a = this.angle - i * spacing;
        this._p.set(Math.cos(a) * this.radius, Math.sin(time * 1.3 - i * 0.5) * 0.035, Math.sin(a) * this.radius);
        // 切線方向：d/da (cos a, sin a) = (-sin a, cos a)；車尾的車頭反向
        const heading = Math.atan2(-Math.sin(a), Math.cos(a)) + (tail ? Math.PI : 0);
        this._q.setFromEuler(this._e.set(0, heading, 0));
        this._m.compose(this._p, this._q, this._s);
        if (i === 0) this._nose.setMatrixAt(0, this._m);
        else if (tail) this._nose.setMatrixAt(1, this._m);
        else this._body.setMatrixAt(i - 1, this._m);
      }
      this._nose.instanceMatrix.needsUpdate = true;
      this._body.instanceMatrix.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------------ 天燈 */

  /** 固定數量的物件池：升到頂或天亮就回收到海面下方，下一輪重新放飛 */
  class SkyLanterns {
    constructor(count = 34) {
      this.count = count;
      this._rnd = createRandom(2024);
      const b = new TI.GeometryBuilder(12);
      const profile = [[0.13, -0.22], [0.2, -0.05], [0.21, 0.12], [0.15, 0.24], [0.02, 0.27]].map(([x, y]) => new THREE.Vector2(x, y));
      b.add(new THREE.LatheGeometry(profile, 8), { color: '#ffb45c', top: '#ff7a3a' });
      const geometry = b.build();
      this.uniforms = { uAlpha: { value: 0 } };
      this.mesh = new THREE.InstancedMesh(
        geometry,
        new THREE.ShaderMaterial({
          name: 'SkyLantern',
          uniforms: this.uniforms,
          vertexColors: true,
          vertexShader: /* glsl */ `
            varying vec3 vCol;
            void main() {
              vCol = color * mix(2.5, 0.95, smoothstep(-0.2, 0.26, position.y)); // 底部靠近火焰最亮
              gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            }`,
          fragmentShader: /* glsl */ `
            uniform float uAlpha;
            varying vec3 vCol;
            void main() { gl_FragColor = vec4(vCol * uAlpha, 1.0); }`,
        }),
        count
      );
      this.mesh.name = 'SkyLanterns';
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.items = [];
      for (let i = 0; i < count; i++) this.items.push(this._launch({}, true));
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._e = new THREE.Euler();
      this._s = new THREE.Vector3();
    }

    _launch(item, anywhere = false) {
      const r = this._rnd;
      item.angle = r() * TAU;
      item.radius = r.range(11, 27);
      item.y = anywhere ? r.range(-8, 15) : r.range(-11, -5);
      item.rise = r.range(0.55, 1.15);
      item.drift = r.range(-0.03, 0.03);
      item.scale = r.range(0.85, 1.5);
      item.phase = r() * TAU;
      return item;
    }

    update({ dt, time, cycle }) {
      const glow = smoothstep(0.55, 1, cycle.lamp);
      this.mesh.visible = glow > 0.001;
      if (!this.mesh.visible) return;
      this.uniforms.uAlpha.value = lerp(0.5, 1, glow);
      for (let i = 0; i < this.count; i++) {
        const it = this.items[i];
        it.y += it.rise * dt;
        it.angle += it.drift * dt;
        if (it.y > 17) this._launch(it);
        const edge = smoothstep(-11, -7, it.y) * (1 - smoothstep(13, 17, it.y));
        const sway = Math.sin(time * 0.8 + it.phase);
        this._p.set(Math.cos(it.angle) * it.radius + sway * 0.3, it.y, Math.sin(it.angle) * it.radius);
        this._q.setFromEuler(this._e.set(sway * 0.12, it.phase, Math.cos(time * 0.7 + it.phase) * 0.12));
        this._s.setScalar(Math.max(1e-4, it.scale * edge * glow));
        this.mesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------------ 鶴群 */

  class Cranes {
    constructor(count = 7) {
      this.count = count;
      const pos = [
        // 身體（菱形）
        0, 0.05, 0.62, -0.09, 0, 0, 0.09, 0, 0, 0, -0.02, -0.5, 0.09, 0, 0, -0.09, 0, 0,
        // 左右翼：內段 + 外段
        -0.07, 0, 0.2, -0.62, 0, 0.12, -0.07, 0, -0.18, -0.62, 0, 0.12, -0.55, 0, -0.16, -0.07, 0, -0.18,
        -0.62, 0, 0.12, -1.2, 0, -0.12, -0.55, 0, -0.16,
        0.07, 0, 0.2, 0.07, 0, -0.18, 0.62, 0, 0.12, 0.62, 0, 0.12, 0.07, 0, -0.18, 0.55, 0, -0.16,
        0.62, 0, 0.12, 0.55, 0, -0.16, 1.2, 0, -0.12,
      ];
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const rnd = createRandom(31);
      const phase = new Float32Array(count);
      this.birds = [];
      for (let i = 0; i < count; i++) {
        phase[i] = rnd() * TAU;
        const row = Math.ceil(i / 2); // 人字形編隊
        this.birds.push({ back: row * 0.085, side: (i % 2 ? 1 : -1) * row * 0.75, up: rnd.range(-0.25, 0.25) });
      }
      geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
      this.uniforms = { uTime: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uTip: { value: new THREE.Color('#2f2a3d') } };
      this.mesh = new THREE.InstancedMesh(
        geometry,
        new THREE.ShaderMaterial({
          name: 'Cranes',
          uniforms: this.uniforms,
          side: THREE.DoubleSide,
          vertexShader: /* glsl */ `
            attribute float aPhase;
            uniform float uTime;
            varying float vSpan;
            void main() {
              vec3 p = position;
              float span = abs(p.x);
              float flap = sin(uTime * 5.2 + aPhase);
              p.y += flap * span * 0.5 + sin(uTime * 5.2 + aPhase - 0.9) * max(0.0, span - 0.6) * 0.45; // 翼尖慢半拍
              vSpan = span;
              gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
            }`,
          fragmentShader: /* glsl */ `
            uniform vec3 uTint, uTip;
            varying float vSpan;
            void main() { gl_FragColor = vec4(mix(uTint, uTint * uTip, step(0.92, vSpan)), 1.0); }`,
        }),
        count
      );
      this.mesh.name = 'Cranes';
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._e = new THREE.Euler();
      this._s = new THREE.Vector3();
    }

    update({ time, cycle }) {
      const day = 1 - smoothstep(0.35, 0.9, cycle.palette.stars);
      this.mesh.visible = day > 0.01;
      if (!this.mesh.visible) return;
      this.uniforms.uTime.value = time;
      this.uniforms.uTint.value.copy(cycle.palette.cloudLit);
      for (let i = 0; i < this.count; i++) {
        const b = this.birds[i];
        const a = time * 0.16 + 3.6 - b.back;
        const radius = 12.5 + Math.sin(time * 0.11) * 2.5 + b.side;
        this._p.set(Math.cos(a) * radius, 8.6 + b.up + Math.sin(time * 0.5 - b.back * 6) * 0.7, Math.sin(a) * radius);
        this._q.setFromEuler(this._e.set(0, Math.atan2(-Math.sin(a), Math.cos(a)), 0.22));
        this._s.setScalar(0.62 * day);
        this.mesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  TI.LampSystem = LampSystem;
  TI.SkyTrain = SkyTrain;
  TI.SkyLanterns = SkyLanterns;
  TI.Cranes = Cranes;
})(window.TI);
