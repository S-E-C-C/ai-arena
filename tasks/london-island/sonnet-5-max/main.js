// Entry point. Loads Three.js from a CDN at runtime (classic <script>, not type="module",
// so this also works when index.html is opened directly as a file:// page - only the
// dynamic import() target below is ever fetched as an ES module), then wires together
// all of the LDN.* classes defined in js/*.js into one running scene.
(function () {
  "use strict";

  var CDN_CANDIDATES = [
    "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
    "https://unpkg.com/three@0.160.0/build/three.module.js",
    "https://cdn.jsdelivr.net/npm/three@0.158.0/build/three.module.js",
    "https://unpkg.com/three@0.149.0/build/three.module.js",
  ];

  function importWithTimeout(url, ms) {
    return Promise.race([
      import(url),
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error("Timed out loading " + url)); }, ms);
      }),
    ]);
  }

  async function loadThree() {
    var lastErr = null;
    for (var i = 0; i < CDN_CANDIDATES.length; i++) {
      try {
        var mod = await importWithTimeout(CDN_CANDIDATES[i], 9000);
        if (mod && mod.Scene && mod.WebGLRenderer) return mod;
        lastErr = new Error("Unexpected module shape from " + CDN_CANDIDATES[i]);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("Could not load Three.js from any CDN source.");
  }

  function applyColorManagement(THREE, renderer) {
    if ("SRGBColorSpace" in THREE) renderer.outputColorSpace = THREE.SRGBColorSpace;
    else if ("sRGBEncoding" in THREE) renderer.outputEncoding = THREE.sRGBEncoding;
  }

  var canvas = document.getElementById("scene-canvas");
  var loadingOverlay = document.getElementById("loading-overlay");
  var loadingText = document.getElementById("loading-text");
  var loadingHint = document.getElementById("loading-hint");

  function showError(message, hint) {
    loadingText.textContent = message;
    loadingHint.textContent = hint || "";
    loadingOverlay.classList.remove("hidden");
  }

  var SEASON_DESCRIPTIONS = {
    Spring: " — cool & misty",
    Summer: " — hot & bright",
    Autumn: " — golden leaves falling",
    Winter: " — crisp & snowy",
  };

  function init(THREE) {
    var ISLAND_RADIUS = 30;

    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    applyColorManagement(THREE, renderer);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    var scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xcfe8e3, 0.01);

    var camera = new THREE.PerspectiveCamera(48, 16 / 10, 0.1, 2000);
    camera.position.set(44, 28, 52);

    var gradientMap = LDN.makeToonGradientTexture(THREE);

    var skyDome = new LDN.SkyDome(THREE, 900);
    scene.add(skyDome.mesh);

    var island = new LDN.Island(THREE, { radius: ISLAND_RADIUS, gradientMap: gradientMap, seed: 99 });
    scene.add(island.group);
    var topY = island.topY;

    var bigBen = new LDN.BigBen(THREE, { gradientMap: gradientMap });
    bigBen.group.position.set(0, topY, -2);
    island.group.add(bigBen.group);

    var londonEye = new LDN.LondonEye(THREE, { gradientMap: gradientMap, radius: 7.5 });
    londonEye.group.position.set(13, topY, 10);
    londonEye.group.rotation.y = -0.3;
    island.group.add(londonEye.group);

    var towerBridge = new LDN.TowerBridge(THREE, { gradientMap: gradientMap, gap: 15 });
    towerBridge.group.position.set(4, topY, -8);
    towerBridge.group.rotation.y = Math.PI / 2;
    island.group.add(towerBridge.group);

    var river = new LDN.River(THREE, { length: 48, width: 9 });
    river.mesh.position.set(0, topY, -8);
    island.group.add(river.mesh);

    var decor = new LDN.Decor(THREE, {
      gradientMap: gradientMap,
      islandRadius: ISLAND_RADIUS,
      topY: topY,
      exclusions: [
        { x: 0, z: -2, r: 4.2 },
        { x: 13, z: 10, r: 9.5 },
        { x: 4, z: -8, r: 11 },
        { x: -18, z: -8, r: 7 },
        { x: -9, z: -8, r: 7 },
        { x: 9, z: -8, r: 7 },
        { x: 18, z: -8, r: 7 },
      ],
    });
    island.group.add(decor.group);

    var cloudField = new LDN.CloudField(THREE, { count: 16, ringMin: 50, ringMax: 130, heightMin: -34, heightMax: 6 });
    scene.add(cloudField.mesh);

    var weather = new LDN.WeatherSystem(THREE, { islandRadius: ISLAND_RADIUS, topY: topY });
    scene.add(weather.group);
    weather.registerTint(island.grassMat, { spring: 0x7fd080, summer: 0x4c9a4a, autumn: 0xb9863f, winter: 0xdce8ee });
    for (var ti = 0; ti < decor.treeFoliageMats.length; ti++) {
      weather.registerTint(decor.treeFoliageMats[ti], {
        spring: 0x8fd17a,
        summer: 0x3e8e3b,
        autumn: 0xdb7a2e,
        winter: 0xcdd9d6,
      });
    }

    var dayNight = new LDN.DayNightCycle(THREE, { cycleDuration: 15, radius: 150, sky: skyDome, startPhase: 0.08 });
    scene.add(dayNight.group);

    var cameraControls = new LDN.CameraControls(THREE, camera, canvas, {
      target: new THREE.Vector3(2, topY + 9, -3),
      minDistance: 20,
      maxDistance: 130,
    });

    var soundSystem = new LDN.SoundSystem();

    function applyNightLight(t) {
      bigBen.setNightLight(t);
      londonEye.setNightLight(t);
      towerBridge.setNightLight(t);
      decor.setNightLight(t);
    }

    function resize() {
      var parent = canvas.parentElement || canvas;
      var w = parent.clientWidth || window.innerWidth;
      var h = parent.clientHeight || window.innerHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
    window.addEventListener("resize", resize);
    if (window.ResizeObserver) {
      new ResizeObserver(resize).observe(canvas.parentElement || canvas);
    }
    resize();

    // ---------------- HUD wiring ----------------
    var hud = {
      expand: document.getElementById("btn-expand"),
      drawer: document.getElementById("hud-drawer"),
      seasonBtns: Array.prototype.slice.call(document.querySelectorAll(".season-btn")),
      daynight: document.getElementById("btn-daynight"),
      sound: document.getElementById("btn-sound"),
      drawerSeason: document.getElementById("drawer-season"),
      drawerTime: document.getElementById("drawer-time"),
      drawerFps: document.getElementById("drawer-fps"),
      drawerParticles: document.getElementById("drawer-particles"),
      statSeasonInline: document.getElementById("stat-season-inline"),
      statTimeInline: document.getElementById("stat-time-inline"),
    };

    function updateSeasonButtons() {
      hud.seasonBtns.forEach(function (btn) {
        var idx = parseInt(btn.getAttribute("data-season"), 10);
        btn.classList.toggle("active", idx === weather.autoIndex);
      });
    }

    hud.expand.addEventListener("click", function () {
      var open = hud.drawer.classList.toggle("open");
      hud.expand.setAttribute("aria-expanded", open ? "true" : "false");
    });

    hud.seasonBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        weather.setSeason(parseInt(btn.getAttribute("data-season"), 10));
        updateSeasonButtons();
      });
    });

    hud.daynight.addEventListener("click", function () {
      dayNight.setPhase(dayNight.dayFactor > dayNight.nightFactor ? 0.75 : 0.25);
    });

    function toggleSound() {
      var muted = soundSystem.toggleMute();
      hud.sound.textContent = muted ? "🔇" : "🔊";
      hud.sound.setAttribute("aria-pressed", muted ? "false" : "true");
    }
    hud.sound.addEventListener("click", toggleSound);

    window.addEventListener("keydown", function (e) {
      if (e.repeat) return;
      var k = e.key.toLowerCase();
      if (k >= "1" && k <= "4") {
        weather.setSeason(parseInt(k, 10) - 1);
        updateSeasonButtons();
      } else if (k === "d") {
        dayNight.setPhase(0.25);
      } else if (k === "n") {
        dayNight.setPhase(0.75);
      } else if (k === "m") {
        toggleSound();
      } else if (k === "h") {
        var open = hud.drawer.classList.toggle("open");
        hud.expand.setAttribute("aria-expanded", open ? "true" : "false");
      }
    });

    updateSeasonButtons();

    // ---------------- Animation loop ----------------
    var clock = new THREE.Clock();
    var nightTintColor = new THREE.Color(0x0c1424);
    var whiteScratch = new THREE.Color(0xffffff);
    var cloudTintScratch = new THREE.Color();
    var hudAccum = 0, frameAccum = 0, frameTimeAccum = 0;

    function animate() {
      var dt = Math.min(clock.getDelta(), 0.1);
      var elapsed = clock.getElapsedTime();

      var dn = dayNight.update(dt, elapsed);
      var wx = weather.update(dt, elapsed);

      // Compose the final fog colour: season base, nudged toward the current sky
      // horizon colour for atmospheric consistency, then darkened toward night.
      scene.fog.color.copy(wx.fogColor).lerp(dn.skyBottom, 0.22).lerp(nightTintColor, dn.nightFactor * 0.7);
      scene.fog.density = wx.fogDensity * LDN.lerp(1.0, 1.35, dn.nightFactor);

      island.update(dt, elapsed);
      bigBen.update(dt, elapsed, dn.phase);
      londonEye.update(dt, elapsed);
      towerBridge.update(dt, elapsed);
      river.update(dt, elapsed);
      decor.update(dt, elapsed);

      cloudTintScratch.copy(dn.skyBottom).lerp(whiteScratch, 0.55);
      cloudField.update(dt, elapsed, cloudTintScratch);

      cameraControls.update(dt);
      soundSystem.update(dt, wx.weights, dn.nightFactor);
      applyNightLight(dn.lightsOnFactor);

      renderer.render(scene, camera);

      frameAccum++;
      frameTimeAccum += dt;
      hudAccum += dt;
      if (hudAccum > 0.4) {
        var fps = frameTimeAccum > 0 ? Math.round(frameAccum / frameTimeAccum) : 60;
        frameAccum = 0;
        frameTimeAccum = 0;
        hudAccum = 0;
        hud.drawerFps.textContent = String(fps);
        hud.drawerParticles.textContent = String(wx.particleCount);
        hud.drawerSeason.textContent = wx.seasonName + (SEASON_DESCRIPTIONS[wx.seasonName] || "");
        hud.drawerTime.textContent = dn.timeLabel;
        hud.statSeasonInline.textContent = wx.seasonName;
        hud.statTimeInline.textContent = dn.timeLabel;
        updateSeasonButtons();
      }

      requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
  }

  async function boot() {
    var THREE;
    try {
      THREE = await loadThree();
    } catch (err) {
      console.error(err);
      showError(
        "Could not load the 3D engine.",
        "This scene fetches Three.js from a public CDN at runtime. Check your internet connection, or serve this folder with a local web server (e.g. `npx serve`) and reload."
      );
      return;
    }
    try {
      init(THREE);
      loadingOverlay.classList.add("hidden");
    } catch (err) {
      console.error(err);
      showError("Something went wrong while building the scene.", String((err && err.message) || err));
    }
  }

  boot();
})();
