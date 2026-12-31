'use strict';
/* ==========================================================================
 * materials.js — 卡通渲染：階調材質、墨線描邊、光暈
 * ======================================================================== */

/** 燈光群組。每組有獨立的開關時間差（見 DayNightCycle），點燈時才有層次 */
const LAMP = { TOWER: 0, TORII: 1, PAGODA: 2, VILLAGE: 3, GARDEN: 4, SKY: 5 };
const LAMP_COUNT = 6;

/**
 * 所有材質共用的 uniform「物件參照」。
 * 每幀只需改這裡的 value，所有材質同步更新，不需逐一走訪材質。
 */
class SharedUniforms {
  constructor() {
    this.uTime = { value: 0 };
    this.uResolution = { value: new THREE.Vector2(1, 1) };
    this.uInk = { value: new THREE.Color() };
    this.uInkWidth = { value: 1.5 };
    this.uRim = { value: new THREE.Color() };
    this.uLeafGlow = { value: 0.15 };
    // 各燈組亮度 0..1。lamps[i] 是給單一材質用的參照，uLamps 是給光暈一次讀取的陣列
    this.lamps = Array.from({ length: LAMP_COUNT }, () => ({ value: 0 }));
    this.uLamps = { value: new Array(LAMP_COUNT).fill(0) };
  }
}

/** 樹冠隨風搖擺。本體與描邊必須使用同一段位移，否則墨線會脫離 */
const SWAY_GLSL = /* glsl */ `
  vec3 swayOffset(vec3 p, float t) {
    float amount = smoothstep(0.9, 4.2, p.y) * 0.11;
    float a = sin(t * 1.5 + p.x * 0.55 + p.z * 0.35);
    float b = sin(t * 2.3 + p.z * 0.8 - p.x * 0.2);
    return vec3(a, 0.25 * b, b * 0.7) * amount;
  }
`;

class ToonMaterials {
  constructor(shared) {
    this.shared = shared;
    this.gradientMap = ToonMaterials.createGradientMap();
  }

