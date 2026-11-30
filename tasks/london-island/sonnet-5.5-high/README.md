# 🏰 3D Cartoon Floating London Island — Four Seasons Weather

原生 **HTML + CSS + Three.js** 製作的卡通風格浮空倫敦小島：中央是大笨鐘（Big Ben），周圍有倫敦眼、塔橋、國會大廈、泰晤士河（含瀑布）、雙層巴士與遊船；場景有 **15 秒一輪的日夜循環** 與 **春 / 夏 / 秋 / 冬** 四季天氣（春霧、夏日、楓葉、飄雪），全部使用基本幾何體 + `MeshToonMaterial` 組成，**沒有任何外部圖片 / 模型 / 音檔**（所有貼圖皆為 Canvas 程式生成，因此無需標註素材來源）。

---

## 1. 如何啟動

不需要建置、不需要後端：

* 直接用瀏覽器開啟 `index.html`（`file://` 即可，所有 JS 都是 classic script，不使用 ES module，所以沒有 CORS 問題）；
* 或在資料夾內開任意靜態伺服器，例如 `python3 -m http.server 8000` 後開 <http://localhost:8000>。

需要可連到 CDN 載入 Three.js（見下節）。

### 操作

| 操作 | 效果 |
| --- | --- |
| 滑鼠 / 觸控 **左右拖曳** | 旋轉視角（放開後有慣性；閒置 3 秒後緩慢自動環繞） |
| 上下拖曳 | 微調俯仰角（限制範圍） |
| 滾輪 / 雙指縮放 / `↑` `↓` | 縮放 |
| `←` `→` | 鍵盤旋轉 |
| `1` `2` `3` `4`（或 🌸☀️🍁❄️ 按鈕） | 直接切換到春 / 夏 / 秋 / 冬（平滑過渡） |
| `T`（或 🌇 按鈕） | 快速掃到下一個時段：正午 → 日落 → 午夜 → 日出 |
| `Space`（⏯ 按鈕） | 暫停 / 繼續日夜與季節的時間（動畫與粒子仍持續） |
| `M`（🔊 按鈕） | 開關程序化環境音效（Web Audio API，預設關閉） |
| `H`（📊 按鈕） | 顯示 / 隱藏 FPS、draw call、粒子數除錯面板 |

---

## 2. Three.js 版本與引入方式

* **Three.js r149**（`three@0.149.0`，≥ v134 ✔），以 classic global build 從 CDN 載入：

  ```html
  <script src="https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js"></script>
  <script>window.THREE || document.write('<script src="https://unpkg.com/three@0.149.0/build/three.min.js"><\/script>')</script>
  ```

  jsDelivr 失敗時自動改用 unpkg 備援；兩者都失敗會顯示錯誤訊息而不是白畫面。
* 選用 r149 是因為它是最後一批仍提供 `build/three.min.js`（全域 `THREE`）的版本，可以不靠 ES module 直接以 `file://` 執行。燈光強度採用 r149 預設的 legacy（非物理單位）模式。
* 沒有使用 OrbitControls、後處理或任何其他函式庫，渲染一律使用 `THREE.WebGLRenderer`。

### 檔案結構

```
index.html        進入點、HUD 結構、載入 Three.js 與所有模組
style.css         全螢幕 canvas、HUD、小尺寸（embed）版面
main.js           App：建立場景、HUD / 鍵盤、requestAnimationFrame 主迴圈
js/utils.js       數學工具、種子亂數、Toon 材質 / 幾何快取、Canvas 貼圖
js/lamprig.js     LampRig：所有「黃昏亮燈」的發光材質與 PointLight 的總開關
js/materials.js   共用 Toon 材質調色盤（地面、屋頂、水、樹葉……會隨季節改色）
js/island.js      Island：浮空島、岩石底部、水晶、泰晤士河、瀑布、道路、樹、花、漂浮小岩石
js/bigben.js      BigBen：大笨鐘（伊莉莎白塔）與 4 面會走的時鐘
js/landmarks.js   Landmark 基底類別、LondonEye、TowerBridge、Parliament、Bus、Boat、路燈 / 電話亭
js/environment.js Clouds（雲層）、Balloon（熱氣球）
js/daynight.js    Sky（漸層天空、星空、太陽 / 月亮）與 DayNightCycle
js/weather.js     WeatherSystem：四季時間軸、參數混合、粒子物件池、霧氣、螢火蟲
js/audio.js       AmbientAudio：風聲 / 鳥鳴 / 蟋蟀 / 大笨鐘鐘聲
js/camera.js      CameraRig：自製拖曳旋轉相機
```

---

## 3. 日夜循環與四季：時間控制與過渡邏輯

主迴圈使用 `requestAnimationFrame` + `deltaTime`（`dt = min(實際幀間隔, 0.1s)`，切換分頁回來不會暴衝）。兩個時鐘彼此獨立：

### 3.1 日夜循環（`DayNightCycle`，每 **15 秒** 一圈）

```
phase = (phase + dt / 15) mod 1
phase 0.00 正午 → 0.25 日落 → 0.50 午夜 → 0.75 日出 → 1.00 正午
太陽仰角  e = cos(2π·phase)        (+1 正午, 0 地平線, −1 午夜)
```

