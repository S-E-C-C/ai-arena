/* =============================================================
 * world.js — 浮空東京島的所有 3D 內容（模組化類別）
 * -------------------------------------------------------------
 *  Gfx                 共用材質 / 幾何 / 數學工具
 *  SkyDome             漸層天空球（自訂 shader，含太陽光暈）
 *  CelestialBodies     太陽 / 月亮 / 星空
 *  DayNightCycle       15 秒日夜循環：關鍵影格插值 + 燈光開關
 *  Island              浮空島本體（上下浮動、瀑布、碎石）
 *  TokyoTower          東京鐵塔（instanced 桁架 + 夜間燈光）
 *  Landmark            景點基底類別（統一夜間亮燈介面）
 *   ├ MountFuji        富士山
 *   ├ Torii            鳥居
 *   ├ Pagoda           五重塔（寺廟）
 *   ├ StoneLantern     石燈籠
 *   ├ MapleTree / PineTree / Houses
 *  MapleLeafSystem     楓葉粒子系統（InstancedMesh + 物件池）
 *  CloudLayer          雲層 / 雲海 / 遠景山脈 / 遠方小島
 *  Fireflies           夜間螢火蟲
 *  TokyoIslandWorld    組裝與統一 update 入口
 * ============================================================= */

/* ===========================================================
 * Gfx：共用工具
 * =========================================================== */
const Gfx = {
  _grad: null,
  _outlineMats: new Map(),

  /** 4 階灰階漸層貼圖 → MeshToonMaterial 的色階來源（強烈卡通感） */
  gradientMap() {
    if (this._grad) return this._grad;
    const steps = 4;
    const data = new Uint8Array(steps);
    for (let i = 0; i < steps; i++) data[i] = Math.round(255 * ((i + 1) / steps));
    const tex = new THREE.DataTexture(data, steps, 1, THREE.RedFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    this._grad = tex;
    return tex;
  },

  /**
   * 卡通材質工廠
   * 注意：MeshToonMaterial 的建構參數並未宣告 flatShading，
   * 直接丟進建構子會被 Material.setValues() 警告並忽略；
   * 但 WebGLPrograms 是通用地讀取 material.flatShading，
   * 因此建立後再直接指派即可正確取得 FLAT_SHADED 的低多邊形切面感。
   */
  toon(color, opts) {
    const p = Object.assign({ color: color, gradientMap: this.gradientMap() }, opts || {});
    const flat = p.flatShading === true;
    delete p.flatShading;
    const m = new THREE.MeshToonMaterial(p);
    if (flat) m.flatShading = true;
    return m;
  },

  /** 卡通描邊：沿法線外推的 BackSide 殼（支援 InstancedMesh 以外的一般 Mesh） */
  outlineMat(thickness) {
    const key = thickness.toFixed(3);
    if (this._outlineMats.has(key)) return this._outlineMats.get(key);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTh: { value: thickness }, uColor: { value: new THREE.Color(0x2b1b2f) } },
      vertexShader: `
        uniform float uTh;
        void main() {
          vec3 p = position + normalize(normal) * uTh;
          #ifdef USE_INSTANCING
            p = (instanceMatrix * vec4(p, 1.0)).xyz;
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        void main() {
          // 手動 gamma，與場景其餘材質（outputEncoding=sRGB）視覺一致
          gl_FragColor = vec4(pow(uColor, vec3(0.4545)), 1.0);
        }`,
      side: THREE.BackSide
    });
    this._outlineMats.set(key, mat);
    return mat;
  },

  /** 為 mesh 加上描邊子物件 */
  outline(mesh, thickness) {
    const o = new THREE.Mesh(mesh.geometry, this.outlineMat(thickness || 0.05));
    o.castShadow = false;
    o.receiveShadow = false;
    o.name = 'outline';
    mesh.add(o);
    return o;
  },

  /** 讓 mesh 與其子物件參與陰影 */
  shadow(mesh, cast, receive) {
    mesh.castShadow = !!cast;
    mesh.receiveShadow = !!receive;
    return mesh;
  },

  rand(a, b) { return a + Math.random() * (b - a); },
  randInt(a, b) { return Math.floor(this.rand(a, b + 1)); },
  smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); },

  /** 徑向漸層 sprite 貼圖（太陽 / 月亮光暈、螢火蟲） */
  glowTexture(inner, outer) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0.0, inner);
    g.addColorStop(0.35, outer);
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.Texture(c);
    t.needsUpdate = true;
    return t;
  },

  /** 瀑布用的直紋貼圖（canvas 產生，無外部素材） */
  waterTexture() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(205,240,255,0.30)';
    ctx.fillRect(0, 0, 64, 256);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.18 + Math.random() * 0.5).toFixed(2) + ')';
      const x = Math.random() * 64;
      const y = Math.random() * 256;
      const h = 30 + Math.random() * 90;
      ctx.fillRect(x, y, 2 + Math.random() * 4, h);
    }
    const t = new THREE.Texture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  },

  /**
   * 以「起點→終點」建立桁架規格（供 InstancedMesh 使用）
   * 回傳 { pos, quat, scale }，單位 BoxGeometry(1,1,1) 經此矩陣即為一根桁架
   */
  strutSpec(from, to, w) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    const pos = new THREE.Vector3().copy(from).addScaledVector(dir, 0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), dir.clone().normalize()
    );
    return { pos: pos, quat: quat, scale: new THREE.Vector3(w, len, w) };
  },

  /** 把一組桁架規格壓成單一 InstancedMesh（1 個 draw call） */
  buildStruts(specs, material) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.InstancedMesh(geo, material, specs.length);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < specs.length; i++) {
      m4.compose(specs[i].pos, specs[i].quat, specs[i].scale);
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    return mesh;
  }
};

/* ===========================================================
 * SkyDome：漸層天空 + 太陽光暈（自訂 ShaderMaterial）
 * =========================================================== */
