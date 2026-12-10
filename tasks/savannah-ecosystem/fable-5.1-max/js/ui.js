'use strict';
/* =============================================================================
 * ui.js — DOM controls, HUD chips, toasts, debug overlay and keyboard shortcuts.
 * DOM writes are throttled to ~5 Hz so the UI never competes with the canvas.
 * ========================================================================== */
class UIController {
  constructor(app) {
    this.app = app;
    this.showMoods = true;
    this.showDebug = false;
    this.fps = 60; this.hudTimer = 0; this.toastTimer = 0;
    this.$ = (id) => document.getElementById(id);
    this.controls = this.$('controls');
    this.weatherButtons = this.$('weatherButtons');
    this.seasonBtn = this.$('seasonBtn'); this.moodBtn = this.$('moodBtn'); this.debugBtn = this.$('debugBtn');
    this.seasonIcon = this.$('seasonIcon'); this.seasonText = this.$('seasonText'); this.seasonBar = this.$('seasonBar');
    this.weatherIcon = this.$('weatherIcon'); this.weatherText = this.$('weatherText');
    this.debugPanel = this.$('debug'); this.toastEl = this.$('toast');
    this.buttons = {};
    this._buildWeatherButtons();
    this.seasonBtn.addEventListener('click', () => app.toggleSeason(true));
    this.moodBtn.addEventListener('click', () => this.toggleMoods());
    this.debugBtn.addEventListener('click', () => this.toggleDebug());
    window.addEventListener('keydown', (e) => this._onKey(e));
    this.refresh();
  }

  _buildWeatherButtons() {
    for (const key of WEATHER_ORDER) {
      const def = WEATHERS[key];
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn weather'; b.dataset.weather = key;
      b.setAttribute('role', 'radio'); b.setAttribute('aria-label', def.label);
      b.title = `${def.label}  [${def.key}]`;
      b.innerHTML = `<span class="ico" aria-hidden="true">${def.icon}</span><span class="lbl">${def.label}</span>`;
      b.addEventListener('click', () => this.app.setWeather(key, true));
      this.weatherButtons.appendChild(b);
      this.buttons[key] = b;
    }
  }

  controlsHeight() { return this.controls ? this.controls.offsetHeight : 0; }

  /** Sync button states (active weather, season gating, toggles). */
  refresh() {
    const { weather, season } = this.app;
    for (const key of WEATHER_ORDER) {
      const b = this.buttons[key], active = weather.current === key;
      b.classList.toggle('active', active);
      b.setAttribute('aria-checked', active ? 'true' : 'false');
      const ok = weather.isAvailable(key, season.season);
      b.classList.toggle('unavailable', !ok);
      b.title = ok ? `${WEATHERS[key].label}  [${WEATHERS[key].key}]` : weather.unavailableReason(key, season.season);
    }
    this.seasonBtn.querySelector('.ico').textContent = season.icon;
    this.seasonBtn.querySelector('.lbl').textContent = season.shortLabel;
    this.seasonBtn.title = `${season.label} — click to switch  [S]`;
    this.seasonBtn.classList.toggle('wet', season.season === 'wet');
    this.moodBtn.classList.toggle('active', this.showMoods);
    this.moodBtn.setAttribute('aria-pressed', this.showMoods ? 'true' : 'false');
    this.debugBtn.classList.toggle('active', this.showDebug);
    this.debugBtn.setAttribute('aria-pressed', this.showDebug ? 'true' : 'false');
    this.debugPanel.classList.toggle('hidden', !this.showDebug);
    this.weatherIcon.textContent = weather.def.icon;
    this.weatherText.textContent = weather.def.label;
  }

  toggleMoods() { this.showMoods = !this.showMoods; this.refresh(); }
  toggleDebug() { this.showDebug = !this.showDebug; this.refresh(); }

  toast(msg, ms = 2400) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    this.toastTimer = ms / 1000;
  }

  _onKey(e) {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const idx = '123456'.indexOf(k);
    if (idx >= 0) { this.app.setWeather(WEATHER_ORDER[idx], true); e.preventDefault(); return; }
    if (k === 's') { this.app.toggleSeason(true); e.preventDefault(); }
    else if (k === 'm') this.toggleMoods();
    else if (k === 'd') this.toggleDebug();
  }

  /** Called once per frame; does cheap DOM updates at ~5 Hz. */
  tick(dt) {
    if (dt > 0) this.fps = lerp(this.fps, 1 / dt, 0.05);
    if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) this.toastEl.classList.remove('show'); }
    this.hudTimer -= dt;
    if (this.hudTimer > 0) return;
    this.hudTimer = 0.2;
    const { season, weather, particles, animals, world } = this.app;
    this.seasonIcon.textContent = season.icon;
    this.seasonText.textContent = `${season.label} · ${Math.ceil(season.remaining)}s`;
    this.seasonBar.style.width = `${(season.progress * 100).toFixed(1)}%`;
    if (this.showDebug) {
      const pool = particles.pool;
      const mem = (performance && performance.memory) ? ` · heap ${(performance.memory.usedJSHeapSize / 1048576).toFixed(1)} MB` : '';
      const states = animals.map((a) => `${a.name}: ${a.state}`).join('\n');
      this.debugPanel.textContent =
        `FPS ${this.fps.toFixed(0)}  ·  ${world.width}×${world.height} @${(window.devicePixelRatio || 1).toFixed(1)}x${mem}\n` +
        `particles ${pool.activeCount} live / ${pool.capacity} pooled (peak ${pool.peak}, denied ${pool.denied})\n` +
        `weather ${weather.current} (${(weather.t * 100).toFixed(0)}%)  ·  season ${season.season} t=${season.wetness.toFixed(2)}  ·  time ${world.time.toFixed(0)}s\n` +
        `lightning strikes ${weather.lightning.strikes} · cloud flashes ${weather.lightning.cloudFlashes} · tornado ${weather.tornado.active ? 'active' : 'off'}\n` +
        `snow cover ${world.env.snowCover.toFixed(2)} · ground wet ${world.env.wetness.toFixed(2)} · wind ${world.env.wind.toFixed(0)}\n` + states;
    }
  }
}
