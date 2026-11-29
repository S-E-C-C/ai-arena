# Orbit Atlas · Tokyo Island

A procedural autumn diorama featuring Tokyo Tower, Mount Fuji, a torii gate, and a small hillside shrine. A footbridge crosses the stream above the island’s waterfall.

## Open the diorama

Open **index.html** directly in a browser with WebGL 2 enabled. Keep the HTML, CSS, and JavaScript files together. All geometry, materials, icons, and audio are generated locally. The page works offline and needs no build step or server.

The included **three.js** contains Three.js **r183 (0.183.0)** under its MIT license. It exposes the library as a classic browser script so local-file previews can load it. The license is included in the file. **main.js** builds the scene and controls, and **style.css** handles the responsive layout.

## Explore

| Control | Action |
| --- | --- |
| Drag horizontally with a mouse or finger | Orbit the island |
| Left / right arrow | Rotate the camera |
| Plus / minus or mouse wheel | Zoom |
| Landmark name | Focus that landmark and show its label. Select again to return |
| Reset view or R | Restore the initial framing |
| Pause / play or Space | Freeze or resume the sky clock while the world keeps moving |
| Speed button or S | Cycle through 1×, 2×, 4×, and 0.5× |
| Day, Dusk, Night, Dawn | Jump to the selected lighting phase |
| Speaker | Enable or mute the synthesized wind and sustained tones |
| Fullscreen | Expand the view when permitted by the browser or embedding page |

## Geometry and lighting

The scene uses a Three.js WebGLRenderer and an orthographic camera. Island builds irregular basalt rings, a grass cap, a stream, and a ribbon waterfall. TokyoTower constructs tapered four-sided lattice sections, observation decks, and an antenna. Landmark builds the mountain, torii, and shrine. Flat-shaded vertex colors distinguish basalt facets, snow, layered roof tiles, and maple canopies. Seeded variation keeps the composition consistent when reopened.

DayNightCycle advances a normalized phase by elapsed seconds multiplied by playback speed and divided by **15**. At the default speed, day, dusk, night, and dawn occur at 0, 3.75, 7.5, and 11.25 seconds, with daylight returning at 15 seconds. The opening view starts shortly after the day keyframe.

A cubic smoothstep interpolates sky and fog colors, hemisphere illumination, and directional light color and intensity. The sun and moon follow opposing arcs. A second smoothstep envelope introduces warm unlit window colors, a tower point light, and lantern halos at dusk. These fade before the dawn keyframe. A low-pass filter also shifts the wind’s tone across the cycle.

## Animation and rendering cost

- A single requestAnimationFrame loop advances the clock, island bobbing, clouds, camera easing, and falling leaves using elapsed time. Physics steps are capped after stalls. The sky clock uses the full elapsed time.
- MapleLeafSystem draws **100 leaves in one instanced draw**. Each uses the same folded, seven-lobed mesh, with individual color, size, spin, depth, and fall speed. Sine waves add lateral drift and tumbling. Leaves crossing the lower boundary return to the top of the existing pool.
- The island’s static meshes are baked into three shared geometry batches for opaque surfaces, water, and illuminated details. Reused primitive geometry and a shared transform object keep allocation costs low. Detached rocks and architecture move together as children of the island.
- A single radial texture supplies the sun halo and lantern glow. All textures are generated in memory. There are no external texture sources.
- Device pixel ratio is capped at 1.8. The animation frame loop suspends while the document is hidden. The footer samples rendered FPS periodically.

## Camera and embedding

OrbitView captures pointer input on the canvas. Horizontal movement adjusts the target azimuth. Exponential easing approaches that angle independently of frame rate, leaving the other animations active throughout a drag. Landmark focus smoothly shifts the orbit center, zoom, and heading.

A ResizeObserver recalculates the renderer size and orthographic frustum for the available scene area. At **320 × 200**, the landmark list and secondary readouts collapse. Compact playback and phase controls sit below the canvas, and zoom and reset remain at its edge. Touch gestures are captured only on the canvas.
