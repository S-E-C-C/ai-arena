# African Savannah — Living Ecosystem

A procedural 2D African savannah rendered entirely with the **Canvas 2D API** in
vanilla HTML + CSS + ES6 JavaScript. **No frameworks, no game engines, no
libraries, no image assets, no backend.** Every lion whisker, acacia canopy,
raindrop and tornado band is drawn from code at runtime.

Nine animals (4 lions · 3 elephants · 2 leopards) cross the plain on a seamless
left→right loop, behaving according to real savannah habits that shift with
**6 weather states** and **2 seasons** which rotate every 60 seconds.

---

## 1. How to run (如何啟動)

**Option A — just open the file.**

```
open index.html          # macOS
start index.html         # Windows
xdg-open index.html      # Linux
```

The scripts are loaded as **classic `<script>` tags, not ES modules**,
specifically so that `file://` works with no CORS errors and no build step.

**Option B — any static server** (nice for mobile testing):

```bash
python3 -m http.server 8080      # then visit http://localhost:8080
npx serve .                      # or whatever you have handy
```

Requirements: any modern browser (Chrome / Edge / Firefox / Safari, desktop or
mobile). No installation, no network access, no backend.

---

## 2. Controls

| Input | Action |
|---|---|
| Bottom dock, 6 icon buttons | Select weather (single-choice radio group) |
| Bottom dock, `DRY` / `WET` pill | Toggle season manually; the ring shows the 60 s countdown |
| `1` … `6` | Sunny · Rain · Heavy Rain · Snow · Thunderstorm · Tornado |
| `←` `→` | Cycle weather |
| `S` | Toggle season · `A` toggle 60 s auto-rotation |
| `D` | Debug overlay (fps graph, depth lanes, **live lightning safe zones**, tornado target line) |
| `P` / `Space` | Pause · `H` hide all UI · `I` telemetry panel |
| fps chip (top-left) | Opens the telemetry panel (pool stats, strike counters, behaviour ticker) |
| ⤢ (top-right) | Opens the full-size view in a new tab (for use inside a small embed) |

A snowflake button marked with a blue dot means **"rare this season"** — snow in
the dry season is damped to 55 % intensity rather than being forbidden, so it
stays switchable while still reading as unusual.

---

## 3. File map

| File | Responsibility |
|---|---|
| `index.html` | Entry point. Canvas + HUD markup; loads the 5 scripts in order. |
| `style.css` | HUD chrome and the progressive-disclosure responsive rules. |
| `core.js` | Foundations: math/easing, deterministic value noise, colour grading cache, **`ObjectPool`**, **`ParticleSystem`**, `LayerCache`, `PerfMonitor`. |
| `environment.js` | `SeasonManager`, `Environment` (geometry, palette, wind), parallax layers: sky, sun + god rays, clouds, Kilimanjaro + fbm ridges, plain, scatter props, waterhole, puddles, snow, 3 grass bands, `Acacia`, birds. |
| `weather.js` | `WeatherManager` (6 states, cross-fade), particle spawning/integration/rendering, `LightningSystem` (safe-zone solver), `Tornado` (chase + suction), storm deck, overlays. |
| `animals.js` | `Animal` base + `Lion`, `Elephant`, `Leopard`, `AnimalManager` (prides/herds, depth-sorted painting, 2-bone IK gait, mood badges). |
| `main.js` | `Simulation`: rAF loop with `deltaTime`, resize/DPR handling, render pipeline, HUD, keyboard/pointer input, debug overlay. |
| `_smoketest.js` | **Dev-only** headless harness (not loaded by `index.html`). See §11. |

All files attach to one `window.SAV` namespace; load order is
`core → environment → weather → animals → main`.

---

## 4. Why Canvas 2D (為何選擇 Canvas)

The scene is a *single composited image* that changes completely every frame:
~1,800 particles, 9 skeletally animated animals, swaying grass, a procedural
funnel and a full-screen colour grade.

- **DOM/CSS would collapse here.** One node per particle means thousands of
  layout/style recalcs and composited layers per frame; there is also no cheap
  way to do per-frame procedural path work (lightning polylines, fbm ridges) or
  the painter's-algorithm depth sorting that interleaves trees with animals.
