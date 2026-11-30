'use strict';
/* ==========================================================================
 * main.js — World (simulation + render loop owner) and UI (controls / HUD).
 *
 * Loop: requestAnimationFrame → dt (clamped to 50 ms) → World.update(dt)
 *       → World.draw(). All motion is expressed in units/second × dt.
 * ========================================================================== */

class World {
  constructor(canvas, stage) {
    this.canvas = canvas; this.stage = stage; this.ctx = canvas.getContext('2d');
    this.time = 0; this.cam = 0; this.camTarget = 0;
    this.quality = 1;       // 0.5..1 — scales particle spawn rates when the frame rate drops
    this.debug = false;
    this.dustFactor = 1;
    this.fps = 60; this._fpsAcc = 0; this._fpsN = 0; this._lowT = 0; this._hiT = 0;
    /** Behaviour multipliers derived from season + weather each frame (see computeEco). */
    this.eco = { speed: 1, cohesion: 1, spread: 1, activity: 1, rest: 1, drink: 1, climb: 1, panic: 0 };

    this.measure();
    this.season = new SeasonManager();
    this.particles = new ParticleSystem(this, 4000);
    this.weather = new WeatherManager(this);
    this.env = new Environment(this);
    this.animals = []; this.herds = []; this.drawList = [];
    this.populate();
    this._byY = (a, b) => a.sortY - b.sortY;
  }

