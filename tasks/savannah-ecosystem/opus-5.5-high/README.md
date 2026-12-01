# 🦁 Savannah Ecosystem — 2D African Savannah with Dynamic Wildlife

A single-page, framework-free **Canvas 2D** ecosystem: a lion pride, an elephant
family and two solitary leopards roam a parallax savannah under 6 weather types
and a Dry ⇄ Wet season cycle. All art is drawn procedurally with Canvas paths
(no sprites, images, fonts or libraries).

```
index.html      entry point (canvas + UI markup, loads the scripts below)
style.css       responsive UI (control bar, HUD, drawer, debug overlay)
main.js         SavannahApp (world, rAF loop, render pipeline) + UI
js/utils.js         math / colour / noise helpers
js/pool.js          ObjectPool (generic)
js/particles.js     ParticleSystem (pooled, per-type batched rendering)
js/environment.js   SeasonManager, Palette, behaviour model (computeEnv)
js/weather.js       WeatherManager, PuddleSystem, LightningSystem, Tornado
js/background.js    Background (parallax layers), AcaciaTree
js/animals.js       Animal → Lion / Elephant / Leopard, LionPride, ElephantHerd
tools/smoke-test.js optional headless Node test (mock canvas, 30+ simulated minutes)
```

---

## 1. 如何啟動 (How to run)

* Double-click **`index.html`**. It works from `file://` because it uses plain
  `<script>` files that share one `window.SV` namespace, not ES modules.
* Or serve the folder statically, e.g. `python3 -m http.server` then open
  `http://localhost:8000`.
* No build step, no backend, no dependencies.

### Controls

| Action | Mouse / touch | Keyboard |
|---|---|---|
| Weather: Sunny, Rain, Heavy Rain, Snow, Thunderstorm, Tornado (single choice) | bottom bar buttons | `1` – `6` |
| Toggle season (Dry ⇄ Wet) | 🌾 / 🌿 button | `S` |
| Auto season every 60 s on/off | panel checkbox | `A` |
| Ecosystem panel (live behaviour multipliers + what each animal is doing) | 📊 button | `P` |
| Animal mood icons | panel | `M` |
| FPS / particle / pool debug overlay | panel | `D` |
| Visualise lightning safe zones (red = forbidden, green = safe) | panel | `Z` |

Moving the pointer over the scene shifts the parallax camera a little.

---

## 2. 為何選擇 Canvas (Why Canvas 2D)

* **Volume.** Heavy rain plus splashes plus mist can mean 1 000+ moving
  primitives per frame. As DOM/SVG nodes, each one would cost layout, style and
  compositing. In Canvas each one is just a few path commands.
* **Batching.** Particles of one type are drawn as **one path with one
  `stroke()`/`fill()`**. For example, ~900 rain streaks take one draw call. SVG/DOM
  can't batch like that.
* **Full control of the frame.** Depth-sorting animals against trees, global
  colour grading (storm darkness, dry-season warmth, lightning flash) and
  parallax layers are simple ordered draw passes.
* **Resolution independence.** Everything is drawn in vector "local units",
  scaled per frame. One code path covers a 320×200 iframe and a 4K display, and
  the backing store follows `devicePixelRatio` (capped at 2).
* WebGL would be faster still, but the brief asks for Canvas 2D. Canvas 2D also
  keeps the art code readable.

---

## 3. 粒子管理與效能策略 (Particles & performance)

* **One generic `Particle` record** with flat numeric fields only (`x, y, vx,
  vy, life, size, a, b, c, d …`), so a single pool serves all 15 types: rain,
  splash, snow, dust, tornado debris, leaf, spark, breath, mist, mote, ripple,
  zzz, scorch, trunk-spray and sound ring.
* **Per-type active lists.** This allows batched rendering (one path per type
  or colour bucket) and avoids `fillStyle` thrashing.
* **O(1) removal.** Lists are iterated backwards and dead particles are removed
  by *swap-and-pop*, then released to the pool. No `filter()`/`splice()`, and no
  arrays are created per frame.
* **Rates scale with screen width** (`rate × W/1000`), so small screens do less
  work. Per-frame spawn bursts are capped at 80.
* **Hard cap** of 3 600 particles. If the pool is exhausted, `acquire()` returns
  `null` and the emitter skips that particle, so memory can't grow.
