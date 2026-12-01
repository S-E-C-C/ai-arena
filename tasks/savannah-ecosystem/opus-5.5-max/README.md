# Savanna Pulse — 2D African Savannah Ecosystem

A living savannah built with **vanilla HTML5 + CSS3 + ES6+ and the Canvas 2D API**: no frameworks, game engines, libraries, images, fonts or build step.

A lion pride, an elephant herd, two solitary leopards and a pair of distant giraffes move across a parallax plain. They react to **6 weathers** and a **Dry ⇄ Wet season cycle** (auto-rotates every 60 s). Lightning is steered away from every animal, a tornado slowly pursues the nearest one, and every particle comes from an object pool.

### Requirement → implementation at a glance

| Requirement | Where / how |
| --- | --- |
| ≥ 6 animals (≥ 2 lions, elephants, leopards) | 4 lions, 3 elephants, 2 leopards (+ 2 ambient giraffes): `js/animals.js`, created in `World.createWildlife()` |
| Species habits; enter from left, re-enter after exiting right | per-species FSMs + `Pride`/`Herd` group brains; wrap in `Animal.update()` (§7) |
| 6 weathers (single choice) + Dry/Wet season (60 s auto + manual) | dock radio group + season button; `WeatherManager`, `SeasonManager` (§8) |
| Season → colours, brightness, weather availability, behaviour | single `blend` scalar drives palettes, light grading, availability table, modifiers (§8) |
| Weather/season visibly change behaviour | `SPECIES_WEATHER_MODS × SEASON_MODS` (§7 table) |
| Old particles cleaned up / recycled | cross-fade, then `retire()` → pool; verified (§4) |
| Secondary effects | puddles + ripples + wet ground; tornado vortex capture; snow cover; scorch marks |
| Lightning never hits an animal | live safe-zone algorithm + verify + live re-check + audit counter (§5) |
| Tornado chases the nearest animal, slowly | seek steering with hysteresis, `maxSpeed` below every flee speed (§6) |
| Animals never stop/reset on switches | weather/season only change multipliers; resizes keep relative positions |
| rAF + deltaTime, modular classes, Object Pooling | `main.js`, `SV.*` classes, `SV.ObjectPool` (§9) |
| 30 min+ stability | bounded pools/budgets, no hot-path allocation, soak-tested (§4) |
| 320×200 embed | dock below the canvas, collapsing chrome, HUD closed by default (§10) |
| Bonus | parallax layers, drifting clouds, swaying grass, smooth transitions, moods, FPS/particle HUD, keyboard shortcuts, responsive |

---

## 1. 如何啟動 · How to run

| Option | Steps |
| --- | --- |
| **Open the file directly** | Double-click `index.html`. It works from `file://` because the code uses classic `<script>` files on one global namespace (`window.SV`) rather than ES modules, so there are no module CORS errors. |
| Static server (optional) | `python3 -m http.server 8000` and open <http://localhost:8000> (or any static server). |

There is no backend and nothing to install. It targets current evergreen browsers (Chrome, Edge, Firefox, Safari) and uses only standard Canvas 2D, ES2017+ and CSS features.

### Controls

| Action | Mouse / touch | Keyboard |
| --- | --- | --- |
| Weather (single choice): Sunny · Rain · Heavy Rain · Snow · Thunderstorm · Tornado | dock buttons (bottom) | `1` – `6`, or arrow keys inside the group |
| Toggle season (the ring shows time until the 60 s auto-rotation) | season button (bottom right) | `S` |
| Auto weather (season-weighted random weather; any manual pick turns it off) | **AUTO** chip (top right) | `A` |
| Stats panel: FPS, particles, pool, lightning, tornado, heap | **STATS** chip (top right) | `D` |
| Debug overlay: hit-boxes, lightning safe zones, tornado target | panel → *Overlay* | `O` |
| Show every animal's mood all the time | panel → *Moods* | `M` |
| Pause / resume | panel → *Pause* | `P` |
| Inspect an animal (name · state · mood) | hover it, or tap it | — |
| Parallax | move the mouse over the scene | — |

