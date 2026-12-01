# 🏝️ Floating London Island · 漂浮倫敦島

A cartoon-styled floating island carrying **Big Ben**, the **London Eye** and **Tower Bridge**
(plus a pocket-sized Gherkin and Shard), with a **four-season weather system** and a
**15-second day/night cycle** — built with plain HTML + CSS + Three.js, no build step, no
frameworks, no image assets.

> 快速說明：單頁原生實作。島體緩慢上下浮動，中央是大笨鐘，泰晤士河橫貫島上、塔橋跨河、
> 倫敦眼在對岸。每 15 秒完成一次「白天 → 黃昏 → 夜晚 → 黎明」輪轉，黃昏自動亮燈、黎明前
> 熄燈；四季（春霧／夏晴／秋楓／冬雪）每 20 秒切換一次並平滑交叉淡入。滑鼠左右拖曳可旋轉
> 視角，HUD 可手動切換季節與時刻。

---

## 1. 啟動方式 / How to run

```bash
# simplest: just open the file
open index.html            # macOS      (or double-click it)

# or serve the folder with any static server
python3 -m http.server 8000     # then visit http://localhost:8000
npx serve .
```

* No build, no bundler, no backend.
* The only network request is the Three.js library from a CDN (see §3), so the **first load
  needs an internet connection**. If every CDN fails, the page shows a clear message instead
  of a blank screen.
* Everything else — geometry, textures, sounds — is generated at runtime in JavaScript.

## 2. 檔案結構 / Files

| File | Contents |
|---|---|
| `index.html` | Entry point: canvas, HUD markup, CDN loader with fallbacks, module `<script>` tags |
| `style.css` | HUD / panel / overlay styling and the responsive rules for small embeds |
| `art.js` | Global config, seeded RNG, math helpers, toon gradient ramps, **procedural canvas textures**, geometry cache, material factories, the night-light registry, Thames centreline |
| `controls.js` | `OrbitCamera` — hand written drag / wheel / pinch orbit controls with inertia + idle auto-orbit |
| `daynight.js` | `DayNight` — sky dome shader, sun, moon, stars, shooting star, keyframed palettes, light control |
| `weather.js` | `WeatherSystem` + `PointPool` / `InstancedPool` — four season presets, blending and all weather particles |
| `world.js` | `Island`, `BigBen`, `LondonEye`, `TowerBridge`, `CityProps`, `Clouds`, `Birds`, `World` |
| `audio.js` | `Ambience` — procedural Web Audio wind / rain / birds / owl / Big Ben bell |
| `main.js` | `App` — renderer setup, rAF loop with deltaTime, resize, adaptive quality, HUD + keyboard |
| `tools/` | **Dev only, not used by the page**: a Three.js test double plus a headless simulation and a geometry audit (see §10) |

`main.js` is the entry module; `index.html` loads `art.js → controls.js → daynight.js →
weather.js → world.js → audio.js → main.js` in order. None of them touch `THREE` at parse
time, so they can load in parallel with the library.

## 3. Three.js 版本與引入方式

* **Three.js r149 (0.149.0)**, classic **UMD** build (`build/three.min.js`) pulled from a CDN —
  `WebGLRenderer` only, no other 3D library, no engine, no React/Vue.
* The UMD build is used on purpose: ES-module imports are blocked by CORS when a page is
  opened straight from `file://`, the UMD global works either way.
* `index.html` contains a tiny sequential loader that tries, in order:
  `unpkg → jsDelivr → cdnjs` for r149 and finally r137 as a last resort, resolving
  `window.LDN_THREE_READY` as soon as `window.THREE` exists.
* The code is written to be **version tolerant** (r137 … r160+): colour management, output
  colour space and the legacy-lights flag are all feature detected in `App.init()`, and the
  toon gradient ramps fall back gracefully if `RedFormat` data textures are unavailable
  (WebGL1).

## 4. 操作 / Controls

