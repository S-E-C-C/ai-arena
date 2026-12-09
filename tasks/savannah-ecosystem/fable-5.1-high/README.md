# Savannah — Living African Ecosystem (Canvas 2D)

A single-page, dependency-free 2D animation of an African savannah. A pride of
lions, a pair of elephants and two solitary leopards roam left → right across a
parallax landscape while six weather types and two seasons reshape the sky,
the grass, the water hole and the animals' behaviour.

Built with **vanilla HTML5 + CSS3 + ES6 JavaScript** and the **Canvas 2D API**.
No frameworks, engines, libraries, sprites or network requests.

---

## 1. Running it

```bash
# option A — just open the file
open index.html            # macOS   (or double-click it)

# option B — any static server
python3 -m http.server 8080
# then visit http://localhost:8080/
```

Nothing is fetched at runtime, so `file://` works. Tested layout range:
320 × 200 px (iframe preview) up to 4K.

### Controls

| Action | UI | Key |
| --- | --- | --- |
| Weather: Sunny / Rain / Heavy Rain / Snow / Thunderstorm / Tornado | bottom bar buttons | `1` – `6` |
| Toggle season (Dry ↔ Wet) | 🌵 / 🌿 button | `S` |
| Toggle animal mood bubbles | 💬 | `M` |
| Toggle FPS / particle debug overlay | 📊 | `D` |
| Pause / resume | — | `P` |
| Toggle automatic 60 s season rotation | — | `A` |

A small blue dot on a weather button means that weather is *rare* in the
current season (snow in the wet season, heavy rain in the dry season). It still
works, but at ~55 % intensity.

### Files

| File | Responsibility |
| --- | --- |
| `index.html` | DOM shell: canvas, HUD, control bar; loads the scripts in order |
| `style.css` | Layout; collapses HUD/controls for tiny embeds |
| `utils.js` | Math/colour helpers (allocation-free `mix`, `damp`, noise, bezier) |
| `pool.js` | `ObjectPool` — fixed-capacity recycler |
| `particles.js` | `Particle`, `ParticleSystem` (rain, snow, splash, dust/leaf, tornado debris, spray, spark, ripple) |
| `season.js` | `SeasonManager` — 60 s rotation, palettes, eased blend |
| `weather.js` | `WeatherManager`, `Lightning` (safe-zone algorithm), `Tornado` (chase) |
| `background.js` | `Background`, `Cloud`, `Tree` — parallax sky/mountains/ground/water hole/grass |
| `animals.js` | `Animal`, `Herd`, `Lion`, `Elephant`, `Leopard` |
| `main.js` | `App` — canvas sizing, game loop, UI wiring, depth sorting, post effects |

---

## 2. Why Canvas 2D

* **One draw surface, thousands of primitives.** Up to ~1 700 live particles plus
  animals, trees, clouds and grass are redrawn every frame. In the DOM/SVG that
  is thousands of nodes and layout passes; on Canvas it is a handful of batched
  path calls.
* **Full control of compositing.** Storm darkening uses a single
  `multiply` fill, lightning uses an additive-looking white flash, the sun has
  a radial glow — trivial on Canvas, awkward in CSS.
* **Resolution independence.** Everything is drawn in a local *unit* space
  (`ctx.translate` + `ctx.scale(u × laneScale)`), so the very same path code
  renders a 25 px lion in a 320 × 200 preview and a 150 px lion on a 4K screen.
* **Predictable performance.** No layout thrash, no style recalculation; the
  per-frame cost is proportional to what is on screen and is easy to profile.

WebGL would be faster for raw particle counts but adds shader plumbing for no
visual gain at this scale; Canvas 2D hits 60 fps comfortably.

---

## 3. Particle management & performance strategy

**Budget.** One `ParticleSystem` with a pool of **2 600** `Particle` objects
serves every effect. Emission rates scale with viewport width so a 320 px
preview emits ~⅓ of what a 1 000 px window does. The headless soak test (see §8)
peaked at 1 733 in-use particles across all weathers and sizes — never
exhausting the pool.

**Dense active list, swap-remove.** Live particles are kept in a plain array;
removing index *i* copies the last element into *i* and pops — O(1), no
`splice`, no holes.

**Batched rendering.** Drawing iterates per *type*: all raindrops become one
`beginPath … stroke()`, all falling snowflakes one `fill()`. Only the few
particles that need per-item alpha (splash rings, settling snow, dust) are
drawn individually.

**Graceful weather switches.** `WeatherManager.set()` does not delete anything;
it marks obsolete particle kinds as `fading`. They alpha-out over ~0.4 s and
are returned to the pool by the normal update loop. Rain → Heavy Rain shares
the `RAIN` type, so nothing is dropped at all. Nothing is ever orphaned: the
soak test asserts `pool.inUse === active.length` every frame.

