# 浮空東京 · Floating Tokyo Island

一個用 **原生 HTML + CSS + Three.js** 寫成的卡通風格 3D 動畫場景：一座漂浮在雲海之上的小島，
島中央是東京鐵塔，周圍散落富士山、鳥居、五重塔與町屋聚落，數百片楓葉在空中旋轉飄落，
每 **15 秒**完成一次「白天 → 黃昏 → 夜晚 → 黎明 → 白天」的日夜輪轉。

沒有任何外部圖片／模型／音訊檔案：**所有紋理、幾何與音效都是程式即時產生的**。

---

## 1. 如何啟動 / How to run

**方法 A：直接開啟（最簡單）**

```
直接用瀏覽器開啟 index.html（double-click 即可，file:// 也能跑）
```

Three.js 是以 **classic script**（非 ES module）從 CDN 載入的，因此 `file://` 不會踩到
ES module 的 CORS 限制，不需要任何 server。首次開啟需要網路連線以取得 Three.js。

**方法 B：靜態 server（可選）**

```bash
python3 -m http.server 8080      # 然後開 http://localhost:8080
# 或
npx serve .
```

**離線使用（可選）**：把 `three.min.js`（r134）放在與 `index.html` 同層目錄即可，
載入器會在三個 CDN 都失敗後自動改用本地檔案。

> 建議瀏覽器：Chrome / Edge / Safari / Firefox 最新版（需要 WebGL）。
> 若 Three.js 無法下載，畫面會顯示明確的錯誤提示，而不是空白頁。

---

## 2. Three.js 版本與引入方式

| 項目 | 內容 |
| --- | --- |
| 版本 | **three r134（0.134.0）** |
| 形式 | UMD / classic `<script>`（`build/three.min.js`），全域 `THREE` |
| 來源順序 | jsDelivr(npm) → unpkg → cdnjs(`0.134.0`) → cdnjs(`r134`) → jsDelivr(gh) → 本地 `./three.min.js` |
| 為何選 r134 | 題目允許的最低版本，且仍提供 **UMD `three.min.js`**（較新版本已移除 UMD build，只剩 ES module，`file://` 直開會被 CORS 擋住） |
| 渲染器 | `THREE.WebGLRenderer`（`antialias: true`、`PCFSoftShadowMap`） |
| 額外依賴 | **無**。OrbitControls 也沒有使用，相機控制是自己實作的（見第 5 節） |

`index.html` 內的小型載入器會依序嘗試上述來源，成功後 resolve `window.ThreeReady`，
四個應用程式模組（`lib.js` / `world.js` / `systems.js` / `main.js`）以 `defer` 依序載入，
並在 promise resolve 之後才開始接觸 `THREE` 命名空間。

```
index.html
 ├─ lib.js       工具函式、調色盤、日夜關鍵影格表、程序化紋理、材質工廠
 ├─ world.js     SkyDome / CelestialBodies / StarField / ShootingStars / CloudBank /
 │               CloudSea / Island / TokyoTower / MtFuji / ToriiGate / Pagoda /
 │               Village / StoneLanterns / Forest / StonePath / World
 ├─ systems.js   MapleLeafSystem / Fireflies / DayNightCycle / CameraRig /
 │               AmbientAudio / PerfMonitor
 └─ main.js      App（renderer / 燈光 / render loop / resize / 品質階梯）+ Hud
```

---

## 3. 日夜循環：時間控制與過渡邏輯

### 3.1 相位（phase）

循環的唯一狀態是一個相位 `t ∈ [0,1)`，每一帧以 `dt` 推進：

```js
t = mod1(t + dt * speed / period);     // period = 15 秒
```

| `t` | 時刻 | 說明 |
| --- | --- | --- |
| 0.00 | 正午 | 太陽在天頂 |
| 0.25 | 日落 | 太陽在地平線 |
| 0.50 | 午夜 | 月亮在天頂 |
| 0.75 | 日出 | 太陽回到地平線 |

HUD 上的時鐘就是 `t` 的線性映射（`t=0 → 12:00`、`t=0.5 → 00:00`），
並顯示 `白天 / 金光 / 黃昏 / 暮色 / 夜晚 / 黎明 / 早晨` 七個階段名稱。

### 3.2 關鍵影格插值（平滑過渡的核心）

