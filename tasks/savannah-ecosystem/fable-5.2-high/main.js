'use strict';
/* ==========================================================================
 * main.js — App (requestAnimationFrame loop, deltaTime, layered rendering,
 *           adaptive quality) and UI (controls, HUD, keyboard, debug overlay).
 *
 * Script order: utils → particles → scenery → animals → weather → main.
 * ========================================================================== */

const SEASON_INFO = {
  dry: { label: 'Dry Season', short: 'Dry', note: 'herds bunch up near water, lions rest more' },
  wet: { label: 'Wet Season', short: 'Wet', note: 'everyone is livelier and spreads out' },
};
const WEATHER_NOTE = {
  sunny: 'calm routines',
  rain: 'elephants shower, cats sulk, leopards seek trees',
  heavy: 'slow march, heads down, leopards stay in trees',
  snow: 'rare cold snap: slow, tight huddles',
  thunder: 'nervous & fast — bolts only land in animal-free gaps',
  tornado: 'panic: the funnel chases the nearest animal',
};

class App {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.root = document.getElementById('app');
    this.controls = document.getElementById('controls');

    this.time = 0;
    this.quality = 1;              // adaptive particle-emission multiplier (0.4 … 1)
    this.paused = false;
    this.debug = false;
    this.fps = 60; this._fpsAcc = 0; this._fpsN = 0; this._qTimer = 0;
    this.pointer = 0; this.pointerTarget = 0;
    this.renderScale = 1;
    this.shadowCss = 'rgba(25,20,10,0.2)';
    this.bubbleScale = 1;
    this.vignette = null;
    this.renderList = [];

    this._measure();
    this.particles = new ParticleSystem();
    this.season = new SeasonManager();
    this.palette = new Palette();
    this.scenery = new Scenery();
    this.weather = new WeatherManager(this);
    this.wildlife = new Wildlife();
    this._afterLayout();

    this.season.onChange(() => this.weather.onSeasonChange());
    this.ui = new UI(this);

