# 倫敦浮空島 · London Floating Island

以 **原生 HTML + CSS + Three.js（r134）** 實作的卡通風格 3D 場景：一座漂浮的倫敦小島，島中央是大笨鐘，周圍有倫敦眼、倫敦塔橋與其他地標；島上有春霧、夏日、秋楓、冬雪四季循環，以及每 **15 秒** 一次的日夜輪轉。整個專案不需要後端、建置工具或外部圖片檔。

---

## 1. 如何啟動

- **直接開啟**：雙擊 `index.html`（`file://` 即可）。所有 JavaScript 都是 classic script，沒有 ES module，所以不需要伺服器。
- **或使用簡易靜態伺服器**：在專案資料夾執行 `python3 -m http.server 8000`，再開啟 `http://localhost:8000/`。
- **需要網路**：Three.js 從 CDN 載入（見下一節）。

## 2. 檔案結構

```
index.html          入口：版面、控制列 HTML、CDN 載入與模組順序
style.css           版面與 HUD 樣式（含 320×200 嵌入的媒體查詢）
main.js             App：組裝所有模組、渲染迴圈、視窗尺寸、可見性、啟動
js/core.js          CONFIG、MathUtil、可重現亂數與雜訊、StaticBatch（幾何合併）、
                    MaterialFactory（卡通材質與夜燈登記）、TextureFactory（程序化貼圖）、
                    ParticlePool（對象池）
js/daynight.js      DayNightCycle（日夜時間、太陽/月亮、燈光、霧與天空）、SkySystem（天空球、星空、雲）
js/island.js        Island（地形、岩體、河流、道路、房屋、樹木、花朵、公車）、LAYOUT 佈局表
js/landmarks.js     Landmark（基底）、BigBen、LondonEye、TowerBridge、CityLandmarks
js/weather.js       SEASON_PROFILES、SeasonController、FallingParticles（楓葉/花瓣）、
                    SnowSystem、MistSystem、FireflySystem、WeatherSystem
js/camera.js        OrbitController（自訂軌道相機：拖曳、慣性、鍵盤、縮放）
js/audio.js         AmbientAudio（Web Audio 合成：風聲、蟲鳴、西敏寺鐘聲）
js/ui.js            Hud（按鈕、狀態標籤、快捷鍵、除錯面板）
```

## 3. Three.js 版本與引入方式

- **版本**：`three.js r134`（規格要求 v134 或更新版本）。使用 classic build：`build/three.min.js`，不使用 OrbitControls 或其他 addon。
- **引入**：`index.html` 依序嘗試三個來源，後一個只有在前一個沒有定義 `window.THREE` 時才會載入：
  1. `https://cdnjs.cloudflare.com/ajax/libs/three.js/r134/three.min.js`
  2. `https://cdn.jsdelivr.net/npm/three@0.134.0/build/three.min.js`
  3. `https://unpkg.com/three@0.134.0/build/three.min.js`

  備援使用 `document.write`，這樣 Three.js 會在應用程式腳本之前同步執行，順序不會錯亂。
- **渲染器**：只使用 `THREE.WebGLRenderer`。沒有其他 3D 框架、遊戲引擎、React 或 Vue。
- **外部素材**：沒有任何外部貼圖或音檔。楓葉、花瓣、光暈、霧氣、雪花的貼圖都以 canvas 程序化產生；音效用 Web Audio API 合成。

## 4. 功能對照（規格 → 實作）

