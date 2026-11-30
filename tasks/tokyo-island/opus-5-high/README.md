# 浮空東京島 · Floating Tokyo Island 🍁

原生 **HTML + CSS + Three.js** 實作的卡通風格 3D 動畫場景：一座漂浮在雲海之上的小島，
中央矗立東京鐵塔，周圍散落富士山、鳥居、五重塔、石燈籠參道與民家，
上千片楓葉在空中翻轉飄落，並以 **15 秒一輪** 的日夜循環（白天 → 黃昏 → 夜晚 → 黎明 → 白天）
平滑切換天色、光影與夜間燈火。

---

## 1. 如何啟動

**方式 A（最簡單）**：直接用瀏覽器開啟 `index.html`
（刻意採用 classic `<script>` + UMD build，因此 `file://` 也能正常執行，不需要 import map）。

**方式 B（任意 static server）**
```bash
python3 -m http.server 8080      # 然後開 http://localhost:8080
# 或
npx serve .
```

> 需要可連外網路以從 CDN 載入 Three.js（約 600KB）。不需要任何後端、建置或安裝步驟。
> 若三個 CDN 全部失敗，畫面會顯示錯誤訊息與已嘗試的網址。

**瀏覽器需求**：支援 WebGL 的現代瀏覽器（Chrome / Edge / Firefox / Safari）。

---

## 2. 檔案結構

| 檔案 | 內容 |
|---|---|
| `index.html` | 進入點：canvas、HUD、依序載入 4 個 script |
| `style.css` | 版面與 HUD；`.compact` / `.tiny` 兩段式響應式版型 |
| `boot.js` | Three.js 載入器（3 個 CDN 容錯），提供 `window.ThreeReady` Promise |
| `orbit.js` | `OrbitControl` — 自行實作的軌道相機控制 |
| `world.js` | 所有 3D 內容類別（見下表） |
| `main.js` | 應用程式入口：renderer / scene / camera、主迴圈、HUD、音效、效能監測 |

`world.js` 內的模組：

| 類別 | 職責 |
|---|---|
| `Gfx` | 卡通材質工廠、toon 色階貼圖、描邊、canvas 程序貼圖、桁架工具 |
| `SkyDome` | 漸層天空球（自訂 ShaderMaterial，含太陽光暈與地平線霞光） |
| `CelestialBodies` | 太陽、月亮（含隕石坑）、兩層星空 |
| `DayNightCycle` | 15 秒日夜循環：關鍵影格插值、天體軌跡、燈光開關 |
| `Island` | 浮空島本體（上下浮動、瀑布、水池、環繞碎岩） |
| `TokyoTower` | 東京鐵塔（InstancedMesh 桁架、展望台窗光、頂端閃爍信號燈） |
| `Landmark` | 景點基底類別，統一的 `setNight(level)` 亮燈介面 |
| `MountFuji` / `Torii` / `Pagoda` / `StoneLantern` / `MapleTree` / `PineTree` / `Houses` | 各景點 |
| `MapleLeafSystem` | 楓葉粒子系統（InstancedMesh + Float32Array 物件池） |
| `CloudLayer` | 雲朵、雲海圓盤、遠景山脈、遠方小浮島 |
| `Fireflies` | 夜間螢火蟲（Points，隨亮燈程度淡入） |
| `TokyoIslandWorld` | 組裝全部物件，提供單一 `update(dt, time, state)` 入口 |

---

## 3. Three.js 版本與引入方式

* **版本**：`three@0.149.0`（> 題目要求的 v134），UMD build `build/three.min.js`
* **引入**：`boot.js` 以 classic `<script>` 依序嘗試三個 CDN，第一個成功者即採用：

```
https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js
https://unpkg.com/three@0.149.0/build/three.min.js
https://cdnjs.cloudflare.com/ajax/libs/three.js/0.149.0/three.min.js
```

* 載入完成後 resolve `window.ThreeReady`，`main.js` 於此之後才初始化。
* **未使用** `OrbitControls.js` 或任何 examples 附加檔案 —— 相機控制為自行實作（見 §6），
  因此只依賴單一核心檔案，離線快取與 CDN 風險都最低。
* 渲染一律使用 `THREE.WebGLRenderer`；沒有使用其他 3D 框架、遊戲引擎或前端框架。

---

## 4. 日夜循環：時間控制與過渡邏輯

### 4.1 時間控制
```
t = (t + dt * speed / PERIOD) % 1      // PERIOD = 15 秒
```
* `t ∈ [0,1)` 為一次循環內的正規化時間，**15 秒**完成一輪。
* `dt` 來自 `requestAnimationFrame` 時間戳差值（上限 50ms），因此不同 FPS 的機器速度一致。
* `speed` 可由 UI / 鍵盤 `F` 切換 ×1 → ×4 → ×12（加分項：快捷鍵加速循環）；空白鍵可暫停。

