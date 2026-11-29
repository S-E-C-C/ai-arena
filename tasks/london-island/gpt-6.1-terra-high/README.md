# London, in the air

A small floating London, built with native HTML, CSS and Three.js. Drag horizontally (or use a touch gesture) to orbit the island. Use the season buttons to visit a season immediately; the automatic cycle continues from that selection.

## Run

Open `index.html` in a modern browser with WebGL and an internet connection. No build step or backend is required. The page also works from any static web server. Three.js **0.160.1** is loaded as a classic script from jsDelivr so it works when the HTML file is opened directly. DM Sans and Playfair Display are loaded from Google Fonts, with system fallbacks. All scene geometry and materials are procedural; no external textures are used.

## Time and weather

The four seasons advance every 24 seconds. Selecting a season resets that timer. An exponential blend eases the visual weights toward the selected season, blending sky, light, fog and precipitation. Spring has denser atmospheric fog, summer has stronger warm light, autumn has tumbling leaves, and winter has snowfall.

The sun completes one orbit every 15 seconds. Its height drives smooth day, twilight and night transitions for the sky, fog and lights; the moon follows the opposite orbit. Emissive landmark windows and clock faces brighten through sunset and fade around dawn. The island floats independently of both cycles.

## Implementation and performance

The scene is organized around `BigBen`, `LondonEye`, `TowerBridge`, `WeatherSystem`, `SeasonCycle` and `DayNightCycle`. A single `requestAnimationFrame` loop uses a capped delta time. Snow uses one preallocated points buffer; autumn leaves use a fixed-size instanced mesh. Particle positions wrap back above the island and are reused continuously, including across season changes. Geometry and materials are shared where practical, pixel ratio is capped, and shadows use one directional light. No per-frame scene objects or weather systems are created.

Pointer events provide mouse and touch dragging. Horizontal movement updates a target camera angle, which is smoothly interpolated while all other animation continues. The camera projection and interface adapt to the viewport, including small iframe previews.
