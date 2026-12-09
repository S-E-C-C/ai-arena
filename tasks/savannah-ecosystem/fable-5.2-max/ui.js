/**
 * ui.js — DOM side of the app: weather / season buttons, tool buttons,
 * keyboard shortcuts, toasts, the debug overlay and animal inspection.
 *
 * The UI never reaches into simulation internals: it calls the public
 * setters of WeatherManager / SeasonManager and mirrors state changes that
 * arrive through the EventBus (so buttons, keyboard, auto-weather and the
 * automatic season rotation all stay in sync through one path).
 */
(function (S) {
  'use strict';
  const $ = (id) => document.getElementById(id);

  const SEASON_NOTES = {
    dry: 'golden grass · herds bunch up · lions nap · thirsty elephants',
    wet: 'green plains · full waterhole · livelier, spread-out animals',
  };

  class UI {
    constructor(app) {
      this.app = app;
      this.world = app.world;
      this.el = {
        body: document.body,
        canvas: app.canvas,
        controls: $('controls'),
        sSeason: $('status-season'), sWeather: $('status-weather'), sTime: $('status-time'),
        toast: $('toast'),
        debug: $('debug'), dbgMain: $('dbg-main'), dbgExtra: $('dbg-extra'),
        help: $('help'), helpClose: $('help-close'),
        btnAuto: $('btn-auto'), btnMoods: $('btn-moods'), btnDebug: $('btn-debug'), btnHelp: $('btn-help'),
        seasonFill: $('season-fill'),
        weatherBtns: Array.prototype.slice.call(document.querySelectorAll('[data-weather]')),
        seasonBtns: Array.prototype.slice.call(document.querySelectorAll('[data-season]')),
      };
      this._toastLeft = 0;
      this._tick = 0;
      this._lastTime = '';
      this._lastPhase = -1;
      this._bindDom();
      this._bindBus();
      this.sync();
    }

    // ------------------------------------------------------------------ wiring
    _bindDom() {
      const w = this.world, el = this.el;

      // one delegated listener for the whole control bar
      el.controls.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!btn) return;
        const weather = btn.getAttribute('data-weather');
        const season = btn.getAttribute('data-season');
        if (weather) w.weather.set(weather, 'user');
        else if (season) w.season.set(season, 'user');
      });

      el.btnAuto.addEventListener('click', () => w.weather.setAuto(!w.weather.auto));
      el.btnMoods.addEventListener('click', () => this.toggleMoods());
      el.btnDebug.addEventListener('click', () => this.toggleDebug());
      el.btnHelp.addEventListener('click', () => this.toggleHelp());
      el.helpClose.addEventListener('click', () => this.toggleHelp(false));

      window.addEventListener('keydown', (e) => this._onKey(e));

      // click / tap an animal to read its current state and mood
      el.canvas.addEventListener('pointerdown', (e) => {
        const a = this.app.pick(e.clientX, e.clientY);
        if (a) this.toast(a.title, a.describe(), 2.8);
      });
    }

    _bindBus() {
      const bus = this.world.bus, W = S.WEATHERS;
      bus.on('weather:change', (e) => {
        this.sync();
        const d = W[e.id];
        if (e.source !== 'season') this.toast(d.label + ' ' + d.zh, d.note, 3.4);
      });
      bus.on('weather:denied', (e) => {
        const d = W[e.id];
        this.toast(d.label + ' ' + d.zh, 'only occurs in the dry season · 僅乾季出現', 3);
      });
      bus.on('weather:fallback', (e) => {
        this.toast(S.SEASONS[e.season].label, W[e.from].label + ' is not possible now → ' + W[e.to].label, 3.6);
      });
      bus.on('weather:auto', (e) => {
        this.sync();
        this.toast('Auto weather 自動天氣', e.auto ? 'on · season-weighted random weather' : 'off', 2.2);
      });
      bus.on('season:change', (e) => {
        this.sync();
        const s = S.SEASONS[e.season];
        this.toast(s.label + ' ' + s.zh, SEASON_NOTES[e.season], 3.6);
      });
      bus.on('season:auto', () => this.sync());
    }

    _onKey(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const w = this.world;
      const key = (e.key || '').toLowerCase();
      // Space / Enter on a focused button must keep activating that button
      if (tag === 'BUTTON' && (key === ' ' || key === 'enter')) return;
      let handled = true;
      if (key >= '1' && key <= '6' && key.length === 1) w.weather.set(S.WEATHER_ORDER[+key - 1], 'user');
      else if (key === 's') w.season.toggle('user');
      else if (key === 'a') w.weather.setAuto(!w.weather.auto);
      else if (key === 'l') w.season.setAuto(!w.season.auto);
      else if (key === 'd') this.toggleDebug();
      else if (key === 'm') this.toggleMoods();
      else if (key === 'h' || key === '?') this.toggleHelp();
      else if (key === 'p' || key === ' ') this.togglePause();
      else if (key === 'escape') this.toggleHelp(false);
      else handled = false;
      if (handled && e.preventDefault) e.preventDefault();
    }

    // ------------------------------------------------------------------ actions
    toggleMoods() {
      this.world.showMoods = !this.world.showMoods;
      this.sync();
    }
    toggleDebug() {
      this.world.debug = !this.world.debug;
      this.el.debug.hidden = !this.world.debug;
      this._tick = 0;
      this.sync();
    }
    toggleHelp(force) {
      const show = force === undefined ? this.el.help.hidden : force;
      this.el.help.hidden = !show;
      this.sync();
    }
    togglePause() {
      this.app.paused = !this.app.paused;
      this.toast(this.app.paused ? 'Paused 暫停' : 'Running 繼續', this.app.paused ? 'press P to resume' : '', 1.6);
    }

    /** Show a short message: bold title + dim detail (built with DOM nodes, never innerHTML). */
    toast(title, detail, seconds) {
      const t = this.el.toast;
      t.textContent = '';
      const b = document.createElement('b');
      b.textContent = title;
      t.appendChild(b);
      if (detail) t.appendChild(document.createTextNode(detail));
      t.classList.add('show');
      this._toastLeft = seconds || 3;
    }

    /** Mirror the simulation state into the DOM (idempotent). */
    sync() {
      const w = this.world, el = this.el;
      const seasonId = w.season.current, weatherId = w.weather.current;
      el.body.classList.toggle('season-wet', seasonId === 'wet');
      el.body.classList.toggle('season-dry', seasonId === 'dry');
      el.body.classList.toggle('season-locked', !w.season.auto);
      for (let i = 0; i < el.weatherBtns.length; i++) {
        const b = el.weatherBtns[i], id = b.getAttribute('data-weather');
        b.setAttribute('aria-checked', id === weatherId ? 'true' : 'false');
        // season → weather availability (snow cannot be selected in the wet season)
        if (w.weather.isAvailable(id)) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
      }
      for (let i = 0; i < el.seasonBtns.length; i++) {
        const b = el.seasonBtns[i];
        b.setAttribute('aria-checked', b.getAttribute('data-season') === seasonId ? 'true' : 'false');
      }
      el.sSeason.textContent = S.SEASONS[seasonId].label;
      el.sWeather.textContent = S.WEATHERS[weatherId].label;
      el.btnAuto.setAttribute('aria-pressed', w.weather.auto ? 'true' : 'false');
      el.btnMoods.setAttribute('aria-pressed', w.showMoods ? 'true' : 'false');
      el.btnDebug.setAttribute('aria-pressed', w.debug ? 'true' : 'false');
      el.btnHelp.setAttribute('aria-pressed', el.help.hidden ? 'false' : 'true');
    }

    // ------------------------------------------------------------------ per-frame (cheap, DOM writes throttled to 4 Hz)
    update(dt) {
      if (this._toastLeft > 0) {
        this._toastLeft -= dt;
        if (this._toastLeft <= 0) this.el.toast.classList.remove('show');
      }
      this._tick -= dt;
      if (this._tick > 0) return;
      this._tick = 0.25;

      const s = this.world.season;
      const txt = s.auto ? Math.ceil(s.timeLeft) + 's' : 'locked';
      if (txt !== this._lastTime) { this.el.sTime.textContent = txt; this._lastTime = txt; }
      const phase = Math.round(s.phase * 200) / 200;
      if (phase !== this._lastPhase) {
        this.el.seasonFill.style.transform = 'scaleX(' + phase + ')';
        this._lastPhase = phase;
      }
      if (this.world.debug) this._updateDebug();
    }

    _updateDebug() {
      const w = this.world, P = w.particles, pool = P.pool, perf = this.app.perf, K = S.KIND;
      const L = w.weather.lightning, T = w.weather.tornado;
      this.el.dbgMain.textContent = 'FPS ' + perf.fps.toFixed(0) + ' · ' + pool.used + ' particles';
      let loops = 0;
      for (let i = 0; i < w.animals.length; i++) loops += w.animals[i].loops;
      const lines = [
        'frame ' + perf.workMs.toFixed(1) + ' ms · quality ' + Math.round(w.quality * 100) + '%',
        'pool ' + pool.used + '/' + pool.capacity + ' · peak ' + pool.peak + ' · denied ' + pool.denied,
        'recycled ' + pool.recycled,
        'rain ' + P.count(K.RAIN) + ' snow ' + P.count(K.SNOW) + ' debris ' + P.count(K.DEBRIS) + ' dust ' + P.count(K.DUST),
        'animals ' + w.animals.length + ' · loops ' + loops,
        'bolts ' + L.groundStrikes + ' ground / ' + L.cloudStrikes + ' cloud · safe gaps ' + L.gapCount,
        'tornado ' + T.state + (T.target && T.grounded ? ' → ' + T.target.name + ' ' + Math.round(T.targetDist) + 'u' : ''),
      ];
      this.el.dbgExtra.textContent = lines.join('\n');
    }
  }

  S.UI = UI;
})(window.Savanna = window.Savanna || {});