- **SVG** has the same per-node cost plus DOM diffing, and retained-mode
  rendering is the wrong model for content that is 100 % different next frame.
- **WebGL** would be faster at raw particle throughput, but this scene is
  dominated by *filled vector paths with gradients* (animal bodies, canopies,
  swirl bands). In WebGL each of those would need tessellation or a shader
  rewrite, plus context-loss handling — a large complexity cost for a workload
  that comfortably holds 60 fps on the CPU. Canvas 2D is also hardware-accelerated
  for the operations used here.
- Canvas 2D gives exactly the right primitives: immediate-mode paths, bezier
  curves, `createLinearGradient`/`createRadialGradient`, transform stack for
  depth scaling, `globalCompositeOperation = 'lighter'` for the additive
  lightning glow, and `drawImage` for the baked static layers.

Everything stays in **one** canvas context — no stacked canvases — so z-order is
simply draw order, which keeps the depth model honest.

---

## 5. Particle management & performance strategy (粒子管理與效能策略)

**Two pooled systems** — `precip` (high churn: rain, snow, splashes) and
`ambient` (debris, dust, mist, pollen, sparks, water droplets). Both are
`ParticleSystem` instances wrapping an `ObjectPool`.

**One flat particle record.** `Particle` is a single monomorphic class with a
`kind` int (`PK.RAIN`, `PK.SNOW`, …) instead of a subclass per effect. That
keeps the hot loop's hidden class stable and lets every effect share one pool.

**O(1) removal.** The active list is dense; killing a particle swaps in the last
element and pops (`killAt`). The update loop walks **backwards**, so a
swapped-in element is never visited twice and never skipped. No array shifting,
no per-frame filtering, no garbage.

**Draw-call batching.** Rain and snow — the only high-count kinds — are drawn in
**two batched passes each** (far/near depth slice): one `beginPath()`,
thousands of `moveTo/lineTo` or `arc` calls, one `stroke()`/`fill()`. A thousand
raindrops cost 4 draw calls, not 1,000. Grass is bucketed into 5 colour groups
and filled with 5 paths. Low-count kinds are drawn individually.

**Baked static layers.** `LayerCache` renders the mountain ridges and the ground
texture into offscreen canvases and blits them. They are only re-baked when the
palette actually moves (season or weather transition) and then at **most every
130 ms**, so a 7-second season cross-fade costs ~54 bakes instead of 420.

**Colour-grading cache.** Every sprite colour passes through `Grade`
(tint + exposure + desaturation). Results are memoised per source colour and the
cache is only flushed when the *quantised* grade parameters change, so a smooth
transition does not thrash it. Per-particle colour strings are hoisted out of
the draw loop.

**Adaptive quality.** `PerfMonitor` keeps a 90-frame window; if the average
frame exceeds 21.5 ms it drops `quality` by 0.09, below 14.5 ms it recovers by
0.05 (clamped 0.4–1.0, re-evaluated at 2 Hz). `quality` scales particle
budgets, emission rates and detail counts, so a weak device degrades gracefully
instead of stuttering.

**Resolution guards.** Device pixel ratio is capped at 2 *and* total backing
pixels at 3.3 M (`dpr` is reduced further on huge displays), which keeps fill
cost bounded on 4K/5K screens.

**Budgets** scale with viewport area × quality:
`precip.softMax = clamp(1500 · area · quality, 90, 2600)`,
`ambient.softMax = clamp(420 · area · quality, 50, 900)`.
The pools additionally enforce **hard allocation ceilings** (3,200 / 1,400).

**Frame-time hygiene.** `requestAnimationFrame` + `deltaTime` everywhere; `dt`
is clamped to 66 ms so returning from a background tab can never produce a
physics explosion; `visibilitychange` resets the timestamp. All motion is
`dt`-scaled, and smoothing uses the frame-rate independent
`approach(cur, target, rate, dt) = cur + (target-cur)(1-e^{-rate·dt})`.

**Long-run stability.** Nothing in the hot path allocates: scratch vectors,
interval lists and bolt point arrays are pre-allocated and reused; the scorch
decal list is a capped ring buffer; `pool.trim(400)` hands excess free objects
back to the GC during calm weather. A 9,000-frame soak with a weather switch
every 2 s shows pool allocation plateauing (see §12).

