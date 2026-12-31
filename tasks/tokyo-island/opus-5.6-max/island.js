/**
 * island.js — 漂浮島本體
 * ---------------------------------------------------------------------------
 * 草地地形、懸垂草皮、岩錐、塔基廣場與石板路、池塘 / 溪流 / 瀑布，以及周圍的衛星小島與碎岩。
 * 所有地標都掛在 island.group 底下，因此上下浮動與輕微搖晃會帶著整座島一起動。
 */
(function (TI) {
  'use strict';

  const { TAU, clamp, lerp, smoothstep, createRandom, fbm2, segmentDistance } = TI.math;
  const { shapes, LAYOUT, Terrain } = TI;

  const GRASS_LIGHT = '#a3bf58';
  const GRASS_DEEP = '#7aa54d';
  const GRASS_DRY = '#d6b45a';

  const vec2 = (x, y) => `vec2(${x.toFixed(4)}, ${y.toFixed(4)})`;
  const vec3 = (hex) => {
    const c = TI.color(hex); // 已是線性空間
    return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
  };

  /**
   * 草地上色 shader。岸線與步道的距離函數由 LAYOUT 產生，與 Terrain.waterDistance / pathDistance 是同一條公式。
   * 逐像素計算、以 fwidth 抗鋸齒，所以不論縮放到多近，色塊邊緣都像剪紙一樣俐落。
   */
  function landPaint() {
    const { pond, stream, path, pathWidth } = LAYOUT;
    const minor = Math.min(pond.rx, pond.rz).toFixed(4);
    const legs = path.slice(1).map((q, i) => `d = min(d, tiSegment(p, ${vec2(path[i].x, path[i].z)}, ${vec2(q.x, q.z)}));`);
    return {
      id: 'land',
      glsl: /* glsl */ `
        float tiHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tiNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tiHash(i), tiHash(i + vec2(1.0, 0.0)), f.x), mix(tiHash(i + vec2(0.0, 1.0)), tiHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float tiFbm(vec2 p) { return tiNoise(p) * 0.57 + tiNoise(p * 2.03 + 17.1) * 0.28 + tiNoise(p * 4.1 + 9.7) * 0.15; }
        float tiEdge(float x) { float w = max(fwidth(x), 1e-4); return smoothstep(-w, w, x); }
        float tiSegment(vec2 p, vec2 a, vec2 b) {
          vec2 d = b - a;
          return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
        }
        float tiWater(vec2 p) {
          vec2 d = p - ${vec2(pond.x, pond.z)};
          vec2 axis = ${vec2(Math.cos(pond.rot), Math.sin(pond.rot))};
          float ellipse = (length(vec2(dot(d, axis), dot(d, vec2(-axis.y, axis.x))) / ${vec2(pond.rx, pond.rz)}) - 1.0) * ${minor};
          float flow = tiSegment(p, ${vec2(stream.ax, stream.az)}, ${vec2(stream.bx, stream.bz)}) - ${stream.w.toFixed(4)};
          float h = clamp(0.5 + 0.5 * (flow - ellipse) / 0.7, 0.0, 1.0);
          return mix(flow, ellipse, h) - 0.7 * h * (1.0 - h);
        }
        float tiPath(vec2 p) {
          float d = 1e3;
          ${legs.join('\n          ')}
          return d - ${pathWidth.toFixed(4)};
        }
        vec3 tiPaint(vec3 local) {
          vec2 p = local.xz;
          float wobble = tiFbm(p * 1.6) - 0.5;
          // 兩階草色，亮部再撒一點深色筆觸
          vec3 c = mix(${vec3(GRASS_DEEP)}, ${vec3(GRASS_LIGHT)}, tiEdge(tiFbm(p * 0.24 + 3.0) + wobble * 0.05 - 0.45));
          c = mix(c, c * 0.86, tiEdge(tiNoise(p * vec2(5.2, 3.6)) - 0.86));
          c = mix(c, ${vec3(GRASS_DRY)}, 0.62 * tiEdge(tiFbm(p * 0.38 + 21.0) + wobble * 0.05 - 0.63));
          // 步道：沙土色 + 內側淺色
          float path = tiPath(p) + wobble * 0.22;
          c = mix(c, ${vec3('#c9ab78')}, tiEdge(0.09 - path));
          c = mix(c, ${vec3('#e6d4aa')}, tiEdge(-path));
          c = mix(c, ${vec3('#cdb488')}, tiEdge(-path - 0.02) * tiEdge(tiNoise(p * 7.0) - 0.8));
          // 岸邊沙灘
          float water = tiWater(p) + wobble * 0.16;
          c = mix(c, ${vec3('#c9ab78')}, tiEdge(0.46 - water));
          c = mix(c, ${vec3('#ecdcb2')}, tiEdge(0.38 - water));
          c = mix(c, ${vec3('#a9b79a')}, tiEdge(0.1 - water));
          // 懸垂草皮越往下越深
          return c * mix(vec3(1.0), vec3(0.52, 0.72, 0.62), smoothstep(-0.42, -0.95, local.y));
        }`,
    };
  }

  class Island {
    constructor(ctx) {
      this.ctx = ctx;
      this.group = new THREE.Group();
      this.group.name = 'Island';
      this.satellites = [];

      this.group.add(this._createLand(), this._createRock(), this._createStonework());
      this._createWater();
      this._createSatellites();
      this._createDebris();
    }

    /* ---------------------------------------------------------------- 草地 */

    _createLand() {
      const b = new TI.GeometryBuilder(3);
      const RINGS = 50;
      const SEGMENTS = 196;
      const pos = [0, Terrain.heightAt(0, 0), 0];
      const idx = [];
      for (let r = 1; r <= RINGS; r++) {
        for (let s = 0; s < SEGMENTS; s++) {
          const theta = (s / SEGMENTS) * TAU;
          const d = (r / RINGS) * Terrain.radiusAt(theta);
          const x = Math.cos(theta) * d;
          const z = Math.sin(theta) * d;
          pos.push(x, Terrain.heightAt(x, z), z);
        }
      }
      for (let s = 0; s < SEGMENTS; s++) {
        const n = (s + 1) % SEGMENTS;
        idx.push(0, 1 + n, 1 + s);
        for (let r = 0; r < RINGS - 1; r++) {
          const a = 1 + r * SEGMENTS + s;
          const c = 1 + r * SEGMENTS + n;
          idx.push(a, c, a + SEGMENTS, c, c + SEGMENTS, a + SEGMENTS);
        }
      }
      const land = new THREE.BufferGeometry();
      land.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      land.setIndex(idx);
      land.computeVertexNormals();
      // 頂點色只提供給描邊；草地本身由 landPaint() 逐像素上色
      b.add(land, { flat: false, color: GRASS_DEEP });

      // 懸垂草皮：沿著邊緣包一圈，下緣做成波浪狀，遮住草地與岩壁的接縫
      const skirtPos = [];
      const skirtIdx = [];
      const profile = [[0, 0, 0], [0.2, -0.2, 0], [0.17, -0.5, 0.35], [-0.06, -0.62, 1], [-0.4, -0.5, 0.4]];
      for (let s = 0; s < SEGMENTS; s++) {
        const theta = (s / SEGMENTS) * TAU;
        const R = Terrain.radiusAt(theta);
        const y = Terrain.heightAt(Math.cos(theta) * R, Math.sin(theta) * R);
        const drip = 0.34 * Math.abs(Math.sin(theta * 21)) + 0.42 * fbm2(theta * 5.5, 3.3);
        for (const [out, dy, k] of profile) {
          skirtPos.push(Math.cos(theta) * (R + out), y + dy - drip * k, Math.sin(theta) * (R + out));
        }
      }
      const P = profile.length;
      for (let s = 0; s < SEGMENTS; s++) {
        const a = s * P;
        const c = ((s + 1) % SEGMENTS) * P;
        for (let i = 0; i < P - 1; i++) skirtIdx.push(a + i, c + i, a + i + 1, c + i, c + i + 1, a + i + 1);
      }
      const skirt = new THREE.BufferGeometry();
      skirt.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
      skirt.setIndex(skirtIdx);
      skirt.computeVertexNormals();
      b.add(skirt, { flat: false, color: GRASS_DEEP });
      return this.ctx.toon.mesh(b, { name: 'Land', cast: false, paint: landPaint() });
    }

    /* ---------------------------------------------------------------- 岩錐 */

    _createRock() {
      const b = new TI.GeometryBuilder(11);
      const rnd = createRandom(31);
      const SEGMENTS = 46;
      // [深度, 半徑比例, 粗糙度]
      const rings = [
        [-0.35, 0.985, 0.0], [-1.1, 0.97, 0.03], [-2.1, 0.86, 0.09], [-3.1, 0.78, 0.09], [-4.3, 0.62, 0.13],
        [-5.4, 0.52, 0.13], [-6.7, 0.36, 0.17], [-8.0, 0.24, 0.18], [-9.4, 0.12, 0.2], [-10.9, 0.02, 0.1],
      ];
      const pos = [];
      const idx = [];
      rings.forEach(([y, k, rough], r) => {
        for (let s = 0; s < SEGMENTS; s++) {
          const theta = ((s + (r % 2) * 0.5) / SEGMENTS) * TAU;
          const lobe = fbm2(Math.cos(theta) * 1.7 + 5, Math.sin(theta) * 1.7 + r * 0.55) - 0.5;
          const R = Terrain.radiusAt(theta) * (k + lobe * rough * 3.2 + rnd.range(-0.5, 0.5) * rough * 0.7);
          const px = Math.cos(theta) * R;
          const pz = Math.sin(theta) * R;
          // 最上圈緊貼草地下緣，低窪處才不會有岩石從草皮戳出來
          const yy = r === 0 ? Terrain.heightAt(px, pz) - 0.32 : y + rnd.range(-0.3, 0.3) + lobe * 1.4 * clamp(r / 3);
          pos.push(px, yy, pz);
        }
      });
      for (let r = 0; r < rings.length - 1; r++) {
        for (let s = 0; s < SEGMENTS; s++) {
          const n = (s + 1) % SEGMENTS;
          const a = r * SEGMENTS + s;
          const c = r * SEGMENTS + n;
          const d = a + SEGMENTS;
          const e = c + SEGMENTS;
          if (r % 2) idx.push(a, c, e, a, e, d);
          else idx.push(a, c, d, c, e, d);
        }
      }
      const rock = new THREE.BufferGeometry();
      rock.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      rock.setIndex(idx);

      // 地層配色：表土 → 赭石 → 暖灰 → 藍紫，越深越冷，與雲海銜接
      const strata = [[-0.9, '#9a6242'], [-1.9, '#c08555'], [-3.0, '#a4725c'], [-4.6, '#8d6f7d'], [-6.6, '#75678f'], [-99, '#5d5a8c']];
      const colorAt = (x, y, z) => {
        const wobble = (fbm2(x * 0.5 + 40, z * 0.5) - 0.5) * 1.1;
        for (const [limit, hex] of strata) if (y + wobble > limit) return hex;
        return strata[strata.length - 1][1];
      };
      b.add(rock, { color: colorAt, jitter: 0.14 });

      // 倒掛的石筍，讓島底輪廓更有層次
      for (let i = 0; i < 13; i++) {
        const theta = (i / 13) * TAU + rnd.range(-0.2, 0.2);
        const d = rnd.range(2.6, 7.4);
        const h = rnd.range(2.2, 4.6) * (1.15 - d / 11);
        const w = rnd.range(0.55, 1.15);
        const y = lerp(-6.6, -2.6, d / 7.4);
        b.within({ at: [Math.cos(theta) * d, y, Math.sin(theta) * d], rot: [Math.PI, rnd() * TAU, 0] }, () => {
          b.add(new THREE.ConeGeometry(w, h, 6, 2), { color: (x, yy) => colorAt(x, y - yy, 0), jitter: 0.16 });
        });
      }
      return this.ctx.toon.mesh(b, { name: 'Rock', haze: true, cast: false });
    }

    /* ---------------------------------------------------------------- 石作：廣場、階梯、石板路、池畔石 */

    _createStonework() {
      const b = new TI.GeometryBuilder(23);
      const rnd = createRandom(61);
      const { tower, plaza, path } = LAYOUT;

      b.within({ at: [tower.x, 0, tower.z] }, () => {
        const disc = (r, y, h, color) => b.add(new THREE.CylinderGeometry(r, r + 0.06, h, 48), { at: [0, y, 0], color });
        disc(plaza.r, plaza.h * 0.5 - 0.1, plaza.h + 0.2, '#b9a895');
        disc(plaza.r - 0.12, plaza.h + 0.02, 0.05, '#efe3cf');
        disc(plaza.r - 0.62, plaza.h + 0.035, 0.05, '#d9a78a');
        disc(plaza.r - 0.78, plaza.h + 0.05, 0.05, '#f3e8d6');
        // 放射狀鋪面
        for (let i = 0; i < 16; i++) {
          b.within({ rot: [0, (i / 16) * TAU, 0] }, () => {
            b.add(new THREE.BoxGeometry(0.07, 0.02, 1.0), { at: [0, plaza.h + 0.085, plaza.r - 1.3], color: '#d9a78a' });
          });
        }
        // 正面階梯
        for (let i = 0; i < 3; i++) {
          b.add(new THREE.BoxGeometry(1.7 - i * 0.12, 0.15, 0.42), {
            at: [0.02, 0.1 + i * 0.14, plaza.r + 0.52 - i * 0.3], color: i % 2 ? '#e2d5c2' : '#cfc0ac',
          });
        }
      });

      // 步道起點：眺望雲海的圓形石台
      const lookout = path[0];
      b.within({ at: [lookout.x, Terrain.heightAt(lookout.x, lookout.z), lookout.z] }, () => {
        b.add(new THREE.CylinderGeometry(0.86, 0.92, 0.16, 28), { at: [0, 0.03, 0], color: '#c4b5a2' });
        b.add(new THREE.CylinderGeometry(0.76, 0.76, 0.04, 28), { at: [0, 0.12, 0], color: '#eadfce' });
        b.add(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 28), { at: [0, 0.135, 0], color: '#d9a78a' });
        b.add(new THREE.CylinderGeometry(0.4, 0.4, 0.04, 28), { at: [0, 0.15, 0], color: '#f3e8d6' });
      });

      // 石板路：沿著折線等距鋪設，略帶歪斜
      for (let i = 0; i < path.length - 1; i++) {
        const p = path[i];
        const q = path[i + 1];
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        const heading = Math.atan2(q.x - p.x, q.z - p.z);
        for (let d = 0.25; d < len; d += 0.5) {
          const t = d / len;
          const x = lerp(p.x, q.x, t);
          const z = lerp(p.z, q.z, t);
          if (Math.hypot(x - lookout.x, z - lookout.z) < 1.0 || Math.hypot(x - tower.x, z - tower.z) < plaza.r + 0.75) continue;
          b.add(new THREE.BoxGeometry(rnd.range(0.86, 1.08), 0.1, 0.38), {
            at: [x + rnd.range(-0.06, 0.06), Terrain.heightAt(x, z) + 0.04, z],
            rot: [0, heading + rnd.range(-0.09, 0.09), 0],
            color: rnd.pick(['#e9dfd0', '#d8ccba', '#cbbda9']),
          });
        }
      }

      // 池畔石：沿岸線擲點，只留下剛好落在水邊的位置
      const { pond, stream } = LAYOUT;
      const inlet = (x, z) => segmentDistance(x, z, stream.ax, stream.az, stream.bx, stream.bz) - stream.w; // 溪口與橋下留空
      for (let i = 0; i < 40; i++) {
        const theta = (i / 40) * TAU + rnd.range(-0.06, 0.06);
        for (let r = 1.2; r < 4.2; r += 0.05) {
          const x = pond.x + Math.cos(theta) * r;
          const z = pond.z + Math.sin(theta) * r;
          if (Terrain.waterDistance(x, z) > 0.14) {
            if (rnd() < 0.7 && Terrain.rimRatio(x, z) < 0.93 && r < 3.5 && inlet(x, z) > 0.5) {
              const s = rnd.range(0.16, 0.36);
              b.add(shapes.rock(i, 1), {
                at: [x, Terrain.heightAt(x, z) + s * 0.2, z], rot: [0, rnd() * TAU, 0], scale: [s * 1.2, s * 0.8, s],
                color: rnd.pick(['#a9a3b5', '#8f8ba3', '#c2b9bd']), jitter: 0.1,
              });
            }
            break;
          }
        }
      }
      return this.ctx.toon.mesh(b, { name: 'Stonework' });
    }

    /* ---------------------------------------------------------------- 水 */

    _createWater() {
      const shared = (this.waterUniforms = {
        uTime: { value: 0 },
        uLamp: { value: 0 },
        uWater: { value: new THREE.Color() },
        uFoam: { value: new THREE.Color() },
        uSky: { value: new THREE.Color() },
        uTorii: { value: new THREE.Vector2(LAYOUT.torii.x, LAYOUT.torii.z) },
        uToriiAxis: { value: new THREE.Vector2(Math.cos(LAYOUT.torii.rot), -Math.sin(LAYOUT.torii.rot)) },
      });
      const NOISE = /* glsl */ `
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`;

      // --- 水面：規則網格 + 每頂點的岸線距離，陸地下的三角形直接剔除 ---
      const N = 64;
      const x0 = -9.9;
      const z0 = 1.7;
      const size = 8.9;
      const pos = [];
      const shore = [];
      const idx = [];
      for (let j = 0; j <= N; j++) {
        for (let i = 0; i <= N; i++) {
          const x = x0 + (i / N) * size;
          const z = z0 + (j / N) * size;
          pos.push(x, LAYOUT.waterLevel, z);
          shore.push(Terrain.waterDistance(x, z), Terrain.rimRatio(x, z));
        }
      }
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const a = j * (N + 1) + i;
          const quad = [a, a + 1, a + N + 1, a + N + 2];
          if (quad.every((k) => shore[k * 2] > 0.3) || quad.every((k) => shore[k * 2 + 1] > 1.01)) continue;
          idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2);
        }
      }
      const surface = new THREE.BufferGeometry();
      surface.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      surface.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 2));
      surface.setIndex(idx);
      const water = new THREE.Mesh(surface, new THREE.ShaderMaterial({
        name: 'Water',
        uniforms: shared,
        vertexShader: /* glsl */ `
          attribute vec2 aShore;
          varying vec2 vShore;
          varying vec2 vXZ;
          void main() {
            vShore = aShore;
            vXZ = position.xz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime, uLamp;
          uniform vec3 uWater, uFoam, uSky;
          uniform vec2 uTorii, uToriiAxis;
          varying vec2 vShore;
          varying vec2 vXZ;
          ${NOISE}
          void main() {
            float d = vShore.x;
            // 越靠近島緣裁得越緊，溪口的水面才不會攤到草地上
            if (d > mix(0.16, -0.02, smoothstep(0.9, 0.98, vShore.y)) || vShore.y > 1.012) discard;
            float deep = 1.0 - smoothstep(-1.5, 0.0, d);
            vec3 col = mix(uWater * 1.12 + 0.04, mix(uWater * 0.62, uSky * 0.7, 0.35), deep);
            // 天光色塊：慢速流動的雜訊取門檻，得到手繪感的水紋
            float n = vnoise(vXZ * 1.5 + vec2(uTime * 0.22, -uTime * 0.3)) * 0.62
                    + vnoise(vXZ * 3.7 - vec2(uTime * 0.34, uTime * 0.12)) * 0.38;
            col = mix(col, uSky, 0.42 * smoothstep(0.55, 0.6, n));
            col = mix(col, uFoam, 0.55 * smoothstep(0.73, 0.76, n));
            // 鳥居兩根柱腳的同心漣漪
            vec2 q = vXZ - uTorii;
            float legs = min(length(q - uToriiAxis * 0.98), length(q + uToriiAxis * 0.98));
            float wave = sin(legs * 13.0 - uTime * 3.2);
            col = mix(col, uFoam, smoothstep(0.72, 0.9, wave) * (1.0 - smoothstep(0.25, 0.95, legs)) * 0.75);
            // 岸邊泡沫：一條實線 + 一道緩緩推送的細線
            float wob = 0.05 * sin(vXZ.x * 5.0 + uTime * 1.4) + 0.05 * sin(vXZ.y * 6.3 - uTime * 1.1);
            float edge = d + wob;
            float push = 0.34 + 0.07 * sin(uTime * 0.9);
            col = mix(col, uFoam, smoothstep(-0.05, -0.02, edge));
            col = mix(col, uFoam, 0.7 * (1.0 - smoothstep(0.012, 0.04, abs(edge + push))));
            // 夜裡石燈籠在水面拉出的暖色倒影
            float streak = exp(-1.1 * length(q * vec2(1.0, 0.62))) * (0.45 + 0.55 * vnoise(vec2(q.x * 3.0, q.y * 9.0 - uTime * 0.9)));
            col += vec3(1.0, 0.42, 0.16) * streak * uLamp * 1.15;
            gl_FragColor = vec4(col, 1.0);
          }`,
      }));
      water.name = 'Water';

      // --- 瀑布：先找出溪流與島緣的交點，再往外、往下彎出一條水帶 ---
      const s = LAYOUT.stream;
      const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      const dir = { x: (s.bx - s.ax) / len, z: (s.bz - s.az) / len };
      let reach = 0;
      while (Terrain.rimRatio(s.ax + dir.x * reach, s.az + dir.z * reach) < 1.0) reach += 0.02;
      const lip = { x: s.ax + dir.x * reach, z: s.az + dir.z * reach };

      const fall = new THREE.PlaneGeometry(1, 1, 8, 22);
      const p = fall.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const across = p.getX(i);
        const v = 0.5 - p.getY(i); // 0 = 瀑布口、1 = 底部
        const width = lerp(s.w * 1.75, 2.1, smoothstep(0, 1, v));
        const out = -0.22 + 1.05 * (1 - Math.exp(-v * 7)) + Math.cos(across * Math.PI) * 0.16;
        const y = LAYOUT.waterLevel + 0.03 - 9.3 * Math.pow(Math.max(0, v - 0.035), 1.22);
        p.setXYZ(i, lip.x + dir.x * out - dir.z * across * width, y, lip.z + dir.z * out + dir.x * across * width);
      }
      const waterfall = new THREE.Mesh(fall, new THREE.ShaderMaterial({
        name: 'Waterfall',
        uniforms: shared,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = vec2(uv.x, 1.0 - uv.y);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uWater, uFoam, uSky;
          varying vec2 vUv;
          ${NOISE}
          void main() {
            float flow = vUv.y * 4.2 - uTime * 1.15;
            float n = vnoise(vec2(vUv.x * 9.0, flow * 1.5)) * 0.6 + vnoise(vec2(vUv.x * 20.0 + 5.0, flow * 2.7)) * 0.4;
            vec3 col = mix(uWater * 1.08, uSky, 0.35);
            col = mix(col, uFoam, 0.55 * smoothstep(0.42, 0.46, n));
            col = mix(col, uFoam, smoothstep(0.6, 0.64, n));
            col = mix(uFoam, col, smoothstep(0.02, 0.07, vUv.y)); // 瀑布口的白色水簾邊
            float side = smoothstep(0.0, 0.1, vUv.x + (n - 0.5) * 0.12) * smoothstep(0.0, 0.1, 1.0 - vUv.x + (n - 0.5) * 0.12);
            float tail = 1.0 - smoothstep(0.5, 0.98, vUv.y + (n - 0.5) * 0.35);
            gl_FragColor = vec4(col, side * tail * 0.96);
          }`,
      }));
      waterfall.name = 'Waterfall';
      this.group.add(water, waterfall);
    }

    /* ---------------------------------------------------------------- 衛星小島 */

    _createSatellites() {
      const { toon, flora } = this.ctx;
      const specs = [
        { at: [14.6, -1.9, 5.2], r: 1.7, seed: 5, plant: (b, y) => flora.maple(b, [0.25, y, -0.1], 0.86, 'crimson', 401) },
        { at: [-14.6, 1.6, -2.6], r: 1.45, seed: 8, plant: (b, y) => flora.pine(b, [-0.1, y, 0], 0.9, 402) },
        { at: [11.6, 4.6, -9.6], r: 1.2, seed: 13, plant: (b, y) => flora.maple(b, [0, y, 0], 0.7, 'ginkgo', 403) },
      ];
      specs.forEach((spec, i) => {
        const b = new TI.GeometryBuilder(spec.seed);
        const rnd = createRandom(spec.seed * 7);
        const top = new THREE.CylinderGeometry(spec.r, spec.r * 1.03, 0.34, 18);
        b.add(top, { color: GRASS_LIGHT, at: [0, -0.17, 0] });
        const cone = new THREE.ConeGeometry(spec.r * 0.98, spec.r * 2.2, 9, 4);
        const p = cone.getAttribute('position');
        for (let k = 0; k < p.count; k++) {
          const n = 1 + 0.2 * Math.sin(p.getX(k) * 5 + spec.seed) * Math.sin(p.getZ(k) * 4 + p.getY(k) * 3);
          p.setXYZ(k, p.getX(k) * n, p.getY(k), p.getZ(k) * n);
        }
        b.add(cone, {
          at: [0, -0.3 - spec.r * 1.1, 0], rot: [Math.PI, 0, 0], jitter: 0.16,
          color: (x, y) => (y < -spec.r * 0.55 ? '#b57f55' : y < spec.r * 0.2 ? '#8d6f7d' : '#6a628f'),
        });
        for (let k = 0; k < 4; k++) {
          const a = rnd() * TAU;
          const d = spec.r * rnd.range(0.5, 0.85);
          b.add(shapes.rock(k + spec.seed, 1), { at: [Math.cos(a) * d, 0.05, Math.sin(a) * d], scale: rnd.range(0.1, 0.2), color: '#a9a3b5' });
        }
        spec.plant(b, 0);
        const mesh = toon.mesh(b, { name: 'Satellite' + i });
        mesh.position.set(...spec.at);
        this.group.add(mesh);
        this.satellites.push({ mesh, y: spec.at[1], phase: i * 2.1, speed: 0.7 + i * 0.13 });
      });
    }

    /** 漂浮碎岩：InstancedMesh，一次 draw call */
    _createDebris() {
      const rnd = createRandom(97);
      const b = new TI.GeometryBuilder(97);
      b.add(shapes.rock(2.2, 1, 0.42), { color: (x, y) => (y > 0.25 ? '#b98a62' : y > -0.35 ? '#8d6f7d' : '#6a628f'), jitter: 0.12 });
      this.debris = [];
      for (let i = 0; i < 16; i++) {
        const angle = (i / 16) * TAU + rnd.range(-0.15, 0.15);
        this.debris.push({
          angle, radius: rnd.range(8.2, 14.2), y: rnd.range(-8.5, -2.6), size: rnd.range(0.16, 0.52),
          spin: rnd.range(-0.3, 0.3), phase: rnd() * TAU,
        });
      }
      this.debrisMesh = this.ctx.toon.mesh(b, { name: 'Debris', instances: this.debris.length, haze: true, cast: false });
      this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(this.debrisMesh);
      this._m = new THREE.Matrix4();
      this._p = new THREE.Vector3();
      this._q = new THREE.Quaternion();
      this._e = new THREE.Euler();
      this._s = new THREE.Vector3();
    }

    /* ---------------------------------------------------------------- 更新 */

    update({ time, cycle }) {
      // 整座島的漂浮：兩個不成比例的正弦相加，週期長且不機械
      this.group.position.y = Math.sin(time * 0.85) * 0.26 + Math.sin(time * 0.37 + 1.0) * 0.12;
      this.group.rotation.x = Math.sin(time * 0.46) * 0.008;
      this.group.rotation.z = Math.cos(time * 0.39) * 0.01;

      for (const s of this.satellites) {
        s.mesh.position.y = s.y + Math.sin(time * s.speed + s.phase) * 0.34;
        s.mesh.rotation.y = Math.sin(time * 0.2 + s.phase) * 0.12;
      }
      for (let i = 0; i < this.debris.length; i++) {
        const d = this.debris[i];
        const a = d.angle + time * 0.012;
        this._p.set(Math.cos(a) * d.radius, d.y + Math.sin(time * 0.8 + d.phase) * 0.3, Math.sin(a) * d.radius);
        this._q.setFromEuler(this._e.set(d.phase + time * d.spin * 0.5, time * d.spin, 0));
        this._s.set(d.size, d.size * 0.8, d.size);
        this.debrisMesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
      }
      this.debrisMesh.instanceMatrix.needsUpdate = true;

      const w = this.waterUniforms;
      w.uTime.value = time;
      w.uLamp.value = cycle.lamp;
      w.uWater.value.copy(cycle.palette.water);
      w.uFoam.value.copy(cycle.palette.cloudLit);
      w.uSky.value.copy(cycle.palette.upper);
    }
  }

  TI.Island = Island;
})(window.TI);
