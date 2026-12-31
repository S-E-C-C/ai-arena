'use strict';
/* ------------------------------------------------------------------
 * daynight.js — 15 秒日夜循環：天空、太陽/月亮、主光、環境光、燈光開關、雲層
 *
 * 時間 t ∈ [0,1)：0 = 午夜、0.25 = 日出、0.5 = 正午、0.75 = 日落
 *
 *   0 ──夜── .20 ─黎明─ .31 ────白天──── .69 ─黃昏─ .82 ──夜── 1
 *             ▲ 燈已全滅                   ▲ 開始亮燈
 *
 * 漸變做法：KEYFRAMES 定義各時刻的完整色盤，相鄰兩格以 smoothstep 內插，
 * 再由 SeasonCycle 的季節參數做「染色 / 亮度 / 霧距」調整。所有結果寫入
 * 既有的 Color / uniform 物件，每幀零配置。
 * ---------------------------------------------------------------- */

const DAY_LENGTH = 15; // 秒

const PHASES = [
  { key: 'night', name: '夜晚', from: 0.82, jump: 0.93 },
  { key: 'dawn', name: '黎明', from: 0.20, jump: 0.24 },
  { key: 'day', name: '白天', from: 0.31, jump: 0.42 },
  { key: 'dusk', name: '黃昏', from: 0.69, jump: 0.745 },
];
function phaseOf(t) {
  if (t < 0.20 || t >= 0.82) return PHASES[0];
  return t < 0.31 ? PHASES[1] : t < 0.69 ? PHASES[2] : PHASES[3];
}

/* top/mid/hor/bot: 天空漸層；sun: 主光；hs/hg: 半球光天/地色；cl/cs: 雲受光/陰影；wa/wb: 河水 */
const KEYFRAMES = [
  { t: 0.00, top: '#0c1440', mid: '#1d2c70', hor: '#3f4f9e', bot: '#1a2258', sun: '#a9c0ff', sunI: 1.45, hs: '#6a80d8', hg: '#3f3a72', hI: 1.9, fog: '#2c3a80', cl: '#5b6bb4', cs: '#2b3676', wa: '#3458a4', wb: '#1d3278', rim: 0.35 },
  { t: 0.17, top: '#141c52', mid: '#33408a', hor: '#6a65ac', bot: '#29306e', sun: '#a9c0ff', sunI: 1.15, hs: '#7482d6', hg: '#4a4078', hI: 1.9, fog: '#434c94', cl: '#7277bd', cs: '#39417f', wa: '#4364ab', wb: '#263c84', rim: 0.35 },
  { t: 0.25, top: '#5f7fd0', mid: '#e8a5c0', hor: '#ffd2a0', bot: '#a98cc8', sun: '#ffbe98', sunI: 1.8, hs: '#c5b4ec', hg: '#a8808e', hI: 2.0, fog: '#eab9c0', cl: '#ffd9cf', cs: '#b592cc', wa: '#c5a6d0', wb: '#7d83c4', rim: 0.4 },
  { t: 0.34, top: '#4a9fe6', mid: '#9ad6f3', hor: '#fff0cf', bot: '#bfe3f0', sun: '#fff0cc', sunI: 2.15, hs: '#c4defa', hg: '#c9a98e', hI: 1.9, fog: '#d5ecf2', cl: '#ffffff', cs: '#b9cdf0', wa: '#62c4e2', wb: '#3795cd', rim: 0.22 },
  { t: 0.50, top: '#3292e6', mid: '#86cdf4', hor: '#f4f4dc', bot: '#b4e0f3', sun: '#fff6df', sunI: 2.25, hs: '#c2defc', hg: '#c5ab93', hI: 1.85, fog: '#cbe8f5', cl: '#ffffff', cs: '#b4ccf2', wa: '#58c2e6', wb: '#2f8fce', rim: 0.2 },
  { t: 0.66, top: '#4b88d8', mid: '#b9cfe6', hor: '#ffe3a8', bot: '#d9cfe0', sun: '#ffdf9e', sunI: 2.15, hs: '#cdd2f2', hg: '#c79a80', hI: 1.8, fog: '#ecdcd0', cl: '#fff4e0', cs: '#c4bbe2', wa: '#74b9d8', wb: '#4386c2', rim: 0.28 },
  { t: 0.745, top: '#4a3f9c', mid: '#e8688c', hor: '#ffb052', bot: '#8a4f9a', sun: '#ffa062', sunI: 2.1, hs: '#b79be0', hg: '#a8667e', hI: 1.8, fog: '#d9809a', cl: '#ffb594', cs: '#94589f', wa: '#e08a94', wb: '#6f58ac', rim: 0.55 },
  { t: 0.82, top: '#1f2164', mid: '#6b4694', hor: '#d0708a', bot: '#3f3478', sun: '#b0a4f0', sunI: 1.1, hs: '#8584d6', hg: '#5e4478', hI: 1.9, fog: '#6a5096', cl: '#9a78b8', cs: '#4c4086', wa: '#6a62ac', wb: '#363c86', rim: 0.45 },
  { t: 0.90, top: '#0e1646', mid: '#232f78', hor: '#4c559f', bot: '#1d255e', sun: '#a9c0ff', sunI: 1.45, hs: '#6c80d8', hg: '#423b74', hI: 1.9, fog: '#313d84', cl: '#606eb6', cs: '#2e387a', wa: '#385aa6', wb: '#20347a', rim: 0.35 },
];
const COLOR_KEYS = ['top', 'mid', 'hor', 'bot', 'sun', 'hs', 'hg', 'fog', 'cl', 'cs', 'wa', 'wb'];
const NUMBER_KEYS = ['sunI', 'hI', 'rim'];