* **Weather switch clean-up.** Each particle records its `owner` (the weather
  that spawned it). `WeatherManager.set()` calls
  `particles.retireOwner(oldWeather)`, which shortens those particles' life to
  0.08–0.35 s so they're recycled almost immediately. Weather *weights*
  cross-fade (the old one fades out at 1.8/s, the new one fades in at 0.9/s), so
  spawn rates, sky colour, wind and behaviour all change smoothly with no pop.
* **Other allocation-free details**
  * Lightning bolts are pooled.
  * Bolt geometry reuses arrays (`length = 0`).
  * Safe-zone interval buffers are pre-allocated.
  * Cloud colour arrays are reused.
  * Gait phases are wrapped by a multiple of 2π so floats stay precise over
    long sessions.
* **`dt` clamped to 50 ms.** A background tab or a hitch can't produce a
  physics explosion.
* **Measured (headless, `tools/smoke-test.js`).** 32 simulated minutes at
  1280×800, cycling all 6 weathers every 7 s plus manual season flips:
  * Pool `created` plateaus at ~1 330 objects (1 311 after 5 minutes).
  * 0 refused acquisitions, 0 NaN positions, 0 non-finite canvas arguments.
  * 95 lightning strikes, 0 animals hit.

  This is the "no memory leak over 30+ minutes" evidence. Open the debug overlay
  (`D`) to watch `created` stay flat in the browser.

---

## 4. 雷暴安全區演算法 (Thunderstorm safe-zone algorithm)

Implemented in `LightningSystem.computeSafeZones()` / `_strike()`
(`js/weather.js`):

1. **Forbidden intervals.** For every animal, take its live world-space bounding
   box. `Animal.updateBounds()` computes it from the real art extents (trunk,
   tail and dangling legs included) and rotates it for climbing leopards, so a
   leopard up a tree is covered too. Widen the box by
   * a safety margin (`30·unit + 8 px`), which covers the bolt glow, the sparks
     and clearance, and
   * **motion prediction**: `|vx| × BOLT_LIFE` in the direction of travel, so an
     animal can't walk into a bolt during its 0.42 s lifetime.

   A bolt runs from the cloud base to the ground, so the whole vertical column is
   treated as dangerous and height is ignored.
2. **Sort and merge.** Insertion-sort the intervals by left edge (n ≈ 8) and
   merge the overlaps to get the union of forbidden zones.
3. **Complement.** Take the complement of that union within the visible strike
   range. The result is a list of **safe gaps**. Gaps narrower than
   `14·unit + 10` are dropped.
4. **Pick a gap.** Choose one at random, weighted by width, then pick a strike x
   inside it.
5. **Build the bolt.** The jagged channel comes from recursive **midpoint
   displacement**, plus 1–3 branches. **Every vertex is clamped into the chosen
   gap**, so the bolt can't wander out of the safe column.
6. **Fail-safe.** While a bolt is alive, every frame re-tests the real
   (un-inflated) animal boxes against the bolt's x-extent and kills the bolt
   instantly on overlap (`aborted` counter). If there is no safe gap, for
   example on a crowded narrow screen, the strike is **deferred** and retried
   0.25 s later.

Press `Z` to see the red forbidden columns and green safe gaps live. Animals
react to strikes: they startle and speed up, elephants trumpet, and the male
lion may roar.

---

## 5. 動物習性實作與季節變化邏輯 (Behaviour & seasons)

### Architecture
* `Animal` is the base class. It handles:
  * depth `d` (0 = back, 1 = front) mapped to a ground y and a perspective scale;
  * the forward-only follow controller;
  * a gait that doesn't skate: `dφ/dt = v·π / (2·stride·scale)`;
  * hazard sensing (tornado proximity, lightning startle, sideways dodge in
    depth);
  * ambient particles (breath vapour in the cold, dust from footsteps in the
    dry season);
  * the mood bubble.
* `LionPride` and `ElephantHerd` are **group controllers**. Each has an anchor
  that moves at the group speed, and every member has a formation offset. A
  member is steered to its slot with *feed-forward + proportional* control
  (`v = clamp(groupSpeed + 0.8·error, 0, vMax)`), so stragglers catch up and the
  leaders wait. Nobody ever walks backwards.
