/* =============================================================================
 * landmarks.js — 倫敦地標（簡化卡通版）
 *   Landmark      地標基底類別：統一 update(dt, t, hours) 與 setLampLevel(level) 介面
 *   BigBen        大笨鐘：分段幾何 + 四面鐘（指針跟著場景時間走）+ 夜間發光
 *   LondonEye     倫敦眼：A 字形支架 + 旋轉輪（吊艙每幀反向旋轉保持直立）
 *   TowerBridge   倫敦塔橋：兩座橋塔 + 高架走道 + 橋面，夜間亮燈
 *   CityLandmarks 碎片大廈 / 小黃瓜 / 聖保羅大教堂（純靜態，合併成批次）
 * 地標都掛在 island.root 底下，因此會跟著島一起浮動。
 * ========================================================================== */
'use strict';

/** 地標基底：建立群組、放在島面高度上，並提供統一的更新介面 */
class Landmark {
  constructor(name, island, x, z) {
    this.name = name;
    this.group = new THREE.Group();
    this.group.position.set(x, island.heightAt(x, z), z);
    island.root.add(this.group);
  }
  /** 每幀動畫。dt：模擬時間增量；t：模擬總時間；hours：目前時刻（0~24） */
  update(dt, t, hours) {}
  /** 燈光亮度（0 白天、1 夜晚）。發光材質由 MaterialFactory 統一處理，這裡只管 PointLight。 */
  setLampLevel(level) {}
}

/* ----------------------------------------------------------------- 大笨鐘 */
class BigBen extends Landmark {
  constructor(island, mats) {
    const L = LAYOUT.bigBen;
    super('Big Ben', island, L.x, L.z);

    const stone = mats.toon(PALETTE.stone);
    const trim = mats.toon(PALETTE.stoneDark);
    const roof = mats.toon(PALETTE.roof);
    const gold = mats.toon(PALETTE.gold);
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.faceMat = mats.lamp(PALETTE.clockFace, 0xffc56b, 0.85);   // 鐘面夜間發亮
    this.windowMat = mats.lamp(0x2c3a4d, 0xffc86b, 1.5);            // 窗戶夜間發亮

    const batch = new StaticBatch();
    // 分段：基座 → 塔身 → 鐘樓段 → 鐘下裝飾帶 → 鐘塔頂層 → 尖塔
    batch.put(box, trim, 0, 0.8, 0, 0, 0, 0, 1.9, 1.6, 1.9);
    batch.put(box, stone, 0, 5.7, 0, 0, 0, 0, 1.5, 8.2, 1.5);
    batch.put(box, stone, 0, 10.55, 0, 0, 0, 0, 1.7, 1.5, 1.7);
    batch.put(box, trim, 0, 9.85, 0, 0, 0, 0, 1.78, 0.14, 1.78);
    batch.put(box, stone, 0, 12.05, 0, 0, 0, 0, 1.35, 1.5, 1.35);
    for (const sx of [-0.6, 0.6]) {
      for (const sz of [-0.6, 0.6]) {
        batch.put(box, trim, sx, 12.05, sz, 0, 0, 0, 0.14, 1.5, 0.14);  // 鐘樓角柱
      }
    }
    // 尖塔：四角錐（ConeGeometry 4 段），旋轉 45° 讓稜線對齊
    batch.put(new THREE.ConeGeometry(1, 1, 4), roof, 0, 14.4, 0, 0, Math.PI / 4, 0, 0.95, 3.2, 0.95);
    batch.put(new THREE.SphereGeometry(0.14, 10, 8), gold, 0, 16.2, 0);
    batch.put(new THREE.ConeGeometry(0.1, 0.6, 6), gold, 0, 16.55, 0);

    // 四面：窗戶（塔身）、鐘面（鐘樓段）
    const winGeo = new THREE.BoxGeometry(0.2, 0.42, 0.04);
    const faceGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.06, 28);
    faceGeo.rotateX(Math.PI / 2);   // 圓盤法線轉到 +Z，之後用 Y 旋轉對準各面
    const faceDirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    this._hands = [];
    const handGeo = new THREE.BoxGeometry(0.08, 0.34, 0.03);
    handGeo.translate(0, 0.17, 0);     // 指針以底端為旋轉軸
    const minuteGeo = new THREE.BoxGeometry(0.05, 0.46, 0.03);
    minuteGeo.translate(0, 0.23, 0);
    const handMat = mats.toon(PALETTE.clockHand);
    for (const [nx, nz] of faceDirs) {
      const yaw = Math.atan2(nx, nz);
      const tx = -nz, tz = nx;         // 面的切線方向
      for (const y of [4.6, 6.2, 7.8]) {
        for (const u of [-0.32, 0.32]) {
          batch.put(winGeo, this.windowMat, nx * 0.77 + tx * u, y, nz * 0.77 + tz * u, 0, yaw, 0);
        }
      }
      batch.put(faceGeo, this.faceMat, nx * 0.86, 10.55, nz * 0.86, 0, yaw, 0);

      // 指針（動態）：獨立 Group 放在鐘面前方，依時刻旋轉
      const hands = new THREE.Group();
      hands.position.set(nx * 0.9, 10.55, nz * 0.9);
      hands.rotation.y = yaw;
      const hour = new THREE.Mesh(handGeo, handMat);
      const minute = new THREE.Mesh(minuteGeo, handMat);
      hands.add(hour);
      hands.add(minute);
      this.group.add(hands);
      this._hands.push({ hour: hour, minute: minute });
    }
    batch.build(this.group);