---

## 2. Architecture

```
index.html        entry point · inline-SVG UI · loads the scripts in dependency order
style.css         layout, dock, HUD, breakpoints (down to a 320×200 embed)
main.js           App: rAF loop + deltaTime, HiDPI/resize, adaptive quality, pointer input
js/core.js        SV namespace · math/easing · colour · seeded RNG + noise · Emitter · ObjectPool · Liang–Barsky
js/season.js      SeasonManager (60 s rotation, eased blend, sweeping front) · season modifiers · weather availability
js/particles.js   Particle (one monomorphic class) · ParticleSystem (pool, budgets, batching, tornado vortex)
js/environment.js Sky · CloudLayer · Terrain (Kilimanjaro, hills, tree line) · Ground · Waterhole · PuddleField
js/scenery.js     Acacia (climbable) · GrassField (depth slices) · Prop (rocks, termite mounds, shrubs) · BirdSystem
js/animals.js     Animal (FSM base) · Lion · Elephant · Leopard · Giraffe · Pride · Herd · mood icons
js/weather.js     WeatherManager · LightningSystem (safe zones) · Tornado (pursuit)
js/world.js       World: subsystem ownership, camera/parallax, update order, layered render pipeline
js/ui.js          UI: radio group, season ring, toasts, HUD, keyboard shortcuts (throttled DOM writes)
```

**Update order (per frame):** season → weather (parameter cross-fade, wind, wetness/snow, emitters, lightning, tornado) → behaviour modifiers → camera → clouds/pond/puddles/birds → group brains (Pride, Herd) → every animal → particles.

**Render pipeline (back to front):** sky gradient, sun and god-rays → far clouds → Kilimanjaro, hills and tree line (parallax 0.08 / 0.18 / 0.28) → overcast deck → near clouds → birds → ground (texture, game trail, dry-season cracks, wetness sheen, snow blanket) → waterhole → puddles → ripples/scorch marks → **depth-sorted entities** (trees, props, animals, 12 grass slices, tornado) → airborne particles → fog band → foreground grass (parallax 1.22) → **global light** (`multiply`: storm darkness and season grading) → lightning and flash (`lighter`) → vignette → mood bubbles and labels → debug overlay.

**World units.** The canvas is scaled so the scene is 560 units tall with a 250-unit-deep plain. Only the world *width* changes with the aspect ratio, so animals keep the same relative size from a 320×200 card to 4K. Depth `z ∈ [0,1]` maps to `y = horizonY + z·groundH`, perspective scale `0.42 + 0.78z` and parallax factor `0.35 + 0.65z`.

---

## 3. 為何選擇 Canvas · Why Canvas

* **Volume.** Every frame draws up to ~1,500 particles, ~10 articulated animals, 12 grass slices with hundreds of swaying blades, and several sky layers. Doing that with DOM/SVG nodes would mean thousands of elements, plus style recalculation, layout and compositing per frame. Canvas is immediate-mode: draw and forget.
* **Batching.** A whole depth bucket of raindrops is **one path and one `stroke()`**. The same goes for snow, splashes, leaves (rotated quads built by hand) and grass blades per colour band.
* **Compositing control.** Storm darkness is a single `multiply` fill. Lightning glow and pollen use `lighter`. Puddle/water reflections use clip regions, and wading elephants are clipped at the waterline.
* **Explicit draw order.** Painter's-algorithm depth sorting of animals, trees and grass slices gives correct occlusion (a lion walking behind a tuft, a leopard on a branch in front of the canopy).
* **Predictable cost.** Fill-rate is bounded by a DPR cap and a backing-store pixel cap. Pre-rendered sprites (clouds, soft dots, ground/snow textures, vignette) turn expensive gradients into `drawImage` blits.
* The **UI stays in the DOM** (real `<button>`s, ARIA radio group, keyboard focus). Canvas handles the scene and HTML handles the accessible controls.