  /** Logical world: always 600 units tall (taller on portrait screens), width follows the aspect ratio. */
  measure() {
    const r = this.stage.getBoundingClientRect();
    const cw = Math.max(120, Math.round(r.width)), ch = Math.max(80, Math.round(r.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(cw * dpr); this.canvas.height = Math.round(ch * dpr);
    const aspect = cw / ch;
    this.W = Math.max(900, 600 * aspect);
    this.H = this.W / aspect;
    this.P = this.W + 2 * MARGIN;
    this.px = this.canvas.width / this.W;           // device pixels per world unit
    this.horizon = this.H * 0.47;
    const small = cw < 520 || ch < 300;
    this.boost = small ? 1.28 : 1;                  // bigger animals in tiny embeds
    this.uiScale = small ? 1.7 : 1;
  }
  resize() { this.measure(); if (this.env) this.env.layout(); }

  /** Perspective scale: things lower on screen (closer) are bigger. */
  sc(y) { return lerp(0.52, 1.1, clamp((y - this.horizon) / (this.H - this.horizon), 0, 1.2)) * this.boost; }

  populate() {
    const W = this.W, b = this.boost;
    const place = (herd, animal, slot, delay) => { animal.x = herd.anchor - slot * b; herd.add(animal, slot, delay); this.animals.push(animal); return animal; };

    const pride = new LionPride(this, W * 0.6, 32);
    place(pride, new Lion(this, { lane: 0.805, size: 0.95, male: false }), 0, 0);
    place(pride, new Lion(this, { lane: 0.845, size: 1.04, male: true }), 125, 0.5);
    place(pride, new Lion(this, { lane: 0.82, size: 0.9, male: false }), 235, 1.0);
    this.herds.push(pride);

    const herd = new ElephantHerd(this, W * 0.3, 24);
    place(herd, new Elephant(this, { lane: 0.74, size: 1.0 }), 0, 0);
    place(herd, new Elephant(this, { lane: 0.768, size: 0.92 }), 205, 0.7);
    place(herd, new Elephant(this, { lane: 0.752, size: 0.6, tusks: false }), 330, 1.3);
    this.herds.push(herd);

    // leopards are solitary: no herd
    const l1 = new Leopard(this, { lane: 0.885, x: W * 0.1, seed: 3 });
    const l2 = new Leopard(this, { lane: 0.907, x: W * 0.74, seed: 8 }); l2.cool = 20; l2.timer = 5;
    this.animals.push(l1, l2);
  }

  /**
   * Ecology: how season + weather change animal behaviour.
   *   speed     – walking speed multiplier
   *   cohesion  – >1 groups pack tighter, <1 they spread out (spread = 1/cohesion)
   *   activity  – drives trumpeting / patrolling / sprinting frequency
   *   rest      – how likely a group is to lie down / stand idle
   *   drink     – elephants' thirst at the waterhole (dry season ↑)
   *   climb     – leopards' tendency to go up a tree (storms ↑)
   *   panic     – 1 while a tornado is active (everybody flees)
   */
  computeEco() {
    const wet = this.season.wet, p = this.weather.p, e = this.eco;
    e.speed = p.speed * lerp(0.9, 1.15, wet);
    e.cohesion = p.cohesion * lerp(1.35, 0.8, wet);   // dry: herds gather; wet: spread out
    e.spread = 1 / clamp(e.cohesion, 0.45, 2.2);
    e.activity = p.action * lerp(0.75, 1.3, wet);     // wet: more lively
    e.rest = p.rest * lerp(1.25, 0.8, wet);
    e.drink = lerp(1.8, 0.6, wet) * clamp(p.action * 1.2, 0.2, 1.5);
    e.climb = p.climb * lerp(0.9, 1.3, wet);
    e.panic = p.scatter;
    // dust is kicked up only on dry ground
    this.dustFactor = clamp(lerp(1, 0.25, wet) * (1 - clamp(p.rain / 600, 0, 1)) * (1 - this.weather.snowCover), 0, 1);
  }

  update(dt) {
    this.time += dt;
    this.season.update(dt);
    this.weather.update(dt);
    this.computeEco();
    for (const h of this.herds) h.update(dt);
    for (const a of this.animals) a.update(dt);
    this.weather.lightning.guard();   // safety net: bolts that come too close to an animal are cut
    this.env.update(dt);
    this.particles.update(dt);
    this.cam = damp(this.cam, this.camTarget + Math.sin(this.time * 0.07) * 12, 1.2, dt);
    this.trackPerformance(dt);
  }

  /** Cheap adaptive quality: fewer particles when the frame rate is poor. */
  trackPerformance(dt) {
    this.fps = lerp(this.fps, 1 / Math.max(dt, 0.001), 0.05);
    if (dt >= 0.05) return; // ignore clamped (tab-switch) frames
    if (this.fps < 40) { this._lowT += dt; this._hiT = 0; } else if (this.fps > 56) { this._hiT += dt; this._lowT = 0; } else { this._lowT = this._hiT = 0; }
    if (this._lowT > 1.5) { this.quality = Math.max(0.45, this.quality - 0.1); this._lowT = 0; }
    if (this._hiT > 4) { this.quality = Math.min(1, this.quality + 0.05); this._hiT = 0; }
  }

  draw() {
    const ctx = this.ctx, env = this.env;
    ctx.setTransform(this.px, 0, 0, this.px, 0, 0);
    env.updatePalette();
    env.drawBackdrop(ctx);
    env.drawGround(ctx);

    // depth-sorted scene objects: trees, animals and the tornado (painter's algorithm by ground y)
    ctx.save();
    ctx.translate(-this.cam, 0);
    const list = this.drawList;
    list.length = 0;
    for (const t of env.trees) list.push(t);
    for (const a of this.animals) list.push(a);
    if (this.weather.tornado.active) list.push(this.weather.tornado);
    list.sort(this._byY);
    for (let i = 0; i < list.length; i++) list[i].draw(ctx);
    for (const a of this.animals) a.drawMood(ctx);
    ctx.restore();

    env.drawForeground(ctx);

    ctx.save();
    ctx.translate(-this.cam, 0);
    this.particles.draw(ctx);
    this.weather.lightning.draw(ctx);
    if (this.debug) this.drawSafeZones(ctx);
    ctx.restore();

    env.drawOverlays(ctx);
  }

  /** Debug: green = safe lightning gaps, red = animal danger spans. */
  drawSafeZones(ctx) {
    if (this.weather.type !== 'thunder') return;
    const L = this.weather.lightning, y = this.H * 0.965;
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = '#ff4d4d';
    const raw = L.dangerSpans(0.5, 0);
    for (let i = 0; i < raw.length; i += 2) ctx.fillRect(raw[i], y, raw[i + 1] - raw[i], 8);
    ctx.fillStyle = '#4dff7a';
    for (const g of L.safeGaps(0.5)) ctx.fillRect(g[0], y + 10, g[1] - g[0], 8);
    ctx.globalAlpha = 1;
  }
}

/* ==========================================================================
 * UI — buttons, keyboard, HUD, debug overlay
 * ========================================================================== */
class UI {
  constructor(world) {
    this.world = world;
    const $ = (id) => document.getElementById(id);
    this.hudW = $('hudW'); this.hudS = $('hudS'); this.hudT = $('hudT');
    this.hudWe = this.hudW.querySelector('.e'); this.hudWn = this.hudW.querySelector('.n');
    this.hudSe = this.hudS.querySelector('.e'); this.hudSn = this.hudS.querySelector('.n');
    this.bar = $('seasonFill'); this.debugEl = $('debug');
    this.seasonBtn = $('seasonBtn'); this.autoBtn = $('autoBtn'); this.dbgBtn = $('dbgBtn');
    this.wbtns = Array.from(document.querySelectorAll('.wbtn'));
    this.acc = 0;

    for (const b of this.wbtns) b.addEventListener('click', () => world.weather.set(b.dataset.weather));
    this.seasonBtn.addEventListener('click', () => world.season.toggle());
    this.autoBtn.addEventListener('click', () => this.toggleAuto());
    this.dbgBtn.addEventListener('click', () => this.toggleDebug());
    world.weather.onChange = () => this.syncWeather();
    world.season.onChange = () => this.syncSeason();

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const i = '123456'.indexOf(k);
      if (i >= 0 && k.length === 1) world.weather.set(WEATHER_ORDER[i]);
      else if (k === 's') world.season.toggle();
      else if (k === 'a') this.toggleAuto();
      else if (k === 'd') this.toggleDebug();
    });
    world.stage.addEventListener('pointermove', (e) => {
      const r = world.stage.getBoundingClientRect();
      world.camTarget = ((e.clientX - r.left) / r.width - 0.5) * 22;
    });

    this.setDebug(window.innerWidth >= 700 && window.innerHeight >= 420);
    this.syncWeather(); this.syncSeason(); this.refresh();
  }

