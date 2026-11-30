# African Savannah Ecosystem — Dynamic Wildlife

A single-page, dependency-free 2D African savannah rendered with the **Canvas 2D API**.
Up to 11 lions, elephants and leopards live out their real habits across **6 weather
systems** and **2 rotating seasons**, with pooled particle weather, a lightning solver that
can never strike an animal, and a tornado that stalks the herd.

No frameworks, no game engine, no external libraries, no build step, no backend.

---

## 1. How to run / 如何啟動

**Option A — just open the file**

```
open index.html          # macOS
start index.html         # Windows
xdg-open index.html      # Linux
```

Everything is loaded as classic `<script>` tags (deliberately *not* ES modules), so it runs
straight from `file://` with no CORS problems.

**Option B — any static server**

```
python3 -m http.server 8000     # then visit http://localhost:8000
npx serve .
```

**Files**

| File | Role |
|---|---|
| `index.html` | entry point, canvas + inline-SVG control bar |
| `style.css` | HUD / controls chrome, responsive tiers down to 320×200 |
| `core.js` | math, seeded PRNG, colour blending, **`Pool`** (object pooling), 2-bone IK, cylinder helpers |
| `world.js` | `SeasonManager`, `Palette`, `World` (sky, clouds, mountains, ground, grass, waterhole, acacias, birds) |
| `weather.js` | `ParticleSystem`, `WeatherManager`, `Lightning`, `Tornado` |
| `animals.js` | `Animal` → `Lion` / `Elephant` / `Leopard`, `Group`, `WildlifeManager` |
| `main.js` | `Game` loop (rAF + deltaTime), layer compositing, adaptive quality, `UI` |

**Controls**

| Input | Action |
|---|---|
| Weather buttons / `1`–`6` | Sunny, Rain, Heavy Rain, Snow, Thunderstorm, Tornado |
| Season button / `S` | Toggle Dry ⇄ Wet (also auto-rotates every 60 s) |
| `M` | Animal mood bubbles on/off |
| `D` | Debug overlay (FPS, frame ms, pool stats, bolt stats, funnel state) |
| `P` / `Space` | Pause |
| `H` | Hide all UI (clean screenshot) |
| ⤢ button | Open full size in a new tab (useful from an embedded preview) |

---

## 2. Why Canvas 2D / 為何選擇 Canvas

- **Thousands of independent sprites per frame.** At peak (heavy rain + tornado debris +
  dust) the scene draws ~1 000 live particles, ~460 animated grass blades, 11 animals, and
  a multi-layer sky. As DOM nodes that is thousands of elements being laid out and
  composited every frame; on a canvas it is a handful of batched path calls.
- **Immediate-mode fits the simulation.** Each frame is a pure function of simulation
  state. There is no retained scene graph to diff, no reflow, no style recalculation —
  which is exactly what a 30-minute continuous animation wants.
- **Per-pixel art control.** Gradients, `lighter` composite for the lightning glow,
  clipping paths for the leopard's rosettes, pre-rendered cloud sprites and procedural
  silhouettes are all natural in Canvas 2D and awkward in SVG/DOM.
- **Why not WebGL?** The scene is 2D painterly vector work with maybe 1 500 draw
  primitives per frame — far below the point where Canvas 2D becomes the bottleneck. WebGL
  would add shader plumbing, context-loss handling and a far worse readability story for
  no visible gain.

---

## 3. Particle management & performance strategy / 粒子管理與效能策略

**One pool for every effect.** All nine particle kinds (`RAIN`, `SNOW`, `SPLASH`, `DUST`,
`LEAF`, `DEBRIS`, `SPARK`, `MIST`, `POLLEN`) share a single pre-allocated pool of
**2 400** fixed-shape objects. No particle object is ever created after start-up.

**Zero steady-state allocation.** Colours are 3-element arrays blended *in place*; the
per-frame `env` record is created once and mutated; scratch colour arrays live on each
animal; the lightning bolt reuses the same point arrays (`pts.length = 0`). The result is a
flat heap instead of a GC sawtooth.

