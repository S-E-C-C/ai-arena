# 浮遊東京島 · Floating Tokyo Island

A cartoon-style 3D scene built with plain **HTML + CSS + Three.js**. A floating island bobs gently in the sky. Tokyo Tower stands in the middle, with a torii gate, a five-storey pagoda and a mini Mount Fuji around it. Maple leaves fall continuously, and a full day/night cycle runs every **15 seconds**.

---

## 1. How to run

No build step, no backend.

- **Option A:** double-click `index.html`. Every script is a classic (non-module) script, so it also works from `file://`.
- **Option B:** use any static server, for example:
  ```bash
  npx serve .            # or
  python3 -m http.server 8080
  ```
  Then open `http://localhost:8080/`.

You need an internet connection the first time, because Three.js loads from a CDN.

## 2. Three.js version & how it's loaded

| Item | Value |
|---|---|
| Version | **r147** (`three@0.147.0`), which meets the "v134 or newer" requirement |
| Build | UMD `build/three.min.js` (exposes the global `THREE`) |
| CDN | `https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js` |
| Fallback | If `window.THREE` is still missing, an inline script loads the same file from `unpkg.com` |
| Renderer | `THREE.WebGLRenderer` (antialias, PCF soft shadows) |

No other 3D library, engine or framework is used. `OrbitControls` isn't used either; camera control is hand-written (see §6). **No external textures** are used. All textures (the glow sprite and the toon gradient ramp) are generated in code, and all geometry is built from Three.js primitives.

## 3. File structure

```
index.html            entry point: HUD markup + script tags (load order matters)
style.css             HUD / responsive styles
main.js               App (bootstrap, rAF loop, adaptive quality), Hud, keyboard
js/utils.js           math, seeded RNG, toon material factory, outlines, glow sprites, leaf geometry
js/dayNightCycle.js   DayNightCycle: keyframed time-of-day state machine
js/environment.js     SkyDome (+stars), CelestialBodies (sun/moon), CloudSystem, DistantScenery
js/landmarks.js       Landmark base class, Torii, Pagoda, MountFuji
js/island.js          Island: landmass, pond + waterfall, trees, decorations, fireflies, islets
js/tokyoTower.js      TokyoTower: procedural instanced lattice + night illumination
js/mapleLeafSystem.js MapleLeafSystem: pooled instanced particles
js/cameraRig.js       CameraRig: drag/pinch/wheel orbit with inertia
js/ambientAudio.js    AmbientAudio: procedural Web Audio soundscape
```

Each module attaches its class to the global namespace `window.TI`.

## 4. Day/night cycle: timing & transitions (`DayNightCycle`)

**Clock.** On every frame, `time += deltaTime × speed`, wrapped modulo `period` (15 s). The normalised phase is `p = time / period`:

| p | 0.00 | 0.25 | 0.50 | 0.75 |
|---|---|---|---|---|
| | noon (12:00) | sunset (18:00) | midnight | sunrise (06:00) |

The HUD labels the quarters **Day → Dusk (p ≥ 0.18) → Night (≥ 0.31) → Dawn (≥ 0.70) → Day (≥ 0.84)**.

**Smooth transitions.** A keyframe table (9 keys: noon, afternoon, golden hour, twilight, night ×2, pre-dawn, sunrise, morning) stores:

- the sky top, horizon and bottom colours
- fog colour
- hemisphere sky and ground colours, plus intensity
- sun colour and intensity
- moon intensity
- star opacity
- an emissive "cloud glow" tint

`evaluate(p)` finds the two surrounding keys and blends **every channel** with an eased factor `e = smoothstep(0, 1, local)`. Each segment therefore starts and ends with zero velocity, so nothing pops. The last key blends back into the first at `p = 1`, which makes the loop seamless. The output goes into one pre-allocated state object, so nothing is allocated per frame.

**Sun & moon.** Their positions are computed analytically. Both move on a circle in a tilted plane: `sunDir = normalize(sin 2πp, cos 2πp, −0.38)`, and the moon sits roughly opposite. Their light is also gated by elevation (`smoothstep(−0.04, 0.14, elevation)`), so it fades exactly as each body sinks below the horizon. The sky shader draws matching sun and moon halos, and the visible sun disc shifts from yellow toward orange near the horizon.

