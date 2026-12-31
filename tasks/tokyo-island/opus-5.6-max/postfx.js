/**
 * postfx.js — 後製：HDR 泛光、色調映射、調色
 * ---------------------------------------------------------------------------
 * 流程： 場景 → HDR 緩衝（MSAA）
 *         └→ 亮部擷取 → 逐級縮小模糊 ×5 → 逐級放大累加 → 泛光
 *       合成：場景 + 泛光 → 色調映射 → 飽和 / 對比 → 暗角 → 抖色 → 螢幕
 *
 * 為什麼自己寫而不用 examples/jsm 的 EffectComposer：
 *   少載入 6 個以上的外部模組、可在 file:// 直接執行，而且能把最後三個 pass 合成一個。
 */
(function (TI) {
  'use strict';

  const FULLSCREEN_VERTEX = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = position.xy * 0.5 + 0.5;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`;

  const PREFILTER = /* glsl */ `
    uniform sampler2D tInput;
    uniform vec2 uTexel;
    uniform float uThreshold;
    varying vec2 vUv;
    vec3 tap(vec2 o) {
      vec3 c = min(texture2D(tInput, vUv + o * uTexel).rgb, vec3(24.0));
      // Karis 權重：壓低孤立亮點，避免遠處小燈閃爍
      return c / (1.0 + max(c.r, max(c.g, c.b)));
    }
    void main() {
      vec3 c = (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.25;
      c = c / max(1.0 - max(c.r, max(c.g, c.b)), 0.03);
      float peak = max(c.r, max(c.g, c.b));
      float knee = uThreshold * 0.45;
      float soft = clamp(peak - uThreshold + knee, 0.0, 2.0 * knee);
      soft = soft * soft / (4.0 * knee + 1e-4);
      gl_FragColor = vec4(c * max(soft, peak - uThreshold) / max(peak, 1e-4), 1.0);
    }`;

  const DOWNSAMPLE = /* glsl */ `
    uniform sampler2D tInput;
    uniform vec2 uTexel;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tInput, vUv).rgb * 4.0;
      c += texture2D(tInput, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
      c += texture2D(tInput, vUv + uTexel * vec2(1.0, -1.0)).rgb;
      c += texture2D(tInput, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
      c += texture2D(tInput, vUv + uTexel * vec2(1.0, 1.0)).rgb;
      gl_FragColor = vec4(c / 8.0, 1.0);
    }`;

  const UPSAMPLE = /* glsl */ `
    uniform sampler2D tInput;
    uniform vec2 uTexel;
    varying vec2 vUv;
    void main() {
      vec2 d = uTexel * 1.1;
      vec3 c = texture2D(tInput, vUv).rgb * 4.0;
      c += (texture2D(tInput, vUv + vec2(d.x, 0.0)).rgb + texture2D(tInput, vUv - vec2(d.x, 0.0)).rgb
          + texture2D(tInput, vUv + vec2(0.0, d.y)).rgb + texture2D(tInput, vUv - vec2(0.0, d.y)).rgb) * 2.0;
      c += texture2D(tInput, vUv + d).rgb + texture2D(tInput, vUv - d).rgb
         + texture2D(tInput, vUv + vec2(d.x, -d.y)).rgb + texture2D(tInput, vUv + vec2(-d.x, d.y)).rgb;
      gl_FragColor = vec4(c / 16.0, 1.0);
    }`;

  const COMPOSITE = /* glsl */ `
    uniform sampler2D tScene;
    uniform sampler2D tBloom;
    uniform vec2 uTexel;
    uniform float uBloom, uSaturation, uTime, uVignette;
    uniform vec3 uShadowTint;
    varying vec2 vUv;

    #ifdef TI_FXAA
      float lumaAt(vec2 uv) {
        vec3 c = texture2D(tScene, uv).rgb;
        return dot(c / (1.0 + c), vec3(0.299, 0.587, 0.114));
      }
      // 低畫質時沒有 MSAA，改用單 pass 的 FXAA 撫平邊緣
      vec3 sceneColor(vec2 uv) {
        vec3 center = texture2D(tScene, uv).rgb;
        float m = dot(center / (1.0 + center), vec3(0.299, 0.587, 0.114));
        float nw = lumaAt(uv + vec2(-1.0, 1.0) * uTexel);
        float ne = lumaAt(uv + vec2(1.0, 1.0) * uTexel);
        float sw = lumaAt(uv + vec2(-1.0, -1.0) * uTexel);
        float se = lumaAt(uv + vec2(1.0, -1.0) * uTexel);
        float lo = min(m, min(min(nw, ne), min(sw, se)));
        float hi = max(m, max(max(nw, ne), max(sw, se)));
        if (hi - lo < max(0.02, hi * 0.1)) return center;
        vec2 dir = vec2((sw + se) - (nw + ne), (nw + sw) - (ne + se));
        float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078125);
        dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -6.0, 6.0) * uTexel;
        vec3 a = 0.5 * (texture2D(tScene, uv + dir * -0.1667).rgb + texture2D(tScene, uv + dir * 0.1667).rgb);
        vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, uv + dir * -0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
        float lb = dot(b / (1.0 + b), vec3(0.299, 0.587, 0.114));
        return (lb < lo || lb > hi) ? a : b;
      }
    #else
      vec3 sceneColor(vec2 uv) { return texture2D(tScene, uv).rgb; }
    #endif

    // Khronos PBR Neutral：0.8 以下原色保留、只壓縮高光，最適合需要忠於色票的卡通畫面
    vec3 toneMap(vec3 c) {
      float x = min(c.r, min(c.g, c.b));
      c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
      float peak = max(c.r, max(c.g, c.b));
      const float start = 0.76;
      if (peak < start) return c;
      float d = 1.0 - start;
      float p = 1.0 - d * d / (peak + d - start);
      c *= p / peak;
      return mix(vec3(p), c, 1.0 / (0.06 * (peak - p) + 1.0)); // 原式為 0.15；調低後過亮的橘紅不會褪成粉色
    }
    vec3 toSRGB(vec3 c) {
      return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    }

    void main() {
      vec3 col = sceneColor(vUv) + texture2D(tBloom, vUv).rgb * uBloom;
      col = toSRGB(clamp(toneMap(max(col, 0.0)), 0.0, 1.0));
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.22); // 輕微 S 曲線
      col += uShadowTint * (1.0 - smoothstep(0.0, 0.5, l)) * 0.035; // 暗部染色，夜裡不死黑
      vec2 q = vUv - 0.5;
      col *= 1.0 - uVignette * smoothstep(0.18, 0.62, dot(q, q) * 1.5);
      // 抖色：打散漸層天空的 8-bit 色階
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(0.06711056, 0.00583715))));
      gl_FragColor = vec4(col + (n - 0.5) / 160.0, 1.0);
    }`;

  const LEVELS = 5;

  class PostFX {
    constructor(renderer) {
      this.renderer = renderer;
      const hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
      this._type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
      this.samples = -1;

      // 全螢幕三角形：比兩個三角形的四邊形少一條對角線的重複著色
      const triangle = new THREE.BufferGeometry();
      triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      this._quad = new THREE.Mesh(triangle);
      this._quad.frustumCulled = false;
      this._scene = new THREE.Scene();
      this._scene.add(this._quad);
      this._camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

      const pass = (name, fragmentShader, uniforms, additive = false) =>
        new THREE.ShaderMaterial({
          name, fragmentShader, uniforms,
          vertexShader: FULLSCREEN_VERTEX,
          depthTest: false,
          depthWrite: false,
          transparent: additive,
          blending: additive ? THREE.AdditiveBlending : THREE.NoBlending,
        });
      const input = () => ({ tInput: { value: null }, uTexel: { value: new THREE.Vector2() } });
      this._prefilter = pass('BloomPrefilter', PREFILTER, { ...input(), uThreshold: { value: 1 } });
      this._down = pass('BloomDown', DOWNSAMPLE, input());
      this._up = pass('BloomUp', UPSAMPLE, input(), true);
      this._composite = pass('Composite', COMPOSITE, {
        tScene: { value: null },
        tBloom: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uBloom: { value: 0 },
        uSaturation: { value: 1 },
        uTime: { value: 0 },
        uVignette: { value: 0.3 },
        uShadowTint: { value: new THREE.Color() },
      });

      this._target = null;
      this._mips = [];
    }

    /** 依畫布尺寸（device px）與 MSAA 取樣數重建緩衝；舊的 render target 會確實釋放 */
    configure(width, height, samples) {
      const w = Math.max(2, Math.floor(width));
      const h = Math.max(2, Math.floor(height));
      if (this._target && this._target.width === w && this._target.height === h && this.samples === samples) return;
      this.disposeTargets();
      this.samples = samples;
      this._target = new THREE.WebGLRenderTarget(w, h, { type: this._type, samples });
      let mw = w;
      let mh = h;
      for (let i = 0; i < LEVELS; i++) {
        mw = Math.max(2, Math.round(mw / 2));
        mh = Math.max(2, Math.round(mh / 2));
        this._mips.push(new THREE.WebGLRenderTarget(mw, mh, { type: this._type, depthBuffer: false }));
      }
      const fxaa = samples === 0;
      if (fxaa !== ('TI_FXAA' in this._composite.defines)) {
        if (fxaa) this._composite.defines.TI_FXAA = '';
        else delete this._composite.defines.TI_FXAA;
        this._composite.needsUpdate = true;
      }
    }

    /**
     * 把場景的所有 shader 一次交給驅動程式平行編譯，並等待完成；期間主執行緒不會被卡住。
     * 輸出色彩空間也是編譯參數，所以要先切到 HDR 緩衝，編出來的才是之後真正會用到的版本。
     */
    async compile(scene, camera) {
      const { renderer } = this;
      if (!renderer.compileAsync) return;
      renderer.setRenderTarget(this._target);
      try {
        const ready = renderer.compileAsync(scene, camera);
        const timeout = new Promise((resolve) => setTimeout(resolve, 6000));
        await Promise.race([ready, timeout]);
      } catch (error) {
        console.warn('[TI] 預先編譯失敗，改為繪製時才編譯：', error); // 只影響開場速度，不影響畫面
      } finally {
        renderer.setRenderTarget(null);
      }
    }

    _pass(material, target, source) {
      if (source) {
        material.uniforms.tInput.value = source.texture;
        material.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      }
      this._quad.material = material;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this._scene, this._camera);
    }

    render(scene, camera, palette, time) {
      const { renderer } = this;
      renderer.autoClear = true;
      renderer.setRenderTarget(this._target);
      renderer.render(scene, camera);

      const mips = this._mips;
      const c = this._composite.uniforms;
      renderer.autoClear = false; // 後續 pass 都會覆寫整個畫面，不需要清除
      this._prefilter.uniforms.uThreshold.value = palette.threshold;
      this._pass(this._prefilter, mips[0], this._target);
      for (let i = 1; i < LEVELS; i++) this._pass(this._down, mips[i], mips[i - 1]);
      for (let i = LEVELS - 1; i > 0; i--) this._pass(this._up, mips[i - 1], mips[i]);

      c.tScene.value = this._target.texture;
      c.tBloom.value = mips[0].texture;
      c.uTexel.value.set(1 / this._target.width, 1 / this._target.height);
      c.uBloom.value = palette.bloom * 0.34;
      c.uSaturation.value = palette.saturation;
      c.uTime.value = time % 10;
      c.uShadowTint.value.copy(palette.hemiSky);
      c.uVignette.value = 0.13 + 0.17 * palette.stars; // 白天清透、夜裡收邊
      this._pass(this._composite, null, null);
      renderer.autoClear = true;
    }

    disposeTargets() {
      if (this._target) this._target.dispose();
      for (const m of this._mips) m.dispose();
      this._target = null;
      this._mips.length = 0;
    }
  }

  TI.PostFX = PostFX;
})(window.TI);
