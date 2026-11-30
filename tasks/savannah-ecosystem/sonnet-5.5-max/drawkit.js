/* ==========================================================================
 * drawkit.js  -  small vector-drawing toolbox shared by Lion / Elephant / Leopard
 *   limb()      tapered capsule (legs, trunk segments, tail pieces)
 *   ik2()       analytic two-bone inverse kinematics (hip -> knee -> foot)
 *   stepFoot()  foot trajectory of a walk cycle (stance = slide back, swing = arc forward)
 * Everything works in the animal's local space: origin = ground contact below the body centre,
 * +x = facing direction (all animals walk left -> right), y negative = up.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const PI = Math.PI;

  /** filled tapered capsule from (x1,y1) [width w1] to (x2,y2) [width w2] */
  function limb(ctx, x1, y1, x2, y2, w1, w2) {
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, a = Math.atan2(dy, dx), r1 = w1 / 2, r2 = w2 / 2;
    ctx.beginPath();
    ctx.moveTo(x1 + nx * r1, y1 + ny * r1);
    ctx.lineTo(x2 + nx * r2, y2 + ny * r2);
    ctx.arc(x2, y2, r2, a + PI / 2, a - PI / 2, true);
    ctx.lineTo(x1 - nx * r1, y1 - ny * r1);
    ctx.arc(x1, y1, r1, a - PI / 2, a - PI * 1.5, true);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Two-bone IK. Writes knee position into out.kx/ky and the (possibly clamped) foot into out.fx/fy.
   * bend = -1 puts the knee on the +x side for a leg that points downwards (knee forward), +1 backwards.
   */
  function ik2(hx, hy, fx, fy, l1, l2, bend, out) {
    let dx = fx - hx, dy = fy - hy, d = Math.hypot(dx, dy);
    const maxd = l1 + l2 - 0.01;
    if (d > maxd) { const k = maxd / d; dx *= k; dy *= k; d = maxd; }
    if (d < 0.001) { d = 0.001; dy = 0.001; }
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a)), ux = dx / d, uy = dy / d;
    out.kx = hx + ux * a - uy * h * bend;
    out.ky = hy + uy * a + ux * h * bend;
    out.fx = hx + dx; out.fy = hy + dy;
    return out;
  }

  /**
   * Walk-cycle foot target relative to the hip's ground projection.
   * phase 0..0.6 = stance (foot slides back at ground speed => no foot skating), 0.6..1 = swing (arc forward).
   */
  function stepFoot(phase, stride, lift, out) {
    const p = phase - Math.floor(phase);
    if (p < 0.6) { out.x = (0.5 - p / 0.6) * stride; out.y = 0; }
    else { const t = (p - 0.6) / 0.4, e = t * t * (3 - 2 * t); out.x = (-0.5 + e) * stride; out.y = -Math.sin(t * PI) * lift; }
    return out;
  }

  /** soft ground shadow (an ellipse that flattens when the sun is hidden) */
  function groundShadow(ctx, cx, w, h, alpha) {
    ctx.fillStyle = 'rgba(28,18,8,' + alpha.toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(cx, 1, w, h, 0, 0, SV.TAU); ctx.fill();
    ctx.fillStyle = 'rgba(28,18,8,' + (alpha * 0.7).toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(cx, 1, w * 0.72, h * 0.62, 0, 0, SV.TAU); ctx.fill();
  }

  /** mix a base [r,g,b] toward a darker/dust tone and return css (used for wet fur / dusty skin) */
  function tone(c, k, wet, dust, out) {
    // wet fur is darker & cooler, dust makes everything a little lighter and warmer
    let r = c[0] * k, g = c[1] * k, b = c[2] * k;
    r = r * (1 - wet * 0.3) * (1 + dust * 0.05) + dust * 14; g = g * (1 - wet * 0.28) + dust * 8; b = b * (1 - wet * 0.22) - dust * 4 + wet * 5;
    out[0] = r; out[1] = g; out[2] = b;
    return 'rgb(' + (SV.clamp(r, 0, 255) | 0) + ',' + (SV.clamp(g, 0, 255) | 0) + ',' + (SV.clamp(b, 0, 255) | 0) + ')';
  }

  SV.limb = limb; SV.ik2 = ik2; SV.stepFoot = stepFoot; SV.groundShadow = groundShadow; SV.tone = tone;
})(window.SV = window.SV || {});
