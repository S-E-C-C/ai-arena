/**
 * weather.js — 四季氣候
 * ------------------------------------------------------------------
 *   SeasonClock     四季時鐘與權重漸變
 *   ParticlePool    固定容量的物件池（Structure-of-Arrays + 尾端交換回收）
 *   FallingLeaves   楓葉 / 櫻花瓣：擺盪、自旋、翻滾、落地停留、隨河漂流
 *   Snowfall        雪花
 *   Drizzle         春雨（GPU 循環）
 *   Fireflies       夏日花粉 / 夏夜螢火蟲（GPU 循環）
 *   WeatherSystem   依四季權重混合所有氣候參數，統一寫入共用 uniform
 *
 * 記憶體策略：所有陣列與 GPU 緩衝都在建構時一次配置，執行期間不再 new 任何物件，
 * 因此長時間循環不會觸發垃圾回收尖峰，也不會累積資源。
 */
(function (LI) {
  'use strict';
  const { TAU, clamp, clamp01, lerp, damp, smoothstep, Rand, hexToRgb } = LI.math;
  const { CONFIG } = LI;

  /* ================================================================== *
   * 1. 四季時鐘
   * ================================================================== */
  /**
   * 每季 = DAYS_PER_SEASON 天（30 秒）。季末最後 SEASON_BLEND 秒開始漸變到下一季，
   * 所以換季都發生在夜裡，天亮時已是新的季節。
   *
   * 對外只提供 weights[4]（總和恆為 1）；任何跟季節有關的參數都用
   *   value = Σ weights[s] × param[s]
   * 計算，因此手動切換（甚至漸變到一半又改選別季）也永遠連續、不跳變。
   */
  class SeasonClock {
    constructor() {
      this.weights = new Float32Array(4);
      this.from = new Float32Array(4);
      this.target = CONFIG.START_SEASON;
      this.weights[this.target] = 1;
      this.blend = 1;              // 漸變進度 0..1
      this.duration = 1;
      this.elapsed = (CONFIG.START_TIME - CONFIG.SEASON_TURN) * CONFIG.DAY_LENGTH; // 本季經過秒數
      this.locked = false;         // 鎖定目前季節，不再自動輪替
      this.paused = false;
      this.auto = false;           // 目前的漸變是否由自動輪替觸發
      this.length = CONFIG.DAYS_PER_SEASON * CONFIG.DAY_LENGTH;
    }
    /** 目前「主要」季節（漸變過半即算新的一季） */
    get index() {
      let best = 0;
      for (let i = 1; i < 4; i++) if (this.weights[i] > this.weights[best]) best = i;
      return best;
    }
    /** 本季進度 0..1，走滿的瞬間（漸變過半）就換成下一季，新的一季從 0 起算 */
    get progress() {
      if (this.auto && this.index === this.target) return 0;
      return clamp01(this.elapsed / (this.length - CONFIG.SEASON_BLEND / 2));
    }

    startBlend(season, seconds) {
      this.from.set(this.weights);  // 以「當下」權重為起點，中途改選也不會跳
      this.target = season;
      this.blend = 0;
      this.duration = seconds;
    }
    /** 手動切換季節 */
    select(season) {
      this.elapsed = 0;
      this.auto = false;
      if (season !== this.target || this.blend < 1) this.startBlend(season, CONFIG.SEASON_BLEND_MANUAL);
    }
    update(dt) {
      if (!this.paused && !this.locked) {
        this.elapsed += dt;
        if (this.blend >= 1 && this.elapsed >= this.length - CONFIG.SEASON_BLEND) {
          this.auto = true;
          this.startBlend((this.target + 1) % 4, CONFIG.SEASON_BLEND);
        }
      }
      if (this.blend >= 1) return;
      this.blend = Math.min(1, this.blend + dt / this.duration);
      const e = smoothstep(0, 1, this.blend);
      for (let s = 0; s < 4; s++) this.weights[s] = lerp(this.from[s], s === this.target ? 1 : 0, e);
      if (this.blend >= 1 && this.auto) { this.auto = false; this.elapsed = 0; }
    }
  }

  /* ================================================================== *
   * 2. 物件池
   * ================================================================== */
  /**
   * 粒子以 Structure-of-Arrays 儲存：[0, count) 是活著的粒子，其餘是空位。
   *   spawn()  取用尾端第一個空位        O(1)
   *   kill(i)  把最後一個活粒子搬到 i    O(1)，活粒子永遠連續 → 可直接上傳 GPU
   */
  class ParticlePool {
    constructor(capacity, fields) {
      this.capacity = capacity;
      this.count = 0;
      this.fields = fields;
      for (const f of fields) this[f] = new Float32Array(capacity);
    }
    spawn() { return this.count < this.capacity ? this.count++ : -1; }
    kill(i) {
      const last = --this.count;
      if (i === last) return;
      for (const f of this.fields) this[f][i] = this[f][last];
    }
  }

  /* ================================================================== *
   * 3. 落葉（楓葉 / 花瓣）
   * ================================================================== */
  const AIR = 0, GROUND = 1, RIVER = 2;

  class FallingLeaves {
    /**
     * @param {object} o
     *   geometry 平躺在 XZ 平面的葉片、capacity 池容量、colors 配色
     *   size/fall/omega/amp [最小, 最大]、tumble 翻滾葉比例、fromTrees 從樹冠飄出的比例
     */
    constructor(ctx, o) {
      this.ctx = ctx;
      this.o = o;
      this.rng = new Rand(o.seed);
      this.pool = new ParticlePool(o.capacity, [
        'x', 'y', 'z', 'fall', 'phase', 'omega', 'amp', 'dir', 'turn', 'spin', 'spinV', 'tumble', 'size', 'state', 'timer', 'fade', 'r', 'g', 'b',
      ]);
      this.mesh = ctx.toon.instanced(o.geometry, o.capacity, {
        name: o.name, double: true, instanceColor: true, snow: 0, cast: false, receive: false, outline: false,
        emissive: [o.glow || '#ffffff', 0.06], thin: 0.6, key: o.name,
      });
      const color = new THREE.Color();
      this.palette = o.colors.map((c) => color.set(c).toArray());
      for (let i = 0; i < o.capacity; i++) this.mesh.setColorAt(i, color); // 預先配置 instanceColor
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);           // 每幀更新，提示驅動程式放在適合頻繁寫入的記憶體
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.mesh.count = 0;
      ctx.island.group.add(this.mesh); // 掛在島上：落地的葉子會跟著小島一起浮動
      this.boost = 1;
    }

    spawn(high, wind) {
      const p = this.pool, i = p.spawn();
      if (i < 0) return false;
      const { o, rng } = this, crowns = this.ctx.crowns;
      if (crowns.length && rng.next() < o.fromTrees) {
        const c = crowns[Math.floor(rng.next() * crowns.length)], a = rng.range(0, TAU);
        p.x[i] = c.x + Math.cos(a) * c.r; p.z[i] = c.z + Math.sin(a) * c.r; p.y[i] = c.y + rng.range(-0.4, 0.8);
      } else {
        const a = rng.range(0, TAU), r = Math.sqrt(rng.next());
        // 往上風處偏移，讓飄落路徑通過小島上方
        p.x[i] = Math.cos(a) * r * 31 - wind.x * 3; p.z[i] = Math.sin(a) * r * 26 - wind.y * 3;
        p.y[i] = high ? rng.range(15, 21) : rng.range(3, 20);
      }
      const tumble = rng.next() < o.tumble;
      p.tumble[i] = tumble ? rng.range(2.6, 5) * rng.sign() : 0;
      p.fall[i] = rng.range(o.fall[0], o.fall[1]) * (tumble ? 1.3 : 1);
      p.omega[i] = rng.range(o.omega[0], o.omega[1]);
      p.amp[i] = rng.range(o.amp[0], o.amp[1]);
      p.phase[i] = rng.range(0, TAU);
      p.dir[i] = rng.range(0, TAU);
      p.turn[i] = rng.range(-0.7, 0.7);
      p.spin[i] = rng.range(0, TAU);
      p.spinV[i] = rng.range(0.6, 2.4) * rng.sign();
      p.size[i] = rng.range(o.size[0], o.size[1]);
      p.state[i] = AIR;
      p.timer[i] = 0;
      p.fade[i] = 0;
      const c = this.palette[Math.floor(rng.next() * this.palette.length)], k = rng.range(0.86, 1.1);
      p.r[i] = c[0] * k; p.g[i] = c[1] * k; p.b[i] = c[2] * k;
      return true;
    }

    /**
     * 飄落物理。把葉子想成一個不斷下沉的鐘擺：
     *
     *   擺角      θ = A · sin(φ)，  φ += ω·dt
     *   水平速度  v = L · A · ω · cos(φ)     （沿擺動方向來回滑翔）
     *   下墜速度  w = fall · (0.3 + 1.2·cos²φ)（擺到兩端時葉面兜住空氣，幾乎懸停；通過中點時加速下滑）
     *
     * 葉面傾角直接取 θ，因此「往哪邊滑、葉面就往哪邊傾」；再加上繞自身法線的自旋、
     * 緩慢改變的擺動方位，以及約四分之一「翻滾型」葉片，整體就不會像在播放同一段動畫。
     */
    update(dt, intensity, wind, gust, density) {
      const p = this.pool, { island } = this.ctx, { grid } = island;
      const target = Math.round(this.o.capacity * intensity * density);
      // 補充：每秒最多補滿半個池子；空池剛開始填充時由各種高度出現，否則一律從高處落下
      let budget = Math.min(target - p.count, Math.ceil(this.o.capacity * 0.5 * dt));
      const high = p.count > target * 0.7;
      while (budget-- > 0 && this.spawn(high, wind));

      const L = 0.85;
      for (let i = p.count - 1; i >= 0; i--) {
        // 淡入淡出：換季時只有「超出目標數量」的葉子（池中索引 ≥ target）會各自縮小消失，然後回收
        if (i >= target) {
          p.fade[i] -= dt / (p.omega[i] * 1.5);
          if (p.fade[i] <= 0) { p.kill(i); continue; }
        } else if (p.fade[i] < 1) p.fade[i] = Math.min(1, p.fade[i] + dt * 2);

        if (p.state[i] === AIR) {
          p.phase[i] += p.omega[i] * dt;
          p.dir[i] += p.turn[i] * dt;
          p.spin[i] += p.spinV[i] * dt;
          const c = Math.cos(p.phase[i]);
          const glide = p.tumble[i] ? 0.25 : 1;
          const v = L * p.amp[i] * p.omega[i] * c * glide;
          p.x[i] += (wind.x + Math.cos(p.dir[i]) * v) * dt;
          p.z[i] += (wind.y + Math.sin(p.dir[i]) * v) * dt;
          p.y[i] -= (p.fall[i] * (p.tumble[i] ? 1 : 0.3 + 1.2 * c * c) - Math.max(gust - 1.15, 0) * 2.2) * dt;

          if (p.y[i] < 0.06 && p.y[i] > -1.4) { // 到達地表高度：O(1) 查表決定落在草地、河面或繼續墜入雲海
            const cell = island.cellAt(p.x[i], p.z[i]);
            if (cell >= 0) {
              const river = grid.type[cell] === 2;
              if (!river || p.y[i] < CONFIG.WATER_Y + 0.08) {
                p.state[i] = river ? RIVER : GROUND;
                p.y[i] = river ? CONFIG.WATER_Y + 0.07 : 0.045;
                p.timer[i] = river ? this.rng.range(9, 16) : this.rng.range(2.5, 6);
              }
            }
          }
          if (p.y[i] < -17) { p.kill(i); continue; }          // 墜入雲海 → 回收
        } else {
          p.amp[i] = damp(p.amp[i], 0.1, 4, dt);     // 落地後攤平
          p.tumble[i] = 0;
          p.timer[i] -= dt;
          if (p.state[i] === RIVER) {                // 順流而下，漂到河口就跟著瀑布墜落
            const cell = island.cellAt(p.x[i], p.z[i]);
            if (cell < 0) { p.state[i] = AIR; p.fall[i] = 6.5; p.amp[i] = 0.5; p.timer[i] = 0; continue; }
            p.x[i] += grid.flow[cell * 2] * 1.25 * dt;
            p.z[i] += grid.flow[cell * 2 + 1] * 1.25 * dt;
            p.phase[i] += dt * 1.6;
            p.spin[i] += p.spinV[i] * 0.2 * dt;
          }
          if (p.timer[i] <= 0) { p.kill(i); continue; } // 停留結束 → 回收
        }
      }
      this.upload();
    }

    /** 直接組出矩陣寫入 instanceMatrix；省去 Object3D 與 Euler 轉換 */
    upload() {
      const p = this.pool, m = this.mesh.instanceMatrix.array, col = this.mesh.instanceColor.array;
      for (let i = 0; i < p.count; i++) {
        const tilt = p.tumble[i] ? p.phase[i] * p.tumble[i] * 0.6 : p.amp[i] * Math.sin(p.phase[i]);
        // 旋轉 = 方位(繞 Y, a) → 傾斜(繞 Z, b) → 自旋(繞 Y, c)，三個半角可化簡成閉式四元數
        const a = -p.dir[i] * 0.5, b = tilt * 0.5, c = p.spin[i] * 0.5;
        const sb = Math.sin(b), cb = Math.cos(b);
        const x = sb * Math.sin(a - c), y = cb * Math.sin(a + c), z = sb * Math.cos(a - c), w = cb * Math.cos(a + c);
        let s = p.size[i] * this.boost * smoothstep(0, 1, p.fade[i]);
        if (p.state[i] !== AIR) s *= smoothstep(0, 0.7, p.timer[i]);
        const o = i * 16;
        m[o] = (1 - 2 * (y * y + z * z)) * s; m[o + 1] = 2 * (x * y + z * w) * s; m[o + 2] = 2 * (x * z - y * w) * s;
        m[o + 4] = 2 * (x * y - z * w) * s; m[o + 5] = (1 - 2 * (x * x + z * z)) * s; m[o + 6] = 2 * (y * z + x * w) * s;
        m[o + 8] = 2 * (x * z + y * w) * s; m[o + 9] = 2 * (y * z - x * w) * s; m[o + 10] = (1 - 2 * (x * x + y * y)) * s;
        m[o + 12] = p.x[i]; m[o + 13] = p.y[i]; m[o + 14] = p.z[i]; m[o + 15] = 1;
        col[i * 3] = p.r[i]; col[i * 3 + 1] = p.g[i]; col[i * 3 + 2] = p.b[i];
      }
      this.mesh.count = p.count;
      this.mesh.visible = p.count > 0;
      if (!p.count) return;
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor.needsUpdate = true;
    }

    /** 楓葉：右半輪廓鏡射成整片，沿葉脈微微對摺成 V 形，翻動時兩側會有明暗差 */
    static mapleGeometry() {
      const half = [[0, 0.5], [0.085, 0.335], [0.16, 0.375], [0.125, 0.13], [0.245, 0.255], [0.275, 0.195], [0.415, 0.225], [0.37, 0.085], [0.435, 0.045], [0.255, -0.115], [0.275, -0.19], [0.03, -0.16], [0.025, -0.42], [0, -0.42]];
      const contour = half.map(([x, y]) => new THREE.Vector2(x, y));
      const faces = THREE.ShapeUtils.triangulateShape(contour, []);
      const position = [], color = [];
      for (const side of [1, -1]) for (const [a, b, c] of faces) {
        for (const k of side > 0 ? [a, b, c] : [a, c, b]) {
          const { x, y } = contour[k];
          position.push(x * side, x * 0.42, -y);          // 平躺於 XZ 平面，葉尖朝 -z
          const v = 0.8 + 0.32 * clamp01(Math.hypot(x, y) / 0.5);
          color.push(v, v, v);
        }
      }
      return FallingLeaves.finish(position, color);
    }
    static petalGeometry() {
      const P = [[0, -0.5, 0.14], [0.26, -0.12, 0.05], [0.2, 0.34, 0.1], [0, 0.22, 0], [-0.2, 0.34, 0.1], [-0.26, -0.12, 0.05]];
      const position = [], color = [];
      for (const f of [[0, 1, 3], [1, 2, 3], [0, 3, 5], [5, 3, 4]]) for (const k of f) {
        position.push(P[k][0], P[k][2], P[k][1]);
        const v = k === 0 ? 0.86 : 1.05;
        color.push(v, v * (k === 0 ? 0.84 : 1), v * (k === 0 ? 0.9 : 1));
      }
      return FallingLeaves.finish(position, color);
    }
    static finish(position, color) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
      g.computeVertexNormals();
      return g;
    }
  }

  /* ================================================================== *
   * 4. 雪花
   * ================================================================== */
  /**
   * 雪花以 CPU 物件池模擬、Points 一次繪製。
   * 每片雪有自己的終端速度與兩組正弦亂流；落到島面（或墜入雲海）後立刻搬回上空重複使用。
   * 換季時 target 下降，超出目標數量的雪花邊落邊淡出、各自快慢不同 → 雪勢自然轉小直到停止。
   */
  class Snowfall {
    constructor(ctx, capacity) {
      this.ctx = ctx;
      this.rng = new Rand(1225);
      this.pool = new ParticlePool(capacity, ['x', 'y', 'z', 'v', 'phase', 'freq', 'amp', 'size', 'fade']);
      const g = new THREE.BufferGeometry();
      this.position = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      this.shape = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', this.position);
      g.setAttribute('aShape', this.shape);
      g.setDrawRange(0, 0);
      this.uniforms = ctx.toon.atmosphereUniforms({
        uTimeV: ctx.toon.uniforms.uTimeV, uScale: { value: 400 }, uMin: { value: 1.6 }, uCore: { value: new THREE.Vector3(1, 1, 1) }, uEdge: { value: new THREE.Vector3(0.6, 0.74, 0.95) },
      });
      this.points = new THREE.Points(g, new THREE.ShaderMaterial({
        name: 'Snow', transparent: true, depthWrite: false, uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec3 aShape;     // 大小、相位、淡入淡出
          uniform float uScale;
          uniform float uMin;
          uniform float uTimeV;
          varying float vPhase;
          varying float vDetail;
          varying float vA;
          void main() {
            vec4 mv = modelViewMatrix * vec4( position, 1.0 );
            float px = aShape.x * uScale / max( - mv.z, 1.0 );
            gl_PointSize = max( px, uMin );
            // 夠大的雪花才畫六角結晶，遠處的只是一個柔和圓點
            vDetail = smoothstep( 7.0, 13.0, px );
            vPhase = aShape.y + uTimeV * ( 0.5 + fract( aShape.y * 3.7 ) ) * sign( fract( aShape.y * 7.3 ) - 0.5 );
            vA = aShape.z * smoothstep( 5.0, 14.0, - mv.z ) * ( 1.0 - smoothstep( 21.0, 25.0, position.y ) ) * smoothstep( -19.0, -12.0, position.y );
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uCore;
          uniform vec3 uEdge;
          varying float vPhase;
          varying float vDetail;
          varying float vA;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float d = length( p );
            float dot0 = 1.0 - smoothstep( 0.42, 0.95, d );
            // 六角結晶：把平面摺成 60° 扇形，再畫主枝與側枝
            float a = atan( p.y, p.x ) + vPhase;
            a = abs( mod( a + 0.5236, 1.0472 ) - 0.5236 );
            vec2 q = vec2( cos( a ), sin( a ) ) * d;
            float arm = 1.0 - smoothstep( 0.05, 0.13, q.y );
            float twig = 1.0 - smoothstep( 0.04, 0.11, abs( q.y - ( 0.86 - q.x ) * 0.62 ) );
            twig *= step( 0.46, q.x );
            float core = 1.0 - smoothstep( 0.2, 0.3, d );
            float flake = max( max( arm, twig * 0.9 ), core ) * ( 1.0 - smoothstep( 0.84, 0.98, d ) );
            float halo = ( 1.0 - smoothstep( 0.2, 1.0, d ) ) * 0.42;
            float alpha = mix( dot0 * 0.92, max( flake, halo ), vDetail );
            vec3 col = mix( uEdge, uCore, mix( 1.0 - smoothstep( 0.3, 0.8, d ), flake, vDetail ) );
            gl_FragColor = vec4( col, alpha * vA );
          }`,
      }));
      this.points.name = 'Snow';
      this.points.frustumCulled = false;
      this.points.renderOrder = 12;
      ctx.island.group.add(this.points);
      this.boost = 1;
    }

    /** 放到上空；新生與回收共用同一條路徑 */
    reset(i, wind, y0, y1) {
      const p = this.pool, r = this.rng, a = r.range(0, TAU), k = Math.sqrt(r.next());
      p.x[i] = Math.cos(a) * k * 34 - wind.x * 3.4;
      p.z[i] = Math.sin(a) * k * 30 - wind.y * 3.4;
      p.y[i] = r.range(y0, y1);
    }

    update(dt, time, intensity, wind, density) {
      const p = this.pool, r = this.rng, { island } = this.ctx;
      const target = Math.round(p.capacity * intensity * density);
      let budget = Math.min(target - p.count, Math.ceil(p.capacity * 0.45 * dt));
      while (budget-- > 0) {
        const i = p.spawn();
        if (i < 0) break;
        this.reset(i, wind, 7, 24);
        const big = r.next() < 0.16;
        p.size[i] = big ? r.range(0.5, 0.85) : r.range(0.17, 0.4);
        p.v[i] = big ? r.range(1.5, 2.1) : r.range(1.9, 3.1);   // 大片雪花受風阻較大，落得慢
        p.freq[i] = r.range(0.6, 1.7);
        p.amp[i] = r.range(0.35, 1.1);
        p.phase[i] = r.range(0, TAU);
        p.fade[i] = 0;
      }
      for (let i = p.count - 1; i >= 0; i--) {
        if (i >= target) {
          p.fade[i] -= dt / (1.2 + p.freq[i]);
          if (p.fade[i] <= 0) { p.kill(i); continue; }
        } else if (p.fade[i] < 1) p.fade[i] = Math.min(1, p.fade[i] + dt * 1.5);

        const f = time * p.freq[i] + p.phase[i];
        p.x[i] += (wind.x + Math.sin(f) * p.amp[i]) * dt;
        p.z[i] += (wind.y + Math.cos(f * 0.83 + 1.3) * p.amp[i]) * dt;
        p.y[i] -= p.v[i] * dt;
        const y = p.y[i];
        const landed = y < 0.02 && y > -0.9 && island.cellAt(p.x[i], p.z[i]) >= 0;
        if (landed || y < -19) {
          if (i >= target) p.kill(i);            // 雪停：回收不再補充
          else this.reset(i, wind, 20.5, 25);    // 循環使用
        }
      }
      const pos = this.position.array, shape = this.shape.array;
      for (let i = 0; i < p.count; i++) {
        pos[i * 3] = p.x[i]; pos[i * 3 + 1] = p.y[i]; pos[i * 3 + 2] = p.z[i];
        shape[i * 3] = p.size[i] * this.boost; shape[i * 3 + 1] = p.phase[i]; shape[i * 3 + 2] = p.fade[i];
      }
      this.points.geometry.setDrawRange(0, p.count);
      this.points.visible = p.count > 0;
      if (!p.count) return;
      this.position.needsUpdate = true;
      this.shape.needsUpdate = true;
    }
  }

  /* ================================================================== *
   * 5. 春雨：每條雨絲的高度 = fract(時間)，在 GPU 上無限循環
   * ================================================================== */
  class Drizzle {
    constructor(ctx, count) {
      const rng = new Rand(415), base = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) base.set([rng.range(-33, 33), rng.range(-29, 29), rng.next(), rng.range(0.8, 1.25)], i * 4);
      this.count = count;
      this.uniforms = ctx.toon.atmosphereUniforms({ uAlpha: { value: 0 }, uWindV: { value: new THREE.Vector2() }, uColor: { value: new THREE.Vector3(1, 1, 1) } });
      this.uniforms.uTimeV = ctx.toon.uniforms.uTimeV;
      this.mesh = LI.createBillboards({ aBase: [base, 4] }, count, new THREE.ShaderMaterial({
        name: 'Drizzle', transparent: true, depthWrite: false, uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec4 aBase;
          uniform float uTimeV;
          uniform vec2 uWindV;
          varying float vA;
          varying vec2 vP;
          void main() {
            float k = fract( aBase.z + uTimeV * aBase.w * 0.62 );
            float y = 22.0 - k * 30.0;
            vec3 drift = vec3( uWindV.x, 0.0, uWindV.y ) * k * 1.6;
            vec4 mv = modelViewMatrix * vec4( vec3( aBase.x, y, aBase.y ) + drift, 1.0 );
            // 沿落下方向拉長的細條
            vec2 dir = normalize( ( modelViewMatrix * vec4( uWindV.x * 0.05, -1.0, uWindV.y * 0.05, 0.0 ) ).xy );
            vec2 side = vec2( - dir.y, dir.x );
            mv.xy += dir * position.y * 1.25 + side * position.x * 0.05;
            vP = position.xy * 2.0;
            vA = smoothstep( 0.0, 0.1, k ) * ( 1.0 - smoothstep( 0.8, 1.0, k ) ) * smoothstep( 8.0, 20.0, - mv.z );
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform vec3 uColor;
          varying float vA;
          varying vec2 vP;
          void main() {
            gl_FragColor = vec4( uColor, ( 1.0 - abs( vP.x ) ) * smoothstep( -1.0, 1.0, vP.y ) * vA * uAlpha );
          }`,
      }), 'Drizzle');
      this.mesh.renderOrder = 13;
      ctx.scene.add(this.mesh);
    }
    update(amount, wind, daylight) {
      this.active = amount > 0.02;
      this.mesh.visible = this.active;
      this.uniforms.uAlpha.value = amount * 0.85;
      this.uniforms.uWindV.value.copy(wind);
      this.uniforms.uColor.value.set(lerp(0.62, 0.94, daylight), lerp(0.74, 0.98, daylight), 1);
    }
  }

  /* ================================================================== *
   * 6. 夏天：白天的飄浮花粉、夜晚的螢火蟲
   * ================================================================== */
  class Fireflies {
    constructor(ctx, count) {
      const rng = new Rand(66), position = [], seed = [];
      while (position.length < count * 3) {
        const e = LI.Island.edgePoint(rng.range(0, TAU), Math.sqrt(rng.next()) * 0.98);
        position.push(e.x, rng.range(0.5, 4.6), e.z);
        seed.push(rng.next(), rng.next());
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 2));
      this.count = count;
      this.uniforms = { uTimeV: ctx.toon.uniforms.uTimeV, uAlpha: { value: 0 }, uNight: { value: 0 }, uScale: { value: 400 } };
      this.points = new THREE.Points(g, new THREE.ShaderMaterial({
        name: 'Fireflies', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec2 aSeed;
          uniform float uTimeV;
          uniform float uNight;
          uniform float uScale;
          varying float vBlink;
          void main() {
            float s = aSeed.x * 6.283, q = aSeed.y;
            vec3 p = position;
            p.x += sin( uTimeV * ( 0.35 + q * 0.4 ) + s ) * 1.5 + sin( uTimeV * 0.9 + s * 3.0 ) * 0.3;
            p.y += sin( uTimeV * ( 0.5 + q * 0.5 ) + s * 2.0 ) * 0.7;
            p.z += cos( uTimeV * ( 0.3 + q * 0.4 ) + s * 1.7 ) * 1.5;
            float blink = smoothstep( 0.0, 0.7, sin( uTimeV * ( 1.2 + q * 1.4 ) + s * 5.0 ) );
            vBlink = mix( 0.5, blink, uNight );
            vec4 mv = modelViewMatrix * vec4( p, 1.0 );
            gl_PointSize = max( mix( 0.24, 0.95, uNight ) * ( 0.7 + q * 0.6 ) * uScale / max( - mv.z, 1.0 ), 2.0 );
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform float uNight;
          varying float vBlink;
          void main() {
            float d = length( gl_PointCoord - 0.5 ) * 2.0;
            float g = max( 1.0 - d, 0.0 );
            float a = mix( g, g * g * 0.65 + 1.0 - smoothstep( 0.16, 0.3, d ), uNight );
            gl_FragColor = vec4( mix( vec3( 1.0, 0.96, 0.78 ), vec3( 0.82, 1.0, 0.38 ), uNight ), a * vBlink * uAlpha );
          }`,
      }));
      this.points.name = 'Fireflies';
      this.points.frustumCulled = false;
      this.points.renderOrder = 14;
      ctx.island.group.add(this.points);
    }
    update(amount, nightness) {
      this.active = amount > 0.02;
      this.points.visible = this.active;
      this.uniforms.uAlpha.value = amount * lerp(0.75, 1, nightness);
      this.uniforms.uNight.value = nightness;
    }
  }

  /* ================================================================== *
   * 7. 氣候系統
   * ================================================================== */
  /**
   * 四季參數表 [春, 夏, 秋, 冬]。
   * 純量直接加權；顏色先轉線性空間再加權（草、葉），水色則維持顯示空間。
   */
  const CLIMATE = {
    mist: [0.74, 0.0, 0.14, 0.16],          // 晨霧濃度（再乘上時段係數）
    mistHeight: [2.5, 1.2, 1.5, 1.5],      // 霧的高度尺度
    haze: [1.0, 0.1, 0.35, 0.55],          // 燈光光暈擴散
    fogNear: [0.6, 1.6, 1.15, 0.85],       // 遠景霧起點（× 鏡頭距離）
    fogFar: [3.0, 6.0, 4.4, 3.5],
    rain: [0.75, 0, 0, 0],
    wet: [0.85, 0, 0.15, 0],
    snow: [0, 0, 0, 1],
    canopy: [0.94, 1.06, 0.98, 0.7],       // 樹冠大小
    bloom: [1, 1, 0.45, 0],                // 花開程度
    wind: [0.45, 0.35, 1.05, 0.7],
    clouds: [0.95, 0.4, 0.75, 0.9],
    deck: [0.75, 0.42, 0.55, 0.7],         // 雲海
    saturation: [1.07, 1.17, 1.09, 0.94],
    contrast: [1.0, 1.05, 1.04, 1.02],
    brightness: [1.02, 1.03, 1.0, 1.0],
  };
  const TINT = [[0.99, 1.01, 1.0], [1.035, 1.005, 0.955], [1.04, 0.995, 0.935], [0.965, 1.0, 1.045]];
  const COLORS = {
    grassA: ['#74bf4f', '#4aac3d', '#a39c40', '#8ba88c'],
    grassB: ['#a2dc68', '#80d04c', '#d0b34a', '#acc3a6'],
    leafA: ['#8ad052', '#3a9a39', '#f3ad2e', '#a5b3a4'],
    leafB: ['#ffb0cd', '#7cc641', '#da4a2a', '#b7bcab'],
  };
  const WATER = {
    deep: ['#3a8fa8', '#1b8bc6', '#33778f', '#4a86ac'],
    light: ['#7cc6cc', '#4fc9e6', '#79b3ad', '#a0cfe0'],
    foam: ['#f1fbf8', '#f6fdff', '#fbf6ea', '#ffffff'],
  };
  const toLinear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

  class WeatherSystem {
    constructor(ctx) {
      this.ctx = ctx;
      this.seasons = new SeasonClock();
      this.value = {};                                     // 混合後的純量
      this.wind = new THREE.Vector2();
      this.gust = 1;
      this.snowCover = 0;
      this.ice = 0;
      this.wet = 0.5;
      this.rain = 0;
      this.density = 1;       // 粒子密度倍率：畫質等級
      this.crowding = 1;      // 粒子密度倍率：畫面大小（小卡片放大粒子、減少數量，才不會遮住主角）
      this.linear = Object.fromEntries(Object.entries(COLORS).map(([k, list]) => [k, list.map(toLinear)]));
      this.water = Object.fromEntries(Object.entries(WATER).map(([k, list]) => [k, list.map(hexToRgb)]));
      this.waterDeep = new THREE.Vector3();
      this.waterLight = new THREE.Vector3();
      this.waterFoam = new THREE.Vector3();
      this.glint = new THREE.Vector3();

      this.leaves = new FallingLeaves(ctx, {
        name: 'mapleLeaves', geometry: FallingLeaves.mapleGeometry(), capacity: 720, seed: 1666,
        colors: ['#e2402a', '#f0642a', '#f58f2c', '#ffb62e', '#c9302c', '#ffcf45', '#b8322c'],
        size: [0.62, 1.12], fall: [1.35, 2.3], omega: [1.5, 2.5], amp: [0.6, 1.1], tumble: 0.26, fromTrees: 0.34, glow: '#ff9a4a',
      });
      this.petals = new FallingLeaves(ctx, {
        name: 'petals', geometry: FallingLeaves.petalGeometry(), capacity: 260, seed: 303,
        colors: ['#ffc4da', '#ffd9e6', '#ffafcb', '#ffffff'],
        size: [0.34, 0.56], fall: [0.8, 1.4], omega: [1.7, 2.9], amp: [0.5, 1.0], tumble: 0.4, fromTrees: 0.75, glow: '#ffb8d0',
      });
      this.snowfall = new Snowfall(ctx, 2600);
      this.drizzle = new Drizzle(ctx, 460);
      this.fireflies = new Fireflies(ctx, 130);
      this.buildMist();
    }

    /** 三組霧團：島面晨霧、島緣雲氣、瀑布水花 */
    buildMist() {
      const { ctx } = this, rng = new Rand(1952); // 1952 倫敦大霧
      const ground = [], rim = [], spray = [];
      for (let i = 0; i < 40; i++) {
        const e = LI.Island.edgePoint(rng.range(0, TAU), Math.sqrt(rng.next()) * 1.02);
        ground.push({ from: [e.x - 3.5, rng.range(0.2, 2.4), e.z], move: [rng.range(5, 9), rng.range(-0.2, 0.9), rng.range(-1.4, 1.4)], size: rng.range(6, 11.5), period: rng.range(13, 22), seed: rng.next(), alpha: rng.range(0.4, 1) });
      }
      for (let i = 0; i < 30; i++) { // 沿河面流動的霧帶
        const r = ctx.island.riverAt(rng.range(0.1, 0.86));
        ground.push({ from: [r.x, rng.range(-0.1, 0.5), r.z], move: [r.tx * 4, 0.35, r.tz * 4], size: rng.range(3.6, 6), period: rng.range(9, 15), seed: rng.next(), alpha: rng.range(0.6, 1) });
      }
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * TAU, e = LI.Island.edgePoint(a, rng.range(1.0, 1.3));
        rim.push({ from: [e.x, rng.range(-9, -2.5), e.z], move: [-Math.sin(a) * 6, rng.range(0, 1.6), Math.cos(a) * 5], size: rng.range(12, 21), period: rng.range(18, 28), seed: rng.next(), alpha: rng.range(0.45, 0.95) });
      }
      for (const f of ctx.island.fallAnchors) {
        for (let i = 0; i < 9; i++) {
          const s = rng.range(-0.5, 0.5) * f.width;
          spray.push({ from: [f.x + f.wx * s, -9.5 - rng.range(0, 2.5), f.z + f.wz * s], move: [f.dx * 2.2 + f.wx * s * 0.8, rng.range(1.2, 3.2), f.dz * 2.2 + f.wz * s * 0.8], size: rng.range(3.4, 6.2), period: rng.range(2.6, 4.2), seed: rng.next(), alpha: 0.85 });
        }
        for (let i = 0; i < 4; i++) { // 出水口的細霧
          const s = rng.range(-0.4, 0.4) * f.width;
          spray.push({ from: [f.x + f.wx * s, -0.9, f.z + f.wz * s], move: [f.dx * 0.8, 0.7, f.dz * 0.8], size: rng.range(1.3, 2.2), period: rng.range(1.8, 2.8), seed: rng.next(), alpha: 0.5 });
        }
      }
      this.groundMist = new LI.PuffField(ctx, 'GroundMist', ground, { opacity: 0.4, renderOrder: 10, soft: 0.5 });
      this.rimMist = new LI.PuffField(ctx, 'RimMist', rim, { opacity: 0.4, renderOrder: 8, soft: 0.45 });
      this.sprayColor = { value: new THREE.Vector3(1, 1, 1) };
      this.spray = new LI.PuffField(ctx, 'Spray', spray, { opacity: 0.6, color: this.sprayColor, renderOrder: 7, soft: 0.5 });
      ctx.island.group.add(this.groundMist.mesh, this.spray.mesh);
      ctx.scene.add(this.rimMist.mesh);
    }

    /** 混合 CLIMATE 表 */
    blend() {
      const w = this.seasons.weights, v = this.value;
      for (const key in CLIMATE) {
        const p = CLIMATE[key];
        v[key] = p[0] * w[0] + p[1] * w[1] + p[2] * w[2] + p[3] * w[3];
      }
      return v;
    }
    mixColor(target, table) {
      const w = this.seasons.weights;
      let r = 0, g = 0, b = 0;
      for (let s = 0; s < 4; s++) { r += table[s][0] * w[s]; g += table[s][1] * w[s]; b += table[s][2] * w[s]; }
      return target.set(r, g, b);
    }

    /**
     * 第一階段（在 DayNightCycle 之前）：推進四季時鐘、更新風、霧距、地表狀態
     * @param {number} distance 鏡頭距離；霧距以它為單位，縮放時濃度感受一致
     */
    updateClimate(dt, realDt, time, distance) {
      this.seasons.update(realDt);
      const v = this.blend(), u = this.ctx.toon.uniforms, w = this.seasons.weights;

      // 風：緩慢轉向 + 陣風（兩個不成比例的正弦相乘，避免規律感）
      const heading = 0.35 + 0.5 * Math.sin(time * 0.05) + 0.2 * Math.sin(time * 0.13 + 2);
      this.gust = 0.75 + 0.35 * Math.sin(time * 0.43) + 0.3 * Math.sin(time * 0.97 + 1.2) * Math.sin(time * 0.31);
      const speed = v.wind * Math.max(this.gust, 0.15) * 1.7;
      this.wind.set(Math.cos(heading) * speed, Math.sin(heading) * speed);
      u.uWind.value.set(0.25 + v.wind * this.gust * 0.75, 0.15 + v.wind * this.gust * 0.45);

      // 春雨時下時停；雨勢轉小時彩虹浮現
      const shower = smoothstep(-0.25, 0.45, Math.sin(time * 0.36 + 0.4));
      this.rain = v.rain * shower;
      this.rainbowStrength = w[0] * (1 - 0.75 * shower);

      // 積雪、結冰、潮濕都有慣性：雪慢慢積起、慢慢融化，融雪時地面是濕的
      const cold = smoothstep(0.25, 0.9, w[3]);
      this.snowCover = damp(this.snowCover, cold, cold > this.snowCover ? 0.75 : 1.0, dt);
      this.ice = damp(this.ice, cold, 0.6, dt);
      const melt = this.snowCover * (1 - cold);
      this.wet = damp(this.wet, clamp01(v.wet * (0.65 + 0.35 * shower) + melt * 0.8), 1.2, dt);
      u.uSnow.value = this.snowCover;
      u.uWet.value = this.wet;

      this.mixColor(u.uGrassA.value, this.linear.grassA); this.mixColor(u.uGrassB.value, this.linear.grassB);
      this.mixColor(u.uLeafA.value, this.linear.leafA); this.mixColor(u.uLeafB.value, this.linear.leafB);
      u.uGrade.value.set(v.saturation, v.contrast, v.brightness);
      this.mixColor(u.uTint.value, TINT);

      const fog = this.ctx.scene.fog;
      fog.near = v.fogNear * distance;
      fog.far = v.fogFar * distance;
      this.ctx.haze.value = v.haze;
      this.ctx.sky.dome.uniforms.uDeck.value = v.deck;
    }

    /** 第二階段（在 DayNightCycle 之後）：依日夜調整霧濃度與水色，推進所有粒子 */
    updateParticles(dt, time, day) {
      const v = this.value, w = this.seasons.weights, u = this.ctx.toon.uniforms, pw = day.phaseWeights;

      // 霧在黎明最濃、正午最淡（夏秋冬的清晨也會有一點薄霧）
      const hour = pw[0] * 1.25 + pw[1] * 0.62 + pw[2] * 0.82 + pw[3] * 0.9;
      const mist = v.mist * hour + pw[0] * 0.1;
      u.uMist.value = clamp(mist * 0.72, 0, 0.9);
      u.uMistHeight.value = v.mistHeight;
      this.groundMist.opacity = clamp(mist * 0.62, 0, 0.8);
      this.rimMist.opacity = clamp(0.1 + mist * 0.55, 0, 0.75);
      this.spray.opacity = lerp(0.72, 0.3, this.ice);
      const dl = clamp01(day.daylight);

      // 水色：夜晚壓暗並偏藍
      const night = 1 - dl;
      const shadeWater = (target, table, floor) => {
        this.mixColor(target, table);
        target.set(target.x * lerp(1, floor * 0.7, night), target.y * lerp(1, floor * 0.86, night), target.z * lerp(1, floor * 1.45, night));
      };
      shadeWater(this.waterDeep, this.water.deep, 0.26);
      shadeWater(this.waterLight, this.water.light, 0.34);
      shadeWater(this.waterFoam, this.water.foam, 0.5);
      this.sprayColor.value.copy(this.waterFoam).lerp(u.uMistColor.value, 0.45);
      const k = day.keyStrength, c = day.key.color;
      this.glint.set(c.r, c.g, c.b).multiplyScalar(k * lerp(0.62, 0.5, dl));

      const d = this.density * this.crowding;
      this.leaves.update(dt, smoothstep(0.15, 0.85, w[2]), this.wind, this.gust, d);
      this.petals.update(dt, smoothstep(0.2, 0.9, w[0]), this.wind, this.gust, d);
      this.snowfall.update(dt, time, smoothstep(0.15, 0.9, w[3]), this.wind, d);
      this.snowfall.uniforms.uCore.value.set(lerp(0.86, 1, dl), lerp(0.92, 1, dl), 1);
      this.snowfall.uniforms.uEdge.value.set(lerp(0.5, 0.58, dl), lerp(0.64, 0.72, dl), lerp(0.92, 0.94, dl));
      this.drizzle.update(this.rain, this.wind, dl);
      this.fireflies.update(smoothstep(0.3, 0.9, w[1]), day.nightness);
    }

    /** 依畫面高度換算點精靈大小；小尺寸嵌入時把粒子放大，維持可讀性 */
    resize(focalPixels, pixelRatio, compact, height) {
      this.snowfall.uniforms.uScale.value = focalPixels;
      this.snowfall.uniforms.uMin.value = 1.7 * pixelRatio;
      this.fireflies.uniforms.uScale.value = focalPixels;
      const tiny = compact ? smoothstep(520, 220, height) : 0;
      this.leaves.boost = this.petals.boost = lerp(1, 1.3, tiny);
      this.snowfall.boost = lerp(1, 1.3, tiny);
      this.crowding = lerp(1, 0.5, tiny);
    }

    get particleCount() {
      return this.leaves.pool.count + this.petals.pool.count + this.snowfall.pool.count
        + (this.drizzle.active ? this.drizzle.count : 0) + (this.fireflies.active ? this.fireflies.count : 0);
    }
  }

  Object.assign(LI, { SeasonClock, ParticlePool, FallingLeaves, Snowfall, Drizzle, Fireflies, WeatherSystem });
})(window.LondonIsland);
