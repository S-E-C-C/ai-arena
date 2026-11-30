'use strict';
/* main.js — entry point: canvas sizing (RWD), requestAnimationFrame loop with deltaTime,
   DOM controls (weather buttons, season button, keyboard shortcuts), HUD and debug overlay. */

(function () {
  const stage = document.getElementById('stage');
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');
  const hudSeason = document.getElementById('hud-season');
  const hudWeather = document.getElementById('hud-weather');
  const hudTimer = document.getElementById('hud-timer');
  const debugEl = document.getElementById('debug');
  const weatherBar = document.getElementById('weather-buttons');
  const seasonBtn = document.getElementById('season-btn');

  const WEATHER_LABEL = Object.fromEntries(WEATHER_DEFS.map(d => [d.id, d.label]));
  const weatherButtons = new Map();

  const particles = new ParticleSystem(1600);
  const weather = new WeatherManager(particles);
  const season = new SeasonManager();
  const background = new Background();
  let wildlife = [];

  // One environment object, mutated in place every frame (no per-frame allocation).
  const env = {
    W: 0, H: 0, u: 1, groundY: 0, waterX: 0, t: 0,
    trees: [], animals: [],
    weatherFx: WEATHER_FX.sunny, seasonFx: SEASON_FX.dry, seasonBlend: 0,
    dark: 0, puddle: 0, snowCover: 0, wind: 0,
    tornadoX: 0, tornadoAlpha: 0,
  };

  let last = 0, fps = 0, fpsFrames = 0, fpsTime = 0, debugOn = false;

  /* ------------------------------------------------------------ layout -- */
  function resize() {
    const r = stage.getBoundingClientRect();
    const W = Math.max(1, r.width), H = Math.max(1, r.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const oldW = env.W || W;

    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    env.W = W;
    env.H = H;
    // Unit size adapts to the smaller dimension, so a 320×200 preview and a full window look alike.
    env.u = Math.min(H / 40, W / 60);
    env.groundY = H * 0.74;
    env.waterX = W * 0.55;

    particles.setBounds(W, H, env.groundY, env.u);
    background.resize(W, H, env.groundY, env.u);
    env.trees = background.trees;

    if (wildlife.length === 0) {
      wildlife = createWildlife(W);
    } else {
      // Keep animals in place proportionally when the window changes size.
      for (const a of wildlife) a.x *= W / oldW;
    }
    env.animals = wildlife;
  }

  /* ---------------------------------------------------------- controls -- */
  function buildControls() {
    for (const def of WEATHER_DEFS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weather-btn';
      btn.title = `${def.label} (${WEATHER_DEFS.indexOf(def) + 1})`;
      btn.setAttribute('aria-label', def.label);
      btn.innerHTML = `<span class="icon" aria-hidden="true">${def.icon}</span><span class="lbl">${def.label}</span>`;
      btn.addEventListener('click', () => requestWeather(def.id));
      weatherBar.appendChild(btn);
      weatherButtons.set(def.id, btn);
    }
    seasonBtn.addEventListener('click', () => requestSeason(otherSeason()));
    window.addEventListener('keydown', onKey);
  }

  function otherSeason() { return season.current === 'dry' ? 'wet' : 'dry'; }

  function requestWeather(id) {
    if (!WeatherManager.isAvailable(id, season.current)) return;
    if (weather.setWeather(id)) refreshControls();
  }

  function requestSeason(next) {
    if (season.setSeason(next)) enforceAvailability();
  }

  /** After a season change, fall back to Sunny if the current weather can't happen in the new season. */
  function enforceAvailability() {
    if (!WeatherManager.isAvailable(weather.current, season.current)) weather.setWeather('sunny');
    refreshControls();
  }

  function refreshControls() {
    for (const [id, btn] of weatherButtons) {
      btn.setAttribute('aria-pressed', String(id === weather.current));
      btn.disabled = !WeatherManager.isAvailable(id, season.current);
    }
    const wet = season.current === 'wet';
    seasonBtn.setAttribute('aria-pressed', String(wet));
    seasonBtn.querySelector('.icon').textContent = wet ? '🌿' : '🌵';
    seasonBtn.querySelector('.lbl').textContent = wet ? 'Wet' : 'Dry';
    seasonBtn.title = `${SEASON_FX[season.current].label} — switch to ${wet ? 'Dry' : 'Wet'} (S)`;
  }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k >= '1' && k <= '6') requestWeather(WEATHER_DEFS[Number(k) - 1].id);
    else if (k === 's' || k === 'S') requestSeason(otherSeason());
    else if (k === 'd' || k === 'D') { debugOn = !debugOn; debugEl.hidden = !debugOn; }
  }

  function setText(el, s) { if (el.textContent !== s) el.textContent = s; }

  function updateHud() {
    setText(hudSeason, SEASON_FX[season.current].label);
    setText(hudWeather, WEATHER_LABEL[weather.current]);
    setText(hudTimer, Math.ceil(season.timer) + 's');
  }

  function updateDebug() {
    const pool = particles.pool;
    debugEl.textContent =
      `FPS ${fps}  particles ${pool.count}/${pool.capacity}\n` +
      `weather ${weather.current}  season ${season.current}\n` +
      wildlife.map(a => `${a.kind}: ${a.state}`).join('\n');
  }

  /* ------------------------------------------------------- simulation -- */
  function update(dt) {
    env.t += dt;

    if (season.update(dt)) enforceAvailability();   // automatic 60 s rotation
    env.seasonFx = season.fx;
    env.seasonBlend = season.blend;
    env.weatherFx = weather.fx;

    weather.update(dt, env);
    env.dark = weather.dark;
    env.puddle = weather.puddle;
    env.snowCover = weather.snowCover;
    env.wind = weather.fx.wind;
    env.tornadoX = weather.tornado.x;
    env.tornadoAlpha = weather.tornado.alpha;

    background.update(dt, env);
    particles.update(dt);
    for (const a of wildlife) a.update(dt, env);
  }

  /* --------------------------------------------------------- rendering -- */
  function render() {
    const W = env.W, H = env.H;
    ctx.clearRect(0, 0, W, H);

    background.drawBack(ctx, env);

    wildlife.sort((a, b) => a.depth - b.depth);        // far animals first
    for (const a of wildlife) a.draw(ctx, env);

    weather.tornado.draw(ctx, env);
    particles.draw(ctx);
    weather.lightning.draw(ctx, env);
    background.drawFront(ctx, env);

    // Atmosphere overlays
    if (env.dark > 0.01) {
      ctx.fillStyle = `rgba(24,28,44,${(env.dark * 0.3).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (weather.mist > 0.01) {
      const y0 = env.groundY - 0.3 * H;
      const g = ctx.createLinearGradient(0, y0, 0, env.groundY + 0.1 * H);
      g.addColorStop(0, 'rgba(210,220,230,0)');
      g.addColorStop(1, `rgba(210,220,230,${(0.35 * weather.mist).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, y0, W, 0.4 * H);
    }
    if (weather.lightning.flash > 0.01) {
      ctx.fillStyle = `rgba(235,242,255,${(weather.lightning.flash * 0.5).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  /* -------------------------------------------------------------- loop -- */
  function frame(now) {
    const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0;
    last = now;

    update(dt);
    render();

    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
      fps = Math.round(fpsFrames / fpsTime);
      fpsFrames = 0;
      fpsTime = 0;
      if (debugOn) updateDebug();
    }
    updateHud();
    requestAnimationFrame(frame);
  }

  /* -------------------------------------------------------------- boot -- */
  buildControls();
  resize();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);
  else window.addEventListener('resize', resize);
  refreshControls();
  requestAnimationFrame(frame);
})();
