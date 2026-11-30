/* ==========================================================================
 * lamprig.js — LampRig: one switchboard for every "light that turns on at
 * dusk" in the scene (emissive materials, bulb colours and PointLights).
 *
 * DayNightCycle computes a single scalar `lampLevel` (0 = off, 1 = fully lit)
 * and calls rig.setLevel(level). Landmarks only *register* their materials /
 * lights here, they never need to know about the clock.
 * ======================================================================== */
(function () {
  'use strict';
  const LI = window.LI, U = LI.Utils;

  class LampRig {
    constructor() {
      this.glows = [];   // {mat, max, min}  emissive toon materials
      this.bulbs = [];   // {mat, off, on}   unlit bulb materials (colour swap)
      this.lights = [];  // PointLights (userData.max = full intensity)
      this.level = -1;
    }

    /** Toon material whose emissiveIntensity follows the lamp level. */
    glow(baseColor, emissiveColor, maxIntensity, minLevel) {
      const mat = U.toon(baseColor, { emissive: emissiveColor, emissiveIntensity: 0 });
      this.glows.push({ mat: mat, max: maxIntensity, min: minLevel || 0 });
      return mat;
    }

    /** Unlit bulb: colour cross-fades from a dull "off" tone to a bright "on" tone. */
    bulb(offHex, onHex) {
      const mat = new THREE.MeshBasicMaterial({ color: offHex });
      this.bulbs.push({ mat: mat, off: new THREE.Color(offHex), on: new THREE.Color(onHex) });
      return mat;
    }

    /** PointLight whose intensity is driven by the lamp level. */
    light(color, maxIntensity, distance) {
      const l = new THREE.PointLight(color, 0, distance, 2);
      l.userData.max = maxIntensity;
      this.lights.push(l);
      return l;
    }

    setLevel(v) {
      if (Math.abs(v - this.level) < 0.002) return; // nothing to do while fully on / off
      this.level = v;
      for (let i = 0; i < this.glows.length; i++) {
        const g = this.glows[i];
        g.mat.emissiveIntensity = g.max * (g.min + (1 - g.min) * v);
      }
      for (let i = 0; i < this.bulbs.length; i++) {
        const b = this.bulbs[i];
        b.mat.color.copy(b.off).lerp(b.on, v);
      }
      for (let i = 0; i < this.lights.length; i++) {
        this.lights[i].intensity = this.lights[i].userData.max * v;
      }
    }
  }

  LI.LampRig = LampRig;
})();