/** 各燈光群組的開/關時刻：黃昏一開始依序點亮，黎明（0.20）之前全部熄滅 */
const LIGHT_SCHEDULE = [];
LIGHT_SCHEDULE[LIGHT.BIGBEN] = { on: 0.690, off: 0.196, fade: 0.022 };
LIGHT_SCHEDULE[LIGHT.EYE] = { on: 0.704, off: 0.192, fade: 0.024 };
LIGHT_SCHEDULE[LIGHT.BRIDGE] = { on: 0.718, off: 0.188, fade: 0.026 };
LIGHT_SCHEDULE[LIGHT.WINDOWS] = { on: 0.700, off: 0.194, fade: 0.085 };
LIGHT_SCHEDULE[LIGHT.STREET] = { on: 0.695, off: 0.198, fade: 0.018 };
LIGHT_SCHEDULE[LIGHT.ALWAYS] = null;

class DayNightCycle {
  constructor(lib, scene) {
    this.lib = lib;
    this.scene = scene;
    this.t = 0.36;
    this.running = true;
    this.warp = null; // 快轉目標
    this.viewScale = 1;
    this.cameraPosition = new THREE.Vector3(0, 18, 70);
    this.levels = lib.uniforms.uLights.value;
    this.levels[LIGHT.ALWAYS] = 1;

    // 將色碼預先轉成 Color，執行期只做內插
    this.frames = KEYFRAMES.map((k) => {
      const f = { ...k };
      COLOR_KEYS.forEach((c) => { f[c] = new THREE.Color(k[c]); });
      return f;
    });
    this.now = {};
    COLOR_KEYS.forEach((c) => { this.now[c] = new THREE.Color(); });
    this._tint = new THREE.Color();

    this.buildLights();
    this.buildSky();
    this.buildStars();
    this.sun = this.buildDisc(true);
    this.moon = this.buildDisc(false);
    this.rainbow = this.buildRainbow();
    this.clouds = this.buildClouds();
    scene.add(this.sky, this.stars, this.sun, this.moon, this.rainbow, ...this.clouds);
  }