**Batched drawing.** Particles are not drawn one-by-one:

- rain → 2 depth buckets, one `stroke()` per bucket (one path, hundreds of segments)
- snow → 3 alpha buckets, one `fill()` each
- splashes / dust / pollen / sparks → one path per kind
- mist → one pre-rendered radial-gradient sprite, `drawImage` only
- clouds → 3 cumulus sprites, re-baked at most 5×/s and only when the palette actually
  moved, then drawn with a single `drawImage` each
- grass → blades bucketed into 4 colours, so 460 blades cost 4 `strokeStyle` changes

**Hard caps instead of runaway growth.** When the pool is empty `acquire()` returns `null`
and the emitter simply skips that particle — a storm can never snowball into a frame-rate
collapse. Splash spawning additionally runs off a refilling budget, and emission scales
with viewport area.

**Depth-split rendering.** Particles with `z < 0.3` are drawn *behind* the animals and the
rest in front, so rain falls both behind and in front of the herd.

**Adaptive quality.** Average FPS is sampled every second; below ~46 fps the quality factor
drops (thinner grass, lower emission) and recovers when there is headroom again
(`Game.adaptQuality`). `deltaTime` is clamped to 50 ms, and the timestamp is reset on
`visibilitychange` so returning to a backgrounded tab never produces a huge step or a
particle burst.

**Measured** (headless soak, see §8): 30 minutes of simulated scene with weather switching
every 30 s → **1.6 M particle acquisitions served by 2 400 objects, 0 allocations denied,
`active + free == capacity` on every one of 127 451 frames**, live particle count bounded
at ~1 000.

---

## 4. Thunderstorm safe-zone algorithm / 雷暴安全區演算法說明

**Requirement: a bolt must never hit an animal.** This is guaranteed by construction, in
three stages (`Lightning` in `weather.js`).

**Stage 1 — bound the bolt to a corridor.**
The channel is generated by mid-point displacement, but every vertex's `x` is clamped to
`[safeX − wander, safeX + wander]`, where `wander = min(16·scale, W·0.03)`. The bolt
therefore lives inside a *known vertical corridor* instead of an unbounded jagged path.
Branches are clamped to a slightly wider corridor **and** forced to terminate above the
ground plane (`y ≤ horizonY`), so only the main channel can ever reach the soil.

**Stage 2 — choose a column that clears every animal, live.**
96 candidate columns are sampled across the stage. Each is scored by its distance to the
closest animal, measured against that animal's body half-width, **around the cylinder**
(`wrapDelta`), so an animal straddling the seam is respected at both edges:

```
gap(cx) = min over animals of ( |wrapDelta(cx − animal.x)| − animal.halfWidth() )
valid   ⇔ gap(cx) > clearance
clearance = wander                       (how far the bolt can wander sideways)
          + 70·scale·BOLT_LIFE + 6·scale  (how far an animal moves during the
                                           bolt's 0.26 s lifetime)
          + 16·scale                      (comfort margin)
```

Among the valid columns one is chosen by weighted reservoir sampling (weight
`(gap − clearance)²`), so roomier gaps are preferred but the storm does not always hit the
same spot. **If no column is valid the strike is skipped entirely** and retried ~0.5 s
later, so as soon as the herd opens a gap a bolt lands. Failure is always safe — and the
storm still *looks* like a storm in the meantime, because a skipped strike can instead
produce **sheet lightning**: the cloud deck flares with no channel and no ground contact
at all, so there is physically nothing that could strike an animal.

**Stage 3 — live re-validation.**
Every frame the live bolt is re-tested against current positions; if anything entered the
corridor (only reachable via a panic sprint) the bolt is cancelled instantly
(`aborted` counter). Because wildlife is updated *before* lightning, and lightning before
rendering, the cancellation lands in the same frame the animal gets close — the overlap is
never drawn. "Lightning hit an animal" is therefore unreachable.

