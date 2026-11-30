# Floating Tokyo Island · 浮空東京島

卡通風格的 3D 浮空小島：東京鐵塔、富士山、鳥居、五重塔風格寶塔、飄落的楓葉，加上每 **15 秒** 一輪的日夜循環（白天 → 黃昏 → 夜晚 → 黎明 → 白天），景點會在黃昏自動亮燈、黎明前自動熄燈。

純原生 HTML + CSS + JavaScript + Three.js（WebGLRenderer），沒有任何其他框架，也不需要後端。

## 如何啟動

- **直接開啟 `index.html`** 即可（所有腳本都是 classic script，不使用 ES module，所以 `file://` 也能跑）。
- 或使用任何簡單的 static server，例如 `python3 -m http.server 8000` 後開啟 `http://localhost:8000`。
- 需要網路載入 Three.js CDN。若要離線使用，把 `three.min.js`（r147）放進 `vendor/three.min.js`，`index.html` 已設定為最後的 fallback。

### 操作

| 輸入 | 功能 |
| --- | --- |
| 滑鼠／觸控 **左右拖曳** | 旋轉視角（上下拖曳可小幅傾斜）；放開後有慣性 |
| 滾輪／雙指縮放 | 拉近拉遠 |
| `←` `→` | 鍵盤旋轉 |
| `Space` | 暫停／繼續日夜循環（楓葉與島嶼動畫不會停） |
| `+` / `-`（或 `]` / `[`） | 加速／減速日夜循環（0.25× … 8×） |
| `1` `2` `3` `4` | 跳到 正午 / 黃昏前 / 午夜 / 黎明前 |
| `M` | 開關環境音效 |
| `D` | 顯示／隱藏 FPS、楓葉數、draw call 資訊 |
| 底部時間條 | 點擊或拖曳可直接調整一天中的時間 |

## Three.js 版本與引入方式

- **Three.js r147.0**（≥ r134），透過 CDN 以 classic build 引入：
  `https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js`
  - 失敗時自動 fallback 到 unpkg，再到 `vendor/three.min.js`。
  - 選擇 r147 是因為它是仍提供 `build/three.min.js`（全域 `THREE`）的版本，能讓 `file://` 直接開啟，不會被 ES module 的 CORS 限制擋住。
- 沒有使用 OrbitControls 等 examples 檔案；相機控制自行實作（見下）。
- 沒有外部紋理或模型：楓葉貼圖、月亮、光暈、漸層 ramp 全部由 Canvas 程式產生；音效全部由 Web Audio 合成。

## 程式結構

```
index.html      載入順序與 HUD DOM
style.css       compact（320×200）預設版面 + 大畫面 media query
utils.js        數學工具、種子亂數、toon 材質工廠、geometry 合併 / 平面著色 / 描邊
landmarks.js    Landmark（基底類別）、TokyoTower、MtFuji、ToriiGate、Pagoda
island.js       Island（浮空島本體、池塘、水晶、浮石）、Scenery（楓樹/松樹）
leaves.js       MapleLeafSystem（InstancedMesh + 物件池）
environment.js  SkyDome、StarField、CelestialBodies（日月）、CloudLayer、DistantMountains
daynight.js     DayNightCycle
audio.js        AmbientAudio
camera.js       CameraRig（自製軌道控制）
main.js         App：renderer、場景組裝、HUD、rAF 主迴圈、效能調節
```

## 美術風格

- 全部使用 `MeshToonMaterial` + 4 階 gradient ramp，形成明顯的賽璐珞色階。
- 低多邊形「摺紙」質感：島底岩石、富士山、樹冠使用平面著色（flat normals）與頂點色（依高度漸層 + 每面微小亮度變化）。
- 反向外殼（inverted hull）墨線描邊（`addOutline`），強化卡通感。
- 日落橘紫、夜晚靛藍＋星空、黎明粉橘；夜晚時鐵塔、窗戶、燈籠、水晶以自發光 + 加法混合光暈（sprite）呈現，並有 PointLight 照亮周圍。
- 雲海、遠景山脈、池塘波紋、鐵塔頂端閃爍的航空燈、富士山腰環繞的雲霧。