* **色彩**：一張循環的關鍵影格表 `KEYS`（天頂色、地平線色、半球光天/地色與強度、太陽色與強度）。每幀找出 `phase` 所在的兩個相鄰影格，用「略微柔化的 smoothstep」插值，產生 **白天 → 黃昏 → 夜晚 → 黎明 → 白天** 的連續漸變。插值全程使用預先配置的 `THREE.Color`，沒有逐幀配置記憶體。
* **天空**：自訂 `ShaderMaterial` 漸層天空球（天頂/地平線/地平線下三色 + 太陽光暈 + 地平線霧帶），跟隨相機；**霧色 = 地平線色**，遠景會自然融入天空。夜晚星空（兩組星點交錯閃爍）依 `night` 淡入。
* **太陽 / 月亮**：以 `phase` 計算位置 `(sin a, cos a·0.7, −1.8)`（太陽）與其鏡像（月亮），貼圖 Sprite 隨相機位置保持固定距離；靠近地平線時太陽變橘紅、低於地平線淡出。真正的 `DirectionalLight`（太陽 + 帶陰影；月亮 + 偏藍冷光）使用同一個角度，太陽光強度在落下地平線時由 `smoothstep` 閘門淡出。
* **燈光自動開關**（`LampRig`）：

  ```
  lamp = smoothstep(0.19, 0.27, phase) × (1 − smoothstep(0.66, 0.73, phase))
  ```

  黃昏（金色時刻 0.19 起）開始漸亮、日落後全亮；**在日出（0.75）之前**（0.66 → 0.73）漸熄。`lamp` 同時驅動：大笨鐘鐘面 / 鐘樓拱窗、倫敦眼 LED 輪圈與座艙（夜間色相緩慢變化）、塔橋窗戶與吊索燈珠、國會大廈窗戶、巴士車燈、路燈燈泡（材質自發光 emissive）以及 4 盞 `PointLight`。各地標只需向 `LampRig` 註冊材質 / 燈光，不需要知道時間。黃昏亮燈時（開啟音效後）大笨鐘會敲三響。
* 手動「跳到下一時段」不是瞬間切換，而是以約 1.4 秒把 `phase` 快速掃過去，太陽 / 月亮 / 天色 / 燈光因此仍然是連續的。

### 3.2 四季（`WeatherSystem`，每季 **20 秒**，一輪 80 秒）

```
seasonPos = (seasonPos + dt / 20) mod 4
s = smoothstep(0.78, 1.0, frac(seasonPos))          // 每季最後 22 % 交叉淡入下一季
target weights: w[i] = 1 − s,  w[i+1] = s            // Σw = 1
w ← w + (target − w)·(1 − e^(−λ·dt))                // 指數平滑（λ=12；手動切換時 λ=1.7）
```

* 所有視覺參數都是 **加權和** `p = Σ w[i]·season[i].p`：草地 / 樹葉 / 屋頂 / 道路 / 河水 / 雲的顏色、霧濃度、陽光倍率、天空染色、花的盛開程度、樹冠大小、熱度 / 霧氣 / 寒冷係數。
* 因為平滑發生在「權重」上，所以 **自動輪替** 與 **手動跳季**（按鈕 / 鍵盤）都走同一條路徑，過渡一定連續（手動跳季約 2~3 秒完成）。
* 各季特徵：
  * **春**：霧濃度 ×4（`FogExp2`，黎明時再加濃 ×1.7）、地面低空霧氣 Sprite、淡綠天空染色、粉色櫻花樹與飄落的花瓣、地面花朵盛開、CSS 柔霧漸層。
  * **夏**：陽光 ×1.22、飽和的綠與藍、溫暖的天空染色、更大的太陽光暈、CSS 熱浪暖光，夜晚出現螢火蟲。
  * **秋**：橘紅楓樹、枯黃草地、暖色天空；**1000 片楓葉**（真實楓葉輪廓 `ShapeGeometry`）飄落。
  * **冬**：白雪覆蓋地面 / 屋頂 / 樹、河水結冰色、冷灰藍天空、**2600 片雪花**、CSS 冷色暈邊。

---

## 4. 粒子系統與效能優化策略

### 物件池與回收（楓葉 / 花瓣 / 雪花）

* 所有粒子在啟動時 **一次配置**（`InstancedMesh` ×2、`Points` ×1），執行期間不 `new` 任何物件 → 記憶體曲線持平，長時間運行不會有 GC 卡頓或洩漏。
* 每個粒子有 4 種狀態：`0 閒置`、`1 下落`、`2 著地`（在島上停留後縮小消失）、`3 淡出`（強度下降時）。
  * 離開體積底部或著地結束 → **回收**：若 `index < 目標數量` 就在頂部重生，否則進入閒置（零成本，迴圈中直接 `continue`）。
  * 目標數量 = `round(強度 × 池大小)`，強度就是該季的平滑權重 `w[i]`；季節切換時粒子數量連續增減（新生粒子 0.8 秒內縮放淡入、消失的粒子縮小淡出），不會「啪」地出現或消失。
  * 池中沒有存活粒子時 `mesh.visible = false`，整個池不進入渲染。