`lib.js` 的 `TI.SKY_KEYS` 是一張 **12 個關鍵影格**的表，每個 key 都完整定義了
天空三段漸層（`top / mid / bot`）、霧氣顏色、太陽／環境／半球光的顏色與強度、
雲層與遠山的色調、太陽光暈強度與星空透明度。

`DayNightCycle.sample(t)` 的做法（`systems.js`）：

1. 二分／線性找出 `t` 落在哪兩個 key 之間；
2. 算出區間內的 `u`，再套 **smoothstep** 緩動 `e = u²(3-2u)`；
3. 用同一個 `e` 一次插值**所有**欄位（顏色用 `Color.lerp`，純量用 `lerp`）。

因為每個 key 都是用 smoothstep 進出，整條曲線在 key 交界處斜率為 0，
所以不會出現「換色瞬間跳一下」的現象。實測一輪 15 秒 / 60fps 下，
天空顏色每一帧的最大變化量約 **0.015**（RGB 三通道總和，0–1 尺度），肉眼完全連續。

場景中所有會隨時間改變的東西都是由這個 state 物件驅動的：
天空 shader uniforms、`scene.fog.color`、`AmbientLight`、`HemisphereLight`、
主平行光的方向／顏色／強度、太陽與月亮的位置與透明度、星空、雲、遠山、水面、
楓葉的夜間自發光、以及環境音效的混音比例。

### 3.3 太陽與月亮

```js
sunDir  = normalize(sin(2πt)·0.94, cos(2πt), -sin(2πt)·0.34 + 0.07)
moonDir = -sunDir
```

那個常數 `+0.07` 讓軌道稍微偏離世界 Y 軸，避免正午／午夜時平行光方向與
`up` 向量平行而讓 shadow camera 退化（會造成一帧陰影閃爍）。

**只用一盞會投射陰影的平行光**：太陽在地平線以上時跟著 `sunDir`，
以下時改跟 `moonDir`（顏色在關鍵影格裡已經是冷藍色的月光）。
切換點附近用 `smoothstep(0, 0.14, |sunDir.y|)` 把強度壓到 34%，
所以日月交替時不會「跳一下」，而是自然的地平線昏暗。

### 3.4 燈光自動開關（黃昏亮燈 / 黎明前熄燈）

亮燈程度 `lamp ∈ [0,1]` 是一條明確的分段函式：

```js
if      (t < 0.205) lamp = 0;                                  // 白天：全暗
else if (t < 0.30 ) lamp = smoothstep(0.205, 0.29, t);         // 黃昏開始 → 漸亮
else if (t < 0.66 ) lamp = 1;                                  // 夜晚：全亮
else if (t < 0.74 ) lamp = 1 - smoothstep(0.66, 0.735, t);     // 黎明前 → 漸暗
else                lamp = 0;
```

- 日落在 `t=0.25`，亮燈從 `t≈0.205`（太陽剛要觸地、黃昏開始）就開始淡入；
- 日出在 `t=0.75`，燈在 `t≈0.735` **之前**就已經完全關閉，符合「黎明前自動關燈」。

`lamp` 一次驅動三類物件（由 `World` 的小型註冊表集中分派，新增景點不用改日夜程式碼）：

| 註冊方式 | 對象 | 效果 |
| --- | --- | --- |
| `ctx.glow(mat, color, max)` | 12 個材質 | `emissiveIntensity = max · lamp`（鐵塔骨架、觀景台窗、五重塔障子、町屋窗與暖簾、鳥居燈籠、石燈籠、金頂飾） |
| `ctx.light(light, base)` | 4 盞 `PointLight` | `intensity = base · lamp · EXPOSURE`，且 `lamp < 0.01` 時直接 `visible = false` |
| `ctx.halo(obj, max)` | 3 個 additive sprite / points | 鐵塔暖光暈、塔頂航警燈、石燈籠火光的 `opacity` |

此外東京鐵塔塔頂有獨立的**閃爍航空障礙燈**（`pow(sin(t·2.6), 6)`，約每秒一次），
並在亮燈瞬間觸發一次寺廟鐘聲（如果開啟音效）。

---

## 4. 粒子系統與效能優化策略

### 4.1 楓葉系統（`MapleLeafSystem`）

