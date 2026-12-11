(function () {
  const canvas = document.getElementById("scene");
  const elPhase = document.getElementById("phase");
  const elStats = document.getElementById("stats");
  const elProgress = document.getElementById("progress");
  const elError = document.getElementById("error");
  const btnFast = document.getElementById("btn-fast");
  const btnSound = document.getElementById("btn-sound");

  if (typeof THREE === "undefined") {
    elError.hidden = false;
    elError.textContent = "Three.js 沒有載入。請確認可以連上 cdn.jsdelivr.net。";
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance"
    });
  } catch (err) {
    elError.hidden = false;
    return;
  }
  if (!renderer.getContext()) {
    elError.hidden = false;
    return;
  }

  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0xc5e8ff, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.15, 800);

  const island = new Island();
  const tower = new TokyoTower();
  tower.group.position.y = SURFACE_Y;
  island.group.add(tower.group);

  const landmarks = new Landmarks();
  island.group.add(landmarks.group);
  scene.add(island.group);
  scene.add(landmarks.fuji);

  const scenery = new Scenery();
  scene.add(scenery.group);

  const leaves = new MapleLeafSystem();
  scene.add(leaves.group);

  const cycle = new DayNightCycle(scene, renderer);
  const audio = new AmbientAudio();
  const orbit = new OrbitRig(camera, canvas);

  cycle.onUpdate(function (state) {
    Mats.glow.color.copy(Mats.glowOff).lerp(Mats.glowOn, state.light);
    tower.applyLight(state);
    landmarks.applyLight(state);
    scenery.applyMood(state);
    leaves.applyMood(state);
  });

  const clock = new THREE.Clock();
  let statAcc = 0;
  let statFrames = 0;

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    if (w < 2 || h < 2) return;
    const compact = h <= 260 || w <= 420;
    const pr = Math.min(window.devicePixelRatio || 1, compact ? 1.35 : 1.75);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    orbit.setCompact(compact);
    camera.updateProjectionMatrix();
  }

  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
  }
  window.addEventListener("resize", resize);

  function setFast(on) {
    cycle.speed = on ? 8 : 1;
    btnFast.setAttribute("aria-pressed", on ? "true" : "false");
    btnFast.textContent = on ? "×8" : "×1";
  }

  btnFast.addEventListener("click", function () {
    setFast(btnFast.getAttribute("aria-pressed") !== "true");
  });
  btnSound.addEventListener("click", function () {
    const on = audio.toggle();
    btnSound.setAttribute("aria-pressed", on ? "true" : "false");
    btnSound.textContent = on ? "靜" : "音";
  });

  window.addEventListener("keydown", function (e) {
    if (e.repeat) return;
    if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      setFast(cycle.speed === 1);
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      const on = audio.toggle();
      btnSound.setAttribute("aria-pressed", on ? "true" : "false");
      btnSound.textContent = on ? "靜" : "音";
    }
  });

  function renderFrame(dt, time) {
    island.update(dt, time);
    landmarks.update(dt, time);
    scenery.update(dt, time);
    leaves.update(dt, time);
    cycle.update(dt, time);
    audio.update(dt, cycle.state);
    orbit.update(dt);
    renderer.render(scene, camera);

    const name = cycle.state.name;
    if (elPhase.textContent !== name) elPhase.textContent = name;
    elProgress.style.transform = "scaleX(" + cycle.phase.toFixed(4) + ")";
    statAcc += dt;
    statFrames += 1;
    if (statAcc >= 0.45) {
      const fps = Math.round(statFrames / statAcc);
      elStats.textContent = fps + "fps · " + leaves.count + "葉";
      statAcc = 0;
      statFrames = 0;
    }
  }

  resize();
  clock.getDelta();
  renderFrame(0.016, 0);

  function tick() {
    requestAnimationFrame(tick);
    /* Cap dt so a backgrounded tab cannot skip the whole day on the next frame. */
    const dt = Math.min(clock.getDelta(), 0.05);
    renderFrame(dt, clock.elapsedTime);
  }
  requestAnimationFrame(tick);

  window.__tokyo = {
    scene: scene,
    camera: camera,
    renderer: renderer,
    cycle: cycle,
    leaves: leaves,
    orbit: orbit,
    island: island,
    tower: tower,
    landmarks: landmarks
  };
})();
