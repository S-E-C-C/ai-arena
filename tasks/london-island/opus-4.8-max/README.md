# 🏙️ Floating London Island · Four Seasons (漂浮倫敦小島・四季天氣)

A cartoon‑styled, animated **3D floating island of London** built with vanilla
**HTML + CSS + Three.js**. A low‑poly island bobs gently in the sky carrying a
stylised **Big Ben**, the **London Eye** and **Tower Bridge** over a rippling
Thames, wrapped in a living climate: a **15‑second day/night cycle** and a
**four‑season weather system** (spring mist, summer sun, autumn maple‑fall,
winter snow) that blend smoothly into one another.

Everything is drawn from basic geometry (boxes, cylinders, cones, toruses…) with
`MeshToonMaterial` cel‑shading. There are **no external image/model assets** —
all textures (toon ramp, leaf/petal silhouettes, soft sprites) are generated
procedurally on a `<canvas>` at runtime.

---

## 1. How to run

This is a static front‑end. Pick either option:

* **Just open it** — double‑click `index.html` (it works from the `file://`
  protocol; the app uses classic scripts, not ES modules).
* **Or serve it** with any static server, e.g.
  * `python3 -m http.server 8000` → visit `http://localhost:8000/`
  * `npx serve` / VS Code "Live Server" / etc.

No build step, no bundler, no backend.

> **Internet on first load:** Three.js is pulled from a CDN (see below). The very
> first load therefore needs a network connection. To run **fully offline**, drop
> a copy of `three.min.js` (r134 UMD build) into a `vendor/` folder next to
> `index.html`; the loader automatically falls back to `vendor/three.min.js`.

### Controls

| Action | Mouse / Touch | Keyboard |
|---|---|---|
| Rotate view (orbit) | **Left‑drag** (one‑finger drag) | — |
| Zoom | Wheel / two‑finger **pinch** | — |
| Choose season | Season pills in the ⚙︎ drawer | `1` `2` `3` `4` |
| Auto season cycle | `Auto` pill | `A` / `0` |
| Jump to day / night | ☀️ / 🌙 pills | `D` / `N` |
| Pause / resume time | ⏸ pill | `Space` |
| Time speed (1×/2×/4×) | `1×` pill | — |
| Toggle ambient sound | 🔇 pill | `M` |
| Toggle auto‑rotate | 🔄 pill | — |
| Hide / show HUD | — | `H` |

---

## 2. Three.js version & how it is imported

