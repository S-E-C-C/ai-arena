# 🏝️ Floating London — Four Seasons Sky Island

A cartoon-styled 3D scene built with **plain HTML + CSS + Three.js** (no frameworks, no
build step, no backend): a floating island carrying **Big Ben**, the **London Eye** and
**Tower Bridge**, with a 15-second day/night cycle and a continuously rotating
four-season weather system (spring mist & drizzle, summer heat, autumn maple fall,
winter snow).

---

## 1. How to run

**Option A — just open the file**

```
open index.html          # macOS
start index.html         # Windows
xdg-open index.html      # Linux
```

All scripts are classic (non-module) scripts, so the page works straight from
`file://` — no CORS problems.

**Option B — any static server** (recommended on iOS/Safari)

```bash
python3 -m http.server 8000      # then visit http://localhost:8000
# or: npx serve .
```

> **Network note:** Three.js is loaded from a CDN, so the first load needs internet
> access (it is then cached by the browser). Everything else — every texture, mesh and
> sound — is generated procedurally in code. If all CDN mirrors are unreachable the page
> shows a clear error message instead of a blank canvas.

### Controls

| Input | Action |
|---|---|
| **Drag left/right** | rotate the camera around the island (the core requirement) |
| **Drag up/down** | tilt (clamped so the camera never flips under the island) |
| **Wheel / pinch** | zoom |
| Idle 6 s | gentle auto-rotation resumes |
| `☰` button | open/close the season & time control sheet |
| `📊` button | FPS / particle count / draw-call overlay |
| `🔈` button | procedural ambient sound (off by default — browsers require a gesture) |
| `⧉` button | shown only inside an iframe: opens the full-size version |
| `1` `2` `3` `4` | jump to Spring / Summer / Autumn / Winter |
| `N` | next season |
| `Q` / `E` | scrub the clock backwards / forwards |
| `T` | cycle Day → Dusk → Night → Dawn |
| `Space` | pause/resume both automatic cycles |
| `D` `M` `C` `R` `H` | stats · sound · controls · reset view · hide HUD |

The scene keeps animating while you drag — input only feeds the camera target angles,
it never gates the update loop.

---

## 2. Three.js version & how it is included

* **Three.js r137 (`three@0.137.5`), UMD build**, pulled from a CDN with automatic
  fallback between mirrors:
  1. `https://cdn.jsdelivr.net/npm/three@0.137.5/build/three.min.js`
  2. `https://unpkg.com/three@0.137.5/build/three.min.js`
  3. `https://cdnjs.cloudflare.com/ajax/libs/three.js/0.137.0/three.min.js`
* Rendering uses **`THREE.WebGLRenderer`** only.
* `OrbitControls` is **not** used — the camera controller is hand-written
  (`OrbitDrag` in `main.js`), which keeps the dependency to a single file and gives
  proper pointer/touch behaviour inside a tiny iframe.
* No other 3D library, engine or UI framework is involved.

### Files

| File | Contents |
|---|---|
| `index.html` | entry point, HUD markup, sequential script loader |
| `style.css` | full-bleed canvas + responsive HUD (desktop / compact / micro tiers) |
| `utils.js` | math, deterministic RNG, toon-material factory, procedural canvas textures, palettes |
| `daynight.js` | `DayNightCycle` — sky shader, sun/moon, star field, light rig, keyframe atmosphere table |
| `island.js` | `Island` — rock body, grass cap, the Thames (animated ribbon), waterfalls, trees, townhouses, lamps, boats, clouds |
| `landmarks.js` | `Landmark` base + `BigBen`, `LondonEye`, `TowerBridge` (incl. a double-decker bus) |
| `weather.js` | `SeasonController` + `WeatherSystem` (pooled leaf / snow / rain / pollen / mist fields) |
| `ui.js` | `HUD` (responsive panel, keyboard shortcuts, stats) + `Ambience` (Web Audio) |
| `main.js` | `App` — renderer, scene assembly, camera controller, rAF loop, adaptive performance |

### Visual assets

