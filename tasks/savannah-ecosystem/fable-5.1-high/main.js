'use strict';
/* ------------------------------------------------------------------
 * main.js — application shell: canvas setup, game loop, UI wiring.
 *
 * Update order each frame (dt-based, requestAnimationFrame):
 *   season → behaviour modifiers → weather (emission, lightning, tornado)
 *   → background → animals → particles → depth sort
 * Draw order (back → front):
 *   sky → far layers → ground → entities (trees/animals/tornado by depth)
 *   → foreground grass → particles → lightning → darkness multiply
 *   → lightning flash → vignette → mood bubbles
 * ------------------------------------------------------------------ */

class App {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.root = document.getElementById('app');
    this.controls = document.getElementById('controls');

    this.particles = new ParticleSystem(2600);
    this.season = new SeasonManager(60);
    this.weather = new WeatherManager(this.particles);
    this.background = new Background();

    this.showMoods = true;
    this.showDebug = false;
    this.paused = false;
    this.time = 0;
    this.lastTs = 0;
    this.fps = 60; this.frameMs = 0; this.hudAcc = 0;
    this.W = 1000; this.H = 0; this.dpr = 1; // animals are created in a nominal 1000px-wide space, rescaled on first resize
    this.vignette = null;
    this.entities = [];
    this.wmods = Object.assign({}, WEATHERS.sunny.mods);

    // shared environment object — filled every frame, passed to every system (no per-frame allocation)
    const self = this;
    this.env = {
      W: 0, H: 0, s: 1, horizon: 0, groundBottom: 0, u: 40, wind: 0, time: 0,
      mods: { speed: 1, rest: 1, huddle: 0, drink: 1, climb: 1, skittish: 0, play: 1 },
      tornado: this.weather.tornado, lightningStrike: false,
      animals: [], trees: this.background.trees, waterhole: this.background.waterhole,
      particles: this.particles, showMoods: true, season: this.season, weatherKey: 'sunny',
      splashChance: 0.2,
      /** Ground Y for a depth lane (0 = far, 1 = near). */
      laneY(lane) { return self.env.horizon + (0.14 + 0.78 * lane) * (self.env.groundBottom - self.env.horizon); },
      /** Size multiplier for a depth lane. */
      laneScale(lane) { return 0.56 + 0.44 * lane; }
    };