  /* ---- 建構 ---- */
  buildLights() {
    // 只用一盞投影主光：白天是太陽，夜晚切換為月光（交接時亮度為 0，不會跳動）
    const key = (this.key = new THREE.DirectionalLight(0xffffff, 3));
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -29; c.right = 29; c.top = 29; c.bottom = -29; c.near = 10; c.far = 130;
    c.updateProjectionMatrix();
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.06;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1.5);
    this.scene.add(key, key.target, this.hemi);
  }

  buildSky() {
    const C = () => ({ value: new THREE.Color() });
    this.skyU = { uTop: C(), uMid: C(), uHor: C(), uBot: C(), uGlow: C(), uGlowDir: { value: new THREE.Vector3() }, uGlowAmt: { value: 1 },
      uTime: this.lib.uniforms.uTime, uLit: this.lib.uniforms.uCloudLit, uShade: this.lib.uniforms.uCloudShade };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, depthTest: false,
      vertexShader: /* glsl */`varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uTop, uMid, uHor, uBot, uGlow, uGlowDir, uLit, uShade; uniform float uGlowAmt, uTime; varying vec3 vD;
        float h1(float n){ return fract(sin(n * 91.7) * 4375.5); }
        // 遠方雲海：沿方位角排列的半圓，組成繪本風的扇貝狀雲緣
        float scallop(float az, float n, float seed){
          float x = az * n, best = 0.0;
          for (int k = -1; k <= 1; k++) {
            float c = floor(x) + float(k), id = mod(c, n);
            float r = 0.55 + 0.55 * h1(id + seed), o = 0.5 + (h1(id * 1.7 + seed) - 0.5) * 0.5;
            float d = (x - c - o) / r;
            best = max(best, sqrt(max(0.0, 1.0 - d * d)) * r);
          }
          return best;
        }
        void main(){
          vec3 d = normalize(vD); float y = d.y;
          // 鏡頭略為俯視，畫面只看得到 y ≈ -0.46..0.08，因此整段漸層下移到這個範圍
          vec3 c = mix(uBot, uHor, smoothstep(-0.52, -0.27, y));
          c = mix(c, uMid, smoothstep(-0.27, -0.09, y));
          c = mix(c, uTop, smoothstep(-0.12, 0.15, y));
          // 太陽周圍的賽璐珞同心光環
          float g = max(0.0, dot(d, uGlowDir));
          float bands = smoothstep(0.9650, 0.9656, g) * 0.08 + smoothstep(0.9850, 0.9854, g) * 0.12 + smoothstep(0.9950, 0.9952, g) * 0.16;
          c = mix(c, uGlow, clamp((pow(g, 24.0) * 0.40 + bands) * uGlowAmt, 0.0, 1.0));
          float az = atan(d.x, d.z) / 6.2831853 + 0.5;
          float drift = uTime * 0.0012;
          float l1 = -0.235 + scallop(fract(az + drift), 30.0, 3.0) * 0.050;
          float l2 = -0.300 + scallop(fract(az - drift * 0.7), 22.0, 11.0) * 0.066;
          float l3 = -0.390 + scallop(fract(az + drift * 0.5), 15.0, 23.0) * 0.092;
          c = mix(c, mix(uHor, uLit, 0.45), smoothstep(0.003, -0.003, y - l1) * 0.55);
          c = mix(c, mix(uShade, uLit, 0.62), smoothstep(0.003, -0.003, y - l2) * 0.75);
          c = mix(c, mix(uShade, uLit, smoothstep(-0.62, -0.30, y)), smoothstep(0.003, -0.003, y - l3) * 0.9);
          c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0; // 抖色，避免色帶
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 32), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
  }

  buildStars() {
    const n = 1300, rng = createRng(7), pos = new Float32Array(n * 3), info = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const y = -0.24 + rng() ** 2.2 * 1.2; // 集中在畫面看得到的低空
      const a = rng() * TAU, r = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
      pos.set([Math.cos(a) * r * 260, Math.min(1, y) * 260, Math.sin(a) * r * 260], i * 3);
      info.set([0.5 + rng() ** 4 * 1.7, rng() * 40], i * 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aInfo', new THREE.BufferAttribute(info, 2));
    this.starU = { uTime: this.lib.uniforms.uTime, uPixels: this.lib.uniforms.uPixels, uNight: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.starU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec2 aInfo; uniform float uTime, uPixels, uNight; varying float vA;
        void main(){
          vA = uNight * (0.55 + 0.45 * sin(uTime * 2.4 + aInfo.y));
          gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
          gl_PointSize = aInfo.x * max(2.4, uPixels * 0.006);
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main(){
          vec2 p = abs(gl_PointCoord - 0.5) * 2.0;
          float s = smoothstep(1.0, 0.2, pow(p.x, 0.6) + pow(p.y, 0.6)); // 四芒星
          gl_FragColor = vec4(vec3(1.0, 0.93, 0.75) * s * vA * 1.4, 1.0);
        }`,
    });
    this.stars = new THREE.Points(geo, mat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -9;
  }

  /** 太陽 / 月亮：面向鏡頭的四邊形，造型由片段著色器繪製 */
  buildDisc(isSun) {
    const u = { uTime: this.lib.uniforms.uTime, uColor: { value: new THREE.Color() }, uAlpha: { value: 1 }, uSize: { value: isSun ? 11 : 9 }, uRays: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, defines: isSun ? { SUN: '' } : {},
      vertexShader: /* glsl */`
        uniform float uSize; varying vec2 vP;
        void main(){ vP = position.xy * 2.0; vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); mv.xy += position.xy * uSize; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uAlpha, uTime, uRays; varying vec2 vP;
        void main(){
          float r = length(vP), a = 0.0; vec3 c = uColor;
          #ifdef SUN
            float ang = atan(vP.y, vP.x) + uTime * 0.12;
            float ray = abs(fract(ang / 6.2831853 * 14.0) - 0.5) * 2.0;
            float len = 0.52 + uRays * 0.30 * (0.8 + 0.2 * sin(uTime * 1.8 + floor(ang / 6.2831853 * 14.0) * 2.4));
            float rays = smoothstep(0.03, 0.0, r - len * (0.62 + 0.38 * ray) ) * smoothstep(0.44, 0.47, r);
            a = max(rays * 0.75 * uRays, smoothstep(0.42, 0.41, r));
            c = mix(uColor, vec3(1.0, 0.97, 0.80), smoothstep(0.42, 0.32, r) * 0.65);
            a = max(a, exp(-r * r * 5.0) * smoothstep(1.0, 0.7, r) * 0.45);
          #else
            a = smoothstep(0.46, 0.45, r);
            float crater = smoothstep(0.10, 0.09, length(vP - vec2(-0.16, 0.12))) + smoothstep(0.065, 0.055, length(vP - vec2(0.13, -0.17)))
                         + smoothstep(0.05, 0.04, length(vP - vec2(-0.10, -0.20))) + smoothstep(0.045, 0.035, length(vP - vec2(0.2, 0.16)));
            float shade = smoothstep(0.44, 0.45, length(vP - vec2(0.13, 0.09)));
            c = mix(uColor, uColor * vec3(0.72, 0.76, 0.92), max(crater * 0.7, shade * 0.8));
            a = max(a, exp(-r * r * 4.0) * smoothstep(1.0, 0.6, r) * 0.42);
          #endif
          gl_FragColor = vec4(c, a * uAlpha);
          #include <colorspace_fragment>
        }`,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.frustumCulled = false;
    m.renderOrder = -8;
    m.userData.u = u;
    return m;
  }

  /** 春雨過後的彩虹，只在白天濕氣重時出現 */
  buildRainbow() {
    const u = { uAlpha: { value: 0 } };
    const m = new THREE.Mesh(new THREE.PlaneGeometry(96, 48), new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */`
        uniform float uAlpha; varying vec2 vUv;
        void main(){
          vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y); float r = length(p), k = (r - 0.80) / 0.13;
          if (k < 0.0 || k > 1.0) discard;
          float b = floor(k * 6.0);
          vec3 c = b < 1.0 ? vec3(0.62, 0.45, 0.90) : b < 2.0 ? vec3(0.30, 0.62, 0.95) : b < 3.0 ? vec3(0.40, 0.85, 0.55)
                 : b < 4.0 ? vec3(1.0, 0.90, 0.40) : b < 5.0 ? vec3(1.0, 0.62, 0.30) : vec3(0.95, 0.35, 0.40);
          gl_FragColor = vec4(c, uAlpha * smoothstep(0.0, 0.35, vUv.y));
          #include <colorspace_fragment>
        }`,
    }));
    m.position.set(0, -6, -34);
    m.renderOrder = -7;
    m.userData.u = u;
    return m;
  }

  /** 三圈雲環：矩陣只寫一次，靠 Group 旋轉飄移 */
  buildClouds() {
    const rng = createRng(42), geo = new THREE.IcosahedronGeometry(1, 3);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.lib.uniforms,
      vertexShader: /* glsl */`
        varying vec3 vN, vW; varying float vH;
        void main(){
          mat4 m = modelMatrix * instanceMatrix; vec4 w = m * vec4(position, 1.0);
          vN = normalize(mat3(m) * normal); vW = w.xyz; vH = position.y;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        uniform vec3 uCloudLit, uCloudShade, uSunDir; varying vec3 vN, vW; varying float vH;
        void main(){
          vec3 n = normalize(vN); float l = dot(n, normalize(uSunDir + vec3(0.0, 0.7, 0.0)));
          vec3 c = mix(uCloudShade, uCloudLit, 0.55 * smoothstep(-0.18, -0.14, l) + 0.45 * smoothstep(0.30, 0.34, l));
          c = mix(c, uCloudShade, smoothstep(-0.2, -0.95, n.y) * 0.6);
          gl_FragColor = vec4(ldnAtmosphere(c, vW), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const ring = (count, rMin, rMax, yMin, yMax, sMin, sMax, speed) => {
      const list = [];
      for (let i = 0; i < count; i++) {
        const a = ((i + rng() * 0.7) / count) * TAU, r = MathX.lerp(rMin, rMax, rng()), y = MathX.lerp(yMin, yMax, rng()), k = MathX.lerp(sMin, sMax, rng());
        const n = 6 + Math.floor(rng() * 3);
        for (let j = 0; j < n; j++) { // 中間大、兩側小、底部壓平
          const u = (j / (n - 1)) * 2 - 1, size = k * (1.05 - Math.abs(u) * 0.62) * (0.85 + rng() * 0.35);
          const along = u * k * 2.4, off = (rng() - 0.5) * k * 1.1;
          list.push([Math.cos(a) * (r + off) - Math.sin(a) * along, y + size * 0.42, Math.sin(a) * (r + off) + Math.cos(a) * along, size]);
        }
      }
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, y, z, size], i) => mesh.setMatrixAt(i, m4.compose(p.set(x, y, z), q, s.set(size, size * 0.72, size))));
      mesh.frustumCulled = false;
      mesh.userData.speed = speed;
      return mesh;
    };
    return [
      ring(9, 26, 40, -17, -12.5, 1.6, 3.0, 0.022),   // 島下近雲
      ring(12, 105, 138, -16, 12, 4.0, 7.6, 0.009),   // 遠雲（半徑大於鏡頭距離，不會擋鏡頭）
      ring(6, 34, 46, 21, 24, 0.9, 1.7, -0.016),      // 高空碎雲（繞到近處時已高於畫面上緣）
    ];
  }

  /* ---- 控制 ---- */
  /** 快轉到指定時刻（永遠順時針前進，避免時光倒流的突兀感） */
  warpTo(t) { this.warp = { left: MathX.mod(t - this.t, 1) || 1 }; }
  setTime(t) { this.t = MathX.mod(t, 1); this.warp = null; }
  get phase() { return phaseOf(this.t); }
  /** 0 = 深夜、1 = 白晝 */
  get daylight() { return MathX.smooth(0.17, 0.31, this.t) * MathX.smooth(0.83, 0.69, this.t); }

  advance(dt) {
    if (this.warp) {
      const step = Math.min(this.warp.left, dt * MathX.clamp(this.warp.left * 2.6, 0.12, 0.6));
      this.t = MathX.mod(this.t + step, 1);
      this.warp.left -= step;
      if (this.warp.left <= 1e-4) this.warp = null;
    } else if (this.running) {
      this.t = MathX.mod(this.t + dt / DAY_LENGTH, 1);
    }
  }

  /** 燈光控制：過午後看「開」曲線、過午夜後看「關」曲線，兩段在午夜皆為 1，因此連續 */
  updateLightLevels() {
    LIGHT_SCHEDULE.forEach((s, g) => {
      if (!s) return;
      this.levels[g] = this.t > 0.5
        ? MathX.smooth(s.on, s.on + s.fade, this.t)
        : MathX.smooth(s.off, s.off - s.fade, this.t);
    });
  }

  update(dt, time, season) {
    this.advance(dt);
    this.updateLightLevels();
    const t = this.t, now = this.now, U = this.lib.uniforms, F = this.frames;

    // 1) 內插色盤（最後一格接回第一格）
    let i = F.length - 1;
    while (i > 0 && F[i].t > t) i--;
    const a = F[i], b = F[(i + 1) % F.length];
    const k = MathX.smooth(0, 1, (t - a.t) / ((b.t || 1) - a.t));
    COLOR_KEYS.forEach((c) => now[c].lerpColors(a[c], b[c], k));
    NUMBER_KEYS.forEach((c) => { now[c] = MathX.lerp(a[c], b[c], k); });

    // 2) 季節染色：染色強度固定，但顏色隨日照變暗，夜晚才不會泛白
    const day = this.daylight, tint = this._tint;
    const blend = (key, amount) => {
      const lum = 0.10 + 0.90 * day;
      tint.copy(season.skyTint).multiplyScalar(lum);
      now[key].lerp(tint, season.skyAmount * amount * (0.45 + 0.55 * day));
    };
    blend('top', 0.8); blend('mid', 1); blend('hor', 0.75); blend('bot', 1); blend('fog', 1.1); blend('cs', 0.35);
    now.sun.lerp(tint.copy(season.sunTint).multiply(now.sun), 0.9);

    // 3) 太陽與月亮：以島為中心的斜向圓軌道，彼此相差半圈
    const ang = (t - 0.25) * TAU, cx = Math.cos(ang), sy = Math.sin(ang);
    //    最高點壓在塔尖附近而非真正天頂，才能全程留在畫面內；午夜的月亮正好懸在大笨鐘後方
    this.sun.position.set(cx * 34, 3 + sy * 17.5, -22 - 4 * Math.abs(sy));
    this.moon.position.set(-cx * 34, 3 - sy * 17.5, -22 - 4 * Math.abs(sy));
    const su = this.sun.userData.u, mu = this.moon.userData.u;
    su.uColor.value.copy(now.sun).lerp(tint.setRGB(1, 0.72, 0.2), 0.45);
    su.uAlpha.value = MathX.smooth(-0.32, -0.02, sy);
    su.uRays.value = season.sunRays;
    su.uSize.value = 10.5 + season.sunRays * 3.5 + (1 - Math.abs(sy)) * 2.5; // 低空時較大，夏日更大
    mu.uColor.value.setRGB(1.0, 0.95, 0.78);
    mu.uAlpha.value = MathX.smooth(-0.32, -0.02, -sy);
    this.sun.visible = su.uAlpha.value > 0.01;
    this.moon.visible = mu.uAlpha.value > 0.01;

    // 4) 主光：跟隨目前在地平線上的天體；z 取正值讓面向鏡頭的立面受光（美術考量）
    const sunUp = sy >= 0, h = Math.abs(sy);
    const side = (sunUp ? cx : -cx) * 0.9;
    this.key.position.set(side, 0.34 + h * 0.85, 0.62).normalize().multiplyScalar(65);
    // 雲的受光方向：日月交接瞬間把左右分量收為 0，明暗面才不會突然翻轉
    U.uSunDir.value.set(side * MathX.smooth(0, 0.3, h), 0.34 + h * 0.85, 0.62).normalize();
    this.key.color.copy(now.sun);
    this.key.intensity = now.sunI * MathX.smooth(0.0, 0.16, h) * (sunUp ? season.sunMul : MathX.lerp(1, season.sunMul, 0.3));
    this.hemi.color.copy(now.hs);
    this.hemi.groundColor.copy(now.hg);
    this.hemi.intensity = now.hI * season.hemiMul;

    // 5) 寫回共用 uniforms
    const sk = this.skyU;
    sk.uTop.value.copy(now.top); sk.uMid.value.copy(now.mid); sk.uHor.value.copy(now.hor); sk.uBot.value.copy(now.bot);
    const lead = sunUp ? this.sun : this.moon;
    sk.uGlow.value.copy(sunUp ? su.uColor.value : now.hs);
    sk.uGlowDir.value.copy(lead.position).sub(this.cameraPosition).normalize();
    sk.uGlowAmt.value = (sunUp ? 0.55 + 0.45 * (1 - h) + season.sunRays * 0.35 : 0.4) * MathX.smooth(0, 0.15, h);
    this.starU.uNight.value = (1 - day) * MathX.smooth(0.25, 0.14, t < 0.5 ? t : 1 - t) * (1 - season.skyAmount * 0.35);
    this.rainbow.userData.u.uAlpha.value = 0.42 * season.rainbow * day;
    this.rainbow.visible = this.rainbow.userData.u.uAlpha.value > 0.005;

    U.uFogColor.value.copy(now.fog);
    U.uFogNear.value = season.fogNear * this.viewScale; U.uFogFar.value = season.fogFar * this.viewScale;
    this.clouds[1].scale.setScalar(this.viewScale);
    U.uMistColor.value.copy(now.hor).lerp(now.cl, 0.55).lerp(now.fog, 0.25);
    // 晨霧：日出前後加倍，正午稍退，使春霧有呼吸感
    const morning = Math.exp(-(((t - 0.28) / 0.1) ** 2));
    U.uMist.value = MathX.clamp(season.mist * (0.72 + 0.5 * morning));
    U.uCloudLit.value.copy(now.cl); U.uCloudShade.value.copy(now.cs);
    U.uWaterA.value.copy(now.wa); U.uWaterB.value.copy(now.wb);
    U.uRim.value.copy(now.sun).multiplyScalar(now.rim);
    for (const c of this.clouds) c.rotation.y = time * c.userData.speed;
  }
}