* **Seamless loop.** All animals walk left → right. When *every* member of a
  group has left the right edge, the group is shifted so its leader sits just
  off the left edge. Leopards loop individually, but never while in a tree.
* Weather and season changes **only modulate multipliers**. Positions are never
  reset, and animals never stop because of a switch.

### Species
| Species | Habits implemented |
|---|---|
| **Lions** (male with mane + 2 lionesses) | Move as a pride at a **slow patrol** (≈22 u/s). Often **rest together**: bodies lower, front paws stretch out, and some members fall asleep (head on paws, closed eyes, rising "z"s). The tail tuft flicks. The male **roars** (open jaw + sound rings), and roars more often in storms. Fear (tornado, lightning) wakes the pride and hurries it on. |
| **Elephants** (matriarch, young bull, calf) | Slow family herd (≈19 u/s). The calf sticks to the matriarch. They stop at the **waterhole to drink**: they wade to the rim and cycle between dipping the trunk and curling it to the mouth. They also **graze**. They **raise the trunk to trumpet** (head pitches up, sound rings) and spray water after drinking or **dust-bathe** in the dry heat. Ears flap faster in the heat (thermoregulation). Their skin turns reddish-dusty in the dry season and gets a wet sheen in rain. |
| **Leopards** (2, solitary) | Fast and stealthy: they prowl (≈38 u/s), **stalk crouched** low in the grass, and **sprint** with a bounding gallop (≈140 u/s). They avoid each other: one hangs back if the other is close ahead. They **climb acacias**: walk to the trunk, climb vertically (rotated body, animated legs), **drape over the branch** with legs and tail dangling, then climb down head-first. During thunderstorms they avoid trees and come down at once. |

### Season system (`SeasonManager`, `computeEnv`)
* Dry ⇄ Wet **automatically every 60 s** (HUD bar + countdown), or manually with
  the button / `S`.
* **Season transition algorithm.** A flip stores the current blend as `from`
  and the target (0/1) as `to`, then advances `transT` over 6 s using
  `blend = lerp(from, to, smoothstep(transT))`. Because `from` is the *current*
  value, toggling mid-transition reverses smoothly. Every colour and behaviour
  reads this continuous `blend`, so the sky, grass, trees, waterhole size and
  animal behaviour all morph together.
* **Visual effects of the season**
  * **Dry:** golden grass and seed heads, a warm, bright grade, a hazy violet
    massif, a sparse olive acacia canopy, a small waterhole, dust motes and
    dusty footsteps.
  * **Wet:** lush green grass that grows taller, wildflowers, a deep blue sky, a
    dense canopy, and a larger waterhole.
* **Weather availability**
  * ❄️ **Snow** only occurs in the **Dry Season** (cold, clear high-altitude
    nights).
  * 🌧️ **Heavy Rain** only occurs in the **Wet Season** (the long rains).
  * Unavailable buttons show a blue dot. Clicking one switches the season and
    explains why in a toast, so every weather is always reachable.
  * If the automatic season change makes the current weather invalid, it falls
    back to Rain and a toast says so.

### How weather and season change behaviour
`computeEnv()` produces multipliers from the *blended* season and weather
weights. The 📊 panel shows them live.

| Multiplier | Wet season | Dry season | Weather effects |
|---|---|---|---|
| `speedMul` | ×1.15 (more active) | ×0.86 | Heavy rain −25 %, Snow −32 %, dry heat slows further |
| `activity` (action frequency) | ×1.4 | ×0.7 | Snow and heavy rain reduce it; thunder agitates |
| `cohesion` (group spacing) | ×1.15 (loose) | ×0.62 (**bunched**) | Heavy rain, snow, thunder and tornado tighten groups further |
| `restMul` (lion resting) | lower | higher, especially in sunny heat | Thunder and tornado ≈ no resting |
| `climbMul` (leopards) | higher | — | Rain ↑ (shelter), heat ↑ (shade), **thunder ↓↓ (lightning hits trees)** |
| `thirst` (waterhole stops) | ×0.45 | ×1.0, up to ×1.6 in heat | Rain lowers it |

Extra cues: breath vapour in snow, wet sheen and darker coats in rain, a startle
on every lightning strike, and the 😨 mood plus fleeing and side-stepping when the
tornado comes near.

