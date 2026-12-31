/**
 * leaves.js — 風與楓葉
 * ---------------------------------------------------------------------------
 * Wind             全域風場：樹木搖擺、落葉漂移、環境音效共用同一陣風
 * MapleLeafSystem  楓葉粒子系統（固定容量物件池 + InstancedMesh）
 */
(function (TI) {
  'use strict';

  const { TAU, lerp, smoothstep, damp, createRandom } = TI.math;
  const { Terrain, LAYOUT } = TI;

  /* ------------------------------------------------------------------ 風 */

  class Wind {
    constructor() {
      this.vector = new THREE.Vector3(0.5, 0, 0.2);
      /** 給植栽 shader 的搖擺量（世界單位） */
      this.sway = new THREE.Vector3();
      this.strength = 0.6;
      /** 陣風強度 0..1，由使用者觸發後指數衰減 */
      this.gust = 0;
    }

    blow() {
      this.gust = 1;
    }

    update(dt, time) {
      this.gust = damp(this.gust, 0, 0.75, dt);
      // 三個不成比例的頻率疊加：聽起來像呼吸，卻不會讓人察覺重複
      this.strength = 0.62 + 0.24 * Math.sin(time * 0.43) + 0.16 * Math.sin(time * 1.07 + 1.3) + this.gust * 1.9;
      const heading = 0.5 + 0.55 * Math.sin(time * 0.071);
      this.vector.set(Math.cos(heading) * this.strength, 0, Math.sin(heading) * this.strength);
      this.sway.copy(this.vector).multiplyScalar(0.13);
    }
  }

  /* ------------------------------------------------------------------ 楓葉 */

  const FREE = 0; // 在池中待命
  const FALLING = 1; // 空中飄落
  const RESTING = 2; // 停在地面
  const FLOATING = 3; // 浮在池塘上，順流而下
  const FADING = 4; // 縮小淡出，準備回收

  const LEAF_COLORS = ['#f23a34', '#ff5a2e', '#ff7f32', '#ffa63a', '#d92c3f', '#ffcf52', '#ff6a3c', '#e8452e'];
  const KILL_Y = -13.5;
  const KILL_RADIUS = 33;

  /**
   * 記憶體策略：所有狀態都是一次配置好的 TypedArray（Structure of Arrays），
   * 執行期間沒有任何 new，GC 不會介入；葉片死亡只是把 slot 編號推回 free 堆疊。
   * 渲染策略：一個 InstancedMesh，上千片葉子 = 1 個 draw call。
   */
  class MapleLeafSystem {
    /**
     * @param {object} ctx
     * @param {object[]} crowns 樹冠清單（Flora.crowns），部分葉子從這裡飄下
     * @param {THREE.Object3D} island 落在地上的葉子要跟著島一起浮動
     */
    constructor(ctx, crowns, island, capacity = 1500) {
      this.capacity = capacity;
      this.crowns = crowns;
      this.island = island;
      this.sizeBoost = 1;
      this._rnd = createRandom(20241123);

      const f32 = () => new Float32Array(capacity);
      this.x = f32(); this.y = f32(); this.z = f32();
      this.vx = f32(); this.vy = f32(); this.vz = f32();
      this.phase = f32(); // 鐘擺相位
      this.omega = f32(); // 鐘擺角速度
      this.dirX = f32(); this.dirZ = f32(); // 擺動方向（水平單位向量）
      this.sway = f32(); // 擺動速度振幅
      this.tilt = f32(); // 最大傾角
      this.fall = f32(); // 終端落速
      this.yaw = f32(); this.spin = f32(); // 自轉
      this.tumble = f32(); // 翻滾角速度（0 = 只搖不翻）
      this.size = f32();
      this.timer = f32();
      this.state = new Uint8Array(capacity);

      this.free = new Int32Array(capacity);
      this.freeCount = 0;
      this.active = 0;
      this.resting = 0;
      this.target = 0;

      const material = ctx.toon.material({ doubleSide: true, vertexColors: false, leaf: true, instanced: true });
      this.mesh = new THREE.InstancedMesh(TI.shapes.mapleLeaf(), material, capacity);
      this.mesh.name = 'MapleLeaves';
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.frustumCulled = false;
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;
      const color = new THREE.Color();
      const hsl = this._rnd;
      for (let i = 0; i < capacity; i++) {
        color.set(hsl.pick(LEAF_COLORS)).multiplyScalar(hsl.range(0.85, 1.12));
        this.mesh.setColorAt(i, color);
      }
      this.mesh.instanceMatrix.array.fill(0); // 全部 slot 先縮成 0，看不見

      const s = LAYOUT.stream;
      const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      this._streamX = (s.bx - s.ax) / len;
      this._streamZ = (s.bz - s.az) / len;
    }

    /* ---------------------------------------------------------------- 物件池 */

    /** 設定目標數量（由畫質等級決定）。超出目標的 slot 自然死亡後就不再取用 */
    setTarget(count) {
      const next = Math.min(this.capacity, Math.round(count));
      if (next === this.target) return;
      this.target = next;
      this.freeCount = 0;
      for (let i = next - 1; i >= 0; i--) if (this.state[i] === FREE) this.free[this.freeCount++] = i;
    }

    _acquire() {
      if (this.freeCount === 0) return -1;
      this.active++;
      return this.free[--this.freeCount];
    }

    _release(i) {
      this.state[i] = FREE;
      this.active--;
      if (i < this.target) this.free[this.freeCount++] = i;
      this.mesh.instanceMatrix.array.fill(0, i * 16, i * 16 + 16);
    }

    /** 開場先把天空填滿，避免第一秒空蕩蕩 */
    prewarm() {
      while (this.active < this.target) {
        const i = this._acquire();
        if (i < 0) break;
        this._spawn(i, true);
      }
    }

    _spawn(i, anywhere) {
      const r = this._rnd;
      const fromTree = !anywhere && r() < 0.32 && this.crowns.length > 0;
      if (fromTree) {
        const c = r.pick(this.crowns);
        const a = r() * TAU;
        const h = r.range(-0.2, 0.9);
        const k = Math.sqrt(1 - h * h) * c.r;
        this.x[i] = c.x + Math.cos(a) * k;
        this.y[i] = c.y + h * c.r + this.island.position.y;
        this.z[i] = c.z + Math.sin(a) * k;
      } else {
        const a = r() * TAU;
        const d = r() < 0.8 ? Math.sqrt(r()) * 17 : r.range(17, 28);
        this.x[i] = Math.cos(a) * d;
        this.z[i] = Math.sin(a) * d;
        this.y[i] = anywhere ? r.range(-11, 16) : r.range(11, 17);
      }
      this.vx[i] = this.vz[i] = 0;
      this.vy[i] = -0.5;
      this.phase[i] = r() * TAU;
      this.omega[i] = r.range(1.5, 2.7);
      const dir = r() * TAU;
      this.dirX[i] = Math.cos(dir);
      this.dirZ[i] = Math.sin(dir);
      this.sway[i] = r.range(0.6, 1.5);
      this.tilt[i] = r.range(0.55, 1.15);
      this.fall[i] = r.range(0.8, 1.45);
      this.yaw[i] = r() * TAU;
      this.spin[i] = r.range(-1.3, 1.3);
      this.tumble[i] = r() < 0.28 ? r.range(1.4, 3.0) * (r() < 0.5 ? -1 : 1) : 0;
      this.size[i] = r.range(0.2, 0.36);
      this.timer[i] = 0;
      this.state[i] = FALLING;
    }

    /** 一陣強風：把停在地上的葉子重新捲上天 */
    gust() {
      const r = this._rnd;
      for (let i = 0; i < this.capacity; i++) {
        if (this.state[i] !== RESTING || r() > 0.85) continue;
        this.y[i] += this.island.position.y + 0.1;
        this.vy[i] = r.range(2.2, 5.2);
        this.state[i] = FALLING;
      }
    }

    /* ---------------------------------------------------------------- 模擬 */

    update({ dt, time, wind }) {
      // 每幀限量補充，避免切換畫質時瞬間冒出一大片
      for (let n = 0; n < 14 && this.active < this.target; n++) {
        const i = this._acquire();
        if (i < 0) break;
        this._spawn(i, false);
      }

      const bob = this.island.position.y;
      const wx = wind.vector.x;
      const wz = wind.vector.z;
      const swirl = 0.42 + wind.gust * 3.2; // 繞著鐵塔的環流，陣風時加劇
      const lift = wind.gust * 2.4;
      const follow = 1 - Math.exp(-3.2 * dt); // 空氣阻力：速度趨近目標的比例
      let high = 0;
      let resting = 0;

      for (let i = 0; i < this.capacity; i++) {
        const state = this.state[i];
        if (state === FREE) continue;
        let scale = this.size[i] * this.sizeBoost;
        let angle = 0;
        let py = this.y[i];

        if (state === FALLING) {
          /* --- 落葉運動模型 -------------------------------------------------
           * 真實落葉是「擺動 + 升力」的耦合：滑到兩端時葉面立起、幾乎停住，
           * 掃過中央時葉面放平、速度最快。以單一鐘擺相位 φ 同時驅動三件事：
           *   水平速度  ∝ cos φ            （左右擺動）
           *   傾角      ∝ sin φ            （兩端翹起）
           *   下墜速度  ∝ 0.5 + 0.8 cos²φ  （中央快、兩端慢）
           * 再疊上風、繞塔環流與以位置為相位的小亂流，就不會整齊劃一。        */
          const phi = (this.phase[i] += this.omega[i] * dt);
          const c = Math.cos(phi);
          const s = Math.sin(phi);
          const x = this.x[i];
          const z = this.z[i];
          const r = Math.sqrt(x * x + z * z) + 1e-3;
          const orbit = (swirl * Math.min(1, r / 5)) / (1 + r * 0.04);
          const eddy = 0.32 * Math.sin(x * 0.55 + time * 0.8 + py * 0.3);
          const tx = wx * 0.62 + this.dirX[i] * this.sway[i] * c - (z / r) * orbit + eddy;
          const tz = wz * 0.62 + this.dirZ[i] * this.sway[i] * c + (x / r) * orbit + eddy * 0.6;
          const ty = -this.fall[i] * (0.5 + 0.8 * c * c) + lift * (0.4 + 0.6 * s * s);
          this.vx[i] += (tx - this.vx[i]) * follow;
          this.vz[i] += (tz - this.vz[i]) * follow;
          this.vy[i] += (ty - this.vy[i]) * follow;
          this.x[i] = x + this.vx[i] * dt;
          this.z[i] = z + this.vz[i] * dt;
          py = this.y[i] = py + this.vy[i] * dt;
          this.yaw[i] += this.spin[i] * dt;
          angle = this.tumble[i] !== 0 ? phi * this.tumble[i] * 0.55 : this.tilt[i] * s;

          if (py < KILL_Y || r > KILL_RADIUS) {
            this._release(i);
            continue;
          }
          // 落地判定只在接近島面時才計算地形高度
          if (py < 1.6 + bob && py > -1.2 && this.vy[i] < 0 && r < 12.6) this._tryLand(i, bob);
        } else {
          // 地上的座標是「島嶼座標」，畫面上要補上島的浮動
          py += bob;
          angle = 0.12;
          if (state === FLOATING) {
            this._drift(i, dt, bob);
            angle = 0.08 * Math.sin(time * 1.6 + this.phase[i]);
          } else if (state === RESTING) {
            resting++;
            this.timer[i] -= dt;
            if (this.timer[i] <= 0) {
              this.state[i] = FADING;
              this.timer[i] = 0.8;
            }
          } else {
            this.timer[i] -= dt;
            scale *= smoothstep(0, 0.8, this.timer[i]);
            if (this.timer[i] <= 0) {
              this._release(i);
              continue;
            }
          }
        }
        this._writeMatrix(i, py, angle, scale);
        high = i + 1;
      }

      this.resting = resting;
      this.mesh.count = high; // 只畫到最後一個使用中的 slot
      this.mesh.instanceMatrix.needsUpdate = true;
    }

    _tryLand(i, bob) {
      const x = this.x[i];
      const z = this.z[i];
      if (!Terrain.isLand(x, z)) return;
      const onWater = Terrain.waterDistance(x, z) < 0.02;
      const ground = onWater ? LAYOUT.waterLevel : Terrain.heightAt(x, z);
      if (this.y[i] - bob > ground + 0.06) return;
      this.y[i] = ground + (onWater ? 0.03 : 0.06);
      this.state[i] = onWater ? FLOATING : RESTING;
      this.timer[i] = this._rnd.range(2.5, 7.5);
      this.vx[i] = this.vz[i] = 0;
    }

    /** 水面漂流：先被吸往溪口，再順流而下，最後隨瀑布落下 */
    _drift(i, dt, bob) {
      const s = LAYOUT.stream;
      const x = this.x[i];
      const z = this.z[i];
      const along = (x - s.ax) * this._streamX + (z - s.az) * this._streamZ;
      let tx = this._streamX * 0.55;
      let tz = this._streamZ * 0.55;
      if (along < 0) {
        const dx = s.ax - x;
        const dz = s.az - z;
        const d = Math.hypot(dx, dz) + 1e-3;
        tx = (dx / d) * 0.32;
        tz = (dz / d) * 0.32;
      }
      const k = 1 - Math.exp(-1.5 * dt);
      this.vx[i] = lerp(this.vx[i], tx, k);
      this.vz[i] = lerp(this.vz[i], tz, k);
      this.x[i] += this.vx[i] * dt;
      this.z[i] += this.vz[i] * dt;
      this.yaw[i] += this.spin[i] * 0.4 * dt;
      if (Terrain.rimRatio(this.x[i], this.z[i]) > 1.02) {
        this.state[i] = FALLING;
        this.y[i] += bob; // 離開水面後改用世界座標，補上島的浮動才不會跳一下
        this.vy[i] = -2.4;
      } else if (Terrain.waterDistance(this.x[i], this.z[i]) > 0.12) {
        this.state[i] = RESTING; // 被沖上岸
        this.timer[i] = 2;
      }
    }

    /**
     * 直接把「繞水平軸 k 傾斜 angle × 繞 Y 自轉 yaw × 縮放」寫進 instanceMatrix，
     * 省去 Quaternion / Matrix4 的中介計算（Rodrigues 公式，k.y = 0 因此可大幅化簡）。
     */
    _writeMatrix(i, py, angle, scale) {
      const m = this.mesh.instanceMatrix.array;
      const o = i * 16;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const kx = -this.dirZ[i]; // 傾斜軸 = 擺動方向 × 上方
      const kz = this.dirX[i];
      const t = 1 - c;
      const r00 = c + kx * kx * t;
      const r01 = -kz * s;
      const r02 = kx * kz * t;
      const r10 = kz * s;
      const r12 = -kx * s;
      const r21 = kx * s;
      const r22 = c + kz * kz * t;
      const cy = Math.cos(this.yaw[i]) * scale;
      const sy = Math.sin(this.yaw[i]) * scale;
      m[o] = r00 * cy - r02 * sy;
      m[o + 1] = r10 * cy - r12 * sy;
      m[o + 2] = r02 * cy - r22 * sy;
      m[o + 3] = 0;
      m[o + 4] = r01 * scale;
      m[o + 5] = c * scale;
      m[o + 6] = r21 * scale;
      m[o + 7] = 0;
      m[o + 8] = r00 * sy + r02 * cy;
      m[o + 9] = r10 * sy + r12 * cy;
      m[o + 10] = r02 * sy + r22 * cy;
      m[o + 11] = 0;
      m[o + 12] = this.x[i];
      m[o + 13] = py;
      m[o + 14] = this.z[i];
      m[o + 15] = 1;
    }
  }

  TI.Wind = Wind;
  TI.MapleLeafSystem = MapleLeafSystem;
})(window.TI);
