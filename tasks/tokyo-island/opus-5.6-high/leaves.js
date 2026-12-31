'use strict';
/* ==========================================================================
 * leaves.js — 楓葉粒子系統（物件池）
 *
 * - 單一 InstancedMesh：不論幾片葉子都只有 1 個 draw call。
 * - 所有粒子狀態放在建構時一次配置的 TypedArray，執行期不產生任何物件，
 *   GC 不會被觸發，長時間運行記憶體曲線是水平的。
 * - 以 free stack 管理空閒索引：acquire / release 皆為 O(1)。
 * ======================================================================== */

const LEAF_COLORS = [0xe0342b, 0xf2512a, 0xfb7a2c, 0xffa62e, 0xc4242f, 0xffcf4a, 0xee3f3a];

const LEAF_FREE = 0;
const LEAF_FALLING = 1;
const LEAF_RESTING = 2;

class MapleLeafSystem {
  /**
   * @param capacity 物件池大小
   * @param canopies 樹冠位置清單，部分葉片由此飄落
   */
  constructor(materials, capacity, canopies) {
    this.capacity = capacity;
    this.canopies = canopies;
    this.rng = makeRng(1123);
    this.time = 0;
    this.spawnDebt = 0;
    this.activeCount = 0;

    const f = () => new Float32Array(capacity);
    this.x = f(); this.y = f(); this.z = f();
    this.phase = f();      // 擺盪相位
    this.swingRate = f();  // 擺盪角速度
    this.swingAmp = f();   // 擺盪幅度
    this.swingDir = f();   // 擺盪方向（水平角）
    this.fall = f();       // 終端速度
    this.yaw = f(); this.yawRate = f();
    this.roll = f(); this.rollRate = f();
    this.size = f();
    this.age = f();        // 目前狀態已經過的秒數
    this.fade = f();       // 0..1，出生放大 / 回收縮小
    this.state = new Uint8Array(capacity);

    // free stack：free[0 .. freeTop-1] 為可用索引
    this.free = new Uint16Array(capacity);
    for (let i = 0; i < capacity; i++) this.free[i] = capacity - 1 - i;
    this.freeTop = capacity;

    this.mesh = new THREE.InstancedMesh(
      mapleLeafGeometry(true),
      materials.toon({ leaf: true, side: THREE.DoubleSide }),
      capacity
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceMatrix.array.fill(0); // 全零矩陣 = 退化三角形，等同隱藏
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    const c = new THREE.Color();
    for (let i = 0; i < capacity; i++) this.mesh.setColorAt(i, linearColor(this.rng.pick(LEAF_COLORS), c));

    // 平均壽命約 13 秒：以此推算生成速率，池子會穩定維持在九成滿左右
    this.spawnRate = (capacity * 0.9) / 13;
    this._prewarm();
  }

  /* ---------------------------------------------------------- 物件池操作 */
  _acquire() {
    if (this.freeTop === 0) return -1; // 池已滿 → 直接放棄，數量永遠有上限
    this.activeCount++;
    return this.free[--this.freeTop];
  }

  _release(i) {
    this.state[i] = LEAF_FREE;
    this.free[this.freeTop++] = i;
    this.activeCount--;
    this.mesh.instanceMatrix.array.fill(0, i * 16, i * 16 + 16);
  }

  _spawn() {
    const i = this._acquire();
    if (i < 0) return -1;
    const { rng } = this;
    const a = rng() * TAU;
    if (this.canopies.length && rng() < 0.3) {
      // 從樹冠掉落
      const c = this.canopies[Math.floor(rng() * this.canopies.length)];
      const r = Math.sqrt(rng()) * c.r;
      this.x[i] = c.x + Math.cos(a) * r;
      this.z[i] = c.z + Math.sin(a) * r;
      this.y[i] = c.y - rng() * 0.5;
    } else {
      // 從高空飄入，圓盤均勻分布；補償風的漂移量而略往上風處偏
      const r = Math.sqrt(rng()) * 27;
      this.x[i] = Math.cos(a) * r - 5;
      this.z[i] = Math.sin(a) * r - 1.5;
      this.y[i] = rng.range(15, 25);
    }
    this.phase[i] = rng() * TAU;
    this.swingRate[i] = rng.range(1.5, 2.9);
    this.swingAmp[i] = rng.range(0.9, 2.1);
    this.swingDir[i] = rng() * TAU;
    this.fall[i] = rng.range(1.25, 2.3);
    this.yaw[i] = rng() * TAU;
    this.yawRate[i] = rng.range(-1.6, 1.6);
    this.roll[i] = rng() * TAU;
    // 三成葉片會持續翻滾，其餘只是搖擺，動態才不會整齊劃一
    this.rollRate[i] = rng() < 0.3 ? rng.range(1.5, 3.4) * (rng() < 0.5 ? -1 : 1) : 0;
    this.size[i] = rng.range(0.22, 0.4);
    this.age[i] = 0;
    this.fade[i] = 0;
    this.state[i] = LEAF_FALLING;
    return i;
  }

  /** 開場時就把葉子鋪滿整個垂直空間，避免前十秒空無一物 */
  _prewarm() {
    const n = Math.floor(this.capacity * 0.85);
    for (let k = 0; k < n; k++) {
      const i = this._spawn();
      this.y[i] -= this.rng() * 24;
      this.fade[i] = 1;
      const inside = Math.hypot(this.x[i], this.z[i]) < 14.5;
      if (inside && this.y[i] < 1) this.y[i] = this.rng.range(1, 18);
    }
    this.update(0.0001);
  }

  /* ---------------------------------------------------------- 粒子物理 */
  update(dt) {
    this.time += dt;
    const t = this.time;

    this.spawnDebt = Math.min(this.spawnDebt + this.spawnRate * dt, 20);
    while (this.spawnDebt >= 1) {
      this._spawn();
      this.spawnDebt -= 1;
    }

    // 陣風：三個不成比例的正弦疊加，聽感與視覺都不會察覺重複
    const gust = 0.55 + 0.45 * Math.sin(t * 0.31) + 0.35 * Math.sin(t * 0.83 + 1.3) + 0.2 * Math.sin(t * 1.9);

    for (let i = 0; i < this.capacity; i++) {
      const state = this.state[i];
      if (state === LEAF_FREE) continue;
      this.age[i] += dt;

      let pitch;
      if (state === LEAF_FALLING) {
        this.fade[i] = Math.min(1, this.fade[i] + dt * 2.5);
        this.phase[i] += this.swingRate[i] * dt;

        // 「之」字飄落模型：
        //   水平速度 = 風 + cos(phase) × 擺幅        → 左右來回滑翔
        //   垂直速度 = 終端速度 × (0.45 + 0.75·cos²) → 滑到兩端時葉面攤平、阻力大、短暫懸停
        const c = Math.cos(this.phase[i]);
        const s = Math.sin(this.phase[i]);
        const swing = c * this.swingAmp[i];
        // 高處風大、貼近地面風小
        const wind = gust * (0.35 + 0.65 * smoothstep(-2, 14, this.y[i]));
        this.x[i] += (wind * 0.95 + Math.cos(this.swingDir[i]) * swing) * dt;
        this.z[i] += (wind * 0.28 + Math.sin(this.swingDir[i]) * swing) * dt;
        this.y[i] -= this.fall[i] * (0.45 + 0.75 * c * c) * dt;
        this.yaw[i] += this.yawRate[i] * dt;
        this.roll[i] += this.rollRate[i] * dt;
        // 葉面朝滑行方向傾斜，與位移同相位
        pitch = s * 0.95;

        this._checkLanding(i);
      } else {
        // 停在地面 / 水面 3.5 秒後縮小並回收
        pitch = 0;
        if (this.age[i] > 3.5) {
          this.fade[i] -= dt * 1.4;
          if (this.fade[i] <= 0) {
            this._release(i);
            continue;
          }
        }
      }
      if (this.y[i] < -17) {
        this._release(i); // 錯過小島的葉子沉入雲海
        continue;
      }
      this._writeMatrix(i, pitch);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** 落地判定。先用廉價的高度與半徑檢查篩掉九成以上葉片，再查詢地形 */
  _checkLanding(i) {
    const y = this.y[i];
    if (y > 1.1 || y < -0.9) return;
    const x = this.x[i], z = this.z[i];
    const r2 = x * x + z * z;
    if (r2 > 256 || r2 < 0.01) return;
    if (Math.sqrt(r2) > Terrain.edge(Math.atan2(z, x)) - 0.1) return;
    const ground = Math.max(Terrain.height(x, z), Terrain.WATER_LEVEL) + 0.05;
    if (y <= ground) {
      this.y[i] = ground;
      this.state[i] = LEAF_RESTING;
      this.age[i] = this.rng() * 1.5;
      this.roll[i] = 0;
    }
  }

  /**
   * 直接把 T·Ry(yaw)·Rx(tilt)·Rz(roll)·S 寫進 instanceMatrix。
   * 手動展開省去 Matrix4 / Quaternion 中介，千片葉子也只需零點幾毫秒。
   */
  _writeMatrix(i, pitch) {
    const m = this.mesh.instanceMatrix.array;
    const o = i * 16;
    const s = this.size[i] * this.fade[i];
    // 葉面原本朝 +Z；基準姿態為平躺（-90°），再加上擺動傾角
    const tilt = -Math.PI / 2 + pitch;
    const cy = Math.cos(this.yaw[i]), sy = Math.sin(this.yaw[i]);
    const cx = Math.cos(tilt), sx = Math.sin(tilt);
    const cz = Math.cos(this.roll[i]), sz = Math.sin(this.roll[i]);
    m[o] = (cy * cz + sy * sx * sz) * s;
    m[o + 1] = cx * sz * s;
    m[o + 2] = (-sy * cz + cy * sx * sz) * s;
    m[o + 3] = 0;
    m[o + 4] = (-cy * sz + sy * sx * cz) * s;
    m[o + 5] = cx * cz * s;
    m[o + 6] = (sy * sz + cy * sx * cz) * s;
    m[o + 7] = 0;
    m[o + 8] = sy * cx * s;
    m[o + 9] = -sx * s;
    m[o + 10] = cy * cx * s;
    m[o + 11] = 0;
    m[o + 12] = this.x[i];
    m[o + 13] = this.y[i];
    m[o + 14] = this.z[i];
    m[o + 15] = 1;
  }

  /** 地面上的靜態落葉層：建立後不再更新 */
  static groundCover(materials, canopies, count) {
    const rng = makeRng(55);
    const mesh = new THREE.InstancedMesh(
      mapleLeafGeometry(false),
      materials.toon({ leaf: true, side: THREE.DoubleSide }),
      count
    );
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
    let n = 0;
    for (let tries = 0; tries < count * 8 && n < count; tries++) {
      let x, z;
      const a = rng() * TAU;
      if (rng() < 0.75 && canopies.length) {
        const t = rng.pick(canopies);
        const r = Math.pow(rng(), 0.7) * t.r * 1.7;
        x = t.x + Math.cos(a) * r; z = t.z + Math.sin(a) * r;
      } else {
        const r = Math.sqrt(rng()) * 14;
        x = Math.cos(a) * r; z = Math.sin(a) * r;
      }
      if (Math.hypot(x, z) > Terrain.edge(Math.atan2(z, x)) - 0.25) continue;
      if (Terrain.water(x, z) < 0.3 || Math.hypot(x, z) < 2) continue;
      e.set(-Math.PI / 2 + rng.range(-0.25, 0.25), rng.range(-0.2, 0.2), rng() * TAU);
      const k = rng.range(0.14, 0.24);
      m.compose(p.set(x, Terrain.height(x, z) + 0.045, z), q.setFromEuler(e), s.set(k, k, k));
      mesh.setMatrixAt(n, m);
      mesh.setColorAt(n, linearColor(rng.pick(LEAF_COLORS), c));
      n++;
    }
    mesh.count = n;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }
}
