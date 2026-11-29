# Savannah — a living landscape

Open `index.html` in a modern browser; no server, build step, backend, or dependencies are required. Select one of the six weather conditions and use the season button to switch between dry and wet seasons. Seasons also alternate every 60 seconds. Keyboard shortcuts: **1–6** select weather, **S** switches season.

## Design

Canvas 2D keeps the landscape, wildlife, atmosphere and hundreds of moving particles in one coordinated drawing surface, while ordinary HTML buttons remain accessible and easy to use at small sizes. The landscape, animals and effects are original vector drawings made with Canvas; no sprite assets are used. The optional Google Fonts stylesheet falls back to local serif and sans-serif fonts when offline.

The scene uses layered hills, a winding track, trees, drifting clouds and moving grasses. Lions move slowly and pause together in the landscape; elephants have a slower herd pace and occasionally raise their trunks to drink; faster, solitary leopards occasionally climb. All enter from the left and wrap back after leaving the right. Wet weather and the wet season change speed and activity, while storms cause quicker movement; the dry season uses a slower, more cohesive herd pace. Season colors interpolate smoothly without resetting animals. Snow is intentionally available in both seasons as a playful, rare-weather option.

## Weather, safety and performance

`WeatherManager` owns a single active weather type. It clears existing weather particles on each change. Rain builds shallow puddles that gradually evaporate; tornado debris comes from the same pool. A tornado moves slowly toward the nearest animal on each update, without taking control of the animal.

For lightning, the system samples candidate horizontal positions across the scene and excludes every position within 110 world units of every animal's current location. This margin exceeds the drawn animal bodies, the bolt's horizontal zigzag, and their possible movement during the brief flash. If no safe candidate exists, the strike is skipped. The bolt ends above the animals' ground level as an additional separation.

`ParticleSystem` preallocates 550 reusable particle records. Spawning searches for an inactive slot, updates reuse existing records, and expiration or weather changes return them to the pool. There are no per-particle timers or event listeners; the fixed pool bounds memory and rendering work during repeated changes. A single `requestAnimationFrame` loop uses clamped delta time, and canvas resolution is capped at device pixel ratio 2. Resizing only changes the backing canvas; simulation coordinates and animal positions persist.
