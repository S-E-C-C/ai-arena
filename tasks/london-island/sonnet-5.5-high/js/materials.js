/* ==========================================================================
 * materials.js — the shared toon material palette.
 * Season-dependent materials (ground, foliage, roof, road, water ...) are
 * re-coloured every frame by Island.applySeason() from WeatherSystem params,
 * which is why they are created once and shared by every mesh.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;

  LI.createMaterials = function (rig) {
    const T = U.toon;
    const M = {};
    const rnd = U.rng(11);

    // ---- stone / metal / paint -------------------------------------------
    M.stone = T(0xe7c98f);
    M.stoneDark = T(0xc7a265);
    M.stoneGrey = T(0xd4cfc0);
    M.stoneGreyDark = T(0xa9a393);
    M.gold = T(0xffc83d, { emissive: 0x7a5200, emissiveIntensity: 0.4 });
    M.roof = T(0x4b7280);                       // seasonal (snow in winter)
    M.red = T(0xdc2f2f);
    M.redDark = T(0x9d1c22);
    M.black = T(0x2b2b36);
    M.white = T(0xf6f6f6);
    M.blue = T(0x2f7fd0);
    M.blueDark = T(0x1d4f94);
    M.steel = T(0xf2f5fa);
    M.wood = T(0x9a6a3c);
    M.trunk = T(0x7a4e2d);

    // ---- things that light up at dusk ---------------------------------------
    M.glass = rig.glow(0xa9cde6, 0xffc261, 1.6);
    M.clockFace = rig.glow(0xfff6dc, 0xffe49a, 1.2);
    M.belfry = rig.glow(0x4a3a2a, 0xff9a3c, 1.1);
    M.cabin = rig.glow(0xf4f8ff, 0x66a8ff, 1.3);
    M.ledRim = rig.glow(0xf4f6fa, 0x4fa0ff, 1.1);
    M.bridgeGlow = rig.glow(0xdfe9f5, 0x66b8ff, 1.4);
    M.headlight = rig.glow(0xfff2c0, 0xffe08a, 1.8);
    M.lampBulb = rig.bulb(0xc8ccd2, 0xffe29a);
    M.crystal = rig.glow(0x6fe0ff, 0x35c4ff, 1.0, 0.45); // always faintly glowing

    // ---- terrain ----------------------------------------------------------
    // Mottled grass texture (white base with soft blotches, tinted by material colour)
    const gc = U.canvas(256, 256), g = gc.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 280; i++) {
      g.fillStyle = rnd() < 0.55 ? 'rgba(0,70,0,0.08)' : 'rgba(255,255,210,0.10)';
      g.beginPath();
      g.arc(rnd() * 256, rnd() * 256, 6 + rnd() * 22, 0, Math.PI * 2);
      g.fill();
    }
    const gt = new THREE.CanvasTexture(gc);
    gt.wrapS = gt.wrapT = THREE.RepeatWrapping;
    M.ground = T(0x74c955, { map: gt });         // seasonal
    M.grassSide = T(0x5fae44);                    // seasonal (derived from ground)
    M.soil = T(0x8a5a3a);
    M.rock = T(0xffffff, { vertexColors: true, side: THREE.DoubleSide });
    M.rockFlat = T(0x8f808a);
    M.road = T(0x5f6676);                         // seasonal
    M.roadLine = T(0xf3ead0);
    M.plaza = T(0xd9ceb4);
    M.bank = T(0xd2c8b0);                         // river embankment, seasonal-ish

    // ---- trees ------------------------------------------------------------
    M.foliageA = T(0x93d96b);                     // seasonal (pines / round trees)
    M.foliageB = T(0xffa9cf);                     // seasonal (blossom / maple)

    // ---- water: tileable ripple texture, tinted by season -----------------
    const wc = U.canvas(256, 128), w = wc.getContext('2d');
    w.fillStyle = '#d4eaff';
    w.fillRect(0, 0, 256, 128);
    w.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      const x = rnd() * 256, y = rnd() * 128, len = 18 + rnd() * 30;
      const bright = rnd() < 0.6;
      w.strokeStyle = bright ? 'rgba(255,255,255,0.85)' : 'rgba(110,165,225,0.35)';
      w.lineWidth = 1.5 + rnd() * 2.5;
      for (let o = -256; o <= 256; o += 256) {   // draw wrapped copies so the tile has no seam
        w.beginPath();
        w.moveTo(x + o, y);
        w.quadraticCurveTo(x + o + len * 0.5, y - 6, x + o + len, y);
        w.stroke();
      }
    }
    const wt = new THREE.CanvasTexture(wc);
    wt.wrapS = wt.wrapT = THREE.RepeatWrapping;
    wt.repeat.set(7, 1);
    M.water = T(0x35a7f5, { map: wt, emissive: 0x0a2a50, emissiveIntensity: 0.22 });

    return M;
  };
})();