**There are no external textures.** Snowflakes, maple leaves, rain streaks, soft
glows, waterfall stripes and stars are drawn at boot into `<canvas>` elements and
uploaded as `CanvasTexture`s; the toon shading ramp is a 3–5 step `DataTexture`.
Everything else is `Box/Cylinder/Cone/Sphere/Torus/Plane/Circle/Icosahedron` geometry,
mostly rendered with `MeshToonMaterial` + a hard gradient map for the cel-shaded look.

---

## 3. Day/night cycle — timing & transition logic

**Period: 15 s** (`DayNightCycle.cycleSeconds`). The normalised phase `p ∈ [0,1)`
advances by `dt / 15` every frame and wraps:

| `p` | moment |
|---|---|
| 0.00 | local noon (sun at zenith) |
| 0.25 | sunset / **dusk begins** |
| 0.50 | midnight |
| 0.75 | sunrise / dawn |

**Sun & moon.** The sun travels a *tilted* circle,
`sunDir = normalize(sin(2πp)·0.92, cos(2πp), sin(2πp)·0.34)`, so it rises and sets
diagonally instead of straight overhead. The moon is exactly `-sunDir`. Both get a
billboard glow; the moon fades in with `smoothstep(-0.02, 0.22, moonDir.y)`.

**Atmosphere interpolation.** Eleven keyframes (noon → afternoon → sunset → dusk →
twilight → midnight → late night → dawn → sunrise → morning → noon) each store:
zenith/horizon/ground sky colours, sun tint, halo strength, directional + moon + hemi
light intensity, hemisphere sky/ground colours, fog colour, fog density and star
opacity. Every frame the table is sampled by:

1. find the bracketing keyframe pair for `p`,
2. ease the local parameter with a smoothstep,
3. `lerp`/`lerpColors` every channel into a reusable state object (zero allocations).

Because the last keyframe is identical to the first, the loop is seamless and
scrubbing the clock by hand (`Q`/`E`, or the Day/Dusk/Night/Dawn buttons) always lands
on a consistent look. The sky itself is a `ShaderMaterial` dome: a three-band vertical
gradient plus a tight sun disc, a wide bloom and a horizon warm-up aligned with the
sun's azimuth.

**Fog** uses `FogExp2`; its colour comes from the keyframe table and its density is
multiplied by a **seasonal humidity factor** (spring ≈ 1.95×, summer ≈ 0.72×), which is
what gives spring its damp, hazy London feel.

**Automatic light-up (dusk → dawn).** One scalar drives everything:

```js
lampFactor = 1 - smoothstep(-0.05, 0.12, sunDir.y);
```

The upper edge (`+0.12`) is still *above* the horizon, so Big Ben's clock faces, the
London Eye's rim and capsules, Tower Bridge's windows and walkways, the street lamps,
the house windows, the phone boxes and the bus interior all start glowing exactly as
dusk begins; they are fully lit shortly after sunset and — symmetrically — have faded
out before dawn finishes. `lampFactor` feeds:

* `material.emissiveIntensity` on a handful of **shared** emissive materials, and
* `light.intensity` of 5 `PointLight`s (1 Big Ben, 2 London Eye, 2 Tower Bridge).

Lights are dimmed to `0` rather than hidden: toggling `light.visible` would change the
scene's light count and force Three.js to recompile every shader program — a visible
hitch twice per cycle.

Big Ben's four clock faces show the in-world time (phase 0 = 12:00), so the hour hand
makes two turns per 15-second day.

---

## 4. Four-season system

A single cursor `pos` walks `0 → 4` and wraps: **Spring → Summer → Autumn → Winter**,
**20 s per season** (`SeasonController.duration`), with the **last 30 %** of each season
cross-fading into the next (`blend = 0.3`):

```js
k      = smoothstep(1 - blend, 1, fract(pos));   // 0 while settled, →1 while blending
w[i]   = 1 - k;            // current season
w[i+1] = k;                // next season      (weights always sum to 1)
```

That 4-component weight vector is the *only* channel between the season clock and the
rest of the app — which is why a manual season switch and an automatic transition look
identical. Consumers:

| Consumer | Effect |
|---|---|
| `Island.applySeason` | blends palettes for grass, shoreline grass, cliffs, sand, two foliage tints, roof tiles and water (spring pink blossom → summer deep green → autumn amber → winter frosted white) |
| `DayNightCycle` | fog density/colour (humidity), sun strength (summer harsher, winter weaker) |
| `WeatherSystem` | particle budget **and** opacity of each field |
| `Island.update` | wind strength for the tree sway |
| `Ambience` | drizzle and wind gain |

