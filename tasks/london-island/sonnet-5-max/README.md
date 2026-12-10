# Floating London Sky Island

A cartoon-style, single-page Three.js scene: a floating island carrying Big Ben, the
London Eye and Tower Bridge, with a 15-second day/night cycle and a four-season
weather system (spring mist, summer sun, autumn leaves, winter snow).

## 1. How to run

No build step and no dependencies to install. Either:

- **Open directly**: double-click `index.html`. Works as-is in Firefox; in Chrome/Edge
  this also works because `main.js` is loaded as a classic (non-module) script - see
  "Three.js version & loading" below for why that matters.
- **Simple static server** (recommended, and required for the "open directly" case in
  some Chromium setups that restrict local file reads): from this folder run e.g.
  `npx serve .` or `python3 -m http.server 8080`, then open the printed `localhost` URL.

The scene needs an internet connection the first time it loads, because Three.js itself
is fetched from a CDN at runtime (see below). Everything else (geometry, textures,
shaders, audio) is generated procedurally in code - there are no image/audio assets to
fetch.

## 2. Three.js version & loading strategy

- Targets **Three.js r160 (0.160.0)**, comfortably above the r134 minimum, loaded as an
  ES module build (`build/three.module.js`).
- `index.html` loads every local script as a **classic script** (`<script src="...">`,
  no `type="module"`). This is deliberate: Chrome/Edge refuse to load a *local*
  `type="module"` script directly from a `file://` page (CORS on the `file:` scheme),
  which would break the "just open index.html" path. Classic scripts have no such
  restriction, on `file://` or `http(s)://` alike.
- Inside `main.js`, Three.js is pulled in with a dynamic `import()` - which *is* allowed
  from a classic script, and works for a **remote** URL regardless of the page's own
  protocol, because the module fetch is a normal cross-origin HTTPS request (the CDNs
  send permissive CORS headers), not a `file://` read.
- `main.js` races through a short list of CDN mirrors (jsdelivr, unpkg, with a couple of
  version fallbacks) with a per-candidate timeout, so a single flaky host doesn't stall
  startup. If every candidate fails (e.g. fully offline), the loading overlay turns into
  a plain-language error instead of a silent blank page.
- All the `js/*.js` files are plain classic scripts sharing one small namespace object,
  `window.LDN`. None of them touch `THREE` at parse time - every class takes `THREE` as
  an explicit constructor argument, supplied by `main.js` only after the CDN import has
  resolved. This keeps the module-loading trick fully contained to `main.js`.
- Colour management is feature-detected (`THREE.SRGBColorSpace` vs. the older
  `THREE.sRGBEncoding`) so the same code renders correctly whichever candidate version
  ends up loading.

## 3. Project structure

```
index.html          Entry point: DOM/HUD markup, loads all scripts in order
style.css            Responsive HUD styling
main.js              Boots Three.js, builds the scene, owns the render loop
js/utils.js          Math/colour helpers, procedural canvas textures, toon outline helper
js/skyAndClouds.js   SkyDome (gradient backdrop), StarField, instanced CloudField
js/island.js         Island (floating landmass) + River (shimmering Thames segment)
js/landmarks.js      BigBen, LondonEye, TowerBridge
js/decor.js          Tree / Cottage / StreetLamp / PhoneBooth + the Decor scatter manager
js/weatherSystem.js  Particle pools (snow/leaves/mist/pollen) + season blend state machine
js/dayNightCycle.js  Sun/moon, lights, sky colour keyframes, stars, lamp-on factor
js/cameraControls.js Custom drag-to-orbit camera (mouse/touch/wheel/pinch)
js/soundSystem.js    Procedural Web Audio ambience (wind + drone), season/time aware
```

Every class follows the same shape: a constructor `(THREE, opts)` that builds a
`THREE.Group` (`.group`, or `.mesh`/`.points` for pooled particles), an `update(dt,
elapsed, ...)` called once per frame, and, where relevant, `setNightLight(t)`.

## 4. Day/night cycle (15 s) - logic

