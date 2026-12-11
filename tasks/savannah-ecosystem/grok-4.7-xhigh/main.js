/* Boot, resize, input, and the requestAnimationFrame loop. */
(function (S) {
  'use strict';

  var canvas = document.getElementById('scene');
  var stage = document.getElementById('stage');
  var hud = document.getElementById('hud');
  var bar = document.getElementById('bar');
  var seasonBtn = document.getElementById('seasonBtn');
  var seasonName = document.getElementById('seasonName');
  var seasonTime = document.getElementById('seasonTime');
  var seasonMeter = document.getElementById('seasonMeter');
  var ctx = canvas.getContext('2d', { alpha: false });

  var pool = new S.ParticlePool(840);
  var season = new S.SeasonManager();
  var scene = new S.Scene();
  var weather = new S.Weather(pool);
  var wildlife = new S.Wildlife();
  var currentPal = S.makePal();
  var targetPal = S.makePal();
  var profile = {
    speed: 1, cluster: 0.5, rest: 0.2, drink: 0.4,
    trunk: 0.3, climb: 0.5, active: 0.5
  };

  var env = {
    w: 1,
    h: 1,
    s: 1,
    dt: 0,
    time: 0,
    groundY: 1,
    waterX: 1,
    waterRx: 20,
    seasonBlend: 0,
    season: 'dry',
    weather: 'sunny',
    wind: 8,
    profile: profile,
    tornadoLive: false,
    tornadoX: -9999,
    tornadoY: 0,
    animals: [],
    snowCover: 0,
    wetness: 0,
    flash: 0,
    nearestTree: function (x) { return scene.nearestTree(x); }
  };

  var labels = {
    sunny: 'Sun',
    rain: 'Rain',
    heavy: 'Hard rain',
    snow: 'Snow',
    thunder: 'Storm',
    tornado: 'Tornado'
  };

  var fpsFrames = 0;
  var fpsTime = 0;
  var fps = 0;
  var hudAcc = 0;
  var last = 0;

  function measure() {
    var rect = stage.getBoundingClientRect();
    var w = Math.max(1, rect.width);
    var h = Math.max(1, rect.height);
    var dpr = window.devicePixelRatio || 1;
    if (dpr > 2) dpr = 2;
    if (w * h > 900000) dpr = Math.min(dpr, 1.25);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    env.w = w;
    env.h = h;
    env.s = Math.max(0.7, Math.min(1.4, h / 430));
    env.groundY = h * 0.8;
    env.waterX = w * 0.48;
    if (w >= 40 && h >= 40) {
      wildlife.init(env);
      env.animals = wildlife.animals;
      if (wildlife.ready && env.laidW && Math.abs(w - env.laidW) > 30) {
        wildlife.keepVisible(env);
      }
      env.laidW = w;
    }
    scene.layout(env);
  }

  function syncUI() {
    var buttons = bar.querySelectorAll('button[data-wx]');
    for (var i = 0; i < buttons.length; i++) {
      var id = buttons[i].getAttribute('data-wx');
      var on = id === weather.id;
      buttons[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      if (id === 'snow') {
        var scarce = season.blend > 0.55;
        buttons[i].classList.toggle('scarce', scarce);
        buttons[i].classList.toggle('rare', !scarce);
        buttons[i].title = scarce
          ? 'Snow — scarce in the wet season (4)'
          : 'Snow — rare in the dry season (4)';
      }
    }
    seasonName.textContent = season.season === 'wet' ? 'WET' : 'DRY';
    seasonBtn.setAttribute('aria-label',
      (season.season === 'wet' ? 'Wet season' : 'Dry season') + '. Activate to toggle.');
    bar.setAttribute('data-season', season.season);
    var left = season.remaining();
    seasonTime.textContent = Math.ceil(left) + 's';
    var p = season.period > 0 ? season.elapsed / season.period : 0;
    seasonMeter.style.width = Math.max(0, Math.min(100, p * 100)) + '%';
  }

  function paintHud() {
    var count = pool.aliveCount;
    hud.textContent = Math.round(fps) + ' fps   ' + count + ' p   ' + (labels[weather.id] || weather.id);
  }

  function frame(now) {
    if (!last) last = now;
    var dt = (now - last) / 1000;
    last = now;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0;

    env.dt = dt;
    scene.advance(dt, env.wind);
    env.time = scene.t;
    season.update(dt);
    env.seasonBlend = season.blend;
    env.season = season.season;
    env.weather = weather.id;

    var snowInWet = season.blend > 0.55;
    S.writeTarget(targetPal, season.blend, weather.id, snowInWet);
    var chase = 1 - Math.exp(-dt * 1.7);
    S.chasePalette(currentPal, targetPal, chase);
    S.writeProfile(profile, season.blend, weather.id);

    if (wildlife.ready) {
      env.tornadoLive = weather.tornado.live;
      env.tornadoX = weather.tornado.x;
      env.tornadoY = weather.tornado.y;
      wildlife.update(dt, env);
      weather.update(dt, env);
      if (env.w > 2 && env.h > 2) {
        scene.drawBackground(ctx, env, currentPal);
        weather.drawPuddles(ctx, env);
        scene.drawTrees(ctx, env, currentPal);
        wildlife.draw(ctx, env);
        weather.drawTornado(ctx, env);
        scene.drawForeGrass(ctx, env, currentPal);
        weather.drawParticles(ctx, env);
        weather.drawLightning(ctx, env);
        scene.drawVignette(ctx, env);
      }
    }

    fpsFrames++;
    fpsTime += dt;
    hudAcc += dt;
    if (fpsTime >= 0.25) {
      fps = fpsFrames / fpsTime;
      fpsFrames = 0;
      fpsTime = 0;
    }
    if (hudAcc >= 0.25) {
      hudAcc = 0;
      paintHud();
      syncUI();
    }

    requestAnimationFrame(frame);
  }

  var WX_KEYS = {
    Digit1: 'sunny',
    Digit2: 'rain',
    Digit3: 'heavy',
    Digit4: 'snow',
    Digit5: 'thunder',
    Digit6: 'tornado',
    Numpad1: 'sunny',
    Numpad2: 'rain',
    Numpad3: 'heavy',
    Numpad4: 'snow',
    Numpad5: 'thunder',
    Numpad6: 'tornado'
  };

  bar.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('button') : null;
    if (!btn || !bar.contains(btn)) return;
    if (btn === seasonBtn) {
      season.toggle();
      syncUI();
      return;
    }
    var id = btn.getAttribute('data-wx');
    if (!id) return;
    weather.set(id);
    env.weather = id;
    syncUI();
  });

  window.addEventListener('keydown', function (ev) {
    if (ev.repeat) return;
    if (WX_KEYS[ev.code]) {
      weather.set(WX_KEYS[ev.code]);
      env.weather = weather.id;
      syncUI();
      ev.preventDefault();
    } else if (ev.code === 'KeyS') {
      season.toggle();
      syncUI();
      ev.preventDefault();
    }
  });

  window.addEventListener('error', function (ev) {
    hud.textContent = 'Error: ' + ev.message;
  });

  if (window.ResizeObserver) new ResizeObserver(measure).observe(stage);
  else window.addEventListener('resize', measure);

  S.writeTarget(targetPal, 0, 'sunny', false);
  S.chasePalette(currentPal, targetPal, 1);
  measure();
  syncUI();
  paintHud();

  window.SavannaGame = {
    env: env,
    pool: pool,
    season: season,
    weather: weather,
    wildlife: wildlife,
    scene: scene,
    measure: measure
  };

  requestAnimationFrame(frame);
})(window.Savanna);
