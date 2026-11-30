/* ==========================================================================
 * daynight.js — DayNightCycle
 *
 * Owns the 15-second day clock, asks core.solveAtmosphere() for the sun/moon
 * path, sky palette, light colours and fog for the current (phase, season mix),
 * and pushes the result into the Three.js lights, fog, shadow camera and the
 * night-time emissive bank (windows / lamps).
 *
 * Frame order (see main.js):
 *    cycle.update(dt, seasonWeights)   advance + solve  -> this.atm
 *    weather.update(...)               may tweak this.atm (rain dims the sun, ...)
 *    cycle.apply(camera)               write lights / fog / clear colour
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const THREE = root.THREE;
  const core = NS.core, Kit = NS.kit;
  const { DEG, clamp } = core;

  const PRESETS = [
    { id: 'dawn', phase: 0.012, icon: '🌅' },
    { id: 'noon', phase: 0.25, icon: '☀️' },
    { id: 'dusk', phase: 0.47, icon: '🌇' },
    { id: 'night', phase: 0.76, icon: '🌙' },
  ];

  class DayNightCycle {
    /**
     * @param {THREE.Scene} scene
     * @param {THREE.WebGLRenderer} renderer
     */
    constructor(scene, renderer) {
      this.renderer = renderer;
      this.clock = new core.DayClock();
      this.atm = core.makeAtmosphere();
      this.presetIndex = -1;
      this.lampsPrev = 0;
      this.events = { lampsOn: false, lampsOff: false };      // one-frame flags (audio chimes)

      // Sky/ground ambient (cool tinted shadows – this IS the cel-shading shadow colour)
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 0.6);
      scene.add(this.hemi);

      // Sun: the only shadow caster
      this.sun = new THREE.DirectionalLight(0xffffff, 1);
      this.sun.castShadow = true;
      const sc = this.sun.shadow.camera;
      sc.left = -27; sc.right = 27; sc.top = 27; sc.bottom = -27; sc.near = 28; sc.far = 128;   // light sits 75 u away: island spans ~42..108
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.05;
      this.sun.shadow.mapSize.set(2048, 2048);
      scene.add(this.sun, this.sun.target);

      // Moon rim light (no shadows => cheap)
      this.moon = new THREE.DirectionalLight(0xb5c8ff, 0);
      scene.add(this.moon, this.moon.target);

      // Camera-attached fill so faces stay readable from every orbit angle
      this.fill = new THREE.DirectionalLight(0xffffff, 0.15);
      scene.add(this.fill, this.fill.target);

      scene.fog = new THREE.FogExp2(0xbfe3ff, 0.01);
      this.fog = scene.fog;
      this._v = new THREE.Vector3();
    }

    /** Advance the clock and compute the atmosphere for the current season mix. */
    update(dt, seasonWeights) {
      this.clock.update(dt);
      core.solveAtmosphere(this.clock.phase, seasonWeights, this.atm);
      const L = this.atm.lamps;
      this.events.lampsOn = this.lampsPrev < 0.5 && L >= 0.5;
      this.events.lampsOff = this.lampsPrev >= 0.5 && L < 0.5;
      this.lampsPrev = L;
      return this.atm;
    }

    /** Push the (possibly weather-adjusted) atmosphere into the scene. */
    apply(camera, t) {
      const a = this.atm, r = this.renderer;

      // ---- hemisphere
      this.hemi.color.setRGB(a.hemiSky[0], a.hemiSky[1], a.hemiSky[2]);
      this.hemi.groundColor.setRGB(a.hemiGround[0], a.hemiGround[1], a.hemiGround[2]);
      this.hemi.intensity = a.hemiIntensity;

      // ---- sun: direction is lifted to >= ~14 deg so shadows never stretch to infinity;
      //      intensity (not direction) fades to zero at the horizon.
      const sd = a.sunDir;
      const ly = Math.max(sd[1], 0.24), hl = Math.hypot(sd[0], sd[2]) || 1, hs = Math.sqrt(Math.max(1 - ly * ly, 0.0001)) / hl;
      this.sun.position.set(sd[0] * hs * 75, ly * 75, sd[2] * hs * 75);
      this.sun.color.setRGB(a.sunColor[0], a.sunColor[1], a.sunColor[2]);
      this.sun.intensity = a.sunIntensity;
      // shadow map only needs refreshing while the sun actually lights the island
      r.shadowMap.autoUpdate = a.sunIntensity > 0.02;

      // ---- moon
      const md = a.moonLightDir;
      this.moon.position.set(md[0] * 75, md[1] * 75, md[2] * 75);
      this.moon.color.setRGB(a.moonColor[0], a.moonColor[1], a.moonColor[2]);
      this.moon.intensity = a.moonIntensity;

      // ---- camera fill: sits behind the camera, slightly above
      this._v.copy(camera.position).normalize();
      this.fill.position.set(this._v.x * 60, 22 + this._v.y * 20, this._v.z * 60);
      this.fill.color.setRGB(a.fillColor[0], a.fillColor[1], a.fillColor[2]);
      this.fill.intensity = a.fillIntensity;

      // ---- fog + clear colour (clear colour = fallback if the sky shader ever fails)
      this.fog.color.setRGB(a.fog[0], a.fog[1], a.fog[2]);
      this.fog.density = a.fogDensity;
      r.setClearColor(this._clear.setRGB(a.horizon[0], a.horizon[1], a.horizon[2]), 1);

      // ---- night-light bank: windows light up one group after another at dusk, go dark before dawn
      Kit.night.update(a.lamps, t);
    }

    /** Shadow quality: 0 = off, else map size. */
    setShadowSize(size) {
      if (!size) { this.sun.castShadow = false; return; }
      this.sun.castShadow = true;
      if (this.sun.shadow.mapSize.x === size) return;
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }

    /** Fast-forward to the next preset (dawn -> noon -> dusk -> night). */
    nextPreset() {
      this.presetIndex = (this.presetIndex + 1) % PRESETS.length;
      const p = PRESETS[this.presetIndex];
      this.clock.jumpTo(p.phase, 1.5);
      return p;
    }
  }
  DayNightCycle.prototype._clear = new THREE.Color();
  DayNightCycle.PRESETS = PRESETS;

  NS.DayNightCycle = DayNightCycle;
})(typeof window !== 'undefined' ? window : globalThis);