    this.createAnimals();
    this.bindUI();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.root);
    document.addEventListener('visibilitychange', () => { this.lastTs = 0; });

    this.season.onChange = (key, manual) => {
      const d = SEASONS[key];
      this.toast(d.icon + ' ' + d.label + (manual ? '' : ' begins'));
      this.updateHud(true);
    };
    this.weather.onChange = () => this.updateHud(true);

    requestAnimationFrame((ts) => this.frame(ts));
  }

  /* ----------------------------- animals ----------------------------- */
  createAnimals() {
    const W = 1000; // nominal; positions are rescaled on resize
    const lions = [new Lion(0.78, W * 0.18, true), new Lion(0.78, W * 0.18, false), new Lion(0.78, W * 0.18, false)];
    new Herd(lions, 1.9, 0.07);
    const elephants = [new Elephant(0.36, W * 0.52, 1.0), new Elephant(0.36, W * 0.52, 0.8)];
    new Herd(elephants, 3.4, 0.08);
    const leopards = [new Leopard(0.58, W * 0.36), new Leopard(0.92, W * 0.8)];
    this.animals = [].concat(lions, elephants, leopards);
    // spread followers behind leaders right away so the first frame looks natural
    for (const a of this.animals) if (a.herd && !a.isLeader) a.x -= a.followOffset * 40;
    this.env.animals = this.animals;
  }

  /* ------------------------------ layout ------------------------------ */
  resize() {
    const rect = this.root.getBoundingClientRect();
    const W = Math.max(1, Math.round(rect.width)), H = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const oldW = this.W;
    this.W = W; this.H = H; this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const env = this.env;
    env.W = W; env.H = H;
    env.s = Util.clamp(Math.min(H / 600, W / 1000), 0.3, 2);
    env.horizon = Math.round(H * 0.55);
    const barH = this.controls ? this.controls.offsetHeight : 0;
    env.groundBottom = Math.max(env.horizon + 30, H - barH - H * 0.02);
    env.u = Math.min(H * 0.06, W * 0.042);

    // keep relative X positions when the viewport changes
    if (oldW !== W) {
      const kx = W / oldW;
      for (const a of this.animals) { a.x *= kx; a.climbFromX *= kx; }
      this.weather.tornado.x *= kx;
    }
    this.background.layout(env);

    const g = this.ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.38)');
    this.vignette = g;
    this.compact = W < 520 || H < 330;
    if (this.compact && this.showDebug) this.setDebug(false);
  }

  /* -------------------------------- UI -------------------------------- */
  bindUI() {
    const wrap = document.getElementById('weather-buttons');
    this.weatherButtons = {};
    for (const key of WEATHER_ORDER) {
      const d = WEATHERS[key];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn weather-btn' + (key === 'sunny' ? ' active' : '');
      b.dataset.weather = key;
      b.title = d.label + ' (' + d.hotkey + ')';
      b.setAttribute('aria-label', d.label);
      b.innerHTML = '<span class="icon">' + d.icon + '</span><span class="label">' + d.label + '</span><span class="rare-dot" title="Rare in this season"></span>';
      b.addEventListener('click', () => this.setWeather(key));
      wrap.appendChild(b);
      this.weatherButtons[key] = b;
    }
    this.seasonBtn = document.getElementById('btn-season');
    this.seasonBtn.addEventListener('click', () => this.season.toggle(true));
    this.moodBtn = document.getElementById('btn-mood');
    this.moodBtn.addEventListener('click', () => this.setMoods(!this.showMoods));
    this.debugBtn = document.getElementById('btn-debug');
    this.debugBtn.addEventListener('click', () => this.setDebug(!this.showDebug));
    this.hudSeason = document.getElementById('hud-season');
    this.hudWeather = document.getElementById('hud-weather');
    this.hudTimer = document.getElementById('hud-timer');
    this.hudTimerBar = document.getElementById('hud-timer-bar');
    this.debugEl = document.getElementById('debug');
    this.toastEl = document.getElementById('toast');

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const idx = parseInt(k, 10);
      if (idx >= 1 && idx <= 6) { this.setWeather(WEATHER_ORDER[idx - 1]); return; }
      if (k === 's') this.season.toggle(true);
      else if (k === 'm') this.setMoods(!this.showMoods);
      else if (k === 'd') this.setDebug(!this.showDebug);
      else if (k === 'p') { this.paused = !this.paused; this.toast(this.paused ? '⏸ Paused' : '▶ Resumed'); }
      else if (k === 'a') { this.season.autoRotate = !this.season.autoRotate; this.toast(this.season.autoRotate ? '🔁 Auto season on' : '⏹ Auto season off'); }
    });
  }

  setWeather(key) {
    if (!this.weather.set(key, this.env)) return;
    for (const k in this.weatherButtons) this.weatherButtons[k].classList.toggle('active', k === key);
    this.updateHud(true);
  }

  setMoods(on) {
    this.showMoods = on;
    this.env.showMoods = on;
    this.moodBtn.classList.toggle('active', on);
    this.moodBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  setDebug(on) {
    this.showDebug = on;
    this.debugEl.classList.toggle('hidden', !on);
    this.debugBtn.classList.toggle('active', on);
    this.debugBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  toast(msg) {
    const el = this.toastEl;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => el.classList.remove('show'), 2400);
  }

  updateHud(force) {
    const s = this.season, w = this.weather;
    const sd = s.def, wd = w.def;
    const secs = Math.ceil(s.timer);
    this.hudSeason.textContent = sd.icon + ' ' + (this.compact ? sd.label.replace(' Season', '') : sd.label);
    const rare = WeatherManager.rarity(w.key, s.current);
    this.hudWeather.textContent = wd.icon + ' ' + wd.label + (rare ? ' · rare' : '');
    this.hudTimer.textContent = s.autoRotate ? secs + 's' : '∞';
    if (this.hudTimerBar) this.hudTimerBar.style.width = (s.autoRotate ? (1 - s.progress) * 100 : 100) + '%';
    if (force) {
      this.seasonBtn.innerHTML = '<span class="icon">' + sd.icon + '</span><span class="label">' + (sd.key === 'dry' ? 'Dry' : 'Wet') + '</span>';
      this.seasonBtn.title = 'Season: ' + sd.label + ' — click to switch (S)';
      this.seasonBtn.dataset.season = sd.key;
      for (const k in this.weatherButtons) this.weatherButtons[k].classList.toggle('rare', WeatherManager.rarity(k, s.current));
    }
    if (this.showDebug) {
      const P = this.particles;
      this.debugEl.textContent =
        'FPS ' + this.fps.toFixed(0) + '  (' + this.frameMs.toFixed(1) + ' ms)\n' +
        'particles ' + P.activeCount + ' / ' + P.capacity + '  peak ' + P.pool.peakInUse + '  refused ' + P.dropped + '\n' +
        'animals ' + this.animals.length + '  bolts ' + w.lightning.strikes + '  sheet ' + w.lightning.cloudFlashes + '\n' +
        'wet ' + w.wetness.toFixed(2) + '  snow ' + w.snowCover.toFixed(2) + '  dark ' + w.cur.darkness.toFixed(2) + '  wind ' + this.env.wind.toFixed(2) + '\n' +
        'mods spd ' + this.env.mods.speed.toFixed(2) + ' rest ' + this.env.mods.rest.toFixed(2) + ' huddle ' + this.env.mods.huddle.toFixed(2) + '\n' +
        'size ' + this.W + '×' + this.H + ' @' + this.dpr + 'x  u ' + this.env.u.toFixed(1) +
        (this.paused ? '\nPAUSED' : '');
    }
  }

  /* ------------------------------- loop ------------------------------- */
  frame(ts) {
    requestAnimationFrame((t) => this.frame(t));
    if (!this.lastTs) { this.lastTs = ts; return; }
    let dt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    if (dt > 0.05) dt = 0.05;       // clamp after tab switches / hitches so physics never explodes
    if (dt <= 0) return;
    const t0 = performance.now();

    if (!this.paused) this.update(dt);
    this.draw();

    const ms = performance.now() - t0;
    this.frameMs = Util.damp(this.frameMs, ms, 2, dt);
    this.fps = Util.damp(this.fps, 1 / dt, 2, dt);
    this.hudAcc += dt;
    if (this.hudAcc > 0.25) { this.hudAcc = 0; this.updateHud(false); }
  }

  update(dt) {
    const env = this.env;
    this.time += dt;
    env.time = this.time;

    this.season.update(dt);

    // behaviour modifiers: weather preset eased (so switching is gradual) × season blend
    const target = this.weather.def.mods;
    for (const k in target) this.wmods[k] = Util.damp(this.wmods[k], target[k], 1.7, dt);
    const sm = this.season.mods, m = env.mods, wm = this.wmods;
    m.speed = wm.speed * sm.speed;
    m.rest = wm.rest * sm.rest;
    m.huddle = Util.clamp(wm.huddle + sm.huddle, 0, 1);
    m.drink = wm.drink * sm.drink;
    m.climb = wm.climb * sm.climb;
    m.skittish = wm.skittish;
    m.play = wm.play * sm.play;

    // wind: preset strength plus a slow gust cycle
    const wc = this.weather.cur;
    env.wind = wc.wind * (0.75 + 0.25 * Math.sin(this.time * 0.6)) + Math.sin(this.time * 1.7) * 0.05;
    env.weatherKey = this.weather.key;

    this.weather.update(dt, env, this.season.current, this.season.t);
    env.lightningStrike = this.weather.lightning.strikeEvent && this.weather.lightning.hasBolt;

    this.background.update(dt, env, this.weather);
    for (let i = 0; i < this.animals.length; i++) this.animals[i].update(dt, env);
    this.particles.update(dt, env);

    // depth sort of ground entities
    const ents = this.entities;
    ents.length = 0;
    for (const t of this.background.trees) ents.push(t);
    for (const a of this.animals) ents.push(a);
    if (this.weather.tornado.scale > 0.01) { this.weather.tornado.sortY = this.weather.tornado.y; ents.push(this.weather.tornado); }
    ents.sort((a, b) => a.sortY - b.sortY);
  }

  draw() {
    const ctx = this.ctx, env = this.env, W = this.W, H = this.H;
    const pal = this.season.palette, weather = this.weather;
    const bg = this.background;

    bg.drawSky(ctx, env, pal, weather);
    bg.drawFar(ctx, env, pal, weather);
    bg.drawGround(ctx, env, pal, weather);

    const ents = this.entities;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (e instanceof Tree) e.draw(ctx, env, pal, weather.snowCover, env.wind, this.time);
      else e.draw(ctx, env);
    }

    bg.drawForeground(ctx, env, pal, weather);
    this.particles.draw(ctx, env);
    weather.lightning.draw(ctx, env);

    // global darkening for storms / cold tint for snow (multiply keeps hue relationships intact)
    const d = weather.cur.darkness, cold = weather.cur.cold;
    if (d > 0.01 || cold > 0.01) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = 'rgb(' + ((255 - d * 78 - cold * 22) | 0) + ',' + ((255 - d * 70 - cold * 10) | 0) + ',' + ((255 - d * 48) | 0) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    // lightning flash
    const flash = weather.flash;
    if (flash > 0.01) {
      ctx.fillStyle = 'rgba(235,240,255,' + (flash * 0.6 * (0.7 + 0.3 * Math.random())) + ')';
      ctx.fillRect(0, 0, W, H);
    }
    // vignette
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, W, H);

    // mood bubbles on top of everything
    if (this.showMoods) for (let i = 0; i < this.animals.length; i++) this.animals[i].drawMood(ctx, env);
  }
}

window.addEventListener('DOMContentLoaded', () => { window.savannah = new App(); });
