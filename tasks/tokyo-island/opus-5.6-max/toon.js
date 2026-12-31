/**
 * toon.js — 卡通渲染工具箱
 * ---------------------------------------------------------------------------
 * ToonKit          共用的漸層貼圖、MeshToonMaterial 變體與描邊材質
 * GeometryBuilder  把許多基本幾何體「烘焙」成單一 BufferGeometry（一座地標 = 1 個 draw call）
 * shapes           由基本幾何體變形而來的小零件（樑、梯形台、翹角屋頂…）
 */
(function (TI) {
  'use strict';

  const { clamp, lerp, createRandom } = TI.math;

  /* ------------------------------------------------------------------ 小工具 */

  const colorCache = new Map();
  /** '#rrggbb' → 共用的 THREE.Color（線性空間）。回傳值請勿就地修改 */
  TI.color = (hex) => {
    let c = colorCache.get(hex);
    if (!c) {
      c = new THREE.Color(hex);
      colorCache.set(hex, c);
    }
    return c;
  };

  TI.composeMatrix = (at, rot, scale, out = new THREE.Matrix4()) => {
    const p = new THREE.Vector3(...(at || [0, 0, 0]));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot || [0, 0, 0])));
    const s = Array.isArray(scale)
      ? new THREE.Vector3(...scale)
      : new THREE.Vector3(1, 1, 1).multiplyScalar(scale === undefined ? 1 : scale);
    return out.compose(p, q, s);
  };

  /* ------------------------------------------------------------------ 幾何零件 */

  TI.shapes = {
    /** 連接 a、b 兩點的方樑 */
    beam(a, b, w, d = w) {
      const from = new THREE.Vector3(...a);
      const to = new THREE.Vector3(...b);
      const dir = new THREE.Vector3().subVectors(to, from);
      const len = dir.length();
      const g = new THREE.BoxGeometry(w, len, d);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
      return g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
    },

    /** 底面 w0×d0、頂面 w1×d1、高 h 的四角台（底面在 y = 0） */
    frustum(w0, d0, w1, d1, h) {
      const g = new THREE.BoxGeometry(1, 1, 1);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const top = p.getY(i) > 0;
        p.setXYZ(i, p.getX(i) * (top ? w1 : w0), top ? h : 0, p.getZ(i) * (top ? d1 : d0));
      }
      return g;
    },

    /** 沿 x 軸彎曲的樑：中央在 y = 0，兩端上揚 lift（鳥居笠木、太鼓橋欄杆） */
    bentBeam(w, h, d, lift, segments = 12, power = 2.4) {
      const g = new THREE.BoxGeometry(w, h, d, segments, 1, 1);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const t = Math.abs(p.getX(i)) / (w / 2);
        p.setY(i, p.getY(i) + lift * Math.pow(t, power));
      }
      return g;
    },

    /**
     * 日式翹角屋頂。四個斜面共用同一組「剖面列」，由下而上：
     *   簷底內緣 → 簷口下緣 → 簷口上緣 → … → 屋脊
     * 每列記錄半寬 / 半深 / 高度與翹角權重，角落以 |u|^3 上揚，斜面以 v^sag 內凹。
     */
    curvedRoof({ w, d, topW, topD, h, lift = 0.25, sag = 1.45, thickness = 0.07, segments = 8, rows = 4 }) {
      const profile = [
        [w * 0.3, d * 0.3, 0.02, 0.1],
        [w * 0.5, d * 0.5, -thickness, 1],
        [w * 0.51, d * 0.51, 0, 1],
      ];
      for (let r = 1; r <= rows; r++) {
        const v = r / rows;
        profile.push([
          lerp(w, topW, v) * 0.5,
          lerp(d, topD, v) * 0.5,
          h * Math.pow(v, sag),
          Math.pow(1 - v, 2.2),
        ]);
      }
      const pos = [];
      const idx = [];
      for (let side = 0; side < 4; side++) {
        const base = pos.length / 3;
        for (const [hw, hd, y, k] of profile) {
          for (let s = 0; s <= segments; s++) {
            const u = (s / segments) * 2 - 1;
            const corner = Math.pow(Math.abs(u), 3) * k;
            const out = 1 + corner * 0.05;
            const yy = y + corner * lift;
            if (side === 0) pos.push(u * hw * out, yy, hd * out);
            else if (side === 1) pos.push(hw * out, yy, -u * hd * out);
            else if (side === 2) pos.push(-u * hw * out, yy, -hd * out);
            else pos.push(-hw * out, yy, u * hd * out);
          }
        }
        const stride = segments + 1;
        for (let r = 0; r < profile.length - 1; r++) {
          for (let s = 0; s < segments; s++) {
            const a = base + r * stride + s;
            idx.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
          }
        }
      }
      // 屋脊平台封口
      const cap = pos.length / 3;
      pos.push(-topW / 2, h, topD / 2, topW / 2, h, topD / 2, topW / 2, h, -topD / 2, -topW / 2, h, -topD / 2);
      idx.push(cap, cap + 1, cap + 2, cap, cap + 2, cap + 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      return g;
    },

    /** curvedRoof 的角落在高度比例 v（0 = 簷口、1 = 屋脊）處的 [半寬, 高, 半深]，降脊沿著它鋪設 */
    roofCorner({ w, d, topW, topD, h, lift = 0.25, sag = 1.45 }, v) {
      const k = Math.pow(1 - v, 2.2);
      const out = 1 + k * 0.05;
      return [lerp(w, topW, v) * 0.5 * out, h * Math.pow(v, sag) + k * lift, lerp(d, topD, v) * 0.5 * out];
    },

    /** 帶有機起伏的圓團（樹冠、灌木）。法線沿用球面法線，明暗才會是乾淨的大色塊 */
    puff(radius, seed, detail = 2, bump = 0.12) {
      const g = new THREE.IcosahedronGeometry(1, detail);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        const n =
          Math.sin(x * 3.1 + seed) * Math.sin(y * 2.7 + seed * 1.7) +
          Math.sin(z * 3.7 - seed * 0.6) * Math.sin(x * 2.2 + seed * 2.3);
        const r = radius * (1 + bump * n);
        p.setXYZ(i, x * r, y * r, z * r);
      }
      return g;
    },

    /**
     * 楓葉：七裂掌狀的星形多邊形，躺在 XZ 平面、葉尖朝 +Z。
     * 葉心微凸、裂片下垂，平面著色後每片裂片明度略有不同，翻飛時會閃動。
     */
    mapleLeaf() {
      const outline = [
        [-180, 0.12], [-122, 0.48], [-101, 0.3], [-80, 0.78], [-60, 0.37], [-40, 0.95], [-20, 0.42],
        [0, 1.05], [20, 0.42], [40, 0.95], [60, 0.37], [80, 0.78], [101, 0.3], [122, 0.48], [180, 0.12],
      ];
      const pos = [];
      const point = ([deg, r]) => {
        const a = (deg * Math.PI) / 180;
        return [Math.sin(a) * r, 0.05 - 0.13 * r * r, Math.cos(a) * r];
      };
      for (let i = 0; i < outline.length - 1; i++) {
        pos.push(0, 0.06, 0, ...point(outline[i]), ...point(outline[i + 1]));
      }
      pos.push(-0.035, 0.03, -0.1, 0.035, 0.03, -0.1, 0.0, -0.06, -0.66); // 葉柄
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    },

    /** 不規則岩塊 */
    rock(seed, detail = 1, rough = 0.28) {
      const g = new THREE.IcosahedronGeometry(1, detail);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        const n = Math.sin(x * 2.3 + seed * 3.1) + Math.sin(y * 2.9 + seed * 1.3) + Math.sin(z * 2.6 - seed * 2.2);
        const r = 1 + (rough * n) / 3;
        p.setXYZ(i, x * r, y * r, z * r);
      }
      return g;
    },
  };

  /* ------------------------------------------------------------------ 幾何合併器 */

  /**
   * 以位置雜湊合併法線，得到「平滑法線」給描邊外擴使用。
   * 平面著色的方塊在稜線處法線不連續，若直接沿法線外擴，描邊會在角落裂開。
   */
  function averageNormals(position, normal) {
    const count = position.length / 3;
    const size = 1 << Math.ceil(Math.log2(count * 2 + 2));
    const mask = size - 1;
    const table = new Int32Array(size).fill(-1);
    const owner = new Int32Array(count);
    const sum = new Float32Array(count * 3);
    const q = (v) => Math.round(v * 800);
    for (let i = 0; i < count; i++) {
      const x = q(position[i * 3]);
      const y = q(position[i * 3 + 1]);
      const z = q(position[i * 3 + 2]);
      let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
      let hit = table[slot];
      while (hit !== -1 && !(q(position[hit * 3]) === x && q(position[hit * 3 + 1]) === y && q(position[hit * 3 + 2]) === z)) {
        slot = (slot + 1) & mask;
        hit = table[slot];
      }
      if (hit === -1) hit = table[slot] = i;
      owner[i] = hit;
      sum[hit * 3] += normal[i * 3];
      sum[hit * 3 + 1] += normal[i * 3 + 1];
      sum[hit * 3 + 2] += normal[i * 3 + 2];
    }
    const out = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const o = owner[i] * 3;
      const len = Math.hypot(sum[o], sum[o + 1], sum[o + 2]);
      for (let k = 0; k < 3; k++) out[i * 3 + k] = len > 1e-5 ? sum[o + k] / len : normal[i * 3 + k];
    }
    return out;
  }

  class GeometryBuilder {
    constructor(seed = 1) {
      this._position = [];
      this._normal = [];
      this._color = [];
      this._glow = [];
      this._sway = [];
      this._index = [];
      this._hasGlow = false;
      this._hasSway = false;
      this._random = createRandom(seed);
      this._stack = [new THREE.Matrix4()];
      this._v = new THREE.Vector3();
      this._n = new THREE.Vector3();
      this._c = new THREE.Color();
    }

    get matrix() {
      return this._stack[this._stack.length - 1];
    }

    get isEmpty() {
      return this._index.length === 0;
    }

    /** 進入子座標系組裝零件，可巢狀 */
    within({ at, rot, scale }, build) {
      this._stack.push(TI.composeMatrix(at, rot, scale).premultiply(this.matrix));
      build(this);
      this._stack.pop();
      return this;
    }

    /** 把子座標系的點轉到根座標系（擺放燈光、光暈用） */
    point(x, y, z) {
      return new THREE.Vector3(x, y, z).applyMatrix4(this.matrix);
    }

    /**
     * 加入一塊幾何體。
     * @param {THREE.BufferGeometry} source
     * @param {object}   o
     * @param {number[]} [o.at] [o.rot] 位移 / 尤拉角
     * @param {number|number[]} [o.scale]
     * @param {string|Function} [o.color] 色票，或 (x,y,z,nx,ny,nz,第幾個三角形) => 色票 | THREE.Color
     * @param {string}   [o.top]    指定後由 color(底) 漸層到 top(頂)
     * @param {boolean}  [o.flat]   平面著色（預設）或保留平滑法線
     * @param {string}   [o.glow]   夜間自發光顏色
     * @param {number|Function} [o.power] 自發光強度（HDR，>1 會被 bloom 捕捉），或 (法線, 位置) => 強度
     * @param {number}   [o.seed]   點燈順序 0..1，越大越晚亮
     * @param {number|Function} [o.sway] 風搖權重
     * @param {number}   [o.jitter] 每個面的明度隨機量
     */
    add(source, o = {}) {
      const { color = '#ffffff', top = null, flat = true, glow = null, power = 1, seed = 0, sway = 0, jitter = 0 } = o;
      let g = source;
      if (flat) {
        g = source.index ? source.toNonIndexed() : source;
        g.computeVertexNormals();
      }
      const local = TI.composeMatrix(o.at, o.rot, o.scale).premultiply(this.matrix);
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(local);
      const mirrored = local.determinant() < 0;
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const base = this._position.length / 3;

      let minY = Infinity;
      let maxY = -Infinity;
      if (top) {
        for (let i = 0; i < p.count; i++) {
          minY = Math.min(minY, p.getY(i));
          maxY = Math.max(maxY, p.getY(i));
        }
      }
      const colorFn = typeof color === 'function' ? color : null;
      const solid = colorFn ? null : TI.color(color);
      const topColor = top ? TI.color(top) : null;
      const glowColor = glow ? TI.color(glow) : null;
      if (glowColor) this._hasGlow = true;
      if (sway) this._hasSway = true;

      const c = this._c;
      let shade = 1;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        this._v.set(x, y, z).applyMatrix4(local);
        this._n.set(n.getX(i), n.getY(i), n.getZ(i)).applyMatrix3(normalMatrix).normalize();
        this._position.push(this._v.x, this._v.y, this._v.z);
        this._normal.push(this._n.x, this._n.y, this._n.z);

        if (flat && i % 3 === 0 && jitter) shade = 1 + (this._random() - 0.5) * jitter;
        if (colorFn) {
          if (!flat) {
            const r = colorFn(x, y, z, n.getX(i), n.getY(i), n.getZ(i));
            c.copy(typeof r === 'string' ? TI.color(r) : r);
          } else if (i % 3 === 0) {
            // 平面著色：以三角形重心取色，色塊邊緣才會俐落
            const r = colorFn(
              (x + p.getX(i + 1) + p.getX(i + 2)) / 3,
              (y + p.getY(i + 1) + p.getY(i + 2)) / 3,
              (z + p.getZ(i + 1) + p.getZ(i + 2)) / 3,
              n.getX(i), n.getY(i), n.getZ(i), i / 3
            );
            c.copy(typeof r === 'string' ? TI.color(r) : r);
          }
        } else if (topColor) {
          c.lerpColors(solid, topColor, (y - minY) / (maxY - minY || 1));
        } else {
          c.copy(solid);
        }
        this._color.push(c.r * shade, c.g * shade, c.b * shade);

        if (glowColor) {
          const k = typeof power === 'function' ? power(this._n, this._v) : power;
          this._glow.push(glowColor.r * k, glowColor.g * k, glowColor.b * k, clamp(seed));
        } else {
          this._glow.push(0, 0, 0, 0);
        }
        this._sway.push(typeof sway === 'function' ? sway(this._v.x, this._v.y, this._v.z) : sway);
      }

      const ix = !flat && g.index ? g.index : null;
      const total = ix ? ix.count : p.count;
      for (let i = 0; i < total; i += 3) {
        const a = base + (ix ? ix.getX(i) : i);
        const b = base + (ix ? ix.getX(i + 1) : i + 1);
        const d = base + (ix ? ix.getX(i + 2) : i + 2);
        if (mirrored) this._index.push(a, d, b);
        else this._index.push(a, b, d);
      }
      return this;
    }

    /** 產生最終幾何體，並釋放建構期的 JS 陣列 */
    build() {
      const g = new THREE.BufferGeometry();
      const count = this._position.length / 3;
      const position = new Float32Array(this._position);
      const normal = new Float32Array(this._normal);
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this._color), 3));
      g.setAttribute('aSmooth', new THREE.BufferAttribute(averageNormals(position, normal), 3));
      if (this._hasGlow) g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(this._glow), 4));
      if (this._hasSway) g.setAttribute('aSway', new THREE.BufferAttribute(new Float32Array(this._sway), 1));
      g.setIndex(new THREE.BufferAttribute(count > 65535 ? new Uint32Array(this._index) : new Uint16Array(this._index), 1));
      g.userData = { glow: this._hasGlow, sway: this._hasSway };
      this._position = this._normal = this._color = this._glow = this._sway = this._index = [];
      return g;
    }
  }

  /* ------------------------------------------------------------------ 材質 */

  const SWAY_GLSL = /* glsl */ `
    // 風搖：以世界座標決定相位，相鄰的樹會像麥浪一樣先後擺動
    vec3 tiSway(vec3 p, vec3 world, float weight) {
      float slow = sin(uTime * 1.6 + world.x * 0.55 + world.z * 0.42);
      float fast = sin(uTime * 3.4 + world.x * 1.7 - world.z * 1.1 + world.y * 0.8);
      p.xz += uWind.xz * weight * (0.55 + 0.38 * slow + 0.16 * fast);
      p.y += weight * 0.025 * fast;
      return p;
    }`;

  const TOON_VERTEX_PARS = /* glsl */ `
    uniform float uTime;
    uniform float uLamp, uLampGain;
    uniform vec3 uWind;
    #ifdef TI_PAINT
      varying vec3 vLocal;
    #endif
    #ifdef TI_GLOW
      attribute vec4 aGlow;
      varying vec3 vGlow;
    #endif
    #ifdef TI_SWAY
      attribute float aSway;
      ${SWAY_GLSL}
    #endif
    #ifdef TI_HAZE
      varying float vWorldY;
    #endif`;

  const TOON_VERTEX_MAIN = /* glsl */ `
    #ifdef TI_PAINT
      vLocal = position;
    #endif
    #ifdef TI_SWAY
      transformed = tiSway(transformed, (modelMatrix * vec4(position, 1.0)).xyz, aSway);
    #endif
    #ifdef TI_GLOW
      // aGlow.a 是點燈順序：uLamp 由 0 → 1 時，燈一盞一盞亮起，而不是整島同時開關
      float tiOn = smoothstep(aGlow.a * 0.72, aGlow.a * 0.72 + 0.28, uLamp);
      vGlow = aGlow.rgb * tiOn * uLampGain * (0.95 + 0.05 * sin(uTime * 7.0 + aGlow.a * 97.0));
    #endif
    #ifdef TI_HAZE
      vec4 tiWorld = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        tiWorld = instanceMatrix * tiWorld;
      #endif
      vWorldY = (modelMatrix * tiWorld).y;
    #endif`;

  const TOON_FRAGMENT_PARS = /* glsl */ `
    uniform vec3 uRim;
    uniform vec3 uHaze;
    #ifdef TI_PAINT
      varying vec3 vLocal;
    #endif
    #ifdef TI_GLOW
      varying vec3 vGlow;
    #endif
    #ifdef TI_HAZE
      varying float vWorldY;
    #endif`;

  const TOON_FRAGMENT_MAIN = /* glsl */ `
    #ifdef TI_RIM
      // 邊緣光：掠射角 + 朝上的面才亮，模擬天光勾邊
      float tiRim = 1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
      tiRim = smoothstep(0.56, 0.7, tiRim) * smoothstep(-0.35, 0.5, normal.y);
      totalEmissiveRadiance += uRim * diffuseColor.rgb * tiRim;
    #endif
    #ifdef TI_LEAF
      // 葉片很薄，會透光：背光面也保留一點本色，黃昏時整片發亮
      totalEmissiveRadiance += diffuseColor.rgb * (uRim * 0.8 + 0.02);
    #endif
    #ifdef TI_GLOW
      totalEmissiveRadiance += vGlow;
    #endif`;

  const TOON_FRAGMENT_HAZE = /* glsl */ `
    #ifdef TI_HAZE
      // 高度霧：島底逐漸沒入雲海
      gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, (1.0 - smoothstep(-12.0, -1.5, vWorldY)) * 0.62);
    #endif`;

  const OUTLINE_VERTEX = /* glsl */ `
    attribute vec3 aSmooth;
    uniform float uTime;
    uniform vec3 uWind;
    uniform vec3 uInk;
    uniform vec2 uViewport;
    uniform float uOutline;
    varying vec3 vInk;
    #ifdef TI_SWAY
      attribute float aSway;
      ${SWAY_GLSL}
    #endif
    void main() {
      vec3 p = position;
      #ifdef TI_SWAY
        p = tiSway(p, (modelMatrix * vec4(position, 1.0)).xyz, aSway);
      #endif
      mat4 mv = modelViewMatrix;
      #ifdef USE_INSTANCING
        mv = mv * instanceMatrix;
      #endif
      vec4 clip = projectionMatrix * mv * vec4(p, 1.0);
      // 反向外殼法：沿平滑法線在「螢幕空間」外擴固定像素，遠近都是一致的墨線
      vec2 dir = (mat3(mv) * aSmooth).xy;
      dir /= max(length(dir), 1e-4);
      clip.xy += dir * (uOutline * 2.0 / uViewport) * clip.w;
      clip.z += 0.0004 * clip.w;
      gl_Position = clip;
      vInk = uInk * (0.4 + 1.5 * color); // 墨線帶一點物體本色，比純黑柔和
    }`;

  const OUTLINE_FRAGMENT = /* glsl */ `
    varying vec3 vInk;
    void main() { gl_FragColor = vec4(vInk, 1.0); }`;

  class ToonKit {
    constructor() {
      /** 所有材質共用同一組 uniform 物件，每幀只要改一次 .value */
      this.uniforms = {
        uTime: { value: 0 },
        uLamp: { value: 0 },
        uLampGain: { value: 1 },
        uWind: { value: new THREE.Vector3() },
        uRim: { value: new THREE.Color() },
        uInk: { value: new THREE.Color() },
        uHaze: { value: new THREE.Color() },
        uOutline: { value: 1.2 },
        uViewport: { value: new THREE.Vector2(1, 1) },
      };
      this.gradientMap = this._createGradientMap();
      this._cache = new Map();
    }

    /**
     * 三階漸層貼圖：暗部 0 / 中間調 0.58 / 亮部 1。
     * 階與階之間保留極窄的平滑帶，避免硬切在邊界產生鋸齒。
     */
    _createGradientMap() {
      const size = 256;
      const data = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        const u = i / (size - 1); // = N·L * 0.5 + 0.5
        const v = 0.58 * TI.math.smoothstep(0.5, 0.53, u) + 0.42 * TI.math.smoothstep(0.7, 0.73, u);
        data[i] = Math.round(v * 255);
      }
      const tex = new THREE.DataTexture(data, size, 1, THREE.RedFormat);
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }

    /**
     * 取得（或建立）卡通材質變體；相同選項共用同一個材質與 shader program。
     * @param {{id: string, glsl: string}} [o.paint] 逐像素上色：glsl 需定義 vec3 tiPaint(vec3 localPosition)
     * @param {boolean} [o.instanced] InstancedMesh 使用獨立的材質。同一個材質若在一般網格與 InstancedMesh
     *   之間輪流使用，Three.js 每次切換都要重新比對參數、查找 program，等於每幀白做工
     */
    material({ glow = false, sway = false, rim = false, haze = false, leaf = false, doubleSide = false, vertexColors = true, paint = null, instanced = false } = {}) {
      const key = ['toon', glow, sway, rim, haze, leaf, doubleSide, vertexColors, instanced, paint ? paint.id : ''].join();
      let m = this._cache.get(key);
      if (m) return m;
      m = new THREE.MeshToonMaterial({
        color: 0xffffff,
        gradientMap: this.gradientMap,
        vertexColors,
        side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      });
      if (glow) m.defines.TI_GLOW = '';
      if (sway) m.defines.TI_SWAY = '';
      if (rim) m.defines.TI_RIM = '';
      if (haze) m.defines.TI_HAZE = '';
      if (leaf) m.defines.TI_LEAF = '';
      if (paint) m.defines.TI_PAINT = '';
      const shared = this.uniforms;
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, shared);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\n' + TOON_VERTEX_PARS)
          .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + TOON_VERTEX_MAIN);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n' + TOON_FRAGMENT_PARS + (paint ? paint.glsl : ''))
          .replace('#include <color_fragment>', '#include <color_fragment>' + (paint ? '\ndiffuseColor.rgb = tiPaint(vLocal);' : ''))
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + TOON_FRAGMENT_MAIN)
          .replace('#include <fog_fragment>', TOON_FRAGMENT_HAZE + '\n#include <fog_fragment>');
      };
      m.customProgramCacheKey = () => key;
      this._cache.set(key, m);
      return m;
    }

    outlineMaterial(sway, instanced) {
      const key = ['outline', sway, instanced].join();
      let m = this._cache.get(key);
      if (m) return m;
      m = new THREE.ShaderMaterial({
        name: 'Outline',
        uniforms: this.uniforms,
        vertexShader: OUTLINE_VERTEX,
        fragmentShader: OUTLINE_FRAGMENT,
        vertexColors: true,
        side: THREE.BackSide,
      });
      if (sway) m.defines.TI_SWAY = '';
      this._cache.set(key, m);
      return m;
    }

    /**
     * GeometryBuilder → 可直接加入場景的網格（描邊是它的子節點）。
     * @param {number} [o.instances] 指定時建立 InstancedMesh，描邊共用同一份 instanceMatrix
     */
    mesh(builder, o = {}) {
      const { name = '', rim = false, haze = false, leaf = false, doubleSide = false, paint = null, cast = true, receive = true, outline = true, instances = 0 } = o;
      const geometry = builder.build();
      const { glow, sway } = geometry.userData;
      const instanced = instances > 0;
      const material = this.material({ glow, sway, rim, haze, leaf, doubleSide, paint, instanced });
      const mesh = instanced
        ? new THREE.InstancedMesh(geometry, material, instances)
        : new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      if (outline) {
        const shellMaterial = this.outlineMaterial(sway, instanced);
        let shell;
        if (instanced) {
          shell = new THREE.InstancedMesh(geometry, shellMaterial, instances);
          shell.instanceMatrix = mesh.instanceMatrix;
          shell.frustumCulled = mesh.frustumCulled = false;
        } else {
          shell = new THREE.Mesh(geometry, shellMaterial);
        }
        shell.name = name + ':outline';
        mesh.add(shell);
      }
      return mesh;
    }

    /**
     * 退路：卡通材質改寫了 Three.js 內建的 shader，萬一某個驅動程式無法編譯，就換回原版 MeshToonMaterial。
     * 會失去自發光、風搖與草地細節，但顏色、三階光影與描邊都還在，整座島不會消失。
     */
    simplify() {
      for (const m of this._cache.values()) {
        delete m.defines.TI_SWAY; // 描邊也一起停止風搖，才不會和本體分離
        if (m.isMeshToonMaterial) {
          m.onBeforeCompile = () => {};
          m.customProgramCacheKey = () => 'plain';
        }
        m.needsUpdate = true;
      }
    }

    /** 每幀由 App 呼叫：把時間、風、日夜狀態寫進共用 uniform */
    update({ time, wind, cycle }) {
      const u = this.uniforms;
      const { palette } = cycle;
      u.uTime.value = time;
      u.uLamp.value = cycle.lamp;
      u.uLampGain.value = cycle.lampGain;
      u.uWind.value.copy(wind.sway);
      u.uRim.value.copy(palette.rim);
      u.uInk.value.copy(palette.ink);
      u.uHaze.value.copy(palette.abyss);
    }
  }

  TI.GeometryBuilder = GeometryBuilder;
  TI.ToonKit = ToonKit;
})(window.TI);
