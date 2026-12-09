/**
 * weather.js — WeatherManager: the six weather types, smooth cross-fades
 * between them, particle emitters, ground wetness / snow cover, rain puddles
 * and the auto-weather mode.  Lightning and the tornado live in their own
 * modules and are owned by the manager.
 */
(function (S) {
  'use strict';
  const { TAU, clamp01, lerp, approach, rand, randInt, chance, hex, mixRGB } = S.utils;
  const KIND = S.KIND;

  const sky3 = (a, b, c) => [hex(a), hex(b), hex(c)];
  /** Resolve a catalogue value that may be a [dry, wet] pair. */
  const seasonal = (v, wet) => (Array.isArray(v) ? lerp(v[0], v[1], wet) : v);

  /**
   * Weather catalogue.  Values given as [dry, wet] pairs are interpolated by
   * the season so the same weather looks and behaves differently in each
   * season (e.g. the dry-season tornado is a rain-less dust devil).
   *   cover      cloud cover 0-1            cloudDark  how stormy the clouds look
   *   sun        visibility of the sun      rain/snow  precipitation intensity
   *   slant      rain angle (vx / vy)       wind       base wind speed (u/s, blows left)
   *   desat/light/tint/tintAmt              colour grade applied to the whole scene
   *   puddle     target fill level of rain puddles
   *   seasons    availability               weight     auto-weather probability weights
   */
  const WEATHERS = {
    sunny: {
      id: 'sunny', key: '1', label: 'Sunny', zh: '晴天',
      sky: null,
      cover: [0.16, 0.36], cloudDark: 0, sun: 1,
      rain: 0, slant: 0, snow: 0, wind: [16, 11], gust: 0.25, fog: 0,
      desat: 0, light: 1, tint: [255, 255, 255], tintAmt: 0,
      puddle: 0, lightning: 0, tornado: 0,
      seasons: { dry: true, wet: true }, weight: { dry: 52, wet: 30 },
      note: 'Clear skies · lions laze, herds roam',
    },
    rain: {
      id: 'rain', key: '2', label: 'Rain', zh: '下雨',
      sky: { dry: sky3('#8d848a', '#b6aba1', '#d6c9ae'), wet: sky3('#6f8ca6', '#9db3c2', '#c9d7d8') },
      cover: [0.62, 0.7], cloudDark: 0.45, sun: 0.1,
      rain: 0.34, slant: 0.14, snow: 0, wind: [26, 24], gust: 0.4, fog: 0.12,
      desat: 0.22, light: 0.88, tint: [96, 116, 138], tintAmt: 0.09,
      puddle: 0.55, lightning: 0, tornado: 0,
      seasons: { dry: true, wet: true }, weight: { dry: 9, wet: 28 },
      note: 'Elephants celebrate · lions sulk · leopards take cover',
    },
    heavy: {
      id: 'heavy', key: '3', label: 'Heavy Rain', zh: '暴雨',
      sky: { dry: sky3('#5f5b64', '#878082', '#ada192'), wet: sky3('#465a70', '#6b8194', '#96a8ad') },
      cover: [0.9, 0.95], cloudDark: 0.72, sun: 0,
      rain: 1, slant: 0.32, snow: 0, wind: [52, 50], gust: 0.7, fog: 0.42,
      desat: 0.32, light: 0.78, tint: [70, 92, 118], tintAmt: 0.14,
      puddle: 1, lightning: 0, tornado: 0,
      seasons: { dry: true, wet: true }, weight: { dry: 3, wet: 18 },
      note: 'Downpour · everyone slows down and huddles',
    },
    snow: {
      id: 'snow', key: '4', label: 'Snow', zh: '下雪',
      sky: { dry: sky3('#8f98b8', '#bdc3d6', '#e7e6ea'), wet: sky3('#8d9ebb', '#bccada', '#e4eaee') },
      cover: [0.78, 0.8], cloudDark: 0.12, sun: 0.08,
      rain: 0, slant: 0, snow: 1, wind: [12, 12], gust: 0.3, fog: 0.3,
      desat: 0.38, light: 0.98, tint: [226, 232, 246], tintAmt: 0.2,
      puddle: 0, lightning: 0, tornado: 0,
      // Snow is a rare cold-snap of the dry season; the humid wet season never freezes.
      seasons: { dry: true, wet: false }, weight: { dry: 5, wet: 0 },
      note: 'Rare cold snap · animals shiver and bunch up',
    },
    storm: {
      id: 'storm', key: '5', label: 'Thunderstorm', zh: '雷暴',
      sky: { dry: sky3('#322c3e', '#574a5a', '#86726e'), wet: sky3('#202841', '#3e4b67', '#6b7b8d') },
      cover: [1, 1], cloudDark: 1, sun: 0,
      rain: 0.8, slant: 0.4, snow: 0, wind: [70, 70], gust: 1, fog: 0.3,
      desat: 0.34, light: 0.68, tint: [52, 62, 100], tintAmt: 0.17,
      puddle: 0.9, lightning: 1, tornado: 0,
      seasons: { dry: true, wet: true }, weight: { dry: 9, wet: 16 },
      note: 'Lightning only strikes safe ground · herds startle',
    },
    tornado: {
      id: 'tornado', key: '6', label: 'Tornado', zh: '龍捲風',
      sky: { dry: sky3('#7c5e3e', '#aa875c', '#d0af7e'), wet: sky3('#404c41', '#6d7959', '#a4a779') },
      cover: [0.95, 1], cloudDark: 0.85, sun: 0,
      rain: [0, 0.28], slant: 0.5, snow: 0, wind: [90, 90], gust: 1, fog: 0.25,
      desat: 0.3, light: 0.72, tint: { dry: [150, 112, 64], wet: [92, 104, 66] }, tintAmt: 0.2,
      puddle: [0, 0.3], lightning: 0, tornado: 1,
      seasons: { dry: true, wet: true }, weight: { dry: 8, wet: 8 },
      note: 'The funnel hunts the nearest animal · run!',
    },
  };
  const WEATHER_ORDER = ['sunny', 'rain', 'heavy', 'snow', 'storm', 'tornado'];

  const RAIN_RATE = 1800;   // drops / s at intensity 1 for the reference view
  const SNOW_RATE = 64;     // flakes / s at intensity 1

  // ------------------------------------------------------------------ puddles (secondary effect of rain)
  /**
   * A small fixed set of puddles anchored to the ground.  They fill while it
   * rains, evaporate afterwards (fastest under the dry-season sun), receive
   * raindrop ripples and are sucked dry by a passing tornado.
   */
  class PuddleField {
    constructor(particles, count) {
      this.particles = particles;
      this.items = [];
      for (let i = 0; i < count; i++) this.items.push({ x: 0, t: 0.5, y: 0, rx: 30, ry: 5, level: 0, cap: 1 });
      this._ready = false;
      this._rippleAcc = 0;
      this._sprayAcc = 0;
      this.meanLevel = 0;
    }

    _place(p, world, xMin, xMax) {
      const z = Math.random();
      p.x = rand(xMin, xMax);
      // keep clear of the waterhole band
      p.t = z < 0.3 ? lerp(0.27, 0.43, z / 0.3) : lerp(0.65, 0.96, (z - 0.3) / 0.7);
      p.rx = rand(16, 44) * world.view.depthScale(p.t);
      p.cap = rand(0.6, 1);
    }

    update(dt, world) {
      const v = world.view, camX = world.cam.x, fx = world.weather.fx, T = world.weather.tornado;
      const n = this.items.length;
      if (!this._ready) {
        for (let i = 0; i < n; i++) {
          // stratified start positions so the puddles are spread over the whole view
          this._place(this.items[i], world, camX + ((i + 0.1) / n) * (v.w + 80) - 40, camX + ((i + 0.9) / n) * (v.w + 80) - 40);
        }
        this._ready = true;
      }
      const rise = 0.09 + fx.rain * 0.24;
      const fall = lerp(0.085, 0.04, world.season.wetness) * (0.4 + fx.sun) + fx.snow * 0.05;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const p = this.items[i];
        const goal = fx.puddle * p.cap;
        p.level = approach(p.level, goal, (goal > p.level ? rise : fall) * dt);
        // recycle: a puddle that scrolled out on the left reappears on newly revealed ground on the right
        if (p.x + p.rx < camX - 30) this._place(p, world, camX + v.w + 30, camX + v.w + 170);
        else if (p.x - p.rx > camX + v.w + 220) this._place(p, world, camX, camX + v.w);
        p.y = v.groundY(p.t);
        p.ry = p.rx * 0.2;
        // secondary tornado effect: the funnel drinks any puddle it crosses
        if (T.grounded && p.level > 0.04) {
          const dx = T.x - p.x, dy = T.y - p.y;
          if (Math.abs(dx) < p.rx + 46 && Math.abs(dy) < 30) {
            p.level = Math.max(0, p.level - 0.55 * dt);
            this._sprayAcc += 26 * dt;
            while (this._sprayAcc >= 1) {
              this._sprayAcc -= 1;
              this.particles.emitSpray(p.x + rand(-p.rx, p.rx) * 0.6, p.y, 1, dx * 1.6, -rand(120, 220), 34, p.y + 2);
            }
          }
        }
        sum += p.level;
      }
      this.meanLevel = sum / n;

      // raindrop rings on puddles and on the waterhole
      if (fx.rain > 0.04) {
        this._rippleAcc += fx.rain * 30 * world.density * dt;
        const ponds = world.terrain.ponds, pondCount = world.terrain.pondCount;
        while (this._rippleAcc >= 1) {
          this._rippleAcc -= 1;
          if (pondCount > 0 && chance(0.4)) {
            const pd = ponds[randInt(0, pondCount - 1)];
            const a = rand(TAU), r = Math.sqrt(Math.random()) * 0.85;
            this.particles.emitRipple(pd.x + Math.cos(a) * pd.rx * r, pd.y + Math.sin(a) * pd.ry * r, rand(4, 9));
          } else {
            const p = this.items[randInt(0, n - 1)];
            if (p.level < 0.15) continue;
            const k = this._scale(p.level);
            const a = rand(TAU), r = Math.sqrt(Math.random()) * 0.8;
            this.particles.emitRipple(p.x + Math.cos(a) * p.rx * k * r, p.y + Math.sin(a) * p.ry * k * r, rand(3, 6.5) * (0.6 + p.t * 0.5));
          }
        }
      }
    }

    _scale(level) { return 0.35 + 0.65 * Math.sqrt(level); }

    /** Fill level of the puddle under world point (x, y), or 0 on dry ground. */
    levelAt(x, y) {
      for (let i = 0; i < this.items.length; i++) {
        const p = this.items[i];
        if (p.level < 0.12) continue;
        const k = this._scale(p.level);
        const dx = (x - p.x) / (p.rx * k), dy = (y - p.y) / (p.ry * k + 1.5);
        if (dx * dx + dy * dy < 1) return p.level;
      }
      return 0;
    }

    draw(ctx, world) {
      const pal = world.palette, ox = world.cam.x;
      for (let pass = 0; pass < 2; pass++) {
        ctx.fillStyle = pass === 0 ? pal.alpha('waterDeep', 0.62) : pal.alpha('skyBot', 0.5);
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < this.items.length; i++) {
          const p = this.items[i];
          if (p.level < 0.03) continue;
          const k = this._scale(p.level);
          const rx = p.rx * k, ry = p.ry * k, x = p.x - ox;
          if (pass === 0) {
            ctx.moveTo(x + rx, p.y);
            ctx.ellipse(x, p.y, rx, ry, 0, 0, TAU);
          } else {
            ctx.moveTo(x - rx * 0.1 + rx * 0.62, p.y - ry * 0.26);
            ctx.ellipse(x - rx * 0.1, p.y - ry * 0.26, rx * 0.62, ry * 0.42, 0, 0, TAU);
          }
          any = true;
        }
        if (any) ctx.fill();
      }
    }
  }

  // ------------------------------------------------------------------ WeatherManager
  class WeatherManager {
    constructor(bus, particles, season) {
      this.bus = bus;
      this.particles = particles;
      this.season = season;
      this.current = 'sunny';
      this.def = WEATHERS.sunny;
      this.previous = null;
      this.changes = 0;
      this.auto = false;
      this.autoTimer = 18;
      this.wind = -16;
      this.time = 0;
      /** Smoothed "current look" of the weather — everything visual reads from here. */
      this.fx = {
        cover: 0, cloudDark: 0, sun: 1, rain: 0, slant: 0, snow: 0, wind: 16, gust: 0, fog: 0,
        desat: 0, light: 1, tintAmt: 0, puddle: 0,
        tint: [255, 255, 255], skyTop: [0, 0, 0], skyMid: [0, 0, 0], skyBot: [0, 0, 0],
        groundWet: 0, snowCover: 0, flash: 0,
      };
      this._goal = {
        cover: 0, cloudDark: 0, sun: 1, rain: 0, slant: 0, snow: 0, wind: 16, gust: 0, fog: 0,
        desat: 0, light: 1, tintAmt: 0, puddle: 0,
        tint: [255, 255, 255], skyTop: [0, 0, 0], skyMid: [0, 0, 0], skyBot: [0, 0, 0],
      };
      this._snapped = false;
      this._seedSnow = false;
      this._acc = { rain: 0, snow: 0, mote: 0, leaf: 0, fly: 0 };
      this.lightning = new S.LightningSystem(bus, particles);
      this.tornado = new S.Tornado(bus, particles);
      this.puddles = new PuddleField(particles, 12);

      // Season → weather availability: a weather that the new season does not allow is replaced.
      bus.on('season:change', (e) => {
        if (!this.isAvailable(this.current, e.season)) {
          const from = this.current;
          this.set(e.season === 'wet' ? 'rain' : 'sunny', 'season');
          this.bus.emit('weather:fallback', { from, to: this.current, season: e.season });
        }
      });
    }

    isAvailable(id, seasonId) {
      const def = WEATHERS[id];
      return !!def && def.seasons[seasonId || this.season.current] !== false;
    }

    /**
     * Switch the (single) active weather.  Nothing is reset: `fx` keeps easing
     * towards the new targets and obsolete particles are retired gracefully.
     */
    set(id, source) {
      const def = WEATHERS[id];
      const src = source || 'user';
      if (!def) return false;
      if (!this.isAvailable(id)) {
        this.bus.emit('weather:denied', { id, season: this.season.current });
        return false;
      }
      if (src === 'user' && this.auto) this.setAuto(false);
      if (id === this.current) return true;
      this.previous = this.current;
      this.current = id;
      this.def = def;
      this.changes++;

      // --- particle clean-up: kinds the new weather no longer emits fade out and return to the pool
      const P = this.particles;
      const rains = Array.isArray(def.rain) ? Math.max(def.rain[0], def.rain[1]) > 0 : def.rain > 0;
      if (!rains) P.retire(KIND.RAIN, 0.45);
      if (def.snow === 0) P.retire(KIND.SNOW, 1.1);
      if (rains || def.snow > 0 || def.tornado) { P.retire(KIND.MOTE, 0.8); P.retire(KIND.BUTTERFLY, 1); }
      this.tornado.setEnabled(!!def.tornado);       // an active funnel ropes out; its debris falls and is recycled
      if (def.lightning) this.lightning.arm();
      if (def.snow > 0) this._seedSnow = true;
      this._acc.rain = 0; this._acc.snow = 0;

      this.bus.emit('weather:change', { id, previous: this.previous, source: src });
      return true;
    }

    setAuto(on) {
      this.auto = !!on;
      this.autoTimer = rand(10, 16);
      this.bus.emit('weather:auto', { auto: this.auto });
    }

    /** Weighted random pick for auto mode (weights depend on the season, e.g. snow is rare and dry-season only). */
    _pickAuto() {
      const s = this.season.current;
      let total = 0;
      for (let i = 0; i < WEATHER_ORDER.length; i++) {
        const d = WEATHERS[WEATHER_ORDER[i]];
        if (d.id !== this.current && this.isAvailable(d.id)) total += d.weight[s];
      }
      let r = Math.random() * total;
      for (let i = 0; i < WEATHER_ORDER.length; i++) {
        const d = WEATHERS[WEATHER_ORDER[i]];
        if (d.id === this.current || !this.isAvailable(d.id)) continue;
        r -= d.weight[s];
        if (r <= 0) return d.id;
      }
      return 'sunny';
    }

    _computeGoal(wet) {
      const d = this.def, g = this._goal;
      g.cover = seasonal(d.cover, wet); g.cloudDark = d.cloudDark; g.sun = d.sun;
      g.rain = seasonal(d.rain, wet); g.slant = d.slant; g.snow = d.snow;
      g.wind = seasonal(d.wind, wet); g.gust = d.gust; g.fog = d.fog;
      g.desat = d.desat; g.tintAmt = d.tintAmt; g.puddle = seasonal(d.puddle, wet);
      // overall brightness also follows the season: glaring dry-season light vs. deeper, moister wet-season tones
      g.light = d.light * lerp(1.04, 0.94, wet);
      if (Array.isArray(d.tint)) { g.tint[0] = d.tint[0]; g.tint[1] = d.tint[1]; g.tint[2] = d.tint[2]; }
      else mixRGB(g.tint, d.tint.dry, d.tint.wet, wet);
      if (d.sky === null) {
        S.Palette.seasonColor(g.skyTop, 'skyTop', wet);
        S.Palette.seasonColor(g.skyMid, 'skyMid', wet);
        S.Palette.seasonColor(g.skyBot, 'skyBot', wet);
      } else {
        mixRGB(g.skyTop, d.sky.dry[0], d.sky.wet[0], wet);
        mixRGB(g.skyMid, d.sky.dry[1], d.sky.wet[1], wet);
        mixRGB(g.skyBot, d.sky.dry[2], d.sky.wet[2], wet);
      }
    }

    update(dt, world) {
      const fx = this.fx, g = this._goal, wet = world.season.wetness;
      this.time += dt;
      this._computeGoal(wet);

      // --- smooth cross-fade of every visual parameter (exponential easing, frame-rate independent)
      if (!this._snapped) {
        for (const k in g) {
          if (Array.isArray(g[k])) { fx[k][0] = g[k][0]; fx[k][1] = g[k][1]; fx[k][2] = g[k][2]; } else fx[k] = g[k];
        }
        this._snapped = true;
      } else {
        const kv = 1 - Math.exp(-1.25 * dt), kf = 1 - Math.exp(-2.3 * dt);
        fx.cover += (g.cover - fx.cover) * kv;
        fx.cloudDark += (g.cloudDark - fx.cloudDark) * kv;
        fx.sun += (g.sun - fx.sun) * kv;
        fx.fog += (g.fog - fx.fog) * kv;
        fx.desat += (g.desat - fx.desat) * kv;
        fx.light += (g.light - fx.light) * kv;
        fx.tintAmt += (g.tintAmt - fx.tintAmt) * kv;
        fx.wind += (g.wind - fx.wind) * kv;
        fx.gust += (g.gust - fx.gust) * kv;
        fx.puddle += (g.puddle - fx.puddle) * kv;
        fx.rain += (g.rain - fx.rain) * kf;
        fx.slant += (g.slant - fx.slant) * kf;
        fx.snow += (g.snow - fx.snow) * kf;
        for (let i = 0; i < 3; i++) {
          fx.tint[i] += (g.tint[i] - fx.tint[i]) * kv;
          fx.skyTop[i] += (g.skyTop[i] - fx.skyTop[i]) * kv;
          fx.skyMid[i] += (g.skyMid[i] - fx.skyMid[i]) * kv;
          fx.skyBot[i] += (g.skyBot[i] - fx.skyBot[i]) * kv;
        }
        if (fx.rain < 0.004 && g.rain === 0) fx.rain = 0;
        if (fx.snow < 0.004 && g.snow === 0) fx.snow = 0;
      }

      // --- slow ground memory: soaked earth and snow cover build up and fade away
      if (fx.rain > 0.05) fx.groundWet = Math.min(1, fx.groundWet + fx.rain * 0.24 * dt);
      else fx.groundWet = Math.max(0, fx.groundWet - dt * lerp(0.065, 0.03, wet) * (0.5 + fx.sun));
      if (fx.snow > 0.3) fx.snowCover = Math.min(1, fx.snowCover + (dt / 15) * fx.snow);
      else fx.snowCover = Math.max(0, fx.snowCover - dt * (0.1 + fx.rain * 0.5 + fx.sun * 0.08));

      // --- wind (blows towards -x) with gusts
      const gustWave = Math.sin(this.time * 0.7) + 0.5 * Math.sin(this.time * 1.9 + 1.3);
      this.wind = -fx.wind * (1 + fx.gust * 0.3 * gustWave);

      this._emit(dt, world);
      this.lightning.update(dt, world);
      fx.flash = this.lightning.flash;
      this.tornado.update(dt, world);
      this.puddles.update(dt, world);

      // --- auto mode: season-weighted random weather every 16-26 s
      if (this.auto) {
        this.autoTimer -= dt;
        if (this.autoTimer <= 0) {
          this.set(this._pickAuto(), 'auto');
          this.autoTimer = rand(16, 26);
        }
      }
    }

    // ------------------------------------------------------------------ particle emitters
    _emit(dt, world) {
      const fx = this.fx, P = this.particles, v = world.view, camX = world.cam.x, acc = this._acc;
      const density = world.density, wet = world.season.wetness;
      const groundSpan = v.h - v.groundTop + 10;

      // rain
      if (fx.rain > 0.01) {
        acc.rain += fx.rain * RAIN_RATE * density * dt;
        let budget = 90; // never spawn a burst after a long frame
        const slant = -(fx.slant * (1 + 0.25 * Math.sin(this.time * 1.3)));
        while (acc.rain >= 1 && budget-- > 0) {
          acc.rain -= 1;
          const p = P.spawn(KIND.RAIN);
          if (p === null) { acc.rain = 0; break; }
          const depth = Math.random();
          const speed = lerp(520, 880, depth) * (1 + 0.2 * fx.rain);
          p.depth = depth;
          p.floor = v.groundTop + 4 + Math.pow(depth, 0.85) * groundSpan;
          p.vy = speed;
          p.vx = speed * slant;
          // start above the frame so the drop lands at a uniformly random x inside the view
          const fall = (p.floor + 20) / speed;
          p.x = camX + rand(-70, v.w + 70) - p.vx * fall;
          p.y = -20;
          p.tint = depth < 0.34 ? 0 : depth < 0.72 ? 1 : 2;
          p.size = (0.016 + 0.02 * depth) * (1 + 0.35 * fx.rain);   // streak length in seconds of travel
          p.mode = chance(0.55) ? 1 : 0;         // 1 = leaves a splash
        }
        if (acc.rain > 200) acc.rain = 200;
      }

      // snow
      if (this._seedSnow) {
        // fill the air immediately so the switch is visible at once (flakes fade in)
        this._seedSnow = false;
        const count = Math.round(130 * density);
        for (let i = 0; i < count; i++) {
          const p = this._spawnFlake(world, groundSpan);
          if (p === null) break;
          p.y = rand(0, p.floor);
          p.fade = 0.02;
        }
      }
      if (fx.snow > 0.02) {
        acc.snow += fx.snow * SNOW_RATE * density * dt;
        let budget = 20;
        while (acc.snow >= 1 && budget-- > 0) {
          acc.snow -= 1;
          if (this._spawnFlake(world, groundSpan) === null) { acc.snow = 0; break; }
        }
      }

      // ambient life in fair weather: dust motes (dry) / pollen (wet)
      const fair = fx.sun * (1 - clamp01(fx.rain * 4)) * (1 - fx.snow);
      if (fair > 0.05) {
        acc.mote += fair * lerp(5.2, 3.6, wet) * density * dt;
        while (acc.mote >= 1) {
          acc.mote -= 1;
          const p = P.spawn(KIND.MOTE);
          if (p === null) break;
          p.x = camX + rand(-40, v.w + 40);
          p.y = rand(v.horizon - 90, v.groundBottom);
          p.c = rand(-9, -2); p.d = rand(-4, 1.5);
          p.vx = p.c; p.vy = p.d;
          p.a = rand(TAU); p.b = rand(1, 3);
          p.size = rand(0.9, 1.9);
          p.alpha = rand(0.35, 0.78);
          p.maxLife = rand(6, 11);
          p.tint = wet > 0.5 ? 1 : 0;
        }
        // wet-season butterflies
        acc.fly += fair * wet * 0.55 * dt;
        while (acc.fly >= 1) {
          acc.fly -= 1;
          const p = P.spawn(KIND.BUTTERFLY);
          if (p === null) break;
          p.x = camX + v.w * rand(0.05, 1.02);
          p.floor = v.groundBottom - 4;
          p.y = rand(p.floor - 110, p.floor);
          p.vx = rand(-8, 9);
          p.a = rand(TAU); p.b = rand(15, 22);
          p.c = rand(10); p.d = rand(TAU);
          p.size = rand(2.6, 4.2);
          p.tint = randInt(0, 4);
          p.maxLife = rand(9, 15);
        }
      }

      // wind-blown leaves and dry grass: more of them in the dry season and in strong wind
      const windy = Math.max(0, Math.abs(this.wind) - 12) / 40;
      acc.leaf += (0.12 + (1 - wet) * 0.45) * windy * 5 * density * dt;
      while (acc.leaf >= 1) {
        acc.leaf -= 1;
        const p = P.spawn(KIND.LEAF);
        if (p === null) break;
        p.x = camX + (windy > 0.6 ? v.w + rand(10, 60) : rand(0.2, 1.05) * v.w);
        p.y = rand(v.horizon - 30, v.groundBottom - 8);
        p.floor = Math.min(v.groundBottom, p.y + rand(18, 70));
        p.c = rand(1.2, 2.4);
        p.vx = this.wind * p.c; p.vy = 0;
        p.a = rand(TAU); p.b = rand(3, 6);
        p.rot = rand(TAU); p.spin = rand(-7, 7);
        p.size = rand(1.8, 3.4);
        p.tint = wet > 0.5 ? 1 : (chance(0.6) ? 0 : 2);
        p.maxLife = rand(3, 6.5);
      }
    }

    _spawnFlake(world, groundSpan) {
      const p = this.particles.spawn(KIND.SNOW);
      if (p === null) return null;
      const v = world.view;
      const depth = Math.random();
      p.depth = depth;
      p.floor = v.groundTop + 6 + Math.pow(depth, 0.8) * groundSpan;
      p.d = lerp(34, 84, depth) * rand(0.85, 1.15);   // terminal fall speed
      p.vy = p.d; p.vx = 0;
      p.a = rand(TAU); p.b = rand(0.8, 2.2); p.c = rand(6, 18) * (0.5 + depth);
      p.size = lerp(0.8, 2.5, depth) * rand(0.8, 1.2);
      p.tint = depth < 0.34 ? 0 : depth < 0.72 ? 1 : 2;
      p.x = world.cam.x + rand(-80, v.w + 110);
      p.y = -6;
      return p;
    }
  }

  S.WEATHERS = WEATHERS;
  S.WEATHER_ORDER = WEATHER_ORDER;
  S.PuddleField = PuddleField;
  S.WeatherManager = WeatherManager;
})(window.Savanna = window.Savanna || {});
