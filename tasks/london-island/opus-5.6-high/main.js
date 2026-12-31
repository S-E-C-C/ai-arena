'use strict';
/* ------------------------------------------------------------------
 * main.js — 進入點：載入 Three.js、組裝場景、主迴圈
 *
 * 更新順序：DayNight(時間) → Weather(季節參數) → Island / Landmarks / Traffic → Camera → Render
 * ---------------------------------------------------------------- */

const THREE_VERSION = '0.170.0';
const THREE_CDN = [
  `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.min.js`,
  `https://unpkg.com/three@${THREE_VERSION}/build/three.module.min.js`,
  `https://cdnjs.cloudflare.com/ajax/libs/three.js/${THREE_VERSION}/three.module.min.js`,
];

/** 動態 import 可在傳統 script 中使用，因此 file:// 直接開啟也能載入 ES Module 版 Three.js */
async function loadThree() {
  for (const url of THREE_CDN) {
    try { return await import(url); } catch (err) { console.warn('[London] CDN 載入失敗，改試下一個：', url, err); }
  }
  throw new Error('無法從 CDN 載入 Three.js，請檢查網路連線。');
}

/** 依實際幀率調整解析度；只降不頻繁升，避免在臨界點來回跳動 */
class AdaptiveResolution {
  constructor(renderer, onChange) {
    this.renderer = renderer; this.onChange = onChange;
    this.max = Math.min(window.devicePixelRatio || 1, 2);
    this.value = this.max; this.acc = 0; this.frames = 0; this.good = 0;
  }
  update(dt) {
    if (dt > 0.25) return; // 分頁切換造成的長幀不列入統計
    this.acc += dt; this.frames++;
    if (this.acc < 1.5) return;
    const fps = this.frames / this.acc;
    this.acc = 0; this.frames = 0;
    let v = this.value;
    if (fps < 42) { v = Math.max(0.7, v * 0.82); this.good = 0; }
    else if (fps > 57 && ++this.good > 8) { v = Math.min(this.max, v * 1.12); this.good = 0; }
    if (Math.abs(v - this.value) > 0.02) { this.value = v; this.onChange(); }
  }
}

class LondonApp {
  constructor(canvas) {
    this.canvas = canvas;
    this.time = 0;
    this.last = null;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping; // 保留卡通平塗的高彩度
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1.6, 1, 700);
    this.lib = new MaterialLibrary();

    // --- 場景組裝 ---
    this.island = new Island(this.lib);
    this.city = new CityScape(this.lib, this.island);
    this.island.finish();
    this.bigBen = new BigBen(this.lib);
    this.eye = new LondonEye(this.lib);
    this.bridge = new TowerBridge(this.lib, this.island.road);
    this.landmarks = [this.bigBen, this.eye, this.bridge];
    this.traffic = new Traffic(this.lib, this.island);
    this.island.group.add(...this.landmarks.map((l) => l.group), this.city.flag, this.traffic.group);
    this.scene.add(this.island.group, this.traffic.sky);
    this.dayNight = new DayNightCycle(this.lib, this.scene);
    this.weather = new WeatherSystem(this.lib, this.scene, this.island);

    // --- 互動 ---
    this.sound = new Soundscape();
    this.rig = new OrbitRig(this.camera, canvas, { onTap: (x, y) => this.tap(x, y) });
    this.hud = new Hud({
      season: (i) => this.weather.cycle.go(i),
      toggleDay: () => this.dayNight.warpTo(this.dayNight.daylight < 0.5 ? 0.42 : 0.93),
      time: (t) => this.dayNight.setTime(t),
      pause: () => this.setPaused(this.dayNight.running),
      sound: () => this.hud.setSound(this.sound.toggle()),
      bridge: () => this.bridge.request(),
      nudge: (a, e) => this.rig.nudge(a, e),
    });
    this.adaptive = new AdaptiveResolution(renderer, () => this.resize());
    this.applyQuery();

