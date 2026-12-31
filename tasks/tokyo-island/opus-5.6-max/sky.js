/**
 * sky.js — 天空與遠景
 * ---------------------------------------------------------------------------
 * SkyDome       漸層天幕（四段色 + 日月光暈）
 * CelestialBody 太陽 / 月亮（卡通圓盤與同心光暈）
 * StarField     星空
 * PaperHorizon  紙雕式遠山與雲海：一圈圈剪影環繞島嶼，360° 旋轉都有景可看
 * CloudPuffs    島嶼附近的立體雲朵
 * Sky           以上元件的門面
 */
(function (TI) {
  'use strict';

  const { TAU, lerp, smoothstep, createRandom, noise2 } = TI.math;

  /* ------------------------------------------------------------------ 天幕 */

  class SkyDome {
    constructor() {
      this.uniforms = {
        uZenith: { value: new THREE.Color() },
        uUpper: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uAbyss: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uGlowPower: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
        uSun: { value: 0 },
        uMoon: { value: 0 },
      };
      const material = new THREE.ShaderMaterial({
        name: 'SkyDome',
        uniforms: this.uniforms,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            // 只取相機旋轉、忽略位移：天空永遠無限遠；z = w 讓它落在最遠平面
            vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
            gl_Position = clip.xyww;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uZenith, uUpper, uHorizon, uAbyss, uGlow;
          uniform vec3 uSunDir, uMoonDir;
          uniform float uGlowPower, uSun, uMoon;
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float e = d.y;
            vec3 col = mix(uHorizon, uUpper, smoothstep(-0.07, 0.085, e));
            col = mix(col, uZenith, smoothstep(0.03, 0.42, e));
            col = mix(col, uAbyss, 1.0 - smoothstep(-0.36, -0.1, e));
            // 日 / 月光暈：一層緊、一層寬，黃昏時會把整片地平線染紅
            float s = max(dot(d, uSunDir), 0.0);
            float m = max(dot(d, uMoonDir), 0.0);
            float halo = uSun * (0.5 * pow(s, 60.0) + 0.42 * pow(s, 9.0))
                       + uMoon * (0.55 * pow(m, 90.0) + 0.3 * pow(m, 14.0));
            col += uGlow * uGlowPower * halo;
            gl_FragColor = vec4(col, 1.0);
          }`,
      });
      this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), material);
      this.mesh.name = 'SkyDome';
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 50; // 不透明佇列的最後才畫，只填補沒被遮住的像素
    }

    update(cycle, camera) {
      const u = this.uniforms;
      const p = cycle.palette;
      u.uZenith.value.copy(p.zenith);
      u.uUpper.value.copy(p.upper);
      u.uHorizon.value.copy(p.horizon);
      u.uAbyss.value.copy(p.abyss);
      u.uGlow.value.copy(p.glow);
      u.uGlowPower.value = p.glowPower;
      u.uSunDir.value.copy(cycle.sunPosition).sub(camera.position).normalize();
      u.uMoonDir.value.copy(cycle.moonPosition).sub(camera.position).normalize();
      u.uSun.value = cycle.sunVisibility;
      u.uMoon.value = cycle.moonVisibility;
    }
  }

  /* ------------------------------------------------------------------ 日與月 */

  const BODY_VERTEX = /* glsl */ `
    uniform float uSize;
    varying vec2 vP;
    void main() {
      vP = position.xy;
      vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      center.xy += position.xy * uSize; // 永遠面向鏡頭
      gl_Position = projectionMatrix * center;
    }`;

  const SUN_FRAGMENT = /* glsl */ `
    uniform vec3 uColor, uDisc;
    uniform float uAlpha;
    varying vec2 vP;
    void main() {
      float r = length(vP);
      float aa = fwidth(r) * 1.2;
      float disc = 1.0 - smoothstep(0.34 - aa, 0.34 + aa, r);
      // 兩圈清楚的同心光環 + 一層柔暈，保留平面設計的卡通感
      float ring1 = 1.0 - smoothstep(0.45 - aa, 0.45 + aa * 2.0, r);
      float ring2 = 1.0 - smoothstep(0.6 - aa, 0.6 + aa * 3.0, r);
      float soft = pow(max(1.0 - r, 0.0), 2.4);
      float a = max(disc, ring1 * 0.26 + ring2 * 0.12 + soft * 0.42);
      gl_FragColor = vec4(mix(uColor * 1.4, uDisc, disc), a * uAlpha);
    }`;

  const MOON_FRAGMENT = /* glsl */ `
    uniform vec3 uColor;
    uniform float uAlpha;
    varying vec2 vP;
    float dot2(vec2 p, vec2 c, float r, float aa) { return 1.0 - smoothstep(r - aa, r + aa, length(p - c)); }
    void main() {
      vec2 p = vP / 0.5; // 月面半徑 = 看板的一半
      float aa = fwidth(p.x) * 1.4;
      float disc = dot2(p, vec2(0.0), 1.0, aa);
      float crater = dot2(p, vec2(-0.3, 0.26), 0.23, aa);
      crater = max(crater, dot2(p, vec2(0.34, 0.4), 0.14, aa));
      crater = max(crater, dot2(p, vec2(0.16, -0.12), 0.19, aa));
      crater = max(crater, dot2(p, vec2(-0.26, -0.42), 0.15, aa));
      crater = max(crater, dot2(p, vec2(0.52, -0.3), 0.11, aa));
      crater = max(crater, dot2(p, vec2(-0.62, -0.06), 0.09, aa));
      vec3 face = mix(vec3(1.0, 0.94, 0.74), vec3(0.9, 0.78, 0.52), crater);
      // 右下緣一彎陰影，讓平面的圓有球體感
      float shade = 1.0 - dot2(p, vec2(-0.17, 0.15), 0.98, aa * 1.5);
      face = mix(face, face * vec3(0.74, 0.74, 0.92), shade * 0.75);
      float r = length(vP);
      float ring = 1.0 - smoothstep(0.66, 0.675, r);
      float soft = pow(max(1.0 - r, 0.0), 1.8);
      float a = max(disc, ring * 0.1 + soft * 0.5);
      gl_FragColor = vec4(mix(uColor * 1.1, face * 1.28, disc), a * uAlpha);
    }`;

  class CelestialBody {
    constructor(name, fragmentShader, size) {
      this.size = size;
      this.uniforms = {
        uColor: { value: new THREE.Color(1, 1, 1) },
        uDisc: { value: new THREE.Color(1, 1, 1) },
        uAlpha: { value: 1 },
        uSize: { value: size },
      };
      this.mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          name, uniforms: this.uniforms, vertexShader: BODY_VERTEX, fragmentShader,
          transparent: true, depthWrite: false,
        })
      );
      this.mesh.name = name;
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = -20;
    }

    update(position, visibility, color, scale) {
      this.mesh.position.copy(position);
      this.uniforms.uSize.value = this.size * scale;
      this.mesh.visible = visibility > 0.001;
      this.uniforms.uAlpha.value = visibility;
      this.uniforms.uColor.value.copy(color);
    }
  }

  /* ------------------------------------------------------------------ 星空 */

  class StarField {
    constructor(count) {
      const rnd = createRandom(77);
      const position = new Float32Array(count * 3);
      const star = new Float32Array(count * 3); // 大小、閃爍相位、色溫
      for (let i = 0; i < count; i++) {
        const theta = rnd() * TAU;
        const y = lerp(-0.07, 0.95, Math.pow(rnd(), 2.4)); // 密度集中在鏡頭常看到的低空
        const r = Math.sqrt(1 - y * y);
        position.set([r * Math.cos(theta) * 10, y * 10, r * Math.sin(theta) * 10], i * 3);
        const big = rnd() < 0.055;
        star.set([big ? rnd.range(9, 16) : rnd.range(2.0, 4.2), rnd() * TAU, rnd()], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('aStar', new THREE.BufferAttribute(star, 3));
      this.uniforms = { uTime: { value: 0 }, uAlpha: { value: 0 }, uPixel: { value: 1 } };
      this.points = new THREE.Points(
        g,
        new THREE.ShaderMaterial({
          name: 'Stars',
          uniforms: this.uniforms,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          vertexShader: /* glsl */ `
            attribute vec3 aStar;
            uniform float uTime, uPixel;
            varying float vTwinkle, vBig, vWarm;
            void main() {
              vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
              gl_Position = clip.xyww;
              vTwinkle = 0.62 + 0.38 * sin(uTime * (1.4 + fract(aStar.y * 7.3) * 2.4) + aStar.y);
              vBig = step(6.0, aStar.x);
              vWarm = aStar.z;
              gl_PointSize = aStar.x * uPixel * (0.8 + 0.2 * vTwinkle);
            }`,
          fragmentShader: /* glsl */ `
            uniform float uAlpha;
            varying float vTwinkle, vBig, vWarm;
            void main() {
              vec2 p = gl_PointCoord * 2.0 - 1.0;
              float dotShape = 1.0 - smoothstep(0.35, 1.0, length(p));
              // 大顆星星畫成四芒星 ✦：|x|^½ + |y|^½ < 1 的星形線
              float astroid = sqrt(abs(p.x)) + sqrt(abs(p.y));
              float sparkle = 1.0 - smoothstep(0.62, 0.98, astroid);
              float a = mix(dotShape, sparkle, vBig) * vTwinkle * uAlpha;
              vec3 col = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.93, 0.78), vWarm);
              gl_FragColor = vec4(col * (1.5 + vBig * 0.6), a);
            }`,
        })
      );
      this.points.name = 'Stars';
      this.points.frustumCulled = false;
      this.points.renderOrder = -30;
    }

    update(time, alpha, pixel) {
      this.points.visible = alpha > 0.01;
      this.uniforms.uTime.value = time;
      this.uniforms.uAlpha.value = alpha;
      this.uniforms.uPixel.value = pixel;
    }
  }

  /* ------------------------------------------------------------------ 紙雕遠景 */

  /** 一圈積雲輪廓：許多圓弧取最高點，形成波浪般的雲頭 */
  function cumulusEdge(rnd, ring, { base, sway, radius }) {
    const bumps = [];
    const circumference = TAU * ring;
    let arc = 0;
    while (arc < circumference) {
      const r = rnd.range(radius[0], radius[1]);
      const theta = arc / ring;
      const swell = noise2(Math.cos(theta) * 2.2 + 9 + base, Math.sin(theta) * 2.2 + 4) - 0.5;
      bumps.push({ theta, r, y: base + swell * sway * 2 + rnd.range(-0.12, 0.12) * r - r * 0.35 });
      arc += r * rnd.range(0.75, 1.15);
    }
    return (theta) => {
      let y = -Infinity;
      for (const b of bumps) {
        let d = Math.abs(theta - b.theta);
        if (d > Math.PI) d = TAU - d;
        d *= ring;
        if (d < b.r) y = Math.max(y, b.y + Math.sqrt(b.r * b.r - d * d));
      }
      return y;
    };
  }

  /** 一圈山稜輪廓：尖峰取最高，斜坡內凹，像水墨畫裡的遠山 */
  function ridgeEdge(rnd, { base, height, width, count }) {
    const peaks = [];
    for (let i = 0; i < count; i++) {
      peaks.push({
        theta: ((i + rnd.range(-0.35, 0.35)) / count) * TAU,
        h: rnd.range(height[0], height[1]),
        w: rnd.range(width[0], width[1]),
      });
    }
    return (theta) => {
      let y = 0;
      for (const p of peaks) {
        let d = Math.abs(theta - p.theta);
        if (d > Math.PI) d = TAU - d;
        const k = 1 - d / p.w;
        if (k > 0) y = Math.max(y, p.h * Math.pow(k, 1.35));
      }
      const rough = noise2(Math.cos(theta) * 26 + 31, Math.sin(theta) * 26 + 17) - 0.5;
      return base + y + rough * 1.3;
    };
  }

  class PaperHorizon {
    constructor() {
      this._position = [];
      this._layer = [];
      this._below = [];
      this._index = [];
      const rnd = createRandom(4242);

      // 遠山三層：越遠越淡（haze 越大）
      this._strip(205, ridgeEdge(rnd, { base: -9, height: [12, 27], width: [0.22, 0.46], count: 15 }), { haze: 0.74, cloud: 0, speed: 0 });
      this._strip(190, ridgeEdge(rnd, { base: -12, height: [9, 20], width: [0.16, 0.34], count: 19 }), { haze: 0.48, cloud: 0, speed: 0 });
      this._strip(176, ridgeEdge(rnd, { base: -15, height: [6, 14], width: [0.12, 0.26], count: 25 }), { haze: 0.24, cloud: 0, speed: 0 });

      // 雲海五圈，每圈再分前後兩片；由遠而近逐級降低，像梯田一樣鋪滿下半部天空
      const rings = [
        { r: 160, base: -9, sway: 3, radius: [5, 11], haze: 0.62 },
        { r: 134, base: -16, sway: 4, radius: [6, 13], haze: 0.46 },
        { r: 110, base: -24, sway: 4.5, radius: [6, 14], haze: 0.3 },
        { r: 88, base: -33, sway: 5, radius: [6, 14], haze: 0.16 },
        { r: 70, base: -44, sway: 5, radius: [6, 13], haze: 0.05 },
      ];
      rings.forEach((ring, i) => {
        const speed = (i % 2 ? -1 : 1) * (0.0035 + i * 0.0012);
        this._strip(ring.r, cumulusEdge(rnd, ring.r, ring), { haze: ring.haze, cloud: 1, speed });
        const front = { base: ring.base - 3.4, sway: ring.sway, radius: ring.radius.map((v) => v * 0.8) };
        this._strip(ring.r - 5, cumulusEdge(rnd, ring.r - 5, front), { haze: ring.haze * 0.8, cloud: 1, speed: speed * 1.6 });
      });

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this._position, 3));
      g.setAttribute('aLayer', new THREE.Float32BufferAttribute(this._layer, 3));
      g.setAttribute('aBelow', new THREE.Float32BufferAttribute(this._below, 1));
      g.setIndex(this._index);
      this._position = this._layer = this._below = this._index = null;

      this.uniforms = {
        uTime: { value: 0 },
        uLit: { value: new THREE.Color() },
        uShade: { value: new THREE.Color() },
        uMountain: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uAbyss: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uGlowPower: { value: 0 },
        uLightDir: { value: new THREE.Vector2(0, 1) },
      };
      const material = new THREE.ShaderMaterial({
        name: 'PaperHorizon',
        uniforms: this.uniforms,
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `
          attribute vec3 aLayer; // x 大氣霧化、y 雲=1 山=0、z 漂移角速度
          attribute float aBelow; // 距離輪廓線往下多少單位
          uniform float uTime;
          varying vec3 vLayer;
          varying float vBelow;
          varying vec2 vDir;
          void main() {
            float a = uTime * aLayer.z;
            float c = cos(a), s = sin(a);
            vec3 p = vec3(c * position.x + s * position.z, position.y, c * position.z - s * position.x);
            vLayer = aLayer;
            vBelow = aBelow;
            vDir = p.xz;
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uLit, uShade, uMountain, uHorizon, uAbyss, uGlow;
          uniform float uGlowPower;
          uniform vec2 uLightDir;
          varying vec3 vLayer;
          varying float vBelow;
          varying vec2 vDir;
          void main() {
            float haze = vLayer.x;
            float toLight = pow(max(dot(normalize(vDir), uLightDir), 0.0), 6.0) * uGlowPower;
            // 山：輪廓最濃，往山腳溶進霧裡；正對日月的山稜逆光、霧更薄，剪影才壓得住日輪
            vec3 mountain = mix(uMountain, uHorizon, haze * (1.0 - 0.6 * min(toLight, 1.0)));
            mountain = mix(mountain, uHorizon, smoothstep(0.0, 20.0, vBelow) * 0.72);
            // 雲：頂端亮、腹部暗；最上緣再壓一道細亮邊，像剪紙的紙緣
            vec3 cloud = mix(uLit, uShade, smoothstep(0.2, 7.5, vBelow));
            cloud += uLit * 0.16 * (1.0 - smoothstep(0.25, 0.6, vBelow));
            cloud = mix(cloud, uHorizon, haze);
            cloud = mix(cloud, uAbyss, smoothstep(5.0, 24.0, vBelow));
            vec3 col = mix(mountain, cloud, vLayer.y);
            col += uGlow * toLight * mix(0.03, 0.34 * (1.0 - smoothstep(0.0, 5.0, vBelow)), vLayer.y);
            gl_FragColor = vec4(col, 1.0);
          }`,
      });
      this.mesh = new THREE.Mesh(g, material);
      this.mesh.name = 'PaperHorizon';
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 40;
    }

    _strip(ring, edge, { haze, cloud, speed }) {
      const segments = 720;
      const bottom = -190;
      const base = this._position.length / 3;
      for (let i = 0; i <= segments; i++) {
        const theta = ((i % segments) / segments) * TAU;
        const x = Math.cos(theta) * ring;
        const z = Math.sin(theta) * ring;
        const y = edge(theta);
        this._position.push(x, y, z, x, bottom, z);
        this._layer.push(haze, cloud, speed, haze, cloud, speed);
        this._below.push(0, y - bottom);
        if (i < segments) {
          const a = base + i * 2;
          this._index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }

    update(time, cycle) {
      const u = this.uniforms;
      const p = cycle.palette;
      u.uTime.value = time;
      u.uLit.value.copy(p.cloudLit);
      u.uShade.value.copy(p.cloudShade);
      u.uMountain.value.copy(p.mountain);
      u.uHorizon.value.copy(p.horizon);
      u.uAbyss.value.copy(p.abyss);
      u.uGlow.value.copy(p.glow);
      u.uGlowPower.value = p.glowPower;
      const body = cycle.sunVisibility > 0.5 ? cycle.sunPosition : cycle.moonPosition;
      u.uLightDir.value.set(body.x, body.z).normalize();
    }
  }

  /* ------------------------------------------------------------------ 立體雲朵 */

  class CloudPuffs {
    constructor() {
      const rnd = createRandom(909);
      this.clouds = [];
      // 島嶼周圍的浮雲：[相對主視角的方位（度，0 = 島的正後方）, 半徑, 高度, 縮放]
      // 前兩朵夾在日月軌跡兩側；每朵只在原位附近緩緩擺盪，構圖不會隨時間走樣
      const placed = [
        [61, 30, 9.0, 1.65], [-56, 29, 7.2, 1.3], [-17, 27, -2.0, 1.2], [27, 26, -3.0, 1.3],
        [104, 24, 4.0, 1.4], [150, 27, 8.5, 1.5], [196, 25, 1.0, 1.2], [236, 29, 8.0, 1.6], [273, 23, -3.5, 1.3],
      ];
      const behind = Math.atan2(-Math.cos(TI.CONFIG.CAMERA_AZIMUTH), -Math.sin(TI.CONFIG.CAMERA_AZIMUTH));
      for (const [degrees, radius, y, scale] of placed) {
        this.clouds.push({ angle: behind + (degrees / 360) * TAU, radius, y, scale, speed: 0, wander: 0.09, phase: rnd() * TAU });
      }
      // 托著島底的雲
      for (let i = 0; i < 7; i++) {
        this.clouds.push({
          angle: (i / 7) * TAU + rnd.range(-0.2, 0.2),
          radius: rnd.range(4.5, 11),
          y: rnd.range(-12.5, -9),
          scale: rnd.range(0.8, 1.35),
          speed: rnd.range(0.015, 0.03),
          phase: rnd() * TAU,
        });
      }
      // 富士山腰的笠雲
      const f = TI.LAYOUT.fuji;
      for (let i = 0; i < 3; i++) {
        this.clouds.push({
          center: [f.x, f.z], angle: (i / 3) * TAU, radius: 3.0, y: 3.0 + i * 0.25,
          scale: 0.4 + i * 0.05, speed: 0.07, phase: i * 2,
        });
      }

      this.uniforms = {
        uLit: { value: new THREE.Color() },
        uShade: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
      };
      const material = new THREE.ShaderMaterial({
        name: 'CloudPuffs',
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          varying vec3 vNormalW, vToCamera;
          void main() {
            vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vNormalW = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
            vToCamera = cameraPosition - world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uLit, uShade, uHorizon, uKeyDir;
          varying vec3 vNormalW, vToCamera;
          void main() {
            vec3 n = normalize(vNormalW);
            float l = dot(n, uKeyDir) * 0.5 + 0.5;
            float tone = 0.5 * smoothstep(0.4, 0.46, l) + 0.5 * smoothstep(0.64, 0.7, l);
            tone *= mix(0.35, 1.0, smoothstep(-0.75, 0.05, n.y));
            vec3 col = mix(uShade, uLit, tone);
            // 輪廓往天色溶，邊緣看起來會軟一點
            float fresnel = 1.0 - clamp(dot(n, normalize(vToCamera)), 0.0, 1.0);
            col = mix(col, uHorizon, smoothstep(0.5, 1.0, fresnel) * 0.4);
            gl_FragColor = vec4(col, 1.0);
          }`,
      });

      this.mesh = new THREE.InstancedMesh(this._createGeometry(), material, this.clouds.length);
      this.mesh.name = 'CloudPuffs';
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._s = new THREE.Vector3();
      this._up = new THREE.Vector3(0, 1, 0);
    }

    _createGeometry() {
      const b = new TI.GeometryBuilder();
      const balls = [
        [-1.5, 0.05, 0.0, 0.82], [-0.65, 0.42, 0.1, 1.05], [0.5, 0.6, 0.0, 1.22], [1.55, 0.18, 0.05, 0.9],
        [0.0, 0.0, 0.72, 0.8], [1.0, -0.02, 0.62, 0.66], [-0.95, -0.08, -0.5, 0.72], [2.3, -0.1, 0.0, 0.5], [-2.25, -0.12, 0.05, 0.52],
      ];
      balls.forEach(([x, y, z, r], i) => {
        const g = TI.shapes.puff(r, i * 1.9, 2, 0.03);
        const p = g.getAttribute('position');
        // 壓平底部，讓雲像坐在一層看不見的空氣上
        for (let k = 0; k < p.count; k++) {
          const wy = p.getY(k) + y;
          if (wy < -0.28) p.setY(k, -0.28 + (wy + 0.28) * 0.22 - y);
        }
        b.add(g, { at: [x, y, z], flat: false });
      });
      const g = b.build();
      for (const name of ['color', 'aSmooth']) g.deleteAttribute(name);
      // 把每顆球的法線往「整朵雲」的橢球法線靠攏：明暗會是一整塊的大形，而不是一顆顆條紋球
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const own = new THREE.Vector3();
      const whole = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        own.fromBufferAttribute(n, i);
        whole.set(p.getX(i) / 7.3, (p.getY(i) + 0.25) / 2.2, p.getZ(i) / 2.4).normalize();
        own.multiplyScalar(0.42).addScaledVector(whole, 0.58).normalize();
        n.setXYZ(i, own.x, own.y, own.z);
      }
      return g;
    }

    update(time, cycle, camera) {
      const u = this.uniforms;
      const p = cycle.palette;
      u.uLit.value.copy(p.cloudLit);
      u.uShade.value.copy(p.cloudShade);
      u.uHorizon.value.copy(p.horizon);
      u.uKeyDir.value.copy(cycle.keyDirection);
      const reach = camera.position.length(); // 鏡頭到島的距離
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        const a = c.angle + time * c.speed + (c.wander || 0) * Math.sin(time * 0.05 + c.phase);
        const cx = c.center ? c.center[0] : 0;
        const cz = c.center ? c.center[1] : 0;
        this._p.set(cx + Math.cos(a) * c.radius, c.y + Math.sin(time * 0.35 + c.phase) * 0.35 * c.scale, cz + Math.sin(a) * c.radius);
        // 飄到鏡頭與島之間的雲會縮小消失，避免擋住主體
        const near = smoothstep(reach - 14, reach - 4, this._p.distanceTo(camera.position));
        this._q.setFromAxisAngle(this._up, -a + Math.PI / 2);
        this._s.setScalar(Math.max(0.0001, c.scale * near));
        this.mesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
      }
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------------ 門面 */

  class Sky {
    constructor() {
      this.group = new THREE.Group();
      this.group.name = 'Sky';
      this.dome = new SkyDome();
      this.stars = new StarField(1100);
      this.sun = new CelestialBody('Sun', SUN_FRAGMENT, 40);
      this.moon = new CelestialBody('Moon', MOON_FRAGMENT, 46);
      this.horizon = new PaperHorizon();
      this.clouds = new CloudPuffs();
      this.group.add(this.dome.mesh, this.stars.points, this.sun.mesh, this.moon.mesh, this.horizon.mesh, this.clouds.mesh);
      this._moonHalo = new THREE.Color('#9fb2ff');
      this._sunHigh = new THREE.Color(2.5, 2.2, 1.5); // 線性 HDR：中天偏白、帶一點鵝黃
      this._sunLow = new THREE.Color('#ff4a24').multiplyScalar(1.25); // 貼近地平線時轉為朱紅
    }

    update({ time, cycle, camera, pixel }) {
      this.dome.update(cycle, camera);
      this.stars.update(time, cycle.palette.stars, pixel);
      // 越貼近地平線畫得越大：夕陽與初升的滿月才有份量
      const sunScale = lerp(1.7, 1, smoothstep(0, 0.85, cycle.sunAltitude));
      const moonScale = lerp(1.2, 0.94, smoothstep(0, 0.85, cycle.moonAltitude));
      this.sun.uniforms.uDisc.value.lerpColors(this._sunLow, this._sunHigh, smoothstep(0.45, 0.95, cycle.sunAltitude));
      this.sun.update(cycle.sunPosition, cycle.sunVisibility, cycle.palette.glow, sunScale);
      this.moon.update(cycle.moonPosition, cycle.moonVisibility * smoothstep(0.02, 0.4, cycle.palette.stars), this._moonHalo, moonScale);
      this.horizon.update(time, cycle);
      this.clouds.update(time, cycle, camera);
    }
  }

  TI.Sky = Sky;
})(window.TI);
