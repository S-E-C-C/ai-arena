/*
 * main.js — entry point and game loop.
 *
 * Frame order (update)
 *   season -> weather -> ecology -> emission -> sky/landscape -> animals
 *   -> tornado -> lightning -> particles
 *
 * Frame order (draw)
 *   sky -> far hills -> ground -> waterhole/puddles -> splashes -> grass
 *   -> depth-sorted {trees, animals, tornado} -> particle FX -> bolts
 *   -> air particles -> colour and light overlays -> debug overlay
 *
 * Timing: requestAnimationFrame with a clamped deltaTime (max 50 ms), so a tab
 * switch or a slow frame cannot teleport the animals or flood the particle pools.
 */
(function () {
  'use strict';

  const NS = window.Savanna;
  const { Random, Track, SeasonManager, WeatherManager, ParticleSystem, LightningController, Tornado, Lion, Elephant, Leopard, Sky, Landscape, createEco, computeEco, rgb, Num, WEATHER } = NS;

  const params = new URLSearchParams(window.location.search);
  const SEED = params.has('seed') ? parseInt(params.get('seed'), 10) || 1 : (Math.random() * 0x7fffffff) | 0;
  const DEBUG_DEFAULT = params.has('debug');

  const TRACK_MARGIN = 160;   // ring margin in units (scaled by s): wide enough for the largest body
  const MAX_DT = 0.05;

  class Game {
    constructor(canvas, stage) {
      this.canvas = canvas;
      this.stage = stage;
      this.ctx = canvas.getContext('2d');
      this.seed = SEED;
      this.rng = new Random(SEED);

      this.season = new SeasonManager({ period: 60, transitionTime: 4 });
      this.weather = new WeatherManager();
      this.fx = new ParticleSystem();
      this.sky = new Sky(this.rng);
      this.land = new Landscape(this.rng);
      this.track = new Track();
      this.eco = createEco();
      this.lightning = new LightningController();
      this.tornado = new Tornado();
      this.animals = [];
      this.drawables = [];

      this.time = 0;
      this.debug = DEBUG_DEFAULT;
      this.running = false;
      this.raf = 0;
      this.last = 0;
      this.hooks = {};
      this.stats = { frames: 0, fps: 0, elapsed: 0, frameMs: 0 };

      this.W = 1;
      this.H = 1;
      this.s = 1;
      this.dpr = 1;

      // One shared object describes the frame to every system. It keeps the
      // update and draw code on the same vocabulary.
      this.world = {
        W: 1,
        H: 1,
        s: 1,
        yH: 0.5,
        t: 0,
        wind: 0,
        wetness: 0,
        rng: this.rng,
        fx: this.fx,
        track: this.track,
        waterhole: this.land.waterhole,
        trees: this.land.trees,
        animals: this.animals,
        tornado: this.tornado,
        env: this.weather.env,
        pal: this.season.palette,
        laneToY: (lane) => this.land.laneToY(lane),
        depthScale: (lane) => this.land.depthScale(lane),
      };

      this.fx.onRainLand = (x, y, size) => this.land.feedRain(x, y, size);
      this.season.onChange((season, reason) => this._onSeasonChanged(season, reason));
      this.weather.onChange((id, prev, reason) => this._onWeatherChanged(id, prev, reason));

      this.resize();
      this._spawnAnimals();
      this.drawables = this.land.trees.concat(this.animals, [this.tornado]);
      this.world.animals = this.animals;
    }

    on(name, fn) {
      this.hooks[name] = fn;
    }

    _emit(name, ...args) {
      const fn = this.hooks[name];
      if (fn) fn(...args);
    }

    notify(text) {
      this._emit('toast', text);
    }

    /* ----------------------------------------------------------- user input */

    /** Used by the HUD. Returns {ok, reason}. */
    requestWeather(id) {
      const res = this.weather.set(id, this.season.season, 'user');
      if (!res.ok && res.reason === 'unavailable') {
        const label = WEATHER[id].label;
        this.notify(`${label} is not available in the ${this.season.season === 'dry' ? 'dry' : 'wet'} season.`);
      }
      return res;
    }

    toggleSeason() {
      this.season.toggle();
    }

    _onSeasonChanged(season, reason) {
      const replaced = this.weather.enforce(season, 'season');
      if (replaced) {
        this.notify(`${season === 'wet' ? 'Wet' : 'Dry'} season: ${WEATHER[replaced].label} takes over.`);
      } else {
        this.notify(season === 'wet' ? 'Wet season: the rains arrive.' : 'Dry season: the grass turns gold.');
      }
      this._emit('season', season, reason);
    }

    _onWeatherChanged(id, prev, reason) {
      const target = WEATHER[id].target;
      // Recycling: particle types that the new weather does not need fade out and
      // return to their pools. Rain drops stop being replenished automatically,
      // because their emission rate follows the smoothed env.rain.
      if (target.snow === 0) this.fx.retire('snow', 1.6);
      if (target.rain === 0) this.fx.retire('rain', 0.6);
      this.tornado.setWanted(id === 'tornado');
      this._emit('weather', id, prev, reason);
    }

    /* ---------------------------------------------------------- layout */

    resize() {
      const rect = this.stage.getBoundingClientRect();
      const W = Math.max(1, Math.round(rect.width));
      const H = Math.max(1, Math.round(rect.height));
      // Cap the backing store on big screens to keep the fill rate reasonable.
      this.dpr = Math.min(window.devicePixelRatio || 1, W * H > 700000 ? 1.25 : 2);
      this.canvas.width = Math.round(W * this.dpr);
      this.canvas.height = Math.round(H * this.dpr);

      const oldM = this.track.margin;
      const oldL = this.track.length;
      const s = Num.clamp(H / 520, 0.45, 1.45);
      this.W = W;
      this.H = H;
      this.s = s;
      this.track.resize(W, TRACK_MARGIN * s);

      // Keep every animal at the same relative spot on the ring when the size changes.
      if (this.animals.length > 0 && oldL > 0) {
        for (const a of this.animals) {
          const u = (a.x + oldM) / oldL;
          a.x = this.track.wrap(u * this.track.length - this.track.margin);
        }
      }

      this.land.resize(W, H, s);
      this.sky.resize(W, H, s);
      this.world.W = W;
      this.world.H = H;
      this.world.s = s;
      this.world.yH = this.land.yH;
    }

    _spawnAnimals() {
      const rng = this.rng;
      const W = this.W;
      const s = this.s;
      const lion0 = new Lion({ x: W * 0.24, lane: 0.42, maned: true, coat: 0, rng });
      const lion1 = new Lion({ x: W * 0.24 - 40 * s, lane: 0.47, leader: lion0, gapUnits: 40, coat: 1, rng });
      const ele0 = new Elephant({ x: W * 0.5, lane: 0.72, rng });
      const ele1 = new Elephant({ x: W * 0.5 - 52 * s, lane: 0.76, calf: true, leader: ele0, gapUnits: 52, rng });
      const leo0 = new Leopard({ x: W * 0.82, lane: 0.34, rng });
      const leo1 = new Leopard({ x: W * 0.12, lane: 0.6, rng });
      this.animals.length = 0;
      this.animals.push(lion0, lion1, ele0, ele1, leo0, leo1); // order matters: leaders first
    }

    /* ----------------------------------------------------------- loop */

    start() {
      if (this.running) return;
      this.running = true;
      this.last = performance.now();
      this.raf = requestAnimationFrame((t) => this._frame(t));
    }

    stop() {
      this.running = false;
      cancelAnimationFrame(this.raf);
    }

    _frame(now) {
      if (!this.running) return;
      let dt = (now - this.last) / 1000;
      this.last = now;
      dt = Num.clamp(dt, 0, MAX_DT);
      this.update(dt);
      this.draw();
      this._measure(dt);
      this.raf = requestAnimationFrame((t) => this._frame(t));
    }

    _measure(dt) {
      const st = this.stats;
      st.frames++;
      st.elapsed += dt;
      st.frameMs = dt * 1000;
      if (st.elapsed >= 0.5) {
        st.fps = st.frames / st.elapsed;
        st.frames = 0;
        st.elapsed = 0;
      }
    }

    /* ---------------------------------------------------------- update */

    update(dt) {
      this.time += dt;
      const world = this.world;
      world.t = this.time;

      this.season.update(dt);
      const wet = this.season.eased;
      this.weather.update(dt, wet);
      const env = this.weather.env;
      computeEco(this.eco, wet, env);

      world.wetness = wet;
      world.wind = env.wind;
      this.weather.emit(this.fx, dt, world);

      this.sky.update(dt, env);
      this.land.update(dt, env);

      for (let i = 0; i < this.animals.length; i++) {
        this.animals[i].update(dt, world, this.eco);
      }
      this.tornado.update(dt, world, this.animals, this.eco);
      this.lightning.update(dt, env.storm, this.animals, world);
      this.fx.update(dt, world);

      this._emit('tick', this);
    }

    /* ------------------------------------------------------------ draw */

    draw() {
      const g = this.ctx;
      const W = this.W;
      const H = this.H;
      const s = this.s;
      const world = this.world;
      const env = this.weather.env;
      const pal = this.season.palette;
      const yH = this.land.yH;

      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      // Sky, sun and far clouds.
      this.sky.drawBackground(g, pal, env, W, H, yH);
      this.sky.drawSun(g, pal, env, s, W, H);
      this.sky.drawClouds(g, pal, env, s, 0);

      // Far landscape, then the near cloud layer, birds and horizon haze.
      this.land.drawFar(g, world);
      this.sky.drawClouds(g, pal, env, s, 1);
      this.sky.drawBirds(g, env, W, H, s, world.t);
      this.sky.drawHaze(g, pal, env, W, yH, s);

      // Ground and ground-level details.
      this.land.drawGround(g, world);
      this.land.drawWaterhole(g, world);
      this.land.drawPuddles(g, world);
      this.fx.drawGround(g, world);
      this.land.drawTufts(g, world);

      // Depth-sorted entities: back to front by feet line.
      this._sortDrawables();
      for (let i = 0; i < this.drawables.length; i++) {
        const item = this.drawables[i];
        if (item === this.tornado) item.draw(g, world);
        else item.drawSelf(g, world);
      }

      this.fx.drawFx(g, world);
      this.lightning.draw(g, world);
      this.fx.drawAir(g, world);

      this._drawOverlays(g, env, W, H);
      if (this.debug) this._drawDebug(g, W, H);
    }

    _sortDrawables() {
      const a = this.drawables;
      for (let i = 1; i < a.length; i++) {
        const cur = a[i];
        const key = cur.y;
        let j = i - 1;
        while (j >= 0 && a[j].y > key) {
          a[j + 1] = a[j];
          j--;
        }
        a[j + 1] = cur;
      }
    }

    /** Darkening, weather tint, lightning flash and vignette. */
    _drawOverlays(g, env, W, H) {
      const dark = Num.clamp(env.dark * 0.95 + this.season.eased * 0.05, 0, 0.7);
      if (dark > 0.005) {
        g.fillStyle = `rgba(12,16,30,${dark.toFixed(3)})`;
        g.fillRect(0, 0, W, H);
      }
      if (env.tintA > 0.003) {
        g.fillStyle = rgb(env.tint, env.tintA.toFixed(3));
        g.fillRect(0, 0, W, H);
      }
      const flash = this.lightning.flash;
      if (flash > 0.01) {
        g.fillStyle = `rgba(225,235,255,${(0.5 * flash).toFixed(3)})`;
        g.fillRect(0, 0, W, H);
      }
      const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.32)');
      g.fillStyle = vg;
      g.fillRect(0, 0, W, H);
    }

    /** Debug overlay: FPS, particle budget, lightning safety and the safe zones. */
    _drawDebug(g, W, H) {
      const st = this.stats;
      const ls = this.lightning.stats;
      const counts = this.fx.stats();
      const parts = Object.keys(counts)
        .filter((k) => counts[k][0] > 0)
        .map((k) => `${k} ${counts[k][0]}/${counts[k][1]}`)
        .join('  ');
      const lines = [
        `FPS ${st.fps.toFixed(0)}  frame ${st.frameMs.toFixed(1)} ms`,
        `particles ${this.fx.totalActive()}  ${parts || '-'}`,
        `animals ${this.animals.length}  weather ${this.weather.current}  season ${this.season.season} (${this.season.eased.toFixed(2)})`,
        `strikes ${ls.strikes}  no-safe-zone ${ls.skipped}  violations ${ls.violations}  min clearance ${isFinite(ls.minClearance) ? ls.minClearance.toFixed(1) : '-'} px`,
        `seed ${this.seed}  (press D to hide)`,
      ];
      g.save();
      g.font = '11px ui-monospace, Menlo, monospace';
      g.textBaseline = 'top';
      const lh = 14;
      const boxW = Math.min(W - 12, 560);
      g.fillStyle = 'rgba(8,10,16,0.66)';
      g.fillRect(6, 6, boxW, lines.length * lh + 8);
      g.fillStyle = '#e9f3ff';
      for (let i = 0; i < lines.length; i++) {
        g.fillText(lines[i], 12, 10 + i * lh);
      }
      // Safe-zone strip (free = green, danger = red) at the bottom of the scene.
      const y = H - 6;
      g.fillStyle = 'rgba(200,40,40,0.55)';
      g.fillRect(0, y - 3, W, 3);
      g.fillStyle = 'rgba(60,220,120,0.9)';
      for (let i = 0; i < this.lightning.freeCount; i++) {
        const lo = this.lightning.fLo[i];
        const hi = this.lightning.fHi[i];
        g.fillRect(lo, y - 3, hi - lo, 3);
      }
      g.restore();
    }

    /* ----------------------------------------------------- visibility */

    setVisible(visible) {
      if (visible) this.start();
      else this.stop();
    }

    /** Rebuilds the layout after a viewport change. Called by ResizeObserver. */
    handleResize() {
      this.resize();
      this._emit('resize', this.W, this.H);
    }
  }

  /* ---------------------------------------------------------- bootstrap */

  function boot() {
    const canvas = document.getElementById('scene');
    const stage = document.getElementById('stage');
    if (!canvas || !stage) return;
    const game = new Game(canvas, stage);
    window.savannah = game; // handy in the console: savannah.requestWeather('storm')
    NS.hud = new NS.HUD(game, document);

    if (window.ResizeObserver) {
      new ResizeObserver(() => game.handleResize()).observe(stage);
    } else {
      window.addEventListener('resize', () => game.handleResize());
    }
    if (window.IntersectionObserver) {
      new IntersectionObserver((entries) => {
        game.setVisible(entries.some((e) => e.isIntersecting));
      }).observe(canvas);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) game.stop();
      else game.start();
    });
    game.start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