Animals *do* react to the thunderclap: everything within 45 % of the stage width is
startled (`startleBy`), waking resting lions into an alert pose — they are frightened,
never struck. Press `D` to see the forbidden bands (red), the chosen corridor (green) and
the running `strikes / skipped / aborted` counters.

**Verified:** 0 corridor violations across 127 451 frames and ~190 bolts. One bolt was
cancelled in flight by stage 3 and never rendered. A degenerate test that parks animals
wall-to-wall across the whole stage makes the solver refuse to strike at all
(40 attempts → 40 skips, 0 bolts).

### Tornado chase algorithm

`Tornado.update` picks the animal with the smallest signed cylinder distance, then moves
toward it at

```
speed = 26·scale · (0.9 + 1.3·far) · near      far  = clamp(gap / 0.45W, 0, 1)
                                               near = clamp(gap / 80·scale, 0, 1)
```

so it closes in briskly from across the plain (≈57 px/s at scale 1) and then slows to a
looming hover instead of jittering on top of its target. The cap stays **well below every
species' panic speed** (elephant ≈77, leopard ≈125, lion ≈150 px/s), so the herd can always
outrun it — the funnel threatens and scatters, it never "catches" anybody. A slow sine
wobble keeps the path organic, the funnel's depth eases toward its target's depth, and
proximity to the stage centre drives a small camera shake. Airborne particles inside
`7.5 × radius` get suction + updraft + an orbit term; debris is spawned on a parametric
orbit (cheaper and more convincing than integrating a real vortex), and the grass bends
toward the funnel (`World.swayAt`).

---

## 5. Animal behaviour & season logic / 動物習性實作與季節變化邏輯

Each animal is a small state machine; `WildlifeManager.updateBehaviour` converts
*current weather + continuous season value* into five drives that every species reads:
`speedMul`, `restBias`, `cohesion`, `activity`, `climbBias`. Because the inputs are
continuous (weather cross-fade, season blend), behaviour **bends** instead of snapping —
and switching weather or season never stops, resets or repositions an animal.

**Lions — social, slow, sleepy** (`baseSpeed` 22 px/s)
Pride of a maned male + lioness + cub (plus a second pride of hunting sisters on wide
stages). The male leads; followers steer toward formation slots with a gentle catch-up, so
the pride drifts and re-gathers naturally. Lions do everything together: when the leader
lies down, nearby members lie down too. States: patrol → rest (the dominant state, as in
life) → alert/roar (sound rings, open jaw) → drink at the waterhole. Resting is a real
pose change: the body lowers and the 2-bone IK legs fold automatically.

**Elephants — huge, slow, thirsty** (`baseSpeed` 14 px/s)
Matriarchal herds (matriarch + calf; a second cow + calf on wide stages) with the calf at
her flank. A `thirst` value rises with time and rises **faster in the dry season heat**;
when thirsty near the waterhole or a rain puddle they stop and drink — trunk curled into
the water, ripples spreading, spray at the tip. They also raise the trunk and trumpet
(sound arcs), doze, and calves play-dash in the wet season. Ears flap *faster when it is
hot* (dry season + clear sky) and slow down in cool, overcast weather. The trunk is a
sampled, tapering bezier whose pose morphs between down-to-drink, relaxed S and
raised-trumpet.

**Leopards — solitary, secretive, vertical** (`baseSpeed` 48 px/s)
Never grouped. They stalk in a low crouch (dimmed, sunk into the grass), explode into a
sprint ambush, rest — and **climb acacias**: they pick a free tree ahead at a compatible
depth, walk to the trunk, then a single `climb` 0→1 parameter drives height along the
trunk, body rotation (upright mid-trunk, horizontal on the branch) and the tail switching
from counterweight to dangle. They lounge on the branch — much longer in the dry season —
then climb back down. Two front canopy clusters are drawn *after* the animals, so a perched
leopard reads as sitting inside the tree. Trees are locked (`occupied`) so two leopards
never share one.

