'use strict';
/* ==========================================================================
 * weather.js — 天氣系統（State 模式）
 *   WeatherManager 同一時間只持有一個天氣狀態；切換時：
 *     exit() 舊狀態 → 粒子圖層淡出回收 → enter() 新狀態
 *   雲量、雨勢、風力、天空色等參數會平滑追趕新天氣的目標值，畫面因此不會跳變。
 *
 *   季節決定天氣的「可用性」：ODDS 是自動天氣模式的出現機率，VIGOR 是該季的強度。
 *   例如乾季的雪既少見（機率低）又稀薄（強度只有一半）。
 * ========================================================================== */
(() => {
  const { damp, rand, hex, mixRGB } = SV;

  const sky = (top, mid, low, amb) => ({ top: hex(top), mid: hex(mid), low: hex(low), amb: hex(amb) });

  const WEATHERS = {
    sunny: { zh: '晴天', en: 'Sunny', overcast: 0, cloud: 0.36, dark: 0, rain: 0, snow: 0, storm: 0, wind: 0.2 },
    rain: {
      zh: '下雨', en: 'Rain', overcast: 0.76, cloud: 0.9, dark: 0.45, rain: 0.42, snow: 0, storm: 0, wind: 0.4,
      ...sky('#5f7687', '#93abb3', '#c6cfc6', '#bccad2'),
    },
    heavy: {
      zh: '豪雨', en: 'Heavy Rain', overcast: 0.98, cloud: 1, dark: 0.82, rain: 1, snow: 0, storm: 0.18, wind: 0.86,
      ...sky('#36454f', '#5b6f7a', '#8d9ea0', '#8b9eae'),
    },
    snow: {
      zh: '下雪', en: 'Snow', overcast: 0.86, cloud: 0.86, dark: 0.12, rain: 0, snow: 1, storm: 0, wind: 0.26,
      ...sky('#8496b6', '#b4c3d8', '#e6eaee', '#ecf1fa'),
    },
    thunder: {
      zh: '雷暴', en: 'Thunderstorm', overcast: 1, cloud: 1, dark: 1, rain: 0.68, snow: 0, storm: 1, wind: 0.74,
      ...sky('#1d2339', '#414b6c', '#96877f', '#868fae'),
    },
    tornado: {
      zh: '龍捲風', en: 'Tornado', overcast: 0.94, cloud: 1, dark: 0.86, rain: 0, snow: 0, storm: 0.55, wind: 1.1,
      ...sky('#3a4038', '#7c7a55', '#d0b566', '#bbac86'),
    },
  };
  const ORDER = Object.keys(WEATHERS);

  const ODDS = {
    dry: { sunny: 5, rain: 1.2, heavy: 0.5, snow: 0.35, thunder: 1, tornado: 1.6 },
    wet: { sunny: 2.6, rain: 3.4, heavy: 2.4, snow: 1.1, thunder: 2.2, tornado: 0.8 },
  };
  const VIGOR = {
    dry: { sunny: 1, rain: 0.8, heavy: 0.88, snow: 0.5, thunder: 0.92, tornado: 1 },
    wet: { sunny: 1, rain: 1, heavy: 1, snow: 1, thunder: 1, tornado: 0.9 },
  };
  const SCALARS = ['overcast', 'cloud', 'dark', 'rain', 'snow', 'storm', 'wind'];
  const SCALED = new Set(['rain', 'snow', 'wind']); // 受季節強度影響的參數
  const CHANNELS = ['top', 'mid', 'low', 'amb'];

  // ======================================================================
  // 天氣狀態：宣告自己使用哪些粒子圖層，以及每幀如何發射粒子
  // ======================================================================
  class Weather {
    constructor(manager) {
      this.m = manager;
      this.fx = manager.particles;
      this.layers = [];
    }
    enter() {}
    exit() {}
    update() {}
  }

  class Sunny extends Weather {
    constructor(m) {
      super(m);
      this.layers = [this.fx.mote];
    }
    update(dt, env) {
      const wet = env.seasonBlend > 0.5;
      const want = this.fx.quota(wet ? 12 : 30);
      if (this.fx.mote.count < want && Math.random() < dt * 9) this.fx.mote.mote(this.m.view, wet);
    }
  }

  class Rain extends Weather {
    constructor(m) {
      super(m);
      this.layers = [this.fx.rain, this.fx.splash, this.fx.ripple];
      this.debt = 0;
    }
    update(dt, env) {
      this.fx.rain.fill(this.fx.quota(960 * env.rain), env, this.m.view);
      // 雨點打在水塘與積水上的漣漪
      this.debt += dt * (8 + env.rain * 46);
      while (this.debt > 1) {
        this.debt--;
        const p = this.m.scenery.randomWater();
        if (p) this.fx.ripple.ring(p.x, p.y, rand(4, 10) * p.s);
      }
    }
  }
  class HeavyRain extends Rain {}
  class Thunderstorm extends Rain {
    enter() {
      this.m.lightning.next = 0.8;
    }
  }

  class Snow extends Weather {
    constructor(m) {
      super(m);
      this.layers = [this.fx.snow];
    }
    enter() {
      // 雪花飄落很慢，先灑滿整個天空再淡入，不必等它們從頂端落下
      if (this.fx.snow.count === 0) this.fx.snow.fade = 0;
      this.fx.snow.fill(this.fx.quota(230 * VIGOR[this.m.season][this.m.name]), this.m.env, this.m.view, true);
    }
    update(dt, env) {
      this.fx.snow.fill(this.fx.quota(430 * env.cold), env, this.m.view, false);
    }
  }

  class TornadoWeather extends Weather {
    constructor(m) {
      super(m);
      this.layers = [this.fx.debris];
    }
    enter() {
      this.m.tornado.spawn(this.m.animals);
    }
  }

  const CLASSES = { sunny: Sunny, rain: Rain, heavy: HeavyRain, snow: Snow, thunder: Thunderstorm, tornado: TornadoWeather };

  // ======================================================================
  // WeatherManager
  // ======================================================================
  class WeatherManager {
    constructor({ view, bus, particles, season, scenery, env }) {
      Object.assign(this, { view, bus, particles, scenery, env });
      this.season = season.current;
      this.animals = []; // 由主程式指定，龍捲風成形時用來挑選空地
      this.name = 'sunny';
      this.lightning = new SV.LightningSystem({ view, bus, particles, scenery });
      this.tornado = new SV.Tornado({ view, bus, particles });
      this.states = {};
      for (const k of ORDER) this.states[k] = new CLASSES[k](this);
      this.state = this.states.sunny;

      const first = WEATHERS.sunny;
      const base = WEATHERS.rain;
      this.now = { name: 'sunny' };
      for (const k of SCALARS) this.now[k] = first[k];
      for (const c of CHANNELS) this.now[c] = base[c].slice();

      this.auto = false;
      this.autoIn = 12;
      bus.on('season', ({ season: s }) => {
        this.season = s;
      });
    }

    get spec() {
      return WEATHERS[this.name];
    }
    /** 該季少見的天氣（介面會加註記） */
    isRare(name, season = this.season) {
      return ODDS[season][name] < 0.6;
    }

    set(name, manual = true) {
      if (!WEATHERS[name]) return;
      if (manual) this.setAuto(false);
      if (name === this.name) return;
      const previous = this.state;
      previous.exit();
      this.name = name;
      this.state = this.states[name];
      this.now.name = name;
      this.particles.switchTo(this.state.layers, previous.layers);
      this.state.enter();
      this.bus.emit('weather', { name, manual });
    }

    setAuto(on) {
      if (this.auto === on) return;
      this.auto = on;
      this.autoIn = 5;
      this.bus.emit('auto', { on });
    }

    /** 自動天氣：依季節機率加權抽選下一種天氣 */
    rollNext() {
      const odds = ODDS[this.season];
      let total = 0;
      for (const k of ORDER) if (k !== this.name) total += odds[k];
      let r = Math.random() * total;
      for (const k of ORDER) {
        if (k === this.name) continue;
        r -= odds[k];
        if (r <= 0) return k;
      }
      return 'sunny';
    }

    update(dt, env, wildlife) {
      if (this.auto) {
        this.autoIn -= dt;
        if (this.autoIn <= 0) {
          this.autoIn = rand(13, 21);
          this.set(this.rollNext(), false);
        }
      }

      const target = WEATHERS[this.name];
      const vigor = VIGOR[this.season][this.name];
      const { now } = this;
      for (const k of SCALARS) now[k] = damp(now[k], target[k] * (SCALED.has(k) ? vigor : 1), 1.35, dt);
      // 晴天沒有自己的天空色：只讓雲量退去，露出底下的季節色盤
      if (target.top) {
        const k = 1 - Math.exp(-1.7 * dt);
        for (const c of CHANNELS) mixRGB(now[c], target[c], k, now[c]);
      }

      this.state.update(dt, env);
      this.tornado.update(dt, this.name === 'tornado', wildlife.animals, wildlife.slowestPace());
      env.flash = this.lightning.update(dt, this.name === 'thunder', wildlife.hazards());
    }
  }

  SV.WEATHERS = WEATHERS;
  SV.WEATHER_ORDER = ORDER;
  SV.WeatherManager = WeatherManager;
})();
