'use strict';
/* ==========================================================================
 * sky.js — 天空穹頂、日月、雲海、遠山、紙鶴
 * ======================================================================== */

/** 三段漸層天空 + 太陽暈染 + 筆觸雲絲 + 星空 */
class SkyDome {
  constructor(shared, day) {
    this.day = day;
    this.uniforms = {
      uTime: shared.uTime,
      uTop: { value: day.skyTop },   // 直接共用 DayNightCycle 的 Color 參照
      uMid: { value: day.skyMid },
      uLow: { value: day.skyLow },
      uSunColor: { value: day.key },
      uSunPos: { value: day.sunPosition },
      uSunGlow: { value: 0 },
      uStars: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          // 只取相機旋轉：天空永遠在無限遠
          vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          gl_Position = p.xyww;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uLow;
        uniform vec3 uSunColor;
        uniform vec3 uSunPos;
        uniform float uSunGlow;
        uniform float uStars;
        varying vec3 vDir;
        ${NOISE_GLSL}
        float hash3(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(uLow, uMid, smoothstep(-0.06, 0.13, h));
          col = mix(col, uTop, smoothstep(0.1, 0.5, h));

          // 筆觸般的橫向雲絲（卷雲），顏色取自地平線
          // 取絕對值使方位角在 ±π 處連續，繞場一周不會看到接縫
          float az = abs(atan(d.z, d.x));
          float wisp = vnoise(vec2(az * 2.0 + uTime * 0.02, h * 34.0))
                     * vnoise(vec2(az * 5.0 - uTime * 0.03, h * 60.0 + 3.0));
          float band = smoothstep(0.02, 0.1, h) * (1.0 - smoothstep(0.22, 0.42, h));
          col = mix(col, mix(uLow, vec3(1.0), 0.25), smoothstep(0.34, 0.46, wisp) * band * 0.38);

          // 太陽周圍的暈染
          float s = max(dot(d, normalize(uSunPos)), 0.0);
          col += uSunColor * (pow(s, 9.0) * 0.28 + pow(s, 60.0) * 0.3) * uSunGlow;

          // 星空：把方向切成格子，少數格子內放一顆會閃爍的星
          if (uStars > 0.01) {
            vec3 g = d * 58.0;
            vec3 id = floor(g);
            float r = hash3(id);
            if (r > 0.93) {
              vec3 o = vec3(hash3(id + 3.1), hash3(id + 7.7), hash3(id + 11.3)) * 0.5 + 0.25;
              float dist = length(fract(g) - o);
              float size = mix(0.06, 0.17, pow(fract(r * 91.7), 3.0));
              float tw = 0.65 + 0.35 * sin(uTime * (1.5 + fract(r * 37.0) * 2.5) + r * 500.0);
              col += vec3(0.95, 0.95, 1.0) * (1.0 - smoothstep(size * 0.45, size, dist)) * tw * uStars * smoothstep(0.0, 0.12, h);
            }
          }
          gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }

  update() {
    this.uniforms.uStars.value = this.day.stars;
    this.uniforms.uSunGlow.value = smoothstep(-0.25, 0.12, this.day.sunHeight);
  }
}

/** 太陽與月亮：永遠面向鏡頭的圓盤，外圈帶兩道平塗光環 */
class CelestialBodies {
  constructor(shared, day) {
    this.day = day;
    this.group = new THREE.Group();
    this.sun = this._disc(15, false, shared);
    this.moon = this._disc(10, true, shared);
    this.group.add(this.sun, this.moon);
    this.noonColor = linearColor(0xfff2bc);
    this.duskColor = linearColor(0xff4a2c);
    this.moonColor = linearColor(0xfff6d8);
    this.moon.material.uniforms.uColor.value.copy(this.moonColor);
  }

  _disc(radius, isMoon, shared) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: shared.uTime,
        uColor: { value: new THREE.Color() },
        uAlpha: { value: 1 },
      },
      defines: isMoon ? { MOON: '' } : {},
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() {
          vP = position.xy * 3.4;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uAlpha;
        varying vec2 vP;
        #ifdef MOON
          float crater(vec2 c, float r) { return 1.0 - smoothstep(r * 0.9, r, length(vP - c)); }
        #endif
        void main() {
          float d = length(vP);
          float aa = fwidth(d) * 1.2;
          float core = 1.0 - smoothstep(1.0 - aa, 1.0, d);
          float pulse = 0.05 * sin(uTime * 0.9);
          float ring1 = 1.0 - smoothstep(1.42 + pulse - aa, 1.42 + pulse, d);
          float ring2 = 1.0 - smoothstep(1.95 - pulse - aa, 1.95 - pulse, d);
          float halo = pow(max(1.0 - d / 3.4, 0.0), 2.2);
          vec3 col = uColor;
          #ifdef MOON
            float pits = max(max(crater(vec2(-0.32, 0.3), 0.24), crater(vec2(0.36, -0.1), 0.17)),
                         max(crater(vec2(-0.12, -0.46), 0.2), crater(vec2(0.3, 0.52), 0.1)));
            col = mix(col, vec3(0.72, 0.66, 0.62), pits * 0.45 * core);
            // 一側淡淡的弧形陰影，讓月亮有球體感
            col *= mix(1.0, 0.8, core * smoothstep(0.86, 0.9, length(vP - vec2(-0.24, 0.2))));
          #endif
          float a = max(core, max(ring1 * 0.24, 0.0) + ring2 * 0.12 + halo * 0.34);
          gl_FragColor = linearToOutputTexel(vec4(col, clamp(a, 0.0, 1.0) * uAlpha));
        }
      `,
      extensions: { derivatives: true },
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    mesh.scale.setScalar(radius * 3.4);
    mesh.renderOrder = -50;
    return mesh;
  }

  update(camera) {
    const { day } = this;
    this.sun.position.copy(day.sunPosition);
    this.moon.position.copy(day.moonPosition);
    this.sun.quaternion.copy(camera.quaternion);
    this.moon.quaternion.copy(camera.quaternion);
    // 太陽越低越紅
    this.sun.material.uniforms.uColor.value
      .copy(this.duskColor).lerp(this.noonColor, smoothstep(0.35, 0.85, day.sunHeight));
    this.sun.material.uniforms.uAlpha.value = smoothstep(-0.35, -0.05, day.sunHeight);
    this.moon.material.uniforms.uAlpha.value = smoothstep(-0.2, 0.25, day.moonHeight);
  }
}

/** 遠山：三層剪影，越遠越融入地平線色（空氣透視，類似浮世繪的層次） */
class MountainRange {
  constructor(shared, day) {
    const v = [], layer = [], idx = [];
    const SEG = 220;
    [[118, 15, 1.0, 2.3], [138, 22, 0.66, 5.1], [158, 31, 0.36, 9.7]].forEach(([radius, amp, depth, seed]) => {
      const start = v.length / 3;
      for (let i = 0; i <= SEG; i++) {
        const a = (i / SEG) * TAU, c = Math.cos(a), s = Math.sin(a);
        // 折疊雜訊 → 尖銳的山脊
        const ridge = 1 - Math.abs(noise2(c * 3.4 + seed, s * 3.4 + seed) * 2 - 1);
        const fine = 1 - Math.abs(noise2(c * 11 + seed, s * 11) * 2 - 1);
        const y = -21 + amp * (Math.pow(ridge, 1.8) * 0.85 + fine * 0.2);
        v.push(c * radius, y, s * radius, c * radius, -34, s * radius);
        layer.push(depth, depth);
        if (i < SEG) {
          const k = start + i * 2;
          idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
        }
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setAttribute('aLayer', new THREE.Float32BufferAttribute(layer, 1));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uHill: { value: day.hill }, uLow: { value: day.skyLow }, uMid: { value: day.skyMid } },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aLayer;
        varying float vLayer;
        varying float vY;
        void main() {
          vLayer = aLayer;
          vY = position.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uHill;
        uniform vec3 uLow;
        uniform vec3 uMid;
        varying float vLayer;
        varying float vY;
        void main() {
          vec3 haze = mix(uLow, uMid, 0.3);
          float k = vLayer * (0.45 + 0.55 * smoothstep(-20.0, 4.0, vY));
          gl_FragColor = linearToOutputTexel(vec4(mix(haze, uHill, k), 1.0));
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, mat);
  }
}

/* --------------------------------------------------------------------------
 * CloudSystem — 島下的雲海與漂浮的雲朵
 * 全部是同一顆低面數球體的 InstancedMesh；分成數個以不同速度公轉的環。
 * 只旋轉父節點，不更新 instance 矩陣，CPU 成本趨近於零。
 * ------------------------------------------------------------------------ */
class CloudSystem {
  constructor(shared, day, { dense = true } = {}) {
    this.day = day;
    this.group = new THREE.Group();
    this.rings = [];
    this.uniforms = {
      uLit: { value: day.cloudLit },
      uShade: { value: day.cloudShade },
      uHaze: { value: new THREE.Color() },
      uLightDir: { value: day.lightDirection },
      uTime: shared.uTime,
    };
    const material = this._material();
    const sphere = new THREE.SphereGeometry(1, dense ? 15 : 11, dense ? 10 : 8);
    const rng = makeRng(4242);

    // 雲海：近處疏而大，遠處密
    const seaRings = dense
      ? [[24, 44, 58, 0.012], [44, 74, 84, 0.008], [74, 116, 96, 0.005]]
      : [[24, 44, 40, 0.012], [44, 74, 54, 0.008], [74, 116, 60, 0.005]];
    for (const [r0, r1, count, speed] of seaRings) {
      const puffs = [];
      for (let i = 0; i < count; i++) {
        const a = (i / count) * TAU + rng.range(-0.1, 0.1);
        const r = Math.sqrt(lerp(r0 * r0, r1 * r1, rng()));
        const size = rng.range(3.6, 6.4) * (0.8 + r / 110);
        const y = -19.5 + rng.range(-1.6, 1.4) - (r < 34 ? 1.5 : 0);
        puffs.push([Math.cos(a) * r, y, Math.sin(a) * r, size * 1.35, size * 0.78, size * 1.15]);
        // 每朵主雲旁附兩顆小雲，輪廓更像棉花
        for (let k = 0; k < 2; k++) {
          const b = rng() * TAU, s = size * rng.range(0.45, 0.65);
          puffs.push([Math.cos(a) * r + Math.cos(b) * size * 1.1, y + rng.range(-0.4, 1.6), Math.sin(a) * r + Math.sin(b) * size, s * 1.2, s * 0.85, s]);
        }
      }
      this._addRing(sphere, material, puffs, speed);
    }

    // 漂浮雲朵：刻意避開鏡頭與鐵塔之間的高度帶
    for (const [count, r0, r1, y0, y1, speed] of [[7, 25, 34, -9.5, -5.5, 0.03], [6, 40, 60, 12, 22, 0.018]]) {
      const puffs = [];
      for (let i = 0; i < count; i++) {
        const a = ((i + rng.range(-0.25, 0.25)) / count) * TAU;
        const r = rng.range(r0, r1), y = rng.range(y0, y1), size = rng.range(1.1, 1.9) * (r / 32);
        const tx = -Math.sin(a), tz = Math.cos(a); // 雲朵沿軌道切線方向延展
        const n = 6;
        for (let k = 0; k < n; k++) {
          const u = (k / (n - 1)) * 2 - 1;
          const s = size * (1 - Math.abs(u) * 0.55) * rng.range(0.85, 1.15);
          const off = u * size * 2.5;
          puffs.push([Math.cos(a) * r + tx * off, y + s * 0.42, Math.sin(a) * r + tz * off, s * 1.15, s * 0.85, s]);
        }
      }
      this._addRing(sphere, material, puffs, speed);
    }

    this.group.add(this._floor());
  }

  _addRing(geometry, material, puffs, speed) {
    const mesh = new THREE.InstancedMesh(geometry, material, puffs.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const p = new THREE.Vector3(), s = new THREE.Vector3();
    puffs.forEach(([x, y, z, sx, sy, sz], i) => {
      mesh.setMatrixAt(i, m.compose(p.set(x, y, z), q, s.set(sx, sy, sz)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.rings.push({ mesh, speed });
  }

  _material() {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vW;
        varying float vLocalY;
        void main() {
          vec4 p = vec4(position, 1.0);
          vec3 n = normal;
          #ifdef USE_INSTANCING
            // 非等比縮放的法線修正：除以各軸縮放平方
            vec3 s2 = vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz),
                           dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz),
                           dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
            p = instanceMatrix * p;
            n = mat3(instanceMatrix) * (normal / s2);
          #endif
          vLocalY = position.y;
          vec4 w = modelMatrix * p;
          vW = w.xyz;
          vN = normalize(mat3(modelMatrix) * n);
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLit;
        uniform vec3 uShade;
        uniform vec3 uHaze;
        uniform vec3 uLightDir;
        varying vec3 vN;
        varying vec3 vW;
        varying float vLocalY;
        void main() {
          vec3 n = normalize(vN);
          // 以「上方 + 光源方向」的混合法線做兩階平塗，底部加深
          float l = dot(n, normalize(uLightDir + vec3(0.0, 0.7, 0.0)));
          float k = smoothstep(-0.02, 0.1, l) * 0.55 + smoothstep(0.5, 0.6, l) * 0.45;
          vec3 col = mix(uShade, uLit, k);
          col = mix(col, uShade * 0.9, (1.0 - smoothstep(-0.8, 0.1, vLocalY)) * 0.5);
          float dist = distance(vW, cameraPosition);
          col = mix(col, uHaze, smoothstep(55.0, 175.0, dist) * 0.9);
          gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
        }
      `,
    });
  }

  /** 雲海底層：填滿雲朵縫隙的平面，帶緩慢流動的兩階色塊 */
  _floor() {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uLit;
        uniform vec3 uShade;
        uniform vec3 uHaze;
        varying vec3 vW;
        ${NOISE_GLSL}
        void main() {
          float n = vnoise(vW.xz * 0.055 + uTime * 0.03) * 0.65 + vnoise(vW.xz * 0.14 - uTime * 0.04) * 0.35;
          vec3 col = mix(uShade, uLit, smoothstep(0.46, 0.52, n) * 0.35 + smoothstep(0.6, 0.65, n) * 0.3);
          float dist = distance(vW, cameraPosition);
          col = mix(col, uHaze, smoothstep(55.0, 175.0, dist) * 0.95);
          gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
        }
      `,
    });
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(190, 48), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -21;
    return mesh;
  }

  update(dt) {
    this.uniforms.uHaze.value.copy(this.day.skyLow).lerp(this.day.skyMid, 0.3);
    for (const r of this.rings) r.mesh.rotation.y = (r.mesh.rotation.y + r.speed * dt) % TAU;
  }
}

/** 摺紙鶴：繞島飛行，翅膀拍動在 vertex shader 完成 */
class PaperCranes {
  constructor(shared, day, count = 6) {
    this.count = count;
    this.day = day;
    // 立體摺紙：兩翼、身體、頸、尾（wing = 1 的頂點會拍動）
    const tris = [
      // 右翼 / 左翼
      [[0, 0.02, 0.3], [0, 0.02, -0.3], [1.15, 0.12, -0.12], 1],
      [[0, 0.02, -0.3], [0, 0.02, 0.3], [-1.15, 0.12, -0.12], 1],
      // 身體
      [[0, 0.06, 0.45], [0.16, 0, 0], [0, -0.22, 0], 0],
      [[0, 0.06, 0.45], [0, -0.22, 0], [-0.16, 0, 0], 0],
      [[0, 0.06, -0.45], [0, -0.22, 0], [0.16, 0, 0], 0],
      [[0, 0.06, -0.45], [-0.16, 0, 0], [0, -0.22, 0], 0],
      // 頸與喙
      [[0, 0, 0.32], [0.05, -0.08, 0.2], [0, 0.46, 0.86], 0],
      [[0, 0, 0.32], [0, 0.46, 0.86], [-0.05, -0.08, 0.2], 0],
      [[0, 0.46, 0.86], [0.03, 0.38, 0.8], [0, 0.36, 1.08], 0],
      // 尾
      [[0, 0, -0.32], [0, 0.4, -0.98], [0.06, -0.08, -0.2], 0],
      [[0, 0, -0.32], [-0.06, -0.08, -0.2], [0, 0.4, -0.98], 0],
    ];
    const v = [], shade = [];
    tris.forEach(([a, b, c, wing], i) => {
      v.push(...a, ...b, ...c);
      const tone = wing ? 1 : 0.78 + (i % 2) * 0.12;
      shade.push(tone, tone, tone);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    geo.setAttribute('aTone', new THREE.Float32BufferAttribute(shade, 1));
    const phases = new Float32Array(count), tints = new Float32Array(count * 3);
    const palette = [0xffffff, 0xff8f7a, 0xffffff, 0xffd27a, 0xffffff, 0x9fd4f2];
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      phases[i] = i * 1.7;
      linearColor(palette[i % palette.length], c);
      tints.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3));

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: shared.uTime, uAmbient: { value: day.ambientTint } },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aTone;
        attribute float aPhase;
        attribute vec3 aTint;
        uniform float uTime;
        varying vec3 vCol;
        void main() {
          vec3 p = position;
          float flap = sin(uTime * 5.5 + aPhase) * 0.55 + 0.18;
          p.y += abs(p.x) * flap;
          p.x *= 1.0 - 0.2 * abs(flap);
          vCol = aTint * aTone * (0.88 + 0.12 * sign(position.x));
          vec4 w = vec4(p, 1.0);
          #ifdef USE_INSTANCING
            w = instanceMatrix * w;
          #endif
          gl_Position = projectionMatrix * modelViewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uAmbient;
        varying vec3 vCol;
        void main() {
          gl_FragColor = linearToOutputTexel(vec4(vCol * uAmbient, 1.0));
        }
      `,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.frustumCulled = false;
    this._node = new THREE.Object3D();
  }

  update(time) {
    const n = this._node;
    for (let i = 0; i < this.count; i++) {
      // 人字隊形
      const slot = i - (this.count - 1) / 2;
      const a = -time * 0.16 + Math.abs(slot) * 0.085;
      const r = 19.5 + slot * 1.25;
      const y = 10.5 + Math.sin(time * 0.6 + i) * 0.5 + Math.sin(a * 2) * 1.6 + Math.abs(slot) * 0.2;
      n.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      // a 遞減 → 前進方向為 (sin a, 0, -cos a)
      n.rotation.set(0, Math.atan2(Math.sin(a), -Math.cos(a)), 0);
      n.rotation.z = 0.16;
      n.scale.setScalar(0.95);
      n.updateMatrix();
      this.mesh.setMatrixAt(i, n.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
