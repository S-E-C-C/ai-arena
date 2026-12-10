'use strict';
/* =============================================================================
 * main.js — SavannahApp: wires scenery, wildlife, weather, season, particles
 * and UI together; owns the canvas, the resize logic and the rAF loop.
 *
 * Render order (back → front):
 *   sky → birds → clouds → ridges → ground → snow patches → bushes → water hole →
 *   puddles → back grass → depth-sorted drawables (trees, animals, tornado) →
 *   front grass → particles → mood bubbles → fog → lightning → flash → debug.
 * ========================================================================== */
class SavannahApp {
  constructor() {
    this.container = document.getElementById('app');
    this.canvas = document.getElementById('scene');
    this.ctx = this.canvas.getContext('2d', { alpha: false });

    /** Shared world state read by every subsystem. */
    this.world = {
      width: 0, height: 0, unit: 1, horizon: 0, groundTop: 0, groundBottom: 0, uiInset: 0,
      time: 0, camX: 0,
      palette: new Palette(),
      env: {
        seasonT: 0, season: 'dry', weatherKey: 'sunny',
        darkness: 0, cloudiness: 0.22, wind: 12, rain: 0, snow: 0, fog: 0, lightning: 0, tornadoP: 0,
        snowCover: 0, wetness: 0,
      },
      trees: [], waterHole: null, animals: [], tornado: null, particles: null, onLightning: null,
    };

    this.particles = new ParticleSystem(2000, 5000);
    this.world.particles = this.particles;
    this.scenery = new Scenery(this.world);
    this.world.trees = this.scenery.trees;
    this.world.waterHole = this.scenery.waterHole;
    this.season = new SeasonManager({ period: 60, transition: 6 });
    this.weather = new WeatherManager(this.world, this.particles);
    this.world.tornado = this.weather.tornado;
    this.animals = null; this.herds = [];
    this.ui = new UIController(this);

    this.pointerX = 0; this.pointerTarget = 0;
    this.resize();                                   // world geometry must exist before animals are placed
    const pop = createWildlife(this.world);
    this.animals = pop.animals; this.herds = pop.herds; this.world.animals = pop.animals;
    this.drawables = [...this.scenery.trees, ...this.animals, this.weather.tornado];

    /* ---- cross-system hooks ---- */
    this.world.onLightning = (x) => { for (const a of this.animals) a.startle(x); };
    this.particles.onRainHit = (x, y) => {
      if (this.scenery.ground.hitPuddle(x, y, this.world)) this.particles.emitRipple(x, y);
      else if (this.scenery.waterHole.contains(x, y)) this.particles.emitRipple(x, y, 12);
    };
    this.season.onChange = (season, manual) => {
      if (season === 'wet' && this.weather.current === 'snow') {
        this.weather.set('rain');
        this.ui.toast('🌿 Wet season — the snow turns to rain');
      } else {
        this.ui.toast(manual ? `${this.season.icon} ${this.season.label}` : `${this.season.icon} ${this.season.label} begins`);
      }
      this.ui.refresh();
    };
    this.weather.onChange = () => this.ui.refresh();

    /* ---- events ---- */
    const onPointer = (clientX) => { this.pointerTarget = clamp(clientX / Math.max(1, this.world.width) - 0.5, -0.5, 0.5); };
    this.container.addEventListener('pointermove', (e) => onPointer(e.clientX), { passive: true });
    this.container.addEventListener('pointerleave', () => { this.pointerTarget = 0; });
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => this.resize());
      ro.observe(this.container);
      ro.observe(this.ui.controls);               // bar height changes (label wrap) move the ground band too
    } else window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { this.last = 0; });

    this.last = 0;
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  /* ----------------------------- UI actions ----------------------------- */
  setWeather(key, fromUser) {
    if (!WEATHERS[key]) return false;
    if (!this.weather.isAvailable(key, this.season.season)) {
      if (fromUser) this.ui.toast(`❄️ ${this.weather.unavailableReason(key, this.season.season)}`);
      return false;
    }
    const changed = this.weather.set(key);
    if (changed && fromUser) this.ui.toast(`${WEATHERS[key].icon} ${WEATHERS[key].label}`);
    this.ui.refresh();
    return changed;
  }
  toggleSeason(fromUser) { this.season.toggle(!!fromUser); }

  /* ------------------------------- resize ------------------------------- */
  resize() {
    const rect = this.container.getBoundingClientRect();
    const W = Math.max(200, Math.round(rect.width)), H = Math.max(120, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.world;
    const oldW = w.width || W, oldH = w.height || H;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr); this.canvas.height = Math.round(H * dpr);
    }
    this.canvas.style.width = `${W}px`; this.canvas.style.height = `${H}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    w.width = W; w.height = H;
    w.unit = clamp(H / 520, 0.3, 2.4);                 // one "world unit" — every size and speed scales with it
    w.uiInset = this.ui ? this.ui.controlsHeight() : 40;
    w.horizon = Math.round(H * 0.52);
    w.groundTop = w.horizon + H * 0.06;
    w.groundBottom = Math.max(w.groundTop + 24, H - w.uiInset - 8 * w.unit);

    this.scenery.resize();
    this.particles.configure(w);
    if (this.animals) for (const a of this.animals) a.resize(oldW, oldH);
  }

  /* -------------------------------- loop -------------------------------- */
  frame(ts) {
    requestAnimationFrame(this.frame);
    let dt = this.last ? (ts - this.last) / 1000 : 1 / 60;
    this.last = ts;
    if (!(dt > 0)) dt = 1 / 60;
    dt = Math.min(dt, 0.05);                           // clamp after tab switches so nothing teleports
    this.update(dt);
    this.render();
    this.ui.tick(dt);
  }

  update(dt) {
    const w = this.world, e = w.env;
    w.time += dt;
    this.season.update(dt);
    this.weather.update(dt, this.animals);

    const P = this.weather.params;
    e.seasonT = this.season.wetness; e.season = this.season.season; e.weatherKey = this.weather.current;
    e.darkness = P.darkness; e.cloudiness = P.cloudiness; e.wind = P.wind; e.rain = P.rain; e.snow = P.snow;
    e.fog = P.fog; e.lightning = P.lightning; e.tornadoP = P.tornado;
    e.snowCover = this.scenery.ground.snowCover; e.wetness = this.scenery.ground.wetness;
    w.palette.compute(e);

    // camera: slow autonomous drift + pointer parallax
    this.pointerX = approach(this.pointerX, this.pointerTarget, dt * 1.5);
    const camTarget = Math.sin(w.time * 0.07) * 18 * w.unit + this.pointerX * 40 * w.unit;
    w.camX = approach(w.camX, camTarget, 60 * w.unit * dt);

    this.scenery.update(dt);
    for (const h of this.herds) h.update(dt);
    for (const a of this.animals) a.update(dt);
    this.particles.configure(w);
    this.particles.update(dt);
  }

  render() {
    const ctx = this.ctx;
    this.scenery.drawBackdrop(ctx);
    this.drawables.sort((a, b) => a.sortY - b.sortY);
    for (const d of this.drawables) d.draw(ctx);
    this.scenery.drawForeground(ctx);
    this.particles.draw(ctx);
    if (this.ui.showMoods) for (const a of this.animals) a.drawMood(ctx);
    this.scenery.drawFog(ctx);
    this.weather.lightning.draw(ctx);
    this.weather.lightning.drawFlash(ctx);
    if (this.ui.showDebug) this.weather.lightning.drawDebug(ctx, this.animals);
  }
}

window.addEventListener('DOMContentLoaded', () => { window.savannah = new SavannahApp(); });
