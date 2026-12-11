'use strict';
/* ============================================================
 * main.js — world state, parallax environment rendering,
 * game loop (requestAnimationFrame + deltaTime), UI wiring,
 * responsive resize, debug overlay.
 * ============================================================ */

(() => {
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');

  /* ---------------- world state ---------------- */
  const world = {
    W: 0, H: 0, unit: 1, groundY: 0, time: 0,
    season: new SeasonManager(),
    weather: new WeatherManager(),
    particles: new ParticleSystem(1500),
    lightning: new LightningSystem(),
    tornado: new Tornado(),
    animals: [],
    trees: [],            // {fx, x, h, topY} — shared with leopard climbing
    water: { fx: 0.64, x: 0 },
    wet: 0,               // 0..1 rain puddle wetness
    snowCover: 0,         // 0..1 snow on the ground
  };

  /* static scenery seeds (fractions of the viewport, survive resize) */
  const TREE_FX = [0.2, 0.52, 0.86];
  const puddleSpots = [];
  for (let i = 0; i < 6; i++) {
    puddleSpots.push({ fx: 0.08 + i * 0.155 + rand(-0.03, 0.03), fy: rand(0.25, 0.9), k: rand(0.6, 1), r: rand(26, 54) });
  }
  const clouds = [];
  for (let i = 0; i < 9; i++) {
    clouds.push({ fx: rand(1), fy: rand(0.04, 0.3), s: rand(0.6, 1.5), v: rand(5, 14), th: i / 9 });
  }
  let grassBlades = [];

  /* ---------------- resize / RWD ---------------- */
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(280, canvas.clientWidth);
    const h = Math.max(160, canvas.clientHeight);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const oldW = world.W;
    world.W = w; world.H = h;
    world.unit = clamp(Math.min(w / 950, h / 560), 0.34, 1.5);
    world.groundY = h * 0.72;
    world.water.x = world.water.fx * w;

    // mutate existing tree objects (leopards keep live references while climbing)
    if (world.trees.length !== TREE_FX.length) {
      world.trees = TREE_FX.map(fx => ({ fx, x: 0, h: 0, topY: 0 }));
    }
    for (const t of world.trees) {
      t.x = t.fx * w;
      t.h = 150 * world.unit;
      t.topY = world.groundY - t.h;
    }

    // regenerate foreground grass (count scales with width, capped)
    grassBlades = [];
    const n = Math.min(220, Math.floor(w / 5));
    for (let i = 0; i < n; i++) {
      grassBlades.push({
        fx: Math.random(), fy: rand(0.06, 1),
        len: rand(7, 17), lean: rand(-0.25, 0.25), phase: rand(TAU), tone: rand(0.8, 1.1)
      });
    }

    // keep animals at the same relative position so nothing jumps
    if (oldW > 0 && world.animals.length) {
      const k = w / oldW;
      for (const a of world.animals) a.x *= k;
    }
  }
  window.addEventListener('resize', resize);

  /* ---------------- populate wildlife ---------------- */
  function populate() {
    const W = Math.max(world.W, 900);
    const pride = [];
    pride.push(new Lion(world, W * 0.30, 0.52, pride, 0, true));
    pride.push(new Lion(world, W * 0.26, 0.62, pride, 1, false));
    pride.push(new Lion(world, W * 0.22, 0.45, pride, 2, false));
    const herd = [];
    herd.push(new Elephant(world, W * 0.72, 0.18, herd, 0));
    herd.push(new Elephant(world, W * 0.63, 0.10, herd, 1));
    herd.push(new Elephant(world, W * 0.55, 0.26, herd, 2));
    const leo1 = new Leopard(world, W * 0.05, 0.88);
    const leo2 = new Leopard(world, W * 0.48, 0.97);
    world.animals.push(...pride, ...herd, leo1, leo2);
  }

  /* ---------------- update ---------------- */
  let rainAcc = 0, snowAcc = 0, dustAcc = 0;

  function update(dt) {
    world.time += dt;
    world.season.update(dt);
    world.weather.update(dt, world.season.mix);
    const p = world.weather.p;

    // --- spawn precipitation (fractional accumulators, pool-limited) ---
    rainAcc += p.rain * dt;
    while (rainAcc >= 1) {
      rainAcc -= 1;
      world.particles.spawn(P_RAIN, {
        x: rand(-40, world.W + 80), y: rand(-30, -5),
        vx: -p.wind * 0.55, vy: rand(520, 680) * Math.max(0.6, world.unit),
        size: rand(9, 16) * world.unit + 4,
        alt: world.groundY + rand(0, world.H * 0.16)
      });
    }
    snowAcc += p.snow * dt;
    while (snowAcc >= 1) {
      snowAcc -= 1;
      world.particles.spawn(P_SNOW, {
        x: rand(-30, world.W + 60), y: rand(-20, -4),
        vx: -p.wind * 0.3, vy: rand(34, 70) * Math.max(0.6, world.unit),
        size: rand(1, 2.6) * Math.max(0.7, world.unit),
        alt: world.groundY + rand(0, world.H * 0.18)
      });
    }
    dustAcc += p.dust * dt;
    while (dustAcc >= 1) {
      dustAcc -= 1;
      world.particles.spawn(P_DUST, {
        x: rand(-20, world.W * 0.4), y: world.groundY + rand(-10, world.H * 0.14),
        vx: rand(20, 45) + p.wind * 0.4, vy: rand(-6, 2),
        size: rand(2, 5) * world.unit, life: rand(2, 4.5)
      });
    }

    // ground wetness / snow cover dynamics (rain adds via particles)
    world.wet = Math.max(0, world.wet - dt * 0.02 * p.light * (p.rain > 10 ? 0 : 1));
    world.snowCover = Math.max(0, world.snowCover - dt * (p.snow > 10 ? 0 : 0.035) * p.light);

    world.particles.update(dt, world);
    world.tornado.update(dt, world, world.weather.name === 'tornado');
    world.lightning.update(dt, world, world.weather.name === 'storm');
    for (const a of world.animals) a.update(dt);
  }

  /* ---------------- environment rendering ---------------- */
  function drawSky(p) {
    const g = ctx.createLinearGradient(0, 0, 0, world.groundY);
    g.addColorStop(0, rgb(p.sky0));
    g.addColorStop(1, rgb(p.sky1));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, world.W, world.groundY + 2);

    // sun — fades away as clouds thicken
    const sunA = clamp((0.75 - p.clouds) * 1.6, 0, 1) * p.light;
    if (sunA > 0.02) {
      const sx = world.W * 0.78, sy = world.H * 0.16, r = 26 * world.unit + 8;
      const sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, r * 3);
      sg.addColorStop(0, `rgba(255,244,200,${0.95 * sunA})`);
      sg.addColorStop(0.25, `rgba(255,228,150,${0.55 * sunA})`);
      sg.addColorStop(1, 'rgba(255,228,150,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(sx - r * 3, sy - r * 3, r * 6, r * 6);
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU);
      ctx.fillStyle = `rgba(255,248,214,${sunA})`;
      ctx.fill();
    }
  }

  function drawClouds(p) {
    // parallax layer 1: each cloud has its own drift speed
    const tint = mix3([255, 255, 255], [96, 100, 116], 1 - p.light);
    for (const c of clouds) {
      const vis = clamp((p.clouds * 1.5 - c.th) * 2.2, 0, 0.92);
      if (vis < 0.03) continue;
      const span = world.W + 320;
      const x = ((c.fx * span + world.time * c.v * (0.5 + p.wind / 90)) % span) - 160;
      const y = c.fy * world.H;
      const s = c.s * world.unit * 60 + 14;
      ctx.fillStyle = rgb(tint, vis);
      ctx.beginPath();
      ctx.ellipse(x, y, s, s * 0.34, 0, 0, TAU);
      ctx.ellipse(x - s * 0.55, y + s * 0.1, s * 0.6, s * 0.26, 0, 0, TAU);
      ctx.ellipse(x + s * 0.5, y + s * 0.08, s * 0.65, s * 0.28, 0, 0, TAU);
      ctx.fill();
    }
  }

  function ridge(baseY, amp, f1, f2, seed, color) {
    ctx.beginPath();
    ctx.moveTo(0, world.groundY + 2);
    const step = Math.max(14, world.W / 70);
    for (let x = 0; x <= world.W + step; x += step) {
      const y = baseY - (Math.sin(x * f1 + seed) * 0.6 + Math.sin(x * f2 + seed * 2.3) * 0.4 + 1) * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(world.W, world.groundY + 2);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawMountains(p, mixS) {
    // parallax layer 2 + 3: far peaks and near hills
    const far = mix3(mix3([116, 122, 158], [96, 116, 142], mixS), [20, 24, 40], 1 - p.light);
    const near = mix3(mix3([168, 142, 92], [112, 142, 90], mixS), [26, 30, 34], (1 - p.light) * 0.8);
    ridge(world.groundY, world.H * 0.26, 0.004, 0.011, 3.7, rgb(far, 0.85));
    ridge(world.groundY, world.H * 0.13, 0.006, 0.016, 9.2, rgb(near, 0.95));
  }

  function grassColors(p, mixS) {
    let top = mix3([198, 158, 72], [104, 158, 70], mixS);   // dry gold → wet green
    let bot = mix3([150, 112, 48], [66, 112, 48], mixS);
    // snow whitens the ground
    top = mix3(top, [232, 238, 244], world.snowCover * 0.75);
    bot = mix3(bot, [205, 214, 224], world.snowCover * 0.7);
    const l = 0.42 + 0.58 * p.light;
    return [shade(top, l), shade(bot, l)];
  }

  function drawGround(p, mixS) {
    const [top, bot] = grassColors(p, mixS);
    const g = ctx.createLinearGradient(0, world.groundY, 0, world.H);
    g.addColorStop(0, rgb(top));
    g.addColorStop(1, rgb(bot));
    ctx.fillStyle = g;
    ctx.fillRect(0, world.groundY, world.W, world.H - world.groundY);
    // sunlit band at the horizon line
    ctx.fillStyle = rgb(mix3(top, [255, 240, 200], 0.25), 0.7);
    ctx.fillRect(0, world.groundY, world.W, 3 * world.unit + 1);
  }

  function drawWaterhole(p, mixS) {
    // shrinks in the dry season, swells when wet/raining
    const w = world.water;
    const grow = 0.55 + mixS * 0.45 + world.wet * 0.25;
    const rx = 90 * world.unit * grow, ry = 16 * world.unit * grow;
    const y = world.groundY + world.H * 0.07;
    ctx.fillStyle = rgb(mix3([148, 128, 86], [96, 112, 72], mixS), 0.8);
    ctx.beginPath(); ctx.ellipse(w.x, y, rx * 1.15, ry * 1.25, 0, 0, TAU); ctx.fill();
    const wg = ctx.createLinearGradient(0, y - ry, 0, y + ry);
    wg.addColorStop(0, rgb(mix3(p.sky1, [70, 120, 160], 0.5)));
    wg.addColorStop(1, rgb(mix3(p.sky0, [30, 60, 100], 0.6)));
    ctx.fillStyle = wg;
    ctx.beginPath(); ctx.ellipse(w.x, y, rx, ry, 0, 0, TAU); ctx.fill();
    // shimmering highlight
    ctx.strokeStyle = `rgba(255,255,255,${0.25 * p.light})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(w.x - rx * 0.2, y - ry * 0.2, rx * 0.5, ry * 0.4, 0, Math.sin(world.time) * 0.3, Math.PI);
    ctx.stroke();
  }

  function drawPuddles(p) {
    // secondary rain effect: standing water that grows with rainfall
    if (world.wet < 0.03) return;
    for (const s of puddleSpots) {
      const a = world.wet * s.k;
      if (a < 0.04) continue;
      const x = s.fx * world.W;
      const y = world.groundY + s.fy * (world.H - world.groundY) * 0.8;
      const r = s.r * world.unit * (0.4 + a * 0.6);
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.22, 0, 0, TAU);
      ctx.fillStyle = rgb(mix3(p.sky1, [90, 120, 150], 0.4), 0.5 * a);
      ctx.fill();
    }
  }

  function drawTree(t, p, mixS) {
    const u = world.unit;
    ctx.save();
    ctx.translate(t.x, world.groundY + world.H * 0.012);
    // trunk
    ctx.strokeStyle = rgb(shade([94, 70, 46], 0.5 + 0.5 * p.light));
    ctx.lineWidth = 7 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(4 * u, -t.h * 0.5, -5 * u, -t.h * 0.86);
    ctx.stroke();
    ctx.lineWidth = 4 * u;
    ctx.beginPath();
    ctx.moveTo(2 * u, -t.h * 0.42);
    ctx.quadraticCurveTo(22 * u, -t.h * 0.62, 34 * u, -t.h * 0.78);
    ctx.stroke();
    // flat acacia canopy — green in wet season, olive in dry
    const leaf = shade(mix3([150, 128, 52], [78, 128, 58], mixS), 0.45 + 0.55 * p.light);
    const sway = Math.sin(world.time * 1.3 + t.x) * (1 + p.wind * 0.02) * u;
    ctx.fillStyle = rgb(leaf);
    ctx.beginPath();
    ctx.ellipse(6 * u + sway, -t.h * 0.95, 58 * u, 13 * u, -0.04, 0, TAU);
    ctx.ellipse(-26 * u + sway, -t.h * 0.88, 30 * u, 9 * u, 0.06, 0, TAU);
    ctx.ellipse(36 * u + sway, -t.h * 0.85, 26 * u, 8 * u, -0.08, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rgb(shade(leaf, 1.25), 0.5);
    ctx.beginPath();
    ctx.ellipse(2 * u + sway, -t.h * 0.99, 40 * u, 7 * u, -0.03, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawGrassBlades(p, mixS) {
    const [top] = grassColors(p, mixS);
    const windSway = p.wind * 0.012;
    ctx.lineWidth = Math.max(1, 1.3 * world.unit);
    ctx.lineCap = 'round';
    for (const b of grassBlades) {
      const x = b.fx * world.W;
      const y = world.groundY + b.fy * (world.H - world.groundY);
      const len = b.len * world.unit * (0.7 + b.fy * 0.5);
      const sway = Math.sin(world.time * 2 + b.phase) * (1.2 + windSway * len) + windSway * len * 1.6;
      ctx.strokeStyle = rgb(shade(top, b.tone * (0.75 + b.fy * 0.3)), 0.85);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + b.lean * len + sway * 0.4, y - len * 0.6, x + b.lean * len * 2 + sway, y - len);
      ctx.stroke();
    }
  }

  /* ---------------- render ---------------- */
  function render() {
    const p = world.weather.p;
    const mixS = world.season.mix;

    drawSky(p);
    drawClouds(p);
    drawMountains(p, mixS);
    drawGround(p, mixS);
    drawWaterhole(p, mixS);
    drawPuddles(p);
    for (const t of world.trees) drawTree(t, p, mixS);

    // animals back-to-front by depth
    const sorted = world.animals.slice().sort((a, b) => a.depth - b.depth);
    for (const a of sorted) a.draw(ctx);

    drawGrassBlades(p, mixS);
    world.tornado.draw(ctx, world);
    world.particles.draw(ctx, world);
    world.lightning.draw(ctx);

    // global light overlay (storm gloom) + lightning flash
    const dark = (1 - p.light) * 0.32;
    if (dark > 0.01) {
      ctx.fillStyle = `rgba(8,12,28,${dark})`;
      ctx.fillRect(0, 0, world.W, world.H);
    }
    if (world.lightning.flash > 0.01) {
      ctx.fillStyle = `rgba(235,240,255,${world.lightning.flash * 0.4})`;
      ctx.fillRect(0, 0, world.W, world.H);
    }
  }

  /* ---------------- UI ---------------- */
  const hudWeather = document.getElementById('hudWeather');
  const hudSeason = document.getElementById('hudSeason');
  const debugEl = document.getElementById('debug');
  const seasonBtn = document.getElementById('seasonBtn');
  const debugBtn = document.getElementById('debugBtn');
  const wbtns = [...document.querySelectorAll('.wbtn')];
  const W_ICON = { sunny: '☀️', rain: '🌦️', heavy: '🌧️', snow: '❄️', storm: '⛈️', tornado: '🌪️' };
  let showDebug = false;

  function setWeather(name) {
    world.weather.set(name);
    for (const b of wbtns) b.classList.toggle('active', b.dataset.w === name);
    hudWeather.textContent = W_ICON[name];
  }
  for (const b of wbtns) b.addEventListener('click', () => setWeather(b.dataset.w));

  function toggleSeason() { world.season.toggle(); }
  seasonBtn.addEventListener('click', toggleSeason);

  function toggleDebug() {
    showDebug = !showDebug;
    debugEl.hidden = !showDebug;
    debugBtn.classList.toggle('on', showDebug);
  }
  debugBtn.addEventListener('click', toggleDebug);

  window.addEventListener('keydown', e => {
    const i = '123456'.indexOf(e.key);
    if (i >= 0) setWeather(WEATHER_NAMES[i]);
    else if (e.key === 's' || e.key === 'S') toggleSeason();
    else if (e.key === 'd' || e.key === 'D') toggleDebug();
  });

  let hudT = 0, fps = 60, dbgT = 0;
  function updateUI(dt) {
    hudT -= dt;
    if (hudT <= 0) {
      hudT = 0.5;
      const dry = world.season.current === 'dry';
      hudSeason.textContent = `${dry ? '🍂 Dry' : '🌿 Wet'} ${Math.ceil(Math.max(0, world.season.timer))}s`;
      seasonBtn.textContent = dry ? '🍂' : '🌿';
      seasonBtn.classList.toggle('wet', !dry);
    }
    if (showDebug) {
      dbgT -= dt;
      if (dbgT <= 0) {
        dbgT = 0.25;
        const ps = world.particles;
        debugEl.textContent =
          `fps       ${fps.toFixed(0)}\n` +
          `particles ${ps.active.length} / pool free ${ps.pool.free.length}\n` +
          `animals   ${world.animals.length}\n` +
          `weather   ${world.weather.name}  wind ${world.weather.p.wind.toFixed(0)}\n` +
          `season    ${world.season.current} (mix ${world.season.mix.toFixed(2)})\n` +
          `wet ${world.wet.toFixed(2)}  snow ${world.snowCover.toFixed(2)}`;
      }
    }
  }

  /* ---------------- main loop ---------------- */
  let last = performance.now();
  function frame(now) {
    // deltaTime, clamped so tab-switches don't teleport the world
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    fps = lerp(fps, dt > 0 ? 1 / dt : 60, 0.06);
    update(dt);
    render();
    updateUI(dt);
    requestAnimationFrame(frame);
  }

  resize();
  populate();
  setWeather('sunny');
  requestAnimationFrame(frame);

  // exposed for debugging / automated tests
  window.__savannah = world;
})();
