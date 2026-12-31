/**
 * sky.js — 天空：天穹漸層與雲海、太陽、月亮、星空、流星、彩虹、卡通積雲
 */
(function (LI) {
  'use strict';
  const { TAU, clamp01, lerp, smoothstep, Rand } = LI.math;

  /* ------------------------------------------------------------------ *
   * 天穹：與 liSky() 同一套漸層，下半部再疊上一層緩慢流動的雲海。
   * 以全螢幕四邊形反推視線方向，只有 2 個三角形，也不會被遠裁切面切到
   * ------------------------------------------------------------------ */
  class SkyDome {
    constructor(ctx) {
      this.uniforms = ctx.toon.atmosphereUniforms({
        uDeck: { value: 0.5 },                          // 雲海明顯程度
        uDeckColor: ctx.toon.uniforms.uDeckColor,
      });
      this.uniforms.uUnproject = { value: new THREE.Matrix4() };
      const material = new THREE.ShaderMaterial({
        name: 'SkyDome',
        depthWrite: false,
        depthTest: false,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          uniform mat4 uUnproject;
          varying vec4 vFar;
          void main() {
            vFar = uUnproject * vec4( position.xy, 1.0, 1.0 );   // 裁切空間 → 世界空間
            gl_Position = vec4( position.xy, 1.0, 1.0 );
          }`,
        fragmentShader: LI.GLSL.noise + LI.GLSL.atmosphere + /* glsl */ `
          varying vec4 vFar;
          uniform float uDeck;
          uniform vec3 uDeckColor;
          void main() {
            vec3 dir = normalize( vFar.xyz / vFar.w - uEye );
            vec3 c = liSky( dir );

            // 雲海：把朝下的視線投影到遠方水平面，取多層雜訊當雲
            float down = max( - dir.y, 0.02 );
            vec2 p = dir.xz / down * 1.5 + vec2( uTime * 0.018, uTime * 0.007 );
            float n = liNoise( p ) * 0.5 + liNoise( p * 2.1 + 7.3 ) * 0.27
                    + liNoise( p * 4.3 - 3.1 ) * 0.15 + liNoise( p * 8.7 + 1.7 ) * 0.08;
            float band = smoothstep( 0.1, 0.34, down );
            float puff = smoothstep( 0.46, 0.6, n ) * 0.65 + smoothstep( 0.6, 0.7, n ) * 0.35;
            c = mix( c, uDeckColor, puff * band * uDeck );

            // 1/255 抖動，消除漸層色帶
            c += ( liHash( gl_FragCoord.xy ) - 0.5 ) / 255.0;
            gl_FragColor = vec4( c, 1.0 );
          }`,
      });
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      this.mesh.onBeforeRender = (renderer, scene, camera) => {
        this.uniforms.uUnproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      };
      this.mesh.name = 'SkyDome';
      this.mesh.renderOrder = -100;
      this.mesh.frustumCulled = false;
      ctx.scene.add(this.mesh);
    }
  }

  /* ------------------------------------------------------------------ *
   * 太陽 / 月亮：永遠面向鏡頭的四邊形，圖案完全由片段著色器繪製
   * ------------------------------------------------------------------ */
  const BILLBOARD_VERTEX = /* glsl */ `
    varying vec2 vP;
    varying float vY;
    uniform float uSize;
    uniform float uSpan;
    void main() {
      vP = position.xy * 2.0;
      vec4 mv = modelViewMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
      mv.xy += position.xy * uSize;
      // 近似世界高度：讓天體沉入地平線時由下往上被霧氣吃掉
      vY = ( modelMatrix[ 3 ].y + position.y * uSize ) / uSpan;
      gl_Position = projectionMatrix * mv;
    }`;

  class CelestialBody {
    constructor(scene, name, size, fragmentShader, time) {
      this.size = size;
      this.scale = 1;
      this.uniforms = {
        uSize: { value: size },
        uSpan: { value: 1 },
        uTime: time,
        uAlpha: { value: 1 },
        uWarm: { value: 0 },
      };
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
        name,
        transparent: true,
        depthWrite: false,
        uniforms: this.uniforms,
        vertexShader: BILLBOARD_VERTEX,
        fragmentShader: /* glsl */ `
          varying vec2 vP;
          varying float vY;
          uniform float uTime;
          uniform float uAlpha;
          uniform float uWarm;
          ${fragmentShader}`,
      }));
      this.mesh.name = name;
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = -90;
      scene.add(this.mesh);
    }
    /** @param {THREE.Vector3} position @param {number} alpha @param {number} warm 接近地平線時偏紅的程度 */
    set(position, alpha, warm) {
      this.uniforms.uSize.value = this.size * this.scale;
      this.uniforms.uSpan.value = this.scale;
      this.mesh.position.copy(position);
      this.mesh.visible = alpha > 0.004;
      this.uniforms.uAlpha.value = alpha;
      this.uniforms.uWarm.value = warm;
    }
  }

  const SUN_FRAGMENT = /* glsl */ `
    void main() {
      float d = length( vP );
      float a = atan( vP.y, vP.x );
      vec3 core = mix( vec3( 1.0, 0.95, 0.66 ), vec3( 1.0, 0.72, 0.42 ), uWarm );
      vec3 rim = mix( vec3( 1.0, 0.8, 0.3 ), vec3( 1.0, 0.42, 0.24 ), uWarm );
      // 圓盤
      float disc = 1.0 - smoothstep( 0.285, 0.3, d );
      vec3 col = mix( core, rim, smoothstep( 0.12, 0.3, d ) );
      // 兩圈反向旋轉的卡通光芒
      float r1 = 0.4 + 0.085 * smoothstep( 0.1, 1.0, abs( sin( a * 6.0 + uTime * 0.25 ) ) );
      float r2 = 0.46 + 0.12 * smoothstep( 0.55, 1.0, abs( sin( a * 5.0 - uTime * 0.18 ) ) );
      float rays = ( 1.0 - smoothstep( r1 - 0.012, r1 + 0.012, d ) ) * 0.6
                 + ( 1.0 - smoothstep( r2 - 0.012, r2 + 0.012, d ) ) * 0.26;
      float glow = pow( max( 1.0 - d, 0.0 ), 2.4 ) * 0.55;
      col = mix( mix( rim, core, 0.5 ), col, disc );
      float alpha = max( disc, max( rays * ( 1.0 - disc ), glow ) );
      alpha *= smoothstep( -13.0, 5.0, vY ) * uAlpha;
      gl_FragColor = vec4( col, alpha );
    }`;

  const MOON_FRAGMENT = /* glsl */ `
    float crater( vec2 c, float r ) {
      float d = length( vP - c );
      return ( 1.0 - smoothstep( r - 0.018, r + 0.006, d ) ) * 0.75
           + ( 1.0 - smoothstep( r * 0.6, r * 0.62, length( vP - c - vec2( 0.012, -0.012 ) ) ) ) * 0.25;
    }
    void main() {
      float d = length( vP );
      float disc = 1.0 - smoothstep( 0.292, 0.306, d );
      vec3 col = vec3( 1.0, 0.97, 0.84 );
      float c = crater( vec2( -0.09, 0.08 ), 0.075 ) + crater( vec2( 0.1, 0.13 ), 0.042 )
              + crater( vec2( 0.06, -0.09 ), 0.09 ) + crater( vec2( -0.13, -0.11 ), 0.04 )
              + crater( vec2( 0.185, 0.0 ), 0.034 );
      col = mix( col, vec3( 0.86, 0.84, 0.8 ), clamp( c, 0.0, 1.0 ) );
      // 右下側柔和陰影，做出球體感
      float shade = smoothstep( 0.1, 0.36, length( vP - vec2( -0.1, 0.1 ) ) );
      col = mix( col, vec3( 0.68, 0.72, 0.88 ), shade * 0.5 );
      float halo = pow( max( 1.0 - d, 0.0 ), 2.6 ) * 0.42;
      float ring = ( 1.0 - smoothstep( 0.4, 0.42, d ) ) * 0.12;
      col = mix( vec3( 0.75, 0.84, 1.0 ), col, disc );
      float alpha = max( disc, halo + ring * ( 1.0 - disc ) );
      alpha *= smoothstep( -10.0, 5.0, vY ) * uAlpha;
      gl_FragColor = vec4( col, alpha );
    }`;

  /* ------------------------------------------------------------------ *
   * 星空（Points，一個 draw call）
   * ------------------------------------------------------------------ */
  class StarField {
    constructor(ctx, count = 900) {
      const rng = new Rand(77);
      const position = new Float32Array(count * 3);
      const seed = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) {
        const y = lerp(-0.32, 1, Math.pow(rng.next(), 1.25));
        const a = rng.range(0, TAU);
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        position[i * 3] = Math.cos(a) * r * 400;
        position[i * 3 + 1] = y * 400;
        position[i * 3 + 2] = Math.sin(a) * r * 400;
        seed[i * 2] = rng.next();
        seed[i * 2 + 1] = Math.pow(rng.next(), 5) * 2.1 + 1.1;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
      geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));
      this.uniforms = { uTime: ctx.toon.uniforms.uTime, uAlpha: { value: 0 }, uScale: { value: 1 } };
      this.points = new THREE.Points(geometry, new THREE.ShaderMaterial({
        name: 'Stars',
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec2 aSeed;
          uniform float uTime;
          uniform float uScale;
          varying float vTwinkle;
          varying float vSeed;
          void main() {
            vSeed = aSeed.x;
            vTwinkle = ( 0.62 + 0.38 * sin( uTime * ( 1.4 + aSeed.x * 3.0 ) + aSeed.x * 40.0 ) )
                     * smoothstep( -0.3, 0.02, position.y / 400.0 );
            gl_PointSize = aSeed.y * 1.7 * uScale;
            gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          varying float vTwinkle;
          varying float vSeed;
          void main() {
            vec2 p = abs( gl_PointCoord - 0.5 ) * 2.0;
            // 四角星芒 + 核心
            float star = max( 0.0, 1.0 - length( p ) ) + 0.35 * max( 0.0, 1.0 - ( p.x * p.y * 26.0 + max( p.x, p.y ) ) );
            vec3 tint = mix( vec3( 0.75, 0.86, 1.0 ), vec3( 1.0, 0.93, 0.78 ), vSeed );
            gl_FragColor = vec4( tint, clamp( star, 0.0, 1.0 ) * vTwinkle * uAlpha );
          }`,
      }));
      this.points.name = 'Stars';
      this.points.frustumCulled = false;
      this.points.renderOrder = -95;
      ctx.scene.add(this.points);
    }
    set(alpha, pixelRatio) {
      this.points.visible = alpha > 0.01;
      this.uniforms.uAlpha.value = alpha;
      this.uniforms.uScale.value = pixelRatio;
    }
  }

  /* ------------------------------------------------------------------ *
   * 流星：夜晚偶爾劃過，單一網格重複使用
   * ------------------------------------------------------------------ */
  class ShootingStar {
    constructor(ctx) {
      this.wait = 1.2;
      this.life = -1;
      this.rng = new Rand(9);
      this.uniforms = { uAlpha: { value: 0 } };
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
        name: 'ShootingStar',
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: this.uniforms,
        vertexShader: 'varying vec2 vP;\nvoid main() { vP = position.xy + 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
        fragmentShader: /* glsl */ `
          varying vec2 vP;
          uniform float uAlpha;
          void main() {
            float w = 1.0 - abs( vP.y * 2.0 - 1.0 );
            float tail = pow( vP.x, 2.5 );
            gl_FragColor = vec4( 0.9, 0.95, 1.0, tail * smoothstep( 0.0, 1.0, w * ( 0.25 + vP.x ) ) * uAlpha );
          }`,
      }));
      this.mesh.name = 'ShootingStar';
      this.mesh.visible = false;
      this.mesh.renderOrder = -92;
      ctx.scene.add(this.mesh);
    }
    update(dt, night) {
      if (this.life < 0) {
        this.wait -= dt * night;
        if (this.wait > 0) return;
        const r = this.rng;
        this.life = 0;
        this.wait = r.range(2.2, 4.5);
        this.dir = r.sign();
        this.origin = [r.range(-70, 70), r.range(34, 58), r.range(-190, -150)];
        this.mesh.scale.set(r.range(16, 26), 0.55, 1);
        this.mesh.rotation.set(0, 0, this.dir > 0 ? -0.38 : Math.PI + 0.38);
      }
      this.life += dt * 1.25;
      const k = clamp01(this.life);
      this.mesh.visible = k < 1 && night > 0.2;
      this.mesh.position.set(this.origin[0] + this.dir * k * 62, this.origin[1] - k * 25, this.origin[2]);
      this.uniforms.uAlpha.value = Math.sin(k * Math.PI) * night;
      if (this.life >= 1) { this.life = -1; this.mesh.visible = false; }
    }
  }

  /* ------------------------------------------------------------------ *
   * 彩虹：春雨後出現在太陽的反方向
   * ------------------------------------------------------------------ */
  class Rainbow {
    constructor(ctx) {
      this.uniforms = { uAlpha: { value: 0 } };
      const inner = 30, outer = 35.5;
      this.mesh = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 72, 1, 0, Math.PI), new THREE.ShaderMaterial({
        name: 'Rainbow',
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: this.uniforms,
        vertexShader: 'varying vec3 vL;\nvoid main() { vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
        fragmentShader: /* glsl */ `
          varying vec3 vL;
          uniform float uAlpha;
          void main() {
            float t = clamp( ( length( vL.xy ) - ${inner.toFixed(1)} ) / ${(outer - inner).toFixed(1)}, 0.0, 1.0 );
            // 外紅內紫的平滑色相
            vec3 c = clamp( vec3( 1.5 ) - abs( 4.0 * ( 1.0 - t ) * 0.92 - vec3( 0.25, 1.35, 2.75 ) ), 0.0, 1.0 );
            c = mix( c, vec3( 1.0 ), 0.22 );
            float a = smoothstep( 0.0, 0.22, t ) * ( 1.0 - smoothstep( 0.78, 1.0, t ) );
            a *= smoothstep( -2.0, 17.0, vL.y );
            gl_FragColor = vec4( c, a * uAlpha );
          }`,
      }));
      this.mesh.name = 'Rainbow';
      this.mesh.renderOrder = -80;
      this.mesh.visible = false;
      ctx.scene.add(this.mesh);
      this.away = new THREE.Vector3();
    }
    /** 彩虹永遠在鏡頭對側的遠方；只有背對太陽時看得到（與真實光學一致） */
    update(camera, sunDir, strength) {
      this.away.set(-camera.position.x, 0, -camera.position.z).normalize();
      const facing = -(this.away.x * sunDir.x + this.away.z * sunDir.z);
      const alpha = strength * smoothstep(0, 0.32, facing);
      this.mesh.visible = alpha > 0.01;
      this.uniforms.uAlpha.value = alpha * 0.5;
      this.mesh.position.set(this.away.x * 46 + this.away.z * 5, -9, this.away.z * 46 - this.away.x * 5);
      this.mesh.rotation.y = Math.atan2(-this.away.x, -this.away.z);
    }
  }

  /* ------------------------------------------------------------------ *
   * 雲層：三種積雲造型 × InstancedMesh
   *   far  環繞在遠方的雲；sea 島嶼下方的雲海
   * 雲的軌道半徑都大於鏡頭距離，或低於島嶼，因此不會擋住主角
   * ------------------------------------------------------------------ */
  class CloudLayer {
    constructor(ctx) {
      this.group = new THREE.Group();
      this.group.name = 'Clouds';
      ctx.scene.add(this.group);
      const rng = new Rand(2024);
      this.sets = [];
      const dummy = new THREE.Object3D();
      this.dummy = dummy;

      for (let variant = 0; variant < 3; variant++) {
        const geometry = CloudLayer.createGeometry(new Rand(50 + variant * 13));
        const items = [];
        for (let i = 0; i < 5; i++) {
          items.push({
            a: ((i + variant / 3) / 5) * TAU + rng.range(-0.2, 0.2),
            r: rng.range(82, 128), y: rng.range(-16, 27), s: rng.range(1.5, 2.9), v: rng.range(0.006, 0.012), sea: false,
          });
        }
        for (let i = 0; i < 4; i++) {
          items.push({
            a: ((i + variant / 3) / 4) * TAU + rng.range(-0.25, 0.25),
            r: rng.range(24, 58), y: rng.range(-29, -21), s: rng.range(1.5, 2.6), v: rng.range(0.014, 0.024), sea: true,
          });
        }
        const mesh = ctx.toon.instanced(geometry, items.length, {
          name: 'cloud' + variant, cloud: true, outline: false, cast: false, receive: false, snow: 0,
        });
        this.group.add(mesh);
        this.sets.push({ mesh, items });
      }
      this.amount = 1;
      this.update(0, 1, 1);
    }

    static createGeometry(rng) {
      const b = new LI.GeometryBuilder();
      const n = 7;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1) * 2 - 1;
        const r = lerp(2.5, 1.15, Math.abs(u)) * rng.range(0.85, 1.12);
        b.ball('#ffffff', r, u * 4.6 + rng.range(-0.3, 0.3), r * 0.42 + rng.range(-0.1, 0.35), rng.range(-0.9, 0.9), {
          seg: 13, rings: 9, sy: 0.82, shade: 0.06,
        });
      }
      b.ball('#ffffff', 1.9, rng.range(-1.4, 1.4), 2.3, rng.range(-0.4, 0.4), { seg: 13, rings: 9, shade: 0 });
      return b.build();
    }

    /** @param amount 雲量（季節決定） @param wind 風速 @param spread 遠雲外推倍率（隨鏡頭距離） */
    update(dt, amount, wind, spread = 1) {
      this.amount = amount;
      const d = this.dummy;
      for (const { mesh, items } of this.sets) {
        for (let i = 0; i < items.length; i++) {
          const c = items[i];
          c.a += c.v * dt * wind;
          const k = c.sea ? 1 : spread, r = c.r * k, s = c.s * k * (c.sea ? 1 : lerp(0.62, 1.1, amount));
          d.position.set(Math.cos(c.a) * r, c.y * k, Math.sin(c.a) * r);
          d.rotation.set(0, -c.a + Math.PI / 2, 0);
          d.scale.set(s, s * 0.92, s);
          d.updateMatrix();
          mesh.setMatrixAt(i, d.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  class Sky {
    constructor(ctx) {
      this.dome = new SkyDome(ctx);
      this.stars = new StarField(ctx);
      this.sun = new CelestialBody(ctx.scene, 'Sun', 30, SUN_FRAGMENT, ctx.toon.uniforms.uTime);
      this.moon = new CelestialBody(ctx.scene, 'Moon', 25, MOON_FRAGMENT, ctx.toon.uniforms.uTime);
      this.meteor = new ShootingStar(ctx);
      this.rainbow = new Rainbow(ctx);
      this.clouds = new CloudLayer(ctx);
    }
  }

  Object.assign(LI, { Sky, SkyDome, CelestialBody, StarField, CloudLayer, Rainbow, ShootingStar });
})(window.LondonIsland);