**No per-frame allocation.** The shared `env` object, palette arrays, bolt
point buffers (`Float32Array`), lightning interval scratch arrays, bezier
scratch points and the depth-sort entity array are all allocated once and
reused. Colour strings are the only short-lived garbage and are tiny.

**Frame pacing.** `requestAnimationFrame` with measured `deltaTime`, clamped to
50 ms so a backgrounded tab cannot produce a physics explosion. All easing uses
`damp()` (exponential, frame-rate independent) or `approach()` (constant rate).

**Secondary effects.**
* Rain → `wetness` 0‒1 accumulates: ground darkens, eight puddles grow with a
  sky-coloured reflection, raindrops spawn splash rings, the water hole ripples.
  Sunshine evaporates puddles (faster in the dry season).
* Snow → `snowCover` whitens the ground, grass tips and acacia canopies, then melts.
* Tornado → raindrops, snow and dust inside the pull radius are sucked toward
  the axis and lifted; dedicated `DEBRIS` particles orbit the funnel.

---

## 4. Thunderstorm safe-zone algorithm

Lightning must **never** hit an animal. Implemented in `Lightning.findSafeX()`
and `Lightning.strike()` (`weather.js`):

1. **Unsafe intervals.** For each animal build `[x − halfWidth − pad, x + halfWidth + pad]`
   where `pad = corridor/2 + maxSpeed × boltLifetime + margin`. The speed term
   covers the distance the animal could travel while the bolt is still visible
   (0.32 s), so a sprinting leopard is also safe. Climbing leopards use their
   on-tree draw position.
2. **Sort & merge** overlapping intervals → disjoint unsafe spans.
3. **Gaps** between spans (clamped to the screen with an edge margin) are the
   safe spans. Keep only gaps at least one full `corridor` wide
   (`corridor = 1.5 × unit`, min 26 px).
4. **Weighted pick.** Choose a gap with probability ∝ its width, then a uniform
   X inside it leaving half a corridor free on both sides.
5. **Clamped geometry.** The bolt is a random walk from cloud base to ground,
   and *every* vertex (main channel **and** branches) is clamped to
   `[x − corridor/2, x + corridor/2]`. The bolt therefore cannot leave its safe
   span whatever the jitter does.
6. **No gap → sheet lightning.** If animals block the whole width, the function
   returns `null`: the sky still flashes and thunder-startle still applies, but
   no ground bolt is drawn.

The soak test recomputes the bolt's X extent after every strike and compares it
with every animal's body span; **0 violations in all runs**.

---

## 5. Animal behaviour & season logic

All animals move left → right along a depth *lane* (0 far … 1 near) that sets
both their Y and their scale; when fully past the right edge they re-enter from
the left (`Animal.update` wrap, herd followers unwrap the seam so they never
turn around). Changing weather or season never resets positions — only the
behaviour *modifiers* change, and those are eased over ~2 s.

Per-frame `env.mods` = eased weather preset × season blend:

| modifier | Sunny | Rain | Heavy | Snow | Thunder | Tornado | Dry | Wet |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| speed | 1.0 | .95 | .7 | .6 | 1.15 | 1.2 | ×.88 | ×1.15 |
| rest | 1.0 | .75 | 1.4 | 1.3 | .25 | .1 | ×1.45 | ×.7 |
| huddle | 0 | .25 | .8 | 1 | 1 | 1 | +.5 | +0 |
| drink | 1.0 | .35 | .1 | .05 | 0 | 0 | ×1.8 | ×.5 |
| climb | 1.0 | .6 | .3 | .2 | .1 | 0 | ×.9 | ×1.25 |
| skittish | 0 | .1 | .3 | .1 | 1 | 1 | — | — |

**Lions (pride of 3, male leader + 2 females).** Leader state machine
`walk (1.0 u/s) → patrol (0.55 u/s, head lowered) → rest (lying pose, eased)`.
Rest probability and length scale with `rest`; skittish weather forbids resting
and wakes sleepers. Followers trail by a spacing that shrinks with `huddle`
and copy the leader's rest when they catch up. Dry-season sunny rests show a 🥵 mood.

**Elephants (herd of 2, adult + smaller).** Slow (0.72 u/s). On passing the
water hole they stop to **drink** (trunk eases down, ripples appear) with
probability ∝ `drink` — high in the dry season, low in rain. They randomly
**raise** the trunk (🎺) with probability ∝ `play`, which rain boosts; after a
drink they may spray water (pooled `SPRAY` particles). Ears flap, trunk sways
with the gait, tusks and toenails are drawn.

**Leopards (2, solitary).** `stalk (crouched, 0.95 u/s) → trot → sprint (4.2 u/s)
→ pause`. When crossing an acacia trunk they **climb** with probability
∝ `climb`: position interpolates to the branch while the body rotates toward
vertical, they lie on the branch for 3‒7 s (tail hanging), then climb down and
continue. Fleeing a tornado or a lightning startle aborts the perch.