### 4.2 關鍵影格插值（平滑過渡）
`DayNightCycle.stops` 定義 9 個關鍵影格（`t = 0, 0.26, 0.40, 0.50, 0.62, 0.78, 0.88, 0.96, 1.00`），
每個影格包含：

* 天空三段色（天頂 / 中層 / 地平線）、光暈色與強度
* 霧色
* 定向光（太陽）顏色與強度、環境光顏色與強度、半球光強度、月光強度

每幀以 `t` 找出所在區間，用 **smoothstep 緩動**插值：

```js
const u = smoothstep(0, 1, (t - a.t) / (b.t - a.t));
sky.topColor.value.copy(a._top).lerp(b._top, u);
fog.color.copy(a._fog).lerp(b._fog, u);
sunLight.intensity = a.si + (b.si - a.si) * u;   // 其餘同理
```

所有顏色在建構時就預轉為 `THREE.Color` 並快取，執行期間只做 `copy`/`lerp`，**不配置新物件**。

### 4.3 太陽 / 月亮軌跡
日出固定在 `t = 0.94`、日落在 `t = 0.44`：

```js
u   = (t - 0.94 + 1) % 1;          // 0 = 日出
ang = u * 2π;                       // 前半圈（u < 0.5）太陽在地平線上
sunDir  = normalize( cos(ang)*0.86,  sin(ang), -cos(ang)*0.50 );  // 傾斜圓弧
moonDir = normalize(-cos(ang)*0.78, -sin(ang),  cos(ang)*0.62 );  // 與太陽相對
```
`sunElev = sunDir.y` 同時驅動：天體淡入淡出、星空透明度、`nightFactor`，
以及天空 shader 的 `sunDir`（黃昏時地平線霞光會跟著太陽方位移動）。

### 4.4 自動亮燈 / 熄燈
```js
lightLevel = min( smoothstep(0.34, 0.46, t),        // 黃昏開始漸亮
                  1 - smoothstep(0.86, 0.93, t) );  // 黎明前漸暗
```
`lightLevel` 統一餵給每個 `Landmark.setNight(level)`：

* **自發光材質**：`emissiveIntensity = max * level`（鐵塔展望台窗、五重塔窗、石燈籠、民家窗、鳥居朱柱）
* **點光源**：`intensity = max * level`（鐵塔打光 ×2、鐵塔信號燈、鳥居、五重塔、民家、參道燈籠）
* 另外驅動螢火蟲透明度、水面微光；鐵塔頂端信號燈以 `sin(time*5)` 閃爍。

> **效能重點**：燈光只調 `intensity`，**永不切換 `visible`**。
> 若切換 `visible`，Three.js 的 `NUM_POINT_LIGHTS` 會改變並導致**所有材質 shader 重新編譯**，
> 每次日夜交替（以及每次信號燈閃爍）都會明顯卡頓。場景的 PointLight 總數固定為 7。

---

## 5. 粒子系統與效能優化策略

### 5.1 楓葉粒子（`MapleLeafSystem`）
* **單一 `InstancedMesh`**：池容量 1400 片，不論密度多少都只有 **1 個 draw call**；
  `instanceMatrix` 設為 `DynamicDrawUsage`，`frustumCulled = false`（避免大範圍包圍球誤判）。
* **葉片外觀**：以極座標函數 `r = 0.42 + 0.58·|cos(2.5θ)|^0.55` 產生 5 裂楓葉輪廓 →
  `THREE.Shape` → `ShapeGeometry`（34 點、約 32 三角形），`DoubleSide` 讓翻面時仍受光；
  每片葉子用 `setColorAt()` 從 9 色秋葉調色盤取色並隨機微調明度。
* **物件池 / 回收機制**：所有狀態存在 14 條固定長度 `Float32Array`
  （位置、落速、三軸轉速、擺動相位 / 頻率 / 振幅、縮放）。
  葉子落到 `y < -20` 或被風吹出 `r > 32` 時呼叫 `_respawn(i)` **就地重設**參數，
  從上方重新落下 —— 執行期間**完全不配置也不釋放任何物件**，因此沒有 GC 抖動與記憶體洩漏。
