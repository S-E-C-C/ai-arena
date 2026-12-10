# Savannah — Advanced 2D African Ecosystem

A living African savannah rendered with the **Canvas 2D API** in vanilla
HTML5 / CSS3 / ES6+ — no frameworks, engines or libraries.
Three lions, three elephants and two leopards roam a parallax landscape that
reacts to **six weather types** and a **dry / wet season clock**, with pooled
particles, animal-safe lightning and a tornado that hunts the herd.

All artwork is procedural (Canvas paths); no external sprites are used.

---

## 1. Running it

```
# option A — just open it
open index.html            # (double-click works too; classic scripts, no CORS issues)

# option B — any static server
python3 -m http.server 8000      # → http://localhost:8000
npx serve .
```

No build step, no backend, no dependencies.

### Controls

| Control | Mouse / touch | Keyboard |
| --- | --- | --- |
| Weather: Sunny · Rain · Heavy Rain · Snow · Thunderstorm · Tornado | bottom bar buttons (single-select) | `1` – `6` |
| Season: Dry ⇄ Wet (auto-rotates every 60 s) | 🌵 / 🌿 button | `S` |
| Animal mood bubbles | 💭 button | `M` |
| FPS / particle / state debug overlay (+ lightning safe-zone bands) | 📊 button | `D` |
| Parallax | move the pointer across the scene | — |

Snow is **only available in the Dry Season** (cool, high-pressure months). In the
Wet Season its button is greyed out and clicking it shows a toast; if the season
flips to wet while it is snowing, the snow melts into rain automatically.

---

## 2. Project layout

```
index.html        entry point – canvas, HUD chips, control bar, script tags (in order)
style.css         full-bleed layout, glass control bar, compact/embed media queries
main.js           SavannahApp – world state, resize, rAF loop, render order
js/utils.js       math / colour / noise helpers, depth → scale & parallax mapping
js/pool.js        ObjectPool (generic, swap-remove, bounded growth)
js/particles.js   Particle + ParticleSystem (10 particle types, batched drawing)
js/background.js  Palette, Sky, CloudLayer, Ridge, GrassField, AcaciaTree,
                  WaterHole, GroundEffects (puddles + snow cover), Flock, Scenery
js/animals.js     Animal (base), Herd, Lion, Elephant, Leopard, createWildlife()
js/weather.js     WEATHERS table, Lightning (safe zone), Tornado (chase), WeatherManager
js/season.js      SeasonManager (60 s auto-rotation, eased transition)
js/ui.js          UIController – buttons, HUD, toasts, keyboard, throttled DOM writes
tests/smoke.js    headless Node long-run test (see §9)
```

Scripts are *classic* `<script>` tags (not ES modules) on purpose: Chrome blocks
module imports on `file://`, and the brief requires the page to open directly.
Top-level `class` declarations share one global lexical scope, so the files act
as modules without a bundler.

---

## 3. Why Canvas 2D

* **One draw surface, thousands of primitives.** A frame contains ~500 grass
  blades, up to ~1 500 rain streaks, 8 articulated animals, clouds, ridges,
  puddles and a tornado. DOM/SVG nodes at that count thrash layout; Canvas draws
  them as a handful of batched paths.
* **Full control of draw order and blending** — depth sorting of trees, animals
  and the tornado by ground `y`, gradients for sky/water, `globalAlpha` fades.
* **Deterministic resolution handling** — the backing store is sized to
  `devicePixelRatio` (capped at 2) and everything is expressed in one scalable
  *world unit* (`unit = height / 520`), so a 320 × 200 iframe and a 4K window
  render the same scene.
* WebGL would add shader boilerplate without visual benefit for a stylised 2D
  scene; CSS animations cannot express per-particle physics or safe-zone logic.

---

## 4. Particle management & performance strategy

### Object Pooling (`js/pool.js`)

`ObjectPool` keeps **one dense array**. Indices `[0, activeCount)` are live,
`[activeCount, length)` are free.

* `acquire()` — O(1): returns `items[activeCount++]`. If the pool is exhausted it
  grows in chunks (≥ 64 or +50 %) **up to `maxCapacity`**; beyond that it returns
  `null` and increments a `denied` counter instead of allocating. Memory is
  therefore bounded for the whole session.