| Input | Action |
|---|---|
| **Drag left/right** | rotate the view around the island (the required interaction) |
| Drag up/down | tilt (clamped so you never flip under the island) |
| Wheel / pinch | zoom 34…165 units |
| Release after a flick | inertia, then a slow idle auto-orbit after ~3 s |
| `1` `2` `3` `4` | jump to spring / summer / autumn / winter |
| `S` | next season · `Space` pause time · `T` time speed 1×/2×/4× |
| `N` | jump day ⇄ night · `R` reset camera · `H` hide HUD · `F` toggle the FPS chip · `M` sound |
| HUD buttons | season, pause, speed, day/night, sound, info drawer, open-in-new-tab |

The animation loop never waits on input, so **everything keeps animating while dragging**.

## 5. 日夜循環 / Day–night cycle

`daynight.js`. Normalised time `t ∈ [0,1)` advances `dt / 15` per second — **one full
rotation every 15 seconds** (`CFG.DAY_SECONDS`). `t = 0` is sunrise, `0.25` noon, `0.5`
sunset, `0.75` midnight. The HUD clock maps this to a 24-hour readout (sunrise = 06:00).

**Keyframed atmosphere.** Eleven hand-painted keyframes (sunrise, morning, noon, afternoon,
golden hour, sunset, dusk, night, deep night, pre-dawn, dawn) each hold a complete
atmosphere: three sky gradient colours, sun light colour + intensity, hemisphere sky/ground
colours + intensity, fog colour, a fog-density multiplier, star opacity and sky-glow
strength. `sample(t)` finds the bracketing pair and interpolates every channel with a
smoothstep ease into **pre-allocated** colour objects, so sky, fog, lights and stars all
cross-fade continuously — nothing is ever switched.

**Sun & moon.** The sun rides a tilted great circle
`dir = (cos a, sin a·cos φ, sin a·sin φ)`, `a = 2πt`, `φ = 0.46 rad`, so it rises in the east,
peaks in the south and sets in the west; the moon is simply `-dir`. The single shadow-casting
`DirectionalLight` follows whichever body is above the horizon (so the island keeps a soft
blue moon shadow at night) and its intensity is faded near the horizon so the swap is
invisible. The sky shader adds a tight halo + wide wash around the active body, which is what
makes the sunrise/sunset glow.

**自動亮燈 / lights on at dusk, off before dawn.** One damped value `lightsOn ∈ [0,1]` drives
*every* night light. Its target is deliberately **asymmetric**:

```js
target = rising ? smoothstep(-0.06, -0.20, sunElev)   // released only below the horizon
                : smoothstep( 0.16,  0.00, sunElev);  // ramps up as dusk begins
lightsOn = damp(lightsOn, target, 2.6, dt);
```

So the lamps fade up while the sun is still setting (dusk), and fade out **before** sunrise
while the sun is still below the horizon — exactly the behaviour the brief asks for, with no
popping in either direction. Objects register once in `LDN.NightLights`:

* `emissive(mat, base, flicker)` → `mat.emissiveIntensity` (clock faces, windows, pods, lamps; optional gas-lamp flicker)
* `light(light, base)` → `PointLight.intensity` + `visible` (Big Ben belfry, Eye hub, bridge centre)
* `fade(mat, base)` → additive glow sprite opacity (clock halos, bus headlights, boat lanterns)
* `dayOnly/nightOnly(obj)` → e.g. the birds only fly by day

Manual time buttons never cut: `skipTo('night')` sets a target and temporarily raises the
time rate (up to ~15×) so the scene *fast-forwards* through dusk into night.

## 6. 四季氣候 / Four-season system

`weather.js`. `yearT` advances `dt / 20` per second — **20 s per season**, 80 s per year.
`floor(yearT)` is the current season and the last **5 s** of each season cross-fades into the
next, producing a weight per season that always sums to 1:

