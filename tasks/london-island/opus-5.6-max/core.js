/**
 * core.js — 共用基礎
 *   1. CONFIG / SEASONS / PHASES：全域時間與場景設定
 *   2. 數學工具、可重現亂數、CPU 雜訊
 *   3. GeometryBuilder：把大量基本幾何體合併成單一 draw call
 *   4. ToonKit：卡通材質工廠（MeshToonMaterial + 積雪 / 晨霧 / 亮燈 / 描邊注入）
 *
 * 全部以傳統 <script> 載入並掛在 window.LondonIsland 底下，
 * 因此直接用 file:// 開啟 index.html 也能執行（ES module 會被瀏覽器的 CORS 擋下）。
 */
window.LondonIsland = window.LondonIsland || {};

(function (LI) {
  'use strict';

  /* ================================================================== *
   * 1. 設定
   * ================================================================== */
  LI.CONFIG = Object.freeze({
    DAY_LENGTH: 15,        // 一次完整日夜輪轉（秒）
    DAYS_PER_SEASON: 2,    // 每一季經過的天數 → 30 秒一季、120 秒一年
    SEASON_BLEND: 5,       // 自動換季的漸變時間（秒）
    SEASON_BLEND_MANUAL: 2.6, // 手動換季的漸變時間（秒）
    START_TIME: 0.15,      // 起始時刻（0 = 日出 06:00）
    SEASON_TURN: 0.1,      // 每季在這個時刻正式換季（漸變在前一晚進行）
    START_SEASON: 0,       // 從春天開始
    ISLAND_RX: 24,         // 島嶼橢圓半徑（x）
    ISLAND_RZ: 19.5,       // 島嶼橢圓半徑（z）
    WATER_Y: -0.55,        // 泰晤士河水面高度（島嶼座標）
    MAX_PIXEL_RATIO: 2,
  });

  LI.SEASONS = [
    { key: 'spring', zh: '春', en: 'Spring' },
    { key: 'summer', zh: '夏', en: 'Summer' },
    { key: 'autumn', zh: '秋', en: 'Autumn' },
    { key: 'winter', zh: '冬', en: 'Winter' },
  ];

  /** 四個時段；at = 手動跳轉時的目標時刻（0..1，0 = 日出、0.5 = 日落） */
  LI.PHASES = [
    { key: 'dawn', zh: '黎明', en: 'Dawn', at: 0.985, from: 0.93 },
    { key: 'day', zh: '白天', en: 'Day', at: 0.2, from: 0.07 },
    { key: 'dusk', zh: '黃昏', en: 'Dusk', at: 0.468, from: 0.42 },
    { key: 'night', zh: '夜晚', en: 'Night', at: 0.7, from: 0.57 },
  ];

  /* ================================================================== *
   * 2. 數學工具
   * ================================================================== */
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  /** 與幀率無關的指數逼近 */
  const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));
  const mod = (v, n) => ((v % n) + n) % n;

  /** mulberry32：可重現的亂數，讓小島每次載入都長得一樣 */
  class Rand {
    constructor(seed) { this.s = seed >>> 0; }
    next() {
      let t = (this.s += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(a, b) { return a + (b - a) * this.next(); }
    pick(list) { return list[Math.floor(this.next() * list.length)]; }
    sign() { return this.next() < 0.5 ? -1 : 1; }
  }

  const hash2 = (x, y) => {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  };
  /** 2D value noise（建模用，回傳 0..1） */
  const noise2 = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    return lerp(
      lerp(hash2(ix, iy), hash2(ix + 1, iy), fx),
      lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), fx),
      fy
    );
  };

  /** '#rrggbb' → [r, g, b]（0..1，顯示空間；天空等直接輸出螢幕色的著色器使用） */
  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  LI.math = { TAU, clamp, clamp01, lerp, smoothstep, damp, mod, Rand, noise2, hash2, hexToRgb };

  /* ================================================================== *
   * 3. GeometryBuilder
   * ------------------------------------------------------------------
   * 地標由上百個基本幾何體組成；若每個都是獨立 Mesh，draw call 會爆量。
   * 這裡在建模階段就把所有零件烘焙進單一 BufferGeometry，並附帶：
   *   color    頂點色（取代多材質）
   *   aOutline 平滑化法線（描邊外殼往外擴張的方向，避免硬邊裂開）
   *   aGlow    夜間自發光顏色 rgb + 亮燈延遲 w（燈會一盞一盞亮起）
   * ================================================================== */
  const colorCache = new Map();
  const toColor = (c) => {
    if (typeof c !== 'string') return c;
    let color = colorCache.get(c);
    if (!color) colorCache.set(c, (color = new THREE.Color(c)));
    return color;
  };

  const composeTransform = (t) => {
    const s = t.s === undefined ? 1 : t.s;
    return new THREE.Matrix4().compose(
      new THREE.Vector3(t.x || 0, t.y || 0, t.z || 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(t.rx || 0, t.ry || 0, t.rz || 0, t.order || 'XYZ')),
      new THREE.Vector3(
        t.sx === undefined ? s : t.sx,
        t.sy === undefined ? s : t.sy,
        t.sz === undefined ? s : t.sz
      )
    );
  };

  class GeometryBuilder {
    constructor() {
      this.parts = [];
      this.stack = [new THREE.Matrix4()];
      this.vertexCount = 0;
      this.indexCount = 0;
    }

    /** 在 fn 執行期間套用額外變換，方便「同一面牆轉四次」之類的重複結構 */
    at(t, fn) {
      const m = composeTransform(t).premultiply(this.stack[this.stack.length - 1]);
      this.stack.push(m);
      fn(this);
      this.stack.pop();
      return this;
    }

    /**
     * @param {THREE.BufferGeometry} geometry 來源幾何（用完即丟，不會上傳 GPU）
     * @param {string|THREE.Color} color
     * @param {object} t 變換 {x,y,z,rx,ry,rz,s,sx,sy,sz} 與外觀選項：
     *   shade   底部壓暗比例（便宜的假 AO）
     *   outline 描邊粗細倍率（0 = 不描邊）
     *   glow    { c, k, d }：夜間自發光顏色（可為 (x,y,z) => 顏色 函式）/ 強度 / 亮燈延遲
     *   uplight { c, from, to, d }：投射燈，亮度沿高度由 from 漸變到 to
     */
    add(geometry, color, t = {}) {
      const m = composeTransform(t).premultiply(this.stack[this.stack.length - 1]);
      const nm = new THREE.Matrix3().getNormalMatrix(m);
      const flip = m.determinant() < 0;
      const srcPos = geometry.attributes.position;
      const srcNor = geometry.attributes.normal;
      const n = srcPos.count;
      const position = new Float32Array(n * 3);
      const normal = new Float32Array(n * 3);
      const v = new THREE.Vector3();
      let minY = Infinity, maxY = -Infinity;

      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(srcPos, i).applyMatrix4(m);
        position[i * 3] = v.x; position[i * 3 + 1] = v.y; position[i * 3 + 2] = v.z;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
        v.fromBufferAttribute(srcNor, i).applyMatrix3(nm).normalize();
        normal[i * 3] = v.x; normal[i * 3 + 1] = v.y; normal[i * 3 + 2] = v.z;
      }

      // 頂點色 + 高度漸層
      const base = toColor(color);
      const shade = t.shade === undefined ? 0.14 : t.shade;
      const span = maxY - minY || 1;
      const colors = new Float32Array(n * 3);
      const glow = new Float32Array(n * 4);
      const glowAt = t.glow && typeof t.glow.c === 'function' ? t.glow.c : null;
      let gc = glowAt ? null : t.glow ? toColor(t.glow.c) : t.uplight ? toColor(t.uplight.c) : null;
      for (let i = 0; i < n; i++) {
        const h = (position[i * 3 + 1] - minY) / span;
        const k = 1 - shade * (1 - h);
        colors[i * 3] = base.r * k; colors[i * 3 + 1] = base.g * k; colors[i * 3 + 2] = base.b * k;
        if (t.glow) {
          if (glowAt) gc = toColor(glowAt(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]));
          glow[i * 4] = gc.r * t.glow.k; glow[i * 4 + 1] = gc.g * t.glow.k; glow[i * 4 + 2] = gc.b * t.glow.k;
          glow[i * 4 + 3] = t.glow.d || 0;
        } else if (t.uplight) {
          const e = lerp(t.uplight.from, t.uplight.to, h);
          glow[i * 4] = base.r * gc.r * e; glow[i * 4 + 1] = base.g * gc.g * e; glow[i * 4 + 2] = base.b * gc.b * e;
          glow[i * 4 + 3] = t.uplight.d || 0;
        }
      }

      // 索引（鏡射變換需反轉繞序，否則背面剔除會出錯）
      const src = geometry.index;
      const ic = src ? src.count : n;
      const index = new Uint32Array(ic);
      for (let i = 0; i < ic; i++) index[i] = src ? src.getX(i) : i;
      if (flip) for (let i = 0; i < ic; i += 3) { const a = index[i]; index[i] = index[i + 1]; index[i + 1] = a; }

      const outline = GeometryBuilder.smoothNormals(position, normal, t.outline === undefined ? 1 : t.outline);
      this.parts.push({ position, normal, color: colors, glow, outline, index });
      this.vertexCount += n;
      this.indexCount += ic;
      return this;
    }

    /** 同位置的頂點共用平均法線 → 描邊外殼在稜角處仍然相連 */
    static smoothNormals(position, normal, scale) {
      const n = position.length / 3;
      const out = new Float32Array(position.length);
      if (scale === 0) return out;
      const slot = new Map();
      const sums = [];
      const ids = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        const x = Math.round(position[i * 3] * 512), y = Math.round(position[i * 3 + 1] * 512), z = Math.round(position[i * 3 + 2] * 512);
        const key = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
        let id = slot.get(key);
        if (id === undefined) { id = sums.length; slot.set(key, id); sums.push([0, 0, 0]); }
        ids[i] = id;
        const s = sums[id];
        s[0] += normal[i * 3]; s[1] += normal[i * 3 + 1]; s[2] += normal[i * 3 + 2];
      }
      for (let i = 0; i < n; i++) {
        const s = sums[ids[i]];
        const l = Math.hypot(s[0], s[1], s[2]) || 1;
        out[i * 3] = (s[0] / l) * scale; out[i * 3 + 1] = (s[1] / l) * scale; out[i * 3 + 2] = (s[2] / l) * scale;
      }
      return out;
    }

    /* ---- 常用零件；y 一律代表「底部高度」，球體除外 ---- */
    box(color, w, h, d, x, y, z, o = {}) {
      return this.add(new THREE.BoxGeometry(w, h, d), color, { ...o, x, y: y + h / 2, z });
    }
    cyl(color, rTop, rBottom, h, seg, x, y, z, o = {}) {
      return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), color, { ...o, x, y: y + h / 2, z });
    }
    cone(color, r, h, seg, x, y, z, o = {}) {
      return this.add(new THREE.ConeGeometry(r, h, seg), color, { ...o, x, y: y + h / 2, z });
    }
    ball(color, r, x, y, z, o = {}) {
      return this.add(new THREE.SphereGeometry(r, o.seg || 12, o.rings || 8), color, { ...o, x, y, z });
    }
    /** 四角錐台（屋頂）；w = 邊長 */
    hip(color, wTop, wBottom, h, x, y, z, o = {}) {
      const g = new THREE.CylinderGeometry(wTop * Math.SQRT1_2, wBottom * Math.SQRT1_2, h, 4);
      g.rotateY(Math.PI / 4);
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      return this.add(flat, color, { ...o, x, y: y + h / 2, z });
    }
    /** 雙坡屋頂（三角柱），屋脊沿 x 軸 */
    gable(color, w, h, d, x, y, z, o = {}) {
      const a = w / 2, c = d / 2;
      const P = [[-a, 0, c], [a, 0, c], [a, h, 0], [-a, h, 0], [-a, 0, -c], [a, 0, -c]];
      const F = [0, 1, 2, 0, 2, 3, 5, 4, 3, 5, 3, 2, 4, 0, 3, 1, 5, 2, 0, 4, 5, 0, 5, 1];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(F.flatMap((i) => P[i]), 3));
      g.computeVertexNormals();
      return this.add(g, color, { ...o, x, y, z });
    }
    /** 朝向 +z 的拱形平面（窗、門洞）；y 為底部 */
    arch(color, w, h, x, y, z, o = {}) {
      const r = w / 2;
      const shape = new THREE.Shape();
      shape.moveTo(-r, 0);
      shape.lineTo(r, 0);
      shape.lineTo(r, h - r);
      shape.absarc(0, h - r, r, 0, Math.PI, false);
      shape.lineTo(-r, 0);
      return this.add(new THREE.ShapeGeometry(shape, o.seg || 4), color, { outline: 0, shade: 0.1, ...o, x, y, z });
    }
    /** 兩點之間的圓桿（纜繩、桁架、支腳） */
    rod(color, a, b, r, seg = 6, o = {}) {
      const from = new THREE.Vector3(a[0], a[1], a[2]);
      const dir = new THREE.Vector3(b[0], b[1], b[2]).sub(from);
      const len = dir.length();
      const g = new THREE.CylinderGeometry(o.rEnd === undefined ? r : o.rEnd, r, len, seg);
      g.translate(0, len / 2, 0);
      g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
      ));
      return this.add(g, color, { ...o, x: a[0], y: a[1], z: a[2] });
    }

    build() {
      const position = new Float32Array(this.vertexCount * 3);
      const normal = new Float32Array(this.vertexCount * 3);
      const color = new Float32Array(this.vertexCount * 3);
      const outline = new Float32Array(this.vertexCount * 3);
      const glow = new Float32Array(this.vertexCount * 4);
      const index = new Uint32Array(this.indexCount);
      let vo = 0, io = 0;
      for (const p of this.parts) {
        position.set(p.position, vo * 3);
        normal.set(p.normal, vo * 3);
        color.set(p.color, vo * 3);
        outline.set(p.outline, vo * 3);
        glow.set(p.glow, vo * 4);
        for (let i = 0; i < p.index.length; i++) index[io + i] = p.index[i] + vo;
        vo += p.position.length / 3;
        io += p.index.length;
      }
      this.parts.length = 0;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      g.setAttribute('aOutline', new THREE.BufferAttribute(outline, 3));
      g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 4));
      g.setIndex(new THREE.BufferAttribute(index, 1));
      g.computeBoundingSphere();
      return g;
    }
  }
  LI.GeometryBuilder = GeometryBuilder;
  LI.toColor = toColor;

  /* ================================================================== *
   * 4. GLSL 片段與卡通材質工廠
   * ================================================================== */
  const GLSL = {};

  GLSL.noise = /* glsl */ `
    float liHash( vec2 p ) {
      vec3 q = fract( vec3( p.xyx ) * 0.1031 );
      q += dot( q, q.yzx + 33.33 );
      return fract( ( q.x + q.y ) * q.z );
    }
    float liNoise( vec2 p ) {
      vec2 i = floor( p );
      vec2 f = fract( p );
      f = f * f * ( 3.0 - 2.0 * f );
      return mix(
        mix( liHash( i ), liHash( i + vec2( 1.0, 0.0 ) ), f.x ),
        mix( liHash( i + vec2( 0.0, 1.0 ) ), liHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
    }`;

  /**
   * 大氣：天空漸層 + 遠景霧 + 近地晨霧。
   * 天穹與所有物件共用同一個 liSky()，因此遠方雲朵會精準融進背後的天空，
   * 而不是融進單一顏色的霧。顏色皆為顯示空間（sRGB），輸出前不再轉換。
   */
  GLSL.atmosphere = /* glsl */ `
    uniform float uTime;
    uniform vec3 uEye;
    uniform vec3 uSkyTop;
    uniform vec3 uSkyMid;
    uniform vec3 uSkyLow;
    uniform vec3 uSkyDeep;
    uniform vec3 uHaloPos;
    uniform vec3 uHaloColor;
    uniform vec2 uFogRange;
    uniform float uMist;
    uniform float uMistHeight;
    uniform vec3 uMistColor;

    vec3 liSky( vec3 dir ) {
      // 小島飄在高空，視線多半朝下，因此把「地平線」壓低到 h = -0.2 附近
      float h = dir.y;
      vec3 c = mix( uSkyDeep, uSkyLow, smoothstep( -0.66, -0.2, h ) );
      c = mix( c, uSkyMid, smoothstep( -0.24, 0.05, h ) );
      c = mix( c, uSkyTop, smoothstep( -0.04, 0.6, h ) );
      float s = max( dot( dir, normalize( uHaloPos - uEye ) ), 0.0 );
      float s4 = s * s * s * s;
      float s16 = s4 * s4 * s4 * s4;
      // 以「濾色」方式疊上日月光暈：天空本來就亮的地方加得少，才不會爆成一片死白
      return c + uHaloColor * ( s4 * 0.12 + s16 * 0.3 + s16 * s16 * s16 * 0.4 ) * ( 1.0 - 0.85 * c );
    }

    float liMistAmount( vec3 p ) {
      if ( uMist < 0.004 ) return 0.0; // 無霧的季節省下兩次雜訊取樣
      // 高度指數衰減 × 緩慢漂移的雜訊 = 貼地流動的晨霧（往下也會衰減，岩壁才不會整片發白）
      float h = exp( - max( p.y + 0.6, 0.0 ) / uMistHeight + min( p.y + 1.2, 0.0 ) * 0.24 );
      float n = liNoise( p.xz * 0.13 + vec2( uTime * 0.11, uTime * 0.05 ) ) * 0.65
              + liNoise( vec2( p.x + p.z, p.y * 2.2 ) * 0.27 - vec2( uTime * 0.16, 0.0 ) ) * 0.35;
      return clamp( uMist * h * ( 0.3 + 1.2 * n ), 0.0, 0.94 );
    }

    vec3 liAtmosphere( vec3 color, vec3 p ) {
      vec3 ray = p - uEye;
      float d = length( ray );
      color = mix( color, liSky( ray / d ), smoothstep( uFogRange.x, uFogRange.y, d ) );
      return mix( color, uMistColor, liMistAmount( p ) );
    }`;

  /** 頂點著色器：風擺、樹冠明暗、亮燈延遲、世界座標 */
  const TOON_VERTEX_PARS = /* glsl */ `
    varying vec3 vWPos;
    uniform float uTimeV;
    uniform vec2 uWind;
    #ifdef LI_GLOW
      attribute vec4 aGlow;
      uniform float uLights;
      uniform float uGlowGain;
      varying vec3 vGlow;
    #endif
    #ifdef LI_FOLIAGE
      attribute float aTone;
      varying float vTone;
      varying float vCrown;
    #endif
    #ifdef LI_OUTLINE
      attribute vec3 aOutline;
      uniform float uOutline;
    #endif`;

  const TOON_VERTEX_BEGIN = /* glsl */ `
    #include <begin_vertex>
    #ifdef LI_OUTLINE
      transformed += aOutline * uOutline;
    #endif
    #ifdef LI_FOLIAGE
      vCrown = smoothstep( LI_CROWN_Y * 0.5, LI_CROWN_Y * 1.5, transformed.y );
      vTone = aTone;
    #endif
    #ifdef LI_SWAY
      {
        vec3 root = modelMatrix[ 3 ].xyz;
        #ifdef USE_INSTANCING
          root += instanceMatrix[ 3 ].xyz;
        #endif
        float bend = max( transformed.y - LI_SWAY_FROM, 0.0 ) * LI_SWAY;
        float ph = uTimeV * 1.9 + root.x * 0.35 + root.z * 0.27;
        transformed.x += ( 0.5 + 0.5 * sin( ph ) + 0.22 * sin( ph * 2.7 ) ) * uWind.x * bend;
        transformed.z += ( 0.4 + 0.5 * sin( ph * 0.8 + 1.7 ) ) * uWind.y * bend;
      }
    #endif`;

  const TOON_VERTEX_END = /* glsl */ `
    #include <fog_vertex>
    {
      vec4 liW = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        liW = instanceMatrix * liW;
      #endif
      vWPos = ( modelMatrix * liW ).xyz;
    }
    #ifdef LI_GLOW
      // uLights 由 0 升到 1.15；每扇窗依自己的延遲 aGlow.w 先後點亮
      vGlow = aGlow.rgb * smoothstep( aGlow.w, aGlow.w + 0.14, uLights ) * uGlowGain;
    #endif`;

  const TOON_FRAGMENT_PARS = /* glsl */ `
    varying vec3 vWPos;
    uniform float uSnow;
    uniform float uSnowMax;
    uniform float uWet;
    uniform vec3 uRim;
    uniform vec3 uSkyLight;
    uniform vec3 uGrade;
    uniform vec3 uTint;
    #ifdef LI_GLOW
      varying vec3 vGlow;
    #endif
    #ifdef LI_FOLIAGE
      varying float vTone;
      varying float vCrown;
      uniform vec3 uLeafA;
      uniform vec3 uLeafB;
    #endif
    #ifdef LI_GROUND
      uniform vec3 uGrassA;
      uniform vec3 uGrassB;
    #endif
    #ifdef LI_CLOUD
      uniform vec3 uKeyDir;
      uniform vec3 uDeckColor;
    #endif`;

  const TOON_FRAGMENT_SURFACE = /* glsl */ `
    #include <emissivemap_fragment>
    {
      vec3 wN = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
      float up = smoothstep( 0.3, 0.75, wN.y );
      float facing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );

      #ifdef LI_GROUND
        // 草地：大塊色斑 + 細碎筆觸，量化成色階以維持手繪感
        float patches = liNoise( vWPos.xz * 0.33 ) * 0.7 + liNoise( vWPos.xz * 1.1 ) * 0.3;
        float tufts = liNoise( vWPos.xz * vec2( 5.2, 7.5 ) );
        float tone = smoothstep( 0.42, 0.47, patches ) * 0.55 + smoothstep( 0.6, 0.64, patches ) * 0.45;
        diffuseColor.rgb *= mix( uGrassA, uGrassB, tone ) * ( 0.95 + 0.12 * step( 0.68, tufts ) );
      #endif

      #ifdef LI_FOLIAGE
        // 每棵樹以 aTone 在兩個季節色之間取色；樹冠底部偏暗、頂端偏亮
        diffuseColor.rgb = mix( uLeafA, uLeafB, vTone ) * diffuseColor.rgb * mix( 0.72, 1.12, vCrown );
      #endif

      // ---- 積雪：只覆蓋朝上的面，並以雜訊當門檻，讓雪一塊一塊地長出來 ----
      #ifdef LI_FOLIAGE
        up = smoothstep( -0.15, 0.5, wN.y ); // 樹冠蓬鬆，肩部也積得住雪
      #endif
      if ( uSnow > 0.004 ) {
        float drift = liNoise( vWPos.xz * 0.8 ) * 0.55 + liNoise( vWPos.xz * 2.6 + vWPos.y ) * 0.45;
        float cover = smoothstep( drift - 0.1, drift + 0.1, uSnow * 1.3 - 0.12 ) * up * uSnowMax;
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.84, 0.9, 0.98 ), cover );
      }

      // ---- 潮濕：表面顏色變深，掠射角反射天光 ----
      float wet = uWet * up;
      diffuseColor.rgb *= 1.0 - 0.2 * wet;
      totalEmissiveRadiance += uSkyLight * wet * pow( 1.0 - facing, 3.0 ) * 0.55;

      #ifdef LI_THIN
        // 飄落的葉片與花瓣很薄：背光時仍透出天光，不會變成黑色剪影
        totalEmissiveRadiance += diffuseColor.rgb * uSkyLight * LI_THIN;
      #endif

      // ---- 卡通輪廓光 ----
      totalEmissiveRadiance += uRim * smoothstep( 0.52, 0.78, 1.0 - facing ) * ( 1.0 - up ) * ( 0.25 + diffuseColor.rgb );

      #ifdef LI_GLOW
        totalEmissiveRadiance += vGlow;
      #endif
    }`;

  const TOON_FRAGMENT_END = /* glsl */ `
    #ifdef LI_OUTLINE
      gl_FragColor.rgb = uInk;
    #else
      {
        // 季節調色：飽和度 / 對比 / 亮度
        float luma = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
        gl_FragColor.rgb = mix( vec3( luma ), gl_FragColor.rgb, uGrade.x );
        gl_FragColor.rgb = ( ( gl_FragColor.rgb - 0.5 ) * uGrade.y + 0.5 ) * uGrade.z * uTint;
      }
    #endif
    #ifdef LI_CLOUD
      {
        // 雲有自己的雙色配色：受光面取雲海色、背光面取天空色，不受草地反光影響，雲影才會乾淨
        vec3 wN = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
        float k = dot( wN, uKeyDir ) * 0.5 + wN.y * 0.5;
        k = smoothstep( -0.5, 0.0, k ) * 0.55 + smoothstep( 0.1, 0.5, k ) * 0.45;
        gl_FragColor.rgb = mix( mix( uSkyMid, uSkyLow, 0.4 ), uDeckColor, k );
        // 邊緣依視角溶進天空，不透明也能有蓬鬆感
        vec3 ray = normalize( vWPos - uEye );
        float edge = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, liSky( ray ), smoothstep( 0.35, 1.0, edge ) * 0.75 );
      }
    #endif
    gl_FragColor.rgb = liAtmosphere( max( gl_FragColor.rgb, 0.0 ), vWPos );`;

  class ToonKit {
    constructor() {
      const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
      const time = { value: 0 };
      /** 全場景共用的 uniform；每幀只需更新一次，所有材質立即生效 */
      this.uniforms = {
        uTime: time,
        uTimeV: time,
        uEye: v3(), // 鏡頭世界座標；自行上傳，不依賴各材質是否會收到內建的 cameraPosition
        uWind: { value: new THREE.Vector2(0.5, 0.2) },
        uLights: { value: 0 },
        uGlowGain: { value: 1 },  // 天還亮著時燈光較弱，入夜後全亮
        uSnow: { value: 0 },
        uWet: { value: 0 },
        uRim: v3(),
        uSkyLight: v3(1, 1, 1),
        uGrade: v3(1, 1, 1),
        uTint: v3(1, 1, 1),
        uLeafA: v3(), uLeafB: v3(),
        uGrassA: v3(), uGrassB: v3(),
        uOutline: { value: 0.045 },
        uInk: v3(0.2, 0.17, 0.28),
        uSkyTop: v3(), uSkyMid: v3(), uSkyLow: v3(), uSkyDeep: v3(),
        uDeckColor: v3(1, 1, 1), uKeyDir: v3(0, 1, 0), // 雲海色、主光方向（世界座標）
        uHaloPos: v3(0, 0, -90), uHaloColor: v3(),
        uFogRange: { value: new THREE.Vector2(70, 260) },
        uMist: { value: 0 }, uMistHeight: { value: 2 }, uMistColor: v3(1, 1, 1),
      };
      this.cache = new Map();
      this.outlines = [];
      this.ramp = ToonKit.createRamp([[0.03, 0.5], [0.4, 0.8], [0.82, 1]]);
    }

    /** 階梯式明暗貼圖：dot(N,L) 映射到數個色階，色階之間保留 1~2 texel 柔邊 */
    static createRamp(steps) {
      const size = 128;
      const data = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        const d = (i / (size - 1)) * 2 - 1;
        let v = 0, prev = 0;
        for (const [edge, level] of steps) {
          v += (level - prev) * smoothstep(edge - 0.02, edge + 0.02, d);
          prev = level;
        }
        data[i] = Math.round(clamp01(v) * 255);
      }
      const tex = new THREE.DataTexture(data, size, 1, THREE.RedFormat);
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }

    pick(...names) {
      const out = {};
      for (const n of names) out[n] = this.uniforms[n];
      return out;
    }

    /** 自訂 ShaderMaterial 需要的大氣 uniform */
    atmosphereUniforms(extra = {}) {
      return Object.assign(
        this.pick('uTime', 'uEye', 'uSkyTop', 'uSkyMid', 'uSkyLow', 'uSkyDeep', 'uHaloPos', 'uHaloColor',
          'uFogRange', 'uMist', 'uMistHeight', 'uMistColor'),
        extra
      );
    }

    /**
     * 取得（或建立）卡通材質。相同選項會共用同一個實例。
     * o.snow    積雪上限 0..1        o.sway    風擺幅度（o.swayFrom 起始高度）
     * o.glow    是否含夜間自發光      o.foliage 樹冠（季節變色，值 = 樹冠中心高度）
     * o.ground  草地圖樣             o.cloud   雲朵雙色配色與邊緣柔化
     * o.thin    薄片透光比例（落葉、花瓣）
     */
    material(o = {}, instanced = false, instanceColor = false) {
      const key = JSON.stringify([o.snow, o.glow, o.sway, o.swayFrom, o.foliage, o.ground, o.cloud, o.thin, o.double, o.emissive, instanced, instanceColor, o.map ? o.map.id : 0, o.key]);
      let mat = this.cache.get(key);
      if (mat) return mat;
      mat = new THREE.MeshToonMaterial({
        color: 0xffffff,
        vertexColors: o.vertexColors !== false,
        gradientMap: this.ramp,
        side: o.double ? THREE.DoubleSide : THREE.FrontSide,
      });
      if (o.map) mat.map = o.map;
      if (o.emissive) { mat.emissive.set(o.emissive[0]); mat.emissiveIntensity = o.emissive[1]; }
      this.applyDefines(mat, o);
      if (o.glow) mat.defines.LI_GLOW = '';
      if (o.ground) mat.defines.LI_GROUND = '';
      if (o.cloud) mat.defines.LI_CLOUD = '';
      if (o.thin) mat.defines.LI_THIN = o.thin.toFixed(2);
      mat.onBeforeCompile = (shader) => this.inject(shader, { uSnowMax: { value: o.snow === undefined ? 1 : o.snow } });
      mat.customProgramCacheKey = () => 'li-toon';
      this.cache.set(key, mat);
      return mat;
    }

    /** 反向外殼描邊：把背面沿平滑法線外推，畫出手繪感墨線 */
    outlineMaterial(o = {}, instanced = false) {
      const key = JSON.stringify(['ink', o.sway, o.swayFrom, o.foliage, instanced]);
      let mat = this.cache.get(key);
      if (mat) return mat;
      mat = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide });
      this.applyDefines(mat, o);
      mat.defines.LI_OUTLINE = '';
      mat.onBeforeCompile = (shader) => this.inject(shader, {});
      mat.customProgramCacheKey = () => 'li-ink';
      this.cache.set(key, mat);
      return mat;
    }

    applyDefines(mat, o) {
      mat.defines = mat.defines || {};
      if (o.sway) {
        mat.defines.LI_SWAY = o.sway.toFixed(4);
        mat.defines.LI_SWAY_FROM = (o.swayFrom || 0).toFixed(3);
      }
      if (o.foliage) {
        mat.defines.LI_FOLIAGE = '';
        mat.defines.LI_CROWN_Y = o.foliage.toFixed(3);
      }
    }

    inject(shader, extra) {
      Object.assign(shader.uniforms, this.uniforms, extra);
      const outline = extra.uSnowMax === undefined;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + TOON_VERTEX_PARS)
        .replace('#include <begin_vertex>', TOON_VERTEX_BEGIN)
        .replace('#include <fog_vertex>', TOON_VERTEX_END);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + GLSL.noise + GLSL.atmosphere +
          (outline ? 'varying vec3 vWPos;\nuniform vec3 uInk;' : TOON_FRAGMENT_PARS))
        .replace('#include <fog_fragment>', TOON_FRAGMENT_END);
      if (!outline) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', TOON_FRAGMENT_SURFACE);
      }
    }

    /** 建立卡通網格（可選描邊外殼；外殼與本體共用同一份幾何資料） */
    mesh(geometry, o = {}) {
      const mesh = new THREE.Mesh(geometry, this.material(o));
      mesh.name = o.name || 'toon';
      mesh.castShadow = o.cast !== false;
      mesh.receiveShadow = o.receive !== false;
      if (o.outline !== false) {
        const hull = new THREE.Mesh(geometry, this.outlineMaterial(o));
        hull.name = mesh.name + ':ink';
        mesh.add(hull);
        this.outlines.push(hull);
      }
      return mesh;
    }

    /** InstancedMesh 版本：大量重複物件只佔一個 draw call */
    instanced(geometry, count, o = {}) {
      const mesh = new THREE.InstancedMesh(geometry, this.material(o, true, !!o.instanceColor), count);
      mesh.name = o.name || 'instanced';
      mesh.castShadow = o.cast !== false;
      mesh.receiveShadow = o.receive !== false;
      mesh.frustumCulled = false;
      if (o.outline !== false) {
        const hull = new THREE.InstancedMesh(geometry, this.outlineMaterial(o, true), count);
        hull.name = mesh.name + ':ink';
        hull.instanceMatrix = mesh.instanceMatrix; // 共用矩陣，不重複上傳
        hull.frustumCulled = false;
        mesh.add(hull);
        this.outlines.push(hull);
      }
      return mesh;
    }

    setOutlinesVisible(visible) {
      for (const o of this.outlines) o.visible = visible;
    }
  }

  LI.GLSL = GLSL;
  LI.ToonKit = ToonKit;
})(window.LondonIsland);
