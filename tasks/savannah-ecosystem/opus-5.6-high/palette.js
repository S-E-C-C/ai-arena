/* palette.js — 色彩系統：季節底色 × 天氣調色，全部連續內插 */
'use strict';

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mapHex = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hex(v)]));

/* 乾季：黃昏般的金赭與灰紫；濕季：雨後的翠綠與水藍。 */
const SEASON_COLORS = {
  dry: mapHex({
    skyTop: '#3f86a6', skyMid: '#f1cb93', skyLow: '#f59d58', sun: '#fff0bd', glow: '#ffb765',
    cloudLight: '#fff0d8', cloudShade: '#e3a583', mount: '#95819c', cap: '#fbe9dc',
    hillFar: '#b98d86', hillNear: '#b67e54', plain: '#c98f47',
    groundFar: '#e2ae58', groundMid: '#d2923f', groundNear: '#9b5e2b',
    grassDark: '#a06a28', grassLight: '#efc765', canopyDark: '#565c2c', canopyLight: '#93913f',
    trunk: '#4c3425', soil: '#8a5428', water: '#6ea3ab', waterLight: '#f3cf9b', fg: '#4b2914',
  }),
  wet: mapHex({
    skyTop: '#2b83b8', skyMid: '#8bd0df', skyLow: '#e6f3d3', sun: '#fffbe2', glow: '#fff2b0',
    cloudLight: '#ffffff', cloudShade: '#a9c9d8', mount: '#6b8cb0', cap: '#f6fbff',
    hillFar: '#7da8a4', hillNear: '#669860', plain: '#7caa4b',
    groundFar: '#93c153', groundMid: '#6aa33d', groundNear: '#3d7230',
    grassDark: '#3d7a30', grassLight: '#b2d95e', canopyDark: '#2a5630', canopyLight: '#639a42',
    trunk: '#48372b', soil: '#6a5030', water: '#4ba3ba', waterLight: '#d5f1ee', fg: '#143820',
  }),
};

/* 每種天氣：天空改染成 sky 三色（強度 mix），地面做去飽和 desat 與乘色 mul。 */
const WEATHER_GRADES = {
  sunny:   { sky: null, mix: 0, desat: 0, mul: [1, 1, 1], cloud: null },
  rain:    { sky: ['#5b7687', '#94aab4', '#c6cfc9'].map(hex), mix: 0.84, desat: 0.22, mul: [0.8, 0.87, 0.92], cloud: ['#b9c5ca', '#71848f'].map(hex) },
  heavy:   { sky: ['#2c3d48', '#556b78', '#889a9e'].map(hex), mix: 0.94, desat: 0.34, mul: [0.56, 0.66, 0.72], cloud: ['#6b7c86', '#37474f'].map(hex) },
  snow:    { sky: ['#8ea3bd', '#c3cfde', '#eceff3'].map(hex), mix: 0.9, desat: 0.35, mul: [0.94, 0.97, 1.06], cloud: ['#eef2f7', '#a9b7ca'].map(hex) },
  thunder: { sky: ['#17162f', '#3a3564', '#86688a'].map(hex), mix: 0.96, desat: 0.28, mul: [0.46, 0.48, 0.68], cloud: ['#514c78', '#1f1d3a'].map(hex) },
  tornado: { sky: ['#3d4033', '#857c4b', '#cfae62'].map(hex), mix: 0.93, desat: 0.2, mul: [0.74, 0.7, 0.54], cloud: ['#8d8558', '#3f412f'].map(hex) },
};
const WEATHER_IDS = Object.keys(WEATHER_GRADES);

const SKY_KEYS = { skyTop: 0, skyMid: 1, skyLow: 2 };
const SNOW_COVER = { groundFar: 0.86, groundMid: 0.8, groundNear: 0.62, plain: 0.7, hillNear: 0.6, hillFar: 0.4, grassDark: 0.36, grassLight: 0.72, canopyLight: 0.62, canopyDark: 0.16, soil: 0.4 };
const SNOW_RGB = [236, 241, 250];