```js
b = smoothstep(1 - 5/20, 1, frac);
w[current] = 1 - b;  w[next] = b;
```

Every visual value is the weighted sum of the four presets, so a transition is a true blend
(you briefly get autumn leaves falling through the first snow). A manual season switch simply
**fast-forwards `yearT`** (~1 s), so even that is a blend rather than a jump.

| | 春 Spring | 夏 Summer | 秋 Autumn | 冬 Winter |
|---|---|---|---|---|
| Mood | humid & misty | hot, bright | windy, golden | cold, snowy |
| Fog density | **0.0104** (heaviest) | 0.0032 | 0.0056 | 0.0082 |
| Particles | mist + light drizzle + blossom petals | pollen motes | **dense maple leaves** (rate 48/s) | **dense snow** (rate 185/s) |
| Grass / foliage | fresh green + pink blossom | deep green | ochre + orange/red | snow white, bare blue-grey |
| Water | grey-blue | bright cyan | steel blue | icy pale |
| Extras | 3 drifting ground-mist discs at full strength | strongest sun, warm tint | strong wind gusts | roofs, road, plaza and stone tint toward white |

The blended `style` object is consumed by the world each frame:

* `Island.applyStyle()` repaints the **terrain vertex colours** (grass / sandy bank / rim rock
  / river bed are tinted differently, with per-vertex noise variation), the water and foam
  colour, the vines and the snow dusting on stone. It is **change-gated** — the 3 488-vertex
  colour buffer is only rewritten when the blend actually moved.
* `CityProps.applyStyle()` lerps the three shared foliage materials and whitens roofs, road,
  bridges and benches by `snowAmount`.
* `main.js` multiplies the time-of-day sky/fog/sun colours by the season tint, so season and
  time of day compose instead of fighting.

## 7. 粒子系統與效能優化 / Particles & performance

**Two pool types, zero garbage.** Both keep live particles packed at the front of flat typed
arrays; recycling is an O(1) *swap-with-last*, and the GPU only ever sees the live range
(`geometry.setDrawRange` / `InstancedMesh.count`).

| Pool | Impl | Slots | Physics |
|---|---|---|---|
| Maple leaves / blossom petals | 3 × `InstancedMesh` (3 leaf silhouettes, 3 season-tinted materials) | 3 × 190 | terminal-velocity fall + two-frequency sideways flutter + tumbling on all 3 axes + shared wind; shrink out in the last 1.5 units so they never pop |
| Snow | `Points` + custom shader | 1 700 | fall 1.9–4.2 u/s, two-axis wobble, wind drift, alpha fade near the ground |
| Drizzle | `InstancedMesh` of thin quads | 520 | fast fall, billboarded to the camera yaw, tilted into the wind |
| Mist | `Points`, very large soft sprites | 150 | slow drift, wraps around the island, colour follows the current fog colour |
| Pollen / fireflies | `Points`, additive | 220 | bounded drift, per-particle pulse; turns warm amber at night |
| Stars | `Points`, additive | 820 | twinkle computed in the vertex shader (zero CPU) |

Spawning uses a fractional budget accumulator (`budget += rate·dt·quality`), so density is
frame-rate independent. Snow seeds through the whole air column while the pool is still
filling, so switching straight to winter looks instantly snowy.

Particle sizing is done in world units: a small custom `ShaderMaterial`
(`Art.pointField`) computes `gl_PointSize = aSize · uScale / depth` with
`uScale = bufferHeight / (2·tan(fov/2))`, plus hand-rolled exponential fog so particles sit
correctly in the season's atmosphere.

**Other optimisations**

* **Draw-call batching** — every repeated object is an `InstancedMesh`: houses (walls, roof
  slabs, gables, windows, doors, chimneys), trees, hedges, benches, lamps, phone boxes, road
  dashes, vine leaves, Big Ben's pilasters/windows/pinnacles, Tower Bridge's
  turrets/windows/hangers/lamps, the 24 Eye pods and all cloud puffs. **54 instanced meshes
  stand in for ~660 objects**, and the whole scene renders in **≈278 draw calls**.