`DayNightCycle` reduces the whole cycle to one continuous value:

```
phase = (elapsedTime / 15) mod 1          // 0..1, loops forever
angle = phase * 2π
sunElevation = sin(angle)                 // -1..1
```

`phase = 0/0.25/0.5/0.75` line up with dawn / noon / dusk / midnight. The sun orbits on
a circle using `(cos(angle), sin(angle))`; the moon orbits the same circle **180°
opposite** (`angle + π`), so exactly one of them is ever "up" at a time. Everything else
is a smooth, independent function of `sunElevation` or of `phase` - there is no
state-machine with discrete "day"/"night" modes, which is what makes every transition
glitch-free:

- **Sky colour**: four fixed keyframes (`dawn/noon/dusk/midnight`) per gradient (sky
  top, sky bottom, hemisphere ambient colour, hemisphere ground colour). Because the
  keyframes are always exactly a quarter-cycle apart, `sampleKeyframes()` finds the
  active segment with simple division (`floor(phase/0.25)`) instead of a general search,
  and linearly blends within that quarter.
- **Light intensity**: `sunLight` and `moonLight` are two independent `DirectionalLight`s
  whose intensity is `smoothstep(sunElevation)` / `smoothstep(-sunElevation)` - so they
  cross-fade through the horizon with no pop. Only the sun casts shadows (one shadow map
  is plenty for a scene this size; a second shadow-casting light would double the cost
  for little visual gain).
- **Landmark lamps**: `lightsOnFactor = smoothstep(0.03, 0.22, nightFactor)` ramps the
  point lights/emissive windows on Big Ben, the London Eye and Tower Bridge on early in
  dusk and off again just before dawn finishes - matching the spec without a hard digital
  on/off switch.
- **Stars**: a `Points` field whose opacity is `smoothstep(0.08, 0.35, nightFactor)`.
- **Sun/moon position**: billboardone `THREE.Sprite`s plus additive glow sprites;
  opacity fades out near the horizon so whichever body is "down" doesn't visually bleed
  through.

`setPhase(p)` (used by the day/night HUD button and the `D`/`N` keys) just re-anchors an
internal time offset so the *next* frame lands exactly on the requested phase, then time
keeps flowing forward normally - no special-cased jump logic elsewhere.

## 5. Four-season weather - logic

`WeatherSystem` keeps a 4-element **continuous weight vector**
`[spring, summer, autumn, winter]` that always sums to 1, instead of a single "current
season" enum. Every visible effect of a season - fog colour/density, particle
population, foliage colour - is a **weighted blend** across all four, which is what lets
two seasons visibly overlap mid-transition instead of hard-cutting.

- An auto-cycle timer holds each season for `holdDuration` seconds (55s by default),
  then sets a one-hot `target` vector for the next season.
- Every frame, `weights[i] += (target[i] - weights[i]) * k` with a frame-rate
  independent `k = 1 - exp(-rate * dt * 3)` - an exponential ease, so weights smoothly
  chase whatever the current target is. Pressing a season button/number key just changes
  `target` (via `setSeason()`), which works identically whether it happens mid-transition
  or at rest - there's no special "cancel the current transition" code path needed.
- Fog colour/density and every registered material tint (grass, tree foliage) are
  computed as `Σ weight[i] * colour[i]` each frame (`LDN.blendColors`).
- Each particle pool's visible population is simply `maxCount * weight[season]`,
  rounded - see the performance section below for why this is cheap.

Manual season/day-night overrides do **not** pause the automatic cycle; they just jump
it (resetting the hold timer), so the showcase keeps running on its own for an unattended
gallery/iframe preview, while still being instantly overridable via the HUD or keyboard
(`1`-`4` season, `D`/`N` day/night, `M` mute, `H` toggle the info drawer).

## 6. Particle system & performance

Two pooling strategies, chosen per particle type, both following the same rule: **
allocate the maximum buffer once at startup and never again** - only how much of it is
*drawn* changes at runtime.