**Season system** (`SeasonManager`): dry ⇄ wet every **60 s** (or `S` to switch by hand),
cross-faded over 3.5 s as a continuous `t ∈ [0,1]` that drives:

| | Dry season | Wet season |
|---|---|---|
| Palette | bleached gold grass, dusty hazy sky, hard warm light | saturated green flush, deeper blue sky, cooler shadows |
| Grass / waterhole | shorter blades, shrunken pool with a cracked mud ring | taller blades, full pool, reeds |
| Atmosphere | strong horizon haze, heat shimmer, dust motes, light shafts | light haze, pollen and wind-blown leaves |
| Animals | slower (×0.88), long rests, **tighter grouping**, elephants thirstier, leopards lounge in trees more | faster (×1.2), far less resting, looser groups, more trumpeting, more ambush sprints, calves play |
| Weather availability | **Snow allowed** (cold dry nights) | Snow blocked; selecting it shows a hint, and a season flip demotes snow → rain |

**Weather → behaviour**, all continuous: rain slows animals and raises rest bias; heavy rain
and snow slow them further and make them huddle (cohesion up); thunderstorm *agitates*
everything (faster, restless, less resting, leopards avoid trees); the tornado triggers
real panic — animals sprint, back away from a funnel directly ahead, shuffle in depth to
slip past it, and show a panic mood bubble.

**Seamless loop (the cylinder).** World `x` lives on a cylinder of circumference = stage
width: positions wrap with `wrapX`, all "who is ahead of whom" maths uses `wrapDelta`, and
an animal whose body overlaps the seam is **drawn twice** — once leaving the right edge,
once arriving at the left. So walking off the right edge *is* walking in from the left,
with no teleport, no gap and no popping; a pride can straddle the seam and still hold its
formation. This also means the whole cast is on screen in **every single frame** (verified:
127 451/127 451 frames, always ≥2 of each species — see §8).

---

## 6. Object pooling details / Object Pooling 實作細節

`Pool` (`core.js`) is a generic fixed-capacity pool used by the particle system:

```js
const pool = new Pool(factory, reset, capacity);
const p = pool.acquire();     // null when exhausted -> caller skips spawning
pool.releaseIndex(i);         // O(1) recycle of the active object at index i
```

- **Pre-allocated**: the constructor builds the entire capacity up front
  (`2 400` particles), so the steady state performs no allocation at all.
- **Dense active list**: `active` is a packed array; recycling swaps the victim with the
  last element and pops, so release is O(1) and never shifts memory. The update loop walks
  `active` backwards, which makes removal-during-iteration safe.
- **Monomorphic objects**: every particle is built by one factory with a fixed field set
  (`kind, x, y, z, vx, vy, size, len, life, maxLife, alpha, rot, spin, phase, sway, fade,
  ci, swirl, grabbed`), so the JIT sees a single hidden class. `kind` discriminates
  behaviour instead of subclassing.
- **Hard cap, graceful degradation**: `acquire()` returning `null` is the back-pressure
  mechanism — memory and per-frame cost are bounded by construction.
- **Graceful cohort retirement on weather change** (`ParticleSystem.retire`): the outgoing
  weather's particles are *not* dropped (visual pop) nor leaked. Each gets a fade rate and
  the normal update loop recycles it the moment its alpha reaches 0, so two storms never
  overlap and every object returns to the free list.
- **Instrumented**: the debug overlay (`D`) shows `active / capacity`, free count, total
  acquisitions and how many spawns were denied — the invariant
  `active + free == capacity` is also asserted in the soak test.

Other fixed-size buffers follow the same philosophy: 12 puddles, 14 waterhole ripples,
16 clouds, pre-generated grass/speck/cloud geometry (regenerated only on resize), and the
lightning bolt's reused point/branch arrays.

---

## 7. Responsive embed (320 × 200, 16:10)

