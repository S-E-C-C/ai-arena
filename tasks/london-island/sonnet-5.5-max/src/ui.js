/* ==========================================================================
 * ui.js — HUD: status chip, season / time / sound buttons, settings drawer,
 *         debug read-out, toasts and keyboard shortcuts.
 *
 * The DOM is only touched when a value actually changes and at most ~5 times a
 * second, so the HUD costs nothing per frame.
 * Layout is handled by style.css (compact docked toolbar for tiny iframes).
 * ========================================================================== */
(function (root) {
  'use strict';
  const NS = root.LondonIsland;
  const core = NS.core;
  const SEASONS = core.SEASONS;
  const $ = (id) => document.getElementById(id);

  const PHASE = {
    Dawn: { icon: '🌅', zh: '黎明' }, Day: { icon: '☀️', zh: '白天' }, Dusk: { icon: '🌇', zh: '黃昏' }, Night: { icon: '🌙', zh: '夜晚' },
  };

  class HUD {
    constructor(app) {
      this.app = app;
      this.acc = 1;
      this.cache = {};
      this.debug = false;
      this.hidden = false;
      this.toastTimer = 0;
      this.el = {
        icon: $('st-icon'), name: $('st-name'), clock: $('st-clock'), phase: $('st-phase'),
        debug: $('debug'), hint: $('hint'), toast: $('toast'), root: $('app'),
        pause: $('btn-pause'), time: $('btn-time'), sound: $('btn-sound'), menu: $('btn-menu'),
        drawer: $('drawer'), close: $('dr-close'), auto: $('dr-auto'), slider: $('dr-time'), sliderLabel: $('dr-time-label'),
        pauseCb: $('dr-pause'), rotate: $('dr-rotate'), soundCb: $('dr-sound'), debugCb: $('dr-debug'), quality: $('dr-quality'), reset: $('dr-reset'),
        seasons: Array.prototype.slice.call(document.querySelectorAll('[data-season]')),
      };
      this._bind();
      setTimeout(() => { if (this.el.hint) this.el.hint.classList.add('fade'); }, 7000);
      this.update(1);
    }

    /* ------------------------------------------------------------------ actions */
    toast(msg) {
      const t = this.el.toast;
      if (!t) return;
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => t.classList.remove('show'), 1700);
    }
    seasonClick(k) {
      const tl = this.app.weather.timeline;
      if (!tl.auto && tl.locked === k) { tl.setAuto(true); this.toast('↻ ' + 'Auto seasons · 自動換季'); }
      else { tl.lock(k); this.toast(SEASONS[k].icon + ' ' + SEASONS[k].en + ' · ' + SEASONS[k].zh + '  (locked 🔒)'); }
      this.update(1);
    }
    setAutoSeasons(on) {
      const tl = this.app.weather.timeline;
      if (on) { tl.setAuto(true); this.toast('↻ Auto seasons · 自動換季'); } else { tl.lock(tl.index); this.toast(SEASONS[tl.index].icon + ' locked 🔒'); }
      this.update(1);
    }
    togglePause() {
      const c = this.app.cycle.clock;
      c.paused = !c.paused;
      this.toast(c.paused ? '⏸ Day cycle paused · 已暫停' : '▶ Day cycle running · 繼續');
      this.update(1);
    }
    nextTime() {
      const p = this.app.cycle.nextPreset();
      const name = { dawn: 'Dawn 黎明', noon: 'Noon 正午', dusk: 'Dusk 黃昏', night: 'Night 夜晚' }[p.id];
      this.toast(p.icon + ' ' + name);
    }
    toggleSound() {
      const s = this.app.sound;
      if (!s.available) { this.toast('🔇 Audio not supported'); return; }
      const on = s.toggle();
      this.toast(on ? '🔊 Sound on · 音效開啟' : '🔇 Sound off');
      this.update(1);
    }
    setDebug(on) {
      this.debug = !!on;
      if (this.el.debug) this.el.debug.hidden = !this.debug;
      if (this.el.debugCb) this.el.debugCb.checked = this.debug;
    }
    toggleDrawer(force) {
      const d = this.el.drawer;
      const open = force != null ? force : d.hidden;
      d.hidden = !open;
      this.el.menu.setAttribute('aria-expanded', String(open));
      this.el.menu.classList.toggle('on', open);
    }
    toggleHud() {
      this.hidden = !this.hidden;
      this.el.root.classList.toggle('hud-hidden', this.hidden);
    }

    /* ------------------------------------------------------------------ events */
    _bind() {
      const E = this.el, app = this.app;
      E.seasons.forEach((b) => b.addEventListener('click', () => this.seasonClick(parseInt(b.getAttribute('data-season'), 10))));
      E.pause.addEventListener('click', () => this.togglePause());
      E.time.addEventListener('click', () => this.nextTime());
      E.sound.addEventListener('click', () => this.toggleSound());
      E.menu.addEventListener('click', () => this.toggleDrawer());
      E.close.addEventListener('click', () => this.toggleDrawer(false));
      E.auto.addEventListener('change', () => this.setAutoSeasons(E.auto.checked));
      E.pauseCb.addEventListener('change', () => { app.cycle.clock.paused = E.pauseCb.checked; this.update(1); });
      E.rotate.addEventListener('change', () => { app.rig.autoRotate = E.rotate.checked; app.rig.idle = 0; });
      E.soundCb.addEventListener('change', () => { if (E.soundCb.checked !== app.sound.enabled) this.toggleSound(); });
      E.debugCb.addEventListener('change', () => this.setDebug(E.debugCb.checked));
      E.quality.addEventListener('change', () => { app.setQualityMode(E.quality.value); this.toast('Quality: ' + E.quality.value); });
      E.reset.addEventListener('click', () => { app.rig.reset(); this.toast('⟲ Camera reset'); });
      // time slider: dragging freezes the clock, releasing lets it run again
      const clock = () => app.cycle.clock;
      E.slider.addEventListener('pointerdown', () => { clock().scrubbing = true; });
      E.slider.addEventListener('input', () => { clock().scrubbing = true; clock().setPhase(parseInt(E.slider.value, 10) / 1000); this.update(1); });
      const endScrub = () => { clock().scrubbing = false; };
      E.slider.addEventListener('change', endScrub);
      E.slider.addEventListener('pointerup', endScrub);
      E.slider.addEventListener('blur', endScrub);

      root.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const tag = e.target && e.target.tagName;
        const inControl = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
        switch (e.key) {
          case '1': case '2': case '3': case '4': this.seasonClick(parseInt(e.key, 10) - 1); break;
          case '0': this.setAutoSeasons(true); break;
          case ' ': if (inControl) return; e.preventDefault(); this.togglePause(); break;
          case 't': case 'T': this.nextTime(); break;
          case 'm': case 'M': this.toggleSound(); break;
          case 'd': case 'D': this.setDebug(!this.debug); break;
          case 'a': case 'A': app.rig.autoRotate = !app.rig.autoRotate; this.toast(app.rig.autoRotate ? '⟳ Auto-rotate on' : '⟳ Auto-rotate off'); this.update(1); break;
          case 's': case 'S': this.toggleDrawer(); break;
          case 'h': case 'H': this.toggleHud(); break;
          case 'Escape': this.toggleDrawer(false); break;
          default: return;
        }
      });
      // the hint disappears as soon as the user interacts with the scene
      app.canvas.addEventListener('pointerdown', () => { if (E.hint) E.hint.classList.add('fade'); }, { once: true });
    }

    /* ------------------------------------------------------------------ refresh */
    _set(key, el, val, attr) {
      if (!el || this.cache[key] === val) return;
      this.cache[key] = val;
      if (attr) el.setAttribute(attr, val); else el.textContent = val;
    }
    _flag(key, el, cls, on) {
      if (!el || this.cache[key] === on) return;
      this.cache[key] = on;
      el.classList.toggle(cls, !!on);
    }

    update(dt) {
      this.acc += dt;
      if (this.acc < 0.2) return;
      this.acc = 0;
      const app = this.app, a = app.atm;
      if (!a) return;
      const tl = app.weather.timeline, clock = app.cycle.clock, E = this.el;

      // ---- status chip: dominant season (+ arrow while two seasons are cross-fading) and the simulated clock
      const w = tl.weights;
      let i0 = 0, i1 = -1;
      for (let i = 1; i < 4; i++) if (w[i] > w[i0]) i0 = i;
      for (let i = 0; i < 4; i++) if (i !== i0 && w[i] > 0.14 && (i1 < 0 || w[i] > w[i1])) i1 = i;
      const S0 = SEASONS[i0];
      this._set('icon', E.icon, i1 >= 0 ? S0.icon + '›' + SEASONS[i1].icon : S0.icon);
      this._set('name', E.name, S0.en + ' ' + S0.zh);
      const hh = Math.floor(a.hours), mm = Math.floor((a.hours - hh) * 60);
      this._set('clock', E.clock, String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'));
      const ph = PHASE[a.name] || PHASE.Day;
      this._set('phase', E.phase, ph.icon);
      this._set('phaseT', E.phase, ph.zh + ' ' + a.name, 'title');

      // ---- season buttons
      E.seasons.forEach((b) => {
        const k = parseInt(b.getAttribute('data-season'), 10);
        this._set('sp' + k, b, String(!tl.auto && tl.locked === k), 'aria-pressed');
        this._flag('sc' + k, b, 'current', tl.index === k);
      });
      this._flag('autoOn', E.root, 'auto-seasons', tl.auto);

      // ---- time / sound controls
      this._set('pause', E.pause, clock.paused ? '▶' : '⏸');
      this._set('pauseT', E.pause, clock.paused ? 'Resume day cycle · 繼續 (Space)' : 'Pause day cycle · 暫停 (Space)', 'title');
      this._set('snd', E.sound, app.sound.enabled ? '🔊' : '🔇');
      this._set('sndP', E.sound, String(app.sound.enabled), 'aria-pressed');

      // ---- drawer (only while open)
      if (!E.drawer.hidden) {
        if (E.auto.checked !== tl.auto) E.auto.checked = tl.auto;
        if (E.pauseCb.checked !== clock.paused) E.pauseCb.checked = clock.paused;
        if (E.rotate.checked !== app.rig.autoRotate) E.rotate.checked = app.rig.autoRotate;
        if (E.soundCb.checked !== app.sound.enabled) E.soundCb.checked = app.sound.enabled;
        if (!clock.scrubbing && document.activeElement !== E.slider) E.slider.value = String(Math.round(clock.phase * 1000));
        this._set('sliderL', E.sliderLabel, this.cache.clock + ' · ' + ph.icon + ' ' + ph.zh);
      }

      // ---- debug read-out
      if (this.debug && E.debug) {
        const m = app.metrics;
        this._set('dbg', E.debug,
          'FPS ' + m.fps.toFixed(0) + ' · ' + m.frameMs.toFixed(1) + 'ms · ✦ ' + m.particles + ' particles · ' + m.calls + ' draws · ' + (m.tris / 1000).toFixed(1) + 'k tris · geo ' + m.geos + ' · tex ' + m.texs + ' · Q' + app.level);
      }
    }
  }

  NS.HUD = HUD;
})(typeof window !== 'undefined' ? window : globalThis);