class Palette {
  constructor() {
    this.keys = Object.keys(SEASON_COLORS.dry);
    this.rgb = {};
    this.css = {};
    for (const k of this.keys) { this.rgb[k] = [0, 0, 0]; this.css[k] = '#000'; }
    this.mul = [1, 1, 1];
    this.desat = 0;
    this.version = 0;          // 顏色有變動時 +1，快取（動物漸層等）據此失效
    this._sig = '';
  }

  /** wet: 0(乾)~1(濕)；weights: 各天氣權重（總和 1）；snow: 積雪量 0~1 */
  update(wet, weights, snow) {
    let sig = wet.toFixed(3) + snow.toFixed(3);
    for (const id of WEATHER_IDS) sig += weights[id].toFixed(3);
    if (sig === this._sig) return;
    this._sig = sig;
    this.version++;

    this.mul[0] = this.mul[1] = this.mul[2] = 0; this.desat = 0;
    for (const id of WEATHER_IDS) {
      const g = WEATHER_GRADES[id], w = weights[id];
      for (let c = 0; c < 3; c++) this.mul[c] += g.mul[c] * w;
      this.desat += g.desat * w;
    }
    for (const k of this.keys) {
      const a = SEASON_COLORS.dry[k], b = SEASON_COLORS.wet[k], out = this.rgb[k];
      const r = lerp(a[0], b[0], wet), g = lerp(a[1], b[1], wet), bl = lerp(a[2], b[2], wet);
      const skyIdx = SKY_KEYS[k];
      if (skyIdx !== undefined || k === 'cloudLight' || k === 'cloudShade') {
        out[0] = out[1] = out[2] = 0;
        for (const id of WEATHER_IDS) {
          const gr = WEATHER_GRADES[id], w = weights[id];
          if (w < 0.001) continue;
          const tint = skyIdx !== undefined ? gr.sky && gr.sky[skyIdx] : gr.cloud && gr.cloud[k === 'cloudLight' ? 0 : 1];
          const m = tint ? gr.mix : 0;
          out[0] += w * lerp(r, tint ? tint[0] : 0, m);
          out[1] += w * lerp(g, tint ? tint[1] : 0, m);
          out[2] += w * lerp(bl, tint ? tint[2] : 0, m);
        }
      } else {
        this._grade(r, g, bl, 1, out);
        const cover = (SNOW_COVER[k] || 0) * snow;
        if (cover) for (let c = 0; c < 3; c++) out[c] = lerp(out[c], SNOW_RGB[c] * Math.min(1, this.mul[c] + 0.05), cover);
      }
    }
    // 遠景往地平線天色靠攏，做出空氣透視
    this._haze('mount', 0.42); this._haze('hillFar', 0.3); this._haze('hillNear', 0.12); this._haze('cap', 0.25);
    this._haze('waterLight', 0.55); this._haze('water', 0.2);
    for (const k of this.keys) this.css[k] = Palette.str(this.rgb[k]);
  }

  _grade(r, g, b, amount, out) {
    const l = r * 0.3 + g * 0.59 + b * 0.11, d = this.desat * amount;
    out[0] = lerp(r, l, d) * lerp(1, this.mul[0], amount);
    out[1] = lerp(g, l, d) * lerp(1, this.mul[1], amount);
    out[2] = lerp(b, l, d) * lerp(1, this.mul[2], amount);
    return out;
  }
  _haze(key, amount) {
    const c = this.rgb[key], h = this.rgb.skyLow;
    for (let i = 0; i < 3; i++) c[i] = lerp(c[i], h[i], amount);
  }

  /** 動物毛色：套用環境光，但保留較多本色以維持辨識度。 */
  coat(rgb, amount = 0.72) { return Palette.str(this._grade(rgb[0], rgb[1], rgb[2], amount, _shadeTmp)); }
  alpha(key, a) { const c = this.rgb[key]; return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a.toFixed(3)})`; }
  static str(c) { return `rgb(${clamp(c[0], 0, 255) | 0},${clamp(c[1], 0, 255) | 0},${clamp(c[2], 0, 255) | 0})`; }
}
const _shadeTmp = [0, 0, 0];