  /**
   * 三階明暗表。查表座標 = dot(N,L) * 0.5 + 0.5。
   * 背光面設為 0：暗部完全由 HemisphereLight 的「有色陰影」決定，
   * 也讓陰影貼圖的自我遮蔽雜訊（acne）落在本來就沒有直射光的區域。
   */
  static createGradientMap() {
    const steps = 32;
    const data = new Uint8Array(steps * 4);
    for (let i = 0; i < steps; i++) {
      const dotNL = ((i + 0.5) / steps) * 2 - 1;
      const v = dotNL < 0.06 ? 0 : dotNL < 0.42 ? 150 : 255;
      data.set([v, v, v, 255], i * 4);
    }
    const tex = new THREE.DataTexture(data, steps, 1, THREE.RGBAFormat);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * MeshToonMaterial + 三個擴充：
   *   夜間自發光（glow 屬性 × uLamp，由低處往高處逐漸點亮）
   *   樹冠搖擺 / 邊緣光 / 葉片透光
   * 以 defines 區分變體，three.js 才能正確快取不同的 shader program。
   */
  toon({ lamp = null, lampHeight = 1, sway = false, rim = false, leaf = false, side = THREE.FrontSide } = {}) {
    const mat = new THREE.MeshToonMaterial({
      vertexColors: !leaf,
      gradientMap: this.gradientMap,
      side,
    });
    mat.defines = { ...(mat.defines || {}) };
    if (lamp !== null) mat.defines.TI_GLOW = '';
    if (sway) mat.defines.TI_SWAY = '';
    if (rim) mat.defines.TI_RIM = '';
    if (leaf) mat.defines.TI_LEAF = '';

    const { uTime, uRim, uLeafGlow, lamps } = this.shared;
    const extra = {
      uTime, uRim, uLeafGlow,
      uLamp: lamp !== null ? lamps[lamp] : { value: 0 },
      uLampHeight: { value: lampHeight },
    };

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, extra);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          uniform float uTime;
          #ifdef TI_GLOW
            attribute vec3 glow;
            varying vec3 vGlow;
            varying float vGlowY;
          #endif
          #ifdef TI_SWAY
            ${SWAY_GLSL}
          #endif
        `)
        .replace('#include <begin_vertex>', /* glsl */ `
          #include <begin_vertex>
          #ifdef TI_SWAY
            transformed += swayOffset(position, uTime);
          #endif
          #ifdef TI_GLOW
            vGlow = glow;
            vGlowY = position.y;
          #endif
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          uniform float uLamp;
          uniform float uLampHeight;
          uniform float uLeafGlow;
          uniform vec3 uRim;
          #ifdef TI_GLOW
            varying vec3 vGlow;
            varying float vGlowY;
          #endif
        `)
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          #include <emissivemap_fragment>
          #ifdef TI_GLOW
            // 點燈掃描線：uLamp 0→1 時，亮區由底部升到 uLampHeight
            float tiLevel = clamp(vGlowY / uLampHeight, 0.0, 1.0);
            float tiLit = smoothstep(0.0, 0.2, uLamp * 1.2 - tiLevel);
            totalEmissiveRadiance += vGlow * tiLit;
          #endif
          #ifdef TI_LEAF
            totalEmissiveRadiance += diffuseColor.rgb * uLeafGlow;
          #endif
          #ifdef TI_RIM
            // 卡通邊緣光；朝上的平面不加，避免低角度時整片地面泛白
            vec3 tiUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
            float tiRim = 1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
            tiRim = smoothstep(0.62, 0.7, tiRim) * (1.0 - smoothstep(0.75, 0.95, dot(normal, tiUp)));
            totalEmissiveRadiance += uRim * diffuseColor.rgb * tiRim;
          #endif
        `);
    };
    return mat;
  }

  /**
   * 墨線描邊（inverted hull）：把外殼沿法線在「螢幕空間」外擴固定像素，只畫背面。
   * 線寬與距離無關，縮到 320×200 時依然乾淨。
   */
  ink({ sway = false } = {}) {
    const { uTime, uResolution, uInk, uInkWidth } = this.shared;
    return new THREE.ShaderMaterial({
      uniforms: { uTime, uResolution, uInk, uInkWidth },
      defines: sway ? { TI_SWAY: '' } : {},
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uInkWidth;
        uniform vec2 uResolution;
        #ifdef TI_SWAY
          ${SWAY_GLSL}
        #endif
        void main() {
          vec3 p = position;
          #ifdef TI_SWAY
            p += swayOffset(position, uTime);
          #endif
          vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          vec2 dir = (projectionMatrix * vec4(normalMatrix * normal, 0.0)).xy;
          dir /= max(length(dir), 0.0001);
          clip.xy += dir * uInkWidth * 2.0 / uResolution * clip.w;
          clip.z += 0.0003 * clip.w;
          gl_Position = clip;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uInk;
        void main() {
          gl_FragColor = linearToOutputTexel(vec4(uInk, 1.0));
        }
      `,
    });
  }
}

/* --------------------------------------------------------------------------
 * GlowField — 全場景的光暈、螢火蟲、天燈
 * 以一個 InstancedBufferGeometry（面向鏡頭的四邊形）一次畫完，只占 1 個 draw call，
 * 取代昂貴的後製 Bloom，在 iframe 小卡片裡也能維持流暢。
 * ------------------------------------------------------------------------ */
class GlowField {
  constructor(shared) {
    this.shared = shared;
    this.items = [];
  }

  /**
   * @param delay  0..1，同一燈組內的點亮順序
   * @param motion 0 固定；1 螢火蟲漂浮；2 天燈上升
   */
  add(x, y, z, size, hex, lamp, { delay = 0, motion = 0, strength = 1 } = {}) {
    this.items.push({ x, y, z, size, hex, lamp, delay, motion, strength });
  }

  build() {
    const n = this.items.length;
    const offset = new Float32Array(n * 3);
    const tint = new Float32Array(n * 3);
    const info = new Float32Array(n * 4); // size, lamp, delay, motion
    const seed = new Float32Array(n);
    const rng = makeRng(91);
    const c = new THREE.Color();
    this.items.forEach((g, i) => {
      offset.set([g.x, g.y, g.z], i * 3);
      linearColor(g.hex, c).multiplyScalar(g.strength);
      tint.set([c.r, c.g, c.b], i * 3);
      info.set([g.size, g.lamp, g.delay, g.motion], i * 4);
      seed[i] = rng();
    });

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offset, 3));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
    geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
    geo.instanceCount = n;

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.shared.uTime, uLamps: this.shared.uLamps },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec3 aTint;
        attribute vec4 aInfo;
        attribute float aSeed;
        uniform float uTime;
        uniform float uLamps[${LAMP_COUNT}];
        varying vec2 vUv2;
        varying vec3 vTint;
        varying float vMotion;
        void main() {
          float level = uLamps[int(aInfo.y + 0.5)];
          float on = smoothstep(0.0, 0.2, level * 1.2 - aInfo.z);
          vec3 p = aOffset;
          float pulse = 0.94 + 0.06 * sin(uTime * 5.0 + aSeed * 40.0);
          vMotion = aInfo.w;
          if (aInfo.w > 1.5) {
            // 天燈：循環上升，首尾淡入淡出
            float k = fract(aSeed + uTime * 0.035);
            p.y += k * 26.0;
            p.x += sin(uTime * 0.5 + aSeed * 30.0) * 0.9 - k * 5.0;
            p.z += cos(uTime * 0.4 + aSeed * 50.0) * 0.9;
            on *= smoothstep(0.0, 0.12, k) * (1.0 - smoothstep(0.75, 1.0, k));
          } else if (aInfo.w > 0.5) {
            // 螢火蟲：李薩如曲線漂浮 + 忽明忽暗
            float a = aSeed * 60.0;
            p += vec3(sin(uTime * 0.7 + a), 0.5 * sin(uTime * 1.1 + a * 1.7), cos(uTime * 0.6 + a * 1.3)) * 0.9;
            pulse = smoothstep(-0.2, 0.9, sin(uTime * 2.2 + a * 3.0));
          }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          mv.xy += position.xy * aInfo.x;
          // 稍微拉近鏡頭，避免光暈被自己的燈具切掉一半
          mv.z += min(aInfo.x * 0.35, 1.2);
          vUv2 = position.xy;
          vTint = aTint * on * pulse;
          gl_Position = projectionMatrix * mv;
          if (on < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // 熄燈時移出畫面，省下填充率
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv2;
        varying vec3 vTint;
        varying float vMotion;
        void main() {
          float d = length(vUv2);
          float halo = pow(max(1.0 - d, 0.0), 2.6);
          float core = 1.0 - smoothstep(0.06, 0.12, d);
          vec3 col = vTint * (halo * 0.55 + core * 0.5);
          if (vMotion > 1.5) {
            // 天燈本體：上寬下窄的紙燈籠剪影
            vec2 q = vUv2 / vec2(0.2 + vUv2.y * 0.12, 0.27);
            float paper = 1.0 - smoothstep(0.85, 1.0, max(abs(q.x), abs(q.y)));
            col = vTint * (halo * 0.4 + paper * (1.25 - vUv2.y * 1.6));
          }
          // 刻意不做 sRGB 編碼：直接在顯示空間相加，光暈尾端才會柔和收掉
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; // 位置在 shader 內計算，不能用原始包圍球剔除
    mesh.renderOrder = 10;
    return mesh;
  }
}
