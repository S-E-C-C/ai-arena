# Tokyo in the Sky

A small floating Tokyo diorama built with native HTML, CSS, and Three.js. Drag horizontally with a mouse or touch to orbit the island. Use the **1× / 3×** button or the **F** key to change the speed of the day–night cycle.

## Run

Open `index.html` directly in a modern browser, or serve the directory with any static file server. No build step or backend is required. An internet connection is needed for the Three.js CDN and optional Google Fonts; the scene itself uses generated geometry and no external textures.

## Implementation

- Three.js **0.160.1** is loaded as a classic script from jsDelivr, so the page also works when opened as a local file. Rendering uses `WebGLRenderer` with capped pixel ratio and soft shadows.
- `DayNightCycle` advances using frame delta time. A normal cycle lasts **15 seconds**; the speed control multiplies the simulation speed by three. Smoothstep interpolation blends the sky, fog, ambient hemisphere light, and directional light between art-directed day, sunset, night, and dawn stops. Sun and moon follow opposite arcs. Emissive landmark windows fade on at sunset and fade out before dawn.
- `MapleLeafSystem` uses a single `InstancedMesh` for 120 leaves. Each leaf has its own fall speed, phase, rotation and sway. Leaves are reset above the scene when they fall below it, reusing the same instance and state for the lifetime of the page. Frame delta is capped after tab suspension to prevent large jumps.
- Pointer events handle horizontal mouse, pen, and touch dragging. The camera smoothly approaches the target azimuth while animation continues. The projection and renderer resize with the viewport, including small embedded views.
- Island, tower, landmarks, clouds, and leaves are built from shared materials and simple procedural geometry. No external textures are used.