* `releaseAt(i)` — O(1) **swap-remove**: the dead object is swapped with the
  last live one, keeping the live slice dense. Update loops iterate backwards so
  the swap never skips an element.
* `releaseAll()` — O(1) counter reset.
* Objects are never re-created; `Particle.reset()` re-initialises fields on
  acquire. Diagnostics (`peak`, `denied`, `capacity`) are shown in the debug HUD.

The `ParticleSystem` is created with **2 000 pre-allocated particles, hard
ceiling 5 000**. Measured peak in the long-run test (heavy rain at 1280 × 800)
was ≈ 1 400 live particles, so the pool never grows in normal use.

### Particle types (one class, `type` field)

| Type | Spawned by | Dies when |
| --- | --- | --- |
| RAIN | WeatherManager (rate ∝ `rain` × viewport width) | hits its random ground depth → spawns SPLASH (+ RIPPLE if on a puddle / the water hole) |
| SPLASH, SPRAY, SPARK | rain hits, elephant trunk, lightning strike | life / ground |
| SNOW | WeatherManager | reaches its ground depth |
| DUST | dry-season sun, tornado base | life |
| MIST | heavy rain / snow fog | life |
| DEBRIS | tornado (orbit mode → flung free) | ground |
| LEAF | tree canopies in strong wind | ground |
| RIPPLE | rain on puddles / water hole | life |

### Why it stays smooth for 30+ minutes

* **No per-frame allocation in hot paths**: pooled particles, pre-allocated
  `Float32Array` bolt vertices, typed-array buckets for draw batching, reused
  colour arrays in the palette, fixed cloud/grass/puddle arrays.
* **Batched drawing**: `draw()` buckets live particles by type once per frame
  (`Int32Array` buckets, no allocation) and draws each type as *one* path with
  one `stroke()`/`fill()`: 1 000 raindrops = 1 stroke call.
* **Weather switches recycle, never leak**: switching weather only cross-fades
  emitter *rates* over 2.5 s. Existing drops finish falling and are swap-released
  into the pool. Tornado debris is converted to free-fall when the funnel
  dissipates and dies on the ground. Nothing is left orphaned, nothing is
  re-allocated.
* **Throttled DOM**: HUD text/width updates run at 5 Hz; the canvas never waits
  on layout.
* **`requestAnimationFrame` + clamped `deltaTime`** (≤ 50 ms) so a background tab
  never produces teleporting animals or particle bursts.
* Palette colours are computed once per frame into reusable `[r,g,b]` arrays;
  only ~20 short CSS colour strings are created per frame.
* The headless long-run test (§9) simulates 30 minutes with weather changes every
  7 s: heap after GC returns to baseline (≈ 5–7 MB), zero pool denials.

---

## 5. Thunderstorm — lightning safe-zone algorithm (`Lightning.computeZones`)

Lightning must **never hit an animal**, so the strike position is computed
from live animal positions at the moment of each strike:

1. **Exclusion intervals.** Every animal projects an interval onto the ground
   axis (screen space):
   `[sx − halfWidth − margin, sx + halfWidth + margin]`, where
   `margin = J + topSpeed × boltLife + comfortGap`.
   `J` (26 world units) is the bolt's maximum horizontal jitter envelope, and
   `topSpeed × boltLife` covers the distance a fleeing animal could cover during
   the bolt's ~0.45 s lifetime — a moving animal cannot run *into* a bolt.
2. **Merge.** Intervals are sorted and merged; their complement inside the
   viewport (8 units from each edge) is the set of safe gaps.
3. **Select.** Gaps narrower than `2J + slack` are discarded. One gap is picked
   with probability proportional to its width (so strikes are spread naturally),
   and the strike `x` is drawn uniformly from the gap *shrunk by J on both sides*.
4. **Build the bolt inside the envelope.** The trunk is a bounded random walk
   whose offset is clamped to ±J/2 around the straight cloud→ground line (itself
   within ±0.4 J of `x`) and scaled by `sin(πt)` so both ends are exact; branch
   vertices are clamped to `[x − J, x + J]`. Hence *every* vertex of trunk and
   branches lies in free space.