---

## 4. 粒子管理與效能策略 · Particle management & performance

### Particle system
* **One monomorphic `Particle` class** for every effect: rain, splash, ripple, snow/sleet, dust, leaf, tornado debris, breath, spark, pollen, mist, trunk-water drop, scorch mark. Same hidden class means fast property access, and any object can be recycled for any effect.
* **Dense live array + O(1) swap-remove.** When a particle dies, the last element moves into its slot and the dead object goes straight back to the pool.
* **Per-type budgets** (e.g. rain 1,500, snow 950, debris 340), multiplied by the adaptive quality level. Emitters use fractional **accumulators** (`rate × dt`), so emission is frame-rate independent and capped per frame.
* **Weather switch cleanup.** Emission rates cross-fade over 3.2 s with no visual pop. When the cross-fade completes, every particle of a type the new weather doesn't use is **retired** (fades out within 1.5 s) and then **returned to the pool**. In the soak test, after switching to Sunny, only Sunny's own types (pollen, dust) are left alive.
* **Secondary effects.** Raindrops landing on the waterhole or a puddle become **ripples**; elsewhere they become **splash crowns**. Puddles are pooled objects that fill with ground wetness and evaporate in sunshine. The **tornado sucks loose particles** (dust, leaves, snow, mist) into an orbit around its swaying axis, lifts them, then **flings** them out tangentially to fall back ballistically.
* **Batched rendering** per type and depth bucket (3 rain buckets, 3 snow buckets, per-colour leaf/debris paths, additive glow sprites).

### Performance strategy
* `requestAnimationFrame` + **deltaTime clamped to 50 ms**. A hidden tab pauses rAF, and on return the timestamp is reset, so the simulation never "catches up" in one explosive step.
* **Adaptive quality** with hysteresis. Below 40 fps for 3 s, the quality level drops: DPR cap 2 → 1.5 → 1, particle budgets ×1 → 0.72 → 0.45, grass density reduced. Above 56 fps for 25 s, it climbs back.
* **Pixel budget:** the canvas backing store is capped at about 3.4 MP (4K-safe).
* **No hot-path allocation:** reusable scratch arrays and `Float32Array`s (bolt geometry, elephant trunk), palette caching per animal (colour strings are rebuilt only when haze/wetness actually change), pooled hazard boxes and intervals.
* **Pre-rendered sprites** for clouds (light and storm variants of the same shape, cross-faded), soft particles, ground texture, snow blanket and vignette. They are rebuilt only on resize.
* **Throttled DOM:** HUD and ring updates run at 4 Hz. Resize goes through `ResizeObserver` and is debounced to one rAF.
* **Nearly-sorted insertion sort** for depth ordering (~45 entities, close to O(n) per frame).

### Long-run stability (30+ min)
Every collection is bounded: particle pool max 4,800 (pre-warmed 1,200), bolts 4, puddles 18, bird flocks 3, entities fixed. No listeners are added after start-up and timers are scalar.

During development the real source files were driven by a headless Node harness (stubbed DOM + canvas; not shipped) for **35 simulated minutes**, with 161 weather switches, 72 season flips and repeated resizes between 1280×800 and 320×200. Results: **0 NaNs**; the particle pool never grew past its 1,200 pre-warm (about 1.95 M acquire/release cycles, 0 misses); at most 809 live particles; bolt/puddle/flock pools stayed at 3/14/3 objects. Twelve seconds after the final switch to Sunny, only Sunny's own particle types (pollen, dust) were alive. Frames were also rasterised to PNG with a small software canvas to review the artwork at 1280×736 and 320×164.

---

## 5. 雷暴安全區演算法 · Lightning safe-zone algorithm (`js/weather.js → LightningSystem`)

A bolt descends from the cloud base to a contact point `(tx, ty)`. Its geometry is generated so that **every vertex stays within ±`BOLT_HALF_W` (52 units) of `tx`**: the main channel is clamped to ±34 and the branches to ±52.

