/* ==========================================================================
 * ui.js  -  DOM side of the app: control bar (weather radio group + season switch), HUD chips,
 *           debug overlay, keyboard shortcuts, pointer interaction.
 *
 * The UI never touches the simulation directly except through the public API of the managers
 * (weather.set / season.set ...) and it listens to their events to stay in sync (event-driven).
 * DOM writes are throttled (text only changes when it actually changes) so the UI costs ~0 per frame.
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { clamp } = SV;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  class UI {
    constructor(app) {
      this.app = app;
      this.stage = document.getElementById('stage');
      this.root = document.getElementById('app');
      this.wBtns = $$('[data-weather]');
      this.sBtns = $$('[data-season]');
      this.elSeason = $('#seasonName'); this.elTimer = $('#seasonTimer'); this.elWeather = $('#weatherName');
      this.elProg = $('#seasonProg'); this.elDebug = $('#debug'); this.elHud = $('#hud'); this.elHint = $('#hint');
      this.btnAuto = $('#btnAuto'); this.btnAutoW = $('#btnAutoWeather'); this.btnDebug = $('#btnDebug');
      this.lastSecText = ''; this.lastProg = -1; this.debugAcc = 0; this.availAcc = 9;
      this.debugOn = false; this.hudHidden = false;
      this.bind();
      this.syncWeather(app.weather.type); this.syncSeason(app.season.current); this.syncToggles();
      this.setDebug(this.stage.clientWidth >= 880 && this.stage.clientHeight >= 480);
      if (this.elHint && this.stage.clientWidth >= 640 && this.stage.clientHeight >= 380) { this.elHint.classList.add('show'); setTimeout(() => this.elHint.classList.remove('show'), 9000); }
    }

    bind() {
      const app = this.app;
      this.wBtns.forEach((b) => b.addEventListener('click', () => app.weather.set(b.dataset.weather, true)));
      this.sBtns.forEach((b) => b.addEventListener('click', () => app.season.set(b.dataset.season, true)));
      if (this.btnAuto) this.btnAuto.addEventListener('click', () => app.season.setAuto(!app.season.auto));
      if (this.btnAutoW) this.btnAutoW.addEventListener('click', () => app.weather.setAuto(!app.weather.auto));
      if (this.btnDebug) this.btnDebug.addEventListener('click', () => this.setDebug(!this.debugOn));
      app.events.on('weather:change', (type, manual) => { this.syncWeather(type); this.syncToggles(); this.pulse(this.elWeather); });
      app.events.on('season:change', (name) => { this.syncSeason(name); this.pulse(this.elSeason); });
      app.events.on('season:auto', () => this.syncToggles());
      app.events.on('weather:auto', () => this.syncToggles());

      // ---- keyboard shortcuts
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || !e.key) return;
        const k = e.key.toLowerCase();
        const idx = '123456'.indexOf(k);
        if (idx >= 0 && k.length === 1) { app.weather.set(SV.WEATHER_ORDER[idx], true); e.preventDefault(); return; }
        switch (k) {
          case 's': app.season.toggle(true); break;
          case 'a': app.season.setAuto(!app.season.auto); break;
          case 'w': app.weather.setAuto(!app.weather.auto); break;
          case 'd': this.setDebug(!this.debugOn); break;
          case 'z': app.weather.lightning.showZones = !app.weather.lightning.showZones; this.toast(app.weather.lightning.showZones ? 'Lightning safe-zones: red = unsafe, green = safe' : 'Safe-zone overlay off'); break;
          case 'l': if (app.weather.type === 'storm') app.weather.lightning.strike(undefined, false); else this.toast('Lightning only in Thunderstorm (press 5)'); break;
          case 'h': this.hudHidden = !this.hudHidden; this.root.classList.toggle('nohud', this.hudHidden); break;
          default: return;
        }
        e.preventDefault();
      });

      // ---- pointer: parallax + inspect animal / aim lightning
      const st = this.stage;
      st.addEventListener('pointermove', (e) => {
        const r = st.getBoundingClientRect();
        app.pointerX = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      });
      st.addEventListener('pointerleave', () => { app.pointerX = 0.5; });
      st.addEventListener('pointerdown', (e) => {
        const r = st.getBoundingClientRect(), w = app.world, lx = (e.clientX - r.left) / w.u, ly = (e.clientY - r.top) / w.u;
        const a = app.animals.pick(lx, ly);
        if (a) { app.animals.selected = a; app.animals.selectedT = 5; return; }
        if (app.weather.type === 'storm') { app.weather.lightning.strike(lx, false); this.toast('Bolt aimed here → snapped to the nearest safe spot'); }
      });
    }

    syncWeather(type) {
      const d = SV.WEATHER_DEFS[type];
      this.wBtns.forEach((b) => { const on = b.dataset.weather === type; b.setAttribute('aria-checked', on ? 'true' : 'false'); b.classList.toggle('on', on); });
      if (this.elWeather) this.elWeather.textContent = d.label;
      this.availAcc = 9;
    }
    syncSeason(name) {
      this.sBtns.forEach((b) => { const on = b.dataset.season === name; b.setAttribute('aria-checked', on ? 'true' : 'false'); b.classList.toggle('on', on); });
      if (this.elSeason) this.elSeason.textContent = SV.SEASON_NAMES[name].short;
      const ic = document.getElementById('seasonIcon');
      if (ic) ic.setAttribute('href', '#i-' + name);
      this.root.dataset.season = name;
      this.availAcc = 9;
    }
    syncToggles() {
      const app = this.app;
      if (this.btnAuto) { this.btnAuto.setAttribute('aria-pressed', String(app.season.auto)); this.btnAuto.classList.toggle('on', app.season.auto); }
      if (this.btnAutoW) { this.btnAutoW.setAttribute('aria-pressed', String(app.weather.auto)); this.btnAutoW.classList.toggle('on', app.weather.auto); }
      if (this.btnDebug) { this.btnDebug.setAttribute('aria-pressed', String(this.debugOn)); this.btnDebug.classList.toggle('on', this.debugOn); }
    }
    setDebug(on) { this.debugOn = !!on; if (this.elDebug) this.elDebug.hidden = !on; this.syncToggles(); this.debugAcc = 9; }

    pulse(el) { if (!el) return; el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }

    toast(text) {
      if (!this.elHint) return;
      this.elHint.textContent = text; this.elHint.classList.add('show');
      clearTimeout(this.toastT); this.toastT = setTimeout(() => this.elHint.classList.remove('show'), 3200);
    }

    /** called once per frame; only touches the DOM when something visibly changes */
    update(dt) {
      const app = this.app, s = app.season;
      const txt = s.auto ? s.secondsLeft + 's' : 'hold';
      if (txt !== this.lastSecText) { this.lastSecText = txt; if (this.elTimer) this.elTimer.textContent = txt; }
      const p = Math.round(s.progress * 200) / 200;
      if (p !== this.lastProg && this.elProg) { this.lastProg = p; this.elProg.style.transform = 'scaleX(' + p + ')'; }
      this.availAcc += dt;
      if (this.availAcc > 1.5) {                           // rarity dots follow the season crossfade
        this.availAcc = 0;
        for (let i = 0; i < this.wBtns.length; i++) {
          const b = this.wBtns[i], a = app.weather.availability(b.dataset.weather), lv = a >= 0.6 ? 'common' : a >= 0.28 ? 'some' : a > 0.02 ? 'rare' : 'none';
          if (b.dataset.avail !== lv) {
            b.dataset.avail = lv;
            const d = SV.WEATHER_DEFS[b.dataset.weather];
            b.title = d.label + ' · ' + d.zh + ' [' + d.key + '] — ' + (lv === 'common' ? 'common' : lv === 'some' ? 'uncommon' : lv === 'rare' ? 'rare' : 'unnatural') + ' in the ' + SV.SEASON_NAMES[s.current].short.toLowerCase() + ' season';
          }
        }
      }
      if (this.debugOn) { this.debugAcc += dt; if (this.debugAcc > 0.4) { this.debugAcc = 0; this.elDebug.textContent = app.debugReport(); } }
    }
  }

  SV.UI = UI;
})(window.SV = window.SV || {});
