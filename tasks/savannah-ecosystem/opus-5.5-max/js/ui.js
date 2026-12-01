/* ==========================================================================
 * ui.js — DOM controls: weather radio group, season toggle (with 60 s ring),
 *         auto-weather toggle, stats/debug HUD, toasts, keyboard shortcuts.
 *         DOM writes are throttled (≈4 Hz) so the HUD never costs frame time.
 * ========================================================================== */
(function () {
  'use strict';

  const SV = window.SV;

  const WEATHER_TIPS = {
    sunny: 'Lions doze in the heat, elephants fan their ears and drink, leopards lounge in acacias.',
    rain: 'Animals perk up — elephants trumpet, lions shake off the drops, puddles form.',
    heavyRain: 'Herds and prides huddle tightly and slow down; leopards shelter under trees.',
    snow: 'Rare cold snap: everyone slows down, huddles and puffs visible breath.',
    thunderstorm: 'Lightning strikes only computed safe zones — it never hits an animal.',
    tornado: 'The funnel slowly pursues the nearest animal; everything nearby flees.',
  };
  const SEASON_TIPS = {
    dry: 'Golden grass, dusty light — animals bunch together and rest more.',
    wet: 'The plain turns green and flowers bloom — animals are more active.',
  };
  const AV_TEXT = { common: 'common', occasional: 'occasional', rare: 'rare', none: 'unseasonal' };

  class UI {
    constructor(app) {
      this.app = app;
      this.world = app.world;
      const $ = (id) => document.getElementById(id);
      this.el = {
        app: $('app'),
        stage: $('stage'),
        status: $('status'),
        stSeason: $('st-season'),
        stWeather: $('st-weather'),
        stBadge: $('st-badge'),
        auto: $('btn-auto'),
        hudBtn: $('btn-hud'),
        hud: $('hud'),
        overlay: $('btn-overlay'),
        moods: $('btn-moods'),
        pause: $('btn-pause'),
        toast: $('toast'),
        season: $('btn-season'),
        seasonName: $('season-name'),
        seasonTime: $('season-time'),
        ring: $('season-ring'),
        fps: $('hud-fps'),
        ms: $('hud-ms'),
        parts: $('hud-parts'),
        pool: $('hud-pool'),
        types: $('hud-types'),
        bolts: $('hud-bolts'),
        tornado: $('hud-tornado'),
        ground: $('hud-ground'),
        quality: $('hud-quality'),
        mem: $('hud-mem'),
      };
      this.wxButtons = Array.prototype.slice.call(document.querySelectorAll('.wx'));
      this.hudTimer = 0;
      this.ringTimer = 0;
      this.toastTimer = 0;

      // weather radio group (click + roving-tabindex arrow keys)
      this.wxButtons.forEach((b) => {
        b.addEventListener('click', () => this.setWeather(b.dataset.weather));
        b.addEventListener('keydown', (e) => {
          const i = this.wxButtons.indexOf(b);
          let j = -1;
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % this.wxButtons.length;
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + this.wxButtons.length) % this.wxButtons.length;
          if (j >= 0) {
            e.preventDefault();
            this.wxButtons[j].focus();
            this.setWeather(this.wxButtons[j].dataset.weather);
          }
        });
      });
      this.el.season.addEventListener('click', () => this.world.season.toggle('user'));
      this.el.auto.addEventListener('click', () => this.world.weather.setAuto(!this.world.weather.auto));
      this.el.hudBtn.addEventListener('click', () => this.toggleHud());
      if (this.el.overlay) this.el.overlay.addEventListener('click', () => this.toggleOverlay());
      if (this.el.moods) this.el.moods.addEventListener('click', () => this.toggleMoods());
      if (this.el.pause) this.el.pause.addEventListener('click', () => this.togglePause());
      window.addEventListener('keydown', (e) => this.onKey(e));

      const wt = this.world.weather;
      wt.on('change', (e) => this.onWeather(e));
      wt.on('auto', () => this.syncAuto());
      wt.on('availability', () => this.syncAvailability());
      this.world.season.on('change', (e) => this.onSeason(e));

      // HUD open by default only when there is plenty of room
      const big = window.innerWidth >= 900 && window.innerHeight >= 560;
      this.setHud(big);
      this.syncWeather();
      this.syncSeason();
      this.syncAuto();
      this.syncAvailability();
      this.updateRing();
      // one-time hint (larger screens only — tiny embeds stay uncluttered)
      setTimeout(() => {
        if (!this.compact) this.toast('Hover or tap an animal to inspect it · keys 1–6 weather · S season · D stats · O safe-zone overlay');
      }, 900);
    }

    get compact() {
      return this.el.stage.clientWidth < 480 || this.el.stage.clientHeight < 260;
    }

    setWeather(id) {
      this.world.weather.set(id, 'user');
    }

    onKey(e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = (e.key || '').toLowerCase();
      if (k.length !== 1) return;
      if (k >= '1' && k <= '6') {
        this.setWeather(SV.WEATHER_ORDER[Number(k) - 1]);
      } else if (k === 's') this.world.season.toggle('user');
      else if (k === 'a') this.world.weather.setAuto(!this.world.weather.auto);
      else if (k === 'd') this.toggleHud();
      else if (k === 'o') this.toggleOverlay();
      else if (k === 'm') this.toggleMoods();
      else if (k === 'p') this.togglePause();
      else return;
      e.preventDefault();
    }

    toggleHud() {
      this.setHud(this.el.hud.hidden);
    }
    setHud(on) {
      this.el.hud.hidden = !on;
      this.el.hudBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      this.el.hudBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
      if (on) this.updateHud();
    }
    toggleOverlay() {
      this.world.debug = !this.world.debug;
      if (this.el.overlay) this.el.overlay.setAttribute('aria-pressed', this.world.debug ? 'true' : 'false');
      this.toast(this.world.debug ? 'Debug overlay: hit-boxes, lightning safe zones, tornado target' : 'Debug overlay off');
    }
    toggleMoods() {
      this.world.showMoods = !this.world.showMoods;
      if (this.el.moods) this.el.moods.setAttribute('aria-pressed', this.world.showMoods ? 'true' : 'false');
      this.toast(this.world.showMoods ? 'Showing every animal’s mood' : 'Moods appear when they change');
    }
    togglePause() {
      this.app.paused = !this.app.paused;
      if (this.el.pause) this.el.pause.setAttribute('aria-pressed', this.app.paused ? 'true' : 'false');
      this.el.app.classList.toggle('is-paused', this.app.paused);
    }

    onWeather(e) {
      this.syncWeather();
      if (e.source !== 'init') {
        const def = SV.WEATHER_DEFS[e.id];
        const tip = WEATHER_TIPS[e.id] || '';
        this.toast((e.source === 'auto' ? 'Auto · ' : '') + def.label + ' — ' + tip, def.label);
      }
    }
    onSeason(e) {
      this.syncSeason();
      this.syncAvailability();
      const info = SV.SEASON_INFO[e.id];
      this.toast((e.reason === 'auto' ? '60 s cycle · ' : '') + info.name + ' — ' + SEASON_TIPS[e.id], info.name);
    }

    syncWeather() {
      const id = this.world.weather.current;
      for (const b of this.wxButtons) {
        const on = b.dataset.weather === id;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      }
      this.el.stWeather.textContent = SV.WEATHER_DEFS[id].label;
      this.syncBadge();
    }
    syncSeason() {
      const s = this.world.season;
      const info = s.info;
      this.el.app.dataset.season = s.current;
      this.el.season.dataset.season = s.current;
      this.el.seasonName.textContent = info.name;
      this.el.stSeason.textContent = this.compact ? info.short : info.name;
      this.el.season.setAttribute('aria-label', info.name + ' — click to switch season (S)');
    }
    syncAuto() {
      const on = this.world.weather.auto;
      this.el.auto.setAttribute('aria-pressed', on ? 'true' : 'false');
      this.el.auto.title = on ? 'Auto weather ON — season-weighted random weather (A)' : 'Auto weather OFF (A)';
    }
    /** Badge each weather button with its availability in the current season. */
    syncAvailability() {
      const season = this.world.season.current;
      const tbl = SV.WEATHER_AVAILABILITY[season];
      const sname = SV.SEASON_INFO[season].name;
      this.wxButtons.forEach((b, i) => {
        const id = b.dataset.weather;
        const av = tbl[id];
        b.dataset.avail = av;
        const extra = av === 'none' ? ' — unseasonal in the ' + sname + ' (falls as sleet)' : ' — ' + AV_TEXT[av] + ' in the ' + sname;
        b.title = SV.WEATHER_DEFS[id].label + ' (' + (i + 1) + ')' + extra;
        b.setAttribute('aria-label', SV.WEATHER_DEFS[id].label + extra);
      });
      this.syncBadge();
    }
    syncBadge() {
      const wt = this.world.weather;
      const av = wt.availabilityOf(wt.current);
      const show = av === 'rare' || av === 'none';
      this.el.stBadge.hidden = !show;
      if (show) {
        this.el.stBadge.textContent = av === 'none' ? 'sleet' : 'rare';
        this.el.stBadge.dataset.kind = av;
      }
    }

    toast(text, short) {
      const el = this.el.toast;
      if (this.compact) {
        // tiny preview: no text overlay, just pulse the status chip
        this.el.status.classList.remove('pulse');
        void this.el.status.offsetWidth;
        this.el.status.classList.add('pulse');
        return;
      }
      el.textContent = text || short || '';
      el.classList.add('show');
      this.toastTimer = 3.6;
    }

    updateRing() {
      const s = this.world.season;
      const off = (100 * (1 - s.progress)).toFixed(2);
      this.el.ring.style.strokeDashoffset = off;
      this.el.seasonTime.textContent = 'next in ' + Math.ceil(s.timeLeft) + 's';
    }

    updateHud() {
      const app = this.app;
      const w = this.world;
      const ps = w.particles;
      const e = this.el;
      e.fps.textContent = app.fps.toFixed(0);
      e.ms.textContent = app.frameMs.toFixed(1) + ' ms';
      e.parts.textContent = String(ps.live);
      e.pool.textContent = ps.pool.created + ' made · ' + ps.pool.available + ' free';
      let types = '';
      for (let i = 0; i < SV.PT_NAMES.length; i++) {
        const c = ps.counts[i];
        if (c > 0) types += (types ? ' · ' : '') + SV.PT_NAMES[i] + ' ' + c;
      }
      e.types.textContent = types || '—';
      const ls = w.weather.lightning.stats;
      e.bolts.textContent = ls.strikes + ' strikes · ' + ls.sheet + ' sheet · ' + ls.hits + ' animal hits';
      const tor = w.weather.tornado;
      e.tornado.textContent = tor.active ? tor.state + (tor.target ? ' → ' + tor.target.label.split(' "')[0] : '') : 'none';
      e.ground.textContent = 'wet ' + Math.round(w.weather.wetness * 100) + '% · snow ' + Math.round(w.weather.snowCover * 100) + '% · puddles ' + w.puddles.count;
      e.quality.textContent = ['low', 'medium', 'high'][app.quality] + ' · dpr ' + w.dpr.toFixed(2);
      const pm = performance && performance.memory;
      e.mem.textContent = pm ? (pm.usedJSHeapSize / 1048576).toFixed(1) + ' MB' : 'n/a';
    }

    update(dt) {
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) {
        this.hudTimer = 0.25;
        if (!this.el.hud.hidden) this.updateHud();
        this.updateRing();
        const compact = this.compact;
        if (compact !== this._compact) {
          this._compact = compact;
          this.syncSeason();
        }
      }
      if (this.toastTimer > 0) {
        this.toastTimer -= dt;
        if (this.toastTimer <= 0) this.el.toast.classList.remove('show');
      }
    }
  }

  SV.UI = UI;
})();
