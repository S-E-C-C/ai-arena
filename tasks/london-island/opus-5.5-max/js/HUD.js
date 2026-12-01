/* ==========================================================================
 * HUD.js — binds the HTML overlay (index.html) to the App:
 *   season buttons (with auto-cycle progress ring), pause / skip time,
 *   auto-season, sound, "more" drawer (shortcuts + toggles), FPS / particle
 *   debug pill and keyboard shortcuts. Text is refreshed at ~10 Hz and only
 *   written to the DOM when it actually changes (no layout thrash).
 * ========================================================================== */
(function () {
  'use strict';
  const LND = (window.LND = window.LND || {});

  class HUD {
    constructor(app) {
      this.app = app;
      const $ = (id) => document.getElementById(id);
      this.el = {
        seasonIco: $('seasonIco'), seasonName: $('seasonName'), mood: $('mood'), phaseIco: $('phaseIco'),
        phaseName: $('phaseName'), clock: $('clock'), dayFill: $('dayFill'), lamp: $('lampIco'),
        debug: $('debug'), hint: $('hint'), panel: $('panel'),
        btnPause: $('btnPause'), btnSkip: $('btnSkip'), btnAuto: $('btnAuto'), btnSound: $('btnSound'), btnMore: $('btnMore'),
        chipAuto: $('chipAuto'), chipSound: $('chipSound'), chipRotate: $('chipRotate'), chipDebug: $('chipDebug'), btnClose: $('btnClose'),
      };
      this.seasonBtns = Array.prototype.slice.call(document.querySelectorAll('[data-season]'));
      this.cache = {};
      this.acc = 1;
      this.debugOn = window.innerWidth >= 640 && window.innerHeight >= 400;
      this._bind();
      this._syncToggles();
      // the gesture hint fades after a while or on the first interaction
      this.hintTimer = setTimeout(() => this.hideHint(), 7000);
      app.rig.onInteract = () => this.hideHint();
    }

    _bind() {
      const a = this.app, e = this.el;
      const on = (el, fn) => el && el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        fn();
        this._syncToggles();
      });
      this.seasonBtns.forEach((b) => on(b, () => a.setSeason(+b.dataset.season)));
      on(e.btnPause, () => a.togglePause());
      on(e.btnSkip, () => a.skipPhase());
      on(e.btnAuto, () => a.toggleAutoSeason());
      on(e.chipAuto, () => a.toggleAutoSeason());
      on(e.btnSound, () => a.toggleSound());
      on(e.chipSound, () => a.toggleSound());
      on(e.chipRotate, () => a.toggleAutoRotate());
      on(e.chipDebug, () => (this.debugOn = !this.debugOn));
      on(e.btnMore, () => this.togglePanel());
      on(e.btnClose, () => this.togglePanel(false));

      window.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const k = ev.key;
        let handled = true;
        if (k >= '1' && k <= '4') a.setSeason(+k - 1);
        else if (k === ' ') a.togglePause();
        else if (k === 'n' || k === 'N') a.skipPhase();
        else if (k === 'a' || k === 'A') a.toggleAutoSeason();
        else if (k === 'm' || k === 'M') a.toggleSound();
        else if (k === 'd' || k === 'D') this.debugOn = !this.debugOn;
        else if (k === 'r' || k === 'R') a.toggleAutoRotate();
        else if (k === 'h' || k === 'H' || k === '?') this.togglePanel();
        else if (k === 'Escape') this.togglePanel(false);
        else if (k === 'ArrowLeft') a.rig.nudge(1.6);
        else if (k === 'ArrowRight') a.rig.nudge(-1.6);
        else if (k === '+' || k === '=') a.rig.zoomBy(0.85);
        else if (k === '-' || k === '_') a.rig.zoomBy(1.18);
        else handled = false;
        if (handled) {
          ev.preventDefault();
          this._syncToggles();
          this.hideHint();
        }
      });
    }

    hideHint() {
      if (this.el.hint) this.el.hint.classList.add('hide');
      clearTimeout(this.hintTimer);
    }

    togglePanel(force) {
      const p = this.el.panel, open = force == null ? p.hidden : force;
      p.hidden = !open;
      this.el.btnMore.setAttribute('aria-expanded', String(open));
      this.el.btnMore.classList.toggle('on', open);
    }

    _set(key, el, value, prop) {
      if (!el || this.cache[key] === value) return;
      this.cache[key] = value;
      if (prop) el.style.setProperty(prop, value);
      else el.textContent = value;
    }

    /** Reflect on/off states on buttons (aria-pressed + icons). */
    _syncToggles() {
      const a = this.app, e = this.el;
      const paused = a.day.paused, auto = a.seasons.auto, snd = a.audio.enabled, rot = a.rig.autoRotate;
      e.btnPause.textContent = paused ? '▶' : '⏸';
      e.btnPause.setAttribute('aria-label', paused ? 'Resume day cycle' : 'Pause day cycle');
      e.btnPause.classList.toggle('on', paused);
      for (const b of [e.btnAuto, e.chipAuto]) if (b) b.setAttribute('aria-pressed', String(auto));
      for (const b of [e.btnSound, e.chipSound]) if (b) b.setAttribute('aria-pressed', String(snd));
      if (e.btnSound) e.btnSound.textContent = snd ? '🔊' : '🔇';
      if (e.chipSound) e.chipSound.textContent = (snd ? '🔊' : '🔇') + ' Sound';
      if (e.chipRotate) e.chipRotate.setAttribute('aria-pressed', String(rot));
      if (e.chipDebug) e.chipDebug.setAttribute('aria-pressed', String(this.debugOn));
      e.debug.hidden = !this.debugOn;
    }

    update(dt, info) {
      this.acc += dt;
      if (this.acc < 0.1) return; // ~10 Hz is plenty for text
      this.acc = 0;
      const a = this.app, e = this.el, day = a.day.state, ss = a.seasons, cur = ss.current;
      this._set('si', e.seasonIco, cur.icon);
      this._set('sn', e.seasonName, cur.name);
      this._set('mood', e.mood, cur.mood);
      this._set('pi', e.phaseIco, day.icon);
      this._set('pn', e.phaseName, day.phase);
      this._set('clk', e.clock, a.day.timeString);
      this._set('lamp', e.lamp, day.lampsOn ? '💡' : '');
      this._set('day', e.dayFill, day.t.toFixed(3), '--t');
      this.seasonBtns.forEach((b, i) => {
        const active = i === ss.index;
        if (this.cache['sb' + i] !== active) {
          this.cache['sb' + i] = active;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        }
      });
      const ab = this.seasonBtns[ss.index];
      if (ab) this._set('prog', ab, (ss.auto ? ss.progress : 0).toFixed(3), '--p');
      if (this.debugOn) {
        this._set('dbg', e.debug, info.fps.toFixed(0) + ' FPS · ' + info.particles + ' particles · ' + info.calls + ' calls · ' + info.pr.toFixed(2) + 'x');
      }
      if (e.debug.hidden === this.debugOn) e.debug.hidden = !this.debugOn;
    }
  }

  LND.HUD = HUD;
})();
