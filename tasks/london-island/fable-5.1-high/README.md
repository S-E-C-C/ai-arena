# Floating London — 3D Cartoon Island with Four Seasons & Day/Night

A single-page Three.js scene: a cartoon London island floating in the sky with **Big Ben**,
the **London Eye**, **Tower Bridge**, St Paul's, a winding Thames with waterfalls, a
ring road with a double-decker bus, a 15-second day/night cycle and a four-season
weather system (spring mist, summer sun, autumn leaves, winter snow).

## How to run

No build step and no backend.

* **Option A** – double-click `index.html`. Classic `<script>` tags are used (not ES modules),
  so it works from `file://` in every browser.
* **Option B** – any static server, e.g. `npx serve .` or `python3 -m http.server`, then open the URL.

An internet connection is needed the first time to fetch Three.js from the CDN.

### Controls

| Input | Action |
|---|---|
| Left-drag / one finger | Rotate the camera (horizontal → orbit, vertical → tilt) |
| Wheel / pinch | Zoom |
| `1` `2` `3` `4` or 🌸 ☀️ 🍁 ❄️ | Jump to Spring / Summer / Autumn / Winter (disables auto cycle) |
| `A` / ⟳ | Re-enable the automatic season cycle |
| `N` / 🌙 | Jump between day and night |
| `← →` or 🕒 slider | Scrub the time of day |
| `Space` / ⏸ | Pause the simulation (camera keeps working) |
| `M` / 🔇 | Procedural ambient sound (Web Audio) |
| `D` / ⓘ | FPS, particle count, draw calls, triangle count, season mix |
| `H` | Hide the whole HUD |

The camera auto-rotates slowly after ~6 s without input.

## Three.js version & loading

* **three@0.149.0**, UMD build `build/three.min.js`, loaded from unpkg with an automatic
  jsDelivr fallback (see the loader at the bottom of `index.html`). Everything in the scene
  is a Three.js primitive (Box/Cylinder/Cone/Sphere/Torus/Ring/Shape/Extrude geometries);
  **no external textures or models** are used. The only textures are generated at runtime on
  `<canvas>` (soft circle sprites) or as a `DataTexture` (toon gradient map).
* Rendering uses `THREE.WebGLRenderer` with PCF soft shadow maps, sRGB output and
  `ColorManagement.legacyMode = false` so colours are lit in linear space.
* Cel shading: almost every surface is a `MeshToonMaterial` with a 3- or 4-band gradient map
  (`Utils.toonGradient`). Water and sky are small custom `ShaderMaterial`s.

### File layout

```
index.html        entry point, HUD markup, CDN loader
style.css         HUD styling + responsive rules for tiny embeds
main.js           App: renderer, lights, fog, render loop, environment blending
js/utils.js       math, seeded RNG, toon material factory, procedural textures, geometry helpers
js/controls.js    OrbitCamera (self-implemented drag/inertia/zoom/auto-rotate)
js/daynight.js    DayNightCycle (keyframed atmosphere) + Sky (dome shader, sun, moon, stars)
js/island.js      LAYOUT, Island (terrain), River (Thames shader + waterfalls), Tree, Clouds
js/landmarks.js   BigBen, Parliament, LondonEye, TowerBridge, StPauls, House, PhoneBox,
                  RingRoad + lamps, Bus, Taxi, Landmarks manager (night lights)
js/weather.js     SEASONS table, SeasonCycle, WeatherSystem + particle pools
js/audio.js       AmbientAudio (Web Audio API, procedural)
js/ui.js          HUD wiring, keyboard shortcuts, debug panel
```

## Day/night cycle (15 s per full rotation)

`DayNightCycle.update(dt)` advances `phase = (phase + dt / 15) mod 1`:

| phase | 0.00 | 0.25 | 0.50 | 0.75 |
|---|---|---|---|---|
| time | dawn 06:00 | noon | dusk 18:00 | midnight |

* **Sun / moon position** – `sunDir = normalize(cos θ, sin θ · elevation, −0.38)`, `θ = phase·2π`;
  the moon is on the opposite side. `elevation` is blended from the season (summer 1.0 → winter 0.6)
  so the winter sun stays low. The visible sun/moon discs and the shadow-casting key light follow these vectors.
* **Atmosphere** – nine hand-tuned keyframes (dawn, morning, noon, afternoon, dusk, evening,
  midnight, pre-dawn, wrap) store sky-top/horizon colours, sun colour & intensity, ambient
  colour & intensity and cloud tint. Neighbouring keys are interpolated with a smoothstep so
  every value is continuous in value *and* slope — no pops.
* **Key light hand-over** – one `DirectionalLight` casts shadows. While `sunY ≥ 0` it is the
  sun (`intensity = keyframe · smoothstep(0, 0.12, sunY)`), otherwise it is a cool moon light
  (`0.3 · smoothstep(0, 0.2, −sunY)`). Both tend to zero at the horizon so the switch is seamless.
* **Fog** – `fog.color = horizon.lerp(seasonTint, 0.45 · dayFactor)`; near/far come from the season.
* **Landmark lights** – `lampFactor` turns on **when dusk begins** (sun descending through
  elevation 0.20 → 0.04) and off **before dawn** (sun ascending through −0.14 → −0.02).
  It drives the emissive intensity of shared window/lamp materials, Big Ben's clock faces and
  gold finial, the London Eye's rim and capsules, Tower Bridge's steelwork, and three
  `PointLight`s (warm at Big Ben and the bridge, blue at the Eye). Big Ben's hands show the
  simulated time (dawn = 06:00).
