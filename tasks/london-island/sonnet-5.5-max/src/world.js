/* ==========================================================================
 * world.js — single source of truth for WHERE things are on the island.
 * (pure data + 2-D maths, no Three.js: every module imports its anchors from
 *  here, and the collision registry keeps random props off the landmarks)
 *
 * Top-down convention: +x = right on screen, +z = towards the default camera.
 * Rotation `ry` is a three.js rotation.y: local +x -> (cos ry, -sin ry),
 *                                          local +z -> (sin ry,  cos ry).
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = (root.LondonIsland = root.LondonIsland || {});
  const core = NS.core;

  const W = {};

  /* ---- hero buildings ---------------------------------------------------- */
  W.bigBen = { x: 0.0, z: -1.0, half: 1.55 };
  // Composition (default camera, +z towards the viewer):   London Eye (left)  ·  Big Ben (centre)  ·  palace + Tower Bridge (right)
  W.palace = { x: 7.0, z: -4.4, hw: 6.0, hd: 1.75 };             // Palace of Westminster (long, low), runs right from Big Ben's plinth
  W.victoria = { x: 12.6, z: -4.4 };                             // Victoria Tower at its far (right-hand) end

  /* ---- water --------------------------------------------------------------- */
  W.lake = { x: -11.3, z: 4.9, rx: 3.0, rz: 2.5 };
  W.riverCtrl = [
    [-9.0, 5.3, 3.0], [-6.0, 6.2, 3.4], [-2.6, 6.6, 3.8], [1.0, 6.0, 4.2],
    [4.2, 6.4, 5.2], [7.2, 8.4, 6.2], [9.6, 11.4, 5.4], [11.2, 14.4, 4.8],
  ];
  W.river = new core.RiverPath(W.riverCtrl, 0.2);

  /* ---- Tower Bridge: centred on the river, axis perpendicular to the flow ---- */
  (function () {
    const sb = W.river.nearestS(5.7, 7.3);
    const o = W.river.at(sb);
    let ax = o.tz, az = -o.tx;                     // perpendicular to the flow
    if (az > 0) { ax = -ax; az = -az; }            // make the +axis point to the back of the island
    W.bridge = { x: o.x, z: o.z, s: sb, axisX: ax, axisZ: az, ry: Math.atan2(-az, ax), half: 8.1, riverW: o.w };   // half = abutment blocks at +-7.1 plus their width
  })();

  /* ---- London Eye: wheel faces the front-left (towards the default camera) -- */
  W.eye = { x: -8.7, z: -3.3, ry: Math.atan2(0.38, 0.93), R: 4.6, H: 5.5 };

  /* ---- embankment road (the red bus shuttles along it) --------------------- */
  W.roadCtrl = [[-10.6, 0.5, 1.7], [-5.0, 1.9, 1.7], [2.2, 2.9, 1.7], [6.4, 2.1, 1.7], [9.0, 1.0, 1.7]];
  W.road = new core.RiverPath(W.roadCtrl, 0.3);

  /* ---- skyline (Shard + Gherkin) at the back --------------------------------- */
  W.shard = { x: 4.8, z: -11.2 };
  W.gherkin = { x: -2.6, z: -11.8 };

  /** Build the collision registry used to scatter trees / houses / props. */
  W.makeLayout = function () {
    const L = new core.Layout();
    const e = W.eye;
    const c = Math.cos(e.ry), s = Math.sin(e.ry);
    L.rect(W.bigBen.x, W.bigBen.z, W.bigBen.half + 1.2, W.bigBen.half + 1.2, 0, 'ben');
    L.rect(W.palace.x, W.palace.z, W.palace.hw + 0.6, W.palace.hd + 0.8, 0, 'palace');
    L.circle(W.victoria.x, W.victoria.z, 2.2, 'palace');
    L.circle(W.lake.x, W.lake.z, 3.7, 'lake');
    L.path(W.river, 1.1, 'river');
    L.path(W.road, 0.6, 'road');
    // Eye: wheel slab + A-frame footprint behind it (local -z)
    L.rect(e.x, e.z, e.R + 0.9, 1.0, e.ry, 'eye');
    L.rect(e.x - s * 3.7, e.z - c * 3.7, 3.6, 2.0, e.ry, 'eye');
    // Bridge: long axis rectangle
    const b = W.bridge;
    L.rect(b.x, b.z, b.half + 0.8, 1.9, b.ry, 'bridge');
    L.circle(W.shard.x, W.shard.z, 1.9, 'sky');
    L.circle(W.gherkin.x, W.gherkin.z, 1.8, 'sky');
    return L;
  };

  NS.world = W;
})(typeof window !== 'undefined' ? window : globalThis);