## 日夜循環：時間控制與過渡邏輯

單一純量驅動整個系統：

```
phase p = (time mod 15 s) / 15 s      // time 每幀 += deltaTime * speed（暫停時不累加）
```

| p | 時刻 | 狀態 |
| --- | --- | --- |
| 0.00 | 12:00 | 白天（太陽在天頂） |
| 0.25 | 18:00 | **黃昏**（太陽貼地平線）—— 燈光開始亮起 |
| 0.50 | 00:00 | **夜晚**（月亮在天頂） |
| 0.75 | 06:00 | **黎明**（日出）—— 燈光早已熄滅 |
| 1.00 | 12:00 | 回到白天（首尾關鍵影格相同 → 無縫循環） |

**天空 / 霧 / 光線**：`daynight.js` 內有一張 keyframe 表（`SKY_KEYS`），每一格包含天頂色、地平線色、霧色與霧的近遠距離、太陽色與強度、半球光天空/地面色與強度、月光強度、星星亮度。每幀依 `p` 找到相鄰兩格，用 `smoothstep` 緩動後逐項 `lerp`，所以天空漸層、霧、環境光、定向光全部同步連續漸變。

**太陽與月亮**：角度 `θ = 2πp`，方向 = `axisA·cosθ + axisB·sinθ`（`axisB` 位於水平面，因此太陽剛好在 p=0.25 / 0.75 穿過地平線），月亮永遠在太陽正對面。兩個 DirectionalLight 跟著日月移動，強度乘上 `smoothstep(elevation)`，在地平線附近平順淡出，不會從地底打光、也不會突然跳亮。日月本體是面向相機的 sprite，位置跟隨相機（視為無限遠）。

**燈光自動開關**：`DayNightCycle.lampFactor(p, delay)`

```
on  = smoothstep(0.19 + delay, 0.27 + delay, p)    // 黃昏開始時亮起
off = 1 - smoothstep(0.62 - delay, 0.70 - delay, p) // 黎明前（0.77）完全熄滅
lamp = on * off
```

每個 `Landmark` 有各自的 `glowDelay`，所以鐵塔先亮、寶塔、鳥居、富士山雪頂、島底水晶依序亮起，熄燈則反向。`Landmark.setGlow(f)` 同時驅動 emissive 強度、PointLight 強度與光暈 sprite 透明度。**燈光永遠 `visible = true`，只改強度**，避免切換光源數量造成 shader 重新編譯而卡頓。

## 粒子系統（楓葉）與效能策略

`MapleLeafSystem`（`leaves.js`）

- **單一 `InstancedMesh`（1 個 draw call）**，最多 900 片，每片只是一個 Plane，貼上 Canvas 畫出的楓葉（含葉脈，`alphaTest` 做鏤空），每片以 instance color 上色（紅/橘/黃）。
- **物件池**：所有狀態存放在固定大小的 typed array（位置、下落速度、擺幅、擺動頻率/相位、旋轉、大小、狀態…）。建構後**不再配置任何物件**；更新迴圈只使用預先建立的 `Object3D` 暫存物件 → 無 GC 壓力。
- **物理（每幀，使用 deltaTime）**
  - 下落：`y -= fall * (0.75 + 0.25·sin(1.7φ)) · dt`（滑翔-失速的速度起伏），`φ = t·freq + phase`。
  - 左右擺動：水平速度 = 風 + `amp·freq·cos(φ)`，積分後位移為 `amp·sin(φ)` 的鐘擺式擺動；Z 方向用不同相位。
  - 風：多個低頻 sin 疊加成緩慢變化的陣風。
  - 旋轉：緩慢的 yaw 自轉 + `sin(1.3φ)` 的翻飛傾斜 + 隨擺動的 roll（Euler 順序 `YXZ`）。