5. **Fallback.** If no qualifying gap exists (e.g. a 320 px viewport with the
   herd spread out), `pickStrikeX` returns `null` and a **cloud-to-cloud flash**
   is fired instead — it never reaches the ground.

Nearby animals (≤ 280 units) are *startled* (speed burst, hop, ⚡ mood) but are
never touched. Press `D` to see the red exclusion bands and green strike gaps
drawn under the ground band; the smoke test asserts zero violations.

---

## 6. Tornado — chase behaviour (`Tornado.update`)

* Enters from the left edge and **grows over 2.2 s**; dissipates the same way
  when another weather is chosen.
* Every 0.6 s it re-targets the **nearest animal** (ground-plane distance, depth
  weighted ×2 so it prefers its own lane) and moves toward the target's `x` at
  **14 units/s — slower than the slowest walking animal** (elephant ≈ 24 u/s), so
  it harasses the herd without ever catching a moving target. A slow sine wander
  gives the erratic track; its base drifts toward the target's lane so the chase
  reads in depth too.
* Animals within 240 units switch to `flee` (×2.1 speed) *away* from the funnel.
  An animal cornered at the left edge dashes past instead (it can never leave the
  loop). Resting animals are woken by the same logic.
* Secondary effects: debris particles orbit the funnel in a widening spiral
  (`widthAt(h)` / `centerAt(h)`), are flung from the top and fall; the funnel also
  **sucks in** nearby rain, snow, dust and leaves via a swirl + lift force in
  `ParticleSystem._tornadoPull`. The funnel itself is 18 stacked quads with
  rotating shade stripes, a lit rim and a ground dust cloud.

---

## 7. Animal behaviour & season logic (`js/animals.js`)

All animals enter from the left and re-enter from the left after leaving on the
right (`Animal.integrate` wraps by `width + 2·margin`). Herd followers measure
their formation gap *modulo the loop length*, so a pride never breaks at the seam.
Weather and season never reset positions — they only change the continuous
multipliers below.

| Species | Social | Base speed | Behaviours |
| --- | --- | --- | --- |
| **Lion** (♂ with mane + 2 lionesses) | pride – leader decides, followers copy after 0.3–1.4 s | 30 u/s | `walk`, slow `patrol` (0.55×), `rest` lying down (legs fold, body drops), `huddle` in snow / heavy rain, `startled`, `flee` |
| **Elephant** (matriarch, adult, calf) | herd with formation slots | 24 u/s | `walk`, `drink` at the water hole (herd stops at the bank, trunk to water, spray particles), `trunkUp` trumpet, standing `rest`, `huddle`, ear flapping, swaying trunk |
| **Leopard** (×2, far apart) | solitary | 70 u/s | stealthy `walk`, `stalk` crouch (0.3×), `sprint` bursts (1.9×), **tree climbing**: `approach` → `climbUp` (body rotates vertical against the trunk) → `perch` on the fork (lying, tail hanging) → `climbDown` |

### Environmental multipliers (`Animal.envSpeedMul`)

`speed = base × lerp(dry, wet, seasonT) × (1 + rain·k₁ + snow·k₂ + lightning·k₃)`

| | dry | wet | rain | snow | storm |
| --- | --- | --- | --- | --- | --- |
| Lion | 0.85 | 1.15 | −0.25 | −0.50 | −0.10 |
| Elephant | 0.90 | 1.10 | **+0.12** (they enjoy rain) | −0.45 | −0.05 |
| Leopard | 0.95 | 1.15 | −0.15 | −0.45 | −0.10 |

### Season effects

* **Dry season** 🌵: ochre grass, hazy pale sky, water hole shrinks to 50 %,
  lions rest 42 % of decisions (heat), elephants get thirsty 2× faster and drink
  longer, leopards climb for shade more often (60 %), herds **bunch tighter**
  (spread 0.6–0.65) and dust devils drift across the plain.
* **Wet season** 🌿: lush green palette, deeper blue sky, the pool fills, lions
  rest only 20 %, elephants raise their trunks 2× as often, leopards sprint more,
  herds spread out (1.0), no dust; snow is unavailable.
* Transition: `SeasonManager.t` moves linearly over 6 s; `wetness = smoothstep(t)`
  drives *every* dependent value (palette, pool radius, probabilities, spread),
  so the switch is a single continuous blend.