| 項目 | 做法 |
| --- | --- |
| 繪製 | 單一 `InstancedMesh`（`PlaneGeometry(1,1)`）＝**1 個 draw call**，最多 1200 片 |
| 外觀 | 192×192 canvas 即時繪製的**五裂楓葉（momiji）**：極座標取樣輪廓＋鋸齒邊＋葉脈＋卡通描邊 |
| 顏色 | `instanceColor` 給每片葉子獨立的秋色（紅／橘／金／緋），**只在初始化上傳一次** |
| 透明 | 用 `alphaTest: 0.45` 做鏤空，而非 `transparent: true` → 不進透明佇列、**不需要排序**、可寫深度 |
| 狀態 | 全部存在預先配置好的 `Float32Array`（位置、擺動半徑／相位／速度、落速、兩軸自轉、大小、停留計時） |
| 回收 | **物件池**：落到雲海下方（`y < -30`）或飄出 95 單位就原地重新播種，執行期間 **0 次配置、0 次 GC** |
| 數學物件 | 一組 `Matrix4 / Vector3 / Quaternion / Euler / Vector3` scratch 物件重複使用 |

**每片葉子的物理（`update()` 內有逐行註解）**

```
垂直： y -= fall · (1 - 0.45·sin(phase·0.7)) · dt      // 滑翔與下墜交替
水平： 以 (bx,bz) 為中心做 Lissajous 擺動（cos(φ)·r, sin(0.9φ+1.1)·0.8r）
       中心本身受全域風場（緩慢轉向）＋ 環島切向渦流推動
旋轉： rx、ry 自由自轉；rz = sin(φ)·0.6 與擺動同相 → 像鐘擺一樣翻飛
降落： 碰到草地（y ≤ 0.3 且 r < 13.4）就躺平停留 5–13 秒，再回到池子重新飄落
```

降落中的葉子會加上小島當下的浮動位移，所以**不會穿進草地或浮在半空**。
另外島上還鋪了 **170 片靜態落葉**（另一個 instanced mesh，1 個 draw call），
讓地面一直維持飽滿的秋色，而不需要靠大量粒子堆出來。

### 4.2 其他粒子

- **星空**：900 顆，自訂 shader（`aSize` / `aPhase` attribute）在 GPU 上做閃爍與大小衰減，1 draw call；
- **螢火蟲**：夜間 90 點，additive，白天 `visible = false` 直接跳過更新；
- **瀑布水霧**：90 點上升循環；
- **流星**：整個場景只有 **1 個** sprite 重複使用，夜晚隨機觸發（4.5–13 秒）。

### 4.3 幾何與 draw call 控制

| 物件 | 手法 |
| --- | --- |
| 東京鐵塔骨架 | 196 根支柱全部用 **instanced 單位圓柱**：用 `setFromUnitVectors` 把 (0,1,0) 轉到支柱方向，`compose(中點, 旋轉, (粗, 長, 粗))`，只要 **2 個 draw call** |
| 樹林 | 樹幹 / 樹冠 / 松樹各一個 instanced mesh（40 棵樹 → 3 draw calls），樹冠用 `instanceColor` 做秋色變化 |
| 雲 | 16 朵積雲 × 5 球 = 80 個 instance，1 draw call；每帧只更新 80 個矩陣 |
| 石燈籠 / 步道石 / 礁石 / 草叢 / 遠山 / 落葉 | 全部 instanced |
| 全場 | 約 **133–138 draw calls**、約 2.5–3 萬個三角形 |

### 4.4 長時間穩定性

- `requestAnimationFrame` + `deltaTime`，且 **`dt` 夾在 0.05 秒以內**：分頁切回來或 GC 卡頓時，
  模擬不會瞬移（葉子不會一次跳過整個島、日夜不會跳格）；
- 分頁隱藏時 `cancelAnimationFrame` 並 `AudioContext.suspend()`，回來再接上；
- 熱迴圈內**不配置任何物件**（上面提到的 typed array ＋ scratch 數學物件；
  連 HUD 時鐘字串都只在「分鐘」改變時才重新組字串），
  HUD 文字每 0.12 / 0.35 秒才寫入 DOM 一次，避免每帧觸發 layout；
- `TI.disposeTree()` 提供完整的 geometry / material / texture 釋放；
- 監聽 `webglcontextlost` 並顯示提示而不是讓畫面卡死。

### 4.5 自適應品質階梯（`PerfMonitor`）

每 0.5 秒統計一次 FPS；連續 3 次低於 40fps 就降一級，連續 10 次高於 56fps 就升一級（有遲滯，不會抖動）：

