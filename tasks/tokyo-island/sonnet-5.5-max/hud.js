/* ==========================================================================
 * hud.js  –  HUD: thin wrapper around the DOM overlay defined in index.html / style.css
 *
 * It only reads / writes small pieces of text and classes (and only touches the DOM when a value
 * actually changed), so it costs nothing per frame.  All layout decisions (compact layout for the
 * 320x200 embed, full layout otherwise) live in CSS media queries.
 * ========================================================================== */
(function (NS) {
  'use strict';

  const ICON = { day: '#i-sun', dusk: '#i-dusk', night: '#i-moon', dawn: '#i-dawn' };

  class HUD {
    /**
     * @param handlers {onPause,onSpeed,onRotate,onSound,onSeek(frac)}
     */
    constructor(handlers) {
      this.h = handlers || {};
      const $ = (id) => document.getElementById(id);
      this.el = {
        hud: $('hud'), cycle: $('cycle'), marker: $('cycle-marker'), clock: $('clock'), icon: $('phase-icon'),
        name: $('phase-name'), time: $('phase-time'), stats: $('stats'), fps: $('s-fps'), leaves: $('s-leaves'),
        calls: $('s-calls'), tris: $('s-tris'), res: $('s-res'), toast: $('toast'), hint: $('hint'),
        pause: $('btn-pause'), icoPause: $('ico-pause'), speed: $('btn-speed'), speedLabel: $('speed-label'),
        rotate: $('btn-rotate'), sound: $('btn-sound'), icoSound: $('ico-sound'),
        help: $('help'), helpBtn: $('btn-help'), helpClose: $('help-close')
      };
      this._last = { phase: '', time: '', u: -1, fps: '', leaves: '', calls: '', tris: '', res: '' };
      this._statAcc = 0;
      this._toastT = 0;
      this._hintT = 8;
      this._bind();
    }

    _bind() {
      const e = this.el, h = this.h;
      const click = (node, fn) => { if (node) node.addEventListener('click', (ev) => { ev.preventDefault(); if (fn) fn(); node.blur(); }); };
      click(e.pause, () => h.onPause && h.onPause());
      click(e.speed, () => h.onSpeed && h.onSpeed());
      click(e.rotate, () => h.onRotate && h.onRotate());
      click(e.sound, () => h.onSound && h.onSound());
      click(e.helpBtn, () => this.toggleHelp());
      click(e.helpClose, () => this.toggleHelp(false));

      // scrub the day cycle by pressing / dragging on the bar (large layout only: it is pointer-events:none when compact)
      let scrubbing = false;
      const seek = (ev) => {
        const r = e.cycle.getBoundingClientRect();
        if (h.onSeek && r.width > 0) h.onSeek(Math.min(0.999, Math.max(0, (ev.clientX - r.left) / r.width)));
      };
      e.cycle.addEventListener('pointerdown', (ev) => { scrubbing = true; try { e.cycle.setPointerCapture(ev.pointerId); } catch (err) { /* ignore */ } seek(ev); });
      e.cycle.addEventListener('pointermove', (ev) => { if (scrubbing) seek(ev); });
      const end = () => { scrubbing = false; };
      e.cycle.addEventListener('pointerup', end);
      e.cycle.addEventListener('pointercancel', end);
    }

    toggleHelp(force) {
      const hide = force === undefined ? !this.el.help.hidden : !force;
      this.el.help.hidden = hide;
    }
    toggleHidden() { this.el.hud.classList.toggle('is-hidden'); }
    toggleStats() { this.el.stats.classList.toggle('is-off'); }

    setPaused(p) {
      this.el.icoPause.setAttribute('href', p ? '#i-play' : '#i-pause');
      this.el.pause.setAttribute('aria-pressed', p ? 'true' : 'false');
      this.el.pause.classList.toggle('is-on', !!p);
    }
    setSpeed(s) { this.el.speedLabel.textContent = s + '×'; }
    setRotate(on) { this.el.rotate.classList.toggle('is-on', !!on); this.el.rotate.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    setSound(on) {
      this.el.icoSound.setAttribute('href', on ? '#i-sound' : '#i-mute');
      this.el.sound.classList.toggle('is-on', !!on);
      this.el.sound.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    setSoundSupported(ok) { if (!ok) this.el.sound.style.display = 'none'; }

    toast(msg) {
      const t = this.el.toast;
      t.textContent = msg;
      t.classList.add('is-on');
      this._toastT = 1.4;
    }

    /**
     * @param dt    seconds
     * @param st    DayNightCycle.state
     * @param perf  {fps, leaves, calls, tris, res}
     */
    update(dt, st, perf) {
      const e = this.el, L = this._last;
      if (st.phase !== L.phase) {
        L.phase = st.phase;
        e.name.textContent = st.phaseLabel;
        e.icon.setAttribute('href', ICON[st.phase]);
        e.clock.setAttribute('data-phase', st.phase);
      }
      const hh = Math.floor(st.clockHours), mm = Math.floor((st.clockHours - hh) * 60);
      const ts = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
      if (ts !== L.time) { L.time = ts; e.time.textContent = ts; }
      const pct = Math.round(st.u * 1000) / 10;
      if (pct !== L.u) { L.u = pct; e.marker.style.left = pct + '%'; e.cycle.setAttribute('aria-valuenow', String(Math.round(pct))); }

      // stats are refreshed ~2.5x per second
      this._statAcc += dt;
      if (this._statAcc > 0.4) {
        this._statAcc = 0;
        const set = (node, key, val) => { if (L[key] !== val) { L[key] = val; node.textContent = val; } };
        set(e.fps, 'fps', String(perf.fps));
        set(e.leaves, 'leaves', String(perf.leaves));
        set(e.calls, 'calls', String(perf.calls));
        set(e.tris, 'tris', perf.tris > 9999 ? (perf.tris / 1000).toFixed(0) + 'k' : String(perf.tris));
        set(e.res, 'res', perf.res.toFixed(2));
      }
      if (this._toastT > 0) { this._toastT -= dt; if (this._toastT <= 0) e.toast.classList.remove('is-on'); }
      if (this._hintT > 0) { this._hintT -= dt; if (this._hintT <= 0) e.hint.classList.add('is-faded'); }
    }

    /** User touched the scene: the "drag to rotate" hint has done its job. */
    dismissHint() { this._hintT = Math.min(this._hintT, 0.01); }
  }

  NS.HUD = HUD;
})(window.TokyoIsland);
