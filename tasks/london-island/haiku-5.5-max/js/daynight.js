/* =============================================================================
 * daynight.js — 日夜循環 DayNightCycle 與天空 SkySystem（含雲層）
 * -----------------------------------------------------------------------------
 * 時間模型
 *   elapsed（秒）→ phase = fract(elapsed / DAY_DURATION) ∈ [0, 1)
 *   phase 0.00 = 日出、0.25 = 正午、0.50 = 日落（黃昏）、0.75 = 午夜
 *   一個完整循環 = CONFIG.DAY_DURATION 秒（預設 15 秒）。開場從正午開始。
 *
 * 太陽軌道
 *   太陽沿一個大圓運行：sunDir(p) = -cos(2πp)·S0 + sin(2πp)·U
 *   S0 為水平的「日落方向」（位於島的後方，所以鏡頭能看見夕陽）；
 *   U 為天頂方向（略偏前方，讓正午時島的正面也受光）。月亮 = -太陽。
 *
 * 顏色與強度
 *   DAY_TRACK 是一組關鍵影格，相鄰兩格之間以 smoothstep 插值，
 *   天空、地平線霧色、太陽色、環境光、星空等都平滑漸變，不會突跳。
 *
 * 燈光
 *   lampLevel(p)：0.45→0.53 漸亮（黃昏開始）、0.87→0.95 漸暗（黎明前關閉）。
 *   燈光只改 intensity / emissive 等 uniform，不會增減光源，因此不會觸發
 *   shader 重新編譯（那會造成卡頓）。
 * ========================================================================== */
'use strict';

/**
 * 關鍵影格（phase, 天空頂部, 地平線, 太陽色, 太陽強度, 環境色, 環境強度, 月光, 星空）
 * 注意：太陽強度已在 _evaluate() 乘上「太陽在地平線以上」的係數，地平線以下不會照亮島。
 */
const DAY_TRACK = [
  { p: 0.00, top: 0x6a8ad6, hor: 0xffb08a, sun: 0xffc48a, sunI: 0.30, amb: 0xffd9bd, ambI: 0.22, moonI: 0.20, stars: 0.25 }, // 日出
  { p: 0.07, top: 0x5fb3ef, hor: 0xd3efff, sun: 0xffeccc, sunI: 0.46, amb: 0xfff1e0, ambI: 0.22, moonI: 0.00, stars: 0.00 }, // 清晨
  { p: 0.25, top: 0x3ea6f2, hor: 0xc0e9ff, sun: 0xfff6df, sunI: 0.50, amb: 0xffffff, ambI: 0.22, moonI: 0.00, stars: 0.00 }, // 正午
  { p: 0.38, top: 0x56aef0, hor: 0xffe3b8, sun: 0xffe2a4, sunI: 0.48, amb: 0xfff0d6, ambI: 0.22, moonI: 0.00, stars: 0.00 }, // 午後
  { p: 0.45, top: 0x7478d2, hor: 0xffaa6e, sun: 0xffa55c, sunI: 0.42, amb: 0xffd3a6, ambI: 0.22, moonI: 0.00, stars: 0.00 }, // 黃金時刻
  { p: 0.52, top: 0x4a4ea6, hor: 0xff7b8c, sun: 0xff8a68, sunI: 0.22, amb: 0xf2a3b0, ambI: 0.20, moonI: 0.10, stars: 0.12 }, // 日落
  { p: 0.60, top: 0x1d2866, hor: 0x7a5ba6, sun: 0xff9c9c, sunI: 0.00, amb: 0x8d9bd6, ambI: 0.20, moonI: 0.45, stars: 0.55 }, // 暮色
  { p: 0.75, top: 0x060a20, hor: 0x18295a, sun: 0xffffff, sunI: 0.00, amb: 0x7d96f5, ambI: 0.18, moonI: 0.90, stars: 1.00 }, // 午夜
  { p: 0.88, top: 0x1a2a5c, hor: 0x3c4e98, sun: 0xffffff, sunI: 0.00, amb: 0x8ea4e4, ambI: 0.20, moonI: 0.60, stars: 0.80 }, // 黎明前
  { p: 0.95, top: 0x4a66b5, hor: 0xff9c88, sun: 0xffb08a, sunI: 0.16, amb: 0xffc8b0, ambI: 0.22, moonI: 0.25, stars: 0.30 }, // 曙光
  { p: 1.00, top: 0x6a8ad6, hor: 0xffb08a, sun: 0xffc48a, sunI: 0.30, amb: 0xffd9bd, ambI: 0.22, moonI: 0.20, stars: 0.25 }, // = 日出
];

