# AI Arena — 測試覆蓋矩陣 / Coverage Matrix

> 由 `tasks.json` 自動產生（gallery manifest）。來源 main commit `45af07a21e3ece289b8782ea2c193eb9528ce2a0`，共 **118** 筆提交、5 個 task。
> 產生時間 2026-12-09T19:58:02.293Z（snapshot，由 gallery manifest `tasks.json` 自動產生）。

**Y 軸** = 模型（依 provider 分組）　**X 軸** = 測試 task　**格內** = 已測的 effort 等級。

Effort 代碼：**L** low · **D** medium · **H** high · **X** xhigh · **M** max　｜　`·` = 未測。每格可含多個等級（例：`H M` = 同時有 high 與 max）。

Tasks（X 軸）:

- **Cube** — `spinning-cube` · 旋轉立方體 (Three.js)
- **Balls** — `bouncing-balls` · 彈跳球動畫 (Canvas)
- **Savannah** — `savannah-ecosystem` · 非洲大草原生態系統 (Canvas 2D)
- **Tokyo** — `tokyo-island` · 漂浮東京島與楓葉 (Three.js)
- **London** — `london-island` · 漂浮倫敦島與四季天氣 (Three.js)

## Claude  ·  Anthropic  ·  client: claude-code

| Model | Cube | Balls | Savannah | Tokyo | London | 筆數 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Fable 5 | · | · | M | M | H M | 4 |
| Opus 4.6 | · | · | M | M | · | 2 |
| Opus 4.8 | L H | L H | M | M | · | 6 |
| Sonnet 5 | · | · | M | M | · | 2 |
| Fable 5.1 | · | · | H | H | · | 2 |
| Fable 5.2 | · | · | H M | · | · | 2 |
| Haiku 5.5 | · | · | H M | H | H M | 5 |
| Opus 5 | · | · | H M | H M | H M | 6 |
| Opus 5.5 | · | · | H M | H M | H M | 6 |
| Sonnet 5.5 | · | · | H M | H M | H M | 6 |

## ChatGPT / GPT  ·  OpenAI  ·  client: codex

| Model | Cube | Balls | Savannah | Tokyo | London | 筆數 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| GPT-5.5 | · | · | D X | D X | · | 4 |
| GPT-5.6 Terra | · | · | H M | H M | H M | 6 |
| GPT-5.6 Luna | · | · | H M | H M | H M | 6 |
| GPT-5.6 Sol | · | · | H M | H M | H M | 6 |
| GPT-6 Astra | · | · | H M | H M | H M | 6 |
| GPT-6 Luna | · | · | H M | H M | H M | 6 |
| GPT-6 Sol | · | · | H M | H M | H M | 6 |
| GPT-6.1 Sol | · | · | H M | H M | H M | 6 |
| GPT-6.1 Terra | · | · | H M | H M | H M | 6 |
| GPT-6.2 Astra | · | · | H M | H | H | 4 |
| GPT-6.2 Sol | · | · | H M | H M | H M | 6 |

## Gemini  ·  Google

_尚無提交 (no submissions yet)_

## Grok  ·  xAI  ·  client: grok

| Model | Cube | Balls | Savannah | Tokyo | London | 筆數 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Grok 4.5 | · | · | H | H | H | 3 |
| Grok 4.6 | · | · | H | H | H | 3 |
| Grok 4.7 | · | · | H | H | H | 3 |

## Kimi  ·  Moonshot AI  ·  client: opencode

| Model | Cube | Balls | Savannah | Tokyo | London | 筆數 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Kimi K3 | · | · | M | M | M | 3 |

## Cursor  ·  Cursor  ·  client: cursor

| Model | Cube | Balls | Savannah | Tokyo | London | 筆數 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Composer 2.5 | · | · | M | M | M | 3 |

## 合計 / Totals

| | Cube | Balls | Savannah | Tokyo | London | 全部 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| 提交數 | 2 | 2 | 42 | 38 | 34 | 118 |
| 不同模型 | 1 | 1 | 26 | 25 | 20 | 26 |

## 成本 / Cost (USD) by model × effort

每個 campaign task 一張圖：**X** = 模型 × effort，**Y** = 卡片成本（gallery 公式的 estimated API-equivalent，USD；訂閱實付為 $0）。依成本由高到低排序。沒有可計價 token 的提交（舊模型／已裁指標）不入圖，另列於圖下。

### Savannah — `savannah-ecosystem`

```mermaid
xychart-beta
    title "Savannah: cost (USD) by model x effort (30 costable configs)"
    x-axis ["Fable 5 (Max)", "Fable 5.2 (Max)", "Opus 5 (High)", "Opus 5.5 (Max)", "Fable 5.2 (High)", "Opus 5 (Max)", "Sonnet 5.5 (Max)", "GPT-6 Astra (Max)", "Fable 5.1 (High)", "Opus 5.5 (High)", "Grok 4.7 (High)", "GPT-6.2 Astra (Max)", "GPT-6 Astra (High)", "Grok 4.6 (High)", "Sonnet 5.5 (High)", "Sonnet 5 (Max)", "GPT-6.2 Astra (High)", "GPT-6 Sol (Max)", "GPT-6.1 Sol (Max)", "GPT-6.2 Sol (Max)", "GPT-6.1 Sol (High)", "GPT-6.2 Sol (High)", "GPT-6 Sol (High)", "Haiku 5.5 (Max)", "GPT-6.1 Terra (Max)", "Haiku 5.5 (High)", "GPT-6.1 Terra (High)", "GPT-6 Luna (Max)", "GPT-6 Luna (High)", "Opus 4.6 (Max)"]
    y-axis "Cost (USD)" 0 --> 75
    bar [70.15, 51.84, 42.20, 27.57, 18.85, 15.29, 10.86, 8.37, 7.68, 6.92, 6.49, 5.18, 3.56, 3.12, 2.95, 2.15, 2.01, 1.63, 1.27, 1.20, 0.90, 0.81, 0.60, 0.39, 0.37, 0.19, 0.06, 0.04, 0.02, 0.00]
```