class SkyDome {
  constructor(scene) {
    this.uniforms = {
      topColor: { value: new THREE.Color(0x2f6fd0) },
      midColor: { value: new THREE.Color(0x8ec6f0) },
      bottomColor: { value: new THREE.Color(0xd7eeff) },
      glowColor: { value: new THREE.Color(0xfff0c0) },
      glowStrength: { value: 0.6 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 topColor, midColor, bottomColor, glowColor;
        uniform vec3 sunDir;
        uniform float glowStrength;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          // 三段式垂直漸層：地平線 → 中層 → 天頂
          vec3 col = mix(bottomColor, midColor, smoothstep(-0.10, 0.24, d.y));
          col = mix(col, topColor, smoothstep(0.16, 0.78, d.y));
          // 太陽/月亮周圍的光暈
          float s = max(dot(d, normalize(sunDir)), 0.0);
          col += glowColor * pow(s, 8.0) * glowStrength * 1.25;
          // 地平線方向的霞光（黃昏最明顯）
          vec2 hd = normalize(vec2(d.x, d.z) + 1e-5);
          vec2 hs = normalize(vec2(sunDir.x, sunDir.z) + 1e-5);
          float halo = pow(max(dot(hd, hs), 0.0), 3.0) * exp(-abs(d.y) * 3.2);
          col += glowColor * halo * glowStrength * 0.45;
          // 手動 gamma 校正，與 renderer.outputEncoding = sRGB 的其他材質一致
          gl_FragColor = vec4(pow(max(col, vec3(0.0)), vec3(0.4545)), 1.0);
        }`
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(620, 32, 20), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);
  }
}

/* ===========================================================
 * CelestialBodies：太陽、月亮、星空
 * =========================================================== */
class CelestialBodies {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    // 星空另放一個會極慢自轉的子群組，太陽/月亮則固定在不旋轉的父群組，
    // 以免與 DayNightCycle 計算出的 sunDir 不同步。
    this.starGroup = new THREE.Group();
    this.group.add(this.starGroup);
    const R = 430;
    this.R = R;

    // --- 太陽 ---
    this.sunMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false, transparent: true });
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(13, 20, 14), this.sunMat);
    this.sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: Gfx.glowTexture('rgba(255,245,200,0.95)', 'rgba(255,170,90,0.45)'),
      transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending
    }));
    this.sunGlow.scale.set(150, 150, 1);
    this.sun.add(this.sunGlow);
    this.group.add(this.sun);

    // --- 月亮 ---
    this.moonMat = new THREE.MeshBasicMaterial({ color: 0xf2f4ff, fog: false, transparent: true });
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(9, 18, 12), this.moonMat);
    const craterMat = new THREE.MeshBasicMaterial({ color: 0xd9ddf2, fog: false, transparent: true });
    this.craterMat = craterMat;
    const cg = new THREE.SphereGeometry(1, 8, 6);
    [[3.2, 2.4, 7.6, 2.2], [-4.0, -1.2, 7.2, 1.6], [0.6, -4.4, 7.4, 1.2]].forEach(c => {
      const m = new THREE.Mesh(cg, craterMat);
      m.position.set(c[0], c[1], c[2]).normalize().multiplyScalar(8.6);
      m.scale.setScalar(c[3]);
      this.moon.add(m);
    });
    this.moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: Gfx.glowTexture('rgba(220,235,255,0.8)', 'rgba(150,180,255,0.25)'),
      transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending
    }));
    this.moonGlow.scale.set(95, 95, 1);
    this.moon.add(this.moonGlow);
    this.group.add(this.moon);

    // --- 星空（兩層不同大小，夜間淡入） ---
    this.stars = [];
    [[520, 1.4, 0.9], [300, 2.4, 0.75]].forEach(cfg => {
      const n = cfg[0];
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const u = Math.random() * Math.PI * 2;
        const v = Math.acos(Math.random() * 1.7 - 0.7); // 偏上半球
        const r = 540;
        pos[i * 3] = r * Math.sin(v) * Math.cos(u);
        pos[i * 3 + 1] = r * Math.cos(v);
        pos[i * 3 + 2] = r * Math.sin(v) * Math.sin(u);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.PointsMaterial({
        color: 0xffffff, size: cfg[1], sizeAttenuation: false,
        transparent: true, opacity: 0, depthWrite: false, fog: false
      });
      const p = new THREE.Points(g, m);
      p.frustumCulled = false;
      p.userData.maxOpacity = cfg[2];
      this.starGroup.add(p);
      this.stars.push(p);
    });
  }

  /** 由 DayNightCycle 呼叫：擺放天體、依地平線高度淡入淡出 */
  place(sunDir, moonDir, nightFactor, time) {
    this.sun.position.copy(sunDir).multiplyScalar(this.R);
    this.moon.position.copy(moonDir).multiplyScalar(this.R);
    this.moon.lookAt(0, 0, 0);

    const sunVis = Gfx.smoothstep(-0.06, 0.08, sunDir.y);
    this.sunMat.opacity = sunVis;
    this.sun.visible = sunVis > 0.01;
    this.sunGlow.material.opacity = sunVis;

    const moonVis = Gfx.smoothstep(-0.04, 0.10, moonDir.y);
    this.moonMat.opacity = moonVis;
    this.craterMat.opacity = moonVis;
    this.moon.visible = moonVis > 0.01;
    this.moonGlow.material.opacity = moonVis * 0.9;

    for (let i = 0; i < this.stars.length; i++) {
      const p = this.stars[i];
      // 細微閃爍
      const tw = 0.88 + 0.12 * Math.sin(time * (1.3 + i * 0.7));
      p.material.opacity = nightFactor * p.userData.maxOpacity * tw;
      p.visible = p.material.opacity > 0.02;
    }
    this.starGroup.rotation.y = time * 0.004; // 星空極慢自轉
  }
}

/* ===========================================================
 * DayNightCycle：15 秒一循環的日夜系統
 * -----------------------------------------------------------
 * 演算法說明
 *  1. t = (elapsed / PERIOD) % 1，為循環內的正規化時間。
 *  2. 以關鍵影格（stops）定義天空三段色、霧色、光暈、各光源強度；
 *     每幀找出所在區間並用 smoothstep 緩動插值 → 完全平滑的過渡。
 *  3. 太陽高度 sunElev = sin(u·2π)，u 由「日出 0.94 / 日落 0.44」
 *     映射而來，因此 t∈[0.94,1)∪[0,0.44] 太陽在地平線上。
 *  4. 夜間照明 lightLevel：黃昏開始(0.34→0.46) 漸亮，
 *     黎明前(0.86→0.93) 漸暗 → 自動亮燈 / 熄燈。
 * =========================================================== */
class DayNightCycle {
  constructor(scene, renderer, opts) {
    opts = opts || {};
    this.PERIOD = opts.period || 15;     // 秒 / 一次完整輪轉
    this.t = opts.startT ?? 0.06;
    this.speed = 1;
    this.paused = false;

    this.sky = new SkyDome(scene);
    this.bodies = new CelestialBodies(scene);

    // --- 光源 ---
    this.ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(this.ambient);

    this.hemi = new THREE.HemisphereLight(0xbfe3ff, 0x6a5a44, 0.45);
    scene.add(this.hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff0cc, 1.4);
    this.sunLight.castShadow = true;
    const sc = this.sunLight.shadow;
    sc.mapSize.set(opts.shadowMapSize || 1024, opts.shadowMapSize || 1024);
    sc.camera.left = -26; sc.camera.right = 26;
    sc.camera.top = 30; sc.camera.bottom = -22;
    sc.camera.near = 1; sc.camera.far = 170;
    sc.bias = -0.0006;
    sc.normalBias = 0.03;
    sc.camera.updateProjectionMatrix();   // 改過 ortho 邊界後必須重算投影矩陣
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.moonLight = new THREE.DirectionalLight(0x9db6ff, 0.0);
    scene.add(this.moonLight);

    this.fog = scene.fog;

    this._sunDir = new THREE.Vector3(0, 1, 0);
    this._moonDir = new THREE.Vector3(0, -1, 0);
    this._c = new THREE.Color();

    // 關鍵影格：t, 天頂色, 中層色, 地平線色, 霧色, 光暈色, 光暈強度,
    //            陽光色, 陽光強度, 環境光色, 環境光強度, 半球光強度, 月光強度
    this.stops = [
      { t: 0.00, top: 0x1f63c8, mid: 0x7cbdf0, bot: 0xd6f0ff, fog: 0xa9dcff, glow: 0xfff4d0, gs: 0.55,
        sun: 0xfff3d6, si: 1.45, amb: 0x9fc3ea, ai: 0.52, hi: 0.50, mi: 0.0 },
      { t: 0.26, top: 0x2a63b8, mid: 0x9bc0e8, bot: 0xffe3b4, fog: 0xffd9a8, glow: 0xffd79a, gs: 0.85,
        sun: 0xffd9a0, si: 1.30, amb: 0xb6bde0, ai: 0.48, hi: 0.44, mi: 0.0 },
      { t: 0.40, top: 0x27418c, mid: 0xff8f5e, bot: 0xffc389, fog: 0xff9e6d, glow: 0xff9048, gs: 1.35,
        sun: 0xff8a4a, si: 1.05, amb: 0xc08cae, ai: 0.46, hi: 0.36, mi: 0.0 },
      { t: 0.50, top: 0x13225c, mid: 0x7c3e86, bot: 0xd9647a, fog: 0x7a3f70, glow: 0xff6a4a, gs: 1.05,
        sun: 0xff6a4a, si: 0.42, amb: 0x7e6aa8, ai: 0.40, hi: 0.26, mi: 0.10 },
      { t: 0.62, top: 0x070c2c, mid: 0x14204e, bot: 0x2b3a70, fog: 0x121a44, glow: 0x5a6fc0, gs: 0.45,
        sun: 0x5a6fc0, si: 0.05, amb: 0x3d4a86, ai: 0.30, hi: 0.18, mi: 0.34 },
      { t: 0.78, top: 0x04061c, mid: 0x0b1138, bot: 0x18204c, fog: 0x090e2c, glow: 0x7f90e0, gs: 0.40,
        sun: 0x5a6fc0, si: 0.0, amb: 0x333f78, ai: 0.28, hi: 0.16, mi: 0.40 },
      { t: 0.88, top: 0x121b4e, mid: 0x4a3f84, bot: 0x9c5f86, fog: 0x3a2f62, glow: 0x9a6fc8, gs: 0.55,
        sun: 0x8d7fd0, si: 0.10, amb: 0x5a5a96, ai: 0.34, hi: 0.22, mi: 0.22 },
      { t: 0.96, top: 0x2a52a0, mid: 0xc98fb0, bot: 0xffc9a0, fog: 0xffb79a, glow: 0xffaf7a, gs: 1.15,
        sun: 0xffbe8a, si: 0.85, amb: 0xa89ad0, ai: 0.46, hi: 0.38, mi: 0.04 },
      { t: 1.00, top: 0x1f63c8, mid: 0x7cbdf0, bot: 0xd6f0ff, fog: 0xa9dcff, glow: 0xfff4d0, gs: 0.55,
        sun: 0xfff3d6, si: 1.45, amb: 0x9fc3ea, ai: 0.52, hi: 0.50, mi: 0.0 }
    ];
    // 預先轉成 THREE.Color 避免每幀配置物件（防止 GC 抖動）
    this.stops.forEach(s => {
      s._top = new THREE.Color(s.top); s._mid = new THREE.Color(s.mid);
      s._bot = new THREE.Color(s.bot); s._fog = new THREE.Color(s.fog);
      s._glow = new THREE.Color(s.glow); s._sun = new THREE.Color(s.sun);
      s._amb = new THREE.Color(s.amb);
    });

    this.state = {
      t: this.t, phase: 'day', phaseName: '白天', icon: '☀️',
      sunDir: this._sunDir, moonDir: this._moonDir,
      sunElev: 1, nightFactor: 0, lightLevel: 0, dayFactor: 1
    };

    this.SUNSET_T = 0.44;
    this.SUNRISE_T = 0.94;
  }

  setSpeed(s) { this.speed = s; }
  togglePause() { this.paused = !this.paused; return this.paused; }

  /** 依 t 找出所在關鍵影格區間並插值 */
  _sample(t) {
    const stops = this.stops;
    let i = 0;
    while (i < stops.length - 2 && t >= stops[i + 1].t) i++;
    const a = stops[i], b = stops[i + 1];
    const u = Gfx.smoothstep(0, 1, (t - a.t) / (b.t - a.t));   // 緩動插值
    const sky = this.sky.uniforms;
    sky.topColor.value.copy(a._top).lerp(b._top, u);
    sky.midColor.value.copy(a._mid).lerp(b._mid, u);
    sky.bottomColor.value.copy(a._bot).lerp(b._bot, u);
    sky.glowColor.value.copy(a._glow).lerp(b._glow, u);
    sky.glowStrength.value = a.gs + (b.gs - a.gs) * u;

    if (this.fog) this.fog.color.copy(a._fog).lerp(b._fog, u);

    this.sunLight.color.copy(a._sun).lerp(b._sun, u);
    this.sunLight.intensity = a.si + (b.si - a.si) * u;
    this.ambient.color.copy(a._amb).lerp(b._amb, u);
    this.ambient.intensity = a.ai + (b.ai - a.ai) * u;
    this.hemi.intensity = a.hi + (b.hi - a.hi) * u;
    this.moonLight.intensity = a.mi + (b.mi - a.mi) * u;
    return this._c.copy(a._fog).lerp(b._fog, u);
  }

  _phaseOf(t) {
    if (t < 0.30) return ['day', '白天', '☀️'];
    if (t < 0.46) return ['sunset', '黃昏', '🌇'];
    if (t < 0.56) return ['dusk', '暮色', '🌆'];
    if (t < 0.84) return ['night', '夜晚', '🌙'];
    if (t < 0.95) return ['dawn', '黎明', '🌄'];
    return ['sunrise', '日出', '🌅'];
  }

  update(dt, time) {
    if (!this.paused) {
      this.t = (this.t + (dt * this.speed) / this.PERIOD) % 1;
    }
    const t = this.t;

    // 1) 顏色 / 光強度插值
    const fogColor = this._sample(t);

    // 2) 太陽 / 月亮位置（傾斜的圓弧軌跡）
    const u = (t - this.SUNRISE_T + 1) % 1;       // 0 = 日出
    const ang = u * Math.PI * 2;                  // 0..2π，前半圈在地平線上
    const ca = Math.cos(ang), sa = Math.sin(ang);
    this._sunDir.set(ca * 0.86, sa, -ca * 0.50).normalize();
    this._moonDir.set(-ca * 0.78, -sa, ca * 0.62).normalize();
    const sunElev = this._sunDir.y;

    // 3) 主光源跟著天體；陰影光源永遠指向島中心
    this.sunLight.position.copy(this._sunDir).multiplyScalar(80);
    this.moonLight.position.copy(this._moonDir).multiplyScalar(80);

    // 4) 夜色與燈光開關
    const nightFactor = 1 - Gfx.smoothstep(-0.14, 0.12, sunElev);
    // 黃昏開始亮燈、黎明前熄燈（兩段 smoothstep 取最小值）
    const lightLevel = Math.min(
      Gfx.smoothstep(0.34, 0.46, t),
      1 - Gfx.smoothstep(0.86, 0.93, t)
    );

    this.sky.uniforms.sunDir.value.copy(sunElev > -0.25 ? this._sunDir : this._moonDir);
    this.bodies.place(this._sunDir, this._moonDir, nightFactor, time);

    const ph = this._phaseOf(t);
    const st = this.state;
    st.t = t; st.phase = ph[0]; st.phaseName = ph[1]; st.icon = ph[2];
    st.sunElev = sunElev;
    st.nightFactor = nightFactor;
    st.lightLevel = lightLevel;
    st.dayFactor = 1 - nightFactor;
    st.fogColor = fogColor;
    return st;
  }
}

/* ===========================================================
 * Landmark：景點基底（統一的夜間亮燈介面）
 * =========================================================== */
class Landmark {
  constructor(name) {
    this.name = name;
    this.group = new THREE.Group();
    this._emissives = [];
    this._lights = [];
  }
  /** 註冊自發光材質：夜間 emissiveIntensity = max * level */
  addEmissive(mat, max) {
    mat.emissiveIntensity = 0;
    this._emissives.push({ mat: mat, max: max === undefined ? 1 : max });
    return mat;
  }
  /**
   * 註冊點光源：夜間 intensity = max * level
   * 注意：光源一律保持 visible = true，只調整 intensity。
   * 若切換 visible，Three.js 的 NUM_POINT_LIGHTS 會改變 →
   * 所有材質 shader 重新編譯，造成每次日夜切換的明顯卡頓。
   */
  addLight(light, max) {
    light.intensity = 0;
    this._lights.push({ light: light, max: max === undefined ? 1 : max });
    this.group.add(light);
    return light;
  }
  /** level: 0 = 全暗，1 = 全亮 */
  setNight(level) {
    for (let i = 0; i < this._emissives.length; i++) {
      const e = this._emissives[i];
      e.mat.emissiveIntensity = e.max * level;
    }
    for (let i = 0; i < this._lights.length; i++) {
      const l = this._lights[i];
      l.light.intensity = l.max * level;
    }
  }
  update(dt, time, state) { this.setNight(state.lightLevel); }
}

/* ===========================================================
 * TokyoTower：東京鐵塔
 *  - 下段 / 上段桁架以 InstancedMesh 壓成 1 個 draw call
 *  - 夜間：展望台窗戶自發光 + 2 顆暖色 PointLight + 頂端紅色閃爍信號燈
 * =========================================================== */
class TokyoTower extends Landmark {
  constructor() {
    super('tokyo-tower');
    const g = this.group;

    const red = Gfx.toon(0xd94a26, { flatShading: true });
    const cream = Gfx.toon(0xf6efe0, { flatShading: true });
    const grey = Gfx.toon(0x6b6f7a, { flatShading: true });
    this.winMat = Gfx.toon(0xffd79a, { emissive: 0xffb545 });
    this.addEmissive(this.winMat, 1.7);
    this.deckWinMat = Gfx.toon(0xfff0c8, { emissive: 0xffc857 });
    this.addEmissive(this.deckWinMat, 1.5);

    const H1 = 11.5, H2 = 19.0;      // 下段頂 / 上段頂高度
    const B = 2.35, M = 0.70, T = 0.40;  // 底、腰、頂的半邊長
    const specs = [];

    // 四個角的 (x,z) 單位方向
    const dirs = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const spanAt = (h) => {
      if (h <= H1) { const f = h / H1; return B + (M - B) * Math.pow(f, 0.78); }
      const f = (h - H1) / (H2 - H1); return M + (T - M) * f;
    };
    const P = (ci, h) => new THREE.Vector3(dirs[ci][0] * spanAt(h), h, dirs[ci][1] * spanAt(h));

    // 四支主腳（以多段折線近似曲線外形）
    const legSteps = [0, 2.2, 4.6, 7.4, H1, 14.0, H2];
    for (let c = 0; c < 4; c++) {
      for (let i = 0; i < legSteps.length - 1; i++) {
        const w = legSteps[i] < H1 ? 0.34 : 0.22;
        specs.push(Gfx.strutSpec(P(c, legSteps[i]), P(c, legSteps[i + 1]), w));
      }
    }
    // 水平環 + X 型斜撐（經典鐵塔桁架感）
    const rings = [1.0, 2.8, 5.2, 8.2, H1, 13.6, 16.4, H2];
    for (let r = 0; r < rings.length; r++) {
      const h = rings[r];
      const w = h < H1 ? 0.17 : 0.12;
      for (let c = 0; c < 4; c++) specs.push(Gfx.strutSpec(P(c, h), P((c + 1) % 4, h), w));
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const h0 = rings[r], h1 = rings[r + 1];
      const w = h1 <= H1 ? 0.12 : 0.09;
      for (let c = 0; c < 4; c++) {
        const n = (c + 1) % 4;
        specs.push(Gfx.strutSpec(P(c, h0), P(n, h1), w));
        specs.push(Gfx.strutSpec(P(n, h0), P(c, h1), w));
      }
    }
    this.lattice = Gfx.buildStruts(specs, red);
    this.lattice.name = 'tower-lattice';
    g.add(this.lattice);

    // 主展望台（H1 高度）
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.3, 1.5, 10), cream);
    deck.position.y = H1 - 0.2;
    Gfx.shadow(deck, true, true);
    Gfx.outline(deck, 0.055);
    g.add(deck);
    // 窗帶半徑略大於展望台外壁，確保夜間亮燈時清楚可見（不會被外壁蓋住）
    const deckWin = new THREE.Mesh(new THREE.CylinderGeometry(2.18, 2.18, 0.6, 10, 1, true), this.deckWinMat);
    deckWin.position.y = H1 + 0.1;
    g.add(deckWin);
    const deckRoof = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.0, 0.28, 10), red);
    deckRoof.position.y = H1 + 0.72;
    g.add(deckRoof);

    // 特別展望台（上段）
    const deck2 = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.1, 0.9, 8), cream);
    deck2.position.y = 16.9;
    Gfx.shadow(deck2, true, false);
    Gfx.outline(deck2, 0.05);
    g.add(deck2);
    const deck2Win = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.36, 8, 1, true), this.winMat);
    deck2Win.position.y = 16.95;
    g.add(deck2Win);

    // 天線
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.17, 4.6, 6), grey);
    ant.position.y = H2 + 2.1;
    g.add(ant);

    // 頂端信號燈（夜間閃爍）
    this.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2d2d, fog: false });
    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), this.beaconMat);
    this.beacon.position.y = H2 + 4.5;
    g.add(this.beacon);
    this.beaconLight = new THREE.PointLight(0xff3b24, 0, 16, 2);
    this.beaconLight.position.y = H2 + 4.5;
    g.add(this.beaconLight);

    // 塔身夜間照明（兩顆暖色點光源，模擬打光）
    const up1 = new THREE.PointLight(0xffa64d, 0, 26, 2);
    up1.position.set(0, 5.5, 0);
    this.addLight(up1, 2.3);
    const up2 = new THREE.PointLight(0xffc266, 0, 22, 2);
    up2.position.set(0, 13.0, 0);
    this.addLight(up2, 1.5);

    // 底座
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.9, 0.45, 12), Gfx.toon(0xb9ada0, { flatShading: true }));
    base.position.y = 0.1;
    Gfx.shadow(base, false, true);
    g.add(base);
  }

  update(dt, time, state) {
    this.setNight(state.lightLevel);
    // 信號燈：夜間閃爍（只改 intensity，不切換 visible → 不觸發 shader 重編譯）
    const blink = state.lightLevel > 0.05 ? (Math.sin(time * 5.0) > 0.2 ? 1 : 0.08) : 0;
    this.beaconMat.color.setRGB(1, 0.18 + 0.1 * blink, 0.14).multiplyScalar(0.25 + blink * 0.75);
    this.beaconLight.intensity = blink * 1.6 * state.lightLevel;
  }
}

/* ===========================================================
 * MountFuji：富士山（錐體 + 雪冠 + 山腰林帶）
 * =========================================================== */
class MountFuji extends Landmark {
  constructor() {
    super('mount-fuji');
    const body = new THREE.Mesh(
      new THREE.ConeGeometry(4.6, 6.2, 12, 1),
      Gfx.toon(0x5a6f9e, { flatShading: true })
    );
    body.position.y = 3.1;
    Gfx.shadow(body, true, true);
    Gfx.outline(body, 0.07);
    this.group.add(body);

    const snow = new THREE.Mesh(
      new THREE.ConeGeometry(1.85, 2.5, 12, 1),
      Gfx.toon(0xfbfdff, { flatShading: true })
    );
    snow.position.y = 4.96;
    Gfx.shadow(snow, true, false);
    this.group.add(snow);

    // 山腳林帶
    const treeMat = Gfx.toon(0x2f5d45, { flatShading: true });
    const tg = new THREE.ConeGeometry(0.42, 1.3, 6);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      const r = 4.2 + Math.random() * 0.8;
      const m = new THREE.Mesh(tg, treeMat);
      m.position.set(Math.cos(a) * r, 0.55, Math.sin(a) * r);
      m.scale.setScalar(0.8 + Math.random() * 0.5);
      m.castShadow = true;
      this.group.add(m);
    }
  }
}

/* ===========================================================
 * Torii：鳥居（朱紅鳥居，夜間基座投射暖光）
 * =========================================================== */
class Torii extends Landmark {
  constructor() {
    super('torii');
    const g = this.group;
    const vermilion = Gfx.toon(0xd6382c, { flatShading: true, emissive: 0x3a0a06 });
    this.addEmissive(vermilion, 0.9);
    const dark = Gfx.toon(0x2e2a33, { flatShading: true });

    const pillarGeo = new THREE.CylinderGeometry(0.22, 0.27, 3.5, 10);
    [-1.45, 1.45].forEach(x => {
      const p = new THREE.Mesh(pillarGeo, vermilion);
      p.position.set(x, 1.75, 0);
      Gfx.shadow(p, true, false);
      Gfx.outline(p, 0.05);
      g.add(p);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.22, 10), dark);
      base.position.set(x, 0.11, 0);
      g.add(base);
    });

    // 笠木（上樑，微微上翹：用兩段傾斜 box 近似）
    const kasagiMat = vermilion;
    const mid = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.26, 0.5), kasagiMat);
    mid.position.set(0, 3.58, 0);
    Gfx.shadow(mid, true, false);
    Gfx.outline(mid, 0.045);
    g.add(mid);
    [-1, 1].forEach(s => {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.24, 0.46), kasagiMat);
      w.position.set(s * 1.72, 3.66, 0);
      w.rotation.z = -s * 0.14;
      Gfx.shadow(w, true, false);
      g.add(w);
    });
    // 島木 + 貫
    const shimagi = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 0.34), kasagiMat);
    shimagi.position.set(0, 3.33, 0);
    g.add(shimagi);
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.2, 0.26), kasagiMat);
    nuki.position.set(0, 2.5, 0);
    Gfx.outline(nuki, 0.04);
    g.add(nuki);
    // 額束（中央小柱）
    const gaku = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.82, 0.22), Gfx.toon(0xf2e6cf, { flatShading: true }));
    gaku.position.set(0, 2.9, 0);
    g.add(gaku);

    // 夜間暖光
    const l = new THREE.PointLight(0xffb060, 0, 13, 2);
    l.position.set(0, 1.0, 0.6);
    this.addLight(l, 1.5);
  }
}

/* ===========================================================
 * Pagoda：五重塔（簡化三重 + 夜間窗光）
 * =========================================================== */
class Pagoda extends Landmark {
  constructor() {
    super('pagoda');
    const g = this.group;
    const wall = Gfx.toon(0x9c3a2c, { flatShading: true });
    const roof = Gfx.toon(0x2f4f5e, { flatShading: true });
    const wood = Gfx.toon(0x5d4433, { flatShading: true });
    this.win = Gfx.toon(0xffe2a8, { emissive: 0xffb63f });
    this.addEmissive(this.win, 1.6);

    const base = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.4, 2.9), Gfx.toon(0xb3a894, { flatShading: true }));
    base.position.y = 0.2;
    Gfx.shadow(base, true, true);
    g.add(base);

    const tiers = [
      { y: 0.4, s: 1.0, h: 1.25 },
      { y: 2.0, s: 0.8, h: 1.05 },
      { y: 3.35, s: 0.62, h: 0.9 }
    ];
    tiers.forEach((tr, i) => {
      const w = 2.1 * tr.s;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, tr.h, w), wall);
      body.position.y = tr.y + tr.h / 2;
      Gfx.shadow(body, true, true);
      Gfx.outline(body, 0.05);
      g.add(body);

      // 窗（夜間亮燈）
      const win = new THREE.Mesh(new THREE.BoxGeometry(w * 0.52, tr.h * 0.42, w + 0.04), this.win);
      win.position.y = tr.y + tr.h * 0.58;
      g.add(win);

      // 屋頂（四角錐，旋轉 45° 對齊方形塔身）
      const rf = new THREE.Mesh(new THREE.ConeGeometry(w * 1.05, 0.7, 4), roof);
      rf.position.y = tr.y + tr.h + 0.3;
      rf.rotation.y = Math.PI / 4;
      Gfx.shadow(rf, true, false);
      Gfx.outline(rf, 0.05);
      g.add(rf);
      if (i < tiers.length - 1) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.3, w * 0.6), wood);
        post.position.y = tr.y + tr.h + 0.72;
        g.add(post);
      }
    });

    // 相輪（頂端尖飾）
    const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 1.5, 6), Gfx.toon(0xd9b45a, { flatShading: true, emissive: 0x6a4a10 }));
    fin.position.y = 5.3;
    this.addEmissive(fin.material, 0.8);
    g.add(fin);

    const l = new THREE.PointLight(0xffc06a, 0, 15, 2);
    l.position.set(0, 2.4, 0);
    this.addLight(l, 1.6);
  }
}

/* ===========================================================
 * StoneLantern：石燈籠（參道照明）
 * =========================================================== */
class StoneLantern extends Landmark {
  constructor(withLight) {
    super('lantern');
    const g = this.group;
    const stone = Gfx.toon(0x9a9589, { flatShading: true });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 0.3, 6), stone);
    base.position.y = 0.15; Gfx.shadow(base, true, false); g.add(base);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.55, 6), stone);
    post.position.y = 0.55; g.add(post);
    this.lampMat = Gfx.toon(0xfff2cc, { emissive: 0xffb340 });
    this.addEmissive(this.lampMat, 2.0);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), this.lampMat);
    lamp.position.y = 1.0; g.add(lamp);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.33, 0.26, 4), stone);
    roof.position.y = 1.28; roof.rotation.y = Math.PI / 4;
    Gfx.shadow(roof, true, false); g.add(roof);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), stone);
    top.position.y = 1.44; g.add(top);
    if (withLight) {
      const l = new THREE.PointLight(0xffb45c, 0, 7.5, 2);
      l.position.y = 1.0;
      this.addLight(l, 1.0);
    }
  }
}

/* ===========================================================
 * MapleTree / PineTree / Houses：島上點綴
 * =========================================================== */
class MapleTree extends Landmark {
  constructor(palette) {
    super('maple-tree');
    const g = this.group;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.24, 1.7, 6), Gfx.toon(0x5b3d2b, { flatShading: true }));
    trunk.position.y = 0.85;
    Gfx.shadow(trunk, true, false);
    g.add(trunk);
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const blobs = [[0, 2.1, 0, 1.15], [0.62, 1.68, 0.3, 0.8], [-0.55, 1.75, -0.35, 0.72]];
    blobs.forEach((b, i) => {
      const mat = Gfx.toon(palette[i % palette.length], { flatShading: true });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(b[0], b[1], b[2]);
      m.scale.set(b[3] * 1.05, b[3] * 0.92, b[3] * 1.05);
      m.rotation.set(Math.random(), Math.random(), Math.random());
      Gfx.shadow(m, true, false);
      if (i === 0) Gfx.outline(m, 0.055);
      g.add(m);
    });
  }
}

class PineTree extends Landmark {
  constructor() {
    super('pine');
    const g = this.group;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.7, 6), Gfx.toon(0x4a3426, { flatShading: true }));
    trunk.position.y = 0.35; g.add(trunk);
    const mat = Gfx.toon(0x2f6b4a, { flatShading: true });
    const geo = new THREE.ConeGeometry(1, 1, 7);
    [[0.95, 1.6, 1.05], [0.72, 2.45, 0.85], [0.48, 3.1, 0.7]].forEach(c => {
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(c[0], c[2] * 1.5, c[0]);
      m.position.y = c[1];
      Gfx.shadow(m, true, false);
      g.add(m);
    });
  }
}

class Houses extends Landmark {
  constructor() {
    super('houses');
    const g = this.group;
    const wall = Gfx.toon(0xf0e3cd, { flatShading: true });
    const wood = Gfx.toon(0x6e4a32, { flatShading: true });
    const roofMat = Gfx.toon(0x3c4a63, { flatShading: true });
    this.win = Gfx.toon(0xffe9b8, { emissive: 0xffb84d });
    this.addEmissive(this.win, 1.8);
    const mk = (x, z, s, rot) => {
      const h = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.0, 1.2), wall);
      b.position.y = 0.5; Gfx.shadow(b, true, true); Gfx.outline(b, 0.045); h.add(b);
      const r = new THREE.Mesh(new THREE.ConeGeometry(1.25, 0.72, 4), roofMat);
      r.position.y = 1.32; r.rotation.y = Math.PI / 4;
      Gfx.shadow(r, true, false); Gfx.outline(r, 0.05); h.add(r);
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 1.26), this.win);
      w.position.y = 0.56; h.add(w);
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.6, 1.54), wood);
      d.position.y = 0.3; h.add(d);
      h.position.set(x, 0, z);
      h.scale.setScalar(s);
      h.rotation.y = rot;
      g.add(h);
    };
    mk(0, 0, 1.0, 0.3);
    mk(1.9, 0.9, 0.82, -0.6);
    const l = new THREE.PointLight(0xffc07a, 0, 9, 2);
    l.position.set(1.0, 1.1, 0.5);
    this.addLight(l, 0.9);
  }
}

/* ===========================================================
 * Island：浮空島本體
 *  - 上下浮動 + 極緩慢傾斜搖擺
 *  - 底部碎岩環繞、邊緣瀑布（UV 捲動）
 *  - 所有景點皆掛在 island.group 之下，一起浮動
 * =========================================================== */
class Island {
  constructor() {
    this.group = new THREE.Group();      // 會上下浮動
    this.deck = new THREE.Group();       // 島面上的物件掛這裡
    this.group.add(this.deck);
    const g = this.group;
    const R = 12.0;
    this.radius = R;

    // 草地頂面
    const grassGeo = new THREE.CylinderGeometry(R, R * 0.97, 1.5, 11, 1);
    this._jitter(grassGeo, 0.16, 1);
    const grass = new THREE.Mesh(grassGeo, Gfx.toon(0x6fb04a, { flatShading: true }));
    grass.position.y = -0.4;
    Gfx.shadow(grass, true, true);
    g.add(grass);

    // 泥土層
    const dirtGeo = new THREE.CylinderGeometry(R * 0.985, R * 0.78, 2.4, 11, 1);
    this._jitter(dirtGeo, 0.22, 1);
    const dirt = new THREE.Mesh(dirtGeo, Gfx.toon(0x8a5a3b, { flatShading: true }));
    dirt.position.y = -2.1;
    Gfx.shadow(dirt, true, false);
    g.add(dirt);

    // 下方岩錐
    const rockGeo = new THREE.CylinderGeometry(R * 0.76, 0.9, 11.5, 9, 3);
    this._jitter(rockGeo, 0.55, 2);
    const rock = new THREE.Mesh(rockGeo, Gfx.toon(0x6b5b55, { flatShading: true }));
    rock.position.y = -8.8;
    Gfx.shadow(rock, true, false);
    g.add(rock);

    // 岩錐上的苔綠斑塊
    const mossMat = Gfx.toon(0x58884a, { flatShading: true });
    const mossGeo = new THREE.IcosahedronGeometry(1, 0);
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const y = -4 - Math.random() * 5;
      const rr = (R * 0.74) * (1 - (-y - 3) / 12) * 0.95;
      const m = new THREE.Mesh(mossGeo, mossMat);
      m.position.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
      m.scale.set(Gfx.rand(0.7, 1.5), Gfx.rand(0.4, 0.8), Gfx.rand(0.7, 1.5));
      g.add(m);
    }

    // 水池
    this.pondMat = Gfx.toon(0x53c2e0, { transparent: true, opacity: 0.88, emissive: 0x10384a });
    const pond = new THREE.Mesh(new THREE.CircleGeometry(2.5, 20), this.pondMat);
    pond.rotation.x = -Math.PI / 2;
    pond.position.set(-5.4, 0.36, 4.9);
    this.deck.add(pond);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.55, 0.17, 6, 20), Gfx.toon(0x8e8578, { flatShading: true }));
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(-5.4, 0.33, 4.9);
    this.deck.add(rim);

    // 瀑布（從水池方向流下島緣）
    const dirAng = Math.atan2(4.9, -5.4);
    this.waterTex = Gfx.waterTexture();
    this.waterTex.repeat.set(1, 2.2);
    const wfMat = new THREE.MeshBasicMaterial({
      map: this.waterTex, transparent: true, opacity: 0.8,
      depthWrite: false, side: THREE.DoubleSide, color: 0xdff6ff
    });
    this.waterfall = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 15, 1, 4), wfMat);
    this.waterfall.position.set(Math.cos(dirAng) * (R - 0.3), -7.0, Math.sin(dirAng) * (R - 0.3));
    // 讓平面法線朝向島外（+Z 經 Y 軸旋轉 θ 後指向 (sinθ, 0, cosθ)）
    this.waterfall.rotation.y = Math.PI / 2 - dirAng;
    g.add(this.waterfall);
    // 瀑布頂端的水花
    const foamMat = Gfx.toon(0xeafaff, { transparent: true, opacity: 0.85 });
    this.mist = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(Gfx.rand(0.5, 1.0), 0), foamMat);
      m.position.set(
        Math.cos(dirAng) * (R - 0.4) + Gfx.rand(-1, 1),
        -14.3 + Gfx.rand(-0.6, 0.6),
        Math.sin(dirAng) * (R - 0.4) + Gfx.rand(-1, 1)
      );
      m.userData.ph = Math.random() * 6.28;
      g.add(m);
      this.mist.push(m);
    }

    // 環繞的漂浮碎岩
    this.chunks = [];
    const chunkMat = Gfx.toon(0x6e5d56, { flatShading: true });
    const chunkGeo = new THREE.IcosahedronGeometry(1, 0);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(chunkGeo, chunkMat);
      m.scale.set(Gfx.rand(0.4, 1.1), Gfx.rand(0.35, 0.8), Gfx.rand(0.4, 1.1));
      m.castShadow = true;
      m.userData = {
        a: Math.random() * Math.PI * 2,
        r: Gfx.rand(11, 16),
        y: Gfx.rand(-11, -3),
        sp: Gfx.rand(0.08, 0.22) * (Math.random() < 0.5 ? -1 : 1),
        ph: Math.random() * 6.28
      };
      g.add(m);
      this.chunks.push(m);
    }
    this.baseY = 0;
  }

  /** 對幾何體頂點加入雜訊 → 手作卡通岩石感 */
  _jitter(geo, amt, seed) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = Math.sin((x * 1.7 + seed) * 1.3) * Math.cos((z * 1.9 - seed) * 1.1) * Math.sin(y * 0.7 + seed);
      p.setXYZ(i, x + n * amt, y + n * amt * 0.35, z + n * amt);
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }

  update(dt, time, state) {
    // 島體上下浮動 + 微幅傾斜搖擺
    this.group.position.y = this.baseY + Math.sin(time * 0.55) * 0.62 + Math.sin(time * 0.23) * 0.22;
    this.group.rotation.z = Math.sin(time * 0.31) * 0.012;
    this.group.rotation.x = Math.cos(time * 0.27) * 0.010;

    // 瀑布 UV 捲動
    this.waterTex.offset.y -= dt * 0.75;
    if (this.waterTex.offset.y < -10) this.waterTex.offset.y += 10;
    for (let i = 0; i < this.mist.length; i++) {
      const m = this.mist[i];
      m.position.y = -14.3 + Math.sin(time * 1.6 + m.userData.ph) * 0.4;
      m.rotation.y += dt * 0.5;
    }

    // 碎岩環繞
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i], u = c.userData;
      u.a += u.sp * dt;
      c.position.set(Math.cos(u.a) * u.r, u.y + Math.sin(time * 0.8 + u.ph) * 0.5, Math.sin(u.a) * u.r);
      c.rotation.y += dt * 0.3;
      c.rotation.x += dt * 0.12;
    }

    // 夜間水面微微發光
    this.pondMat.emissiveIntensity = 0.25 + state.lightLevel * 0.55;
  }
}

/* ===========================================================
 * MapleLeafSystem：楓葉粒子系統
 * -----------------------------------------------------------
 * 效能策略
 *  1. 單一 InstancedMesh → 無論幾千片葉子都只有 1 個 draw call。
 *  2. 固定長度 Float32Array 物件池：葉子落到底部時「就地重生」，
 *     執行期間完全不配置 / 釋放物件 → 無 GC 抖動、無記憶體洩漏。
 *  3. 密度調整只改 mesh.count（池大小不變），立即生效且零配置。
 *  4. frustumCulled = false 避免大範圍 bounding sphere 誤判。
 * 物理模型
 *  落下：終端速度 vy（每片不同）
 *  擺動：相位 phase 以 swaySpeed 推進，x/z 以 sin/cos 擺動（不同頻率
 *        → 8 字形飄落軌跡），再疊加全域緩變風場。
 *  旋轉：三軸獨立角速度，模擬葉片翻轉。
 * =========================================================== */
class MapleLeafSystem {
  constructor(maxCount) {
    this.max = maxCount;
    this.count = maxCount;

    // 粒子活動範圍：剛好覆蓋小島上空與鏡頭可見區域，兼顧密度感與效能
    this.TOP = 30;        // 重生高度
    this.BOTTOM = -20;    // 回收高度
    this.R = 22;          // 水平範圍（半徑）

    const geo = this._leafGeometry();
    const mat = new THREE.MeshToonMaterial({
      gradientMap: Gfx.gradientMap(),
      side: THREE.DoubleSide,
      color: 0xffffff
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;

    // 物件池資料（結構化 Float32Array，CPU cache 友善）
    const n = this.max;
    this.px = new Float32Array(n); this.py = new Float32Array(n); this.pz = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.rx = new Float32Array(n); this.ry = new Float32Array(n); this.rz = new Float32Array(n);
    this.sx = new Float32Array(n); this.sy = new Float32Array(n); this.sz = new Float32Array(n);
    this.ph = new Float32Array(n); this.sw = new Float32Array(n); this.am = new Float32Array(n);
    this.sc = new Float32Array(n);

    const palette = [0xff5c33, 0xe03a28, 0xf59c2a, 0xffb84d, 0xc0392b,
                     0xd94f1f, 0xe8742c, 0xb0c23a, 0xf2d04b];
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this._respawn(i, true);
      col.setHex(palette[(Math.random() * palette.length) | 0]);
      // 每片葉子略微調整明度，增加層次
      col.offsetHSL(0, 0, Gfx.rand(-0.07, 0.07));
      this.mesh.setColorAt(i, col);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    this._dummy = new THREE.Object3D();
    this._dummy.matrixAutoUpdate = false;
    this.wind = new THREE.Vector2(0, 0);
    this.setCount(this.count);
  }

  /** 以極座標函數產生 5 裂楓葉輪廓 → ShapeGeometry */
  _leafGeometry() {
    const pts = [];
    const N = 34;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      // 5 個葉裂 + 中央凹陷
      const lobe = Math.pow(Math.abs(Math.cos(2.5 * a)), 0.55);
      const r = 0.42 + 0.58 * lobe;
      pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r * 1.08));
    }
    const shape = new THREE.Shape(pts);
    const geo = new THREE.ShapeGeometry(shape, 1);
    geo.center();
    geo.scale(0.26, 0.26, 0.26);
    return geo;
  }

  /** 物件池重生：就地重設參數，不配置新物件 */
  _respawn(i, scatter) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * this.R;
    this.px[i] = Math.cos(a) * r;
    this.pz[i] = Math.sin(a) * r;
    this.py[i] = scatter
      ? Gfx.rand(this.BOTTOM, this.TOP)          // 初始化：整個空間散布
      : Gfx.rand(this.TOP - 6, this.TOP + 6);    // 回收：從上方重新落下
    this.vy[i] = Gfx.rand(1.5, 3.6);
    this.rx[i] = Math.random() * 6.28; this.ry[i] = Math.random() * 6.28; this.rz[i] = Math.random() * 6.28;
    this.sx[i] = Gfx.rand(-2.2, 2.2); this.sy[i] = Gfx.rand(-2.6, 2.6); this.sz[i] = Gfx.rand(-1.8, 1.8);
    this.ph[i] = Math.random() * 6.28;
    this.sw[i] = Gfx.rand(1.1, 2.6);
    this.am[i] = Gfx.rand(0.8, 2.4);
    this.sc[i] = Gfx.rand(0.65, 1.35);
  }

  /** 調整密度（只改 draw 的 instance 數量，池不重建） */
  setCount(c) {
    this.count = Math.max(0, Math.min(this.max, c | 0));
    this.mesh.count = this.count;
    return this.count;
  }

  update(dt, time) {
    // 全域風場：以兩個低頻 sin 緩慢變化，讓整片葉子有一致的風向感
    const wx = Math.sin(time * 0.19) * 1.5 + Math.sin(time * 0.07) * 0.6;
    const wz = Math.cos(time * 0.15) * 1.2 + Math.cos(time * 0.05) * 0.5;
    this.wind.set(wx, wz);

    const d = this._dummy;
    const n = this.count;
    const maxR2 = (this.R + 10) * (this.R + 10);
    for (let i = 0; i < n; i++) {
      const p = (this.ph[i] += this.sw[i] * dt);
      const am = this.am[i];
      // 左右擺動（不同頻率 → 8 字形飄落）＋ 風場位移
      this.px[i] += (Math.cos(p) * am + wx * 0.45) * dt;
      this.pz[i] += (Math.sin(p * 0.73) * am * 0.8 + wz * 0.45) * dt;
      // 下落：終端速度 + 擺動造成的升降起伏
      this.py[i] -= (this.vy[i] + Math.sin(p * 1.7) * 0.35) * dt;
      // 翻轉
      this.rx[i] += this.sx[i] * dt;
      this.ry[i] += this.sy[i] * dt;
      this.rz[i] += this.sz[i] * dt;

      const x = this.px[i], y = this.py[i], z = this.pz[i];
      // 回收條件：落到底部或被風吹太遠
      if (y < this.BOTTOM || (x * x + z * z) > maxR2) {
        this._respawn(i, false);
      }

      d.position.set(this.px[i], this.py[i], this.pz[i]);
      d.rotation.set(this.rx[i], this.ry[i], this.rz[i]);
      const s = this.sc[i];
      d.scale.set(s, s, s);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/* ===========================================================
 * CloudLayer：雲朵、雲海、遠景山脈、遠方小島
 * =========================================================== */
class CloudLayer {
  constructor(scene, opts) {
    opts = opts || {};
    this.group = new THREE.Group();
    scene.add(this.group);

    this.cloudMat = Gfx.toon(0xffffff, { flatShading: true, transparent: true, opacity: 0.95 });
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    this.clouds = [];
    const n = opts.clouds || 6;
    for (let i = 0; i < n; i++) {
      const c = new THREE.Group();
      const puffs = 4 + ((Math.random() * 2) | 0);
      for (let j = 0; j < puffs; j++) {
        const m = new THREE.Mesh(puffGeo, this.cloudMat);
        m.position.set(Gfx.rand(-3.4, 3.4), Gfx.rand(-0.5, 0.6), Gfx.rand(-1.5, 1.5));
        const s = Gfx.rand(1.1, 2.3);
        m.scale.set(s, s * Gfx.rand(0.6, 0.85), s);
        c.add(m);
      }
      // 擺在島的外圍與下方，避免擋住主場景（小尺寸預覽也看得清楚）
      const a = (i / n) * Math.PI * 2 + Math.random();
      const r = Gfx.rand(52, 98);
      c.position.set(Math.cos(a) * r, Gfx.rand(-24, 12), Math.sin(a) * r);
      c.scale.setScalar(Gfx.rand(0.8, 1.6));
      c.userData = { a: a, r: r, sp: Gfx.rand(0.015, 0.045), ph: Math.random() * 6.28, y: c.position.y };
      this.group.add(c);
      this.clouds.push(c);
    }

    // 雲海（島下方的大圓盤，營造「在雲上」的高度感）
    this.seaMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 });
    this.sea = new THREE.Mesh(new THREE.CircleGeometry(330, 56), this.seaMat);
    this.sea.rotation.x = -Math.PI / 2;
    this.sea.position.y = -40;
    this.group.add(this.sea);

    // 遠景山脈
    this.mountMat = Gfx.toon(0x44527d, { flatShading: true });
    const mg = new THREE.ConeGeometry(1, 1, 6);
    this.mountains = [];
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2 + Gfx.rand(-0.15, 0.15);
      const r = Gfx.rand(165, 215);
      const h = Gfx.rand(34, 72);
      const m = new THREE.Mesh(mg, this.mountMat);
      m.scale.set(Gfx.rand(26, 48), h, Gfx.rand(26, 48));
      m.position.set(Math.cos(a) * r, -40 + h * 0.5, Math.sin(a) * r);
      this.group.add(m);
      this.mountains.push(m);
    }

    // 遠方的小浮島（增加世界觀層次）
    this.islets = [];
    const rockMat = Gfx.toon(0x6b5b55, { flatShading: true });
    const grassMat = Gfx.toon(0x6fb04a, { flatShading: true });
    [[82, 14, 1.0], [66, -8, 0.78], [48, 22, 0.6]].forEach((cfg, i) => {
      const g = new THREE.Group();
      const top = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.2, 0.8, 8), grassMat);
      g.add(top);
      const rock = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 0.5, 4.2, 8), rockMat);
      rock.position.y = -2.4; g.add(rock);
      const t = new PineTree();
      t.group.position.set(Gfx.rand(-1.2, 1.2), 0.4, Gfx.rand(-1.2, 1.2));
      t.group.scale.setScalar(0.9);
      g.add(t.group);
      const a = (i / 3) * Math.PI * 2 + 1.1;
      g.position.set(Math.cos(a) * cfg[0], cfg[1], Math.sin(a) * cfg[0]);
      g.scale.setScalar(cfg[2] * 1.4);
      g.userData = { y: cfg[1], ph: Math.random() * 6.28 };
      this.group.add(g);
      this.islets.push(g);
    });

    // 預先配置的暫存色，避免每幀 new THREE.Color（防止 GC 抖動）
    this._white = new THREE.Color(0xffffff);
    this._deepBlue = new THREE.Color(0x2a3350);
  }

  update(dt, time, state) {
    // 雲朵環繞漂移 + 上下起伏
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i], u = c.userData;
      u.a += u.sp * dt;
      c.position.set(Math.cos(u.a) * u.r, u.y + Math.sin(time * 0.4 + u.ph) * 1.2, Math.sin(u.a) * u.r);
      c.rotation.y = -u.a + Math.PI / 2;
    }
    for (let i = 0; i < this.islets.length; i++) {
      const g = this.islets[i];
      g.position.y = g.userData.y + Math.sin(time * 0.45 + g.userData.ph) * 0.8;
      g.rotation.y += dt * 0.03;
    }
    // 雲 / 雲海 / 遠山顏色跟著天色走（黃昏染紅、夜晚轉藍）
    if (state.fogColor) {
      this.cloudMat.color.copy(this._white).lerp(state.fogColor, 0.42);
      this.seaMat.color.copy(state.fogColor).lerp(this._white, 0.45);
      this.mountMat.color.copy(state.fogColor).lerp(this._deepBlue, 0.55);
    }
  }
}

/* ===========================================================
 * Fireflies：夜間螢火蟲（只在亮燈時淡入）
 * =========================================================== */
class Fireflies {
  constructor(count) {
    this.n = count || 110;
    const pos = new Float32Array(this.n * 3);
    this.base = new Float32Array(this.n * 4); // x, y, z, phase
    for (let i = 0; i < this.n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Gfx.rand(2, 12);
      this.base[i * 4] = Math.cos(a) * r;
      this.base[i * 4 + 1] = Gfx.rand(0.6, 7.5);
      this.base[i * 4 + 2] = Math.sin(a) * r;
      this.base[i * 4 + 3] = Math.random() * 6.28;
      pos[i * 3] = this.base[i * 4];
      pos[i * 3 + 1] = this.base[i * 4 + 1];
      pos[i * 3 + 2] = this.base[i * 4 + 2];
    }
    const geo = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(pos, 3);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.attr);
    this.mat = new THREE.PointsMaterial({
      color: 0xffe08a, size: 0.55, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending,
      map: Gfx.glowTexture('rgba(255,240,180,1)', 'rgba(255,200,90,0.5)')
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }

  update(dt, time, state) {
    this.mat.opacity = state.lightLevel * 0.95;
    this.points.visible = this.mat.opacity > 0.02;
    if (!this.points.visible) return;
    const a = this.attr.array;
    for (let i = 0; i < this.n; i++) {
      const p = this.base[i * 4 + 3];
      a[i * 3] = this.base[i * 4] + Math.sin(time * 0.7 + p) * 1.3;
      a[i * 3 + 1] = this.base[i * 4 + 1] + Math.sin(time * 1.1 + p * 1.7) * 0.6;
      a[i * 3 + 2] = this.base[i * 4 + 2] + Math.cos(time * 0.6 + p * 1.3) * 1.3;
    }
    this.attr.needsUpdate = true;
  }
}

/* ===========================================================
 * TokyoIslandWorld：組裝整個世界，提供單一 update 入口
 * =========================================================== */
class TokyoIslandWorld {
  constructor(scene, opts) {
    opts = opts || {};
    this.scene = scene;
    this.landmarks = [];

    // --- 浮空島 ---
    this.island = new Island();
    scene.add(this.island.group);

    // --- 東京鐵塔（島中央） ---
    this.tower = new TokyoTower();
    this.tower.group.position.set(0, 0.35, 0);
    this._place(this.tower);

    // --- 日本特色景點 ---
    this.fuji = new MountFuji();
    this.fuji.group.position.set(-5.8, 0.3, -5.1);
    this.fuji.group.scale.setScalar(0.9);
    this._place(this.fuji);

    this.pagoda = new Pagoda();
    this.pagoda.group.position.set(6.0, 0.3, -3.9);
    this.pagoda.group.rotation.y = -0.5;
    this.pagoda.group.scale.setScalar(0.95);
    this._place(this.pagoda);

    this.torii = new Torii();
    this.torii.group.position.set(4.9, 0.3, 5.2);
    this.torii.group.rotation.y = -0.72;
    this._place(this.torii);

    this.houses = new Houses();
    this.houses.group.position.set(-2.6, 0.3, 7.0);
    this.houses.group.rotation.y = 0.35;
    this.houses.group.scale.setScalar(0.88);
    this._place(this.houses);

    // 參道石燈籠：只有正中央那顆帶 PointLight，其餘靠自發光材質
    // （整個場景的 PointLight 總數固定為 7，避免 shader 重新編譯）
    const path = [[3.5, 3.9], [2.4, 2.7], [4.3, -1.6], [-3.4, 2.6], [-6.8, 1.0]];
    path.forEach((p, i) => {
      const l = new StoneLantern(i === 1);
      l.group.position.set(p[0], 0.3, p[1]);
      l.group.scale.setScalar(0.95);
      this._place(l);
    });

    // 楓樹 / 松樹（手選座標，避免與景點重疊）
    const palettes = [
      [0xe8502e, 0xf08b2a, 0xc0392b],
      [0xf2a93b, 0xe8742c, 0xd94f1f],
      [0xd63a2f, 0xff7a3d, 0xb33025],
      [0x8fb83a, 0xe0a62c, 0xd1552a]
    ];
    const trees = [[-9.2, 0.6], [-7.6, 3.4], [8.9, 1.4], [7.0, -7.2], [-3.0, -8.6],
                   [1.6, -9.2], [-8.8, -2.6], [2.8, 8.4], [-1.0, 9.6], [6.6, 3.4]];
    trees.forEach((p, i) => {
      const t = new MapleTree(palettes[i % palettes.length]);
      t.group.position.set(p[0], 0.3, p[1]);
      t.group.rotation.y = Math.random() * 6.28;
      t.group.scale.setScalar(Gfx.rand(0.78, 1.15));
      this._place(t);
    });
    [[-4.6, -2.2], [3.2, -6.0], [-0.4, -5.2]].forEach(p => {
      const t = new PineTree();
      t.group.position.set(p[0], 0.3, p[1]);
      t.group.scale.setScalar(Gfx.rand(0.7, 1.0));
      this._place(t);
    });

    // --- 楓葉粒子 ---
    this.leaves = new MapleLeafSystem(opts.maxLeaves || 1400);
    this.leaves.setCount(opts.leafCount || 700);
    scene.add(this.leaves.mesh);

    // --- 螢火蟲（掛在島上，跟著島浮動） ---
    this.fireflies = new Fireflies(110);
    this.island.deck.add(this.fireflies.points);

    // --- 雲 / 遠景 ---
    this.clouds = new CloudLayer(scene, { clouds: opts.clouds || 6 });
  }

  _place(landmark) {
    this.island.deck.add(landmark.group);
    this.landmarks.push(landmark);
  }

  /** 每幀更新（deltaTime 驅動） */
  update(dt, time, state) {
    this.island.update(dt, time, state);
    for (let i = 0; i < this.landmarks.length; i++) {
      this.landmarks[i].update(dt, time, state);
    }
    this.leaves.update(dt, time);
    this.fireflies.update(dt, time, state);
    this.clouds.update(dt, time, state);
  }
}

window.Gfx = Gfx;
window.TokyoIslandWorld = TokyoIslandWorld;
window.DayNightCycle = DayNightCycle;
window.MapleLeafSystem = MapleLeafSystem;
