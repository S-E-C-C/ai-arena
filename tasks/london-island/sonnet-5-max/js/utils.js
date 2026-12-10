// Shared namespace for all modules (classic scripts, no bundler/module loader required).
// THREE itself is injected at runtime (see main.js) once it has been fetched from the CDN,
// so none of these helpers may touch `THREE` at parse time - only inside functions that
// receive it as an argument.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  // The CDN loader (main.js) can land on either a modern Three.js (colorSpace API) or
  // an older one kept as a fallback (encoding API) - this keeps every generated texture
  // correct under either, without the rest of the codebase needing to care.
  function markAsColorTexture(THREE, tex) {
    if ("SRGBColorSpace" in THREE) tex.colorSpace = THREE.SRGBColorSpace;
    else if ("sRGBEncoding" in THREE) tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  LDN.clamp = function (v, min, max) {
    return v < min ? min : v > max ? max : v;
  };

  LDN.lerp = function (a, b, t) {
    return a + (b - a) * t;
  };

  // Smooth 0->1 ease across [edge0, edge1].
  LDN.smoothstep = function (edge0, edge1, x) {
    var t = LDN.clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  LDN.randRange = function (min, max) {
    return min + Math.random() * (max - min);
  };

  // Deterministic PRNG (mulberry32) so decorative scatter layouts are stable across reloads.
  LDN.makeRng = function (seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // Weighted blend of up to N colors (array of THREE.Color) using weights array (same length).
  // Writes the result into `out` to avoid per-frame allocation.
  LDN.blendColors = function (out, colors, weights) {
    var r = 0, g = 0, b = 0;
    for (var i = 0; i < colors.length; i++) {
      var w = weights[i];
      if (w <= 0) continue;
      r += colors[i].r * w;
      g += colors[i].g * w;
      b += colors[i].b * w;
    }
    out.setRGB(r, g, b);
    return out;
  };

  // --- Procedural textures (no external image assets needed) ---

  // Small 4-step gradient strip used as the `gradientMap` for MeshToonMaterial,
  // producing a crisp cel-shaded banding look.
  LDN.makeToonGradientTexture = function (THREE) {
    var canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 1;
    var ctx = canvas.getContext("2d");
    var shades = [70, 130, 190, 255];
    for (var i = 0; i < shades.length; i++) {
      ctx.fillStyle = "rgb(" + shades[i] + "," + shades[i] + "," + shades[i] + ")";
      ctx.fillRect(i, 0, 1, 1);
    }
    var tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    return tex;
  };

  // Soft radial disc - used for glow halos, sparkle and pollen sprites.
  LDN.makeDiscTexture = function (THREE, rgb, feather) {
    rgb = rgb || "255,255,255";
    feather = feather === undefined ? 0.2 : feather;
    var size = 64;
    var canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    var ctx = canvas.getContext("2d");
    var grd = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grd.addColorStop(0, "rgba(" + rgb + ",1)");
    grd.addColorStop(feather, "rgba(" + rgb + ",0.85)");
    grd.addColorStop(1, "rgba(" + rgb + ",0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, size, size);
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return markAsColorTexture(THREE, tex);
  };

  // Soft six-ray snowflake sprite.
  LDN.makeSnowflakeTexture = function (THREE) {
    var size = 64;
    var canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    var ctx = canvas.getContext("2d");
    var cx = size / 2, cy = size / 2;
    var grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
    grd.addColorStop(0, "rgba(255,255,255,1)");
    grd.addColorStop(0.5, "rgba(255,255,255,0.85)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = 2;
    for (var i = 0; i < 3; i++) {
      var ang = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(ang) * size * 0.3, cy - Math.sin(ang) * size * 0.3);
      ctx.lineTo(cx + Math.cos(ang) * size * 0.3, cy + Math.sin(ang) * size * 0.3);
      ctx.stroke();
    }
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return markAsColorTexture(THREE, tex);
  };

  // White leaf silhouette alpha-mask (tinted per-instance via material/vertex color).
  LDN.makeLeafTexture = function (THREE) {
    var size = 64;
    var canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    var ctx = canvas.getContext("2d");
    ctx.translate(size / 2, size / 2);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.42);
    ctx.quadraticCurveTo(size * 0.4, -size * 0.08, 0, size * 0.42);
    ctx.quadraticCurveTo(-size * 0.4, -size * 0.08, 0, -size * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(60,30,10,0.35)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.36);
    ctx.lineTo(0, size * 0.36);
    ctx.stroke();
    var tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return markAsColorTexture(THREE, tex);
  };

  // Classic cheap "inverted hull" toon outline: a slightly bigger back-face copy
  // of the same geometry, added as a child so it automatically follows the mesh.
  LDN.addToonOutline = function (THREE, mesh, scale, color) {
    scale = scale || 1.06;
    color = color === undefined ? 0x14110f : color;
    var mat = new THREE.MeshBasicMaterial({ color: color, side: THREE.BackSide, fog: true });
    var outline = new THREE.Mesh(mesh.geometry, mat);
    outline.scale.setScalar(scale);
    outline.renderOrder = -1;
    outline.castShadow = false;
    outline.receiveShadow = false;
    mesh.add(outline);
    return outline;
  };

  // Perturbs the radius of cylinder/cone vertices to turn a clean primitive into a
  // hand-carved rock/terrain silhouette. Uses periodic sine harmonics of the vertex
  // angle (rather than per-vertex random noise) so the result is seam-safe: the
  // duplicated UV seam column of a CylinderGeometry sits at angle 0 and 2*PI, which
  // are the same input to sin()/cos(), so both sides of the seam move identically
  // and the mesh never cracks open there.
  LDN.jitterRadial = function (geometry, amount, seed) {
    seed = seed || 1;
    var pos = geometry.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      var r = Math.sqrt(x * x + z * z);
      if (r < 1e-4) continue; // leave pole vertices untouched
      var angle = Math.atan2(z, x);
      var n =
        Math.sin(angle * 3 + seed) * 0.5 +
        Math.sin(angle * 5 + y * 0.7 + seed * 2.1) * 0.3 +
        Math.sin(angle * 8 - y * 0.4 + seed * 3.7) * 0.2;
      var factor = 1 + n * amount;
      pos.setXYZ(i, x * factor, y, z * factor);
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
    return geometry;
  };
})(window.LDN);
