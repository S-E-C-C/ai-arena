/* global DayNightCycle */
/**
 * HUD — thin DOM overlay: time-of-day pill, compact control bar, optional
 * debug readout and a help panel. Text updates are throttled to 4 Hz so the
 * DOM never becomes a per-frame cost.
 */
class HUD {
  constructor(app) {
    this.app = app;
    const $ = (id) => document.getElementById(id);

    this.el = {
      timeIcon: $('time-icon'),
      timeLabel: $('time-label'),
      timeClock: $('time-clock'),
      debug: $('debug'),
      dbgFps: $('dbg-fps'),
      dbgLeaves: $('dbg-leaves'),
      dbgCalls: $('dbg-calls'),
      dbgPhase: $('dbg-phase'),
      hint: $('hint'),
      help: $('help'),
      btnPause: $('btn-pause'),
      btnSpeed: $('btn-speed'),
      btnSound: $('btn-sound'),
      btnDebug: $('btn-debug'),
      btnHelp: $('btn-help'),
      helpClose: $('help-close')
    };

    this.textTimer = 0;
    this.lastLabel = '';

    this.el.btnPause.addEventListener('click', () => app.togglePause());
    this.el.btnSpeed.addEventListener('click', () => app.cycleSpeed());
    this.el.btnSound.addEventListener('click', () => app.toggleSound());
    this.el.btnDebug.addEventListener('click', () => this.toggleDebug());
    this.el.btnHelp.addEventListener('click', () => this.toggleHelp());
    this.el.helpClose.addEventListener('click', () => this.toggleHelp(false));

    // Fade the "drag to rotate" hint after a few seconds or on first interaction.
    this.hintTimeout = setTimeout(() => this.hideHint(), 6000);
    app.canvas.addEventListener('pointerdown', () => this.hideHint(), { once: true });
  }

  hideHint() {
    clearTimeout(this.hintTimeout);
    this.el.hint.classList.add('fade');
  }

  setPaused(paused) {
    this.el.btnPause.textContent = paused ? '▶' : '⏸';
    this.el.btnPause.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }

  setSpeed(speed) {
    this.el.btnSpeed.textContent = (speed % 1 === 0 ? speed : speed.toFixed(2).replace(/0+$/, '')) + '×';
  }

  setSound(on, supported) {
    this.el.btnSound.textContent = on ? '🔊' : '🔈';
    this.el.btnSound.disabled = supported === false;
  }

  toggleDebug(force) {
    const show = force != null ? force : this.el.debug.classList.contains('hidden');
    this.el.debug.classList.toggle('hidden', !show);
    this.el.btnDebug.classList.toggle('active', show);
    return show;
  }

  toggleHelp(force) {
    const show = force != null ? force : this.el.help.classList.contains('hidden');
    this.el.help.classList.toggle('hidden', !show);
    this.el.btnHelp.classList.toggle('active', show);
    return show;
  }

  /** info: { fps, leaves, calls, triangles } */
  update(dt, state, info) {
    this.textTimer -= dt;
    if (this.textTimer > 0) return;
    this.textTimer = 0.25;

    if (state.label !== this.lastLabel) {
      const L = DayNightCycle.LABELS[state.label];
      this.el.timeIcon.textContent = L.icon;
      this.el.timeLabel.textContent = L.zh + ' ' + L.en;
      this.lastLabel = state.label;
    }
    this.el.timeClock.textContent = state.clock;

    if (!this.el.debug.classList.contains('hidden')) {
      this.el.dbgFps.textContent = Math.round(info.fps);
      this.el.dbgLeaves.textContent = info.leaves;
      this.el.dbgCalls.textContent = info.calls + ' / ' + (info.triangles / 1000).toFixed(1) + 'k';
      this.el.dbgPhase.textContent = state.phase.toFixed(3) + (state.lightsOn > 0.5 ? ' 💡' : '');
    }
  }
}

window.HUD = HUD;
