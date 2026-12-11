# 東京浮島 — Floating Tokyo Island with Maple Leaves 🗼🍁

卡通風格的 3D 動畫場景：漂浮空島上的東京鐵塔、鳥居、迷你富士山與三重塔，
伴隨大量楓葉飄落與每 15 秒一輪的日夜循環。
原生 HTML + CSS + Three.js，無任何其他框架、無後端。

---

## 如何啟動

直接用瀏覽器開啟 `index.html` 即可（Three.js 以 UMD classic script 從 CDN 載入，
`file://` 協定下也能正常運作，不需要 build 工具）。

也可使用任意 static server：

```bash
npx serve .          # 或
python3 -m http.server 8000
```

> 需要網路連線以載入 Three.js CDN。未使用任何外部紋理 / 模型 / 音訊素材，
> 所有視覺皆由程式內的基本幾何體 + 自產 DataTexture（toon 色階貼圖）構成。

**操作方式**
| 操作 | 效果 |
|---|---|
| 滑鼠拖曳 / 單指拖曳 | 旋轉視角（左右 + 上下） |
| 滾輪 / 雙指捏合 | 縮放距離 |
| `Space` 或 ⏸ 按鈕 | 暫停 / 播放日夜循環 |
| `F` 或 1×/2×/4× 按鈕、`1`~`3` 鍵 | 日夜循環加速 |
| `S` 或 📊 按鈕 | 顯示 FPS / 楓葉粒子數 |
| 閒置 4 秒 | 相機緩慢自動環繞 |

---

## Three.js 版本與引入方式

- **版本**：`three@0.152.2`（r152，符合「v134 或更新」要求）
- **引入**：`<script src="https://cdn.jsdelivr.net/npm/three@0.152.2/build/three.min.js">`
  （UMD build，classic script；刻意不用 ES module，讓 `file://` 直接雙擊開啟也可執行）
- OrbitControls **未使用外掛**，而是自行實作（見下文〈相機旋轉控制〉），
  因此不需載入 `examples/` 的任何附加檔案。

---

## 日夜循環：時間控制與過渡邏輯

實作於 `DayNightCycle` class（`main.js`）。

**時間控制**
- 正規化時間 `t = (elapsed / 15s) mod 1`，對應：
  `t=0` 白天 → `t=0.25` 黃昏 → `t=0.5` 夜晚 → `t=0.75` 黎明 → 回到白天。
- `elapsed` 以 `requestAnimationFrame` 的 `deltaTime` 累加（乘上可調 `speed`），
  因此暫停 / 加速 / 掉影格都不會造成狀態跳變。

**過渡邏輯（關鍵影格插值）**
- 4 個關鍵影格各定義完整視覺狀態：天空上/下漸層色、霧色、主光（太陽/月光）
  顏色與強度、半球環境光天/地色與強度、星星透明度、tone-mapping 曝光。
- 每影格依 `t` 找到所在區段，區段內以 **smoothstep 緩動**插值
  （顏色用 `Color.lerpColors`、純量用線性插值），所以天空、霧、光照
  全部連續漸變，任何時刻都不會跳色。
- 天空本身是一顆 `BackSide` 球體 + 自訂 shader，由插值後的上下兩色
  畫出垂直漸層，比單一背景色更有氛圍。

**太陽 / 月亮**
- 兩顆天體沿半徑 130 的大圓運行，角度 = `t·2π`，月亮相位差半圈。
- 主 `DirectionalLight`（含陰影）跟隨「位置較高」的天體：
  白天是暖色太陽光，夜晚自動變成冷色月光。

**燈光自動開關**
- 單一係數驅動所有夜燈：
  `lightFactor = smoothstep(0.19, 0.26, t) × (1 − smoothstep(0.66, 0.73, t))`
  → 黃昏開始平滑亮起，黎明前平滑熄滅。
- 東京鐵塔塔身材質自發光（emissive）、塔中點光源、頂端紅色航空警示燈（慢閃）、
  三重塔窗戶、兩座石燈籠（emissive + PointLight）都註冊到同一個係數上，
  點光源在係數趨近 0 時直接 `visible=false` 省掉光照運算。