* Stars fade in with `nightFactor`; the cloud material tint and water brightness follow the cycle too.

## Four-season system (30 s per season, ~3–4 s cross-fade)

`SeasonCycle` keeps a weight vector `[spring, summer, autumn, winter]`. The active season
(automatic every 30 s, or chosen manually) sets a one-hot `target`; each frame
`weights += (target − weights) · (1 − e^(−dt))` and the vector is re-normalised. **Every
seasonal quantity is a weighted blend** of the `SEASONS` table, so manual and automatic
switches use exactly the same smooth path:

| | Spring 🌸 | Summer ☀️ | Autumn 🍁 | Winter ❄️ |
|---|---|---|---|---|
| Feel | humid, soft morning mist, drizzle | hot, clear, saturated | falling maple leaves | cold, heavy snow |
| Fog near/far | 20 / 92 | 60 / 260 | 40 / 160 | 30 / 120 |
| Sun multiplier / elevation | 0.85 / 0.85 | 1.25 / 1.0 | 1.0 / 0.8 | 0.8 / 0.6 |
| Grass / foliage | fresh green, pink blossom | deep greens | olive, orange/red/yellow | snow-white, caps on trees |
| Particles | mist sprites + drizzle lines | pollen by day / fireflies by night | 650 instanced leaves | 1800 snowflakes |

Blended per frame: fog range & tint, sun tint & strength, ambient multiplier, grass colour,
each tree's canopy colour (palette index per tree), snow caps (`scale.y` = winter weight),
water colours and wave amplitude (frozen-looking in winter), wind strength, and the
particle spawn permits.

## Particle systems & performance

All pools are pre-allocated once; **nothing is allocated per frame**.

* **Leaves** – a single `InstancedMesh` (650 maple-shaped `ShapeGeometry` instances,
  `DynamicDrawUsage`, per-instance colour). Physics per leaf: descent speed pulsed by
  `0.65 + 0.35·|sin(ωt+φ)|` (flutter), lateral sway `sin/cos(ωt+φ)·amp` plus the global wind,
  and three independent angular velocities for tumbling. On touching the island
  (`y < 0.1`, inside radius) a leaf lies flat for 2–6 s, then is recycled to the top.
* **Snow** – `THREE.Points` (1800) with a soft canvas sprite; sway + wind; recycled on landing.
* **Pollen/fireflies**, **mist** (22 large `Sprite`s, opacity = spring weight + dawn factor)
  and **drizzle** (`LineSegments`) follow the same pattern.
* **Pooling / recycling** – each particle has a state (`falling`, `landed`, `hidden`). The
  season weight becomes a *spawn permit* count: slots below the permit are respawned when
  free, slots above it finish their fall and park as hidden (scale 0 / y = −999). Weather
  therefore fades in and out naturally, and the per-frame cost is bounded by the pool size.
* **Other optimisations** – fixed-size typed arrays, reusable `Object3D`/`Color` scratch
  objects, shared materials for windows/lamps/snow, material updates only when the lamp factor
  changes, one shadow-casting light with a tight ortho frustum (1024² on small viewports,
  2048² otherwise), pixel ratio capped at 2, `deltaTime` clamped to 100 ms so tab switches
  never cause a burst. Running for many cycles keeps the object count constant (no leaks).
* The debug panel (`D`) shows FPS, live particle count, draw calls and triangles.

## Camera control

`OrbitCamera` (`js/controls.js`) is self-implemented with Pointer Events (mouse + touch):

* Spherical coordinates `(azimuth, polar, radius)` around a target; horizontal drag changes
  azimuth, vertical drag changes polar (clamped 0.3–1.5 rad), wheel/pinch scales the radius.
* Drag velocity is measured in rad/s and continues as inertia after release with an
  exponential decay (`e^(−4.5·dt)`), frame-rate independent.
* After 6 s idle the camera eases into a slow auto-rotation.
* The controller only sets the camera transform inside the render loop, so the scene keeps
  animating while dragging. `touch-action: none` on the canvas keeps gestures from scrolling.

## Responsive embed (320 × 200, 16:10)

* The renderer resizes with the viewport (`resize` event, `setSize(w, h, false)`, capped DPR);
  narrow aspect ratios widen the FOV so the island stays framed.
* Below 560 px width or 360 px height: title and hint are hidden, the status pill becomes
  icon + clock only, and the control buttons collapse into a drawer behind a single ☰ button
  (bottom-right). Below 240 px height the drawer lays out horizontally. Nothing overlaps the
  centre of the scene, and all controls remain ≥ 28 px tap targets.

## Bonus features included

MeshToonMaterial cel shading throughout · drifting toon clouds that cast moving shadows ·
animated Thames with foam and edge waterfalls · UI panel + keyboard shortcuts for season and
day/night · FPS / particle debug overlay · RWD resize · procedural Web Audio ambience
(wind, drizzle, crickets at night, bird chirps by day).

## Assets

No external textures, models or audio files. Three.js is loaded from a CDN (MIT licence).