- **回收機制**：落到島面（以島的真實不規則輪廓判斷）→ 平躺在隨浮動上下的島面約 2.5–6.5 秒 → 縮小 → 回到天空重生；飄出範圍、掉到島下方、或飄進岩體（原地快速縮小）也會被回收重生。重生時有淡入縮放，避免「突然出現」。
- **自適應品質**：楓葉數量依視窗面積決定（320×200 約 320 片、1080p 約 900 片）；`_governor` 每 0.5 秒量測 FPS，若連續 2 秒低於 40 FPS 就降一級（減少楓葉、降低 pixel ratio），穩定高於 57 FPS 超過 12 秒再升回。
- 其他優化：`frustumCulled=false` 的單一實例網格、鐵塔 ~150 根桿件合併成 2 個 mesh、草叢/花朵用 InstancedMesh、雲朵共用 3 種合併 geometry、所有 `Color/Vector3` 暫存物件重複使用、`devicePixelRatio` 上限 2、單一 1024 shadow map、HUD 文字只在變動時才寫入 DOM。
- `dt` 被限制在 0.1 秒內，切換分頁回來不會讓物體瞬移。

## 相機旋轉控制（`camera.js` / `CameraRig`）

- 自製軌道控制：相機以球座標（azimuth / elevation / distance）繞著島中心運動，每幀 `lookAt(target)`。
- 使用 **Pointer Events**（滑鼠、觸控、手寫筆通用）+ `setPointerCapture`，canvas 設定 `touch-action: none`。
- **左右拖曳 → azimuth**；上下拖曳 → 小幅 elevation（限制在 −0.3 … 1.1 rad）。旋轉靈敏度與畫面寬度成比例（小預覽也好拖）。
- 放開後以拖曳角速度做**慣性**，用 `exp(-k·dt)` 衰減（與幀率無關）；閒置 3.5 秒後緩慢自動旋轉。
- 滾輪與雙指 pinch 縮放（平滑插值）、方向鍵旋轉。
- **拖曳中場景持續動畫**：輸入事件只修改目標值，渲染與所有動畫都在 `requestAnimationFrame` 主迴圈中，不受輸入影響。
- `fit(aspect)` 依視窗長寬比計算相機距離，使整座島（鐵塔頂到島底）在任何比例（含 320×200、直式螢幕）都完整可見。

## 小尺寸嵌入（320×200）

- 預設（compact）版面：左上一個小的時間膠囊（顏色點 + 時間）、右側一排 28 px 圓形按鈕（暫停 / 速度 / 聲音 / 資訊）、底部 4 px 時間條。畫面中央完全不被遮住。
- 標題、鍵盤說明、debug 預設隱藏；「拖曳旋轉」提示在第一次操作或 7 秒後自動淡出。
- `min-width: 600px` 且 `min-height: 380px` 時才切換成完整版面（標題、置中的底部按鈕列、說明文字、FPS 資訊）。
- 楓葉數、pixel ratio 隨視窗大小與 FPS 自動調整。

## 環境音效（加分）

`AmbientAudio`（Web Audio API，完全合成，無音檔）：白天為風聲 + 隨機鳥鳴；夜晚漸入蟋蟀聲（4.3 kHz 載波 + 9 Hz 振幅調變）與低沉的和弦 pad。依日夜程度交叉淡入淡出。瀏覽器需要使用者手勢才能發聲，因此預設靜音，按右側 ♪ 按鈕（或 `M`）開啟。

## 已知限制 / 備註

- 需要支援 WebGL 的瀏覽器；若不支援會顯示錯誤訊息。
- 撰寫此專案的環境無法連線 CDN，也無法執行瀏覽器，因此**尚未在實際瀏覽器中做過截圖/執行驗證**；請以瀏覽器 console 為準。
