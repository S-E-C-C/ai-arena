/* ============================================================================
 * 浮空東京島・楓葉物語  —  Floating Tokyo Island with Maple Leaves
 * ----------------------------------------------------------------------------
 * 原生 HTML + CSS + Three.js r149（global build，無打包、無後端）
 *
 * 模組一覽（皆為 ES2015 class，集中於本檔，依序宣告）：
 *   0. CONFIG / 工具函式
 *   1. ToonLibrary        — 卡通材質工廠（共用 gradientMap）
 *   2. Landmark           — 景點基底類別（統一的「燈具」註冊與亮燈控制）
 *   3. Island             — 浮空島本體（地形、樹木、池塘、瀑布、水晶、浮動）
 *   4. TokyoTower         — 東京鐵塔（InstancedMesh 桁架 + 夜間點燈）
 *   5. MountFuji / ToriiGate / Pagoda / Village — 日本特色景點
 *   6. MapleLeafSystem    — 楓葉粒子（物件池 + InstancedMesh）
 *   7. Sky / Backdrop / CloudField / FloatingRocks — 天空、遠山、雲、浮石
 *   8. DayNightCycle      — 15 秒日夜循環（關鍵影格插值）
 *   9. OrbitController    — 自製拖曳旋轉相機
 *  10. AmbientAudio       — Web Audio 環境音（依日夜變化）
 *  11. HUD                — DOM 介面
 *  12. App                — 組裝、requestAnimationFrame 主迴圈、RWD
 * ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------------
   * 啟動檢查
   * ---------------------------------------------------------------------- */
  var fatalEl = document.getElementById('fatal');
  function fatal(msg) {
    if (!fatalEl) return;
    fatalEl.textContent = msg;
    fatalEl.hidden = false;
  }
  if (!window.THREE) {
    fatal('Three.js 載入失敗：請確認網路可連線至 CDN（jsDelivr / unpkg / cdnjs）後重新整理。');
    return;
  }
  var THREE = window.THREE;

  // 色彩管理：材質顏色以 sRGB 指定、內部以線性空間計算、輸出再轉回 sRGB。
  // r149 用 legacyMode=false；r150+ 改名為 enabled=true，兩者都相容處理。
  if (THREE.ColorManagement) {
    if ('enabled' in THREE.ColorManagement) THREE.ColorManagement.enabled = true;
    else THREE.ColorManagement.legacyMode = false;
  }

  /* ========================================================================
   * 0. CONFIG / 工具函式
   * ====================================================================== */
  var TAU = Math.PI * 2;

  var CONFIG = {
    cycleSeconds: 15,          // 一次完整日夜輪轉的秒數（1× 速度）
    sunOffset: 0.07,           // 太陽軌道相位：t=0.18 正午、t=0.43 日落、t=0.93 日出
    // 四個時段在循環 t∈[0,1) 中的起點
    phases: [
      { id: 'day',   from: 0.00, zh: '白天', en: 'Day',   color: '#6ec4ff' },
      { id: 'dusk',  from: 0.33, zh: '黃昏', en: 'Dusk',  color: '#ff9d57' },
      { id: 'night', from: 0.50, zh: '夜晚', en: 'Night', color: '#232a6b' },
      { id: 'dawn',  from: 0.86, zh: '黎明', en: 'Dawn',  color: '#ff9fb4' }
    ],
    lightsOnAt: 0.33,          // 黃昏開始 → 亮燈
    lightsOffAt: 0.80,         // 黎明 (0.86) 之前 → 熄燈（0.85 時已全暗）
    lightRamp: 0.05,           // 亮/熄燈漸變所佔的循環比例（約 0.75 秒）
    speeds: [1, 2, 4, 8],
    leafCapacity: 2400,        // 楓葉物件池容量（固定，不再配置）
    leafRadius: 21,            // 楓葉飄落的圓柱空間半徑
    leafTop: 21,
    leafBottom: -15
  };

  // 島上景點配置（島的本地座標，y=0 為草地表面）
  var LAYOUT = {
    fuji:   { x: -5.0, z: -4.3, radius: 4.0, top: 0.7, height: 5.2 },
    pagoda: { x: 6.4, z: -3.6 },
    torii:  { x: 5.2, z: 6.2 },
    pond:   { x: -6.3, z: 4.3, rx: 2.3, rz: 1.5 },
    houses: [
      { x: 9.0, z: 1.6, rot: -Math.PI / 2 - 0.2 },
      { x: -9.2, z: -0.2, rot: Math.PI / 2 + 0.1 },
      { x: -2.2, z: 8.9, rot: 0.15 },
      { x: 1.8, z: -8.8, rot: Math.PI - 0.2 }
    ],
    poles: [[5.0, 2.7], [1.7, 5.5], [-2.4, 6.3]]
  };

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function smoothstep(a, b, x) { return smooth(clamp01((x - a) / (b - a))); }

  /** 可重現的亂數（mulberry32），讓場景佈局每次載入都一致。 */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** '#rrggbb' → [r,g,b]（0~1，sRGB 值） */
  function hexToRGB(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  /** 把 sRGB 陣列寫入 THREE.Color（轉為線性工作空間）。 */
  function setSRGB(color, rgb) {
    color.setRGB(rgb[0], rgb[1], rgb[2]);
    color.convertSRGBToLinear();
    return color;
  }

  /** 富士山側面輪廓：v=0 山腳、v=1 山頂；凹曲線讓山形更像富士。 */
  function fujiProfile(v) {
    var F = LAYOUT.fuji;
    return F.top + (F.radius - F.top) * Math.pow(1 - v, 1.6);
  }

  /** 轉成非索引幾何並重算法線 → 低多邊形的「切面」卡通感。 */
  function faceted(geo) {
    var g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    return g;
  }

  /** 屋頂用三角柱：屋脊沿 X 軸、底面 y=0、頂點朝上。 */
  function roofPrism(depth, height, length) {
    var hw = depth / 2, hl = length / 2;
    var A = [-hl, 0, -hw], B = [-hl, 0, hw], C = [-hl, height, 0];
    var D = [hl, 0, -hw], E = [hl, 0, hw], F = [hl, height, 0];
    var tris = [B, E, F, B, F, C, D, A, C, D, C, F, A, B, C, E, D, F, A, D, E, A, E, B];
    var arr = new Float32Array(tris.length * 3);
    for (var i = 0; i < tris.length; i++) arr.set(tris[i], i * 3);
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.computeVertexNormals();
    return g;
  }

  /** 柔光貼圖（Canvas 產生，無外部素材），用於光暈 Sprite 與燈泡粒子。 */
  function makeGlowTexture() {
    var c = document.createElement('canvas');
    c.width = c.height = 128;
    var ctx = c.getContext('2d');
    var g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.72)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.22)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  /** 瀑布水流貼圖：半透明藍底 + 白色水絲，之後以 UV 位移做流動。 */
  function makeWaterfallTexture() {
    var c = document.createElement('canvas');
    c.width = 64; c.height = 128;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#8fdcff';
    ctx.fillRect(0, 0, 64, 128);
    var rng = mulberry32(7);
    for (var i = 0; i < 26; i++) {
      var x = rng() * 64, y = rng() * 128, h = 14 + rng() * 40;
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + rng() * 0.5).toFixed(2) + ')';
      ctx.fillRect(x, y, 2 + rng() * 3, h);
      ctx.fillRect(x, y - 128, 2 + rng() * 3, h);   // 上下可無縫重複
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  function makeGlow(tex, color, size) {
    var mat = new THREE.SpriteMaterial({
      map: tex, color: color, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    var s = new THREE.Sprite(mat);
    s.scale.set(size, size, 1);
    s.visible = false;
    return s;
  }

  // 共用的單位幾何（以 scale 調整尺寸，減少 GPU buffer 數量）
  var GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    sphere: new THREE.SphereGeometry(1, 20, 14),
    blob: new THREE.IcosahedronGeometry(1, 1),
    puff: new THREE.IcosahedronGeometry(1, 2)
  };

  function shadowed(m) { m.castShadow = true; m.receiveShadow = true; return m; }

  function addBox(parent, mat, w, h, d, x, y, z) {
    var m = shadowed(new THREE.Mesh(GEO.box, mat));
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  function addCyl(parent, mat, rTop, rBottom, h, seg, x, y, z) {
    var m = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat));
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  function addBall(parent, mat, rx, ry, rz, x, y, z) {
    var m = shadowed(new THREE.Mesh(GEO.sphere, mat));
    m.scale.set(rx, ry, rz);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  /* ========================================================================
   * 1. ToonLibrary — 卡通材質工廠
   *    MeshToonMaterial + 5 階 gradientMap（NearestFilter）→ 明暗呈現色階斷層
   * ====================================================================== */
  class ToonLibrary {
    constructor() {
      this.gradientMap = ToonLibrary.createGradientMap();
      this._shared = new Map();
    }

    /** N·L 由 -1~1 對應到 5 個色階：兩階陰影、一階中間調、兩階亮部。 */
    static createGradientMap() {
      var steps = [72, 72, 150, 222, 255];
      var data = new Uint8Array(steps.length * 4);
      for (var i = 0; i < steps.length; i++) {
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = steps[i];
        data[i * 4 + 3] = 255;
      }
      var tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
      tex.minFilter = tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      return tex;
    }

    /** 共用（快取）材質：同色只建立一次，請勿修改其屬性。 */
    get(color) {
      var m = this._shared.get(color);
      if (!m) {
        m = this.make(color);
        this._shared.set(color, m);
      }
      return m;
    }

    /** 獨立材質：可安全地動畫 emissive / opacity 等屬性。 */
    make(color, opts) {
      var params = { color: color, gradientMap: this.gradientMap };
      if (opts) for (var k in opts) params[k] = opts[k];
      return new THREE.MeshToonMaterial(params);
    }
  }

  /* ========================================================================
   * 2. Landmark — 景點基底類別
   *    每個景點把自己的「燈具」（自發光材質 / PointLight / 光暈）註冊進來，
   *    由 DayNightCycle 算出的 lightLevel (0~1) 統一驅動。
   * ====================================================================== */
  class Landmark {
    constructor(name) {
      this.name = name;
      this.group = new THREE.Group();
      this.group.name = name;
      this.lamps = [];
    }

    /**
     * @param {number} delay   0~1，數值越大越晚亮（做出「一盞一盞點亮」的層次）
     * @param {function} apply 接收 k (0~1) 並套用到材質或燈光
     * @param {number} flicker 0~1，燭火閃爍幅度
     */
    addLamp(delay, apply, flicker) {
      this.lamps.push({ delay: delay, apply: apply, flicker: flicker || 0, seed: this.lamps.length * 1.731 + 0.4 });
    }
    lampEmissive(material, hex, max, delay, flicker) {
      material.emissive.set(hex);
      material.emissiveIntensity = 0;
      this.addLamp(delay, function (k) { material.emissiveIntensity = k * max; }, flicker);
    }
    lampLight(light, max, delay, flicker) {
      light.intensity = 0;
      this.addLamp(delay, function (k) { light.intensity = k * max; }, flicker);
    }
    lampGlow(sprite, max, delay, flicker) {
      this.addLamp(delay, function (k) {
        sprite.material.opacity = k * max;
        sprite.visible = k > 0.004;
      }, flicker);
    }

    /**
     * 燈光控制核心：
     *   level 是全域亮燈進度（黃昏 0→1、黎明前 1→0）。
     *   每盞燈有自己的 delay，實際亮度 k = smooth((level - delay*0.6) / 0.4)，
     *   因此 level 線性上升時，各燈會依序、各自平滑地亮起；熄燈時反向依序熄滅。
     */
    setLightLevel(level, time) {
      var lamps = this.lamps;
      for (var i = 0; i < lamps.length; i++) {
        var L = lamps[i];
        var k = smooth(clamp01((level - L.delay * 0.6) / 0.4));
        if (L.flicker > 0 && k > 0) {
          k *= 1 - L.flicker * (0.5 + 0.5 * Math.sin(time * 9.1 + L.seed) * Math.sin(time * 5.3 + L.seed * 2.3));
        }
        L.apply(k);
      }
    }

    update(/* dt, time, level */) {}
  }

  /* ========================================================================
   * 3. Island — 浮空島
   * ====================================================================== */
  class Island {
    constructor(lib, rng, glowTex) {
      this.group = new THREE.Group();
      this.group.name = 'Island';
      this.baseRadius = 12;
      this.bob = 0;                 // 目前的浮動位移（給楓葉落地使用）
      this._koi = [];
      this._crystalMat = null;
      this._crystalGlows = [];
      this._fallTex = null;

      this._buildTerrain(lib);
      this._buildCrystals(lib, glowTex);
      this._buildPond(lib);
      this._buildWaterfall(lib);
      this._buildPath(lib);
      this._plantTrees(lib, rng);
      this._scatterRocks(lib, rng);
    }

    /** 島的不規則海岸線：以數個整數倍頻的正弦疊加，保證 0/2π 接縫連續。 */
    rimRadius(theta) {
      return this.baseRadius * (1 +
        0.05 * Math.sin(3 * theta + 0.6) +
        0.03 * Math.sin(5 * theta + 1.9) +
        0.015 * Math.sin(8 * theta + 0.3));
    }

    /** 岩石底座的外形：v=1 為頂部、v=0 為底部尖端（水晶與岩錐也用它貼齊表面）。 */
    rockRadius(theta, v) {
      return this.rimRadius(theta) * 0.86 * Math.pow(v, 0.62) * (1 + 0.1 * Math.sin(theta * 4 + v * 7));
    }
    rockY(v) { return -2.7 - (1 - v) * 8.2; }

    /**
     * 查詢 (x,z) 處的地表高度（島的本地座標）；不在島上回傳 -1。
     * 楓葉用它判斷是否「落地」，富士山的斜坡也會接住葉子。
     */
    heightAt(x, z) {
      var d2 = x * x + z * z;
      if (d2 > 182) return -1;
      var rim = this.rimRadius(Math.atan2(z, x)) * 0.97;
      if (d2 > rim * rim) return -1;
      var F = LAYOUT.fuji;
      var fd = Math.hypot(x - F.x, z - F.z);
      if (fd < F.radius) {
        if (fd <= F.top) return F.height;
        return F.height * (1 - Math.pow((fd - F.top) / (F.radius - F.top), 1 / 1.6));
      }
      return 0;
    }

    _buildTerrain(lib) {
      var self = this;
      var i, x, y, z, d, th, rim, p;

      // --- 草地層：頂面平整、下緣做成波浪狀的「草裙」 ---
      var grassGeo = new THREE.CylinderGeometry(1, 1, 1, 104, 1);
      p = grassGeo.attributes.position;
      for (i = 0; i < p.count; i++) {
        x = p.getX(i); y = p.getY(i); z = p.getZ(i);
        d = Math.hypot(x, z);
        if (d < 1e-4) { p.setY(i, y > 0 ? 0 : -0.8); continue; }
        th = Math.atan2(z, x);
        rim = self.rimRadius(th);
        if (y > 0) {
          p.setXYZ(i, x / d * rim, 0, z / d * rim);
        } else {
          var wave = 0.5 + 0.5 * Math.sin(th * 13);
          p.setXYZ(i, x / d * rim * 1.025, -0.5 - 0.42 * wave, z / d * rim * 1.025);
        }
      }
      grassGeo.computeVertexNormals();
      var grass = new THREE.Mesh(grassGeo, lib.get('#7fd45e'));
      grass.receiveShadow = true;
      this.group.add(grass);

      // --- 土層 ---
      var dirtGeo = new THREE.CylinderGeometry(1, 1, 1, 26, 2);
      p = dirtGeo.attributes.position;
      var dirtR = [0.84, 0.93, 0.985], dirtY = [-3.0, -1.7, -0.45];
      for (i = 0; i < p.count; i++) {
        x = p.getX(i); y = p.getY(i); z = p.getZ(i);
        d = Math.hypot(x, z);
        var row = clamp(Math.round((y + 0.5) * 2), 0, 2);     // 0 = 底環, 1 = 中環, 2 = 頂環
        if (d < 1e-4) { p.setY(i, dirtY[row]); continue; }
        th = Math.atan2(z, x);
        var rr = self.rimRadius(th) * dirtR[row] * (1 + 0.025 * Math.sin(th * 7 + row * 2.1));
        p.setXYZ(i, x / d * rr, dirtY[row], z / d * rr);
      }
      var dirt = new THREE.Mesh(faceted(dirtGeo), lib.get('#c98f5c'));
      dirt.castShadow = true;
      this.group.add(dirt);

      // --- 岩石底座：倒錐形，頂點色由上到下漸深 ---
      var rockGeo = new THREE.CylinderGeometry(1, 1, 1, 15, 5);
      p = rockGeo.attributes.position;
      var colors = new Float32Array(p.count * 3);
      var cTop = new THREE.Color('#a8826c'), cBottom = new THREE.Color('#5e4a5e'), tmp = new THREE.Color();
      for (i = 0; i < p.count; i++) {
        x = p.getX(i); y = p.getY(i); z = p.getZ(i);
        var v = clamp01(y + 0.5);                 // 0=底部尖端, 1=頂部
        d = Math.hypot(x, z);
        var ny = self.rockY(v);
        if (d < 1e-4) {
          p.setY(i, ny);
        } else {
          th = Math.atan2(z, x);
          var r = self.rockRadius(th, v);
          if (v > 0.01 && v < 0.99) ny += 0.4 * Math.sin(th * 3 + v * 5);
          p.setXYZ(i, x / d * r, ny, z / d * r);
        }
        tmp.copy(cBottom).lerp(cTop, v);
        colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
      }
      rockGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      var rock = new THREE.Mesh(faceted(rockGeo), lib.make('#ffffff', { vertexColors: true }));
      this.group.add(rock);

      // --- 垂掛的小岩錐 ---
      var spikeGeo = faceted(new THREE.ConeGeometry(1, 1, 6));
      var spikeMat = lib.get('#8a6c66');
      // [角度, v(高度比例), 半徑, 長度]：錐底埋進岩壁、尖端朝下突出
      var spikes = [[0.3, 0.72, 1.3, 3.6], [1.5, 0.6, 1.1, 3.0], [2.7, 0.78, 1.2, 3.4], [3.9, 0.64, 1.0, 2.8], [4.9, 0.8, 1.1, 3.0], [5.7, 0.55, 0.9, 2.6]];
      for (i = 0; i < spikes.length; i++) {
        var s = spikes[i];
        var sr = self.rockRadius(s[0], s[1]) * 0.8;
        var cone = new THREE.Mesh(spikeGeo, spikeMat);
        cone.scale.set(s[2], s[3], s[2]);
        cone.rotation.x = Math.PI;
        cone.rotation.y = i * 1.3;
        cone.position.set(Math.cos(s[0]) * sr, self.rockY(s[1]) + 0.3 - s[3] / 2, Math.sin(s[0]) * sr);
        this.group.add(cone);
      }

      // --- 草地色塊（讓頂面更有層次） ---
      var patchGeo = new THREE.CylinderGeometry(1, 1, 0.04, 22);
      var patches = [[2.5, -5.0, 2.2, '#96df6b'], [-2.5, 3.6, 2.6, '#96df6b'], [7.5, 3.8, 1.7, '#b7e06c'],
        [-8.4, 1.8, 1.4, '#96df6b'], [0.8, 6.6, 1.5, '#b7e06c'], [-1.4, -7.6, 1.9, '#6cc457'], [3.6, 2.2, 1.3, '#6cc457']];
      for (i = 0; i < patches.length; i++) {
        var pt = patches[i];
        var patch = new THREE.Mesh(patchGeo, lib.get(pt[3]));
        patch.scale.set(pt[2], 1, pt[2] * 0.78);
        patch.rotation.y = i * 0.9;
        patch.position.set(pt[0], 0.02, pt[1]);
        patch.receiveShadow = true;
        this.group.add(patch);
      }
    }

    /** 島底的發光水晶：白天微亮、夜晚更亮（材質自發光 + 光暈 Sprite）。 */
    _buildCrystals(lib, glowTex) {
      var mat = this._crystalMat = lib.make('#7ff5e6', { emissive: '#35e0d0', emissiveIntensity: 0.4 });
      var geo = faceted(new THREE.OctahedronGeometry(1, 0));
      // [角度, v(高度比例), 大小]：位置貼在岩石表面，一半嵌入岩壁
      var spots = [[0.95, 0.7, 0.55], [2.1, 0.5, 0.7], [3.3, 0.62, 0.6], [4.4, 0.42, 0.5], [5.3, 0.66, 0.5], [1.5, 0.3, 0.45]];
      for (var i = 0; i < spots.length; i++) {
        var s = spots[i];
        var cr = this.rockRadius(s[0], s[1]) * 0.97;
        var c = new THREE.Mesh(geo, mat);
        c.scale.set(s[2], s[2] * 2.1, s[2]);
        c.position.set(Math.cos(s[0]) * cr, this.rockY(s[1]), Math.sin(s[0]) * cr);
        c.rotation.set(0.5 * Math.sin(i * 2.1), i, 0.6 * Math.cos(i * 1.7));
        this.group.add(c);
        var glow = makeGlow(glowTex, '#58f0e0', s[2] * 5.5);
        glow.position.copy(c.position);
        glow.visible = true;
        this.group.add(glow);
        this._crystalGlows.push(glow);
      }
    }

    _buildPond(lib) {
      var P = LAYOUT.pond, g = this.group, i;
      var water = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.06, 30),
        lib.make('#53c4ee', { emissive: '#0e4a86', emissiveIntensity: 0.35 }));
      water.scale.set(P.rx, 1, P.rz);
      water.position.set(P.x, 0.045, P.z);
      water.receiveShadow = true;
      g.add(water);

      // 池畔石頭
      var stoneGeo = faceted(new THREE.DodecahedronGeometry(1, 0));
      var stoneMat = lib.get('#c3bccb');
      for (i = 0; i < 12; i++) {
        var a = i / 12 * TAU + 0.2;
        if (Math.abs(Math.sin(a)) > 0.93) continue;       // 橋頭留空
        var st = shadowed(new THREE.Mesh(stoneGeo, stoneMat));
        var sc = 0.2 + 0.12 * Math.abs(Math.sin(i * 2.7));
        st.scale.set(sc * 1.2, sc * 0.8, sc);
        st.rotation.y = i * 1.9;
        st.position.set(P.x + Math.cos(a) * (P.rx + 0.12), 0.1, P.z + Math.sin(a) * (P.rz + 0.12));
        g.add(st);
      }

      // 睡蓮
      var padMat = lib.get('#3faa62');
      var pads = [[0.9, 0.5, 0.26], [-1.2, -0.4, 0.22], [-0.6, 0.7, 0.18], [1.3, -0.5, 0.17]];
      for (i = 0; i < pads.length; i++) {
        var pad = new THREE.Mesh(new THREE.CylinderGeometry(pads[i][2], pads[i][2], 0.03, 10), padMat);
        pad.position.set(P.x + pads[i][0], 0.09, P.z + pads[i][1]);
        g.add(pad);
      }

      // 錦鯉：沿橢圓路徑游動
      var koiColors = ['#ff7a2a', '#ffffff', '#ff4a3a'];
      for (i = 0; i < 3; i++) {
        var koi = new THREE.Mesh(GEO.sphere, lib.get(koiColors[i]));
        koi.scale.set(0.2, 0.05, 0.08);
        g.add(koi);
        this._koi.push({ mesh: koi, offset: i * 2.2, speed: (i % 2 ? -1 : 1) * (0.5 + i * 0.13), k: 0.48 + i * 0.14 });
      }

      // 紅色太鼓橋：以壓扁的半圓環面構成橋面與欄杆
      var bridge = new THREE.Group();
      var red = lib.get('#dc412e');
      var deck = shadowed(new THREE.Mesh(new THREE.TorusGeometry(1, 0.07, 6, 16, Math.PI), red));
      deck.scale.set(1.9, 0.62, 6);
      bridge.add(deck);
      for (i = -1; i <= 1; i += 2) {
        var rail = shadowed(new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 5, 16, Math.PI), red));
        rail.scale.set(1.9, 0.62, 1);
        rail.position.set(0, 0.3, i * 0.42);
        bridge.add(rail);
        addCyl(bridge, red, 0.05, 0.05, 0.5, 6, 1.88, 0.22, i * 0.42);
        addCyl(bridge, red, 0.05, 0.05, 0.5, 6, -1.88, 0.22, i * 0.42);
        addCyl(bridge, red, 0.04, 0.04, 0.36, 6, 0, 0.8, i * 0.42);
      }
      bridge.rotation.y = Math.PI / 2;
      bridge.position.set(P.x, 0.02, P.z);
      g.add(bridge);
    }

    /** 從池塘流向島緣的小溪 + 瀑布（三段遞減透明度，UV 位移產生流動）。 */
    _buildWaterfall(lib) {
      var P = LAYOUT.pond, g = this.group;
      var th = Math.atan2(P.z, P.x);
      var rim = this.rimRadius(th) * 1.03;
      var cx = Math.cos(th), cz = Math.sin(th);
      var startR = Math.hypot(P.x, P.z) + 1.6;

      var stream = new THREE.Mesh(GEO.box, lib.make('#53c4ee', { emissive: '#0e4a86', emissiveIntensity: 0.35 }));
      stream.scale.set(rim - startR + 0.2, 0.06, 0.7);
      stream.position.set(cx * (startR + rim) / 2, 0.035, cz * (startR + rim) / 2);
      stream.rotation.y = -th;
      stream.receiveShadow = true;
      g.add(stream);

      var tex = this._fallTex = makeWaterfallTexture();
      tex.repeat.set(1, 1.5);
      var segs = [[0.0, 3.2, 0.88], [3.2, 3.0, 0.6], [6.2, 2.8, 0.3]];
      for (var i = 0; i < segs.length; i++) {
        var mat = new THREE.MeshBasicMaterial({
          map: tex, transparent: true, opacity: segs[i][2], side: THREE.DoubleSide, depthWrite: false
        });
        var plane = new THREE.Mesh(new THREE.PlaneGeometry(0.7 + i * 0.12, segs[i][1]), mat);
        plane.position.set(cx * (rim + 0.06), 0.04 - segs[i][0] - segs[i][1] / 2, cz * (rim + 0.06));
        plane.rotation.y = Math.PI / 2 - th;
        g.add(plane);
      }
    }

    _buildPath(lib) {
      var T = LAYOUT.torii;
      var geo = new THREE.CylinderGeometry(0.3, 0.34, 0.07, 9);
      var mat = lib.get('#e2dacb');
      var n = 9;
      for (var i = 0; i < n; i++) {
        var u = i / (n - 1);
        var x = lerp(2.0, T.x * 1.16, u), z = lerp(2.3, T.z * 1.16, u);
        var side = (i % 2 ? 1 : -1) * 0.16;
        var stone = new THREE.Mesh(geo, mat);
        stone.position.set(x + side * 0.77, 0.035, z - side * 0.64);
        stone.rotation.y = i * 1.1;
        stone.scale.set(1 + 0.2 * Math.sin(i * 3.1), 1, 0.85);
        stone.receiveShadow = true;
        this.group.add(stone);
      }
    }

    /** 以 InstancedMesh 批次繪製所有樹（楓樹 + 松樹只用 3 個 draw call）。 */
    _plantTrees(lib, rng) {
      var self = this, i, j;
      var F = LAYOUT.fuji, T = LAYOUT.torii, PG = LAYOUT.pagoda, P = LAYOUT.pond;
      var obstacles = [[0, 0, 4.2], [F.x, F.z, F.radius + 0.6], [PG.x, PG.z, 2.2], [T.x, T.z, 2.5], [P.x, P.z, 3.1], [-4.2, 2.6, 0.9]];
      LAYOUT.houses.forEach(function (h) { obstacles.push([h.x, h.z, 1.5]); });
      LAYOUT.poles.forEach(function (q) { obstacles.push([q[0], q[1], 0.8]); });

      // 點到「鳥居 → 鐵塔」參道線段的距離，避免樹長在路上
      function pathDistance(x, z) {
        var ax = 1.6, az = 1.9, bx = T.x * 1.2, bz = T.z * 1.2;
        var dx = bx - ax, dz = bz - az;
        var u = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
        return Math.hypot(x - (ax + dx * u), z - (az + dz * u));
      }

      var trees = [], guard = 0;
      while (trees.length < 30 && guard++ < 4000) {
        var a = rng() * TAU, r = Math.sqrt(rng()) * 11.2;
        if (r > self.rimRadius(a) - 1.1) continue;
        var x = Math.cos(a) * r, z = Math.sin(a) * r, ok = true;
        for (i = 0; i < obstacles.length && ok; i++) {
          if (Math.hypot(x - obstacles[i][0], z - obstacles[i][1]) < obstacles[i][2]) ok = false;
        }
        if (ok && pathDistance(x, z) < 1.2) ok = false;
        for (i = 0; i < trees.length && ok; i++) {
          if (Math.hypot(x - trees[i].x, z - trees[i].z) < 1.55) ok = false;
        }
        if (!ok) continue;
        trees.push({ x: x, z: z, s: 0.78 + rng() * 0.62, pine: rng() < 0.27, hue: Math.floor(rng() * 6), rot: rng() * TAU });
      }
      this.treeCount = trees.length;

      var maples = trees.filter(function (t) { return !t.pine; });
      var pines = trees.filter(function (t) { return t.pine; });
      var dummy = new THREE.Object3D(), color = new THREE.Color();

      var trunkGeo = new THREE.CylinderGeometry(0.09, 0.15, 1, 6);
      trunkGeo.translate(0, 0.5, 0);
      var trunks = new THREE.InstancedMesh(trunkGeo, lib.make('#7b5238'), trees.length);
      for (i = 0; i < trees.length; i++) {
        var t = trees[i];
        dummy.position.set(t.x, 0, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.set(t.s, (t.pine ? 0.7 : 1.25) * t.s, t.s);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
      }

      // 楓樹：每棵 3 顆葉團，紅 / 橘 / 金的秋色
      var mapleColors = ['#e8432c', '#f26a22', '#f89a1f', '#f5c22b', '#d63330', '#ff8440'];
      var blobs = new THREE.InstancedMesh(GEO.blob, lib.make('#ffffff'), Math.max(1, maples.length * 3));
      var blobDefs = [[0, 0.62, 0, 0.78, 1.0], [0.46, 0.28, 0.22, 0.56, 0.86], [-0.42, 0.34, -0.26, 0.52, 1.12]];
      for (i = 0; i < maples.length; i++) {
        var m = maples[i];
        var h = 1.25 * m.s;
        var cs = Math.cos(m.rot), sn = Math.sin(m.rot);
        for (j = 0; j < 3; j++) {
          var b = blobDefs[j];
          dummy.position.set(m.x + (b[0] * cs - b[2] * sn) * m.s, h + b[1] * m.s, m.z + (b[0] * sn + b[2] * cs) * m.s);
          dummy.rotation.set(0, m.rot + j, 0);
          dummy.scale.set(b[3] * m.s, b[3] * m.s * 0.86, b[3] * m.s);
          dummy.updateMatrix();
          blobs.setMatrixAt(i * 3 + j, dummy.matrix);
          color.set(mapleColors[(m.hue + (j === 2 ? 1 : 0)) % mapleColors.length]).multiplyScalar(b[4] > 1 ? 1 : b[4]);
          blobs.setColorAt(i * 3 + j, color);
        }
      }

      // 松樹：三層圓錐
      var coneGeo = new THREE.ConeGeometry(1, 1, 7);
      coneGeo.translate(0, 0.5, 0);
      var cones = new THREE.InstancedMesh(coneGeo, lib.make('#ffffff'), Math.max(1, pines.length * 3));
      var coneDefs = [[0.8, 1.0, 0.42, '#2f9a63'], [0.62, 0.9, 0.98, '#38a86c'], [0.42, 0.8, 1.52, '#48b97b']];
      for (i = 0; i < pines.length; i++) {
        var pn = pines[i];
        for (j = 0; j < 3; j++) {
          var c = coneDefs[j];
          dummy.position.set(pn.x, c[2] * pn.s, pn.z);
          dummy.rotation.set(0, pn.rot + j * 0.5, 0);
          dummy.scale.set(c[0] * pn.s, c[1] * pn.s, c[0] * pn.s);
          dummy.updateMatrix();
          cones.setMatrixAt(i * 3 + j, dummy.matrix);
          cones.setColorAt(i * 3 + j, color.set(c[3]));
        }
      }
      if (!maples.length) blobs.count = 0;
      if (!pines.length) cones.count = 0;

      [trunks, blobs, cones].forEach(function (im) {
        im.castShadow = true;
        im.receiveShadow = true;
        im.frustumCulled = false;       // r149 的 InstancedMesh 沒有整體包圍球，避免誤裁切
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        self.group.add(im);
      });
    }

    _scatterRocks(lib, rng) {
      var geo = faceted(new THREE.DodecahedronGeometry(1, 0));
      var n = 14;
      var rocks = new THREE.InstancedMesh(geo, lib.make('#bdb6c6'), n);
      var dummy = new THREE.Object3D();
      for (var i = 0; i < n; i++) {
        var a = rng() * TAU;
        var r = this.rimRadius(a) * (0.72 + rng() * 0.2);
        var s = 0.14 + rng() * 0.22;
        dummy.position.set(Math.cos(a) * r, s * 0.4, Math.sin(a) * r);
        dummy.rotation.set(rng() * 3, rng() * 3, rng() * 3);
        dummy.scale.set(s * 1.3, s, s);
        dummy.updateMatrix();
        rocks.setMatrixAt(i, dummy.matrix);
      }
      rocks.castShadow = true;
      rocks.receiveShadow = true;
      rocks.frustumCulled = false;
      this.group.add(rocks);
    }

    update(dt, time, level) {
      // 島體浮動：兩個不同頻率的正弦疊加，並帶一點點傾斜，看起來像真的漂在空中
      this.bob = Math.sin(time * 0.85) * 0.34 + Math.sin(time * 0.37 + 1.2) * 0.12;
      this.group.position.y = this.bob;
      this.group.rotation.z = Math.sin(time * 0.43) * 0.012;
      this.group.rotation.x = Math.cos(time * 0.36) * 0.01;

      // 錦鯉
      var P = LAYOUT.pond;
      for (var i = 0; i < this._koi.length; i++) {
        var k = this._koi[i];
        var a = time * k.speed + k.offset;
        var tx = -Math.sin(a) * P.rx * k.speed, tz = Math.cos(a) * P.rz * k.speed;
        k.mesh.position.set(P.x + Math.cos(a) * P.rx * k.k, 0.085, P.z + Math.sin(a) * P.rz * k.k);
        k.mesh.rotation.y = Math.atan2(-tz, tx);
      }

      // 瀑布流動
      if (this._fallTex) this._fallTex.offset.y = (time * 0.9) % 1;

      // 水晶呼吸光
      var pulse = 0.35 + 0.65 * level + 0.12 * Math.sin(time * 1.7);
      this._crystalMat.emissiveIntensity = pulse;
      for (var j = 0; j < this._crystalGlows.length; j++) {
        this._crystalGlows[j].material.opacity = 0.12 + 0.4 * level + 0.06 * Math.sin(time * 1.7 + j);
      }
    }
  }

  /* ========================================================================
   * 4. TokyoTower — 東京鐵塔
   *    所有桁架（塔腳、橫樑、X 斜撐）以單一 InstancedMesh 繪製，
   *    以 instanceColor 做出國際橘 / 白相間的塗裝。
   * ====================================================================== */
  class TokyoTower extends Landmark {
    constructor(lib, glowTex) {
      super('TokyoTower');
      var g = this.group, self = this, i, k;
      var H = 9.8, W0 = 2.7, WT = 0.3;
      // 塔身半寬隨高度內縮的曲線（類似艾菲爾 / 東京鐵塔的拋物線外型）
      function halfW(y) { return WT + (W0 - WT) * Math.pow(1 - y / H, 2.1); }
      var levels = [0, 1.5, 2.9, 4.0, 5.0, 6.1, 7.1, 8.1, 9.0, 9.8];
      var ORANGE = new THREE.Color('#ff5722'), WHITE = new THREE.Color('#fff4e8');
      var SIGN = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
      function corner(y, s) { return new THREE.Vector3(s[0] * halfW(y), y, s[1] * halfW(y)); }

      var beams = [];
      function beam(a, b, t, c) { beams.push({ a: a, b: b, t: t, c: c }); }
      for (i = 0; i < levels.length - 1; i++) {
        var y0 = levels[i], y1 = levels[i + 1];
        var col = i % 2 === 0 ? ORANGE : WHITE;
        var th = lerp(0.26, 0.1, i / (levels.length - 2));
        for (k = 0; k < 4; k++) {
          var s = SIGN[k], n = SIGN[(k + 1) % 4];
          beam(corner(y0, s), corner(y1, s), th, col);                    // 塔腳
          beam(corner(y1, s), corner(y1, n), th * 0.7, col);              // 水平橫樑
          if (i >= 2) {                                                   // X 形斜撐
            beam(corner(y0, s), corner(y1, n), th * 0.42, col);
            beam(corner(y0, n), corner(y1, s), th * 0.42, col);
          } else {                                                        // 低層：Λ 形拱
            var mid = corner(y1, s).lerp(corner(y1, n), 0.5);
            beam(corner(y0, s), mid.clone(), th * 0.5, col);
            beam(corner(y0, n), mid, th * 0.5, col);
          }
        }
      }

      this.frameMat = lib.make('#ffffff');
      var lattice = new THREE.InstancedMesh(GEO.box, this.frameMat, beams.length);
      var m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), mid3 = new THREE.Vector3();
      var dir = new THREE.Vector3(), scl = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
      for (i = 0; i < beams.length; i++) {
        var bm = beams[i];
        dir.subVectors(bm.b, bm.a);
        var len = dir.length();
        dir.divideScalar(len);
        q.setFromUnitVectors(UP, dir);
        mid3.addVectors(bm.a, bm.b).multiplyScalar(0.5);
        scl.set(bm.t, len + bm.t * 0.6, bm.t);
        m4.compose(mid3, q, scl);
        lattice.setMatrixAt(i, m4);
        lattice.setColorAt(i, bm.c);
      }
      lattice.instanceMatrix.needsUpdate = true;
      lattice.instanceColor.needsUpdate = true;
      lattice.castShadow = true;
      lattice.receiveShadow = true;
      lattice.frustumCulled = false;
      g.add(lattice);

      // --- 展望台與基座 ---
      var white = lib.get('#fff4e8'), grey = lib.get('#d9d3e0'), orange = lib.get('#ff5722');
      this.windowMat = lib.make('#3b4770');
      var win = this.windowMat;

      // FootTown（塔底建築）
      addBox(g, lib.get('#f1e9db'), 3.5, 1.2, 3.5, 0, 0.6, 0);
      addBox(g, win, 3.56, 0.2, 3.56, 0, 0.45, 0);
      addBox(g, win, 3.56, 0.2, 3.56, 0, 0.86, 0);
      addBox(g, grey, 3.75, 0.1, 3.75, 0, 1.25, 0);

      // 大展望台（兩層）
      addBox(g, white, 2.75, 0.14, 2.75, 0, 5.07, 0);
      addBox(g, win, 2.55, 0.26, 2.55, 0, 5.27, 0);
      addBox(g, white, 2.75, 0.1, 2.75, 0, 5.45, 0);
      addBox(g, win, 2.55, 0.26, 2.55, 0, 5.63, 0);
      addBox(g, orange, 2.85, 0.12, 2.85, 0, 5.82, 0);

      // 特別展望台
      addBox(g, white, 1.3, 0.1, 1.3, 0, 9.85, 0);
      addBox(g, win, 1.15, 0.24, 1.15, 0, 10.02, 0);
      addBox(g, orange, 1.34, 0.1, 1.34, 0, 10.19, 0);

      // 天線
      addCyl(g, orange, 0.12, 0.17, 1.3, 8, 0, 10.89, 0);
      addCyl(g, white, 0.08, 0.12, 1.2, 8, 0, 12.14, 0);
      addCyl(g, orange, 0.035, 0.08, 1.2, 8, 0, 13.34, 0);
      addCyl(g, grey, 0.3, 0.3, 0.05, 10, 0, 11.55, 0);
      addCyl(g, grey, 0.22, 0.22, 0.05, 10, 0, 12.75, 0);

      // --- 夜間照明 ---
      // (1) 塔身泛光：整座桁架的自發光（像 Landmark Light 的暖橘色）
      this.lampEmissive(this.frameMat, '#ff6a1c', 0.9, 0.0, 0);
      // (2) 展望台窗戶
      this.lampEmissive(win, '#ffe2a0', 1.15, 0.25, 0);
      // (3) 暖色 PointLight 照亮周圍地面與飄過的楓葉
      var light = new THREE.PointLight('#ffb066', 0, 21, 2);
      light.position.set(0, 4.2, 0);
      g.add(light);
      this.lampLight(light, 1.7, 0.15, 0);
      // (4) 光暈 Sprite（假 bloom）
      var halo = makeGlow(glowTex, '#ff8a3a', 17);
      halo.position.set(0, 5.4, 0);
      g.add(halo);
      this.lampGlow(halo, 0.34, 0.1, 0);
      var crown = makeGlow(glowTex, '#ffd9a0', 5);
      crown.position.set(0, 10.1, 0);
      g.add(crown);
      this.lampGlow(crown, 0.5, 0.5, 0);

      // (5) 沿塔腳的小燈泡（Points，兩組交錯閃爍）
      var setA = [], setB = [], idx = 0;
      for (var y = 0.35; y <= 9.8; y += 0.3) {
        for (k = 0; k < 4; k++) {
          var w = halfW(y) + 0.04;
          ((idx++ + k) % 2 ? setA : setB).push(SIGN[k][0] * w, y, SIGN[k][1] * w);
        }
      }
      this._bulbs = [setA, setB].map(function (arr) {
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
        var mat = new THREE.PointsMaterial({
          map: glowTex, color: '#fff0c8', size: 0.5, sizeAttenuation: true, transparent: true,
          opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
        });
        var pts = new THREE.Points(geo, mat);
        pts.frustumCulled = false;
        pts.visible = false;
        g.add(pts);
        return pts;
      });
      this._bulbK = 0;
      this.addLamp(0.6, function (k2) { self._bulbK = k2; }, 0);

      // (6) 塔頂航空警示燈（夜間閃爍）
      this._beaconMat = new THREE.MeshBasicMaterial({ color: '#ff3a2a', fog: false });
      this._beacon = new THREE.Mesh(GEO.sphere, this._beaconMat);
      this._beacon.scale.setScalar(0.1);
      this._beacon.position.set(0, 14.0, 0);
      g.add(this._beacon);
      this._beaconGlow = makeGlow(glowTex, '#ff3a2a', 1.8);
      this._beaconGlow.position.copy(this._beacon.position);
      g.add(this._beaconGlow);
    }

    update(dt, time, level) {
      // 小燈泡：兩組以相反相位明滅，做出閃爍的鑽石光
      var k = this._bulbK;
      for (var i = 0; i < 2; i++) {
        var pts = this._bulbs[i];
        pts.visible = k > 0.01;
        pts.material.opacity = k * (0.55 + 0.45 * Math.sin(time * 3.2 + i * Math.PI));
      }
      // 航空警示燈：每 1.4 秒亮一次
      var blink = level > 0.5 && (time % 1.4) < 0.5;
      this._beacon.visible = level > 0.3;
      this._beaconGlow.visible = blink;
      this._beaconGlow.material.opacity = blink ? 0.9 : 0;
      this._beaconMat.color.setRGB(blink ? 1 : 0.25, 0.03, 0.02);
    }
  }

  /* ========================================================================
   * 5. 景點：富士山 / 鳥居 / 五重塔 / 小村落
   * ====================================================================== */
  class MountFuji extends Landmark {
    constructor(lib, glowTex) {
      super('MountFuji');
      var F = LAYOUT.fuji, g = this.group, i, x, y, z, d, th, v, r;
      g.position.set(F.x, 0, F.z);
      var SEG = 22;
      function wobble(theta, vv) { return 1 + 0.035 * Math.sin(theta * 5 + vv * 6); }

      // --- 山體：頂點色由山腳的綠 → 藍 → 深藍紫 ---
      var bodyGeo = new THREE.CylinderGeometry(1, 1, 1, SEG, 7);
      var p = bodyGeo.attributes.position;
      var colors = new Float32Array(p.count * 3);
      var cFoot = new THREE.Color('#72c47e'), cLow = new THREE.Color('#7393e6'), cHigh = new THREE.Color('#4a5db4'), tmp = new THREE.Color();
      for (i = 0; i < p.count; i++) {
        x = p.getX(i); y = p.getY(i); z = p.getZ(i);
        v = clamp01(y + 0.5);
        d = Math.hypot(x, z);
        if (d < 1e-4) {
          p.setY(i, v * F.height);
        } else {
          th = Math.atan2(z, x);
          r = fujiProfile(v) * wobble(th, v);
          p.setXYZ(i, x / d * r, v * F.height, z / d * r);
        }
        if (v < 0.15) tmp.copy(cFoot).lerp(cLow, v / 0.15);
        else tmp.copy(cLow).lerp(cHigh, (v - 0.15) / 0.85);
        colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
      }
      bodyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.add(shadowed(new THREE.Mesh(faceted(bodyGeo), lib.make('#ffffff', { vertexColors: true }))));

      // --- 雪帽：下緣頂點奇偶交錯下拉，形成鋸齒狀雪線 ---
      var capGeo = new THREE.CylinderGeometry(1, 1, 1, SEG, 1);
      p = capGeo.attributes.position;
      for (i = 0; i < p.count; i++) {
        x = p.getX(i); y = p.getY(i); z = p.getZ(i);
        d = Math.hypot(x, z);
        if (d < 1e-4) { p.setY(i, y > 0 ? F.height + 0.03 : F.height * 0.5); continue; }
        th = Math.atan2(z, x);
        if (y > 0) {
          v = 1;
        } else {
          var j = Math.round(((Math.atan2(x, z) + TAU) % TAU) / TAU * SEG) % SEG;
          v = 0.64 - (j % 2 ? 0.14 : 0) + 0.025 * Math.sin(j * 2.3);
        }
        r = fujiProfile(v) * wobble(th, v) * 1.03 + 0.035;
        p.setXYZ(i, x / d * r, v * F.height + (y > 0 ? 0.03 : 0), z / d * r);
      }
      this.snowMat = lib.make('#ffffff');
      g.add(shadowed(new THREE.Mesh(faceted(capGeo), this.snowMat)));

      // --- 山腰小雲 ---
      var cloudMat = lib.get('#ffffff');
      var puffs = [[2.3, 2.5, 1.2, 0.62], [1.7, 2.62, 1.75, 0.45], [2.75, 2.4, 0.6, 0.42], [-2.0, 3.0, -1.4, 0.5], [-2.5, 2.9, -0.9, 0.36]];
      for (i = 0; i < puffs.length; i++) {
        var pf = new THREE.Mesh(GEO.puff, cloudMat);
        pf.scale.set(puffs[i][3] * 1.5, puffs[i][3] * 0.7, puffs[i][3] * 1.2);
        pf.position.set(puffs[i][0], puffs[i][1], puffs[i][2]);
        g.add(pf);
      }

      // --- 夜間：登山道上一串提燈（朝向島中心的那一面，之字形上山） ---
      var th0 = Math.atan2(-F.z, -F.x), N = 16;
      this.trailMat = new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0, fog: false });
      var trail = new THREE.InstancedMesh(GEO.sphere, this.trailMat, N);
      var dummy = new THREE.Object3D();
      for (i = 0; i < N; i++) {
        var u = i / (N - 1);
        v = 0.06 + u * 0.52;
        var zig = Math.abs(((u * 4) % 2) - 1) * 2 - 1;      // 三角波 → 之字形
        th = th0 + zig * 0.42;
        r = fujiProfile(v) * wobble(th, v) + 0.07;
        dummy.position.set(Math.cos(th) * r, v * F.height, Math.sin(th) * r);
        dummy.scale.setScalar(0.065);
        dummy.updateMatrix();
        trail.setMatrixAt(i, dummy.matrix);
      }
      trail.frustumCulled = false;
      trail.visible = false;
      g.add(trail);
      var trailMat = this.trailMat;
      this.addLamp(0.35, function (k) { trailMat.opacity = k; trail.visible = k > 0.01; }, 0.15);

      // 山頂小屋 + 光暈
      addBox(g, lib.get('#7a5236'), 0.34, 0.2, 0.26, 0.1, F.height + 0.12, 0.2);
      var hutWin = lib.make('#3b4770');
      addBox(g, hutWin, 0.14, 0.09, 0.27, 0.1, F.height + 0.13, 0.2);
      this.lampEmissive(hutWin, '#ffd27a', 1.4, 0.7, 0.1);
      var glow = makeGlow(glowTex, '#ffc878', 1.7);
      glow.position.set(0.1, F.height + 0.15, 0.2);
      g.add(glow);
      this.lampGlow(glow, 0.75, 0.7, 0.1);

      // 雪帽在夜裡泛著淡藍月光
      this.lampEmissive(this.snowMat, '#7f9cff', 0.22, 0.2, 0);
    }
  }

  /** 石燈籠（多處重複使用）：回傳火袋的自發光材質供註冊燈具。 */
  function buildStoneLantern(parent, lib, x, z, scale) {
    var g = new THREE.Group();
    var stone = lib.get('#bcb6c6');
    addCyl(g, stone, 0.2, 0.25, 0.12, 6, 0, 0.06, 0);
    addCyl(g, stone, 0.07, 0.09, 0.5, 6, 0, 0.37, 0);
    addCyl(g, stone, 0.21, 0.13, 0.09, 6, 0, 0.66, 0);
    var fire = lib.make('#5a5068');
    addBox(g, fire, 0.22, 0.22, 0.22, 0, 0.81, 0);
    var roof = addCyl(g, stone, 0.03, 0.34, 0.2, 4, 0, 1.02, 0);
    roof.rotation.y = Math.PI / 4;
    addBall(g, stone, 0.055, 0.055, 0.055, 0, 1.15, 0);
    g.position.set(x, 0, z);
    g.scale.setScalar(scale || 1);
    parent.add(g);
    return fire;
  }

  class ToriiGate extends Landmark {
    constructor(lib, glowTex) {
      super('ToriiGate');
      var T = LAYOUT.torii, g = this.group, i;
      g.position.set(T.x, 0, T.z);
      g.rotation.y = Math.atan2(T.x, T.z);      // 讓鳥居正面朝向島中心的參道

      this.redMat = lib.make('#e7432c');
      var red = this.redMat, dark = lib.get('#2b2334');

      for (i = -1; i <= 1; i += 2) {
        var pillar = addCyl(g, red, 0.15, 0.2, 3.0, 10, i * 1.15, 1.5, 0);
        pillar.rotation.z = i * 0.035;                       // 柱子微微內傾
        addCyl(g, dark, 0.25, 0.27, 0.34, 10, i * 1.19, 0.17, 0);
        // 笠木兩端上翹
        var tip = addBox(g, dark, 0.95, 0.17, 0.4, i * 1.82, 3.19, 0);
        tip.rotation.z = i * 0.2;
        var tipRed = addBox(g, red, 0.9, 0.16, 0.3, i * 1.72, 3.03, 0);
        tipRed.rotation.z = i * 0.17;
      }
      addBox(g, red, 3.0, 0.2, 0.2, 0, 2.2, 0);              // 貫
      addBox(g, red, 2.8, 0.18, 0.3, 0, 2.96, 0);            // 島木
      addBox(g, dark, 2.9, 0.17, 0.4, 0, 3.12, 0);           // 笠木
      addBox(g, dark, 0.34, 0.5, 0.12, 0, 2.58, 0);          // 額束
      var plate = lib.make('#e9b949');
      addBox(g, plate, 0.24, 0.38, 0.14, 0, 2.58, 0);
      this.lampEmissive(plate, '#ffc860', 0.9, 0.3, 0);

      // 兩側石燈籠
      var glowL, fireMat;
      for (i = -1; i <= 1; i += 2) {
        fireMat = buildStoneLantern(g, lib, i * 2.0, -0.7, 1.05);
        this.lampEmissive(fireMat, '#ffb44a', 2.0, 0.1 + (i + 1) * 0.12, 0.25);
        glowL = makeGlow(glowTex, '#ffae50', 1.9);
        glowL.position.set(i * 2.0, 0.86, -0.7);
        g.add(glowL);
        this.lampGlow(glowL, 0.8, 0.1 + (i + 1) * 0.12, 0.25);
      }

      // 鳥居本體被燈火由下往上照亮的感覺
      this.lampEmissive(red, '#ff3a14', 0.38, 0.2, 0.06);
      var light = new THREE.PointLight('#ffa050', 0, 11, 1.6);
      light.position.set(0, 1.9, -1.4);
      g.add(light);
      this.lampLight(light, 1.25, 0.15, 0.12);
    }
  }

  class Pagoda extends Landmark {
    constructor(lib, glowTex) {
      super('Pagoda');
      var P = LAYOUT.pagoda, g = this.group, i, k;
      g.position.set(P.x, 0, P.z);
      g.rotation.y = 0.35;

      var cream = lib.get('#fbefdd'), red = lib.get('#d8402e'), roofMat = lib.get('#3d4b66');
      var gold = lib.get('#e9b949'), stone = lib.get('#c2bccb');
      addBox(g, stone, 2.6, 0.18, 2.6, 0, 0.09, 0);
      addBox(g, stone, 2.2, 0.16, 2.2, 0, 0.26, 0);

      var widths = [1.5, 1.32, 1.16, 1.0, 0.86];
      var y = 0.34, bodyH = 0.5;
      for (i = 0; i < widths.length; i++) {
        var w = widths[i];
        addBox(g, cream, w, bodyH, w, 0, y + bodyH / 2, 0);
        addBox(g, red, w + 0.07, 0.09, w + 0.07, 0, y + 0.045, 0);
        for (k = 0; k < 4; k++) {                               // 四角紅柱
          var sx = k < 2 ? 1 : -1, sz = k % 2 ? 1 : -1;
          addBox(g, red, 0.09, bodyH, 0.09, sx * w / 2, y + bodyH / 2, sz * w / 2);
        }
        // 每層窗戶用獨立材質，才能由下往上逐層點亮
        var win = lib.make('#4a3f5e');
        addBox(g, win, w * 0.5, 0.22, w + 0.03, 0, y + bodyH * 0.55, 0);
        addBox(g, win, w + 0.03, 0.22, w * 0.5, 0, y + bodyH * 0.55, 0);
        this.lampEmissive(win, '#ffcf7a', 1.3, 0.1 + i * 0.16, 0.05);

        // 屋簷（四角錐台，旋轉 45° 對齊牆面）
        var last = i === widths.length - 1;
        var rb = (w / 2 + 0.52) * Math.SQRT2;
        var rt = last ? 0.03 : (w / 2 - 0.06) * Math.SQRT2;
        var roofH = last ? 0.62 : 0.3;
        addBox(g, red, w + 0.95, 0.05, w + 0.95, 0, y + bodyH + 0.0, 0);
        var roof = addCyl(g, roofMat, rt, rb, roofH, 4, 0, y + bodyH + 0.025 + roofH / 2, 0);
        roof.rotation.y = Math.PI / 4;
        for (k = 0; k < 4; k++) {                               // 簷角風鈴
          var cx = (k < 2 ? 1 : -1) * (w / 2 + 0.5), cz = (k % 2 ? 1 : -1) * (w / 2 + 0.5);
          addBall(g, gold, 0.055, 0.055, 0.055, cx, y + bodyH - 0.03, cz);
        }
        y += bodyH + roofH + 0.06;
      }
      // 相輪（塔頂金色尖塔）
      addCyl(g, gold, 0.025, 0.045, 1.3, 6, 0, y + 0.55, 0);
      for (i = 0; i < 4; i++) {
        var ring = shadowed(new THREE.Mesh(new THREE.TorusGeometry(0.13 - i * 0.02, 0.025, 5, 12), gold));
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, y + 0.3 + i * 0.2, 0);
        g.add(ring);
      }
      addBall(g, gold, 0.06, 0.08, 0.06, 0, y + 1.22, 0);

      var light = new THREE.PointLight('#ffa860', 0, 10, 1.6);
      light.position.set(-1.1, 1.5, 1.1);
      g.add(light);
      this.lampLight(light, 1.15, 0.3, 0.06);
      var halo = makeGlow(glowTex, '#ffb060', 6.5);
      halo.position.set(0, 2.2, 0);
      g.add(halo);
      this.lampGlow(halo, 0.3, 0.4, 0);
    }
  }

  /** 小村落：町家、祭典燈籠串、池畔石燈籠。 */
  class Village extends Landmark {
    constructor(lib, glowTex) {
      super('Village');
      var g = this.group, self = this, i;
      var roofs = ['#46557a', '#7a4a52', '#46557a', '#55607a'];
      LAYOUT.houses.forEach(function (h, idx) {
        self._house(lib, h.x, h.z, h.rot, 0.15 + idx * 0.2, roofs[idx % roofs.length]);
      });

      var Q = LAYOUT.poles;
      var wood = lib.get('#7b5238');
      for (i = 0; i < Q.length; i++) {
        addCyl(g, wood, 0.05, 0.07, 2.3, 6, Q[i][0], 1.15, Q[i][1]);
        addBall(g, lib.get('#e9b949'), 0.08, 0.08, 0.08, Q[i][0], 2.34, Q[i][1]);
      }
      this._lanternString(lib, glowTex, Q[0], Q[1], 7, 0.05);
      this._lanternString(lib, glowTex, Q[1], Q[2], 6, 0.4);

      // 池畔石燈籠 + 暖光
      var fire = buildStoneLantern(g, lib, -4.2, 2.6, 1.1);
      this.lampEmissive(fire, '#ffb44a', 2.0, 0.5, 0.25);
      var glow = makeGlow(glowTex, '#ffae50', 2.0);
      glow.position.set(-4.2, 0.9, 2.6);
      g.add(glow);
      this.lampGlow(glow, 0.8, 0.5, 0.25);
      var light = new THREE.PointLight('#ffb060', 0, 9, 1.6);
      light.position.set(-4.4, 1.5, 3.0);
      g.add(light);
      this.lampLight(light, 1.0, 0.5, 0.15);
    }

    _house(lib, x, z, rot, delay, roofColor) {
      var h = new THREE.Group();
      h.position.set(x, 0, z);
      h.rotation.y = rot;
      var wood = lib.get('#7b5238');
      addBox(h, lib.get('#f6ead4'), 1.5, 0.85, 1.1, 0, 0.425, 0);
      addBox(h, wood, 1.56, 0.1, 1.16, 0, 0.05, 0);
      addBox(h, wood, 1.56, 0.07, 1.16, 0, 0.83, 0);
      var roof = shadowed(new THREE.Mesh(roofPrism(1.55, 0.62, 1.9), lib.get(roofColor)));
      roof.position.y = 0.86;
      h.add(roof);
      addBox(h, wood, 0.3, 0.52, 0.05, 0, 0.31, 0.56);                // 門
      var win = lib.make('#3b4770');
      addBox(h, win, 0.32, 0.3, 0.05, -0.45, 0.5, 0.56);
      addBox(h, win, 0.32, 0.3, 0.05, 0.45, 0.5, 0.56);
      addBox(h, win, 0.05, 0.3, 0.42, 0.76, 0.5, 0);
      addBox(h, win, 0.05, 0.3, 0.42, -0.76, 0.5, 0);
      addBox(h, win, 0.5, 0.26, 0.05, 0, 0.5, -0.56);
      this.lampEmissive(win, '#ffd27a', 1.25, delay, 0.04);
      this.group.add(h);
    }

    /** 兩根木桿之間垂掛的紅燈籠（下垂曲線以 sin 近似懸鏈線）。 */
    _lanternString(lib, glowTex, a, b, n, delay) {
      var g = this.group;
      var mat = lib.make('#ff5a45');
      var pts = [];
      for (var i = 0; i <= n + 1; i++) {
        var u = i / (n + 1);
        var x = lerp(a[0], b[0], u), z = lerp(a[1], b[1], u);
        var y = 2.28 - Math.sin(u * Math.PI) * 0.5;
        pts.push(new THREE.Vector3(x, y, z));
        if (i > 0 && i <= n) {
          var lantern = new THREE.Mesh(GEO.sphere, mat);
          lantern.scale.set(0.15, 0.19, 0.15);
          lantern.position.set(x, y - 0.2, z);
          lantern.castShadow = true;
          g.add(lantern);
        }
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#3a3040' })));
      this.lampEmissive(mat, '#ff5a2a', 1.5, delay, 0.1);
      var glow = makeGlow(glowTex, '#ff7448', 4.6);
      glow.position.set((a[0] + b[0]) / 2, 1.75, (a[1] + b[1]) / 2);
      g.add(glow);
      this.lampGlow(glow, 0.34, delay, 0.1);
    }
  }

  /* ========================================================================
   * 6. MapleLeafSystem — 楓葉粒子系統
   * ------------------------------------------------------------------------
   * 效能策略：
   *   • 物件池：所有葉子的狀態存在固定長度的 TypedArray（Structure of Arrays），
   *     啟動時一次配置 capacity 片；葉子落到底部 / 落地消失後「原地重生」，
   *     執行期間完全不 new 任何物件 → 沒有 GC 壓力、長時間運行不會洩漏。
   *   • 單一 InstancedMesh：上千片葉子只需 1 個 draw call。
   *   • 調整數量只改 mesh.count（啟用池中前 N 片），不重建 buffer。
   * ====================================================================== */
  class MapleLeafSystem {
    constructor(lib, island, capacity) {
      this.capacity = capacity;
      this.active = 0;
      this.island = island;
      this.sizeScale = 1;           // 小視窗時放大葉片，維持可讀性
      this.landed = 0;

      var n = capacity;
      this.px = new Float32Array(n);
      this.py = new Float32Array(n);
      this.pz = new Float32Array(n);
      this.phase = new Float32Array(n);        // 擺盪相位
      this.swayFreq = new Float32Array(n);     // 擺盪角速度
      this.swayAmp = new Float32Array(n);      // 擺盪振幅
      this.dirX = new Float32Array(n);         // 擺盪方向（水平單位向量）
      this.dirZ = new Float32Array(n);
      this.fall = new Float32Array(n);         // 終端下落速度
      this.drag = new Float32Array(n);         // 受風程度
      this.size = new Float32Array(n);
      this.yaw = new Float32Array(n);
      this.spin = new Float32Array(n);         // 自轉角速度
      this.tumble = new Float32Array(n);       // 翻滾角速度（多數為 0）
      this.tumbleAngle = new Float32Array(n);
      this.state = new Uint8Array(n);          // 0 = 飄落中, 1 = 已落地
      this.timer = new Float32Array(n);        // 落地後的停留倒數

      var mat = lib.make('#ffffff', { side: THREE.DoubleSide, emissive: '#ff5a1e', emissiveIntensity: 0.1 });
      this.mesh = new THREE.InstancedMesh(MapleLeafSystem.createLeafGeometry(), mat, capacity);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.mesh.count = 0;

      // 每個池位的顏色固定（秋色調色盤），建立時寫入一次即可
      var palette = ['#e8382a', '#f04e23', '#f66f1e', '#fb8f1c', '#fdb022', '#f9cf3a', '#d92b2f', '#c8452a', '#ff6b3d'];
      var c = new THREE.Color();
      for (var i = 0; i < n; i++) {
        c.set(palette[(Math.random() * palette.length) | 0]);
        c.multiplyScalar(0.85 + Math.random() * 0.3);
        this.mesh.setColorAt(i, c);
        this._spawn(i, true);
      }
      this.mesh.instanceColor.needsUpdate = true;
      this._dummy = new THREE.Object3D();
    }

    /** 以 Shape 描出楓葉外輪廓（右半邊鏡射），再做一點杯狀彎曲讓受光有變化。 */
    static createLeafGeometry() {
      var half = [[0.035, -1.0], [0.035, -0.5], [0.42, -0.58], [0.36, -0.4], [0.82, -0.08], [0.7, 0.02],
        [0.95, 0.34], [0.66, 0.3], [0.6, 0.47], [0.36, 0.27], [0.46, 0.78], [0.25, 0.68]];
      var shape = new THREE.Shape();
      var i;
      shape.moveTo(half[0][0], half[0][1]);
      for (i = 1; i < half.length; i++) shape.lineTo(half[i][0], half[i][1]);
      shape.lineTo(0, 1);
      for (i = half.length - 1; i >= 0; i--) shape.lineTo(-half[i][0], half[i][1]);
      shape.closePath();
      var geo = new THREE.ShapeGeometry(shape);
      var p = geo.attributes.position;
      for (i = 0; i < p.count; i++) {
        var x = p.getX(i), y = p.getY(i);
        p.setZ(i, 0.24 * x * x - 0.08 * y * y);
      }
      geo.computeVertexNormals();
      return geo;
    }

    /** 重生一片葉子（物件池回收點）。prewarm=true 時隨機分佈在整個高度範圍。 */
    _spawn(i, prewarm) {
      var R = CONFIG.leafRadius;
      var r = Math.sqrt(Math.random()) * (R - 0.5), a = Math.random() * TAU;
      var x = Math.cos(a) * r, z = Math.sin(a) * r;
      var y = prewarm ? lerp(CONFIG.leafBottom, CONFIG.leafTop, Math.random()) : CONFIG.leafTop + Math.random() * 4;
      if (prewarm) {
        var h = this.island.heightAt(x, z);
        if (h >= 0 && y < h + 0.6) y = h + 0.6 + Math.random() * (CONFIG.leafTop - h - 0.6);
      }
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.phase[i] = Math.random() * TAU;
      this.swayFreq[i] = 1.3 + Math.random() * 1.7;
      this.swayAmp[i] = 0.35 + Math.random() * 0.75;
      var d = Math.random() * TAU;
      this.dirX[i] = Math.cos(d); this.dirZ[i] = Math.sin(d);
      this.fall[i] = 1.0 + Math.random() * 1.3;
      this.drag[i] = 0.55 + Math.random() * 0.7;
      this.size[i] = 0.15 + Math.random() * 0.15;
      this.yaw[i] = Math.random() * TAU;
      this.spin[i] = (Math.random() - 0.5) * 2.4;
      this.tumble[i] = Math.random() < 0.28 ? (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 3) : 0;
      this.tumbleAngle[i] = Math.random() * TAU;
      this.state[i] = 0;
      this.timer[i] = 0;
    }

    setActiveCount(n) {
      this.active = clamp(Math.round(n), 0, this.capacity);
      this.mesh.count = this.active;
    }

    /**
     * 粒子物理（每片葉子每幀）：
     *   1. 擺盪：把葉子當成單擺，水平位移 = A·sin(phase)，
     *      因此水平速度 = A·ω·cos(phase)，沿各自的擺盪方向 (dirX, dirZ)。
     *   2. 下落：速度 = fall·(0.55 + 0.45·cos²(phase))
     *      → 擺到兩端時減速「停一下」，通過中點時加速，這就是落葉的之字形飄落感。
     *   3. 風：全域緩變風向量 × 每片葉子的 drag，再加上陣風。
     *   4. 旋轉：傾角跟著擺盪相位搖晃（sin(phase)），另有自轉 yaw；
     *      約 28% 的葉子會持續翻滾（tumble）。
     *   5. 回收：低於底部 → 回到頂端重生；飄出圓柱範圍 → 從對側飄入；
     *      碰到島面 → 落地平躺數秒後縮小消失、再重生。
     */
    update(dt, time) {
      var n = this.active;
      if (n === 0) return;
      var R = CONFIG.leafRadius, R2 = R * R, BOTTOM = CONFIG.leafBottom, TOP = CONFIG.leafTop;
      var island = this.island, bob = island.bob;
      var d = this._dummy, mesh = this.mesh, ss = this.sizeScale;
      var px = this.px, py = this.py, pz = this.pz, phase = this.phase;
      var HALF_PI = Math.PI / 2;

      // 全域風：低頻正弦組合，主要吹向 +X，並帶有陣風強弱
      var gust = 1 + 0.4 * Math.sin(time * 0.7) * Math.sin(time * 0.29 + 1.0);
      var wx = (0.7 + 0.4 * Math.sin(time * 0.31) + 0.22 * Math.sin(time * 0.83 + 1.3)) * gust;
      var wz = (0.3 * Math.sin(time * 0.23 + 2.0) + 0.16 * Math.sin(time * 0.57)) * gust;
      var landed = 0;

      for (var i = 0; i < n; i++) {
        var scale = this.size[i] * ss;

        if (this.state[i] === 1) {
          // ---- 已落地：跟著島一起浮動，倒數結束前 0.6 秒縮小消失 ----
          this.timer[i] -= dt;
          if (this.timer[i] <= 0) {
            this._spawn(i, false);
            scale = 0;
          } else {
            landed++;
            scale *= Math.min(1, this.timer[i] / 0.6);
          }
          d.position.set(px[i], py[i] + bob, pz[i]);
          d.rotation.set(-HALF_PI, 0, this.yaw[i]);
        } else {
          // ---- 飄落中 ----
          var w = this.swayFreq[i];
          phase[i] += w * dt;
          var s = Math.sin(phase[i]), c = Math.cos(phase[i]);
          var lateral = this.swayAmp[i] * w * c;
          var dr = this.drag[i];
          px[i] += (wx * dr + this.dirX[i] * lateral) * dt;
          pz[i] += (wz * dr + this.dirZ[i] * lateral) * dt;
          py[i] -= this.fall[i] * (0.55 + 0.45 * c * c) * dt;
          this.yaw[i] += this.spin[i] * dt;
          this.tumbleAngle[i] += this.tumble[i] * dt;

          var y = py[i];
          if (y < BOTTOM) {
            this._spawn(i, false);                       // 回收：回到頂端
            scale = 0;
          } else {
            var r2 = px[i] * px[i] + pz[i] * pz[i];
            if (r2 > R2) {                               // 回收：從對側再飄入
              px[i] *= -0.985; pz[i] *= -0.985;
              r2 *= 0.97;
            } else if (y < 6 && r2 < 182) {
              var h = island.heightAt(px[i], pz[i]);
              if (h >= 0 && y <= h + bob + 0.05) {       // 落地
                this.state[i] = 1;
                this.timer[i] = 3.5 + Math.random() * 5.5;
                py[i] = h + 0.035 + (i % 16) * 0.0012;   // 微小高度差避免互相 z-fighting
              }
            }
            // 邊界與底部淡出（以縮放代替透明度，避免排序成本）
            var edge = (R2 - r2) / (R2 * 0.2);
            if (edge < 1) scale *= edge < 0 ? 0 : edge;
            if (y < BOTTOM + 3) scale *= (y - BOTTOM) / 3;
            else if (y > TOP + 2) scale *= clamp01((TOP + 4 - y) / 2);
          }
          d.position.set(px[i], py[i], pz[i]);
          d.rotation.set(this.tumbleAngle[i] + s * 0.95, this.yaw[i], c * 0.55);
        }

        d.scale.set(scale, scale, scale);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      }
      this.landed = landed;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* ========================================================================
   * 7. Sky / Backdrop / CloudField / FloatingRocks
   * ====================================================================== */

  /** 天空穹頂（漸層 shader）＋ 星星 ＋ 太陽 ＋ 月亮。 */
  class Sky {
    constructor(scene, glowTex, pixelRatio) {
      // --- 穹頂：頂部 / 地平線 / 下方三色漸層 + 太陽、月亮的光暈 ---
      // 顏色直接以 sRGB 值傳入 shader 並原樣輸出（shader 內不再做色彩空間轉換）。
      this.uniforms = {
        uTop: { value: new THREE.Vector3(0.2, 0.5, 0.9) },
        uHorizon: { value: new THREE.Vector3(0.7, 0.85, 1.0) },
        uBottom: { value: new THREE.Vector3(0.9, 0.95, 1.0) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uSunGlow: { value: new THREE.Vector3(1, 0.9, 0.7) },
        uGlow: { value: 0.3 },
        uMoonGlow: { value: 0 }
      };
      var dome = new THREE.Mesh(
        new THREE.SphereGeometry(700, 32, 20),
        new THREE.ShaderMaterial({
          uniforms: this.uniforms,
          side: THREE.BackSide,
          depthWrite: false,
          vertexShader: [
            'varying vec3 vDir;',
            'void main() {',
            '  vDir = position;',
            '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
            '}'
          ].join('\n'),
          fragmentShader: [
            'uniform vec3 uTop;',
            'uniform vec3 uHorizon;',
            'uniform vec3 uBottom;',
            'uniform vec3 uSunDir;',
            'uniform vec3 uMoonDir;',
            'uniform vec3 uSunGlow;',
            'uniform float uGlow;',
            'uniform float uMoonGlow;',
            'varying vec3 vDir;',
            'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
            'void main() {',
            '  vec3 d = normalize(vDir);',
            '  float h = d.y;',
            '  vec3 col;',
            '  if (h >= 0.0) col = mix(uHorizon, uTop, pow(smoothstep(0.0, 0.62, h), 0.8));',
            '  else col = mix(uHorizon, uBottom, smoothstep(0.0, 0.45, -h));',
            '  float sd = max(dot(d, uSunDir), 0.0);',
            '  float halo = pow(sd, 6.0) * 0.32 + pow(sd, 40.0) * 0.5;',
            '  float band = exp(-abs(h) * 5.0);',                      // 貼近地平線時光暈更強（晚霞）
            '  col += uSunGlow * uGlow * halo * (0.45 + band);',
            '  float md = max(dot(d, uMoonDir), 0.0);',
            '  col += vec3(0.5, 0.62, 1.0) * uMoonGlow * (pow(md, 20.0) * 0.22 + pow(md, 200.0) * 0.3);',
            '  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;',         // 抖色，避免漸層色帶
            '  gl_FragColor = vec4(col, 1.0);',
            '}'
          ].join('\n')
        })
      );
      dome.renderOrder = -10;
      dome.frustumCulled = false;
      scene.add(dome);

      // --- 星星：自訂 Points shader，逐顆不同相位閃爍，靠近地平線淡出 ---
      var N = 720, pos = new Float32Array(N * 3), size = new Float32Array(N), ph = new Float32Array(N);
      var rng = mulberry32(99);
      for (var i = 0; i < N; i++) {
        var u = rng() * 1.04 - 0.04, a = rng() * TAU;
        var y = u, rr = Math.sqrt(Math.max(0, 1 - y * y));
        pos[i * 3] = Math.cos(a) * rr * 560;
        pos[i * 3 + 1] = y * 560;
        pos[i * 3 + 2] = Math.sin(a) * rr * 560;
        size[i] = 1.2 + Math.pow(rng(), 3) * 2.6;
        ph[i] = rng() * TAU;
      }
      var starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      starGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      starGeo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      this.starUniforms = { uTime: { value: 0 }, uOpacity: { value: 0 }, uPixelRatio: { value: pixelRatio } };
      this.stars = new THREE.Points(starGeo, new THREE.ShaderMaterial({
        uniforms: this.starUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: [
          'attribute float aSize;',
          'attribute float aPhase;',
          'uniform float uTime;',
          'uniform float uPixelRatio;',
          'varying float vAlpha;',
          'void main() {',
          '  float tw = 0.62 + 0.38 * sin(uTime * 2.4 + aPhase);',
          '  vAlpha = tw * smoothstep(-0.02, 0.2, normalize(position).y);',
          '  gl_PointSize = aSize * uPixelRatio * (0.75 + 0.5 * tw);',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform float uOpacity;',
          'varying float vAlpha;',
          'void main() {',
          '  float d = length(gl_PointCoord - 0.5);',
          '  float a = 1.0 - smoothstep(0.08, 0.5, d);',
          '  gl_FragColor = vec4(vec3(1.0, 0.97, 0.9), a * vAlpha * uOpacity);',
          '}'
        ].join('\n')
      }));
      this.stars.frustumCulled = false;
      scene.add(this.stars);

      // --- 太陽 ---
      this.sunMat = new THREE.MeshBasicMaterial({ color: '#fff3b8', fog: false });
      this.sun = new THREE.Mesh(new THREE.SphereGeometry(15, 28, 18), this.sunMat);
      this.sunGlow = makeGlow(glowTex, '#fff3b8', 120);
      this.sunGlow.visible = true;
      this.sunGlow.material.opacity = 0.55;       // 光暈不要蓋過太陽本體，保留卡通感的清楚圓盤
      this.sun.add(this.sunGlow);
      scene.add(this.sun);

      // --- 月亮（含幾個卡通隕石坑，永遠面向場景中心） ---
      this.moon = new THREE.Group();
      this.moon.add(new THREE.Mesh(new THREE.SphereGeometry(12, 28, 18), new THREE.MeshBasicMaterial({ color: '#f7f3df', fog: false })));
      var craterMat = new THREE.MeshBasicMaterial({ color: '#d9d5c2', fog: false });
      var craters = [[3.4, 2.6, 2.4], [-4.2, -2.8, 1.8], [1.2, -5.2, 1.3], [-2.4, 4.6, 1.1]];
      for (var k = 0; k < craters.length; k++) {
        var cr = new THREE.Mesh(GEO.sphere, craterMat);
        var cz = Math.sqrt(144 - craters[k][0] * craters[k][0] - craters[k][1] * craters[k][1]);
        cr.position.set(craters[k][0], craters[k][1], cz - 0.15);
        cr.scale.set(craters[k][2], craters[k][2], 0.4);
        cr.lookAt(0, 0, 0);
        this.moon.add(cr);
      }
      this.moonGlow = makeGlow(glowTex, '#a9bfff', 84);
      this.moonGlow.visible = true;
      this.moonGlow.material.opacity = 0.45;
      this.moon.add(this.moonGlow);
      scene.add(this.moon);

      this._v = new THREE.Vector3();
    }

    /** 由 DayNightCycle 每幀呼叫：套用插值後的天空狀態與日月位置。 */
    apply(state, sunPos, moonPos, sunHeight, time) {
      var u = this.uniforms;
      u.uTop.value.fromArray(state.top);
      u.uHorizon.value.fromArray(state.hor);
      u.uBottom.value.fromArray(state.bot);
      u.uSunGlow.value.fromArray(state.sunC);
      u.uGlow.value = state.glow;
      u.uMoonGlow.value = state.stars;
      u.uSunDir.value.copy(sunPos).normalize();
      u.uMoonDir.value.copy(moonPos).normalize();

      this.starUniforms.uTime.value = time;
      this.starUniforms.uOpacity.value = state.stars;
      this.stars.visible = state.stars > 0.01;
      this.stars.rotation.y = time * 0.004;

      // 太陽越接近地平線越大、越紅（卡通化的大氣效果）
      this.sun.position.copy(sunPos);
      this.sun.scale.setScalar(1 + 0.3 * (1 - clamp01(Math.abs(sunHeight) * 2.5)));
      setSRGB(this.sunMat.color, state.sunC);
      setSRGB(this.sunGlow.material.color, state.sunC);

      this.moon.position.copy(moonPos);
      this.moon.lookAt(0, 0, 0);
    }
  }

  /** 遠景：雲海平面 + 一圈遠山（含雪頂），全部受霧影響而融入地平線。 */
  class Backdrop {
    constructor(scene, lib, rng) {
      this.seaMat = new THREE.MeshBasicMaterial({ color: '#e4f5ff' });
      var seaGeo = new THREE.CircleGeometry(900, 48);
      seaGeo.rotateX(-Math.PI / 2);
      var sea = new THREE.Mesh(seaGeo, this.seaMat);
      sea.position.y = -34;
      scene.add(sea);

      var N = 18;
      var coneGeo = faceted(new THREE.ConeGeometry(1, 1, 7));
      coneGeo.translate(0, 0.5, 0);
      var mountains = new THREE.InstancedMesh(coneGeo, lib.make('#ffffff'), N);
      var caps = new THREE.InstancedMesh(coneGeo, lib.make('#ffffff'), N);
      var dummy = new THREE.Object3D(), c = new THREE.Color();
      var tints = ['#7f8fd4', '#6c7cc6', '#8f9cdc', '#7686cc'];
      for (var i = 0; i < N; i++) {
        var a = (i + rng() * 0.7) / N * TAU;
        var r = 215 + rng() * 60;
        var h = 30 + rng() * 32;                  // 山頂剛好落在地平線附近，不會擋住日月
        var w = h * (0.9 + rng() * 0.5);
        var rot = rng() * TAU;
        dummy.position.set(Math.cos(a) * r, -36, Math.sin(a) * r);
        dummy.rotation.set(0, rot, 0);
        dummy.scale.set(w, h, w);
        dummy.updateMatrix();
        mountains.setMatrixAt(i, dummy.matrix);
        mountains.setColorAt(i, c.set(tints[i % tints.length]));
        dummy.position.y = -36 + h * 0.665;
        dummy.scale.set(w * 0.36, h * 0.345, w * 0.36);
        dummy.updateMatrix();
        caps.setMatrixAt(i, dummy.matrix);
      }
      mountains.frustumCulled = caps.frustumCulled = false;
      scene.add(mountains);
      scene.add(caps);
    }
  }

  /** 雲：靜態雲海雲團 + 繞島緩慢漂移的卡通雲，全部共用一個 InstancedMesh。 */
  class CloudField {
    constructor(scene, lib, rng) {
      this.material = lib.make('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.16 });
      this.clouds = [];
      var i, j;

      // 靜態：鋪在雲海上的大雲團
      var seaPuffs = [];
      for (i = 0; i < 64; i++) {
        var a = rng() * TAU, r = 58 + Math.pow(rng(), 0.8) * 290, s = 10 + rng() * 20 + r * 0.03;
        seaPuffs.push([Math.cos(a) * r, -35 + rng() * 2, Math.sin(a) * r, s]);
      }

      // 動態：遠方高空雲（半徑大於相機軌道，不會擋住主景）與島下方的小雲
      function makeCloud(radius, y, scale, speed) {
        var puffs = [], n = 4 + Math.floor(rng() * 3);
        for (var k = 0; k < n; k++) {
          var t = (k / (n - 1) - 0.5) * 2;
          puffs.push({
            ox: t * scale * 1.7 + (rng() - 0.5) * scale * 0.4,
            oy: (rng() - 0.3) * scale * 0.45,
            oz: (rng() - 0.5) * scale * 0.7,
            s: scale * (1.05 - Math.abs(t) * 0.42 + rng() * 0.2)
          });
        }
        return { radius: radius, y: y, angle: rng() * TAU, speed: speed, puffs: puffs, phase: rng() * TAU, far: radius > 40 };
      }
      for (i = 0; i < 9; i++) this.clouds.push(makeCloud(54 + rng() * 44, 2 + rng() * 26, 3 + rng() * 3, (0.012 + rng() * 0.014) * (rng() < 0.5 ? 1 : -1)));
      for (i = 0; i < 4; i++) this.clouds.push(makeCloud(16 + rng() * 6, -11 + rng() * 5, 1.1 + rng() * 0.8, 0.03 + rng() * 0.03));

      var total = seaPuffs.length;
      for (i = 0; i < this.clouds.length; i++) total += this.clouds[i].puffs.length;
      this.mesh = new THREE.InstancedMesh(GEO.puff, this.material, total);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this._dummy = new THREE.Object3D();
      for (j = 0; j < seaPuffs.length; j++) {
        var p = seaPuffs[j];
        this._dummy.position.set(p[0], p[1], p[2]);
        this._dummy.scale.set(p[3], p[3] * 0.34, p[3]);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(j, this._dummy.matrix);
      }
      this._dynamicStart = seaPuffs.length;
      scene.add(this.mesh);
      this.update(0, 0, 50);
    }

    /** @param {number} cameraReach 相機可能到達的最遠距離；高空雲永遠保持在它之外。 */
    update(dt, time, cameraReach) {
      var d = this._dummy, idx = this._dynamicStart;
      var push = Math.max(1, (cameraReach + 4) / 54);
      for (var i = 0; i < this.clouds.length; i++) {
        var c = this.clouds[i];
        c.angle += c.speed * dt;
        var ca = Math.cos(c.angle), sa = Math.sin(c.angle);
        var rad = c.far ? c.radius * push : c.radius;
        var cx = ca * rad, cz = sa * rad;
        var cy = c.y + Math.sin(time * 0.3 + c.phase) * 0.5;
        for (var j = 0; j < c.puffs.length; j++) {
          var p = c.puffs[j];
          // ox 沿切線方向、oz 沿半徑方向 → 雲的長軸永遠順著漂移方向
          d.position.set(cx - sa * p.ox + ca * p.oz, cy + p.oy, cz + ca * p.ox + sa * p.oz);
          d.scale.set(p.s, p.s * 0.72, p.s);
          d.updateMatrix();
          this.mesh.setMatrixAt(idx++, d.matrix);
        }
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** 島周圍各自浮動的小浮石。 */
  class FloatingRocks {
    constructor(scene, lib) {
      this.items = [];
      var rockGeo = faceted(new THREE.ConeGeometry(1, 1.9, 6));
      var capGeo = new THREE.CylinderGeometry(1.04, 0.92, 0.32, 8);
      var rockMat = lib.get('#93766c'), grassMat = lib.get('#7fd45e'), trunkMat = lib.get('#7b5238');
      var defs = [[0.9, 16.8, 1.2, 1.0], [2.35, 17.6, -2.6, 0.75], [3.5, 16.2, 3.4, 0.85], [4.65, 18.2, -1.2, 1.15], [5.6, 15.8, 4.6, 0.6], [1.75, 19.2, 5.2, 0.7]];
      var leafColors = ['#f26a22', '#e8432c', '#f5c22b'];
      for (var i = 0; i < defs.length; i++) {
        var df = defs[i];
        var g = new THREE.Group();
        var rock = shadowed(new THREE.Mesh(rockGeo, rockMat));
        rock.rotation.x = Math.PI;
        rock.position.y = -0.95;
        g.add(rock);
        var cap = shadowed(new THREE.Mesh(capGeo, grassMat));
        cap.position.y = 0.1;
        g.add(cap);
        if (i % 2 === 0) {
          addCyl(g, trunkMat, 0.07, 0.11, 0.9, 6, 0.1, 0.7, 0);
          var blob = shadowed(new THREE.Mesh(GEO.blob, lib.get(leafColors[(i / 2) % 3])));
          blob.scale.set(0.62, 0.55, 0.62);
          blob.position.set(0.1, 1.4, 0);
          g.add(blob);
        }
        g.scale.setScalar(df[3]);
        g.position.set(Math.cos(df[0]) * df[1], df[2], Math.sin(df[0]) * df[1]);
        scene.add(g);
        this.items.push({ group: g, baseY: df[2], phase: i * 1.37, speed: 0.6 + (i % 3) * 0.17 });
      }
    }

    update(dt, time) {
      for (var i = 0; i < this.items.length; i++) {
        var it = this.items[i];
        it.group.position.y = it.baseY + Math.sin(time * it.speed + it.phase) * 0.45;
        it.group.rotation.y += dt * 0.08 * (i % 2 ? 1 : -1);
      }
    }
  }

  /* ========================================================================
   * 8. DayNightCycle — 日夜循環
   * ------------------------------------------------------------------------
   * 時間模型：
   *   t ∈ [0,1) 是循環進度，每秒前進 speed / 15。
   *   0.00–0.33 白天 → 0.33–0.50 黃昏 → 0.50–0.86 夜晚 → 0.86–1.00 黎明。
   *
   * 過渡邏輯（關鍵影格插值）：
   *   KEYS 是一張「時間 → 整組環境參數」的表，包含天空三色、霧色、
   *   半球光（天/地色 + 強度）、主光（顏色 + 強度）、星星透明度、雲色、太陽色、光暈。
   *   每一幀找到 t 所在的區間 [k0, k1]，以緩和後的比例 u 對「所有」參數同步插值，
   *   所以天空、環境光、定向光、霧氣永遠一起連續變化，不會有任何跳變；
   *   表頭與表尾相同（t=0 與 t=1），循環接縫也是連續的。
   *
   * 太陽 / 月亮：
   *   沿同一條橢圓軌道運行，相位差 π。φ = 2π(t + 0.07)，sinφ 為太陽高度。
   *   場景只用一盞會投影的 DirectionalLight 當「主光」：太陽在地平線上時跟著太陽，
   *   否則跟著月亮；強度乘上 smoothstep(|sinφ|)，所以在日月交接（地平線）的瞬間
   *   強度正好為 0，切換光源方向不會被看見。
   * ====================================================================== */
  class DayNightCycle {
    constructor(refs) {
      this.sky = refs.sky;
      this.hemi = refs.hemi;
      this.key = refs.key;
      this.fog = refs.fog;
      this.seaMat = refs.seaMat;
      this.cloudMat = refs.cloudMat;

      this.duration = CONFIG.cycleSeconds;
      this.t = 0.02;
      this.speed = 1;
      this.paused = false;
      this.sunHeight = 1;

      this.sunPos = new THREE.Vector3();
      this.moonPos = new THREE.Vector3();
      this._dir = new THREE.Vector3();

      this.keys = DayNightCycle.buildKeys();
      // 預先配置的插值結果，避免每幀產生垃圾
      this.state = {
        top: [0, 0, 0], hor: [0, 0, 0], bot: [0, 0, 0], key: [0, 0, 0], hSky: [0, 0, 0],
        hGnd: [0, 0, 0], cloud: [0, 0, 0], sunC: [0, 0, 0], keyI: 0, hemiI: 0, stars: 0, glow: 0
      };
      this.update(0, 0);
    }

    static buildKeys() {
      var DAY = { top: '#2f86ee', hor: '#aee0ff', bot: '#e4f5ff', key: '#fff1d6', keyI: 0.95, hSky: '#d4ecff', hGnd: '#a3b596', hemiI: 0.42, stars: 0, cloud: '#ffffff', sunC: '#fff3b8', glow: 0.35 };
      var GOLD = { top: '#3d78d8', hor: '#ffd89a', bot: '#ffe9c8', key: '#ffc47a', keyI: 0.95, hSky: '#ffe0b8', hGnd: '#a08a6a', hemiI: 0.40, stars: 0, cloud: '#ffe6c4', sunC: '#ffc45a', glow: 0.7 };
      var SUNSET = { top: '#3b3f9e', hor: '#ff7d50', bot: '#f09a8a', key: '#ff7e45', keyI: 0.85, hSky: '#e08aa0', hGnd: '#6a4f6a', hemiI: 0.37, stars: 0.12, cloud: '#ff9c86', sunC: '#ff5a2a', glow: 1.0 };
      var TWILIGHT = { top: '#151a55', hor: '#8a4a8e', bot: '#4a3878', key: '#9aa8ff', keyI: 0.32, hSky: '#6f63ad', hGnd: '#2c2a4c', hemiI: 0.34, stars: 0.75, cloud: '#8a68a6', sunC: '#ff4a2a', glow: 0.35 };
      var NIGHT = { top: '#060a24', hor: '#1b2b68', bot: '#141d4a', key: '#a3bcff', keyI: 0.44, hSky: '#4b62b8', hGnd: '#1b2040', hemiI: 0.36, stars: 1, cloud: '#3d4f90', sunC: '#ff4a2a', glow: 0 };
      var PREDAWN = { top: '#1d2768', hor: '#93649f', bot: '#5a4a88', key: '#b0b8ff', keyI: 0.32, hSky: '#8273b4', hGnd: '#2e2c4e', hemiI: 0.35, stars: 0.55, cloud: '#9c7cb2', sunC: '#ff7a4a', glow: 0.4 };
      var SUNRISE = { top: '#4a70c8', hor: '#ffab90', bot: '#f6bcae', key: '#ffb58c', keyI: 0.8, hSky: '#f4b6b4', hGnd: '#75607a', hemiI: 0.38, stars: 0.08, cloud: '#ffc4b2', sunC: '#ff9a5a', glow: 0.95 };
      var MORNING = { top: '#3a8ae8', hor: '#ffe4c0', bot: '#f2f2f0', key: '#ffe8c4', keyI: 0.92, hSky: '#e8ecff', hGnd: '#9fae94', hemiI: 0.41, stars: 0, cloud: '#fff3e6', sunC: '#ffe08a', glow: 0.55 };
      var table = [
        [0.000, DAY], [0.270, DAY], [0.345, GOLD], [0.420, SUNSET], [0.485, TWILIGHT],
        [0.550, NIGHT], [0.830, NIGHT], [0.885, PREDAWN], [0.935, SUNRISE], [0.975, MORNING], [1.000, DAY]
      ];
      return table.map(function (row) {
        var src = row[1], k = { t: row[0] };
        DayNightCycle.COLOR_FIELDS.forEach(function (f) { k[f] = hexToRGB(src[f]); });
        DayNightCycle.NUMBER_FIELDS.forEach(function (f) { k[f] = src[f]; });
        return k;
      });
    }

    /** 目前時段（day / dusk / night / dawn）。 */
    get phase() {
      var ph = CONFIG.phases, cur = ph[0];
      for (var i = 0; i < ph.length; i++) if (this.t >= ph[i].from) cur = ph[i];
      return cur;
    }

    /**
     * 景點亮燈進度 0~1：
     *   黃昏開始 (t=0.33) 起在 lightRamp 內線性升到 1；
     *   t=0.80 起線性降回 0，於 t=0.85 全暗 —— 早於黎明 (t=0.86)。
     */
    get lightLevel() {
      var up = clamp01((this.t - CONFIG.lightsOnAt) / CONFIG.lightRamp);
      var down = 1 - clamp01((this.t - CONFIG.lightsOffAt) / CONFIG.lightRamp);
      return Math.min(up, down);
    }

    /** 換算成 24 小時制的時鐘（正午 = t 0.18，日落 18:00，日出 06:00）。 */
    get clockHours() {
      var h = ((this.t - 0.18) * 24 + 12) % 24;
      return h < 0 ? h + 24 : h;
    }

    skipToNextPhase() {
      var ph = CONFIG.phases, next = ph[0].from;
      for (var i = 0; i < ph.length; i++) {
        if (ph[i].from > this.t + 1e-4) { next = ph[i].from; break; }
      }
      this.t = next + 0.0005;
    }

    /** 關鍵影格取樣：把 t 所在區間的兩組參數插值寫入 this.state。 */
    _sample(t) {
      var keys = this.keys, i = 0;
      while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
      var a = keys[i], b = keys[i + 1];
      var u = clamp01((t - a.t) / (b.t - a.t));
      u = lerp(u, smooth(u), 0.6);                    // 輕微緩入緩出，區間交界不會有速度突變感
      var s = this.state, CF = DayNightCycle.COLOR_FIELDS, NF = DayNightCycle.NUMBER_FIELDS, f, j;
      for (j = 0; j < CF.length; j++) {
        f = CF[j];
        var ca = a[f], cb = b[f], out = s[f];
        out[0] = ca[0] + (cb[0] - ca[0]) * u;
        out[1] = ca[1] + (cb[1] - ca[1]) * u;
        out[2] = ca[2] + (cb[2] - ca[2]) * u;
      }
      for (j = 0; j < NF.length; j++) {
        f = NF[j];
        s[f] = a[f] + (b[f] - a[f]) * u;
      }
    }

    update(dt, time) {
      if (!this.paused) {
        this.t += dt * this.speed / this.duration;
        this.t -= Math.floor(this.t);
      }
      var t = this.t, s = this.state;
      this._sample(t);

      // --- 日月軌道 ---
      var phi = TAU * (t + CONFIG.sunOffset);
      var sn = Math.sin(phi), cs = Math.cos(phi);
      this.sunHeight = sn;
      this.sunPos.set(cs * 120, sn * 95 - 34, -300);
      this.moonPos.set(-cs * 120, -sn * 95 - 34, -300);

      // --- 主光：白天跟太陽、夜晚跟月亮；在地平線交接時強度歸零 ---
      var elev = Math.abs(sn);
      var side = sn >= 0 ? cs : -cs;
      this._dir.set(side * 0.9, elev * 0.85 + 0.2, 0.42).normalize();
      this.key.position.copy(this._dir).multiplyScalar(55);
      this.key.intensity = s.keyI * smoothstep(0.0, 0.2, elev);
      setSRGB(this.key.color, s.key);

      // --- 環境光（半球光）與霧 ---
      setSRGB(this.hemi.color, s.hSky);
      setSRGB(this.hemi.groundColor, s.hGnd);
      this.hemi.intensity = s.hemiI;
      setSRGB(this.fog.color, s.hor);                 // 霧色 = 地平線色 → 遠景自然融入天空

      // --- 雲海、雲 ---
      setSRGB(this.seaMat.color, s.bot);
      setSRGB(this.cloudMat.color, s.cloud);
      setSRGB(this.cloudMat.emissive, s.cloud);

      this.sky.apply(s, this.sunPos, this.moonPos, sn, time);
    }
  }
  DayNightCycle.COLOR_FIELDS = ['top', 'hor', 'bot', 'key', 'hSky', 'hGnd', 'cloud', 'sunC'];
  DayNightCycle.NUMBER_FIELDS = ['keyI', 'hemiI', 'stars', 'glow'];

  /* ========================================================================
   * 9. OrbitController — 自製軌道相機
   *    Pointer Events 同時支援滑鼠 / 觸控 / 觸控筆：
   *      • 單指（左鍵）水平拖曳 → 方位角；垂直拖曳 → 小範圍俯仰
   *      • 滾輪 / 雙指 → 縮放
   *      • 放開後帶慣性；閒置數秒後緩慢自動環繞
   *    只修改角度數值，實際套用在主迴圈的 update()，所以拖曳時場景動畫完全不中斷。
   * ====================================================================== */
  class OrbitController {
    constructor(camera, dom) {
      this.camera = camera;
      this.dom = dom;
      this.target = new THREE.Vector3(0, 1.9, 0);
      this.azimuth = OrbitController.DEFAULT_AZIMUTH;
      this.elevation = OrbitController.DEFAULT_ELEVATION;
      this.zoom = 1;
      this.baseDistance = 36;
      this.velocity = 0;
      this.dragging = false;
      this.idle = 99;
      this.autoRotateSpeed = 0.03;
      this.onInteract = null;

      this._pointers = new Map();
      this._pinch = 0;
      this._lastMove = 0;

      var self = this;
      dom.addEventListener('pointerdown', function (e) { self._down(e); });
      dom.addEventListener('pointermove', function (e) { self._move(e); });
      dom.addEventListener('pointerup', function (e) { self._up(e); });
      dom.addEventListener('pointercancel', function (e) { self._up(e); });
      dom.addEventListener('lostpointercapture', function (e) { self._up(e); });
      dom.addEventListener('wheel', function (e) {
        e.preventDefault();
        self.zoom = clamp(self.zoom * Math.exp(e.deltaY * 0.0012), 0.72, 1.3);
        self.idle = 0;
      }, { passive: false });
      dom.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }

    /** 依視窗長寬比計算能完整容納浮空島的相機距離（RWD）。 */
    fit(aspect) {
      var t = Math.tan(this.camera.fov * Math.PI / 360);
      var dv = 14.2 / t;                       // 垂直需容納約 25 單位（島底尖端 ~ 塔頂天線）+ 邊距
      var dh = 14.6 / (t * aspect);            // 水平需容納約 29 單位（島的直徑 + 邊距）
      this.baseDistance = Math.max(dv, dh);
    }

    reset() {
      this.azimuth = OrbitController.DEFAULT_AZIMUTH;
      this.elevation = OrbitController.DEFAULT_ELEVATION;
      this.zoom = 1;
      this.velocity = 0;
      this.idle = 0;
    }

    /** 鍵盤旋轉用。 */
    nudge(amount) {
      this.azimuth += amount;
      this.velocity = 0;
      this.idle = 0;
    }

    _down(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { this.dom.setPointerCapture(e.pointerId); } catch (err) { /* 舊瀏覽器忽略 */ }
      this.dragging = true;
      this.velocity = 0;
      this._pinch = 0;
      this._lastMove = performance.now();
      document.body.classList.add('dragging');
      if (this.onInteract) this.onInteract();
    }

    _move(e) {
      var p = this._pointers.get(e.pointerId);
      if (!p) return;
      var dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;

      if (this._pointers.size === 1) {
        // 橫向拖滿一個畫面寬 ≈ 旋轉 200°
        var sens = Math.PI * 1.1 / Math.max(240, this.dom.clientWidth);
        this.azimuth -= dx * sens;
        this.elevation = clamp(this.elevation + dy * sens * 0.5, -0.06, 0.62);
        var now = performance.now();
        var dtm = Math.max(8, now - this._lastMove) / 1000;
        this._lastMove = now;
        this.velocity = clamp(lerp(this.velocity, -dx * sens / dtm, 0.5), -3.2, 3.2);   // 估計放開時的慣性
      } else if (this._pointers.size === 2) {
        var it = this._pointers.values();
        var a = it.next().value, b = it.next().value;
        var dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (this._pinch > 0 && dist > 0) this.zoom = clamp(this.zoom * this._pinch / dist, 0.72, 1.3);
        this._pinch = dist;
      }
    }

    _up(e) {
      if (!this._pointers.has(e.pointerId)) return;
      this._pointers.delete(e.pointerId);
      this._pinch = 0;
      if (this._pointers.size === 0) {
        this.dragging = false;
        this.idle = 0;
        if (performance.now() - this._lastMove > 90) this.velocity = 0;   // 停住才放開 → 不甩動
        document.body.classList.remove('dragging');
      }
    }

    update(dt) {
      if (!this.dragging) {
        this.azimuth += this.velocity * dt;
        this.velocity *= Math.exp(-4.5 * dt);                  // 指數衰減的慣性
        this.idle += dt;
        this.azimuth += this.autoRotateSpeed * smoothstep(2.5, 5.5, this.idle) * dt;
      }
      if (this.azimuth > Math.PI * 4 || this.azimuth < -Math.PI * 4) this.azimuth %= TAU;

      var dist = this.baseDistance * this.zoom;
      var ce = Math.cos(this.elevation);
      this.camera.position.set(
        this.target.x + Math.sin(this.azimuth) * ce * dist,
        this.target.y + Math.sin(this.elevation) * dist,
        this.target.z + Math.cos(this.azimuth) * ce * dist
      );
      this.camera.lookAt(this.target);
    }
  }
  OrbitController.DEFAULT_AZIMUTH = -0.12;
  OrbitController.DEFAULT_ELEVATION = 0.12;

  /* ========================================================================
   * 10. AmbientAudio — Web Audio 環境音（全部即時合成，無音檔）
   *     白天：風聲 + 鳥鳴 + 明亮的陽音階撥弦
   *     夜晚：較低沉的風 + 蟲鳴 + 低八度的陰音階撥弦
   *     必須由使用者點擊喇叭按鈕（或按 M）後才會啟動，符合瀏覽器自動播放政策。
   * ====================================================================== */
  class AmbientAudio {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.supported = !!(window.AudioContext || window.webkitAudioContext);
      this._nextBird = 0;
      this._nextCricket = 0;
      this._nextNote = 0;
      this._nextParam = 0;
    }

    _init() {
      var AC = window.AudioContext || window.webkitAudioContext;
      var ctx = this.ctx = new AC();
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);

      // 風聲：布朗雜訊（循環 buffer，頭尾交叉淡化避免接縫爆音）→ 帶通濾波
      var len = Math.floor(ctx.sampleRate * 3), fade = 4096;
      var raw = new Float32Array(len + fade), last = 0, i;
      for (i = 0; i < raw.length; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        raw[i] = last * 3.5;
      }
      var buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buffer.getChannelData(0);
      for (i = 0; i < len; i++) {
        if (i < fade) { var k = i / fade; data[i] = raw[i] * k + raw[len + i] * (1 - k); }
        else data[i] = raw[i];
      }
      var src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 480;
      this.windFilter.Q.value = 0.5;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0.12;
      src.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.master);
      src.start();
    }

    toggle() {
      if (!this.supported) return false;
      if (!this.ctx) {
        try { this._init(); } catch (err) { this.supported = false; return false; }
      }
      this.enabled = !this.enabled;
      var now = this.ctx.currentTime;
      if (this.enabled && this.ctx.state === 'suspended') this.ctx.resume();
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.enabled ? 0.6 : 0, now, 0.25);
      this._nextBird = this._nextCricket = this._nextNote = now + 0.3;
      return this.enabled;
    }

    /** 短促的正弦滑音：鳥鳴與蟲鳴共用。節點播放完畢即斷開，交給 GC。 */
    _chirp(t0, f0, f1, dur, vol) {
      var ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f0, t0);
      o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + dur * 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g);
      g.connect(this.master);
      o.start(t0);
      o.stop(t0 + dur + 0.03);
      o.onended = function () { o.disconnect(); g.disconnect(); };
    }

    /** 類似箏的撥弦：三角波 + 高八度正弦，快速起音、指數衰減。 */
    _pluck(t0, freq, vol) {
      var ctx = this.ctx, g = ctx.createGain(), o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = ctx.createGain();
      o1.type = 'triangle'; o1.frequency.value = freq;
      o2.type = 'sine'; o2.frequency.value = freq * 2.003;
      g2.gain.value = 0.3;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.2);
      o1.connect(g); o2.connect(g2); g2.connect(g); g.connect(this.master);
      o1.start(t0); o2.start(t0);
      o1.stop(t0 + 2.3); o2.stop(t0 + 2.3);
      o1.onended = function () { o1.disconnect(); o2.disconnect(); g2.disconnect(); g.disconnect(); };
    }

    /** @param {number} night 0 = 白天, 1 = 深夜（取自星星透明度，天然平滑） */
    update(night) {
      if (!this.enabled || !this.ctx) return;
      var now = this.ctx.currentTime, day = 1 - night, k, base;

      if (now >= this._nextParam) {
        this.windGain.gain.setTargetAtTime(0.11 + 0.05 * Math.sin(now * 0.37) + night * 0.03, now, 0.4);
        this.windFilter.frequency.setTargetAtTime(lerp(540, 300, night) + 110 * Math.sin(now * 0.21), now, 0.4);
        this._nextParam = now + 0.25;
      }
      if (now >= this._nextBird) {
        if (day > 0.6) {
          var n = 2 + Math.floor(Math.random() * 3);
          base = 2500 + Math.random() * 1500;
          for (k = 0; k < n; k++) this._chirp(now + k * 0.13, base, base * (1.15 + Math.random() * 0.3), 0.09, 0.045 * day);
        }
        this._nextBird = now + 1.3 + Math.random() * 3.6;
      }
      if (now >= this._nextCricket) {
        if (night > 0.4) {
          base = 4100 + Math.random() * 500;
          for (k = 0; k < 3; k++) this._chirp(now + k * 0.07, base, base * 1.012, 0.045, 0.018 * night);
        }
        this._nextCricket = now + 0.5 + Math.random() * 0.55;
      }
      if (now >= this._nextNote) {
        var scale = night > 0.5 ? AmbientAudio.IN_SCALE : AmbientAudio.YO_SCALE;
        var f = scale[Math.floor(Math.random() * scale.length)];
        this._pluck(now + 0.02, night > 0.5 ? f / 2 : f, 0.085);
        this._nextNote = now + lerp(1.3, 2.4, night) + Math.random() * 2.2;
      }
    }
  }
  AmbientAudio.YO_SCALE = [293.66, 329.63, 392.0, 440.0, 493.88, 587.33];   // 陽音階 D E G A B D
  AmbientAudio.IN_SCALE = [293.66, 311.13, 392.0, 440.0, 466.16, 587.33];   // 陰音階 D E♭ G A B♭ D

  /* ========================================================================
   * 11. HUD — DOM 介面（文字只在內容改變時才寫入，避免不必要的 layout）
   * ====================================================================== */
  class HUD {
    constructor(app) {
      var $ = function (id) { return document.getElementById(id); };
      this.app = app;
      this.root = $('hud');
      this.phaseName = $('phase-name');
      this.phaseClock = $('phase-clock');
      this.stats = $('stats');
      this.stFps = $('st-fps');
      this.stLeaves = $('st-leaves');
      this.stCalls = $('st-calls');
      this.stTris = $('st-tris');
      this.stCycle = $('st-cycle');
      this.hint = $('hint');
      this.help = $('help');
      this.marker = $('timeline-marker');
      this.btnPause = $('btn-pause');
      this.btnSpeed = $('btn-speed');
      this.btnSound = $('btn-sound');
      this.btnStats = $('btn-stats');
      this.btnHelp = $('btn-help');
      this._phaseId = '';
      this._clock = '';
      this._cache = {};

      // 進度條漸層：依 CONFIG.phases 產生，與實際時段切點一致
      var ph = CONFIG.phases, stops = [];
      for (var i = 0; i < ph.length; i++) {
        var from = ph[i].from * 100, to = (i + 1 < ph.length ? ph[i + 1].from : 1) * 100;
        stops.push(ph[i].color + ' ' + (from + 2.5).toFixed(1) + '%', ph[i].color + ' ' + (to - 2.5).toFixed(1) + '%');
      }
      $('timeline').style.background = 'linear-gradient(90deg,' + ph[0].color + ' 0%,' + stops.join(',') + ',' + ph[0].color + ' 100%)';

      this.btnPause.addEventListener('click', function () { app.togglePause(); });
      this.btnSpeed.addEventListener('click', function () { app.cycleSpeed(); });
      this.btnSound.addEventListener('click', function () { app.toggleSound(); });
      this.btnStats.addEventListener('click', function () { app.toggleStats(); });
      this.btnHelp.addEventListener('click', function () { app.toggleHelp(); });

      var self = this;
      this._hintTimer = setTimeout(function () { self.dismissHint(); }, 9000);
    }

    dismissHint() {
      if (this._hintTimer) { clearTimeout(this._hintTimer); this._hintTimer = 0; }
      this.hint.classList.add('gone');
    }

    _text(el, key, value) {
      if (this._cache[key] !== value) {
        this._cache[key] = value;
        el.textContent = value;
      }
    }

    setPaused(p) { this.btnPause.classList.toggle('paused', p); }
    setSpeed(s) {
      this.btnSpeed.textContent = s + '×';
      this.btnSpeed.classList.toggle('active', s !== 1);
    }
    setSound(on) { this.btnSound.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    setStatsVisible(v) {
      this.stats.hidden = !v;
      this.btnStats.setAttribute('aria-pressed', v ? 'true' : 'false');
    }
    setHelpVisible(v) {
      this.help.hidden = !v;
      this.btnHelp.setAttribute('aria-pressed', v ? 'true' : 'false');
    }

    /** 每幀：時段、時鐘、進度條。 */
    updateCycle(cycle) {
      var phase = cycle.phase;
      if (phase.id !== this._phaseId) {
        this._phaseId = phase.id;
        this.root.setAttribute('data-phase', phase.id);
        this.phaseName.textContent = phase.zh;
        this.phaseName.title = phase.en;
      }
      var h = cycle.clockHours;
      var hh = Math.floor(h), mm = Math.floor((h - hh) * 6) * 10;      // 以 10 分鐘為單位，減少 DOM 寫入
      var clock = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
      if (clock !== this._clock) {
        this._clock = clock;
        this.phaseClock.textContent = clock;
      }
      this.marker.style.left = (cycle.t * 100).toFixed(2) + '%';
    }

    /** 低頻（每 0.5 秒）：除錯數據。 */
    updateStats(fps, leaves, info, cycleSeconds) {
      if (this.stats.hidden) return;
      this._text(this.stFps, 'fps', String(Math.round(fps)));
      this._text(this.stLeaves, 'leaves', String(leaves));
      this._text(this.stCalls, 'calls', String(info.calls));
      this._text(this.stTris, 'tris', (info.triangles / 1000).toFixed(1) + 'k');
      this._text(this.stCycle, 'cycle', cycleSeconds.toFixed(1) + 's');
    }
  }

  /* ========================================================================
   * 12. App — 組裝與主迴圈
   * ====================================================================== */
  class App {
    constructor() {
      var canvas = document.getElementById('scene');
      this.canvas = canvas;
      this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

      var renderer = this.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(this.pixelRatio);
      if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
      else renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      var scene = this.scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0xaee0ff, 70, 430);
      var camera = this.camera = new THREE.PerspectiveCamera(40, 1.6, 1, 1600);

      // --- 光源：半球光（環境）+ 一盞投影主光（太陽 / 月亮共用） ---
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x88aa77, 0.42);
      scene.add(this.hemi);
      var key = this.key = new THREE.DirectionalLight(0xffffff, 1);
      key.castShadow = true;
      var small = Math.min(window.innerWidth, window.innerHeight) < 480;
      key.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
      key.shadow.camera.left = -18; key.shadow.camera.right = 18;
      key.shadow.camera.top = 18; key.shadow.camera.bottom = -18;
      key.shadow.camera.near = 5; key.shadow.camera.far = 120;
      key.shadow.camera.updateProjectionMatrix();
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.05;
      scene.add(key);
      scene.add(key.target);

      // --- 場景物件 ---
      var rng = mulberry32(20241123);
      var lib = this.lib = new ToonLibrary();
      var glowTex = makeGlowTexture();

      this.sky = new Sky(scene, glowTex, this.pixelRatio);
      this.backdrop = new Backdrop(scene, lib, rng);
      this.clouds = new CloudField(scene, lib, rng);
      this.rocks = new FloatingRocks(scene, lib);

      this.island = new Island(lib, rng, glowTex);
      scene.add(this.island.group);
      this.landmarks = [
        new TokyoTower(lib, glowTex),
        new MountFuji(lib, glowTex),
        new ToriiGate(lib, glowTex),
        new Pagoda(lib, glowTex),
        new Village(lib, glowTex)
      ];
      for (var i = 0; i < this.landmarks.length; i++) this.island.group.add(this.landmarks[i].group);

      this.leaves = new MapleLeafSystem(lib, this.island, CONFIG.leafCapacity);
      scene.add(this.leaves.mesh);
      this._leafUserOffset = 0;

      this.cycle = new DayNightCycle({
        sky: this.sky, hemi: this.hemi, key: key, fog: scene.fog,
        seaMat: this.backdrop.seaMat, cloudMat: this.clouds.material
      });

      // --- 互動 / 介面 / 音效 ---
      this.controls = new OrbitController(camera, canvas);
      this.audio = new AmbientAudio();
      this.hud = new HUD(this);
      var self = this;
      this.controls.onInteract = function () { self.hud.dismissHint(); };

      this.speedIndex = 0;
      this.fastForward = false;
      this.keysDown = { left: false, right: false };
      this.statsVisible = !this._isCompact();
      this.hud.setStatsVisible(this.statsVisible);
      this.helpVisible = false;
      if (!this.audio.supported) this.hud.btnSound.hidden = true;

      // --- 主迴圈狀態 ---
      this.time = 0;
      this._last = performance.now();
      this._fps = 60;
      this._frames = 0;
      this._fpsTimer = 0;
      this._lowFpsTime = 0;

      this._bindEvents();
      this.resize();
      this._frame = this._frame.bind(this);
      requestAnimationFrame(this._frame);
    }

    _isCompact() {
      return window.innerWidth <= 560 || window.innerHeight <= 360;
    }

    /** 依視窗面積決定預設楓葉數：小預覽卡不需要上千片，省下的效能留給流暢度。 */
    _baseLeafCount() {
      var area = window.innerWidth * window.innerHeight;
      return area < 140000 ? 520 : area < 520000 ? 900 : 1400;
    }
    _defaultLeafCount() {
      return clamp(this._baseLeafCount() + this._leafUserOffset, 100, CONFIG.leafCapacity);
    }

    _bindEvents() {
      var self = this;
      window.addEventListener('resize', function () { self.resize(); });
      if (window.ResizeObserver) {
        new ResizeObserver(function () { self.resize(); }).observe(document.documentElement);
      }

      window.addEventListener('keydown', function (e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        var k = e.key;
        if (k === ' ' || k === 'Spacebar') { e.preventDefault(); if (!e.repeat) self.togglePause(); }
        else if (k === 'ArrowLeft') { self.keysDown.left = true; e.preventDefault(); }
        else if (k === 'ArrowRight') { self.keysDown.right = true; e.preventDefault(); }
        else if (k >= '1' && k <= '4') self.setSpeedIndex(Number(k) - 1);
        else if (k === ']') self.setSpeedIndex(Math.min(self.speedIndex + 1, CONFIG.speeds.length - 1));
        else if (k === '[') self.setSpeedIndex(Math.max(self.speedIndex - 1, 0));
        else if (k === 'f' || k === 'F') self.fastForward = true;
        else if ((k === 'n' || k === 'N') && !e.repeat) self.cycle.skipToNextPhase();
        else if ((k === 'd' || k === 'D') && !e.repeat) self.toggleStats();
        else if ((k === 'm' || k === 'M') && !e.repeat) self.toggleSound();
        else if ((k === 'h' || k === 'H' || k === '?') && !e.repeat) self.toggleHelp();
        else if (k === 'Escape') { if (self.helpVisible) self.toggleHelp(); }
        else if (k === 'r' || k === 'R') self.controls.reset();
        else if (k === '+' || k === '=') self.adjustLeaves(100);
        else if (k === '-' || k === '_') self.adjustLeaves(-100);
      });
      window.addEventListener('keyup', function (e) {
        var k = e.key;
        if (k === 'ArrowLeft') self.keysDown.left = false;
        else if (k === 'ArrowRight') self.keysDown.right = false;
        else if (k === 'f' || k === 'F') self.fastForward = false;
      });
      window.addEventListener('blur', function () {
        self.keysDown.left = self.keysDown.right = false;
        self.fastForward = false;
      });

      // WebGL context 遺失時阻止預設行為，瀏覽器恢復後 three.js 會自動重建資源
      this.canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); });
    }

    // ---------------- 控制項 ----------------
    togglePause() {
      this.cycle.paused = !this.cycle.paused;
      this.hud.setPaused(this.cycle.paused);
    }
    setSpeedIndex(i) {
      this.speedIndex = i;
      this.hud.setSpeed(CONFIG.speeds[i]);
    }
    cycleSpeed() { this.setSpeedIndex((this.speedIndex + 1) % CONFIG.speeds.length); }
    toggleSound() { this.hud.setSound(this.audio.toggle()); }
    toggleStats() {
      this.statsVisible = !this.statsVisible;
      this.hud.setStatsVisible(this.statsVisible);
    }
    toggleHelp() {
      this.helpVisible = !this.helpVisible;
      this.hud.setHelpVisible(this.helpVisible);
      this.hud.dismissHint();
    }
    adjustLeaves(delta) {
      var target = clamp(this.leaves.active + delta, 100, CONFIG.leafCapacity);
      this._leafUserOffset += target - this.leaves.active;
      this.leaves.setActiveCount(target);
    }

    /** RWD：視窗或 iframe 尺寸改變時更新 renderer、相機與粒子密度。 */
    resize() {
      var w = window.innerWidth, h = window.innerHeight;
      if (!w || !h) return;
      if (w === this._w && h === this._h) return;
      this._w = w; this._h = h;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.controls.fit(w / h);
      // 島在畫面上越小（小預覽卡、直式手機），葉片也越小 → 依「每單位幾個像素」放大葉片維持可辨識度
      var pixelsPerUnit = h / (2 * this.controls.baseDistance * Math.tan(this.camera.fov * Math.PI / 360));
      this.leaves.sizeScale = clamp(22 / pixelsPerUnit, 1, 1.9);
      this.leaves.setActiveCount(this._defaultLeafCount());
    }

    /**
     * 自適應品質：連續 3 秒低於 40 FPS 時，先降像素比、再逐步減少楓葉（有下限），
     * 確保低階裝置與長時間運行仍保持流暢（只降不升，避免來回震盪）。
     */
    _adaptQuality(fps) {
      if (fps < 40) this._lowFpsTime += 0.5; else this._lowFpsTime = 0;
      if (this._lowFpsTime < 3) return;
      this._lowFpsTime = 0;
      if (this.pixelRatio > 1) {
        this.pixelRatio = Math.max(1, this.pixelRatio - 0.5);
        this.renderer.setPixelRatio(this.pixelRatio);
        this.renderer.setSize(this._w, this._h, false);
        this.sky.starUniforms.uPixelRatio.value = this.pixelRatio;
      } else {
        // 楓葉最多降到預設值的 60%（且不低於 400 片），畫面仍保有「大量落葉」的密度
        var floor = Math.max(400, Math.round(this._baseLeafCount() * 0.6));
        if (this.leaves.active > floor) {
          var target = Math.max(floor, Math.round(this.leaves.active * 0.8));
          this._leafUserOffset += target - this.leaves.active;
          this.leaves.setActiveCount(target);
        }
      }
    }

    /** 主迴圈：requestAnimationFrame + deltaTime，所有動畫皆以秒為單位推進。 */
    _frame(now) {
      requestAnimationFrame(this._frame);
      var rawDt = (now - this._last) / 1000;
      this._last = now;
      if (!(rawDt > 0)) return;
      // 分頁切到背景再回來時 rAF 會停很久：限制單幀最大時間步，避免物理與日夜瞬間跳躍
      var dt = Math.min(rawDt, 0.1);
      this.time += dt;
      var time = this.time;

      // 1) 日夜循環（速度鍵只影響日夜，不影響楓葉與島的動畫）
      this.cycle.speed = CONFIG.speeds[this.speedIndex] * (this.fastForward ? 6 : 1);
      this.cycle.update(dt, time);
      var level = this.cycle.lightLevel;

      // 2) 場景動畫
      this.island.update(dt, time, level);
      for (var i = 0; i < this.landmarks.length; i++) {
        this.landmarks[i].setLightLevel(level, time);
        this.landmarks[i].update(dt, time, level);
      }
      this.leaves.update(dt, time);
      this.clouds.update(dt, time, this.controls.baseDistance * 1.3);
      this.rocks.update(dt, time);

      // 3) 相機（拖曳只改角度，這裡統一套用 → 拖曳時動畫不中斷）
      if (this.keysDown.left) this.controls.nudge(1.4 * dt);
      if (this.keysDown.right) this.controls.nudge(-1.4 * dt);
      this.controls.update(dt);

      // 4) 音效與介面
      this.audio.update(this.cycle.state.stars);
      this.hud.updateCycle(this.cycle);

      this.renderer.render(this.scene, this.camera);

      // 5) FPS 統計（每 0.5 秒）
      this._frames++;
      this._fpsTimer += rawDt;
      if (this._fpsTimer >= 0.5) {
        this._fps = this._frames / this._fpsTimer;
        var hiccup = this._fpsTimer > 1.5;            // 分頁被節流時不列入品質判斷
        this._frames = 0;
        this._fpsTimer = 0;
        this.hud.updateStats(this._fps, this.leaves.active, this.renderer.info.render, this.cycle.duration / this.cycle.speed);
        if (!hiccup) this._adaptQuality(this._fps);
      }
    }
  }

  /* ------------------------------------------------------------------------
   * 啟動
   * ---------------------------------------------------------------------- */
  try {
    window.__tokyoIsland = new App();
  } catch (err) {
    if (window.console) console.error(err);
    fatal('無法建立 WebGL 場景：' + (err && err.message ? err.message : err) + '。請確認瀏覽器已啟用 WebGL / 硬體加速。');
  }
})();