* **粒子物理**：
  ```
  落下：py -= (vy + sin(phase·1.7)·0.35) · dt          // 終端速度 + 升降起伏
  擺動：px += (cos(phase)·amp + wind.x·0.45) · dt       // 左右擺動 + 全域風場
        pz += (sin(phase·0.73)·amp·0.8 + wind.z·0.45) · dt
  旋轉：rx/ry/rz += 各自角速度 · dt                      // 三軸獨立翻轉
  ```
  `phase` 的 x/z 使用不同頻率（1 : 0.73），形成自然的 **8 字形飄落軌跡**；
  全域風場由兩個低頻 `sin` 合成，讓整片葉子有一致且緩慢變化的風向。
* **密度調整**：只改 `mesh.count`（池大小不變）→ 低 360 / 中 760 / 高 1300，零配置、立即生效。

### 5.2 其他效能策略
* **東京鐵塔桁架**：112 根斜撐 / 橫環 / 主腳全部壓進 **1 個 `InstancedMesh`**
  （共用 `BoxGeometry(1,1,1)`，以 `Matrix4.compose()` 設定位置、旋轉與非等比縮放）。
* **幾何 / 材質共用**：樹冠、碎岩、雲朵、山脈、燈籠等皆共用同一份幾何與材質實例；
  全場景約 190 個 draw call。
* **零每幀配置**：主迴圈與各 `update()` 只操作預先配置的 `Vector3` / `Color` / `Object3D` 暫存物件。
* **陰影控制**：僅太陽方向光投影，`shadow.camera` 收緊成貼合小島的正交視錐，
  map size 依視窗大小 1024 / 512（極小預覽）；楓葉與遠景不參與陰影。
* **像素比上限**：`min(devicePixelRatio, 1.75)`（極小預覽 1.5），避免高 DPI 裝置白做工。
* **自動降級**：每 3 秒統計平均 FPS，低於 38 時先降楓葉密度，再關閉陰影（最多降 2 階）；
  使用者手動調整密度後會重置計數。
* **deltaTime 上限 50ms**：切回分頁時粒子不會瞬移、日夜不會瞬跳。
* HUD 數值每 0.4 秒才寫入 DOM，避免每幀 layout。

---

## 6. 相機旋轉控制的實作方式

`orbit.js` 的 `OrbitControl` 為**自行實作**（未使用 `OrbitControls.js`）：

1. **球座標模型**：相機狀態為 `(radius, azimuth, polar)` 繞 `target`（島中心上方 y≈5.5）。
   每幀由球座標換算 `camera.position` 並 `lookAt(target)`。
2. **輸入 → 目標值**：Pointer Events 統一處理滑鼠 / 觸控 / 筆。
   * **左右拖曳 → `azTarget`**（水平旋轉，無限制）
   * 上下拖曳 → `polarTarget`（俯角，夾在 0.30 ~ 1.49 rad，不會穿到島底或翻過頭）
   * 滾輪 / 雙指捏合 → `radiusTarget`（`minRadius` 由取景計算，`maxRadius` 上限）
   * 雙擊 → `reset()` 回到預設視角
3. **指數平滑阻尼**：實際值每幀以 `k = 1 - exp(-9·dt)` 追上目標值，
   與 frame rate 無關，拖曳手感滑順且放手後自然減速。
4. **與動畫解耦**：控制只改變數值，`requestAnimationFrame` 迴圈永不停止 ——
   **拖曳過程中島體浮動、楓葉飄落、日夜循環全部持續進行**。
5. **閒置自動旋轉**：3.5 秒無操作後以 0.075 rad/s 緩慢旋轉（gallery 預覽不會變成靜止畫面），
   任何互動立即接手。
6. `touch-action: none` + `setPointerCapture`，觸控拖曳不會捲動頁面、滑出 canvas 也不會中斷。

---

## 7. 互動與快捷鍵

| 操作 | 功能 |
|---|---|
| 左右拖曳 | 旋轉視角（主要互動） |
| 上下拖曳 | 調整俯角 |
| 滾輪 / 雙指捏合 | 縮放 |
| 雙擊 | 重設視角 |
| 點一下左上狀態晶片 | 開 / 關 debug 資訊（FPS、draw call、三角形數、循環時間、亮燈程度） |
| `空白鍵` | 暫停 / 繼續日夜循環 |
| `F` | 日夜速度 ×1 → ×4 → ×12 |
| `L` | 楓葉密度 低 / 中 / 高 |
| `D` | debug 資訊 |
| `M` | 日夜環境音效開關 |
| `R` | 重設視角 |
| `H` | 隱藏 / 顯示 HUD |
| `I` | 說明面板 |

底部工具列（icon 按鈕）提供與快捷鍵相同的功能：速度、暫停、楓葉密度、音效、重設視角、說明，
嵌入 iframe 時額外顯示「在新分頁開啟」。

