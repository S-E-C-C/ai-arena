# 🏝️ Floating London · Four Seasons

A cartoon-style floating island in the sky with **Big Ben**, the **London Eye**, **Tower Bridge**, the Palace of Westminster, the Shard and a winding River Thames that pours off the island's edge as a waterfall. A **15-second day/night cycle** and a **four-season weather system** change the light, colours and particles continuously:

| Season | London character | What you see |
|---|---|---|
| 🌸 Spring | humid & misty | thick humid haze, morning mist banks, drizzle showers, cherry blossom, flowers, rainbow |
| ☀️ Summer | hot & sunny | strong warm sun with a bigger glow, saturated greens, clear sky, fireflies at night |
| 🍁 Autumn | maple leaves | hundreds of leaves that sway, tumble, land on the grass and fade; orange and red trees |
| ❄️ Winter | cold & snowy | heavy snowfall, snow caps growing on trees and roofs, snow drifts, frozen river and waterfall |

Built with plain **HTML + CSS + Three.js (WebGLRenderer)**. No other frameworks, no build step, no backend, no image files: every texture is drawn procedurally on a `<canvas>`.

---

## 1. How to run

Either:

* **Double-click `index.html`.** It works from `file://` because only classic `<script>` tags are used (no ES-module CORS issues), or
* serve the folder with any static server, for example
  `python3 -m http.server 8080` → open <http://localhost:8080>.

An internet connection is needed once to fetch Three.js from the CDN.

### Controls

| Input | Action |
|---|---|
| **Drag left / right** (mouse, touch, pen) | rotate the view (with inertia) |
| Drag up / down | small tilt (clamped) |
| Wheel / pinch | zoom |
| `←` `→` | rotate |
| `1` `2` `3` `4` or 🌸 ☀️ 🍁 ❄️ | jump to a season (smooth 2.5 s cross-fade) |
| `S` | next season |
| `N` or 🌗 | fast-forward to the next phase (dusk → night → dawn → day) |
| `Space` or ⏸ | pause / resume the time and season cycles (animation keeps running) |
| `M` or 🔇 | procedural ambient sound on/off |
| `D` | FPS / particle / draw-call debug panel |
| `H` or `?` | help drawer |

After 4 s without input the camera slowly auto-rotates.

---

## 2. Three.js version and how it is loaded

* **Three.js r149** (`three@0.149.0`), the UMD build `build/three.min.js`, loaded with a classic script tag:
  ```html
  <script src="https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js"></script>
  ```
  If jsDelivr is unreachable, it falls back to `unpkg.com`.
* r149 was chosen because it is the newest release that still ships the UMD build (≥ r134 as required). That keeps the project a zero-tooling page that also opens from `file://`.
* No Three.js add-ons are used. The camera controller is self-written (§6), and glow is done with additive sprites instead of post-processing.

### File layout

```
index.html        entry point: canvas container, HUD, toolbar, script order
style.css         HUD / toolbar / drawer styles + compact mode for tiny iframes
main.js           App: renderer, scene graph, main loop, environment composer, adaptive quality
js/core.js        math helpers, seeded RNG, toon materials, geometry cache, InstanceBatch, outlines, canvas textures
js/daynight.js    DayNightCycle: 15 s cycle, keyframes, sun/moon orbit, lamp schedule
js/seasons.js     SeasonSystem: season definitions + weighted cross-fade blending
js/sky.js         SkyDome (gradient shader), Celestial (sun/moon), Stars, Clouds (instanced), Rainbow
js/island.js      Island: grass/soil/rock body, Thames with waves, waterfall, road loop, islets
js/landmarks.js   Landmark base class + BigBen, Westminster, LondonEye, TowerBridge, Shard
js/props.js       Forest, Town (houses, phone boxes, lamps), Vehicle (bus/cab), Boat, GroundDecor
js/weather.js     WeatherSystem: Snow / Leaf / Rain / Firefly / Mist systems + WindField
js/audio.js       AmbientAudio: Web Audio wind, rain, water, birds, crickets, Big Ben bell
js/camera.js      CameraRig: drag-to-orbit with inertia, zoom, pinch, aspect-aware framing
js/ui.js          HUD, buttons, keyboard shortcuts, debug readout
```

The scripts share one global scope and are loaded in dependency order. Each module is a class with a constructor (build) and `update(dt, …)` (animate).

---

## 3. Day/night cycle: timing and transitions (`js/daynight.js`)

* `DAY_LENGTH = 15` seconds. The cycle position is `t = elapsed / 15 ∈ [0, 1)`, advanced only by `deltaTime`.

```
t:  0.00 ─────── 0.31 ───── 0.46 ───────────── 0.84 ──── 0.95 ─ 1.00
    │    DAY      │  DUSK    │      NIGHT        │  DAWN   │ DAY  │
                  ▲ lamps ON                    ▲ lamps OFF (0.83, just before dawn)
    noon 0.15 · sunset 0.40 · midnight 0.65 · sunrise 0.90
```

