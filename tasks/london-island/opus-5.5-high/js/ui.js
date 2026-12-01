'use strict';
/* =========================================================================
 * ui.js — HUD, toolbar, help drawer, keyboard shortcuts, debug readout
 *
 * DOM writes are throttled (status ≈ 10 Hz, debug 2 Hz) and only happen
 * when the text actually changes, so the HUD never costs frame time.
 * ========================================================================= */

class UI {
  constructor(app) {
    this.app = app;
    const $ = (id) => document.getElementById(id);
    this.el = {
      seasonIcon: $('seasonIcon'), seasonName: $('seasonName'), phaseIcon: $('phaseIcon'), clock: $('clock'),
      dayFill: $('dayFill'), seasonFill: $('seasonFill'), status: $('status'),
      debug: $('debug'), fps: $('dbgFps'), ms: $('dbgMs'), particles: $('dbgParticles'), breakdown: $('dbgBreakdown'),
      calls: $('dbgCalls'), tris: $('dbgTris'), quality: $('dbgQuality'),
      help: $('help'), btnHelp: $('btnHelp'), btnHelpClose: $('btnHelpClose'), chkDebug: $('chkDebug'),
      btnAuto: $('btnAuto'), btnPhase: $('btnPhase'), btnSound: $('btnSound'), hint: $('hint'),
      seasonBtns: [...document.querySelectorAll('.tb.season')],
    };
    this._statusT = 0;
    this._debugT = 0;
    this._frames = 0;
    this._last = {};

    // Debug readout visible by default on roomy screens only.
    const roomy = window.innerWidth >= 900 && window.innerHeight >= 560;
    this.setDebug(roomy);

    this._bindButtons();
    this._bindKeys();
    setTimeout(() => this.hideHint(), 6000);
  }

  _bindButtons() {
    const e = this.el, app = this.app;
    e.seasonBtns.forEach((b) => b.addEventListener('click', () => app.seasons.setSeason(+b.dataset.season)));
    e.btnAuto.addEventListener('click', () => this.togglePause());
    e.btnPhase.addEventListener('click', () => app.dayNight.skipToNextPhase());
    e.btnSound.addEventListener('click', () => this.toggleSound());
    e.btnHelp.addEventListener('click', () => this.toggleHelp());
    e.btnHelpClose.addEventListener('click', () => this.toggleHelp(false));
    e.chkDebug.addEventListener('change', () => this.setDebug(e.chkDebug.checked));
    // Clicking the 3D view closes the drawer (keeps the preview uncluttered).
    app.stage.addEventListener('pointerdown', () => this.toggleHelp(false));
  }

  _bindKeys() {
    window.addEventListener('keydown', (ev) => {
      if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
      const app = this.app;
      switch (ev.key) {
        case '1': case '2': case '3': case '4': app.seasons.setSeason(+ev.key - 1); break;
        case ' ': ev.preventDefault(); this.togglePause(); break;
        case 'n': case 'N': app.dayNight.skipToNextPhase(); break;
        case 's': case 'S': app.seasons.next(); break;
        case 'm': case 'M': this.toggleSound(); break;
        case 'd': case 'D': this.setDebug(this.el.debug.hidden); break;
        case 'h': case 'H': case '?': this.toggleHelp(); break;
        case 'Escape': this.toggleHelp(false); break;
        case 'ArrowLeft': app.rig.nudge(0.35); break;
        case 'ArrowRight': app.rig.nudge(-0.35); break;
        default: return;
      }
      this.hideHint();
    });
  }

  hideHint() { this.el.hint.classList.add('gone'); }

  togglePause() {
    const app = this.app;
    const paused = !app.dayNight.paused;
    app.dayNight.paused = paused;
    app.seasons.paused = paused;
    this.el.btnAuto.textContent = paused ? '▶' : '⏸';
    this.el.btnAuto.setAttribute('aria-pressed', String(!paused));
    this.el.btnAuto.setAttribute('aria-label', paused ? 'Resume cycles' : 'Pause cycles');
  }

  toggleSound() {
    const on = this.app.audio.toggle();
    this.el.btnSound.textContent = on ? '🔊' : '🔇';
    this.el.btnSound.setAttribute('aria-pressed', String(on));
  }

  toggleHelp(force) {
    const show = force === undefined ? this.el.help.hidden : force;
    this.el.help.hidden = !show;
    this.el.btnHelp.setAttribute('aria-expanded', String(show));
  }

  setDebug(on) {
    this.el.debug.hidden = !on;
    this.el.chkDebug.checked = on;
  }

  _set(node, key, value) {
    if (this._last[key] !== value) { this._last[key] = value; node.textContent = value; }
  }

  update(dt) {
    const app = this.app;
    this._frames++;
    this._statusT += dt;
    this._debugT += dt;

    if (this._statusT >= 0.1) {
      this._statusT = 0;
      const s = app.seasons.current, dn = app.dayNight;
      this._set(this.el.seasonIcon, 'si', s.icon);
      this._set(this.el.seasonName, 'sn', s.name);
      this._set(this.el.phaseIcon, 'pi', dn.phase.icon);
      this._set(this.el.clock, 'ck', dn.clockString());
      this.el.dayFill.style.width = `${(dn.t * 100).toFixed(1)}%`;
      this.el.seasonFill.style.width = `${(app.seasons.seasonProgress * 100).toFixed(1)}%`;
      if (this._last.idx !== app.seasons.index) {
        this._last.idx = app.seasons.index;
        this.el.seasonBtns.forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.season === app.seasons.index)));
        this.el.status.title = `${s.name} · ${s.mood}`;
      }
    }

    if (this._debugT >= 0.5) {
      const fps = this._frames / this._debugT;
      this._frames = 0;
      this._debugT = 0;
      if (!this.el.debug.hidden) {
        const c = app.weather.counts;
        const info = app.renderer.info.render;
        this._set(this.el.fps, 'fps', fps.toFixed(0));
        this._set(this.el.ms, 'ms', (1000 / Math.max(fps, 1)).toFixed(1));
        this._set(this.el.particles, 'pt', String(app.weather.total));
        this._set(this.el.breakdown, 'bd', `❄${c.snow} 🍁${c.leaves} 💧${c.rain} ✨${c.fireflies}`);
        this._set(this.el.calls, 'dc', String(info.calls));
        this._set(this.el.tris, 'tr', info.triangles > 999 ? `${(info.triangles / 1000).toFixed(0)}k` : String(info.triangles));
        this._set(this.el.quality, 'q', app.qualityName);
      }
    }
  }
}
