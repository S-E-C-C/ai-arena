'use strict';
/* ------------------------------------------------------------------
 * season.js — Dry ↔ Wet season rotation.
 *
 * The season flips automatically every `period` seconds (60 s by default)
 * or manually from the UI.  Nothing jumps: a `blend` value (0 = dry,
 * 1 = wet) eases toward the active season over `transitionDuration`
 * seconds, and every palette colour and behaviour modifier is read from
 * the blended value, so the sky, grass, water-hole size and animal
 * behaviour all morph smoothly.
 * ------------------------------------------------------------------ */

const SEASONS = {
  dry: {
    key: 'dry', label: 'Dry Season', icon: '🌵',
    palette: {
      skyTop: [222, 142, 86], skyHorizon: [250, 216, 156], sun: [255, 226, 170], haze: [246, 208, 150],
      mountainFar: [196, 146, 110], mountainNear: [165, 108, 78],
      grassFar: [206, 166, 92], grassNear: [224, 182, 98], groundDirt: [178, 122, 68], grassTuft: [196, 148, 68],
      canopy: [126, 118, 60], canopyLight: [150, 142, 76], trunk: [94, 64, 40], water: [128, 142, 128],
      cloud: [255, 238, 214], cloudShade: [222, 190, 160], treeline: [160, 112, 78]
    },
    mods: { speed: 0.88, rest: 1.45, huddle: 0.5, drink: 1.8, climb: 0.9, play: 0.7 }
  },
  wet: {
    key: 'wet', label: 'Wet Season', icon: '🌿',
    palette: {
      skyTop: [56, 126, 198], skyHorizon: [170, 214, 238], sun: [255, 252, 225], haze: [205, 228, 238],
      mountainFar: [112, 138, 164], mountainNear: [80, 114, 98],
      grassFar: [94, 150, 72], grassNear: [112, 170, 78], groundDirt: [120, 96, 62], grassTuft: [78, 140, 58],
      canopy: [54, 118, 52], canopyLight: [86, 150, 70], trunk: [78, 56, 40], water: [66, 128, 172],
      cloud: [255, 255, 255], cloudShade: [196, 208, 224], treeline: [60, 100, 70]
    },
    mods: { speed: 1.15, rest: 0.7, huddle: 0.0, drink: 0.5, climb: 1.25, play: 1.4 }
  }
};

class SeasonManager {
  constructor(period = 60) {
    this.period = period;
    this.timer = period;
    this.current = 'dry';
    this.blend = 0;                 // 0 = fully dry, 1 = fully wet
    this.transitionDuration = 6;    // seconds for a full dry→wet colour morph
    this.autoRotate = true;
    this.onChange = null;           // callback(seasonKey, manual)
    this.palette = {};
    for (const k in SEASONS.dry.palette) this.palette[k] = [0, 0, 0];
    this.mods = Object.assign({}, SEASONS.dry.mods);
    this._updateDerived();
  }

  get def() { return SEASONS[this.current]; }
  get progress() { return 1 - this.timer / this.period; }
  /** Eased blend used by renderers (smoothstep so the morph starts and ends gently). */
  get t() { return Util.smoothstep(this.blend); }

  update(dt) {
    if (this.autoRotate) {
      this.timer -= dt;
      if (this.timer <= 0) this.toggle(false);
    }
    // Season transition: move `blend` toward the active season at a constant
    // rate so a full transition always takes `transitionDuration` seconds,
    // regardless of how many times the user toggles mid-way.
    const target = this.current === 'wet' ? 1 : 0;
    this.blend = Util.approach(this.blend, target, dt / this.transitionDuration);
    this._updateDerived();
  }

  set(key, manual) {
    if (!SEASONS[key] || key === this.current) return;
    this.current = key;
    this.timer = this.period;
    if (this.onChange) this.onChange(key, manual);
  }

  toggle(manual) { this.set(this.current === 'dry' ? 'wet' : 'dry', manual); }

  _updateDerived() {
    const t = this.t;
    const a = SEASONS.dry.palette, b = SEASONS.wet.palette;
    for (const k in a) Util.mix(a[k], b[k], t, this.palette[k]);
    const ma = SEASONS.dry.mods, mb = SEASONS.wet.mods;
    for (const k in ma) this.mods[k] = Util.lerp(ma[k], mb[k], t);
  }
}