    let pending = false;
    const onResize = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; this.resize(); });
    };
    window.addEventListener('resize', onResize);
    if (typeof ResizeObserver === 'function') new ResizeObserver(onResize).observe(this.root);
    const onMove = (e) => {
      const x = e.touches ? e.touches[0].clientX : e.clientX;
      this.pointerTarget = clamp((x / Math.max(1, World.cssW)) * 2 - 1, -1, 1);
    };
    this.canvas.addEventListener('pointermove', onMove, { passive: true });
    this.canvas.addEventListener('pointerleave', () => { this.pointerTarget = 0; }, { passive: true });

    // settle colours before the first frame so nothing fades in from black
    this.weather.update(0.016, this);
    this.palette.update(this.season.blend, this.weather);

    this._last = performance.now();
    this._frame = this._frame.bind(this);
    requestAnimationFrame(this._frame);
  }

  /** Size the backing store (DPR-aware, capped) and derive the world scale. */
  _measure() {
    const w = Math.max(50, this.root.clientWidth || window.innerWidth || 320);
    const h = Math.max(50, this.root.clientHeight || window.innerHeight || 200);
    const bar = this.controls.getBoundingClientRect();
    const barPx = bar.height > 0 ? clamp(h - bar.top + 2, 0, h * 0.4) : 40;
    let rs = Math.min(window.devicePixelRatio || 1, 2);
    const maxPixels = 2.8e6;                           // keeps 4K / retina fill-rate in check
    if (w * h * rs * rs > maxPixels) rs = Math.sqrt(maxPixels / (w * h));
    this.canvas.width = Math.round(w * rs);
    this.canvas.height = Math.round(h * rs);
    World.resize(w, h, barPx);
    this.renderScale = rs * World.scale;
    this.bubbleScale = clamp(0.5 / World.scale, 1, 1.5);
    const ctx = this.ctx;
    const g = ctx.createRadialGradient(World.VW / 2, World.VH * 0.46, World.VH * 0.45, World.VW / 2, World.VH * 0.5, Math.hypot(World.VW, World.VH) * 0.62);
    g.addColorStop(0, 'rgba(10,10,25,0)');
    g.addColorStop(1, 'rgba(10,10,25,0.34)');
    this.vignette = g;
  }

  _afterLayout() {
    this.wildlife.onLayout();
    this.renderList = [].concat(this.scenery.sortables, this.wildlife.all, [this.weather.tornado]);
  }

  /** RWD: rebuild the scenery for the new aspect ratio; animals keep walking where they are. */
  resize() {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    if (!w || !h) return;                              // hidden iframe / display:none → keep the last layout
    const bar = this.controls.getBoundingClientRect();
    if (w === World.cssW && h === World.cssH && Math.abs((h - bar.top + 2) / World.scale - World.inset) < 2) return;
    this._measure();
    this.scenery.layout();
    this._afterLayout();
    this.ui.placeToast();
  }

  _frame(now) {
    requestAnimationFrame(this._frame);
    let raw = (now - this._last) / 1000;
    this._last = now;
    if (!(raw > 0)) raw = 0.016;
    if (raw > 0.25) raw = 0.016;                       // tab was hidden → do not jump ahead
    const dt = Math.min(raw, 0.05);                    // clamp: slow frames slow time, never explode

    // FPS + adaptive quality: shed particle emission when the device struggles, restore when it recovers
    this._fpsAcc += raw; this._fpsN++;
    if (this._fpsAcc >= 0.5) {
      this.fps = this._fpsN / this._fpsAcc;
      this._fpsAcc = 0; this._fpsN = 0;
      if (this.fps < 42) this.quality = Math.max(0.4, this.quality - 0.08);
      else if (this.fps > 54) this.quality = Math.min(1, this.quality + 0.04);
    }

    if (!this.paused) this.update(dt);
    this.render();
    this.ui.tick(raw);
  }

  update(dt) {
    this.time += dt;
    World.time = this.time;
    // gentle automatic camera sway + pointer offset → real parallax between the layers
    this.pointer = damp(this.pointer, this.pointerTarget, 2, dt);
    World.camX = Math.sin(this.time * 0.07) * 28 + this.pointer * 24;

    this.season.update(dt);
    this.weather.update(dt, this);
    this.palette.update(this.season.blend, this.weather);
    this.scenery.update(dt, this);
    this.wildlife.update(dt, this);
    this.particles.update(dt, this);
    this.shadowCss = 'rgba(25,20,10,' + (0.21 * (1 - 0.6 * this.weather.levels.overcast)).toFixed(3) + ')';
  }

  render() {
    const ctx = this.ctx, k = this.renderScale, cam = World.camX;
    const wx = this.weather, L = wx.levels, sc = this.scenery, P = this.particles;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.globalAlpha = 1;
    if (wx.lightning.shake > 0.01) ctx.translate(rand(-1, 1) * wx.lightning.shake * 2.5, rand(-1, 1) * wx.lightning.shake * 1.5);

    // ---- far layers, each with its own parallax factor
    sc.drawSky(ctx, this);
    ctx.save(); ctx.translate(-cam * 0.03, 0); sc.drawSun(ctx, this); ctx.restore();
    ctx.save(); ctx.translate(-cam * 0.1, 0); sc.drawFarMountains(ctx, this); ctx.restore();
    ctx.save(); ctx.translate(-cam * 0.2, 0); sc.drawNearRidge(ctx, this); ctx.restore();
    ctx.save(); ctx.translate(-cam * 0.06, 0); sc.drawClouds(ctx, this); sc.birds.draw(ctx); ctx.restore();
    ctx.save(); ctx.translate(-cam * 0.38, 0); sc.drawHills(ctx, this); ctx.restore();
    sc.drawHaze(ctx, this);

    // ---- ground layer (parallax 1): everything the animals interact with
    ctx.save();
    ctx.translate(-cam, 0);
    sc.drawGround(ctx, this);
    wx.lightning.drawGround(ctx);
    P.drawGround(ctx);
    // depth sort (insertion sort: the list is almost sorted from the previous frame, no allocation)
    const list = this.renderList;
    for (let i = 1; i < list.length; i++) {
      const it = list[i], y = it.sortY;
      let j = i - 1;
      while (j >= 0 && list[j].sortY > y) { list[j + 1] = list[j]; j--; }
      list[j + 1] = it;
    }
    for (let i = 0; i < list.length; i++) list[i].draw(ctx, this);
    P.drawMid(ctx);
    P.drawWeather(ctx, wx.lightning.flash);
    ctx.restore();

    // ---- foreground grass
    ctx.save(); ctx.translate(-cam * 1.5, 0); sc.drawForeground(ctx, this); ctx.restore();

    // ---- light: season warmth, storm gloom, snow fog, vignette
    const VW = World.VW, VH = World.VH;
    const warm = 0.075 * (1 - this.season.blend) * (1 - L.overcast);
    if (warm > 0.004) { ctx.fillStyle = 'rgba(255,160,60,' + warm.toFixed(3) + ')'; ctx.fillRect(-4, -4, VW + 8, VH + 8); }
    if (L.gloom > 0.004) { ctx.fillStyle = rgbaStr(wx.gloomCol, L.gloom); ctx.fillRect(-4, -4, VW + 8, VH + 8); }
    if (L.snow > 2) { ctx.fillStyle = 'rgba(226,234,244,' + (0.16 * Math.min(1, L.snow / 60)).toFixed(3) + ')'; ctx.fillRect(-4, -4, VW + 8, VH + 8); }
    ctx.fillStyle = this.vignette; ctx.fillRect(-4, -4, VW + 8, VH + 8);

    // ---- on top of the lighting: lightning, mood bubbles, debug zones
    ctx.save();
    ctx.translate(-cam, 0);
    if (this.debug && wx.type === 'thunder') wx.lightning.drawDebug(ctx, this);
    wx.lightning.draw(ctx);
    const all = this.wildlife.all;
    for (let i = 0; i < all.length; i++) all[i].drawMood(ctx, this);
    if (this.debug && wx.tornado.active && wx.tornado.target) {
      const t = wx.tornado, a = t.target;
      ctx.strokeStyle = 'rgba(255,80,80,0.8)'; ctx.lineWidth = Math.max(1.5, World.px);
      ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(a.x, a.y); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    const fl = wx.lightning.flash;
    if (fl > 0.01) {
      ctx.fillStyle = 'rgba(232,238,255,' + (fl * (wx.lightning.reduced ? 0.1 : 0.3)).toFixed(3) + ')';
      ctx.fillRect(-4, -4, VW + 8, VH + 8);
    }
  }
}

