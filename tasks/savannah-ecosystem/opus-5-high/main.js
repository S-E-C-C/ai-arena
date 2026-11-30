/* ============================================================================
 * main.js — Engine: render loop, layer compositing, adaptive quality, UI
 * ----------------------------------------------------------------------------
 * Single requestAnimationFrame loop, fixed-clamped deltaTime, one shared `env`
 * object (never re-allocated) that every subsystem reads from.
 * ==========================================================================*/
(function (root) {
  'use strict';
  const SAV = root.SAV;
  const { clamp, lerp, approach, rgb } = SAV;

  const PARTICLE_CAPACITY = 2400;

  /**
   * Viewport tier, driven by BOTH axes so a short-but-wide iframe is handled
   * like a small one. Applied before the first layout measurement so the very
   * first frame already uses the right control sizes (and therefore the right
   * stage inset).
   */
  function applySizeClass() {
    const w = window.innerWidth, h = window.innerHeight;
    let s = 'lg';
    if (w < 420 || h < 250) s = 'xs';
    else if (w < 700 || h < 380) s = 'sm';
    else if (w < 1080) s = 'md';
    if (document.body.dataset.size !== s) document.body.dataset.size = s;
    return s;
  }

  class Game {
    constructor() {
      this.canvas = document.getElementById('scene');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.world = new SAV.World();
      this.season = new SAV.SeasonManager();
      this.weather = new SAV.WeatherManager(PARTICLE_CAPACITY);
      this.wild = new SAV.WildlifeManager();

      this.W = 0; this.H = 0; this.dpr = 1;
      this.time = 0;
      this.paused = false;
      this.debug = false;
      this.quality = 1;
      this.fps = 60;
      this.frameMs = 16.7;
      this._qTimer = 0;
      this._last = 0;
      this.uiInset = 36;

      /* the single shared environment record (no per-frame allocation) */
      this.env = {
        dt: 0, time: 0, W: 0, H: 0, scale: 1,
        horizonY: 0, groundTop: 0, groundBottom: 0,
        seasonT: 0, weather: this.weather.params, wind: 0,
        wetness: 0, snowCover: 0, light: 1,
        pal: this.world.pal, quality: 1,
        animals: this.wild.animals, trees: this.world.trees,
        puddles: this.weather.particles.puddles,
        tornado: this.weather.tornado, water: this.world.water,
        world: this.world, behav: this.wild.behav,
      };

      applySizeClass();
      this.resize();
      this.wild.populate(this.env);
      this.env.animals = this.wild.animals;
      this.ui = new UI(this);
      /* re-measure now that the control bar exists at its final size */
      this.resize();
      this.bindEvents();
      this._loop = this.frame.bind(this);
      requestAnimationFrame(this._loop);
    }

    /* ------------------------------------------------------------ layout */
    resize() {
      const host = document.getElementById('stage');
      const w = Math.max(160, host.clientWidth);
      const h = Math.max(120, host.clientHeight);
      const oldW = this.W;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.W = w; this.H = h;

      const bar = document.getElementById('controls');
      this.uiInset = (bar ? bar.offsetHeight : 34) + Math.max(6, h * 0.02);

      const e = this.env;
      e.W = w; e.H = h;
      e.scale = clamp(Math.min(h, w * 0.62) / 540, 0.4, 1.6);
      e.horizonY = Math.round(h * (h < 260 ? 0.42 : 0.47));
      e.groundTop = e.horizonY + h * 0.055;
      e.groundBottom = Math.max(e.groundTop + 18, h - this.uiInset - h * 0.015);
      e.quality = this.quality;

      this.world.generate(e);
      this.weather.particles.clear();
      if (this.wild.animals.length && oldW > 0) {
        /* crossing the narrow/wide threshold changes how many clusters the
           stage can hold; otherwise just rescale the existing cast */
        if (this.wild.castSize(w) !== this.wild.cast) this.wild.populate(e);
        else this.wild.rescale(oldW, w);
        this.env.animals = this.wild.animals;
      }
      e.water = this.world.water;
      e.trees = this.world.trees;
    }

    /* ------------------------------------------------------------ events */
    bindEvents() {
      let rt = 0;
      const onResize = () => {
        clearTimeout(rt);
        rt = setTimeout(() => { this.ui.applySize(); this.resize(); }, 90);
      };
      window.addEventListener('resize', onResize);
      if (window.ResizeObserver) {
        new ResizeObserver(onResize).observe(document.getElementById('stage'));
      }
      document.addEventListener('visibilitychange', () => {
        /* avoid a giant dt (and a particle burst) when returning to the tab */
        this._last = 0;
      });
    }

    /* -------------------------------------------------------------- loop */
    frame(ts) {
      requestAnimationFrame(this._loop);
      if (!this._last) this._last = ts;
      let dt = (ts - this._last) / 1000;
      this._last = ts;
      if (dt > 0.05) dt = 0.05;          // clamp: never simulate a huge step
      if (dt <= 0) dt = 0.0001;

      this.frameMs = lerp(this.frameMs, dt * 1000, 0.08);
      this.fps = 1000 / Math.max(1, this.frameMs);

      if (!this.paused) {
        this.time += dt;
        this.update(dt);
      }
      this.render();
      this.adaptQuality(dt);
      this.ui.tick(dt);
    }

    /** Adaptive quality: if we drop below ~48fps for a while, thin out the
     *  grass and the particle emission; restore it when there is headroom. */
    adaptQuality(dt) {
      this._qTimer += dt;
      if (this._qTimer < 1) return;
      this._qTimer = 0;
      const target = this.fps < 46 ? this.quality - 0.14 : this.fps > 57 ? this.quality + 0.07 : this.quality;
      this.quality = clamp(target, 0.4, 1);
      this.env.quality = this.quality;
    }

    update(dt) {
      const e = this.env;
      e.dt = dt;
      e.time = this.time;

      this.season.update(dt);
      e.seasonT = this.season.t;

      const w = this.weather;
      w.update(dt, e);
      e.weather = w.params;
      e.wind = w.wind;
      e.wetness = w.wetness;
      e.snowCover = w.snowCover;

      this.world.pal.update(e.seasonT, w.params);
      e.light = this.world.pal.bright;
      e.pal = this.world.pal;

      /* wildlife first (reads last frame's funnel position), then the
         funnel re-targets — one frame of lag is invisible and avoids a
         circular dependency */
      this.wild.update(dt, e);
      w.tornado.update(dt, e);
      w.lightning.update(dt, e);
      w.particles.update(dt, e);

      this.world.flash = w.lightning.flash;
      this.world.update(dt, e);
      this.world.ensureSprites(dt);
      this.world.updateBladeColours();
    }

    /**
     * One painter's-algorithm pass over everything that stands on the ground:
     * animals AND the climbable acacias, sorted back-to-front by depth. This
     * is what makes a foreground elephant pass IN FRONT of a mid-ground tree
     * while a far lion walks behind it.
     *
     * A tree hosting a climbing leopard is drawn in three slices — trunk and
     * back canopy, then the cat, then the front canopy — so the leopard reads
     * as perched inside the branches rather than pasted on top of them.
     */
    renderStage(ctx, e) {
      const items = this.depthItems || (this.depthItems = []);
      items.length = 0;
      const animals = this.wild.sorted;
      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        /* a leopard up a tree is drawn together with its tree, below */
        if (a.tree && a.climb > 0.05) continue;
        items.push(a);
      }
      const trees = this.world.trees;
      for (let i = 0; i < trees.length; i++) items.push(trees[i]);
      /* insertion sort — at most ~14 items */
      for (let i = 1; i < items.length; i++) {
        const it = items[i];
        let j = i - 1;
        while (j >= 0 && items[j].z > it.z) { items[j + 1] = items[j]; j--; }
        items[j + 1] = it;
      }
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.species) {
          it.draw(ctx, e, it.x);
          const off = it.ghostOffset(e);
          if (off !== 0) it.draw(ctx, e, it.x + off);
        } else {
          this.world.drawTree(ctx, e, it, false);
          const occ = it.occupied;
          if (occ && occ.tree === it && occ.climb > 0.05) {
            occ.draw(ctx, e, occ.x);
            const off2 = occ.ghostOffset(e);
            if (off2 !== 0) occ.draw(ctx, e, occ.x + off2);
          }
          this.world.drawTree(ctx, e, it, true);
        }
      }
    }

    /* ------------------------------------------------------------ render */
    render() {
      const ctx = this.ctx;
      const e = this.env;
      const wd = this.world;

      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      /* tornado camera shake */
      const sh = this.weather.tornado.shake;
      if (sh > 0.02) {
        ctx.translate(Math.sin(this.time * 41) * sh, Math.cos(this.time * 37) * sh * 0.6);
      }

      /* 1 — sky & atmosphere */
      wd.drawSky(ctx, e);
      wd.drawClouds(ctx, e, false);
      wd.drawMountains(ctx, e);
      wd.drawClouds(ctx, e, true);
      wd.drawBirds(ctx, e);

      /* 2 — ground plane */
      wd.drawGround(ctx, e);
      wd.drawSnowCover(ctx, e);
      wd.drawFarTrees(ctx, e);
      wd.drawBushes(ctx, e);
      wd.drawWater(ctx, e);
      this.weather.particles.drawPuddles(ctx, e, wd.pal);
      wd.drawHeatShimmer(ctx, e);

      /* 3 — mid grass (the animals stand in it) */
      wd.drawBlades(ctx, e, wd.blades, 0.95);

      /* 4 — far-depth precipitation behind the animals */
      this.weather.particles.draw(ctx, e, 0, 0.3);

      /* 5 — wildlife + acacias, one depth-sorted pass */
      this.renderStage(ctx, e);

      /* 6 — near precipitation, funnel, bolt */
      this.weather.particles.draw(ctx, e, 0.3, 1.01);
      this.weather.tornado.draw(ctx, e, wd.pal);
      this.weather.lightning.draw(ctx, e);

      /* 7 — foreground grass (depth) + mood bubbles */
      wd.drawBlades(ctx, e, wd.fgBlades, 1);
      this.wild.drawMoods(ctx, e);

      /* 8 — weather colour grade */
      this.weather.drawOverlays(ctx, e, wd.pal);

      if (this.debug) this.weather.lightning.drawDebug(ctx, e);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    /* ----------------------------------------------------------- actions */
    setWeather(id) {
      if (!this.weather.available(id, this.season.index)) {
        this.ui.toast(SAV.WEATHER[id].name + ' needs the Dry Season');
        return false;
      }
      if (this.weather.set(id, this.season.index)) {
        this.ui.syncWeather();
        this.ui.toast(SAV.WEATHER[id].name);
        return true;
      }
      return false;
    }

    toggleSeason() {
      this.season.toggle(true);
      this.onSeasonChanged(true);
    }

    onSeasonChanged(manual) {
      /* season gate: snow cannot survive the warm wet season */
      if (!this.weather.available(this.weather.id, this.season.index)) {
        this.weather.set('rain', this.season.index);
        this.ui.toast(this.season.name + ' — snow melts into rain');
      } else {
        this.ui.toast(this.season.name + (manual ? '' : ' begins'));
      }
      this.ui.syncWeather();
      this.ui.syncSeason();
    }
  }

  /* =======================================================================
   * UI — compact overlay that stays usable down to a 320x200 iframe
   * ===================================================================== */
  class UI {
    constructor(game) {
      this.g = game;
      this.bar = document.getElementById('controls');
      this.hud = document.getElementById('hud');
      this.hudWeather = document.getElementById('hud-weather');
      this.hudSeason = document.getElementById('hud-season');
      this.hudBar = document.getElementById('hud-bar');
      this.dbg = document.getElementById('debug');
      this.toastEl = document.getElementById('toast');
      this.toastT = 0;
      this.dbgT = 0;
      this.wBtns = Array.prototype.slice.call(document.querySelectorAll('[data-weather]'));
      this.seasonBtn = document.getElementById('btn-season');
      this.seasonLabel = document.getElementById('season-label');

      for (let i = 0; i < this.wBtns.length; i++) {
        const b = this.wBtns[i];
        b.addEventListener('click', () => this.g.setWeather(b.dataset.weather));
      }
      this.seasonBtn.addEventListener('click', () => this.g.toggleSeason());
      document.getElementById('btn-mood').addEventListener('click', (ev) => {
        const w = this.g.wild;
        w.showMood = !w.showMood;
        ev.currentTarget.classList.toggle('on', w.showMood);
        this.toast('Mood ' + (w.showMood ? 'on' : 'off'));
      });
      document.getElementById('btn-debug').addEventListener('click', (ev) => {
        this.g.debug = !this.g.debug;
        ev.currentTarget.classList.toggle('on', this.g.debug);
        this.dbg.classList.toggle('show', this.g.debug);
      });
      document.getElementById('btn-pause').addEventListener('click', (ev) => {
        this.g.paused = !this.g.paused;
        ev.currentTarget.classList.toggle('on', this.g.paused);
        this.toast(this.g.paused ? 'Paused' : 'Running');
      });

      /* keyboard shortcuts */
      window.addEventListener('keydown', (ev) => {
        const k = ev.key.toLowerCase();
        const order = SAV.WEATHER_ORDER;
        if (k >= '1' && k <= '6') { this.g.setWeather(order[+k - 1]); ev.preventDefault(); return; }
        if (k === 's') this.g.toggleSeason();
        else if (k === 'm') document.getElementById('btn-mood').click();
        else if (k === 'd') document.getElementById('btn-debug').click();
        else if (k === 'p' || k === ' ') { document.getElementById('btn-pause').click(); ev.preventDefault(); }
        else if (k === 'h') document.body.classList.toggle('hide-ui');
      });

      this.g.season.onChange = (idx, manual) => {
        if (!manual) this.g.onSeasonChanged(false);
      };
      this.applySize();
      this.syncWeather();
      this.syncSeason();
      document.getElementById('btn-mood').classList.toggle('on', this.g.wild.showMood);
    }

    /** viewport-class switch: icons only in tiny embeds */
    applySize() { return applySizeClass(); }

    syncWeather() {
      const cur = this.g.weather.id;
      const seasonIdx = this.g.season.index;
      for (let i = 0; i < this.wBtns.length; i++) {
        const b = this.wBtns[i];
        const id = b.dataset.weather;
        b.classList.toggle('active', id === cur);
        const ok = this.g.weather.available(id, seasonIdx);
        b.classList.toggle('locked', !ok);
        b.setAttribute('aria-pressed', id === cur ? 'true' : 'false');
      }
      this.hudWeather.textContent = SAV.WEATHER[cur].name;
    }

    syncSeason() {
      const s = this.g.season;
      this.seasonLabel.textContent = s.shortName;
      this.seasonBtn.dataset.season = s.index === 0 ? 'dry' : 'wet';
      this.seasonBtn.title = 'Season: ' + s.name + ' (S)';
      this.hudSeason.textContent = s.shortName;
      document.body.dataset.season = s.index === 0 ? 'dry' : 'wet';
    }

    toast(msg) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add('show');
      this.toastT = 1.9;
    }

    tick(dt) {
      if (this.toastT > 0) {
        this.toastT -= dt;
        if (this.toastT <= 0) this.toastEl.classList.remove('show');
      }
      /* HUD + debug panel at 5Hz — DOM writes are not free, and nothing here
         changes fast enough to need 60Hz */
      this.dbgT += dt;
      if (this.dbgT < 0.2) return;
      this.dbgT = 0;
      const s = this.g.season;
      const frac = 1 - s.remaining / SAV.SEASON_LENGTH;
      this.hudBar.style.transform = 'scaleX(' + frac.toFixed(3) + ')';
      if (this.hudSeason.textContent !== s.shortName) this.syncSeason();

      if (this.g.debug) {
        const g = this.g;
        const pool = g.weather.particles.pool;
        const L = g.weather.lightning;
        const T = g.weather.tornado;
        this.dbg.innerHTML =
          '<b>' + g.fps.toFixed(0) + ' fps</b> · ' + g.frameMs.toFixed(1) + ' ms<br>' +
          'particles ' + pool.activeCount + '/' + pool.capacity +
          ' · free ' + pool.freeCount + '<br>' +
          'pool reuse ' + pool.totalAcquired + ' acq · ' + pool.exhaustedCount + ' denied<br>' +
          'animals ' + g.wild.animals.length + ' (on stage ' + g.wild.onStage + ')' +
          ' · quality ' + g.quality.toFixed(2) + '<br>' +
          'wind ' + g.weather.wind.toFixed(2) + ' · wet ' + g.weather.wetness.toFixed(2) +
          ' · snow ' + g.weather.snowCover.toFixed(2) + '<br>' +
          'season ' + g.season.shortName + ' t=' + g.season.t.toFixed(2) +
          ' · ' + g.season.remaining.toFixed(0) + 's<br>' +
          'bolts ' + L.strikes + ' · sheet ' + L.sheet +
          ' · skipped(no safe gap) ' + L.skipped + ' · aborted ' + L.aborted + '<br>' +
          'safe clearance ' + L.clearance.toFixed(0) + 'px · gap ' +
          (L.closest > 0 ? L.closest.toFixed(0) : '—') + 'px<br>' +
          'tornado ' + (T.strength > 0.01
            ? T.strength.toFixed(2) + ' @x=' + T.x.toFixed(0) + (T.hasTarget ? ' chasing' : '')
            : 'off');
      }
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    root.savannah = new Game();
  });
})(window);
