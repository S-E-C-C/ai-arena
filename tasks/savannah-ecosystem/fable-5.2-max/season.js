/**
 * season.js — SeasonManager (dry ⇄ wet cycle) and the Palette that turns
 * "season wetness + weather grading" into the colours every renderer uses.
 */
(function (S) {
  'use strict';
  const { hex, mixRGB, css, cssA, gradeRGB, approach, smootherstep } = S.utils;

  const SEASONS = Object.freeze({
    dry: { id: 'dry', label: 'Dry Season', short: 'Dry', zh: '乾季' },
    wet: { id: 'wet', label: 'Wet Season', short: 'Wet', zh: '濕季' },
  });

  // ------------------------------------------------------------------ base palettes
  // Dry season: dusty golden-hour look.  Wet season: fresh blue sky and lush greens.
  const DRY = {
    skyTop: '#e58a4c', skyMid: '#f4b566', skyBot: '#fbe0a3',
    sun: '#fffbe8', sunEdge: '#ffe59c', sunGlow: '#ffe9a6',
    cloudLight: '#fff1d9', cloudShade: '#efae84',
    mtFar: '#d3a08f', mtNear: '#b17a76', hill: '#b98c55',
    snowCap: '#fff3e4',
    groundFar: '#e8cb86', groundMid: '#dab768', groundNear: '#c39a4c', groundPatch: '#b48540',
    grassA: '#e6c770', grassB: '#b28c40', grassFront: '#9c7631', grassFrontDark: '#6c4f22', grassFrontDeep: '#473213',
    leafLight: '#a9a652', leafMid: '#7f8742', leafDark: '#566031',
    trunk: '#5d4332', trunkDark: '#3d2b21',
    water: '#93b4b3', waterDeep: '#5f8c97', waterShine: '#fbeccb', mud: '#8f6b46',
    haze: '#f9d89b',
    rain: '#f3ebe0', dust: '#ddbb82', mote: '#fff2cf',
    rock: '#a08a74', rockDark: '#6f5e4f',
  };
  const WET = {
    skyTop: '#3a8dd3', skyMid: '#7cbde7', skyBot: '#cdecf2',
    sun: '#fffdf0', sunEdge: '#fff3b4', sunGlow: '#fff0a6',
    cloudLight: '#ffffff', cloudShade: '#c3d5e6',
    mtFar: '#7f9cb8', mtNear: '#5d8792', hill: '#63995f',
    snowCap: '#ffffff',
    groundFar: '#a0cb6f', groundMid: '#7cb554', groundNear: '#5b9a40', groundPatch: '#4a8637',
    grassA: '#9cd461', grassB: '#4b903b', grassFront: '#377b32', grassFrontDark: '#225426', grassFrontDeep: '#143a1b',
    leafLight: '#74b74a', leafMid: '#488f3b', leafDark: '#29652f',
    trunk: '#5f4836', trunkDark: '#3e2e24',
    water: '#5ba4d0', waterDeep: '#2f6fa5', waterShine: '#eaf9ff', mud: '#6f5d43',
    haze: '#d6eff3',
    rain: '#e8f2fb', dust: '#a38d6c', mote: '#fbfbe8',
    rock: '#8c908d', rockDark: '#5f6563',
  };

  const KEYS = Object.keys(DRY);
  const DRY_RGB = {}, WET_RGB = {};
  for (const k of KEYS) { DRY_RGB[k] = hex(DRY[k]); WET_RGB[k] = hex(WET[k]); }
  const SKY_KEYS = { skyTop: 1, skyMid: 1, skyBot: 1 };
  // sky colours half-way between the seasons (see Palette.seasonColor)
  const SKY_DAWN = { skyTop: hex('#7f9fd0'), skyMid: hex('#dcc2cc'), skyBot: hex('#f9e5c6') };
  const GROUND_KEYS = { groundFar: 1, groundMid: 1, groundNear: 1, groundPatch: 1, mud: 1 };

  /**
   * Current colour set.  `rgb[key]` is an [r,g,b] array and `css[key]` the
   * matching CSS string; both are rebuilt only when an input actually changed
   * (`version` increments so dependants can cache derived colours too).
   */
  class Palette {
    constructor() {
      this.rgb = {};
      this.css = {};
      this._base = [0, 0, 0];
      for (const k of KEYS) { this.rgb[k] = [0, 0, 0]; this.css[k] = '#000000'; }
      this.version = 0;
      this._last = new Float32Array(20).fill(-9999);
      this._alpha = new Map();
    }

    _chk(i, v, eps) {
      if (Math.abs(this._last[i] - v) > eps) { this._last[i] = v; return true; }
      return false;
    }

    /**
     * SEASON TRANSITION (colour part)
     * Each colour is a straight interpolation between the DRY and WET palettes
     * driven by `wetness` (already eased by SeasonManager), then run through the
     * weather grade (desaturate → brightness → tint).  The three sky colours
     * come pre-blended from the WeatherManager so storms can override them.
     */
    update(wetness, fx) {
      let dirty = false;
      dirty = this._chk(0, wetness, 0.0012) || dirty;
      dirty = this._chk(1, fx.desat, 0.002) || dirty;
      dirty = this._chk(2, fx.light, 0.002) || dirty;
      dirty = this._chk(3, fx.tintAmt, 0.002) || dirty;
      dirty = this._chk(4, fx.groundWet, 0.004) || dirty;
      dirty = this._chk(5, fx.tint[0] + fx.tint[1] * 0.71 + fx.tint[2] * 0.37, 0.5) || dirty;
      dirty = this._chk(6, fx.skyTop[0] + fx.skyTop[1] * 0.71 + fx.skyTop[2] * 0.37, 0.3) || dirty;
      dirty = this._chk(7, fx.skyMid[0] + fx.skyMid[1] * 0.71 + fx.skyMid[2] * 0.37, 0.3) || dirty;
      dirty = this._chk(8, fx.skyBot[0] + fx.skyBot[1] * 0.71 + fx.skyBot[2] * 0.37, 0.3) || dirty;
      if (!dirty) return false;

      const base = this._base;
      const wetDark = 1 - 0.17 * fx.groundWet; // rain-soaked earth is darker
      for (let i = 0; i < KEYS.length; i++) {
        const k = KEYS[i];
        const out = this.rgb[k];
        if (SKY_KEYS[k]) {
          const src = fx[k];
          out[0] = src[0]; out[1] = src[1]; out[2] = src[2];
        } else {
          mixRGB(base, DRY_RGB[k], WET_RGB[k], wetness);
          gradeRGB(out, base, fx);
          if (GROUND_KEYS[k]) { out[0] *= wetDark; out[1] *= wetDark; out[2] *= wetDark; }
        }
        this.css[k] = css(out);
      }
      this.version++;
      return true;
    }

    /**
     * rgba() string for a palette colour.  Alpha is quantised to 1/255 and the
     * strings are cached per key until the palette changes, so per-frame calls
     * with slowly varying alpha neither allocate nor grow a cache without bound.
     */
    alpha(key, a) {
      const q = a <= 0 ? 0 : a >= 1 ? 255 : (a * 255 + 0.5) | 0;
      let slot = this._alpha.get(key);
      if (slot === undefined) { slot = { version: -1, list: new Array(256) }; this._alpha.set(key, slot); }
      if (slot.version !== this.version) { slot.list.fill(undefined); slot.version = this.version; }
      let s = slot.list[q];
      if (s === undefined) { s = cssA(this.rgb[key], q / 255); slot.list[q] = s; }
      return s;
    }

    /**
     * Un-graded season colour (used to derive the clear-sky targets).
     * A straight orange → blue blend passes through a muddy grey, so the sky
     * is routed through a soft pastel "dawn" palette at the half-way point.
     */
    static seasonColor(out, key, wetness) {
      const mid = SKY_DAWN[key];
      if (mid === undefined) return mixRGB(out, DRY_RGB[key], WET_RGB[key], wetness);
      return wetness < 0.5
        ? mixRGB(out, DRY_RGB[key], mid, wetness * 2)
        : mixRGB(out, mid, WET_RGB[key], wetness * 2 - 1);
    }
  }

  /**
   * Dry ⇄ wet season cycle.
   *
   * SEASON TRANSITION (timing part)
   * `progress` moves linearly towards 0 (dry) or 1 (wet) over `transitionTime`
   * seconds and `wetness = smootherstep(progress)` is the eased value all other
   * systems read.  Because every consumer (palette, grass height, pond size,
   * herd spacing, animal speed …) is a continuous function of `wetness`,
   * nothing pops: a season change — even one reversed half-way — is a smooth
   * cross-fade of colours AND behaviour, and animals never stop or reset.
   */
  class SeasonManager {
    constructor(bus, opts) {
      const o = opts || {};
      this.bus = bus;
      this.duration = o.duration || 60;          // seconds per season (auto rotation)
      this.transitionTime = o.transitionTime || 7;
      this.current = o.initial || 'dry';
      this.auto = o.auto !== false;
      this.elapsed = 0;
      this.progress = this.current === 'wet' ? 1 : 0;
      this.wetness = this.progress;
      this.changes = 0;
    }

    get info() { return SEASONS[this.current]; }
    get isWet() { return this.current === 'wet'; }
    get timeLeft() { return Math.max(0, this.duration - this.elapsed); }
    /** 0 → 1 progress through the current season (drives the countdown bar). */
    get phase() { return Math.min(1, this.elapsed / this.duration); }
    get transitioning() { return this.progress > 0 && this.progress < 1; }

    toggle(source) { return this.set(this.current === 'dry' ? 'wet' : 'dry', source); }

    set(name, source) {
      if (!SEASONS[name] || name === this.current) return false;
      const previous = this.current;
      this.current = name;
      this.elapsed = 0;
      this.changes++;
      this.bus.emit('season:change', { season: name, previous, source: source || 'user' });
      return true;
    }

    setAuto(on) {
      this.auto = !!on;
      if (this.auto && this.elapsed >= this.duration) this.elapsed = 0;
      this.bus.emit('season:auto', { auto: this.auto });
    }

    update(dt) {
      if (this.auto) {
        this.elapsed += dt;
        if (this.elapsed >= this.duration) this.toggle('auto');
      }
      const target = this.current === 'wet' ? 1 : 0;
      this.progress = approach(this.progress, target, dt / this.transitionTime);
      this.wetness = smootherstep(this.progress);
    }
  }

  S.SEASONS = SEASONS;
  S.Palette = Palette;
  S.SeasonManager = SeasonManager;
})(window.Savanna = window.Savanna || {});