    // 大笨鐘內部的暖色燈（夜間開啟）
    this.light = new THREE.PointLight(0xffc766, 0, 22, 1.2);
    this.light.position.set(0, 10.5, 0);
    this.group.add(this.light);
  }

  /** 依目前時刻（0~24 小時）旋轉指針。時針一天轉兩圈，分針 60 分一圈。 */
  _setClock(hours) {
    const hourAngle = ((hours % 12) / 12) * Math.PI * 2;
    const minuteAngle = ((hours * 60) % 60) / 60 * Math.PI * 2;
    for (const h of this._hands) {
      h.hour.rotation.z = -hourAngle;     // 順時針 → 負的 z 旋轉
      h.minute.rotation.z = -minuteAngle;
    }
  }

  update(dt, t, hours) { this._setClock(hours); }

  setLampLevel(level) { this.light.intensity = 2.4 * level; }
}

/* ----------------------------------------------------------------- 倫敦眼 */
class LondonEye extends Landmark {
  constructor(island, mats) {
    const L = LAYOUT.eye;
    super('London Eye', island, L.x, L.z);
    this.hubY = 5.0;
    this.radius = 3.9;
    this.speed = 0.16;   // rad/s，約 40 秒轉一圈

    const white = mats.toon(PALETTE.eyeWhite);
    const steel = mats.toon(0x9aa5b1);
    const podA = mats.lamp(PALETTE.eyeWhite, 0xffd27a, 1.1);
    const podB = mats.lamp(PALETTE.eyeBlue, 0xffd27a, 1.1);

    // 靜態：底座、A 字支架、軸心
    const batch = new StaticBatch();
    batch.put(new THREE.BoxGeometry(1, 1, 1), mats.toon(PALETTE.stoneDark), 0, 0.25, 0, 0, 0, 0, 2.9, 0.5, 3.2);
    const legGeo = new THREE.CylinderGeometry(0.11, 0.11, 1, 6);
    const top = new THREE.Vector3(0, this.hubY, 0);
    batch.putBetween(legGeo, white, new THREE.Vector3(0, 0.5, -1.4), top);
    batch.putBetween(legGeo, white, new THREE.Vector3(0, 0.5, 1.4), top);
    const hubGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.8, 10);
    hubGeo.rotateX(Math.PI / 2);        // 軸心沿 Z 方向
    batch.put(hubGeo, steel, 0, this.hubY, 0);
    batch.build(this.group);

    // 旋轉輪：所有子物件都掛在 wheel 底下，wheel.rotation.z 就是旋轉角
    this.wheel = new THREE.Group();
    this.wheel.position.set(0, this.hubY, 0);
    this.group.add(this.wheel);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(this.radius, 0.13, 8, 64), white);
    rim.castShadow = true;
    this.wheel.add(rim);

    const spokeBatch = new StaticBatch();
    const spokeGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 4);
    const origin = new THREE.Vector3(0, 0, 0);
    for (let k = 0; k < 24; k++) {
      const th = (k / 24) * Math.PI * 2;
      spokeBatch.putBetween(spokeGeo, steel, origin,
        new THREE.Vector3(Math.cos(th) * this.radius, Math.sin(th) * this.radius, 0));
    }
    spokeBatch.build(this.wheel);

    // 32 個吊艙：每個吊艙用一個 pivot 掛在輪緣，pivot 每幀反向旋轉 → 吊艙永遠直立
    this._pivots = [];
    const podGeo = new THREE.BoxGeometry(0.46, 0.5, 0.44);
    for (let k = 0; k < 32; k++) {
      const th = (k / 32) * Math.PI * 2;
      const pivot = new THREE.Group();
      pivot.position.set(Math.cos(th) * this.radius, Math.sin(th) * this.radius, 0);
      const pod = new THREE.Mesh(podGeo, k % 2 === 0 ? podA : podB);
      pod.position.set(0, -0.3, 0);
      pod.castShadow = true;
      pivot.add(pod);
      this.wheel.add(pivot);
      this._pivots.push(pivot);
    }

    this.light = new THREE.PointLight(0xcfe9ff, 0, 18, 1.2);
    this.light.position.set(0, this.hubY, 2.4);
    this.group.add(this.light);
  }

  update(dt, t) {
    this.wheel.rotation.z = t * this.speed;
    const counter = -this.wheel.rotation.z;   // 抵消輪子的旋轉 → 吊艙直立
    for (const p of this._pivots) p.rotation.z = counter;
  }

  setLampLevel(level) { this.light.intensity = 1.8 * level; }
}