1. **Hazard boxes, live.** `World.forEachHazard()` reports the screen-space AABB of **every creature**: lions, elephants (including a raised trunk), leopards (including mid-climb or lying on a branch), the distant giraffes and even birds. Each box is padded by `SAFETY_MARGIN` (26) and **swept** by `speed × 0.8 s`, so motion during the bolt's 0.55 s lifetime is covered.
2. **Vertical reach test.** A bolt ending at screen-y `ty` can only touch creatures whose padded top edge is above `ty + IMPACT_R`. Animals standing entirely in front of (below) the contact point are out of reach. This 2.5D test frees a lot of room compared with a naïve 1D test.
3. **Forbidden intervals.** Each relevant box is projected onto x and widened by `BOLT_HALF_W`.
4. **Sort + sweep.** The intervals are insertion-sorted (n is tiny) and swept once to build their complement inside the visible strip. That complement is the list of **safe intervals**.
5. **Pick x** uniformly over the *total safe length*, so wider gaps are proportionally more likely. Strike depths are tried in order: a random depth, then progressively farther depths (fewer creatures can be reached). With 35 % probability a **tall acacia** standing in a safe zone is preferred, since lightning favours tall objects.
6. **Generate and verify.** The jagged channel is a damped random walk with clamped vertices. Then **every bolt segment is tested against every hazard box** (Liang–Barsky segment/AABB) and the impact splash zone is tested too. Any hit means regenerate (up to 4 tries).
7. **Fallback.** If no safe interval exists at any depth, the system emits **sheet lightning inside the clouds** instead of a ground strike.
8. **While visible:** the camera's parallax drift is **frozen** (only the creatures' own motion remains). Each frame the bolt is re-verified against live boxes and **extinguished instantly** if anything unexpected moves into it. An independent audit against the *unpadded* boxes counts real contacts (`stats.hits`) and is shown in the HUD as "animal hits". It stays at 0: 201 strikes (71 of them on trees) and 0 hits in the 35-minute soak test, where a second audit outside the system also checked every visible bolt segment against every animal's live bounding box.

Press **`O`** during a thunderstorm to see the hazard boxes (cyan), the forbidden intervals (red) and the safe intervals (green) at the current strike depth.

## 6. 龍捲風追逐 · Tornado pursuit (`js/weather.js → Tornado`)

* **Target selection** every 0.6 s: the nearest *grounded, on-screen* animal, using distance on the ground plane `hypot(dx, dz·groundH)`. **Hysteresis**: it switches only if a new animal is 25 % closer, which prevents dithering between two candidates.
* **Seek steering with inertia:** `desired = normalize(target − pos) · maxSpeed` and `steer = clamp(desired − velocity, maxAccel)`. This produces smooth curved pursuit instead of a beeline. Low-frequency noise makes the funnel meander.
* **Deliberately slow:** `|v| ≤ 27`, below every animal's flee speed (giraffe 46 … leopard 150), so it chases but never catches. Animals within the flee radius run away (and may turn around). Animals that see it ahead wait with their heads up.
* Lifecycle: it **forms** from the cloud base (the funnel grows downward), stays **active**, and **dissipates** when the weather changes. Visuals: a rotating wall cloud, a gradient-shaded funnel whose axis sways like a rope with the top lagging behind, rotating striations, a dust skirt, and orbiting debris particles.

---

## 7. 動物習性 · Animal behaviour

Each animal is a **finite-state machine**. `think()` (the species brain) only sets *targets*: speed, depth, pose, head. The shared `update()` integrates them smoothly (acceleration, limited depth steering), applies the **tornado flight override**, handles the **wrap-around** and the gait phase, and updates moods. Because weather and season act only through behaviour multipliers, **switching them never stops or teleports an animal**.