// 太陽軌道的兩個正交基底（S0 水平、U 天頂）
const SUN_S0 = new THREE.Vector3(0.447, 0, -0.894).normalize();
const SUN_U = new THREE.Vector3(0.195, 0.976, 0.097).normalize();

/** 季節色調套用：先做色偏（tint），再做飽和度（sat）。輸出寫入 out，不配置新物件。 */
function gradeColor(out, src, env) {
  const amt = env.tintAmt;
  const t = env.tint;
  let r = src.r * (1 + (t.r - 1) * amt);
  let g = src.g * (1 + (t.g - 1) * amt);
  let b = src.b * (1 + (t.b - 1) * amt);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  r = lum + (r - lum) * env.sat;
  g = lum + (g - lum) * env.sat;
  b = lum + (b - lum) * env.sat;
  out.setRGB(MathUtil.clamp(r, 0, 1), MathUtil.clamp(g, 0, 1), MathUtil.clamp(b, 0, 1));
}

const SKY_VERT = [
  'varying vec3 vDir;',
  'void main() {',
  '  vDir = position;', // 天空球以原點為中心，頂點位置即方向
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}',
].join('\n');

const SKY_FRAG = [
  'uniform vec3 uTop;',
  'uniform vec3 uHorizon;',
  'uniform vec3 uBottom;',
  'uniform vec3 uSunDir;',
  'uniform vec3 uSunColor;',
  'uniform float uSunGlow;',
  'uniform float uStars;',
  'uniform float uTime;',
  'varying vec3 vDir;',
  'float hash13(vec3 p) {',
  '  p = fract(p * 0.1031);',
  '  p += dot(p, p.zyx + 31.32);',
  '  return fract((p.x + p.y) * p.z);',
  '}',
  'void main() {',
  '  vec3 d = normalize(vDir);',
  '  float h = d.y;',
  // 地平線 → 天頂 的漸層；地平線以下使用較暗的 uBottom（雲海色）
  '  vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.14, h));',
  '  col = mix(uBottom, col, smoothstep(-0.12, 0.0, h));',
  // 太陽光暈：低角度時較大（夕陽的光暈）
  '  float s = max(dot(d, normalize(uSunDir)), 0.0);',
  '  col += uSunColor * (0.30 * pow(s, 6.0) + 0.9 * pow(s, 120.0)) * uSunGlow;',
  // 星空：以方向格子做雜湊，只在夜間（uStars > 0）且地平線以上出現，並帶有閃爍
  '  vec3 cell = floor(d * 380.0);',
  '  float r = hash13(cell);',
  '  float star = step(0.9968, r) * smoothstep(-0.02, 0.2, h);',
  '  float tw = 0.7 + 0.3 * sin(uTime * 2.3 + r * 60.0);',
  '  col += vec3(0.92, 0.95, 1.0) * star * tw * uStars;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
].join('\n');

