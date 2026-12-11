/* global Utils, SEASONS */
'use strict';

/**
 * UI — wires the HUD (status pill, controls drawer, debug panel, keyboard shortcuts)
 * to the App. DOM writes are skipped when the displayed value hasn't changed.
 */
class UI {
  constructor(app) {
    this.app = app;
    const q = id => document.getElementById(id);
    this.el = {
      hud: q('hud'), loading: q('loading'), seasonIcon: q('season-icon'), seasonName: q('season-name'),
      timeIcon: q('time-icon'), clock: q('clock'), debug: q('debug'), dbgFps: q('dbg-fps'),
      dbgParticles: q('dbg-particles'), dbgCalls: q('dbg-calls'), dbgTris: q('dbg-tris'), dbgSeason: q('dbg-season'),
      controls: q('controls'), menuToggle: q('menu-toggle'), slider: q('time-slider'),
      btnAuto: q('btn-auto'), btnNight: q('btn-night'), btnPause: q('btn-pause'), btnSound: q('btn-sound'),
      btnDebug: q('btn-debug'), hint: q('hint')
    };
    this.seasonButtons = Array.from(document.querySelectorAll('[data-season]'));
    this._last = { season: -1, clock: '', icon: '', auto: null, paused: null, sound: null };
    this._dbgAccum = 0;
    this.sliding = false;

    this.seasonButtons.forEach(b => b.addEventListener('click', () => app.setSeason(+b.dataset.season)));
    this.el.btnAuto.addEventListener('click', () => app.toggleAuto());
    this.el.btnNight.addEventListener('click', () => app.toggleNight());
    this.el.btnPause.addEventListener('click', () => app.togglePause());
    this.el.btnSound.addEventListener('click', () => app.toggleSound());
    this.el.btnDebug.addEventListener('click', () => this.toggleDebug());
    this.el.menuToggle.addEventListener('click', () => {
      const open = this.el.controls.classList.toggle('open');
      this.el.menuToggle.classList.toggle('active', open);
    });

    const slider = this.el.slider;
    slider.addEventListener('input', () => { this.sliding = true; app.dayNight.setPhase(slider.value / 1000); });
    slider.addEventListener('change', () => { this.sliding = false; });
    slider.addEventListener('pointerup', () => { this.sliding = false; });

    window.addEventListener('keydown', e => this._onKey(e));
    setTimeout(() => this.el.hint.classList.add('faded'), 8000);
  }

  _onKey(e) {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    switch (e.key) {
      case '1': case '2': case '3': case '4': this.app.setSeason(+e.key - 1); break;
      case 'a': case 'A': this.app.toggleAuto(); break;
      case 'n': case 'N': this.app.toggleNight(); break;
      case ' ': this.app.togglePause(); e.preventDefault(); break;
      case 'm': case 'M': this.app.toggleSound(); break;
      case 'd': case 'D': case 'i': case 'I': this.toggleDebug(); break;
      case 'h': case 'H': this.el.hud.classList.toggle('hidden'); break;
      case 'ArrowLeft': this.app.dayNight.setPhase(this.app.dayNight.phase - 0.02); break;
      case 'ArrowRight': this.app.dayNight.setPhase(this.app.dayNight.phase + 0.02); break;
      default: return;
    }
  }

  toggleDebug() {
    const shown = this.el.debug.classList.toggle('hidden');
    this.el.btnDebug.classList.toggle('active', !shown);
  }

  hideLoading() { this.el.loading.classList.add('hidden'); }

  showError(msg) {
    this.el.loading.classList.remove('hidden');
    const t = document.getElementById('loading-text');
    if (t) t.textContent = msg;
    const sp = this.el.loading.querySelector('.spinner');
    if (sp) sp.style.display = 'none';
  }

  update(dt, state, seasons, stats) {
    const L = this._last, el = this.el;

    // Season
    const si = seasons.dominant;
    if (si !== L.season) {
      L.season = si;
      el.seasonIcon.textContent = SEASONS[si].icon;
      el.seasonName.textContent = SEASONS[si].name + ' · ' + SEASONS[si].zh;
      this.seasonButtons.forEach((b, i) => b.classList.toggle('active', i === si));
    }

    // Clock + icon
    const clock = Utils.formatClock(state.hour);
    if (clock !== L.clock) { L.clock = clock; el.clock.textContent = clock; }
    const icon = state.sunY > 0.3 ? '☀️' : state.sunY > -0.06 ? '🌅' : '🌙';
    if (icon !== L.icon) { L.icon = icon; el.timeIcon.textContent = icon; }
    if (!this.sliding) el.slider.value = Math.round(state.phase * 1000);

    // Toggle button states
    if (seasons.auto !== L.auto) { L.auto = seasons.auto; el.btnAuto.classList.toggle('active', seasons.auto); }
    if (this.app.paused !== L.paused) { L.paused = this.app.paused; el.btnPause.textContent = this.app.paused ? '▶' : '⏸'; el.btnPause.classList.toggle('active', this.app.paused); }
    if (this.app.audio.enabled !== L.sound) { L.sound = this.app.audio.enabled; el.btnSound.textContent = L.sound ? '🔊' : '🔇'; el.btnSound.classList.toggle('active', L.sound); }

    // Debug panel (4 Hz refresh)
    if (!el.debug.classList.contains('hidden')) {
      this._dbgAccum += dt;
      if (this._dbgAccum > 0.25) {
        this._dbgAccum = 0;
        el.dbgFps.textContent = stats.fps.toFixed(0);
        el.dbgParticles.textContent = stats.particles;
        el.dbgCalls.textContent = stats.calls;
        el.dbgTris.textContent = (stats.triangles / 1000).toFixed(1) + 'k';
        el.dbgSeason.textContent = seasons.weights.map(w => Math.round(w * 100)).join('/');
      }
    }
  }
}