### Tornado chase algorithm (`Tornado.update`)
* **Steering.** Reynolds-style *seek + arrive*. Every 1.2 s (hysteresis) it
  targets the **nearest on-screen animal**. The desired velocity is
  `unit(target − pos) × maxSpeed`, scaled down inside the arrive radius. Steering
  is `desired − velocity`, clamped to `maxForce`, which gives a smooth, curving
  pursuit with inertia. A sinusoidal wander term adds meander.
* **Speed.** `maxSpeed = 15 u/s` is **slower than every animal**, and animals
  flee faster and side-step in depth when close. So the tornado approaches but
  never catches anyone.
* **Secondary effects.** Orbiting debris rises up the funnel and is flung out at
  the top. Ground dust and loose leaves are sucked into a swirl force field, and
  puddles under it are drained.

---

## 6. Object Pooling 實作細節

`js/pool.js` contains the generic `ObjectPool`:

```js
const pool = new SV.ObjectPool({ create, reset, initial: 900, max: 3600 });
const p = pool.acquire();   // pops the free-list (LIFO), or creates if under cap, or returns null
pool.release(p);            // reset(p) → push to free-list (double-release guarded)
```

* **Free-list stack.** `acquire` and `release` are O(1) and LIFO, which keeps
  recently used (cache-warm) objects hot.
* **Prewarm.** 900 particles are allocated at startup, so the first rain burst
  doesn't allocate at all.
* **Hard cap.** At `max`, `acquire()` returns `null` (counted in `rejected`).
  Memory is therefore bounded no matter how long the page runs or how often
  you switch weather.
* **Double-release guard.** A `__pooled` flag protects against releasing the
  same object twice.
* **Stats.** `created`, `inUse`, `peak` and `rejected` are shown in the debug
  overlay.
* **Pooled object types**
  * **particles:** one pool, 15 types, cap 3 600;
  * **puddles:** cap 18, grow in rain, evaporate faster in the dry season and
    the sun;
  * **lightning bolts:** cap 6, with their point arrays reused.

---

## 7. Art direction

* **Parallax layers.** Gradient sky with a sun, god rays and drifting
  three-tone clouds, then a distant flat-topped volcanic massif with a snow cap
  that grows with snow cover, then the near range, then far hills with tiny
  walking giraffe silhouettes, then near hills dotted with acacias, then the
  ground with waterhole, puddles and swaying grass tufts, then animals and
  trees, then foreground grass framing the edges. The camera drifts slowly and
  follows the pointer.
* **Colour grading.** Season palettes are blended continuously. Weather adds an
  overcast tint (a green-grey sky for tornado, a blue-black one for thunder),
  overall darkness, a dry-season warm wash, the lightning flash with screen
  shake, and a vignette.
* **Animals.** Built from shaded paths:
  * lions: mane ruff, belly highlight, tail tuft;
  * elephants: saddle-back silhouette, a tapered, ridged trunk drawn from a
    blended cubic Bézier, tusks, toenails, skin folds and flapping ears;
  * leopards: rosette rings, a spotted tail with a white tip, green eyes.
* **Asset sources.** There are **no external sprites or assets**. The emoji
  used for UI and mood icons come from the system's colour-emoji font.

## 8. Responsive / embed behaviour

* The canvas is full-viewport and re-laid-out on resize (`ResizeObserver` plus
  `resize`/`orientationchange`). Animals keep their relative positions; nothing
  resets.
* The control bar overlays the bottom, and its measured height defines where the
  ground lanes end, so animals always walk *above* it.
* **≤ 820 px:** icon-only buttons.
* **≤ 480 px wide or ≤ 340 px tall:**
  * 30 px touch targets, with 8 buttons in about 273 px, so they fit 320 px
    without overlapping;
  * a compact HUD pill (icon + progress bar + countdown);
  * the debug overlay shrinks;
  * the panel becomes a scrollable drawer above the bar;
  * mood icons start off.
* **≤ 230 px tall:** HUD text is hidden.

At 320×200 the whole scene (sky, mountains, trees, waterhole, all 8 animals) stays
visible, and every control stays usable.

## 9. Optional headless test

```bash
node tools/smoke-test.js 1280 800 32   # width height simulated-minutes
```

This runs the real modules against a mock canvas and prints pool growth, NaN
checks, lightning strike/hit counts and which behaviour states were visited.
