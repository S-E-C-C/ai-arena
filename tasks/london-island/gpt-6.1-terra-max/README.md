# Little London

A small floating London, built from procedural geometry with native HTML, CSS and Three.js. Big Ben, the London Eye and Tower Bridge share an island with the Thames, a red bus, a telephone box, trees and clouds.

## Run it

Open `index.html` directly in a modern browser with WebGL enabled. An internet connection is needed to load Three.js and the optional Google Fonts; the page uses system font fallbacks if the fonts cannot be loaded. There is no backend or build step. A static server may also be used, but is not required.

Three.js **0.158.0** is loaded as a classic script from jsDelivr in `index.html`, so the page also works from a `file://` URL. All models, particle shapes and the soft mist texture are generated in code; there are no external image textures. The optional typefaces are DM Sans and Playfair Display from Google Fonts.

## Explore

- Drag horizontally with a mouse or touch to orbit the island. Focus the scene and use the left and right arrow keys as an alternative. The circular arrow resets the view.
- Select any of the four season buttons to visit it immediately. The weather and foliage blend into the selected season, and the automatic cycle continues from there.
- Select the sun/moon button to smoothly advance the time of day by half a cycle.
- On small screens the season names and descriptive copy collapse into compact controls so the scene and its controls remain visible.

## Time, weather and lighting

The sun completes one orbit every **15 seconds** of real elapsed time. A set of day, sunset, night and dawn colour keys is interpolated with smoothstep. Ambient and directional light, the sky and fog follow the cycle. The clock faces and windows, wheel and bridge materials gain emissive light as dusk begins and fade out before dawn. The sun and moon move on opposite sides of the same orbit. The time button smoothly adds a 7.5-second offset rather than abruptly replacing the lighting.

A season lasts **18 seconds**, making a full year 72 seconds. During the last four seconds of each season, smoothstep blends its target weights into the next season; a short exponential follow also keeps manual changes soft. The same weights blend the grass, trees and water, spring mist, autumn leaves, winter snow and snow caps. Summer adds warmer, stronger sunlight. The floating island, water glints, clouds and London Eye animate independently of the weather.

## Performance and implementation

`requestAnimationFrame` drives the scene. The solar clock uses real elapsed time, while particle movement uses a capped delta time so returning to a suspended tab does not cause a large physics jump. Autumn uses a fixed pool of 140 instanced leaf meshes, each with sway, spin and its own fall speed. Winter uses a fixed pool of 280 instanced snowflakes. Particles wrap back to the top and their existing instance matrices are reused; no meshes are created during a weather transition. Hidden pools are not updated.

Geometry and materials are shared where practical, flowers are instanced, pixel ratio is capped at 1.5, and one directional shadow map is used. An orthographic camera is resized to retain the island in narrow viewports. Pointer events update a target horizontal orbit angle; a damped interpolation moves the camera while the animation continues. There are no animation timers or objects created on repeated interactions.