* **Keyframe table (`DN_KEYS`).** Ten keys define zenith and horizon sky colour, hemisphere sky and ground colour and intensity, sun tint, fog colour, cloud tint and star visibility. For any `t`, the two surrounding keys are found and blended. The local factor goes through **smoothstep**, so every colour eases in and out at each key with no visible kinks or steps.
* **Sun and moon.** `θ = 2π(t − 0.15)`. The sun direction is `(sin θ, cos θ, 0.45)` and the moon is the opposite point. The sun rises in the east (−X), peaks at noon, sets in the west (+X) and turns orange near the horizon. The directional light follows the sun and casts the shadows; a second, cool, shadowless light follows the moon. Both intensities fade with `smoothstep` around the horizon (`sunElev`), so nothing switches abruptly.
* **Lamp control.** The schedule is binary (`lampsOn = 0.31 ≤ t < 0.83`). The rendered brightness is eased toward it: `lamp = damp(lamp, target, 4, dt)`, an exponential approach that is the same at any frame rate. That one value drives:
  * PointLights in Big Ben, the London Eye, Tower Bridge and the Shard
  * emissive clock faces, belfry, windows, street lanterns, Eye LEDs and capsules, Shard glass
  * additive halo sprites around the lights, and the Shard's blinking aviation beacon

  PointLights are **never added, removed or hidden**; only their intensity goes to 0. Changing the number of lights would force a recompile of every lit shader, which shows as a hitch at every dusk. At the moment the lamps switch on, Big Ben strikes a procedural bell (if sound is on).
* **Big Ben's clock** shows the simulated time (24 h per 15 s cycle, noon at `t = 0.15`). The same `HH:MM` appears in the HUD.
* **Skip to next phase (`N`).** This does not jump. It fast-forwards the cycle 9× until the next phase's landing point, so the skip looks like a smooth time-lapse.

## 4. Four-season system (`js/seasons.js` + composer in `main.js`)

* Each season is a parameter bundle: grass, foliage, blossom and water colours; haze colour and amount; fog density; sun and ambient multipliers; an RGB tint; and weights for leaves, snow, rain, mist, flowers, fireflies, rainbow, snow cover, ice and heat.
* The system holds a **weight per season** (they always sum to 1). Changing season snapshots the current weights and eases them with smoothstep toward the new one-hot target:
  * auto mode: each season lasts **30 s** (two full days), 6 s cross-fade
  * manual (buttons / keys): 2.5 s cross-fade
  * interrupting a running transition is safe because the snapshot is taken from the in-between weights
* Every frame `state = Σ wᵢ · seasonᵢ` gives a single blended parameter set.
* **Environment composer (`App.composeEnvironment`).** This is where both systems meet:
  * sky and fog colour = day/night keyframe colour × season tint, mixed with the humidity haze (stronger in the morning)
  * fog density = season density × (1 + morning-mist boost × spring weight): the misty spring dawn
  * sun intensity = day/night intensity × season multiplier (summer 1.28, winter 0.74); summer also warms the sun colour and enlarges the sun disc and glow
  * shared seasonal materials (grass, two foliage tones, blossom, water) are recoloured once per frame, so every tree recolours with one write
  * seasonal props grow and shrink with their weight: snow caps on trees and roofs, snow drifts, spring flowers, fallen leaves. Their instance matrices are rewritten only when the weight actually changes.
  * winter weight freezes the world: river ripples flatten, the waterfall slows and turns icy, the boat stops in the ice and the bus and cab slow down

## 5. Particle systems and performance strategy (`js/weather.js`)

| System | Rendering | Budget (high quality) | Physics |
|---|---|---|---|
| Snow | `THREE.Points` + custom shader (per-flake size and alpha, perspective size) | 2,600 | constant terminal fall, per-flake sine flutter, wind drift, fade-in |
| Maple leaves | `InstancedMesh` (procedural leaf shape, per-instance colour) | 520 | pendulum glide: lateral `A·cos φ` swing, faster sinking at the swing ends (`sin² φ`), banking into the swing, tumbling spin, wind drag; they **land**, lie flat for a few seconds, then shrink away. 45 % are shed from real tree crowns |
| Drizzle | `LineSegments`, streak aligned with velocity | 900 (in showers) | fast fall slanted by the wind; spring showers come and go |
| Fireflies | additive `Points` | 130 (fixed) | Lissajous wandering + independent blink; summer nights |
| Mist | 12 soft sprites | fixed | slow orbit at grass height; spring, strongest at dawn |

**Object pooling with swap-remove.** Every system pre-allocates typed arrays (or particle objects) for its maximum budget at start-up; **nothing is allocated per frame**. Live particles are kept packed in `[0, count)`:

* spawn → write into slot `count`, then `count++`
* death → copy the last live particle into the dead slot, then `count--` (O(1)). The loop runs backwards, so no particle is skipped.

Only `count` items are drawn (`setDrawRange` / `InstancedMesh.count`), and GPU uploads are limited with `BufferAttribute.updateRange`. An idle season therefore costs almost nothing.