  toggleAuto() { const w = this.world.weather; w.auto = !w.auto; w.autoT = 20; this.autoBtn.setAttribute('aria-pressed', String(w.auto)); }
  toggleDebug() { this.setDebug(!this.world.debug); }
  setDebug(on) { this.world.debug = on; this.debugEl.hidden = !on; this.dbgBtn.setAttribute('aria-pressed', String(on)); }

  syncWeather() {
    const w = this.world.weather;
    for (const b of this.wbtns) b.setAttribute('aria-checked', String(b.dataset.weather === w.type));
    this.hudWe.textContent = w.def.icon; this.hudWn.textContent = w.def.name;
  }
  syncSeason() {
    const s = this.world.season, dry = s.index === 0;
    this.seasonBtn.querySelector('.ic').textContent = dry ? '🌾' : '🌿';
    this.seasonBtn.querySelector('.lb').textContent = s.short;
    this.seasonBtn.title = `${s.name} — click to switch [S]`;
    this.hudSe.textContent = dry ? '🌾' : '🌿'; this.hudSn.textContent = s.short;
    // availability hint: snow is rare in the dry season
    const snow = this.wbtns.find((b) => b.dataset.weather === 'snow');
    snow.classList.toggle('rare', dry);
    snow.title = dry ? 'Snow — rare & thin in the Dry Season [4]' : 'Snow [4]';
    this.hudS.classList.remove('pulse'); void this.hudS.offsetWidth; this.hudS.classList.add('pulse');
  }

  refresh() {
    const w = this.world, s = w.season;
    this.hudT.textContent = s.auto ? Math.ceil(s.timer) + 's' : '';
    this.bar.style.transform = `scaleX(${clamp(s.timer / s.duration, 0, 1)})`;
    this.bar.classList.toggle('wet', s.index === 1);
    if (w.debug) {
      const pp = w.particles, L = w.weather.lightning;
      this.debugEl.textContent =
        `FPS ${w.fps.toFixed(0)}  q${w.quality.toFixed(2)}\n` +
        `particles ${pp.activeCount}/${pp.pool.capacity} (peak ${pp.pool.peak})\n` +
        `pool free ${pp.pool.freeCount}  miss ${pp.pool.misses}\n` +
        `strikes ${L.strikes}  cloud ${L.cloudFlashes}  cut ${L.aborted}\n` +
        `${w.W | 0}×${w.H | 0}  wet ${w.season.wet.toFixed(2)}`;
    }
  }

  update(dt) {
    this.acc += dt;
    if (this.acc >= 0.2) { this.acc = 0; this.refresh(); }
  }
}

/* ==========================================================================
 * Boot
 * ========================================================================== */
(function boot() {
  const canvas = document.getElementById('scene'), stage = document.getElementById('stage');
  const world = new World(canvas, stage);
  const ui = new UI(world);
  window.savannah = world; // handy for debugging in the console

  let resizeTimer = 0;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => world.resize(), 60); };
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(stage);
  window.addEventListener('resize', onResize);

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); // clamp so a hidden tab can't explode the simulation
    last = now;
    world.update(dt);
    world.draw();
    ui.update(dt);
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => { last = performance.now(); });
  requestAnimationFrame(frame);
})();
