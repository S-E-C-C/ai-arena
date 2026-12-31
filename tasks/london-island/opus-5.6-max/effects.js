/**
 * effects.js — 批次化的面向鏡頭特效
 *   GlowField  燈光光暈（加法混合）：整座島的路燈、窗光、鐘面光暈只佔一個 draw call
 *   PuffField  柔軟霧團 / 水花（一般混合）：動畫完全在 GPU 計算
 */
(function (LI) {
  'use strict';

  /** 以單一四邊形 + InstancedBufferAttribute 建立批次看板 */
  function createBillboards(attributes, count, material, name) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(quad.index);
    g.setAttribute('position', quad.attributes.position);
    for (const [key, [array, size]] of Object.entries(attributes)) {
      g.setAttribute(key, new THREE.InstancedBufferAttribute(array, size));
    }
    g.instanceCount = count;
    const mesh = new THREE.Mesh(g, material);
    mesh.name = name;
    mesh.frustumCulled = false; // 位置在著色器內計算，包圍球不具意義
    return mesh;
  }

  /* ------------------------------------------------------------------ */
  class GlowField {
    constructor(ctx, parent) {
      this.ctx = ctx;
      this.parent = parent;
      this.items = [];
    }
    /**
     * @param {string} color 光暈顏色
     * @param {number} size  世界單位直徑
     * @param {number} delay 亮燈延遲（對應 uLights 門檻）
     * @param {number} k     亮度
     */
    add(x, y, z, color, size, delay = 0.1, k = 0.6) {
      const c = LI.math.hexToRgb(color);
      this.items.push([x, y, z, c[0] * k, c[1] * k, c[2] * k, size, delay]);
    }
    /** 由某個子群組的局部座標加入（轉換到 parent 座標） */
    addLocal(group, x, y, z, ...rest) {
      group.updateMatrix();
      const v = new THREE.Vector3(x, y, z).applyMatrix4(group.matrix);
      this.add(v.x, v.y, v.z, ...rest);
    }
    build() {
      const n = this.items.length;
      const pos = new Float32Array(n * 3), color = new Float32Array(n * 3), param = new Float32Array(n * 2);
      this.items.forEach((it, i) => {
        pos.set(it.slice(0, 3), i * 3);
        color.set(it.slice(3, 6), i * 3);
        param.set(it.slice(6, 8), i * 2);
      });
      const u = this.ctx.toon.uniforms;
      this.uniforms = { uTime: u.uTime, uLights: u.uLights, uGlowGain: u.uGlowGain, uHaze: this.ctx.haze };
      const material = new THREE.ShaderMaterial({
        name: 'Glow',
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aOffset;
          attribute vec3 aColor;
          attribute vec2 aParam;
          uniform float uTime;
          uniform float uLights;
          uniform float uGlowGain;
          uniform float uHaze;
          varying vec2 vP;
          varying vec3 vColor;
          void main() {
            vP = position.xy * 2.0;
            float on = smoothstep( aParam.y, aParam.y + 0.14, uLights );
            // 起霧時光暈擴散：變大的同時變淡（總光量不變），並帶一點呼吸感
            float spread = 1.0 + uHaze * 0.55;
            float breathe = 1.0 + 0.05 * sin( uTime * 2.2 + aOffset.x * 3.0 + aOffset.z * 1.7 );
            vec4 mv = modelViewMatrix * vec4( aOffset, 1.0 );
            mv.xyz *= 1.0 - 0.35 / max( - mv.z, 1.0 );            // 稍微往鏡頭拉近，避免被燈具本身遮住
            mv.xy += position.xy * aParam.x * breathe * spread * on;
            vColor = aColor * on * uGlowGain / spread;             // uGlowGain：天還亮著時較弱，入夜後才全亮
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vP;
          varying vec3 vColor;
          void main() {
            float d = dot( vP, vP );
            float g = max( exp( - d * 4.2 ) - 0.015, 0.0 ) + 0.5 * max( exp( - d * 28.0 ) - 0.01, 0.0 );
            gl_FragColor = vec4( vColor, g );
          }`,
      });
      const mesh = createBillboards({ aOffset: [pos, 3], aColor: [color, 3], aParam: [param, 2] }, n, material, 'Glow');
      mesh.renderOrder = 20;
      this.mesh = mesh;
      this.parent.add(mesh);
      return this;
    }
  }

  /* ------------------------------------------------------------------ */
  /**
   * 霧團：每個粒子有 起點、位移向量、週期；相位 = fract(time / period + seed)，
   * 走到終點就自動從起點重生（等同 GPU 上的環狀物件池，CPU 零負擔）。
   */
  class PuffField {
    constructor(ctx, name, puffs, { opacity, color, renderOrder = 10, soft = 0.55 }) {
      const n = puffs.length;
      const from = new Float32Array(n * 3), move = new Float32Array(n * 3), param = new Float32Array(n * 4);
      puffs.forEach((p, i) => {
        from.set(p.from, i * 3);
        move.set(p.move, i * 3);
        param.set([p.size, p.period, p.seed, p.alpha === undefined ? 1 : p.alpha], i * 4);
      });
      this.uniforms = ctx.toon.atmosphereUniforms({
        uOpacity: { value: opacity },
        uColor: color || ctx.toon.uniforms.uMistColor,
      });
      const material = new THREE.ShaderMaterial({
        name,
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aFrom;
          attribute vec3 aMove;
          attribute vec4 aParam;
          uniform float uTimeV;
          varying vec2 vP;
          varying float vA;
          varying float vSeed;
          varying vec3 vWPos;
          void main() {
            float k = fract( uTimeV / aParam.y + aParam.z );
            vec4 w = modelMatrix * vec4( aFrom + aMove * k, 1.0 );
            vWPos = w.xyz;
            vec4 mv = viewMatrix * w;
            float s = aParam.x * ( 0.65 + 0.6 * k );
            float a = aParam.z * 6.283 + k * 0.5;
            vec2 q = mat2( cos( a ), sin( a ), - sin( a ), cos( a ) ) * position.xy;
            mv.xy += q * s * vec2( 1.0, 0.72 );
            vP = position.xy * 2.0;
            vSeed = aParam.z;
            // 出生與消逝時淡入淡出；太靠近鏡頭也淡出，避免整片糊住畫面
            vA = aParam.w * smoothstep( 0.0, 0.22, k ) * ( 1.0 - smoothstep( 0.7, 1.0, k ) ) * smoothstep( 7.0, 22.0, - mv.z );
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: LI.GLSL.noise + LI.GLSL.atmosphere + /* glsl */ `
          varying vec2 vP;
          varying float vA;
          varying float vSeed;
          varying vec3 vWPos;
          uniform float uOpacity;
          uniform vec3 uColor;
          void main() {
            float d = length( vP );
            float n = liNoise( vP * 1.7 + vSeed * 37.0 + uTime * 0.05 ) * 0.65 + liNoise( vP * 3.9 - vSeed * 21.0 ) * 0.35;
            float a = ( 1.0 - smoothstep( ${soft.toFixed(2)} * n, 0.98, d ) ) * ( 0.45 + 0.75 * n );
            vec3 ray = normalize( vWPos - uEye );
            float far = smoothstep( uFogRange.x, uFogRange.y, distance( vWPos, uEye ) );
            gl_FragColor = vec4( mix( uColor, liSky( ray ), far ), clamp( a * vA * uOpacity, 0.0, 1.0 ) );
          }`,
      });
      material.uniforms.uTimeV = ctx.toon.uniforms.uTimeV;
      this.mesh = createBillboards({ aFrom: [from, 3], aMove: [move, 3], aParam: [param, 4] }, n, material, name);
      this.mesh.renderOrder = renderOrder;
    }
    set opacity(v) {
      this.uniforms.uOpacity.value = v;
      this.mesh.visible = v > 0.005;
    }
  }

  Object.assign(LI, { GlowField, PuffField, createBillboards });
})(window.LondonIsland);
