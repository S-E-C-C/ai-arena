# 🍁 浮空東京 · Floating Tokyo Island

卡通風格的 3D 浮空小島：東京鐵塔矗立島中央，周圍有富士山、鳥居與三層寶塔，數百片楓葉在空中飄落，
每 **15 秒**完成一次「白天 → 黃昏 → 夜晚 → 黎明」的日夜輪轉，黃昏自動亮燈、黎明前熄燈。
純 HTML + CSS + Three.js，無任何框架、無後端。

---

## 1. 如何啟動

**方式 A：直接開啟**
雙擊 `index.html` 即可（使用 Three.js UMD 版本與傳統 `<script>` 標籤，`file://` 下可正常執行，只需網路載入 CDN）。

**方式 B：簡單 static server（建議）**

```bash
# 任選一種
npx serve .
python3 -m http.server 8080
```

然後開啟 `http://localhost:8080/`。

### 操作

| 操作 | 功能 |
|---|---|
| 滑鼠左右拖曳 / 觸控拖曳 | 旋轉視角（上下拖曳調整俯角） |
| 滾輪 / 雙指縮放 | 拉近拉遠 |
| `Space` | 暫停 / 繼續日夜循環 |
| `→` `↑` / `←` `↓` | 日夜循環加速 ×2 / 減速 ÷2（0.25× ～ 16×） |
| `1` | 回到 1× |
| `D` | 顯示 FPS / 粒子數 / draw calls |
| `M` | 環境音效開關（Web Audio 程序化生成） |
| `H` | 說明面板 |
| `R` | 重設鏡頭 |

右下角的精簡控制列提供同樣功能（暫停、速度、音效、Debug、說明），在 320×200 的 iframe 預覽中亦可點擊 / 觸控。

---

## 2. Three.js 版本與引入方式

- **版本**：Three.js **r147**（`0.147.0`，符合 ≥ v134 要求）
- **引入**：CDN UMD build，掛在全域 `THREE`

```html
<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script>
```

- 若 jsDelivr 載入失敗，`main.js` 會自動改從 `unpkg.com` 載入；兩者都失敗則顯示錯誤訊息。
- 選用 UMD + 傳統 `<script>`（而非 ES module / import map）是為了讓 `index.html` **直接雙擊開啟**也能運作（Chrome 會封鎖 `file://` 下的外部 module script）。
- 顏色管理：啟用 `ColorManagement`（r147 為 `legacyMode = false`），`outputEncoding = sRGBEncoding`，程式亦相容更新版本的 `outputColorSpace` / `colorspace_fragment` 命名。
- **OrbitControls 未使用**，相機控制為自行實作（見 §5）。
- **未使用任何外部紋理**；楓葉為程式產生的 `ShapeGeometry`，光暈為 Canvas 繪製的漸層貼圖。

---

## 3. 專案結構（模組化）

```
index.html            入口、HUD 標記、script 載入順序
style.css             HUD / 控制列 / RWD 樣式
main.js               App：建立 renderer、組裝模組、rAF 主迴圈、鍵盤、自適應畫質
js/utils.js           數學工具、MeshToonMaterial 工廠、幾何合併（減少 draw calls）
js/DayNightCycle.js   日夜循環狀態機（只產生 state，不碰場景）
js/SkyDome.js         漸層天空 Shader、太陽、月亮、星空
js/Environment.js     Lighting（半球光 + 日/月 DirectionalLight + Fog）、Clouds、Mountains
js/Island.js          浮空島本體、楓樹、池塘、石燈、水晶、衛星浮石
js/TokyoTower.js      東京鐵塔（格狀桁架、觀景台、天線、PointLight）
js/Landmarks.js       Landmark 基底 + FujiLandmark / ToriiLandmark / PagodaLandmark
js/MapleLeafSystem.js 楓葉 InstancedMesh 粒子系統（物件池）
js/CameraControls.js  自製 Orbit 控制（Pointer Events、阻尼、自動旋轉）
js/AmbientAudio.js    Web Audio 程序化環境音（風、鳥鳴、蟋蟀）
js/HUD.js             DOM overlay 更新（節流 4 Hz）
```

資料流：`DayNightCycle.update(dt)` → `state` → `SkyDome / Lighting / Clouds` 套用顏色與方向 → `setNightFactor(state.lightsOn)` 控制所有景點燈光。