---

## 6. Object Pooling implementation details (Object Pooling 實作細節)

```js
class ObjectPool {
  constructor(factory, reset, { initial, max, name }) …
  obtain()        // free-list pop → else allocate (if under `max`) → else null
  release(obj)    // reset() then push back onto the free list
  trim(keep)      // return surplus free objects to the GC
}
```

Design points:

1. **Pre-warm.** `initial` objects are allocated at construction (300 precip /
   120 ambient) so the first storm does not allocate mid-frame.
2. **Hard ceiling, not a soft hint.** Once `created` reaches `max`, `obtain()`
   returns `null` and increments a `denied` counter. Callers treat `null` as
   "budget reached" and stop emitting for this frame. This is what makes memory
   *provably* bounded — there is no code path that can grow the pool without
   limit, however long the page runs.
3. **Two-tier limits.** `softMax` (dynamic, quality-scaled) controls how many
   particles are *alive*; `max` (static) controls how many are ever *allocated*.
   Lowering quality therefore reduces work immediately without freeing/
   reallocating objects.
4. **Reset on release, not on obtain.** `Particle.reset` is a static method
   writing every field, which guarantees no state leaks between a particle's
   lives and keeps the object's shape stable for the JIT.
5. **Observable.** Each pool tracks `created / inUse / freeCount / reused /
   denied`. The telemetry panel and the `D` overlay show these live, and the
   smoke test asserts the invariant `inUse + freeCount === created` on **every
   frame** of every run.
6. **Weather switching recycles rather than leaks.** `retireAll(seconds)` marks
   live particles with a fade deadline; they finish their arc, fade out, and are
   returned to the free list by the normal update path. Nothing is orphaned, and
   nothing pops out of existence. `clear()` exists for a hard flush.
7. `ParticleSystem` also owns the pool's lifetime, so a system can be cleared
   and re-filled (e.g. on resize) with zero allocation.

Pooling is used for all particles, and the same reuse discipline (pre-allocated,
index-reused arrays) is applied to the lightning interval/gap/branch buffers and
the per-frame draw list.

---

## 7. Thunderstorm safe-zone algorithm (雷暴安全區演算法說明)

**Requirement: a bolt must never touch an animal.** This is enforced by
construction *and* by verification, every frame.

`LightningSystem` — constants scale with `sceneScale`:
`MARGIN 54`, `CLEARANCE 34`, `LOOKAHEAD 0.5 s`, `EDGE_PAD 26`.

1. **Project forbidden intervals.** Each animal claims
   `[x − m, x + m]` on the x axis where

   ```
   m = hitRadius + MARGIN·sceneScale + |vx| · LOOKAHEAD
   ```

   The velocity term is a **predictive pad**: a bolt lives ~0.42 s, during which
   a sprinting leopard covers real ground, so the strip it is *about to* occupy
   is reserved too. An animal straddling the wrap seam also projects a **ghost
   interval** on the opposite edge, so re-entering the frame is safe.
2. **Sort + merge.** Intervals are insertion-sorted by start (the array is tiny
   and the sort is allocation-free) and merged with a single sweep.
3. **Complement → candidate gaps.** The complement of the merged set inside
   `[EDGE_PAD, W − EDGE_PAD]` is the set of safe gaps. Gaps narrower than
   `2 · CLEARANCE · sceneScale` are discarded as too tight to aim into.
4. **Choose a gap and an x.** A gap is picked with **width-weighted
   probability** (wide clearings get struck more often — physically sensible and
   visually balanced), then
   `x = centre ± rand(0, halfWidth − CLEARANCE)` so the channel can never sit
   closer than `CLEARANCE` to a gap edge.
5. **Build and verify.** The bolt is a midpoint-displacement polyline
   (5 subdivision levels, 2–4 branches) with **every vertex clamped into the
   chosen gap**. It is then tested geometrically: each main and branch vertex
   must lie outside `hitRadius + CLEARANCE` of every animal's body circle
   (`cx = x`, `cy = y − bodyH·0.45`). On failure the bolt is regenerated — up to
   3 attempts.
