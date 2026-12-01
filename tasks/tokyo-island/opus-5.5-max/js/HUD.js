/* =============================================================================
 * HUD.js — DOM overlay: time-of-day badge (mini sky dial + progress ring,
 * phase name, 24 h clock, lights status), toolbar, drawer, stats and help.
 *
 * DOM writes are throttled (clock 10 Hz, stats 2 Hz) and only touch
 * textContent / single style properties, so the overlay never causes layout
 * thrash in the render loop.  Layout (compact vs. full) is pure CSS.
 * ========================================================================== */
(function (global) {
  'use strict';

  const TI = global.TI;
  const PHASES = {
    day: { zh: '白天', en: 'Day' },
    dusk: { zh: '黃昏', en: 'Dusk' },
    night: { zh: '夜晚', en: 'Night' },
    dawn: { zh: '黎明', en: 'Dawn' },
  };
  const $ = (id) => document.getElementById(id);
  const hex = (c) => '#' + c.getHexString();
  const COMPACT_QUERY = '(max-width: 640px), (max-height: 420px)';

  class HUD {
    constructor(app) {
      this.app = app;
      this.root = $('hud');
      this.el = {
        phaseZh: $('phaseZh'), phaseEn: $('phaseEn'), clock: $('clockTime'), lamp: $('lampState'),
        ring: $('dialRing'), sky: $('dialSky'), orbit: $('dialOrbit'), badge: $('timeBadge'),
        stats: $('stats'), help: $('help'), hint: $('hint'), drawer: $('drawer'), speed: $('speedLabel'),
        sFps: $('sFps'), sMs: $('sMs'), sLeaves: $('sLeaves'), sPool: $('sPool'), sLanded: $('sLanded'),
        sCalls: $('sCalls'), sTris: $('sTris'), sDpr: $('sDpr'),
      };
      this.buttons = {
        pause: $('btnPause'), speed: $('btnSpeed'), sound: $('btnSound'), more: $('btnMore'),
        rotate: $('btnRotate'), next: $('btnNext'), gust: $('btnGust'), stats: $('btnStats'),
        help: $('btnHelp'), reset: $('btnReset'), helpClose: $('helpClose'),
      };
      this._ringLen = 2 * Math.PI * 17;
      this.el.ring.style.strokeDasharray = this._ringLen.toFixed(2);
      this._acc = 1;
      this._statsAcc = 1;
      this._frames = 0;
      this._fpsTime = 0;
      this.fps = 60;
      this.frameMs = 16.7;
      this._lastPhase = '';
      this._lastLights = null;
      this.drawerOpen = false;
      this.helpOpen = false;
      this._mq = global.matchMedia ? global.matchMedia(COMPACT_QUERY) : null;
      this.statsVisible = !(this._mq && this._mq.matches);
      this._bind();
      this.setStatsVisible(this.statsVisible);
      this.syncButtons();
      this._hintTimer = setTimeout(() => this.hideHint(), 6500);
    }

    get compact() {
      return !!(this._mq && this._mq.matches);
    }

    _bind() {
      const b = this.buttons;
      const app = this.app;
      const on = (btn, fn) => {
        if (!btn) return;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
          this.syncButtons();
        });
      };
      on(b.pause, () => app.togglePause());
      on(b.speed, () => app.cycleSpeed(1));
      on(b.sound, () => app.toggleSound().then(() => this.syncButtons()));
      on(b.more, () => this.toggleDrawer());
      on(b.rotate, () => app.toggleAutoRotate());
      on(b.next, () => app.nextPhase());
      on(b.gust, () => app.gust());
      on(b.stats, () => this.setStatsVisible(!this.statsVisible));
      on(b.help, () => this.toggleHelp());
      on(b.reset, () => app.controls.reset());
      on(b.helpClose, () => this.toggleHelp(false));
      this.el.help.addEventListener('click', (e) => {
        if (e.target === this.el.help) this.toggleHelp(false);
      });
      if (this._mq) {
        const onChange = () => {
          if (!this.compact) this.toggleDrawer(false);
        };
        if (this._mq.addEventListener) this._mq.addEventListener('change', onChange);
        else if (this._mq.addListener) this._mq.addListener(onChange);
      }
    }

    show() {
      this.root.hidden = false;
      requestAnimationFrame(() => this.root.classList.add('ready'));
    }

    hideHint() {
      clearTimeout(this._hintTimer);
      if (this.el.hint) this.el.hint.classList.add('gone');
    }

    toggleDrawer(force) {
      this.drawerOpen = force === undefined ? !this.drawerOpen : !!force;
      this.root.classList.toggle('drawer-open', this.drawerOpen);
      this.syncButtons();
    }

    toggleHelp(force) {
      this.helpOpen = force === undefined ? !this.helpOpen : !!force;
      this.el.help.hidden = !this.helpOpen;
      if (this.helpOpen) {
        this.hideHint();
        this.toggleDrawer(false);
        const close = this.buttons.helpClose;
        if (close) close.focus({ preventScroll: true });
      } else if (this.app.canvas) {
        this.app.canvas.focus({ preventScroll: true });
      }
      this.syncButtons();
    }

    setStatsVisible(v) {
      this.statsVisible = !!v;
      this.el.stats.hidden = !this.statsVisible;
      if (this.statsVisible) {
        this.hideHint();
        this._statsAcc = 1;
      }
      this.syncButtons();
    }

    /** Reflect app state in aria-pressed / labels (CSS swaps the icons). */
    syncButtons() {
      const app = this.app;
      const b = this.buttons;
      const paused = app.cycle.paused;
      b.pause.setAttribute('aria-pressed', String(paused));
      b.pause.title = paused ? 'Resume time · 繼續 (Space)' : 'Pause time · 暫停 (Space)';
      b.pause.setAttribute('aria-label', paused ? 'Resume day-night cycle' : 'Pause day-night cycle');
      this.el.speed.textContent = app.speedLabel();
      const soundOn = !!(app.audio && app.audio.enabled);
      b.sound.setAttribute('aria-pressed', String(soundOn));
      b.sound.disabled = !(app.audio && app.audio.supported);
      b.rotate.setAttribute('aria-pressed', String(app.controls.autoRotate));
      b.stats.setAttribute('aria-pressed', String(this.statsVisible));
      b.help.setAttribute('aria-pressed', String(this.helpOpen));
      b.more.setAttribute('aria-expanded', String(this.drawerOpen));
    }

    /** Brief glow on the badge when the island lights switch on / off. */
    flashLights() {
      const el = this.el.badge;
      el.classList.remove('flash');
      void el.offsetWidth; // restart the CSS animation
      el.classList.add('flash');
    }

    frame(dt, info) {
      this._frames++;
      this._fpsTime += dt;
      if (this._fpsTime >= 0.5) {
        this.fps = this._frames / this._fpsTime;
        this.frameMs = (1000 * this._fpsTime) / this._frames;
        this._frames = 0;
        this._fpsTime = 0;
      }
      this._acc += dt;
      if (this._acc >= 0.1) {
        this._acc = 0;
        this._updateClock();
      }
      this._statsAcc += dt;
      if (this.statsVisible && this._statsAcc >= 0.5) {
        this._statsAcc = 0;
        this._updateStats(info);
      }
    }

    _updateClock() {
      const cyc = this.app.cycle;
      const st = cyc.state;
      if (st.phase !== this._lastPhase) {
        this._lastPhase = st.phase;
        const p = PHASES[st.phase];
        this.el.phaseZh.textContent = p.zh;
        this.el.phaseEn.textContent = p.en;
        this.root.dataset.phase = st.phase;
      }
      this.el.clock.textContent = cyc.clockString();
      const lights = st.lightLevel > 0.5;
      if (lights !== this._lastLights) {
        this._lastLights = lights;
        this.el.lamp.textContent = lights ? '亮燈 ON' : '熄燈 OFF';
        this.root.classList.toggle('lights-on', lights);
      }
      this.el.ring.style.strokeDashoffset = ((1 - cyc.t) * this._ringLen).toFixed(2);
      this.el.sky.style.background =
        'linear-gradient(180deg,' + hex(st.skyTop) + ' 0%,' + hex(st.skyHorizon) + ' 52%,' + hex(st.skyBottom) + ' 52%)';
      this.el.orbit.style.transform = 'rotate(' + (cyc.t * 360).toFixed(1) + 'deg)';
    }

    _updateStats(info) {
      const app = this.app;
      const e = this.el;
      e.sFps.textContent = Math.round(this.fps);
      e.sMs.textContent = this.frameMs.toFixed(1) + ' ms';
      e.sLeaves.textContent = app.leaves.active;
      e.sPool.textContent = app.leaves.capacity;
      e.sLanded.textContent = app.leaves.landed;
      if (info && info.render) {
        e.sCalls.textContent = info.render.calls;
        const tris = info.render.triangles;
        e.sTris.textContent = tris > 9999 ? (tris / 1000).toFixed(0) + 'k' : tris;
      }
      e.sDpr.textContent = app.pixelRatio.toFixed(2).replace(/\.?0+$/, '');
    }
  }

  TI.HUD = HUD;
})(window);