**Population control.** Target = budget × seasonal weight × quality scale. Spawning is rate-limited, so populations ramp up smoothly. When a season starts, a "fill" mode seeds the whole air column so the first flakes don't need 15 s to arrive, with a short per-particle fade-in to avoid popping. When a season fades out, spawning stops, the remaining particles finish their fall, and the material opacity eases to zero.

**Other optimisations**

* `InstanceBatch` merges repeated static meshes into one draw call each: windows, spokes, trees, roofs, lamps, pinnacles, houses and more. Clouds are a single `InstancedMesh`.
* Shared material and geometry caches (`Mats.get`, `Geo.*`).
* Scratch vectors, matrices and colours are reused, and the HUD DOM is written at 10 Hz and only when the text changes.
* Only 4 PointLights in total, constant count (see §3). Shadows come from one directional light with a tight orthographic frustum.
* **Adaptive quality.** A smoothed frame time is checked every 3 s. If it stays above ~34 fps worth of frame time, the pixel ratio and particle budgets step down (high → medium → low → minimal), and they step back up after a sustained stretch at ~58 fps. The level is shown in the debug panel.
* `deltaTime` is clamped to 0.1 s, so returning from a background tab never causes a jump.

## 6. Camera rotation (`js/camera.js`)

`CameraRig` is a small self-written orbit controller (no OrbitControls dependency):

* **Pointer Events + `setPointerCapture`** handle mouse, touch and pen with one code path. `touch-action: none` on the canvas container stops the browser from scrolling.
* **Horizontal drag → azimuth.** The rotation speed scales with the element width, so a full-width drag gives the same turn in a 320 px iframe and on a 4K monitor. Vertical drag gives a gentle, clamped tilt.
* **Inertia.** The drag velocity is low-pass filtered; after release it keeps turning and decays exponentially (`v *= e^(−3.2·dt)`).
* **Zoom.** The wheel or a two-finger pinch sets the zoom (clamped), eased with `damp`.
* **Aspect-aware framing.** `fit(aspect)` computes the distance at which the island fits both horizontally and vertically, so the whole scene stays framed from a wide 16:10 card to a tall phone.
* Input handlers only write state, and the render loop reads it, so **the scene keeps animating while you drag**.
* Auto-rotate eases in after 4 s idle.

## 7. Art direction

* **`MeshToonMaterial` everywhere**, with a custom 3-step gradient map for crisp cel-shading bands.
* **Inverted-hull outlines** (back-face enlarged copies in a deep violet) on the landmarks, bus and boat for an ink-line cartoon look.
* A pastel but saturated palette: sandstone Big Ben with a slate spire and gold trims, iconic blue Tower Bridge, a red double-decker and red phone boxes, pastel terraced houses.
* The island body is a faceted rock cone with vertex-coloured strata (warm brown → cartoon purple) and glowing crystals. The grass edge has a scalloped "dripping icing" rim.
* The sky dome is a gradient shader with horizon haze and sun bloom, plus stars, twinkling bright stars, a moon with craters, instanced puff clouds (some float below the island), small satellite islets and floating pebbles.
* The Thames has two travelling sine waves on its vertices, drifting foam flecks, a curved waterfall sheet with scrolling streaks and a per-vertex alpha fade, and spray mist.
* Life on the island: the bus and black cab drive on the **left**; the little boat makes Tower Bridge's bascules open as it approaches; the London Eye turns with capsules that stay upright and LEDs that cycle pink → violet → blue at night; the Victoria Tower flag ripples in the wind.

## 8. Responsive embed (320 × 200, 16:10)

* The canvas always fills the frame, and a `ResizeObserver` + `resize` listener adjusts the renderer, the camera aspect, the framing distance and the particle point scale.
* At small sizes (`max-width: 420px` or `max-height: 300px`):
  * the status pill shrinks to icons + clock, with thin day and season progress bars
  * the toolbar buttons are 26 px: 8 buttons ≈ 245 px fit in 320 px with no overlap
  * the debug panel is hidden by default (on by default only on roomy screens)
  * the help drawer scrolls within the free space and closes when you tap the scene
  * the hint disappears below 240 px of height
* HUD containers use `pointer-events: none`, so only the actual controls catch input and the rest of the view stays draggable.

## 9. Bonus features implemented

* ✅ MeshToonMaterial cel-shading + outlines
* ✅ Clouds, Thames micro-waves, waterfall
* ✅ UI toolbar + keyboard shortcuts for seasons and day/night
* ✅ FPS / particle-count / draw-call debug panel
* ✅ RWD (resize, any aspect ratio, compact HUD)
* ✅ Web Audio ambience that follows weather and time (wind, rain, river, birds by day, crickets on warm nights, Big Ben bell at dusk), fully synthesised with no audio files

## 10. Assets and credits

No external textures, models or sounds. The clock face, moon, snowflake, glow, mist, road, waterfall streaks and Union flag are all drawn at runtime with the Canvas 2D API. The only third-party code is Three.js (MIT licence) from the CDN.
