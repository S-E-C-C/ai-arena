/* ==========================================================================
 * SeasonSystem.js — London's four seasons as blendable parameter sets.
 *
 *   Spring  humid: heavy morning mist, drizzle showers, cherry blossom petals
 *   Summer  hot & clear: strong warm sun, saturated colours, fireflies at night
 *   Autumn  windy: maple leaves falling everywhere, golden light, leaf litter
 *   Winter  cold: snowfall, snow blanket builds up, frozen Thames, bare trees
 *
 * Blending
 *   The system keeps 4 weights (sum = 1). A transition snapshots the current
 *   weights and eases them toward the target season with a quintic
 *   smootherstep, so a new request in the middle of a transition continues
 *   smoothly from wherever the blend currently is (no pops).
 *   Every parameter (numbers and colours) is the weighted sum of the four
 *   presets, recomputed each frame into pre-allocated objects.
 *
 * Auto cycle: 30 s per season (= two full days), 5 s cross-fade.
 * Snow cover is a lagged state: it accumulates over ~6 s once winter
 * dominates and melts over ~4 s, instead of following the weights instantly.
 * ========================================================================== */
(function () {
  'use strict';
  if (!window.THREE) return;
  const LND = window.LND, U = LND.util;

  const PRESETS = [
    {
      key: 'spring', name: 'Spring', icon: '🌸', mood: 'Humid · morning mist',
      grass: 0x8bd35f, conifer: 0x4f9a5a, foliage: [0x8fd86a, 0xaee67e, 0xf7b3cf], water: 0x5cc2bf, waterDeep: 0x2f8f98, ice: 0,
      fogDensity: 0.0125, fogTint: 0xe3ecef, fogTintAmt: 0.55, sunMul: 0.9, sunTint: 0xfff4e8, hemiMul: 1.08,
      skyTint: 0xd5e5ee, skyTintAmt: 0.35, saturation: 0.94, cloudCover: 0.72, cloudTint: 0xf4f7f9,
      wind: 0.3, leafRate: 0, petalRate: 1, snowRate: 0, drizzle: 1, mist: 1, fireflies: 0.3, birds: 1, canopy: 1,
    },
    {
      key: 'summer', name: 'Summer', icon: '☀️', mood: 'Hot · clear skies',
      grass: 0x6ccb47, conifer: 0x3c8f4c, foliage: [0x4cb84a, 0x3fa548, 0x74d052], water: 0x3fcbdc, waterDeep: 0x1d92b8, ice: 0,
      fogDensity: 0.004, fogTint: 0xffe8c0, fogTintAmt: 0.3, sunMul: 1.22, sunTint: 0xffefc8, hemiMul: 1.05,
      skyTint: 0x3b9cff, skyTintAmt: 0.3, saturation: 1.18, cloudCover: 0.3, cloudTint: 0xffffff,
      wind: 0.12, leafRate: 0, petalRate: 0, snowRate: 0, drizzle: 0, mist: 0, fireflies: 1, birds: 1, canopy: 1.06,
    },
    {
      key: 'autumn', name: 'Autumn', icon: '🍁', mood: 'Windy · falling maple leaves',
      grass: 0xa7ae4e, conifer: 0x47804a, foliage: [0xf08a24, 0xd9452b, 0xf2c230], water: 0x3d93a6, waterDeep: 0x245f80, ice: 0,
      fogDensity: 0.0075, fogTint: 0xf3cf9c, fogTintAmt: 0.4, sunMul: 0.98, sunTint: 0xffd79c, hemiMul: 1.0,
      skyTint: 0xf0c48a, skyTintAmt: 0.18, saturation: 1.06, cloudCover: 0.55, cloudTint: 0xfbeee0,
      wind: 0.85, leafRate: 1, petalRate: 0, snowRate: 0, drizzle: 0.1, mist: 0.35, fireflies: 0, birds: 0.6, canopy: 0.96,
    },
    {
      key: 'winter', name: 'Winter', icon: '❄️', mood: 'Cold · snowfall',
      grass: 0x9fb08f, conifer: 0x3f6f58, foliage: [0xcbd5de, 0xbcc6d0, 0xe2e8ee], water: 0x9fd0e2, waterDeep: 0x6aa6c4, ice: 0.9,
      fogDensity: 0.0095, fogTint: 0xe6edf5, fogTintAmt: 0.5, sunMul: 0.8, sunTint: 0xe2ecff, hemiMul: 1.12,
      skyTint: 0xc8d5e6, skyTintAmt: 0.42, saturation: 0.78, cloudCover: 0.85, cloudTint: 0xdfe5ec,
      wind: 0.45, leafRate: 0, petalRate: 0, snowRate: 1, drizzle: 0, mist: 0.3, fireflies: 0, birds: 0.25, canopy: 0.58,
    },
  ];
  const COLOR_KEYS = ['grass', 'conifer', 'water', 'waterDeep', 'fogTint', 'sunTint', 'skyTint', 'cloudTint'];
  const NUM_KEYS = ['ice', 'fogDensity', 'fogTintAmt', 'sunMul', 'hemiMul', 'skyTintAmt', 'saturation', 'cloudCover', 'wind',
    'leafRate', 'petalRate', 'snowRate', 'drizzle', 'mist', 'fireflies', 'birds', 'canopy'];

  // convert hex presets to THREE.Color once
  for (const p of PRESETS) {
    for (const k of COLOR_KEYS) p[k] = new THREE.Color(p[k]);
    p.foliage = p.foliage.map((h) => new THREE.Color(h));
  }

  class SeasonSystem {
    constructor(opts) {
      opts = opts || {};
      this.presets = PRESETS;
      this.duration = opts.duration || 30; // seconds per season in auto mode
      this.autoBlend = opts.autoBlend || 5; // cross-fade length (auto)
      this.manualBlend = opts.manualBlend || 2.5; // cross-fade length (button / key)
      this.auto = true;
      this.index = opts.start || 0;
      this.timer = 0;
      this.weights = new Float32Array(4);
      this.weights[this.index] = 1;
      this.from = new Float32Array(this.weights);
      this.to = this.index;
      this.blend = 1;
      this.blendDur = 1;
      this.snowCover = this.index === 3 ? 1 : 0;
      this.params = { foliage: [new THREE.Color(), new THREE.Color(), new THREE.Color()] };
      for (const k of COLOR_KEYS) this.params[k] = new THREE.Color();
      this._mix();
    }

    get current() {
      return PRESETS[this.index];
    }
    get progress() {
      return U.clamp(this.timer / this.duration, 0, 1);
    }
    get blending() {
      return this.blend < 1;
    }

    /** Start a smooth transition from the *current* blend toward season i. */
    setSeason(i, dur) {
      i = ((i % 4) + 4) % 4;
      this.from.set(this.weights);
      this.to = i;
      this.index = i;
      this.blend = 0;
      this.blendDur = dur || this.manualBlend;
      this.timer = 0;
    }
    next() {
      this.setSeason(this.index + 1);
    }
    toggleAuto() {
      this.auto = !this.auto;
      this.timer = 0;
      return this.auto;
    }

    update(dt) {
      if (this.auto) {
        this.timer += dt;
        if (this.timer >= this.duration) this.setSeason(this.index + 1, this.autoBlend);
      }
      if (this.blend < 1) {
        this.blend = Math.min(1, this.blend + dt / this.blendDur);
        const e = U.smoother(this.blend);
        for (let i = 0; i < 4; i++) this.weights[i] = this.from[i] * (1 - e) + (i === this.to ? e : 0);
      }
      // lagged snow blanket: slow build-up, slightly faster thaw
      const target = U.smoothstep(0.35, 1.0, this.weights[3]);
      this.snowCover = U.damp(this.snowCover, target, target > this.snowCover ? 0.45 : 0.8, dt);
      if (Math.abs(this.snowCover - target) < 0.001) this.snowCover = target;
      this._mix();
    }

    /** Weighted sum of the four presets into this.params (no allocation). */
    _mix() {
      const w = this.weights, P = this.params;
      for (const k of NUM_KEYS) {
        let v = 0;
        for (let i = 0; i < 4; i++) v += PRESETS[i][k] * w[i];
        P[k] = v;
      }
      for (const k of COLOR_KEYS) {
        const c = P[k].setRGB(0, 0, 0);
        for (let i = 0; i < 4; i++) {
          const s = PRESETS[i][k];
          c.r += s.r * w[i];
          c.g += s.g * w[i];
          c.b += s.b * w[i];
        }
      }
      for (let f = 0; f < 3; f++) {
        const c = P.foliage[f].setRGB(0, 0, 0);
        for (let i = 0; i < 4; i++) {
          const s = PRESETS[i].foliage[f];
          c.r += s.r * w[i];
          c.g += s.g * w[i];
          c.b += s.b * w[i];
        }
      }
    }
  }

  SeasonSystem.PRESETS = PRESETS;
  LND.SeasonSystem = SeasonSystem;
})();