**One key light.** A single shadow-casting `DirectionalLight` is the sun while the sun is higher than the moon, and the moon (cool blue) otherwise. The switch happens at the horizon, where both intensities are ≈ 0, so it can't be seen, and only one shadow map is ever rendered.

**Automatic lamps.** `lightLevel(p) = smoothstep(0.18, 0.22, p) × (1 − smoothstep(0.66, 0.70, p))`:

- Lamps start fading in at the **start of dusk** (p = 0.18).
- They are fully off by p = 0.70, which is **before dawn** (sunrise is at 0.75).

This one scalar drives every light source:

- **Tokyo Tower:** emissive glow on the lattice and decks, a chase of bulbs up the legs, the aviation beacon, a halo, and a `PointLight`.
- **Torii:** stone-lantern windows and paper lanterns (with candle flicker), plus a `PointLight`.
- **Pagoda:** window strips, corner lanterns, the spire jewel, and a `PointLight`.
- **Mount Fuji:** a trail of hiking lanterns with a chase effect, plus a summit glow.
- **Elsewhere:** the lantern on one islet and the fireflies.

Glow sprites are hidden when their opacity reaches 0. Point lights keep a constant count (only their intensity changes), so shaders never need to recompile.

## 5. Particle system & performance (`MapleLeafSystem` and friends)

- **One draw call for all leaves.** Every leaf is an instance of a single `InstancedMesh` built from a procedural five-lobed maple-leaf `ShapeGeometry`, with per-instance colours from an autumn palette.
- **Object pool.** All particle state lives in pre-allocated `Float32Array`s (structure of arrays). Leaves are never created or destroyed:
  - A leaf that falls below the floor or drifts too far is **recycled** to the top with fresh random parameters.
  - A leaf that touches the island **lands**, lies flat for 2.5–6 s, shrinks away, and is then recycled.

  The hot loop allocates nothing, so memory stays flat no matter how long the page runs.