| level | pixelRatio 上限 | 楓葉數 | 陰影 |
| --- | --- | --- | --- |
| 0 | 2.0 | ×1.00 | on |
| 1 | 1.6 | ×1.00 | on |
| 2 | 1.25 | ×0.68 | on |
| 3 | 1.0 | ×0.45 | **off** |

楓葉基準量本身也會依 viewport 面積決定（320×200 → 300 片；一般視窗 → 450；大視窗 → 620），
並可用 🍁 按鈕在 low / medium / high 之間切換。

---

## 5. 相機旋轉控制的實作方式

沒有使用 OrbitControls，`CameraRig`（`systems.js`）是自己寫的，約 150 行：

- **輸入**：統一用 **Pointer Events**（滑鼠／觸控／觸控筆同一條路徑）。
  `pointerdown` 在 canvas 上註冊，`pointermove` / `pointerup` 註冊在 `window` 上，
  所以拖到畫面外再放開也不會卡住；CSS 的 `touch-action: none` 讓手機不會誤觸發捲動。
- **球座標**：相機位置由 `azimuth`（左右）、`polar`（上下）、`distance` 推算，
  每帧 `camera.position.set(...)` + `lookAt(target)`，target 固定在 `(0, 6.4, 0)`。
  - 左右拖曳 → `azimuth`（`-dx · 3.2 / size`，拖過整個畫面約轉 180°）；
  - 上下拖曳 → `polar`，**夾在 0.17 – 1.45 rad**，所以永遠不會鑽到島底下或翻過天頂。
- **慣性**：放手後保留最後的角速度，並以 `v *= exp(-4.2·dt)` 衰減（與 frame rate 無關）。
- **自動旋轉**：靜止 2.5 秒後用 `smoothstep(2.5, 5.5, idle)` 淡入一個很慢的自轉，
  任何輸入都會立刻歸零 `idle`，所以不會跟使用者「搶方向盤」。
- **縮放**：滑鼠滾輪（`pow(1.0012, deltaY)`）與雙指 pinch（兩個 pointer 的距離比值），
  範圍 0.52×–1.85×，並以 `dt·7` 的比例平滑趨近目標值。
- **鍵盤**：方向鍵微調、`R` 回到預設視角；雙擊畫面也會重置。
- **拖曳期間場景照常動畫**：所有輸入只改變狀態變數，render loop 完全不被阻塞。

### 自動取景（讓 320×200 也看得到完整場景）

`App.resize()` 把「島＋鐵塔」視為一個半徑 23 的包圍球，
同時計算**垂直**與**水平**視野需要的距離並取較大者：

```js
dist = max( R / sin(vFov/2), R / sin(hFov/2) ) · 0.92
```

因此 16:10 的 320×200 預覽與 1600×900 的視窗會得到**完全相同的構圖**（距離約 59 單位），
很窄很高的視窗則會自動往後退。`resize` 同時掛在 `window.resize`、`orientationchange`
與 `ResizeObserver`（iframe 被改大小時 `window.resize` 不會觸發）。

---

## 6. 操作說明 / Controls

| 操作 | 功能 |
| --- | --- |
| **拖曳**（滑鼠左鍵 / 觸控） | 左右旋轉視角、上下調整俯角 |
| **滾輪 / 雙指 pinch** | 縮放 |
| **方向鍵** | 旋轉視角 ｜ **R** 重置視角 ｜ **雙擊** 重置 |
| **Space** | 暫停／繼續日夜循環（場景其他動畫繼續跑） |
| **`[` `]`**（或 `-` `=`） | 循環速度 1× / 2× / 4× / 8×（15 / 7.5 / 3.75 / 1.875 秒一天） |
| **1 2 3 4** | 直接跳到 白天 / 黃昏 / 夜晚 / 黎明 |
| **L** | 楓葉密度 low / medium / high |
| **F** | FPS、楓葉數、draw call 的 debug 面板 |
| **M** | 環境音效開關 |
| **H / ?** | 說明面板 |

HUD 上的六個 icon 按鈕（⏸ / 速度 / 🍁 / 🔇 / 📈 / ?）與左上角時鐘（點擊可切換速度）
提供同樣的功能，所以純觸控環境也完全可用。

---

## 7. 小尺寸嵌入（320×200 / 16:10）

- HUD 只由四個角落的小元件組成（左上時鐘、右上 debug、左下工具列、右下說明抽屜），
  **彼此不可能重疊**，也不會溢出畫面；