| Species | Social structure | States | Real-world habit modelled |
| --- | --- | --- | --- |
| **Lion** ×4 (male, 2 lionesses, cub) | `Pride`: the male leads, the others hold formation slots | walk (slow patrol) · lie (rest → dozes, head on paws) · rise · roar · play (cub pounces) · shake (shakes off rain) | slow group patrols, short frequent rests (more in heat and dry season), cubs play |
| **Elephant** ×3 (matriarch, cow, calf) | `Herd`: the calf sticks to its mother | walk (slow amble) · toWater · drink (trunk dips then curls to the mouth) · spray (showers over its back) · dust (dust bath) · idle (waits for the herd) · trumpet (trunk raised, ears spread) | herd moves slowly; **thirst** builds (faster in the dry season) and the whole herd drinks at the waterhole, then wades through it with legs clipped at the waterline |
| **Leopard** ×2 | solitary: keeps distance from the other leopard | prowl · stalk (low crouch) · sprint (bounding gallop) · toTree · **climb** · perch (lies on the branch, legs and tail dangling) · descend (head first) · shelter (heavy rain, under a tree) | fast, secretive, rests in trees; avoids trees in thunderstorms |
| Giraffe ×2 (ambient, far) | — | walk · browse | slow browsers on the horizon |

* **Group cohesion** (a P-controller): `slot = leader.x + offset × spacing`, `speed = leader.speed + gain × wrapDelta(slot − x)`. `spacing = 1 / cohesion`, so a high cohesion (dry season, storms, snow) **visibly bunches** the pride and the herd. The `wrapDelta` keeps formations intact across the screen wrap.
* **Seamless loop.** Everything walks left → right. Past `W + margin` an animal re-enters from `−margin`, off-screen and out of sight. Fleeing animals can wrap the other way.
* **Weather × season modifiers** (`SV.SPECIES_WEATHER_MODS × SV.SEASON_MODS`, blended through the weather cross-fade and the season blend):

| | Sunny | Rain | Heavy rain | Snow | Thunderstorm | Tornado |
| --- | --- | --- | --- | --- | --- | --- |
| Lion | rest ×1.6 (heat) | livelier, shakes off water | huddle ×1.75, heads low | slow ×0.62, huddle ×2, breath clouds | no rest, faster, alert | flee |
| Elephant | drink ×1.5, spray/dust bath | trumpets ×1.8 (happy) | tight herd | slow, close ranks | alarm trumpets, no drinking | flee, trunk up |
| Leopard | climb ×1.8 | stalk ×1.5 (rain masks noise) | shelters under trees | slow | no climbing, descends from trees | flee |
| Season | **Dry**: speed ×0.88, rest ×1.45, cohesion ×1.45, drink ×1.7 | | **Wet**: speed ×1.16, rest ×0.6, play ×1.7, trumpet ×1.45 | | | |