- **Leaf physics.** Each leaf is a pendulum oscillator `s = sin(ωt + φ)`:
  - Sideways velocity = `s × amplitude` along a per-leaf heading, plus a gusty global wind made from summed slow sines.
  - Falling speed = `v₀ × (0.45 + 0.85·s²)`: fastest mid-swing and almost hovering at the turning points, which gives the characteristic "rocking" fall.
  - Rotation is a tumbling spin plus a roll and pitch tied to `s`, so each leaf banks into its swing.
  - Ground contact uses `Island.isOverIsland()` and `heightAt()` (which includes Mount Fuji's slope).
- **Instancing elsewhere.** The tower lattice (~200 beams, orange and white bands set via instance colour), the tower bulbs, the Fuji trail lights, the clouds (~140 puffs in one mesh), grass tufts, flowers and the carpet of fallen leaves are all `InstancedMesh`es.
- **GPU-side animation.** Stars twinkle, fireflies drift and the waterfall flows entirely in small custom shaders, with no CPU work per vertex.
- **Adaptive quality.** FPS is sampled every 0.5 s:
  - If it stays low (< 42 fps for 2 s), the pixel ratio drops first, then the active leaf count (`setActiveCount`, which just changes `mesh.count` and never reallocates).
  - If there is sustained headroom (> 56 fps for 6 s), quality is restored. The different thresholds prevent oscillation.
- **Other measures:**
  - `deltaTime` is clamped to 0.1 s, so returning to a background tab doesn't cause a jump.
  - Pixel ratio is capped at 2.
  - The shadow map is 1024 px on small screens and 2048 px otherwise.
  - The HUD only touches the DOM when a displayed value actually changes.
  - Audio voices disconnect themselves when they end.

## 6. Camera rotation (`CameraRig`)

The controller is hand-written and uses Pointer Events, so mouse, touch and pen share one code path:

- **Left/right drag → azimuth θ.** Up/down drag adjusts the polar angle φ, clamped so you can't look under the island or straight down.
- **Size-independent speed.** Rotation per pixel is normalised by the canvas width: dragging across the whole canvas turns about 0.85 of a full revolution, whether it's a 320 px iframe or a 4K window.
- **Inertia.** The velocity at release is kept and decays with `exp(−3.2·dt)`, so it behaves the same at any frame rate.
- **Zoom.** Mouse wheel and two-finger pinch change a zoom factor (0.5–1.6×).
- **Auto-rotate.** After 2.5 s idle, a slow auto-rotate eases back in. Toggle it with the ↻ button or the `R` key.
- **Responsive framing.** `fit(aspect)` computes the camera distance that keeps the island's bounding sphere inside *both* the vertical and horizontal field of view. Portrait, landscape and tiny 16:10 cards all frame the scene properly. It runs again whenever the stage is resized (`ResizeObserver` plus the window `resize` event).
- **Continuous animation.** Input handlers only update numbers. The `requestAnimationFrame` loop never waits on input, so everything keeps animating while you drag.

## 7. Controls

| Input | Action |
|---|---|
| Drag (mouse / touch) | Rotate view (left–right; up–down tilts slightly) |
| Wheel / pinch | Zoom |
| ⏸ button / `Space` | Pause or resume the day cycle |
| `1×` button / `1`–`4` / `+` `−` | Cycle speed 1×, 2×, 4×, 8× |
| `N` | Jump to the next phase (dusk → night → dawn → day) |
| ↻ button / `R` | Toggle auto-rotate |
| `←` `→` | Spin the camera |
| 🔊 button / `M` | Toggle the procedural ambient sound |
| 📊 button / `D` | Toggle the stats / shortcuts panel (FPS, leaf count, draw calls…) |

## 8. Responsive embed (320 × 200, 16:10)

- The canvas always fills the viewport. Camera distance is recomputed from the aspect ratio, so the island, tower and landmarks stay in frame.
- The HUD is laid out so nothing overlaps:
  - **Top-left:** a compact clock chip (phase icon, label, time and a cycle progress bar).
  - **Bottom-right:** the toolbar of 5 round buttons.
  - **Bottom-left:** a transient "drag to rotate" hint, sized so it can never reach the toolbar.
- In small viewports, CSS variables shrink the buttons to 28–30 px, which are still easy to tap. The title is hidden and the stats drawer is folded by default (it opens above the toolbar, scrolls internally, and hides secondary rows and keyboard help).
- In a large window, the stats panel opens automatically and the title is shown.

## 9. Art direction notes

- **Shading:**
  - `MeshToonMaterial` with a 3-step `NearestFilter` gradient ramp gives hard cel shading.
  - Inverted-hull outlines (back-face, slightly enlarged copies) give the ink-line look.
  - The island's rocky underside is flat-shaded, with vertex-coloured strata.
- **Colour palette:** warm autumn reds, oranges and yellows against a bright toy-like green and sky blue. Dusk shifts to a coral and violet palette, night to deep indigo with warm lamp glows, and dawn to lilac and peach.
- **Atmosphere:**
  - A gradient sky dome with sun and moon halos, and cartoon sparkle stars.
  - Drifting toon clouds, including a "sea of clouds" beneath the island.
  - A ring of distant mountains and a giant far-away Fuji, tinted by the fog colour (aerial perspective).
- **Details:**
  - A waterfall spilling off the rim, a lily pond, maple trees swaying in the breeze, and fireflies at night.
  - Floating islets carrying a tree, a stone lantern and a tiny torii.
  - The tower's real-world international-orange and white bands.
  - A temple bell that rings when the lamps switch on (with sound enabled).

## 10. Bonus features implemented

- ✅ Strong toon rendering (`MeshToonMaterial` + outlines)
- ✅ Clouds and distant mountains
- ✅ Keyboard shortcuts to speed up or skip through the cycle
- ✅ Particle count / FPS / draw-call debug panel
- ✅ RWD: automatic resize and re-framing
- ✅ Day/night-aware background audio (Web Audio API, fully synthesised: wind and birds by day, crickets and a drone at night, a bell at dusk)
