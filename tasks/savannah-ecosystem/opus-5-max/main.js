/* =====================================================================
 * main.js — Simulation bootstrap, render pipeline, HUD & input
 * ---------------------------------------------------------------------
 * Update order each frame:
 *    SeasonManager -> Environment -> WeatherManager -> AnimalManager
 * Render order (painter's algorithm, back to front):
 *    sky / sun / clouds -> storm deck -> ridges -> birds -> plain
 *    -> scatter -> waterhole -> puddles+snow -> back grass
 *    -> far precipitation -> [trees + animals + tornado, depth sorted]
 *    -> near precipitation -> lightning -> foreground grass
 *    -> fog/vignette/flash -> debug overlay
 * ===================================================================== */
(function (global) {
  'use strict';
  const S = global.SAV;
  const { clamp, lerp, rand, saturate, Environment, WeatherManager, AnimalManager, PerfMonitor, WEATHER_ORDER } = S;

  /* ---------------- weather button icons (inline SVG) ---------------- */
  const ICONS = {
    sunny: '<circle cx="12" cy="12" r="3.9"/><path d="M12 2.4v2.3M12 19.3v2.3M2.4 12h2.3M19.3 12h2.3M5.2 5.2l1.7 1.7M17.1 17.1l1.7 1.7M18.8 5.2l-1.7 1.7M6.9 17.1l-1.7 1.7"/>',
    rain: '<path d="M7.4 15.4h9.3a3.1 3.1 0 0 0 .2-6.2 4.6 4.6 0 0 0-8.7-1.1 3.3 3.3 0 0 0-.8 7.3z"/><path d="M8.6 18.1l-.9 2.6M12 18.1l-.9 2.6M15.4 18.1l-.9 2.6"/>',
    heavyRain: '<path d="M7.4 14h9.3a3.1 3.1 0 0 0 .2-6.2 4.6 4.6 0 0 0-8.7-1.1A3.3 3.3 0 0 0 7.4 14z"/><path d="M7.2 16.6l-1.3 4M10.4 16.6l-1.3 4M13.6 16.6l-1.3 4M16.8 16.6l-1.3 4"/>',
    snow: '<path d="M7.4 14h9.3a3.1 3.1 0 0 0 .2-6.2 4.6 4.6 0 0 0-8.7-1.1A3.3 3.3 0 0 0 7.4 14z"/><path d="M12 16.4v5M9.8 17.6l4.4 2.6M14.2 17.6l-4.4 2.6"/>',
    thunderstorm: '<path d="M7.4 13.6h9.3a3.1 3.1 0 0 0 .2-6.2 4.6 4.6 0 0 0-8.7-1.1 3.3 3.3 0 0 0-.8 7.3z"/><path d="M13.2 15.4L9.6 20h3l-1.2 3.1"/>',
    tornado: '<path d="M3.6 5.6h16.8M5.6 9h12.8M8 12.4h8.2M10.2 15.8h4.4"/><path d="M11.4 19.1c1.9-.7 2.6-1.8 2.9-3.3"/>',
  };
  const LABELS = {
    sunny: 'Sunny', rain: 'Rain', heavyRain: 'Heavy', snow: 'Snow',
    thunderstorm: 'Storm', tornado: 'Tornado',
  };
  /** Flavour text shown on switch — makes the behaviour coupling explicit. */
  const BLURB = {
    sunny: 'Lions laze in the shade · elephants head for water',
    rain: 'Herds stir · puddles fill · leopards prowl faster',
    heavyRain: 'Wind-driven downpour · animals press on, no resting',
    snow: 'Freak cold snap · everything slows and huddles',
    thunderstorm: 'Bolts seek gaps in the herd — never an animal',
    tornado: 'Funnel hunts the nearest animal · they veer away',
  };

  class Simulation {
    constructor() {
      this.canvas = document.getElementById('scene');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.env = new Environment();
      this.weather = new WeatherManager();
      this.env.weather = this.weather;
      this.animals = new AnimalManager();
      this.perf = new PerfMonitor();
      this.world = { env: this.env, weather: this.weather, animals: this.animals, sim: this };

      this.paused = false;
      this.debug = false;
      this.hudHidden = false;
      this.last = 0;
      this.now = 0;
      this.frames = 0;
      this.startTime = performance.now();
      this.simTime = 0;
      this._hudAcc = 0;
      this._toastT = 0;
      this._resizePending = false;

      this.dom = {
        stage: document.getElementById('stage'),
        bar: document.getElementById('weatherBar'),
        seasonChip: document.getElementById('seasonChip'),
        seasonLabel: document.getElementById('seasonLabel'),
        seasonRing: document.getElementById('seasonRing'),
        statsChip: document.getElementById('statsChip'),
        fpsVal: document.getElementById('fpsVal'),
        panel: document.getElementById('panel'),
        panelBody: document.getElementById('panelBody'),
        toast: document.getElementById('toast'),
        popBtn: document.getElementById('popBtn'),
        dock: document.getElementById('dock'),
        hudTop: document.getElementById('hudTop'),
      };

      this.buildWeatherBar();
      this.bindEvents();
      this.resize();
      this.animals.populate(this.env);
      this.syncUI();
      // A standalone tab has room for the full telemetry panel; a small
      // embed keeps it collapsed behind the fps chip.
      if (global.innerWidth >= 900 && global.innerHeight >= 600) {
        this.togglePanel(true);
        this.renderPanel(true);
      }
      this.toast('African Savannah · ' + this.env.season.name, BLURB.sunny, 3600);

      this.weather.onChange = (wm, def) => {
        this.syncUI();
        let title = def.name;
        if (wm.isRare(def.id, this.env.season)) title += ' · rare in dry season';
        this.toast(title, BLURB[def.id] || '', 3000);
      };
      this.env.season.onChange = (sm, manual) => {
        this.syncUI();
        this.toast(sm.name + (manual ? '' : ' begins'),
          sm.isDry ? 'Grass goes straw-gold · herds cluster near water'
            : 'Green flush · animals spread out and roam', 3000);
      };

      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
    }

    /* =============================== UI =============================== */
    buildWeatherBar() {
      const frag = document.createDocumentFragment();
      WEATHER_ORDER.forEach((id, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wbtn';
        b.dataset.w = id;
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', id === this.weather.id ? 'true' : 'false');
        b.title = LABELS[id] + '  (' + (i + 1) + ')';
        b.setAttribute('aria-label', LABELS[id]);
        b.innerHTML =
          '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" ' +
          'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ICONS[id] + '</svg>' +
          '<span class="lbl">' + LABELS[id] + '</span>' +
          '<span class="kbd">' + (i + 1) + '</span>';
        b.addEventListener('click', () => this.setWeather(id));
        frag.appendChild(b);
      });
      this.dom.bar.appendChild(frag);
    }

    setWeather(id) {
      if (this.weather.set(id, this.env.season)) this.syncUI();
    }

    syncUI() {
      const d = this.dom;
      const cur = this.weather.id;
      const rareSnow = this.weather.isRare('snow', this.env.season);
      for (const b of d.bar.children) {
        const on = b.dataset.w === cur;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        if (b.dataset.w === 'snow') {
          b.classList.toggle('rare', rareSnow);
          b.title = LABELS.snow + (rareSnow ? ' · rare in the dry season' : '') + '  (4)';
        }
      }
      d.seasonLabel.textContent = this.env.season.shortName;
      d.seasonChip.classList.toggle('wet', !this.env.season.isDry);
      d.stage.classList.toggle('wet-season', !this.env.season.isDry);
    }

    toast(title, sub, ms) {
      const t = this.dom.toast;
      t.innerHTML = '<b>' + title + '</b>' + (sub ? '<i>' + sub + '</i>' : '');
      t.classList.add('show');
      this._toastT = (ms || 2600) / 1000;
    }

    togglePanel(force) {
      const p = this.dom.panel;
      const open = force !== undefined ? force : p.hasAttribute('hidden');
      if (open) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
      this.dom.statsChip.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    bindEvents() {
      const d = this.dom;
      window.addEventListener('resize', () => this.queueResize(), { passive: true });
      window.addEventListener('orientationchange', () => this.queueResize(), { passive: true });
      if (global.ResizeObserver) {
        this._ro = new ResizeObserver(() => this.queueResize());
        this._ro.observe(d.stage);
      }
      document.addEventListener('visibilitychange', () => { this.last = 0; });

      d.seasonChip.addEventListener('click', () => { this.env.season.toggle(); this.syncUI(); });
      d.statsChip.addEventListener('click', () => this.togglePanel());
      d.popBtn.addEventListener('click', () => {
        try { global.open(global.location.href, '_blank', 'noopener'); }
        catch (e) { this.toast('Pop-out blocked', 'Open this page in a new tab manually', 2600); }
      });

      d.panel.addEventListener('click', (e) => {
        const act = e.target && e.target.dataset && e.target.dataset.act;
        if (!act) return;
        if (act === 'debug') this.debug = !this.debug;
        else if (act === 'pause') this.paused = !this.paused;
        else if (act === 'autoseason') this.env.season.auto = !this.env.season.auto;
        else if (act === 'close') this.togglePanel(false);
        this.renderPanel(true);
      });

      global.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key;
        if (k >= '1' && k <= '6') { this.setWeather(WEATHER_ORDER[+k - 1]); }
        else if (k === 'ArrowRight') { this.weather.cycle(1, this.env.season); this.syncUI(); }
        else if (k === 'ArrowLeft') { this.weather.cycle(-1, this.env.season); this.syncUI(); }
        else if (k === 's' || k === 'S') { this.env.season.toggle(); this.syncUI(); }
        else if (k === 'a' || k === 'A') {
          this.env.season.auto = !this.env.season.auto;
          this.toast('Season auto-rotate ' + (this.env.season.auto ? 'ON' : 'OFF'), '60 s per season', 1800);
        }
        else if (k === 'd' || k === 'D') { this.debug = !this.debug; }
        else if (k === 'p' || k === 'P' || k === ' ') { this.paused = !this.paused; e.preventDefault(); }
        else if (k === 'h' || k === 'H') { this.hudHidden = !this.hudHidden; this.dom.stage.classList.toggle('hud-off', this.hudHidden); }
        else if (k === 'i' || k === 'I') { this.togglePanel(); }
        else return;
        if (k !== ' ') { /* keep focus neutral */ }
      });
    }

    queueResize() {
      if (this._resizePending) return;
      this._resizePending = true;
      requestAnimationFrame(() => { this._resizePending = false; this.resize(); });
    }

    resize() {
      const stage = this.dom.stage;
      const w = Math.max(160, stage.clientWidth || global.innerWidth);
      const h = Math.max(120, stage.clientHeight || global.innerHeight);
      // Cap the backing store so huge displays stay smooth.
      let dpr = clamp(global.devicePixelRatio || 1, 1, 2);
      const maxPx = 3.3e6;
      if (w * h * dpr * dpr > maxPx) dpr = Math.max(1, Math.sqrt(maxPx / (w * h)));
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      const dockH = this.dom.dock ? this.dom.dock.offsetHeight : 44;
      const topH = this.dom.hudTop ? this.dom.hudTop.offsetHeight : 26;
      this.env.layout(w, h, dpr, topH + 6, dockH + 6);
      this.animals.onResize(this.env);
      document.documentElement.style.setProperty('--vh', h + 'px');
      this.compact = w < 520 || h < 320;
      this.dom.stage.classList.toggle('compact', this.compact);
      this.needsRedraw = true;
    }

    /* ============================= loop ============================= */
    loop(ts) {
      requestAnimationFrame(this.loop);
      if (!this.last) { this.last = ts; return; }
      let dtMs = ts - this.last;
      this.last = ts;
      // Guard against tab-switch spikes: never advance more than ~3 frames.
      if (dtMs > 66) dtMs = 66;
      if (dtMs < 0) dtMs = 0;
      this.perf.frame(dtMs);
      this.now = ts;
      const dt = dtMs / 1000;

      if (!this.paused) {
        this.simTime += dt;
        this.update(dt);
      }
      this.render(ts);

      this._hudAcc += dt;
      if (this._hudAcc > 0.22) { this._hudAcc = 0; this.updateHud(); }
      if (this._toastT > 0) {
        this._toastT -= dt;
        if (this._toastT <= 0) this.dom.toast.classList.remove('show');
      }
      this.frames++;
    }

    update(dt) {
      const env = this.env, weather = this.weather, animals = this.animals;
      env.season.update(dt);
      env.update(dt, this.perf.quality);
      weather.update(dt, env, animals.list, {
        onStrike: (x) => animals.startleAll(x, 1, this.world),
      });
      animals.update(dt, this.world);
    }

    render(now) {
      const ctx = this.ctx, env = this.env, weather = this.weather;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      // thunder shake
      if (env.shake > 0.01) {
        const k = env.shake * 4 * env.sceneScale;
        ctx.translate(rand(-k, k), rand(-k * 0.7, k * 0.7));
      }
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(-10, -10, env.W + 20, env.H + 20);

      env.drawBackdrop(ctx, now, (c) => weather.drawStormDeck(c, env));
      weather.lightning.drawScorch(ctx, env);
      weather.drawParticles(ctx, env, -1, 0.45);        // precipitation behind the herd
      this.animals.drawScene(ctx, this.world);          // trees + animals + funnel
      weather.drawParticles(ctx, env, 0.45, 99);        // precipitation in front
      weather.lightning.draw(ctx, env);
      env.drawForeground(ctx);
      weather.drawOverlay(ctx, env);
      if (this.debug) this.drawDebug(ctx);
      if (this.paused) this.drawPaused(ctx);
    }

    /* ============================ overlays ============================ */
    drawPaused(ctx) {
      const env = this.env;
      const fs = clamp(env.H * 0.045, 11, 20);
      ctx.save();
      ctx.font = '600 ' + fs + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(8,10,16,0.5)';
      const w = fs * 5.2, h = fs * 2;
      S.roundRect(ctx, env.W / 2 - w / 2, env.H * 0.42, w, h, 6);
      ctx.fill();
      ctx.fillStyle = '#eaf2ff';
      ctx.fillText('PAUSED', env.W / 2, env.H * 0.42 + h * 0.66);
      ctx.restore();
    }

    drawDebug(ctx) {
      const env = this.env, w = this.weather, perf = this.perf;
      // lightning solver visualisation
      if (w.v.lightning > 0.2) w.lightning.drawDebug(ctx, env, this.animals.list);
      // tornado target line
      const tor = w.tornado;
      if (tor.strength > 0.05 && tor.target) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,120,80,0.8)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tor.x, env.laneY(tor.depth));
        ctx.lineTo(tor.target.x, tor.target.y);
        ctx.stroke();
        ctx.restore();
      }
      // depth lanes
      ctx.save();
      ctx.strokeStyle = 'rgba(120,200,255,0.18)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = env.laneY(i / 4);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(env.W, y); ctx.stroke();
      }
      ctx.restore();

      // frame-time graph + numbers
      const fs = clamp(env.H * 0.026, 8, 12);
      const pad = 6;
      const gw = clamp(env.W * 0.22, 70, 150), gh = clamp(env.H * 0.09, 20, 40);
      const gx = pad, gy = env.safeTop + pad + fs * 0.4;
      ctx.save();
      ctx.fillStyle = 'rgba(6,10,18,0.6)';
      S.roundRect(ctx, gx, gy, gw, gh + fs * 3.4, 5); ctx.fill();
      // graph
      ctx.strokeStyle = 'rgba(90,220,160,0.9)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const n = perf.history.length;
      for (let i = 0; i < n; i++) {
        const v = perf.history[(perf.hIdx + i) % n] || 0;
        const x = gx + 3 + (i / (n - 1)) * (gw - 6);
        const y = gy + gh - 2 - clamp(v / 40, 0, 1) * (gh - 6);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,90,90,0.5)';
      ctx.beginPath();
      const y16 = gy + gh - 2 - (16.7 / 40) * (gh - 6);
      ctx.moveTo(gx + 3, y16); ctx.lineTo(gx + gw - 3, y16); ctx.stroke();

      ctx.font = fs + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#d8e8ff';
      const ps = w.precip.stats(), as = w.ambient.stats();
      const lines = [
        perf.fps.toFixed(0) + 'fps ' + perf.avgMs.toFixed(1) + 'ms q' + perf.quality.toFixed(2),
        'P ' + (ps.active + as.active) + '/' + (ps.soft + as.soft) + ' pool ' + (ps.created + as.created),
        '⚡' + w.lightning.strikes + ' veto ' + (w.lightning.blocked + w.lightning.vetoed),
      ];
      for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], gx + 4, gy + gh + fs * (1 + i * 1.1));
      ctx.restore();
    }

    /* ============================== HUD ============================== */
    updateHud() {
      const d = this.dom, env = this.env, w = this.weather, perf = this.perf;
      d.fpsVal.textContent = perf.fps.toFixed(0);
      const ring = d.seasonRing;
      if (ring) {
        const C = 2 * Math.PI * 9;
        ring.style.strokeDasharray = C.toFixed(2);
        ring.style.strokeDashoffset = (C * (1 - env.season.progress)).toFixed(2);
      }
      d.statsChip.classList.toggle('warn', perf.fps < 45);
      if (!d.panel.hasAttribute('hidden')) this.renderPanel();
    }

    renderPanel(force) {
      const env = this.env, w = this.weather, perf = this.perf, an = this.animals;
      if (!force && this.frames % 2) return;
      const ps = w.precip.stats(), as = w.ambient.stats();
      const c = an.counts;
      const mins = Math.floor((performance.now() - this.startTime) / 60000);
      const secs = Math.floor((performance.now() - this.startTime) / 1000) % 60;
      const row = (k, v) => '<div class="row"><span>' + k + '</span><b>' + v + '</b></div>';
      this.dom.panelBody.innerHTML =
        '<div class="sec">Performance</div>' +
        row('FPS', perf.fps.toFixed(0) + ' <small>(' + perf.avgMs.toFixed(1) + ' ms)</small>') +
        row('Quality', (perf.quality * 100).toFixed(0) + '%') +
        row('Uptime', mins + 'm ' + secs + 's') +
        '<div class="sec">Particles · Object Pool</div>' +
        row('Active', (ps.active + as.active) + ' <small>/ ' + (ps.soft + as.soft) + ' budget</small>') +
        row('Pooled free', (ps.free + as.free)) +
        row('Allocated', (ps.created + as.created) + ' <small>cap ' + (w.precip.pool.max + w.ambient.pool.max) + '</small>') +
        '<div class="sec">Weather &amp; Season</div>' +
        row('Weather', w.name + (w.blending ? ' <small>blending…</small>' : '')) +
        row('Season', env.season.name + ' <small>' + (env.season.auto ? Math.ceil(env.season.PERIOD * (1 - env.season.progress)) + 's' : 'manual') + '</small>') +
        row('Wind / wet', env.wind.toFixed(2) + ' / ' + env.wetness.toFixed(2)) +
        row('Lightning', w.lightning.strikes + ' strikes <small>' + (w.lightning.blocked + w.lightning.vetoed) + ' vetoed</small>') +
        '<div class="sec">Wildlife ' + c.total + '</div>' +
        row('Lions', c.lion) + row('Elephants', c.ele) + row('Leopards', c.leo) +
        '<div class="behav">' + an.describe() + '</div>' +
        '<div class="sec">Controls</div>' +
        '<div class="keys"><kbd>1</kbd>–<kbd>6</kbd> weather · <kbd>S</kbd> season · <kbd>A</kbd> auto · ' +
        '<kbd>D</kbd> debug · <kbd>P</kbd> pause · <kbd>H</kbd> hide UI</div>' +
        '<div class="btns">' +
        '<button data-act="debug" class="mini' + (this.debug ? ' on' : '') + '">Debug</button>' +
        '<button data-act="pause" class="mini' + (this.paused ? ' on' : '') + '">Pause</button>' +
        '<button data-act="autoseason" class="mini' + (env.season.auto ? ' on' : '') + '">Auto&nbsp;season</button>' +
        '<button data-act="close" class="mini">Close</button>' +
        '</div>';
    }
  }

  function boot() {
    try {
      global.savannah = new Simulation();
    } catch (err) {
      const el = document.getElementById('toast');
      if (el) { el.innerHTML = '<b>Startup error</b><i>' + (err && err.message) + '</i>'; el.classList.add('show'); }
      /* eslint-disable no-console */
      console.error(err);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
