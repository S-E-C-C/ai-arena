# 🦁 African Savannah Ecosystem — Canvas 2D

A self-contained 2D African savannah simulation in **vanilla HTML + CSS + ES6 JavaScript**
(no frameworks, no libraries, no sprites — every animal and effect is drawn with Canvas 2D paths).

## How to run

Open `index.html` directly in any modern browser — no build step, no server, no backend.
(A static server such as `python3 -m http.server` works too, but is not required.)

**Controls**

| Input | Action |
|---|---|
| ☀️ 🌦️ 🌧️ ❄️ ⛈️ 🌪️ buttons / keys `1`–`6` | Select weather (Sunny, Rain, Heavy Rain, Snow, Thunderstorm, Tornado) |
| 🍂 / 🌿 button / key `S` | Toggle Dry ↔ Wet season (also auto-rotates every 60 s) |
| 📊 button / key `D` | FPS + particle-pool debug overlay |

The HUD badge (top-left) shows current weather, season and the countdown to the next
automatic season change.

## File layout

- `index.html` — entry point, loads the three scripts below
- `style.css` — responsive UI (controls, HUD, debug overlay)
- `weather.js` — utils, `Pool`, `ParticleSystem`, `SeasonManager`, `WeatherManager`, `LightningSystem`, `Tornado`
- `animals.js` — `Animal` base class + `Lion`, `Elephant`, `Leopard`
- `main.js` — world state, parallax environment rendering, game loop, UI wiring
- `test/` — optional headless smoke/invariant tests (run with macOS `jsc`; not loaded by the page)

## Why Canvas

The scene draws 8 animated animals, ~200 swaying grass blades, parallax clouds/mountains,
and up to ~1,000 live particles per frame. With DOM/SVG each of those would be a retained
node with style/layout cost; Canvas 2D gives one immediate-mode surface where everything
is batched into a handful of path fills/strokes per frame, full control of the z-order,
and zero layout/GC pressure from the renderer itself. Procedural drawing also lets colors
(season tint, light level, snow cover) be computed per frame instead of swapping assets.

## Particle management & performance strategy

- **Single `requestAnimationFrame` loop with `deltaTime`** (clamped to 50 ms so a
  background tab never teleports the world). All motion is dt-scaled; all easing uses a
  frame-rate-independent `1 − e^(−rate·dt)` smoothing factor.
- **Object Pooling** (see below) — zero particle allocation after startup.
- **Batched drawing**: all rain streaks are one stroked path, all snowflakes one filled
  path, etc. — a handful of canvas state changes per frame regardless of particle count.
- **Fractional spawn accumulators** turn a rate (e.g. 430 drops/s) into whole spawns
  without timers or arrays of timers.
- **Fixed-size scenery**: clouds, grass blades, puddle spots and trees are generated once
  (re-generated only on resize) and mutated in place.
- Device-pixel-ratio is capped at 2; grass-blade count scales with width and is capped.

**Verified**: the headless endurance test (`test/longrun.js`) drives 35 simulated minutes
(126,000 frames) while cycling every weather and season; it asserts on every pass that
`active + free === poolSize` (no leak), that no array grows, and that no value goes NaN.

## Object Pooling details

`Pool` (in `weather.js`) pre-allocates **all 1,500 particle objects at startup**.

- `acquire()` pops from a free-list; when the pool is empty it returns `null` and the
  spawner simply skips that particle — the system **never allocates after init**, giving a
  hard memory ceiling no matter how often the weather is switched.
- `release()` pushes the object back; live particles sit in a dense array and are removed
  with **O(1) swap-remove**, so update order stays cache-friendly and nothing is spliced.
- One generic particle shape (`type` field: rain / snow / splash / debris / dust) means a
  single pool serves every weather, so switching weather *recycles* old particles
  naturally: rain stops being spawned, in-flight drops land within ~1 s and return to the
  free-list ready for snow or tornado debris.

## Thunderstorm safe-zone algorithm (lightning never hits an animal)

Implemented in `LightningSystem.findSafeX()` (commented in code). At the instant of each
strike:

1. Every animal's **live position** produces a forbidden interval `[x − 95u, x + 95u]`
   (`u` = world scale unit).