Season characteristics:

* **Spring — humid & misty:** drizzle streaks, ~10 slowly drifting ground-mist sheets,
  strongest fog, desaturated-white haze, stars partly hidden, pink blossom foliage.
* **Summer — hot & clear:** thin fog, boosted sun, golden pollen motes rising on the
  thermals, saturated greens.
* **Autumn — maple fall:** hundreds of leaves falling with tumbling spin and a
  side-to-side flutter, amber/red palette.
* **Winter — cold & snowy:** dense slow snowfall, white-blue grass and roofs, stronger
  wind (bigger tree sway), cooler light.

---

## 5. Particle system & performance strategy

**Pools, allocated once at boot — nothing is created or destroyed afterwards.**

| Field | Implementation | Max (high tier) |
|---|---|---|
| Autumn leaves | 3 × `InstancedMesh` (one per leaf colour), plane + alpha-mapped maple shape | 660 |
| Snow | `Points` + procedural snowflake sprite | 2200 |
| Spring drizzle | `Points` + vertical streak sprite | 1000 |
| Summer pollen | `Points`, additive, rising | 220 |
| Spring mist | 10 yaw-billboarded soft quads sharing one material | 10 |

* Per-particle state lives in **flat `Float32Array`s** (position, fall speed, sway
  phase/frequency/amplitude, spin, scale) — no per-particle JS objects, so the GC never
  sees garbage from the weather.
* **Activation = draw range.** `Points` fields call `geometry.setDrawRange(0, active)`;
  the leaf batches set `mesh.count = active`. Turning a season off therefore costs
  *nothing* and allocates *nothing*. Particles that become active again are re-seeded at
  the spawn ceiling so nothing pops into view mid-air.
* **Recycling:** a particle that falls below `y = -6` (just under the island rim) or
  drifts outside a 30-unit radius is re-seeded at the top with fresh random parameters.
* **Partial uploads:** `attribute.updateRange` is narrowed to the active slice so only
  the bytes in use are sent to the GPU each frame.
* **Leaf physics** (commented in `weather.js`): constant terminal velocity on Y, a sine
  sway on X plus a 90°-shifted cosine sway on Z (an irregular spiral), global wind from
  two slow out-of-phase sines, and independent spin on all three axes for tumbling.

**Other performance measures**

* `requestAnimationFrame` + `deltaTime` everywhere; `dt` is clamped to 100 ms so a
  backgrounded tab or a GC pause cannot teleport the simulation, and the clock is
  re-based on `visibilitychange`.
* Scratch `Object3D`/`Vector3`/`Color` instances are reused; textures are cached and
  shared (the waterfall stripe texture is `clone()`d only because foam needs its own
  UV offset).
* Shared materials mean a season or dusk change touches ~15 materials, not ~400 meshes.
* Small props (windows, doors, railings, spokes, chains, clouds, tufts, grass, mist)
  are excluded from the shadow pass; only the island, trees, houses and landmarks cast.
* **Quality tiers** are picked from the initial viewport (`pickQuality`): `low`
  (< 420 × 300 — the gallery preview), `medium`, `high`. They scale prop counts,
  particle pools, shadow-map size, pixel ratio cap and antialiasing.
* **Adaptive watchdog:** a 1-second FPS average below 42 for 3 consecutive seconds trims
  the particle budget (1 → 0.8 → 0.6), then the pixel ratio, then the shadow map; when
  headroom returns (> 56 fps for 8 s) the steps are restored in reverse. Since the pools
  already exist, these adjustments are free.
* Lights are never added/removed and `castShadow` never toggles, so no shader program is
  ever recompiled after the first frames — the usual cause of hitches in long-running
  day/night demos.
* `webglcontextlost` is handled with a readable message instead of a frozen canvas.

During development the loop was driven by a throwaway headless harness (a stub DOM +
stub Three.js) for ~11 400 frames ≈ 190 simulated seconds — about 12 full day/night
cycles and two full years of seasons — including manual season/time switches and
forced quality downgrades. Scene-graph size and particle counts stayed constant
throughout, which is the behaviour the pooling above is designed to guarantee.

---