6. **Fallbacks.** If no gap qualifies, or all 3 attempts fail, the ground strike
   is **cancelled** and only a sky flash is played (`blocked` / `vetoed`
   counters increment). The storm still looks alive; nothing gets hit.
7. **Continuous re-verification.** While the bolt is on screen it is re-tested
   **every frame**. If the scene shifts under it, it is cut immediately rather
   than overlapping an animal for even one frame.
8. **Reaction, not contact.** On impact, `startleAll` scares animals within
   `340·sceneScale` px — they startle, veer to another depth lane and run — plus
   a scorch decal, sparks and a screen shake.

Press `D` during a thunderstorm to see the solver live: **red bands** are the
merged forbidden intervals, **green bands** the chosen safe gaps, **yellow
circles** the per-animal exclusion radii.

---

## 8. Tornado chase algorithm

```
target  = argmin over animals of |wrapDelta(x, a.x)| + 90·|a.depth − depth|
ramp    = clamp(|dx| / 110·sceneScale, 0.22, 1)          // ease in near target
desired = sign(dx) · maxSpeed · ramp + wander
vx      = approach(vx, desired · strength, 1.3, dt)
depth   = approach(depth, target.depth, 0.45, dt)        // moves "into" the scene
maxSpeed = 0.62 · (slowest animal's flee speed) · sceneScale
```