* **Shared resources** — a keyed geometry cache (`Art.box/cyl/sphere/...`) and a small set of
  shared materials; 12 procedural canvas textures total.
* **No allocation in the hot loop** — all vectors, matrices, quaternions and colours used per
  frame are pre-allocated scratch objects. Measured: **0.0001 math objects per frame** and
  **zero** new geometries / materials / textures / Object3Ds across 480+ simulated seconds.
* **`deltaTime` everywhere**, clamped to 50 ms, and all easing uses
  `1 - exp(-λ·dt)` so behaviour is identical at 30 / 60 / 144 fps. The tab-hidden case resets
  the clock instead of integrating a huge step.
* **Adaptive quality** — a damped FPS average is checked every 2.5 s; if it drops below 42 the
  renderer pixel ratio, particle budget and (at the lowest step) shadows are reduced, and it
  steps back up when headroom returns (max 3 downgrades to avoid oscillation).
* One shadow-casting light with a tight 1024² ortho frustum; particles, clouds and birds never
  cast shadows.
* Island terrain is a single 3 488-vertex radial mesh with a carved river valley and a skirt
  ring that merges into the rock underside — one draw call for the whole landscape.

## 8. 相機控制 / Camera implementation

`controls.js` implements orbit controls directly (no `OrbitControls` dependency) on top of
pointer events, which gives identical mouse/touch/pen behaviour and full control of the feel:

* State is spherical: `azimuth`, `polar`, `radius` around a target at `y = 10`.
  Horizontal drag → azimuth, vertical drag → polar (clamped to 0.30…1.46 rad so you can never
  tumble under the island), wheel/pinch → radius.
* Every input writes a *goal*; the live value chases it with `damp(cur, goal, λ, dt)`, giving
  frame-rate-independent smoothing. A flick leaves a decaying velocity for inertia.
* `setPointerCapture` keeps a drag alive outside the canvas; two pointers switch to pinch zoom;
  `touch-action: none` + `preventDefault` on wheel stop the page from scrolling inside an iframe.
* After ~3 s of no interaction the camera eases into a slow auto-orbit (0.045 rad/s) so the
  gallery card is never a still image; any input cancels it instantly.
* `fit(aspect)` is called on resize and nudges the distance for narrow cards without ever
  overriding a manual zoom. Arrow keys nudge the azimuth for keyboard users.

## 9. RWD 與 320×200 嵌入 / Responsive embed

The HUD is a flex column: a **status row pinned to the top** and a **toolbar row pinned to the
bottom**, so the two can never overlap. `#hud` is `pointer-events: none` with only the
controls opting back in, so dragging works across the whole canvas.

Breakpoints collapse the UI progressively (`≤760px`, `≤480px`, `≤400px`, `≤330px` / short
viewports): button labels drop to icons, the chips drop their text, the drag hint disappears
and the speed button (still on `T`) is hidden.

At the target **320 × 200** card:

* toolbar = 6 icon buttons, 25 px tall each → **~175 × 35 px**, comfortably inside the width;
* status chips ≈ 20 px tall at the top; HUD covers **~12 %** of the viewport and the middle
  ~135 px stays clear for the island;
* the info panel is **closed by default** and, when opened by the user, is capped at
  `100% - 3rem` height with internal scrolling;
* the camera widens its vertical FOV on narrow aspects
  (`fov = clamp(42 · 1.55/aspect, 42, 68)`) so the whole island plus Big Ben's spire
  (y ≈ 38, inside the visible y −21…41 range) stays in frame;
* `devicePixelRatio` is capped at 1.5 on tiny viewports, antialiasing is skipped below 420 px;
* `ResizeObserver` + `resize` keep the canvas, camera and particle sizing in sync.

