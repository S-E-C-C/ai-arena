'use strict';
/* ------------------------------------------------------------------
 * materials.js — 共用 uniforms、卡通材質 (MeshToonMaterial 擴充)、描邊、光暈
 *
 * 設計重點：全場景共用同一份 uniforms 物件。日夜與季節系統每幀只改這裡的數值，
 * 所有材質（草地、屋頂、樹葉、雲、河水）就會同步漸變，不需要逐一更新材質。
 * ---------------------------------------------------------------- */

const LIGHT_COUNT = 6;

/** GLSL：雜訊與大氣（距離霧 + 貼地霧），各 shader 共用 */
const GLSL_COMMON = /* glsl */`
uniform float uTime, uMist, uIslandY, uFogNear, uFogFar;
uniform vec3 uFogColor, uMistColor;
float ldnHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float ldnNoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ldnHash(i), ldnHash(i + vec2(1,0)), f.x),
             mix(ldnHash(i + vec2(0,1)), ldnHash(i + vec2(1,1)), f.x), f.y);
}
// 距離霧讓遠景融入天空；貼地霧依「相對島面高度」與流動雜訊計算，春季清晨最濃
vec3 ldnAtmosphere(vec3 c, vec3 wp){
  float d = distance(wp, cameraPosition);
  float h = wp.y - uIslandY;
  float n = ldnNoise(wp.xz * 0.13 + vec2(uTime * 0.22, uTime * 0.07)) * 0.65
          + ldnNoise(wp.xz * 0.33 - vec2(uTime * 0.17, 0.0)) * 0.35;
  float low = smoothstep(1.2 + n * 5.0, -0.8, h) * smoothstep(-9.0, -1.0, h);
  c = mix(c, uMistColor, clamp(uMist * low * (0.12 + n * 0.72), 0.0, 0.75));
  return mix(c, uFogColor, smoothstep(uFogNear, uFogFar, d) * 0.9);
}
`;

class MaterialLibrary {
  constructor() {
    const C = (h) => ({ value: new THREE.Color(h) });
    const F = (v) => ({ value: v });
    this.uniforms = {
      uTime: F(0), uIslandY: F(0),
      uLights: F(new Float32Array(LIGHT_COUNT)),
      uFogColor: C(0xffffff), uFogNear: F(60), uFogFar: F(190),
      uMist: F(0), uMistColor: C(0xffffff),
      uSnow: F(0), uGrassA: C(0x8fd16a), uGrassB: C(0x6dbb5e),
      uDots: F(0), uDotA: C(0xffffff), uDotB: C(0xffd84a),
      uLeafA: C(0x3f9c45), uLeafB: C(0x5fb548), uLeafC: C(0x8bc94a),
      uRim: C(0xffffff), uInk: C(0x2a2346), uOutline: F(0.002),
      uCloudLit: C(0xffffff), uCloudShade: C(0xb9c8ee),
      uWaterA: C(0x4fb4dd), uWaterB: C(0x2d84c4), uSunDir: F(new THREE.Vector3(0, 1, 0)),
      uPixels: F(400), // 投影到螢幕的像素比例，供 Points 使用
    };
    this.gradientMap = this.createRamp();
    this.toon = this.createToon();
    this.foliage = this.createToon({ defines: { LDN_FOLIAGE: '' } });
    this.outline = this.createOutline();
    // 實例化物件使用獨立材質：同一材質若在一般/實例化網格間交替，Three.js 每幀都得切換程式
    this.toonInstanced = this.createToon();
    this.outlineInstanced = this.createOutline();
  }

