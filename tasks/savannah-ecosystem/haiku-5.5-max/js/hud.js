/*
 * hud.js — DOM controls: weather buttons, season toggle, status chip, toast and keys.
 *
 * The HUD never changes simulation state directly. It calls game.requestWeather()
 * and game.toggleSeason(), then reads state back through the game's hooks. That
 * keeps the rules (availability, fallbacks, particle recycling) in one place.
 *
 * Keyboard
 *   1..6        weather (Sunny, Rain, Heavy Rain, Snow, Thunderstorm, Tornado)
 *   S or Space  toggle dry / wet season (restarts the 60 s countdown)
 *   D           debug overlay (FPS, particle budget, lightning safety)
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { WEATHER, WEATHER_ORDER, WeatherManager } = NS;

  function isButton(el) {
    return !!el && el.tagName === 'BUTTON';
  }

  class HUD {
    /**
     * @param {Game} game
     * @param {Document} doc
     */
    constructor(game, doc) {
      this.game = game;
      this.doc = doc;
      this.buttons = {};
      this._toastTimer = 0;
      this._lastSecond = -1;

      const buttons = doc.querySelectorAll('[data-weather]');
      for (let i = 0; i < buttons.length; i++) {
        const btn = buttons[i];
        const id = btn.getAttribute('data-weather');
        this.buttons[id] = btn;
        btn.addEventListener('click', () => this.game.requestWeather(id));
      }
      this.seasonBtn = doc.getElementById('season-btn');
      this.seasonLabel = doc.getElementById('season-label');
      this.timerEl = doc.getElementById('season-timer');
      this.chipWeather = doc.getElementById('chip-weather');
      this.chipSeason = doc.getElementById('chip-season');
      this.toastEl = doc.getElementById('toast');

      if (this.seasonBtn) {
        this.seasonBtn.addEventListener('click', () => this.game.toggleSeason());
      }
      game.on('weather', () => this.refresh());
      game.on('season', () => this.refresh());
      game.on('toast', (text) => this.toast(text));
      game.on('tick', () => this._tick());
      doc.addEventListener('keydown', (e) => this._onKey(e));
      this.refresh();
    }

    /** Syncs every control with the current weather and season. */
    refresh() {
      const game = this.game;
      const season = game.season.season;
      const current = game.weather.current;
      const seasonName = season === 'dry' ? 'Dry' : 'Wet';
      const other = season === 'dry' ? 'wet' : 'dry';

      for (const id of Object.keys(this.buttons)) {
        const btn = this.buttons[id];
        const def = WEATHER[id];
        const available = WeatherManager.isAvailable(id, season);
        const active = id === current;
        btn.setAttribute('aria-pressed', String(active));
        btn.setAttribute('aria-disabled', String(!available));
        btn.classList.toggle('is-active', active);
        btn.classList.toggle('is-unavailable', !available);
        btn.title = available
          ? `${def.label}: ${def.hint}`
          : `${def.label} is not available in the ${other} season.`;
      }

      if (this.seasonLabel) this.seasonLabel.textContent = seasonName;
      if (this.seasonBtn) {
        this.seasonBtn.classList.toggle('is-wet', season === 'wet');
        this.seasonBtn.setAttribute('aria-label', `${seasonName} season. Switch season.`);
        this.seasonBtn.title = `${seasonName} season. Switches automatically every 60 s.`;
      }
      if (this.chipWeather) this.chipWeather.textContent = WEATHER[current].label;
      if (this.chipSeason) this.chipSeason.textContent = `${seasonName} season`;
      this._lastSecond = -1;
      this._tick();
    }

    _tick() {
      if (!this.timerEl) return;
      const sec = Math.ceil(this.game.season.secondsLeft());
      if (sec === this._lastSecond) return;
      this._lastSecond = sec;
      this.timerEl.textContent = `${sec}s`;
    }

    /** Short message shown above the controls. */
    toast(text) {
      if (!this.toastEl) return;
      this.toastEl.textContent = text;
      this.toastEl.classList.add('is-visible');
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => this.toastEl.classList.remove('is-visible'), 2600);
    }

    _onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k.length === 1 && k >= '1' && k <= '6') {
        e.preventDefault();
        this.game.requestWeather(WEATHER_ORDER[k.charCodeAt(0) - 49]);
      } else if (k === 's' || k === 'S' || (k === ' ' && !isButton(e.target))) {
        // Space on a focused button already produces a click; don't toggle twice.
        e.preventDefault();
        this.game.toggleSeason();
      } else if (k === 'd' || k === 'D') {
        this.game.debug = !this.game.debug;
      }
    }
  }

  NS.HUD = HUD;
})(window);
