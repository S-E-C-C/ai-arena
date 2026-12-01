'use strict';
/* =========================================================================
 * seasons.js — SeasonSystem
 *
 * Each season is a bundle of parameters (palette, fog density, sun strength,
 * particle weights…).  The system keeps a weight per season (w0..w3, sum = 1)
 * and every frame produces a single blended `state` = Σ wᵢ · paramsᵢ.
 *
 * Transition logic:
 *   • A change of season snapshots the current weights as `from`, then eases
 *     (smoothstep) toward a one-hot target over `transitionDur` seconds.
 *   • Interrupting a running transition is safe: the snapshot is taken from
 *     the in-between weights, so there is never a jump.
 *   • In auto mode a season lasts SEASON_LENGTH seconds (two full days).
 * ========================================================================= */

const SEASON_LENGTH = 30;        // seconds per season in auto mode (= 2 days)
const AUTO_TRANSITION = 6;       // cross-fade duration in auto mode
const MANUAL_TRANSITION = 2.5;   // cross-fade when the user picks a season

const SEASONS = [
  {
    key: 'spring', name: 'Spring', icon: '🌸', mood: 'Humid & misty',
    grass: 0x8fd56c, foliageA: 0x86d862, foliageB: 0x63c25a, blossom: 0xffb4d6,
    water: 0x58c2dc, haze: 0xd6e6e6,
    fog: 0.0105, hazeAmt: 0.42, sunMul: 0.78, ambMul: 1.08, tint: [0.96, 1.0, 1.02],
    leaves: 0, snow: 0, rain: 1, mist: 1, flowers: 1, fireflies: 0.3, rainbow: 1, snowCover: 0, ice: 0, heat: 0,
  },
  {
    key: 'summer', name: 'Summer', icon: '☀️', mood: 'Hot & sunny',
    grass: 0x5cc544, foliageA: 0x3faa3c, foliageB: 0x2e9240, blossom: 0x4bb543,
    water: 0x2db2f2, haze: 0xfff1d0,
    fog: 0.0028, hazeAmt: 0.05, sunMul: 1.28, ambMul: 1.02, tint: [1.07, 1.01, 0.9],
    leaves: 0, snow: 0, rain: 0, mist: 0, flowers: 0.7, fireflies: 1, rainbow: 0, snowCover: 0, ice: 0, heat: 1,
  },
  {
    key: 'autumn', name: 'Autumn', icon: '🍁', mood: 'Falling maple leaves',
    grass: 0xc2b452, foliageA: 0xf07c28, foliageB: 0xd8432a, blossom: 0xf5b638,
    water: 0x3e9fca, haze: 0xf3d8b4,
    fog: 0.0055, hazeAmt: 0.14, sunMul: 1.0, ambMul: 1.0, tint: [1.07, 0.96, 0.86],
    leaves: 1, snow: 0, rain: 0, mist: 0.15, flowers: 0, fireflies: 0.1, rainbow: 0, snowCover: 0, ice: 0, heat: 0,
  },
  {
    key: 'winter', name: 'Winter', icon: '❄️', mood: 'Cold & snowy',
    grass: 0xeef5fc, foliageA: 0x9cc2b4, foliageB: 0x7fae9e, blossom: 0xd8e6ee,
    water: 0xa9dcee, haze: 0xe2ebf5,
    fog: 0.0082, hazeAmt: 0.28, sunMul: 0.74, ambMul: 1.06, tint: [0.9, 0.96, 1.1],
    leaves: 0, snow: 1, rain: 0, mist: 0.25, flowers: 0, fireflies: 0, rainbow: 0, snowCover: 1, ice: 1, heat: 0,
  },
];

const SEASON_COLOR_KEYS = ['grass', 'foliageA', 'foliageB', 'blossom', 'water', 'haze'];
const SEASON_NUM_KEYS = ['fog', 'hazeAmt', 'sunMul', 'ambMul', 'leaves', 'snow', 'rain', 'mist',
  'flowers', 'fireflies', 'rainbow', 'snowCover', 'ice', 'heat'];

class SeasonSystem {
  constructor(startIndex = 0) {
    this.defs = SEASONS.map((s) => {
      const o = Object.assign({}, s);
      SEASON_COLOR_KEYS.forEach((k) => { o[k] = new THREE.Color(s[k]); });
      return o;
    });
    this.weights = [0, 0, 0, 0];
    this.weights[startIndex] = 1;
    this.from = this.weights.slice();
    this.index = startIndex;
    this.progress = 1;
    this.transitionDur = AUTO_TRANSITION;
    this.timer = 0;           // time spent in the current season (auto mode)
    this.paused = false;

    // Blended output.
    this.state = { tint: new THREE.Color(1, 1, 1) };
    SEASON_COLOR_KEYS.forEach((k) => { this.state[k] = new THREE.Color(); });
    SEASON_NUM_KEYS.forEach((k) => { this.state[k] = 0; });
    this._blend();
  }

  get current() { return this.defs[this.index]; }
  /** Fraction of the current season elapsed (for the HUD bar). */
  get seasonProgress() { return clamp(this.timer / SEASON_LENGTH, 0, 1); }

  setSeason(i, duration = MANUAL_TRANSITION) {
    i = ((i % 4) + 4) % 4;
    this.timer = 0;
    if (i === this.index && this.progress >= 1) return;
    this.from = this.weights.slice();   // snapshot (may be mid-transition)
    this.index = i;
    this.progress = 0;
    this.transitionDur = duration;
  }

  next() { this.setSeason(this.index + 1); }

  update(dt) {
    if (!this.paused) {
      this.timer += dt;
      if (this.timer >= SEASON_LENGTH) this.setSeason(this.index + 1, AUTO_TRANSITION);
    }
    if (this.progress < 1) {
      this.progress = Math.min(1, this.progress + dt / this.transitionDur);
      const e = smoothstep(0, 1, this.progress);
      for (let i = 0; i < 4; i++) {
        this.weights[i] = lerp(this.from[i], i === this.index ? 1 : 0, e);
      }
      this._blend();
    }
  }

  /** state = Σ weightᵢ · seasonᵢ for every colour and number. */
  _blend() {
    const st = this.state;
    for (let c = 0; c < SEASON_COLOR_KEYS.length; c++) st[SEASON_COLOR_KEYS[c]].setRGB(0, 0, 0);
    for (let n = 0; n < SEASON_NUM_KEYS.length; n++) st[SEASON_NUM_KEYS[n]] = 0;
    st.tint.setRGB(0, 0, 0);
    for (let i = 0; i < 4; i++) {
      const w = this.weights[i];
      if (w <= 0) continue;
      const d = this.defs[i];
      for (let c = 0; c < SEASON_COLOR_KEYS.length; c++) {
        const key = SEASON_COLOR_KEYS[c];
        st[key].r += d[key].r * w; st[key].g += d[key].g * w; st[key].b += d[key].b * w;
      }
      for (let n = 0; n < SEASON_NUM_KEYS.length; n++) {
        const key = SEASON_NUM_KEYS[n];
        st[key] += d[key] * w;
      }
      st.tint.r += d.tint[0] * w; st.tint.g += d.tint[1] * w; st.tint.b += d.tint[2] * w;
    }
  }
}