/* =================================== UI =================================== */
const SEASON_ICON = {
  dry: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="17.5" cy="6.5" r="3.2" fill="currentColor"/><path d="M4 21c.6-5 2-8.5 5-12M9.5 21c0-4 .8-7 3-9.5M14.5 21c.8-3 2-4.6 4.5-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  wet: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2c3.4 4.2 5.8 7.1 5.8 10.4a5.8 5.8 0 0 1-11.6 0c0-3.3 2.4-6.2 5.8-10.4z" fill="currentColor"/><path d="M9.3 14.2a2.9 2.9 0 0 0 2.2 2.9" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="1.6" stroke-linecap="round"/></svg>',
};

class UI {
  constructor(app) {
    this.app = app;
    const $ = (id) => document.getElementById(id);
    this.el = {
      weatherBtns: Array.from(document.querySelectorAll('[data-weather]')),
      seasonBtn: $('season-btn'), seasonIcon: $('season-icon'), seasonLbl: $('season-lbl'), seasonBar: $('season-bar'),
      stSeason: $('st-season'), stWeather: $('st-weather'), stTime: $('st-time'), stNote: $('st-note'),
      debugChip: $('debug-chip'), debugTxt: $('debug-txt'), debugPanel: $('debug-panel'),
      toast: $('toast'),
    };
    this._acc = 1; this._toastT = 0; this._lastSec = -1; this._lastChip = '';

    for (const b of this.el.weatherBtns) {
      b.addEventListener('click', () => this.setWeather(b.dataset.weather));
    }
    this.el.seasonBtn.addEventListener('click', () => app.season.toggle(true));
    this.el.debugChip.addEventListener('click', () => this.toggleDebug());

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k >= '1' && k <= '6') { this.setWeather(WEATHER_ORDER[+k - 1]); }
      else if (k === 's') app.season.toggle(true);
      else if (k === 'd') this.toggleDebug();
      else if (k === ' ' || k === 'p') { e.preventDefault(); app.paused = !app.paused; this.toast(app.paused ? 'Paused' : 'Running'); }
    });

    app.weather.onChange = () => this.syncWeather();
    app.weather.onNotice = (msg) => this.toast(msg);
    app.season.onChange((s, manual) => {
      this.syncSeason();
      this.toast(SEASON_INFO[s].label + ' — ' + SEASON_INFO[s].note + (manual ? '' : ' (auto)'));
    });
    this.syncSeason();
    this.syncWeather();
    this.placeToast();
  }

  setWeather(type) {
    if (this.app.weather.set(type)) this.syncWeather();
  }

  toggleDebug() {
    const app = this.app;
    app.debug = !app.debug;
    this.el.debugPanel.hidden = !app.debug;
    this.el.debugChip.setAttribute('aria-expanded', String(app.debug));
    this._acc = 1;
  }

  syncWeather() {
    const wx = this.app.weather;
    for (const b of this.el.weatherBtns) {
      const t = b.dataset.weather;
      b.setAttribute('aria-checked', String(t === wx.type));
      b.setAttribute('aria-disabled', String(!wx.isAvailable(t)));
    }
    this.el.stWeather.textContent = WEATHER[wx.type].label;
    this._note();
  }

  syncSeason() {
    const s = this.app.season.current, info = SEASON_INFO[s];
    document.body.dataset.season = s;
    this.el.seasonIcon.innerHTML = SEASON_ICON[s];
    this.el.seasonLbl.textContent = info.label;
    this.el.seasonBtn.setAttribute('aria-label', info.label + ' — click to switch season (S)');
    this.el.seasonBtn.title = info.label + ' · switches automatically every 60 s · click / S to switch now';
    this.el.stSeason.textContent = info.short;
    this.syncWeather();
  }

  _note() {
    const app = this.app;
    this.el.stNote.textContent = SEASON_INFO[app.season.current].note + ' · ' + WEATHER_NOTE[app.weather.type];
  }

  placeToast() {
    this.el.toast.style.bottom = Math.round(World.inset * World.scale + 6) + 'px';
  }
  toast(msg) {
    const t = this.el.toast;
    t.textContent = msg;
    t.classList.add('show');
    this._toastT = 2.6;
  }

  /** DOM updates are throttled to 4 Hz — the canvas is the only thing touched every frame. */
  tick(dt) {
    const app = this.app, season = app.season;
    if (this._toastT > 0) {
      this._toastT -= dt;
      if (this._toastT <= 0) this.el.toast.classList.remove('show');
    }
    this._acc += dt;
    if (this._acc < 0.25) return;
    this._acc = 0;

    const sec = Math.ceil(season.remaining);
    if (sec !== this._lastSec) {
      this._lastSec = sec;
      this.el.stTime.textContent = sec + 's';
    }
    this.el.seasonBar.style.transform = 'scaleX(' + season.progress.toFixed(3) + ')';

    const P = app.particles;
    const chip = Math.round(app.fps) + ' fps · ' + P.activeCount + ' p';
    if (chip !== this._lastChip) { this._lastChip = chip; this.el.debugTxt.textContent = chip; }

    if (app.debug) {
      const wx = app.weather, lt = wx.lightning, tor = wx.tornado, wl = app.wildlife, pool = P.pool;
      const kinds = [];
      for (let k = 0; k < PK.COUNT; k++) if (P.count(k)) kinds.push(PK_NAMES[k] + ' ' + P.count(k));
      const leo = wl.leopards.map((l) => l.fsm.name).join(' / ');
      const lines = [
        'FPS ' + app.fps.toFixed(0) + ' · quality ' + Math.round(app.quality * 100) + '%' + (app.paused ? ' · PAUSED' : ''),
        'particles ' + pool.inUse + ' active · ' + pool.free.length + ' pooled · peak ' + pool.peak,
        'pool objects ' + pool.created + ' · recycled ' + pool.recycled,
        'lightning ' + lt.strikes + ' ground · ' + lt.cloudFlashes + ' cloud · hits ' + lt.hits + ' · safe gaps ' + (lt.gapN / 2),
        (kinds.join(' · ') || 'no particles'),
        'tornado ' + (tor.active ? '→ ' + (tor.target ? tor.target.name : '–') + ' (' + Math.round(tor.targetDist) + 'u, ' + Math.round(Math.hypot(tor.vx, tor.vy)) + 'u/s)' : 'off'),
        'lions ' + wl.pride.state + ' · elephants ' + wl.herd.state + ' · leopards ' + leo,
        'ground wet ' + Math.round(wx.ground.wetness * 100) + '% · snow ' + Math.round(wx.ground.snow * 100) + '%',
        'keys 1–6 weather · S season · D debug · Space pause',
      ];
      let html = '';
      for (let i = 0; i < lines.length; i++) html += '<div' + (i > 3 ? ' class="xl"' : '') + '>' + lines[i] + '</div>';
      this.el.debugPanel.innerHTML = html;
    }
  }
}

window.addEventListener('DOMContentLoaded', () => { window.savannah = new App(); });
