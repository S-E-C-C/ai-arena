/* =============================================================================
 * ui.js — HUD / control panel (responsive down to 320x200) + Web Audio ambience
 *
 * Layout contract for the tiny embedded preview:
 *   - Only two fixed, non-overlapping clusters are ever visible: a status badge
 *     (top-left) and an icon toolbar (top-right).
 *   - The full control panel is a collapsible sheet; it is closed by default and
 *     never covers more than ~58% of the viewport height when open.
 *   - Below 430px the badge collapses to icons and the panel becomes a bottom
 *     drawer with 32px touch targets.
 * ========================================================================== */
(function (global) {
  'use strict';

  const LD = global.LD;
  const M = LD.M;

  /* ============================================================== HUD ==== */
  class HUD {
    constructor(app) {
      this.app = app;
      this.el = {};
      const ids = ['hud', 'badge', 'bSeason', 'bSeasonText', 'bTime', 'bTimeText', 'bClock',
        'bFps', 'toolbar', 'btnPanel', 'btnSound', 'btnStats', 'panel', 'stats',
        'hint', 'seasonRow', 'timeRow', 'btnAutoSeason', 'btnAutoTime', 'btnReset',
        'statLines', 'btnClose', 'btnOpen'];
      ids.forEach((id) => { this.el[id] = document.getElementById(id); });

      // Inside an iframe preview, offer an "open full size" escape hatch.
      if (this.el.btnOpen && global.self !== global.top) {
        this.el.btnOpen.hidden = false;
        try { this.el.btnOpen.href = global.location.href; } catch (e) {}
      }

      this.panelOpen = false;
      this.statsOpen = false;
      this.hudVisible = true;
      this._acc = 0;
      this._lastText = {};

      this._bindButtons();
      this._bindKeys();
      this._hintTimer = setTimeout(() => this.el.hint && this.el.hint.classList.add('fade'), 5200);
      this.applyLayout();
    }

    _bindButtons() {
      const app = this.app, el = this.el;

      el.btnPanel && el.btnPanel.addEventListener('click', () => this.togglePanel());
      el.btnClose && el.btnClose.addEventListener('click', () => this.togglePanel(false));
      el.btnStats && el.btnStats.addEventListener('click', () => this.toggleStats());
      el.btnSound && el.btnSound.addEventListener('click', () => this.toggleSound());

      // Season buttons (data-season="0..3")
      if (el.seasonRow) {
        el.seasonRow.querySelectorAll('button').forEach((b) => {
          b.addEventListener('click', () => {
            app.season.setSeason(parseInt(b.dataset.season, 10));
            app.season.auto = false;
            this.syncToggles();
          });
        });
      }
      // Time-of-day buttons (data-time="day|dusk|night|dawn")
      if (el.timeRow) {
        el.timeRow.querySelectorAll('button').forEach((b) => {
          b.addEventListener('click', () => {
            app.cycle.setTimeOfDay(b.dataset.time);
            app.cycle.autoRun = false;
            this.syncToggles();
          });
        });
      }
      el.btnAutoSeason && el.btnAutoSeason.addEventListener('click', () => {
        app.season.auto = !app.season.auto; this.syncToggles();
      });
      el.btnAutoTime && el.btnAutoTime.addEventListener('click', () => {
        app.cycle.autoRun = !app.cycle.autoRun; this.syncToggles();
      });
      el.btnReset && el.btnReset.addEventListener('click', () => app.controls.reset());

      this.syncToggles();
    }

    _bindKeys() {
      const app = this.app;
      const timePresets = ['day', 'dusk', 'night', 'dawn'];
      let timeIdx = 0;
      window.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k >= '1' && k <= '4') {
          app.season.setSeason(parseInt(k, 10) - 1); app.season.auto = false;
        } else if (k === 'n') {
          app.season.next(); app.season.auto = false;
        } else if (k === 'q') {
          app.cycle.setPhase(app.cycle.phase - 0.035);
        } else if (k === 'e') {
          app.cycle.setPhase(app.cycle.phase + 0.035);
        } else if (k === 't') {
          timeIdx = (timeIdx + 1) % 4;
          app.cycle.setTimeOfDay(timePresets[timeIdx]); app.cycle.autoRun = false;
        } else if (k === ' ') {
          e.preventDefault();
          const run = !(app.cycle.autoRun && app.season.auto);
          app.cycle.autoRun = run; app.season.auto = run;
        } else if (k === 'd') { this.toggleStats(); }
        else if (k === 'm') { this.toggleSound(); }
        else if (k === 'c') { this.togglePanel(); }
        else if (k === 'r') { app.controls.reset(); }
        else if (k === 'h') {
          this.hudVisible = !this.hudVisible;
          this.el.hud.classList.toggle('hidden', !this.hudVisible);
        } else return;
        this.syncToggles();
      });
    }

    togglePanel(force) {
      this.panelOpen = force === undefined ? !this.panelOpen : force;
      this.el.panel.classList.toggle('open', this.panelOpen);
      this.el.btnPanel.classList.toggle('active', this.panelOpen);
      this.el.panel.setAttribute('aria-hidden', String(!this.panelOpen));
      // body classes let the stylesheet hide anything that would overlap the
      // sheet in the tiny embedded layout.
      document.body.classList.toggle('panel-on', this.panelOpen);
    }
    toggleStats() {
      this.statsOpen = !this.statsOpen;
      this.el.stats.classList.toggle('open', this.statsOpen);
      this.el.btnStats.classList.toggle('active', this.statsOpen);
      document.body.classList.toggle('stats-on', this.statsOpen);
    }
    toggleSound() {
      const on = this.app.audio.toggle();
      this.el.btnSound.textContent = on ? '🔊' : '🔈';
      this.el.btnSound.classList.toggle('active', on);
    }

    syncToggles() {
      const app = this.app, el = this.el;
      // In the micro layout the three wide buttons share one row, so they get
      // abbreviated captions instead of wrapping.
      const micro = document.body.classList.contains('micro');
      if (el.btnAutoSeason) {
        el.btnAutoSeason.classList.toggle('active', app.season.auto);
        el.btnAutoSeason.textContent = micro
          ? (app.season.auto ? 'Seasons ▶' : 'Seasons ⏸')
          : (app.season.auto ? 'Auto seasons: ON' : 'Auto seasons: OFF');
      }
      if (el.btnAutoTime) {
        el.btnAutoTime.classList.toggle('active', app.cycle.autoRun);
        el.btnAutoTime.textContent = micro
          ? (app.cycle.autoRun ? 'Time ▶' : 'Time ⏸')
          : (app.cycle.autoRun ? 'Auto day/night: ON' : 'Auto day/night: OFF');
      }
      if (el.btnReset) el.btnReset.textContent = micro ? 'Reset' : 'Reset view';
      if (el.seasonRow) {
        const idx = app.season.index;
        el.seasonRow.querySelectorAll('button').forEach((b) => {
          b.classList.toggle('active', parseInt(b.dataset.season, 10) === idx);
        });
      }
    }

    /** Recompute compact/micro classes — called on every resize. */
    applyLayout() {
      const w = window.innerWidth, h = window.innerHeight;
      const compact = w < 560 || h < 420;
      const micro = w < 430 || h < 300;
      document.body.classList.toggle('compact', compact);
      document.body.classList.toggle('micro', micro);
      // An open panel in a very short viewport would hide the scene: close it.
      if (micro && h < 240 && this.panelOpen) this.togglePanel(false);
    }

    _set(key, el, text) {
      if (!el || this._lastText[key] === text) return;
      this._lastText[key] = text;
      el.textContent = text;
    }

    /** Cheap throttled refresh (≈6 Hz) so the DOM is not touched every frame. */
    update(dt, info) {
      this._acc += dt;
      if (this._acc < 0.16) return;
      this._acc = 0;
      const app = this.app, el = this.el;
      const s = app.season;

      this._set('si', el.bSeason, s.icon);
      this._set('st', el.bSeasonText, s.name);

      const icons = { Day: '☀️', Sunset: '🌇', Dusk: '🌆', Night: '🌙', Dawn: '🌄', Sunrise: '🌅' };
      this._set('ti', el.bTime, icons[app.cycle.label] || '🕒');
      this._set('tt', el.bTimeText, app.cycle.label);

      const hrs = app.cycle.hours;
      const hh = Math.floor(hrs), mm = Math.floor((hrs - hh) * 60);
      this._set('cl', el.bClock, (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm);
      this._set('fp', el.bFps, Math.round(info.fps) + ' fps');

      if (this.statsOpen && el.statLines) {
        const r = info.renderer;
        el.statLines.innerHTML =
          '<b>' + Math.round(info.fps) + '</b> fps &nbsp;·&nbsp; frame <b>' + info.ms.toFixed(1) + '</b> ms<br>' +
          'particles <b>' + info.particles + '</b> / budget ' + Math.round(info.budget * 100) + '%<br>' +
          'draw calls <b>' + r.calls + '</b> &nbsp;·&nbsp; tris <b>' + r.tris + '</b><br>' +
          'season ' + s.name + ' → ' + LD.SEASON_NAMES[(s.index + 1) % 4] +
          ' (' + Math.round(s.blendAmount * 100) + '%)<br>' +
          'phase ' + app.cycle.phase.toFixed(3) + ' &nbsp;·&nbsp; lights ' +
          Math.round(app.cycle.lampFactor * 100) + '%<br>' +
          'dpr ' + info.dpr.toFixed(2) + ' &nbsp;·&nbsp; quality ' + info.tier;
      }
      this.syncToggles();
    }
  }

  /* ========================================================= Ambience ==== */
  /**
   * Procedural soundscape (Web Audio, no asset files):
   *   - wind     : lowpass-filtered noise, gain follows season "harshness"
   *   - drizzle  : bandpass noise, gain follows the spring weight
   *   - night pad: two detuned sines that fade in after dusk
   *   - chime    : Westminster-flavoured bell arpeggio at dusk & dawn
   * Everything starts muted; the AudioContext is only created after the user
   * presses the sound button (browser autoplay policy).
   */
  class Ambience {
    constructor() {
      this.enabled = false;
      this.ctx = null;
      this._lastLamp = 0;
    }

    _noiseBuffer(ctx, seconds) {
      const len = ctx.sampleRate * seconds;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;      // crude pink-ish filter
        d[i] = last * 3.2;
      }
      return buf;
    }

    _init() {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return false;
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);

      const noise = this._noiseBuffer(ctx, 3);

      // --- wind ---------------------------------------------------------
      this.windSrc = ctx.createBufferSource();
      this.windSrc.buffer = noise; this.windSrc.loop = true;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'lowpass'; this.windFilter.frequency.value = 420;
      this.windGain = ctx.createGain(); this.windGain.gain.value = 0.25;
      this.windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
      this.windSrc.start();

      // gust LFO on the wind filter cutoff
      this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.08;
      this.lfoGain = ctx.createGain(); this.lfoGain.gain.value = 180;
      this.lfo.connect(this.lfoGain).connect(this.windFilter.frequency);
      this.lfo.start();

      // --- drizzle ------------------------------------------------------
      this.rainSrc = ctx.createBufferSource();
      this.rainSrc.buffer = noise; this.rainSrc.loop = true;
      this.rainFilter = ctx.createBiquadFilter();
      this.rainFilter.type = 'bandpass';
      this.rainFilter.frequency.value = 1600; this.rainFilter.Q.value = 0.7;
      this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
      this.rainSrc.connect(this.rainFilter).connect(this.rainGain).connect(this.master);
      this.rainSrc.start();

      // --- night pad ----------------------------------------------------
      this.padGain = ctx.createGain(); this.padGain.gain.value = 0;
      this.padGain.connect(this.master);
      [110, 164.81].forEach((f) => {
        const o = ctx.createOscillator();
        o.type = 'sine'; o.frequency.value = f;
        const g = ctx.createGain(); g.gain.value = 0.12;
        o.connect(g).connect(this.padGain); o.start();
      });
      return true;
    }

    toggle() {
      if (!this.ctx && !this._init()) return false;
      this.enabled = !this.enabled;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(this.enabled ? 0.5 : 0.0, t, 0.4);
      return this.enabled;
    }

    /** Big Ben quarter-bell style arpeggio. */
    chime() {
      if (!this.enabled || !this.ctx) return;
      const ctx = this.ctx, t0 = ctx.currentTime;
      const notes = [329.63, 391.99, 293.66, 196.00];   // E4 G4 D4 G3
      notes.forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        const t = t0 + i * 0.62;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
        // soft second partial for a bell-ish timbre
        const o2 = ctx.createOscillator(), g2 = ctx.createGain();
        o2.type = 'sine'; o2.frequency.value = f * 2.01;
        g2.gain.setValueAtTime(0.0001, t);
        g2.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
        g2.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
        o.connect(g).connect(this.master); o2.connect(g2).connect(this.master);
        o.start(t); o.stop(t + 2.5); o2.start(t); o2.stop(t + 1.8);
      });
    }

    update(dt, weights, cycle) {
      if (!this.ctx || !this.enabled) { this._lastLamp = cycle.lampFactor; return; }
      const t = this.ctx.currentTime;
      // Spring drizzle audible; winter wind stronger; summer calm.
      this.rainGain.gain.setTargetAtTime(weights[0] * 0.16, t, 0.6);
      this.windGain.gain.setTargetAtTime(0.10 + weights[3] * 0.22 + weights[2] * 0.12, t, 0.8);
      this.windFilter.frequency.setTargetAtTime(380 + weights[3] * 500, t, 1.0);
      this.padGain.gain.setTargetAtTime(cycle.nightFactor * 0.16, t, 1.2);

      // Ring the bells exactly when the lights come on / go off.
      if (this._lastLamp < 0.5 && cycle.lampFactor >= 0.5) this.chime();
      if (this._lastLamp > 0.5 && cycle.lampFactor <= 0.5) this.chime();
      this._lastLamp = cycle.lampFactor;
    }
  }

  LD.HUD = HUD;
  LD.Ambience = Ambience;
})(window);