---

## 粒子系統與效能優化策略

實作於 `MapleLeafSystem` class。

- **單一 InstancedMesh**：420 片楓葉共用一份 `ShapeGeometry`（程式繪製的
  簡化五裂楓葉輪廓）與一個 `MeshToonMaterial`，整個粒子系統只佔
  **1 個 draw call**；秋色（深紅/橘/金黃）用 per-instance color 一次設定。
- **固定大小物件池（零 GC）**：粒子狀態存放在預先配置的 `Float32Array`
  （Structure-of-Arrays）；葉子落出範圍（`y < −9` 或被風吹太遠）時，
  在**原本的槽位**重設參數重生，執行期間不新建任何物件，
  矩陣組裝也複用同一個 `Object3D` dummy → 長時間運行無記憶體成長。
- **粒子物理**（逐葉參數隨機化，整體自然）：
  - 下墜：`y -= fallSpeed·dt`（視為已達終端速度）
  - 左右擺動：`x,z = 錨點 + sin(time·freq + phase)·amp`（模擬空氣阻力飄盪）
  - 全域風場：`錨點x += wind·dt`，`wind = sin(time·0.13)·0.55` 緩慢變向
  - 翻滾：三軸各自不同角速度累加
- **其他效能措施**：pixelRatio 上限 2、陰影貼圖 1024、楓葉不投影、
  所有材質經 `ToonPalette` 快取共用、`deltaTime` 上限 0.05s
  （切回分頁不會爆衝）、FPS 顯示每 0.5s 才碰一次 DOM。

---

## 相機旋轉控制的實作方式

自行實作的 `OrbitRig` class（未使用 OrbitControls 外掛）：

- 相機以**球座標** `(radius, theta, phi)` 繞著注視點運行；
  Pointer Events 拖曳時把位移換算成目標角度（水平 → `theta`、垂直 → `phi`，
  `phi` 夾限在 0.25–1.5 rad 避免翻越天頂/穿入島底）。
- 滾輪與雙指捏合以**指數比例**調整目標半徑（夾限 14–55）。
- 每影格用**指數阻尼** `k = 1 − e^(−9·dt)` 讓目前值趨近目標值——
  與影格率無關的平滑手感；拖曳期間主迴圈照常跑，場景持續動畫。
- 閒置 4 秒後緩慢自動環繞，gallery 預覽卡片中不互動也有動態。

---

## 模組結構

```
main.js
├─ ToonPalette      共用 MeshToonMaterial 工廠（4 階 gradientMap、材質快取）
├─ OrbitRig         拖曳旋轉 / 縮放相機（自行實作）
├─ DayNightCycle    15s 日夜循環、關鍵影格插值、太陽月亮、燈光開關、星空
├─ Island           浮空島（草地/岩層/楓樹/碎岩）＋ 上下浮動動畫
├─ TokyoTower       東京鐵塔（幾何組合、夜間自發光、點光源、警示燈）
├─ Landmarks        鳥居、迷你富士山、三重塔、石燈籠
├─ MapleLeafSystem  InstancedMesh 楓葉粒子池
├─ CloudSystem      繞島卡通雲
└─ App              組裝、rAF+deltaTime 主迴圈、HUD、RWD resize
```

## Responsive / iframe 嵌入

- `resize` 事件即時更新相機 aspect 與 renderer 尺寸（RWD）。
- HUD 為極簡角落式 overlay：左上階段 chip、右下 3 顆控制鈕、左下可切換的
  FPS 面板，互不重疊、不遮擋主場景。
- `≤420px 寬或 ≤260px 高` 的 media query 進一步縮小 HUD；
  極小視窗時初始相機自動拉遠，確保 320×200 預覽中鐵塔完整入鏡且可拖曳操作。

## 素材來源

無外部紋理 / 模型 / 字型 / 音訊；所有幾何為 Three.js 內建 primitive，
toon 色階貼圖為程式產生的 `DataTexture`。
