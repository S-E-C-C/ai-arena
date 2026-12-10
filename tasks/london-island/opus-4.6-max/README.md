# Floating London Island - Four Seasons Weather

A 3D cartoon-style floating island featuring London landmarks (Big Ben, London Eye, Tower Bridge) with a dynamic four-season weather system and day/night cycle, built with Three.js.

## How to Run

Requires a local HTTP server (ES modules need proper CORS headers):

```bash
# Python
python3 -m http.server 8000

# Node.js
npx serve .

# VS Code
# Use the "Live Server" extension
```

Then open `http://localhost:8000` in a modern browser.

## Three.js Version

- **Version**: 0.160.0
- **Import method**: ES module via `<script type="importmap">` referencing jsdelivr CDN
- **Controls**: OrbitControls from `three/addons/controls/OrbitControls.js`

## Day/Night Cycle (15-second period)

The cycle is driven by a normalised time value `t` (0-1) that advances by `dt / 15` each frame.

| Time range | Phase | Visual |
|---|---|---|
| 0.00 - 0.15 | Day | Sun high, bright sky, full ambient light |
| 0.15 - 0.35 | Dusk | Sun descends, warm orange sky, building lights fade on |
| 0.35 - 0.65 | Night | Moon visible, dark sky, building PointLights at full |
| 0.65 - 0.85 | Dawn | Sun rises, pink/gold sky, lights fade off |
| 0.85 - 1.00 | Day | Back to full daylight |

**Sun/Moon orbit**: Both follow circular orbits (radius 55) in the XY plane. The sun position is `(sin(angle)*R, cos(angle)*R, 0)` where `angle = t * 2PI`. The moon is diametrically opposite.

**Light controls**: Building PointLights use `smoothstep(5, -5, sunY)` to smoothly turn on as the sun drops below `y=5` and off as it rises above.

**Sky color**: Each season has its own 4-color palette (day/dusk/night/dawn). The `skyColorAt()` function performs piecewise linear interpolation between these key colours based on time-of-day. During season transitions, two palettes are blended by the transition factor.

## Four Seasons (30 seconds each)

Each season lasts 30 seconds with a 5-second crossfade at the end.

| Season | Weather effect | Implementation |
|---|---|---|
| Spring | Soft mist patches | 12 transparent PlaneGeometry sprites with radial-gradient canvas textures, drifting horizontally + gentle bob. FogExp2 density increased. |
| Summer | Golden dust motes | 100-particle Points system floating upward with sine-wave drift. Brighter sunlight, reduced fog. |
| Autumn | Falling maple leaves | 250-instance InstancedMesh (PlaneGeometry). Per-instance colour from 5-colour palette. Physics: gravity + sinusoidal horizontal sway + 3-axis rotation. |
| Winter | Snowfall | 400-particle Points system. Gentle downward velocity with sinusoidal horizontal drift. |

**Season transition**: During the last 5 seconds of each season, the outgoing effect's material opacity fades from 1 to 0, while the incoming effect fades from 0 to 1. Fog density and sky palette are also interpolated.

## Particle System and Performance

- **Object pool / recycling**: All particle systems pre-allocate their full count at startup. When a particle falls below `y = -6` it is repositioned above the scene, avoiding allocation/deallocation.
- **InstancedMesh** (autumn leaves): A single draw call renders all 250 leaf instances. Per-frame update writes each instance's 4x4 matrix via a shared `Object3D` dummy, then sets `instanceMatrix.needsUpdate` once.
- **Points** (snow, dust): BufferGeometry with a single position attribute. Each frame updates the Float32Array directly and sets `needsUpdate = true` -- minimal GC pressure.
- **Sprites** (mist): Only 12 lightweight meshes; trivial overhead.
- **Delta-time capping**: `Math.min(clock.getDelta(), 0.05)` prevents large jumps when the tab is backgrounded.
- **Pixel ratio capping**: `Math.min(devicePixelRatio, 2)` limits GPU load on high-DPI screens.

## Camera Controls

- **Implementation**: Three.js OrbitControls
- **Interaction**: Left-click drag to orbit, scroll to zoom
- **Damping**: Enabled (`dampingFactor: 0.08`) for smooth inertial movement
- **Constraints**: Polar angle clamped to `[0.2, PI * 0.48]` to prevent going under the island; distance clamped to `[15, 80]`
- **Animation continuity**: The render loop runs via `requestAnimationFrame` independent of user interaction, so all animations continue during and between drags.

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `1` - `4` | Jump to Spring / Summer / Autumn / Winter |
| `Arrow Left` | Previous season |
| `Arrow Right` | Next season |

## Responsive Design

- Canvas and renderer resize on `window.resize`
- HUD uses flexbox with compact sizing; at viewport widths below 400px or heights below 260px, labels shrink and debug info hides
- Tested target: 320 x 200px iframe embed (16:10)

## External Assets

No external textures or models. All geometry is built from Three.js primitives (BoxGeometry, CylinderGeometry, SphereGeometry, TorusGeometry, ConeGeometry, etc.). Mist and sun/moon glow textures are generated at runtime via Canvas 2D radial gradients.
