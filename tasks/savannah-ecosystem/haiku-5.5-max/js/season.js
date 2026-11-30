/*
 * season.js — Dry / Wet season state machine and palette blending.
 *
 * The season rotates automatically every `period` seconds (60 s by default) and
 * can be switched manually at any time (the timer restarts on a manual switch).
 *
 * Seasonal transitions are NOT instantaneous. `blend` moves linearly from 0 (dry)
 * to 1 (wet) over `transitionTime` seconds, and everything visual or behavioural
 * reads `eased`, a smoothstep of `blend`. That gives a slow-in / slow-out curve
 * with no visible "pop" in colours, brightness or animal speed.
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num } = NS;

  const DRY_HEX = {
    skyTop: '#3d7cc2',
    skyMid: '#8fc0e8',
    skyHorizon: '#f7d9a2',
    sun: '#fff4d0',
    sunGlow: '#ffd47e',
    haze: '#f1c98e',
    cloudLight: '#fff5e4',
    cloudDark: '#8d7d74',
    mountainFar: '#9d9fb4',
    mountainNear: '#7f7379',
    kiliSnow: '#f4f1ea',
    hillFar: '#c8a06a',
    hillNear: '#a8794a',
    groundFar: '#d2b073',
    groundNear: '#91693a',
    grassLight: '#cba553',
    grassDark: '#8b6529',
    patch: '#b98b4f',
    acacia: '#3f3726',
    baobab: '#4c4236',
    water: '#5fa3b8',
    waterDeep: '#2b5f76',
    mud: '#6d5536',
    puddle: '#c2dbe6',
    dust: '#dcb27c',
  };

  const WET_HEX = {
    skyTop: '#3a74b5',
    skyMid: '#9bcae2',
    skyHorizon: '#d8efe3',
    sun: '#fffbe4',
    sunGlow: '#fff0b2',
    haze: '#c2e3d4',
    cloudLight: '#ffffff',
    cloudDark: '#5c6878',
    mountainFar: '#70909f',
    mountainNear: '#4f6d69',
    kiliSnow: '#ffffff',
    hillFar: '#6e9d75',
    hillNear: '#4b8447',
    groundFar: '#88b96a',
    groundNear: '#3d7631',
    grassLight: '#82b656',
    grassDark: '#2d6b2d',
    patch: '#5c8f47',
    acacia: '#1f3b26',
    baobab: '#2c4a31',
    water: '#41909f',
    waterDeep: '#1d4e6a',
    mud: '#3f5a33',
    puddle: '#c4e5ef',
    dust: '#a7bd88',
  };

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // Pre-converted RGB tables; palette blending then needs no string parsing.
  const DRY = {};
  const WET = {};
  for (const key of Object.keys(DRY_HEX)) {
    DRY[key] = hexToRgb(DRY_HEX[key]);
    WET[key] = hexToRgb(WET_HEX[key]);
  }
  const PALETTE_KEYS = Object.keys(DRY_HEX);

  class SeasonManager {
    /**
     * @param {object} [opts]
     * @param {number} [opts.period=60]          seconds between automatic rotations
     * @param {number} [opts.transitionTime=4]  seconds for the visual blend to finish
     * @param {string} [opts.start='dry']
     */
    constructor(opts = {}) {
      this.period = opts.period ?? 60;
      this.transitionTime = opts.transitionTime ?? 4;
      this.season = opts.start === 'wet' ? 'wet' : 'dry';
      this.blend = this.season === 'wet' ? 1 : 0; // raw linear blend: 0 = dry, 1 = wet
      this.timer = 0;                              // seconds since the last switch
      this.version = 0;                            // increments on each switch (for listeners)
      this.listeners = [];

      // Preallocated palette arrays, rewritten in place every frame.
      this.palette = {};
      for (const key of PALETTE_KEYS) this.palette[key] = [0, 0, 0];
      this.blendPalette();
    }

    get isWet() {
      return this.season === 'wet';
    }

    /** Smoothstep of the linear blend. 0 = fully dry, 1 = fully wet. */
    get eased() {
      return Num.smoothstep(this.blend);
    }

    secondsLeft() {
      return Math.max(0, this.period - this.timer);
    }

    onChange(fn) {
      this.listeners.push(fn);
    }

    /** Advances the rotation timer and the blend. */
    update(dt) {
      this.timer += dt;
      if (this.timer >= this.period) {
        this._switch('auto');
      }
      // Linear blend towards the target; the eased curve is applied on read.
      const target = this.season === 'wet' ? 1 : 0;
      const step = dt / Math.max(0.01, this.transitionTime);
      if (this.blend < target) this.blend = Math.min(target, this.blend + step);
      else if (this.blend > target) this.blend = Math.max(target, this.blend - step);
      this.blendPalette();
    }

    /** Manual switch. Restarts the 60-second countdown. */
    toggle() {
      this._switch('manual');
    }

    _switch(reason) {
      this.season = this.season === 'dry' ? 'wet' : 'dry';
      this.timer = 0;
      this.version++;
      for (const fn of this.listeners) fn(this.season, reason);
    }

    /** Writes the eased colour of every palette key into this.palette (no allocation). */
    blendPalette() {
      const t = this.eased;
      for (const key of PALETTE_KEYS) {
        const a = DRY[key];
        const b = WET[key];
        const out = this.palette[key];
        out[0] = a[0] + (b[0] - a[0]) * t;
        out[1] = a[1] + (b[1] - a[1]) * t;
        out[2] = a[2] + (b[2] - a[2]) * t;
      }
    }
  }

  NS.SeasonManager = SeasonManager;
  NS.PALETTE_KEYS = PALETTE_KEYS;
  /** Helper for other modules: "rgb(r,g,b)" or "rgba(r,g,b,a)" from an [r,g,b] array. */
  NS.rgb = function rgb(c, a) {
    const r = Math.round(c[0]);
    const g = Math.round(c[1]);
    const b = Math.round(c[2]);
    return a === undefined ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
  };
})(window);
