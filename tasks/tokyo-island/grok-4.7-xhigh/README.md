# 浮空東京島 · 楓葉日夜

卡通風格的單頁 3D 場景：一座上下浮動的小島、島心的東京鐵塔、鳥居、神社、五重塔，以及旁邊另外漂著的富士山。楓葉與銀杏在空中旋轉飄落，天空每 15 秒走完白天 → 黃昏 → 夜晚 → 黎明。

## 如何啟動

不需要建置，也不需要後端。

1. 用瀏覽器直接打開 `index.html`（需能連上 jsDelivr 以載入 Three.js）。
2. 或在這個目錄啟動靜態伺服器後開啟：

```bash
python3 -m http.server 8080
```

然後打開 `http://localhost:8080/`。

操作：

- 滑鼠左鍵或觸控拖曳：旋轉視角（拖曳時動畫不會停）
- 滾輪：拉近 / 拉遠
- 雙擊：回到預設機位
- `F` 或右上角 `×1`：日夜循環 8 倍速 / 恢復
- `M` 或右上角 `音`：開關程序產生的環境音（預設關閉）

畫面上方會顯示時段、FPS、葉子數量，以及一條 15 秒循環的進度條。嵌入 320×200 預覽時，底部說明會收起，只留時段與兩個按鈕，避免擋住島。

## Three.js 版本與引入方式

- 版本：**r149**（`0.149.0`）
- 位址：`https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js`
- 方式：傳統 `<script>`，全域 `THREE`。沒有打包步驟，也沒有 ES module。

選 r149 而不是更新的 module 版，是因為 Chrome 用 `file://` 打開頁面時會擋本地 ES module。r149 是最後一批還提供瀏覽器全域 UMD 建置的版本，直接雙擊 `index.html` 就能跑。題目允許 v134 以上。

沒有使用外部貼圖。天空是 ShaderMaterial，瀑布條紋是 canvas 產生的 `CanvasTexture`，卡通階調是 5 階 `DataTexture`（`MeshToonMaterial` 的 `gradientMap`）。

## 日夜循環

`DayNightCycle.duration = 15` 秒走完一圈。`phase` 是 0 到 1，每幀：

```text
phase = (phase + dt * speed / 15) % 1
```

`dt` 來自 `THREE.Clock.getDelta()`，並上限 0.05 秒，避免分頁切到背景再回來時一次跳過整天。

時段（HUD 文字）：

| phase | 秒（1×） | 名稱 |
| --- | --- | --- |
| 0.00–0.24、0.86–1.00 | 0–3.6、12.9–15 | 白天 |
| 0.24–0.40 | 3.6–6.0 | 黃昏 |
| 0.40–0.68 | 6.0–10.2 | 夜晚 |
| 0.68–0.86 | 10.2–12.9 | 黎明 |

過渡不是切換，而是一串關鍵影格。相鄰兩格之間用 smoothstep 內插：天空頂 / 地平 / 下方雲海、霧色與遠近、環境光、半球光、太陽光色、雲與遠山的顏色。太陽方位是 `angle = phase * 2π`：`t = 0` 在頭頂，`t = 0.25` 在地平線（黃昏），`t = 0.5` 在地底，月亮走相反的向量。太陽高出地平才貢獻方向光；月亮相反。方向光強度會乘上這個「在地平線之上」的權重，所以日落是慢慢暗，不是突然關燈。

人工燈光是另一條曲線，不跟天空鍵綁在一起：

- `smoothstep(0.24 → 0.34)`：黃昏開始時東京鐵塔、神社、石燈籠點亮（共享的 `Mats.glow` 從暗玻璃 lerp 到暖黃，再加上 PointLight）
- `1 - smoothstep(0.56 → 0.66)`：在黎明（0.68）之前完全熄滅

按 `F` 只把 `speed` 設成 8，相位公式不變，所以快轉仍然是平滑的。

## 粒子與效能

`MapleLeafSystem` 用兩個 `InstancedMesh`（150 片楓葉 + 40 片銀杏，共 190）。每片的狀態在 `Float32Array` 裡：位置、自轉、角速度、擺動頻率、下落速度。動畫迴圈只更新這些數字，再用一個共用的 `Object3D` 寫入 instance matrix，不在幀內 `new` 網格或材質。

葉子低於 `y = -8` 時，同一個 index 被重生到島的上空（隨機水平位置）。這就是物件池：數量恆定，長時間跑不會累積物件。

其他作法：

- 幾何與卡通材質盡量共用（樹冠、雲朵、燈窗）
- 葉子不投影，影子只來自太陽方向光，入夜後關掉 shadow pass
- 裝置像素比在小預覽上限 1.35、一般畫面 1.75
- `ResizeObserver` 在 iframe 改尺寸時重設畫布，不必等整頁 `resize`
- 鳥、螢火蟲、雲的位移都寫進既有的 position / buffer，不每幀配置向量

葉子用 `MeshBasicMaterial` 加 instance color，翻轉時不會因為法線背光變成黑片；實體場景用 `MeshToonMaterial` 做色階。

## 相機旋轉

`OrbitRig` 自己實作，不依賴 OrbitControls（那些範例在 r150 之後沒有 UMD）。

相機在目標點外的球面上：

```text
x = target.x + r * sin(phi) * sin(theta)
y = target.y + r * cos(phi)
z = target.z + r * sin(phi) * cos(theta)
```

預設 `theta = 0.62`、`phi = 1.22`、半徑 40、視野角 48°，相機在目標的 +Z 側上方，看向島心。`theta = 0` 時相機落在 +Z。指標移動只改「目標角度」，`update(dt)` 每幀用 `1 - exp(-10 dt)` 把實際角度補間過去，所以拖曳中 `requestAnimationFrame` 仍在跑，松手後會緩緩停住。觸控與滑鼠都走 Pointer Events，並 `setPointerCapture`，拖出 iframe 也不會斷。

高度 ≤ 260 或寬度 ≤ 420（含 320×200）時，半徑改為 27、視野角 56°，讓鐵塔和島在小卡片裡仍然是主體。

## 檔案

- `index.html` 進入點
- `style.css` HUD，小尺寸會收起說明文字
- `main.js` 場景組裝、`requestAnimationFrame` 迴圈
- `util.js` 地形擾動、支柱、描邊
- `materials.js` 卡通漸層與共用材質
- `orbit.js` 拖曳相機
- `island.js` 浮島、池塘、樹、瀑布
- `tokyo-tower.js` 東京鐵塔
- `landmarks.js` 鳥居、神社、五重塔、富士山
- `scenery.js` 雲、遠山、鳥、螢火蟲
- `maple-leaves.js` 楓葉物件池
- `day-night.js` 15 秒日夜循環
- `audio.js` Web Audio 風聲、鳥鳴、蟲鳴