* **物理**（`ParticlePool.update`）：
  * 左右擺動 = 水平速度的正弦振盪 `v_x = wind + A·cos(ωt+φ)`，z 方向使用不同頻率造成 3D 螺旋感；
  * 飄落速度被擺動相位調製 `v_y = v·(0.8 + 0.2·sin(ωt+φ))`（葉子盪到側邊時下降變慢）；
  * 楓葉姿態：傾斜角隨擺動搖晃 + 繞垂直軸自轉 + 平面內扭轉（Euler `YXZ`），因此會翻面、閃動；
  * 風：緩慢變化的全域風 + 秋季陣風；出生點朝上風處偏移，使粒子飄過小島而不是飄出體積；
  * 著地偵測會跟隨島嶼上下浮動的高度。
* 雪花用 **自訂 `ShaderMaterial` 的 `Points`**（每點 `aScale` 屬性、圓形柔邊、支援 Three.js 霧效、夜間顏色變暗），單一 draw call；楓葉 / 花瓣用 `InstancedMesh` + `instanceColor`（單一 draw call、每片不同顏色）。
* 其他：陰影只開在太陽平行光（1536² PCFSoft）、粒子不投射陰影；重複幾何體 / 材質全部共用或快取；`pixelRatio` 上限 2，超大畫面自動降低；**自適應品質**——若連續 3 秒 FPS < 34，會自動降低粒子密度與 pixelRatio（只降不升，避免震盪）；HUD 以 5 Hz 更新，DOM 操作不在每幀進行。
* 右上角（小尺寸）/ 面板（大尺寸）顯示 FPS、draw calls、三角形數與目前存活粒子數。

---

## 5. 相機旋轉控制的實作方式（`CameraRig`）

自行實作的 orbit 控制，不依賴 OrbitControls：

* 使用 **Pointer Events**（滑鼠 / 觸控 / 觸控筆統一處理）並 `setPointerCapture`，canvas 設 `touch-action: none` 避免手機捲動搶事件。
* 單指 / 滑鼠：水平位移換算成方位角 `theta`（拖過整個畫面寬度 ≈ 300°），垂直位移輕微調整仰角 `phi`（限制 0.12–0.8 rad）；雙指捏合縮放；滾輪與方向鍵也可用。
* 放開後保留角速度並以 `e^(−3.2·dt)` 衰減（慣性）；閒置 3 秒後以 `smoothstep` 淡入緩慢自動環繞。
* 相機位置 = 球座標 `(theta, phi, distance)` + `lookAt(target)`；`distance` 依視窗長寬比自動計算（`setAspect`），在 320×200 的小 iframe 或直式手機上整座島都會落在畫面內。
* **拖曳期間渲染迴圈完全不受影響**——控制器只修改相機姿態，日夜、季節、粒子、水波、摩天輪、巴士仍持續動畫。

---

## 6. 小尺寸 Embed 預覽（320 × 200，16:10）

* `canvas` 為 100 % 視窗，`renderer.setSize(w, h, false)`，依 `resize` / `ResizeObserver` 更新相機比例、相機距離與粒子點大小（小畫面時粒子 / 點會等比放大以維持可見）。
* `@media (max-width: 520px), (max-height: 340px)` 啟用精簡版面：
  * 上方只有兩個小 chip（季節 + 模擬時間 / FPS + 粒子數）與 3 px 的四季進度條；
  * 下方一排 26 px 的 **純圖示按鈕**（4 季、時段、暫停、音效、除錯），總寬約 250 px，不會溢出 320 px；
  * 除錯面板與長提示在小尺寸隱藏，僅保留短提示 `↔ drag` 數秒後淡出；
  * 所有 HUD 都貼邊且半透明，主場景（大笨鐘、倫敦眼、塔橋）位於畫面中央不被遮擋。
* 新分頁 / 大視窗則顯示文字標籤、完整提示與除錯面板。

---

## 7. 加分項目對照

* ✅ `MeshToonMaterial` + 4 階漸層貼圖的強烈卡通渲染（岩石為面片著色 + 逐面亮度抖動）
* ✅ 雲層（3 層、繞島漂移）、泰晤士河波浪（頂點起伏 + 滾動波紋貼圖 + 河岸 + 兩道瀑布 + 遊船）
* ✅ UI 面板 / 鍵盤快捷鍵手動切換季節與時段
* ✅ FPS / 粒子數 / draw call 除錯資訊
* ✅ RWD（resize 自動調整比例、直式與小尺寸版面）
* ✅ Web Audio 程序化音效：風聲（秋冬較強）、日間鳥鳴（春夏）、夜間蟋蟀、黃昏鐘聲

## 8. 可調參數

`DayNightCycle.DAY_LENGTH`（15 s）、`WeatherSystem.SEASON_LENGTH`（20 s）、粒子池大小（`weather.js` 內 `new FlutterPool(..., 1000, ...)` / `new SnowPool(2600, ...)`）、`SEASONS` 表（顏色與各項係數）、`KEYS_RAW`（天空 / 光照關鍵影格）。
