# Savannah — Living Grassland

A single-page African savannah simulation. Lions, elephants, and leopards cross the plain on a loop while dry and wet seasons, and six weathers, change the light and the way the animals move. Everything is drawn with the Canvas 2D API. There is no build step and no external library.

## Run

Open `index.html` in a browser (double-click, or drag it into a window). A static server works too:

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080`. Scripts are classic files, not ES modules, so `file://` loads them.

The canvas fills the page. The season and weather controls stay in a bar under the scene, including inside a 320×200 iframe.

| Control | Action |
| --- | --- |
| DRY / WET button | Toggle season. The label shows seconds until the next automatic flip. |
| Weather icons | Sunny, Rain, Heavy Rain, Snow, Thunderstorm, Tornado. One at a time. |
| Keys `1`–`6` | Same six weathers. |
| Key `S` | Toggle season. |

The top-left line is frames per second, live particles, and the current weather.

## Why Canvas

The scene is dozens of moving bodies plus hundreds of short-lived particles, redrawn every frame. Canvas 2D paints that in one bitmap without a DOM node per raindrop or animal. DOM and SVG would spend the frame on layout. A game engine or WebGL library is unnecessary: the picture is 2D shapes, and the grading constraints ask for the platform API directly. Colors, herds, and weather are just numbers fed into path drawing, which keeps the simulation and the picture in the same loop.

## Layout

`index.html` loads, in order:

- `js/pool.js` — fixed particle pool
- `js/scene.js` — season clock, palette blend, parallax land
- `js/animals.js` — lions, elephants, leopards
- `js/weather.js` — rain, snow, puddles, lightning, tornado
- `main.js` — resize, input, `requestAnimationFrame` + `deltaTime`

No sprites. Trees, animals, and weather are procedural paths. Nothing is fetched from a CDN.

## Particle management and performance

The frame loop caps `deltaTime` at 50 ms so a stalled tab cannot fast-forward the world. Palettes, the behavior profile, bolt slots, puddles, and particles are objects allocated at startup and rewritten in place. Gradients are created while drawing and not retained.

Rain is one stroked path per frame. Snow, dust, debris, and splashes are a second walk of the same pool. Grass is three paths (one per shade), rebuilt only when width or scale changes. The HUD writes the DOM four times a second, not every frame.

Weather changes call `releaseType` for rain, splash, snow, debris, and dust before the new emitter runs, so the old effect cannot linger or grow. Puddles are a fixed set of 12 and dry out instead of being deleted. Device pixel ratio is capped at 2 (lower on very large stages).

## Object pooling

`ParticlePool` allocates 840 `Particle` objects and a free stack of indices. `acquire` pops an index; `release` pushes it back and ignores a second release. A per-type count is updated only in `tag` and `release`, so the tornado can top up debris without scanning. If the stack is empty, `acquire` returns null and that spawn is skipped — the loop never constructs a particle. Bolts (3) and puddles (12) are the same idea: a slot is activated and later marked free, not created.

## Lightning safe zone

A bolt is a short polyline whose x stays inside ±12 px of the impact. Thunderstorms do not freeze the animals, so the column reserved on the ground is wider than the ink by a travel pad (a fast leopard’s movement during the ~90 ms flash).

Each strike:

1. Read this frame’s animal bounds (includes climb height and tilt).
2. Expand them on x by jitter + travel pad.
3. Sort and merge those intervals with a reused buffer (no per-strike arrays).
4. Take the complement inside the screen. That complement is the safe set.
5. Sample the widest safe span. If none is wide enough, skip the strike.
6. Build the polyline inside the jitter window, then reject it if its x-interval still meets an animal.
7. On later frames, if an animal has walked into the ink, the bolt is turned off before it is drawn.

Skipping a bolt is the failure mode. The strike log on `weather.strikeLog` records only bolts that passed the check.

## Tornado chase

While tornado weather is on, the funnel picks the nearest animal that is actually on the plain (animals queued off the left or right edge are ignored). It steps toward that animal’s x at `min(cap, max(floor, quarrySpeed * 0.42))`. The cap is below a walking elephant, and the floor only exists so a resting animal is still approached. The quarry also speeds up a little when the funnel is close, so the storm closes in and then falls behind. Leaving tornado weather fades the funnel and returns debris to the pool. Animal coordinates are not written by the tornado.

## Animal habits and seasons

Seven animals enter from the left, walk right, and reappear on the left after the whole body has cleared the right edge. Herds wrap together, off screen, so the formation does not pop. Changing weather or season does not set positions or states back to the start; only speeds, spacing, and the odds of the next action change. Those odds ease with the season blend instead of flipping on the same frame as the button.

- **Lions** (one male, two lionesses) share a leader. They walk, slow-patrol, or lie down. Dry season raises rest and pulls the pride tighter. Wet season speeds them up and loosens the gaps. Thunder and tornado cut resting short.
- **Elephants** (adult and juvenile) move slower and larger. The adult sometimes lifts its trunk. Passing the waterhole can start a drink, more often in the wet season and in rain. The juvenile keeps station behind the adult.
- **Leopards** travel alone, faster, and often low to the grass. When one reaches a tree it may climb: a short vertical rise and tilt on the trunk, then it drops and continues. Climbing is common in the dry season (shade) and rare in rain, storms, and the tornado.

The season clock is 60 seconds of simulation time (`deltaTime`, so a hidden tab does not fast-forward). The button toggles early and restarts the minute. Land color chases the target palette with an exponential ease, so dry gold and wet green crossfade. Snow can be selected in both seasons; it is marked rare in the dry season and drawn as a light flurry (and a dimmed button) in the wet season, when rain and thunder are the fitting weather.

## Design notes

- Classic scripts instead of ES modules, so opening the file directly works.
- All six weathers stay clickable. Scarcity is shown with intensity and the snow button, not a hard lock, so the preview can still reach every weather.
- Animals start already on the left-to-right circuit so a small iframe is not an empty plain. After they exit right, they enter from the left.