/** 天空球、太陽 / 月亮光暈、卡通雲層 */
class SkySystem {
  constructor(scene, textures, mats) {
    this.uniforms = {
      uTop: { value: new THREE.Color(0x3ea6f2) },
      uHorizon: { value: new THREE.Color(0xc0e9ff) },
      uBottom: { value: new THREE.Color(0xa8d4f0) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xfff6df) },
      uSunGlow: { value: 0.6 },
      uStars: { value: 0 },
      uTime: { value: 0 },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), skyMat);
    this.dome.renderOrder = -10; // 最先繪製，之後的物件都疊在它上面
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    this.sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.sun, transparent: true, depthWrite: false, fog: false,
    }));
    this.sunSprite.scale.set(26, 26, 1);
    scene.add(this.sunSprite);

    this.moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.moon, transparent: true, depthWrite: false, fog: false, color: 0xdfe8ff,
    }));
    this.moonSprite.scale.set(22, 22, 1);
    scene.add(this.moonSprite);

    this.cloudMat = mats.make(0xffffff);
    this.clouds = [];
    this._buildClouds(scene);
  }

  /** 三種雲朵變體（各自合併成單一幾何），每朵雲只是引用其中之一 → 幾何共用、記憶體低 */
  _buildClouds(scene) {
    const variants = [
      [[0, 0, 0, 1.6], [1.5, 0.3, 0, 1.2], [-1.4, 0.2, 0.2, 1.3], [0.4, 0.9, 0.3, 1.1]],
      [[0, 0, 0, 1.2], [1.2, -0.2, 0.5, 0.9], [-1.0, 0.1, -0.3, 1.0], [0.2, 0.7, 0, 0.9], [-0.5, 0.5, 0.9, 0.7]],
      [[0, 0, 0, 2.0], [2.1, 0, 0, 1.3], [-2.2, -0.3, 0, 1.2], [0.2, 0.9, 0, 1.4]],
    ];
    const geos = variants.map((parts) => mergeNonIndexed(parts.map((p) => {
      const g = new THREE.SphereGeometry(p[3], 14, 10).toNonIndexed();
      g.translate(p[0], p[1], p[2]);
      return g;
    })));
    const rng = createRng(CONFIG.SEED + 7);
    // 下層雲海：island 下方，慢慢繞島公轉（視覺上是島的「雲底」）
    for (let i = 0; i < 7; i++) {
      this._addCloud(scene, geos[i % 3], 24 + rng() * 8, -22 + rng() * 3.5,
        rng() * Math.PI * 2, 0.012 + rng() * 0.012, 0, 0, 1.5 + rng() * 0.6);
    }
    // 上層雲：只在島的後方左右搖擺，不會跑到鏡頭前面遮住島
    for (let i = 0; i < 4; i++) {
      this._addCloud(scene, geos[(i + 1) % 3], 40 + rng() * 10, 16 + rng() * 6,
        Math.PI / 2, 0, 0.9, 0.05 + rng() * 0.03, 1.8 + rng() * 0.8);
    }
  }

  _addCloud(scene, geo, radius, y, angle, speed, swayAmp, swayFreq, scale) {
    const group = new THREE.Group();
    group.rotation.y = angle;
    const mesh = new THREE.Mesh(geo, this.cloudMat);
    mesh.position.set(radius, y, 0);
    mesh.scale.setScalar(scale);
    group.add(mesh);
    scene.add(group);
    this.clouds.push({ group, angle, speed, swayAmp, swayFreq, phase: Math.random() * 6.283 });
  }

  /** 雲朵運動：下層公轉、上層搖擺（dt 為模擬時間，time 為模擬總時間） */
  updateClouds(dt, time) {
    for (const c of this.clouds) {
      if (c.swayAmp > 0) {
        c.group.rotation.y = c.angle + c.swayAmp * Math.sin(time * c.swayFreq * 6.283 + c.phase);
      } else {
        c.group.rotation.y += c.speed * dt;
      }
    }
  }

  setTime(t) { this.uniforms.uTime.value = t; }
}

/** 日夜循環控制器：時間、太陽 / 月亮、燈光、天空與霧的每幀計算與套用 */
class DayNightCycle {
  constructor(scene, textures, mats) {
    this.scene = scene;
    this.duration = CONFIG.DAY_DURATION;
    this.elapsed = 0.25 * this.duration; // 從正午開始
    this._seekTarget = null;
    this._event = null;
    this._lampOn = false;
    this._tmp = new THREE.Color();
    this._track = DAY_TRACK.map((k) => ({
      p: k.p,
      top: new THREE.Color(k.top), hor: new THREE.Color(k.hor),
      sun: new THREE.Color(k.sun), amb: new THREE.Color(k.amb),
      sunI: k.sunI, ambI: k.ambI, moonI: k.moonI, stars: k.stars,
    }));
    this.state = {
      phase: 0.25, hours: 12, sinSun: 1, dayFactor: 1, nightFactor: 0,
      lampLevel: 0, sunsetness: 0, fillI: 0, hemiI: 0, sunI: 0, moonI: 0, ambI: 0, stars: 0,
      sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(),
      skyTop: new THREE.Color(), skyHor: new THREE.Color(),
      sunColor: new THREE.Color(), ambColor: new THREE.Color(), cloudColor: new THREE.Color(),
    };
    this.sky = new SkySystem(scene, textures, mats);
    this._createLights(scene);
    this._evaluate();
  }