* **Moods** (bonus): every animal derives a mood from its state, the weather and events: happy, sleepy, thirsty, alert, scared, cold, soaked, hunting, playful, proud, relaxed, hot. It is shown as a small vector bubble for a few seconds when it changes (staggered, so a weather switch doesn't pop ten at once). Sleeping animals keep their "z z" bubble. Press `M` to show every mood permanently, or hover/tap an animal for a name · state · mood label. Lightning near an animal makes it flinch and hop.

---

## 8. 季節變化邏輯 · Season logic (`js/season.js`)

* **Auto-rotation every 60 s** (manual toggle resets the timer). The season is exposed as a single scalar **`blend ∈ [0,1]`** (0 = Dry, 1 = Wet). On a flip, the current blend is snapshotted and eased with `easeInOutCubic` over 6 s, so a flip mid-transition stays continuous.
* **Everything derives from `blend`:** sky (golden, hazy, warm-lit dry afternoon vs. clear blue wet sky), grass and tree colours, canopy density, grass height, flowers (wet only), waterhole size, cracked earth (dry only), elephant red-dust tint, dust haze (dry) vs. pollen and insects (wet), light grading, and the animal behaviour multipliers.
* **Sweeping front:** vegetation uses `localBlend(x) = ease(clamp(t·(1+b) − x·b))`, so the green (or gold) sweeps across the plain from left to right like an advancing rain front, rather than a flat cross-fade.
* **Weather availability** depends on the season:

| | Sunny | Rain | Heavy Rain | Snow | Thunderstorm | Tornado |
| --- | --- | --- | --- | --- | --- | --- |
| Dry | common | rare | rare | **rare** | rare | rare |
| Wet | common | common | common | **none** | common | occasional |

  It drives (1) the **Auto weather** scheduler (weighted random), which immediately leaves a weather that becomes unavailable after a season flip; (2) the **button badges** (amber dot = rare, red dot = unseasonal, plus tooltips); and (3) **rendering**: snow in the Wet season is unseasonal, so it falls as **sleet** mixed with rain and cannot settle. Snow cover accumulates only in the Dry season.

---

## 9. Object Pooling 實作細節

`SV.ObjectPool` (`js/core.js`):

```js
const pool = new SV.ObjectPool(() => new Particle(), { initial: 1200, max: 4800 });
const p = pool.acquire();   // pops the free-list, creates lazily only below `max`, else returns null
pool.release(p);            // optional reset hook, then push back onto the free-list (LIFO, cache-warm)
pool.created / pool.available / pool.inUse / pool.misses / totalAcquired / totalReleased
```

* **Bounded:** `max` is a hard ceiling on objects ever created. When it is exhausted, `acquire()` returns `null` and the caller **skips the spawn** (graceful degradation instead of unbounded growth). No pooled object is ever handed to the garbage collector.
* **Pre-warmed** at start-up so the first storm doesn't allocate.
* **What is pooled:** particles (all 13 types, max 4,800), lightning bolts (`Float32Array` geometry, max 4), puddles (max 18), bird flocks (max 3).
* The **ParticleSystem** layers per-type live **budgets**, dense-array **swap-remove** and **`retire(mask, fade)`** / **`releaseAll(mask)`** for weather changes on top of the pool. Particles reset themselves on acquire (`Particle.reset()`), so recycled objects can never leak state between effects.
* The live counters are visible in the STATS panel (`made · free`, per-type counts).

---

## 10. Responsive embed (320×200, 16:10)

* The layout is a flex column: **stage (canvas) + dock**. The primary controls live in the dock, **below** the canvas, so they can never cover the scene.
* Breakpoints shrink the chrome. At ≤ 440 px wide or ≤ 330 px tall, the dock is 36 px with 31×30 px icon buttons: 6 weathers + 1 season button with a progress ring, which fit in ~260 px with no overlap.
* The status chip collapses to "Dry · Sunny". The AUTO and STATS tools become 22 px icons. The STATS panel is **closed by default** on small screens and shows only core rows when opened. Toasts are replaced by a short pulse of the status chip.
* Mood bubbles have a minimum on-screen size. On tiny canvases (< 520×260 CSS px) only short-lived alarm bubbles (alert, scared) or the tapped animal's bubble are drawn, so they never sit on top of the animals.
* `ResizeObserver` and window resize trigger a resize that keeps every animal at the same *relative* position (never reset). Portrait screens get a deeper plain instead of only more sky.

---

## 11. Art direction & asset credits

All visuals are **procedural vector drawing written for this project**, so there is nothing to credit:
* animals: articulated limbs, gait cycles, lion mane, leopard rosettes (clipped broken rings), elephant segmented trunk with tapered outline, ear fanning, tusks, wading clip;
* scenery: cumulus sprites (one puff silhouette with soft radial highlights and a shaded, scalloped base, in light and storm variants), a Kilimanjaro-style silhouette with a snow cap that grows when it snows, acacia umbrellas, termite mounds, kopje boulders, grass and flowers;
* UI icons: inline SVG drawn by hand. No emoji, so it renders identically everywhere.

No external sprites, images, fonts or libraries are used.
