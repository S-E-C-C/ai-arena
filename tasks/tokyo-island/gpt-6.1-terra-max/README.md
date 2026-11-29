# Little Tokyo — a floating postcard

A small, autumn-coloured Tokyo floating above the clouds. The island, tower, torii, pagoda, Mount Fuji, trees, clouds and maple leaves are all made from Three.js geometry; no external models or image textures are used.

## Start

Open `index.html` directly in a WebGL-capable browser, or serve this directory with any static file server. There is no build step or backend. An internet connection is needed to load Three.js from the CDN. The page displays a message if Three.js or WebGL is unavailable.

## Controls

- Drag left or right with a mouse or touch to orbit the island. The animation continues while dragging.
- Use the circular arrow to reset the view.
- Select **TIME** to switch between normal speed and 4× speed. The `F` key does the same; the left and right arrow keys also rotate the view.
- The layout and camera framing adapt to the viewport, including a 320 × 200 embedded preview.

## Implementation

- **Three.js:** version 0.160.0, loaded as a classic script from jsDelivr in `index.html`. `main.js` uses `WebGLRenderer` and works with a `file://` entry point. Everything else is native HTML, CSS and JavaScript.
- **Day and night:** `DayNightCycle` advances a normalized phase using elapsed time. At normal speed one full turn is 15 seconds: noon, sunset, night, dawn and back to noon. Adjacent colour and light keyframes are interpolated with smoothstep; the background gradient, fog, hemisphere light, directional light and its colour change together. The sun and moon move on opposite arcs. An eased lamp envelope turns the tower, torii, pagoda and lantern materials and point lights on at sunset, then off before dawn. The optional 4× control advances this phase four times faster.
- **Leaves and performance:** `MapleLeafSystem` uses one `InstancedMesh` with 125 reusable leaf instances. Each leaf has its own fall speed, sway, spin, colour and scale; instances that fall below the scene are recycled above it. Shared primitive geometries and materials, a capped pixel ratio, one shadow-casting directional light and a fixed particle count avoid per-frame allocations of scene objects. Animation uses `requestAnimationFrame` and delta time; physics delta is capped after a suspended tab while the day clock follows elapsed time.
- **Camera:** an orthographic camera orbits a fixed target. Pointer events update the target horizontal angle, with damping for a gentle finish; mouse, touch and keyboard input all use the same camera state. A resize handler updates the orthographic frustum and renderer dimensions.

No external textures, models, audio or fonts are used.