| 規格項目 | 實作位置 | 說明 |
|---|---|---|
| 漂浮的卡通小島，會上下浮動 | `Island.update` | 整座島掛在同一個 group 下，`y = 0.35·sin(0.9t)`，並有 ±0.012 rad 的輕微搖擺 |
| 大笨鐘（島中央） | `BigBen` | 分段幾何（基座、塔身、鐘樓、尖塔），四面鐘的時針與分針依場景時間轉動 |
| 倫敦眼 | `LondonEye` | A 字支架 + 旋輪 + 32 個吊艙；吊艙每幀反向旋轉，保持直立 |
| 倫敦塔橋 | `TowerBridge` | 兩座橋塔、高架走道、橋面；橫跨泰晤士河 |
| 周圍的倫敦景點 | `CityLandmarks`、`Island` | 碎片大廈、小黃瓜、聖保羅大教堂、房屋、路燈、紅色電話亭、沿環形車道行駛的紅色公車 |
| 春：濕潤多霧 | `SEASON_PROFILES.spring`、`MistSystem` | 霧距離 14–100、霧氣光點、粉色櫻花樹冠與花瓣、偏冷綠色調 |
| 夏：炎熱晴朗 | `summer` 參數 | 霧幾乎消失、太陽強度 ×1.05、飽和度 1.2、暖色調；夜晚有螢火蟲 |
| 秋：楓葉飄落（旋轉與左右擺動） | `FallingParticles` | InstancedMesh 承載楓葉；每片有三軸旋轉與 sin/cos 擺動 |
| 冬：大量雪花 | `SnowSystem`、`winter` 參數 | Points 承載雪花（約 14/秒）；草地與樹冠雪覆蓋；冷色調、飽和度 0.62 |
| 四季平滑切換 | `SeasonController` | 30 秒一季，切換時以 4 秒 smoothstep 交叉淡化，粒子生成速率同步淡化 |
| 15 秒日夜循環 | `DayNightCycle` | `DAY_DURATION = 15`，見第 5 節 |
| 平滑過渡（天空、環境光、定向光、霧） | `DAY_TRACK` 關鍵影格 | 相鄰關鍵影格之間以 smoothstep 插值 |
| 黃昏亮燈、黎明前關燈 | `DayNightCycle._evaluate`、`setLampLevel` | 0.45→0.53 漸亮，0.87→0.95 漸暗；三座地標的 PointLight 與窗戶 / 鐘面的自發光同步 |
| 太陽與月亮隨時間移動 | `DayNightCycle._evaluate`、`SkySystem` | 太陽沿大圓軌道運行，月亮與太陽相對；兩者同時是光源與天空光暈 |
| 滑鼠左右拖曳旋轉視角 | `OrbitController` | 見第 8 節；拖曳時場景持續動畫 |
| 320×200、16:10 嵌入 | `style.css`、`App._fitDistance`、`OrbitController` | 見第 9 節 |
| 加分：MeshToonMaterial 卡通渲染 | `MaterialFactory` | 全部使用 `MeshToonMaterial` 搭配 4 階色階的 `gradientMap` |
| 加分：雲層與泰晤士河波動 | `SkySystem._buildClouds`、`Island._updateWater` | 雲為三種合併幾何的變體；河面每幀以兩組正弦波改變頂點高度與亮度 |
| 加分：UI 面板與快捷鍵 | `Hud` | 季節、日夜、暫停、音效、除錯面板；快捷鍵見第 10 節 |
| 加分：粒子數 / FPS 除錯資訊 | `Hud.updateInfo` | 按 ⓘ 或 `I` 開啟；顯示 FPS、draw call、三角形數、粒子數、季節、相位、像素比 |
| 加分：RWD | `App._resize`、`ResizeObserver` | 容器尺寸變化時重新設定渲染尺寸與相機距離 |
| 加分：Web Audio 環境音 | `AmbientAudio` | 風聲、夏夜蟲鳴、黃昏與黎明的鐘聲；第一次按 🔈 才會啟動（瀏覽器規定） |

## 5. 日夜循環：時間控制與過渡

### 5.1 時間模型
- `elapsed`（秒）累加模擬時間；`phase = fract(elapsed / 15)`，範圍 `[0, 1)`。
- 開場從正午（phase 0.25）開始。

| phase | 顯示時刻 | 時段 | 事件 |
|---|---|---|---|
| 0.00 | 06:00 | 日出 | — |
| 0.25 | 12:00 | 正午 | — |
| 0.45 → 0.53 | ≈16:48 → 18:43 | 黃昏，燈光漸亮 | **dusk**（約 phase 0.49 時播放西敏寺鐘聲） |
| 0.50 | 18:00 | 日落 | — |
| 0.75 | 00:00 | 午夜 | — |
| 0.87 → 0.95 | ≈02:53 → 04:48 | 黎明前，燈光漸暗 | **dawn**（約 phase 0.91 ≈ 03:50 時播放鐘聲） |

大笨鐘的時針與分針以 `hours = phase·24 + 6` 轉動，所以鐘面會顯示場景內的時間。

### 5.2 太陽與月亮
- 太陽沿大圓軌道運行：`sunDir(p) = −cos(2πp)·S0 + sin(2πp)·U`。
  - `S0 = (0.447, 0, −0.894)`：水平的日落方向，位於島的後方，所以夕陽在鏡頭中看得見。
  - `U = (0.195, 0.976, 0.097)`：天頂方向，略偏向前方，讓正午時島的正面也受光。