---

## 8. 響應式與 iframe 預覽（320×200）

* `#app` 以 `position: fixed; inset: 0` 填滿 viewport，canvas `width/height: 100%`；
  `resize` + `ResizeObserver` + `orientationchange` 皆會重設 renderer 尺寸與 `camera.aspect`。
* **自動取景**：`fitCamera()` 依當前 aspect 計算能容納整座島與鐵塔的相機距離
  （同時檢查垂直與水平 FOV），所以 **320×200 這種 16:10 小視窗也能看到完整主場景**；
  使用者手動縮放後則不再覆寫其選擇。
* **HUD 三段式版型**（由 JS 依實際量測尺寸切換 class，iframe 內也準確）：
  * 預設：圖示 + 文字標籤
  * `.compact`（w<620 或 h<440）：隱藏按鈕文字、縮小元件
  * `.tiny`（w<420 或 h<280）：工具列變成 25×27px 純 icon 單列置中（7 顆約 190px，
    在 320px 寬仍完整可見、可點擊 / 可觸控、`flex-wrap` 保證不溢出）；
    狀態晶片只留「階段 icon + 進度條 + FPS + 楓葉數」，約 120px 寬
* HUD 佔用畫面上下邊緣各一條，彼此不重疊、不覆蓋小島；
  **說明面板預設關閉**，開啟時才覆蓋並限制高度 + 可捲動，關閉鈕常駐。
* 工具列與晶片使用半透明毛玻璃底，確保在任何天色下文字都可讀。

---

## 9. 美術與視覺設計

* **卡通渲染**：主要材質為 `MeshToonMaterial` + 4 階 `DataTexture` 色階貼圖（`NearestFilter`），
  產生明顯的卡通色塊；大量使用 `flatShading` 強調低多邊形切面感。
* **描邊**：自訂 `ShaderMaterial`（沿法線外推 + `BackSide`）為鐵塔展望台、鳥居、五重塔、
  富士山、樹冠、民家加上手繪感黑邊。
* **色彩氛圍**：白天清澄藍天 + 翠綠草地 + 朱紅鐵塔；黃昏橙紫漸層與地平線霞光；
  夜晚深藍天幕 + 星空 + 暖黃燈火 + 螢火蟲；黎明紫粉過渡。
  雲朵、雲海、遠山的顏色都會跟著霧色重新上色，整體色調永遠統一。
* **程序化貼圖**：瀑布直紋與太陽 / 月亮 / 螢火蟲的光暈都以 `<canvas>` 即時生成。
* **動態細節**：島體上下浮動 + 微幅傾斜搖擺、環繞碎岩、瀑布 UV 捲動與水花起伏、
  雲朵環繞漂移、遠方小浮島升降、星空極慢自轉、鐵塔信號燈閃爍。

### 外部素材
**無任何外部圖片 / 模型 / 字體素材**。所有幾何體皆由 Three.js 基本幾何
（Box / Cylinder / Cone / Sphere / Icosahedron / Circle / Torus / Plane / Shape）組合，
所有貼圖（toon 色階、瀑布、光暈）皆於執行期以程式或 `<canvas>` 生成。
唯一外部依賴是 CDN 上的 Three.js 函式庫本身（MIT License）。

---

## 10. 加分項目對照

| 項目 | 實作 |
|---|---|
| `MeshToonMaterial` 強烈卡通渲染 | ✅ 4 階色階貼圖 + flatShading + 自訂法線外推描邊 |
| 雲層 / 遠景山脈 | ✅ 7 組立體雲朵、330 單位雲海圓盤、13 座遠山、3 座遠方小浮島 |
| 鍵盤加速日夜循環 | ✅ `F` 鍵 ×1 / ×4 / ×12，空白鍵暫停 |
| 粒子數 / FPS debug 資訊 | ✅ 狀態晶片常駐 FPS + 楓葉數；`D` 展開 draw call / 三角形 / 循環時間 / 亮燈程度 |
| RWD | ✅ resize / ResizeObserver 自動調整比例、自動取景、三段式 HUD |
| 依日夜變化的背景音效（Web Audio API） | ✅ 四音和弦墊音 + 風聲白噪音，低通截止與音量隨日夜變化，夜間隨機柔和鐘聲（`M` 開關） |

---

## 11. 已知限制

* 需要網路以載入 CDN 上的 Three.js；三個來源全部失敗時會顯示明確錯誤訊息。
* 音效需使用者手動開啟（瀏覽器 autoplay 政策）。
* 極低階 GPU 上會自動降級（楓葉密度 → 陰影），視覺細節略減但維持流暢。