  _createLights(scene) {
    // 主光（太陽）：唯一投影的光源。陰影貼圖 1024²，範圍只涵蓋島本身，兼顧清晰度與效能
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22;
    sc.near = 20; sc.far = 400;
    sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0006;
    // 月光：冷色、不投影
    this.moon = new THREE.DirectionalLight(0xb7cbff, 0);
    // 補光：從鏡頭側打來，讓島的正面不會太暗（卡通風格常用的 fill light）
    this.fill = new THREE.DirectionalLight(0xffffff, 0);
    this.fill.position.set(-0.45, 0.55, 0.75).normalize().multiplyScalar(CONFIG.SUN_DISTANCE);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.4);
    this.hemi = new THREE.HemisphereLight(0xbfe8ff, 0x5a4a3a, 0.3);
    scene.add(this.sun);
    scene.add(this.moon);
    scene.add(this.fill);
    scene.add(this.ambient);
    scene.add(this.hemi);
  }

  /** 目前相位 [0,1) */
  get phase() { return MathUtil.mod(this.elapsed / this.duration, 1); }
  get hours() { return this.state.hours; }
  get isNight() { return this.state.nightFactor > 0.5; }

  /** 快轉到指定相位（0.25 正午、0.75 午夜…）。會以 FAST_FORWARD_RATE 向前快轉，不會突跳。 */
  seekTo(p) { this._seekTarget = MathUtil.mod(p, 1); }

  /** 讀取一次性事件（'dusk' 黃昏開燈、'dawn' 黎明關燈），讀完即清除 */
  takeEvent() {
    const e = this._event;
    this._event = null;
    return e;
  }

  /**
   * 每幀推進時間。
   * @param dt      模擬時間增量（暫停時傳 0，時間就不會前進）
   * @param seekDt  快轉使用的真實時間增量（預設等於 dt）；暫停時仍可快轉到指定時段
   */
  update(dt, seekDt) {
    if (this._seekTarget !== null) {
      // 沿相位正方向前進到目標；每幀最多走 FAST_FORWARD_RATE·seekDt，確保過程看得見
      const sdt = seekDt === undefined ? dt : seekDt;
      const remain = MathUtil.mod(this._seekTarget - this.phase, 1);
      const step = Math.min(remain, CONFIG.FAST_FORWARD_RATE * sdt);
      this.elapsed += step * this.duration;
      if (remain - step < 1e-6) this._seekTarget = null;
    } else {
      this.elapsed += dt;
    }
    this._evaluate();
  }

  /** 依目前相位計算所有與日夜有關的狀態（純計算，不碰場景） */
  _evaluate() {
    const s = this.state;
    const p = this.phase;
    s.phase = p;
    s.hours = MathUtil.mod(p * 24 + 6, 24); // p=0 → 06:00（日出），p=0.5 → 18:00（日落）

    // 1) 關鍵影格插值（smoothstep 讓每一段的起止都是緩入緩出）
    const T = this._track;
    let i = 0;
    while (i < T.length - 2 && p > T[i + 1].p) i++;
    const a = T[i], b = T[i + 1];
    const k = MathUtil.smoothstep(a.p, b.p, p);
    s.skyTop.lerpColors(a.top, b.top, k);
    s.skyHor.lerpColors(a.hor, b.hor, k);
    s.sunColor.lerpColors(a.sun, b.sun, k);
    s.ambColor.lerpColors(a.amb, b.amb, k);
    const sunBase = MathUtil.lerp(a.sunI, b.sunI, k);
    s.ambI = MathUtil.lerp(a.ambI, b.ambI, k);
    s.moonI = MathUtil.lerp(a.moonI, b.moonI, k);
    s.stars = MathUtil.lerp(a.stars, b.stars, k);

    // 2) 太陽 / 月亮方向
    const ang = p * Math.PI * 2;
    const c = Math.cos(ang), sn = Math.sin(ang);
    s.sunDir.set(
      -c * SUN_S0.x + sn * SUN_U.x,
      -c * SUN_S0.y + sn * SUN_U.y,
      -c * SUN_S0.z + sn * SUN_U.z).normalize();
    s.moonDir.copy(s.sunDir).negate();
    const sinSun = s.sunDir.y;
    s.sinSun = sinSun;

    // 3) 派生量：白天比例、夜晚比例、太陽在地平線以上的係數、黃昏光暈
    s.dayFactor = MathUtil.smoothstep(-0.2, 0.25, sinSun);
    s.nightFactor = 1 - s.dayFactor;
    const above = MathUtil.smoothstep(-0.10, 0.12, sinSun); // 地平線以下不照亮島
    s.sunI = sunBase * above;
    s.sunsetness = Math.exp(-(sinSun * sinSun) / (0.25 * 0.25)); // 地平線附近 ≈ 1
    s.hemiI = 0.18 + 0.2 * s.dayFactor;
    s.fillI = 0.12 * s.dayFactor + 0.06 * s.nightFactor;

    // 4) 雲的顏色：白天白、黃昏偏粉橘、夜晚偏藍灰
    s.cloudColor.setRGB(1, 1, 1);
    this._tmp.copy(s.skyHor).multiplyScalar(1.05);
    s.cloudColor.lerp(this._tmp, 0.35 * s.sunsetness);
    this._tmp.setRGB(0.32, 0.38, 0.58);
    s.cloudColor.lerp(this._tmp, 0.6 * s.nightFactor);

    // 5) 大笨鐘 / 倫敦眼 / 塔橋的燈光時間表
    s.lampLevel = MathUtil.smoothstep(0.45, 0.53, p) * (1 - MathUtil.smoothstep(0.87, 0.95, p));
    const lampOn = s.lampLevel > 0.5;
    if (lampOn !== this._lampOn) {
      this._lampOn = lampOn;
      this._event = lampOn ? 'dusk' : 'dawn';
    }
  }

  /**
   * 把目前狀態套用到場景：天空、霧、太陽/月亮、環境光、雲。
   * env 來自 WeatherSystem（季節色調、霧距離、光照倍率）。
   */
  apply(env, cloudMat) {
    const s = this.state;
    const u = this.sky.uniforms;
    gradeColor(u.uTop.value, s.skyTop, env);
    gradeColor(u.uHorizon.value, s.skyHor, env);
    u.uBottom.value.copy(u.uHorizon.value).multiplyScalar(0.82);
    u.uSunDir.value.copy(s.sunDir);
    u.uSunColor.value.copy(s.sunColor);
    u.uSunGlow.value = 0.45 + 0.9 * s.sunsetness;
    u.uStars.value = s.stars;
    this.sky.setTime(this.elapsed);

    // 霧的顏色 = 地平線顏色，讓島與天空無縫銜接
    const fog = this.scene.fog;
    if (fog) {
      fog.color.copy(u.uHorizon.value);
      fog.near = env.fogNear;
      fog.far = env.fogFar;
    }

    // 光源：只改 color / intensity / position，永不增減光源數量
    this.sun.color.copy(s.sunColor);
    this.sun.intensity = s.sunI * env.sunMul;
    this.sun.position.copy(s.sunDir).multiplyScalar(CONFIG.SUN_DISTANCE);
    this.moon.intensity = s.moonI * 0.45;
    this.moon.position.copy(s.moonDir).multiplyScalar(CONFIG.SUN_DISTANCE);
    this.fill.intensity = s.fillI;
    this.ambient.color.copy(s.ambColor);
    this.ambient.intensity = s.ambI * env.ambMul;
    this.hemi.color.copy(u.uTop.value);
    this.hemi.intensity = s.hemiI;

    // 太陽 / 月亮光暈：位置隨軌道移動，低於地平線時淡出
    const sunSprite = this.sky.sunSprite;
    sunSprite.position.copy(s.sunDir).multiplyScalar(210);
    sunSprite.material.opacity = MathUtil.smoothstep(-0.14, 0.02, s.sinSun) * 0.95;
    sunSprite.material.color.copy(s.sunColor);
    const moonSprite = this.sky.moonSprite;
    moonSprite.position.copy(s.moonDir).multiplyScalar(210);
    moonSprite.material.opacity = MathUtil.smoothstep(-0.14, 0.02, -s.sinSun) * 0.9;

    // 雲的顏色 = 日夜色 × 季節色
    if (cloudMat) {
      cloudMat.color.setRGB(
        s.cloudColor.r * env.cloud.r,
        s.cloudColor.g * env.cloud.g,
        s.cloudColor.b * env.cloud.b);
    }
  }
}