_未入圖（無可計價 token）：Composer 2.5 (Max)、GPT-5.5 (Medium)、GPT-5.6 Terra (High)、GPT-5.6 Terra (Max)、Kimi K3 (Max)、GPT-5.5 (XHigh)、Opus 4.8 (Max)、GPT-5.6 Luna (High)、GPT-5.6 Luna (Max)、GPT-5.6 Sol (High)、GPT-5.6 Sol (Max)、Grok 4.5 (High)_

### Tokyo — `tokyo-island`

```mermaid
xychart-beta
    title "Tokyo: cost (USD) by model x effort (26 costable configs)"
    x-axis ["Fable 5 (Max)", "Opus 5.5 (Max)", "Opus 5 (Max)", "Sonnet 5.5 (Max)", "Opus 5 (High)", "Grok 4.7 (High)", "Fable 5.1 (High)", "GPT-6 Astra (Max)", "Grok 4.6 (High)", "Opus 5.5 (High)", "GPT-6 Astra (High)", "Sonnet 5 (Max)", "Sonnet 5.5 (High)", "GPT-6.2 Astra (High)", "GPT-6.2 Sol (Max)", "GPT-6.1 Sol (Max)", "GPT-6.2 Sol (High)", "GPT-6 Sol (Max)", "GPT-6.1 Sol (High)", "GPT-6 Sol (High)", "GPT-6.1 Terra (Max)", "Haiku 5.5 (High)", "GPT-6.1 Terra (High)", "GPT-6 Luna (Max)", "GPT-6 Luna (High)", "Opus 4.6 (Max)"]
    y-axis "Cost (USD)" 0 --> 35
    bar [30.62, 18.90, 18.43, 10.69, 8.31, 8.19, 7.61, 7.04, 4.23, 3.94, 2.96, 2.15, 1.77, 1.72, 1.46, 1.19, 1.06, 0.82, 0.70, 0.33, 0.27, 0.09, 0.06, 0.02, 0.01, 0.00]
```

_未入圖（無可計價 token）：Composer 2.5 (Max)、GPT-5.5 (Medium)、GPT-5.6 Terra (High)、GPT-5.6 Terra (Max)、Kimi K3 (Max)、GPT-5.5 (XHigh)、Opus 4.8 (Max)、GPT-5.6 Luna (High)、GPT-5.6 Luna (Max)、GPT-5.6 Sol (High)、GPT-5.6 Sol (Max)、Grok 4.5 (High)_

### London — `london-island`

```mermaid
xychart-beta
    title "London: cost (USD) by model x effort (25 costable configs)"
    x-axis ["Fable 5 (Max)", "Opus 5 (Max)", "Opus 5 (High)", "Sonnet 5.5 (Max)", "Opus 5.5 (Max)", "Grok 4.7 (High)", "Opus 5.5 (High)", "GPT-6 Astra (Max)", "Grok 4.6 (High)", "GPT-6 Astra (High)", "GPT-6.2 Astra (High)", "Sonnet 5.5 (High)", "GPT-6.1 Sol (Max)", "GPT-6.2 Sol (Max)", "GPT-6 Sol (High)", "Fable 5 (High)", "GPT-6.2 Sol (High)", "GPT-6 Sol (Max)", "GPT-6.1 Sol (High)", "Haiku 5.5 (Max)", "GPT-6.1 Terra (Max)", "Haiku 5.5 (High)", "GPT-6.1 Terra (High)", "GPT-6 Luna (Max)", "GPT-6 Luna (High)"]
    y-axis "Cost (USD)" 0 --> 50
    bar [45.14, 32.39, 17.61, 16.63, 15.10, 6.96, 6.01, 5.81, 3.38, 3.34, 2.96, 2.75, 1.56, 1.55, 1.55, 1.27, 1.19, 0.87, 0.76, 0.49, 0.30, 0.13, 0.06, 0.03, 0.01]
```

_未入圖（無可計價 token）：Composer 2.5 (Max)、GPT-5.6 Terra (High)、GPT-5.6 Terra (Max)、Kimi K3 (Max)、GPT-5.6 Luna (High)、GPT-5.6 Luna (Max)、GPT-5.6 Sol (High)、GPT-5.6 Sol (Max)、Grok 4.5 (High)_

## 已知缺口 / Known gaps (completed但未上架)

- **Claude Fable 5.1 max × Savannah** — 已跑完但保留未發佈：token cross-check 未能對帳（跨一次 output-cap recovery；fail-closed gate 未強行通過，模型輸出未改）。
- **Claude Haiku 5.5 max × Tokyo** — 每個 response 都撞 128K 輸出上限、無成品（Owner rule：結果成立、不重跑、不上架）。
- Claude 的 Fable tokyo/london 其餘格、以及多數跨 provider 的空格，為尚未執行（見各組 `·`）。

_成本、token、每筆細節見線上 gallery：https://s-e-c-c.github.io/ai-arena/_