- 四段 CSS media query（同時以 `max-width` 與 `max-height` 判斷）會把
  `--pad / --btn / --fs` 縮到 4px / 23–25px / 9–10px，並隱藏標題與所有長文字標籤
  （`.wide-only`），只留 icon；
- 320×200 時 HUD 實際佔用：左上約 62×25、右上約 80×25、左下 171×31，
  其餘畫面全部是 3D 場景；
- 說明面板**預設收合**，打開時高度上限 108px（200px 高時仍留白上方 56px，不會蓋住時鐘與 debug）；
- 工具列 6 顆按鈕在 320px 寬只佔 171px（`flex-wrap: nowrap`，不會換行或被裁掉），
  按鈕尺寸 ≥ 23px，仍可穩定點擊／觸控；
- 取景邏輯（第 5 節）保證在這個尺寸下島、鐵塔、富士山、鳥居、五重塔都完整入鏡。

---

## 8. 美術與技術細節

- **卡通渲染**：所有實體材質都是 `MeshToonMaterial` + 自製 3/4 階 `gradientMap`
  （`DataTexture` + `NearestFilter`），產生硬邊的色階；多數岩石與屋頂另外開 `flatShading`
  強化低面數的切面感。
- **天空**：自訂 `ShaderMaterial` 球殼，三段垂直漸層 + 太陽／月亮的雙層光暈
  （`pow(dot, 48)` 的核心 + `pow(dot, 5)` 的大氣散射）+ 微量 dither 防止色帶。
- **曝光**：Three.js 的 Lambert BRDF 會把輻照度除以 π，所以全域乘上
  `TI.EXPOSURE = 1.45`，讓受光面回到約 1.0× albedo、暗面約 0.67×（見 `lib.js` 註解）。
- **程序化紋理**（全部 canvas 即時產生，無外部檔案）：楓葉、柔光暈、水流條紋、
  月面坑洞、雲海薄片、以及 toon 色階 ramp。
- **島體**：`CylinderGeometry` 的頂點被 `θ` 的多頻率噪聲重新塑形（草地邊緣不規則、
  岩體向下收束並帶有岩階），再用 vertex color 做出由上到下的褐→深褐漸層。
- **景點**：東京鐵塔（instanced 桁架 + 兩層觀景台 + 天線 + Foot Town）、
  富士山（雪線用 vertex color 依方位抖動）、鳥居（含笠木弧度、額束、石階、紙燈籠）、
  五重塔（五層 + 檐板 + 相輪）、町屋聚落（切妻屋頂用三角柱、暖簾與窗戶會亮）、
  石燈籠步道、楓樹與松樹林、蓮池、瀑布（交叉雙面片 + UV 捲動 + 水霧）。
- **背景**：雲海兩層（緩慢對向漂移）、30 座遠山剪影、環島積雲、繞島飛行的碎岩。
- **音效（bonus，Web Audio API 即時合成）**：布朗噪音 + 低通掃頻的風聲、
  白天隨機鳥鳴、夜晚蟋蟀（34Hz tremolo 的帶通音）與偶爾的貓頭鷹、
  亮燈瞬間的寺廟鐘（4 個非諧和分音 + 4 秒指數衰減）。需使用者按 🔇 按鈕啟用（瀏覽器政策）。

---

## 9. 已完成的加分項目

- ✅ `MeshToonMaterial` + 自製 gradient ramp 的強烈卡通渲染
- ✅ 雲層（環島積雲 + 兩層雲海）與遠景山脈
- ✅ 鍵盤快捷鍵加速 / 暫停 / 跳段日夜循環
- ✅ FPS、楓葉數、draw call 的 debug 顯示
- ✅ RWD：`window.resize` / `orientationchange` / `ResizeObserver` + 自動取景
- ✅ 依日夜變化的 Web Audio 環境音效
- ✅ 額外：自適應品質階梯、葉子落地堆積、流星、螢火蟲、閃爍航警燈、寺廟鐘聲

## 10. 授權與素材來源

- 程式碼：本次作業原創。
- **外部素材：無。** 所有紋理（楓葉、光暈、水流、月面、雲）都是執行時用 Canvas 2D 畫出來的，
  所有幾何都由 Three.js 內建基本幾何體組合／變形而成，音效由 Web Audio API 合成。
- 唯一的外部依賴是 **Three.js r134**（MIT License, © three.js authors），由 CDN 載入。