* **Library:** Three.js **r134** (the task's minimum), **UMD global build**
  (`THREE` on `window`). The UMD build is used deliberately so the page also runs
  from `file://` without an ES‑module server.
* **Import:** a tiny bootstrap in `index.html` injects the library from a CDN with
  **automatic fall‑through across mirrors** and a local fallback, then loads the
  app modules **in order**:

  ```
  three.min.js  (jsDelivr → unpkg → cdnjs → vendor/three.min.js)
      ↓
  utils.js → controls.js → scene-objects.js → weather.js → audio.js → main.js
  ```

* **Only the core build is required** — the camera controls are implemented from
  scratch (no `OrbitControls` dependency), so there are no `examples/js` imports.
* If every source fails (offline, no `vendor/`), a friendly overlay explains that
  a connection is needed for the first load.

### File layout

| File | Responsibility |
|---|---|
| `index.html` | Entry point, CDN loader, HUD markup |
| `style.css` | Layout + glassy HUD + responsive/embed behaviour |
| `utils.js` | Math/colour helpers, procedural textures, scratch pool |
| `controls.js` | `CameraController` (custom orbit controls) |
| `scene-objects.js` | `FloatingIsland`, `BigBen`, `LondonEye`, `TowerBridge`, `Scenery`, `Clouds`, `River` |
| `weather.js` | `Sky`, `DayNightCycle`, `SeasonSystem`, `FlatParticleField`, `WeatherSystem` |
| `audio.js` | `AudioSystem` (Web Audio ambience) |
| `main.js` | `SceneApp` orchestrator, render loop, lights, HUD + input wiring |

---

## 3. Day/night cycle — timing & transition logic

Implemented in **`DayNightCycle`** (`weather.js`).

* **Timing.** One full loop takes **15 seconds** (`period = 15`). A continuous
  phase `p = (time / period) mod 1` runs `0 → 1`, where
  `0 = noon`, `0.25 = dusk`, `0.5 = midnight`, `0.75 = dawn`.
* **Keyframe interpolation.** Four keyframes (DAY / DUSK / NIGHT / DAWN) each hold
  a full palette: sky‑top & sky‑bottom colour, fog colour, key‑light colour &
  intensity, hemisphere sky/ground colours & intensity, and an ambient factor.
  Every frame the active segment is found and **all fields are interpolated with
  `smootherstep`** (C² continuity → no visible "stepping"), so sky, lights and fog
  all glide together.
* **Sun & moon.** They ride a full circle across the sky
  (`dir = (sin(2πp), cos(2πp), −0.32)`), the moon exactly opposite the sun. The
  sun disc fades out as it dips below the horizon; stars fade in as it sets.
* **Shadow light.** A single `DirectionalLight` is the key light. Its azimuth
  follows whichever body (sun by day, moon by night) is above the horizon, but its
  **elevation is clamped** so shadows never degenerate at grazing angles. Its
  colour/intensity come from the keyframes (warm & strong by day, dim & blue at
  night) and are nudged **warmer in summer / cooler in winter**.
* **Landmark lights (dusk‑on / dawn‑off).** A `nightFactor` ramps up during dusk
  (`smoothstep(0.21, 0.30)`) and back down **before** dawn
  (`1 − smoothstep(0.66, 0.73)`). Big Ben, the London Eye, Tower Bridge, the bus,
  phone boxes and street lamps all expose `setNight(factor)`, which scales their
  emissive intensity and `PointLight`s — so the city lights itself at dusk and
  goes dark just before dawn.

Day/night can be paused, fast‑forwarded (1×/2×/4×) or jumped to day/night from the
UI; the fast‑forward multiplier scales the climate clocks only, never the render
`deltaTime`.

---

## 4. Four‑season system — timing & transition logic

Implemented in **`SeasonSystem`** (`weather.js`).

* **Timing.** Each season lasts **20 s** (full year = 80 s). A continuous schedule
  keeps the current season "pure" for ~70 % of its length, then **cross‑fades into
  the next season over the final 30 %** (`smootherstep(0.70, 1.0, u)`).
* **One easing mechanism for everything.** The schedule produces a *target*
  parameter set (fog density + tint, foliage & grass colour, petal/leaf/snow
  intensities, mist, seasonal "warmth"). Those targets are then **exponentially
  eased** into the live `display` set every frame
  (`damp01(1.6, dt)`, frame‑rate independent). Because *both* the automatic cycle
  *and* a manual season button feed the same eased target, every transition —
  scheduled or user‑triggered — is smooth, with no special cases.
* **What each season expresses**
  * 🌸 **Spring** — thickest fog + three drifting **ground‑mist** layers (humid,
    misty morning), fresh‑green foliage, gentle **cherry‑petal** fall.
  * ☀️ **Summer** — fog almost gone, deep‑green foliage, warm & saturated key light
    (`warmth = 1`), no falling particles.
  * 🍁 **Autumn** — golden grass, orange foliage, heavy **maple‑leaf** fall.
  * ❄️ **Winter** — cold blue tint, snow‑dusted foliage/grass, heavy **snowfall**.
* The shared tree‑foliage material and the island's grass material are recoloured
  from the eased `display` values, so the whole island changes mood in step with
  the particles and fog.

Fog colour is a blend of the **day/night** horizon colour tinted toward the
**season** colour, and fog **density** comes from the season — so the two systems
combine instead of fighting (e.g. a misty *spring night*).

---

## 5. Particle system & performance strategy

Implemented in **`FlatParticleField`** + **`WeatherSystem`** (`weather.js`).

* **Object pools, zero runtime allocation.** Petals, maple leaves and snow each
  live in a **fully pre‑allocated pool** that is created once and **never grows**.
  The hot update loop reuses a shared scratch `Matrix4`/`Quaternion`/`Vector3`
  (from `utils.js`) so **no objects are allocated per frame** — no GC hitches over
  long runs.
* **Recycling.** Every particle falls, and when it drops below the island it is
  **reset to the top** with fresh random X/Z — a classic pool recycle, so the same
  objects circulate forever.
* **Count‑gated rendering (smooth fades, no popping).** All pool members are
  simulated every frame, but how many are *drawn* is driven by the season
  intensity via **`InstancedMesh.count`** (petals/leaves) and
  **`BufferGeometry.setDrawRange`** (snow). Because the eased intensity changes
  gradually, weather fades in/out naturally with no spawn "line" and no pop.
* **Right tool per particle.**
  * Petals & leaves → **two `InstancedMesh`es of textured quads**. Each instance
    **tumbles** (per‑instance rotation axis/speed) and **sways left/right**
    (`sin` swing), satisfying the "rotation + swing" requirement, and is tinted
    per‑instance (reds/oranges/golds for leaves, pinks/whites for petals).
  * Snow → a single **`THREE.Points`** cloud (one draw call for up to 1500 flakes,
    very cheap) with soft round sprites and gentle sway.
* **Other performance choices.** `renderer.setPixelRatio(min(dpr, 2))`; one
  shadow‑casting light with a 1024² map and a tight ortho frustum; the sky dome,
  sun, moon, stars and clouds are `fog:false` and unlit; the Thames uses a small
  (≈400‑vertex) CPU wave mesh; and `deltaTime` is **clamped** so a backgrounded tab
  can never cause a huge catch‑up jump.

Live **FPS** (status chip) and **active particle count** (drawer) are shown for
debugging.

---

## 6. Camera rotation — how it's implemented

Implemented in **`CameraController`** (`controls.js`) — a dependency‑free orbit
camera using Pointer Events (mouse + touch + pen unified).

* The camera orbits a `target` on a sphere described by `(radius, azimuth, polar)`.
* **Left/right drag → azimuth**, up/down drag → polar (clamped so it can't flip or
  dive under the island). Input is accumulated as deltas and **eased out each
  frame (inertia/damping)**, so motion feels weighty and keeps gliding after you
  let go.
* **Wheel / two‑finger pinch → dolly** between a min/max radius.
* **`update(dt)` runs every frame from the render loop**, independent of input —
  so the scene keeps animating *during* a drag (the pointer handlers only write
  deltas; integration never stops).
* A gentle **auto‑rotate** spins the view when idle (nice for the gallery preview);
  it pauses the instant you interact and resumes after a short idle delay. It can
  be toggled from the drawer.

---

## 7. Responsive / embeddable (320 × 200, 16:10)

Designed to stay usable inside a tiny gallery iframe:

* The 3D canvas always fills the viewport and resizes with it (`ResizeObserver` +
  `resize`), keeping the main scene visible at any size.
* The only always‑on chrome is a small **status chip** (season/time icons + FPS)
  and a 34 px **⚙︎ controls button**. On small embeds the chip shrinks to
  icons‑only and the very short preview hides the drag hint — nothing overlaps or
  overflows.
* All other controls live in a **slide‑in drawer** that is **collapsed by default**
  on small viewports, so it never covers the scene until tapped (and closes again).
  On roomy viewports / a new tab it opens automatically for a fuller UI.
* Buttons are touch‑sized and the canvas uses `touch-action: none` so drag/pinch
  don't scroll the embed.

---

## 8. Bonus features included

* **Strong cel shading** via `MeshToonMaterial` + a shared procedural toon ramp.
* **Drifting low‑poly clouds** and a **rippling Thames** water surface under Tower
  Bridge.
* **UI panel + keyboard shortcuts** to switch season, jump day/night, pause and
  fast‑forward time.
* **FPS + live particle‑count** debug readouts.
* **Responsive (RWD)** with automatic aspect handling.
* **Generative Web Audio ambience** (wind, a soft pad and occasional birdsong)
  that reacts to the weather and time of day (starts muted; toggle with 🔇 / `M`).
* Extra London charm: a red double‑decker bus, red phone boxes and street lamps
  that all light up at night.

---

## 9. Credits

* **Three.js** (MIT) — https://threejs.org — loaded from CDN (r134 UMD build).
* All geometry, materials, textures, audio and animation are original and
  generated at runtime; **no external image, model or audio assets are used.**