- 月亮是 `moonDir = −sunDir`，與太陽相對。
- 太陽和月亮同時是：
  - 光源：太陽是唯一會投影的 `DirectionalLight`（陰影貼圖 1024²，只涵蓋島）；月光是冷色、不投影的 `DirectionalLight`。
  - 天空中的光暈：太陽與月亮的 `Sprite`，位於同一方向；低於地平線時淡出。
- 高度低於地平線時，太陽強度乘上 `smoothstep(−0.10, 0.12, sinSun)`，所以地平線下的太陽不會照亮島的底部。

### 5.3 過渡邏輯
- **關鍵影格**：`DAY_TRACK` 有 11 個關鍵影格，每個包含天空頂部色、地平線色、太陽色與強度、環境光色與強度、月光強度、星空比例。
- 每一幀找到相位所在的兩個關鍵影格，用 `smoothstep(p0, p1, p)` 插值。顏色用 `Color.lerpColors`。
- **燈光**：`lampLevel = smoothstep(0.45, 0.53, p) · (1 − smoothstep(0.87, 0.95, p))`。
  - 大笨鐘、倫敦眼、塔橋的 PointLight 強度 = `k · lampLevel`。
  - 窗戶、鐘面、吊艙、路燈的自發光 = `max · lampLevel`，透過 `MaterialFactory.setLampLevel` 統一設定。
  - 燈光只改變 uniform，**不增減光源數量，因此不會觸發 shader 重新編譯**（重編譯會造成卡頓）。
- **快轉**：按 `N` 或 🌙 按鈕會以 `FAST_FORWARD_RATE = 0.7` 循環 / 秒 的速度前進到午夜或正午，所以過程看得見，不會突跳。暫停時也能快轉。

## 6. 四季氣候：時間控制與過渡

- 每季持續 `SEASON_DURATION = 30` 秒，一年 120 秒，循環：春 → 夏 → 秋 → 冬 → 春。
- 季節切換用 `SEASON_BLEND = 4` 秒的 smoothstep 交叉淡化。過渡從**畫面上當下的狀態**開始（`from = current`），所以中途切換也不會跳動。
- 一個 `env` 物件保存目前的所有環境參數：草地與樹冠色、雪覆蓋、霧距離、色調與飽和度、太陽與環境光倍率、雲色、粒子生成速率、風力、螢火蟲強度。數字欄位直接插值，顏色欄位用 `Color.lerpColors`。
- **粒子生成速率**同樣會淡化。例如秋轉冬時，楓葉生成率從 12 降到 0，雪花生成率從 0 升到 14，已生成的楓葉會自然落完。

| 季節 | 霧（near / far） | 草地 / 樹冠 | 粒子 | 色調與其他 |
|---|---|---|---|---|
| 春 | 14 / 100，霧氣 0.9 | 嫩綠 / 櫻花粉，花朵盛開 | 花瓣 3.2/秒 | 偏冷綠色調，飽和度 0.8 |
| 夏 | 60 / 180（幾乎無霧） | 飽和綠 / 深綠，花朵盛開 | 夏夜螢火蟲 | 暖色調，飽和度 1.2，太陽 ×1.05 |
| 秋 | 30 / 120，霧氣 0.3 | 金黃 / 橘紅，花朵凋謝 | 楓葉 12/秒 | 暖橘色調，風力 0.8 |
| 冬 | 30 / 115，霧氣 0.3 | 雪白 / 雪白，樹冠縮小至 64% | 雪花 14/秒 | 冷藍色調，飽和度 0.62，太陽 ×0.75，雪覆蓋 1 |

- 天空與霧的顏色：先取日夜系統算出的顏色，再套用季節的色調（`tint`）與飽和度（`sat`）。霧的顏色就是地平線顏色，因此島會與天空無縫融合。

## 7. 粒子系統與效能優化

### 7.1 粒子系統
| 系統 | 實作 | 容量 | 回收方式 |
|---|---|---|---|
| 楓葉 | `InstancedMesh`（一次 draw call） | 300 | 落到 y = −19，或存活超過 40 秒 → `ParticlePool.release`，矩陣寫入零（隱藏） |
| 櫻花瓣 | `InstancedMesh` | 150 | 同上（存活 50 秒） |
| 雪花 | `THREE.Points` + 位置陣列 | 520 | 落到 y = −20，或存活超過 45 秒 → 移到 y = −1000 |
| 春霧 | `Points`（64 個柔和光點），整體緩慢旋轉 | 固定 | 不需逐點更新 |
| 螢火蟲 | `Points`，加法混合，Lissajous 軌跡 | 36 | 固定 |

