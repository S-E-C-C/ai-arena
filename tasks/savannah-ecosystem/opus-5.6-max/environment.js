'use strict';
/* ==========================================================================
 * environment.js — 季節與環境光
 *   SeasonManager  乾季 / 濕季，每 60 秒自動輪轉，也可手動切換
 *   Environment    把「季節 × 天氣 × 一日時刻」合成為全場共用的光線、色盤與體感數值
 *
 * 一季就是一天：太陽在 60 秒內由左向右走完天空，季節交替時日落、入夜、再日出，
 * 換季因此像縮時攝影，而不是突然換一張背景。
 * ========================================================================== */
(() => {
  const { clamp, lerp, damp, spring, smooth, inv, hex, mixRGB, css } = SV;

  // ======================================================================
  // SeasonManager
  // ======================================================================
  class SeasonManager {
    static DURATION = 60; // 每季秒數
    static TRANSITION = 5.5; // 地貌與色調完成過渡所需秒數

    constructor(bus, initial = 'dry') {
      this.bus = bus;
      this.current = initial;
      this.elapsed = 0;
      this.day = 0; // 經歷過的季數，用來推進太陽相位
      this.blend = initial === 'wet' ? 1 : 0; // 0 = 完全乾季、1 = 完全濕季
      this.from = this.blend;
      this.fade = 1; // 過渡進度
    }
    get label() {
      return this.current === 'dry' ? '乾季' : '濕季';
    }
    get remaining() {
      return Math.max(0, SeasonManager.DURATION - this.elapsed);
    }
    get progress() {
      return this.elapsed / SeasonManager.DURATION;
    }

    set(season, manual = true) {
      if (season === this.current) return;
      this.current = season;
      this.elapsed = 0;
      this.day++;
      // 季節過渡演算法：
      //   以「目前的 blend」為起點重新計時，而不是從 0 或 1 開始。
      //   因此就算在過渡途中連按切換，色彩與地貌也只會改變方向，不會跳色。
      this.from = this.blend;
      this.fade = 0;
      this.bus.emit('season', { season, manual });
    }
    toggle() {
      this.set(this.current === 'dry' ? 'wet' : 'dry');
    }

    /** realDt 為真實經過時間（不受模擬步長上限影響），確保低幀率下仍是 60 秒一輪 */
    update(realDt) {
      this.elapsed += realDt;
      if (this.elapsed >= SeasonManager.DURATION) this.set(this.current === 'dry' ? 'wet' : 'dry', false);
      if (this.fade < 1) {
        this.fade = Math.min(1, this.fade + realDt / SeasonManager.TRANSITION);
        this.blend = lerp(this.from, this.current === 'wet' ? 1 : 0, smooth(0, 1, this.fade));
      }
    }
  }

  // ======================================================================
  // 一日色盤：f = 0 午夜、0.05 日出、0.5 正午、0.94 日落
  //   top / mid / low 為天空由上到下的顏色，amb 為套在整個場景上的環境光
  // ======================================================================
  const keys = (rows) => rows.map(([f, top, mid, low, amb]) => ({ f, top: hex(top), mid: hex(mid), low: hex(low), amb: hex(amb) }));
  const DAY = {
    dry: keys([
      [0, '#0c1638', '#273465', '#5d5681', '#7480b6'],
      [0.045, '#42538a', '#b37c8c', '#f2a67c', '#d3aeac'],
      [0.1, '#5e8fb6', '#ecbb93', '#ffdb9a', '#ffe0c0'],
      [0.24, '#4b9cc6', '#b9dccb', '#fce7b6', '#fff3dc'],
      [0.5, '#3f94c5', '#a7d5d5', '#f9e8be', '#fffaf0'],
      [0.74, '#5089ae', '#dfcd9f', '#ffd286', '#ffe6bc'],
      [0.88, '#5a5a92', '#e37c5c', '#ffbd4e', '#ffc08c'],
      [0.945, '#392f66', '#a94b5e', '#f3874c', '#dc9e92'],
      [1, '#0c1638', '#273465', '#5d5681', '#7480b6'],
    ]),
    wet: keys([
      [0, '#0b1a40', '#24407a', '#4f6a92', '#7488bf'],
      [0.045, '#48639f', '#c08fae', '#f7bfae', '#d2b4bd'],
      [0.1, '#5c9fd2', '#eec1b6', '#ffe6bb', '#ffe6d6'],
      [0.24, '#2f90d6', '#96d2ef', '#ecf7e2', '#fdfbf0'],
      [0.5, '#2285d0', '#7fc9ee', '#dff4ec', '#fffffa'],
      [0.74, '#3a88cb', '#aed5df', '#fce7ba', '#fff1d8'],
      [0.88, '#4c5aa8', '#d9809f', '#ffc584', '#ffc6ab'],
      [0.945, '#27306b', '#8a5587', '#ea9184', '#cfa0ac'],
      [1, '#0b1a40', '#24407a', '#4f6a92', '#7488bf'],
    ]),
  };
  const CHANNELS = ['top', 'mid', 'low', 'amb'];
  const DAWN = 0.075; // 每季由清晨開始
  const DUSK = 0.935; // 到日落結束，接著入夜換季

  function sampleDay(table, f, out) {
    let i = 0;
    while (i < table.length - 2 && table[i + 1].f <= f) i++;
    const a = table[i];
    const b = table[i + 1];
    const t = inv(a.f, b.f, f);
    for (const c of CHANNELS) mixRGB(a[c], b[c], t, out[c]);
  }
  const swatch = () => ({ top: [0, 0, 0], mid: [0, 0, 0], low: [0, 0, 0], amb: [0, 0, 0] });

  const FLASH_SKY = [196, 208, 255];
  const FLASH_AMB = [226, 232, 255];
  const SUN_LOW = [255, 176, 92];
  const SUN_HIGH = [255, 244, 214];

  // ======================================================================
  // Environment
  // ======================================================================
  class Environment {
    constructor(season, view) {
      this.seasons = season;
      this.view = view;
      this.time = 0;
      this.phase = { x: DAWN, v: 0 }; // 太陽相位（整數部分為天數）；開場即為清晨，不必等日出

      this.season = season.current;
      this.seasonBlend = season.blend;
      this.weather = 'sunny';

      // 體感數值，動物與粒子只讀這些，不需要知道目前是哪一種天氣
      this.wind = 0.2;
      this.gust = 0;
      this.rain = 0;
      this.cold = 0;
      this.storm = 0;
      this.heat = 0.4;
      this.wet = 0; // 毛皮濕潤度
      this.frost = 0; // 背上積雪
      this.groundWater = 0; // 地面積水
      this.snowCover = 0; // 地面積雪
      this.flash = 0; // 閃電照明
      this.rainbow = 0;

      this.dry = swatch();
      this.lush = swatch();
      this.now = swatch();
      this.sky = ['', '', ''];
      this.amb = [255, 255, 255];
      this.haze = [255, 255, 255];
      this.sun = { x: 0, y: 0, alt: 0, t: 0, a: 0, rgb: [255, 240, 200] };
      this.night = 0;
      this.lightX = -1;
      this.lightA = 0;
      this.shadowDir = 1;
      this.shadowLen = 1;
      this.shadowA = 0.3;
      this.coatKey = '';
      this.rimRGB = '255,236,190';
      this.tmp = [0, 0, 0];
    }

    rim(a) {
      return `rgba(${this.rimRGB},${(a * this.lightA).toFixed(3)})`;
    }
    snowRim(a) {
      return `rgba(250,252,255,${(a * Math.min(1, this.frost)).toFixed(3)})`;
    }

    /** @param {object} w WeatherManager 平滑後的天氣參數 */
    update(dt, w) {
      const S = this.seasons;
      this.time += dt;
      this.season = S.current;
      this.seasonBlend = S.blend;
      this.weather = w.name;
      this.overcast = w.overcast;
      this.cloud = w.cloud;
      this.cloudDark = w.dark;

      // --- 太陽相位：以臨界阻尼彈簧追趕目標
      // 自動輪轉時目標只前進一小段（日落 → 日出）；手動切換時差距較大，
      // 太陽會加速落下再升起，但永遠往前走、速度連續，不會倒退或瞬移。
      const goal = S.day + DAWN + (DUSK - DAWN) * S.progress;
      const phase = spring(this.phase, goal, 1.45, dt);
      const f = phase - Math.floor(phase);

      // --- 季節色盤混合，再依雲量混入天氣色盤
      sampleDay(DAY.dry, f, this.dry);
      sampleDay(DAY.wet, f, this.lush);
      for (const c of CHANNELS) mixRGB(this.dry[c], this.lush[c], this.seasonBlend, this.now[c]);
      const luma = (this.now.amb[0] * 0.3 + this.now.amb[1] * 0.59 + this.now.amb[2] * 0.11) / 255;
      const cover = w.overcast * 0.94;
      for (const c of CHANNELS) {
        const src = w[c];
        this.tmp[0] = src[0] * luma;
        this.tmp[1] = src[1] * luma;
        this.tmp[2] = src[2] * luma;
        mixRGB(this.now[c], this.tmp, cover, this.now[c]);
      }
      // 閃電不是蓋一層白，而是把環境光整個打亮，地景與動物會一起被照出來
      if (this.flash > 0.01) {
        mixRGB(this.now.amb, FLASH_AMB, this.flash * 0.8, this.now.amb);
        for (const c of ['top', 'mid', 'low']) mixRGB(this.now[c], FLASH_SKY, this.flash * 0.45, this.now[c]);
      }
      this.amb = this.now.amb;
      mixRGB(this.now.low, this.now.mid, 0.25, this.haze);

      // 整個畫面最後會乘上環境光，因此天空先除以環境光，成品顏色才等於色盤設定值
      ['top', 'mid', 'low'].forEach((c, i) => {
        for (let k = 0; k < 3; k++) this.tmp[k] = Math.min(255, (this.now[c][k] * 255) / this.amb[k]);
        this.sky[i] = css(this.tmp);
        if (i === 2) for (let k = 0; k < 3; k++) this.haze[k] = this.tmp[k];
      });

      // --- 太陽與影子
      const { view, sun } = this;
      const t = (f - 0.05) / 0.89;
      sun.t = t;
      sun.alt = t > 0 && t < 1 ? Math.sin(Math.PI * t) : -0.25;
      sun.x = lerp(view.W * 0.1, view.W * 0.9, t);
      sun.y = view.horizon + 18 - sun.alt * view.horizon * 0.8;
      const up = smooth(-0.02, 0.1, sun.alt);
      sun.a = up * Math.pow(1 - w.overcast, 1.3);
      mixRGB(SUN_LOW, SUN_HIGH, smooth(0.05, 0.65, sun.alt), sun.rgb);
      this.night = 1 - smooth(0.012, 0.06, Math.min(f, 1 - f));
      this.lightX = clamp(t * 2 - 1, -1, 1);
      this.lightA = sun.a * lerp(1, 0.55, smooth(0.1, 0.8, sun.alt));
      this.rimRGB = `${sun.rgb[0] | 0},${sun.rgb[1] | 0},${sun.rgb[2] | 0}`;
      this.shadowDir = -this.lightX;
      this.shadowLen = lerp(1.7, 0.12, smooth(0, 0.8, sun.alt)) * sun.a;
      this.shadowA = lerp(0.13, 0.27, sun.a);

      // --- 體感與地表狀態
      this.wind = w.wind;
      this.gust = Math.sin(this.time * 0.9) * 0.5 + Math.sin(this.time * 2.3 + 1.3) * 0.3 + Math.sin(this.time * 0.37 + 4) * 0.4;
      this.rain = w.rain;
      this.cold = w.snow;
      this.storm = w.storm;
      this.heat = clamp(sun.a * lerp(0.12, 1, Math.pow(Math.max(0, sun.alt), 1.4)) * lerp(1, 0.55, this.seasonBlend), 0, 1);
      this.wet = damp(this.wet, w.rain > 0.12 ? 1 : 0, w.rain > 0.12 ? 0.5 : 0.14, dt);
      this.frost = damp(this.frost, w.snow > 0.2 ? Math.min(1, w.snow + 0.2) : 0, w.snow > 0.2 ? 0.22 : 0.6, dt);
      const pond = w.rain > 0.08 ? lerp(0.32, 1, w.rain) : 0;
      this.groundWater = damp(this.groundWater, pond, pond > this.groundWater ? 0.17 : 0.05 + this.heat * 0.05, dt);
      const snow = w.snow > 0.1 ? clamp(w.snow * 1.02, 0, 1) : 0;
      this.snowCover = damp(this.snowCover, snow, snow > this.snowCover ? 0.16 : 0.2 + this.heat * 0.12, dt);

      // 雨後天晴，趁水氣還在時出現彩虹
      const bow = w.name === 'sunny' ? this.groundWater * smooth(0.2, 0.7, sun.a) * 2.2 : 0;
      this.rainbow = damp(this.rainbow, clamp(bow, 0, 1), 0.7, dt);

      this.coatKey = `${Math.round(this.wet * 4)}|${Math.round(this.seasonBlend * 4)}`;
    }
  }

  SV.SeasonManager = SeasonManager;
  SV.Environment = Environment;
})();