## 6. Camera rotation — implementation

`OrbitDrag` (in `main.js`) is a compact spherical controller:

* State is `azimuth`, `polar`, `zoom`; each has a target value, and every frame the
  current value approaches it with a **dt-stable exponential damp**
  (`lerp(a, b, 1 - e^(-λ·dt))`), giving smooth inertia at any frame rate.
* `pointerdown/move/up/cancel` (with `setPointerCapture`) handle mouse, pen and touch
  through one code path; `touch-action: none` on the canvas stops the browser from
  stealing the gesture. Two pointers = pinch zoom; the wheel zooms with
  `preventDefault()` so an embedded preview never scrolls the host page.
* Horizontal drag → azimuth (unlimited); vertical drag → polar angle clamped to
  `[0.30, 1.46] rad`, so the camera stays above the horizon and cannot flip.
* Zoom is a **multiplier on an aspect-aware fit distance**:
  `fit(aspect, radius)` computes the distance at which a sphere of that radius fills the
  vertical *and* horizontal FOV, so the island is correctly framed at 320 × 200 and at
  4K alike. It is recomputed on every resize/orientation change.
* After 6 seconds without input a slow auto-rotation resumes, so an unattended gallery
  card keeps moving.

---

## 7. Responsive / embed behaviour (320 × 200, 16:10)

The canvas always fills the viewport; the HUD container is `pointer-events: none` so
drags pass through to the scene, and only its buttons are interactive.

* **Desktop:** status badge (top-left), icon toolbar (top-right), control card under the
  toolbar, optional stats box (bottom-left), one-time hint (bottom-centre).
* **`body.compact`** (< 560 px wide or < 420 px tall): the control card becomes a bottom
  sheet; the hint/stats hide while it is open so they can never overlap.
* **`body.micro`** (< 430 px wide or < 300 px tall — the gallery preview): the badge
  collapses to `season icon · time icon · clock` with a width cap that always clears the
  toolbar; toolbar buttons shrink to 26 px (still comfortably tappable); the sheet's
  season and time rows sit side by side with icon-only buttons and abbreviated toggles,
  so the whole open panel is ~90 px tall and the island stays visible behind it.
* Nothing overflows or overlaps at 320 × 200: two fixed clusters at the top corners,
  everything else collapsed or hidden by default. The panel is closed on load, so the
  initial preview is 100 % scene.
* When the page is in an iframe, a `⧉` button appears that opens the full-size version.

---

## 8. Bonus features included

* `MeshToonMaterial` everywhere with a 3-step / 5-step gradient ramp for a strong cel
  look (plus flat shading on rocks and foliage).
* Cloud layers above *and below* the island, plus the Thames with animated vertex
  ripples, a scrolling highlight sheet, two waterfalls spilling off the rim, and boats
  cruising under Tower Bridge.
* UI panel **and** keyboard shortcuts for manual season / time-of-day switching.
* FPS, frame time, particle count, budget, draw calls, triangles, phase, lamp factor,
  DPR and quality tier in the debug overlay.
* Full RWD: resize/orientation handling, aspect-aware camera framing, three layout
  tiers, DPR cap.
* Procedural **Web Audio** ambience: filtered-noise wind with a gust LFO, spring
  drizzle, a night pad, and a Westminster-flavoured bell arpeggio that rings exactly
  when the landmark lights switch on at dusk and off at dawn (muted until you press
  `🔈`, per browser autoplay policy).
* Extra London flavour: double-decker bus crossing the bridge (driving on the left),
  red phone boxes, Victorian lamp posts, working clock hands on all four Big Ben faces.

---

## 9. Notes & limitations

* First load needs CDN access for Three.js; everything else is offline/procedural.
* Ambient audio starts muted by design (autoplay policy) — press `🔈` or `M`.
* Quality tier is chosen once at boot from the viewport size, so dragging a desktop
  window from tiny to huge keeps the smaller particle pools (pixel ratio and framing
  still adapt). Reload to re-tier.
* Logic (scene layout, season/day-night state machine, pooling, adaptive performance)
  was verified headlessly; colours and light intensities are authored against Three.js
  r137's default linear output with no tone mapping, so switching the renderer to
  `sRGBEncoding` or a tone mapper would need the palette re-balanced.