- **對象池**（`ParticlePool`）用堆疊式 free-list 管理索引：`acquire()` / `release()` 都是 O(1)，不配置記憶體。池滿時 `spawn` 直接放棄，不會丟出例外。
- **生成數量**：每種粒子用一個累加器：`acc += rate·dt`，每滿 1 就生成一個。
- **運動**：下落與風的漂移用積分（`pos += v·dt`）。擺動用 `A·sin(ω·age + φ)`，左右擺與前後擺頻率不同，看起來比較自然。
- 楓葉的三軸旋轉用 `Euler → Quaternion → Matrix4.compose`，在 `FallingParticles` 內重複使用同一組暫存物件，不做逐幀配置。

### 7.2 效能策略
- **靜態幾何合併**（`StaticBatch`）：房屋、樹幹、路燈、大笨鐘的窗戶等永不移動的小幾何，按材質合併成少數幾個 `Mesh`。動態物件（指針、輪子、吊艙、公車、樹冠）則保持獨立。
- **材質共用**：`MaterialFactory.toon()` 快取相同參數的材質；所有材質共用同一張 4 階 `gradientMap`。
- **燈光數量固定**：總共 8 盞（太陽、月光、補光、環境光、半球光、3 盞 PointLight）。只改強度與顏色，不增減光源。
- **陰影**：只有太陽投影，貼圖 1024²，範圍只涵蓋島。
- **每幀不配置新物件**：所有 `Vector3`、`Matrix4`、`Quaternion`、`Color` 暫存物件都事先建立並重複使用。會配置的情況只有兩種：`Island._updateFlowers`（花朵盛開程度改變時，門檻 0.01）與音效節點（播放後由瀏覽器回收）。
- **時間守門**：`dt` 限制在 0.1 秒以內，避免分頁切換後的大跳躍。模擬時間與真實時間分離，暫停只凍結模擬。
- **不可見時停止工作**：`IntersectionObserver` 偵測 canvas 不在視窗內時，略過整個更新與渲染。
- **自動降畫質**：每 3 秒檢查一次平均幀間隔。超過 30 ms 就把像素比降 0.25（下限 0.75），低於 17.5 ms 再逐步恢復（上限 1.5）。
- **長時間運行**：季節時鐘與日夜時鐘用取模（`MathUtil.mod`）保持在一年 / 一天之內；粒子池容量固定；設計上沒有每幀建立或銷毀 GPU 資源；螢幕上的 canvas 貼圖只在啟動時產生一次。
- **估計的 draw call**：約 150 個（含陰影 pass）。這是依幾何數量推估，未實測。

## 8. 相機旋轉控制（OrbitController）

- 不使用 `OrbitControls`，自行實作。相機位置 = `target + 球座標(azimuth, elevation, distance)`，每幀呼叫 `camera.lookAt(target)`。
- **水平拖曳** → 改變 `azimuth`（繞島旋轉）；**垂直拖曳** → 改變 `elevation`（限制在 4° 到 40°）。
- 使用 **Pointer Events**，滑鼠、觸控與觸控筆共用同一套程式碼。canvas 設定 `touch-action: none`，拖曳時不會捲動嵌入的頁面。
- **慣性**：放開時保留速度，速度以 `exp(−4·dt)` 衰減。停頓超過 120 ms 才放開，則沒有慣性。
- **閒置自動旋轉**：4 秒沒有互動就以 0.12 rad/s 慢速環繞（`R` 鍵切換）。
- **縮放**：`Ctrl + 滾輪`、雙指捏合（範圍 0.6～1.5 倍）。一般滾輪不攔截，避免干擾頁面捲動。
- **拖曳時場景持續動畫**：相機使用真實時間更新，模擬照常推進。

## 9. 響應式與嵌入（320×200、16:10）