2. Intervals are sorted and **merged**.
3. The **complement** of the merged set inside the visible strip is the list of safe gaps.
4. Gaps narrower than `46u` are discarded; one of the remaining gaps is chosen with
   probability **proportional to its width**, and the strike point is a random x inside
   it, inset from both edges.
5. If no safe gap exists, **the strike is skipped entirely** — safety beats spectacle.

The bolt itself zig-zags, but its cumulative horizontal wander is clamped inside a
corridor that tapers to **zero at ground level**, so the ground-contact point is *exactly*
the chosen safe x. The invariant test fires ~40 strikes over 3 simulated storm-minutes and
asserts every ground contact stays clear of every animal.

## Tornado chase

The tornado eases in from the left, then each frame finds the animal with the smallest
horizontal distance and drifts toward it at `30u px/s` — deliberately **slower than any
animal**, especially since nearby animals gain a `fear` boost (up to +150 % speed) that
fades with distance. It also vacuums grass/dust debris particles that spiral up the
swaying funnel (secondary effect), and kicks up a dust skirt at ground contact.

## Animal behaviour & season logic

All animals travel left → right and **wrap seamlessly**; weather/season switches only
modulate their parameters mid-stride — positions and states are never reset.

- **Lions (3, pride)** — slow patrol (`27u px/s`). Rank 0 leads a state machine
  (walk ⇄ rest); followers steer toward a slot behind the leader and lie down with him.
  Rest icon 💤.
- **Elephants (3, herd)** — slowest (`19u px/s`), wide spacing, flapping ears (faster in
  dry heat), swinging trunk. Passing the waterhole they may stop to **drink** (trunk dips
  to the water, 💧) — far more eagerly in the dry season — and occasionally raise the
  trunk to trumpet 🎺.
- **Leopards (2, solitary)** — fast (`78u px/s`), slightly translucent stealth gait with
  rosette coats; brief scanning pauses 👀; passing an acacia they may **climb** it
  (smooth vertical animation up the trunk, a pause on the branch 🌿, then down).

**Modulation** (continuous, eased):

- *Weather* multiplies speed / rest-frequency / herd-gap: storms make everyone nervous and
  fast with almost no resting; snow slows everyone to 0.6× and huddles herds; rain makes
  the wet-loving elephants playful; heavy rain slows and clusters.
- *Season* (`mix` eases 0→1 over ~3 s): **wet** season = greener grass, bigger waterhole,
  +14 % speed, −35 % resting, looser herds; **dry** season = golden grass, amber haze,
  shrunken waterhole, more resting, tighter clustering, elephants drink far more often,
  and snow intensity is reduced (it "melts") while rainfall is boosted in the wet season.

## Art & environment

Layered parallax scene: gradient sky with a sun that fades behind cloud cover → drifting
procedural clouds (independent speeds) → two mountain/hill ridges → gradient grassland
with a sunlit horizon band → reflective waterhole (grows/shrinks with season + rain) →
rain **puddles** that accumulate and dry out → three swaying acacia trees → depth-sorted
animals with soft shadows → foreground swaying grass → particles, tornado, lightning →
global light/flash grading. Snow gradually whitens the ground and melts afterwards.

## Responsive embed (320 × 200 works)

The canvas fills any viewport; the world unit, grass density and animal scale derive from
viewport size. Controls are a single bottom-center pill of circular icon buttons that
shrink (≥22 px tap targets) via `clamp()` + a small-viewport media query; the HUD is a
tiny translucent badge; the debug overlay is opt-in. Nothing overlaps or hides the scene
at 320 × 200 (16:10), and window resizing rescales animal positions proportionally so the
loop never visually breaks.

## Headless tests (optional)

With macOS JavaScriptCore:

```sh
jsc test/harness.js weather.js animals.js main.js test/driver.js      # smoke, 7,800 frames
jsc test/harness.js weather.js animals.js main.js test/invariants.js  # lightning/pool/tornado
jsc test/harness.js weather.js animals.js main.js test/longrun.js     # 35 sim-minutes, leak check
```

## Assets

None — every visual is drawn procedurally with Canvas 2D paths. The only "assets" are the
emoji used on UI buttons and mood icons, rendered by the system font.