---

## 4. 日夜循環：時間控制與過渡邏輯

### 時間
- `period = 15` 秒；`time = (time + dt × speed) mod period`，`phase = time / period ∈ [0,1)`。
- `speed` 由鍵盤 / 按鈕調整，`paused` 時停止推進；所有動畫均以 `requestAnimationFrame` 的 `deltaTime` 驅動（限制 `dt ≤ 0.1s`，切換分頁回來不會跳格）。

### 相位配置

| phase | 階段 | 說明 |
|---|---|---|
| 0.00 – 0.36 | 白天 | 太陽於 0.20 到達天頂 |
| 0.36 – 0.53 | 黃昏 | 0.36 golden hour → 0.45 日落 → 0.53 暮光 |
| 0.53 – 0.90 | 夜晚 | 月亮升起、星星全亮 |
| 0.90 – 1.00 | 黎明 | 0.92 紫色破曉 → 0.95 日出 → 回到白天 |

### 關鍵影格插值（`DayNightCycle._evaluate`）
1. 9 組手工調色的 **keyframe**（天空頂/地平線/底部色、霧色與 near/far、太陽色與強度、半球光天/地色與強度、雲色、月光強度、星星透明度）。
2. 依 `phase` 找到前後兩個 keyframe（末→首會環繞）。
3. 區段內參數先經 **smoothstep** 緩和（每段起訖速度為零，避免接縫處出現折角）。
4. 顏色用 `Color.lerpColors`（線性空間）、數值用 `lerp`，寫入共用的 `state` 物件（**零配置**，不產生垃圾）。

### 太陽 / 月亮位置
`θ = 2π·phase + 0.1π`，`sunDir = normalize(cos θ, sin θ, −0.35)`，月亮為反方向。
θ = 0 日出（phase 0.95）、θ = π/2 天頂（phase 0.20）、θ = π 日落（phase 0.45）。
太陽 / 月亮網格放在距離 300 / 320 的位置（遠山半徑 ≤ 150，所以會「落到山後」），天空 Shader 以 `sunDir` 計算日光暈與月暈。

### 燈光自動開關（`state.lightsOn`）
```
lightsOn = smoothstep(0.43, 0.47, phase) × (1 − smoothstep(0.89, 0.92, phase))
```
- **黃昏開始（0.43 → 0.47，日落前）平滑亮起**：東京鐵塔泛光（emissive）+ 觀景台窗帶 + PointLight、鳥居紙燈籠 + PointLight、寶塔窗戶 + PointLight、富士山腳小屋窗戶、島上石燈、島底水晶。
- **黎明前（0.89 → 0.92，日出在 0.95）平滑熄滅**。
- 每個景點繼承 `Landmark`，統一透過 `setNightFactor(f)` 把 `f ∈ [0,1]` 乘到各自的 emissive 強度與光源強度。

### 光源配置
- `HemisphereLight`：天色 / 地色隨 keyframe 漸變，是夜間主要的環境光。
- 太陽與月亮各一個 `DirectionalLight`，**只有強度 > 0.03 的那一盞才 `castShadow`**，因此一般只有一張 shadow map 在工作，夜間則變成月光陰影。
- `THREE.Fog` 顏色 / 範圍隨 keyframe 漸變，使遠山自然融入天空。

---

## 5. 相機旋轉控制（自行實作，`CameraControls.js`）

- 使用 **Pointer Events**（滑鼠、觸控、觸控筆皆可），`pointerdown` 時 `setPointerCapture`，拖曳離開畫布也不會中斷。
- 水平位移 → 方位角 `azimuth`，垂直位移 → 極角 `polar`（限制 0.3 ～ 1.5 rad，不會鑽到島底）。
- 滾輪 / 雙指 pinch → 距離（16 ～ 80）。
- 目標值與實際值分離，每幀用 `damp(current, target, λ, dt)`（指數阻尼，幀率無關）逼近，拖曳手感平滑。
- 閒置 2.5 秒後自動緩慢旋轉。
- 相機位置以球座標求得後 `lookAt(target)`；**更新發生在主迴圈內**，拖曳過程中楓葉、浮動、日夜等動畫持續進行。
- 視窗較窄時（aspect < 1.4）自動拉遠距離，確保整座島在 320×200 等極小嵌入尺寸中仍完整可見。

---