- **Snow / spring sparkle / summer pollen -> `PointsPool`** (`THREE.Points` + one
  `Float32Array` position buffer). `THREE.Points` sprites always face the camera "for
  free", which is exactly right for soft round glow/snow sprites and needs no per-particle
  rotation math. Visible count is controlled with `BufferGeometry.setDrawRange(0, n)`.
- **Autumn leaves -> `ParticlePool`** (`THREE.InstancedMesh`, one draw call per colour
  variant). Leaves need independent rotation + left/right sway, which flat `Points`
  sprites can't express, so each leaf gets its own instance matrix. Visible count is
  controlled with `InstancedMesh.count`.
- Both pools are driven by a tiny shared `init(rng, bounds)` / `step(particle, dt,
  elapsed, out, bounds)` pair per behaviour (`stepSnow`, `stepLeaf`, `stepFloaty`), so
  adding a new weather type later only means writing one new pair of functions.
- **Recycling, not spawning/destroying**: once a particle falls below (or rises above)
  its bounds it's teleported back to the opposite edge with a new random XZ - there is
  never an allocation or GC pressure from "running out" of a season's particles.
- **No per-frame allocations anywhere in the hot path**: every `update()` writes into a
  pre-allocated scratch `Object3D`/`Color`/array instead of calling `new`. This matters
  most for long unattended runs (the gallery-preview use case) - nothing here should
  create GC churn or degrade after minutes of running.
- Leaves use a plain alpha-mask texture tinted by material colour (4 small pools, one
  per autumn hue) rather than `instanceColor`, which keeps the code correct on older
  Three.js too (the CDN fallback chain can land on an older build).
- Everything else reuses instancing where it naturally fits: the London Eye's 16 spokes
  are one `InstancedMesh`, the cloud layer's ~64 puffs are one `InstancedMesh` (a single
  draw call for the whole sky of clouds).

## 7. Camera controls

Implemented from scratch in `CameraControls` (no `OrbitControls` import) using classic
spherical coordinates around a fixed target point:

```
x = r * sin(phi) * sin(theta)
y = r * cos(phi)
z = r * sin(phi) * cos(theta)
```

- Pointer Events (`pointerdown/move/up/cancel`) handle mouse **and** touch identically;
  a one-finger drag changes `theta`/`phi` (azimuth/polar), a two-finger pinch changes
  the radius (zoom), and the mouse wheel also zooms.
- `theta`/`phi`/`radius` are the *current* values; drag input only changes a parallel
  `target*` triple, and `update(dt)` eases the current values toward the targets with a
  frame-rate-independent damping factor - so motion stays smooth under a variable frame
  rate instead of snapping straight to the pointer.
- The polar angle is clamped so the camera can't flip over the top/bottom pole.
- After a few seconds of no interaction, the camera gently auto-orbits on its own -
  useful since this scene is also meant to sit, un-clicked, inside a small gallery
  iframe card. Any new pointer input cancels the auto-rotate immediately.
- The animation loop runs on `requestAnimationFrame` regardless of pointer state, so the
  whole scene (particles, day/night, landmarks) keeps animating while the user is
  actively dragging, per the spec.

## 8. Responsive / embed behaviour

`index.html`'s canvas fills `#app` at 100% width/height; `main.js` resizes the
renderer/camera on both a `window.resize` listener and a `ResizeObserver` on the canvas's
parent (so it also reacts to the host iframe being resized without a `window` resize
event). The HUD (`style.css`) is mobile-first: a slim always-visible bar top and bottom
(season switch, day/night, mute, an info-drawer toggle) that shrinks further under
320&times;200-ish viewports, with the full text/FPS/particle-count info panel only
appearing inline once the viewport is comfortably larger (a "new tab" sized window).

## 9. Notes

- No external image or audio assets are used anywhere - every texture (toon shading
  ramp, snowflake, leaf, glow, star) is generated on an offscreen `<canvas>` at startup,
  and all ambience audio is synthesised with the Web Audio API. Nothing to credit.
- Shadows are limited to the single sun-facing `DirectionalLight` (PCF soft shadows) for
  performance; the moon light and all landmark point lights are shadow-free by design.