/* ----------------------------------------------------------------- 倫敦塔橋 */
class TowerBridge extends Landmark {
  constructor(island, mats) {
    const L = LAYOUT.bridge;
    super('Tower Bridge', island, L.x, L.z);
    const stone = mats.toon(PALETTE.bridgeStone);
    const roof = mats.toon(PALETTE.bridgeRoof);
    const deck = mats.toon(PALETTE.deck);
    const glowGlass = mats.lamp(PALETTE.bridgeGlass, 0xffd27a, 0.9);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const coneGeo = new THREE.ConeGeometry(1, 1, 4);

    const batch = new StaticBatch();
    // 橋塔：每座的底面高度依地形而定（河岸可能略有起伏）
    for (const sx of [-3.6, 3.6]) {
      const y0 = island.heightAt(L.x + sx, L.z);
      batch.put(box, stone, sx, y0 + 2.3, 0, 0, 0, 0, 1.25, 4.6, 1.35);
      batch.put(coneGeo, roof, sx, y0 + 4.6 + 0.95, 0, 0, Math.PI / 4, 0, 0.9, 1.9, 0.9);
      batch.put(new THREE.CylinderGeometry(0.16, 0.2, 1, 8), roof, sx * 1.0, y0 + 4.6, 0.74, 0, 0, 0, 1, 0.5, 1);
    }
    // 高架走道（連接兩座塔，中間有發光的玻璃帶）
    batch.put(box, stone, 0, 3.6, 0, 0, 0, 0, 7.2, 0.5, 0.9);
    batch.put(box, glowGlass, 0, 3.6, 0, 0, 0, 0, 7.25, 0.22, 0.95);
    // 橋面（比河面高，讓河水可以穿過橋下）
    batch.put(box, deck, 0, 0.95, 0, 0, 0, 0, 7.6, 0.35, 1.5);
    batch.build(this.group);

    this.light = new THREE.PointLight(0xffd9a0, 0, 16, 1.2);
    this.light.position.set(0, 2.8, 0);
    this.group.add(this.light);
  }

  setLampLevel(level) { this.light.intensity = 1.6 * level; }
}

/* ----------------------------------------------------------------- 其他地標（靜態） */
class CityLandmarks {
  constructor(island, mats) {
    const batch = new StaticBatch();
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cream = mats.toon(PALETTE.cream);
    const gold = mats.toon(PALETTE.gold);

    // 碎片大廈（The Shard）：細長的四稜柱，頂端收窄
    const sh = LAYOUT.shard;
    const yS = island.heightAt(sh.x, sh.z);
    batch.put(new THREE.CylinderGeometry(0.15, 1.0, 1, 4), mats.toon(PALETTE.shard),
      sh.x, yS + 4.5, sh.z, 0, Math.PI / 4, 0, 1, 9, 1);

    // 小黃瓜（30 St Mary Axe）：縱向拉長的球體
    const gh = LAYOUT.gherkin;
    const yG = island.heightAt(gh.x, gh.z);
    batch.put(new THREE.SphereGeometry(1.1, 20, 14), mats.toon(PALETTE.gherkin),
      gh.x, yG + 2.0, gh.z, 0, 0, 0, 1, 1.8, 1);

    // 聖保羅大教堂：鼓座 + 圓頂 + 燈籠 + 十字架，兩側小塔
    const sp = LAYOUT.stPauls;
    const yP = island.heightAt(sp.x, sp.z);
    batch.put(new THREE.CylinderGeometry(1.1, 1.2, 1, 16), cream, sp.x, yP + 0.5, sp.z);
    batch.put(new THREE.SphereGeometry(1.05, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), cream, sp.x, yP + 1.0, sp.z);
    batch.put(new THREE.CylinderGeometry(0.28, 0.32, 1, 12), cream, sp.x, yP + 2.5, sp.z, 0, 0, 0, 1, 0.9, 1);
    batch.put(new THREE.SphereGeometry(0.22, 10, 8), gold, sp.x, yP + 3.0, sp.z);
    for (const sx of [-1.25, 1.25]) {
      batch.put(box, cream, sp.x + sx, yP + 0.8, sp.z - 0.4, 0, 0, 0, 0.6, 1.6, 0.6);
    }
    batch.build(island.root);
  }
}