## 6. 粒子系統與效能優化策略

### 楓葉（`MapleLeafSystem.js`）
- **單一 `InstancedMesh`**：700 片（小畫面 420 片）楓葉只需 1 個 draw call、1 次陰影 pass；每片顏色由 `setColorAt` 寫入 instance color（7 種秋色 + 隨機 HSL 微調）。
- **物件池 / 回收**：粒子陣列在建構時一次配置；掉到 `killY`（島底下方）或飄出半徑 27 的範圍時 **就地重生**在高空，不新增、不刪除物件，每幀零記憶體配置。`mesh.count` 可動態下調以降低模擬數量。
- **粒子物理**（有註解）：
  - 垂直：每片有自己的終端速度；用 `|flutter|` 調整下落速度，模擬葉片「平躺慢、側立快」的空氣阻力。
  - 水平：緩慢變化的全域風向 + 每片不同頻率 / 振幅的正弦擺動（兩軸頻率不同 → 8 字形飄移）。
  - 旋轉：三軸恆定角速度 → 翻滾。
- 矩陣以一個重用的 `Object3D` dummy 組合，`instanceMatrix` 設為 `DynamicDrawUsage`。
- 幾何為程式產生的 5 裂片楓葉 `ShapeGeometry`，略微拱起以便翻滾時光影有變化；夜間加一點 emissive 讓葉片在暗空中仍可辨識。

### 其他效能策略
- **幾何合併**：東京鐵塔上百根桁架（橙色 / 白色各一組）、步道石塊皆以 `Utils.mergeMeshes` 合併成單一 mesh。
- **共用材質 / 幾何**：雲、灌木、石燈、楓葉等共用 `MeshToonMaterial` 與 gradient map；toon 階調貼圖只建立一次。
- **陰影**：單一 2048（小畫面 1024）shadow map，僅投射太陽或月亮其中一盞；`normalBias` 避免痤瘡。
- **自適應畫質**：若 FPS 連續 3 秒低於 28，先把 `pixelRatio` 降為 1，再把楓葉模擬數降至 55%（暖機 4 秒後才生效，避開 shader 編譯抖動）。
- **DOM 節流**：HUD 文字每 0.25 秒更新一次；時間標籤僅在狀態改變時寫入。
- **無每幀配置**：日夜 `state`、天空 uniforms、相機向量、粒子 dummy 全部重用；`dt` 上限 0.1 秒。
- 長時間執行不會累積物件：沒有 `new Mesh` / 新增 scene child 的每幀操作，音效的鳥鳴節點在 `onended` 後斷線。

---

## 7. 美術設計要點

- **MeshToonMaterial + 4 階 NearestFilter gradient map** → 明確的賽璐璐色塊。
- 島體以角度函數擾動圓柱半徑，形成手繪般不規則輪廓；四層由草地 → 土壤 → 深土 → 岩盤漸深。
- 天空為自訂 Shader：地平線 / 天頂 / 地底三色漸層，加上太陽暖色霧暈與月亮冷色光暈。
- 黃昏橘粉、夜晚深藍紫、黎明紫粉的配色與霧色同步變化；夜間鐵塔橘色泛光、紙燈籠與寶塔窗戶暖黃、島底水晶冰藍，形成冷暖對比。
- 加分項：雲層（兩朵在島底下方飄過強化「浮空感」）、遠景低多邊形山脈、太陽/月亮/星空、鍵盤加速、FPS/粒子數 debug、RWD、日夜變化的 Web Audio 環境音（白天風聲 + 鳥鳴，夜晚蟋蟀 + 低頻和聲）。

---

## 8. Responsive / 嵌入

- `resize` 事件更新 renderer 尺寸與相機比例；窄畫面自動拉遠。
- 寬 ≤ 520px 或高 ≤ 340px 時進入精簡模式：標題隱藏、時間藥丸縮小、控制列為 5 個 26px 圖示按鈕靠右下、提示文字數秒後淡出。
- 320×200 時 HUD 僅佔四個角落，不互相重疊、不溢出，中央場景完整可見且可拖曳 / 觸控旋轉。

---

## 9. 素材來源

未使用任何外部圖片 / 模型 / 音訊。所有幾何為 Three.js 基本幾何體與程式產生的 Shape，貼圖為 Canvas 繪製，音效由 Web Audio API 合成。