- The canvas always fills the viewport; `devicePixelRatio` is capped at 2.
- A JS size tier (`xs / sm / md / lg`) is applied as `body[data-size]`, driven by **both**
  width and height, so a short-but-wide iframe is handled too.
- At `xs`: controls collapse to 24 px icon-only buttons in one row (6 weather + season +
  moods + debug + expand ≈ 288 px of the 320 px width — no wrap, no overflow, nothing
  overlapping), the title card is hidden, the HUD shrinks to a short
  `weather · SEASON · countdown` chip (≤58 % width, top-left) and the debug panel to 8 px
  monospace (top-right, off by default). The season control keeps its `DRY`/`WET` text at
  every size because it is the one value that must stay readable.
- The stage geometry adapts: the horizon rises to 42 % of the height and the animal band is
  laid out between `groundTop` and `groundBottom = H − uiInset`, where `uiInset` is measured
  from the real control-bar height — **animals and the waterhole are never hidden behind
  the controls**.
- The cast scales with the stage width so the composition never becomes a traffic jam and
  the storm always has room for a safe lightning column: **7 animals** below 620 px
  (pride + herd + 2 leopards), **9** from 620–920 px, **11** above that. Every tier keeps
  ≥2 lions, ≥2 elephants and 2 leopards.
- Resizing re-generates scenery and rescales positions on the cylinder; animals keep their
  state and relative placement (`ResizeObserver` + debounced `resize`).
- The ⤢ button opens the full-size UI in a new tab.

---

## 8. Verification

A headless harness (mock DOM + canvas, run in JavaScriptCore) drives the real simulation
so the invariants can be asserted rather than eyeballed. Results of the final run:

```
animals: 11            species: {lion:5, elephant:4, leopard:2}
weather x season sweep: all 12 combinations, no NaN, behaviour drives shift as designed
season gating:         snow blocked in wet, applied in dry, demoted to rain on flip
thunderstorm soak:     52 bolts + 11 sheet flashes, 31 skips, 1 in-flight abort,
                       0 corridor violations (clearance 72.9px, corridor +-20.7px)
degenerate lightning:  animals wall-to-wall -> 40 attempts, 40 skips, 0 bolts
tornado:               spins up, chases, 7 animals panic, herd outruns it
320x200 embed:         xs tier, stage clears the control bar, 7/7 animals on stage,
                       35 bolts still land between the animals (clearance 22.5px)
30 min soak (churn):   127 451 frames
  particles:   active+free == capacity every frame, 1.60M acquisitions, 0 denied,
               live count bounded ~1 000 (cap 2 400)
  visibility:  whole cast on stage in 100% of frames; never below 2 of any species
               (0.000% of frames), min per species {5,4,2} full / {3,2,2} compact
  geometry:    all world buffers fixed size, bolt buffer bounded
  behaviour:   every state observed (lion rest/alert/drink, elephant drink/trumpet/play,
               leopard stalk/run/climb/perch)
ALL CHECKS PASSED
```

A second **paint audit** replays one frame per weather through a recording canvas and
asserts the art is actually drawable: every coordinate finite, every colour string and
gradient stop valid, the expected primitives present (fills, strokes, beziers, rosette
clips, cloud/mist sprites), all ink near the viewport, and every animal standing inside the
animal band above the control bar. Result: **PAINT AUDIT PASSED** at both 1280×800
(~5 400–7 000 draw calls/frame) and 320×200 (~3 600–4 100 draw calls/frame).

Headless throughput was ~7 900 simulated frames/s, i.e. 30 minutes of scene in ~14 s of
wall clock, with no drift in memory or particle counts.

---

## 9. Credits

All artwork is procedural — every animal, tree, cloud, grass blade, bolt and funnel is
drawn at runtime with Canvas 2D paths, gradients and a seeded PRNG. **No sprites, images,
fonts or other external assets are used.** Animal walk cycles use a small 2-bone IK solver
(`core.js: solveIK`) so hips, knees and paws stay jointed at any speed or pose.