    this.lifted = false;
    this.frameState = { time: 0, dayTime: 0, levels: this.dayNight.levels, traffic: this.traffic };
    this.hudState = { cycle: this.weather.cycle, dayNight: this.dayNight, info: null, particles: 0, dpr: 1 };
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    document.addEventListener('visibilitychange', () => { this.last = null; }); // 回到分頁時不補跑
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    this.loop = this.loop.bind(this);
  }

  /** 深層連結：?season=autumn&t=0.75&az=0.4&el=0.2&zoom=1&hold=1&stats=1 */
  applyQuery() {
    const q = new URLSearchParams(location.search), num = (k) => (q.has(k) && isFinite(q.get(k)) ? +q.get(k) : null);
    const s = SEASONS.findIndex((x) => x.key === q.get('season'));
    if (s >= 0) this.weather.cycle.snap(s);
    if (num('t') !== null) this.dayNight.setTime(num('t'));
    if (num('az') !== null) this.rig.az = this.rig.azGoal = num('az');
    if (num('el') !== null) this.rig.el0 = this.rig.elGoal = num('el');
    if (num('zoom') !== null) this.rig.zoom = this.rig.zoomGoal = MathX.clamp(num('zoom'), 0.2, 1.35);
    if (q.has('hold')) { this.setPaused(true); this.rig.autoRotate = false; }
    if (q.has('stats')) this.hud.toggleStats(true);
  }

  /** 暫停只凍結「時刻與季節」，轉輪、車流、粒子照常運作 */
  setPaused(p) {
    this.dayNight.running = !p;
    this.weather.cycle.running = !p;
    this.hud.setPaused(p);
  }

  /** 點擊地標：以射線對包圍球求最近命中，觸發各自的反應 */
  tap(x, y) {
    const o = this.camera.position, d = new THREE.Vector3(x, y, 0.5).unproject(this.camera).sub(o).normalize();
    let best = null, near = 1e9;
    for (const l of this.landmarks) {
      const c = new THREE.Vector3(l.pick.x, l.pick.y, l.pick.z).sub(o), along = c.dot(d);
      const miss = c.lengthSq() - along * along;
      if (along > 0 && miss < l.pick.r * l.pick.r && along < near) { near = along; best = l; }
    }
    if (best) this.sound.play(best.interact());
  }

  resize() {
    const w = Math.max(1, this.canvas.parentElement.clientWidth), h = Math.max(1, this.canvas.parentElement.clientHeight);
    this.renderer.setPixelRatio(this.adaptive.value);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const U = this.lib.uniforms, tan = Math.tan((this.camera.fov * Math.PI) / 360);
    U.uPixels.value = (h * this.adaptive.value) / (2 * tan);
    // 描邊固定約 1.2 CSS px；小預覽中降到 0.75 px，避免細節糊成一團
    U.uOutline.value = (2 * tan * MathX.lerp(0.75, 1.25, MathX.clamp((h - 200) / 500))) / h;
    this.rig.bottomInset = MathX.clamp(56 / h, 0, 0.3);
  }

  update(dt, rawDt) {
    this.time += dt;
    const { dayNight, weather, island, frameState: f } = this;
    this.lib.uniforms.uTime.value = this.time;
    dayNight.cameraPosition = this.camera.position;
    dayNight.viewScale = Math.max(1, this.rig.distance / 74); // 直式螢幕鏡頭較遠，霧距與遠雲同步放大
    dayNight.update(rawDt, this.time, weather.env);
    weather.update(dt, rawDt, this.time, dayNight.daylight);
    island.update(this.time);

    // 每天上午塔橋升起一次，讓帆船通過
    const lift = dayNight.t > 0.4 && dayNight.t < 0.6;
    if (lift && !this.lifted && dayNight.running) this.bridge.request();
    this.lifted = lift;

    f.time = this.time; f.dayTime = dayNight.t;
    for (const l of this.landmarks) { l.update(dt, f); l.updateLights(dayNight.levels); }
    this.traffic.update(dt, this.time, this.bridge);
    this.rig.update(dt);
    this.sound.update(weather.env, dayNight, this.time);
  }

  loop(now) {
    requestAnimationFrame(this.loop);
    if (this.last === null) this.last = now;
    // rawDt 給時間系統（確保 15 秒一日不受掉幀影響）；dt 給物理，上限 0.1 秒防止穿透
    const rawDt = Math.min(1, Math.max(0, (now - this.last) / 1000)), dt = Math.min(0.1, rawDt);
    this.last = now;
    this.update(dt, rawDt);
    this.renderer.render(this.scene, this.camera);
    this.adaptive.update(rawDt);
    const s = this.hudState;
    s.info = this.renderer.info.render; s.particles = this.weather.particleCount; s.dpr = this.adaptive.value;
    this.hud.update(rawDt, s);
  }

  start() { requestAnimationFrame(this.loop); }
}

(async function boot() {
  const cover = document.getElementById('cover'), msg = document.getElementById('cover-text');
  try {
    window.THREE = window.THREE || (await loadThree());
    window.app = new LondonApp(document.getElementById('scene'));
    window.app.start();
    document.body.classList.add('ready');
  } catch (err) {
    console.error(err);
    cover.classList.add('error');
    msg.textContent = err && /CDN/.test(err.message) ? err.message : '無法啟動 3D 場景：此瀏覽器可能不支援或停用了 WebGL。';
  }
})();