An `⤢` button opens the same page in a new tab for a roomier view with labelled buttons.

## 10. 美術 / Art direction

* **Toon rendering** — `MeshToonMaterial` everywhere, with four hand-tuned banded gradient
  ramps (2/3/4/5 steps) as `gradientMap`, plus `flatShading` on rocks, clouds and foliage for
  chunky faceted shapes.
* **No external textures.** All 12 maps are drawn procedurally into `<canvas>` at startup:
  clock dial, Union flag, sandstone brickwork, deck planks, water wave streaks, waterfall
  streaks, moon surface and a radial glow used for halos, lamps, mist and spray.
* **Colour** — a single shared palette (`LDN.PAL`) keeps London's sandstone/gold/slate,
  bus-red and bridge-blue consistent; warm landmark lighting is played against cool
  sky/fog/shadow, and every season rebalances the whole scene's temperature.
* **Composition** — Big Ben (38 units tall) is the clear focal point on a raised plaza; the
  Thames sweeps behind it with Tower Bridge crossing it and the London Eye on the far bank
  (as in reality); a cartoon Gherkin and Shard add skyline silhouettes at half the tower's
  height, while ~14 Georgian houses, a ring road with little stone river bridges, ~38 trees,
  lamps, red phone and post boxes, benches and a fountain fill the foreground; clouds drift
  *below* as well as around the island to sell the floating illusion.
* **Life** — island bob + micro tilt, two double-deckers and two cabs circling (bumping over
  the little stone river bridges), two boats on the Thames, **Tower Bridge bascules that lift
  when a boat approaches and close behind it**, a turning Eye with 24 self-levelling pods,
  working clock hands driven by the day cycle, a waving Union flag, waterfalls spilling off
  two river mouths, orbiting rocks, circling birds by day, fireflies and an occasional
  shooting star at night, and the Eye's rim slowly washing through blue/violet after dark.

## 11. 音效 / Audio (bonus, off by default)

`audio.js` synthesises everything with the Web Audio API — no files. A looped noise buffer is
filtered into wind (brighter and louder in winter, a soft hush in summer, modulated by the
live wind gusts), a second band becomes spring drizzle, little pitch-swept sines are bird
chirps by day, an owl and crickets take over at night, and an additive six-partial bell
strikes three times when the lamps come on at dusk (and once at midday). The `AudioContext`
is created inside the user's click on the 🔈 button, as browsers require, and is suspended
when the tab is hidden.

## 12. 驗證 / How this was verified

The scene code was exercised headlessly (this sandbox had no GPU/browser available), with two
dev-only harnesses in `tools/` — they are **not referenced by `index.html`**:

```bash
jsc tools/sim.js      # or any JS shell; tools/three-mock.js is a Three.js test double
jsc tools/audit.js
```

* `tools/sim.js` boots the real `App` against the mock and runs **~8 simulated minutes**
  (fixed 60 fps, jittery frame times, 20 fps, resize storms, every manual control):
  **2 068 assertions pass** — no exceptions or NaNs, pools never exceed their budgets,
  `InstancedMesh.count` always matches the live particle count, lamps verified to switch on
  while the sun is setting and off while it is still below the horizon, 15.00 s day cycle,
  1.000 season per 20 s, and **zero** geometry/material/texture/Object3D growth plus
  ~0 per-frame math allocations (the memory-leak requirement).
* `tools/audit.js` resolves world transforms by hand and checks the composition: landmarks
  inside the island and clear of each other and of the river valley, all 378 prop instances
  standing on the terrain (none floating, buried, in the river or off the edge), the Thames
  never above its bed, waterfalls at the rim, and the whole silhouette inside the default
  16:10 camera frame.

Face winding, light units and the colour pipeline were reviewed by hand against the Three.js
r149 source, since a mock cannot catch those.

---

Licence: do what you like with it. Built with vanilla HTML/CSS/JS + Three.js.