**Danger overrides.** Any animal within 5.5 u of the tornado gets a `flee`
factor that forces at least 55‒100 % of its flee speed and the 🌪️ mood. A
ground strike sets `startle = 1` in skittish weather (⚡/😱, brief sprint).

**Season (`season.js`).** `SeasonManager` counts down 60 s and flips; `blend`
moves at a constant rate so a full transition takes 6 s even if toggled
mid-way. Every renderer reads `season.palette` (dry: amber sky, golden grass,
dusty olive canopies, shrunken murky water hole; wet: blue sky, lush green,
full blue pool) and `season.mods`. Dry season blows dust, wet season blows a
few leaves. The sun sits lower and larger in the dry season.

**Tornado chase (`Tornado.update`).** Picks the nearest animal (horizontal
distance dominates) and creeps toward it at **0.5 u/s**, below the slowest
cruising speed (elephant 0.72 u/s), so it threatens but cannot catch a moving
animal. Its lane also drifts toward the target. It grows in / dissipates over
2.4 s and keeps emitting orbiting debris and base dust while visible.

---

## 6. Object Pooling implementation details

`pool.js`:

```js
class ObjectPool {
  constructor(factory, capacity) { /* pre-creates `capacity` objects */ }
  acquire()  // pops from the free stack, O(1); returns null when exhausted
  release(o) // pushes back, O(1); guarded against double release
}
```

* **Free stack of references.** `free[]` holds the idle objects;
  `freeCount` is the stack pointer. No searching, no flags to scan.
* **Hard cap.** The pool never grows. When full, `ParticleSystem.spawn()`
  returns `null` and the emitter simply stops for that frame (`dropped` counter
  is shown in the debug overlay). Memory is therefore bounded for the entire
  session, which is what makes 30-minute runs hitch-free.
* **Reset on acquire.** `Particle.reset()` zeroes every field so stale state
  from a previous life can never leak into a new particle.
* **Dense active array + swap-remove** in `ParticleSystem` means iteration is
  cache-friendly and removal is O(1).
* **Adaptive load shedding.** `splashChance` falls as pool occupancy rises, so
  heavy rain sheds secondary splash rings first rather than primary drops.
* **Stats.** `peakInUse`, `totalAcquired`, `dropped` are exposed in the 📊 overlay.

Pre-allocated buffers outside the pool follow the same philosophy: lightning
vertices (`Float32Array`), interval scratch arrays, colour scratch arrays,
the entity sort list and the shared `env` object.

---

## 7. Rendering pipeline & art

Back → front each frame:

1. Sky gradient (season palette, greyed by storm `darkness`, cooled by `cold`),
   sun + radial glow, procedural clouds (count ∝ cloud cover, drifting with wind).
2. Far mountains, horizon haze, near hills, horizon tree-line — three parallax
   layers scrolling at different speeds (value-noise profiles, seamless).
3. Ground gradient, dirt patches, snow cover, water hole (shimmer), puddles,
   mid-ground grass tufts (wind-swayed quadratic curves).
4. Depth-sorted entities: acacia trees, animals, tornado.
5. Foreground grass, particles, lightning bolt.
6. `multiply` darkening, lightning flash, vignette, mood bubbles.

All animals are hand-drawn paths: two-segment animated legs with diagonal gait,
bobbing bodies, swinging tails, blinking eyes, lion manes with layered tufts,
elephant ear flaps and tapered bezier trunks, leopard rosettes generated once
per animal inside the body ellipse.

---

## 8. Responsive / embedded behaviour

* Canvas fills `#app` (fixed inset 0) at `devicePixelRatio` (capped at 2);
  `ResizeObserver` + `resize` relayout everything. Animal X positions are
  rescaled proportionally so nothing jumps.
* Ground lanes stop above the control bar (`groundBottom`), so animals are
  never hidden behind the UI.
* Breakpoints: ≤720 px → icon-only weather buttons; ≤520 px or ≤330 px tall →
  32 px bar, 26 px buttons, one-line HUD; ≤400 × 260 px → utility buttons and
  countdown hidden. At **320 × 200** the bar is 32 px with seven 24 px
  tap targets, the HUD is a single 10 px line, and ~170 px of scene remains.

## 9. Verification

A headless harness (Node `vm` + a stub Canvas proxy) ran the real code for
18 000 frames at 60 fps-equivalent through all six weathers, both seasons and
four viewport sizes (1280×800, 320×200, 1920×1080, 600×400), asserting:
no exceptions, no non-finite values reaching the canvas, `pool.inUse ===
active.length` every frame, pool never exhausted (peak 1 733 / 2 600), and
**zero** lightning/animal overlaps across all strikes plus 2 000 randomized
`findSafeX` trials (including the "fully blocked → null" case).

## 10. Assets

None. Every shape, cloud, tree, animal and particle is procedural; UI icons are
system emoji.