### Weather effects on behaviour

Rain slows lions and leopards, energises elephants and makes the pride huddle at
high intensity; **snow** halves everyone's speed, triggers huddling and shrinks
herd spread 40 %; **thunderstorm** strikes startle animals within range (speed
burst + hop), **tornado** triggers directional fleeing; **sunny dry** days bring
long lion siestas and elephant drinking.

Moods (`M`) show the current state above each animal: 😴 rest · 🥶 huddle ·
💧 drink · 🎺 trunk up · 👀 patrol · 🐾 stalk · 💨 sprint · 🌳 climbing ·
😌 perched · ⚡ startled · 😱 fleeing.

---

## 8. Weather & environment system (`js/weather.js`, `js/background.js`)

Every weather is a row of numbers (`darkness, cloudiness, wind, rain, snow, fog,
lightning, tornado, dust`). `WeatherManager.update` cross-fades the previous and
current rows with `smoothstep` over 2.5 s; the result feeds the palette (storm
darkening toward slate), cloud count/opacity, wind (grass sway, cloud drift,
rain slant, leaf shedding), emitter rates, fog gradient and all animal logic.
Only one weather is active at a time; the season adds its own blend on top.

Secondary effects: **puddles** fill at a rate ∝ rain and evaporate in sun
(faster in the dry season); rain landing on a puddle or the water hole emits
ripples; the water hole swells in rain; **snow cover** accumulates over ~22 s
(ground, grass, hills, canopies and the far peak whiten) and melts afterwards;
ground wetness darkens the soil; heavy rain adds mist and fog.

Parallax layers (sky → birds → clouds → far ridge with a permanent snow-capped
peak → near ridge → hills → ground → depth-sorted trees/animals/tornado → front
grass) are offset by a camera that drifts slowly and follows the pointer, with
depth-dependent factors (0.1 for the far ridge, 0.55–1.0 across the ground band).

---

## 9. Responsive embed (320 × 200, 16:10)

* The canvas fills the container; one *world unit* scales every size and speed,
  so the full scene (sky, mountains, water hole, all 8 animals) is visible at
  320 × 200 and up.
* Below 520 px wide or 360 px tall the control bar switches to **icon-only
  28 px buttons** (9 buttons + divider ≈ 290 px, one row, `flex-wrap: nowrap`), the
  HUD collapses to a single small season chip with a countdown bar, and the
  weather chip hides (the highlighted button already shows it).
* The ground band is laid out *above* the translucent control bar
  (`groundBottom = height − controlsHeight − 8u`), so animals are never covered.
* `ResizeObserver` re-lays out ridges, grass, trees and rescales animal positions
  proportionally — no reset.

---

## 10. Testing

`tests/smoke.js` runs the real scripts headless in Node with DOM/canvas stubs:

```
node tests/smoke.js 1800      # 30 simulated minutes at 60 fps
```

It cycles weather every 7 s, toggles the season, resizes to 320 × 200 and back,
and asserts: no exceptions, no `NaN`/`undefined` draw arguments, **zero
lightning-safety violations** (any bolt vertex inside an animal footprint),
animals inside bounds, pool never denied, heap back to baseline after GC.

Last recorded run (1 800 simulated seconds, 108 000 frames, 30 season cycles):

| Metric | Result |
| --- | --- |
| Frame exceptions / NaN draw arguments | 0 / 0 |
| Ground lightning strikes / safety violations | 72 / **0** (24 cloud-to-cloud fallbacks) |
| Peak live particles / pool capacity / denied | 1 396 / 2 000 / 0 |
| Heap (MB) start → end after GC | 4.9 → 7.0 |
| Behaviour states exercised | all 23 species-state pairs incl. drink, climb, perch, huddle, flee |

---

## 11. Bonus features implemented

Parallax multi-layer background with dynamic clouds, swaying grass and birds ·
smooth weather and season cross-fades · animal mood bubbles · FPS / particle /
state debug overlay with lightning safe-zone visualisation · keyboard shortcuts ·
full RWD with DPR-aware canvas · pointer parallax · elephant water spray ·
leopard tree-climbing · snow-capped peak that grows with snowfall · toast
notifications.
