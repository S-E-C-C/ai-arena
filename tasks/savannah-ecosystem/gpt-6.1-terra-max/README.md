# The Savannah — A living landscape

A small, self-contained African savannah made with HTML, CSS, and the Canvas 2D API. All scenery, animals, and effects are drawn with original vector shapes; there are no external images, fonts, libraries, services, or build steps.

## Run it

Open `index.html` directly in a modern browser. No server or internet connection is required. Choose one of the six weather conditions below the landscape, or press **1–6**. Select the season control or press **S** to switch between dry and wet seasons. Seasons also change automatically every 60 seconds. Press **D** to show or hide the FPS and particle-count overlay.

Snow is a rare, manually selectable dry-season condition. In the wet season the snow control is unavailable; if the season changes while it is snowing, the weather changes to rain. The current animals keep their positions and continue their existing actions when the weather or season changes.

## Design and architecture

Canvas is a good fit for a scene with many independently animated shapes: the whole landscape can be drawn in a single, predictable frame without creating or updating hundreds of DOM elements. `requestAnimationFrame` drives one loop, and its delta time controls movement, animation, particle lifetimes, and transitions. The simulation delta is capped after a tab has been inactive so it cannot jump through the scene; the season clock uses elapsed wall time so its 60-second cycle still advances. The canvas responds to its container and limits device pixel ratio to 2 for a balance of sharpness and performance. A compact layout preserves all the controls in a 320 × 200 iframe.

`SeasonManager`, `WeatherManager`, `ParticlePool`, and `Landscape` each own one part of the simulation. `Lion`, `Elephant`, and `Leopard` extend a shared `Animal` class. Background hills, drifting clouds, acacias, a waterhole, moving grass, and foreground details are painted in layers. Season colors and weather darkness are eased toward their targets instead of changing abruptly.

## Wildlife and seasons

Two lions travel as a loose pride, alternating between walking, slow patrol, and short rests. Two larger elephants form a slow herd and periodically lower or raise their trunks to drink or trumpet. The two leopards move independently, stalk and dash more quickly, and occasionally climb vertically when close to an acacia. Every animal travels from left to right and re-enters at the left after crossing the right edge.

The dry season slows movement and strengthens the spacing correction that keeps the pride and herd together. The wet season shifts the landscape toward cooler greens, increases walking speed and elephant activity, and enlarges the waterhole. Rain, heavy rain, snow, thunderstorms, and tornadoes apply different movement multipliers. Each animal keeps a small state and timer, so a weather or season change does not recreate or reposition it.

## Particles and performance

A fixed pool of 650 reusable objects handles rain, snow, splashes, and airborne tornado debris. Spawning takes an object from the free stack; expiry swaps it out of the active array and returns it to the stack in constant time. Switching weather immediately returns all active particles to the pool, resets the emission accumulator, and clears any lightning. Emission is capped per frame, and the fixed pool puts a hard ceiling on memory use. Rain also gradually fills puddles, which slowly dry afterward. Scenery details are generated once using a seeded random generator; no DOM nodes or growing history are created per frame.

## Lightning and tornado behavior

For each lightning strike, the system projects every animal's current horizontal bounds onto the whole height of the screen. Each interval is expanded to account for the zigzag and glow of the bolt. The intervals are sorted and subtracted from the visible width, and the strike is chosen from the remaining safe space. If there is no safe space, no bolt is drawn. While a bolt is visible, its position is checked against all current animal positions on every frame and it is removed before any overlap can occur.

The tornado finds the nearest visible animal each frame and moves toward it at a bounded, deliberately slow speed. Its funnel and pooled debris are visual effects; changing the forecast does not teleport or reset wildlife.