  /** 4 階色階：讓光影呈現賽璐珞分色，而非平滑漸層 */
  createRamp() {
    const n = 32, data = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const dotNL = ((i + 0.5) / n) * 2 - 1;
      data[i] = dotNL < 0.02 ? 0 : dotNL < 0.28 ? 118 : dotNL < 0.62 ? 196 : 255;
    }
    const tex = new THREE.DataTexture(data, n, 1, THREE.RedFormat);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * 以 MeshToonMaterial 為基底，透過 onBeforeCompile 注入：
   *   草地/岩壁程序化上色、積雪、燈光群組自發光、輪廓光、大氣霧
   */
  createToon({ defines = {}, glowTint = null, side = THREE.FrontSide, vertexColors = true } = {}) {
    const mat = new THREE.MeshToonMaterial({ vertexColors, gradientMap: this.gradientMap, side });
    mat.defines = Object.assign(mat.defines || {}, defines);
    const extra = { uGlowTint: glowTint || { value: new THREE.Color(1, 1, 1) } };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, extra);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime; uniform float uLights[${LIGHT_COUNT}]; uniform vec3 uGlowTint;
          attribute vec3 aGlow; attribute vec3 aFx;
          varying vec3 vLdnGlow, vLdnWorld, vLdnLocal, vLdnNormal; varying float vLdnSurface;
          #ifdef LDN_FOLIAGE
            attribute float aRnd; varying float vLdnRnd;
          #endif`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef LDN_FOLIAGE
            vLdnRnd = aRnd;
            transformed += vec3(sin(uTime * 1.7 + aRnd * 40.0), 0.0, cos(uTime * 1.3 + aRnd * 30.0)) * 0.045;
          #endif`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          {
            vec4 lp = vec4(transformed, 1.0); vec3 ln = objectNormal;
            #ifdef USE_INSTANCING
              lp = instanceMatrix * lp; ln = mat3(instanceMatrix) * ln;
            #endif
            vLdnLocal = lp.xyz;
            vLdnWorld = (modelMatrix * lp).xyz;
            vLdnNormal = normalize(mat3(modelMatrix) * ln);
            vLdnSurface = aFx.z;
            // 每個窗戶有自己的門檻，同一群組便會「陸續」亮起
            float level = uLights[int(aFx.x + 0.5)];
            vLdnGlow = aGlow * uGlowTint * smoothstep(aFx.y * 0.8, aFx.y * 0.8 + 0.2, level);
          }`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          ${GLSL_COMMON}
          uniform float uSnow, uDots;
          uniform vec3 uGrassA, uGrassB, uDotA, uDotB, uLeafA, uLeafB, uLeafC, uRim;
          varying vec3 vLdnGlow, vLdnWorld, vLdnLocal, vLdnNormal; varying float vLdnSurface;
          #ifdef LDN_FOLIAGE
            varying float vLdnRnd;
          #endif
          vec3 ldnGrass(vec2 p){
            float n = ldnNoise(p * 0.28) * 0.65 + ldnNoise(p * 0.9 + 7.0) * 0.35;
            vec3 g = mix(uGrassA, uGrassB, smoothstep(0.47, 0.50, n));
            g = mix(g, uGrassA * 1.12, smoothstep(0.74, 0.78, ldnNoise(p * vec2(4.6, 2.2))) * 0.55);
            // 春天的小花 / 秋天的落葉：以格點雜湊產生圓點
            vec2 q = p * 1.6, c = floor(q); float h = ldnHash(c);
            vec2 o = vec2(ldnHash(c + 3.1), ldnHash(c + 7.7)) * 0.6 + 0.2;
            float dotMask = smoothstep(0.17, 0.12, length(fract(q) - o)) * step(1.0 - uDots, h);
            return mix(g, ldnHash(c + 1.3) > 0.45 ? uDotA : uDotB, dotMask);
          }
          vec3 ldnCliff(vec3 p){
            // 以「單位圓上的位置」取樣雜訊（而非角度本身），繞島一圈才不會有接縫
            float a = atan(p.z, p.x), d = -p.y;
            vec2 r = p.xz / (length(p.xz) + 0.001) * 9.0;
            float drip = 1.05 + 0.75 * abs(sin(a * 23.0)) * ldnNoise(r) + 0.25 * ldnNoise(r * 3.3);
            if (d < drip) return uGrassB * (d < drip - 0.28 ? 0.92 : 0.66);
            float q = d + (ldnNoise(r * 0.8 + vec2(d * 0.5, d * -0.3)) - 0.5) * 2.2;
            vec3 c = vec3(0.44, 0.17, 0.085);
            c = mix(c, vec3(0.62, 0.29, 0.13), smoothstep(2.5, 2.6, q));
            c = mix(c, vec3(0.30, 0.13, 0.12), smoothstep(3.7, 3.8, q));
            c = mix(c, vec3(0.34, 0.22, 0.33), smoothstep(4.5, 4.6, q));
            c = mix(c, vec3(0.24, 0.17, 0.33), smoothstep(7.0, 7.1, q));
            c = mix(c, vec3(0.32, 0.23, 0.40), smoothstep(8.6, 8.7, q) * smoothstep(9.3, 9.2, q));
            c = mix(c, vec3(0.15, 0.12, 0.28), smoothstep(11.0, 11.1, q));
            return c * (0.93 + 0.14 * step(0.62, ldnNoise(r * 2.4 + vec2(0.0, d * 2.4))));
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          #ifdef LDN_FOLIAGE
            diffuseColor.rgb = vLdnRnd < 0.42 ? uLeafA : (vLdnRnd < 0.76 ? uLeafB : uLeafC);
            diffuseColor.rgb *= 0.92 + 0.2 * step(0.6, ldnNoise(vLdnLocal.xz * 3.2 + vLdnLocal.y * 2.0));
          #else
            if (vLdnSurface > 0.5 && vLdnSurface < 1.5) diffuseColor.rgb = ldnGrass(vLdnLocal.xz);
            else if (vLdnSurface > 1.5 && vLdnSurface < 2.5) diffuseColor.rgb = ldnCliff(vLdnLocal);
          #endif
          {
            // 積雪：朝上的面先白，邊界由雜訊打散，uSnow 0→1 時像逐漸堆積
            float keep = vLdnSurface > 2.5 ? (vLdnSurface > 3.5 ? 0.62 : 0.0) : 1.0;
            float s = uSnow * 1.5 * keep - (1.0 - vLdnNormal.y) * 1.6 - ldnNoise(vLdnLocal.xz * 0.8) * 0.45 - 0.05;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.92, 1.0), smoothstep(0.0, 0.07, s));
          }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += vLdnGlow;`)
        .replace('#include <opaque_fragment>', `
          float ldnFres = 1.0 - abs(dot(normalize(vLdnNormal), normalize(cameraPosition - vLdnWorld)));
          outgoingLight += uRim * diffuseColor.rgb * smoothstep(0.66, 0.74, ldnFres) * smoothstep(-0.2, 0.5, vLdnNormal.y);
          outgoingLight = ldnAtmosphere(outgoingLight, vLdnWorld);
          #include <opaque_fragment>`);
    };
    return mat;
  }

  /** 反向外殼描邊：沿平滑法線外推，寬度依視距縮放，維持固定的螢幕像素寬 */
  createOutline() {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      vertexShader: /* glsl */`
        attribute vec3 aOut; uniform float uOutline; varying vec3 vW;
        void main(){
          mat4 m = modelMatrix;
          #ifdef USE_INSTANCING
            m = modelMatrix * instanceMatrix;
          #endif
          vec4 w = m * vec4(position, 1.0);
          float d = distance(w.xyz, cameraPosition);
          float k = length(aOut);
          if (k > 0.001) w.xyz += normalize(mat3(m) * aOut) * k * uOutline * d;
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */`
        ${GLSL_COMMON}
        uniform vec3 uInk; varying vec3 vW;
        void main(){
          gl_FragColor = vec4(ldnAtmosphere(uInk, vW), 1.0);
          #include <colorspace_fragment>
        }`,
    });
  }

  /** 建立「實體 + 描邊」的網格組合 */
  mesh(geometry, { material = this.toon, outline = true, cast = true, receive = true } = {}) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    if (outline) mesh.add(new THREE.Mesh(geometry, this.outline));
    return mesh;
  }

  /** 實例化版本；描邊與本體共用同一份 instanceMatrix */
  instanced(geometry, count, { material = this.toonInstanced, outline = true, cast = true } = {}) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    if (outline) {
      const o = new THREE.InstancedMesh(geometry, this.outlineInstanced, count);
      o.instanceMatrix = mesh.instanceMatrix;
      o.frustumCulled = false;
      mesh.add(o);
      mesh.userData.outline = o;
    }
    return mesh;
  }
}

/* ------------------------------------------------------------------
 * HaloField — 所有燈具的光暈集中在一個 Points，單次 draw call。
 * 以加法混合模擬 bloom，省去後製 pass。
 * ---------------------------------------------------------------- */
class HaloField {
  constructor() { this.items = []; }

  add(x, y, z, color, size, group, strength = 1) {
    this.items.push({ x, y, z, c: new THREE.Color(color), size, group, strength });
    return this;
  }

  build(lib, glowTint) {
    const n = this.items.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), info = new Float32Array(n * 2);
    this.items.forEach((h, i) => {
      pos.set([h.x, h.y, h.z], i * 3);
      col.set([h.c.r * h.strength, h.c.g * h.strength, h.c.b * h.strength], i * 3);
      info.set([h.size, h.group], i * 2);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aInfo', new THREE.BufferAttribute(info, 2));
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ uGlowTint: glowTint || { value: new THREE.Color(1, 1, 1) } }, lib.uniforms),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec3 aColor; attribute vec2 aInfo;
        uniform float uLights[${LIGHT_COUNT}]; uniform float uPixels, uTime; uniform vec3 uGlowTint;
        varying vec3 vC;
        void main(){
          float level = uLights[int(aInfo.y + 0.5)];
          vC = aColor * uGlowTint * level * (0.92 + 0.08 * sin(uTime * 3.0 + position.x * 5.0));
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          mv.xyz *= 1.0 - aInfo.x * 0.4 / max(1.0, -mv.z); // 往鏡頭推近，避免光暈被燈座切掉
          gl_Position = projectionMatrix * mv;
          gl_PointSize = level < 0.01 ? 0.0 : aInfo.x * uPixels / -mv.z;
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vC;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - d), 2.2) * 0.75 + smoothstep(0.34, 0.16, d) * 0.35;
          gl_FragColor = vec4(vC * a, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    return pts;
  }
}
