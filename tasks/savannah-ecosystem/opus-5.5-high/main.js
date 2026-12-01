/* =====================================================================
 * main.js — SavannahApp (world, game loop, render pipeline) + UI.
 *
 * Loop: requestAnimationFrame → dt (seconds, clamped to 50 ms so a
 * background tab / hitch never produces a physics explosion) →
 * update(dt) → render().
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;
  const U = SV.util;

  const SEASON_INFO = {
    dry: { icon: '🌾', label: 'Dry Season', short: 'Dry' },
    wet: { icon: '🌿', label: 'Wet Season', short: 'Wet' },
  };
  const FALLBACK = { snow: 'rain', heavy: 'rain' }; // when a weather becomes unavailable

  class SavannahApp {
    constructor() {
      this.canvas = document.getElementById('scene');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.controlsEl = document.getElementById('controls');

      /* Shared world description (layout + helpers) handed to every module. */
      this.world = {
        W: 0, H: 0, dpr: 1, horizonY: 0, playBottom: 0, laneTop: 0, laneBottom: 0,
        unit: 1, pad: 40, hScale: 1, time: 0, camX: 0, wind: 0.1, tornado: null,
        pond: { fx: 0.42, d: -0.03, x: 0, y: 0, rx: 10, ry: 3, level: 0.35 },
        /** depth d: 0 = back lane … 1 = front lane */
        groundYAt(d) { return this.laneTop + (this.laneBottom - this.laneTop) * d; },
        dAtY(y) { return (y - this.laneTop) / Math.max(1, this.laneBottom - this.laneTop); },
        depthScale(d) { return 0.62 + 0.38 * U.clamp(d, -0.3, 1.1); },
      };

      this.particles = new SV.ParticleSystem(3600);
      this.season = new SV.SeasonManager(60);
      this.weather = new SV.WeatherManager(this.particles);
      this.world.tornado = this.weather.tornado;
      this.palette = new SV.Palette();
      this.bg = new SV.Background();
      this.env = {};
      SV.computeEnv(this.env, 0, this.weather.w, 0);

      // scenery + wildlife
      this.trees = [
        new SV.AcaciaTree(0.12, 0.02, 1.95, 11),
        new SV.AcaciaTree(0.66, -0.05, 2.2, 23),
        new SV.AcaciaTree(0.9, 0.1, 1.75, 37),
      ];
      this.pride = new SV.LionPride();
      this.herd = new SV.ElephantHerd();
      this.leopards = [new SV.Leopard('Leopard A', 0.95, 0.5), new SV.Leopard('Leopard B', 0.9, 0.96)];
      this.animals = [].concat(this.pride.members, this.herd.members, this.leopards);
      this.drawables = [].concat(this.trees, this.animals, [this.weather.tornado]);

      this.showMoods = true;
      this.showDebug = false;
      this.showZones = false;
      this.pointer = 0; this.pointerS = 0;
      this.shake = 0;
      this.frames = 0; this.fpsT = 0; this.fps = 60; this.frameMs = 16.7;
      this.uiT = 0;

      // reactions to lightning: everybody startles, elephants trumpet, the male lion roars
      this.weather.lightning.onStrike = (x) => {
        const W = this.world.W;
        for (const a of this.animals) {
          const k = U.clamp(1 - Math.abs(a.x - x) / (W * 0.7), 0.3, 0.9);
          a.startle = Math.max(a.startle, k);
        }
        this.herd.startle();
        if (Math.random() < 0.5) this.pride.members[0].roar();
        this.shake = 1;
      };

      this.resize();
      this.herd.init(this.world, 0.28);
      this.pride.init(this.world, 0.86);
      this.leopards[0].x = this.world.W * 0.08;
      this.leopards[1].x = this.world.W * 0.52;
      for (const l of this.leopards) { l.place(this.world); l.updateBounds(); }
    }

    /* ------------------------------------------------------------ */
    resize() {
      const w = this.world;
      const W = Math.max(1, this.canvas.clientWidth || window.innerWidth);
      const H = Math.max(1, this.canvas.clientHeight || window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const oldW = w.W;
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
      w.W = W; w.H = H; w.dpr = dpr;
      // the controls overlay the bottom: animals walk above it
      const cr = this.controlsEl.getBoundingClientRect();
      const appTop = this.canvas.getBoundingClientRect().top;
      const barTop = cr.height ? cr.top - appTop : H;
      w.playBottom = Math.max(H * 0.6, Math.min(H - 4, barTop - 4));
      w.horizonY = Math.round(H * (H < 360 ? 0.42 : 0.46));
      w.laneBottom = w.playBottom - 2;
      w.laneTop = w.horizonY + (w.laneBottom - w.horizonY) * 0.24;
      w.unit = Math.max(0.12, Math.min((w.laneBottom - w.horizonY) / 290, W / 850));
      w.pad = 50 * w.unit + 30;
      w.hScale = H / 700;
      document.documentElement.style.setProperty('--bar-space', Math.round(H - barTop + 8) + 'px');

      // keep everybody where they were (relative), never reset
      if (oldW && oldW !== W) {
        const r = W / oldW;
        this.pride.x *= r; this.herd.x *= r;
        for (const a of this.animals) a.x *= r;
        const T = this.weather.tornado;
        T.x *= r;
      }
      this._updatePond();
      for (const t of this.trees) t.place(w);
      for (const a of this.animals) { a.place(w); a.updateBounds(); }
      this.bg.resize(w, this.ctx);
    }

    _updatePond() {
      const w = this.world, p = w.pond;
      p.x = p.fx * w.W;
      p.y = w.groundYAt(p.d);
      p.rx = 115 * w.unit * (0.55 + 0.6 * p.level);
      p.ry = p.rx * 0.22;
    }

    /* ------------------------------------------------------------ */
    update(dt) {
      const w = this.world, env = this.env, ps = this.particles;
      w.time += dt;
      this.season.update(dt);

      // gentle camera drift + pointer parallax (+ thunder shake)
      this.pointerS = U.damp(this.pointerS, this.pointer, 2, dt);
      this.shake = Math.max(0, this.shake - dt * 3);
      w.camX = Math.sin(w.time * 0.05) * 10 * w.unit + this.pointerS * 12 * w.unit +
        (this.shake > 0 ? (Math.random() - 0.5) * 6 * this.shake * w.unit : 0);

      this._updatePond();
      SV.computeEnv(env, this.season.blend, this.weather.w, this.weather.snowCover);
      for (const t of this.trees) t.place(w);

      // wildlife first, so lightning sees this frame's positions
      this.pride.update(dt, w, env, ps);
      this.herd.update(dt, w, env, ps);
      for (const l of this.leopards) {
        l.senseHazards(dt, w);
        l.update(dt, w, env, ps, this.trees, this.leopards);
        l.place(w);
        l.ambient(dt, w, env, ps);
        l.updateBounds();
        const st = l.state;
        l.resolveMood(env, st === 'perch' || st === 'climb' || st === 'descend' ? 'perched'
          : st === 'stalk' ? 'hunting' : st === 'sprint' ? 'dash' : null);
      }

      this.weather.update(dt, w, env, this.animals, this.season.blend);
      ps.update(dt, w);
      this.palette.update(this.season.blend, this.weather.mix, this.weather.snowCover);
      this.bg.update(dt, w, this.weather);
    }

    /* ------------------------------------------------------------ */
    render() {
      const ctx = this.ctx, w = this.world, pal = this.palette, wm = this.weather, env = this.env;
      const blend = this.season.blend, snow = wm.snowCover;
      ctx.setTransform(w.dpr, 0, 0, w.dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // 1) parallax backdrop
      this.bg.drawSky(ctx, w, pal, wm);
      this.bg.drawFar(ctx, w, pal, snow);

      // 2) world layer
      ctx.save();
      ctx.translate(w.camX, 0);
      this.bg.drawGround(ctx, w, pal);
      this.bg.drawPond(ctx, w, pal, snow);
      wm.puddles.draw(ctx, pal);
      this.bg.drawGrass(ctx, w, pal, blend, snow);
      this.particles.drawBack(ctx, pal);

      // depth sort (insertion sort: list is nearly sorted each frame → ~O(n))
      const D = this.drawables;
      for (let i = 1; i < D.length; i++) {
        const cur = D[i], y = cur.sortY;
        let j = i - 1;
        while (j >= 0 && D[j].sortY > y) { D[j + 1] = D[j]; j--; }
        D[j + 1] = cur;
      }
      for (let i = 0; i < D.length; i++) {
        const d = D[i];
        if (d.kind === 'tree') d.draw(ctx, pal, w, env, snow);
        else if (d.kind === 'tornado') d.draw(ctx);
        else d.draw(ctx, pal, w, env);
      }
      this.particles.drawFront(ctx, pal, w);
      ctx.restore();

      // 3) foreground grass
      this.bg.drawForeground(ctx, w, pal, blend);

      // 4) global grading
      const dark = wm.mix.dark;
      if (dark > 0.004) {
        ctx.fillStyle = 'rgba(14,18,34,' + dark.toFixed(3) + ')';
        ctx.fillRect(0, 0, w.W, w.H);
      }
      const warm = 0.07 * (1 - blend) * wm.mix.sunVis;
      if (warm > 0.004) {
        ctx.fillStyle = 'rgba(255,160,60,' + warm.toFixed(3) + ')';
        ctx.fillRect(0, 0, w.W, w.H);
      }

      // 5) bright things on top of the grading
      ctx.save();
      ctx.translate(w.camX, 0);
      wm.lightning.draw(ctx);
      if (this.showZones) wm.lightning.drawZones(ctx, w, this.animals);
      if (this.showMoods) for (const a of this.animals) a.drawMood(ctx);
      ctx.restore();

      const fl = wm.lightning.flash;
      if (fl > 0.01) {
        ctx.fillStyle = 'rgba(232,238,255,' + (fl * fl * 0.5).toFixed(3) + ')';
        ctx.fillRect(0, 0, w.W, w.H);
      }
      this.bg.drawVignette(ctx, w);
    }

    /* ------------------------------------------------------------ */
    requestWeather(id) {
      const wm = this.weather;
      if (!wm.isAvailable(id, this.season.season)) {
        const other = this.season.season === 'dry' ? 'wet' : 'dry';
        this.season.set(other, 'weather');
        this.ui.toast(SV.WEATHERS[id].icon + ' ' + SV.WEATHERS[id].label + ' only occurs in the ' +
          SEASON_INFO[other].label + ' — season switched');
      }
      wm.set(id);
      this.ui.refresh();
    }

    onSeasonChange(season, reason) {
      const wm = this.weather;
      if (!wm.isAvailable(wm.current, season)) {
        const fb = FALLBACK[wm.current] || 'sunny';
        const old = SV.WEATHERS[wm.current];
        wm.set(fb);
        if (reason !== 'weather') {
          this.ui.toast(old.icon + ' ' + old.label + ' is unavailable in the ' + SEASON_INFO[season].label +
            ' → ' + SV.WEATHERS[fb].label);
        }
      } else if (reason === 'auto') {
        this.ui.toast(SEASON_INFO[season].icon + ' ' + SEASON_INFO[season].label + ' begins');
      }
      this.ui.refresh();
    }

    start() {
      let last = performance.now();
      const frame = (now) => {
        let dt = (now - last) / 1000;
        last = now;
        if (!(dt > 0)) dt = 0;
        if (dt > 0.05) dt = 0.05;
        this.update(dt);
        this.render();
        // stats
        this.frames++;
        this.fpsT += dt;
        this.frameMs = U.lerp(this.frameMs, dt * 1000, 0.1);
        if (this.fpsT >= 0.5) {
          this.fps = this.frames / this.fpsT;
          this.frames = 0;
          this.fpsT = 0;
        }
        this.uiT += dt;
        if (this.uiT >= 0.25) { this.uiT = 0; this.ui.tick(); }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }
  }

  /* =====================================================================
   * UI — bottom control bar, HUD, drawer panel, debug overlay, toasts,
   * keyboard shortcuts.
   * ===================================================================== */
  class UI {
    constructor(app) {
      this.app = app;
      const $ = (id) => document.getElementById(id);
      this.wbtns = Array.from(document.querySelectorAll('.wbtn'));
      this.seasonBtn = $('seasonBtn');
      this.seasonIco = $('seasonIco');
      this.seasonLbl = $('seasonLbl');
      this.panelBtn = $('panelBtn');
      this.panel = $('panel');
      this.hudSeasonIco = $('hudSeasonIco');
      this.hudSeason = $('hudSeason');
      this.hudWeather = $('hudWeather');
      this.hudTimer = $('hudTimer');
      this.seasonBar = $('seasonBar');
      this.debug = $('debug');
      this.behavior = $('behavior');
      this.toastEl = $('toast');
      this.optAuto = $('optAuto');
      this.optMood = $('optMood');
      this.optDebug = $('optDebug');
      this.optZones = $('optZones');
      this.toastTimer = 0;

      for (const b of this.wbtns) {
        b.addEventListener('click', () => app.requestWeather(b.dataset.weather));
      }
      this.seasonBtn.addEventListener('click', () => { app.season.toggle('manual'); });
      this.panelBtn.addEventListener('click', () => this.setPanel(this.panel.hidden));
      $('panelClose').addEventListener('click', () => this.setPanel(false));
      this.optAuto.addEventListener('change', () => { app.season.auto = this.optAuto.checked; app.season.elapsed = 0; });
      this.optMood.addEventListener('change', () => { app.showMoods = this.optMood.checked; });
      this.optDebug.addEventListener('change', () => this.setDebug(this.optDebug.checked));
      this.optZones.addEventListener('change', () => { app.showZones = this.optZones.checked; });

      window.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        const idx = '123456'.indexOf(k);
        if (idx !== -1) { app.requestWeather(SV.WEATHER_ORDER[idx]); return; }
        if (k === 's') app.season.toggle('manual');
        else if (k === 'm') { app.showMoods = !app.showMoods; this.optMood.checked = app.showMoods; }
        else if (k === 'd') this.setDebug(!app.showDebug);
        else if (k === 'z') { app.showZones = !app.showZones; this.optZones.checked = app.showZones; }
        else if (k === 'p') this.setPanel(this.panel.hidden);
        else if (k === 'a') { app.season.auto = !app.season.auto; this.optAuto.checked = app.season.auto; }
        else if (k === 'escape') this.setPanel(false);
      });

      const canvas = app.canvas;
      canvas.addEventListener('pointermove', (e) => {
        const r = canvas.getBoundingClientRect();
        app.pointer = U.clamp(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -1, 1);
      });
      canvas.addEventListener('pointerleave', () => { app.pointer = 0; });
      canvas.addEventListener('click', () => { if (!this.panel.hidden) this.setPanel(false); });

      let pending = false;
      const onResize = () => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; app.resize(); });
      };
      window.addEventListener('resize', onResize);
      window.addEventListener('orientationchange', onResize);
      if (window.ResizeObserver) new ResizeObserver(onResize).observe(app.controlsEl);

      // compact defaults for tiny embeds
      if (window.innerWidth < 560 || window.innerHeight < 320) {
        app.showMoods = false;
        this.optMood.checked = false;
      }
      this.refresh();
      this.tick();
    }

    setPanel(open) {
      this.panel.hidden = !open;
      this.panelBtn.setAttribute('aria-expanded', String(open));
      this.panelBtn.classList.toggle('on', open);
    }
    setDebug(on) {
      this.app.showDebug = on;
      this.optDebug.checked = on;
      this.debug.hidden = !on;
      this.tick();
    }

    refresh() {
      const app = this.app, wm = app.weather, season = app.season.season;
      for (const b of this.wbtns) {
        const id = b.dataset.weather;
        const on = id === wm.current;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
        const avail = wm.isAvailable(id, season);
        b.classList.toggle('unavail', !avail);
        const def = SV.WEATHERS[id];
        b.title = def.label + ' (' + (SV.WEATHER_ORDER.indexOf(id) + 1) + ')' +
          (avail ? '' : ' — only in the ' + (def.seasons[0] === 'dry' ? 'Dry' : 'Wet') + ' Season (switches season)');
      }
      const si = SEASON_INFO[season];
      this.seasonIco.textContent = si.icon;
      this.seasonLbl.textContent = si.short;
      this.seasonBtn.classList.toggle('wet', season === 'wet');
      this.seasonBtn.setAttribute('aria-label', 'Season: ' + si.label + '. Click to switch.');
      this.hudSeasonIco.textContent = si.icon;
      this.hudSeason.textContent = si.label;
      const wd = SV.WEATHERS[wm.current];
      this.hudWeather.textContent = wd.icon + ' ' + wd.label;
      document.body.dataset.season = season;
    }

    toast(msg) {
      const el = this.toastEl;
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
    }

    tick() {
      const app = this.app, S = app.season, wm = app.weather, env = app.env;
      this.seasonBar.style.transform = 'scaleX(' + (S.auto ? S.progress : 0).toFixed(3) + ')';
      this.hudTimer.textContent = S.auto ? Math.ceil(S.remaining) + 's' : '⏸';

      if (!this.panel.hidden) {
        const f = (v) => '×' + v.toFixed(2);
        const leo = app.leopards.map((l, i) => '<dt>Leopard ' + (i + 1) + '</dt><dd>' + leopardStatus(l) + '</dd>').join('');
        const T = wm.tornado;
        this.behavior.innerHTML =
          '<dt>Walk speed</dt><dd>' + f(env.speedMul) + '</dd>' +
          '<dt>Herd spacing</dt><dd>' + f(env.cohesion) + (env.cohesion < 0.8 ? ' (bunched)' : '') + '</dd>' +
          '<dt>Activity</dt><dd>' + f(env.activity) + '</dd>' +
          '<dt>Lion rest drive</dt><dd>' + f(env.restMul) + '</dd>' +
          '<dt>Leopard climbing</dt><dd>' + f(env.climbMul) + '</dd>' +
          '<dt>Elephant thirst</dt><dd>' + f(env.thirst) + '</dd>' +
          '<dt class="sec">Lions</dt><dd class="sec">' + app.pride.statusText + '</dd>' +
          '<dt>Elephants</dt><dd>' + app.herd.statusText + '</dd>' + leo +
          (T.active ? '<dt>Tornado</dt><dd>chasing ' + (T.target ? T.target.name.toLowerCase() : '—') + '</dd>' : '') +
          '<dt>Lightning</dt><dd>' + wm.lightning.strikes + ' strikes · 0 animals hit</dd>';
      }

      if (app.showDebug) {
        const ps = app.particles, pool = ps.pool;
        const byType = [];
        for (let t = 0; t < ps.lists.length; t++) {
          const n = ps.lists[t].length;
          if (n) byType.push(ps.typeName(t) + ' ' + n);
        }
        const L = wm.lightning;
        this.debug.textContent =
          'FPS ' + app.fps.toFixed(0) + '  ' + app.frameMs.toFixed(1) + 'ms\n' +
          'particles ' + ps.count + ' / created ' + pool.created + ' (cap ' + pool.max + ')\n' +
          'pool free ' + pool.free.length + '  peak ' + pool.peak + '  refused ' + pool.rejected + '\n' +
          (byType.length ? byType.join(' · ') + '\n' : '') +
          'puddles ' + wm.puddles.active.length + '/' + wm.puddles.MAX + '  bolts ' + L.bolts.length +
          '  pool ' + L.pool.created + '\n' +
          'strikes ' + L.strikes + '  aborted ' + L.aborted + '  deferred ' + L.deferred + '\n' +
          'season ' + S.season + ' blend ' + S.blend.toFixed(2) + '  snow ' + wm.snowCover.toFixed(2) + '\n' +
          'weather ' + wm.current + '  wind ' + wm.mix.wind.toFixed(2);
      }
    }
  }

  function leopardStatus(l) {
    switch (l.state) {
      case 'stalk': return 'stalking low in the grass';
      case 'sprint': return 'sprinting';
      case 'toTree': return 'heading for an acacia';
      case 'climb': return 'climbing a tree';
      case 'perch': return 'draped on a branch';
      case 'descend': return 'climbing down';
      default: return 'prowling alone';
    }
  }

  function boot() {
    const app = new SavannahApp();
    app.ui = new UI(app);
    app.season.onChange((s, reason) => app.onSeasonChange(s, reason));
    app.start();
    window.savannah = app; // handy for inspection in devtools
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