- **版面**：`.app` 是直向 flex，上方 `.stage`（3D 畫布）佔剩餘高度，下方 `.controls`（控制列）獨立。畫布永遠不會被控制列蓋住。
- **尺寸計算**（320×200 視窗）：控制列高約 42 px（按鈕 30 px 加上內距），畫布高約 158 px，寬 320 px。兩組按鈕各 4 個，每個 ≥ 30 px，總寬約 294 px，在 320 px 內。
- **小尺寸模式**：`@media (max-width: 480px), (max-height: 300px)` 時隱藏左上角的狀態標籤、右上角的提示與按鈕文字，只保留圖示。≤ 360 px 時再縮小間距。
- **相機距離**：依 `aspect` 計算，`distance = max(H / tan(fov/2), W / (aspect · tan(fov/2)))`，保證島在垂直與水平方向都在取景內。
- **除錯面板**：預設隱藏。在小尺寸開啟時，字級縮為 9 px，貼在右下角。這是使用者主動開啟的，不會自動遮住場景。
- 所有容器都設定 `min-width: 0` / `min-height: 0`，避免 flex 子元素撐破版面。

## 10. 快捷鍵與操作

| 按鍵 / 操作 | 功能 |
|---|---|
| `1` `2` `3` `4` | 春 / 夏 / 秋 / 冬 |
| `Space` | 暫停 / 繼續（時間、季節、粒子都會凍結） |
| `N` | 跳到夜晚或白天（快轉） |
| `M` | 開關環境音效 |
| `I` | 開關除錯資訊 |
| `R` | 開關閒置自動旋轉 |
| `0` 或 `Home` | 重設視角 |
| `←` `→` 或 `A` `D` | 旋轉視角 |
| 滑鼠 / 觸控拖曳 | 左右旋轉、上下傾斜 |
| `Ctrl + 滾輪`、雙指捏合 | 縮放 |

控制列按鈕的 `title` 屬性也會顯示對應的快捷鍵。

## 11. 可調整的參數

`js/core.js` 的 `CONFIG`：`DAY_DURATION`（15）、`SEASON_DURATION`（30）、`SEASON_BLEND`（4）、`FAST_FORWARD_RATE`、`SEED`（島上佈局的固定種子）、`CAMERA_FOV`、`FRAME_HALF_HEIGHT` / `FRAME_HALF_WIDTH`。
季節參數在 `js/weather.js` 的 `SEASON_PROFILES`，日夜關鍵影格在 `js/daynight.js` 的 `DAY_TRACK`，地標與街景位置在 `js/island.js` 的 `LAYOUT`。

## 12. 驗證狀況與已知限制（請閱讀）

誠實說明目前的驗證範圍：

- **未在真實 WebGL 畫面中目視驗證。** 開發環境的沙箱封鎖了 CDN 連線，因此無法下載 Three.js；瀏覽器（headless Chromium）也因沙箱權限無法啟動。所以：
  - 光照的亮度、色調與卡通質感，是依 r134 的渲染公式與數值推估的，**未經肉眼確認**，可能需要微調 `DAY_TRACK`、`SEASON_PROFILES` 與各光源強度。
  - FPS 與記憶體曲線**沒有實測**，效能部分是依設計與估計數量（例如 draw call 約 150）推論的。
- **已驗證的部分**：
  - 以 JavaScriptCore 載入全部 JS（與 `index.html` 相同順序），並以 Proxy 模擬 Three.js 的 API，連續執行 **2 分鐘模擬時間**，沒有任何例外。
  - 季節循環（春→夏→秋→冬→春）、楓葉與雪花的生成與回收、粒子池回到空閒狀態、季節交叉淡化的數值（例如霧距離在 4 秒內 100→180 平滑變化）。
  - 日夜數值（用真實的 Vector3 / Color 替身計算）：正午太陽在上、日落時太陽位於島後方、午夜月亮在上；黃昏燈光在 phase 0.49 開啟，黎明前在 0.91 關閉。
  - 暫停時模擬時間不前進；暫停時仍可快轉；按鈕與快捷鍵都會觸發對應功能。
  - 320×200 的版面以 CSS 規則與尺寸計算確認，**沒有在瀏覽器中量測**。
- **太陽與月亮的可見性**：相機取景的仰角有限，所以正午的太陽與午夜的月亮在畫面之外。太陽在日落時會出現在島後方的地平線附近（畫面右側），月亮在日出時出現在同一位置。拖曳視角或傾斜相機可以看到其他時段的位置。它們的位置確實隨時間移動，但不是任何時刻都在畫面內。
- **泰晤士河、地標、房屋的位置**是手工配置的簡化版本，不是地理上精確的比例。

## 13. 授權與來源

- 本專案的程式碼與美術（全部程序化產生）為原創，沒有使用外部圖片或音檔。
- Three.js 為 MIT 授權，由 CDN 載入，版權屬於 three.js 作者。