The speed budget is derived from the herd itself, so the funnel **gains on a
strolling animal** — which is what makes the pursuit readable — but is
mathematically incapable of catching one that has started to flee
(≈22 px/s versus an elephant's ≈33 px/s escape). It wraps on the same torus as
the animals, ignores treed leopards as targets, and wanders with a sine term so
the path is not a straight line.

**Suction** (`applySuction`) runs over *both* particle systems: particles within
`3.4 × radius` receive an inward + tangential + lift impulse proportional to
`(1 − d/R) · strength`, so the funnel visibly tears rain, dust and leaves out of
the air and spins them up the vortex. It continuously emits dust and leaf debris
at its base, and is drawn as 3 ragged shells + 7 rotating spiral bands + a dust
skirt, sorted into the scene by its own depth so it can pass in front of or
behind animals.

Animals do not reverse direction (that would break the left→right loop); they
**dodge in depth** away from the funnel's lane while accelerating forward, which
is both realistic and loop-safe.

---

## 9. Animal behaviour & season logic (動物習性實作與季節變化邏輯)

### Locomotion & rendering
Every animal is a state machine on a shared core: depth lane → render scale,
`approach`-smoothed velocity, seamless wrap at `x > W + pad → x = −pad`, and a
**2-bone IK gait** (`ik2`) driven by a foot-cycle path — the foot plants flat
during stance and arcs up during swing, which is what actually sells the walk.
Bodies are bezier paths with vertical gradients; tails are angle chains; manes,
rosettes and wrinkles are generated once per individual from a seeded RNG so
each animal looks distinct but stable. A small vector **mood badge** (zZ, droplet,
`!`, chevrons, sound arcs, grass tuft, snowflake, heart…) fades in above an
animal when its state changes.

Trees and animals are painted from one depth-sorted list, so a leopard genuinely
disappears behind an acacia, and a climbing one paints over its own trunk.

### Lions (*Panthera leo*) — 1 male + 2 lionesses + 1 cub
- **Social**: the pride holds a formation behind the male via cohesion steering
  with wrap-aware offsets; followers mirror the leader's decision to bed down.
- **Slow and lazy**: cruise 22 u/s — the slowest cats here — and `rest` is the
  highest-weighted activity (real lions rest ~20 h/day). Resting interpolates
  into a full lying-down pose: body drops, legs tuck, eyes close, tail flicks.
- **Roar**: periodic contact call — mouth opens, concentric sound rings expand,
  and every other lion in the pride is put on alert.
- The cub is scaled 0.46 with spotted baby fur and a playful bounding gait.

### Elephants (*Loxodonta africana*) — matriarch + adult + calf
- **Single-file matriarchal herd** at a 16 u/s amble, the calf keeping station
  beside its mother. Largest bodies, thick columnar legs, flapping ears
  (thermoregulation), tusks, wrinkles.
- **Trunk physics**: an 8-segment chain with a per-segment spring-damper
  (`k = 26`, `damp = 7.5`) whose target curvature is set by the current state —
  relaxed sway while walking, straight down to drink, S-curve raised to trumpet,
  sweeping low to feed or dust-bathe.
- **Water drives their day**: thirst accumulates (≈3× faster in the dry season),
  then `approachWater → drink → spray`. Drinking makes ripples; spraying emits
  pooled water droplets from the live trunk tip; dust bathing emits dust.
- **Trumpet** draws expanding sound arcs and is also their storm reaction.

### Leopards (*Panthera pardus*) — 2, solitary
- **Separation steering** pushes them away from each other (190 px) and from
  other species (110 px), so they never herd up.
- **Stealth + burst**: `stalk` drops the shoulder, crouches the legs and lowers
  the head while the body becomes partly transparent in the tall grass;
  `sprint` is a 1.9× bounding gait with a flexing spine. Cruise 46 u/s — by far
  the fastest animal.
- **Tree climbing**: `climb → perch → descend`. It walks to the trunk of an
  acacia in its own depth band, rotates vertical with gripping limbs and a
  hanging tail, rides up the trunk, drapes over the branch scanning the plain
  (head yaw, paws dangling), then comes back down. Climb probability is
  **0.42 in the dry season vs 0.14 in the wet**, and is suppressed by storms; a
  perched leopard will bail out if a tornado gets close.

### Seasons (季節變化邏輯)
`SeasonManager` holds one authoritative scalar `t` (0 = dry, 1 = wet).
Auto-rotation fires every **60 s**; the change is then eased over **7 s** with a
smootherstep blend so that *everything* drifts together — there is no pop:

- **Palette**: 30 keyed scenery colours are cross-faded (dry straw-gold ochre
  ⇄ wet lush green), including sky, haze, ridges, ground, grass, canopies,
  water and mud.
- **Terrain**: grass height ×0.74 → ×1.12, blooms fade in, canopies fill out,
  dry-season cracks fade out of the baked ground texture, the waterhole's
  baseline level goes 0.3 → 0.95, elephants lose their dusty back coating.
- **Ambience**: dry = heat shimmer, dust devils and circling vultures;
  wet = drifting pollen / fireflies.
- **Weather availability**: snow is flagged *rare* in the dry season — damped to
  55 % intensity and marked in the UI, but never blocked.
- **Behaviour**: see the matrix below.

Switching weather or season **never** touches animal positions, velocities or
states — the loop continues seamlessly; only the behaviour *weights* change.

### Weather × season behaviour matrix

Shared modifiers (`Animal.envMods`), where `t` = season scalar and
`sev` = weather severity:

```
speed  = 1 + 0.20·t + 0.40·sev − 0.42·snow
rest   = lerp(1.75, 0.65, t) · (1 − 0.75·sev) + 0.50·snow
group  = lerp(1.60, 0.75, t) + 0.70·sev
action = lerp(0.80, 1.35, t) · (1 − 0.30·sev)
```

| Condition | What you see |
|---|---|
| **Dry + Sunny** | Longest siestas, tightest pride grouping, elephants queue at the shrunken waterhole and dust-bathe, leopards head for tree shade, heat shimmer + vultures |
| **Wet + Sunny** | Everyone roams: +20 % speed, rest weight more than halved, herds spread across lanes, fireflies and blooms |
| **Rain** | Herds stir, puddles fill, leopards prowl faster, elephants spray and splash |
| **Heavy Rain** | +40 % urgency, almost no resting ("no lying down in the mud"), wind-slanted rain, low mist |
| **Snow** | Everything slows ~40 %, groups huddle tightest, snow blankets the ground and caps the grass tips |
| **Thunderstorm** | Maximum grouping, no resting, elephants trumpet and bunch, strikes startle animals into lane-changing sprints |
| **Tornado** | Flee behaviour dominates: animals accelerate and veer out of the funnel's lane; perched leopards descend |

---

## 10. Responsive embed (320 × 200, 16:10)

The layout is built for the gallery card first:

- The canvas always fills the stage; **nothing is cropped**. Backing-store size
  follows DPR (capped) and a `ResizeObserver` + `resize`/`orientationchange`
  handler re-lays out the world on any size change — mid-flight animals are
  clamped into the new depth band, never reset.
- **Scene geometry adapts**: the horizon rises to 35.5 % of height on short
  viewports so the depth band stays usable, and art scales by
  `sceneScale = clamp((H/560)^0.6, 0.62, 1.2)`. Measured sprite heights at
  320 × 200: elephant 43–44 px, lion 24 px, leopard 18 px, cub 11 px — all
  clearly legible, none overpowering.
- **HUD lives in the corners only**: a 19 px fps chip top-left, the ⤢ pop-out
  top-right, and one bottom dock. The centre of the frame is always scene.
- **Controls stay usable**: at 320 px the dock holds all 6 weather buttons
  (28 × 27 px) plus the season pill in ~240 px of a 306 px budget, and both
  groups `flex-wrap` rather than overflow if the viewport is narrower still.
- **Progressive disclosure**: labels appear ≥ 560 px, keycap hints ≥ 760 px; the
  telemetry panel is collapsed by default on small screens (and auto-opened at
  ≥ 900 × 600), capped to `calc(100% − 74px)` with its own scroll so it can
  never overflow or cover the dock.
- The world's lane band is inset by the measured dock height, so animals never
  walk underneath the controls.
- Touch targets use `touch-action: manipulation`, `:focus-visible` rings are
  preserved, and the whole UI honours `prefers-reduced-motion`.

---

## 11. Verification

`_smoketest.js` is a dev-only harness (not referenced by `index.html`). It stubs
just enough DOM/Canvas to run the **real** modules, including a canvas recorder
that tracks the transform matrix, so it can measure true screen-space bounding
boxes and reject non-finite coordinates.

```bash
node _smoketest.js .
```

It drives **~74,000 frames** across every weather × season × 5 viewport sizes
(320 × 200 → 1920 × 1080), a 9,000-frame rapid-switching soak, a resize storm,
a 24,000-frame sustained thunderstorm, a behaviour-coverage run and a per-state
art audit. Latest results:

| Check | Result |
|---|---|
| Exceptions in update/render | none |
| Non-finite coordinates / malformed colours reaching the canvas | none |
| Pool invariant `inUse + free === created` (asserted every frame) | holds |
| Pool allocation over the soak | **plateaus** (420 → 1021 → 653 → 667 → 667, `trim` reclaiming during calm) |
| Lightning bolts geometrically verified | **3,692 bolt-frames, 0 violations** |
| Herd spread across the whole width (no safe gap) | **0 ground strikes, 18–21 refusals** — the solver correctly declines |
| Tornado vs animals | 22.1 px/s funnel vs 32.9 px/s elephant escape speed |
| Behaviour states reached | all 23 (incl. `drink`, `spray`, `dust`, `trumpet`, `roar`, `play`, `stalk`, `climb`, `perch`, `descend`) |
| Seamless wrap | every animal completed multiple laps |
| Sprites inside viewport, feet on the ground line | pass at all sizes |

**Not verified in-browser:** the sandbox used to build this blocked both
headless Chromium (Mach port permission denied) and headless Firefox, so no
screenshot or real-GPU frame-time measurement was possible. The checks above are
logic- and geometry-level; please eyeball the visuals on first open.

---

## 12. Assets & credits

**No external assets, sprites, fonts or libraries are used.** Every visual is
generated at runtime from Canvas 2D paths, gradients and a deterministic
value-noise function, so there is nothing to attribute. Typography uses the
system UI font stack. Weather button icons are hand-written inline SVG paths.

---

## 13. Known limitations

- The funnel can overtake an animal that has *not yet noticed it* (inside the
  260 px awareness radius it always reacts first); this is intentional — the
  guarantee is that it can never catch a *fleeing* animal.
- Snow on an African savannah is meteorologically absurd; it is required by the
  brief, so it is presented as a flagged "rare" freak event.
- Background parallax scrolls leftward slightly slower than the animals walk
  rightward, a deliberate stylisation rather than a physically consistent camera.
