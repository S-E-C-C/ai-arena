/* season.js — 乾季／濕季狀態機：60 秒自動輪替、平滑過渡、天氣可用性 */
'use strict';

const SEASON_LENGTH = 60;      // 秒
const SEASON_BLEND = 5;        // 過渡時間（秒）

const SEASONS = {
  dry: {
    name: '乾季', en: 'Dry Season',
    // 數值 = 自動天氣的抽選權重；低於 RARE_BELOW 視為「少見」，手動仍可選但強度減弱
    availability: { sunny: 6, rain: 1, heavy: 0.5, snow: 0.5, thunder: 1, tornado: 2 },
    behavior: { speed: 0.88, spread: 0.74, action: 0.8, rest: 1.6 },
  },
  wet: {
    name: '濕季', en: 'Wet Season',
    availability: { sunny: 3, rain: 4, heavy: 3, snow: 1.5, thunder: 3, tornado: 0.6 },
    behavior: { speed: 1.16, spread: 1.24, action: 1.5, rest: 0.6 },
  },
};
const RARE_BELOW = 0.9;
const RARE_STRENGTH = 0.55;

class SeasonManager {
  constructor(bus) {
    this.bus = bus;
    this.current = 'dry';
    this.elapsed = 0;
    this.wet = 0;              // 對外的連續值：0 = 完全乾季、1 = 完全濕季
    this._from = 0;
    this._t = SEASON_BLEND;
    this.behavior = { ...SEASONS.dry.behavior };
  }

  get remaining() { return Math.max(0, SEASON_LENGTH - this.elapsed); }
  get def() { return SEASONS[this.current]; }

  toggle(manual = true) { this.set(this.current === 'dry' ? 'wet' : 'dry', manual); }

  set(id, manual = true) {
    if (id === this.current) return;
    this.current = id;
    this.elapsed = 0;          // 手動切換後重新計 60 秒
    // 從「目前」的混合值出發，因此過渡到一半再切換也不會跳色
    this._from = this.wet;
    this._t = 0;
    this.bus.emit('season', { id, manual });
  }

  /**
   * 季節過渡演算法：
   *   wet = lerp(起點, 目標, smoothstep(t / 5s))
   * 所有受季節影響的東西（色盤、太陽高度、草高、水塘大小、動物行為參數）
   * 都只讀取 wet / behavior 這兩個連續值，不讀離散的 current，
   * 所以切換時不需要重建場景，也不會動到任何動物的位置或狀態。
   */
  update(dt) {
    this.elapsed += dt;
    if (this.elapsed >= SEASON_LENGTH) this.toggle(false);
    if (this._t < SEASON_BLEND) {
      this._t = Math.min(SEASON_BLEND, this._t + dt);
      this.wet = lerp(this._from, this.current === 'wet' ? 1 : 0, smooth(this._t / SEASON_BLEND));
      const a = SEASONS.dry.behavior, b = SEASONS.wet.behavior;
      for (const k in a) this.behavior[k] = lerp(a[k], b[k], this.wet);
    }
  }

  isRare(weather) { return this.def.availability[weather] < RARE_BELOW; }
  strengthOf(weather) { return this.isRare(weather) ? RARE_STRENGTH : 1; }

  /** 自動天氣：依當季權重抽下一個（不與目前重複）。 */
  drawWeather(except) {
    const table = this.def.availability;
    let total = 0;
    for (const k in table) if (k !== except) total += table[k];
    let r = Math.random() * total;
    for (const k in table) if (k !== except && (r -= table[k]) <= 0) return k;
    return 'sunny';
  }
}
